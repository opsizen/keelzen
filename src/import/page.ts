// A public page of an old website: what it says in its head, and where the text of an article stands in it. For what an API does not tell.
import { serialize } from 'parse5';
import { childEls, getAttr } from '../core/html/ops.js';
import { decodeHtml } from './entities.js';
import { treeOf } from './html.js';
import { pathOn } from './visits.js';

type Node = any;
/** A page that is too broken to be read says nothing. */
const read = (html: string): Node => { try { return treeOf(html, true); } catch { return { childNodes: [] }; } };
const words = (s: string): string => s.replace(/[\s\u00a0\u200b]+/g, ' ').trim();
/** A text without all that two copies of it may write in different ways. */
export const letters = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const textOf = (n: Node): string => (n.nodeName === '#text' ? n.value : /^(?:script|style|noscript|template)$/.test(n.tagName) || !n.childNodes ? '' : n.childNodes.map(textOf).join(' '));

/** What a page tells search engines about itself. */
export interface Head {
  title?: string;
  description?: string;
  noindex?: boolean;
  canonical?: string;
}
export interface PageHead extends Head {
  lang?: string;
  /** Address of the REST API of WordPress. */
  api?: string;
  feed?: string;
  /** The code with which the owner has shown Google that the website is theirs. */
  google?: string;
  siteName?: string;
  author?: string;
  /** There is a second page of this list. */
  next?: string;
  /** Written by a program that takes care of such things. Without one a page has no more than its title. */
  cared: boolean;
}

export const saysNoindex = (robots: unknown): boolean => /noindex|\bnone\b/i.test(Array.isArray(robots) ? robots.join() : typeof robots === 'object' && robots ? Object.values(robots).join() : String(robots ?? ''));

export function headOf(html: string): PageHead {
  const end = html.search(/<\/head\s*>|<body[\s>]/i);
  const root = childEls(read(end < 0 ? html.slice(0, 200_000) : html.slice(0, end))).find((e: Node) => e.tagName === 'html') ?? { childNodes: [] };
  const els: Node[] = childEls(root).flatMap((x: Node) => childEls(x));
  const meta = (...names: string[]): string | undefined => names.map((name) => els.find((e) => e.tagName === 'meta' && [getAttr(e, 'name'), getAttr(e, 'property')].includes(name))).map((e) => e && words(getAttr(e, 'content') ?? '')).find((x) => x);
  const link = (rel: string, type?: string): string | undefined => { const e = els.find((x) => x.tagName === 'link' && (getAttr(x, 'rel') ?? '').split(/\s+/).includes(rel) && (!type || getAttr(x, 'type') === type)); return e && getAttr(e, 'href'); };
  const title = els.find((e) => e.tagName === 'title');
  const out: PageHead = {
    lang: getAttr(root, 'lang'), title: title && words(textOf(title)), description: meta('description'), noindex: saysNoindex(meta('robots')), canonical: link('canonical'),
    api: link('https://api.w.org/'), feed: link('alternate', 'application/rss+xml'), google: meta('google-site-verification'), siteName: meta('og:site_name'), author: meta('author', 'article:author'), next: link('next'),
    cared: !!meta('og:title', 'description', 'twitter:card'),
  };
  for (const k of Object.keys(out) as (keyof PageHead)[]) if (out[k] === undefined || out[k] === '') delete out[k];
  return out;
}

/**
 * Whether this is the page of an article or a category. A website that is closed for building shows everybody the same page at each address, as if all were well. WordPress
 * writes the number of the thing or its address on its page, and a theme its title.
 */
export function isPageOf(html: string, { id, title, path }: { id?: number; title: string; path: string }, home: string): boolean {
  if (html.includes(title) || (id && new RegExp(`(?:\\b(?:postid|post|category|term)-|[?&;](?:p|cat)=)${id}\\b`).test(html)) || letters(decodeHtml(html.replace(/<[^<>]*>/g, ' '))).includes(letters(title))) return true;
  const { canonical } = headOf(html);
  return !!canonical && pathOn(home, canonical) === path;
}
/** The links of a page in their order. `path`: undefined for another website. */
export function linksOn(html: string, home: string): { path?: string; text: string; rel: string }[] {
  const out: { path?: string; text: string; rel: string }[] = [];
  const look = (n: Node) => { for (const c of childEls(n)) { const href = c.tagName === 'a' && getAttr(c, 'href'); if (href) out.push({ path: pathOn(home, href), text: words(textOf(c)), rel: getAttr(c, 'rel') ?? '' }); look(c); } };
  look(read(html));
  return out;
}
/**
 * What a page says about somebody in the data that programs for search engines write into it (JSON-LD): the words of the person with this address or name. "": Yoast has
 * the person and no words, and it takes all that WordPress has.
 */
