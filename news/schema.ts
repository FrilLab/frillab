import { z } from 'zod';

/**
 * Single source of truth for the article contract. The public site, the admin
 * API, the editor and the published JSON Schema are all derived from here.
 */
export const SCHEMA_VERSION = 1;
export const newsLocales = ['en', 'ko', 'ja'] as const;
export const categories = ['news', 'engineering', 'video', 'release'] as const;
/** What an article is about. The category says what kind of article it is. */
export const topics = ['ai', 'security', 'devtools', 'cloud', 'open-source'] as const;
export const statuses = [
  'draft',
  'review',
  'approved',
  'published',
  'archived',
] as const;
/** First path segments below /news that a slug must not shadow. */
export const reservedSlugs = ['topic', 'category', 'tag', 'page', 'feed', 'rss', 'search', 'manifest', 'assets'];

export type NewsLocale = (typeof newsLocales)[number];
export type Category = (typeof categories)[number];
export type Topic = (typeof topics)[number];
export type Status = (typeof statuses)[number];

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Content-addressed media ID: 32 hex characters of the SHA-256 plus extension. */
export const mediaIdPattern =
  /^[0-9a-f]{32}\.(?:webp|avif|jpg|png|gif|svg|vtt|srt|pdf|mp4|webm|mp3)$/;

/** What readers may do with the text: anything, anything with credit, or nothing without asking. */
export const licenses = ['CC0-1.0', 'CC-BY-4.0', 'all-rights-reserved'] as const;
export type License = (typeof licenses)[number];

const slug = z.string().max(96).regex(slugPattern);
const mediaId = z.string().regex(mediaIdPattern);
const text = (max: number) => z.string().trim().min(1).max(max);
const timestamp = z.iso.datetime({ offset: false });
const day = z.iso.date();
const httpsUrl = z.url({ protocol: /^https$/ }).max(2048);

const source = z.strictObject({
  title: text(200),
  url: httpsUrl,
  publisher: text(120).optional(),
  accessedAt: day.optional(),
  supports: text(500)
    .optional()
    .describe('The claim this source is cited for. A reviewer confirms it; tools must not.'),
});

const video = z.strictObject({
  provider: z.literal('youtube'),
  id: z.string().regex(/^[\w-]{11}$/),
  title: text(200),
  captions: z
    .array(z.strictObject({ locale: z.enum(newsLocales), media: mediaId }))
    .max(6)
    .default([]),
  transcript: z.string().max(40_000).optional(),
});

const origin = z.strictObject({
  tool: text(80).describe('Producer, for example "frilremotion".'),
  artifactId: text(200).describe('Stable identifier of the generated artifact.'),
  aiAssisted: z.boolean().default(false),
  license: text(200).optional(),
  rights: text(500).optional(),
});

export const articleSchema = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: slug.describe('Permanent and unique. Never changes, unlike slug.'),
  slug: slug.refine((value) => !reservedSlugs.includes(value), 'Reserved slug'),
  title: text(160),
  description: text(320),
  category: z.enum(categories).describe('The kind of article.'),
  topic: z.enum(topics).optional().describe('The main subject. Required to publish.'),
  tags: z
    .array(z.string().max(40).regex(slugPattern))
    .max(8)
    .refine((tags) => new Set(tags).size === tags.length, 'Duplicate tag')
    .default([]),
  locale: z.enum(newsLocales),
  translationKey: slug.describe('Shared by every translation of one article.'),
  status: z.enum(statuses).default('draft'),
  author: text(80).default('FrilLab'),
  createdAt: timestamp,
  updatedAt: timestamp,
  publishedAt: timestamp.nullable().default(null),
  cover: z
    .strictObject({ media: mediaId, alt: text(300), caption: text(300).optional() })
    .nullable()
    .default(null),
  video: video.nullable().default(null),
  sources: z.array(source).max(40).default([]),
  aliases: z
    .array(slug)
    .max(20)
    .default([])
    .describe('Previously published slugs. The site redirects them.'),
  origin: origin.nullable().default(null),
  // No default here: it would change the content hash of articles that are already approved.
  aiNotice: z
    .boolean()
    .optional()
    .describe('Whether readers see the note about AI assistance. Without it, origin.aiAssisted decides; without both, the note is shown.'),
  license: z
    .enum(licenses)
    .optional()
    .describe('Terms for the text of the article. Chosen by a person; without it, readers see no terms.'),
});

/** Work in progress may miss text that publishing requires. */
export const draftSchema = articleSchema.extend({
  title: z.string().trim().max(160),
  description: z.string().trim().max(320),
  cover: z
    .strictObject({
      media: mediaId,
      alt: z.string().trim().max(300),
      caption: z.string().trim().max(300).optional(),
    })
    .nullable()
    .default(null),
});

export type Article = z.infer<typeof articleSchema>;
/** Shown unless a person or the origin says that no AI was involved. */
export const showsAiNotice = ({ aiNotice, origin }: Pick<Article, 'aiNotice' | 'origin'>) => aiNotice ?? origin?.aiAssisted ?? true;
/** Suggested for new articles: free of rights, or with credit when a person wrote it without AI. */
export const defaultLicense = (article: Pick<Article, 'aiNotice' | 'origin'>): License => (showsAiNotice(article) ? 'CC0-1.0' : 'CC-BY-4.0');
export type ArticleInput = z.input<typeof articleSchema>;

export const MAX_BODY_CHARS = 200_000;

/** Body of `POST /admin/api/articles/import`. */
export const importSchema = z.strictObject({
  markdown: z
    .string()
    .min(1)
    .max(MAX_BODY_CHARS + 60_000)
    .describe('A complete document: YAML frontmatter followed by Markdown.'),
});

/** What rendering needs to know about a file, such as its dimensions. */
export const mediaManifestSchema = z.strictObject({
  id: mediaId,
  contentType: z.string(),
  bytes: z.int().positive(),
  width: z.int().positive().optional(),
  height: z.int().positive().optional(),
  thumb: mediaId.optional(),
  name: z.string().max(120).optional(),
});
export type MediaManifest = z.infer<typeof mediaManifestSchema>;
