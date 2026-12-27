import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { createApp } from './app';
import { LocalAuthenticator, MemoryRateLimiter } from './auth';
import { HttpLinkChecker, type LinkChecker } from './links';
import { nodeProbe } from './links-node';
import { buildSite, LocalPublisher } from './publisher-local';
import { LocalStorageAdapter } from './storage-local';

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

export type LocalOptions = {
  root: string;
  port?: number;
  adminKey?: string;
  automationToken?: string;
  links?: LinkChecker;
  build?: (contentDir: string, outDir: string) => Promise<void>;
  seed?: string;
  now?: () => Date;
};

/** The whole platform without Cloudflare: same API, file storage, local builds. */
export async function startLocal(options: LocalOptions) {
  await mkdir(options.root, { recursive: true });
  const adminKey = options.adminKey ?? (await localKey(join(options.root, 'admin-key')));
  const publisher = new LocalPublisher({
    root: join(options.root, 'published'),
    seed: options.seed ?? join(repository, 'content'),
    build: options.build ?? buildSite(repository),
  });
  await publisher.prepare();
  const app = createApp({
    storage: new LocalStorageAdapter(join(options.root, 'storage')),
    auth: new LocalAuthenticator({ adminKey, automationToken: options.automationToken }),
    limiter: new MemoryRateLimiter(60),
    links: options.links ?? new HttpLinkChecker(nodeProbe),
    publisher,
    automation: Boolean(options.automationToken),
    now: options.now,
    assets: async (path) => {
      const root = join(repository, 'dist-admin');
      const found = await staticFile(root, path);
      return found.status === 404 && !path.startsWith('/assets/') ? staticFile(root, '/index.html') : found;
    },
  });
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
    const dynamic = /^\/(?:admin(?:\/|$)|media\/)/.test(url.pathname);
    const response = dynamic ? await app(request) : await staticFile(publisher.site, url.pathname);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
  }
  // Loopback only: this server has development credentials.
  await new Promise<void>((done) => server.listen(options.port ?? 0, '127.0.0.1', done));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { url: `http://localhost:${port}`, adminKey, publisher, close: () => new Promise((done) => server.close(done)) };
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
  });
  console.log(`Site   ${url}/news\nAdmin  ${url}/admin/news\nKey    ${adminKey}`);
}
