import { importSchema } from '../../news/schema';
import { sha256Hex } from '../../news/hash';
import { ArticleService } from './articles';
import type { Authenticator, RateLimiter } from './auth';
import { type Database, pageOf, violates } from './db';
import { ApiError } from './errors';
import type { LinkChecker } from './links';
import { type MediaFilter, MediaService, readLimited } from './media';
import type { Publisher } from './publisher';
import { type PublishJob, PublishingService } from './publishing';
import { type BlobStorage, ObjectStore } from './storage';
import { type Identity, type Role, UserService } from './users';

export type Services = {
  db: Database;
  storage: BlobStorage;
  auth: Authenticator;
  limiter: RateLimiter;
  links: LinkChecker;
  publisher: Publisher;
  automation: boolean;
  /** Origin of the public site, or empty when it is served from the same address. */
  siteUrl: string;
  /** Serves the admin bundle for a path relative to /admin. */
  assets: (path: string, request: Request) => Promise<Response>;
  now?: () => Date;
  log?: (entry: Record<string, unknown>) => void;
};
export type Session = { name: string; role: Role; siteUrl: string; signOutUrl: string | null };

const KEEP_IDEMPOTENCY_MS = 7 * 24 * 3600_000;
const MAX_JSON_BYTES = 1_500_000;
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', ...headers },
  });

