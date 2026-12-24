// What people and assistants changed, in plain words: one Change for each thing that is not live yet, with who, when, and the old and new value,
// made from publish.pending and the revisions with their bodies. Pure functions; the words come from the i18n tables (keys log.*).
import { changedLines, type Line } from './changes';
import { postalAddress } from '../../../src/core/address';
import { rowOf } from './langs';
import type { ItemType, TypeField } from '../screens/shared';
import type { MadeBy, Who } from './who';

/** `sinceReview`: somebody saved it after the list that was shown before. */
export interface PendingRecord { kind: string; id: string; title?: string; locale?: string; type?: string; sinceReview?: boolean }
/** `review` stands for exactly this list: a publish that sends it is refused when something was saved since (error draft_changed with the fresh list). */
export interface Pending { live: number | null; added: PendingRecord[]; changed: PendingRecord[]; removed: PendingRecord[]; review: string }

export interface Revision { id: number; at: string; actor: string; by?: MadeBy; who?: Who; entity: string; entityId: string; change: 'create' | 'update' | 'delete'; step?: string; needs: 'content' | 'design' | 'publish' | 'admin'; before?: string | null; after?: string | null }
export type Kind = 'page' | 'article' | 'item' | 'media' | 'site' | 'design';
/** How a value is written: as money, as a number, as opening hours of days, as a picture, or as text. */
export type Shown = 'money' | 'number' | 'text' | 'hours' | 'picture' | 'colour' | 'yes';
/** `key`: its name in the i18n tables. `label`: the same when it starts with "log.", else the name that the site gave the field. `field`: of an entry. */
export interface Detail { key?: string; label?: string; field?: string; as: Shown; before?: unknown; after?: unknown }
export interface Change {
  key: string; kind: Kind; act: 'added' | 'changed' | 'removed';
  /** Whoever saved it last; undefined: from before the revisions that are kept. */
  who?: Who; at?: string;
  /** What it is called: the title of a page or record; undefined for the parts of the settings, which `area` names. */
  title?: string; area?: string; type?: ItemType; locale?: string;
  details: Detail[];
  /** It is as it was before an earlier change: somebody took that one back. */
  undid?: boolean;
  /** The first revision after the last publish. Taking it back puts the record as it is on the live site. */
  undo?: number; needs?: Revision['needs'];
  /** For a part of the settings: the merge patch for site.update that brings the live value back. */
  patch?: Record<string, unknown>;
}

