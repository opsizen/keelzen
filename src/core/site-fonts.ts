// Font files that belong to a site, beside the built-in families (fonts.ts). A family has one or more WOFF2 files: weights, styles, and
// parts of the alphabet (unicode-range), of which a browser loads only those that a page needs. Files are stored and addressed by their
// hash and never change, so snapshots, undo and rollback only have to name them.
import { FONTS } from '../generated/fonts.js';
import { fail } from './errors.js';
import type { Tokens } from './schema.js';
import { SITE_FILES } from './scripts.js';
import type { FontMetrics } from './woff2.js';

export const FONT_CATEGORIES = ['sans-serif', 'serif', 'handwriting'] as const;
export interface SiteFace {
  sha: string;
  size: number;
  /** One weight, or the first and last of a variable font. */
  weight: number | [number, number];
  style: 'normal' | 'italic';
  /** The characters it has, as a CSS unicode-range; without it the file is for every character. */
  range?: string;
  /** Average letter width by weight (woff2.ts), for the fallback font. */
  widths?: Record<string, number>;
}
export interface SiteFont {
  name: string;
  category: (typeof FONT_CATEGORIES)[number];
  /** Under which terms the site may use it: a short note for people. */
  license: string;
  /** Line sizes, for the fallback font. */
  metrics?: Omit<FontMetrics, 'widths'>;
  faces: SiteFace[];
}
export type SiteFonts = ReadonlyMap<string, SiteFont>;

export const MAX_FONT_BYTES = 2 * 1024 * 1024;
export const MAX_FACES = 30;
export const MAX_FONTS = 10;

export const fontKey = (slug: string, sha: string) => `sites/${slug}/fonts/${sha}`;
export const faceUrl = (id: string, f: Pick<SiteFace, 'sha'>) => `${SITE_FILES}${id}.${f.sha.slice(0, 16)}.woff2`;

const builtIn = (id: string) => FONTS.some((f) => f.id === id);
/** The family name in CSS. A built-in family of the same name may be on the page too, so the one of the site gets another name then. */
export const familyName = (f: Pick<SiteFont, 'name'>) => (FONTS.some((x) => x.family.toLowerCase() === f.name.toLowerCase()) ? `${f.name} Site` : f.name);

/** The font as fonts.ts describes a built-in one, for the font stack and the fallback. */
export function siteFamily(f: SiteFont): { family: string; category: string; metrics?: FontMetrics } {
  const widths = Object.assign({}, ...f.faces.filter((x) => x.style === 'normal').map((x) => x.widths ?? {})) as Record<string, number>;
  return { family: familyName(f), category: f.category, ...(f.metrics ? { metrics: { ...f.metrics, ...(Object.keys(widths).length ? { widths } : {}) } } : {}) };
}

/** How far a weight is from what a file has. */
const off = (f: SiteFace, w: number) => (typeof f.weight === 'number' ? Math.abs(f.weight - w) : Math.max(0, f.weight[0] - w, w - f.weight[1]));
/** The weight that a browser takes for `w`. */
export function siteWeight(f: SiteFont, w: number): number {
  const face = [...f.faces].sort((a, b) => Number(a.style === 'italic') - Number(b.style === 'italic') || off(a, w) - off(b, w))[0]!;
  return typeof face.weight === 'number' ? face.weight : Math.min(face.weight[1], Math.max(face.weight[0], w));
}

