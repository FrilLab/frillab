import { type ClipboardEvent, type KeyboardEvent, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../src/components/ui/button';
import { ArticleView } from '../../src/news/article';
import { newsCopy, newsHome } from '../../src/news/copy';
import { newArticle, slugify } from '../../news/draft';
import { renderMarkdown, youtubeId } from '../../news/markdown';
import { type Article, categories, defaultLicense, type License, licenses, newsLocales, type NewsLocale, showsAiNotice, topics } from '../../news/schema';
import { api, exportFile, type Library, type Linkable, mediaFile, type MediaRecord, RequestError, type Stored } from './api';
import { explain, statusNames } from './copy';
import { FileDrop, isMarkdown } from './file-drop';
import { HistoryPanel } from './history';
import { MediaGrid } from './media';
import { Split } from './split';
import { Field, IconButton, Link, navigate, Notice, Pager, useCopy, useSession, useTitle } from './ui';
import { useUploads } from './uploads';
import { UploadList } from './uploads-view';
import { type Draft, forgetBackup, unsentDraft, useDocument } from './use-document';
import { bodyStart, pastedDocument, useSource } from './use-source';

export function EditorPage({ id }: { id: string }) {
  const [t, locale] = useCopy();
  const [loaded, setLoaded] = useState<{ draft: Draft; stored: Stored | null } | null>(null);
  const [error, setError] = useState<RequestError | null>(null);
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const target = (query.get('locale') ?? locale) as NewsLocale;
    const load = async () => {
      if (id !== 'new') {
        const stored = await api.article(id);
        return { draft: { article: stored.article, body: stored.body }, stored };
      }
      const article = newArticle(target);
      const unsent = unsentDraft();
      return { draft: { article: unsent ? { ...article, id: unsent, slug: unsent, translationKey: unsent } : article, body: '' }, stored: null };
    };
    load().then(setLoaded, setError);
    // The page is remounted per article, and the UI language must not reset a draft.
    // eslint-disable-next-line react/exhaustive-deps
  }, [id]);
  if (error) return <Notice tone="error">{explain(locale, error.code, error.detail)}</Notice>;
  if (!loaded) return <p className="quiet">{t.loading}</p>;
  return <Editor initial={loaded.draft} loaded={loaded.stored} />;
}

const viewKey = 'frillab:editor-view';
type View = 'form' | 'source';
type Highlighter = (code: string, language: string) => string | null;

