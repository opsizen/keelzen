// Apps that a person connects to /mcp by signing in: discovery, who may ask, the approval page, tokens, and everything that is refused.
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeFetcher } from '../src/adapters/node/fetch.js';
import { listCommands, toolName } from '../src/commands/index.js';
import { createSite } from '../src/commands/site.js';
import { hasScope, Instance, SCOPES, type Actor } from '../src/core/instance.js';
import { MAX_CLIENTS } from '../src/core/oauth.js';
import { ClientDocuments, isDocumentUrl, isLoopback, readClient, sameRedirect, validRedirect } from '../src/core/oauth-clients.js';
import type { SafeFetchOptions } from '../src/core/ports.js';
import { startServer } from '../src/entry/node.js';
import { OAUTH_LIMITS } from '../src/http/oauth.js';
import { uiLocales } from '../src/i18n/index.js';
import { instructions, toolList } from '../src/mcp/server.js';
import { ADMIN, freePort, makeEnv, type Env } from './helpers.js';
import { approve, CALLBACK, connectAndWork, DOCUMENT, DOCUMENT_URL, formOf, pkce, type Send } from './oauth-client.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const HOST = 'demo.test';
const ORIGIN = `https://${HOST}`;
const RESOURCE = `${ORIGIN}/mcp`;
const AUTHORIZE = '/_kz/oauth/authorize';

