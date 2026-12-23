// SiteDb on the SQLite storage of a Durable Object. BEGIN and most PRAGMA statements are refused there, so transactions go
// through transactionSync. One value or row may hold at most 2 MB, one statement about 100 bound values.
import type { SiteDb, SqlValue } from '../../core/ports.js';
import { KzError } from '../../core/errors.js';
import type { DurableStorage } from './types.js';

export class ObjectSqlite implements SiteDb {
  private depth = 0;
  constructor(private readonly storage: DurableStorage) {}

  private rows(sql: string, params: SqlValue[]): Record<string, unknown>[] {
    let rows: Record<string, unknown>[];
    try {
      rows = this.storage.sql.exec(sql, ...params.map((v) => (typeof v === 'bigint' ? Number(v) : v))).toArray();
    } catch (e) {
      if (/SQLITE_TOOBIG/.test(String((e as Error)?.message))) throw new KzError('too_large', 'This record is larger than the 2 MB that Cloudflare Workers storage accepts.', 'Split the content into smaller parts.');
      throw e;
    }
    for (const r of rows) for (const k in r) if (r[k] instanceof ArrayBuffer) r[k] = new Uint8Array(r[k] as ArrayBuffer);
    return rows;
  }
  exec(sql: string): void {
    this.rows(sql, []);
  }
  run(sql: string, ...params: SqlValue[]): { changes: number } {
    this.rows(sql, params);
    // Not the cursor's rowsWritten: that also counts index rows.
    return { changes: Number(this.rows('SELECT changes() AS n', [])[0]!.n) };
  }
  all<T>(sql: string, ...params: SqlValue[]): T[] {
    return this.rows(sql, params) as T[];
  }
  get<T>(sql: string, ...params: SqlValue[]): T | undefined {
    return this.rows(sql, params)[0] as T | undefined;
  }
  transaction<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.depth = 1;
    try {
      return this.storage.transactionSync(fn);
    } finally {
      this.depth = 0;
    }
  }
  /** Nothing to close: the database lives as long as the object, and the instance shares it with the site. */
  close(): void {}
}
