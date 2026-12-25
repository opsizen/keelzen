// import.wordpress: an old blog moves in, step by step. How it is read stands in src/import; here it becomes settings, entries, files and redirects of the
// draft. A call does as much as a host allows in one and names the next one. Everything may be run again: a thing of the old website is known by its number or
// slug (src/import/memory.ts), and what somebody has changed here since stays as it is.
import { z } from 'zod';
import { setUpBlog } from './blog.js';
import { setRedirect } from './content.js';
import { Files } from './import-files.js';
import { answer, callFor, leftOf, nameOf, named, refuse, report, slimDraft, whyNot, type Move } from './import-report.js';
import { LETTERS, inPages, lettersOf, shortened } from './in-pages.js';
import { MAX_PATH, changedEntry, newEntry } from './items.js';
import { uploadedParts } from './media.js';
import { define, o, type SlowCtx } from './registry.js';
import { sayCall } from '../core/calls.js';
import { entryInstant } from '../core/dates.js';
import { KzError, fail } from '../core/errors.js';
import { childEls, getAttr, parse, walk } from '../core/html/ops.js';
import { withoutPasswords } from '../core/net.js';
import { loadPublished } from '../core/publish.js';
import { slugStr, type Entry } from '../core/schema.js';
import { sha256Hex } from '../core/sha256.js';
import type { Site, SiteData } from '../core/site.js';
import { wentBack } from '../core/undo.js';
import { buildUrlTable, entryPath, namesIn, ownPath, percentCoded, readablePath, redirectStart, routesOf, serverAnswers, serverUse, shortAddress, writtenPath, type Route } from '../core/urls.js';
import { showsSearch } from '../core/used-on.js';
import { cut, escAttr, escHtml, freeName, slugify, stableJson, tryDecode } from '../core/util.js';
import { textMoment } from '../core/words.js';
import { linkTo } from '../render/validate.js';
import { formatDate } from '../i18n/index.js';
import type { OldPicture } from '../import/blocks.js';
import { cleanText, placeNamed, type CleanText, type Lost } from '../import/clean.js';
import { decodeHtml } from '../import/entities.js';
import { breath, keepFiles, roomOf, turns } from '../import/files.js';
import { Memory, articlesByName, callOf, formerPaths, keepBlog, knownBlog, movedAway, namesMissing, namesOfThose, oldDays, sourceOf, stayedBehind, sumOf, tellsNames, undone, yearsBelow, type About, type Behind, type Kept, type KeptFile, type KeptLink, type Kind, type Refused } from '../import/memory.js';
import { articleIn, authorOn, headOf, linksOn, type Head } from '../import/page.js';
import { insteadOf, isCopyOf, isFileAddress, isOwnFile, isSmall, plainAddress, uploadOf } from '../import/pictures.js';
import { foldersOf, makePages, noPage, planOf, termPath, writtenOn, type Plan } from '../import/survey.js';
import { PRIVATE, Visits, hasPassword, homeOf, hostOf, mainNameOf, mayFollow, pathOn, silence, textIn } from '../import/visits.js';
import { PORTION, Rest, filledIn, ownTermTitle, ownTitle, slugOf, type Library, type OldArticle, type OldBlog, type OldFile, type Person, type Source, type Term } from '../import/wordpress.js';

const STEPS = ['look', 'blog', 'articles', 'redirects', 'links', 'report'] as const;
const inputs = o({
  source: o({
    url: z.string().min(1).max(500).optional().describe('Address of the old website. Its REST API is read.'),
    user: z.string().min(1).max(200).optional().describe('Where the API is closed to visitors: a user of the old website, with key.'),
    key: z.string().min(1).max(200).optional().describe('An application password of this user (WordPress: Users > Profile). Send it once. It goes to the old website alone and is forgotten after the last step.'),
    file: z.union([z.string().min(1).max(2000), z.array(z.string().min(1).max(2000)).min(1).max(8)]).optional()
      .describe('Instead of url: the export file of WordPress (XML, also as .gz) or JSON; its https address, or the upload id of media.uploadChunk without done:true. Several where articles, pages and lists are apart. Once it is read, the name of the old website stands for it: "example.com".'),
  }),
  step: z.enum(STEPS).default('look'),
  page: z.number().int().min(1).default(1).describe('Step articles: the ten to begin with. Steps look and report: a further page of their lists, as nextPage says it.'),
  list: z.string().min(1).max(500).optional().describe('Step look: the address of the page that lists the articles, where it was not found.'),
  pictures: z.boolean().default(true).describe('Step articles: false brings the texts alone. A later call without it brings the pictures.'),
  skip: z.array(z.union([z.number().int(), z.string().min(1).max(500)])).max(1000).optional()
    .describe('Articles that stay behind: their numbers there, slugs or old addresses. Say it once, in any step: it counts for all later calls, and [] takes it back. One that has come already is not touched any more; entries.delete removes it for good.'),
  keepSettings: z.boolean().optional().describe('true: the settings of this website stay as they are (the "/" at the end of its addresses, its time zone), whatever changesHere says. Say it once, like skip; false takes it back.'),
  replace: z.array(z.string().min(1).max(500)).min(1).max(50).optional().describe('Step articles: old addresses of articles that are taken once more as they are there now, over what was changed here.'),
  remove: z.boolean().default(false).describe('Step links: also takes the links out that lead to pages which nobody has made here yet. Those to an article that could not come yet stay (waits).'),
});
type Input = z.infer<typeof inputs>;

const inFile = 'With an export file: in WordPress Tools > Export > All content (or wp export on its server). In a shell: keelzen import wordpress export.xml. Else "source":{"file":"https://…"}, an address that nobody can guess, or the upload id of media.uploadChunk without done:true, for a program that sends the file in parts.';
const main = (language: string) => language.split(/[-_]/)[0]!.toLowerCase();

// ---------- look ----------

async function readApi(ctx: SlowCtx, { url, user, key }: Input['source'], list?: string): Promise<{ about: About; visits: Visits; key?: string }> {
  const asked = homeOf(url!, 'source.url'), host = hostOf(asked), given = user && key ? `${user}:${key}` : undefined;
  const visits = new Visits(ctx.platform.ports.fetcher, asked), front = await visits.get(`${asked}/`);
  if (front.why === PRIVATE) fail('url_forbidden', `${asked} is an address in a private network, or leads to one. Keelzen did not ask there.`, `Where the old website runs on this computer or in your own network, start Keelzen with KEELZEN_ALLOW_PRIVATE_FETCH=1 for the time of the move, and make this call again. Else send its public address. ${inFile}`, 'source.url');
  if (!front.status) fail('fetch_failed', `${asked} does not answer.`, `Open it in a browser, and send the address that stands there then. ${inFile}`, 'source.url');
  const { origin } = new URL(front.url), notSent = given ? ' Your user and key were not sent there.' : '';
  if (hostOf(origin) !== host) fail('import_elsewhere', `${asked} leads to another website: ${origin}.${notSent}`, `Where the old website has that name now, send "source":{"url":"${origin}"}. Where that is somebody else's, the old website is not there any more. ${inFile}`, 'source.url');
  if (given && !mayFollow(asked, origin)) fail('import_elsewhere', `${asked} leads to ${origin}, without the "s": on the way there others can read a password.${notSent}`, `Repair https on the old website, or open its REST API for the time of the move and leave user and key out. ${inFile}`, 'source.key');
  const known = given ? undefined : await knownOf(ctx, host), own = given ?? (known && mayFollow(known.blog.home, origin) ? ctx.site.secret(`import:${host}`) : undefined);
  visits.key = own;
  // It may have another main address, with www or with https.
  visits.home = origin + new URL(asked).pathname.replace(/\/$/, '');
  const html = front.status === 200 ? textIn(front) : '', head = html ? headOf(html) : undefined;
  let refused = 404;
  for (const api of new Set([head?.api && URL.parse(head.api, front.url)?.href, `${visits.home}/wp-json/`, `${visits.home}/?rest_route=/`])) {
    const rest = api ? new Rest(visits, api, roomOf(ctx.platform.maxApiBody).memory) : undefined, blog: Awaited<ReturnType<Rest['blog']>> = rest ? await rest.blog(visits.home, { lang: head?.lang }, !!own) : { closed: 404 };
    if (!('closed' in blog)) {
      const plan = await planOf(visits, blog, { head, html }, list);
      if (visits.left > 10) Object.assign(blog, await rest!.glance(blog));
      return { about: { blog, plan, api }, visits, key: own };
    }
    if (blog.long) fail('import_too_big', `${visits.home} has more than the first ${blog.long}, and one call can read no more of them here.`, `Take its export file, which is read piece by piece. Where the old website does not have so many, a plugin there answers every further page of the list with something: switch it off for the time of the move. ${inFile}`, 'source.url');
    if (blog.closed !== 404) refused = blog.closed;
    if (refused !== 404 || visits.left <= 0) break;
  }
  if (visits.pause !== undefined) fail('import_wait', `${visits.home} ${visits.quiet ? 'does not answer' : 'asks for a break'}.`, `Make the same call again in ${visits.pause} seconds.`, 'source.url');
  if (own && /^40[13]$/.test(String(refused))) fail('import_refused', `${visits.home} does not accept this user and key (HTTP ${refused}).`, `Make an application password there: Users > Profile > Application passwords, and send it as source.key with the user name as source.user. ${inFile}`, 'source.key');
  if (refused === 404) fail('import_no_wordpress', `${visits.home} does not answer like a WordPress website.`, `Check the address; WordPress can also be in a folder, like https://example.com/blog. ${inFile}`, 'source.url');
  return fail('import_closed', `The REST API of ${visits.home} is closed to visitors (${refused ? `HTTP ${refused}` : 'no answer'}).`,
    `One of three ways: 1. Open it for the time of the move, most often in the settings of a security plugin. 2. With an application password (Users > Profile > Application passwords): "source":{"url":"${visits.home}","user":"…","key":"…"}, in a shell --user and --key. 3. ${inFile}`, 'source.url');
}

