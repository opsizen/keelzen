// Render ONE path of a site view into a full HTML document: SEO head + JSON-LD, chrome, sections. Pure and synchronous.
import { absUrl, escAttr, escHtml, prune } from '../core/util.js';
import { cssForStyleTag } from '../core/html/safe.js';
import { baseCss, baseCssFor, classesInHtml } from '../core/css.js';
import { fontPlan } from '../core/fonts.js';
import { openRows } from '../core/hours.js';
import { mediaCss, mediaSrc } from '../core/media.js';
import { iconLinks } from '../core/site-icon.js';
import { scriptsFor, scriptUrl } from '../core/scripts.js';
import { firstFiles } from '../core/site-fonts.js';
import { tokensCss } from '../core/tokens.js';
import { pick, t, textFor } from '../i18n/index.js';
import { currencyOf, type Entry, type Page } from '../core/schema.js';
import type { SiteData } from '../core/site.js';
import { buildUrlTable, normPath, pagedPath, parsePaged, type Route, type UrlTable } from '../core/urls.js';
import { articleMeta, articleOf, blogPostingLd, feedOf, feedTitle, feedXml, summaryOf } from './blog.js';
import { announcementHtml, dockHtml, footerHtml, headerHtml } from './chrome.js';
import { addressLine, breadcrumbHtml, expandHtml, type Crumb, type RenderCtx, type Warning } from './expand.js';
import { sharePicture, shareTags, type SharePicture } from './share.js';
import { SITE_JS_PATH } from './assets.js';
import { motionHtml } from './motion.js';
import { videoLd } from './video.js';
import { motionCss } from '../core/motion.js';

export interface RenderOpts {
  /** Absolute origin for canonical URLs and JSON-LD ("https://example.com"). */
  origin: string;
  canTransform: boolean;
  now: Date;
  /** Draft preview: noindex, drafts visible. */
  preview?: boolean;
  /** ?sent=<form>: no-JS form posts before the #kz-sent-<form> redirect (old links keep working). */
  sent?: string;
}

export type RenderResult =
  /** `pages`: how many pages the lists on it have (1 without paging). */
  | { type: 'page'; status: 200 | 404; html: string; warnings: Warning[]; route: Route | null; pages: number }
  /** A feed. */
  | { type: 'file'; status: 200; body: string; contentType: string }
  |{ type: 'redirect'; status: number; location: string };

const cssCache = new WeakMap<SiteData, { head: string; own: string; preload: string[] }>();
/** Token variables + @font-face rules and the stylesheet of a site (the parts of the inline CSS that do not depend on the page). */
function siteHeadCss(d: SiteData): { head: string; own: string; preload: string[] } {
  let c = cssCache.get(d);
  if (!c) {
    const fp = fontPlan(d.tokens, d.fonts);
    c = { head: tokensCss(d.tokens, d.fonts) + fp.css, own: d.settings.css ? '\n' + mediaCss(d, d.settings.css) : '', preload: fp.preload };
    cssCache.set(d, c);
  }
  return c;
}

/** Full inline CSS: tokens, fonts, base CSS (pruned to the classes in `pageHtml` when given) and the site stylesheet. */
export function siteCss(d: SiteData, pageHtml?: string): { css: string; preload: string[] } {
  const h = siteHeadCss(d);
  const base = pageHtml === undefined ? baseCss() : baseCssFor(classesInHtml(pageHtml));
  return { css: h.head + base + motionCss(pageHtml, !!d.settings.pageTransitions) + h.own, preload: h.preload };
}

/** What is written in the first view of a page, about: the start of its text, and its first heading. */
function firstView(body: string): { heading: string; text: string } {
  const plain = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  return { heading: plain(/<h1[\s>][\s\S]*?<\/h1>|<h2[\s>][\s\S]*?<\/h2>/.exec(body)?.[0] ?? ''), text: plain(body.slice(0, 40_000)).slice(0, 1000) };
}

