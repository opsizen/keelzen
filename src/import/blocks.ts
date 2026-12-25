// An old text in its parts, between its old HTML (clean.ts) and the new one. What people meant by the look of a line is read from these parts,
// with the whole article at hand (habits.ts). Pure: it loads nothing.
import type { Lost } from './clean.js';

/** A picture, or the file of a film, by its address, by its number in the old library, or both. `large`: its own file in full size, to which it leads. `after`: the words before it. */
export interface OldPicture { src?: string; id?: number; alt: string; large?: string; after?: string }
/** `toPicture`: it only leads to the page of a picture. `place`: it leads to this place in the same text (placeOf in clean.ts). */
export interface Link { href: string; rel?: string; toPicture?: boolean; place?: string }
export const MARKS = ['strong', 'em', 'u', 's', 'sup', 'sub', 'code'] as const;
export type Mark = (typeof MARKS)[number];
/**
 * These are not printed, they only say what somebody meant by a line: the `size` of its letters in pixels, `centre`, in the middle, and `announced`,
 * what stood right below it and did not come over. `place`: the name of an anchor before these words, or around them; the heading that they become has it. `towards`:
 * a link to a place that no heading has yet.
 */
export type Marks = Readonly<Partial<Record<Mark, boolean>> & { link?: Link; size?: number; centre?: boolean; announced?: Lost; place?: string; towards?: Link }>;
/** `before`: the spaces at the beginning of a line, which count in a program alone. */
export interface Run { text: string; marks: Marks; before?: string }
export type Line = (Run | 'br')[];
export interface Picture { is: 'pic'; pic: OldPicture; link?: Link; caption: Line }
export type Block =
  | { is: 'p'; line: Line }
  | { is: 'h'; level: number; line: Line; id?: string }
  | { is: 'list'; start?: number; items: Block[][] }
  | { is: 'quote'; blocks: Block[] }
  | { is: 'pre'; text: string }
  | { is: 'hr' }
  | Picture
  | { is: 'gallery'; pics: Picture[] }
  | { is: 'video'; src: string; title: string }
  | { is: 'film'; pic: OldPicture; poster?: OldPicture }
  | { is: 'table'; rows: Cell[][] };
export interface Cell { head: boolean; span: string; blocks: Block[] }

/** The level of the words to click on above a part that opens, until the headings around it are known (levels in habits.ts). */
export const PANEL_LEVEL = 0.5;

/** Pictures that stood beside each other, or that somebody turned over like pages, are one block. */
export const together = (pics: Picture[]): Block[] => (pics.length > 1 ? [{ is: 'gallery', pics }] : pics);

