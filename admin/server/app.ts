import { importSchema } from '../../news/schema';
import { sha256Hex } from '../../news/hash';
import { ArticleService } from './articles';
import type { Authenticator, Identity, RateLimiter } from './auth';
import { ApiError } from './errors';
import type { LinkChecker } from './links';
import { MediaService, readLimited } from './media';
import type { Publisher } from './publisher';
import { PublishingService } from './publishing';
import { PreconditionFailed, readJson, type StorageAdapter, writeJson } from './storage';

export type Services = {
  storage: StorageAdapter;
  auth: Authenticator;
  limiter: RateLimiter;
  links: LinkChecker;
  publisher: Publisher;
  automation: boolean;
  /** Serves the admin bundle for a path relative to /admin. */
  assets: (path: string, request: Request) => Promise<Response>;
  now?: () => Date;
  log?: (entry: Record<string, unknown>) => void;
};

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
type Route = [method: string, path: RegExp, roles: Identity['role'][], handler: (c: Context) => Promise<Response>];

export function createApp(services: Services) {
  const now = services.now ?? (() => new Date());
  const { storage } = services;
  const articles = new ArticleService(storage, services.links, now);
  const media = new MediaService(storage, now);
  const publishing = new PublishingService(storage, articles, media, services.publisher, now);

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
    const path = 'idempotency/' + (await sha256Hex(c.who.id + '\n' + c.url.pathname + '\n' + key)) + '.json';
    const request = await sha256Hex(payload);
    type Entry = { request: string; status: number | null; value: unknown };
    let claim: { etag: string } | null = null;
    try {
      claim = await writeJson(storage, path, { request, status: null, value: null } satisfies Entry, { ifMatch: null });
    } catch (error) {
      if (!(error instanceof PreconditionFailed)) throw error;
    }
    if (!claim) {
      const seen = await readJson<Entry>(storage, path);
      if (seen?.value.request !== request) throw new ApiError(422, 'request.idempotency_reused');
      if (seen.value.status === null) throw new ApiError(409, 'request.in_progress');
      return json(seen.value.value, seen.value.status, { 'idempotent-replay': 'true' });
    }
    try {
      const { status, value } = await run();
      await writeJson(storage, path, { request, status, value } satisfies Entry);
      return json(value, status);
    } catch (error) {
      // A failed attempt may be retried with the same key.
      await storage.delete(path);
      throw error;
    }
  };

  const all: Identity['role'][] = ['admin', 'automation'];
  const admin: Identity['role'][] = ['admin'];
  const id = '([a-z0-9-]{1,96})';
  const file = '([0-9a-f]{32}\\.[a-z0-9]{3,4})';
  const route = (method: string, path: string, roles: Identity['role'][], handler: Route[3]): Route => [method, new RegExp('^' + path + '$'), roles, handler];

  // Automation can validate, import drafts and add media. It has no path to approval or publishing.
  const routes: Route[] = [
    route('GET', '/session', all, async ({ who }) => json({ id: who.id, role: who.role, logout: Boolean(services.auth.logout) })),
    route('GET', '/articles', admin, async () => {
      const [list, job] = await Promise.all([articles.list(), publishing.active()]);
      return json({ articles: list, job });
    }),
    route('POST', '/articles', admin, async (c) => {
      const input = await body(c.request);
      return json(await articles.create(c.who, input.article, input.body), 201);
    }),
    route('POST', '/articles/import', all, async (c) => {
      const parsed = importSchema.safeParse(await body(c.request));
      if (!parsed.success) throw new ApiError(422, 'import.invalid', { detail: parsed.error.issues[0]?.message });
      return once(c, parsed.data.markdown, c.who.role === 'automation', async () => {
        const { saved, created } = await articles.import(c.who, parsed.data.markdown);
        const issues = await articles.validate(saved, { links: false });
        return { status: created ? 201 : 200, value: { id: saved.article.id, status: saved.article.status, contentHash: saved.contentHash, created, issues } };
      });
    }),
    route('GET', '/articles/' + id, admin, async ({ params }) => json(await articles.get(params[0]))),
    route('PUT', '/articles/' + id, admin, async (c) => {
      const input = await body(c.request);
      return json(await articles.save(c.who, c.params[0], etag(c.request), input.article, input.body, input.autosave === true ? 'autosave' : 'save'));
    }),
    route('DELETE', '/articles/' + id, admin, async (c) => {
      await articles.remove(c.who, c.params[0], etag(c.request));
      return json({ deleted: true });
    }),
    route('POST', '/articles/' + id + '/submit', admin, async (c) => json(await articles.submit(c.who, c.params[0], etag(c.request)))),
    route('POST', '/articles/' + id + '/approve', admin, async (c) => json(await articles.approve(c.who, c.params[0], etag(c.request), await body(c.request)))),
    route('POST', '/articles/' + id + '/return', admin, async (c) => json(await articles.sendBack(c.who, c.params[0], etag(c.request)))),
    route('GET', '/articles/' + id + '/history', admin, async ({ params }) => json(await articles.history(params[0]))),
    route('GET', '/articles/' + id + '/history/([0-9a-f-]+)', admin, async ({ params }) => json(await articles.revision(params[0], params[1]))),
    route('POST', '/articles/' + id + '/history/([0-9a-f-]+)', admin, async (c) => json(await articles.restore(c.who, c.params[0], etag(c.request), c.params[1]))),
    route('GET', '/publish', admin, async () => json({ jobs: await publishing.recent() })),
    route('POST', '/publish', admin, async (c) => {
      const input = await body(c.request);
      const ids = Array.isArray(input.ids) ? input.ids.filter((v) => typeof v === 'string') : [];
      const action = input.action === 'archive' ? 'archive' : 'publish';
      return once(c, JSON.stringify([action, ids]), false, async () => ({ status: 202, value: await publishing.start(c.who, ids, action) }));
    }),
    route('POST', '/publish/([0-9a-f-]+)/refresh', admin, async ({ params }) => json(await publishing.refresh(params[0]))),
    route('POST', '/publish/([0-9a-f-]+)/cancel', admin, async ({ params }) => json(await publishing.cancel(params[0]))),
    route('GET', '/media', admin, async () => json(await media.library(await articles.list()))),
    route('POST', '/media', all, async ({ who, request, url }) => {
      const result = await media.upload(who, request, url.searchParams);
      return json(result, result.duplicate ? 200 : 201);
    }),
    route('PATCH', '/media/' + file, admin, async (c) => json(await media.rename(c.params[0], (await body(c.request)).alt))),
    route('GET', '/media/' + file + '/file', admin, async ({ request, params }) => media.serve(request, params[0], 'admin')),
    route('POST', '/media/' + file + '/trash', admin, async (c) => {
      const result = await media.trash(c.params[0], await articles.list());
      await articles.audit(c.who, 'media.trash', undefined, c.params[0]);
      return json(result);
    }),
    route('POST', '/media/' + file + '/restore', admin, async ({ params }) => json(await media.untrash(params[0]))),
    route('DELETE', '/media/' + file, admin, async (c) => {
      await media.remove(c.params[0], await articles.list(), c.url.searchParams.get('history') === 'include');
      await articles.audit(c.who, 'media.delete', undefined, c.params[0]);
      return json({ deleted: true });
    }),
    route('DELETE', '/uploads/' + file, admin, async ({ params }) => {
      await media.discardUpload(params[0]);
      return json({ deleted: true });
    }),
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
      const cookie = await services.auth.login(String((await body(request)).key ?? ''));
      if (!cookie) throw new ApiError(401, 'auth.failed');
      return json({ ok: true }, 200, { 'set-cookie': cookie });
    }
    const who = await services.auth.identify(request);
    if (!who) throw new ApiError(401, 'auth.required');
    if (who.role === 'automation') {
      if (!services.automation) throw new ApiError(403, 'automation.disabled');
      if (!(await services.limiter.take(who.id))) throw new ApiError(429, 'request.rate_limited');
    } else if (unsafe && !sameOrigin) throw new ApiError(403, 'auth.csrf');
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

  return async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const publicFile = /^\/media\/([^/]+)$/.exec(url.pathname);
    try {
      if (publicFile) {
        if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
        return await media.serve(request, publicFile[1], 'public');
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
  };
}
