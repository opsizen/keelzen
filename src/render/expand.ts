// Render-time tags inside section HTML: <kz-icon>, <kz-component>, <kz-slot>, <kz-field>, <kz-form>, <kz-money>,
// and <img src="/media/…"> → <picture> with AVIF/WebP variants. Everything else passes through byte for byte.
import { childEls, getAttr, parse } from '../core/html/ops.js';
import { escAttr, escHtml, slugify, tryDecode } from '../core/util.js';
import { dangerousUrl } from '../core/html/safe.js';
import { MAX_TABS } from '../core/css.js';
import { icon } from '../core/icons.js';
import { daysOfWeek, formatDate, formatMoney, formatTime, isRightToLeft, listSign, onPage as t, pick, rangeSign } from '../i18n/index.js';
import { isShareable, mediaItem, mediaSrc, mediaUrl, MIN_SHARE_WIDTH, variantUrl, variantWidths, VARIANT_FORMATS } from '../core/media.js';
import { currencyOf, type Entry, type ItemType, type MediaItem } from '../core/schema.js';
import { DAY_CODES, daysTogether, weekHours } from '../core/hours.js';
import { postalAddress } from '../core/address.js';
import { PHONE } from '../core/video.js';
import { formHtml } from './form.js';
import { carryMotion } from './motion.js';
import { productHtml } from './product.js';
import { searchHtml } from './search.js';
import { videoHtml, type VideoRecord } from './video.js';
import { opensLarge, pictureLink, sizeToOpen } from './zoom.js';
import type { ComponentRec, SiteData } from '../core/site.js';
import type { Offer, ShopView } from '../core/shop.js';
import type { IssueData } from './validate.js';
import { pagedPath, type Route, type Shared, type UrlTable } from '../core/urls.js';
import { entryDay } from '../core/dates.js';
import { refTargets, resolveRef } from '../core/refs.js';
import { startOf } from './blog.js';
import { beside, countOf, ordered, relatedTo } from './entries.js';
import { anchor, firstPicture, markedTexts, minutesText, tocHtml, updatedText, type Marked } from './reading.js';

type Node = any;
export interface Crumb { name: string; path: string }
/** `section`: the one of the page that it came from. `data`: names in the message, for validate. */
export interface Warning { code: string; message: string; section?: string; data?: IssueData }
interface Tag { name: string; classes: string[] }
type Attr = { name: string; value: string };

export interface RenderCtx {
  data: SiteData;
  table: UrlTable;
  route: Route | null;
  locale: string;
  /** Images port can make variants → emit <picture>, but for the pictures whose hash is in `unsized`. */
  canTransform: boolean;
  unsized?: ReadonlySet<string>;
  crumbs: Crumb[];
  imgSeen: number;
  /** Set while rendering: the first section of the page is done, so what follows is not in the first view. */
  below?: boolean;
  /** Set while rendering: the players with a title, for the structured data. */
  videos?: VideoRecord[];
  /** Set while rendering: the tag that is being expanded and those around it, from the inside out, also across components and cards. */
  around?: Tag[];
  /** Set while rendering: what somebody typed without a slash at its beginning, by the address that it has on the page (UrlTable.fromRoot). */
  typed?: Map<string, string>;
  /** Set while rendering: the first picture that is big enough to be the share picture (share.ts). */
  picture?: { src: string; alt?: string };
  formSeen: number;
  /** Set while rendering: how many search fields the page has (unique ids). */
  searchSeen?: number;
  /** <kz-tabs> rendered on this page (unique ids). */
  tabSeen: number;
  /** Page-specific CSS rules made by render tags (appended to the inline CSS; built from slugs only). */
  css?: Set<string>;
  faqs: { q: string; a: string }[];
  warnings: Warning[];
  /** Entry of the current entry page (for <kz-field>). */
  entry?: Entry;
  /** Entry being rendered as a card in a list. */
  cardEntry?: Entry;
  /** Set while rendering: the rich texts of the entry whose page this is, by field, with ids at their headings. */
  texts?: Map<string, Marked>;
  /** Set while rendering: scripts of the platform that only pages like this one need, by address. */
  js?: Set<string>;
  /** Set while rendering: what waits at the end of the page to be opened, by name: the contents as a sheet, the window for large pictures. */
  overlays?: Map<string, string>;
  /** Set while rendering: inside a text whose pictures open large (zoom.ts). */
  zoom?: boolean;
  /** Set while rendering: the words that the entries on the page show as chips already, each with the entry that it leads to. */
  chips?: Map<string, string>;
  /** Set while rendering: the entries that the page shows as previous and next already. */
  turns?: Set<Entry>;
  /** Inside <kz-link>: refs are plain text there, a link cannot hold a link. */
  inLink?: boolean;
  /**
   * Set while rendering: inside a component or a card, which all languages share, and to which pages it links in several of them, known from its first fragment on. What an
   * entry says itself is in its own language.
   */
  shared?: Shared;
  /** Which page of the lists with per-page is shown (1 = the page itself). */
  page: number;
  /** Set while rendering: how many pages the longest list with per-page has; undefined without such a list. */
  pages?: number;
  /** Page path for form submissions (returns here). */
  pagePath: string;
  /** The words of a page for the search: without how long it takes to read, and without the entries that have a page of their own and are found there. */
  forSearch?: boolean;
  now: Date;
  /** What the products cost now, for <kz-slot name="product">. */
  shop?: ShopView;
  /** Set while rendering, when the page has such a slot: the products that can be bought on it, for the structured data. */
  products?: Map<string, Offer>;
  /** Form submission state from the query string (?sent=<form>, links from before the #kz-sent-<form> redirect). */
  sent?: string;
  /** Form names already rendered on this page (the first one gets the #kz-form-<name> anchor). */
  formIds?: Set<string>;
}

export const textOf = (n: Node): string => (n.nodeName === '#text' ? n.value : (n.childNodes ?? n.content?.childNodes ?? []).map(textOf).join(''));
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const hasClass = (el: Node, c: string) => (getAttr(el, 'class') ?? '').split(/\s+/).includes(c);
const attrsStr = (attrs: [string, string][]) => attrs.map(([n, v]) => ` ${n}="${escAttr(v)}"`).join('');
export const telHref = (phone: string) => 'tel:' + phone.replace(/[^\d+]/g, '');
/** The phone number of the business as visitors read it, on a page from right to left too: between its words the groups of a number would change places. */
export function phoneHtml({ data, locale }: RenderCtx): string {
  const { phone = '', phoneDisplay = phone } = data.settings.business, text = escHtml(phoneDisplay);
  return text && isRightToLeft(locale) ? `<bdi dir="ltr">${text}</bdi>` : text;
}

/** What closes a dialog without a script of its own: a button, behind `more` in one row. */
export const closeForm = (ctx: RenderCtx, more = '') => `<form method="dialog">${more}<button aria-label="${escAttr(t(ctx.locale, 'close'))}">${icon('x')}</button></form>`;

/** Alt text of a media item in `locale`: its own text for that locale, else the default-locale `alt`. */
export const mediaAlt = (m: MediaItem, locale: string): string | undefined => m.alts?.[locale] || m.alt;

/** The width that a picture is taken to have when nothing says more: up to a window of so many pixels, then in any wider one. */
const GUESS: [number, string][] = [[640, '100vw'], [1200, '50vw']];
const GUESS_WIDE = '600px';
const guessedSizes = (crop: number) => {
  const width = (w: string) => (crop === 1 ? w : `calc(${w} / ${crop})`);
  return [...GUESS.map(([px, w]) => `(max-width: ${px}px) ${width(w)}`), width(GUESS_WIDE)].join(', ');
};
/**
 * With sizes="auto" a browser lays a picture out before it knows the file, so one with width:auto in the site's CSS has no width of its
 * own. This gives it the one that the other sizes would. --kz-r: its height for each pixel of width.
 */
const AUTO_CSS = `:root{--kz-w:${GUESS_WIDE}}${GUESS.toReversed().map(([px, w]) => `@media (max-width:${px}px){:root{--kz-w:${w}}}`).join('')}img[sizes^=auto i]{contain-intrinsic-size:var(--kz-w) calc(var(--kz-w)*var(--kz-r))}`;
/** The same for the picture of phones, which has a shape of its own (--kz-rm). */
const AUTO_PHONE_CSS = `@media ${PHONE}{img[sizes^=auto i][style*="--kz-rm"]{contain-intrinsic-size:var(--kz-w) calc(var(--kz-w)*var(--kz-rm))}}`;

