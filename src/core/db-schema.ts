// SQL schema of a site database (one SQLite per site) and of the instance database. Plain SQLite dialect that runs
// unchanged on node:sqlite and on Cloudflare Durable Object SQLite. When the schema changes, append a step to SITE_STEPS and bump
// SITE_SCHEMA_VERSION; never edit a released step, and say `breaks` when older releases cannot use the database after it.
import type { SiteDb } from './ports.js';
import { sha256Hex } from './sha256.js';
import { putOrdersRight } from './shop-orders.js';
import { stableJson } from './util.js';

export const SITE_SCHEMA_VERSION = 15;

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

/**
 * v7: settings.currency is there only when somebody set it. Until now every site started with USD, and stated it to search engines. Where
 * no revision shows that somebody changed the currency, that USD goes out of the draft, the revisions and the snapshots alike, so nothing
 * looks changed or waits for a publish. `noCurrency` says so when an older release has written it again (stored.ts). Prices are shown in USD as before.
 */
function siteV7(db: SiteDb): void {
  if (!db.get("SELECT 1 FROM meta WHERE key='settings' AND json_extract(value, '$.currency')='USD'")) return;
  if (db.get("SELECT 1 FROM revisions WHERE entity='settings' AND json_extract(before, '$.currency') IS NOT json_extract(after, '$.currency')")) return;
  db.run("UPDATE meta SET value=json_set(json_remove(value, '$.currency'), '$.noCurrency', json('true')) WHERE key='settings'");
  db.run("UPDATE revisions SET before=json_set(json_remove(before, '$.currency'), '$.noCurrency', json('true')), after=json_set(json_remove(after, '$.currency'), '$.noCurrency', json('true')) WHERE entity='settings'");
  const without = new Map<string, string>();
  for (const { id, manifest } of db.all<{ id: number; manifest: string }>('SELECT id, manifest FROM snapshots')) {
    const keys = JSON.parse(manifest) as Record<string, string>;
    const old = keys.settings!;
    if (!without.has(old)) {
      const { currency: _, ...settings } = JSON.parse(db.get<{ body: string }>('SELECT body FROM objects WHERE hash=?', old)?.body ?? '{}') as Record<string, unknown>;
      const body = stableJson({ ...settings, noCurrency: true });
      without.set(old, sha256Hex(body));
      db.run('INSERT OR IGNORE INTO objects(hash, body) VALUES(?, ?)', without.get(old)!, body);
    }
    db.run('UPDATE snapshots SET manifest=? WHERE id=?', JSON.stringify({ ...keys, settings: without.get(old) }), id);
  }
}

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

/**
 * v2 (additive): the apps that somebody connected by signing in (oauth.ts). Codes and tokens are stored as sha256 hashes only.
 * A grant is what one person gave one app on one site; when the access ends, its rows go and the journal keeps what happened.
 * `rate_limits` is the table of the same name in a site database, for limits that belong to the installation.
 */
const instanceV2 = (p: string) => `
CREATE TABLE IF NOT EXISTS ${p}oauth_clients(id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, created_at TEXT NOT NULL, used_at TEXT);
CREATE TABLE IF NOT EXISTS ${p}oauth_codes(
  hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  client_name TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  challenge TEXT NOT NULL,
  resource TEXT NOT NULL,
  site TEXT NOT NULL,
  scope TEXT NOT NULL,
  key_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  grant_id TEXT
);
CREATE TABLE IF NOT EXISTS ${p}oauth_grants(
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  client_name TEXT NOT NULL,
  resource TEXT NOT NULL,
  site TEXT NOT NULL,
  scope TEXT NOT NULL,
  key_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE TABLE IF NOT EXISTS ${p}oauth_tokens(hash TEXT PRIMARY KEY, kind TEXT NOT NULL, grant_id TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
CREATE INDEX IF NOT EXISTS ${p}oauth_tokens_grant ON ${p}oauth_tokens(grant_id);
CREATE TABLE IF NOT EXISTS ${p}rate_limits(key TEXT PRIMARY KEY, until INTEGER NOT NULL, n INTEGER NOT NULL);
`;

