// One site = one SQLite database (port SiteDb). This module owns every read and write of the draft tables and records a
// revision (before/after) for each draft write. Rendering never reads draft tables directly: it reads a SiteData view
// (loadDraft here, or a published snapshot in publish.ts).
import type { SiteDb } from './ports.js';
import { addRevision, migrateSite } from './db-schema.js';
import { SettingsSchema, TokensSchema, type Entry, type FormDef, type ItemType, type MediaItem, type MenuItem, type Page, type Redirect, type Settings, type Tokens } from './schema.js';
import { defaultTokens } from './tokens.js';
import { fail } from './errors.js';
import { normalizeFormDef } from './forms.js';
import type { Actor } from './instance.js';
import { readStored, storedComponent, storedEntry, storedForm, storedHtml, storedSettings, storedTokens } from './stored.js';
import { checkRefTypes } from './refs.js';
import { requireAdmin, type SiteScript } from './scripts.js';
import type { SiteFont } from './site-fonts.js';
import { checkHours } from './hours.js';
import { checkSettingsLinks } from './links.js';
import { checkAddresses, type Addressed, type AddressHolder } from './urls.js';
import { mergePatch, randomHex } from './util.js';

export interface ComponentRec { html: string; description?: string }

/** The command that is writing: all its revisions carry the same mark, so undo takes them back together. */
export interface Step {
  id: string;
  /** Id of the token that runs the command; without it the revisions are nobody's to undo (made by the platform). */
  actor?: string;
  /** For a connected app: its name, and the person or access token that it acts for. */
  app?: { name: string; for?: Actor['for'] };
  /** The step that this one takes back. */
  undoes?: string;
}
export const newStep = (by?: Pick<Actor, 'id' | 'app' | 'for'>): Step => ({ id: randomHex(8), ...(by ? { actor: by.id } : {}), ...(by?.app ? { app: { name: by.app, for: by.for } } : {}) });

/** The settings with a merge patch, like site.update takes it. */
export function patchedSettings(cur: Settings, patch: Record<string, unknown>): Settings {
  const next = SettingsSchema.parse(mergePatch(cur, patch));
  if (!next.locales.includes(next.defaultLocale)) fail('invalid_locales', `defaultLocale "${next.defaultLocale}" is not in locales.`, 'Include the default locale in the locales list.', 'patch.locales');
  return next;
}

/** Everything a renderer needs, from the draft or from a published snapshot. */
export interface SiteData {
  /** null = draft view. */
  snapshotId: number | null;
  /** ISO time the snapshot was made (draft: load time). Drives sitemap lastmod. */
  at: string;
  settings: Settings;
  tokens: Tokens;
  pages: Page[];
  sections: Map<string, string>;
  components: Map<string, ComponentRec>;
  /** Key: `${name}:${locale}`. */
  menus: Map<string, MenuItem[]>;
  forms: Map<string, FormDef>;
  types: Map<string, ItemType>;
  entries: Entry[];
  redirects: Redirect[];
  media: Map<string, MediaItem>;
  /** Fonts of the site beside the built-in ones, by id. */
  fonts: Map<string, SiteFont>;
  scripts: Map<string, SiteScript>;
  /** Snapshot that the scripts of a live view are from, when that is another one than the content (publish.ts, rollback). */
  scriptsFrom?: number;
}

const j = <T>(s: string | null | undefined, d: T): T => {
  if (s === null || s === undefined) return d;
  try { return JSON.parse(s) as T; } catch { return d; }
};

interface PageRow { id: string; locale: string; slug: string; title: string; parent: string | null; grp: string; status: string; sections: string; seo: string; nav_title: string | null; ord: number; updated_at: string }
interface EntryRow { id: string; type: string; locale: string; slug: string; title: string; grp: string; status: string; fields: string; sections: string; seo: string; date: string | null; ord: number; updated_at: string }
interface MediaRow { path: string; mime: string; size: number; width: number | null; height: number | null; alt: string | null; alts: string | null; sha: string; replaced: number | null; created_at: string }

