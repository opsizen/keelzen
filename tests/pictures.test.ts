// Which file of a picture a browser loads: one that is sharp at the width it is drawn at, and no bigger one than that needs.
import type { Browser, Page } from 'playwright-core';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { makeEnv, type Env } from './helpers.js';

const { findChrome } = await import(new URL('../scripts/smoke.mjs', import.meta.url).href) as { findChrome: () => string | undefined };
const chrome = findChrome();

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const upload = async (name: string, width: number, height: number) => env!.ok('media.upload', {
  path: `${name}.png`, alt: name, data: (await sharp({ create: { width, height, channels: 3, background: '#57a' } }).png().toBuffer()).toString('base64'),
});
/** A published home page of these sections, and the pictures `wide` of 2000 × 1000, `other` of 1800 × 900 and `small` of 300 × 200 pixels. */
async function home(sections: string[], css = ''): Promise<string> {
  env = await makeEnv({ images: 'sharp' });
  await upload('wide', 2000, 1000);
  await upload('other', 1800, 900);
  await upload('small', 300, 200);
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

describe.skipIf(!chrome)('in a browser', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await (await import('playwright-core')).chromium.launch({ executablePath: chrome }); });
  afterAll(() => browser?.close());

  /** Opens the home page in a window of this width. */
  async function open(width: number, fn: (page: Page) => Promise<void>) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, baseURL: 'http://demo.test' });
    page.setDefaultTimeout(60_000);
    try {
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        const res = await env!.get(url.pathname + url.search);
        await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
      });
      await page.goto('/');
      await fn(page);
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
});
