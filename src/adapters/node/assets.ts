// Assets port on Node: font files generated into <app>/assets/fonts and the admin UI built into <app>/admin/dist.
import fs from 'node:fs';
import path from 'node:path';
import type { Assets } from '../../core/ports.js';

export class DiskAssets implements Assets {
  constructor(private readonly fontsDir: string, private readonly adminDir?: string) {}
  async font(file: string): Promise<Uint8Array | null> {
    if (!/^[a-z0-9-]+\.woff2$/.test(file)) return null;
    try {
      return new Uint8Array(await fs.promises.readFile(path.join(this.fontsDir, file)));
    } catch {
      return null;
    }
  }
  async admin(rel: string): Promise<Uint8Array | null> {
    if (!this.adminDir || !/^[A-Za-z0-9_-][A-Za-z0-9._/-]*$/.test(rel) || rel.includes('..')) return null;
    try {
      return new Uint8Array(await fs.promises.readFile(path.join(this.adminDir, rel)));
    } catch {
      return null;
    }
  }
}
