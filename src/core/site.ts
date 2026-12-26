// One site = one SQLite database (port SiteDb). This module owns every read and write of the draft tables and records a
// revision (before/after) for each draft write. Rendering never reads draft tables directly: it reads a SiteData view
// (loadDraft here, or a published snapshot in publish.ts).
import type { SiteDb, SqlValue } from './ports.js';
import { addRevision, migrateSite } from './db-schema.js';
import { SettingsSchema, TokensSchema, type Entry, type EntryOutline, type FormDef, type ItemType, type MediaItem, type MenuItem, type Page, type Redirect, type Settings, type Tokens } from './schema.js';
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
import { buildUrlTable, checkAddresses, ownPlace, samePlaces, type Addressed, type AddressHolder, type UrlTable } from './urls.js';
import { mergePatch, randomHex, sameJson, tryDecode } from './util.js';
import { withTextMoment } from './words.js';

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
interface RedirectRow { src: string; dest: string; code: number; auto: number }

export const pageFromRow = (r: PageRow): Page => ({
  id: r.id, locale: r.locale, slug: r.slug, title: r.title, ...(r.parent ? { parent: r.parent } : {}), group: r.grp,
  status: r.status === 'draft' ? 'draft' : 'published', sections: j(r.sections, []), seo: j(r.seo, {}),
  ...(r.nav_title ? { navTitle: r.nav_title } : {}), order: r.ord, updatedAt: r.updated_at,
});
export const entryFromRow = (r: EntryRow): Entry => readStored('entry', {
  id: r.id, type: r.type, locale: r.locale, slug: r.slug, title: r.title, group: r.grp, status: r.status === 'draft' ? 'draft' : 'published',
  fields: j(r.fields, {}), sections: j(r.sections, []), seo: j(r.seo, {}), ...(r.date ? { date: r.date } : {}), order: r.ord, updatedAt: r.updated_at,
});
const redirectFromRow = (r: RedirectRow): Redirect => ({ from: r.src, to: r.dest, code: r.code, auto: !!r.auto });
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

