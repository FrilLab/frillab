import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AccessAuthenticator, LocalAuthenticator, MemoryRateLimiter } from '../admin/server/auth';
import { allowedUrl, HttpLinkChecker, isPrivateAddress } from '../admin/server/links';
import { nodeProbe } from '../admin/server/links-node';
import worker from '../admin/server/worker';
import { ADMIN_KEY, article, harness, markdown, origin, png } from './helpers';

const createArticle = async (h: Awaited<ReturnType<typeof harness>>, change = {}, body = 'Text') =>
  (await h.call('POST', '/articles', { body: { article: article(change), body } })).data;
const upload = (h: Awaited<ReturnType<typeof harness>>, bytes: Uint8Array, query = 'purpose=article', as: 'admin' | 'automation' | 'none' = 'admin') =>
  h.call('POST', '/media?' + query, { body: bytes, as });

test('every endpoint refuses anonymous requests', async () => {
  const h = await harness();
  const saved = await createArticle(h);
  const media = (await upload(h, png())).data.media.id;
  for (const [method, path] of [
    ['GET', '/session'], ['GET', '/articles'], ['POST', '/articles'], ['POST', '/articles/import'], ['GET', '/articles/' + saved.article.id],
    ['PUT', '/articles/' + saved.article.id], ['DELETE', '/articles/' + saved.article.id], ['POST', `/articles/${saved.article.id}/approve`],
    ['GET', `/articles/${saved.article.id}/history`], ['POST', '/publish'], ['GET', '/media'], ['POST', '/media'], ['GET', `/media/${media}/file`],
    ['DELETE', '/media/' + media], ['GET', '/nothing'],
  ]) assert.equal((await h.call(method, path, { as: 'none', ...(method === 'GET' ? {} : { body: {} }) })).status, 401, method + ' ' + path);
});

test('sessions expire, and forged or tampered cookies fail', async () => {
  const h = await harness();
  assert.equal((await h.call('GET', '/session')).status, 200);
  const [name, value] = h.cookie.split('=');
  const [expires, mac] = value.split('.');
  for (const forged of [`${name}=${Number(expires) + 9999}.${mac}`, `${name}=${expires}.${'0'.repeat(64)}`, `${name}=`])
    assert.equal((await h.call('GET', '/session', { as: 'none', headers: { cookie: forged } })).status, 401);
  h.clock.now += 8 * 3600_000 + 1000;
  assert.equal((await h.call('GET', '/session')).status, 401);
  assert.match((await new LocalAuthenticator({ adminKey: ADMIN_KEY }).login(ADMIN_KEY))!, /HttpOnly; SameSite=Strict/);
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
  const h = await harness({ limiter: new MemoryRateLimiter(3) });
  const attempt = async () => (await h.call('POST', '/session', { body: { key: 'wrong' } })).status;
  assert.deepEqual([await attempt(), await attempt(), await attempt()], [401, 401, 429]);
});

test('Cloudflare Access assertions are verified, not trusted', async () => {
  const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'k1' };
  const now = Date.parse('2026-12-28T00:00:00Z');
  const auth = new AccessAuthenticator({
    team: 'frillab', audience: 'aud', admins: ['owner@example.com'], automationClients: ['client.access'], now: () => now,
    fetch: async () => Response.json({ keys: [jwk] }),
  });
  const b64 = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
  const good = { iss: 'https://frillab.cloudflareaccess.com', aud: ['aud'], exp: now / 1000 + 60, email: 'Owner@example.com' };
  const identify = async (claims: object, { key = keys.privateKey, header = { alg: 'RS256', kid: 'k1' } as object, tamper = '' } = {}) => {
    const input = b64(header) + '.' + b64(claims);
    const signature = Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, Buffer.from(input))).toString('base64url');
    return auth.identify(new Request(origin, { headers: { 'cf-access-jwt-assertion': input + tamper + '.' + signature } }));
  };
  assert.deepEqual(await identify(good), { id: 'owner@example.com', role: 'admin' });
  assert.equal((await identify({ ...good, email: undefined, common_name: 'client.access' }))?.role, 'automation');
  assert.equal(await identify({ ...good, exp: now / 1000 - 1 }), null);
  assert.equal(await identify({ ...good, aud: ['another-app'] }), null);
  assert.equal(await identify({ ...good, iss: 'https://evil.cloudflareaccess.com' }), null);
  assert.equal(await identify({ ...good, email: 'someone@example.com' }), null);
  assert.equal(await identify({ ...good, email: undefined, common_name: 'unknown' }), null);
  assert.equal(await identify(good, { key: other.privateKey }), null);
  assert.equal(await identify(good, { tamper: 'x' }), null);
  assert.equal(await identify(good, { header: { alg: 'none', kid: 'k1' } }), null);
  assert.equal(await identify(good, { header: { alg: 'HS256', kid: 'k1' } }), null);
  assert.equal(await auth.identify(new Request(origin, { headers: { 'cf-access-authenticated-user-email': 'owner@example.com' } })), null);
});

test('the Worker fails closed without configuration and leaks no values', async () => {
  const response = await worker.fetch(new Request('https://frillab.com/admin/api/articles'), { GITHUB_TOKEN: 'secret-value' } as never, { waitUntil() {} });
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /secret-value|GITHUB/);
});

