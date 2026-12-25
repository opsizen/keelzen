// What each published version brought and what each save changed, in the words of lib/log: made from the list of versions, the times of going back
// to an older one, and the revisions with their bodies. Pure functions for the screen History.
import type { ItemType } from '../screens/shared';
import { isObject, json, type Rec } from './details';
import { byRecord, changesOf, madeBy, removalOf, type Change, type Places, type Revision } from './log';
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

/** A change with the first and the last of the revisions that an undo takes back. */
export interface Piece extends Change { first: Revision; last: Revision }

/**
 * The revisions as things that changed, each once, with the value before the first and after the last. What ended as it began is left out.
 * `onSite`: only what visitors could see (madeBy). `revisions`: newest first.
 */
export function piecesOf(revisions: Revision[], types: ItemType[], places: Places, onSite = true): Piece[] {
  const records = byRecord(revisions);
  return changesOf(madeBy(revisions, places, onSite), revisions, undefined, types).map((c): Piece => {
    const turn = c.undo && (c.whole || c.patch) && revisions.find((r) => r.id === c.undo![0]);
    if (turn) return { ...c, first: turn, last: records.get(`${turn.entity}:${turn.entityId}`)!.find((r) => c.undo!.includes(r.id))! };
    const list = records.get(c.key.startsWith('settings') ? 'settings:site' : c.key)!, last = list[0]!, first = (c.act === 'removed' ? removalOf([...list].reverse()) : undefined) ?? list.at(-1)!;
    return { ...c, locale: first.entity === 'menu' ? first.entityId.split(':')[1] : json(last.after ?? last.before).locale ?? c.locale, first, last };
  });
}

/** The value of `now` at each place that `patch` changes, to tell whether somebody changed it again. */
export const atPatch = (patch: Rec, now: Rec): unknown[] => Object.entries(patch).flatMap(([k, v]) => (isObject(v) ? atPatch(v, isObject(now?.[k]) ? now[k] : {}) : [now?.[k] ?? null]));

/** Revisions of one command are one step: whoever takes one back sees what belongs together. */
export function stepsOf(revisions: Revision[]): Revision[][] {
  const out = new Map<string, Revision[]>();
  for (const r of revisions) { const k = r.step ?? `#${r.id}`; out.set(k, [...(out.get(k) ?? []), r]); }
  return [...out.values()];
}