/** The name of a file in a text, also in one that is JSON, unless a link leads to it. */
const SHOWN = /\/media\/(?<!href\s*=\s*\\?["']?\/media\/)(?!_v\/)([\w./%-]+)/g;

/** A copy that whoever gets it may change. The texts in it are the same ones. */
function copyOf<T>(v: T): T {
  if (Array.isArray(v)) return v.map(copyOf) as T;
  if (typeof v !== 'object' || v === null) return v;
  const out: Record<string, unknown> = {};
  for (const k in v) out[k] = copyOf(v[k]);
  return out as T;
}
/** How many letters are in the texts of it. */
const lettersIn = (v: unknown): number => (typeof v === 'string' ? v.length : typeof v === 'object' && v !== null ? Object.values(v).reduce((n: number, x) => n + lettersIn(x), 0) : 0);
/** What is kept of the table of the entries. `at`: its version that `all` is like, in the order of the list; `known`: that one and those that came of it by writing the entries `wrote`. */
interface KeptEntries { at: string; known: Set<string>; wrote: Set<string>; all: Entry[]; letters: number }
/** The websites whose entries are kept, the one that was asked last at the end. */
const keeping = new Set<Site>();

export class Site {
  readonly slug: string;
  readonly db: SiteDb;
  private readonly now: () => Date;
  /** Set while a command runs (commands/registry.ts); writes to one site never overlap. */
  step?: Step;
  /** Set while asOne runs. */
  private inOne = false;
  private table?: { of: string; from: Addressed; table: UrlTable };
  private kept?: KeptEntries;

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
  /** The values of all keys that begin with `prefix`, by the rest of the key. */
  metaBelow(prefix: string): Map<string, string> {
    const end = prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1);
    return new Map(this.db.all<{ key: string; value: string }>('SELECT key, value FROM meta WHERE key>=? AND key<? ORDER BY key', prefix, end).map((r) => [r.key.slice(prefix.length), r.value]));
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
    return { settings: this.settings(), types: this.types(), pages: this.pages(), entries: this.outlines() };
  }
  /** Where each page and entry of the draft stands, those with status draft too; kept until something else stands there. It knows nothing of redirects and files. */
  addresses(): UrlTable {
    const of = this.db.version('meta', 'item_types', 'pages', 'entries');
    if (this.table?.of !== of) {
      const from = this.addressed(), had = this.table;
      this.table = { of, from, table: had && samePlaces(had.from, from, 'title', 'group', 'order') ? had.table : buildUrlTable(from, { drafts: true }) };
    }
    return this.table.table;
  }
  /**
   * The entries, in their order, for reading alone: whoever hands one on makes a copy. To read and to understand some thousand long ones takes a fifth of a second, and one
   * undo asks for them ten times, so they stay in memory, and only those are read again that were written since, or whose writing was taken back. `only`: when they are there.
   */
  private allEntries(only?: 'kept'): Entry[] | undefined {
    const at = this.db.version('entries'), had = this.kept?.known.has(at) && this.kept.known.size <= 200 ? this.kept : undefined;
    if (!had) {
      if (only) return undefined;
      const all = this.db.all<EntryRow>('SELECT * FROM entries ORDER BY type, locale, ord, title').map(entryFromRow);
      this.keep({ at, known: new Set([at]), wrote: new Set(), all, letters: lettersIn(all.map((e) => e.fields)) });
      return all;
    }
    if (had.at !== at) {
      const byId = new Map(had.all.map((e) => [e.id, e]));
      for (const id of had.wrote) {
        const e = this.entry(id);
        had.letters += lettersIn(e?.fields) - lettersIn(byId.get(id)?.fields);
        if (e) byId.set(id, e); else byId.delete(id);
      }
      // Another process may have made one since `at` was asked for.
      had.all = this.db.all<{ id: string }>('SELECT id FROM entries ORDER BY type, locale, ord, title').flatMap(({ id }) => byId.get(id) ?? this.entry(id) ?? []);
      had.at = at;
    }
    this.keep(had);
    return had.all;
  }
  /** All websites together keep so much as this database allows; the one that nobody has asked for the longest gives way. */
  private keep(what: KeptEntries | undefined): void {
    this.kept = what && what.letters <= this.db.keeps ? what : undefined;
    keeping.delete(this);
    if (!this.kept) return;
    keeping.add(this);
    let all = 0;
    for (const site of keeping) all += site.kept!.letters;
    for (const site of keeping) if (all > this.db.keeps) { all -= site.kept!.letters; site.keep(undefined); } else break;
  }
  /** The one way to write the table of the entries, so that what is kept of it stays good. */
  private writeEntries(id: string, sql: string, ...values: SqlValue[]): void {
    const goesOn = this.kept?.known.has(this.db.version('entries'));
    this.db.run(sql, ...values);
    if (goesOn) { this.kept!.known.add(this.db.version('entries')); this.kept!.wrote.add(id); }
  }
  close(): void {
    this.keep(undefined);
    this.db.close();
  }
  /** The entries, or those of a type, without their texts: some hundred long ones take time to read. */
  outlines(type?: string): EntryOutline[] {
    const kept = this.allEntries('kept');
    if (kept) return (type === undefined ? kept : kept.filter((e) => e.type === type)).map(({ date: _, ...e }) => ({ ...e, fields: {}, sections: [...e.sections], seo: copyOf(e.seo) }));
    const all = "SELECT id, type, locale, slug, title, grp, status, '{}' AS fields, sections, seo, NULL AS date, ord, updated_at FROM entries", order = 'ORDER BY type, locale, ord, title';
    return (type === undefined ? this.db.all<EntryRow>(`${all} ${order}`) : this.db.all<EntryRow>(`${all} WHERE type=? ${order}`, type)).map(entryFromRow);
  }

  /** The entry of a type that has a slug in a language, by the index: an import makes some thousand new ones in a row. */
  entryNamed(type: string, locale: string, slug: string): { id: string; title: string } | undefined {
    return this.db.get<{ id: string; title: string }>('SELECT id, title FROM entries WHERE type=? AND locale=? AND slug=?', type, locale, slug);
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
    const own = (x: T | undefined) => (x && 'path' in x ? x.path : undefined);
    const field = list.some((x, i) => own(x) !== own(before[i])) ? 'path' : 'slug';
    if (list.some((x, i) => !before[i] || !sameJson(ownPlace(before[i]), ownPlace(x)))) this.asOne(write, { field }); else write();
  }
  /** Give rows that are about to be written a slug that no record can have. */
  private freeSlugs(table: 'pages' | 'entries', list: { id: string }[]): void {
    if (list.length > 1) for (const { id } of list) { const sql = `UPDATE ${table} SET slug='~' || id WHERE id=?`; if (table === 'entries') this.writeEntries(id, sql, id); else this.db.run(sql, id); }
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
    const before = this.section(id), next = storedHtml(html, this.typesNow);
    this.db.run('INSERT INTO sections(id, html, updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET html=excluded.html, updated_at=excluded.updated_at', id, next, this.iso());
    this.revise(by, 'section', id, before && storedHtml(before, this.typesNow), next);
  }
  deleteSection(by: string, id: string): void {
    const before = this.section(id);
    if (before === undefined) return;
    this.db.run('DELETE FROM sections WHERE id=?', id);
    this.revise(by, 'section', id, storedHtml(before, this.typesNow), undefined);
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
    const before = this.components().get(name), next = storedComponent(rec, this.typesNow);
    this.db.run('INSERT INTO components(name, html, description, updated_at) VALUES(?,?,?,?) ON CONFLICT(name) DO UPDATE SET html=excluded.html, description=excluded.description, updated_at=excluded.updated_at',
      name, next.html, rec.description ?? null, this.iso());
    this.revise(by, 'component', name, before && storedComponent(before, this.typesNow), next);
  }
  deleteComponent(by: string, name: string): void {
    const before = this.components().get(name);
    if (!before) return;
    this.db.run('DELETE FROM components WHERE name=?', name);
    this.revise(by, 'component', name, storedComponent(before, this.typesNow), undefined);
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
  /** For what stores HTML: the fields of the types say what a <kz-field> means (stored.ts). */
  private readonly typesNow = () => this.types();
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
    const all = this.allEntries()!;
    return (type ? all.filter((e) => e.type === type) : all).map(copyOf);
  }
  /** The entries of a type in the order of entries(), of one language or status alone, and how many there are; `limit`, `offset`: a part of them. */
  entriesOf(type: string, { locale = null, status, limit = -1, offset = 0 }: { locale?: string | null; status?: Entry['status']; limit?: number; offset?: number } = {}): { entries: Entry[]; total: number } {
    const which = "FROM entries WHERE type=? AND (? IS NULL OR locale=?) AND (? IS NULL OR (status='draft')=?)", draft = status ? Number(status === 'draft') : null, of = [type, locale, locale, draft, draft];
    return { entries: this.db.all<EntryRow>(`SELECT * ${which} ORDER BY locale, ord, title LIMIT ? OFFSET ?`, ...of, limit, offset).map(entryFromRow), total: this.db.get<{ n: number }>(`SELECT COUNT(*) AS n ${which}`, ...of)!.n };
  }
  entry(id: string): Entry | undefined {
    const r = this.db.get<EntryRow>('SELECT * FROM entries WHERE id=?', id);
    return r ? entryFromRow(r) : undefined;
  }
  putEntry(by: string, e: Entry): Entry {
    return this.putEntries(by, [e])[0]!;
  }
  /** Like putPages. Returns them as they are stored. */
  putEntries(by: string, given: Entry[]): Entry[] {
    return this.db.transaction(() => {
      const before = given.map((e) => this.entry(e.id)), types = this.types(), { timezone } = this.settings();
      const list = given.map((e, i) => withTextMoment(e, before[i], types.get(e.type), timezone));
      this.placed(list, before, () => {
        this.freeSlugs('entries', list);
        list.forEach((e, i) => this.writeEntry(by, e, before[i]));
      });
      return list;
    });
  }
  private writeEntry(by: string, e: Entry, before: Entry | undefined): void {
    const clash = this.entryNamed(e.type, e.locale, e.slug);
    if (clash && clash.id !== e.id) fail('slug_taken', `Slug "${e.slug}" is already used by entry "${clash.id}" ("${clash.title}").`, 'Choose another slug.', 'slug', { holder: { kind: 'entry', ...clash } satisfies AddressHolder });
    const stored = storedEntry(e, this.typesNow);
    this.writeEntries(
      e.id,
      `INSERT INTO entries(id, type, locale, slug, title, grp, status, fields, sections, seo, date, ord, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET type=excluded.type, locale=excluded.locale, slug=excluded.slug, title=excluded.title, grp=excluded.grp, status=excluded.status,
       fields=excluded.fields, sections=excluded.sections, seo=excluded.seo, date=excluded.date, ord=excluded.ord, updated_at=excluded.updated_at`,
      e.id, e.type, e.locale, e.slug, e.title, e.group, e.status, JSON.stringify(stored.fields), JSON.stringify(e.sections), JSON.stringify(stored.seo), e.date ?? null, e.order, e.updatedAt,
    );
    // Just as in the table, where an older release looks whether it changed since; with the time of the save, so an undo brings back the moment of the words.
    const content = ({ updatedAt: _, textAt: __, ...x }: Entry) => JSON.stringify(x);
    if (!before || content(before) !== content(e)) this.revise(by, 'entry', e.id, before && storedEntry(before, this.typesNow), stored);
  }
  deleteEntry(by: string, id: string): void {
    const before = this.entry(id);
    if (!before) return;
    this.writeEntries(id, 'DELETE FROM entries WHERE id=?', id);
    this.revise(by, 'entry', id, storedEntry(before, this.typesNow), undefined);
  }

  // ---- media ----
  /** `limit`: only so many, from the one after `offset` on. */
  mediaList(limit = -1, offset = 0): MediaItem[] {
    return this.db.all<MediaRow>('SELECT * FROM media ORDER BY path LIMIT ? OFFSET ?', limit, offset).map(mediaFromRow);
  }
  mediaCount(): number {
    return this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM media')!.n;
  }
  media(path: string): MediaItem | undefined {
    const r = this.db.get<MediaRow>('SELECT * FROM media WHERE path=?', path);
    return r ? mediaFromRow(r) : undefined;
  }
  /** The pictures that pages and entries of the draft show, the newest last, but for those whose hash is in `known`. A link means the file itself. */
  shownMedia(known: ReadonlySet<string>): MediaItem[] {
    const texts = this.db.all<{ text: string }>(`SELECT fields AS text FROM entries UNION ALL SELECT html FROM sections WHERE id IN
      (SELECT j.value FROM (SELECT sections FROM pages UNION ALL SELECT sections FROM entries) x, json_each(x.sections) j)`);
    const names = new Set(texts.flatMap(({ text }) => [...text.matchAll(SHOWN)].map(([, name]) => tryDecode(name!))));
    return this.db.all<MediaRow>('SELECT * FROM media WHERE path IN (SELECT value FROM json_each(?)) AND sha NOT IN (SELECT value FROM json_each(?)) ORDER BY created_at',
      JSON.stringify([...names]), JSON.stringify([...known])).map(mediaFromRow);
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
    return this.db.all<RedirectRow>('SELECT src, dest, code, auto FROM redirects ORDER BY src').map(redirectFromRow);
  }
  redirect(from: string): Redirect | undefined {
    const r = this.db.get<RedirectRow>('SELECT src, dest, code, auto FROM redirects WHERE src=?', from);
    return r && redirectFromRow(r);
  }
  putRedirect(by: string, r: Redirect): void {
    const before = this.redirect(r.from);
    this.db.run('INSERT INTO redirects(src, dest, code, auto, created_at) VALUES(?,?,?,?,?) ON CONFLICT(src) DO UPDATE SET dest=excluded.dest, code=excluded.code, auto=excluded.auto',
      r.from, r.to, r.code, r.auto ? 1 : 0, this.iso());
    this.revise(by, 'redirect', r.from, before, r);
  }
  deleteRedirect(by: string, from: string): void {
    const before = this.redirect(from);
    if (!before) return;
    this.db.run('DELETE FROM redirects WHERE src=?', from);
    this.revise(by, 'redirect', from, before, undefined);
  }

  // ---- journal ----
  journal(by: string, via: string, command: string, args: string, ok: boolean, error?: string): void {
    this.db.run('INSERT INTO journal(at, actor, via, command, args, ok, error) VALUES(?,?,?,?,?,?,?)', this.iso(), by, via, command, args, ok ? 1 : 0, error ?? null);
  }

  /** The draft as a renderable view. `brief`: how the site is built, without what is long to read: the texts of the entries, files and redirects. */
  loadDraft({ brief = false } = {}): SiteData {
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
      entries: brief ? this.outlines().map((e) => ({ ...e, fields: {} })) : this.entries(),
      redirects: brief ? [] : this.redirects(),
      media: new Map(brief ? [] : this.mediaList().map((m) => [m.path, m])),
      fonts: this.fonts(),
      scripts: this.scripts(),
    };
  }
}
