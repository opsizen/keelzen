// A menu as a list of rows, the way somebody moves its items: a row is an item, or a sub-item of the item above it. The site draws two levels;
// what an assistant wrote deeper stays with its sub-item (`more`).
import { menuLinks, UrlTable, type Shared } from '../../../src/core/urls';
import { otherTexts, pick } from '../../../src/i18n';
import type { Localized, MenuItem, PageSummary } from '../screens/shared';
import { easyPath } from './downloads';
import type { SiteSettings } from './session';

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

type Linked = Pick<PageSummary, 'path' | 'title' | 'locale' | 'group'> & { kind?: 'page' | 'item' | 'shop'; easy?: string };
type Main = Pick<SiteSettings, 'defaultLocale' | 'primaryDomain'>;
/**
 * The addresses of the site, made of what one can link to (useTargets). The page for the downloads is none of them: the table knows its easy address by itself. Where that page comes without one,
 * something of the website has it (downloadLinks), like a redirect, and the table learns that it is taken, not where it leads. In a further language it counts as taken in any case: what is made with
 * this table is stored, and only the long address still leads to the page when a redirect gets the easy one later.
 */
function tableOf(pages: Linked[], { defaultLocale, primaryDomain }: Main): UrlTable {
  const table = new UrlTable(defaultLocale, false, undefined, primaryDomain);
  for (const { path, title, locale, group, kind, easy } of pages) {
    if (path && kind !== 'shop') table.add({ kind: kind === 'item' ? 'entry' : 'page', is: kind ?? 'page', id: path, path, title, locale, group, names: [] });
    else if (path && (!easy || locale !== defaultLocale)) table.addRedirect({ from: easyPath(locale, defaultLocale), to: '', code: 410, auto: false });
  }
  return table;
}
/** Where a link that all languages share leads on a page in `locale`, by the rule of the site (UrlTable.hrefIn), as the admin writes addresses. */
function linkIn(table: UrlTable, href: string, locale: string, shared: Shared): string {
  const to = table.targetIn(href, locale, shared);
  return to ? to.start + to.route.path + to.rest : table.downloadsFrom(href, locale) ?? href;
}
/** The menu of another language as a beginning, with the links that the site shows there: one that leads to a translation gets the title of that page. */
export function inLanguage(items: MenuItem[], pages: Linked[], main: Main, locale: string): MenuItem[] {
  const table = tableOf(pages, main), several = table.inSeveral(menuLinks(items));
  const begin = (list: MenuItem[]): MenuItem[] => list.map((it) => {
    const href = it.href && linkIn(table, it.href, locale, { several }), to = href && href !== it.href ? table.byPath.get(href) ?? pages.find((p) => p.kind === 'shop' && p.path === href) : undefined;
    return { label: to ? to.title.slice(0, 80) : it.label, ...(href ? { href } : {}), ...(it.children ? { children: begin(it.children) } : {}) };
  });
  return begin(items);
}
/** The button that the site has at its top, as pages in `locale` show it. */
export function topButton(settings: SiteSettings, pages: Linked[], locale: string): { label: string; href: string } | undefined {
  const cta = (settings.header as { cta?: { label?: Localized; href?: string } } | undefined)?.cta, label = pick(cta?.label, locale, settings);
  return label && cta?.href ? { label, href: linkIn(tableOf(pages, settings), cta.href, locale, { texts: otherTexts(cta.label, label, settings) }) } : undefined;
}

/** The menus that the site shows at the top and at the foot of every page. */
export function shownMenus(settings: object | undefined): { top: string; foot: string } {
  const s = settings as { header?: { menu?: string }; footer?: { menu?: string } } | undefined;
  return { top: s?.header?.menu ?? 'main', foot: s?.footer?.menu ?? 'footer' };
}
