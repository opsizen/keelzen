// What people and assistants changed, in plain words: one Change for each thing that is not live yet, with who, when, and the old and new value,
// made from publish.pending and the revisions with their bodies. Pure functions; the words come from the i18n tables (keys log.*).
import type { ItemType } from '../screens/shared';
import { content, listed } from './afterUndo';
import { hasScope } from './api';
import { areaKey, detailsOf, json, nameIn, partsOf, partText, same, sectionName, type Detail, type Rec } from './details';
import { partKey } from './own';
import { partOf, turnsIn } from './turns';
import { sameWho, type MadeBy, type Who } from './who';

/** `sinceReview`: somebody saved it after the list that was shown before. `on`: what shows a section, like "page:home". `to`: where a redirect leads. */
export interface PendingRecord { kind: string; id: string; title?: string; locale?: string; type?: string; on?: string; to?: string; sinceReview?: boolean }
/**
 * `review` stands for exactly this list: a publish that sends it is refused when something was saved since (error draft_changed with the fresh list).
 * '' for a list that was made from revisions.
 */
export interface Pending { live: number | null; added: PendingRecord[]; changed: PendingRecord[]; removed: PendingRecord[]; review: string }

export interface Revision { id: number; at: string; actor: string; by?: MadeBy; who?: Who; entity: string; entityId: string; change: 'create' | 'update' | 'delete'; step?: string; needs: 'content' | 'design' | 'publish' | 'admin'; before?: string | null; after?: string | null }
export type Kind = 'page' | 'article' | 'item' | 'media' | 'site' | 'design';
export interface Change {
  key: string; kind: Kind; act: 'added' | 'changed' | 'removed';
  /** A page or an entry that was there and still is, and only goes from the visitors ("off": its switch, or a draft again) or comes to them ("on"). */
  turned?: 'off' | 'on';
  /** Whoever saved it last; undefined: from before the revisions that are kept. */
  who?: Who; at?: string;
  /** What it is called: the title of a page or record; undefined for the parts of the settings, which `area` names. */
  title?: string; area?: string; type?: ItemType; locale?: string;
  /** The key of its name, for a form that is one of the usual kinds and for a part that Keelzen makes itself. */
  called?: string;
  /** The keys of what the same command made or took away along with it, which is no line of its own. */
  also?: string[];
  /** For a section: what shows it, like "page:home", which `title` names. `section`: its own name, when it is new or gone. */
  on?: string; section?: string;
  details: Detail[];
  /** It is as it was before an earlier change: somebody took that one back. */
  undid?: boolean;
  /** The revisions that make it what it is, without those that were taken back or replaced by what is live. */
  made: number[];
  /**
   * What an undo takes back: of what was changed the first revision after the last publish, which puts it as it is on the live site; of what was
   * added the one that made it, with those of its sections; of what was removed only the removal. It comes back as it was just before, and what was changed until then is a change of its own.
   * Of the languages also all that went along with them: they go back by these as long as they are `untouched`, else by `patch`.
   */
  undo?: number[]; needs?: Revision['needs'];
  /** Those revisions go back together or not at all, and only while nothing came after them. */
  whole?: true;
  /** For a part of the settings: the merge patches that bring the live value back, and the new one again (saves in lib/details). */
  patch?: Rec; again?: Rec;
}

/** Whether the change is about the record with this key, alone or along with others. */
export const isAbout = (c: Change, key: string) => c.key === key || !!c.also?.includes(key);
const whoOf = (r: Revision): Who => r.who ?? { name: r.actor };
const keyOf = (r: PendingRecord) => `${r.kind}:${r.id}${r.kind === 'menu' && r.locale ? `:${r.locale}` : ''}`;
/** The revisions of each record, in the order in which they come. */
export function byRecord(revisions: Revision[]): Map<string, Revision[]> {
  const out = new Map<string, Revision[]>();
  for (const r of revisions) { const k = `${r.entity}:${r.entityId}`, have = out.get(k); if (have) have.push(r); else out.set(k, [r]); }
  return out;
}

