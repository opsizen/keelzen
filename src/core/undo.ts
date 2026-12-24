// Taking changes back. Every draft write is a revision with the record before and after it; undoing one puts "before" back
// as a new revision, so an undo can be undone. The revisions of one command share a step (Site.step).
import { lastRevision, REVISIONS } from './db-schema.js';
import { fail } from './errors.js';
import { normalizeFormDef, type FormDef } from './forms.js';
import { hasScope, type Actor, type Scope } from './instance.js';
import { checkUnused } from './refs.js';
import type { SiteScript } from './scripts.js';
import { checkFonts, type SiteFont } from './site-fonts.js';
import { SettingsSchema, TokensSchema, type Entry, type ItemType, type MediaItem, type MenuItem, type Page, type Redirect, type Settings, type Tokens } from './schema.js';
import { beyondContent } from './settings-scope.js';
import type { ComponentRec, Site } from './site.js';
import { readStored } from './stored.js';
import { inLoop } from './urls.js';
import { stableJson } from './util.js';

export interface RevisionRow { id: number; at: string; actor: string; entity: string; entity_id: string; before: string | null; after: string | null; step: string | null; step_actor: string | null; step_app: string | null; undoes: string | null }
/** A record and what it should be; undefined: it should not be there. */
export interface Target { entity: string; id: string; value: unknown }
/** A record that was put back, with the revision that did it. */
export interface Reverted { revision: number; entity: string; entityId: string; change: 'create' | 'update' | 'delete'; title?: string }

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
  redirect: { get: (s, id) => s.redirects().find((r) => r.from === id), put: (s, by, _id, v: Redirect) => s.putRedirect(by.name, v), del: (s, by, id) => s.deleteRedirect(by.name, id) },
};

