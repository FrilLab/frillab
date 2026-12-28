import MarkdownIt from 'markdown-it';
import { mediaIdPattern, type MediaManifest } from './schema';

export type Heading = { id: string; text: string; level: number };
export type RenderOptions = {
  mediaUrl: (id: string) => string;
  media?: (id: string) => MediaManifest | undefined;
  highlight?: (code: string, language: string) => string | null;
  labels?: { playVideo: string };
};

/** Every address YouTube itself hands out: watch pages with any parameters, short links, Shorts, live and embeds. */
export function youtubeId(value: string): string | null {
  const text = value.trim();
  if (/[\s"'<>\\]/.test(text) || !URL.canParse(text)) return null;
  const url = new URL(text);
  if (url.protocol !== 'https:' || url.port || url.username) return null;
  const id =
    url.hostname === 'youtu.be'
      ? url.pathname.slice(1)
      : /^(?:www\.|m\.)?youtube\.com$/.test(url.hostname)
        ? url.pathname === '/watch' ? url.searchParams.get('v') : /^\/(?:shorts|live|embed)\/([^/]+)\/?$/.exec(url.pathname)?.[1]
        : null;
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

type Token = ReturnType<InstanceType<typeof MarkdownIt>['parse']>[number];
type StateBlock = InstanceType<InstanceType<typeof MarkdownIt>['block']['State']>;

export const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

/** Schemes that can never execute. `media:` is resolved, not linked. */
const safeLink = /^(?:https?:|mailto:|media:|\/(?!\/)|#)/i;

/**
 * `:::details Title` … `:::` is a part that readers open themselves. Inside is ordinary Markdown,
 * also another such part. Without a title or an end it stays visible as text, so that nobody misses it.
 */
function detailsRule(state: StateBlock, start: number, end: number, silent: boolean): boolean {
  const line = (n: number) => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n]);
  const title = /^:::[ \t]*details[ \t]+(\S.*)$/.exec(line(start))?.[1].trim();
  if (!title || state.sCount[start] - state.blkIndent >= 4) return false;
  let close = start;
  let fence = '';
  for (let depth = 1; depth > 0; ) {
    if (++close >= end || (state.sCount[close] < state.blkIndent && line(close))) return false;
    // Four spaces make a line code, or part of a list item, which is parsed on its own.
    if (state.sCount[close] - state.blkIndent >= 4) continue;
    const text = line(close);
    const mark = /^(`{3,}|~{3,})(.*)$/.exec(text);
    // Colons in a code example are code.
    if (fence) {
      if (mark && mark[1].startsWith(fence) && !mark[2].trim()) fence = '';
    } else if (mark) fence = mark[1];
    else if (/^:::[ \t]*details[ \t]+\S/.test(text)) depth++;
    else if (/^:::[ \t]*$/.test(text)) depth--;
  }
  if (silent) return true;
  const { parentType, lineMax } = state;
  // A list or quote inside must not reach past the end.
  state.lineMax = close;
  const open = state.push('details_open', 'details', 1);
  open.block = true;
  open.content = title;
  open.map = [start, close];
  state.md.block.tokenize(state, start + 1, close);
  state.push('details_close', 'details', -1).block = true;
  state.parentType = parentType;
  state.lineMax = lineMax;
  state.line = close + 1;
  return true;
}

const createParser = () => {
  const md = new MarkdownIt({ html: false, linkify: true, breaks: false });
  md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
  md.validateLink = (url) => safeLink.test(url.trim());
  md.block.ruler.before('fence', 'details', detailsRule, { alt: ['paragraph', 'blockquote', 'list'] });
  md.renderer.rules.details_open = (tokens, i) => `<details><summary>${escapeHtml(tokens[i].content)}</summary>\n`;
  return md;
};
const parser = createParser();

/**
 * Publishing checks a text and then renders it. The check leaves its result here, so the
 * text is parsed once. Rendering changes tokens, so it takes them away: they are used once.
 */
let checked: { body: string; tokens: Token[] } | null = null;
function takeTokens(body: string): Token[] {
  const found = checked?.body === body ? checked.tokens : null;
  checked = null;
  return found ?? parser.parse(body, {});
}

const mediaRef = (url: string) => {
  const id = url.startsWith('media:') ? url.slice(6) : '';
  return mediaIdPattern.test(id) ? id : null;
};

const isImageFile = (id: string) => /\.(?:webp|avif|jpg|png|gif|svg)$/.test(id);

/** The video of a line that is nothing but a YouTube address. */
const videoOf = (line: Token[]) =>
  line.length === 3 && line[0].type === 'link_open' && line[0].markup === 'linkify' ? youtubeId(String(line[0].attrGet('href') ?? '')) : null;
const isBlank = (token: Token) => token.type === 'text' && !token.content.trim();

/**
 * Gives every image and video that has a line to itself its own block, also directly
 * below text, next to another one, or in a list. Writers often leave out the blank line.
 */
function separateMedia(tokens: Token[], play: string): Token[] {
  const copy = (token: Token, change: Partial<Token>): Token => Object.assign(Object.create(Object.getPrototypeOf(token)), token, change);
  return tokens.flatMap((open, i) => {
    const inline = tokens[i + 1];
    if (tokens[i - 1]?.type === 'paragraph_open' || tokens[i - 2]?.type === 'paragraph_open') return [];
    if (open.type !== 'paragraph_open') return [open];
    const close = tokens[i + 2];
    const lines: Token[][] = [[]];
    let depth = 0;
    for (const token of inline.children ?? []) {
      depth += token.nesting;
      if (depth === 0 && (token.type === 'softbreak' || token.type === 'hardbreak')) lines.push([token]);
      else lines.at(-1)!.push(token);
    }
    const result: Token[] = [];
    let text: Token[] = [];
    const flush = () => {
      // The break before the first line of a paragraph has nothing to separate.
      while (text.length && (/break$/.test(text[0].type) || isBlank(text[0]))) text = text.slice(1);
      if (text.length) result.push(open, copy(inline, { children: text }), close);
      text = [];
    };
    for (const line of lines) {
      const content = line.filter((token) => !/break$/.test(token.type) && !isBlank(token));
      const video = videoOf(content);
      const image = content.length === 1 && content[0].type === 'image' ? content[0] : null;
      if (video) {
        flush();
        result.push(copy(inline, { type: 'html_block', content: youtubeFacade(video, 'YouTube', play), children: null }));
      } else if (image) {
        flush();
        const caption = String(image.attrGet('title') ?? '');
        const children = caption
          ? [image, copy(image, { type: 'html_inline', content: `<figcaption>${escapeHtml(caption)}</figcaption>`, children: null })]
          : [image];
        result.push(copy(open, { tag: 'figure', hidden: false }), copy(inline, { children }), copy(close, { tag: 'figure', hidden: false }));
      } else text.push(...line);
    }
    flush();
    return result;
  });
}

function slugger() {
  const used = new Map<string, number>();
  return (text: string) => {
    const base =
      text
        .toLowerCase()
        .normalize('NFKC')
        .replace(/[^\p{L}\p{N}\s-]/gu, '')
        .trim()
        .replace(/\s+/g, '-') || 'section';
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    return count ? base + '-' + count : base;
  };
}

/** Click-to-load embed. Nothing is requested from YouTube before activation. */
export function youtubeFacade(id: string, title: string, label: string, poster?: string) {
  return (
    `<div class="video" data-youtube="${escapeHtml(id)}" data-title="${escapeHtml(title)}">` +
    (poster ? `<img src="${escapeHtml(poster)}" alt="" loading="lazy" decoding="async">` : '') +
    `<a href="https://www.youtube.com/watch?v=${escapeHtml(id)}" rel="noopener noreferrer" aria-label="${escapeHtml(label + ': ' + title)}">` +
    '<svg viewBox="0 0 48 48" width="56" height="56" aria-hidden="true"><path d="M17 12v24l20-12z" fill="currentColor"/></svg></a></div>'
  );
}

export function renderMarkdown(body: string, options: RenderOptions) {
  const md = createParser();
  const headings: Heading[] = [];
  const nextId = slugger();
  const play = options.labels?.playVideo ?? 'Play video';

  md.renderer.rules.heading_open = (tokens, i, opts, _env, self) => {
    const text = tokens[i + 1].children?.map((t) => (t.type === 'image' ? '' : t.content)).join('') ?? '';
    const id = nextId(text);
    tokens[i].attrSet('id', id);
    headings.push({ id, text, level: Number(tokens[i].tag.slice(1)) });
    return self.renderToken(tokens, i, opts);
  };
  md.renderer.rules.fence = (tokens, i) => {
    const language = /^[\w+#-]*/.exec(tokens[i].info.trim())?.[0].toLowerCase() ?? '';
    const code = tokens[i].content;
    const html = options.highlight?.(code, language) ?? escapeHtml(code);
    return `<div class="code"${language ? ` data-language="${language}"` : ''}><pre tabindex="0"><code>${html}</code></pre></div>\n`;
  };
  md.renderer.rules.table_open = () => '<div class="table" tabindex="0"><table>\n';
  md.renderer.rules.table_close = () => '</table></div>\n';
  md.renderer.rules.link_open = (tokens, i, opts, _env, self) => {
    const href = String(tokens[i].attrGet('href') ?? '');
    const id = mediaRef(href);
    if (id) {
      tokens[i].attrSet('href', options.mediaUrl(id));
      tokens[i].attrSet('download', options.media?.(id)?.name ?? '');
    } else if (href.startsWith('media:')) tokens[i].attrSet('href', '#');
    else if (/^https?:/i.test(href)) tokens[i].attrSet('rel', 'noopener noreferrer');
    return self.renderToken(tokens, i, opts);
  };
  md.renderer.rules.image = (tokens, i) => {
    const id = mediaRef(String(tokens[i].attrGet('src') ?? ''));
    const alt = escapeHtml(tokens[i].content);
    // Remote images would leak readers' addresses and are blocked by the CSP anyway.
    if (!id) return `<em>${alt}</em>`;
    // A clip or PDF written like an image would show as a broken picture.
    if (!isImageFile(id)) return `<a href="${escapeHtml(options.mediaUrl(id))}" download="${escapeHtml(options.media?.(id)?.name ?? '')}">${alt || id}</a>`;
    const info = options.media?.(id);
    const size = info?.width && info.height ? ` width="${info.width}" height="${info.height}"` : '';
    return `<img src="${escapeHtml(options.mediaUrl(id))}" alt="${alt}"${size} loading="lazy" decoding="async">`;
  };

  const tokens = separateMedia(takeTokens(body), play);
  const html = md.renderer.render(tokens, md.options, {});
  return { html, headings };
}

export type References = {
  media: string[];
  links: string[];
  externalImages: string[];
  invalidMedia: string[];
  imagesWithoutAlt: number;
  /** Files that are not images but are written like one. */
  filesAsImages: string[];
  hasTitleHeading: boolean;
  rawHtml: boolean;
  blockedLinks: boolean;
  text: string;
};

/** Everything validation needs to know about a body, from the same parser that renders it. */
export function inspectMarkdown(body: string): References {
  const tokens = parser.parse(body, {});
  const media = new Set<string>();
  const links = new Set<string>();
  const externalImages = new Set<string>();
  const invalidMedia = new Set<string>();
  const filesAsImages = new Set<string>();
  const words: string[] = [];
  let imagesWithoutAlt = 0;
  let hasTitleHeading = false;
  let rawHtml = false;
  let blockedLinks = false;
  const visit = (token: Token) => {
    if (token.type === 'heading_open' && token.tag === 'h1') hasTitleHeading = true;
    if (token.type === 'image') {
      const src = String(token.attrGet('src') ?? '');
      const id = mediaRef(src);
      if (id) {
        media.add(id);
        if (!isImageFile(id)) filesAsImages.add(id);
      } else if (src.startsWith('media:')) invalidMedia.add(src);
      else externalImages.add(src);
      if (!token.content.trim()) imagesWithoutAlt++;
    }
    if (token.type === 'link_open') {
      const href = String(token.attrGet('href') ?? '');
      const id = mediaRef(href);
      if (id) media.add(id);
      else if (href.startsWith('media:')) invalidMedia.add(href);
      else if (/^https?:/i.test(href)) links.add(href);
    }
    if (token.type === 'text') {
      if (/<\/?[a-z][^>]*>/i.test(token.content)) rawHtml = true;
      if (/\]\(\s*(?:javascript|vbscript|data|file):/i.test(token.content)) blockedLinks = true;
    }
    if (['text', 'code_inline', 'fence', 'code_block', 'details_open'].includes(token.type))
      words.push(token.content);
    token.children?.forEach(visit);
  };
  tokens.forEach(visit);
  checked = { body, tokens };
  return {
    media: [...media],
    links: [...links],
    externalImages: [...externalImages],
    invalidMedia: [...invalidMedia],
    imagesWithoutAlt,
    filesAsImages: [...filesAsImages],
    hasTitleHeading,
    rawHtml,
    blockedLinks,
    text: words.join(' ').replace(/\s+/g, ' ').trim(),
  };
}
