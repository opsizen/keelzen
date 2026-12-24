// The two sides of connecting an app, for tests: an app that knows only the address of /mcp, made with the OAuth client of the
// official MCP SDK, and a person who fills in the approval page without JavaScript.
import { expect } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { base64Encode, randomToken } from '../src/core/util.js';
import { sha256Hex } from '../src/core/sha256.js';

export const CALLBACK = 'https://app.example.com/connector/oauth/callback-1';
export const DOCUMENT_URL = 'https://app.example.com/oauth/client.json';
/** What an assistant like ChatGPT has at its client_id. */
export const DOCUMENT = {
  client_id: DOCUMENT_URL, client_name: 'Example Assistant', redirect_uris: [CALLBACK, 'http://127.0.0.1/callback'],
  grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
  token_endpoint_auth_method: 'private_key_jwt', token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
};

export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomToken('', 32);
  const hash = Uint8Array.from(sha256Hex(verifier).match(/../g)!, (h) => parseInt(h, 16));
  return { verifier, challenge: base64Encode(hash).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') };
}

const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The form of an approval page, as a browser reads it. */
export function formOf(html: string): { action: string; token: string; choices: string[]; checked: string | undefined } {
  const radios = [...html.matchAll(/<input type="radio" name="scope" value="(\w+)"( checked)?>/g)];
  return {
    action: unescape(/<form method="post" action="([^"]*)"/.exec(html)?.[1] ?? ''),
    token: /<input type="hidden" name="form" value="([^"]*)"/.exec(html)?.[1] ?? '',
    choices: radios.map((m) => m[1]!),
    checked: radios.find((m) => m[2])?.[1],
  };
}

export type Send = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: URLSearchParams | string }) => Promise<Response>;

/** Opens the approval page and sends its form. `send` must not follow redirects. */
export async function approve(send: Send, url: string, o: { key?: string; email?: string; password?: string; scope?: string; decision?: 'allow' | 'cancel' }): Promise<Response> {
  const page = await send(url);
  const html = await page.text();
  expect(page.status, html).toBe(200);
  const form = formOf(html);
  const cookie = page.headers.get('set-cookie')!.split(';')[0]!;
  const body = new URLSearchParams({ form: form.token, scope: o.scope ?? form.checked!, key: o.key ?? '', ...(o.email ? { email: o.email, password: o.password! } : {}), decision: o.decision ?? 'allow' });
  return send(new URL(form.action, url).href, { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
}

/** An app with nothing but the address of /mcp. `documentUrl`: it is known by a metadata document; without it, it registers. */
class App implements OAuthClientProvider {
  readonly redirectUrl = CALLBACK;
  readonly clientMetadata = { client_name: 'Example Assistant', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' };
  asked?: URL;
  client?: OAuthClientInformationMixed;
  saved?: OAuthTokens;
  private secret = '';
  constructor(readonly clientMetadataUrl?: string) {}
  state() { return 'state with + & = and ü'; }
  clientInformation() { return this.client; }
  saveClientInformation(c: OAuthClientInformationMixed) { this.client = c; }
  tokens() { return this.saved; }
  saveTokens(t: OAuthTokens) { this.saved = t; }
  redirectToAuthorization(url: URL) { this.asked = url; }
  saveCodeVerifier(v: string) { this.secret = v; }
  codeVerifier() { return this.secret; }
  invalidateCredentials(what: string) { if (what === 'all' || what === 'tokens') this.saved = undefined; }
}

/** The whole way with the official client: connect, change the draft, refresh, and be refused after the access was ended. */
export async function connectAndWork(o: { url: string; documentUrl?: string; key: string; end: () => Promise<void> }): Promise<void> {
  const app = new App(o.documentUrl);
  const mcp = new URL(`${o.url}/mcp`);
  const client = new Client({ name: 'test', version: '1' });
  const first = new StreamableHTTPClientTransport(mcp, { authProvider: app });
  await expect(client.connect(first)).rejects.toThrow(UnauthorizedError);
  expect(app.asked!.searchParams.get('client_id')).toBe(o.documentUrl ?? app.client!.client_id);
  expect(app.asked!.searchParams.get('resource')).toBe(mcp.href);

  const send: Send = (url, init) => fetch(url, { ...init, redirect: 'manual' });
  const answer = await approve(send, app.asked!.href, { key: o.key });
  expect(answer.status, await answer.clone().text()).toBe(303);
  const back = new URL(answer.headers.get('location')!);
  expect(back.origin + back.pathname).toBe(CALLBACK);
  expect(back.searchParams.get('state')).toBe(app.state());
  expect(back.searchParams.get('iss')).toBe(o.url);
  await first.finishAuth(back.searchParams.get('code')!);
  expect(app.saved!.scope).toBe('read content design offline_access');

  const transport = new StreamableHTTPClientTransport(mcp, { authProvider: app });
  await client.connect(transport);
  expect(client.getInstructions()).toContain('You cannot publish');
  const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })).structuredContent as { ok: boolean; data?: any; error?: any };
  expect((await client.listTools()).tools.map((t) => t.name)).not.toContain('publish');
  expect(await call('pages_create', { id: 'team', slug: 'team', title: 'Our team' })).toMatchObject({ ok: true });
  expect((await call('publish', {})).error.fix).toContain('Change and publish');

  // An access token that is no longer good: the client refreshes by itself.
  const before = app.saved!;
  app.saved = { ...before, access_token: 'kza_' + 'x'.repeat(32) };
  expect((await call('pages_get', { id: 'team' })).data.title).toBe('Our team');
  expect(app.saved!.refresh_token).not.toBe(before.refresh_token);
  expect(app.saved!.access_token).not.toBe(before.access_token);

  await o.end();
  app.asked = undefined;
  await expect(call('pages_list')).rejects.toThrow(UnauthorizedError);
  expect(app.saved).toBeUndefined();
  expect(app.asked).toBeDefined();
  await client.close();
}