function wordsOn(html: string, home: string, { name = '', path }: { name?: string; path?: string }): string | undefined {
  const people: any[] = [], look = (x: any): void => { if (!x || typeof x !== 'object') return; if ([x['@type']].flat().includes('Person')) people.push(x); Object.values(x).forEach(look); };
  // What is broken, or too deep to be read, says nothing.
  for (const part of html.split(/<\/script/i)) try { look(JSON.parse(/<script\b[^<>]{0,300}\bapplication\/ld\+json\b[^<>]{0,300}>([^]*)/i.exec(part)?.[1] ?? '0')); } catch { /* the next one */ }
  const own = people.filter((x) => (path && typeof x.url === 'string' && pathOn(home, x.url) === path) || (letters(name) && letters(decodeHtml(String(x.name ?? ''))) === letters(name)));
  return own.map((x) => (typeof x.description === 'string' ? decodeHtml(x.description) : '')).find((x) => x) ?? (own.length && html.includes('yoast-schema-graph') ? '' : undefined);
}
/** Who wrote the article of this page: the link to their own page, the name that it shows or its head says, and the words about them where it has these as data. */
export function authorOn(html: string, home: string): { name?: string; path?: string; about?: string } {
  const links = linksOn(html, home).filter((l) => l.path && (/\bauthor\b/.test(l.rel) || /\/author\/[^/]+$/.test(l.path))), { author } = headOf(html);
  const name = links.find((l) => l.text)?.text ?? (author && !/^https?:/.test(author) ? author : undefined);
  const who = { ...(name ? { name } : {}), ...(links[0] ? { path: links[0].path } : {}) }, about = wordsOn(html, home, who);
  return { ...who, ...(about === undefined ? {} : { about }) };
}

/** The parts of a text in page builders and in the blocks of WordPress. */
const BUILDER = /\b(?:vc_|wpb_|elementor|et_pb_|fl-|fusion-|wp-block-|brxe-|tatsu-|kc_|av_)/;
/** The place where a theme, also one that is made with a page builder, puts the text of an article. */
const PLACE = /(?:^|[\s_-])(?:entry|post|article)[_-]content\b|\bfusion-content-tb\b/;

/**
 * The element of a page that holds a text, as HTML: what a page builder has made of it. `text`: the words of the text as far as they are known.
 * undefined: they do not stand in this page.
 */
export function articleIn(html: string, text: string): string | undefined {
  const all = words(text).split(' '), size = Math.min(6, all.length);
  // Some pieces from the beginning to the end. A shortcode may stand between two words, so not every piece is found.
  const count = Math.min(24, Math.floor(all.length / size));
  if (all.length < 4) return undefined;
  const pieces = Array.from({ length: count }, (_, i) => all.slice(Math.floor((i * (all.length - size)) / Math.max(1, count - 1)), Math.floor((i * (all.length - size)) / Math.max(1, count - 1)) + size).join(' '));
  let at: Node = childEls(childEls(read(html)).find((e: Node) => e.tagName === 'html') ?? {}).find((e: Node) => e.tagName === 'body');
  // All words of the page as one text, and where each element stands in it.
  const spans = new Map<Node, [from: number, to: number]>(), parts: string[] = [];
  let length = 0;
  const note = (n: Node): void => {
    const from = length;
    for (const c of n.childNodes ?? []) {
      const said = c.nodeName === '#text' ? words(c.value) : '';
      if (said) { parts.push(said); length += said.length + 1; } else if (c.tagName && !/^(?:script|style|noscript|template)$/.test(c.tagName)) note(c);
    }
    spans.set(n, [from, length]);
  };
  if (at) note(at);
  const whole = parts.join(' '), places = new Map<string, number[]>();
  for (const p of pieces) if (!places.has(p)) { const list: number[] = []; for (let i = whole.indexOf(p); i >= 0; i = whole.indexOf(p, i + 1)) list.push(i); places.set(p, list); }
  const has = (n: Node): number => {
    const [from, to] = spans.get(n) ?? [0, 0];
    // The first place that is not before the element.
    const next = (list: number[]) => { let a = 0, b = list.length; while (a < b) { const half = (a + b) >> 1; if (list[half]! < from) a = half + 1; else b = half; } return list[a]; };
    return pieces.filter((p) => { const place = next(places.get(p)!); return place !== undefined && place + p.length <= to; }).length;
  };
  const found = at ? has(at) : 0;
  if (found < Math.max(1, count * 0.5)) return undefined;
  for (let down: Node = at; down; down = childEls(at).find((c: Node) => has(c) === found)) at = down;
  // A row of a page builder can hold all the words that are known, and the rows beside it a gallery, a film or a button. What stands beside the place of the
  // text belongs to the page.
  const is = (n: Node, what: RegExp) => what.test(getAttr(n, 'class') ?? '');
  while (!is(at, PLACE) && at.parentNode?.tagName && at.parentNode.tagName !== 'body' && (is(at.parentNode, BUILDER) || childEls(at.parentNode).every((x: Node) => is(x, BUILDER)))) at = at.parentNode;
  return serialize(at);
}
