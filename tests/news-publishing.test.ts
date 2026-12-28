import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { GitHubPublisher } from '../admin/server/publisher-github';
import { LocalPublisher } from '../admin/server/publisher-local';
import { contentHash, parseDocument } from '../news/document';
import { article, harness, markdown, png } from './helpers';

type Harness = Awaited<ReturnType<typeof harness>>;
async function approved(h: Harness, change = {}, body = 'Text') {
  const created = (await h.call('POST', '/articles', { body: { article: article(change), body } })).data;
  return approve(h, created);
}
async function approve(h: Harness, doc: { etag: string; contentHash: string; article: { id: string } }) {
  const path = '/articles/' + doc.article.id;
  const review = (await h.call('POST', path + '/submit', { etag: doc.etag, body: {} })).data;
  assert.equal(review.article.status, 'review', JSON.stringify(review.validation ?? review));
  return (await h.call('POST', path + '/approve', { etag: review.etag, body: { contentHash: review.contentHash, sourcesConfirmed: true } })).data;
}
const publish = (h: Harness, ids: string[], action = 'publish') => h.call('POST', '/publish', { body: { ids, action } });
const refresh = async (h: Harness, id: string) => (await h.call('POST', `/publish/${id}/refresh`, { body: {} })).data;
const get = async (h: Harness, id: string) => (await h.call('GET', '/articles/' + id)).data;
const image = async (h: Harness, seed: number, query = 'purpose=article') => (await h.call('POST', '/media?' + query, { body: png(8, 8, { seed }) })).data.media.id as string;
const isPublic = async (h: Harness, id: string) => (await h.call('GET', '/media/' + id, { as: 'public' })).status === 200;

test('a batch goes from approval to confirmed deployment', async () => {
  const h = await harness();
  const thumb = await image(h, 1, 'purpose=thumbnail');
  const cover = await image(h, 2, 'purpose=cover&thumb=' + thumb);
  const a = await approved(h, { slug: 'one', cover: { media: cover, alt: 'x' } });
  const b = await approved(h, { slug: 'two', locale: 'ko', title: '둘' });
  const started = await publish(h, [a.article.id, b.article.id]);
  assert.equal(started.status, 202);
  assert.equal(h.publisher.jobs.length, 1, 'two articles share one build');
  const { changes } = h.publisher.jobs[0];
  assert.deepEqual(Object.keys(changes).sort(), [`content/media/${cover}.json`, `content/media/${thumb}.json`, 'content/news/en/one.md', 'content/news/ko/two.md'].sort());
  assert.equal(parseDocument(changes['content/news/en/one.md']!).article.status, 'published');
  assert.doesNotMatch(JSON.stringify(changes), /local-admin/, 'no operator identity reaches the public repository');

  assert.equal((await get(h, a.article.id)).article.status, 'publishing');
  assert.equal((await h.call('PUT', '/articles/' + a.article.id, { etag: (await get(h, a.article.id)).etag, body: { article: a.article, body: 'late edit' } })).status, 409);
  assert.equal(await isPublic(h, cover), false, 'nothing is exposed while checks run');
  assert.equal((await refresh(h, started.data.id)).state, 'checking');
  assert.ok(!h.publisher.calls.includes('release'));

  h.publisher.state = { state: 'ready' };
  h.publisher.deployed = false;
  assert.equal((await refresh(h, started.data.id)).state, 'deploying');
  assert.deepEqual([await isPublic(h, cover), await isPublic(h, thumb)], [true, true]);
  assert.equal((await get(h, a.article.id)).article.status, 'publishing', 'merged is not the same as live');
  h.publisher.deployed = true;
  assert.equal((await refresh(h, started.data.id)).state, 'done');
  const live = await get(h, a.article.id);
  assert.deepEqual([live.article.status, live.published.slug, live.actions], ['published', 'one', ['edit', 'archive']]);
  const file = await h.call('GET', '/media/' + cover, { as: 'public' });
  assert.match(file.headers.get('cache-control')!, /public.*immutable/);
  assert.equal((await h.call('GET', '/media/' + cover, { as: 'public', headers: { 'if-none-match': file.headers.get('etag')! } })).status, 304);
  const part = await h.call('GET', '/media/' + cover, { as: 'public', headers: { range: 'bytes=0-3' } });
  assert.deepEqual([part.status, (await part.response.arrayBuffer()).byteLength], [206, 4]);
});

