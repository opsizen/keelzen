// How an old blog is built: under which addresses its articles, categories, tags and authors are, which page lists the articles, and how many. What
// neither its API nor a file says is read from its sitemaps and public pages.
import { sayCall } from '../core/calls.js';
import { fail } from '../core/errors.js';
import { withoutPasswords } from '../core/net.js';
import { slugStr } from '../core/schema.js';
import { closedPath } from '../core/urls.js';
import { slugify } from '../core/util.js';
import { headOf, linksOn, type PageHead } from './page.js';
import { kindOf, readSitemap, sitemapsOf } from './sitemaps.js';
import { pathOn, reasonFor, textIn, type Visits } from './visits.js';
import type { OldBlog, Term } from './wordpress.js';

/** Addresses of the old blog as patterns ("/blog/{slug}"), for the kinds whose addresses have one beginning. */
export interface Plan {
  /** The page with the list of articles, "/" for the home page. */
  list?: string;
  /** Nobody has seen the articles on that page: it is the only empty one. */
  guessed?: boolean;
  perPage?: number;
  article?: string;
  category: string;
  tag: string;
  author: string;
  feed?: string;
  /** Addresses of the sitemap files, whose readers find the new one in their place. */
  sitemaps: string[];
  /** The code with which the owner has shown Google that the website is theirs. */
  google?: string;
  /** The old website keeps all search engines away; then "noindex" of an article says nothing about it. */
  hidden?: boolean;
  /** Only the public pages say what the articles tell search engines. */
  heads?: boolean;
}

