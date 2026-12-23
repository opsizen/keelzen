// Site databases on disk: <data>/sites/<slug>/site.db (media lives next to it under the same folder via DiskBlob).
import fs from 'node:fs';
import path from 'node:path';
import type { SiteDb, SiteRegistry } from '../../core/ports.js';
import { NodeSqlite } from './sqlite.js';

export class DiskRegistry implements SiteRegistry {
  constructor(private readonly dataDir: string) {}
  private dir(slug: string) {
    if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(slug)) throw new Error('invalid site slug');
    return path.join(this.dataDir, 'sites', slug);
  }
  exists(slug: string): boolean {
    return fs.existsSync(path.join(this.dir(slug), 'site.db'));
  }
  open(slug: string): SiteDb {
    const d = this.dir(slug);
    fs.mkdirSync(d, { recursive: true });
    return new NodeSqlite(path.join(d, 'site.db'));
  }
  async destroy(slug: string): Promise<void> {
    await fs.promises.rm(this.dir(slug), { recursive: true, force: true });
  }
}
