// The walk of selling, on a website of its own that has never sold anything, with the practice PayPal (scripts/paypal-practice.mjs). Once on a phone (390 px) and once at a wide screen, the
// seller creates a product, uploads its file while the connection breaks, releases it, sets a launch price with places, puts it on sale and on a page; a visitor buys and downloads it; and the
// seller finds the order, sends its link again, adds a buyer by hand and refunds. No command line, and no screen that has to be moved sideways. The website is dark and has a wide logo,
// and the checkout and the page of the order look like it. Both name whom to ask, and lead to the pages with privacy and terms.
// It is a part of admin/scripts/e2e.mjs. Alone: node admin/scripts/e2e-shop.mjs [outDir]   (needs a built admin, like that one)
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startPractice } from '../../scripts/paypal-practice.mjs';
import { findChrome } from '../../scripts/smoke.mjs';
import { tempFolder } from '../../tests/temp.mjs';

const root = path.resolve(import.meta.dirname, '..', '..');
const builtCli = path.join(root, 'dist', 'entry', 'cli.js');
const cli = fs.existsSync(builtCli) ? [builtCli] : [path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'src/entry/cli.ts'];
const check = (ok, message) => { if (!ok) throw new Error(message); };
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** A dark design with fonts of its own, and a logo that is ten times as wide as high: wider than a phone at the height of the header. */
const DESIGN = {
  colors: {
    primary: '#f5b841', 'primary-ink': '#14100b', accent: '#7dd3fc', 'accent-ink': '#0b1220', ink: '#f4f1ea', 'ink-soft': '#d6d3cb', muted: '#a8a59c', surface: '#0e1116',
    'surface-alt': '#1a1f27', 'surface-dark': '#05070a', border: '#2a313c', success: '#4ade80', warning: '#fbbf24', danger: '#f87171',
  },
  fonts: { heading: { family: 'playfair-display', weight: 600 }, body: { family: 'lora', weight: 400 } },
};
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="100"><path fill="#f5b841" d="M0 0h100v100H0zM140 30h860v40H140z"/></svg>';

/** Whom buyers ask, and the pages that the seller chose for them. */
const CONTACT = 'hello@example.com', LEGAL = [['privacy', 'Privacy and your data'], ['terms', 'Terms of sale and of refunds']];