export const pageFromRow = (r: PageRow): Page => ({
  id: r.id, locale: r.locale, slug: r.slug, title: r.title, ...(r.parent ? { parent: r.parent } : {}), group: r.grp,
  status: r.status === 'draft' ? 'draft' : 'published', sections: j(r.sections, []), seo: j(r.seo, {}),
  ...(r.nav_title ? { navTitle: r.nav_title } : {}), order: r.ord, updatedAt: r.updated_at,
});
export const entryFromRow = (r: EntryRow): Entry => ({
  id: r.id, type: r.type, locale: r.locale, slug: r.slug, title: r.title, group: r.grp, status: r.status === 'draft' ? 'draft' : 'published',
  fields: readStored('entry', { fields: j(r.fields, {}) }).fields, sections: j(r.sections, []), seo: j(r.seo, {}), ...(r.date ? { date: r.date } : {}), order: r.ord, updatedAt: r.updated_at,
});
const mediaFromRow = (r: MediaRow): MediaItem => ({
  path: r.path, mime: r.mime, size: r.size, ...(r.width ? { width: r.width } : {}), ...(r.height ? { height: r.height } : {}),
  ...(r.alt ? { alt: r.alt } : {}), ...(altsOf(r.alts) ? { alts: altsOf(r.alts) } : {}), sha: r.sha, ...(r.replaced ? { replaced: true } : {}), createdAt: r.created_at,
});
/** media.alts column: JSON {locale: text}; empty, missing or unreadable → undefined. */
function altsOf(raw: string | null): Record<string, string> | undefined {
  const v = raw ? j<Record<string, unknown>>(raw, {}) : {};
  const out = Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== ''));
  return Object.keys(out).length ? out : undefined;
}

/** What the address of a page or entry is made of, beside the page above it or its item type. */
const placeOf = (x: Page | Entry) => JSON.stringify([x.locale, x.slug, 'type' in x ? x.type : x.parent]);

export class Site {
  readonly slug: string;
  readonly db: SiteDb;
  private readonly now: () => Date;
  /** Set while a command runs (commands/registry.ts); writes to one site never overlap. */
  step?: Step;
  /** Set while asOne runs. */
  private inOne = false;

  constructor(slug: string, db: SiteDb, now: () => Date = () => new Date()) {
    this.slug = slug;
    this.db = db;
    this.now = now;
    migrateSite(db);
  }

  iso(): string {
    return this.now().toISOString();
  }

