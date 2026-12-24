// What people and assistants changed, in plain words: one Change for each thing that is not live yet, with who, when, and the old and new value,
// made from publish.pending and the revisions with their bodies. Pure functions; the words come from the i18n tables (keys log.*).
import type { ItemType } from '../screens/shared';
import { areaKey, detailsOf, json, nameIn, partsOf, partText, same, sectionName, type Detail, type Rec } from './details';
import type { MadeBy, Who } from './who';

/** `sinceReview`: somebody saved it after the list that was shown before. `on`: what shows a section, like "page:home". */
export interface PendingRecord { kind: string; id: string; title?: string; locale?: string; type?: string; on?: string; sinceReview?: boolean }
/**
 * `review` stands for exactly this list: a publish that sends it is refused when something was saved since (error draft_changed with the fresh list).
 * '' for a list that was made from revisions.
 */
export interface Pending { live: number | null; added: PendingRecord[]; changed: PendingRecord[]; removed: PendingRecord[]; review: string }

export interface Revision { id: number; at: string; actor: string; by?: MadeBy; who?: Who; entity: string; entityId: string; change: 'create' | 'update' | 'delete'; step?: string; needs: 'content' | 'design' | 'publish' | 'admin'; before?: string | null; after?: string | null }
export type Kind = 'page' | 'article' | 'item' | 'media' | 'site' | 'design';
export interface Change {
  key: string; kind: Kind; act: 'added' | 'changed' | 'removed';
  /** Whoever saved it last; undefined: from before the revisions that are kept. */
  who?: Who; at?: string;
  /** What it is called: the title of a page or record; undefined for the parts of the settings, which `area` names. */
  title?: string; area?: string; type?: ItemType; locale?: string;
  /** The key of its name, for a form that is one of the usual kinds. */
  called?: string;
  /** For a section: what shows it, like "page:home", which `title` names. `section`: its own name, when it is new or gone. */
  on?: string; section?: string;
  details: Detail[];
  /** It is as it was before an earlier change: somebody took that one back. */
  undid?: boolean;
  /** The revisions that make it what it is, without those that were taken back or replaced by what is live. */
  made: number[];
  /** The first revision of each of its records after the last publish. Taking them back puts it as it is on the live site. */
  undo?: number[]; needs?: Revision['needs'];
  /** For a part of the settings: the merge patches that bring the live value back, and the new one again (saves in lib/details). */
  patch?: Rec; again?: Rec;
}

const whoOf = (r: Revision): Who => r.who ?? { name: r.actor };
const keyOf = (r: PendingRecord) => `${r.kind}:${r.id}${r.kind === 'menu' && r.locale ? `:${r.locale}` : ''}`;
/** The revisions of each record, in the order in which they come. */
export function byRecord(revisions: Revision[]): Map<string, Revision[]> {
  const out = new Map<string, Revision[]>();
  for (const r of revisions) { const k = `${r.entity}:${r.entityId}`, have = out.get(k); if (have) have.push(r); else out.set(k, [r]); }
  return out;
}

/** Which page or entry a section stands on, as far as the pages of today and the revisions tell. */
export type Places = Map<string, { on: string; title: string }>;
export function placesOf(revisions: Revision[], pages: { id: string; title: string; sections: string[] }[] = []): Places {
  const out: Places = new Map();
  const note = (kind: string, p: Rec) => { if (Array.isArray(p.sections)) for (const s of p.sections) out.set(String(s), { on: `${kind}:${p.id}`, title: String(p.title) }); };
  for (const r of revisions) if (r.entity === 'page' || r.entity === 'entry') for (const text of [r.after, r.before]) note(r.entity, json(text));
  for (const p of pages) note('page', p);
  return out;
}

/** The record without the times of saving, to compare its content. */
const content = (body: string | null | undefined) => (body?.startsWith('{') ? JSON.stringify({ ...json(body), updatedAt: undefined, createdAt: undefined }) : body ?? null);
/**
 * What revisions made of their records, in the form of publish.pending; a record that ended as it began is left out. `onSite`: only what visitors
 * could see, so a page that was a draft before and after is no change. `revisions`: newest first.
 */
