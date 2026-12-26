// import.check: whether every address of an old website leads to what stood there, in the draft of this one. Its addresses are read once, over as many calls as the host
// needs, and kept beside the site, so that the answer comes at once after each redirect, and also when the domain has moved and the old website is gone.
import { z } from 'zod';
import { ownNames, siteDomains } from './content.js';
import { EMPTY, FILES_AGAIN, allTerms, callFor, named, slimDraft, waiting, type Next } from './import-report.js';
import { define, o, type RunCtx } from './registry.js';
import { inShell, sayCall } from '../core/calls.js';
import { ownAddress } from '../core/domain.js';
import { withoutRemoved } from '../core/origin.js';
import type { Redirect } from '../core/schema.js';
import type { SiteData } from '../core/site.js';
import { ENDINGS, blogRoute, isEnding, isName, serverAnswers, shortAddress, type Part } from '../core/urls.js';
import { breath, encoded, readKept, roomOf, turns } from '../import/files.js';
import { Memory, addressesAt, articlesByName, formerPaths, goesOn, isGoneThere, knownBlog, movedAway, namesMissing, namesOfThose, oldDays, sourceOf, stayedBehind, undone, yearsBelow, type About, type Behind, type Kept, type KeptFile, type Run, type Unmet } from '../import/memory.js';
import { MAPS, kindOf, readSitemap, sitemapsOf, unreadFor } from '../import/sitemaps.js';
import { foldersOf, makePages, termPath } from '../import/survey.js';
import { Visits, homeOf, hostOf, mainNameOf, pathOn, textIn } from '../import/visits.js';
import type { Term } from '../import/wordpress.js';
import { emptyCategories } from '../render/blog.js';
import { urlTableOf } from '../render/page.js';
import { linkTo } from '../render/validate.js';

const SITEMAPS = 'feeds and sitemaps', SHORT = 'short addresses', LEFT = 'articles left out', DELETED = 'articles deleted here';
/**
 * The addresses of an old website, each with its kind, as far as they were read. `maps`: sitemaps still to read, once they were looked for; `page`: of the list of articles.
 * `unread`: sitemaps and lists that could not be read, with the reason; "" for one that is asked once more. `gone`: not even its home page answered, so what an import has
 * told is all that anybody can know.
 */
interface Addresses extends Unmet { at: string; home: string; slash?: boolean; kinds: Record<string, string>; maps?: string[]; page: number; done: boolean; unread?: Record<string, string>; gone?: true }
/** As a visitor asks for it: a path, or a short address like "/?p=12". undefined: of another website. */
const askedOn = (home: string, address: string): string | undefined => { if (address.length > 2048) return undefined; const path = pathOn(home, address), short = path === pathOn(home, home) ? /[?&]((?:p|page_id|cat)=\d+)/.exec(address)?.[1] : undefined; return (short && shortAddress(`${path}?${short}`)) ?? path; };

/** So many addresses are checked: more than any blog has, and an end where a website makes them up without one. */
const MOST = 300_000;

