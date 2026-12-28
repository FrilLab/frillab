import { type Article, defaultLicense, type NewsLocale, SCHEMA_VERSION } from './schema';

/** Latin slug from a title, or an empty string when nothing usable remains. */
export const slugify = (title: string) =>
  title
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');

export function newArticle(locale: NewsLocale, now = new Date()): Article {
  const at = now.toISOString();
  const id = at.slice(0, 10).replaceAll('-', '') + '-' + crypto.randomUUID().slice(0, 6);
  return {
    schemaVersion: SCHEMA_VERSION, id, slug: id, title: '', description: '', category: 'news', tags: [],
    locale, translationKey: id, status: 'draft', author: 'FrilLab', createdAt: at, updatedAt: at,
    publishedAt: null, cover: null, video: null, sources: [], aliases: [], origin: null,
    license: defaultLicense({ origin: null }),
  };
}

/** Text is left empty: copying the original would pass it off as a translation. */
export function newTranslation(source: Article, locale: NewsLocale, now = new Date()): Article {
  const blank = newArticle(locale, now);
  return {
    ...blank,
    slug: source.slug,
    category: source.category,
    topic: source.topic,
    tags: source.tags,
    translationKey: source.translationKey,
    cover: source.cover && { media: source.cover.media, alt: '' },
    video: source.video && { ...source.video, title: '', transcript: undefined },
    sources: source.sources.map(({ supports: _supports, ...rest }) => rest),
    origin: source.origin,
    license: source.license,
    ...(source.aiNotice === undefined ? {} : { aiNotice: source.aiNotice }),
  };
}
