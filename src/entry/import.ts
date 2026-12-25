// `keelzen import …`: import.wordpress and import.check in the shell. Each of their calls does a part and names the next one; here they are made to the end, with a line for each.
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { Refused, addressWord, typed, word } from './shell.js';
import { sayCall } from '../core/calls.js';
import { shown } from '../core/util.js';
import { noPage } from '../import/survey.js';

/** Runs a command and gives its answer; throws Refused. */
type Run = (name: string, input: unknown) => Promise<any>;

export const IMPORT_USAGE = `keelzen import wordpress <address or export file…> --site <slug> [--look] [--user <name> --key <key or - for standard input>]
      [--list </address of the page with the articles>] [--skip <numbers or addresses, with commas>] [--keep-settings] [--no-pictures] [--remove-dead-links]
  keelzen import check <address of the old website> --site <slug> [--fresh]`;

/** As much of a file as one call takes. */
const PART = 3 * 1024 * 1024;
/** So often in a row the old website may ask for a break before it counts as gone. */
const WAITS = 10;

/** " --site my-site" when somebody typed it: the commands that are printed need it too. */
let forSite = '';
/** One line. A line break within it comes from the old website, which could write lines of its own with it. */
const oneLine = (text: string) => shown(shown(text), /\n/g);
/** A line with words of the old website, which are never taken for a command. */
const print = (text: string) => process.stdout.write(`${oneLine(text)}\n`);
/** What Keelzen says, with the calls that it names as somebody types them. It can begin with empty lines. `about`: words of the old website before it. */
const say = (text = '', about = '', to: NodeJS.WriteStream = process.stdout) => { const said = text.replace(/^\n+/, ''); to.write(`${'\n'.repeat(text.length - said.length)}${typed(oneLine(said), forSite, oneLine(about))}\n`); };
const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : more}`;

/** An export file in the parts that import.wordpress takes. */
async function sent(run: Run, file: string): Promise<string> {
  const f = fs.openSync(file, 'r'), size = fs.fstatSync(f).size, data = Buffer.alloc(PART);
  let upload: string | undefined;
  try {
    for (let index = 0; index * PART < Math.max(1, size); index++) {
      const n = fs.readSync(f, data, 0, PART, index * PART);
      ({ upload } = await run('media.uploadChunk', { ...(upload ? { upload } : {}), index, data: data.toString('base64', 0, n) }));
    }
  } finally { fs.closeSync(f); }
  return upload!;
}

/** An answer with all pages of its lists: a person has room for them. */
async function whole(run: Run, first: any): Promise<any> {
  const all = { ...first };
  for (let page = first; page.nextPage;) {
    page = await run(page.nextPage.cmd, page.nextPage.input);
    for (const [k, x] of Object.entries<any>(page)) if (Array.isArray(x)) all[k] = [...(all[k] ?? []), ...x]; else if (Array.isArray(x?.list)) all[k] = { ...x, list: [...(all[k]?.list ?? []), ...x.list] };
  }
  return all;
}

type Lost = { kind: string; what: string; after?: string };
type Left = { path?: string | null; title: string; lost?: Lost[]; missing?: [string, string, string?][]; took?: [string, string][]; more?: Record<string, number> };
const behind = (words?: string) => (words ? ` after "${words}"` : '');
/** What is of one kind stands together, each with its place, because somebody has to look at every one. */
const lostIn = (all: Lost[]) => [...new Set(all.map((l) => l.kind))].map((kind) => { const some = all.filter((l) => l.kind === kind); return `${some.length > 1 ? `${some.length} × ` : ''}${kind} ${[...new Set(some.map((l) => `(${l.what})${behind(l.after)}`))].join(', ')}`; });
const leftIn = (x: Left) => [...Object.values(x.more ?? {}).map((n) => `${n} more, and these`), ...lostIn(x.lost ?? []), ...(x.missing ?? []).map(([address, why, after]) => `no file ${address} (${why})${behind(after)}`), ...(x.took ?? []).map(([address, place]) => `${place} in place of ${address}`)].join('; ');

/** What changes in the settings of this whole website, or has changed. */
const settingsIn = ({ trailingSlash, timezone }: { trailingSlash?: boolean; timezone?: string } = {}) => [...(trailingSlash === undefined ? [] : [trailingSlash ? 'addresses end with "/"' : 'addresses have no "/" at their end']), ...(timezone ? [`the time zone is ${timezone}`] : [])].join(', ');

/** One line for what a call has done, and one for each thing that somebody should know of. */
function tell(r: any): void {
  const made = (x: any) => (x?.made ?? 0) + (x?.updated ?? 0), seconds = `${r.requests} requests, ${r.seconds} s`;
  if (r.step === 'look') {
    const { articles, pages, categories, tags, authors, pictures } = r.found;
    print(`${r.website.address}: ${r.website.name}`);
    say(`  ${[many(articles, 'article'), pages === null ? 'pages not known' : many(pages, 'page'), many(categories, 'category', 'categories'), many(tags, 'tag'), many(authors, 'author'), ...(pictures ? [many(pictures, 'file')] : [])].join(', ')}. Language ${r.website.language ?? 'not known'}, time zone ${r.website.timezone ?? 'not known'}.`);
    say(`  Stays there: ${r.stays.map((x: string) => x.replace(/\.$/, '')).join('; ')}.`);
    if (r.mainName) say(`  ${r.mainName}`);
    if (r.pagesThere?.length) print(`  Pages: ${r.pagesThere.map((x: { path: string }) => x.path).join(', ')}`);
    for (const x of r.littleText ?? []) print(`  ! Little text of its own: ${x.path ?? x.id} (${x.had.join(', ') || 'empty'})`);
    if (r.changesHere) say(`  Changes in the settings of this whole website: ${settingsIn(r.changesHere)}.`);
    for (const x of r.before) say(`  ! ${x}`);
  } else if (r.step === 'blog') {
    say(`Blog: ${many(made(r.categories), 'category', 'categories')}, ${many(made(r.tags), 'tag')}, ${many(made(r.authors), 'author')} (${seconds})`);
    if (settingsIn(r.settings)) say(`  Set for this whole website: ${settingsIn(r.settings)}`);
    for (const x of r.movedAsThere ?? []) print(`  Has the address that it has there now: ${x}`);
  }
  else if (r.step === 'articles') say(`Articles: ${r.progress}, ${made(r)} written, ${many(r.pictures.stored, 'file')} with ${r.pictures.MB} MB (${seconds})`);
  else if (r.step === 'redirects') say(`Redirects: ${r.made} made`);
  else if (r.step === 'links') {
    say(`Links: ${r.ledOn} led on to new addresses, ${r.takenOut} that led nowhere taken out (${seconds})`);
    if (r.redirects) print(`  The old website led these on by itself, and now this one does: ${r.redirects.some.map((x: { from: string; to: string }) => `${x.from} → ${x.to}`).join(', ')}${r.redirects.made > r.redirects.some.length ? `, and ${r.redirects.made - r.redirects.some.length} more` : ''}`);
  }
  for (const [kind, what] of [['changedHere', 'Changed here since, so it stays as it is'], ['changedThereToo', 'Changed here and on the old website; it stays as it is here'], ['deletedHere', 'Deleted here, so it does not come again'], ['leftOut', 'Left out'], ['alreadyThere', 'Has something of this website at its address, which stays']] as const) {
    const all = [r, r.categories, r.tags, r.authors].flatMap((x) => (Array.isArray(x?.[kind]) ? x[kind] as unknown[] : [])).map((x) => (typeof x === 'string' ? x : (x as { title: string }).title));
    if (all.length) print(`  ${what}: ${all.join(', ')}`);
  }
  for (const x of r.refused ?? []) say(`${x.why} ${x.fix}`, `  ! ${x.path ?? x.title}: `);
  for (const [kind, n] of Object.entries(r.more ?? {})) say(`  And ${n} more (${kind}).`);
  if (r.wait) say(`  ${r.why.replace(/ Make the next call[\s\S]*$/, '')} It goes on in ${r.wait} seconds.`);
}

async function move(run: Run, given: string[], o: Record<string, string | boolean | undefined>): Promise<number> {
  const files = given.filter((x) => fs.existsSync(x)), online = given.length === 1 && !files.length && !/\.(?:xml|jsonl?|ndjson)(?:\.gz)?$/i.test(given[0]!);
  if (!online && files.length < given.length && !given.every((x) => /^https?:/.test(x))) throw new Refused(`There is no file ${given.find((x) => !files.includes(x))}.`);
  const ids: string[] = [];
  for (const x of given) if (!online) ids.push(files.includes(x) ? await sent(run, x) : x);
  const key = o.key === '-' ? fs.readFileSync(0, 'utf8').trim() : o.key, more = { ...(o.list ? { list: o.list } : {}), ...(o.skip ? { skip: String(o.skip).split(',').map((x) => x.trim()).filter(Boolean) } : {}), ...(o['keep-settings'] ? { keepSettings: true } : {}) };
  let input: any = { source: online ? { url: given[0], ...(o.user ? { user: o.user } : {}), ...(key ? { key } : {}) } : { file: ids }, ...more }, toBuild: { path: string; articles: number; waits?: boolean }[] = [];
  for (let waits = 0; ;) {
    const r = await whole(run, await run('import.wordpress', input));
    tell(r);
    if (o.look) return 0;
    toBuild = r.toBuild ?? toBuild;
    if (r.step === 'report' && r.next.cmd === 'import.check') {
      const { there, here, notHere = 0 } = r.articles;
      say(`\n${here} of ${many(there, 'article')} and ${many(r.pictures.stored, 'file')} with ${r.pictures.MB} MB are in the draft.`);
      if (notHere) say(`MISSING (${notHere}):`);
      for (const x of r.notHere ?? []) say(`${x.why} ${x.fix}`, `  ${x.path}: `);
      if (r.unnamed) say(`  ${r.unnamed}`);
      if (r.differentThere) { say(`DIFFERENT THERE NOW (${r.differentThere.list.length}). ${r.differentThere.answer}`); for (const x of r.differentThere.list) say(`${x.why}${x.call ? ` ${x.call}` : ''}`, `  ${x.path}: `); }
      if (r.authorsWithoutName) { say(`AUTHORS WITHOUT A NAME (${r.authorsWithoutName.list.length}). ${r.authorsWithoutName.answer}`); for (const x of r.authorsWithoutName.list) print(`  ${x.entry}: ${many(x.articles, 'article')}, like ${x.like.join(', ')}`); }
      if (r.pictures.missing) say(`${many(r.pictures.missing, 'file')} did not come. ${r.pictures.answer}`);
      for (const x of r.notes ?? []) say(`  ! ${x}`);
      if (r.toFinish.length) say('To finish by hand:');
      for (const x of r.toFinish as Left[]) print(`  ${x.path ?? x.title}: ${leftIn(x)}`);
      const odd = noPage(toBuild.map((x) => x.path));
      if (toBuild.length) say(o['remove-dead-links'] ? 'Articles linked to these pages, which nobody has made here:' : `Articles link to these pages, and publish waits for them. Make them, lead their addresses on with ${sayCall('redirects.set', { from: '/old', to: '/new' })}, or run this again with --remove-dead-links${odd ? `. A page has only a to z, digits and hyphens in its address: make one like ${odd} under another, and lead the old one there` : ''}:`);
      for (const x of toBuild) print(`  ${x.path} (${many(x.articles, 'article')}${x.waits && o['remove-dead-links'] ? '; the links stay until it has come' : ''})`);
      if (r.moved) say('At a new address, because this server needs the old one itself:');
      for (const x of r.moved ?? []) print(`  ${x.path} → ${x.now} (${x.leadsOn ? 'the old one leads there' : 'nothing leads there from the old one'})`);
      if (r.formerNames) say(r.formerNames);
      say(`\nNow look through the articles in the admin. Then: keelzen import check ${addressWord(r.next.input.url)}${forSite}`);
      return notHere ? 1 : 0;
    }
    waits = r.wait ? waits + 1 : 0;
    if (waits > WAITS) throw new Refused(`The old website has not answered ${WAITS} times. Run the same command once more later: it goes on where it stopped. Without the pictures: --no-pictures`);
    if (r.wait) await sleep(r.wait * 1000);
    input = { ...r.next.input, ...(o['no-pictures'] && r.next.input.step === 'articles' ? { pictures: false } : {}), ...(o['remove-dead-links'] && r.next.input.step === 'links' ? { remove: true } : {}) };
  }
}

async function check(run: Run, url: string, fresh: boolean): Promise<number> {
  let r: any, waits = 0;
  for (let input: any = { url, perPage: 1000, ...(fresh ? { fresh } : {}) }; ; input = { ...r.next.input, perPage: 1000 }) {
    r = await run('import.check', input);
    if (r.groups) break;
    say(`${many(r.read, 'address', 'addresses')} read (${r.requests} requests, ${r.seconds} s)`);
    waits = r.wait ? waits + 1 : 0;
    if (waits > WAITS) throw new Refused(`The old website has not answered ${WAITS} times. Run the same command once more later: it goes on where it stopped.`);
    if (r.wait) await sleep(r.wait * 1000);
  }
  const states = ['same', 'redirect', 'gone', 'draft', ...['notKept', 'elsewhere'].filter((x) => r[x]), ...(Object.values<Record<string, number>>(r.groups).some((n) => n.waits) ? ['waits'] : []), 'missing'], line = (name: string, n: (string | number)[]) => say(name.padEnd(36) + n.map((x) => String(x).padStart(10)).join(''));
  say(`${many(r.addresses, 'address', 'addresses')} of the old website, read on ${new Date(r.readOn).toLocaleString('sv').slice(0, 16)}`);
  if (r.mainName && !r.mainName.answer) say(`Its main name is ${r.mainName.old}, and so it is here.`);
  say();
  line('', states.map((x) => ({ notKept: 'not kept', missing: 'MISSING' })[x] ?? x));
  for (const [kind, n] of Object.entries<Record<string, number>>(r.groups)) line(kind, states.map((x) => n[x] ?? 0));
  for (const x of [r.mainName?.answer, r.slash, r.formerNames]) if (x) say(`\n${x}`);
  // The lists come in pages.
  const nowhere = new Map<string, { n: number; answer: string; addresses: string[] }>(), drafts: string[] = [], bare: string[] = [], notKept: { path: string; now: string | null }[] = [], elsewhere: { from: string; to?: string; n: number; like?: string; now?: string }[] = [];
  for (let page = r; page; page = page.next ? await run('import.check', page.next.input) : undefined) {
    for (const x of page.nowhere ?? []) { const had = nowhere.get(x.kind); if (had) had.addresses.push(...x.addresses); else nowhere.set(x.kind, x); }
    drafts.push(...(page.drafts?.addresses ?? []));
    notKept.push(...(page.notKept?.addresses ?? []));
    elsewhere.push(...(page.elsewhere?.redirects ?? []), ...(page.elsewhere?.byName ?? []));
    bare.push(...(page.pictures?.in ?? []));
  }
  if (r.notRead) { say(`\nNOT READ (${r.notRead.list.length}). ${r.notRead.answer}`); for (const [what, why] of r.notRead.list) print(`  ${what}: ${why}`); }
  if (r.pictures) { say(`\nWITHOUT ALL THEIR PICTURES, ${many(r.pictures.articles, 'article')} (${many(r.pictures.missing, 'file')}). ${r.pictures.answer}`); for (const a of bare) print(`  ${a}`); }
  for (const [kind, x] of nowhere) { say(`\nMISSING, ${kind} (${x.n}). ${x.answer}`); for (const a of x.addresses) print(`  ${a}`); if (x.n > x.addresses.length) say(`  and ${(x.n - x.addresses.length).toLocaleString('en')} more`); }
  if (elsewhere.length) { say(`\nELSEWHERE (${r.elsewhere.n}). ${r.elsewhere.answer.replace(' (byName)', '')}`); for (const a of elsewhere) print(`  ${a.from} → ${a.to ?? 'gone'}: ${many(a.n, 'address', 'addresses')}${a.like ? `, like ${a.like}` : ', by its name'}${a.now ? `, which is at ${a.now} here` : ''}`); }
  if (drafts.length) { say(`\nDRAFTS (${r.drafts.n}). ${r.drafts.answer}`); for (const a of drafts) print(`  ${a}`); }
  if (notKept.length) { say(`\nNOT KEPT (${r.notKept.n}). ${r.notKept.answer.replace(' (now)', '')}`); for (const a of notKept) print(`  ${a.path}${a.now === null ? '' : ` → ${a.now}`}`); }
  say(`\n${r.hint?.replace(' (mainName)', '') ?? `${r.missing} missing.`}`);
  say(r.notCounted);
  // Nothing is left to do only where the answer says so, and of a website that is not known at all nobody can.
  return r.hint && (r.addresses || !r.notRead) ? 0 : 1;
}

/** `args`: what stands behind "import". `connect`: opens the data folder. */
export async function importInShell(args: string[], connect: (site: string | undefined) => Promise<{ run: Run; close(): void }>): Promise<number> {
  const usage = (why = '') => { process.stderr.write(`${why && `${why}\n`}Usage:\n  ${IMPORT_USAGE}\n`); return 2; };
  let parsed;
  try {
    parsed = parseArgs({
      args, allowPositionals: true,
      options: {
        site: { type: 'string' }, look: { type: 'boolean' }, user: { type: 'string' }, key: { type: 'string' }, list: { type: 'string' }, skip: { type: 'string' },
        'keep-settings': { type: 'boolean' }, 'no-pictures': { type: 'boolean' }, 'remove-dead-links': { type: 'boolean' }, fresh: { type: 'boolean' },
      },
    });
  } catch (e) { return usage((e as Error).message); }
  const { values, positionals: [what, ...given] } = parsed;
  if (!(what === 'wordpress' && given.length) && !(what === 'check' && given.length === 1)) return usage();
  if (values.site) forSite = ` --site ${word(values.site)}`;
  const { run, close } = await connect(values.site);
  try {
    return what === 'check' ? await check(run, given[0]!, !!values.fresh) : await move(run, given, values);
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    for (const x of [e.message, e.fix]) if (x) say(x, '', process.stderr);
    return 1;
  } finally { close(); }
}
