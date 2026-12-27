import {
  assertKey,
  type ObjectInfo,
  PreconditionFailed,
  type PutOptions,
  type StorageAdapter,
  type StoredObject,
} from './storage';

/** The part of the Workers R2 binding this adapter uses. */
type R2Info = {
  key: string;
  etag: string;
  size: number;
  httpMetadata?: { contentType?: string };
  customMetadata?: Record<string, string>;
};
export interface R2BucketLike {
  get(key: string, options?: { range?: { offset: number; length: number } }): Promise<(R2Info & { arrayBuffer(): Promise<ArrayBuffer> }) | null>;
  head(key: string): Promise<R2Info | null>;
  put(
    key: string,
    value: Uint8Array | string,
    options?: {
      onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string };
      httpMetadata?: { contentType?: string };
      customMetadata?: Record<string, string>;
    },
  ): Promise<R2Info | null>;
  delete(key: string): Promise<void>;
  list(options: {
    prefix: string;
    cursor?: string;
    include?: ('httpMetadata' | 'customMetadata')[];
  }): Promise<{ objects: R2Info[]; truncated: boolean; cursor?: string }>;
}

// Object metadata is ASCII-only and limited to 8 KiB, so the summary is base64url JSON.
const encode = (value: unknown) => {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};
const decode = (value: string | undefined): unknown =>
  value === undefined
    ? undefined
    : JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(value), (c) => c.charCodeAt(0))));

const info = (object: R2Info): ObjectInfo => ({
  key: object.key,
  etag: object.etag,
  size: object.size,
  contentType: object.httpMetadata?.contentType ?? 'application/octet-stream',
  summary: decode(object.customMetadata?.summary),
});

export class R2StorageAdapter implements StorageAdapter {
  constructor(private readonly bucket: R2BucketLike) {}

  async get(key: string, range?: { offset: number; length: number }): Promise<StoredObject | null> {
    assertKey(key);
    const object = await this.bucket.get(key, range && { range });
    return object && { ...info(object), body: new Uint8Array(await object.arrayBuffer()) };
  }
  async head(key: string) {
    assertKey(key);
    const object = await this.bucket.head(key);
    return object && info(object);
  }
  async put(key: string, body: Uint8Array | string, options: PutOptions = {}) {
    assertKey(key);
    const { ifMatch, summary, contentType } = options;
    const result = await this.bucket.put(key, body, {
      ...(ifMatch === undefined
        ? {}
        : { onlyIf: ifMatch === null ? { etagDoesNotMatch: '*' } : { etagMatches: ifMatch } }),
      httpMetadata: { contentType },
      customMetadata: summary === undefined ? {} : { summary: encode(summary) },
    });
    if (!result) throw new PreconditionFailed(key);
    return { etag: result.etag };
  }
  async delete(key: string) {
    assertKey(key);
    await this.bucket.delete(key);
  }
  async list(prefix: string) {
    const objects: ObjectInfo[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.bucket.list({
        prefix,
        cursor,
        include: ['httpMetadata', 'customMetadata'],
      });
      objects.push(...page.objects.map(info));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return objects;
  }
}
