import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { unstable_readConfig, unstable_startWorker } from 'wrangler';
import { openLocal, seedUsers } from '../admin/server/local';
import { R2Storage } from '../admin/server/storage-r2';
import { importNews } from '../scripts/import-news';

/** The real bundle in the real runtime, once for each of its addresses. */
let root: string;
type Running = Awaited<ReturnType<typeof unstable_startWorker>>;
let site: Running;
const get = async (path: string, init: { method?: string; headers?: Record<string, string> } = {}) => {
  const response = await site.fetch('https://frillab.com' + path, { redirect: 'manual', ...init });
  return { status: response.status, headers: response.headers, text: await response.text() };
};
const start = async (hostname: string, vars: Record<string, string>) => {
  const file = resolve('admin/wrangler.jsonc');
  const { triggers: _triggers, routes: _routes, ...config } = JSON.parse((await readFile(file, 'utf8')).replace(/^\s*\/\/.*$/gm, ''));
  const path = join(root, `${hostname}-${Object.keys(vars).length}.json`);
  await writeFile(path, JSON.stringify({ ...config, $schema: undefined, main: resolve('admin', config.main), assets: { ...config.assets, directory: resolve('admin', config.assets.directory) }, vars: { ...config.vars, ...vars } }));
  return unstable_startWorker({ config: path, dev: { persist: root, server: { port: 0 }, origin: { secure: true, hostname }, inspector: false, logLevel: 'none', watch: false } });
};
const access = { CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'frillab.cloudflareaccess.com', CLOUDFLARE_ACCESS_AUD: 'a'.repeat(64) };

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'frillab-worker-'));
  const { env, dispose } = await openLocal(root);
  await seedUsers(env.DB);
  await importNews({ db: env.DB, storage: new R2Storage(env.MEDIA_BUCKET), who: { id: 'local-admin', role: 'admin', name: 'admin' }, folder: 'content/news', apply: true });
  await dispose();
});
after(async () => {
  await rm(root, { recursive: true, force: true });
});

test('the Worker serves published articles, and only on the public address', { timeout: 40_000 }, async (t) => {
  site = await start('frillab.com', access);
  t.after(() => site.dispose());
  const list = await get('/ko/news');
  assert.equal(list.status, 200, list.text);
  const [, slug] = /href="(\/ko\/news\/[a-z0-9-]+)"/.exec(list.text.split('news-list')[1])!;
  const article = await get(slug + '?utm_source=x');
  assert.ok(article.status === 200 && article.text.includes('<article'));
  const asset = /href="(\/news\/assets\/[^"]+\.css)"/.exec(article.text)![1];
  assert.equal((await get(asset)).status, 200);
  assert.equal((await get('/sitemap.xml')).status, 200);
  assert.deepEqual([(await get('/ko/news/')).status, (await get('/ko/news/none')).status, (await get('/ko/news', { method: 'POST' })).status], [307, 404, 405]);
  for (const path of ['/admin/news', '/admin/api/articles', '/', '/newsletter']) assert.equal((await get(path)).status, 404, path);
});

test('the admin address asks for a verified token and never serves News', { timeout: 40_000 }, async (t) => {
  const cms = await start('cms.frillab.com', access);
  t.after(() => cms.dispose());
  const status = async (path: string, headers = {}) => (await cms.fetch('https://cms.frillab.com' + path, { headers, redirect: 'manual' })).status;
  assert.equal(await status('/'), 302);
  assert.equal(await status('/admin/api/articles'), 401);
  assert.equal(await status('/admin/api/articles', { 'cf-access-authenticated-user-email': 'owner@example.com', cookie: 'frillab_admin=admin.9999999999.' + '0'.repeat(64) }), 401);
  assert.equal(await status('/news'), 404);
});

test('a wrong setting stops everything, and no value is shown', { timeout: 40_000 }, async () => {
  for (const [hostname, path] of [['cms.frillab.com', '/admin/api/articles'], ['frillab.com', '/news']]) {
    const other = await start(hostname, { ...access, LOCAL_AUTH: 'secret-value' });
    try {
      const response = await other.fetch(`https://${hostname}${path}`);
      assert.equal(response.status, 503);
      assert.doesNotMatch(await response.text(), /secret-value|LOCAL/);
    } finally {
      await other.dispose();
    }
  }
});

test('the configuration caches public responses only, and holds no GitHub setting', async () => {
  const config = unstable_readConfig({ config: 'admin/wrangler.jsonc' }) as unknown as { exports: Record<string, { cache: { enabled: boolean } }>; cache?: unknown; routes: { pattern: string }[]; vars: object };
  assert.deepEqual(Object.entries(config.exports).map(([name, { cache }]) => [name, cache.enabled]), [['default', false], ['PublicSite', true]]);
  assert.deepEqual(config.routes.map(({ pattern }) => pattern), ['cms.frillab.com', 'frillab.com/news*', 'frillab.com/ko/news*', 'frillab.com/ja/news*', 'frillab.com/sitemap*', 'frillab.com/media/*']);
  assert.doesNotMatch(JSON.stringify(config.vars), /GITHUB/i);
});
