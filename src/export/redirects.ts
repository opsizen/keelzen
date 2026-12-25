// The redirects of a site as the file _redirects of a static export (format of Cloudflare and Netlify), and what a static host does not do of them. It reads the
// file before it looks for a page: first the lines for one address, which are only for just this spelling of it, then those for folders, the first that fits.
import type { Redirect } from '../core/schema.js';
import { ENDINGS, localePrefix, percentCoded, readablePath, writtenPath, type Hop, type UrlTable } from '../core/urls.js';

/** File for an address of the site: "/" → index.html, "/about" → about.html, "/about/" → about/index.html, with the letters as they are read. */
export const fileForPath = (address: string) => decodeURI(address.slice(1)) + (address.endsWith('/') ? 'index.html' : '.html');

/** How much of the file Cloudflare reads: lines for one address, lines for folders, characters of a line. */
const MOST = { addresses: 2000, folders: 100, line: 2000 };
const WHY = {
  short: 'A static host does not look at what stands behind the "?" of an address.',
  gone: 'A static host cannot say that an address is gone for good (410); visitors get the not-found page as for any other.',
  circle: 'It leads in a circle.',
  nothing: 'It leads to a file that is not there.',
  pages: 'A static host follows redirects before it looks for pages and files, and some are in this folder.',
  copies: 'The files are found, but not the smaller copies of a picture that WordPress made, like photo-300x200.jpg.',
  many: `Cloudflare reads ${MOST.addresses} lines for single addresses, with a slash at the end and without, and ${MOST.folders} for folders. These did not all fit.`,
  long: `Cloudflare reads lines of up to ${MOST.line} characters.`,
};
/** The redirects that a static host does not follow, or not in every case, by the reason. */
export type RedirectsLeft = { why: string; from: string[] }[];

export function redirectsFile(redirects: Redirect[], table: UrlTable, files: ReadonlyMap<string, unknown>): { text: string; left: RedirectsLeft } {
  /** `r`: the redirect of the site that it is for; none for an address that leads on by itself. */
  interface Line { r?: Redirect; line: string }
  const main: Line[] = [], more: Line[] = [], folders: Line[] = [], left = new Map<string, Set<string>>();
  const leave = (r: Redirect | undefined, why: string) => { if (r) left.set(why, (left.get(why) ?? new Set()).add(r.from)); };
  const there = (path: string) => files.has(path.slice(1)) || files.has(fileForPath(writtenPath(path, table.slash)));
  /** WordPress writes percent codes with small letters, and browsers with capitals. */
  const codes = (address: string) => [address, address.replace(/%[\dA-F]{2}/g, (x) => x.toLowerCase())];
  const add = (r: Redirect, [first, ...others]: string[], to: string, code: number) => {
    main.push({ r, line: `${first} ${to} ${code}` });
    for (const from of new Set(others)) if (from !== first) more.push({ r, line: `${from} ${to} ${code}` });
  };
  /** The spellings of one address, first that of the site. */
  const spelled = (path: string) => [table.slash, !table.slash].flatMap((slash) => codes(writtenPath(path, slash)));
  // What is written in a language that is off leads to its translation without a redirect of the site (UrlTable.near).
  const hidden = table.unseen ? [...table.unseen.byPath.keys(), ...table.unseen.feeds.keys()].flatMap((from): Redirect[] => { const hop = table.redirectOf(from); return hop?.to === undefined || hop.rule ? [] : [{ from, to: hop.to, code: 301, auto: true }]; }) : [];
  for (const r of [...redirects, ...hidden].sort((a, b) => (a.from < b.from ? -1 : 1))) {
    const folder = r.from.endsWith('/*'), path = readablePath(folder ? r.from.slice(0, -1) : r.from), page = there(path);
    if (r.from.includes('?')) { leave(r, WHY.short); continue; }
    if (page && !folder) continue;
    if (r.code === 410) { leave(r, WHY.gone); continue; }
    const why = (hop: Hop | null | undefined) => (hop ? WHY.gone : hop === null ? WHY.circle : WHY.nothing);
    if (!folder) {
      const hop = table.follow(r, path);
      // One to a page in a language that is off leads nowhere on a server either.
      if (hop?.to === undefined) { if (!r.auto || !table.unseen?.has(readablePath(r.to), false)) leave(r, why(hop)); } else add(r, spelled(path), hop.to, hop.code);
      continue;
    }
    // "/old/*" is also for /old and /old/, where a page of the site goes first.
    const itself = path === '/' || table.redirects.has(path) ? undefined : table.redirectOf(path);
    if (itself?.to !== undefined) add(r, spelled(path), itself.to, itself.code);
    else if (page && path !== '/' && !table.slash) add(r, codes(`${percentCoded(path)}/`), table.href(path), 301);
    const hop = table.follow(r, `${path}/\0`), carried = r.to.endsWith('/*');
    if (path === '/' || [...files.keys()].some((file) => file.startsWith(`${path.slice(1)}/`))) leave(r, WHY.pages);
    else if (hop === null || (!carried && hop?.to === undefined)) leave(r, why(hop));
    else for (const from of new Set(codes(percentCoded(path)))) folders.push({ r, line: `${from}/* ${carried ? `${percentCoded(r.to.slice(0, -1))}:splat` : hop!.to} ${hop?.code ?? r.code}` });
    if (carried && r.to.startsWith('/media/')) leave(r, WHY.copies);
  }
  folders.sort((a, b) => b.r!.from.split('/').length - a.r!.from.split('/').length);
  // What else leads on without one, as far as it can be said here: the endings of WordPress at the home page, its feeds, …
  const feeds = [...table.feeds.values()].flatMap((f) => [localePrefix(f.locale, table.defaultLocale), ...(f.page ? [f.page.path] : [])]);
  for (const path of new Set([...ENDINGS.filter((end) => !end.includes(':')).map((end) => `/${end}`), ...feeds.map((at) => readablePath(`${at}/feed`))])) {
    const hop = table.redirectOf(path);
    if (hop?.to !== undefined && !hop.rule) for (const from of new Set(spelled(path))) more.push({ line: `${from} ${hop.to} ${hop.code}` });
  }
  // … and an ending behind any other address, but not one that a page here has itself, like the further pages of a list.
  for (const end of ENDINGS) {
    const has = new RegExp(`/${end.replace(':n', '[^/]+')}(?:/index)?\\.html$`, 'i');
    if (![...files.keys()].some((file) => has.test(`/${file}`))) for (const close of ['', '/']) folders.push({ line: `/*/${end}${close} /:splat${table.slash ? '/' : ''} 301` });
  }
  const taken = (lines: Line[], most: number) => {
    const fits = lines.filter(({ r, line }) => { if (line.length > MOST.line) leave(r, WHY.long); return line.length <= MOST.line; });
    for (const { r } of fits.slice(most)) leave(r, WHY.many);
    return fits.slice(0, most).map(({ line }) => `${line}\n`);
  };
  return { text: [...taken([...main, ...more], MOST.addresses), ...taken(folders, MOST.folders)].join(''), left: [...left].map(([why, from]) => ({ why, from: [...from].sort() })) };
}
