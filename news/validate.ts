import type { Document, Issue } from './document';
import { inspectMarkdown, type References } from './markdown';
import { articleSchema, type Article, type MediaManifest } from './schema';

/** What validation needs to know about every other article. */
export type Neighbour = Pick<
  Article,
  'id' | 'slug' | 'locale' | 'translationKey' | 'category' | 'topic' | 'title' | 'aliases'
>;
export type ValidationContext = {
  now: Date;
  others: Neighbour[];
  media: (id: string) => Pick<MediaManifest, 'id' | 'contentType'> | undefined;
};

export function referencedMedia(article: Article, refs: Pick<References, 'media'>): string[] {
  return [
    ...new Set([
      ...(article.cover ? [article.cover.media] : []),
      ...(article.video?.captions.map((c) => c.media) ?? []),
      ...refs.media,
    ]),
  ];
}

/** Titles that differ only in case, width or punctuation count as the same. */
export const normalizeTitle = (title: string) =>
  title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Publishing rules on top of the schema. This proves that sources are listed and
 * well formed. It cannot prove that a source supports a claim; only a reviewer can.
 */
export function validateDocument(doc: Document, context: ValidationContext): Issue[] {
  const { article, body } = doc;
  const refs = inspectMarkdown(body);
  const issues: Issue[] = [];
  const add = (level: Issue['level'], code: string, path?: string, detail?: string) =>
    issues.push({ level, code, path, detail });

  const strict = articleSchema.safeParse(article);
  if (!strict.success)
    for (const issue of strict.error.issues)
      add('error', 'schema.' + issue.code, issue.path.join('.'), issue.message);

  if (!refs.text && !refs.media.length && !article.video) add('error', 'body.empty', 'body');
  if (refs.hasTitleHeading) add('warning', 'body.title_heading', 'body');
  if (refs.rawHtml) add('warning', 'body.raw_html', 'body');
  if (refs.blockedLinks) add('error', 'body.unsafe_link', 'body');
  if (refs.imagesWithoutAlt) add('error', 'image.alt_missing', 'body');
  for (const id of refs.filesAsImages) add('warning', 'image.not_image', 'body', id);
  for (const url of refs.externalImages) add('error', 'image.external', 'body', url);
  for (const url of refs.invalidMedia) add('error', 'media.invalid', 'body', url);

  for (const id of referencedMedia(article, refs)) {
    const info = context.media(id);
    if (!info) add('error', 'media.missing', undefined, id);
    else if (id === article.cover?.media && !/^image\/(?!svg)/.test(info.contentType))
      add('error', 'cover.not_image', 'cover.media', id);
  }
  article.video?.captions.forEach((caption, i) => {
    if (!/\.(vtt|srt)$/.test(caption.media))
      add('error', 'video.caption_type', `video.captions.${i}.media`, caption.media);
  });
  if (!article.topic) add('error', 'topic.missing', 'topic');
  if (article.category === 'video' && !article.video) add('error', 'video.missing', 'video');
  if (article.category === 'news' && !article.sources.length)
    add('error', 'sources.missing', 'sources');
  const urls = article.sources.map((s) => s.url);
  if (new Set(urls).size !== urls.length) add('warning', 'sources.duplicate', 'sources');
  if (article.origin && !article.origin.license) add('warning', 'origin.license_missing', 'origin');

  if (article.origin?.aiAssisted && article.aiNotice === false) add('warning', 'ai.notice_hidden', 'aiNotice');

  if (article.updatedAt < article.createdAt) add('error', 'date.order', 'updatedAt');
  if (article.publishedAt && Date.parse(article.publishedAt) > context.now.getTime())
    add('error', 'date.scheduled', 'publishedAt');

  const sample = article.title + refs.text;
  if (
    (article.locale === 'ko' && !/\p{Script=Hangul}/u.test(sample)) ||
    (article.locale === 'ja' && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(sample))
  )
    add('warning', 'locale.mismatch', 'locale');

  for (const other of context.others) {
    if (other.id === article.id) {
      if (other.locale !== article.locale) add('error', 'id.conflict', 'id', other.locale);
      continue;
    }
    if (other.locale === article.locale) {
      const taken = [other.slug, ...other.aliases];
      if (taken.includes(article.slug)) add('error', 'slug.conflict', 'slug', other.id);
      if (other.translationKey === article.translationKey)
        add('error', 'translation.duplicate', 'translationKey', other.id);
      if (normalizeTitle(article.title) && normalizeTitle(other.title) === normalizeTitle(article.title))
        add('warning', 'content.duplicate', 'title', other.id);
    } else if (other.translationKey === article.translationKey) {
      if (other.category !== article.category) add('warning', 'translation.category', 'category', other.id);
      if (other.topic !== article.topic) add('warning', 'translation.topic', 'topic', other.id);
    }
  }
  return issues;
}

export const hasErrors = (issues: Issue[]) => issues.some((i) => i.level === 'error');
