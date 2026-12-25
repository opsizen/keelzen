// Taking changes back. Every draft write is a revision with the record before and after it; undoing one puts "before" back
// as a new revision, so an undo can be undone. The revisions of one command share a step (Site.step).
import { lastRevision, REVISIONS } from './db-schema.js';
import { fail } from './errors.js';
import { normalizeFormDef, type FormDef } from './forms.js';
import { hasScope, type Actor, type Scope } from './instance.js';
import { inToday, twins, withLanguages, type Former, type NewLanguages } from './languages.js';
import { sectionCopy, titleIn } from './html/ops.js';
import { checkAbove, checkUnused, circled, nests } from './refs.js';
import type { SiteScript } from './scripts.js';
import { checkFonts, type SiteFont } from './site-fonts.js';
import { SettingsSchema, TokensSchema, type Entry, type ItemType, type MediaItem, type MenuItem, type Page, type Redirect, type Settings, type Tokens } from './schema.js';
import { beyondContent } from './settings-scope.js';
import { patchedSettings, type ComponentRec, type Site, type SiteData } from './site.js';
import { readStored } from './stored.js';
import { inLoop } from './urls.js';
import { keyOf, knownTo, languagesIn, ledOn, listingIt, otherwise, relinker, writtenIn, type Named, type Relink, type Since, type UsedBy } from './used-on.js';
import { freeName, stableJson } from './util.js';
import { textMoment } from './words.js';

export interface RevisionRow { id: number; at: string; actor: string; entity: string; entity_id: string; before: string | null; after: string | null; step: string | null; step_actor: string | null; step_app: string | null; undoes: string | null }
/** A record and what it should be; undefined: it should not be there. `copyOf`: a section that comes back under a free id, because another one has its own. */
export interface Target { entity: string; id: string; value: unknown; copyOf?: string }
/** A record that was put back, with the revision that did it. */
export interface Reverted { revision: number; entity: string; entityId: string; copyOf?: string; change: 'create' | 'update' | 'delete'; title?: string }

export const changeOf = (r: Pick<RevisionRow, 'before' | 'after'>): Reverted['change'] => (r.before === null ? 'create' : r.after === null ? 'delete' : 'update');

const menuKey = (id: string) => id.split(':') as [string, string];

/** How each kind of record is read, written and removed. Pages and entries are written together (settle). */
const KINDS: Record<string, { get(s: Site, id: string): unknown; put?(s: Site, by: Actor, id: string, v: any): void; del?(s: Site, by: Actor, id: string): void }> = {
  settings: { get: (s) => s.settings(), put: (s, by, _id, v: Settings) => s.setSettings(by.name, v, { stored: true }) },
  tokens: { get: (s) => s.tokens(), put: (s, by, _id, v: Tokens) => s.setTokens(by.name, v) },
  page: { get: (s, id) => s.page(id), del: (s, by, id) => s.deletePage(by.name, id) },
  entry: { get: (s, id) => s.entry(id), del: (s, by, id) => s.deleteEntry(by.name, id) },
  section: { get: (s, id) => s.section(id), put: (s, by, id, v: string) => s.putSection(by.name, id, v), del: (s, by, id) => s.deleteSection(by.name, id) },
  component: { get: (s, id) => s.components().get(id), put: (s, by, id, v: ComponentRec) => s.putComponent(by.name, id, v), del: (s, by, id) => s.deleteComponent(by.name, id) },
  menu: { get: (s, id) => s.menus().get(id), put: (s, by, id, v: MenuItem[]) => s.putMenu(by.name, ...menuKey(id), v), del: (s, by, id) => s.deleteMenu(by.name, ...menuKey(id)) },
  form: { get: (s, id) => s.forms().get(id), put: (s, by, id, v: FormDef) => s.putForm(by.name, id, v), del: (s, by, id) => s.deleteForm(by.name, id) },
  type: { get: (s, id) => s.types().get(id), put: (s, by, id, v: ItemType) => s.putType(by.name, id, v), del: (s, by, id) => s.deleteType(by.name, id) },
  media: { get: (s, id) => s.media(id), put: (s, by, _id, v: MediaItem) => s.putMedia(by.name, v), del: (s, by, id) => s.deleteMedia(by.name, id) },
  font: { get: (s, id) => s.fonts().get(id), put: (s, by, id, v: SiteFont) => s.putFont(by.name, id, v), del: (s, by, id) => s.deleteFont(by.name, id) },
  // Site.putScript and deleteScript refuse everybody but an admin.
  script: { get: (s, id) => s.scripts().get(id), put: (s, by, id, v: SiteScript) => s.putScript(by, id, v), del: (s, by, id) => s.deleteScript(by, id) },
  redirect: { get: (s, id) => s.redirect(id), put: (s, by, _id, v: Redirect) => s.putRedirect(by.name, v), del: (s, by, id) => s.deleteRedirect(by.name, id) },
};

/** The record of a revision, which holds sections as plain text and everything else as JSON. */
export const decode = (entity: string, text: string | null): unknown => (text === null ? undefined : readStored(entity, entity === 'section' ? text : JSON.parse(text)));
/** The same as text, for whoever reads a revision, without the moment of the words. Settings have the defaults of today, so that one that came with an update is no change of anybody. */
export function bodyOf(entity: string, text: string | null): string | null {
  const stored = decode(entity, text);
  const value = entity === 'settings' ? SettingsSchema.safeParse(stored).data ?? stored : entity === 'entry' && stored ? { ...stored, textAt: undefined } : stored;
  return value === undefined ? null : typeof value === 'string' ? value : JSON.stringify(value);
}

/** The content of a record as text to compare: without the times of saving, with the defaults of today's schemas. */
function contentOf(entity: string, id: string, v: any): string | undefined {
  if (v === undefined) return undefined;
  switch (entity) {
    case 'section': return v;
    case 'settings': return stableJson(SettingsSchema.parse(v));
    case 'tokens': return stableJson(TokensSchema.parse(v));
    case 'form': return stableJson(normalizeFormDef(v, id));
    case 'page': case 'entry': return stableJson({ ...v, updatedAt: undefined, textAt: undefined });
    case 'media': return stableJson({ ...v, createdAt: undefined });
    default: return stableJson(v);
  }
}

