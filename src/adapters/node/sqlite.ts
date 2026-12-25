// SiteDb on node:sqlite (DatabaseSync). WAL journal, busy timeout, nested transactions join the outer one.
import type { DatabaseSync } from 'node:sqlite';
import type { SiteDb, SqlValue } from '../../core/ports.js';
import { TableWrites } from '../../core/table-writes.js';
import { quietSqliteWarning } from './quiet.js';

/** Loaded on first use (after the experimental-warning filter is installed). */
function sqliteModule(): typeof import('node:sqlite') {
  quietSqliteWarning();
  return process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
}

export class NodeSqlite implements SiteDb {
  private readonly db: DatabaseSync;
  private depth = 0;
  /** DatabaseSync.isOpen came with Node 23.11, and close() throws when the database is closed already. */
  private closed = false;
  /** Transactions that were taken back: SQLite counts what they wrote, and not that it is gone. */
  private takenBack = 0;
  private readonly writes = new TableWrites();
  /** Those of a few thousand long articles. */
  readonly keeps = 40_000_000;
  private readonly stmts = new Map<string, ReturnType<DatabaseSync['prepare']>>();

  constructor(file: string) {
    this.db = new (sqliteModule().DatabaseSync)(file);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
  }
  private stmt(sql: string) {
    let s = this.stmts.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      if (this.stmts.size > 500) this.stmts.clear();
      this.stmts.set(sql, s);
    }
    return s;
  }
  exec(sql: string): void {
    this.db.exec(sql);
    this.writes.note('');
  }
  run(sql: string, ...params: SqlValue[]): { changes: number } {
    const r = this.stmt(sql).run(...(params as any[]));
    this.writes.note(sql);
    return { changes: Number(r.changes) };
  }
  all<T>(sql: string, ...params: SqlValue[]): T[] {
    const rows = this.stmt(sql).all(...(params as any[])) as T[];
    this.writes.note(sql, true);
    return rows;
  }
  get<T>(sql: string, ...params: SqlValue[]): T | undefined {
    const row = this.stmt(sql).get(...(params as any[])) as T | undefined;
    this.writes.note(sql, true);
    return row;
  }
  transaction<T>(fn: () => T): T {
    if (this.depth > 0) {
      this.depth++;
      try { return fn(); } finally { this.depth--; }
    }
    this.db.exec('BEGIN IMMEDIATE');
    this.depth = 1;
    const back = this.writes.begin();
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      this.takenBack++;
      back();
      throw e;
    } finally {
      this.depth = 0;
    }
  }
  version(...tables: string[]): string {
    // The first counts what this connection wrote, the second what the others did.
    const own = tables.length ? this.writes.of(tables) : `${this.takenBack}|${this.get<{ n: number }>('SELECT total_changes() AS n')!.n}`;
    return `${own}|${this.get<{ data_version: number }>('PRAGMA data_version')!.data_version}`;
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.stmts.clear();
    this.db.close();
  }
}
