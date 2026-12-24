// What the screens of a list need: all entries however many, their order as on the website, and a new place for one of them.
import { addressFor } from '../../../src/core/util';
import type { Entry, ItemType } from '../screens/shared';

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
