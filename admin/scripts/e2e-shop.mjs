// The walk of selling, on a website of its own that has never sold anything, with the practice PayPal (scripts/paypal-practice.mjs). Once on a phone (390 px) and once at a wide screen, the
// seller creates a product, uploads its file while the connection breaks, releases it, sets a launch price with places, puts it on sale and on a page; three visitors go to PayPal and do not pay, one buys and downloads it; and the
// seller finds the order, looks at the three unfinished purchases behind their line and deletes one, while another is paid late; sends the link of the order again, adds a buyer by hand, gives discount codes for a part of the price and for all of it, sees who used them, switches one off, puts the page where buyers get their downloads again into the footer, from where a visitor opens it, switches refunds off and on again, and refunds.
// No command line, and no screen that has to be moved sideways, also in German, Norwegian and Japanese. The website is dark and has a wide logo,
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
  const env = { ...process.env, KEELZEN_DATA: data, PORT: String(port), KEELZEN_IMAGES: 'none', KEELZEN_PAYPAL_URL: paypal.url, KEELZEN_TRUST_PROXY: '127.0.0.1' };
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
    /** `ip`: the address that this visitor comes from. From one the checkout takes ten purchases in ten minutes. */
    const open = async (width, height, ip) => {
      const ctx = await browser.newContext({ viewport: { width, height }, acceptDownloads: true, ...(ip ? { extraHTTPHeaders: { 'x-forwarded-for': ip } } : {}) }), page = await ctx.newPage();
      contexts.push(ctx);
      page.setDefaultTimeout(15_000);
      // One part of the file is stopped on purpose, a purchase that was deleted is asked for again, and neither the website nor the practice PayPal has an icon.
      page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|ERR_CONNECTION/.test(m.text()) && !/\/(?:favicon\.ico|api\/cmd\/orders\.get)$/.test(m.location().url)) errors.push(`${page.url()}: ${m.text()}`); });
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

      const unpaid = ['one', 'two', 'late'].map((x) => `${x}.${id}@example.com`), line = page.locator('.unfinished-l'), rows = page.locator('.inbox-r li'), purchase = page.locator('article.order');
      /** Nothing here has an order number, not even what the server keeps in its place. */
      const noNumber = async (shot) => {
        const text = await page.locator('main').innerText();
        check(!/Order \d|null|undefined|-\d+ ·/.test(text), `${shot} has a number: ${text}`);
        await fits(shot);
      };
      /** Goes to PayPal with this address and pays nothing; the answer is the tab, which stays open there. */
      const goToPayPal = async (email) => {
        const visitor = await open(width, height, `198.51.100.${contexts.length}`);
        await visitor.goto(`${base}/_kz/shop/checkout?product=${id}&lang=en`);
        await visitor.getByLabel('Your email address').fill(email);
        await visitor.getByRole('button', { name: /PayPal/ }).click();
        await visitor.getByRole('button', { name: 'Pay', exact: true }).waitFor();
        return visitor;
      };
      let late;
      await step(`${at} three visitors go to PayPal and do not pay, and the screen without orders leads to them`, async () => {
        await page.goto(`${base}/admin/#/s/demo/orders`);
        await page.getByText('No orders yet').waitFor();
        check(await line.count() === 0, 'there is a line to unfinished purchases, and there are none');
        for (const email of unpaid) {
          late = await goToPayPal(email);
          if (email === unpaid[0]) await late.getByRole('button', { name: 'Cancel and go back' }).click();
          if (email === unpaid[0]) await late.getByText(/No money was taken/i).first().waitFor();
          if (email !== unpaid[2]) await late.context().close();
        }
        await page.reload();
        await page.getByText('No orders yet').waitFor();
        await line.getByText('3 unfinished purchases').waitFor();
        await fits('orders-none');
        await line.click();
        await page.getByRole('heading', { name: 'Unfinished purchases', exact: true }).waitFor();
        await rows.nth(2).waitFor();
        await page.getByRole('link', { name: 'Back', exact: true }).click();
        await page.getByText('No orders yet').waitFor();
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
        check(await rows.count() === 1, `the list has ${await rows.count()} orders, not one`);
        check(/^All\s*1$/.test(await page.locator('.picks button').first().innerText()), 'the list does not count one order');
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

      await step(`${at} a line leads to the three unfinished purchases, which have no number; one is deleted, and one is paid late and is an order then`, async () => {
        await page.goto(`${base}/admin/#/s/demo/orders`);
        await page.reload(); // the search of the step before
        await line.getByText('3 unfinished purchases').click();
        await rows.nth(2).waitFor();
        check(await rows.count() === 3, `there are ${await rows.count()} unfinished purchases, not three`);
        for (const [i, email] of [...unpaid].reverse().entries()) for (const text of [email, name, '$29.00', /goes away /, 'Not paid yet']) await rows.nth(i).getByText(text).first().waitFor();
        await page.getByText(/no money was taken, and these purchases go away by themselves/).waitFor();
        await noNumber('unfinished');
        const entry = (email) => page.locator('.inbox-r a', { hasText: email });
        await entry(unpaid[0]).click();
        await purchase.getByText(unpaid[0]).first().waitFor();
        await purchase.getByText('The buyer went to PayPal and has not paid yet.').waitFor();
        await noNumber('unfinished-one');
        for (const lang of ['de', 'nb', 'ja']) {
          await page.evaluate((x) => localStorage.setItem('kz.lang', x), lang);
          await page.reload();
          await purchase.locator('.order-w').waitFor();
          await fits(`unfinished-one-${lang}`);
          await page.goto(`${base}/admin/#/s/demo/orders/unfinished`);
          await rows.nth(2).waitFor();
          await fits(`unfinished-${lang}`);
          await page.goto(`${base}/admin/#/s/demo/orders`);
          await line.waitFor();
          await fits(`orders-line-${lang}`);
          await line.click();
          await entry(unpaid[0]).click();
          await purchase.locator('.order-w').waitFor();
        }
        await page.evaluate(() => localStorage.setItem('kz.lang', 'en'));
        await page.reload();
        const gone = page.url();
        await button('Delete', purchase).click();
        await dialog.getByText(/Somebody who is still at PayPal cannot pay for it any more, and no money is taken/).waitFor();
        await fits('unfinished-delete');
        await button('Delete', dialog).click();
        await toast(/Unfinished purchase deleted/);
        await closed();
        await rows.nth(1).waitFor();
        await entry(unpaid[0]).waitFor({ state: 'detached' });
        check(await rows.count() === 2, 'the deleted purchase is still in the list');
        await page.goto(gone);
        await page.getByText('This is not there any more').waitFor();
        await fits('unfinished-gone');
        await purchase.locator('a.btn').click();
        await rows.nth(1).waitFor();

        // The tab at PayPal is still open.
        await button('Pay', late).click();
        await late.getByText('Paid. Thank you!').waitFor();
        await late.context().close();
        await page.goto(`${base}/admin/#/s/demo/orders`);
        await page.reload();
        await entry(unpaid[2]).getByText(/^Order \d+ · \$29\.00$/).waitFor();
        await line.getByText('1 unfinished purchase', { exact: true }).waitFor();
        check(await rows.count() === 2 && await entry(unpaid[1]).count() === 0, 'the list has something else than the two orders');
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

      /** What the button has copied. */
      const copy = async (label, within) => {
        await page.evaluate(() => navigator.clipboard.writeText(''));
        await button(label, within).click();
        await toast(/^Copied/);
        return page.evaluate(() => navigator.clipboard.readText());
      };
      const half = `HALF-${width}`, codes = card('Discount codes'), row = (code) => codes.locator('.codes > li', { hasText: code });
      /** What a visitor reads who opens the link of a code. */
      const reads = async (link, text) => {
        const visitor = await open(width, height);
        await visitor.goto(link);
        await visitor.getByText(text).waitFor();
        await fits('code-refused', visitor);
        await visitor.context().close();
      };
      /** Buys with the link of a code; `free`: there is nothing to pay. */
      const buyWith = async (link, email, sum, free) => {
        const visitor = await open(width, height);
        await visitor.goto(link);
        await visitor.getByText(sum, { exact: true }).first().waitFor();
        await visitor.getByLabel('Your email address').fill(email);
        await fits(free ? 'checkout-free' : 'checkout-half', visitor);
        if (free) await button('Get the download', visitor).click();
        else {
          await visitor.getByRole('button', { name: /PayPal/ }).click();
          await visitor.getByRole('button', { name: 'Pay', exact: true }).click();
        }
        await visitor.getByText(free ? 'Done. Thank you!' : 'Paid. Thank you!').waitFor();
        await visitor.locator(`a[href*="${id}.pdf"]`).first().waitFor();
        await visitor.context().close();
      };
      let halfLink, freeCode, freeLink;
      await step(`${at} a code for half of the price and one for all of it are made in the admin, each with a link to copy`, async () => {
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
        await page.goto(`${base}/admin/#/s/demo/products/${id}`);
        await codes.getByText(/With a code somebody pays less or nothing/).waitFor();
        await fits('codes-none');
        await button('New code', codes).click();
        await dialog.getByLabel(/^Code/).fill(half.toLowerCase());
        await dialog.getByLabel(/^Percent off/).fill('50');
        check(await dialog.getByLabel(/^How many orders can have it/).inputValue() === '1', 'a new code does not begin with one use');
        await fits('code-new');
        await button('Create', dialog).click();
        await dialog.getByText('Your code is ready').waitFor();
        check(await copy('Copy the code', dialog) === half, 'the code was not copied');
        halfLink = await copy('Copy the link', dialog);
        await fits('code-made');
        await button('Done', dialog).click();
        await closed();
        await button('New code', codes).click();
        await dialog.getByLabel(/^Percent off/).fill('100');
        await dialog.getByText(/for nothing and without PayPal/).waitFor();
        await dialog.getByLabel(/^How many orders can have it/).fill('2');
        await fits('code-new-free');
        await button('Create', dialog).click();
        await dialog.getByText('Your code is ready').waitFor();
        freeCode = await copy('Copy the code', dialog);
        check(/^[A-Z2-9]{10}$/.test(freeCode), `an empty field made the code "${freeCode}"`);
        await button('Done', dialog).click();
        await closed();
        freeLink = await copy('Copy the link', row(freeCode));
        for (const [link, code] of [[halfLink, half], [freeLink, freeCode]]) check(link.startsWith(base) && new URL(link).searchParams.get('code') === code, `the link of ${code} is ${link}`);
        await fits('codes');
      });

      await step(`${at} visitors buy with both links, and the code for one use is used up then`, async () => {
        await buyWith(halfLink, `half.${id}@example.com`, '$14.50', false);
        await reads(halfLink, 'This discount code is used up.');
        await buyWith(freeLink, `free.${id}@example.com`, '$0', true);
      });

      await step(`${at} both orders stand at their codes, and say what was taken off`, async () => {
        for (const [code, email, sum, off, paid] of [[half, `half.${id}@example.com`, '$14.50', `$29.00, less $14.50 with the code ${half}`, 'Practice PayPal, no real money'], [freeCode, `free.${id}@example.com`, '$0.00', `$29.00, less $29.00 with the code ${freeCode}`, 'Free with a code']]) {
          await page.goto(`${base}/admin/#/s/demo/products/${id}`);
          await page.reload(); // it was open while the visitors bought
          await row(code).getByText(code === half ? /used 1 of 1/ : /used 1 of 2/).waitFor();
          await row(code).getByText(code === half ? 'Used up' : 'Usable', { exact: true }).waitFor();
          await button('Who used it', row(code)).click();
          await dialog.getByText(email).waitFor();
          await fits('code-orders');
          await dialog.getByRole('link', { name: new RegExp(email.replaceAll('.', '\\.')) }).click();
          const order = page.locator('article.order');
          await order.getByText(email).first().waitFor();
          await order.getByText(sum, { exact: true }).waitFor();
          await order.getByText(off).waitFor();
          await order.getByText(paid).waitFor();
          check(await button('Refund', order).count() === (code === half ? 1 : 0), `the order with ${code} has the wrong buttons`);
          await fits(code === half ? 'order-half' : 'order-free');
        }
      });

      await step(`${at} a code that is switched off is refused at the checkout at once`, async () => {
        await page.goto(`${base}/admin/#/s/demo/products/${id}`);
        await row(freeCode).getByRole('switch').click();
        await toast(/The code does not count any more/);
        await reads(freeLink, 'This discount code does not exist, or it does not count here.');
        await row(freeCode).getByText('Off', { exact: true }).waitFor();
      });

      await step(`${at} the codes and an order with one have room in German, Norwegian and Japanese too`, async () => {
        const { orders: [{ id: free }] } = await api('orders.list', { code: freeCode });
        const speak = async (lang) => { await page.evaluate((x) => localStorage.setItem('kz.lang', x), lang); await page.reload(); };
        for (const lang of ['de', 'nb', 'ja']) {
          await page.goto(`${base}/admin/#/s/demo/products/${id}`);
          await speak(lang);
          const list = page.locator('section', { has: page.locator('.codes') }).last();
          await list.locator('.codes > li').nth(1).waitFor();
          await fits(`codes-${lang}`);
          await list.locator('.box-h button').click();
          await dialog.locator('form input').first().waitFor();
          await dialog.locator('input[inputmode=numeric]').first().fill('100');
          await fits(`code-new-${lang}`);
          await dialog.locator('input[inputmode=numeric]').first().fill(''); // what is typed would hold the page
          await page.goto(`${base}/admin/#/s/demo/orders/${free}`);
          await page.reload();
          await page.locator('article.order .order-w').waitFor();
          await fits(`order-free-${lang}`);
        }
        await speak('en');
      });

      await step(`${at} the page where buyers get their downloads again goes into the footer by choosing it, a visitor opens it there, and the order says when the links went out`, async () => {
        const own = card('Get my downloads again'), at = `${base}/my-downloads`, title = 'Get your downloads again', item = 'Get my downloads again';
        await page.goto(`${base}/admin/#/s/demo/products/${id}`);
        await own.getByText(at, { exact: true }).waitFor();
        check(await copy('Copy the address', own) === at, 'the address of the page was not copied');
        await fits('downloads-card');
        const [opened] = await Promise.all([page.context().waitForEvent('page'), own.getByRole('link', { name: 'Open the page' }).click()]);
        await opened.getByRole('heading', { name: title }).waitFor();
        await opened.close();
        await own.getByRole('link', { name: 'Put it into a menu or the footer' }).click();
        await page.getByRole('tab', { name: /^At the foot/, selected: true }).waitFor();
        await button('Add an item').click();
        await page.getByRole('combobox', { name: 'Link' }).last().fill('download');
        await page.getByRole('option', { name: item }).waitFor();
        // Somebody gives the easy address to a page of the website in another tab, and this screen does not hear of it.
        await api('redirects.set', { from: '/my-downloads', to: '/privacy' });
        await page.getByRole('option', { name: item }).click();
        check(await page.getByRole('textbox', { name: 'Label', exact: true }).last().inputValue() === item, 'the item did not take the name of the page');
        check(await page.getByText('No page has this address.').count() === 0, 'the item is said to lead nowhere');
        await fits('downloads-menu');
        await button('Save').click();
        await page.locator('.saver').waitFor({ state: 'detached' });
        await page.locator('.state-n:visible').first().click(); // in the bar, on a phone at the bottom
        const live = page.locator('dialog.panel[open]').getByRole('button', { name: /^Publish \d+ changes?$/ });
        await live.click();
        await live.waitFor({ state: 'detached' });
        const visitor = await open(width, height);
        await visitor.goto(base);
        await visitor.locator('footer').getByRole('link', { name: item }).click();
        await visitor.getByRole('heading', { name: title }).waitFor();
        await visitor.getByLabel('Your email address').fill(buyer);
        await fits('downloads-page', visitor);
        await button('Send me the links', visitor).click();
        await visitor.getByText('Look at your emails').waitFor();
        await visitor.goto(at);
        check(new URL(visitor.url()).pathname === '/privacy', `the easy address leads to ${visitor.url()}, not to the page that has it`);
        await visitor.context().close();
        await api('redirects.delete', { from: '/my-downloads' });
        // Typed with a language, the easy address leads to the form in that one, whatever the page and the browser are in.
        await api('site.update', { patch: { locales: ['en', 'de'] } });
        await page.goto(`${base}/admin/#/s/demo/menus/footer`);
        await page.reload();
        await page.locator('[data-row]').first().waitFor();
        await button('Add an item').click();
        await page.getByRole('combobox', { name: 'Link' }).last().fill('/my-downloads?lang=de');
        await page.getByRole('option', { name: '/my-downloads?lang=de' }).click();
        await page.getByRole('textbox', { name: 'Label', exact: true }).last().fill('Auf Deutsch');
        await button('Save').click();
        await page.locator('.saver').waitFor({ state: 'detached' });
        await api('publish');
        const reader = await open(width, height);
        await reader.goto(base);
        await reader.locator('footer').getByRole('link', { name: 'Auf Deutsch' }).click();
        await reader.waitForURL('**/shop/downloads**');
        check(await reader.evaluate(() => document.documentElement.lang) === 'de', `the link with a language opens ${reader.url()} in another one`);
        await reader.context().close();
        await api('site.update', { patch: { locales: ['en'] } });
        await api('publish');
        const { orders: [{ id: bought }] } = await api('orders.list', { q: buyer });
        for (let i = 0; i < 100 && (await api('orders.get', { id: bought })).emails.links?.status !== 'sent'; i++) await new Promise((r) => setTimeout(r, 100));
        // Nothing stands out at the side, also where there is much room.
        for (const wide of phone ? [width] : [width, 1920]) {
          await page.setViewportSize({ width: wide, height });
          for (const [shot, to, there] of [['order', `orders/${bought}`, page.locator('article.order dt', { hasText: 'Links that the buyer asked for' })], ['products', `products/${id}`, own.getByText(at, { exact: true })], ['menus', 'menus/footer', page.locator('[data-row]').first()]]) {
            await page.goto(`${base}/admin/#/s/demo/${to}`);
            await page.reload();
            await there.waitFor();
            await fits(`downloads-${shot}-at-${wide}`);
          }
        }
        await page.setViewportSize({ width, height });
        // The next width begins without a footer of its own too.
        await api('menus.delete', { name: 'footer' });
        await api('publish');
      });

      await step(`${at} refunds are switched off in the settings, a visitor reads it at the checkout at once, and an order of a test can still be refunded`, async () => {
        const { orders: [{ id: bought }] } = await api('orders.list', { q: buyer }), FINAL = 'All sales are final. No refunds.';
        const turn = async (on) => {
          await page.goto(`${base}/admin/#/s/demo/settings/sell`);
          const box = card('Sell a download'), lever = box.getByRole('switch');
          await lever.waitFor();
          check(await lever.isChecked() !== on, `the switch for refunds is ${on ? 'on' : 'off'} already`);
          await lever.click();
          await box.getByText(on ? /^Refunds are on/ : /^Refunds are off/).waitFor();
          await box.getByText('The switch counts at once, without publishing.').waitFor();
          check(await page.locator('.saver').count() === 0, 'the switch for refunds waits for the button that saves');
        };
        const atCheckout = async (shot) => {
          const visitor = await open(width, height);
          await visitor.goto(`${base}/_kz/shop/checkout?product=${id}&lang=en`);
          await visitor.getByRole('button', { name: /PayPal/ }).waitFor();
          if (shot) await fits(shot, visitor);
          const n = await visitor.getByText(FINAL, { exact: true }).count();
          await visitor.context().close();
          return n;
        };
        check(await atCheckout() === 0, 'the checkout says that sales are final before anybody has said so');
        await turn(false);
        await fits('refunds-off');
        check(await atCheckout('checkout-final') === 1, 'the checkout does not say that sales are final');
        await page.goto(`${base}/admin/#/s/demo/orders/${bought}`);
        const order = page.locator('article.order');
        await order.getByText('This order can still be refunded, because it is a test.').waitFor();
        await button('Refund', order).waitFor();
        await fits('order-refunds-off');
        await turn(true);
        check(await atCheckout() === 0, 'the checkout still says that sales are final');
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
        // The next width begins without orders too.
        for (const input of [{}, { unfinished: true }]) for (const x of (await api('orders.list', { ...input, limit: 500 })).orders) await api('orders.delete', { id: x.id, number: x.number ?? undefined });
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
