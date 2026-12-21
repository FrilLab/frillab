export type FeedEntry = {
  id: string;
  title: string;
  link: string;
  summary: string;
  publishedAt: string | null;
  updatedAt: string | null;
};

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    );
}

export function stripHtmlTags(input: string): string {
  return decodeXmlEntities(input)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tagName: string): string | null {
  const escaped = tagName.replace(':', '\\:');
  const match = block.match(
    new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i'),
  );
  return match?.[1] ? match[1].trim() : null;
}

function extractAtomLink(block: string): string | null {
  const hrefMatch =
    block.match(/<link[^>]*rel="alternate"[^>]*href="([^"]+)"/i) ??
    block.match(/<link[^>]*href="([^"]+)"/i);
  if (hrefMatch?.[1]) return decodeXmlEntities(hrefMatch[1].trim());
  const raw = extractTag(block, 'link');
  return raw ? decodeXmlEntities(raw) : null;
}

export function parseRssOrAtomFeed(xml: string): FeedEntry[] {
  const entries: FeedEntry[] = [];

  const rssItems = Array.from(xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi));
  for (const [, block] of rssItems) {
    const title = stripHtmlTags(extractTag(block, 'title') ?? '');
    const link = extractAtomLink(block) ?? '';
    const guid = stripHtmlTags(extractTag(block, 'guid') ?? '') || link || title;
    const rawContent =
      extractTag(block, 'content:encoded') ??
      extractTag(block, 'description') ??
      '';
    const summary = stripHtmlTags(rawContent);
    const pubDate = extractTag(block, 'pubDate') ?? extractTag(block, 'dc:date');
    if (title && link) {
      entries.push({
        id: guid,
        title,
        link,
        summary: summary || title,
        publishedAt: pubDate ? decodeXmlEntities(pubDate) : null,
        updatedAt: pubDate ? decodeXmlEntities(pubDate) : null,
      });
    }
  }

  if (entries.length > 0) return entries;

  const atomEntries = Array.from(
    xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi),
  );
  for (const [, block] of atomEntries) {
    const title = stripHtmlTags(extractTag(block, 'title') ?? '');
    const link = extractAtomLink(block) ?? '';
    const id = stripHtmlTags(extractTag(block, 'id') ?? '') || link || title;
    const rawContent =
      extractTag(block, 'content') ?? extractTag(block, 'summary') ?? '';
    const summary = stripHtmlTags(rawContent);
    const published = extractTag(block, 'published');
    const updated = extractTag(block, 'updated') ?? published;
    if (title && link) {
      entries.push({
        id,
        title,
        link,
        summary: summary || title,
        publishedAt: published ? decodeXmlEntities(published) : null,
        updatedAt: updated ? decodeXmlEntities(updated) : null,
      });
    }
  }

  return entries;
}
