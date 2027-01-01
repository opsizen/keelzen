// Static export of the PUBLISHED snapshot: HTML per route and per further page of its lists, feeds, 404, sitemap/robots/llms.txt, _redirects and _headers
// (Cloudflare / Netlify format), platform JS, _kz/forms.json (form definitions for a Worker that accepts submissions),
// fonts, scripts and fonts of the site, media originals and image variants. Deterministic: same snapshot →
// same bytes (render clock = snapshot time, sorted output), but for the recipients in forms.json, which are those of now.
// Portable: writes through a callback.
import type { Platform } from '../core/platform.js';
import type { Site, SiteData } from '../core/site.js';
import { pageCsp, type Analytics } from '../core/csp.js';
import { fail } from '../core/errors.js';
import { loadPublished } from '../core/publish.js';
import { fontPlan } from '../core/fonts.js';
import { SITE_FILES, scriptUrl } from '../core/scripts.js';
import { faceUrl, fontKey } from '../core/site-fonts.js';
import { variantUrl, variantWidths, VARIANT_FORMATS } from '../core/media.js';
import { readOriginal } from '../core/originals.js';
import { notFoundPage, renderNotFound, renderRoute, urlTableOf } from '../render/page.js';
import { DOWNLOADS, localePrefix, pagedPath, readablePath, writtenPath } from '../core/urls.js';
import { feedXml } from '../render/blog.js';
import { llmsTxt, robotsTxt, sitemapXml } from '../render/seo.js';
import { PLATFORM_JS } from '../render/assets.js';
import { searchPath } from '../render/search.js';
import { searchIndex } from '../render/search-index.js';
import { canonicalOrigin } from '../core/origin.js';
import { viewForCopy } from '../core/shop.js';
import { ICON_FILES, MANIFEST_PATH, iconFile, webManifest } from '../core/site-icon.js';
import { exportForm, formRecipientRemarks } from '../core/form-data.js';
import type { ResolvedForm } from '../core/forms.js';
import { fileForPath, redirectsFile, type RedirectsLeft } from './redirects.js';

/** `_kz/forms.json`: what a Worker needs to validate and route submissions. No secrets (provider keys stay on the server). */
export interface FormsManifest {
  version: 1;
  site: { slug: string; name: string; defaultLocale: string; locales: string[]; timezone: string; phone?: string };
  forms: ResolvedForm[];
}

export function formsManifest(site: Site, d: SiteData): FormsManifest {
  const { name, defaultLocale, locales, timezone, business: { phone } } = d.settings;
  return {
    version: 1,
    site: { slug: site.slug, name, defaultLocale, locales, timezone, ...(phone ? { phone } : {}) },
    forms: [...d.forms.keys()].sort().map((id) => exportForm(d.forms.get(id)!, site, d)),
  };
}

export type Writer = (path: string, body: string | Uint8Array) => Promise<void>;
/** The pictures of which no smaller size can be made, mostly because the file is damaged: the pages show the original. */
export type PicturesLeft = { path: string; why: string }[];
/** `shop`: those of the warnings that are about products, which have nothing to do with the emails of a copy. */
export interface ExportResult { files: { path: string; bytes: number }[]; routes: number; snapshot: number; origin: string; warnings: string[]; shop: string[]; redirectsLeft: RedirectsLeft; picturesLeft: PicturesLeft }

/** `pages`: the addresses of those that show a product. */
const noShop = (pages: string[]): string => `Nobody can buy in a static copy, because it has no server that could ask PayPal: ${pages.slice(0, 5).join(', ')}${pages.length > 5 ? ' …' : ''} show${pages.length === 1 ? 's' : ''} the normal price without the button. Sell from a running Keelzen, under a domain of its own if the copy is to stay.`;
/** `links`: those on its pages that lead to where a buyer gets the private links again. */
const noDownloads = (links: string[]): string => `No buyer gets the download links again in a static copy, because it has no server that could send them: on its pages ${links.join(' and ')} lead${links.length === 1 ? 's' : ''} nowhere. Take the link out, or write the whole address of a running Keelzen, like https://shop.example.com${DOWNLOADS}.`;