/** Every description of an app that a test asks for lies at DOCUMENT_URL. */
const serveDocument = (e: Env, doc: unknown = DOCUMENT, status = 200) => {
  const asked: { url: string; opts?: SafeFetchOptions }[] = [];
  e.platform.ports.fetcher = { safeFetch: async (url, opts) => {
    asked.push({ url, opts });
    return { ok: status === 200, status, url, headers: {}, body: new TextEncoder().encode(typeof doc === 'string' ? doc : JSON.stringify(doc)) };
  } };
  return asked;
};
/** A browser without JavaScript: requests to the app by full address, redirects not followed. */
const browser = (e: Env, headers: Record<string, string> = {}): Send => async (url, init) => {
  const u = new URL(url, ORIGIN);
  return e.app.request(u.pathname + u.search, { ...init, headers: { host: u.host, ...headers, ...init?.headers } });
};
const ask = (challenge: string, more: Record<string, string | undefined> = {}) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ client_id: DOCUMENT_URL, redirect_uri: CALLBACK, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', resource: RESOURCE, scope: 'read content design publish', state: 's1', ...more })) if (v !== undefined) q.append(k, v);
  return `${ORIGIN}${AUTHORIZE}?${q}`;
};
const post = async (e: Env, path: string, form: Record<string, string> | string, headers: Record<string, string> = {}, host = HOST) => {
  const r = await e.app.request(path, { method: 'POST', headers: { host, 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: typeof form === 'string' ? form : new URLSearchParams(form).toString() });
  const text = await r.text();
  return { status: r.status, headers: r.headers, body: (text ? JSON.parse(text) : undefined) as any };
};
const token = (e: Env, form: Record<string, string>, host = HOST) => post(e, '/_kz/oauth/token', form, {}, host);
/** Signs in with `key` and returns what the app needs to trade the code. */
const signIn = async (e: Env, key: string, o: { scope?: string; more?: Record<string, string | undefined> } = {}) => {
  const { verifier, challenge } = pkce();
  const r = await approve(browser(e), ask(challenge, o.more), { key, scope: o.scope });
  expect(r.status, await r.clone().text()).toBe(303);
  const code = new URL(r.headers.get('location')!).searchParams.get('code')!;
  return { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: o.more?.client_id ?? DOCUMENT_URL, redirect_uri: o.more?.redirect_uri ?? CALLBACK, resource: RESOURCE };
};
const connect = async (e: Env, key: string, o: { scope?: string; more?: Record<string, string | undefined> } = {}) => {
  const r = await token(e, await signIn(e, key, o));
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { access_token: string; refresh_token: string; scope: string; expires_in: number; token_type: string };
};
const mcp = async (e: Env, bearer: string | undefined, method = 'tools/list', params: unknown = {}, o: { host?: string; headers?: Record<string, string>; query?: string } = {}) => {
  const r = await e.app.request('/mcp' + (o.query ?? ''), { method: 'POST', headers: { host: o.host ?? HOST, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...o.headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return { status: r.status, challenge: r.headers.get('www-authenticate'), body: (await r.json()) as any };
};
const call = async (e: Env, bearer: string, name: string, args: unknown = {}) => (await mcp(e, bearer, 'tools/call', { name, arguments: args })).body.result.structuredContent;
const refreshWith = (refresh_token: string, more: Record<string, string> = {}) => ({ grant_type: 'refresh_token', refresh_token, client_id: DOCUMENT_URL, ...more });
const CHALLENGE = `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp", scope="read content design publish"`;

describe('the official MCP client', () => {
  it('connects on Node by a metadata document and by registration, and is refused after the access was ended', async () => {
    env = await makeEnv();
    const key = env.token(['admin'], null);
    const s = await startServer({ port: await freePort(), host: '127.0.0.1', dataDir: env.dir, images: 'none', quiet: true });
    try {
      s.platform.ports.fetcher = { safeFetch: async (url) => ({ ok: true, status: 200, url, headers: {}, body: new TextEncoder().encode(JSON.stringify(DOCUMENT)) }) };
      const url = `http://127.0.0.1:${(s.server.address() as { port: number }).port}`;
      const cmd = async (name: string, input: unknown = {}) => (await (await fetch(`${url}/api/cmd/${name}`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(input) })).json()).data;
      const end = async () => { await cmd('auth.apps.revoke', { id: (await cmd('auth.apps.list')).apps[0].id }); };
      await connectAndWork({ url, documentUrl: DOCUMENT_URL, key, end });
      await cmd('pages.delete', { id: 'team' });
      await connectAndWork({ url, key, end });
    } finally {
      await s.close();
    }
  });
});

describe('discovery', () => {
  it('leads from /mcp to the endpoints, with https whatever a proxy says', async () => {
    env = await makeEnv();
    for (const headers of [{}, { 'x-forwarded-proto': 'https' }, { 'x-forwarded-proto': 'http' }] as Record<string, string>[]) {
      const none = await mcp(env, undefined, 'tools/list', {}, { headers });
      expect([none.status, none.challenge]).toEqual([401, CHALLENGE]);
    }
    for (const path of ['', '/mcp']) {
      const r = await env.get('/.well-known/oauth-protected-resource' + path);
      expect(await r.json()).toEqual({ resource: RESOURCE, authorization_servers: [ORIGIN], scopes_supported: ['read', 'content', 'design', 'publish'], bearer_methods_supported: ['header'] });
    }
    expect(await (await env.get('/.well-known/oauth-authorization-server')).json()).toEqual({
      issuer: ORIGIN, authorization_endpoint: ORIGIN + AUTHORIZE, token_endpoint: `${ORIGIN}/_kz/oauth/token`, registration_endpoint: `${ORIGIN}/_kz/oauth/register`, revocation_endpoint: `${ORIGIN}/_kz/oauth/revoke`,
      response_types_supported: ['code'], response_modes_supported: ['query'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'], client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
      scopes_supported: ['read', 'content', 'design', 'publish', 'offline_access'], ui_locales_supported: uiLocales(),
    });
  });

  it('keeps http on the own computer, and has nothing for a host without a site', async () => {
    env = await makeEnv();
    expect((await (await env.get('/.well-known/oauth-protected-resource', 'localhost:8080')).json()).resource).toBe('http://localhost:8080/mcp');
    createSite(env.platform, 'test', { slug: 'other', name: 'Other', domains: ['other.test'] });
    for (const path of ['protected-resource', 'protected-resource/mcp', 'authorization-server']) expect((await env.get(`/.well-known/oauth-${path}`, 'unknown.test')).status).toBe(404);
    expect((await mcp(env, undefined, 'tools/list', {}, { host: 'unknown.test' })).challenge).toBe('Bearer');
  });

  it('leaves tokens in the header as they were', async () => {
    env = await makeEnv();
    const key = env.token(['content']);
    expect((await mcp(env, key)).status).toBe(200);
    expect((await mcp(env, undefined, 'tools/list', {}, { query: `?token=${key}` })).status).toBe(200);
    for (const bad of ['kz_' + 'x'.repeat(32), 'kza_' + 'x'.repeat(32), 'nonsense']) {
      const r = await mcp(env, bad);
      expect([r.status, r.challenge]).toEqual([401, CHALLENGE + ', error="invalid_token"']);
    }
  });
});

describe('who may ask', () => {
  it('accepts only answer addresses that are https or on the own computer, and compares them exactly', () => {
    for (const ok of ['https://app.example.com/cb', 'https://app.example.com/cb?x=1', 'http://localhost/callback', 'http://127.0.0.1:4321/cb', 'http://[::1]:9/cb']) expect(validRedirect(ok), ok).toBe(true);
    for (const bad of ['http://app.example.com/cb', 'http://localhost.example.com/cb', 'http://127.0.0.2/cb', 'https:app.example.com/cb', 'https://app.example.com/cb#x', 'https://good.example@evil.example/cb', 'https://app.example.com\\@evil.example/', 'javascript:alert(1)', 'myapp://cb', '/cb', 'https://app.example.com/a b', 'https://app.example.com/"x'])
      expect(validRedirect(bad), bad).toBe(false);
    expect(sameRedirect('http://127.0.0.1/callback', 'http://127.0.0.1:50123/callback')).toBe(true);
    expect(sameRedirect('http://localhost:1/callback', 'http://localhost:2/callback')).toBe(true);
    for (const [a, b] of [['http://127.0.0.1/callback', 'http://localhost/callback'], ['http://127.0.0.1/callback', 'http://127.0.0.1:1/other'], ['https://app.example.com/cb', 'https://app.example.com:8443/cb'], ['https://app.example.com/cb', 'https://app.example.com/cb/'], ['https://app.example.com/cb', 'https://app.example.com/cb?x=1']]) expect(sameRedirect(a!, b!), `${a} ${b}`).toBe(false);
  });

  it('knows which client_id is the address of a description', () => {
    expect(isDocumentUrl(DOCUMENT_URL)).toBe(true);
    for (const bad of ['http://app.example.com/client.json', 'https://app.example.com/', 'https://app.example.com', 'https://a@app.example.com/c.json', 'https://app.example.com/a/../c.json', 'https://APP.example.com/c.json', 'https://app.example.com/c.json#x', 'client_1']) expect(isDocumentUrl(bad), bad).toBe(false);
  });

  it('reads a description from public addresses only, small, without redirects, and keeps it for a short time', async () => {
    const addresses: string[] = [];
    // The strictest case: an installation that lets its owner fetch from private addresses.
    const fetcher = new NodeFetcher({ allowPrivate: true, resolve: async (h) => { addresses.push(h); return [{ address: '10.0.0.5', family: 4 }]; } });
    const docs = new ClientDocuments(() => fetcher, () => 0);
    for (const id of [DOCUMENT_URL, 'https://127.0.0.1/client.json', 'https://[::1]/client.json', 'https://169.254.169.254/latest/meta-data', 'https://intranet/client.json']) await expect(docs.get(id), id).rejects.toMatchObject({ code: 'url_forbidden' });
    expect(addresses).toEqual(['app.example.com']);

    let now = 0;
    env = await makeEnv({ now: () => new Date(now) });
    const asked = serveDocument(env);
    const { documents } = env.platform.oauth;
    expect(await documents.get(DOCUMENT_URL)).toEqual({ id: DOCUMENT_URL, name: 'Example Assistant', redirectUris: DOCUMENT.redirect_uris });
    expect(asked[0]!.opts).toMatchObject({ publicOnly: true, maxRedirects: 0, maxBytes: 5120, timeoutMs: 5000 });
    await documents.get(DOCUMENT_URL);
    expect(asked.length).toBe(1);
    now = 11 * 60_000;
    await documents.get(DOCUMENT_URL);
    expect(asked.length).toBe(2);
  });

  it('refuses a description that is not the one of this address, or of an app that needs a secret', async () => {
    env = await makeEnv();
    const { challenge } = pkce();
    const { token_endpoint_auth_methods_supported: _, ...single } = DOCUMENT;
    for (const [what, doc, status] of [
      ['another client_id', { ...DOCUMENT, client_id: 'https://app.example.com/other.json' }], ['not found', DOCUMENT, 404], ['no JSON', '<html>'], ['a list', []],
      ['only a signed method', single], ['a secret', { ...DOCUMENT, client_secret: 'x' }], ['an unsafe answer address', { ...DOCUMENT, redirect_uris: [CALLBACK, 'http://app.example.com/cb'] }],
      ['no answer address', { ...DOCUMENT, redirect_uris: [] }], ['another grant', { ...DOCUMENT, grant_types: ['client_credentials'] }],
    ] as [string, unknown, number?][]) {
      const asked = serveDocument(env, doc, status);
      const r = await browser(env)(ask(challenge));
      expect([what, r.status, r.headers.get('location'), asked.length]).toEqual([what, 400, null, 1]);
      const html = await r.text();
      expect(html).toContain('cannot be read');
      expect(html).not.toContain('app.example.com/connector');
    }
  });

  it('takes the name of an app as one line of plain text', () => {
    const name = (client_name: unknown) => readClient('x', { client_name, redirect_uris: [CALLBACK] }).name;
    expect(name('  Chat\u202eGPT\n\u200b(owner)\t')).toBe('Chat GPT (owner)');
    expect([...name('é'.repeat(200))].length).toBe(60);
    expect([name(undefined), name('\u200b')]).toEqual(['app.example.com', 'app.example.com']);
  });

  const register = (e: Env, doc: unknown, ip = '198.51.100.1') => post(e, '/_kz/oauth/register', JSON.stringify(doc), { 'content-type': 'application/json', 'x-test-ip': ip });
  const REGISTRATION = { client_name: 'Example Assistant', redirect_uris: [CALLBACK] };

  it('registers public clients, with their addresses checked', async () => {
    env = await makeEnv();
    const r = await register(env, { ...REGISTRATION, token_endpoint_auth_method: 'client_secret_basic', scope: 'admin' });
    expect(r.status).toBe(201);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.body).toMatchObject({ client_name: 'Example Assistant', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] });
    expect(r.body).not.toHaveProperty('client_secret');
    expect((await browser(env)(ask(pkce().challenge, { client_id: r.body.client_id }))).status).toBe(200);
    for (const redirect_uris of [undefined, [], [CALLBACK, 'http://app.example.com/cb'], ['javascript:alert(1)'], ['cursor://app/callback'], 'https://app.example.com/cb']) expect((await register(env, { ...REGISTRATION, redirect_uris })).body.error, String(redirect_uris)).toBe('invalid_redirect_uri');
    expect((await register(env, { ...REGISTRATION, grant_types: ['implicit'] })).body.error).toBe('invalid_client_metadata');
    expect((await register(env, [])).body.error).toBe('invalid_client_metadata');
  });

  it('takes the return addresses that docs/assistants.md names, and no other kind', () => {
    const text = fs.readFileSync('docs/assistants.md', 'utf8').split('\n\n').find((p) => p.includes('OAuth and take the answer'))!.replace(/\s+/g, ' ');
    const named = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
    const hosts = named.filter((x) => isLoopback(x));
    expect([named.includes('https://'), named.includes('http://'), hosts]).toEqual([true, true, ['localhost', '127.0.0.1', '[::1]']]);
    for (const uri of ['https://app.example.com/cb', ...hosts.map((h) => `http://${h}:4000/cb`)]) expect(validRedirect(uri), uri).toBe(true);
    const own = named.find((x) => x.endsWith('…'))!.replace('…', 'app/callback');
    expect([own, validRedirect(own)]).toEqual(['cursor://app/callback', false]);
    expect(text).toContain('takes a key in the header');
  });

  it('limits registrations by address and in total, and removes the ones that were never used', async () => {
    let now = Date.parse('2027-01-01T00:00:00Z');
    env = await makeEnv({ now: () => new Date(now) });
    const ids: string[] = [];
    for (let i = 0; i < OAUTH_LIMITS.registrations.max; i++, now++) ids.push((await register(env, REGISTRATION)).body.client_id);
    expect((await register(env, REGISTRATION)).status).toBe(429);
    const used = ids[0]!;
    await connect(env, env.token(['publish']), { more: { client_id: used } });
    const known = async (id: string) => (await browser(env!)(ask(pkce().challenge, { client_id: id }))).status === 200;
    now += 1000;
    for (let i = ids.length; i < MAX_CLIENTS + 5; i++) expect((await register(env, REGISTRATION, `198.51.100.${2 + Math.floor(i / 15)}`)).status).toBe(201);
    const count = () => env!.platform.instance.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM oauth_clients')!.n;
    expect(count()).toBe(MAX_CLIENTS);
    // The oldest unused ones made room, never the one that somebody uses.
    expect([await known(used), await known(ids.at(-1)!)]).toEqual([true, true]);
    expect(await Promise.all(ids.slice(1, 8).map(known))).toEqual([false, false, false, false, false, true, true]);
    now += 24 * 3600_000 + 1;
    await register(env, REGISTRATION);
    expect(count()).toBe(2);
    expect(await known(used)).toBe(true);
    expect((await token(env, refreshWith('kzr_x', { client_id: ids.at(-1)! }))).body.error).toBe('invalid_client');
  });
});

describe('the approval page', () => {
  it('says who asks, where the access goes, for which website and what it means, without JavaScript', async () => {
    env = await makeEnv();
    serveDocument(env);
    const r = await browser(env)(ask(pkce().challenge));
    const html = await r.text();
    for (const text of ['Example Assistant asks for access to your website', '<strong>app.example.com</strong>', '<strong>Demo Salon</strong> (demo.test)', 'Prepare changes, I publish them myself', 'Change and publish', 'read, mark and delete the messages', 'type="password" autocomplete="current-password"', 'autocomplete="username"']) expect(html).toContain(text);
    expect(html).not.toContain('<script');
    expect(formOf(html)).toMatchObject({ choices: ['design', 'publish'], checked: 'design' });
    const csp = r.headers.get('content-security-policy')!;
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("form-action 'self' https:;");
    expect(csp).not.toContain('script-src');
    expect([r.headers.get('x-frame-options'), r.headers.get('cache-control'), r.headers.get('referrer-policy')]).toEqual(['DENY', 'no-store', 'no-referrer']);
    expect(r.headers.get('set-cookie')).toMatch(/^__Host-kz_oauth=[a-f0-9]{32}; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
  });

  it('speaks the language of the browser, or the one of the link on it', async () => {
    env = await makeEnv();
    serveDocument(env);
    const url = ask(pkce().challenge, { state: 'a b+c&d' });
    const vi = await (await browser(env, { 'accept-language': 'pt-BR, vi-VN;q=0.8, en;q=0.5' })(url)).text();
    expect(vi).toContain('<html lang="vi">');
    expect(vi).toContain('Soạn thay đổi, tôi tự đăng lên');
    const link = /<a href="([^"]*)" lang="en"/.exec(vi)![1]!.replace(/&amp;/g, '&');
    const en = await (await browser(env, { 'accept-language': 'vi' })(new URL(link, url).href)).text();
    expect(en).toContain('<html lang="en">');
    expect(new URLSearchParams(link).get('state')).toBe('a b+c&d');
  });

  it('warns about a program on the own computer, and shows where a description lies elsewhere', async () => {
    env = await makeEnv();
    serveDocument(env);
    const r = await browser(env)(ask(pkce().challenge, { redirect_uri: 'http://127.0.0.1:50123/callback' }));
    const html = await r.text();
    expect(html).toContain('<strong>127.0.0.1:50123</strong> (a program on this computer)');
    expect(html).toContain('<dt>Described at</dt><dd>app.example.com</dd>');
    expect(r.headers.get('content-security-policy')).toContain("form-action 'self' https: http:;");
  });

  it('offers no more than what was asked, and never admin', async () => {
    env = await makeEnv();
    serveDocument(env);
    const choices = async (scope: string | undefined) => { const f = formOf(await (await browser(env!)(ask(pkce().challenge, { scope }))).text()); return [f.choices.join(' '), f.checked]; };
    expect(await choices(undefined)).toEqual(['design publish', 'design']);
    expect(await choices('offline_access')).toEqual(['design publish', 'design']);
    expect(await choices('read content design publish admin openid')).toEqual(['design publish', 'design']);
    expect(await choices('read content design')).toEqual(['design', 'design']);
    expect(await choices('read content')).toEqual(['content', 'content']);
    expect(await choices('read')).toEqual(['read', 'read']);
    // A form that somebody changed gets no more either.
    const url = ask(pkce().challenge, { scope: 'read content' });
    for (const scope of ['publish', 'admin', '']) {
      const r = await approve(browser(env), url, { key: env.token(['admin'], null), scope });
      expect([r.status, r.headers.get('location')]).toEqual([400, null]);
    }
  });

  it('answers a mistake of the app only through a link, with the issuer in it', async () => {
    env = await makeEnv();
    serveDocument(env);
    const { challenge, verifier } = pkce();
    for (const [error, more] of [
      ['invalid_request', { code_challenge: undefined, code_challenge_method: undefined }], ['invalid_request', { code_challenge_method: undefined }], ['invalid_request', { code_challenge_method: 'plain', code_challenge: verifier }],
      ['invalid_request', { code_challenge: 'short' }], ['invalid_request', { response_type: undefined }], ['unsupported_response_type', { response_type: 'token' }], ['invalid_request', { response_mode: 'fragment' }],
      ['invalid_target', { resource: 'https://other.test/mcp' }], ['invalid_target', { resource: ORIGIN + '/' }], ['invalid_scope', { scope: 'admin' }],
    ] as [string, Record<string, string | undefined>][]) {
      const r = await browser(env)(ask(challenge, { ...more, state: 'x"&<y' }));
      expect([r.status, r.headers.get('location')], JSON.stringify(more)).toEqual([400, null]);
      const html = await r.text();
      expect(html).not.toContain('<form');
      const back = new URL(/<a href="(https:\/\/app\.example\.com[^"]*)"/.exec(html)![1]!.replace(/&amp;/g, '&'));
      expect([back.searchParams.get('error'), back.searchParams.get('state'), back.searchParams.get('iss')], JSON.stringify(more)).toEqual([error, 'x"&<y', ORIGIN]);
      // And the same for a form that is sent to such an address.
      expect((await browser(env)(ask(challenge, more), { method: 'POST', body: 'decision=allow' })).status).toBe(400);
    }
  });

  it('gives an unknown address no answer at all', async () => {
    env = await makeEnv();
    serveDocument(env);
    const { challenge } = pkce();
    for (const more of [{ redirect_uri: 'https://evil.example/cb' }, { redirect_uri: CALLBACK + '/x' }, { redirect_uri: undefined }, { redirect_uri: 'http://127.0.0.1/other' }, { client_id: 'client_unknown' }, { client_id: undefined }]) {
      for (const init of [{}, { method: 'POST', body: 'decision=cancel' }]) {
        const r = await browser(env)(ask(challenge, more), init);
        expect([r.status, r.headers.get('location')], JSON.stringify(more)).toEqual([400, null]);
        const html = await r.text();
        expect(html).toContain('Nobody got access to your website.');
        expect(html).not.toMatch(/<form|href="(?:https?:|\?[^"]*" rel)/);
      }
    }
    expect((await browser(env)(`${ask(challenge)}&state=2`)).status).toBe(400);
  });

  it('takes a form only from the page it made', async () => {
    env = await makeEnv();
    serveDocument(env);
    const key = env.token(['publish']);
    const send = browser(env);
    const page = await send(ask(pkce().challenge));
    const cookie = page.headers.get('set-cookie')!.split(';')[0]!;
    const form = formOf(await page.text());
    const body = new URLSearchParams({ form: form.token, scope: 'design', key, decision: 'allow' }).toString();
    const headers = { 'content-type': 'application/x-www-form-urlencoded' };
    const other = ask(pkce().challenge);
    for (const [url, h, b] of [[form.action, {}, body], [form.action, { cookie: '__Host-kz_oauth=' + '0'.repeat(32) }, body], [other, { cookie }, body], [form.action, { cookie }, body.replace(/form=\w+/, 'form=')]] as const) {
      const r = await send(url, { method: 'POST', headers: { ...headers, ...h }, body: b });
      expect([r.status, r.headers.get('location')]).toEqual([403, null]);
    }
    expect((await send(form.action, { method: 'POST', headers: { ...headers, cookie }, body })).status).toBe(303);
  });

  it('tells the app that the person said no', async () => {
    env = await makeEnv();
    serveDocument(env);
    const r = await approve(browser(env), ask(pkce().challenge, { state: 'x&y=1 +' }), { key: '', decision: 'cancel' });
    expect(r.status).toBe(303);
    const q = new URL(r.headers.get('location')!).searchParams;
    expect([q.get('error'), q.get('state'), q.get('iss'), q.get('code')]).toEqual(['access_denied', 'x&y=1 +', ORIGIN, null]);
  });

  it('takes no wrong key, none of another site, and gives no more than the key has', async () => {
    env = await makeEnv();
    serveDocument(env);
    createSite(env.platform, 'test', { slug: 'other', name: 'Other', domains: ['other.test'] });
    const revoked = env.platform.instance.createToken('old', ['publish'], 'demo');
    env.platform.instance.revokeToken(revoked.rec.id);
    for (const key of ['', 'kz_' + 'x'.repeat(32), env.token(['publish'], 'other'), revoked.token]) {
      const r = await approve(browser(env, { 'x-test-ip': '198.51.100.7' }), ask(pkce().challenge), { key });
      expect([r.status, r.headers.get('location')]).toEqual([403, null]);
      const html = await r.text();
      expect(html).toContain('This key is wrong');
      if (key) expect(html).not.toContain(key);
    }
    const small = env.token(['content']);
    const url = ask(pkce().challenge);
    for (const scope of ['design', 'publish']) {
      const r = await approve(browser(env), url, { key: small, scope });
      expect([r.status, r.headers.get('location')]).toEqual([403, null]);
      const html = await r.text();
      expect(html).toContain('The most it can give is: Prepare changes to the content');
      expect(html).not.toContain(small);
      // The page now offers what this key can give, for one more click.
      expect(formOf(html)).toMatchObject({ choices: ['content', 'design', 'publish'], checked: 'content' });
    }
    const got = await connect(env, small, { scope: 'content' });
    expect(got.scope).toBe('read content offline_access');
    expect((await call(env, got.access_token, 'tokens_update', { patch: {} })).error.code).toBe('forbidden');
    expect((await call(env, got.access_token, 'pages_list')).ok).toBe(true);
  });

  it('stops after ten tries from one address, also for a right key, and keeps the key out of the journal', async () => {
    let now = Date.parse('2027-01-01T00:00:00Z');
    env = await makeEnv({ now: () => new Date(now) });
    serveDocument(env);
    const key = env.token(['publish']);
    const wrong = 'kz_' + 'w'.repeat(32);
    const tryIt = async (k: string, ip: string) => (await approve(browser(env!, { 'x-test-ip': ip }), ask(pkce().challenge), { key: k })).status;
    for (let i = 0; i < OAUTH_LIMITS.tries.max; i++) expect(await tryIt(wrong, '198.51.100.7')).toBe(403);
    expect(await tryIt(key, '198.51.100.7')).toBe(429);
    expect(await tryIt(key, '198.51.100.8')).toBe(303);
    now += OAUTH_LIMITS.tries.windowMs + 1;
    expect(await tryIt(key, '198.51.100.7')).toBe(303);
    const { entries } = await env.ok('journal.list', { command: 'auth.apps.connect' });
    expect(entries.map((x: any) => x.args)).toEqual([{ app: 'Example Assistant', host: 'app.example.com', scope: 'design' }, { app: 'Example Assistant', host: 'app.example.com', scope: 'design' }]);
    expect(entries[0].actor).toMatch(/^agent \(tok_/);
    const files = (fs.readdirSync(env.dir, { recursive: true, withFileTypes: true }) as fs.Dirent[]).filter((f) => f.isFile());
    for (const f of files) for (const secret of [key, wrong]) expect(fs.readFileSync(`${f.parentPath}/${f.name}`).includes(secret), f.name).toBe(false);
  });
});

describe('codes and tokens', () => {
  it('let the app work as "app (key)" within what was allowed, only at /mcp of its site', async () => {
    env = await makeEnv();
    serveDocument(env);
    const { token: key } = env.platform.instance.createToken('owner', ['publish'], null);
    const got = await connect(env, key);
    expect(got).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'read content design offline_access' });
    expect(await call(env, got.access_token, 'auth_whoami')).toMatchObject({ ok: true, data: { name: 'Example Assistant (owner)', scopes: ['design'], site: 'demo' } });
    expect((await call(env, got.access_token, 'pages_create', { id: 'team', slug: 'team', title: 'Team' })).ok).toBe(true);
    const { entries } = await env.ok('journal.list', { command: 'pages.create' });
    expect(entries[0].actor).toMatch(/^Example Assistant \(owner\) \(app_[a-f0-9]{12}\)$/);
    const refused = await call(env, got.access_token, 'publish');
    expect([refused.error.code, refused.error.fix]).toEqual(['forbidden', 'Ask the owner to do it in the admin (publish there), or to connect the app again and choose "Change and publish".']);
    expect((await mcp(env, got.access_token)).body.result.tools.map((t: any) => t.name)).not.toContain('publish');

    // Nowhere but in the header at /mcp, and never as a refresh token or code.
    expect((await env.app.request('/api/cmd/pages.list', { method: 'POST', headers: { host: HOST, authorization: `Bearer ${got.access_token}` }, body: '{}' })).status).toBe(401);
    expect((await mcp(env, undefined, 'tools/list', {}, { query: `?token=${got.access_token}` })).status).toBe(401);
    expect((await mcp(env, got.refresh_token)).status).toBe(401);

    const can = await connect(env, key, { scope: 'publish' });
    expect(can.scope).toBe('read content design publish offline_access');
    expect((await call(env, can.access_token, 'publish')).ok).toBe(true);
    // No app gets admin, also not with the key of an admin.
    const admin = await connect(env, env.token(['admin'], null), { scope: 'publish' });
    expect((await call(env, admin.access_token, 'site_domains_add', { domain: 'example.com' })).error).toMatchObject({ code: 'forbidden', fix: 'Connected apps never get this. The owner does it in the admin.' });

    const rows = JSON.stringify([...env.platform.instance.db.all('SELECT * FROM oauth_tokens'), ...env.platform.instance.db.all('SELECT * FROM oauth_codes')]);
    for (const secret of [got.access_token, got.refresh_token]) expect(rows).not.toContain(secret);
    expect(rows).not.toMatch(/kz[acr]_/);
  });

  it('open no other site, and no other address of the same site', async () => {
    env = await makeEnv();
    serveDocument(env);
    createSite(env.platform, 'test', { slug: 'other', name: 'Secret Name', domains: ['other.test'] });
    await env.ok('site.domains.add', { domain: 'www.demo.test' });
    const got = await connect(env, env.token(['admin'], null));
    for (const host of ['other.test', 'www.demo.test']) expect((await mcp(env, got.access_token, 'tools/list', {}, { host })).status, host).toBe(401);
    // A header that names another site gets neither its content nor its name.
    const r = await mcp(env, got.access_token, 'tools/call', { name: 'site_get', arguments: {} }, { headers: { 'x-keelzen-site': 'other' } });
    expect(r.body.result.structuredContent.error.code).toBe('forbidden');
    const init = await mcp(env, got.access_token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }, { headers: { 'x-keelzen-site': 'other' } });
    expect(JSON.stringify(init.body)).not.toContain('Secret Name');
    // The host moves to another site: the grant does not move with it.
    await env.ok('site.domains.remove', { domain: HOST });
    env.platform.instance.addDomain('other', HOST);
    expect((await mcp(env, got.access_token)).status).toBe(401);
  });

  it('refuse a code with another verifier, address, client or resource, and an expired one', async () => {
    let now = Date.parse('2027-01-01T00:00:00Z');
    env = await makeEnv({ now: () => new Date(now) });
    serveDocument(env);
    const key = env.token(['publish']);
    const registered = (await post(env, '/_kz/oauth/register', JSON.stringify({ redirect_uris: [CALLBACK] }), { 'content-type': 'application/json' })).body.client_id;
    await env.ok('site.domains.add', { domain: 'www.demo.test' });
    const good = await signIn(env, key);
    for (const [error, more] of [
      ['invalid_grant', { code_verifier: pkce().verifier }], ['invalid_grant', { redirect_uri: 'http://127.0.0.1/callback' }], ['invalid_grant', { redirect_uri: CALLBACK + '?x=1' }], ['invalid_grant', { client_id: registered }],
      ['invalid_grant', { code: 'kzc_' + 'x'.repeat(32) }], ['invalid_target', { resource: 'https://other.test/mcp' }], ['invalid_client', { client_id: 'client_unknown' }], ['invalid_client', { client_secret: 'x' }],
      ['invalid_request', { code_verifier: '' }], ['invalid_request', { code_verifier: 'short' }], ['invalid_request', { redirect_uri: '' }], ['invalid_request', { client_id: '' }], ['unsupported_grant_type', { grant_type: 'password' }],
    ] as [string, Record<string, string>][]) {
      const r = await token(env, { ...good, ...more });
      expect([r.body.error, r.status >= 400, r.headers.get('cache-control')], JSON.stringify(more)).toEqual([error, true, 'no-store']);
    }
    expect((await token(env, { ...good, resource: '' }, 'www.demo.test')).body.error).toBe('invalid_target');
    expect((await post(env, '/_kz/oauth/token', new URLSearchParams(good) + '&client_id=x')).body.error).toBe('invalid_request');
    expect((await post(env, '/_kz/oauth/token', good, { authorization: 'Basic eDp5' })).status).toBe(401);
    expect((await post(env, '/_kz/oauth/token', JSON.stringify(good), { 'content-type': 'application/json' })).body.error).toBe('invalid_request');
    // None of that used the code up; without `resource` it is for the address it was given for.
    expect((await token(env, { ...good, resource: '' })).status).toBe(200);

    const late = await signIn(env, key);
    now += 5 * 60_000;
    expect((await token(env, late)).body.error).toBe('invalid_grant');
    const orphan = await signIn(env, key);
    env.platform.instance.revokeToken(env.platform.instance.tokens()[0]!.id);
    expect((await token(env, orphan)).body.error).toBe('invalid_grant');
  });

  it('end the grant when a code or an old refresh token comes back', async () => {
    env = await makeEnv();
    serveDocument(env);
    const key = env.token(['publish']);
    const form = await signIn(env, key);
    const first = (await token(env, form)).body;
    expect((await token(env, form)).body.error).toBe('invalid_grant');
    expect((await mcp(env, first.access_token)).status).toBe(401);
    expect((await token(env, refreshWith(first.refresh_token))).body.error).toBe('invalid_grant');

    const a = await connect(env, key);
    const b = (await token(env, refreshWith(a.refresh_token, { resource: RESOURCE, scope: 'publish admin' }))).body;
    expect(b.scope).toBe('read content design offline_access');
    expect((await mcp(env, b.access_token)).status).toBe(200);
    const c = (await token(env, refreshWith(b.refresh_token))).body;
    expect((await token(env, refreshWith(a.refresh_token))).body.error).toBe('invalid_grant');
    for (const t of [a, b, c]) expect((await mcp(env, t.access_token)).status).toBe(401);
    expect((await token(env, refreshWith(c.refresh_token))).body.error).toBe('invalid_grant');
    const { entries } = await env.ok('journal.list', { command: 'auth.apps.revoke' });
    expect(entries.map((x: any) => x.args.why)).toEqual(['an old refresh token came back', 'the code came back']);
    expect(entries[0].actor).toMatch(/^Example Assistant \(agent\) \(app_/);
  });

  it('refuse a refresh token of another app or for another address, and end after 90 days without use', async () => {
    let now = Date.parse('2027-01-01T00:00:00Z');
    env = await makeEnv({ now: () => new Date(now) });
    serveDocument(env);
    const registered = (await post(env, '/_kz/oauth/register', JSON.stringify({ redirect_uris: [CALLBACK] }), { 'content-type': 'application/json' })).body.client_id;
    let got = await connect(env, env.token(['publish']));
    expect((await token(env, refreshWith(got.refresh_token, { client_id: registered }))).body.error).toBe('invalid_grant');
    expect((await token(env, refreshWith(got.refresh_token, { resource: 'https://other.test/mcp' }))).body.error).toBe('invalid_target');
    now += 3600_000;
    expect((await mcp(env, got.access_token)).status).toBe(401);
    for (let i = 0; i < 3; i++) {
      got = (await token(env, refreshWith(got.refresh_token))).body;
      expect((await mcp(env, got.access_token)).status).toBe(200);
      now += 80 * 24 * 3600_000;
    }
    expect((await env.ok('auth.apps.list')).apps.length).toBe(1);
    now += 10 * 24 * 3600_000;
    expect((await token(env, refreshWith(got.refresh_token))).body.error).toBe('invalid_grant');
    expect((await env.ok('auth.apps.list')).apps).toEqual([]);
    // What has ended leaves nothing behind.
    await connect(env, env.token(['publish']));
    const { db } = env.platform.instance;
    expect(['grants', 'tokens', 'codes'].map((t) => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM oauth_${t}`)!.n)).toEqual([1, 2, 1]);
  });

  it('end when the app signs out, when the key is revoked and when the site is deleted', async () => {
    env = await makeEnv();
    serveDocument(env);
    const { instance } = env.platform;
    const { token: key, rec } = instance.createToken('owner', ['publish'], 'demo');
    const out = async (t: { access_token: string }) => (await mcp(env!, t.access_token)).status === 401;
    const signOut = (token: string, more = {}) => post(env!, '/_kz/oauth/revoke', { token, client_id: DOCUMENT_URL, ...more });

    const a = await connect(env, key);
    const other = (await post(env, '/_kz/oauth/register', JSON.stringify({ redirect_uris: [CALLBACK] }), { 'content-type': 'application/json' })).body.client_id;
    expect((await signOut(a.refresh_token, { client_id: other })).body.error).toBe('invalid_grant');
    expect((await signOut('kzr_unknown')).status).toBe(200);
    expect(await out(a)).toBe(false);
    expect((await signOut(a.access_token)).status).toBe(200);
    expect(await out(a)).toBe(true);
    const again = (await token(env, refreshWith(a.refresh_token))).body;
    expect((await signOut(again.refresh_token)).status).toBe(200);
    expect(await out(again)).toBe(true);
    expect((await env.ok('auth.apps.list')).apps).toEqual([]);

    const b = await connect(env, key);
    await env.ok('auth.tokens.revoke', { id: rec.id });
    expect(await out(b)).toBe(true);
    expect((await token(env, refreshWith(b.refresh_token))).body.error).toBe('invalid_grant');

    const c = await connect(env, env.token(['admin'], null));
    await env.ok('site.delete', { slug: 'demo', confirm: 'demo' });
    createSite(env.platform, 'test', { slug: 'demo', name: 'New', domains: [HOST] });
    expect(await out(c)).toBe(true);
    expect((await token(env, refreshWith(c.refresh_token))).body.error).toBe('invalid_grant');
  });
});

describe('connected apps', () => {
  it('are listed with what they may do and their last use, for an admin and whoever connected them', async () => {
    const at = '2027-01-01T00:00:00.000Z';
    env = await makeEnv({ now: () => new Date(at) });
    serveDocument(env);
    const mine = env.platform.instance.createToken('mine', ['publish'], 'demo');
    const theirs = env.platform.instance.createToken('theirs', ['content'], 'demo');
    const a = await connect(env, mine.token);
    const actor = (t: typeof mine): Actor => ({ id: t.rec.id, name: t.rec.name, scopes: t.rec.scopes, site: 'demo', via: 'http' });
    const list = async (as: Actor) => (await env!.ok('auth.apps.list', {}, as)).apps;
    const [app] = await list(ADMIN);
    expect(app).toEqual({ id: expect.stringMatching(/^app_/), name: 'Example Assistant', scope: 'design', key: 'mine', keyId: mine.rec.id, site: 'demo', createdAt: at });
    await mcp(env, a.access_token);
    expect((await list(actor(mine)))[0].lastUsedAt).toBe(at);
    expect(await list(actor(theirs))).toEqual([]);
    expect((await env.run('auth.apps.revoke', { id: app.id }, actor(theirs))).error.code).toBe('app_not_found');
    expect((await mcp(env, a.access_token)).status).toBe(200);
    expect(await env.ok('auth.apps.revoke', { id: app.id }, actor(mine))).toEqual({ revoked: app.id, name: 'Example Assistant' });
    expect((await mcp(env, a.access_token)).status).toBe(401);
  });

  it('come with an upgrade from 1.0.1, which keeps the tokens', async () => {
    env = await makeEnv();
    const key = env.token(['publish']);
    const { db } = env.platform.instance;
    const steps = () => db.get<{ value: string }>("SELECT value FROM meta WHERE key='schema_steps'")!.value;
    const now = steps();
    db.exec("DROP TABLE oauth_clients; DROP TABLE oauth_codes; DROP TABLE oauth_grants; DROP TABLE oauth_tokens; DROP TABLE rate_limits; DROP TABLE people; DROP TABLE sessions; UPDATE meta SET value='1' WHERE key='schema_version'; DELETE FROM meta WHERE key='schema_steps'");
    const upgraded = new Instance(db);
    expect(steps()).toBe(now);
    expect(upgraded.verify(key)).toMatchObject({ name: 'agent', scopes: ['publish'], site: 'demo' });
    expect((await mcp(env, key)).status).toBe(200);
    serveDocument(env);
    expect((await mcp(env, (await connect(env, key)).access_token)).status).toBe(200);
  });
});

describe('what an assistant reads about the tools', () => {
  it('says of every tool whether it changes, replaces or removes something, and whether it reaches the outside', async () => {
    env = await makeEnv();
    const names = (pick: (a: { readOnlyHint: boolean; destructiveHint: boolean; openWorldHint: boolean }) => boolean) => toolList({ platform: env!.platform, actor: ADMIN }).filter((t) => pick(t.annotations)).map((t) => t.name).sort();
    // A new tool must be put in its list here by hand. Reads:
    expect(names((a) => a.readOnlyHint)).toEqual([
      'auth_apps_list', 'auth_tokens_list', 'auth_whoami', 'classes_list', 'components_get', 'components_list', 'deploy_cloudflare_get', 'deploy_cloudflare_preflight', 'discounts_get', 'discounts_list', 'entries_get', 'entries_list', 'fonts_list', 'forms_get', 'forms_list', 'history_list', 'icons_list', 'import_check', 'journal_list',
      'leads_export', 'leads_get', 'leads_list', 'media_list', 'menus_list', 'notifications_get', 'orders_export', 'orders_get', 'orders_list', 'pages_get', 'pages_list', 'paypal_get', 'people_list', 'preview_render', 'products_get', 'products_list', 'products_versions_list', 'publish_pending', 'redirects_list', 'revisions_get', 'revisions_list', 'scripts_get', 'scripts_list', 'sections_get',
      'sections_list', 'shop_get', 'site_get', 'site_guide', 'site_list', 'theme_getCss', 'tokens_get', 'tokens_presets', 'types_list', 'validate',
    ]);
    // Writes that only add:
    expect(names((a) => !a.readOnlyHint && !a.destructiveHint)).toEqual([
      'auth_tokens_create', 'blog_setup', 'entries_create', 'forms_create', 'leads_pull', 'pages_create', 'pages_translate', 'sections_create', 'site_create', 'site_domains_add',
    ]);
    // Everything else replaces, removes or sends something.
    const rest = names((a) => a.destructiveHint);
    for (const n of ['batch', 'sections_update', 'sections_patch', 'pages_update', 'site_update', 'theme_setCss', 'media_upload', 'leads_update', 'leads_delete', 'publish', 'rollback', 'undo', 'auth_tokens_revoke', 'auth_apps_revoke', 'redirects_delete', 'notifications_test']) expect(rest).toContain(n);
    expect(names((a) => a.readOnlyHint && a.destructiveHint)).toEqual([]);
    expect(names((a) => a.openWorldHint)).toEqual(['batch', 'deploy_cloudflare_preflight', 'deploy_cloudflare_publish', 'deploy_cloudflare_rollback', 'discounts_create', 'discounts_update', 'fonts_upload', 'import_check', 'import_wordpress', 'leads_pull', 'leads_renotify', 'media_upload', 'notifications_test', 'orders_add', 'orders_check', 'orders_delete', 'orders_refund', 'orders_resend', 'paypal_check', 'paypal_set', 'people_invite', 'products_set', 'products_versions_fetch', 'products_versions_release', 'products_versions_withdraw', 'publish', 'rollback', 'shop_set']);
  });

  it('offers every key what it may call: of the whole installation only its own websites and who it is', async () => {
    env = await makeEnv();
    serveDocument(env);
    await env.ok('site.create', { slug: 'zinnia', name: 'Zinnia Club', domains: ['zinnia.test'] });
    const whole = listCommands().filter((c) => c.instance).map((c) => toolName(c.name)).sort();
    const offered = async (key: string, host = HOST) => (await mcp(env!, key, 'tools/list', {}, { host })).body.result.tools.map((t: any) => t.name) as string[];
    const sites = async (key: string) => (await call(env!, key, 'site_list')).data.sites.map((s: any) => s.slug);
    for (const scope of SCOPES.filter((s) => s !== 'admin')) {
      const [one, all] = [env.token([scope]), env.token([scope], null)];
      const mine = listCommands().filter((c) => hasScope([scope], c.scope)).map((c) => toolName(c.name));
      for (const key of [one, all]) {
        const names = await offered(key);
        expect(names, scope).toEqual(mine);
        expect(names.filter((n) => whole.includes(n)).sort(), scope).toEqual(['auth_whoami', 'site_list']);
      }
      expect([await sites(one), await sites(all)], scope).toEqual([['demo'], ['demo', 'zinnia']]);
      // At no address does the key of one site learn of the other.
      for (const host of [HOST, 'zinnia.test', 'server.test']) {
        const told = [await mcp(env, one, 'tools/list', {}, { host }), await mcp(env, one, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }, { host })];
        for (const name of ['site_list', 'auth_whoami']) told.push(await mcp(env, one, 'tools/call', { name, arguments: {} }, { host }));
        expect(JSON.stringify(told.map((r) => r.body)), host).not.toMatch(/zinnia/i);
      }
    }
    const root = env.token(['admin'], null);
    expect((await offered(root)).filter((n) => whole.includes(n)).sort()).toEqual(whole);
    // An app has the site of its address, whoever connected it.
    const app = (await connect(env, root)).access_token;
    expect((await offered(app)).filter((n) => whole.includes(n)).sort()).toEqual(['auth_whoami', 'site_list']);
    expect(await sites(app)).toEqual(['demo']);
  });

  it('gets instructions that are complete within 512 characters', () => {
    const long = '🌸'.repeat(120);
    const actor = (scope: 'design' | 'publish'): Actor => ({ id: 'x', name: 'x', scopes: [scope], site: null, via: 'mcp' });
    for (const scope of ['design', 'publish'] as const) {
      const text = instructions(long, actor(scope));
      expect(text.length).toBeLessThanOrEqual(512);
      expect(text).toContain('Call site_guide first');
      expect(text).toMatch(/never inline styles or scripts\.$/);
    }
    expect(instructions('Demo', actor('design'))).toContain('You cannot publish');
    expect(instructions('Demo', actor('publish'))).toContain('Publish only when the site owner asks');
  });
});
