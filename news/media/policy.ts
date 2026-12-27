export const purposes = ['cover', 'article', 'thumbnail', 'attachment', 'caption', 'clip'] as const;
export type Purpose = (typeof purposes)[number];

const KB = 1024;
const MB = 1024 * KB;

/**
 * Longest edge in CSS pixels × 2. The article column is 44rem (704px) and the
 * cover spans at most 72rem (1152px); list thumbnails render at up to 16rem.
 */
export const imagePolicy = {
  cover: { maxEdge: 1920, maxBytes: 1 * MB, quality: 0.82 },
  article: { maxEdge: 1600, maxBytes: 1 * MB, quality: 0.82 },
  thumbnail: { maxEdge: 640, maxBytes: 200 * KB, quality: 0.78 },
} as const;
export type ImagePurpose = keyof typeof imagePolicy;
export const isImagePurpose = (value: Purpose): value is ImagePurpose => value in imagePolicy;

/** Animation is never re-encoded, so it gets a larger byte budget instead. */
export const ANIMATED_MAX_BYTES = 5 * MB;
/** Lossless graphics from browsers without a WebP encoder. */
export const LOSSLESS_MAX_BYTES = 2 * MB;
export const SVG_MAX_BYTES = 256 * KB;
export const CAPTION_MAX_BYTES = 1 * MB;
export const PDF_MAX_BYTES = 15 * MB;
export const CLIP_MAX_BYTES = 20 * MB;
/** Largest request body the server reads. */
export const UPLOAD_MAX_BYTES = CLIP_MAX_BYTES;

/** Refuse to decode anything larger, whatever its compressed size. */
export const MAX_SOURCE_PIXELS = 60_000_000;
export const MAX_SOURCE_EDGE = 16_384;
export const MAX_SOURCE_BYTES = 60 * MB;

/** Unused files wait this long in the trash before they can be deleted. */
export const TRASH_GRACE_MS = 7 * 24 * 3600_000;
