import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RENDERER } from '../admin/server/published';
import { harness, markdown, png } from './helpers';

type Harness = Awaited<ReturnType<typeof harness>>;
const get = async (h: Harness, id: string) => (await h.call('GET', '/articles/' + id)).data;
const image = async (h: Harness, seed: number, query = 'purpose=article') => (await h.call('POST', '/media?' + query, { body: png(8, 8, { seed }) })).data.media.id as string;
const isPublic = async (h: Harness, id: string) => (await h.read('/media/' + id)).status === 200;
const edit = async (h: Harness, id: string, change = {}, body = 'Changed') => {
  const { article, etag } = await get(h, id);
  const { status, data } = await h.call('PUT', '/articles/' + id, { etag, body: { article: { ...article, ...change }, body } });
  assert.equal(status, 200, JSON.stringify(data));
  return data;
};
const count = async (h: Harness, table: string, where = '1 = 1') => (await h.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first<{ n: number }>())!.n;

test('a batch goes from approval to readers in one request', async () => {
  const h = await harness();
  const thumb = await image(h, 1, 'purpose=thumbnail');
  const cover = await image(h, 2, 'purpose=cover&thumb=' + thumb);
  const a = await h.approve(await h.write({ slug: 'one', title: 'One', cover: { media: cover, alt: 'x' } }));
  const b = await h.approve(await h.write({ slug: 'two', locale: 'ko', title: '둘' }));
  assert.deepEqual([(await h.read('/news/one')).status, await isPublic(h, cover)], [404, false]);

  const { status, data } = await h.publish([a.article.id, b.article.id]);
  assert.deepEqual([status, data.action, data.fresh, data.items.map((item: { title: string }) => item.title)], [200, 'publish', true, ['One', '둘']]);
  assert.deepEqual(h.cache.purged, [['news']]);
  assert.match((await h.read('/news/one')).text, /<p>Text<\/p>/);
  assert.equal((await h.read('/ko/news/two')).status, 200);
  assert.deepEqual([await isPublic(h, cover), await isPublic(h, thumb)], [true, true]);
  const live = await get(h, a.article.id);
  assert.deepEqual([live.article.status, live.published.slug, live.actions], ['published', 'one', ['edit', 'archive']]);

  const file = await h.read('/media/' + cover);
  assert.match(file.headers.get('cache-control')!, /public.*immutable/);
  assert.equal(file.headers.get('cache-tag'), 'media-' + cover);
  assert.equal((await h.read('/media/' + cover, { headers: { 'if-none-match': file.headers.get('etag')! } })).status, 304);
  const part = await h.read('/media/' + cover, { headers: { range: 'bytes=0-3' } });
  assert.deepEqual([part.status, (await part.response.arrayBuffer()).byteLength], [206, 4]);
});

test('unapproved or changed articles never go out, and take the batch with them', async () => {
  const h = await harness();
  const good = await h.approve(await h.write({ slug: 'good' }));
  const draft = await h.write({ slug: 'draft' });
  const review = await h.write({ slug: 'review' });
  await h.call('POST', `/articles/${review.article.id}/submit`, { etag: review.etag, body: {} });
  for (const id of [draft.article.id, review.article.id]) assert.equal((await h.publish([good.article.id, id])).data.error.code, 'publish.not_approved');
  assert.equal((await get(h, good.article.id)).article.status, 'approved');
  assert.equal((await h.publish([good.article.id], 'publish', 'author')).status, 403);
  assert.equal((await h.publish([good.article.id], 'nonsense')).data.error.code, 'publish.action');
  assert.equal((await h.publish([])).status, 422);
  // Text altered in storage after approval no longer matches what was approved.
  const [key] = [...h.storage.objects.keys()].filter((k) => k.includes(good.article.id));
  h.storage.objects.set(key, new TextEncoder().encode('tampered'));
  assert.equal((await h.publish([good.article.id])).data.error.code, 'publish.not_approved');
  assert.deepEqual([await count(h, 'published_posts'), h.cache.purged], [0, []]);
});

test('an edit after approval needs a new approval', async () => {
  const h = await harness();
  const doc = await h.approve(await h.write());
  await edit(h, doc.article.id);
  assert.equal((await h.publish([doc.article.id])).data.error.code, 'publish.not_approved');
});

test('double clicks and parallel requests publish once', async () => {
  const h = await harness();
  const doc = await h.approve(await h.write());
  const results = await Promise.all(Array.from({ length: 4 }, () => h.publish([doc.article.id])));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409, 409]);
  assert.equal(await count(h, 'audit_logs', "action = 'publish'"), 1);
  const other = await h.approve(await h.write({ slug: 'other' }));
  const again = () => h.call('POST', '/publish', { headers: { 'idempotency-key': 'k'.repeat(20) }, body: { ids: [other.article.id], action: 'publish' } });
  const [first, second] = [await again(), await again()];
  assert.deepEqual([first.status, second.status, second.data], [200, 200, first.data], 'a retry gets the first answer');
});

