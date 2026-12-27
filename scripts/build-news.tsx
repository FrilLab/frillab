import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { contentHash, type Document, parseDocument } from '../news/document';
import { highlight } from '../news/highlight';
import { renderMarkdown } from '../news/markdown';
import { categories, type MediaManifest, mediaManifestSchema, newsLocales, type NewsLocale, topics } from '../news/schema';
import { validateDocument } from '../news/validate';
import type { Media, Row } from '../src/news/article';
import { formatDate, newsCopy, newsHome } from '../src/news/copy';
import { type Alternate, ArticlePage, ListPage } from '../src/news/pages';
import { buildSitemap, type SitemapEntry } from './sitemap';
import { escapeAttribute as attr, fillTemplate } from './template';

const SITE = 'https://frillab.com';
/** The empty HTML shell of every News page, relative to the project and to the build output. */
export const NEWS_TEMPLATE = 'src/news/page.html';
const PAGE_SIZE = 10;
const FEED_LIMIT = 30;
const DEFAULT_IMAGE = SITE + '/brand/frillab-social.png';
const ogLocale: Record<NewsLocale, string> = { en: 'en_US', ko: 'ko_KR', ja: 'ja_JP' };

const listFiles = async (dir: string, ext: string) =>
  (await readdir(dir).catch(() => [] as string[])).filter((name) => name.endsWith(ext)).sort();

/** Loads and checks every document. Drafts are parsed, counted and then dropped. */
export async function loadContent(content: string, now: Date) {
  const media = new Map<string, MediaManifest>();
  for (const name of await listFiles(join(content, 'media'), '.json')) {
    const manifest = mediaManifestSchema.parse(JSON.parse(await readFile(join(content, 'media', name), 'utf8')));
    media.set(manifest.id, manifest);
  }
  const published: Document[] = [];
  const problems: string[] = [];
  let drafts = 0;
  for (const locale of newsLocales)
    for (const name of await listFiles(join(content, 'news', locale), '.md')) {
      const path = join('news', locale, name);
      const raw = await readFile(join(content, path), 'utf8');
      try {
        const doc = parseDocument(raw, 'draft');
        const { article } = doc;
        if (article.locale !== locale || article.slug + '.md' !== name)
          problems.push(`${path}: path does not match locale and slug`);
        if (article.status === 'published') published.push(doc);
        else drafts++;
      } catch (error) {
        problems.push(`${path}: ${(error as Error).message}`);
      }
    }
  for (const doc of published) {
    const others = published.filter((other) => other !== doc).map((other) => other.article);
    const where = `news/${doc.article.locale}/${doc.article.slug}.md`;
    if (!doc.article.publishedAt) problems.push(`${where}: publishedAt is missing`);
    for (const issue of validateDocument(doc, { now, others, media: (id) => media.get(id) }))
      if (issue.level === 'error') problems.push(`${where}: ${[issue.code, issue.path, issue.detail].filter(Boolean).join(' ')}`);
  }
  if (problems.length) throw new Error('Invalid news content:\n' + problems.join('\n'));
  published.sort((a, b) => b.article.publishedAt!.localeCompare(a.article.publishedAt!) || a.article.id.localeCompare(b.article.id));
  return { published, drafts, media };
}

const escapeXml = (value: string) =>
  value.replace(/\p{Cc}/gu, ' ').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
/** RSS 2.0 for any selection of articles. The GUID is the permanent article ID, so edits and new addresses never repeat an item. */
function feed(locale: NewsLocale, channel: { path: string; title: string; description: string }, items: { doc: Document; url: string }[]) {
  const t = newsCopy[locale];
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>' +
    `<title>${escapeXml(channel.title)}</title><link>${SITE + channel.path}</link><description>${escapeXml(channel.description)}</description><language>${locale}</language>` +
    `<atom:link href="${SITE + channel.path}/feed.xml" rel="self" type="application/rss+xml"/>` +
    items
      .map(
        ({ doc: { article }, url }) =>
          `<item><title>${escapeXml(article.title)}</title><link>${SITE + url}</link><guid isPermaLink="false">${article.id}</guid>` +
          `<pubDate>${new Date(article.publishedAt!).toUTCString()}</pubDate>${[article.topic && t.topics[article.topic], t.categories[article.category]].filter((name) => name !== undefined).map((name) => `<category>${escapeXml(name)}</category>`).join('')}` +
          `<description>${escapeXml(article.description)}</description></item>`,
      )
      .join('') +
    '</channel></rss>\n'
  );
}

