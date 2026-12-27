import { contentHash, serializeDocument } from '../../news/document';
import { next } from '../../news/lifecycle';
import type { Article, Status } from '../../news/schema';
import { hasErrors } from '../../news/validate';
import { type ArticleRecord, type ArticleService, mediaOf, type Stored } from './articles';
import type { Identity } from './auth';
import { ApiError } from './errors';
import type { MediaService } from './media';
import type { FileChanges, Publisher } from './publisher';
import { PreconditionFailed, readJson, type StorageAdapter, writeJson } from './storage';

type Item = {
  id: string;
  action: 'publish' | 'archive';
  title: string;
  /** What readers must see before the job counts as done. */
  contentHash: string;
  path: string;
  media: string[];
};
export type PublishJob = {
  id: string;
  state: 'checking' | 'deploying' | 'done' | 'failed';
  title: string;
  items: Item[];
  /** Files that become public with this job, and only with it. */
  exposes: string[];
  /** Files of the replaced version. They turn private again once nothing live uses them. */
  retires: string[];
  ref: string;
  url: string | null;
  error: string | null;
  by: string;
  startedAt: string;
  finishedAt: string | null;
};

const lockKey = 'locks/publish.json';
const jobKey = (id: string) => `jobs/${id}.json`;
const pathOf = (article: Pick<Article, 'locale' | 'slug'>) => `content/news/${article.locale}/${article.slug}.md`;
const manifestPath = (id: string) => `content/media/${id}.json`;

/** The state an article was in before a job took hold of it. */
const settled = (record: ArticleRecord): Status =>
  record.approval
    ? 'approved'
    : record.published?.contentHash === record.contentHash
      ? 'published'
      : 'draft';

/**
 * One job at a time moves approved articles to the public site. State advances
 * when the dashboard asks, so no background service is needed.
 */
export class PublishingService {
  constructor(
    private readonly storage: StorageAdapter,
    private readonly articles: ArticleService,
    private readonly media: MediaService,
    private readonly publisher: Publisher,
    private readonly now: () => Date,
  ) {}

  private save(job: PublishJob) {
    const { items: _i, exposes: _e, retires: _r, ...summary } = job;
    return writeJson(this.storage, jobKey(job.id), job, { summary });
  }

