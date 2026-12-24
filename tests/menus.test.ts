// Menus with sub-items: the submenu of the header and the columns of the footer, in the HTML and in a browser.
import { serve } from '@hono/node-server';
import type { AddressInfo } from 'node:net';
import type { Browser, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { inputJsonSchema } from '../src/mcp/server.js';
import { hero, makeEnv, type Env } from './helpers.js';

const { findChrome } = await import(new URL('../scripts/smoke.mjs', import.meta.url).href) as { findChrome: () => string | undefined };
const chrome = findChrome();

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const PAGES = ['services', 'brakes', 'tires', 'about', 'jobs'];
/** A site with a page for each of PAGES. */
async function site(): Promise<Env> {
  env = await makeEnv();
  for (const slug of PAGES) {
    await env.ok('pages.create', { slug, title: slug, seo: { description: 'A page of the test.' } });
    await env.ok('sections.create', { id: `${slug}-text`, page: slug, html: hero(`${slug}-text`, `Page ${slug}`) });
  }
  return env;
}
const menu = (name: string, items: unknown[]) => env!.ok('menus.set', { name, items });
async function live(path = '/'): Promise<string> {
  await env!.ok('publish', {});
  return (await env!.get(path)).text();
}
const part = (html: string, tag: 'header' | 'footer') => new RegExp(`<${tag} class="kz[hf][ "].*?</${tag}>`, 's').exec(html)![0];
const headings = (html: string) => [...part(html, 'footer').matchAll(/<h2>(.*?)<\/h2>/g)].map((m) => m[1]);

const NESTED = [
  { label: 'Services', href: '/services', children: [{ label: 'Brakes', href: '/brakes' }, { label: 'Tires', href: '/tires' }] },
  { label: 'Company', children: [{ label: 'About', href: '/about' }, { label: 'Work with us', children: [{ label: 'Jobs', href: '/jobs' }] }] },
];

describe('the menu of the header', () => {
  it('has the sub-items in the navigation of computers and of phones, and marks the current page', async () => {
    await site();
    await menu('main', NESTED);
    const header = part(await live('/brakes'), 'header');
    const [wide, phone] = [/<ul class="kzh-nav">.*?<\/nav>/s.exec(header)![0], /<details class="kzh-menu">.*?<\/details>/s.exec(header)![0]];
    for (const nav of [wide, phone]) {
      expect(nav).toMatch(/<a href="\/services">Services<\/a><ul><li><a href="\/brakes" aria-current="page">Brakes<\/a><\/li><li><a href="\/tires">Tires<\/a><\/li><\/ul><\/li>/);
      expect(nav).toContain('<li><a>Work with us</a><ul><li><a href="/jobs">Jobs</a></li></ul></li>');
      expect(nav.match(/aria-current/g)).toHaveLength(1);
    }
    expect(wide).toContain('<a role="button" tabindex="0">Company</a>'); // the keyboard has to reach a heading to open it
    expect(phone).toContain('<a>Company</a>');
  });

  it('a flat menu renders as before, without the CSS of submenus', async () => {
    await site();
    await env!.ok('site.update', { patch: { business: { phone: '+15555550123' } } });
    const flat = [{ label: 'Services', href: '/services' }, { label: 'About', href: '/about' }];
    await menu('main', flat);
    await menu('footer', flat);
    const html = await live('/about');
    const items = '<li><a href="/services">Services</a></li><li><a href="/about" aria-current="page">About</a></li>';
    expect(html).toContain(`<nav aria-label="Main menu"><ul class="kzh-nav">${items}</ul></nav>`);
    expect(html).toContain(`<nav aria-label="Menu"><ul>${items}</ul></nav></details>`);
    expect(html).toContain('<div class="kzf-grid"><div>');
    expect(html).toContain('<div><h2>Contact</h2><ul><li><a href="tel:+15555550123">+15555550123</a></li><li><a href="/services">Services</a></li><li><a href="/about">About</a></li></ul></div>');
    expect(html).not.toMatch(/kzh-sub|kzh-end|kzf-cols/);
  });
});

describe('the menu of the footer', () => {
  it('makes a column of every item with children, and says Contact only when there is something to contact', async () => {
    await site();
    await menu('footer', [...NESTED, { label: 'Tires', href: '/tires' }]);
    const html = await live();
    expect(headings(html)).toEqual(['Demo Salon', '<a href="/services">Services</a>', 'Company']);
    expect(part(html, 'footer')).toContain('<div><h2>Company</h2><ul><li><a href="/about">About</a></li><li><a>Work with us</a><ul><li><a href="/jobs">Jobs</a></li></ul></li></ul></div>');
    expect(part(html, 'footer')).toContain('<div><ul><li><a href="/tires">Tires</a></li></ul></div>');

    await env!.ok('site.update', { patch: { business: { email: 'hello@example.com' } } });
    const withEmail = await live();
    expect(headings(withEmail)).toEqual(['Demo Salon', '<a href="/services">Services</a>', 'Company', 'Contact']);
    expect(part(withEmail, 'footer')).toContain('<li><a href="mailto:hello@example.com">hello@example.com</a></li><li><a href="/tires">Tires</a></li>');
  });
});

describe('menus.set', () => {
  it('takes a heading without a link only when it has sub-items', async () => {
    await site();
    for (const item of [{ label: 'Company' }, { label: 'Company', children: [] }, { label: 'Company', children: [{ label: 'About' }] }]) {
      const r = await env!.run('menus.set', { name: 'main', items: [item] });
      expect(r.error.message).toContain('An item without sub-items needs a link');
      expect(r.error.field).toBe(item.children?.length ? 'items.0.children.0.href' : 'items.0.href');
    }
    await menu('main', NESTED);
    expect((await env!.ok('menus.list')).menus[0].items).toEqual(NESTED);
    expect(inputJsonSchema('menus.set').$defs.__schema0.required).toEqual(['label']);
  });

  it('validate finds a broken link in a sub-item and none in a heading', async () => {
    await site();
    await menu('footer', NESTED);
    expect((await env!.ok('validate')).errors).toEqual([]);
    await menu('footer', [{ label: 'Company', children: [{ label: 'Team', href: '/team' }] }]);
    expect((await env!.ok('validate')).errors.map((e: any) => e.message)).toEqual([expect.stringContaining('/team')]);
  });
});

describe.skipIf(!chrome)('in a browser', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await (await import('playwright-core')).chromium.launch({ executablePath: chrome }); });
  afterAll(() => browser?.close());

  /** Runs `fn` with a page of the published site in a window of this size. `o`: more options of the page. */
  async function browse(size: { width: number; height: number }, o: object, fn: (page: Page) => Promise<void>) {
    await env!.ok('publish', {});
    const server = serve({ fetch: env!.app.fetch, port: 0, hostname: '127.0.0.1' });
    if (!server.listening) await new Promise((done) => server.once('listening', done));
    const page = await browser.newPage({ viewport: size, baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, ...o });
    try {
      page.setDefaultTimeout(30_000);
      await page.goto('/');
      await fn(page);
    } finally {
      await page.close();
      server.close();
    }
  }

  it('the mouse and the keyboard reach a sub-item at 1440 px, without JavaScript', async () => {
    await site();
    await menu('main', NESTED);
    await browse({ width: 1440, height: 900 }, { javaScriptEnabled: false }, async (page) => {
      const nav = page.locator('.kzh-nav');
      const link = (name: string) => nav.getByRole('link', { name, exact: true });
      expect(await link('Brakes').isVisible()).toBe(false);
      await nav.getByRole('link', { name: 'Services' }).hover();
      await link('Brakes').click(); // moves the mouse from the item into the submenu
      await page.waitForURL('**/brakes');

      await page.goto('/');
      await page.mouse.move(700, 700);
      const focused = page.locator(':focus');
      const tabTo = async (text: string) => {
        for (let i = 0; i < 12; i++) {
          await page.keyboard.press('Tab');
          if (await focused.count() && (await focused.innerText()) === text) return expect(await focused.isVisible()).toBe(true);
        }
        throw new Error(`the Tab key does not reach ${text}`);
      };
      for (const text of ['Services', 'Brakes', 'Tires', 'Company', 'About', 'Jobs']) await tabTo(text);
      expect(await link('Brakes').isVisible()).toBe(false); // closed again behind the focus
      await page.keyboard.press('Enter');
      await page.waitForURL('**/jobs');
    });
  });

  it('a submenu stays inside the window, wherever its item is, and lies over the page', async () => {
    await site();
    const children = Array.from({ length: 30 }, (_, i) => ({ label: `A sub-item with a rather long name, number ${i + 1}`, href: '/tires' }));
    const contact = { business: { phone: '+15555550123' }, header: { cta: { label: 'Get a quote for your car', href: '/about' } } };
    for (const [items, patch] of [[1, {}], [2, {}], [6, {}], [4, { name: 'X', ...contact }]] as const) {
      await env!.ok('site.update', { patch: { header: { sticky: false }, ...patch } });
      await env!.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Home').replace('kz-hero', 'kz-hero cover') });
      await menu('main', Array.from({ length: items }, (_, i) => ({ label: `Item ${i + 1}`, href: '/services', children })));
      for (const width of [1024, 1440]) await browse({ width, height: 800 }, {}, async (page) => {
        for (let i = 0; i < items; i++) {
          const item = page.locator('.kzh-nav>li').nth(i);
          await item.hover();
          const { box, onTop, sideways } = await item.locator('>ul').evaluate((ul) => {
            const r = ul.getBoundingClientRect();
            return { box: r.toJSON(), onTop: ul.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 20)), sideways: document.documentElement.scrollWidth - innerWidth };
          });
          const where = `item ${i + 1} of ${items} at ${width} px: ${JSON.stringify(box)}`;
          expect(box.width, where).toBeGreaterThan(100);
          expect(box.left, where).toBeGreaterThanOrEqual(0);
          expect(box.right, where).toBeLessThanOrEqual(width);
          expect(box.bottom, where).toBeLessThanOrEqual(800);
          expect(onTop, where).toBe(true);
          expect(sideways, where).toBeLessThanOrEqual(0);
        }
      });
    }
  });

  it('the script says whether a submenu is open, and Escape closes it', async () => {
    await site();
    await menu('main', [...NESTED, { label: 'Jobs', href: '/jobs' }]);
    await browse({ width: 1440, height: 900 }, {}, async (page) => {
      const nav = page.locator('.kzh-nav');
      const [services, company] = [nav.locator('>li>a', { hasText: 'Services' }), nav.locator('>li>a', { hasText: 'Company' })];
      const brakes = nav.getByRole('link', { name: 'Brakes' });
      /** What a screen reader hears of the two items, and what is on the screen. */
      const state = async () => Promise.all([services.getAttribute('aria-expanded'), brakes.isVisible(), company.getAttribute('aria-expanded'), nav.getByRole('link', { name: 'About' }).isVisible()]);
      const CLOSED = ['false', false, 'false', false], FIRST = ['true', true, 'false', false], SECOND = ['false', false, 'true', true];
      expect(await state()).toEqual(CLOSED);
      expect(await nav.locator('[aria-expanded]').count()).toBe(2);
      const focused = () => page.evaluate(() => document.activeElement?.textContent);

      // The mouse: closed until it comes back.
      await services.hover();
      expect(await state()).toEqual(FIRST);
      await page.keyboard.press('Escape');
      expect(await state()).toEqual(CLOSED);
      await page.mouse.move(700, 700);
      await company.hover();
      expect(await state()).toEqual(SECOND);
      await services.hover();
      expect(await state()).toEqual(FIRST);
      await page.mouse.move(700, 700);
      expect(await state()).toEqual(CLOSED);

      // The keyboard: from a sub-item back to its item, and on to the next one.
      await services.focus();
      await page.keyboard.press('Tab');
      expect([await focused(), ...await state()]).toEqual(['Brakes', ...FIRST]);
      await page.keyboard.press('Escape');
      expect([await focused(), ...await state()]).toEqual(['Services', ...CLOSED]);
      await page.keyboard.press('Tab'); // past the sub-items, which are closed
      expect([await focused(), ...await state()]).toEqual(['Company', ...SECOND]);
      for (const [key, now] of [['Enter', CLOSED], ['Enter', SECOND], ['Space', CLOSED], ['Space', SECOND]] as const) { // a heading is a button
        await page.keyboard.press(key);
        expect([await focused(), ...await state()], key).toEqual(['Company', ...now]);
      }
      await page.keyboard.press('Shift+Tab');
      expect([await focused(), ...await state()]).toEqual(['Services', ...FIRST]);
    });
  });

  it('a finger reaches every sub-item: on a wide touch screen and on a phone the menu button lists them', async () => {
    await site();
    await menu('main', [...NESTED, { label: 'More', children: Array.from({ length: 20 }, (_, i) => ({ label: `Tire ${i + 1}`, href: '/tires' })) }]);
    for (const size of [{ width: 1366, height: 1024 }, { width: 390, height: 844 }]) await browse(size, { hasTouch: true, isMobile: true }, async (page) => {
      await page.locator('.kzh-menu>summary').tap();
      const list = page.locator('.kzh-menu nav');
      await list.getByText('Company').tap();
      expect(await list.isVisible()).toBe(true); // a heading leads nowhere, so the menu stays open
      await list.getByRole('link', { name: 'Tire 20' }).tap();
      await page.waitForURL('**/tires');
    });
  });

  it('no column of the footer drops alone into a new row, and each day of the opening hours stays on one line', async () => {
    await site();
    const DAYS = [{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr'], opens: '08:00', closes: '17:30' }];
    const group = (label: string) => ({ label, children: [{ label: 'Brakes', href: '/brakes' }, { label: 'A longer name of a page', href: '/tires' }] });
    await env!.ok('site.update', { patch: { description: 'A workshop with two lifts, where the person who answers the phone also works on your car.', business: { phone: '+15555550123', email: 'service@example.com', address: { street: '12 Example Street', locality: 'Springfield' }, hours: DAYS } } });
    // Rows of columns by the width of the window: name, groups, contact and hours.
    const rows: Record<number, [width: number, rows: number[]][]> = {
      0: [[1440, [3]], [1024, [3]], [800, [3]], [390, [1, 1, 1]]],
      1: [[1440, [4]], [1100, [4]], [1024, [4]], [1000, [2, 2]], [768, [2, 2]], [390, [1, 1, 1, 1]]],
      2: [[1440, [5]], [1280, [5]], [1024, [3, 2]], [768, [3, 2]], [390, [1, 1, 1, 1, 1]]],
      3: [[1440, [3, 3]], [1024, [3, 3]], [768, [3, 3]]],
    };
    for (const [groups, cases] of Object.entries(rows)) {
      await menu('footer', ['Services', 'Company', 'More'].slice(0, Number(groups)).map(group));
      for (const [width, want] of cases) await browse({ width, height: 900 }, {}, async (page) => {
        const where = `${groups} groups at ${width} px`;
        const { tops, days, sideways } = await page.evaluate(() => {
          const box = (x: Element) => x.getBoundingClientRect();
          return {
            tops: [...document.querySelectorAll('.kzf-grid>div')].map((x) => Math.round(box(x).top)),
            days: [...document.querySelectorAll('.kzf .kz-hours tr')].map((x) => box(x).height / parseFloat(getComputedStyle(x).lineHeight)),
            sideways: Math.max(document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll('.kzf-grid>div')].map((x) => x.scrollWidth - x.clientWidth)),
          };
        });
        expect([...new Set(tops)].map((y) => tops.filter((x) => x === y).length), where).toEqual(want);
        expect(days.length, where).toBe(7);
        for (const lines of days) expect(lines, where).toBeLessThan(2);
        expect(sideways, where).toBeLessThanOrEqual(0);
      });
    }
    // Two ranges of a day may stand below each other, each of them whole.
    await env!.ok('site.update', { patch: { business: { hours: [{ days: ['Mo'], opens: '08:00', closes: '12:00' }, { days: ['Mo'], opens: '13:00', closes: '17:30' }] } } });
    await menu('footer', [group('Services')]);
    await browse({ width: 1024, height: 900 }, {}, async (page) => {
      const day = page.locator('.kzf .kz-hours tr').first();
      expect(await day.innerText()).toMatch(/8:00\sAM – 12:00\sPM,\s*1:00\sPM – 5:30\sPM/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
  });

  it('the columns of the footer stand side by side at 1440 px and below each other on a phone', async () => {
    await site();
    await menu('footer', NESTED);
    for (const [width, rows] of [[1440, 1], [390, 3]] as const) await browse({ width, height: 900 }, {}, async (page) => {
      const tops = await page.locator('.kzf-grid>div').evaluateAll((cols) => cols.map((c) => Math.round(c.getBoundingClientRect().top)));
      expect(tops).toHaveLength(3);
      expect(new Set(tops).size, `${width} px`).toBe(rows);
    });
  });
});