test('unapproved or changed articles never reach the publisher', async () => {
  const h = await harness();
  const good = await approved(h);
  const draft = (await h.call('POST', '/articles', { body: { article: article(), body: 'x' } })).data;
  const result = await publish(h, [good.article.id, draft.article.id]);
  assert.equal(result.data.error.code, 'publish.not_approved');
  assert.equal((await get(h, good.article.id)).article.status, 'approved', 'the whole batch rolled back');
  // Text altered in storage after approval no longer matches what was approved.
  const [key] = [...h.storage.objects.keys()].filter((k) => k.includes(good.article.id));
  h.storage.objects.set(key, new TextEncoder().encode('tampered'));
  assert.equal((await publish(h, [good.article.id])).data.error.code, 'publish.not_approved');
  assert.equal(h.publisher.jobs.length, 0);
});

test('double clicks and parallel requests start one job', async () => {
  const h = await harness();
  const doc = await approved(h);
  const results = await Promise.all(Array.from({ length: 4 }, () => publish(h, [doc.article.id])));
  assert.deepEqual(results.map((r) => r.status).sort(), [202, 409, 409, 409]);
  assert.equal(h.publisher.jobs.length, 1);
});

test('a failed build keeps the live version and returns the article to approved', async () => {
  const h = await harness();
  const cover = await image(h, 3);
  const doc = await approved(h, {}, `![a](media:${cover})`);
  assert.equal((await publish(h, [doc.article.id], 'nonsense')).data.error.code, 'publish.action');
  const job = (await publish(h, [doc.article.id])).data;
  h.publisher.state = { state: 'failed', reason: 'validate' };
  const failed = await refresh(h, job.id);
  assert.deepEqual([failed.state, failed.error], ['failed', 'validate']);
  assert.ok(h.publisher.calls.includes('abandon') && !h.publisher.calls.includes('release'));
  const after = await get(h, doc.article.id);
  assert.deepEqual([after.article.status, after.lastError, after.published], ['approved', 'validate', null]);
  assert.equal(await isPublic(h, cover), false);
  assert.equal((await publish(h, [doc.article.id])).status, 202, 'the next attempt is not blocked');
  const { items } = (await h.call('GET', '/publish')).data;
  assert.deepEqual(items.map((j: { state: string; error: string | null }) => [j.state, j.error]).sort(), [['checking', null], ['failed', 'validate']]);
  assert.deepEqual([items[0].by, items[0].items[0].title], ['admin@localhost', 'A title']);
});

test('a publisher outage rolls back and releases the lock', async () => {
  const h = await harness();
  const doc = await approved(h);
  const submit = h.publisher.submit;
  h.publisher.submit = async () => { throw new Error('GitHub is down'); };
  assert.equal((await publish(h, [doc.article.id])).status, 500);
  assert.equal((await get(h, doc.article.id)).article.status, 'approved');
  h.publisher.submit = submit;
  assert.equal((await publish(h, [doc.article.id])).status, 202);
  assert.equal((await get(h, doc.article.id)).lastError, null);
  const active = (await h.call('GET', '/articles')).data.job;
  assert.equal((await h.call('POST', `/publish/${active.id}/cancel`, { body: {} })).data.state, 'failed');
});

