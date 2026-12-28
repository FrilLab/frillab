import {
  checkArticle,
  contentHash,
  type Document,
  DocumentError,
  type Issue,
  migrate,
  normalizeBody,
  parseDocument,
  serializeDocument,
} from '../../news/document';
import { next } from '../../news/lifecycle';
import { inspectMarkdown } from '../../news/markdown';
import { type Article, MAX_BODY_CHARS, type Status } from '../../news/schema';
import { hasErrors, type Neighbour, normalizeTitle, referencedMedia, validateDocument } from '../../news/validate';
import { audit, type Database, paged, postAt, type Statement, violates } from './db';
import { ApiError } from './errors';
import type { LinkChecker } from './links';
import type { ObjectStore } from './storage';
import { type Action, actionsFor, canRead, demand, type Identity } from './users';

export type Stored = {
  article: Article;
  body: string;
  contentHash: string;
  /** Names the exact state that was read. Every write must send it back. */
  etag: string;
  revision: number;
  savedAt: string;
  author: string;
  /** What the signed-in person may do right now. */
  actions: Action[];
  published: { slug: string; contentHash: string } | null;
  validation: { at: string; issues: Issue[] } | null;
  reviewNote: string | null;
  translations: { id: string; locale: Article['locale'] }[];
};
export type ArticleSummary = Pick<Article, 'id' | 'slug' | 'title' | 'category' | 'locale' | 'status'> & {
  topic: Article['topic'] | null;
  savedAt: string;
  author: string;
  live: boolean;
  /** How the signed-in person may delete it now. A public article is withdrawn from the site first. */
  removal: 'delete' | 'withdraw' | null;
};
export type ArticleFilter = { status?: string; category?: string; topic?: string; query?: string; page: number };
export type Reason = 'autosave' | 'save' | 'import' | 'restore' | 'conflict';
export type RevisionInfo = { id: string; revision: number; at: string; by: string; reason: Reason; title: string };
export type Revision = Document & { id: string };
export type AuditEvent = { at: string; by: string; action: string; detail: string | null };

export type PostRow = {
  id: string;
  version: number;
  status: Status;
  author_id: string;
  author: string;
  slug: string;
  language: Article['locale'];
  current_revision_id: string;
  published_revision_id: string | null;
  published_slug: string | null;
  published_at: string | null;
  published_hash: string | null;
  validation: string | null;
  review_note: string | null;
  created_at: string;
  updated_at: string;
  aliases: string;
  meta: string;
  content_key: string;
  content_hash: string;
  revision_number: number;
  reason: Reason;
  revised_by: string;
  revised_at: string;
};
export type Linkable = Pick<Article, 'id' | 'title' | 'locale' | 'translationKey'>;
export type Loaded = { row: PostRow; article: Article; body: string };

/** Quick autosaves replace each other, so a revision marks a pause instead of a keystroke. */
const AUTOSAVE_REVISION_MS = 10 * 60_000;
const MAX_MEDIA = 60;
const PAGE_SIZE = 20;
const contentKey = (post: string, revision: string) => `content/posts/${post}/revisions/${revision}.md`;
export const NAME = 'COALESCE(u.email, u.identity_subject)';

export const originKey = (article: Article) =>
  article.origin ? [article.origin.tool, article.origin.artifactId, article.locale].join('|') : null;
const mediaOf = ({ article, body }: Document) => referencedMedia(article, inspectMarkdown(body));
/** The part of an article a revision fixes. Workflow fields live in columns, where the server alone sets them. */
const metaOf = (article: Article) => {
  const { status: _s, createdAt: _c, updatedAt: _u, publishedAt: _p, aliases: _a, ...meta } = article;
  return JSON.stringify(meta);
};
const articleOf = (row: PostRow) =>
  ({
    ...migrate(JSON.parse(row.meta)),
    status: row.status, createdAt: row.created_at, updatedAt: row.updated_at, publishedAt: row.published_at, aliases: JSON.parse(row.aliases),
  }) as Article;
const targetOf = (row: PostRow) => ({ authorId: row.author_id, status: row.status, live: row.published_revision_id !== null });