/** Which page or entry a section stands on, of several the one that had it first, as far as the pages of today and the revisions tell. `revisions`: newest first. */
export type Places = Map<string, { on: string; title: string }>;
export function placesOf(revisions: Revision[], pages: { id: string; title: string; sections: string[] }[] = []): Places {
  const out: Places = new Map();
  const note = (kind: string, p: Rec) => { if (Array.isArray(p.sections)) for (const s of p.sections) out.set(String(s), { on: `${kind}:${p.id}`, title: String(p.title) }); };
  for (const r of revisions) if (r.entity === 'page' || r.entity === 'entry') for (const text of [r.after, r.before]) note(r.entity, json(text));
  const had = new Map(out), today = new Set<string>();
  for (const p of pages) for (const s of p.sections) if (!today.has(s) || had.get(s)?.on === `page:${p.id}`) { today.add(s); out.set(s, { on: `page:${p.id}`, title: p.title }); }
  return out;
}

/** The last revision after which the record of `r` was as `r` left it: what came between the two was taken back. `revisions`: newest first. */
export const lastLike = (revisions: Revision[], r: Revision): number => revisions.find((x) => x.entity === r.entity && x.entityId === r.entityId && content(x.after) === content(r.after))?.id ?? r.id;
/** Whether Keelzen wrote it itself at a publish, like where a redirect leads now: no change that anybody would lose. */
const isOwn = (r: Revision) => r.by?.kind === 'system';
/** What came to the records of the revisions `undo` after these and after those in `made`, and was not taken back. `revisions`: newest first. */
export function laterThan(revisions: Revision[], undo: number[], made: number[]): Revision[] {
  return [...byRecord(revisions).values()].flatMap((list) => {
    const left = list.some((r) => undo.includes(r.id)) && list.find((r) => undo.includes(r.id) || made.includes(r.id)), last = left && lastLike(list, left);
    return last ? list.filter((r) => r.id > last && !isOwn(r)) : [];
  });
}
/** Whether nothing else came to the records of these revisions, between them or since: they go back just as they were. `revisions`: newest first. */
export function untouched(revisions: Revision[], ids: number[]): boolean {
  const mine = new Set(ids);
  return ids.length > 0 && [...byRecord(revisions).values()].every((list) => list.slice(0, list.findLastIndex((r) => mine.has(r.id)) + 1).every((r) => mine.has(r.id) || isOwn(r)));
}
/** What visitors could see of a record: nothing of a page or an entry that is a draft. */
const seen = (kind: string, body: string | null | undefined) => ((kind === 'page' || kind === 'entry') && json(body).status === 'draft' ? null : body ?? null);
/** Whether what was there and still is went from the visitors or came to them. */
const turnOf = (kind: string, before: string | null | undefined, after: string | null | undefined): Change['turned'] => {
  const [was, is] = [seen(kind, before) !== null, seen(kind, after) !== null];
  return before == null || after == null || was === is ? undefined : is ? 'on' : 'off';
};
/** The revision that took a record away the last time: that deleted it, or made it a draft. A section made anew under its name with another text is not the one that went. Oldest first. */
export function removalOf(revs: Revision[]): Revision | undefined {
  let removal: Revision | undefined, another = false;
  for (const r of revs) {
    if (r.change === 'create') another = r.entity === 'section' && !!removal && r.after !== removal.before;
    if (!another && seen(r.entity, r.before) !== null && seen(r.entity, r.after) === null) removal = r;
  }
  return removal;
}
/** The revision that made a record the last time, whatever had its name before; the first one of a record that was there. Oldest first. */
const madeAt = (revs: Revision[]) => revs.findLast((r) => r.change === 'create') ?? revs[0];
/**
 * What revisions made of their records, in the form of publish.pending; a record that ended as it began is left out. `onSite`: only what visitors
 * could see, so a page that was a draft before and after is no change. `revisions`: newest first.
 */
