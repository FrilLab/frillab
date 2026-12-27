import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  assertKey,
  type ObjectInfo,
  PreconditionFailed,
  type PutOptions,
  type StorageAdapter,
} from './storage';

type Header = Omit<ObjectInfo, 'key'>;

/**
 * Development and test storage. Each object is one file: a JSON header line and
 * then the bytes, so a single rename replaces content and metadata together.
 */
export class LocalStorageAdapter implements StorageAdapter {
  private readonly queues = new Map<string, Promise<unknown>>();
  constructor(private readonly root: string) {}

  private file(key: string) {
    assertKey(key);
    return join(this.root, key + '.object');
  }
  private async read(key: string) {
    try {
      const raw = await readFile(this.file(key));
      const split = raw.indexOf(10);
      return { header: JSON.parse(raw.subarray(0, split).toString()) as Header, body: raw.subarray(split + 1) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
  /** Conditional writes need read-then-write on one key to be exclusive. */
  private exclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
    const run = (this.queues.get(key) ?? Promise.resolve()).then(task, task);
    const settled = run.catch(() => {}).then(() => {
      if (this.queues.get(key) === settled) this.queues.delete(key);
    });
    this.queues.set(key, settled);
    return run;
  }

  async get(key: string, range?: { offset: number; length: number }) {
    const found = await this.read(key);
    if (!found) return null;
    const body = range ? found.body.subarray(range.offset, range.offset + range.length) : found.body;
    return { key, ...found.header, body: new Uint8Array(body) };
  }
  async head(key: string) {
    let handle;
    try {
      handle = await open(this.file(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(65_536), 0, 65_536, 0);
      const line = buffer.subarray(0, bytesRead);
      return { key, ...(JSON.parse(line.subarray(0, line.indexOf(10)).toString()) as Header) };
    } finally {
      await handle.close();
    }
  }
  put(key: string, body: Uint8Array | string, options: PutOptions = {}) {
    const file = this.file(key);
    return this.exclusive(key, async () => {
      if (options.ifMatch !== undefined) {
        const current = await this.head(key);
        if ((current?.etag ?? null) !== options.ifMatch) throw new PreconditionFailed(key);
      }
      const bytes = Buffer.from(body as Uint8Array);
      const header: Header = {
        etag: createHash('md5').update(bytes).digest('hex'),
        size: bytes.length,
        contentType: options.contentType ?? 'application/octet-stream',
        summary: options.summary,
      };
      await mkdir(dirname(file), { recursive: true });
      const temporary = file + '.' + randomUUID() + '.tmp';
      await writeFile(temporary, Buffer.concat([Buffer.from(JSON.stringify(header) + '\n'), bytes]));
      await rename(temporary, file);
      return { etag: header.etag };
    });
  }
  delete(key: string) {
    const file = this.file(key);
    return this.exclusive(key, () => rm(file, { force: true }));
  }
  async list(prefix: string) {
    const names = await readdir(this.root, { recursive: true }).catch(() => [] as string[]);
    const keys = names
      .map((name) => name.replaceAll('\\', '/'))
      .filter((name) => name.endsWith('.object') && name.startsWith(prefix))
      .map((name) => name.slice(0, -'.object'.length))
      .sort();
    const found = await Promise.all(keys.map((key) => this.head(key)));
    return found.filter((object) => object !== null);
  }
}
