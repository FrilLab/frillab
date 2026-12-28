import { highlight } from '../../news/highlight';
import { renderMarkdown } from '../../news/markdown';
import type { Article } from '../../news/schema';
import { newsCopy } from '../../src/news/copy';
import type { Database, Statement } from './db';
import type { MediaService } from './media';
import type { ObjectStore } from './storage';

/** Raise this when the HTML made from the same Markdown changes. The schedule then renders every public article again. */
export const RENDERER = 1;
/** Address of a file as readers see it. */
export const mediaUrl = (id: string) => '/media/' + id;
/** Compared as plain text, in every language. */
export const searchable = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

export type Rendered = { article: Article; revision: string; key: string; html: string; headings: string };

/**
 * The public side of an article: its HTML in R2 and its row in `published_posts`.
 * Nothing here is visible until the statements run, and they run in one transaction
 * with the change to the article itself.
 */
export class PublishedStore {
  constructor(
    private readonly db: Database,
    private readonly store: ObjectStore,
    private readonly media: MediaService,
  ) {}

  /** Turns one revision into safe HTML. Slow, so it happens once per publication instead of once per reader. */
  async render(article: Article, body: string, revision: string): Promise<Rendered> {
    const known = new Map((await this.media.manifests([revision])).map((item) => [item.id, item]));
    const { html, headings } = renderMarkdown(body, { mediaUrl, media: (id) => known.get(id), highlight, labels: newsCopy[article.locale] });
    return { article, revision, html, headings: JSON.stringify(headings), key: `content/posts/${article.id}/published/${crypto.randomUUID()}.html` };
  }
  /** Stores the HTML under a new key and reads it back: a row must never lead to a missing or damaged text. */
  async write({ key, html }: Rendered) {
    await this.store.write(key, html, 'text/html; charset=utf-8');
    const saved = await this.store.read(key);
    if (!saved || new TextDecoder().decode(saved) !== html) throw new Error('R2 did not return what was stored: ' + key);
  }

  /** Statements that make these the public versions. `posts` must already name the same revisions. */
  async show(items: Rendered[]): Promise<Statement[]> {
    const ids = items.map(({ article }) => article.id);
    const groups = [...new Set([...items.map(({ article }) => article.translationKey), ...(await this.groups(ids))])];
    return [...this.drop(ids, groups), ...items.flatMap((item) => [this.insert(item), this.store.keep(item.key)]), ...this.list(groups)];
  }
  /** Statements that take these articles away from readers. */
  async hide(ids: string[]): Promise<Statement[]> {
    const groups = await this.groups(ids);
    return [...this.drop(ids, groups), ...this.list(groups)];
  }

  /** Translations share their place in the lists, so they are always sorted in together. */
  private async groups(ids: string[]) {
    const { results } = await this.db
      .prepare('SELECT DISTINCT translation_key AS name FROM published_posts WHERE post_id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(ids))
      .all<{ name: string }>();
    return results.map((row) => row.name);
  }
  private drop(ids: string[], groups: string[]) {
    const list = JSON.stringify(ids);
    return [
      this.db
        .prepare('DELETE FROM published_lists WHERE post_id IN (SELECT post_id FROM published_posts WHERE translation_key IN (SELECT value FROM json_each(?)))')
        .bind(JSON.stringify(groups)),
      this.store.looseWhere('SELECT html_key FROM published_posts WHERE post_id IN (SELECT value FROM json_each(?))', list),
      this.db.prepare('DELETE FROM published_posts WHERE post_id IN (SELECT value FROM json_each(?))').bind(list),
    ];
  }
  /** The ID is looked up through the revision: if another request moved the article on, it is NULL and the batch is undone. */
  private insert({ article, revision, key, headings }: Rendered) {
    const cover = article.cover?.media ?? null;
    const columns = {
      revision_id: revision, language: article.locale, slug: article.slug, title: article.title, description: article.description,
      category: article.category, topic: article.topic ?? null, tags: JSON.stringify(article.tags), translation_key: article.translationKey,
      html_key: key, headings, renderer: RENDERER,
      search_title: searchable(article.title), search_text: searchable([article.description, ...article.tags].join(' ')),
      published_at: article.publishedAt, updated_at: article.updatedAt,
    };
    return this.db
      .prepare(
        `INSERT INTO published_posts (post_id, thumb, ${Object.keys(columns).join(', ')})
         VALUES ((SELECT id FROM posts WHERE id = ? AND published_revision_id = ?), COALESCE((SELECT thumb FROM media WHERE id = ?), ?), ${Object.keys(columns).map(() => '?').join(', ')})`,
      )
      .bind(article.id, revision, cover, cover, ...Object.values(columns));
  }
  /** Each language lists every article: its translation, or else the original. Tags stay within one language. */
  private list(groups: string[]) {
    const keys = JSON.stringify(groups);
    return [
      this.db
        .prepare(
          `INSERT INTO published_lists (locale, facet, published_at, post_id)
           SELECT l.value, f.value, p.published_at, p.post_id
           FROM published_posts p, json_each('["en","ko","ja"]') l, json_each(json_array('', 'category/' || p.category, 'topic/' || p.topic)) f
           WHERE p.translation_key IN (SELECT value FROM json_each(?)) AND f.value IS NOT NULL AND p.language = (
             SELECT o.language FROM published_posts o WHERE o.translation_key = p.translation_key
             ORDER BY o.language = l.value DESC, CASE o.language WHEN 'en' THEN 0 WHEN 'ko' THEN 1 ELSE 2 END LIMIT 1)`,
        )
        .bind(keys),
      this.db
        .prepare(
          `INSERT INTO published_lists (locale, facet, published_at, post_id)
           SELECT p.language, 'tag/' || t.value, p.published_at, p.post_id FROM published_posts p, json_each(p.tags) t
           WHERE p.translation_key IN (SELECT value FROM json_each(?))`,
        )
        .bind(keys),
    ];
  }
}