/** Whether two states of a record have the same content. An item type of an older release says nothing about its order (Site.putType). */
function same(entity: string, id: string, a: any, b: any): boolean {
  const any = entity === 'type' && a && b && (a.order === undefined || b.order === undefined) ? { order: undefined } : undefined;
  return contentOf(entity, id, any ? { ...a, ...any } : a) === contentOf(entity, id, any ? { ...b, ...any } : b);
}

/** The records that are not yet what they should be. `read` gives the record as it is now. */
export const different = (targets: Target[], read: (t: Target) => unknown): Target[] => targets.filter((t) => !same(t.entity, t.id, read(t), t.value));

/** Pages whose parents lead back to them. */
function looped(site: Site): string[] {
  const parents = new Map(site.pages().map((p) => [p.id, p.parent]));
  return [...parents.keys()].filter((id) => inLoop(id, (x) => parents.get(x)));
}

/** Categories whose parents lead back to them. */
function circles(site: Site): Entry[] {
  const types = site.types();
  return [...types.keys()].filter((id) => nests(types, id)).flatMap((id) => circled({ types, entries: site.entries(id) }));
}

/**
 * Give records the state they should have. Call it in a transaction. Fails when that would take away what other records need:
 * the item type of an entry, the font of a text, or a hierarchy of pages or categories without loops. A language that goes leaves what is written in it stored.
 * The words of an entry come back with their moment.
 */
export function settle(site: Site, by: Actor, targets: Target[]): void {
  const loops = new Set([...looped(site), ...circles(site).map((e) => e.id)]);
  const dated = <T extends Page | Entry>(entity: string) => targets.filter((t) => t.entity === entity && t.value !== undefined)
    .map((t) => ({ ...(t.value as T), updatedAt: (t.value as T).updatedAt ?? site.iso() }));
  const names = new Map([...site.types()].map(([id, x]) => [id, x.name]));
  const localeOf = (v: unknown) => (v as Listing | undefined)?.locale;
  noteFormer(site, targets.flatMap((t) => { const [from, to] = listing(t.entity) ? [localeOf(KINDS[t.entity]!.get(site, t.id)), localeOf(t.value)] : []; return from && to && from !== to ? [{ from, to }] : []; }));
  // Removed records first: they may hold the slug of one that comes back.
  for (const t of targets) if (t.value === undefined) KINDS[t.entity]!.del?.(site, by, t.id);
  site.putPages(by.name, dated<Page>('page'));
  site.putEntries(by.name, dated<Entry>('entry').map((e) => ({ ...e, textAt: textMoment(e) })));
  for (const t of targets) if (t.value !== undefined) KINDS[t.entity]!.put?.(site, by, t.id, t.value);
  for (const t of targets) if (t.entity === 'type' && t.value === undefined && site.entries(t.id).length) fail('type_in_use', `Item type "${t.id}" cannot go away: it still has entries.`, 'Delete its entries first (entries.delete).', undefined, { name: names.get(t.id) });
  if (targets.some((t) => t.entity === 'font' || t.entity === 'tokens')) checkFonts(site.tokens(), site.fonts());
  const loop = looped(site).find((x) => !loops.has(x));
  if (loop) fail('invalid_parent', `Page "${loop}" would be above its own parent.`, `Give it another parent first, or none: pages.update {"id":"${loop}","parent":null}.`);
  for (const e of circles(site)) if (!loops.has(e.id)) checkAbove({ types: site.types(), entries: site.entries(e.type) }, e);
}

/** The scope that the command needed which made this change. */
export function scopeFor(entity: string, before: any, after: any): Scope {
  switch (entity) {
    case 'settings': {
      if (stableJson(before?.notifications) !== stableJson(after?.notifications)) return 'admin';
      const [was, is] = [before, after].map((x) => SettingsSchema.safeParse(x).data);
      return was && is && !beyondContent(was, is) ? 'content' : 'design';
    }
    case 'script': return 'admin';
    case 'tokens': case 'component': case 'type': case 'font': return 'design';
    case 'media': return before && before.sha !== after?.sha ? 'publish' : 'content';
    default: return 'content';
  }
}

/** The record of a revision as it is now, as text like in the revision. */
export function nowOf(site: Site, r: RevisionRow, rows = [r]): string | null {
  const v = KINDS[r.entity]!.get(site, asToday(site, rows).id(r));
  return v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v);
}
const isNow = (site: Site, entity: string, id: string, value: unknown) => same(entity, id, KINDS[entity]!.get(site, id), value);

/** The record is as it was before this revision. `rows`: all that would be taken back with it, oldest first. */
export function isUndone(site: Site, r: RevisionRow, rows = [r]): boolean {
  const { id, value } = asToday(site, rows);
  return isNow(site, r.entity, id(r), value(r, 'before'));
}

