import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { before, describe, test } from 'node:test';
import { searchable } from '../admin/server/published';
import type { Article } from '../news/schema';
import { publicHeaders } from '../src/lib/public-headers';
import { harness, png } from './helpers';

type Harness = Awaited<ReturnType<typeof harness>>;
let h: Harness;
let cover: string;
let thumb: string;
let captions: string;
const page = async (path: string) => {
  const { status, text } = await h.read(path);
  assert.equal(status, 200, path);
  return text;
};
const rows = (html: string) => (html.split('<template')[0].match(/class="news-row"/g) ?? []).length;
const search = async (path: string) => JSON.parse(await page(path)) as { url: string; title: string; language?: string; languageName?: string; languages?: string[] }[];

describe('the public site', () => {
  before(async () => {
    h = await harness();
    const post = (slug: string, change: Partial<Article> = {}, body = 'Body text') =>
      h.release({ id: `${slug}-${change.locale ?? 'en'}`, slug, translationKey: slug, title: 'Title ' + slug, ...change }, body);
    const upload = async (query: string, body: Uint8Array) => (await h.call('POST', '/media?' + query, { body })).data.media.id as string;
    thumb = await upload('purpose=thumbnail', png(64, 36, { seed: 1 }));
    cover = await upload('purpose=cover&thumb=' + thumb, png(1920, 1080, { seed: 2 }));
    captions = await upload('purpose=caption&name=clip.vtt', new TextEncoder().encode('WEBVTT\n\n00:00.000 --> 00:01.000\nHi\n'));
    for (let i = 0; i < 13; i++) await post('post-' + i, { tags: ['bulk'], category: 'release', topic: i === 5 ? 'open-source' : 'devtools' });
    await post('hello', {
      title: 'Hello </script><b>"&', description: 'Desc "quoted" $& $1', category: 'news', topic: 'open-source', tags: ['bulk', 'vite'],
      cover: { media: cover, alt: 'Cover alt', caption: 'Cover caption' },
      sources: [{ title: 'Official', url: 'https://example.com/source', publisher: 'Pub', accessedAt: '2026-12-01' }],
    }, '## One\n\n## Two\n\n## Three\n\n```ts\nconst a = 1;\n```\n\n<script>alert(1)</script>');
    await post('hello', { locale: 'ko', title: '안녕하세요', category: 'news', topic: 'open-source', sources: [{ title: '출처', url: 'https://example.com/source' }] });
    await post('clip', {
      category: 'video', cover: { media: cover, alt: 'x' },
      video: { provider: 'youtube', id: 'abcdefghijk', title: 'Clip', captions: [{ locale: 'en', media: captions }], transcript: 'Spoken words' },
      origin: { tool: 'frilremotion', artifactId: 'x', aiAssisted: true, license: 'CC0-1.0' },
    });
    await h.write({ slug: 'secret-draft', title: 'UNRELEASED', tags: ['hiddentag'], translationKey: 'hello', locale: 'ja' });
    await h.approve(await h.write({ slug: 'secret-approved', title: 'UNRELEASED', topic: 'cloud' }));
  });

  test('articles are complete without JavaScript, and safe', async () => {
    const html = await page('/news/hello');
    for (const part of [
      '<html lang="en">', 'Hello &lt;/script&gt;&lt;b&gt;', 'hljs-keyword', 'href="https://example.com/source"', 'Cover caption',
      `srcSet="/media/${thumb} 64w, /media/${cover} 1920w"`, 'width="1920" height="1080"', 'href="#one"',
      '<link rel="canonical" href="https://frillab.com/news/hello" />', 'hreflang="ko" href="https://frillab.com/ko/news/hello"', 'hreflang="x-default"',
      `<meta property="og:image" content="https://frillab.com/media/${cover}" />`, '<meta property="og:type" content="article" />',
      'content="Desc &quot;quoted&quot; $&amp; $1"', '"articleSection":"Open Source"', 'type="application/rss+xml" title="FrilLab News" href="/news/feed.xml"',
    ]) assert.ok(html.includes(part), part);
    assert.doesNotMatch(html, /hreflang="ja"/, 'an unpublished translation is not offered');
    for (const part of [' style="', '<script>', 'href="javascript']) assert.ok(!html.toLowerCase().includes(part), part);
    const data = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1]);
    assert.deepEqual([data['@type'], data.headline, data.citation], ['NewsArticle', 'Hello </script><b>"&', ['https://example.com/source']]);
    assert.ok((await page('/ko/news/hello')).includes('<a href="/ko/news/topic/open-source">오픈소스</a>'));
  });

  test('terms of use are shown as chosen, and not at all when nobody chose', async () => {
    const ids = [
      await h.release({ slug: 'no-terms', license: undefined }),
      await h.release({ slug: 'reserved', license: 'all-rights-reserved' }),
      await h.release({ slug: 'credit', license: 'CC-BY-4.0', aiNotice: false }),
    ];
    const [free, none, reserved, credit] = await Promise.all(['clip', 'no-terms', 'reserved', 'credit'].map((slug) => page('/news/' + slug)));
    assert.ok(free.includes('without credit') && free.includes('"license":"https://creativecommons.org/publicdomain/zero/1.0/"'));
    assert.doesNotMatch(none, /creativecommons|without permission/);
    assert.ok(reserved.includes('without permission') && !reserved.includes('creativecommons'));
    assert.ok(credit.includes('if you name the source') && credit.includes('rel="license noopener noreferrer" href="https://creativecommons.org/licenses/by/4.0/"'));
    await h.publish(ids, 'delete');
  });

  test('video pages load nothing from YouTube until played', async () => {
    const html = await page('/news/clip');
    for (const part of ['data-youtube="abcdefghijk"', 'Spoken words', 'download="clip.vtt"', 'Drafted with AI assistance', 'CC0-1.0', '"VideoObject"']) assert.ok(html.includes(part), part);
    assert.doesNotMatch(html, /<iframe|ytimg/);
  });

  test('lists are newest first, paginated, and filtered', async () => {
    const list = await page('/news');
    assert.ok(list.indexOf('/news/clip"') > 0 && list.indexOf('/news/clip"') < list.indexOf('/news/post-12"'));
    assert.ok(rows(list) === 10 && list.includes('href="/news/page/2"') && list.includes('1 / 2'));
    const second = await page('/news/page/2');
    assert.ok(rows(second) === 5 && second.includes('rel="prev" href="/news"') && second.includes('canonical" href="https://frillab.com/news/page/2"'));
    assert.ok((await page('/news/category/release')).includes('/news/category/release/page/2'));
    assert.equal(rows(await page('/news/category/release/page/2')), 3);
    assert.ok((await page('/news/tag/vite')).includes('Hello') && !(await page('/news/tag/vite')).includes('post-1'));
    const topic = await page('/news/topic/open-source');
    assert.ok(topic.includes('href="/news/hello"') && !topic.includes('href="/news/post-1"') && topic.includes('hreflang="ko" href="https://frillab.com/ko/news/topic/open-source"'));
    assert.ok(list.includes('href="/news/topic/open-source"') && !list.includes('/news/topic/cloud'), 'only topics with articles appear');
  });

  test('every language lists every article, in its own language where one exists', async () => {
    const [ko, ja] = [await search('/ko/news/search.json'), await search('/ja/news/search.json')];
    assert.deepEqual([ko.length, ja.length], [15, 15], 'translations of one article are one entry');
    assert.deepEqual(ko.find((row) => row.url.endsWith('/hello'))?.languages, ['en', 'ko'], 'published languages only');
    assert.deepEqual(ko.find((row) => row.url === '/news/clip')?.languages, ['en']);
    assert.deepEqual(ko.filter((row) => !row.language).map((row) => row.url), ['/ko/news/hello']);
    assert.ok(ja.every((row) => row.language === 'en' && row.languageName === 'English' && row.url.startsWith('/news/')));
    const html = (await page('/ja/news')).split('<template')[0];
    assert.ok(html.includes('<span data-field="language" lang="en">English</span>') && html.includes('href="/news/clip" lang="en" hrefLang="en"'));
    assert.ok(html.includes('noindex') && !(await page('/ko/news')).includes('noindex'), 'only lists with their own articles are indexed');
    assert.ok((await page('/ko/news/category/release')).includes('noindex'));
    assert.ok(!(await page('/ja/news/feed.xml')).includes('<item>'), 'feeds keep to one language');
  });

  test('articles lead to their neighbours and to related ones', async () => {
    const html = await page('/news/post-5');
    assert.ok(html.includes('rel="prev" href="/news/post-6"') && html.includes('rel="next" href="/news/post-4"') && html.includes('<span>FrilLab</span>'));
    assert.ok(html.indexOf('/news/hello') > 0, 'same tag and topic');
    assert.ok(!(await page('/news/post-0')).includes('rel="next"'), 'the oldest article has no older one');
    assert.ok(!(await page('/ko/news/hello')).includes('article-adjacent'), 'neighbours are in the same language');
  });

  test('search finds words in any order, by title first, and treats symbols as text', async () => {
    const urls = async (words: string, home = '/news') => (await search(`${home}/search.json?q=${encodeURIComponent(words)}`)).map((row) => row.url);
    assert.deepEqual(await urls('POST-7 title'), ['/news/post-7']);
    assert.deepEqual(await urls('안녕', '/ko/news'), ['/ko/news/hello']);
    assert.ok((await urls('open source')).includes('/news/hello'), 'names of topics count');
    assert.ok((await urls('오픈소스', '/ko/news')).includes('/ko/news/hello'));
    assert.equal((await urls('bulk')).length, 14);
    for (const nothing of ['%', '_', "' OR 1=1 --", 'UNRELEASED', 'hiddentag']) assert.deepEqual(await urls(nothing), [], nothing);
    assert.deepEqual(await urls('a '.repeat(500)), await urls('a'));
    assert.equal(searchable('  ＦＯＯ\n Bar '), 'foo bar');
  });

  test('feeds and the sitemap agree with the pages', async () => {
    const rss = await page('/news/feed.xml');
    assert.ok(rss.includes('<title>Hello &lt;/script&gt;') && rss.includes('<guid isPermaLink="false">hello-en</guid>') && rss.includes('Open Source'));
    assert.equal((rss.match(/<item>/g) ?? []).length, 15);
    assert.ok((await page('/ko/news/feed.xml')).includes('안녕하세요') && !(await page('/ko/news/feed.xml')).includes('Hello'));
    const xml = await page('/sitemap.xml');
    const urls = [...xml.matchAll(/<loc>https:\/\/frillab\.com([^<]*)<\/loc>/g)].map((m) => m[1]);
    const home = [...readFileSync('public/sitemap.xml', 'utf8').matchAll(/<loc>https:\/\/frillab\.com([^<]*)<\/loc>/g)].map((m) => m[1]);
    assert.deepEqual(urls.slice(0, home.length), home, 'the pages of the static site stay');
    for (const url of urls.slice(home.length)) await page(url);
    assert.ok(urls.includes('/news/topic/open-source') && urls.includes('/ko/news/hello') && !urls.includes('/ja/news'));
    assert.equal((await h.read('/sitemap-1.xml')).status, 404, 'one file needs no index');
  });

  test('drafts and unpublished states leave no trace', async () => {
    for (const path of ['/news', '/news/page/2', '/ja/news', '/news/hello', '/news/clip', '/news/feed.xml', '/sitemap.xml', '/news/search.json', '/ja/news/search.json'])
      assert.doesNotMatch(await page(path), /UNRELEASED|secret-|hiddentag|local-admin|admin@/, path);
    for (const path of ['/ja/news/hello', '/ja/news/secret-draft', '/news/secret-approved', '/news/tag/hiddentag', '/news/topic/cloud']) assert.equal((await h.read(path)).status, 404, path);
  });

  test('addresses answer with the right status, and one address has one cache entry', async () => {
    const answer = async (path: string, init?: RequestInit) => {
      const { status, headers } = await h.read(path, init);
      return [status, headers.get('location')];
    };
    assert.deepEqual(await answer('/ko/news/?a=1'), [307, '/ko/news?a=1']);
    assert.deepEqual(await answer('/news/hello.html'), [307, '/news/hello']);
    assert.deepEqual(await answer('/ko/news/rss.xml'), [301, '/ko/news/feed.xml']);
    for (const path of ['/news/missing', '/news/page/1', '/news/page/3', '/news/page/0', '/news/topic', '/news/topic/none', '/news/tag/bulk/page/9', '/news/a/b', '/news/HELLO', '/news/%00', '/news/' + 'a'.repeat(300), '/en/news', '/newsletter', '/sitemapx', '/media/x', '/news/assets/none.js']) assert.equal((await answer(path))[0], 404, path);
    assert.equal((await answer('/news', { method: 'POST' }))[0], 405);
    assert.match((await h.read('/news/missing')).text, /Lost in the/);
    const plain = await h.read('/news/hello');
    const tracked = await h.read('/news/hello?utm_source=x', { headers: { cookie: 'a=b', authorization: 'Bearer x' } });
    assert.equal(plain.text, tracked.text);
  });

  test('responses carry the headers of the static site and say how long they may be kept', async () => {
    const block = readFileSync('public/_headers', 'utf8').split('/assets/*')[0];
    assert.deepEqual(Object.fromEntries([...block.matchAll(/^ {2}([\w-]+): (.*)$/gm)].map(([, name, value]) => [name.toLowerCase(), value])), publicHeaders);
    for (const path of ['/news', '/news/hello', '/news/missing', '/news/feed.xml', '/sitemap.xml', '/news/search.json', '/news/rss.xml']) {
      const { headers } = await h.read(path);
      for (const [name, value] of Object.entries(publicHeaders)) assert.equal(headers.get(name), value, path + ' ' + name);
      assert.deepEqual(['cache-control', 'cloudflare-cdn-cache-control', 'cache-tag'].map((name) => headers.get(name)), ['public, max-age=0, must-revalidate', 'public, max-age=300, stale-if-error=3600', 'news'], path);
      assert.equal(headers.get('set-cookie'), null);
    }
    const [script] = readdirSync('dist-admin/news/assets').filter((name) => name.endsWith('.js'));
    assert.match((await h.read('/news/assets/' + script)).headers.get('cache-control')!, /immutable/);
    // A page of another version still gets a script and styles, which nobody may keep under that name.
    for (const name of readdirSync('dist-admin/news/assets')) {
      const other = await h.read('/news/assets/' + name.replace(/-[\w-]+\./, '-0ld_Ha-h.'));
      assert.deepEqual([other.status, other.headers.get('cache-control'), other.text], [200, 'no-store', readFileSync('dist-admin/news/assets/' + name, 'utf8')], name);
      assert.match(other.headers.get('content-type')!, name.endsWith('.js') ? /javascript/ : /css/);
    }
    h.db.prepare = ((prepare) => (sql: string) => { if (sql.includes('published_lists')) throw new Error('D1 is down'); return prepare(sql); })(h.db.prepare);
    const down = await h.read('/news');
    assert.deepEqual([down.status, down.headers.get('cache-control'), down.text], [503, 'no-store', 'Temporarily unavailable']);
  });

  test('admin code and secrets stay out of what readers load', () => {
    for (const name of readdirSync('dist-admin/news/assets')) assert.doesNotMatch(readFileSync('dist-admin/news/assets/' + name, 'utf8'), /admin\/api|MEDIA_BUCKET|x-frillab-admin|editor-bar/, name);
  });
});

