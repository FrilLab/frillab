import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { Article } from '../news/schema';
import { newsOptions } from '../scripts/build-news';
import { buildSitemap } from '../scripts/sitemap';
import { markdown } from './helpers';

const cover = 'c'.repeat(32) + '.webp';
const thumb = 'd'.repeat(32) + '.webp';
let root: string;
const out = () => join(root, 'site');
const read = (path: string) => readFileSync(join(out(), path), 'utf8');
const post = (slug: string, change: Partial<Article> = {}, body = 'Body text') => {
  const doc = { id: `${slug}-${change.locale ?? 'en'}`, slug, translationKey: slug, status: 'published' as const, publishedAt: '2026-12-01T00:00:00Z', title: 'Title ' + slug, createdAt: '2026-11-30T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', ...change };
  return [`news/${doc.locale ?? 'en'}/${slug}.md`, markdown(doc, body)] as const;
};
async function build(files: (readonly [string, string])[], name = 'site') {
  const content = join(root, 'content-' + name);
  for (const [path, text] of files) {
    await mkdir(dirname(join(content, path)), { recursive: true });
    await writeFile(join(content, path), text);
  }
  const target = join(root, name);
  await mkdir(target, { recursive: true });
  return spawnSync('npm', ['run', '--silent', 'build'], { encoding: 'utf8', env: { ...process.env, NEWS_CONTENT_DIR: content, SITE_OUT_DIR: target } });
}

