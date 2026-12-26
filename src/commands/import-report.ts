// What import.wordpress says: the end of every answer, what does not come and why, and the report at its end, which compares both websites by name.
import { z } from 'zod';
import { ownNames } from './content.js';
import type { Files } from './import-files.js';
import { LETTERS, inPages, shortened } from './in-pages.js';
import type { SlowCtx } from './registry.js';
import { inShell, sayCall } from '../core/calls.js';
import { ownAddress } from '../core/domain.js';
import { KzError } from '../core/errors.js';
import type { EntryOutline } from '../core/schema.js';
import type { Site, SiteData } from '../core/site.js';
import { buildUrlTable, entryPath, redirectStart, type UrlTable } from '../core/urls.js';
import { cut } from '../core/util.js';
import { breath, encoded, keptAt, readKept, turns } from '../import/files.js';
import { isGoneThere, movedAway, namesMissing, sumOf, undone, type About, type Behind, type Kept, type KeptFile, type Kind, type Memory, type Refused, type Run } from '../import/memory.js';
import { termPath } from '../import/survey.js';
import { hostOf, pathOn, type Visits } from '../import/visits.js';
import type { Name, OldBlog, Source, Term } from '../import/wordpress.js';
import { emptyCategories } from '../render/blog.js';

/** What the steps after the first one share. */
export interface Move {
  ctx: SlowCtx; site: Site; about: About; memory: Memory; visits: Visits; run: Run; source: Source; files: Files; refused: Partial<Refused>[];
  /** The categories by their names (namedLike). */
  names?: Map<string, Term[]>;
  /** Where the search of this website is (searchPage). */
  search?: { at: string | undefined };
  /** What stands where in a type (standsAt). */
  places?: Map<string, Map<string, string>>;
  /** How many articles have got back their mark in the feed (keepNames). */
  marked?: number;
}
export type Next = { cmd: string; input: object };

/**
 * The draft without the texts of its entries, which in a large blog take more memory together than a small host has: what stands where, where redirects lead and which
 * files there are. `fields`: also the dates of the entries, and what they have beside their texts.
 */
export function slimDraft(site: Site, fields = false): SiteData {
  const d = site.loadDraft({ brief: true }), whole = (id: string) => { const e = site.entry(id)!; return { ...e, fields: { ...e.fields, body: '' } }; };
  return { ...d, redirects: site.redirects(), media: new Map(site.mediaList().map((x) => [x.path, x])), ...(fields ? { entries: d.entries.map((x) => whole(x.id)) } : {}) };
}

/** How the calls after the first one name the source. */
export const named = ({ blog, api }: About): { url: string } | { file: string } => (api ? { url: blog.home } : { file: hostOf(blog.home) });

/** Every category and tag of the old website, with its address there. */
export function allTerms({ blog, plan }: About): { kind: 'category' | 'tag'; term: Term; path: string }[] {
  const topics = [...blog.categories, ...(blog.unused ?? [])];
  return ([['category', topics], ['tag', blog.tags]] as const).flatMap(([kind, all]) => all.map((term) => ({ kind, term, path: termPath(term, all, plan[kind]) })));
}
/** The entry of an author, a category or a tag; "": somebody has deleted it here; undefined: it never came, went with an undo, or because no article here had it. */
export function here({ site, memory }: Pick<Move, 'site' | 'memory'>, kind: Kind, id: string | number): string | undefined {
  const had = memory.get<Kept>(kind, id);
  return had && (site.entry(had.entry) ? had.entry : had.unused || undone(site, had.entry) ? undefined : '');
}

/** What the old website is called, and what an author is called whose name nobody knows. */
export const nameOf = ({ name, home }: OldBlog): string => name || hostOf(home);

