// The menu of a site, by what people do: the daily things of the business first, then what is on the website, how it is made, and who may do what.
// An entry shows only when the person may do its work (`cmd`), and no list shows that the site does not have.
// What belongs to selling is a group of its own, on a website that has a product; before that the search and the settings lead there.
import type { ItemType } from '../screens/shared';

/** `label`: a key of the i18n tables, or `name`, which the site gave. `count`: something that waits, shown as a number. */
export interface NavItem { id: string; arg?: string; icon: string; label?: string; name?: string; cmd: string; count?: 'requests' | 'orders' }
export interface NavGroup { id: 'daily' | 'shop' | 'content' | 'website' | 'manage'; items: NavItem[] }

const MANY = 8; // more lists than this go behind one entry

const isList = (x: ItemType) => !x.kind;
export const listIcon = (x: ItemType) => (x.fields.some((f) => f.type === 'money') ? 'tag' : 'box');

/** `sells`: the website has a product. */
export function navGroups(can: (cmd: string) => boolean, types: ItemType[] | undefined, sells = false): NavGroup[] {
  const lists = (types ?? []).filter(isList);
  const shown = lists.length > MANY ? lists.slice(0, MANY - 1) : lists;
  const groups: NavGroup[] = [
    { id: 'daily', items: [
      { id: '', icon: 'home', label: 'nav.home', cmd: 'site.get' },
      { id: 'leads', icon: 'inbox', label: 'nav.requests', cmd: 'leads.list', count: 'requests' },
      { id: 'business', icon: 'clock', label: 'nav.business', cmd: 'site.update' },
    ] },
    ...(sells ? [{ id: 'shop' as const, items: [
      { id: 'orders', icon: 'store', label: 'nav.orders', cmd: 'orders.list', count: 'orders' as const },
      { id: 'products', icon: 'box', label: 'nav.products', cmd: 'products.set' },
    ] }] : []),
    { id: 'content', items: [
      { id: 'pages', icon: 'page', label: 'nav.pages', cmd: 'pages.list' },
      { id: 'blog', icon: 'news', label: 'nav.blog', cmd: types?.some((x) => x.kind === 'article') ? 'entries.list' : 'blog.setup' }, // or the way to set one up
      ...shown.map((x) => ({ id: 'items', arg: x.id, icon: listIcon(x), name: x.name, cmd: 'entries.list' })),
      ...(shown.length < lists.length ? [{ id: 'items', icon: 'box', label: 'nav.lists', cmd: 'entries.list' }] : []),
      { id: 'media', icon: 'image', label: 'nav.media', cmd: 'media.list' },
    ] },
    { id: 'website', items: [
      { id: 'design', icon: 'palette', label: 'nav.design', cmd: 'tokens.update' },
      { id: 'menus', icon: 'menu', label: 'nav.menus', cmd: 'menus.set' },
      { id: 'forms', icon: 'form', label: 'nav.forms', cmd: 'forms.update' },
      { id: 'seo', icon: 'search', label: 'nav.seo', cmd: 'seo.set' },
      { id: 'redirects', icon: 'turn', label: 'nav.redirects', cmd: 'redirects.set' },
    ] },
    { id: 'manage', items: [
      { id: 'people', icon: 'people', label: 'nav.people', cmd: 'people.list' },
      { id: 'agents', icon: 'bot', label: 'nav.agents', cmd: 'journal.list' },
      { id: 'history', icon: 'history', label: 'nav.history', cmd: 'history.list' },
      { id: 'settings', icon: 'gear', label: 'nav.settings', cmd: 'tokens.update' }, // the screen saves for the right "design" and above
    ] },
  ];
  return groups.map((g) => ({ ...g, items: g.items.filter((n) => can(n.cmd)) })).filter((g) => g.items.length);
}

/** The entry of the menu that an open screen belongs to. The categories and authors of a blog are lists too, and belong to the blog. */
export function navAt(groups: NavGroup[], parts: string[], types: ItemType[] = []): { group: NavGroup; item: NavItem } | undefined {
  const [id = '', arg] = parts[0] === 'items' && types.some((x) => x.id === parts[1] && x.kind) ? ['blog'] : parts;
  const at = (test: (n: NavItem) => boolean) => { for (const group of groups) { const item = group.items.find(test); if (item) return { group, item }; } return undefined; };
  return at((n) => n.id === id && n.arg === arg) ?? at((n) => n.id === id && !n.arg);
}

/** The command that somebody needs to change what a screen shows; undefined for a screen without anything to change. */
export function needFor(screen: string): string | undefined {
  if (screen === 'items' || screen === 'blog') return 'entries.update';
  if (screen === 'pages') return 'pages.update';
  return navGroups(() => true, [], true).flatMap((g) => g.items).find((n) => n.id === screen)?.cmd;
}