  // ---- meta ----
  meta(key: string): string | undefined {
    return this.db.get<{ value: string }>('SELECT value FROM meta WHERE key=?', key)?.value;
  }
  setMeta(key: string, value: string): void {
    this.db.run('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value);
  }
  isInitialized(): boolean {
    return this.meta('settings') !== undefined;
  }

  /** First-time setup of an empty database. */
  init(settings: Partial<Settings> & { name: string }, preset?: string): void {
    if (this.isInitialized()) fail('site_exists', `Site "${this.slug}" already exists.`, 'Use site.update to change it.');
    const s = SettingsSchema.parse(settings);
    if (!s.locales.includes(s.defaultLocale)) s.locales.unshift(s.defaultLocale);
    this.db.transaction(() => {
      this.setMeta('settings', JSON.stringify(storedSettings(s)));
      this.setMeta('tokens', JSON.stringify(storedTokens(defaultTokens(preset), new Map())));
      this.setMeta('created_at', this.iso());
    });
  }

  // ---- revisions ----
  /** Run `fn` with another mark on the revisions it writes. */
  marked<T>(step: Step, fn: () => T): T {
    const outer = this.step;
    this.step = step;
    try { return fn(); } finally { this.step = outer; }
  }
  revise(by: string, entity: string, id: string, before: unknown, after: unknown): void {
    const b = before === undefined ? null : typeof before === 'string' ? before : JSON.stringify(before);
    const a = after === undefined ? null : typeof after === 'string' ? after : JSON.stringify(after);
    if (a === b) return;
    addRevision(this.db, { at: this.iso(), actor: by, entity, entityId: id, before: b, after: a, step: this.step?.id, stepActor: this.step?.actor, stepApp: this.step?.app, undoes: this.step?.undoes });
  }

  // ---- rules between records ----
  /**
   * Run writes as one change. Every write that can break a rule between records goes through here, and when `fn` is done the rules hold: no
   * page or entry has the address of another one, and no ref field points to an item type that is not there. `field`: the input that an
   * error about an address names. `check: false`: the caller has seen to the rules itself, as far as they can hold.
   */
  asOne<T>(fn: () => T, { field, check = true }: { field?: string; check?: boolean } = {}): T {
    if (this.inOne) return fn();
    this.inOne = true;
    try {
      return this.db.transaction(() => {
        const before = check ? this.addressed() : undefined;
        const out = fn();
        if (before) {
          const after = this.addressed();
          checkAddresses(before, after, field);
          checkRefTypes(before.types, after.types);
        }
        return out;
      });
    } finally { this.inOne = false; }
  }
  /** What addresses depend on, without reading the texts of the entries. */
  private addressed(): Addressed {
    const entries = this.db.all<EntryRow>("SELECT id, type, locale, slug, title, grp, status, '{}' AS fields, '[]' AS sections, '{}' AS seo, NULL AS date, ord, updated_at FROM entries ORDER BY type, locale, ord, title");
    return { settings: this.settings(), types: this.types(), pages: this.pages(), entries: entries.map(entryFromRow) };
  }

  // ---- settings & tokens ----
  settings(): Settings {
    const raw = this.meta('settings');
    if (raw === undefined) fail('not_a_site', `Site "${this.slug}" is not set up yet.`, 'Create it with site.create (or `keelzen init`).');
    return SettingsSchema.parse(readStored('settings', JSON.parse(raw!)));
  }
  /** `stored`: settings that were saved before and come back. Their links and hours are taken as they are. */
  setSettings(by: string, next: Settings, { stored = false }: { stored?: boolean } = {}): void {
    const before = this.meta('settings');
    const s = SettingsSchema.parse(next);
    if (!stored) {
      const was = before === undefined ? undefined : this.settings();
      checkSettingsLinks(was, s);
      checkHours(was?.business, s.business);
    }
    const text = JSON.stringify(storedSettings(s));
    const write = () => this.db.transaction(() => {
      this.setMeta('settings', text);
      this.revise(by, 'settings', 'site', before, text);
      // The opening rows in the forms that follow the business. Nothing changed for this version, so there is no revision.
      for (const [id, def] of this.forms()) if (def.booking?.openHours === 'business') this.db.run('UPDATE forms SET def=? WHERE id=?', JSON.stringify(storedForm(def, s.business)), id);
    });
    const languages = (x: Settings) => JSON.stringify([x.defaultLocale, x.locales]);
    if (before !== undefined && languages(this.settings()) !== languages(s)) this.asOne(write); else write();
  }
  tokens(): Tokens {
    const raw = this.meta('tokens');
    return raw === undefined ? defaultTokens() : TokensSchema.parse(readStored('tokens', JSON.parse(raw)));
  }
  setTokens(by: string, next: Tokens): void {
    const before = this.meta('tokens');
    const t = JSON.stringify(storedTokens(TokensSchema.parse(next), this.fonts()));
    this.setMeta('tokens', t);
    this.revise(by, 'tokens', 'site', before, t);
  }

  // ---- pages ----
  pages(): Page[] {
    return this.db.all<PageRow>('SELECT * FROM pages ORDER BY locale, ord, slug').map(pageFromRow);
  }
  page(id: string): Page | undefined {
    const r = this.db.get<PageRow>('SELECT * FROM pages WHERE id=?', id);
    return r ? pageFromRow(r) : undefined;
  }
  putPage(by: string, p: Page): void {
    this.putPages(by, [p]);
  }
  /** Store several pages at once: pages that trade slugs with each other do not get in each other's way. */
  putPages(by: string, list: Page[]): void {
    this.db.transaction(() => {
      const before = list.map((p) => this.page(p.id));
      this.placed(list, before, () => {
        this.freeSlugs('pages', list);
        list.forEach((p, i) => this.writePage(by, p, before[i]));
      });
    });
  }
  /** Write pages or entries, as one change when one of them is new or gets another address. */
  private placed<T extends Page | Entry>(list: T[], before: (T | undefined)[], write: () => void): void {
    if (list.some((x, i) => !before[i] || placeOf(before[i]) !== placeOf(x))) this.asOne(write, { field: 'slug' }); else write();
  }
  /** Give rows that are about to be written a slug that no record can have. */
  private freeSlugs(table: 'pages' | 'entries', list: { id: string }[]): void {
    if (list.length > 1) for (const { id } of list) this.db.run(`UPDATE ${table} SET slug='~' || id WHERE id=?`, id);
  }
  private writePage(by: string, p: Page, before: Page | undefined): void {
    const clash = this.db.get<{ id: string; title: string }>('SELECT id, title FROM pages WHERE locale=? AND parent IS ? AND slug=? AND id<>?', p.locale, p.parent ?? null, p.slug, p.id);
    if (clash) fail('slug_taken', `Slug "${p.slug}" is already used by page "${clash.id}" ("${clash.title}") in locale "${p.locale}".`, 'Choose another slug or update that page.', 'slug', { holder: { kind: 'page', ...clash } satisfies AddressHolder });
    this.db.run(
      `INSERT INTO pages(id, locale, slug, title, parent, grp, status, sections, seo, nav_title, ord, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET locale=excluded.locale, slug=excluded.slug, title=excluded.title, parent=excluded.parent, grp=excluded.grp, status=excluded.status,
       sections=excluded.sections, seo=excluded.seo, nav_title=excluded.nav_title, ord=excluded.ord, updated_at=excluded.updated_at`,
      p.id, p.locale, p.slug, p.title, p.parent ?? null, p.group, p.status, JSON.stringify(p.sections), JSON.stringify(p.seo), p.navTitle ?? null, p.order, p.updatedAt,
    );
    const { updatedAt: _a, ...b } = before ?? ({} as Page);
    const { updatedAt: _b, ...a } = p;
    this.revise(by, 'page', p.id, before ? b : undefined, a);
  }
  deletePage(by: string, id: string): void {
    const before = this.page(id);
    if (!before) return;
    // Its subpages move to the top level.
    this.asOne(() => {
      this.db.run('DELETE FROM pages WHERE id=?', id);
      this.revise(by, 'page', id, before, undefined);
    });
  }

  // ---- sections ----
  section(id: string): string | undefined {
    const row = this.db.get<{ html: string }>('SELECT html FROM sections WHERE id=?', id);
    return row && readStored('section', row.html);
  }
  sectionIds(): string[] {
    return this.db.all<{ id: string }>('SELECT id FROM sections ORDER BY id').map((r) => r.id);
  }
  putSection(by: string, id: string, html: string): void {
    const before = this.section(id), next = storedHtml(html);
    this.db.run('INSERT INTO sections(id, html, updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET html=excluded.html, updated_at=excluded.updated_at', id, next, this.iso());
    this.revise(by, 'section', id, before && storedHtml(before), next);
  }
  deleteSection(by: string, id: string): void {
    const before = this.section(id);
    if (before === undefined) return;
    this.db.run('DELETE FROM sections WHERE id=?', id);
    this.revise(by, 'section', id, storedHtml(before), undefined);
  }
  /** The pages and entries whose section list contains a section, read once for all sections. */
  sectionUsers(): (id: string) => string[] {
    const users = new Map<string, string[]>();
    const note = (user: string, ids: string[]) => { for (const id of new Set(ids)) users.set(id, users.get(id) ?? []).get(id)!.push(user); };
    for (const p of this.pages()) note('page:' + p.id, p.sections);
    for (const e of this.entries()) note('entry:' + e.id, e.sections);
    return (id) => users.get(id) ?? [];
  }

  // ---- components ----
  components(): Map<string, ComponentRec> {
    return new Map(this.db.all<{ name: string; html: string; description: string | null }>('SELECT name, html, description FROM components ORDER BY name')
      .map((r) => [r.name, readStored('component', { html: r.html, ...(r.description ? { description: r.description } : {}) })]));
  }
  putComponent(by: string, name: string, rec: ComponentRec): void {
    const before = this.components().get(name), next = storedComponent(rec);
    this.db.run('INSERT INTO components(name, html, description, updated_at) VALUES(?,?,?,?) ON CONFLICT(name) DO UPDATE SET html=excluded.html, description=excluded.description, updated_at=excluded.updated_at',
      name, next.html, rec.description ?? null, this.iso());
    this.revise(by, 'component', name, before && storedComponent(before), next);
  }
  deleteComponent(by: string, name: string): void {
    const before = this.components().get(name);
    if (!before) return;
    this.db.run('DELETE FROM components WHERE name=?', name);
    this.revise(by, 'component', name, storedComponent(before), undefined);
  }

  // ---- menus ----
  menus(): Map<string, MenuItem[]> {
    return new Map(this.db.all<{ name: string; locale: string; items: string }>('SELECT name, locale, items FROM menus ORDER BY name, locale').map((r) => [`${r.name}:${r.locale}`, j(r.items, [])]));
  }
  putMenu(by: string, name: string, locale: string, items: MenuItem[]): void {
    const before = this.menus().get(`${name}:${locale}`);
    this.db.run('INSERT INTO menus(name, locale, items, updated_at) VALUES(?,?,?,?) ON CONFLICT(name, locale) DO UPDATE SET items=excluded.items, updated_at=excluded.updated_at', name, locale, JSON.stringify(items), this.iso());
    this.revise(by, 'menu', `${name}:${locale}`, before, items);
  }
  deleteMenu(by: string, name: string, locale: string): void {
    const before = this.menus().get(`${name}:${locale}`);
    if (!before) return;
    this.db.run('DELETE FROM menus WHERE name=? AND locale=?', name, locale);
    this.revise(by, 'menu', `${name}:${locale}`, before, undefined);
  }

  // ---- forms ----
  forms(): Map<string, FormDef> {
    return new Map(this.db.all<{ id: string; def: string }>('SELECT id, def FROM forms ORDER BY id').map((r) => [r.id, normalizeFormDef(readStored('form', j(r.def, {})), r.id)]));
  }
  putForm(by: string, id: string, def: FormDef): void {
    const before = this.forms().get(id), { business } = this.settings();
    const next = storedForm(def, business);
    this.db.run('INSERT INTO forms(id, def, updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET def=excluded.def, updated_at=excluded.updated_at', id, JSON.stringify(next), this.iso());
    this.revise(by, 'form', id, before && storedForm(before, business), next);
  }
  deleteForm(by: string, id: string): void {
    const before = this.forms().get(id);
    if (!before) return;
    this.db.run('DELETE FROM forms WHERE id=?', id);
    this.revise(by, 'form', id, storedForm(before, this.settings().business), undefined);
  }

  // ---- secrets (provider keys): never part of the draft view, snapshots, exports or revisions ----
  secret(name: string): string | undefined {
    return this.db.get<{ value: string }>('SELECT value FROM secrets WHERE name=?', name)?.value;
  }
  setSecret(name: string, value: string | null): void {
    if (value === null) this.db.run('DELETE FROM secrets WHERE name=?', name);
    else this.db.run('INSERT INTO secrets(name, value, updated_at) VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at', name, value, this.iso());
  }

  // ---- item types & entries ----
  /**
   * `def` is the definition word by word, which an older release compares with the published one and with the revisions. It names an order only
   * after somebody set one, and what an older release stored names none: then the column says it.
   */
  private typeRows(): Map<string, { def: ItemType; order: number }> {
    return new Map(this.db.all<{ id: string; def: string; ord: number | null }>('SELECT id, def, ord FROM item_types ORDER BY id')
      .map((r) => { const def = j(r.def, {} as ItemType); return [r.id, { def, order: def.order ?? r.ord ?? 0 }]; }));
  }
  /** Every type with its order. */
  types(): Map<string, ItemType> {
    return new Map([...this.typeRows()].map(([id, { def, order }]) => [id, { ...def, order }]));
  }
  /** The definition of a type as a version keeps it. */
  storedType(id: string): ItemType | undefined {
    return this.typeRows().get(id)?.def;
  }
  /** Without an order, like in what an older release stored, the type stays where it is. */
  putType(by: string, id: string, { order: wanted, ...type }: ItemType): void {
    const was = this.typeRows().get(id);
    const order = wanted ?? was?.order ?? 0;
    const moved = order !== (was?.order ?? 0);
    const def: ItemType = moved || was?.def.order !== undefined ? { ...type, order } : type;
    this.asOne(() => {
      this.db.run('INSERT INTO item_types(id, def, ord, updated_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET def=excluded.def, ord=excluded.ord, updated_at=excluded.updated_at', id, JSON.stringify(def), order, this.iso());
      // Where the order changes, the revision names the one before too, so that taking it back brings that one back.
      this.revise(by, 'type', id, was && moved ? { ...was.def, order: was.order } : was?.def, def);
    });
  }
  deleteType(by: string, id: string): void {
    const was = this.typeRows().get(id);
    if (!was) return;
    this.asOne(() => {
      this.db.run('DELETE FROM item_types WHERE id=?', id);
      this.revise(by, 'type', id, was.order ? { ...was.def, order: was.order } : was.def, undefined);
    });
  }
  entries(type?: string): Entry[] {
    const rows = type
      ? this.db.all<EntryRow>('SELECT * FROM entries WHERE type=? ORDER BY locale, ord, title', type)
      : this.db.all<EntryRow>('SELECT * FROM entries ORDER BY type, locale, ord, title');
    return rows.map(entryFromRow);
  }
  entry(id: string): Entry | undefined {
    const r = this.db.get<EntryRow>('SELECT * FROM entries WHERE id=?', id);
    return r ? entryFromRow(r) : undefined;
  }
  putEntry(by: string, e: Entry): void {
    this.putEntries(by, [e]);
  }
  /** Like putPages. */
  putEntries(by: string, list: Entry[]): void {
    this.db.transaction(() => {
      const before = list.map((e) => this.entry(e.id));
      this.placed(list, before, () => {
        this.freeSlugs('entries', list);
        list.forEach((e, i) => this.writeEntry(by, e, before[i]));
      });
    });
  }
  private writeEntry(by: string, e: Entry, before: Entry | undefined): void {
    const clash = this.db.get<{ id: string; title: string }>('SELECT id, title FROM entries WHERE type=? AND locale=? AND slug=? AND id<>?', e.type, e.locale, e.slug, e.id);
    if (clash) fail('slug_taken', `Slug "${e.slug}" is already used by entry "${clash.id}" ("${clash.title}").`, 'Choose another slug.', 'slug', { holder: { kind: 'entry', ...clash } satisfies AddressHolder });
    this.db.run(
      `INSERT INTO entries(id, type, locale, slug, title, grp, status, fields, sections, seo, date, ord, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET type=excluded.type, locale=excluded.locale, slug=excluded.slug, title=excluded.title, grp=excluded.grp, status=excluded.status,
       fields=excluded.fields, sections=excluded.sections, seo=excluded.seo, date=excluded.date, ord=excluded.ord, updated_at=excluded.updated_at`,
      e.id, e.type, e.locale, e.slug, e.title, e.group, e.status, JSON.stringify(storedEntry(e).fields), JSON.stringify(e.sections), JSON.stringify(e.seo), e.date ?? null, e.order, e.updatedAt,
    );
    const text = ({ updatedAt: _, ...x }: Entry) => storedEntry(x);
    this.revise(by, 'entry', e.id, before && text(before), text(e));
  }
  deleteEntry(by: string, id: string): void {
    const before = this.entry(id);
    if (!before) return;
    this.db.run('DELETE FROM entries WHERE id=?', id);
    this.revise(by, 'entry', id, storedEntry(before), undefined);
  }

  // ---- media ----
  mediaList(): MediaItem[] {
    return this.db.all<MediaRow>('SELECT * FROM media ORDER BY path').map(mediaFromRow);
  }
  media(path: string): MediaItem | undefined {
    const r = this.db.get<MediaRow>('SELECT * FROM media WHERE path=?', path);
    return r ? mediaFromRow(r) : undefined;
  }
  putMedia(by: string, m: MediaItem): void {
    const before = this.media(m.path);
    const alts = m.alts && Object.keys(m.alts).length ? JSON.stringify(m.alts) : null;
    this.db.run(`INSERT INTO media(path, mime, size, width, height, alt, alts, sha, replaced, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(path) DO UPDATE SET mime=excluded.mime, size=excluded.size, width=excluded.width, height=excluded.height, alt=excluded.alt, alts=excluded.alts, sha=excluded.sha, replaced=excluded.replaced`,
    m.path, m.mime, m.size, m.width ?? null, m.height ?? null, m.alt ?? null, alts, m.sha, m.replaced ? 1 : null, m.createdAt);
    this.revise(by, 'media', m.path, before, m);
  }
  deleteMedia(by: string, path: string): void {
    const before = this.media(path);
    if (!before) return;
    this.db.run('DELETE FROM media WHERE path=?', path);
    this.revise(by, 'media', path, before, undefined);
  }

  // ---- fonts ----
  private defs<T>(table: 'fonts' | 'scripts'): Map<string, T> {
    return new Map(this.db.all<{ id: string; def: string }>(`SELECT id, def FROM ${table} ORDER BY id`).map((r) => [r.id, JSON.parse(r.def) as T]));
  }
  private putDef(table: 'fonts' | 'scripts', id: string, def: unknown): void {
    this.db.run(`INSERT INTO ${table}(id, def, updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET def=excluded.def, updated_at=excluded.updated_at`, id, JSON.stringify(def), this.iso());
  }
  fonts(): Map<string, SiteFont> {
    return this.defs('fonts');
  }
  putFont(by: string, id: string, def: SiteFont): void {
    const before = this.fonts().get(id);
    this.putDef('fonts', id, def);
    this.revise(by, 'font', id, before, def);
  }
  deleteFont(by: string, id: string): void {
    const before = this.fonts().get(id);
    if (!before) return;
    this.db.run('DELETE FROM fonts WHERE id=?', id);
    this.revise(by, 'font', id, before, undefined);
  }

  // ---- scripts: the only two ways to write one, both for an admin alone ----
  scripts(): Map<string, SiteScript> {
    return this.defs('scripts');
  }
  putScript(actor: Actor, id: string, def: SiteScript): void {
    requireAdmin(actor, id);
    const before = this.scripts().get(id);
    this.putDef('scripts', id, def);
    this.revise(actor.name, 'script', id, before, def);
  }
  deleteScript(actor: Actor, id: string): void {
    requireAdmin(actor, id);
    const before = this.scripts().get(id);
    if (!before) return;
    this.db.run('DELETE FROM scripts WHERE id=?', id);
    this.revise(actor.name, 'script', id, before, undefined);
  }

  // ---- redirects ----
  redirects(): Redirect[] {
    return this.db.all<{ src: string; dest: string; code: number; auto: number }>('SELECT src, dest, code, auto FROM redirects ORDER BY src')
      .map((r) => ({ from: r.src, to: r.dest, code: r.code, auto: !!r.auto }));
  }
  putRedirect(by: string, r: Redirect): void {
    const before = this.redirects().find((x) => x.from === r.from);
    this.db.run('INSERT INTO redirects(src, dest, code, auto, created_at) VALUES(?,?,?,?,?) ON CONFLICT(src) DO UPDATE SET dest=excluded.dest, code=excluded.code, auto=excluded.auto',
      r.from, r.to, r.code, r.auto ? 1 : 0, this.iso());
    this.revise(by, 'redirect', r.from, before, r);
  }
  deleteRedirect(by: string, from: string): void {
    const before = this.redirects().find((x) => x.from === from);
    if (!before) return;
    this.db.run('DELETE FROM redirects WHERE src=?', from);
    this.revise(by, 'redirect', from, before, undefined);
  }

  // ---- journal ----
  journal(by: string, via: string, command: string, args: string, ok: boolean, error?: string): void {
    this.db.run('INSERT INTO journal(at, actor, via, command, args, ok, error) VALUES(?,?,?,?,?,?,?)', this.iso(), by, via, command, args, ok ? 1 : 0, error ?? null);
  }

  /** The draft as a renderable view. */
  loadDraft(): SiteData {
    return {
      snapshotId: null,
      at: this.iso(),
      settings: this.settings(),
      tokens: this.tokens(),
      pages: this.pages(),
      sections: new Map(this.db.all<{ id: string; html: string }>('SELECT id, html FROM sections').map((r) => [r.id, readStored('section', r.html)])),
      components: this.components(),
      menus: this.menus(),
      forms: this.forms(),
      types: this.types(),
      entries: this.entries(),
      redirects: this.redirects(),
      media: new Map(this.mediaList().map((m) => [m.path, m])),
      fonts: this.fonts(),
      scripts: this.scripts(),
    };
  }
}