async function readFiles(ctx: SlowCtx, files: string[], list?: string): Promise<{ about: About; visits: Visits }> {
  const { platform, site } = ctx, { blob, fetcher } = platform.ports, kept = files.length === 1 && isName(files[0]!) ? await knownOf(ctx, files[0]!) : undefined;
  if (kept?.api) fail('invalid_input', `${files[0]} was read from its API, and no file of it is here.`, `Send "source":{"url":"${kept.blog.home}"}.`, 'source.file');
  let blog = kept?.blog;
  if (!blog) {
    const parts = await Promise.all(files.map(async (f) => {
      if (/^up[0-9a-z]+-[0-9a-f]{12}$/.test(f)) return await uploadedParts(platform, site.slug, f) ?? fail('upload_not_found', `There is no upload "${f}": it was read already, or it is older than a day.`, 'When it was read, send the name of the old website instead: "source":{"file":"example.com"}. Else upload the file again.', 'source.file');
      if (!/^https?:\/\//i.test(f)) return fail('import_not_begun', `Nothing is known of "${withoutPasswords(f, true)}" here.`, 'Send the upload id of media.uploadChunk, or the https address of the file.', 'source.file');
      const at = URL.parse(f);
      if (!at || hasPassword(at, f)) return fail('invalid_input', at ? 'A user name or a password stands in the address of the file.' : 'This is no address of a file.', 'Put the file for a short time at an address that nobody can guess, or send it with media.uploadChunk.', 'source.file');
      const max = 4 * platform.maxApiBody, a = await new Visits(fetcher, at.origin).get(f, { max, seconds: 60 });
      if (a.status !== 200) fail('fetch_failed', `The file at ${f} cannot be loaded${a.tooBig ? `: it has more than ${Math.floor(max / 1024 / 1024)} MB` : a.status ? ` (HTTP ${a.status})` : ''}.`, 'Check that the address opens in a browser, or send the file with media.uploadChunk.', 'source.file');
      return { read: async function* () { yield a.body; }, drop: async () => {} };
    }));
    blog = await keepFiles(blob, site.slug, parts.map((p) => p.read()), roomOf(platform.maxApiBody));
    for (const p of parts) await p.drop();
  }
  const visits = new Visits(fetcher, blog.home), front = await visits.get(`${blog.home}/`), html = front.status === 200 ? textIn(front) : '';
  if (front.status && hostOf(front.url) === hostOf(blog.home)) blog.home = visits.home = new URL(front.url).origin + new URL(blog.home).pathname.replace(/\/$/, '');
  return { about: { blog, plan: await planOf(visits, blog, { html, head: html ? headOf(html) : undefined }, list) }, visits };
}
const isName = (file: string) => /^[\w-]+(?:\.[\w-]+)*(?::\d+)?$/.test(file) && !/^up[0-9a-z]+-[0-9a-f]{12}$/.test(file);
const knownOf = (ctx: SlowCtx, name: string) => knownBlog(ctx.platform.ports.blob, ctx.site.slug, name.replace(/^www\./, ''));

/** The call that makes a language the main one here, and what that does with what is here. */
function inLanguage(site: Site, L: string): string {
  const s = site.settings(), has = [...site.pages(), ...site.outlines()].some((x) => x.locale === L), homes = site.pages().filter((p) => !p.slug && !p.parent), home = homes.find((p) => p.locale === s.defaultLocale);
  const locales = has ? [...new Set([...s.locales, L])] : [L, ...s.locales.filter((x) => x !== L && x !== s.defaultLocale)];
  const then = !has ? `, and what is marked "${s.defaultLocale}" here, like the home page, is "${L}" from then on`
    : homes.some((p) => p.locale === L) ? '' : `, then ${home ? sayCall('pages.translate', { id: home.id, locale: L }) : sayCall('pages.create', { slug: '', title: '…' })} for a home page in that language`;
  return `${sayCall('site.update', { patch: { locales, defaultLocale: L } })}${then}`;
}
/** What stands in the way of the first step that writes. */
function languageGap({ blog }: About, site: Site): { message: string; fix: string } | undefined {
  const s = site.settings(), L = blog.language && (/^(?:zh|pt)[-_]/i.test(blog.language) ? blog.language.replace('_', '-').replace(/-(\w+)$/, (x) => x.toUpperCase()) : main(blog.language));
  if (!L || main(L) === main(s.defaultLocale)) return undefined;
  return {
    message: `The old website is written in "${L}", and the main language of this one is "${s.defaultLocale}", so the old addresses would not fit.`,
    fix: `Make a new website with "locales":["${L}"]. Or change this one first: ${inLanguage(site, L)}.`,
  };
}
/** One language has its days written in several ways: "29 April 2023" in Britain, "April 29, 2023" in America. */
function daysThere({ blog }: About, site: Site): string | undefined {
  const [, language, region] = /^([a-z]{2,3})[-_]([a-z]{2})$/i.exec(blog.language ?? '') ?? [], own = site.settings().defaultLocale;
  if (!language || main(language) !== main(own)) return undefined;
  const L = `${language.toLowerCase()}-${region!.toUpperCase()}`, [now, there] = [own, L].map((x) => formatDate('2023-04-29', x));
  return now === there ? undefined : `The old website is written in "${L}" and this one in "${own}", so "${there}" there is "${now}" here. To keep the days as they were, make a new website with "locales":["${L}"], or change this one before the next step: ${inLanguage(site, L)}.`;
}

/** Keeps what is known of the old blog, with what somebody has decided: the articles that are to stay behind, and whether the settings here stay. Unsaid it is as `before`. */
async function remember(ctx: SlowCtx, about: About, { skip, keepSettings }: Pick<Input, 'skip' | 'keepSettings'>, before: About | undefined = about): Promise<void> {
  about.skip = skip?.map((x) => slugOf(String(x))) ?? before?.skip ?? [];
  about.keepSettings = keepSettings ?? before?.keepSettings ?? false;
  await keepBlog(ctx.platform.ports.blob, ctx.site.slug, hostOf(about.blog.home), about);
}
const staysBehind = ({ blog, skip = [] }: About, a: { id: number; slug?: string; path?: string }): boolean => skip.some((x) => x === String(a.id) || x === a.slug || (a.path !== undefined && pathOn(blog.home, x) === a.path));

/** What the step "blog" remembers: the address of the list, that of the old one where it could not have that, and that nobody wanted other settings. */
interface Made { list?: string; insteadOf?: string; settingsKept?: boolean }
/**
 * The address for the page that lists the articles: the old one, where a page can have it. In a folder that takes a page above it here, which nobody makes unasked.
 * undefined: blog.setup finds the list that is here, or puts it at /blog.
 */
function listAt(site: Site, memory: Memory, { list }: Plan): string | undefined {
  const table = site.addresses(), isPage = (path: string | undefined) => path !== undefined && table.byPath.get(path)?.kind === 'page', made = memory.get<Made>('blog', 'made'), above = list?.replace(/\/[^/]*$/, '');
  if (list === undefined || isPage(list)) return list;
  // There is one list already, also when a page has come above the old address since.
  if (made?.insteadOf === list && isPage(made.list)) return made.list;
  return serverUse(list) || (list !== '/' && noPage([list])) || (above && !isPage(above)) ? undefined : list;
}
/** What becomes of an old list that no page here can stand for at its address. */
function listMoves(site: Site, memory: Memory, plan: Plan): string[] {
  const { list = '/' } = plan, above = list.replace(/\/[^/]*$/, ''), top = above.split('/')[1];
  if (list === '/' || memory.get('blog', 'made') || listAt(site, memory, plan) === list) return [];
  return [`${list} lists the articles on the old website. Here their list goes where the addresses of the articles begin, to the home page or to a page like /blog, and ${list} leads there.${above && !noPage([list]) && !serverUse(list) && /[a-z]/.test(top!) ? ` To keep its address, make the page above it before the next call: ${sayCall('pages.create', { slug: top, title: '…' })}${above.includes('/', 1) ? ', and those below it with "parent"' : ''}.` : ''}`];
}
/**
 * What the old blog needs of the settings of this whole website: its form of addresses, and its time zone where nobody has chosen one here (the first page takes that of
 * the browser unasked). Somebody who has set them otherwise since the first import had a reason, and they stay; an undo or an older version of the draft is none.
 */
function settingsFor(site: Site, memory: Memory, { blog, keepSettings }: About): { trailingSlash?: boolean; timezone?: string } {
  const s = site.settings(), made = memory.get<Made>('blog', 'made'), first = !made || made.settingsKept || !site.types().has('article'), may = (key: string) => !keepSettings && (first || wentBack(site, 'settings', 'site', key));
  return { ...(!!s.trailingSlash !== blog.slash && may('trailingSlash') ? { trailingSlash: blog.slash } : {}), ...(blog.zone && blog.zone !== s.timezone && ['UTC', site.meta('timezone_of_browser')].includes(s.timezone) && may('timezone') ? { timezone: blog.zone } : {}) };
}
/** What becomes of the addresses that visitors of this website know already. */
function movesHere(site: Site, slash: boolean | undefined): string[] {
  const live = slash === undefined ? null : loadPublished(site), all = live ? routesOf(live).map((r) => [writtenPath(r.path, !slash), writtenPath(r.path, slash)]).filter(([was, is]) => was !== is) : [];
  return all.length ? [`This website is online, and the step "blog" gives its own addresses the form of the old ones: ${all[0]!.join(' becomes ')}${all.length > 1 ? `, and ${all.length - 1} more change in the same way` : ''}. The former ones go on working. To keep them as they are, make the next call with "keepSettings":true; the old addresses find their pages then too.`] : [];
}
/** A category or a tag with another slug is still the same one while it has its number there: what is known of it goes on under the new slug. */
function sameTerms(memory: Memory, before: OldBlog | undefined, now: OldBlog): void {
  for (const [kind, all] of [['category', 'categories'], ['tag', 'tags']] as const) {
    const was = new Map(before?.[all].map((t) => [t.id, t.slug])), moves = now[all].flatMap((t) => { const from = t.id === undefined ? undefined : was.get(t.id), had = from === undefined || from === t.slug ? undefined : memory.get<Kept>(kind, from); return had ? [{ from: from!, to: t.slug, had }] : []; });
    for (const { from } of moves) memory.drop(kind, from);
    for (const { to, had } of moves) memory.set(kind, to, had);
  }
}

/** What can be long in the answer of the first step. That call has read all of it, so further pages ask the old website for nothing. */
const listsOf = (about: About) => inPages({
  littleText: (about.blog.thin ?? []).filter((x) => !staysBehind(about, { ...x, slug: x.path?.split('/').pop() })).map((x) => ({ ...x, title: x.title.slice(0, 200) })),
  pagesThere: about.blog.pages.filter((p) => p.path !== about.plan.list).map(({ path, title }) => ({ path, title: title.slice(0, 200) })),
}, 60);

async function look(ctx: SlowCtx, input: Input): Promise<object> {
  const { url, file } = input.source;
  if (!url === !file) fail('invalid_input', 'Send source.url or source.file.', 'Example: {"source":{"url":"https://www.example.com"}}.', 'source');
  if (input.page > 1) {
    const { about } = await open(ctx, input), lists = listsOf(about);
    return { step: 'look', page: input.page, pages: lists.length, next: callFor(about, { step: 'blog' }), ...(input.page < lists.length ? { nextPage: callFor(about, { step: 'look', page: input.page + 1 }) } : {}), ...lists[input.page - 1] };
  }
  if (!input.source.user !== !input.source.key) fail('invalid_input', 'A user and a key belong together.', 'Send source.user and source.key, or neither.', input.source.user ? 'source.key' : 'source.user');
  const { about, visits, key } = { key: undefined, ...(url ? await readApi(ctx, input.source, input.list) : await readFiles(ctx, [file!].flat(), input.list)) };
  const { blog, plan } = about, host = hostOf(blog.home), name = mainNameOf(blog.home), gap = languageGap(about, ctx.site), days = daysThere(about, ctx.site), kinds = Object.entries(blog.other).sort((a, b) => b[1] - a[1]), other = kinds.slice(0, 20), unnamed = blog.people.filter((p) => !p.name && (blog.noNames !== undefined || !p.article)), memory = new Memory(ctx.site, host), here = memory.all('article').size, nameless = namesMissing(about, memory), before = await knownOf(ctx, host);
  await remember(ctx, about, input, before);
  await ctx.save(() => { memory.set('blog', 'run', { ...memory.run('look'), next: callOf(1) }); ctx.site.setSecret(`import:${host}`, key ?? null); sameTerms(memory, before?.blog, blog); });
  const folders = foldersOf(blog.newest), lists = listsOf(about), thin = lists.flatMap((x) => x.littleText ?? []), pages = lists.flatMap((x) => x.pagesThere ?? []), odd = noPage(pages.map((p) => p.path)), changesHere = settingsFor(ctx.site, memory, about);
  return {
    step: 'look', website: { address: blog.home, name: blog.name, about: blog.about, language: blog.language ?? null, timezone: blog.zone ?? null },
    ...(name ? { mainName: `The main name of the old website is ${name}. Keep it as the main one here: the old website leads its other names there, and browsers remember that. import.check says on the day of the move whether it is set.` } : {}),
    found: { articles: blog.articles, pages: blog.unread?.some(([what]) => what === 'pages') ? null : blog.pages.length, categories: blog.categories.length, tags: blog.tags.length, authors: blog.people.length, pictures: blog.pictures ?? null, comments: blog.comments ?? 0, ...Object.fromEntries(other) },
    addresses: {
      endWithSlash: blog.slash, list: plan.list ?? null, perPage: plan.perPage ?? null, articles: plan.article ?? folders.slice(0, 12).map(([folder, n]) => `${folder}/… (${n} of the newest ${blog.newest.length})`), category: plan.category, tag: plan.tag, author: plan.author, feed: plan.feed ?? null,
    },
    comes: 'All published articles with the pictures that they use, dates, authors, categories and tags, at their old addresses; title, description and noindex for search engines; redirects from the feed, the sitemaps, the pictures and the short addresses.',
    stays: [
      ...(pages.length ? [`${pages.length} pages: make those that are still needed (pagesThere), with the same addresses${odd ? `; a page has only a to z, digits and hyphens in its address, so one like ${odd} gets another, with a redirect from the old one` : ''}.`] : []), ...(blog.comments ? [`${blog.comments} comments.`] : []),
      ...other.map(([kind, n]) => `${n} × ${/^[\p{L}\p{N} _&:-]{1,60}$/u.test(kind) ? kind : JSON.stringify(cut(kind, 60))}.`), ...(kinds.length > other.length ? [`${kinds.length - other.length} more kinds of content.`] : []), 'Menus, forms, the design, members, orders and what plugins keep.',
    ],
    ...(here ? { alreadyHere: here } : {}), ...(about.skip?.length ? shortened({ skip: about.skip }, LETTERS / 6) : {}), ...(Object.keys(changesHere).length ? { changesHere } : {}),
    before: [
      ...(gap ? [`${gap.message} ${gap.fix}`] : []), ...(days ? [days] : []),
      ...movesHere(ctx.site, changesHere.trailingSlash),
      ...(plan.list ? [] : ['The page that lists the articles was not found. Look for it on the old website and make this call again with "list":"/its-address"; else it goes here where the addresses of the articles begin: to the home page, or to a page like /blog.']),
      ...listMoves(ctx.site, memory, plan),
      ...(plan.guessed ? [`Nobody has seen whether ${plan.list} lists the articles: it is the only empty page. If another one does, make this call again with "list":"/its-address".`] : []),
      ...(thin.length ? [`Articles with next to no text of their own: ${thin.length} (littleText). What they showed does not come over. Leave them out with "skip":${JSON.stringify(thin.slice(0, 3).map((x) => x.id))} in the next call, or they come with the few words that they have.`] : []),
      ...(blog.unread ? [`Not everything could be read there: ${blog.unread.map(([what, why]) => `${what} (${why})`).join(', ')}. Make this call once more later, or look on the old website what else it has.`] : []),
      ...(blog.odd ? [`${blog.odd.n === 1 ? 'One line of the file is no JSON and was left out' : `${blog.odd.n} lines of the file are no JSON and were left out, the first`}: "${blog.odd.first}". A warning of PHP does no harm.`] : []),
      ...(blog.counted ? [`The old website counts ${blog.counted} published articles, and ${blog.counted - blog.articles} of them are not in this file. Write it once more, or read the website from its address.`] : []),
      ...(plan.google ? [`Google knows the owner by a code in the old home page. Keep it: ${sayCall('site.update', { patch: { seo: { verification: { google: plan.google } } } })}.`] : []),
      ...(blog.noNames !== undefined && unnamed.length ? [`The old website does not say what its authors are called (${blog.noNames ? `HTTP ${blog.noNames}, most often a security plugin` : 'no answer'}). Where the pages of their articles do not say it either, each of them (${unnamed.length}) has the name of the website here, until a later run finds the names open or somebody fills them in: the report lists them. To have them now, open the list of users there for the time of the move, or send "user" and "key" (in a shell --user and --key), or take the export file.`]
        : unnamed.length ? [`${unnamed.length} of the authors have no name that readers may see (only an e-mail address). Each of them has the name of the website here until somebody fills theirs in: the report lists them.`] : []),
      ...(plan.hidden ? ['The old website tells search engines to stay away. Its articles come without that.'] : []),
      ...(nameless ? [nameless] : []),
    ],
    requests: visits.used, seconds: visits.seconds, next: callFor(about, { step: 'blog' }),
    ...(lists.length > 1 ? { page: 1, pages: lists.length, nextPage: callFor(about, { step: 'look', page: 2 }) } : {}), pagesThere: [], ...lists[0],
  };
}

// ---------- storing one thing ----------

type Outcome = 'made' | 'updated' | 'same' | 'changedHere' | 'changedThereToo' | 'deletedHere' | 'alreadyThere' | 'leftOut';
interface Want { type: 'article' | 'category' | 'tag' | 'author'; title: string; slug: string; path?: string; fields: Record<string, unknown>; seo?: Record<string, unknown>; date?: string; updatedAt?: string }
const filled = (x: Record<string, unknown> = {}) => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined && v !== ''));
const emptied = (x: Record<string, unknown> = {}) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v === undefined || v === '' ? null : v]));

