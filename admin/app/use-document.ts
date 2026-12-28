import { useCallback, useEffect, useRef, useState } from 'react';
import type { Article } from '../../news/schema';
import { api, type RequestError, type Stored } from './api';

export type Draft = { article: Article; body: string };
export type SaveState = 'saved' | 'unsaved' | 'saving' | 'failed' | 'conflict';
type Backup = Draft & { etag: string | null; at: string };

const AUTOSAVE_MS = 2_500;
const backupPrefix = 'frillab:draft:';
const backupKey = (id: string) => backupPrefix + id;
const readBackup = (key: string): Backup | null => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as Backup | null;
  } catch {
    return null;
  }
};
/** For an article that is gone, so its text is not kept in the browser either. */
export const forgetBackup = (id: string) => localStorage.removeItem(backupKey(id));
/** ID of a new article whose text never reached the server, so its page can offer it again. */
export function unsentDraft(): string | null {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(backupPrefix))
    .map(readBackup)
    .filter((b) => b !== null && b.etag === null)
    .sort((a, b) => (a!.at < b!.at ? 1 : -1))[0]?.article.id ?? null;
}
/** Fields the author edits; the rest belongs to the server. */
const content = ({ article, body }: Draft) => {
  const { status: _s, createdAt: _c, updatedAt: _u, publishedAt: _p, aliases: _a, ...rest } = article;
  return JSON.stringify([rest, body.replace(/\s+$/, '')]);
};

/**
 * Keeps one document in sync: autosave, a crash-safe browser copy, and conflict
 * detection. The server always holds the durable version.
 */
export function useDocument(initial: Draft, loaded: Stored | null, onCreated: (id: string) => void) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [stored, setStored] = useState<Stored | null>(loaded);
  const [state, setState] = useState<SaveState>('saved');
  const [error, setError] = useState<RequestError | null>(null);
  const [backup, setBackup] = useState<Backup | null>(() => {
    const value = readBackup(backupKey(initial.article.id));
    return value && content(value) !== content(initial) ? value : null;
  });

  const current = useRef(draft);
  const server = useRef(loaded);
  const running = useRef<Promise<unknown> | null>(null);
  /** ID of a new article on its way to the server, which may already have stored it. */
  const creating = useRef<string | null>(null);
  const baseline = useRef(content(initial));

  const accept = useCallback((next: Stored, replace = false) => {
    server.current = next;
    setStored(next);
    if (replace) {
      current.current = { article: next.article, body: next.body };
      setDraft(current.current);
      baseline.current = content(current.current);
    }
    setError(null);
    // The author may have typed while the server was answering. That text is still unsaved.
    const settled = content(current.current) === baseline.current;
    if (settled) localStorage.removeItem(backupKey(next.article.id));
    setState(settled ? 'saved' : 'unsaved');
  }, []);

  /** Saves now. Requests never overlap, so an older one cannot overwrite a newer one. */
  const save = useCallback(
    async (autosave = false): Promise<Stored | null> => {
      while (running.current) await running.current.catch(() => null);
      const sent = current.current;
      const { id } = sent.article;
      if (server.current && content(sent) === baseline.current && autosave) {
        // Changed and changed back: there is nothing to send, and nothing unsaved either.
        localStorage.removeItem(backupKey(id));
        setState('saved');
        return server.current;
      }
      setState('saving');
      if (!server.current) creating.current = id;
      const task = server.current
        ? api.save(id, server.current.etag, sent.article, sent.body, autosave)
        : api.create(sent.article, sent.body);
      running.current = task;
      try {
        const next = await task;
        const isNew = !server.current;
        server.current = next;
        setStored(next);
        setError(null);
        // Compare with what was sent: the server trims text the author is still typing.
        baseline.current = content(sent);
        const settled = content(current.current) === baseline.current;
        if (settled) localStorage.removeItem(backupKey(id));
        setState(settled ? 'saved' : 'unsaved');
        if (isNew) onCreated(id);
        return next;
      } catch (e) {
        const failure = e as RequestError;
        setError(failure);
        setState(['article.conflict', 'article.exists'].includes(failure.code) ? 'conflict' : 'failed');
        return null;
      } finally {
        creating.current = null;
        running.current = null;
      }
    },
    [onCreated],
  );

  /** Runs a workflow step in the same queue as saving, so neither sees a stale version. */
  const step = useCallback(
    async (task: () => Promise<Stored | void>) => {
      while (running.current) await running.current.catch(() => null);
      const work = task().then((next) => next && accept(next));
      running.current = work;
      try {
        await work;
      } finally {
        running.current = null;
      }
    },
    [accept],
  );

  /** The ID this article has to keep, or null while it can still take another one. */
  const fixedId = useCallback(() => server.current?.article.id ?? creating.current, []);

  const edit = useCallback((change: Partial<Article> | null, body?: string) => {
    const previous = current.current;
    const next = { article: { ...previous.article, ...change }, body: body ?? previous.body };
    // A pasted document brings its own ID, which is possible until the article is first saved.
    if (next.article.id !== previous.article.id) localStorage.removeItem(backupKey(previous.article.id));
    current.current = next;
    setDraft(next);
    setState((old) => (old === 'conflict' ? old : 'unsaved'));
    return next;
  }, []);

  useEffect(() => {
    if (state === 'saved' || content(draft) === baseline.current) return;
    try {
      localStorage.setItem(backupKey(draft.article.id), JSON.stringify({ ...draft, etag: server.current?.etag ?? null, at: new Date().toISOString() } satisfies Backup));
    } catch {
      // Storage may be full or disabled. Server autosave still runs.
    }
  }, [draft, state]);
  useEffect(() => {
    if (state !== 'unsaved') return;
    const timer = setTimeout(() => void save(true), AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [draft, save, state]);

  useEffect(() => {
    if (state === 'saved') return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [state]);

  return {
    draft, stored, state, error, setError, fixedId, edit, save, step, accept,
    backup,
    recover: () => {
      if (backup) edit(backup.article, backup.body);
      setBackup(null);
    },
    discardBackup: () => {
      if (backup) localStorage.removeItem(backupKey(backup.article.id));
      setBackup(null);
    },
    /** Conflict: take the server's version, or put this one on top of it. Both stay in history. */
    resolve: async (keep: 'theirs' | 'mine') => {
      const latest = await api.article(current.current.article.id);
      onCreated(latest.article.id);
      if (keep === 'theirs') return accept(latest, true);
      server.current = latest;
      setStored(latest);
      setState('unsaved');
      await save(false);
    },
  };
}
