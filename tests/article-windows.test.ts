// What opens over an article: a picture of its text, large, and its contents as a sheet on a narrow screen. Without the script the one is a picture and
// the other a link. And how the contents beside the text go along with the reader.
import type { Browser, Page } from 'playwright-core';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ZOOM_JS_PATH } from '../src/render/assets.js';
import { chrome, engines, inPage, launch, listen } from './browser.js';
import { makeEnv, type Env } from './helpers.js';

let env: Env;
afterEach(() => env?.close());

/** A blog with one article, whose component is its contents and its text, and the pictures `wide` (2000 × 1000), `tall` (1200 × 3600), `small` (700 × 500), `little` (400 × 300) and `plan`, a drawing of 1600 × 900. */
async function blog(body: string, component = '<kz-slot name="toc" float></kz-slot><div class="kz-prose"><kz-field name="body"></kz-field></div>', images: 'sharp' | 'none' = 'none') {
  env = await makeEnv({ images });
  for (const [name, width, height] of [['wide', 2000, 1000], ['tall', 1200, 3600], ['small', 700, 500], ['little', 400, 300]] as const) await env.ok('media.upload', { path: `${name}.png`, alt: `The ${name} one`, data: (await sharp({ create: { width, height, channels: 3, background: '#57a' } }).png().toBuffer()).toString('base64') });
  await env.ok('media.upload', { path: 'plan.svg', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"><path d="M0 0h1600v900z"/></svg>').toString('base64') });
  await env.ok('blog.setup');
  await env.ok('components.set', { name: 'blog-article', html: `<div class="kz-container">${component}</div>` });
  await env.ok('entries.create', { type: 'article', title: 'One', date: '2026-05-04', fields: { body } });
}
const shown = async (path = '/blog/one') => (await env.ok('preview.render', { path, full: true, uncut: true })).html as string;
/** What the script opens large: a tag, its address, and the size of that file. */
const large = (html: string) => [...html.matchAll(/<(a|img|source) [^>]*data-large="([^"]+)"[^>]*>/g)].map(([tag, name, size]) => `${name} ${/ (?:href|src|srcset)="([^"?]+)/.exec(tag!)![1]} ${size}`);
const img = (name: string, more = '') => `<img src="/media/${name}"${more}>`;
const THEIR = '<div class="kz-prose"><kz-field name="body"></kz-field></div>', OFF = THEIR.replace('></kz-field>', ' zoom="off"></kz-field>');

describe('a picture in the text of an article', () => {
  it('says how large its file is when that is clearly larger than a phone shows it, or a link of the text around it does; nothing else is new', async () => {
    await blog([
      img('wide.png'), img('small.png'), img('little.png'), img('small.png', ' width="350" height="250"'), img('plan.svg', ' alt=""'), `<div class="kz-gallery">${img('small.png')}</div>`,
      img('wide.png', ' mobile-src="/media/tall.png"'), img('wide.png', ' mobile-src="/media/little.png"'),
      `<a href="/media/wide.png" class="own" target="_blank">${img('small.png')}</a>`, `<a href="/blog">${img('wide.png')}</a>`, `<a href="/media/wide.png">${img('small.png')} and words</a>`, '<a href="/media/wide.png">Words</a>', `<details><summary>${img('wide.png')}</summary></details>`,
      `<a href="/media/plan.svg">${img('plan.svg')}</a>`,
    ].map((x) => `<div>${x}</div>`).join(''), THEIR);
    const html = await shown();
    expect(large(html)).toEqual([
      'img /media/wide.png 2000 1000', 'img /media/small.png 700 500', 'img /media/small.png 700 500', 'img /media/plan.svg 1600 900', 'img /media/small.png 700 500',
      'source /media/tall.png 1200 3600', 'img /media/wide.png 2000 1000', 'img /media/wide.png 2000 1000', 'a /media/wide.png 2000 1000',
    ]);
    expect(html.match(/<dialog class="kz-large"/g)).toHaveLength(1);
    expect(html).toContain(ZOOM_JS_PATH);
    expect((await env.ok('entries.get', { id: 'article-one' })).fields.body).not.toContain('data-large');
    expect((await env.ok('validate')).errors).toEqual([]);
    const text = (page: string) => /<main[\s\S]*<\/main>/.exec(page)![0].replace(/ data-large="[^"]*"|\?v=[0-9a-f]+/g, '');
    await env.ok('components.set', { name: 'blog-article', html: `<div class="kz-container">${OFF}</div>` });
    expect(text(html)).toBe(text(await shown()));
  });
  it('stays a picture with zoom="off", in a list, and in the text of anything but an article unless it says zoom', async () => {
    await blog('<p><img src="/media/wide.png"></p>');
    const none = async (path?: string) => { const html = await shown(path); return [large(html).length, html.includes('kz-large'), html.includes(ZOOM_JS_PATH)]; };
    expect(await none()).toEqual([1, true, true]);
    await env.ok('components.set', { name: 'blog-article-card', html: '<kz-field name="body"></kz-field>' });
    expect(await none('/blog')).toEqual([0, false, false]);
    await env.ok('components.set', { name: 'blog-article', html: '<kz-field name="body" zoom="off"></kz-field>' });
    expect(await none()).toEqual([0, false, false]);
    await env.ok('types.set', { id: 'room', def: { name: 'Room', url: '/rooms/{slug}', template: 'room', fields: [{ name: 'text', label: 'Text', type: 'richtext' }] } });
    const room = async (more: string) => { await env.ok('components.set', { name: 'room', html: `<div class="kz-prose"><kz-field name="text"${more}></kz-field></div>` }); return (await none('/rooms/blue'))[0]; };
    await env.ok('entries.create', { type: 'room', title: 'Blue', fields: { text: '<p><img src="/media/wide.png"></p>' } });
    expect([await room(''), await room(' zoom')]).toEqual([0, 1]);
  });
});

describe.skipIf(!chrome)('in a browser', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await launch(); });
  afterAll(() => browser?.close());
  const visit = async (options: Parameters<typeof inPage>[1], fn: (page: Page) => Promise<void>, path = '/blog/one') => {
    await env.ok('publish');
    const { url, stop } = await listen(env);
    try { await inPage(browser, options, async (page) => { await page.goto(url + path); await fn(page); }); } finally { await stop(); }
  };
  const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  const focused = (page: Page) => page.evaluate(() => { const x = document.activeElement!; return x.id || x.className || (x as HTMLImageElement).alt; });

  it('a picture opens whole, never smaller than in the text, then with every pixel; Escape brings the reader back to it', async () => {
    await blog('<p>Before</p><p><img src="/media/wide.png"></p><p><img src="/media/tall.png"></p><p><img src="/media/plan.svg" alt="The plan"></p>', undefined, 'sharp');
    await visit({}, async (page) => {
      const box = page.locator('.kz-large'), large = box.locator('img');
      const size = async () => { const r = (await large.boundingBox())!; return [Math.round(r.width), Math.round(r.height)]; };
      const open = async (alt: string) => { await page.locator(`.kz-prose img[alt="${alt}"]`).click(); await large.evaluate((x: HTMLImageElement) => x.decode()); };
      await open('The wide one');
      expect([await size(), await box.getAttribute('aria-label')]).toEqual([[1232, 616], 'The wide one']);
      expect(await large.evaluate((x: HTMLImageElement) => x.currentSrc)).toMatch(/\/media\/_v\/\w+\/1600\.webp$/);
      await large.click();
      expect(await size()).toEqual([2000, 1000]);
      await large.click();
      expect(await size()).toEqual([1232, 616]);
      await page.keyboard.press('Escape');
      expect([await box.isVisible(), await focused(page)]).toEqual([false, 'The wide one']);
      // By keyboard, and closed with a click beside it.
      await page.keyboard.press(' ');
      expect(await box.isVisible()).toBe(true);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Enter');
      expect(await box.isVisible()).toBe(true);
      await page.mouse.click(5, 5);
      expect(await box.isVisible()).toBe(false);
      await open('The tall one');
      expect(await size()).toEqual([1200, 3600]);
      await box.getByRole('button', { name: 'Close' }).click();
      expect(await box.isVisible()).toBe(false);
      await open('The plan'); // as high as it can stand without a corner under the button
      expect(await size()).toEqual([1195, 672]);
    });
  });

  it('a screenshot that only a computer shows whole opens with a tap on a phone, and with one more in full size', async () => {
    await blog('<p>Before</p><p><img src="/media/small.png"></p>', undefined, 'sharp');
    await visit(phone, async (page) => {
      const large = page.locator('.kz-large img'), width = async () => Math.round((await large.boundingBox())!.width);
      await page.locator('.kz-prose img').tap();
      expect(await width()).toBeLessThanOrEqual(390);
      await large.tap();
      expect(await width()).toBe(700);
    });
  });

  it('small pictures stand two in a row on a phone, a tall one shows its beginning and a wide one all, and a caption keeps its place', async () => {
    const pic = (name: string) => `<img src="/media/${name}.png" alt="">`;
    await blog(`<p>Before</p><div class="kz-gallery tight">${pic('tall')}${pic('wide')}<figure>${pic('small')}<figcaption>${'A long caption. '.repeat(6)}</figcaption></figure>${pic('little')}</div><p>Behind</p>`, undefined, 'sharp');
    const boxes = (page: Page) => page.evaluate(() => {
      const round = (el: Element) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), bottom: Math.round(r.bottom) }; };
      return { pics: [...document.querySelectorAll('.kz-gallery img')].map(round), caption: round(document.querySelector('figcaption')!), behind: round(document.querySelector('.kz-gallery+p')!), place: getComputedStyle(document.querySelector('.kz-gallery img')!).objectPosition, wide: document.documentElement.scrollWidth };
    });
    await visit(phone, async (page) => {
      const { pics: [tall, wide, small, little], caption, behind, place, wide: all } = await boxes(page);
      expect([all, place]).toEqual([390, '50% 0%']);
      expect([wide!.top, little!.top, small!.left, little!.left]).toEqual([tall!.top, small!.top, tall!.left, wide!.left]);
      expect(wide!.left).toBeGreaterThan(tall!.left + 100);
      expect(tall!.height).toBe(tall!.width);
      expect(Math.abs(wide!.height - wide!.width / 2)).toBeLessThanOrEqual(1);
      expect([caption.top >= small!.bottom, behind.top >= caption.bottom, caption.width]).toEqual([true, true, small!.width]);
    });
    await visit({ viewport: { width: 1440, height: 900 } }, async (page) => { const { pics } = await boxes(page); expect(new Set(pics.map((x) => x.top)).size).toBe(2); expect(pics[2]!.top).toBe(pics[0]!.top); });
  });
  it('a heading of the lowest levels is a heading, never smaller than the text around it', async () => {
    await blog('<h2>Two</h2><p>Text</p><h4>Four</h4><h5>Five</h5><p>Text</p><h6>Six</h6><p>Text</p>');
    await visit(phone, async (page) => {
      const look = (tag: string) => page.locator(`.kz-prose ${tag}`).first().evaluate((el) => { const s = getComputedStyle(el); return { size: parseFloat(s.fontSize), weight: s.fontWeight, below: s.marginBottom }; });
      const [text, h4, h5, h6] = [await look('p'), await look('h4'), await look('h5'), await look('h6')];
      expect([h5, h6]).toEqual([h4, h4]);
      expect(h5.size).toBeGreaterThanOrEqual(text.size);
      expect(Number(h5.weight)).toBeGreaterThan(Number(text.weight));
    });
  });

  it('it is called what its alt text says, else its caption, else its number and the heading above it, and a website that opens it in its own way goes first', async () => {
    const none = img('wide.png', ' alt=""');
    await blog(`<p>${none}</p><h2>Step 1</h2><p>${img('wide.png')}</p><figure>${none}<figcaption>In  May</figcaption></figure><h2>Step $&amp; 3</h2><p>${none}</p><a href="/media/tall.png">${none}</a><a href="/media/tall.png" title="The plan">${none}</a><figure>${none}${none}<figcaption>Before and after</figcaption></figure>`, `<h1>One</h1>${THEIR}`);
    await visit({}, async (page) => {
      await expect.poll(async () => [...(await page.locator('.kz-prose').ariaSnapshot()).matchAll(/(button|link) "(.*)"/g)].map((x) => `${x[1]} ${x[2]}`)).toEqual([
        'button Enlarge picture 1: One', 'button The wide one', 'button In May', 'button Enlarge picture 4: Step $& 3', 'link Enlarge picture 5: Step $& 3', 'link The plan', 'button Enlarge picture 7: Before and after', 'button Enlarge picture 8: Before and after',
      ]);
      const first = page.locator('.kz-prose img').first(), box = page.locator('.kz-large');
      await first.click();
      expect(await box.getAttribute('aria-label')).toBe('One');
      await page.keyboard.press('Escape');
      await first.evaluate((x) => x.addEventListener('click', (e) => e.preventDefault()));
      await first.click();
      expect(await box.isVisible()).toBe(false);
    });
  });

  it('the contents beside the text go down and up again with the reader, and stand at their beginning before the first part', async () => {
    const parts = Array.from({ length: 40 }, (_, i) => `<h2>Part ${i + 1}</h2>${'<p>Some words to read.</p>'.repeat(12)}`).join('');
    await blog(parts, `<div class="kz-read"><header>${'<p>Head</p>'.repeat(8)}</header><kz-slot name="toc"></kz-slot><div class="kz-prose"><kz-field name="body"></kz-field></div></div>`);
    await visit({}, async (page) => {
      /** The part that is marked, whether it is in sight, and whether the list stands at its beginning. */
      const at = async (part?: number) => {
        await page.evaluate((id) => (id ? document.getElementById(id)!.scrollIntoView({ behavior: 'instant' }) : scrollTo({ top: 0, behavior: 'instant' })), part && `part-${part}`);
        await expect.poll(() => page.locator('.kz-toc [aria-current]').allTextContents()).toEqual(part ? [`Part ${part}`] : []);
        return page.evaluate(() => {
          const list = document.querySelector('.kz-toc details>ol')!, [a, b] = [document.querySelector('.kz-toc [aria-current]'), list].map((x) => x?.getBoundingClientRect());
          return [!a || (a.top >= b!.top && a.bottom <= b!.bottom), list.scrollTop === 0];
        });
      };
      expect([await at(), await at(1), await at(20), await at(37)]).toEqual([[true, true], [true, true], [true, false], [true, false]]);
      expect([await at(20), await at(1)]).toEqual([[true, false], [true, true]]);
      await at(37);
      expect(await at()).toEqual([true, true]);
    });
  });

  it('the contents open from the middle of the text on a phone, and lead to the part that is chosen', async () => {
    const parts = Array.from({ length: 12 }, (_, i) => `<h2>Part ${i + 1}</h2>${'<p>Some words to read. </p>'.repeat(20)}`).join('');
    await blog(parts, `${'<p>Head</p>'.repeat(8)}<kz-slot name="toc" float></kz-slot><div class="kz-prose"><kz-field name="body"></kz-field></div>${'<p>End</p>'.repeat(60)}`);
    await visit(phone, async (page) => {
      const go = page.locator('.kz-toc-go'), sheet = page.locator('.kz-toc-sheet');
      const top = (id: string) => page.evaluate((id) => document.getElementById(id)!.getBoundingClientRect().top, id);
      expect(await go.isVisible()).toBe(false);
      await page.evaluate(() => document.getElementById('part-6')!.scrollIntoView());
      await expect.poll(() => go.isVisible()).toBe(true);
      await go.tap();
      expect(await sheet.locator('a[aria-current]').allTextContents()).toEqual(['Part 6']);
      expect(await page.evaluate(() => document.activeElement!.textContent)).toBe('Part 6');
      await sheet.getByText('Part 11').tap();
      await page.waitForFunction(() => document.activeElement?.id === 'part-11');
      expect([await sheet.isVisible(), (await top('part-11')) > 0 && (await top('part-11')) < 200, new URL(page.url()).hash]).toEqual([false, true, '#part-11']);
      for (const close of [() => page.keyboard.press('Escape'), () => page.touchscreen.tap(100, 40), () => sheet.getByRole('button', { name: 'Close' }).tap()]) {
        await go.tap();
        expect(await sheet.isVisible()).toBe(true);
        await close();
        expect([await sheet.isVisible(), await focused(page)]).toEqual([false, 'kz-toc-go']);
      }
      // Behind the text there is nothing to look up.
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      await expect.poll(() => go.isVisible()).toBe(false);
    });
    await visit({ ...phone, javaScriptEnabled: false }, async (page) => {
      await page.locator('.kz-toc-go').tap();
      expect(new URL(page.url()).hash).toBe('#kz-toc');
    });
    await visit({}, async (page) => { await page.evaluate(() => scrollTo(0, 2000)); await page.waitForTimeout(100); expect(await page.locator('.kz-toc-go').isVisible()).toBe(false); });
  });
});

