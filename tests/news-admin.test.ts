import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AccessAuthenticator, MemoryRateLimiter } from '../admin/server/auth';
import { LocalAuthenticator } from '../admin/server/auth-local';
import { allowedUrl, HttpLinkChecker, isPrivateAddress } from '../admin/server/links';
import { nodeProbe } from '../admin/server/links-node';
import worker, { misconfigured } from '../admin/server/worker';
import { UserService } from '../admin/server/users';
import { ADMIN_KEY, article, database, harness, markdown, origin, png } from './helpers';

const createArticle = async (h: Awaited<ReturnType<typeof harness>>, change = {}, body = 'Text') =>
  (await h.call('POST', '/articles', { body: { article: article(change), body } })).data;
const upload = (h: Awaited<ReturnType<typeof harness>>, bytes: Uint8Array, query = 'purpose=article', as: 'admin' | 'author' | 'automation' | 'none' = 'admin') =>
  h.call('POST', '/media?' + query, { body: bytes, as });

test('every endpoint refuses anonymous requests', async () => {
  const h = await harness();
  const saved = await createArticle(h);
  const media = (await upload(h, png())).data.media.id;
  for (const [method, path] of [
    ['GET', '/session'], ['GET', '/articles'], ['POST', '/articles'], ['POST', '/articles/import'], ['GET', '/articles/' + saved.article.id],
    ['PUT', '/articles/' + saved.article.id], ['DELETE', '/articles/' + saved.article.id], ['POST', `/articles/${saved.article.id}/approve`],
    ['GET', `/articles/${saved.article.id}/history`], ['POST', '/publish'], ['GET', '/media'], ['POST', '/media'], ['GET', `/media/${media}/file`],
    ['DELETE', '/media/' + media], ['GET', '/users'], ['POST', '/users'], ['GET', '/publish'], ['GET', '/nothing'],
  ]) assert.equal((await h.call(method, path, { as: 'none', ...(method === 'GET' ? {} : { body: {} }) })).status, 401, method + ' ' + path);
});

test('sessions expire, and forged or tampered cookies fail', async () => {
  const h = await harness();
  assert.equal((await h.call('GET', '/session')).status, 200);
  const [name, value] = h.cookie.split('=');
  const [user, expires, mac] = value.split('.');
  for (const forged of [`${name}=${user}.${Number(expires) + 9999}.${mac}`, `${name}=editor.${expires}.${mac}`, `${name}=${user}.${expires}.${'0'.repeat(64)}`, `${name}=`])
    assert.equal((await h.call('GET', '/session', { as: 'none', headers: { cookie: forged } })).status, 401);
  h.clock.now += 8 * 3600_000 + 1000;
  assert.equal((await h.call('GET', '/session')).status, 401);
  assert.equal(await new LocalAuthenticator({ adminKey: ADMIN_KEY }).login(ADMIN_KEY, 'automation'), null);
  assert.match((await new LocalAuthenticator({ adminKey: ADMIN_KEY }).login(ADMIN_KEY, 'admin'))!, /HttpOnly; SameSite=Strict/);
});

test('cross-site requests cannot change anything', async () => {
  const h = await harness();
  const body = JSON.stringify({ article: article(), body: '' });
  const send = (headers: Record<string, string>) => h.app(new Request(origin + '/admin/api/articles', { method: 'POST', headers: { cookie: h.cookie, 'content-type': 'application/json', ...headers }, body }));
  assert.equal((await send({})).status, 403);
  assert.equal((await send({ origin: 'https://evil.example', 'x-frillab-admin': '1' })).status, 403);
  assert.equal((await send({ origin })).status, 403);
  assert.equal((await send({ origin, 'x-frillab-admin': '1', 'content-type': 'text/plain' })).status, 415);
  assert.equal((await send({ origin, 'x-frillab-admin': '1' })).status, 201);
});

test('login attempts are limited', async () => {
  const h = await harness({ limiter: new MemoryRateLimiter(5) }); // three of them sign in the test users
  const attempt = async () => (await h.call('POST', '/session', { body: { key: 'wrong' } })).status;
  assert.deepEqual([await attempt(), await attempt(), await attempt()], [401, 401, 429]);
});

test('Cloudflare Access assertions are verified, not trusted', async () => {
  const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'k1' };
  const now = Date.parse('2026-12-28T00:00:00Z');
  const auth = new AccessAuthenticator({
    teamDomain: 'frillab.cloudflareaccess.com', audience: 'aud', now: () => now,
    fetch: async () => Response.json({ keys: [jwk] }),
  });
  const b64 = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
  const good = { iss: 'https://frillab.cloudflareaccess.com', aud: ['aud'], exp: now / 1000 + 60, sub: 'user-1', email: 'Owner@example.com' };
  const identify = async (claims: object, { key = keys.privateKey, header = { alg: 'RS256', kid: 'k1' } as object, tamper = '' } = {}) => {
    const input = b64(header) + '.' + b64(claims);
    const signature = Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, Buffer.from(input))).toString('base64url');
    return auth.identify(new Request(origin, { headers: { 'cf-access-jwt-assertion': input + tamper + '.' + signature } }));
  };
  assert.deepEqual(await identify(good), { provider: 'access', subject: 'user-1', email: 'owner@example.com' });
  assert.deepEqual(await identify({ ...good, sub: '', email: undefined, common_name: 'client.access' }), { provider: 'access-service', subject: 'client.access', email: null });
  assert.equal(await identify({ ...good, exp: now / 1000 - 1 }), null);
  assert.equal(await identify({ ...good, aud: ['another-app'] }), null);
  assert.equal(await identify({ ...good, iss: 'https://evil.cloudflareaccess.com' }), null);
  assert.equal(await identify({ ...good, exp: undefined }), null);
  assert.equal(await identify({ ...good, sub: undefined }), null);
  assert.equal(await identify(good, { key: other.privateKey }), null);
  assert.equal(await identify(good, { tamper: 'x' }), null);
  assert.equal(await identify(good, { header: { alg: 'none', kid: 'k1' } }), null);
  assert.equal(await identify(good, { header: { alg: 'HS256', kid: 'k1' } }), null);
  assert.equal(await auth.identify(new Request(origin, { headers: { 'cf-access-authenticated-user-email': 'owner@example.com' } })), null);
});

