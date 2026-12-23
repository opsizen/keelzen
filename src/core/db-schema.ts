// SQL schema of a site database (one SQLite per site) and of the instance database. Plain SQLite dialect that runs
// unchanged on node:sqlite and on Cloudflare Durable Object SQLite. Bump SITE_SCHEMA_VERSION and append a migration step
// when the schema changes; never edit a released step.
import type { SiteDb } from './ports.js';

export const SITE_SCHEMA_VERSION = 6;

/**
 * Draft tables hold what agents edit. Publishing copies the draft into content-addressed `objects` and records a
 * `snapshots` row whose manifest maps record keys to object hashes; `meta.published` points at the live snapshot.
 * Rollback repoints `meta.published`. Every draft write also lands in `revisions` (before/after) and in `journal`.
 */
const SITE_V1 = `
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pages(
  id TEXT PRIMARY KEY,
  locale TEXT NOT NULL,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  parent TEXT,
  grp TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  sections TEXT NOT NULL DEFAULT '[]',
  seo TEXT NOT NULL DEFAULT '{}',
  nav_title TEXT,
  ord INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE(locale, parent, slug)
);
CREATE INDEX IF NOT EXISTS pages_grp ON pages(grp);
CREATE TABLE IF NOT EXISTS sections(id TEXT PRIMARY KEY, html TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS components(name TEXT PRIMARY KEY, html TEXT NOT NULL, description TEXT, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS menus(name TEXT NOT NULL, locale TEXT NOT NULL, items TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(name, locale));
CREATE TABLE IF NOT EXISTS forms(id TEXT PRIMARY KEY, def TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS item_types(id TEXT PRIMARY KEY, def TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entries(
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  locale TEXT NOT NULL,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  grp TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  fields TEXT NOT NULL DEFAULT '{}',
  sections TEXT NOT NULL DEFAULT '[]',
  seo TEXT NOT NULL DEFAULT '{}',
  date TEXT,
  ord INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE(type, locale, slug)
);
CREATE INDEX IF NOT EXISTS entries_type ON entries(type, locale);
CREATE TABLE IF NOT EXISTS media(
  path TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  alt TEXT,
  sha TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS redirects(src TEXT PRIMARY KEY, dest TEXT NOT NULL, code INTEGER NOT NULL DEFAULT 301, auto INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS objects(hash TEXT PRIMARY KEY, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS snapshots(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  actor TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  manifest TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS revisions(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before TEXT,
  after TEXT
);
CREATE INDEX IF NOT EXISTS revisions_entity ON revisions(entity, entity_id);
CREATE TABLE IF NOT EXISTS journal(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  via TEXT NOT NULL,
  command TEXT NOT NULL,
  args TEXT NOT NULL,
  ok INTEGER NOT NULL,
  error TEXT
);
CREATE TABLE IF NOT EXISTS leads(
  id TEXT PRIMARY KEY,
  form_id TEXT NOT NULL,
  fields TEXT NOT NULL,
  locale TEXT NOT NULL,
  page TEXT,
  source TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS leads_created ON leads(created_at);
`;

/**
 * v2: leads get a workflow status, notes and notification delivery state; `secrets` holds provider keys (never published,
 * exported or returned by read commands).
 */
const SITE_V2 = `
ALTER TABLE leads ADD COLUMN status TEXT NOT NULL DEFAULT 'new';
ALTER TABLE leads ADD COLUMN notes TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN updated_at TEXT;
ALTER TABLE leads ADD COLUMN notified_at TEXT;
ALTER TABLE leads ADD COLUMN notify_error TEXT;
ALTER TABLE leads ADD COLUMN notify_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE leads ADD COLUMN notify_next_at TEXT;
CREATE INDEX IF NOT EXISTS leads_form ON leads(form_id, created_at);
CREATE INDEX IF NOT EXISTS leads_status ON leads(status, created_at);
CREATE INDEX IF NOT EXISTS leads_notify ON leads(notify_next_at);
CREATE TABLE IF NOT EXISTS secrets(name TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
`;

