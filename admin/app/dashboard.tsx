import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import { Button } from '../../src/components/ui/button';
import { newsCopy } from '../../src/news/copy';
import { categories, statuses, topics } from '../../news/schema';
import { api, type ArticleSummary, type Page, type PublishJob, RequestError } from './api';
import { explain, jobNames, statusNames } from './copy';
import { FileDrop, isMarkdown } from './file-drop';
import { forgetBackup } from './use-document';
import { formatTime, IconButton, Link, navigate, Notice, Pager, useCopy, useSession, useTitle } from './ui';

const POLL_MS = 5_000;
/** What to fix comes first; codes without a list explain themselves. */
const reason = (e: RequestError) => e.issues.map((i) => [i.path, i.detail].filter(Boolean).join(' ')).join('; ') || e.detail;
const isRunning = (job: PublishJob) => job.state !== 'done' && job.state !== 'failed';

/** Advances a running publish job while anything on screen depends on it. */
export function useJob(job: PublishJob | null, onChange: (job: PublishJob) => void) {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  const id = job && isRunning(job) ? job.id : null;
  useEffect(() => {
    if (!id) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const next = await api.refreshJob(id);
        if (!stopped) latest.current(next);
      } catch {
        // Temporary: the next tick asks again.
      }
      if (!stopped) timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, 800);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [id]);
}

export function JobNotice({ job, onChange }: { job: PublishJob; onChange: (job: PublishJob) => void }) {
  const [t, locale] = useCopy();
  const { role } = useSession();
  if (job.state === 'done') return null;
  const withdrawing = job.items.some((i) => i.action === 'archive');
  return (
    <Notice tone={job.state === 'failed' ? 'error' : 'info'}>
      <span>
        {job.items.map((i) => i.title).join(', ')} · {job.state === 'failed' ? `${t.failed}: ${explain(locale, job.error ?? 'server.error')}` : jobNames[locale][job.state]}
        {withdrawing && isRunning(job) && ` ${t.stillPublic}`}
      </span>
      {job.url && <a href={job.url} target="_blank" rel="noopener noreferrer">{t.pullRequest}</a>}
      {job.state === 'checking' && role !== 'author' && <Button variant="link" size="sm" onClick={() => void api.cancelJob(job.id).then(onChange, () => {})}>{t.cancel}</Button>}
    </Notice>
  );
}

