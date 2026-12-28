import { useState } from 'react';
import { DocumentError, type Issue, parseDocument, serializeDocument } from '../../news/document';
import { type Article, defaultLicense } from '../../news/schema';
import type { Draft } from './use-document';

const frontmatter = /^\s*---\r?\n[\s\S]*?\n---(?:\r?\n|$)/;

/** A complete document from the clipboard, or null. Chat tools often wrap one in a code fence. */
export function pastedDocument(text: string): string | null {
  const plain = text.replace(/^\uFEFF/, '').trim();
  const inner = /^(`{3,}|~{3,})(?:markdown|md)?[ \t]*\r?\n([\s\S]*)\n\1$/.exec(plain)?.[2] ?? plain;
  return frontmatter.test(inner) ? inner.trim() + '\n' : null;
}
/** Where the body begins, so that inserting never lands in the frontmatter. */
export const bodyStart = (text: string) => frontmatter.exec(text)?.[0].length ?? 0;

/**
 * The whole document as text. Text that is a valid document becomes the draft at once.
 * Other text stays here with its problems, and the draft keeps the last valid version.
 */
export function useSource(draft: Draft, fixedId: () => string | null, edit: (change: Partial<Article>, body: string) => Draft) {
  const [text, setText] = useState(() => serializeDocument(draft));
  const [issues, setIssues] = useState<Issue[]>([]);
  /** The draft that the text stands for. Another one means it changed outside this text. */
  const [shown, setShown] = useState(draft);
  const show = (next: Draft) => {
    setShown(next);
    setText(serializeDocument(next));
    setIssues([]);
  };
  if (shown !== draft) show(draft);

  const write = (value: string): boolean => {
    setText(value);
    try {
      const { article, body } = parseDocument(value.trimStart(), 'draft');
      const id = fixedId();
      if (id && article.id !== id) throw new DocumentError([{ code: 'article.id_changed', level: 'error', detail: id }]);
      // The server owns the state and the times, whatever the text claims.
      const { status, createdAt, updatedAt, publishedAt, aliases } = draft.article;
      // Optional fields that the text leaves out must go, not keep their old value.
      setShown(edit({ topic: undefined, aiNotice: undefined, license: id ? undefined : defaultLicense(article), ...article, status, createdAt, updatedAt, publishedAt, aliases }, body));
      setIssues([]);
      return true;
    } catch (error) {
      if (!(error instanceof DocumentError)) throw error;
      // YAML counts from the line after the opening ---, and adds an excerpt that is on screen anyway.
      setIssues(error.issues.map((issue) => ({ ...issue, detail: issue.detail?.split('\n')[0].replace(/at line (\d+)/, (_, n) => `at line ${Number(n) + 1}`) })));
      return false;
    }
  };
  return { text, issues, write, reset: () => show(draft) };
}