test('thousands of articles cost a page no more than a few', { timeout: 110_000 }, async () => {
  h = await harness();
  const total = 5000;
  await h.release({ slug: 'seed', tags: ['bulk'] });
  const { results: [seed] } = await h.db.prepare('SELECT * FROM post_revisions').all<Record<string, unknown>>();
  const n = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${total - 1})`;
  const date = "strftime('%Y-%m-%dT%H:%M:%SZ', 1700000000 + i * 60, 'unixepoch')";
  const copy = async (table: string, change: Record<string, string>, where = '1 = 1') => {
    const { results } = await h.db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all<{ name: string }>();
    const names = results.map(({ name }) => name);
    return h.db.prepare(`${n} INSERT INTO ${table} (${names.join(', ')}) SELECT ${names.map((name) => change[name] ?? 't.' + name).join(', ')} FROM n, ${table} t WHERE ${where}`);
  };
  await h.db.batch([
    h.db.prepare('PRAGMA defer_foreign_keys = true'),
    await copy('posts', { id: "'p' || i", slug: "'s' || i", published_slug: "'s' || i", translation_key: "'p' || i", current_revision_id: "'r' || i", published_revision_id: "'r' || i", origin_key: 'NULL' }),
    await copy('post_revisions', { id: "'r' || i", post_id: "'p' || i", content_key: "'k' || i" }, `t.id = '${seed.id}'`),
    await copy('published_posts', { post_id: "'p' || i", revision_id: "'r' || i", slug: "'s' || i", translation_key: "'p' || i", html_key: "'h' || i", published_at: date }),
    await copy('published_lists', { post_id: "'p' || i", published_at: date }),
  ]);
  const used: number[] = [];
  const time = async (path: string) => {
    h.db.queries.length = 0;
    const start = performance.now();
    const result = await h.read(path);
    used.push(performance.now() - start);
    assert.equal(result.status, 200, path);
    assert.ok(h.db.queries.length <= 12, `${path}: ${h.db.queries.length} queries`);
    return result.text;
  };
  await time('/news');
  assert.ok((await time('/news/page/400')).includes('400 / 500'));
  assert.equal((await time('/news/page/400')).length < 30_000, true);
  await time('/news/seed');
  assert.equal(JSON.parse(await time('/news/search.json?q=title')).length, 30);
  const index = await time('/sitemap.xml');
  assert.equal((index.match(/<sitemap>/g) ?? []).length, 5);
  assert.equal([...(await time('/sitemap-2.xml')).matchAll(/<url>/g)].length, 1000);
  assert.equal((await h.read('/sitemap-6.xml')).status, 404);
  const plan = async (sql: string) => (await h.db.prepare('EXPLAIN QUERY PLAN ' + sql).all<{ detail: string }>()).results.map((row) => row.detail).join('\n');
  assert.doesNotMatch(await plan("SELECT 1 FROM published_lists l JOIN published_posts p ON p.post_id = l.post_id WHERE l.locale = 'en' AND l.facet = '' ORDER BY l.published_at DESC, l.post_id LIMIT 10"), /SCAN|TEMP B-TREE/);
  assert.doesNotMatch(await plan("SELECT 1 FROM published_posts p WHERE p.language = 'en' AND p.published_at >= 'x' AND (p.published_at > 'x' OR p.post_id < 'y') ORDER BY p.published_at, p.post_id DESC LIMIT 1"), /SCAN|TEMP B-TREE/);
  const doc = await h.approve(await h.write({ slug: 'one-more', title: 'One more' }));
  const start = performance.now();
  assert.equal((await h.publish([doc.article.id])).status, 200);
  console.log(`5,000 articles: pages ${used.map((ms) => ms.toFixed(0)).join(', ')} ms; publish ${(performance.now() - start).toFixed(0)} ms`);
});