export class ArticleService {
  constructor(
    private readonly db: Database,
    private readonly store: ObjectStore,
    private readonly links: LinkChecker,
    private readonly now: () => Date,
  ) {}

  /** Lists from metadata alone. No text is read, however many articles there are. */
  async list(who: Identity, { status, category, topic, query, page }: ArticleFilter) {
    const where: string[] = [];
    const values: unknown[] = [];
    const add = (sql: string, ...bound: unknown[]) => (where.push(sql), values.push(...bound));
    if (who.role === 'author') add('p.author_id = ?', who.id);
    if (status) add('p.status = ?', status);
    if (category) add('p.category = ?', category);
    if (topic) add('p.topic = ?', topic);
    const words = query?.trim().slice(0, 100);
    if (words) add("p.title LIKE ? ESCAPE '\\'", `%${words.replace(/[\\%_]/g, '\\$&')}%`);
    const { results } = await this.db
      .prepare(
        `SELECT p.id, p.slug, p.title, p.category, p.topic, p.language AS locale, p.status, p.updated_at AS savedAt, ${NAME} AS author,
           p.published_revision_id IS NOT NULL AS live, p.author_id AS authorId
         FROM posts p JOIN users u ON u.id = p.author_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
         ORDER BY p.updated_at DESC, p.id LIMIT ? OFFSET ?`,
      )
      .bind(...values, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE)
      .all<Omit<ArticleSummary, 'live' | 'removal'> & { live: number; authorId: string }>();
    return paged(results.map(({ authorId, ...row }): ArticleSummary => {
      const live = Boolean(row.live);
      const actions = actionsFor(who, { authorId, status: row.status, live });
      return { ...row, live, removal: actions.includes('delete') ? 'delete' : actions.includes('archive') ? 'withdraw' : null };
    }), PAGE_SIZE);
  }
  /**
   * Articles this one can be linked to as the same story in another language: the latest ones without
   * a version in its language, and whatever it is linked to now. Linking takes over their `translationKey`.
   */
  async linkable(who: Identity, id: string, locale: string, key: string): Promise<Linkable[]> {
    const author = who.role === 'author' ? who.id : null;
    const { results } = await this.db
      .prepare(
        `SELECT p.id, p.title, p.language AS locale, p.translation_key AS translationKey FROM posts p
         WHERE p.id <> ?1 AND p.language <> ?2 AND (?4 IS NULL OR p.author_id = ?4) AND (p.translation_key = ?3 OR (
           p.id IN (SELECT id FROM posts WHERE ?4 IS NULL OR author_id = ?4 ORDER BY updated_at DESC LIMIT 100)
           AND NOT EXISTS (SELECT 1 FROM posts o WHERE o.translation_key = p.translation_key AND o.language = ?2 AND o.id <> ?1)))
         ORDER BY p.updated_at DESC, p.id`,
      )
      .bind(id, locale, key, author)
      .all<Linkable>();
    return results;
  }
  /** Articles that can go out together. */
  async approved(): Promise<string[]> {
    const { results } = await this.db.prepare("SELECT id FROM posts WHERE status = 'approved' ORDER BY updated_at LIMIT 50").all<{ id: string }>();
    return results.map((row) => row.id);
  }

  private row(id: string) {
    return this.db
      .prepare(
        `SELECT p.*, ${NAME} AS author, r.meta, r.content_key, r.content_hash, r.revision_number, r.reason,
           r.created_by AS revised_by, r.created_at AS revised_at, live.content_hash AS published_hash,
           (SELECT json_group_array(a.slug) FROM post_aliases a WHERE a.post_id = p.id AND a.slug <> p.slug) AS aliases
         FROM posts p JOIN post_revisions r ON r.id = p.current_revision_id JOIN users u ON u.id = p.author_id
         LEFT JOIN post_revisions live ON live.id = p.published_revision_id WHERE p.id = ?`,
      )
      .bind(id)
      .first<PostRow>();
  }
  async load(id: string): Promise<Loaded> {
    // A replaced autosave can vanish between the two reads. The second attempt sees its successor.
    for (let attempt = 0; attempt < 2; attempt++) {
      const row = await this.row(id);
      if (!row) throw new ApiError(404, 'article.not_found');
      const bytes = await this.store.read(row.content_key);
      if (!bytes) continue;
      return { row, article: articleOf(row), body: new TextDecoder().decode(bytes) };
    }
    throw new Error(`The text of article ${id} is missing from storage`);
  }
  /** An article of someone else looks the same as a missing one. */
  private async open(who: Identity, id: string): Promise<Loaded> {
    const loaded = await this.load(id);
    if (!canRead(who, loaded.row.author_id)) throw new ApiError(404, 'article.not_found');
    return loaded;
  }
  private async expect(who: Identity, id: string, etag: string, action: Action) {
    const loaded = await this.open(who, id);
    demand(who, action, targetOf(loaded.row));
    if (String(loaded.row.version) !== etag) throw new ApiError(409, 'article.conflict');
    return loaded;
  }

