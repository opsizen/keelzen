// SSRF guards shared by every Fetcher adapter: address classification and static URL checks (no DNS here — adapters
// resolve, vet every answer with isPrivateAddress, and connect to the vetted address).
import { KzError } from './errors.js';

export const isIPv4 = (s: string) => /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(s);
export const isIPv6 = (s: string) => s.includes(':') && v6Groups(s) !== null;

function v4Private(a: number, b: number, c: number): boolean {
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113) || a >= 224;
}
/** Split IPv6 into 8 groups of 16 bits (accepts a trailing a.b.c.d). Malformed → null. */
function v6Groups(ip: string): number[] | null {
  let s = ip.replace(/^\[|\]$/g, '').replace(/%.*$/, '').toLowerCase();
  const m = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (m) s = s.slice(0, m.index) + ((Number(m[1]) << 8) | Number(m[2])).toString(16) + ':' + ((Number(m[3]) << 8) | Number(m[4])).toString(16);
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const g = [...head, ...Array(fill).fill('0'), ...tail].map((x) => (/^[0-9a-f]{1,4}$/.test(x) ? parseInt(x, 16) : NaN));
  return g.length === 8 && g.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffff) ? g : null;
}

/** Not a public address: loopback, private, link-local, CGNAT, ULA, multicast, IPv4-mapped/NAT64/6to4 into those, 0.0.0.0, documentation ranges. */
export function isPrivateAddress(ip: string): boolean {
  const s = String(ip).replace(/^\[|\]$/g, '');
  if (isIPv4(s)) {
    const [a, b, c] = s.split('.').map(Number) as [number, number, number];
    return v4Private(a, b, c);
  }
  const g = v6Groups(s);
  if (!g) return true; // unreadable → unsafe
  const v4 = (hi: number, lo: number) => v4Private(hi >> 8, hi & 255, lo >> 8);
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return g[5] === 0xffff ? v4(g[6]!, g[7]!) : g[6] === 0 && g[7]! <= 1 ? true : v4(g[6]!, g[7]!);
  if (g[0] === 0x64 && g[1] === 0xff9b) return v4(g[6]!, g[7]!); // NAT64
  if (g[0] === 0x2002) return v4(g[1]!, g[2]!); // 6to4
  return (g[0]! & 0xfe00) === 0xfc00 || (g[0]! & 0xffc0) === 0xfe80 || (g[0]! & 0xffc0) === 0xfec0 || (g[0]! & 0xff00) === 0xff00 || (g[0] === 0x2001 && g[1] === 0xdb8) || g[0] === 0;
}

export const forbiddenUrl = (field?: string): never => {
  throw new KzError('url_forbidden', 'Only public http/https addresses can be fetched.', 'Use a public URL (a real Internet domain); internal addresses, localhost and private IPs are blocked.', field);
};
/** `why`: what the server itself has said; whoever reads the error finds it in `data.why` too. */
export const fetchFailed = (field?: string, why?: string): never => {
  throw new KzError('fetch_failed', `Could not fetch the URL (${why ?? 'could not connect or timed out'}).`, 'Check that the URL opens in a browser, then try again.', field, why && { why });
};
export const tooLarge = (maxBytes: number, field?: string): never => {
  throw new KzError('too_large', 'The response is too large.', `Use a file smaller than ${Math.round(maxBytes / 1048576)} MB.`, field);
};

/**
 * A text without the names and passwords in its addresses: "https://ann:secret@example.com/" → "https://…@example.com/". `address`: it is one as a whole. Then all before
 * its last "@" goes, also where somebody has left out "https://" or the password has signs that stand in no address.
 */
export function withoutPasswords(text: string, address = /^[^\s<>"{}]*$/.test(text)): string {
  const start = /^\s*(?:https?:)?[\\/]*/i.exec(text)![0].length, end = address && !/^\s*mailto:/i.test(text) ? text.lastIndexOf('@') : -1;
  if (end > start && text.slice(start, end).includes(':')) return `${text.slice(0, start)}…${text.slice(end)}`;
  return text.replace(/([\\/]{2})[^\s\\/?#]*@/g, '$1…@');
}

/** The headers for the next address of a redirect: a sign-in is for the website that it was given for, and never goes to another one. */
export const headersFor = (next: URL, from: URL, headers: Record<string, string>): Record<string, string> =>
  (next.origin === from.origin ? headers : Object.fromEntries(Object.entries(headers).filter(([name]) => !/^(?:authorization|cookie)$/i.test(name))));

/** Static URL check (no DNS): http/https, no credentials, public host name or public IP literal. */
export function assertPublicHttpUrl(raw: string | URL, field?: string, opts: { allowPrivate?: boolean } = {}): URL {
  let u: URL;
  try {
    u = new URL(String(raw));
  } catch {
    return forbiddenUrl(field);
  }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) forbiddenUrl(field);
  if (opts.allowPrivate) return u;
  const h = u.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (isIPv4(h) || h.includes(':')) {
    if (isPrivateAddress(h)) forbiddenUrl(field);
  } else if (/^\d+$/.test(h) || /^0x/i.test(h) || !h.includes('.') || /(^|\.)(localhost|local|internal|lan|home|corp|intranet|localdomain)$/.test(h)) forbiddenUrl(field);
  return u;
}
