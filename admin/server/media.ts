import { MediaError, type MediaKind } from '../../news/media/inspect';
import { type Purpose, purposes, TRASH_GRACE_MS, UPLOAD_MAX_BYTES } from '../../news/media/policy';
import { enforcePolicy, mediaIdFor } from '../../news/media/record';
import { mediaIdPattern, type MediaManifest } from '../../news/schema';
import { audit, type Database, paged, type Statement, violates } from './db';
import { EDGE, mediaTag } from './edge';
import { ApiError } from './errors';
import type { ObjectStore } from './storage';
import { type Identity, seesAll } from './users';

export type MediaRecord = {
  id: string;
  kind: MediaKind;
  purpose: Purpose;
  contentType: string;
  bytes: number;
  width?: number;
  height?: number;
  animated: boolean;
  name: string;
  alt: string;
  /** List-size variant of a cover. */
  thumb?: string;
  sourceBytes: number;
  createdAt: string;
  /** Set only while a public article uses it. */
  public: boolean;
  trashedAt: string | null;
};
export type MediaUsage = { files: number; bytes: number; sourceBytes: number; byKind: Partial<Record<MediaKind, { files: number; bytes: number }>> };
export type MediaFilter = { view: 'all' | 'images' | 'unused' | 'trash'; page: number; source?: string; purpose?: string };

const PAGE_SIZE = 60;
/** The original name never becomes part of a key. */
const newKey = (id: string) => {
  const ext = id.split('.')[1];
  const folder = /^(vtt|srt)$/.test(ext) ? 'subtitles' : /^(pdf|mp4|webm|mp3)$/.test(ext) ? 'attachments' : 'images';
  return `media/${folder}/${crypto.randomUUID()}/${id}`;
};

const cleanName = (name: string) =>
  name.normalize('NFC').replace(/[^\p{L}\p{N}._ -]/gu, '').replace(/^\.+/, '').trim().slice(0, 120) || 'file';

