// Static export of the PUBLISHED snapshot: HTML per route and per further page of its lists, feeds, 404, sitemap/robots/llms.txt, _redirects and _headers
// (Cloudflare / Netlify format), platform JS, _kz/forms.json (form definitions for a Worker that accepts submissions),
// fonts, media originals and image variants. Deterministic: same snapshot →
// same bytes (render clock = snapshot time, sorted output), but for the recipients in forms.json, which are those of now.
// Portable: writes through a callback.
import type { Platform } from '../core/platform.js';
import type { Site, SiteData } from '../core/site.js';
import { fail } from '../core/errors.js';
import { loadPublished } from '../core/publish.js';
import { fontPlan } from '../core/fonts.js';
import { isRaster, variantUrl, variantWidths, VARIANT_FORMATS } from '../core/media.js';
import { ensureVariant } from '../core/variants.js';
import { readOriginal } from '../core/originals.js';
import { renderNotFound, renderRoute, urlTableOf } from '../render/page.js';
import { pagedPath } from '../core/urls.js';
import { feedXml } from '../render/blog.js';
import { llmsTxt, robotsTxt, sitemapXml } from '../render/seo.js';
import { LEGACY_SITE_JS_PATH, SITE_JS, SITE_JS_PATH } from '../render/assets.js';
import { canonicalOrigin } from '../core/origin.js';
import { ICON_FILES, MANIFEST_PATH, iconFile, webManifest } from '../core/site-icon.js';
import { exportForm } from '../core/form-data.js';
import type { FormDef } from '../core/forms.js';

/** `_kz/forms.json`: what a Worker needs to validate and route submissions. No secrets (provider keys stay on the server). */
export interface FormsManifest {
  version: 1;
  site: { slug: string; name: string; defaultLocale: string; locales: string[]; timezone: string };
  forms: FormDef[];
}

export function formsManifest(site: Site, d: SiteData): FormsManifest {
  return {
    version: 1,
    site: { slug: site.slug, name: d.settings.name, defaultLocale: d.settings.defaultLocale, locales: d.settings.locales, timezone: d.settings.timezone },
    forms: [...d.forms.keys()].sort().map((id) => exportForm(d.forms.get(id)!, site, d)),
  };
}

export type Writer = (path: string, body: string | Uint8Array) => Promise<void>;
export interface ExportResult { files: { path: string; bytes: number }[]; routes: number; snapshot: number; origin: string }

/** File for a route path: "/" → index.html, "/about" → about.html, "/vi" → vi.html. */
export const fileForPath = (p: string) => (p === '/' ? 'index.html' : p.slice(1) + '.html');

/** Third-party analytics the host injects into every page and the CSP must allow. */
export type ExportAnalytics = 'cloudflare' | 'none';
/** Cloudflare Web Analytics: the beacon script it injects and the endpoint the beacon posts to (/cdn-cgi/rum). */
export const CLOUDFLARE_ANALYTICS = { script: 'https://static.cloudflareinsights.com', connect: 'https://cloudflareinsights.com' } as const;

/** CSP of exported pages: same-origin scripts and connections, plus the injected analytics beacon when asked. */
export function exportCsp(analytics: ExportAnalytics = 'none'): string {
  const cf = analytics === 'cloudflare';
  return [
    "default-src 'self'",
    "img-src 'self' data: https:",
    cf ? `script-src 'self' ${CLOUDFLARE_ANALYTICS.script}` : "script-src 'self'",
    ...(cf ? [`connect-src 'self' ${CLOUDFLARE_ANALYTICS.connect}`] : []),
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    'frame-src https:',
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
  ].join('; ');
}

export interface ExportOptions {
  origin?: string;
  /** Analytics the host injects (Cloudflare deploys: 'cloudflare'); default 'none' keeps the strict same-origin CSP. */
  analytics?: ExportAnalytics;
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

  for (const route of table.routes()) {
    const res = renderRoute(d, table, route, { origin, canTransform, now });
    files.set(fileForPath(route.path), res.html);
    for (let n = 2; n <= res.pages; n++) files.set(fileForPath(pagedPath(route.path, n)), renderRoute(d, table, route, { origin, canTransform, now }, n).html);
  }
  for (const feed of table.feeds.values()) files.set(feed.path.slice(1), feedXml(d, table, feed, origin));
  const nf = renderNotFound(d, table, '/404', { origin, canTransform, now });
  if (nf.type === 'page') files.set('404.html', nf.html);
  files.set('sitemap.xml', sitemapXml(d, origin));
  files.set('robots.txt', robotsTxt(d, origin));
  files.set('llms.txt', llmsTxt(d, origin));
  files.set(SITE_JS_PATH.slice(1), SITE_JS);
  files.set(LEGACY_SITE_JS_PATH.slice(1), SITE_JS); // pages cached before the hashed URL existed
  if (d.settings.icon) {
    for (const file of Object.keys(ICON_FILES)) {
      const icon = await iconFile(platform, slug, d, file);
      if (icon) files.set(file.slice(1), icon.body);
    }
    files.set(MANIFEST_PATH.slice(1), webManifest(d));
  }
  files.set('_kz/forms.json', JSON.stringify(formsManifest(site, d), null, 1) + '\n');
  const redirects = [...d.redirects].sort((a, b) => (a.from < b.from ? -1 : 1)).map((r) => `${r.from} ${r.to} ${r.code}`);
  files.set('_redirects', redirects.join('\n') + (redirects.length ? '\n' : ''));
  // Same cache policy as the Node server: HTML revalidates every time (the host adds ETag/304 and compression), hashed and
  // content-addressed files are immutable, media originals a day plus background revalidation.
  files.set('_headers', [
    '/*',
    `  Content-Security-Policy: ${exportCsp(opts.analytics)}`,
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '/_kz/fonts/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '/_kz/js/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '/media/*',
    '  Cache-Control: public, max-age=86400, stale-while-revalidate=604800',
    '/media/_v/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
  ].join('\n'));

  for (const f of fontPlan(d.tokens).files) {
    const body = await platform.ports.assets.font(f);
    if (body) files.set(`_kz/fonts/${f}`, body);
  }
  for (const m of [...d.media.values()].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const obj = await readOriginal(platform, slug, m);
    if (!obj) continue;
    files.set(`media/${m.path}`, obj.body);
    if (!canTransform || !isRaster(m.mime)) continue;
    for (const w of variantWidths(m.width)) {
      for (const fmt of VARIANT_FORMATS) {
        const v = await ensureVariant(platform, slug, m, w, fmt);
        if (v) files.set(variantUrl(m.sha, w, fmt).slice(1), v);
      }
    }
  }

  const out: ExportResult['files'] = [];
  for (const [path, body] of [...files.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    await write(path, body);
    out.push({ path, bytes: typeof body === 'string' ? new TextEncoder().encode(body).length : body.length });
  }
  return { files: out, routes: table.byPath.size, snapshot: d.snapshotId!, origin };
}