export function madeBy(revisions: Revision[], places: Places = new Map(), onSite = false): Pending {
  const out: Pending = { live: null, review: '', added: [], changed: [], removed: [] };
  const near = placesOf(revisions);
  for (const list of byRecord(revisions).values()) {
    const [last, first] = [list[0]!, list.at(-1)!], { entity: kind, entityId: id } = last;
    const [before, after] = [first.before, last.after].map((body) => (onSite ? seen(kind, body) : body ?? null)) as [string | null, string | null];
    if (content(before) === content(after)) continue;
    const place = kind === 'section' ? places.get(id) ?? near.get(id) : undefined;
    out[before === null ? 'added' : after === null ? 'removed' : 'changed'].push({ kind, id, title: place?.title ?? nameIn(kind, id, after ?? before), type: kind === 'entry' ? json(after ?? before).type : undefined, on: place?.on, to: kind === 'redirect' ? json(after ?? before).to : undefined });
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

/** The scope that takes all of them back. */
const highest = (all: Pick<Change, 'needs'>[]) => all.map((c) => c.needs ?? 'content').reduce((a, b) => (hasScope([a], b) ? a : b));

/** A record that a command made or took away: its line, the revision that did it, and for a page the group of its translations. */
interface Made { c: Change; r: PendingRecord; id: number; group?: string }
/**
 * Which line stands for everything that one command made, like a blog: its page in the main language, or the section or the list that it made.
 * None when it made several pages: then each stands for itself.
 */
function leadOf(made: Made[]): Made | undefined {
  const pages = made.filter((x) => x.group !== undefined), sections = made.filter((x) => x.r.kind === 'section');
  if (pages.length) return new Set(pages.map((x) => x.group)).size > 1 ? undefined : pages.reduce((a, b) => (b.id < a.id ? b : a));
  return sections.length === 1 ? sections[0] : made.find((x) => x.r.kind === 'type' && x.c.called === partKey('Article')) ?? made.find((x) => x.r.kind === 'type');
}
/**
 * Shared parts and lists that a command made along with something belong to its line, with the entries of those lists and the translations of the
 * page: a person did one thing, and takes all of it back with one undo. Returns the lines that are none of their own.
 */
function join(made: Made[]): Change[] {
  const lead = leadOf(made), lists = new Set(made.flatMap((x) => (x.r.kind === 'type' ? x.r.id : [])));
  const rest = lead ? made.filter((x) => x !== lead && (DESIGN.has(x.r.kind) || (x.r.kind === 'entry' && lists.has(x.r.type!)) || (x.group !== undefined && x.group === lead.group))).map((x) => x.c) : [];
  if (!lead || !rest.length) return [];
  const all = [lead.c, ...rest], last = all.reduce((a, b) => ((b.at ?? '') > (a.at ?? '') ? b : a));
  Object.assign(lead.c, { who: last.who, at: last.at, made: all.flatMap((c) => c.made), also: rest.map((c) => c.key), undo: all.flatMap((c) => c.undo ?? []), needs: highest(all) } satisfies Partial<Change>);
  return rest;
}

/**
 * `revisions`: newest first, with their bodies. `liveAt`: when the live version was published. `known`: more revisions, where `revisions` are only
 * some of them, to tell what took an earlier change back.
 */
export function changesOf(pending: Pending, revisions: Revision[], liveAt: string | undefined, types: ItemType[] = [], known = revisions): Change[] {
  const now = revisions.filter((r) => !liveAt || r.at > liveAt), since = byRecord([...now].reverse()), before = byRecord([...known].reverse());
  const of = (key: string) => since.get(key) ?? [];
  const acts = new Map((['added', 'changed', 'removed'] as const).flatMap((act) => pending[act].map((r) => [keyOf(r), act] as const)));
  /** Whether whoever made a section put it on this page: where somebody else did, that is a change of the page, by them. */
  const ownPut = (on: string, id: string) => {
    const made = of(`section:${id}`).find((x) => x.before == null), put = of(on).find((x) => listed(x.after).includes(id) && !listed(x.before).includes(id));
    return !made || !put || (!!put.step && put.step === made.step) || sameWho(whoOf(put), whoOf(made));
  };
  /** Sections that came or went with their page are one thing with it, and so are those that the page only lists or lists no more. */
  const parts = new Map<string, Revision[][]>(), inside = new Set<PendingRecord>();
  /** Sections that somebody made on a page that is there, or deleted from it: each is a change of its own, and the list of the page is part of it. */
  const alone = new Map<string, Set<string>>();
  for (const act of ['added', 'removed'] as const) for (const r of pending[act]) {
    const on = r.kind === 'section' ? r.on : undefined, there = on && acts.get(on);
    if (!on || (there !== act && !(there === 'changed' && of(on).length))) continue;
    const revs = of(keyOf(r)), own = act === 'added' ? revs.some((x) => x.before == null) : !!revs.length && revs.at(-1)!.after == null;
    if (act === 'added' && own && !ownPut(on, r.id)) continue;
    if (there === act || !own) { parts.set(on, [...(parts.get(on) ?? []), own ? revs : []]); inside.add(r); }
    else alone.set(on, (alone.get(on) ?? new Set()).add(r.id));
  }
  const out: Change[] = [], commands = new Map<string, Made[]>();
  // What only went along when the website got other languages is no line of its own. Of the rest the first revision has the record as it would be in the languages of today.
  const turns = turnsIn(now), along: Pick<Change, 'key' | 'made'>[] = [], languages = new Map<string, Detail>();
  for (const did of ['added', 'changed', 'removed'] as const) for (const r of pending[did]) {
    const key = keyOf(r), all = of(key), own = turns && r.kind !== 'settings' ? turns.own(all) : all, only = all.length > 0 && !own.length, revs = only ? all : own;
    const first = revs[0], last = revs.at(-1), act = did === 'added' && r.kind === 'menu' && first?.before != null ? 'changed' : did, removal = act === 'removed' ? removalOf(revs) : undefined;
    if (inside.has(r)) continue;
    // Where the address of a page only begins with another language now, the publish itself leads the old one on.
    if (turns && r.to && all.every(isOwn) && turns.alike(r.id, r.to)) { along.push({ key, made: all.map((x) => x.id) }); continue; }
    const type = r.type ? types.find((x) => x.id === r.type) : undefined;
    // What the record went through before these changes, also before the last publish: they may only bring back what was there then.
    const steps = first ? [...(act === 'changed' ? (before.get(key) ?? []).filter((x) => x.id < first.id) : []), { before: first.before, after: last!.after }] : [];
    const base = { act, type, kind: kindOf(r, type), locale: r.locale, who: last && whoOf(last), at: last?.at, made: [], needs: (removal ?? first)?.needs, turned: turnOf(r.kind, act === 'removed' ? removal?.before : first?.before, last?.after) };
    if (r.kind === 'settings') {
      // The settings are one record for the server, and several things for a person: each part has whoever changed it last.
      // Who gets the email about requests is decided at once, and waits for no publish.
      const settings = first ? partsOf(json(first.before), json(last!.after)).filter((x) => x.area !== 'mail' || !pending.review) : [];
      for (const { area, ...whole } of settings) {
        const text = (body: string | null | undefined) => partText(json(body), area);
        const [own] = turns && area !== 'languages' ? turns.own(revs.filter((x) => text(x.before) !== text(x.after)), partOf(area)) : [];
        const part = turns && area !== 'languages' ? own && partsOf(json(own.before), json(last!.after)).find((x) => x.area === area) : whole;
        if (!part) { along.push({ key: `settings:${area}`, made: [] }); continue; }
        const mine = standing(revs.filter((x) => text(x.before) !== text(x.after)), text), by = mine.at(-1);
        out.push({
          ...base, ...part, kind: area === 'theme' ? 'design' : 'site', key: area === 'settings' ? area : `settings:${area}`, area, who: by && whoOf(by), at: by?.at, made: mine.map((x) => x.id),
          undid: tookBack(steps.map((x) => ({ before: text(x.before), after: text(x.after) })).filter((x) => x.before !== x.after)),
        });
      }
      if (!settings.length) out.push({ ...base, key: 'settings', area: 'settings', details: [] });
      continue;
    }
    const [was, is] = [json(all[0]?.before).locale, json(all.at(-1)?.after).locale];
    if (turns && was && is && was !== is) languages.set(`${was} ${is}`, { as: 'languages', before: was, after: is });
    if (only) { along.push({ key, made: revs.map((x) => x.id) }); continue; }
    const details = act === 'changed' || r.kind === 'media' || r.kind === 'redirect' ? first ? detailsOf(r.kind, first.before, last!.after, type) : [] : [];
    if (act === 'changed' && first && (r.kind === 'page' || r.kind === 'entry')) {
      const [a, b] = [json(first.before), json(last!.after)], mine = alone.get(key);
      const list = (x: Rec) => ((x.sections ?? []) as string[]).filter((id) => !mine?.has(id)), rest = (x: Rec) => content(JSON.stringify({ ...x, sections: undefined }));
      if (!same(list(a), list(b))) details.push({ key: 'log.sections', as: 'text' });
      else if (mine && rest(a) === rest(b)) continue;
    }
    // A section of another page that somebody deleted and made anew on this one goes from here with the undo, unless the other has it again.
    const other = (id: string) => [...since].some(([k, x]) => k !== key && listed(x.at(-1)?.after).includes(id));
    const anew = act !== 'changed' ? [] : listed(last?.after).filter((id) => !listed(first?.before).includes(id) && acts.get(`section:${id}`) !== 'added' && !other(id)).flatMap((id) => madeAt(of(`section:${id}`))?.id ?? []);
    const with_ = parts.get(key) ?? [], latest = [...revs, ...with_.flat()].reduce<Revision | undefined>((x, y) => (x && x.id > y.id ? x : y), undefined);
    // Sections of a page that was there as a draft stay: only what came with it goes with it.
    const from = act === 'added' ? madeAt(revs) : first, together = act === 'added' && from?.before != null ? [] : with_.flatMap((x) => madeAt(x)?.id ?? []);
    /** Its sections, which went with it or after it, also those that were never live. */
    const went = (x: Revision) => x.entity === 'section' && x.after == null && (x.id > removal!.id || (!!x.step && x.step === removal!.step)) && listed(removal!.before).includes(x.entityId);
    const undo = removal ? [removal.id, ...revisions.filter(went).map((x) => x.id)] : from && [from.id, ...together, ...anew];
    const body = last?.after ?? first?.before, form = r.kind === 'form' ? json(body).kind : undefined, name = nameIn(r.kind, r.id, body);
    const c: Change = {
      ...base, key, title: r.title ?? name, called: form && form !== 'custom' ? `forms.kind.${form}` : r.kind === 'type' || r.kind === 'component' ? partKey(name) : undefined, area: r.kind === 'entry' || r.kind === 'media' ? undefined : r.kind, on: r.on, details,
      section: r.kind === 'section' && act !== 'changed' ? sectionName(act === 'added' ? last?.after : first?.before) : undefined, who: latest && whoOf(latest), at: latest?.at,
      made: [...(first ? standing(revs, content) : []), ...with_.flat()].map((x) => x.id), undo,
      undid: tookBack(steps.map((x) => ({ before: content(x.before), after: content(x.after) }))),
    };
    out.push(c);
    const by = act === 'added' ? from : removal, step = by?.step && `${act}:${by.step}`;
    if (step) commands.set(step, [...(commands.get(step) ?? []), { c, r, id: by.id, group: r.kind === 'page' ? json(body).group ?? r.id : undefined }]);
  }
  if (along.length || languages.size) {
    // The languages of the website stand for all of it, also where they are the same as before and only what was written in another one became one of them.
    let lead = out.find((c) => c.key === 'settings:languages');
    const { all, alone } = turns!, [settings, rest] = [true, false].map((is) => all.filter((x) => (x.entity === 'settings') === is).map((x) => x.id)) as [number[], number[]];
    if (!lead) {
      const last = all.at(-1)!;
      out.push(lead = { act: 'changed', kind: 'site', key: 'settings:languages', area: 'languages', who: whoOf(last), at: last.at, details: [...languages.values()], made: [], undo: rest, needs: highest(all), whole: true });
    } else if (alone) lead.undo = [...settings, ...rest];
    Object.assign(lead, { also: along.map((c) => c.key), made: [...lead.made, ...along.flatMap((c) => c.made)] });
  }
  const joined = new Set([...commands.values()].flatMap(join));
  return out.filter((c) => !joined.has(c)).sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
}

/** One line of a story, like "Changed 5 prices in Manicures". `what`: a key of the i18n tables for the {title} in it. */
export interface Told { k: string; v: Record<string, string | number>; kind: Kind; what?: string }
/** The line in words. */
export const sayTold = (t: (k: string, v?: Record<string, any>) => string, x: Told): string => t(x.k, { ...x.v, ...(x.what ? { title: t(x.what) } : {}) });
/** Selling is no part of the draft: it counts at once and leaves no revision, so what was done there comes from the journal. The sentence for each command. */
export const DEEDS: Record<string, string> = {
  'products.set': 'log.shop.product', 'products.delete': 'log.shop.productGone', 'paypal.set': 'log.shop.paypal', 'paypal.check': 'log.shop.paypalTest',
  'products.versions.set': 'log.shop.version', 'products.versions.upload': 'log.shop.file', 'products.versions.fetch': 'log.shop.file', 'products.versions.release': 'log.shop.release',
  'products.versions.withdraw': 'log.shop.withdraw', 'products.versions.delete': 'log.shop.versionGone',
  'discounts.create': 'log.shop.code', 'discounts.update': 'log.shop.codeSet', 'discounts.delete': 'log.shop.codeGone',
  'orders.add': 'log.shop.buyer', 'orders.resend': 'log.shop.link', 'orders.update': 'log.shop.order', 'orders.refund': 'log.shop.refund', 'shop.set': 'log.shop.refunds','orders.check': 'log.shop.orderAsk', 'orders.delete': 'log.shop.orderGone',
};
/** One of these, `k`: its sentence. */
export interface Deed { who: Who; at: string; k: string }
export interface Story { who?: Who; at?: string; changes: Change[]; told: Told[] }

/** The word for what happened to it, in the keys pending.*, log.one.* and log.items.*. */
export const wordOf = (c: Pick<Change, 'act' | 'turned'>) => c.turned ?? c.act;

/** Changes as whole sentences, one for each kind of thing. What was taken back is called that, and stands last. */
export function tell(changes: Change[]): Told[] {
  const out: Told[] = [];
  const groups = new Map<string, Change[]>();
  const undid = changes.filter((c) => c.undid);
  for (const c of changes) {
    if (c.undid) continue;
    const g = c.type ? `type:${c.type.id}:${wordOf(c)}` : c.area === 'page' || c.area === 'section' ? `page:${wordOf(c)}` : c.kind === 'design' || !c.area ? `${c.kind}:${c.act}` : `area:${SAID.has(c.area) ? c.area : 'settings'}`;
    groups.set(g, [...(groups.get(g) ?? []), c]);
  }
  for (const list of [...groups.values()].sort((a, b) => b.length - a.length)) {
    const [c] = list as [Change];
    const n = list.length, word = wordOf(c);
    if (c.type) {
      const prices = word === 'changed' && list.every((x) => x.details.length && x.details.every((d) => d.as === 'money'));
      out.push(n === 1 && !prices ? { k: `log.one.${word}`, v: { title: c.title ?? '' }, kind: c.kind } : { k: prices ? 'log.prices' : `log.items.${word}`, v: { n, type: c.type.name }, kind: c.kind });
    } else if (c.kind === 'media') out.push({ k: `log.pictures.${c.act}`, v: { n }, kind: 'media' });
    else if (c.area === 'page' || c.area === 'section') { const title = c.area === 'section' && c.act !== 'changed' ? c.section : c.title; out.push(n === 1 && title ? { k: `log.one.${word}`, v: { title }, kind: 'page' } : { k: 'log.pages', v: { n }, kind: 'page' }); }
    else if (c.kind === 'design') { if (!out.some((x) => x.k === 'log.area.design')) out.push({ k: 'log.area.design', v: {}, kind: 'design' }); }
    else if (n === 1 && c.area && c.area !== 'settings' && !SAID.has(c.area)) out.push({ k: 'log.one.changed', v: { title: '' }, kind: 'site', what: areaKey(c.area) });
    else out.push({ k: `log.area.${SAID.has(c.area!) ? c.area : 'settings'}`, v: {}, kind: 'site' });
  }
  const [c] = undid;
  if (c) out.push(undid.length > 1 ? { k: 'log.undidMany', v: { n: undid.length }, kind: c.kind } : { k: 'log.undidOne', v: { title: c.section ?? c.title ?? '' }, kind: c.kind, ...(c.called ? { what: c.called } : c.title ? {} : { what: areaKey(c.area) }) });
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
