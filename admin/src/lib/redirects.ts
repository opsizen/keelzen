// Redirects as people bring them: whole addresses of an old website, lists from a table, lines of an old .htaccess.

export interface Redirect { from: string; to: string; code: number; auto?: boolean }
/** An address of the site as it is in the draft. */
export interface Address { path: string; title: string; draft?: boolean }

/** An address of the site as the server keeps it: without the domain, the question part and a slash at the end. */
export function pathOf(text: string): string {
  const s = text.trim();
  const path = /^https?:\/\//i.test(s) ? s.replace(/^https?:\/\/[^/?#]*/i, '') || '/' : s;
  const plain = path.split(/[?#]/)[0]!.replace(/\/{2,}/g, '/');
  return (plain.startsWith('/') ? plain : `/${plain}`).replace(/(.)\/$/, '$1');
}
/** Where a redirect leads: a path on this site, also when it was written with one of its domains, or the address of another website. */
export function targetOf(text: string, domains: string[]): string {
  const s = text.trim();
  const host = /^https?:\/\/([^/?#:]+)/i.exec(s)?.[1]?.toLowerCase();
  if (host) return domains.includes(host.replace(/^www\./, '')) || domains.includes(host) ? s.replace(/^https?:\/\/[^/?#]*/i, '') || '/' : s;
  if (/^(mailto|tel):/i.test(s) || s.startsWith('/')) return s;
  return /^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(\/|$)/i.test(s) && !/\.(html?|php|aspx?|pdf|jpe?g|png)$/i.test(s) ? `https://${s}` : `/${s}`;
}
export const isOutside = (to: string) => !to.startsWith('/');

export interface PastedLine { n: number; text: string; from: string; to: string; code: number; problem?: 'noTarget' | 'same' | 'twice' }
/** Lines of "old address, new address", with a tab, a comma, a semicolon, an arrow or a space between. The last line for an address counts. */
export function readLines(text: string, domains: string[]): PastedLine[] {
  const out: PastedLine[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim().replace(/^redirect(match|permanent|temp)?\s+/i, '');
    if (!line || line.startsWith('#')) return;
    const words = line.split(/\s*(?:\t|[,;，；]|=>|->|→)\s*|\s+/).map((w) => w.replace(/^["']|["']$/g, '')).filter(Boolean);
    const kind = words.findIndex((w) => /^30[1278]$/.test(w));
    const code = kind < 0 ? 301 : Number(words.splice(kind, 1)[0]);
    const [a = '', b = ''] = words;
    if (!i && !/[/.]/.test(a + b)) return; // the names of the columns
    const from = pathOf(a), to = b && targetOf(b, domains);
    out.push({ n: i + 1, text: raw.trim(), from, to, code, ...(!to ? { problem: 'noTarget' as const } : pathOf(to) === from && !isOutside(to) ? { problem: 'same' as const } : {}) });
  });
  return out.map((l, i) => (!l.problem && out.slice(i + 1).some((x) => !x.problem && x.from === l.from) ? { ...l, problem: 'twice' } : l));
}
