// A file from an old WordPress instead of its REST API: read once, and what an import needs of it is kept beside the site in small pieces, so
// that every later call opens only its own.
import { sayCall } from '../core/calls.js';
import { fail } from '../core/errors.js';
import type { Blob } from '../core/ports.js';
import { decodeHtml } from './entities.js';
import { besideIn, numberFor, thingIn } from './fields.js';
import { hostOf, pathOn } from './visits.js';
import { articleOf, crowdedDays, headFrom, idOf, inUse, nameOfPost, parentsFrom, personOf, raw, slashOf, slugOf, termsOf, thinOf, zoneOf, IN_FEED, PARTS_OF_WP, PORTION, type OldArticle, type OldBlog, type OldFile, type Person, type Source, type Thin, type WpLists, type WpPost, type WpTerm } from './wordpress.js';
import { Wxr } from './wxr.js';

const MB = 1024 * 1024, PIECE = MB;
const EXPORT = 'In WordPress: Tools > Export > All content. Or on its server: wp export (https://github.com/opsizen/keelzen/blob/main/docs/move-from-wordpress.md).';
const badFile = (why: string, fix = EXPORT) => fail('unsupported_file', why, fix, 'source.file');
const AGAIN = 'Write it once more. Where the old server stops in the middle again, "wp export" on it has no limit of time, or take the articles of one year after the other (Tools > Export > Posts) and send all files together.';

/** How much a file may ask of this host. `memory`: letters of one line or one article, and of all that has to be kept until the last one. `whole`: bytes of a file when it is unpacked. */
export interface Room { memory: number; whole: number }
/** `maxApiBody`: what the host takes in one request says how much memory it has. */
export const roomOf = (maxApiBody: number): Room => ({ memory: 2 * maxApiBody, whole: 20 * maxApiBody });
const tooMuch = (what: string, bytes: number) => badFile(`${what} more than ${Math.floor(bytes / MB)} MB, which is more than this host has room for.`, 'Send less at a time: the articles of one year after the other (Tools > Export > Posts). Or read the old website from its address: "source":{"url":"https://…"}.');

/** Packed with gzip or not. */
async function* unpacked(pieces: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  const from = pieces[Symbol.asyncIterator](), first = await from.next();
  if (first.done) return;
  const all = (async function* () { yield first.value; for (;;) { const x = await from.next(); if (x.done) return; yield x.value; } })();
  const [a, b] = first.value;
  if (a === 0x50 && b === 0x4b) badFile('This is a ZIP archive. Send the file that is in it.');
  if (a !== 0x1f || b !== 0x8b) return yield* all;
  let failed: unknown;
  const packed = new ReadableStream({ async pull(c) { try { const x = await all.next(); if (x.done) c.close(); else c.enqueue(x.value); } catch (e) { failed = e; throw e; } } });
  const reader = packed.pipeThrough(new DecompressionStream('gzip')).getReader();
  try {
    for (;;) {
      const x = await reader.read().catch(() => { throw failed ?? badFile('The packed file is cut off or broken.', `Pack it once more, or send it unpacked. ${AGAIN}`); });
      if (x.done) return;
      yield x.value;
    }
  } finally {
    // Whoever stops in the middle waits one turn. Node 23 would hand on what it has unpacked meanwhile to a reader that is gone, and the error of that ends the server.
    await breath();
    await reader.cancel().catch(() => {});
  }
}
/** A file in pieces of about a megabyte, however it comes: a long article in some thousand pieces would be looked through some thousand times. */
async function* inPieces(file: AsyncIterable<Uint8Array>, most: number): AsyncGenerator<Uint8Array> {
  let held: Uint8Array[] = [], size = 0, all = 0;
  const joined = () => { const out = new Uint8Array(size); let at = 0; for (const x of held) { out.set(x, at); at += x.length; } held = []; size = 0; return out; };
  for await (const x of unpacked(file)) {
    all += x.length;
    if (all > most) tooMuch('Unpacked the file has', most);
    for (let at = 0; at < x.length; at += PIECE) {
      const some = x.subarray(at, at + PIECE);
      held.push(some);
      size += some.length;
      if (size >= PIECE) yield joined();
    }
  }
  if (size) yield joined();
}