/** Classes that leave what is in them as wide as the container, or as the window where there is no container. */
const FULL_WIDTH = /^(?:kz-(?:section|hero|container|stack|media|prose|read)|alt|dark|primary|tight|flush-top|defer|cover|narrow|center|flat|ring|shadow|block|w-full|mx-auto|ratio-\w+|(?:c|bg|fs|fw|ff|r|sh|p|px|py|mt|mb|gap|text|items)-[\w-]+)$/;
const within = (ctx: RenderCtx, c: string) => !!ctx.around?.some((x) => x.classes.includes(c));
/** How wide a picture can be at its place, in pixels, as far as the platform's classes around it say; undefined among classes of the site's own. */
function roomFor(ctx: RenderCtx): number | undefined {
  const around = ctx.around ?? [];
  if (!around.every((x) => !/^(?:kz-slot|table|ul|ol)$/.test(x.name) && x.classes.every((c) => FULL_WIDTH.test(c)))) return undefined;
  // Beside its contents the head of an article (.kz-read) is wider than its text.
  const column = within(ctx, 'kz-prose') || (within(ctx, 'kz-read') && !around.some((x) => x.name === 'header'));
  return Math.min(within(ctx, 'kz-container') ? ctx.data.tokens.layout.container : Infinity, within(ctx, 'narrow') ? 832 : Infinity, column ? 736 : Infinity);
}
/**
 * Sizes of the first picture of a page. It loads before the layout is known, so "auto" is not for it: the platform's classes around it
 * say how wide it is. Among classes of the site's own it is a guess, and the author can write `sizes`.
 */
function firstSizes(ctx: RenderCtx, own: number): string {
  if (within(ctx, 'kz-cover-bg')) return '100vw';
  const room = roomFor(ctx);
  if (room === undefined) return guessedSizes(1);
  const px = within(ctx, 'kz-media') ? room : Math.min(room, own); // kz-media stretches a small picture
  return px === Infinity ? '100vw' : `(max-width: ${px}px) 100vw, ${px}px`;
}

/**
 * How many times wider than its box a picture is drawn: more than 1 when the box cuts its sides off (object-fit: cover). Browsers
 * measure the box for "auto", so srcset then has the width of the part that is seen.
 */
function cropOf(ctx: RenderCtx, ratio: number): number {
  for (const { classes } of ctx.around ?? []) for (const c of classes) {
    // A small gallery (tight) cuts off the end of a tall picture alone.
    const box = c === 'kz-gallery' && classes.includes('tight') ? undefined : c === 'kz-gallery' || c === 'kz-avatar' ? ['', '1', '1'] : /^ratio-(\d+)x(\d+)$/.exec(c);
    if (box) return Math.max(1, Math.round((ratio * Number(box[2]) * 100) / Number(box[1])) / 100);
  }
  return 1;
}

const ratioOf = (item: MediaItem) => item.width! / (item.height || item.width!);
const isAuto = (sizes: string) => /^auto\s*(?:,|$)/i.test(sizes);
const widthsFor = (ctx: RenderCtx, item: MediaItem | undefined) => (item && ctx.canTransform && !ctx.unsized?.has(item.sha) ? variantWidths(item) : []);

/** The sizes of a picture in AVIF and WebP. `said`: `sizes` as the author wrote it; without it the place says how wide the picture is drawn. */
function sourcesOf(ctx: RenderCtx, item: MediaItem, o: { first: boolean; said?: string; width: number; auto?: boolean; media?: string; attrs?: string }): { html: string; sizes: string } {
  const crop = o.said || o.first ? 1 : cropOf(ctx, ratioOf(item));
  let sizes = o.said || (o.first ? firstSizes(ctx, o.width) : `auto, ${guessedSizes(crop)}`);
  if (o.auto === false && isAuto(sizes)) sizes = sizes.replace(/^auto\s*,?\s*/i, '') || '100vw';
  const html = VARIANT_FORMATS.map((fmt) => `<source${o.media ? ` media="${o.media}"` : ''} type="image/${fmt}" srcset="${widthsFor(ctx, item).map((w) => `${variantUrl(item.sha, w, fmt)} ${Math.round(w / crop)}w`).join(', ')}" sizes="${escAttr(sizes)}"${o.attrs ?? ''}>`).join('');
  return { html, sizes };
}

/**
 * The picture of phones (mobile-src), to stand in front of the other one: its sizes, then the file itself. Each has its own width and
 * height, so its place has the right shape before it is there. `width`: the one the author wrote for the other picture; it counts here
 * too. `auto`: whether the <img> says sizes="auto", without which a <source> may not say it. `large`: it may open large (zoom.ts).
 */
function phoneSources(ctx: RenderCtx, src: string, o: { first: boolean; said?: string; width?: number; auto: boolean; large: boolean }): string {
  const item = mediaItem(ctx.data, src);
  if (!item && !/^https?:\/\//i.test(src)) {
    ctx.warnings.push({ code: 'image_missing', message: `No media file ${src}`, data: { file: src } });
    return '';
  }
  const width = o.width ?? item?.width ?? 0;
  const attrs = item?.width && item.height ? ` width="${width}" height="${Math.round(width / ratioOf(item))}"` : '';
  const sizes = item && widthsFor(ctx, item).length ? sourcesOf(ctx, item, { ...o, width, media: PHONE, attrs }).html : '';
  const size = o.large && sizeToOpen(ctx, item, o.width);
  return `${sizes}<source media="${PHONE}" srcset="${escAttr(mediaSrc(ctx.data, src))}"${attrs}${size ? ` data-large="${size}"` : ''}>`;
}

/**
 * <img> → <picture> AVIF/WebP + srcset + sizes + width/height; the first image loads with high priority, the rest lazily. mobile-src and
 * mobile-sizes: another picture for phones. `large`: it may open large (zoom.ts). One whose address was typed without the first slash gets that address from the
 * root and its alt text, and is as large as its author has made it: a width that somebody wrote alone counts there, and a style for it finds it.
 */