for (const [name, start] of engines) describe.skipIf(!start)(`a picture of the text, in ${name}`, () => {
  const at = async (width: number, fn: (page: Page) => Promise<void>, component?: string) => {
    if (component) await env.ok('components.set', { name: 'blog-article', html: `<div class="kz-container">${component}</div>` });
    await env.ok('publish');
    const browser = await start!(), { url, stop } = await listen(env);
    try { await inPage(browser, { viewport: { width, height: 844 } }, async (page) => { await page.goto(`${url}/blog/one`); await fn(page); }); } finally { await browser.close(); await stop(); }
  };
  /** What each picture is for somebody who touches it: a button, a link with its address, or nothing; and whether it opens large. */
  const what = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('.kz-prose img')].map((x) => { const a = x.closest('a'); return `${x.closest('.kz-zoom') ? 'opens ' : ''}${a ? a.getAttribute('href')?.split('?')[0] ?? 'no link' : x.role ?? ''}`; }));
  it('opens large where it stands clearly smaller than its file, also after the phone is turned, and is a picture alone in its full size', async () => {
    const small = img('small.png', ' alt=""');
    await blog(`<p>${small}</p>${img('wide.png')}<a href="/media/wide.png">${small}</a><a href="/media/small.webp">${small}</a><details><summary>More</summary><p>${small}</p></details>`, undefined, 'sharp');
    await env.ok('media.upload', { path: 'small.webp', data: (await sharp({ create: { width: 700, height: 500, channels: 3, background: '#57a' } }).webp().toBuffer()).toString('base64') });
    const wide = ['opens button', 'opens /media/wide.png'], webp = 'opens /media/small.webp';
    await at(390, async (page) => {
      const picture = page.locator('.kz-prose img').first(), box = page.locator('.kz-large');
      await expect.poll(() => what(page)).toEqual(['opens button', ...wide, webp, '']);
      await picture.click();
      expect(await box.isVisible()).toBe(true);
      await page.keyboard.press('Escape');
      await page.setViewportSize({ width: 844, height: 390 });
      await expect.poll(() => what(page)).toEqual(['', ...wide, 'no link', '']);
      await picture.click();
      expect(await box.isVisible()).toBe(false);
      await page.locator('summary').click();
      await page.setViewportSize({ width: 390, height: 844 });
      await expect.poll(() => what(page)).toEqual(['opens button', ...wide, webp, 'opens button']);
    });
  });
  it('opens the picture that is shown when a phone has one of its own', async () => {
    await blog(img('wide.png', ' mobile-src="/media/tall.png"') + img('wide.png', ' mobile-src="/media/little.png"'), undefined, 'sharp');
    await at(390, async (page) => {
      const opened = async () => { await page.locator('.kz-prose img').first().click(); const x = page.locator('.kz-large img'); await x.evaluate((x: HTMLImageElement) => x.decode()); const src = await x.evaluate((x: HTMLImageElement) => [x.src, x.currentSrc, x.width / x.height]); await page.keyboard.press('Escape'); return src; };
      await expect.poll(() => what(page)).toEqual(['opens button', '']);
      const phone = await opened();
      await page.setViewportSize({ width: 1280, height: 844 });
      await expect.poll(() => what(page)).toEqual(['opens button', 'opens button']);
      const wide = await opened();
      expect([phone[0], phone[2], wide[0], wide[2]]).toEqual([expect.stringContaining('/media/tall.png'), 1 / 3, expect.stringContaining('/media/wide.png'), 2]);
      expect([phone[1], wide[1]]).toEqual([expect.stringMatching(/\.webp$/), expect.stringMatching(/\.webp$/)]);
    });
  });
  it('stands where it would without: in the boxes of the platform, by the classes and the places that a design names, in a line and in a row, also when it does not arrive', async () => {
    const icon = img('plan.svg', ' class="ico" width="20" height="20"'), pair = img('wide.png') + img('small.png');
    await blog([
      `<div class="kz-media ratio-16x9">${img('wide.png')}</div><div class="kz-avatar">${img('wide.png')}</div><div class="kz-card flush"><div class="kz-media ratio-4x3">${img('tall.png')}</div></div><div class="kz-gallery"><figure>${img('wide.png')}</figure>${pair}</div>`,
      `<p><a class="thumb" href="/media/wide.png">${img('wide.png')}</a> <a class="thumb" href="/media/tall.png">${img('small.png')}</a></p><p>Press ${icon} to save.</p><ul><li>${icon} Save</li></ul><table><tbody><tr><td>${icon} Save</td></tr></tbody></table>`,
      `<div class="kz-cluster">${pair}</div><div class="row">${pair}</div><p>${img('wide.png')}</p><figure>${img('small.png')}</figure>${pair}`,
    ].join(''), undefined, 'sharp');
    await env.ok('theme.setCss', { css: '.thumb{display:inline-block;width:48%}.kz-prose img.ico{display:inline-block}.row{display:flex;gap:1rem}.row picture{flex:1}.kz-prose p>picture{width:50%}.kz-prose figure>picture{width:80%}.kz-prose>picture+picture{margin-top:3rem}' });
    const seen: Record<string, unknown[]> = {};
    for (const [zoom, component] of [['on', THEIR], ['off', OFF]] as const) await at(390, async (page) => {
      for (const width of [390, 1280]) for (const arrive of [true, false]) {
        await page.route('**/media/**', (route) => (arrive ? route.fallback() : route.abort()));
        await page.setViewportSize({ width, height: 844 });
        await page.reload();
        await page.evaluate(() => { for (const x of document.images) x.loading = 'eager'; });
        await page.waitForFunction(() => [...document.images].every((x) => x.complete));
        if (zoom === 'on') await expect.poll(async () => (await what(page)).filter((x) => x.startsWith('opens')).length).toBeGreaterThan(9);
        (seen[`${width} ${arrive}`] ??= []).push(await page.evaluate(() => [document.documentElement.scrollWidth, ...[...document.querySelectorAll('.kz-prose img')].map((x) => { const r = x.getBoundingClientRect(); return `${x.closest('.kz-zoom') && x.closest('.ico') ? 'a sign opens ' : ''}${[r.left, r.top + scrollY, r.width, r.height].map(Math.round)}`; })]));
      }
    }, component);
    for (const [view, [on, off]] of Object.entries(seen)) expect(on, view).toEqual(off);
  });
  it('makes no page wider than the phone when it does not arrive, wherever it stands', async () => {
    const one = img('wide.png'), words = '<p>Some words to read beside a picture.</p>'.repeat(4);
    // In the platform's own design, with a class for what floats, and in one that gives a width to all that stands in the text.
    const places = [one, `<p>${one}</p>`, `<figure>${one}<figcaption>In May</figcaption></figure>`, `<img src="/media/wide.png" class="left">${words}`, `<a href="/blog">${one}</a>`, `<a href="/blog" class="left">${one}</a>${words}`, `<a href="/media/tall.png">${one}</a>`, `<a href="/blog">${one} and words</a>`, `<div class="kz-cluster">${one}</div>`];
    await blog(places.map((x) => `<p>Before</p>${x}`).join(''), undefined, 'sharp');
    const browser = await start!();
    try {
      for (const css of ['.left{float:left}', '.kz-prose{max-width:none}.kz-prose>*{max-width:40rem;margin-inline:auto}']) {
        await env.ok('theme.setCss', { css });
        await env.ok('publish');
        const { url, stop } = await listen(env);
        try {
          await inPage(browser, { viewport: { width: 390, height: 844 } }, async (page) => {
            await page.route('**/media/**', (route) => route.abort());
            await page.goto(`${url}/blog/one`);
            await page.evaluate(() => { for (const x of document.images) x.loading = 'eager'; });
            await page.waitForFunction(() => [...document.images].every((x) => x.complete && !x.naturalWidth));
            const wide = () => page.evaluate(() => { const at = document.querySelector('.kz-prose')!.getBoundingClientRect().right; return [document.documentElement.scrollWidth, ...[...document.querySelectorAll('.kz-prose img')].map((x) => Math.max(0, Math.round(x.getBoundingClientRect().right - at)))]; });
            expect(await wide(), css).toEqual([390, ...places.map(() => 0)]);
          });
        } finally { await stop(); }
      }
    } finally { await browser.close(); }
  });
});
