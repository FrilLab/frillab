import { contentHash, serializeDocument } from '../../news/document';
import type { Article, Status } from '../../news/schema';
import { hasErrors } from '../../news/validate';
import { type ArticleService, NAME } from './articles';
import { audit, type Database, paged, postAt, violates } from './db';
import { ApiError } from './errors';
import type { MediaService } from './media';
import type { FileChanges, Publisher } from './publisher';
import { demand, type Identity } from './users';

type Item = {
  id: string;
  action: 'publish' | 'archive';
  title: string;
  /** What the live site must report before the job counts as done. Empty for a withdrawal. */
  contentHash: string;
  /** The article is deleted once its withdrawal is confirmed. */
  remove: boolean;
};
export type PublishJob = {
  id: string;
  state: 'preparing' | 'checking' | 'deploying' | 'done' | 'failed';
  title: string;
  items: Item[];
  url: string | null;
  error: string | null;
  by: string;
  startedAt: string;
  finishedAt: string | null;
};
type Row = Omit<PublishJob, 'items'> & { ref: string | null; releasedAt: string | null };
type Prepared = Item & { revision: string; version: number; previous: Status; files: FileChanges };

/** A start that never reached the publisher within this time was interrupted. */
const PREPARE_TIMEOUT_MS = 5 * 60_000;
/** Checks passed and the change was merged, but the site never showed it. */
const DEPLOY_TIMEOUT_MS = 60 * 60_000;
const PAGE_SIZE = 20;
const pathOf = (locale: string, slug: string) => `content/news/${locale}/${slug}.md`;

const SELECT = `SELECT j.id, j.status AS state, j.title, j.deployment_reference AS ref, j.deployment_url AS url, j.error_message AS error,
  ${NAME} AS by, j.requested_at AS startedAt, j.released_at AS releasedAt, j.completed_at AS finishedAt
  FROM publications j JOIN users u ON u.id = j.requested_by`;

/**
 * One job at a time moves approved revisions to the public site. It advances when a
 * dashboard asks and on a schedule, so it finishes even with every page closed.
 */
export class PublishingService {
  constructor(
    private readonly db: Database,
    private readonly articles: ArticleService,
    private readonly media: MediaService,
    private readonly publisher: Publisher,
    private readonly now: () => Date,
  ) {}