export function imgHtml(ctx: RenderCtx, attrsIn: Attr[], large = false): string {
  const a = new Map(attrsIn.map((x) => [x.name, x.value]));
  const said = a.get('src') ?? '', src = fromRoot(ctx, said), typed = src !== said;
  const path = /^\/media\/(?!_v\/)([^?#]+)(?:\?v=[0-9a-f]+)?$/.exec(src)?.[1];
  const file = path ? ctx.data.media.get(tryDecode(path) ?? '') : undefined, meta = typed ? undefined : file;
  // One that was typed so can also stand elsewhere, and nobody else would say that there is none.
  if (!file && (path || typed)) ctx.warnings.push({ code: 'image_missing', message: `No media file ${said}`, data: { file: src } });
  if (typed) a.set('src', src);
  if (file && (file.replaced || ctx.data.snapshotId === null)) a.set('src', mediaUrl(file, ctx.data.snapshotId === null));
  const prio = a.get('data-kz-priority');
  a.delete('data-kz-priority');
  const first = prio ? prio === 'high' : ctx.imgSeen === 0;
  ctx.imgSeen++;
  const metaAlt = file ? mediaAlt(file, ctx.locale) : undefined;
  if (!a.has('alt') && metaAlt) a.set('alt', metaAlt);
  if (meta && isShareable(meta.mime) && (meta.width ?? 0) >= MIN_SHARE_WIDTH) ctx.picture ??= { src, alt: a.get('alt') };
  const written = Number(a.get('width')) > 0 && Number(a.get('height')) > 0 ? Number(a.get('width')) : undefined;
  if (meta?.width && meta.height && (!a.has('width') || !a.has('height'))) {
    a.set('width', String(meta.width));
    a.set('height', String(meta.height));
  }
  if (first) {
    a.set('fetchpriority', 'high');
    a.delete('loading');
  } else {
    a.set('loading', 'lazy');
    a.delete('fetchpriority');
  }
  a.set('decoding', 'async');
  const [own, other, phoneOwn] = ['sizes', 'mobile-src', 'mobile-sizes'].map((name) => a.get(name)?.trim() || undefined), phone = other && fromRoot(ctx, other);
  for (const name of ['sizes', 'mobile-src', 'mobile-sizes', 'srcset']) a.delete(name);
  const main = meta && widthsFor(ctx, meta).length ? sourcesOf(ctx, meta, { first, said: own, width: Number(a.get('width')) || meta.width! }) : undefined;
  const auto = !first && !!main && isAuto(main.sizes);
  if (auto) {
    const flat = (item: MediaItem) => Math.round(10_000 / ratioOf(item)) / 10_000;
    const other = phone ? mediaItem(ctx.data, phone) : undefined;
    const shape = other?.width && other.height ? `;--kz-rm:${flat(other)}` : '';
    a.set('sizes', main.sizes); // a <source> may say auto only when its <img> does
    a.set('style', `--kz-r:${flat(meta!)}${shape}`);
    (ctx.css ??= new Set()).add(AUTO_CSS);
    if (shape) ctx.css.add(AUTO_PHONE_CSS);
  }
  const size = large && sizeToOpen(ctx, meta, written);
  if (size) a.set('data-large', size);
  // What the author says of the place holds for both pictures, unless mobile-sizes says more.
  const sources = (phone ? phoneSources(ctx, phone, { first, said: phoneOwn ?? own, width: written, auto, large }) : '') + (main?.html ?? '');
  const img = `<img${attrsStr([...a])}>`;
  return sources ? `<picture>${sources}${img}</picture>` : img;
}

export function breadcrumbHtml(ctx: RenderCtx): string {
  const crumbs = ctx.crumbs;
  if (crumbs.length < 2) return '';
  return `<nav aria-label="${escAttr(t(ctx.locale, 'breadcrumb'))}"><ol class="kz-breadcrumb">${crumbs
    .map((c, i) => (i === crumbs.length - 1 ? `<li aria-current="page">${escHtml(c.name)}</li>` : `<li><a href="${escAttr(ctx.table.href(c.path))}">${escHtml(c.name)}</a></li>`))
    .join('')}</ol></nav>`;
}

/** Opening hours table. Unknown days (business.hoursUnlisted "unknown") are left out; explicit closed rows say "Closed". `group`: one row for days that follow each other and have the same hours. */
export function hoursHtml(ctx: RenderCtx, group = false): string {
  const b = ctx.data.settings.business;
  if (!(b.hours ?? []).length) return '';
  const L = ctx.locale, week = weekHours(b), rows = (group ? daysTogether(week) : week.map((d) => [d])).filter(([d]) => d!.state !== 'unknown');
  if (!rows.length) return '';
  const to = rangeSign(L), sign = listSign(L);
  return `<table class="kz-hours"><tbody>${rows.map((days) => {
    const d = days[0]!, name = group ? daysOfWeek(DAY_CODES.indexOf(d.day), DAY_CODES.indexOf(days.at(-1)!.day), L) : t(L, 'days.' + d.day);
    const val = d.state === 'open' ? d.ranges.map((r) => escHtml(formatTime(r.opens, L) + to + formatTime(r.closes, L))) : [escHtml(t(L, 'closed'))];
    // Of several periods each is a box (.kz-hours td>span): it stays whole, and the next one can go below it. A <wbr> between them does nothing in
    // WebKit where the text around it must not wrap.
    const boxes = val.map((x, i) => `<span>${x}${i < val.length - 1 ? sign.trimEnd() : ''}</span>`).join(sign.slice(sign.trimEnd().length));
    return `<tr><th scope="row">${escHtml(name)}</th><td>${val.length > 1 ? boxes : val[0]}</td></tr>`;
  }).join('')}</tbody></table>`;
}

export const addressLine = (ctx: RenderCtx): string => postalAddress(ctx.data.settings.business.address, ctx.data.settings.defaultLocale);
/** Where the way to the business leads. The text of that link is Keelzen's own, so there is one in every language. */
const directionsHref = (ctx: RenderCtx, to: string): string => ctx.table.hrefIn(to, ctx.locale, { texts: ctx.data.settings.locales });

function contactHtml(ctx: RenderCtx): string {
  const b = ctx.data.settings.business;
  const L = ctx.locale;
  const li: string[] = [];
  const addr = addressLine(ctx);
  if (addr) li.push(`<li>${icon('map-pin')}<span>${escHtml(addr)}${b.directionsUrl ? ` · <a href="${escAttr(directionsHref(ctx, b.directionsUrl))}" rel="noopener">${escHtml(t(L, 'directions'))}</a>` : ''}</span></li>`);
  if (b.phone) li.push(`<li>${icon('phone')}<a href="${telHref(b.phone)}">${phoneHtml(ctx)}</a></li>`);
  if (b.email) li.push(`<li>${icon('mail')}<a href="mailto:${escAttr(b.email)}">${escHtml(b.email)}</a></li>`);
  return li.length ? `<ul class="kz-contact-list">${li.join('')}</ul>` : '';
}

export function languagesHtml(ctx: RenderCtx, cls = 'kz-chips'): string {
  if (!ctx.route || ctx.data.settings.locales.length < 2) return '';
  const alts = ctx.table.alternates(ctx.route);
  if (alts.length < 2) return '';
  return `<ul class="${escAttr(cls)}" aria-label="${escAttr(t(ctx.locale, 'language'))}">${alts.map((r) => `<li><a href="${escAttr(ctx.table.href(r.path))}" hreflang="${escAttr(r.locale)}" lang="${escAttr(r.locale)}"${r.locale === ctx.locale ? ' aria-current="true"' : ''}>${escHtml(r.locale.toUpperCase())}</a></li>`).join('')}</ul>`;
}

/** Values of a {field} of the current entry in where="…" (a ref with many targets has several). */
function currentValues(ctx: RenderCtx, name: string, cond: string): string[] {
  const e = ctx.cardEntry ?? ctx.entry;
  if (!e) {
    ctx.warnings.push({ code: 'field_outside_entry', message: `where="${cond}" is used outside an entry` });
    return [];
  }
  if (name === 'id') return [e.id];
  if (name === 'slug') return [e.slug];
  if (!ctx.data.types.get(e.type)?.fields.some((f) => f.name === name)) ctx.warnings.push({ code: 'field_unknown', message: `Type "${e.type}" has no field "${name}" (used in where="${cond}")` });
  const v = e.fields[name];
  return v === undefined ? [] : (Array.isArray(v) ? v : [v]).map(String);
}

/** "a, b, c" → its parts; one value stays as it is, an empty one too: it finds the entries without any. */
const several = (v: string): string[] => (v.includes(',') ? v.split(',').map((x) => x.trim()).filter(Boolean) : [v]);

/** Entries of a type for the current locale, filtered and sorted; sort="given": in the order of the values in `where`. */
export function listEntries(ctx: RenderCtx, type: string, o: { where?: string; sort?: string; limit?: number }): Entry[] {
  const { entries, types } = ctx.data, tdef = types.get(type), given = o.sort === 'given';
  const { all, having } = ordered(ctx.data, type, ctx.locale, (given ? undefined : o.sort) ?? tdef?.sort ?? 'order');
  const conds = (o.where ?? '').split(';').map((s) => s.trim()).filter(Boolean).flatMap((cond) => {
    const [, f, op, v] = /^([a-z][a-z0-9_]*)\s*(=|!=)\s*(.*)$/.exec(cond) ?? [];
    if (!f) {
      ctx.warnings.push({ code: 'list_where_invalid', message: `Cannot read where="${cond}" (use field=value; field!=value)` });
      return [];
    }
    const bound = /^\{([a-z][a-z0-9_]*)\}$/.exec(v!)?.[1], fd = tdef?.fields.find((x) => x.name === f);
    let wanted = bound ? currentValues(ctx, bound, cond) : [v!];
    if (f === 'id' || f === 'slug' || fd?.type === 'ref' || fd?.type === 'select') wanted = wanted.flatMap(several);
    if (fd?.type === 'ref') wanted = wanted.map((x) => resolveRef(entries, fd.to!, x, ctx.locale) ?? x);
    // An id, and a ref field of the current entry, name the entry in the language of the page.
    if (f === 'id') wanted = wanted.map((x) => (having(f, [x]).length ? x : refTargets(entries, type, resolveRef(entries, type, x, ctx.locale), ctx.locale)[0]?.id ?? x));
    return [{ equal: op === '=', hits: given ? [...new Set(wanted.flatMap((x) => having(f, [x])))] : having(f, wanted) }];
  });
  const from = conds.find((c) => c.equal);
  if (given && !from) ctx.warnings.push({ code: 'list_where_invalid', message: `<kz-slot name="list" of="${type}" sort="given"> has no values in where (use where="slug=first,second,third")` });
  let list = from?.hits ?? all;
  for (const c of conds) if (c !== from) {
    const hit = new Set(c.hits);
    list = list.filter((e) => hit.has(e) === c.equal);
  }
  return o.limit ? list.slice(0, o.limit) : list;
}

const dateText = (ctx: RenderCtx, e: Entry) => (e.date ? formatDate(entryDay(e.date, ctx.data.settings.timezone), ctx.locale) : '');

/** Plain text of an entry field (no HTML): money and numbers formatted, select → option name, richtext → its text. */
export function fieldText(ctx: RenderCtx, e: Entry, name: string): string {
  const L = ctx.locale;
  if (name === 'title') return e.title;
  if (name === 'slug') return e.slug;
  if (name === 'id') return e.id;
  if (name === 'url') return ctx.table.hrefOf('entry', e.id) ?? '';
  if (name === 'date') return dateText(ctx, e);
  const f =ctx.data.types.get(e.type)?.fields.find((x) => x.name === name);
  const v = e.fields[name];
  if (!f || v === undefined || v === null || v === '') return '';
  switch (f.type) {
    case 'money': return formatMoney(Number(v), currencyOf(ctx.data.settings), L);
    case 'number': return new Intl.NumberFormat(L).format(Number(v));
    case 'bool': return v ? '✓' : '';
    case 'date': return formatDate(String(v), L);
    case 'select': return pick(f.options?.find((o) => o.slug === v)?.name, L, ctx.data.settings) || String(v);
    case 'richtext': return clean(textOf(parse(String(v))));
    case 'ref': return refTargets(ctx.data.entries, f.to!, v, L).map((x) => x.title).join(listSign(L));
    default: return String(v);
  }
}

/** Raw value of an entry field for URLs and ids (select → option slug; ref → slug of the first target, or its page for a whole href). */
function fieldRaw(ctx: RenderCtx, e: Entry, name: string, href = false): string {
  if (name === 'title') return e.title;
  if (name === 'slug') return e.slug;
  if (name === 'id') return e.id;
  if (name === 'url') return ctx.table.hrefOf('entry', e.id) ?? '';
  if (name === 'date') return e.date ?? '';
  const v = e.fields[name];
  const f = ctx.data.types.get(e.type)?.fields.find((x) => x.name === name);
  if (f?.type === 'ref') {
    const target = refTargets(ctx.data.entries, f.to!, v, e.locale)[0];
    return target ? (href ? ctx.table.hrefOf('entry', target.id) ?? '' : target.slug) : '';
  }
  return v === undefined || v === null ? '' : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
}

/** Attributes that may carry {field} placeholders inside entry cards and templates. */
const BIND_ATTR = /^(id|href|for|title|alt|name|value|aria-[a-z-]+|data-[a-z0-9-]+)$/;
const SAFE_URL = /^(?:https?:\/\/|tel:|mailto:|\/(?!\/)|#)[^\s"<>]*$/;

/**
 * Attributes of a start tag with {field} placeholders filled from the current entry, or undefined when nothing changes.
 * id / for / name and placeholders inside a longer href become slugs ("Brakes & Tires" → "brakes-tires"), so anchors line
 * up with `/services#{category}`; an href that is only "{field}" takes the field value as a URL and is dropped unless it is
 * http(s), tel:, mailto:, a site path or #anchor. Other attributes get the field text.
 */
function boundAttrs(ctx: RenderCtx, el: Node, e: Entry): { name: string; value: string }[] | undefined {
  const attrs: { name: string; value: string }[] = el.attrs ?? [];
  if (!attrs.some((a) => BIND_ATTR.test(a.name) && /\{[a-z][a-z0-9_]*\}/.test(a.value))) return undefined;
  const tdef = ctx.data.types.get(e.type);
  const known = (n: string) => ['title', 'slug', 'id', 'url', 'date'].includes(n) || !!tdef?.fields.some((f) => f.name === n);
  const out: { name: string; value: string }[] = [];
  for (const a of attrs) {
    let v = a.value;
    if (BIND_ATTR.test(a.name) && /\{[a-z][a-z0-9_]*\}/.test(v)) {
      const whole = /^\{([a-z][a-z0-9_]*)\}$/.exec(v)?.[1];
      const asSlug = a.name === 'id' || a.name === 'for' || a.name === 'name' || (a.name === 'href' && !whole);
      v = v.replace(/\{([a-z][a-z0-9_]*)\}/g, (m, n: string) => {
        if (!known(n)) {
          ctx.warnings.push({ code: 'field_unknown', message: `Type "${e.type}" has no field "${n}" (used in ${a.name}="${a.value}")` });
          return '';
        }
        if (a.name === 'href' && whole) return fieldRaw(ctx, e, n, true);
        return asSlug ? anchor(fieldRaw(ctx, e, n)) : fieldText(ctx, e, n);
      });
      if (a.name === 'href' && (!SAFE_URL.test(v) || dangerousUrl(v))) {
        if (v) ctx.warnings.push({ code: 'bound_href_unsafe', message: `href="${a.value}" of ${e.id} gave "${v.slice(0, 80)}", which is not a safe link; the href was left out` });
        continue;
      }
      if ((a.name === 'id' || a.name === 'for' || a.name === 'name') && !v) continue;
    }
    out.push({ name: a.name, value: v });
  }
  return out;
}

/** The title of an entry as a link to its page, where it has one. */
function titleLink(ctx: RenderCtx, e: Entry, plain = escHtml(e.title)): string {
  const href = ctx.inLink ? undefined : ctx.table.hrefOf('entry', e.id);
  return href ? `<a href="${escAttr(href)}">${escHtml(e.title)}</a>` : plain;
}
/** Links to entries one beside the other, like the tags of an article (as="chips"); '' without any. */
const chipsHtml = (ctx: RenderCtx, list: Entry[]) => (list.length ? `<div class="kz-chips">${list.map((e) => titleLink(ctx, e, `<span>${escHtml(e.title)}</span>`)).join('')}</div>` : '');

/** The entries that a field shows as chips: a word once for each entry, so of a category "News" and a tag "news" the one that comes first. */
const eachOnce = (ctx: RenderCtx, e: Entry, list: Entry[]) => list.filter((x) => {
  const said = (ctx.chips ??= new Map()), word = `${e.id} ${x.title.normalize('NFC').toLowerCase().replace(/[\s_-]+/g, '')}`;
  if (!said.has(word)) said.set(word, x.id);
  return said.get(word) === x.id;
});

/** Print one field of the current entry (card first, then page entry). */
export function fieldHtml(ctx: RenderCtx, el: Node, depth = 0): string {
  const e = ctx.cardEntry ?? ctx.entry;
  const name = getAttr(el, 'name') ?? '';
  if (!e) {
    ctx.warnings.push({ code: 'field_outside_entry', message: `<kz-field name="${name}"> is used outside an entry` });
    return '';
  }
  const L = ctx.locale;
  if (name === 'title') return escHtml(e.title);
  if (name === 'url') return escAttr(ctx.table.hrefOf('entry', e.id) ?? '#');
  if (name === 'date') return escHtml(dateText(ctx, e));
  const tdef: ItemType | undefined = ctx.data.types.get(e.type);
  const f = tdef?.fields.find((x) => x.name === name);
  const v = e.fields[name];
  if (!f) {
    // What can be told of every entry; a field of the type with such a name goes before it.
    if (name === 'minutes') return ctx.forSearch ? '' : escHtml(minutesText(ctx, e));
    if (name === 'updated') return ctx.forSearch ? '' : escHtml(updatedText(ctx, e));
    if (name === 'count') {
      const of = getAttr(el, 'of'), n = countOf(ctx.data, e, { of, own: getAttr(el, 'own') !== undefined });
      if (n === undefined) ctx.warnings.push({ code: 'field_unknown', message: `<kz-field name="count">: ${of ? `type "${of}" has no ref field` : 'no type of articles has a ref field'} to type "${e.type}"; name the type that has one with of="…"` });
      return n === undefined ? '' : new Intl.NumberFormat(L).format(n);
    }
    ctx.warnings.push({ code: 'field_unknown', message: `Type "${e.type}" has no field "${name}"` });
    return '';
  }
  if (v === undefined || v === null || v === '') {
    const other = getAttr(el, 'else'), there = tdef!.fields.some((x) => x.name === other && x.type === 'richtext');
    if (other !== undefined && !there) ctx.warnings.push({ code: 'field_unknown', message: `<kz-field name="${name}" else="${other}">: type "${e.type}" has no richtext field "${other}"` });
    return there ? escHtml(startOf(e, other!)) : '';
  }
  switch (f.type) {
    case 'money': return escHtml(formatMoney(Number(v), currencyOf(ctx.data.settings), L));
    case 'number': return escHtml(new Intl.NumberFormat(L).format(Number(v)));
    case 'bool': return v ? '✓' : '';
    case 'date': return escHtml(formatDate(String(v), L));
    case 'select': return escHtml(pick(f.options?.find((o) => o.slug === v)?.name, L, ctx.data.settings) || String(v));
    case 'image': {
      const text = getAttr(el, 'unless'), there = tdef!.fields.some((x) => x.name === text && x.type === 'richtext'), picture = mediaItem(ctx.data, String(v));
      if (text !== undefined && !there) ctx.warnings.push({ code: 'field_unknown', message: `<kz-field name="${name}" unless="${text}">: type "${e.type}" has no richtext field "${text}"` });
      // People often choose the first picture of a text as its cover, and see it once then.
      const first = there && picture && firstPicture(ctx.cardEntry ? parse(String(e.fields[text!] ?? '')) : markedTexts(ctx, e).get(text!)!.frag);
      if (!/^\/media\//.test(String(v)) || (first && mediaItem(ctx.data, fromRoot(ctx, first)) === picture)) return '';
      // On a card it is called like the article that its link opens. Above the text it is one more of its pictures, and says what somebody has written about it.
      const said = (there && picture && !ctx.cardEntry && mediaAlt(picture, L)) || e.title;
      return imgHtml(ctx, [{ name: 'src', value: String(v) }, { name: 'alt', value: getAttr(el, 'alt') ?? said }, { name: 'sizes', value: getAttr(el, 'sizes') ?? '' }]);
    }
    case 'url': return escHtml(String(v));
    case 'richtext': { // sanitized when the entry is saved
      if (depth >= 6) return '';
      // On its own page a link can lead to a part of the text. In a list the texts of several entries would have the same ids.
      const text = ctx.cardEntry ? { html: String(v), frag: undefined } : markedTexts(ctx, e).get(name)!, zoom = getAttr(el, 'zoom');
      // Written by hand, so {braces} are text there, and the entry cannot print its own text inside itself.
      const prev = { entry: ctx.entry, cardEntry: ctx.cardEntry, zoom: ctx.zoom };
      ctx.zoom = !ctx.cardEntry && (zoom === undefined ? tdef!.kind === 'article' : zoom !== 'off');
      ctx.entry = ctx.cardEntry = undefined;
      const html = expandHtml(text.html, ctx, depth + 1, text.frag);
      Object.assign(ctx, prev);
      return html;
    }
    case 'ref': {
      const targets = refTargets(ctx.data.entries, f.to!, v, L);
      return getAttr(el, 'as') === 'chips' ? chipsHtml(ctx, eachOnce(ctx, e, targets)) : targets.map((x) => titleLink(ctx, x)).join(listSign(L));
    }
    default: return escHtml(String(v));
  }
}

/** The component `name` for an entry; undefined when there is none. `type`: whose card it is. */
function cardOf(ctx: RenderCtx, name: string | undefined, type: string, depth: number): ((e: Entry) => string) | undefined {
  const card = name ? ctx.data.components.get(name) : undefined;
  if (name && !card) ctx.warnings.push({ code: 'component_missing', message: `No component "${name}" (card of ${type})` });
  return card && ((e) => {
    const prev = ctx.cardEntry;
    ctx.cardEntry = e;
    const html = componentHtml(ctx, card, depth + 1);
    ctx.cardEntry = prev;
    return html;
  });
}

/** <kz-slot name="previous"> and "next": the entry with a page before or after this one by date, as a card or as a link with a small label above its title. */
function besideHtml(ctx: RenderCtx, el: Node, which: 'previous' | 'next', depth: number): string {
  const e = ctx.cardEntry ?? ctx.entry, same = getAttr(el, 'same');
  if (!e) {
    ctx.warnings.push({ code: 'field_outside_entry', message: `<kz-slot name="${which}"> is used outside an entry` });
    return '';
  }
  const type = ctx.data.types.get(e.type)!;
  if (same && !type.fields.some((f) => f.name === same && f.type === 'ref')) ctx.warnings.push({ code: 'field_unknown', message: `<kz-slot name="${which}" same="${same}">: type "${e.type}" has no ref field "${same}"` });
  const to = ctx.forSearch ? undefined : beside(ctx.data, ctx.table, e, which, same);
  if (!to) return '';
  (ctx.turns ??= new Set()).add(to);
  const card = cardOf(ctx, getAttr(el, 'card'), e.type, depth);
  if (card) return card(to);
  const rel = which === 'next' ? 'next' : 'prev';
  return `<a class="kz-turn" href="${escAttr(ctx.table.hrefOf('entry', to.id)!)}" rel="${rel}"><small>${escHtml(t(ctx.locale, `${type.kind === 'article' ? 'article' : 'page'}_${rel}`))}</small><span>${escHtml(to.title)}</span></a>`;
}

/** <kz-slot name="toc" of="body">: the contents of a rich text on the page of its entry. */
function tocSlot(ctx: RenderCtx, el: Node): string {
  const e = ctx.cardEntry ? undefined : ctx.entry, of = getAttr(el, 'of') ?? 'body';
  if (!e) {
    ctx.warnings.push({ code: 'field_outside_entry', message: `<kz-slot name="toc" of="${of}"> is used outside the page of an entry` });
    return '';
  }
  const text = markedTexts(ctx, e).get(of);
  if (!text) ctx.warnings.push({ code: 'field_unknown', message: `<kz-slot name="toc" of="${of}">: type "${e.type}" has no richtext field "${of}"` });
  return text ? tocHtml(ctx, text.headings, { min: Number(getAttr(el, 'min') ?? 3) || 3, float: getAttr(el, 'float') !== undefined }) : '';
}

function listHtml(ctx: RenderCtx, el: Node, depth: number): string {
  const type = getAttr(el, 'of') ?? '';
  const tdef = ctx.data.types.get(type);
  if (!tdef) {
    ctx.warnings.push({ code: 'type_unknown', message: `<kz-slot name="list" of="${type}">: no item type "${type}"` });
    return '';
  }
  const limit = Number(getAttr(el, 'limit') ?? 0) || undefined, where = getAttr(el, 'where'), related = getAttr(el, 'related') !== undefined;
  let items: Entry[];
  if (related) {
    const e = ctx.cardEntry ?? ctx.entry;
    if (!e) ctx.warnings.push({ code: 'field_outside_entry', message: `<kz-slot name="list" of="${type}" related> is used outside an entry` });
    items = e && !ctx.forSearch ? relatedTo(ctx.data, e, type, limit ?? 3, { among: where === undefined ? undefined : listEntries(ctx, type, { where }), there: ctx.turns }) : [];
    if (!items.length) return '';
  } else items = listEntries(ctx, type, { where, sort: getAttr(el, 'sort'), limit });
  if (ctx.forSearch) items = items.filter((e) => !ctx.table.pathOf('entry', e.id));
  const per = getAttr(el, 'per-page');
  const perPage = /^[1-9]\d{0,3}$/.test(per ?? '') ? Number(per) : 0;
  if (per !== undefined && !perPage) ctx.warnings.push({ code: 'list_per_page_invalid', message: `<kz-slot name="list" per-page="${per}">: per-page must be a whole number from 1 to 9999` });
  let nav = '';
  if (perPage) {
    // A list inside a card shows its first page: only lists of the page itself have further pages.
    const page = ctx.route && !ctx.cardEntry ? ctx.page : 1;
    const pages = Math.max(1, Math.ceil(items.length / perPage));
    items = items.slice((page - 1) * perPage, page * perPage);
    if (ctx.route && !ctx.cardEntry) {
      ctx.pages = Math.max(ctx.pages ?? 1, pages);
      nav = pagesHtml(ctx, ctx.route.path, page, pages);
    }
  }
  const heading = related && getAttr(el, 'heading') !== undefined ? `<h2>${escHtml(getAttr(el, 'heading') || t(ctx.locale, 'related'))}</h2>` : '';
  if (getAttr(el, 'as') === 'chips') return heading + chipsHtml(ctx, items) + nav;
  const card = cardOf(ctx, getAttr(el, 'card') ?? tdef.card, type, depth);
  const cls = getAttr(el, 'class') ?? (card ? `kz-grid cols-${Number(getAttr(el, 'cols') ?? 3)}` : 'kz-price-list');
  const wrap = card ? 'div' : 'ul';
  for (const n of [getAttr(el, 'price'), getAttr(el, 'desc')]) if (n && !['title', 'slug', 'date'].includes(n) && !tdef.fields.some((f) => f.name === n)) ctx.warnings.push({ code: 'field_unknown', message: `<kz-slot name="list" of="${type}">: type "${type}" has no field "${n}"` });
  const parts = items.map((e) => {
    if (card) return card(e);
    const href = ctx.table.hrefOf('entry', e.id);
    const priceName = getAttr(el, 'price') ?? (tdef.fields.find((f) => f.type === 'money') ?? tdef.fields.find((f) => f.name === 'price'))?.name;
    const priceText = priceName ? fieldText(ctx, e, priceName) : '';
    const price = priceText ? `<span class="kz-amount">${escHtml(priceText)}</span>` : '';
    const descName = getAttr(el, 'desc');
    const descText = descName ? fieldText(ctx, e, descName) : '';
    const title = href ? `<a href="${escAttr(href)}">${escHtml(e.title)}</a>` : escHtml(e.title);
    return `<li class="kz-price-row"><span>${title}${descText ? `<small>${escHtml(descText)}</small>` : ''}</span>${price}</li>`;
  });
  return `${heading}<${wrap} class="${escAttr(cls)}">${parts.join('')}</${wrap}>${nav}`;
}

/** Links to the other pages of a list: previous, first, neighbours, last, next. */
function pagesHtml(ctx: RenderCtx, base: string, page: number, pages: number): string {
  if (pages < 2 || page > pages) return '';
  const L = ctx.locale;
  const href = (n: number) => escAttr(ctx.table.href(pagedPath(base, n)));
  const near = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages);
  const li = near.map((n, i) => (i && n - near[i - 1]! > 1 ? '<li aria-hidden="true">…</li>' : '')
    + (n === page ? `<li><span aria-current="page">${n}</span></li>` : `<li><a href="${href(n)}" aria-label="${escAttr(t(L, 'page_n', { n }))}">${n}</a></li>`));
  if (page > 1) li.unshift(`<li><a href="${href(page - 1)}" rel="prev">${escHtml(t(L, 'page_prev'))}</a></li>`);
  if (page < pages) li.push(`<li><a href="${href(page + 1)}" rel="next">${escHtml(t(L, 'page_next'))}</a></li>`);
  return `<nav class="kz-pages" aria-label="${escAttr(t(L, 'pages'))}"><ul>${li.join('')}</ul></nav>`;
}

/** `topic`: the topic of the guide that tells it, for what only some sites need; the rest stands in the main guide. */
export const SLOT_DOCS: { name: string; desc: string; attrs: Record<string, string>; topic?: string }[] = [
  { name: 'list', desc: 'Entries of an item type. Without card: a dotted price list (title … price: the field named by price=, else the first money field, else one named "price", also a text like "$55 & up"). With card: that component per entry.', attrs: { of: 'item type id (required)', where: '"field=value; field!=value"; several values: "slug=a,b,c"; a ref field matches the slug or id of its target; "{id}", "{slug}" or "{field}" as value is the one of the entry whose page or card it is on: on a category page "categories={id}", under an article "categories={categories}; id!={id}"', sort: '"order" | "title" | "-date" | field name | "given": as the values stand in where (default: type.sort)', limit: 'max entries', 'per-page': 'entries per page; further pages are at <path>/page/2 with links under the list', card: 'component name (default: type.card)', cols: 'grid columns with a card (default 3)', price: 'field shown on the right of the price list (any type)', desc: 'field shown as a small line under the title' } },
  { name: 'toc', topic: 'blog', desc: 'the contents of the article, from the h2 and h3 of its text, below one single h2 its h4 too: closed on a phone, beside the text on a wide screen.', attrs: { of: 'richtext field, default "body"', min: 'nothing for fewer headings, default 3', float: 'where they are not beside the text a small button opens them' } },
  { name: 'previous', topic: 'blog', desc: 'link to the next older article.', attrs: { same: '"categories": only those with the same first category, the one in the breadcrumb', card: 'a component instead of the plain link' } },
  { name: 'next', topic: 'blog', desc: 'the same for the next newer one.', attrs: {} },
  { name: 'list', topic: 'blog', desc: 'with `of="article" related`: the articles that share most categories and tags with this one, then the nearest in date (without a date the newest); previous and next above it only where few others fit.', attrs: { limit: 'default 3', heading: 'a heading: your text, or without one "Related articles" in the language of the page', as: '"chips": only their titles, also without `related`' } },
  { name: 'search', topic: 'search', desc: 'a field in which visitors search this website, with the results under it.', attrs: { results: 'address of a page with this slot: only the field, which leads there in the language of the reader', label: 'text of the field, like "Find a guide"' } },
  { name: 'product', topic: 'sell', desc: 'a product of products.list: its price of now, while there are places the launch price with the normal one beside it and how many are left, and the button that leads to the checkout.', attrs: { of: 'product id (required)', show: '"price" or "button": only that part; "versions": the released versions with date and notes, without a download' } },
  { name: 'breadcrumb', desc: 'Breadcrumb of the current page.', attrs: {} },
  { name: 'contact', desc: 'Address, phone, email list from site.business.', attrs: {} },
  { name: 'hours', desc: 'Table of business.hours, day names and clock in the page language.', attrs: { group: 'one row for equal days: "Mon – Fri"' } },
  { name: 'map', desc: 'The iframe of business.mapEmbed, else the address with a "Get directions" button to directionsUrl or Google Maps, without a third-party frame.', attrs: { ratio: '16x9 (default), 4x3, 1x1', mode: '"embed" (default when mapEmbed is set) or "link"' } },
  { name: 'business', desc: 'One business value.', attrs: { field: 'name | phone | phone-link | email | address' } },
  { name: 'languages', desc: 'Links to this page in the other site locales.', attrs: {} },
  { name: 'year', desc: 'The current year.', attrs: {} },
] as const;

function slotHtml(ctx: RenderCtx, el: Node, depth: number): string {
  const name = getAttr(el, 'name') ?? '';
  const b = ctx.data.settings.business;
  switch (name) {
    case 'list': return listHtml(ctx, el, depth);
    case 'toc': return tocSlot(ctx, el);
    case 'previous': case 'next': return besideHtml(ctx, el, name, depth);
    case 'search': return searchHtml(ctx, el);
    case 'product': return productHtml(ctx, el);
    case 'breadcrumb': return breadcrumbHtml(ctx);
    case 'contact': return contactHtml(ctx);
    case 'hours': return hoursHtml(ctx, getAttr(el, 'group') !== undefined);
    case 'languages': return languagesHtml(ctx);
    case 'year': return String(ctx.now.getUTCFullYear());
    case 'map': {
      const mode = getAttr(el, 'mode') ?? (b.mapEmbed ? 'embed' : 'link');
      if (mode === 'link') {
        const addr = addressLine(ctx);
        const q = b.geo ? `${b.geo.lat},${b.geo.lng}` : [ctx.data.settings.name, addr].filter(Boolean).join(', ');
        const href = b.directionsUrl ?? (addr || b.geo ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : '');
        if (!href) return '';
        return `<div class="kz-map-link">${icon('map-pin')}<div class="kz-stack">${addr ? `<span>${escHtml(addr)}</span>` : ''}<a class="kz-btn ghost" href="${escAttr(directionsHref(ctx, href))}" rel="noopener">${escHtml(t(ctx.locale, 'directions'))}</a></div></div>`;
      }
      if (!b.mapEmbed) return '';
      const ratio = /^\d{1,2}x\d{1,2}$/.test(getAttr(el, 'ratio') ?? '') ? getAttr(el, 'ratio') : '16x9';
      return `<div class="kz-media ratio-${ratio}"><iframe src="${escAttr(b.mapEmbed)}" title="${escAttr(t(ctx.locale, 'map_of', { name: ctx.data.settings.name }))}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe></div>`;
    }
    case 'business': {
      const field = getAttr(el, 'field') ?? '';
      if (field === 'name') return escHtml(ctx.data.settings.name);
      if (field === 'phone') return phoneHtml(ctx);
      if (field === 'phone-link') return b.phone ? `<a href="${telHref(b.phone)}">${phoneHtml(ctx)}</a>` : '';
      if (field === 'email') return b.email ? `<a href="mailto:${escAttr(b.email)}">${escHtml(b.email)}</a>` : '';
      if (field === 'address') return escHtml(addressLine(ctx));
      ctx.warnings.push({ code: 'slot_field_unknown', message: `<kz-slot name="business" field="${field}"> is not known` });
      return '';
    }
    default:
      ctx.warnings.push({ code: 'slot_unknown', message: `No slot "${name}"` });
      return '';
  }
}

export const KZ_TAGS = new Set(['kz-icon', 'kz-component', 'kz-slot', 'kz-field', 'kz-form', 'kz-money', 'kz-link', 'kz-tabs', 'kz-video']);

/**
 * <kz-tabs label="Price menu" all="All"> with child elements carrying data-tab="Label" (and optional id) → tabs that work
 * without JavaScript: chip links to #<panel id>, CSS shows the :target panel (the first one, or all with default="all",
 * when nothing is targeted), so /prices#tires opens that tab. Browsers without :has() and print show every panel;
 * all content stays in the HTML. site.js only avoids the scroll jump and sets aria-current.
 */
function tabsHtml(ctx: RenderCtx, el: Node, html: string, depth: number): string {
  if (getAttr(el, 'of') === 'page') return pageTabsHtml(ctx, el);
  const n = ++ctx.tabSeen;
  const panels = childEls(el).filter((c: Node) => c.sourceCodeLocation && getAttr(c, 'data-tab') !== undefined);
  if (!panels.length) {
    ctx.warnings.push({ code: 'tabs_empty', message: '<kz-tabs> has no child with data-tab="Label"' });
    return '';
  }
  if (panels.length > MAX_TABS) ctx.warnings.push({ code: 'tabs_too_many', message: `<kz-tabs> has ${panels.length} panels; only the first ${MAX_TABS} are shown` });
  const label = getAttr(el, 'label');
  const all = getAttr(el, 'all');
  const setId = slugify(getAttr(el, 'id') ?? '') || `kz-tabs-${n}`;
  const used = new Set<string>();
  const chips: string[] = [];
  const bodies: string[] = [];
  panels.slice(0, MAX_TABS).forEach((p: Node, i: number) => {
    const name = getAttr(p, 'data-tab') || `${i + 1}`;
    let id = slugify(getAttr(p, 'id') ?? '') || slugify(name) || `${setId}-${i + 1}`;
    while (used.has(id)) id = `${id}-${i + 1}`;
    used.add(id);
    const cls = ['kz-tab-panel', getAttr(p, 'class')].filter(Boolean).join(' ');
    chips.push(`<a class="kz-tab" href="#${escAttr(id)}" data-kz-tab="${i + 1}">${escHtml(name)}</a>`);
    bodies.push(`<div class="${escAttr(cls)}" id="${escAttr(id)}" data-kz-panel="${i + 1}" tabindex="-1">${innerHtml(ctx, p, html, depth + 1)}</div>`);
  });
  const allChip = all ? `<a class="kz-tab" href="#${escAttr(setId)}-all" data-kz-tab="all">${escHtml(all)}</a>` : '';
  const allAnchor = all ? `<span class="kz-tab-all" id="${escAttr(setId)}-all"></span>` : '';
  const def = getAttr(el, 'default') === 'all' && all ? ' data-kz-default="all"' : '';
  const cls = ['kz-tabset', getAttr(el, 'class')].filter(Boolean).join(' ');
  return `<div class="${escAttr(cls)}" id="${escAttr(setId)}"${def} data-kz-tabs>${allAnchor}<nav class="kz-tab-list"${label ? ` aria-label="${escAttr(label)}"` : ''}>${allChip}${chips.join('')}</nav>${bodies.join('')}</div>`;
}

/** <kz-link class="kz-card">…</kz-link> → <a href="(entry URL)" class="kz-card">…</a> inside entry cards and templates. */
function linkHtml(ctx: RenderCtx, el: Node, html: string, depth: number): string {
  const e = ctx.cardEntry ?? ctx.entry;
  const field = getAttr(el, 'field');
  let href = e ? ctx.table.hrefOf('entry', e.id) : undefined;
  if (e && field) {
    const v = e.fields[field];
    href = typeof v === 'string' && /^(https?:\/\/|\/(?!\/)|tel:|mailto:)/.test(v) ? ctx.table.hrefOn(v, ctx.locale) : undefined;
  }
  const cls = getAttr(el, 'class');
  const outer = ctx.inLink;
  ctx.inLink = outer || !!href;
  const body = innerHtml(ctx, el, html, depth + 1);
  ctx.inLink = outer;
  return href ? `<a href="${escAttr(href)}"${cls ? ` class="${escAttr(cls)}"` : ''}>${body}</a>` : `<div${cls ? ` class="${escAttr(cls)}"` : ''}>${body}</div>`;
}

/**
 * <kz-tabs of="page" label="…" all="All"> → chips for the sections of the current page whose root has data-tab="Label"
 * and an id. Those sections are the panels: when one is the :target the other tab sections hide; with no target all show
 * (the "All" chip is active). Chip highlight rules are generated for the page's section ids.
 */
function pageTabsHtml(ctx: RenderCtx, el: Node): string {
  const n = ++ctx.tabSeen;
  const page = ctx.route?.kind === 'page' ? ctx.data.pages.find((p) => p.id === ctx.route!.id) : undefined;
  if (!page) {
    ctx.warnings.push({ code: 'tabs_page_only', message: '<kz-tabs of="page"> works on pages (not entry pages or the 404 page)' });
    return '';
  }
  const panels: { id: string; label: string }[] = [];
  for (const sid of page.sections) {
    const src = ctx.data.sections.get(sid);
    const root = src === undefined ? undefined : childEls(parse(src)).find((c: Node) => c.tagName === 'section');
    const label = root ? getAttr(root, 'data-tab') : undefined;
    if (label === undefined) continue;
    const id = getAttr(root, 'id') ?? '';
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
      ctx.warnings.push({ code: 'tabs_section_id', message: `Section "${sid}" has data-tab but no id of lowercase letters, digits and hyphens: it gets no tab chip` });
      continue;
    }
    panels.push({ id, label: label || id });
  }
  if (!panels.length) {
    ctx.warnings.push({ code: 'tabs_empty', message: '<kz-tabs of="page">: no section of this page has data-tab="Label" and an id on its root' });
    return '';
  }
  const label = getAttr(el, 'label');
  const all = getAttr(el, 'all');
  const css = (ctx.css ??= new Set());
  css.add('@supports selector(:has(*)){main:has(>section[data-tab]:target)>section[data-tab]:not(:target){display:none}}');
  const active = 'background:var(--kz-primary);border-color:var(--kz-primary);color:var(--kz-primary-ink)';
  css.add(`@supports selector(:has(*)){${[...panels.map((p) => `main:has(>#${p.id}:target) .kz-tab[href="#${p.id}"]`), 'main:not(:has(>section[data-tab]:target)) .kz-tab[data-kz-tab=all]'].join(',')}{${active}}}`);
  const chips = panels.map((p) => `<a class="kz-tab" href="#${p.id}">${escHtml(p.label)}</a>`).join('');
  const allChip = all ? `<a class="kz-tab" href="#main" data-kz-tab="all">${escHtml(all)}</a>` : '';
  const cls = ['kz-tabset', getAttr(el, 'class')].filter(Boolean).join(' ');
  return `<div class="${escAttr(cls)}" id="kz-tabs-${n}" data-kz-default="all" data-kz-tabs><nav class="kz-tab-list"${label ? ` aria-label="${escAttr(label)}"` : ''}>${allChip}${chips}</nav></div>`;
}

/** A tag of a fragment and those around it, from the inside out. */
function tagsFrom(el: Node): Tag[] {
  const out: Tag[] = [];
  for (let p = el; p?.tagName; p = p.parentNode) out.push({ name: p.tagName, classes: (getAttr(p, 'class') ?? '').split(/\s+/).filter(Boolean) });
  return out;
}

/** The first <caption> below a node. */
const captionIn = (n: Node): Node => childEls(n).map((c: Node) => (c.tagName === 'caption' ? c : captionIn(c))).find(Boolean);
/**
 * A box in which a wide table scrolls (kz-table-wrap shows that it goes on). It takes the focus, so that the arrow keys scroll it;
 * site.js takes it out of the tab order while the whole table fits.
 */
const scrollBox = (ctx: RenderCtx, el: Node) => {
  const caption = captionIn(el);
  return [{ name: 'tabindex', value: '0' }, { name: 'role', value: 'group' }, { name: 'aria-label', value: (caption && clean(textOf(caption))) || t(ctx.locale, 'table') }];
};
/** A table of an article, or one with the platform's class, that has no such box yet. */
function needsScrollBox(ctx: RenderCtx, table: Node): boolean {
  const around = [...tagsFrom(table.parentNode), ...(ctx.around ?? [])];
  return (hasClass(table, 'kz-table') || around.some((x) => x.name === 'kz-field' || x.classes.includes('kz-prose')))
    && !around.some((x) => x.name === 'table' || x.classes.includes('kz-table-wrap'));
}

/** An address as it was typed on this page, from the root. */
export function fromRoot(ctx: RenderCtx, typed: string): string {
  const to = ctx.table.fromRoot(typed, ctx.route?.path ?? '/');
  if (to !== typed) (ctx.typed ??= new Map()).set(to, typed);
  return to;
}
/** Where a tag names the address of a page or a file. */
const ADDRESS = /^(?:href|src|(?:form)?action|poster)$/;
/** Each address of a srcset, "one.png 1x, two.png 2x", with the size behind it, as a browser takes the list apart. */
const IN_SRCSET = /([^\s,](?:\S*[^\s,])?)(\s[^,]*)?/g;
/** The attributes of a tag with those addresses from the root; undefined when they are written so. */
function rootedAttrs(ctx: RenderCtx, attrs: Attr[]): Attr[] | undefined {
  const rooted = attrs.map(({ name, value }) => ({ name, value: ADDRESS.test(name) ? fromRoot(ctx, value) : name === 'srcset' ? value.replace(IN_SRCSET, (_, to, size = '') => fromRoot(ctx, to) + size) : value }));
  return rooted.some((a, i) => a.value !== attrs[i]!.value) ? rooted : undefined;
}
/** Where a tag that somebody wrote names an address that visitors go to. */
const LINK_ATTR: Record<string, string> = { a: 'href', area: 'href', form: 'action' };
/** Those addresses in a fragment, from the first to the last. */
const linksIn = (n: Node): string[] => childEls(n.tagName === 'template' ? n.content : n).flatMap((el) => {
  const name = LINK_ATTR[el.tagName], to = name && getAttr(el, name);
  return [...(to ? [to] : []), ...linksIn(el)];
});
/**
 * The attributes of a tag with that address as visitors get it; undefined when it is written so. In a component a link leads to the language that is shown
 * (UrlTable.hrefIn), unless it says itself which one it leads to, or is one that an entry has ({field}).
 */
function linkedAttrs(ctx: RenderCtx, el: Node, attrs: Attr[]): Attr[] | undefined {
  const name = LINK_ATTR[el.tagName], link = attrs.find((a) => a.name === name);
  if (!link) return undefined;
  const says = getAttr(el, 'hreflang') || getAttr(el, 'lang'), own = !ctx.shared || says || getAttr(el, name!)?.startsWith('{');
  const href = own ? ctx.table.hrefOn(link.value, says || ctx.locale) : ctx.table.hrefIn(link.value, ctx.locale, ctx.shared);
  return href === link.value ? undefined : attrs.map((a) => (a === link ? { ...a, value: href } : a));
}

/** What `make` renders, as a part that all languages share or as one that they do not (RenderCtx.shared). */
function inShared(ctx: RenderCtx, shared: boolean, make: () => string): string {
  const outer = ctx.shared;
  ctx.shared = shared ? {} : undefined;
  const html = make();
  ctx.shared = outer;
  return html;
}

// What is parsed once stays as long as its component: a list shows the same card for each of its entries.
const components = new WeakMap<ComponentRec, Node>(), inners = new WeakMap<Node, { html: string; frag: Node }>();
/** A component at its place in a page, as a card or as the page of an entry. */
export function componentHtml(ctx: RenderCtx, c: ComponentRec, depth = 0): string {
  let frag = components.get(c);
  if (!frag) components.set(c, (frag = parse(c.html)));
  return expandHtml(c.html, ctx, depth, frag);
}
/** What stands between the tags of an element of `html`. */
function innerHtml(ctx: RenderCtx, el: Node, html: string, depth: number): string {
  let inner = inners.get(el);
  if (!inner) {
    const loc = el.sourceCodeLocation, text = loc.endTag ? html.slice(loc.startTag.endOffset, loc.endTag.startOffset) : '';
    inners.set(el, (inner = { html: text, frag: parse(text) }));
  }
  return expandHtml(inner.html, ctx, depth, inner.frag);
}

/** Expand render-time tags in an HTML fragment. Pure and synchronous (runs the same on every runtime). `frag`: it is parsed already. */
export function expandHtml(html: string, ctx: RenderCtx, depth = 0, frag: Node = parse(html)): string {
  const tasks: { start: number; end: number; el?: Node; make: () => string }[] = [];
  if (ctx.shared) ctx.shared.several ??= ctx.table.inSeveral(linksIn(frag).map((to) => fromRoot(ctx, to)));
  const visit = (n: Node) => {
    for (const el of childEls(n.tagName === 'template' ? n.content : n)) {
      const loc = el.sourceCodeLocation;
      const tag = el.tagName;
      if (!loc) {
        visit(el);
        continue;
      }
      const whole = { start: loc.startOffset, end: loc.endOffset, el };
      if (tag === 'kz-icon') {
        tasks.push({ ...whole, make: () => {
          const name = getAttr(el, 'name') ?? '';
          const svg = icon(name, { class: getAttr(el, 'class'), label: getAttr(el, 'label') });
          if (!svg) ctx.warnings.push({ code: 'icon_unknown', message: `No icon "${name}"` });
          return svg;
        } });
      } else if (tag === 'kz-component') {
        tasks.push({ ...whole, make: () => {
          const name = getAttr(el, 'name') ?? '';
          const c = ctx.data.components.get(name);
          if (!c || depth >= 4) {
            ctx.warnings.push({ code: 'component_missing', message: depth >= 4 ? `Component "${name}" is nested too deep` : `No component "${name}"` });
            return '';
          }
          return inShared(ctx, true, () => componentHtml(ctx, c, depth + 1));
        } });
      } else if (tag === 'kz-slot') {
        tasks.push({ ...whole, make: () => (depth >= 6 ? '' : inShared(ctx, true, () => slotHtml(ctx, el, depth))) });
      } else if (tag === 'kz-field') {
        tasks.push({ ...whole, make: () => inShared(ctx, false, () => fieldHtml(ctx, el, depth)) });
      } else if (tag === 'kz-link') {
        tasks.push({ ...whole, make: () => linkHtml(ctx, el, html, depth) });
      } else if (tag === 'kz-tabs') {
        tasks.push({ ...whole, make: () => (depth >= 6 ? '' : tabsHtml(ctx, el, html, depth)) });
      } else if (tag === 'kz-form') {
        tasks.push({ ...whole, make: () => formHtml(ctx, el) });
      } else if (tag === 'kz-money') {
        tasks.push({ ...whole, make: () => {
          const v = Number(getAttr(el, 'value'));
          return Number.isFinite(v) ? escHtml(formatMoney(v, currencyOf(ctx.data.settings), ctx.locale)) : '';
        } });
      } else if (tag === 'img' || tag === 'kz-video') {
        const bindEntry = ctx.cardEntry ?? ctx.entry;
        const attrs = (bindEntry && boundAttrs(ctx, el, bindEntry)) || el.attrs;
        tasks.push({ ...whole, make: () => (tag === 'img' ? imgHtml(ctx, attrs, opensLarge(ctx)) : videoHtml(ctx, attrs)) });
      } else {
        const bindEntry = ctx.cardEntry ?? ctx.entry;
        const attrsHtml = (list: { name: string; value: string }[]) => list.map((a) => ` ${a.name}="${escAttr(a.value)}"`).join('');
        const boxed = tag === 'table' && loc.endTag && needsScrollBox(ctx, el);
        if (boxed) tasks.push({ start: loc.startOffset, end: loc.startOffset, make: () => `<div class="kz-table-wrap"${attrsHtml(scrollBox(ctx, el))}>` });
        if (loc.startTag) {
          const st = loc.startTag;
          let attrs = (tag === 'a' && pictureLink(ctx, el)) || (bindEntry && boundAttrs(ctx, el, bindEntry));
          if (!tag.includes('-')) attrs = rootedAttrs(ctx, attrs ?? el.attrs) ?? attrs; // what an element of the site has there is for its script
          if (hasClass(el, 'kz-table-wrap')) {
            const has: { name: string }[] = attrs ?? el.attrs;
            attrs = [...(attrs ?? el.attrs), ...scrollBox(ctx, el).filter((a) => !has.some((x) => x.name === a.name))];
          }
          attrs = linkedAttrs(ctx, el, attrs ?? el.attrs) ?? attrs;
          if (attrs) tasks.push({ start: st.startOffset, end: st.endOffset, make: () => `<${tag}${attrsHtml(attrs)}>` });
        }
        if (tag === 'details') {
          let p = el.parentNode;
          while (p && !(p.tagName && hasClass(p, 'kz-faq'))) p = p.parentNode;
          if (p && getAttr(p, 'data-kz-schema') !== 'off') {
            const sum = childEls(el).find((c: Node) => c.tagName === 'summary');
            const q = sum ? clean(textOf(sum)) : '';
            const ans = clean((el.childNodes ?? []).filter((c: Node) => c !== sum).map(textOf).join(' '));
            if (q && ans) ctx.faqs.push({ q, a: ans });
          }
        }
        visit(el);
        if (boxed) tasks.push({ start: loc.endOffset, end: loc.endOffset, make: () => '</div>' }); // after the tasks inside the table
      }
    }
  };
  visit(frag);
  if (!tasks.length) return html;
  const parts: string[] = [];
  const outer = ctx.around ?? [];
  let pos = 0;
  for (const tk of tasks.sort((a, b) => a.start - b.start)) {
    if (tk.el) ctx.around = [...tagsFrom(tk.el), ...outer];
    parts.push(html.slice(pos, tk.start), tk.el ? carryMotion(tk.el, tk.make()) : tk.make());
    pos = tk.end;
  }
  ctx.around = outer;
  parts.push(html.slice(pos));
  return parts.join('');
}