/** The break that a server gets before the next call, and how many requests of this one were answered: none at all, again and again, says that it is gone. */
export const waiting = (visits: Visits, more = ''): object => (visits.pause === undefined ? {} : { answers: visits.answers, wait: visits.pause, why: `${visits.why} Make the next call in ${visits.pause} seconds.${more}` });
/** Every answer: the numbers (`says`), then the next call, of the import unless it is a whole one, and behind it the lists, which can be long. `after`: what is short enough already. */
export function answer(m: Move, step: string, says: object, next: { step: string; [field: string]: unknown } | Next, lists: Record<string, readonly unknown[]> = {}, after: object = {}): object {
  const { visits } = m;
  return {
    step, ...says, requests: visits.used, seconds: visits.seconds,
    ...waiting(visits, visits.quiet && step === 'articles' ? ' If it is gone for good, add "pictures":false.' : ''),
    next: 'cmd' in next ? next : callFor(m.about, next), ...shortened({ ...(m.refused.length ? { refused: m.refused } : {}), ...lists }, 1.4 * LETTERS), ...after,
  };
}
export const callFor = (about: About, input: { step: string; [field: string]: unknown }): Next => ({ cmd: 'import.wordpress', input: { source: named(about), ...input } });

/** Something that does not come, with the reason. An article is remembered, so that the report names it too until it has come, with what else led to it there (`more`). */
export async function refuse(m: Move, kind: Kind, id: string | number, x: Partial<Refused>, more: Behind = {}): Promise<void> {
  m.refused.push(x);
  if (kind === 'article') await m.ctx.save(() => m.memory.set('refused', id, { ...x, ...more }));
}

/**
 * Why one thing of the old website cannot come, also when nobody has foreseen it: it must not keep all others back. The log of the server says where it was.
 * What is wrong with this host, like a full disk, is no fault of one thing, and ends the call.
 */
export function whyNot({ ctx }: Move, e: unknown): Pick<KzError, 'message' | 'fix'> {
  if (e instanceof KzError) return e;
  const said = e instanceof z.ZodError ? e.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') : [TypeError, RangeError, SyntaxError, URIError].some((x) => e instanceof x) ? (e as Error).message : undefined;
  if (said === undefined) throw e;
  ctx.platform.log('error', 'import.wordpress left something out', { error: String((e as Error).stack ?? e) });
  return { message: `Something in it cannot be read or kept here (${said.slice(0, 300)}).`, fix: 'Report it with this message: https://github.com/opsizen/keelzen/issues.' };
}

// ---------- report ----------

/** A refused article as somebody reads of it. */
function withoutNames(x: Refused | undefined): Partial<Refused> | undefined {
  if (!x) return undefined;
  const { formerSlugs: _, slug: __, also: ___, ...rest } = x;
  return rest;
}

/** What to do about a list whose pages are all the same. */
export const SAME_PAGES = 'The old website shows the same articles on each page of its list. Most often a cache there does not look at what stands behind the "?" of an address: switch it off for the time of the move, and make import.wordpress once more from the step "look".';
/** What to do about files that did not come. */
export const FILES_AGAIN = 'Make import.wordpress once more from the step "look": each run asks for them again. "HTTP 403" and "is a page and no file" mean that a firewall, or a guard against pictures on other websites, keeps them back: let this server in there for the time of the move.';
/** Files that the old website does not have either: only the report says so, where they stood. */
const noneThere = (n: number): string => `The old website does not have ${n === 1 ? 'it' : 'them'} either (HTTP 404). ${inShell('toFinish names each', 'The list below names each')} with the words before it: put another picture there, or leave it. When a browser still shows one on the old website, a guard hides it from this server: let this server in there for the time of the move.`;

const GONE_FILE = 'file that is gone there too';

/** What has to be done by hand for an article. It can have hundreds of files that did not come, all of them for one reason. */
export const leftOf = ({ lost, missing, took }: Partial<Kept>): object | undefined => (lost || missing || took?.length ? shortened({ ...(lost ? { lost } : {}), ...(missing ? { missing } : {}), ...(took?.length ? { took } : {}) }, LETTERS / 3) : undefined);

