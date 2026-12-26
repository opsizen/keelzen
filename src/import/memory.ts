// What an import knows from one call to the next. The old blog as it was read stays in files beside the site (keptAt); what has become of each of its things
// stands in the table meta of the site, where it is written together with the entry. A later call sees there what changed on which side since.
import type { Blob } from '../core/ports.js';
import { sha256Hex } from '../core/sha256.js';
import type { Entry } from '../core/schema.js';
import type { Site, SiteData } from '../core/site.js';
import { wentBack } from '../core/undo.js';
import { isEnding, isName, namesIn, serverAnswers, serverUse } from '../core/urls.js';
import { stableJson } from '../core/util.js';
import type { Lost } from './clean.js';
import { encoded, fileSource, keptAt, readAt, readKept } from './files.js';
import { frontOf, type Plan } from './survey.js';
import { noTrouble, type Heard, type Trouble, type Visits } from './visits.js';
import { Rest, type OldBlog, type Source } from './wordpress.js';

/**
 * `api`: address of its REST API; without one the articles come from a file. `wordpress`: the website of that, where it is another one than that of the articles.
 * `skip`: articles that are to stay behind, by number, slug or address. `keepSettings`: the settings of this website stay as they are.
 */
export interface About { blog: OldBlog; plan: Plan; api?: string; wordpress?: string; skip?: string[]; keepSettings?: boolean }
const aboutAt = (site: string, host: string) => `${keptAt(site, host)}about.json`;
export const knownBlog = (blob: Blob, site: string, host: string) => readKept<About>(blob, aboutAt(site, host));
export async function keepBlog(blob: Blob, site: string, host: string, about: About): Promise<void> {
  await blob.put(aboutAt(site, host), encoded(about));
  // From now on nobody asks for what was read of the file before this one.
  for (const key of await blob.list(`${keptAt(site, host)}read/`)) if (!key.startsWith(readAt(site, about.blog))) await blob.delete(key);
}
export const sourceOf = (blob: Blob, site: string, { blog, api }: About, visits: Visits): Source => (api ? new Rest(visits, api, blog.most).source(blog) : fileSource(blob, site, blog));

/**
 * A first look that one call could not finish: the old website wanted a break, or had more to say than one call may ask for. The next one hears all of it again from here,
 * and goes on behind it. `keyFor`: the website for which its key was given. `blog`: what a file has said, which was read already.
 */
export interface Begun { at: string; asked: string; keyFor?: string; heard: Heard; trouble: Trouble; blog?: OldBlog }
export const begunAt = (site: string, host: string) => `${keptAt(site, host)}look.json`;
/** So long an old website says the same. */
const HOUR = 3600_000;
export async function begunLook(blob: Blob, site: string, host: string): Promise<Begun | undefined> {
  const had = await readKept<Begun>(blob, begunAt(site, host));
  return had && Date.now() - Date.parse(had.at) < HOUR ? had : had?.blog && { ...had, at: new Date().toISOString(), heard: {}, trouble: noTrouble() };
}

/**
 * What a call has heard of ten articles that it could not finish. The next one does not ask for it again, so each gets farther, however few requests an old website allows.
 * `call`: the one that goes on with it.
 */
export interface Half { run: number; call: string; heard: Heard }
export const halfAt = (site: string, host: string) => `${keptAt(site, host)}half.json`;

