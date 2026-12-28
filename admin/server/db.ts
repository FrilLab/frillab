/** The part of the D1 binding this code uses. */
export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface Database {
  prepare(sql: string): Statement;
  /** One transaction: if any statement fails, none of them happened. */
  batch(statements: Statement[]): Promise<{ results: unknown[]; meta: { changes: number } }[]>;
}

/**
 * True when a statement failed on the constraint of `column` (`table.column`).
 *
 * Batches use this to stop on stale data. A statement that must only run for the
 * version the caller read selects a NOT NULL value with that condition; when the
 * row has moved on, the value is NULL and the whole batch is undone.
 */
export const violates = (error: unknown, column: string) =>
  error instanceof Error && error.message.includes('constraint failed') &&
  new RegExp(`\\b${column.replace('.', '\\.')}\\b`).test(error.message);

/** A value taken from the database at the moment the batch runs, usually as a guard. */
export type Lookup = { sql: string; values: unknown[] };
/** The article's ID, or NULL when it is no longer at the version the caller read. */
export const postAt = (id: string, version: number): Lookup => ({ sql: '(SELECT id FROM posts WHERE id = ? AND version = ?)', values: [id, version] });

export type AuditTarget = 'post' | 'media' | 'user';
/** Added to the batch it describes, so an action and its record cannot be separated. */
export function audit(db: Database, at: string, actor: string, action: string, type: AuditTarget, target: string | Lookup, detail?: string | null) {
  const { sql, values } = typeof target === 'string' ? { sql: '?', values: [target] } : target;
  return db
    .prepare(`INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail, created_at) VALUES (?, ?, ?, ?, ${sql}, ?, ?)`)
    .bind(crypto.randomUUID(), actor, action, type, ...values, detail ?? null, at);
}

/** Offset pages without counting every row: one extra row tells whether more follow. */
export function paged<T>(rows: T[], size: number) {
  return { items: rows.slice(0, size), more: rows.length > size };
}
export const pageOf = (value: string | null) => Math.min(Math.max(Number.parseInt(value ?? '1', 10) || 1, 1), 10_000);
