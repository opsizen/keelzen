// The index that a visitor's browser searches in (search-js.ts): one file for each language, made of the pages and entries that can be opened and that
// search engines may show. Of each it holds title, address, place, day, a short text, headings, and the words of its text, of a large website those that tell most
// about it; the whole texts would be ten times as much. Portable, and made in small steps: a server has other visitors to answer meanwhile.
import { dateValue, entryDay } from '../core/dates.js';
import { UNREAD, getAttr, parse } from '../core/html/ops.js';
import { refTargets } from '../core/refs.js';
import type { Entry, Page } from '../core/schema.js';
import type { SiteData } from '../core/site.js';
import { isNotFoundPage, localePrefix } from '../core/urls.js';
import { textWidth } from '../core/util.js';
import { articleOf, categoriesAbove, emptyCategories, summaryOf } from './blog.js';
import { contentHtml, urlTableOf } from './page.js';
import { DENSE, KANA } from './search-js.js';

type Node = any;

/** How wide the short text of a page is (textWidth). */
const TEXT = 120;
/** Headings that are kept: so wide in all, which is every one of about two thousand articles; of a website with more an equal part for each page, at least so wide. */
const HEADINGS = 400_000, HEADINGS_EACH = 120;
/**
 * What the words of the texts weigh, in letters: so much in all, which is every word of about 250 articles of 1,200 words and 100 KB for a browser, and at least so many words of each page.
 * Where that is not enough the words on the most pages go first: they weigh most and tell least. Then each page has its next word in turn, as long as there is room,
 * beginning with those that no other page has more often, so that hardly a word of the website is lost.
 */
const WORDS = 300_000, WORDS_EACH = 24;
/** A word in a heading, or in the name of a category or an author, weighs as much as so many in the text. */
const LOUD = 5;
/** So many pages are read at a time, and the words of so many are put in their order. */
const STEP = 3, STEP_WORDS = 200;
/** Kinds of entries whose page lists those that name them. */
const LISTS = new Set<string | undefined>(['category', 'author']);

/** Elements within a line; the others end a word. */
const INLINE = new Set('a abbr b bdi bdo cite code data del dfn em font i ins kbd mark q s samp small span strong sub sup time u var wbr'.split(' '));
const QUIET = new Set([...UNREAD, 'nav', 'form', 'button']);
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** What a visitor reads on a page: its headings, and the rest. */
function read(html: string): { heads: string[]; body: string } {
  const heads: string[] = [];
  const within = (n: Node): string => (n.childNodes ?? []).map((c: Node): string => {
    if (c.nodeName === '#text') return c.value;
    if (!c.tagName || QUIET.has(c.tagName) || getAttr(c, 'hidden') !== undefined || getAttr(c, 'aria-hidden') === 'true') return ' ';
    const text = within(c);
    if (!/^h[1-6]$/.test(c.tagName)) return INLINE.has(c.tagName) ? text : ` ${text} `;
    heads.push(squash(text));
    return ' ';
  }).join('');
  const body = squash(within(parse(html)));
  return { heads: [...new Set(heads.filter(Boolean))], body };
}

/** The start of a text, up to the end of a word where words have spaces between them. */
function start(text: string, width: number): string {
  if (textWidth(text) <= width) return text;
  let out = '';
  for (const c of text) if ((width -= textWidth(c)) >= 0) out += c; else break;
  return out.replace(/\s\S{0,20}$/, '') + '…';
}

const WORD = /[\p{L}\p{N}\p{M}]+/gu, dense = new RegExp(`[${DENSE}]`, 'u'), kana = new RegExp(`^[${KANA}]+$`, 'u');
/** The words of a text in small letters. Where no space stands between them the runtime finds them, but it takes foreign ones in katakana apart. */
function wordsOf(text: string, cutter: Intl.Segmenter): string[] {
  const s = text.normalize('NFKC').toLowerCase();
  if (!dense.test(s)) return s.match(WORD) ?? [];
  const out: string[] = [];
  let foreign = '';
  for (const { segment } of cutter.segment(s)) {
    if (kana.test(segment)) { foreign += segment; continue; }
    if (foreign) out.push(foreign);
    foreign = '';
    out.push(...(segment.match(WORD) ?? []));
  }
  return foreign ? [...out, foreign] : out;
}

