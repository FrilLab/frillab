import { contentHash } from '../../news/document';
import type { Article } from '../../news/schema';
import { hasErrors } from '../../news/validate';
import type { ArticleService } from './articles';
import { audit, type Database, postAt, type Statement, violates } from './db';
import { mediaTag, NEWS_TAG } from './edge';
import { ApiError } from './errors';
import type { MediaService } from './media';
import { type PublishedStore, RENDERER, type Rendered } from './published';
import type { ObjectStore } from './storage';
import { demand, type Identity } from './users';

export const publishActions = ['publish', 'archive', 'delete'] as const;
export type PublishAction = (typeof publishActions)[number];
export type Publication = {
  action: PublishAction;
  items: { id: string; title: string }[];
  at: string;
  /** False when old copies could not be cleared from the cache. They then expire within minutes. */
  fresh: boolean;
};
/** Clears the shared cache everywhere. Rejects when that did not work. */
export type Purge = (tags: string[]) => Promise<void>;

const MAX_ITEMS = 50;
/** Tags in one call. The free plan accepts 100 per call. */
const MAX_TAGS = 100;
const OUTDATED = `FROM posts p LEFT JOIN published_posts s ON s.post_id = p.id
  WHERE p.published_revision_id IS NOT NULL AND (s.renderer IS NULL OR s.renderer <> ?)`;
/** Articles rendered again per scheduled run. */
const REFRESH = 5;

/**
 * Moves approved revisions to the public site and takes articles back.
 *
 * D1 and R2 share no transaction, so the order matters: check, render, store the HTML
 * under a new key, read it back, and only then change D1 in one transaction. Until that
 * transaction commits, readers get the previous version; if any step fails, they keep it.
 * The cache comes last, because it can only ever be late, never wrong.
 */
export class PublishingService {
  constructor(
    private readonly db: Database,
    private readonly store: ObjectStore,
    private readonly articles: ArticleService,
    private readonly media: MediaService,
    private readonly published: PublishedStore,
    private readonly purge: Purge,
    private readonly now: () => Date,
    private readonly log: (entry: Record<string, unknown>) => void,
  ) {}

  /** All of the articles or none. `delete` withdraws a public article and removes it with its history. */
  async run(who: Identity, ids: string[], action: PublishAction): Promise<Publication> {
    if (!ids.length || ids.length > MAX_ITEMS || new Set(ids).size !== ids.length) throw new ApiError(422, 'publish.empty');
    const at = this.now().toISOString();
    const work = action === 'publish' ? await this.preparePublish(who, ids, at) : await this.prepareWithdraw(who, ids, at, action === 'delete');
    let results;
    try {
      results = await this.db.batch([...work.statements, this.media.hideUnused()]);
    } catch (error) {
      // Someone else published, edited or withdrew one of them since it was read.
      if (violates(error, 'audit_logs.target_id') || violates(error, 'published_posts.post_id')) throw new ApiError(409, 'article.conflict');
      if (['posts.published_slug', 'published_posts.slug', 'post_aliases.slug'].some((column) => violates(error, column))) throw new ApiError(409, 'slug.conflict');
      throw error;
    }
    const hidden = (results.at(-1)!.results as { id: string }[]).map((row) => row.id);
    return { action, items: work.items, at, fresh: await this.clear(hidden) };
  }

  private async clear(hidden: string[]) {
    const tags = [NEWS_TAG, ...hidden.map(mediaTag)];
    try {
      for (let i = 0; i < tags.length; i += MAX_TAGS) await this.purge(tags.slice(i, i + MAX_TAGS));
      return true;
    } catch (error) {
      this.log({ task: 'purge', error: String(error) });
      return false;
    }
  }