/**
 * v3 (additive): `rate_limits` holds fixed-window counters for POST /_kz/lead (same shape and semantics as the Cloudflare
 * Worker's D1 table), so restarts and several server processes share one count per site. `media.alts` keeps alt text
 * per locale as JSON {locale: text}; `media.alt` stays the default-locale text and the fallback.
 */
const SITE_V3 = `
CREATE TABLE IF NOT EXISTS rate_limits(key TEXT PRIMARY KEY, until INTEGER NOT NULL, n INTEGER NOT NULL);
ALTER TABLE media ADD COLUMN alts TEXT;
`;

/**
 * v4 (additive): revisions know the command they belong to, so undo takes a whole command back. `step` is the same for all
 * revisions of one command, `step_actor` the id of who ran it (NULL: written by the platform itself, nobody's step),
 * `undoes` the step that these revisions took back. Rows from before have no step: each is a step of its own, `#<id>`.
 * `media.replaced`: another file had this path before, so pages show the picture under an address with its hash.
 */
const SITE_V4 = `
ALTER TABLE revisions ADD COLUMN step TEXT;
ALTER TABLE revisions ADD COLUMN step_actor TEXT;
ALTER TABLE revisions ADD COLUMN undoes TEXT;
CREATE INDEX IF NOT EXISTS revisions_step ON revisions(step);
CREATE INDEX IF NOT EXISTS revisions_undoes ON revisions(undoes);
ALTER TABLE media ADD COLUMN replaced INTEGER;
`;

/**
 * v5: the business email that gets leads is kept apart from the settings (form-data.ts), because everybody with design scope
 * can change those. The one that got them until now is taken over.
 */
const SITE_V5 = `
INSERT OR IGNORE INTO meta(key, value) SELECT 'notify.business_email', COALESCE(json_extract(value, '$.business.email'), '') FROM meta WHERE key='settings';
`;

/**
 * v6: the same for the recipients of single forms (notify.to), which everybody with content scope can change: one row per form.
 * Those that got the leads until now are taken over: of the live version of a form, else of its draft.
 */
const SITE_V6 = `
INSERT OR IGNORE INTO meta(key, value)
  SELECT 'notify.form:' || substr(m.key, 6), COALESCE(json_extract(o.body, '$.notify.to'), '[]')
  FROM meta p JOIN snapshots s ON s.id = CAST(p.value AS INTEGER) JOIN json_each(s.manifest) m JOIN objects o ON o.hash = m.value
  WHERE p.key = 'published' AND substr(m.key, 1, 5) = 'form:';
INSERT OR IGNORE INTO meta(key, value) SELECT 'notify.form:' || id, COALESCE(json_extract(def, '$.notify.to'), '[]') FROM forms;
`;

const instanceV1 = (p: string) => `
CREATE TABLE IF NOT EXISTS ${p}meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ${p}sites(slug TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ${p}domains(host TEXT PRIMARY KEY, site TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ${p}tokens(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL,
  site TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS ${p}journal(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  via TEXT NOT NULL,
  command TEXT NOT NULL,
  args TEXT NOT NULL,
  ok INTEGER NOT NULL,
  error TEXT
);
`;

function migrate(db: SiteDb, steps: string[], meta = 'meta'): void {
  db.exec(`CREATE TABLE IF NOT EXISTS ${meta}(key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const cur = Number(db.get<{ value: string }>(`SELECT value FROM ${meta} WHERE key='schema_version'`)?.value ?? 0);
  if (cur > steps.length) throw new Error(`Database schema version ${cur} is newer than this Keelzen build (${steps.length}). Upgrade Keelzen.`);
  for (let v = cur; v < steps.length; v++) {
    db.transaction(() => {
      db.exec(steps[v]!);
      db.run(`INSERT INTO ${meta}(key, value) VALUES('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, String(v + 1));
    });
  }
}

export const migrateSite = (db: SiteDb) => migrate(db, [SITE_V1, SITE_V2, SITE_V3, SITE_V4, SITE_V5, SITE_V6]);
/** `prefix` goes before every instance table name, for an instance that shares its database with a site (both have `meta` and `journal`). */
export const migrateInstance = (db: SiteDb, prefix = '') => migrate(db, [instanceV1(prefix)], `${prefix}meta`);