/** Reads on until this call may send no more. */
async function read(visits: Visits, { platform, site }: RunCtx, about: About | undefined, out: Addresses): Promise<Addresses> {
  // Nobody has to wait for a website that is gone, down to its home page, where an import has told what there was.
  const { blob } = platform.ports, { home } = visits, front = out.maps ? undefined : await visits.get(`${home}/`), gone = () => !!about && front?.status === 0 && visits.quiet, years = about ? yearsBelow(about, new Memory(site, hostOf(home)).all<Kept>('article')) : '';
  const { memory: room } = roomOf(platform.maxApiBody), known = Object.entries(out.kinds), others = turns();
  let n = known.length, letters = known.reduce((sum, [x]) => sum + x.length, 0), opened = known.filter(([, kind]) => kind === SITEMAPS).length;
  const full = () => n >= MOST || letters >= room || opened >= MAPS;
  const add = async (kind: string, addresses: (string | undefined)[]) => {
    for (const x of addresses) {
      if (full()) return;
      await others();
      const asked = x === undefined ? undefined : askedOn(home, x), had = asked === undefined ? undefined : out.kinds[asked];
      if (asked === undefined || (had ?? 'other') !== 'other') continue;
      if (had === undefined) { n++; letters += asked.length; }
      if (kind === SITEMAPS) opened++;
      out.kinds[asked] = asked.startsWith(`${years}/`) && /^\/\d{4}(?:\/\d\d){0,2}$/.test(asked.slice(years.length)) ? 'dates' : kind;
    }
  };
  if (!out.maps) {
    // The address at which its home page answers has the main name of the old website.
    if (!about && front?.status && hostOf(front.url) === hostOf(home)) out.home = new URL(front.url).origin + new URL(home).pathname.replace(/\/$/, '');
    const maps = await sitemapsOf(visits, home), memory = new Memory(site, hostOf(home)), silent = !maps.read.length && visits.left <= 0;
    if (!readAll(out, 'its sitemaps', silent ? 'no answer' : undefined, gone())) return out;
    // Where nothing answers, the usual names are only guesses.
    out.maps = silent ? [] : [...maps.unread, ...maps.maps];
    if (about) out.slash = about.blog.slash;
    if (about) {
      const { blog, plan } = about;
      await add('pages', blog.pages.map((p) => p.path));
      for (const [kind, url] of [['categories', plan.category], ['tags', plan.tag]] as const) await add(kind, blog[kind].map((t) => termPath(t, blog[kind], url)));
      await add('authors', blog.people.map((p) => p.path));
      await add(SITEMAPS, [plan.feed ?? '/feed']);
    }
    await add('articles', [...memory.all<Kept>('article').values()].map((x) => x.paths?.at(-1)));
    await add('files', [...memory.all<KeptFile>('file')].flatMap(([address, x]) => ('path' in x ? [address] : [])));
    await add(SITEMAPS, maps.read);
    await add('other', maps.pages);
  }
  while (out.maps.length && !full()) {
    const address = out.maps[0]!, a = await visits.get(address), map = a.status === 200 ? readSitemap(textIn(a)) : undefined;
    if (a.later && !a.status) return out;
    const again = !readAll(out, address, unreadFor(a, map));
    // After its break the server is asked for this one first.
    if (again && visits.left <= 0) return out;
    out.maps.shift();
    if (again) out.maps.push(address);
    if (again || !map) continue;
    for (const x of map.maps) {
      await others();
      const path = out.maps.length < MAPS ? pathOn(home, x) : undefined;
      if (path !== undefined && !(path in out.kinds)) out.maps.push(x);
    }
    await add(kindOf(address), map.pages);
    await add(SITEMAPS, [address]);
  }
  const told = new Set<string>(), memory = new Memory(site, hostOf(home)), met = (id: number) => (['article', 'left', 'refused'] as const).some((kind) => memory.get(kind, id));
  for (const source = about && sourceOf(blob, site.slug, about, visits); source && !full() && out.page <= MOST / 100; out.page++) {
    const before = visits.used, some = await source.names(out.page), same = !!some?.length && some.every((x) => told.has(x.address));
    if (!some && visits.left <= 0 && visits.used === before && !gone()) return out;
    if (same) { if (told.size < about!.blog.articles) readAll(out, about!.api ?? 'the file', `shows the same ${told.size} articles on each page of its list`, true); break; }
    for (const x of some ?? []) told.add(x.address);
    if (!readAll(out, about!.api ?? 'the file', some ? undefined : gone() ? 'no answer' : out.page > 1 ? `gives no more than ${(out.page - 1) * 100} of its articles` : 'does not give its articles', gone())) { if (visits.left <= 0) return out; out.page--; continue; }
    if (!some?.length) break;
    await add('articles', some.map((x) => x.address));
    for (const { id, address } of full() ? [] : some) { const path = met(id) ? undefined : askedOn(home, address); if (path !== undefined && !path.includes('?')) { (out.unmet ??= {})[id] = path; letters += path.length; } }
  }
  if (full()) { out.maps = []; readAll(out, 'more addresses', `left out: this website names more than the ${n} that can be checked here${about ? '. Those that import.wordpress has read came first' : ''}`, true); }
  if (gone()) out.gone = true;
  out.done = true;
  return out;
}

/**
 * Notes why something was not read, `why`, or that it was. false: it is to be asked for once more, because old servers stumble now and then; never a third time, and not at all
 * where that is known to be of no use (`last`).
 */
function readAll(out: Addresses, what: string, why: string | undefined, last = false): boolean {
  const unread = (out.unread ??= {}), first = why !== undefined && unread[what] === undefined && !last;
  if (why === undefined) delete unread[what]; else unread[what] = first ? '' : why;
  return !first;
}

/** An address with the entry that it belongs to; a list has none. */
type Owned = [path: string, entry: string | undefined];
const ownOf = (all: Iterable<Kept>): Owned[] => [...all].flatMap(({ paths, entry }): Owned[] => (paths?.length ? [[paths.at(-1)!, entry]] : []));
/**
 * What WordPress answers for its articles, by their numbers, beside the address of each, and no sitemap says; links from outside have these too. It finds each name below a
 * date, and a former one with nothing before it as well, unless an article has that name today. The number of an article is no name, and neither is one of the ENDINGS.
 * `behind`: the articles that are not here, whose names of today are theirs too. `root`: the folder of the blog, "" or "/blog", `years`: that of its years, `days`: those on which it
 * has an article. Where two say the same address, the first is right.
 */
