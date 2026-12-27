import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../../src/components/ui/button';
import { newsCopy } from '../../src/news/copy';
import { statuses, type Status } from '../../news/schema';
import { api, type ArticleSummary, type PublishJob, RequestError } from './api';
import { explain, statusNames } from './copy';
import { formatTime, IconButton, Link, navigate, Notice, useCopy, useTitle } from './ui';

const POLL_MS = 5_000;

/** Advances a running publish job while anything on screen depends on it. */
export function useJob(job: PublishJob | null, onChange: (job: PublishJob) => void) {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  const id = job && (job.state === 'checking' || job.state === 'deploying') ? job.id : null;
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
  if (job.state === 'done') return null;
  return (
    <Notice tone={job.state === 'failed' ? 'error' : 'info'}>
      <span>
        {job.items.map((i) => i.title).join(', ')} · {job.state === 'failed' ? `${t.failed}: ${explain(locale, job.error ?? 'server.error')}` : job.state === 'checking' ? t.checking : t.deploying}
      </span>
      {job.url && <a href={job.url} target="_blank" rel="noopener noreferrer">{t.pullRequest}</a>}
      {job.state === 'checking' && <Button variant="link" size="sm" onClick={() => void api.cancelJob(job.id).then(onChange, () => {})}>{t.cancel}</Button>}
    </Notice>
  );
}

export function Dashboard() {
  const [t, locale] = useCopy();
  useTitle(t.articles);
  const [articles, setArticles] = useState<ArticleSummary[] | null>(null);
  const [job, setJob] = useState<PublishJob | null>(null);
  const [error, setError] = useState<RequestError | null>(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<Status | ''>('');
  const load = useCallback(
    () => api.articles().then((data) => { setArticles(data.articles); setJob((old) => data.job ?? old); }, setError),
    [],
  );
  useEffect(() => void load(), [load]);
  const update = (next: PublishJob) => {
    setJob(next);
    if (next.state === 'done' || next.state === 'failed') void load();
  };
  useJob(job, update);

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      navigate('/admin/news/' + (await api.import(await file.text())).id);
    } catch (e) {
      setError(e as RequestError);
    }
  };
  const approved = articles?.filter((a) => a.status === 'approved') ?? [];
  const publish = () => {
    setError(null);
    api.publish(approved.map((a) => a.id), 'publish', crypto.randomUUID()).then((next) => { setJob(next); void load(); }, setError);
  };
  const words = query.trim().toLowerCase();
  const shown = articles?.filter(
    (a) => (!status || a.status === status) && (!words || [a.title, a.slug].some((v) => v.toLowerCase().includes(words))),
  );
  return (
    <>
      <div className="page-head">
        <h1>{t.articles}</h1>
        <div className="actions">
          <Button variant="ghost" size="icon" asChild>
            <label title={t.import}>
              <span className="sr-only">{t.import}</span>
              <svg aria-hidden="true" viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M8 10V2.5M5 5l3-3 3 3M3 13h10" /></svg>
              <input type="file" accept=".md,text/markdown" className="sr-only" onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
          </Button>
          {approved.length > 0 && !(job && ['checking', 'deploying'].includes(job.state)) && (
            <Button variant="outline" onClick={publish}>{t.publishAll} ({approved.length})</Button>
          )}
          <Button asChild><Link href="/admin/news/new">{t.create}</Link></Button>
        </div>
      </div>
      <div className="toolbar">
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t.search} placeholder={t.search} />
        <select value={status} onChange={(e) => setStatus(e.target.value as Status | '')} aria-label={t.allStates}>
          <option value="">{t.allStates}</option>
          {statuses.map((s) => <option key={s} value={s}>{statusNames[locale][s]}</option>)}
        </select>
      </div>
      {error && (
        <Notice tone="error">
          <span>{explain(locale, error.code, error.issues.map((i) => [i.path, i.detail].filter(Boolean).join(' ')).join('; ') || error.detail)}</span>
          <IconButton name="close" label={t.close} onClick={() => setError(null)} />
        </Notice>
      )}
      {job && <JobNotice job={job} onChange={update} />}
      {!shown ? !error && <p className="quiet">{t.loading}</p> : shown.length ? (
        <ul className="article-list">
          {shown.map((a) => (
            <li key={a.id}>
              <Link href={'/admin/news/' + a.id}>{a.title || t.untitled}</Link>
              <span>{a.locale.toUpperCase()}</span>
              <span>{newsCopy[locale].categories[a.category]}</span>
              <span data-status={a.failed ? 'failed' : a.status}>
                {statusNames[locale][a.status]}{a.live && a.status !== 'published' && ` · ${t.live}`}{a.failed && ` · ${t.failed}`}
              </span>
              <time dateTime={a.savedAt}>{formatTime(a.savedAt, locale)}</time>
            </li>
          ))}
        </ul>
      ) : <p className="empty">{t.none}</p>}
    </>
  );
}