const tableCache = new WeakMap<SiteData, { live: UrlTable; drafts: UrlTable }>();
export function urlTableOf(d: SiteData, drafts = false): UrlTable {
  let c = tableCache.get(d);
  if (!c) {
    c = { live: buildUrlTable(d), drafts: buildUrlTable(d, { drafts: true }) };
    tableCache.set(d, c);
  }
  return drafts ? c.drafts : c.live;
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
    description: pick(s.description, locale, s.defaultLocale) || undefined,
    url: origin + '/',
    logo: absUrl(origin, mediaSrc(d, s.logo.src ?? '')),
    image: absUrl(origin, mediaSrc(d, s.seo.image ?? s.logo.src ?? '')),
    telephone: b.phone,
    email: b.email,
    priceRange: b.priceRange,
    currenciesAccepted: s.currency ?? (hasPrices(d) ? currencyOf(s) : undefined),
    address: a ? prune({ '@type': 'PostalAddress', streetAddress: a.street, addressLocality: a.locality, addressRegion: a.region, postalCode: a.postalCode, addressCountry: a.country }) : undefined,
    geo: b.geo ? { '@type': 'GeoCoordinates', latitude: b.geo.lat, longitude: b.geo.lng } : undefined,
    openingHoursSpecification: openRows(b).map((h) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: h.days.map((x) => `https://schema.org/${DAY_URL[x]}`), opens: h.opens, closes: h.closes })),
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
  const head = tpl ? expandHtml(tpl.html, ctx) : `<section class="kz-section tight"><div class="kz-container kz-stack">${breadcrumbHtml(ctx)}<h1>${escHtml(e.title)}</h1></div></section>`;
  ctx.below = true;
  return head + sectionsHtml(ctx, e.sections);
}

export function documentHtml(ctx: RenderCtx, o: { title: string; description: string; canonical: string; noindex: boolean; main: string; picture?: SharePicture; jsonld: unknown[]; origin: string; article?: [string, string][]; feed?: { href: string; title: string } }): string {
  const d = ctx.data;
  const s = d.settings;
  const L = ctx.locale;
  const dock = dockHtml(ctx);
  const body = [
    `<a class="kz-skip" href="#main">${escHtml(t(L, 'skip_to_content'))}</a>`,
    announcementHtml(ctx),
    headerHtml(ctx),
    `<main id="main">${motionHtml(ctx, o.main)}</main>`,
    footerHtml(ctx),
    dock,
  ].filter(Boolean).join('\n');
  const css = siteCss(d, body + (dock ? ' class="has-dock"' : ''));
  if (ctx.css?.size) css.css += '\n' + [...ctx.css].join('\n');
  // Page 2 of a list in one language is not the translation of page 2 in another.
  const alts = ctx.route && ctx.page === 1 ? ctx.table.alternates(ctx.route) : [];
  const head: string[] = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escHtml(o.title)}</title>`,
    o.description ? `<meta name="description" content="${escAttr(o.description)}">` : '',
    o.noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${escAttr(o.canonical)}">`,
    ...(alts.length > 1 && !o.noindex ? [...alts.map((r) => `<link rel="alternate" hreflang="${escAttr(r.locale)}" href="${escAttr(o.origin + r.path)}">`), `<link rel="alternate" hreflang="x-default" href="${escAttr(o.origin + alts[0]!.path)}">`] : []),
    o.feed ? `<link rel="alternate" type="application/rss+xml" title="${escAttr(o.feed.title)}" href="${escAttr(o.feed.href)}">` : '',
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
    ...[...css.preload.map((f) => `/_kz/fonts/${f}`), ...(d.fonts.size ? firstFiles(d.tokens, d.fonts, firstView(body)) : [])].map((href) => `<link rel="preload" href="${href}" as="font" type="font/woff2" crossorigin>`),
    `<style>${cssForStyleTag(css.css)}</style>`,
    ...o.jsonld.map(ld),
    `<script src="${SITE_JS_PATH}" defer></script>`,
    ...scriptsFor(d, body).map(([id, s]) => `<script src="${scriptUrl(id, s)}" defer></script>`),
  ].filter(Boolean);
  return `<!doctype html>\n<html lang="${escAttr(L)}">\n<head>\n${head.join('\n')}\n</head>\n<body${dock ? ' class="has-dock"' : ''}>\n${body}\n</body>\n</html>\n`;
}

/** <title> of a page without one of its own. One pass with a function: the texts may hold "%site", "$$" or "$&" themselves. */
const titleFrom = (template: string, title: string, site: string) => template.replace(/%site|%s/g, (m) => (m === '%site' ? site : title));

function newCtx(d: SiteData, table: UrlTable, route: Route | null, locale: string, opts: RenderOpts, pagePath: string, page = 1): RenderCtx {
  return { data: d, table, route, locale, page, canTransform: opts.canTransform, crumbs: route ? crumbsFor(d, table, route) : [], imgSeen: 0, formSeen: 0, tabSeen: 0, faqs: [], warnings: [], pagePath, now: opts.now, sent: opts.sent };
}

const pageCounts = new WeakMap<UrlTable, Map<string, number>>();
/** How many pages the lists of a route have: 1 without paging. Known from the last time the route was rendered. */
function pageCount(d: SiteData, table: UrlTable, route: Route): number {
  if (!pageCounts.get(table)?.has(route.path)) renderRoute(d, table, route, { origin: '', canTransform: false, now: new Date(0) });
  return pageCounts.get(table)!.get(route.path)!;
}

