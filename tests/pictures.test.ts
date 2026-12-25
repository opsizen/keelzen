// Which file of a picture a browser loads: one that is sharp at the width it is drawn at, and no bigger one than that needs.
import type { Browser, Page } from 'playwright-core';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { makeEnv, whenMade, type Env } from './helpers.js';

const { findChrome } = await import(new URL('../scripts/smoke.mjs', import.meta.url).href) as { findChrome: () => string | undefined };
const chrome = findChrome();

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const upload = async (name: string, width: number, height: number) => env!.ok('media.upload', {
  path: `${name}.png`, alt: name, data: (await sharp({ create: { width, height, channels: 3, background: '#57a' } }).png().toBuffer()).toString('base64'),
});
/** A published home page of these sections, and the pictures `wide` of 2000 × 1000, `other` of 1800 × 900, `small` of 300 × 200, `tall` of 900 × 1200 and `high` of 800 × 1600 pixels. */
async function home(sections: string[], css = ''): Promise<string> {
  env = await makeEnv({ images: 'sharp' });
  await upload('wide', 2000, 1000);
  await upload('other', 1800, 900);
  await upload('small', 300, 200);
  await upload('tall', 900, 1200);
  await upload('high', 800, 1600);
  if (css) await env.ok('theme.setCss', { css });
  await env.ok('sections.delete', { id: 'home-hero' });
  for (const [i, html] of sections.entries()) await env.ok('sections.create', { id: `s-${i}`, page: 'home', html });
  await env.ok('publish', {});
  return (await env.get('/')).text();
}
const section = (html: string, cls = '') => `<section class="kz-section ${cls}">${html}</section>`;
const img = (attrs = '', name = 'wide') => `<img src="/media/${name}.png" alt="${name}"${attrs && ' ' + attrs}>`;
const FIRST = section(`<div class="kz-container"><h1>Pictures</h1>${img('', 'small')}</div>`);
/** The <picture> elements of a page, in their order. */
const pictures = (html: string) => [...html.matchAll(/<picture>.*?<\/picture>/gs)].map(([p]) => ({
  sizes: /<source type="image\/avif"[^>]* sizes="([^"]*)"/.exec(p)![1]!,
  widths: [...p.matchAll(/\/(\d+)\.avif (\d+)w/g)].map((m) => [Number(m[1]), Number(m[2])]),
  img: /<img[^>]*>/.exec(p)![0],
}));
const GUESS = '(max-width: 640px) 100vw, (max-width: 1200px) 50vw, 600px';