/** What is read of each thing. The rest goes no further than this: the fields of plugins, what a shop knows of somebody. */
const TERM = ['id', 'slug', 'name', 'parent', 'description', 'link', 'count', 'yoast_head_json', 'aioseo_head_json', 'head'], READ: Record<'posts' | 'pages' | 'categories' | 'tags' | 'users' | 'media', string[]> = {
  posts: ['id', 'guid', 'slug', 'link', 'status', 'date', 'date_gmt', 'modified_gmt', 'title', 'content', 'excerpt', 'author', 'featured_media', 'categories', 'tags', 'yoast_head_json', 'aioseo_head_json', 'head', 'old_slugs', 'built_by'],
  pages: ['id', 'link', 'status', 'title', 'content', 'excerpt'], categories: TERM, tags: TERM, users: ['id', 'name', 'first_name', 'last_name', 'link', 'description', 'avatar_urls'], media: ['id', 'source_url', 'alt_text'],
};
/** A list that somebody saved from the REST API or from `wp term list`, or several lists with their names. */
function listsOf(x: object): WpLists {
  const of = (key: string, value: string) => (x as Record<string, unknown>[]).filter((i) => i?.[key] === value);
  const all = (Array.isArray(x) ? { posts: of('type', 'post'), pages: of('type', 'page'), media: of('type', 'attachment'), categories: of('taxonomy', 'category'), tags: of('taxonomy', 'post_tag') } : x) as Record<string, unknown>, out = besideIn(all);
  for (const [k, names] of Object.entries(READ)) if (Array.isArray(all[k])) out[k] = (all[k] as Record<string, unknown>[]).flatMap((i) => (i && typeof i === 'object' ? [thingIn(Object.fromEntries(names.flatMap((n) => (i[n] === undefined ? [] : [[n, i[n]]]))))] : []));
  return out;
}
/** A line that begins like a piece of the file. Only such a one is read: to try it with millions of others would hold the server up. */
const BEGINS = /^\s*(?:\{"|\[[{"\]])/;
function read(json: string): object | undefined {
  try { const x: unknown = JSON.parse(json); return typeof x === 'object' && x ? x : undefined; } catch { return undefined; }
}
/** JSON: whole, or a piece in each line, which can be read one by one. Between the pieces may stand what is none, like a warning of PHP. */
class JsonLines {
  private rest = '';
  private early: string[] = [];
  private pieces = 0;
  private ended = false;
  /** Lines that are no JSON: how many, and the first. */
  odd?: { n: number; first: string };
  /** Letters that wait for what comes after them. */
  size = 0;
  constructor(private readonly give: (lists: WpLists) => void) {}
  push(text: string, last: boolean): void {
    const lines = (this.rest + text).split('\n');
    this.size -= this.rest.length;
    this.rest = last ? '' : lines.pop()!;
    this.size += this.rest.length;
    for (const line of lines) if (line.trim()) {
      const x = this.pieces && BEGINS.test(line) || /^\s*\{"(?:index|posts|pages|categories|tags|users|media|comments|blocks|other|end)":/.test(line) ? read(line) as WpLists | undefined : undefined;
      // A short line takes more room than its letters.
      if (x) { this.pieces++; this.ended = !!x.end; this.give(listsOf(x)); } else if (this.pieces) this.noPiece(line); else { this.early.push(line); this.size += line.length + 50; }
    }
    if (!last) return;
    // One piece alone is a whole file.
    if (this.pieces > 1 && !this.ended) badFile('The file is cut off: its last line is missing, which says {"end":true}.', `${AGAIN} When you know that the file is whole, write that line at its end.`);
    const early = this.early.splice(0), whole = this.pieces ? undefined : read(early.join('\n')), lists = whole ? [whole] : early.flatMap((line) => { const x = BEGINS.test(line) ? read(line) : undefined; if (!Array.isArray(x)) this.noPiece(line); return Array.isArray(x) ? [x] : []; });
    for (const x of lists) this.give(listsOf(x));
    if (!lists.length && !this.pieces) badFile('The file is neither an export of WordPress (XML) nor JSON.');
  }
  private noPiece(line: string): void {
    // A piece that nobody can read would be missing without a word.
    if (BEGINS.test(line) || /^\s*[{}[\]"][,{}[\]\s]*$/.test(line)) badFile(`The file is cut off or broken in the line that begins with ${line.trim().slice(0, 80)}`, AGAIN);
    this.odd = { n: (this.odd?.n ?? 0) + 1, first: this.odd?.first ?? line.trim().slice(0, 120) };
  }
}
/** Between two long pieces of work: everybody else gets a turn. A long file or text must not keep the visitors of all websites waiting. */
export const breath = () => new Promise<void>((r) => setTimeout(r, 0));
/** The same for many short ones: awaited before each, it lets others go first only when they have waited for a while. */
export function turns(): () => Promise<void> | undefined {
  let since = Date.now();
  return () => (Date.now() - since < 50 ? undefined : breath().then(() => { since = Date.now(); }));
}
/** Answers with the lines that nobody can read. */
async function readFile(file: AsyncIterable<Uint8Array>, room: Room, give: (lists: WpLists) => void, after: () => Promise<void>): Promise<JsonLines['odd']> {
  const text = new TextDecoder(), wxr = new Wxr((x) => give(listsOf(x))), json = new JsonLines(give);
  let xml: boolean | undefined;
  const take = (s: string, last: boolean) => {
    xml ??= s.trim() ? s.trim().startsWith('<') : undefined;
    if (xml) wxr.push(s); else json.push(s, last);
    if (wxr.size + json.size > room.memory) tooMuch('One article or one line of the file has', room.memory);
  };
  for await (const piece of inPieces(file, room.whole)) {
    take(text.decode(piece, { stream: true }), false);
    await after();
    await breath();
  }
  take(text.decode(), true);
  if (xml && wxr.other) badFile('The file is neither an export of WordPress (XML) nor JSON.');
  if (xml && !wxr.whole) badFile('The file is cut off: its end is missing, which says </channel></rss>.', AGAIN);
  return json.odd;
}

/** `host`: as in hostOf; a port would be no name of a folder. */
export const keptAt = (site: string, host: string) => `sites/${site}/imports/${host.replace(/[^\w.-]/g, '_')}/`;
export const encoded = (x: unknown) => new TextEncoder().encode(JSON.stringify(x));
export async function readKept<T>(blob: Blob, key: string): Promise<T | undefined> {
  const b = await blob.get(key);
  return b ? JSON.parse(new TextDecoder().decode(b.body)) as T : undefined;
}
/** Where what was read of files is kept. */
export const readAt = (site: string, { home, reading }: Pick<OldBlog, 'home' | 'reading'>) => `${keptAt(site, hostOf(home))}read/${reading}/`;
const pieceAt = (at: string, n: number) => `${at}${String(n).padStart(5, '0')}.json`;

/** Reads the files of one website (the articles can be in one, the pages in another) and keeps the articles in pieces of ten. */
export async function keepFiles(blob: Blob, site: string, files: AsyncIterable<Uint8Array>[], room: Room): Promise<OldBlog> {
  const all = { index: {} as NonNullable<WpLists['index']>, categories: [], tags: [], users: [], media: [], blocks: {}, other: {} } as Required<Omit<WpLists, 'posts' | 'pages' | 'comments' | 'end'>>;
  const had = new Map<number, string>(), waiting: WpPost[] = [], pages: OldBlog['pages'] = [], places: { id: number; path?: string; categories: string[]; date?: string; changed?: string }[] = [], writers = new Map<number, string>(), links: string[] = [], thin: Thin[] = [], used = { categories: new Set<number | string>(), tags: new Set<number | string>() };
  const reading = Date.now().toString(36), seen = new Set<string>();
  let comments = 0, pieces = 0, at = '', home = '', heads = false, named = false, weight = 0;
  const homeOf = (x: string | undefined) => (/^https?:\/\/./.test(x ?? '') ? x!.replace(/[?#].*$/, '').replace(/(?<!\/)\/+$/, '') : '');
  /** All this waits in the memory for the end of the last file. A small thing takes more room than its letters. */
  const weigh = (letters: number) => { weight += letters + 100; if (weight > room.memory) tooMuch('Without its articles the file has', room.memory); };
  const give = (x: WpLists) => {
    for (const [k, v] of Object.entries(x.index ?? {})) if (v) (all.index as Record<string, unknown>)[k] ??= v;
    home ||= homeOf(x.index?.home) || homeOf(x.index?.url);
    // A file names the terms of each article once more. What a plugin says of one is long: only what is read of that waits here with it.
    const light = ({ yoast_head_json, aioseo_head_json, ...t }: WpTerm): WpTerm => ({ ...t, head: headFrom({ ...t, yoast_head_json, aioseo_head_json }) });
    for (const k of ['categories', 'tags', 'users', 'media'] as const) for (const thing of x[k] ?? []) {
      const one = k === 'categories' || k === 'tags' ? light(thing) : thing, text = `${k}${JSON.stringify(one)}`;
      if (seen.has(text)) continue;
      seen.add(text);
      weigh(2 * text.length);
      (all[k] as unknown[]).push(one);
    }
    for (const [id, text] of Object.entries(x.blocks ?? {})) { weigh(text.length); all.blocks[id] = text; }
    comments += x.comments ?? 0;
    for (const [k, n] of Object.entries(x.other ?? {})) if (!PARTS_OF_WP.test(k)) { if (!(k in all.other)) weigh(k.length); all.other[k] = (all.other[k] ?? 0) + n; }
    for (const [kind, list] of [['article', x.posts], ['page', x.pages]] as const) for (const p of list ?? []) {
      const { link = '' } = p, known = had.get(idOf(p));
      // Another program than WordPress can give several the same number.
      if (known !== undefined && known !== link) p.id = numberFor(link);
      if (had.get(idOf(p)) === link) continue;
      had.set(idOf(p), link);
      const status = p.status ?? 'publish', text = raw(p.content) || raw(p.excerpt), title = raw(p.title);
      weigh(link.length * 2 + title.length);
      if (status !== 'publish') { if (!/^(?:auto-draft|trash|inherit)$/.test(status)) all.other[`${kind}: ${status}`] = (all.other[`${kind}: ${status}`] ?? 0) + 1; }
      else if (kind === 'article') waiting.push(p);
      else pages.push({ id: idOf(p), path: pathOn(home || link, link) ?? '/', title: decodeHtml(title), ...(text.trim() ? {} : { empty: true }) });
    }
  };
  /** Articles go to the store as soon as there are ten, so the memory never holds them all. */
  const keep = async (least: number) => {
    home ||= homeOf(URL.parse(waiting.find((p) => p.link)?.link ?? '')?.origin);
    if (!home || waiting.length < least) return;
    at ||= readAt(site, { home, reading });
    while (waiting.length >= least && waiting.length) {
      const ten = waiting.splice(0, PORTION);
      for (const p of ten) {
        const article = articleOf(p, { home, name: '', categories: [], tags: [], blocks: all.blocks }), { id, path, categories, date, changed, address, head } = article;
        places.push({ id, path, categories, date, changed });
        thin.push(...[thinOf(article) ?? []].flat());
        if (p.link) links.push(p.link);
        heads ||= !!head;
        named ||= !!p.old_slugs;
        for (const k of ['categories', 'tags'] as const) for (const x of p[k] ?? []) used[k].add(typeof x === 'string' ? slugOf(x) : x);
        if (p.author && !writers.has(p.author)) writers.set(p.author, address);
      }
      await blob.put(pieceAt(at, ++pieces), encoded(ten));
    }
  };
  let odd: OldBlog['odd'];
  try {
    for (const file of files) {
      const x = await readFile(file, room, give, () => keep(PORTION));
      if (x) odd = { n: (odd?.n ?? 0) + x.n, first: odd?.first ?? x.first };
      await keep(PORTION);
    }
    await keep(1);
    if (waiting.length) badFile('The file does not say of which website it is: its articles have no address.');
    if (!places.length) badFile('There is no published article in this file.');
  } catch (e) {
    if (at) for (const key of await blob.list(at)) await blob.delete(key);
    throw e;
  }
  const media: Record<string, [url: string, alt: string]> = {};
  for (const f of all.media) if (f.id && f.source_url) media[f.id] = [f.source_url, decodeHtml(f.alt_text ?? '')];
  await blob.put(`${at}files.json`, encoded(media));
  // Of two with the same date WordPress shows the one that was written later first.
  const dated = places.filter((p) => p.date).reverse().sort((a, b) => Date.parse(b.date!) - Date.parse(a.date!)), { index } = all;
  const zone = zoneOf(index, index.language, dated.map((p) => p.date!));
  const people = new Map<number, Person>();
  for (const { id, ...u } of all.users) if (id && writers.has(id)) people.set(id, { ...people.get(id), ...personOf({ ...u, id }, home), article: writers.get(id) });
  return {
    home, name: decodeHtml(index.name ?? ''), about: decodeHtml(index.description ?? ''), ...(index.language ? { language: index.language } : {}), ...(zone ? { zone } : {}),
    articles: places.length, pictures: Object.keys(media).length, ...(comments ? { comments } : {}), ...(thin.length ? { thin } : {}), crowded: crowdedDays(places), ...(odd ? { odd } : {}), ...((index.articles ?? 0) > places.length ? { counted: index.articles } : {}), other: all.other, blocks: all.blocks, slash: slashOf(links), heads, ...(named ? {} : { formerNames: false }), reading,
    ...inUse(parentsFrom(termsOf(all.categories, home), places), used.categories), tags: inUse(termsOf(all.tags, home), used.tags).categories, people: [...people.values()],
    pages, ...(index.page_for_posts ? { listPage: index.page_for_posts } : {}), ...(index.posts_per_page ? { perPage: index.posts_per_page } : {}), newest: dated.flatMap((p) => p.path ?? []).slice(0, 100), inFeed: dated.slice(0, IN_FEED).map((p) => p.id),
  };
}

/** The articles and files of what keepFiles has read. */
export function fileSource(blob: Blob, site: string, blog: OldBlog): Source {
  const at = readAt(site, blog);
  let media: Record<string, [string, string]> | undefined;
  /** A piece that is gone is not the end: the articles in it and behind it would be missing without a word. */
  const piece = async (n: number) => (await readKept<unknown[]>(blob, pieceAt(at, n)) ?? (n > Math.ceil(blog.articles / PORTION) ? [] : fail('import_not_begun', `What was read of the file of ${hostOf(blog.home)} is not here any more.`, `Send the file again: ${sayCall('import.wordpress', { source: { file: '…' } })}. What has come already stays.`, 'source.file'))).map((x) => thingIn<WpPost>(x));
  return {
    async articles(n): Promise<OldArticle[]> { return (await piece(n)).map((p) => articleOf(p, blog)); },
    async names(n) { return (await piece(n)).map((p) => nameOfPost(p, blog.home)); },
    async files(ids) {
      media ??= (await readKept<Record<string, [string, string]>>(blob, `${at}files.json`)) ?? {};
      return new Map(ids.map((id): [number, OldFile | null] => { const f = media![id]; return [id, f ? { url: f[0], alt: f[1] } : null]; }));
    },
  };
}
