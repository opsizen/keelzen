// HTTP surface (Hono, web-standard Request/Response — runs on Node and Workers):
//   public pages by Host · /media · /sitemap.xml · /robots.txt · /llms.txt · /_kz/* platform assets, leads, preview, agent guide
//   /api/cmd/<command> · /api/commands (bearer tokens, or people signed in to the admin: people.ts) · /mcp (bearer tokens, or apps that
//   signed in: oauth.ts) · /admin (built admin UI) · first-run setup.
import { Hono, type Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { describe, execute, listCommands, type Ctx } from '../commands/index.js';
import { pageCsp } from '../core/csp.js';
import { KzError } from '../core/errors.js';
import type { Actor, TicketUse } from '../core/instance.js';
import { OLDEST_RELEASE } from '../core/db-schema.js';
import { VERSION, type Platform } from '../core/platform.js';
import { PREVIEWS, loadPublished, previewData, type Preview } from '../core/publish.js';
import { acceptLead, legacyWire } from '../core/leads.js';
import { parseLeadBody } from '../core/lead-body.js';
import { forVisitors, pageSent, visitorLocale, WIRE } from '../core/forms.js';
import { isFontFile } from '../core/fonts.js';
import { fileQuery, sniff, uploadLimits } from '../core/media.js';
import { sendOriginal } from '../core/originals.js';
import { ensureVariant } from '../core/variants.js';
import { rangeOf } from './range.js';
import { hashPassword, passwordProblem } from '../core/password.js';
import { sha256Hex } from '../core/sha256.js';
import { escAttr, escHtml, htmlPattern, tryDecode } from '../core/util.js';
import { handleMcp, inputJsonSchema } from '../mcp/server.js';
import { mountOAuth, type Helpers } from './oauth.js';
import { mountPeople, passwordError } from './people.js';
import { PREVIEW_SANDBOX, mountSiteFiles } from './site-files.js';
import { TOPICS, skillMd, topicMd } from '../mcp/skill.js';
import { EXAMPLES } from '../core/starter.js';
import { renderPath, urlTableOf } from '../render/page.js';
import { previewMedia } from '../render/preview-media.js';
import { llmsTxt, robotsTxt, sitemapXml } from '../render/seo.js';
import { LEGACY_SITE_JS_PATH, SITE_JS, SITE_JS_PATH } from '../render/assets.js';
import { canonicalOrigin, primaryRedirect } from '../core/origin.js';
import { ICON_FILES, MANIFEST_PATH, iconFile, webManifest } from '../core/site-icon.js';
import type { MediaItem } from '../core/schema.js';
import type { SiteData } from '../core/site.js';
import { createSite } from '../commands/site.js';
import { pageLocale, platformPage, unpublishedPage } from './platform-page.js';
import { t } from '../i18n/access.js';
import { textLocale } from '../i18n/index.js';
import type { Site } from '../core/site.js';

export interface AppOptions {
  /** Client IP for rate limits (the adapter knows the socket and trusted proxies). */
  clientIp?: (c: Context) => string | undefined;
}

/** Previews: like public pages, but with an origin of their own, away from the admin's; and a look at the draft is no visit, so no
 * analytics. Safari does not take the server for 'self' on such a page, so the address that forms send to is named. */
const previewCsp = (origin: string) => `${pageCsp()}; connect-src 'self' ${origin}/_kz/lead; frame-ancestors 'self'; ${PREVIEW_SANDBOX}`;
const STRICT_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
/** Admin UI: own scripts and styles only (constructed stylesheets are allowed by CSP), API on the same origin, preview frames. */
const ADMIN_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; media-src 'self'; frame-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const ADMIN_TYPES: Record<string, string> = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', html: 'text/html; charset=utf-8', woff2: 'font/woff2', svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon', json: 'application/json', txt: 'text/plain; charset=utf-8', webmanifest: 'application/manifest+json' };
const SECURITY_HEADERS = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=()' };

/** Draft preview responses: never cached, never indexed, never leak the URL through Referer. */
const PREVIEW_HEADERS = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' };
/** Lifetime of the preview cookie (the admin renews it before each preview). */
export const PREVIEW_TTL_MS = 2 * 3600_000;
/** One cookie per site, so tabs previewing different sites do not overwrite each other. */
export const previewCookie = (slug: string) => `kz_preview_${slug}`;

const MAX_LEAD_BODY = 64 * 1024;
/** Hashed or content-addressed URLs (site.js, fonts, image variants). */
const IMMUTABLE = 'public, max-age=31536000, immutable';
/** Media originals: a day fresh, then revalidated in the background (ETag). A replaced picture has another URL on the pages (mediaUrl). */
const MEDIA_CACHE = 'public, max-age=86400, stale-while-revalidate=604800';
/** The plain address while it stands for a replaced picture: old links still ask for it, and after a rollback it is the address of the old one again. */
const MEDIA_REVALIDATE = 'public, no-cache';
const ICON_CACHE = 'public, max-age=86400, stale-while-revalidate=604800';

const jsonError = (c: Context, status: number, code: string, message: string, fix: string) => c.json({ ok: false, error: { code, message, fix } }, status as any);