export const words = (s: string): string => s.replace(/[\s\u200b\u2060\ufeff]+/g, ' ').trim();
export const short = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** A line without what nobody sees: double spaces, and spaces and line breaks at its ends. */
export function tidy(line: Line): Line {
  const out: Line = [];
  let space = true, before = '';
  for (const r of line) {
    if (r === 'br') { if (out.length) out.push(r); space = true; before = ''; continue; }
    if (space) before += /^\s*/.exec(r.text)![0];
    // A space that holds two parts together stays: before the signs of French, and in a number.
    let text = r.text.replace(/[\u200b\u2060\ufeff]/g, '').replace(/\u00a0(?=[:;!?»%€$])|(?<=«)\u00a0|(?<=\d)\u00a0(?=\d)/g, '\ue000').replace(/\s+/g, ' ').replace(/\ue000/g, '\u00a0');
    if (space) text = text.replace(/^ /, '');
    if (!text) continue;
    // A line break of the source is none that people see.
    const indent = before.replace(/^.*\n/s, '').replace(/\u00a0/g, ' ');
    out.push({ ...r, text, ...(indent ? { before: indent } : {}) });
    before = '';
    space = text.endsWith(' ');
  }
  for (;;) {
    const last = out.at(-1);
    if (last && last !== 'br') last.text = last.text.replace(/ $/, '');
    if (!last || (last !== 'br' && last.text)) return edged(out);
    out.pop();
  }
}
/** A space at the edge of a link stands outside of it: underlined it looks like a mistake. */
function edged(line: Line): Line {
  const same = (r: Run | 'br' | undefined, link: Link) => !!r && r !== 'br' && r.marks.link?.href === link.href && r.marks.link.place === link.place;
  return line.flatMap((r, i): Line => {
    const link = r !== 'br' && r.marks.link;
    if (!link) return [r];
    const before = /^\s/.test(r.text) && !same(line[i - 1], link), after = /\s$/.test(r.text) && !same(line[i + 1], link), text = r.text.slice(before ? 1 : 0, after ? -1 : undefined);
    const space = (is: boolean): Line => (is ? [{ text: ' ', marks: {} }] : []);
    return [...space(before), ...(text ? [{ ...r, text }] : []), ...space(after && !(before && !text))];
  });
}
export const lineText = (line: Line): string => line.map((r) => (r === 'br' ? ' ' : r.text)).join('');
/** Less than `n` letters, without looking at the others. */
export const isShort = (line: Line, n: number): boolean => line.every((r) => (n -= r === 'br' ? 1 : r.text.length) > 0);
export const marked = (line: Line, marks: Marks): Line => line.map((r) => (r === 'br' ? r : { ...r, marks: { ...r.marks, ...marks } }));
export const allBold = (line: Line): boolean => line.every((r) => r === 'br' || r.marks.strong || !r.text.trim());
/** A line in two, before the character `at` of its text. */
export function cut(line: Line, at: number): [Line, Line] {
  const first: Line = [], rest: Line = [];
  let n = 0;
  for (const r of line) {
    const here = at - n, long = r === 'br' ? 1 : r.text.length;
    n += long;
    if (here >= long) first.push(r);
    else if (here <= 0 || r === 'br') rest.push(r);
    else { first.push({ ...r, text: r.text.slice(0, here) }); rest.push({ ...r, text: r.text.slice(here) }); }
  }
  return [tidy(first), tidy(rest)];
}

export const within = (b: Block): Block[] => (b.is === 'quote' ? b.blocks : b.is === 'gallery' ? b.pics : b.is === 'list' ? b.items.flat() : b.is === 'table' ? b.rows.flat().flatMap((c) => c.blocks) : []);
/** What `take` finds in a block and in all within it, in one list for all of them: they can stand inside each other a hundred times. */
const gather = <T>(b: Block, take: (b: Block) => T[], out: T[] = []): T[] => { for (const x of take(b)) out.push(x); for (const x of within(b)) gather(x, take, out); return out; };
const ownLines = (b: Block): Line[] => (b.is === 'p' || b.is === 'h' ? [b.line] : b.is === 'pic' ? [b.caption] : []);
export const linesOf = (b: Block): Line[] => gather(b, ownLines);
export const picturesOf = (b: Block): Picture[] => gather(b, (x) => (x.is === 'pic' ? [x] : []));
export const linksOf = (b: Block): Link[] => gather(b, (x) => [...(x.is === 'pic' && x.link ? [x.link] : []), ...ownLines(x).flat().flatMap((r) => (r !== 'br' && r.marks.link ? [r.marks.link] : []))]);
/** The last line of a block, without a look at the others. */
export const lastLine = (b: Block | undefined): Line => { while (b && !ownLines(b).length) b = (b.is === 'list' ? b.items.at(-1) : b.is === 'table' ? b.rows.at(-1)?.at(-1)?.blocks : within(b))?.at(-1); return b ? ownLines(b)[0]! : []; };
export const textOf = (b: Block): string => (b.is === 'pre' ? b.text : [...linesOf(b).map(lineText), ...within(b).filter((x) => x.is === 'pre').map(textOf)].join(' '));