describe('sizes', () => {
  it('a lazy picture says auto first, on the <img> too, and the rest for browsers that do not know it', async () => {
    const [first, lazy] = pictures(await home([FIRST, section(img())])) as any[];
    expect(first.img).toContain('fetchpriority="high"');
    expect(first.img).not.toMatch(/sizes=|style=/);
    expect(first.sizes).not.toContain('auto');
    expect(lazy.sizes).toBe(`auto, ${GUESS}`);
    expect(lazy.img).toContain(`loading="lazy" decoding="async" sizes="auto, ${GUESS}" style="--kz-r:0.5"`);
    expect(lazy.widths).toEqual([[480, 480], [800, 800], [1200, 1200], [1600, 1600], [2000, 2000]]);
  });

  it('those of the author win, first or lazy, also an auto of theirs', async () => {
    const own = pictures(await home([section(`<div class="kz-container"><h1>Pictures</h1>${img('sizes="96px"')}</div>`), section(img('sizes="50vw"') + img('sizes="auto, 50vw"') + `<div class="kz-gallery"><div>${img('sizes="200px"')}</div></div>`)]));
    expect(own.map((p) => p.sizes)).toEqual(['96px', '50vw', 'auto, 50vw', '200px']);
    expect(own.map((p) => / sizes="([^"]*)"/.exec(p.img)?.[1])).toEqual([undefined, undefined, 'auto, 50vw', undefined]);
    for (const p of own) expect(p.widths[0]).toEqual([480, 480]);
  });

  it('the first picture is as wide as the classes of the platform around it say, else a guess', async () => {
    const box = (cls: string, inner = img()) => `<div class="${cls}">${inner}</div>`;
    const cases: [string, string, string?][] = [
      [section(box('kz-container')), '(max-width: 1200px) 100vw, 1200px'],
      [section(box('kz-container narrow kz-stack', box('kz-media ratio-16x9 mt-m'))), '(max-width: 832px) 100vw, 832px'],
      [section(box('kz-container', box('kz-prose', `<figure>${img()}</figure>`))), '(max-width: 736px) 100vw, 736px'],
      [section(box('kz-cover-bg') + box('kz-container', '<h1>Cover</h1>'), 'kz-hero cover'), '100vw'],
      [section(box('kz-media flat')), '100vw'],
      [section(box('kz-container', img('', 'small'))), '(max-width: 300px) 100vw, 300px'],
      [section(box('kz-container', img('width="640" height="320"'))), '(max-width: 640px) 100vw, 640px'],
      [section(box('kz-container kz-split', box('kz-media'))), GUESS],
      [section(box('kz-container', box('kz-grid cols-3', box('kz-card')))), GUESS],
      [section(box('kz-container', box('my-own'))), GUESS, '.my-own{width:200px}'],
    ];
    for (const [html, sizes, css] of cases) {
      expect(pictures(await home([html], css))[0]!.sizes, html).toBe(sizes);
      env!.close();
    }
  });

  it('what is around a picture counts across components, links and cards of a list', async () => {
    const e = env = await makeEnv({ images: 'sharp' });
    await upload('wide', 2000, 1000);
    await e.ok('components.set', { name: 'photo', html: `<kz-link class="kz-media ratio-1x1 block"><kz-field name="photo"></kz-field></kz-link>` });
    await e.ok('components.set', { name: 'plain', html: img() });
    await e.ok('types.set', { id: 'work', def: { name: 'Work', card: 'photo', fields: [{ name: 'photo', label: 'Photo', type: 'image' }] } });
    for (const title of ['One', 'Two']) await e.ok('entries.create', { type: 'work', title, fields: { photo: '/media/wide.png' } });
    const show = async (html: string) => {
      await e.ok('sections.update', { id: 'home-hero', html: section(`<div class="kz-container"><h1>Work</h1>${html}</div>`) });
      await e.ok('publish', {});
      return pictures(await (await e.get('/')).text());
    };
    expect((await show('<kz-component name="plain"></kz-component>'))[0]!.sizes).toBe('(max-width: 1200px) 100vw, 1200px');
    expect((await show('<div class="kz-split"><kz-component name="plain"></kz-component></div>'))[0]!.sizes).toBe(GUESS);
    const [one, two] = await show('<kz-slot name="list" of="work"></kz-slot>') as any[];
    expect(one.sizes).toBe(GUESS);
    // Twice as wide as its square: half of each file is cut off.
    expect(two.sizes).toBe('auto, (max-width: 640px) calc(100vw / 2), (max-width: 1200px) calc(50vw / 2), calc(600px / 2)');
    expect(two.widths).toEqual([[480, 240], [800, 400], [1200, 600], [1600, 800], [2000, 1000]]);
  });

  it('nothing is said where there is one file only', async () => {
    env = await makeEnv();
    await upload('wide', 2000, 1000);
    await env.ok('sections.update', { id: 'home-hero', html: section(`<h1>One file</h1>${img('sizes="96px"')}${img()}`) });
    await env.ok('publish', {});
    expect(await (await env.get('/')).text()).not.toMatch(/ sizes=| style=/);
  });
});

