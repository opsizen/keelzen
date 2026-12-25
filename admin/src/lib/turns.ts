// When the website gets other languages, everything that is written in them goes along: one thing that a person did. This tells what somebody did to a
// record beside that, and what the record was before in the languages of today. Pure functions.
import { isObject, json, partsOf, partText, same } from './details';
import type { Revision } from './log';
import { isLanguage } from './places';

type Part = (body: string | null | undefined) => unknown;
/** What a part of the settings says, without the names of its settings. */
export const partOf = (area: string): Part => (body) => Object.values(json(partText(json(body), area))).map(([, v]) => v);
export interface Turns {
  /**
   * What somebody did to a record beside that, the first of it with the record from before as it would be in the languages of today; nothing when that was
   * taken back since. `revs`: all of the record, oldest first. `part`: what of the record counts.
   */
  own(revs: Revision[], part?: Part): Revision[];
  /** The revisions that gave the website, or what is written, another language, with all of the same commands, the oldest first. */
  all: Revision[];
  /** Whether these commands did nothing else, like one that brings an older version back or saves more of the settings. */
  alone: boolean;
  /** Whether two addresses differ only in the language that they begin with. */
  alike(a: string, b: string): boolean;
}

const BESIDE = new Set(['locale', 'updatedAt', 'createdAt']);
/** Without its language, and with each link as if no language had an address of its own. */
const bare = (v: unknown, start: RegExp): unknown => (typeof v === 'string' ? v.replace(start, '$1/') : Array.isArray(v) ? v.map((x) => bare(x, start)) : !isObject(v) ? v ?? null
  : Object.fromEntries(Object.keys(v).filter((k) => !BESIDE.has(k)).sort().map((k) => [k, bare(v[k], start)])));
/** All that a record says, whichever language a text stands under. */
const words = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(words) : isObject(v) ? Object.values(v).flatMap(words) : v === null ? [] : [String(v)]).sort();
const within = (some: string[], all: string[]) => some.every((x) => all.includes(x));
/** `became`: which language another one is now. A text stands under that one, unless it has its own. */
const translated = (v: unknown, became: Record<string, string>): unknown => (Array.isArray(v) ? v.map((x) => translated(x, became)) : !isObject(v) ? v
  : Object.fromEntries(Object.entries(v).map(([k, x]) => (k === 'locale' ? [k, became[x] ?? x] : typeof x === 'string' && became[k] && !v[became[k]!] && Object.keys(v).every(isLanguage) ? [became[k]!, x] : [k, translated(x, became)]))));

/** Undefined: the languages did not change. */
export function turnsIn(revisions: Revision[]): Turns | undefined {
  const tags = new Set<string>(), steps = new Map<string, Record<string, string>>();
  for (const r of revisions) if (r.step && r.before && r.after && ['settings', 'page', 'entry'].includes(r.entity)) {
    const [a, b] = [json(r.before), json(r.after)], [was, is] = [a, b].map((x) => [x.locale ?? x.defaultLocale, ...(x.locales ?? [])] as string[]) as [string[], string[]];
    if (same(was, is)) continue;
    for (const tag of [...was, ...is]) tags.add(tag);
    steps.set(r.step, { ...steps.get(r.step), ...(r.entity === 'settings' ? {} : { [a.locale]: b.locale }) });
  }
  if (!steps.size) return undefined;
  const start = new RegExp(`(^|["'])/(?:${[...tags].join('|')})(?:/|(?=["'?#]|$))`, 'g');
  const whole = (r?: Revision): Part => (body) => (r?.entity === 'section' ? body : json(body));
  /** Whether what became of a record in such a command is only that. The text of a picture stands once more under its own language then, and a menu goes without what leads nowhere. */
  const goes = (r: Revision, part = whole(r)): boolean => {
    if (!steps.has(r.step ?? '')) return false;
    const [was, is] = [r.before, r.after].map((x) => words(bare(part(x), start))) as [string[], string[]];
    return r.entity === 'menu' ? r.before == null || r.after == null || within(was, is) || within(is, was) : r.entity === 'media' ? within(was, is) && within(is, was) : same(was, is);
  };
  const all = revisions.filter((r) => steps.has(r.step ?? '')).sort((a, b) => a.id - b.id);
  return {
    own(revs, part = whole(revs[0])) {
      const says = (body: string | null | undefined) => bare(part(body), start), along = (r: Revision) => goes(r, part);
      const from = revs.findIndex((r) => !along(r)), last = revs.at(-1);
      // A menu that has another name by now is told under that one.
      if (from < 0 || (last!.entity === 'menu' && last!.after == null && along(last!))) return [];
      const [first, ...rest] = revs.slice(from);
      const before = [first!, ...rest].reduce((text, r) => { const became = steps.get(r.step ?? ''); return became && text?.startsWith('{') ? JSON.stringify(translated(JSON.parse(text), became)) : text; }, first!.before);
      return before != null && last!.after != null && same(says(before), says(last!.after)) ? [] : [{ ...first!, before }, ...rest];
    },
    all, alone: all.every((r) => (r.entity === 'settings' ? partsOf(json(r.before), json(r.after)).every(({ area }) => area === 'languages' || goes(r, partOf(area))) : goes(r))), alike: (a, b) => bare(a, start) === bare(b, start),
  };
}