const production = {
  ASSETS: { fetch: async () => new Response('app') }, DB: {}, MEDIA_BUCKET: {}, RATE_LIMITER: {},
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'frillab.cloudflareaccess.com', CLOUDFLARE_ACCESS_AUD: 'a'.repeat(64),
  GITHUB_REPOSITORY: 'FrilLab/frillab', GITHUB_BRANCH: 'main', GITHUB_TOKEN: 'secret-value-of-the-token',
  SITE_URL: 'https://frillab.com', CMS_URL: 'https://cms.frillab.com',
};
test('the Worker fails closed on missing, malformed or local settings, and leaks no values', async () => {
  assert.deepEqual(misconfigured(production), []);
  assert.deepEqual(misconfigured({ ...production, DB: undefined, CLOUDFLARE_ACCESS_AUD: 'placeholder', SITE_URL: 'http://frillab.com/' }), ['DB', 'CLOUDFLARE_ACCESS_AUD', 'SITE_URL']);
  assert.deepEqual(misconfigured({ ...production, LOCAL_AUTH: '' }), ['LOCAL_AUTH'], 'test sign-in must not exist in production');
  const response = await worker.fetch(new Request('https://cms.frillab.com/admin/api/articles'), { ...production, LOCAL_AUTH: '1' } as never, { waitUntil() {} });
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /secret-value|GITHUB|LOCAL/);
  await assert.rejects(worker.scheduled(null, {} as never), /config\.invalid/);
});

test('the admin answers only on its own address, and never without a verified token', async () => {
  const get = (url: string, headers = {}) => worker.fetch(new Request(url, { headers, redirect: 'manual' }), production as never, { waitUntil() {} });
  for (const url of ['https://frillab.com/admin/news', 'https://frillab-admin.example.workers.dev/admin/api/articles', 'https://cms.frillab.com.evil.example/admin']) assert.equal((await get(url)).status, 404, url);
  assert.equal((await get('https://cms.frillab.com/')).headers.get('location'), 'https://cms.frillab.com/admin/news');
  assert.equal((await get('https://cms.frillab.com/admin/api/articles')).status, 401);
  assert.equal((await get('https://cms.frillab.com/admin/api/articles', { 'cf-access-authenticated-user-email': 'owner@example.com', cookie: 'frillab_admin=admin.9999999999.' + '0'.repeat(64) })).status, 401);
});

test('accounts decide access: strangers are refused, invitations bind once, deactivation is immediate', async () => {
  const users = new UserService(await database(), () => new Date());
  const admin = { id: 'local-admin', role: 'admin' as const, name: 'admin' };
  const person = { provider: 'access' as const, subject: 'sub-1', email: 'writer@example.com' };
  await assert.rejects(users.resolve(person), { code: 'auth.no_account' }, 'the first visitor gets nothing');
  const { id, linked } = await users.create(admin, { name: ' Writer@Example.com ', role: 'author' });
  assert.equal(linked, false);
  await assert.rejects(users.create(admin, { name: 'writer@example.com', role: 'admin' }), { code: 'user.exists' });
  for (const [input, code] of [[{ name: 'x@example.com', role: 'owner' }, 'user.role'], [{ name: 'nobody', role: 'author' }, 'user.name']] as const) await assert.rejects(users.create(admin, input), { code });
  assert.deepEqual(await users.resolve(person), { id, role: 'author', name: 'writer@example.com' });
  await assert.rejects(users.resolve({ ...person, subject: 'sub-2' }), { code: 'auth.no_account' }, 'the same address with another identity is another person');
  await assert.rejects(users.resolve({ ...person, provider: 'local' }), { code: 'auth.no_account' });
  await users.update(admin, id, { active: false });
  await assert.rejects(users.resolve(person), { code: 'auth.inactive' });
  await users.update(admin, id, { active: true, role: 'editor' });
  assert.equal((await users.resolve({ ...person, subject: 'sub-2' })).role, 'editor', 'reactivation accepts a new identity');
  await assert.rejects(users.update(admin, 'local-admin', { role: 'author' }), { code: 'user.self' });
  await assert.rejects(users.update({ ...admin, id: 'local-editor' }, id, { role: 'admin' }), { code: 'auth.forbidden' }, 'only a current administrator changes roles');
  const tool = await users.create(admin, { name: 'abcdef123456.access', role: 'automation' });
  assert.equal((await users.resolve({ provider: 'access-service', subject: 'abcdef123456.access', email: null })).role, 'automation');
  await assert.rejects(users.update(admin, tool.id, { role: 'admin' }), { code: 'user.role' }, 'a tool never becomes a person');
});

