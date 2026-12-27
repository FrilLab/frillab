export type FeedEntry = {
  id: string;
  title: string;
  link: string;
  summary: string;
  publishedAt: string | null;
  updatedAt: string | null;
};

const NAMED_XML_ENTITIES = new Map<string, string>([
  ['lt', '<'],
  ['gt', '>'],
  ['amp', '&'],
  ['quot', '"'],
  ['apos', "'"],
]);

function decodeCodePoint(value: number, fallback: string): string {
  if (!Number.isInteger(value) || value < 0 || value > 0x10ffff) {
    return fallback;
  }
  return String.fromCodePoint(value);
}

export function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(
      /&(?:#x([0-9a-fA-F]+)|#(\d+)|(lt|gt|amp|quot|apos));/g,
      (match, hex?: string, dec?: string, named?: string) => {
        if (hex !== undefined) {
          return decodeCodePoint(Number.parseInt(hex, 16), match);
        }
        if (dec !== undefined) {
          return decodeCodePoint(Number.parseInt(dec, 10), match);
        }
        return named ? (NAMED_XML_ENTITIES.get(named) ?? match) : match;
      },
    );
}

function asciiLowerCode(code: number): number {
  return code >= 65 && code <= 90 ? code + 32 : code;
}

function startsWithAsciiIgnoreCase(
  input: string,
  lowerPrefix: string,
  offset: number,
): boolean {
  if (offset + lowerPrefix.length > input.length) return false;
  for (let i = 0; i < lowerPrefix.length; i += 1) {
    if (
      asciiLowerCode(input.charCodeAt(offset + i)) !==
      lowerPrefix.charCodeAt(i)
    ) {
      return false;
    }
  }
  return true;
}

function isAsciiAlpha(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isTagNameStart(input: string, index: number): boolean {
  if (index >= input.length) return false;
  const ch = input[index];
  if (ch === '/' || ch === '!' || ch === '?') return true;
  return isAsciiAlpha(input.charCodeAt(index));
}

function isTagBoundary(input: string, index: number): boolean {
  if (index >= input.length) return true;
  const ch = input[index];
  return (
    ch === '>' ||
    ch === '/' ||
    ch === ' ' ||
    ch === '\t' ||
    ch === '\n' ||
    ch === '\r' ||
    ch === '\f'
  );
}

function findTagClose(input: string, openIndex: number): number {
  let quote: '"' | "'" | null = null;
  for (let i = openIndex + 1; i < input.length; i += 1) {
    const ch = input[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return input.indexOf('>', openIndex + 1);
}

function findRawTextCloseEnd(
  input: string,
  fromIndex: number,
  tagName: 'script' | 'style',
): number {
  const needle = `</${tagName}`;
  let searchFrom = fromIndex;
  while (searchFrom < input.length) {
    const idx = input.indexOf('<', searchFrom);
    if (idx === -1) return input.length;
    if (startsWithAsciiIgnoreCase(input, needle, idx)) {
      const afterName = idx + needle.length;
      if (isTagBoundary(input, afterName)) {
        const closeGt = input.indexOf('>', afterName);
        return closeGt === -1 ? input.length : closeGt + 1;
      }
      searchFrom = afterName;
      continue;
    }
    searchFrom = idx + 1;
  }
  return input.length;
}

export function stripHtmlToPlainText(input: string): string {
  const out: string[] = [];
  let i = 0;

  while (i < input.length) {
    const lt = input.indexOf('<', i);
    if (lt === -1) {
      out.push(input.slice(i));
      break;
    }

    if (lt > i) {
      out.push(input.slice(i, lt));
    }

    if (input.startsWith('<!--', lt)) {
      const commentEnd = input.indexOf('-->', lt + 4);
      out.push(' ');
      i = commentEnd === -1 ? input.length : commentEnd + 3;
      continue;
    }

    if (!isTagNameStart(input, lt + 1)) {
      out.push('<');
      i = lt + 1;
      continue;
    }

    const rawTag =
      startsWithAsciiIgnoreCase(input, '<script', lt) &&
      isTagBoundary(input, lt + 7)
        ? 'script'
        : startsWithAsciiIgnoreCase(input, '<style', lt) &&
            isTagBoundary(input, lt + 6)
          ? 'style'
          : null;

    const gt = findTagClose(input, lt);
    if (gt === -1) {
      out.push(' ');
      break;
    }

    if (rawTag !== null) {
      out.push(' ');
      i = findRawTextCloseEnd(input, gt + 1, rawTag);
      continue;
    }

    out.push(' ');
    i = gt + 1;
  }

  return out.join('');
}

export function stripHtmlTags(input: string): string {
  return stripHtmlToPlainText(decodeXmlEntities(input))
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