/** The route and number of a further page of a list ("/blog/page/2"); undefined when the list is not that long. */
export function pagedRoute(d: SiteData, table: UrlTable, path: string): { route: Route; n: number } | undefined {
  const at = parsePaged(path);
  const route = at && table.route(at.base);
  return route && at.n <= pageCount(d, table, route) ? { route, n: at.n } : undefined;
}

/** Render a route of the view; `page`: which page of its lists. */
export function renderRoute(d: SiteData, table: UrlTable, route: Route, opts: RenderOpts, page = 1): RenderResult & { type: 'page' } {
  const s = d.settings;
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
    if (type.kind) summary = summaryOf(type, e);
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
  const description = seo.description ?? summary ?? pick(s.description, route.locale, s.defaultLocale);
  const jsonld: unknown[] = [businessLd(d, opts.origin, route.locale)];
  if (isHome) jsonld.push({ '@context': 'https://schema.org', '@type': 'WebSite', name: s.name, url: opts.origin + route.path, inLanguage: route.locale });
  if (ctx.crumbs.length >= 2) jsonld.push({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: ctx.crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: opts.origin + c.path })) });
  if (ctx.faqs.length) jsonld.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: ctx.faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) });
  for (const v of ctx.videos ?? []) jsonld.push(videoLd(v, opts.origin));
  if (article) {
    // Search engines read an SVG too, so an article keeps its own cover here.
    const image = absUrl(opts.origin, mediaSrc(d, seo.image ?? article.parts.cover ?? '')) ?? picture?.url;
    jsonld.push(blogPostingLd(d, table, article.entry, article.parts, { origin: opts.origin, url: opts.origin + route.path, image, description }));
  }
  for (const block of seo.schema ?? []) jsonld.push({ '@context': 'https://schema.org', ...block });
  const feed = feedOf(d, table, route);
  const html = documentHtml(ctx, {
    title: page === 1 ? fullTitle : `${fullTitle} – ${t(route.locale, 'page_n', { n: page })}`, description,
    canonical: seo.canonical && page === 1 ? absUrl(opts.origin, seo.canonical)! : opts.origin + path,
    noindex: !!(opts.preview || seo.noindex || s.seo.noindex), main, picture, jsonld, origin: opts.origin,
    article: article && articleMeta(d, table, article.parts, opts.origin),
    feed: feed && { href: opts.origin + feed.path, title: feedTitle(d, feed) },
  });
  return { type: 'page', status: 200, html, warnings: ctx.warnings, route, pages };
}

/** 404 page in the locale of the path prefix, with the site's own texts (settings.notFound) or the standard ones. */
export function renderNotFound(d: SiteData, table: UrlTable, path: string, opts: RenderOpts): RenderResult {
  const s = d.settings;
  const seg = normPath(path).split('/')[1] ?? '';
  const locale = s.locales.includes(seg) ? seg : s.defaultLocale;
  const ctx = newCtx(d, table, null, locale, opts, path);
  const home = locale === s.defaultLocale ? '/' : `/${locale}`;
  const own = (key: 'title' | 'text' | 'button') => textFor(s.notFound?.[key], locale).trim();
  const title = own('title') || t(locale, 'not_found.title');
  const main = `<section class="kz-section"><div class="kz-container narrow kz-stack text-center items-center"><h1>${escHtml(title)}</h1><p class="kz-lead">${escHtml(own('text') || t(locale, 'not_found.body'))}</p><a class="kz-btn primary" href="${home}">${escHtml(own('button') || t(locale, 'not_found.back'))}</a></div></section>`;
  const html = documentHtml(ctx, { title: `${title} | ${s.name}`, description: '', canonical: opts.origin + path, noindex: true, main, jsonld: [], origin: opts.origin });
  return { type: 'page', status: 404, html, warnings: [], route: null, pages: 1 };
}

/** Resolve and render a request path: route, further page of a list or feed → 200, trailing slash → 301, redirect table → 301/302, else 404. */
export function renderPath(d: SiteData, rawPath: string, opts: RenderOpts): RenderResult {
  const table = urlTableOf(d, !!opts.preview);
  const path = normPath(rawPath);
  const route = table.route(path);
  const feed = table.feeds.get(path);
  const paged = route || feed ? undefined : pagedRoute(d, table, path);
  if (path !== rawPath.split('?')[0] && (route || feed || paged)) return { type: 'redirect', status: 301, location: path };
  if (route) return renderRoute(d, table, route, opts);
  if (feed) return { type: 'file', status: 200, body: feedXml(d, table, feed, opts.origin), contentType: 'application/rss+xml; charset=utf-8' };
  if (paged) return renderRoute(d, table, paged.route, opts, paged.n);
  const r = table.redirectOf(path);
  if (r) return { type: 'redirect', status: r.code, location: r.to };
  return renderNotFound(d, table, path, opts);
}

export { addressLine };