/** Later revisions of the record, oldest first, that taking this one back would lose; none when they were taken back themselves, nor one that only gave it another language, nor what a publish wrote itself. */
export function laterThan(site: Site, r: RevisionRow, rows = [r]): RevisionRow[] {
  const { id, value } = asToday(site, rows);
  // A menu goes from one language to another by going away there and coming here.
  const went = (x: RevisionRow) => x.entity === 'menu' && sameStep(site, x).some((y) => y.entity === 'menu' && id(y) === id(x) && y.before === x.after && y.after === x.before);
  return isNow(site, r.entity, id(r), value(r, 'after')) ? [] : site.db.all<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE entity=? AND entity_id IN (?, ?) AND id>? ORDER BY id`, r.entity, r.entity_id, id(r), r.id)
    .filter((x) => !(x.step && !x.step_actor) && !same(x.entity, x.entity_id, value(x, 'before'), value(x, 'after')) && !went(x));
}

/** Whether the settings can have a value at this path. A list counts as one value. */
function isSetting([key, ...rest]: string[], schema: any = SettingsSchema): boolean {
  const def = schema.def;
  if (key === undefined) return true;
  if (def.innerType) return isSetting([key, ...rest], def.innerType);
  if (def.type === 'union') return def.options.some((x: unknown) => isSetting([key, ...rest], x));
  if (def.type === 'record') return isSetting(rest, def.valueType);
  return def.type === 'object' && Object.hasOwn(def.shape, key) && isSetting(rest, def.shape[key]);
}

/**
 * The revisions after `id` that changed one of these records, oldest first; none of a record that is by now as it was then. `records`: as in the
 * revisions, like "section:home-hero", or one of the settings, like "settings:business.hours".
 */
export function changedSince(site: Site, id: number, records: string[]): RevisionRow[] {
  const saved = new Set(site.db.all<RevisionRow>(`SELECT DISTINCT entity, entity_id FROM ${REVISIONS} WHERE id>?`, id).map((r) => `${r.entity}:${r.entity_id}`));
  const rows = records.flatMap((key) => {
    const colon = key.indexOf(':'), entity = key.slice(0, colon), of = key.slice(colon + 1);
    const kind = KINDS[entity] ?? fail('invalid_input', `There is no record "${key}".`, `Send "<entity>:<entityId>" as in revisions.list, like "section:home-hero"; entities: ${Object.keys(KINDS).join(', ')}.`, 'ifUnchanged.records');
    const path = entity === 'settings' && of !== 'site' ? of.split('.') : undefined, record = path ? 'site' : of;
    if (path && !isSetting(path) && path.reduce<any>((x, k) => x?.[k], site.settings()) === undefined) fail('invalid_input', `There is no setting "${of}".`, 'Send its path as in the answer of site.get, like "settings:business.hours" or "settings:announcement.text".', 'ifUnchanged.records');
    if (!saved.has(`${entity}:${record}`)) return [];
    const setting = (v: unknown) => stableJson(path!.reduce<any>((x, k) => x?.[k], SettingsSchema.parse(v)));
    const alike = (a: unknown, b: unknown) => (path ? setting(a) === setting(b) : same(entity, record, a, b));
    const later = site.db.all<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE entity=? AND entity_id=? AND id>? ORDER BY id`, entity, record, id);
    return alike(decode(entity, later[0]!.before), kind.get(site, record)) ? [] : later.filter((r) => !alike(decode(entity, r.before), decode(entity, r.after)));
  });
  return [...new Map(rows.map((r) => [r.id, r])).values()].sort((a, b) => a.id - b.id);
}
/** Later revisions as an error names them. */
export const inWords = (rows: RevisionRow[]) => rows.slice(-10).map((r) => `revision ${r.id} (${changeOf(r)} by ${r.actor}, ${r.at})`).join(', ');
export const inData = (rows: RevisionRow[]) => rows.map((r) => ({ id: r.id, at: r.at, actor: r.actor, entity: r.entity, entityId: r.entity_id, change: changeOf(r) }));

export function revision(site: Site, id: number): RevisionRow {
  return site.db.get<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE id=?`, id) ?? fail('revision_not_found', `There is no revision ${id}.`, 'List them with revisions.list.', 'id');
}

type Listing = Page | Entry;
const listing = (entity: string) => entity === 'page' || entity === 'entry';
/** `list` with `id` behind the section that it follows in `was`; at the start when none of those is there. `as`: the id that it has in `list`. */
function placed(list: string[], was: string[], id: string, as = id): string[] {
  const before = was.slice(0, was.indexOf(id)).findLast((x) => list.includes(x));
  return list.toSpliced(before === undefined ? 0 : list.indexOf(before) + 1, 0, as);
}
/** The revision that deleted the section first after `r`, or in the same command. */
const goneSince = (site: Site, id: string, r: RevisionRow) => site.db.get<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE entity='section' AND entity_id=? AND after IS NULL AND (id>=? OR step=?) ORDER BY id LIMIT 1`, id, r.id, r.step);
/** Whether the section with this id is another one now than the one that `gone` deleted: made anew, with a text of its own. */
const isAnother = (site: Site, id: string, gone: RevisionRow) => ![undefined, gone.before].includes(site.section(id))
  && site.db.get<{ after: string }>(`SELECT after FROM ${REVISIONS} WHERE entity='section' AND entity_id=? AND before IS NULL ORDER BY id DESC LIMIT 1`, id)?.after !== gone.before;
const lists = (r: RevisionRow, text: string | null, id: string) => !!(decode(r.entity, text) as Listing | undefined)?.sections.includes(id);
/** The revisions of pages and entries that lost a section with `gone`, which deleted it. */
const takenOff = (site: Site, gone: RevisionRow) => sameStep(site, gone).filter((r) => listing(r.entity) && lists(r, r.before, gone.entity_id) && !lists(r, r.after, gone.entity_id));
/**
 * The sections that a page or an entry which is gone had lost with their deletion, each with the list it stood in, and that came back while it was
 * away: they could not take their place then.
 */