  private async withItems(rows: Row[]): Promise<(PublishJob & Row)[]> {
    if (!rows.length) return [];
    const { results } = await this.db
      .prepare('SELECT publication_id AS job, post_id AS id, action, title, content_hash AS contentHash, remove FROM publication_items WHERE publication_id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(rows.map((row) => row.id)))
      .all<Omit<Item, 'remove'> & { job: string; remove: number }>();
    return rows.map((row) => ({ ...row, items: results.filter((item) => item.job === row.id).map(({ job: _job, ...item }) => ({ ...item, remove: Boolean(item.remove) })) }));
  }
  private async load(id: string) {
    const row = await this.db.prepare(SELECT + ' WHERE j.id = ?').bind(id).first<Row>();
    if (!row) throw new ApiError(404, 'publish.not_found');
    return (await this.withItems([row]))[0];
  }
  async get(id: string): Promise<PublishJob> {
    const { ref: _ref, releasedAt: _at, ...job } = await this.load(id);
    return job;
  }
  /** The running job, optionally only when it carries the given article. */
  async active(article?: string): Promise<PublishJob | null> {
    const row = await this.db
      .prepare('SELECT id FROM publications WHERE active = 1' + (article ? ' AND id IN (SELECT publication_id FROM publication_items WHERE post_id = ?)' : ''))
      .bind(...(article ? [article] : []))
      .first<{ id: string }>();
    return row && this.get(row.id);
  }
  async recent(page: number) {
    const { results } = await this.db.prepare(SELECT + ' ORDER BY j.requested_at DESC, j.id LIMIT ? OFFSET ?').bind(PAGE_SIZE + 1, (page - 1) * PAGE_SIZE).all<Row>();
    const { items, more } = paged(results, PAGE_SIZE);
    return { items: (await this.withItems(items)).map(({ ref: _ref, releasedAt: _at, ...job }): PublishJob => job), more };
  }

  /** `delete` is a withdrawal that ends with deleting the article. Until the site confirms it, everything is kept. */
  async start(who: Identity, ids: string[], request: Item['action'] | 'delete'): Promise<PublishJob> {
    const remove = request === 'delete';
    const action = remove ? 'archive' : request;
    if (!ids.length || ids.length > 50 || new Set(ids).size !== ids.length) throw new ApiError(422, 'publish.empty');
    await this.recover();
    const at = this.now().toISOString();
    const items: Prepared[] = [];
    for (const id of ids) items.push(await (action === 'publish' ? this.preparePublish(who, id, at) : this.prepareArchive(who, id, remove)));

    const jobId = at.slice(0, 19).replace(/\D/g, '') + '-' + crypto.randomUUID().slice(0, 6);
    const [first] = items;
    const title = `content(news): ${request} ` + (items.length === 1 ? Object.keys(first.files).at(-1)!.slice('content/news/'.length, -3) : `${items.length} articles`);
    try {
      // All or nothing: the job, its fixed revisions and the lock on every article.
      await this.db.batch([
        this.db.prepare("INSERT INTO publications (id, status, active, title, requested_by, requested_at) VALUES (?, 'preparing', 1, ?, ?, ?)").bind(jobId, title, who.id, at),
        ...items.flatMap((item) => {
          const post = postAt(item.id, item.version);
          return [
            this.db
              .prepare(`INSERT INTO publication_items (publication_id, post_id, revision_id, action, title, content_hash, previous_status, remove) VALUES (?, ${post.sql}, ?, ?, ?, ?, ?, ?)`)
              .bind(jobId, ...post.values, item.revision, action, item.title, item.contentHash, item.previous, Number(remove)),
            this.db.prepare("UPDATE posts SET status = 'publishing', last_error = NULL, version = version + 1 WHERE id = ?").bind(item.id),
            audit(this.db, at, who.id, action, 'post', item.id, jobId),
          ];
        }),
      ]);
    } catch (error) {
      if (violates(error, 'publications.active')) throw new ApiError(409, 'publish.busy');
      if (violates(error, 'publication_items.post_id')) throw new ApiError(409, 'article.conflict');
      throw error;
    }
    let ref: string | null = null;
    try {
      const files: FileChanges = Object.assign({}, ...items.map((item) => item.files));
      if (action === 'publish')
        for (const manifest of await this.media.manifests(items.map((item) => item.revision))) files[`content/media/${manifest.id}.json`] = JSON.stringify(manifest, null, 2) + '\n';
      const remote = await this.publisher.submit(jobId, title, files);
      ref = remote.ref;
      await this.db
        .prepare("UPDATE publications SET status = 'checking', deployment_reference = ?, deployment_url = ? WHERE id = ?")
        .bind(remote.ref, remote.url, jobId)
        .run();
    } catch (error) {
      if (ref) await this.publisher.abandon(ref).catch(() => {});
      await this.close(jobId, error instanceof ApiError ? error.code : 'publish.failed');
      throw error;
    }
    return this.get(jobId);
  }

  private async preparePublish(who: Identity, id: string, at: string): Promise<Prepared> {
    const { row, article: current, body } = await this.articles.load(id);
    if (row.status !== 'approved') throw new ApiError(409, 'publish.not_approved', { detail: id });
    demand(who, 'publish', { authorId: row.author_id, status: row.status, live: row.published_revision_id !== null });
    const approval = await this.db
      .prepare('SELECT decision FROM approvals WHERE revision_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .bind(row.current_revision_id)
      .first<{ decision: string }>();
    // Computed from what will be sent, not read: the approval covers this exact content or nothing.
    const hash = await contentHash({ article: current, body });
    if (approval?.decision !== 'approved' || hash !== row.content_hash) throw new ApiError(409, 'publish.not_approved', { detail: id });
    const moved = row.published_slug && row.published_slug !== row.slug ? row.published_slug : null;
    const article: Article = {
      ...current, status: 'published', publishedAt: row.published_at ?? at, updatedAt: at,
      aliases: [...new Set([...current.aliases, ...(moved ? [moved] : [])])],
    };
    const issues = await this.articles.validate({ article, body }, { links: false });
    if (hasErrors(issues)) throw new ApiError(422, 'article.invalid', { issues, detail: id });
    return {
      id, action: 'publish', remove: false, title: article.title, contentHash: hash, revision: row.current_revision_id, version: row.version, previous: row.status,
      files: { ...(moved ? { [pathOf(row.language, moved)]: null } : {}), [pathOf(row.language, row.slug)]: serializeDocument({ article, body }) },
    };
  }
  private async prepareArchive(who: Identity, id: string, remove: boolean): Promise<Prepared> {
    const { row, article } = await this.articles.load(id);
    if (!row.published_revision_id) throw new ApiError(409, 'publish.not_published', { detail: id });
    const target = { authorId: row.author_id, status: row.status, live: true };
    demand(who, 'archive', target);
    // Judged as it will be then: withdrawn.
    if (remove) demand(who, 'delete', { ...target, live: false });
    return {
      id, action: 'archive', remove, title: article.title, contentHash: '', revision: row.published_revision_id, version: row.version, previous: row.status,
      files: { [pathOf(row.language, row.published_slug!)]: null },
    };
  }

  /** Moves a job forward as far as it can go now. Safe to call from several places at once. */
  async refresh(id: string): Promise<PublishJob> {
    const job = await this.load(id);
    if (job.state === 'preparing') await this.recover();
    if (job.state === 'checking') {
      const remote = await this.publisher.poll(job.ref!);
      if (remote.state === 'failed') {
        await this.publisher.abandon(job.ref!);
        await this.close(id, remote.reason);
      }
      if (remote.state === 'pending' || remote.state === 'failed') return this.get(id);
      // Files must resolve the moment the new pages go live.
      await this.media.expose(id).run();
      if (remote.state === 'ready') {
        try {
          await this.publisher.release(job.ref!, job.title);
        } catch (error) {
          // The schedule and an open page may release at the same moment. Whoever loses must not undo the winner's work.
          if ((await this.publisher.poll(job.ref!)).state !== 'released') {
            await this.media.hideUnused().run();
            throw error;
          }
        }
      }
      await this.db.prepare("UPDATE publications SET status = 'deploying', released_at = ? WHERE id = ? AND status = 'checking'").bind(this.now().toISOString(), id).run();
    }
    if (job.state !== 'checking' && job.state !== 'deploying') return this.get(id);
    const live = await this.publisher.live();
    // Accepted is not published: only the site itself proves what readers get.
    if (job.items.every((item) => (item.action === 'archive' ? !(item.id in live) : live[item.id] === item.contentHash))) await this.finish(id);
    else if (job.releasedAt && this.now().getTime() - Date.parse(job.releasedAt) > DEPLOY_TIMEOUT_MS) await this.close(id, 'publish.deploy_timeout', { released: true });
    return this.get(id);
  }

  private async finish(id: string) {
    const items = (action: string) => `(SELECT post_id FROM publication_items WHERE publication_id = ?1 AND action = '${action}' AND EXISTS (SELECT 1 FROM publications WHERE id = ?1 AND active = 1))`;
    const at = this.now().toISOString();
    /** Withdrawn by the statement before, in the same transaction. */
    const removed = `(SELECT id FROM posts WHERE status = 'archived' AND published_revision_id IS NULL AND id IN (SELECT post_id FROM publication_items WHERE publication_id = ?1 AND remove = 1 AND EXISTS (SELECT 1 FROM publications WHERE id = ?1 AND active = 1)))`;
    await this.db.batch([
      // The replaced address keeps leading to the article, and its present one is no longer an old one.
      this.db
        .prepare(`INSERT OR IGNORE INTO post_aliases (language, slug, post_id) SELECT language, published_slug, id FROM posts WHERE status = 'publishing' AND id IN ${items('publish')} AND published_slug <> slug`)
        .bind(id),
      this.db.prepare(`DELETE FROM post_aliases WHERE post_id IN ${items('publish')} AND slug = (SELECT slug FROM posts WHERE id = post_id)`).bind(id),
      this.db
        .prepare(
          `UPDATE posts SET status = 'published', published_revision_id = current_revision_id, published_slug = slug, version = version + 1,
             published_at = COALESCE(published_at, (SELECT requested_at FROM publications WHERE id = ?1))
           WHERE status = 'publishing' AND id IN ${items('publish')}`,
        )
        .bind(id),
      this.db
        .prepare(`UPDATE posts SET status = 'archived', published_revision_id = NULL, published_slug = NULL, version = version + 1 WHERE status = 'publishing' AND id IN ${items('archive')}`)
        .bind(id),
      this.db
        .prepare(
          `INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail, created_at)
           SELECT lower(hex(randomblob(16))), (SELECT requested_by FROM publications WHERE id = ?1), 'delete', 'post', id, ?1, ?2 FROM posts WHERE id IN ${removed}`,
        )
        .bind(id, at),
      this.db.prepare(`INSERT OR REPLACE INTO loose_objects (key, created_at) SELECT content_key, ?2 FROM post_revisions WHERE post_id IN ${removed}`).bind(id, at),
      this.db.prepare(`DELETE FROM posts WHERE id IN ${removed}`).bind(id),
      // Opened again in case another run closed them meanwhile. The next statement closes what no public article uses.
      this.media.expose(id),
      this.media.hideUnused(),
      this.db.prepare("UPDATE publications SET status = 'done', active = NULL, completed_at = ? WHERE id = ? AND active = 1").bind(at, id),
    ]);
  }

  /** Stops a job that has not been released yet. */
  async cancel(id: string): Promise<PublishJob> {
    const job = await this.load(id);
    if (job.state !== 'checking') throw new ApiError(409, 'publish.released');
    await this.publisher.abandon(job.ref!);
    await this.close(id, 'cancelled');
    return this.get(id);
  }

  /** Ends a job without success. Articles return to where they were, and what is public stays public. */
  private async close(id: string, reason: string, { released = false } = {}) {
    await this.db.batch([
      this.db
        .prepare(
          `UPDATE posts SET last_error = ?2, version = version + 1,
             status = (SELECT previous_status FROM publication_items WHERE publication_id = ?1 AND post_id = posts.id)
           WHERE status = 'publishing' AND id IN (SELECT post_id FROM publication_items WHERE publication_id = ?1)
             AND EXISTS (SELECT 1 FROM publications WHERE id = ?1 AND active = 1)`,
        )
        .bind(id, reason),
      // A released change may still appear later, and its pages would need these files.
      ...(released ? [] : [this.media.hideUnused()]),
      this.db.prepare("UPDATE publications SET status = 'failed', active = NULL, error_message = ?, completed_at = ? WHERE id = ? AND active = 1").bind(reason, this.now().toISOString(), id),
    ]);
  }

  /** Frees articles held by a start that crashed before the publisher answered. */
  private async recover() {
    const stale = await this.db
      .prepare("SELECT id FROM publications WHERE active = 1 AND status = 'preparing' AND requested_at < ?")
      .bind(new Date(this.now().getTime() - PREPARE_TIMEOUT_MS).toISOString())
      .first<{ id: string }>();
    if (stale) await this.close(stale.id, 'publish.interrupted');
  }

  /** One step for the scheduled run. */
  async advance() {
    const job = await this.active();
    if (job) await this.refresh(job.id);
  }
}