  async active(): Promise<PublishJob | null> {
    const lock = await readJson<{ id: string }>(this.storage, lockKey);
    if (!lock) return null;
    return (await readJson<PublishJob>(this.storage, jobKey(lock.value.id)))?.value ?? null;
  }
  async recent() {
    const jobs = (await this.storage.list('jobs/')).map((o) => o.summary as Omit<PublishJob, 'items' | 'exposes' | 'retires'>);
    return jobs.sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1)).slice(0, 20);
  }

  async start(who: Identity, ids: string[], action: Item['action']): Promise<PublishJob> {
    if (who.role !== 'admin') throw new ApiError(403, 'auth.forbidden');
    if (!ids.length || ids.length > 50 || new Set(ids).size !== ids.length) throw new ApiError(422, 'publish.empty');
    const startedAt = this.now().toISOString();
    const jobId = startedAt.slice(0, 19).replace(/\D/g, '') + '-' + crypto.randomUUID().slice(0, 6);
    try {
      await writeJson(this.storage, lockKey, { id: jobId, at: startedAt }, { ifMatch: null });
    } catch (error) {
      if (!(error instanceof PreconditionFailed)) throw error;
      const lock = await readJson<{ id: string; at: string }>(this.storage, lockKey);
      const orphaned = lock && !(await this.storage.head(jobKey(lock.value.id))) && Date.parse(startedAt) - Date.parse(lock.value.at) > 5 * 60_000;
      // A crash before the job was recorded leaves a lock nobody owns.
      if (!orphaned) throw new ApiError(409, 'publish.busy');
      await this.recover(lock.value.id);
      await writeJson(this.storage, lockKey, { id: jobId, at: startedAt }, { ifMatch: lock.etag });
    }
    const moved: { before: Stored; after: Stored }[] = [];
    let submitted: string | null = null;
    try {
      const items: Item[] = [];
      const changes: FileChanges = {};
      for (const id of ids) {
        const current = await this.articles.get(id);
        const { item, record, files } = action === 'publish' ? await this.preparePublish(current, startedAt) : this.prepareArchive(current);
        Object.assign(changes, files);
        items.push(item);
        moved.push({ before: current, after: await this.articles.write(record, current.etag) });
      }
      const manifests = await this.media.manifests([...new Set(items.filter((i) => i.action === 'publish').flatMap((i) => i.media))]);
      for (const manifest of manifests) changes[manifestPath(manifest.id)] = JSON.stringify(manifest, null, 2) + '\n';
      const verb = action === 'publish' ? 'publish' : 'archive';
      const title = `content(news): ${verb} ` + (items.length === 1 ? items[0].path.slice('content/news/'.length, -3) : `${items.length} articles`);
      const remote = await this.publisher.submit(jobId, title, changes);
      submitted = remote.ref;
      const job: PublishJob = {
        id: jobId, state: 'checking', title, items, exposes: manifests.map((m) => m.id),
        retires: [...new Set(moved.flatMap(({ before }) => before.published?.media ?? []))],
        ref: remote.ref, url: remote.url, error: null, by: who.id, startedAt, finishedAt: null,
      };
      await this.save(job);
      for (const item of items) await this.articles.audit(who, action, item.id, jobId);
      return job;
    } catch (error) {
      for (const { before, after } of moved) {
        const { etag: _etag, ...record } = before;
        await this.articles.write({ ...record, lastError: error instanceof ApiError ? error.code : 'publish.failed' }, after.etag);
      }
      if (submitted) await this.publisher.abandon(submitted).catch(() => {});
      await this.storage.delete(lockKey);
      throw error;
    }
  }

  private async preparePublish(current: Stored, at: string) {
    const status = next(current.article.status, 'publish');
    // Recompute instead of trusting the stored hash: approval covers exact content.
    const hash = await contentHash(current);
    if (!status || current.approval?.contentHash !== hash) throw new ApiError(409, 'publish.not_approved', { detail: current.article.id });
    const previous = current.published;
    const article: Article = {
      ...current.article,
      publishedAt: previous?.publishedAt ?? at,
      updatedAt: at,
      aliases: [...new Set([...current.article.aliases, ...(previous && previous.slug !== current.article.slug ? [previous.slug] : [])])].filter((slug) => slug !== current.article.slug),
    };
    const issues = await this.articles.validate({ article, body: current.body }, { links: false });
    if (hasErrors(issues)) throw new ApiError(422, 'article.invalid', { issues, detail: article.id });
    const path = pathOf(article);
    const files: FileChanges = {
      ...(previous && previous.path !== path ? { [previous.path]: null } : {}),
      [path]: serializeDocument({ article: { ...article, status: 'published' }, body: current.body }),
    };
    const { etag: _etag, ...base } = current;
    const record: ArticleRecord = { ...base, article: { ...article, status }, lastError: null };
    const item: Item = { id: article.id, action: 'publish', title: article.title, contentHash: hash, path, media: mediaOf(current) };
    return { item, record, files };
  }

  private prepareArchive(current: Stored) {
    if (!current.published || current.article.status === 'publishing') throw new ApiError(409, 'publish.not_published', { detail: current.article.id });
    const { etag: _etag, ...base } = current;
    const record: ArticleRecord = { ...base, article: { ...current.article, status: 'publishing' }, lastError: null };
    const item: Item = {
      id: current.article.id, action: 'archive', title: current.article.title,
      contentHash: '', path: current.published.path, media: current.published.media,
    };
    return { item, record, files: { [current.published.path]: null } as FileChanges };
  }

  async refresh(id: string): Promise<PublishJob> {
    const found = await readJson<PublishJob>(this.storage, jobKey(id));
    if (!found) throw new ApiError(404, 'publish.not_found');
    const job = found.value;
    if (job.state === 'done' || job.state === 'failed') return job;
    if (job.state === 'checking') {
      const remote = await this.publisher.poll(job.ref);
      if (remote.state === 'pending') return job;
      if (remote.state === 'failed') return this.fail(job, remote.reason);
      // Files must resolve the moment the new pages go live.
      await this.media.setPublic(job.exposes, true);
      if (remote.state === 'ready') {
        try {
          await this.publisher.release(job.ref, job.title);
        } catch (error) {
          await this.hideUnused(job.exposes);
          throw error;
        }
      }
      job.state = 'deploying';
      await this.save(job);
    }
    const live = await this.publisher.live();
    const visible = job.items.every((item) => item.action === 'archive' ? !(item.id in live) : live[item.id] === item.contentHash);
    if (!visible) return job;
    for (const item of job.items) await this.finish(item);
    if (job.retires.length) await this.hideUnused(job.retires);
    job.state = 'done';
    return this.close(job);
  }

  private async finish(item: Item) {
    const { etag, ...record } = await this.articles.get(item.id);
    if (record.article.status !== 'publishing') return;
    const { article } = record;
    await this.articles.write(
      {
        ...record,
        article: { ...article, status: item.action === 'publish' ? 'published' : 'archived' },
        approval: null,
        published:
          item.action === 'publish'
            ? { contentHash: item.contentHash, path: item.path, slug: article.slug, publishedAt: article.publishedAt!, updatedAt: article.updatedAt, media: item.media }
            : null,
      },
      etag,
    );
  }

  /** Stops a job that has not been released yet. */
  async cancel(id: string): Promise<PublishJob> {
    const found = await readJson<PublishJob>(this.storage, jobKey(id));
    if (!found) throw new ApiError(404, 'publish.not_found');
    if (found.value.state !== 'checking') throw new ApiError(409, 'publish.released');
    return this.fail(found.value, 'cancelled');
  }

  private async fail(job: PublishJob, reason: string) {
    await this.publisher.abandon(job.ref);
    await this.hideUnused(job.exposes);
    for (const item of job.items) {
      const { etag, ...record } = await this.articles.get(item.id);
      if (record.article.status !== 'publishing') continue;
      const status = settled(record);
      await this.articles.write({ ...record, article: { ...record.article, status }, lastError: reason }, etag);
    }
    job.state = 'failed';
    job.error = reason;
    return this.close(job);
  }
  private async close(job: PublishJob) {
    job.finishedAt = this.now().toISOString();
    await this.save(job);
    await this.storage.delete(lockKey);
    return job;
  }

  /** Makes files private unless a live article still uses them. */
  private async hideUnused(ids: string[]) {
    const live = new Set<string>();
    for (const summary of await this.articles.list())
      if (summary.live) for (const id of (await this.articles.get(summary.id)).published?.media ?? []) live.add(id);
    const candidates = new Set(ids);
    for (const { id, thumb } of await this.media.records()) {
      if (!thumb) continue;
      if (live.has(id)) live.add(thumb);
      if (candidates.has(id)) candidates.add(thumb);
    }
    await this.media.setPublic([...candidates].filter((id) => !live.has(id)), false);
  }

  /** Returns articles stranded by a crash between the lock and the job record. */
  private async recover(jobId: string) {
    for (const summary of await this.articles.list()) {
      if (summary.status !== 'publishing') continue;
      const { etag, ...record } = await this.articles.get(summary.id);
      const status = settled(record);
      await this.articles.write({ ...record, article: { ...record.article, status }, lastError: 'publish.interrupted ' + jobId }, etag);
    }
  }
}