test('drafts save, keep history, and restore', async () => {
  const h = await harness();
  const first = await createArticle(h, {}, 'one');
  const { id } = first.article;
  const save = async (etag: string, body: string, autosave = false) => (await h.call('PUT', '/articles/' + id, { etag, body: { article: first.article, body, autosave } })).data;
  const second = await save(first.etag, 'two', true);
  assert.equal(second.revision, 1, 'a quick autosave adds no revision');
  h.clock.now += 11 * 60_000;
  const third = await save(second.etag, 'three', true);
  assert.equal(third.revision, 2, 'a later autosave does');
  const fourth = await save(third.etag, 'four');
  const same = await save(fourth.etag, 'four', true);
  assert.equal(same.etag, fourth.etag, 'saving identical text writes nothing');
  const { revisions } = (await h.call('GET', `/articles/${id}/history`)).data;
  assert.deepEqual(revisions.map((r: { revision: number }) => r.revision), [3, 2, 1]);
  const restored = (await h.call('POST', `/articles/${id}/history/${revisions[2].key}`, { etag: fourth.etag, body: {} })).data;
  assert.equal(restored.body, 'one\n');
  assert.equal(restored.revision, 4, 'restoring adds a version instead of removing newer ones');
});

test('concurrent edits conflict instead of overwriting each other', async () => {
  const h = await harness();
  const { etag, article: { id } } = await createArticle(h);
  const put = (body: string) => h.call('PUT', '/articles/' + id, { etag, body: { article: article({ id }), body } });
  const results = await Promise.all([put('from the laptop'), put('from the phone')]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const { revisions } = (await h.call('GET', `/articles/${id}/history`)).data;
  assert.equal(revisions.length, 3, 'the losing text is still in history');
  assert.equal((await h.call('PUT', '/articles/' + id, { body: { article: article({ id }), body: 'x' } })).status, 428);
});

test('clients cannot set workflow fields', async () => {
  const h = await harness();
  const forged = { status: 'published' as const, publishedAt: '2020-01-01T00:00:00Z', aliases: ['stolen'] };
  const created = await createArticle(h, forged);
  assert.deepEqual([created.article.status, created.article.publishedAt, created.article.aliases], ['draft', null, []]);
  const saved = (await h.call('PUT', '/articles/' + created.article.id, { etag: created.etag, body: { article: { ...created.article, ...forged }, body: 'new' } })).data;
  assert.deepEqual([saved.article.status, saved.article.publishedAt, saved.article.aliases, saved.approval], ['draft', null, [], null]);
});

test('approval needs review, confirmed sources and the exact text, and any edit voids it', async () => {
  const h = await harness();
  const sources = [{ title: 'S', url: 'https://example.com/a' }];
  let doc = await createArticle(h, { category: 'news', sources });
  const { id } = doc.article;
  const post = async (action: string, body: unknown = {}) => h.call('POST', `/articles/${id}/${action}`, { etag: doc.etag, body });
  assert.equal((await post('approve', { contentHash: doc.contentHash, sourcesConfirmed: true })).data.error.code, 'article.wrong_state');
  doc = (await post('submit')).data;
  assert.equal(doc.article.status, 'review');
  assert.equal((await post('approve', { contentHash: doc.contentHash })).data.error.code, 'sources.unconfirmed');
  assert.equal((await post('approve', { contentHash: 'other', sourcesConfirmed: true })).status, 409);
  const approved = (await post('approve', { contentHash: doc.contentHash, sourcesConfirmed: true })).data;
  assert.equal(approved.article.status, 'approved');
  for (const [change, body] of [[{}, 'edited'], [{ sources: [{ title: 'S', url: 'https://example.com/b' }] }, 'Text'], [{ cover: { media: 'a'.repeat(32) + '.webp', alt: 'x' } }, 'Text']] as const) {
    const h2 = h.storage.objects.get(`articles/${id}.json`)!;
    const saved = (await h.call('PUT', '/articles/' + id, { etag: approved.etag, body: { article: { ...approved.article, ...change }, body } })).data;
    assert.deepEqual([saved.article.status, saved.approval], ['draft', null]);
    h.storage.objects.set(`articles/${id}.json`, h2);
  }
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
  assert.equal((await h.call('GET', '/articles')).data.articles.length, 1);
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
  assert.deepEqual([library.usage.files, library.usage.sourceBytes, library.items[0].used], [1, 5000, false]);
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

test('an interrupted upload is visible, retryable and cleanable', async () => {
  const h = await harness();
  h.storage.fail = (call) => call.startsWith('put media-meta/');
  assert.equal((await upload(h, png())).status, 500);
  h.storage.fail = null;
  const [pending] = (await h.call('GET', '/media')).data.incomplete;
  assert.ok(pending.id);
  assert.equal((await h.call('DELETE', '/uploads/' + pending.id)).data.error.code, 'media.upload_active');
  h.clock.now += 3600_001;
  assert.equal((await h.call('DELETE', '/uploads/' + pending.id)).status, 200);
  assert.equal([...h.storage.objects.keys()].filter((k) => k.startsWith('media/') || k.startsWith('uploads/')).length, 0);
  assert.equal((await upload(h, png())).status, 201);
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
  assert.equal((await h.call('GET', '/media')).data.usage.files, 0);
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

test('listing the dashboard reads no article bodies', async () => {
  const h = await harness();
  for (let i = 0; i < 20; i++) await createArticle(h, { id: 'n' + i, slug: 'n' + i });
  h.storage.calls.length = 0;
  assert.equal((await h.call('GET', '/articles')).data.articles.length, 20);
  assert.deepEqual(h.storage.calls.filter((c) => !c.startsWith('get locks/')), ['list articles/']);
});

test('unexpected errors stay opaque', async () => {
  const h = await harness();
  h.storage.fail = () => true;
  const result = await h.call('GET', '/articles');
  assert.equal(result.status, 500);
  assert.doesNotMatch(JSON.stringify(result.data), /storage unavailable/);
  assert.match(JSON.stringify(h.logs), /storage unavailable/);
});