/** `step(name, fn)` runs and reports one step; `port` has to be free. */
export async function walkSelling({ browser, step, out, port }) {
  const paypal = await startPractice(), { dir: data, remove } = tempFolder('keelzen-e2e-shop'), base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, KEELZEN_DATA: data, PORT: String(port), KEELZEN_IMAGES: 'none', KEELZEN_PAYPAL_URL: paypal.url };
  for (const k of Object.keys(env)) if (k.startsWith('CLOUDFLARE_')) delete env[k];
  const init = spawnSync(process.execPath, [...cli, 'init', '--site', 'demo', '--name', 'Demo Books', '--locales', 'en'], { cwd: root, env, encoding: 'utf8' });
  if (init.status !== 0) throw new Error('init failed: ' + init.stderr);
  const token = JSON.parse(init.stdout.slice(init.stdout.indexOf('{'))).adminToken;
  const server = spawn(process.execPath, [...cli, 'serve', '--port', String(port), '--host', '127.0.0.1'], { cwd: root, env, stdio: ['ignore', 'pipe', 'ignore'] }), ended = new Promise((r) => { server.once('exit', r); });
  let log = '';
  server.stdout.setEncoding('utf8').on('data', (text) => { log += text; });
  /** The private link in the last email to somebody: there is no mail service, so it stands in the log of the server. */
  const linkTo = async (email) => {
    for (let i = 0; i < 100; i++) {
      const mail = log.split('\n').filter((line) => line.includes(`"to":"${email}"`)).at(-1);
      if (mail) return /https?:\/\/\S+\/_kz\/shop\/o\/\S+/.exec(JSON.parse(mail).text)[0];
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`the log of the server has no email to ${email}`);
  };
  const kill = () => server.kill();
  process.prependListener('exit', kill);
  const contexts = [];
  try {
    for (let i = 0; i < 200; i++) {
      try { if ((await fetch(base + '/healthz')).ok) break; } catch { /* not yet */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    const api = async (name, input = {}) => {
      const r = await (await fetch(`${base}/api/cmd/${name}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-keelzen-site': 'demo' }, body: JSON.stringify(input) })).json();
      if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
      return r.data;
    };
    await api('tokens.update', { patch: DESIGN });
    await api('media.upload', { path: 'brand/wide.svg', data: Buffer.from(LOGO).toString('base64'), alt: 'Demo Books' });
    for (const [id, title] of LEGAL) await api('pages.create', { id, slug: id, title });
    await api('site.update', { patch: { logo: { src: '/media/brand/wide.svg', alt: 'Demo Books' }, business: { email: CONTACT }, legal: { privacy: LEGAL[0][0], terms: LEGAL[1][0] } } });
    await api('publish');
    const errors = [];
    const open = async (width, height) => {
      const ctx = await browser.newContext({ viewport: { width, height }, acceptDownloads: true }), page = await ctx.newPage();
      contexts.push(ctx);
      page.setDefaultTimeout(15_000);
      // One part of the file is stopped on purpose, and neither the website nor the practice PayPal has an icon.
      page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|ERR_CONNECTION/.test(m.text()) && !m.location().url.endsWith('/favicon.ico')) errors.push(`${page.url()}: ${m.text()}`); });
      page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
      return page;
    };
    for (const [width, height, name] of [[390, 844, 'Repair guide'], [1440, 900, 'Pattern book']]) {
      const phone = width === 390, id = name.toLowerCase().replace(' ', '-'), buyer = `jo.${id}@example.com`, page = await open(width, height), at = `selling at ${width} px:`;
      const button = (label, within = page) => within.getByRole('button', { name: label, exact: true }), dialog = page.locator('dialog[open]').last(), toast = (re) => page.locator('.toast', { hasText: re }).first().waitFor();
      /** Nothing stands out at the side, and a picture for whoever looks through them. */
      const fits = async (shot, on = page) => {
        const wide = await on.evaluate(() => {
          const el = document.scrollingElement, box = document.querySelector('dialog[open]') ?? document.querySelector('main') ?? el;
          return [el, box].filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => `${x.localName} ${x.scrollWidth} > ${x.clientWidth}`);
        });
        check(!wide.length, `${shot} has to be moved sideways: ${wide.join(', ')}`);
        await on.screenshot({ path: path.join(out, `40-shop-${shot}-${width}.png`), fullPage: true });
      };
      /** The entries of the menu; on a phone they are behind the last button of the bar. */
      const menu = async () => {
        if (!phone) return page.locator('nav.m');
        await button('More', page.locator('nav.tabs-b')).click();
        return dialog;
      };
      /** What a page looks like: of the website itself, then of the pages of the purchase, which have to have the same. */
      const lookOf = (on) => on.evaluate(async () => {
        await document.fonts.ready;
        const { backgroundColor, color, fontFamily } = getComputedStyle(document.body), heading = getComputedStyle(document.querySelector('h1,h2'));
        return JSON.stringify([backgroundColor, color, fontFamily, heading.fontFamily, heading.fontWeight]);
      });
      const looksLike = async (shot, on, wanted) => {
        await fits(shot, on);
        const found = await lookOf(on), logo = await on.getByRole('link', { name: 'Demo Books' }).getByRole('img').evaluate(async (img) => {
          await img.decode();
          const { width, height } = img.getBoundingClientRect();
          return { width, ratio: width / height, own: img.naturalWidth / img.naturalHeight, room: img.closest('main').clientWidth };
        });
        check(found === wanted, `${shot} does not look like the website: ${found}, not ${wanted}`);
        check(Math.abs(logo.ratio / logo.own - 1) < 0.02 && logo.width <= logo.room, `${shot}: the logo lost its shape: ${JSON.stringify(logo)}`);
      };
      /** The contact and both links can be seen, and each link opens its page beside this one. */
      const namesSeller = async (shot, on) => {
        const contact = on.getByRole('link', { name: CONTACT, exact: true });
        check(await contact.isVisible() && await contact.getAttribute('href') === `mailto:${CONTACT}`, `${shot} does not say whom to ask`);
        for (const [id, title] of LEGAL) {
          const link = on.getByRole('link', { name: title, exact: true });
          check(await link.isVisible(), `${shot} has no link "${title}"`);
          const [other] = await Promise.all([on.context().waitForEvent('page'), link.click()]);
          await other.waitForLoadState();
          check(new URL(other.url()).pathname === `/${id}` && (await other.title()).startsWith(title), `${shot}: "${title}" leads to ${other.url()}`);
          await other.close();
        }
      };
      const card = (title) => page.locator('section', { has: page.getByRole('heading', { name: title, exact: true }) }).last();
      const start = (what) => button('Start', page.locator('.shop-steps li', { hasText: what })).click();
      const closed = () => page.locator('dialog[open]').waitFor({ state: 'detached' });

      await step(`${at} the way to sell is in the settings until there is a product, then the menu has a group for it`, async () => {
        await page.goto(base + '/admin/');
        await page.getByPlaceholder('kz_…').fill(token);
        await button('Sign in').click();
        await page.waitForURL(/#\/s\/demo$/);
        if (phone) {
          const entries = await menu();
          await entries.getByRole('link', { name: 'Settings', exact: true }).waitFor();
          check(await entries.getByRole('link', { name: /^(Orders|Products)$/ }).count() === 0, 'the menu shows selling before anything is sold');
          await entries.getByRole('link', { name: 'Settings', exact: true }).click();
          await page.getByRole('link', { name: 'Sell a download' }).click();
          await fits('start');
        } else {
          await (await menu()).getByRole('link', { name: 'Products', exact: true }).click();
          await button('New product').click();
        }
        await page.getByLabel(/^Name/).last().fill(name);
        await page.getByLabel(/^Price in/).last().fill('49');
        await button('Create').click();
        await page.waitForURL(new RegExp(`products/${id}$`));
        await page.locator('.test-mark').waitFor();
        await fits('steps');
      });

      const file = randomBytes(9 * 1024 * 1024);
      await step(`${at} the file goes up in parts, also when the connection breaks, and the version is released with its notes`, async () => {
        await start('Release a version with a file');
        let parts = 0;
        await page.route('**/api/cmd/products.versions.upload', (r) => (++parts === 3 ? r.abort('connectionfailed') : r.continue()));
        await dialog.locator('input[type=file]').setInputFiles({ name: `${id}.pdf`, mimeType: 'application/pdf', buffer: file });
        await dialog.locator('progress').waitFor();
        await dialog.getByLabel(/^What is new/).fill('- Twelve new chapters\n- Better pictures');
        await dialog.locator('progress').waitFor({ state: 'detached' });
        await dialog.getByText(`${id}.pdf`).waitFor();
        check(parts > 4, `only ${parts} requests: the part that broke was not sent again`);
        await fits('version');
        await button('Save', dialog).click();
        await closed();
        await start('Release a version with a file');
        await dialog.getByText('There is nobody yet who would get an email about it.').waitFor();
        await button('Release', dialog).click();
        await toast(/Version 1\.0 is released/);
      });

      await step(`${at} a launch price with places counts without a publish, and the product goes on sale and on a page`, async () => {
        const prices = card('Name and prices');
        await prices.getByRole('switch').click();
        await prices.getByLabel(/^Launch price in/).fill('29');
        await prices.getByLabel(/^Places at this price/).fill('5');
        await button('Save').click();
        await toast(/Saved, and live already/);
        await fits('prices');
        await start('Put it on sale');
        await toast(/It is on sale now/);
        await start('Put the button on a page');
        await fits('page');
        await button('Add', dialog).click();
        await toast(/Added to the page/);
        await page.locator('dialog.panel[open]').getByRole('button', { name: /^Publish \d+ changes?$/ }).click();
        await page.locator('dialog.panel[open]').getByRole('button', { name: /^Publish \d+ changes?$/ }).waitFor({ state: 'detached' });
        if (await dialog.count()) await button('Close', dialog.locator('header').first()).click();
        await closed();
        check((await api('publish.pending')).added.length === 0, 'the page with the button was not published');
      });

      await step(`${at} a visitor buys it and gets the same file`, async () => {
        const visitor = await open(width, height);
        await visitor.goto(base);
        const look = await lookOf(visitor);
        check(look.includes('rgb(14, 17, 22)') && look.includes('Lora') && look.includes('Playfair Display'), `the website does not have its design: ${look}`);
        const box = visitor.locator('section', { has: visitor.getByRole('heading', { name, exact: true }) }).last();
        check((await box.innerText()).includes('29'), 'the page does not have the launch price');
        await box.getByRole('link', { name: 'Buy now' }).click();
        await visitor.getByLabel('Your email address').fill(buyer);
        await looksLike('checkout', visitor, look);
        await namesSeller('checkout', visitor);
        check(await visitor.getByLabel('Your email address').inputValue() === buyer, 'a look at the terms took away what was typed');
        await visitor.getByRole('button', { name: /PayPal/ }).click();
        await visitor.getByRole('button', { name: 'Pay', exact: true }).click();
        await visitor.getByText('Paid. Thank you!').waitFor();
        await looksLike('bought', visitor, look);
        await namesSeller('bought', visitor);
        const [download] = await Promise.all([visitor.waitForEvent('download'), visitor.locator(`a[href*="${id}.pdf"]`).first().click()]);
        check(sha(fs.readFileSync(await download.path())) === sha(file), 'the download is another file');
        await visitor.context().close();
      });

      await step(`${at} the order is there with its download, and its link goes out again`, async () => {
        await page.goto(`${base}/admin/#/s/demo`);
        await page.getByRole('heading', { name: 'Orders', exact: true }).waitFor();
        await page.locator('main').getByText(buyer).waitFor();
        await (await menu()).getByRole('link', { name: /^Orders/ }).click(); // with the number of those to look at, if any
        await page.locator('.inbox-r a', { hasText: buyer }).waitFor();
        await fits('orders');
        await page.getByRole('searchbox').fill(buyer);
        await page.locator('.inbox-r a', { hasText: buyer }).click();
        const order = page.locator('article.order');
        await order.getByText('$29.00').waitFor();
        await order.getByText(/^1 time, last/).waitFor();
        await order.getByText('This is a test. No real money moves.').waitFor();
        await button('Send the link again', order).click();
        await toast(/the private link is in the server log/);
        await fits('order');
      });

      await step(`${at} a buyer is added by hand, and the link in their email opens the receipt and the download`, async () => {
        await page.goto(`${base}/admin/#/s/demo/orders`);
        await button('Add a buyer').click();
        const product = dialog.getByLabel(/^Product/);
        if (await product.count()) await product.selectOption({ label: name });
        await dialog.getByLabel(/^Email of the buyer/).fill(`bank.${id}@example.com`);
        await dialog.getByLabel(/^Paid amount in/).fill('39.50');
        await fits('add');
        await button('Add and send the link', dialog).click();
        const order = page.locator('article.order');
        await order.getByText(`bank.${id}@example.com`).first().waitFor();
        await order.getByText('$39.50').waitFor();
        await order.getByText('Added by hand, not paid with PayPal').waitFor();
        await order.getByText(/the private link is in the server log/).waitFor();
        await fits('by-hand');
        const theirs = await open(width, height);
        await theirs.goto(await linkTo(`bank.${id}@example.com`));
        await theirs.getByText('$39.50').first().waitFor();
        const [download] = await Promise.all([theirs.waitForEvent('download'), theirs.locator(`a[href*="${id}.pdf"]`).first().click()]);
        check(sha(fs.readFileSync(await download.path())) === sha(file), 'the buyer added by hand gets another file');
        await theirs.context().close();
      });

      await step(`${at} the refund asks with the amount, and the money goes back at PayPal`, async () => {
        const { orders: [{ id: bought }] } = await api('orders.list', { q: buyer });
        await page.goto(`${base}/admin/#/s/demo/orders/${bought}`);
        const order = page.locator('article.order');
        await order.getByText(buyer).first().waitFor();
        await button('Refund', order).click();
        await dialog.getByText(`PayPal sends $29.00 back to ${buyer}.`).waitFor();
        await fits('refund');
        await button('Refund $29.00', dialog).click();
        await closed();
        await order.getByText('Ended with the refund').waitFor();
        const theirs = [...paypal.orders.values()].find((o) => o.purchase_units[0].custom_id === bought);
        check(theirs.purchase_units[0].payments.captures[0].status === 'REFUNDED', 'PayPal has not sent the money back');
        await page.context().close();
      });
    }
    await step('selling: no console errors or CSP violations', async () => { check(!errors.length, errors.slice(0, 5).join(' | ')); });
  } catch (e) {
    for (const p of contexts.flatMap((c) => c.pages())) await p.screenshot({ path: path.join(out, 'failed-shop.png') }).catch(() => undefined);
    throw e;
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    server.kill();
    await ended; // Windows removes no file that a program has open
    process.off('exit', kill);
    await paypal.stop();
    remove();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { chromium } = await import('playwright-core'), out = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'keelzen-admin-e2e'));
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ executablePath: findChrome(), headless: true }).catch(() => chromium.launch({ headless: true }));
  const step = async (name, fn) => { const t0 = Date.now(); await fn().catch((e) => { console.log(`FAIL ${name}`); throw e; }); console.log(`ok   ${name} (${Date.now() - t0} ms)`); };
  try { await walkSelling({ browser, step, out, port: Number(process.env.E2E_PORT ?? 8791) + 1 }); } catch (e) { console.log(String(e?.stack)); process.exitCode = 1; } finally { await browser.close(); }
}
