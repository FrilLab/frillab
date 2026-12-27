import { crc32, deflateSync } from 'node:zlib';
import { createApp, type Services } from '../admin/server/app';
import { LocalAuthenticator, MemoryRateLimiter } from '../admin/server/auth';
import type { FileChanges, Publisher, RemoteState } from '../admin/server/publisher';
import { PreconditionFailed, type ObjectInfo, type PutOptions, type StorageAdapter, type StoredObject } from '../admin/server/storage';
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

export class MemoryStorage implements StorageAdapter {
  readonly objects = new Map<string, StoredObject>();
  readonly calls: string[] = [];
  fail: ((call: string) => boolean) | null = null;
  private count = 0;
  private record(call: string) {
    this.calls.push(call);
    if (this.fail?.(call)) throw new Error('storage unavailable');
  }
  async get(key: string, range?: { offset: number; length: number }) {
    this.record('get ' + key);
    const object = this.objects.get(key);
    if (!object) return null;
    return range ? { ...object, body: object.body.slice(range.offset, range.offset + range.length) } : object;
  }
  async head(key: string) {
    this.record('head ' + key);
    return this.objects.get(key) ?? null;
  }
  async put(key: string, body: Uint8Array | string, { ifMatch, contentType = '', summary }: PutOptions = {}) {
    this.record('put ' + key);
    if (ifMatch !== undefined && (this.objects.get(key)?.etag ?? null) !== ifMatch) throw new PreconditionFailed(key);
    const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
    const etag = 'e' + ++this.count;
    this.objects.set(key, { key, etag, size: bytes.length, contentType, summary: summary === undefined ? undefined : JSON.parse(JSON.stringify(summary)), body: bytes });
    return { etag };
  }
  async delete(key: string) {
    this.record('delete ' + key);
    this.objects.delete(key);
  }
  async list(prefix: string): Promise<ObjectInfo[]> {
    this.record('list ' + prefix);
    return [...this.objects.values()].filter((o) => o.key.startsWith(prefix)).sort((a, b) => (a.key < b.key ? -1 : 1));
  }
}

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
  const publisher = new FakePublisher();
  const clock = { now: Date.parse('2026-12-28T00:00:00Z') };
  const logs: unknown[] = [];
  const app = createApp({
    storage, publisher, automation: true,
    auth: new LocalAuthenticator({ adminKey: ADMIN_KEY, automationToken: AUTOMATION_TOKEN, now: () => clock.now }),
    limiter: new MemoryRateLimiter(1000),
    links: { check: async () => [] },
    assets: async () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }),
    now: () => new Date(clock.now),
    log: (entry) => logs.push(entry),
    ...options,
  });
  let cookie = '';
  /** Signs in again, for tests that move the clock past the session. */
  const login = async () => {
    const response = await app(new Request(origin + '/admin/api/session', {
      method: 'POST', headers: { origin, 'x-frillab-admin': '1', 'content-type': 'application/json' }, body: JSON.stringify({ key: ADMIN_KEY }),
    }));
    return (cookie = response.headers.get('set-cookie')?.split(';')[0] ?? '');
  };
  await login();

  /** `none` calls the API without credentials; `public` requests a site path. */
  const call = async (method: string, path: string, { body, as = 'admin', headers = {}, etag }: { body?: unknown; as?: 'admin' | 'automation' | 'none' | 'public'; headers?: Record<string, string>; etag?: string } = {}) => {
    const raw = body instanceof Uint8Array;
    const response = await app(new Request(origin + (as === 'public' ? path : '/admin/api' + path), {
      method,
      headers: {
        ...(as === 'admin' ? { cookie, origin, 'x-frillab-admin': '1' } : {}),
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
  return { app, call, login, storage, publisher, clock, logs, cookie };
}

export const article = (change: Partial<Article> = {}): Article => ({
  ...newArticle('en', new Date('2026-12-28T00:00:00Z')),
  title: 'A title', description: 'A summary', category: 'engineering', ...change,
});
export const markdown = (change: Partial<Article> = {}, body = 'Some text.') => serializeDocument({ article: article(change), body });