function alsoAnswered(numbered: Map<string, Kept>, behind: Iterable<Behind>, categories: Owned[], root: string, years: string, days: string[], { entries }: SiteData): [kind: string, addresses: Owned[]][] {
  const articles = [...numbered.values()], theirs = namesOfThose(behind), own = ownOf(articles), ours = own.filter(([x]) => !serverAnswers(x)), dates = new Map(entries.map((e) => [e.id, e.date])), today = articlesByName(entries);
  const finds = (name: string) => isName(name) && !isEnding(`/${name}`), dated = ({ entry }: Kept, name: string): string[] => { const at = /^(\d{4})-(\d\d)/.exec(dates.get(entry) ?? ''); return at && finds(name) ? [`${root}/${at[1]}/${at[2]}/${name}`] : []; };
  const of = (entry: string, paths: string[]) => paths.map((path): Owned => [path, entry]);
  return [
    ['dates', days.flatMap((x) => [x.slice(0, 4), x.slice(0, 7), x]).map((x): Owned => [`${years}/${x.replace(/-/g, '/')}`, undefined])],
    ['further addresses of articles', articles.flatMap((x) => of(x.entry, x.also ?? []))],
    ['articles below their date', [...numbered].flatMap(([id, x]) => { const said = x.paths?.at(-1)?.split('/').pop()?.replace(/\.\w+$/, ''), name = said && (x.slug ?? said); return !name || name === id ? [] : of(x.entry, dated(x, name)); })],
    // The folder of articles that have their category in their address.
    ['categories by their name alone', categories.filter(([x]) => own.some(([y]) => y.startsWith(`${x}/`)))],
    ['former addresses of articles', articles.flatMap((x) => [...of(x.entry, x.paths?.slice(0, -1) ?? []), ...((x.paths?.length && x.formerSlugs) || []).filter((name) => !theirs.has(name)).flatMap((name) => of(today.get(name) ?? x.entry, [...formerPaths({ ...x, formerSlugs: [name] }, root), ...dated(x, name), ...(finds(name) ? [`${root}/${name}`] : [])]))])],
    // What this server answers itself (/admin) has none of these, and that is named once.
    ['articles in capitals', ours.map(([x, entry]): Owned => [x.replace(/[a-z]+/g, (y) => y.toUpperCase()), entry])],
    ...ENDINGS.map((x) => x.replace(':n', '2')).map((end): [string, Owned[]] => [`articles with /${end}`, ours.map(([x, entry]): Owned => [`${x}/${end}`, entry])]),
  ];
}

/**
 * The short addresses of WordPress, by the numbers of its articles and pages, which both open with p and with page_id, and of its categories. Without a redirect each of them shows the
 * home page. `home`: the address of that one, whose own number may do so.
 */
function shortOnes(numbered: Map<string, Kept>, behind: Map<string, Behind>, about: About | undefined, categories: Map<string, Kept>, home: string): Owned[] {
  const at = (name: string, id: string | number) => `${home.replace(/\/$/, '')}/?${name}=${id}`, { pages = [], categories: terms = [], unused = [] } = about?.blog ?? {};
  return [
    ...[...numbered].map(([id, x]): Owned => [at('p', id), behind.has(id) ? undefined : x.entry]), ...[...behind.keys()].map((id): Owned => [at('p', id), undefined]),
    ...pages.flatMap((p): Owned[] => (p.path === home ? [] : [[at('page_id', p.id), undefined], [at('p', p.id), undefined]])),
    ...[...terms, ...unused].flatMap(({ id, slug }): Owned[] => (id ? [[at('cat', id), categories.get(slug)?.entry]] : [])),
  ];
}

/** What an address of some kind can be when only its name is found here. Nothing says so of a page: "/munich/team" is not "/berlin/team". */
function partsOf(kind: string): Part[] {
  const parts: Record<string, Part[]> = { tags: ['tag'], authors: ['author'], ...Object.fromEntries(['pages', 'attachments', 'files', 'dates', SITEMAPS, SHORT].map((x) => [x, []])) };
  return parts[kind] ?? (/article/.test(kind) ? ['article'] : /categor/.test(kind) ? ['category'] : ['article', 'item']);
}
/**
 * `empty`: a category or a tag without an article. `notKept`: the server itself answers there, whatever stands on the website. `elsewhere`: it leads to something else than what
 * stood there, which is here at `now`. `waits`: a short address of something that is not here, or a further one of such an article; it goes along with the address that this had,
 * which is counted itself.
 */
