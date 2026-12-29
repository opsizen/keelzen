// Render ONE path of a site view into a full HTML document: SEO head + JSON-LD, chrome, sections. Pure and synchronous.
import { absUrl, escAttr, escHtml, prune } from '../core/util.js';
import { cssForStyleTag } from '../core/html/safe.js';
import { baseCss, baseCssFor, classesInHtml } from '../core/css.js';
import { fontPlan } from '../core/fonts.js';
import { fewestOpenRows } from '../core/hours.js';
import { mediaCss, mediaSrc } from '../core/media.js';
import { iconLinks } from '../core/site-icon.js';
import { scriptsFor, scriptUrl } from '../core/scripts.js';
import { firstFiles } from '../core/site-fonts.js';
import { tokensCss } from '../core/tokens.js';
import { isRightToLeft, onPage as t, pick, textFor } from '../i18n/index.js';
import { currencyOf, type Entry, type Localized, type Page } from '../core/schema.js';
import type { ShopView } from '../core/shop.js';
import type { SiteData } from '../core/site.js';
import { askedAs, buildUrlTable, isNotFoundPage, localePrefix, normPath, pagedPath, parsePaged, readablePath, writtenPath, type Route, type UrlTable } from '../core/urls.js';
import { articleMeta, articleOf, blogPostingLd, categoriesAbove, feedOf, feedTitle, feedXml, summaryOf } from './blog.js';
import { announcementHtml, dockHtml, footerHtml, headerHtml } from './chrome.js';
import { addressLine, breadcrumbHtml, componentHtml, expandHtml, type Crumb, type RenderCtx, type Warning } from './expand.js';
import { productLd } from './product.js';
import { sharePicture, shareTags, type SharePicture } from './share.js';
import { SITE_JS_PATH } from './assets.js';
import { motionHtml } from './motion.js';
import { videoLd } from './video.js';
import { motionCss } from '../core/motion.js';
import { verificationTags } from '../core/verification.js';

export interface RenderOpts {
  /** Absolute origin for canonical URLs and JSON-LD ("https://example.com"). */
  origin: string;
  canTransform: boolean;
  /** Pictures by their hash that have no smaller sizes all the same. */
  unsized?: ReadonlySet<string>;
  now: Date;
  /** Draft preview: noindex, drafts visible. */
  preview?: boolean;
  /** ?sent=<form>: no-JS form posts before the #kz-sent-<form> redirect (old links keep working). */
  sent?: string;
  /** What the products cost now, which no snapshot knows. Without it the slots for products stay empty. */
  shop?: ShopView;
  /** false: without the styles in its head, for whoever reads what the page says. They are most of its letters. */
  styles?: boolean;
}

export type RenderResult =
  /** `pages`: how many pages the lists on it have (1 without paging). `typed`: RenderCtx.typed. `own`: its own address, where it is shown at another one (UrlTable.backAt). `sells`: it shows a product, so it changes with RenderOpts.shop. */
  | { type: 'page'; status: 200 | 404 | 410; html: string; warnings: Warning[]; typed?: RenderCtx['typed']; route: Route | null; pages: number; own?: string; sells: boolean }
  /** A feed. */
  | { type: 'file'; status: 200; body: string; contentType: string }
  /** What stood behind the "?" of the request goes along, which whoever answers it adds. */
  | { type: 'redirect'; status: number; location: string };

const cssCache = new WeakMap<SiteData, { head: string; own: string; preload: string[] }>();
/** Token variables + @font-face rules and the stylesheet of a site (the parts of the inline CSS that do not depend on the page). The pages of a purchase take the first part (http/shop-page.ts). */
export function siteHeadCss(d: SiteData): { head: string; own: string; preload: string[] } {
  let c = cssCache.get(d);
  if (!c) {
    const fp = fontPlan(d.tokens, d.fonts);
    c = { head: tokensCss(d.tokens, d.fonts) + fp.css, own: d.settings.css ? '\n' + mediaCss(d, d.settings.css) : '', preload: fp.preload };
    cssCache.set(d, c);
  }
  return c;
}

