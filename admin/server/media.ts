import { MediaError, type MediaKind } from '../../news/media/inspect';
import { type Purpose, purposes, TRASH_GRACE_MS, UPLOAD_MAX_BYTES } from '../../news/media/policy';
import { enforcePolicy, mediaIdFor } from '../../news/media/record';
import { mediaIdPattern, type MediaManifest } from '../../news/schema';
import type { ArticleRecord, ArticleSummary } from './articles';
import type { Identity } from './auth';
import { ApiError } from './errors';
import { PreconditionFailed, readJson, type StorageAdapter, writeJson } from './storage';

export type MediaRecord = {
  id: string;
  kind: MediaKind;
  purpose: Purpose;
  contentType: string;
  bytes: number;
  width?: number;
  height?: number;
  animated: boolean;
  name: string;
  alt: string;
  /** List-size variant of a cover. */
  thumb?: string;
  /** SHA-256 of the file as chosen, so choosing it again uploads nothing. */
  sourceHash?: string;
  sourceBytes: number;
  createdAt: string;
  createdBy: string;
  /** Set only when an approved article using it is released. */
  public: boolean;
  trashedAt: string | null;
};
export type MediaUsage = {
  files: number;
  bytes: number;
  sourceBytes: number;
  byKind: Partial<Record<MediaKind, { files: number; bytes: number }>>;
};

const STALE_UPLOAD_MS = 3600_000;
const blobKey = (id: string) => `media/${id}`;
const metaKey = (id: string) => `media-meta/${id}.json`;
const intentKey = (id: string) => `uploads/${id}.json`;

const cleanName = (name: string) =>
  name.normalize('NFC').replace(/[^\p{L}\p{N}._ -]/gu, '').replace(/^\.+/, '').trim().slice(0, 120) || 'file';