/** 'left': an article that stayed behind because somebody said so (Behind). 'refused': one that could not come (Refused). */
export type Kind = 'blog' | 'author' | 'category' | 'tag' | 'article' | 'left' | 'refused' | 'file' | 'link';
/** What has become of an article, a category, a tag or an author. */
export interface Kept {
  entry: string;
  /** Another one when it was changed on the old website. */
  mark: string;
  /** The entry as the import has stored it (sumOf). */
  sum: string;
  /** Its addresses on the old website, the present one last, the slugs that it had before, and the present one beside those or where the address does not say it. */
  paths?: string[];
  formerSlugs?: string[];
  slug?: string;
  /** Where the old website shows it too: below its other categories, and its further parts. */
  also?: string[];
  /** The last of its addresses, while something else of the old website still has it here. */
  waits?: string;
  lost?: Lost[];
  /** Files that are not here, with the reason and the words before them in the text, and files found under another name. */
  missing?: [address: string, why: string, after?: string][];
  took?: [address: string, instead: string][];
  /** Something else of it could not be reached, like its public page or the original of a small copy. */
  again?: boolean;
  /** Nobody has said what it tells search engines: why its page did not come, or "" where that was not asked for. */
  unsaid?: string;
  /** The run that has tried it the last time, and what it then wanted to store: when the next one wants the same, nobody has to store it again. */
  run?: number;
  want?: string;
  /** The website has printed its text; a file has it as somebody typed it. */
  printed?: true;
  /** A category or a tag that no article here has had since the import made it. Its entry goes after the articles, and comes back with the first one that has it. */
  unused?: true;
}
/**
 * A file of the old website: its path in the library, with the address where it was found when that names another file, or why it is not there. `said: false`: it came
 * without what the old library says about it, which it gets when that is known. `more`: it may lie under other names, which nobody has tried yet.
 */
export type KeptFile = { path: string; took?: string; run?: number; said?: false } | { why: string; run: number; more?: boolean };
/** Whether this reason (Kept.missing) says that the old website does not have the file either. */
export const isGoneThere = (why: string): boolean => /^HTTP (?:404|410)$|^is not in the old library$/.test(why);
/** An address of the old website that no page of the new one has: where it led there. `why`: nobody could say. */
export interface KeptLink { status: number; to?: string; why?: string; run?: number }
/**
 * One way through the old website, from the first articles to the last. What could not be loaded is tried again in the next run and not before that: so each
 * call gets on, also with a server that never gives in. `next`: the call that goes on with it; any other one begins a new run. `hosts`: servers that refuse
 * files: how many in a row, how many breaks they had since the last file, and why they are not asked any more in this run. `same`: each page of the list of articles
 * showed the same ones, and that were not all. `then`: the step that comes next, from the first one on that changes this website to the end of the report. A new run that
 * begins before that has it too.
 */
export interface Run { id: number; next: string; hosts: Record<string, { no: number; breaks: number; rested?: boolean; shut?: string }>; trouble?: Trouble; same?: true; then?: string }
/**
 * What is kept of an article that stayed behind: its address there, when it has one of its own, what else led to it (Kept), and its date (oldDays). `called`: its slug where
 * WordPress has only "/?p=12" for it. Nothing led to it by this name, but somebody can have left it out by it.
 */
export interface Behind extends Pick<Kept, 'formerSlugs' | 'slug' | 'also'> { path?: string; date?: string; called?: string }
/** What did not come. `path`: its address there, whole where it has none of its own. `locked`: only visitors with a password can read it. */
export interface Refused extends Behind { path: string; title: string; why: string; fix: string; locked?: boolean }
/** Where the check keeps the addresses that it has read. */
export const addressesAt = (site: string, host: string) => `${keptAt(site, host)}addresses.json`;
/** What it has met in the list of the old website and no import has read, like an article that came there since: its address by its number. */
export interface Unmet { unmet?: Record<string, string> }
/** The articles of the old website that are not here, by their numbers: left out, refused, deleted here (`here`: the entries that there are), or never read (Unmet). */
export function stayedBehind(memory: Memory, here: ReadonlySet<string>, { unmet = {} }: Unmet = {}): Map<string, Behind> {
  const all = memory.all<Kept>('article'), out = new Map<string, Behind>();
  for (const [id, { entry, paths, formerSlugs, slug, also }] of all) if (!here.has(entry)) out.set(id, { path: paths?.at(-1), formerSlugs, slug, also });
  for (const [id, x] of [...memory.all<Behind>('left'), ...memory.all<Refused>('refused')]) if (!here.has(all.get(id)?.entry ?? '')) out.set(id, { ...x, path: x.path?.startsWith('/') ? x.path : undefined });
  for (const [id, path] of Object.entries(unmet)) if (!all.has(id) && !out.has(id)) out.set(id, { path });
  return out;
}
/** The names by which the old website finds these today. */
export const namesOfThose = (behind: Iterable<Behind>): Set<string> => new Set([...behind].flatMap(({ path, slug }) => [...(path === undefined ? [] : namesIn(path)), ...(slug ? [slug] : [])]));

