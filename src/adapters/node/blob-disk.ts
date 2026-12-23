// Blob on the local disk under a root folder. Writes go to a temp file then rename (readers never see half a file).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Blob, BlobObject } from '../../core/ports.js';

const TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.ico': 'image/x-icon' };

export class DiskBlob implements Blob {
  private readonly root: string;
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
    await fs.promises.writeFile(tmp, body);
    await fs.promises.rename(tmp, f);
  }
  async get(key: string): Promise<BlobObject | null> {
    try {
      const body = new Uint8Array(await fs.promises.readFile(this.file(key)));
      return { body, size: body.length, contentType: TYPES[path.extname(key).toLowerCase()] };
    } catch {
      return null;
    }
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
