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

export function parseManifest(value: unknown): Record<string, string> {
  const articles = (value as { articles?: unknown } | null)?.articles;
  if (!Array.isArray(articles)) return {};
  return Object.fromEntries(
    articles
      .filter((item) => typeof item?.id === 'string' && typeof item?.contentHash === 'string')
      .map((item) => [item.id, item.contentHash]),
  );
}
