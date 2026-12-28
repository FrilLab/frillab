import type { ReactNode } from 'react';
import type { Article, Category, NewsLocale, Topic } from '../../news/schema';
import type { Heading } from '../../news/markdown';
import { SiteFooter, SiteHeader } from '../components/site-chrome';
import { ArticleView, type Media, NewsRow, type Row } from './article';
import { newsCopy, newsHome, siteHome } from './copy';

export type Alternate = { locale: NewsLocale; href: string };

function Page({ locale, alternates, listing, children }: { locale: NewsLocale; alternates: Alternate[]; listing?: boolean; children: ReactNode }) {
  const t = newsCopy[locale];
  return (
    <>
      <SiteHeader
        skip={t.skip}
        home={siteHome(locale)}
        news={{ href: newsHome(locale), label: t.title, current: listing }}
        languages={alternates
          .filter((a) => a.locale !== locale)
          .map((a) => ({ href: a.href, lang: a.locale, label: newsCopy[a.locale].language }))}
        github={t.github}
      />
      <main id="main" className="shell news">{children}</main>
      <SiteFooter />
    </>
  );
}

export function ListPage({
  locale,
  alternates,
  rows,
  topics,
  categories,
  filter,
  page,
  pages,
  base,
}: {
  locale: NewsLocale;
  alternates: Alternate[];
  rows: Row[];
  /** Only those with articles, so no filter leads to an empty page. */
  topics: Topic[];
  categories: Category[];
  filter: { topic?: Topic; category?: Category; tag?: string };
  page: number;
  pages: number;
  base: string;
}) {
  const t = newsCopy[locale];
  const root = newsHome(locale);
  const filtered = Boolean(filter.topic || filter.category || filter.tag);
  const href = (n: number) => (n === 1 ? base : `${base}/page/${n}`);
  return (
    <Page locale={locale} alternates={alternates} listing={!filtered && page === 1}>
      <div className="news-head">
        <h1>{filter.tag ? '#' + filter.tag : t.title}</h1>
        <input type="search" data-search={root + '/search.json'} data-empty={t.noResults} data-failed={t.searchFailed} aria-label={t.search} placeholder={t.search} autoComplete="off" hidden />
      </div>
      {categories.length > 0 && (
        <nav className="news-filter" aria-label={t.title} data-listing>
          <a href={root} aria-current={filtered ? undefined : 'page'}>{t.all}</a>
          <span role="group" aria-label={t.topic}>
            {topics.map((c) => (
              <a key={c} href={`${root}/topic/${c}`} aria-current={filter.topic === c ? 'page' : undefined}>{t.topics[c]}</a>
            ))}
          </span>
          <span role="group" aria-label={t.category}>
            {categories.map((c) => (
              <a key={c} href={`${root}/category/${c}`} aria-current={filter.category === c ? 'page' : undefined}>{t.categories[c]}</a>
            ))}
          </span>
        </nav>
      )}
      {rows.length ? (
        <ul className="news-list" data-listing>
          {rows.map((row) => <NewsRow key={row.url} row={row} locale={locale} />)}
        </ul>
      ) : (
        <p className="news-empty">{t.empty}</p>
      )}
      <ul className="news-list" data-results aria-label={t.results} hidden />
      <p className="news-empty" role="status" data-search-status hidden />
      <template data-row>
        <NewsRow locale={locale} row={{ url: '', title: '', description: '', category: 'news', topic: 'ai', date: '', tags: [], thumb: '', language: locale }} />
      </template>
      {pages > 1 && (
        <nav className="news-pages" aria-label={t.page} data-listing>
          {page > 1 ? <a rel="prev" href={href(page - 1)}>← {t.newer}</a> : <span />}
          <span>{page} / {pages}</span>
          {page < pages ? <a rel="next" href={href(page + 1)}>{t.older} →</a> : <span />}
        </nav>
      )}
      <p className="news-feed"><a href={root + '/feed.xml'}>{t.rss}</a></p>
    </Page>
  );
}

export function ArticlePage({
  article,
  html,
  headings,
  media,
  alternates,
  related,
  newer,
  older,
}: {
  article: Article;
  html: string;
  headings: Heading[];
  media: Media;
  alternates: Alternate[];
  related: Row[];
  newer?: Row;
  older?: Row;
}) {
  const t = newsCopy[article.locale];
  return (
    <Page locale={article.locale} alternates={alternates}>
      <div className="article-page">
        <div data-copy-label={t.copy} data-copied-label={t.copied}>
          <ArticleView article={article} html={html} headings={headings} media={media} />
        </div>
        <button type="button" className="article-share" data-share hidden>{t.share}</button>
        {(newer || older) && (
          <nav className="article-adjacent" aria-label={t.adjacent}>
            {newer ? <a rel="prev" href={newer.url}><small>← {t.newer}</small>{newer.title}</a> : <span />}
            {older && <a rel="next" href={older.url}><small>{t.older} →</small>{older.title}</a>}
          </nav>
        )}
        {related.length > 0 && (
          <section className="article-section" aria-labelledby="related">
            <h2 id="related">{t.related}</h2>
            <ul className="news-list">
              {related.map((row) => <NewsRow key={row.url} row={row} locale={article.locale} />)}
            </ul>
          </section>
        )}
      </div>
    </Page>
  );
}
