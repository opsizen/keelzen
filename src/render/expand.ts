// Render-time tags inside section HTML: <kz-icon>, <kz-component>, <kz-slot>, <kz-field>, <kz-form>, <kz-money>,
// and <img src="/media/…"> → <picture> with AVIF/WebP variants. Everything else passes through byte for byte.
import { childEls, getAttr, parse } from '../core/html/ops.js';
import { sha256Hex } from '../core/sha256.js';
import { escAttr, escHtml, slugify, tryDecode } from '../core/util.js';
import { dangerousUrl } from '../core/html/safe.js';
import { MAX_TABS } from '../core/css.js';
import { icon } from '../core/icons.js';
import { formatDate, formatMoney, formatTime, listSign, pick, rangeSign, t } from '../i18n/index.js';
import { isRaster, isShareable, mediaItem, mediaSrc, mediaUrl, MIN_SHARE_WIDTH, variantUrl, variantWidths, VARIANT_FORMATS } from '../core/media.js';
import { currencyOf, type Entry, type ItemType, type MediaItem } from '../core/schema.js';
import { weekHours } from '../core/hours.js';
import { postalAddress } from '../core/address.js';
import { PHONE } from '../core/video.js';
import { formHtml } from './form.js';
import { carryMotion } from './motion.js';
import { videoHtml, type VideoRecord } from './video.js';
import type { SiteData } from '../core/site.js';
import type { IssueData } from './validate.js';
import { pagedPath, type Route, type UrlTable } from '../core/urls.js';
import { dateValue, entryDay } from '../core/dates.js';
import { refGroups, refTargets, resolveRef } from '../core/refs.js';

type Node = any;
export interface Crumb { name: string; path: string }
/** `section`: the one of the page that it came from. `data`: names in the message, for validate. */
export interface Warning { code: string; message: string; section?: string; data?: IssueData }
interface Tag { name: string; classes: string[] }