/** Read a request body with a hard byte cap (checks Content-Length first, then counts streamed bytes). */
async function readLimited(req: Request, max: number, fix = 'Send less data per request.'): Promise<string> {
  const len = Number(req.headers.get('content-length') ?? 0);
  const tooLarge = () => new KzError('too_large', `Request body is larger than ${max >= 1024 * 1024 ? `${Math.round(max / 1024 / 1024)} MB` : `${Math.round(max / 1024)} KB`}.`, fix);
  if (len > max) throw tooLarge();
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let o = 0;
  for (const ch of chunks) { all.set(ch, o); o += ch.length; }
  return new TextDecoder().decode(all);
}

/** Read the rest of a refused body and drop it: a client that is still sending would lose the connection and never see the answer. */
async function drain(req: Request, max: number): Promise<void> {
  if (!req.body || req.body.locked) return;
  const reader = req.body.getReader();
  for (let size = 0; size <= max;) {
    const { done, value } = await reader.read();
    if (done) return;
    size += value.length;
  }
  await reader.cancel();
}

function requestOrigin(c: Context): string {
  const u = new URL(c.req.url);
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim() || u.protocol.replace(':', '');
  const host = c.req.header('host') ?? u.host;
  return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}

export function createApp(platform: Platform, opts: AppOptions = {}) {
  const app = new Hono();
  const publicCsp = `${pageCsp(platform.opts.analytics)}; frame-ancestors 'self'`;
  const ip = (c: Context) => opts.clientIp?.(c) ?? c.req.header('cf-connecting-ip') ?? undefined;
  const siteOf = (c: Context): string | undefined => platform.siteForHost(c.req.header('host'));
  /** Canonical origin: settings.primaryDomain, else the first mapped domain, else the request origin. */
  const domainOrigin = (slug: string, c: Context, settings?: SiteData['settings']) => canonicalOrigin(platform, slug, settings) ?? requestOrigin(c);

  const helpers: Helpers = { siteOf, ip, origin: requestOrigin, readBody: readLimited };
  // Keelzen has no service worker. One of a site that covers /admin could read every page of it, so none can be installed.
  app.use(async (c, next) => (c.req.header('service-worker') === undefined ? next() : c.text('No service worker here.', 404, { 'cache-control': 'no-store' })));
  const people = mountPeople(app, platform, helpers);

  /** The token of a request; for /api and previews, without one, the person who is signed in to the admin. Never for /mcp: a cookie is no way in there. */
  function authenticate(c: Context, via: Actor['via'], allowQuery = false): Actor | undefined {
    const h = c.req.header('authorization') ?? '';
    const token = /^Bearer\s+(\S+)$/i.exec(h)?.[1] ?? (allowQuery ? new URL(c.req.url).searchParams.get('token') ?? undefined : undefined);
    if (!token) return via === 'http' && !h ? people.actorOf(c) : undefined;
    const rec = platform.instance.verify(token);
    return rec ? { id: rec.id, name: rec.name, scopes: rec.scopes, site: rec.site, via } : undefined;
  }
  function apiCtx(c: Context, actor: Actor): Ctx {
    const hdr = c.req.header('x-keelzen-site');
    return { platform, actor, siteSlug: hdr || actor.site || siteOf(c), origin: requestOrigin(c) };
  }

  // Which version runs helps an attacker too, so only who has a key is told. `oldest`: the release up to which an upgrade can be taken back;
  // `adminToken`: whether an admin can still get in there, where nobody signs in with email and password.
  app.get('/healthz', (c) => c.json({ ok: true }));
  app.get('/_kz/health', (c) => {
    if (!authenticate(c, 'http')) return jsonError(c, 401, 'unauthorized', 'Missing or invalid bearer token.', 'Send "Authorization: Bearer <token>".');
    return c.json({ ok: true, version: VERSION, database: { oldest: OLDEST_RELEASE }, adminToken: platform.instance.hasAdminToken() }, 200, { 'cache-control': 'no-store' });
  });

  // ---- platform assets ----
  app.get(SITE_JS_PATH, (c) => c.body(SITE_JS, 200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': IMMUTABLE }));
  app.get(LEGACY_SITE_JS_PATH, (c) => c.body(SITE_JS, 200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=3600' }));
  app.get('/_kz/fonts/:file', async (c) => {
    const file = c.req.param('file');
    if (!isFontFile(file)) return c.notFound();
    const body = await platform.ports.assets.font(file);
    if (!body) return c.notFound();
    return c.body(body as unknown as ArrayBuffer, 200, { 'content-type': 'font/woff2', 'cache-control': IMMUTABLE, 'access-control-allow-origin': '*' });
  });
  /** The site for its guide, which anybody can read: without a key it has neither name nor id before the first publish. */
  const guideSite = (c: Context): { slug: string; name?: string } | undefined => {
    const slug = siteOf(c), actor = authenticate(c, 'http');
    if (!slug) return undefined;
    const name = loadPublished(platform.site(slug))?.settings.name;
    return name !== undefined ? { slug, name } : actor && (!actor.site || actor.site === slug) ? { slug } : undefined;
  };
  app.get('/_kz/agent/SKILL.md', (c) => c.body(skillMd(requestOrigin(c), platform.maxApiBody, guideSite(c)), 200, { 'content-type': 'text/markdown; charset=utf-8' }));
  app.get('/_kz/agent/:file', (c) => {
    const topic = /^(.+)\.md$/.exec(c.req.param('file'))?.[1] ?? '';
    const text = topicMd(topic, requestOrigin(c), platform.maxApiBody, guideSite(c)?.slug);
    if (text === undefined) return jsonError(c, 404, 'topic_not_found', 'The agent guide has no such topic.', `The main guide is /_kz/agent/SKILL.md, its topics are ${TOPICS.map((t) => `/_kz/agent/${t.id}.md`).join(', ')}.`);
    return c.body(text, 200, { 'content-type': 'text/markdown; charset=utf-8' });
  });

  // ---- leads ----
  app.post('/_kz/lead', async (c) => {
    // A form that somebody tries in a preview: that page has an origin of its own (PREVIEW_SANDBOX).
    if (c.req.header('origin') === 'null') c.header('access-control-allow-origin', '*');
    // Its address has a ticket, and the site when the host is that of another one (previewMedia). For everybody else there are only the forms
    // of the live site.
    const own = siteOf(c), named = c.req.query('site') ?? own, ticket = c.req.query('ticket');
    const preview = !!ticket && !!named && platform.instance.hasSite(named) && !!platform.instance.verifyPreviewTicket(ticket, named, 'forms');
    if (!preview && named !== own) return jsonError(c, 400, 'lead_unknown_form', 'This form is not available.', 'Open the preview again.');
    const slug = named;
    const wantsJson = (c.req.header('accept') ?? '').includes('application/json');
    if (!slug) return jsonError(c, 404, 'site_not_found', 'No site serves this host.', 'Map the domain with site.domains.add.');
    let body: Record<string, unknown> = {};
    try {
      const raw = await readLimited(c.req.raw, MAX_LEAD_BODY);
      body = legacyWire(await parseLeadBody(raw, c.req.header('content-type') ?? ''));
    } catch (e) {
      const err = e instanceof KzError ? e : new KzError('invalid_body', 'Could not read the form data.', 'Send application/x-www-form-urlencoded, multipart/form-data or JSON.');
      return c.json({ ok: false, error: err.toJSON() }, err.code === 'too_large' ? 413 : 400);
    }
    const site = platform.site(slug);
    const safeBack = (p: unknown) => (pageSent(p) ?? '/').split('#')[0]!.split('?')[0]!;
    try {
      const r = acceptLead(platform, site, body, { ip: ip(c), preview });
      if (wantsJson) return c.json({ ok: true, id: r.id });
      // The fragment reveals the success text with CSS :target, so the cached page works (static exports too).
      return c.redirect(`${safeBack(r.page)}#kz-sent-${encodeURIComponent(r.form)}`, 303);
    } catch (e) {
      if (!(e instanceof KzError)) throw e;
      const status = e.code === 'rate_limited' ? 429 : 400;
      if (wantsJson) return c.json({ ok: false, error: e.toJSON() }, status);
      const items = Object.values(e.fields ?? {});
      const list = items.length > 1 ? `<ul>${items.map((m) => `<li>${escHtml(m)}</li>`).join('')}</ul>` : '';
      const back = safeBack(body[WIRE.page]);
      const lang = forVisitors(e.code) ? textLocale(visitorLocale(legacyWire(body), site.settings())) : 'en';
      return c.html(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escHtml(e.message)}</title><body style="font:16px/1.6 system-ui;max-width:36rem;margin:4rem auto;padding:0 1rem"><p>${escHtml(e.message)}</p>${list}<p><a href="${escAttr(back)}">←</a></p></body></html>`, status, { 'content-security-policy': STRICT_CSP });
    }
  });

  const oauth = mountOAuth(app, platform, helpers, people);

  // ---- API + MCP ----
  app.get('/api/commands', (c) => {
    const actor = authenticate(c, 'http');
    if (!actor) return jsonError(c, 401, 'unauthorized', 'Missing or invalid bearer token.', 'Send "Authorization: Bearer <token>".');
    return c.json({ commands: listCommands().map((x) => ({ name: x.name, title: x.title, description: describe(x, platform), scope: x.scope, write: !!x.write, example: x.example, input: inputJsonSchema(x.name) })) });
  });
  app.post('/api/cmd/:name', async (c) => {
    const actor = authenticate(c, 'http');
    if (!actor) return jsonError(c, 401, 'unauthorized', 'Missing or invalid bearer token.', 'Send "Authorization: Bearer <token>".');
    let input: unknown = {};
    try {
      const raw = await readLimited(c.req.raw, platform.maxApiBody, 'Upload big files in parts with media.uploadChunk (up to 4 MB per part), or from a public URL with media.upload {url}.');
      input = raw.trim() ? JSON.parse(raw) : {};
    } catch (e) {
      const err = e instanceof KzError ? e : new KzError('invalid_json', 'The body is not valid JSON.', 'Send a JSON object.');
      if (err.code === 'too_large') await drain(c.req.raw, 4 * platform.maxApiBody);
      return c.json({ ok: false, error: err.toJSON() }, 400);
    }
    const res = await execute(apiCtx(c, actor), c.req.param('name'), input);
    const status = res.ok ? 200 : res.error.code === 'forbidden' ? 403 : res.error.code === 'unknown_command' ? 404 : res.error.code === 'internal' ? 500 : 400;
    return c.json(res, status as any);
  });
  app.all('/mcp', async (c) => {
    const actor = authenticate(c, 'mcp', true) ?? oauth.appOf(c);
    if (!actor) return c.json({ jsonrpc: '2.0', error: { code: -32001, message: 'Unauthorized: sign in, or send "Authorization: Bearer <token>".' }, id: null }, 401, { 'www-authenticate': oauth.challenge(c) });
    const max = platform.maxApiBody;
    const tooLarge = () => c.json({ jsonrpc: '2.0', error: { code: -32600, message: `Request too large: the limit is ${max} bytes (a ${uploadLimits(max).fileMB} MB file as base64). Upload bigger files in parts with media_uploadChunk (media.uploadChunk over HTTP), or from a public URL with media_upload {url}.` }, id: null }, 413);
    if (c.req.method === 'POST' && Number(c.req.header('content-length') ?? 0) > max) {
      await drain(c.req.raw, 4 * max);
      return tooLarge();
    }
    const res = await handleMcp(c.req.raw, apiCtx(c, actor), { maxBodyBytes: max });
    // A body sent without a length is counted while it is read, and that answer does not know about uploadChunk.
    return res.status === 413 ? tooLarge() : res;
  });

  // ---- draft preview ----
  // A bearer token reaches the preview once: POST /_kz/preview-entry (Authorization header) or GET /_kz/preview-entry?token=
  // (links, old admin builds) sets an HttpOnly, SameSite=Lax cookie holding a signed ticket — never the token — for
  // /_kz/preview and for /media, because the pictures of a draft are not public; the GET form redirects to the preview
  // without the token. Preview pages send no Referer and are noindex.
  const previewSlug = (c: Context, actor?: Actor) => c.req.header('x-keelzen-site') || c.req.query('site') || actor?.site || siteOf(c);
  /** ?as=visitor: without the pages and entries that are drafts; ?as=live: the published version (previewData). */
  const previewAs = (c: Context): Preview => PREVIEWS.find((x) => x === c.req.query('as')) ?? 'draft';
  const previewUrl = (c: Context, slug: string, path: string) => `/_kz/preview${path.startsWith('/') && !path.startsWith('//') ? path : '/'}?site=${encodeURIComponent(slug)}${previewAs(c) === 'draft' ? '' : `&as=${previewAs(c)}`}`;
  /** Check the token for the site and set the preview cookie; undefined when the token cannot preview it. */
  const openPreview = (c: Context, actor: Actor | undefined): string | undefined => {
    const slug = previewSlug(c, actor);
    if (!actor || !slug || (actor.site && actor.site !== slug) || !platform.instance.hasSite(slug)) return undefined;
    const ticket = platform.instance.previewTicket(actor.session ?? actor.id, slug, PREVIEW_TTL_MS);
    if (!ticket) return undefined;
    for (const path of ['/_kz/preview', '/media']) setCookie(c, previewCookie(slug), ticket.value, { path, httpOnly: true, sameSite: 'Lax', secure: requestOrigin(c).startsWith('https:'), maxAge: PREVIEW_TTL_MS / 1000 });
    return slug;
  };
  /**
   * Whether the preview cookie may answer. A script of the site runs on the public pages, and the browser adds the cookie to its requests, so
   * the cookie opens a page or a file to look at and answers no fetch. With an Authorization header only that key counts: a script can make one up.
   */
  const cookieOpens = (c: Context, what: 'page' | 'file') => c.req.header('authorization') === undefined
    && (what === 'page' ? (c.req.header('sec-fetch-mode') ?? 'navigate') === 'navigate' : c.req.header('sec-fetch-dest') !== 'empty');
  /** Who asks for something of the draft: the bearer token or the session with its key, else the ticket in the preview cookie of the site, when it is genuine. */
  const previewer = (c: Context, slug: string | undefined, what: 'page' | 'file'): Actor | undefined => {
    const actor = authenticate(c, 'http');
    if (actor || !slug || !cookieOpens(c, what)) return actor;
    const ticket = getCookie(c, previewCookie(slug));
    const rec = ticket ? platform.instance.verifyPreviewTicket(ticket, slug) : undefined;
    const holder = ticket?.split('.')[0];
    return rec ? { id: rec.id, name: rec.name, scopes: rec.scopes, site: rec.site, via: 'http', ...(holder !== rec.id ? { session: holder } : {}) } : undefined;
  };
  /** Files of the draft also open with the ticket that a preview page writes into their addresses. */
  const seesDraft = (c: Context, slug: string): boolean => {
    const ticket = c.req.query('ticket');
    if (ticket) return !!platform.instance.verifyPreviewTicket(ticket, slug, 'files');
    const actor = previewer(c, slug, 'file');
    return !!actor && (!actor.site || actor.site === slug);
  };
  const previewRedirect = (c: Context, location: string, status = 303) => {
    for (const [k, v] of Object.entries(PREVIEW_HEADERS)) c.header(k, v);
    return c.redirect(location, status as any);
  };
  const previewDenied = (c: Context) => c.json({ ok: false, error: { code: 'unauthorized', message: 'Preview needs a token for this site.', fix: 'POST /_kz/preview-entry with "Authorization: Bearer <token>", or open /_kz/preview-entry?token=<token>&site=<site>&path=/.' } }, 401, PREVIEW_HEADERS);
  app.post('/_kz/preview-entry', (c) => {
    const slug = openPreview(c, authenticate(c, 'http'));
    if (!slug) return previewDenied(c);
    return c.json({ ok: true, data: { site: slug, url: previewUrl(c, slug, c.req.query('path') ?? '/'), expiresIn: PREVIEW_TTL_MS / 1000 } }, 200, PREVIEW_HEADERS);
  });
  app.get('/_kz/preview-entry', (c) => {
    const slug = openPreview(c, authenticate(c, 'http', true));
    if (!slug) return previewDenied(c);
    return previewRedirect(c, previewUrl(c, slug, c.req.query('path') ?? '/'));
  });
  app.get('/_kz/preview/*', (c) => {
    const path = c.req.path.slice('/_kz/preview'.length) || '/';
    // Old links carry ?token=: trade it for the cookie once and drop it from the URL.
    if (c.req.query('token') !== undefined) {
      const slug = openPreview(c, authenticate(c, 'http', true));
      if (!slug) return previewDenied(c);
      return previewRedirect(c, previewUrl(c, slug, path));
    }
    const actor = previewer(c, previewSlug(c), 'page');
    const slug = previewSlug(c, actor);
    if (!actor || !slug || (actor.site && actor.site !== slug)) return previewDenied(c);
    const site = platform.site(slug);
    const headers = { 'content-security-policy': previewCsp(requestOrigin(c)), ...SECURITY_HEADERS, ...PREVIEW_HEADERS };
    const shown = previewData(site, previewAs(c));
    if (!shown) return c.html(unpublishedPage(site.settings().defaultLocale), 503, headers);
    const res = renderPath(shown, path, { origin: domainOrigin(slug, c, shown.settings), canTransform: platform.ports.images.canTransform, now: platform.now(), preview: true });
    if (res.type === 'redirect') return previewRedirect(c, previewUrl(c, slug, res.location), res.status);
    if (res.type === 'file') return c.body(res.body, res.status, { ...headers, 'content-type': res.contentType });
    // The tickets for its files and forms end with what opened this page: the token or the session.
    const ticket = (use: TicketUse) => platform.instance.previewTicket(actor.session ?? actor.id, slug, PREVIEW_TTL_MS, use)?.value;
    return c.html(previewMedia(res.html, shown, { site: slug === siteOf(c) ? undefined : slug, ticket: ticket('files'), forms: ticket('forms') }), res.status, headers);
  });

  // ---- admin UI (static build; hash routing, so only files and index.html are served) ----
  const adminPlaceholder = (c: Context) => c.html(platformPage('Keelzen admin', `<h1>Keelzen admin</h1><p>The admin UI is not built on this server (run <code>npm run build:admin</code>). Sites are built and run by AI agents through MCP: read <a href="/_kz/agent/SKILL.md">/_kz/agent/SKILL.md</a>.</p>`), 200, { 'content-security-policy': STRICT_CSP, 'x-robots-tag': 'noindex' });
  // Cross-Origin-Opener-Policy: a page of the site that opens the admin in a new window gets no hold of that window.
  const adminIndex = async (c: Context) => {
    const body = await platform.ports.assets.admin?.('index.html');
    if (!body) return adminPlaceholder(c);
    const { html, signedIn } = people.adminPage(c, new TextDecoder().decode(body));
    // The page of somebody who is signed in holds the key of their session: no cache may keep it, and no window that opened it may look in.
    return c.html(html, 200, { 'cache-control': signedIn ? 'no-store' : 'no-cache', 'content-security-policy': ADMIN_CSP, 'cross-origin-opener-policy': 'same-origin', 'x-robots-tag': 'noindex', ...SECURITY_HEADERS });
  };
  app.get('/admin', (c) => c.redirect('/admin/', 301));
  app.get('/admin/', adminIndex);
  app.get('/admin/*', async (c) => {
    const rel = c.req.path.slice('/admin/'.length);
    const ext = /\.([a-z0-9]+)$/.exec(rel)?.[1];
    if (!ext) return adminIndex(c);
    const type = ADMIN_TYPES[ext];
    const body = type && rel !== 'index.html' ? await platform.ports.assets.admin?.(rel) : null;
    if (!body) return c.notFound();
    const cache = rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600';
    return c.body(body as unknown as ArrayBuffer, 200, { 'content-type': type!, 'cache-control': cache, 'x-robots-tag': 'noindex', ...SECURITY_HEADERS });
  });

  // ---- first-run setup ----
  const setupHeaders = { 'content-security-policy': STRICT_CSP, 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' };
  const oneSite = platform.ports.registry.maxSites === 1;
  /** Without a key a stranger could take the installation, so nobody can set it up then. How to get one on this runtime, with its commands, is in English. */
  const setupRefused = (L: string) => (platform.opts.setupKey ? undefined : platform.opts.setupRefused ? setupRefusedPage('en', platform.opts.setupRefused) : setupRefusedPage(L, t(L, 'setup.no_key')));
  // ?key= fills in the setup key, so the address printed at start is all a newcomer needs.
  app.get('/_kz/setup', (c) => {
    if (!platform.setupOpen) return c.redirect('/', 302);
    const L = pageLocale(c);
    const refused = setupRefused(L);
    if (refused) return c.html(refused, 403, setupHeaders);
    return c.html(setupPage(L, { oneSite, typed: { key: c.req.query('key') } }), 200, setupHeaders);
  });
  app.post('/_kz/setup', async (c) => {
    if (!platform.setupOpen) return jsonError(c, 409, 'setup_done', 'This instance is already set up.', 'Use an admin token with site.create.');
    const L = pageLocale(c);
    const refused = setupRefused(L);
    if (refused) return c.html(refused, 403, setupHeaders);
    const form = Object.fromEntries(new URLSearchParams(await readLimited(c.req.raw, 8192)));
    if (form.key !== platform.opts.setupKey) return c.html(setupPage(L, { oneSite, typed: { ...form, key: undefined }, error: t(L, form.key ? 'setup.err.key_wrong' : 'setup.err.key_missing') }), 403, setupHeaders);
    const name = (form.name ?? '').trim().slice(0, 120);
    const slug = (form.slug ?? '').trim().toLowerCase();
    try {
      const me = { name: (form.person ?? '').trim(), email: (form.email ?? '').trim(), password: form.password ?? '' };
      const wanted = !!(me.name || me.email || me.password);
      let password: string | undefined;
      if (wanted) {
        if (!me.name || !me.email || !me.password) throw new KzError('incomplete', 'Name, email and password belong together.', 'Fill in all three, or none.');
        if (!people.isSafe(c)) throw new KzError('https_needed', 'Passwords are only sent over https.', 'Open this page with https://.');
        const problem = passwordProblem(me.password, [me.name, me.email, name, slug, form.domain]);
        if (problem) throw passwordError(problem);
        password = await hashPassword(me.password);
        if (!platform.setupOpen) return jsonError(c, 409, 'setup_done', 'This instance is already set up.', 'Use an admin token with site.create.');
      }
      // The person first: a wrong email must not leave a site behind that closes this page.
      const person = password ? platform.people.add({ ...me, role: 'admin', site: null, password }) : undefined;
      let site: Site;
      try {
        site = createSite(platform, 'setup', { slug, name, domains: form.domain ? [form.domain] : [] });
      } catch (e) {
        if (person) platform.people.forget(person.id);
        throw e;
      }
      const { token } = platform.instance.createToken('admin', ['admin'], null);
      platform.instance.journal('setup', 'http', 'setup', JSON.stringify({ slug, name }), true);
      if (person) people.start(c, person, false);
      return c.html(setupDone(L, requestOrigin(c), site, token, person?.email), 200, { 'content-security-policy': STRICT_CSP, 'cache-control': 'no-store' });
    } catch (e) {
      if (e instanceof KzError) return c.html(setupPage(L, { oneSite, typed: form, error: setupError(L, e) }), 400, setupHeaders);
      throw e;
    }
  });

  // ---- media ----
  // Public is what the live snapshot names. What only the draft has goes to those who may preview it, and into no cache.
  /** Not kept by a CDN either: the picture is there right after the publish. */
  const noMedia = (c: Context) => { c.header('cache-control', 'no-store'); return c.notFound(); };
  /**
   * Whose media is asked for: the site of the host, or the one that ?site= names (siteMedia: an admin or a preview on the host of
   * another site). That one answers only who may preview it, also for what is live there: visitors have its own host.
   */
  const mediaSite = (c: Context): { slug: string; guest: boolean } | undefined => {
    const own = siteOf(c);
    const named = c.req.query('site');
    if (!named || named === own) return own ? { slug: own, guest: false } : undefined;
    return platform.instance.hasSite(named) && seesDraft(c, named) ? { slug: named, guest: true } : undefined;
  };
  mountSiteFiles(app, platform, { from: mediaSite, seesDraft, headers: SECURITY_HEADERS, immutable: IMMUTABLE });
  // An address without a file can be that of an old one, with a redirect: files go first, like pages do. The answer is kept by no cache
  // either (noMedia). Not for ?site=: the target is an address of the site of the host.
  app.get('/media/*', async (c, next) => {
    await next();
    const slug = siteOf(c);
    if (c.res.status !== 404 || !slug || (c.req.query('site') ?? slug) !== slug) return;
    const live = loadPublished(platform.site(slug));
    const r = live && urlTableOf(live).redirectOf(c.req.path);
    if (r) c.res = c.redirect(r.to, r.code as any);
  });
  app.get('/media/_v/:sha/:file', async (c) => {
    const m = /^(\d{2,4})\.(avif|webp)$/.exec(c.req.param('file'));
    const sha = c.req.param('sha');
    if (!m || !/^[a-f0-9]{16}$/.test(sha)) return c.notFound();
    const from = mediaSite(c);
    if (!from) return noMedia(c);
    const { slug, guest } = from;
    const site = platform.site(slug);
    const named = (x: MediaItem) => x.sha.startsWith(sha);
    const live = [...(loadPublished(site)?.media.values() ?? [])].find(named);
    const item = live ?? (seesDraft(c, slug) ? site.mediaList().find(named) : undefined);
    const w = Number(m[1]);
    if (!item || !(item.width && (w === item.width || (w < item.width && [480, 800, 1200, 1600, 2000].includes(w))))) return noMedia(c);
    const body = await ensureVariant(platform, slug, item, w, m[2] as 'avif' | 'webp');
    const original = `/media/${item.path}?v=${sha}`;
    if (!body) return c.redirect(fileQuery(original, { site: guest ? slug : undefined, ticket: c.req.query('ticket') }), 302);
    // Cloudflare Images answers with WebP or JPEG when a picture is too big for AVIF: name what the bytes are.
    return c.body(body as unknown as ArrayBuffer, 200, { 'content-type': sniff(body) ?? `image/${m[2]}`, 'cache-control': live && !guest ? IMMUTABLE : 'no-store', ...SECURITY_HEADERS });
  });
  app.get('/media/*', async (c) => {
    const path = tryDecode(c.req.path.slice('/media/'.length));
    if (path === undefined) return c.notFound();
    const from = mediaSite(c);
    if (!from) return noMedia(c);
    const { slug, guest } = from;
    const site = platform.site(slug);
    // The live picture goes first; ?v= names one of the two, as pages and previews do. A visitor who names the one of the draft
    // gets the live one, and no cache may keep that answer: after the publish the address stands for the new picture.
    const v = c.req.query('v');
    const named = (x: MediaItem | undefined) => !!x && (!v || x.sha.startsWith(v));
    const live = loadPublished(site)?.media.get(path);
    const draft = !named(live) && seesDraft(c, slug) ? site.media(path) : undefined;
    const item = named(draft) ? draft : live ?? draft;
    if (!item) return noMedia(c);
    const etag = `"${item.sha.slice(0, 20)}"`;
    if (c.req.header('if-none-match') === etag) return c.body(null, 304);
    const cache = guest || !named(live) ? 'no-store' : live!.replaced && !v ? MEDIA_REVALIDATE : MEDIA_CACHE;
    const headers: Record<string, string> = { 'content-type': item.mime, 'cache-control': cache, etag, ...SECURITY_HEADERS };
    // An SVG is compressed on its way, so its parts would be those of another file; it is small anyway.
    const svg = item.mime === 'image/svg+xml';
    if (svg) headers['content-security-policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
    else headers['accept-ranges'] = 'bytes';
    // If-Range: parts of a file that was replaced since are of no use, so the whole new one is sent.
    const asked = !svg && c.req.method === 'GET' && (c.req.header('if-range') ?? etag) === etag ? c.req.header('range') : undefined;
    const range = rangeOf(asked, item.size);
    if (range === 'none') return c.body(null, 416, { 'content-range': `bytes */${item.size}`, 'accept-ranges': 'bytes', 'cache-control': 'no-store', ...SECURITY_HEADERS });
    const obj = await sendOriginal(platform, slug, item, range);
    if (!obj) return c.notFound();
    if (range) headers['content-range'] = `bytes ${range.start}-${range.end}/${item.size}`;
    if (!svg) headers['content-length'] = String(range ? range.end + 1 - range.start : obj.size);
    return c.body(obj.body as unknown as ArrayBuffer, range ? 206 : 200, headers);
  });

  // ---- machine files + public pages ----
  const publicFile = (kind: 'sitemap' | 'robots' | 'llms') => (c: Context) => {
    const slug = siteOf(c);
    if (!slug) return c.notFound();
    const live = loadPublished(platform.site(slug));
    if (!live) return c.notFound();
    const origin = domainOrigin(slug, c, live.settings);
    if (kind === 'sitemap') return c.body(sitemapXml(live, origin), 200, { 'content-type': 'application/xml; charset=utf-8' });
    if (kind === 'robots') return c.text(robotsTxt(live, origin));
    return c.body(llmsTxt(live, origin), 200, { 'content-type': 'text/markdown; charset=utf-8' });
  };
  // ---- site icon + web app manifest (settings.icon) ----
  for (const file of Object.keys(ICON_FILES)) {
    app.get(file, async (c, next) => {
      const slug = siteOf(c);
      const live = slug ? loadPublished(platform.site(slug)) : null;
      const icon = slug && live ? await iconFile(platform, slug, live, file) : null;
      if (!icon) return next();
      return c.body(icon.body as unknown as ArrayBuffer, 200, { 'content-type': icon.type, 'cache-control': ICON_CACHE, ...SECURITY_HEADERS });
    });
  }
  app.get(MANIFEST_PATH, (c, next) => {
    const slug = siteOf(c);
    const live = slug ? loadPublished(platform.site(slug)) : null;
    if (!live?.settings.icon) return next();
    return c.body(webManifest(live), 200, { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': ICON_CACHE });
  });

  app.get('/sitemap.xml', publicFile('sitemap'));
  app.get('/robots.txt', publicFile('robots'));
  app.get('/llms.txt', publicFile('llms'));

  app.on(['GET', 'HEAD'], '*', (c) => {
    const slug = siteOf(c);
    if (!slug) {
      if (platform.setupOpen) return c.redirect('/_kz/setup', 302);
      return c.html('<!doctype html><title>Unknown site</title><p>No site is configured for this host.</p>', 404, { 'content-security-policy': STRICT_CSP });
    }
    const site: Site = platform.site(slug);
    const live = loadPublished(site);
    if (!live) return c.html(unpublishedPage(site.settings().defaultLocale), 503, { 'retry-after': '300', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'content-security-policy': STRICT_CSP });
    const url = new URL(c.req.url);
    const toPrimary = primaryRedirect(platform, slug, live.settings, c.req.header('host'), url.pathname + url.search);
    if (toPrimary) return c.redirect(toPrimary, 301);
    const sent = url.searchParams.get('sent') ?? undefined;
    // The page names its origin (canonical link, og:url, JSON-LD), and without a domain that is what the client sent as Host.
    const origin = domainOrigin(slug, c, live.settings);
    // The footer names the current year.
    const key = `${slug}:${live.snapshotId}:${live.scriptsFrom ?? ''}:${platform.now().getUTCFullYear()}:${origin}:${c.req.path}`;
    const cached = sent ? undefined : platform.pageCache.get(key);
    let out = cached;
    if (!out) {
      const res = renderPath(live, c.req.path, { origin, canTransform: platform.ports.images.canTransform, now: platform.now(), sent });
      if (res.type === 'redirect') out = { status: res.status, body: '', type: 'redirect', headers: { location: res.location } };
      else {
        const [body, type] = res.type === 'file' ? [res.body, res.contentType] : [res.html, 'text/html; charset=utf-8'];
        out = { status: res.status, body, type, headers: { etag: `"${live.snapshotId}-${sha256Hex(body).slice(0, 16)}"` } };
      }
      if (!sent) platform.pageCache.set(key, out, ['site:' + slug], out.body.length + 200);
    }
    if (out.type === 'redirect') return c.redirect(out.headers!.location!, out.status as any);
    const etag = out.headers?.etag;
    const headers = { 'content-type': out.type, 'cache-control': sent ? 'no-store' : 'public, max-age=0, must-revalidate', 'content-security-policy': publicCsp, ...SECURITY_HEADERS, ...(etag && !sent ? { etag } : {}) };
    if (etag && !sent && c.req.header('if-none-match') === etag) return c.body(null, 304, headers);
    if (c.req.method === 'HEAD') return c.body(null, out.status as any, headers);
    return c.body(out.body, out.status as any, headers);
  });

  app.onError((err, c) => {
    if (err instanceof KzError) return c.json({ ok: false, error: err.toJSON() }, (err.code === 'site_not_found' ? 404 : err.code === 'too_large' ? 413 : 400) as any);
    platform.log('error', 'unhandled request error', { path: c.req.path, error: String((err as Error).stack ?? err) });
    return jsonError(c, 500, 'internal', 'Internal server error.', 'Try again; if it persists, check the server log.');
  });

  return app;
}

/** What a refusal says on the setup page: the words for it there, else those of the server. */
function setupError(L: string, e: KzError): string {
  const key = `setup.err.${e.code}`, words = t(L, key);
  return words === key ? `${e.message} ${e.fix}` : words;
}

function setupRefusedPage(L: string, why: string): string {
  return platformPage(t(L, 'setup.title'), `<h1>${escHtml(t(L, 'setup.no_key.title'))}</h1><p>${escHtml(why)}</p>`, L);
}

/** `typed`: what the fields hold, so that an error does not cost what was written. */
function setupPage(L: string, { oneSite, typed, error }: { oneSite: boolean; typed: Partial<Record<'name' | 'slug' | 'domain' | 'person' | 'email' | 'key', string>>; error?: string }): string {
  const value = (field: keyof typeof typed) => (typed[field] ? ` value="${escAttr(typed[field])}"` : '');
  const say = (key: string) => escHtml(t(L, key));
  return platformPage(t(L, 'setup.title'), `<h1>${say('setup.title')}</h1><p>${say(oneSite ? 'setup.one_site' : 'setup.first_site')}</p>${error ? `<p class="err" role="alert">${escHtml(error)}</p>` : ''}
<form method="post" action="/_kz/setup">
<label>${say('setup.name')}<input name="name" required maxlength="120" placeholder="${EXAMPLES.bakery.name}"${value('name')}></label>
<label>${say('setup.slug')} <small>${say('setup.slug_hint')}</small><input name="slug" required pattern="${htmlPattern('[A-Za-z0-9][A-Za-z0-9-]{0,47}')}" placeholder="${EXAMPLES.bakery.slug}"${value('slug')}></label>
<label>${say('setup.domain')} <small>${say('setup.domain_hint')}</small><input name="domain" placeholder="example.com"${value('domain')}></label>
<fieldset><legend>${say('setup.sign_in')}</legend>
<p><small>${say('setup.sign_in_hint')}</small></p>
<label>${say('setup.person')}<input name="person" maxlength="80" autocomplete="name"${value('person')}></label>
<label>${say('connect.email')}<input name="email" type="email" maxlength="254" autocomplete="username"${value('email')}></label>
<label>${say('connect.password')} <small>${say('setup.password_hint')}</small><input name="password" type="password" minlength="12" autocomplete="new-password"></label></fieldset>
<label>${say('setup.key')} <small>${say('setup.key_hint')}</small><input name="key" type="password" required${value('key')}></label>
<button type="submit">${say('setup.create')}</button></form>`, L);
}

function setupDone(L: string, origin: string, site: Site, token: string, email?: string): string {
  /** `parts`: HTML for the placeholders of the text. */
  const say = (key: string, parts: Record<string, string> = {}) => escHtml(t(L, key)).replace(/\{(\w+)\}/g, (m, k: string) => parts[k] ?? m);
  return platformPage(t(L, 'setup.done'), `<h1>${say('setup.done.site', { site: escHtml(site.settings().name) })}</h1>
${email ? `<p>${say('setup.done.signed_in', { email: `<strong>${escHtml(email)}</strong>` })} <a href="/admin/">${say('setup.done.open')}</a></p>
<p>${say('setup.done.agents')}</p>
` : ''}<p><strong>${say('setup.done.token')}</strong></p><pre>${escHtml(token)}</pre>
<p><strong>${say('setup.done.mcp')}</strong></p><pre>${escHtml(origin)}/mcp</pre>
<p>${say('setup.done.header', { header: '<code>Authorization: Bearer &lt;token&gt;</code>' })}</p><pre>claude mcp add --transport http ${escAttr(site.slug)} ${escHtml(origin)}/mcp --header "Authorization: Bearer ${escHtml(token)}"</pre>
<p>${say('setup.done.ask', { guide: '<a href="/_kz/agent/SKILL.md">/_kz/agent/SKILL.md</a>' })}</p>
<p><strong>${say('setup.done.admin')}</strong> <a href="/admin/">${escHtml(origin)}/admin/</a> ${say(email ? 'setup.done.with_password' : 'setup.done.with_token')}<br><strong>${say('setup.done.your_site')}</strong> <a href="/">${escHtml(origin)}/</a> ${say('setup.done.unpublished')}</p>`, L);
}
