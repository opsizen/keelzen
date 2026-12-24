// Fonts: the built-in families, and WOFF2 files that belong to the site (core/site-fonts.ts).
import { z } from 'zod';
import { define, o } from './registry.js';
import { fail } from '../core/errors.js';
import { fontCatalog, fontInfo } from '../core/fonts.js';
import { idStr } from '../core/schema.js';
import { sha256HexNative } from '../core/sha256.js';
import { FONT_CATEGORIES, MAX_FACES, MAX_FONTS, MAX_FONT_BYTES, checkFonts, familyName, fontKey, parseRange, rangeText, type SiteFace, type SiteFont } from '../core/site-fonts.js';
import { base64Decode } from '../core/util.js';
import { isWoff2, readWoff2 } from '../core/woff2.js';

const weightNumber = z.number().int().min(1).max(1000);

/** The weights to choose from: of a variable font each hundred, as the built-in fonts list theirs. */
const weightsOf = (f: SiteFont) => [...new Set(f.faces.flatMap(({ weight: w }) => (typeof w === 'number' ? w : [w[0], ...[100, 200, 300, 400, 500, 600, 700, 800, 900].filter((x) => x > w[0] && x < w[1]), w[1]])))].sort((a, b) => a - b);
/** `file`: how fonts.delete names one of them. */
const fontView = (id: string, f: SiteFont) => ({
  id, family: familyName(f), category: f.category, site: true, license: f.license,
  weights: weightsOf(f),
  files: f.faces.map((x) => ({ file: x.sha.slice(0, 16), weight: x.weight, style: x.style, bytes: x.size, ...(x.range ? { unicodeRange: x.range } : {}) })),
});

define({
  name: 'fonts.list', title: 'List available fonts', scope: 'read',
  description: 'The built-in fonts (latin letters) and those of the site (site:true, with their files and licence note). Use the id in tokens.update fonts.*.family. Another font: fonts.upload.',
  input: o({}),
  run: (ctx) => ({ fonts: [...fontCatalog(), ...[...ctx.site.fonts()].map(([id, f]) => fontView(id, f))] }),
});