test('editing a published article leaves the public version alone until republished', async () => {
  const h = await harness();
  const [old, fresh] = [await image(h, 4), await image(h, 5)];
  const doc = await approved(h, { slug: 'first' }, `![a](media:${old})`);
  const go = async (ids: string[], action = 'publish') => {
    const job = (await publish(h, ids, action)).data;
    h.publisher.state = { state: 'ready' };
    assert.equal((await refresh(h, job.id)).state, 'done');
  };
  await go([doc.article.id]);
  const live = await get(h, doc.article.id);
  h.clock.now += 60_000;
  const edited = (await h.call('PUT', '/articles/' + doc.article.id, { etag: live.etag, body: { article: { ...live.article, slug: 'second' }, body: `![a](media:${fresh})` } })).data;
  assert.deepEqual([edited.article.status, edited.published.slug, edited.published.contentHash], ['draft', 'first', live.contentHash]);
  assert.deepEqual([await isPublic(h, old), await isPublic(h, fresh)], [true, false]);
  await approve(h, edited);
  await go([doc.article.id]);
  const { changes } = h.publisher.jobs.at(-1)!;
  assert.equal(changes['content/news/en/first.md'], null);
  const republished = parseDocument(changes['content/news/en/second.md']!).article;
  assert.deepEqual([republished.aliases, republished.publishedAt], [['first'], live.article.publishedAt]);
  assert.deepEqual([await isPublic(h, old), await isPublic(h, fresh)], [false, true], 'replaced media turns private');
  await go([doc.article.id], 'archive');
  assert.equal(h.publisher.jobs.at(-1)!.changes['content/news/en/second.md'], null);
  const gone = await get(h, doc.article.id);
  assert.deepEqual([gone.article.status, gone.published, await isPublic(h, fresh)], ['archived', null, false]);
  const again = (await h.call('POST', `/articles/${doc.article.id}/return`, { etag: gone.etag, body: {} })).data;
  await approve(h, again);
  await go([doc.article.id]);
  assert.equal((await get(h, doc.article.id)).article.status, 'published', 'a withdrawn article can return unchanged');
});

test('a public address stays reserved while a draft renames it', async () => {
  const h = await harness();
  const a = await approved(h, { slug: 'first', title: 'A' });
  const job = (await publish(h, [a.article.id])).data;
  h.publisher.state = { state: 'ready' };
  await refresh(h, job.id);
  const live = await get(h, a.article.id);
  const path = '/articles/' + a.article.id;
  const renamed = await h.call('PUT', path, { etag: live.etag, body: { article: { ...live.article, slug: 'second' }, body: 'Text' } });
  assert.equal(renamed.status, 200);
  const b = (await h.call('POST', '/articles', { body: { article: article({ id: 'b', translationKey: 'b', slug: 'first', title: 'B' }), body: 'Text' } })).data;
  const review = (await h.call('POST', '/articles/b/submit', { etag: b.etag, body: {} })).data;
  assert.equal(review.article.status, 'draft');
  assert.ok(review.validation.issues.some((i: { code: string }) => i.code === 'slug.conflict'));
  const moved = await h.call('PUT', path, { etag: renamed.data.etag, body: { article: { ...live.article, locale: 'ko' }, body: 'Text' } });
  assert.equal(moved.data.error.code, 'article.locale_changed');
});

test('a merged change that never reaches the site is reported, and can be repeated', async () => {
  const h = await harness();
  const cover = await image(h, 6);
  const doc = await approved(h, {}, `![a](media:${cover})`);
  const job = (await publish(h, [doc.article.id])).data;
  h.publisher.state = { state: 'ready' };
  h.publisher.deployed = false;
  assert.equal((await refresh(h, job.id)).state, 'deploying');
  h.clock.now += 59 * 60_000;
  assert.equal((await refresh(h, job.id)).state, 'deploying');
  h.clock.now += 2 * 60_000;
  const late = await refresh(h, job.id);
  assert.deepEqual([late.state, late.error], ['failed', 'publish.deploy_timeout']);
  assert.equal((await get(h, doc.article.id)).article.status, 'approved');
  assert.equal(await isPublic(h, cover), true, 'the pages may still appear and need their files');
  h.publisher.deployed = true;
  const again = (await publish(h, [doc.article.id])).data;
  h.publisher.state = { state: 'ready' };
  assert.equal((await refresh(h, again.id)).state, 'done');
});

