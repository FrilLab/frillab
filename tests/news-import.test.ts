import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { Article } from '../news/schema';
import { importNews, verifyNews } from '../scripts/import-news';
import { harness, markdown } from './helpers';

let folder: string;
const file = (locale: string, slug: string, change: Partial<Article> = {}, body = 'Text of ' + slug) =>
  writeFile(join(folder, locale, slug + '.md'), markdown({ id: `${slug}-${locale}`, slug, translationKey: slug, locale: locale as 'en', title: `"${slug}" & more`, ...change }, body));
const live = { status: 'published' as const, createdAt: '2026-11-30T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z', publishedAt: '2026-12-01T00:00:00Z' };

before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'frillab-import-test-'));
  await Promise.all(['en', 'ko'].map((locale) => mkdir(join(folder, locale))));
  await file('en', 'public-one', { ...live, aliases: ['older-name'] });
  await file('ko', 'public-one', live);
  await file('en', 'unfinished');
  await file('en', 'taken', live);
  await file('en', 'no-picture', live, `![x](media:${'c'.repeat(32)}.webp)`);
});
after(() => rm(folder, { recursive: true, force: true }));

test('files move into the CMS once, and never over anything', async () => {
  const h = await harness();
  const who = { id: 'local-admin', role: 'admin' as const, name: 'admin' };
  const run = (apply: boolean) => importNews({ db: h.db, storage: h.storage, who, folder, apply });
  const results = async (apply: boolean) => Object.fromEntries((await run(apply)).outcomes.map(({ file, result }) => [file, result]));
  await h.write({ slug: 'taken', title: 'Written in the CMS' });
  const objects = h.storage.objects.size;

  const plan = { 'en/no-picture.md': 'failed', 'en/public-one.md': 'new', 'en/taken.md': 'conflict', 'en/unfinished.md': 'new', 'ko/public-one.md': 'new' };
  assert.deepEqual(await results(false), plan);
  assert.equal((await h.db.prepare('SELECT COUNT(*) AS n FROM posts').first<{ n: number }>())!.n, 1, 'a dry run writes nothing');
  assert.equal(h.storage.objects.size, objects);

  // D1 fails halfway. What was added stays whole, and the next run does the rest.
  let batches = 0;
  h.db.fail = () => ++batches > 1;
  assert.deepEqual(Object.values(await results(true)).filter((result) => result === 'added').length, 1);
  h.db.fail = null;
  const { outcomes: second } = await run(true);
  assert.deepEqual(second.map(({ result }) => result).sort(), ['added', 'added', 'conflict', 'failed', 'present']);
  assert.deepEqual(await results(true), { ...plan, 'en/public-one.md': 'present', 'en/unfinished.md': 'present', 'ko/public-one.md': 'present' });

  const page = await h.read('/news/public-one');
  assert.ok(page.status === 200 && page.text.includes('Text of public-one') && page.text.includes('hreflang="ko"'));
  assert.match(page.text, /published_time" content="2026-12-01T00:00:00Z"/);
  assert.match(page.text, /modified_time" content="2026-12-02T00:00:00Z"/);
  assert.equal((await h.read('/news/older-name')).headers.get('location'), '/news/public-one');
  assert.equal((await h.read('/news/unfinished')).status, 404);
  const saved = (await h.call('GET', '/articles/public-one-en')).data;
  assert.deepEqual([saved.article.status, saved.article.createdAt, saved.published.slug], ['published', '2026-11-30T00:00:00Z', 'public-one']);

  // Edited in the CMS since: that version stays.
  await h.call('PUT', '/articles/unfinished-en', { etag: (await h.call('GET', '/articles/unfinished-en')).data.etag, body: { article: (await h.call('GET', '/articles/unfinished-en')).data.article, body: 'Better' } });
  assert.equal((await results(true))['en/unfinished.md'], 'conflict');
  assert.equal((await h.call('GET', '/articles/unfinished-en')).data.body, 'Better\n');

  const get = (async (url: string) => (await h.read(new URL(url).pathname)).response) as unknown as typeof fetch;
  const there = second.filter(({ result }) => result === 'added' || result === 'present');
  assert.deepEqual(await verifyNews(there, 'https://x.example', get), []);
  await h.publish(['public-one-ko'], 'archive');
  assert.deepEqual(await verifyNews(there, 'https://x.example', get), ['/ko/news/public-one: 404, expected the article']);
});

test('articles that GitHub publishing made public are ready before the routes change', async () => {
  const h = await harness();
  const run = (apply: boolean) => importNews({ db: h.db, storage: h.storage, who: { id: 'local-admin', role: 'admin', name: 'admin' }, folder, apply });
  await run(true);
  for (let i = 0; i < 7; i++) await h.release({ slug: 'cms-' + i });
  // The state right after migration 0003: public in `posts`, with nothing for readers.
  await h.db.batch([h.db.prepare('DELETE FROM published_lists'), h.db.prepare('DELETE FROM published_posts')]);
  const dry = await run(false);
  assert.deepEqual([dry.prepared, dry.unready, (await h.read('/news/public-one')).status], [10, 0, 404]);
  const done = await run(true);
  assert.deepEqual([done.prepared, done.unready], [10, 0]);
  for (const path of ['/news/public-one', '/ko/news/public-one', '/news/cms-0', '/news/cms-6']) assert.equal((await h.read(path)).status, 200, path);
  assert.equal((await run(true)).prepared, 0);
});