export async function readLimited(request: Request, limit: number): Promise<Uint8Array> {
  if (Number(request.headers.get('content-length') ?? 0) > limit) throw new ApiError(413, 'media.too_large');
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.length;
    if (size > limit) {
      await reader.cancel();
      throw new ApiError(413, 'media.too_large');
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export class MediaService {
  constructor(
    private readonly storage: StorageAdapter,
    private readonly now: () => Date,
  ) {}

  private key(id: string) {
    if (!mediaIdPattern.test(id)) throw new ApiError(404, 'media.not_found');
    return id;
  }
  async record(id: string) {
    const found = await readJson<MediaRecord>(this.storage, metaKey(this.key(id)));
    if (!found) throw new ApiError(404, 'media.not_found');
    return found;
  }
  private save(record: MediaRecord, ifMatch?: string | null) {
    return writeJson(this.storage, metaKey(record.id), record, { summary: record, ifMatch });
  }

  async upload(who: Identity, request: Request, params: URLSearchParams): Promise<{ media: MediaRecord; duplicate: boolean }> {
    const purpose = params.get('purpose') as Purpose;
    if (!purposes.includes(purpose)) throw new ApiError(422, 'media.purpose');
    if (purpose === 'clip' && !params.get('reason')?.trim()) throw new ApiError(422, 'media.clip_reason');
    const bytes = await readLimited(request, UPLOAD_MAX_BYTES);
    let info;
    try {
      info = enforcePolicy(bytes, purpose);
    } catch (error) {
      if (error instanceof MediaError) throw new ApiError(422, error.code, { detail: error.detail });
      throw error;
    }
    const id = await mediaIdFor(info);
    const thumb = params.get('thumb') ?? undefined;
    if (thumb) await this.record(thumb);
    const existing = await readJson<MediaRecord>(this.storage, metaKey(id));
    if (existing) {
      const { value, etag } = existing;
      if (value.trashedAt || (thumb && !value.thumb)) {
        const revived = { ...value, trashedAt: null, thumb: value.thumb ?? thumb };
        await this.save(revived, etag);
        return { media: revived, duplicate: true };
      }
      return { media: value, duplicate: true };
    }
    const at = this.now().toISOString();
    const sourceHash = params.get('sourceHash');
    const sourceBytes = Number(params.get('sourceBytes'));
    const record: MediaRecord = {
      id, purpose, kind: info.kind, contentType: info.contentType, bytes: info.clean.length,
      width: info.width, height: info.height, animated: info.animated,
      name: cleanName(params.get('name') ?? ''), alt: (params.get('alt') ?? '').slice(0, 300), thumb,
      sourceHash: /^[0-9a-f]{64}$/.test(sourceHash ?? '') ? sourceHash! : undefined,
      sourceBytes: Number.isSafeInteger(sourceBytes) && sourceBytes > 0 ? sourceBytes : bytes.length,
      createdAt: at, createdBy: who.id, public: false, trashedAt: null,
    };
    // The intent makes a crash between the two writes visible and cleanable.
    await writeJson(this.storage, intentKey(id), { id, at }, { summary: { id, at, name: record.name } });
    try {
      await this.storage.put(blobKey(id), info.clean, { contentType: info.contentType, ifMatch: null });
    } catch (error) {
      if (!(error instanceof PreconditionFailed)) throw error;
    }
    try {
      await this.save(record, null);
    } catch (error) {
      if (!(error instanceof PreconditionFailed)) throw error;
    }
    await this.storage.delete(intentKey(id));
    return { media: record, duplicate: false };
  }

  async records(): Promise<MediaRecord[]> {
    return (await this.storage.list('media-meta/')).map((object) => object.summary as MediaRecord);
  }

  async library(articles: ArticleSummary[]) {
    const [records, intents] = await Promise.all([this.records(), this.storage.list('uploads/')]);
    const used = this.used(articles, records);
    const usage: MediaUsage = { files: 0, bytes: 0, sourceBytes: 0, byKind: {} };
    for (const item of records) {
      usage.files++;
      usage.bytes += item.bytes;
      usage.sourceBytes += item.sourceBytes;
      const kind = (usage.byKind[item.kind] ??= { files: 0, bytes: 0 });
      kind.files++;
      kind.bytes += item.bytes;
    }
    return {
      items: records
        .map((item) => ({ ...item, used: used.has(item.id) }))
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
      usage,
      incomplete: intents.map((object) => object.summary as { id: string; at: string; name: string }),
    };
  }
  /** A thumbnail counts as used while its cover is. */
  private used(articles: ArticleSummary[], records: MediaRecord[]) {
    const used = new Set(articles.flatMap((article) => article.media));
    for (const item of records) if (item.thumb && used.has(item.id)) used.add(item.thumb);
    return used;
  }

  async rename(id: string, alt: unknown) {
    if (typeof alt !== 'string') throw new ApiError(422, 'media.alt');
    const { value, etag } = await this.record(id);
    const record = { ...value, alt: alt.trim().slice(0, 300) };
    await this.save(record, etag);
    return record;
  }

  /** First step of removal: hides the file and starts the grace period. */
  async trash(id: string, articles: ArticleSummary[]) {
    const { value, etag } = await this.record(id);
    if (this.used(articles, await this.records()).has(id)) throw new ApiError(409, 'media.in_use');
    const record = { ...value, trashedAt: this.now().toISOString() };
    await this.save(record, etag);
    return record;
  }
  async untrash(id: string) {
    const { value, etag } = await this.record(id);
    const record = { ...value, trashedAt: null };
    await this.save(record, etag);
    return record;
  }
  /** Second step: rechecks references, including old revisions, right before deleting. */
  async remove(id: string, articles: ArticleSummary[], includeHistory: boolean) {
    const { value } = await this.record(id);
    if (!value.trashedAt || this.now().getTime() - Date.parse(value.trashedAt) < TRASH_GRACE_MS)
      throw new ApiError(409, 'media.grace_period');
    if (this.used(articles, await this.records()).has(id)) throw new ApiError(409, 'media.in_use');
    if (!includeHistory)
      for (const { id: articleId } of articles) {
        const article = await readJson<ArticleRecord>(this.storage, `articles/${articleId}.json`);
        if (article?.value.mediaHistory.includes(id)) throw new ApiError(409, 'media.in_history', { detail: articleId });
      }
    await this.storage.delete(blobKey(id));
    await this.storage.delete(metaKey(id));
  }
  async discardUpload(id: string) {
    const intent = await readJson<{ at: string }>(this.storage, intentKey(this.key(id)));
    if (!intent) throw new ApiError(404, 'media.not_found');
    if (this.now().getTime() - Date.parse(intent.value.at) < STALE_UPLOAD_MS) throw new ApiError(409, 'media.upload_active');
    if (!(await this.storage.head(metaKey(id)))) await this.storage.delete(blobKey(id));
    await this.storage.delete(intentKey(id));
  }

  /** Build-time facts about each file an article uses, with thumbnails included. */
  async manifests(ids: string[]): Promise<MediaManifest[]> {
    const wanted = new Map<string, MediaRecord>();
    for (const id of ids) {
      const { value } = await this.record(id);
      wanted.set(id, value);
      if (value.thumb && !wanted.has(value.thumb)) wanted.set(value.thumb, (await this.record(value.thumb)).value);
    }
    return [...wanted.values()].map(({ id, contentType, bytes, width, height, thumb, name, kind }) => ({
      id, contentType, bytes, width, height, thumb,
      ...(kind === 'document' || kind === 'caption' ? { name } : {}),
    }));
  }
  async setPublic(ids: string[], value: boolean) {
    for (const id of ids) {
      const found = await this.record(id);
      if (found.value.public !== value) await this.save({ ...found.value, public: value }, found.etag);
    }
  }

  /**
   * Serves one file. Public delivery checks the record, never the key prefix, so a
   * draft's file stays unreachable even to someone who knows its hash.
   */
  async serve(request: Request, id: string, access: 'public' | 'admin'): Promise<Response> {
    if (!mediaIdPattern.test(id)) return notFound();
    const found = await readJson<MediaRecord>(this.storage, metaKey(id));
    if (!found || (access === 'public' && !found.value.public)) return notFound();
    const media = found.value;
    const headers = new Headers({
      'content-type': media.contentType,
      'cache-control': access === 'public' ? 'public, max-age=31536000, s-maxage=86400, immutable' : 'private, max-age=600',
      etag: `"${media.id}"`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'accept-ranges': 'bytes',
    });
    if (media.kind === 'document' || media.kind === 'caption')
      headers.set('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(media.name)}`);
    if (access === 'public' && request.headers.get('if-none-match') === headers.get('etag'))
      return new Response(null, { status: 304, headers });
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '');
    if (range) {
      const offset = Number(range[1]);
      const end = Math.min(range[2] ? Number(range[2]) : media.bytes - 1, media.bytes - 1);
      if (offset > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${media.bytes}` } });
      const part = await this.storage.get(blobKey(id), { offset, length: end - offset + 1 });
      if (!part) return notFound();
      headers.set('content-range', `bytes ${offset}-${end}/${media.bytes}`);
      return new Response(part.body as BodyInit, { status: 206, headers });
    }
    const object = await this.storage.get(blobKey(id));
    return object ? new Response(object.body as BodyInit, { headers }) : notFound();
  }
}
const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
