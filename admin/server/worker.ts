import { exports, WorkerEntrypoint } from 'cloudflare:workers';
import { createApp } from './app';
import { AccessAuthenticator } from './auth';
import { misconfigured } from './config';
import type { Database } from './db';
import { fetchProbe, HttpLinkChecker } from './links';
import { createPublicSite, publicRequest } from './public';
import { type R2BucketLike, R2Storage } from './storage-r2';

type Env = {
  ASSETS: { fetch(request: Request | string): Promise<Response> };
  DB: Database;
  MEDIA_BUCKET: R2BucketLike;
  RATE_LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: string;
  CLOUDFLARE_ACCESS_AUD: string;
  AUTOMATION_ENABLED?: string;
  SITE_URL: string;
  CMS_URL: string;
};

let site: ReturnType<typeof createPublicSite> | undefined;
/**
 * Everything readers get, and the only entrypoint with a shared cache (see `exports` in wrangler.jsonc).
 * The admin runs in the other one, so its responses cannot be stored, whatever headers they carry.
 */
export class PublicSite extends WorkerEntrypoint<Env> {
  fetch(request: Request) {
    const { env } = this;
    site ??= createPublicSite({ db: env.DB, storage: new R2Storage(env.MEDIA_BUCKET), assets: (path) => env.ASSETS.fetch('https://assets.local/news' + path) });
    return site(request);
  }
  /** A cache can only be cleared from the entrypoint that owns it. */
  async purge(tags: string[]) {
    if (!this.ctx.cache) throw new Error('Workers Cache is not enabled');
    const { success, errors } = await this.ctx.cache.purge({ tags });
    if (!success) throw new Error(errors.map((error) => `${error.code} ${error.message}`).join('; '));
  }
}

let app: ReturnType<typeof createApp> | undefined;
const build = (env: Env) =>
  createApp({
    db: env.DB,
    storage: new R2Storage(env.MEDIA_BUCKET),
    auth: new AccessAuthenticator({ teamDomain: env.CLOUDFLARE_ACCESS_TEAM_DOMAIN, audience: env.CLOUDFLARE_ACCESS_AUD }),
    limiter: { take: async (key) => (await env.RATE_LIMITER.limit({ key })).success },
    links: new HttpLinkChecker(fetchProbe),
    purge: (tags) => exports.PublicSite.purge(tags),
    automation: env.AUTOMATION_ENABLED === 'true',
    siteUrl: env.SITE_URL,
    assets: async (path, request) => {
      const base = new URL(request.url).origin;
      const found = await env.ASSETS.fetch(base + (path === '/' ? '/index.html' : path));
      return found.status === 404 && !path.startsWith('/assets/') ? env.ASSETS.fetch(base + '/index.html') : found;
    },
  });

export default {
  async fetch(request: Request, env: Env) {
    const problems = misconfigured(env);
    if (problems.length) {
      // Fail closed. Names help the operator; values never leave the environment.
      console.error({ code: 'config.invalid', problems });
      return Response.json({ error: { code: 'config.invalid' } }, { status: 503, headers: { 'cache-control': 'no-store' } });
    }
    const url = new URL(request.url);
    // Each address answers for one half only: no admin on the public one, no public cache behind Access.
    if (url.origin === env.CMS_URL) {
      if (url.pathname === '/') return Response.redirect(env.CMS_URL + '/admin/news', 302);
      app ??= build(env);
      return app.handle(request);
    }
    const reader = url.origin === env.SITE_URL ? publicRequest(request) : null;
    if (!reader) return new Response('Not found', { status: 404 });
    if (reader instanceof Response) return reader;
    // Pages are few and cached. Search has endless addresses, so it is limited per reader.
    if (url.pathname.endsWith('/search.json') && !(await env.RATE_LIMITER.limit({ key: 'search:' + (request.headers.get('cf-connecting-ip') ?? '') })).success)
      return new Response(null, { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': '60' } });
    return exports.PublicSite.fetch(reader);
  },

  async scheduled(_event: unknown, env: Env) {
    const problems = misconfigured(env);
    if (problems.length) throw new Error('config.invalid: ' + problems.join(', '));
    app ??= build(env);
    await app.maintain();
  },
};
