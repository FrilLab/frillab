import { type Inspection, inspectMedia, MediaError } from './inspect';
import {
  ANIMATED_MAX_BYTES,
  CAPTION_MAX_BYTES,
  CLIP_MAX_BYTES,
  imagePolicy,
  isImagePurpose,
  LOSSLESS_MAX_BYTES,
  PDF_MAX_BYTES,
  type Purpose,
  SVG_MAX_BYTES,
} from './policy';
import { sha256Hex } from '../hash';

/**
 * Accepts only files that already went through optimization. The browser does the
 * encoding; this runs again on the server because a client can skip it.
 */
export function enforcePolicy(bytes: Uint8Array, purpose: Purpose): Inspection {
  const info = inspectMedia(bytes);
  const size = info.clean.length;
  const limit = (max: number) => {
    if (size > max) throw new MediaError('media.too_large', `${size} > ${max}`);
  };
  const expect = (...kinds: Inspection['kind'][]) => {
    if (!kinds.includes(info.kind)) throw new MediaError('media.wrong_kind', `${info.kind} as ${purpose}`);
  };
  if (isImagePurpose(purpose)) {
    expect('image', ...(purpose === 'article' ? (['svg'] as const) : []));
    if (info.kind === 'svg') {
      limit(SVG_MAX_BYTES);
      return info;
    }
    const policy = imagePolicy[purpose];
    if (info.orientation !== 1) throw new MediaError('media.not_optimized', 'orientation');
    const edge = Math.max(info.width ?? 0, info.height ?? 0);
    if (!edge) throw new MediaError('media.corrupt', 'no dimensions');
    if (edge > policy.maxEdge) throw new MediaError('media.not_optimized', `${edge}px > ${policy.maxEdge}px`);
    limit(info.animated ? ANIMATED_MAX_BYTES : info.ext === 'png' && purpose !== 'thumbnail' ? LOSSLESS_MAX_BYTES : policy.maxBytes);
  } else if (purpose === 'caption') {
    expect('caption');
    limit(CAPTION_MAX_BYTES);
  } else if (purpose === 'attachment') {
    expect('document', 'caption');
    limit(PDF_MAX_BYTES);
  } else {
    expect('video', 'audio');
    limit(CLIP_MAX_BYTES);
  }
  return info;
}

export const mediaIdFor = async (info: Inspection) =>
  (await sha256Hex(info.clean)).slice(0, 32) + '.' + info.ext;
