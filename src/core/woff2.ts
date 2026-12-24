// Reads what Keelzen has to know about a WOFF2 file: its name and licence, the weights it covers, the characters it has, and the line and
// letter sizes that a fallback font is matched to. Only tables that WOFF2 stores as they are; the outlines are left to the browser.
import { fail } from './errors.js';
import type { Ports } from './ports.js';

export interface FontMetrics { unitsPerEm: number; ascent: number; descent: number; lineGap: number; widths?: Record<string, number> }
export interface FontFacts {
  family?: string;
  license?: string;
  italic: boolean;
  /** Undefined: the file does not say (OS/2 panose), like most of the free ones. */
  serif?: boolean;
  /** The weights of a variable font, else one weight. */
  weight: number | [number, number];
  /** Characters of the font as [first, last]. */
  ranges: [number, number][];
  /** `widths`: average advance (em) of WIDTH_SAMPLE by weight; missing when the font does not have the letters of the sample. */
  metrics: FontMetrics;
}

/** The text that scripts/gen-assets.mjs measures the built-in fonts and their fallbacks with. Change both together. */
export const WIDTH_SAMPLE = 'The quick brown fox jumps over the lazy dog. Book a gel manicure for $35, Monday to Saturday 9:30 AM to 7 PM. 0123456789';

/** The tables of the WOFF2 list of known tags that are read here, by their number in it. */
const KNOWN: Record<number, string> = { 0: 'cmap', 1: 'head', 2: 'hhea', 3: 'hmtx', 5: 'name', 6: 'OS/2', 10: 'glyf', 11: 'loca', 39: 'avar', 47: 'fvar' };
/** A font of 2 MB unpacks to a few MB; what claims more is no font for a website. */
const MAX_UNPACKED = 24 * 1024 * 1024;
const MAX_CHARS = 200_000;
/** Steps of work for one file. A font with 60,000 characters and nine weights needs some hundred thousand; this many take a fraction of a second. */
const MAX_STEPS = 2_000_000;

export const isWoff2 = (b: Uint8Array): boolean => b.length > 48 && b[0] === 0x77 && b[1] === 0x4f && b[2] === 0x46 && b[3] === 0x32;
/**
 * The numbers of the file. A few packed bytes can name the same letters, texts or regions over and over, in every table, so each number that is
 * read is a step, and too many steps end the reading.
 */