test('the schedule finishes a job without any open page, and frees one that crashed at the start', async () => {
  const h = await harness();
  const doc = await approved(h);
  const job = (await publish(h, [doc.article.id])).data;
  h.publisher.state = { state: 'ready' };
  await h.maintain();
  assert.equal((await h.call('GET', '/publish/' + job.id)).data.state, 'done');
  await h.maintain();

  const other = await approved(h, { slug: 'other', title: 'Other' });
  h.publisher.submit = () => new Promise(() => {});
  void publish(h, [other.article.id]);
  while ((await get(h, other.article.id)).article.status !== 'publishing') await new Promise((r) => setTimeout(r, 5));
  assert.equal((await publish(h, [doc.article.id], 'archive')).data.error.code, 'publish.busy');
  h.clock.now += 6 * 60_000;
  await h.maintain();
  const freed = await get(h, other.article.id);
  assert.deepEqual([freed.article.status, freed.lastError], ['approved', 'publish.interrupted']);
});

test('several pages asking at once finish a job once', async () => {
  const h = await harness();
  const doc = await approved(h);
  const job = (await publish(h, [doc.article.id])).data;
  h.publisher.state = { state: 'ready' };
  const states = await Promise.all(Array.from({ length: 5 }, () => refresh(h, job.id)));
  assert.ok(states.every((s) => s.state === 'done' || s.state === 'deploying'));
  const done = await get(h, doc.article.id);
  assert.equal(done.article.status, 'published');
  assert.equal(Number(done.etag), Number(doc.etag) + 2, 'one step to publishing and one to published');
});

test('an article published before the CMS existed is adopted only if the live site confirms it', async () => {
  const h = await harness();
  const text = markdown({ id: 'legacy', slug: 'legacy', translationKey: 'legacy', title: 'Legacy', status: 'published', publishedAt: '2026-12-01T00:00:00Z', aliases: ['older'] });
  const send = (body: string, as: 'admin' | 'editor' = 'admin') => h.call('POST', '/articles/import', { as, body: { markdown: body } });
  assert.equal((await send(text)).data.error.code, 'import.not_live');
  h.publisher.site.legacy = await contentHash(parseDocument(text));
  assert.equal((await send(text, 'editor')).data.error.code, 'import.not_draft');
  assert.equal((await send(text.replace('Some text', 'Forged'))).data.error.code, 'import.not_live');
  assert.equal((await send(text)).status, 201);
  const saved = await get(h, 'legacy');
  assert.deepEqual([saved.article.status, saved.article.publishedAt, saved.article.aliases, saved.published.slug], ['published', '2026-12-01T00:00:00Z', ['older'], 'legacy']);
  assert.equal((await send(text)).status, 200, 'importing again changes nothing');
  const thief = await h.call('POST', '/articles', { body: { article: article({ id: 'thief', translationKey: 'thief', slug: 'older', title: 'Thief' }), body: 'x' } });
  const review = (await h.call('POST', '/articles/thief/submit', { etag: thief.data.etag, body: {} })).data;
  assert.ok(review.validation.issues.some((i: { code: string }) => i.code === 'slug.conflict'), 'its old address is reserved too');
});

test('losing a race to release keeps the files of the new pages public', async () => {
  const h = await harness();
  const cover = await image(h, 7);
  const doc = await approved(h, {}, `![a](media:${cover})`);
  const job = (await publish(h, [doc.article.id])).data;
  h.publisher.state = { state: 'ready' };
  h.publisher.deployed = false;
  h.publisher.release = async () => {
    h.publisher.state = { state: 'released' }; // the schedule merged a moment earlier
    throw new Error('already merged');
  };
  assert.equal((await refresh(h, job.id)).state, 'deploying');
  assert.equal(await isPublic(h, cover), true);
  await h.db.prepare('UPDATE media SET public = 0').run();
  h.publisher.deployed = true;
  assert.equal((await refresh(h, job.id)).state, 'done');
  assert.equal(await isPublic(h, cover), true, 'finishing restores what must be public');
});