/**
 * Where an article was under the slugs that it had before: at its address with that slug in it, and by the slug alone where that address would not find it by this name
 * (UrlTable.near): it has more in its last part, like "/2019/first-steps.html", or the slug is a number. Not where WordPress has something else under this name, like a feed.
 * `root`: the folder of the blog, "" or "/blog".
 */
export function formerPaths({ paths = [], formerSlugs = [], slug }: Partial<Kept>, root: string): string[] {
  const path = paths.at(-1), last = path?.split('/').pop() ?? '', own = slug && last.includes(slug) ? slug : last.replace(/\.\w+$/, '');
  return path === undefined ? [] : formerSlugs.flatMap((x) => { const at = path.slice(0, -last.length) + last.replace(own, () => x); return (!isName(x) || (/\D/.test(x) && at.endsWith(`/${x}`)) ? [at] : [at, `${root}/${x}`]).filter((p) => !isEnding(p)); });
}

/**
 * Below which folder the old website has the lists of its years and months: "/blog" for "/blog/2019/05". Where the number of an article comes early in its address, WordPress puts
 * "date" before them, because a number can look like a year: "/archives/date/2019/05" beside "/archives/14907".
 */
export function yearsBelow({ blog }: About, articles: Map<string, Kept>): string {
  const front = frontOf(blog), early = [...articles].filter(([id, { paths }]) => { const before = new RegExp(`^(.*?)(?<!\\d)${id}(?!\\d)`).exec(paths?.at(-1)?.slice(front.length) ?? '')?.[1]; return before !== undefined && before.split('/').filter((x) => x).length < 3; });
  return early.length * 2 > articles.size ? `${front}/date` : front;
}

/**
 * The days of all articles there, like "2019-05-03": WordPress has a list for each of them, for its month and for its year. The entries say those of the articles that are here; of
 * one that stayed behind the memory keeps it. An import of before did not, and does it with its next run.
 */
export function oldDays(memory: Memory, articles: Iterable<Kept>, entries: SiteData['entries']): string[] {
  const dates = new Map(entries.map((e) => [e.id, e.date])), behind = [...memory.all<Behind>('left').values(), ...memory.all<Refused>('refused').values()];
  return [...new Set([...[...articles].map((x) => dates.get(x.entry)), ...behind.map((x) => x.date)].flatMap((x) => /^\d{4}-\d\d-\d\d/.exec(x ?? '')?.[0] ?? []))].sort();
}

/** The articles here by their names today. An address with one of these is theirs, whoever had the name before. */
export const articlesByName = (entries: SiteData['entries']): Map<string, string> => new Map(entries.filter((e) => e.type === 'article').flatMap((e): [string, string][] => [[e.slug, e.id], ...(e.path ? namesIn(e.path) : []).map((x): [string, string] => [x, e.id])]));

/** Whether the source says which names its articles had before. */
export const tellsNames = ({ blog, api }: About): boolean => api === undefined && blog.formerNames !== false;
/** What to do where nobody has said it; undefined: a file has. */
export const namesMissing = (about: About, memory: Memory): string | undefined => (tellsNames(about) || memory.get('blog', 'names') ? undefined
  : `${about.api ? 'The API of WordPress' : 'This file'} does not say which names the articles had before, and links that still use one would lead nowhere. Import one of the two files that do as well: the export of WordPress, or what old-blog.php writes (https://github.com/opsizen/keelzen/blob/main/docs/move-from-wordpress.md).`);

