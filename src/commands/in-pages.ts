// Long lists in an answer. An assistant reads and pays for every letter of it, and some programs cut a long one off without a word. So the numbers and the next call
// stand first, and what can be long comes in pages, or ends with the number of those that were left out.

/** On one page: so many items, and not more letters than this together, as the tools print them. With what stands around it an answer stays below 20,000. */
const ITEMS = 20;
export const LETTERS = 12_000;
/** Letters of an item in a list of an answer. */
export const lettersOf = (x: unknown): number => JSON.stringify([[x]], null, 1).length;
type Lists = Record<string, readonly unknown[]>;

/** Lists one after the other, cut into pages, of which there is always a first one. Each has one item at least, however long that is. */
export function inPages<T extends Lists>(lists: T, items = ITEMS): Partial<T>[] {
  const pages: Record<string, unknown[]>[] = [{}];
  let n = 0, letters = 0;
  for (const [name, list] of Object.entries(lists)) for (const x of list) {
    const size = lettersOf(x);
    if (n && (n >= items || letters + size > LETTERS)) { pages.push({}); n = letters = 0; }
    (pages.at(-1)![name] ??= []).push(x);
    n++;
    letters += size;
  }
  return pages as unknown as Partial<T>[];
}

/** The beginning of each list, as far as there is room: a short one is whole, the long ones share what is left. `more`: how many others each has. */
export function shortened<T extends Lists>(lists: T, letters = LETTERS): T & { more?: Record<string, number> } {
  const out = { ...lists }, more: Record<string, number> = {}, sizes = Object.entries(lists).map(([name, list]) => ({ name, list, size: list.reduce<number>((sum, x) => sum + lettersOf(x), 0) })).sort((a, b) => a.size - b.size);
  let left = letters;
  for (const [i, { name, list, size }] of sizes.entries()) {
    const room = left / (sizes.length - i);
    let n = 0, used = 0;
    for (; n < list.length && (size <= room || used + lettersOf(list[n]) <= room); n++) used += lettersOf(list[n]);
    left -= used;
    if (n < list.length) { Object.assign(out, { [name]: list.slice(0, n) }); more[name] = list.length - n; }
  }
  return Object.keys(more).length ? { ...out, more } : out;
}