test('an edit that lands while an article is being published wins, and nothing goes out', async () => {
  const h = await harness();
  const id = await h.release({ slug: 'race' }, 'Old');
  await h.approve(await edit(h, id, {}, 'New'));
  // The HTML is written, then someone saves, then the transaction runs.
  let once = true;
  const put = h.storage.put.bind(h.storage);
  h.storage.put = async (key, body) => {
    await put(key, body);
    if (key.endsWith('.html') && once) {
      once = false;
      await edit(h, id, {}, 'Newer');
    }
  };
  assert.equal((await h.publish([id])).data.error.code, 'article.conflict');
  assert.match((await h.read('/news/race')).text, /Old/);
  assert.deepEqual([(await get(h, id)).body, (await get(h, id)).article.status], ['Newer\n', 'draft']);
});

for (const [name, fail] of [
  ['R2 refuses the HTML', (h: Harness) => { h.storage.fail = (call) => call.startsWith('put') && call.endsWith('.html'); }],
  ['R2 cannot return the HTML', (h: Harness) => { h.storage.fail = (call) => call.startsWith('get') && call.endsWith('.html'); }],
  ['R2 returns something else', (h: Harness) => {
    const read = h.storage.get.bind(h.storage);
    h.storage.get = async (key, range) => (key.endsWith('.html') ? new TextEncoder().encode('damaged') : read(key, range));
  }],
  ['D1 is down for the switch', (h: Harness) => { h.db.fail = () => [...h.storage.objects.keys()].filter((key) => key.endsWith('.html')).length === 2; }],
] as const)
  test(`when ${name}, readers keep the old version and publishing can be repeated`, async () => {
    const h = await harness();
    const id = await h.release({ slug: 'steady' }, 'Old');
    await h.approve(await edit(h, id, {}, 'New'));
    const { get: read, put } = h.storage;
    fail(h);
    assert.equal((await h.publish([id])).status, 500);
    h.storage.fail = null;
    h.db.fail = null;
    Object.assign(h.storage, { get: read, put });
    assert.match((await h.read('/news/steady')).text, /<p>Old<\/p>/);
    assert.equal((await get(h, id)).article.status, 'approved');
    assert.equal((await h.publish([id])).status, 200);
    assert.match((await h.read('/news/steady')).text, /<p>New<\/p>/);
    // Whatever the failed attempt left behind goes away, and the live text stays.
    h.clock.now += 2 * 3600_000;
    await h.maintain();
    assert.equal([...h.storage.objects.keys()].filter((key) => key.endsWith('.html')).length, 1);
    assert.equal((await h.read('/news/steady')).status, 200);
  });

test('a cache that cannot be cleared delays nothing but the news of it', async () => {
  const h = await harness();
  const doc = await h.approve(await h.write({ slug: 'late' }));
  h.cache.down = true;
  const { status, data } = await h.publish([doc.article.id]);
  assert.deepEqual([status, data.fresh], [200, false]);
  assert.equal((await h.read('/news/late')).status, 200);
  assert.match(JSON.stringify(h.logs), /cache unavailable/);
});

test('editing a published article leaves the public version alone until republished', async () => {
  const h = await harness();
  const [old, fresh] = [await image(h, 4), await image(h, 5)];
  const id = await h.release({ slug: 'first' }, `Old ![a](media:${old})`);
  const live = await get(h, id);
  h.clock.now += 60_000;
  const edited = await edit(h, id, { slug: 'second', title: 'Renamed' }, `![a](media:${fresh})`);
  assert.deepEqual([edited.article.status, edited.published.slug, edited.published.contentHash], ['draft', 'first', live.contentHash]);
  const before = await h.read('/news/first');
  assert.ok(before.text.includes('Old') && !before.text.includes('Renamed'));
  assert.deepEqual([(await h.read('/news/second')).status, await isPublic(h, old), await isPublic(h, fresh)], [404, true, false]);

  await h.approve(edited);
  h.cache.purged.length = 0;
  assert.equal((await h.publish([id])).status, 200);
  assert.deepEqual(h.cache.purged, [['news', 'media-' + old]], 'the replaced file leaves the cache too');
  assert.deepEqual([await isPublic(h, old), await isPublic(h, fresh)], [false, true]);
  const moved = await h.read('/news/first');
  assert.deepEqual([moved.status, moved.headers.get('location')], [301, '/news/second']);
  const after = await get(h, id);
  assert.deepEqual([after.article.publishedAt, after.article.aliases], [live.article.publishedAt, ['first']]);

  // Back to the first address: it is no longer an old one.
  await h.approve(await edit(h, id, { slug: 'first' }));
  await h.publish([id]);
  assert.deepEqual([(await h.read('/news/first')).status, (await h.read('/news/second')).headers.get('location')], [200, '/news/first']);
});

