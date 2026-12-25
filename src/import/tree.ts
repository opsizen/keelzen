// Looking around in the old HTML of an article, as html.ts reads it. What stands in an element is noted once for all (note), because the rules of clean.ts ask
// about every element, and the text in a hundred boxes would be read again for each of them. Pure: it loads nothing.
import { childEls, getAttr } from '../core/html/ops.js';
import { words } from './blocks.js';

export type Node = any;

export const BLOCKS = new Set(['address', 'article', 'aside', 'caption', 'center', 'dd', 'details', 'dialog', 'div', 'dl', 'fieldset', 'figcaption', 'footer', 'header', 'hgroup', 'label', 'legend', 'main', 'p', 'section', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr']);
export const HEADING = /^h[1-6]$/;
export const PICTURE_FILE = /\.(?:jpe?g|png|gif|webp|avif|svg|bmp)(?:[?#]|$)/i;
/** Stands there a second time, only for a screen reader or a mouse, or to turn the pages of a slider, or is a letter that a font of pictures draws as an icon. */
export const TWICE = /vc_tta-tabs-(?:list|container)|elementor-tabs-wrapper|slick-(?:cloned|dots|arrow)|block-file__button|screen-reader-text|\bsr-only\b|visually-hidden|elementor-screen-only|copy-?(?:button|btn|to-clipboard)|crayon-(?:toolbar|nums)|swiper-(?:pagination|button|notification)|\bowl-(?:nav|dots)|flex-(?:control|direction)-nav|\bmpc-(?:navigation|pagination|carousel__count)|\b(?:et-pb-icon|material-(?:icons|symbols)(?:-(?:outlined|round(?:ed)?|sharp|two-tone))?)(?![\w-])/i;
/** Pictures that somebody turned over like pages. */
export const SLIDER = /rev_?slider|rs-module|metaslider|n2-ss|ml-slider|slick-slider|soliloquy|swiper|owl-carousel|flexslider|nivo-?slider|carousel|slideshow|et_pb_slider|layerslider|\bls-wp|smartslider|ux_slider/i;
export const PANEL = /accordion|toggle|\btabs?(?![a-z])|panel|spoiler|collapse|faq/i;
export const OPENS = new RegExp(`${PANEL.source}|expand|read-?more`, 'i');
const CAPTION = /caption-text|gallery-caption|image-caption|figure-caption|\bcaption$/i;
/** A link that shows a picture in full size above the page. */
const OPENER = /popup|lightbox|fancybox|zoom|swipe|gallery/i;
const UNSEEN = /^(?:script|style|template)$/;

export const isText = (n: Node): boolean => n.nodeName === '#text';
/** Class and id, as far as somebody can have meant them. */
export const nameOf = (el: Node): string => `${(getAttr(el, 'class') ?? '').slice(0, 1000)} ${(getAttr(el, 'id') ?? '').slice(0, 1000)}`.trim();
export const isCaption = (el: Node): boolean => el.tagName === 'figcaption' || CAPTION.test(nameOf(el));
/** The address of a picture or frame, also when a script would load it later. */
export function address(el: Node): string | undefined {
  const own = ['data-orig-file', 'data-full-url', 'data-src', 'data-lazy-src', 'data-original', 'data-lazyload', 'data-ll-src', 'data-litespeed-src', 'src'].map((a) => getAttr(el, a)?.trim()).filter((v): v is string => !!v);
  // What stands there until the script runs is a tiny picture written into the page.
  return own.find((v) => !/^(?:data:|about:)/.test(v)) ?? own.find((v) => /^data:image\/[a-z+]+;base64,/.test(v) && v.length > 1000)
    ?? /^\s*(\S+)/.exec(getAttr(el, 'data-srcset') ?? getAttr(el, 'srcset') ?? '')?.[1];
}

export const above = (el: Node, most = Infinity): Node[] => { const out: Node[] = []; for (let n = el.parentNode; n?.tagName && out.length < most; n = n.parentNode) out.push(n); return out; };
export const find = (n: Node, ok: (el: Node) => boolean): Node | undefined => { for (const c of childEls(n)) { const x = ok(c) ? c : find(c, ok); if (x) return x; } return undefined; };
export const all = (n: Node, ok: (el: Node) => boolean, out: Node[] = []): Node[] => { for (const c of childEls(n)) if (ok(c)) out.push(c); else all(c, ok, out); return out; };
export const every = (n: Node, out: Node[] = []): Node[] => { for (const c of childEls(n)) { out.push(c); every(c, out); } return out; };

/**
 * What stands in an element, all the way down. `words`: what people see of it. `away`: links that lead to no place of the same text. `linked`: how long the words of its links are.
 * `sized`: elements with a size of their own for their letters. `pics`: the addresses of two different pictures. `says`: words stand in it beside the captions.
 * `large`: the first link that shows a picture in full size. `opens`, `slides`: what the names say of the element and of those around it.
 */
export interface Held { words: string; elements: number; headings: number; pictures: number; figures: number; captions: number; fields: number; links: number; away: number; linked: number; sized: number; pics: string[]; says: boolean; large?: Node; opens: boolean; slides: boolean }
export const wordsOf = (el: Node): string => (el.held as Held).words;
/** Notes at every element what stands in it (`held`), and at every node its place among those beside it (`at`). A rule that changes the tree has it noted again. */
export function note(root: Node, base: string): void {
  let path: string | undefined;
  try { path = new URL(base).pathname; } catch { /* then no link leads to a place in it */ }
  const isHere = (href: string): boolean => { try { const u = new URL(href, base); return u.hash.length > 1 && u.pathname === path; } catch { return false; } };
  // From the inside out.
  const done: Node[] = [];
  /** One text, in which each element is a part. An element that people do not see is a text of its own, and has no words for anybody. */
  const textIn = (top: Node, isSeen: boolean): void => {
    const parts: string[] = [], places: [el: Node, from: number, to: number][] = [];
    let length = 0, gap = true;
    const say = (value: string): void => {
      const text = value.replace(/[\s\u200b\u2060\ufeff]+/g, ' ').slice(gap && /^[\s\u200b\u2060\ufeff]/.test(value) ? 1 : 0);
      if (!text) return;
      parts.push(text);
      length += text.length;
      gap = text.endsWith(' ');
    };
    const read = (el: Node): void => {
      const from = length, apart = BLOCKS.has(el.tagName) || el.tagName === 'li', name = nameOf(el), around: Held | undefined = el.parentNode?.held;
      const held: Held = el.held = { words: '', elements: 0, headings: 0, pictures: 0, figures: 0, captions: 0, fields: 0, links: 0, away: 0, linked: 0, sized: 0, pics: [], says: false, opens: !!around?.opens || OPENS.test(name), slides: !!around?.slides || SLIDER.test(name) };
      if (!UNSEEN.test(el.tagName)) for (const [i, c] of (el.childNodes ?? []).entries()) {
        c.at = i;
        if (apart && i) say(' ');
        if (isText(c)) { say(c.value); held.says ||= /[^\s\u200b\u2060\ufeff]/.test(c.value); } else if (c.tagName && TWICE.test(nameOf(c))) textIn(c, false); else if (c.tagName) read(c);
      }
      places.push([el, from, length]);
      done.push(el);
    };
    read(top);
    const text = parts.join('');
    for (const [el, from, to] of places) if (el !== top || isSeen) el.held.words = text.slice(from, to).trim();
  };
  textIn(root, true);
  for (const el of done) {
    const { held, tagName: tag } = el as { held: Held; tagName?: string }, up: Held | undefined = el === root ? undefined : el.parentNode?.held, link = tag === 'a';
    if (tag === 'img') held.pics = [address(el) ?? ''];
    if (link && !held.words && OPENER.test(nameOf(el)) && PICTURE_FILE.test(getAttr(el, 'href') ?? '')) held.large = el;
    if (!up) continue;
    up.elements += held.elements + 1;
    up.headings += held.headings + Number(HEADING.test(tag!));
    up.pictures += held.pictures + Number(tag === 'img');
    up.figures += held.figures + Number(tag === 'figure');
    up.captions += held.captions + Number(isCaption(el));
    up.fields += held.fields + Number(tag === 'textarea');
    up.links += held.links + Number(link);
    up.away += held.away + Number(link && !isHere(getAttr(el, 'href') ?? ''));
    up.linked += held.linked + (link ? held.words.length + 1 : 0);
    up.sized += held.sized + Number(/font-size/i.test(getAttr(el, 'style') ?? ''));
    up.says ||= held.says && !isCaption(el) && !TWICE.test(nameOf(el));
    up.large ??= held.large;
    for (const x of held.pics) if (up.pics.length < 2 && !up.pics.includes(x)) up.pics.push(x);
  }
}
/** What people see of an element now, whatever is noted: for the few rules that change the tree. */
export const readNow = (n: Node): string => words(seen(n));
const seen = (n: Node): string => (isText(n) ? n.value : !n.childNodes || UNSEEN.test(n.tagName) || (n.tagName && TWICE.test(nameOf(n))) ? '' : n.childNodes.map(seen).join(BLOCKS.has(n.tagName) || n.tagName === 'li' ? ' ' : ''));

const next = (n: Node, step: number): Node | undefined => { const beside: Node[] = n.parentNode.childNodes; let i = n.at + step; while (beside[i] && !beside[i].tagName) i += step; return beside[i]; };
/** The element right before this one, and the one right behind it. */
export const before = (n: Node): Node | undefined => next(n, -1), after = (n: Node): Node | undefined => next(n, 1);
/** The first text behind an element, wherever it stands. */
export function textBehind(n: Node): Node | undefined {
  const first = (x: Node): Node | undefined => { if (isText(x)) return words(x.value) ? x : undefined; for (const c of x.childNodes ?? []) { const t = first(c); if (t) return t; } return undefined; };
  for (let x = n; x.parentNode; x = x.parentNode) { const beside: Node[] = x.parentNode.childNodes; for (let i = x.at + 1; i < beside.length; i++) { const t = first(beside[i]); if (t) return t; } }
  return undefined;
}
/** An element with nothing in it but these words. */
export const fill = (n: Node, value: string): void => { n.childNodes = value ? [{ nodeName: '#text', value, parentNode: n, at: 0 }] : []; if (n.held) n.held.words = words(value); };
