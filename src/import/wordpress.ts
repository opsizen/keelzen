// WordPress as a source: what its REST API or a file from it says about a blog, in the few forms that an import needs. The commands
// (src/commands/import.ts) make entries of them; another system gets a file like this one beside it.
import { isoWithOffset } from '../core/dates.js';
import { validTimeZone } from '../core/forms.js';
import { sha256Hex } from '../core/sha256.js';
import { stableJson, tryDecode } from '../core/util.js';
import { cleanText } from './clean.js';
import { decodeHtml } from './entities.js';
import { indexIn, numberFor, thingIn } from './fields.js';
import { saysNoindex, type Head } from './page.js';
import { hostOf, jsonIn, pathOn, reasonFor, textIn, type Answer, type Visits } from './visits.js';

// ---------- as WordPress says it (src/import/fields.ts takes care that it is so) ----------

type WpText = string | { rendered?: string; raw?: string; protected?: boolean };
/** What a plugin for search engines says. `head`: only in a file, the fields that it keeps, with its placeholders. */
interface WpHead { yoast_head_json?: Record<string, unknown>; aioseo_head_json?: Record<string, unknown>; head?: Head & { primary?: string } }
export interface WpPost extends WpHead {
  id?: number; link?: string; slug?: string; status?: string; date?: string; date_gmt?: string; modified_gmt?: string;
  guid?: WpText; title?: WpText; content?: WpText; excerpt?: WpText; author?: number; featured_media?: number; categories?: (number | string)[]; tags?: (number | string)[];
  /** Only in a file: the slugs that the article had before, and the page builder that keeps its text elsewhere. */
  old_slugs?: string[]; built_by?: string;
}
export interface WpTerm extends WpHead { id?: number; slug?: string; name?: string; parent?: number | string; description?: string; link?: string; count?: number }
interface WpUser { id?: number; name?: string; first_name?: string; last_name?: string; link?: string; description?: string; avatar_urls?: Record<string, string> }
interface WpFile { id?: number; source_url?: string; alt_text?: string }
interface WpIndex {
  name?: string; description?: string; home?: string; url?: string; language?: string; timezone_string?: string; gmt_offset?: number; page_for_posts?: number; posts_per_page?: number;
  /** Only in a file: how many articles are published, as WordPress counts them itself. */
  articles?: number;
}
/** So many articles stand in the feed of WordPress, unless somebody there has chosen another number. */
export const IN_FEED = 10;
/** Whether most addresses end with a slash. */
export const slashOf = (links: string[]): boolean => links.filter((x) => /[^/]\/$/.test(x)).length * 2 > links.length;
/** What a file holds, or a piece of it: the lists of the REST API. */
export interface WpLists {
  index?: WpIndex; posts?: WpPost[]; pages?: WpPost[]; categories?: WpTerm[]; tags?: WpTerm[]; users?: WpUser[]; media?: WpFile[];
  /** Saved blocks by their number, which many texts share. */
  blocks?: Record<string, string>;
  comments?: number;
  /** Other kinds of content, and how many there are. */
  other?: Record<string, number>;
  /** The last line of a file. */
  end?: boolean;
}

export const raw = (t: WpText | undefined): string => (typeof t === 'string' ? t : t?.raw ?? t?.rendered ?? '');
/** A slug as people read it: WordPress keeps "%c4%91" for "đ". */
export const slugOf = (s: string | undefined): string => (tryDecode(s ?? '') ?? s ?? '').normalize('NFC');

// ---------- as the import takes it ----------