export interface ExportOptions {
  origin?: string;
  /** Analytics the host injects (Cloudflare deploys: 'cloudflare'); default 'none' keeps the strict same-origin CSP. */
  analytics?: Analytics;
  /** Gets the names of all files before the first one is written. */
  before?: (files: string[]) => void;
}

export async function exportSite(platform: Platform, slug: string, write: Writer, opts: ExportOptions = {}): Promise<ExportResult> {
  const site = platform.site(slug);
  const live = loadPublished(site);
  if (!live) fail('not_published', `Site "${slug}" has nothing published yet.`, 'Publish first (publish command), then export.');
  const d = live!;
  const origin = opts.origin ?? canonicalOrigin(platform, slug, d.settings) ?? 'http://localhost:8080';
  const now = new Date(d.at);
  const canTransform = platform.ports.images.canTransform;
  const files = new Map<string, string | Uint8Array>();
  const table = urlTableOf(d);

  // The pictures first: a page names no size that is not there.
  const unsized = new Set<string>(), picturesLeft: PicturesLeft = [];
  for (const m of [...d.media.values()].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const obj = await readOriginal(platform, slug, m);
    if (!obj) continue;
    files.set(`media/${m.path}`, obj.body);
    if (!canTransform) continue;
    const sizes = new Map<string, Uint8Array>();
    try {
      for (const width of variantWidths(m)) for (const fmt of VARIANT_FORMATS) {
        const size = { site, item: m, width, fmt }, made = (await platform.sizes.stored(size)) ?? (await platform.sizes.make(size));
        if (!made) throw new Error('The host makes none.');
        sizes.set(variantUrl(m.sha, width, fmt).slice(1), made);
      }
      for (const [file, body] of sizes) files.set(file, body);
    } catch (e) {
      unsized.add(m.sha);
      picturesLeft.push({ path: m.path, why: `No smaller size of it could be made, so the pages show the original. ${String((e as Error)?.message ?? e).trim()}` });
    }
  }
  const how = { origin, canTransform, unsized, now, shop: viewForCopy(site) }, sells = new Set<string>(), downloads = new Set<string>();
  /** Takes note of the links in a page that lead to the downloads of a buyer. */
  const look = (html: string): string => {
    for (const [, href] of Object.keys(how.shop.offers).length ? html.matchAll(/<a\s[^>]*?\bhref="(\/[^"]*)"/gi) : []) {
      const path = readablePath(href!);
      if (path === DOWNLOADS || table.downloadsIn(path, d.settings.locales)) downloads.add(path);
    }
    return html;
  };

  /** A page, and the index for a search on it. */
  const setPage = async (file: string, html: string, locale: string) => {
    files.set(file, look(html));
    const index = searchPath(d, locale);
    if (!files.has(index.slice(1)) && html.includes(` data-kz-search="${index}"`)) files.set(index.slice(1), (await searchIndex(d, locale))!);
  };
  for (const route of table.routes()) {
    const res = renderRoute(d, table, route, how);
    if (res.sells) sells.add(table.href(route.path));
    await setPage(fileForPath(table.href(route.path)), res.html, route.locale);
    for (let n = 2; n <= res.pages; n++) files.set(fileForPath(table.href(pagedPath(route.path, n))), look(renderRoute(d, table, route, how, n).html));
  }
  // A page that has a former address back stands at those that lead to it too, as on a server (UrlTable.backAt). Two names that differ in capital letters only are one file on many computers.
  const names = new Set([...files.keys()].map((file) => file.toLowerCase()));
  for (const { from } of table.redirects.values()) {
    const to = /[*?]/.test(from) ? undefined : table.redirectOf(from)?.to, back = to === undefined ? undefined : table.backAt(from, to), file = fileForPath(writtenPath(readablePath(from), table.slash));
    if (!back || names.has(file.toLowerCase())) continue;
    names.add(file.toLowerCase());
    files.set(file, files.get(fileForPath(table.href(back.path)))!);
  }
  for (const feed of table.feeds.values()) files.set(feed.path.slice(1), feedXml(d, table, feed, origin));
  // A host takes the 404.html that is nearest above an address, so a language with a page for it has its own.
  for (const L of d.settings.locales) {
    const at = `${localePrefix(L, d.settings.defaultLocale)}/404`;
    if (at === '/404' || notFoundPage(d, L)) await setPage(`${at.slice(1)}.html`, renderNotFound(d, table, at, how).html, L);
  }
  files.set('sitemap.xml', sitemapXml(d, origin));
  files.set('robots.txt', robotsTxt(d, origin));
  files.set('llms.txt', llmsTxt(d, origin));
  for (const [path, js] of Object.entries(PLATFORM_JS)) files.set(path.slice(1), js);
  if (d.settings.icon) {
    for (const file of Object.keys(ICON_FILES)) {
      const icon = await iconFile(platform, slug, d, file);
      if (icon) files.set(file.slice(1), icon.body);
    }
    files.set(MANIFEST_PATH.slice(1), webManifest(d));
  }
  files.set('_kz/forms.json', JSON.stringify(formsManifest(site, d), null, 1) + '\n');
  // Same cache policy as the Node server: HTML revalidates every time (the host adds ETag/304 and compression), hashed and
  // content-addressed files are immutable, media originals a day plus background revalidation. Where a page stands below /media/ too, the rule names the endings of the files.
  const originals = [...files.keys()].some((f) => f.startsWith('media/')) ? [...new Set([...d.media.keys()].map((p) => `/media/*${p.slice(p.lastIndexOf('.'))}`))].sort() : ['/media/*'];
  files.set('_headers', [
    '/*',
    `  Content-Security-Policy: ${pageCsp(opts.analytics)}`,
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '/_kz/fonts/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '/_kz/js/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '/_kz/search/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    `${SITE_FILES}*`,
    '  Cache-Control: public, max-age=31536000, immutable',
    ...originals.flatMap((rule) => [rule, '  Cache-Control: public, max-age=86400, stale-while-revalidate=604800']),
    '/media/_v/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
  ].join('\n'));

  for (const f of fontPlan(d.tokens).files) {
    const body = await platform.ports.assets.font(f);
    if (body) files.set(`_kz/fonts/${f}`, body);
  }
  for (const [id, s] of d.scripts) files.set(scriptUrl(id, s).slice(1), s.code);
  for (const id of new Set([d.tokens.fonts.heading, d.tokens.fonts.body, d.tokens.fonts.accent].flatMap((f) => (f ? [f.family] : [])))) {
    for (const face of d.fonts.get(id)?.faces ?? []) {
      const obj = await platform.ports.blob.get(fontKey(slug, face.sha));
      if (obj) files.set(faceUrl(id, face).slice(1), obj.body);
    }
  }

  // Last, because pages and files go before redirects.
  const redirects = redirectsFile([...table.redirects.values()], table, files);
  files.set('_redirects', redirects.text);

  const shop = [...(sells.size ? [noShop([...sells])] : []), ...(downloads.size ? [noDownloads([...downloads].sort())] : [])];
  const out: ExportResult['files'] = [], all = [...files.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
  opts.before?.(all.map(([path]) => path));
  for (const [path, body] of all) {
    await write(path, body);
    out.push({ path, bytes: typeof body === 'string' ? new TextEncoder().encode(body).length : body.length });
  }
  return { files: out, routes: table.byPath.size, snapshot: d.snapshotId!, origin, warnings: [...formRecipientRemarks(site, [...d.forms.keys()]).map((x) => x.text), ...shop], shop, redirectsLeft: redirects.left, picturesLeft };
}
