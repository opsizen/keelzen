// Fonts that belong to a site: what is read from the file, how pages load it, and that it goes with snapshots, undo and the static export.
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { unpackBrotli } from '../src/adapters/node/brotli.js';
import type { Actor } from '../src/core/instance.js';
import { fontPlan } from '../src/core/fonts.js';
import { parseRange, rangeText } from '../src/core/site-fonts.js';
import { defaultTokens } from '../src/core/tokens.js';
import { readWoff2 } from '../src/core/woff2.js';
import { exportSite } from '../src/export/static.js';
import { FONTS } from '../src/generated/fonts.js';
import { fontFile, u16, u32, type FontSpec } from './font-file.js';
import { hero, makeEnv, quickest, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const VIET = 'ăắằẳẵặđơớờởỡợưứừửữự';
const upload = (family: string, spec: FontSpec = {}, more: object = {}) => env!.ok('fonts.upload', { family, data: fontFile(spec).toString('base64'), ...more });
const use = (heading: string, body = 'inter') => env!.ok('tokens.update', { patch: { fonts: { heading: { family: heading, weight: 700 }, body: { family: body, weight: 400 } } } });
const actor = (scope: Actor['scopes'][number]): Actor => ({ id: `tok_${scope}`, name: scope, scopes: [scope], site: 'demo', via: 'mcp' });
const preloads = (html: string) => [...html.matchAll(/<link rel="preload" href="([^"]+)" as="font" type="font\/woff2" crossorigin>/g)].map((m) => m[1]!.replace(/&amp;/g, '&'));
const files = (html: string) => [...new Set([...html.matchAll(/\/_kz\/site\/[a-z0-9.-]+\.woff2/g)].map((m) => m[0]))];
/** Published home page with a heading and a text. */
async function site(heading = 'Fresh bread', text = '') {
  env = await makeEnv();
  await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', heading, text ? `<p>${text}</p>` : '') });
}

describe('reading a WOFF2 file', () => {
  it('finds in the built-in fonts what the font tools found: sizes of the lines and width of the letters', async () => {
    for (const f of FONTS) for (const w of [f.weights[0]!, f.weights.at(-1)!]) {
      const facts = (await readWoff2(fs.readFileSync(`assets/fonts/${f.id}-latin-${w}-normal.woff2`), unpackBrotli))!;
      const { widths, ...lines } = f.metrics!;
      expect([f.id, facts.weight, facts.italic, facts.metrics]).toEqual([f.id, w, false, { ...lines, widths: { [w]: widths![w] } }]);
    }
  });
  it('reads name, licence, weights and characters, and the width of each weight of a variable font', async () => {
    const facts = (await readWoff2(fontFile({ name: 'Nắng', license: 'OFL', weight: [200, 800], chars: VIET }), unpackBrotli))!;
    expect(facts).toMatchObject({ family: 'Nắng', license: 'OFL', weight: [200, 800], italic: false });
    expect(facts.metrics).toEqual({ unitsPerEm: 1000, ascent: 950, descent: 250, lineGap: 0 }); // no latin letters: no width
    expect(rangeText(facts.ranges)).toContain('U+0103');
    const latin = (await readWoff2(fontFile({ weight: [200, 800], italic: true }), unpackBrotli))!;
    expect(latin.italic).toBe(true);
    expect(latin.metrics.widths).toEqual({ 200: 0.5, 300: 0.5, 400: 0.5, 500: 0.525, 600: 0.55, 700: 0.575, 800: 0.6 });
  });
  it('refuses damaged files and files that unpack to more than they say', async () => {
    const good = fontFile();
    const cut = Buffer.from(good.subarray(0, good.length - 20));
    const lying = Buffer.from(good); lying.writeUInt32BE(good.length + 1, 8);
    const torn = Buffer.from(good); torn.fill(0xff, good.length - 40);
    const huge = Buffer.from(good); huge.fill(0xff, 49, 52); // a table of many MB
    for (const [what, b] of Object.entries({ cut, lying, torn, huge })) await expect(readWoff2(b, unpackBrotli), what).rejects.toMatchObject({ code: 'font_unreadable' });
    expect(await readWoff2(good, undefined)).toBe(undefined);
  });
  it('gives up at once on a small file that names the same things over and over, in whatever table', async () => {
    const cmap12 = (groups: number, first: number, last: number) => Buffer.concat([u16(0, 1, 3, 10), u32(12), u16(12, 0), u32(16 + groups * 12, 0, groups), Buffer.alloc(groups * 12, u32(first, last, 1))]);
    // 32,000 segments of 65,535 characters each, all of them without a glyph.
    const segments = 32_000, column = (n: number) => Buffer.alloc(segments * 2, u16(n));
    const cmap4 = Buffer.concat([u16(0, 1, 3, 1), u32(12), u16(4, 0, 0, segments * 2, 0, 0, 0), column(0xffff), u16(0), column(0), column(0), column(0x8000), Buffer.alloc(200_000)]);
    const records = 5_000;
    const name = Buffer.concat([u16(0, records, 6 + 12 * records), Buffer.alloc(records * 12, u16(3, 1, 0x409, 16, 65_534, 0)), Buffer.alloc(65_534, 'A')]);
    // Each letter adds up 65,535 regions with 65,535 axes each.
    const many = 65_535, regions = Buffer.concat([u16(many, 1), Buffer.alloc(many * 6)]);
    const HVAR = Buffer.concat([u16(1, 0), u32(20, 0, 0, 0), u16(1), u32(12), u16(1), u32(12 + regions.length), regions, u16(96, 0, many), Buffer.alloc(many * 2 + many * 96)]);
    const avar = Buffer.concat([u16(1, 0, 0, many), Buffer.alloc(200_000)]);
    const fvar = Buffer.concat([u16(1, 0, 16, 2, many, 0, 0, 0), Buffer.alloc(100)]);
    const files: Record<string, FontSpec> = {
      'cmap 12, the same characters': { tables: { cmap: cmap12(1_900_000, 0x20, 190_000) } },
      'cmap 12, control characters': { tables: { cmap: cmap12(1_900_000, 0, 0x1f) } },
      'cmap 12, all characters': { tables: { cmap: cmap12(1, 0, 0x10ffff) } },
      'cmap 4': { tables: { cmap: cmap4 } },
      name: { tables: { name } },
      HVAR: { weight: [100, 900], tables: { HVAR } },
    };
    for (const [what, spec] of Object.entries(files)) {
      const file = fontFile(spec);
      expect(file.length, what).toBeLessThan(5_000);
      expect(await quickest(() => expect(readWoff2(file, unpackBrotli), what).rejects.toMatchObject({ code: 'font_unreadable' })), what).toBeLessThan(1000);
    }
    for (const [tag, body] of Object.entries({ avar, fvar })) {
      const file = fontFile({ weight: [100, 900], tables: { [tag]: body } });
      expect(await quickest(() => readWoff2(file, unpackBrotli).catch(() => undefined)), tag).toBeLessThan(1000);
    }
  });
  it('has room for a font with 60,000 characters and nine weights', async () => {
    const chars = Array.from({ length: 60_000 }, (_, i) => String.fromCodePoint(i < 50_000 ? 0x20 + i : 0x20000 + i)).join('');
    const facts = (await readWoff2(fontFile({ chars, weight: [100, 900] }), unpackBrotli))!;
    expect(facts.ranges).toEqual([[0x20, 0x20 + 49_999], [0x20000 + 50_000, 0x20000 + 59_999]]);
    expect(Object.keys(facts.metrics.widths!)).toHaveLength(9);
  });
});

it('unicode-range goes in and out, and a font with very many holes keeps the largest', () => {
  expect(parseRange('U+0-FF, u+0131,U+4??')).toEqual([[0, 255], [0x131, 0x131], [0x400, 0x4ff]]);
  for (const bad of ['', 'U+', 'U+GG', 'U+20-10', 'U+110000', 'U+0020;} body{', 'U+4??????']) expect(parseRange(bad), bad).toBe(undefined);
  expect(rangeText([[1, 2], [4, 5], [90, 95], [97, 97], [200, 200]], 3)).toBe('U+0001-0005,U+005A-0061,U+00C8');
});

describe('fonts.upload', () => {
  it('shows the font beside the built-in ones, on the page only when the design uses it, with a fallback of the same size', async () => {
    await site();
    expect(await upload('brand-sans', { weight: [200, 800] })).toMatchObject({ id: 'brand-sans', family: 'Test Sans', site: true, license: 'Free to use', weights: [200, 300, 400, 500, 600, 700, 800] });
    expect((await env!.ok('fonts.list')).fonts.map((f: any) => f.id)).toEqual([...FONTS.map((f) => f.id), 'brand-sans']);
    expect(files((await env!.ok('preview.render', { full: true })).html)).toEqual([]);
    await use('brand-sans', 'brand-sans');
    await env!.ok('publish');
    const html = await (await env!.get('/')).text();
    expect(html).toContain('--kz-ff-heading:"Test Sans","Test Sans Fallback",system-ui');
    expect(html).toMatch(/@font-face\{font-family:"Test Sans";font-style:normal;font-display:swap;font-weight:200 800;src:url\(\/_kz\/site\/brand-sans\.[0-9a-f]{16}\.woff2\) format\("woff2"\);unicode-range:U\+0020-007E\}/);
    // 0.5 em at weight 400 against 0.4683 of Arial, and 0.575 at 700 against 0.4955 of its bold face.
    expect(html).toMatch(/"Test Sans Fallback";font-style:normal;font-weight:400;src:local\("Arial"\)[^}]*size-adjust:106\.77%/);
    expect(html).toMatch(/"Test Sans Fallback";font-style:normal;font-weight:700;src:local\("Arial Bold"\)[^}]*size-adjust:116\.04%/);
    // Nothing of the built-in fonts, and nothing from elsewhere.
    expect(html).not.toContain('/_kz/fonts/');
    expect(preloads(html)).toEqual(files(html));
    const [url] = files(html);
    const file = await env!.get(url!);
    expect([file.status, file.headers.get('content-type'), file.headers.get('x-content-type-options'), file.headers.get('cache-control')]).toEqual([200, 'font/woff2', 'nosniff', 'public, max-age=31536000, immutable']);
    expect(Buffer.from(await file.arrayBuffer()).equals(fontFile({ weight: [200, 800] }))).toBe(true);
  });

  it('gives each character to one file, and loads ahead only what the first view needs', async () => {
    await site('Bread', 'Plain text');
    await upload('brand-sans', { chars: `A ${VIET}`, weight: [200, 800], advance: 510 });
    await upload('brand-sans', { weight: [200, 800] });
    await use('brand-sans', 'brand-sans');
    const html = async () => (await env!.ok('preview.render', { full: true })).html as string;
    const ranges = [...(await html()).matchAll(/font-weight:200 800;src:url\(([^)]+)\)[^}]*unicode-range:([^}]+)\}/g)].map((m) => [m[1]!, m[2]!] as const);
    // The space and the "A" of the second file belong to the one with the latin letters.
    expect(ranges.map(([, r]) => r.split(',')[0])).toEqual(['U+0020-007E', 'U+0103']);
    expect(preloads(await html())).toEqual([ranges[0]![0]]);
    await env!.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Bánh mì nóng của đường phố') });
    expect(preloads(await html())).toEqual([ranges[0]![0], ranges[1]![0]]);
  });

  it('a font with single weights loads the file of the weight', async () => {
    await site();
    for (const weight of [400, 700]) await upload('brand-sans', { weight, advance: weight });
    await use('brand-sans');
    const html = (await env!.ok('preview.render', { full: true })).html;
    const bold = /font-weight:700;src:url\((\/_kz\/site[^)]+)\)/.exec(html)![1];
    expect(preloads(html)).toEqual(['/_kz/fonts/inter-latin-400-normal.woff2', bold]);
    const { files: list } = (await env!.ok('fonts.list')).fonts.at(-1);
    expect(list.map((f: any) => f.weight)).toEqual([400, 700]);
    expect(await env!.ok('fonts.delete', { family: 'brand-sans', file: list[0].file })).toMatchObject({ deleted: list[0].file, weights: [700] });
  });

  it('a font named like a built-in one keeps apart from it', async () => {
    await site();
    await upload('own-inter', { name: 'Inter' });
    await use('own-inter');
    expect((await env!.ok('preview.render', { full: true })).html).toContain('--kz-ff-heading:"Inter Site","Inter Site Fallback"');
  });

  it('refuses what is no font, has no licence, takes a built-in id or would break out of the stylesheet', async () => {
    await site();
    const codes = async (input: object) => { const r = await env!.run('fonts.upload', { family: 'brand-sans', data: fontFile().toString('base64'), ...input }); return r.ok ? 'ok' : r.error.code; };
    expect(await codes({ data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64') })).toBe('unsupported_type');
    expect(await codes({ data: Buffer.concat([Buffer.from('wOFF'), fontFile().subarray(4)]).toString('base64') })).toBe('unsupported_type');
    expect(await codes({ data: fontFile().subarray(0, 200).toString('base64') })).toBe('font_unreadable');
    expect(await codes({ data: Buffer.concat([fontFile(), Buffer.alloc(2 * 1024 * 1024)]).toString('base64') })).toBe('too_large');
    expect(await codes({ data: fontFile({ license: '' }).toString('base64') })).toBe('license_missing');
    expect(await codes({ family: 'inter' })).toBe('font_taken');
    expect(await codes({ name: 'x";}body{display:none' })).toBe('invalid_input');
    expect(await codes({ unicodeRange: 'U+20-7F;}body{display:none}' })).toBe('invalid_input');
    expect(await env!.run('tokens.update', { patch: { fonts: { body: { family: 'brand-sans' } } } })).toMatchObject({ error: { code: 'font_unknown' } });
    // A name in the file cannot break out either.
    expect(await upload('brand-sans', { name: 'Ev"il;}{' })).toMatchObject({ family: 'Evil' });
    // Fonts are design: the scopes below may not.
    expect(await env!.run('fonts.upload', { family: 'other', data: fontFile().toString('base64') }, actor('content'))).toMatchObject({ error: { code: 'forbidden' } });
  });

  it('works without a way to read the file, and says what is missing then', async () => {
    await site();
    (env!.platform.ports as { brotli?: unknown }).brotli = undefined;
    expect(await env!.run('fonts.upload', { family: 'brand-sans', data: fontFile().toString('base64') })).toMatchObject({ error: { code: 'license_missing' } });
    const r = await upload('brand-sans', {}, { license: 'OFL', name: 'Brand', weight: [200, 800] });
    expect(r).toMatchObject({ family: 'Brand', weights: [200, 300, 400, 500, 600, 700, 800], warnings: [expect.stringContaining('letter sizes')] });
    await use('brand-sans');
    expect((await env!.ok('preview.render', { full: true })).html).toContain('font-weight:200 800');
  });
});

it('the built-in fonts load as before when the site has none of its own', () => {
  const t = defaultTokens();
  expect(fontPlan(t, new Map())).toEqual(fontPlan(t));
});

describe('a font in the life of a site', () => {
  it('a draft font is no visitor\'s, and the preview gets it with a ticket', async () => {
    await site();
    await env!.ok('publish');
    await upload('brand-sans');
    await use('brand-sans');
    const page = await env!.get('/_kz/preview/?site=demo', 'demo.test', { authorization: `Bearer ${env!.token(['read'])}` });
    const url = preloads(await page.text()).find((u) => u.startsWith('/_kz/site/'))!;
    expect(url).toMatch(/\?ticket=tok_/);
    const own = await env!.get(url);
    expect([own.status, own.headers.get('cache-control'), own.headers.get('access-control-allow-origin')]).toEqual([200, 'no-store', '*']);
    const visitor = await env!.get(url.split('?')[0]!);
    expect([visitor.status, visitor.headers.get('cache-control')]).toEqual([404, 'no-store']);
  });

  it('undo, rollback and restore bring it back; it cannot go while the design uses it', async () => {
    await site();
    await env!.ok('publish');
    const designer = actor('design');
    await upload('brand-sans', {}, {});
    await use('brand-sans');
    const second = (await env!.ok('publish')).snapshot;
    const url = files(await (await env!.get('/')).text())[0]!;
    expect(await env!.run('fonts.delete', { family: 'brand-sans' }, designer)).toMatchObject({ error: { code: 'font_in_use' } });
    const list = async (entity: string) => (await env!.ok('revisions.list', { entity })).revisions[0].id;
    expect(await env!.run('revisions.revert', { id: await list('font') }, designer)).toMatchObject({ error: { code: 'font_in_use' } });

    await use('inter');
    await env!.ok('fonts.delete', { family: 'brand-sans' }, designer);
    expect((await env!.ok('publish.pending')).removed).toEqual([{ kind: 'font', id: 'brand-sans', title: 'Test Sans' }]);
    await env!.ok('publish');
    expect((await env!.get(url)).status).toBe(404);
    // Back to the version with the font, for visitors and for the draft; a key for publishing is enough.
    await env!.ok('rollback', { snapshot: second }, actor('publish'));
    expect(await (await env!.get('/')).text()).toContain(url);
    expect((await env!.get(url)).status).toBe(200);
    await env!.ok('history.restore', { snapshot: second }, actor('publish'));
    expect((await env!.ok('fonts.list')).fonts.at(-1).id).toBe('brand-sans');
    expect((await env!.ok('tokens.get')).tokens.fonts.heading.family).toBe('brand-sans');
    await env!.ok('undo', {}, actor('publish'));
    expect((await env!.ok('tokens.get')).tokens.fonts.heading.family).toBe('inter');
    expect((await env!.ok('fonts.list')).fonts.some((f: any) => f.site)).toBe(false);
    // And a deleted font comes back with undo.
    await upload('brand-sans');
    await env!.ok('fonts.delete', { family: 'brand-sans' }, designer);
    await env!.ok('undo', {}, designer);
    expect((await env!.ok('fonts.list')).fonts.at(-1).id).toBe('brand-sans');
  });

  it('the static export has the files that its pages name', async () => {
    await site();
    await upload('brand-sans');
    await upload('not-used', { name: 'Other', advance: 700 });
    await use('brand-sans');
    await env!.ok('publish');
    const out = new Map<string, string | Uint8Array>();
    await exportSite(env!.platform, 'demo', async (path, body) => { out.set(path, body); });
    const named = files(String(out.get('index.html')));
    expect(named).toHaveLength(1);
    expect([...out.keys()].filter((p) => p.startsWith('_kz/site/')).map((p) => '/' + p)).toEqual(named);
    expect(Buffer.from(out.get(named[0]!.slice(1)) as Uint8Array).equals(fontFile())).toBe(true);
    expect(String(out.get('_headers'))).toContain('/_kz/site/*\n  Cache-Control: public, max-age=31536000, immutable');
  });
});