export const adminHeaders = {
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; worker-src 'self'; connect-src 'self'; frame-src https://www.youtube-nocookie.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'strict-transport-security': 'max-age=31536000',
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

type Context = { request: Request; url: URL; who: Identity; params: string[] };
type Route = [method: string, path: RegExp, roles: readonly Role[], handler: (c: Context) => Promise<Response>];

export function createApp(services: Services) {
  const now = services.now ?? (() => new Date());
  const { db } = services;
  const store = new ObjectStore(db, services.storage, now);
  const users = new UserService(db, now);
  const articles = new ArticleService(db, store, services.links, now);
  const media = new MediaService(db, store, now);
  const publishing = new PublishingService(db, articles, media, services.publisher, now);

  const body = async (request: Request): Promise<Record<string, unknown>> => {
    if (!/^application\/json\b/.test(request.headers.get('content-type') ?? '')) throw new ApiError(415, 'request.type');
    try {
      const value = JSON.parse(new TextDecoder().decode(await readLimited(request, MAX_JSON_BYTES)));
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch (error) {
      if (error instanceof ApiError) throw error;
    }
    throw new ApiError(400, 'request.json');
  };
  const etag = (request: Request) => {
    const value = request.headers.get('if-match')?.replace(/^"|"$/g, '');
    if (!value) throw new ApiError(428, 'request.if_match');
    return value;
  };

  /** Replays the first response for a repeated key, and refuses a reused key with other content. */
  const once = async (c: Context, payload: string, required: boolean, run: () => Promise<{ status: number; value: unknown }>) => {
    const key = c.request.headers.get('idempotency-key');
    if (!key) {
      if (required) throw new ApiError(400, 'request.idempotency_key');
      const { status, value } = await run();
      return json(value, status);
    }
    if (key.length > 200) throw new ApiError(400, 'request.idempotency_key');
    const id = await sha256Hex(c.who.id + '\n' + c.url.pathname + '\n' + key);
    const request = await sha256Hex(payload);
    try {
      await db.prepare('INSERT INTO idempotency_keys (key, request_hash, created_at) VALUES (?, ?, ?)').bind(id, request, now().toISOString()).run();
    } catch (error) {
      if (!violates(error, 'idempotency_keys.key')) throw error;
      const seen = await db.prepare('SELECT * FROM idempotency_keys WHERE key = ?').bind(id).first<{ request_hash: string; status: number | null; response: string }>();
      if (seen?.request_hash !== request) throw new ApiError(422, 'request.idempotency_reused');
      if (seen.status === null) throw new ApiError(409, 'request.in_progress');
      return json(JSON.parse(seen.response), seen.status, { 'idempotent-replay': 'true' });
    }
    try {
      const { status, value } = await run();
      await db.prepare('UPDATE idempotency_keys SET status = ?, response = ? WHERE key = ?').bind(status, JSON.stringify(value), id).run();
      return json(value, status);
    } catch (error) {
      // A failed attempt may be retried with the same key.
      await db.prepare('DELETE FROM idempotency_keys WHERE key = ?').bind(id).run();
      throw error;
    }
  };

  /** A job as the person may see it: authors follow their own articles and learn nothing about others in the batch. */
  const visible = async (who: Identity, job: PublishJob | null): Promise<PublishJob | null> => {
    if (!job || reviewers.includes(who.role)) return job;
    const own = await articles.own(who, job.items.map((item) => item.id));
    return own.size ? { ...job, title: '', url: null, items: job.items.filter((item) => own.has(item.id)) } : null;
  };

  const admin: Role[] = ['admin'];
  const reviewers: Role[] = ['admin', 'editor'];
  const staff: Role[] = ['admin', 'editor', 'author'];
  const all: Role[] = [...staff, 'automation'];
  const id = '([a-z0-9-]{1,96})';
  const uuid = '([0-9a-f-]{36})';
  const file = '([0-9a-f]{32}\\.[a-z0-9]{3,4})';
  const route = (method: string, path: string, roles: Role[], handler: Route[3]): Route => [method, new RegExp('^' + path + '$'), roles, handler];

  // Roles are the first gate. Ownership and state are checked by the services for each article.
  // Automation can validate, import drafts and add media. It has no path to approval or publishing.
  const routes: Route[] = [
    route('GET', '/session', all, async ({ who }) =>
      json({ name: who.name, role: who.role, siteUrl: services.siteUrl, signOutUrl: services.auth.signOutUrl ?? null } satisfies Session)),
    route('GET', '/articles', staff, async ({ who, url: { searchParams: q } }) => {
      const [list, job, approved] = await Promise.all([
        articles.list(who, { status: q.get('status') ?? '', category: q.get('category') ?? '', topic: q.get('topic') ?? '', query: q.get('q') ?? '', page: pageOf(q.get('page')) }),
        publishing.active(),
        reviewers.includes(who.role) ? articles.approved() : [],
      ]);
      return json({ ...list, approved, job: reviewers.includes(who.role) ? job : null });
    }),
    route('POST', '/articles', staff, async (c) => {
      const input = await body(c.request);
      return json(await articles.create(c.who, input.article, input.body), 201);
    }),
    route('POST', '/articles/import', all, async (c) => {
      const parsed = importSchema.safeParse(await body(c.request));
      if (!parsed.success) throw new ApiError(422, 'import.invalid', { detail: parsed.error.issues[0]?.message });
      return once(c, parsed.data.markdown, c.who.role === 'automation', async () => {
        const { saved, created } = await articles.import(c.who, parsed.data.markdown, () => services.publisher.live());
        const issues = await articles.validate(saved, { links: false });
        return { status: created ? 201 : 200, value: { id: saved.article.id, status: saved.article.status, contentHash: saved.contentHash, created, issues } };
      });
    }),
    route('GET', '/articles/' + id, staff, async ({ who, params }) => {
      const [saved, job] = await Promise.all([articles.get(who, params[0]), publishing.active(params[0])]);
      return json({ ...saved, job: await visible(who, job) });
    }),
    route('PUT', '/articles/' + id, staff, async (c) => {
      const input = await body(c.request);
      return json(await articles.save(c.who, c.params[0], etag(c.request), input.article, input.body, input.autosave === true ? 'autosave' : 'save'));
    }),
    route('DELETE', '/articles/' + id, staff, async (c) => {
      await articles.remove(c.who, c.params[0], etag(c.request));
      return json({ deleted: true });
    }),
    route('GET', '/articles/' + id + '/export', staff, async ({ who, params }) => {
      const { name, markdown } = await articles.export(who, params[0]);
      return new Response(markdown, {
        headers: { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
      });
    }),
    route('POST', '/articles/' + id + '/submit', staff, async (c) => json(await articles.submit(c.who, c.params[0], etag(c.request)))),
    route('POST', '/articles/' + id + '/approve', reviewers, async (c) => json(await articles.approve(c.who, c.params[0], etag(c.request), await body(c.request)))),
    route('POST', '/articles/' + id + '/return', staff, async (c) => json(await articles.sendBack(c.who, c.params[0], etag(c.request), (await body(c.request)).note))),
    route('GET', '/articles/' + id + '/history', staff, async ({ who, params }) => json(await articles.history(who, params[0]))),
    route('GET', '/articles/' + id + '/history/' + uuid, staff, async ({ who, params }) => json(await articles.revision(who, params[0], params[1]))),
    route('POST', '/articles/' + id + '/history/' + uuid, staff, async (c) => json(await articles.restore(c.who, c.params[0], etag(c.request), c.params[1]))),

    route('GET', '/publish', reviewers, async ({ url }) => json(await publishing.recent(pageOf(url.searchParams.get('page'))))),
    route('POST', '/publish', reviewers, async (c) => {
      const input = await body(c.request);
      const ids = Array.isArray(input.ids) ? input.ids.filter((v) => typeof v === 'string') : [];
      if (input.action !== 'publish' && input.action !== 'archive' && input.action !== 'delete') throw new ApiError(422, 'publish.action');
      const { action } = input;
      return once(c, JSON.stringify([action, ids]), false, async () => ({ status: 202, value: await publishing.start(c.who, ids, action) }));
    }),
    route('GET', '/publish/([0-9a-f-]+)', reviewers, async ({ params }) => json(await publishing.get(params[0]))),
    route('POST', '/publish/([0-9a-f-]+)/refresh', staff, async ({ who, params }) => {
      if (!(await visible(who, await publishing.get(params[0])))) throw new ApiError(404, 'publish.not_found');
      return json(await visible(who, await publishing.refresh(params[0])));
    }),
    route('POST', '/publish/([0-9a-f-]+)/cancel', reviewers, async ({ params }) => json(await publishing.cancel(params[0]))),

    route('GET', '/media', staff, async ({ who, url: { searchParams: q } }) => {
      const view = q.get('view') as MediaFilter['view'];
      const page = pageOf(q.get('page'));
      const [list, usage] = await Promise.all([
        media.library(who, { view: ['images', 'unused', 'trash'].includes(view) ? view : 'all', page, source: q.get('source') ?? undefined, purpose: q.get('purpose') ?? undefined }),
        q.has('usage') && who.role !== 'author' ? media.usage() : null,
      ]);
      return json({ ...list, usage });
    }),
    route('POST', '/media', all, async ({ who, request, url }) => {
      const result = await media.upload(who, request, url.searchParams);
      return json(result, result.duplicate ? 200 : 201);
    }),
    route('PATCH', '/media/' + file, staff, async (c) => json(await media.rename(c.who, c.params[0], (await body(c.request)).alt))),
    route('GET', '/media/' + file + '/file', staff, async ({ who, request, params }) => media.serve(request, params[0], who)),
    route('POST', '/media/' + file + '/trash', admin, async ({ who, params }) => json(await media.trash(who, params[0]))),
    route('POST', '/media/' + file + '/restore', admin, async ({ who, params }) => json(await media.untrash(who, params[0]))),
    route('DELETE', '/media/' + file, admin, async (c) => {
      await media.remove(c.who, c.params[0], c.url.searchParams.get('history') === 'include');
      return json({ deleted: true });
    }),

    route('GET', '/users', admin, async () => json({ items: await users.list() })),
    route('POST', '/users', admin, async (c) => json(await users.create(c.who, await body(c.request)), 201)),
    route('PATCH', '/users/' + id, admin, async (c) => json(await users.update(c.who, c.params[0], await body(c.request)))),
  ];

  async function api(request: Request, url: URL): Promise<Response> {
    const path = url.pathname.slice('/admin/api'.length);
    const unsafe = !['GET', 'HEAD'].includes(request.method);
    const client = request.headers.get('cf-connecting-ip') ?? 'local';
    // The browser sends these on same-origin calls only; a cross-site form cannot.
    const sameOrigin = request.headers.get('origin') === url.origin && request.headers.get('x-frillab-admin') === '1';

    if (path === '/session' && services.auth.login && request.method === 'POST') {
      if (!sameOrigin) throw new ApiError(403, 'auth.csrf');
      if (!(await services.limiter.take('login:' + client))) throw new ApiError(429, 'request.rate_limited');
      const input = await body(request);
      const cookie = await services.auth.login(String(input.key ?? ''), String(input.user ?? 'admin'));
      if (!cookie) throw new ApiError(401, 'auth.failed');
      return json({ ok: true }, 200, { 'set-cookie': cookie });
    }
    const principal = await services.auth.identify(request);
    if (!principal) throw new ApiError(401, 'auth.required');
    const tool = principal.provider === 'access-service' || principal.subject === 'automation';
    if (tool && !services.automation) throw new ApiError(403, 'automation.disabled');
    if (!tool && unsafe && !sameOrigin) throw new ApiError(403, 'auth.csrf');
    const who = await users.resolve(principal);
    if ((tool || unsafe) && !(await services.limiter.take(who.id))) throw new ApiError(429, 'request.rate_limited');
    if (path === '/session' && request.method === 'DELETE' && services.auth.logout)
      return json({ ok: true }, 200, { 'set-cookie': services.auth.logout });

    let known = false;
    for (const [method, pattern, roles, handler] of routes) {
      const match = pattern.exec(path);
      if (!match) continue;
      known = true;
      if (method !== request.method) continue;
      if (!roles.includes(who.role)) throw new ApiError(403, 'auth.forbidden');
      return handler({ request, url, who, params: match.slice(1) });
    }
    throw new ApiError(known ? 405 : 404, 'request.not_found');
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const publicFile = /^\/media\/([^/]+)$/.exec(url.pathname);
    try {
      if (publicFile) {
        if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
        return await media.serve(request, publicFile[1], null);
      }
      if (url.pathname.startsWith('/admin/api/')) return await api(request, url);
      if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
        const response = await services.assets(url.pathname.slice('/admin'.length) || '/', request);
        const headers = new Headers(response.headers);
        for (const [name, value] of Object.entries(adminHeaders)) headers.set(name, value);
        if (!url.pathname.startsWith('/admin/assets/')) headers.set('cache-control', 'private, no-store');
        return new Response(response.body, { status: response.status, headers });
      }
      return new Response('Not found', { status: 404 });
    } catch (error) {
      if (error instanceof ApiError) return json({ error: { code: error.code, ...error.extra } }, error.status);
      const incident = crypto.randomUUID().slice(0, 8);
      (services.log ?? console.error)({ incident, path: url.pathname, error: error instanceof Error ? error.stack : String(error) });
      return json({ error: { code: 'server.error', detail: incident } }, 500);
    }
  }

  /** Runs on a schedule: moves a publication along and removes leftovers. One failure does not stop the rest. */
  async function maintain() {
    const before = new Date(now().getTime() - KEEP_IDEMPOTENCY_MS).toISOString();
    const results = await Promise.allSettled([
      publishing.advance(),
      store.sweep(),
      db.prepare('DELETE FROM idempotency_keys WHERE created_at < ?').bind(before).run(),
    ]);
    for (const result of results) if (result.status === 'rejected') (services.log ?? console.error)({ task: 'maintain', error: String(result.reason) });
  }

  return { handle, maintain, users, articles };
}
