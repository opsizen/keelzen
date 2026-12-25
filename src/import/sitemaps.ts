// The sitemaps of an old website: the addresses that it wants search engines to know.
import { decodeHtml } from './entities.js';
import { silence, textIn, type Answer, type Visits } from './visits.js';

export interface Sitemap { maps: string[]; pages: string[] }
/** So many addresses a sitemap can have by its standard; so many sitemaps of a website are known at most, and so many of them opened at once. */
const PER_MAP = 50_000, FIRST = 20;
export const MAPS = 10_000;

/** Addresses in a sitemap or in a list of sitemaps. Not the pictures, which have a <loc> with a name before it. undefined: this is another text. */
export function readSitemap(xml: string): Sitemap | undefined {
  const list: string[] = [];
  for (const m of xml.matchAll(/<loc>(?:\s*<!\[CDATA\[([^<\]]*)\]\]>\s*|([^<]*))<\/loc>/g)) {
    const address = decodeHtml(m[1] ?? m[2]!);
    if (address) list.push(address);
    if (list.length >= PER_MAP) break;
  }
  return /<sitemapindex[\s>]/.test(xml) ? { maps: list, pages: [] } : list.length || /<urlset[\s/>]/.test(xml) ? { maps: [], pages: list } : undefined;
}
/** Why nobody knows what a sitemap lists; undefined when it was read, or is not there. */
export function unreadFor(a: Answer, map: Sitemap | undefined): string | undefined {
  if (map || a.status === 404 || a.status === 410) return undefined;
  return a.status === 200 ? 'is no sitemap' : a.tooBig ? 'is bigger than 8 MB' : a.status ? `HTTP ${a.status}` : silence(a);
}

/** What a sitemap lists, by the names that WordPress and its plugins give them: "post_tag-sitemap2.xml", "wp-sitemap-taxonomies-category-1.xml". */
export function kindOf(sitemap: string): string {
  const name = sitemap.split('/').pop()!.replace(/^wp-sitemap-(?:posts|taxonomies)-|^wp-sitemap-/, '').replace(/[-_]?sitemap\d*(?=\.|$)|-\d+(?=\.)|\.xml.*$/g, '');
  const kinds: Record<string, string> = { post: 'articles', page: 'pages', category: 'categories', post_tag: 'tags', tag: 'tags', author: 'authors', users: 'authors', user: 'authors', attachment: 'attachments', product: 'products' };
  return kinds[name] ?? name;
}

/** The sitemap files of a website, from its robots.txt or at the usual names, without the ones that only list others: `maps` are still to be opened. `unread`: those that were there and could not be read. */
export async function sitemapsOf(visits: Visits, home: string): Promise<{ maps: string[]; pages: string[]; read: string[]; unread: string[] }> {
  const root = new URL(home).origin;
  const robots = await visits.get(`${root}/robots.txt`);
  const named = robots.status === 200 ? [...new Set([...textIn(robots).matchAll(/^[ \t]*sitemap:[ \t]*(\S+)/gim)].map((m) => m[1]!).filter((x) => /^https?:/.test(x)))].slice(0, MAPS) : [];
  const read: string[] = [], unread: string[] = [], out: Sitemap = { maps: [], pages: [] };
  const open = async (address: string): Promise<boolean> => {
    if (read.includes(address)) return true;
    const a = await visits.get(address), map = a.status === 200 ? readSitemap(textIn(a)) : undefined;
    // At the usual names a website may show any page of its own.
    if (a.tries && unreadFor(a, map) && (a.status !== 200 || named.includes(address))) unread.push(address);
    if (!map || (!map.maps.length && !map.pages.length)) return false;
    read.push(address);
    for (const x of map.maps) out.maps.push(x);
    for (const x of map.pages) out.pages.push(x);
    return true;
  };
  for (const [i, x] of named.entries()) if (i < FIRST && out.pages.length < PER_MAP) await open(x); else out.maps.push(x);
  if (!read.length) for (const name of ['sitemap_index.xml', 'wp-sitemap.xml', 'sitemap.xml']) if (await open(`${home}/${name}`)) break;
  return { maps: [...new Set(out.maps)].filter((x) => !read.includes(x)).slice(0, MAPS), pages: out.pages, read, unread: unread.filter((x) => named.includes(x) || !read.length) };
}