/** `id`: its number there, when it is known. `name` and `Person.name` are missing where the source does not say them. */
/** `about`: "" when there is none, undefined when nothing says so. `head`: what it tells search engines, {} for nothing; undefined: nobody has said it. */
export interface Term { slug: string; id?: number; name?: string; about?: string; parent?: string; path?: string; head?: Head; /** Why its page did not come, on which alone this stands. */ unsaid?: string }
export interface Person { id: number; name?: string; about?: string; path?: string; photo?: string; /** Address of an article of this author, which may say what is missing here. */ article?: string }
export interface OldPage { id: number; path: string; title: string; /** Nothing is written on it: it may be the one with the list of articles. */ empty?: boolean }
export interface OldFile { url: string; alt: string }
export interface OldArticle {
  id: number;
  address: string;
  /** Its address on the website; undefined when WordPress has only "/?p=12" for it. */
  path?: string;
  slug: string;
  title: string;
  html: string;
  /** The text as it is stored, not as WordPress prints it. */
  raw: boolean;
  /** The page builder that keeps the text elsewhere: `html` is only a copy of its words. */
  builtBy?: string;
  /** Only for visitors with a password. */
  locked: boolean;
  /** Why the old server does not give the text. */
  unread?: string;
  /** Written by hand. */
  excerpt: string;
  /** The time that readers see, with the offset of the old website. */
  date?: string;
  /** What stands there in place of a date that there is; then `date` is the day of the last change. */
  noDate?: string;
  changed?: string;
  cover?: number;
  author?: number;
  /** Slugs, the one that stands in its address first. */
  categories: string[];
  tags: string[];
  head?: Head;
  formerSlugs: string[];
  /** Its address there while it stayed behind, where that was another one. */
  formerPath?: string;
  /** What the feed there calls it (Entry.guid). */
  guid?: string;
  /** Another one when somebody changed the article on the old website. */
  mark: string;
}
/** What is known of an old blog before its articles are read. */
export interface OldBlog {
  /** Address of the website without a slash at its end. */
  home: string;
  name: string;
  about: string;
  language?: string;
  zone?: string;
  articles: number;
  pictures?: number;
  comments?: number;
  /** Not published, or of another kind: drafts, products, orders. */
  other: Record<string, number>;
  /** Its addresses end with a slash. */
  slash: boolean;
  /** What the articles tell search engines is known, also that they tell nothing of their own. */
  heads: boolean;
  /** false: a file that does not say which names the articles had before. The REST API never does. */
  formerNames?: false;
  /** What stands behind the title of an article in its title for search engines, where that is not the name of the website. */
  tail?: string;
  /** The sign before that name: "|". */
  sign?: string;
  categories: Term[];
  tags: Term[];
  /** The categories without an article, like the one that WordPress makes for every blog. They have an address there too. */
  unused?: Term[];
  /** Those who have written articles. `noNames`: with this status the old website refuses to name them. */
  people: Person[];
  noNames?: number;
  pages: OldPage[];
  /** Number of the page that lists the articles, and how many, where WordPress says it. */
  listPage?: number;
  perPage?: number;
  /** Addresses of the newest articles, the newest first. */
  newest: string[];
  /** The numbers of those in its feed (IN_FEED). */
  inFeed?: number[];
  /** Saved blocks, only in a file. */
  blocks?: Record<string, string>;
  /** Articles with next to nothing of their own to read. Of a big blog behind an API not all. */
  thin?: Thin[];
  /** Days (UTC) on which many articles changed at once. */
  crowded?: string[];
  /** Lines of a file that are no JSON. */
  odd?: { n: number; first: string };
  /** The old website counts more articles than its file has. */
  counted?: number;
  /** Lists and pages that did not come, each with the reason. */
  unread?: [what: string, why: string][];
  /** Its API gives no more things on a page than so many. */
  most?: number;
  /** Where the articles of a file are kept. Each reading has a folder of its own: when the next file is broken, this one is still whole. */
  reading?: string;
}
/** `had`: what stood in it and does not come over. */
export interface Thin { id: number; path?: string; title: string; had: string[] }
/** An article without its text. */
export interface Name { id: number; address: string; title: string }
/** Where the articles are read from. */
export interface Source {
  /** Page `n` with ten of them, always in the same order; [] behind the last one and where the old website shows none of them; undefined: it cannot be read now. */
  articles(n: number): Promise<OldArticle[] | undefined>;
  /** Page `n` of the names of all articles, in the same way. */
  names(n: number): Promise<Name[] | undefined>;
  /** The files with these numbers; null: the library has none, and one that is left out could not be asked for now. */
  files(ids: number[]): Promise<Library>;
  /** What categories or tags, a hundred at most, tell search engines, by their number; undefined: no answer. A file has this in its lists. */
  heads?(kind: 'categories' | 'tags', ids: number[]): Promise<Map<number, Head> | undefined>;
  /** Why the last page could not be read: "HTTP 503". */
  why?(): string;
}
export type Library = Map<number, OldFile | null>;

export const PORTION = 10;

/** A time as WordPress writes it. Old databases have some that no calendar knows: "0000-00-00 00:00:00", the 31st of February. */
function day(s: string | undefined): string | undefined {
  const at = s && /^[1-9]\d{3}-\d\d-\d\d[T ]\d\d:\d\d:\d\d/.test(s) ? s.slice(0, 19).replace(' ', 'T') : undefined, time = at ? Date.parse(`${at}Z`) : NaN;
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 19) === at ? at : undefined;
}
/** The local time of the old website with its offset, which is the difference to the same moment in UTC. */
function momentOf(local: string | undefined, utc: string | undefined): string | undefined {
  const at = day(local), gmt = day(utc);
  if (!at) return gmt && `${gmt}Z`;
  if (!gmt) return at.slice(0, 10);
  const minutes = Math.round((Date.parse(`${at}Z`) - Date.parse(`${gmt}Z`)) / 60_000), pad = (n: number) => String(Math.trunc(n)).padStart(2, '0');
  return Math.abs(minutes) > 14 * 60 ? `${gmt}Z` : `${at}${minutes < 0 ? '-' : '+'}${pad(Math.abs(minutes) / 60)}:${pad(Math.abs(minutes) % 60)}`;
}

