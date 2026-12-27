import { assertKey, type BlobStorage } from './storage';

/** The part of the Workers R2 binding this adapter uses. */
export interface R2BucketLike {
  get(key: string, options?: { range?: { offset: number; length: number } }): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  put(
    key: string,
    value: Uint8Array | string,
    options?: { onlyIf?: { etagDoesNotMatch?: string }; httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  delete(key: string): Promise<void>;
}

export class R2Storage implements BlobStorage {
  constructor(private readonly bucket: R2BucketLike) {}

  async get(key: string, range?: { offset: number; length: number }) {
    assertKey(key);
    const object = await this.bucket.get(key, range && { range });
    return object && new Uint8Array(await object.arrayBuffer());
  }
  async put(key: string, body: Uint8Array | string, contentType: string) {
    assertKey(key);
    await this.bucket.put(key, body, { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType } });
  }
  async delete(key: string) {
    assertKey(key);
    await this.bucket.delete(key);
  }
}