test('a deactivated account loses its open session', async () => {
  const h = await harness();
  assert.equal((await h.call('GET', '/articles', { as: 'editor' })).status, 200);
  const list = (await h.call('GET', '/users')).data.items as { id: string; role: string }[];
  const editor = list.find((u) => u.role === 'editor')!;
  // Not a UUID, like the first administrator that is registered with SQL.
  assert.equal((await h.call('PATCH', '/users/' + editor.id, { body: { active: false } })).data.active, false);
  const refused = await h.call('GET', '/articles', { as: 'editor' });
  assert.deepEqual([refused.status, refused.data.error.code], [403, 'auth.inactive']);
});

test('roles: an author writes, someone else approves, and only an administrator manages', async () => {
  const h = await harness();
  const mine = (await h.call('POST', '/articles', { as: 'author', body: { article: article({ slug: 'mine' }), body: 'Text' } })).data;
  const other = await createArticle(h, { slug: 'other', title: 'Other' });
  const path = '/articles/' + mine.article.id;
  const foreign = '/articles/' + other.article.id;
  assert.deepEqual([mine.author, mine.actions], ['author@localhost', ['edit', 'submit', 'delete']]);

  assert.deepEqual((await h.call('GET', '/articles', { as: 'author' })).data.items.map((a: { id: string }) => a.id), [mine.article.id]);
  for (const [method, target] of [['GET', foreign], ['PUT', foreign], ['DELETE', foreign], ['GET', foreign + '/history'], ['GET', foreign + '/export'], ['POST', foreign + '/submit'], ['POST', foreign + '/return']])
    assert.equal((await h.call(method, target, { as: 'author', etag: other.etag, ...(method === 'GET' ? {} : { body: { article: other.article, body: 'x' } }) })).status, 404, method + ' ' + target);
  for (const [method, target] of [['GET', '/users'], ['POST', '/users'], ['GET', '/publish'], ['POST', '/publish'], ['POST', path + '/approve']])
    assert.equal((await h.call(method, target, { as: 'author', etag: mine.etag, ...(method === 'GET' ? {} : { body: { ids: [mine.article.id], action: 'publish' } }) })).status, 403, method + ' ' + target);
  assert.equal((await h.call('GET', '/users', { as: 'editor' })).status, 403);

  assert.equal((await h.call('PUT', path, { as: 'editor', etag: mine.etag, body: { article: mine.article, body: 'rewritten' } })).status, 403, 'an editor asks for changes instead of making them');
  assert.equal((await h.call('POST', path + '/approve', { as: 'editor', etag: mine.etag, body: { contentHash: mine.contentHash } })).status, 403, 'only an administrator skips the review');
  const review = (await h.call('POST', path + '/submit', { as: 'author', etag: mine.etag, body: {} })).data;
  assert.deepEqual([review.article.status, review.actions], ['review', ['edit', 'return', 'delete']]);

  const back = (await h.call('POST', path + '/return', { as: 'editor', etag: review.etag, body: { note: 'Name the version.' } })).data;
  assert.deepEqual([back.article.status, back.reviewNote], ['draft', 'Name the version.']);
  assert.equal((await h.call('GET', path, { as: 'author' })).data.reviewNote, 'Name the version.');
  const events = (await h.call('GET', path + '/history', { as: 'author' })).data.events;
  assert.deepEqual([events[0].action, events[0].detail, events[0].by], ['changes', 'Name the version.', 'editor@localhost']);

  const again = (await h.call('POST', path + '/submit', { as: 'author', etag: back.etag, body: {} })).data;
  assert.equal(again.reviewNote, null);
  const approved = (await h.call('POST', path + '/approve', { as: 'editor', etag: again.etag, body: { contentHash: again.contentHash } })).data;
  assert.deepEqual([approved.article.status, approved.actions], ['approved', ['return', 'publish']]);
  assert.equal((await h.call('POST', '/publish', { as: 'editor', body: { ids: [mine.article.id], action: 'publish' } })).status, 202);
  const following = (await h.call('GET', path, { as: 'author' })).data;
  assert.deepEqual([following.job.items.length, following.job.url], [1, null]);
  assert.equal((await h.call('POST', `/publish/${following.job.id}/refresh`, { as: 'author', body: {} })).status, 200);

  const own = (await h.call('POST', '/articles', { as: 'editor', body: { article: article({ slug: 'own', title: 'Own' }), body: 'Text' } })).data;
  const waiting = (await h.call('POST', `/articles/${own.article.id}/submit`, { as: 'editor', etag: own.etag, body: {} })).data;
  assert.equal((await h.call('POST', `/articles/${own.article.id}/approve`, { as: 'editor', etag: waiting.etag, body: { contentHash: waiting.contentHash } })).status, 403, 'nobody but an administrator approves their own article');
});

