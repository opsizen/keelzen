// Motion that a page declares with data-kz-*: what the server makes of it, and what people see in a browser that has scroll
// timelines, in one that has none, with reduced motion, without JavaScript and on paper.
import fs from 'node:fs';
import zlib from 'node:zlib';
import type { Browser, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { IN_KINDS, motionCss } from '../src/core/motion.js';
import { SITE_JS } from '../src/render/assets.js';
import { chrome, inPage, launch, listen } from './browser.js';
import { makeEnv, type Env } from './helpers.js';

let env: Env;
afterEach(() => { env?.close(); });

const section = (id: string, html: string) => `<section data-kz-section="${id}" id="${id}" class="kz-section"><div class="kz-container">${html}</div></section>`;
/** A published home page with these sections. */
async function home(sections: string[], css = ''): Promise<string> {
  env = await makeEnv();
  if (css) await env.ok('theme.setCss', { css });
  await env.ok('sections.update', { id: 'home-hero', html: section('home-hero', sections[0]!) });
  for (const [i, html] of sections.slice(1).entries()) await env.ok('sections.create', { id: `s-${i + 1}`, page: 'home', html: section(`s-${i + 1}`, html) });
  await env.ok('publish', {});
  return (await env.get('/')).text();
}
const main = (html: string) => /<main[^>]*>(.*)<\/main>/s.exec(html)![1]!;
const warnings = async () => (await env.ok('validate', {})).warnings.filter((w: any) => /^motion/.test(w.code));

describe('markup', () => {
  it('a page without motion has nothing of it', async () => {
    const html = await home(['<h1>Hi</h1><p>Text about data-kz-in.</p>']);
    expect(html).not.toMatch(/kz-wait|kz-progress|view-transition|overflow-x:clip/);
    expect(motionCss(main(html), false)).toBe('');
  });

  it('a kind, a delay and a group become what the stylesheet reads; the rest of the page stays as it was', async () => {
    const html = main(await home(['<h1 data-kz-in>Hi</h1>', '<h2 data-kz-in="left" data-kz-delay="0.2s" class="big">Two</h2><ul data-kz-in-children="scale" data-kz-delay="100"><li>1</li><li data-kz-in="fade">own</li><li>2</li></ul><ol data-kz-in="up" data-kz-in-children><li>1</li></ol>']));
    expect(html).toContain('<h1 class="kz-seen" data-kz-in="up">Hi</h1>');
    expect(html).toContain('<h2 style="--kz-d:200ms" data-kz-in="left" data-kz-delay="0.2s" class="big">Two</h2>');
    expect(html).toContain('<li data-kz-in="scale" style="--kz-d:100ms;--kz-i:0">1</li><li data-kz-in="fade">own</li><li data-kz-in="scale" style="--kz-d:100ms;--kz-i:1">2</li>');
    expect(html).toMatch(/<ol\s+data-kz-in-children><li data-kz-in="up" style="--kz-i:0">1<\/li><\/ol>/);
    expect(await warnings()).toEqual([]);
  });

  it('the entries of a list come one after the other, and a video keeps the attributes of its tag', async () => {
    env = await makeEnv();
    const LIST = '<kz-slot name="list" of="service"></kz-slot>';
    await env.ok('types.set', { id: 'service', def: { name: 'Service', fields: [{ name: 'note', label: 'Note', type: 'text' }] } });
    for (const title of ['Brakes', 'Tires', 'Oil']) await env.ok('entries.create', { type: 'service', title, status: 'published' });
    await env.ok('sections.update', { id: 'home-hero', html: section('home-hero', '<h1>Hi</h1>') });
    await env.ok('sections.create', { id: 's-1', page: 'home', html: section('s-1', `<div data-kz-in-children="up">${LIST}</div>`) });
    await env.ok('sections.create', { id: 's-2', page: 'home', html: section('s-2', '<kz-video webm="/media/clip.webm" poster="/media/clip.svg" alt="" data-kz-in="fade" data-kz-delay="100"></kz-video>') });
    await env.ok('media.upload', { path: 'clip.webm', data: fs.readFileSync(new URL('./fixtures/clip.webm', import.meta.url)).toString('base64') });
    await env.ok('media.upload', { path: 'clip.svg', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"/>').toString('base64') });
    await env.ok('publish', {});
    const html = await (await env.get('/')).text();
    expect([...html.matchAll(/<\w+[^>]*data-kz-in="up"[^>]*--kz-i:(\d)/g)].map((m) => m[1])).toEqual(['0', '1', '2']);
    expect(html).toMatch(/<div (?=[^>]*data-kz-in="fade")(?=[^>]*--kz-d:100ms)[^>]*class="kz-video"/);
    expect(await warnings()).toEqual([]);
  });

  it('validate names a wrong value, two kinds on one element and a scene that cannot work', async () => {
    await home(['<h1 data-kz-in="bounce">Hi</h1>', '<p data-kz-in="up" data-kz-scroll="parallax">Both</p><p data-kz-in="up" data-kz-delay="soon">Late</p><div data-kz-pin><p data-kz-step>One</p><p>Two</p></div>']);
    const all = await warnings();
    expect(all.map((w: any) => w.code)).toEqual(['motion_unknown', 'motion_twice', 'motion_unknown', 'motion_pin', 'motion_pin']);
    expect(all[0].message).toContain('up, down, left, right, fade, scale, blur, draw');
    for (const w of all) expect(w.fix).not.toBe('See the message.');
    expect((await env.ok('validate', {})).errors).toEqual([]);
  });

  it('duration, distance, easing and stagger are tokens, and page transitions are a setting', async () => {
    let html = await home(['<h1 data-kz-in="up">Hi</h1>']);
    expect(html).toContain('--kz-motion-duration:600ms;--kz-motion-distance:1.25rem;--kz-motion-ease:cubic-bezier(.2,.65,.3,1);--kz-motion-stagger:70ms');
    expect(html).not.toContain('@view-transition');
    await env.ok('tokens.update', { patch: { motion: { duration: 300, ease: 'ease-out' } } });
    await env.ok('site.update', { patch: { pageTransitions: true } });
    await env.ok('publish', {});
    html = await (await env.get('/')).text();
    expect(html).toContain('--kz-motion-duration:300ms;--kz-motion-distance:1.25rem;--kz-motion-ease:ease-out;');
    expect(html).toContain('@media (prefers-reduced-motion:no-preference){@view-transition{navigation:auto}}');
    for (const motion of [{ ease: 'ease}body{display:none' }, { duration: 9000 }, { distance: -1 }]) expect((await env.run('tokens.update', { patch: { motion } })).ok, JSON.stringify(motion)).toBe(false);
  });

  it('the script of the platform stays under 5 KB', () => {
    expect(zlib.gzipSync(SITE_JS, { level: 9 }).length).toBeLessThan(5000);
  });
});

const SITE_CSS = `.deep{height:2500px}.box{height:300px}.free{height:200px}.steps{list-style:none;margin:0;padding:0}
.ring{stroke-dasharray:100;stroke-dashoffset:calc(100px - 100px*var(--kz-p,1))}.steps a{scale:var(--kz-step-p,1) 1}`;
const DEEP = '<div class="deep"></div>';
const SCENE = `<div data-kz-pin id="scene"><div><svg viewBox="0 0 9 9" width="90"><circle class="ring" cx="4" cy="4" r="3" pathLength="100"/></svg><ol class="steps">${['a', 'b', 'c', 'd'].map((x) => `<li data-kz-step id="step-${x}"><p>Step ${x} <a href="#step-${x}">more</a></p></li>`).join('')}</ol></div></div>`;
const KINDS = IN_KINDS.map((k) => `<div class="box" data-kz-in="${k}" id="in-${k}">${k}<svg viewBox="0 0 9 9" width="90"><path d="M0 0L9 9"/></svg></div>`).join('');
const SCROLLS = '<div class="kz-media ratio-16x9" id="frame"><div class="free" data-kz-scroll="parallax" id="held">In a frame</div></div><div class="free" data-kz-scroll="parallax" id="parallax">Free</div><div class="free" data-kz-scroll="scale" id="scale">Scale</div><div class="free" data-kz-scroll="fade-out" id="fade-out">Fade</div><div class="free" data-kz-scroll="progress" id="progress">Progress</div>';
const LAST = '<h2 data-kz-in="up">Last</h2><ul data-kz-in-children="up"><li>One</li><li>Two</li></ul>';
const ALL = ['<h1 data-kz-in="up">Hi</h1><p data-kz-in="blur">Start</p>', DEEP + KINDS, DEEP + SCROLLS, SCENE, DEEP + LAST];

describe.skipIf(!chrome)('in a browser', () => {
  let browser: Browser;
  let stop: (() => Promise<void>) | undefined;
  beforeAll(async () => { browser = await launch(); });
  afterAll(() => browser?.close());
  afterEach(async () => { await stop?.(); stop = undefined; });

  /** `timelines: false`: the same page as a browser gets it that knows no scroll timelines. */
  async function open(options: Parameters<typeof inPage>[1] & { timelines?: boolean; at?: string }, fn: (page: Page) => Promise<void>) {
    const { timelines, at = '/', ...rest } = options;
    const server = await listen(env);
    stop = server.stop;
    await inPage(browser, rest, async (page) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      if (timelines === false) {
        await page.addInitScript(() => { const real = CSS.supports.bind(CSS) as any; (CSS as any).supports = (...a: string[]) => !a.join(':').includes('animation-timeline') && real(...a); });
        await page.route((u) => u.pathname === '/', async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, body: (await res.text()).replaceAll('animation-timeline:view()', 'x-timeline:view()') }); });
      }
      if (rest.javaScriptEnabled !== false) await page.addInitScript(() => { (window as any).moved = 0; new PerformanceObserver((l) => { for (const e of l.getEntries() as any[]) (window as any).moved += e.value; }).observe({ type: 'layout-shift', buffered: true }); });
      await page.goto(server.url + at, { waitUntil: 'load' });
      await fn(page);
      expect(errors).toEqual([]);
    });
  }
  const look = (page: Page, sel: string) => page.locator(sel).evaluate((el) => { const s = getComputedStyle(el); return { opacity: Number(s.opacity), translate: s.translate, scale: s.scale, filter: s.filter }; });
  const AT_REST = { opacity: 1, translate: 'none', scale: 'none', filter: 'none' };
  /** Puts the upper edge of an element at this part of the window's height. */
  const to = (page: Page, sel: string, part: number) => page.locator(sel).evaluate(async (el, p) => {
    scrollTo({ top: el.getBoundingClientRect().top + scrollY - p * innerHeight, behavior: 'instant' });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }, part);
  /** How far each step of the scene is, as the stylesheet of the site reads it on an element inside. */
  const stepsAt = (page: Page) => page.locator('#scene [data-kz-step] a').evaluateAll((all) => all.map((el) => { const s = getComputedStyle(el); return [Number(s.getPropertyValue('--kz-step-p')), s.scale === 'none' ? 1 : Number(s.scale.split(' ')[0])]; }));
  /** Everything on the page that cannot be seen because of motion. */
  const hidden = (page: Page) => page.evaluate(() => [...document.querySelectorAll('main *')].filter((el) => { const s = getComputedStyle(el); return Number(s.opacity) < 1 || s.visibility !== 'visible' || parseFloat(s.strokeDashoffset) !== 0; }).map((el) => el.outerHTML.slice(0, 80)));

  it('every entrance waits below the screen, comes once and ends where the page has it', async () => {
    await home(ALL, SITE_CSS);
    await open({}, async (page) => {
      await page.waitForTimeout(3300); // longer than the time after which a page without its script shows everything
      for (const kind of IN_KINDS) expect((await look(page, `#in-${kind}`)).opacity, kind).toBe(0);
      for (const kind of IN_KINDS) {
        await to(page, `#in-${kind}`, 0.5);
        await expect.poll(() => look(page, `#in-${kind}`), { message: kind }).toEqual(AT_REST);
      }
      await expect.poll(() => page.locator('#in-draw path').evaluate((el) => getComputedStyle(el).strokeDashoffset)).toMatch(/^0(px)?$/);
      await page.evaluate(() => scrollTo(0, 0));
      await to(page, '#in-up', 0.5);
      expect(await look(page, '#in-up')).toEqual(AT_REST);
      expect(await page.evaluate(() => (window as any).moved)).toBe(0);
    });
  });

  it('the parts of a group take turns, and at the end of the page nothing waits', async () => {
    await home(ALL, SITE_CSS);
    await open({}, async (page) => {
      await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
      await expect.poll(() => page.locator('#s-4 li').evaluateAll((all) => all.map((el) => getComputedStyle(el).opacity))).toEqual(['1', '1']);
      expect(await page.locator('#s-4 li').evaluateAll((all) => all.map((el) => (el as HTMLElement).style.getPropertyValue('--kz-i')))).toEqual(['0', '1']);
    });
  });

  it.each([['with scroll timelines', true], ['without them', false]])('what is bound to scrolling moves %s', async (_, timelines) => {
    await home(ALL, SITE_CSS);
    await open({ timelines }, async (page) => {
      const y = async (sel: string) => { const t = (await look(page, sel)).translate; return t === 'none' ? 0 : parseFloat(t.split(' ')[1] ?? '0'); };
      await to(page, '#parallax', 0.95);
      expect(await y('#parallax')).toBeGreaterThan(20);
      await to(page, '#parallax', 0);
      expect(await y('#parallax')).toBeLessThan(0);
      await to(page, '#frame', 0.95);
      expect(await y('#held')).toBeLessThan(0);
      await to(page, '#scale', 0.98);
      expect(Number((await look(page, '#scale')).scale)).toBeLessThan(0.93);
      await to(page, '#scale', 0.2);
      expect((await look(page, '#scale')).scale).toMatch(/^(none|1)$/);
      await to(page, '#fade-out', 0.3);
      expect((await look(page, '#fade-out')).opacity).toBe(1);
      await to(page, '#fade-out', 0); // 88 of its 200 px are where the header is
      expect((await look(page, '#fade-out')).opacity).toBeGreaterThan(0.1);
      expect((await look(page, '#fade-out')).opacity).toBeLessThan(0.6);
      const p = () => page.locator('#progress').evaluate((el) => Number(getComputedStyle(el).getPropertyValue('--kz-p')));
      await to(page, '#progress', 1);
      expect(await p()).toBeLessThan(0.02);
      await to(page, '#progress', 0.43); // the middle of 200 px below the header, in a window of 800
      expect(await p()).toBeCloseTo(0.5, 1);
      expect(await page.evaluate(() => (window as any).moved)).toBe(0);
    });
  });

  it.each([['with scroll timelines', true], ['without them', false]])('a scene stays while its steps take turns %s', async (_, timelines) => {
    await home(ALL, SITE_CSS);
    await open({ timelines }, async (page) => {
      const go = (part: number) => page.locator('#scene').evaluate(async (el, p) => {
        scrollTo({ top: el.getBoundingClientRect().top + scrollY - 88 + p * ((el as HTMLElement).offsetHeight - innerHeight + 88), behavior: 'instant' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return { top: Math.round(el.firstElementChild!.getBoundingClientRect().top), steps: [...el.querySelectorAll('[data-kz-step]')].map((s) => Number(getComputedStyle(s).opacity)), active: [...el.querySelectorAll('.kz-active')].map((s) => s.id), p: Number(getComputedStyle(el).getPropertyValue('--kz-p')) };
      }, part);
      for (const [i, id] of ['a', 'b', 'c', 'd'].entries()) {
        const at = await go((i + 0.5) / 4);
        expect(at.top, 'stays below the header').toBe(72);
        expect(at.active).toEqual([`step-${id}`]);
        expect(at.steps).toEqual([0, 1, 2, 3].map((k) => (k === i ? 1 : 0)));
        expect(at.p).toBeCloseTo((i + 0.5) / 4, 2);
        for (const [k, seen] of (await stepsAt(page)).entries()) for (const p of seen) expect(p, `step ${k} during step ${i}`).toBeCloseTo(k < i ? 1 : k === i ? 0.5 : 0, 1);
      }
      await go(0.25 + 0.25 * 0.8);
      expect((await stepsAt(page))[1]![0]).toBeCloseTo(0.8, 1);
      expect((await go(0)).steps[0], 'the first one is there from the start').toBe(1);
      expect((await go(1)).steps[3], 'the last one stays').toBe(1);
      // The Tab key leads into a step that is not on the screen yet.
      await go(0.1);
      await page.locator('#step-a a').focus();
      await page.keyboard.press('Tab');
      await expect.poll(() => page.locator('#step-b').evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
      expect(await page.evaluate(() => (window as any).moved)).toBe(0);
    });
  });

  it('a scene that does not fit into the window, and one in a low window, runs like the rest of the page', async () => {
    await home(['<h1>Hi</h1>', SCENE], SITE_CSS + '.steps p{min-height:900px}');
    const open4 = (height: number) => open({ viewport: { width: 1000, height } }, async (page) => {
      expect(await page.locator('#scene>*').evaluate((el) => getComputedStyle(el).position)).not.toBe('sticky');
      expect(await page.locator('.kz-active').count()).toBe(4);
      expect(await stepsAt(page)).toEqual([[1, 1], [1, 1], [1, 1], [1, 1]]);
      expect(await hidden(page)).toEqual([]);
    });
    await open4(700);
    await stop!();
    await open4(400);
  });

  it('steps that fill the scene to its edge stay a scene, wherever the reader is when it is measured', async () => {
    await home(['<h1>Hi</h1>', DEEP, SCENE, DEEP], SITE_CSS + '.steps{position:absolute;inset:0}.steps li{position:absolute;inset:0}');
    const at = (page: Page) => page.locator('#scene').evaluate((el) => ({ flow: el.classList.contains('kz-flow'), position: getComputedStyle(el.firstElementChild!).position, left: [...el.querySelectorAll<HTMLElement>('[data-kz-step]')].map((s) => s.style.translate).join('') }));
    await open({}, async (page) => {
      for (const y of [0, 2600, 3400, 99_999]) {
        await page.evaluate(async (top) => { scrollTo({ top, behavior: 'instant' }); (document.querySelector('.deep') as HTMLElement).style.height = `${2500 + top % 7 + 1}px`; await new Promise((r) => setTimeout(r, 100)); }, y);
        expect(await at(page), String(y)).toEqual({ flow: false, position: 'sticky', left: '' });
      }
    });
  });

  it('the page does not grow under the eyes of the reader when a scene fits after all', async () => {
    await home(['<h1>Hi</h1>', DEEP, SCENE, DEEP], SITE_CSS + '.steps p{min-height:900px}');
    await open({}, async (page) => {
      const flow = () => page.locator('#scene').evaluate((el) => el.classList.contains('kz-flow'));
      expect(await flow()).toBe(true);
      await page.locator('#step-b').evaluate((el) => el.scrollIntoView({ behavior: 'instant' }));
      await page.addStyleTag({ content: '.steps p{min-height:0!important}' });
      await page.waitForTimeout(200);
      expect(await flow(), 'on the screen').toBe(true);
      expect(await hidden(page)).toEqual([]);
      await page.evaluate(() => { scrollTo({ top: 0, behavior: 'instant' }); (document.querySelector('.deep') as HTMLElement).style.height = '2509px'; });
      await expect.poll(flow, { message: 'below the screen' }).toBe(false);
    });
  });

  it('a link to a place below finds its content there', async () => {
    await home(ALL, SITE_CSS);
    await open({ at: '/#s-4' }, async (page) => {
      expect(await look(page, '#s-4 h2')).toEqual(AT_REST);
      await page.evaluate(() => { location.hash = 'in-left'; });
      await page.waitForTimeout(100);
      expect((await look(page, '#in-left')).opacity).toBe(1);
      await page.evaluate(() => { location.hash = 'step-c'; });
      await expect.poll(() => page.locator('#step-c').evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
    });
  });

  it('with reduced motion, without JavaScript and on paper everything is there at once', async () => {
    await home(ALL, SITE_CSS);
    await open({ reducedMotion: 'reduce' }, async (page) => {
      expect(await hidden(page)).toEqual([]);
      expect(await page.locator('.kz-active').count()).toBe(4);
      expect(await stepsAt(page)).toEqual([[1, 1], [1, 1], [1, 1], [1, 1]]);
      expect(await page.locator('#parallax').evaluate((el) => getComputedStyle(el).translate)).toBe('none');
    });
    await stop!();
    // Without JavaScript nothing can look into the page but the browser itself.
    await open({ javaScriptEnabled: false }, async (page) => {
      for (const sel of ['h1', ...IN_KINDS.map((k) => `#in-${k}`), '#step-d', '#s-4 h2']) {
        const s = await look(page, sel);
        expect(s, sel).toEqual(AT_REST);
      }
      expect(await page.locator('#scene>*').evaluate((el) => getComputedStyle(el).position)).not.toBe('sticky');
    });
    await stop!();
    await open({}, async (page) => {
      await page.emulateMedia({ media: 'print' });
      expect(await hidden(page)).toEqual([]);
    });
  });

  it('when the script never comes, the page shows itself after three seconds', async () => {
    await home(ALL, SITE_CSS);
    const server = await listen(env);
    stop = server.stop;
    await inPage(browser, {}, async (page) => {
      await page.route('**/_kz/js/**', (r) => r.abort());
      await page.goto(server.url);
      expect((await look(page, '#in-up')).opacity).toBe(0);
      await expect.poll(async () => (await look(page, '#in-up')).opacity, { timeout: 6000 }).toBe(1);
    });
  });
});
