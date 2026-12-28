import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { getPlatformProxy } from 'wrangler';
import { newsLocales } from '../../news/schema';
import { createApp } from './app';
import { MemoryRateLimiter } from './auth';
import { LocalAuthenticator, localUsers } from './auth-local';
import type { Database } from './db';
import { HttpLinkChecker, type LinkChecker } from './links';
import { nodeProbe } from './links-node';
import { createPublicSite, publicRequest } from './public';
import { type R2BucketLike, R2Storage } from './storage-r2';
import type { Identity } from './users';

const repository = resolve(import.meta.dirname, '../..');
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.gif': 'image/gif', '.json': 'application/json',
  '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8',
};

/** Serves a folder with the same extensionless URLs as Workers Static Assets. */
async function staticFile(root: string, path: string): Promise<Response> {
  const clean = normalize(decodeURIComponent(path)).replaceAll('\\', '/');
  if (clean.includes('..') || clean.includes('\0')) return new Response('Not found', { status: 404 });
  const candidates = clean.endsWith('/') ? [clean + 'index.html'] : extname(clean) ? [clean] : [clean + '.html'];
  for (const name of candidates) {
    const bytes = await readFile(join(root, name)).catch(() => null);
    if (bytes) return new Response(new Uint8Array(bytes), { headers: { 'content-type': types[extname(name)] ?? 'application/octet-stream', 'cache-control': 'no-cache' } });
  }
  const missing = await readFile(join(root, '404.html')).catch(() => null);
  return new Response(missing ? new Uint8Array(missing) : 'Not found', { status: 404, headers: { 'content-type': types['.html'] } });
}

/** The News bundle, as the ASSETS binding serves it in production. */
export const newsAssets = (path: string) => staticFile(join(repository, 'dist-admin/news'), path);

/** Cloudflare's own local D1 and R2, set up from the same file as production. `persist: null` keeps nothing. */
export async function openLocal(persist: string | null) {
  const proxy = await getPlatformProxy<{ DB: Database; MEDIA_BUCKET: R2BucketLike }>({
    configPath: join(repository, 'admin/wrangler.jsonc'),
    persist: persist === null ? false : { path: join(persist, 'v3') },
  });
  await migrateLocal(proxy.env.DB);
  return proxy;
}