describe('static news site', () => {
  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'frillab-site-'));
    const many = Array.from({ length: 13 }, (_, i) => post('post-' + i, { publishedAt: `2026-11-${10 + i}T00:00:00Z`, createdAt: '2026-11-01T00:00:00Z', tags: ['bulk'], category: 'release' }));
    const result = await build([
      ...many,
      post('hello', {
        title: 'Hello </script><b>"&', description: 'Desc "quoted" $& $1', category: 'news', topic: 'open-source', tags: ['bulk', 'vite'], aliases: ['old-hello'],
        updatedAt: '2026-12-05T00:00:00Z', cover: { media: cover, alt: 'Cover alt', caption: 'Cover caption' },
        sources: [{ title: 'Official', url: 'https://example.com/source', publisher: 'Pub', accessedAt: '2026-12-01' }],
      }, '## One\n\n## Two\n\n## Three\n\n```ts\nconst a = 1;\n```'),
      post('hello', { locale: 'ko', title: '안녕하세요', category: 'news', topic: 'open-source', sources: [{ title: '출처', url: 'https://example.com/source' }] }),
      post('clip', {
        category: 'video', cover: { media: cover, alt: 'x' },
        video: { provider: 'youtube', id: 'abcdefghijk', title: 'Clip', captions: [{ locale: 'en', media: 'e'.repeat(32) + '.vtt' }], transcript: 'Spoken words' },
        origin: { tool: 'frilremotion', artifactId: 'x', aiAssisted: true, license: 'CC0-1.0' },
      }),
      post('secret-draft', { status: 'draft', title: 'UNRELEASED', tags: ['hiddentag'] }),
      post('secret-approved', { status: 'approved', title: 'UNRELEASED' }),
      [`media/${cover}.json`, JSON.stringify({ id: cover, contentType: 'image/webp', bytes: 9, width: 1920, height: 1080, thumb })],
      [`media/${thumb}.json`, JSON.stringify({ id: thumb, contentType: 'image/webp', bytes: 9, width: 640, height: 360 })],
      [`media/${'e'.repeat(32)}.vtt.json`, JSON.stringify({ id: 'e'.repeat(32) + '.vtt', contentType: 'text/vtt', bytes: 9, name: 'clip.vtt' })],
    ]);
    assert.equal(result.status, 0, result.stderr);
  });
  after(() => rm(root, { recursive: true, force: true }));

  test('articles are complete without JavaScript', () => {
    const html = read('news/hello.html');
    for (const part of [
      '<html lang="en">', 'Hello &lt;/script&gt;&lt;b&gt;', 'hljs-keyword', 'href="https://example.com/source"', 'Cover caption',
      `srcSet="/media/${thumb} 640w, /media/${cover} 1920w"`, 'width="1920" height="1080"', 'href="#one"',
      '<link rel="canonical" href="https://frillab.com/news/hello" />', 'hreflang="ko" href="https://frillab.com/ko/news/hello"', 'hreflang="x-default"',
      `<meta property="og:image" content="https://frillab.com/media/${cover}" />`, '<meta property="og:type" content="article" />',
      'content="Desc &quot;quoted&quot; $&amp; $1"', '<time dateTime="2026-12-05T00:00:00Z">',
    ]) assert.ok(html.includes(part), part);
    assert.doesNotMatch(html, /hreflang="ja"/, 'a missing translation is not offered');
    assert.doesNotMatch(html, /\sstyle="/, 'inline styles would violate the CSP');
    const data = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1]);
    assert.deepEqual([data['@type'], data.headline, data.datePublished, data.citation], ['NewsArticle', 'Hello </script><b>"&', '2026-12-01T00:00:00Z', ['https://example.com/source']]);
  });

  test('video pages load nothing from YouTube until played', () => {
    const html = read('news/clip.html');
    for (const part of ['data-youtube="abcdefghijk"', 'Spoken words', 'download="clip.vtt"', 'Drafted with AI assistance', 'CC0-1.0', '"VideoObject"']) assert.ok(html.includes(part), part);
    assert.doesNotMatch(html, /<iframe|ytimg/);
  });

  test('lists are newest first, paginated, and filtered', () => {
    const list = read('news.html');
    assert.ok(list.indexOf('/news/clip"') > 0 && list.indexOf('/news/clip"') < list.indexOf('/news/post-12"'));
    assert.equal((list.split('<template')[0].match(/class="news-row"/g) ?? []).length, 10);
    assert.ok(list.includes('href="/news/page/2"'));
    assert.ok(read('news/page/2.html').includes('rel="prev" href="/news"'));
    assert.ok(read('news/category/release.html').includes('/news/category/release/page/2'));
    assert.ok(read('news/tag/vite.html').includes('Hello') && !read('news/tag/vite.html').includes('post-1'));
  });

  test('every language lists every article, in its own language where one exists', () => {
    const [ko, ja] = ['ko', 'ja'].map((l) => JSON.parse(read(l + '/news/search.json')) as { url: string; language?: string; languageName?: string }[]);
    assert.deepEqual([ko.length, ja.length], [15, 15], 'translations of one article are one entry');
    assert.deepEqual(ko.filter((row) => !row.language).map((row) => row.url), ['/ko/news/hello']);
    assert.ok(ja.every((row) => row.language === 'en' && row.languageName === 'English' && row.url.startsWith('/news/')));
    const html = read('ja/news.html').split('<template')[0];
    assert.ok(html.includes('<span data-field="language" lang="en">English</span>') && html.includes('href="/news/clip" lang="en" hrefLang="en"'));
    assert.ok(html.includes('noindex') && !read('ko/news.html').includes('noindex'), 'only lists with their own articles are indexed');
    assert.ok(read('ko/news/category/release.html').includes('noindex'));
    assert.ok(!read('ja/news/feed.xml').includes('<item>'), 'feeds keep to one language');
  });

  test('topics have pages, and only those with articles appear', () => {
    const topic = read('news/topic/open-source.html');
    assert.ok(topic.includes('href="/news/hello"') && !topic.includes('href="/news/post-1"'));
    assert.ok(topic.includes('hreflang="ko" href="https://frillab.com/ko/news/topic/open-source"'));
    assert.ok(read('news/topic/devtools.html').includes('/news/topic/devtools/page/2'));
    const home = read('news.html');
    assert.ok(home.includes('href="/news/topic/open-source"') && !home.includes('/news/topic/cloud'));
    assert.ok(!existsSync(join(out(), 'news/topic/cloud.html')));
    assert.ok(read('news/hello.html').includes('"articleSection":"Open Source"'));
    assert.ok(read('news/feed.xml').includes('Open Source') && read('sitemap.xml').includes('<loc>https://frillab.com/news/topic/open-source</loc>'));
    assert.ok(read('ko/news/hello.html').includes('<a href="/ko/news/topic/open-source">오픈소스</a>'));
  });

  test('articles lead to their neighbours and name their author', () => {
    const html = read('news/post-5.html');
    assert.ok(html.includes('rel="prev" href="/news/post-6"') && html.includes('rel="next" href="/news/post-4"') && html.includes('<span>FrilLab</span>'));
    assert.ok(!read('news/post-0.html').includes('rel="next"'), 'the oldest article has no older one');
    assert.ok(!read('ko/news/hello.html').includes('article-adjacent'), 'neighbours are in the same language');
  });

  test('a large sitemap is split and indexed, and dates come from the articles', () => {
    const base = readFileSync('public/sitemap.xml', 'utf8');
    const entries = Array.from({ length: 5 }, (_, i) => ({ url: '/news/' + i, lastmod: `2026-12-0${i + 1}T00:00:00Z` }));
    assert.deepEqual([...buildSitemap(base, entries, 'https://x.example').keys()], ['sitemap.xml']);
    const files = buildSitemap(base, entries, 'https://x.example', 3);
    assert.deepEqual([...files.keys()], ['sitemap-1.xml', 'sitemap-2.xml', 'sitemap-3.xml', 'sitemap.xml']);
    assert.ok(files.get('sitemap-1.xml')!.includes('<loc>https://frillab.com/ko</loc>'), 'existing pages stay');
    assert.ok(files.get('sitemap.xml')!.includes('<loc>https://x.example/sitemap-3.xml</loc><lastmod>2026-12-05T00:00:00Z</lastmod>'));
    assert.equal([...files.values()].join('').match(/<url>/g)!.length, 7);
  });

  test('drafts and unpublished states leave no trace', () => {
    for (const name of readdirSync(out(), { recursive: true, encoding: 'utf8' }).filter((n) => /\.(html|xml|json|txt)$|_redirects$/.test(n)))
      assert.doesNotMatch(read(name), /UNRELEASED|secret-|hiddentag/, name);
  });

  test('feeds, sitemap, search and redirects agree with the pages', () => {
    const rss = read('news/feed.xml');
    assert.ok(rss.includes('<title>Hello &lt;/script&gt;') && rss.includes('<guid isPermaLink="false">hello-en</guid>'));
    assert.ok(read('ko/news/feed.xml').includes('안녕하세요') && !read('ko/news/feed.xml').includes('Hello'));
    const urls = [...read('sitemap.xml').matchAll(/<loc>https:\/\/frillab\.com([^<]*)<\/loc>/g)].map((m) => m[1]);
    for (const url of urls) assert.ok(existsSync(join(out(), url === '/' ? 'index.html' : url + '.html')), url);
    assert.ok(urls.includes('/news/hello') && urls.includes('/ko/news/hello') && !urls.includes('/ja/news'));
    const index = JSON.parse(read('news/search.json'));
    assert.equal(index.length, 15);
    for (const entry of index) assert.ok(existsSync(join(out(), entry.url + '.html')));
    assert.ok(read('_redirects').includes('/news/old-hello /news/hello 301') && read('_redirects').includes('/ko/news/rss.xml /ko/news/feed.xml 301'));
    assert.equal((rss.match(/<item>/g) ?? []).length, 15);
    assert.ok(read('news/hello.html').includes('type="application/rss+xml" title="FrilLab News" href="/news/feed.xml"'));
    assert.equal(JSON.parse(read('news/manifest.json')).articles.length, 16);
  });

  test('admin code and secrets stay out of the public bundle', () => {
    for (const name of readdirSync(join(out(), 'assets')))
      assert.doesNotMatch(read('assets/' + name), /admin\/api|GITHUB_TOKEN|MEDIA_BUCKET|x-frillab-admin|editor-bar/, name);
  });

  test('the feed size is a setting, and a wrong value is an error', () => {
    assert.equal(newsOptions({}).feedLimit, 30);
    assert.equal(newsOptions({ NEWS_FEED_LIMIT: '5' }).feedLimit, 5);
    for (const value of ['0', '-1', 'ten', '1.5']) assert.throws(() => newsOptions({ NEWS_FEED_LIMIT: value }), /NEWS_FEED_LIMIT/, value);
  });

  test('the page template is not published', () => {
    assert.ok(!existsSync(join(out(), 'src')));
    for (const name of ['news.html', 'ko/news.html', 'ja/news.html']) assert.ok(!read(name).includes('<div id="root"></div>'), name);
  });

  test('invalid content stops the build', async () => {
    const cases: [string, (readonly [string, string])[], RegExp][] = [
      ['missing-media', [post('a', {}, `![x](media:${cover})`)], /media\.missing/],
      ['future', [post('a', { publishedAt: '2999-01-01T00:00:00Z' })], /date\.scheduled/],
      ['wrong-path', [['news/en/b.md', post('a')[1]]], /path does not match/],
      ['clash', [post('a'), post('b', { aliases: ['a'] })], /slug\.conflict/],
    ];
    const results = await Promise.all(cases.map(async ([name, files]) => build(files, name)));
    results.forEach((result, i) => {
      assert.notEqual(result.status, 0, cases[i][0]);
      assert.match(result.stderr, cases[i][2]);
    });
  });
});