/** The record of a revision, which holds sections as plain text and everything else as JSON. */
export const decode = (entity: string, text: string | null): unknown => (text === null ? undefined : readStored(entity, entity === 'section' ? text : JSON.parse(text)));
/** The same as text, for whoever reads a revision. Settings have the defaults of today, so that one that came with an update is no change of anybody. */
export function bodyOf(entity: string, text: string | null): string | null {
  const stored = decode(entity, text);
  const value = entity === 'settings' ? SettingsSchema.safeParse(stored).data ?? stored : stored;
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
    case 'page': case 'entry': return stableJson({ ...v, updatedAt: undefined });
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

/**
 * Give records the state they should have. Call it in a transaction. Fails when that would take away what other records need:
 * the item type of an entry, the language of a draft, the font of a text, or a page hierarchy without loops.
 */
export function settle(site: Site, by: Actor, targets: Target[]): void {
  const { locales } = site.settings();
  const loops = new Set(looped(site));
  const dated = <T extends Page | Entry>(entity: string) => targets.filter((t) => t.entity === entity && t.value !== undefined)
    .map((t) => ({ ...(t.value as T), updatedAt: (t.value as T).updatedAt ?? site.iso() }));
  const names = new Map([...site.types()].map(([id, x]) => [id, x.name]));
  // Removed records first: they may hold the slug of one that comes back.
  for (const t of targets) if (t.value === undefined) KINDS[t.entity]!.del?.(site, by, t.id);
  site.putPages(by.name, dated<Page>('page'));
  site.putEntries(by.name, dated<Entry>('entry'));
  for (const t of targets) if (t.value !== undefined) KINDS[t.entity]!.put?.(site, by, t.id, t.value);
  for (const t of targets) if (t.entity === 'type' && t.value === undefined && site.entries(t.id).length)
    fail('type_in_use', `Item type "${t.id}" cannot go away: it still has entries.`, 'Delete its entries first (entries.delete).', undefined, { name: names.get(t.id) ?? t.id });
  if (targets.some((t) => t.entity === 'font' || t.entity === 'tokens')) checkFonts(site.tokens(), site.fonts());
  const left = site.settings().locales;
  const stray = [...site.pages(), ...site.entries()].find((x) => x.status === 'draft' && locales.includes(x.locale) && !left.includes(x.locale));
  if (stray) fail('locale_in_use', `Locale "${stray.locale}" cannot go away: the draft "${stray.id}" is written in it and would have no address.`, 'Delete the drafts in that locale first, or choose the locales yourself with site.update {locales}.', undefined, { title: stray.title, locale: stray.locale });
  const loop = looped(site).find((x) => !loops.has(x));
  if (loop) fail('invalid_parent', `Page "${loop}" would be above its own parent.`, `Give it another parent first, or none: pages.update {"id":"${loop}","parent":null}.`);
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

const isNow = (site: Site, entity: string, id: string, value: unknown) => same(entity, id, KINDS[entity]!.get(site, id), value);

/** The record is as it was before this revision. */
export const isUndone = (site: Site, r: RevisionRow): boolean => isNow(site, r.entity, r.entity_id, decode(r.entity, r.before));

/** Later revisions of the record, oldest first, that taking this one back would lose; none when they were taken back themselves. */
export const laterThan = (site: Site, r: RevisionRow): RevisionRow[] => (isNow(site, r.entity, r.entity_id, decode(r.entity, r.after)) ? []
  : site.db.all<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE entity=? AND entity_id=? AND id>? ORDER BY id`, r.entity, r.entity_id, r.id));

export function revision(site: Site, id: number): RevisionRow {
  return site.db.get<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE id=?`, id) ?? fail('revision_not_found', `There is no revision ${id}.`, 'List them with revisions.list.', 'id');
}

type Listing = Page | Entry;
const listing = (entity: string) => entity === 'page' || entity === 'entry';
/** `list` with `id` behind the section that it follows in `was`; at the start when none of those is there. */
function placed(list: string[], was: string[], id: string): string[] {
  const before = was.slice(0, was.indexOf(id)).findLast((x) => list.includes(x));
  return list.toSpliced(before === undefined ? 0 : list.indexOf(before) + 1, 0, id);
}
/** The revisions that took the section off its pages and entries the last time: those of one command. */
function takenOff(site: Site, id: string): RevisionRow[] {
  const name = JSON.stringify(id);
  const last = site.db.get<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE entity IN ('page', 'entry') AND instr(before, ?)>0 AND (after IS NULL OR instr(after, ?)=0) ORDER BY id DESC LIMIT 1`, name, name);
  const lists = (r: RevisionRow, text: string | null) => (decode(r.entity, text) as Listing | undefined)?.sections.includes(id);
  return last ? sameStep(site, last).filter((r) => listing(r.entity) && lists(r, r.before) && !lists(r, r.after)) : [];
}

/**
 * A page or an entry and its sections hold together: none is left with a section that is not there. A section that goes away leaves the lists it
 * is in, one that comes back takes its place in those it was in, and a record that comes back brings the sections that are gone. With `keep`
 * a record that is there leaves alone which sections were made and deleted since: only their order goes back, and what else was listed.
 */
function withSections(site: Site, targets: Target[], rows: RevisionRow[], keep: boolean): Target[] {
  const all = new Map(targets.map((t) => [`${t.entity}:${t.id}`, t]));
  const put = (entity: string, id: string, value: unknown) => all.set(`${entity}:${id}`, { entity, id, value });
  const read = <T>(entity: string, id: string) => { const t = all.get(`${entity}:${id}`); return (t ? t.value : KINDS[entity]!.get(site, id)) as T | undefined; };
  const since = (id: string, r: RevisionRow) => !!site.db.get(`SELECT id FROM ${REVISIONS} WHERE entity='section' AND entity_id=? AND before IS NULL AND (id>? OR step=?)`, id, r.id, r.step);
  for (const t of targets) if (listing(t.entity) && t.value !== undefined) {
    const value = t.value as Listing, now = (KINDS[t.entity]!.get(site, t.id) as Listing | undefined)?.sections;
    if (keep && now) {
      const r = rows.find((x) => x.entity === t.entity && x.entity_id === t.id)!;
      const back = value.sections.filter((id) => read('section', id) !== undefined);
      put(t.entity, t.id, { ...value, sections: now.filter((id) => !back.includes(id) && read('section', id) !== undefined && since(id, r)).reduce((list, id) => placed(list, now, id), back) });
      continue;
    }
    for (const id of value.sections) if (read('section', id) === undefined) {
      const gone = site.db.get<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE entity='section' AND entity_id=? AND after IS NULL ORDER BY id DESC LIMIT 1`, id);
      if (gone) put('section', id, decode('section', gone.before));
    }
    put(t.entity, t.id, { ...value, sections: value.sections.filter((id) => read('section', id) !== undefined) });
  }
  for (const t of targets) if (t.entity === 'section') {
    if (t.value === undefined) {
      for (const [entity, x] of [...site.pages().map((p) => ['page', p] as const), ...site.entries().map((e) => ['entry', e] as const)]) {
        const now = read<Listing>(entity, x.id);
        if (now?.sections.includes(t.id)) put(entity, x.id, { ...now, sections: now.sections.filter((id) => id !== t.id) });
      }
    } else if (site.section(t.id) === undefined) {
      for (const r of takenOff(site, t.id)) {
        const now = read<Listing>(r.entity, r.entity_id);
        if (now && !now.sections.includes(t.id)) put(r.entity, r.entity_id, { ...now, sections: placed(now.sections, (decode(r.entity, r.before) as Listing).sections, t.id) });
      }
    }
  }
  return different([...all.values()], (t) => KINDS[t.entity]!.get(site, t.id));
}