/** Something of it is not here, or only its small copy. Each run tries that once more. */
const isPart = (x: Kept): boolean => !!(x.again || x.missing || x.took?.some(([, instead]) => isSmall(instead)));
/** Why a thing of the old website does not come once more: it is as it was, or somebody has changed or deleted it here. */
function settled({ site, memory, run }: Move, kind: Kind, id: string | number, mark: string): Outcome | undefined {
  const had = memory.get<Kept>(kind, id), now = had && site.entry(had.entry);
  if (!had) return undefined;
  if (!now) return undone(site, had.entry) ? undefined : 'deletedHere';
  if (!had.sum) return 'alreadyThere';
  if (sumOf(now) !== had.sum) return had.mark === mark ? 'changedHere' : 'changedThereToo';
  return had.mark === mark && (had.run === run.id || !isPart(had)) ? 'same' : undefined;
}
/** The old address, or where this server needs that one itself (/api/clients, /mcp) the one that the type makes, or one below the list of the blog. */
function freeAddress({ memory }: Move, old: string | undefined, usual: string | undefined, type: Want['type'], slug: string): string | undefined {
  if (old === undefined || !serverUse(old)) return old;
  const { list = '/' } = memory.get<Made>('blog', 'made') ?? {};
  return usual !== undefined && !serverUse(usual) ? usual : `${list === '/' ? '/blog' : list}${type === 'article' ? '' : `/${type}`}/${slug}`;
}
/**
 * The slug and the address for a thing of the old website; `path` is one of its own, which its type does not make. A type has each slug once, and two can come to the same one:
 * "seo" is the name of an article, and what Latin letters leave of "seoとは". It belongs to the one that has this name there. The other one gets a free slug, also when it came first:
 * its address stands beside it, so nobody sees that. What somebody has made or changed here keeps its slug, and then the address of this one stands beside it too.
 */
