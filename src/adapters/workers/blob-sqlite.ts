// Blob port in the object's own SQLite: files are cut into parts of 1 MB, because one value may hold at most 2 MB. Parts are
// read one by one, so a file is in memory at most once, and pictures on their way to visitors one part at a time.
import type { Blob, BlobObject, SiteDb } from '../../core/ports.js';

const PART = 1024 * 1024;

export class SqliteBlob implements Blob {
  /** How often a key was replaced since the object started, so a stream notices that its file is another one now. */
  private readonly writes = new Map<string, number>();

  constructor(private readonly db: SiteDb, private readonly table: string) {
    db.exec(`CREATE TABLE IF NOT EXISTS ${table}(key TEXT NOT NULL, part INTEGER NOT NULL, type TEXT, body BLOB NOT NULL, PRIMARY KEY(key, part))`);
  }
  private head(key: string): { size: number; type: string | null } | null {
    const h = this.db.get<{ size: number | null; type: string | null }>(`SELECT SUM(length(body)) AS size, MAX(type) AS type FROM ${this.table} WHERE key=?`, key);
    return h && h.size !== null ? { size: h.size, type: h.type } : null;
  }
  private part(key: string, part: number): Uint8Array | undefined {
    return this.db.get<{ body: Uint8Array }>(`SELECT body FROM ${this.table} WHERE key=? AND part=?`, key, part)?.body;
  }

  async put(key: string, body: Uint8Array, opts: { contentType?: string } = {}): Promise<void> {
    this.writes.set(key, (this.writes.get(key) ?? 0) + 1);
    this.db.transaction(() => {
      this.db.run(`DELETE FROM ${this.table} WHERE key=?`, key);
      for (let part = 0; part === 0 || part * PART < body.length; part++)
        this.db.run(`INSERT INTO ${this.table}(key, part, type, body) VALUES(?,?,?,?)`, key, part, opts.contentType ?? null, body.slice(part * PART, (part + 1) * PART));
    });
  }
  async get(key: string): Promise<BlobObject | null> {
    const head = this.head(key);
    if (!head) return null;
    const body = new Uint8Array(head.size);
    for (let part = 0; part * PART < head.size; part++) body.set(this.part(key, part)!, part * PART);
    return { body, size: body.length, ...(head.type ? { contentType: head.type } : {}) };
  }
  async stream(key: string): Promise<{ body: ReadableStream<Uint8Array>; size: number } | null> {
    const head = this.head(key);
    if (!head) return null;
    const version = this.writes.get(key);
    let part = 0;
    const body = new ReadableStream<Uint8Array>({
      pull: (out) => {
        if (part * PART >= head.size) return out.close();
        const bytes = this.writes.get(key) === version ? this.part(key, part++) : undefined;
        // Replaced or deleted half way: break off instead of sending a mix of two files.
        if (bytes) out.enqueue(bytes);
        else out.error(new Error('the file was changed while it was being sent'));
      },
    }, { highWaterMark: 0 });
    return { body, size: head.size };
  }
  async has(key: string): Promise<boolean> {
    return !!this.db.get(`SELECT key FROM ${this.table} WHERE key=? AND part=0`, key);
  }
  async delete(key: string): Promise<void> {
    this.db.run(`DELETE FROM ${this.table} WHERE key=?`, key);
  }
  async list(prefix: string): Promise<string[]> {
    return this.db.all<{ key: string }>(`SELECT key FROM ${this.table} WHERE part=0 AND substr(key, 1, length(?))=? ORDER BY key`, prefix, prefix).map((r) => r.key);
  }
  /** Remove every file under a prefix (part of deleting a site, inside its transaction). */
  deleteAll(prefix: string): void {
    this.db.run(`DELETE FROM ${this.table} WHERE substr(key, 1, length(?))=?`, prefix, prefix);
  }
}