function Editor({ initial, loaded }: { initial: Draft; loaded: Stored | null }) {
  const [t, locale] = useCopy();
  const onCreated = useCallback((id: string) => history.replaceState(null, '', '/admin/news/' + id), []);
  const doc = useDocument(initial, loaded, onCreated);
  const { draft, stored, state, edit } = doc;
  const { article, body } = draft;
  useTitle(article.title || t.untitled);
  const [view, setView] = useState<View>(() => (localStorage.getItem(viewKey) === 'source' ? 'source' : 'form'));
  /**
   * Whether the licence is still the suggestion for an article begun here. Once someone chose,
   * wrote or brought in the terms, only they may change: free terms cannot be taken back.
   */
  const [suggesting, setSuggesting] = useState(!loaded);
  const source = useSource(draft, doc.fixedId, edit);
  const writeSource = (text: string) => {
    setSuggesting(false);
    return source.write(text);
  };
  /** Text that is not a document yet. Nothing may be saved or published as if it were. */
  const broken = view === 'source' && source.issues.length > 0;
  /** Counts pasted documents: fields that keep their own text start again. */
  const [pasted, setPasted] = useState(0);
  const [pane, setPane] = useState<'write' | 'preview'>('write');
  const [panel, setPanel] = useState<'history' | 'library' | 'cover' | 'changes' | null>(null);
  const [library, setLibrary] = useState<Library | null>(null);
  const [libraryPage, setLibraryPage] = useState(1);
  /** Published, but old copies may still be shown for some minutes. */
  const [late, setLate] = useState(false);
  const session = useSession();
  /** Set once a direct approval stopped at the sources. */
  const [askSources, setAskSources] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [highlight, setHighlight] = useState<{ run: Highlighter } | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const status = state === 'saved' && stored ? stored.article.status : 'draft';
  const admin = session.role === 'admin';
  // Unsaved text becomes a draft of the person typing it, so what counts is what they may do with that.
  const may = (action: Stored['actions'][number]) =>
    state === 'saved' && stored ? stored.actions.includes(action) : action === 'submit' || (admin && (action === 'approve' || action === 'publish'));
  const locked = stored !== null && !stored.actions.includes('edit');
  const reviewing = status === 'review' && may('approve');
  const checkSources = article.sources.length > 0 && (reviewing || (askSources && status === 'draft'));

  useEffect(() => {
    if (body.includes('```') && !highlight) void import('../../news/highlight').then((m) => setHighlight({ run: m.highlight }));
  }, [body, highlight]);

  useEffect(() => {
    if (!broken) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [broken]);
  const leaveSource = () => {
    if (broken && !confirm(t.leaveSource)) return false;
    if (broken) source.reset();
    return true;
  };
  const show = (next: View) => {
    if (next === view || !leaveSource()) return;
    localStorage.setItem(viewKey, next);
    setPanel(null);
    setView(next);
  };

  /** Every action works on saved text, so what is reviewed is what is on screen. */
  const act = async (task: (saved: Stored) => Promise<Stored | void>) => {
    setBusy(true);
    const saved = state === 'saved' && stored ? stored : await doc.save(false);
    if (saved) {
      try {
        await doc.step(() => task(saved));
      } catch (e) {
        doc.setError(e as RequestError);
      }
    }
    setBusy(false);
  };
  /** Public, and this person may take it down. */
  const live = Boolean(stored?.actions.includes('archive'));
  /** Not through `act`: text that cannot be saved must not stand in the way of deleting it. */
  const remove = async () => {
    if (!confirm(live ? t.confirmDeleteLive : t.confirmDelete)) return;
    setBusy(true);
    try {
      if (live) await doc.step(async () => void (await api.publish([article.id], 'delete')));
      else await doc.step(() => api.removeLatest(article.id));
      forgetBackup(article.id);
      navigate('/admin/news');
    } catch (e) {
      doc.setError(e as RequestError);
      setBusy(false);
    }
  };
  const approve = async (saved: Stored) => {
    try {
      const next = await api.approve(saved.article.id, saved.etag, saved.contentHash, confirmed);
      setAskSources(false);
      setConfirmed(false);
      return next;
    } catch (e) {
      // Not a failure: the text passed every check, and only the author can vouch for the sources.
      if ((e as RequestError).code !== 'sources.unconfirmed') throw e;
      setAskSources(true);
      return null;
    }
  };
  const publish = (action: 'publish' | 'archive') =>
    act(async (saved) => {
      if (action === 'publish' && saved.article.status !== 'approved') {
        const next = await approve(saved);
        if (next?.article.status !== 'approved') return next ?? undefined;
        doc.accept(next);
      }
      setLate(!(await api.publish([saved.article.id], action)).fresh);
      return api.article(saved.article.id);
    });

  const insert = (before: string, after = '', block = false) => {
      const input = area.current;
      const text = input?.value ?? '';
      const inBody = input && (view === 'form' || input.selectionStart >= bodyStart(text));
      const [start, end] = inBody ? [input.selectionStart, input.selectionEnd] : [text.length, text.length];
      const lead = block && start > 0 && !text.slice(0, start).endsWith('\n\n') ? (text[start - 1] === '\n' ? '\n' : '\n\n') : '';
      const picked = text.slice(start, end);
      const next = text.slice(0, start) + lead + before + picked + after + text.slice(end);
      if (view === 'source') writeSource(next);
      else edit(null, next);
      const caret = start + lead.length + before.length;
      requestAnimationFrame(() => {
        input?.focus();
        input?.setSelectionRange(caret, caret + picked.length);
      });
  };
  const place = (media: MediaRecord, alt: string, cover: boolean) => {
      if (cover) edit({ cover: { media: media.id, alt } });
      else if (media.kind === 'image' || media.kind === 'svg') insert(`![${alt.replace(/[[\]\\]/g, '')}](media:${media.id})\n\n`, '', true);
      else insert(`[${media.name.replace(/[[\]\\]/g, '')}](media:${media.id})`);
  };
  const uploads = useUploads((media, item) => place(media, item.alt || media.alt, item.target === 'cover'));
  const loadLibrary = (target: typeof panel, page: number) => {
    setLibraryPage(page);
    void api.media({ view: target === 'cover' ? 'images' : 'all', page }).then(setLibrary, doc.setError);
  };
  const open = (next: typeof panel) => {
    setPanel(panel === next ? null : next);
    if (next === 'library' || next === 'cover') loadLibrary(next, 1);
  };

  /** Only on an untouched new article, where nothing can be lost by opening another one. */
  const untouched = !stored && state === 'saved' && !doc.backup && !uploads.items.length;
  const importFile = (files: File[]) => {
    if (files.length !== 1 || !isMarkdown(files[0])) return false;
    void files[0].text().then(api.import).then(({ id }) => navigate('/admin/news/' + id), doc.setError);
    return true;
  };

  const onPaste = (event: ClipboardEvent) => {
    const files = [...event.clipboardData.files];
    const document = untouched ? pastedDocument(event.clipboardData.getData('text/plain')) : null;
    if (document) {
      event.preventDefault();
      // With a mistake in it, the text is shown where it can be corrected.
      if (!writeSource(document)) setView('source');
      setPasted(pasted + 1);
      return;
    }
    if (!files.length) return;
    event.preventDefault();
    uploads.add(files, 'article');
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
    const key = event.key.toLowerCase();
    if (key === 's') void (broken || doc.save(false));
    else if (event.target === area.current && key === 'b') insert('**', '**');
    else if (event.target === area.current && key === 'k') insert('[', '](https://)');
    else return;
    event.preventDefault();
  };

  const issues = doc.error?.issues.length ? doc.error.issues : (stored?.validation?.issues ?? []);
  const fresh = state === 'saved' || Boolean(doc.error?.issues.length);
  const saveLabel = { saved: stored ? t.saved : '', unsaved: t.unsaved, saving: t.saving, failed: t.saveFailed, conflict: t.saveFailed }[state];

  return (
    <div className="editor" onKeyDown={onKeyDown}>
      {untouched && <FileDrop take={importFile} />}
      <div className="editor-bar">
        <IconButton name="back" label={t.back} onClick={() => leaveSource() && navigate('/admin/news')} />
        <p className="editor-state" role="status">
          <span data-status={status}>{statusNames[locale][status]}</span>
          <span data-testid="save-state">{locked ? t.readOnly : broken ? t.saveFailed : saveLabel}</span>
        </p>
        <div className="actions">
          <Button className="pane-toggle" variant="ghost" size="sm" aria-pressed={pane === 'preview'} onClick={() => setPane(pane === 'write' ? 'preview' : 'write')}>
            {pane === 'write' ? t.preview : t.write}
          </Button>
          {stored && <IconButton name="history" label={t.history} aria-expanded={panel === 'history'} onClick={() => open('history')} />}
          {(live || stored?.actions.includes('delete')) && <IconButton name="trash" label={live ? t.deleteLive : t.deleteDraft} disabled={busy} onClick={() => void remove()} />}
          {stored?.published && (
            <Button variant="ghost" size="sm" asChild>
              <a href={`${session.siteUrl}${newsHome(article.locale)}/${stored.published.slug}`} target="_blank" rel="noopener">{t.view}</a>
            </Button>
          )}
          {status !== 'draft' && may('return') && (stored?.author === session.name || status === 'archived'
            ? <Button variant="ghost" size="sm" disabled={busy || broken} onClick={() => void act((s) => api.sendBack(s.article.id, s.etag))}>{t.returnDraft}</Button>
            : <Button variant="ghost" size="sm" disabled={busy || broken} aria-expanded={panel === 'changes'} onClick={() => open('changes')}>{t.requestChanges}</Button>)}
          {status === 'draft' && may('submit') && <Button variant={admin ? 'ghost' : 'default'} size="sm" disabled={busy || broken} onClick={() => void act((s) => api.submit(s.article.id, s.etag))}>{t.submit}</Button>}
          {reviewing && <Button size="sm" disabled={busy || broken || (checkSources && !confirmed)} onClick={() => void act(async (s) => (await approve(s)) ?? undefined)}>{t.approve}</Button>}
          {((status === 'draft' && admin) || (status === 'approved' && may('publish'))) && (
            <Button size="sm" disabled={busy || broken || (checkSources && !confirmed)} onClick={() => void publish('publish')}>{t.publish}</Button>
          )}
        </div>
      </div>

      {doc.backup && (
        <Notice>
          <span>{t.recovered}</span>
          <Button size="sm" variant="outline" onClick={() => { setSuggesting(false); doc.recover(); }}>{t.restore}</Button>
          <Button size="sm" variant="ghost" onClick={doc.discardBackup}>{t.discard}</Button>
        </Notice>
      )}
      {state === 'conflict' ? (
        <Notice tone="error">
          <span>{t.conflict}</span>
          <Button size="sm" variant="outline" onClick={() => void doc.resolve('theirs')}>{t.useTheirs}</Button>
          <Button size="sm" variant="ghost" onClick={() => void doc.resolve('mine')}>{t.keepMine}</Button>
        </Notice>
      ) : doc.error && !doc.error.issues.length && (
        <Notice tone="error">
          <span>{doc.error.code === 'auth.required' ? t.signInAgain : explain(locale, doc.error.code, doc.error.detail)}</span>
          {state === 'failed' && <Button size="sm" variant="outline" onClick={() => void doc.save(false)}>{t.retry}</Button>}
        </Notice>
      )}
      {late && <Notice><span>{t.cacheLate}</span><IconButton name="close" label={t.close} onClick={() => setLate(false)} /></Notice>}
      {stored?.reviewNote && status === 'draft' && <Notice>{t.changesRequested}: {stored.reviewNote}</Notice>}
      {panel === 'changes' && (
        <form className="changes" onSubmit={(e) => { e.preventDefault(); void act((s) => api.sendBack(s.article.id, s.etag, note)).then(() => { setPanel(null); setNote(''); }); }}>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} aria-label={t.changesNote} placeholder={t.changesNote} maxLength={1000} rows={2} autoFocus />
          <Button type="submit" size="sm" disabled={busy || broken}>{t.send}</Button>
        </form>
      )}
      {checkSources && (
        <Notice>
          {askSources && <span>{t.confirmFirst}</span>}
          <label className="check"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> {t.confirmSources}</label>
          {article.sources.map((s) => <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a>)}
        </Notice>
      )}
      {fresh && issues.length > 0 && (
        <Notice tone={issues.some((i) => i.level === 'error') ? 'error' : 'info'}>
          <div>
            <strong>{issues.some((i) => i.level === 'error') ? t.issues : t.warnings}</strong>
            <ul>{issues.map((i, n) => <li key={n} data-level={i.level}>{explain(locale, i.code, [i.code.startsWith('schema.') && i.path, i.detail].filter(Boolean).join(' '))}</li>)}</ul>
          </div>
        </Notice>
      )}
      {panel === 'history' && stored && (
        <HistoryPanel
          stored={stored} onClose={() => setPanel(null)}
          onRestore={(revision) => void act((s) => api.restore(s.article.id, s.etag, revision).then((next) => { doc.accept(next, true); setSuggesting(false); setPanel(null); }))}
        />
      )}
      {(panel === 'library' || panel === 'cover') && library && (
        <section className="panel" aria-label={t.library}>
          <div className="panel-head"><h2>{t.library}</h2><IconButton name="close" label={t.close} onClick={() => setPanel(null)} /></div>
          <MediaGrid
            items={library.items}
            onPick={(m) => { place(m, m.alt, panel === 'cover'); setPanel(null); }}
          />
          <Pager page={libraryPage} more={library.more} onPage={(page) => loadLibrary(panel, page)} />
        </section>
      )}

      <div className="filters" role="group" aria-label={t.writeView}>
        {(['form', 'source'] as const).map((key) => (
          <button key={key} type="button" aria-pressed={view === key} onClick={() => show(key)}>{key === 'form' ? t.formView : t.sourceView}</button>
        ))}
      </div>
      <Split
        pane={pane}
        left={<fieldset className="write" disabled={locked}>
          <legend className="sr-only">{t.write}</legend>
          {view === 'form' && (
            <>
          <textarea
            className="title-input" rows={1} aria-label={t.title} placeholder={t.title} value={article.title} maxLength={160}
            onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.preventDefault()}
            onChange={(e) => {
              const title = e.target.value.replace(/\n/g, ' ');
              const automatic = !stored?.published && [slugify(article.title), article.id].includes(article.slug);
              edit({ title, ...(automatic ? { slug: slugify(title) || article.id } : {}) });
            }}
          />
          <textarea className="summary-input" rows={2} aria-label={t.description} placeholder={t.description} value={article.description} maxLength={320} onChange={(e) => edit({ description: e.target.value })} />
          <Details key={pasted} article={article} stored={stored} edit={edit} suggesting={suggesting} onLicense={() => setSuggesting(false)} onCoverFile={(f) => uploads.add(f, 'cover')} onCoverLibrary={() => open('cover')} onError={doc.setError} />
            </>
          )}
          <div className="format" role="toolbar" aria-label={t.body}>
            <IconButton name="heading" label={t.heading} onClick={() => insert('## ', '', true)} />
            <IconButton name="bold" label={t.bold + ' (⌘B)'} onClick={() => insert('**', '**')} />
            <IconButton name="link" label={t.link + ' (⌘K)'} onClick={() => insert('[', '](https://)')} />
            <IconButton name="list" label={t.list} onClick={() => insert('- ', '', true)} />
            <IconButton name="quote" label={t.quote} onClick={() => insert('> ', '', true)} />
            <IconButton name="fold" label={t.fold} onClick={() => insert(':::details ', `\n${t.foldText}\n:::\n`, true)} />
            <IconButton name="code" label={t.code} onClick={() => insert('```\n', '\n```\n', true)} />
            <Button variant="ghost" size="icon" asChild>
              <label title={t.image}>
                <span className="sr-only">{t.image}</span>
                <svg aria-hidden="true" viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M2.5 3.5h11v9h-11zM5.5 6.5h.01M3 11.5l3.5-3 2 2 2-1.5 2.5 2" /></svg>
                <input type="file" multiple className="sr-only" data-testid="article-file" onChange={(e) => { uploads.add(e.target.files ?? [], 'article'); e.target.value = ''; }} />
              </label>
            </Button>
            <IconButton name="library" label={t.library} aria-expanded={panel === 'library'} onClick={() => open('library')} />
          </div>
          {broken && (
            <Notice tone="error">
              <div>
                <strong>{t.sourceBroken}</strong>
                <ul>{source.issues.map((i, n) => <li key={n}>{explain(locale, i.code, [i.path, i.detail].filter(Boolean).join(' '))}</li>)}</ul>
              </div>
            </Notice>
          )}
          <textarea
            ref={area} className="body-input" spellCheck={view === 'form'}
            aria-label={view === 'form' ? t.body : t.sourceView} placeholder={view === 'form' ? t.body : undefined}
            value={view === 'form' ? body : source.text}
            onChange={(e) => (view === 'form' ? edit(null, e.target.value) : writeSource(e.target.value))} onPaste={onPaste}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              if (!e.dataTransfer.files.length) return;
              e.preventDefault();
              uploads.add(e.dataTransfer.files, 'article');
            }}
          />
        </fieldset>}
        right={<Preview article={article} body={body} highlight={highlight?.run} />}
      />

      {stored && (
        <p className="editor-end">
          <Button variant="ghost" size="sm" asChild><a href={exportFile(article.id)} download>{t.export}</a></Button>
          {stored.actions.includes('archive') && <Button variant="ghost" size="sm" disabled={busy || broken} onClick={() => confirm(t.confirmArchive) && void publish('archive')}>{t.archive}</Button>}
        </p>
      )}
      {/* Last and sticky: it stays at the bottom of the window, next to wherever the author is writing. */}
      <UploadList uploads={uploads} action={t.insert} />
    </div>
  );
}

