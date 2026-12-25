// What leads through a text: an id at each of its headings, so that a link can go to a part, its contents, the minutes that it takes to read, and the
// day of its last change. The script that marks the part being read is in assets.ts.
import { entryDay } from '../core/dates.js';
import { childEls, getAttr, parse } from '../core/html/ops.js';
import { icon } from '../core/icons.js';
import { sha256Hex } from '../core/sha256.js';
import type { Entry } from '../core/schema.js';
import type { SiteData } from '../core/site.js';
import { escAttr, escHtml, freeName, slugify } from '../core/util.js';
import { beginning, stepOf, textMoment, wordsOf } from '../core/words.js';
import { formatDate, onPage as t } from '../i18n/index.js';
import { TOC_JS_PATH } from './assets.js';
import { closeForm, type RenderCtx } from './expand.js';

type Node = any;
/** `begins`: the first words below one that says no more than "Step 3". */
export interface Heading { id: string; text: string; level: number; begins?: string }
/** A rich text whose headings have ids; `frag` is its parsed HTML, so that nobody has to parse it again. */
export interface Marked { html: string; frag: Node; headings: Heading[] }

/** The contents that a button leads to (`float`). */
const TOC_ID = 'kz-toc';

/** A value as an id and in the links to it; one without Latin letters gets a name of its own, the same at both ends. */
export const anchor = (v: string) => slugify(v) || (v.trim() && `a-${sha256Hex(v.trim()).slice(0, 8)}`);

