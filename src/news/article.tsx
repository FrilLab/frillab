import { type Article, type MediaManifest, type NewsLocale, showsAiNotice } from '../../news/schema';
import { youtubeFacade, type Heading } from '../../news/markdown';
import { licenseUrl } from './license';
import { formatDate, newsCopy, newsHome } from './copy';

export type Media = {
  url: (id: string) => string;
  info: (id: string) => MediaManifest | undefined;
};

/** Article content. The admin preview renders this same component. */
export function ArticleView({
  article,
  html,
  headings,
  media,
}: {
  article: Article;
  html: string;
  headings: Heading[];
  media: Media;
}) {
  const t = newsCopy[article.locale];
  const { cover, video, origin } = article;
  const coverInfo = cover && media.info(cover.media);
  const aiNotice = showsAiNotice(article);
  const toc = headings.filter((h) => h.level === 2 || h.level === 3);
  const published = article.publishedAt;
  const updated = published && formatDate(article.updatedAt, article.locale) !== formatDate(published, article.locale);
  return (
    <article className="article" lang={article.locale}>
      <header className="article-head">
        <p className="article-meta">
          {article.topic && <a href={`${newsHome(article.locale)}/topic/${article.topic}`}>{t.topics[article.topic]}</a>}
          <a href={`${newsHome(article.locale)}/category/${article.category}`}>{t.categories[article.category]}</a>
          {published && <time dateTime={published}>{formatDate(published, article.locale)}</time>}
          {updated && (
            <span>
              {t.updated} <time dateTime={article.updatedAt}>{formatDate(article.updatedAt, article.locale)}</time>
            </span>
          )}
          <span>{article.author}</span>
        </p>
        <h1>{article.title}</h1>
        <p className="article-lead">{article.description}</p>
      </header>
      {cover && !video && (
        <figure className="article-cover">
          <img
            src={media.url(cover.media)}
            srcSet={
              coverInfo?.thumb && coverInfo.width
                ? `${media.url(coverInfo.thumb)} ${media.info(coverInfo.thumb)?.width ?? 640}w, ${media.url(cover.media)} ${coverInfo.width}w`
                : undefined
            }
            sizes="(min-width: 47rem) 44rem, calc(100vw - 2.5rem)"
            width={coverInfo?.width}
            height={coverInfo?.height}
            alt={cover.alt}
            fetchPriority="high"
          />
          {cover.caption && <figcaption>{cover.caption}</figcaption>}
        </figure>
      )}
      {video && (
        <div className="article-video">
          <div
            dangerouslySetInnerHTML={{
              __html: youtubeFacade(video.id, video.title, t.playVideo, cover ? media.url(cover.media) : undefined),
            }}
          />
          <p className="article-note">
            {t.videoNotice}
            {video.captions.map((caption) => (
              <a key={caption.media} href={media.url(caption.media)} download={media.info(caption.media)?.name ?? ''}>
                {t.captions} ({newsCopy[caption.locale].language}, {caption.media.split('.')[1].toUpperCase()})
              </a>
            ))}
          </p>
        </div>
      )}
      <div className="article-body">
        {toc.length > 2 && (
          <details className="toc" open>
            <summary>{t.contents}</summary>
            <ol>
              {toc.map((h) => (
                <li key={h.id} data-level={h.level}>
                  <a href={'#' + h.id}>{h.text}</a>
                </li>
              ))}
            </ol>
          </details>
        )}
        {/* Safe: renderMarkdown escapes raw HTML and allowlists link schemes. */}
        <div className="prose" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
      {video?.transcript && (
        <details className="article-section">
          <summary>{t.transcript}</summary>
          <p className="whitespace-pre-line">{video.transcript}</p>
        </details>
      )}
      {article.sources.length > 0 && (
        <section className="article-section" aria-labelledby="sources">
          <h2 id="sources">{t.sources}</h2>
          <ol className="article-sources">
            {article.sources.map((source) => (
              <li key={source.url}>
                <a href={source.url} rel="noopener noreferrer">{source.title}</a>
                <small>
                  {[
                    source.publisher,
                    source.accessedAt && `${t.accessed} ${source.accessedAt}`,
                  ].filter(Boolean).join(' · ')}
                </small>
              </li>
            ))}
          </ol>
        </section>
      )}
      {(aiNotice || article.license || origin?.license || origin?.rights) && (
        <div className="article-note article-terms">
          {aiNotice && <p>{t.aiAssisted}</p>}
          {article.license && (
            <p>
              {t.licenses[article.license].text}
              {licenseUrl[article.license] && <> <a rel="license noopener noreferrer" href={licenseUrl[article.license]}>{article.license.replace(/^CC-BY-/, 'CC BY ').replace(/^CC0-/, 'CC0 ')}</a></>}
            </p>
          )}
          {origin?.license && <p>{t.license} ({origin.tool}): {origin.license}</p>}
          {origin?.rights && <p>{origin.rights}</p>}
        </div>
      )}
      {article.tags.length > 0 && (
        <p className="article-tags">
          {article.tags.map((tag) => (
            <a key={tag} href={`${newsHome(article.locale)}/tag/${tag}`}>#{tag}</a>
          ))}
        </p>
      )}
    </article>
  );
}

export type Row = {
  url: string;
  title: string;
  description: string;
  category: Article['category'];
  topic?: Article['topic'];
  date: string;
  tags: string[];
  thumb: string | null;
  /** Set when the article is not written in the language of the list. */
  language?: NewsLocale;
};

export function NewsRow({ row, locale }: { row: Row; locale: NewsLocale }) {
  return (
    <li className="news-row">
      <div className="min-w-0">
        <p className="article-meta">
          {row.topic && <span data-field="topic">{newsCopy[locale].topics[row.topic]}</span>}
          <span data-field="category">{newsCopy[locale].categories[row.category]}</span>
          <time data-field="date" dateTime={row.date}>{row.date && formatDate(row.date, locale)}</time>
          {row.language && <span data-field="language" lang={row.language}>{newsCopy[row.language].language}</span>}
        </p>
        <h2><a data-field="title" href={row.url} lang={row.language} hrefLang={row.language}>{row.title}</a></h2>
        <p data-field="description" className="news-row-text" lang={row.language}>{row.description}</p>
      </div>
      {row.thumb !== null && (
        <img data-field="thumb" src={row.thumb || undefined} alt="" loading="lazy" decoding="async" width="256" height="144" />
      )}
    </li>
  );
}
