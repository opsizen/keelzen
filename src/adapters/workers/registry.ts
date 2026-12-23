// The site of a Workers installation. A Durable Object can only read its own storage, so the site shares one database with
// the instance tables (prefix INSTANCE_PREFIX) and an installation holds exactly one site.
import type { SiteDb, SiteRegistry } from '../../core/ports.js';
import type { SqliteBlob } from './blob-sqlite.js';

/** Goes before the name of every table that is not the site's own. */
export const INSTANCE_PREFIX = 'inst_';

export class ObjectRegistry implements SiteRegistry {
  readonly maxSites = 1;
  constructor(private readonly db: SiteDb, private readonly blob: SqliteBlob) {}
  exists(slug: string): boolean {
    return !!this.db.get(`SELECT slug FROM ${INSTANCE_PREFIX}sites WHERE slug=?`, slug);
  }
  open(): SiteDb {
    return this.db;
  }
  /** Drop the site's tables and files; the instance tables (tokens, journal) stay. */
  async destroy(slug: string): Promise<void> {
    this.db.transaction(() => {
      const tables = this.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'").map((r) => r.name);
      for (const t of tables) if (!t.startsWith(INSTANCE_PREFIX) && !t.startsWith('sqlite_') && !t.startsWith('_cf_')) this.db.exec(`DROP TABLE "${t}"`);
      this.blob.deleteAll(`sites/${slug}/`);
    });
  }
}
