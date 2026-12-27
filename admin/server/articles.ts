import {
  checkArticle,
  contentHash,
  type Document,
  DocumentError,
  type Issue,
  normalizeBody,
  parseDocument,
} from '../../news/document';
import { next, type Transition } from '../../news/lifecycle';
import { inspectMarkdown } from '../../news/markdown';
import { type Article, MAX_BODY_CHARS, type Status } from '../../news/schema';
import { hasErrors, referencedMedia, validateDocument } from '../../news/validate';
import type { Identity } from './auth';
import { ApiError } from './errors';
import type { LinkChecker } from './links';
import { PreconditionFailed, readJson, type StorageAdapter, writeJson } from './storage';

export type Published = {
  contentHash: string;
  path: string;
  slug: string;
  publishedAt: string;
  updatedAt: string;
  media: string[];
};
export type ArticleRecord = {
  article: Article;
  body: string;
  contentHash: string;
  /** Number of the newest revision, and when it was taken. */
  revision: number;
  revisionAt: string;
  savedAt: string;
  savedBy: string;
  approval: { by: string; at: string; contentHash: string } | null;
  published: Published | null;
  /** Every media ID any revision ever used. Restoring one must keep working. */
  mediaHistory: string[];
  validation: { at: string; issues: Issue[] } | null;
  lastError: string | null;
};
export type Stored = ArticleRecord & { etag: string };
/** Kept in object metadata, so the dashboard lists without reading a single body. */
export type ArticleSummary = Pick<
  Article,
  'id' | 'slug' | 'title' | 'category' | 'locale' | 'translationKey' | 'status' | 'aliases'
> & {
  savedAt: string;
  live: boolean;
  failed: boolean;
  /** Current and published media. */
  media: string[];
  origin: string | null;
};
export type Revision = {
  revision: number;
  at: string;
  by: string;
  reason: 'autosave' | 'save' | 'import' | 'restore' | 'submit';
  article: Article;
  body: string;
};
export type AuditEvent = { at: string; by: string; action: string; detail?: string };

/** Autosaves overwrite the draft; history keeps at most one of them per interval. */
const AUTOSAVE_REVISION_MS = 10 * 60_000;
const MAX_MEDIA = 60;

const recordKey = (id: string) => `articles/${id}.json`;
const revisionPrefix = (id: string) => `revisions/${id}/`;
export const originKey = (article: Article) =>
  article.origin ? [article.origin.tool, article.origin.artifactId, article.locale].join('|') : null;

function summarize(record: ArticleRecord): ArticleSummary {
  const { id, slug, title, category, locale, translationKey, status, aliases } = record.article;
  const live = record.published?.slug;
  return {
    id, slug, title, category, locale, translationKey, status,
    // The public address stays taken while a draft with another slug is pending.
    aliases: live && live !== slug && !aliases.includes(live) ? [...aliases, live] : aliases,
    savedAt: record.savedAt,
    live: record.published !== null,
    failed: record.lastError !== null,
    media: [...new Set([...mediaOf(record), ...(record.published?.media ?? [])])],
    origin: originKey(record.article),
  };
}
export const mediaOf = ({ article, body }: Document) => referencedMedia(article, inspectMarkdown(body));

export class ArticleService {
  constructor(
    private readonly storage: StorageAdapter,
    private readonly links: LinkChecker,
    private readonly now: () => Date,
  ) {}

  async audit(who: Identity, action: string, article?: string, detail?: string) {
    const at = this.now().toISOString();
    const event: AuditEvent = { at, by: who.id, action, detail };
    const suffix = crypto.randomUUID().slice(0, 8);
    await writeJson(
      this.storage,
      `audit/${article ?? '_'}/${at.replace(/[:.]/g, '-')}-${suffix}.json`,
      event,
      { summary: event },
    );
  }

  async list(): Promise<ArticleSummary[]> {
    const objects = await this.storage.list('articles/');
    return objects
      .map((object) => object.summary as ArticleSummary)
      .sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
  }

  async get(id: string): Promise<Stored> {
    const found = await readJson<ArticleRecord>(this.storage, recordKey(id));
    if (!found) throw new ApiError(404, 'article.not_found');
    return { ...found.value, etag: found.etag };
  }

  /** `etag: null` means create. Every write is conditional on what the caller last read. */
  async write(record: ArticleRecord, etag: string | null): Promise<Stored> {
    const { etag: _etag, ...value } = record as Stored;
    const summary = summarize(value);
    if (summary.media.length > MAX_MEDIA) throw new ApiError(422, 'article.too_much_media');
    try {
      const saved = await writeJson(this.storage, recordKey(record.article.id), value, { ifMatch: etag, summary });
      return { ...value, etag: saved.etag };
    } catch (error) {
      if (error instanceof PreconditionFailed) throw new ApiError(409, etag === null ? 'article.exists' : 'article.conflict');
      throw error;
    }
  }