  private async view(who: Identity, { row, article, body }: Loaded): Promise<Stored> {
    const { results } = await this.db
      .prepare('SELECT id, language AS locale FROM posts WHERE translation_key = ? AND id <> ?')
      .bind(article.translationKey, row.id)
      .all<Stored['translations'][number]>();
    return {
      article, body, contentHash: row.content_hash, etag: String(row.version), revision: row.revision_number,
      savedAt: row.updated_at, author: row.author, actions: actionsFor(who, targetOf(row)),
      published: row.published_revision_id ? { slug: row.published_slug!, contentHash: row.published_hash! } : null,
      validation: row.validation ? JSON.parse(row.validation) : null,
      reviewNote: row.review_note, translations: results,
    };
  }
  async get(who: Identity, id: string) {
    return this.view(who, await this.open(who, id));
  }

  /** The state after a write. The text is known already, so storage is not read again. */
  private async written(who: Identity, id: string, hash: string, body: string) {
    const row = await this.row(id);
    return row?.content_hash === hash ? this.view(who, { row, article: articleOf(row), body }) : this.get(who, id);
  }

  private check(input: unknown, body: unknown): Document {
    if (typeof body !== 'string' || body.length > MAX_BODY_CHARS) throw new ApiError(422, 'body.invalid');
    try {
      const doc = { article: checkArticle(input, 'draft'), body: normalizeBody(body) };
      if (mediaOf(doc).length > MAX_MEDIA) throw new ApiError(422, 'article.too_much_media');
      return doc;
    } catch (error) {
      if (error instanceof DocumentError) throw new ApiError(422, 'article.invalid', { issues: error.issues });
      throw error;
    }
  }

