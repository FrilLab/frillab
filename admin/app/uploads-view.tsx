import { Button } from '../../src/components/ui/button';
import { explain } from './copy';
import { formatBytes, IconButton, useCopy } from './ui';
import type { UploadItem, useUploads } from './uploads';

/** Compare, describe and confirm in one place, without leaving the page. */
export function UploadList({ uploads, action }: { uploads: ReturnType<typeof useUploads>; action: string }) {
  const [t, locale] = useCopy();
  return (
    <ul className="uploads" aria-live="polite">
      {uploads.items.map((item) => (
        <li key={item.id} data-state={item.state}>
          {item.preview ? <img src={item.preview} alt="" /> : <span className="upload-blank" />}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void (item.state === 'failed' ? uploads.retry(item) : uploads.upload(item));
            }}>
            <p className="upload-name">{item.name}</p>
            <Status item={item} />
            {item.state !== 'optimizing' && item.preview && (
              <input
                value={item.alt}
                onChange={(e) => uploads.patch(item.id, { alt: e.target.value })}
                aria-label={t.alt} placeholder={t.alt} required maxLength={300}
                disabled={item.state === 'uploading'}
              />
            )}
            {item.purpose === 'clip' && (
              <input value={item.reason} onChange={(e) => uploads.patch(item.id, { reason: e.target.value })} aria-label={t.whyClip} placeholder={t.whyClip} required maxLength={200} />
            )}
            {(item.state === 'ready' || item.state === 'failed') && (
              <Button type="submit" size="sm">{item.state === 'failed' ? t.retry : item.target === 'cover' ? t.use : action}</Button>
            )}
          </form>
          <IconButton name="close" label={t.cancel} onClick={() => uploads.drop(item.id)} />
          {item.error && <p className="upload-error" role="alert">{explain(locale, item.error.code, item.error.detail)}</p>}
        </li>
      ))}
    </ul>
  );
}

function Status({ item }: { item: UploadItem }) {
  const [t] = useCopy();
  if (item.state === 'optimizing') return <p className="upload-size">{formatBytes(item.sourceBytes)} · {t.optimizing}</p>;
  if (item.state === 'uploading') return <progress value={item.progress} aria-label={t.uploading} />;
  if (item.existing) return <p className="upload-size">{t.alreadyStored}</p>;
  if (!item.result) return null;
  const [file] = item.result.files;
  const saved = Math.round((1 - file.bytes.length / item.sourceBytes) * 100);
  return (
    <p className="upload-size" data-testid="upload-size">
      {formatBytes(item.sourceBytes)} → {formatBytes(file.bytes.length)}
      {saved > 0 && ` (−${saved}%)`}
      {file.width && ` · ${file.width}×${file.height}`}
    </p>
  );
}
