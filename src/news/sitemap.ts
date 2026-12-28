export type SitemapEntry = { url: string; lastmod?: string; alternates?: { locale: string; href: string }[] };

/** The format allows 50,000 addresses per file. Small files stay cheap to make for each request. */
export const SITEMAP_SIZE = 1_000;
const XML = '<?xml version="1.0" encoding="UTF-8"?>\n';
const xmlns = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

export const sitemap = (entries: SitemapEntry[], site: string) =>
  `${XML}<urlset ${xmlns} xmlns:xhtml="http://www.w3.org/1999/xhtml">` +
  entries
    .map(
      ({ url, lastmod, alternates = [] }) =>
        `<url><loc>${site + url}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}` +
        (alternates.length > 1 ? alternates.map((a) => `<xhtml:link rel="alternate" hreflang="${a.locale}" href="${site + a.href}"/>`).join('') : '') +
        '</url>',
    )
    .join('') +
  '</urlset>\n';

/** Past one file, `sitemap.xml` lists numbered ones. */
export const sitemapIndex = (parts: number, site: string) =>
  `${XML}<sitemapindex ${xmlns}>${Array.from({ length: parts }, (_, i) => `<sitemap><loc>${site}/sitemap-${i + 1}.xml</loc></sitemap>`).join('')}</sitemapindex>\n`;
