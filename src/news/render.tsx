import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Heading } from '../../news/markdown';
import type { Article, NewsLocale } from '../../news/schema';
import { escapeAttribute as attr, fillTemplate } from '../lib/template';
import type { Media, Row } from './article';
import { newsCopy, newsHome } from './copy';
import { licenseUrl } from './license';
import { type Alternate, ArticlePage, ListPage } from './pages';

/** Addresses in search results, feeds and shared links are always the real ones, also on a test server. */
export const SITE = 'https://frillab.com';
const DEFAULT_IMAGE = SITE + '/brand/frillab-social.png';
const ogLocale: Record<NewsLocale, string> = { en: 'en_US', ko: 'ko_KR', ja: 'ja_JP' };

/** `<` is escaped so article text can never close the script element. */
const jsonLd = (value: unknown) =>
  '<script type="application/ld+json">' + JSON.stringify(value).replaceAll('<', '\\u003c') + '</script>';

type Meta = { url: string; locale: NewsLocale; title: string; description: string; alternates: Alternate[]; type?: string; image?: string; imageAlt?: string; head?: string[]; robots?: string };

function page(template: string, element: ReactElement, meta: Meta) {
  const canonical = SITE + meta.url;
  const fallback = meta.alternates.find((a) => a.locale === 'en') ?? meta.alternates[0];
  return fillTemplate(template, {
    lang: meta.locale,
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
      `<link rel="alternate" type="application/rss+xml" title="FrilLab ${attr(newsCopy[meta.locale].title)}" href="${newsHome(meta.locale)}/feed.xml" />`,
      ...(meta.robots ? [`<meta name="robots" content="${meta.robots}" />`] : []),
      `<meta property="og:type" content="${meta.type ?? 'website'}" />`,
      `<meta property="og:title" content="${attr(meta.title)}" />`,
      `<meta property="og:description" content="${attr(meta.description)}" />`,
      `<meta property="og:url" content="${canonical}" />`,
      `<meta property="og:locale" content="${ogLocale[meta.locale]}" />`,
      `<meta property="og:image" content="${attr(meta.image ?? DEFAULT_IMAGE)}" />`,
      `<meta property="og:image:alt" content="${attr(meta.imageAlt ?? 'FrilLab')}" />`,
      '<meta name="twitter:card" content="summary_large_image" />',
      ...(meta.head ?? []),
    ],
  });
}

export function renderList(template: string, list: Parameters<typeof ListPage>[0] & { indexed: boolean }) {
  const { indexed, ...props } = list;
  const { locale, filter, page: n, base } = props;
  const t = newsCopy[locale];
  const title = filter.tag ? '#' + filter.tag : filter.topic ? t.topics[filter.topic] : filter.category ? t.categories[filter.category] : t.title;
  return page(template, <ListPage {...props} />, {
    url: n === 1 ? base : `${base}/page/${n}`,
    locale,
    title: `${title}${n > 1 ? ` (${n})` : ''} — FrilLab`,
    description: t.description,
    alternates: n === 1 ? props.alternates : [],
    robots: indexed ? undefined : 'noindex, follow',
  });
}

export function renderArticle(
  template: string,
  props: { article: Article; html: string; headings: Heading[]; media: Media; alternates: Alternate[]; related: Row[]; newer?: Row; older?: Row },
) {
  const { article, media, alternates } = props;
  const url = `${newsHome(article.locale)}/${article.slug}`;
  const image = article.cover ? new URL(media.url(article.cover.media), SITE).href : DEFAULT_IMAGE;
  const publisher = { '@type': 'Organization', name: 'FrilLab', url: SITE };
  return page(template, <ArticlePage {...props} />, {
    url,
    locale: article.locale,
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
        inLanguage: article.locale,
        ...(article.topic ? { articleSection: newsCopy[article.locale].topics[article.topic] } : {}),
        image: [image],
        datePublished: article.publishedAt,
        dateModified: article.updatedAt,
        mainEntityOfPage: SITE + url,
        author: { '@type': 'Organization', name: article.author },
        publisher,
        ...(article.license && licenseUrl[article.license] ? { license: licenseUrl[article.license] } : {}),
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
}

const escapeXml = (value: string) =>
  value.replace(/\p{Cc}/gu, ' ').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** RSS 2.0. The GUID is the permanent article ID, so edits and new addresses never repeat an item. */
export function renderFeed(locale: NewsLocale, items: (Row & { id: string })[]) {
  const t = newsCopy[locale];
  const home = SITE + newsHome(locale);
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>' +
    `<title>${escapeXml(`FrilLab ${t.title}`)}</title><link>${home}</link><description>${escapeXml(t.description)}</description><language>${locale}</language>` +
    `<atom:link href="${home}/feed.xml" rel="self" type="application/rss+xml"/>` +
    items
      .map(
        (item) =>
          `<item><title>${escapeXml(item.title)}</title><link>${SITE + item.url}</link><guid isPermaLink="false">${item.id}</guid>` +
          `<pubDate>${new Date(item.date).toUTCString()}</pubDate>${[item.topic && t.topics[item.topic], t.categories[item.category]].filter((name) => name !== undefined).map((name) => `<category>${escapeXml(name)}</category>`).join('')}` +
          `<description>${escapeXml(item.description)}</description></item>`,
      )
      .join('') +
    '</channel></rss>\n'
  );
}