/** Beginnings of the addresses and how many have each, the most frequent first. */
export function foldersOf(paths: string[]): [folder: string, n: number][] {
  const n = new Map<string, number>();
  for (const p of paths) { const folder = p.replace(/\/[^/]*$/, ''); n.set(folder, (n.get(folder) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1]);
}
/** Of old addresses the first that no page can have: between its slashes stand nothing but a to z, digits and hyphens. An article keeps every letter. */
export const noPage = (paths: string[]): string | undefined => paths.find((p) => !p.includes('?') && !p.split('/').slice(1).every((x) => slugStr.safeParse(x).success));
/** How the pages of the old website that are still needed come here: with their addresses, and where a page cannot have it, like /会社概要 or /prices.html, with another to which the old one leads. */
export function makePages(paths: string[]): string {
  const other = noPage(paths), same = paths.find((p) => p !== '/' && !p.includes('?') && !noPage([p])), slug = (p: string) => slugify(p.split('/').pop()!.replace(/\.\w+$/, '')) || 'its-name', make = (p: string) => sayCall('pages.create', { slug: slug(p), title: '…' });
  return [`Make those that people still need${same ? ` with the same address: ${make(same)}${same.lastIndexOf('/') ? ', and "parent" with the page above it' : ''}` : ''}.`,
    ...(other ? [`A page has only a to z, digits and hyphens in its address: give one like ${other} another, and lead the old one there: ${make(other)}, ${sayCall('redirects.set', { from: other, to: `/${slug(other)}` })}.`] : [])].join(' ');
}
/** A url of an item type: Latin letters, because types take no others. */
const urlOf = (folder: string | undefined): string | undefined => (folder !== undefined && /^(?:\/[a-z0-9-]+)*$/.test(folder) ? `${folder}/{slug}` : undefined);

/** Terms by their slugs. Asked for once more for each of some thousand tags. */
const named = new WeakMap<Term[], Map<string, Term>>();
const slugsOf = (terms: Term[]): Map<string, Term> => { const out = named.get(terms) ?? new Map(terms.map((t) => [t.slug, t])); named.set(terms, out); return out; };
/** A term and those above it, the nearest first. An address with fifty folders is none. */
function chainOf(t: Term, bySlug: Map<string, Term>): Term[] {
  const out = [t];
  for (let up = bySlug.get(t.parent ?? ''); up && !out.includes(up) && out.length < 50; up = bySlug.get(up.parent ?? '')) out.push(up);
  return out;
}
/** What stands before the names of terms: "/category" for "/category/guides/web" of "web" in "guides". */
function termsFolder(terms: Term[]): string | undefined {
  const bySlug = slugsOf(terms);
  return foldersOf(terms.flatMap((t) => {
    let path = t.path;
    for (const [i, x] of chainOf(t, bySlug).entries()) if (path?.endsWith(`/${x.slug}`)) path = path.slice(0, -x.slug.length - 1); else if (!i) path = undefined;
    return path === undefined ? [] : [`${path}/x`];
  }))[0]?.[0];
}
/**
 * What WordPress puts before all that belongs to the blog, "/blog" for articles at "/blog/first-steps": the lists of its authors, years and months have it too, and those of its
 * categories and tags while these have their usual names. Where no list shows it, the articles have it in common, before their dates and categories.
 */
export function frontOf({ home, newest, categories, tags, people }: Pick<OldBlog, 'home' | 'newest' | 'categories' | 'tags' | 'people'>): string {
  const [seen] = foldersOf([...categories, ...tags, ...people].flatMap(({ path }) => { const at = /^(.*?)\/(?:category|tag|author)\/./.exec(path ?? '')?.[1]; return at === undefined ? [] : [`${at}/x`]; }));
  if (seen) return seen[0];
  const all = newest.map((p) => p.split('/').slice(1, -1)), some = all[0] ?? [], names = new Set(categories.map((t) => t.slug));
  let n = pathOn(home, home)!.split('/').filter((x) => x).length;
  while (n < some.length && !/^\d+$/.test(some[n]!) && !names.has(some[n]!) && all.every((x) => x[n] === some[n])) n++;
  return some.slice(0, n).map((x) => `/${x}`).join('');
}
/** The address of a term where nobody says it: WordPress puts those above it before its name. */
export const termPath = (t: Term, terms: Term[], url: string): string => t.path ?? url.replace('{slug}', () => chainOf(t, slugsOf(terms)).map((x) => x.slug).reverse().join('/'));

/** Terms with the addresses that a sitemap lists. A category without an article of its own stands only there. */
function placed(terms: Term[], paths: string[]): Term[] {
  const out = new Map(terms.map((t) => [t.slug, { ...t }])), own = new Set(paths.map((p) => p.split('/').pop()!));
  for (const path of paths) {
    const [up, slug] = path.split('/').slice(-2) as [string, string], t = out.get(slug) ?? { slug };
    out.set(slug, t);
    t.path ??= path;
    if (up !== slug && own.has(up)) t.parent ??= up;
  }
  return [...out.values()];
}

/**
 * Those for which nobody says an address now, as the import before knew them (`before`): with that address, and below the ones that stood above them. One that stands below
 * another now has moved.
 */
function asBefore(terms: Term[], before: Term[]): Term[] {
  const was = slugsOf(before), out = new Map(terms.map((t) => [t.slug, t]));
  // Those above that are added here have their turn too.
  for (const t of out.values()) {
    const had = was.get(t.slug), above = was.get(had?.parent ?? '');
    if (!had || t.path || (t.parent && t.parent !== had.parent)) continue;
    if (had.path) t.path = had.path;
    if (above) { t.parent = above.slug; if (!out.has(above.slug)) out.set(above.slug, { ...above }); }
  }
  return [...out.values()];
}

/** How many of the newest articles a page lists: those without a gap from the newest on. Some also stand beside other pages. */
function listedOn(html: string, path: string, blog: OldBlog): number {
  const links = new Set(linksOn(html, blog.home).map((l) => l.path)), gap = blog.newest.findIndex((x) => !links.has(x)), count = gap < 0 ? blog.newest.length : gap;
  return count === blog.articles || [...links].some((x) => x?.startsWith(`${path === '/' ? '' : path}/page/`)) ? count : 0;
}

/** So many addresses of categories, tags and authors are looked at. */
const TERMS = 100_000;
/**
 * Looks at the sitemaps and at some public pages. `front`: the home page. `list`: the page with the articles, when somebody has said it. What the
 * sitemaps know about categories and tags goes into `blog`. `before`: what the import before this one knew. That stays where nobody says it now: the old website can be gone
 * by now, or its domain leads here, and a file does not have these addresses.
 */
export async function planOf(visits: Visits, blog: OldBlog, front: { head?: PageHead; html?: string }, list?: string, before?: { blog: OldBlog; plan: Plan }): Promise<Plan> {
  if (list) list = pathOn(blog.home, list) ?? fail('invalid_input', `"${withoutPasswords(list, true)}" is not on ${blog.home}.`, 'Send the address of the page as it stands there, like "/articles".', 'list');
  const maps = await sitemapsOf(visits, blog.home), { head } = front, base = pathOn(blog.home, blog.home) ?? '/';
  let known = 0;
  const inMaps = async (kind: string) => (await visits.each(maps.maps.filter((x) => kindOf(x) === kind), async (x) => {
    const a = known < TERMS ? await visits.get(x) : undefined, paths = ((a?.status === 200 && readSitemap(textIn(a))?.pages) || []).flatMap((page) => pathOn(blog.home, page) ?? []);
    known += paths.length;
    return paths;
  })).flatMap((x) => x ?? []);
  for (const [kind, key] of [['categories', 'categories'], ['tags', 'tags']] as const) if (blog[key].some((t) => !t.path)) blog[key] = asBefore(placed(blog[key], await inMaps(kind)), before?.blog[key] ?? []);
  const authors = blog.people.flatMap((p) => p.path ?? []);
  if (!authors.length && blog.people.length) authors.push(...await inMaps('authors'));

  const [folder, n] = foldersOf(blog.newest)[0] ?? ['', 0], some = (paths: string[]) => foldersOf(paths)[0]?.[0], usual = (word: string) => urlOf(`${frontOf(blog)}/${word}`) ?? `/${word}/{slug}`, was = before?.plan;
  const plan: Plan = {
    sitemaps: maps.read.length || !was ? [...maps.read, ...maps.maps].slice(0, 1000).flatMap((x) => pathOn(blog.home, x) ?? []) : was.sitemaps,
    // A month in which all of them were written is no folder for the next one.
    ...(n && n >= blog.newest.length * 0.9 && !/\/\d{4}(?:\/\d\d){0,2}$/.test(folder) ? { article: urlOf(folder) } : {}),
    category: urlOf(termsFolder(blog.categories)) ?? was?.category ?? usual('category'), tag: urlOf(termsFolder(blog.tags)) ?? was?.tag ?? usual('tag'), author: urlOf(some(authors)) ?? was?.author ?? usual('author'),
    ...(!head && was ? { google: was.google, hidden: was.hidden, feed: was.feed } : { ...(head?.google ? { google: head.google } : {}), ...(head?.noindex ? { hidden: true } : {}), ...(head?.feed ? { feed: pathOn(blog.home, head.feed) } : {}) }),
  };

  const titles = [head?.title];
  /** `sure`: the old website says itself that something is there. */
  const page = async (path: string, sure = false): Promise<{ html?: string; none: boolean }> => {
    const a = await visits.page(writtenOn(blog, path)), html = a.status === 200 ? textIn(a) : undefined, none = a.status === 404 || a.status === 410;
    if (html) titles.push(headOf(html).title); else if ((sure || !none) && !visits.gone) (blog.unread ??= []).push([path, reasonFor(a)]);
    return { html, none };
  };
  const empty = blog.pages.filter((p) => p.empty).map((p) => p.path);
  const named = blog.pages.find((p) => p.id === blog.listPage)?.path, maybe = list ? [list] : [named, base, folder || undefined, ...empty].filter((x): x is string => x !== undefined);
  let seen = false;
  for (const path of [...new Set(maybe)].slice(0, 6)) {
    const html = path === base && front.html ? front.html : (await page(path)).html;
    seen ||= !!html;
    const count = html ? listedOn(html, path, blog) : 0;
    if (count < Math.min(3, blog.articles)) continue;
    // An article beside the list can be the next in it. The second page shows where that one begins.
    const first = new Set(linksOn(html!, blog.home).map((l) => l.path)), next = count < blog.articles ? (await page(`${path === '/' ? '' : path}/page/2`)).html : undefined;
    const there = next ? new Set(linksOn(next, blog.home).map((l) => l.path)) : undefined, second = there ? blog.newest.findIndex((x) => there.has(x) && !first.has(x)) : -1;
    // One that stands on both pages, there in the list and here beside it, does not show it. But a full second page ends at twice as many.
    const end = second < 0 ? 0 : blog.newest.findIndex((x, i) => i > second && !there!.has(x)), half = end / 2, full = half < second && blog.newest.slice(half, second).every((x) => there!.has(x));
    Object.assign(plan, { list: path, perPage: end > 0 && Number.isInteger(half) && full ? half : second > 0 ? second : count });
    break;
  }
  // WordPress says itself which page it is, also where nobody sees that page any more, or its articles come with a script.
  const there = list ?? named ?? was?.list ?? (seen ? undefined : empty.length === 1 ? empty[0] : undefined);
  if (!plan.list && there !== undefined) Object.assign(plan, { list: there, ...(list || named || (was?.list && !was.guessed) ? {} : { guessed: true }) });
  plan.perPage ||= blog.perPage || was?.perPage;
  // Without a program that cares for search engines a page says no more than its title. Where that page keeps itself closed, or does not even say its address as WordPress makes
  // it do, nobody knows, and each article has to say it.
  // Where none of the newest is at its address, like on a copy that has lost these, the others are not either.
  if (!blog.heads && !visits.gone) for (const path of blog.newest.slice(0, 3)) {
    const { html, none } = await page(path, true);
    const said = html && headOf(html);
    if (said ? said.cared || !said.canonical : !none) plan.heads = true;
    if (!none) break;
  }
  const sign = titles.flatMap((t) => signIn(t, blog.name) ?? [])[0];
  if (sign) blog.sign = sign;
  return plan;
}
/** The sign beside the name of the website in the title of a page: "Bikes | Example", "Example – Bikes". */
function signIn(title: string | undefined, name: string): string | undefined {
  const [before, after] = name && title?.includes(name) ? title.split(name) : [];
  return (/\s([^\p{L}\p{N}\s]{1,2})\s*$/u.exec(before ?? '') ?? /^\s*([^\p{L}\p{N}\s]{1,2})\s/u.exec(after ?? ''))?.[1];
}

/** An address of the old website as it writes them itself, so that it does not lead on. */
export const writtenOn = (blog: Pick<OldBlog, 'home' | 'slash'>, path: string): string => `${new URL(blog.home).origin}${encodeURI(closedPath(path, blog.slash))}`;
