import type { DbAdapter, SqlParam } from './adapter.ts';

export class D1DbAdapter implements DbAdapter {
  private readonly db: D1Database;

  constructor(db: D1Database) {
    this.db = db;
  }

  async exec(sql: string): Promise<void> {
    await this.db.exec(sql);
  }

  async run(sql: string, params: SqlParam[] = []): Promise<{ changes: number }> {
    const result = await this.db.prepare(sql).bind(...params).run();
    return { changes: result.meta?.changes ?? 0 };
  }

  async get<T extends Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = [],
  ): Promise<T | null> {
    const row = await this.db.prepare(sql).bind(...params).first<T>();
    return row ?? null;
  }

  async all<T extends Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = [],
  ): Promise<T[]> {
    const result = await this.db.prepare(sql).bind(...params).all<T>();
    return result.results ?? [];
  }
}