export type Range = [number, number];
/** Characters of a CSS unicode-range as [first, last], in order; undefined when it is not one. */
export function parseRange(text: string): Range[] | undefined {
  const out: Range[] = [];
  for (const part of text.split(',')) {
    const m = /^\s*U\+(?:([0-9a-f]{1,6})(?:-([0-9a-f]{1,6}))?|([0-9a-f]{0,5}\?{1,5}))\s*$/i.exec(part);
    if (!m || (m[3]?.length ?? 0) > 6) return undefined;
    const [a, b] = m[3] ? [m[3].replace(/\?/g, '0'), m[3].replace(/\?/g, 'f')] : [m[1]!, m[2] ?? m[1]!];
    const r: Range = [parseInt(a, 16), parseInt(b, 16)];
    if (r[1] < r[0] || r[1] > 0x10ffff) return undefined;
    out.push(r);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/**
 * The ranges of a file as CSS. Every page carries this text, so of a font with very many holes only the largest stay: a browser that loads
 * the file for a character in one of the others finds none there and takes the next font for it.
 */
export function rangeText(ranges: Range[], most = 150): string {
  const holes = ranges.slice(1).map((r, i) => ({ before: i + 1, size: r[0] - ranges[i]![1] }));
  const kept = new Set(holes.sort((x, y) => y.size - x.size).slice(0, most - 1).map((h) => h.before));
  const out: Range[] = [];
  ranges.forEach(([from, to], i) => { if (i && !kept.has(i)) out.at(-1)![1] = to; else out.push([from, to]); });
  const hex = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');
  return out.map(([from, to]) => `U+${hex(from)}${to > from ? `-${hex(to)}` : ''}`).join(',');
}

const without = (ranges: Range[], taken: Range[]): Range[] => taken.reduce((left, [from, to]) => left.flatMap(([a, b]): Range[] =>
  (b < from || a > to ? [[a, b]] : [...(a < from ? [[a, from - 1] as Range] : []), ...(b > to ? [[to + 1, b] as Range] : [])])), ranges);

const sharedOut = new WeakMap<SiteFont, { face: SiteFace; ranges?: Range[] }[]>();
/**
 * The files of a family with the characters that each one is for. Parts of an alphabet overlap: most have a space and an "A" too, and a
 * browser would load the last one for these. So of the files with the same weight and style each character belongs to one: the one with the
 * latin letters goes first, then the smaller one.
 */
function shares(f: SiteFont): { face: SiteFace; ranges?: Range[] }[] {
  let out = sharedOut.get(f);
  if (!out) {
    const taken = new Map<string, Range[]>();
    out = [...f.faces].sort((a, b) => Number(!!b.widths) - Number(!!a.widths) || a.size - b.size).flatMap((face) => {
      const all = face.range ? parseRange(face.range) : undefined;
      if (!all) return [{ face }];
      const key = JSON.stringify([face.weight, face.style]), before = taken.get(key) ?? [];
      const ranges = without(all, before);
      taken.set(key, [...before, ...ranges]);
      return ranges.length ? [{ face, ranges }] : [];
    });
    sharedOut.set(f, out);
  }
  return out;
}

export const facesCss = (id: string, f: SiteFont): string => shares(f).map(({ face: x, ranges }) =>
  `@font-face{font-family:"${familyName(f)}";font-style:${x.style};font-display:swap;font-weight:${typeof x.weight === 'number' ? x.weight : x.weight.join(' ')};src:url(${faceUrl(id, x)}) format("woff2")${ranges ? `;unicode-range:${rangeText(ranges)}` : ''}}`).join('');

/** Files loaded ahead of the stylesheet: more than these would hold up the first picture. */
const MAX_PRELOAD = 4;
/**
 * Addresses of the files that the first view of a page needs, for the fonts of the site that its text and heading use. `heading`, `text`:
 * what is written there. Everything else loads when the browser comes to it.
 */
export function firstFiles(t: Tokens, fonts: SiteFonts, { heading, text }: { heading: string; text: string }): string[] {
  const out = new Set<string>();
  for (const [ref, weight, written] of [[t.fonts.body, 400, text], [t.fonts.heading, 700, heading]] as const) {
    const font = builtIn(ref.family) ? undefined : fonts.get(ref.family);
    if (!font) continue;
    const upright = shares(font).filter(({ face }) => face.style === 'normal');
    const best = Math.min(...upright.map(({ face }) => off(face, ref.weight ?? weight)));
    const fit = upright.filter(({ face }) => off(face, ref.weight ?? weight) === best);
    for (const char of new Set([...written].map((c) => c.codePointAt(0)!))) {
      const file = fit.find(({ ranges }) => !ranges || ranges.some(([a, b]) => char >= a && char <= b));
      if (file) out.add(faceUrl(ref.family, file.face));
    }
  }
  return [...out].slice(0, MAX_PRELOAD);
}

/** Fails when the design names a font that is not there. */
export function checkFonts(t: Tokens, fonts: SiteFonts): void {
  for (const role of ['heading', 'body', 'accent'] as const) {
    const id = t.fonts[role]?.family;
    if (id && !builtIn(id) && !fonts.has(id)) fail('font_in_use', `The design uses the font "${id}" (fonts.${role}), and it would not be there.`, `Choose another font first: tokens.update {"patch":{"fonts":{"${role}":{"family":"inter"}}}}.`);
  }
}
