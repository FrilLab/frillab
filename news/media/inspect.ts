import { sanitizeSvg } from './svg';

export type MediaKind = 'image' | 'svg' | 'caption' | 'document' | 'video' | 'audio';
export type Inspection = {
  kind: MediaKind;
  ext: 'webp' | 'avif' | 'jpg' | 'png' | 'gif' | 'svg' | 'vtt' | 'srt' | 'pdf' | 'mp4' | 'webm' | 'mp3';
  contentType: string;
  width?: number;
  height?: number;
  animated: boolean;
  /** EXIF orientation. Anything but 1 must be re-encoded before metadata is dropped. */
  orientation: number;
  /** The same content without metadata, trailing data or active content. */
  clean: Uint8Array;
};

export class MediaError extends Error {
  constructor(
    readonly code: string,
    readonly detail?: string,
  ) {
    super(detail ? code + ': ' + detail : code);
  }
}

const ascii = (b: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...b.subarray(start, start + length));
const corrupt = (detail: string) => new MediaError('media.corrupt', detail);

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Reads only the orientation tag; the rest of EXIF is discarded. */
function exifOrientation(tiff: Uint8Array): number {
  if (tiff.length < 14) return 1;
  const little = ascii(tiff, 0, 2) === 'II';
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const ifd = view.getUint32(4, little);
  if (ifd + 2 > tiff.length) return 1;
  const count = view.getUint16(ifd, little);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) return 1;
    if (view.getUint16(entry, little) === 0x0112) {
      const value = view.getUint16(entry + 8, little);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

function png(b: Uint8Array): Inspection {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // Colour and transparency chunks affect pixels; text, time and EXIF do not.
  const keep = new Set([
    'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'sBIT', 'acTL', 'fcTL', 'fdAT',
  ]);
  const parts = [b.subarray(0, 8)];
  let width = 0;
  let height = 0;
  let animated = false;
  let orientation = 1;
  let ended = false;
  for (let at = 8; at + 12 <= b.length && !ended; ) {
    const size = view.getUint32(at);
    const type = ascii(b, at + 4, 4);
    const end = at + 12 + size;
    if (end > b.length) throw corrupt('png chunk ' + type);
    if (at === 8 && (type !== 'IHDR' || size !== 13)) throw corrupt('png header');
    if (type === 'IHDR') {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
    }
    if (type === 'acTL') animated = view.getUint32(at + 8) > 1;
    if (type === 'eXIf') orientation = exifOrientation(b.subarray(at + 8, at + 8 + size));
    if (keep.has(type)) parts.push(b.subarray(at, end));
    ended = type === 'IEND';
    at = end;
  }
  if (!ended) throw corrupt('png has no end');
  return { kind: 'image', ext: 'png', contentType: 'image/png', width, height, animated, orientation, clean: concat(parts) };
}

function jpeg(b: Uint8Array): Inspection {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const parts = [b.subarray(0, 2)];
  let width = 0;
  let height = 0;
  let orientation = 1;
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) throw corrupt('jpeg marker');
    const marker = b[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    const size = view.getUint16(at + 2);
    const end = at + 2 + size;
    if (size < 2 || end > b.length) throw corrupt('jpeg segment');
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      height = view.getUint16(at + 5);
      width = view.getUint16(at + 7);
    }
    if (marker === 0xe1 && ascii(b, at + 4, 4) === 'Exif')
      orientation = exifOrientation(b.subarray(at + 10, end));
    // Keep JFIF, ICC colour profiles and Adobe colour transforms; drop EXIF, XMP, IPTC and comments.
    const drop =
      marker === 0xfe ||
      (marker >= 0xe1 && marker <= 0xef && marker !== 0xee &&
        !(marker === 0xe2 && ascii(b, at + 4, 11) === 'ICC_PROFILE'));
    if (!drop) parts.push(b.subarray(at, end));
    at = end;
    if (marker === 0xda) {
      // Entropy-coded data (and any later scans) runs to the end-of-image marker.
      let eoi = at;
      while (eoi + 1 < b.length && !(b[eoi] === 0xff && b[eoi + 1] === 0xd9)) eoi++;
      if (eoi + 1 >= b.length) throw corrupt('jpeg has no end');
      parts.push(b.subarray(at, eoi + 2));
      if (!width || !height) throw corrupt('jpeg size');
      return { kind: 'image', ext: 'jpg', contentType: 'image/jpeg', width, height, animated: false, orientation, clean: concat(parts) };
    }
  }
  throw corrupt('jpeg has no image data');
}