function lostBefore(site: Site, { entity, id }: Named): [string, string[]][] {
  const lost = new Map<string, string[]>();
  let left = 0;
  for (const r of site.db.all<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE entity=? AND entity_id=? ORDER BY id`, entity, id)) {
    const [was, is] = [r.before, r.after].map((x) => (decode(entity, x) as Listing | undefined)?.sections);
    if (!is) { left = r.id; continue; }
    for (const s of is) lost.delete(s);
    const less = (was ?? []).filter((s) => !is.includes(s) && site.section(s) !== undefined);
    if (less.length) for (const gone of sameStep(site, r)) if (gone.entity === 'section' && gone.after === null && less.includes(gone.entity_id) && !isAnother(site, gone.entity_id, gone)) lost.set(gone.entity_id, was!);
  }
  // One that was back before the page went away is not on it because somebody took it off, or wanted it so.
  return [...lost].filter(([s]) => site.db.get(`SELECT 1 FROM ${REVISIONS} WHERE entity='section' AND entity_id=? AND before IS NULL AND id>?`, s, left));
}
/** The revision that made the section with this id: not one that only brought it back. */
function making(site: Site, id: string): RevisionRow | undefined {
  let made: RevisionRow | undefined, gone: string | null = null;
  for (const r of site.db.all<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE entity='section' AND entity_id=? AND (before IS NULL OR after IS NULL) ORDER BY id`, id)) {
    if (r.before !== null) gone = r.before; else if (!made || r.after !== gone) made = r;
  }
  return made;
}
/** Those that put this section on a page or an entry since it was made, oldest first. */
const putsOn = (site: Site, { entity, id: on }: Named, id: string, made = making(site, id)) => site.db.all<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE entity=? AND entity_id=? ORDER BY id`, entity, on)
  .filter((r) => (!made || r.id > made.id || (!!r.step && r.step === made.step)) && lists(r, r.after, id) && !lists(r, r.before, id));
/**
 * Which of the pages and entries that list a section had it first. `made`: by the command that made the section, or by whoever made it;
 * else somebody put it there, or nobody can tell.
 */
export function firstWith<T extends Named>(site: Site, id: string, on: T[]): { on: T; made: boolean } | undefined {
  const made = making(site, id), all = on.map((x) => ({ on: x, put: putsOn(site, x, id, made)[0] })).sort((a, b) => (a.put?.id ?? 0) - (b.put?.id ?? 0));
  const [first] = all, same = (key: 'step' | 'step_actor') => !!made?.[key] && first!.put?.[key] === made[key];
  return first && { on: first.on, made: same('step') || same('step_actor') };
}

/**
 * A page or an entry and its sections hold together: none is left with a section that is not there. A section that goes away leaves the lists it
 * is in, and one whose deletion is taken back has its place again in those it was in. A record that comes back brings the sections that are gone, for
 * itself alone: another one that lost them has them again with their deletion. When another section has the id of one of them by now, that one stays
 * as it is, and the record gets its own under a free id. `rows`: what is taken back, oldest first.
 */
function withSections(site: Site, targets: Target[], rows: RevisionRow[]): Target[] {
  const all = new Map(targets.map((t) => [`${t.entity}:${t.id}`, t]));
  const put = (entity: string, id: string, value: unknown, copyOf?: string) => all.set(`${entity}:${id}`, { entity, id, value, ...(copyOf ? { copyOf } : {}) });
  const read = <T>(entity: string, id: string) => { const t = all.get(`${entity}:${id}`); return (t ? t.value : KINDS[entity]!.get(site, id)) as T | undefined; };
  const rowOf = (t: Target) => rows.find((r) => r.entity === t.entity && r.entity_id === t.id)!;
  const wanted = new Set(targets.flatMap((t) => (listing(t.entity) && t.value !== undefined ? (t.value as Listing).sections : [])));
  const takeItsPlace = (id: string, as: string, gone: RevisionRow) => {
    // Not on a page from which somebody took it off again after it was back.
    for (const r of takenOff(site, gone)) if (!putsOn(site, { entity: r.entity, id: r.entity_id }, id, gone).length) {
      const now = read<Listing>(r.entity, r.entity_id);
      if (now && !now.sections.includes(as)) put(r.entity, r.entity_id, { ...now, sections: placed(now.sections, (decode(r.entity, r.before) as Listing).sections, id, as) });
    }
  };
  /** The ids under which sections come back, by the revision that deleted them and by the target that asks for one. */
  const names = new Map<number | Target, string>();
  const nameOf = (id: string, gone: RevisionRow): string => {
    let as = names.get(gone.id);
    if (as !== undefined) return as;
    const given = [...names.values()].includes(id), t = given ? undefined : all.get(`section:${id}`), asked = t?.value as string | undefined;
    if (given || isAnother(site, id, gone)) {
      as = freeName(id, (x) => x === id || wanted.has(x) || all.has(`section:${x}`) || site.section(x) !== undefined);
      if (asked !== undefined) all.delete(`section:${id}`);
      put('section', as, sectionCopy(asked ?? gone.before!, as), id);
    } else {
      as = id;
      if (read('section', id) === undefined) put('section', id, gone.before!);
    }
    names.set(gone.id, as);
    if (t) names.set(t, as);
    return as;
  };
  for (const t of targets) if (listing(t.entity) && t.value !== undefined) {
    const value = t.value as Listing, now = (KINDS[t.entity]!.get(site, t.id) as Listing | undefined)?.sections;
    // A page that is there lists a section again as it is by now: only what comes back itself, the page or the section, needs a text of its own.
    const listed = (id: string) => now && (now.includes(id) || (site.section(id) !== undefined && !targets.some((x) => x.entity === 'section' && x.id === id)));
    const sections = value.sections.map((id) => { const gone = listed(id) ? undefined : goneSince(site, id, rowOf(t)); return gone ? nameOf(id, gone) : id; });
    const complete = (now ? [] : lostBefore(site, t)).reduce((list, [id, was]) => (list.includes(id) ? list : placed(list, was, id)), sections);
    put(t.entity, t.id, { ...value, sections: complete.filter((id) => read('section', id) !== undefined) });
  }
  const away = new Set(targets.filter((t) => t.entity === 'section' && t.value === undefined).map((t) => t.id));
  if (away.size) for (const [entity, x] of [...site.pages().map((p) => ['page', p] as const), ...site.entries().map((e) => ['entry', e] as const)]) {
    const t = all.get(`${entity}:${x.id}`), now = t ? t.value as Listing | undefined : x;
    if (now?.sections.some((id) => away.has(id))) put(entity, x.id, { ...now, sections: now.sections.filter((id) => !away.has(id)) });
  }
  for (const t of targets) if (t.entity === 'section' && t.value !== undefined) {
    const gone = goneSince(site, t.id, rowOf(t)), as = names.get(t) ?? t.id;
    if (gone && site.section(as) === undefined) takeItsPlace(t.id, as, gone);
  }
  // One that is there already, because a page brought it, is still missing where its deletion took it off.
  for (const gone of rows) if (gone.entity === 'section' && gone.after === null && !targets.some((t) => t.entity === 'section' && t.id === gone.entity_id) && site.section(gone.entity_id) === gone.before)
    takeItsPlace(gone.entity_id, gone.entity_id, gone);
  return different([...all.values()], (t) => KINDS[t.entity]!.get(site, t.id));
}

type Languages = Pick<Settings, 'defaultLocale' | 'locales'>;
const languagesOf = (s: Languages) => stableJson([s.defaultLocale, s.locales]);
/** Which languages were others before (languages.ts), beside the settings: a revision keeps the one of its time. */
const FORMER = 'former_languages', formerOf = (site: Site) => JSON.parse(site.meta(FORMER) ?? '{}') as Former;
function noteFormer(site: Site, moves: { from: string; to: string }[]): void {
  if (!moves.length) return;
  const all = formerOf(site);
  for (const { from, to } of moves) { all[from] = to; delete all[to]; }
  site.setMeta(FORMER, JSON.stringify(all));
}
/** Whether this revision gave the site other languages; a page or an entry another one. */
const turnsSite = (r: RevisionRow) => r.entity === 'settings' && r.before !== null && r.after !== null && languagesOf(JSON.parse(r.before)) !== languagesOf(JSON.parse(r.after));
const turnsListing = (r: RevisionRow) => listing(r.entity) && r.before !== null && r.after !== null && (JSON.parse(r.before) as Listing).locale !== (JSON.parse(r.after) as Listing).locale;
/** A change of the languages of the site. `alone`: nothing else was saved with it. So an older release changes them, which leads no link on. */
interface Turn { id: number; step: string | null; before: Languages; after: Languages; alone: boolean }
/** The changes from the revision `since` on, oldest first. */
function turnsOf(site: Site, since = 0): Turn[] {
  const read = (text: string) => { const { locales, defaultLocale } = JSON.parse(text) as Settings; return { locales, defaultLocale }; }, other = (key: string) => `json_extract(before, '$.${key}') IS NOT json_extract(after, '$.${key}')`;
  return site.db.all<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE entity='settings' AND id>=? AND before IS NOT NULL AND after IS NOT NULL AND (${other('locales')} OR ${other('defaultLocale')}) ORDER BY id`, since)
    .map((r) => ({ id: r.id, step: r.step, before: read(r.before!), after: read(r.after!), alone: sameStep(site, r).length === 1 }));
}
/**
 * The languages that the addresses in a text in `L` are from, as it was after the revision `id`: those of that time, or those from before an older release let `L` go. `language`: the
 * name of today for one of then.
 */