const json = (s: string | null | undefined): Record<string, any> => { try { const v = JSON.parse(s ?? ''); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const whoOf = (r: Revision): Who => r.who ?? { name: r.actor };
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The merge patch that makes `is` like `was` again; null takes a value away. Values that are the same stay out of it. */
function back(was: unknown, is: unknown): unknown {
  const parts = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!parts(was) || !parts(is)) return was ?? null;
  return Object.fromEntries([...new Set([...Object.keys(was), ...Object.keys(is)])].filter((k) => !same(was[k], is[k])).map((k) => [k, back(was[k], is[k])]));
}
/** The parts of the settings that a person knows by name: how the value reads, and the settings that hold it. */
const AREAS: [string, (s: Record<string, any>) => unknown, Shown, ...string[]][] = [
  ['hours', (s) => s.business?.hours, 'hours', 'business.hours'],
  ['line', (s) => s.announcement?.text, 'text', 'announcement'],
  ['phone', (s) => s.business?.phoneDisplay ?? s.business?.phone, 'text', 'business.phone', 'business.phoneDisplay'],
  ['email', (s) => s.business?.email, 'text', 'business.email'],
  ['address', (s) => s.business?.address && rowOf([postalAddress(s.business.address, s.defaultLocale), s.business.address.country].filter(Boolean), 'en'), 'text', 'business.address'],
  ['name', (s) => s.name, 'text', 'name'],
  ['logo', (s) => s.logo?.element ?? s.logo?.src ?? s.logo?.text, 'picture', 'logo'],
  ['button', (s) => s.header?.cta?.label, 'text', 'header.cta'],
];
const at = (s: Record<string, any>, path: string) => path.split('.').reduce<any>((v, k) => v?.[k], s);
const backAt = (was: Record<string, any>, is: Record<string, any>, paths: string[]) => {
  const patch: Record<string, any> = {};
  for (const path of paths) if (!same(at(was, path), at(is, path))) {
    const keys = path.split('.'), last = keys.pop()!;
    keys.reduce((v, k) => (v[k] ??= {}), patch)[last] = back(at(was, path), at(is, path));
  }
  return patch;
};

const shownAs = (f: TypeField): Shown => (f.type === 'money' ? 'money' : f.type === 'number' ? 'number' : f.type === 'image' ? 'picture' : f.type === 'bool' ? 'yes' : 'text');

function entryDetails(before: Record<string, any>, after: Record<string, any>, type: ItemType | undefined): Detail[] {
  const out: Detail[] = [];
  if (!same(before.title, after.title)) out.push({ label: 'log.title', as: 'text', before: before.title, after: after.title });
  if (!same(before.status, after.status)) out.push({ label: 'log.shown', as: 'yes', before: before.status === 'published', after: after.status === 'published' });
  if (!same(before.slug, after.slug)) out.push({ label: 'log.address', as: 'text', before: before.slug, after: after.slug });
  for (const f of type?.fields ?? []) {
    const [a, b] = [before.fields?.[f.name], after.fields?.[f.name]];
    if (!same(a, b)) out.push(...(f.type === 'richtext' ? textDetails(String(a ?? ''), String(b ?? ''), { label: f.label }) : [{ label: f.label, field: f.name, as: shownAs(f), before: a, after: b }]));
  }
  if (!same(before.date, after.date)) out.push({ label: 'log.date', as: 'text', before: before.date, after: after.date });
  if (!same(before.order, after.order) && !out.length) out.push({ label: 'log.order', as: 'number', before: before.order, after: after.order });
  return out;
}

/** The texts that differ, each beside the one it replaces, and the pictures as pictures; addresses and descriptions only when nothing else changed. */
function textDetails(before: string, after: string, name: Pick<Detail, 'key' | 'label'>): Detail[] {
  const lines = changedLines(before, after);
  const pairs = (want: (l: Line) => boolean, as: 'text' | 'picture', max: number): Detail[] => {
    const [a, b] = [lines.before, lines.after].map((l) => (l ?? []).filter(want).map((x) => x.text)) as [string[], string[]];
    const list = as === 'picture' || a.length === b.length ? Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]) : [[a.join(' · '), b.join(' · ')]];
    return list.filter(([x, y]) => x !== y).slice(0, max).map(([x, y]) => ({ as, before: x || undefined, after: y || undefined }));
  };
  const beside = (l: Line) => l.kind === 'href' || l.kind === 'alt';
  const out = [...pairs((l) => !beside(l) && l.kind !== 'picture', 'text', 4), ...pairs((l) => l.kind === 'picture', 'picture', 3)];
  return (out.length ? out : pairs(beside, 'text', 4)).map((d, i) => ({ ...(i ? {} : name), ...d }));
}

/** An id like "playfair-display" as the name of the font. */
const fontName = (id: unknown) => (typeof id === 'string' ? id.split('-').map((w) => w.slice(0, 1).toUpperCase() + w.slice(1)).join(' ') : undefined);
/** The colours, the names of the fonts, and of the rest only what it is about. */
function lookDetails(a: Record<string, any>, b: Record<string, any>): Detail[] {
  const differ = (part: string) => [...new Set([...Object.keys(a[part] ?? {}), ...Object.keys(b[part] ?? {})])].filter((k) => !same(a[part]?.[k], b[part]?.[k]));
  return [
    ...differ('colors').map((label): Detail => ({ label, as: 'colour', before: a.colors?.[label], after: b.colors?.[label] })),
    ...['heading', 'body'].filter((f) => !same(a.fonts?.[f]?.family, b.fonts?.[f]?.family)).map((f): Detail => ({ key: `hist.font.${f}`, as: 'text', before: fontName(a.fonts?.[f]?.family), after: fontName(b.fonts?.[f]?.family) })),
    ...['button', 'card', 'input'].filter((x) => differ('shape').includes(x)).map((x): Detail => ({ key: `design.shape.${x}`, as: 'text' })),
    ...(differ('space').length ? [{ key: 'design.air', as: 'text' } as const] : []),
  ];
}