function webp(b: Uint8Array): Inspection {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const limit = Math.min(b.length, 8 + view.getUint32(4, true));
  const parts: Uint8Array[] = [];
  let width = 0;
  let height = 0;
  let animated = false;
  let orientation = 1;
  let hasImage = false;
  for (let at = 12; at + 8 <= limit; ) {
    const type = ascii(b, at, 4);
    const size = view.getUint32(at + 4, true);
    const data = at + 8;
    const end = data + size + (size & 1);
    if (data + size > b.length) throw corrupt('webp chunk ' + type);
    if (type === 'EXIF') {
      const skip = ascii(b, data, 4) === 'Exif' ? 6 : 0;
      orientation = exifOrientation(b.subarray(data + skip, data + size));
    } else if (type !== 'XMP ') {
      const chunk = b.slice(at, Math.min(end, b.length));
      if (type === 'VP8X') {
        chunk[8] &= ~0x0c; // EXIF and XMP flags
        animated = (chunk[8] & 0x02) !== 0;
        width = 1 + (b[data + 4] | (b[data + 5] << 8) | (b[data + 6] << 16));
        height = 1 + (b[data + 7] | (b[data + 8] << 8) | (b[data + 9] << 16));
      } else if (type === 'VP8 ') {
        hasImage = true;
        width ||= view.getUint16(data + 6, true) & 0x3fff;
        height ||= view.getUint16(data + 8, true) & 0x3fff;
      } else if (type === 'VP8L') {
        hasImage = true;
        const bits = view.getUint32(data + 1, true);
        width ||= (bits & 0x3fff) + 1;
        height ||= ((bits >> 14) & 0x3fff) + 1;
      } else if (type === 'ANMF') hasImage = true;
      if (['VP8X', 'VP8 ', 'VP8L', 'ANIM', 'ANMF', 'ALPH', 'ICCP'].includes(type)) parts.push(chunk);
    }
    at = end;
  }
  if (!hasImage || !width || !height) throw corrupt('webp has no image');
  const payload = concat(parts);
  const head = b.slice(0, 12);
  new DataView(head.buffer).setUint32(4, payload.length + 4, true);
  return { kind: 'image', ext: 'webp', contentType: 'image/webp', width, height, animated, orientation, clean: concat([head, payload]) };
}

function gif(b: Uint8Array): Inspection {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const table = (packed: number) => (packed & 0x80 ? 3 << ((packed & 7) + 1) : 0);
  const skipBlocks = (at: number) => {
    while (at < b.length && b[at]) at += b[at] + 1;
    if (at >= b.length) throw corrupt('gif block');
    return at + 1;
  };
  const header = 13 + table(b[10]);
  const parts = [b.subarray(0, header)];
  let frames = 0;
  for (let at = header; at < b.length; ) {
    const start = at;
    if (b[at] === 0x3b) {
      if (!frames) break;
      parts.push(b.subarray(at, at + 1));
      return {
        kind: 'image', ext: 'gif', contentType: 'image/gif',
        width: view.getUint16(6, true), height: view.getUint16(8, true),
        animated: frames > 1, orientation: 1, clean: concat(parts),
      };
    }
    if (b[at] === 0x21) {
      const label = b[at + 1];
      at = skipBlocks(at + 2);
      const app = label === 0xff ? ascii(b, start + 3, 11) : '';
      if (label === 0xf9 || app === 'NETSCAPE2.0' || app === 'ANIMEXTS1.0') parts.push(b.subarray(start, at));
    } else if (b[at] === 0x2c) {
      frames++;
      at = skipBlocks(at + 10 + table(b[at + 9]) + 1);
      parts.push(b.subarray(start, at));
    } else throw corrupt('gif block type');
  }
  throw corrupt('gif has no end');
}

