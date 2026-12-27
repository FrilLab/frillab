import { createApp } from './app';
import { AccessAuthenticator, type RateLimiter } from './auth';
import { fetchProbe, HttpLinkChecker } from './links';
import { GitHubPublisher } from './publisher-github';
import { type R2BucketLike, R2StorageAdapter } from './storage-r2';

type Env = {
  ASSETS: { fetch(request: Request | string): Promise<Response> };
  MEDIA_BUCKET: R2BucketLike;
  RATE_LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
  ACCESS_TEAM: string;
  ACCESS_AUDIENCE: string;
  ADMIN_EMAILS: string;
  AUTOMATION_ENABLED?: string;
  AUTOMATION_CLIENT_IDS?: string;
  GITHUB_REPOSITORY: string;
  GITHUB_BRANCH: string;
  GITHUB_TOKEN: string;
  SITE_URL: string;
};
const required = [
  'ASSETS', 'MEDIA_BUCKET', 'RATE_LIMITER', 'ACCESS_TEAM', 'ACCESS_AUDIENCE', 'ADMIN_EMAILS',
  'GITHUB_REPOSITORY', 'GITHUB_BRANCH', 'GITHUB_TOKEN', 'SITE_URL',
] as const satisfies (keyof Env)[];

const list = (value = '') => value.split(',').map((item) => item.trim()).filter(Boolean);
/** Reads the edge cache. `caches.default` exists only in Workers. */
const edge = () => (globalThis as { caches?: { default?: Cache } }).caches?.default;

let app: ReturnType<typeof createApp> | undefined;
function build(env: Env) {
  const limiter: RateLimiter = { take: async (key) => (await env.RATE_LIMITER.limit({ key })).success };
  return createApp({
    storage: new R2StorageAdapter(env.MEDIA_BUCKET),
    auth: new AccessAuthenticator({
      team: env.ACCESS_TEAM,
      audience: env.ACCESS_AUDIENCE,
      admins: list(env.ADMIN_EMAILS).map((email) => email.toLowerCase()),
      automationClients: list(env.AUTOMATION_CLIENT_IDS),
    }),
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
    assets: async (path, request) => {
      const base = new URL(request.url).origin;
      const found = await env.ASSETS.fetch(base + path);
      return found.status === 404 && !path.startsWith('/assets/') ? env.ASSETS.fetch(base + '/') : found;
    },
  });
}

export default {
  async fetch(request: Request, env: Env, context: { waitUntil(promise: Promise<unknown>): void }) {
    const missing = required.filter((name) => !env[name]);
    if (missing.length) {
      // Fail closed. Names help the operator; values never leave the environment.
      console.error({ code: 'config.missing', missing });
      return Response.json({ error: { code: 'config.missing' } }, { status: 503, headers: { 'cache-control': 'no-store' } });
    }
    app ??= build(env);
    const cacheable = request.method === 'GET' && new URL(request.url).pathname.startsWith('/media/') && !request.headers.has('range');
    const cache = cacheable ? edge() : undefined;
    const key = new URL(request.url).origin + new URL(request.url).pathname;
    const hit = await cache?.match(key);
    if (hit) return hit;
    const response = await app(request);
    if (cache && response.status === 200) context.waitUntil(cache.put(key, response.clone()));
    return response;
  },
};