function Preview({ article, body, highlight }: { article: Article; body: string; highlight?: Highlighter }) {
  const [t] = useCopy();
  // Typing stays responsive in long articles; the preview catches up.
  const text = useDeferredValue(body);
  const { html, headings } = useMemo(
    () => renderMarkdown(text, { mediaUrl: mediaFile, highlight, labels: newsCopy[article.locale] }),
    [text, highlight, article.locale],
  );
  return (
    <section className="preview" aria-label={t.preview}
      onClickCapture={(e) => (e.target as Element).closest('a') && e.preventDefault()}>
      <ArticleView article={article} html={html} headings={headings} media={{ url: mediaFile, info: () => undefined }} />
    </section>
  );
}

function Details({ article, stored, edit, suggesting, onLicense, onCoverFile, onCoverLibrary, onError }: {
  article: Article;
  stored: Stored | null;
  edit: (change: Partial<Article>) => void;
  suggesting: boolean;
  onLicense: () => void;
  onCoverFile: (files: Iterable<File>) => void;
  onCoverLibrary: () => void;
  onError: (error: RequestError) => void;
}) {
  const [t, locale] = useCopy();
  const { cover, video, sources, origin } = article;
  const [tags, setTags] = useState(article.tags.join(', '));
  const [url, setUrl] = useState(video ? 'https://www.youtube.com/watch?v=' + video.id : '');
  const captions = useUploads((media) => {
    if (media.kind !== 'caption') return onError(new RequestError(0, 'video.caption_type'));
    if (article.video) edit({ video: { ...article.video, captions: [...article.video.captions.filter((c) => c.media !== media.id), { locale: article.locale, media: media.id }] } });
  });
  // Fixed at mount, so the first autosave does not close it while someone types in it.
  const [open] = useState(!stored);
  const setSource = (at: number, change: Partial<Article['sources'][number]>) =>
    edit({ sources: sources.map((s, i) => (i === at ? Object.fromEntries(Object.entries({ ...s, ...change }).filter(([, v]) => v !== '' || change.title === v || change.url === v)) as typeof s : s)) });
  return (
    <details className="details" open={open}>
      <summary>{t.details}<span className="quiet"> {article.topic && newsCopy[locale].topics[article.topic] + ' · '}{newsCopy[locale].categories[article.category]} · {newsCopy[article.locale].language}{sources.length > 0 && ` · ${t.sources} ${sources.length}`}</span></summary>
      <div className="fields">
        <Field label={newsCopy[locale].topic}>
          <select value={article.topic ?? ''} onChange={(e) => edit({ topic: (e.target.value || undefined) as Article['topic'] })}>
            <option value="">—</option>
            {topics.map((c) => <option key={c} value={c}>{newsCopy[locale].topics[c]}</option>)}
          </select>
        </Field>
        <Field label={t.category}>
          <select value={article.category} onChange={(e) => edit({ category: e.target.value as Article['category'] })}>
            {categories.map((c) => <option key={c} value={c}>{newsCopy[locale].categories[c]}</option>)}
          </select>
        </Field>
        <Field label={t.locale}>
          <select value={article.locale} disabled={Boolean(stored?.published)} onChange={(e) => edit({ locale: e.target.value as NewsLocale })}>
            {newsLocales.map((l) => <option key={l} value={l} disabled={stored?.translations.some((s) => s.locale === l)}>{newsCopy[l].language}</option>)}
          </select>
        </Field>
        <Field label={t.author}>
          <input value={article.author} maxLength={80} onChange={(e) => edit({ author: e.target.value })} onBlur={() => article.author.trim() || edit({ author: 'FrilLab' })} />
        </Field>
        <Field label={t.tags} hint={t.tagsHint}>
          <input value={tags} onChange={(e) => { setTags(e.target.value); edit({ tags: [...new Set(e.target.value.split(',').map(slugify).filter(Boolean))].slice(0, 8) }); }} />
        </Field>
        <Field label={t.slug} hint={`${newsHome(article.locale)}/`}>
          <input value={article.slug} onChange={(e) => edit({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-{2,}/g, '-').slice(0, 96) })} onBlur={() => edit({ slug: slugify(article.slug) || article.id })} />
        </Field>
      </div>

      <div className="field">
        <span>{t.cover}</span>
        <div className="cover-row">
          {cover && <img src={mediaFile(cover.media)} alt="" />}
          <Button variant="outline" size="sm" asChild>
            <label>{t.choose}<input type="file" accept="image/*" className="sr-only" data-testid="cover-file" onChange={(e) => { onCoverFile(e.target.files ?? []); e.target.value = ''; }} /></label>
          </Button>
          <Button variant="ghost" size="sm" onClick={onCoverLibrary}>{t.library}</Button>
          {cover && <IconButton name="close" label={t.remove} onClick={() => edit({ cover: null })} />}
        </div>
        {cover && (
          <div className="fields">
            <input aria-label={t.alt} placeholder={t.alt} value={cover.alt} maxLength={300} onChange={(e) => edit({ cover: { ...cover, alt: e.target.value } })} />
            <input aria-label={t.caption} placeholder={t.caption} value={cover.caption ?? ''} maxLength={300} onChange={(e) => edit({ cover: { ...cover, caption: e.target.value || undefined } })} />
          </div>
        )}
      </div>

      <Field label={t.video}>
        <input type="url" value={url} placeholder="https://www.youtube.com/watch?v=" onChange={(e) => {
          setUrl(e.target.value);
          const id = youtubeId(e.target.value);
          if (id) edit({ video: { provider: 'youtube', title: article.title || 'YouTube', captions: [], ...video, id } });
          else if (!e.target.value.trim()) edit({ video: null });
        }} />
      </Field>
      {video && (
        <>
          <Field label={t.videoTitle}><input value={video.title} maxLength={200} onChange={(e) => edit({ video: { ...video, title: e.target.value } })} /></Field>
          <Field label={t.transcript}><textarea rows={3} value={video.transcript ?? ''} onChange={(e) => edit({ video: { ...video, transcript: e.target.value || undefined } })} /></Field>
          <div className="cover-row">
            <Button variant="outline" size="sm" asChild>
              <label>{t.addCaptions}<input type="file" accept=".vtt,.srt" className="sr-only" onChange={(e) => { captions.add(e.target.files ?? [], 'article'); e.target.value = ''; }} /></label>
            </Button>
            {video.captions.map((c) => (
              <Button key={c.media} variant="ghost" size="sm" onClick={() => edit({ video: { ...video, captions: video.captions.filter((x) => x !== c) } })}>
                {newsCopy[c.locale].language} {c.media.split('.')[1].toUpperCase()} ×
              </Button>
            ))}
          </div>
          <UploadList uploads={captions} action={t.use} />
        </>
      )}

      <div className="field">
        <span>{t.sources}</span>
        {sources.map((source, i) => (
          <div key={i} className="source">
            <input aria-label={t.sourceUrl} placeholder="https://" type="url" value={source.url} onChange={(e) => setSource(i, { url: e.target.value })} />
            <input aria-label={t.sourceTitle} placeholder={t.sourceTitle} value={source.title} onChange={(e) => setSource(i, { title: e.target.value })} />
            <input aria-label={t.publisher} placeholder={t.publisher} value={source.publisher ?? ''} onChange={(e) => setSource(i, { publisher: e.target.value })} />
            <input aria-label={t.supports} placeholder={t.supports} value={source.supports ?? ''} onChange={(e) => setSource(i, { supports: e.target.value })} />
            <IconButton name="close" label={t.remove} onClick={() => edit({ sources: sources.filter((_, n) => n !== i) })} />
          </div>
        ))}
        <Button variant="ghost" size="sm" onClick={() => edit({ sources: [...sources, { title: '', url: '', accessedAt: new Date().toISOString().slice(0, 10) }] })}>+ {t.addSource}</Button>
      </div>

      <div className="field">
        <span>{t.aiNotice}</span>
        <label className="check"><input type="checkbox" checked={showsAiNotice(article)} onChange={(e) => {
          const aiNotice = e.target.checked;
          edit({ aiNotice, ...(suggesting ? { license: defaultLicense({ ...article, aiNotice }) } : {}) });
        }} /> {newsCopy[article.locale].aiAssisted}</label>
      </div>

      <Field label={t.license}>
        <select value={article.license ?? ''} onChange={(e) => { onLicense(); edit({ license: (e.target.value || undefined) as License | undefined }); }}>
          <option value="">{t.noLicense}</option>
          {licenses.map((l) => <option key={l} value={l}>{newsCopy[locale].licenses[l].name}</option>)}
        </select>
      </Field>
      {origin?.license !== undefined && (
        <Field label={`${t.license} (${origin.tool})`}>
          <input value={origin.license} maxLength={200} onChange={(e) => edit({ origin: { ...origin, license: e.target.value || undefined } })} />
        </Field>
      )}
      <LinkedArticle article={article} edit={edit} onError={onError} />
    </details>
  );
}