define({
  name: 'fonts.upload', title: 'Add a font file to the site', scope: 'design', write: true, openWorld: true,
  description: `One WOFF2 file per call, from a public https URL or as base64 data, up to ${MAX_FONT_BYTES / 1024 / 1024} MB. Files with the same family id make one family: weights, italic, and parts of the alphabet (latin, latin-ext, vietnamese…), of which a page loads only those it needs. Weight, style, name, characters and letter sizes are read from the file, variable fonts with their range of weights; the platform makes a fallback font of the same size, so nothing jumps. license is needed when the file does not name one: only use fonts that the site may use. Then choose it: tokens.update {"patch":{"fonts":{"heading":{"family":"<id>","weight":700}}}}. A file for the same weight, style and characters takes the place of the one before.`,
  input: o({
    family: idStr.describe('Id of the family for tokens.update, for example "plus-jakarta-sans". Not the id of a built-in font.'),
    url: z.string().url().optional(), data: z.string().optional().describe('The file as base64.'),
    name: z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,59}$/u, 'Letters, digits, spaces, . _ and -, up to 60 characters').optional().describe('Name of the family; read from the file when left out.'),
    license: z.string().trim().min(2).max(300).optional().describe('For example "SIL Open Font License 1.1" or "Bought from … on 2026-05-02, web licence".'),
    weight: z.union([weightNumber, z.tuple([weightNumber, weightNumber])]).optional().describe('Only to correct the file: 700, or [200, 800] for a variable font.'),
    style: z.enum(['normal', 'italic']).optional(),
    unicodeRange: z.string().max(4000).optional().describe('CSS unicode-range of the file; read from the file when left out.'),
    category: z.enum(FONT_CATEGORIES).optional().describe('Kind of letters, for the fallback font.'),
  }),
  example: { family: 'my-font', url: 'https://example.com/fonts/my-font-latin-700.woff2', license: 'SIL Open Font License 1.1' },
  async run(ctx, input) {
    const { site, platform } = ctx;
    if (!!input.url === !!input.data) fail('invalid_input', 'Send exactly one of url or data.', 'Example: {"family":"my-font","url":"https://…/my-font.woff2"}.');
    const builtIn = fontInfo(input.family);
    if (builtIn) fail('font_taken', `"${input.family}" is the built-in font ${builtIn.family}.`, `Choose it with tokens.update, or give your files another id, like "${input.family}-own".`, 'family');
    let body: Uint8Array;
    if (input.url) {
      const r = await platform.ports.fetcher.safeFetch(input.url, { maxBytes: MAX_FONT_BYTES, field: 'url', timeoutMs: 30_000 });
      if (!r.ok) fail('fetch_failed', `The URL answered HTTP ${r.status}.`, 'Check the URL opens in a browser.', 'url');
      body = r.body;
    } else {
      try { body = base64Decode(input.data!); } catch { fail('invalid_base64', 'data is not valid base64.', 'Send the file bytes as base64 (a data: URL prefix is fine).', 'data'); }
    }
    if (body!.length > MAX_FONT_BYTES) fail('too_large', `The font is ${body!.length} bytes; the limit is ${MAX_FONT_BYTES} bytes.`, 'Split it into parts of the alphabet (subsets), each a file of its own.', 'data', { max: MAX_FONT_BYTES });
    if (!isWoff2(body!)) fail('unsupported_type', 'The file is not a WOFF2 font.', 'Convert the font to WOFF2 (from TTF, OTF or WOFF).', 'data', { font: true });
    const facts = await readWoff2(body!, platform.ports.brotli);
    const range = input.unicodeRange ? parseRange(input.unicodeRange) : undefined;
    if (input.unicodeRange && !range) fail('invalid_input', 'unicodeRange is not a CSS unicode-range.', 'Example: "U+0000-00FF,U+0131,U+0152-0153".', 'unicodeRange');
    const old = site.fonts().get(input.family);
    if (!old && site.fonts().size >= MAX_FONTS) fail('too_many_fonts', `A site can have up to ${MAX_FONTS} fonts of its own.`, 'Delete one that is not used (fonts.delete).', 'family');
    const license = input.license ?? facts?.license?.replace(/\s+/g, ' ').slice(0, 300) ?? old?.license;
    if (!license) fail('license_missing', 'The file does not say under which licence it may be used.', 'Send license: a short note, like "SIL Open Font License 1.1" or where the web licence was bought.', 'license');
    const sha = await sha256HexNative(body!);
    const weight = input.weight ?? facts?.weight ?? 400;
    if (typeof weight !== 'number' && weight[0] >= weight[1]) fail('invalid_input', 'The first weight has to be lower than the last one.', 'Example: [200, 800].', 'weight');
    const face: SiteFace = {
      sha, size: body!.length, weight, style: input.style ?? (facts?.italic ? 'italic' : 'normal'),
      ...(range || facts ? { range: rangeText(range ?? facts!.ranges) } : {}), ...(facts?.metrics.widths ? { widths: facts.metrics.widths } : {}),
    };
    const slot = (f: SiteFace) => JSON.stringify([f.weight, f.style, f.range]);
    const faces = [...(old?.faces ?? []).filter((f) => f.sha !== sha && slot(f) !== slot(face)), face];
    if (faces.length > MAX_FACES) fail('too_many_files', `A family can have up to ${MAX_FACES} files.`, 'Use a variable font: one file for all weights.', 'family');
    const { widths: _widths, ...lines } = facts?.metrics ?? {};
    const readable = facts?.family?.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 60);
    const next: SiteFont = {
      name: input.name ?? old?.name ?? (readable || input.family), category: input.category ?? old?.category ?? (facts?.serif ? 'serif' : 'sans-serif'),
      license: license!, ...(old?.metrics ?? facts ? { metrics: old?.metrics ?? (lines as SiteFont['metrics']) } : {}), faces,
    };
    // First the bytes, then the record that names them.
    await platform.ports.blob.put(fontKey(site.slug, sha), body!, { contentType: 'font/woff2' });
    site.putFont(ctx.actor.name, input.family, next);
    const warnings = facts ? [] : ['This server could not read the letter sizes, so text may move a little when the font arrives.'];
    if (facts && facts.serif === undefined && !input.category && !old) warnings.push('The file does not say whether its letters have serifs, so the fallback font has none. If they do, upload it again with category: "serif".');
    if (facts && !next.faces.some((f) => f.widths)) warnings.push('No file of this family has the latin letters yet, so the fallback font has no matching width. Upload that part too.');
    return { ...fontView(input.family, next), added: sha.slice(0, 16), ...(warnings.length ? { warnings } : {}) };
  },
});

define({
  name: 'fonts.delete', title: 'Delete a font of the site', scope: 'design', write: true, atomic: true,
  description: 'Removes a family that belongs to the site, or with file (from fonts.list) one of its files. Refused while the design uses the family. The live site keeps it until the next publish.',
  input: o({ family: idStr, file: z.string().regex(/^[0-9a-f]{16}$/, 'The file from fonts.list: 16 characters').optional() }),
  example: { family: 'my-font' },
  run(ctx, input) {
    const { site } = ctx;
    const fonts = site.fonts();
    const f = fonts.get(input.family) ?? fail('font_not_found', `The site has no font "${input.family}" of its own.`, 'List them with fonts.list.', 'family');
    const faces = input.file ? f.faces.filter((x) => !x.sha.startsWith(input.file!)) : [];
    if (input.file && faces.length === f.faces.length) fail('font_not_found', `The font "${input.family}" has no file "${input.file}".`, 'List them with fonts.list.', 'file');
    if (faces.length) {
      site.putFont(ctx.actor.name, input.family, { ...f, faces });
      return { deleted: input.file, ...fontView(input.family, { ...f, faces }) };
    }
    fonts.delete(input.family);
    checkFonts(site.tokens(), fonts);
    site.deleteFont(ctx.actor.name, input.family);
    return { deleted: input.family };
  },
});
