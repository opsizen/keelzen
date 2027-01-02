// URL table of a site view: path ↔ route, locale prefixes, translation alternates, redirects and automatic 301s.
// Rules: the default locale has no prefix ("/about"); other locales are prefixed ("/vi/about", locale home "/vi").
// Inside the code a path has the letters as they are read and no slash at its end, except "/"; writtenPath makes the address that visitors get.
// Routes always win over redirects.
import { sayCall } from './calls.js';
import { fail } from './errors.js';
import { isMediaAddress } from './media.js';
import type { Entry, EntryOutline, ItemType, MenuItem, Page, Redirect, Settings } from './schema.js';
import type { SiteData } from './site.js';
import { sameJson } from './util.js';

export type RouteKind = 'page' | 'entry';
/** What stands at an address. "item": an entry that is no part of a blog, like a service. */
export type Part = 'page' | 'article' | 'category' | 'tag' | 'author' | 'item';
/** `names`: what the last part of an address says that stands for it (UrlTable.near). */
export interface Route { kind: RouteKind; is: Part; id: string; locale: string; path: string; group: string; title: string; names: string[] }
/**
 * A page or an entry by one of its names, or, without a `page`, an article of a former website that is not here. `at`: its address. `was`: 0 for a name that it has here today, 1 for the one
 * that such an article had there, 2 for one before that; `path` is then the address from which a redirect leads to it.
 */
interface Named { page?: Route; at: string; path: string; was: 0 | 1 | 2 }

export const localePrefix = (locale: string, def: string) => (locale === def ? '' : '/' + locale);

/** Normalize a request path: decode-safe, collapse slashes, drop the trailing slash (except "/"). */
export function normPath(p: string): string {
  let s = p.split('?')[0]!.split('#')[0]!.replace(/\/{2,}/g, '/');
  if (!s.startsWith('/')) s = '/' + s;
  if (s.length > 1) s = s.replace(/\/+$/, '');
  return s || '/';
}

const climbs = (p: string) => p.split('/').some((seg) => seg === '.' || seg === '..');
/** What stands in an address: letters and digits of every script with their signs, "【初心者】" too, which former websites have there; of ASCII only what no address has to write as a percent code. */
const PLAIN = String.raw`[\p{L}\p{M}\p{N}\u200c\u200d._~\-/]|(?![\0-\x7f])[\p{P}\p{S}]`;
const SAFE = new RegExp(`^/(?:${PLAIN})*$`, 'u'), FORMER = new RegExp(`^/(?:${PLAIN}|[ !$&'()+,;=@])*$`, 'u');
/** A path is safe to route and to export as a file. */
export const safePath = (p: string) => SAFE.test(p) && !climbs(p);