test('an earlier version is restored, approved and published again', async () => {
  const h = await harness();
  const id = await h.release({ slug: 'again' }, 'First text');
  await h.approve(await edit(h, id, {}, 'Second text'));
  await h.publish([id]);
  assert.match((await h.read('/news/again')).text, /Second text/);
  const { revisions } = (await h.call('GET', `/articles/${id}/history`)).data;
  const restored = await h.call('POST', `/articles/${id}/history/${revisions.at(-1).id}`, { etag: (await get(h, id)).etag, body: {} });
  assert.equal(restored.status, 200, JSON.stringify(restored.data));
  assert.match((await h.read('/news/again')).text, /Second text/, 'restoring alone publishes nothing');
  await h.approve(restored.data);
  await h.publish([id]);
  assert.match((await h.read('/news/again')).text, /First text/);
});

test('a public address stays reserved while a draft renames it', async () => {
  const h = await harness();
  const id = await h.release({ slug: 'first', title: 'A' });
  await edit(h, id, { slug: 'second' });
  const b = await h.write({ id: 'b', translationKey: 'b', slug: 'first', title: 'B' });
  const review = (await h.call('POST', '/articles/b/submit', { etag: b.etag, body: {} })).data;
  assert.equal(review.article.status, 'draft');
  assert.ok(review.validation.issues.some((i: { code: string }) => i.code === 'slug.conflict'));
  const { article, etag } = await get(h, id);
  assert.equal((await h.call('PUT', '/articles/' + id, { etag, body: { article: { ...article, locale: 'ko' }, body: 'Text' } })).data.error.code, 'article.locale_changed');
});

test('articles written separately can be linked and separated again', async () => {
  const h = await harness();
  const source = (title: string) => [{ title, url: 'https://example.com/' + title }];
  const en = await h.release({ id: 'story-en', translationKey: 'story-en', slug: 'story', title: 'Story', sources: source('English') });
  const ko = await h.release({ id: 'story-ko', translationKey: 'story-ko', slug: 'story', title: '이야기', locale: 'ko', sources: source('Korean') });
  await h.write({ id: 'other-ko', translationKey: 'other', slug: 'other', title: '다른 글', locale: 'ko' });
  await h.write({ id: 'other-en', translationKey: 'other', slug: 'other', title: 'Other' });
  const list = async () => JSON.parse((await h.read('/news/search.json')).text) as { url: string; languages: string[] }[];
  const linkable = async (id: string, locale: string, key: string, as?: 'author') => ((await h.call('GET', `/articles/${id}/linkable?locale=${locale}&key=${key}`, { as })).data as { id: string }[]).map((item) => item.id);
  assert.equal((await list()).length, 2);
  assert.deepEqual(await linkable(en, 'en', 'story-en'), ['story-ko'], 'not one that has an English version already');
  assert.deepEqual(await linkable(en, 'en', 'story-en', 'author'), [], 'authors see their own articles only');

  const relink = async (translationKey: string) => {
    await edit(h, en, { translationKey });
    await h.approve(await get(h, en));
    assert.equal((await h.publish([en])).status, 200);
  };
  await relink('story-ko');
  assert.deepEqual((await list()).map(({ url, languages }) => [url, languages]), [['/news/story', ['en', 'ko']]]);
  assert.deepEqual(await linkable(ko, 'ko', 'story-ko'), ['story-en']);
  const page = (await h.read('/news/story')).text;
  assert.ok(page.includes('hrefLang="ko"') && page.includes('https://example.com/English') && !page.includes('https://example.com/Korean'), 'each keeps its own sources');
  await relink('apart');
  assert.equal((await list()).length, 2);
});

test('withdrawing hides the article, its files and its old addresses, and keeps the text', async () => {
  const h = await harness();
  const file = await image(h, 6);
  const id = await h.release({ slug: 'gone', tags: ['only'] }, `Text ![a](media:${file})`);
  assert.equal((await h.call('DELETE', '/articles/' + id, { etag: (await get(h, id)).etag })).status, 409);
  assert.equal((await h.publish([id], 'archive', 'editor')).status, 403);
  h.cache.purged.length = 0;
  assert.equal((await h.publish([id], 'archive')).status, 200);
  assert.deepEqual(h.cache.purged, [['news', 'media-' + file]]);
  for (const path of ['/news/gone', '/news/tag/only', '/media/' + file]) assert.equal((await h.read(path)).status, 404, path);
  for (const path of ['/news', '/news/feed.xml', '/sitemap.xml', '/news/search.json']) assert.doesNotMatch((await h.read(path)).text, /gone/, path);
  assert.equal((await h.publish([id], 'archive')).data.error.code, 'publish.not_published');
  const kept = await get(h, id);
  assert.deepEqual([kept.article.status, kept.published], ['archived', null]);
  assert.match(kept.body, /^Text/);
  await h.approve((await h.call('POST', `/articles/${id}/return`, { etag: kept.etag, body: {} })).data);
  await h.publish([id]);
  assert.equal((await h.read('/news/gone')).status, 200, 'a withdrawn article can return unchanged');
});

