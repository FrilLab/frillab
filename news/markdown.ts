import MarkdownIt from 'markdown-it';
import { mediaIdPattern, type MediaManifest } from './schema';

export type Heading = { id: string; text: string; level: number };
export type RenderOptions = {
  mediaUrl: (id: string) => string;
  media?: (id: string) => MediaManifest | undefined;
  highlight?: (code: string, language: string) => string | null;
  labels?: { playVideo: string };
};

const youtubePattern =
  /^https:\/\/(?:www\.youtube\.com\/watch\?v=|youtu\.be\/|www\.youtube\.com\/shorts\/)([\w-]{11})(?:[?&][\w=&-]*)?$/;
export const youtubeId = (url: string) => youtubePattern.exec(url.trim())?.[1] ?? null;

export const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

/** Schemes that can never execute. `media:` is resolved, not linked. */
const safeLink = /^(?:https?:|mailto:|media:|\/(?!\/)|#)/i;

function parser() {
  const md = new MarkdownIt({ html: false, linkify: true, breaks: false });
  md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
  md.validateLink = (url) => safeLink.test(url.trim());
  return md;
}

const mediaRef = (url: string) => {
  const id = url.startsWith('media:') ? url.slice(6) : '';
  return mediaIdPattern.test(id) ? id : null;
};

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
  const md = parser();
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
    const info = options.media?.(id);
    const size = info?.width && info.height ? ` width="${info.width}" height="${info.height}"` : '';
    return `<img src="${escapeHtml(options.mediaUrl(id))}" alt="${alt}"${size} loading="lazy" decoding="async">`;
  };

  const tokens = md.parse(body, {});
  for (let i = 0; i + 2 < tokens.length; i++) {
    if (tokens[i].type !== 'paragraph_open' || tokens[i].level !== 0) continue;
    const inline = tokens[i + 1];
    const children = inline.children ?? [];
    const only = children.length === 1 ? children[0] : null;
    const video = youtubeId(inline.content);
    if (video) {
      inline.type = 'html_block';
      inline.content = youtubeFacade(video, 'YouTube', play);
      tokens[i].hidden = tokens[i + 2].hidden = true;
    } else if (only?.type === 'image') {
      const caption = String(only.attrGet('title') ?? '');
      tokens[i].tag = tokens[i + 2].tag = 'figure';
      if (caption) {
        const extra = Object.assign(Object.create(Object.getPrototypeOf(only)), only, {
          type: 'html_inline',
          content: `<figcaption>${escapeHtml(caption)}</figcaption>`,
          children: null,
        });
        children.push(extra);
      }
    }
  }
  const html = md.renderer.render(tokens, md.options, {});
  return { html, headings };
}

export type References = {
  media: string[];
  links: string[];
  externalImages: string[];
  invalidMedia: string[];
  imagesWithoutAlt: number;
  hasTitleHeading: boolean;
  rawHtml: boolean;
  blockedLinks: boolean;
  text: string;
};

/** Everything validation needs to know about a body, from the same parser that renders it. */
export function inspectMarkdown(body: string): References {
  const md = parser();
  const media = new Set<string>();
  const links = new Set<string>();
  const externalImages = new Set<string>();
  const invalidMedia = new Set<string>();
  const words: string[] = [];
  let imagesWithoutAlt = 0;
  let hasTitleHeading = false;
  let rawHtml = false;
  let blockedLinks = false;
  const visit = (token: ReturnType<typeof md.parse>[number]) => {
    if (token.type === 'heading_open' && token.tag === 'h1') hasTitleHeading = true;
    if (token.type === 'image') {
      const src = String(token.attrGet('src') ?? '');
      const id = mediaRef(src);
      if (id) media.add(id);
      else if (src.startsWith('media:')) invalidMedia.add(src);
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
    if (['text', 'code_inline', 'fence', 'code_block'].includes(token.type))
      words.push(token.content);
    token.children?.forEach(visit);
  };
  md.parse(body, {}).forEach(visit);
  return {
    media: [...media],
    links: [...links],
    externalImages: [...externalImages],
    invalidMedia: [...invalidMedia],
    imagesWithoutAlt,
    hasTitleHeading,
    rawHtml,
    blockedLinks,
    text: words.join(' ').replace(/\s+/g, ' ').trim(),
  };
}