export function madeBy(revisions: Revision[], places: Places = new Map(), onSite = false): Pending {
  const out: Pending = { live: null, review: '', added: [], changed: [], removed: [] };
  const near = placesOf(revisions);
  for (const list of byRecord(revisions).values()) {
    const [last, first] = [list[0]!, list.at(-1)!], { entity: kind, entityId: id } = last;
    const seen = (body: string | null | undefined) => (onSite && (kind === 'page' || kind === 'entry') && json(body).status === 'draft' ? null : body ?? null);
    const [before, after] = [seen(first.before), seen(last.after)];
    if (content(before) === content(after)) continue;
    const place = kind === 'section' ? places.get(id) ?? near.get(id) : undefined;
    out[before === null ? 'added' : after === null ? 'removed' : 'changed'].push({ kind, id, title: place?.title ?? nameIn(kind, id, after ?? before), type: kind === 'entry' ? json(after ?? before).type : undefined, on: place?.on });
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
/** The parts of the settings and the kinds of records that have a sentence of their own (log.area.*). */
const SAID = new Set(['hours', 'line', 'phone', 'email', 'address', 'name', 'logo', 'button', 'menu', 'form', 'redirect']);
const kindOf = (r: PendingRecord, type?: ItemType): Kind => (r.kind === 'page' || r.kind === 'section' ? 'page' : r.kind === 'entry' ? (type?.kind === 'article' ? 'article' : 'item') : r.kind === 'media' ? 'media' : DESIGN.has(r.kind) ? 'design' : 'site');

/** The revisions after the record was the last time as it is live: what came before was taken back. Oldest first. */
const standing = (revs: Revision[], text: (body: string | null | undefined) => unknown): Revision[] => revs.slice(revs.findLastIndex((r) => text(r.after) === text(revs[0]!.before)) + 1);

/**
 * `revisions`: newest first, with their bodies. `liveAt`: when the live version was published. `known`: more revisions, where `revisions` are only
 * some of them, to tell what took an earlier change back.
 */
export function changesOf(pending: Pending, revisions: Revision[], liveAt: string | undefined, types: ItemType[] = [], known = revisions): Change[] {
  const since = byRecord(revisions.filter((r) => !liveAt || r.at > liveAt).reverse()), before = byRecord([...known].reverse());
  const of = (key: string) => since.get(key) ?? [];
  const acts = new Map((['added', 'changed', 'removed'] as const).flatMap((act) => pending[act].map((r) => [keyOf(r), act] as const)));
  /** Sections that came or went with their page are one thing with it, and so are those that the page only lists or lists no more. */
  const parts = new Map<string, Revision[][]>(), inside = new Set<PendingRecord>();
  /** Sections that somebody made on a page that is there, or deleted from it: each is a change of its own, and the list of the page is part of it. */
  const alone = new Map<string, Set<string>>();
  for (const act of ['added', 'removed'] as const) for (const r of pending[act]) {
    const on = r.kind === 'section' ? r.on : undefined, there = on && acts.get(on);
    if (!on || (there !== act && !(there === 'changed' && of(on).length))) continue;
    const revs = of(keyOf(r)), own = act === 'added' ? revs.some((x) => x.before == null) : !!revs.length && revs.at(-1)!.after == null;
    if (there === act || !own) { parts.set(on, [...(parts.get(on) ?? []), own ? revs : []]); inside.add(r); }
    else alone.set(on, (alone.get(on) ?? new Set()).add(r.id));
  }
  const out: Change[] = [];
  for (const act of ['added', 'changed', 'removed'] as const) for (const r of pending[act]) {
    const key = keyOf(r), revs = of(key), first = revs[0], last = revs.at(-1);
    if (inside.has(r)) continue;
    const type = r.type ? types.find((x) => x.id === r.type) : undefined;
    // What the record went through before these changes, also before the last publish: they may only bring back what was there then.
    const steps = first ? [...(act === 'changed' ? (before.get(key) ?? []).filter((x) => x.id < first.id) : []), { before: first.before, after: last!.after }] : [];
    const base = { act, type, kind: kindOf(r, type), locale: r.locale, who: last && whoOf(last), at: last?.at, made: [], needs: first?.needs };
    if (r.kind === 'settings') {
      // The settings are one record for the server, and several things for a person: each part has whoever changed it last.
      // Who gets the email about requests is decided at once, and waits for no publish.
      const settings = first ? partsOf(json(first.before), json(last!.after)).filter((x) => x.area !== 'mail' || !pending.review) : [];
      for (const { area, ...part } of settings) {
        const text = (body: string | null | undefined) => partText(json(body), area);
        const mine = standing(revs.filter((x) => text(x.before) !== text(x.after)), text), by = mine.at(-1);
        out.push({
          ...base, ...part, kind: area === 'theme' ? 'design' : 'site', key: area === 'settings' ? area : `settings:${area}`, area, who: by && whoOf(by), at: by?.at, made: mine.map((x) => x.id),
          undid: tookBack(steps.map((x) => ({ before: text(x.before), after: text(x.after) })).filter((x) => x.before !== x.after)),
        });
      }
      if (!settings.length) out.push({ ...base, key: 'settings', area: 'settings', details: [] });
      continue;
    }
    const details = act === 'changed' || r.kind === 'media' || r.kind === 'redirect' ? first ? detailsOf(r.kind, first.before, last!.after, type) : [] : [];
    if (act === 'changed' && first && (r.kind === 'page' || r.kind === 'entry')) {
      const [a, b] = [json(first.before), json(last!.after)], mine = alone.get(key);
      const list = (x: Rec) => ((x.sections ?? []) as string[]).filter((id) => !mine?.has(id)), rest = (x: Rec) => content(JSON.stringify({ ...x, sections: undefined }));
      if (!same(list(a), list(b))) details.push({ key: 'log.sections', as: 'text' });
      else if (mine && rest(a) === rest(b)) continue;
    }
    const with_ = parts.get(key) ?? [], latest = [...revs, ...with_.flat()].reduce<Revision | undefined>((x, y) => (x && x.id > y.id ? x : y), undefined);
    // Sections of a page that was there as a draft stay: only what came with it goes with it.
    const together = act === 'added' && first?.before != null ? [] : with_.flatMap((x) => x[0]?.id ?? []);
    const body = last?.after ?? first?.before, form = r.kind === 'form' ? json(body).kind : undefined;
    out.push({
      ...base, key, title: r.title ?? nameIn(r.kind, r.id, body), called: form && form !== 'custom' ? `forms.kind.${form}` : undefined, area: r.kind === 'entry' || r.kind === 'media' ? undefined : r.kind, on: r.on, details,
      section: r.kind === 'section' && act !== 'changed' ? sectionName(act === 'added' ? last?.after : first?.before) : undefined, who: latest && whoOf(latest), at: latest?.at,
      made: [...(first ? standing(revs, content) : []), ...with_.flat()].map((x) => x.id), undo: first && [first.id, ...together],
      undid: tookBack(steps.map((x) => ({ before: content(x.before), after: content(x.after) }))),
    });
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
    const g = c.type ? `type:${c.type.id}:${c.act}` : c.area === 'page' || c.area === 'section' ? `page:${c.act}` : c.kind === 'design' || !c.area ? `${c.kind}:${c.act}` : `area:${SAID.has(c.area) ? c.area : 'settings'}`;
    groups.set(g, [...(groups.get(g) ?? []), c]);
  }
  for (const list of [...groups.values()].sort((a, b) => b.length - a.length)) {
    const [c] = list as [Change];
    const n = list.length;
    if (c.type) {
      const prices = c.act === 'changed' && list.every((x) => x.details.length && x.details.every((d) => d.as === 'money'));
      out.push(n === 1 && !prices ? { k: `log.one.${c.act}`, v: { title: c.title ?? '' }, kind: c.kind } : { k: prices ? 'log.prices' : `log.items.${c.act}`, v: { n, type: c.type.name }, kind: c.kind });
    } else if (c.kind === 'media') out.push({ k: `log.pictures.${c.act}`, v: { n }, kind: 'media' });
    else if (c.area === 'page' || c.area === 'section') { const title = c.area === 'section' && c.act !== 'changed' ? c.section : c.title; out.push(n === 1 && title ? { k: `log.one.${c.act}`, v: { title }, kind: 'page' } : { k: 'log.pages', v: { n }, kind: 'page' }); }
    else if (c.kind === 'design') { if (!out.some((x) => x.k === 'log.area.design')) out.push({ k: 'log.area.design', v: {}, kind: 'design' }); }
    else if (n === 1 && c.area && c.area !== 'settings' && !SAID.has(c.area)) out.push({ k: 'log.one.changed', v: { title: '' }, kind: 'site', what: areaKey(c.area) });
    else out.push({ k: `log.area.${SAID.has(c.area!) ? c.area : 'settings'}`, v: {}, kind: 'site' });
  }
  const [c] = undid;
  if (c) out.push(undid.length > 1 ? { k: 'log.undidMany', v: { n: undid.length }, kind: c.kind } : { k: 'log.undidOne', v: { title: c.section ?? c.title ?? '' }, kind: c.kind, ...(c.title ? {} : { what: areaKey(c.area) }) });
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