test('a public article is deleted in one step, all or nothing', async () => {
  const h = await harness();
  const file = await image(h, 6);
  const id = await h.release({ slug: 'short-lived' }, `![a](media:${file})`);
  assert.equal((await h.publish([id], 'delete', 'editor')).status, 403);
  h.db.fail = () => true;
  assert.equal((await h.publish([id], 'delete')).status, 500);
  h.db.fail = null;
  assert.deepEqual([(await h.read('/news/short-lived')).status, (await get(h, id)).article.status], [200, 'published'], 'a failure keeps the article');
  assert.equal((await h.publish([id], 'delete')).status, 200);
  assert.deepEqual([(await h.call('GET', '/articles/' + id)).status, (await h.read('/news/short-lived')).status, await isPublic(h, file)], [404, 404, false]);
  assert.deepEqual((await h.db.prepare('PRAGMA foreign_key_check').all()).results, []);
  await h.release({ slug: 'short-lived' });
});

test('publishing talks to nothing but D1, R2 and the cache', async () => {
  const h = await harness();
  const { fetch } = globalThis;
  const requests: string[] = [];
  globalThis.fetch = async (input) => {
    requests.push(String(input instanceof Request ? input.url : input));
    throw new Error('no network');
  };
  try {
    const id = await h.release({ slug: 'alone' });
    await h.approve(await edit(h, id));
    assert.equal((await h.publish([id])).status, 200);
    assert.equal((await h.publish([id], 'archive')).status, 200);
  } finally {
    globalThis.fetch = fetch;
  }
  assert.deepEqual(requests, []);
});

test('the API imports drafts only', async () => {
  const h = await harness();
  const text = markdown({ id: 'legacy', slug: 'legacy', translationKey: 'legacy', status: 'published', publishedAt: '2026-12-01T00:00:00Z' });
  for (const as of ['admin', 'automation'] as const) assert.equal((await h.call('POST', '/articles/import', { as, headers: { 'idempotency-key': 'k'.repeat(20) }, body: { markdown: text } })).data.error.code, 'import.not_draft');
  assert.equal(await count(h, 'posts'), 0);
});

test('outdated or missing HTML is made again by the schedule, from the published revision', async () => {
  const h = await harness();
  const id = await h.release({ slug: 'upgrade' }, 'Public text');
  await edit(h, id, { title: 'Not yet public' }, 'Private text');
  const updated = (await h.db.prepare('SELECT updated_at FROM published_posts').first<{ updated_at: string }>())!.updated_at;
  await h.db.prepare('UPDATE published_posts SET renderer = 0, html_key = ?').bind('content/posts/none.html').run();
  assert.equal((await h.read('/news/upgrade')).status, 503, 'a missing object is an outage, not a missing page');
  await h.maintain();
  const page = await h.read('/news/upgrade');
  assert.ok(page.status === 200 && page.text.includes('Public text') && !page.text.includes('Private') && !page.text.includes('Not yet'));
  assert.deepEqual(await h.db.prepare('SELECT renderer, updated_at FROM published_posts').first(), { renderer: RENDERER, updated_at: updated });
  // An article that was public before this version has no row at all.
  await h.db.prepare('DELETE FROM published_posts').run();
  await h.maintain();
  assert.match((await h.read('/news/upgrade')).text, /Public text/);
  assert.equal((await get(h, id)).article.status, 'draft');
});

test('the clock of the browser that wrote an article does not matter', async () => {
  const h = await harness();
  const doc = await h.write({ createdAt: '2020-01-01T00:00:00Z', updatedAt: '2020-01-01T00:00:00Z' });
  assert.equal(doc.article.createdAt, new Date(h.clock.now).toISOString());
  await h.approve(doc);
  h.clock.now += 3600_000;
  const now = new Date(h.clock.now).toISOString();
  assert.equal((await h.publish([doc.article.id])).status, 200);
  assert.deepEqual([(await get(h, doc.article.id)).article.publishedAt, (await h.read('/news/' + doc.article.slug)).text.includes(`published_time" content="${now}"`)], [now, true], 'the moment of publishing');
});