function timeOf(turns: Turn[], now: Languages, language: (L: string) => string, L: string | undefined, id = Infinity): Languages {
  const has = (x: Languages) => x.locales.some((y) => language(y) === L), then = turns.find((t) => t.id > id)?.before ?? now;
  const went = L === undefined || has(then) ? undefined : turns.findLast((t) => t.id <= id && has(t.before) && !has(t.after));
  return went?.alone ? went.before : then;
}
/** The draft, with the main language from when an older release let those go that something is written in. Not where somebody led the links on since. */
function draftSince(site: Site, turns?: Turn[]): Since {
  const d = site.loadDraft(), off = [...new Set(languagesIn(d).values())].filter((L) => !d.settings.locales.includes(L));
  if (!off.length) return d;
  const { language } = inToday(d.settings, formerOf(site)), all = turns ?? turnsOf(site);
  const mains = new Map(off.flatMap((L) => { const main = language(timeOf(all, d.settings, language, L).defaultLocale); return main === d.settings.defaultLocale ? [] : [[L, main] as const]; }));
  for (const L of [...mains.keys()]) if (ledOn({ ...d, mains }, L)) mains.delete(L);
  return { ...d, mains };
}
/** The revisions that give a page or an entry the language back that `r` changed: the settings of the same command, with which everything goes, or all of that command. None: `r` changed no language. */
export function languageBack(site: Site, r: RevisionRow): number[] {
  if (!turnsListing(r)) return [];
  const all = sameStep(site, r), set = all.find(turnsSite);
  return set ? [set.id] : [r.id, ...all.flatMap((x) => (x.id === r.id ? [] : x.id))];
}
interface AsToday { id(r: RevisionRow): string; value(r: RevisionRow, side: 'before' | 'after'): unknown }
/**
 * A record before or after one of these revisions, or of one that came later, as the site of today would have it: in the language that it is by now, and its links with the
 * addresses of today; a menu under the name with that language (`id`). As it was when the change of the languages itself is among them. `rows`: oldest first.
 */
function asToday(site: Site, rows: RevisionRow[]): AsToday {
  const ids = new Set(rows.map((r) => r.id)), steps = new Map(rows.filter(turnsListing).map((r) => [r.step, r])), whole = (r: RevisionRow) => sameStep(site, r).every((x) => ids.has(x.id));
  if (!rows.length || rows.some(turnsSite) || [...steps.values()].some(whole)) return { id: (r) => r.entity_id, value: (r, side) => decode(r.entity, r[side]) };
  const now = site.settings(), today = inToday(now, formerOf(site)), old: AsToday['value'] = (r, side) => today.value(r.entity, decode(r.entity, r[side]));
  const id = (r: RevisionRow) => { if (r.entity !== 'menu') return r.entity_id; const [name, L] = menuKey(r.entity_id); return `${name}:${today.language(L)}`; };
  if (!turnsOf(site, sameStep(site, rows[0]!)[0]!.id).length) return { id, value: old };
  const turns = turnsOf(site), d = draftSince(site, turns), languages = languagesIn(d), links = new Map<string, Relink | undefined>();
  const value: AsToday['value'] = (r, side) => {
    const v = old(r, side), L = (v as Listing | undefined)?.locale ?? languages.get(`${r.entity}:${id(r)}`);
    if (v === undefined) return v;
    const own = turns.filter((t) => t.step && t.step === r.step), then = timeOf(turns, now, today.language, L, own.length ? (side === 'before' ? own[0]!.id - 1 : own.at(-1)!.id) : r.id), key = `${languagesOf(then)} ${d.mains?.get(L ?? '')}`;
    if (!links.has(key)) links.set(key, relinker(today.site(d, then), knownTo(d, L)));
    return links.get(key)?.(r.entity, v) ?? v;
  };
  return { id, value };
}

