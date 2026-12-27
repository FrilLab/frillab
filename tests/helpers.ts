import { crc32, deflateSync } from 'node:zlib';
import { after } from 'node:test';
import { createApp, type Services } from '../admin/server/app';
import { MemoryRateLimiter } from '../admin/server/auth';
import { LocalAuthenticator } from '../admin/server/auth-local';
import type { Database } from '../admin/server/db';
import { openLocal, seedUsers } from '../admin/server/local';
import type { FileChanges, Publisher, RemoteState } from '../admin/server/publisher';
import type { BlobStorage } from '../admin/server/storage';
import { contentHash, parseDocument, serializeDocument } from '../news/document';
import { newArticle } from '../news/draft';
import type { Article } from '../news/schema';

export const concat = (...parts: (Uint8Array | string)[]) =>
  new Uint8Array(Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p)))));
export const pngChunk = (type: string, data: Uint8Array) => {
  const body = concat(type, data);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return concat(size, body, crc);
};
/** A real, decodable PNG. `seed` changes its pixels, and so its hash. */
export function png(width = 8, height = 8, { seed = 0, extra = [] as Uint8Array[], declared = [width, height] } = {}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(declared[0], 0);
  header.writeUInt32BE(declared[1], 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc(height * (1 + width * 3), seed);
  for (let y = 0; y < height; y++) rows[y * (1 + width * 3)] = 0;
  return concat('\x89PNG\r\n\x1a\n', pngChunk('IHDR', header), ...extra, pngChunk('IDAT', deflateSync(rows)), pngChunk('IEND', new Uint8Array()));
}

export class MemoryStorage implements BlobStorage {
  readonly objects = new Map<string, Uint8Array>();
  readonly calls: string[] = [];
  fail: ((call: string) => boolean) | null = null;
  private record(call: string) {
    this.calls.push(call);
    if (this.fail?.(call)) throw new Error('storage unavailable');
  }
  async get(key: string, range?: { offset: number; length: number }) {
    this.record('get ' + key);
    const object = this.objects.get(key);
    return object ? (range ? object.slice(range.offset, range.offset + range.length) : object) : null;
  }
  async put(key: string, body: Uint8Array | string) {
    this.record('put ' + key);
    if (!this.objects.has(key)) this.objects.set(key, typeof body === 'string' ? new TextEncoder().encode(body) : body);
  }
  async delete(key: string) {
    this.record('delete ' + key);
    this.objects.delete(key);
  }
}

let shared: ReturnType<typeof openLocal> | undefined;
after(async () => (await shared)?.dispose());
/** Cloudflare's local D1, started once per test file and emptied for each use. */
export async function database(): Promise<Database> {
  const { DB } = (await (shared ??= openLocal(null))).env;
  const { results } = await DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'").all<{ name: string }>();
  await DB.batch([DB.prepare('PRAGMA defer_foreign_keys = true'), ...results.map(({ name }) => DB.prepare(`DELETE FROM ${name}`))]);
  await seedUsers(DB);
  return DB;
}
/** The database, with a hook that makes chosen batches fail as if D1 were unreachable. */
const breakable = (db: Database) => {
  const wrapped: Database & { fail: (() => boolean) | null; queries: string[] } = {
    fail: null,
    queries: [],
    prepare: (sql) => {
      wrapped.queries.push(sql);
      return db.prepare(sql);
    },
    batch: async (statements) => {
      if (wrapped.fail?.()) throw new Error('database unavailable');
      return db.batch(statements);
    },
  };
  return wrapped;
};

export class FakePublisher implements Publisher {
  state: RemoteState = { state: 'pending' };
  deployed = true;
  jobs: { title: string; changes: FileChanges }[] = [];
  calls: string[] = [];
  site: Record<string, string> = {};
  async submit(_id: string, title: string, changes: FileChanges) {
    this.calls.push('submit');
    this.jobs.push({ title, changes });
    this.state = { state: 'pending' };
    return { ref: String(this.jobs.length), url: null };
  }
  async poll() {
    return this.state;
  }
  async release() {
    this.calls.push('release');
  }
  async abandon() {
    this.calls.push('abandon');
  }
  /** Mirrors a real build: the site reports what the released files contain. */
  async live() {
    if (!this.deployed) return this.site;
    for (const [path, content] of Object.entries(this.jobs.at(-1)?.changes ?? {})) {
      if (!path.endsWith('.md')) continue;
      const slug = path.slice(0, -3).split('/').at(-1)!;
      if (content === null) delete this.site[this.paths[path] ?? slug];
      else {
        const doc = parseDocument(content);
        this.paths[path] = doc.article.id;
        this.site[doc.article.id] = await contentHash(doc);
      }
    }
    return this.site;
  }
  private paths: Record<string, string> = {};
}

export const ADMIN_KEY = 'test-admin-key';
export const AUTOMATION_TOKEN = 'test-automation-token';
export const origin = 'http://localhost';

export async function harness(options: Partial<Services> = {}) {
  const storage = new MemoryStorage();
  const db = breakable(await database());
  const publisher = new FakePublisher();
  const clock = { now: Date.parse('2026-12-28T00:00:00Z') };
  const logs: unknown[] = [];
  const { handle: app, maintain, users } = createApp({
    db, storage, publisher, automation: true, siteUrl: '',
    auth: new LocalAuthenticator({ adminKey: ADMIN_KEY, automationToken: AUTOMATION_TOKEN, now: () => clock.now }),
    limiter: new MemoryRateLimiter(1000),
    links: { check: async () => [] },
    assets: async () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }),
    now: () => new Date(clock.now),
    log: (entry) => logs.push(entry),
    ...options,
  });
  type Person = 'admin' | 'editor' | 'author';
  const cookies = {} as Record<Person, string>;
  /** Signs in again, for tests that move the clock past the session. */
  const login = async () => {
    for (const user of ['admin', 'editor', 'author'] as const) {
      const response = await app(new Request(origin + '/admin/api/session', {
        method: 'POST', headers: { origin, 'x-frillab-admin': '1', 'content-type': 'application/json' }, body: JSON.stringify({ key: ADMIN_KEY, user }),
      }));
      cookies[user] = response.headers.get('set-cookie')?.split(';')[0] ?? '';
    }
  };
  await login();

  /** `none` calls the API without credentials; `public` requests a site path. */
  const call = async (method: string, path: string, { body, as = 'admin', headers = {}, etag }: { body?: unknown; as?: Person | 'automation' | 'none' | 'public'; headers?: Record<string, string>; etag?: string } = {}) => {
    const raw = body instanceof Uint8Array;
    const response = await app(new Request(origin + (as === 'public' ? path : '/admin/api' + path), {
      method,
      headers: {
        ...(as in cookies ? { cookie: cookies[as as Person], origin, 'x-frillab-admin': '1' } : {}),
        ...(as === 'automation' ? { authorization: 'Bearer ' + AUTOMATION_TOKEN } : {}),
        ...(body === undefined || raw ? {} : { 'content-type': 'application/json' }),
        ...(etag ? { 'if-match': `"${etag}"` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : raw ? (body as BodyInit) : JSON.stringify(body),
    }));
    const text = await response.clone().text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: response.status, headers: response.headers, data, response };
  };
  return { app, maintain, users, call, login, db, storage, publisher, clock, logs, cookie: cookies.admin };
}

export const article = (change: Partial<Article> = {}): Article => ({
  ...newArticle('en', new Date('2026-12-28T00:00:00Z')),
  title: 'A title', description: 'A summary', category: 'engineering', topic: 'devtools', ...change,
});
export const markdown = (change: Partial<Article> = {}, body = 'Some text.') => serializeDocument({ article: article(change), body });