/** Text without percent codes. "%25" stays one: what stands behind the sign % would else become a code that nobody wrote. */
export const readable = (s: string): string => { try { return decodeURI(s.replace(/%25/g, '%2525')).normalize('NFC'); } catch { return s; } };
/** A path from outside as the code has it, so "/old%20price.html/" and "/old price.html" are the same. */
export const readablePath = (p: string): string => readable(normPath(p));
/** Text of an address with a percent code for each sign that needs one, like "é" or "ガ"; codes that are there stay. "\" too: browsers take it for a slash. */
export const percentCoded = (s: string): string => s.replace(/\p{Cs}/gu, '\ufffd').replace(/[^!#-;=?-\[\]_a-z~]+/gu, encodeURIComponent);
/** A file has its ending as the last thing of its address, like /blog/feed.xml or /prices.html, and no slash behind it. "version-2.0" is none. */
const isFile = (path: string) => /\.(?=\d*[a-z])[a-z\d]{1,8}$/i.test(path);
/** A path of the code as people read it: with a slash at its end where the site has it there (settings.trailingSlash). */
export const closedPath = (path: string, slash?: boolean): string => (slash && path.length > 1 && !isFile(path) ? `${path}/` : path);
/** The way out of every address: a path of the code as visitors and machines get it, closed like that and with percent codes. */
export const writtenPath = (path: string, slash?: boolean): string => percentCoded(closedPath(path, slash));
/** An address with more behind its "?": after what is there already, and before the "#". */
export const withQuery = (to: string, more: string): string => (more ? to.replace(/^([^?#]*)(\?[^#]*)?/, (_, path: string, query?: string) => `${path}${query ? `${query}&` : '?'}${more}`) : to);
/** Whether a request asks for a path in just this written form. */
export const askedAs = (asked: string, written: string): boolean => percentCoded(readable(asked.split('?')[0]!)) === written;

/** "index.php" in the middle of an address or at its end: a WordPress whose server cannot do without it answers there as at the address without it. */
const INDEX = /\/index\.php(?=\/|$)/i;
/**
 * A short address of WordPress, which its links in emails and on other websites have, as it is stored: "/?p=14907" for an article, page_id for a page, cat for a
 * category, "/?feed=rss2" for the feed in which somebody reads the blog, and "/blog/?p=14907" where the blog stands in a folder. "/index.php?p=14907" is the same one.
 * undefined for any other.
 */
export const shortAddress = (p: string): string | undefined => { const [, folder, id] = /^([^?#]*)(\?(?:(?:p|page_id|cat)=\d{1,19}|feed=(?:rss2?|atom|rdf|feed)))$/.exec(p) ?? []; return id && readablePath(folder!.replace(INDEX, '')).replace(/\/?$/, '/') + id; };
/** The start of a redirect as it is looked up. */
const startOf = (from: string) => shortAddress(from) ?? readablePath(from);
/** Whether an automatic redirect leads to itself: its page is back at that address, and the redirect only remembers whose it was. Nobody needs to see it. */
export const isBack = (r: Redirect): boolean => r.auto && startOf(r.to) === startOf(r.from);
/** An address of a former website can also have a space and what else stands in file names, like "/menu (1).pdf", or be a whole folder, "/old/*", or a short address. */
export const formerPath = (p: string) => { const at = startOf(p).split('?')[0]!; return FORMER.test(at.replace(/\/\*$/, '/')) && !climbs(at); };
/**
 * The names under which a picture of a former website can be here. WordPress keeps copies beside it, photo-300x200.jpg for a smaller place and photo-scaled.jpg or
 * photo-rotated.jpg in place of the photo, and plugins one that loads faster, photo.webp; the sizes and kinds of a picture are made here, so the picture itself is meant.
 */
function pictureNames(name: string): string[] {
  const plain = name.replace(/(?:-\d+x\d+|-scaled|-rotated)(?=\.\w+$)/, ''), kinds = /\.(?:webp|avif)$/.test(plain) ? ['jpg', 'png', 'jpeg', 'gif'] : [];
  return [name, plain, ...['-scaled', '-rotated'].map((x) => plain.replace(/(?=\.\w+$)/, x)), ...kinds.map((x) => plain.replace(/\w+$/, x))];
}
/**
 * What WordPress puts behind the address of a page for its feed, for other websites that show it (embed), for phones (amp), for notes from other blogs (trackback) and for
 * more of its comments or its list; ":n" is a number.
 */
export const ENDINGS = ['feed', 'embed', 'amp', 'trackback', 'comment-page-:n', 'page/:n'];
const ENDING = new RegExp(`/(?:${ENDINGS.join('|').replace(/:n/g, '\\d+')})$`, 'i');
/** Whether WordPress has one of the ENDINGS there, and no article of that name: "/2018/09/feed" is the feed of a month. */
export const isEnding = (path: string): boolean => ENDING.test(path);
/** How the start of a redirect is stored: with "%20" for a space, which would end the address in the file _redirects of a static export. */
export const redirectStart = (p: string) => startOf(p).replace(/ /g, '%20');

/** An entry has a page when its type has an address for it, or a template and the entry an address of its own. */
export function entryPath(t: ItemType, e: Pick<Entry, 'slug' | 'id' | 'locale' | 'path'>, def: string): string | undefined {
  if (e.path && (t.url || t.template)) return e.path;
  if (!t.url) return undefined;
  const p = t.url.replace(/\{slug\}/g, e.slug).replace(/\{id\}/g, e.id);
  return normPath(localePrefix(e.locale, def) + p);
}

/** The address of an article below its date, "/2018/09/first-steps". WordPress has nothing else there. */
const DATED = /\/(?:19|20)\d\d(?:\/\d\d){0,2}\/[^/]+$/;

const under = (base: string, rest: string) => (base === '/' ? '' : base) + rest;
const lastPart = (path: string) => path.slice(path.lastIndexOf('/') + 1);
/** The names in the last part of an address: as it stands there, and without the ".html" that a former website has behind each. The number of an article is none. */
export const namesIn = (path: string): string[] => { const last = lastPart(path), bare = last.replace(/\.(?:[sx]?html?|php\d?|aspx?|jsp)$/i, ''); return (bare === last ? [last] : [last, bare]).filter((x) => /\D/.test(x)); };
/** Whether the last part of an address can be the name of something; a number that can be a year, a month or a day is none. */
export const isName = (part: string): boolean => !/^(?:\d{0,2}|(?:19|20)\d\d)$/.test(part);

/** Address of page `n` of a list on the page `base`: "/blog", "/blog/page/2". Paths, because the page cache and the static export go by path. */
export const pagedPath = (base: string, n: number) => (n === 1 ? base : under(base, `/page/${n}`));
export function parsePaged(path: string): { base: string; n: number } | undefined {
  const m = /^(.*)\/page\/([1-9]\d{0,6})$/.exec(path);
  return m && m[2] !== '1' ? { base: m[1] || '/', n: Number(m[2]) } : undefined;
}

/**
 * An address of its own that an entry in `locale` is to have, as it is stored (Entry.path). `typed`: as visitors type it or as a browser copies
 * it, with percent codes and a slash at the end or without. Whether it is free is seen when the entry is written (checkAddresses).
 */
export function ownPath(typed: string, locale: string, { locales, defaultLocale }: Pick<Settings, 'locales' | 'defaultLocale'>): string {
  const path = readablePath(typed.trim());
  if (!typed.trim().startsWith('/') || /[?#]/.test(typed) || path === '/' || !safePath(path)) fail('bad_path', `"${typed}" cannot be the address of an entry.`, 'Send the part after the domain, with letters, digits, - _ . ~ and /, like "/guides/web/first-steps".', 'path');
  const list = /\/(page\/\d+|feed\.xml)$/.exec(path);
  if (list) fail('address_reserved', `An entry cannot have the address ${path}: ${list[1] === 'feed.xml' ? 'the feed of a blog' : 'a further page of a list'} has it.`, 'Choose another address.', 'path', { path });
  const own = localePrefix(locale, defaultLocale), other = locales.find((L) => L !== locale && L !== defaultLocale && `${path}/`.startsWith(`/${L}/`));
  if (own && !path.startsWith(`${own}/`)) fail('address_language', `An address in the language "${locale}" starts with ${own}/, and ${path} does not.`, `Send "${own}${path}".`, 'path', { path, starts: `${own}/` });
  if (!own && other) fail('address_language', `Addresses that start with /${other}/ are for the language "${other}", and this entry is in "${locale}".`, `Choose another address, or create the entry with "locale":"${other}".`, 'path', { path, starts: `/${other}/` });
  return path;
}

const MEDIA = '/media/';

/**
 * The page on which a buyer asks for the private links again (http/shop.ts). The long address is there in any case, so whatever Keelzen links itself uses that one, and so does a link that
 * somebody chooses in the admin. The easy one is for people, the same word in every language ("/de/my-downloads"). It is none of SERVER_PATHS: what the website has there wins (UrlTable.downloadsIn).
 */
export const DOWNLOADS = '/_kz/shop/downloads', MY_DOWNLOADS = '/my-downloads';
export const downloadsPath = (lang: string): string => `${DOWNLOADS}?${new URLSearchParams({ lang })}`;
/** The part of a query that names a language, like "lang=en"; '' without one. `rest`: what stands behind the path of an address, or the query alone. */
const languageIn = (rest: string): string => rest.split('#')[0]!.replace(/^\?/, '').split('&').find((x) => x.startsWith('lang=')) ?? '';
/** The long address for a link that leads to it, with the language `lang` when the link names none; undefined for any other. Without a language the page opens in that of the browser. */
const downloadsWith = ({ path, rest }: { path: string; rest: string }, lang: string): string | undefined =>
  (path === DOWNLOADS ? withQuery(DOWNLOADS + rest, languageIn(rest) ? '' : new URLSearchParams({ lang }).toString()) : undefined);
/** One of the two addresses of that page, with a query. */
const DOWNLOADS_ASKED = new RegExp(`^([^?#]*(?:${DOWNLOADS}|${MY_DOWNLOADS})/?)\\?([^#]*)`, 'i');
/**
 * The target of a redirect for somebody who comes with a query: that goes along, behind the one of the target. On the way to the page with the downloads a language that it names takes the place of
 * that of the target, because whoever wrote the link chose it for its readers.
 */
export const ledTo = (to: string, query: string): string =>
  withQuery(languageIn(query) ? to.replace(DOWNLOADS_ASKED, (_, path: string, own: string) => { const left = own.split('&').filter((x) => !x.startsWith('lang=')).join('&'); return left ? `${path}?${left}` : path; }) : to, query);

/**
 * What is stored for a link that somebody wrote with the easy address: `path`, the long one of that language, with everything that stands behind the easy one. A language that the link names takes the
 * place of that of `path`. One that the website does not have (`locales`) counts for nothing, as at the easy address itself.
 */
export function longDownloads(path: string, written: string, locales: readonly string[]): string {
  const [, query = '', anchor = ''] = /^[^?#]*(?:\?([^#]*))?(#.*)?$/s.exec(written) ?? [];
  return ledTo(path, query.split('&').filter((x) => !x.startsWith('lang=') || locales.includes(x.slice('lang='.length))).join('&')) + anchor;
}

/** What tells of a link that the pages of all languages share whether it is there for a language (UrlTable.targetIn). */
export interface Shared {
  /** The pages to which the same menu or component links in several languages (UrlTable.inSeveral). */
  several?: ReadonlySet<string>;
  /** The languages in which the link has a text of its own, another one than is shown here. */
  texts?: readonly string[];
}
/** The links of a menu, with those of its sub-items. */
export const menuLinks = (items: MenuItem[]): string[] => items.flatMap((it) => [...(it.href ? [it.href] : []), ...menuLinks(it.children ?? [])]);
/** A page or entry with its translations. */
const groupOf = (r: Pick<Route, 'kind' | 'group'>) => `${r.kind}:${r.group}`;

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

/**
 * What a request for a path without a page gets: another address, or the word that it is gone for good (410, no `to`). `rule`: the redirect that it came upon first;
 * without one the address itself has told which page is meant (UrlTable.near). `named`: only the last part of an address has told it, that of this one or, `after` the
 * redirect, that of the one to which it leads.
 */
export interface Hop { rule?: Redirect; named?: 'first' | 'after'; code: number; to?: string }

export class UrlTable {
  readonly byPath = new Map<string, Route>();
  /** Feeds by path ("/blog/feed.xml"). */
  readonly feeds = new Map<string, Feed>();
  readonly byKey = new Map<string, string>();
  /**
   * The same for what is written in languages that the site does not have, with the addresses that it would have. Nobody can open those: they lead to the translation in the
   * main language (near), and whatever names one of them still names its page when the language is back.
   */
  unseen?: UrlTable;
  readonly redirects = new Map<string, Redirect>();
  readonly byGroup = new Map<string, Route[]>();
  readonly defaultLocale: string;
  /** Whether the addresses of the site end with a slash (settings.trailingSlash). */
  readonly slash: boolean;
  /** The files of the site by the path below /media/. */
  readonly media: ReadonlyMap<string, unknown>;
  /** The main domain (settings.primaryDomain), with which somebody copies a link from the browser. */
  private readonly domain?: string;
  /** How many parts the start of the longest folder has that is redirected: "/old/*" has two, 0 without any. */
  private deepest = 0;
  /** The pages and entries by their names, made for the first address that is not found (named). */
  private names?: Map<string, Named[]>;
  private behind?: Set<string>;
  /** The folders in whose addresses categories, tags and authors stand: those of WordPress, which links from outside have, and those of the item types here. */
  readonly folders = new Map<string, Part>([['category', 'category'], ['tag', 'tag'], ['author', 'author']]);
  /** Where a category stands alone in the addresses of articles: "" when they are like "/guides/web/first-steps", "/blog" when they are below that. Made with `names`. */
  private categoriesAt = new Set<string>();
  /** How many pages the lists of a page have. The rendered page tells, so render/page.ts sets this; without it every further page counts as there. */
  pagesOf: (r: Route) => number = () => Infinity;

  constructor(defaultLocale: string, slash = false, media: ReadonlyMap<string, unknown> = new Map(), domain?: string) {
    this.defaultLocale = defaultLocale;
    this.slash = slash;
    this.media = media;
    this.domain = domain;
  }
  add(r: Route): void {
    if (this.byPath.has(r.path)) return; // first wins; validate reports duplicates
    this.byPath.set(r.path, r);
    this.byKey.set(`${r.kind}:${r.id}`, r.path);
    const g = this.byGroup.get(groupOf(r)) ?? [];
    g.push(r);
    this.byGroup.set(groupOf(r), g);
  }
  pathOf(kind: RouteKind, id: string): string | undefined {
    return this.byKey.get(`${kind}:${id}`);
  }
  route(path: string): Route | undefined {
    return this.byPath.get(readablePath(path));
  }
  /** Whether a page, a feed or a further page of a list stands at a path. `counted`: also that the list is that long; while a page is rendered nobody can ask that. */
  has(path: string, counted = true): boolean {
    const at = parsePaged(path), list = at && this.byPath.get(at.base);
    return this.byPath.has(path) || this.feeds.has(path) || (!!list && (!counted || at.n <= this.pagesOf(list)));
  }
  /** An address of this site in its parts, with the main domain before the path, as a browser copies it, or without; undefined for one of another website. */
  private inside(to: string): { start: string; path: string; rest: string } | undefined {
    const [, start = '', typed, rest] = /^(https?:\/\/[^/?#]*)?([^?#]*)(.*)$/is.exec(to)!;
    return /^\/(?!\/)/.test(typed!) && (!start || start.slice(start.lastIndexOf('/') + 1).toLowerCase() === this.domain) ? { start, path: readablePath(typed!), rest: rest! } : undefined;
  }
  /** The page or entry that a link leads to, be it by a redirect, and what stands before and behind its path; undefined for anything else. */
  targetOf(to: string): { route: Route; start: string; rest: string } | undefined {
    const at = this.inside(to), asked = at && at.path + at.rest, short = asked && this.shortIn(asked);
    const end = at && !short && this.has(at.path, false) ? at : this.inside((asked && this.redirectOf(asked)?.to) ?? ''), route = end && this.byPath.get(end.path);
    return route && { route, start: at!.start, rest: (short ? '' : at!.rest) || end.rest };
  }
  /**
   * A path of this table, or a link that somebody typed, as visitors get it: one to an address at which a page is shown that has another one (backAt) names that. What leads to nothing that is
   * known here stays as it was typed.
   */
  href(to: string): string {
    const spelled = this.slash || /[^\0-\x7f]/.test(to), at = spelled || this.unseen || this.redirects.size ? this.inside(to) : undefined;
    const path = !at ? undefined : this.has(at.path, false) ? (spelled ? at.path : undefined) : this.ruleOf(at.path) ? this.backAt(at.path, this.redirectOf(at.path)?.to ?? '')?.path : this.instead(at.path);
    return path === undefined ? to : at!.start + writtenPath(path, this.slash) + at!.rest;
  }
  /**
   * An address that somebody typed without a slash at its beginning, like "team" or "media/one.png", from the root. A browser starts at the page that is open, and each one opens with
   * a slash at its end and without, so it would lead to two places. Here it means what it does at the address that the site writes for `page`. Where nothing is there, it is what it
   * means from the root, because a component stands on pages of every depth, or at the other form of that address. Any other address stays as it is. A line break or a tab within one
   * counts for nothing, as in a browser.
   */
  fromRoot(typed: string, page: string): string {
    const to = typed.replace(/[\0-\x1f]/g, '').trim();
    if (!/^(?![a-z][a-z\d+.-]*:|[/\\?#{])./is.test(to)) return typed;
    const known = (x: string) => { const at = readablePath(x); return this.has(at, false) || !!this.ruleOf(at) || this.instead(at) !== undefined || isMediaAddress(at); };
    const all = [writtenPath(page, this.slash), '/', writtenPath(page, !this.slash)].map((base) => new URL(to, `http://x${base}`).href.replace(/^http:\/\/x\/+/, '/'));
    return all.find(known) ?? all[0]!;
  }
  /** For an address in a language that the site does not have: that of the same page or feed in the main one. */
  private instead(path: string): string | undefined {
    const r = this.unseen?.byPath.get(path), f = this.unseen?.feeds.get(path);
    return r ? this.byGroup.get(`${r.kind}:${r.group}`)?.find((x) => x.locale === this.defaultLocale)?.path : f && [...this.feeds.values()].find((x) => x.type === f.type && x.locale === this.defaultLocale)?.path;
  }
  /**
   * The translation to which a link leads on a page in `locale` when the pages of all languages share it: in a component, in a menu that a language takes over, behind a
   * button of the settings. Undefined where it leads to what it names: without a translation, and when it is there for a language, which it leads to from every page then:
   * - one beside a link to the same page in another language, like "English" and "日本語";
   * - one to the home page of a language that is not the main one;
   * - one to any other page in such a language, unless the link has a text in it and another one here: then somebody wrote it for both.
   */
  targetIn(to: string, locale: string, { several, texts = [] }: Shared = {}): ReturnType<UrlTable['targetOf']> {
    const end = this.targetOf(to), r = end?.route;
    if (!r || r.locale === locale || several?.has(groupOf(r)) || (r.locale !== this.defaultLocale && (r.path === `/${r.locale}` || !texts.includes(r.locale)))) return undefined;
    const route = this.alternates(r).find((x) => x.locale === locale);
    return route && { ...end!, route };
  }
  /** As href, for such a link. */
  hrefIn(to: string, locale: string, shared?: Shared): string {
    const end = this.targetIn(to, locale, shared);
    return end ? end.start + writtenPath(end.route.path, this.slash) + end.rest : this.downloadsFrom(to, locale) ?? this.hrefOn(to, locale);
  }
  /**
   * As href, for a link that stands on a page in `locale`, also in the main language: one to the page with the downloads, be it by a redirect, opens it in the language that the link or the redirect
   * names, else in that of the page. It is stored without one, because the pages of other languages take it over (downloadsFrom).
   */
  hrefOn(to: string, locale: string): string {
    const at = this.inside(to), end = at && (this.ruleOf(at.path) || this.shortIn(at.path + at.rest)) ? this.endOf(at) : at, said = end && downloadsWith(end, locale);
    return said ? at!.start + said : this.href(to);
  }
  /** Where a link of this site leads, by a redirect too, with everything that it brings along there: just what the server makes of a request for it (ledFrom). */
  private endOf(at: { start: string; path: string; rest: string }): { start: string; path: string; rest: string } | undefined {
    const asked = at.path + at.rest, to = this.has(at.path, false) && !this.shortIn(asked) ? undefined : this.redirectOf(asked)?.to;
    if (to === undefined) return at;
    const [, query = '', anchor = ''] = /^(?:\?([^#]*))?(#.*)?$/s.exec(at.rest) ?? [], led = this.ledFrom(at.path, query, to);
    return this.inside(led.includes('#') ? led : led + anchor);
  }
  /** As ledTo, for a request with this path and query, of which a short address (shortIn) stays behind: it has told which redirect is meant. */
  ledFrom(path: string, query: string, to: string): string {
    const short = this.shortIn(`${path}?${query}`);
    return ledTo(to, short ? query.split('&').filter((x) => this.shortIn(`${path}?${x}`) !== short).join('&') : query);
  }
  /**
   * As hrefIn, for a link to the page with the downloads, which has no translation that targetIn could find; undefined for any other link. The easy address of the main language becomes that of
   * `locale`, or the long one with the language where the website has something of its own there. The long address gets the language too. A link that names one itself keeps it.
   */
  downloadsFrom(to: string, locale: string): string | undefined {
    const at = locale === this.defaultLocale ? undefined : this.inside(to);
    // A redirect of the website can lead to that page too.
    const end = at && this.endOf(at), easy = localePrefix(locale, this.defaultLocale) + MY_DOWNLOADS, isEasy = !!end && !!this.downloadsIn(end.path, [this.defaultLocale]);
    if (!end || (isEasy && languageIn(end.rest))) return undefined;
    if (isEasy && this.downloadsIn(easy, [locale])) return at!.start + writtenPath(easy, this.slash) + end.rest;
    const said = downloadsWith(isEasy ? { path: DOWNLOADS, rest: end.rest } : end, locale);
    return said && at!.start + said;
  }
  /** The language in whose easy address (MY_DOWNLOADS) the path is, while the website has nothing of its own there: no page, no redirect, and nothing that the address could mean (near). */
  downloadsIn(asked: string, locales: readonly string[]): string | undefined {
    const path = readablePath(asked), small = path.toLowerCase();
    if (!small.endsWith(MY_DOWNLOADS)) return undefined;
    const locale = locales.find((L) => small === (localePrefix(L, this.defaultLocale) + MY_DOWNLOADS).toLowerCase());
    return locale !== undefined && !this.has(path) && !this.redirectOf(asked) ? locale : undefined;
  }
  /** The pages to which some of these links lead in one language and some in another: with them somebody chooses the language (Shared). */
  inSeveral(links: string[]): Set<string> {
    const first = new Map<string, string>(), out = new Set<string>();
    for (const { route: r } of links.flatMap((to) => this.targetOf(to) ?? [])) {
      const page = groupOf(r), locale = first.get(page) ?? r.locale;
      first.set(page, locale);
      if (locale !== r.locale) out.add(page);
    }
    return out;
  }
  /**
   * The address with a page or a redirect that one with neither stands for. WordPress answers in capital letters too, with one of its ENDINGS (`off`) behind it, and with
   * "/index.php" before it, which can be a part of the address here too. And it finds an article by the last part alone, so links from outside have its date before that, a
   * former category or nothing at all. Of several with that name the one goes first that the address itself says: a category in "/category/guides", and in "/guides" where
   * articles stand below their categories; an article below a date. Then a page, an article or a product, also an article that had the name before or stayed behind (named), then a
   * category, then a tag or an author. Of those the one with the same part before the name, who has the name today, and the language that the address starts with; between two that are
   * left nothing is guessed. A day is no name, but goes where its month leads. `ends`: how many endings can still be taken off; "/page/2/amp" has two. `named`: nothing but the
   * name has told it.
   */
  private near(path: string, ends = 2): { path: string; off?: string; named?: true } | undefined {
    const known = (at: string) => this.has(at) || !!this.ruleOf(at) || this.instead(at) !== undefined, small = path.toLowerCase(), off = (ends && ENDING.exec(small)?.[0]) || '', before = off && path.slice(0, -off.length), plain = path.replace(INDEX, '') || '/';
    const instead = this.instead(path);
    if (instead !== undefined) return { path: instead };
    if (small !== path && known(small)) return { path: small };
    const there = before && (known(before) ? { path: before } : this.near(before, ends - 1));
    if (there) return { off, ...there };
    const month = /^(.*\/\d{4}\/\d\d)\/\d\d$/.exec(path)?.[1];
    if (month && this.redirects.has(month)) return { path: month };
    if (plain !== path) return known(plain) ? { path: plain } : this.near(plain, ends);
    if (serverUse(path)) return undefined;
    const name = lastPart(small), above = small.slice(0, -name.length - 1), all = (isName(name) && this.named().get(name)) || [];
    const folder = above.split('/').map((x) => this.folders.get(x)).find((x) => x), alone = !folder && this.categoriesAt.has(above);
    const said: Part[] = folder ? [folder, 'category', 'tag', 'author'] : alone ? ['category'] : DATED.test(small) ? ['article'] : [];
    const rank = ({ page, path: at, was }: Named) => {
      const is = page?.is ?? 'article', locale = page?.locale ?? this.defaultLocale, first = said.indexOf(is), place = first >= 0 ? first : is === 'category' ? 5 : is === 'tag' || is === 'author' ? 6 : alone && was === 2 ? 7 : 4;
      return Number(`${place}${at.toLowerCase().endsWith(`/${lastPart(above)}/${name}`) ? 0 : 1}${was}${locale === this.defaultLocale ? 1 : small.startsWith(`/${locale.toLowerCase()}/`) ? 0 : 2}`);
    };
    const [first, second] = [...all].sort((a, b) => rank(a) - rank(b));
    if (first && (!second || rank(first) < rank(second))) return { path: first.path, named: true };
    return off && !before && this.has('/') ? { path: '/', off } : undefined; // last, because an article can have the name "amp"
  }
  /**
   * The names that the pages and entries have, and those that articles had: a redirect that Keelzen has made itself (`auto`), when an article got another address here or for
   * one of its former names on an imported website, says that it was there. What somebody leads on by hand counts for that address alone, and so does what a page was called:
   * after "/spring/registration" nobody knows what "/autumn/registration" was. "index.php" and the ENDINGS are names of nothing. Nor is a number with something before it: an
   * address like "/archives/14907" ends with the number of the article.
   * An article that stayed behind on a former website has its names too, as soon as somebody has said what becomes of its address: that it is gone, or where to go instead. Its short
   * address, "/?p=14907", leads to that one, which tells that it was an article. Until then, and where an article here has the name today, nothing speaks for it.
   */
  private named(): Map<string, Named[]> {
    if (this.names) return this.names;
    const names = (this.names = new Map<string, Named[]>()), add = (name: string, x: Named) => { const all = names.get(name.toLowerCase()); if (!all) names.set(name.toLowerCase(), [x]); else if (all.every((y) => y.at !== x.at)) all.push(x); };
    for (const page of this.byPath.values()) for (const name of page.names) add(name, { page, at: page.path, path: page.path, was: 0 });
    const behind = new Set<string>();
    for (const [path, { to }] of this.redirects) {
      const at = /\?p=\d+$/.test(path) ? this.inside(to)?.path : undefined;
      if (at === undefined || behind.has(at) || this.has(at, false) || !this.isSaid(at)) continue;
      behind.add(at);
      for (const name of namesIn(at)) if (!names.get(name.toLowerCase())?.some((x) => x.page?.is === 'article')) add(name, { at, path: at, was: 1 });
    }
    for (const [path, { to, auto }] of this.redirects) {
      const name = lastPart(path), at = (auto && to && !/[?*]|\/index\.\w+$/i.test(path) && !ENDING.test(path) && (/\D/.test(name) || path === `/${name}`) && this.inside(to)?.path) || '', page = this.byPath.get(at);
      if (page?.is === 'article' || behind.has(at)) add(name, { ...(page ? { page } : {}), at, path, was: 2 });
    }
    const articles = [...this.byPath.values()].filter((r) => r.is === 'article'), tops = articles.flatMap(({ path }) => {
      const parts = path.split('/').slice(0, -1), at = (n: number) => parts.slice(0, n).join('/');
      let n = parts.length;
      // A page above the articles, like the list of the blog, is no category, also when one has its name.
      while (n > 1 && names.get(parts[n - 1]!.toLowerCase())?.some((x) => x.page?.is === 'category') && this.byPath.get(at(n))?.is !== 'page') n--;
      return n < parts.length ? [at(n).toLowerCase()] : [];
    });
    if (tops.length * 2 > articles.length) this.categoriesAt = new Set(tops);
    return names;
  }
  /** Whether a redirect says what becomes of an address without a page: that it is gone, or another one, which is there and need not be guessed by its name. */
  isSaid(path: string): boolean {
    const rule = this.ruleOf(path), hop = rule && this.follow(rule, path), end = hop?.to === undefined ? undefined : this.inside(hop.to);
    return !!hop && !hop.named && (!end || this.has(end.path) || (end.path.startsWith(MEDIA) && this.media.has(end.path.slice(MEDIA.length))));
  }
  /** What stands at the address of a page with an ending behind it: the further page of its list or the feed of its blog, when there is one, else the page itself. */
  private within(path: string, off: string): string {
    const r = this.byPath.get(path), n = Number(/^\/page\/(\d+)$/.exec(off)?.[1] ?? 1);
    if (r && n > 1 && n <= this.pagesOf(r)) return pagedPath(path, n);
    const home = r && path === normPath(localePrefix(r.locale, this.defaultLocale));
    return (r && off === '/feed' && [...this.feeds.values()].find((f) => f.page === r || (home && f.locale === r.locale))?.path) || path;
  }
  /**
   * The page to show at the address of a request itself, in place of leading there (`to`): one that was away from its own address for a time, and is back. Browsers may have kept the redirect
   * from that time for good. They go from the page's address to another one, whichever it had by then, and led back from there they would go in a circle.
   * What leads to a part of the page, like "/prices#fees", goes on doing so, unless it is where that redirect leads now.
   */
  backAt(asked: string, to: string): Route | undefined {
    const at = this.inside(to), page = at && this.byPath.get(at.path), away = page && this.redirects.get(page.path);
    return away?.to && (away.code === 301 || away.code === 308) && (!at!.rest || startOf(away.to) === startOf(asked)) ? page : undefined;
  }
  /** Where articles stood that an import left behind on their website: it leads their short addresses there, and their former ones (`auto`), and they go wherever somebody leads that one. */
  leftBehind(): ReadonlySet<string> {
    return (this.behind ??= new Set([...this.redirects].flatMap(([from, r]) => (r.auto && from.includes('?') ? [readablePath(r.to)] : []))));
  }
  /**
   * Why a redirect is there that leads nobody. "back": the page where it starts stands there again, and is shown at the addresses that it had meanwhile (backAt), for browsers that remember
   * this one. "waiting": it is one of leftBehind, and nobody has said yet what becomes of that address.
   */
  keptFor(r: Redirect): 'back' | 'waiting' | undefined {
    if (!r.to.startsWith('/')) return undefined;
    const from = startOf(r.from), hop = this.redirectOf(r.to);
    if (this.byPath.has(from)) return hop?.to !== undefined && this.backAt(r.to, hop.to)?.path === from ? 'back' : undefined;
    return r.auto && !hop && this.leftBehind().has(readablePath(r.to)) && !this.has(readablePath(r.to)) ? 'waiting' : undefined;
  }
  /** The address of a page or entry as visitors get it; undefined when it has none. */
  hrefOf(kind: RouteKind, id: string): string | undefined {
    const path = this.pathOf(kind, id);
    return path && this.href(path);
  }
  /** Translations of a route (including itself), default locale first. */
  alternates(r: Route): Route[] {
    return [...(this.byGroup.get(groupOf(r)) ?? [r])].sort((a, b) => (a.locale === this.defaultLocale ? -1 : b.locale === this.defaultLocale ? 1 : a.locale.localeCompare(b.locale)));
  }
  addRedirect(r: Redirect): void {
    const from = startOf(r.from);
    this.redirects.set(from, r);
    if (from.endsWith('/*')) this.deepest = Math.max(this.deepest, from.split('/').length - 1);
  }
  /**
   * The start of the redirect for the short address in a request, "/?p=14907", also with more behind the "?"; undefined when it has none. WordPress counts articles and pages in one
   * row and opens either of them by p and by page_id, so the redirect of the one is that of the other too.
   */
  shortIn(asked: string): string | undefined {
    const [, path, all] = /^([^?#]*)\?([^#]*)/.exec(asked) ?? [];
    return all?.split('&').flatMap((x) => { const at = shortAddress(`${path}?${x}`); return at ? [at, at.replace(/\?(?:p|page_id)=/, (name) => (name === '?p=' ? '?page_id=' : '?p='))] : []; }).find((x) => this.redirects.has(x));
  }
  /**
   * The redirect for a path: that of this address, else that of the longest folder around it; "/old/*" is also for /old. As with the address itself, a folder gives way
   * where one of the ENDINGS stands behind a page in it, or behind the start of a redirect.
   */
  private ruleOf(path: string): Redirect | undefined {
    const parts = path.split('/');
    let rule = this.redirects.get(path), least = 0;
    for (let at = path, ends = 2; !rule && this.deepest && !least && ends && ENDING.test(at); ends--) {
      at = at.replace(ENDING, '');
      least = this.has(at || '/') ? at.split('/').length : this.redirects.has(at) ? at.split('/').length - 1 : 0;
    }
    for (let n = Math.min(parts.length, this.deepest); !rule && n > least; n--) rule = this.redirects.get(`${parts.slice(0, n).join('/')}/*`);
    return rule;
  }
  /** Where a path without a page or file leads, if anywhere; `asked` is the path as the request has it. */
  redirectOf(asked: string): Hop | undefined {
    const path = this.shortIn(asked) ?? readablePath(asked);
    if (this.has(path) || (path.startsWith(MEDIA) && this.media.has(path.slice(MEDIA.length)))) return undefined;
    // What is carried over from a folder ends as it was asked for.
    return this.follow(this.ruleOf(path), path, /[^/]\/+(?:[?#].*)?$/s.test(asked) ? '/' : '') ?? undefined;
  }
  /**
   * Where this path leads, beginning with the redirect `first` when it has one, to the end of the way: what is redirected again, or stands for another address (near), is
   * followed here, each redirect once, so nobody goes from one to the next. null: in a circle. Undefined: to nothing.
   */
  follow(first: Redirect | undefined, path: string, end = ''): Hop | null | undefined {
    const met: Redirect[] = [];
    let to: string | undefined, start = '', rest = '', off = '', named: Hop['named'], said = '', anchor = ''; // a browser takes the anchor along to an address that has none itself
    // One temporary step makes the whole way temporary: a browser keeps the others for good.
    const hop = (at: string): Hop => ({ rule: met[0], ...(named ? { named } : {}), code: met.find((r) => r.code === 302 || r.code === 307)?.code ?? met[0]?.code ?? 301, to: percentCoded(at.includes('#') ? at : at + anchor) });
    for (let rule = first; ; rule = this.ruleOf(path)) {
      if (!rule) {
        const near = this.near(path);
        // An automatic one to a page in a language that is off waits for that.
        if (!near) return to === undefined || (met.at(-1)!.auto && this.unseen?.has(path, false)) ? undefined : hop(to);
        path = near.path;
        off = near.off ?? off;
        if (near.named) named ??= first ? 'after' : 'first';
      } else {
        if (met.includes(rule)) return null;
        met.push(rule);
        if (rule.code === 410) return { rule: met[0], ...(named ? { named } : {}), code: 410 };
        const carried = rule.from.endsWith('/*') && rule.to.endsWith('/*'), asked = path;
        to = carried ? rule.to.slice(0, -2) + path.slice(startOf(rule.from).length - 2) + end || '/' : rule.to;
        // The language that a redirect before this one has named for the page with the downloads.
        if (said && DOWNLOADS_ASKED.test(withQuery(to, said))) to = ledTo(to, said);
        const short = this.shortIn(to), at = short ? { start: '', path: short, rest: '' } : this.inside(to);
        if (!at) return hop(to); // to another website
        ({ start, path, rest } = at);
        said ||= languageIn(rest);
        anchor = /#.*/s.exec(to)?.[0] ?? anchor;
        if (`${path}/`.startsWith(MEDIA)) {
          const name = path.slice(MEDIA.length), file = (carried ? pictureNames(name) : [name]).find((x) => this.media.has(x));
          if (file !== undefined) return hop(file === name ? to : MEDIA + file);
          if (carried) {
            to = undefined; // every file of the site is known, so there is none to lead to
            path = pictureNames(asked).find((x) => this.redirects.has(x)) ?? path; // but a picture that has another name here has a redirect of its own
          }
        }
      }
      if (this.has(path)) return hop(start + writtenPath(this.within(path, off), this.slash) + rest);
    }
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
 * rest of /.well-known/ is free for redirects, like that of /.well-known/change-password. Below /media/ only files have theirs (isMediaAddress).
 */
export const SERVER_PATHS: Record<string, string> = {
  _kz: 'files, forms, previews and the sign-in of apps', admin: 'the admin', api: 'the commands over HTTP', healthz: 'the health check', mcp: 'the MCP address of AI agents',
  'llms.txt': 'the summary for AI agents', 'robots.txt': 'the rules for search engines', 'sitemap.xml': 'the sitemap',
  '.well-known/oauth-authorization-server': 'the sign-in of apps', '.well-known/oauth-protected-resource': 'the sign-in of apps',
};
/** What the server uses this address for, "/admin/new" like "/admin"; undefined when a page can have it. */
export const serverUse = (path: string): string | undefined => {
  const at = normPath(path), parts = at.split('/').slice(1);
  const start = parts[0] === '.well-known' ? parts.slice(0, 2).join('/') : parts[0]!;
  return isMediaAddress(at) ? 'what ends like a file below /media is for pictures and files' : Object.hasOwn(SERVER_PATHS, start) ? `/${start} is for ${SERVER_PATHS[start]}` : undefined;
};
/** Why no redirect starts at an address: the server answers there in any case. Below /media/ and /api/ one is read where there is no file and no command. */
export const serverAnswers = (path: string): string | undefined => (/^\/(?:media|api)\/./.test(normPath(path)) ? undefined : serverUse(path));

/** Whether a page is the one, or its translation, that stands at every address that is not there (settings.notFoundPage). It has no address of its own. A home page is never it. */
export const isNotFoundPage = (s: Pick<Settings, 'notFoundPage'>, p: Pick<Page, 'group' | 'slug' | 'parent'>): boolean => p.group === s.notFoundPage && !!(p.slug || p.parent);

/** What the addresses of a site depend on. */
export type Addressed = Pick<SiteData, 'settings' | 'pages' | 'types'> & { entries: EntryOutline[] };

/** Whether a ref field of an article names its tags; their type is of the same kind as that of categories. */
export const namesTags = (f: ItemType['fields'][number]): boolean => f.name === 'tags' || f.to === 'tag';

/** What the entries of an item type are at their addresses. Tags are categories too, of the type that a field of articles names as theirs. */
function partsOf(types: SiteData['types']): (type: string) => Part {
  const tags = new Set([...types.values()].flatMap((t) => t.fields.flatMap((f) => (f.type === 'ref' && namesTags(f) ? [f.to] : []))));
  return (id) => { const kind = types.get(id)?.kind; return kind === 'category' && tags.has(id) ? 'tag' : kind ?? 'item'; };
}

/**
 * The route of every page and entry in these languages, those of the site, first the one that gets the address when several have the same. With `drafts` also of the page that
 * visitors see at wrong addresses.
 */
export function routesOf(data: Addressed, opts: { drafts?: boolean } = {}, locales: ReadonlySet<string> = new Set(data.settings.locales)): Route[] {
  const def = data.settings.defaultLocale;
  const out: Route[] = [];
  const live = (s: string) => opts.drafts || s === 'published';
  const pages = data.pages.filter((p) => live(p.status) && locales.has(p.locale));
  const byId = new Map(pages.map((p) => [p.id, p]));
  // Home pages first so "/" and "/vi" are stable.
  const homeRank = (p: Page) => (!p.slug && !p.parent ? 0 : 1);
  const ordered = [...pages].sort((a, b) => homeRank(a) - homeRank(b) || a.order - b.order || a.id.localeCompare(b.id));
  for (const p of ordered) {
    const path = opts.drafts || !isNotFoundPage(data.settings, p) ? pagePath(p, byId, def) : undefined;
    if (path && safePath(path)) out.push({ kind: 'page', is: 'page', id: p.id, locale: p.locale, path, group: p.group, title: p.title, names: p.slug ? [p.slug] : [] });
  }
  const is = partsOf(data.types);
  for (const e of data.entries) {
    if (!live(e.status) || !locales.has(e.locale)) continue;
    const t = data.types.get(e.type);
    const path = t ? entryPath(t, e, def) : undefined;
    if (path && safePath(path)) out.push({ kind: 'entry', is: is(e.type), id: e.id, locale: e.locale, path, group: e.group, title: e.title, names: [e.slug, ...(e.path ? namesIn(path) : [])] });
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

/** The call that gives a page or entry another address; none for a home page. */
export function moveCall(data: Addressed, r: Route): string | undefined {
  if (r.kind === 'page') return data.pages.find((p) => p.id === r.id)?.slug ? sayCall('pages.update', { id: r.id, slug: '…' }) : undefined;
  const e = data.entries.find((x) => x.id === r.id)!;
  return sayCall('entries.update', { id: r.id, [!e.path && data.types.get(e.type)?.url?.includes('{slug}') ? 'slug' : 'path']: '…' });
}

/** The data of an error about an address in use: which page or entry has it. */
export interface AddressHolder { kind: RouteKind; id: string; title: string }

/** What the address of a page or an entry comes from, beside the settings and the item types. */
export const ownPlace = (x: Page | EntryOutline): unknown[] => ('type' in x ? [x.locale, x.slug, x.type, x.path] : [x.locale, x.slug, x.parent]);
/** Whether every page and entry stands where it stood: a change of texts leaves that alone. `also`: what else has to be the same of each. */
export function samePlaces(a: Addressed, b: Addressed, ...also: ('title' | 'group' | 'status' | 'order')[]): boolean {
  const { locales, defaultLocale, trailingSlash, primaryDomain, notFoundPage } = a.settings, is = b.settings;
  if (!sameJson([locales, defaultLocale, trailingSlash, primaryDomain, notFoundPage], [is.locales, is.defaultLocale, is.trailingSlash, is.primaryDomain, is.notFoundPage]) || !sameJson([...a.types], [...b.types])) return false;
  const same = (was: (Page | EntryOutline)[], now: (Page | EntryOutline)[]) => {
    if (was.length !== now.length) return false;
    const byId = new Map(was.map((x) => [x.id, x]));
    return now.every((x) => { const had = byId.get(x.id); return had === x || (!!had && sameJson([...ownPlace(had), ...also.map((k) => had[k])], [...ownPlace(x), ...also.map((k) => x[k])])); });
  };
  return same(a.pages, b.pages) && same(a.entries, b.entries);
}

/**
 * Refuse a change after which a page or entry, drafts too, has the address of another one or of the server: it could not be opened. Those
 * that had such an address before the change may go on, so that such a site can still be edited; validate names them.
 */
export function checkAddresses(before: Addressed, after: Addressed, field?: string): void {
  if (samePlaces(before, after)) return;
  const was = new Map(routesOf(before, { drafts: true }).map((r) => [`${r.kind}:${r.id}`, r.path]));
  const oldPath = (r: Route) => was.get(`${r.kind}:${r.id}`);
  for (const [id, { url }] of after.types) if (url && serverUse(url) && before.types.get(id)?.url !== url)
    fail('address_reserved', `Entries of the item type "${id}" cannot have pages at ${url}: ${serverUse(url)}.`, 'Choose another url, like "/services/{slug}".', 'def.url');
  const lost = routesOf(after, { drafts: true }).find((r) => serverUse(r.path) && oldPath(r) !== r.path);
  if (lost) fail('address_reserved', `The ${lost.kind} "${lost.id}" ("${lost.title}") cannot have the address ${lost.path}: ${serverUse(lost.path)}.`, `Choose another ${field === 'path' ? 'address' : 'slug'}.`, field, { path: lost.path });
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

/** The routes and feeds in these languages. */
function tableIn(data: Addressed & Partial<Pick<SiteData, 'redirects' | 'media'>>, opts: { drafts?: boolean }, locales: ReadonlySet<string>): UrlTable {
  const def = data.settings.defaultLocale;
  const table = new UrlTable(def, data.settings.trailingSlash, data.media, data.settings.primaryDomain);
  for (const r of routesOf(data, opts, locales)) table.add(r);
  for (const [type, t] of data.types) {
    if (t.kind !== 'article' || !t.url) continue;
    for (const locale of locales) {
      const page = blogRoute(table, t, locale);
      const path = under(pathAbove(t, locale, def)!, '/feed.xml');
      const any = page ?? data.entries.find((e) => e.type === type && e.locale === locale && table.pathOf('entry', e.id));
      if (any && !table.feeds.has(path)) table.feeds.set(path, { type, locale, path, ...(page ? { page } : {}) });
    }
  }
  return table;
}

/** Build the URL table. `drafts`: include draft-status pages and entries (preview). What visitors get at an address says the one of urlTableOf (render/page.ts), which knows how long the lists are. */
export function buildUrlTable(data: Addressed & Partial<Pick<SiteData, 'redirects' | 'media'>>, opts: { drafts?: boolean } = {}): UrlTable {
  const on = new Set(data.settings.locales), off = new Set([...data.pages, ...data.entries].flatMap((x) => (on.has(x.locale) ? [] : [x.locale])));
  const table = tableIn(data, opts, on), def = data.settings.defaultLocale;
  const folderOf = (t: ItemType) => lastPart(pathAbove(t, def, def) ?? ''), is = partsOf(data.types), types = [...data.types].filter(([, t]) => folderOf(t));
  for (const [id, t] of types) if (['category', 'tag', 'author'].includes(is(id))) table.folders.set(folderOf(t), is(id));
  for (const [id, t] of types) if (is(id) === 'article') table.folders.delete(folderOf(t));
  if (off.size) table.unseen = tableIn(data, opts, off);
  // An automatic one is from the day when its page left that address. It gives way to what stands there now, or would in a language that is off.
  for (const r of data.redirects ?? []) if (!isBack(r) && !(r.auto && table.unseen?.has(startOf(r.from), false))) table.addRedirect(r);
  return table;
}

/** The address in `is` of what stands at this one in `was`, where the same pages may have others, also in a language that one of the two does not have. */
export function pathIn(was: UrlTable, is: UrlTable, path: string): string | undefined {
  const now = (r: Route) => is.byKey.get(`${r.kind}:${r.id}`) ?? is.unseen?.byKey.get(`${r.kind}:${r.id}`);
  const r = was.byPath.get(path) ?? was.unseen?.byPath.get(path), f = was.feeds.get(path) ?? was.unseen?.feeds.get(path), list = parsePaged(path);
  if (r) return now(r);
  if (!f) { const base = list && pathIn(was, is, list.base); return base === undefined ? undefined : pagedPath(base, list!.n); }
  // A feed goes with what it tells of, also when the language of that is called otherwise now.
  const all = (t: UrlTable) => [...t.byPath.values(), ...(t.unseen?.byPath.values() ?? [])];
  const one = all(was).find((x) => x.locale === f.locale && now(x) !== undefined), key = one && `${one.kind}:${one.id}`;
  const locale = all(is).find((x) => `${x.kind}:${x.id}` === key)?.locale;
  return [...is.feeds.values(), ...(is.unseen?.feeds.values() ?? [])].find((x) => x.type === f.type && x.locale === locale)?.path;
}

/**
 * Automatic 301s for a publish: every address of the previous published table leads to where the same page is in the next one, unless something else stands
 * there now. A page that went together with its language leads to its translation in the main one. Existing redirects pointing at an old path are repointed (no chains).
 */
export function autoRedirects(prev: UrlTable | undefined, next: UrlTable, existing: Redirect[], locales: readonly string[]): Redirect[] {
  if (!prev) return [];
  const out = new Map<string, Redirect>();
  const moved = new Map<string, string>();
  for (const from of [prev, prev.unseen]) for (const [oldPath, x] of from ? [...from.byPath, ...from.feeds] : []) {
    const instead = () => (locales.includes(x.locale) || !('kind' in x) ? undefined : next.byGroup.get(`${x.kind}:${x.group}`)?.find((r) => r.locale === next.defaultLocale)?.path);
    const newPath = pathIn(prev, next, oldPath) ?? instead();
    if (!newPath || newPath === oldPath || next.has(oldPath, false) || next.unseen?.has(oldPath, false)) continue;
    moved.set(oldPath, newPath);
    out.set(oldPath, { from: oldPath, to: newPath, code: 301, auto: true });
  }
  for (const r of existing) {
    const to = r.to && moved.get(readablePath(r.to));
    if (to && to !== startOf(r.from)) out.set(r.from, { ...r, to });
  }
  return [...out.values()];
}