interface Row { title: string; path: string; place: string; day: string; at: number; text: string; heads: { text: string; wide: number; words: number[] }[]; /** By word how much it weighs here; 0: a visitor finds it in what is shown. */ words: Map<number, number> }

/** The words of the index as text (WORDS). */
async function wordsFor(rows: Row[], names: string[], pause: () => Promise<unknown>): Promise<{ words: string; common: string; often: string }> {
  /** `on`: so many pages have it, `inText` of them only in the text. `weighs`: its line with all of these. `best`: the page where it is heaviest, with `most`. `at`: the pages that are kept. */
  const all = names.map((name) => ({ name, on: 0, inText: 0, weighs: name.length + 1, last: 0, best: 0, most: 0, at: [] as number[], left: false }));
  rows.forEach(({ words }, n) => {
    for (const [id, weight] of words) {
      const w = all[id]!;
      w.on++;
      if (!weight) continue;
      w.inText++;
      w.weighs += 1 + String(n - w.last).length;
      w.last = n;
      if (weight > w.most) Object.assign(w, { best: n, most: weight });
    }
  });
  const known = all.filter((w) => w.inText), often = Math.max(10, rows.length / 4), half = Math.max(often, rows.length / 2);
  let over = known.reduce((sum, w) => sum + w.weighs, -WORDS);
  if (over > 0) for (const w of known.filter((w) => w.on > often).sort((a, b) => b.on - a.on)) if (over > 0) { w.left = true; over -= w.weighs; }

  const telling: (typeof all)[] = [];
  for (const { words } of rows) {
    const n = telling.length, each = [...words].flatMap(([id, weight]) => { const w = all[id]!; return weight && !w.left ? [{ w, here: Number(w.best === n), score: weight * Math.log((rows.length + 1) / w.on) }] : []; });
    telling.push(each.sort((a, b) => b.here - a.here || b.score - a.score || (a.w.name < b.w.name ? -1 : 1)).map((x) => x.w));
    if (telling.length % STEP_WORDS === 0) await pause();
  }
  for (let nth = 0, room = WORDS, more = true; more && (over <= 0 || room > 0 || nth < WORDS_EACH); nth++) {
    more = false;
    telling.forEach((words, n) => {
      const w = words[nth];
      if (!w) return;
      room -= (w.at.length ? 0 : w.name.length + 1) + 1 + String(Math.ceil(rows.length / w.inText)).length;
      w.at.push(n);
      more = true;
    });
  }
  const leftOut = (which: (on: number) => boolean) => known.filter((w) => w.left && which(w.on)).map((w) => w.name).sort().join(' ');
  return {
    // In each line a word and the pages that have it in their text: the number of the first one, then the steps from one to the next, and a "+" where there are more than these.
    words: known.filter((w) => w.at.length).map(({ name, at, inText }) => [name, ...at.sort((a, b) => a - b).map((n, i) => n - (at[i - 1] ?? 0)), ...(at.length < inText ? ['+'] : [])].join(' ')).sort().join('\n'),
    // Those that are left out: on more than half of the pages, or on more than a quarter.
    common: leftOut((on) => on > half), often: leftOut((on) => on <= half),
  };
}

