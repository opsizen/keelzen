// The apps that ask for access to /mcp (ChatGPT, Claude, …): what they say about themselves and where an answer to them may go.
// An app is known by the https address of its description (Client ID Metadata Document), or it registers here (RFC 7591).
// Nothing of that is proven, so no app and no address is trusted in advance: the approval page shows the person where the answer goes.
import { KzError } from './errors.js';
import type { Fetcher } from './ports.js';

export interface OAuthClient {
  id: string;
  name: string;
  redirectUris: string[];
}

/** Limits of what an app may send about itself. */
const MAX_DOCUMENT = 5 * 1024;
const MAX_URI = 2000;
const MAX_REDIRECTS = 10;
const FETCH_MS = 5_000;
/** A description is kept this long, so the approval page and the form it sends read it once. */
const KEEP_MS = 10 * 60_000;
const MAX_KEPT = 100;

export const isLoopback = (hostname: string) => hostname === '127.0.0.1' || hostname === '[::1]' || hostname === 'localhost';

/** An address that may get an answer: https, or http to the computer of the person. Written so that it names the host a browser opens. */
export function validRedirect(uri: string): boolean {
  if (uri.length > MAX_URI || !/^https?:\/\/[^/?#@\\]+([/?]|$)/.test(uri) || !/^[A-Za-z0-9\-._~:/?[\]@!$&'()*+,;=%]+$/.test(uri)) return false;
  try {
    const u = new URL(uri);
    return u.protocol === 'https:' || isLoopback(u.hostname);
  } catch {
    return false;
  }
}

const LOOPBACK_PORT = /^(http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]))(?::\d{1,5})?(?=[/?]|$)/;
/** Exactly the same address. Only a program on the person's computer may answer on any port, because it takes a free one (RFC 8252 §7.3). */
export const sameRedirect = (known: string, uri: string) =>
  known === uri || (LOOPBACK_PORT.test(known) && LOOPBACK_PORT.test(uri) && known.replace(LOOPBACK_PORT, '$1') === uri.replace(LOOPBACK_PORT, '$1'));

/** A client_id that is the address of a description. It is compared as text, so it must be written the way a browser writes it. */
export function isDocumentUrl(id: string): boolean {
  if (id.length > 500 || id.includes('#')) return false;
  try {
    const u = new URL(id);
    return u.protocol === 'https:' && u.href === id && u.pathname !== '/' && !u.username && !u.password;
  } catch {
    return false;
  }
}

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** A name on one line, without characters that nobody sees or that turn the text around. */
const plainName = (v: unknown) => (typeof v === 'string' ? [...v.replace(/[\p{C}\p{Z}]+/gu, ' ').trim()].slice(0, 60).join('') : '');

/** Name and answer addresses of a description or registration (both have the members of RFC 7591 §2). */
export function readClient(id: string, doc: Record<string, unknown>): OAuthClient {
  const refuse = (code: string, message: string, fix: string): never => { throw new KzError(code, message, fix); };
  const uris = doc.redirect_uris;
  if (!strings(uris) || !uris.length || uris.length > MAX_REDIRECTS || !uris.every(validRedirect))
    return refuse('invalid_redirect_uri', `redirect_uris must have 1 to ${MAX_REDIRECTS} addresses, each https or http on localhost, 127.0.0.1 or [::1].`, 'Send full addresses without a user name or fragment.');
  for (const [key, need] of [['grant_types', 'authorization_code'], ['response_types', 'code']] as const) {
    const have = doc[key];
    if (have !== undefined && !(strings(have) && have.includes(need))) refuse('invalid_client_metadata', `${key} must include ${need}.`, 'Keelzen gives access only after a person allowed it.');
  }
  return { id, name: plainName(doc.client_name) || new URL(uris[0]!).hostname, redirectUris: uris };
}

/** Reads the descriptions of apps from their addresses and keeps the good ones for a short time. */
export class ClientDocuments {
  private readonly kept = new Map<string, { until: number; client: OAuthClient }>();
  constructor(private readonly fetcher: () => Fetcher, private readonly now: () => number) {}

  has(id: string): boolean {
    return (this.kept.get(id)?.until ?? 0) > this.now();
  }

  /** Throws a KzError when the address does not answer with a description of an app that Keelzen can connect. */
  async get(id: string): Promise<OAuthClient> {
    if (this.has(id)) return this.kept.get(id)!.client;
    const refuse = (message: string): never => { throw new KzError('invalid_client_metadata', message, 'Ask the maker of the app.'); };
    const res = await this.fetcher().safeFetch(id, { publicOnly: true, headers: { accept: 'application/json' }, timeoutMs: FETCH_MS, maxBytes: MAX_DOCUMENT, maxRedirects: 0, field: 'client_id' });
    if (res.status !== 200) refuse(`The address answers with HTTP ${res.status}.`);
    let doc: Record<string, unknown> | undefined;
    try { doc = JSON.parse(new TextDecoder().decode(res.body)); } catch { /* no JSON */ }
    if (!doc || typeof doc !== 'object') return refuse('The address does not answer with a JSON object.');
    if (doc.client_id !== id) refuse('The description belongs to another address.');
    if ('client_secret' in doc) refuse('The description contains a secret.');
    // Some apps name one method for servers that know them and list the others beside it.
    const methods = doc.token_endpoint_auth_methods_supported ?? [doc.token_endpoint_auth_method ?? 'none'];
    if (!strings(methods) || !methods.includes('none')) refuse('The app cannot connect without a secret of its own.');
    const client = readClient(id, doc);
    this.kept.delete(id);
    if (this.kept.size >= MAX_KEPT) this.kept.delete(this.kept.keys().next().value!);
    this.kept.set(id, { until: this.now() + KEEP_MS, client });
    return client;
  }
}
