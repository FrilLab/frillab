import type { Database, Statement } from './db';

/** Blob contract. Metadata belongs to D1; this only moves bytes. */
export interface BlobStorage {
  get(key: string, range?: { offset: number; length: number }): Promise<Uint8Array | null>;
  /** Never overwrites: a key names one fixed content, so an existing object is already right. */
  put(key: string, body: Uint8Array | string, contentType: string): Promise<void>;
  delete(key: string): Promise<void>;
}

const keyPattern = /^[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
/** Keys are always generated, but anything path-like is still refused. */
export function assertKey(key: string) {
  if (key.length > 512 || !keyPattern.test(key) || key.includes('..')) throw new Error('Invalid storage key');
}

const LOOSE_AFTER_MS = 3600_000;

/**
 * Keeps R2 in step with D1 without a shared transaction:
 * 1. note the key as loose, 2. write the object, 3. commit the row and `keep` the key together.
 * Every key is used for one write only, so `sweep` never races with a writer.
 * A failure at any point leaves the previous version untouched and a key that `sweep` removes.
 */
export class ObjectStore {
  constructor(
    private readonly db: Database,
    private readonly blobs: BlobStorage,
    private readonly now: () => Date,
  ) {}

  read(key: string, range?: { offset: number; length: number }) {
    return this.blobs.get(key, range);
  }
  async write(key: string, body: Uint8Array | string, contentType: string) {
    await this.loose(key).run();
    await this.blobs.put(key, body, contentType);
  }
  /** Marks a key for removal. */
  loose(key: string): Statement {
    return this.db.prepare('INSERT OR REPLACE INTO loose_objects (key, created_at) VALUES (?, ?)').bind(key, this.now().toISOString());
  }
  /** Marks every key that `select` finds. Its only parameter is `value`. */
  looseWhere(select: string, value: string): Statement {
    return this.db.prepare(`INSERT OR REPLACE INTO loose_objects (key, created_at) SELECT key, ? FROM (${select.replace(/^SELECT (\w+)/, 'SELECT $1 AS key')})`).bind(this.now().toISOString(), value);
  }
  keep(key: string): Statement {
    return this.db.prepare('DELETE FROM loose_objects WHERE key = ?').bind(key);
  }

  /** Deletes what has been loose for an hour. A key that a row does point to is only taken off the list. */
  async sweep(limit = 50) {
    const before = new Date(this.now().getTime() - LOOSE_AFTER_MS).toISOString();
    const { results } = await this.db
      .prepare(
        `SELECT key, EXISTS (SELECT 1 FROM post_revisions WHERE content_key = key)
           OR EXISTS (SELECT 1 FROM published_posts WHERE html_key = key)
           OR EXISTS (SELECT 1 FROM media WHERE content_key = key) AS used
         FROM loose_objects WHERE created_at < ? LIMIT ?`,
      )
      .bind(before, limit)
      .all<{ key: string; used: number }>();
    for (const { key, used } of results) if (!used) await this.blobs.delete(key);
    // One query, because the Workers Free plan allows only 50 per run.
    if (results.length)
      await this.db
        .prepare('DELETE FROM loose_objects WHERE created_at < ? AND key IN (SELECT value FROM json_each(?))')
        .bind(before, JSON.stringify(results.map((row) => row.key)))
        .run();
    return results.filter((row) => !row.used).length;
  }
}