/** Placeholders of the plugins in a title: "%%title%% %%page%% %%sep%% %%sitename%%", "%title% %sep% %sitename%", "#post_title #separator_sa #site_title". */
export function filledIn(text: string | undefined, title: string, { name, sign = '-' }: Pick<OldBlog, 'name' | 'sign'>): string | undefined {
  if (!text) return undefined;
  const fill: Record<string, string> = { title, post_title: title, term: title, term_title: title, _category_title: title, tag_title: title, sitename: name, site_title: name, sitetitle: name, sep: sign, separator_sa: sign };
  // Nobody writes a longer one.
  const out = text.slice(0, 2000).replace(/%%?([a-z_]+)(?:\([^()]*\))?%%?|#([a-z_]+)/gi, (all, a?: string, b?: string) => (b && !(b.toLowerCase() in fill) ? all : fill[(a ?? b)!.toLowerCase()] ?? ''));
  return decodeHtml(out).replace(/(?<![-–—|·•»:\s])\s*[-–—|·•»:][-–—|·•»:\s]*$/, '').replace(/\s+/g, ' ').trim() || undefined;
}

const same = (a: string, b: string): boolean => { const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); return plain(a) === plain(b); };
/** The title for search engines, word for word as Google knows it; undefined when it is only the title of the article, with the name of the website or without. */
export function ownTitle(full: string | undefined, title: string, blog: Pick<OldBlog, 'name' | 'tail'>): string | undefined {
  const t = full?.trim() ?? '', end = [blog.tail, blog.name].find((x) => x && t.toLowerCase().endsWith(x.toLowerCase())) ?? '';
  return !t || same(t, title) || same(t.slice(0, t.length - end.length), title) ? undefined : t;
}
/** "News Archives", "Archives des News": what Yoast writes for a category in the language of the website when nobody else does. With a word that is missing here such a title comes too. */
const ARCHIVES = /(?:arch(?:[ií][vw]|ie[vf])|arhiv|arkiv|arkist|arquiv|arşiv|arsip|архив|архів|αρχεί)\p{L}*(?:\s(?:des?|du|di|do|da|für|van)(?!\p{L}))?|lưu trữ|アーカイブ|归档|存档|彙整|보관소|أرشيف|ארכיון/giu;
/** The same of a category or a tag. */
export const ownTermTitle = (full: string | undefined, name: string, blog: Pick<OldBlog, 'name' | 'tail'>): string | undefined => ownTitle(full?.replace(ARCHIVES, ' '), name, blog) && ownTitle(full, name, blog);
/** What stands behind the title in most titles for search engines: " | Example". It need not be the name of the website. */
function tailOf(titles: { full?: string; title: string }[]): string | undefined {
  const tails = titles.flatMap(({ full, title }) => (full && full.length > title.length && full.toLowerCase().startsWith(title.toLowerCase()) ? [full.slice(title.length)] : []));
  return tails.length > 2 ? tails.find((x) => tails.filter((y) => y === x).length > titles.length / 2) : undefined;
}

/** What something tells search engines; undefined: nobody says it. */
export function headFrom({ head, yoast_head_json, aioseo_head_json }: WpHead): Head | undefined {
  const yoast = yoast_head_json as { title?: string; description?: string; robots?: unknown; canonical?: string } | undefined, aio = aioseo_head_json as { title?: string; description?: string; canonical_url?: string; robots?: unknown } | undefined;
  return head ?? (yoast ? { title: decodeHtml(yoast.title ?? ''), description: decodeHtml(yoast.description ?? ''), canonical: yoast.canonical, noindex: saysNoindex((yoast.robots as { index?: string } | undefined)?.index) }
    : aio ? { title: decodeHtml(aio.title ?? ''), description: decodeHtml(aio.description ?? ''), canonical: aio.canonical_url, noindex: saysNoindex(aio.robots) } : undefined);
}

/** Its number there. */
export const idOf = (p: WpPost): number => p.id ?? numberFor(p.link || raw(p.title));
/** Its address without the website before it; undefined when WordPress has only "/?p=12" for it. */
const pathOf = ({ link }: WpPost, home: string): string | undefined => (!link || /[?&]p=\d/.test(link) ? undefined : pathOn(home, link));
export const nameOfPost = (p: WpPost, home: string): Name => ({ id: idOf(p), address: (p.link || `${home}/?p=${idOf(p)}`).slice(0, 2048), title: decodeHtml(raw(p.title)).slice(0, 200) });

type Dates = Pick<OldArticle, 'date' | 'changed'>;
const datesOf = (p: WpPost): Dates => ({ date: momentOf(p.date, p.date_gmt), changed: day(p.modified_gmt) && `${day(p.modified_gmt)}Z` });
/** Days on which one in ten of all articles or more changed at once, and at least ten of them: a plugin or a move did that, and such a day says nothing of a single one. */
export function crowdedDays(articles: Dates[]): string[] {
  const days = new Map<string, number>();
  for (const { date, changed } of articles) if (date && changed && Date.parse(changed) - Date.parse(date) > 86_400_000) days.set(changed.slice(0, 10), (days.get(changed.slice(0, 10)) ?? 0) + 1);
  return [...days].filter(([, n]) => n >= Math.max(10, articles.length / 10)).map(([day]) => day).sort();
}

