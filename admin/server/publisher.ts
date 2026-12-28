import { ApiError } from './errors';

/** Path → content, or null to delete. Paths are always generated under content/. */
export type FileChanges = Record<string, string | null>;
export type RemoteState =
  | { state: 'pending' }
  /** Checks passed; nothing is public until `release` runs. */
  | { state: 'ready' }
  | { state: 'released' }
  | { state: 'failed'; reason: string };

/**
 * Turns an approved snapshot into a static build. The current public version must
 * survive any failure before `release`.
 */
export interface Publisher {
  submit(jobId: string, title: string, changes: FileChanges): Promise<{ ref: string; url: string | null }>;
  poll(ref: string): Promise<RemoteState>;
  release(ref: string, title: string): Promise<void>;
  /** Discards a snapshot that will not be released. */
  abandon(ref: string): Promise<void>;
  /** Article ID → content hash as currently served to readers. */
  live(): Promise<Record<string, string>>;
}

/** An invalid or incomplete response must never be treated as an empty site. */
export function parseManifest(value: unknown): Record<string, string> {
  const articles = (value as { articles?: unknown } | null)?.articles;
  if (!Array.isArray(articles)) throw new ApiError(502, 'publish.site_unreachable');
  const entries = new Map<string, string>();
  for (const item of articles) {
    if (
      typeof item?.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.id) || item.id.length > 96 ||
      typeof item.contentHash !== 'string' || !/^[0-9a-f]{64}$/.test(item.contentHash) ||
      entries.has(item.id)
    ) throw new ApiError(502, 'publish.site_unreachable');
    entries.set(item.id, item.contentHash);
  }
  return Object.fromEntries(entries);
}