const LATER_REVISIONS = `
CREATE TABLE IF NOT EXISTS later_revisions(
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before TEXT,
  after TEXT,
  step TEXT,
  step_actor TEXT,
  undoes TEXT
);
`;
/**
 * v8 (additive): font files (site-fonts.ts) and scripts (scripts.ts) that belong to the site; `def` is the record as JSON. Their revisions are
 * apart, in `later_revisions`: undo and revisions.revert of an older release stop at a kind of record that they do not know. Both tables count
 * together, and this version reads them as one (REVISIONS).
 */
const SITE_V8 = `
CREATE TABLE IF NOT EXISTS fonts(id TEXT PRIMARY KEY, def TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS scripts(id TEXT PRIMARY KEY, def TEXT NOT NULL, updated_at TEXT NOT NULL);
${LATER_REVISIONS}`;
const REVISION = 'id, at, actor, entity, entity_id, before, after, step, step_actor, step_app, undoes';
/** All revisions, in place of the name of a table. */
export const REVISIONS = `(SELECT ${REVISION} FROM revisions UNION ALL SELECT ${REVISION} FROM later_revisions)`;
/** The number of the newest one, 0 when there is none. */
export const lastRevision = (db: SiteDb): number => db.get<{ id: number }>(`SELECT id FROM ${REVISIONS} ORDER BY id DESC LIMIT 1`)?.id ?? 0;
/** Kinds of records that came after 1.0.0. */
const LATER_KINDS: readonly string[] = ['font', 'script'];
export interface Revision { at: string; actor: string; entity: string; entityId: string; before: string | null; after: string | null; step?: string; stepActor?: string | null; stepApp?: object; undoes?: string }
/** The one place that writes a revision, of either table. */
export function addRevision(db: SiteDb, r: Revision): void {
  const row = [r.at, r.actor, r.entity, r.entityId, r.before, r.after, r.step ?? null, r.stepActor ?? null, r.stepApp ? JSON.stringify(r.stepApp) : null, r.undoes ?? null];
  const add = () => db.run(`INSERT INTO revisions(${REVISION.slice('id, '.length)}) VALUES(?,?,?,?,?,?,?,?,?,?)`, ...row);
  if (!LATER_KINDS.includes(r.entity)) { add(); return; }
  db.transaction(() => {
    add(); // the number comes from the one table for both, which never gives it out again
    const { id } = db.get<{ id: number }>('SELECT last_insert_rowid() AS id')!;
    db.run('DELETE FROM revisions WHERE id=?', id);
    db.run(`INSERT INTO later_revisions(${REVISION}) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, id, ...row);
  });
}

/**
 * v9 (additive): `revisions.step_app` says for a connected app what it is called and whom it acted for, as JSON {name, for: {id, name}}: its grant
 * is gone when the access ends. `snapshots.revision` is the last revision that a publish took live. NULL in rows of older releases.
 * `item_types.ord` holds the order of a type, also where the definition names none: the releases before 1.0.4 take it out when they save one, and
 * leave a column alone that they do not know (Site.typeRows). `later_revisions` is here again for the databases of a trial build of 1.0.3, whose step 8 did not have it.
 */
const SITE_V9 = `${LATER_REVISIONS}
ALTER TABLE revisions ADD COLUMN step_app TEXT;
ALTER TABLE later_revisions ADD COLUMN step_app TEXT;
ALTER TABLE snapshots ADD COLUMN revision INTEGER;
ALTER TABLE item_types ADD COLUMN ord INTEGER;
`;

/**
 * v10 (additive): what the website sells (shop.ts). Products are no part of the draft: the server charges their price, so it counts at once, and no undo,
 * rollback or restore touches them. Amounts are whole numbers of the smallest unit of the currency. `renewal_price` NULL: the price.
 * `held_until`: how long an order keeps its launch place without being paid. `capture_at`: since when PayPal is asked to take the money; from then on the
 * place is kept until the outcome is known. `next_check_at`: when PayPal is asked again, NULL: not by itself. Of the orders only those of tests are ever deleted, and `number` counts up all the same; what is no order yet: v13.
 * `updates_until`: versions released up to then belong to the order. It is counted (updatesEnd in shop.ts) from `paid_at`, `months`, the paid renewals, `granted` (JSON: until when the seller has
 * given updates, and which renewals were counted by then) and `refunded_at`. `link`: the number in the private link of the buyer; a higher one ends the link before. A renewal has that of the order
 * that it `renews` at the time, and no `updates_until`: it extends that order.
 * `refund_at`: since when PayPal is asked to send the money back; NULL again when it has said yes (`refunded_at`) or no, and `refund_no` counts the noes. `refunded_amount`: how much went back, also
 * when it is only a part. `declined_at`: since when the buyer wants no emails about new versions.
 * `product_files`: `parts` has the size of each stored part, in order, as JSON; `hash` is how far the SHA-256 got (sha256.ts) until `sha` is there; `source` is where a file is fetched
 * from. What has an `expires_at` goes at that time, with its parts: an upload that nobody goes on with, and at once what was replaced or deleted.
 * `shop_mails`: the queue of the emails about orders (shop-mail.ts). `due_at` NULL: nothing waits any more; it was sent, or `error` says why not. Of the kind notice, about a new version, `version`
 * says which one, as "<product>/<label>", and `address` to whom, in small letters: nobody gets two about one version.
 */
const SITE_V10 = `
CREATE TABLE IF NOT EXISTS products(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  currency TEXT NOT NULL,
  price INTEGER NOT NULL,
  renewal_price INTEGER,
  launch_price INTEGER,
  launch_places INTEGER,
  update_months INTEGER NOT NULL DEFAULT 12,
  on_sale INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders(
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  product TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'new',
  renews TEXT,
  email TEXT NOT NULL,
  locale TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  launch INTEGER NOT NULL DEFAULT 0,
  held_until TEXT,
  mode TEXT NOT NULL,
  status TEXT NOT NULL,
  paypal_order TEXT UNIQUE,
  paypal_capture TEXT,
  origin TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  capture_at TEXT,
  paid_at TEXT,
  checks INTEGER NOT NULL DEFAULT 0,
  next_check_at TEXT,
  last_error TEXT,
  updates_until TEXT,
  link INTEGER NOT NULL DEFAULT 1,
  downloads INTEGER NOT NULL DEFAULT 0,
  downloaded_at TEXT,
  months INTEGER,
  granted TEXT,
  note TEXT NOT NULL DEFAULT '',
  refund_at TEXT,
  refund_no INTEGER NOT NULL DEFAULT 0,
  refunded_at TEXT,
  refunded_amount INTEGER NOT NULL DEFAULT 0,
  declined_at TEXT
);
CREATE INDEX IF NOT EXISTS orders_renews ON orders(renews) WHERE renews IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_next ON orders(next_check_at) WHERE next_check_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_product ON orders(product, mode, launch);
CREATE INDEX IF NOT EXISTS orders_capture ON orders(paypal_capture) WHERE paypal_capture IS NOT NULL;
CREATE TABLE IF NOT EXISTS product_versions(
  id TEXT PRIMARY KEY,
  product TEXT NOT NULL,
  label TEXT NOT NULL,
  notes TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  released_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(product, label)
);
CREATE TABLE IF NOT EXISTS product_files(
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  parts TEXT NOT NULL DEFAULT '[]',
  hash TEXT NOT NULL DEFAULT '',
  sha TEXT,
  source TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT
);
CREATE INDEX IF NOT EXISTS product_files_version ON product_files(version);
CREATE INDEX IF NOT EXISTS product_files_expires ON product_files(expires_at) WHERE expires_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS shop_mails(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL,
  due_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT,
  error TEXT,
  version TEXT,
  address TEXT
);
CREATE INDEX IF NOT EXISTS shop_mails_version ON shop_mails(version) WHERE version IS NOT NULL;
CREATE INDEX IF NOT EXISTS shop_mails_order ON shop_mails(order_id);
CREATE INDEX IF NOT EXISTS shop_mails_due ON shop_mails(due_at) WHERE due_at IS NOT NULL;
`;

/**
 * v11 (additive): the codes that make a purchase cheaper (discounts.ts), no part of the draft either. `product` NULL: every product. Either `percent`, or `amount` in the smallest unit of `currency`.
 * `until`: the last day on which it counts, as YYYY-MM-DD. `active` 0: switched off. How often one was used is counted from the orders.
 * An order has in `amount` what is paid, as before, and in `discount` how much less that is than the price. `code_gone`: why its code counted no more when the buyer approved the payment (CodeTrouble);
 * its status is launch_over then, which older releases know. `held_until` holds the use of a code as well as the launch place. `form`: the number of the form with which a free order was made, so that
 * the same form sent twice makes one.
 */
const SITE_V11 = `
CREATE TABLE IF NOT EXISTS discounts(
  code TEXT PRIMARY KEY,
  product TEXT,
  percent INTEGER,
  amount INTEGER,
  currency TEXT,
  uses INTEGER NOT NULL DEFAULT 1,
  until TEXT,
  renewals INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
ALTER TABLE orders ADD COLUMN code TEXT;
ALTER TABLE orders ADD COLUMN discount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN code_gone TEXT;
ALTER TABLE orders ADD COLUMN form TEXT;
CREATE INDEX IF NOT EXISTS orders_code ON orders(code, mode) WHERE code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS orders_form ON orders(form) WHERE form IS NOT NULL;
`;

/** v12 (additive): `no_refunds` 1: refunds were switched off (givesRefunds in shop.ts) when the order was made, so its receipt says that there are none. What an older release makes has 0. */
const SITE_V12 = 'ALTER TABLE orders ADD COLUMN no_refunds INTEGER NOT NULL DEFAULT 0;';

/**
 * v13 (additive): `order_at`: when a row became an order, with its number. NULL: an unfinished purchase, whose `number` is a negative filler, because the column cannot be empty and older
 * releases read it (shop-orders.ts). Such a row is deleted when nobody has paid in time.
 */
const siteV13 = (db: SiteDb): void => {
  db.exec(`ALTER TABLE orders ADD COLUMN order_at TEXT;
CREATE INDEX IF NOT EXISTS orders_unfinished ON orders(created_at) WHERE order_at IS NULL;`);
  putOrdersRight(db);
};

/**
 * v14 (additive): `pay_page`: the address of the page at PayPal where the buyer pays an unfinished purchase, for when the same form is sent again. It opens the payment as `paypal_order` does, so nothing
 * gives it out but the answer to that form, and it is emptied when PayPal is asked for the money or the purchase is decided. `form` has the number of every form from here on, not only of a free order.
 */
const SITE_V14 = 'ALTER TABLE orders ADD COLUMN pay_page TEXT;';

/**
 * v15 (additive): the emails with the private links of all orders of an address, which the buyer asks for on a page (kind links in `shop_mails`): `order_id` is the newest of these orders and `address` the
 * address, in small letters. Everybody can ask, and some hosts count every row that is read, so what is looked up for it has an index.
 */
const SITE_V15 = `
CREATE INDEX IF NOT EXISTS orders_email ON orders(lower(email));
CREATE INDEX IF NOT EXISTS shop_mails_links ON shop_mails(address) WHERE kind='links';
CREATE INDEX IF NOT EXISTS shop_mails_links_sent ON shop_mails(sent_at) WHERE kind='links';
`;

/**
 * People who sign in with email and password, and where they are signed in (people.ts). Passwords are stored as slow hashes (password.ts),
 * invitations and sessions as sha256 hashes. An invitation is part of its person: a new one takes the place of the one before.
 */
const instancePeople = (p: string) => `
CREATE TABLE IF NOT EXISTS ${p}people(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL,
  site TEXT,
  password TEXT,
  invite_hash TEXT UNIQUE,
  invite_expires_at TEXT,
  created_at TEXT NOT NULL,
  signed_in_at TEXT
);
CREATE TABLE IF NOT EXISTS ${p}sessions(
  hash TEXT PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  person_id TEXT NOT NULL,
  device TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ${p}sessions_person ON ${p}sessions(person_id);
`;

/**
 * The people of a site go with it, whoever deletes it: a later site with the same slug is another one. A trigger, because an older release that
 * runs on this database for a while does not know them.
 */
const instancePeopleOfSite = (p: string) => `
CREATE TRIGGER IF NOT EXISTS ${p}people_of_site AFTER DELETE ON ${p}sites BEGIN
  DELETE FROM ${p}sessions WHERE person_id IN (SELECT id FROM ${p}people WHERE site = OLD.slug);
  DELETE FROM ${p}people WHERE site = OLD.slug;
END;
`;

/** One change of the database. `breaks`: programs older than this release cannot use the database after it. Leave it out for what they do not notice: a new table, a new column, a value that has a default. */
interface Step { up: string | ((db: SiteDb) => void); breaks?: string }

/** The first release. Its programs know the site database up to step 6 and the instance database up to step 1. */
const FIRST = { release: '1.0.0', site: 6, instance: 1 };

const SITE_STEPS: Step[] = [{ up: SITE_V1 }, { up: SITE_V2 }, { up: SITE_V3 }, { up: SITE_V4 }, { up: SITE_V5 }, { up: SITE_V6 }, { up: siteV7 }, { up: SITE_V8 }, { up: SITE_V9 }, { up: SITE_V10 }, { up: SITE_V11 }, { up: SITE_V12 }, { up: siteV13 }, { up: SITE_V14 }, { up: SITE_V15 }];
const instanceSteps = (p: string): Step[] => [{ up: instanceV1(p) }, { up: instanceV2(p) }, { up: instancePeople(p) }, { up: instancePeopleOfSite(p) }];

/** Number of the oldest program that can use a database after all these steps: that of the last step that breaks older ones. */
export const oldestStep = (steps: Step[], first: number): number => Math.max(first, steps.findLastIndex((s) => s.breaks) + 1);
/** The oldest release that can use the database of this one: an upgrade can be taken back as far as this (docs/upgrade.md). */
export const oldestRelease = (...lists: Step[][]): string => lists.flat().map((s) => s.breaks).filter((r) => r !== undefined)
  .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0] ?? FIRST.release;
export const OLDEST_RELEASE = oldestRelease(SITE_STEPS, instanceSteps(''));

/**
 * Changes go forward only. `schema_steps` counts the steps that were done. `schema_version` is the number that a program compares with its own and
 * refuses when it is higher, 1.0.0 already did: it names the oldest program that can still use the database, so an older release works again
 * after an upgrade and finds nothing to do, and the next upgrade goes on where the last one stopped. All steps are done or none.
 */
export function migrate(db: SiteDb, steps: Step[], first: number, meta = 'meta'): void {
  db.exec(`CREATE TABLE IF NOT EXISTS ${meta}(key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const read = (key: string) => { const v = db.get<{ value: string }>(`SELECT value FROM ${meta} WHERE key=?`, key)?.value; return v === undefined ? undefined : Number(v); };
  const oldest = read('schema_version') ?? 0;
  if (oldest > steps.length) throw new Error(`Database schema version ${oldest} is newer than this Keelzen build (${steps.length}). Upgrade Keelzen.`);
  const done = read('schema_steps') ?? oldest;
  const now = oldestStep(steps, first);
  if (done > steps.length || (done === steps.length && oldest === now)) return;
  db.transaction(() => {
    for (const { up } of steps.slice(done)) if (typeof up === 'string') db.exec(up); else up(db);
    for (const [key, value] of [['schema_steps', steps.length], ['schema_version', now]] as const) {
      db.run(`INSERT INTO ${meta}(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, String(value));
    }
  });
}

export const migrateSite = (db: SiteDb) => migrate(db, SITE_STEPS, FIRST.site);
/** `prefix` goes before every instance table name, for an instance that shares its database with a site (both have `meta` and `journal`). */
export const migrateInstance = (db: SiteDb, prefix = '') => migrate(db, instanceSteps(prefix), FIRST.instance, `${prefix}meta`);