export function articleOf(p: WpPost, blog: Pick<OldBlog, 'home' | 'name' | 'sign' | 'categories' | 'tags' | 'blocks'>): OldArticle {
  const id = idOf(p), content = typeof p.content === 'object' ? p.content : { rendered: p.content }, title = decodeHtml(raw(p.title)), path = pathOf(p, blog.home);
  const head = p.head ? { ...p.head, title: filledIn(p.head.title, title, blog), description: filledIn(p.head.description, title, blog) } : headFrom(p);
  const slugs = (list: (number | string)[] | undefined, terms: Term[]) => (list ?? []).map((x) => (typeof x === 'string' ? slugOf(x) : terms.find((t) => t.id === x)?.slug ?? `#${x}`));
  // The first category is the one that the address names, else the one that a plugin calls the main one.
  const folder = path?.split('/').at(-2), main = blog.categories.find((t) => t.id !== undefined && String(t.id) === p.head?.primary)?.slug;
  const rank = (slug: string) => (slug === folder ? 0 : slug === main ? 1 : 2), { date, changed } = datesOf(p);
  return {
    id, address: path ? new URL(p.link!, blog.home).href : `${blog.home}/?p=${id}`, ...(path ? { path } : {}), slug: slugOf(p.slug), title: title || `#${id}`,
    // A saved block stands in the text by its number.
    html: content.rendered ?? (content.raw ?? '').replace(/<!--\s*wp:block\s*\{"ref":(\d+)(?!\d)[^<>]*\/-->/g, (all, id: string) => blog.blocks?.[id] ?? all), raw: content.rendered === undefined, ...(p.built_by ? { builtBy: p.built_by } : {}), locked: !!content.protected,
    excerpt: decodeHtml(raw(p.excerpt)), date: date ?? changed, ...(date ? {} : { noDate: p.date ?? '' }), changed,
    ...(p.featured_media ? { cover: p.featured_media } : {}), ...(p.author ? { author: p.author } : {}), categories: slugs(p.categories, blog.categories).sort((a, b) => rank(a) - rank(b)), tags: slugs(p.tags, blog.tags),
    ...(head ? { head } : {}), formerSlugs: [...new Set((p.old_slugs ?? []).map(slugOf))].filter((x) => x && x !== slugOf(p.slug) && !x.endsWith('__trashed')),
    guid: decodeHtml(raw(p.guid)).trim() || undefined,
    // The same from a file and from the API, whose texts differ. Every change in WordPress gives an article a new time.
    mark: sha256Hex(stableJson([day(p.modified_gmt) ?? raw(p.content), title, path])).slice(0, 16),
  };
}

/** What people read of a text, without tags and shortcodes. */
const plainText = (html: string): string => html.replace(/<[^<>]*>|\[[^\]]*(?:\]|$)/g, '').trim();
export function thinOf(a: OldArticle): Thin | undefined {
  // Cleaning takes its time, and most texts are longer. What is locked does not come at all, and a copy does not say how much there is.
  if (a.locked || a.builtBy || plainText(a.html).length >= 2000) return undefined;
  try {
    const { bare, lost } = cleanText(a.html, { base: a.address, title: a.title, raw: a.raw });
    return bare ? { id: a.id, ...(a.path ? { path: a.path } : {}), title: a.title, had: [...new Set(lost.map((x) => x.kind))] } : undefined;
  } catch { /* too broken to be read: it is named when its turn comes */ return undefined; }
}

/** Terms as one list, each once: a file names them again beside every article. Parents come as a number or as a slug. */
export function termsOf(list: WpTerm[], home: string): Term[] {
  const out = new Map<string, Term>(), byNumber = new Map(list.flatMap((t): [number, string][] => (t.id && t.slug ? [[t.id, t.slug]] : [])).reverse());
  for (const t of list) {
    const slug = slugOf(t.slug), had = out.get(slug), up = typeof t.parent === 'number' || /^\d+$/.test(t.parent ?? '') ? byNumber.get(Number(t.parent)) : t.parent;
    if (!slug) continue;
    const path = t.link && !/[?&](?:cat|tag)=/.test(t.link) ? pathOn(home, t.link) : undefined, head = headFrom(t);
    out.set(slug, { ...had, slug, ...(t.id ? { id: t.id } : {}), name: decodeHtml(t.name ?? '') || had?.name, ...(t.description === undefined ? {} : { about: decodeHtml(t.description) }), ...(up ? { parent: slugOf(up) } : {}), ...(path ? { path } : {}), ...(head ? { head } : {}) });
  }
  return [...out.values()];
}
/** Where nobody says the parents, the addresses do: "/guides/web/first-steps" is an article of "web", which is below "guides". */
export function parentsFrom(terms: Term[], paths: { path?: string; categories: string[] }[]): Term[] {
  if (terms.some((t) => t.parent || t.path)) return terms;
  const out = new Map(terms.map((t) => [t.slug, { ...t }]));
  for (const { path, categories } of paths) {
    const folders = (path ?? '').split('/').slice(1, -1);
    if (!categories.includes(folders.at(-1) ?? '')) continue;
    folders.forEach((slug, i) => {
      if (!out.has(slug)) out.set(slug, { slug });
      if (i) out.get(slug)!.parent ??= folders[i - 1]!;
    });
  }
  return [...out.values()];
}
/** The name that readers see. Some accounts have only an e-mail address, which is nobody's business. */
export function personOf(u: WpUser & { id: number }, home: string): Person {
  const name = [decodeHtml(u.name ?? ''), decodeHtml(`${u.first_name ?? ''} ${u.last_name ?? ''}`)].find((x) => x && !/\S@\S/.test(x)), path = u.link && !/[?&]author=/.test(u.link) ? pathOn(home, u.link) : undefined;
  const face = Object.values(u.avatar_urls ?? {}).at(-1);
  return { id: u.id, ...(name ? { name } : {}), ...(u.description === undefined ? {} : { about: decodeHtml(u.description) }), ...(path && !path.includes('@') ? { path } : {}), ...(face ? { photo: face } : {}) };
}

