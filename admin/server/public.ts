import type { Heading } from '../../news/markdown';
import { type Article, categories, newsLocales, type NewsLocale, topics } from '../../news/schema';
import { migrate } from '../../news/document';
import { publicHeaders } from '../../src/lib/public-headers';
import type { Row } from '../../src/news/article';
import { formatDate, newsCopy, newsHome } from '../../src/news/copy';
import { renderArticle, renderFeed, renderList, SITE } from '../../src/news/render';
import { sitemap, sitemapIndex, SITEMAP_SIZE, type SitemapEntry } from '../../src/news/sitemap';
import type { Database, Statement } from './db';
import { EDGE, NEWS_TAG } from './edge';
import { MediaService } from './media';
import { mediaUrl, searchable } from './published';
import { type BlobStorage, ObjectStore } from './storage';

const PAGE_SIZE = 10;
const FEED_SIZE = 30;
const SEARCH_SIZE = 30;
const RELATED = 3;
/** Pages of the static site, for the sitemap. Equal to `public/sitemap.xml`. */
const sitePages = ['/', '/ko'];

const news = /^(?:\/(ko|ja))?\/news(?:\/(.*))?$/;
const segment = '[a-z0-9]+(?:-[a-z0-9]+)*';
const listing = new RegExp(`^(?:(?:(topic|category|tag)/(${segment})(?:/|$))?(?:page/([1-9]\\d{0,4}))?)$`);

/**
 * One address per response. Everything that must not split or bypass the shared cache is
 * removed here: other query parameters, cookies and unknown headers. Null: not a public address.
 */
export function publicRequest(request: Request): Request | Response | null {
  const url = new URL(request.url);
  const path = url.pathname;
  const isNews = news.test(path.replace(/\.html$/, ''));
  if (!isNews && !/^\/(?:media\/[^/]+|sitemap(?:-\d{1,4})?\.xml)$/.test(path)) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { allow: 'GET, HEAD', 'cache-control': 'no-store' } });
  const short = path.replace(/(?:\/+|\.html)$/, '');
  if (isNews && short !== path) return new Response(null, { status: 307, headers: { location: short + url.search, 'cache-control': 'no-store' } });

  const query = new URLSearchParams();
  if (path.endsWith('/search.json')) {
    const words = searchable((url.searchParams.get('q') ?? '').slice(0, 200)).slice(0, 100);
    const page = Number(url.searchParams.get('page'));
    if (words) query.set('q', words);
    if (Number.isInteger(page) && page > 1 && page <= 10_000) query.set('page', String(page));
  }
  const headers = new Headers();
  for (const name of ['range', 'if-none-match']) if (request.headers.has(name)) headers.set(name, request.headers.get(name)!);
  return new Request(url.origin + path + (query.size ? '?' + query : ''), { method: request.method, headers, redirect: 'manual' });
}

type Published = {
  post_id: string; revision_id: string; language: NewsLocale; slug: string; title: string; description: string; category: Article['category'];
  topic: Article['topic'] | null; tags: string; translation_key: string; thumb: string | null; html_key: string; headings: string; published_at: string; updated_at: string;
};
const ROW = 'p.post_id, p.language, p.slug, p.title, p.description, p.category, p.topic, p.tags, p.thumb, p.published_at';
const urlOf = (language: NewsLocale, slug: string) => `${newsHome(language)}/${slug}`;
const rowOf = (p: Published, locale: NewsLocale): Row & { id: string } => ({
  id: p.post_id, url: urlOf(p.language, p.slug), title: p.title, description: p.description, category: p.category, topic: p.topic ?? undefined,
  date: p.published_at, tags: JSON.parse(p.tags), thumb: p.thumb && mediaUrl(p.thumb), ...(p.language === locale ? {} : { language: p.language }),
});

export type PublicServices = {
  db: Database;
  storage: BlobStorage;
  /** A file of the News bundle, such as `/page.html` or `/assets/…`. */
  assets: (path: string) => Promise<Response>;
  now?: () => Date;
  log?: (entry: Record<string, unknown>) => void;
};

/**
 * News as readers see it. This part knows `published_posts`, the revision each row names
 * and public media. It has no session, and no way to reach a draft.
 */
