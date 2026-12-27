/** Storage contract. Everything durable goes through it; nothing else knows about R2. */
export type ObjectInfo = {
  key: string;
  etag: string;
  size: number;
  contentType: string;
  /** Small JSON value returned by `list`, so listings never read bodies. */
  summary: unknown;
};
export type StoredObject = ObjectInfo & { body: Uint8Array };
export type PutOptions = {
  contentType?: string;
  summary?: unknown;
  /** Write only if the stored object still has this etag, or only if none exists. */
  ifMatch?: string | null;
};
export interface StorageAdapter {
  get(key: string, range?: { offset: number; length: number }): Promise<StoredObject | null>;
  head(key: string): Promise<ObjectInfo | null>;
  put(key: string, body: Uint8Array | string, options?: PutOptions): Promise<{ etag: string }>;
  delete(key: string): Promise<void>;
  list(prefix: string): Promise<ObjectInfo[]>;
}

export class PreconditionFailed extends Error {}

const keyPattern = /^[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
/** Keys are always generated, but both adapters still refuse anything path-like. */
export function assertKey(key: string) {
  if (key.length > 512 || !keyPattern.test(key) || key.includes('..'))
    throw new Error('Invalid storage key');
}

export async function readJson<T>(
  storage: StorageAdapter,
  key: string,
): Promise<{ value: T; etag: string } | null> {
  const object = await storage.get(key);
  return object && { value: JSON.parse(new TextDecoder().decode(object.body)) as T, etag: object.etag };
}

export const writeJson = (
  storage: StorageAdapter,
  key: string,
  value: unknown,
  options: Omit<PutOptions, 'contentType'> = {},
) => storage.put(key, JSON.stringify(value), { ...options, contentType: 'application/json' });