/** Full inline CSS: tokens, fonts, base CSS (pruned to the classes in `pageHtml` when given, and turned for a page that is read from right to left) and the site stylesheet. */
export function siteCss(d: SiteData, pageHtml?: string, rightToLeft?: boolean): { css: string; preload: string[] } {
  const h = siteHeadCss(d);
  const base = pageHtml === undefined ? baseCss() : baseCssFor(classesInHtml(pageHtml), rightToLeft);
  return { css: h.head + base + motionCss(pageHtml, !!d.settings.pageTransitions) + h.own, preload: h.preload };
}

/** What is written in the first view of a page, about: the start of its text, and its first heading. */
function firstView(body: string): { heading: string; text: string } {
  const plain = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  return { heading: plain(/<h1[\s>][\s\S]*?<\/h1>|<h2[\s>][\s\S]*?<\/h2>/.exec(body)?.[0] ?? ''), text: plain(body.slice(0, 40_000)).slice(0, 1000) };
}

const tableCache = new WeakMap<SiteData, { live?: UrlTable; drafts?: UrlTable }>();
export function urlTableOf(d: SiteData, drafts = false): UrlTable {
  const kept = tableCache.get(d) ?? {}, which = drafts ? 'drafts' : 'live';
  if (kept[which]) return kept[which];
  const table = (kept[which] = buildUrlTable(d, { drafts }));
  table.pagesOf = (r) => pageCount(d, table, r);
  tableCache.set(d, kept);
  return table;
}

const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
const DAY_URL: Record<string, string> = { Mo: 'Monday', Tu: 'Tuesday', We: 'Wednesday', Th: 'Thursday', Fr: 'Friday', Sa: 'Saturday', Su: 'Sunday' };

const pricedCache = new WeakMap<SiteData, boolean>();
/** Whether a price is on the site: in a money field of a published entry, or written with <kz-money>. */
function hasPrices(d: SiteData): boolean {
  let priced = pricedCache.get(d);
  if (priced === undefined) {
    const written = (html: unknown) => typeof html === 'string' && /<kz-money[^>]*\svalue\s*=\s*["']?[\d.]/i.test(html);
    const inEntry = (e: Entry) => Object.entries(e.fields).some(([name, v]) => written(v) || (typeof v === 'number' && d.types.get(e.type)?.fields.some((f) => f.name === name && f.type === 'money')));
    priced = d.entries.some((e) => e.status === 'published' && inEntry(e)) || [...d.sections.values(), ...[...d.components.values()].map((c) => c.html)].some(written);
    pricedCache.set(d, priced);
  }
  return priced;
}

export function businessLd(d: SiteData, origin: string, locale: string) {
  const s = d.settings;
  const b = s.business;
  const a = b.address;
  return prune({
    '@context': 'https://schema.org',
    '@type': b.type || 'LocalBusiness',
    '@id': origin + '/#business',
    name: s.name,
    legalName: b.legalName,
    description: pick(s.description, locale, s) || undefined,
    url: origin + '/',
    logo: absUrl(origin, mediaSrc(d, s.logo.src ?? '')),
    image: absUrl(origin, mediaSrc(d, s.seo.image ?? s.logo.src ?? '')),
    telephone: b.phone,
    email: b.email,
    priceRange: b.priceRange,
    currenciesAccepted: s.currency ?? (hasPrices(d) ? currencyOf(s) : undefined),
    address: a ? prune({ '@type': 'PostalAddress', streetAddress: a.street, addressLocality: a.locality, addressRegion: a.region, postalCode: a.postalCode, addressCountry: a.country }) : undefined,
    geo: b.geo ? { '@type': 'GeoCoordinates', latitude: b.geo.lat, longitude: b.geo.lng } : undefined,
    openingHoursSpecification: fewestOpenRows(b).map((h) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: h.days.map((x) => `https://schema.org/${DAY_URL[x]}`), opens: h.opens, closes: h.closes })),
    sameAs: b.sameAs,
  });
}