class Reader extends DataView<ArrayBufferLike> {
  private left = MAX_STEPS;
  step(): void { if (--this.left < 0) throw new RangeError('work'); }
  override getUint8(o: number) { this.step(); return super.getUint8(o); }
  override getInt8(o: number) { this.step(); return super.getInt8(o); }
  override getUint16(o: number) { this.step(); return super.getUint16(o); }
  override getInt16(o: number) { this.step(); return super.getInt16(o); }
  override getUint32(o: number) { this.step(); return super.getUint32(o); }
  override getInt32(o: number) { this.step(); return super.getInt32(o); }
}
const viewOf = (b: Uint8Array) => new Reader(b.buffer, b.byteOffset, b.byteLength);
const tagAt = (v: Reader, o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

interface Table { at: number; transformed: boolean }

/** The directory: where each table begins in the unpacked data, and where the packed data is. Throws RangeError past the end of the file. */
function directory(b: Uint8Array): { tables: Map<string, Table>; packed: Uint8Array; size: number } {
  const v = viewOf(b);
  if (v.getUint32(8) !== b.length || tagAt(v, 4) === 'ttcf') throw new RangeError('length');
  const packedSize = v.getUint32(20);
  let o = 48;
  const number = () => {
    let n = 0;
    for (let i = 0; i < 5; i++) {
      const c = v.getUint8(o++);
      n = n * 128 + (c & 127);
      if (!(c & 128)) return n;
    }
    throw new RangeError('number');
  };
  const tables = new Map<string, Table>();
  let size = 0;
  for (let i = v.getUint16(12); i > 0; i--) {
    const flags = v.getUint8(o++);
    let tag = KNOWN[flags & 63] ?? '';
    if ((flags & 63) === 63) { tag = tagAt(v, o); o += 4; }
    const plain = number();
    const transformed = tag === 'glyf' || tag === 'loca' ? flags >> 6 !== 3 : flags >> 6 !== 0;
    if (tag) tables.set(tag, { at: size, transformed });
    size += transformed ? number() : plain;
  }
  if (o + packedSize > b.length) throw new RangeError('data');
  return { tables, packed: b.subarray(o, o + packedSize), size };
}

/** Character → glyph, from the Unicode table of the font (cmap format 4 or 12). */
function characters(v: Reader, cmap: number): Map<number, number> {
  let table = -1;
  for (let i = 0, best = -1; i < v.getUint16(cmap + 2); i++) {
    const r = cmap + 4 + i * 8, platform = v.getUint16(r), encoding = v.getUint16(r + 2);
    const sub = cmap + v.getUint32(r + 4), format = v.getUint16(sub);
    const rank = format === 12 ? 2 : format === 4 && (platform === 0 || (platform === 3 && encoding === 1)) ? 1 : -1;
    if (rank > best) { best = rank; table = sub; }
  }
  const out = new Map<number, number>();
  const add = (char: number, glyph: number) => {
    v.step();
    if (glyph && char >= 0x20) out.set(char, glyph);
    if (out.size > MAX_CHARS) throw new RangeError('characters');
  };
  if (table < 0) return out;
  if (v.getUint16(table) === 12) {
    for (let i = 0; i < v.getUint32(table + 12); i++) {
      const g = table + 16 + i * 12, first = v.getUint32(g), last = v.getUint32(g + 4), glyph = v.getUint32(g + 8);
      if (last > 0x10ffff) throw new RangeError('character');
      for (let c = first; c <= last; c++) add(c, glyph + c - first);
    }
    return out;
  }
  const size = v.getUint16(table + 6), ends = table + 14, starts = ends + size + 2, deltas = starts + size, offsets = deltas + size;
  for (let s = 0; s < size; s += 2) {
    const delta = v.getUint16(deltas + s), offset = v.getUint16(offsets + s), first = v.getUint16(starts + s);
    for (let c = first; c <= v.getUint16(ends + s) && c < 0xffff; c++) {
      const glyph = offset ? v.getUint16(offsets + s + offset + (c - first) * 2) : c;
      add(c, glyph ? (glyph + delta) & 0xffff : 0);
    }
  }
  return out;
}

function rangesOf(chars: Iterable<number>): [number, number][] {
  const out: [number, number][] = [];
  for (const c of [...chars].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && c === last[1] + 1) last[1] = c; else out.push([c, c]);
  }
  return out;
}

const f2 = (v: Reader, o: number) => v.getInt16(o) / 16384;

interface Axes { count: number; weight: number; min: number; start: number; max: number }
/** The axes of a variable font (fvar), when one of them is the weight. */
function weightAxis(v: Reader, fvar: number): Axes | undefined {
  const first = fvar + v.getUint16(fvar + 4), count = v.getUint16(fvar + 8), size = v.getUint16(fvar + 10);
  for (let i = 0; i < count; i++) {
    const a = first + i * size;
    if (tagAt(v, a) === 'wght') return { count, weight: i, min: v.getInt32(a + 4) / 65536, start: v.getInt32(a + 8) / 65536, max: v.getInt32(a + 12) / 65536 };
  }
  return undefined;
}
/** A weight on the scale from -1 to 1 that the tables of a variable font use, bent by avar. */
function normalized(v: Reader, axes: Axes, avar: number | undefined, weight: number): number {
  const { min, start, max } = axes;
  const n = weight < start ? (start > min ? (weight - start) / (start - min) : 0) : max > start ? (weight - start) / (max - start) : 0;
  if (avar === undefined) return n;
  let o = avar + 8;
  for (let i = 0; i < axes.weight; i++) o += 2 + v.getUint16(o) * 4;
  for (let i = 1; i < v.getUint16(o); i++) {
    const a = o + 2 + (i - 1) * 4, [x0, y0, x1, y1] = [f2(v, a), f2(v, a + 2), f2(v, a + 4), f2(v, a + 6)];
    if (n <= x1) return x1 === x0 ? y1 : y0 + ((n - x0) * (y1 - y0)) / (x1 - x0);
  }
  return n;
}

