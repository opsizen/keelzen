// Small WOFF2 files for tests: the tables that Keelzen reads, and no outlines, so a browser shows nothing with them.
import zlib from 'node:zlib';

export interface FontSpec {
  name?: string;
  license?: string;
  /** The characters it has. Default: printable ASCII. */
  chars?: string;
  /** A variable font has [first, last]; its letters get wider towards the last one. */
  weight?: number | [number, number];
  italic?: boolean;
  /** Advance of every letter, of 1000 units. */
  advance?: number;
  /** Tables that take the place of those made here. */
  tables?: Record<string, Buffer>;
}
export const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');

export const u16 = (...n: number[]) => { const b = Buffer.alloc(n.length * 2); n.forEach((x, i) => b.writeUInt16BE(x & 0xffff, i * 2)); return b; };
export const u32 = (...n: number[]) => { const b = Buffer.alloc(n.length * 4); n.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };
const base128 = (n: number) => { const out = [n & 127]; for (let x = n >>> 7; x; x >>>= 7) out.unshift((x & 127) | 128); return Buffer.from(out); };
const KNOWN = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2'];

export function fontFile({ name = 'Test Sans', license = 'Free to use', chars = ASCII, weight = 400, italic = false, advance = 500, tables: own = {} }: FontSpec = {}): Buffer {
  const codes = [...new Set([...chars].map((c) => c.codePointAt(0)!))].sort((a, b) => a - b);
  const glyphs = codes.length + 1;
  const head = Buffer.alloc(54); head.writeUInt16BE(1000, 18);
  const hhea = Buffer.alloc(36); hhea.writeInt16BE(950, 4); hhea.writeInt16BE(-250, 6); hhea.writeUInt16BE(glyphs, 34);
  const os2 = Buffer.alloc(96); os2.writeUInt16BE(Array.isArray(weight) ? 400 : weight, 4); os2.writeUInt16BE(italic ? 1 : 0, 62);
  const groups = Buffer.concat(codes.map((c, i) => u32(c, c, i + 1)));
  const cmap = Buffer.concat([u16(0, 1, 3, 10), u32(12), u16(12, 0), u32(16 + groups.length, 0, codes.length), groups]);
  const texts = ([[1, name], [13, license]] as [number, string][]).filter(([, t]) => t).map(([id, t]) => ({ id, body: Buffer.from(t, 'utf16le').swap16() }));
  let at = 0;
  const records = texts.map(({ id, body }) => { const r = u16(3, 1, 0x409, id, body.length, at); at += body.length; return r; });
  const tables: [string, Buffer][] = [
    ['cmap', cmap], ['head', head], ['hhea', hhea], ['hmtx', Buffer.concat(Array.from({ length: glyphs }, () => u16(advance, 0)))],
    ['name', Buffer.concat([u16(0, texts.length, 6 + 12 * texts.length), ...records, ...texts.map((t) => t.body)])], ['OS/2', os2],
  ];
  if (Array.isArray(weight)) {
    const fixed = (n: number) => n * 65536;
    tables.push(['fvar', Buffer.concat([u16(1, 0, 16, 2, 1, 20, 0, 0), Buffer.from('wght'), u32(fixed(weight[0]), fixed(400), fixed(weight[1])), u16(0, 256)])]);
    const regions = u16(1, 1, 0, 0x4000, 0x4000);
    const deltas = u16(glyphs, 1, 1, 0, ...Array.from({ length: glyphs }, () => 100));
    tables.push(['HVAR', Buffer.concat([u16(1, 0), u32(20, 0, 0, 0), u16(1), u32(12), u16(1), u32(12 + regions.length), regions, deltas])]);
  }
  for (const [tag, body] of Object.entries(own)) { const t = tables.find(([x]) => x === tag); if (t) t[1] = body; else tables.push([tag, body]); }
  const directory = Buffer.concat(tables.map(([tag, body]) => {
    const known = tag === 'fvar' ? 47 : KNOWN.indexOf(tag);
    return Buffer.concat([known < 0 ? Buffer.concat([Buffer.from([63]), Buffer.from(tag)]) : Buffer.from([known]), base128(body.length)]);
  }));
  const packed = zlib.brotliCompressSync(Buffer.concat(tables.map(([, body]) => body)));
  const length = 48 + directory.length + packed.length;
  return Buffer.concat([Buffer.from('wOF2'), u32(0x00010000, length), u16(tables.length, 0), u32(0, packed.length), u16(1, 0), u32(0, 0, 0, 0, 0), directory, packed]);
}