/** `<` is escaped so article text can never close the script element. */
const jsonLd = (value: unknown) =>
  '<script type="application/ld+json">' + JSON.stringify(value).replaceAll('<', '\\u003c') + '</script>';

export type NewsOptions = { content: string; mediaBase: string; feedLimit?: number; now?: Date };

/** Reads the build settings of News. A wrong value stops the build instead of being ignored. */
export function newsOptions(env: Record<string, string | undefined>, content = 'content'): NewsOptions {
  const feedLimit = Number(env.NEWS_FEED_LIMIT || FEED_LIMIT);
  if (!Number.isInteger(feedLimit) || feedLimit < 1) throw new Error('NEWS_FEED_LIMIT must be a positive whole number');
  return { content: env.NEWS_CONTENT_DIR ?? content, mediaBase: env.MEDIA_PUBLIC_BASE_URL || '/media', feedLimit };
}

/** Renders every News file in memory. The build writes them; the dev server answers from them. */
export async function renderNews({ template, content, mediaBase, feedLimit = FEED_LIMIT, now = new Date() }: NewsOptions & { template: string }) {
  const { published, drafts, media: manifests } = await loadContent(content, now);
  const base = mediaBase.replace(/\/$/, '');
  const media: Media = { url: (id) => `${base}/${id}`, info: (id) => manifests.get(id) };
  const absolute = (path: string) => new URL(path, SITE).href;
  const urlOf = ({ article }: Document) => `${newsHome(article.locale)}/${article.slug}`;
  const thumbOf = ({ article }: Document) =>
    article.cover ? media.url(manifests.get(article.cover.media)?.thumb ?? article.cover.media) : null;
  const rowOf = (doc: Document): Row => ({
    url: urlOf(doc), title: doc.article.title, description: doc.article.description,
    category: doc.article.category, topic: doc.article.topic, date: doc.article.publishedAt!, tags: doc.article.tags, thumb: thumbOf(doc),
  });

  const files = new Map<string, string>();
  const write = (path: string, body: string) => files.set(path, body);
  const sitemap: SitemapEntry[] = [];

  const page = (
    url: string,
    locale: NewsLocale,
    element: ReactElement,
    meta: { title: string; description: string; alternates: Alternate[]; type?: string; image?: string; imageAlt?: string; head?: string[]; robots?: string },
  ) => {
    const canonical = SITE + url;
    const fallback = meta.alternates.find((a) => a.locale === 'en') ?? meta.alternates[0];
    write(
      url.slice(1) + '.html',
      fillTemplate(template, {
        lang: locale,
        title: meta.title,
        description: meta.description,
        body: renderToStaticMarkup(element),
        head: [
          `<link rel="canonical" href="${canonical}" />`,
          ...(meta.alternates.length > 1
            ? [
                ...meta.alternates.map((a) => `<link rel="alternate" hreflang="${a.locale}" href="${SITE + a.href}" />`),
                `<link rel="alternate" hreflang="x-default" href="${SITE + fallback.href}" />`,
              ]
            : []),
          `<link rel="alternate" type="application/rss+xml" title="FrilLab ${attr(newsCopy[locale].title)}" href="${newsHome(locale)}/feed.xml" />`,
          ...(meta.robots ? [`<meta name="robots" content="${meta.robots}" />`] : []),
          `<meta property="og:type" content="${meta.type ?? 'website'}" />`,
          `<meta property="og:title" content="${attr(meta.title)}" />`,
          `<meta property="og:description" content="${attr(meta.description)}" />`,
          `<meta property="og:url" content="${canonical}" />`,
          `<meta property="og:locale" content="${ogLocale[locale]}" />`,
          `<meta property="og:image" content="${attr(meta.image ?? DEFAULT_IMAGE)}" />`,
          `<meta property="og:image:alt" content="${attr(meta.imageAlt ?? 'FrilLab')}" />`,
          '<meta name="twitter:card" content="summary_large_image" />',
          ...(meta.head ?? []),
        ],
      }),
    );
  };

  // The feed's address before the CMS. Readers follow it once and remember the new one.
  const redirects = newsLocales.map((locale) => `${newsHome(locale)}/rss.xml ${newsHome(locale)}/feed.xml 301`);
  for (const locale of newsLocales) {
    const t = newsCopy[locale];
    const root = newsHome(locale);
    const docs = published.filter((doc) => doc.article.locale === locale);
    const own = docs.map(rowOf);
    // Every language lists every article: its translation, or else the original, labelled and linked as it is.
    const rows = published
      .filter(({ article }) => article.locale === [locale, ...newsLocales].find((l) => published.some((d) => d.article.translationKey === article.translationKey && d.article.locale === l)))
      .map((doc): Row => (doc.article.locale === locale ? rowOf(doc) : { ...rowOf(doc), language: doc.article.locale }));
    const present = categories.filter((c) => rows.some((row) => row.category === c));
    const covered = topics.filter((c) => rows.some((row) => row.topic === c));

    const listing = (path: string, selected: Row[], filter: Parameters<typeof ListPage>[0]['filter'], title: string, alternates: Alternate[]) => {
      const pages = Math.max(1, Math.ceil(selected.length / PAGE_SIZE));
      // Lists with nothing in their own language, and thin tag pages, should not compete in search.
      const indexed = !filter.tag && selected.some((row) => !row.language);
      for (let n = 1; n <= pages; n++)
        page(
          n === 1 ? path : `${path}/page/${n}`,
          locale,
          <ListPage
            locale={locale}
            alternates={alternates}
            rows={selected.slice((n - 1) * PAGE_SIZE, n * PAGE_SIZE)}
            topics={covered}
            categories={present}
            filter={filter}
            page={n}
            pages={pages}
            base={path}
          />,
          {
            title: `${title}${n > 1 ? ` (${n})` : ''} — FrilLab`,
            description: t.description,
            alternates: n === 1 ? alternates : [],
            robots: indexed ? undefined : 'noindex, follow',
          },
        );
      if (indexed) sitemap.push({ url: path, alternates });
    };
    const withPosts = newsLocales.filter((l) => l === locale || published.some((d) => d.article.locale === l));
    listing(root, rows, {}, t.title, withPosts.map((l) => ({ locale: l, href: newsHome(l) })));
    const within = (path: string, matches: (item: Pick<Row, 'topic' | 'category'>) => boolean, filter: { topic?: Row['topic']; category?: Row['category'] }, title: string) =>
      listing(root + path, rows.filter(matches), filter, title, newsLocales
        .filter((l) => published.some(({ article }) => article.locale === l && matches(article)))
        .map((l) => ({ locale: l, href: newsHome(l) + path })));
    for (const topic of covered) within('/topic/' + topic, (item) => item.topic === topic, { topic }, t.topics[topic]);
    for (const category of present) within('/category/' + category, (item) => item.category === category, { category }, t.categories[category]);
    for (const tag of [...new Set(own.flatMap((r) => r.tags))].sort())
      listing(`${root}/tag/${tag}`, own.filter((r) => r.tags.includes(tag)), { tag }, '#' + tag, []);

    docs.forEach((doc, i) => {
      const { article, body } = doc;
      const { html, headings } = renderMarkdown(body, { mediaUrl: media.url, media: media.info, highlight, labels: t });
      const alternates = newsLocales
        .map((l) => published.find((d) => d.article.locale === l && d.article.translationKey === article.translationKey))
        .filter((d) => d !== undefined)
        .map((d) => ({ locale: d.article.locale, href: urlOf(d) }));
      const related = own
        .map((row, at) => ({ row, at, score: row.tags.filter((tag) => article.tags.includes(tag)).length * 2 + Number(row.topic === article.topic) * 2 + Number(row.category === article.category) }))
        .filter((r) => r.at !== i && r.score > 0)
        .sort((a, b) => b.score - a.score || a.at - b.at)
        .slice(0, 3)
        .map((r) => r.row);
      const url = own[i].url;
      const image = article.cover ? absolute(media.url(article.cover.media)) : DEFAULT_IMAGE;
      const publisher = { '@type': 'Organization', name: 'FrilLab', url: SITE };
      page(url, locale, <ArticlePage article={article} html={html} headings={headings} media={media} alternates={alternates} related={related} newer={own[i - 1]} older={own[i + 1]} />, {
        title: `${article.title} — FrilLab`,
        description: article.description,
        alternates,
        type: 'article',
        image,
        imageAlt: article.cover?.alt,
        head: [
          `<meta property="article:published_time" content="${article.publishedAt}" />`,
          `<meta property="article:modified_time" content="${article.updatedAt}" />`,
          jsonLd({
            '@context': 'https://schema.org',
            '@type': article.category === 'news' ? 'NewsArticle' : 'Article',
            headline: article.title,
            description: article.description,
            inLanguage: locale,
            ...(article.topic ? { articleSection: t.topics[article.topic] } : {}),
            image: [image],
            datePublished: article.publishedAt,
            dateModified: article.updatedAt,
            mainEntityOfPage: SITE + url,
            author: { '@type': 'Organization', name: article.author },
            publisher,
            ...(article.tags.length ? { keywords: article.tags.join(', ') } : {}),
            ...(article.sources.length ? { citation: article.sources.map((s) => s.url) } : {}),
            ...(article.video && article.cover
              ? {
                  video: {
                    '@type': 'VideoObject', name: article.video.title, description: article.description,
                    thumbnailUrl: image, uploadDate: article.publishedAt,
                    embedUrl: 'https://www.youtube-nocookie.com/embed/' + article.video.id,
                  },
                }
              : {}),
          }),
        ],
      });
      sitemap.push({ url, lastmod: article.updatedAt, alternates });
      for (const alias of article.aliases) redirects.push(`${root}/${alias} ${url} 301`);
    });

    write(
      root.slice(1) + '/search.json',
      JSON.stringify(rows.map((row) => ({ ...row, category: t.categories[row.category], topic: row.topic && t.topics[row.topic], day: formatDate(row.date, locale), languageName: row.language && newsCopy[row.language].language }))),
    );
    write(root.slice(1) + '/feed.xml', feed(locale, { path: root, title: `FrilLab ${t.title}`, description: t.description }, docs.slice(0, feedLimit).map((doc) => ({ doc, url: urlOf(doc) }))));
  }

  // Lets the admin confirm which exact version readers are being served.
  write(
    'news/manifest.json',
    JSON.stringify({
      articles: await Promise.all(published.map(async (doc) => ({ id: doc.article.id, contentHash: await contentHash(doc) }))),
    }),
  );
  return { files, redirects, sitemap, articles: published.length, drafts };
}

export async function buildNews({ out, ...options }: NewsOptions & { out: string }) {
  const template = await readFile(join(out, NEWS_TEMPLATE), 'utf8');
  const { files, redirects, sitemap, articles, drafts } = await renderNews({ template, ...options });
  // Only the shell lives here; it is not a page.
  await rm(join(out, 'src'), { recursive: true });
  await Promise.all(
    [...files].map(async ([path, body]) => {
      await mkdir(dirname(join(out, path)), { recursive: true });
      await writeFile(join(out, path), body);
    }),
  );
  const rules = join(out, '_redirects');
  await writeFile(rules, (await readFile(rules, 'utf8')).trimEnd() + '\n' + redirects.join('\n') + '\n');
  const base = await readFile(join(out, 'sitemap.xml'), 'utf8');
  for (const [name, xml] of buildSitemap(base, sitemap, SITE)) await writeFile(join(out, name), xml);
  return { articles, drafts };
}