export async function readLimited(request: Request, limit: number): Promise<Uint8Array> {
  if (Number(request.headers.get('content-length') ?? 0) > limit) throw new ApiError(413, 'media.too_large');
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.length;
    if (size > limit) {
      await reader.cancel();
      throw new ApiError(413, 'media.too_large');
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

type Row = { content_key: string } & Omit<MediaRecord, 'contentType' | 'sourceBytes' | 'createdAt' | 'trashedAt' | 'public' | 'animated' | 'width' | 'height' | 'thumb'> & {
  content_type: string; source_bytes: number; created_at: string; trashed_at: string | null; public: number; animated: number;
  width: number | null; height: number | null; thumb: string | null;
};
const view = (row: Row): MediaRecord => ({
  id: row.id, kind: row.kind, purpose: row.purpose, contentType: row.content_type, bytes: row.bytes,
  width: row.width ?? undefined, height: row.height ?? undefined, animated: row.animated === 1, name: row.name, alt: row.alt,
  thumb: row.thumb ?? undefined, sourceBytes: row.source_bytes, createdAt: row.created_at, public: row.public === 1, trashedAt: row.trashed_at,
});

/** A file counts as used through current and public revisions; a thumbnail while its cover is. */
const usedBy = (revisions: string) => `(EXISTS (
    SELECT 1 FROM revision_media rm JOIN posts p ON ${revisions} WHERE rm.media_id = m.id
  ) OR EXISTS (
    SELECT 1 FROM media c JOIN revision_media rm ON rm.media_id = c.id JOIN posts p ON ${revisions} WHERE c.thumb = m.id
  ))`;
const USED = usedBy('(p.current_revision_id = rm.revision_id OR p.published_revision_id = rm.revision_id)');
const LIVE = usedBy('p.published_revision_id = rm.revision_id');
/** A thumbnail (?1) that nothing refers to any more, not even an old revision. */
const SPARE_THUMB = `id = ?1 AND purpose = 'thumbnail'
  AND NOT EXISTS (SELECT 1 FROM media c WHERE c.thumb = ?1) AND NOT EXISTS (SELECT 1 FROM revision_media WHERE media_id = ?1)`;
/** Authors see their own uploads, public files, and files in their own articles. */
const VISIBLE = `(m.public = 1
  OR EXISTS (SELECT 1 FROM media_owners o WHERE o.media_id = m.id AND o.user_id = ?1)
  OR EXISTS (SELECT 1 FROM revision_media rm JOIN posts p ON p.current_revision_id = rm.revision_id WHERE rm.media_id = m.id AND p.author_id = ?1))`;

export class MediaService {
  constructor(
    private readonly db: Database,
    private readonly store: ObjectStore,
    private readonly now: () => Date,
  ) {}

  /** Finds one file. To someone who may not see it, it does not exist. */
  private async find(who: Identity | null, id: string): Promise<MediaRecord> {
    return view(await this.row(who, id));
  }
  private async row(who: Identity | null, id: string): Promise<Row> {
    if (!mediaIdPattern.test(id)) throw new ApiError(404, 'media.not_found');
    const row = await this.db
      .prepare(`SELECT m.* FROM media m WHERE m.id = ?2 AND (?3 OR ${VISIBLE})`)
      .bind(who?.id ?? '', id, Number(who !== null && seesAll(who)))
      .first<Row>();
    if (!row) throw new ApiError(404, 'media.not_found');
    return row;
  }

  async upload(who: Identity, request: Request, params: URLSearchParams): Promise<{ media: MediaRecord; duplicate: boolean }> {
    const purpose = params.get('purpose') as Purpose;
    if (!purposes.includes(purpose)) throw new ApiError(422, 'media.purpose');
    if (purpose === 'clip' && !params.get('reason')?.trim()) throw new ApiError(422, 'media.clip_reason');
    const bytes = await readLimited(request, UPLOAD_MAX_BYTES);
    let info;
    try {
      info = enforcePolicy(bytes, purpose);
    } catch (error) {
      if (error instanceof MediaError) throw new ApiError(422, error.code, { detail: error.detail });
      throw error;
    }
    const id = await mediaIdFor(info);
    const thumb = params.get('thumb');
    if (thumb) await this.find(who, thumb);
    const sourceHash = params.get('sourceHash') ?? '';
    const sourceBytes = Number(params.get('sourceBytes'));
    const given = {
      purpose, name: cleanName(params.get('name') ?? ''), alt: (params.get('alt') ?? '').slice(0, 300),
      source_hash: /^[0-9a-f]{64}$/.test(sourceHash) ? sourceHash : null,
      source_bytes: Number.isSafeInteger(sourceBytes) && sourceBytes > 0 ? sourceBytes : bytes.length,
    };
    // Whoever holds the bytes may use the stored copy, and nothing is written twice.
    const known = await this.adopt(who, id, thumb, given);
    if (known) return { media: known, duplicate: true };

    const key = newKey(id);
    await this.store.write(key, info.clean, info.contentType);
    try {
      await this.db.batch([
        this.db
          .prepare(
            `INSERT INTO media (id, content_key, kind, purpose, content_type, bytes, width, height, animated, name, alt, thumb, source_hash, source_bytes, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id, key, info.kind, purpose, info.contentType, info.clean.length, info.width ?? null, info.height ?? null, Number(info.animated),
            given.name, given.alt, thumb, given.source_hash, given.source_bytes, this.now().toISOString(),
          ),
        this.db.prepare('INSERT INTO media_owners (media_id, user_id) VALUES (?, ?)').bind(id, who.id),
        this.store.keep(key),
      ]);
    } catch (error) {
      if (!violates(error, 'media.id')) throw error;
      // The same file arrived twice at once and the other request won. Cleanup removes this copy.
      return { media: (await this.adopt(who, id, thumb, given))!, duplicate: true };
    }
    return { media: await this.find(who, id), duplicate: false };
  }
  private async adopt(who: Identity, id: string, thumb: string | null, given: Record<'purpose' | 'name' | 'alt' | 'source_hash' | 'source_bytes', unknown>) {
    const [known] = await this.db.batch([
      // A small cover can equal its own thumbnail, which must not point to itself.
      this.db.prepare('UPDATE media SET trashed_at = NULL, thumb = COALESCE(thumb, NULLIF(?, id)) WHERE id = ?').bind(thumb, id),
      // A thumbnail that someone also uploads as an image becomes one, and the library lists it.
      this.db
        .prepare(`UPDATE media SET purpose = ?1, name = ?2, alt = ?3, source_hash = ?4, source_bytes = ?5 WHERE id = ?6 AND purpose = 'thumbnail' AND ?1 <> 'thumbnail'`)
        .bind(given.purpose, given.name, given.alt, given.source_hash, given.source_bytes, id),
      this.db.prepare('INSERT OR IGNORE INTO media_owners (media_id, user_id) SELECT id, ? FROM media WHERE id = ?').bind(who.id, id),
    ]);
    return known.meta.changes ? this.find(who, id) : null;
  }

  async library(who: Identity, { view: filter, page, source, purpose }: MediaFilter) {
    const where = [
      seesAll(who) ? '?1 IS NOT NULL' : VISIBLE,
      filter === 'trash' ? 'm.trashed_at IS NOT NULL' : 'm.trashed_at IS NULL',
      // Thumbnails belong to their cover; listing them separately would only add noise.
      "m.purpose <> 'thumbnail'",
      ...(filter === 'images' ? ["m.kind = 'image'"] : []),
      ...(filter === 'unused' ? [`NOT ${USED}`] : []),
      ...(source ? ['m.source_hash = ?4 AND m.purpose = ?5'] : []),
    ];
    const { results } = await this.db
      .prepare(`SELECT m.*, ${USED} AS used FROM media m WHERE ${where.join(' AND ')} ORDER BY m.created_at DESC, m.id LIMIT ?2 OFFSET ?3`)
      .bind(who.id, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE, ...(source ? [source, purpose ?? ''] : []))
      .all<Row & { used: number }>();
    return paged(results.map((row) => ({ ...view(row), used: row.used === 1 })), PAGE_SIZE);
  }
  async usage(): Promise<MediaUsage> {
    const { results } = await this.db
      .prepare('SELECT kind, COUNT(*) AS files, SUM(bytes) AS bytes, SUM(source_bytes) AS sourceBytes FROM media GROUP BY kind')
      .all<{ kind: MediaKind; files: number; bytes: number; sourceBytes: number }>();
    const usage: MediaUsage = { files: 0, bytes: 0, sourceBytes: 0, byKind: {} };
    for (const { kind, files, bytes, sourceBytes } of results) {
      usage.files += files;
      usage.bytes += bytes;
      usage.sourceBytes += sourceBytes;
      usage.byKind[kind] = { files, bytes };
    }
    return usage;
  }

  async rename(who: Identity, id: string, alt: unknown) {
    if (typeof alt !== 'string') throw new ApiError(422, 'media.alt');
    await this.find(who, id);
    await this.db.prepare('UPDATE media SET alt = ? WHERE id = ?').bind(alt.trim().slice(0, 300), id).run();
    return this.find(who, id);
  }

  /** First step of removal: hides the file and starts the grace period. */
  async trash(who: Identity, id: string) {
    await this.find(who, id);
    const at = this.now().toISOString();
    const { meta } = await this.db.prepare(`UPDATE media AS m SET trashed_at = ? WHERE id = ? AND NOT ${USED}`).bind(at, id).run();
    if (!meta.changes) throw new ApiError(409, 'media.in_use');
    await audit(this.db, at, who.id, 'media.trash', 'media', id).run();
    return this.find(who, id);
  }
  async untrash(who: Identity, id: string) {
    await this.find(who, id);
    await this.db.prepare('UPDATE media SET trashed_at = NULL WHERE id = ?').bind(id).run();
    return this.find(who, id);
  }
  /** Second step: rechecks references, including old revisions, in the statement that deletes. */
  async remove(who: Identity, id: string, includeHistory: boolean) {
    const { trashedAt, thumb } = await this.find(who, id);
    if (!trashedAt || this.now().getTime() - Date.parse(trashedAt) < TRASH_GRACE_MS) throw new ApiError(409, 'media.grace_period');
    if (!includeHistory) {
      const old = await this.db
        .prepare('SELECT r.post_id AS post FROM revision_media rm JOIN post_revisions r ON r.id = rm.revision_id WHERE rm.media_id = ? LIMIT 1')
        .bind(id)
        .first<{ post: string }>();
      if (old) throw new ApiError(409, 'media.in_history', { detail: old.post });
    }
    const at = this.now().toISOString();
    try {
      await this.db.batch([
        audit(this.db, at, who.id, 'media.delete', 'media', { sql: `(SELECT m.id FROM media m WHERE m.id = ? AND m.trashed_at IS NOT NULL AND NOT ${USED})`, values: [id] }),
        this.db.prepare('UPDATE media SET thumb = NULL WHERE thumb = ?').bind(id),
        this.db.prepare('INSERT OR REPLACE INTO loose_objects (key, created_at) SELECT content_key, ? FROM media WHERE id = ?').bind(at, id),
        this.db.prepare('DELETE FROM media WHERE id = ?').bind(id),
        // Its thumbnail goes too, unless another cover or an article uses it.
        ...(thumb
          ? [
              this.db.prepare(`INSERT OR REPLACE INTO loose_objects (key, created_at) SELECT content_key, ?2 FROM media WHERE ${SPARE_THUMB}`).bind(thumb, at),
              this.db.prepare(`DELETE FROM media WHERE ${SPARE_THUMB}`).bind(thumb),
            ]
          : []),
      ]);
    } catch (error) {
      if (violates(error, 'audit_logs.target_id')) throw new ApiError(409, 'media.in_use');
      throw error;
    }
  }

  /** Facts about each file the revisions use, with thumbnails included. */
  async manifests(revisions: string[]): Promise<MediaManifest[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM media WHERE id IN (SELECT media_id FROM revision_media WHERE revision_id IN (SELECT value FROM json_each(?1)))
           OR id IN (SELECT c.thumb FROM media c JOIN revision_media rm ON rm.media_id = c.id WHERE rm.revision_id IN (SELECT value FROM json_each(?1)))
         ORDER BY id`,
      )
      .bind(JSON.stringify(revisions))
      .all<Row>();
    return results.map(view).map(({ id, contentType, bytes, width, height, thumb, name, kind }) => ({
      id, contentType, bytes, width, height, thumb,
      ...(kind === 'document' || kind === 'caption' ? { name } : {}),
    }));
  }
  /** Opens every file of these revisions, in the transaction that makes them public. */
  expose(revisions: string[]): Statement {
    const list = 'SELECT value FROM json_each(?1)';
    return this.db
      .prepare(
        `UPDATE media SET public = 1 WHERE id IN (SELECT media_id FROM revision_media WHERE revision_id IN (${list}))
           OR id IN (SELECT c.thumb FROM media c JOIN revision_media rm ON rm.media_id = c.id WHERE rm.revision_id IN (${list}))`,
      )
      .bind(JSON.stringify(revisions));
  }
  /** Closes every file that no public article uses, and returns their IDs. */
  hideUnused(): Statement {
    return this.db.prepare(`UPDATE media AS m SET public = 0 WHERE m.public = 1 AND NOT ${LIVE} RETURNING id`);
  }

  /**
   * Serves one file. Public delivery asks the database, never the key, so a draft's
   * file stays unreachable even to someone who knows its hash.
   */
  async serve(request: Request, id: string, who: Identity | null): Promise<Response> {
    const row = await this.row(who, id).catch((error) => {
      if (error instanceof ApiError) return null;
      throw error;
    });
    if (!row) return notFound();
    const media = view(row);
    const headers = new Headers({
      'content-type': media.contentType,
      'cache-control': who ? 'private, max-age=600' : 'public, max-age=31536000, immutable',
      ...(who ? {} : { 'cloudflare-cdn-cache-control': EDGE, 'cache-tag': mediaTag(media.id) }),
      etag: `"${media.id}"`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'accept-ranges': 'bytes',
    });
    if (media.kind === 'document' || media.kind === 'caption')
      headers.set('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(media.name)}`);
    if (!who && request.headers.get('if-none-match') === headers.get('etag')) return new Response(null, { status: 304, headers });
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '');
    if (range) {
      const offset = Number(range[1]);
      const end = Math.min(range[2] ? Number(range[2]) : media.bytes - 1, media.bytes - 1);
      if (offset > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${media.bytes}` } });
      const part = await this.store.read(row.content_key, { offset, length: end - offset + 1 });
      if (!part) return notFound();
      headers.set('content-range', `bytes ${offset}-${end}/${media.bytes}`);
      return new Response(part as BodyInit, { status: 206, headers });
    }
    const bytes = await this.store.read(row.content_key);
    return bytes ? new Response(bytes as BodyInit, { headers }) : notFound();
  }
}
const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
