// API client: one door for every screen. POST /api/cmd/<name>; errors follow the server contract
// {ok:false, error:{code, message, fix, field, data}}. Who asks is either a person who signed in with a password (a cookie that no script can
// read, and the key of this page) or an access token, which lives in sessionStorage (or localStorage when "remember" is on).
import { fileQuery } from '../../../src/core/media';

export interface ErrorBody { code: string; message: string; fix?: string; field?: string; data?: unknown }
/** `max`, `min`, `format`: of the rule that an input broke. */
export interface Issue { field?: string; message: string; fix?: string; code?: string; where?: string; max?: number; min?: number; format?: string }

export class ApiError extends Error {
  code: string;
  fix?: string;
  field?: string;
  data?: unknown;
  status: number;
  constructor(b: ErrorBody, status = 400) {
    super(b.message || 'Request failed');
    this.code = b.code || 'error';
    this.fix = b.fix;
    this.field = b.field;
    this.data = b.data;
    this.status = status;
  }
  /** Detail list attached by the server (input issues, validation errors, unsafe HTML problems). */
  get issues(): Issue[] {
    const d = this.data as unknown;
    const list = Array.isArray(d) ? d : d && typeof d === 'object' && Array.isArray((d as { errors?: unknown }).errors) ? (d as { errors: unknown[] }).errors : [];
    return list.filter((x): x is Issue => !!x && typeof x === 'object' && typeof (x as Issue).message === 'string');
  }
}

/** The key does not work any more; the app asks for another one. */
export const isSignedOut = (e: unknown) => e instanceof ApiError && e.status === 401;
/** No answer of the server: the line is gone, or whatever stands before the server says that it does not answer. */
export const isCutOff = (e: unknown) => e instanceof ApiError && (e.code === 'network' || (e.code === 'error' && [502, 503, 504].includes(e.status)));

const KEY = 'kz.token';
export const tokenStore = {
  get(): string | null {
    try { return sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY); } catch { return null; }
  },
  set(token: string, remember: boolean) {
    try {
      sessionStorage.setItem(KEY, token);
      if (remember) localStorage.setItem(KEY, token); else localStorage.removeItem(KEY);
    } catch { /* storage disabled: token stays in memory for this tab */ }
    memToken = token;
    previewOpened.clear(); // the preview cookie belongs to the token before
  },
  clear() {
    try { sessionStorage.removeItem(KEY); localStorage.removeItem(KEY); } catch { /* ignore */ }
    memToken = null;
  },
};
let memToken: string | null = null;
const currentToken = () => memToken ?? tokenStore.get();

/** What the server wrote into the page for this browser alone (src/http/people.ts). */
function pageMeta(name: string): string | null {
  const m = document.querySelector(`meta[name="${name}"]`);
  m?.remove();
  return m?.getAttribute('content') || null;
}
/**
 * The key of the session, which goes with every request beside the cookie. It stays in this variable: storage is shared with the public
 * pages of the site, whose scripts could then use the session.
 */
let pageKey = pageMeta('kz-session');
/** Nobody has a password yet, so the sign-in page asks for the access token first. */
export const onlyTokens = pageMeta('kz-sign-in') === 'token';
export const signedInAs = (): 'person' | 'token' | null => (pageKey ? 'person' : currentToken() ? 'token' : null);
/** Headers and cookies that say who asks: the given token ('' = nobody yet), else who is signed in. */
function identity(token?: string): { key: string | null; headers: Record<string, string>; credentials: RequestCredentials } {
  if (token === undefined && pageKey) return { key: pageKey, headers: { 'x-keelzen-session': pageKey }, credentials: 'same-origin' };
  const key = token ?? currentToken();
  return key ? { key, headers: { authorization: `Bearer ${key}` }, credentials: 'omit' } : { key: null, headers: {}, credentials: 'same-origin' };
}

let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void) { onUnauthorized = fn; }

/** Unwrap the {ok, data | error} envelope. Exported for tests. */
export function unwrap<T>(status: number, json: unknown): T {
  const j = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  if (j.ok === false || status >= 400) {
    const e = (j.error && typeof j.error === 'object' ? j.error : {}) as Partial<ErrorBody>;
    throw new ApiError({ code: e.code || (status === 401 ? 'unauthorized' : 'error'), message: e.message || `HTTP ${status}`, fix: e.fix, field: e.field, data: e.data }, status);
  }
  return ('data' in j ? j.data : json) as T;
}

async function request<T>(method: string, path: string, body?: unknown, site?: string, token?: string, signal?: AbortSignal): Promise<T> {
  const who = identity(token);
  const headers: Record<string, string> = { accept: 'application/json', ...who.headers };
  if (site) headers['x-keelzen-site'] = site;
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res: Response, said: string;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: who.credentials, cache: 'no-store', signal });
    // An answer that breaks off, or that nobody waits for any more, is none: it must not look like an empty one.
    said = await res.text();
  } catch {
    throw new ApiError({ code: 'network', message: 'Could not reach the server.', fix: 'Check the connection and try again.' }, 0);
  }
  let json: unknown = null;
  try { json = JSON.parse(said); } catch { /* empty or not JSON */ }
  try {
    return unwrap<T>(res.status, json);
  } catch (e) {
    // Only for who is in: a wrong password or token on the sign-in page is an answer for that page, and the late answer to an access that was
    // replaced says nothing.
    if (isSignedOut(e) && who.key && who.key === identity().key) onUnauthorized();
    throw e;
  }
}