function placeOf({ ctx, site, memory }: Move, kind: Kind, want: Want, { slug, at, usual, now }: { slug: string; at?: string; usual?: string; now?: Entry }): { slug: string; path?: string } {
  // By the index: every article asks this, and there can be thousands.
  const L = now?.locale ?? site.settings().defaultLocale, holder = (x: string) => site.db.get<{ id: string }>('SELECT id FROM entries WHERE type=? AND locale=? AND slug=?', want.type, L, x)?.id;
  const has = slug ? holder(slug) : undefined, free = () => freeName(slug, (x) => holder(x) !== undefined);
  if (has === undefined || has === now?.id) return { slug, path: at === usual ? undefined : at };
  const it = site.entry(has)!, sum = sumOf(it), ours = [...memory.all<Kept>(kind)].filter(([, x]) => x.entry === it.id && x.sum === sum);
  if (slug !== want.slug || !it.path || !ours.length) return { slug: now?.slug ?? free(), path: want.path === undefined ? undefined : at };
  const moved = site.putEntry(ctx.actor.name, { ...it, slug: free() });
  for (const [id, x] of ours) memory.set(kind, id, { ...x, sum: sumOf(moved) });
  return { slug, path: at === usual ? undefined : at };
}
/** Makes or renews the entry of one thing of the old website. Within ctx.save. `over`: also when it was changed here. */
function put(m: Move, kind: Kind, id: string | number, mark: string, want: Want, more: Partial<Kept> = {}, over = false): Outcome {
  const { ctx, site, memory } = m, is = over ? undefined : settled(m, kind, id, mark);
  if (is) return is;
  const had = memory.get<Kept>(kind, id), L = site.settings().defaultLocale, type = site.types().get(want.type)!;
  let now = had && site.entry(had.entry);
  // The type makes most of the old addresses. The others stay as addresses of their own.
  const name = slugStr.safeParse(want.slug).success ? want.slug : slugify(want.slug), usual = entryPath(type, { slug: name, id: '', locale: L }, L), at = freeAddress(m, (want.path?.length ?? 0) > MAX_PATH ? usual : want.path ?? usual, usual, want.type, name);
  const paths = [...new Set([...(had?.paths ?? []), ...(want.path ? [want.path] : [])])], kept = { want: markOf(want), ...more, ...(paths.length ? { paths } : {}), run: m.run.id };
  // Tried once more, with the same end.
  if (now && had && !over && had.mark === mark && had.want === kept.want) { memory.set(kind, id, { entry: had.entry, mark, sum: had.sum, ...kept }); return 'same'; }
  if (!now) {
    const there = site.outlines(want.type).find((e) => e.locale === L && entryPath(type, e, L) === at);
    // Somebody has made it here. What belongs to it finds it, and it stays as it is.
    if (there && !over) { memory.set(kind, id, { entry: there.id, mark, sum: '', ...kept }); return 'alreadyThere'; }
    if (there) now = site.entry(there.id);
  }
  const { slug, path } = placeOf(m, kind, want, { slug: name, at, usual, now });
  const next = now ? changedEntry(ctx, now, { title: want.title, ...(slug ? { slug } : {}), path: path ?? null, fields: emptied(want.fields), seo: emptied(want.seo), date: want.date })
    : newEntry(ctx, { type: want.type, title: want.title, ...(slug ? { slug } : {}), ...(path ? { path } : {}), fields: filled(want.fields), seo: filled(want.seo), ...(want.date ? { date: want.date } : {}) });
  // The day of its last change there, which readers and search engines know.
  const e = site.putEntry(ctx.actor.name, { ...next, ...(want.updatedAt ? { updatedAt: want.updatedAt } : {}) });
  memory.set(kind, id, { entry: e.id, mark, sum: sumOf(e), ...kept });
  return now ? 'updated' : 'made';
}
/** The same as a transaction. What the website refuses is named and keeps nothing else back. */
async function store(m: Move, kind: Kind, id: string | number, mark: string, want: Want, more?: Partial<Kept>, over?: boolean): Promise<Outcome | 'refused'> {
  try { return await m.ctx.save(() => put(m, kind, id, mark, want, more, over)); } catch (e) {
    const no = whyNot(m, e);
    await refuse(m, kind, id, { ...(want.path ? { path: want.path } : {}), title: want.title, date: want.date, why: no.message, fix: no.fix });
    return 'refused';
  }
}
/** How many of each outcome, and those that somebody should know of, by their address. */
class Outcomes {
  private readonly n: Partial<Record<Outcome | 'refused', number>> = {};
  readonly named: Partial<Record<Outcome, string[]>> = {};
  add(x: Outcome | 'refused', name: string): void {
    this.n[x] = (this.n[x] ?? 0) + 1;
    if (x !== 'made' && x !== 'updated' && x !== 'same' && x !== 'refused') (this.named[x] ??= []).push(name);
  }
  get numbers(): object { return { made: 0, ...this.n }; }
  toJSON(): object { return { ...this.numbers, ...shortened(this.named, LETTERS / 6) }; }
}
const markOf = (...x: unknown[]) => sha256Hex(stableJson(x)).slice(0, 16);
/** What the entry of an old address (`path`) tells search engines. `own`: the title and the description, where they say something of their own. */
function seoOf({ about: { blog, plan } }: Move, head: Head | undefined, path: string | undefined, own: Pick<Head, 'title' | 'description'>): Record<string, unknown> {
  const canonical = head?.canonical && pathOn(blog.home, head.canonical);
  return {
    title: own.title ? cut(own.title, 200) : undefined, description: own.description ? cut(own.description, 400) : undefined, noindex: (head?.noindex && !plan.hidden) || undefined,
    canonical: canonical === undefined ? (/^https?:\/\//.test(head?.canonical ?? '') ? head!.canonical : undefined) : canonical === path ? undefined : canonical,
  };
}

// ---------- blog: settings, types, list, authors, categories, tags ----------

/** What an author, a category or a tag says of itself. A file does not always have it; then what came before stays. */
const said = ({ site, memory }: Move, kind: Kind, id: string | number, about: string | undefined): string => about ?? String(site.entry(memory.get<Kept>(kind, id)?.entry ?? '')?.fields.summary ?? '');
/** Each author has an entry of their own, also without a name that readers may see: then it has the name of the website, until a later run or somebody here knows better. */
async function putAuthor(m: Move, p: Person): Promise<Outcome | 'refused' | undefined> {
  const { ctx, site, memory, files, visits, about: { blog } } = m, had = memory.get<Kept>('author', p.id);
  // An earlier import gave one entry to all who had no name.
  const shared = !!had?.sum && [...memory.all<Kept>('author')].some(([id, x]) => id !== String(p.id) && x.entry === had.entry && x.sum === had.sum);
  if (shared) await ctx.save(() => memory.drop('author', p.id));
  else if (!p.name && had && site.entry(had.entry)) return 'same';
  const about = shared ? p.about ?? '' : said(m, 'author', p.id, p.about), photo = p.photo && /gravatar\.com\/avatar\//.test(p.photo) ? p.photo.replace(/\?.*$/, '?s=512&d=404') : p.photo;
  const face = photo && p.name && !visits.quiet ? await files.bring(photo) : {};
  if (!face || !(await ctx.save(() => files.keep()))) return undefined;
  const slug = p.name ? p.path?.split('/').pop() ?? slugify(p.name) : '', free = !!p.path || !site.outlines('author').some((e) => e.slug === slug && e.id !== had?.entry);
  const want: Want = { type: 'author', title: cut(p.name ?? nameOf(blog), 200), slug: free ? slug : '', ...(p.name && p.path ? { path: p.path } : {}), fields: { summary: about, photo: face.path && `/media/${face.path}` } };
  return store(m, 'author', p.id, markOf(p.name, about, p.path), want, face.why ? { missing: [[photo!, face.why]] } : {});
}

/** What a category or a tag that came before tells search engines here. */
const toldHere = ({ site, memory }: Move, kind: 'category' | 'tag', slug: string): Head => site.entry(memory.get<Kept>(kind, slug)?.entry ?? '')?.seo ?? {};
/** Names, addresses and words for search engines that the lists of the source do not have. False: this call may send no more requests. An old website that is gone keeps nobody waiting. */
async function complete(m: Move): Promise<boolean> {
  const { about: { blog, plan }, visits, source } = m, kinds = [['category', 'categories'], ['tag', 'tags']] as const;
  const read = async (path: string) => { const a = await visits.get(writtenOn(blog, path)); return a.status === 200 ? textIn(a) : a.status || visits.left > 0 ? '' : undefined; };
  // The plugin of the old website says for many categories or tags at once what they tell search engines. Where it does not, the page of a category does.
  const silent = (t: Term) => blog.heads && !!source.heads && t.id !== undefined && !t.head;
  const parts = kinds.flatMap(([kind, all]) => { const some = blog[all].filter(silent); return Array.from({ length: Math.ceil(some.length / 50) }, (_, i) => ({ kind, all, some: some.slice(i * 50, (i + 1) * 50) })); });
  await visits.each(parts, async ({ kind, all, some }) => {
    const heads = await source.heads!(all, some.map((t) => t.id!));
    if (heads) for (const t of some) t.head = heads.get(t.id!) ?? (kind === 'tag' ? toldHere(m, kind, t.slug) : undefined);
    else if (visits.pause === undefined) [blog.heads, plan.heads] = [false, true];
  });
  const cared = blog.heads || !!plan.heads, unsaid = (t: Term) => !t.name || (cared && !t.head);
  await visits.each(blog.categories.filter(unsaid), async (t) => {
    const path = termPath(t, blog.categories, plan.category), html = await read(path);
    if (html === undefined) return;
    // A page that is not there says nothing, and after the move this website answers at its address.
    const { title, description, noindex, canonical } = html && !html.includes('/_kz/') ? headOf(html) as Head : toldHere(m, 'category', t.slug);
    if (cared) t.head ??= filled({ title, description, noindex: noindex || undefined, canonical });
    // The menu or the breadcrumb of a page names the page itself.
    t.name ||= (html && linksOn(html, blog.home).find((l) => l.path === path && l.text)?.text) || t.slug.replace(/-+/g, ' ').replace(/^./, (x) => x.toUpperCase());
  });
  await visits.each(blog.people.filter((p) => p.article && !(p.name && p.path)), async (p) => {
    const path = pathOn(blog.home, p.article!), html = path && path !== '/' ? await read(path) : '';
    if (html === undefined) return;
    const said = html ? authorOn(html, blog.home) : {};
    if (said.name && !/\S@\S/.test(said.name)) p.name ??= said.name;
    if (said.path && !said.path.includes('@')) p.path ??= said.path;
    delete p.article;
  });
  return visits.quiet || (!blog.categories.some(unsaid) && !blog.tags.some(silent) && blog.people.every((p) => !p.article || (p.name && p.path)));
}

/** What a category or a tag tells search engines. A title that the old website makes for each of them itself is not taken for its own. */
function termSeo(m: Move, kind: 'category' | 'tag', t: Term, path: string, about: string): Record<string, unknown> {
  const { blog } = m.about, name = t.name ?? t.slug, head = t.head ?? toldHere(m, kind, t.slug), description = filledIn(head.description, name, blog);
  return seoOf(m, head, path, { title: ownTermTitle(filledIn(head.title, name, blog), name, blog), description: description && !isBegin(description.slice(0, 120), about) ? description : undefined });
}

async function putTerm(m: Move, kind: 'category' | 'tag', t: Term): Promise<Outcome | 'refused'> {
  const { about: { blog, plan } } = m, path = termPath(t, kind === 'tag' ? blog.tags : blog.categories, plan[kind]), about = said(m, kind, t.slug, t.about), seo = termSeo(m, kind, t, path, about), own = filled(seo);
  return store(m, kind, t.slug, markOf(t.name, about, t.parent, path, ...(Object.keys(own).length ? [own] : [])), { type: kind, title: cut(t.name || t.slug, 200), slug: t.slug, path, fields: { summary: about, ...(kind === 'category' ? { parent: t.parent && here(m, 'category', t.parent) } : {}) }, seo });
}
/**
 * The categories here that say the same as a tag, like "News" and "news". For an article that is in one the tag says nothing new; so such a tag comes with the first
 * article outside of them, and as long as there is none its address leads to the category.
 */
function namedLike(m: Move, tag: Term | undefined): Term[] {
  const word = ({ name = '' }: Term) => name.normalize('NFC').toLowerCase().replace(/[\s_-]+/g, '');
  if (!m.names) { m.names = new Map(); for (const c of m.about.blog.categories) { const same = m.names.get(word(c)); if (same) same.push(c); else m.names.set(word(c), [c]); } }
  return ((tag && word(tag) && m.names.get(word(tag))) || []).filter((c) => here(m, 'category', c.slug));
}
/** The tags of an article that say more than its categories. */
async function tagsOf(m: Move, { categories, tags }: OldArticle): Promise<string[]> {
  const out: string[] = [];
  for (const slug of tags) {
    const tag = m.about.blog.tags.find((t) => t.slug === slug), same = namedLike(m, tag);
    if (same.some((c) => categories.includes(c.slug))) continue;
    if (same.length && here(m, 'tag', slug) === undefined) await putTerm(m, 'tag', tag!);
    out.push(slug);
  }
  return out;
}

async function blogStep(m: Move): Promise<object> {
  const { ctx, site, about, memory, visits } = m, { blog, plan } = about, gap = languageGap(about, site), by = ctx.actor.name;
  if (gap) fail('import_language', gap.message, gap.fix, 'source');
  let whole = await complete(m);
  await keepBlog(ctx.platform.ports.blob, site.slug, memory.host, about);
  // An address that this server needs itself is none for them.
  const free = (url: string | undefined) => (url === undefined || serverUse(url) ? undefined : url), list = listAt(site, memory, plan);
  const made = await ctx.save(() => {
    const s = site.settings(), settings = settingsFor(site, memory, about);
    if (Object.keys(settings).length) site.setSettings(by, { ...s, ...settings });
    const r = setUpBlog(ctx, { categories: [], authors: [], ...(blog.tags.length ? { tags: [] } : {}), paths: { list, article: free(plan.article), category: free(plan.category), tag: free(plan.tag), author: free(plan.author) }, perPage: plan.perPage && Math.min(plan.perPage, 100) }, blog.pages.find((p) => p.path === plan.list)?.title);
    const at = r.pages.find((p) => p.locale === s.defaultLocale)!.path;
    memory.set('blog', 'made', { list: at, ...(plan.list !== undefined && plan.list !== at ? { insteadOf: plan.list } : {}), ...(about.keepSettings ? { settingsKept: true } : {}) } satisfies Made);
    return { settings, created: r.created };
  });
  const count = { authors: new Outcomes(), categories: new Outcomes(), tags: new Outcomes() }, busy = () => visits.seconds > 20;
  for (const p of blog.people) {
    if (!whole || busy()) break;
    const x = await putAuthor(m, p);
    if (x) count.authors.add(x, p.name ?? `#${p.id}`); else whole = false;
  }
  const depth = (t: Term) => termPath({ ...t, path: undefined }, blog.categories, '{slug}').split('/').length, isNew = (kind: Kind, t: Term) => (memory.get(kind, t.slug) ? 0 : 1);
  // Those above come first, because the ones below name them, and a new one last: it may have the address that another one gives up.
  const terms = [...[...blog.categories].sort((a, b) => depth(a) - depth(b) || isNew('category', a) - isNew('category', b)).map((t) => ['category', 'categories', t] as const), ...[...blog.tags].sort((a, b) => isNew('tag', a) - isNew('tag', b)).map((t) => ['tag', 'tags', t] as const)], moved: string[] = [];
  const others = turns();
  for (const [kind, all, t] of terms) {
    await others();
    if (!whole || busy()) { whole = false; break; }
    if (kind === 'tag' && namedLike(m, t).length && here(m, 'tag', t.slug) === undefined) continue;
    const path = termPath(t, blog[all], plan[kind]), was = memory.get<Kept>(kind, t.slug)?.paths?.at(-1), out = await putTerm(m, kind, t);
    count[all].add(out, path);
    if (out === 'updated' && was !== undefined && was !== path) moved.push(`${was} → ${path}`);
  }
  return answer(m, 'blog', { ...made, ...Object.fromEntries(Object.entries(count).map(([k, x]) => [k, x.toJSON()])) }, whole ? { step: 'articles' } : { step: 'blog' }, moved.length ? { movedAsThere: moved } : {});
}

// ---------- articles ----------

interface Ready { want: Want; kept: Partial<Kept> }
/** The entry of an author, a category or a tag; "": somebody has deleted it here; undefined: it never came, or went with an undo. */
function here({ site, memory }: Move, kind: Kind, id: string | number): string | undefined {
  const had = memory.get<Kept>(kind, id);
  return had && (site.entry(had.entry) ? had.entry : undone(site, had.entry) ? undefined : '');
}
/** An article that is as it was gets its author, its categories and tags as they are now: some of them came only later. */
async function related(m: Move, a: OldArticle): Promise<Outcome> {
  const { ctx, site, memory } = m, tags = await tagsOf(m, a), all = (kind: 'category' | 'tag', slugs: string[]) => { const ids = slugs.map((x) => here(m, kind, x)); return ids.includes(undefined) ? undefined : ids.filter((x) => x); };
  const refs = { author: a.author ? here(m, 'author', a.author) || undefined : undefined, categories: all('category', a.categories), tags: all('tag', tags) };
  const other = (e: Entry) => Object.entries(refs).filter(([k, v]) => v?.length && stableJson(e.fields[k]) !== stableJson(v)), id = memory.get<Kept>('article', a.id)!.entry;
  if (!other(site.entry(id)!).length) return 'same';
  return ctx.save(() => {
    const is = settled(m, 'article', a.id, a.mark), had = memory.get<Kept>('article', a.id)!, e = site.entry(had.entry);
    if (is !== 'same' || !e) return is ?? 'same';
    const next = site.putEntry(ctx.actor.name, { ...changedEntry(ctx, e, { fields: Object.fromEntries(other(e)) }), updatedAt: e.updatedAt });
    memory.set('article', a.id, { ...had, sum: sumOf(next) });
    return 'updated';
  });
}

const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/**
 * Nobody wrote this summary: WordPress has made it of the first words of the text. Some of them are in no text that comes over, like shortcodes, the
 * address of a film or the words on a button, so most of it is enough.
 */
const isBegin = (summary: string, text: string): boolean => {
  const all = letters(text), parts = letters(summary.slice(0, 2000).replace(/\[[^\]]*(?:\]|$)/g, ' ')).match(/.{1,16}/gu) ?? [];
  return parts.filter((x) => all.includes(x)).length >= parts.length * 0.7;
};