/** The revisions of one record that are taken back. `own`: what of the record a later change must have left alone. */
interface Taken { first: RevisionRow; last: RevisionRow; own?: (v: unknown) => unknown }
/**
 * What taking revisions back asks of the draft, one target per record. `rows`: oldest first. `keep`: a page or an entry that is there keeps the
 * sections that were made and deleted since as they are, but for those that `rows` put there or took off, and the order of the others too when
 * `rows` did not change it. Records that are back already are left out.
 */
function targetsOf(site: Site, rows: RevisionRow[], force: boolean, keep = false): { targets: Target[]; records: Map<string, Taken> } {
  const records = new Map<string, Taken>(), { id: idOf, value } = asToday(site, rows);
  for (const r of rows) { const key = `${r.entity}:${idOf(r)}`; records.set(key, { first: records.get(key)?.first ?? r, last: r }); }
  const read = (t: Target) => KINDS[t.entity]!.get(site, t.id), steps = new Set(rows.map((r) => r.step));
  const targets = different([...records.values()].map((record) => {
    const { first, last } = record, target = { entity: first.entity, id: idOf(first), value: value(first, 'before') };
    const now = read(target) as Listing | undefined, was = target.value as Listing | undefined;
    if (!keep || !listing(target.entity) || !now || !was) return target;
    const after = value(last, 'after') as Listing | undefined;
    const made = (id: string) => site.db.all<{ id: number; step: string | null }>(`SELECT id, step FROM ${REVISIONS} WHERE entity='section' AND entity_id=? AND (before IS NULL OR after IS NULL) AND (id>? OR step=?)`, id, first.id, first.step);
    // A section that this change itself put on the page or took off, and that was there all the while, goes back with it, also when it was deleted since.
    const itsOwn = (id: string, all: ReturnType<typeof made>) => !!after && was.sections.includes(id) !== after.sections.includes(id) && all.every((x) => x.id > last.id && (!x.step || !steps.has(x.step)));
    const since = (id: string) => { const all = made(id); return all.length > 0 && !itsOwn(id, all); };
    const old = (v: unknown) => ((v as Listing | undefined)?.sections ?? []).filter((id) => !since(id));
    const moved = stableJson(old(was)) !== stableJson(old(after));
    // What a later change must have left alone: the sections only when their order is taken back.
    record.own = (v) => v && { ...(v as Listing), sections: moved ? old(v) : [] };
    if (!moved && !force) return { ...target, value: { ...was, sections: now.sections } };
    // With force it has its old list again; what was made since and is on no other page stays, and what is gone stays away.
    const elsewhere = (id: string) => [...site.pages(), ...site.entries()].some((x) => x.id !== target.id && x.sections.includes(id));
    const stays = (id: string) => !records.has(`section:${id}`) && since(id) && !(force && (was.sections.includes(id) ? site.section(id) !== undefined : elsewhere(id)));
    return { ...target, value: { ...was, sections: now.sections.filter(stays).reduce((list, id) => placed(list, now.sections, id), was.sections.filter((id) => !stays(id))) } };
  }), read);
  return { targets, records };
}
/** The same for somebody who may do it. Fails when a record was changed again by something else, unless `force`. */
function allowed(site: Site, actor: Actor, rows: RevisionRow[], force: boolean, keep = false): Target[] {
  const { targets, records } = targetsOf(site, rows, force, keep), read = (t: Target) => KINDS[t.entity]!.get(site, t.id), { value } = asToday(site, rows);
  for (const t of targets) {
    const { first, last, own = (v: unknown) => v } = records.get(`${t.entity}:${t.id}`)!;
    const after = value(last, 'after');
    const now = read(t);
    for (const need of [scopeFor(t.entity, t.value, after), ...(t.entity === 'settings' ? [scopeFor(t.entity, t.value, now)] : [])])
      if (!hasScope(actor.scopes, need)) fail('forbidden', `Taking back revision ${first.id} (${t.entity} "${t.id}") needs scope "${need}", like the change itself.`, `Use a token with scope "${need}".`);
    const newer = force || same(t.entity, t.id, own(now), own(after)) ? [] : laterThan(site, last, rows);
    if (newer.length) {
      fail('changed_later', `${t.entity} "${t.id}" was changed again after revision ${last.id}: ${inWords(newer)}.`,
        `Read them with revisions.get. To put the record back anyway and lose these later changes: revisions.revert {"id":${first.id},"force":true}.`, undefined,
        { newer: inData(newer) });
    }
  }
  return targets;
}

const MAPS = { section: 'sections', component: 'components', menu: 'menus', form: 'forms', type: 'types', media: 'media', font: 'fonts', script: 'scripts' } as const;
/** The draft as it is with these targets. Writes nothing. */
function withTargets(d: SiteData, targets: Target[]): SiteData {
  const out: SiteData = { ...d, ...Object.fromEntries(Object.values(MAPS).map((k) => [k, new Map<string, unknown>(d[k])])) };
  const others = <T>(list: T[], same: (x: T) => boolean, value: unknown) => [...list.filter((x) => !same(x)), ...(value === undefined ? [] : [value as T])];
  for (const { entity, id, value } of targets) {
    if (entity === 'settings') out.settings = SettingsSchema.parse(value);
    else if (entity === 'tokens') out.tokens = TokensSchema.parse(value);
    else if (entity === 'page') out.pages = others(out.pages, (p) => p.id === id, value);
    else if (entity === 'entry') out.entries = others(out.entries, (e) => e.id === id, value);
    else if (entity === 'redirect') out.redirects = others(out.redirects, (r) => r.from === id, value);
    else {
      const map = out[MAPS[entity as keyof typeof MAPS]] as Map<string, unknown>;
      if (value === undefined) map.delete(id); else map.set(id, entity === 'form' ? normalizeFormDef(value as FormDef, id) : value);
    }
  }
  return out;
}
const recordsOf = (d: SiteData) => new Map([
  ...d.pages.map((value): Target => ({ entity: 'page', id: value.id, value })), ...d.entries.map((value): Target => ({ entity: 'entry', id: value.id, value })), ...d.redirects.map((value): Target => ({ entity: 'redirect', id: value.from, value })),
  ...Object.entries(MAPS).flatMap(([entity, k]) => [...d[k]].map(([id, value]): Target => ({ entity, id, value }))),
].map((t) => [`${t.entity}:${t.id}`, t]));
/** What makes `is` out of `was` but for the settings; what did not change is the same object in both. */
function between(was: SiteData, is: SiteData): Target[] {
  const [a, b] = [recordsOf(was), recordsOf(is)];
  return [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k)?.value !== b.get(k)?.value).map((k) => b.get(k) ?? { ...a.get(k)!, value: undefined });
}
/**
 * What the languages of `was` that these settings do not have are called in them, settings from another time (`former` of withLanguages): only one that got its name since, and of which
 * nothing is written in both.
 */
