// The checkout and every page of an order in the look of the website (http/shop-page.ts): its colours, fonts, logo and icon as they are published, and nothing else of it. How somebody
// buys is in shop.test.ts, and the walk in a browser in admin/scripts/e2e-shop.mjs.
import { afterEach, describe, expect, it } from 'vitest';
import { createSite } from '../src/commands/site.js';
import type { Tokens } from '../src/core/schema.js';
import { contrast, defaultTokens, PRESETS } from '../src/core/tokens.js';
import { fieldBorder, isDark, shopPairs } from '../src/http/shop-page.js';
import { chrome, inPage, launch, listen } from './browser.js';
import { fontFile } from './font-file.js';
import { makeEnv, released, type Env } from './helpers.js';

const { startPractice } = await import(new URL('../scripts/paypal-practice.mjs', import.meta.url).href);

let env: Env, paypal: any;
afterEach(async () => { env?.close(); await paypal?.stop(); paypal = undefined; });

const DARK = {
  primary: '#f5b841', 'primary-ink': '#14100b', accent: '#7dd3fc', 'accent-ink': '#0b1220', ink: '#f4f1ea', 'ink-soft': '#d6d3cb', muted: '#a8a59c',
  surface: '#0e1116', 'surface-alt': '#1a1f27', 'surface-dark': '#05070a', border: '#2a313c', success: '#4ade80', warning: '#fbbf24', danger: '#f87171',
};
const svg = (width: number, height: number, color = '#f5b841') => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><path fill="${color}" d="M0 0h${width}v${height}H0z"/></svg>`).toString('base64');
const POLICY = (pay = '') => `default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; font-src 'self'; form-action 'self'${pay && ` ${pay}`}; base-uri 'none'; frame-ancestors 'none'`;

/** A published dark website with a wide logo, a stylesheet and a script of its own, and a product on sale. */
async function start() {
  paypal = await startPractice();
  env = await makeEnv({ paypal: paypal.url, locales: ['en', 'de'] });
  await env.ok('tokens.update', { patch: { colors: DARK, fonts: { heading: { family: 'playfair-display', weight: 600 }, body: { family: 'lora', weight: 400 } } } });
  await env.ok('media.upload', { path: 'brand/wide.svg', data: svg(1000, 100), alt: 'Not this one' });
  await env.ok('media.upload', { path: 'brand/icon.svg', data: svg(64, 64), alt: 'Icon' });
  await env.ok('site.update', { patch: { logo: { src: '/media/brand/wide.svg', alt: 'Demo & Sons' }, icon: '/media/brand/icon.svg' } });
  await env.ok('theme.setCss', { css: '.price,button{display:none}.own-rule{color:var(--kz-ink)}' });
  await env.ok('scripts.set', { id: 'all', code: 'document.documentElement.dataset.on = 1', everywhere: true });
  await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900 });
  await released(env.ok, 'guide');
  await env.ok('products.set', { id: 'guide', onSale: true });
  await env.ok('publish', {});
}
const CHECKOUT = '/_kz/shop/checkout?product=guide&lang=en';
const post = (at: string, fields: Record<string, string>) => env.app.request(at, { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() });
const fieldsOf = (html: string) => Object.fromEntries([...html.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
async function toPayPal() {
  const r = await post('/_kz/shop/checkout', { ...fieldsOf(await (await env.get(CHECKOUT)).text()), email: 'jo.buyer@example.com' });
  expect(r.status, await r.clone().text()).toBe(303);
  return paypal.orders.get(new URL(r.headers.get('location')!).searchParams.get('token'));
}
/** The addresses of the pages that a buyer can get to, by name. */
async function addresses(): Promise<Record<string, string>> {
  const open = (await toPayPal()).purchase_units[0].custom_id, left = (await toPayPal()).purchase_units[0].custom_id;
  const back = new URL(paypal.choose(await toPayPal(), 'pay')), own = (await env.get(back.pathname + back.search)).headers.get('location')!;
  expect(own).toMatch(/^\/_kz\/shop\/o\//);
  return {
    checkout: CHECKOUT, return: `/_kz/shop/return?order=${open}`, cancel: `/_kz/shop/cancel?order=${left}`, order: own, emails: `${own}/emails`, 'wrong link': '/_kz/shop/o/nothing',
    closed: '/_kz/shop/checkout?product=none&lang=en', 'missing file': `${own}/1.0.0/none.txt`,
  };
}
async function pages(at: Record<string, string>): Promise<[name: string, html: string, headers: Headers][]> {
  const out: [string, string, Headers][] = [];
  for (const [name, path] of Object.entries(at)) { const r = await env.get(path); expect(r.headers.get('content-type'), name).toContain('text/html'); out.push([name, await r.text(), r.headers]); }
  return out;
}
const logoOf = (html: string) => /<div class="brand"><a href="([^"]*)">(.*?)<\/a><\/div>/.exec(html)!.slice(1);
const imageOf = (html: string) => /<img src="([^"]*)" alt="([^"]*)"/.exec(html)?.slice(1);

describe('the pages of a purchase', () => {
  it('have the colours, the fonts, the logo and the icon of the website, and load them from their own host', async () => {
    await start();
    const all = await pages(await addresses());
    expect(all).toHaveLength(8);
    const files = new Set<string>();
    for (const [name, html] of all) {
      expect(html, name).toContain(`body{margin:0;padding:clamp(1rem,5vw,2.5rem) 1rem;background:${DARK.surface};color:${DARK.ink};`);
      expect(html, name).toContain(`background:${DARK.primary};color:${DARK['primary-ink']};font:700`);
      expect(html, name).toContain(':root{color-scheme:dark}');
      expect(html, name).toMatch(/--kz-ff-body:"Lora",/);
      expect(html, name).toMatch(/--kz-ff-heading:"Playfair Display",/);
      for (const family of ['Lora', 'Playfair Display']) expect(html, name).toContain(`@font-face{font-family:"${family}";`);
      expect(logoOf(html)[0], name).toBe('/');
      expect(imageOf(html), name).toEqual(['/media/brand/wide.svg', 'Demo &amp; Sons']);
      expect(html, name).toContain('<link rel="icon" href="/media/brand/icon.svg" type="image/svg+xml">');
      expect(html, name).not.toContain('rel="manifest"');
      for (const [, a, b] of html.matchAll(/<img src="([^"]*)"|url\(([^)]*)\)/g)) files.add((a ?? b)!);
    }
    expect(files.size).toBeGreaterThan(3);
    for (const file of files) expect([file, (await env.get(file)).status]).toEqual([file, 200]);
    // The others that a form answers.
    const own = all.find(([name]) => name === 'order')![1].match(/action="([^"]*)\/renew"/)![1]!;
    for (const [status, r] of [[400, await post('/_kz/shop/checkout', { ...fieldsOf(all[0]![1]), email: 'jo' })], [409, await post(`${own}/renew`, { price: '1 USD' })], [200, await post(`${own}/emails`, { want: 'no' })]] as const) {
      const html = await r.text();
      expect(r.status).toBe(status);
      expect([imageOf(html)?.[0], html.includes(`background:${DARK.surface}`), html.includes('role="alert"')]).toEqual(['/media/brand/wide.svg', true, status !== 200]);
    }
  });

  it('load a font that was uploaded, each website its own at its own host', async () => {
    await start();
    await env.ok('fonts.upload', { family: 'house-sans', data: fontFile({ name: 'House Sans' }).toString('base64') });
    await env.ok('tokens.update', { patch: { fonts: { body: { family: 'house-sans', weight: 400 } } } });
    await env.ok('publish', {});
    createSite(env.platform, 'test', { slug: 'second', name: 'Second Shop', domains: ['second.test'] });
    for (const [name, html] of await pages(await addresses())) {
      const font = /@font-face\{font-family:"House Sans";[^}]*src:url\((\/_kz\/site\/house-sans\.[0-9a-f]{16}\.woff2)\)/.exec(html)?.[1];
      expect(font, name).toBeDefined();
      expect(html, name).toContain('--kz-ff-body:"House Sans",');
      for (const file of [font!, imageOf(html)![0]!]) expect([name, file, (await env.get(file)).status, (await env.get(file, 'second.test')).status]).toEqual([name, file, 200, 404]);
    }
  });

  it('show what is published and never the draft', async () => {
    await start();
    const at = await addresses(), own = (html: string) => [html.includes('#0a2540'), html.includes('"Merriweather"'), imageOf(html)?.[0].split('?')[0], imageOf(html)?.[0].includes('?v=')];
    await env.ok('tokens.update', { patch: { colors: { surface: '#0a2540' }, fonts: { body: { family: 'merriweather', weight: 400 } } } });
    await env.ok('media.upload', { path: 'brand/wide.svg', data: svg(800, 100, '#ffffff'), alt: 'New', overwrite: true });
    for (const [name, html] of await pages(at)) expect(own(html), name).toEqual([false, false, '/media/brand/wide.svg', false]);
    await env.ok('publish', {});
    // The picture took the place of another one, so its address says which one it is.
    for (const [name, html] of await pages(at)) expect(own(html), name).toEqual([true, true, '/media/brand/wide.svg', true]);
    expect((await env.get(imageOf(await (await env.get(CHECKOUT)).text())![0]!)).status).toBe(200);
  });

  it('have no stylesheet and no script of the website, and the policy allows pictures and fonts of their own host and nothing more', async () => {
    await start();
    expect(await (await env.get('/')).text()).toMatch(/\.own-rule\{[^]*<script src="\/_kz\/site\/all\./);
    const at = await addresses();
    for (const [name, html, headers] of await pages(at)) {
      expect([html.includes('own-rule'), html.includes('.price,button{display:none}'), /<script/i.test(html)], name).toEqual([false, false, false]);
      expect(headers.get('content-security-policy'), name).toBe(POLICY(['checkout', 'order'].includes(name) ? paypal.url : ''));
      expect(['referrer-policy', 'cache-control', 'x-robots-tag', 'x-frame-options'].map((h) => headers.get(h)), name).toEqual(['no-referrer', 'no-store', 'noindex, nofollow', 'DENY']);
    }
  });

  it('do not name a logo of another host: they show its text, else the name of the website', async () => {
    await start();
    const logo = async (patch: object) => { await env.ok('site.update', { patch: { logo: patch } }); await env.ok('publish', {}); return (await env.get(CHECKOUT)).text(); };
    for (const src of ['https://cdn.example.com/logo.svg', '//cdn.example.com/logo.svg']) {
      const html = await logo({ src, text: 'Demo <Sons>' });
      expect([html.includes('cdn.example.com'), html.includes('<img'), logoOf(html)[1]], src).toEqual([false, false, 'Demo &lt;Sons&gt;']);
    }
    expect(logoOf(await logo({ src: null, alt: null, text: null }))).toEqual(['/', 'Demo Salon']);
  });

  it('show the picture of a logo that a script moves, and lead to the home page in the language of the buyer', async () => {
    await start();
    await env.ok('scripts.set', { id: 'logo', code: "customElements.define('my-logo', class extends HTMLElement {});" });
    await env.ok('site.update', { patch: { logo: { element: 'my-logo', alt: null } } });
    await env.ok('publish', {});
    const german = await (await env.get('/_kz/shop/checkout?product=guide&lang=de')).text();
    expect(german).toMatch(/^<!doctype html><html lang="de">/);
    expect(german).not.toContain('my-logo');
    expect([logoOf(german)[0], imageOf(german)]).toEqual(['/de', ['/media/brand/wide.svg', 'Demo Salon']]);
    expect(german).toContain('main{hyphens:auto;');
  });
});

describe('every text on these pages', () => {
  const dark = (colors: Partial<Tokens['colors']>): Tokens => ({ ...defaultTokens(), colors: { ...defaultTokens().colors, ...colors } });
  /** Dark, but with the red, the brown and the borders of a light design, and a button that nobody could read. */
  const hard = dark({ ink: '#e5e7eb', muted: '#4b5563', surface: '#111827', 'surface-alt': '#1f2937', primary: '#6b7280', 'primary-ink': '#9ca3af' });
  it.each([...PRESETS.map((p): [string, Tokens] => [p.id, defaultTokens(p.id)]), ['dark', dark(DARK)] as [string, Tokens], ['dark and hard to read', hard] as [string, Tokens]])('can be read with the design "%s", and the fields are seen', (name, tokens) => {
    for (const [what, [text, ground]] of Object.entries(shopPairs(tokens))) expect(contrast(text, ground), `${what}: ${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(fieldBorder(tokens), tokens.colors.surface)).toBeGreaterThanOrEqual(3);
    expect(isDark(tokens)).toBe(name.startsWith('dark'));
  });

  it.skipIf(!chrome)('stands on a ground that it can be read on, in a browser at 320 px, where a wide logo keeps its shape', async () => {
    await start();
    const at = await addresses(), site = await listen(env), browser = await launch();
    try {
      await inPage(browser, { viewport: { width: 320, height: 700 } }, async (page) => {
        const errors: string[] = [];
        page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(m.text()); });
        for (const [name, path] of Object.entries(at)) {
          await page.goto(site.url + path);
          const seen = await page.evaluate(async () => {
            await document.fonts.ready;
            const pairs: [string, string, string][] = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            while (walk.nextNode()) {
              const el = walk.currentNode.parentElement!;
              if (!walk.currentNode.textContent!.trim()) continue;
              let ground: Element | null = el;
              while (ground && getComputedStyle(ground).backgroundColor === 'rgba(0, 0, 0, 0)') ground = ground.parentElement;
              pairs.push([walk.currentNode.textContent!.trim(), getComputedStyle(el).color, getComputedStyle(ground ?? document.body).backgroundColor]);
            }
            const img = document.querySelector('img')!, box = img.getBoundingClientRect(), root = document.scrollingElement!;
            return { pairs, loaded: img.naturalWidth, width: box.width, height: box.height, over: root.scrollWidth - root.clientWidth, font: document.fonts.check('16px Lora') };
          });
          const hex = (rgb: string) => `#${rgb.match(/\d+/g)!.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
          expect(seen.pairs.length, name).toBeGreaterThan(2);
          for (const [text, color, ground] of seen.pairs) expect(contrast(hex(color), hex(ground)), `${name}: "${text}" ${color} on ${ground}`).toBeGreaterThanOrEqual(4.5);
          expect([seen.loaded, seen.over, seen.font], name).toEqual([1000, 0, true]);
          expect(seen.width, name).toBeLessThan(288);
          expect(seen.width / seen.height, name).toBeCloseTo(10, 0);
        }
        expect(errors).toEqual([]);
      });
    } finally { await browser.close(); await site.stop(); }
  });
});
