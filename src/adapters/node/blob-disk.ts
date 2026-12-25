// Blob on the local disk under a root folder. Writes go to a temp file then rename (readers never see half a file).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Blob, BlobObject, ByteRange } from '../../core/ports.js';

const TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf', '.ico': 'image/x-icon' };

/** So much of a file goes out at a time. */
const PIECE = 64 * 1024;

export class DiskBlob implements Blob {
  private readonly root: string;
  /** The piece that is read last of those that wait; the next one waits for it. */
  private pieces: Promise<void> = Promise.resolve();
  constructor(root: string) {
    this.root = path.resolve(root);
  }
  private file(key: string): string {
    if (!key || key.includes('\0') || key.includes('\\') || key.split('/').some((s) => s === '..' || s === '.' || s === '') || path.isAbsolute(key)) throw new Error('invalid blob key');
    const f = path.join(this.root, ...key.split('/'));
    if (!f.startsWith(this.root + path.sep)) throw new Error('invalid blob key');
    return f;
  }
  async put(key: string, body: Uint8Array): Promise<void> {
    const f = this.file(key);
    await fs.promises.mkdir(path.dirname(f), { recursive: true });
    const tmp = `${f}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      await fs.promises.writeFile(tmp, body);
      await fs.promises.rename(tmp, f);
    } catch (e) {
      // A full disk gets no emptier when the half of each file stays.
      await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
      throw e;
    }
  }
  async get(key: string, range?: ByteRange): Promise<BlobObject | null> {
    try {
      if (range) return await this.part(key, range);
      const body = new Uint8Array(await fs.promises.readFile(this.file(key)));
      return { body, size: body.length, contentType: TYPES[path.extname(key).toLowerCase()] };
    } catch {
      return null;
    }
  }
  private async part(key: string, { start, end }: ByteRange): Promise<BlobObject> {
    const file = await fs.promises.open(this.file(key));
    try {
      const { size } = await file.stat();
      const body = new Uint8Array(Math.max(0, Math.min(end + 1, size) - start));
      for (let at = 0; at < body.length;) {
        const { bytesRead } = await file.read(body, at, body.length - at, start + at);
        if (!bytesRead) throw new Error('the file got shorter while it was being read');
        at += bytesRead;
      }
      return { body, size, contentType: TYPES[path.extname(key).toLowerCase()] };
    } finally {
      await file.close();
    }
  }
  /**
   * Nothing is read before somebody takes it, and of all files that are on their way one piece at a time: while hundreds of large pictures go out,
   * there is room between two pieces for a page, and for the connection of the next visitor.
   */
  async stream(key: string, range?: ByteRange): Promise<{ body: ReadableStream<Uint8Array>; size: number } | null> {
    const name = this.file(key), size = await fs.promises.stat(name).then((s) => (s.isFile() ? s.size : -1), () => -1);
    if (size < 0) return null;
    const end = Math.min(range ? range.end + 1 : size, size);
    let at = range?.start ?? 0, file: fs.promises.FileHandle | undefined, over = false;
    const close = async () => { over = true; await file?.close(); };
    const next = async (out: ReadableStreamDefaultController<Uint8Array>) => {
      if (over) return;
      const first = !file;
      file ??= await fs.promises.open(name);
      const { bytesRead, buffer } = await file.read(Buffer.allocUnsafeSlow(Math.min(PIECE, end - at)), 0, null, at);
      // Replaced since its size was told: break off instead of sending what does not fit.
      if (!bytesRead || (first && (await file.stat()).size !== size)) throw new Error('the file was changed while it was being sent');
      out.enqueue(buffer.subarray(0, bytesRead));
      if ((at += bytesRead) < end) return;
      out.close();
      await close();
    };
    const pull = (out: ReadableStreamDefaultController<Uint8Array>) => (this.pieces = this.pieces.then(() => next(out)).catch((e) => { out.error(e); return close(); }));
    return { body: new ReadableStream<Uint8Array>({ pull, cancel: close }, { highWaterMark: 0 }), size };
  }
  async has(key: string): Promise<boolean> {
    try {
      return (await fs.promises.stat(this.file(key))).isFile();
    } catch {
      return false;
    }
  }
  async delete(key: string): Promise<void> {
    await fs.promises.rm(this.file(key), { force: true });
  }
  async list(prefix: string): Promise<string[]> {
    const base = path.join(this.root, ...prefix.split('/').filter(Boolean));
    const out: string[] = [];
    const walk = async (dir: string) => {
      let ents: fs.Dirent[];
      try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const f = path.join(dir, e.name);
        if (e.isDirectory()) await walk(f);
        else if (!e.name.includes('.tmp-')) out.push(path.relative(this.root, f).split(path.sep).join('/'));
      }
    };
    await walk(base);
    return out.sort();
  }
}
