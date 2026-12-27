export type SitemapEntry = { url: string; lastmod?: string; alternates?: { locale: string; href: string }[] };

/** The format allows 50,000 addresses per file. Staying well below keeps files small to fetch. */
export const SITEMAP_LIMIT = 10_000;
const XML = '<?xml version="1.0" encoding="UTF-8"?>\n';
const xmlns = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
const lastmod = (value?: string) => (value ? `<lastmod>${value}</lastmod>` : '');

/** Adds entries to the checked-in sitemap. Past the limit, `sitemap.xml` becomes an index of numbered files. */
export function buildSitemap(base: string, entries: SitemapEntry[], site: string, limit = SITEMAP_LIMIT): Map<string, string> {
  const fixed = [...base.matchAll(/<url>.*?<\/url>/gs)].map((match) => ({ xml: match[0], lastmod: undefined as string | undefined }));
  const added = entries.map(({ url, lastmod: at, alternates = [] }) => ({
    lastmod: at,
    xml:
      `<url><loc>${site + url}</loc>${lastmod(at)}` +
      (alternates.length > 1 ? alternates.map((a) => `<xhtml:link rel="alternate" hreflang="${a.locale}" href="${site + a.href}"/>`).join('') : '') +
      '</url>',
  }));
  const all = [...fixed, ...added];
  const file = (part: typeof all) => `${XML}<urlset ${xmlns} xmlns:xhtml="http://www.w3.org/1999/xhtml">${part.map((entry) => entry.xml).join('')}</urlset>\n`;
  if (all.length <= limit) return new Map([['sitemap.xml', file(all)]]);
  const files = new Map<string, string>();
  let index = '';
  for (let i = 0; i * limit < all.length; i++) {
    const part = all.slice(i * limit, (i + 1) * limit);
    const name = `sitemap-${i + 1}.xml`;
    files.set(name, file(part));
    index += `<sitemap><loc>${site}/${name}</loc>${lastmod(part.map((entry) => entry.lastmod ?? '').sort().at(-1))}</sitemap>`;
  }
  return files.set('sitemap.xml', `${XML}<sitemapindex ${xmlns}>${index}</sitemapindex>\n`);
}
