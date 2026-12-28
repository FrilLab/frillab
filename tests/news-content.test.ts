import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { contentHash, DocumentError, parseDocument, serializeDocument } from '../news/document';
import { newTranslation, slugify } from '../news/draft';
import { highlight } from '../news/highlight';
import { next } from '../news/lifecycle';
import { inspectMarkdown, renderMarkdown, youtubeId } from '../news/markdown';
import { statuses, showsAiNotice } from '../news/schema';
import { validateDocument } from '../news/validate';
import { renderSchemas } from '../scripts/write-schema';
import { article, markdown } from './helpers';

const id = 'a'.repeat(32) + '.webp';
const render = (body: string) => renderMarkdown(body, { mediaUrl: (m) => '/media/' + m, highlight }).html;
const context = { now: new Date('2026-12-28T00:00:00Z'), others: [], media: () => ({ id, contentType: 'image/webp' }) };
const codes = (change = {}, body = 'Text', ctx = {}) =>
  validateDocument({ article: article(change), body }, { ...context, ...ctx }).map((i) => i.code);

test('documents survive a round trip with the same content hash', async () => {
  const doc = {
    article: article({
      title: 'Colon: "quotes" # and 한국어', tags: ['one'], cover: { media: id, alt: 'x' },
      video: { provider: 'youtube', id: 'abcdefghijk', title: 'V', captions: [], transcript: 'a\n\n  b: c\n' },
      sources: [{ title: 'S', url: 'https://example.com/?a=1&b=2', accessedAt: '2026-12-28' }],
    }),
    body: '---\nnot: frontmatter\n---\n\n본문  \n',
  };
  const again = parseDocument(serializeDocument(doc));
  assert.deepEqual(again.article, doc.article);
  assert.equal(await contentHash(again), await contentHash(doc));
  assert.equal(await contentHash(parseDocument(serializeDocument(doc).replaceAll('\n', '\r\n'))), await contentHash(doc));
});

test('the content hash ignores workflow fields and nothing else', async () => {
  const base = { article: article(), body: 'x' };
  const hash = await contentHash(base);
  const at = '2027-01-01T00:00:00Z';
  assert.equal(await contentHash({ ...base, article: { ...base.article, status: 'approved', updatedAt: at, publishedAt: at } }), hash);
  for (const change of [{ title: 'y' }, { slug: 'y' }, { author: 'y' }, { sources: [{ title: 'S', url: 'https://a.example' }] }, { cover: { media: id, alt: '' } }])
    assert.notEqual(await contentHash({ ...base, article: { ...base.article, ...change } }), hash, JSON.stringify(change));
  assert.notEqual(await contentHash({ ...base, body: 'y' }), hash);
});

test('frontmatter is strict about shape, dates, slugs and unknown fields', () => {
  const fails = (from: string | RegExp, to: string) => assert.throws(() => parseDocument(markdown().replace(from, to)), DocumentError, to);
  fails(/slug: .*/, 'slug: ../etc');
  fails(/slug: .*/, 'slug: category');
  fails(/slug: .*/, 'slug: topic');
  fails(/createdAt: .*/, 'createdAt: 2026-13-40');
  fails(/createdAt: .*/, 'createdAt: "2026-12-28T00:00:00+09:00"');
  fails(/schemaVersion: 1/, 'schemaVersion: 2');
  fails(/author: .*/, 'verified: true');
  fails(/title: .*/, 'title: ""');
  fails(/title: .*/, 'title: &a [*a]');
  fails(/^---/, '');
  assert.throws(() => parseDocument(markdown({ sources: [{ title: 'x', url: 'javascript:alert(1)' }] })), DocumentError);
  assert.throws(() => parseDocument(markdown({ sources: [{ title: 'x', url: 'http://insecure.example' }] })), DocumentError);
});

