// A menu as a list of rows, the way somebody moves its items: a row is an item, or a sub-item of the item above it. The site draws two levels;
// what an assistant wrote deeper stays with its sub-item (`more`).
import type { MenuItem, PageSummary } from '../screens/shared';

export interface Row { id: number; label: string; href: string; depth: 0 | 1; more?: MenuItem[] }
let count = 0;
export const newRow = (depth: 0 | 1 = 0): Row => ({ id: ++count, label: '', href: '', depth });
const rowOf = (it: MenuItem, depth: 0 | 1): Row => ({ ...newRow(depth), label: it.label, href: it.href ?? '' });
const under = (it: MenuItem) => (it.children ?? []).map((c): Row => ({ ...rowOf(c, 1), ...(c.children?.length ? { more: c.children } : {}) }));
export const rowsOf = (items: MenuItem[]): Row[] => items.flatMap((it) => [rowOf(it, 0), ...under(it)]);
export function itemsOf(rows: Row[]): MenuItem[] {
  const out: MenuItem[] = [];
  for (const r of rows) {
    const it: MenuItem = { label: r.label.trim(), ...(r.href ? { href: r.href } : {}), ...(r.more ? { children: r.more } : {}) };
    const top = out.at(-1);
    if (r.depth && top) (top.children ??= []).push(it); else out.push(it);
  }
  return out;
}

/** Where the item with its sub-items ends. */
export function endOf(rows: Row[], i: number): number {
  let e = i + 1;
  if (!rows[i]!.depth) while (rows[e]?.depth) e++;
  return e;
}
/** Puts a row, with its sub-items, at a place in the list of the others. An item never lands between the sub-items of another one. */
export function place(rows: Row[], id: number, at: number, depth: 0 | 1): Row[] {
  const i = rows.findIndex((r) => r.id === id), e = endOf(rows, i);
  const [me, ...subs] = rows.slice(i, e) as [Row, ...Row[]];
  const rest = [...rows.slice(0, i), ...rows.slice(e)];
  const to = at <= 0 || subs.length ? 0 : depth;
  let n = Math.min(Math.max(0, at), rest.length);
  if (!to) while (rest[n]?.depth) n++;
  const { more, ...own } = me;
  return [...rest.slice(0, n), { ...(to ? me : own), depth: to }, ...subs, ...(!to && more ? under({ label: '', children: more }) : []), ...rest.slice(n)];
}
export type Way = 'up' | 'down' | 'in' | 'out';
/** One step with the keyboard or the menu of a row. The same list comes back when there is no way to go. */
export function step(rows: Row[], id: number, way: Way): Row[] {
  const i = rows.findIndex((r) => r.id === id), me = rows[i]!, e = endOf(rows, i);
  if (way === 'in') return me.depth || i === 0 || e > i + 1 ? rows : place(rows, id, i, 1);
  if (way === 'out') return me.depth ? place(rows, id, i, 0) : rows;
  if (way === 'down') return e >= rows.length ? rows : place(rows, id, me.depth ? i + 1 : endOf(rows, e) - (e - i), me.depth);
  if (i === 0) return rows;
  let to = i - 1;
  if (!me.depth) while (rows[to]!.depth) to--;
  return place(rows, id, to, me.depth);
}
export const removeRow = (rows: Row[], id: number): Row[] => { const i = rows.findIndex((r) => r.id === id); return [...rows.slice(0, i), ...rows.slice(endOf(rows, i))]; };

/** The menu of another language as a beginning: where a page is translated, with its title and address in this language. */
export function inLanguage(items: MenuItem[], pages: Pick<PageSummary, 'path' | 'title' | 'locale' | 'group'>[], locale: string): MenuItem[] {
  return items.map((it) => {
    const from = pages.find((p) => p.path && p.path === it.href);
    const to = from && pages.find((p) => p.group === from.group && p.locale === locale && p.path);
    return { label: to ? to.title.slice(0, 80) : it.label, ...(it.href ? { href: to ? to.path! : it.href } : {}), ...(it.children ? { children: inLanguage(it.children, pages, locale) } : {}) };
  });
}

/** The menus that the site shows at the top and at the foot of every page. */
export function shownMenus(settings: object | undefined): { top: string; foot: string } {
  const s = settings as { header?: { menu?: string }; footer?: { menu?: string } } | undefined;
  return { top: s?.header?.menu ?? 'main', foot: s?.footer?.menu ?? 'footer' };
}
