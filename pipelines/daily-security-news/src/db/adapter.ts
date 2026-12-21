export type SqlParam = string | number | null;

export interface DbAdapter {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlParam[]): Promise<{ changes: number }>;
  get<T extends Record<string, unknown>>(
    sql: string,
    params?: SqlParam[],
  ): Promise<T | null>;
  all<T extends Record<string, unknown>>(
    sql: string,
    params?: SqlParam[],
  ): Promise<T[]>;
  close?(): Promise<void>;
}
