// What each published version brought and what each save changed, in the words of lib/log: made from the list of versions, the times of going back
// to an older one, and the revisions with their bodies. Pure functions for the screen History.
import type { ItemType } from '../screens/shared';
import { changesOf, type Change, type Detail, type Revision, type Shown, type Pending, type PendingRecord } from './log';
import type { Who } from './who';

export interface Version { id: number; createdAt: string; actor: string; who?: Who; message: string; records: number; published: boolean }
/** Somebody made an older version live again. */
export interface Back { at: string; id: number; who?: Who }
/** From when to when visitors saw a version; without `to` they still do. `back`: it came back after another one. */
export interface Span { id: number; from: string; to?: string; who?: Who; back?: boolean }

/** Everything that was live, the oldest first. */
export function timeline(versions: Version[], backs: Back[]): Span[] {
  const all = [...versions.map((v): Span => ({ id: v.id, from: v.createdAt, who: v.who })), ...backs.map((b): Span => ({ id: b.id, from: b.at, who: b.who, back: true }))].sort((a, b) => a.from.localeCompare(b.from));
  return all.map((s, i) => ({ ...s, to: all[i + 1]?.from }));
}
/** The version that visitors saw until `v` came; undefined for the first one. */
export function baseOf(v: Version, line: Span[], versions: Version[]): Version | undefined {
  const at = line.findIndex((s) => s.id === v.id && !s.back);
  return versions.find((x) => x.id === line[at - 1]?.id);
}

/** A change with the first and the last of the revisions that it is made of. */
export interface Piece extends Change { first: Revision; last: Revision }

