import { useEffect, useState } from 'react';
import { copy, newsHref, type Locale } from '../content';

/** The part of `/news/search.json` that is shown here. The CMS writes the labels in the language of the page. */
type Entry = {
  url: string;
  title: string;
  topic?: string;
  category: string;
  date: string;
  day: string;
  /** Set when the article is not in the language of the page. */
  language?: string;
  /** Every language the article can be read in. */
  languages?: string[];
};

const SHOWN = 5;
const FRESH = 5 * 60_000;

/** Asks the CMS at most once in five minutes per browser: every request counts towards its daily limit. */
async function latest(locale: Locale, signal: AbortSignal): Promise<Entry[]> {
  const key = 'frillab:latest-news:' + locale;
  try {
    const kept = JSON.parse(localStorage.getItem(key) ?? 'null') as { at: number; entries: Entry[] } | null;
    const age = Date.now() - (kept?.at ?? 0);
    if (kept && age >= 0 && age < FRESH) return kept.entries;
  } catch {
    // Storage may be blocked. The list works without it.
  }
  const response = await fetch(newsHref(locale) + '/search.json', { signal });
  if (!response.ok) return [];
  const entries = ((await response.json()) as Entry[]).slice(0, SHOWN);
  try {
    localStorage.setItem(key, JSON.stringify({ at: Date.now(), entries }));
  } catch {
    // As above.
  }
  return entries;
}

/** Published articles appear without a new build of this page. Without them, the link to News remains. */
export function LatestNews({ locale }: { locale: Locale }) {
  const t = copy[locale];
  const names = new Intl.DisplayNames([locale], { type: 'language' });
  const [entries, setEntries] = useState<Entry[]>([]);
  useEffect(() => {
    const request = new AbortController();
    latest(locale, request.signal).then(setEntries, () => {});
    return () => request.abort();
  }, [locale]);
  return (
    <>
        <ul className="mb-4 divide-y divide-border border-y border-border">
          {entries.map((entry) => (
            <li
              key={entry.url}
              className="project-row relative grid gap-1 px-3 py-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center md:gap-6">
              <h3 className="project-name text-lg font-semibold leading-snug tracking-tight">
                <a
                  href={entry.url}
                  lang={entry.language}
                  hrefLang={entry.language}
                  className="after:absolute after:inset-0">
                  {entry.title}
                </a>
              </h3>
              <p className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
                <span>{entry.topic ?? entry.category}</span>
                <time dateTime={entry.date}>{entry.day}</time>
                <span>{(entry.languages ?? [entry.language ?? locale]).map((code) => names.of(code)).join('/')}</span>
              </p>
            </li>
          ))}
          {/* Always as many rows, so that nothing moves when the articles arrive. */}
          {Array.from({ length: SHOWN - entries.length }, (_, i) => (
            <li key={i} aria-hidden="true" className="px-3 py-3 text-center text-lg leading-snug text-muted-foreground">
              -
            </li>
          ))}
        </ul>
      <a
        href={newsHref(locale)}
        className="project-link inline-flex min-h-11 items-center gap-2 font-medium underline decoration-border underline-offset-4 hover:decoration-current">
        {t.allNews}
      </a>
    </>
  );
}
