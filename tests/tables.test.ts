// Wide tables scroll in a box that shows it, and question lists lie on the ground of their section.
import type { Browser, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { makeEnv, type Env } from './helpers.js';

const { findChrome } = await import(new URL('../scripts/smoke.mjs', import.meta.url).href) as { findChrome: () => string | undefined };
const chrome = findChrome();

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const row = (cell: string, n: number) => `<tr>${Array.from({ length: n }, (_, i) => `<${cell}>Column&nbsp;${i + 1}</${cell}>`).join('')}</tr>`;
const table = (n: number, attrs = '', caption = '') => `<table${attrs}>${caption && `<caption>${caption}</caption>`}${row('th', n)}${row('td', n)}${row('td', n)}</table>`;
/** The box before a table. */
const box = (name: string) => `<div class="kz-table-wrap" tabindex="0" role="group" aria-label="${name}">`;

async function article(body: string, locale = 'en'): Promise<string> {
  env = await makeEnv({ locales: ['en', 'vi'] });
  await env.ok('blog.setup');
  await env.ok('entries.create', { type: 'article', title: 'Prices', slug: 'prices', locale, fields: { body } });
  return live(locale === 'en' ? '/blog/prices' : `/${locale}/blog/prices`);
}
async function sectionPage(html: string, cls = ''): Promise<string> {
  env = await makeEnv();
  await env.ok('sections.update', { id: 'home-hero', html: `<section class="kz-section ${cls}"><div class="kz-container"><h1>Prices</h1>${html}</div></section>` });
  return live('/');
}
async function live(path: string): Promise<string> {
  await env!.ok('publish', {});
  return (await env!.get(path)).text();
}

describe('the box of a wide table', () => {
  it('is around every table of an article, with its caption as name', async () => {
    const html = await article(`<p>Before</p>${table(9)}<p>Between</p>${table(2, ' class="kz-table"', 'Prices &amp; <em>times</em>')}<p>After</p>`);
    expect(html).toContain(`<p>Before</p>${box('Table')}${table(9)}</div><p>Between</p>${box('Prices &amp; times')}${table(2, ' class="kz-table"', 'Prices &amp; <em>times</em>')}</div><p>After</p>`);
  });

  it('has a name in the language of the page', async () => {
    expect(await article(table(9), 'vi')).toContain(`${box('Bảng')}<table>`);
  });

  it('is around a kz-table or a table in kz-prose of a section, once, and a table of the site\'s own stays as it is', async () => {
    const written = `<div class="kz-table-wrap" id="mine">${table(3)}</div>`;
    const html = await sectionPage(`${table(3, ' class="kz-table"')}<div class="kz-prose">${table(4)}</div><div class="own">${table(5)}</div>${written}`);
    expect(html).toContain(`<h1>Prices</h1>${box('Table')}${table(3, ' class="kz-table"')}</div><div class="kz-prose">${box('Table')}${table(4)}</div></div><div class="own">${table(5)}</div>`);
    expect(html).toContain(`<div class="kz-table-wrap" id="mine" tabindex="0" role="group" aria-label="Table">${table(3)}</div>`);
    expect(html.match(/role="group"/g)).toHaveLength(3);
  });

  it('what is inside a table still works: pictures, icons, a table in a cell', async () => {
    const html = await article('<table><tr><td><kz-icon name="phone"></kz-icon></td><td><table><tr><td>Inner</td></tr></table></td></tr></table><p>After</p>');
    expect(html).toMatch(/aria-label="Table"><table><tr><td><svg[^]*?<\/svg><\/td><td><table><tr><td>Inner<\/td><\/tr><\/table><\/td><\/tr><\/table><\/div><p>After<\/p>/);
    expect(html.match(/kz-table-wrap" tabindex/g)).toHaveLength(1);
  });
});

describe.skipIf(!chrome)('in a browser', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await (await import('playwright-core')).chromium.launch({ executablePath: chrome }); });
  afterAll(() => browser?.close());

  async function open(path: string, o: { width: number; js?: boolean }, fn: (page: Page) => Promise<void>) {
    const page = await browser.newPage({ viewport: { width: o.width, height: 900 }, baseURL: 'http://demo.test', javaScriptEnabled: o.js ?? true });
    page.setDefaultTimeout(60_000);
    try {
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        const res = await env!.get(url.pathname + url.search);
        await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
      });
      await page.goto(path);
      await fn(page);
    } finally {
      await page.close();
    }
  }
  /** How dark the ground of the last row is, from 0 to 255, at the left edge of the box, in the middle and at the right edge. */
  async function ground(page: Page): Promise<number[]> {
    const { default: sharp } = await import('sharp');
    const raw = await sharp(await page.locator('.kz-table-wrap').screenshot()).greyscale().raw().toBuffer({ resolveWithObject: true });
    const { width, height, channels } = raw.info;
    // The lightest pixel is no text. The corners below are cut off.
    const at = (x: number) => 255 - Math.max(...Array.from({ length: 16 }, (_, y) => raw.data[((height - 32 + y) * width + x) * channels]!));
    return [at(1), at(Math.round(width / 2)), at(width - 2)];
  }

  it('the page does not scroll sideways, and a shadow shows where the table goes on, without JavaScript', async () => {
    await article(table(12));
    await open('/blog/prices', { width: 390, js: false }, async (page) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
      const [left, middle, right] = await ground(page) as [number, number, number];
      expect(right).toBeGreaterThan(middle + 25);
      expect(left).toBe(middle);
      await page.locator('.kz-table-wrap').evaluate((el) => { el.scrollLeft = 200; });
      const both = await ground(page) as [number, number, number];
      expect(Math.min(both[0], both[2])).toBeGreaterThan(both[1] + 25);
      await page.locator('.kz-table-wrap').evaluate((el) => { el.scrollLeft = el.scrollWidth; });
      const end = await ground(page) as [number, number, number];
      expect(end[0]).toBeGreaterThan(end[1] + 25);
      expect(end[2]).toBe(end[1]);
    });
  });

  it('a table that fits has no shadow and is no stop of the Tab key; a wide one is, and the arrow keys scroll it', async () => {
    await article(table(5));
    const box = (page: Page) => page.getByRole('group', { name: 'Table' });
    await open('/blog/prices', { width: 1440 }, async (page) => {
      expect(await ground(page)).toEqual([0, 0, 0]);
      await expect.poll(() => box(page).getAttribute('tabindex')).toBe(null);
      // The window becomes narrow, like a phone that is turned.
      await page.setViewportSize({ width: 390, height: 900 });
      await expect.poll(() => box(page).getAttribute('tabindex')).toBe('0');
      for (let i = 0; i < 40 && !(await box(page).evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
      expect(await box(page).evaluate((el) => el === document.activeElement)).toBe(true);
      await page.keyboard.press('ArrowRight');
      await expect.poll(() => box(page).evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    });
  });

  it('the shadow is there on a kz-table too, on any ground', async () => {
    for (const cls of ['', 'alt', 'dark']) {
      await sectionPage(table(12, ' class="kz-table"'), cls);
      await open('/', { width: 390 }, async (page) => {
        const [left, middle, right] = await ground(page) as [number, number, number];
        expect(right, cls).toBeGreaterThan(middle + 25);
        expect([left, middle], cls).toEqual([0, 0]);
      });
      env!.close();
    }
  });

  it('the cards of kz-faq have the ground of their section, and texts that can be read on it', async () => {
    const faq = '<p class="kz-lead">Ask us.</p><div class="kz-faq"><details open><summary>Do you repair vans?</summary><p>Yes, up to 3.5 tonnes.</p></details></div>';
    for (const cls of ['', 'alt', 'dark', 'primary']) {
      await sectionPage(faq, cls);
      await open('/', { width: 1440 }, async (page) => {
        const look = await page.evaluate(() => {
          const style = (q: string) => getComputedStyle(document.querySelector(q)!);
          return { card: style('.kz-faq details').backgroundColor, text: style('main .kz-section').color, soft: style('.kz-lead').color, question: style('.kz-faq summary').color, answer: style('.kz-faq p').color };
        });
        expect(look.card, cls).toBe('rgba(0, 0, 0, 0)');
        expect([look.question, look.answer], cls).toEqual([look.text, look.soft]);
      });
      env!.close();
    }
  });
});
