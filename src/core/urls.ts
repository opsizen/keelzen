// URL table of a site view: path ↔ route, locale prefixes, translation alternates, redirects and automatic 301s.
// Rules: the default locale has no prefix ("/about"); other locales are prefixed ("/vi/about", locale home "/vi").
// No trailing slash except "/". Routes always win over redirects.
import { fail } from './errors.js';
import type { Entry, ItemType, Page, Redirect } from './schema.js';
import type { SiteData } from './site.js';

export type RouteKind = 'page' | 'entry';
export interface Route { kind: RouteKind; id: string; locale: string; path: string; group: string; title: string }

export const localePrefix = (locale: string, def: string) => (locale === def ? '' : '/' + locale);

/** Normalize a request path: decode-safe, collapse slashes, drop the trailing slash (except "/"). */
export function normPath(p: string): string {
  let s = p.split('?')[0]!.split('#')[0]!.replace(/\/{2,}/g, '/');
  if (!s.startsWith('/')) s = '/' + s;
  if (s.length > 1) s = s.replace(/\/+$/, '');
  return s || '/';
}

const climbs = (p: string) => p.split('/').some((seg) => seg === '.' || seg === '..');
/** A path is safe to route and to export as a file. */
export const safePath = (p: string) => /^\/[\p{L}\p{N}._~\-/]*$/u.test(p) && !climbs(p);