  private async snapshot(record: ArticleRecord, reason: Revision['reason']) {
    const { article, body, revision, revisionAt: at, savedBy: by } = record;
    const value: Revision = { revision, at, by, reason, article, body };
    // The hash suffix keeps a losing concurrent save instead of overwriting it.
    const key = revisionPrefix(article.id) + String(revision).padStart(6, '0') + '-' + record.contentHash.slice(0, 8) + '.json';
    await writeJson(this.storage, key, value, { summary: { revision, at, by, reason, title: article.title } });
  }

  private check(input: unknown, body: unknown): Document {
    if (typeof body !== 'string' || body.length > MAX_BODY_CHARS) throw new ApiError(422, 'body.invalid');
    try {
      return { article: checkArticle(input, 'draft'), body: normalizeBody(body) };
    } catch (error) {
      if (error instanceof DocumentError) throw new ApiError(422, 'article.invalid', { issues: error.issues });
      throw error;
    }
  }

  async create(who: Identity, input: unknown, body: unknown, reason: Revision['reason'] = 'save') {
    const doc = this.check(input, body);
    const at = this.now().toISOString();
    const article: Article = {
      ...doc.article, status: 'draft', createdAt: at, updatedAt: at, publishedAt: null, aliases: [],
    };
    const record: ArticleRecord = {
      article, body: doc.body, contentHash: await contentHash({ article, body: doc.body }),
      revision: 1, revisionAt: at, savedAt: at, savedBy: who.id,
      approval: null, published: null, mediaHistory: mediaOf(doc), validation: null, lastError: null,
    };
    const saved = await this.write(record, null);
    await this.snapshot(record, reason);
    await this.audit(who, reason === 'import' ? 'import' : 'create', article.id);
    return saved;
  }

  /** Registers a finished document from a tool. The result is always a draft. */
  async import(who: Identity, markdown: string): Promise<{ saved: Stored; created: boolean }> {
    let doc: Document;
    try {
      doc = parseDocument(markdown);
    } catch (error) {
      if (error instanceof DocumentError) throw new ApiError(422, 'article.invalid', { issues: error.issues });
      throw error;
    }
    if (doc.article.status !== 'draft') throw new ApiError(422, 'import.not_draft');
    const existing = await readJson<ArticleRecord>(this.storage, recordKey(doc.article.id));
    if (existing) {
      // A retry of the same document is a success, not a second article.
      if (await this.sameContent(existing.value, doc)) return { saved: { ...existing.value, etag: existing.etag }, created: false };
      throw new ApiError(409, 'article.exists', { detail: doc.article.id });
    }
    const key = originKey(doc.article);
    const twin = key && (await this.list()).find((other) => other.origin === key);
    if (twin) throw new ApiError(409, 'article.artifact_exists', { detail: twin.id });
    return { saved: await this.create(who, doc.article, doc.body, 'import'), created: true };
  }
  private async sameContent(record: ArticleRecord, doc: Document) {
    const article = { ...doc.article, createdAt: record.article.createdAt };
    return (await contentHash({ article, body: doc.body })) === record.contentHash;
  }

  async save(
    who: Identity,
    id: string,
    etag: string,
    input: unknown,
    body: unknown,
    reason: Revision['reason'],
  ): Promise<Stored> {
    const current = await this.get(id);
    if (current.etag !== etag) throw new ApiError(409, 'article.conflict');
    const doc = this.check(input, body);
    if (doc.article.id !== id) throw new ApiError(422, 'article.id_changed');
    if (current.published && doc.article.locale !== current.article.locale) throw new ApiError(422, 'article.locale_changed');
    const at = this.now().toISOString();
    const article: Article = {
      ...doc.article,
      // The server owns workflow fields; a client cannot set them.
      createdAt: current.article.createdAt,
      publishedAt: current.article.publishedAt,
      aliases: current.article.aliases,
      updatedAt: at,
      status: current.article.status,
    };
    const hash = await contentHash({ article, body: doc.body });
    const changed = hash !== current.contentHash;
    if (!changed && (reason === 'autosave' || current.revisionAt === current.savedAt)) return current;
    if (changed) article.status = this.move(current.article.status, 'edit');
    const due =
      reason !== 'autosave' || Date.parse(at) - Date.parse(current.revisionAt) >= AUTOSAVE_REVISION_MS;
    const record: ArticleRecord = {
      ...current,
      article, body: doc.body, contentHash: hash,
      savedAt: at, savedBy: who.id,
      revision: current.revision + (due ? 1 : 0),
      revisionAt: due ? at : current.revisionAt,
      approval: changed ? null : current.approval,
      validation: changed ? null : current.validation,
      lastError: changed ? null : current.lastError,
      mediaHistory: [...new Set([...current.mediaHistory, ...mediaOf(doc)])],
    };
    if (due) await this.snapshot(record, reason);
    return this.write(record, etag);
  }