describe('mobile-src: another picture for phones', () => {
  /** The <source>s of the first <picture> as [media, type, sizes, width × height, files]. */
  const sources = (html: string) => [.../<picture>.*?<\/picture>/s.exec(html)![0].matchAll(/<source[^>]*>/g)].map(([s]) => {
    const get = (name: string) => new RegExp(` ${name}="([^"]*)"`).exec(s)?.[1];
    return [get('media'), get('type'), get('sizes'), get('width') && `${get('width')}×${get('height')}`, [...get('srcset')!.matchAll(/([^/]+\.\w+)(?: (\d+)w)?(?:,|$)/g)].map((m) => m[1] + (m[2] ? ' ' + m[2] : '')).join(' ')];
  });
  const PHONE = '(max-width:767px)';
  /** A draft with the pictures `wide` (2000 × 1000) and `tall` (900 × 1200), and this section as its only one. */
  async function draft(html: string, oneFile = false) {
    env = await makeEnv(oneFile ? {} : { images: 'sharp' });
    await upload('wide', 2000, 1000);
    await upload('tall', 900, 1200);
    await env.ok('sections.update', { id: 'home-hero', html: section(html) });
  }
  const live = async () => { await env!.ok('publish', {}); return (await env!.get('/')).text(); };

  it('stands in front of the other one, each with sizes, width and height of its own', async () => {
    await draft(`<div class="kz-container"><h1>Hi</h1>${img('mobile-src="/media/tall.png"')}</div>`);
    const html = await live();
    expect(sources(html)).toEqual([
      [PHONE, 'image/avif', '(max-width: 900px) 100vw, 900px', '900×1200', '480.avif 480 800.avif 800 900.avif 900'],
      [PHONE, 'image/webp', '(max-width: 900px) 100vw, 900px', '900×1200', '480.webp 480 800.webp 800 900.webp 900'],
      [PHONE, undefined, undefined, '900×1200', 'tall.png'],
      [undefined, 'image/avif', '(max-width: 1200px) 100vw, 1200px', undefined, '480.avif 480 800.avif 800 1200.avif 1200 1600.avif 1600 2000.avif 2000'],
      [undefined, 'image/webp', '(max-width: 1200px) 100vw, 1200px', undefined, '480.webp 480 800.webp 800 1200.webp 1200 1600.webp 1600 2000.webp 2000'],
    ]);
    expect(html).toContain('<img src="/media/wide.png" alt="wide" width="2000" height="1000" fetchpriority="high" decoding="async">');
    expect(html).not.toContain('mobile-');
  });

  it('mobile-sizes, else sizes, else the place says how wide it is; a width of the author counts for both', async () => {
    const seen = async (attrs: string, before = '') => {
      await draft(`<h1>Hi</h1>${before}${img('mobile-src="/media/tall.png" ' + attrs)}`);
      const html = await live();
      env!.close();
      return { all: sources(before ? html.slice(html.indexOf('</picture>') + 10) : html).filter((s) => s[1] !== 'image/webp').map((s) => [s[2], s[3]]), html };
    };
    expect((await seen('sizes="50vw" mobile-sizes="80vw"')).all).toEqual([['80vw', '900×1200'], [undefined, '900×1200'], ['50vw', undefined]]);
    expect((await seen('sizes="50vw"')).all[0]).toEqual(['50vw', '900×1200']);
    expect((await seen('width="300" height="150"')).all.slice(0, 2)).toEqual([['(max-width: 300px) 100vw, 300px', '300×400'], [undefined, '300×400']]);
    // Further down both are measured by the browser, and each keeps the room for its own shape until then.
    const lazy = await seen('', img('', 'wide'));
    expect(lazy.all.map((s) => s[0])).toEqual([`auto, ${GUESS}`, undefined, `auto, ${GUESS}`]);
    expect(lazy.html).toContain('style="--kz-r:0.5;--kz-rm:1.3333"');
    expect(lazy.html).toContain('@media (max-width:767px){img[sizes^=auto i][style*="--kz-rm"]{contain-intrinsic-size:');
    // "auto" on a <source> is only allowed when the <img> says it too.
    expect((await seen('sizes="50vw" mobile-sizes="auto, 90vw"', img('', 'wide'))).all[0]![0]).toBe('90vw');
  });

  it('works where there is one file only, and says its version in a draft', async () => {
    await draft(`<h1>Hi</h1>${img('mobile-src="/media/tall.png"')}`, true);
    expect(await live()).toContain(`<picture><source media="${PHONE}" srcset="/media/tall.png" width="900" height="1200"><img src="/media/wide.png"`);
    expect((await env!.ok('preview.render', { path: '/' })).html).toMatch(/<source media="\(max-width:767px\)" srcset="\/media\/tall\.png\?v=[0-9a-f]{16}" width/);
  });

  it('validate names a file that is not there, and code in the address is refused', async () => {
    await draft(`<h1>Hi</h1>${img('mobile-src="/media/no.png"')}`);
    const errors = (await env!.ok('validate', {})).errors;
    expect(errors.map((e: any) => [e.code, e.message])).toEqual([['image_missing', 'No media file /media/no.png']]);
    expect((await env!.run('publish', {})).ok).toBe(false);
    const bad = await env!.run('sections.update', { id: 'home-hero', html: section(`<h1>Hi</h1>${img('mobile-src="javascript:alert(1)"')}`) });
    expect([bad.ok, JSON.stringify(bad).includes('unsafe')]).toEqual([false, true]);
  });
});