test('a release that really fails exposes nothing and can be tried again', async () => {
  const h = await harness();
  const cover = await image(h, 8);
  const doc = await approved(h, {}, `![a](media:${cover})`);
  const job = (await publish(h, [doc.article.id])).data;
  h.publisher.state = { state: 'ready' };
  const { release } = h.publisher;
  h.publisher.release = async () => { throw new Error('GitHub is down'); };
  assert.equal((await h.call('POST', `/publish/${job.id}/refresh`, { body: {} })).status, 500);
  assert.equal(await isPublic(h, cover), false);
  h.publisher.release = release;
  assert.equal((await refresh(h, job.id)).state, 'done');
});

test('the clock of the browser that wrote an article does not matter', async () => {
  const h = await harness();
  const doc = await approved(h, { createdAt: '2020-01-01T00:00:00Z', updatedAt: '2020-01-01T00:00:00Z' });
  assert.equal(doc.article.createdAt, new Date(h.clock.now).toISOString());
  const job = await publish(h, [doc.article.id]);
  assert.equal(job.status, 202);
  h.publisher.state = { state: 'ready' };
  assert.equal((await refresh(h, job.data.id)).state, 'done');
});

test('withdrawing and deleting are separate steps', async () => {
  const h = await harness();
  const doc = await approved(h);
  const run = async (action: string) => {
    const job = (await publish(h, [doc.article.id], action)).data;
    h.publisher.state = { state: 'ready' };
    return refresh(h, job.id);
  };
  await run('publish');
  const live = await get(h, doc.article.id);
  assert.equal((await h.call('DELETE', '/articles/' + doc.article.id, { etag: live.etag })).status, 409);
  assert.equal((await h.call('POST', '/publish', { as: 'editor', body: { ids: [doc.article.id], action: 'archive' } })).status, 403);
  await run('archive');
  const gone = await get(h, doc.article.id);
  assert.deepEqual([gone.article.status, gone.body], ['archived', 'Text\n'], 'the text is kept');
  assert.equal((await h.call('DELETE', '/articles/' + doc.article.id, { etag: gone.etag })).status, 200);
});

test('a public article is deleted in one step, but only once the site has let go of it', async () => {
  const h = await harness();
  const file = await image(h, 6);
  const doc = await approved(h, { slug: 'short-lived' }, `![a](media:${file})`);
  const run = async (action: string) => {
    const job = (await publish(h, [doc.article.id], action)).data;
    h.publisher.state = { state: 'ready' };
    return refresh(h, job.id);
  };
  assert.equal((await publish(h, [doc.article.id], 'delete')).data.error.code, 'publish.not_published');
  await run('publish');
  assert.equal((await h.call('POST', '/publish', { as: 'editor', body: { ids: [doc.article.id], action: 'delete' } })).status, 403);

  const failing = (await publish(h, [doc.article.id], 'delete')).data;
  assert.deepEqual([failing.items[0].action, failing.items[0].remove], ['archive', true]);
  assert.equal((await get(h, doc.article.id)).article.status, 'publishing', 'nothing is deleted yet');
  h.publisher.state = { state: 'failed', reason: 'publish.failed' };
  assert.equal((await refresh(h, failing.id)).state, 'failed');
  const kept = await get(h, doc.article.id);
  assert.deepEqual([kept.article.status, kept.published.slug, await isPublic(h, file)], ['published', 'short-lived', true], 'a failure keeps the article');

  h.publisher.state = { state: 'pending' };
  const done = await run('delete');
  assert.deepEqual([done.state, done.items[0].remove], ['done', true]);
  assert.equal(h.publisher.jobs.at(-1)!.changes['content/news/en/short-lived.md'], null);
  assert.equal((await h.call('GET', '/articles/' + doc.article.id)).status, 404);
  assert.equal(await isPublic(h, file), false, 'its media turns private');
  assert.equal((await refresh(h, done.id)).state, 'done', 'asking again changes nothing');
  await approved(h, { slug: 'short-lived' });
});