test('authors see their own media and nothing from other drafts', async () => {
  const h = await harness();
  const foreign = (await upload(h, png(8, 8, { seed: 1 }))).data.media.id;
  const own = (await upload(h, png(8, 8, { seed: 2 }), 'purpose=article', 'author')).data.media.id;
  const ids = async (as: 'author' | 'admin') => (await h.call('GET', '/media', { as })).data.items.map((m: { id: string }) => m.id).sort();
  assert.deepEqual(await ids('author'), [own]);
  assert.deepEqual(await ids('admin'), [own, foreign].sort());
  assert.equal((await h.call('GET', `/media/${foreign}/file`, { as: 'author' })).status, 404);
  assert.equal((await h.call('PATCH', '/media/' + foreign, { as: 'author', body: { alt: 'x' } })).status, 404);
  assert.equal((await h.call('POST', `/media/${own}/trash`, { as: 'author', body: {} })).status, 403);
  assert.equal((await upload(h, png(8, 8, { seed: 1 }), 'purpose=article', 'author')).data.duplicate, true);
  assert.equal((await ids('author')).length, 2, 'whoever has the file may use the stored copy');
});

test('drafts save, keep history, and restore', async () => {
  const h = await harness();
  const first = await createArticle(h, {}, 'one');
  const { id } = first.article;
  const save = async (etag: string, body: string, autosave = false) => (await h.call('PUT', '/articles/' + id, { etag, body: { article: first.article, body, autosave } })).data;
  const second = await save(first.etag, 'two', true);
  assert.equal(second.revision, 2, 'an autosave never replaces a deliberate save');
  h.clock.now += 5 * 60_000;
  const third = await save(second.etag, 'three', true);
  assert.equal(third.revision, 2, 'a quick autosave replaces the one before');
  h.clock.now += 6 * 60_000;
  const fourth = await save(third.etag, 'four', true);
  assert.equal(fourth.revision, 3, 'a long session still leaves regular revisions');
  const same = await save(fourth.etag, 'four');
  assert.equal(same.etag, fourth.etag, 'saving identical text writes nothing');
  assert.equal((await save(same.etag, 'five', true)).revision, 4, 'but a deliberate save is kept');
  const { revisions } = (await h.call('GET', `/articles/${id}/history`)).data;
  assert.deepEqual(revisions.map((r: { revision: number }) => r.revision), [4, 3, 2, 1]);
  const latest = (await h.call('GET', '/articles/' + id)).data;
  const restored = (await h.call('POST', `/articles/${id}/history/${revisions[3].id}`, { etag: latest.etag, body: {} })).data;
  assert.equal(restored.body, 'one\n');
  assert.equal(restored.revision, 5, 'restoring adds a version instead of removing newer ones');
  h.clock.now += 2 * 3600_000;
  await h.maintain();
  assert.equal([...h.storage.objects.keys()].length, 5, 'the text of the replaced autosave is gone, every revision still has its own');
});

