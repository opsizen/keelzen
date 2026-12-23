// SiteDb on node:sqlite (DatabaseSync). WAL journal, busy timeout, nested transactions join the outer one.
import type { DatabaseSync } from 'node:sqlite';
import type { SiteDb, SqlValue } from '../../core/ports.js';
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
  }
  run(sql: string, ...params: SqlValue[]): { changes: number } {
    const r = this.stmt(sql).run(...(params as any[]));
    return { changes: Number(r.changes) };
  }
  all<T>(sql: string, ...params: SqlValue[]): T[] {
    return this.stmt(sql).all(...(params as any[])) as T[];
  }
  get<T>(sql: string, ...params: SqlValue[]): T | undefined {
    return this.stmt(sql).get(...(params as any[])) as T | undefined;
  }
  transaction<T>(fn: () => T): T {
    if (this.depth > 0) {
      this.depth++;
      try { return fn(); } finally { this.depth--; }
    }
    this.db.exec('BEGIN IMMEDIATE');
    this.depth = 1;
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw e;
    } finally {
      this.depth = 0;
    }
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.stmts.clear();
    this.db.close();
  }
}