type Found = { is: 'same' | 'empty' | 'gone' | 'draft' | 'notKept' | 'missing' | 'waits' } | { is: 'redirect'; to: string } | { is: 'elsewhere'; rule?: Redirect; to?: string; now?: string };
/**
 * What visitors get for an address of some kind once the draft is online and the domain here, and whether that is what stood there: the `entry` that it belongs to. Of another
 * address, like that of a page, nobody knows that. There a redirect is what somebody has decided, but neither a name that something else has too, nor a redirect that an import
 * has made for one of the entries of `known`. `names`: with which a redirect leads to this website itself.
 */
function finder(draft: SiteData, names: string[], known: Set<string | undefined>): (asked: string, kind: string, entry?: string) => Found {
  const live: SiteData = { ...draft, entries: draft.entries.filter((e) => e.status === 'published'), redirects: draft.redirects.map((r) => ({ ...r, to: ownAddress(r.to, names) })) }, table = urlTableOf(live), drafts = urlTableOf(draft, true), counted = table.pagesOf, empty = emptyCategories(live);
  // Lists stand on pages and in categories; to look for one in hundreds of articles takes too long.
  table.pagesOf = (r) => (r.is === 'article' || r.is === 'item' ? 1 : counted(r));
  return (asked, kind, entry) => {
    const hop = table.redirectOf(asked), now = entry === undefined ? undefined : table.pathOf('entry', entry), short = kind === SHORT;
    // Without a redirect a short address opens the home page, or the one of the blog.
    if (!hop) return { is: short && table.shortIn(asked) ? 'waits' : asked.includes('?') ? 'missing' : linkTo(live, table, asked) === 'there' ? (empty.has(table.route(asked)?.id ?? '') ? 'empty' : 'same') : drafts.route(asked) ? 'draft' : serverAnswers(asked) ? 'notKept' : 'missing' };
    const { rule, to, named } = hop, end = to === undefined ? undefined : table.route(to.replace(/[?#].*$/s, '')), lost = to !== undefined && /^\/(?!\/)/.test(to) && linkTo(live, table, to) !== 'there';
    const right = now !== undefined ? end?.kind === 'entry' && end.id === entry : named ? !!end && partsOf(kind).includes(end.is) && !known.has(end.id) : !(rule?.auto && !short && end && known.has(end.id));
    if (short && now === undefined && (lost || !right)) return { is: 'waits' };
    if (now === undefined && (lost || (named && !right)) && (entry === undefined ? !lost && drafts.route(asked) : drafts.pathOf('entry', entry))) return { is: 'draft' };
    if (lost) return { is: 'missing' };
    return !right ? { is: 'elsewhere', ...(named === 'first' ? {} : { rule }), to, now } : to === undefined ? { is: 'gone' } : { is: 'redirect', to };
  };
}

/** A further address of an article that is not here goes where the one goes that it had (`own`): what somebody says of that one is said of all of them. */
function along(x: Found, own: Found | undefined): Found {
  if (own?.is === 'missing' && x.is === 'missing') return { is: 'waits' };
  return x.is === 'elsewhere' && ((own?.is === 'gone' && x.to === undefined) || (own?.is === 'redirect' && x.to === own.to)) ? own : x;
}

/**
 * Which name is the main one: `old` on the old website, `here` on this one. The old website leads its other names to its main one, and browsers keep that for good; when
 * this website leads them the other way, such a visitor goes in a circle. And where several websites stand on a server, it has to know both names, with "www." and without:
 * nobody answers there under one that belongs to none of them.
 */
function mainName(ctx: RunCtx, home: string, { settings }: SiteData): { old: string; here: string | null; answer?: string } | undefined {
  const old = mainNameOf(home), domains = siteDomains(ctx), here = withoutRemoved(ctx.platform, ctx.site.slug, settings).primaryDomain ?? domains[0] ?? null;
  if (old === undefined) return undefined;
  const add = [old, old.startsWith('www.') ? old.slice(4) : `www.${old}`].filter((x) => !domains.includes(x)), lost = add.filter((x) => ctx.platform.siteForHost(x) !== ctx.site.slug), calls = (names: string[]) => names.map((domain) => sayCall('site.domains.add', { domain }));
  const answer = here !== old ? `Keep ${old} as the main name when the domain moves here: ${[...calls(add), sayCall('site.update', { patch: { primaryDomain: old, redirectToPrimary: true } })].join(', ')}, then publish. The old website leads its other names there, and browsers remember that: turned round, they would go in a circle.`
    : lost.length ? `Several websites stand on this server, and it does not know that ${lost.join(' and ')} is this one: who comes by that name would find nothing. ${calls(lost).join(', ')}.` : undefined;
  return { old, here, ...(answer ? { answer } : {}) };
}

const call = (x: object) => sayCall('redirects.set', x);
/** What to do about addresses of one kind that lead nowhere. `articles`: where those stand that are here; a whole folder with one of them is no old one. `again`: the call that leads the short ones on. */
function adviceFor(kind: string, paths: string[], list: string, articles: string[], again: Next): string {
  const [folder, n] = foldersOf(paths)[0]!, all = folder && n > 1 && n >= paths.length * 0.8 && !articles.some((x) => x.startsWith(`${folder}/`)) ? `${folder}/*` : undefined, one = paths[0]!;
  const lead = (to: string) => (all ? `All of them at once: ${call({ from: all, to })}; pages that are here go before it.` : `Each one: ${call({ from: one, to })}.`);
  const gone = `When nothing here stands for it, say so: ${call({ from: all ?? one, code: 410 })}.`, counts = 'What you say of one counts for all its other addresses too: the short one, like /?p=12, its name below a date or alone, and what WordPress puts behind it, like /feed.';
  switch (kind) {
    case LEFT: case DELETED: return `${kind === LEFT ? 'You left them out of the import' : 'Somebody has deleted them here'}. Lead each one to the page that says the same: ${call({ from: one, to: '/…' })}. ${gone} ${counts}`;
    case SHORT: return `They show the home page. One call leads all of them on, each to the address that its article, page or category had: ${sayCall(again.cmd, again.input)}. Then publish.`;
    case 'further addresses of articles': case 'former addresses of articles': return `Make import.wordpress once more from the step "redirects": it leads each to its article. One that is still missing then was the name of two articles; say which of them it is: ${call({ from: one, to: '/…' })}.`;
    case 'categories by their name alone': return `Each one to its category: ${call({ from: one, to: '/…' })}.`;
    case 'articles': return `Make import.wordpress once more from the step "articles": it names those that it cannot move. ${inShell('Make them by hand with entries.create and "path".', 'Make them by hand in the admin, each with its old address in the field "Address".')} ${gone} ${counts}`;
    case 'pages': return `${makePages(paths)} Lead each of the others to the page here that says the same: ${call({ from: one, to: '/…' })}. ${gone} Not to the home page: search engines take that for a missing page.`;
    case 'categories': case 'tags': return `Make import.wordpress once more from the step "blog", or lead them to the list. ${lead(list)}`;
    case 'authors': return lead(list);
    case 'dates': return `Make import.wordpress once more from the step "redirects": it leads each year and each month to the list. By hand: ${call({ from: one.replace(/(\/\d{4}\/\d\d)\/\d\d$/, '$1'), to: list })}; its days go with a month. Not the whole year as "${one.replace(/(\/\d{4})(?:\/\d\d)*$/, '$1')}/*": below it articles are found by the last part of their old addresses.`;
    case 'attachments': return `Pages with nothing but a picture. ${gone}`;
    case 'files': return `Loaded by no article any more. ${gone}`;
    case 'products': return `Lead them to the page that shows what you sell. ${lead('/…')} ${gone}`;
    default: return `Look at some of them. ${lead('/…')} ${gone}`;
  }
}

/** Addresses that lead to something else than what stood there: by one redirect, `like` that of what is here at `now`, or by a name alone. `n`: how many. */
interface Away { from: string; to?: string; code?: number; n: number; like?: string; now?: string }
function answerFor([led]: Away[], [byName]: Away[]): string {
  return ['Something else is there now than on the old website.',
    ...(led ? [`Where a redirect does it, mostly one for a whole folder, an article, a category, a tag or an author is found by the last part of its old address without it. So take it out, unless it is meant so: ${sayCall('redirects.delete', { from: led.from })}.`] : []),
    ...(byName ? [`Where nothing but the last part of the address has told it (byName), make what stood there, or say where visitors are to go, also when they are right there: ${call({ from: byName.from, to: byName.now ?? '/…' })}.`] : [])].join(' ');
}

define({
  name: 'import.check', title: 'Check the addresses of the old website', scope: 'content', openWorld: true,
  description: 'Before the domain of an old website moves here: takes every address of it, from its sitemaps and from what import.wordpress has read, and says for the draft whether the same address is here, one redirect leads on and where to, it is gone as you have chosen (410), it is a category or a tag without an article here (empty), it is only a draft, it leads elsewhere than to what stood there, or it is MISSING, with what to do about each kind. Short addresses like /?p=12 are counted for every article, page and category. That of something that is not here, and the further ones of such an article, wait for what you say of the address that it had (groups: waits). notCounted names what nobody has counted. Works for every website with a sitemap. The addresses are read once (make the call in `next` until there is none), so after each redirects.set you can ask again at once.',
  input: o({
    url: z.string().min(1).max(500).describe('Address of the old website.'),
    fresh: z.boolean().default(false).describe('Reads its addresses once more, when it has new ones.'),
    page: z.number().int().min(1).default(1).describe('Further pages of the lists.'),
    perPage: z.number().int().min(1).max(5000).default(20).describe('Addresses of each kind on a page: for a program that shows them all.'),
  }),
  example: { url: 'https://www.example.com' },
  async run(ctx, input) {
    const { site, platform: { ports: { blob, fetcher } } } = ctx, host = hostOf(homeOf(input.url, 'url')), at = addressesAt(site.slug, host);
    const about = await knownBlog(blob, site.slug, host), kept = await readKept<Addresses>(blob, at), visits = new Visits(fetcher, about?.blog.home ?? kept?.home ?? homeOf(input.url), about && site.secret(`import:${host}`));
    // What was known stays: search engines have it too.
    const old = kept && (!kept.done || !input.fresh) ? kept : { at: site.iso(), home: visits.home, kinds: kept?.kinds ?? {}, unmet: kept?.unmet, page: 1, done: false };
    if (!old.done) {
      await read(visits, ctx, about, old);
      if (!old.done || Object.keys(old.kinds).length) await blob.put(at, encoded(old));
    }
    if (!old.done) return { read: Object.keys(old.kinds).length, done: false, requests: visits.used, seconds: visits.seconds, ...waiting(visits), next: { cmd: 'import.check', input: { url: input.url } } };

    // Between the parts everybody else gets a turn, and in the long one too.
    const others = turns(), draft = slimDraft(site, true), ids = new Set(draft.entries.map((e) => e.id)), memory = new Memory(site, host);
    await breath();
    const all = urlTableOf(draft, true), type = site.types().get('article'), list = memory.get<{ list?: string }>('blog', 'made')?.list ?? (type && blogRoute(all, type, draft.settings.defaultLocale)?.path) ?? '/', front = pathOn(old.home, old.home) ?? '/', root = front.replace(/^\/$/, '');
    await breath();
    const kinds = (['article', 'category', 'tag', 'author'] as const).map((kind) => memory.all<Kept>(kind)), articles = [...kinds[0]!.values()], behind = stayedBehind(memory, ids, old), bare = articles.flatMap((x) => { const n = ids.has(x.entry) ? (x.missing ?? []).filter(([, why]) => !isGoneThere(why)).length : 0; return n ? [{ n, path: x.paths?.at(-1) ?? x.entry }] : []; }), terms = about?.blog.categories ?? [], alone = terms.flatMap((t): Owned[] => { const had = kinds[1]!.get(t.slug); return had ? [[`${root}/${termPath({ ...t, path: undefined }, terms, '{slug}')}`, had.entry]] : []; });
    await breath();
    const also = [...alsoAnswered(kinds[0]!, behind.values(), alone, root, about ? yearsBelow(about, kinds[0]!) : '', oldDays(memory, articles, draft.entries), draft), [SHORT, shortOnes(kinds[0]!, behind, about, kinds[1]!, front)] as const], derived = new Map(also.flatMap(([, x]) => x).reverse());
    await breath();
    // What is said of a thing that is not here is said of its address there: of the short one where it has no other, or where this server answers at that one itself.
    const own = new Map(kinds.flatMap((x) => ownOf(x.values()))), saidAt = (path: string | undefined, short: string) => (path === undefined || serverAnswers(path) ? `${root}/?${short}` : path), left = memory.all('left'), refused = memory.all('refused');
    const why = new Map([...behind].flatMap(([id, x]): [string, string][] => { const had = kinds[0]!.get(id), is = left.has(id) ? LEFT : had && !refused.has(id) && !undone(site, had.entry) ? DELETED : undefined; return is ? [[saidAt(x.path, `p=${id}`), is]] : []; }));
    // With what has come since they were read.
    for (const [path] of ownOf(articles)) old.kinds[path] ??= 'articles';
    for (const [id, x] of behind) { const at = saidAt(x.path, `p=${id}`); derived.delete(at); old.kinds[at] ??= 'articles'; }
    for (const p of about?.blog.pages ?? []) old.kinds[saidAt(p.path, `page_id=${p.id}`)] ??= 'pages';
    for (const [i, kind] of ['categories', 'tags', 'authors'].entries()) for (const [path] of ownOf(kinds[i + 1]!.values())) old.kinds[path] ??= kind;
    for (const { kind, path } of about ? allTerms(about) : []) old.kinds[path] ??= kind === 'tag' ? 'tags' : 'categories';
    for (const [address, x] of memory.all<KeptFile>('file')) { await others(); const path = 'path' in x ? askedOn(old.home, address) : undefined; if (path !== undefined) old.kinds[path] ??= 'files'; }
    await breath();
    const listed = Object.entries(old.kinds), more = also.flatMap(([kind, some]) => [...new Set(some.map(([x]) => x))].filter((x) => !(x in old.kinds)).map((x): [string, string] => [x, kind]));
    await breath();
    const find = finder(draft, [...ownNames(ctx), hostOf(old.home)], new Set(kinds.flatMap((x) => ownOf(x.values()).map(([, entry]) => entry)))), moved = new Map(movedAway(memory, (id) => all.pathOf('entry', id)).map((x) => [x.path, x.now])), names = about && namesMissing(about, memory);
    await breath();
    const ends = new Map<string | undefined, Found>(), groups: Record<string, Partial<Record<Found['is'], number>>> = {}, missing: Record<string, string[]> = {}, empty: string[] = [], drafts: string[] = [], gone: string[] = [], redirects: [string, string][] = [], notKept: { path: string; now: string | null }[] = [], led = new Map<string, Away>(), byName = new Map<string, Away>();
    for (const [i, [path, said]] of [...listed, ...more].entries()) {
      await others();
      // What WordPress would find for a page is no matter while the page is there.
      const base = i < listed.length, entry = own.get(path) ?? (said === 'pages' ? undefined : derived.get(path)), there = find(path.includes('?') || !old.slash ? path : `${path === '/' ? '' : path}/`, said, entry);
      const x = base || !/article/.test(said) ? there : along(there, ends.get(entry)), kind = (x.is === 'missing' && why.get(path)) || said, n = (groups[kind] ??= {});
      if (base && entry !== undefined && own.has(path) && !ids.has(entry)) ends.set(entry, x);
      n[x.is] = (n[x.is] ?? 0) + 1;
      if (x.is === 'missing') (missing[kind] ??= []).push(path);
      else if (x.is === 'elsewhere') {
        // The five more addresses of an article go where its own goes.
        const { rule, to, now } = x, some = rule ? led : byName, at = rule ? rule.from : `${entry ?? path} ${to}`;
        const had = some.get(at) ?? { ...(rule ? { from: rule.from, ...(rule.to ? { to: rule.to } : { code: 410 }), like: path } : { from: path, to }), ...(now === undefined ? {} : { now }), n: 0 };
        some.set(at, { ...had, n: had.n + 1 });
      // Thousands of pictures would hide what somebody has to look at, and so would five more addresses of each article.
      } else if (x.is === 'redirect') { if (kind !== 'files' && base) redirects.push([path, x.to]); }
      else if (x.is === 'empty') empty.push(path); else if (x.is === 'draft') drafts.push(path); else if (x.is === 'gone') { if (base || !/article|short/.test(kind)) gone.push(path); } else if (x.is === 'notKept' && base) notKept.push({ path, now: moved.get(path) ?? null });
    }
    await breath();
    const name = mainName(ctx, old.home, draft), again = about ? callFor(about, { step: 'redirects' }) : { cmd: 'import.wordpress', input: { source: { url: input.url } } }, away = [led, byName].map((x) => [...x.values()].sort((a, b) => b.n - a.n)) as [Away[], Away[]], elsewhere = away.flat().reduce((sum, x) => sum + x.n, 0);
    // Where there are many lists, each shows fewer at a time: an answer has to stay short enough to be read.
    // Of the short addresses that lead nowhere some are enough: one call ends that for all of them.
    const some = missing[SHORT]?.slice(0, input.page === 1 ? 20 : 0), lengths = [redirects, empty, drafts, gone, notKept, ...away, bare, ...Object.entries(missing).flatMap(([kind, x]) => (kind === SHORT ? [] : [x]))].map((x) => x.length), per = Math.min(input.perPage, Math.max(5, Math.floor(input.perPage * 6 / lengths.filter(Boolean).length)) || 1);
    const part = <T>(x: T[]) => x.slice((input.page - 1) * per, input.page * per), unread = Object.entries(old.unread ?? {});
    const pages = Math.ceil(Math.max(1, ...lengths) / per), n = Object.values(missing).reduce((sum, x) => sum + x.length, 0);
    // An import in the middle of its way makes most of what is missing, and nobody may give an address up for it.
    // Those of a file have their numbers from it, and a sitemap has none.
    const met = new Set([...behind].map(([id, x]) => saidAt(x.path, `p=${id}`))), nameless = about && (!about.api || old.unread?.[about.api]) ? listed.reduce((sum, [path, kind]) => sum + (kind === 'articles' && !own.has(path) && !met.has(path) ? 1 : 0), 0) : 0;
    const on = about && goesOn(memory.get<Run>('blog', 'run')), then = on && sayCall('import.wordpress', callFor(about, on).input), wait = on && 'Look at these again when the import has come to its end.';
    return {
      addresses: listed.length + more.length, readOn: old.at, missing: n, groups, requests: visits.used, seconds: visits.seconds,
      ...(input.page < pages ? { page: input.page, pages, next: { cmd: 'import.check', input: { url: input.url, ...(input.perPage === 20 ? {} : { perPage: input.perPage }), page: input.page + 1 } } } : {}),
      ...(!listed.length ? { hint: `No address of this website is known: ${unread.length ? 'its sitemaps could not be read' : 'it has no sitemap'}, and import.wordpress has not read it.` } : on || n || empty.length || drafts.length || elsewhere || (unread.length && !old.gone) ? {} : { hint: `Every old address that is known here leads to what stood there, or where you have said, on a running Keelzen. Redirects that the old website makes itself, in a plugin (Redirection, Yoast, Rank Math) or its .htaccess, stand in no sitemap: take them along with redirects.set, many in one batch or with "Paste many" on the screen Redirects. ${name?.answer ? 'Set its names as said (mainName) and publish, then' : 'After publish'} the domain can move here.` }),
      ...(on ? { unfinished: `The import of this website has stopped at its step "${on.step}", so nobody can say yet which addresses lead nowhere. Go on with it, and make this check at its end: ${inShell(then!, about.api ? sayCall('import.wordpress', { source: named(about) }) : 'run keelzen import wordpress with the same file once more')}.` } : {}),
      ...(name ? { mainName: name } : {}),
      ...(old.slash !== undefined && old.slash !== !!draft.settings.trailingSlash ? { slash: `The old addresses end ${old.slash ? 'with "/", those here do not' : 'without "/", those here with it'}: each shows its page, but names the other one to search engines. ${sayCall('site.update', { patch: { trailingSlash: old.slash } })} keeps them as they were.` } : {}),
      ...(names ? { formerNames: names } : {}),
      ...(unread.length ? { notRead: { answer: old.gone ? `${old.home} does not answer. These are the addresses that import.wordpress has read; its sitemaps can have more. When it answers again, make this call with "fresh":true.` : `What these list is not known here${about ? ', beside what import.wordpress has read' : ''}, so nothing says whether it leads somewhere. Look what they show in a browser, and make this call again with "fresh":true.${about?.api && old.unread?.[about.api] ? ` Where ${about.api} opens only with a key, which the check does not have, import the export file of WordPress too before that: it names all articles.` : ''}`, list: unread } } : {}),
      ...(n ? { nowhere: Object.entries(missing).map(([kind, paths]) => ({ kind, n: paths.length, answer: wait ?? adviceFor(kind, paths, list, [...all.byPath.values()].flatMap((r) => (r.is === 'article' || r.is === 'item' ? [r.path] : [])), again), addresses: kind === SHORT ? some : part(paths) })) } : {}),
      ...(elsewhere ? { elsewhere: { n: elsewhere, answer: wait ?? answerFor(...away), ...(led.size ? { redirects: part(away[0]) } : {}), ...(byName.size ? { byName: part(away[1]) } : {}) } } : {}),
      ...(empty.length ? { empty: { n: empty.length, answer: wait ?? `No published article here has these categories and tags, so their pages show an empty list. ${EMPTY(empty[0]!, all.route(empty[0]!)!.id, list)}`, addresses: part(empty) } } : {}),
      ...(drafts.length ? { drafts: { n: drafts.length, answer: 'They are here, but a draft: publish leaves them out until their status is "published".', addresses: part(drafts) } } : {}),
      ...(notKept.length ? { notKept: { n: notKept.length, answer: 'This server answers at these addresses itself, so neither a page nor a redirect can. What stood there is at its new address (now): use that one in links of your own. Nothing else is to be done.', addresses: part(notKept) } } : {}),
      ...(bare.length ? { pictures: { missing: bare.reduce((sum, x) => sum + x.n, 0), articles: bare.length, answer: FILES_AGAIN, in: part(bare.map((x) => x.path)) } } : {}),
      ...(gone.length ? { gone: part(gone) } : {}), redirects: part(redirects),
      notCounted: about ? `Not counted: pictures and files that no article here uses, the short addresses of pictures, tags, authors and months (/?attachment_id=12, /?tag=winter, /?author=1, /?m=201903)${nameless ? `, those of ${nameless === 1 ? 'an article' : `${nameless} articles`} that only a sitemap names` : ''}, and the old search (/?s=bike). Those with a "?" show the home page.${nameless ? ' A newer export file says the numbers of these articles.' : ''}`
        : 'Not counted: what stands in no sitemap of the old website, like its files, its short addresses (/?p=12) and its search (/?s=bike).',
    };
  },
});
