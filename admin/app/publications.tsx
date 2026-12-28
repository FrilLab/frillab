import { useCallback, useEffect, useState } from 'react';
import { api, type Page, type PublishJob, RequestError } from './api';
import { explain, jobNames } from './copy';
import { useJob } from './dashboard';
import { formatTime, Link, Notice, Pager, useCopy, useTitle } from './ui';

const running = (job: PublishJob) => job.state !== 'done' && job.state !== 'failed';

export function PublicationsPage() {
  const [t, locale] = useCopy();
  useTitle(t.publications);
  const [page, setPage] = useState(1);
  const [jobs, setJobs] = useState<Page<PublishJob> | null>(null);
  const [error, setError] = useState<RequestError | null>(null);
  const load = useCallback(() => api.jobs(page).then(setJobs, setError), [page]);
  useEffect(() => void load(), [load]);
  useJob(jobs?.items.find(running) ?? null, (next) =>
    setJobs((old) => old && { ...old, items: old.items.map((job) => (job.id === next.id ? next : job)) }));
  if (error) return <Notice tone="error">{explain(locale, error.code, error.detail)}</Notice>;
  if (!jobs) return <p className="quiet">{t.loading}</p>;
  return (
    <>
      <div className="page-head"><h1>{t.publications}</h1></div>
      {jobs.items.length ? (
        <ul className="record-list">
          {jobs.items.map((job) => (
            <li key={job.id}>
              <div>
                {job.items.map((item) => (
                  <p key={item.id}>{item.remove && job.state === 'done' ? <strong>{item.title || t.untitled}</strong> : <Link href={'/admin/news/' + item.id}>{item.title || t.untitled}</Link>}{item.action === 'archive' && <span className="quiet"> · {item.remove ? t.deleteLive : t.archive}</span>}</p>
                ))}
                {job.error && <p className="record-error">{explain(locale, job.error)}</p>}
              </div>
              <span data-status={job.state === 'done' ? 'published' : job.state === 'failed' ? 'failed' : 'publishing'}>{jobNames[locale][job.state]}</span>
              <span>{job.by}</span>
              <time dateTime={job.startedAt}>{formatTime(job.startedAt, locale)}</time>
              <span>{job.url && <a href={job.url} target="_blank" rel="noopener noreferrer">{t.pullRequest}</a>}</span>
            </li>
          ))}
        </ul>
      ) : <p className="empty">{t.none}</p>}
      <Pager page={page} more={jobs.more} onPage={setPage} />
    </>
  );
}