test('an unreachable site never confirms a withdrawal', async () => {
  for (const answer of [
    new Response('', { status: 503 }),
    new Response('<html>'),
    Response.json({}),
    Response.json({ articles: [{}] }),
    Response.json({ articles: [{ id: 'a', contentHash: 'invalid' }] }),
    Response.json({ articles: [{ id: 'a', contentHash: 'a'.repeat(64) }, { id: 'a', contentHash: 'b'.repeat(64) }] }),
  ]) {
    const publisher = new GitHubPublisher({ repository: 'o/r', token: 't', branch: 'main', siteUrl: 'https://frillab.com', requiredChecks: [], fetch: async () => answer });
    await assert.rejects(publisher.live(), { code: 'publish.site_unreachable' });
  }
  const empty = new GitHubPublisher({ repository: 'o/r', token: 't', branch: 'main', siteUrl: 'https://frillab.com', requiredChecks: [], fetch: async () => Response.json({ articles: [] }) });
  assert.deepEqual(await empty.live(), {}, 'a valid empty manifest still confirms withdrawal');
});

/** Just enough of the GitHub REST API to check what is sent and when. */
function fakeGitHub() {
  const log: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
  const pull = { merged: false, state: 'open', mergeable_state: 'blocked', head: { sha: 'head', ref: 'news/job' } };
  const checks = [{ name: 'validate', status: 'in_progress', conclusion: null as string | null }, { name: 'dependency-review', status: 'completed', conclusion: 'success' }];
  const fetcher = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    if (url.hostname === 'frillab.com') return Response.json({ articles: [{ id: 'a', contentHash: 'a'.repeat(64) }] });
    const path = url.pathname.replace('/repos/o/r', '');
    const method = init.method ?? 'GET';
    log.push({ method, path, body: init.body ? JSON.parse(String(init.body)) : null });
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer token');
    if (init.body) assert.equal(new Headers(init.headers).get('content-type'), 'application/json');
    const route = method + ' ' + path;
    if (route === 'GET /git/ref/heads/main') return Response.json({ object: { sha: 'base' } });
    if (route === 'GET /git/commits/base') return Response.json({ tree: { sha: 'tree' } });
    if (route === 'GET /git/trees/tree') return Response.json({ tree: [{ path: 'content/news/en/old.md' }] });
    if (method === 'POST' && path.startsWith('/git/')) return Response.json({ sha: path.slice(5) }, { status: 201 });
    if (route === 'POST /pulls') return Response.json({ number: 7, html_url: 'https://github.com/o/r/pull/7' }, { status: 201 });
    if (route === 'GET /pulls/7') return Response.json(pull);
    if (route === 'GET /commits/head/check-runs') return Response.json({ check_runs: checks });
    if (route === 'PUT /pulls/7/merge') return Response.json({ merged: (pull.merged = true) });
    if (method === 'DELETE') return new Response(null, { status: 204 });
    return Response.json({});
  }) as typeof fetch;
  const publisher = new GitHubPublisher({ repository: 'o/r', token: 'token', branch: 'main', siteUrl: 'https://frillab.com', requiredChecks: ['validate', 'dependency-review'], fetch: fetcher });
  return { log, pull, checks, publisher };
}

