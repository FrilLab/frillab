import { useEffect, useState } from 'react';
import { Button } from '../../src/components/ui/button';
import { api, type AuditEvent, type Revision, type RevisionInfo, type Stored } from './api';
import { explain } from './copy';
import { formatTime, IconButton, useCopy } from './ui';

/** Saved versions and workflow events on one timeline. */
export function HistoryPanel({ stored, onRestore, onClose }: { stored: Stored; onRestore: (key: string) => void; onClose: () => void }) {
  const [t, locale] = useCopy();
  const [entries, setEntries] = useState<{ revisions: RevisionInfo[]; events: AuditEvent[] } | null>(null);
  const [open, setOpen] = useState<{ key: string; value: Revision } | null>(null);
  const id = stored.article.id;
  useEffect(() => void api.history(id).then(setEntries, () => setEntries({ revisions: [], events: [] })), [id, stored.revision]);
  const rows = [
    ...(entries?.revisions.map((r) => ({ at: r.at, by: r.by, text: `#${r.revision} ${r.title || t.untitled}`, key: r.key })) ?? []),
    ...(entries?.events.map((e) => ({ at: e.at, by: e.by, text: explain(locale, 'event.' + e.action), key: null })) ?? []),
  ].sort((a, b) => (a.at < b.at ? 1 : -1));
  return (
    <section className="panel" aria-label={t.history}>
      <div className="panel-head"><h2>{t.history}</h2><IconButton name="close" label={t.close} onClick={onClose} /></div>
      {!entries ? <p className="quiet">{t.loading}</p> : (
        <ol className="history">
          {rows.map((row) => (
            <li key={row.at + row.text}>
              <time dateTime={row.at}>{formatTime(row.at, locale)}</time>
              {row.key ? (
                <button type="button" aria-expanded={open?.key === row.key}
                  onClick={() => (open?.key === row.key ? setOpen(null) : void api.revision(id, row.key!).then((value) => setOpen({ key: row.key!, value })))}>
                  {row.text}
                </button>
              ) : <span>{row.text}</span>}
              <span className="quiet">{row.by}</span>
              {open && open.key === row.key && (
                <div className="history-body">
                  <pre>{open.value.body}</pre>
                  {stored.article.status !== 'publishing' && <Button size="sm" variant="outline" onClick={() => onRestore(open.key)}>{t.restore}</Button>}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
