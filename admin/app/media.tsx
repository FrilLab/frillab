import { useCallback, useEffect, useState } from 'react';
import { Button } from '../../src/components/ui/button';
import { TRASH_GRACE_MS } from '../../news/media/policy';
import { api, type Library, type LibraryItem, mediaFile, RequestError } from './api';
import { explain } from './copy';
import { formatBytes, formatTime, IconButton, Notice, useCopy, useTitle } from './ui';
import { useUploads } from './uploads';
import { UploadList } from './uploads-view';

const visual = (item: LibraryItem) => item.kind === 'image' || item.kind === 'svg';

export function MediaGrid({ items, onPick }: { items: LibraryItem[]; onPick: (item: LibraryItem) => void }) {
  return (
    <ul className="media-grid">
      {items.map((item) => (
        <li key={item.id}>
          <button type="button" onClick={() => onPick(item)} aria-label={item.alt || item.name} title={item.name}>
            {visual(item) ? <img src={mediaFile(item.thumb ?? item.id)} alt="" loading="lazy" /> : <span>{item.id.split('.')[1].toUpperCase()}<small>{item.name}</small></span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function MediaPage() {
  const [t, locale] = useCopy();
  useTitle(t.media);
  const [library, setLibrary] = useState<Library | null>(null);
  const [error, setError] = useState<RequestError | null>(null);
  const [filter, setFilter] = useState<'all' | 'unused' | 'trash'>('all');
  const [openedAt] = useState(() => Date.now());
  const [selected, setSelected] = useState<string | null>(null);
  const load = useCallback(() => api.media().then(setLibrary, setError), []);
  useEffect(() => void load(), [load]);
  const uploads = useUploads(() => void load());
  const run = async (task: () => Promise<unknown>) => {
    setError(null);
    try {
      await task();
      await load();
    } catch (e) {
      setError(e as RequestError);
    }
  };
  if (!library) return error ? <Notice tone="error">{explain(locale, error.code, error.detail)}</Notice> : <p className="quiet">{t.loading}</p>;
  const { usage, incomplete } = library;
  // Thumbnails belong to their cover; listing them separately would only add noise.
  const listed = library.items.filter((m) => m.purpose !== 'thumbnail');
  const items = listed.filter((m) => (filter === 'trash' ? m.trashedAt : !m.trashedAt && (filter === 'all' || !m.used)));
  const item = library.items.find((m) => m.id === selected);
  const saved = usage.sourceBytes - usage.bytes;
  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        uploads.add(e.dataTransfer.files, 'article');
      }}>
      <div className="page-head">
        <h1>{t.media}</h1>
        <Button asChild>
          <label>
            {t.choose}
            <input type="file" multiple className="sr-only" onChange={(e) => { uploads.add(e.target.files ?? [], 'article'); e.target.value = ''; }} />
          </label>
        </Button>
      </div>
      <p className="quiet" data-testid="usage">
        {usage.files} {t.files} · {formatBytes(usage.bytes)} {t.stored}
        {saved > 0 && ` · ${formatBytes(saved)} (${Math.round((saved / usage.sourceBytes) * 100)}%) ${t.reduced}`}
      </p>
      <p className="quiet">
        {Object.entries(usage.byKind).map(([kind, value]) => `${explain(locale, 'kind.' + kind)} ${value.files} · ${formatBytes(value.bytes)}`).join('  /  ')}
      </p>
      {error && <Notice tone="error">{explain(locale, error.code, error.detail)}</Notice>}
      <UploadList uploads={uploads} action={t.save} />
      {incomplete.length > 0 && (
        <Notice tone="error">
          {t.incomplete}: {incomplete.map((u) => (
            <Button key={u.id} variant="link" size="sm" onClick={() => void run(() => api.discardUpload(u.id))}>{u.name} · {t.cleanUp}</Button>
          ))}
        </Notice>
      )}
      <div className="filters">
        {(['all', 'unused', 'trash'] as const).map((key) => (
          <button key={key} type="button" aria-pressed={filter === key} onClick={() => { setFilter(key); setSelected(null); }}>{t[key]}</button>
        ))}
      </div>
      {item && (
        <section className="media-detail" aria-label={item.name}>
          {visual(item) && <img src={mediaFile(item.id)} alt="" />}
          <div>
            <p className="upload-name">{item.name}</p>
            <p className="quiet">
              {formatBytes(item.sourceBytes)} → {formatBytes(item.bytes)}{item.width && ` · ${item.width}×${item.height}`} · {formatTime(item.createdAt, locale)}
            </p>
            {visual(item) && (
              <input key={item.id} defaultValue={item.alt} aria-label={t.alt} placeholder={t.alt} maxLength={300}
                onBlur={(e) => e.target.value !== item.alt && void run(() => api.setAlt(item.id, e.target.value))} />
            )}
            {item.trashedAt ? (
              <>
                <p className="quiet">{t.deletableFrom}: {formatTime(new Date(Date.parse(item.trashedAt) + TRASH_GRACE_MS).toISOString(), locale)}</p>
                <Button size="sm" variant="outline" onClick={() => void run(() => api.untrash(item.id))}>{t.restore}</Button>
                {openedAt - Date.parse(item.trashedAt) >= TRASH_GRACE_MS && (
                  <Button
                    size="sm" variant="destructive"
                    onClick={() => void run(async () => {
                      try {
                        await api.removeMedia(item.id, false);
                      } catch (e) {
                        if ((e as RequestError).code !== 'media.in_history' || !confirm(t.confirmHistory)) throw e;
                        await api.removeMedia(item.id, true);
                      }
                    })}>
                    {t.deleteForever}
                  </Button>
                )}
              </>
            ) : (
              !item.used && <Button size="sm" variant="outline" onClick={() => void run(() => api.trash(item.id))}>{t.moveToTrash}</Button>
            )}
          </div>
          <IconButton name="close" label={t.close} onClick={() => setSelected(null)} />
        </section>
      )}
      {items.length ? <MediaGrid items={items} onPick={(m) => setSelected(m.id)} /> : <p className="empty">{t.none}</p>}
    </div>
  );
}