export function createPublicSite({ db, storage, assets, now = () => new Date(), log = console.error }: PublicServices) {
  const store = new ObjectStore(db, storage, now);
  const media = new MediaService(db, store, now);
  const files = new Map<string, string>();
  /** Parts of the bundle that never change while this code runs. */
  const file = async (path: string) => {
    let text = files.get(path);
    if (text === undefined) {
      const response = await assets(path);
      if (!response.ok) throw new Error('Missing from the News bundle: ' + path);
      files.set(path, (text = await response.text()));
    }
    return text;
  };

  const send = async (body: string, type: string, status = 200, headers: Record<string, string> = {}) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
    const etag = 'W/"' + Array.from(new Uint8Array(digest, 0, 12), (byte) => byte.toString(16).padStart(2, '0')).join('') + '"';
    return new Response(body, {
      status,
      headers: { ...publicHeaders, 'content-type': type + '; charset=utf-8', 'cache-control': 'public, max-age=0, must-revalidate', 'cloudflare-cdn-cache-control': EDGE, 'cache-tag': NEWS_TAG, etag, ...headers },
    });
  };
  const html = (body: string, status?: number) => send(body, 'text/html', status);
  const missing = async () => html(await file('/404.html'), 404);
  const moved = (location: string) => send('', 'text/plain', 301, { location });
  const all = <T>(statement: Statement) => statement.all<T>().then(({ results }) => results);

  async function list(locale: NewsLocale, facet: string, page: number) {
    const [kind, name] = facet.split('/') as ['topic' | 'category' | 'tag' | '', string | undefined];
    const facets = [...topics.map((c) => 'topic/' + c), ...categories.map((c) => 'category/' + c)];
    const [rows, total, present, own] = (await db.batch([
      db
        .prepare(`SELECT ${ROW} FROM published_lists l JOIN published_posts p ON p.post_id = l.post_id WHERE l.locale = ? AND l.facet = ? ORDER BY l.published_at DESC, l.post_id LIMIT ? OFFSET ?`)
        .bind(locale, facet, PAGE_SIZE, (page - 1) * PAGE_SIZE),
      db.prepare('SELECT COUNT(*) AS n FROM published_lists WHERE locale = ? AND facet = ?').bind(locale, facet),
      db.prepare('SELECT f.value AS name FROM json_each(?) f WHERE EXISTS (SELECT 1 FROM published_lists WHERE locale = ? AND facet = f.value)').bind(JSON.stringify(facets), locale),
      // Languages with articles of their own here. The others only borrow them.
      db
        .prepare(`SELECT l.value AS name FROM json_each(?) l WHERE EXISTS (SELECT 1 FROM published_posts WHERE language = l.value${kind === 'topic' || kind === 'category' ? ` AND ${kind} = ?` : ''})`)
        .bind(JSON.stringify(newsLocales), ...(kind === 'topic' || kind === 'category' ? [name] : [])),
    ])) as unknown as [{ results: Published[] }, { results: { n: number }[] }, { results: { name: string }[] }, { results: { name: NewsLocale }[] }];
    const pages = Math.max(1, Math.ceil(total.results[0].n / PAGE_SIZE));
    if (page > pages || (facet && !total.results[0].n)) return missing();
    const has = (value: string) => present.results.some((row) => row.name === value);
    const languages = new Set(own.results.map((row) => row.name));
    const path = facet && '/' + facet;
    return html(renderList(await file('/page.html'), {
      locale, page, pages, base: newsHome(locale) + path,
      rows: rows.results.map((row) => rowOf(row, locale)),
      topics: topics.filter((c) => has('topic/' + c)),
      categories: categories.filter((c) => has('category/' + c)),
      filter: kind ? { [kind]: name } : {},
      alternates: kind === 'tag' ? [] : newsLocales.filter((l) => languages.has(l) || (!facet && l === locale)).map((l) => ({ locale: l, href: newsHome(l) + path })),
      // Lists with nothing in their own language, and thin tag pages, should not compete in search.
      indexed: kind !== 'tag' && languages.has(locale),
    }));
  }

  async function article(locale: NewsLocale, slug: string) {
    const [found, renamed] = (await db.batch([
      db.prepare('SELECT p.*, r.meta FROM published_posts p JOIN post_revisions r ON r.id = p.revision_id WHERE p.language = ? AND p.slug = ?').bind(locale, slug),
      db.prepare('SELECT p.slug FROM post_aliases a JOIN published_posts p ON p.post_id = a.post_id WHERE a.language = ? AND a.slug = ?').bind(locale, slug),
    ])) as unknown as [{ results: (Published & { meta: string })[] }, { results: { slug: string }[] }];
    const [post] = found.results;
    if (!post) return renamed.results.length ? moved(urlOf(locale, renamed.results[0].slug)) : missing();

    const tags: string[] = JSON.parse(post.tags);
    const near = (order: string, compare: string) =>
      db
        .prepare(`SELECT ${ROW} FROM published_posts p WHERE p.language = ?1 AND p.published_at ${compare}= ?2 AND (p.published_at ${compare} ?2 OR p.post_id ${compare === '>' ? '<' : '>'} ?3) ORDER BY ${order} LIMIT 1`)
        .bind(locale, post.published_at, post.post_id);
    const facets = [...tags.map((tag) => 'tag/' + tag), ...(post.topic ? ['topic/' + post.topic] : []), 'category/' + post.category];
    const [bytes, manifests, [translations, newer, older, ...similar]] = await Promise.all([
      store.read(post.html_key),
      media.manifests([post.revision_id]),
      db.batch([
        db.prepare('SELECT language, slug FROM published_posts WHERE translation_key = ?').bind(post.translation_key),
        near('p.published_at, p.post_id DESC', '>'),
        near('p.published_at DESC, p.post_id', '<'),
        // The newest of each kind are enough to choose from, however many articles there are.
        ...facets.map((facet) =>
          db
            .prepare(`SELECT ${ROW} FROM published_lists l JOIN published_posts p ON p.post_id = l.post_id AND p.language = l.locale WHERE l.locale = ? AND l.facet = ? ORDER BY l.published_at DESC, l.post_id LIMIT 20`)
            .bind(locale, facet)),
      ]) as Promise<{ results: Published[] }[]>,
    ]);
    if (!bytes) throw new Error('The public text is missing from storage: ' + post.html_key);
    const known = new Map(manifests.map((item) => [item.id, item]));
    const candidates = new Map(similar.flatMap(({ results }) => results).filter((row) => row.post_id !== post.post_id).map((row) => [row.post_id, rowOf(row, locale)]));
    const score = (row: Row) => row.tags.filter((tag) => tags.includes(tag)).length * 2 + Number(row.topic === (post.topic ?? undefined)) * 2 + Number(row.category === post.category);
    const row = (rows: Published[]) => rows[0] && rowOf(rows[0], locale);
    return html(renderArticle(await file('/page.html'), {
      article: { ...migrate(JSON.parse(post.meta)), status: 'published', aliases: [], createdAt: post.published_at, publishedAt: post.published_at, updatedAt: post.updated_at } as unknown as Article,
      html: new TextDecoder().decode(bytes),
      headings: JSON.parse(post.headings) as Heading[],
      media: { url: mediaUrl, info: (id) => known.get(id) },
      alternates: newsLocales.flatMap((l) => translations.results.filter((t) => t.language === l).map((t) => ({ locale: l, href: urlOf(l, t.slug) }))),
      related: [...candidates.values()].sort((a, b) => score(b) - score(a) || b.date.localeCompare(a.date) || a.id.localeCompare(b.id)).slice(0, RELATED),
      newer: row(newer.results),
      older: row(older.results),
    }));
  }

  /** Newest articles in pages of 30, or the 30 best matches. Every word must occur in the title, summary, tags, topic or category. */
  async function search(locale: NewsLocale, query: string, page: number) {
    const t = newsCopy[locale];
    const words = query.split(' ').filter(Boolean).slice(0, 8);
    const values: unknown[] = [];
    const bind = (value: unknown) => `?${values.push(value)}`;
    const labelled = (word: string, names: Record<string, string>) => bind(JSON.stringify(Object.keys(names).filter((key) => searchable(names[key]).includes(word))));
    const where = words.map((word) => {
      const text = bind(word);
      return ` AND (instr(p.search_title, ${text}) OR instr(p.search_text, ${text}) OR p.topic IN (SELECT value FROM json_each(${labelled(word, t.topics)})) OR p.category IN (SELECT value FROM json_each(${labelled(word, t.categories)})))`;
    });
    const score = words.map((word) => `(instr(p.search_title, ${bind(word)}) > 0)`).join(' + ');
    const rows = await all<Published & { languages: string }>(
      db
        .prepare(
          `SELECT ${ROW}, (SELECT json_group_array(o.language) FROM published_posts o WHERE o.translation_key = p.translation_key) AS languages
           FROM published_lists l JOIN published_posts p ON p.post_id = l.post_id WHERE l.locale = ${bind(locale)} AND l.facet = ''${where.join('')}
           ORDER BY ${score ? score + ' DESC, ' : ''}l.published_at DESC, l.post_id LIMIT ${SEARCH_SIZE} OFFSET ${bind(words.length ? 0 : (page - 1) * SEARCH_SIZE)}`,
        )
        .bind(...values),
    );
    return send(
      JSON.stringify(rows.map((p) => {
        const { id: _id, ...row } = rowOf(p, locale);
        const languages = newsLocales.filter((l) => (JSON.parse(p.languages) as string[]).includes(l));
        return { ...row, languages, category: t.categories[p.category], topic: p.topic ? t.topics[p.topic] : undefined, day: formatDate(p.published_at, locale), languageName: row.language && newsCopy[row.language].language };
      })),
      'application/json',
    );
  }

  async function feed(locale: NewsLocale) {
    const rows = await all<Published>(db.prepare(`SELECT ${ROW} FROM published_posts p WHERE p.language = ? ORDER BY p.published_at DESC, p.post_id LIMIT ?`).bind(locale, FEED_SIZE));
    return send(renderFeed(locale, rows.map((row) => rowOf(row, locale))), 'application/xml');
  }

  async function sitemaps(part: number | null) {
    const total = await db.prepare('SELECT COUNT(*) AS n FROM published_posts').first<{ n: number }>();
    const parts = Math.max(1, Math.ceil(total!.n / SITEMAP_SIZE));
    if (part === null && parts > 1) return send(sitemapIndex(parts, SITE), 'application/xml');
    if (part !== null && (part < 1 || part > parts || parts === 1)) return missing();
    const rows = await all<{ language: NewsLocale; slug: string; updated_at: string; translations: string }>(
      db
        .prepare(
          `SELECT p.language, p.slug, p.updated_at,
             (SELECT json_group_array(json_object('language', o.language, 'slug', o.slug)) FROM published_posts o WHERE o.translation_key = p.translation_key) AS translations
           FROM published_posts p ORDER BY p.post_id LIMIT ? OFFSET ?`,
        )
        .bind(SITEMAP_SIZE, ((part ?? 1) - 1) * SITEMAP_SIZE),
    );
    const entries: SitemapEntry[] = [];
    if ((part ?? 1) === 1) {
      entries.push(...sitePages.map((url) => ({ url })));
      const lists = await all<{ language: NewsLocale; facet: string }>(
        db.prepare("SELECT DISTINCT language, '' AS facet FROM published_posts UNION SELECT DISTINCT language, '/topic/' || topic FROM published_posts WHERE topic IS NOT NULL UNION SELECT DISTINCT language, '/category/' || category FROM published_posts"),
      );
      for (const { language, facet } of lists)
        entries.push({
          url: newsHome(language) + facet,
          alternates: newsLocales.filter((l) => lists.some((other) => other.language === l && other.facet === facet)).map((l) => ({ locale: l, href: newsHome(l) + facet })),
        });
    }
    for (const row of rows) {
      const translations = JSON.parse(row.translations) as { language: NewsLocale; slug: string }[];
      entries.push({
        url: urlOf(row.language, row.slug), lastmod: row.updated_at,
        alternates: newsLocales.flatMap((l) => translations.filter((t) => t.language === l).map((t) => ({ locale: l, href: urlOf(l, t.slug) }))),
      });
    }
    return send(sitemap(entries, SITE), 'application/xml');
  }

  async function route(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const picture = /^\/media\/([^/]+)$/.exec(url.pathname);
    if (picture) return media.serve(request, picture[1], null);
    const map = /^\/sitemap(?:-(\d{1,4}))?\.xml$/.exec(url.pathname);
    if (map) return sitemaps(map[1] ? Number(map[1]) : null);
    const [, language, rest = ''] = news.exec(url.pathname) ?? [];
    const locale = (language ?? 'en') as NewsLocale;
    if (!language && rest.startsWith('assets/')) {
      let found = await assets('/' + rest);
      // While a deployment spreads, and for pages opened before it, a page and this code can be of different
      // versions. The script and styles of this version then serve better than none. Not to be kept.
      const other = found.status === 404 && /^assets\/page-[\w-]+\.(js|css)$/.exec(rest);
      const own = other && new RegExp(`"/news(/assets/page-[\\w-]+\\.${other[1]})"`).exec(await file('/page.html'));
      if (own) found = await assets(own[1]);
      return new Response(found.body, {
        status: found.status,
        headers: { ...publicHeaders, 'content-type': found.headers.get('content-type') ?? 'application/octet-stream', 'cache-control': found.ok && !own ? 'public, max-age=31536000, immutable' : 'no-store' },
      });
    }
    if (rest === 'feed.xml') return feed(locale);
    // The feed's address before the CMS. Readers follow it once and remember the new one.
    if (rest === 'rss.xml') return moved(newsHome(locale) + '/feed.xml');
    if (rest === 'search.json') return search(locale, url.searchParams.get('q') ?? '', Number(url.searchParams.get('page') ?? 1));
    const [match, kind, name, page] = listing.exec(rest) ?? [];
    if (match !== undefined && page !== '1' && !rest.endsWith('/')) return list(locale, kind ? `${kind}/${name}` : '', Number(page ?? 1));
    return rest.length <= 96 && new RegExp(`^${segment}$`).test(rest) ? article(locale, rest) : missing();
  }

  /** Expects a request from `publicRequest`. */
  return async function handle(request: Request): Promise<Response> {
    try {
      return await route(request);
    } catch (error) {
      const incident = crypto.randomUUID().slice(0, 8);
      log({ incident, path: new URL(request.url).pathname, error: error instanceof Error ? error.stack : String(error) });
      return new Response('Temporarily unavailable', { status: 503, headers: { ...publicHeaders, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '30' } });
    }
  };
}