/** The names of all articles there. `whole`: false where the old website does not say them. `run`: the one that reads them; 0 once its report has begun with them. */
interface There { run: number; page: number; list: Name[]; whole?: boolean }
/** So many at most: a list without an end must not keep the report from its own. */
const NAMES = 100_000;
/**
 * Reads them on until this call may send no more; then `whole` is undefined, and the next call goes on. `page`: that of the report. It takes over what the step "links" of the
 * same run has read, and a report that somebody makes once more reads them anew.
 */
export async function namesThere({ ctx, site, about, memory, visits, run, source }: Move, page?: number): Promise<There> {
  const { blob } = ctx.platform.ports, at = `${keptAt(site.slug, memory.host)}names.json`, had = await readKept<There>(blob, at), out: There = had && (page! > 1 || had.run === run.id) ? had : { run: run.id, page: 1, list: [] };
  if (out.whole !== undefined && page !== 1) return out;
  const met = new Set(out.list.map((x) => x.id));
  while (out.whole === undefined) {
    const some = await source.names(out.page), more = some?.filter((x) => !met.has(x.id)) ?? [];
    for (const x of more) { met.add(x.id); out.list.push(x); }
    if (more.length) out.page++; else if (some?.length) { out.whole = met.size >= about.blog.articles; if (!out.whole) run.same = true; } else if (some || !visits.missed || visits.quiet) out.whole = !!some;
    if (out.list.length >= NAMES) out.whole ??= false;
    if (visits.left <= 0 || visits.late) break;
  }
  if (page && out.whole !== undefined) out.run = 0;
  await blob.put(at, encoded(out));
  return out;
}

/** Something that is here and different on the old website now. `call`: does the same here. */
interface Different { path: string; title: string; entry: string; why: string; call?: string }
const DIFFERENT = 'These are different on the old website now. Nothing goes away here by itself: where you want the same here, make the call that stands beside it.';

/** Categories and tags that have gone there since, or have another address that somebody's change here kept back. `used`: how many articles have each. */
function termsThere({ site, about: { api, blog, plan }, memory }: Move, used: Map<unknown, number>): Different[] {
  const L = site.settings().defaultLocale;
  return ([['category', 'categories'], ['tag', 'tags']] as const).flatMap(([kind, all]) => [...memory.all<Kept>(kind)].flatMap(([slug, had]): Different[] => {
    const type = site.types().get(kind), e = had.sum ? site.entry(had.entry) : undefined, path = e && type && entryPath(type, e, L), t = blog[all].find((x) => x.slug === slug);
    if (!e || path === undefined || e.status !== 'published') return [];
    const said = { path, title: e.title, entry: e.id };
    if (!t) {
      const n = used.get(e.group) ?? 0, why = `${api ? 'The old website has it no more, or no article in it.' : 'No article in the file that was read has it.'}${n ? ` Here ${n === 1 ? 'one has' : `${n} have`} it.` : ''}`;
      return [{ ...said, why, call: n ? sayCall('entries.update', { id: e.id, status: 'draft' }) : sayCall('entries.delete', { id: e.id }) }];
    }
    const there = termPath(t, blog[all], plan[kind]), title = (t.name || t.slug).slice(0, 200);
    if (there === path || !had.paths || had.paths.at(-1) === there) return [];
    return [{ ...said, why: `The old website calls it "${title}" now, at ${there}. Somebody has changed it here, so it stayed.`, call: sayCall('entries.update', { id: e.id, title, slug: t.slug, ...(entryPath(type!, { slug: t.slug, id: '', locale: L }, L) === there ? {} : { path: there }) }) }];
  }));
}

