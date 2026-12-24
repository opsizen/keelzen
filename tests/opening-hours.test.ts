// Opening hours as people see them, in the footer and in a section: one period of a day on one line, two of them on one or two lines, each
// of them whole, and never wider than the window. WebKit breaks lines in fewer places than Chromium.
import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { engines, inPage, listen } from './browser.js';
import { makeEnv, type Env } from './helpers.js';

const ALL = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const ONE = [{ days: ALL, opens: '09:00', closes: '17:30' }];
const TWO = [{ days: ALL, opens: '10:00', closes: '12:00' }, { days: ALL, opens: '13:00', closes: '17:30' }];

for (const [name, start] of engines) describe.skipIf(!start)(`opening hours in ${name}`, () => {
  let env: Env, browser: Browser, server: Awaited<ReturnType<typeof listen>>;
  beforeAll(async () => {
    env = await makeEnv({ locales: ['en', 'ja'] });
    const card = '<div class="kz-card"><kz-slot name="hours"></kz-slot></div>';
    for (const id of ['home', 'home-ja']) await env.ok('sections.create', { id: `${id}-hours`, page: id, html: `<section class="kz-section"><div class="kz-container kz-stack"><kz-slot name="hours"></kz-slot><div class="kz-grid cols-3">${card.repeat(3)}</div></div></section>` });
    await env.ok('menus.set', { name: 'footer', items: ['Services', 'Company'].map((label) => ({ label, children: [{ label: 'Home', href: '/' }] })) });
    [browser, server] = await Promise.all([start!(), listen(env)]);
  });
  afterAll(async () => { await browser?.close(); await server?.stop(); env?.close(); });

  it.each([['one period', ONE], ['two periods', TWO]] as const)('%s a day', async (_what, hours) => {
    await env.ok('site.update', { patch: { business: { phone: '+15555550123', address: { street: '12 Example Street', locality: 'Springfield' }, hours } } });
    await env.ok('publish');
    for (const width of [390, 768, 1024, 1440]) for (const path of ['/', '/ja']) await inPage(browser, { viewport: { width, height: 900 } }, async (page) => {
      const at = `${path} at ${width} px`;
      await page.goto(server.url + path);
      const { sideways, tables } = await page.evaluate(() => {
        /** The lines that the text of an element takes. */
        const lines = (el: Element) => { const r = document.createRange(); r.selectNodeContents(el); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size; };
        return {
          sideways: document.documentElement.scrollWidth - innerWidth,
          tables: [...document.querySelectorAll<HTMLTableElement>('.kz-hours')].map((table) => ({
            place: table.closest('.kzf') ? 'footer' : table.closest('.kz-card') ? 'card' : 'section',
            days: [...table.rows].filter((r) => /\d/.test(r.cells[1]!.textContent!)).map((r) => { const periods = r.cells[1]!.children.length ? [...r.cells[1]!.children] : [r.cells[1]!]; return { day: lines(r.cells[0]!), each: periods.map(lines), all: new Set(periods.map((x) => Math.round(x.getBoundingClientRect().top))).size }; }),
          })),
        };
      });
      expect(sideways, at).toBeLessThanOrEqual(0);
      expect(tables.map((t) => [t.place, t.days.length]), at).toEqual([['section', 6], ['card', 6], ['card', 6], ['card', 6], ['footer', 6]]);
      for (const { place, days } of tables) for (const { day, all, each } of days) {
        // Three cards beside each other can be narrower than a period and its day: there it wraps, because the page must not scroll sideways.
        if (place === 'card' && width < 1440) continue;
        expect([day, ...each], `${place}, ${at}`).toEqual([1, ...hours.map(() => 1)]);
        expect(all, `${place}, ${at}`).toBeLessThanOrEqual(hours.length);
      }
    });
  });
});
