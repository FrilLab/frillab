import { createApp } from './app';
import { AccessAuthenticator, type RateLimiter } from './auth';
import type { Database } from './db';
import { fetchProbe, HttpLinkChecker } from './links';
import { GitHubPublisher } from './publisher-github';
import { type R2BucketLike, R2Storage } from './storage-r2';

type Env = {
  ASSETS: { fetch(request: Request | string): Promise<Response> };
  DB: Database;
  MEDIA_BUCKET: R2BucketLike;
  RATE_LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: string;
  CLOUDFLARE_ACCESS_AUD: string;
  AUTOMATION_ENABLED?: string;
  GITHUB_REPOSITORY: string;
  GITHUB_BRANCH: string;
  GITHUB_TOKEN: string;
  SITE_URL: string;
  CMS_URL: string;
};

const bindings = ['ASSETS', 'DB', 'MEDIA_BUCKET', 'RATE_LIMITER'] as const satisfies (keyof Env)[];
/** An origin without a path, so it can be compared and joined safely. */
const origin = /^https:\/\/[a-z0-9.-]+$/;
const settings = {
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: /^[a-z0-9-]+\.cloudflareaccess\.com$/,
  CLOUDFLARE_ACCESS_AUD: /^[0-9a-f]{64}$/,
  GITHUB_REPOSITORY: /^[\w.-]+\/[\w.-]+$/,
  GITHUB_BRANCH: /^[\w./-]+$/,
  GITHUB_TOKEN: /^\S{20,}$/,
  SITE_URL: origin,
  CMS_URL: origin,
} as const satisfies Partial<Record<keyof Env, RegExp>>;
/** Settings of the local test sign-in. Seeing one here means a development setup reached production. */
const localOnly = ['LOCAL_AUTH', 'LOCAL_ADMIN_KEY', 'AUTOMATION_TOKEN'];

/** Names of settings that are missing, malformed or must not exist. */
export const misconfigured = (env: Record<string, unknown>) => [
  ...bindings.filter((name) => !env[name]),
  ...Object.entries(settings).filter(([name, pattern]) => typeof env[name] !== 'string' || !pattern.test(env[name])).map(([name]) => name),
  ...localOnly.filter((name) => name in env),
];

/** Reads the edge cache. `caches.default` exists only in Workers. */
const edge = () => (globalThis as { caches?: { default?: Cache } }).caches?.default;

let app: ReturnType<typeof createApp> | undefined;
function build(env: Env) {
  const limiter: RateLimiter = { take: async (key) => (await env.RATE_LIMITER.limit({ key })).success };
  return createApp({
    db: env.DB,
    storage: new R2Storage(env.MEDIA_BUCKET),
    auth: new AccessAuthenticator({ teamDomain: env.CLOUDFLARE_ACCESS_TEAM_DOMAIN, audience: env.CLOUDFLARE_ACCESS_AUD }),
    limiter,
    links: new HttpLinkChecker(fetchProbe),
    publisher: new GitHubPublisher({
      repository: env.GITHUB_REPOSITORY,
      token: env.GITHUB_TOKEN,
      branch: env.GITHUB_BRANCH,
      siteUrl: env.SITE_URL,
      requiredChecks: ['validate', 'dependency-review'],
    }),
    automation: env.AUTOMATION_ENABLED === 'true',
    siteUrl: env.SITE_URL,
    assets: async (path, request) => {
      const base = new URL(request.url).origin;
      const found = await env.ASSETS.fetch(base + path);
      return found.status === 404 && !path.startsWith('/assets/') ? env.ASSETS.fetch(base + '/') : found;
    },
  });
}

export default {
  async fetch(request: Request, env: Env, context: { waitUntil(promise: Promise<unknown>): void }) {
    const problems = misconfigured(env);
    if (problems.length) {
      // Fail closed. Names help the operator; values never leave the environment.
      console.error({ code: 'config.invalid', problems });
      return Response.json({ error: { code: 'config.invalid' } }, { status: 503, headers: { 'cache-control': 'no-store' } });
    }
    app ??= build(env);
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/media/')) {
      // The admin answers on one address only. Another route to this Worker leads nowhere.
      if (url.origin !== env.CMS_URL) return new Response('Not found', { status: 404 });
      if (url.pathname === '/') return Response.redirect(env.CMS_URL + '/admin/news', 302);
      return app.handle(request);
    }
    const cache = request.method === 'GET' && !request.headers.has('range') ? edge() : undefined;
    const key = url.origin + url.pathname;
    const hit = await cache?.match(key);
    if (hit) return hit;
    const response = await app.handle(request);
    if (cache && response.status === 200) context.waitUntil(cache.put(key, response.clone()));
    return response;
  },

  async scheduled(_event: unknown, env: Env) {
    const problems = misconfigured(env);
    if (problems.length) throw new Error('config.invalid: ' + problems.join(', '));
    app ??= build(env);
    await app.maintain();
  },
};
