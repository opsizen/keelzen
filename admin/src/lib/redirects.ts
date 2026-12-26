// Redirects as people bring them: whole addresses of an old website, lists from a table, lines of an old .htaccess.
import { ownAddress } from '../../../src/core/domain';
import { readable, redirectStart } from '../../../src/core/urls';

/**
 * `from` with "/*" at its end is a whole folder; with one at the end of `to` too, each address in it leads to the same one there. Code 410, without `to`: gone for good. `state`: why it is there
 * although it leads nobody, for browsers that remember it (back), or until somebody says what becomes of `to` (waiting).
 */
export interface Redirect { from: string; to: string; code: number; auto?: boolean; state?: 'back' | 'waiting' }
export const GONE = 410;
/** An address of the site as it is in the draft. */
export interface Address { path: string; title: string; draft?: boolean }

const HOST = /^https?:\/\/[^/?#]*/i;
/** An address of the site as the server keeps it: without the domain, the question part and a slash at the end. "/?p=12" of WordPress stays. */
export const pathOf = (text: string): string => redirectStart(text.trim().replace(HOST, '') || '/');
/** Where a redirect leads: a path on this site, also when it was written with one of its domains, or the address of another website. */
export function targetOf(text: string, domains: string[]): string {
  const s = ownAddress(text.trim(), domains);
  if (/^(https?:\/\/|mailto:|tel:|\/)/i.test(s)) return s;
  return /^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(\/|$)/i.test(s) && !/\.(html?|php|aspx?|pdf|jpe?g|png)$/i.test(s) ? `https://${s}` : `/${s}`;
}
export const isOutside = (to: string) => !to.startsWith('/');

const ALL = /\/\*$/;
export const isFolder = (address: string) => ALL.test(address);
/** The folder itself, and back: "/old/*" and "/old". */
export const folderOf = (address: string) => address.replace(ALL, '') || '/';
export const wholeFolder = (address: string) => `${address.trim().replace(/\/+\**$/, '')}/*`;
/** For people: with the letters, not their codes, and a whole folder as "/old/…". */
export const shownAddress = (address: string) => readable(address).replace(ALL, '/…');

/** A redirect in a form. `folder`: the old address with everything in it; `along`: each address in it leads to the one of the same name in the folder `to`. */
export interface RedirectForm { from: string; to: string; code: number; folder: boolean; along: boolean }
export const redirectForm = (r: Redirect): RedirectForm => ({ from: folderOf(r.from), to: r.to && folderOf(r.to), code: r.code, folder: isFolder(r.from), along: isFolder(r.to) });
/** The same for redirects.set. */
export function redirectOf({ from, to, code, folder, along }: RedirectForm, domains: string[]): { from: string; to?: string; code: number } {
  const start = pathOf(from), target = targetOf(to, domains);
  return { from: folder ? wholeFolder(start) : start, ...(code === GONE ? {} : { to: folder && along ? wholeFolder(target) : target }), code };
}

/** `problem`: why it is not added. query: what stands behind its "?" would be lost; condition: it is for some visitors only; pattern: neither an address nor a folder says the same. */
export interface PastedLine { n: number; text: string; from: string; to: string; code: number; problem?: 'noTarget' | 'same' | 'twice' | 'query' | 'condition' | 'pattern' }
/** What a line says. `pattern`: its old address is one, like "^/old/(.*)$" with "/new/$1". */
interface Said { from: string; to: string; code: number; pattern?: boolean; problem?: PastedLine['problem'] }

/** Whether something behind the "?" of an old address would be lost: only the short addresses of WordPress are kept with it. */
export const losesPart = (from: string): boolean => /\?./.test(from.split('#')[0]!) && !pathOf(from).includes('?');
/** The parts of a line, without the quotes that keep some of them together. */
const partsOf = (line: string, between: string): string[] => line.split(new RegExp(`(?:${between})(?=(?:[^"]*"[^"]*")*[^"]*$)`)).map((x) => x.trim().replace(/^(["'])(.*)\1$/, '$2'));
const CODE = /^(?:30[1278]|410|gone)$/i, WORDS: Record<string, number> = { permanent: 301, temp: 302, seeother: 302, 303: 302, gone: GONE };
/** 0 for one that leads nobody on, like 404. */
const codeOf = (word: string): number => WORDS[word.toLowerCase()] ?? (CODE.test(word) ? Number(word) : 0);

/** The lines of an .htaccess that lead on, or belong to those that do. */
const OF_SERVER = /^\s*(?:Rewrite(?:Engine|Base|Cond|Rule)\s|<If|Redirect(?:Match|Permanent|Temp)?\s+(?:(?:\d{3}|permanent|temp|seeother|gone)\s+)?["'^(\\/])/im;
/** Conditions that hold for every redirect here: that nothing stands behind the "?", and that no file is at the address. */
const FOR_ALL = /^RewriteCond\s+(?:"?%\{QUERY_STRING\}"?\s+"?\^\$|"?%\{REQUEST_FILENAME\}"?\s+"?!-[dfls])/i;
/** "Redirect permanent /old /new" and "RedirectMatch 301 ^/old/(.*)$ /new/$1". One that does not say for how long is for now. */
function ofRedirect(line: string): Said {
  const [, kind = '', how = /^p/i.test(kind) ? 'permanent' : 'temp', rest = ''] = /^Redirect(Match|Permanent|Temp)?\s+(?:(\d{3}|permanent|temp|seeother|gone)\s+)?(.*)$/i.exec(line) ?? [], [from = '', to = ''] = partsOf(rest, '\\s+');
  return { from, to, code: codeOf(how), pattern: /^m/i.test(kind) };
}
/** "RewriteRule ^old\.html/?$ /new [R=301,L]". Code 0 also for one that leads every address to itself, with https or under the main name: that happens here without a redirect. */
function ofRewriteRule(line: string, domains: string[]): Said {
  const [, from = '', target = '', ...flags] = partsOf(line.replace(/\\ /g, '%20'), '\\s+'), [, on, how = 'temp', gone] = /[[,](?:(R|redirect)(?:=(\w+))?|(G|gone))(?=[\],])/i.exec(flags.join('')) ?? [];
  const to = ownAddress(target.replace(/\\(?=\W)/g, '').replace(/\/?%\{REQUEST_URI\}/i, '/$$1').replace(/^https?:\/\/(?:www\.)?%(?:\d|\{\w+\})/i, '').replace(/\?$/, '') || '/', domains);
  const toItself = /^\^?\/?(?:\(?\.[*+]\)?)?\$?$/.test(from) && /^\/?\$[01]$/.test(to);
  return { from, to, code: toItself ? 0 : gone ? GONE : on ? codeOf(how) : 0, pattern: true };
}
/** The addresses for which a pattern stands: "^/old/(.*)$" with "/new/$1" is "/old/*" with "/new/*", and "^/old", which has no end, is a folder too. Undefined where only a pattern can say it. */
function ofPattern({ from, to }: Said): Pick<Said, 'from' | 'to'> | undefined {
  const [, name = '', slash, rest, end] = /^\^?\/?(.*?)(\/\??)?(\(?\/?\.[*+]\)?\??)?(\$?)$/.exec(from.replace(/\\\//g, '/')) ?? [], path = name.replace(/\\(?=\W)/g, '');
  // What goes on right behind a name, not behind its slash: "^/old" means the folder, "^/product-" the beginning of many names, and "^/old.html" the file.
  const goesOn = !!rest || !end, loose = goesOn && !slash && !!name && !rest?.includes('/'), folder = goesOn && !(loose && /\.\w+$/.test(path));
  const target = folder && rest?.startsWith('(') ? to.replace(slash ? /(?:^|\/)\$1\/?$/ : /\/?\$1\/?$/, '/*') : to;
  if (/[()[\]{}*+?|\\^$]/.test(name.replace(/\\\W/g, '')) || /\$\d|%\{/.test(target) || (loose && folder && !/[\p{L}\p{N}]$/u.test(path))) return undefined;
  return { from: folder ? `${path && `/${path}`}/*` : `/${path}`, to: target };
}
const isPattern = (from: string): boolean => /^\^|\$$|\.[*+]\)?$/.test(from);

/** Finds the addresses and the code in a line of a table, by the names of its columns: the exports of plugins have others before and between them. Undefined for a line of another kind. */
function columnsIn(names: string[]): ((cells: string[]) => Said | undefined) | undefined {
  const [from, to, code, how] = [/source|origin|from|old/i, /target|destination|(?:\b|_)to\b|new/i, /^(?:code|type)$/i, /^(?:regex|matching|format)$/i].map((x) => names.findIndex((name) => x.test(name))) as [number, number, number, number];
  if (from < 0 || to < 0 || from === to) return undefined;
  return (cells) => {
    if (cells.length <= Math.max(from, to)) return undefined;
    const old = cells[from]!, is = cells[how] ?? '', starts = /^start/i.test(is);
    return {
      from: starts ? `^${old.replace(/\W/g, '\\$&')}` : old, to: cells[to]!, code: codeOf(cells[code] || (cells.find((x) => CODE.test(x)) ?? '')) || 301,
      pattern: starts || (how < 0 ? isPattern(old) : /^(?:1|true|regex)$/i.test(is)), ...(/^(?:contains|end)/i.test(is) ? { problem: 'pattern' } : {}),
    };
  };
}
/** "old address, new address" by hand, or in a table without the names of its columns. An address with a space in it is whole where another sign stands between the two. */
function ofWords(line: string): Said {
  const cells = partsOf(line, '\\t|[,;，；]|=>|->|→'), words = cells.length < 2 || /^[^\s"]+\s+(?:\/|https?:)/i.test(line) ? partsOf(line, '[,;，；]?\\s+') : cells;
  const [from = '', to = ''] = words.filter((x) => x && !CODE.test(x));
  return { from, to, code: codeOf(words.find((x) => CODE.test(x)) ?? '301'), pattern: isPattern(from) };
}

/**
 * Lines of "old address, new address", with a tab, a comma, a semicolon, an arrow or a space between; "410" or "gone" instead of the new one. Also a table with the names of its
 * columns above it, and an .htaccess with everything else that stands in one. The last line for an address counts, and one that cannot be kept says why.
 */
export function readLines(text: string, domains: string[]): PastedLine[] {
  const out: PastedLine[] = [], ofServer = OF_SERVER.test(text);
  let some = false, begun = false, inTable: ReturnType<typeof columnsIn>;
  /** Undefined for a line that is about no old address. */
  const said = (line: string): Said | undefined => {
    if (OF_SERVER.test(line)) {
      if (/^RewriteCond/i.test(line)) some ||= !FOR_ALL.test(line);
      if (!/^RewriteRule/i.test(line)) return /^Redirect/i.test(line) ? ofRedirect(line) : undefined;
      // Conditions are for the next rule alone.
      const rule: Said = { ...ofRewriteRule(line, domains), ...(some ? { problem: 'condition' } : {}) };
      some = false;
      return rule;
    }
    if (ofServer && /^(?:[A-Z][a-z]\w*|php_\w+|order|allow|deny)\s/.test(line)) return undefined;
    const cells = partsOf(line, '[\\t,;]'), words = ofWords(line), first = !begun;
    begun = true;
    if (first && words.to && !/[/.]/.test(words.from + words.to) && !cells.some((x) => CODE.test(x))) { inTable = columnsIn(cells); return undefined; }
    // Switched off there.
    if (inTable && cells.some((x) => /^(?:disabled|inactive|trashed)$/i.test(x))) return undefined;
    return inTable?.(cells) ?? words;
  };
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim(), is = line && !/^[#<]/.test(line) ? said(line) : undefined;
    if (!is?.code) return;
    const plain = is.pattern ? ofPattern(is) : is, { from: old, to: now } = plain ?? is, { code } = is, lost = losesPart(old);
    const from = plain && !lost ? pathOf(old) : old.replace(HOST, ''), to = code === GONE ? '' : plain && now ? targetOf(now, domains) : now;
    const problem = is.problem ?? (!plain ? 'pattern' : lost ? 'query' : code === GONE ? undefined : !to ? 'noTarget' : pathOf(to) === from && !isOutside(to) ? 'same' : undefined);
    out.push({ n: i + 1, text: line, from, to, code, ...(problem ? { problem } : {}) });
  });
  return out.map((l, i) => (!l.problem && out.slice(i + 1).some((x) => !x.problem && x.from === l.from) ? { ...l, problem: 'twice' } : l));
}
