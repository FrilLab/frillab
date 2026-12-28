import { MediaError } from './inspect';

const elements = new Set(
  ('svg g path rect circle ellipse line polyline polygon text tspan title desc defs symbol use ' +
    'linearGradient radialGradient stop clipPath mask pattern marker filter feGaussianBlur feOffset ' +
    'feBlend feColorMatrix feComposite feFlood feMerge feMergeNode feDropShadow').split(' '),
);
/** Dropped with everything inside them: harmless editor leftovers. */
const discarded = new Set(['metadata']);
const attributes = new Set(
  ('id class d x y x1 x2 y1 y2 cx cy r rx ry fx fy dx dy width height viewBox points transform fill ' +
    'fill-rule fill-opacity stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray ' +
    'stroke-dashoffset stroke-miterlimit stroke-opacity opacity color offset stop-color stop-opacity ' +
    'gradientUnits gradientTransform spreadMethod clip-path clip-rule clipPathUnits mask maskUnits ' +
    'maskContentUnits patternUnits patternContentUnits patternTransform preserveAspectRatio marker-start ' +
    'marker-mid marker-end markerWidth markerHeight markerUnits refX refY orient filter filterUnits ' +
    'stdDeviation in in2 result mode type values operator k1 k2 k3 k4 flood-color flood-opacity ' +
    'font-family font-size font-weight font-style text-anchor dominant-baseline letter-spacing role ' +
    'aria-label aria-hidden xmlns version vector-effect paint-order').split(' '),
);
const entity = /&(?!(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-f]{1,6});)/i;

/**
 * The document without its XML declaration and comments. Searched by position, not by pattern: a pattern
 * for a run of comments can take exponential time. A comment without an end stays, and is refused later.
 */
export function svgContent(source: string): string {
  const text = source.replace(/^\s*<\?xml[^>]*\?>/, '');
  const parts: string[] = [];
  let at = 0;
  for (let open = text.indexOf('<!--'); open >= 0; open = text.indexOf('<!--', at)) {
    const close = text.indexOf('-->', open + 4);
    if (close < 0) break;
    parts.push(text.slice(at, open));
    at = close + 3;
  }
  return parts.join('') + text.slice(at);
}

/**
 * Rebuilds an SVG from an allowlist instead of trying to spot bad input. Scripts,
 * event handlers, styles, foreignObject, animation, entities and any reference
 * outside the document are refused rather than silently rewritten.
 */
export function sanitizeSvg(source: string): { source: string; width?: number; height?: number } {
  const refuse = (detail: string) => new MediaError('svg.unsafe', detail);
  if (/<!DOCTYPE|<!ENTITY|<!\[CDATA\[/i.test(source)) throw refuse('declaration');
  const input = svgContent(source);
  // Also when removing a comment has joined the halves of another one.
  if (input.includes('<?') || input.includes('<!')) throw refuse('declaration');
  const token = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/gy;
  const out: string[] = [];
  const stack: string[] = [];
  let skipping = 0;
  let width: number | undefined;
  let height: number | undefined;
  let at = 0;
  for (let m = token.exec(input); m; m = token.exec(input)) {
    at = token.lastIndex;
    const [, close, name, attrs, self, text] = m;
    if (text !== undefined) {
      if (entity.test(text)) throw refuse('entity');
      const inText = ['text', 'tspan', 'title', 'desc'].includes(stack.at(-1) ?? '');
      if (!skipping && inText) out.push(text.replaceAll('>', '&gt;'));
      continue;
    }
    if (close) {
      if (stack.pop() !== name) throw refuse('unbalanced ' + name);
      if (skipping) skipping--;
      else out.push(`</${name}>`);
      continue;
    }
    const drop = skipping > 0 || discarded.has(name) || /^(?:sodipodi|inkscape):/.test(name);
    if (!drop && !elements.has(name)) throw refuse('element ' + name);
    if (drop) {
      if (!self) {
        stack.push(name);
        skipping++;
      }
      continue;
    }
    const kept: string[] = [];
    for (const [, key, quoted] of attrs.matchAll(/([\w:.-]+)\s*=\s*("[^"]*"|'[^']*')/g)) {
      const value = quoted.slice(1, -1).trim();
      if (entity.test(value)) throw refuse('entity');
      if (/^on/i.test(key)) throw refuse('attribute ' + key);
      if (key === 'href' || key === 'xlink:href') {
        if (!/^#[\w-]+$/.test(value)) throw refuse('reference');
        kept.push(`href="${value}"`);
        continue;
      }
      if (/^(?:xmlns:|xml:|sodipodi:|inkscape:|data-)/.test(key)) continue;
      if (key === 'style' || !attributes.has(key)) throw refuse('attribute ' + key);
      if (/&#|javascript:|expression\(/i.test(value)) throw refuse('value of ' + key);
      if (/url\(/i.test(value) && !/^url\(\s*['"]?#[\w-]+['"]?\s*\)$/i.test(value)) throw refuse('reference');
      kept.push(`${key}="${value.replaceAll('"', '&quot;')}"`);
    }
    if (!stack.length) {
      if (name !== 'svg' || out.length) throw refuse('root');
      const get = (key: string) => new RegExp(`(?:^|\\s)${key}="([^"]*)"`).exec(kept.join(' '))?.[1];
      if (get('xmlns') !== 'http://www.w3.org/2000/svg') throw refuse('namespace');
      const box = get('viewBox')?.split(/[\s,]+/).map(Number);
      const size = (key: string) => (/^\d+(?:\.\d+)?(?:px)?$/.test(get(key) ?? '') ? parseFloat(get(key)!) : undefined);
      width = Math.round(size('width') ?? box?.[2] ?? 0) || undefined;
      height = Math.round(size('height') ?? box?.[3] ?? 0) || undefined;
    }
    out.push(`<${name}${kept.length ? ' ' + kept.join(' ') : ''}${self ? '/' : ''}>`);
    if (!self) stack.push(name);
  }
  if (at !== input.length || stack.length || !out.length) throw refuse('malformed');
  return { source: out.join(''), width, height };
}
