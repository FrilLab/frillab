import { sha256Hex } from '../../news/hash';
import { type Inspection, inspectMedia, MediaError } from '../../news/media/inspect';
import { type ImagePurpose, imagePolicy, MAX_SOURCE_EDGE, MAX_SOURCE_PIXELS } from '../../news/media/policy';

export type OptimizeRequest = { file: Blob; purposes: ImagePurpose[] | null };
export type OptimizedFile = {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: string;
  ext: Inspection['ext'];
  width?: number;
  height?: number;
};
export type OptimizeResult =
  | {
      ok: true;
      sourceHash: string;
      source: { width?: number; height?: number; animated: boolean; kind: Inspection['kind'] };
      files: OptimizedFile[];
      ms: number;
    }
  | { ok: false; code: string; detail?: string };

const fromInspection = ({ clean, contentType, ext, width, height }: Inspection): OptimizedFile => ({
  bytes: clean as Uint8Array<ArrayBuffer>, contentType, ext, width, height,
});

async function encode(canvas: OffscreenCanvas, type: string, quality?: number) {
  const blob = await canvas.convertToBlob({ type, quality });
  // Browsers silently fall back to PNG when they cannot encode the requested type.
  return blob.type === type ? new Uint8Array(await blob.arrayBuffer()) : null;
}
const smallest = (options: (Uint8Array<ArrayBuffer> | null)[]) =>
  options.filter((o) => o !== null).sort((a, b) => a.length - b.length)[0];

function isOpaque(context: OffscreenCanvasRenderingContext2D, width: number, height: number) {
  // Row by row, so a large image never needs a second full-size buffer.
  for (let y = 0; y < height; y++) {
    const { data } = context.getImageData(0, y, width, 1);
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return false;
  }
  return true;
}

async function resize(source: ImageBitmap, info: Inspection, purpose: ImagePurpose): Promise<OptimizedFile> {
  const policy = imagePolicy[purpose];
  const scale = Math.min(1, policy.maxEdge / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new MediaError('media.browser_unsupported');
  if (scale < 1) {
    const small = await createImageBitmap(source, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
    context.drawImage(small, 0, 0);
    small.close();
  } else context.drawImage(source, 0, 0);

  let bytes = await encode(canvas, 'image/webp', policy.quality);
  if (bytes) {
    // Screenshots and diagrams stay sharp when lossless costs little more.
    if (info.ext === 'png' || info.ext === 'gif') {
      const lossless = await encode(canvas, 'image/webp', 1);
      if (lossless && lossless.length <= Math.max(bytes.length * 1.25, 60_000)) bytes = lossless;
    }
  } else {
    const opaque = info.ext === 'jpg' || isOpaque(context, width, height);
    bytes = smallest([
      info.ext === 'jpg' ? null : await encode(canvas, 'image/png'),
      opaque ? await encode(canvas, 'image/jpeg', 0.85) : null,
    ]);
  }
  if (!bytes) throw new MediaError('media.browser_unsupported');
  // Keep the original encoding when it already fits and re-encoding would not shrink it.
  if (scale === 1 && info.orientation === 1 && info.clean.length <= bytes.length) return fromInspection(info);
  return fromInspection(inspectMedia(bytes));
}

async function optimize({ file, purposes }: OptimizeRequest): Promise<OptimizeResult> {
  const started = performance.now();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sourceHash = await sha256Hex(bytes);
  const info = inspectMedia(bytes);
  const { width = 0, height = 0, animated, kind } = info;
  const done = (files: OptimizedFile[]): OptimizeResult => ({
    ok: true, sourceHash, source: { width, height, animated, kind }, files, ms: performance.now() - started,
  });
  // SVG, captions and documents were already cleaned. Canvas would drop animation frames.
  if (!purposes || kind !== 'image' || animated) return done([fromInspection(info)]);
  if (Math.max(width, height) > MAX_SOURCE_EDGE || width * height > MAX_SOURCE_PIXELS)
    throw new MediaError('media.too_many_pixels', `${width}×${height}`);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new MediaError('media.corrupt');
  }
  try {
    const files: OptimizedFile[] = [];
    for (const purpose of purposes) files.push(await resize(bitmap, info, purpose));
    return done(files);
  } finally {
    bitmap.close();
  }
}

self.onmessage = async ({ data }: MessageEvent<OptimizeRequest>) => {
  let result: OptimizeResult;
  try {
    result = await optimize(data);
  } catch (error) {
    result =
      error instanceof MediaError
        ? { ok: false, code: error.code, detail: error.detail }
        : { ok: false, code: 'media.failed', detail: error instanceof Error ? error.message : undefined };
  }
  self.postMessage(result, { transfer: result.ok ? result.files.map((f) => f.bytes.buffer) : [] });
};