/** The page with the search of this website: the one that its header leads to, else one that shows what is found itself. One look is enough for a call. */
function searchPage(m: Move): string | undefined {
  if (!m.search) {
    const d = m.site.loadDraft({ brief: true }), { header, defaultLocale } = d.settings, page = d.pages.find((p) => p.locale === defaultLocale && showsSearch(d, p));
    m.search = { at: header.search ?? (page && m.site.addresses().pathOf('page', page.id)) };
  }
  return m.search.at;
}
/** What a link to the search of the old website looks for, as it stands in the address. */
const searchedIn = ({ about: { blog } }: Move, href: string): string | undefined => (pathOn(blog.home, href) === pathOn(blog.home, blog.home) ? /[?&]s=([^&#]+)/.exec(href)?.[1] : undefined);
/** Where a link of an old text leads now; undefined: nowhere. `file`: where a file is now. */
function leadsTo(m: Move, href: string, file: (address: string) => string | undefined): string | undefined {
  const { about: { blog, plan }, memory } = m, path = pathOn(blog.home, href), short = /[?&](p|page_id|cat)=(\d+)/.exec(href), words = searchedIn(m, href), place = placeNamed(/#(.*)$/s.exec(href)?.[1]), there = place ? `#${place}` : '';
  if (path === undefined) return href;
  if (isFileAddress(href)) return file(href);
  if (/\/wp-(?:admin|login\.php|json)\b|\/xmlrpc\.php$/.test(path)) return undefined;
  const search = words && searchPage(m);
  if (search) return `${search}?q=${percentCoded(words!)}`;
  if (short) {
    const id = Number(short[2]), term = short[1] === 'cat' ? blog.categories.find((t) => t.id === id) : undefined;
    const to = (term ? termPath(term, blog.categories, plan.category) : memory.get<Kept>('article', id)?.paths?.at(-1) ?? blog.pages.find((p) => p.id === id)?.path) ?? shortAddress(`${pathOn(blog.home, blog.home)}?${short[1]}=${id}`);
    return to === undefined ? undefined : to + there;
  }
  return (/[\s"<>]/.test(path) ? percentCoded(path) : path) + there;
}

type No = ReturnType<typeof whyNot>;
const BY_HAND = 'Copy it by hand if it is still needed: entries.create with "path".';
const isNo = (x: CleanText | No): x is No => 'fix' in x;
/** What stands in an article, or the reason why nobody can read it. */
function textOf(m: Move, a: OldArticle, html = a.html, raw = a.raw): CleanText | No {
  try { return cleanText(html, { base: a.address, title: a.title, raw }); } catch (e) { return whyNot(m, e); }
}
/** Title, day and address as they fit here. What becomes another one is named. */
function fitted({ site }: Move, a: OldArticle): { title: string; path?: string; lost: Lost[] } {
  const lost: Lost[] = [], s = site.settings();
  if (a.title.length > 200) lost.push({ kind: 'title', what: `it has ${a.title.length} letters, and the first 200 are here` });
  if (a.title === `#${a.id}`) lost.push({ kind: 'title', what: `there is none, so it is called ${a.title} here` });
  if (a.noDate !== undefined) lost.push({ kind: 'date', what: `${a.noDate ? `"${cut(a.noDate, 40)}" is none` : 'there is none'}: it has the day ${a.date ? 'of its last change' : 'on which it came here'}` });
  try {
    if (a.path !== undefined) ownPath(a.path, s.defaultLocale, s);
    if ((a.path?.length ?? 0) > MAX_PATH) fail('bad_path', `it has ${a.path!.length} letters, and ${MAX_PATH} are the most here.`, '');
    return { title: cut(a.title, 200), path: a.path, lost };
  } catch (e) {
    if (!(e instanceof KzError)) throw e;
    return { title: cut(a.title, 200), lost: [...lost, { kind: 'address', what: `${a.path!.length > 200 ? `${cut(a.path!, 200)}…` : a.path}: ${e.message}` }] };
  }
}
/** When the words of an article changed last. A day on which many did does not say it; then it is the moment that the article has here, or its date. */
function lastChange({ about: { blog }, site, memory }: Move, a: OldArticle): string | undefined {
  const kept = memory.get<Kept>('article', a.id), now = kept && site.entry(kept.entry), had = now && sumOf(now) === kept.sum ? textMoment(now) : undefined;
  const says = [a.changed, had].find((x) => x && !blog.crowded?.includes(x.slice(0, 10)));
  return entryInstant(says ?? a.date, site.settings().timezone)?.toISOString();
}
/** An article as it is to be stored, with its files in the library. undefined: this call may send no more requests. */
async function prepare(m: Move, a: OldArticle, first: CleanText, library: Library, pictures: boolean): Promise<Ready | undefined> {
  const { about: { blog, plan }, visits, files, source } = m, { title, path, lost } = fitted(m, a), unknown = () => !!a.author && here(m, 'author', a.author) === undefined;
  let text = first, head = a.head, page: string | undefined, again = false;
  const also = besides(a, blog.categories);
  // The public page has what a page builder makes of its shortcodes or keeps elsewhere, and what no API says.
  const fromPage = text.unrun || a.builtBy !== undefined;
  if (a.path && (fromPage || (!head && plan.heads) || unknown())) {
    const p = await visits.get(writtenOn(blog, a.path));
    // Without pictures the texts come also when the old website is gone.
    if (!p.status && visits.left <= 0 && (pictures || !visits.quiet)) return undefined;
    if (p.status === 200) page = textIn(p); else again = !p.status || p.status >= 500;
    if (again && !head && plan.heads) lost.push({ kind: 'words for search engines', what: `title, description and noindex stand only on its page, which did not come (${p.status ? `HTTP ${p.status}` : silence(p)})` });
  }
  if (page) {
    const own = fromPage ? articleIn(page, text.text) : undefined, seen = own ? textOf(m, a, own, false) : undefined;
    if (seen && !isNo(seen) && seen.text.length > text.text.length / 2) {
      lost.push(...text.films.filter((x) => !seen.films.includes(x)).map((what) => ({ kind: 'film', what })));
      text = seen;
    }
    head ??= headOf(page);
  }
  if (a.builtBy && text === first) lost.push({ kind: 'page builder', what: `${a.builtBy} keeps the text elsewhere, and its page did not show it: this is the copy of its words in the file, without films, forms and boxes` });
  if (unknown() && !(await putAuthor(m, { id: a.author!, ...(page ? authorOn(page, blog.home) : {}) }))) return undefined;

  const numbers = [...(a.cover ? [a.cover] : []), ...text.pictures.flatMap((p) => p.id ?? [])], more = numbers.filter((id) => !library.has(id));
  if (text !== first && more.length) for (const [id, f] of await source.files(more)) library.set(id, f);
  again ||= numbers.some((id) => !library.has(id));
  const from = (id: number | undefined) => (id ? library.get(id) ?? undefined : undefined), cover = from(a.cover), wanted = new Map<string, { library?: OldFile; shown?: string }>();
  // A picture that leads to its own large file is that file, here and above the text.
  const at = (p: OldPicture) => p.large ?? p.src ?? from(p.id)?.url, large = text.pictures.filter((p) => p.large);
  const coverAt = cover && ((large.find((p) => p.id === a.cover) ?? large.find((p) => !p.id && isOwnFile(p.large!, cover.url)))?.large ?? cover.url);
  if (coverAt) wanted.set(coverAt, { library: cover });
  for (const p of text.pictures) { const x = at(p); if (x) wanted.set(x, { library: from(p.id) ?? wanted.get(x)?.library, shown: p.large ? p.src : wanted.get(x)?.shown }); }
  for (const href of text.links) if (isFileAddress(href) && pathOn(blog.home, href) !== undefined && !wanted.has(href)) wanted.set(href, {});
  const list = [...wanted], all = pictures ? await visits.each(list, ([address, x]) => files.bring(address, x)) : await Promise.all(list.map(([address, x]) => files.bring(address, { ...x, ask: false })));
  if (all.some((x) => !x)) return undefined;
  const got = new Map(list.map(([address], i) => [address, all[i]!]));
  // Where the original of the cover is gone, the text may have brought a copy of it meanwhile.
  if (coverAt && got.get(coverAt)!.why) got.set(coverAt, (await files.bring(coverAt, { ask: false }))!);
  const file = (address: string | undefined) => { const at = address === undefined ? undefined : got.get(address)?.path; return at === undefined ? undefined : `/media/${at}`; };
  const above = file(coverAt), known = [...got].filter(([address]) => !address.startsWith('data:'));
  const htmlWith = (link: (href: string) => string | undefined) => text.html({
    cover: above, link, picture: (p) => { const f = from(p.id), src = file(at(p)); return src === undefined ? undefined : { src, ...(f?.alt ? { alt: f.alt } : {}) }; },
  });
  const body = htmlWith((href) => leadsTo(m, href, file));
  if (!body.trim()) fail('field_required', text.lost.length ? `Nothing of its text comes over (${[...new Set(text.lost.map((x) => x.kind))].slice(0, 5).join(', ')}).` : m.about.api ? 'It has no text there.' : 'The file has no text of it.', `${m.about.api ? '' : 'Some page builders keep their texts elsewhere: then read the old website from its address, "source":{"url":"https://…"}. '}${BY_HAND}`);

  for (const x of text.links) { const words = searchedIn(m, x); if (words && !searchPage(m)) lost.push({ kind: 'search link', what: `"${cut(tryDecode(words.replaceAll('+', ' ')) ?? words, 100)}" leads to the home page, because no page here has a search` }); }

  const said = head?.description?.trim(), whole = `${a.title} ${text.text}`;
  // A description that somebody wrote is a good summary, but not above a text that begins with the same words.
  const summary = a.excerpt && !isBegin(a.excerpt, `${whole} ${decodeHtml(a.html.replace(/<[^<>]*>/g, ' '))}`) ? a.excerpt : said && !isBegin(said.slice(0, 120), whole.slice(0, 5000)) ? said : undefined;
  const tags = await tagsOf(m, a), terms = (kind: 'category' | 'tag', slugs: string[]) => {
    const all = slugs.flatMap((slug) => { const id = here(m, kind, slug); if (id === undefined) lost.push({ kind, what: slug }); return id || []; });
    return all.length ? all : undefined;
  };
  const nameless = [...(a.cover ? [a.cover] : []), ...text.pictures.flatMap((p) => (!p.src && p.id ? [p.id] : []))].filter((id) => !from(id));
  const after = new Map(text.pictures.map((p) => [at(p) ?? `#${p.id}`, p.after]));
  const missing = [...known.flatMap(([address, x]): [string, string][] => (x.why === undefined ? [] : [[address, x.why]])), ...[...new Set(nameless)].map((id): [string, string] => [`#${id}`, library.has(id) ? 'is not in the old library' : 'no answer'])]
    .map(([x, why]): [string, string, string?] => { const words = after.get(x); return words ? [x, why, words] : [x, why]; });
  // What the text shows itself is no other file. Of a picture whose large file is gone it stands there like before, and somebody has to know when only a small copy is left of it.
  const shown = new Set([...text.pictures.flatMap((p) => p.src ?? []), ...known.map(([address]) => address)].map(plainAddress)), copies = new Set(large.map((p) => p.large));
  const took = known.flatMap(([address, x]): [string, string][] => { const pair = !x.took ? undefined : !copies.has(address) ? insteadOf(address, x.took, wanted.get(address)?.library?.url, shown) : isSmall(x.took) ? [address, x.took] as [string, string] : undefined; return pair ? [pair] : []; });
  const want: Want = {
    type: 'article', title, slug: a.slug, ...(path ? { path } : {}), date: a.date, updatedAt: lastChange(m, a),
    fields: { summary, cover: above, body, categories: terms('category', a.categories), ...(m.site.types().get('article')?.fields.some((f) => f.name === 'tags') ? { tags: terms('tag', tags) } : {}), author: a.author && here(m, 'author', a.author) },
    seo: seoOf(m, head, a.path, { title: ownTitle(head?.title, a.title, blog), description: said === summary ? undefined : said }),
  };
  return {
    want,
    kept: {
      // Where its links lead changes with what has come since: the step "links" sees to that.
      want: markOf({ ...want, fields: { ...want.fields, body: htmlWith((href) => (isFileAddress(href) ? file(href) : href)) } }),
      ...(m.about.api ? { printed: true as const } : {}), ...namesOf(m, a), ...(also.length ? { also } : {}), ...(path !== a.path ? { paths: [a.path!] } : {}), ...(lost.length || text.lost.length ? { lost: [...lost, ...text.lost] } : {}), ...(missing.length ? { missing } : {}), ...(took.length ? { took } : {}),
      ...(again || [...got.values()].some((x) => (x.path === undefined && x.why === undefined) || (x.took && isSmall(x.took))) ? { again: true } : {}),
    },
  };
}
/** The names that an article had before. Only a file says them, so those stay when the API is read after it. And the one of today, where its address does not say it: "/archives/14907". */
function namesOf({ memory }: Move, a: OldArticle): Pick<Kept, 'formerSlugs' | 'slug'> {
  const had: Behind | undefined = memory.get<Kept>('article', a.id) ?? memory.get<Behind>('left', a.id) ?? memory.get<Refused>('refused', a.id), formerSlugs = [...new Set([...(had?.formerSlugs ?? []), ...(had?.slug ? [had.slug] : []), ...a.formerSlugs])].filter((x) => x !== a.slug);
  return { ...(formerSlugs.length ? { formerSlugs } : {}), ...(formerSlugs.length || (a.slug && a.path !== undefined && !namesIn(a.path).includes(a.slug)) ? { slug: a.slug } : {}) };
}
/** What leads to an article that is here already, also when it stays as it is: names that a file says after the API was read, and the address that it has got there since. */
async function keepNames(m: Move, ten: OldArticle[]): Promise<void> {
  const more = ten.flatMap((a): [number, Kept][] => {
    const had = m.memory.get<Kept>('article', a.id), next = had && { ...had, ...namesOf(m, a), ...(a.path === undefined ? {} : { paths: [...(had.paths ?? []).filter((x) => x !== a.path), a.path] }) };
    return next && stableJson(next) !== stableJson(had) ? [[a.id, next]] : [];
  });
  if (more.length) await m.ctx.save(() => { for (const [id, x] of more) m.memory.set('article', id, x); });
}
/** Where these files of the old website are here. Nothing is asked for. */
async function placesHere({ files }: Move, some: string[]): Promise<Map<string, string | undefined>> {
  return new Map(await Promise.all(some.map(async (x): Promise<[string, string | undefined]> => { const path = (await files.bring(x, { ask: false }))?.path; return [x, path === undefined ? undefined : `/media/${path}`]; })));
}
/**
 * `text` with the files in `more` where `copy` shows them. Both are the same text, with other signs at most, so what stands in them outermost comes in the same order.
 * undefined: it does not.
 */
function withFiles(text: string, copy: string, more: string[]): string | undefined {
  const parts = (html: string) => childEls(parse(html)).map((x) => { const part = html.slice(x.sourceCodeLocation.startOffset, x.sourceCodeLocation.endOffset); return { part, said: letters(part.replace(/<[^>]*>/g, ' ')), pics: [...part.matchAll(/<img src="([^"]+)"/g)].map((p) => p[1]!) }; });
  const own = parts(text), out: string[] = [];
  let i = 0;
  for (const x of parts(copy)) {
    const now = own[i], same = now?.said === x.said;
    if (more.some((at) => x.part.includes(`"${at}"`))) {
      // It was here without this file, like a row of pictures or a line with a link to it, or not at all.
      if (same && (x.said || (now!.pics.length && now!.pics.every((at) => x.pics.includes(at))))) i++;
      out.push(x.part);
    } else if (same) { out.push(now!.part); i++; } else return undefined;
  }
  return i === own.length ? out.join('\n') : undefined;
}
/** An article whose text the website has printed, when only a file comes after it that is no newer, with the places of its files so far: some may be small copies. */
async function printedBefore(m: Move, a: OldArticle, text: CleanText | No, library: Library): Promise<{ had: Kept; files: Map<string, string | undefined> } | undefined> {
  const had = m.about.api ? undefined : m.memory.get<Kept>('article', a.id);
  if (!had?.printed || had.mark !== a.mark || !m.site.entry(had.entry)) return undefined;
  const above = a.cover ? library.get(a.cover)?.url : undefined, shown = isNo(text) ? [] : text.pictures.flatMap((p) => p.large ?? p.src ?? []);
  return { had, files: await placesHere(m, [...(had.missing ?? []).map(([x]) => x), ...(had.took ?? []).map(([x]) => x), ...(above ? [above] : []), ...shown]) };
}
/**
 * Its text stays, because a file has other signs than readers know, like straight quotation marks. Only what was missing comes in, or takes the place of its small copy.
 * Where nobody can tell the place, the next run that reads the website does it.
 */
async function onlyFiles(m: Move, a: OldArticle, { had, files }: NonNullable<Awaited<ReturnType<typeof printedBefore>>>, { fields }: Want): Promise<Outcome> {
  const { ctx, site, memory, run } = m, now = await placesHere(m, [...files.keys()]);
  return ctx.save(() => {
    const is = settled(m, 'article', a.id, a.mark), e = site.entry(had.entry);
    if (is || !e) return is ?? 'same';
    const better = new Map([...files].flatMap(([x, was]): [string, string][] => { const at = now.get(x); return was && at && at !== was ? [[was, at]] : []; }));
    const copy = String(fields.body), was = String(e.fields.body ?? ''), large = was.replace(/"(\/media\/[^"]+)"/g, (all, at: string) => (better.has(at) ? `"${better.get(at)}"` : all));
    const come = (had.missing ?? []).flatMap(([x]) => { const at = now.get(x); return at && copy.includes(`"${at}"`) && !large.includes(`"${at}"`) ? [at] : []; });
    const body = (come.length ? withFiles(large, copy, come) : undefined) ?? large, above = e.fields.cover as string | undefined, cover = above ? better.get(above) ?? above : fields.cover;
    const news = { ...(body === was ? {} : { body }), ...(cover && cover !== above ? { cover } : {}) };
    const next = Object.keys(news).length ? site.putEntry(ctx.actor.name, { ...changedEntry(ctx, e, { fields: news }), updatedAt: e.updatedAt }) : e;
    const { missing: _, took: __, ...rest } = had, missing = (had.missing ?? []).filter(([x]) => { const at = now.get(x); return !at || (at !== cover && !body.includes(`"${at}"`)); }), took = (had.took ?? []).filter(([x]) => !better.has(files.get(x) ?? ''));
    memory.set('article', a.id, { ...rest, ...(missing.length ? { missing } : {}), ...(took.length ? { took } : {}), sum: sumOf(next), run: run.id });
    return next === e ? 'same' : 'updated';
  });
}
/** Where the old website shows an article too: below each of its categories when its address names one, and its second part and those after it. */
function besides({ path, slug, categories, html }: OldArticle, all: Term[]): string[] {
  const folders = categories.map((x) => termPath({ slug: x, ...all.find((t) => t.slug === x), path: undefined }, all, '/{slug}')), own = folders.find((x) => path?.endsWith(`${x}/${slug}`));
  const parts = path ? (html.match(/<!--\s*nextpage\s*-->/g) ?? []).slice(0, 100).map((_, i) => `${path}/${i + 2}`) : [];
  return [...(own ? folders.flatMap((x) => (x === own ? [] : [`${path!.slice(0, -own.length - slug.length - 1)}${x}/${slug}`])) : []), ...parts];
}

/** What else led to an article that stays behind. */
function namesBeside(m: Move, a: OldArticle): Behind {
  const also = besides(a, m.about.blog.categories);
  return { ...namesOf(m, a), ...(also.length ? { also } : {}) };
}

/** The articles that are to come as they are there now, whatever was changed here. */
const replaced = ({ blog }: About, { replace }: Input): Set<string> | undefined => replace && new Set(replace.map((x) => pathOn(blog.home, x) ?? x));

async function articlesStep(m: Move, input: Input): Promise<object> {
  const { ctx, about, about: { blog }, visits, source, memory, files, run } = m, count = new Outcomes(), toFinish: object[] = [], pages = Math.ceil(blog.articles / PORTION), again = replaced(m.about, input);
  // An answer that says a lot ends the call too: the next one goes on.
  const full = () => lettersOf([m.refused, count.named, toFinish]) > LETTERS;
  // `done`: articles that need nothing more in this step, whatever has become of them.
  let page = input.page, end = false, done = (page - 1) * PORTION;
  portions: for (; !end; page++) {
    const ten = await source.articles(page);
    if (!ten && visits.left > 0) fail('import_closed', `${blog.home} does not give its articles any more.`, `Begin once more, with a key where its API is closed to visitors: ${sayCall('import.wordpress', { source: named(about) })}`, 'source');
    if (!ten) break;
    const behind = again ? [] : ten.filter((a) => staysBehind(about, a));
    if (behind.length) await ctx.save(() => { for (const a of behind) { memory.set('left', a.id, { path: a.path, date: a.date, ...namesBeside(m, a) }); count.add('leftOut', a.path ?? a.address); } });
    const todo: OldArticle[] = [];
    for (const a of ten) if (again ? a.path !== undefined && again.has(a.path) : !behind.includes(a)) {
      const is = again ? undefined : settled(m, 'article', a.id, a.mark);
      if (is) count.add(is === 'same' ? await related(m, a) : is, a.path ?? a.address); else todo.push(a);
    }
    done += ten.length - todo.length;
    await keepNames(m, ten);
    // What kept one back before may do so no more; else it is noted again below. Its names go along.
    const noted = (again ? todo : ten.filter((a) => !behind.includes(a))).filter((a) => memory.get('left', a.id) || memory.get('refused', a.id));
    if (noted.length) await ctx.save(() => { for (const a of noted) { a.formerSlugs = namesOf(m, a).formerSlugs ?? []; memory.drop('left', a.id); memory.drop('refused', a.id); } });
    const texts: (CleanText | No)[] = [];
    for (const a of todo) { texts.push(textOf(m, a)); await breath(); }
    const numbers = todo.flatMap((a, i) => { const x = texts[i]!; return [...(a.cover ? [a.cover] : []), ...(isNo(x) ? [] : x.pictures.flatMap((p) => p.id ?? []))]; });
    const library = numbers.length ? await source.files([...new Set(numbers)]) : new Map() as Library;
    let further = false;
    for (const [i, a] of todo.entries()) {
      const name = { path: a.path ?? a.address, title: cut(a.title, 200) }, text = texts[i]!;
      let no = a.locked ? { message: 'Only visitors with a password can read it.', fix: BY_HAND } : a.unread ? { message: 'The old server answers with an error when it is asked for this article.', fix: BY_HAND } : isNo(text) ? text : undefined, ready: Ready | undefined;
      if (further && full()) break portions;
      const before = again ? undefined : await printedBefore(m, a, text, library);
      if (!no) try { do ready = await prepare(m, a, text as CleanText, library, input.pictures); while (!(await ctx.save(() => files.keep()))); } catch (e) { no = whyNot(m, e); }
      if (no) { await refuse(m, 'article', a.id, { ...name, date: a.date, why: no.message, fix: `${no.fix} Else leave it out: "skip":[${a.id}] in the next call.`, ...(a.locked ? { locked: true } : {}) }, namesBeside(m, a)); count.add('refused', ''); done++; continue; }
      // The next call goes on with this one.
      if (!ready) break portions;
      const now = before && await onlyFiles(m, a, before, ready.want), out = now === 'same' ? await related(m, a) : now ?? await store(m, 'article', a.id, a.mark, ready.want, ready.kept, !!again), left = leftOf(before ? memory.get<Kept>('article', a.id)! : ready.kept);
      count.add(out, name.path);
      done++;
      further ||= out !== 'refused';
      again?.delete(name.path);
      if ((out === 'made' || out === 'updated') && left) toFinish.push({ ...name, entry: memory.get<Kept>('article', a.id)!.entry, ...left });
    }
    end = (page >= pages && ten.length < PORTION) || again?.size === 0;
    // The time is up also where nothing had to be asked for.
    if ((visits.left <= 0 || visits.late || full()) && !end) { page++; break; }
  }
  run.next = end ? '' : callOf(page, again);
  await ctx.save(() => memory.set('blog', 'run', run));
  return answer(m, 'articles', { progress: `${done} of ${Math.max(done, blog.articles)}`, ...count.numbers, pictures: { stored: files.count, MB: Math.round(files.bytes / 1e5) / 10 } },
    end ? { step: 'redirects' } : { step: 'articles', page, ...(input.pictures ? {} : { pictures: false }), ...(again ? { replace: [...again] } : {}) }, { ...count.named, ...(end && again?.size ? { notThere: [...again] } : {}), toFinish });
}

// ---------- redirects ----------

/**
 * From the names that articles had before, unless an article has that name today, and from that of today where nothing here says it: the article at "/archives/14907" is called
 * "はじめに" there, and no slug can be. Below a date or another category they are found without a redirect of their own (UrlTable.near). `all`: the articles, each with its address
 * here; one that stayed behind (`behind`) with the one that it has there.
 */
function fromFormerNames(all: [article: Partial<Kept>, to: string | undefined][], behind: Iterable<Behind>, draft: SiteData, root: string): { from: string; to: string; auto: true }[] {
  const here = articlesByName(draft.entries), there = namesOfThose(behind);
  return all.flatMap(([x, to]) => (to === undefined ? [] : formerPaths({ ...x, formerSlugs: [...(x.formerSlugs ?? []).filter((name) => !there.has(name)), ...(x.slug ? [x.slug] : [])].filter((name) => !here.has(name)) }, root).map((from) => ({ from, to, auto: true as const }))));
}

/** Makes a redirect. One that the website refuses is named and keeps nothing else back. `auto`: from a former address of an article to its present one. */
function lead(m: Move, r: { from: string; to?: string; code?: number }, auto?: boolean): { from: string; to: string }[] {
  try { return [setRedirect(m.ctx, r, auto)]; } catch (e) {
    const no = whyNot(m, e);
    m.refused.push({ path: r.from, title: `Redirect to ${r.to ?? 'nowhere'}`, why: no.message, fix: no.fix });
    return [];
  }
}

async function redirectsStep(m: Move): Promise<object> {
  const { ctx, site, about: { blog, plan }, memory } = m, L = site.settings().defaultLocale;
  // All its articles have been read by now, so nobody has to ask for these names any more.
  if (tellsNames(m.about)) await ctx.save(() => memory.set('blog', 'names', {}));
  const draft = slimDraft(site, true);
  await breath();
  const table = buildUrlTable(draft, { drafts: true }), base = pathOn(blog.home, blog.home) ?? '/', below = (x: string) => (base === '/' ? '' : base) + x;
  const files: { from: string; to: string }[] = [], copies: string[] = [], others = turns();
  // There can be a hundred thousand of them.
  for (const [address, x] of memory.all<KeptFile>('file')) {
    await others();
    const from = 'path' in x ? pathOn(blog.home, address) : undefined;
    if (from === undefined || !('path' in x)) continue;
    const to = `/media/${x.path}`, had = site.redirect(from);
    if (uploadOf(address) !== x.path) files.push({ from, to });
    // Where the small copy of a picture was all that came at first, its old address leads to the original now.
    if (had && isCopyOf(had.to, to)) copies.push(from);
  }
  if (copies.length) await ctx.save(() => { for (const from of copies) site.deleteRedirect(ctx.actor.name, from); });
  const { list = '/' } = memory.get<Made>('blog', 'made') ?? {}, feed = [...table.feeds.values()].find((f) => f.type === 'article' && f.locale === L)?.path;
  const short = (name: string, id: string | number, to: string) => [{ from: below(`/?${name}=${id}`), to }];
  const now = (x: Kept) => table.pathOf('entry', x.entry), articles = memory.all<Kept>('article'), pages = new Set(blog.pages.map((p) => p.path)), years = yearsBelow(m.about, articles);
  // An article that stayed behind is found under its other addresses as well, like there: they lead to the one that it had, and with that to whatever somebody says of it, before or after this.
  const behind = [...stayedBehind(memory, new Set(draft.entries.map((e) => e.id)))].flatMap(([id, { path, ...x }]) => (path === undefined || serverAnswers(path) ? [] : [{ id, path, ...x }])), addresses = new Set(behind.map((x) => x.path));
  // `waits`: it leads to an address of the old website at which nothing is so far.
  const waiting = (rules: { from: string; to: string }[]) => rules.flatMap((x) => (serverAnswers(x.to) ? [] : [{ ...x, auto: true, waits: true }]));
  const rules: { from: string | undefined; to?: string; code?: number; auto?: boolean; waits?: boolean }[] = [
    // Feed readers add "/feed" also to the page that lists the articles.
    ...(feed ? [plan.feed ?? below('/feed'), below('/feed'), ...(plan.list && plan.list !== '/' && readablePath(table.redirectOf(`${plan.list}/feed`)?.to ?? '') !== feed ? [`${plan.list}/feed`] : [])].flatMap((x) => [{ from: x, to: feed }, { from: `${x}/*`, to: feed }]) : []), { from: below('/comments/feed'), code: 410 },
    // Where readers found the feed before WordPress had addresses with words.
    ...(feed ? ['rss2', 'rss', 'atom', 'rdf', 'feed'].flatMap((x) => [...short('feed', x, feed), { from: below(`/wp-${x}.php`), to: feed }]) : []), { from: below('/wp-commentsrss2.php'), code: 410 },
    ...[...plan.sitemaps, below('/sitemap_index.xml'), below('/wp-sitemap.xml')].map((from) => ({ from, to: '/sitemap.xml' })), { from: below('/index.php'), to: base },
    // Where the articles stand below their list, their own addresses say more of what is not here than one for all of them.
    ...(plan.list && plan.list !== list ? [{ from: plan.list, to: list }, ...([...memory.all<Kept>('article').values()].some((x) => x.paths?.at(-1)?.startsWith(`${plan.list}/`)) ? [] : [{ from: `${plan.list}/*`, to: `${list === '/' ? '' : list}/*` }])] : []),
    // The pages of authors who have none here.
    ...(plan.author.startsWith('/{') ? [] : [{ from: plan.author.replace('{slug}', '*'), to: list }]),
    // Every file is under its old folder and name; those whose names cannot stand in an address have one of their own.
    { from: `${below('/wp-content/uploads')}/*`, to: '/media/*' },
    ...files,
    ...[...memory.all<Kept>('article')].flatMap(([id, x]) => {
      const to = now(x);
      return to === undefined ? [] : [...short('p', id, to), ...(x.paths ?? []).map((from) => ({ from, to, auto: true })),
        // Below another category an address finds the article by its name, unless something else has that name too.
        ...(x.also ?? []).flatMap((from) => (readablePath(table.redirectOf(from)?.to ?? '') === to ? [] : [{ from, to }]))];
    }),
    ...behind.flatMap(({ id, path, also = [] }) => waiting([...short('p', id, path), ...also.filter((x) => x.startsWith(`${path}/`)).map((from) => ({ from, to: path }))])),
    ...fromFormerNames([...[...articles.values()].map((x): [Kept, string | undefined] => [x, now(x)]), ...behind.map((x): [Partial<Kept>, string] => [{ ...x, paths: [x.path] }, x.path])], behind, draft, below('')),
    ...blog.categories.flatMap((t) => { const had = memory.get<Kept>('category', t.slug), to = had && now(had); return !t.id ? [] : to === undefined ? waiting(short('cat', t.id, termPath(t, blog.categories, plan.category))) : short('cat', t.id, to); }),
    ...(['category', 'tag', 'author'] as const).flatMap((kind) => [...memory.all<Kept>(kind).values()].flatMap((x) => { const to = now(x); return to === undefined ? [] : (x.paths ?? []).map((from) => ({ from, to })); })),
    ...blog.tags.flatMap((t) => { const [same] = here(m, 'tag', t.slug) === undefined ? namedLike(m, t) : [], to = same && now(memory.get<Kept>('category', same.slug)!); return to === undefined ? [] : [{ from: termPath(t, blog.tags, plan.tag), to }]; }),
    // The short address of a page goes wherever its own one goes, also when the page is made, or somebody leads that on, after this.
    ...blog.pages.flatMap((p) => { const hop = table.redirectOf(p.path), rules = short('page_id', p.id, p.path); return table.route(p.path) || (hop && hop.named !== 'first') ? rules : waiting(rules); }),
    // WordPress had a list for each year and each month, also where all of its articles stayed behind.
    ...[...new Set(oldDays(memory, articles.values(), draft.entries).flatMap((x) => [x.slice(0, 4), x.slice(0, 7)]))].map((x) => ({ from: `${years}/${x.replace('-', '/')}`, to: list })),
  ];
  const made: object[] = [], kept: string[] = [], seen = new Set<string>();
  // Each of twenty thousand articles has one: a part at a time, so that nobody waits for all of them.
  for (let i = 0; i < rules.length; i += 500) {
    await breath();
    await ctx.save(() => { for (const { from, to, code, auto, waits } of rules.slice(i, i + 500)) {
      // Where the old website has a page by now, or an article that stayed behind, nobody finds the article that was there before.
      if (from === undefined || seen.has(from) || from === to || (!/\?|\/\*$/.test(from) && table.route(from)) || serverAnswers(from) || (auto && (pages.has(from) || addresses.has(from)))) continue;
      seen.add(from);
      const there = site.redirect(redirectStart(from)), at = to && !to.endsWith('/*') ? writtenPath(to, table.slash) : to;
      if (there) {
        // The article has come after all, or has another address now.
        if (there.to !== (at ?? '') && there.auto && from.includes('?')) site.putRedirect(ctx.actor.name, { ...there, to: at ?? '' });
        // What somebody has said of a thing that is not here is meant so.
        else if (there.to !== (at ?? '')) { if (!waits) kept.push(`${there.from} → ${there.to || 'gone'}`); }
        // One of an import that did not tell yet what it was made for.
        else if (auto && !there.auto) site.putRedirect(ctx.actor.name, { ...there, auto });
        continue;
      }
      made.push(...lead(m, { from, to: at, code }, auto));
    } });
  }
  return answer(m, 'redirects', { made: made.length }, { step: 'links' }, kept.length ? { thereWithAnotherTarget: kept } : {}, { some: made.slice(0, 12) });
}

/**
 * Where the old website led an address on by itself, with a plugin or its .htaccess, this one does too, as soon as the target is here. No list of the old website has
 * these; a link in some text has shown them (linksStep). To its home page many websites lead whatever they do not find, so that says nothing.
 */
async function keepLed(m: Move): Promise<{ from: string; to: string }[]> {
  const { ctx, site, about: { blog }, memory } = m, home = pathOn(blog.home, blog.home);
  const led = [...memory.all<KeptLink>('link')].flatMap(([x, { to }]) => (to === undefined || to === '/' || to === home || (x.includes('?') && !shortAddress(x)) ? [] : [{ from: shortAddress(x) ?? readablePath(x), to }]));
  return led.length ? ctx.save(() => {
    const draft = slimDraft(site), table = buildUrlTable(draft, { drafts: true });
    return led.flatMap(({ from, to }) => (site.redirect(redirectStart(from)) || table.route(from) || serverAnswers(from) || linkTo(draft, table, to) !== 'there' ? [] : lead(m, { from, to: writtenPath(to, table.slash) })));
  }) : [];
}

// ---------- links between the articles ----------

/** An address of the old website that is not here, to which articles link. */
interface NotHere { path: string; articles: number; in: string[]; ledTo?: string; status?: number | string; waits?: boolean }
/** An address, and the place on its page: "#part-2". */
const parted = (href: string): [address: string, place: string] => { const at = href.indexOf('#'); return at < 0 ? [href, ''] : [href.slice(0, at), href.slice(at)]; };
/** The beginning of an element with its attributes, and each of these. In some thousand long texts a parser would look for them longer than one call may take. */
const BEGIN = /<([a-z][^\s/>]*)((?:(?:\s+|(?<=["']))[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>/gi, WITH = /(?<=[\s"'])([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
/** In a text: the addresses of this website that lead nowhere (`dead`), the links to a place on one of its pages (`placed`), and the places that it has itself (`ids`). */
function linksIn(finds: (address: string) => boolean, html: string): { dead: string[]; placed: string[]; ids: Set<string> } {
  const dead = new Set<string>(), placed = new Set<string>(), ids = new Set<string>(), seen = html.split('<!--').map((x, i) => (i ? x.slice((x.indexOf('-->') + 1 || x.length) + 2) : x)).join('');
  for (const [, tag, attributes] of seen.matchAll(BEGIN)) for (const [, name, ...of] of attributes!.matchAll(WITH)) {
    const is = name!.toLowerCase(), value = is === 'id' || (is === 'href' && tag!.toLowerCase() === 'a') ? decodeHtml(of.find((x) => x !== undefined)!) : '';
    if (!value) continue;
    if (is === 'id') { ids.add(value); continue; }
    const [address, place] = parted(value);
    if (!/^\/(?!\/)/.test(address)) continue;
    if (place) placed.add(value);
    if (!finds(address)) dead.add(address);
  }
  return { dead: [...dead], placed: [...placed], ids };
}
/** A text with other targets for some of its links; null: the words stay without a link. */
function relinked(html: string, to: (href: string) => string | null | undefined): string {
  const cuts: Cut[] = [];
  walk(parse(html), (el) => {
    const next = el.tagName === 'a' ? to(getAttr(el, 'href') ?? '') : undefined, { startTag, endTag } = el.sourceCodeLocation ?? {};
    if (next === undefined || !startTag) return;
    if (next === null) cuts.push(...[startTag, endTag].flatMap((x) => (x ? [{ ...x, text: '' }] : [])));
    else cuts.push({ ...startTag.attrs.href, text: `href="${escAttr(next)}"` });
  });
  return withCuts(html, cuts);
}
interface Cut { startOffset: number; endOffset: number; text: string }
function withCuts(html: string, cuts: Cut[]): string {
  const out: string[] = [];
  let at = 0;
  for (const x of cuts.sort((a, b) => a.startOffset - b.startOffset)) { out.push(html.slice(at, x.startOffset), x.text); at = x.endOffset; }
  return [...out, html.slice(at)].join('');
}

/** A link in a text says an address. */
const SPELLED = />\s*(?:https?:\/\/|www\.)/i;
const textsIn = (n: any): any[] => (n.nodeName === '#text' ? [n] : (n.childNodes ?? []).flatMap(textsIn));
/**
 * A text whose links say the title of an article in place of an old address of it, which tells nobody anything and is too long for a phone. `articleAt`: the article
 * that an address leads to; both, the words and the link, have to lead to the same one.
 */
function entitled(html: string, articleAt: (address: string) => Route | undefined): string {
  if (!SPELLED.test(html)) return html;
  const cuts: Cut[] = [];
  walk(parse(html), (el) => {
    const texts = el.tagName === 'a' ? textsIn(el) : [], said = texts.map((x) => x.value).join('').trim();
    if (!/^(?:https?:\/\/|www\.)\S+$/i.test(said)) return;
    const article = articleAt(said.replace(/^www\./i, 'https://$&'));
    if (article && articleAt(getAttr(el, 'href') ?? '')?.id === article.id) cuts.push(...texts.map((x, i) => ({ ...x.sourceCodeLocation, text: i ? '' : escHtml(article.title) })));
  });
  return withCuts(html, cuts);
}

async function linksStep(m: Move, input: Input): Promise<object> {
  const { ctx, site, about: { blog }, memory, visits, files, run } = m;
  const draft = slimDraft(site), table = buildUrlTable(draft, { drafts: true }), dead = new Map<string, string[]>();
  // Without a redirect of its own a short address opens the home page, which nobody meant.
  const finds = (href: string) => !shortAddress(href) && linkTo(draft, table, href) === 'there';
  const texts: { id: string; links: string[]; placed: string[]; spelled: boolean }[] = [], places = new Map<string, Set<string>>();
  let since = Date.now();
  for (const [id, had] of memory.all<Kept>('article')) {
    const e = site.entry(had.entry), body = e?.fields.body;
    if (typeof body !== 'string') continue;
    const { dead: links, placed, ids } = linksIn(finds, body), spelled = SPELLED.test(body);
    if (links.length || placed.length || spelled) texts.push({ id, links, placed, spelled });
    places.set(e!.id, ids);
    for (const x of links) { const by = dead.get(x); if (by) by.push(e!.id); else dead.set(x, [e!.id]); }
    if (Date.now() - since > 50) { await breath(); since = Date.now(); }
  }

  const moved = new Map(movedAway(memory, (id) => table.pathOf('entry', id)).map((x) => [x.path, x.now]));
  /** Where a short address leads, when something is there. */
  const endOf = (x: string) => { const at = table.redirectOf(x)?.to; return at?.startsWith('/') ? (finds(at) ? readablePath(at) : undefined) : at; };
  const to = new Map<string, string | null>([...dead.keys()].flatMap((x): [string, string][] => { const there = shortAddress(x) ? endOf(x) : moved.get(readablePath(x)); return there === undefined ? [] : [[x, there]]; }));
  // What did not answer the last time is asked once more.
  const asked = await visits.each([...dead.keys()].filter((x) => { const had = memory.get<KeptLink>('link', x); return !to.has(x) && !(had && (had.status === 200 || had.run === run.id)); }), async (x): Promise<[string, KeptLink] | undefined> => {
    const path = readablePath(x), a = await visits.get(shortAddress(x) ? new URL(x, blog.home).href : writtenOn(blog, path));
    if (!a.status && !a.tooBig) return a.tries > 1 ? [x, { status: 0 }] : undefined;
    const to = a.tooBig ? path : pathOn(blog.home, a.url), file = a.status === 200 && isFileAddress(a.url) ? await files.bring(a.url) : undefined;
    return [x, { status: a.tooBig ? 200 : a.status, ...(file?.path ? { to: `/media/${file.path}` } : to !== undefined && to !== path ? { to } : {}) }];
  });
  await ctx.save(() => { const kept = files.keep(); for (const x of asked) if (x && (kept || !x[1].to?.startsWith('/media/'))) memory.set('link', x[0], { ...x[1], run: run.id }); });
  const whole = visits.quiet || [...dead.keys()].every((x) => to.has(x) || memory.get('link', x));

  const toBuild: NotHere[] = [], unknown: NotHere[] = [];
  let ledOn = 0, takenOut = 0;
  const media = new Set(site.mediaList().map((x) => `/media/${x.path}`));
  // An article that could not come yet is no page to do without: once taken out, the links to it would not come back with it.
  const awaited = new Set([...memory.all<Refused>('refused').values()].flatMap((x) => (x.locked ? [] : [x.path])));
  for (const [x, by] of dead) {
    const had = to.has(x) ? undefined : memory.get<KeptLink>('link', x) ?? (visits.quiet ? { status: 0 } : undefined);
    if (!had) continue;
    if (had.to !== undefined && (media.has(had.to) || finds(had.to))) { to.set(x, had.to); ledOn += by.length; continue; }
    const gone = had.status === 404 || had.status === 410, waits = !gone && awaited.has(readablePath(had.to ?? x));
    if (!gone) (had.status === 200 ? toBuild : unknown).push({ path: x, articles: by.length, in: by.slice(0, 3), ...(had.to === undefined ? {} : { ledTo: had.to }), ...(waits ? { waits } : {}), ...(had.status === 200 ? {} : { status: had.status || 'no answer' }) });
    if (gone || (input.remove && !waits)) { to.set(x, null); takenOut += by.length; }
  }
  /** Where a link leads now; undefined: as before. To a place that the article there does not have it opens the page at its top. */
  const leads = (href: string): string | null | undefined => {
    const [address, place] = parted(href), next = to.get(address), path = next ?? address;
    if (!place || next === null) return next;
    if (path.startsWith('/media/') || places.get(table.route(path)?.id ?? '')?.has(place.slice(1)) === false) return path;
    return next === undefined ? undefined : path + place;
  };
  const changedHere: object[] = [];
  const articleAt = (address: string) => { const path = pathOn(blog.home, address), r = path === undefined ? undefined : table.route(path) ?? table.route(table.redirectOf(path)?.to ?? '/'); return r?.is === 'article' || r?.is === 'item' ? r : undefined; };
  for (const { id, links, placed, spelled } of texts) {
    const some = links.filter((x) => to.has(x));
    if (some.length || spelled || placed.some((x) => leads(x) !== undefined)) await ctx.save(() => {
      // Somebody may have saved it while the old website was asked for its links.
      const had = memory.get<Kept>('article', id), e = had && site.entry(had.entry);
      if (!e) return;
      if (sumOf(e) !== had.sum) { if (some.length) changedHere.push({ entry: e.id, title: e.title, links: some }); return; }
      const old = e.fields.body as string, body = entitled(relinked(old, leads), articleAt);
      if (body === old) return;
      // The day of its last change stays: it says the same.
      const next = site.putEntry(ctx.actor.name, { ...e, fields: { ...e.fields, body } });
      memory.set('article', id, { ...had, sum: sumOf(next) });
    });
  }
  const many = (a: NotHere, b: NotHere) => b.articles - a.articles, led = await keepLed(m);
  return answer(m, 'links', {
    ledOn, takenOut, ...(led.length ? { redirects: { made: led.length, some: led.slice(0, 12) } } : {}),
    ...(toBuild.length && !input.remove ? { hint: `toBuild are pages of the old website that articles link to. ${makePages(toBuild.map((x) => x.path))} Lead others on with redirects.set. "remove":true takes the links to the rest out; until then publish names them.` } : {}),
  }, whole ? { step: 'report' } : { step: 'links', ...(input.remove ? { remove: true } : {}) }, { toBuild: toBuild.sort(many), ...(unknown.length ? { notReached: unknown.sort(many) } : {}), ...(changedHere.length ? { changedHere } : {}) });
}

// ---------- the command ----------

async function open(ctx: SlowCtx, input: Input): Promise<Move> {
  const { source } = input, host = source.url ? hostOf(homeOf(source.url, 'source.url')) : typeof source.file === 'string' && isName(source.file) ? source.file.replace(/^www\./, '') : undefined, about = host && await knownOf(ctx, host);
  if (!about) return fail('import_not_begun', `Nothing is known of ${host ?? 'this file'} here.`, 'Begin without step: that call reads what there is, and names the next one.', 'source');
  const { blob, fetcher } = ctx.platform.ports, memory = new Memory(ctx.site, host), run = memory.run(input.step === 'articles' ? callOf(input.page, replaced(about, input)) : undefined);
  const visits = new Visits(fetcher, about.blog.home, ctx.site.secret(`import:${host}`), run.slow ??= {});
  return { ctx, site: ctx.site, about, memory, visits, run, source: sourceOf(blob, ctx.site.slug, about, visits), files: new Files(ctx, memory, visits, run), refused: [] };
}

const steps: Record<Exclude<Input['step'], 'look'>, (m: Move, input: Input) => Promise<object>> = { blog: blogStep, articles: articlesStep, redirects: redirectsStep, links: linksStep, report: (m, { page }) => report(m, page) };
/** Two at once would store the same pictures twice. */
const busy = new WeakSet<Site>();
define({
  name: 'import.wordpress', title: 'Move a WordPress blog here', scope: 'design', write: true, slow: true, openWorld: true,
  description: 'A blog on WordPress moves into this website: its articles with their pictures, categories, tags and authors, at their old addresses. Begin with the source alone: that call changes nothing and says what there is, what comes and what stays behind. Then make the call that stands in `next`, again and again: blog, articles (some at a time), redirects, links, report. Everything is a draft until publish. Run all of it once more before the domain moves: what is new or changed on the old website comes; what was changed here stays as it is and is named, apart what was changed there too. site.guide {"topic":"import"} tells the whole way.',
  input: inputs, example: { source: { url: 'https://www.example.com' } },
  async run(given, input) {
    const ctx = given as SlowCtx;
    if (busy.has(ctx.site)) fail('import_running', 'An import is already at work in this website.', 'Wait for its answer, and make the call that it names.');
    busy.add(ctx.site);
    try {
      if (input.step === 'look') return await look(ctx, input);
      const m = await open(ctx, input);
      if (input.skip || input.keepSettings !== undefined) await remember(ctx, m.about, input);
      // An undo may have taken the blog away since.
      if (input.step !== 'blog' && !(m.memory.get('blog', 'made') && ctx.site.types().has('article'))) fail('import_not_begun', `The step "${input.step}" comes after "blog".`, sayCall('import.wordpress', { source: named(m.about), step: 'blog' }), 'step');
      const slow = () => Object.values(m.run.slow!).join(), before = slow(), said = await steps[input.step](m, input);
      if (slow() !== before) await ctx.save(() => m.memory.set('blog', 'run', m.run));
      return said;
    } finally { busy.delete(ctx.site); }
  },
});
