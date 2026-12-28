import { type FormEvent, lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '../../src/components/ui/button';
import { api, RequestError, type Session } from './api';
import { type AdminLocale, adminLocales, explain, languageNames, roleNames } from './copy';
import { Dashboard } from './dashboard';
import { MediaPage } from './media';
import { IconButton, Link, LocaleContext, navigate, Notice, SessionContext, useCopy } from './ui';
import { UsersPage } from './users';
import './admin.css';

/** A page from before a deployment asks for a file that is gone. Loading the page again gets the new ones; once, in case that is not the reason. */
const reloaded = 'frillab:reloaded';
const EditorPage = lazy(() =>
  import('./editor').then(
    (m) => {
      sessionStorage.removeItem(reloaded);
      return { default: m.EditorPage };
    },
    (error: unknown) => {
      if (sessionStorage.getItem(reloaded)) throw error;
      sessionStorage.setItem(reloaded, '1');
      location.reload();
      return new Promise<never>(() => {});
    },
  ),
);
const localeKey = 'frillab:admin-locale';
function initialLocale(): AdminLocale {
  const saved = localStorage.getItem(localeKey) ?? navigator.language.slice(0, 2);
  return saved in adminLocales ? (saved as AdminLocale) : 'en';
}

function App() {
  const [locale, setLocale] = useState(initialLocale);
  const [path, setPath] = useState(location.pathname + location.search);
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [error, setError] = useState<RequestError | null>(null);
  useEffect(() => {
    document.documentElement.lang = locale;
    localStorage.setItem(localeKey, locale);
  }, [locale]);
  useEffect(() => {
    const update = () => setPath(location.pathname + location.search);
    addEventListener('popstate', update);
    return () => removeEventListener('popstate', update);
  }, []);
  const load = () =>
    api.session().then(setSession, (e: RequestError) => {
      if (e.status === 401) setSession(null);
      else setError(e);
    });
  useEffect(() => void load(), []);
  const t = adminLocales[locale];
  const route = path.split('?')[0].replace(/\/$/, '');
  useEffect(() => {
    if (route === '/admin') navigate('/admin/news', true);
  }, [route]);
  const signOut = async () => {
    if (session?.signOutUrl) return location.assign(session.signOutUrl);
    await api.logout();
    setSession(null);
  };
  const article = /^\/admin\/news\/([a-z0-9-]+)$/.exec(route)?.[1];
  return (
    <LocaleContext value={locale}>
      <header className="admin-header">
        <div className="admin-shell">
          <Link href="/admin/news" className="brand-wordmark" aria-label="FrilLab"><span className="brand-fril">Fril</span><span className="brand-lab">Lab</span></Link>
          {session && (
            <nav>
              <Link href="/admin/news" aria-current={route.startsWith('/admin/news') ? 'page' : undefined}>{t.articles}</Link>
              <Link href="/admin/media" aria-current={route === '/admin/media' ? 'page' : undefined}>{t.media}</Link>
              {session.role === 'admin' && <Link href="/admin/users" aria-current={route === '/admin/users' ? 'page' : undefined}>{t.users}</Link>}
            </nav>
          )}
          <select value={locale} onChange={(e) => setLocale(e.target.value as AdminLocale)} aria-label={t.language}>
            {Object.entries(languageNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
          {session && <IconButton name="signOut" label={`${t.signOut} (${session.name})`} onClick={() => void signOut()} />}
        </div>
      </header>
      <main className="admin-shell">
        {error ? <Notice tone="error">{explain(locale, error.code, error.detail)}</Notice>
          : session === undefined ? <p className="quiet">{t.loading}</p>
          : session === null ? <Login onDone={() => void load()} />
          : <SessionContext value={session}>{article ? <Suspense fallback={<p className="quiet">{t.loading}</p>}><EditorPage key={path} id={article} /></Suspense>
          : route === '/admin/media' ? <MediaPage />
          : route === '/admin/users' && session.role === 'admin' ? <UsersPage /> : <Dashboard />}</SessionContext>}
      </main>
    </LocaleContext>
  );
}

/** Local development only. In production Cloudflare Access signs people in before this page loads. */
function Login({ onDone }: { onDone: () => void }) {
  const [t, locale] = useCopy();
  const [error, setError] = useState<RequestError | null>(null);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    api.login(String(form.get('key')), String(form.get('user'))).then(onDone, setError);
  };
  return (
    <form className="login" onSubmit={submit}>
      <input name="key" type="password" autoComplete="current-password" aria-label={t.key} placeholder={t.key} required autoFocus />
      <select name="user" aria-label={t.role}>
        {(['admin', 'editor', 'author'] as const).map((role) => <option key={role} value={role}>{roleNames[locale][role]}</option>)}
      </select>
      <Button type="submit">{t.signIn}</Button>
      {error && <p role="alert">{explain(locale, error.code)}</p>}
    </form>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing root');
createRoot(root).render(<App />);
