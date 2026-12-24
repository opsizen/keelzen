// Connecting ChatGPT, Claude and other apps to /mcp by signing in: Keelzen is its own authorization server (OAuth 2.1 with PKCE).
//   discovery  /.well-known/oauth-protected-resource[/mcp] (RFC 9728) · /.well-known/oauth-authorization-server (RFC 8414)
//   endpoints  /_kz/oauth/authorize (the approval page) · token · register (RFC 7591) · revoke (RFC 7009)
// What is stored, and for how long, is in core/oauth.ts; which apps and addresses are accepted, in core/oauth-clients.ts.
import type { Context, Hono } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { KzError } from '../core/errors.js';
import { hasScope, type Actor, type TokenRec } from '../core/instance.js';
import { takeRate } from '../core/leads.js';
import { APP_SCOPES, OFFLINE, appScopeOf, scopeText, type AppScope, type Issued, type Refused } from '../core/oauth.js';
import { isDocumentUrl, isLoopback, sameRedirect, validRedirect, type OAuthClient } from '../core/oauth-clients.js';
import type { Platform } from '../core/platform.js';
import { hmacSha256Hex, safeEqual, sha256Hex } from '../core/sha256.js';
import { escAttr, escHtml, randomHex } from '../core/util.js';
import { t } from '../i18n/access.js';
import { langTag, uiLocales } from '../i18n/index.js';
import type { PeopleRoutes } from './people.js';
import { pageLocale, platformPage } from './platform-page.js';

const PATHS = { authorize: '/_kz/oauth/authorize', token: '/_kz/oauth/token', register: '/_kz/oauth/register', revoke: '/_kz/oauth/revoke' };
const RESOURCE_METADATA = '/.well-known/oauth-protected-resource';

/** Per visitor address (hashed). `tries`: access keys on the approval page (passwords have limits of their own: people.ts); `reads`: descriptions of apps fetched for somebody. */
export const OAUTH_LIMITS = {
  tries: { max: 10, windowMs: 10 * 60_000 },
  reads: { max: 30, windowMs: 10 * 60_000 },
  registrations: { max: 20, windowMs: 60 * 60_000 },
};
const MAX_FORM = 16 * 1024;
const NO_STORE = { 'cache-control': 'no-store', pragma: 'no-cache' };
/** The smaller one of what an app asks for and what changes nothing for visitors. */
const SAFE: AppScope = 'design';

export interface Helpers {
  /** The site that serves the host of a request. */
  siteOf: (c: Context) => string | undefined;
  /** Origin of a request as the client sees it. */
  origin: (c: Context) => string;
  ip: (c: Context) => string | undefined;
  readBody: (req: Request, max: number) => Promise<string>;
}

/** Where a request arrived: the site, the issuer and the one address that tokens given here are for. */
interface Here { site: string; issuer: string; resource: string }

/** What the app asks for, after every check. */
interface Ask { client: OAuthClient; redirectUri: string; state?: string; challenge: string; max: AppScope }

export interface OAuthRoutes {
  /** The app behind the access token of a request to /mcp. */
  appOf: (c: Context) => Actor | undefined;
  /** WWW-Authenticate of a 401 from /mcp: where a client finds out how to sign in. */
  challenge: (c: Context) => string;
}

/** Values sent once with a text, by name; undefined when one is sent twice. An empty value counts as not sent (RFC 6749 §3.1). */
function single(q: URLSearchParams): Map<string, string> | undefined {
  const out = new Map<string, string>();
  for (const [k, v] of q) {
    if (!v) continue;
    if (out.has(k)) return undefined;
    out.set(k, v);
  }
  return out;
}