async function make(d: SiteData, locale: string, drafts: boolean, pause: () => Promise<unknown>): Promise<string> {
  const table = urlTableOf(d, drafts), tz = d.settings.timezone, home = localePrefix(locale, d.settings.defaultLocale), now = new Date(d.at);
  const pages = new Map(d.pages.map((p) => [p.id, p])), entries = new Map(d.entries.map((e) => [e.id, e])), empty = emptyCategories(d);
  const cutter = new Intl.Segmenter(locale, { granularity: 'word' });
  const ids = new Map<string, number>(), names: string[] = [];
  /** The nearest page above in the address, but for the home page. */
  const above = (path: string): string => {
    for (let p = path.slice(0, path.lastIndexOf('/')); p.length > home.length; p = p.slice(0, p.lastIndexOf('/'))) {
      const r = table.byPath.get(p);
      if (r) return (r.kind === 'page' && pages.get(r.id)!.navTitle) || r.title;
    }
    return '';
  };

  const rowOf = (x: Page | Entry, path: string): Row => {
    const type = 'type' in x ? d.types.get(x.type) : undefined, e = type && (x as Entry);
    const { heads, body } = read(contentHtml(d, table, x, now));
    const text = start(squash((typeof e?.fields.summary === 'string' && e.fields.summary) || x.seo.description || (e && summaryOf(type!, e)) || body), TEXT);
    const place = (e && (categoriesAbove(d, table, e).at(-1) ?? articleOf(d, e).categories[0])?.title) ?? above(path), date = type?.kind === 'article' ? e!.date : undefined;
    const words: Row['words'] = new Map(), weigh = (s: string, by: number, there = false) => wordsOf(s, cutter).flatMap((w) => {
      if ((w.length < 2 && !dense.test(w)) || w.length > 40) return [];
      let id = ids.get(w);
      if (there && (id === undefined || !words.has(id))) return [];
      if (id === undefined) ids.set(w, (id = names.push(w) - 1));
      words.set(id, by && (words.get(id) ?? 0) + by);
      return id;
    });
    weigh(body, 1);
    const loud = heads.map((h) => ({ text: h, wide: textWidth(h), words: weigh(h, LOUD) }));
    // The page of a category, a tag or an author lists this entry. Of any other name only those words count that a visitor reads on the page: it can be for the owner alone.
    for (const f of type?.fields ?? []) if (f.type === 'ref') for (const to of refTargets(d.entries, f.to!, e!.fields[f.name], locale)) weigh(to.title, LOUD, !(LISTS.has(d.types.get(to.type)?.kind) && table.pathOf('entry', to.id)));
    weigh([x.title, place, text].join('\n'), 0);
    return { title: x.title, path: table.href(path), place, day: date ? entryDay(date, tz) : '', at: dateValue(date, tz), text, heads: loud.filter((h) => h.text !== x.title), words };
  };
  const rows: Row[] = [];
  for (const { kind, id, locale: L, path } of table.routes()) {
    const x = (kind === 'page' ? pages : entries).get(id)!;
    if (L !== locale || x.seo.noindex || empty.has(id) || (kind === 'page' && isNotFoundPage(d.settings, x as Page))) continue;
    rows.push(rowOf(x, path));
    if (rows.length % STEP === 0) await pause();
  }
  // The order among equals: what has no date first, then the newest.
  rows.sort((a, b) => Number(!!a.day) - Number(!!b.day) || b.at - a.at || (a.title < b.title ? -1 : a.title > b.title ? 1 : a.path < b.path ? -1 : 1));

  const room = rows.reduce((sum, r) => r.heads.reduce((n, h) => n + h.wide, sum), 0) > HEADINGS ? Math.max(HEADINGS_EACH, Math.floor(HEADINGS / rows.length)) : HEADINGS;
  for (const r of rows) {
    let left = room;
    r.heads = r.heads.filter((h) => h.wide <= left && (left -= h.wide) >= 0);
    for (const h of r.heads) for (const id of h.words) r.words.set(id, 0);
  }

  const places = [...new Set(rows.map((r) => r.place).filter(Boolean))];
  return JSON.stringify({
    places,
    // Title, address, number of the place, day, text, headings.
    pages: rows.map((r) => [r.title, r.path, places.indexOf(r.place), r.day, r.text, r.heads.map((h) => h.text).join('\n')]),
    ...await wordsFor(rows, names, pause),
  });
}

const made = new WeakMap<SiteData, Map<string, { index: Promise<string>; hurry: () => void }>>();
/**
 * The index of a language as JSON, made once for each view of the site; undefined for a language that the site does not have. `drafts`: with the pages
 * and entries that are drafts. `rest`: nobody waits for the index yet, so this stands between the steps; as soon as somebody does, it goes on at once.
 */
export function searchIndex(d: SiteData, locale: string, drafts = false, rest?: () => Promise<unknown>): Promise<string> | undefined {
  if (!d.settings.locales.includes(locale)) return undefined;
  let of = made.get(d);
  if (!of) made.set(d, (of = new Map()));
  const key = `${locale}|${drafts}`;
  let one = of.get(key);
  if (!one) {
    let hurry!: () => void, resting = rest;
    const wanted = new Promise<void>((go) => { hurry = () => { resting = undefined; go(); }; });
    of.set(key, (one = { hurry, index: make(d, locale, drafts, () => (resting ? Promise.race([resting(), wanted]) : new Promise((go) => setTimeout(go)))) }));
  }
  if (!rest) one.hurry();
  return one.index;
}