test('GitHub publishing merges only after every required check passes', async () => {
  const { log, pull, checks, publisher } = fakeGitHub();
  const { ref, url } = await publisher.submit('job', 'content(news): publish', { 'content/news/en/a.md': 'A', 'content/news/en/old.md': null, 'content/news/en/never.md': null });
  assert.deepEqual([ref, url], ['7', 'https://github.com/o/r/pull/7']);
  assert.deepEqual((log.find((l) => l.path === '/git/trees' && l.method === 'POST')!.body!.tree as { path: string }[]).map((t) => t.path), ['content/news/en/a.md', 'content/news/en/old.md']);
  assert.ok(!log.some((l) => l.path.includes('refs/heads/main') && l.method !== 'GET'), 'main is never written directly');
  assert.deepEqual(await publisher.poll(ref), { state: 'pending' });
  pull.mergeable_state = 'clean';
  assert.deepEqual(await publisher.poll(ref), { state: 'pending' }, 'mergeable alone is not enough');
  Object.assign(checks[0], { status: 'completed', conclusion: 'success' });
  pull.mergeable_state = 'behind';
  assert.deepEqual(await publisher.poll(ref), { state: 'pending' });
  assert.ok(log.some((l) => l.path === '/pulls/7/update-branch'));
  pull.mergeable_state = 'clean';
  assert.deepEqual(await publisher.poll(ref), { state: 'ready' });
  await publisher.release(ref, 'content(news): publish');
  const none = await publisher.submit('job2', 'content(news): archive', { 'content/news/en/never.md': null });
  assert.deepEqual([await publisher.poll(none.ref), log.filter((l) => l.path === '/pulls').length], [{ state: 'released' }, 1], 'nothing to change needs no pull request');
  const merge = log.find((l) => l.path === '/pulls/7/merge')!;
  assert.deepEqual([merge.body!.merge_method, merge.body!.sha], ['squash', 'head']);
  assert.deepEqual(await publisher.poll(ref), { state: 'released' });
  assert.deepEqual(await publisher.live(), { a: 'a'.repeat(64) });
});

test('GitHub publishing gives up on failed checks, conflicts and closed pull requests', async () => {
  const { log, pull, checks, publisher } = fakeGitHub();
  Object.assign(checks[0], { status: 'completed', conclusion: 'failure' });
  assert.deepEqual(await publisher.poll('7'), { state: 'failed', reason: 'validate' });
  pull.mergeable_state = 'dirty';
  assert.deepEqual(await publisher.poll('7'), { state: 'failed', reason: 'conflict' });
  await publisher.abandon('7');
  assert.ok(log.some((l) => l.method === 'PATCH' && l.body?.state === 'closed') && log.some((l) => l.path === '/git/refs/heads/news/job'));
  pull.state = 'closed';
  assert.deepEqual(await publisher.poll('7'), { state: 'failed', reason: 'closed' });
});

test('the local publisher swaps builds only on success', async () => {
  const root = await mkdtemp(join(tmpdir(), 'frillab-publish-'));
  try {
    const { cp, mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(join(root, 'seed/news/en'), { recursive: true });
    const publisher = new LocalPublisher({
      root: join(root, 'published'), seed: join(root, 'seed'),
      build: async (content, out) => {
        if (await readFile(join(content, 'news/en/bad.md')).catch(() => null)) throw new Error('Invalid news content');
        await cp(content, out, { recursive: true });
        await writeFile(join(out, 'index.html'), 'ok');
      },
    });
    await publisher.prepare();
    const settle = async (ref: string) => {
      for (;;) {
        const state = await publisher.poll(ref);
        if (state.state !== 'pending') return state;
        await new Promise((r) => setTimeout(r, 5));
      }
    };
    await publisher.submit('1', '', { 'content/news/en/good.md': 'good' });
    assert.equal((await settle('1')).state, 'ready');
    await publisher.release('1');
    await publisher.submit('2', '', { 'content/news/en/bad.md': 'bad', 'content/news/en/good.md': null });
    assert.deepEqual(await settle('2'), { state: 'failed', reason: 'Invalid news content' });
    await publisher.abandon('2');
    assert.equal(await readFile(join(publisher.site, 'news/en/good.md'), 'utf8'), 'good');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
