// API client: one door for every screen. POST /api/cmd/<name> with a bearer token; errors follow the server contract
// {ok:false, error:{code, message, fix, field, data}}. The token lives in sessionStorage (or localStorage when "remember" is on).

export interface ErrorBody { code: string; message: string; fix?: string; field?: string; data?: unknown }
export interface Issue { field?: string; message: string; fix?: string; code?: string; where?: string }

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

export function errText(e: unknown): string {
  if (e instanceof ApiError) return e.fix ? `${e.message} ${e.fix}` : e.message;
  return e instanceof Error ? e.message : String(e);
}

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

async function request<T>(method: string, path: string, body?: unknown, site?: string, token = currentToken()): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (site) headers['x-keelzen-site'] = site;
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'omit', cache: 'no-store' });
  } catch {
    throw new ApiError({ code: 'network', message: 'Could not reach the server.', fix: 'Check the connection and try again.' }, 0);
  }
  let json: unknown = null;
  try { json = await res.json(); } catch { /* empty or not JSON */ }
  try {
    return unwrap<T>(res.status, json);
  } catch (e) {
    // Not for a key that somebody tries on the sign-in page, nor for the late answer to one that was replaced.
    if (isSignedOut(e) && token && token === currentToken()) onUnauthorized();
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

export interface Me { id: string; name: string; scopes: Scope[]; site: string | null; version?: string }

export const api = {
  /** Run a command; `site` targets a site for instance-wide tokens (X-Keelzen-Site). */
  call: <T = any>(name: string, input: Record<string, unknown> = {}, site?: string) => request<T>('POST', '/api/cmd/' + name, input, site),
  commands: (token?: string) => request<{ commands: CommandInfo[] }>('GET', '/api/commands', undefined, undefined, token ?? currentToken()),
  whoami: (token?: string) => request<Me>('POST', '/api/cmd/auth.whoami', {}, undefined, token ?? currentToken()),
  token: currentToken,
};

/** Draft preview URL for an <iframe>. Frames cannot send headers: call openPreview(site) first, which sets the cookie. `visitor`: without the pages and entries that are drafts. */
export function previewUrl(path: string, site: string, visitor = false): string {
  const p = path.startsWith('/') ? path : '/' + path;
  return `/_kz/preview${p}?site=${encodeURIComponent(site)}${visitor ? '&as=visitor' : ''}` + (legacyPreview.has(site) ? `&token=${encodeURIComponent(currentToken() ?? '')}` : '');
}

/** Sites whose server has no /_kz/preview-entry (older builds): the token goes in the preview URL as before. */
const legacyPreview = new Set<string>();
const previewOpened = new Map<string, number>();

/**
 * Trade the bearer token for the preview cookie of a site (HttpOnly, for /_kz/preview and for the pictures of the draft
 * under /media), so the token never appears in a URL. Renewed when half of its lifetime has passed. Resolves false when the
 * server refuses.
 */
export async function openPreview(site: string, now = Date.now()): Promise<boolean> {
  const until = previewOpened.get(site);
  if (until && until > now) return true;
  let res: Response;
  try {
    res = await fetch('/_kz/preview-entry', { method: 'POST', headers: { accept: 'application/json', authorization: `Bearer ${currentToken() ?? ''}`, 'x-keelzen-site': site }, credentials: 'same-origin', cache: 'no-store' });
  } catch {
    return false;
  }
  if (res.status === 404 || res.status === 405) { legacyPreview.add(site); return true; }
  if (!res.ok) return false;
  const j = (await res.json().catch(() => null)) as { data?: { expiresIn?: number } } | null;
  previewOpened.set(site, now + ((j?.data?.expiresIn ?? 3600) * 1000) / 2);
  return true;
}