/** Applies new migrations, and records them where `wrangler d1 migrations` looks. */
async function migrateLocal(db: Database) {
  await db.prepare('CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)').run();
  const { results } = await db.prepare('SELECT name FROM d1_migrations').all<{ name: string }>();
  const folder = join(repository, 'admin/migrations');
  for (const name of (await readdir(folder)).filter((file) => file.endsWith('.sql')).sort()) {
    if (results.some((row) => row.name === name)) continue;
    const sql = (await readFile(join(folder, name), 'utf8')).replace(/^\s*--.*$/gm, '');
    const statements = sql.split(/;\s*(?:\n|$)/).filter((part) => part.trim());
    await db.batch([...statements.map((part) => db.prepare(part)), db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').bind(name)]);
  }
}

/** One account per role. They exist only in local databases, under the `local` provider. */
export const seedUsers = (db: Database) =>
  db.batch(
    [...localUsers, 'automation'].map((name) =>
      db
        .prepare(`INSERT OR IGNORE INTO users (id, identity_provider, identity_subject, email, role, created_at, updated_at) VALUES (?, 'local', ?, ?, ?, ?, ?)`)
        .bind('local-' + name, name, name === 'automation' ? null : name + '@localhost', name, ...Array(2).fill('2026-01-01T00:00:00.000Z')),
    ),
  );

export type LocalOptions = {
  root: string;
  port?: number;
  adminKey?: string;
  automationToken?: string;
  links?: LinkChecker;
  now?: () => Date;
  /** Loads the articles in `content/` into a new, empty database, so there is something to try. */
  samples?: boolean;
  /** Serves the admin through Vite, which updates an open page while its code is edited. */
  dev?: boolean;
};

/** The whole platform without an account: the same code as production on Cloudflare's local D1 and R2. */
export async function startLocal(options: LocalOptions) {
  await mkdir(options.root, { recursive: true });
  const adminKey = options.adminKey ?? (await localKey(join(options.root, 'admin-key')));
  const { env, dispose } = await openLocal(join(options.root, 'cloudflare'));
  await seedUsers(env.DB);
  const storage = new R2Storage(env.MEDIA_BUCKET);
  // No shared cache here: every request shows what D1 and R2 hold now.
  const site = createPublicSite({ db: env.DB, storage, now: options.now, assets: newsAssets });
  const app = createApp({
    db: env.DB,
    storage,
    auth: new LocalAuthenticator({ adminKey, automationToken: options.automationToken }),
    limiter: new MemoryRateLimiter(240),
    links: options.links ?? new HttpLinkChecker(nodeProbe),
    purge: async () => {},
    automation: Boolean(options.automationToken),
    siteUrl: '',
    now: options.now,
    assets: async (path) => {
      const root = join(repository, 'dist-admin');
      const found = await staticFile(root, path);
      return found.status === 404 && !path.startsWith('/assets/') ? staticFile(root, '/index.html') : found;
    },
  });
  // Only once: an article that was changed or deleted here must not come back with the next start.
  if (options.samples && !(await env.DB.prepare('SELECT 1 AS used FROM audit_logs LIMIT 1').first())) {
    const admin: Identity = { id: 'local-admin', role: 'admin', name: 'admin@localhost' };
    for (const locale of newsLocales)
      for (const name of await readdir(join(repository, 'content/news', locale)).catch(() => []))
        await app.articles
          .import(admin, await readFile(join(repository, 'content/news', locale, name), 'utf8'), (doc, revision) => app.publishing.adopt(doc.article, doc.body, revision))
          .catch((error: Error) => console.error(`${name}: ${error.message}`));
  }
  const vite = options.dev ? await devAdmin() : null;
  // Production does this on a schedule. Now, because an older database may hold articles without public HTML.
  await app.maintain();
  const timer = setInterval(() => void app.maintain(), 60_000);
  const server = createServer((incoming, outgoing) => {
    respond(incoming, outgoing).catch((error) => {
      console.error(error);
      outgoing.writeHead(500).end();
    });
  });
  async function respond(incoming: IncomingMessage, outgoing: ServerResponse) {
    const url = new URL(incoming.url ?? '/', 'http://' + (incoming.headers.host ?? 'localhost'));
    const method = incoming.method ?? 'GET';
    const request = new Request(url, {
      method,
      headers: Object.entries(incoming.headers).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)] as [string, string]])),
      ...(['GET', 'HEAD'].includes(method) ? {} : { body: Readable.toWeb(incoming) as ReadableStream, duplex: 'half' }),
    } as RequestInit);
    const isAdmin = /^\/admin(?:\/|$)/.test(url.pathname);
    if (vite && isAdmin && !url.pathname.startsWith('/admin/api/')) return vite.serve(incoming, outgoing);
    const reader = isAdmin ? null : publicRequest(request);
    const response = isAdmin
      ? await app.handle(request)
      : reader instanceof Response
        ? reader
        : reader
          ? await site(reader)
          : await staticFile(join(repository, 'dist'), url.pathname === '/' ? '/index.html' : url.pathname);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
  }
  // Loopback only: this server has development credentials.
  await new Promise<void>((done) => server.listen(options.port ?? 0, '127.0.0.1', done));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://localhost:${port}`, adminKey,
    close: async () => {
      await vite?.close();
      clearInterval(timer);
      await new Promise((done) => server.close(done));
      await dispose();
    },
  };
}

async function devAdmin() {
  const { createServer: createVite } = await import('vite');
  const vite = await createVite({ configFile: join(repository, 'admin/vite.config.ts'), appType: 'custom', server: { middlewareMode: true } });
  return {
    close: () => vite.close(),
    serve: (incoming: IncomingMessage, outgoing: ServerResponse) =>
      vite.middlewares(incoming, outgoing, async () => {
        const page = await readFile(join(repository, 'admin/index.html'), 'utf8');
        outgoing.writeHead(200, { 'content-type': types['.html'], 'cache-control': 'no-store' }).end(await vite.transformIndexHtml(incoming.url ?? '/', page));
      }),
  };
}

async function localKey(file: string) {
  const saved = await readFile(file, 'utf8').catch(() => '');
  if (saved) return saved.trim();
  const key = randomBytes(24).toString('base64url');
  await writeFile(file, key + '\n', { mode: 0o600 });
  return key;
}

if (process.argv[1] === import.meta.filename) {
  const { url, adminKey } = await startLocal({
    root: join(repository, '.local'),
    port: Number(process.env.PORT ?? 8788),
    automationToken: process.env.AUTOMATION_TOKEN,
    samples: true,
    dev: process.argv.includes('--dev'),
  });
  console.log(`Site   ${url}/news\nAdmin  ${url}/admin/news\nKey    ${adminKey} (users: ${localUsers.join(', ')})`);
}