export function Dashboard() {
  const [t, locale] = useCopy();
  useTitle(t.articles);
  const { role } = useSession();
  const [list, setList] = useState<Page<ArticleSummary> | null>(null);
  const [approved, setApproved] = useState<string[]>([]);
  const [job, setJob] = useState<PublishJob | null>(null);
  const [error, setError] = useState<RequestError | null>(null);
  const [refused, setRefused] = useState<{ name: string; error: RequestError }[]>([]);
  // Kept in the address, so going back from an article returns to the same list.
  const [filter, setFilter] = useState(() => {
    const query = new URLSearchParams(location.search);
    return { q: query.get('q') ?? '', status: query.get('status') ?? '', topic: query.get('topic') ?? '', category: query.get('category') ?? '', page: Number(query.get('page')) || 1 };
  });
  const change = (next: Partial<typeof filter>) => setFilter((old) => ({ ...old, page: 1, ...next }));
  const query = useDeferredValue(filter);
  const latest = useRef(0);
  const load = useCallback(() => {
    // Answers can arrive out of order while someone types. Only the newest counts.
    const turn = ++latest.current;
    return api.articles(query).then((data) => {
      if (turn !== latest.current) return;
      setList(data);
      setApproved(data.approved);
      setJob((old) => data.job ?? old);
    }, (e: RequestError) => turn === latest.current && setError(e));
  }, [query]);
  useEffect(() => {
    const search = new URLSearchParams(Object.entries(query).flatMap(([k, v]) => (v && v !== 1 ? [[k, String(v)]] : [])));
    history.replaceState(null, '', location.pathname + (search.size ? '?' + search : ''));
    const timer = setTimeout(() => void load(), 200);
    return () => clearTimeout(timer);
  }, [load, query]);
  const update = (next: PublishJob) => {
    setJob(next);
    if (next.state === 'done' || next.state === 'failed') void load();
  };
  useJob(job, update);

  /** One file opens as a draft. Of several, such as translations, the good ones are kept and the rest explained. */
  const importFiles = async (files: File[]) => {
    const failures: typeof refused = [];
    let id = '';
    for (const file of files) {
      try {
        if (!isMarkdown(file)) throw new RequestError(0, 'import.not_markdown');
        id = (await api.import(await file.text())).id;
      } catch (e) {
        failures.push({ name: file.name, error: e as RequestError });
      }
    }
    if (files.length === 1 && id) return navigate('/admin/news/' + id);
    setRefused(failures);
    if (id) void load();
  };
  const remove = (article: ArticleSummary) => {
    const live = article.removal === 'withdraw';
    if (!confirm(`${article.title || t.untitled}\n\n${live ? t.confirmDeleteLive : t.confirmDelete}`)) return;
    setError(null);
    if (live) return void api.publish([article.id], 'delete', crypto.randomUUID()).then((next) => { setJob(next); void load(); }, setError);
    api.removeLatest(article.id).then(() => { forgetBackup(article.id); void load(); }, setError);
  };
  const publish = () => {
    setError(null);
    api.publish(approved, 'publish', crypto.randomUUID()).then((next) => { setJob(next); void load(); }, setError);
  };
  return (
    <>
      <FileDrop take={(files) => { void importFiles(files); return true; }} />
      <div className="page-head">
        <h1>{t.articles}</h1>
        <div className="actions">
          <Button variant="ghost" size="icon" asChild>
            <label title={t.import}>
              <span className="sr-only">{t.import}</span>
              <svg aria-hidden="true" viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M8 10V2.5M5 5l3-3 3 3M3 13h10" /></svg>
              <input type="file" multiple accept=".md,.markdown,text/markdown" className="sr-only" onChange={(e) => { void importFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
            </label>
          </Button>
          {approved.length > 0 && !(job && isRunning(job)) && (
            <Button variant="outline" onClick={publish}>{t.publishAll} ({approved.length})</Button>
          )}
          <Button asChild><Link href="/admin/news/new">{t.create}</Link></Button>
        </div>
      </div>
      <div className="toolbar">
        <input type="search" value={filter.q} onChange={(e) => change({ q: e.target.value })} aria-label={t.search} placeholder={t.search} />
        <select value={filter.topic} onChange={(e) => change({ topic: e.target.value })} aria-label={newsCopy[locale].topic}>
          <option value="">{t.allTopics}</option>
          {topics.map((c) => <option key={c} value={c}>{newsCopy[locale].topics[c]}</option>)}
        </select>
        <select value={filter.category} onChange={(e) => change({ category: e.target.value })} aria-label={t.category}>
          <option value="">{t.allCategories}</option>
          {categories.map((c) => <option key={c} value={c}>{newsCopy[locale].categories[c]}</option>)}
        </select>
        <select value={filter.status} onChange={(e) => change({ status: e.target.value })} aria-label={t.allStates}>
          <option value="">{t.allStates}</option>
          {statuses.map((s) => <option key={s} value={s}>{statusNames[locale][s]}</option>)}
        </select>
      </div>
      {error && (
        <Notice tone="error">
          <span>{explain(locale, error.code, reason(error))}</span>
          <IconButton name="close" label={t.close} onClick={() => setError(null)} />
        </Notice>
      )}
      {refused.length > 0 && (
        <Notice tone="error">
          <ul>{refused.map((file, i) => <li key={i}>{file.name} · {explain(locale, file.error.code, reason(file.error))}</li>)}</ul>
          <IconButton name="close" label={t.close} onClick={() => setRefused([])} />
        </Notice>
      )}
      {job && <JobNotice job={job} onChange={update} />}
      {!list ? !error && <p className="quiet">{t.loading}</p> : list.items.length ? (
        <ul className="article-list">
          {list.items.map((a) => (
            <li key={a.id}>
              <Link href={'/admin/news/' + a.id}>{a.title || t.untitled}</Link>
              <span>{a.locale.toUpperCase()}</span>
              <span>{a.topic && newsCopy[locale].topics[a.topic] + ' · '}{newsCopy[locale].categories[a.category]}</span>
              <span data-status={a.failed ? 'failed' : a.status}>
                {statusNames[locale][a.status]}{a.live && a.status !== 'published' && ` · ${t.live}`}{a.failed && ` · ${t.failed}`}
              </span>
              {role !== 'author' && <span className="article-author">{a.author}</span>}
              <time dateTime={a.savedAt}>{formatTime(a.savedAt, locale)}</time>
              {a.removal && <IconButton name="trash" label={`${a.removal === 'withdraw' ? t.deleteLive : t.deleteDraft}: ${a.title || t.untitled}`} onClick={() => remove(a)} />}
            </li>
          ))}
        </ul>
      ) : <p className="empty">{filter.q || filter.status || filter.topic || filter.category ? t.noMatches : t.none}</p>}
      {list && <Pager page={filter.page} more={list.more} onPage={(page) => change({ page })} />}
    </>
  );
}