  /** Stores the text first and returns the statements that make it a revision. */
  private async revise(who: Identity, doc: Document, hash: string, reason: Reason, at: string, post: string | { sql: string; values: unknown[] }) {
    const id = crypto.randomUUID();
    const key = contentKey(doc.article.id, id);
    await this.store.write(key, doc.body, 'text/markdown; charset=utf-8');
    const { sql, values } = typeof post === 'string' ? { sql: '?', values: [post] } : post;
    const statements: Statement[] = [
      this.db
        .prepare(
          `INSERT INTO post_revisions (id, post_id, revision_number, reason, meta, content_key, content_hash, created_by, created_at)
           VALUES (?, ${sql}, (SELECT COALESCE(MAX(revision_number), 0) + 1 FROM post_revisions WHERE post_id = ?), ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, ...values, doc.article.id, reason, metaOf(doc.article), key, hash, who.id, at),
      this.db.prepare('INSERT INTO revision_media (media_id, revision_id) SELECT value, ? FROM json_each(?)').bind(id, JSON.stringify(mediaOf(doc))),
      this.store.keep(key),
    ];
    return { id, statements };
  }
  private columns(article: Article) {
    return {
      slug: article.slug, title: article.title, title_key: normalizeTitle(article.title), description: article.description,
      category: article.category, topic: article.topic ?? null, language: article.locale, translation_key: article.translationKey, origin_key: originKey(article),
    };
  }

  async create(who: Identity, input: unknown, body: unknown, reason: Reason = 'save') {
    return this.insert(who, this.check(input, body), reason);
  }

  /** `published` adds the statements that show an article of the old site, in the same transaction. */
  private async insert(who: Identity, doc: Document, reason: Reason, published?: (revision: string) => Promise<Statement[]>) {
    const at = this.now().toISOString();
    const { article } = doc;
    const hash = await contentHash(doc);
    const revision = await this.revise(who, doc, hash, reason, at, article.id);
    const columns = {
      id: article.id, status: published ? 'published' : 'draft', author_id: who.id, ...this.columns(article),
      current_revision_id: revision.id, created_at: published ? article.createdAt : at, updated_at: at,
      ...(published ? { published_revision_id: revision.id, published_slug: article.slug, published_at: article.publishedAt } : {}),
    };
    const names = Object.keys(columns);
    const extra = (await published?.(revision.id)) ?? [];
    try {
      await this.db.batch([
        this.db.prepare(`INSERT INTO posts (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).bind(...Object.values(columns)),
        ...revision.statements,
        this.db
          .prepare('INSERT INTO post_aliases (language, slug, post_id) SELECT ?, value, ? FROM json_each(?)')
          .bind(article.locale, article.id, JSON.stringify(published ? article.aliases : [])),
        audit(this.db, at, who.id, reason === 'import' ? 'import' : 'create', 'post', article.id, published ? 'published' : null),
        ...extra,
      ]);
    } catch (error) {
      if (violates(error, 'posts.id')) {
        // The answer to an earlier, identical request was lost. Repeating it changes nothing.
        const existing = await this.row(article.id);
        if (existing?.author_id === who.id && existing.content_hash === hash) return this.get(who, article.id);
        throw new ApiError(409, 'article.exists', { detail: article.id });
      }
      if (violates(error, 'posts.origin_key')) throw new ApiError(409, 'article.artifact_exists', { detail: article.origin?.artifactId });
      if (violates(error, 'posts.published_slug') || violates(error, 'post_aliases.slug')) throw new ApiError(409, 'slug.conflict');
      throw error;
    }
    return this.written(who, article.id, hash, doc.body);
  }

  /**
   * Registers a finished document. Frontmatter is input here and nothing more: it is
   * validated, copied to the database, and the database is authoritative from then on.
   * Tools and people import drafts. Only the migration command passes `publish`, for
   * articles the site already served from files.
   */
  async import(who: Identity, markdown: string, publish?: (doc: Document, revision: string) => Promise<Statement[]>): Promise<{ saved: Stored; created: boolean }> {
    let doc: Document;
    try {
      doc = parseDocument(markdown);
    } catch (error) {
      if (error instanceof DocumentError) throw new ApiError(422, 'article.invalid', { issues: error.issues });
      throw error;
    }
    doc = { ...doc, ...this.check(doc.article, doc.body) };
    const { article } = doc;
    const live = publish && article.status === 'published' && article.publishedAt !== null;
    if (article.status !== 'draft' && !live) throw new ApiError(422, 'import.not_draft');
    const hash = await contentHash(doc);
    const existing = await this.row(article.id);
    if (existing) {
      // A retry of the same document is a success, not a second article.
      if (existing.content_hash === hash && (existing.author_id === who.id || who.role === 'admin')) return { saved: await this.get(who, article.id), created: false };
      throw new ApiError(409, 'article.exists', { detail: article.id });
    }
    if (live) {
      const issues = await this.validate(doc, { links: false });
      if (hasErrors(issues)) throw new ApiError(422, 'article.invalid', { issues, detail: article.id });
    }
    return { saved: await this.insert(who, doc, 'import', live ? (revision) => publish(doc, revision) : undefined), created: true };
  }

  async save(who: Identity, id: string, etag: string, input: unknown, body: unknown, reason: Reason): Promise<Stored> {
    const current = await this.open(who, id);
    const { row } = current;
    demand(who, 'edit', targetOf(row));
    const doc = this.check(input, body);
    if (doc.article.id !== id) throw new ApiError(422, 'article.id_changed');
    if (row.published_revision_id && doc.article.locale !== row.language) throw new ApiError(422, 'article.locale_changed');
    const hash = await contentHash(doc);
    if (hash === row.content_hash) {
      // Nothing to store, also when a repeated request arrives after its first answer was lost.
      if (reason !== 'autosave' && row.reason === 'autosave') await this.settle(row).run();
      return this.view(who, { ...current, row: { ...row, reason: 'save' } });
    }
    if (String(row.version) !== etag) return this.conflict(who, doc, hash);

    const at = this.now().toISOString();
    const replace =
      reason === 'autosave' && row.reason === 'autosave' && row.status === 'draft' && row.revised_by === who.id &&
      row.current_revision_id !== row.published_revision_id && Date.parse(at) - Date.parse(row.revised_at) < AUTOSAVE_REVISION_MS;
    // A series of autosaves keeps the time it began, so a long session still leaves regular revisions.
    const revision = await this.revise(who, doc, hash, reason, replace ? row.revised_at : at, postAt(id, row.version));
    const columns = {
      ...this.columns(doc.article), status: next(row.status, 'edit')!, current_revision_id: revision.id, updated_at: at,
      validation: null, version: row.version + 1,
      ...(row.status === 'draft' ? {} : { review_note: null }),
    };
    try {
      await this.db.batch([
        ...(replace
          ? [this.db.prepare('DELETE FROM post_revisions WHERE id = ?').bind(row.current_revision_id), this.store.loose(row.content_key)]
          : []),
        // First statement that depends on the version: a stale save undoes the whole batch.
        ...revision.statements,
        this.db.prepare(`UPDATE posts SET ${Object.keys(columns).map((name) => name + ' = ?').join(', ')} WHERE id = ?`).bind(...Object.values(columns), id),
        ...(reason === 'restore' ? [audit(this.db, at, who.id, 'restore', 'post', id)] : []),
      ]);
    } catch (error) {
      if (violates(error, 'post_revisions.post_id')) return this.conflict(who, doc, hash);
      if (violates(error, 'posts.origin_key')) throw new ApiError(409, 'article.artifact_exists');
      throw error;
    }
    return this.written(who, id, hash, doc.body);
  }

  /** Refuses a stale save, but files its text in the history first, so neither version is lost. */
  private async conflict(who: Identity, doc: Document, hash: string): Promise<Stored> {
    const { id } = doc.article;
    const row = await this.row(id);
    if (row?.content_hash === hash) return this.get(who, id);
    const known = await this.db.prepare('SELECT 1 AS known FROM post_revisions WHERE post_id = ? AND content_hash = ?').bind(id, hash).first();
    if (row && !known) {
      const { statements } = await this.revise(who, doc, hash, 'conflict', this.now().toISOString(), id);
      await this.db.batch(statements);
    }
    throw new ApiError(409, 'article.conflict');
  }

  /** Stops later autosaves from replacing the current revision. */
  private settle(row: PostRow) {
    return this.db.prepare("UPDATE post_revisions SET reason = 'save' WHERE id = ? AND reason = 'autosave'").bind(row.current_revision_id);
  }

  async validate(doc: Document, options: { links: boolean }): Promise<Issue[]> {
    const { article } = doc;
    const [neighbours, media] = await Promise.all([this.neighbours(article), this.known(mediaOf(doc))]);
    const issues = validateDocument(doc, { now: this.now(), others: neighbours, media: (id) => media.get(id) });
    if (options.links) {
      const urls = new Set([...article.sources.map((s) => s.url), ...inspectMarkdown(doc.body).links]);
      issues.push(...(await this.links.check([...urls])));
    }
    return issues;
  }
  /** Only the articles that could clash, each found through an index. */
  private async neighbours({ id, locale, slug, translationKey, title }: Article): Promise<Neighbour[]> {
    const { results } = await this.db
      .prepare(
        `SELECT p.id, p.slug, p.language AS locale, p.translation_key AS translationKey, p.category, p.topic, p.title, p.published_slug AS publicSlug,
           (SELECT json_group_array(a.slug) FROM post_aliases a WHERE a.post_id = p.id) AS aliases
         FROM posts p WHERE p.id <> ?1 AND p.id IN (
           SELECT id FROM posts WHERE language = ?2 AND slug = ?3
           UNION SELECT id FROM posts WHERE language = ?2 AND published_slug = ?3
           UNION SELECT post_id FROM post_aliases WHERE language = ?2 AND slug = ?3
           UNION SELECT id FROM posts WHERE translation_key = ?4
           UNION SELECT id FROM posts WHERE language = ?2 AND title_key = ?5)`,
      )
      .bind(id, locale, slug, translationKey, normalizeTitle(title))
      .all<Omit<Neighbour, 'aliases' | 'topic'> & { topic: Article['topic'] | null; aliases: string; publicSlug: string | null }>();
    // A public address stays taken while a draft with another slug is pending.
    return results.map(({ aliases, publicSlug, topic, ...row }) => ({ ...row, topic: topic ?? undefined, aliases: [...(JSON.parse(aliases) as string[]), ...(publicSlug ? [publicSlug] : [])] }));
  }
  private async known(ids: string[]) {
    const { results } = await this.db
      .prepare('SELECT id, content_type AS contentType FROM media WHERE trashed_at IS NULL AND id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(ids))
      .all<{ id: string; contentType: string }>();
    return new Map(results.map((row) => [row.id, row]));
  }

  /** Moves an article without touching its content. The audit entry doubles as the version check. */
  private async move(who: Identity, { row, body }: Loaded, action: string, columns: Record<string, unknown>, detail?: string | null, extra: Statement[] = []) {
    const names = Object.keys(columns);
    try {
      await this.db.batch([
        audit(this.db, this.now().toISOString(), who.id, action, 'post', postAt(row.id, row.version), detail),
        this.db.prepare(`UPDATE posts SET ${names.map((name) => name + ' = ?, ').join('')}version = version + 1 WHERE id = ?`).bind(...Object.values(columns), row.id),
        ...extra,
      ]);
    } catch (error) {
      if (violates(error, 'audit_logs.target_id')) throw new ApiError(409, 'article.conflict');
      throw error;
    }
    return this.written(who, row.id, row.content_hash, body);
  }

  /** Records the result of a check that failed. The article stays a draft. */
  private async refuse(who: Identity, { row, body }: Loaded, validation: string) {
    await this.db.prepare('UPDATE posts SET validation = ?, version = version + 1 WHERE id = ? AND version = ?').bind(validation, row.id, row.version).run();
    return this.written(who, row.id, row.content_hash, body);
  }

  async submit(who: Identity, id: string, etag: string) {
    const current = await this.expect(who, id, etag, 'submit');
    const issues = await this.validate(current, { links: true });
    const validation = JSON.stringify({ at: this.now().toISOString(), issues });
    if (hasErrors(issues)) return this.refuse(who, current, validation);
    return this.move(who, current, 'submit', { status: next(current.row.status, 'submit'), validation, review_note: null }, null, [this.settle(current.row)]);
  }

  /** Approves one exact revision. Any later edit creates another revision, which this approval does not cover. */
  async approve(who: Identity, id: string, etag: string, input: { contentHash?: unknown; sourcesConfirmed?: unknown }) {
    const current = await this.expect(who, id, etag, 'approve');
    const { row, article } = current;
    if (input.contentHash !== row.content_hash) throw new ApiError(409, 'article.conflict');
    let { validation } = row;
    if (row.status === 'draft') {
      const issues = await this.validate(current, { links: true });
      validation = JSON.stringify({ at: this.now().toISOString(), issues });
      if (hasErrors(issues)) return this.refuse(who, current, validation);
    }
    if (article.sources.length && input.sourcesConfirmed !== true) throw new ApiError(422, 'sources.unconfirmed');
    return this.move(who, current, 'approve', { status: next(row.status, 'approve'), validation, review_note: null }, row.content_hash, [
      this.decision(who, row, 'approved', null), this.settle(row),
    ]);
  }
  private decision(who: Identity, row: PostRow, decision: 'approved' | 'changes_requested', note: string | null) {
    return this.db
      .prepare('INSERT INTO approvals (id, post_id, revision_id, decision, note, decided_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), row.id, row.current_revision_id, decision, note, who.id, this.now().toISOString());
  }

  /** Back to draft: an author recalls their own article, a reviewer asks for changes and may say why. */
  async sendBack(who: Identity, id: string, etag: string, input: unknown) {
    const current = await this.expect(who, id, etag, 'return');
    const { row } = current;
    const note = typeof input === 'string' ? input.trim().slice(0, 1000) || null : null;
    const review = row.author_id !== who.id && row.status !== 'archived';
    return this.move(who, current, review ? 'changes' : 'return', { status: next(row.status, 'return'), review_note: note }, note,
      review ? [this.decision(who, row, 'changes_requested', note)] : []);
  }

  /** The version readers see, whatever has been written since. Null when it was withdrawn or replaced meanwhile. */
  async published(id: string, revision: string): Promise<Document | null> {
    const row = await this.db
      .prepare(
        `SELECT r.meta, r.content_key, p.published_at, COALESCE(s.updated_at, MAX(r.created_at, p.published_at)) AS updated_at, p.created_at
         FROM posts p JOIN post_revisions r ON r.id = p.published_revision_id LEFT JOIN published_posts s ON s.post_id = p.id WHERE p.id = ? AND r.id = ?`,
      )
      .bind(id, revision)
      .first<{ meta: string; content_key: string; published_at: string; updated_at: string; created_at: string }>();
    const bytes = row && (await this.store.read(row.content_key));
    if (!bytes) return null;
    const article = { ...migrate(JSON.parse(row.meta)), status: 'published', createdAt: row.created_at, publishedAt: row.published_at, updatedAt: row.updated_at, aliases: [] } as unknown as Article;
    return { article, body: new TextDecoder().decode(bytes) };
  }

  async history(who: Identity, id: string) {
    await this.open(who, id);
    const [revisions, events] = await Promise.all([
      this.db
        .prepare(
          `SELECT r.id, r.revision_number AS revision, r.created_at AS at, ${NAME} AS by, r.reason, json_extract(r.meta, '$.title') AS title
           FROM post_revisions r JOIN users u ON u.id = r.created_by WHERE r.post_id = ? ORDER BY r.revision_number DESC LIMIT 200`,
        )
        .bind(id)
        .all<RevisionInfo>(),
      this.db
        .prepare(
          `SELECT a.created_at AS at, ${NAME} AS by, a.action, a.detail FROM audit_logs a JOIN users u ON u.id = a.actor_id
           WHERE a.target_type = 'post' AND a.target_id = ? ORDER BY a.created_at DESC, a.rowid DESC LIMIT 200`,
        )
        .bind(id)
        .all<AuditEvent>(),
    ]);
    return { revisions: revisions.results, events: events.results };
  }
  async revision(who: Identity, id: string, revision: string): Promise<Revision> {
    const { article } = await this.open(who, id);
    const row = await this.db
      .prepare('SELECT meta, content_key FROM post_revisions WHERE id = ? AND post_id = ?')
      .bind(revision, id)
      .first<{ meta: string; content_key: string }>();
    const bytes = row && (await this.store.read(row.content_key));
    if (!bytes) throw new ApiError(404, 'revision.not_found');
    return { id: revision, article: { ...article, ...migrate(JSON.parse(row.meta)) }, body: new TextDecoder().decode(bytes) };
  }
  async restore(who: Identity, id: string, etag: string, revision: string) {
    const { article, body } = await this.revision(who, id, revision);
    return this.save(who, id, etag, article, body, 'restore');
  }

  /** The article as one Markdown file. Its frontmatter is written from the database. */
  async export(who: Identity, id: string) {
    const { article, body } = await this.open(who, id);
    return { name: `${article.slug}.${article.locale}.md`, markdown: serializeDocument({ article, body }) };
  }

  /** An article that is still public cannot be deleted here. `PublishingService.run` withdraws it in the same step. */
  async remove(who: Identity, id: string, etag: string) {
    const { row } = await this.expect(who, id, etag, 'delete');
    const at = this.now().toISOString();
    try {
      await this.db.batch([
        audit(this.db, at, who.id, 'delete', 'post', postAt(id, row.version)),
        this.db.prepare('INSERT OR REPLACE INTO loose_objects (key, created_at) SELECT content_key, ? FROM post_revisions WHERE post_id = ?').bind(at, id),
        this.db.prepare('DELETE FROM posts WHERE id = ?').bind(id),
      ]);
    } catch (error) {
      if (violates(error, 'audit_logs.target_id')) throw new ApiError(409, 'article.conflict');
      throw error;
    }
  }
}