/** How much the advance of a glyph differs from the one in hmtx, at a normalized weight (HVAR). */
function advanceDelta(v: Reader, hvar: number, axes: Axes, at: number): (glyph: number) => number {
  const store = hvar + v.getUint32(hvar + 4), regions = store + v.getUint32(store + 2), axisCount = v.getUint16(regions);
  const scalars = new Map<number, number>();
  const scalar = (region: number): number => {
    const known = scalars.get(region);
    if (known !== undefined) return known;
    const s = scalarOf(region);
    scalars.set(region, s);
    return s;
  };
  const scalarOf = (region: number) => {
    let s = 1;
    for (let i = 0; i < axisCount; i++) {
      const r = regions + 4 + (region * axisCount + i) * 6, [from, peak, to] = [f2(v, r), f2(v, r + 2), f2(v, r + 4)];
      const c = i === axes.weight ? at : 0;
      if (peak === 0 || from > peak || peak > to || (from < 0 && to > 0)) continue;
      if (c < from || c > to) return 0;
      if (c !== peak) s *= c < peak ? (c - from) / (peak - from) : (to - c) / (to - peak);
    }
    return s;
  };
  const mapAt = v.getUint32(hvar + 8), map = hvar + mapAt;
  const place = (glyph: number): [number, number] => {
    if (!mapAt) return [0, glyph];
    const long = v.getUint8(map) === 1, form = v.getUint8(map + 1), count = long ? v.getUint32(map + 2) : v.getUint16(map + 2);
    if (!count) return [0, glyph];
    const size = ((form >> 4) & 3) + 1, inner = (form & 15) + 1;
    let entry = 0;
    for (let i = 0, o = map + (long ? 6 : 4) + Math.min(glyph, count - 1) * size; i < size; i++) entry = entry * 256 + v.getUint8(o + i);
    return [Math.floor(entry / 2 ** inner), entry % 2 ** inner];
  };
  return (glyph) => {
    const [outer, inner] = place(glyph);
    if (outer >= v.getUint16(store + 6)) return 0;
    const data = store + v.getUint32(store + 8 + outer * 4), items = v.getUint16(data), words = v.getUint16(data + 2), count = v.getUint16(data + 4);
    if (inner >= items) return 0;
    const [big, small] = words & 0x8000 ? [4, 2] : [2, 1], wide = words & 0x7fff;
    let o = data + 6 + count * 2 + inner * (wide * big + (count - wide) * small), sum = 0;
    for (let i = 0; i < count; i++) {
      const size = i < wide ? big : small;
      sum += (size === 4 ? v.getInt32(o) : size === 2 ? v.getInt16(o) : v.getInt8(o)) * scalar(v.getUint16(data + 6 + i * 2));
      o += size;
    }
    return sum;
  };
}

/** A text of the name table, in English when it has one. */
function nameOf(v: Reader, name: number, ids: number[]): string | undefined {
  const texts = name + v.getUint16(name + 4);
  const found = new Map<number, string>();
  for (let i = 0; i < v.getUint16(name + 2); i++) {
    const r = name + 6 + i * 12, platform = v.getUint16(r), language = v.getUint16(r + 4), id = v.getUint16(r + 6);
    if (!ids.includes(id) || platform === 1 || (found.has(id) && language !== 0x409)) continue;
    let text = '';
    for (let o = texts + v.getUint16(r + 10), end = o + v.getUint16(r + 8); o + 1 < end; o += 2) text += String.fromCharCode(v.getUint16(o));
    if (text.trim()) found.set(id, text.trim());
  }
  return ids.map((id) => found.get(id)).find(Boolean);
}

const HUNDREDS = [100, 200, 300, 400, 500, 600, 700, 800, 900];