/** What to do with a category or a tag, at `path` with the entry `id`, whose page shows no article. `list`: the page with all of them. */
export const EMPTY = (path: string, id: string, list: string): string => `To take one away and lead its address to the list of all articles: ${sayCall('entries.delete', { id })}, ${sayCall('redirects.set', { from: path, to: list })}.`;
/** The first of some addresses. */
const some = (all: string[], n = 12): string => `${all.slice(0, n).join(', ')}${all.length > n ? ` and ${all.length - n} more` : ''}`;
/**
 * The categories and tags of the old website for which no article is here. They did not come (withoutEmpty in import.ts), and the import leads their addresses to the list of
 * articles; those of an import of before, or that lost their articles here, are there with an empty page.
 */
function emptyTerms(m: Move, draft: SiteData, table: UrlTable): string[] {
  const { site, memory, about } = m, all = allTerms(about).map((x) => ({ ...x, id: here(m, x.kind, x.term.slug) })), empty = emptyCategories({ ...draft, entries: draft.entries.filter((e) => e.status === 'published') });
  const away = all.flatMap(({ id, path }) => (id === undefined && site.redirect(redirectStart(path))?.auto ? [path] : [])), bare = all.flatMap(({ id, path }) => (id && empty.has(id) ? [{ id, path: table.pathOf('entry', id) ?? path }] : [])), [one] = bare;
  return [
    ...(away.length ? [`Categories and tags that no article here has did not come: ${some(away)}. Their addresses lead to the list of all articles; each comes with the first article that has it.`] : []),
    ...(one ? [`Categories and tags here without an article: ${some(bare.map((x) => x.path))}. Their pages are empty. ${EMPTY(one.path, one.id, memory.get<{ list?: string }>('blog', 'made')?.list ?? '/')}`] : []),
  ];
}