  private async preparePublish(who: Identity, ids: string[], at: string) {
    const ready: { rendered: Rendered; version: number }[] = [];
    for (const id of ids) {
      const { row, article: current, body } = await this.articles.load(id);
      if (row.status !== 'approved') throw new ApiError(409, 'publish.not_approved', { detail: id });
      demand(who, 'publish', { authorId: row.author_id, status: row.status, live: row.published_revision_id !== null });
      const approval = await this.db
        .prepare('SELECT decision FROM approvals WHERE revision_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
        .bind(row.current_revision_id)
        .first<{ decision: string }>();
      // Computed from the text itself, not read: the approval covers this exact content or nothing.
      if (approval?.decision !== 'approved' || (await contentHash({ article: current, body })) !== row.content_hash) throw new ApiError(409, 'publish.not_approved', { detail: id });
      const article: Article = { ...current, status: 'published', publishedAt: row.published_at ?? at, updatedAt: at };
      const issues = await this.articles.validate({ article, body }, { links: false });
      if (hasErrors(issues)) throw new ApiError(422, 'article.invalid', { issues, detail: id });
      ready.push({ rendered: await this.published.render(article, body, row.current_revision_id), version: row.version });
    }
    // Written only after every article has passed.
    for (const { rendered } of ready) await this.published.write(rendered);
    const statements: Statement[] = ready.flatMap(({ rendered: { article, revision }, version }) => [
      audit(this.db, at, who.id, 'publish', 'post', postAt(article.id, version), revision),
      // The replaced address keeps leading to the article, and its present one is no longer an old one.
      this.db
        .prepare('INSERT OR IGNORE INTO post_aliases (language, slug, post_id) SELECT language, published_slug, id FROM posts WHERE id = ? AND published_slug <> slug')
        .bind(article.id),
      this.db.prepare('DELETE FROM post_aliases WHERE post_id = ? AND slug = ?').bind(article.id, article.slug),
      this.db
        .prepare("UPDATE posts SET status = 'published', published_revision_id = ?, published_slug = slug, published_at = ?, version = version + 1 WHERE id = ?")
        .bind(revision, article.publishedAt, article.id),
    ]);
    const rendered = ready.map((item) => item.rendered);
    statements.push(...(await this.published.show(rendered)), this.media.expose(rendered.map((item) => item.revision)));
    return { items: rendered.map(({ article }) => ({ id: article.id, title: article.title })), statements };
  }

  private async prepareWithdraw(who: Identity, ids: string[], at: string, remove: boolean) {
    const statements: Statement[] = [];
    const items: Publication['items'] = [];
    for (const id of ids) {
      const { row, article } = await this.articles.load(id);
      if (!row.published_revision_id) throw new ApiError(409, 'publish.not_published', { detail: id });
      const target = { authorId: row.author_id, status: row.status, live: true };
      demand(who, 'archive', target);
      // Judged as it will be then: withdrawn.
      if (remove) demand(who, 'delete', { ...target, live: false });
      items.push({ id, title: article.title });
      statements.push(
        audit(this.db, at, who.id, 'archive', 'post', postAt(id, row.version), row.published_revision_id),
        this.db.prepare("UPDATE posts SET status = 'archived', published_revision_id = NULL, published_slug = NULL, version = version + 1 WHERE id = ?").bind(id),
      );
    }
    statements.push(...(await this.published.hide(ids)));
    if (remove)
      for (const id of ids)
        statements.push(
          audit(this.db, at, who.id, 'delete', 'post', id),
          this.store.looseWhere('SELECT content_key FROM post_revisions WHERE post_id = ?', id),
          this.db.prepare('DELETE FROM posts WHERE id = ?').bind(id),
        );
    return { items, statements };
  }

  /** Statements that show an article imported as already public. */
  async adopt(article: Article, body: string, revision: string): Promise<Statement[]> {
    const rendered = await this.published.render(article, body, revision);
    await this.published.write(rendered);
    return [...(await this.published.show([rendered])), this.media.expose([revision])];
  }

  /** How many public articles have missing or outdated HTML. */
  async outdated(): Promise<number> {
    const row = await this.db.prepare(`SELECT COUNT(*) AS n ${OUTDATED}`).bind(RENDERER).first<{ n: number }>();
    return row!.n;
  }
  /** Makes missing or outdated HTML: after an upgrade from GitHub publishing, or when rendering itself has changed. */
  async refresh(limit = REFRESH): Promise<number> {
    const { results } = await this.db
      .prepare(
        `SELECT p.id, p.published_revision_id AS revision ${OUTDATED} LIMIT ?`,
      )
      .bind(RENDERER, limit)
      .all<{ id: string; revision: string }>();
    let done = 0;
    for (const { id, revision } of results) {
      const doc = await this.articles.published(id, revision);
      if (!doc) continue;
      const statements = await this.adopt(doc.article, doc.body, revision);
      await this.db.batch(statements).then(() => done++, (error) => {
        // Published or withdrawn a moment ago, so there is nothing left to do.
        if (!violates(error, 'published_posts.post_id')) throw error;
      });
    }
    if (done) await this.clear([]);
    return done;
  }
}
