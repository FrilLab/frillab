import { useCallback, useEffect, useRef, useState } from 'react';
import { type ImagePurpose, MAX_SOURCE_BYTES, type Purpose } from '../../news/media/policy';
import { api, type MediaRecord, RequestError, uploadMedia } from './api';
import type { OptimizedFile, OptimizeRequest, OptimizeResult } from './optimize.worker';

type Optimized = Extract<OptimizeResult, { ok: true }>;
export type UploadTarget = 'article' | 'cover';
export type UploadItem = {
  id: string;
  name: string;
  target: UploadTarget;
  purpose: Purpose;
  sourceBytes: number;
  preview: string | null;
  alt: string;
  reason: string;
  state: 'optimizing' | 'ready' | 'uploading' | 'failed';
  progress: number;
  result: Optimized | null;
  /** Already in the library, so nothing will be uploaded. */
  existing: MediaRecord | null;
  error: { code: string; detail?: string } | null;
};

const OPTIMIZE_TIMEOUT_MS = 60_000;

/** Runs in a dedicated worker, so cancelling really stops the work and frees its memory. */
export function optimizeFile(file: Blob, purposes: ImagePurpose[] | null, signal: AbortSignal): Promise<Optimized> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./optimize.worker.ts', import.meta.url), { type: 'module' });
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      worker.terminate();
      settle();
    };
    const timer = setTimeout(() => finish(() => reject(new RequestError(0, 'media.timeout'))), OPTIMIZE_TIMEOUT_MS);
    signal.addEventListener('abort', () => finish(() => reject(new DOMException('Cancelled', 'AbortError'))), { once: true });
    worker.onmessage = ({ data }: MessageEvent<OptimizeResult>) =>
      finish(() => (data.ok ? resolve(data) : reject(new RequestError(0, data.code, data.detail))));
    worker.onerror = () => finish(() => reject(new RequestError(0, 'media.browser_unsupported')));
    worker.postMessage({ file, purposes } satisfies OptimizeRequest);
  });
}

function purposeOf(file: File, target: UploadTarget): Purpose {
  if (target === 'cover') return 'cover';
  // Only a starting point: the worker and the server identify the bytes themselves.
  const name = file.name.toLowerCase();
  if (/\.(vtt|srt)$/.test(name)) return 'caption';
  if (name.endsWith('.pdf')) return 'attachment';
  if (/\.(mp4|webm|mp3)$/.test(name)) return 'clip';
  return 'article';
}
const blobOf = (file: OptimizedFile) => new Blob([file.bytes], { type: file.contentType });
const aborted = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';
const describe = (error: unknown) =>
  error instanceof RequestError ? { code: error.code, detail: error.detail } : { code: 'media.failed' };

/** One queue: optimize, let the author compare and describe, then upload. */
export function useUploads(onDone: (media: MediaRecord, item: UploadItem) => void) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const files = useRef(new Map<string, { file: File; abort: AbortController }>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const patch = useCallback(
    (id: string, change: Partial<UploadItem>) => setItems((all) => all.map((item) => (item.id === id ? { ...item, ...change } : item))),
    [],
  );
  useEffect(() => {
    const active = files.current;
    return () => active.forEach(({ abort }) => abort.abort());
  }, []);

  const optimize = useCallback(
    (id: string, purpose: Purpose) => {
      const entry = files.current.get(id);
      if (!entry) return;
      patch(id, { state: 'optimizing', error: null });
      const purposes: ImagePurpose[] | null = purpose === 'cover' ? ['cover', 'thumbnail'] : purpose === 'article' ? ['article'] : null;
      // One at a time: decoded bitmaps are large, and phones have little memory.
      queue.current = queue.current.then(async () => {
        if (entry.abort.signal.aborted) return;
        try {
          if (entry.file.size > MAX_SOURCE_BYTES) throw new RequestError(0, 'media.too_large');
          const result = await optimizeFile(entry.file, purposes, entry.abort.signal);
          const known = await api.media().then(
            ({ items: library }) => library.find((m) => m.sourceHash === result.sourceHash && m.purpose === purpose && !m.trashedAt) ?? null,
            () => null,
          );
          const visual = result.source.kind === 'image' || result.source.kind === 'svg';
          patch(id, {
            state: 'ready', result, existing: known,
            preview: visual ? URL.createObjectURL(blobOf(result.files[0])) : null,
            ...(known?.alt ? { alt: known.alt } : {}),
          });
        } catch (error) {
          if (!aborted(error)) patch(id, { state: 'failed', error: describe(error) });
        }
      });
    },
    [patch],
  );

  const add = useCallback(
    (list: Iterable<File>, target: UploadTarget) => {
      for (const file of list) {
        const id = crypto.randomUUID();
        const purpose = purposeOf(file, target);
        files.current.set(id, { file, abort: new AbortController() });
        setItems((all) => [
          ...all,
          {
            id, name: file.name || 'image', target, purpose, sourceBytes: file.size, preview: null, alt: '', reason: '',
            state: 'optimizing', progress: 0, result: null, existing: null, error: null,
          },
        ]);
        optimize(id, purpose);
      }
    },
    [optimize],
  );

  const drop = useCallback((id: string) => {
    files.current.get(id)?.abort.abort();
    files.current.delete(id);
    setItems((all) => {
      const gone = all.find((item) => item.id === id);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      return all.filter((item) => item.id !== id);
    });
  }, []);

  const upload = async (item: UploadItem) => {
    const entry = files.current.get(item.id);
    if (!entry || !item.result) return;
    if (item.existing) {
      onDone(item.existing, item);
      return drop(item.id);
    }
    patch(item.id, { state: 'uploading', progress: 0, error: null });
    const { files: outputs, sourceHash } = item.result;
    const common = { name: item.name, sourceBytes: item.sourceBytes };
    const { signal } = entry.abort;
    try {
      let thumb: string | undefined;
      if (outputs[1])
        thumb = (await uploadMedia(blobOf(outputs[1]), { ...common, purpose: 'thumbnail', sourceBytes: outputs[1].bytes.length }, { signal })).media.id;
      const { media } = await uploadMedia(
        blobOf(outputs[0]),
        { ...common, purpose: item.purpose, alt: item.alt, thumb, sourceHash, reason: item.reason || undefined },
        { signal, onProgress: (progress) => patch(item.id, { progress }) },
      );
      onDone(media, item);
      drop(item.id);
    } catch (error) {
      // The optimized result is kept, so a retry only repeats the upload.
      if (!aborted(error)) patch(item.id, { state: 'failed', error: describe(error) });
    }
  };
  const retry = (item: UploadItem) => (item.result ? upload(item) : optimize(item.id, item.purpose));
  return { items, add, drop, upload, retry, patch };
}