function namesIn(site: Site, was: SiteData, then: Settings): Former {
  const all = [...new Set([...was.settings.locales, ...languagesIn(was).values()])], { language } = inToday({ ...was.settings, locales: all }, formerOf(site));
  return Object.fromEntries(all.flatMap((L) => {
    const name = then.locales.includes(L) ? undefined : then.locales.find((N) => !all.includes(N) && language(N) === L);
    return name !== undefined && writtenIn(was, L).length && !twins(was, L, name).length ? [[L, name] as const] : [];
  }));
}
/**
 * Gives the site other settings. When its languages change with them, so does what that asks of the rest (withLanguages), as one change; `look` sees it before, and may refuse.
 * `back`: they are from another time, and what is written goes back to the names that its languages had in them.
 */
export function changeSettings(site: Site, by: Actor, next: Settings, { former, back, look }: { former?: Former; back?: boolean; look?: (change: NewLanguages, was: SiteData) => void } = {}): void {
  if (languagesOf(site.settings()) === languagesOf(next) && !Object.keys(former ?? {}).length) return site.setSettings(by.name, next);
  const was = draftSince(site), change = withLanguages(was, next, former ?? (back ? namesIn(site, was, next) : {}));
  look?.(change, was);
  site.asOne(() => {
    settle(site, by, between(was, change.is));
    site.setSettings(by.name, change.is.settings);
    noteFormer(site, change.moved);
  });
}
/** The draft with the languages of `then`, settings from another time: all that is there goes along. */
export function withLanguagesOf(site: Site, then: Settings): { was: SiteData; is: SiteData } {
  const was = draftSince(site);
  return { was, is: withLanguages(was, then, namesIn(site, was, then)).is };
}
/** These targets, and with settings that have other languages what that asks of the rest, like what somebody wrote since. */
function withRest(site: Site, targets: Target[]): Target[] {
  const then = targets.find((t) => t.entity === 'settings')?.value as Settings | undefined;
  if (!then || languagesOf(site.settings()) === languagesOf(then)) return targets;
  const { was, is } = withLanguagesOf(site, then), mine = new Set(targets.map((t) => `${t.entity}:${t.id}`));
  return [...targets, ...between(was, is).filter((t) => !mine.has(`${t.entity}:${t.id}`))];
}
/** Fails as doing it would, and leaves nothing written. Not inside a transaction: that one would keep it. */
function rehearse(site: Site, fn: () => void): void {
  let done = false;
  try { site.db.transaction(() => { fn(); done = true; throw new Error('taken back'); }); } catch (e) { if (!done) throw e; }
}
/** Fails when `by` cannot take these revisions back and give the settings these patches, as doing it would. */
export function checkUndo(site: Site, by: Actor, ids: number[], patches: Record<string, unknown>[]): void {
  if (ids.length || patches.length) rehearse(site, () => site.asOne(() => {
    revertRevisions(site, by, ids, true, true);
    for (const patch of patches) {
      const now = site.settings(), next = patchedSettings(now, patch), need = scopeFor('settings', now, next);
      if (!hasScope(by.scopes, need)) fail('forbidden', `Changing these settings needs scope "${need}".`, `Use a token with scope "${need}".`, 'ifUnchanged.patches');
      changeSettings(site, by, next, { back: true });
    }
  }));
}
/**
 * What else changes when `by` takes these revisions back, gives the settings these patches and deletes the records `goes`: whatever still uses
 * something that goes away then, and the other pages of a section that is hidden with it, or that comes back though somebody deleted it since. Not
 * the page on which a section was made, nor one on which nobody but `by` put it, when that goes back too; nor what is taken back itself.
 */
export function usesLost(site: Site, by: Actor, ids: number[], patches: Record<string, unknown>[] = [], goes: string[] = []): UsedBy[] {
  const rows = rowsOf(site, ids), deleted = goes.map((key): Target => { const [entity = '', ...id] = key.split(':'); return { entity, id: id.join(':'), value: undefined }; });
  const targets = [...withSections(site, targetsOf(site, rows, true, true).targets, rows), ...deleted];
  if (!targets.length && !patches.length) return [];
  const was = draftSince(site), is = patches.reduce((d, patch) => { const next = patchedSettings(d.settings, patch); return withLanguages(d, next, namesIn(site, d, next)).is; }, withTargets(was, withRest(site, targets)));
  /** Whether a page goes back to before one of these revisions: a change of it is taken back from its first revision on. */
  const goesBack = (puts: RevisionRow[]) => puts.some((p) => rows.some((r) => r.entity === p.entity && r.entity_id === p.entity_id && r.id <= p.id));
  /** Whether one of these revisions deleted the section, or took it off the page that has it again. */
  const askedFor = (x: UsedBy) => {
    const id = targets.find((t) => keyOf(t) === keyOf(x.gone))?.copyOf ?? x.gone.id;
    return rows.some((r) => (r.entity === 'section' ? r.entity_id === id && r.after === null : r.entity === x.entity && r.entity_id === x.id && lists(r, r.before, id) && !lists(r, r.after, id)));
  };
  const known = (x: UsedBy) => {
    if (x.gone.entity !== 'section' || goes.includes(keyOf(x.gone))) return false;
    if (x.as === 'back') return askedFor(x);
    const { id } = x.gone, puts = putsOn(site, x, id), on = listingIt(was, id);
    // The only page that has it, and had it when it was shown.
    if (x.as === 'hidden') return on.length === 1 && rows.some((r) => r.entity === 'section' && r.entity_id === id && puts.every((p) => p.id < r.id));
    const home = firstWith(site, id, on);
    return (!!home?.made && keyOf(home.on) === keyOf(x)) || (goesBack(puts) && puts.every((r) => r.step_actor === by.id));
  };
  return otherwise(was, is).filter((x) => !known(x)).map((x) => (x.gone.entity === 'section' ? { ...x, gone: { ...x.gone, title: titleIn(was.sections.get(x.gone.id) ?? is.sections.get(x.gone.id)!) } } : x));
}

