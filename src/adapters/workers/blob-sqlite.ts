// Blob port in the object's own SQLite: files are cut into parts of 1 MB, because one value may hold at most 2 MB. Parts are
// read one by one, so a file is in memory at most once, and pictures on their way to visitors one part at a time.
import type { Blob, BlobObject, ByteRange, SiteDb } from '../../core/ports.js';

const PART = 1024 * 1024;

/** On Workers a stream has to know its length: an answer without a Content-Length is no good for a video. */
const withLength = (body: ReadableStream<Uint8Array>, length: number): ReadableStream<Uint8Array> => {
  const Fixed = (globalThis as { FixedLengthStream?: new (n: number) => ReadableWritablePair<Uint8Array, Uint8Array> }).FixedLengthStream;
  return Fixed ? body.pipeThrough(new Fixed(length)) : body;
};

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
  /** What a part has of a range; the parts of a range are those from floor(start / PART) on. */
  private cut(bytes: Uint8Array, part: number, { start, end }: ByteRange): Uint8Array {
    return bytes.subarray(Math.max(0, start - part * PART), Math.min(bytes.length, end + 1 - part * PART));
  }
  async get(key: string, range?: ByteRange): Promise<BlobObject | null> {
    const head = this.head(key);
    if (!head) return null;
    const want = { start: range?.start ?? 0, end: Math.min(range?.end ?? Infinity, head.size - 1) };
    const body = new Uint8Array(want.end + 1 - want.start);
    for (let part = Math.floor(want.start / PART); part * PART <= want.end; part++) body.set(this.cut(this.part(key, part)!, part, want), Math.max(0, part * PART - want.start));
    return { body, size: head.size, ...(head.type ? { contentType: head.type } : {}) };
  }
  async stream(key: string, range?: ByteRange): Promise<{ body: ReadableStream<Uint8Array>; size: number } | null> {
    const head = this.head(key);
    if (!head) return null;
    const version = this.writes.get(key);
    const want = { start: range?.start ?? 0, end: Math.min(range?.end ?? Infinity, head.size - 1) };
    let part = Math.floor(want.start / PART);
    const body = new ReadableStream<Uint8Array>({
      pull: (out) => {
        if (part * PART > want.end) return out.close();
        const bytes = this.writes.get(key) === version ? this.part(key, part) : undefined;
        // Replaced or deleted half way: break off instead of sending a mix of two files.
        if (bytes) out.enqueue(this.cut(bytes, part++, want));
        else out.error(new Error('the file was changed while it was being sent'));
      },
    }, { highWaterMark: 0 });
    return { body: withLength(body, want.end + 1 - want.start), size: head.size };
  }
  async has(key: string): Promise<boolean> {
    return !!this.db.get(`SELECT key FROM ${this.table} WHERE key=? AND part=0`, key);
  }
  async delete(key: string): Promise<void> {
    this.db.run(`DELETE FROM ${this.table} WHERE key=?`, key);
  }
  async list(prefix: string): Promise<string[]> {
    // Up to the last character there is. With a condition on the start of the key every row would be read, and counted by Cloudflare.
    return this.db.all<{ key: string }>(`SELECT key FROM ${this.table} WHERE key BETWEEN ? AND ? AND part=0 ORDER BY key`, prefix, `${prefix}\u{10ffff}`).map((r) => r.key);
  }
  /** Remove every file under a prefix (part of deleting a site, inside its transaction). */
  deleteAll(prefix: string): void {
    this.db.run(`DELETE FROM ${this.table} WHERE substr(key, 1, length(?))=?`, prefix, prefix);
  }
}