const sameAddress = (a: string, b: string) => { try { return new URL(a).href === b; } catch { return false; } };
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function mountOAuth(app: Hono, platform: Platform, h: Helpers, people: Pick<PeopleRoutes, 'check'>): OAuthRoutes {
  const { oauth, instance } = platform;

  /** Only a loopback host, for trying on one's own computer, keeps plain http: apps ask for https, and not every proxy says that it took it. */
  const here = (c: Context): Here | undefined => {
    const site = h.siteOf(c);
    if (!site) return undefined;
    try {
      const u = new URL(h.origin(c));
      const issuer = isLoopback(u.hostname) || u.hostname.endsWith('.localhost') ? u.origin : new URL(`https://${u.host}`).origin;
      return { site, issuer, resource: `${issuer}/mcp` };
    } catch {
      return undefined;
    }
  };
  const within = (c: Context, what: keyof typeof OAUTH_LIMITS) =>
    takeRate(instance.db, [{ key: `${what}:${sha256Hex(`oauth|${h.ip(c) ?? 'unknown'}`).slice(0, 24)}`, ...OAUTH_LIMITS[what] }], platform.now().getTime(), `${instance.p}rate_limits`);
  const json = (c: Context, body: unknown, status = 200, headers: Record<string, string> = {}) => c.json(body as object, status as 200, { ...NO_STORE, ...headers });
  const jsonError = (c: Context, error: string, error_description: string, status = 400, headers?: Record<string, string>) => json(c, { error, error_description }, status, headers);
  const noSite = (c: Context) => jsonError(c, 'not_found', 'No site is served at this address.', 404);

  // ---- discovery ----
  for (const path of [RESOURCE_METADATA, `${RESOURCE_METADATA}/mcp`]) {
    app.get(path, (c) => {
      const at = here(c);
      return at ? json(c, { resource: at.resource, authorization_servers: [at.issuer], scopes_supported: APP_SCOPES, bearer_methods_supported: ['header'] }) : noSite(c);
    });
  }
  app.get('/.well-known/oauth-authorization-server', (c) => {
    const at = here(c);
    if (!at) return noSite(c);
    return json(c, {
      issuer: at.issuer,
      authorization_endpoint: at.issuer + PATHS.authorize,
      token_endpoint: at.issuer + PATHS.token,
      registration_endpoint: at.issuer + PATHS.register,
      revocation_endpoint: at.issuer + PATHS.revoke,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      scopes_supported: [...APP_SCOPES, OFFLINE],
      ui_locales_supported: uiLocales(),
    });
  });

  // ---- registration ----
  app.post(PATHS.register, async (c) => {
    if (!here(c)) return noSite(c);
    if (!within(c, 'registrations')) return jsonError(c, 'temporarily_unavailable', 'Too many registrations from this address. Try again in an hour.', 429, { 'retry-after': '3600' });
    let doc: unknown;
    try { doc = JSON.parse(await h.readBody(c.req.raw, MAX_FORM)); } catch { /* answered below */ }
    if (!isObject(doc)) return jsonError(c, 'invalid_client_metadata', 'Send a JSON object with redirect_uris and client_name.');
    try {
      const client = oauth.register(doc);
      return json(c, {
        client_id: client.id, client_id_issued_at: Math.floor(platform.now().getTime() / 1000), client_name: client.name, redirect_uris: client.redirectUris,
        grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
      }, 201);
    } catch (e) {
      if (!(e instanceof KzError)) throw e;
      return jsonError(c, e.code, `${e.message} ${e.fix}`, e.code === 'temporarily_unavailable' ? 503 : 400);
    }
  });

  // ---- approval page ----
  /** The answer to the app. It always names the issuer, so that an app that knows several servers cannot be led to another one (RFC 9207). */
  const answer = (at: Here, redirectUri: string, state: string | undefined, values: Record<string, string>) =>
    `${redirectUri}${redirectUri.includes('?') ? '&' : '?'}${new URLSearchParams({ ...values, ...(state ? { state } : {}), iss: at.issuer })}`;

  /**
   * `answersTo`: where the form or link of the page may lead. A browser checks form-action for the redirect after a form too, and an app may go on
   * from its address to another one of its own. No Cross-Origin-Opener-Policy: apps open this page in a small window and wait there for the
   * answer, and with that header the browser cuts the window off from them for good.
   */
  const page = (c: Context, title: string, body: string, status = 200, answersTo?: string) => c.html(platformPage(title, `${body}${languageLink(c)}`, localeOf(c)), status as 200, {
    ...NO_STORE,
    'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'${answersTo ? ` https:${answersTo.startsWith('http:') ? ' http:' : ''}` : ''}; base-uri 'none'; frame-ancestors 'none'`,
    'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex',
  });
  const localeOf = (c: Context) => pageLocale(c, new URL(c.req.url).searchParams.get('ui_locales') ?? undefined);
  const languageLink = (c: Context) => {
    const now = localeOf(c);
    return `<p class="langs">${uiLocales().filter((L) => L !== now).map((L) => {
      const q = new URL(c.req.url).searchParams;
      q.set('ui_locales', L);
      return `<a href="?${escAttr(q.toString())}" lang="${langTag(L)}" hreflang="${langTag(L)}">${escHtml(t(L, 'connect.this_language'))}</a>`;
    }).join(' ')}</p>`;
  };
  /** A request that must not be answered to its address: only the person hears about it. */
  const stop = (c: Context, why: string, vars: Record<string, string> = {}, status = 400) => {
    const L = localeOf(c);
    return page(c, t(L, 'connect.stopped'), `<h1>${escHtml(t(L, 'connect.stopped'))}</h1><p class="err" role="alert">${escHtml(t(L, why, vars))}</p><p>${escHtml(t(L, 'connect.nothing_given'))}</p>`, status);
  };
  /**
   * A request with a mistake of the app. The app gets its answer through a link and not by itself: whoever writes an address like this one
   * could else send people from the name of this website to any other (OAuth 2.1 §7.12.2).
   */
  const mistake = (c: Context, at: Here, redirectUri: string, state: string | undefined, error: string, description: string) => {
    const L = localeOf(c);
    const back = answer(at, redirectUri, state, { error, error_description: description });
    return page(c, t(L, 'connect.stopped'), `<h1>${escHtml(t(L, 'connect.stopped'))}</h1><p class="err" role="alert">${escHtml(t(L, 'connect.app_mistake'))}</p><p><code>${escHtml(`${error}: ${description}`)}</code></p><p>${escHtml(t(L, 'connect.nothing_given'))}</p><p><a href="${escAttr(back)}" rel="noreferrer">${escHtml(t(L, 'connect.back_to', { host: new URL(redirectUri).host }))}</a></p>`, 400);
  };

  /** Check a request to the approval page, first whether its address may get an answer at all. */
  const readAsk = async (c: Context, at: Here): Promise<Ask | Response> => {
    const q = single(new URL(c.req.url).searchParams);
    if (!q) return stop(c, 'connect.err.repeated');
    const id = q.get('client_id');
    if (!id) return stop(c, 'connect.err.unknown_app');
    if (isDocumentUrl(id) && !oauth.documents.has(id) && !within(c, 'reads')) return stop(c, 'connect.err.too_many', {}, 429);
    let client: OAuthClient;
    try {
      client = await oauth.client(id);
    } catch (e) {
      if (!(e instanceof KzError)) throw e;
      return isDocumentUrl(id) ? stop(c, 'connect.err.unreadable_app', { address: id }) : stop(c, 'connect.err.unknown_app');
    }
    const redirectUri = q.get('redirect_uri');
    if (!redirectUri || !validRedirect(redirectUri) || !client.redirectUris.some((x) => sameRedirect(x, redirectUri))) return stop(c, 'connect.err.unknown_address', { app: client.name });

    const state = q.get('state');
    const wrong = (error: string, description: string) => mistake(c, at, redirectUri, state, error, description);
    if (!q.has('response_type')) return wrong('invalid_request', 'response_type is missing.');
    if (q.get('response_type') !== 'code') return wrong('unsupported_response_type', 'Only response_type=code is supported.');
    if (q.has('response_mode') && q.get('response_mode') !== 'query') return wrong('invalid_request', 'Only response_mode=query is supported.');
    const challenge = q.get('code_challenge') ?? '';
    if (q.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return wrong('invalid_request', 'PKCE is required: send code_challenge with code_challenge_method=S256.');
    const resource = q.get('resource');
    if (resource && !sameAddress(resource, at.resource)) return wrong('invalid_target', `resource must be ${at.resource}`);
    // Names that Keelzen does not know are left out, and so is admin: no app gets it, whoever asks.
    const asked = (q.get('scope') ?? '').split(' ').filter(Boolean);
    const known = APP_SCOPES.filter((s) => asked.includes(s));
    if (!known.length && asked.some((s) => s !== OFFLINE)) return wrong('invalid_scope', `Known scopes: ${APP_SCOPES.join(' ')} ${OFFLINE}`);
    return { client, redirectUri, ...(state ? { state } : {}), challenge, max: known.at(-1) ?? 'publish' };
  };

  /** Ties a form to the browser that opened it: the page of another website can send neither the cookie nor the value that belongs to it. */
  const nonceCookie = (at: Here) => (at.issuer.startsWith('https:') ? '__Host-kz_oauth' : 'kz_oauth');
  const formToken = (nonce: string, c: Context) => hmacSha256Hex(nonce, new URL(c.req.url).search);

  const approvalPage = (c: Context, at: Here, ask: Ask, o: { error?: string; status?: number; scope?: AppScope; key?: AppScope; email?: string; byKey?: boolean } = {}) => {
    const L = localeOf(c);
    const w = (key: string, vars: Record<string, string> = {}) => escHtml(t(L, `connect.${key}`, vars));
    let nonce = getCookie(c, nonceCookie(at));
    if (!nonce || !/^[a-f0-9]{32}$/.test(nonce)) {
      nonce = randomHex(16);
      setCookie(c, nonceCookie(at), nonce, { path: '/', httpOnly: true, sameSite: 'Lax', secure: at.issuer.startsWith('https:') });
    }
    // A key that is too small adds what it can give.
    const choices = APP_SCOPES.filter((s) => s === o.key || s === ask.max || (s === SAFE && hasScope([ask.max], SAFE)));
    const chosen = o.scope && choices.includes(o.scope) ? o.scope : hasScope([ask.max], SAFE) ? SAFE : ask.max;
    const app = ask.client.name;
    const host = new URL(ask.redirectUri);
    const local = isLoopback(host.hostname);
    const from = isDocumentUrl(ask.client.id) ? new URL(ask.client.id).host : undefined;
    const row = (label: string, value: string) => `<dt>${w(label)}</dt><dd>${value}</dd>`;
    const choice = (s: AppScope) => `<label class="choice"><input type="radio" name="scope" value="${s}"${s === chosen ? ' checked' : ''}><span><strong>${w(`may.${s}`)}</strong><small>${w(`may.${s}.more`)}</small></span></label>`;
    const site = platform.site(at.site).settings().name;
    return page(c, t(L, 'connect.title', { app }), `<h1>${w('title', { app })}</h1>
<dl>${row('app', `<strong>${escHtml(app)}</strong>`)}${from && from !== host.host ? row('described_at', escHtml(from)) : ''}${row('answer_to', `<strong>${escHtml(host.host)}</strong>${local ? ` ${w('this_computer')}` : ''}`)}${row('website', `<strong>${escHtml(site)}</strong> (${escHtml(new URL(at.issuer).host)})`)}</dl>
<p>${w(local ? 'only_if_program' : 'only_if', { app })}</p>
${o.error ? `<p class="err" role="alert">${escHtml(o.error)}</p>\n` : ''}<form method="post" action="${escAttr(PATHS.authorize + new URL(c.req.url).search)}">
<input type="hidden" name="form" value="${formToken(nonce, c)}">
<fieldset><legend>${w('what', { app })}</legend>
${choices.map(choice).join('\n')}
<p><small>${w('never')}</small></p></fieldset>
${signInFields(at, w, o)}
<div class="buttons"><button type="submit" name="decision" value="allow">${w('allow')}</button><button type="submit" name="decision" value="cancel" class="quiet" formnovalidate>${w('cancel')}</button></div></form>
<p><small>${w('end')}</small></p>`, o.status ?? 200, ask.redirectUri);
  };

  /**
   * Who allows it signs in here, also when they are signed in to the admin: a script on a page of this website could else press the button
   * for them. Until somebody has a password there is only the access token.
   */
  const signInFields = (at: Here, w: (key: string) => string, o: { email?: string; byKey?: boolean }) => {
    const key = (autocomplete: string, more = '') => `<label>${w('key')} <small>${w('key_hint')}</small><input name="key" type="password" autocomplete="${autocomplete}" autocapitalize="off" spellcheck="false"${more}></label>`;
    if (!platform.people.anyPassword) return `<input class="vh" name="username" value="${escAttr(new URL(at.issuer).host)}" autocomplete="username" readonly tabindex="-1" aria-hidden="true">\n${key('current-password', ' required')}`;
    return `<fieldset><legend>${w('sign_in')}</legend>
<label>${w('email')}<input name="email" type="email" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="254"${o.email ? ` value="${escAttr(o.email)}"` : ''}></label>
<label>${w('password')}<input name="password" type="password" autocomplete="current-password"></label></fieldset>
<details${o.byKey ? ' open' : ''}><summary>${w('use_key')}</summary>${key('off')}</details>`;
  };

  app.get(PATHS.authorize, async (c) => {
    const at = here(c);
    if (!at) return noSite(c);
    const ask = await readAsk(c, at);
    return ask instanceof Response ? ask : approvalPage(c, at, ask);
  });

  app.post(PATHS.authorize, async (c) => {
    const at = here(c);
    if (!at) return noSite(c);
    const ask = await readAsk(c, at);
    if (ask instanceof Response) return ask;
    const L = localeOf(c);
    const form = new URLSearchParams(await h.readBody(c.req.raw, MAX_FORM));
    const nonce = getCookie(c, nonceCookie(at));
    if (!nonce || !safeEqual(formToken(nonce, c), form.get('form') ?? '')) return approvalPage(c, at, ask, { error: t(L, 'connect.err.form'), status: 403 });
    const send = (values: Record<string, string>) => {
      for (const [k, v] of Object.entries({ ...NO_STORE, 'referrer-policy': 'no-referrer' })) c.header(k, v);
      return c.redirect(answer(at, ask.redirectUri, ask.state, values), 303);
    };
    if (form.get('decision') !== 'allow') return send({ error: 'access_denied', error_description: 'The person did not allow it.' });

    const scope = APP_SCOPES.find((s) => s === form.get('scope') && hasScope([ask.max], s));
    const typedKey = (form.get('key') ?? '').trim(), email = (form.get('email') ?? '').trim().slice(0, 254);
    const byKey = !!typedKey || !platform.people.anyPassword;
    const again = (why: string, status: number, vars: Record<string, string | number> = {}) => approvalPage(c, at, ask, { error: t(L, `connect.err.${why}`, vars), status, scope, email, byKey });
    /** Who allows it: the person, or the access token as before. */
    let key: Pick<TokenRec, 'id' | 'name' | 'scopes' | 'site'> | undefined;
    if (byKey) {
      if (!within(c, 'tries')) return again('too_many', 429);
      key = instance.verify(typedKey);
      if (!key || (key.site && key.site !== at.site)) return again('key', 403);
    } else {
      const r = await people.check(c, email, form.get('password') ?? '');
      if (r === 'wrong') return again('sign_in', 403);
      if (r === 'https_needed') return again('https', 400);
      if ('wait' in r) return again('wait', 429, { minutes: Math.ceil(r.wait / 60_000) });
      if (r.person.site && r.person.site !== at.site) return again('other_site', 403);
      key = { ...r.person, scopes: [r.person.role] };
    }
    if (!scope) return again('choose', 400);
    const most = appScopeOf(key.scopes);
    if (!hasScope([most], scope)) return approvalPage(c, at, ask, { error: t(L, byKey ? 'connect.err.small_key' : 'connect.err.small_role', { most: t(L, `connect.may.${most}`) }), status: 403, scope: most, key: most, email, byKey });
    const code = oauth.createCode({ client: ask.client, redirectUri: ask.redirectUri, challenge: ask.challenge, resource: at.resource, site: at.site, scope, key });
    platform.site(at.site).journal(`${key.name} (${key.id})`, 'http', 'auth.apps.connect', JSON.stringify({ app: ask.client.name, host: new URL(ask.redirectUri).host, scope }), true);
    return send({ code });
  });

  // ---- tokens ----
  /** The form of a request to the token or revocation endpoint with the client_id of a public client, or the answer that refuses it. */
  const readForm = async (c: Context): Promise<{ at: Here; form: Map<string, string>; clientId: string } | Response> => {
    const at = here(c);
    if (!at) return noSite(c);
    if (!/^application\/x-www-form-urlencoded\b/i.test(c.req.header('content-type') ?? '')) return jsonError(c, 'invalid_request', 'Send application/x-www-form-urlencoded.');
    const form = single(new URLSearchParams(await h.readBody(c.req.raw, MAX_FORM)));
    if (!form) return jsonError(c, 'invalid_request', 'A parameter is sent twice.');
    if (c.req.header('authorization')) return jsonError(c, 'invalid_client', 'Apps have no secret here: send only client_id, in the form.', 401, { 'www-authenticate': 'Basic realm="keelzen"' });
    if (form.has('client_secret') || form.has('client_assertion')) return jsonError(c, 'invalid_client', 'Apps have no secret here: send only client_id.', 401);
    const clientId = form.get('client_id');
    if (!clientId) return jsonError(c, 'invalid_request', 'client_id is missing.');
    if (!oauth.knows(clientId)) return jsonError(c, 'invalid_client', 'This client_id is not registered here. Register again.', 401);
    return { at, form, clientId };
  };
  const issued = (c: Context, r: Issued | Refused) => {
    if (r === 'invalid_target') return jsonError(c, r, 'The grant is for another address.');
    if (r === 'invalid_grant') return jsonError(c, r, 'The code or refresh token is not valid, was used before, or its access has ended.');
    return json(c, { access_token: r.access, token_type: 'Bearer', expires_in: r.expiresIn, refresh_token: r.refresh, scope: scopeText(r.scope) });
  };
  app.post(PATHS.token, async (c) => {
    const req = await readForm(c);
    if (req instanceof Response) return req;
    const { at, form, clientId } = req;
    const missing = (name: string) => jsonError(c, 'invalid_request', `${name} is missing or not valid.`);
    const resource = form.get('resource');
    if (resource && !sameAddress(resource, at.resource)) return jsonError(c, 'invalid_target', `resource must be ${at.resource}`);
    const type = form.get('grant_type');
    if (type === 'authorization_code') {
      const code = form.get('code');
      const redirectUri = form.get('redirect_uri');
      const verifier = form.get('code_verifier');
      if (!code) return missing('code');
      if (!redirectUri) return missing('redirect_uri');
      if (!verifier || !/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return missing('code_verifier');
      return issued(c, oauth.exchange(code, { clientId, redirectUri, resource: at.resource, verifier }));
    }
    if (type === 'refresh_token') {
      const token = form.get('refresh_token');
      return token ? issued(c, oauth.refresh(token, { clientId, resource: at.resource })) : missing('refresh_token');
    }
    return type ? jsonError(c, 'unsupported_grant_type', 'Use authorization_code or refresh_token.') : missing('grant_type');
  });
  app.post(PATHS.revoke, async (c) => {
    const req = await readForm(c);
    if (req instanceof Response) return req;
    const token = req.form.get('token');
    if (!token) return jsonError(c, 'invalid_request', 'token is missing.');
    if (!oauth.revoke(token, req.clientId)) return jsonError(c, 'invalid_grant', 'The token belongs to another app.');
    return c.body(null, 200, NO_STORE);
  });

  return {
    appOf: (c) => {
      const at = here(c);
      const token = /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '')?.[1];
      return at && token ? oauth.verify(token, at) : undefined;
    },
    challenge: (c) => {
      const at = here(c);
      if (!at) return 'Bearer';
      const bad = c.req.header('authorization') || c.req.query('token') !== undefined;
      return `Bearer resource_metadata="${at.issuer}${RESOURCE_METADATA}/mcp", scope="${APP_SCOPES.join(' ')}"${bad ? ', error="invalid_token"' : ''}`;
    },
  };
}