describe.skipIf(!chrome)('in a browser', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await (await import('playwright-core')).chromium.launch({ executablePath: chrome }); });
  afterAll(() => browser?.close());

  /** Opens the home page in a window of this width; `asked`: the addresses of the pictures that the browser asks for. */
  async function open(width: number, fn: (page: Page, asked: string[]) => Promise<void>) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, baseURL: 'http://demo.test' });
    page.setDefaultTimeout(60_000);
    const asked: string[] = [];
    page.on('request', (r) => { if (r.url().includes('/media/')) asked.push(new URL(r.url()).pathname); });
    await page.addInitScript(() => { (window as any).moved = 0; new PerformanceObserver((l) => { for (const e of l.getEntries() as any[]) (window as any).moved += e.value; }).observe({ type: 'layout-shift', buffered: true }); });
    try {
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        const res = await whenMade(() => env!.get(url.pathname + url.search));
        await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
      });
      await page.goto('/');
      await fn(page, asked);
    } finally {
      await page.close();
    }
  }
  /** The drawn size and the width of the loaded file of each picture. */
  async function seen(page: Page) {
    const out: { width: number; height: number; file: number }[] = [];
    for (const one of await page.locator('main img').all()) {
      await one.scrollIntoViewIfNeeded();
      await one.evaluate((el: HTMLImageElement) => el.decode());
      out.push(await one.evaluate((el: HTMLImageElement) => ({ width: Math.round(el.getBoundingClientRect().width), height: Math.round(el.getBoundingClientRect().height), file: Number(/(\d+)\.\w+$/.exec(el.currentSrc)![1]) })));
    }
    return out;
  }

  it('a picture drawn 1200 px wide gets a file of 1200 px, first or later; a small one stays small', async () => {
    await home([
      section(`<div class="kz-container"><h1>Pictures</h1>${img()}</div>`),
      section(`<div class="kz-container">${img()}<div class="kz-media ratio-16x9">${img()}</div>${img('', 'small')}</div>`),
      // Another picture: when Chromium has a bigger file of the same one already, it can show that again.
      section(`<div class="kz-container"><div class="little">${img('', 'other')}</div></div>`),
    ], '.little{width:200px}');
    await open(1440, async (page) => {
      const [first, later, media, small, little] = await seen(page) as any[];
      expect([first.width, later.width, media.width]).toEqual([1200, 1200, 1200]);
      for (const p of [first, later, media]) expect(p.file).toBeGreaterThanOrEqual(1200);
      expect(first.file).toBe(1200);
      expect(small).toEqual({ width: 300, height: 200, file: 300 });
      expect(little).toEqual({ width: 200, height: 100, file: 480 });
    });
    await open(390, async (page) => {
      for (const p of await seen(page)) expect(p.file).toBeLessThanOrEqual(480);
    });
  });

  it('a picture in a box that cuts it is sharp too', async () => {
    await home([FIRST, section(`<div class="kz-container"><div class="kz-grid cols-3"><div class="kz-media ratio-3x4">${img()}</div></div></div>`)]);
    await open(1440, async (page) => {
      const [, tall] = await seen(page) as any[];
      expect(tall.width).toBe(384);
      // 512 px tall, and twice as wide as tall.
      expect(tall.file).toBe(1200);
    });
  });

  it('a picture with width:auto in the CSS of the site keeps its size', async () => {
    const css = '.free img{width:auto}.row img{width:auto;height:44px}.low img{width:auto;max-height:60px}';
    const both = `<div class="free">${img()}</div><div class="free">${img('', 'small')}</div><div class="row">${img()}</div><div class="low">${img()}</div>`;
    await home([FIRST, section(`<div class="kz-container">${both}</div>`), section(`<div class="kz-container">${both.replaceAll('<img', `<img sizes="${GUESS}"`)}</div>`)], css);
    for (const width of [1440, 900, 390]) await open(width, async (page) => {
      const all = (await seen(page)).slice(1).map((p) => [p.width, p.height]);
      expect(all.slice(0, 4), `${width} px`).toEqual(all.slice(4));
      expect(all.slice(2, 4)).toEqual([[88, 44], [120, 60]]);
    });
  });

  it('a phone loads its own picture and no other, first or later, and the page keeps the room for it', async () => {
    const both = img('mobile-src="/media/tall.png"');
    await home([section(`<div class="kz-container"><h1>Pictures</h1>${both}<p>Below</p></div>`), section(`<div class="kz-container">${img('mobile-src="/media/high.png"', 'other')}<p>Below</p></div>`)]);
    const media = new Map((await env!.ok('media.list', {})).media.map((m: any) => [m.path, `/media/_v/${m.sha.slice(0, 16)}/`]));
    const of = (asked: string[], name: string) => asked.filter((x) => x.startsWith(media.get(`${name}.png`) as string)).map((x) => x.split('/').pop());
    await open(390, async (page, asked) => {
      const [first, later] = await seen(page) as any[];
      expect([first.height / first.width, later.height / later.width].map((x) => Math.round(x * 10) / 10)).toEqual([1.3, 2]);
      expect([of(asked, 'tall'), of(asked, 'high'), of(asked, 'wide'), of(asked, 'other')]).toEqual([['480.avif'], ['480.avif'], [], []]);
      expect(await page.evaluate(() => (window as any).moved)).toBe(0);
    });
    await open(1440, async (page, asked) => {
      const [first, later] = await seen(page) as any[];
      expect([first, later].map((p) => [p.width, p.height])).toEqual([[1200, 600], [1200, 600]]);
      expect([of(asked, 'tall'), of(asked, 'high'), of(asked, 'wide'), of(asked, 'other')]).toEqual([[], [], ['1200.avif'], ['1200.avif']]);
      expect(await page.evaluate(() => (window as any).moved)).toBe(0);
    });
  });

  it('the picture of phones with width:auto in the CSS of the site keeps its shape', async () => {
    await home([FIRST, section(`<div class="kz-container"><div class="free">${img('mobile-src="/media/tall.png"')}</div><div class="free">${img(`mobile-src="/media/tall.png" sizes="${GUESS}"`)}</div></div>`)], '.free img{width:auto}');
    for (const width of [700, 390]) await open(width, async (page) => {
      const [, one, two] = await seen(page) as any[];
      expect([one.width, one.height], `${width} px`).toEqual([two.width, two.height]);
      expect(Math.round((one.height / one.width) * 100)).toBe(133);
    });
  });
});
