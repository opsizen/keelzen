// Site databases on disk: <data>/sites/<slug>/site.db (media lives next to it under the same folder via DiskBlob).
import fs from 'node:fs';
import path from 'node:path';
import type { SiteDb, SiteRegistry } from '../../core/ports.js';
import { NodeSqlite } from './sqlite.js';

/** Longer than the steps in which any file system counts the time of a file (FAT: two seconds). */
const JUST_NOW_MS = 3000;

export class DiskRegistry implements SiteRegistry {
  private looks = 0;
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
  /**
   * Time and size of the database file, and of the log beside it (WAL), which has what was written until the last process closes the database. Two writes within some milliseconds can leave the
   * same time, so a file that was written just now has a stamp that never comes again.
   */
  stamp(slug: string): string {
    const file = path.join(this.dir(slug), 'site.db');
    const about = (f: string) => { const s = fs.statSync(f, { throwIfNoEntry: false }); return s?.size ? `${s.mtimeMs}/${s.size}${Date.now() - s.mtimeMs < JUST_NOW_MS ? `/${++this.looks}` : ''}` : ''; };
    const db = about(file);
    return db && `${db} ${about(`${file}-wal`)}`;
  }
  async destroy(slug: string): Promise<void> {
    await fs.promises.rm(this.dir(slug), { recursive: true, force: true });
  }
}