/** Zones that many know, for a blog in a language of another country. */
const ZONES = ['Europe/London', 'Europe/Berlin', 'Europe/Athens', 'Europe/Istanbul', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Sao_Paulo', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Bangkok', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland'];
/**
 * The time zone of the old website: the one that it names, else one of its country, or another, in which the clocks were as far ahead as the times
 * of the articles say (`moments`, with their offsets). The first articles of a blog are often older than this setting, so the one that fits most is it.
 */
export function zoneOf(index: WpIndex, language: string | undefined, moments: string[]): string | undefined {
  // "+07:00" is no name: it does not know when the clocks change.
  const [, sign, hh, mm] = /^([+-])(\d\d):?(\d\d)$/.exec(index.timezone_string ?? '') ?? [];
  if (!sign && index.timezone_string && validTimeZone(index.timezone_string)) return index.timezone_string;
  const hours = sign ? Number(`${sign}1`) * (Number(hh) + Number(mm) / 60) : index.gmt_offset;
  const known = moments.filter((m) => /[+-]\d\d:\d\d$/.test(m)), some = known.length ? known.filter((_, i) => i % Math.ceil(known.length / 50) === 0) : hours === undefined ? [] : [`2020-01-15T00:00:00${offsetOf(hours)}`];
  let there: string[] = [];
  try {
    const l = new Intl.Locale(new Intl.Locale(language ?? 'und').maximize().toString()) as Intl.Locale & { getTimeZones?: () => string[]; timeZones?: string[] };
    there = l.getTimeZones?.() ?? l.timeZones ?? [];
  } catch { /* a language that nobody knows */ }
  const whole = Number(hours ?? (some.length ? Number(some[0]!.slice(-6, -3)) : NaN));
  let best: string | undefined, most = 0;
  for (const tz of [...there, ...ZONES, ...(Number.isInteger(whole) ? [whole === 0 ? 'UTC' : `Etc/GMT${whole > 0 ? '-' : '+'}${Math.abs(whole)}`] : [])]) {
    const n = validTimeZone(tz) ? some.filter((m) => isoWithOffset(new Date(m), tz).endsWith(m.slice(-6))).length : 0;
    if (n > most) [best, most] = [tz, n];
    if (n && n === some.length) break;
  }
  return best;
}
const offsetOf = (hours: number): string => `${hours < 0 ? '-' : '+'}${String(Math.trunc(Math.abs(hours))).padStart(2, '0')}:${String(Math.round((Math.abs(hours) % 1) * 60)).padStart(2, '0')}`;

// ---------- the REST API ----------

const total = (a: Answer): number | undefined => (/^\d+$/.test(a.headers['x-wp-total'] ?? '') ? Number(a.headers['x-wp-total']) : undefined);
/** A list of the API with as many things as it has; undefined: it gave another answer. */
const listIn = <T>(a: Answer): T[] | undefined => { const x = a.status === 200 ? jsonIn(a) : undefined; return Array.isArray(x) ? x.map((i) => thingIn<T>(i)) : undefined; };
/** Not the types that are parts of the theme and of the editor. */
export const PARTS_OF_WP = /^(?:post|page|attachment|nav_menu_item|custom_css|customize_changeset|oembed_cache|wp_.*|elementor_.*|e-.*|vc4_templates|vc_.*|acf-.*|rm_content_editor)$/;

type Query = Record<string, string | number>;
/** Why a list did not come. */
const refusal = (a: Answer): string => (a.status !== 200 ? reasonFor(a) : /^\s*</.test(textIn(a)) ? 'a page in place of data' : 'a broken answer');

/** Bytes that one answer may have, and things that a list may have: some websites answer every further page of one with something. */
const ANSWER = 24 * 1024 * 1024, THINGS = 40_000;
/** The REST API of one website. Nothing here throws: what cannot be read is undefined. */
export class Rest {
  /**
   * `root`: "https://example.com/wp-json/", or "https://example.com/?rest_route=/" where addresses are plain. `most`: so many things it gives on a page. A plugin can allow
   * fewer than WordPress. `room`: bytes that its lists may have together.
   */
  constructor(private readonly visits: Visits, private readonly root: string, private most = 100, private room = Infinity) {}
  private closed = '';
  private one(path: string, query: Query, max = ANSWER): Promise<Answer> {
    const q = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)])).toString();
    return this.visits.get(`${this.root}${path}${q && (this.root.includes('?') ? '&' : '?') + q}`, { signedIn: true, max, seconds: 25 });
  }
  async ask(path: string, query: Query = {}, max = ANSWER): Promise<Answer> {
    const per = Number(query.per_page ?? 1), a = await this.page(path, query, per, this.most, max);
    // Refused where it is so many, and not behind the last page.
    if (a.status === 400 && Number(query.page ?? 1) === 1) for (const most of [50, 20, 10].filter((x) => x < Math.min(per, this.most))) {
      const b = await this.page(path, query, per, most, max);
      if (b.status === 200) this.most = most;
      if (b.status !== 400) return b;
    }
    return a;
  }
  /** A page of a list with `per` things, put together from smaller ones where the API gives no more than `most`. */
  private async page(path: string, query: Query, per: number, most: number, max: number): Promise<Answer> {
    const n = Math.ceil(per / most), all: unknown[] = [];
    if (n < 2) return this.one(path, query, max);
    let head: Answer | undefined;
    for (let i = (Number(query.page ?? 1) - 1) * n + 1, last = i + n; i < last; i++) {
      const a = await this.one(path, { ...query, per_page: most, page: i }, max), some = a.status === 200 ? jsonIn(a) : undefined, there = total(head ?? a);
      if (!Array.isArray(some) || !some.length) { if (head && there === undefined) break; return a; }
      head ??= a;
      all.push(...some);
      if (there === undefined ? some.length < most : i * most >= there) break;
    }
    return { ...head!, body: new TextEncoder().encode(JSON.stringify(all)) };
  }
  /** All of a list, a hundred at a time. `long`: it has more than there is room for here, or no end. `of`: it has so many, and shows the same ones on each page. */
  async all<T extends { id?: number }>(path: string, query: Query): Promise<{ list: T[]; status: number; last: Answer; long?: true; of?: number }> {
    const list: T[] = [], met = new Set<unknown>();
    for (let page = 1, there = 0; ; page++) {
      const a = await this.ask(path, { ...query, per_page: 100, page }, Math.min(ANSWER, this.room));
      this.room -= a.body.length;
      if (a.tooBig || list.length >= THINGS) return { list, status: 0, last: a, long: true };
      const some = listIn<T>(a);
      there = total(a) ?? there;
      // Behind the last page WordPress answers with 400. Before it that is a broken answer, and so is an empty list: what stands there would be missing without a word.
      if (!some?.length && (page > 1 || there)) return { list, status: (page - 1) * 100 >= there && (some || a.status === 400) ? 200 : a.status === 200 ? 400 : a.status, last: a };
      // A page in place of the list is a refusal too.
      if (!some) return { list, status: a.status === 200 ? 400 : a.status, last: a };
      const more = some.filter((x) => !met.has(x.id));
      for (const x of more) { met.add(x.id); list.push(x); }
      if (!more.length) return { list, status: 200, last: a, ...(there > list.length ? { of: there } : {}) };
      // A page can have fewer than were asked for, and more can stand behind it.
      if (there ? list.length >= there : some.length < 100) return { list, status: 200, last: a };
    }
  }
  async count(path: string, query: Query = {}): Promise<number | undefined> {
    const a = await this.ask(path, { ...query, per_page: 1, _fields: 'id' });
    return a.status === 200 ? total(a) : undefined;
  }

  /**
   * Those who have written an article, each with the address of one. Nobody else is asked for: to somebody who is signed in WordPress names every account, also
   * the customers of a shop. Many websites keep the names closed; then the page of the article may say the name.
   */
  private async writers(newest: WpPost[], articles: number | undefined, home: string): Promise<Pick<OldBlog, 'people' | 'noNames'>> {
    const all = new Map<number, string>(), add = (list: WpPost[]) => { for (const p of list) if (p.author && p.link && !all.has(p.author)) all.set(p.author, p.link); };
    add(newest);
    // Then those who wrote none of the newest hundred.
    for (let had = 0, i = 0; (articles ?? 0) > newest.length && all.size > had && i < 8; i++) {
      had = all.size;
      add(listIn<WpPost>(await this.ask('wp/v2/posts', { author_exclude: [...all.keys()].join(), per_page: 100, _fields: 'author,link' })) ?? []);
    }
    const { list, status } = all.size ? await this.all<WpUser>('wp/v2/users', { include: [...all.keys()].join(), _fields: 'id,name,description,link,avatar_urls' }) : { list: [], status: 200 };
    return { people: [...all].map(([id, article]) => { const said = list.find((u) => u.id === id); return said ? personOf({ ...said, id }, home) : { id, article }; }), ...(status === 200 ? {} : { noNames: status }) };
  }

  /** What there is, or the answer with which the API refuses, and why it does, or the list that is too `long`. `withKey`: signed in, so what is not public can be counted too. */
  async blog(asked: string, page: { lang?: string }, withKey: boolean): Promise<OldBlog | { closed: Answer; why: string; long?: string }> {
    const said = (a: Answer | undefined) => (a?.status === 200 ? jsonIn(a) : undefined), front = await this.ask(''), first = await this.ask('wp/v2/posts', { per_page: 100, _fields: 'id,link,slug,date,date_gmt,categories,author' });
    const newest = listIn<WpPost>(first), terms = { _fields: 'id,name,slug,parent,description,link,count' };
    if (!newest) { const closed = first.status ? first : front; return { closed, why: refusal(closed) }; }
    // Its articles can stand on another website than their WordPress.
    const { home: there = asked } = indexIn<WpIndex>(said(front)), links = newest.flatMap((p) => p.link ?? []), home = URL.canParse(there) && hostOf(there) !== hostOf(asked) && links.filter((x) => pathOn(there, x) !== undefined).length * 2 > links.length ? there.replace(/(?<!\/)\/+$/, '') : asked;
    const [some, settings, categories, tags, writers, pages, pictures, comments, types] = await Promise.all([
      this.ask('wp/v2/posts', { per_page: 8, _fields: 'title,yoast_head_json,aioseo_head_json' }), withKey ? this.ask('wp/v2/settings') : undefined,
      this.all<WpTerm>('wp/v2/categories', terms), this.all<WpTerm>('wp/v2/tags', { ...terms, hide_empty: 'true' }),
      this.writers(newest, total(first), home), this.all<WpPost>('wp/v2/pages', { _fields: 'id,link,slug,title,excerpt', orderby: 'id', order: 'asc' }),
      // Its answer is no list: _fields would choose among the names of the types, and leave none.
      this.count('wp/v2/media'), this.count('wp/v2/comments'), this.ask('wp/v2/types'),
    ]);
    const long = Object.entries({ categories, tags, pages }).filter(([, x]) => x.long).sort(([, a], [, b]) => b.list.length - a.list.length).map(([name, x]) => `${x.list.length} ${name}`)[0];
    if (long) return { closed: first, why: '', long };
    // An article without its categories is not the same article.
    const shut = [categories, tags].find((x) => x.status !== 200)?.last;
    if (shut) return { closed: shut, why: refusal(shut) };
    const own = indexIn<WpIndex & { timezone?: string }>(said(settings)), { posts_per_page: perPage } = own;
    const index: WpIndex = { ...indexIn<WpIndex>(said(front)), ...(own.timezone ? { timezone_string: own.timezone } : {}), ...(own.page_for_posts ? { page_for_posts: own.page_for_posts } : {}) };
    const other: Record<string, number> = {};
    for (const { slug, rest_base } of Object.values(said(types) ?? {}).map((x) => thingIn<{ slug?: string; rest_base?: string }>(x)).filter((x) => x.slug && !PARTS_OF_WP.test(x.slug)).slice(0, 6)) {
      const n = await this.count(`wp/v2/${rest_base ?? slug}`);
      if (n) other[slug!] = n;
    }
    if (withKey) for (const status of ['draft', 'private', 'future']) { const n = await this.count('wp/v2/posts', { status }); if (n) other[`article: ${status}`] = n; }
    const unread = [...[['pages', pages.status === 200 ? undefined : pages.last], ['other kinds of content', said(types) ? undefined : types]].flatMap(([what, a]): [string, string][] => (a ? [[what as string, refusal(a as Answer)]] : [])),
      ...Object.entries({ categories, tags, pages }).flatMap(([what, { list, of }]): [string, string][] => (of ? [[`${of - list.length} of ${of} ${what}`, 'each page of the list shows the same ones']] : []))];
    const zone = zoneOf(index, page.lang, newest.flatMap((p) => momentOf(p.date, p.date_gmt) ?? []));
    const heads = (listIn<WpPost>(some) ?? []).map((p) => ({ title: decodeHtml(raw(p.title)), head: p.yoast_head_json ?? p.aioseo_head_json })), tail = tailOf(heads.map(({ title, head }) => ({ title, full: decodeHtml(String(head?.title ?? '')) })));
    return {
      home, name: decodeHtml(index.name ?? ''), about: decodeHtml(index.description ?? ''), ...(page.lang ? { language: page.lang } : {}), ...(zone ? { zone } : {}),
      articles: total(first) ?? newest.length, ...(pictures !== undefined ? { pictures } : {}), ...(comments ? { comments } : {}), other, slash: slashOf(newest.flatMap((p) => p.link ?? [])), heads: heads.some((x) => x.head), ...(tail && tail.trim() ? { tail } : {}),
      ...inUse(termsOf(categories.list, home), new Set(categories.list.flatMap((t) => (t.count === 0 ? [] : [t.id])))), tags: termsOf(tags.list, home), ...writers, ...(unread.length ? { unread } : {}), ...(this.most < 100 ? { most: this.most } : {}),
      pages: pages.list.map((p) => ({ id: idOf(p), path: pathOn(home, p.link ?? '') ?? '/', title: decodeHtml(raw(p.title)), ...(raw(p.excerpt).trim() ? {} : { empty: true }) })),
      ...(index.page_for_posts ? { listPage: index.page_for_posts } : {}), ...(perPage ? { perPage } : {}), newest: newest.flatMap((p) => pathOf(p, home) ?? []), inFeed: newest.slice(0, IN_FEED).map(idOf),
    };
  }

  /**
   * What some hundred articles say at a glance: the days on which many changed at once, and those with next to nothing of their own to read, like one that is only
   * a list of others. The excerpts say which to look at: WordPress makes them of the first words and puts dots behind them when there are more. The rest is named
   * when it comes.
   */
  async glance(blog: OldBlog): Promise<Pick<OldBlog, 'thin' | 'crowded' | 'unread'>> {
    const short: [id: number, length: number][] = [], thin: Thin[] = [], dates: Dates[] = [], shut = new Set<string>();
    const posts = async (query: Query) => { const a = await this.ask('wp/v2/posts', query), list = listIn<WpPost>(a); if (!list) shut.add(refusal(a)); return list ?? []; };
    const met = new Set<unknown>();
    for (let page = 1; page <= Math.min(5, Math.ceil(blog.articles / 100)); page++) for (const p of await posts({ orderby: 'id', order: 'asc', per_page: 100, page, _fields: 'id,excerpt,date,date_gmt,modified_gmt' })) {
      if (met.has(p.id)) continue;
      met.add(p.id);
      dates.push(datesOf(p));
      const said = decodeHtml(raw(p.excerpt)), own = plainText(said).length;
      if (p.id && own < 400 && (own < said.length || !/(?:…|\.{3})\]?$/.test(said))) short.push([p.id, own]);
    }
    const ids = short.sort((a, b) => a[1] - b[1]).slice(0, 60).map(([id]) => id);
    for (let i = 0; i < ids.length; i += 20) thin.push(...(await posts({ include: ids.slice(i, i + 20).join(), per_page: 20, _fields: 'id,link,slug,title,content' })).flatMap((p) => thinOf(articleOf(p, blog)) ?? []));
    return { thin, crowded: crowdedDays(dates), ...(shut.size ? { unread: [...(blog.unread ?? []), ['articles in the order of their numbers', [...shut].join(', ')]] } : {}) };
  }

  /** How many articles there are: Infinity where the old server does not say it, undefined where it does not answer. */
  private async there(): Promise<number | undefined> {
    const a = await this.ask('wp/v2/posts', { per_page: 1, _fields: 'id' });
    return a.status === 200 ? total(a) ?? Infinity : undefined;
  }
  /**
   * Page `n` of the articles by their numbers: [] behind the last one, undefined when it cannot be read. A firewall or a broken cache gives the same answer as
   * WordPress behind the last one, so how many there are decides.
   */
  private async posts(n: number, per: number, fields: string): Promise<WpPost[] | undefined> {
    const a = await this.ask('wp/v2/posts', { orderby: 'id', order: 'asc', _fields: fields, per_page: per, page: n }), list = listIn<WpPost>(a);
    if (list?.length) return list;
    this.closed = list ? 'an empty list' : refusal(a);
    const there = list || a.status === 400 ? await this.there() : undefined;
    return there === Infinity || (there !== undefined && there <= (n - 1) * per) ? [] : undefined;
  }

  source(blog: OldBlog): Source {
    const names = 'id,link,slug,title,date,date_gmt', fields = `${names},guid,modified_gmt,content,excerpt,author,featured_media,categories,tags,yoast_head_json,aioseo_head_json`;
    return {
      articles: async (n) => {
        const ten = await this.posts(n, PORTION, fields), before = (n - 1) * PORTION;
        if (ten || this.visits.missed) return ten?.map((p) => articleOf(p, blog));
        // One article with which the old server cannot cope must not keep the nine others back. Its name comes without the text.
        const one = async (page: number, what: string) => { const a = await this.ask('wp/v2/posts', { orderby: 'id', order: 'asc', _fields: what, per_page: 1, page }), list = listIn<WpPost>(a), [post] = list ?? []; return { it: post ? articleOf(post, blog) : list && null, why: refusal(a) }; };
        const all = await this.visits.each(Array.from({ length: Math.min(PORTION, Math.max(0, (await this.there() ?? Infinity) - before)) }, (_, i) => before + i + 1), async (page) => {
          const whole = await one(page, fields), name = whole.it ?? (await one(page, names)).it;
          return whole.it || !name ? name : { ...name, unread: whole.why };
        });
        // Where the call may send no more, nobody knows what those are that did not come.
        return all.every((x) => x !== undefined) || (!this.visits.missed && all.some((x) => x)) ? all.flatMap((x) => x ?? []) : undefined;
      },
      names: async (n) => (await this.posts(n, 100, 'id,link,title'))?.map((p) => nameOfPost(p, blog.home)),
      why: () => this.closed,
      files: async (ids) => {
        const out: Library = new Map();
        for (let i = 0; i < ids.length; i += 100) {
          const some = ids.slice(i, i + 100), a = await this.ask('wp/v2/media', { include: some.join(), per_page: 100, _fields: 'id,source_url,alt_text' }), list = listIn<WpFile>(a);
          // Closed to us is an answer too. A break is none.
          if (list || (a.status >= 400 && a.status < 500 && a.status !== 429)) for (const id of some) out.set(id, null);
          for (const f of list ?? []) if (f.id && f.source_url) out.set(f.id, { url: f.source_url, alt: decodeHtml(f.alt_text ?? '') });
        }
        return out;
      },
      heads: async (kind, ids) => {
        const list = listIn<WpTerm>(await this.ask(`wp/v2/${kind}`, { include: ids.join(), per_page: 100, _fields: 'id,yoast_head_json,aioseo_head_json' }));
        return list && new Map(list.flatMap((t): [number, Head][] => { const head = headFrom(t); return t.id && head ? [[t.id, head]] : []; }));
      },
    };
  }
}
/** The categories that articles have (`used`: their numbers or slugs) with those above them, and the others. */
export function inUse(terms: Term[], used: Set<number | string | undefined>): Pick<OldBlog, 'categories' | 'unused'> {
  const bySlug = new Map(terms.map((t) => [t.slug, t])), keep = new Set<Term>();
  for (const t of terms) if (used.has(t.slug) || used.has(t.id ?? '')) for (let x: Term | undefined = t; x && !keep.has(x); x = bySlug.get(x.parent ?? '')) keep.add(x);
  return { categories: terms.filter((t) => keep.has(t)), ...(keep.size < terms.length ? { unused: terms.filter((t) => !keep.has(t)) } : {}) };
}