/** Joins articles that were written separately. Each keeps its own text and sources; readers see one entry with both languages. */
function LinkedArticle({ article, edit, onError }: { article: Article; edit: (change: Partial<Article>) => void; onError: (error: RequestError) => void }) {
  const [t] = useCopy();
  const [found, setFound] = useState<Linkable[]>([]);
  const { id, locale, translationKey } = article;
  useEffect(() => {
    let current = true;
    api.linkable(article).then((next) => current && setFound(next), onError);
    return () => void (current = false);
    // Only these decide what can be linked. Typing in the article must not ask again.
    // eslint-disable-next-line react/exhaustive-deps
  }, [id, locale, translationKey]);
  // Articles that are linked already are one choice, because linking joins all of them.
  const keys = [...new Set(found.map((item) => item.translationKey))];
  const linked = found.filter((item) => item.translationKey === translationKey);
  if (!found.length) return null;
  return (
    <div className="field">
      <Field label={t.linked} hint={t.linkedHint}>
        <select value={linked.length ? translationKey : ''} onChange={(e) => edit({ translationKey: e.target.value || crypto.randomUUID() })}>
          <option value="">{t.notLinked}</option>
          {keys.map((key) => (
            <option key={key} value={key}>{found.filter((item) => item.translationKey === key).map((item) => `${item.title || t.untitled} (${newsCopy[item.locale].language})`).join(' · ')}</option>
          ))}
        </select>
      </Field>
      {linked.length > 0 && (
        <p className="quiet translations">
          {linked.map((item) => <Link key={item.id} href={'/admin/news/' + item.id}>{newsCopy[item.locale].language}</Link>)}
        </p>
      )}
    </div>
  );
}