function crumbsFor(d: SiteData, table: UrlTable, route: Route): Crumb[] {
  const L = route.locale;
  const homePath = L === d.settings.defaultLocale ? '/' : table.route(`/${L}`) ? `/${L}` : '/';
  const out: Crumb[] = [{ name: t(L, 'home'), path: homePath }];
  if (route.path === homePath) return out;
  if (route.kind === 'page') {
    const byId = new Map(d.pages.map((p) => [p.id, p]));
    const chain: Page[] = [];
    let p = byId.get(route.id);
    for (let i = 0; p && i < 8; i++) {
      chain.unshift(p);
      p = p.parent ? byId.get(p.parent) : undefined;
    }
    for (const c of chain) {
      const path = table.pathOf('page', c.id);
      if (path && path !== homePath) out.push({ name: c.navTitle ?? c.title, path });
    }
  } else {
    const blog = feedOf(d, table, route)?.page;
    if (blog && blog.path !== homePath) out.push({ name: d.pages.find((p) => p.id === blog.id)?.navTitle ?? blog.title, path: blog.path });
    for (const c of categoriesAbove(d, table, d.entries.find((e) => e.id === route.id)!)) out.push({ name: c.title, path: table.pathOf('entry', c.id)! });
    out.push({ name: route.title, path: route.path });
  }
  return out;
}

function sectionsHtml(ctx: RenderCtx, ids: string[]): string {
  const parts: string[] = [];
  for (const id of ids) {
    const src = ctx.data.sections.get(id);
    if (src === undefined) {
      ctx.warnings.push({ code: 'section_missing', message: `No section "${id}"`, section: id });
      continue;
    }
    const before = ctx.warnings.length;
    parts.push(expandHtml(src, ctx));
    for (const w of ctx.warnings.slice(before)) w.section = id;
    ctx.below = true;
  }
  return parts.join('\n');
}

function entryMain(ctx: RenderCtx, e: Entry): string {
  const tdef = ctx.data.types.get(e.type);
  const tpl = tdef?.template ? ctx.data.components.get(tdef.template) : undefined;
  if (tdef?.template && !tpl) ctx.warnings.push({ code: 'component_missing', message: `No component "${tdef.template}" (template of ${e.type})` });
  ctx.shared = {};
  const head = tpl ? componentHtml(ctx, tpl) : `<section class="kz-section tight"><div class="kz-container kz-stack">${breadcrumbHtml(ctx)}<h1>${escHtml(e.title)}</h1></div></section>`;
  ctx.shared = undefined;
  ctx.below = true;
  return head + sectionsHtml(ctx, e.sections);
}