/** Ids that the page of an entry has beside its texts: those written in its component and its sections. */
function idsBeside(d: SiteData, e: Entry): Set<string> {
  const ids = new Set(['main', TOC_ID]);
  const look = (html = '', depth = 0) => {
    for (const [, id] of html.matchAll(/\sid\s*=\s*["']?([^\s"'>]+)/gi)) ids.add(id!);
    if (depth < 4) for (const [, name] of html.matchAll(/<kz-component\b[^>]*?\sname\s*=\s*["']?([^\s"'>]+)/gi)) look(d.components.get(name!)?.html, depth + 1);
  };
  look(d.components.get(d.types.get(e.type)?.template ?? '')?.html);
  for (const s of e.sections) look(d.sections.get(s));
  return ids;
}

/** Puts `parts`, which are in their order, into `html`, each at its place, and moves the places in the parsed `frag` along. */
function putInto(html: string, frag: Node, parts: { at: number; text: string }[]): string {
  if (!parts.length) return html;
  let all = 0;
  const longer = [0, ...parts.map(({ text }) => (all += text.length))];
  /** A place, and as much as is put in up to it. Halving the list finds that, because a long text has thousands of places and headings. */
  const now = (place: number) => { let from = 0, to = parts.length; while (from < to) { const half = (from + to) >> 1; if (parts[half]!.at <= place) from = half + 1; else to = half; } return place + longer[from]!; };
  const move = (n: Node): void => {
    for (const el of childEls(n.content ?? n)) {
      const loc = el.sourceCodeLocation;
      for (const x of [loc, loc?.startTag, loc?.endTag]) if (x) [x.startOffset, x.endOffset] = [now(x.startOffset), now(x.endOffset)];
      move(el);
    }
  };
  move(frag);
  return parts.map(({ at, text }, i) => html.slice(parts[i - 1]?.at ?? 0, at) + text).join('') + html.slice(parts.at(-1)!.at);
}

/** The first words below a heading, also behind a picture; '' when that is no paragraph. */
function begins(beside: Node[], at: number): string {
  const next = beside.slice(at + 1, at + 9).find((x) => /^h[1-6]$/.test(x.nodeName) || (x.nodeName !== '#comment' && wordsOf(x)));
  return next?.nodeName === 'p' ? beginning(wordsOf(next), 60) : '';
}

/** The rich texts of the entry whose page this is, by field. A heading without an id gets one of its words; equal ones a number behind it. */
export function markedTexts(ctx: RenderCtx, e: Entry): Map<string, Marked> {
  if (ctx.texts) return ctx.texts;
  const d = ctx.data, taken = idsBeside(d, e);
  const texts = (d.types.get(e.type)?.fields ?? []).filter((f) => f.type === 'richtext').map((f) => {
    const html = String(e.fields[f.name] ?? ''), frag = parse(html), found: { el: Node; at: number }[] = [];
    const visit = (n: Node) => (n.childNodes ?? []).forEach((el: Node, at: number) => {
      const id = getAttr(el, 'id');
      if (id) taken.add(id);
      if (/^h[1-6]$/.test(el.nodeName) && el.sourceCodeLocation?.startTag) found.push({ el, at });
      visit(el);
    });
    visit(frag);
    return { name: f.name, html, frag, found };
  });
  // Ids of the author first, wherever they stand.
  ctx.texts = new Map(texts.map(({ name, html, frag, found }) => {
    const ids: { at: number; text: string }[] = [];
    const headings = found.flatMap(({ el, at }): Heading[] => {
      const text = wordsOf(el), own = getAttr(el, 'id');
      if (!own && !text) return [];
      const id = own || freeName(anchor(text), (x) => taken.has(x));
      if (!own) {
        ids.push({ at: el.sourceCodeLocation.startTag.startOffset + 1 + el.tagName.length, text: ` id="${id}"` });
        taken.add(id);
      }
      const more = stepOf(text)?.label === text && begins(el.parentNode.childNodes, at);
      return text ? [{ id, text, level: Number(el.tagName[1]), ...(more ? { begins: more } : {}) }] : [];
    });
    return [name, { html: putInto(html, frag, ids), frag, headings }];
  }));
  return ctx.texts;
}

/** The picture that a text begins with: its first one, where that stands above its first heading. */
export function firstPicture(text: Node): string | undefined {
  const first = (n: Node): Node | undefined => {
    for (const el of childEls(n)) { const found = /^(?:img|h[1-6])$/.test(el.tagName) ? el : first(el); if (found) return found; }
    return undefined;
  };
  const el = first(text);
  return el?.tagName === 'img' ? getAttr(el, 'src') : undefined;
}

/**
 * The contents of a text from its h2 and h3; where a single h2 stands above all the rest, like a second title, from its h4 too. '' when it has fewer
 * than `min` of them. Closed at first, so that the text begins early. Beside the text (.kz-read) it stands open under a plain label: opening it there
 * needs no script, but a browser with ::details-content. `float`: a button that leads to it from anywhere on the page; the script opens a sheet with
 * the same contents instead.
 */
export function tocHtml(ctx: RenderCtx, headings: Heading[], o: { min: number; float: boolean }): string {
  const all = headings.filter((h) => h.level > 1), single = all[0]?.level === 2 && !all.slice(1).some((h) => h.level === 2), parts = all.filter((h) => h.level <= (single ? 4 : 3));
  if (!parts.length || parts.length < o.min) return '';
  (ctx.js ??= new Set()).add(TOC_JS_PATH);
  interface Item { h: Heading; below: Item[] }
  const items: Item[] = [], above: Item[] = [];
  for (const h of parts) {
    while (above.length && above.at(-1)!.h.level >= h.level) above.pop();
    const item: Item = { h, below: [] };
    (above.at(-1)?.below ?? items).push(item);
    above.push(item);
  }
  const link = (h: Heading) => `<a href="#${escAttr(h.id)}">${escHtml(h.begins ? `${h.text.replace(/[\s\p{P}]+$/u, '')}: ${h.begins}` : h.text)}</a>`;
  const list = (some: Item[]): string => `<ol>${some.map(({ h, below }) => `<li>${link(h)}${below.length ? list(below) : ''}</li>`).join('')}</ol>`;
  const label = escHtml(t(ctx.locale, 'contents')), overlays = (ctx.overlays ??= new Map()), float = o.float && !overlays.has('toc');
  if (float) overlays.set('toc', `<a class="kz-toc-go" href="#${TOC_ID}">${icon('list')}${label}</a><dialog class="kz-toc kz-toc-sheet" aria-label="${escAttr(t(ctx.locale, 'contents'))}">${closeForm(ctx, `<p aria-hidden="true">${label}</p>`)}</dialog>`);
  return `<nav class="kz-toc"${float ? ` id="${TOC_ID}"` : ''} aria-label="${escAttr(t(ctx.locale, 'contents'))}"><p aria-hidden="true">${label}</p><details><summary>${label}</summary>${list(items)}</details></nav>`;
}

/** Words that somebody reads in a minute, and characters of Chinese and Japanese, which have no space between words. */
const WORDS = 230, CHARACTERS = 500;
const CHARACTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/gu;
const minutes = new WeakMap<Entry, number>();
/** The same by the texts themselves: the draft is read anew for each preview and each check, and most of its articles stay as they are. */
const byText = new Map<string, number>(), KEPT = 5000;
/** "5 min read" for the rich texts of an entry, one for the shortest; '' when they have no words. */
export function minutesText(ctx: RenderCtx, e: Entry): string {
  let n = minutes.get(e);
  if (n === undefined) {
    const texts = (ctx.data.types.get(e.type)?.fields ?? []).filter((f) => f.type === 'richtext').map((f) => String(e.fields[f.name] ?? '')), key = sha256Hex(JSON.stringify(texts));
    n = byText.get(key);
    if (n === undefined) {
      const text = texts.map((x) => wordsOf(parse(x))).join(' ');
      n = (text.match(CHARACTER)?.length ?? 0) / CHARACTERS + (text.replace(CHARACTER, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’-]*/gu)?.length ?? 0) / WORDS;
      if (byText.size >= KEPT) byText.delete(byText.keys().next().value!);
      byText.set(key, n);
    }
    minutes.set(e, n);
  }
  return n ? t(ctx.locale, 'minutes', { n: Math.max(1, Math.round(n)) }) : '';
}

/** "Updated May 4, 2026", the day on which its words changed last; '' when that is not more than a day after the date of the entry. */
export function updatedText(ctx: RenderCtx, e: Entry): string {
  const [from, to] = [e.date ?? '', textMoment(e)].map((x) => entryDay(x, ctx.data.settings.timezone));
  return Date.parse(to!) - Date.parse(from!) > 86_400_000 ? t(ctx.locale, 'updated', { date: formatDate(to!, ctx.locale) }) : '';
}