type Rec = Record<string, any>;
const isObject = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const json = (s: string | null | undefined): Rec => { try { const v = JSON.parse(s ?? ''); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const leaves = (v: unknown, path = ''): [string, unknown][] => (isObject(v) ? Object.entries(v).flatMap(([k, x]) => leaves(x, path ? `${path}.${k}` : k)) : [[path, v]]);
/** The values that differ, by their path; a list counts as one value. */
function differences(a: Rec, b: Rec): [string, unknown, unknown][] {
  const [x, y] = [new Map(leaves(a)), new Map(leaves(b))];
  return [...new Set([...x.keys(), ...y.keys()])].filter((p) => p && !same(x.get(p), y.get(p))).map((p) => [p, x.get(p), y.get(p)]);
}

/** Values of pages, records and settings that have a name on their screen. A name stands for everything below it: "tagline" for "tagline.es". */
const NAMES: Record<string, string> = {
  title: 'log.title', slug: 'log.address', navTitle: 'pages.navTitle', status: 'log.shown', 'seo.title': 'seo.inTitle', 'seo.description': 'seo.inText', 'seo.image': 'seo.image', 'seo.noindex': 'seo.hidden',
  'seo.titleTemplate': 'seo.titleTemplate', tagline: 'settings.tagline', description: 'seo.inText', currency: 'settings.currency', timezone: 'settings.timezone', locales: 'settings.locales', defaultLocale: 'settings.defaultLocale',
  icon: 'settings.icon', 'logo.alt': 'pic.alt', 'footer.note': 'settings.closingLine', notFound: 'settings.notFound', pageTransitions: 'settings.pageTransitions', 'business.sameAs': 'settings.profiles', primaryDomain: 'settings.domain',
};
/** Parts of the settings that lib/log tells apart by itself. */
const TOLD: Record<string, RegExp> = { name: /^name$/, logo: /^logo/, line: /^announcement/, button: /^header\.cta/, hours: /^business\.hours/, phone: /^business\.phone/, email: /^business\.email/, address: /^business\.address/ };
const nameOf = (path: string) => { for (let p = path; p; p = p.slice(0, Math.max(0, p.lastIndexOf('.')))) if (NAMES[p]) return NAMES[p]; return undefined; };
const shown = (path: string, v: unknown): Shown => (typeof v === 'boolean' || path === 'status' ? 'yes' : typeof v === 'number' ? 'number' : /(^|\.)(image|icon)$/.test(path) ? 'picture' : 'text');
const plain = (path: string, v: unknown) => (path === 'status' ? v === 'published' : Array.isArray(v) ? v.join(' · ') : v);
const named = (list: [string, unknown, unknown][]): Detail[] => list.flatMap(([p, a, b]): Detail[] => { const key = nameOf(p); return key ? [{ key, as: shown(p, b ?? a), before: plain(p, a), after: plain(p, b) }] : []; });

/** The merge patch that brings the old values of `list` back; null takes a value away. */
function patchOf(list: [string, unknown, unknown][]): Rec {
  const out: Rec = {};
  for (const [path, before] of list) {
    const keys = path.split('.'), last = keys.pop()!;
    let at = out;
    for (const k of keys) at = at[k] ??= {};
    at[last] = before ?? null;
  }
  return out;
}

type Item = { label?: unknown; href?: string; children?: Item[] };
const word = (v: unknown): string => (isObject(v) ? String(Object.values(v)[0] ?? '') : String(v ?? ''));
const inLine = (list: Item[], more = false): string => list.flatMap((x) => [word(x.label) + (more && x.href ? ` (${x.href})` : ''), ...(x.children?.length ? [inLine(x.children, more)] : [])]).join(' · ');
const listed = (a: Item[], b: Item[]): Detail[] => { const more = inLine(a) === inLine(b); return same(a, b) ? [] : [{ as: 'text', before: inLine(a, more), after: inLine(b, more) }]; };

/** What lib/log leaves open: the parts of a page, a menu, a redirect, a form, the words for a picture. `there`: it stood before and stands after. */
function moreOf(kind: string, a: Rec, b: Rec, there: boolean): Detail[] {
  if (kind === 'redirect') return [{ as: 'text', before: a.to, after: b.to }];
  if (!there) return [];
  if (kind === 'media') return same(a.alt, b.alt) ? [] : [{ key: 'pic.alt', as: 'text', before: word(a.alt), after: word(b.alt) }];
  if (kind === 'page') return named(differences(a, b));
  if (kind === 'menu') return listed(Object.values(a), Object.values(b));
  if (kind === 'form') return listed(a.fields ?? [], b.fields ?? []);
  return [];
}

/** Which page a section stands on, as far as the pages of today and the kept revisions tell. */
export type Places = Map<string, { id: string; title: string }>;
export function placesOf(revisions: Revision[], pages: { id: string; title: string; sections: string[] }[]): Places {
  const out: Places = new Map();
  const note = (p: { id?: string; title?: string; sections?: unknown }) => { if (Array.isArray(p.sections)) for (const s of p.sections) out.set(String(s), { id: String(p.id), title: String(p.title) }); };
  for (const r of revisions) if (r.entity === 'page' || r.entity === 'entry') note(json(r.after ?? r.before));
  pages.forEach(note);
  return out;
}

/**
 * The revisions as things that changed, each once, with the value before the first and after the last. What ended as it began is left out.
 * `onSite`: only what visitors could see, so a page that was a draft before and after is no change. `revisions`: newest first.
 */
export function piecesOf(revisions: Revision[], types: ItemType[], places: Places, onSite = true): Piece[] {
  const groups = new Map<string, Revision[]>();
  for (const r of [...revisions].reverse()) { const k = `${r.entity}:${r.entityId}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
  const seen = (r: Revision, s: string | null | undefined) => (s == null || (onSite && (r.entity === 'page' || r.entity === 'entry') && json(s).status === 'draft') ? null : s);
  const pending: Pending = { live: null, review: '', added: [], changed: [], removed: [] };
  const came = new Set<string>(); // pages that came or went: their texts came and went with them
  for (const list of groups.values()) {
    const [first, last] = [list[0]!, list.at(-1)!];
    const [a, b] = [seen(first, first.before), seen(last, last.after)];
    if (a === b) continue;
    const body = json(b ?? a);
    const act = a === null ? 'added' : b === null ? 'removed' : 'changed';
    if (act !== 'changed' && first.entity === 'page') came.add(first.entityId);
    const title = first.entity === 'section' ? places.get(first.entityId)?.title : first.entity === 'redirect' ? first.entityId : typeof body.title === 'string' ? body.title : typeof body.name === 'string' && first.entity !== 'settings' ? body.name : undefined;
    pending[act].push({ kind: first.entity, id: first.entityId, title, type: first.entity === 'entry' ? body.type : undefined } satisfies PendingRecord);
  }
  const alone = (r: PendingRecord) => r.kind !== 'section' || !came.has(places.get(r.id)?.id ?? '');
  for (const act of ['added', 'changed', 'removed'] as const) pending[act] = pending[act].filter(alone);
  const out: Piece[] = [];
  for (const c of changesOf(pending, revisions, undefined, types)) {
    const list = groups.get(c.key.startsWith('settings') ? 'settings:site' : c.key)!;
    const [first, last] = [list[0]!, list.at(-1)!];
    if (c.key === 'settings') continue;
    const [a, b] = [json(first.before), json(last.after)];
    const more = c.key.startsWith('settings:') ? [] : first.entity === 'entry' ? (c.act === 'changed' ? named(differences({ seo: a.seo ?? {} }, { seo: b.seo ?? {} })) : []) : moreOf(first.entity, a, b, c.act === 'changed');
    out.push({ ...c, locale: first.entity === 'menu' ? first.entityId.split(':')[1] : json(last.after ?? last.before).locale, details: first.entity === 'page' ? more : [...c.details, ...more], first, last });
  }
  // What the settings hold besides the parts that lib/log knows is one thing more.
  const settings = groups.get('settings:site');
  if (settings) {
    const [first, last] = [settings[0]!, settings.at(-1)!];
    const told = out.flatMap((x) => (x.key.startsWith('settings:') ? [TOLD[x.area!]!] : []));
    const rest = differences(json(first.before), json(last.after)).filter(([p]) => !told.some((x) => x.test(p)));
    if (rest.length) out.push({ key: 'settings', kind: 'site', act: 'changed', area: rest.every(([p]) => p === 'css') ? 'theme' : 'settings', who: last.who ?? { name: last.actor }, at: last.at, needs: 'design', patch: patchOf(rest), details: named(rest), first, last });
  }
  return out;
}

/** The value of `now` at each place that `patch` changes, to tell whether somebody changed it again. */
export const atPatch = (patch: Rec, now: Rec): unknown[] => Object.entries(patch).flatMap(([k, v]) => (isObject(v) ? atPatch(v, isObject(now?.[k]) ? now[k] : {}) : [now?.[k] ?? null]));

/** Revisions of one command are one step: whoever takes one back sees what belongs together. */
export function stepsOf(revisions: Revision[]): Revision[][] {
  const out = new Map<string, Revision[]>();
  for (const r of revisions) { const k = r.step ?? `#${r.id}`; out.set(k, [...(out.get(k) ?? []), r]); }
  return [...out.values()];
}
