// What a connection wrote to which table: what was made of the rows of one table is good while others are written (SiteDb.version).

const WRITES = /^\s*(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM)\s+["`[]?(\w+)/i;

export class TableWrites {
  /** The last write to each table, by a number that never comes again; under "" one that may have been to any of them. */
  private last = new Map<string, number>();
  private count = 0;
  private readonly tables = new Map<string, string | undefined>();
  private tableOf(sql: string): string | undefined {
    if (!this.tables.has(sql)) {
      if (this.tables.size > 500) this.tables.clear();
      this.tables.set(sql, WRITES.exec(sql)?.[1]?.toLowerCase());
    }
    return this.tables.get(sql);
  }
  /** A statement was carried out. `asks`: it asks for rows, so it writes only when it says so (RETURNING). */
  note(sql: string, asks = false): void {
    const table = this.tableOf(sql);
    if (table !== undefined || !asks) this.last.set(table ?? '', ++this.count);
  }
  of(tables: string[]): string {
    return ['', ...tables].map((x) => this.last.get(x) ?? 0).join('.');
  }
  /** Before a transaction. Call what it answers when that is taken back: each table is again what it was. */
  begin(): () => void {
    const was = new Map(this.last);
    return () => { this.last = was; };
  }
}
