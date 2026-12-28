import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openLocal } from '../admin/server/local';
import { R2Storage } from '../admin/server/storage-r2';
import { article, harness, png } from './helpers';

// R2 in Cloudflare's own local runtime.
let local: Awaited<ReturnType<typeof openLocal>>;
let storage: R2Storage;
before(async () => {
  local = await openLocal(null);
  storage = new R2Storage(local.env.MEDIA_BUCKET);
});
after(() => local?.dispose());

test('stores and reads bytes, whole and in part', async () => {
  const body = new Uint8Array([0, 10, 255, 10]);
  await storage.put('media/images/a.webp', body, 'image/webp');
  assert.deepEqual([...(await storage.get('media/images/a.webp'))!], [...body]);
  assert.deepEqual([...(await storage.get('media/images/a.webp', { offset: 1, length: 2 }))!], [10, 255]);
  assert.equal(await storage.get('media/none'), null);
});

test('an existing object is never overwritten', async () => {
  await storage.put('content/one.md', 'first', 'text/markdown');
  await storage.put('content/one.md', 'second', 'text/markdown');
  assert.equal(new TextDecoder().decode((await storage.get('content/one.md'))!), 'first');
  await storage.delete('content/one.md');
  await storage.delete('content/one.md');
  assert.equal(await storage.get('content/one.md'), null);
});

test('refuses path-like keys', async () => {
  for (const key of ['../x', 'a/../../x', '/etc/passwd', 'a//b', 'a/./b', '', 'a\0b', 'a\\..\\b', '.env'])
    for (const run of [() => storage.get(key), () => storage.put(key, 'x', 'text/plain'), () => storage.delete(key)])
      await assert.rejects(run, /Invalid storage key/, JSON.stringify(key));
});

test('articles come and go in D1 and R2 together, and deleting leaves nothing behind', async () => {
  const h = await harness({ storage });
  const objects = async () =>
    (await (local.env.MEDIA_BUCKET as unknown as { list(o: { prefix: string }): Promise<{ objects: { key: string }[] }> }).list({ prefix: 'content/posts/' })).objects.map((o) => o.key).sort();
  const count = async (table: string, where = '1 = 1') => (await h.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first<{ n: number }>())!.n;
  const known = async () => (await h.db.prepare('SELECT content_key AS key FROM post_revisions ORDER BY key').all<{ key: string }>()).results.map((row) => row.key);
  const state = async () => ({ posts: await count('posts'), revisions: await count('post_revisions'), links: await count('revision_media'), approvals: await count('approvals'), loose: await count('loose_objects') });
  const later = async () => {
    h.clock.now += 2 * 3600_000;
    await h.maintain();
    await h.login();
  };

  const media = (await h.call('POST', '/media?purpose=article', { body: png(8, 8, { seed: 9 }) })).data.media.id;
  const write = async (slug: string) => {
    const made = (await h.call('POST', '/articles', { body: { article: article({ slug, title: slug }), body: `![a](media:${media})` } })).data;
    return (await h.call('PUT', '/articles/' + made.article.id, { etag: made.etag, body: { article: made.article, body: `Changed ![a](media:${media})` } })).data;
  };
  const draft = await write('a-draft');
  const other = await write('public-one');
  assert.deepEqual(await state(), { posts: 2, revisions: 4, links: 4, approvals: 0, loose: 0 });
  assert.deepEqual(await objects(), await known(), 'every revision has its text in R2, and nothing else is there');

  // A draft: the rows go at once, the texts when the cleanup runs an hour later.
  assert.equal((await h.call('DELETE', '/articles/' + draft.article.id, { etag: draft.etag })).status, 200);
  assert.deepEqual(await state(), { posts: 1, revisions: 2, links: 2, approvals: 0, loose: 2 });
  await later();
  assert.deepEqual(await objects(), await known());
  assert.equal((await objects()).length, 2);

  // A public article: withdrawn, confirmed by the site, then deleted.
  const path = '/articles/' + other.article.id;
  const review = (await h.call('POST', path + '/submit', { etag: other.etag, body: {} })).data;
  await h.call('POST', path + '/approve', { etag: review.etag, body: { contentHash: review.contentHash, sourcesConfirmed: true } });
  for (const action of ['publish', 'delete']) {
    const job = (await h.call('POST', '/publish', { body: { ids: [other.article.id], action } })).data;
    assert.equal((await objects()).length, 2, 'nothing is lost while the site is being built');
    h.publisher.state = { state: 'ready' };
    assert.equal((await h.call('POST', `/publish/${job.id}/refresh`, { body: {} })).data.state, 'done');
  }
  assert.deepEqual(await state(), { posts: 0, revisions: 0, links: 0, approvals: 0, loose: 2 });
  await later();
  assert.deepEqual([await objects(), await count('loose_objects')], [[], 0]);

  // The library is separate, because another article may use the file. The log outlives both articles.
  assert.deepEqual([await count('media'), await count('media', 'public = 1')], [1, 0]);
  assert.equal(await count('audit_logs', "action = 'delete' AND target_type = 'post'"), 2);
  assert.deepEqual((await h.db.prepare('PRAGMA foreign_key_check').all()).results, []);
  assert.deepEqual(h.logs, []);
});