export function documentHtml(ctx: RenderCtx, o: { title: string; description: string; canonical: string; noindex: boolean; main: string; picture?: SharePicture; jsonld: unknown[]; origin: string; article?: [string, string][]; feed?: { href: string; title: string }; home?: boolean; styles?: boolean }): string {
  const d = ctx.data;
  const s = d.settings;
  const L = ctx.locale, rightToLeft = isRightToLeft(L);
  const dock = dockHtml(ctx);
  const body = [
    `<a class="kz-skip" href="#main">${escHtml(t(L, 'skip_to_content'))}</a>`,
    announcementHtml(ctx),
    headerHtml(ctx),
    `<main id="main">${motionHtml(ctx, o.main)}</main>`,
    footerHtml(ctx),
    dock,
    ...(ctx.overlays?.values() ?? []),
  ].filter(Boolean).join('\n');
  const styles = o.styles !== false, css = styles ? siteCss(d, body + (dock ? ' class="has-dock"' : ''), rightToLeft) : { css: '', preload: [] };
  if (styles && ctx.css?.size) css.css += '\n' + [...ctx.css].join('\n');
  // Page 2 of a list in one language is not the translation of page 2 in another.
  const alts = ctx.route && ctx.page === 1 ? ctx.table.alternates(ctx.route) : [];
  const head: string[] = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escHtml(o.title)}</title>`,
    o.description ? `<meta name="description" content="${escAttr(o.description)}">` : '',
    o.noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${escAttr(o.canonical)}">`,
    ...(alts.length > 1 && !o.noindex ? [...alts.map((r) => `<link rel="alternate" hreflang="${escAttr(r.locale)}" href="${escAttr(o.origin + ctx.table.href(r.path))}">`), `<link rel="alternate" hreflang="x-default" href="${escAttr(o.origin + ctx.table.href(alts[0]!.path))}">`] : []),
    o.feed ? `<link rel="alternate" type="application/rss+xml" title="${escAttr(o.feed.title)}" href="${escAttr(o.feed.href)}">` : '',
    ...(o.home ? verificationTags(s.seo.verification) : []),
    `<meta property="og:type" content="${o.article ? 'article' : 'website'}">`,
    ...(o.article ?? []).map(([p, v]) => `<meta property="${p}" content="${escAttr(v)}">`),
    `<meta property="og:title" content="${escAttr(o.title)}">`,
    o.description ? `<meta property="og:description" content="${escAttr(o.description)}">` : '',
    `<meta property="og:url" content="${escAttr(o.canonical)}">`,
    `<meta property="og:site_name" content="${escAttr(s.name)}">`,
    `<meta property="og:locale" content="${escAttr(L.replace('-', '_'))}">`,
    ...shareTags(o.picture),
    `<meta name="theme-color" content="${escAttr(d.tokens.colors.surface)}">`,
    ...iconLinks(d),
    ...[...css.preload.map((f) => `/_kz/fonts/${f}`), ...(styles && d.fonts.size ? firstFiles(d.tokens, d.fonts, firstView(body)) : [])].map((href) => `<link rel="preload" href="${href}" as="font" type="font/woff2" crossorigin>`),
    `<style>${cssForStyleTag(css.css)}</style>`,
    ...o.jsonld.map(ld),
    ...[SITE_JS_PATH, ...(ctx.js ?? [])].map((src) => `<script src="${src}" defer></script>`),
    ...scriptsFor(d, body).map(([id, s]) => `<script src="${scriptUrl(id, s)}" defer></script>`),
  ].filter(Boolean);
  return `<!doctype html>\n<html lang="${escAttr(L)}"${rightToLeft ? ' dir="rtl"' : ''}>\n<head>\n${head.join('\n')}\n</head>\n<body${dock ? ' class="has-dock"' : ''}>\n${body}\n</body>\n</html>\n`;
}

/** <title> of a page without one of its own. One pass with a function: the texts may hold "%site", "$$" or "$&" themselves. */
const titleFrom = (template: string, title: string, site: string) => template.replace(/%site|%s/g, (m) => (m === '%site' ? site : title));

function newCtx(d: SiteData, table: UrlTable, route: Route | null, locale: string, opts: RenderOpts, pagePath: string, page = 1): RenderCtx {
  return { data: d, table, route, locale, page, canTransform: opts.canTransform, unsized: opts.unsized, crumbs: route ? crumbsFor(d, table, route) : [], imgSeen: 0, formSeen: 0, tabSeen: 0, faqs: [], warnings: [], pagePath, now: opts.now, sent: opts.sent, shop: opts.shop };
}

/** What the search knows of a page or an entry (search-index.ts): all between header and footer but for the breadcrumb, and of a list its first page. */
export function contentHtml(d: SiteData, table: UrlTable, x: Page | Entry, now: Date): string {
  const ctx: RenderCtx = { ...newCtx(d, table, null, x.locale, { origin: '', canTransform: false, now }, '/'), forSearch: true };
  if (!('type' in x)) return sectionsHtml(ctx, x.sections);
  ctx.entry = x;
  return entryMain(ctx, x);
}

const pageCounts = new WeakMap<UrlTable, Map<string, number>>();
/** How many pages the lists of a route have: 1 without paging. Known from the last time the route was rendered. */
function pageCount(d: SiteData, table: UrlTable, route: Route): number {
  const counts = pageCounts.get(table) ?? new Map<string, number>();
  if (!counts.has(route.path)) {
    pageCounts.set(table, counts.set(route.path, Infinity)); // for a part of this page that asks while it is rendered
    renderRoute(d, table, route, { origin: '', canTransform: false, now: new Date(0) });
  }
  return counts.get(route.path)!;
}