/** The record without the times of saving, to compare its content. */
const content = (body: string | null | undefined) => (body?.startsWith('{') ? JSON.stringify({ ...json(body), updatedAt: undefined, createdAt: undefined }) : body);
/** What revisions made of their records, in the form of publish.pending; a record that ended as it began is left out. `revisions`: newest first. */
export function madeBy(revisions: Revision[]): Pending {
  const out: Pending = { live: null, review: '', added: [], changed: [], removed: [] };
  const records = new Map<string, Revision[]>();
  for (const r of revisions) { const k = `${r.entity}:${r.entityId}`; records.set(k, [...(records.get(k) ?? []), r]); }
  for (const list of records.values()) {
    const [last, before] = [list[0]!, list.at(-1)!.before ?? null];
    if (content(before) === content(last.after ?? null)) continue;
    const v = json(last.after ?? before);
    out[before === null ? 'added' : last.after == null ? 'removed' : 'changed'].push({ kind: last.entity, id: last.entityId, title: v.title, type: last.entity === 'entry' ? v.type : undefined });
  }
  return out;
}
/**
 * Whether the last of these steps took an earlier one back: it ends where that one began. Not when that one was an undo itself, because then
 * somebody put the change back. Oldest first.
 */
function tookBack(steps: { before?: string | null; after?: string | null }[]): boolean {
  const undid: boolean[] = [];
  for (const { after } of steps) undid.push(!!after && undid.some((u, i) => !u && steps[i]!.before === after && steps[i]!.after !== after));
  return !!undid.at(-1);
}

const DESIGN = new Set(['tokens', 'component', 'type', 'font', 'script', 'theme']);
const kindOf = (r: PendingRecord, type?: ItemType): Kind => (r.kind === 'page' || r.kind === 'section' ? 'page' : r.kind === 'entry' ? (type?.kind === 'article' ? 'article' : 'item') : r.kind === 'media' ? 'media' : DESIGN.has(r.kind) ? 'design' : 'site');

/**
 * `revisions`: newest first, with their bodies. `liveAt`: when the live version was published. `known`: more revisions, where `revisions` are only
 * some of them, to tell what took an earlier change back.
 */
export function changesOf(pending: Pending, revisions: Revision[], liveAt: string | undefined, types: ItemType[] = [], known = revisions): Change[] {
  const since = revisions.filter((r) => !liveAt || r.at > liveAt).reverse();
  // A new page and the sections that were made for it are one thing.
  const own = new Map(pending.added.filter((r) => r.kind === 'page').map((r) => [r.id, (json(since.filter((x) => x.entity === 'page' && x.entityId === r.id).at(-1)?.after).sections ?? []) as string[]]));
  const part = new Set([...own.values()].flat());
  const out: Change[] = [];
  for (const act of ['added', 'changed', 'removed'] as const) for (const r of pending[act]) {
    if (act === 'added' && r.kind === 'section' && part.has(r.id)) continue;
    const id = r.kind === 'menu' && r.locale ? `${r.id}:${r.locale}` : r.id;
    const revs = since.filter((x) => x.entity === r.kind && x.entityId === id);
    const first = revs[0], last = (act === 'added' && r.kind === 'page' ? since.filter((x) => x.entityId === id || own.get(id)!.includes(x.entityId)) : revs).at(-1);
    const type = r.type ? types.find((x) => x.id === r.type) : undefined;
    // What the record went through before these changes, also before the last publish: they may only bring back what was there then.
    const older = first && act === 'changed' ? known.filter((x) => x.id < first.id && x.entity === r.kind && x.entityId === id).reverse() : [];
    const steps = first ? [...older, { before: first.before, after: last!.after }] : [];
    const base = { act, type, kind: kindOf(r, type), locale: r.locale, who: last && whoOf(last), at: last?.at, undo: first?.id, needs: first?.needs };
    if (r.kind !== 'settings') {
      const file = r.kind === 'media' && act !== 'removed' ? json(last?.after) : {};
      const details = file.path && /^image/.test(file.mime) ? [{ as: 'picture' as const, after: `/media/${file.path}` }]
        : !first || act !== 'changed' ? [] : r.kind === 'entry' ? entryDetails(json(first.before), json(last!.after), type)
        : r.kind === 'section' ? textDetails(first.before ?? '', last!.after ?? '', { key: 'area.section' })
        : r.kind === 'tokens' ? lookDetails(json(first.before), json(last!.after))
        : r.kind === 'page' ? ([['log.title', 'title'], ['log.address', 'slug']] as const).flatMap(([label, k]): Detail[] => { const [a, b] = [json(first.before)[k], json(last!.after)[k]]; return same(a, b) ? [] : [{ label, as: 'text', before: a, after: b }]; }) : [];
      out.push({ ...base, key: `${r.kind}:${id}`, title: r.title ?? (r.kind === 'media' ? r.id.split('/').at(-1) : undefined), area: r.kind === 'entry' || r.kind === 'media' ? undefined : r.kind, details, undid: tookBack(steps.map((x) => ({ before: content(x.before), after: content(x.after) }))) });
      continue;
    }
    // The settings are one record for the server, and several things for a person: each part has whoever changed it last.
    const [was, is] = [json(first?.before), json(last?.after)];
    const parts = first ? AREAS.filter(([, read]) => !same(read(was), read(is))) : [];
    for (const [area, read, as, ...paths] of parts) {
      const by = revs.filter((x) => !same(read(json(x.before)), read(json(x.after)))).at(-1);
      const now = read(is);
      out.push({
        ...base, key: `settings:${area}`, area, who: by && whoOf(by), at: by?.at, undo: undefined, patch: backAt(was, is, paths), details: [{ as, before: read(was), after: now }],
        undid: tookBack(steps.map((x) => ({ before: JSON.stringify(read(json(x.before))), after: JSON.stringify(read(json(x.after))) })).filter((x) => x.before !== x.after)),
      });
    }
    if (!parts.length) out.push({ ...base, key: 'settings', area: 'settings', details: [] });
  }
  return out.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
}