/** What has another address here than on the old website, because this server needs that one. `leadsOn`: a redirect can start there. `pathOf`: the address of an entry. */
export const movedAway = (memory: Memory, pathOf: (entry: string) => string | undefined): { path: string; now: string; leadsOn: boolean }[] =>
  (['article', 'category', 'tag', 'author'] as const).flatMap((kind) => [...memory.all<Kept>(kind).values()].flatMap(({ entry, paths }) => {
    const path = paths?.at(-1), now = pathOf(entry);
    return path !== undefined && now !== undefined && now !== path && serverUse(path) ? [{ path, now, leadsOn: !serverAnswers(path) }] : [];
  }));

/** The names of the old websites that were imported here, without "www.". */
export function importedFrom({ db }: Site): string[] {
  const out: string[] = [], after = (key: string) => db.get<{ key: string }>('SELECT key FROM meta WHERE key>=? ORDER BY key LIMIT 1', key)?.key ?? '';
  // From one name to the next, past the thousands of keys that one can have.
  for (let host; (host = /^import:(.+?):[a-z]+:/.exec(after(out.length ? `import:${out.at(-1)};` : 'import:'))?.[1]); ) out.push(host);
  return out;
}

/** An entry without what a save changes by itself. */
export const sumOf = (e: Entry): string => sha256Hex(stableJson([e.title, e.slug, e.path ?? '', e.status, e.fields, e.sections, e.seo, e.date ?? ''])).slice(0, 16);

export class Memory {
  constructor(private readonly site: Site, readonly host: string) {}
  private at(kind: Kind): string { return `import:${this.host}:${kind}:`; }
  get<T>(kind: Kind, id: string | number): T | undefined {
    const v = this.site.meta(this.at(kind) + id);
    return v === undefined ? undefined : JSON.parse(v) as T;
  }
  set(kind: Kind, id: string | number, value: Kept | KeptFile | KeptLink | object): void { this.site.setMeta(this.at(kind) + id, JSON.stringify(value)); }
  all<T>(kind: Kind): Map<string, T> { return new Map([...this.site.metaBelow(this.at(kind))].map(([id, v]) => [id, JSON.parse(v) as T])); }
  drop(kind: Kind, id: string | number): void { this.site.db.run('DELETE FROM meta WHERE key=?', this.at(kind) + id); }
  /** The run that a call belongs to: the one that it goes on with, else a new one. `call`: what callOf says of it; undefined: whichever there is. */
  run(call?: string): Run {
    const had = this.get<Run>('blog', 'run');
    return had && (call === undefined || had.next === call) ? had : { id: (had?.id ?? 0) + 1, next: '', hosts: {}, ...(had?.then ? { then: had.then } : {}) };
  }
}
/** A call of the step "articles", as a run remembers the one that goes on with it. */
export const callOf = (page: number, replace: Iterable<string> = []): string => JSON.stringify([page, ...replace]);
/** The call that goes on with an import before it has made its redirects. Until then nobody knows which old addresses lead nowhere. */
export function goesOn({ next, then }: Partial<Run> = {}): { step: string; page?: number; replace?: string[] } | undefined {
  const [page = 1, ...replace] = then === 'articles' && next ? JSON.parse(next) as [number, ...string[]] : [];
  return then && ['blog', 'articles', 'redirects'].includes(then) ? { step: then, ...(page > 1 ? { page } : {}), ...(replace.length ? { replace } : {}) } : undefined;
}
/** An undo or an older version of the draft has taken the entry away, and nobody did it on purpose. */
export const undone = (site: Site, id: string): boolean => wentBack(site, 'entry', id);