/** Render a route of the view; `page`: which page of its lists. */
export function renderRoute(d: SiteData, table: UrlTable, route: Route, opts: RenderOpts, page = 1): RenderResult & { type: 'page' } {
  const s = d.settings;
  const url = opts.origin + table.href(route.path);
  const path = pagedPath(route.path, page);
  const ctx = newCtx(d, table, route, route.locale, opts, path, page);
  let main: string;
  let seo: Page['seo'];
  let title: string;
  let summary: string | undefined;
  let article: { entry: Entry; parts: ReturnType<typeof articleOf> } | undefined;
  if (route.kind === 'page') {
    const p = d.pages.find((x) => x.id === route.id)!;
    main = sectionsHtml(ctx, p.sections);
    seo = p.seo;
    title = p.title;
  } else {
    const e = d.entries.find((x) => x.id === route.id)!;
    ctx.entry = e;
    main = entryMain(ctx, e);
    seo = e.seo;
    title = e.title;
    const type = d.types.get(e.type)!;
    if (type.kind) summary = summaryOf(type, e, ctx.texts);
    if (type.kind === 'article') article = { entry: e, parts: articleOf(d, e) };
  }
  const pages = ctx.pages ?? 1;
  let counts = pageCounts.get(table);
  if (!counts) pageCounts.set(table, (counts = new Map()));
  counts.set(route.path, pages);
  const isHome = route.path === '/' || route.path === `/${route.locale}`;
  const fullTitle = seo.title ?? (isHome && route.kind === 'page' ? (title === s.name ? s.name : `${s.name} | ${title}`) : titleFrom(s.seo.titleTemplate, title, s.name));
  // Before the header is rendered: its logo is no picture of the page.
  const picture = sharePicture(ctx, opts.origin, [seo.image, article?.parts.cover, s.seo.image]);
  const description = seo.description ?? summary ?? pick(s.description, route.locale, s);
  const jsonld: unknown[] = [businessLd(d, opts.origin, route.locale)];
  if (isHome) jsonld.push({ '@context': 'https://schema.org', '@type': 'WebSite', name: s.name, url, inLanguage: route.locale });
  if (ctx.crumbs.length >= 2) jsonld.push({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: ctx.crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: opts.origin + table.href(c.path) })) });
  if (ctx.faqs.length) jsonld.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: ctx.faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) });
  for (const v of ctx.videos ?? []) jsonld.push(videoLd(v, opts.origin));
  for (const p of ctx.products?.values() ?? []) jsonld.push(productLd(ctx, p, url));
  if (article) {
    // Search engines read an SVG too, so an article keeps its own cover here.
    const image = absUrl(opts.origin, mediaSrc(d, seo.image ?? article.parts.cover ?? '')) ?? picture?.url;
    jsonld.push(blogPostingLd(d, table, article.entry, article.parts, { origin: opts.origin, url, image, description }));
  }
  for (const block of seo.schema ?? []) jsonld.push({ '@context': 'https://schema.org', ...block });
  const feed = feedOf(d, table, route);
  const html = documentHtml(ctx, {
    title: page === 1 ? fullTitle : `${fullTitle} – ${t(route.locale, 'page_n', { n: page })}`, description,
    canonical: absUrl(opts.origin, table.href((page === 1 && seo.canonical) || path))!,
    noindex: !!(opts.preview || seo.noindex || s.seo.noindex), main, picture, jsonld, origin: opts.origin, home: isHome, styles: opts.styles,
    article: article && articleMeta(d, table, article.parts, opts.origin),
    feed: feed && { href: opts.origin + table.href(feed.path), title: feedTitle(d, feed) },
  });
  return { type: 'page', status: 200, html, warnings: ctx.warnings, typed: ctx.typed, route, pages, sells: !!ctx.products };
}

/** The page of the site that stands at wrong addresses in a language (settings.notFoundPage), if there is one. */
export const notFoundPage = (d: SiteData, locale: string, drafts = false): Page | undefined => d.pages.find((p) => p.locale === locale && isNotFoundPage(d.settings, p) && (drafts || p.status === 'published'));

/**
 * 404 page in the locale of the path prefix: the page that the site has for it, else a title, a text and a button, with the site's own texts (settings.notFound) or the
 * standard ones. What is gone for good (410) says so in texts of its own (settings.gone), above the page of the site in a line.
 */