/** One line of a story, like "Changed 5 prices in Manicures". `what`: a key of the i18n tables for the {title} in it. */
export interface Told { k: string; v: Record<string, string | number>; kind: Kind; what?: string }
/** The line in words. */
export const sayTold = (t: (k: string, v?: Record<string, any>) => string, x: Told): string => t(x.k, x.what ? { ...x.v, title: t(x.what) } : x.v);
export interface Story { who?: Who; at?: string; changes: Change[]; told: Told[] }

/** Changes as whole sentences, one for each kind of thing. What was taken back is called that, and stands last. */
export function tell(changes: Change[]): Told[] {
  const out: Told[] = [];
  const groups = new Map<string, Change[]>();
  const undid = changes.filter((c) => c.undid);
  for (const c of changes) {
    if (c.undid) continue;
    const g = c.type ? `type:${c.type.id}:${c.act}` : c.area === 'page' || c.area === 'section' ? `page:${c.act}` : c.area ? `area:${c.area}` : `${c.kind}:${c.act}`;
    groups.set(g, [...(groups.get(g) ?? []), c]);
  }
  for (const list of [...groups.values()].sort((a, b) => b.length - a.length)) {
    const [c] = list as [Change];
    const n = list.length;
    if (c.type) {
      const prices = c.act === 'changed' && list.every((x) => x.details.length && x.details.every((d) => d.as === 'money'));
      out.push(n === 1 && !prices ? { k: `log.one.${c.act}`, v: { title: c.title ?? '' }, kind: c.kind } : { k: prices ? 'log.prices' : `log.items.${c.act}`, v: { n, type: c.type.name }, kind: c.kind });
    } else if (c.kind === 'media') out.push({ k: `log.pictures.${c.act}`, v: { n }, kind: 'media' });
    else if (c.area === 'page' || c.area === 'section') out.push(n === 1 && c.title ? { k: `log.one.${c.act}`, v: { title: c.title }, kind: 'page' } : { k: 'log.pages', v: { n }, kind: 'page' });
    else if (c.kind === 'design') { if (!out.some((x) => x.k === 'log.area.design')) out.push({ k: 'log.area.design', v: {}, kind: 'design' }); }
    else out.push({ k: `log.area.${c.area ?? 'settings'}`, v: {}, kind: 'site' });
  }
  const [c] = undid;
  if (c) out.push(undid.length > 1 ? { k: 'log.undidMany', v: { n: undid.length }, kind: c.kind } : { k: 'log.undidOne', v: { title: c.title ?? '' }, kind: c.kind, ...(c.title ? {} : { what: `area.${c.area ?? 'settings'}` }) });
  return out;
}

/** Changes by the one who made them, the latest first. */
export function stories(changes: Change[]): Story[] {
  const by = new Map<string, Change[]>();
  for (const c of changes) { const k = c.who?.id ?? c.who?.name ?? ''; by.set(k, [...(by.get(k) ?? []), c]); }
  return [...by.values()].map((list) => ({ who: list[0]!.who, at: list[0]!.at, changes: list, told: tell(list) }));
}

/** The changes of one story in blocks: records of one list together, everything else for itself. */
export function blocks(changes: Change[]): { type?: ItemType; list: Change[] }[] {
  const out: { type?: ItemType; list: Change[] }[] = [];
  for (const c of changes) {
    const have = c.type && out.find((x) => x.type?.id === c.type!.id);
    if (have) have.list.push(c); else out.push({ type: c.type, list: [c] });
  }
  return out;
}