/**
 * What taking revisions back asks of the draft, one target per record. `rows`: oldest first. Fails when a record was changed
 * again by something else, unless `force`; `keep`: other sections on a page are no such change. Records that are back already are left out.
 */
function targetsOf(site: Site, actor: Actor, rows: RevisionRow[], force: boolean, keep = false): Target[] {
  const records = new Map<string, { first: RevisionRow; last: RevisionRow }>();
  for (const r of rows) records.set(`${r.entity}:${r.entity_id}`, { first: records.get(`${r.entity}:${r.entity_id}`)?.first ?? r, last: r });
  const read = (t: Target) => KINDS[t.entity]!.get(site, t.id);
  const targets = different([...records.values()].map(({ first }) => ({ entity: first.entity, id: first.entity_id, value: decode(first.entity, first.before) })), read);
  for (const t of targets) {
    const { first, last } = records.get(`${t.entity}:${t.id}`)!;
    const after = decode(t.entity, last.after);
    const now = read(t);
    for (const need of [scopeFor(t.entity, t.value, after), ...(t.entity === 'settings' ? [scopeFor(t.entity, t.value, now)] : [])])
      if (!hasScope(actor.scopes, need)) fail('forbidden', `Taking back revision ${first.id} (${t.entity} "${t.id}") needs scope "${need}", like the change itself.`, `Use a token with scope "${need}".`);
    const bare = (v: unknown) => (keep && listing(t.entity) && v ? { ...(v as Listing), sections: [] } : v);
    const newer = force || same(t.entity, t.id, bare(now), bare(after)) ? [] : laterThan(site, last);
    if (newer.length) {
      fail('changed_later', `${t.entity} "${t.id}" was changed again after revision ${last.id}: ${newer.slice(-10).map((r) => `revision ${r.id} (${changeOf(r)} by ${r.actor}, ${r.at})`).join(', ')}.`,
        `Read them with revisions.get. To put the record back anyway and lose these later changes: revisions.revert {"id":${first.id},"force":true}.`, undefined,
        { newer: newer.map((r) => ({ id: r.id, at: r.at, actor: r.actor, entity: r.entity, entityId: r.entity_id, change: changeOf(r) })) });
    }
  }
  return targets;
}

/**
 * Settle and tell what was written. An entry that others name in a ref field stays, like with entries.delete. The rules between records
 * hold as for every other change (Site.asOne): a page that was deleted does not come back at the address of an article that somebody wrote
 * since, and the other way round.
 */
function apply(site: Site, by: Actor, targets: Target[]): Reverted[] {
  const last = lastRevision(site.db);
  const gone = targets.flatMap((t) => (t.entity === 'entry' && t.value === undefined ? site.entry(t.id) ?? [] : []));
  site.asOne(() => settle(site, by, targets));
  for (const e of gone) checkUnused(e, site.entries(), site.types());
  return site.db.all<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE id>? ORDER BY id`, last).map((r) => {
    const v = decode(r.entity, r.after ?? r.before) as { title?: string; name?: string };
    const title = r.entity === 'page' || r.entity === 'entry' ? v.title : r.entity === 'type' || r.entity === 'font' ? v.name : undefined;
    return { revision: r.id, entity: r.entity, entityId: r.entity_id, change: changeOf(r), ...(title ? { title } : {}) };
  });
}

/** Put the records of some revisions back to what they were before them, all or none, with the sections of pages (withSections). Empty: they are like that already. */
export function revertRevisions(site: Site, actor: Actor, ids: number[], force: boolean, keepSections: boolean): Reverted[] {
  return site.db.transaction(() => {
    const rows = [...new Set(ids)].sort((a, b) => a - b).map((id) => revision(site, id));
    return apply(site, actor, withSections(site, targetsOf(site, actor, rows, force, keepSections), rows, keepSections));
  });
}

const stepOf = (r: RevisionRow) => r.step ?? `#${r.id}`;

/** The revisions of the command that wrote `r`, oldest first; a revision from before steps were kept stands alone. */
export const sameStep = (site: Site, r: RevisionRow): RevisionRow[] => (r.step ? site.db.all<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE step=? ORDER BY id`, r.step) : [r]);

export interface UndoneStep { at: string; records: Reverted[] }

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
      const targets = targetsOf(site, actor, rows, false);
      if (targets.length) undone.push({ at: r.at, records: site.marked({ ...site.step!, undoes: stepOf(r) }, () => apply(site, actor, targets)) });
    }
    if (!undone.length) fail('nothing_to_undo', 'There is no change of yours to undo.', 'revisions.list shows the changes of everybody; revisions.revert {id} takes one of them back.');
    return undone;
  });
}