export function renderNotFound(d: SiteData, table: UrlTable, path: string, opts: RenderOpts, status: 404 | 410 = 404): RenderResult & { type: 'page' } {
  const s = d.settings;
  const seg = normPath(path).split('/')[1] ?? '';
  const locale = s.locales.includes(seg) ? seg : s.defaultLocale;
  const ctx = newCtx(d, table, null, locale, opts, path);
  const show = (title: string, main: string): RenderResult & { type: 'page' } => ({ type: 'page', status, html: documentHtml(ctx, { title, description: '', canonical: opts.origin + path, noindex: true, main, jsonld: [], origin: opts.origin, styles: opts.styles }), warnings: ctx.warnings, typed: ctx.typed, route: null, pages: 1, sells: !!ctx.products });
  const gone = status === 410, [own, standard] = gone ? [s.gone, 'gone'] : [s.notFound, 'not_found'], said = (text: Localized | undefined, or: string) => textFor(text, locale).trim() || t(locale, or);
  const title = said(own?.title, `${standard}.title`), text = said(own?.text, `${standard}.body`), page = notFoundPage(d, locale, opts.preview);
  if (page) return show(gone ? `${title} | ${s.name}` : page.seo.title ?? titleFrom(s.seo.titleTemplate, page.title, s.name), (gone ? `<div class="kz-announce"><strong>${escHtml(title)}</strong> ${escHtml(text)}</div>` : '') + sectionsHtml(ctx, page.sections));
  const home = locale === s.defaultLocale ? '/' : `/${locale}`;
  return show(`${title} | ${s.name}`, `<section class="kz-section"><div class="kz-container narrow kz-stack text-center items-center"><h1>${escHtml(title)}</h1><p class="kz-lead">${escHtml(text)}</p><a class="kz-btn primary" href="${escAttr(table.href(home))}">${escHtml(said(s.notFound?.button, 'not_found.back'))}</a></div></section>`);
}

/** Every page of a view as visitors get it: each route with the further pages of its lists, and the page for wrong addresses in each language. */
export function* everyPage(d: SiteData, opts: RenderOpts): Generator<RenderResult & { type: 'page' }> {
  const table = urlTableOf(d);
  for (const route of table.routes()) for (let n = 1, of = 1; n <= of; n++) {
    const res = renderRoute(d, table, route, opts, n);
    of = res.pages;
    yield res;
  }
  for (const L of d.settings.locales) yield renderNotFound(d, table, `${localePrefix(L, d.settings.defaultLocale)}/404`, opts);
}

/**
 * Resolve and render a request path: route, further page of a list or feed → 200, or 301 to the way the site writes its address; a redirect, or an address that stands
 * for one page (UrlTable.near) → where it leads, or the page itself (UrlTable.backAt), or 410 when the redirect says that the address is gone; else 404. `rawPath` can also
 * be a short address, "/?p=14907".
 */
export function renderPath(d: SiteData, rawPath: string, opts: RenderOpts): RenderResult {
  const table = urlTableOf(d, !!opts.preview);
  const path = readablePath(rawPath);
  if (!table.shortIn(rawPath) && table.has(path)) {
    const route = table.route(path), feed = route ? undefined : table.feeds.get(path), own = writtenPath(path);
    // With a slash at its end and without, an address shows the same page, whose canonical link has the form of the site. Many a former website led one of the two to the other,
    // which browsers keep for good: led back from there, they would go in a circle.
    if (!(feed || path === '/' ? [own] : [own, `${own}/`]).some((x) => askedAs(rawPath, x))) return { type: 'redirect', status: 301, location: table.href(path) };
    if (feed) return { type: 'file', status: 200, body: feedXml(d, table, feed, opts.origin), contentType: 'application/rss+xml; charset=utf-8' };
    const { base, n } = (!route && parsePaged(path)) || { base: path, n: 1 };
    return renderRoute(d, table, table.route(base)!, opts, n);
  }
  const hop = table.redirectOf(rawPath), back = hop?.to === undefined ? undefined : table.backAt(rawPath, hop.to);
  if (back) return { ...renderRoute(d, table, back, opts), own: hop!.to! };
  if (hop?.to !== undefined) return { type: 'redirect', status: hop.code, location: hop.to };
  return renderNotFound(d, table, path, opts, hop ? 410 : 404);
}

export { addressLine };
