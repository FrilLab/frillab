/**
 * How long Cloudflare may keep a public response. Publishing clears it everywhere at once.
 * Should that fail, nothing old is shown for longer than this, or for an hour while D1 or R2 is down.
 */
export const EDGE = 'public, max-age=300, stale-if-error=3600';
/** On every page, list, feed and sitemap: any of them can name any article. */
export const NEWS_TAG = 'news';
export const mediaTag = (id: string) => 'media-' + id;
