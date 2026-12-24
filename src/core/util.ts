// Small portable helpers: ids, base64, time, deep merge.
import { toHex } from './sha256.js';

/** Random hex id (Web Crypto is available on Node 19+ and Workers). */
export function randomHex(bytes = 8): string {
  const b = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(b);
  return toHex(b);
}

/** Random URL-safe token. */
export function randomToken(prefix: string, bytes = 24): string {
  const b = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(b);
  return prefix + base64Encode(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function base64Encode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!, b = bytes[i + 1], c = bytes[i + 2];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + (b === undefined ? '=' : B64[(n >> 6) & 63]!) + (c === undefined ? '=' : B64[n & 63]!);
  }
  return out;
}

export function base64Decode(s: string): Uint8Array {
  const clean = s.replace(/^data:[^,]*,/, '').replace(/[\s=]/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (/[^A-Za-z0-9+/]/.test(clean)) throw new Error('invalid base64');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const n = (B64.indexOf(clean[i]!) << 18) | (B64.indexOf(clean[i + 1] ?? 'A') << 12) | (B64.indexOf(clean[i + 2] ?? 'A') << 6) | B64.indexOf(clean[i + 3] ?? 'A');
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length && i + 2 < clean.length) out[o++] = (n >> 8) & 255;
    if (o < out.length && i + 3 < clean.length) out[o++] = n & 255;
  }
  return out.subarray(0, o);
}

/** ISO 8601 with an explicit UTC offset. */
export const isoNow = (now: () => Date = () => new Date()) => now().toISOString();

export const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Deep merge for JSON patches: objects merge, arrays and scalars replace, `null` deletes a key. */
export function mergePatch<T>(base: T, patch: unknown): T {
  if (!isPlainObject(patch)) return patch as T;
  const out: Record<string, unknown> = isPlainObject(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else if (isPlainObject(v)) out[k] = mergePatch(out[k], v);
    else out[k] = v;
  }
  return out as T;
}

/**
 * A regular expression as the attribute `pattern`. Browsers read it with the flag v, for which - ( ) [ { } / | need a backslash inside
 * [ ], also where the flag u takes them as they are; without it they report an error and check nothing.
 */
export function htmlPattern(source: string): string {
  try { new RegExp(source, 'v'); return source; } catch { /* below */ }
  const esc = (c: string) => (/^[-()[\]{}/|]$/.test(c) ? '\\' + c : c);
  return source.replace(/\\.|\[(\^?)((?:\\.|[^\]\\])*)\]/gsu, (all, not?: string, body?: string) => (body === undefined ? all
    : `[${not}${body.replace(/(\\.|[^\\])-(\\.|[^\\])|\\.|[-()[{}/|]/gsu, (x, from?: string, to?: string) => (from ? `${esc(from)}-${esc(to!)}` : esc(x)))}]`));
}

/** Stable JSON (sorted keys) so equal content always hashes to the same snapshot object. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(stableJson).join(',') + ']';
  if (isPlainObject(v)) return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stableJson(v[k])).join(',') + '}';
  return JSON.stringify(v ?? null);
}

export const slugify = (t: string) =>
  t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');

/**
 * An id or slug that nobody has yet: the base, else with -2, -3 … behind it; with `from` always a number, beginning there. What is too long
 * for a name is cut off the base, so the `suffix` (a language, "-draft") and the number are always whole: with the end cut off, each next
 * name would be the last one again. After a thousand names it takes endings by chance.
 */
export function freeName(base: string, taken: (name: string) => boolean, { suffix = '', from }: { suffix?: string; from?: number } = {}): string {
  for (let i = 0; i < 1010; i++) {
    const n = (from ?? 1) + i;
    const end = suffix + (i >= 1000 ? `-${randomHex(4)}` : from === undefined && n === 1 ? '' : `-${n}`);
    const name = (base.length + end.length > 80 ? base.slice(0, 80 - end.length).replace(/-+$/, '') : base) + end;
    if (!taken(name)) return name;
  }
  throw new Error(`Found no free name for "${base}".`);
}

/** Decode the percent codes of an address; undefined when one is broken ("%E0%A4%A"), where the built-in functions throw. */
export function tryDecode(s: string, decode: (s: string) => string = decodeURIComponent): string | undefined {
  try { return decode(s); } catch { return undefined; }
}

/** Drop empty values of a JSON-LD object (undefined, "", []). */
export const prune = <T extends Record<string, any>>(o: T): T => {
  for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === '' || (Array.isArray(o[k]) && !o[k].length)) delete o[k];
  return o;
};
/** Absolute address of a site path; http(s) addresses stay. */
export const absUrl = (origin: string, p?: string) => (!p ? undefined : /^https?:/.test(p) ? p : origin + p);

export const escHtml =(s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