  private move(status: Status, action: Transition): Status {
    const to = next(status, action);
    if (!to) throw new ApiError(409, 'article.wrong_state', { detail: `${action} from ${status}` });
    return to;
  }

  async validate(doc: Document, options: { links: boolean }): Promise<Issue[]> {
    const [articles, media] = await Promise.all([this.list(), this.storage.list('media-meta/')]);
    const known = new Map(
      media
        .map((object) => object.summary as { id: string; contentType: string; trashedAt: string | null })
        .filter((item) => !item.trashedAt)
        .map((item) => [item.id, item]),
    );
    const issues = validateDocument(doc, {
      now: this.now(), others: articles, media: (id) => known.get(id),
    });
    if (options.links) {
      const urls = new Set([...doc.article.sources.map((s) => s.url), ...inspectMarkdown(doc.body).links]);
      issues.push(...(await this.links.check([...urls])));
    }
    return issues;
  }

  async submit(who: Identity, id: string, etag: string) {
    const current = await this.expect(id, etag);
    const status = this.move(current.article.status, 'submit');
    const issues = await this.validate(current, { links: true });
    const at = this.now().toISOString();
    const passed = !hasErrors(issues);
    const record: ArticleRecord = {
      ...current,
      article: { ...current.article, status: passed ? status : 'draft' },
      validation: { at, issues },
      ...(passed && current.savedAt !== current.revisionAt
        ? { revision: current.revision + 1, revisionAt: at, savedAt: at }
        : {}),
    };
    if (record.revision !== current.revision) await this.snapshot(record, 'submit');
    const saved = await this.write(record, etag);
    if (passed) await this.audit(who, 'submit', id);
    return saved;
  }

  async approve(who: Identity, id: string, etag: string, input: { contentHash?: unknown; sourcesConfirmed?: unknown }) {
    if (who.role !== 'admin') throw new ApiError(403, 'auth.forbidden');
    const current = await this.expect(id, etag);
    const status = this.move(current.article.status, 'approve');
    if (input.contentHash !== current.contentHash) throw new ApiError(409, 'article.conflict');
    if (current.article.sources.length && input.sourcesConfirmed !== true)
      throw new ApiError(422, 'sources.unconfirmed');
    const saved = await this.write(
      {
        ...current,
        article: { ...current.article, status },
        approval: { by: who.id, at: this.now().toISOString(), contentHash: current.contentHash },
      },
      etag,
    );
    await this.audit(who, 'approve', id, current.contentHash);
    return saved;
  }

  async sendBack(who: Identity, id: string, etag: string) {
    const current = await this.expect(id, etag);
    const status = this.move(current.article.status, 'return');
    const saved = await this.write({ ...current, article: { ...current.article, status }, approval: null }, etag);
    await this.audit(who, 'return', id);
    return saved;
  }

  private async expect(id: string, etag: string) {
    const current = await this.get(id);
    if (current.etag !== etag) throw new ApiError(409, 'article.conflict');
    return current;
  }

  async history(id: string) {
    const [revisions, events] = await Promise.all([
      this.storage.list(revisionPrefix(id)),
      this.storage.list(`audit/${id}/`),
    ]);
    return {
      revisions: revisions
        .map((object) => ({ ...(object.summary as Omit<Revision, 'article' | 'body'> & { title: string }), key: object.key.split('/').at(-1)!.replace('.json', '') }))
        .reverse(),
      events: events.map((object) => object.summary as AuditEvent).reverse(),
    };
  }
  async revision(id: string, key: string): Promise<Revision> {
    if (!/^\d{6}-[0-9a-f]{8}$/.test(key)) throw new ApiError(404, 'revision.not_found');
    const found = await readJson<Revision>(this.storage, revisionPrefix(id) + key + '.json');
    if (!found) throw new ApiError(404, 'revision.not_found');
    return found.value;
  }
  async restore(who: Identity, id: string, etag: string, key: string) {
    const { article, body } = await this.revision(id, key);
    const saved = await this.save(who, id, etag, article, body, 'restore');
    await this.audit(who, 'restore', id, key);
    return saved;
  }

  /** Only drafts that never went public can disappear; everything else is archived. */
  async remove(who: Identity, id: string, etag: string) {
    const current = await this.expect(id, etag);
    if (current.published || current.article.status === 'publishing') throw new ApiError(409, 'article.published');
    for (const object of await this.storage.list(revisionPrefix(id))) await this.storage.delete(object.key);
    await this.storage.delete(recordKey(id));
    await this.audit(who, 'delete', id);
  }
}
