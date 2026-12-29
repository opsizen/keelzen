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

/** A value with what `part` makes of its parts (`key`: the name in the object or list around it), from the outside in; undefined: look inside. What does not change is the same object as before. */
export function remade<T>(v: T, part: (x: unknown, key?: string) => unknown, key?: string): T {
  const own = part(v, key);
  if (own !== undefined || typeof v !== 'object' || v === null) return (own ?? v) as T;
  const all = Object.entries(v).map(([k, x]) => [k, x, remade(x, part, k)] as const);
  if (all.every(([, was, is]) => is === was)) return v;
  return (Array.isArray(v) ? all.map(([, , is]) => is) : Object.fromEntries(all.map(([k, , is]) => [k, is]))) as T;
}

/** How much room a text takes, in Latin letters: a full-width character (Chinese, Japanese, Korean, a picture) is as wide as two, a sign above or below another has none. */
export const textWidth = (s: string) => [...s.replace(/\p{Mn}/gu, '')]
  .reduce((n, c) => n + (/[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u.test(c) ? 2 : 1), 0);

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
/** Whether two values are one to stableJson, without writing them, which is much faster. false for some that are, like undefined and null in a list. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => sameJson(x, b[i]));
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  for (const k in a) if (!sameJson(a[k], b[k])) return false;
  for (const k in b) if (b[k] !== undefined && a[k] === undefined) return false;
  return true;
}

/** Letters of Latin alphabets that do not come apart into a plain letter and an accent. */
export const PLAIN: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', þ: 'th', ł: 'l', ħ: 'h', ı: 'i', ŋ: 'n' };
/** Small letters without accents: "Fußpflege & Maniküre" → "fusspflege & manikure", full-width ones as plain ones. Letters of other scripts stay. */
export const plain = (text: string) => text.replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[ßæœøđðþłħıŋ]/g, (c) => PLAIN[c]!);
/** What is left of a text in another script is a "3" or an "a" that says nothing. A Latin word in it does: "iPhone修理" is "iphone". */
const saysNothing = (text: string) => /(?=\p{L})\P{Script=Latin}/u.test(text) && !/[a-z]{3}/.test(text);

/** A text as an id or as a part of an address. '' when it has no Latin letters or digits that say what it is; addressFor always finds one. */
export function slugify(text: string): string {
  const t = plain(text);
  return saysNothing(t) ? '' : t.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
}

/**
 * The address (slug) that something new gets from its title, never empty and free: "manikure", else "manikure-2". A title in Chinese,
 * Japanese, Hindi, Russian … gives its `kind` with a number, from `from` on: "page-2". Its letters would be allowed in an address, but
 * browsers copy them as %E5%85%B3…, and releases before 1.0.4 refuse them. The admin takes this function too, so both make the same one.
 */
export function addressFor(title: string, kind: string, taken: (address: string) => boolean, from = 1): string {
  const base = slugify(title);
  return base ? freeName(base, taken) : freeName(slugify(kind) || 'item', taken, { from });
}

/** The name in the media library for a file with the name `name`: as it is as far as Latin letters go ("img_2027.01.jpg"), else "file-3.jpg". `ext`: when its own is not the right one. */
export function fileNameFor(name: string, taken: (path: string) => boolean, { ext, from = 1 }: { ext?: string; from?: number } = {}): string {
  const [, before, own] = /^(.*)\.([^.]*)$/s.exec(name) ?? [, name, ''];
  const t = plain(before!), end = `.${ext ?? (plain(own!).replace(/[^a-z0-9]/g, '') || 'bin')}`;
  const stem = saysNothing(t) ? '' : t.replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+|[-._]+$/g, '').slice(0, 60);
  return (stem || freeName('file', (x) => taken(x + end), { from })) + end;
}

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

/**
 * A text with the signs that `which` finds written as JSON writes them, "\u001b[2J": without `which` those that steer a terminal or turn the direction of a line.
 * Lines and tabs stay. JSON says the same afterwards.
 */
export const shown = (text: string, which = /[\0-\x08\x0b-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g): string => text.replace(which, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** The first letters of a text, without half of a sign that needs two, like an emoji. */
export const cut = (s: string, n: number): string => s.slice(0, n).replace(/[\uD800-\uDBFF]$/, '');

/** Decode the percent codes of an address; undefined when one is broken ("%E0%A4%A"), where the built-in functions throw. */
export function tryDecode(s: string, decode: (s: string) => string = decodeURIComponent): string | undefined {
  try { return decode(s); } catch { return undefined; }
}

/** On Workers a stream has to know its length: an answer without a Content-Length is no good for a video or a download. */
export const withLength = (body: ReadableStream<Uint8Array>, length: number): ReadableStream<Uint8Array> => {
  const Fixed = (globalThis as { FixedLengthStream?: new (n: number) => ReadableWritablePair<Uint8Array, Uint8Array> }).FixedLengthStream;
  return Fixed ? body.pipeThrough(new Fixed(length)) : body;
};

/** Drop empty values of a JSON-LD object (undefined, "", []). */
export const prune = <T extends Record<string, any>>(o: T): T => {
  for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === '' || (Array.isArray(o[k]) && !o[k].length)) delete o[k];
  return o;
};
/** Absolute address of a site path; http(s) addresses stay. */
export const absUrl = (origin: string, p?: string) => (!p ? undefined : /^https?:/.test(p) ? p : origin + p);

export const escHtml =(s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
