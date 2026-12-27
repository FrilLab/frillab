import { parse, stringify } from 'yaml';
import { sha256Hex } from './hash';
import {
  articleSchema,
  draftSchema,
  MAX_BODY_CHARS,
  SCHEMA_VERSION,
  type Article,
} from './schema';

export type Issue = {
  code: string;
  level: 'error' | 'warning';
  path?: string;
  detail?: string;
};
export type Document = { article: Article; body: string };

export class DocumentError extends Error {
  constructor(readonly issues: Issue[]) {
    super(issues.map((i) => [i.code, i.path, i.detail].filter(Boolean).join(' ')).join('; '));
  }
}

/**
 * Upgrades older frontmatter one version at a time. When version 2 arrives, add
 * `1: (old) => ({ ...old, schemaVersion: 2, ... })`; published files stay readable.
 */
const migrations: Record<number, (old: Record<string, unknown>) => Record<string, unknown>> = {};

export function migrate(input: Record<string, unknown>): Record<string, unknown> {
  let current = input;
  while (typeof current.schemaVersion === 'number' && current.schemaVersion < SCHEMA_VERSION) {
    const step = migrations[current.schemaVersion];
    if (!step) break;
    current = step(current);
  }
  return current;
}

export function checkArticle(input: unknown, mode: 'draft' | 'complete'): Article {
  if (typeof input !== 'object' || input === null || Array.isArray(input))
    throw new DocumentError([{ code: 'frontmatter.invalid', level: 'error' }]);
  const schema = mode === 'draft' ? draftSchema : articleSchema;
  const result = schema.safeParse(migrate(input as Record<string, unknown>));
  if (result.success) return result.data;
  throw new DocumentError(
    result.error.issues.map((issue) => ({
      code: 'schema.' + issue.code,
      level: 'error',
      path: issue.path.join('.'),
      detail: issue.message,
    })),
  );
}

export function parseDocument(raw: string, mode: 'draft' | 'complete' = 'complete'): Document {
  const source = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(source);
  if (!match) throw new DocumentError([{ code: 'frontmatter.missing', level: 'error' }]);
  let data: unknown;
  try {
    // Core schema: timestamps stay strings, and aliases cannot expand.
    data = parse(match[1], { schema: 'core', maxAliasCount: 0, uniqueKeys: true });
  } catch (error) {
    throw new DocumentError([
      { code: 'frontmatter.invalid', level: 'error', detail: (error as Error).message },
    ]);
  }
  const body = normalizeBody(source.slice(match[0].length));
  if (body.length > MAX_BODY_CHARS)
    throw new DocumentError([{ code: 'body.too_long', level: 'error' }]);
  return { article: checkArticle(data, mode), body };
}

export const normalizeBody = (body: string) =>
  body.replace(/\r\n?/g, '\n').replace(/^\n+/, '').trimEnd() + '\n';

export function serializeDocument({ article, body }: Document): string {
  return (
    '---\n' + stringify(article, { lineWidth: 0 }) + '---\n\n' + normalizeBody(body)
  );
}

const stable = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(stable)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([, v]) => v !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, v]) => [k, stable(v)]),
        )
      : value;

/**
 * Identifies what a reviewer approved. Workflow fields and times are excluded:
 * the server sets them, so moving through the lifecycle keeps an approval while any
 * content edit voids it.
 */
export function contentHash({ article, body }: Document): Promise<string> {
  const { status: _s, createdAt: _c, updatedAt: _u, publishedAt: _p, aliases: _a, ...content } = article;
  return sha256Hex(JSON.stringify(stable({ content, body: normalizeBody(body) })));
}
