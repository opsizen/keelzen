// What the screens of a list need: all entries however many, their order as on the website, and a new place for one of them.
import { addressFor } from '../../../src/core/util';
import { refValues, type Entry, type InLanguage, type ItemType } from '../screens/shared';
import type { OpResult } from './api';

type Call = <T>(name: string, input: Record<string, unknown>) => Promise<T>;

/** All entries of a type, in every language. */
export async function allEntries(call: Call, type: string): Promise<Entry[]> {
  const all: Entry[] = [];
  for (let offset: number | null | undefined = 0; offset !== null && offset !== undefined; ) {
    const page: { entries: Entry[]; next?: number | null } = await call('entries.list', { type, limit: 1000, offset });
    all.push(...page.entries);
    offset = page.next;
  }
  return all;
}

/** Carries out many commands, also those behind one that is refused. */
export async function batch(call: Call, ops: { cmd: string; input: Record<string, unknown> }[]): Promise<OpResult[]> {
  const results: OpResult[] = [];
  for (let i = 0; i < ops.length; i += 200) results.push(...(await call<{ results: OpResult[] }>('batch', { ops: ops.slice(i, i + 200), stopOnError: false })).results);
  return results;
}

/** Where an entry of a type with pages stands on the website. */
export const addressOfEntry = (type: ItemType, locale: string, main: string, slug: string) => (locale === main ? '' : `/${locale}`) + type.url!.replace('{slug}', slug);
/** The slug that a new entry gets when nobody writes one. The server finds it in the same way. `there`: the entries of the type in that language. */
export const slugOfNewEntry = (type: ItemType, title: string, there: Entry[]) => addressFor(title, type.id, (x) => there.some((e) => e.slug === x || e.id === x), there.length + 1);

/** What the list is sorted by when no page says otherwise: "order" is the one that a person sets. */
export const sortOf = (type: ItemType) => type.sort ?? (type.kind === 'article' ? '-date' : 'order');

/** The entries in the order in which visitors see them. */
export function inOrder(type: ItemType, entries: Entry[]): Entry[] {
  const sort = sortOf(type), key = sort.replace(/^-/, ''), way = sort === key ? 1 : -1;
  const value = (e: Entry) => (key === 'order' ? e.order : key === 'title' ? e.title.toLowerCase() : key === 'date' ? e.date ?? '' : (e.fields[key] as string | number | undefined) ?? '');
  return [...entries].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    return way * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) || a.title.localeCompare(b.title);
  });
}

/** Whether the entries of a list can stand below each other: categories with a field `parent` that leads to their own list. */
export const nests = (type: ItemType | undefined) => type?.kind === 'category' && type.fields.some((f) => f.name === 'parent' && f.type === 'ref' && f.to === type.id && !f.many);

/** Categories, each behind the one that it stands below, with how deep it stands. `without`: the group of one that is left out with all below it. */
export function asTree(entries: Entry[], without?: string): { entry: Entry; depth: number }[] {
  const at = new Map(entries.map((e, i) => [e.group, i]));
  /** The places of those above it, the highest first, and its own. In a circle, which only an older version let through, it stands alone. */
  const way = (e: Entry): number[] => {
    const own = at.get(e.group)!, out = [own];
    for (let up = at.get(refValues(e.fields.parent)[0] ?? ''); up !== undefined; up = at.get(refValues(entries[up]!.fields.parent)[0] ?? '')) {
      if (out.includes(up)) return [own];
      out.unshift(up);
    }
    return out;
  };
  const before = (a: number[], b: number[]) => { const i = a.findIndex((x, i) => x !== b[i]); return i < 0 ? -1 : (a[i]! - (b[i] ?? -1)); };
  return entries.map((entry) => ({ entry, way: way(entry) })).filter((x) => !x.way.includes(at.get(without ?? '') ?? -1))
    .sort((a, b) => before(a.way, b.way)).map(({ entry, way }) => ({ entry, depth: way.length - 1 }));
}

/** What the switch of a page or an entry says. `draftAll`: off, and with the same Save off in its other languages too. One value for both, so that nothing that is on switches them off. */
export type Shown = InLanguage['status'] | 'draftAll';
/** What is stored of it. */
export const statusOf = (x: Shown): InLanguage['status'] => (x === 'published' ? x : 'draft');
/** Of a page or an entry in all its languages: those beside `locale` that visitors can see, in the order of `locales`, the languages of the website. */
export const shownElsewhere = <T extends InLanguage>(all: T[], locale: string, locales: string[]): T[] => locales.flatMap((l) => (l === locale ? [] : all.filter((x) => x.locale === l && x.status === 'published')));

type Placed = Pick<Entry, 'id' | 'order'>;
/** `list` as it should be, with the entry that was moved at `at`: the new number of each entry that needs one, as few as possible. */
export function place(list: Placed[], at: number): Record<string, number> {
  const n = list.map((x) => x.order);
  const ways: number[][] = [];
  // Behind the one before it, and what follows makes room; or before the one behind it, and what precedes makes room.
  const down = [...n];
  down[at] = at ? n[at - 1]! + 1 : (n[1] ?? 1) - 1;
  for (let i = at + 1; i < n.length && down[i]! <= down[i - 1]!; i++) down[i] = down[i - 1]! + 1;
  const up = [...n];
  up[at] = at < n.length - 1 ? n[at + 1]! - 1 : (n[at - 1] ?? -1) + 1;
  for (let i = at - 1; i >= 0 && up[i]! >= up[i + 1]!; i--) up[i] = up[i + 1]! - 1;
  ways.push(down, up);
  // Or the numbers stay, and the entries between the two places take them in turn.
  if (new Set(n).size === n.length) ways.push([...n].sort((a, b) => a - b));
  const changes = ways.map((way) => list.map((x, i) => [x.id, way[i]!] as const).filter(([, order], i) => order !== n[i]));
  return Object.fromEntries(changes.reduce((a, b) => (b.length < a.length ? b : a)));
}