export interface CommandInfo { name: string; title: string; description?: string; scope: Scope; write: boolean; example?: unknown; input?: unknown }
export type Scope = 'read' | 'content' | 'design' | 'publish' | 'admin';
const RANK: Record<Scope, number> = { read: 0, content: 1, design: 2, publish: 3, admin: 4 };
export const SCOPES: Scope[] = ['read', 'content', 'design', 'publish', 'admin'];
export const hasScope = (have: Scope[], need: Scope) => have.some((s) => RANK[s] >= RANK[need]);

/** One line in the answer of `batch`. */
export type OpResult = { cmd: string } & ({ ok: true; data: any } | { ok: false; error: ErrorBody });

/** `email`: of a person who signed in with a password; an access token has none. `site`: the only one they may open; null: every one. `target`: the one of this address, or the only one there is. */
export interface Me { id: string; name: string; email?: string; scopes: Scope[]; site: string | null; target?: string | null; version?: string }

export interface Device { id: string; name: string; signedInAt: string; lastSeenAt: string; expiresAt: string; here: boolean }
/** Whom an invitation is for. `again`: they have a password already and choose a new one. */
export interface Invitation { name: string; email: string; again: boolean; site?: string }

/** Sign in as a person: a token that this browser kept is forgotten, so nothing that can be read from storage is left. */
async function enter(path: string, body: Record<string, unknown>): Promise<void> {
  pageKey = null;
  const { key } = await request<{ key: string }>('POST', path, body, undefined, '');
  tokenStore.clear();
  previewOpened.clear();
  pageKey = key;
}
export const people = {
  signIn: (email: string, password: string, remember: boolean) => enter('/api/session', { email, password, remember }),
  accept: (token: string, password: string, remember: boolean) => enter('/api/invitation/accept', { token, password, remember }),
  invitation: (token: string) => request<Invitation>('POST', '/api/invitation', { token }, undefined, ''),
  /** Signed out here, whatever this was before. Rejects when the server did not hear it: the session then goes on. */
  async signOut(): Promise<void> {
    if (pageKey) await request('DELETE', '/api/session').catch((e: unknown) => { if (!(e instanceof ApiError && e.status === 401)) throw e; });
    forgetMe();
  },
  devices: () => request<{ devices: Device[] }>('GET', '/api/session/devices').then((r) => r.devices),
  endDevice: (id: string) => request('DELETE', `/api/session/devices/${encodeURIComponent(id)}`),
};
/** What this page knows of who is signed in. */
export function forgetMe(): void {
  pageKey = null;
  tokenStore.clear();
  previewOpened.clear();
}

export const api = {
  /** Run a command; `site` targets a site for instance-wide tokens (X-Keelzen-Site). `signal`: gives the answer up. */
  call: <T = any>(name: string, input: Record<string, unknown> = {}, site?: string, signal?: AbortSignal) => request<T>('POST', '/api/cmd/' + name, input, site, undefined, signal),
  commands: (token?: string) => request<{ commands: CommandInfo[] }>('GET', '/api/commands', undefined, undefined, token),
  whoami: (token?: string) => request<Me>('POST', '/api/cmd/auth.whoami', {}, undefined, token),
  /** The access token this browser is signed in with; null for a person who signed in with a password. */
  token: () => (pageKey ? null : currentToken()),
};

/** A font that belongs to the site, also one that only the draft has: its address (/_kz/site/…) takes no cookie, so the request says who asks. */
export async function siteFile(src: string, site: string): Promise<ArrayBuffer> {
  const { headers, credentials } = identity();
  const res = await fetch(fileQuery(src, { site }), { headers: { ...headers, 'x-keelzen-site': site }, credentials });
  if (!res.ok) throw new ApiError({ code: 'not_found', message: `HTTP ${res.status}` }, res.status);
  return res.arrayBuffer();
}

/** Draft preview URL for an <iframe>. Frames cannot send headers: call openPreview(site) first, which sets the cookie. `visitor`: without the pages and entries that are drafts. */
export function previewUrl(path: string, site: string, as?: 'visitor' | 'live'): string {
  const p = path.startsWith('/') ? path : '/' + path;
  return `/_kz/preview${p}?site=${encodeURIComponent(site)}${as ? `&as=${as}` : ''}` + (legacyPreview.has(site) ? `&token=${encodeURIComponent(currentToken() ?? '')}` : '');
}

/** Sites whose server has no /_kz/preview-entry (older builds): the token goes in the preview URL as before. */
const legacyPreview = new Set<string>();
const previewOpened = new Map<string, number>();

/**
 * Trade the token or session for the preview cookie of a site (HttpOnly, for /_kz/preview and for the pictures of the draft
 * under /media), so neither appears in a URL. Renewed when half of its lifetime has passed. Resolves false when the
 * server refuses.
 */
export async function openPreview(site: string, now = Date.now()): Promise<boolean> {
  const until = previewOpened.get(site);
  if (until && until > now) return true;
  let res: Response;
  try {
    res = await fetch('/_kz/preview-entry', { method: 'POST', headers: { accept: 'application/json', ...identity().headers, 'x-keelzen-site': site }, credentials: 'same-origin', cache: 'no-store' });
  } catch {
    return false;
  }
  if (res.status === 404 || res.status === 405) { legacyPreview.add(site); return true; }
  if (!res.ok) return false;
  const j = (await res.json().catch(() => null)) as { data?: { expiresIn?: number } } | null;
  previewOpened.set(site, now + ((j?.data?.expiresIn ?? 3600) * 1000) / 2);
  return true;
}