function facts(v: Reader, tables: Map<string, Table>): FontFacts {
  const need = (tag: string) => tables.get(tag)?.at ?? fail('font_unreadable', `The font has no table "${tag}".`, 'Export the font again as WOFF2.', 'data');
  const head = need('head'), hhea = need('hhea'), os2 = need('OS/2'), chars = characters(v, need('cmap')), hmtx = need('hmtx');
  const at = (tag: string) => tables.get(tag)?.at;
  const unitsPerEm = v.getUint16(head + 18);
  if (unitsPerEm < 16 || !chars.size) throw new RangeError('empty');
  const style = v.getUint16(os2 + 62), typo = (style & 128) !== 0;
  const fvar = at('fvar'), axes = fvar === undefined ? undefined : weightAxis(v, fvar);
  const names = at('name'), written = Math.min(1000, Math.max(1, v.getUint16(os2 + 4)));
  // For the sake of an old Windows many thin fonts write 250 or 275; their name says which of the two weights they are.
  const own = written !== 250 && written !== 275 ? written : /extra ?light|ultra ?light/i.test((names !== undefined && nameOf(v, names, [17, 4])) || '') ? 200 : written === 250 ? 100 : 200;
  const weight: FontFacts['weight'] = axes && axes.max > axes.min ? [Math.round(axes.min), Math.round(axes.max)] : own;

  const count = v.getUint16(hhea + 34);
  // The transformed hmtx leaves out the side bearings: a byte of flags, then the advances alone.
  const packedAdvances = tables.get('hmtx')!.transformed;
  const advance = (glyph: number) => { const i = Math.min(glyph, count - 1); return v.getUint16(packedAdvances ? hmtx + 1 + i * 2 : hmtx + i * 4); };
  const glyphs = [...WIDTH_SAMPLE].map((ch) => chars.get(ch.codePointAt(0)!));
  const widths: Record<string, number> = {};
  if (glyphs.every((g) => g !== undefined)) {
    const hvar = at('HVAR');
    for (const w of Array.isArray(weight) ? HUNDREDS.filter((x) => x >= weight[0]! && x <= weight[1]!) : [weight]) {
      const delta = axes && hvar !== undefined ? advanceDelta(v, hvar, axes, normalized(v, axes, at('avar'), w)) : () => 0;
      const sum = glyphs.reduce<number>((n, g) => n + advance(g!) + delta(g!), 0);
      widths[w] = Math.round((sum / glyphs.length / unitsPerEm) * 10_000) / 10_000;
    }
  }
  const panose = v.getUint8(os2 + 32) === 2 ? v.getUint8(os2 + 33) : 0; // of a Latin text font: 2 to 10 have serifs, 11 to 15 have none
  return {
    family: names === undefined ? undefined : nameOf(v, names, [16, 1]),
    license: names === undefined ? undefined : nameOf(v, names, [13, 14]),
    italic: (style & 1) !== 0, ...(panose >= 2 ? { serif: panose <= 10 } : {}), weight, ranges: rangesOf(chars.keys()),
    metrics: {
      unitsPerEm,
      ascent: v.getInt16(typo ? os2 + 68 : hhea + 4), descent: Math.abs(v.getInt16(typo ? os2 + 70 : hhea + 6)), lineGap: v.getInt16(typo ? os2 + 72 : hhea + 8),
      ...(Object.keys(widths).length ? { widths } : {}),
    },
  };
}

/** What is in a WOFF2 file; undefined when this runtime has no Brotli. Fails with `font_unreadable` for a damaged file. */
export async function readWoff2(body: Uint8Array, brotli: Ports['brotli']): Promise<FontFacts | undefined> {
  const damaged = (): never => fail('font_unreadable', 'The font file is damaged or is a collection of several fonts.', 'Export the font again, one WOFF2 file for each font.', 'data');
  try {
    const { tables, packed, size } = directory(body);
    if (size > MAX_UNPACKED) return damaged();
    if (!brotli) return undefined;
    const data = await brotli(packed, size);
    if (data.length !== size) return damaged();
    return facts(viewOf(data), tables);
  } catch (e) {
    if (e instanceof Error && 'fix' in e) throw e;
    return damaged();
  }
}