export interface RenderCtx {
  data: SiteData;
  table: UrlTable;
  route: Route | null;
  locale: string;
  /** Images port can make variants → emit <picture>. */
  canTransform: boolean;
  crumbs: Crumb[];
  imgSeen: number;
  /** Set while rendering: the first section of the page is done, so what follows is not in the first view. */
  below?: boolean;
  /** Set while rendering: the players with a title, for the structured data. */
  videos?: VideoRecord[];
  /** Set while rendering: the tag that is being expanded and those around it, from the inside out, also across components and cards. */
  around?: Tag[];
  /** Set while rendering: the first picture that is big enough to be the share picture (share.ts). */
  picture?: { src: string; alt?: string };
  formSeen: number;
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
  /** Inside <kz-link>: refs are plain text there, a link cannot hold a link. */
  inLink?: boolean;
  /** Which page of the lists with per-page is shown (1 = the page itself). */
  page: number;
  /** Set while rendering: how many pages the longest list with per-page has; undefined without such a list. */
  pages?: number;
  /** Page path for form submissions (returns here). */
  pagePath: string;
  now: Date;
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
const lc = (ctx: RenderCtx) => ctx.data.settings.defaultLocale;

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
const FULL_WIDTH = /^(?:kz-(?:section|hero|container|stack|media|prose)|alt|dark|primary|tight|flush-top|defer|cover|narrow|center|flat|ring|shadow|block|w-full|mx-auto|ratio-\w+|(?:c|bg|fs|fw|ff|r|sh|p|px|py|mt|mb|gap|text|items)-[\w-]+)$/;
/**
 * Sizes of the first picture of a page. It loads before the layout is known, so "auto" is not for it: the platform's classes around it
 * say how wide it is. Among classes of the site's own it is a guess, and the author can write `sizes`.
 */
function firstSizes(ctx: RenderCtx, own: number): string {
  const around = ctx.around ?? [];
  const within = (c: string) => around.some((x) => x.classes.includes(c));
  if (within('kz-cover-bg')) return '100vw';
  if (!around.every((x) => !/^(?:kz-slot|table|ul|ol)$/.test(x.name) && x.classes.every((c) => FULL_WIDTH.test(c)))) return guessedSizes(1);
  const room = Math.min(within('kz-container') ? ctx.data.tokens.layout.container : Infinity, within('narrow') ? 832 : Infinity, within('kz-prose') ? 736 : Infinity);
  const px = within('kz-media') ? room : Math.min(room, own); // kz-media stretches a small picture
  return px === Infinity ? '100vw' : `(max-width: ${px}px) 100vw, ${px}px`;
}

/**
 * How many times wider than its box a picture is drawn: more than 1 when the box cuts its sides off (object-fit: cover). Browsers
 * measure the box for "auto", so srcset then has the width of the part that is seen.
 */
function cropOf(ctx: RenderCtx, ratio: number): number {
  for (const c of (ctx.around ?? []).flatMap((x) => x.classes)) {
    const box = c === 'kz-gallery' || c === 'kz-avatar' ? ['', '1', '1'] : /^ratio-(\d+)x(\d+)$/.exec(c);
    if (box) return Math.max(1, Math.round((ratio * Number(box[2]) * 100) / Number(box[1])) / 100);
  }
  return 1;
}

const ratioOf = (item: MediaItem) => item.width! / (item.height || item.width!);
const isAuto = (sizes: string) => /^auto\s*(?:,|$)/i.test(sizes);
const widthsFor = (ctx: RenderCtx, item: MediaItem | undefined) => (item && ctx.canTransform && isRaster(item.mime) ? variantWidths(item.width) : []);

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
 * too. `auto`: whether the <img> says sizes="auto", without which a <source> may not say it.
 */
function phoneSources(ctx: RenderCtx, src: string, o: { first: boolean; said?: string; width?: number; auto: boolean }): string {
  const item = mediaItem(ctx.data, src);
  if (!item && !/^https?:\/\//i.test(src)) {
    ctx.warnings.push({ code: 'image_missing', message: `No media file ${src}`, data: { file: src } });
    return '';
  }
  const width = o.width ?? item?.width ?? 0;
  const attrs = item?.width && item.height ? ` width="${width}" height="${Math.round(width / ratioOf(item))}"` : '';
  const sizes = item && widthsFor(ctx, item).length ? sourcesOf(ctx, item, { ...o, width, media: PHONE, attrs }).html : '';
  return `${sizes}<source media="${PHONE}" srcset="${escAttr(mediaSrc(ctx.data, src))}"${attrs}>`;
}

/**
 * <img> → <picture> AVIF/WebP + srcset + sizes + width/height; the first image loads with high priority, the rest lazily. mobile-src and
 * mobile-sizes: another picture for phones.
 */
export function imgHtml(ctx: RenderCtx, attrsIn: { name: string; value: string }[]): string {
  const a = new Map(attrsIn.map((x) => [x.name, x.value]));
  const src = a.get('src') ?? '';
  const path = /^\/media\/(?!_v\/)([^?#]+)(?:\?v=[0-9a-f]+)?$/.exec(src)?.[1];
  const meta = path ? ctx.data.media.get(tryDecode(path) ?? '') : undefined;
  if (path && !meta) ctx.warnings.push({ code: 'image_missing', message: `No media file ${src}`, data: { file: src } });
  if (meta && (meta.replaced || ctx.data.snapshotId === null)) a.set('src', mediaUrl(meta, ctx.data.snapshotId === null));
  const prio = a.get('data-kz-priority');
  a.delete('data-kz-priority');
  const first = prio ? prio === 'high' : ctx.imgSeen === 0;
  ctx.imgSeen++;
  const metaAlt = meta ? mediaAlt(meta, ctx.locale) : undefined;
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
  const [own, phone, phoneOwn] = ['sizes', 'mobile-src', 'mobile-sizes'].map((name) => a.get(name)?.trim() || undefined);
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
  // What the author says of the place holds for both pictures, unless mobile-sizes says more.
  const sources = (phone ? phoneSources(ctx, phone, { first, said: phoneOwn ?? own, width: written, auto }) : '') + (main?.html ?? '');
  const img = `<img${attrsStr([...a])}>`;
  return sources ? `<picture>${sources}${img}</picture>` : img;
}

export function breadcrumbHtml(ctx: RenderCtx): string {
  const crumbs = ctx.crumbs;
  if (crumbs.length < 2) return '';
  return `<nav aria-label="${escAttr(t(ctx.locale, 'breadcrumb'))}"><ol class="kz-breadcrumb">${crumbs
    .map((c, i) => (i === crumbs.length - 1 ? `<li aria-current="page">${escHtml(c.name)}</li>` : `<li><a href="${escAttr(c.path)}">${escHtml(c.name)}</a></li>`))
    .join('')}</ol></nav>`;
}

/** Opening hours table. Unknown days (business.hoursUnlisted "unknown") are left out; explicit closed rows say "Closed". */
export function hoursHtml(ctx: RenderCtx): string {
  const b = ctx.data.settings.business;
  if (!(b.hours ?? []).length) return '';
  const L = ctx.locale;
  const rows = weekHours(b).filter((d) => d.state !== 'unknown');
  if (!rows.length) return '';
  const to = rangeSign(L), sign = listSign(L);
  return `<table class="kz-hours"><tbody>${rows.map((d) => {
    const val = d.state === 'open' ? d.ranges.map((r) => escHtml(formatTime(r.opens, L) + to + formatTime(r.closes, L))) : [escHtml(t(L, 'closed'))];
    // Of several periods each is a box (.kz-hours td>span): it stays whole, and the next one can go below it. A <wbr> between them does nothing in
    // WebKit where the text around it must not wrap.
    const boxes = val.map((x, i) => `<span>${x}${i < val.length - 1 ? sign.trimEnd() : ''}</span>`).join(sign.slice(sign.trimEnd().length));
    return `<tr><th scope="row">${escHtml(t(L, 'days.' + d.day))}</th><td>${val.length > 1 ? boxes : val[0]}</td></tr>`;
  }).join('')}</tbody></table>`;
}

export const addressLine = (ctx: RenderCtx): string => postalAddress(ctx.data.settings.business.address, ctx.data.settings.defaultLocale);

function contactHtml(ctx: RenderCtx): string {
  const b = ctx.data.settings.business;
  const L = ctx.locale;
  const li: string[] = [];
  const addr = addressLine(ctx);
  if (addr) li.push(`<li>${icon('map-pin')}<span>${escHtml(addr)}${b.directionsUrl ? ` · <a href="${escAttr(b.directionsUrl)}" rel="noopener">${escHtml(t(L, 'directions'))}</a>` : ''}</span></li>`);
  if (b.phone) li.push(`<li>${icon('phone')}<a href="${telHref(b.phone)}">${escHtml(b.phoneDisplay ?? b.phone)}</a></li>`);
  if (b.email) li.push(`<li>${icon('mail')}<a href="mailto:${escAttr(b.email)}">${escHtml(b.email)}</a></li>`);
  return li.length ? `<ul class="kz-contact-list">${li.join('')}</ul>` : '';
}

export function languagesHtml(ctx: RenderCtx, cls = 'kz-chips'): string {
  if (!ctx.route || ctx.data.settings.locales.length < 2) return '';
  const alts = ctx.table.alternates(ctx.route);
  if (alts.length < 2) return '';
  return `<ul class="${escAttr(cls)}" aria-label="${escAttr(t(ctx.locale, 'language'))}">${alts.map((r) => `<li><a href="${escAttr(r.path)}" hreflang="${escAttr(r.locale)}" lang="${escAttr(r.locale)}"${r.locale === ctx.locale ? ' aria-current="true"' : ''}>${escHtml(r.locale.toUpperCase())}</a></li>`).join('')}</ul>`;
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

/** Entries of a type for the current locale, filtered and sorted. */
export function listEntries(ctx: RenderCtx, type: string, o: { where?: string; sort?: string; limit?: number }): Entry[] {
  const tdef = ctx.data.types.get(type);
  // Snapshots hold only published entries; the draft preview shows drafts too.
  let list = ctx.data.entries.filter((e) => e.type === type && e.locale === ctx.locale);
  for (const cond of (o.where ?? '').split(';').map((s) => s.trim()).filter(Boolean)) {
    const m = /^([a-z][a-z0-9_]*)\s*(=|!=)\s*(.*)$/.exec(cond);
    if (!m) {
      ctx.warnings.push({ code: 'list_where_invalid', message: `Cannot read where="${cond}" (use field=value; field!=value)` });
      continue;
    }
    const [, f, op, v] = m;
    const bound = /^\{([a-z][a-z0-9_]*)\}$/.exec(v!)?.[1];
    let wanted = bound ? currentValues(ctx, bound, cond) : [v!];
    const fd = tdef?.fields.find((x) => x.name === f);
    if (fd?.type === 'ref') wanted = wanted.map((x) => resolveRef(ctx.data.entries, fd.to!, x, ctx.locale) ?? x);
    list = list.filter((e) => {
      const val = f === 'slug' ? e.slug : f === 'id' ? e.id : e.fields[f!];
      const s = Array.isArray(val) ? val.map(String) : [String(val ?? '')];
      return s.some((x) => wanted.includes(x)) === (op === '=');
    });
  }
  const sort = o.sort ?? tdef?.sort ?? 'order';
  const desc = sort.startsWith('-');
  const key = sort.replace(/^-/, '');
  const val = (e: Entry): string | number => key === 'order' ? e.order : key === 'title' ? e.title.toLowerCase() : key === 'date' ? dateValue(e.date, ctx.data.settings.timezone) : (e.fields[key] as string | number) ?? '';
  list.sort((a, b) => {
    const x = val(a), y = val(b);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return (desc ? -c : c) || a.title.localeCompare(b.title);
  });
  return o.limit ? list.slice(0, o.limit) : list;
}

const dateText = (ctx: RenderCtx, e: Entry) => (e.date ? formatDate(entryDay(e.date, ctx.data.settings.timezone), ctx.locale) : '');

/** Plain text of an entry field (no HTML): money and numbers formatted, select → option name, richtext → its text. */
export function fieldText(ctx: RenderCtx, e: Entry, name: string): string {
  const L = ctx.locale;
  if (name === 'title') return e.title;
  if (name === 'slug') return e.slug;
  if (name === 'id') return e.id;
  if (name === 'url') return ctx.table.pathOf('entry', e.id) ?? '';
  if (name === 'date') return dateText(ctx, e);
  const f =ctx.data.types.get(e.type)?.fields.find((x) => x.name === name);
  const v = e.fields[name];
  if (!f || v === undefined || v === null || v === '') return '';
  switch (f.type) {
    case 'money': return formatMoney(Number(v), currencyOf(ctx.data.settings), L);
    case 'number': return new Intl.NumberFormat(L).format(Number(v));
    case 'bool': return v ? '✓' : '';
    case 'date': return formatDate(String(v), L);
    case 'select': return pick(f.options?.find((o) => o.slug === v)?.name, L, lc(ctx)) || String(v);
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
  if (name === 'url') return ctx.table.pathOf('entry', e.id) ?? '';
  if (name === 'date') return e.date ?? '';
  const v = e.fields[name];
  const f = ctx.data.types.get(e.type)?.fields.find((x) => x.name === name);
  if (f?.type === 'ref') {
    const target = refTargets(ctx.data.entries, f.to!, v, e.locale)[0];
    return target ? (href ? ctx.table.pathOf('entry', target.id) ?? '' : target.slug) : '';
  }
  return v === undefined || v === null ? '' : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
}

/** Attributes that may carry {field} placeholders inside entry cards and templates. */
const BIND_ATTR = /^(id|href|for|title|alt|name|value|aria-[a-z-]+|data-[a-z0-9-]+)$/;
const SAFE_URL = /^(?:https?:\/\/|tel:|mailto:|\/(?!\/)|#)[^\s"<>]*$/;

/** A value as a part of an id and of the links to it; one without Latin letters gets a name of its own, the same at both ends. */
const anchor = (v: string) => slugify(v) || (v.trim() && `a-${sha256Hex(v.trim()).slice(0, 8)}`);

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
  if (name === 'url') return escAttr(ctx.table.pathOf('entry', e.id) ?? '#');
  if (name === 'date') return escHtml(dateText(ctx, e));
  const tdef: ItemType | undefined = ctx.data.types.get(e.type);
  const f = tdef?.fields.find((x) => x.name === name);
  const v = e.fields[name];
  if (!f) {
    ctx.warnings.push({ code: 'field_unknown', message: `Type "${e.type}" has no field "${name}"` });
    return '';
  }
  if (v === undefined || v === null || v === '') return '';
  switch (f.type) {
    case 'money': return escHtml(formatMoney(Number(v), currencyOf(ctx.data.settings), L));
    case 'number': return escHtml(new Intl.NumberFormat(L).format(Number(v)));
    case 'bool': return v ? '✓' : '';
    case 'date': return escHtml(formatDate(String(v), L));
    case 'select': return escHtml(pick(f.options?.find((o) => o.slug === v)?.name, L, lc(ctx)) || String(v));
    case 'image': return /^\/media\//.test(String(v)) ? imgHtml(ctx, [{ name: 'src', value: String(v) }, { name: 'alt', value: getAttr(el, 'alt') ?? e.title }, { name: 'sizes', value: getAttr(el, 'sizes') ?? '' }]) : '';
    case 'url': return escHtml(String(v));
    case 'richtext': { // sanitized when the entry is saved
      if (depth >= 6) return '';
      // Written by hand, so {braces} are text there, and the entry cannot print its own text inside itself.
      const prev = { entry: ctx.entry, cardEntry: ctx.cardEntry };
      ctx.entry = ctx.cardEntry = undefined;
      const html = expandHtml(String(v), ctx, depth + 1);
      Object.assign(ctx, prev);
      return html;
    }
    case 'ref': return refTargets(ctx.data.entries, f.to!, v, L).map((x) => {
      const href = ctx.inLink ? undefined : ctx.table.pathOf('entry', x.id);
      return href ? `<a href="${escAttr(href)}">${escHtml(x.title)}</a>` : escHtml(x.title);
    }).join(listSign(L));
    default: return escHtml(String(v));
  }
}

function listHtml(ctx: RenderCtx, el: Node, depth: number): string {
  const type = getAttr(el, 'of') ?? '';
  const tdef = ctx.data.types.get(type);
  if (!tdef) {
    ctx.warnings.push({ code: 'type_unknown', message: `<kz-slot name="list" of="${type}">: no item type "${type}"` });
    return '';
  }
  const limit = Number(getAttr(el, 'limit') ?? 0) || undefined;
  let items = listEntries(ctx, type, { where: getAttr(el, 'where'), sort: getAttr(el, 'sort'), limit });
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
  const cardName = getAttr(el, 'card') ?? tdef.card;
  const card = cardName ? ctx.data.components.get(cardName) : undefined;
  if (cardName && !card) ctx.warnings.push({ code: 'component_missing', message: `No component "${cardName}" (card of ${type})` });
  const cls = getAttr(el, 'class') ?? (card ? `kz-grid cols-${Number(getAttr(el, 'cols') ?? 3)}` : 'kz-price-list');
  const wrap = card ? 'div' : 'ul';
  for (const n of [getAttr(el, 'price'), getAttr(el, 'desc')]) if (n && !['title', 'slug', 'date'].includes(n) && !tdef.fields.some((f) => f.name === n)) ctx.warnings.push({ code: 'field_unknown', message: `<kz-slot name="list" of="${type}">: type "${type}" has no field "${n}"` });
  const parts = items.map((e) => {
    if (card) {
      const prev = ctx.cardEntry;
      ctx.cardEntry = e;
      const html = expandHtml(card.html, ctx, depth + 1);
      ctx.cardEntry = prev;
      return html;
    }
    const href = ctx.table.pathOf('entry', e.id);
    const priceName = getAttr(el, 'price') ?? (tdef.fields.find((f) => f.type === 'money') ?? tdef.fields.find((f) => f.name === 'price'))?.name;
    const priceText = priceName ? fieldText(ctx, e, priceName) : '';
    const price = priceText ? `<span class="kz-amount">${escHtml(priceText)}</span>` : '';
    const descName = getAttr(el, 'desc');
    const descText = descName ? fieldText(ctx, e, descName) : '';
    const title = href ? `<a href="${escAttr(href)}">${escHtml(e.title)}</a>` : escHtml(e.title);
    return `<li class="kz-price-row"><span>${title}${descText ? `<small>${escHtml(descText)}</small>` : ''}</span>${price}</li>`;
  });
  return `<${wrap} class="${escAttr(cls)}">${parts.join('')}</${wrap}>${nav}`;
}

/** Links to the other pages of a list: previous, first, neighbours, last, next. */
function pagesHtml(ctx: RenderCtx, base: string, page: number, pages: number): string {
  if (pages < 2 || page > pages) return '';
  const L = ctx.locale;
  const href = (n: number) => escAttr(pagedPath(base, n));
  const near = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages);
  const li = near.map((n, i) => (i && n - near[i - 1]! > 1 ? '<li aria-hidden="true">…</li>' : '')
    + (n === page ? `<li><span aria-current="page">${n}</span></li>` : `<li><a href="${href(n)}" aria-label="${escAttr(t(L, 'page_n', { n }))}">${n}</a></li>`));
  if (page > 1) li.unshift(`<li><a href="${href(page - 1)}" rel="prev">${escHtml(t(L, 'page_prev'))}</a></li>`);
  if (page < pages) li.push(`<li><a href="${href(page + 1)}" rel="next">${escHtml(t(L, 'page_next'))}</a></li>`);
  return `<nav class="kz-pages" aria-label="${escAttr(t(L, 'pages'))}"><ul>${li.join('')}</ul></nav>`;
}

export const SLOT_DOCS = [
  { name: 'list', desc: 'Entries of an item type. Without card: a dotted price list (title … price: the field named by price=, else the first money field, else one named "price", also a text like "$55 & up"). With card: that component per entry.', attrs: { of: 'item type id (required)', where: '"field=value; field!=value"; a ref field matches the slug or id of its target; "{id}", "{slug}" or "{field}" as value is the one of the entry whose page or card it is on: on a category page "categories={id}", under an article "categories={categories}; id!={id}"', sort: '"order" | "title" | "-date" | field name (default: type.sort)', limit: 'max entries', 'per-page': 'entries per page; further pages are at <path>/page/2 with links under the list', card: 'component name (default: type.card)', cols: 'grid columns with a card (default 3)', price: 'field shown on the right of the price list (any type)', desc: 'field shown as a small line under the title' } },
  { name: 'breadcrumb', desc: 'Breadcrumb of the current page.', attrs: {} },
  { name: 'contact', desc: 'Address, phone, email list from site.business.', attrs: {} },
  { name: 'hours', desc: 'Table of business.hours, day names and clock in the page language.', attrs: {} },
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
    case 'breadcrumb': return breadcrumbHtml(ctx);
    case 'contact': return contactHtml(ctx);
    case 'hours': return hoursHtml(ctx);
    case 'languages': return languagesHtml(ctx);
    case 'year': return String(ctx.now.getUTCFullYear());
    case 'map': {
      const mode = getAttr(el, 'mode') ?? (b.mapEmbed ? 'embed' : 'link');
      if (mode === 'link') {
        const addr = addressLine(ctx);
        const q = b.geo ? `${b.geo.lat},${b.geo.lng}` : [ctx.data.settings.name, addr].filter(Boolean).join(', ');
        const href = b.directionsUrl ?? (addr || b.geo ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : '');
        if (!href) return '';
        return `<div class="kz-map-link">${icon('map-pin')}<div class="kz-stack">${addr ? `<span>${escHtml(addr)}</span>` : ''}<a class="kz-btn ghost" href="${escAttr(href)}" rel="noopener">${escHtml(t(ctx.locale, 'directions'))}</a></div></div>`;
      }
      if (!b.mapEmbed) return '';
      const ratio = /^\d{1,2}x\d{1,2}$/.test(getAttr(el, 'ratio') ?? '') ? getAttr(el, 'ratio') : '16x9';
      return `<div class="kz-media ratio-${ratio}"><iframe src="${escAttr(b.mapEmbed)}" title="${escAttr(t(ctx.locale, 'map_of', { name: ctx.data.settings.name }))}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe></div>`;
    }
    case 'business': {
      const field = getAttr(el, 'field') ?? '';
      if (field === 'name') return escHtml(ctx.data.settings.name);
      if (field === 'phone') return escHtml(b.phoneDisplay ?? b.phone ?? '');
      if (field === 'phone-link') return b.phone ? `<a href="${telHref(b.phone)}">${escHtml(b.phoneDisplay ?? b.phone)}</a>` : '';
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
    const loc = p.sourceCodeLocation;
    const inner = loc.endTag ? html.slice(loc.startTag.endOffset, loc.endTag.startOffset) : '';
    const cls = ['kz-tab-panel', getAttr(p, 'class')].filter(Boolean).join(' ');
    chips.push(`<a class="kz-tab" href="#${escAttr(id)}" data-kz-tab="${i + 1}">${escHtml(name)}</a>`);
    bodies.push(`<div class="${escAttr(cls)}" id="${escAttr(id)}" data-kz-panel="${i + 1}" tabindex="-1">${expandHtml(inner, ctx, depth + 1)}</div>`);
  });
  const allChip = all ? `<a class="kz-tab" href="#${escAttr(setId)}-all" data-kz-tab="all">${escHtml(all)}</a>` : '';
  const allAnchor = all ? `<span class="kz-tab-all" id="${escAttr(setId)}-all"></span>` : '';
  const def = getAttr(el, 'default') === 'all' && all ? ' data-kz-default="all"' : '';
  const cls = ['kz-tabset', getAttr(el, 'class')].filter(Boolean).join(' ');
  return `<div class="${escAttr(cls)}" id="${escAttr(setId)}"${def} data-kz-tabs>${allAnchor}<nav class="kz-tab-list"${label ? ` aria-label="${escAttr(label)}"` : ''}>${allChip}${chips.join('')}</nav>${bodies.join('')}</div>`;
}

/** <kz-link class="kz-card">…</kz-link> → <a href="(entry URL)" class="kz-card">…</a> inside entry cards and templates. */
function linkHtml(ctx: RenderCtx, el: Node, html: string, depth: number): string {
  const loc = el.sourceCodeLocation;
  const inner = loc.endTag ? html.slice(loc.startTag.endOffset, loc.endTag.startOffset) : '';
  const e = ctx.cardEntry ?? ctx.entry;
  const field = getAttr(el, 'field');
  let href = e ? ctx.table.pathOf('entry', e.id) : undefined;
  if (e && field) {
    const v = e.fields[field];
    href = typeof v === 'string' && /^(https?:\/\/|\/(?!\/)|tel:|mailto:)/.test(v) ? v : undefined;
  }
  const cls = getAttr(el, 'class');
  const outer = ctx.inLink;
  ctx.inLink = outer || !!href;
  const body = expandHtml(inner, ctx, depth + 1);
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

/** Expand render-time tags in an HTML fragment. Pure and synchronous (runs the same on every runtime). */
export function expandHtml(html: string, ctx: RenderCtx, depth = 0): string {
  const frag = parse(html);
  const tasks: { start: number; end: number; el?: Node; make: () => string }[] = [];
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
          return expandHtml(c.html, ctx, depth + 1);
        } });
      } else if (tag === 'kz-slot') {
        tasks.push({ ...whole, make: () => (depth >= 6 ? '' : slotHtml(ctx, el, depth)) });
      } else if (tag === 'kz-field') {
        tasks.push({ ...whole, make: () => fieldHtml(ctx, el, depth) });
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
        tasks.push({ ...whole, make: () => (tag === 'img' ? imgHtml : videoHtml)(ctx, attrs) });
      } else {
        const bindEntry = ctx.cardEntry ?? ctx.entry;
        const attrsHtml = (list: { name: string; value: string }[]) => list.map((a) => ` ${a.name}="${escAttr(a.value)}"`).join('');
        const boxed = tag === 'table' && loc.endTag && needsScrollBox(ctx, el);
        if (boxed) tasks.push({ start: loc.startOffset, end: loc.startOffset, make: () => `<div class="kz-table-wrap"${attrsHtml(scrollBox(ctx, el))}>` });
        if (loc.startTag) {
          const st = loc.startTag;
          let attrs = bindEntry && boundAttrs(ctx, el, bindEntry);
          if (hasClass(el, 'kz-table-wrap')) {
            const has: { name: string }[] = attrs ?? el.attrs;
            attrs = [...(attrs ?? el.attrs), ...scrollBox(ctx, el).filter((a) => !has.some((x) => x.name === a.name))];
          }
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