test('markdown renders tables, code, captions and unique heading ids', () => {
  const html = render(`## 같은 제목\n\n## 같은 제목\n\n![Alt](media:${id} "Cap")\n\n| a |\n|---|\n| 1 |\n\n> q\n\n- i\n\n\`\`\`ts\nconst a = 1;\n\`\`\``);
  for (const part of ['id="같은-제목"', 'id="같은-제목-1"', '<figcaption>Cap</figcaption>', `src="/media/${id}"`, '<table>', '<blockquote>', '<li>', 'hljs-keyword', 'data-language="ts"'])
    assert.ok(html.includes(part), part);
});

test('markdown never produces executable or remote content', () => {
  const attacks = [
    '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<iframe src="https://evil.example"></iframe>',
    '[x](javascript:alert(1))', '[x](JaVaScRiPt:alert(1))', '[x](&#106;avascript:alert(1))', '[x](java\nscript:alert(1))',
    '[x](data:text/html;base64,PHNjcmlwdD4=)', '[x](vbscript:x)', '![x](https://evil.example/pixel.png)', '![x](//evil.example/p.png)',
    '![x" onerror="alert(1)](media:' + id + ')', `![a](media:${id} "<script>alert(1)</script>")`, '[x](//evil.example)',
    '```html"><script>alert(1)</script>\nx\n```', '```js\n</code></pre><script>alert(1)</script>\n```', '## <img src=x onerror=alert(1)>',
    '[x](media:../../etc/passwd)', '<https://a.example/"onmouseover="alert(1)>', 'https://www.youtube.com/watch?v=abcdefghijk"><script>',
    '[a]: javascript:alert(1)\n\n[a]',
  ];
  for (const attack of attacks) {
    const html = render(attack);
    const tags = html.match(/<[a-z][^>]*>/gi) ?? [];
    for (const tag of tags) {
      assert.doesNotMatch(tag, /^<(?:script|iframe|object|embed|style|form|base|meta|link)/i, attack);
      // Attribute names only: quoted values may legitimately contain any text.
      assert.doesNotMatch(tag.replace(/"[^"]*"/g, '""'), /\son\w+\s*=/i, attack);
      const url = /(?:href|src)="([^"]*)"/i.exec(tag)?.[1] ?? '#';
      assert.match(url, /^(?:https?:|mailto:|#|\/media\/[0-9a-f]{32}\.)/i, attack);
      if (tag.startsWith('<img')) assert.match(url, /^\/media\//, attack);
    }
  }
});

test('YouTube links become a facade that loads nothing by itself', () => {
  for (const url of ['https://www.youtube.com/watch?v=abcdefghijk', 'https://youtu.be/abcdefghijk', 'https://www.youtube.com/shorts/abcdefghijk'])
    assert.equal(youtubeId(url), 'abcdefghijk');
  for (const url of [
    'https://youtube.com/watch?v=abcdefghijk', 'https://m.youtube.com/watch?v=abcdefghijk', 'https://www.youtube.com/watch?list=PL1&v=abcdefghijk&t=1m30s',
    'https://www.youtube.com/watch?v=abcdefghijk&ab_channel=한글', 'https://youtu.be/abcdefghijk?si=x_1-Z', 'https://www.youtube.com/live/abcdefghijk?feature=share', 'https://www.youtube.com/embed/abcdefghijk',
  ]) assert.ok(render('위\n' + url + '\n아래').includes('data-youtube="abcdefghijk"'), url);
  for (const url of ['https://youtube.com.evil.example/watch?v=abcdefghijk', 'http://www.youtube.com/watch?v=abcdefghijk', 'https://a@youtu.be/abcdefghijk', 'https://youtu.be/short', 'https://www.youtube.com/@channel'])
    assert.equal(youtubeId(url), null, url);
  const html = render('https://www.youtube.com/watch?v=abcdefghijk');
  assert.ok(html.includes('data-youtube="abcdefghijk"'));
  assert.doesNotMatch(html, /<iframe|ytimg/);
});

test('images and videos keep their own block wherever they stand', () => {
  const image = `![Alt](media:${id} "Cap")`;
  const video = 'https://youtu.be/abcdefghijk';
  const count = (html: string, part: string) => html.split(part).length - 1;
  for (const body of [`${image}\n\n${video}`, `Above\n${image}\n${video}\nBelow`, `Above  \n${image}  \n${video}  \nBelow`, `- Item\n\n  ${image}\n  ${video}\n- Next`, `- Item\n  ${image}\n  ${video}`, `> Quote\n> ${image}\n> ${video}`]) {
    const html = render(body);
    assert.equal(count(html, '<figcaption>Cap</figcaption></figure>'), 1, body);
    assert.equal(count(html, 'data-youtube="abcdefghijk"'), 1, body);
    // A figure or div inside a paragraph is invalid, and browsers would tear the page apart.
    assert.doesNotMatch(html, /<p>(?:(?!<\/p>)[\s\S])*<(?:figure|div)/, body);
    for (const tag of ['p', 'figure', 'div', 'ul', 'li', 'blockquote']) assert.equal((html.match(new RegExp(`<${tag}[ >]`, 'g')) ?? []).length, count(html, `</${tag}>`), tag + ' in ' + body);
    for (const text of ['Above', 'Below', 'Item', 'Next', 'Quote']) if (body.includes(text)) assert.ok(html.includes(text), text);
  }
  assert.equal(count(render(`${image}\n${image}`), '<figure>'), 2);
  // Within a sentence both stay where they were written.
  assert.match(render(`See ${image} here`), /^<p>See <img[^>]+> here<\/p>/);
  assert.match(render(`See ${video} here`), /^<p>See <a /);
  assert.equal(render('One\ntwo **three\nfour**'), '<p>One\ntwo <strong>three\nfour</strong></p>\n');
  const clip = render(`![Clip](media:${'b'.repeat(32)}.mp4)`);
  assert.ok(clip.includes('download') && !clip.includes('<img'));
  assert.ok(codes({}, `![Clip](media:${'b'.repeat(32)}.mp4)`).includes('image.not_image'));
});

test('validation reports each publishing rule', () => {
  assert.deepEqual(codes(), []);
  assert.ok(codes({}, '').includes('body.empty'));
  assert.ok(codes({ category: 'news' }).includes('sources.missing'));
  assert.ok(codes({ category: 'video' }).includes('video.missing'));
  assert.ok(codes({}, `![](media:${id})`).includes('image.alt_missing'));
  assert.ok(codes({}, '![a](https://x.example/a.png)').includes('image.external'));
  assert.ok(codes({}, `![a](media:${id})`, { media: () => undefined }).includes('media.missing'));
  assert.ok(codes({ cover: { media: id, alt: 'a' } }, 'x', { media: () => ({ id, contentType: 'image/svg+xml' }) }).includes('cover.not_image'));
  assert.ok(codes({ publishedAt: '2027-01-01T00:00:00Z' }).includes('date.scheduled'));
  assert.ok(codes({ updatedAt: '2020-01-01T00:00:00Z' }).includes('date.order'));
  assert.ok(codes({}, '[x](javascript:alert(1))').includes('body.unsafe_link'));
  assert.ok(codes({ locale: 'ko' }).includes('locale.mismatch'));
  assert.ok(!codes({ locale: 'ja', title: 'お知らせ' }).includes('locale.mismatch'));
  assert.ok(codes({ title: '' }).some((c) => c.startsWith('schema.')));
  assert.ok(codes({ origin: { tool: 'frilremotion', artifactId: 'x', aiAssisted: true } }).includes('origin.license_missing'));
});

test('validation compares an article with its neighbours', () => {
  const others = [article({ id: 'other', slug: 'taken', aliases: ['old-name'], translationKey: 'key', title: 'Same Title!' })];
  assert.ok(codes({ slug: 'taken' }, 'x', { others }).includes('slug.conflict'));
  assert.ok(codes({ slug: 'old-name' }, 'x', { others }).includes('slug.conflict'));
  assert.ok(codes({ translationKey: 'key' }, 'x', { others }).includes('translation.duplicate'));
  assert.ok(codes({ title: 'same  title' }, 'x', { others }).includes('content.duplicate'));
  assert.ok(codes({ topic: undefined }).includes('topic.missing'));
  assert.ok(!codes({ topic: 'open-source' }).includes('topic.missing'));
  assert.ok(codes({ translationKey: 'key', locale: 'ko', topic: 'ai' }, 'x', { others }).includes('translation.topic'));
  const translated = codes({ slug: 'taken', translationKey: 'key', locale: 'ko', title: '제목', category: 'release' }, 'x', { others });
  assert.ok(translated.includes('translation.category'));
  assert.ok(!translated.includes('slug.conflict'));
});

test('checking a text before rendering it changes nothing in the result', () => {
  const id = 'c'.repeat(32) + '.webp';
  const body = `## A\n\n## A\n\n[f](media:${id}) https://example.com\n\n![x](media:${id} "Caption")\n\n~~~ts\nconst a = 1;\n~~~\n`;
  const render = (prefix: string) => renderMarkdown(body, { mediaUrl: (media) => prefix + media });
  const [plain, other] = [render('/a/'), render('/b/')];
  inspectMarkdown(body);
  assert.deepEqual([render('/a/'), render('/b/')], [plain, other]);
});

test('publishing is reachable only through approval', () => {
  assert.deepEqual(statuses.filter((s) => next(s, 'publish')), ['approved']);
  assert.deepEqual(statuses.filter((s) => next(s, 'approve')), ['draft', 'review']);
  assert.deepEqual(statuses.filter((s) => next(s, 'edit') !== 'draft'), [], 'every edit needs a new review');
});

test('the note about AI is shown unless someone turned it off', async () => {
  const origin = { tool: 'x', artifactId: 'x', aiAssisted: true };
  assert.deepEqual(
    [{}, { origin }, { origin: { ...origin, aiAssisted: false } }, { aiNotice: false }, { origin, aiNotice: false }, { origin: { ...origin, aiAssisted: false }, aiNotice: true }].map((change) => showsAiNotice(article(change))),
    [true, true, false, false, false, true],
  );
  assert.ok(codes({ origin, aiNotice: false }).includes('ai.notice_hidden'));
  assert.ok(!codes({ aiNotice: false }).includes('ai.notice_hidden'));
  assert.equal(newTranslation(article({ aiNotice: false }), 'ko').aiNotice, false);
  // Articles approved before the field existed must keep their hash.
  assert.ok(!('aiNotice' in parseDocument(markdown()).article));
  const doc = { article: article({ aiNotice: false }), body: 'x' };
  assert.equal(parseDocument(serializeDocument(doc)).article.aiNotice, false);
  assert.notEqual(await contentHash(doc), await contentHash({ ...doc, article: { ...doc.article, aiNotice: true } }));
});

test('a new translation starts without text', () => {
  const copy = newTranslation(article({ cover: { media: id, alt: 'English' }, tags: ['a'], topic: 'cloud' }), 'ko');
  assert.equal(copy.title + copy.description + copy.cover?.alt, '');
  assert.deepEqual([copy.locale, copy.tags, copy.topic], ['ko', ['a'], 'cloud']);
  assert.equal(slugify('  FrilSub 2.0: Résumé! '), 'frilsub-2-0-resume');
  assert.equal(slugify('한국어 제목'), '');
});

test('the JSON Schema files match the code', () => {
  for (const [path, text] of Object.entries(renderSchemas())) assert.equal(readFileSync(path, 'utf8'), text, path + ' is stale. Run npm run schema.');
});

test('the documented example is a valid import', () => {
  const example = /```markdown\n([\s\S]*?)\n```\n<!-- end example -->/.exec(readFileSync('docs/NEWS_CONTENT.md', 'utf8'))?.[1];
  assert.ok(example);
  const doc = parseDocument(example.replaceAll('~~~', '```'));
  assert.equal(doc.article.status, 'draft');
  const refs = inspectMarkdown(doc.body);
  assert.equal(refs.invalidMedia.length + refs.externalImages.length, 0);
});
