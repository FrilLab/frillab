import { cloneElement, type ComponentProps, createContext, type ReactElement, type ReactNode, useContext, useEffect, useId } from 'react';
import { Button } from '../../src/components/ui/button';
import type { Session } from './api';
import { type AdminCopy, type AdminLocale, adminLocales } from './copy';

export const LocaleContext = createContext<AdminLocale>('en');
export const useCopy = (): [AdminCopy, AdminLocale] => {
  const locale = useContext(LocaleContext);
  return [adminLocales[locale], locale];
};

const paths = {
  back: 'M10 3 5 8l5 5',
  history: 'M3 8a5 5 0 1 0 1.6-3.7L3 6M3 3v3h3M8 5.5V8l2 1.5',
  close: 'm4 4 8 8M12 4l-8 8',
  heading: 'M4 3v10M12 3v10M4 8h8',
  bold: 'M5 3h4a2.5 2.5 0 0 1 0 5H5zm0 5h5a2.5 2.5 0 0 1 0 5H5z',
  link: 'M7 9a2.5 2.5 0 0 0 3.5 0l2-2A2.5 2.5 0 0 0 9 3.5l-1 1M9 7a2.5 2.5 0 0 0-3.5 0l-2 2A2.5 2.5 0 0 0 7 12.5l1-1',
  list: 'M6 4h7M6 8h7M6 12h7M3 4h.01M3 8h.01M3 12h.01',
  fold: 'M3 4l3 2.5L3 9M8 6.5h5M3 13h10',
  quote: 'M3 4v8M6 5h7M6 8h7M6 11h4',
  code: 'm5 5-3 3 3 3m6-6 3 3-3 3M9 3.5 7 12.5',
  image: 'M2.5 3.5h11v9h-11zM5 7h.01M3 11.5 6.5 8.5l2 2 2-1.5 2.5 2',
  library: 'M2.5 2.5h4.5v4.5h-4.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5h-4.5zM9 9h4.5v4.5H9z',
  import: 'M8 2.5v7M5 7l3 3 3-3M3 13h10',
  trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8.5h6l.5-8.5M7 7v3.5M9 7v3.5',
  signOut: 'M7 3H3v10h4M10 5l3 3-3 3M13 8H6',
} as const;
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
export function IconButton({ name, label, ...props }: { name: keyof typeof paths; label: string } & ComponentProps<typeof Button>) {
  return (
    <Button variant="ghost" size="icon" aria-label={label} title={label} {...props}>
      <Icon name={name} />
    </Button>
  );
}
export function Field({ label, children, hint }: { label: string; children: ReactElement<{ id?: string; 'aria-describedby'?: string }>; hint?: string }) {
  const id = useId();
  return (
    <div className="field">
      <span><label htmlFor={id}>{label}</label>{hint && <small id={id + 'h'}> {hint}</small>}</span>
      {cloneElement(children, { id, 'aria-describedby': hint && id + 'h' })}
    </div>
  );
}
export function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'error' }) {
  return <div className="notice" data-tone={tone} role={tone === 'error' ? 'alert' : 'status'}>{children}</div>;
}
export const formatBytes = (bytes: number) => {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return (unit === 0 || value >= 100 ? Math.round(value) : value.toFixed(1)) + ' ' + units[unit];
};
export const formatTime = (iso: string, locale: AdminLocale) =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));

/** Pages without a total: counting every row would cost more than it tells. */
export function Pager({ page, more, onPage }: { page: number; more: boolean; onPage: (page: number) => void }) {
  const [t] = useCopy();
  if (page === 1 && !more) return null;
  return (
    <nav className="news-pages" aria-label={t.page}>
      {page > 1 ? <button type="button" onClick={() => onPage(page - 1)}>← {t.previous}</button> : <span />}
      <span>{page}</span>
      {more ? <button type="button" onClick={() => onPage(page + 1)}>{t.next} →</button> : <span />}
    </nav>
  );
}

export const SessionContext = createContext<Session | null>(null);
export const useSession = () => useContext(SessionContext)!;

export function navigate(path: string, replace = false) {
  history[replace ? 'replaceState' : 'pushState'](null, '', path);
  dispatchEvent(new PopStateEvent('popstate'));
}
/** In-app link that keeps normal browser behaviour for modified clicks. */
export function Link({ href, ...props }: ComponentProps<'a'> & { href: string }) {
  return (
    <a
      href={href}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
        event.preventDefault();
        navigate(href);
      }}
      {...props}
    />
  );
}
export function useTitle(title: string) {
  useEffect(() => {
    document.title = title + ' — FrilLab Admin';
  }, [title]);
}