/** A path as a request has it (http/app.ts), so "/old%20price.html" and "/old price.html" are the same. */
function readablePath(p: string): string {
  const s = normPath(p);
  try { return decodeURI(s); } catch { return s; }
}
/** An address of a former website can also have a space and what else stands in file names, like "/menu (1).pdf". */
export const formerPath = (p: string) => /^\/[\p{L}\p{N}._~\-/ !$&'()+,;=@]*$/u.test(readablePath(p)) && !climbs(readablePath(p));
/** How the start of a redirect is stored: with "%20" for a space, which would end the address in the file _redirects of a static export. */
export const redirectStart = (p: string) => readablePath(p).replace(/ /g, '%20');

export function entryPath(t: ItemType, e: Pick<Entry, 'slug' | 'id' | 'locale'>, def: string): string | undefined {
  if (!t.url) return undefined;
  const p = t.url.replace(/\{slug\}/g, e.slug).replace(/\{id\}/g, e.id);
  return normPath(localePrefix(e.locale, def) + p);
}

const under = (base: string, rest: string) => (base === '/' ? '' : base) + rest;

/** Address of page `n` of a list on the page `base`: "/blog", "/blog/page/2". Paths, because the page cache and the static export go by path. */
export const pagedPath = (base: string, n: number) => (n === 1 ? base : under(base, `/page/${n}`));
export function parsePaged(path: string): { base: string; n: number } | undefined {
  const m = /^(.*)\/page\/([1-9]\d{0,6})$/.exec(path);
  return m && m[2] !== '1' ? { base: m[1] || '/', n: Number(m[2]) } : undefined;
}

/** RSS feed of the articles of one type in one language. `page`: the blog page. */
export interface Feed { type: string; locale: string; path: string; page?: Route }

/** The path that the entry pages of a type are under: "/blog/{slug}" → "/blog". */
const pathAbove = (t: ItemType, locale: string, def: string) => (t.url ? normPath(localePrefix(locale, def) + t.url.split('{')[0]!.replace(/[^/]*$/, '')) : undefined);

/** The page that shows the blog in a language: the one at the blog path, or the translation of the one in the default language. */
export function blogRoute(table: UrlTable, t: ItemType, locale: string): Route | undefined {
  const at = (L: string) => {
    const r = table.byPath.get(pathAbove(t, L, table.defaultLocale) ?? '');
    return r?.kind === 'page' ? r : undefined;
  };
  const main = at(table.defaultLocale);
  return at(locale) ?? (main && table.alternates(main).find((r) => r.locale === locale));
}

export class UrlTable {
  readonly byPath = new Map<string, Route>();
  /** Feeds by path ("/blog/feed.xml"). */
  readonly feeds = new Map<string, Feed>();
  readonly byKey = new Map<string, string>();
  readonly redirects = new Map<string, Redirect>();
  readonly byGroup = new Map<string, Route[]>();
  readonly defaultLocale: string;

  constructor(defaultLocale: string) {
    this.defaultLocale = defaultLocale;
  }
  add(r: Route): void {
    if (this.byPath.has(r.path)) return; // first wins; validate reports duplicates
    this.byPath.set(r.path, r);
    this.byKey.set(`${r.kind}:${r.id}`, r.path);
    const g = this.byGroup.get(`${r.kind}:${r.group}`) ?? [];
    g.push(r);
    this.byGroup.set(`${r.kind}:${r.group}`, g);
  }
  pathOf(kind: RouteKind, id: string): string | undefined {
    return this.byKey.get(`${kind}:${id}`);
  }
  route(path: string): Route | undefined {
    return this.byPath.get(normPath(path));
  }
  /** Translations of a route (including itself), default locale first. */
  alternates(r: Route): Route[] {
    return [...(this.byGroup.get(`${r.kind}:${r.group}`) ?? [r])].sort((a, b) => (a.locale === this.defaultLocale ? -1 : b.locale === this.defaultLocale ? 1 : a.locale.localeCompare(b.locale)));
  }
  /** Where a non-route path redirects to, if anywhere. */
  redirectOf(path: string): Redirect | undefined {
    const p = normPath(path);
    if (this.byPath.has(p)) return undefined;
    return this.redirects.get(readablePath(p));
  }
  routes(): Route[] {
    return [...this.byPath.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }
}

/** Whether the parents of a page lead back to it. Such pages have no address. */
export function inLoop(id: string, parentOf: (id: string) => string | undefined): boolean {
  const seen = new Set<string>();
  for (let at = parentOf(id); at !== undefined && !seen.has(at); at = parentOf(at)) {
    if (at === id) return true;
    seen.add(at);
  }
  return false;
}

function pagePath(p: Page, all: Map<string, Page>, def: string): string | undefined {
  const parts: string[] = [];
  let cur: Page | undefined = p;
  for (let depth = 0; cur; depth++) {
    if (depth > 8) return undefined; // cycle or too deep
    if (cur.slug) parts.unshift(cur.slug);
    cur = cur.parent ? all.get(cur.parent) : undefined;
  }
  return normPath(localePrefix(p.locale, def) + '/' + parts.join('/'));
}

/**
 * Starts of the addresses that belong to the server (http/app.ts, http/oauth.ts), and what for: pages and redirects cannot have them. The
 * rest of /.well-known/ is free for redirects, like that of /.well-known/change-password.
 */
export const SERVER_PATHS: Record<string, string> = {
  _kz: 'files, forms, previews and the sign-in of apps', admin: 'the admin', api: 'the commands over HTTP', healthz: 'the health check', mcp: 'the MCP address of AI agents',
  media: 'pictures and files', 'llms.txt': 'the summary for AI agents', 'robots.txt': 'the rules for search engines', 'sitemap.xml': 'the sitemap',
  '.well-known/oauth-authorization-server': 'the sign-in of apps', '.well-known/oauth-protected-resource': 'the sign-in of apps',
};
/** What the server uses this address for, "/admin/new" like "/admin"; undefined when a page can have it. */
export const serverUse = (path: string): string | undefined => {
  const parts = normPath(path).split('/').slice(1);
  const start = parts[0] === '.well-known' ? parts.slice(0, 2).join('/') : parts[0]!;
  return Object.hasOwn(SERVER_PATHS, start) ? `/${start} is for ${SERVER_PATHS[start]}` : undefined;
};

/** What the addresses of a site depend on. */
export type Addressed = Pick<SiteData, 'settings' | 'pages' | 'entries' | 'types'>;

/** The route of every page and entry, first the one that gets the address when several have the same. */
export function routesOf(data: Addressed, opts: { drafts?: boolean } = {}): Route[] {
  const def = data.settings.defaultLocale;
  const locales = new Set(data.settings.locales);
  const out: Route[] = [];
  const live = (s: string) => opts.drafts || s === 'published';
  const pages = data.pages.filter((p) => live(p.status) && locales.has(p.locale));
  const byId = new Map(pages.map((p) => [p.id, p]));
  // Home pages first so "/" and "/vi" are stable.
  const homeRank = (p: Page) => (!p.slug && !p.parent ? 0 : 1);
  const ordered = [...pages].sort((a, b) => homeRank(a) - homeRank(b) || a.order - b.order || a.id.localeCompare(b.id));
  for (const p of ordered) {
    const path = pagePath(p, byId, def);
    if (path && safePath(path)) out.push({ kind: 'page', id: p.id, locale: p.locale, path, group: p.group, title: p.title });
  }
  for (const e of data.entries) {
    if (!live(e.status) || !locales.has(e.locale)) continue;
    const t = data.types.get(e.type);
    const path = t ? entryPath(t, e, def) : undefined;
    if (path && safePath(path)) out.push({ kind: 'entry', id: e.id, locale: e.locale, path, group: e.group, title: e.title });
  }
  return out;
}

/** Pages and entries that cannot be opened because another one (`by`) has the same address. */
export function hiddenRoutes(data: Addressed, opts: { drafts?: boolean } = {}): { route: Route; by: Route }[] {
  const first = new Map<string, Route>();
  return routesOf(data, opts).flatMap((route) => {
    const by = first.get(route.path);
    if (!by) first.set(route.path, route);
    return by ? [{ route, by }] : [];
  });
}

/** The call that gives a page or entry another address; none for a home page, and for an entry whose address is made of its id. */
function moveCall(data: Addressed, r: Route): string | undefined {
  const can = r.kind === 'page' ? data.pages.find((p) => p.id === r.id)?.slug : data.types.get(data.entries.find((e) => e.id === r.id)?.type ?? '')?.url?.includes('{slug}');
  return can ? `${r.kind === 'page' ? 'pages' : 'entries'}.update {"id":"${r.id}","slug":"…"}` : undefined;
}

/** The data of an error about an address in use: which page or entry has it. */
export interface AddressHolder { kind: RouteKind; id: string; title: string }

/**
 * Refuse a change after which a page or entry, drafts too, has the address of another one or of the server: it could not be opened. Those
 * that had such an address before the change may go on, so that such a site can still be edited; validate names them.
 */
export function checkAddresses(before: Addressed, after: Addressed, field?: string): void {
  const was = new Map(routesOf(before, { drafts: true }).map((r) => [`${r.kind}:${r.id}`, r.path]));
  const oldPath = (r: Route) => was.get(`${r.kind}:${r.id}`);
  for (const [id, { url }] of after.types) if (url && serverUse(url) && before.types.get(id)?.url !== url)
    fail('address_reserved', `Entries of the item type "${id}" cannot have pages at ${url}: ${serverUse(url)}.`, 'Choose another url, like "/services/{slug}".', 'def.url');
  const lost = routesOf(after, { drafts: true }).find((r) => serverUse(r.path) && oldPath(r) !== r.path);
  if (lost) fail('address_reserved', `The ${lost.kind} "${lost.id}" ("${lost.title}") cannot have the address ${lost.path}: ${serverUse(lost.path)}.`, 'Choose another slug.', field, { path: lost.path });
  const clash = hiddenRoutes(after, { drafts: true }).find(({ route, by }) => oldPath(route) === undefined || oldPath(route) !== oldPath(by));
  if (!clash) return;
  const [comes, there] = oldPath(clash.route) === clash.route.path ? [clash.by, clash.route] : [clash.route, clash.by];
  const move = moveCall(after, there);
  fail('address_taken', `The address ${there.path} is in use by the ${there.kind} "${there.id}" ("${there.title}"); the ${comes.kind} "${comes.id}" ("${comes.title}") cannot have it too.`,
    `Choose another address${move ? `, or give the ${there.kind} "${there.id}" another one first: ${move}` : ''}.`, field, { path: there.path, holder: { kind: there.kind, id: there.id, title: there.title } satisfies AddressHolder });
}

/** For validate: what to change when two of the site have one address already. */
export const separateFix = (data: Addressed, { route, by }: { route: Route; by: Route }): string =>
  `Give one of them another address (${[route, by].flatMap((r) => moveCall(data, r) ?? []).join(' or ') || 'the url of an item type changes with types.set'}), or delete the one that is not needed.`;

/** Build the URL table. `drafts`: include draft-status pages and entries (preview). */
export function buildUrlTable(data: SiteData, opts: { drafts?: boolean } = {}): UrlTable {
  const def = data.settings.defaultLocale;
  const locales = new Set(data.settings.locales);
  const table = new UrlTable(def);
  for (const r of routesOf(data, opts)) table.add(r);
  for (const [type, t] of data.types) {
    if (t.kind !== 'article' || !t.url) continue;
    for (const locale of locales) {
      const page = blogRoute(table, t, locale);
      const path = under(pathAbove(t, locale, def)!, '/feed.xml');
      const any = page ?? data.entries.find((e) => e.type === type && e.locale === locale && table.pathOf('entry', e.id));
      if (any && !table.feeds.has(path)) table.feeds.set(path, { type, locale, path, ...(page ? { page } : {}) });
    }
  }
  for (const r of data.redirects) table.redirects.set(readablePath(r.from), r);
  return table;
}

/**
 * Automatic 301s for a publish: every route whose path changed between the previous published table and the next one
 * gets old → new, unless the old path is still a route. Existing redirects pointing at an old path are repointed (no chains).
 */
export function autoRedirects(prev: UrlTable | undefined, next: UrlTable, existing: Redirect[]): Redirect[] {
  if (!prev) return [];
  const out = new Map<string, Redirect>();
  const moved = new Map<string, string>();
  for (const [key, oldPath] of prev.byKey) {
    const newPath = next.byKey.get(key);
    if (!newPath || newPath === oldPath || next.byPath.has(oldPath)) continue;
    moved.set(oldPath, newPath);
    out.set(oldPath, { from: oldPath, to: newPath, code: 301, auto: true });
  }
  for (const r of existing) {
    const to = moved.get(normPath(r.to));
    if (to && to !== normPath(r.from)) out.set(r.from, { ...r, to });
  }
  return [...out.values()];
}