test('concurrent edits conflict instead of overwriting each other', async () => {
  const h = await harness();
  const { etag, article: { id } } = await createArticle(h);
  const put = (body: string) => h.call('PUT', '/articles/' + id, { etag, body: { article: article({ id }), body } });
  const results = await Promise.all([put('from the laptop'), put('from the phone')]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const { revisions } = (await h.call('GET', `/articles/${id}/history`)).data;
  assert.equal(revisions.length, 3, 'the losing text is still in history');
  assert.equal(revisions.filter((r: { reason: string }) => r.reason === 'conflict').length, 1);
  const stale = await put('from a third tab');
  assert.deepEqual([stale.status, (await h.call('GET', `/articles/${id}/history`)).data.revisions.length], [409, 4], 'also when it arrives much later');
  const current = (await h.call('GET', '/articles/' + id)).data;
  const repeated = await h.call('PUT', '/articles/' + id, { etag, body: { article: current.article, body: current.body } });
  assert.equal(repeated.data.etag, current.etag, 'repeating a save whose answer was lost succeeds without a new version');
  assert.equal((await h.call('PUT', '/articles/' + id, { body: { article: article({ id }), body: 'x' } })).status, 428);
});

test('clients cannot set workflow fields', async () => {
  const h = await harness();
  const forged = { status: 'published' as const, publishedAt: '2020-01-01T00:00:00Z', aliases: ['stolen'] };
  const created = await createArticle(h, forged);
  assert.deepEqual([created.article.status, created.article.publishedAt, created.article.aliases], ['draft', null, []]);
  const saved = (await h.call('PUT', '/articles/' + created.article.id, { etag: created.etag, body: { article: { ...created.article, ...forged }, body: 'new' } })).data;
  assert.deepEqual([saved.article.status, saved.article.publishedAt, saved.article.aliases], ['draft', null, []]);
});

test('approval needs review, confirmed sources and the exact text, and any edit voids it', async () => {
  const h = await harness();
  const sources = [{ title: 'S', url: 'https://example.com/a' }];
  let doc = await createArticle(h, { category: 'news', sources });
  const { id } = doc.article;
  const post = async (action: string, body: unknown = {}) => h.call('POST', `/articles/${id}/${action}`, { etag: doc.etag, body });
  doc = (await post('submit')).data;
  assert.equal(doc.article.status, 'review');
  assert.equal((await post('approve', { contentHash: doc.contentHash })).data.error.code, 'sources.unconfirmed');
  assert.equal((await post('approve', { contentHash: 'other', sourcesConfirmed: true })).status, 409);
  const approved = (await post('approve', { contentHash: doc.contentHash, sourcesConfirmed: true })).data;
  assert.equal(approved.article.status, 'approved');
  let etag = approved.etag;
  for (const [change, text] of [[{}, 'edited'], [{ title: 'Another title' }, 'edited'], [{ sources: [{ title: 'S', url: 'https://example.com/b' }] }, 'edited']] as const) {
    const saved = (await h.call('PUT', '/articles/' + id, { etag, body: { article: { ...approved.article, ...change }, body: text } })).data;
    assert.equal(saved.article.status, 'draft');
    assert.equal((await h.call('POST', '/publish', { body: { ids: [id], action: 'publish' } })).data.error.code, 'publish.not_approved');
    const again = (await h.call('POST', `/articles/${id}/submit`, { etag: saved.etag, body: {} })).data;
    etag = (await h.call('POST', `/articles/${id}/approve`, { etag: again.etag, body: { contentHash: again.contentHash, sourcesConfirmed: true } })).data.etag;
  }
  assert.ok(etag);
});

test('a draft may lack a topic, a review may not', async () => {
  const h = await harness();
  const doc = await createArticle(h, { topic: undefined });
  const path = '/articles/' + doc.article.id;
  const refused = (await h.call('POST', path + '/submit', { etag: doc.etag, body: {} })).data;
  assert.deepEqual([refused.article.status, refused.validation.issues.map((i: { code: string }) => i.code)], ['draft', ['topic.missing']]);
  assert.equal((await h.call('PUT', path, { etag: refused.etag, body: { article: { ...doc.article, topic: 'news' }, body: 'x' } })).status, 422, 'only listed topics exist');
  const saved = (await h.call('PUT', path, { etag: refused.etag, body: { article: { ...doc.article, topic: 'open-source' }, body: 'x' } })).data;
  assert.equal((await h.call('POST', path + '/submit', { etag: saved.etag, body: {} })).data.article.status, 'review');
});

test('an administrator approves a draft directly, with the same checks', async () => {
  const h = await harness();
  const doc = await createArticle(h, { category: 'news', sources: [{ title: 'S', url: 'https://example.com/a' }] }, '');
  const approve = async (etag: string, contentHash: string, sourcesConfirmed: boolean) => (await h.call('POST', `/articles/${doc.article.id}/approve`, { etag, body: { contentHash, sourcesConfirmed } })).data;
  const refused = await approve(doc.etag, doc.contentHash, true);
  assert.deepEqual([refused.article.status, refused.validation.issues[0].code], ['draft', 'body.empty']);
  const fixed = (await h.call('PUT', '/articles/' + doc.article.id, { etag: refused.etag, body: { article: doc.article, body: 'Text' } })).data;
  assert.equal((await approve(fixed.etag, fixed.contentHash, false)).error.code, 'sources.unconfirmed');
  assert.equal((await approve(fixed.etag, fixed.contentHash, true)).article.status, 'approved');
});

test('a failed write keeps the previous version, can be repeated, and leaves nothing behind', async () => {
  const h = await harness();
  const doc = await createArticle(h, {}, 'safe');
  const id = doc.article.id;
  const save = () => h.call('PUT', '/articles/' + id, { etag: doc.etag, body: { article: doc.article, body: 'new' } });
  const current = async () => (await h.call('GET', '/articles/' + id)).data.body;

  h.storage.fail = (call) => call.startsWith('put content/');
  assert.equal((await save()).status, 500);
  h.storage.fail = null;
  assert.equal(await current(), 'safe\n', 'R2 failed: nothing changed');

  h.db.fail = () => true;
  assert.equal((await save()).status, 500);
  h.db.fail = null;
  assert.equal(await current(), 'safe\n', 'D1 failed after R2 succeeded: nothing changed');
  assert.equal(h.storage.objects.size, 2, 'the text of the failed save is an orphan');

  assert.equal((await save()).status, 200);
  await h.maintain();
  assert.equal(h.storage.objects.size, 3, 'a recent orphan may belong to a save in progress');
  h.clock.now += 2 * 3600_000;
  await h.maintain();
  assert.equal(h.storage.objects.size, 2, 'an old one is removed');
  assert.equal(await current(), 'new\n');
  assert.deepEqual(h.logs.filter((l) => JSON.stringify(l).includes('maintain')), []);

  await h.login();
  const latest = (await h.call('GET', '/articles/' + id)).data;
  assert.equal((await h.call('DELETE', '/articles/' + id, { etag: latest.etag })).status, 200);
  h.clock.now += 2 * 3600_000;
  await h.maintain();
  assert.equal(h.storage.objects.size, 0, 'deleting a draft deletes its text');
});

test('text is stored once per revision, apart from its metadata', async () => {
  const h = await harness();
  const doc = await createArticle(h, { title: 'Only in D1' }, 'Only in R2');
  const [[key, bytes]] = [...h.storage.objects];
  assert.match(key, new RegExp(`^content/posts/${doc.article.id}/revisions/[0-9a-f-]{36}\\.md$`));
  assert.equal(new TextDecoder().decode(bytes), 'Only in R2\n');
  const file = await h.call('GET', `/articles/${doc.article.id}/export`);
  assert.match(file.headers.get('content-disposition')!, /attachment; filename="[a-z0-9-]+\.en\.md"/);
  assert.match(file.data, /^---\n[\s\S]*title: Only in D1[\s\S]*\n---\n\nOnly in R2\n$/);
});

test('failed validation returns to draft with reasons', async () => {
  const h = await harness({ links: { check: async (urls) => urls.map((detail) => ({ code: 'link.broken', level: 'error' as const, detail })) } });
  const doc = await createArticle(h, { category: 'news', sources: [{ title: 'S', url: 'https://example.com/gone' }] }, '');
  const result = (await h.call('POST', `/articles/${doc.article.id}/submit`, { etag: doc.etag, body: {} })).data;
  assert.equal(result.article.status, 'draft');
  assert.deepEqual(result.validation.issues.map((i: { code: string }) => i.code), ['body.empty', 'link.broken']);
});

test('automation can only add drafts and media', async () => {
  const h = await harness();
  const doc = await createArticle(h);
  const path = '/articles/' + doc.article.id;
  for (const [method, target] of [
    ['GET', '/articles'], ['POST', '/articles'], ['GET', path], ['PUT', path], ['DELETE', path], ['POST', path + '/submit'], ['POST', path + '/approve'],
    ['POST', '/publish'], ['GET', '/media'], ['GET', path + '/history'],
  ]) assert.equal((await h.call(method, target, { as: 'automation', etag: doc.etag, ...(method === 'GET' ? {} : { body: { ids: [doc.article.id] } }) })).status, 403, method + ' ' + target);
  assert.equal((await upload(h, png(), 'purpose=article', 'automation')).status, 201);
  const off = await harness({ automation: false });
  assert.equal((await off.call('POST', '/articles/import', { as: 'automation', body: { markdown: markdown() } })).data.error.code, 'automation.disabled');
  const limited = await harness({ limiter: new MemoryRateLimiter(2) });
  const statuses = [];
  for (let i = 0; i < 3; i++) statuses.push((await limited.call('GET', '/session', { as: 'automation' })).status);
  assert.deepEqual(statuses, [200, 200, 429]);
});

test('imports are idempotent and always become drafts', async () => {
  const h = await harness();
  const send = (body: string, key?: string) => h.call('POST', '/articles/import', { as: 'automation', body: { markdown: body }, headers: key ? { 'idempotency-key': key } : {} });
  const source = markdown({ id: 'video-one', slug: 'video-one', origin: { tool: 'frilremotion', artifactId: 'render-1', aiAssisted: true } });
  assert.equal((await send(source)).data.error.code, 'request.idempotency_key');
  const first = await send(source, 'k1');
  assert.deepEqual([first.status, first.data.status, first.data.created], [201, 'draft', true]);
  const replay = await send(source, 'k1');
  assert.deepEqual([replay.status, replay.data, replay.headers.get('idempotent-replay')], [201, first.data, 'true']);
  const retry = await send(source, 'k2');
  assert.deepEqual([retry.status, retry.data.created], [200, false]);
  assert.equal((await send(markdown(), 'k1')).data.error.code, 'request.idempotency_reused');
  assert.equal((await send(source.replace('Some text', 'Other text'), 'k3')).data.error.code, 'article.exists');
  assert.equal((await send(source.replaceAll('video-one', 'video-two'), 'k4')).data.error.code, 'article.artifact_exists');
  assert.equal((await send(markdown({ status: 'published' }), 'k5')).data.error.code, 'import.not_draft');
  assert.equal((await send(markdown({ status: 'approved' }), 'k6')).data.error.code, 'import.not_draft');
  assert.equal((await send(source.replace('aiAssisted: true', 'aiAssisted: true\n  verified: true'), 'k7')).data.error.code, 'article.invalid');
  assert.equal((await h.call('GET', '/articles')).data.items.length, 1);
  assert.equal((await h.call('GET', '/articles', { as: 'author' })).data.items.length, 0, 'a draft from a tool belongs to the tool until someone reviews it');
  const parallel = await Promise.all(Array.from({ length: 5 }, () => send(markdown({ id: 'race', slug: 'race' }), 'same')));
  assert.equal(parallel.filter((r) => r.status === 201 && !r.headers.get('idempotent-replay')).length, 1);
});

test('uploads are deduplicated, measured and private until released', async () => {
  const h = await harness();
  const first = await upload(h, png(), `purpose=article&name=${encodeURIComponent('../../사진 <b>.png')}&alt=A&sourceBytes=5000&sourceHash=${'b'.repeat(64)}`);
  assert.equal(first.status, 201);
  const { id, name, sourceBytes } = first.data.media;
  assert.deepEqual([name, sourceBytes, first.data.media.public], ['사진 b.png', 5000, false]);
  const writes = h.storage.calls.filter((c) => c.startsWith('put media/')).length;
  const again = await upload(h, png());
  assert.deepEqual([again.status, again.data.duplicate, again.data.media.id], [200, true, id]);
  assert.equal(h.storage.calls.filter((c) => c.startsWith('put media/')).length, writes);

  const hidden = await h.call('GET', '/media/' + id, { as: 'public' });
  assert.deepEqual([hidden.status, hidden.headers.get('cache-control')], [404, 'no-store']);
  const own = await h.call('GET', `/media/${id}/file`);
  assert.equal(own.status, 200);
  assert.match(own.headers.get('cache-control')!, /^private/);
  assert.match(own.headers.get('content-security-policy')!, /default-src 'none'.*sandbox/);

  const library = (await h.call('GET', '/media')).data;
  assert.deepEqual([library.items.length, library.items[0].sourceBytes, library.items[0].used, library.more], [1, 5000, false, false]);
  assert.equal((await h.call('GET', '/media?usage=1')).data.usage.files, 1);
  assert.equal((await h.call('GET', `/media?purpose=article&source=${'b'.repeat(64)}`)).data.items[0].id, id);
  assert.equal((await h.call('GET', `/media?purpose=cover&source=${'b'.repeat(64)}`)).data.items.length, 0);
  for (const bad of ['../../etc/passwd', '%2e%2e%2fsecret', id + '/../x', 'media-meta'])
    assert.equal((await h.app(new Request(origin + '/media/' + bad))).status, 404, bad);
});

test('upload limits hold with and without a declared length', async () => {
  const h = await harness();
  assert.equal((await upload(h, png(), 'purpose=article', 'none')).status, 401);
  assert.equal((await upload(h, new TextEncoder().encode('<html><script>x</script>'))).status, 422);
  assert.equal((await upload(h, png(), 'purpose=anything')).status, 422);
  assert.equal((await upload(h, png(), 'purpose=clip')).data.error.code, 'media.clip_reason');
  assert.equal((await upload(h, new Uint8Array(20 * 1024 * 1024 + 1))).status, 413);
  let sent = 0;
  const endless = new ReadableStream({ pull(c) { sent++; c.enqueue(new Uint8Array(1024 * 1024)); } });
  const response = await h.app(new Request(origin + '/admin/api/media?purpose=article', { method: 'POST', headers: { cookie: h.cookie, origin, 'x-frillab-admin': '1' }, body: endless, duplex: 'half' } as RequestInit));
  assert.equal(response.status, 413);
  assert.ok(sent < 30, 'reading stopped early');
});

test('an interrupted upload can be repeated, and leaves nothing behind', async () => {
  const h = await harness();
  let batches = 0;
  h.db.fail = () => ++batches === 2; // after the bytes are stored, before the record is
  assert.equal((await upload(h, png())).status, 500);
  h.db.fail = null;
  assert.equal(h.storage.objects.size, 1);
  assert.equal((await h.call('GET', '/media')).data.items.length, 0, 'a file without a record is not offered');
  h.clock.now += 2 * 3600_000;
  await h.maintain();
  assert.equal(h.storage.objects.size, 0);
  const both = await Promise.all([upload(h, png()), upload(h, png())]);
  assert.deepEqual(both.map((r) => r.data.duplicate).sort(), [false, true]);
  h.clock.now += 2 * 3600_000;
  await h.maintain();
  assert.equal(h.storage.objects.size, 1, 'a stored file is never swept');
});

test('media is deleted only when unused, after a grace period, with history checked', async () => {
  const h = await harness();
  const { id } = (await upload(h, png())).data.media;
  const doc = await createArticle(h, {}, `![a](media:${id})`);
  assert.equal((await h.call('POST', `/media/${id}/trash`, { body: {} })).data.error.code, 'media.in_use');
  await h.call('PUT', '/articles/' + doc.article.id, { etag: doc.etag, body: { article: doc.article, body: 'no image' } });
  assert.equal((await h.call('DELETE', '/media/' + id)).data.error.code, 'media.grace_period');
  assert.equal((await h.call('POST', `/media/${id}/trash`, { body: {} })).status, 200);
  assert.equal((await h.call('DELETE', '/media/' + id)).data.error.code, 'media.grace_period');
  h.clock.now += 7 * 24 * 3600_000;
  await h.login();
  const kept = (await h.call('DELETE', '/media/' + id)).data.error;
  assert.deepEqual([kept.code, kept.detail], ['media.in_history', doc.article.id]);
  assert.equal((await h.call('DELETE', `/media/${id}?history=include`)).status, 200);
  assert.equal((await h.call('GET', '/media?usage=1')).data.usage.files, 0);
});

test('links to private or disguised addresses are refused at every hop', async () => {
  for (const ip of ['127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1', '224.0.0.1', '2002:7f00:1::'])
    assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['1.1.1.1', '172.32.0.1', '2606:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
  for (const url of ['http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'file:///etc/passwd', 'http://localhost/', 'https://user:pass@example.com/', 'https://example.com:8080/', 'http://metadata.internal/', 'http://intranet/'])
    assert.equal(allowedUrl(url), null, url);
  const visited: string[] = [];
  const checker = new HttpLinkChecker(async (url) => {
    visited.push(url.href);
    if (url.pathname === '/redirect') return { status: 302, location: 'http://169.254.169.254/latest/meta-data' };
    if (url.pathname === '/loop') return { status: 302, location: '/loop' };
    return { status: { '/ok': 200, '/gone': 404, '/blocked': 403 }[url.pathname] ?? 500, location: null };
  });
  const issues = await checker.check(['https://a.example/ok', 'https://a.example/gone', 'https://a.example/blocked', 'https://a.example/redirect', 'https://a.example/loop']);
  assert.deepEqual(Object.fromEntries(issues.map((i) => [new URL(i.detail!).pathname, i.code])), { '/gone': 'link.broken', '/blocked': 'link.unconfirmed', '/redirect': 'link.refused', '/loop': 'link.unconfirmed' });
  assert.ok(!visited.some((url) => url.includes('169.254')));
  assert.equal(await nodeProbe(new URL('http://localtest.me/'), 'HEAD', AbortSignal.timeout(5000)).catch(() => null), null, 'a public name resolving to loopback is refused');
});

test('the article list is filtered, searched and paged without reading any text', async () => {
  const h = await harness();
  for (let i = 0; i < 25; i++) {
    h.clock.now += 1000;
    await createArticle(h, { id: 'n' + i, slug: 'n' + i, title: i === 7 ? '100% 한글_제목' : 'Post ' + i, category: i % 5 ? 'engineering' : 'video', topic: i % 5 ? 'cloud' : undefined });
  }
  h.storage.calls.length = 0;
  const list = async (query = '') => (await h.call('GET', '/articles' + query)).data;
  const [first, second] = [await list(), await list('?page=2')];
  assert.deepEqual([first.items.length, first.more, first.items[0].id, second.items.length, second.more], [20, true, 'n24', 5, false]);
  assert.equal((await list('?category=video')).items.length, 5);
  assert.equal((await list('?status=approved')).items.length, 0);
  assert.deepEqual([(await list('?topic=cloud')).items.length, (await list('?topic=cloud&category=video')).items.length, (await list('?topic=ai')).items.length], [20, 0, 0]);
  assert.deepEqual([first.items[0].topic, first.items[4].topic], ['cloud', null]);
  assert.equal((await list('?status=draft&category=engineering&page=1')).items.length, 20);
  assert.deepEqual((await list('?q=' + encodeURIComponent('한글_'))).items.map((a: { id: string }) => a.id), ['n7']);
  assert.deepEqual([(await list('?q=%25')).items.length, (await list("?q=' OR 1=1 --")).items.length], [1, 0], 'search text is data, not a pattern or SQL');
  assert.deepEqual(h.storage.calls, []);
});

test('lists and checks use indexes instead of reading whole tables', async () => {
  const h = await harness();
  await createArticle(h, { slug: 'a' });
  h.db.queries.length = 0;
  for (const path of ['/articles', '/articles?status=draft', '/articles?category=news', '/articles?topic=ai', '/media', '/publish']) await h.call('GET', path);
  await h.call('GET', '/articles', { as: 'author' });
  const doc = await createArticle(h, { slug: 'b', title: 'B' });
  await h.call('POST', `/articles/${doc.article.id}/submit`, { etag: doc.etag, body: {} });
  for (const sql of new Set(h.db.queries.filter((q) => /^\s*SELECT/.test(q)))) {
    const count = (sql.match(/\?(?!\d)/g) ?? []).length || Math.max(0, ...[...sql.matchAll(/\?(\d)/g)].map((m) => Number(m[1])));
    const { results } = await h.db.prepare('EXPLAIN QUERY PLAN ' + sql).bind(...Array(count).fill('[]')).all<{ detail: string }>();
    for (const { detail } of results) assert.doesNotMatch(detail, /^SCAN (?!.*(USING|json_each|VIRTUAL|CONSTANT))/, sql + '\n' + detail);
  }
});

test('unexpected errors stay opaque', async () => {
  const h = await harness();
  const doc = await createArticle(h);
  h.storage.fail = () => true;
  const result = await h.call('GET', '/articles/' + doc.article.id);
  assert.equal(result.status, 500);
  assert.doesNotMatch(JSON.stringify(result.data), /storage unavailable/);
  assert.match(JSON.stringify(h.logs), /storage unavailable/);
});

test('a file uploaded again during cleanup keeps its bytes', async () => {
  const h = await harness();
  h.db.fail = (() => { let n = 0; return () => ++n === 2; })();
  assert.equal((await upload(h, png())).status, 500);
  h.db.fail = null;
  h.clock.now += 2 * 3600_000;
  // The cleanup has already chosen the leftover when the same file arrives again.
  let id = '';
  const { delete: remove } = h.storage;
  h.storage.delete = async (key) => {
    id ||= (await upload(h, png())).data.media.id;
    return remove.call(h.storage, key);
  };
  await h.login();
  await h.maintain();
  assert.equal((await h.call('GET', `/media/${id}/file`)).status, 200);
});

test('a small cover that equals its own thumbnail stays in the library', async () => {
  const h = await harness();
  const thumb = (await upload(h, png(), 'purpose=thumbnail')).data.media.id;
  const cover = (await upload(h, png(), `purpose=cover&alt=Small&name=small.png&sourceHash=${'c'.repeat(64)}&thumb=${thumb}`)).data.media;
  assert.equal(cover.id, thumb);
  const { items } = (await h.call('GET', '/media')).data;
  assert.deepEqual(items.map((m: { purpose: string; alt: string; name: string; thumb?: string }) => [m.purpose, m.alt, m.name, m.thumb]), [['cover', 'Small', 'small.png', undefined]]);
  assert.equal((await h.call('GET', `/media?purpose=cover&source=${'c'.repeat(64)}`)).data.items.length, 1);
});

test('deleting a cover keeps a thumbnail that is also used as an image', async () => {
  const h = await harness();
  const thumb = (await upload(h, png(4, 4, { seed: 1 }), 'purpose=thumbnail')).data.media.id;
  const cover = (await upload(h, png(8, 8, { seed: 2 }), 'purpose=cover&thumb=' + thumb)).data.media.id;
  await createArticle(h, {}, `![a](media:${thumb})`);
  assert.equal((await h.call('POST', `/media/${cover}/trash`, { body: {} })).status, 200);
  h.clock.now += 8 * 24 * 3600_000;
  await h.login();
  assert.equal((await h.call('DELETE', '/media/' + cover)).status, 200);
  assert.equal((await h.call('GET', `/media/${thumb}/file`)).status, 200);
});