function avif(b: Uint8Array): Inspection {
  // Dimensions live in the first `ispe` property. Metadata cannot be cut out
  // without rewriting item offsets, so files that carry any are refused.
  const head = ascii(b, 0, Math.min(b.length, 4096));
  const at = head.indexOf('ispe');
  if (at < 0 || at + 16 > b.length) throw corrupt('avif size');
  if (/Exif|application\/rdf\+xml/.test(head)) throw new MediaError('media.metadata', 'avif');
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return {
    kind: 'image', ext: 'avif', contentType: 'image/avif',
    width: view.getUint32(at + 8), height: view.getUint32(at + 12),
    animated: ascii(b, 8, 4) === 'avis', orientation: 1, clean: b,
  };
}

function decodeText(b: Uint8Array): string | null {
  if (b.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return null;
  }
}

const cue = /^(?:\d{2,}:)?\d{2}:\d{2}[.,]\d{3} --> (?:\d{2,}:)?\d{2}:\d{2}[.,]\d{3}/m;

/**
 * Identifies a file from its bytes. File names and declared MIME types are never
 * consulted, so a spoofed type cannot change how something is stored or served.
 */
export function inspectMedia(b: Uint8Array): Inspection {
  if (b.length < 12) throw new MediaError('media.unsupported');
  if (b[0] === 0x89 && ascii(b, 1, 7) === 'PNG\r\n\x1a\n') return png(b);
  if (b[0] === 0xff && b[1] === 0xd8) return jpeg(b);
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return webp(b);
  if (/^GIF8[79]a$/.test(ascii(b, 0, 6))) return gif(b);
  const base = { animated: false, orientation: 1, clean: b };
  if (ascii(b, 4, 4) === 'ftyp') {
    const brands = ascii(b, 8, 24);
    if (/avif|avis/.test(brands)) return avif(b);
    if (/^(?:isom|iso[2-9]|mp4[12]|avc1|M4V )/.test(brands))
      return { ...base, kind: 'video', ext: 'mp4', contentType: 'video/mp4' };
    throw new MediaError('media.unsupported', brands.slice(0, 4));
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    if (!ascii(b, 0, 64).includes('webm')) throw new MediaError('media.unsupported', 'matroska');
    return { ...base, kind: 'video', ext: 'webm', contentType: 'video/webm' };
  }
  if (ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2))
    return { ...base, kind: 'audio', ext: 'mp3', contentType: 'audio/mpeg' };
  if (ascii(b, 0, 5) === '%PDF-') {
    if (!ascii(b, Math.max(0, b.length - 1024), 1024).includes('%%EOF')) throw corrupt('pdf has no end');
    const source = new TextDecoder('latin1').decode(b);
    if (/\/(?:JavaScript|JS|Launch|EmbeddedFile|RichMedia)\b/.test(source))
      throw new MediaError('media.active_content', 'pdf');
    return { ...base, kind: 'document', ext: 'pdf', contentType: 'application/pdf' };
  }
  const text = decodeText(b)?.replace(/^\uFEFF/, '');
  if (text === undefined) throw new MediaError('media.unsupported');
  const normalized = text.replace(/\r\n?/g, '\n').trimEnd() + '\n';
  if (/^WEBVTT(?:[ \t\n])/.test(normalized))
    return { ...base, kind: 'caption', ext: 'vtt', contentType: 'text/vtt; charset=utf-8', clean: new TextEncoder().encode(normalized) };
  if (/^\d+\n/.test(normalized) && cue.test(normalized))
    return { ...base, kind: 'caption', ext: 'srt', contentType: 'application/x-subrip; charset=utf-8', clean: new TextEncoder().encode(normalized) };
  if (/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/.test(text)) {
    const svg = sanitizeSvg(text);
    return { ...base, kind: 'svg', ext: 'svg', contentType: 'image/svg+xml', width: svg.width, height: svg.height, clean: new TextEncoder().encode(svg.source) };
  }
  throw new MediaError('media.unsupported');
}
