// Files of an old website: which one is meant by an address in a text, under which addresses it may lie, and where it belongs in the library.
import { extOf, validMediaPath } from '../core/media.js';
import { fileNameFor, tryDecode } from '../core/util.js';

const PICTURES = ['webp', 'jpg', 'png', 'jpeg', 'gif'];
/** Files that the library takes, beside those pictures. */
const FILE = /\.(?:jpe?g|png|gif|webp|avif|svg|pdf|mp4|m4v|webm|ico)$/i;

/** The address of a file as it lies on the old server: without the picture service of Jetpack before it, and without what stands behind "?". */
export function plainAddress(address: string): string {
  let u: URL;
  try { u = new URL(address); } catch { return address; }
  if (/^i\d\.wp\.com$/.test(u.hostname)) u = new URL(`https:/${u.pathname}`);
  if (/\/uploads\//.test(u.pathname) || FILE.test(u.pathname)) u.search = '';
  u.hash = '';
  return u.href;
}
/** The folder and name of a file below the folder of uploads: "2019/02/bike.jpg". undefined: it lies somewhere else. */
export const uploadOf = (address: string): string | undefined => { const m = /\/(?:wp-content\/)?uploads\/(.+)$/.exec(new URL(address).pathname); return m ? (tryDecode(m[1]!) ?? m[1]!).normalize('NFC') : undefined; };
/** An address that names a file and no page. */
export const isFileAddress = (address: string): boolean => { try { const { pathname } = new URL(address); return FILE.test(pathname) || (/\/wp-content\/uploads\/./.test(pathname) && /[^/]\.\w+$/.test(pathname)); } catch { return false; } };

const kindOf = (address: string) => extOf(new URL(address).pathname);
/** What two files of one picture have in common: "bike" of "bike-300x200.jpg" and "bike-scaled.webp". */
const stem = (path: string) => path.replace(/\.\w+$/, '').replace(/-\d+x\d+$|-scaled$|-rotated$/, '');
const isOf = (address: string, other: string): boolean => stem(new URL(address).pathname) === stem(new URL(other).pathname);
/** A small copy that WordPress has made of a picture: "bike-300x200.jpg". */
export const isSmall = (path: string): boolean => /-\d+x\d+\.\w+$/.test(path);
export const isCopyOf = (path: string, original: string): boolean => isSmall(path) && !isSmall(original) && stem(path) === stem(original);
/** Whether a file that was found at `place`, and not at `asked`, is another one than a person expects there: of another kind, or only the small copy. */
export const isOther = (place: string, asked: string): boolean => place !== asked && (extOf(place) !== extOf(asked) || isSmall(place));
/** Whether a link around a picture leads to the picture itself, in another size or of another kind. */
export function isOwnFile(link: string, shown: string): boolean {
  const [a, b] = [link, shown].map(plainAddress) as [string, string];
  return [a, b].every((x) => isFileAddress(x) && PICTURES.includes(kindOf(x))) && isOf(a, b);
}
/**
 * What the report says of the file that came from `place` for an `address` in a text: what should have come, and what did. undefined: the text names this very file,
 * there or elsewhere (`named`), so there is nothing to say, unless it is the small copy of a picture that the old library has whole.
 */
export function insteadOf(address: string, place: string, library: string | undefined, named: Set<string> = new Set()): [address: string, instead: string] | undefined {
  const at = plainAddress(address), full = library && plainAddress(library);
  if (place !== at) return isOther(place, at) && !named.has(place) ? [address, place] : undefined;
  return full && isCopyOf(new URL(at).pathname, new URL(full).pathname) ? [full, at] : undefined;
}

/**
 * The addresses under which a file may lie, the best first: the original, also where a text shows or links the small copy of a picture. `guessed`: the same
 * picture under another ending. `library`: what the old library says for its number, which on a website that has moved can be another picture.
 */
export function placesOf(address: string, library: string | undefined): { named: string[]; guessed: string[] } {
  const at = plainAddress(address), full = library && plainAddress(library), whole = at.replace(/-\d+x\d+(?=\.\w+$)/, ''), bare = whole.replace(/\.\w+$/, ''), picture = PICTURES.includes(kindOf(at));
  // Plugins make "bike.webp" of "bike.jpg", and of "bike.png" too. What still has its first ending is the picture that was meant.
  const same = full && isOf(full, at) ? full : undefined, made = picture && !!same && kindOf(same) === 'webp' && kindOf(at) !== 'webp';
  const named = [...new Set([made ? undefined : same, picture ? whole : undefined, same, at].filter((x) => x !== undefined))];
  return { named, guessed: picture ? PICTURES.map((e) => `${bare}.${e}`).filter((x) => !named.includes(x)) : [] };
}

/** Where a file goes in the library: under its old folder and name when they can stand in an address. `kind`: the ending that its content has. */
export function mediaPathFor(address: string, kind: string, taken: (path: string) => boolean): string {
  const upload = uploadOf(address), name = (upload ?? tryDecode(new URL(address).pathname) ?? '').split('/').pop()!;
  const folder = upload ? upload.split('/').slice(0, -1).filter((x) => /^[a-z0-9][a-z0-9._-]*$/i.test(x)).slice(-4).join('/') : 'other';
  const fits = kind === extOf(name) || (kind === 'jpg' && /^jpe?g$/.test(extOf(name))), path = [folder, name].filter(Boolean).join('/');
  if (fits && validMediaPath(path) && !taken(path)) return path;
  const base = fileNameFor(name, (x) => taken([folder, x].filter(Boolean).join('/')), { ext: kind });
  for (let i = 1; ; i++) {
    const free = [folder, i === 1 ? base : base.replace(/(?=\.\w+$)/, `-${i}`)].filter(Boolean).join('/');
    if (!taken(free)) return free;
  }
}