/**
 * Settle and tell what was written. An entry that others name in a ref field stays, like with entries.delete. The rules between records
 * hold as for every other change (Site.asOne): a page that was deleted does not come back at the address of an article that somebody wrote
 * since, and the other way round.
 */
function apply(site: Site, by: Actor, targets: Target[]): Reverted[] {
  const last = lastRevision(site.db);
  const gone = targets.flatMap((t) => (t.entity === 'entry' && t.value === undefined ? site.entry(t.id) ?? [] : []));
  site.asOne(() => settle(site, by, withRest(site, targets)));
  for (const e of gone) checkUnused(e, site.entries(), site.types());
  return site.db.all<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE id>? ORDER BY id`, last).map((r) => {
    const v = decode(r.entity, r.after ?? r.before) as { title?: string; name?: string };
    const title = r.entity === 'page' || r.entity === 'entry' ? v.title : r.entity === 'type' || r.entity === 'font' ? v.name : undefined;
    const copyOf = targets.find((t) => t.entity === r.entity && t.id === r.entity_id)?.copyOf;
    return { revision: r.id, entity: r.entity, entityId: r.entity_id, ...(copyOf ? { copyOf } : {}), change: changeOf(r), ...(title ? { title } : {}) };
  });
}

const rowsOf = (site: Site, ids: number[]) => [...new Set(ids)].sort((a, b) => a - b).map((id) => revision(site, id));

/** Put the records of some revisions back to what they were before them, all or none, with the sections of pages (withSections). Empty: they are like that already. */
export function revertRevisions(site: Site, actor: Actor, ids: number[], force: boolean, keepSections: boolean): Reverted[] {
  return site.db.transaction(() => {
    const rows = rowsOf(site, ids);
    return apply(site, actor, withSections(site, allowed(site, actor, rows, force, keepSections), rows));
  });
}

const stepOf = (r: RevisionRow) => r.step ?? `#${r.id}`;

/** The revisions of the command that wrote `r`, oldest first; a revision from before steps were kept stands alone. */
export const sameStep = (site: Site, r: RevisionRow): RevisionRow[] => (r.step ? site.db.all<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE step=? ORDER BY id`, r.step) : [r]);

/** Beside the step that brought an older version of the whole draft back, the number of that version. */
const RESTORED = 'restored:';
export const noteRestore = (site: Site, snapshot: number): void => { if (site.step) site.setMeta(RESTORED + site.step.id, String(snapshot)); };
/**
 * Whether the last change of a record came with an undo, or with an older version of the whole draft: then nobody has decided about this one. `key`: the last change of
 * this setting. An older release left no note of a restore; but a command that deletes takes one entry, so where a step took more of them it was one.
 */
export function wentBack(site: Site, entity: string, id: string, key?: string): boolean {
  const last = site.db.get<Pick<RevisionRow, 'undoes' | 'step'>>(`SELECT undoes, step FROM revisions WHERE entity=? AND entity_id=?${key === undefined ? '' : ' AND json_extract(before, ?) IS NOT json_extract(after, ?)'} ORDER BY id DESC LIMIT 1`, entity, id, ...(key === undefined ? [] : [`$.${key}`, `$.${key}`]));
  return !!last && (!!last.undoes || (last.step !== null && (site.meta(RESTORED + last.step) !== undefined || site.db.all("SELECT 1 FROM revisions WHERE step=? AND entity='entry' AND after IS NULL LIMIT 2", last.step).length > 1)));
}

/** `uses`: what else changed with it, like a page that lost something that somebody else had put there since (usesLost). */
export interface UndoneStep { at: string; records: Reverted[]; uses?: UsedBy[] }

/**
 * Take the caller's last commands back, newest first, all or none. Undo itself is no command to undo here: a second call goes
 * one command further back. Commands whose changes somebody took back already do not count.
 */
export function undo(site: Site, actor: Actor, steps: number): UndoneStep[] {
  return site.db.transaction(() => {
    const undone: UndoneStep[] = [];
    let below = Number.MAX_SAFE_INTEGER;
    while (undone.length < steps) {
      const r = site.db.get<RevisionRow>(
        `SELECT * FROM ${REVISIONS} r WHERE r.id<? AND r.undoes IS NULL AND (r.step_actor=? OR (r.step IS NULL AND r.actor=?))
         AND NOT EXISTS (SELECT 1 FROM ${REVISIONS} u WHERE u.undoes=COALESCE(r.step, '#' || r.id)) ORDER BY r.id DESC LIMIT 1`, below, actor.id, actor.name);
      if (!r) break;
      const rows = sameStep(site, r);
      below = rows[0]!.id;
      const targets = withSections(site, allowed(site, actor, rows, false), rows);
      if (!targets.length) continue;
      const uses = usesLost(site, actor, rows.map((x) => x.id));
      undone.push({ at: r.at, records: site.marked({ ...site.step!, undoes: stepOf(r) }, () => apply(site, actor, targets)), ...(uses.length ? { uses } : {}) });
    }
    if (!undone.length) fail('nothing_to_undo', 'There is no change of yours to undo.', 'revisions.list shows the changes of everybody; revisions.revert {id} takes one of them back.');
    return undone;
  });
}
