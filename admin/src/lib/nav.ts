// Side navigation of a site: screen id (route), icon, and the command that must be allowed for the screen to show.
import { articleTypes, type ItemType } from '../screens/shared';

interface NavItem { id: string; icon: string; cmd: string }

const NAV: NavItem[] = [
  { id: '', icon: 'home', cmd: 'site.get' },
  { id: 'business', icon: 'store', cmd: 'site.update' },
  { id: 'pages', icon: 'page', cmd: 'pages.list' },
  { id: 'blog', icon: 'news', cmd: 'entries.list' },
  { id: 'design', icon: 'palette', cmd: 'tokens.get' },
  { id: 'media', icon: 'image', cmd: 'media.list' },
  { id: 'menus', icon: 'menu', cmd: 'menus.list' },
  { id: 'redirects', icon: 'link', cmd: 'redirects.list' },
  { id: 'seo', icon: 'search', cmd: 'pages.list' },
  { id: 'items', icon: 'box', cmd: 'types.list' },
  { id: 'leads', icon: 'inbox', cmd: 'forms.list' },
  { id: 'publish', icon: 'rocket', cmd: 'history.list' },
  { id: 'people', icon: 'people', cmd: 'people.list' },
  { id: 'agents', icon: 'bot', cmd: 'journal.list' },
  { id: 'settings', icon: 'gear', cmd: 'site.get' },
];

/** Screens for a person or token on a site; the blog is one only when the site has an item type for articles. */
export const navItems = (can: (cmd: string) => boolean, types: ItemType[] | undefined) => NAV.filter((n) => can(n.cmd) && (n.id !== 'blog' || articleTypes(types).length > 0));