export async function report(m: Move, page: number): Promise<object> {
  const { ctx, site, about: { api, blog }, memory } = m, names = await namesThere(m, page);
  if (names.whole === undefined) return answer(m, 'report', { read: names.list.length }, { step: 'report' });
  // Twenty thousand articles take seconds: between the parts everybody else gets a turn.
  await breath();
  const all = memory.all<Kept>('article'), entries = new Map<string, EntryOutline>([...site.outlines('article'), ...site.outlines('category')].map((e) => [e.id, e])), left = memory.all('left'), refused = memory.all<Refused>('refused');
  const article = (id: string) => entries.get(all.get(id)?.entry ?? ''), there = new Map(names.list.map((x) => [String(x.id), { path: pathOn(blog.home, x.address) ?? x.address, title: x.title.slice(0, 200) }]));
  await breath();
  const deletedHere: string[] = [], alreadyThere: string[] = [], notHere: Partial<Refused>[] = [], differentThere: Different[] = [];
  let leftOut = 0;
  for (const [id, x] of there) {
    if (article(id)) { if (!all.get(id)!.sum) alreadyThere.push(x.path); continue; }
    if (left.has(id)) leftOut++;
    else if (all.has(id) && !refused.has(id) && !undone(site, all.get(id)!.entry)) deletedHere.push(x.path);
    else notHere.push({ ...x, ...(withoutNames(refused.get(id)) ?? (m.run.same ? { why: 'It stood on no page of the list of articles there.', fix: 'Import once more when each page of that list shows others.' } : { why: 'It did not come. It may be new there since this import began.', fix: 'Make import.wordpress once more from the step "articles".' })) });
  }
  for (const [id, x] of all) {
    const e = article(id), no = refused.get(id), gone = no?.locked ? 'There only visitors with a password can read it now.' : names.whole && !there.has(id) ? `${api ? 'The old website shows it no more.' : 'It is not in the file that was read.'}` : undefined;
    if (!e || e.status !== 'published' || !x.sum || !(gone || no)) continue;
    differentThere.push({ path: x.paths?.at(-1) ?? `/${e.slug}`, title: e.title, entry: e.id, ...(gone ? { why: gone, call: sayCall('entries.update', { id: e.id, status: 'draft' }) } : { why: `It has changed there, and the new text could not come: ${no!.why} The one from before stayed here.` }) });
  }
  const goneThere = differentThere.filter((x) => x.call).length, wrote = new Map<unknown, string[]>(), used = new Map<unknown, number>(), tagged = new Map<unknown, Set<string>>();
  await breath();
  const draft = slimDraft(site, true), own = ownNames(ctx), came = new Set([...all.values()].map((x) => x.entry)), copies = new Map<string, { n: number; first: string }>();
  await breath();
  for (const { id, type, title, fields, group, seo } of draft.entries) {
    if (type !== 'article') continue;
    const elsewhere = came.has(id) && seo.canonical ? URL.parse(ownAddress(seo.canonical, own))?.host : undefined;
    if (elsewhere) { const had = copies.get(elsewhere); if (had) had.n++; else copies.set(elsewhere, { n: 1, first: id }); }
    const by = wrote.get(fields.author);
    if (by) by.push(title); else wrote.set(fields.author, [title]);
    for (const id of [fields.categories, fields.tags].flat()) used.set(id, (used.get(id) ?? 0) + 1);
    for (const id of [fields.tags ?? []].flat()) tagged.set(id, (tagged.get(id) ?? new Set()).add(group));
  }
  differentThere.push(...termsThere(m, used));
  const lone = [...tagged.values()].filter((x) => x.size === 1).length, hosts = [...copies].sort(([, a], [, b]) => b.n - a.n), notes = [
    // Nobody sees it on the page. An old name of the website can stand in all of them, and no search engine shows them.
    ...(hosts.length ? [`Articles that name another website as the one where their original stands: ${hosts.reduce((all, [, { n }]) => all + n, 0)} (${hosts.slice(0, 5).map(([host, { n }]) => `${host} ${n}`).join(', ')}). Search engines show that one in their place, and the sitemap leaves them out. Where that is wrong, take it away: ${sayCall('seo.set', { entry: hosts[0]![1].first, patch: { canonical: null } })}.`] : []),
    ...(blog.crowded?.length ? [`Many articles changed at once on ${blog.crowded.join(' and ')}. That says nothing of a single one, so it is not taken over.`] : []),
    ...(lone ? [`Tags that only one article has: ${lone} of ${tagged.size}. The page of such a tag shows this article and nothing else.`] : []),
  ];
  await breath();
  // Where nobody says the names, the numbers have to do.
  const known = [...all.keys()].filter(article).length, n = names.whole ? there.size : Math.max(blog.articles, there.size), unnamed = names.whole ? 0 : n - known - leftOut - deletedHere.length - notHere.length;

  const files = [...memory.all<KeptFile>('file').values()], stored = [...new Set(files.flatMap((x) => ('path' in x ? [x.path] : [])))], sizes = new Map(site.mediaList().map((x) => [x.path, x.size])), kinds: Record<string, number> = {};
  const add = (kind: string, n = 1) => { kinds[kind] = (kinds[kind] ?? 0) + n; };
  const others = turns(), open: object[] = [], since: object[] = [];
  for (const x of [...memory.all<Kept>('category').values(), ...all.values()]) {
    // Of an import that ran before there may be the same address twice, which says nothing.
    const e = entries.get(x.entry), took = x.took?.filter(([address, place]) => place !== address) ?? [], left = leftOf({ ...x, took });
    if (!e || !left) continue;
    await others();
    for (const l of x.lost ?? []) add(l.kind);
    for (const [, why] of x.missing ?? []) add(isGoneThere(why) ? GONE_FILE : 'missing file');
    if (took.length) add('file under another name', took.length);
    // Whoever has changed it since may have done all of it.
    const now = site.entry(e.id), changedHere = !!now && !!x.sum && sumOf(now) !== x.sum;
    (changedHere ? since : open).push({ path: x.paths?.at(-1) ?? null, title: e.title, entry: e.id, ...(changedHere ? { changedHere } : {}), ...left });
  }
  const toFinish = [...open, ...since];
  await breath();
  // Authors who still have the name of the website.
  const authors = new Map(site.outlines('author').map((e) => [e.id, e]));
  const nameless = [...memory.all<Kept>('author').values()].flatMap((x) => { const e = authors.get(x.entry), by = wrote.get(x.entry) ?? []; return x.sum && e?.title === nameOf(blog).slice(0, 200) && by.length ? [{ entry: e.id, articles: by.length, like: by.slice(0, 3).map((x) => (x.length > 60 ? `${cut(x, 60)}…` : x)) }] : []; });
  const untold = blog.people.flatMap((p) => { const id = memory.get<Kept>('author', p.id)?.entry ?? '', e = wrote.has(id) && !nameless.some((x) => x.entry === id) ? site.entry(id) : undefined; return p.about === undefined && e && !e.fields.summary ? [e.title] : []; });
  if (untold.length) notes.push(`Whether the old website has some words about its authors could not be read: ${some(untold)}. If it shows them below their articles, write them here under Blog, Authors, "Short bio".`);
  await breath();
  const table = buildUrlTable(draft, { drafts: true });
  await breath();
  notes.unshift(...emptyTerms(m, draft, table));
  const moved = movedAway(memory, (id) => table.pathOf('entry', id)), formerNames = namesMissing(m.about, memory);
  await ctx.save(() => site.setSecret(`import:${memory.host}`, null));
  const pages = inPages({ notHere, differentThere, deletedHere, alreadyThere, moved, authorsWithoutName: nameless, toFinish }), part = pages[page - 1] ?? {};
  return answer(m, 'report', {
    articles: { there: n, here: names.whole ? [...there.keys()].filter(article).length : known, ...(leftOut ? { leftOut } : {}), ...(deletedHere.length ? { deletedHere: deletedHere.length } : {}), ...(alreadyThere.length ? { alreadyThere: alreadyThere.length } : {}), ...(notHere.length + unnamed > 0 ? { notHere: notHere.length + unnamed } : {}), ...(goneThere ? { goneThere } : {}) },
    pictures: { stored: stored.length, MB: Math.round(stored.reduce((n, p) => n + (sizes.get(p) ?? 0), 0) / 1e5) / 10, ...(kinds['missing file'] ? { missing: kinds['missing file'], answer: FILES_AGAIN } : {}), ...(kinds[GONE_FILE] ? { goneThere: { n: kinds[GONE_FILE], answer: noneThere(kinds[GONE_FILE]) } } : {}) }, left: kinds,
    ...(unnamed > 0 ? { unnamed: `The old website does not say what ${unnamed} of its articles are called.` } : unnamed < 0 ? { unnamed: `${-unnamed} of the articles here are not on the old website any more, and it does not say which.` } : {}),
    ...(m.run.same ? { hint: SAME_PAGES } : {}),
    ...(formerNames ? { formerNames } : {}),
    ...(notes.length && page === 1 ? { notes } : {}), ...(toFinish.length ? { unfinished: toFinish.length } : {}), ...(pages.length > 1 ? { page, pages: pages.length } : {}),
  }, { cmd: 'import.check', input: { url: blog.home } }, {}, {
    ...(page < pages.length ? { nextPage: callFor(m.about, { step: 'report', page: page + 1 }) } : {}),
    ...(part.notHere ? { notHere: part.notHere } : {}), ...(part.differentThere ? { differentThere: { answer: DIFFERENT, list: part.differentThere } } : {}), ...(part.deletedHere ? { deletedHere: part.deletedHere } : {}), ...(part.alreadyThere ? { alreadyThere: part.alreadyThere } : {}), ...(part.moved ? { moved: part.moved } : {}),
    ...(part.authorsWithoutName ? { authorsWithoutName: { answer: `They show the name of the website. Give each of them theirs: ${sayCall('entries.update', { id: nameless[0]!.entry, title: '…' })}. Or open their names on the old website and make import.wordpress once more from the step "look".`, list: part.authorsWithoutName } } : {}),
    toFinish: part.toFinish ?? [],
  });
}
