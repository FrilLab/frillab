import type { Issue } from '../../news/document';
import type { Article } from '../../news/schema';
import type { Purpose } from '../../news/media/policy';
import type { Session } from '../server/app';
import type { ArticleSummary, AuditEvent, Revision, RevisionInfo, Stored as StoredArticle } from '../server/articles';
import type { MediaFilter, MediaRecord, MediaUsage } from '../server/media';
import type { PublishJob } from '../server/publishing';
import type { Role, User } from '../server/users';

export type { ArticleSummary, AuditEvent, MediaRecord, MediaUsage, PublishJob, Revision, RevisionInfo, Role, Session, User };
export type Stored = StoredArticle & { job?: PublishJob | null };
export type Page<T> = { items: T[]; more: boolean };
export type LibraryItem = MediaRecord & { used: boolean };
export type Library = Page<LibraryItem> & { usage: MediaUsage | null };
export type ArticleQuery = { q?: string; status?: string; category?: string; topic?: string; page?: number };

const search = (values: Record<string, string | number | undefined>) => {
  const query = new URLSearchParams(Object.entries(values).flatMap(([key, value]) => (value ? [[key, String(value)]] : [])));
  return query.size ? '?' + query : '';
};

export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail?: string,
    readonly issues: Issue[] = [],
  ) {
    super(code);
  }
}
const base = '/admin/api';
export const exportFile = (id: string) => `${base}/articles/${id}/export`;
export const mediaFile = (id: string) => `${base}/media/${id}/file`;

function failure(status: number, payload: unknown) {
  const error = (payload as { error?: { code?: string; detail?: string; issues?: Issue[] } } | null)?.error;
  // Cloudflare Access answers an expired session with its own page, not JSON.
  return new RequestError(status, error?.code ?? (status === 401 || status === 403 ? 'auth.required' : 'server.error'), error?.detail, error?.issues);
}

async function call<T>(method: string, path: string, options: { body?: unknown; etag?: string; key?: string } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(base + path, {
      method,
      redirect: 'manual',
      headers: {
        'x-frillab-admin': '1',
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(options.etag ? { 'if-match': `"${options.etag}"` } : {}),
        ...(options.key ? { 'idempotency-key': options.key } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new RequestError(0, 'network.offline');
  }
  if (response.type === 'opaqueredirect') throw new RequestError(401, 'auth.required');
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw failure(response.status, payload);
  return payload as T;
}

export const api = {
  session: () => call<Session>('GET', '/session'),
  login: (key: string, user: string) => call('POST', '/session', { body: { key, user } }),
  logout: () => call('DELETE', '/session'),
  articles: (query: ArticleQuery) => call<Page<ArticleSummary> & { approved: string[]; job: PublishJob | null }>('GET', '/articles' + search(query)),
  article: (id: string) => call<Stored>('GET', '/articles/' + id),
  create: (article: Article, body: string) => call<Stored>('POST', '/articles', { body: { article, body } }),
  save: (id: string, etag: string, article: Article, body: string, autosave: boolean) =>
    call<Stored>('PUT', '/articles/' + id, { etag, body: { article, body, autosave } }),
  /** Deletes whatever version is there now: the person has confirmed that all of it should go. */
  removeLatest: async (id: string) => {
    const { etag } = await call<Stored>('GET', '/articles/' + id);
    await call('DELETE', '/articles/' + id, { etag });
  },
  import: (markdown: string) => call<{ id: string; issues: Issue[] }>('POST', '/articles/import', { body: { markdown } }),
  submit: (id: string, etag: string) => call<Stored>('POST', `/articles/${id}/submit`, { etag }),
  approve: (id: string, etag: string, contentHash: string, sourcesConfirmed: boolean) =>
    call<Stored>('POST', `/articles/${id}/approve`, { etag, body: { contentHash, sourcesConfirmed } }),
  sendBack: (id: string, etag: string, note?: string) => call<Stored>('POST', `/articles/${id}/return`, { etag, body: { note } }),
  history: (id: string) => call<{ revisions: RevisionInfo[]; events: AuditEvent[] }>('GET', `/articles/${id}/history`),
  revision: (id: string, key: string) => call<Revision>('GET', `/articles/${id}/history/${key}`),
  restore: (id: string, etag: string, key: string) => call<Stored>('POST', `/articles/${id}/history/${key}`, { etag }),
  publish: (ids: string[], action: 'publish' | 'archive' | 'delete', key: string) => call<PublishJob>('POST', '/publish', { body: { ids, action }, key }),
  jobs: (page: number) => call<Page<PublishJob>>('GET', '/publish' + search({ page })),
  refreshJob: (id: string) => call<PublishJob>('POST', `/publish/${id}/refresh`),
  cancelJob: (id: string) => call<PublishJob>('POST', `/publish/${id}/cancel`),
  media: (query: Partial<MediaFilter> & { usage?: 1 } = {}) => call<Library>('GET', '/media' + search(query)),
  setAlt: (id: string, alt: string) => call<MediaRecord>('PATCH', '/media/' + id, { body: { alt } }),
  trash: (id: string) => call<MediaRecord>('POST', `/media/${id}/trash`),
  untrash: (id: string) => call<MediaRecord>('POST', `/media/${id}/restore`),
  removeMedia: (id: string, history: boolean) => call('DELETE', `/media/${id}${history ? '?history=include' : ''}`),
  users: () => call<{ items: User[] }>('GET', '/users'),
  addUser: (name: string, role: Role) => call<User>('POST', '/users', { body: { name, role } }),
  updateUser: (id: string, change: { role?: Role; active?: boolean }) => call<User>('PATCH', '/users/' + id, { body: change }),
};

/** XMLHttpRequest, because fetch cannot report upload progress. */
export function uploadMedia(
  bytes: Blob,
  params: { purpose: Purpose; name: string; alt?: string; thumb?: string; sourceHash?: string; sourceBytes: number; reason?: string },
  options: { signal: AbortSignal; onProgress?: (ratio: number) => void },
): Promise<{ media: MediaRecord; duplicate: boolean }> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined) query.set(key, String(value));
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', `${base}/media?${query}`);
    request.responseType = 'json';
    request.setRequestHeader('x-frillab-admin', '1');
    request.setRequestHeader('content-type', 'application/octet-stream');
    request.upload.onprogress = (e) => e.lengthComputable && options.onProgress?.(e.loaded / e.total);
    request.onload = () => (request.status < 300 && request.response ? resolve(request.response) : reject(failure(request.status, request.response)));
    request.onerror = () => reject(new RequestError(0, 'network.offline'));
    request.onabort = () => reject(new DOMException('Cancelled', 'AbortError'));
    options.signal.addEventListener('abort', () => request.abort(), { once: true });
    if (options.signal.aborted) return reject(new DOMException('Cancelled', 'AbortError'));
    request.send(bytes);
  });
}
