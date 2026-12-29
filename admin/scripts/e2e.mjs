// Admin smoke test: starts a Keelzen server on a temp data dir, signs in with a token, creates a page and a section,
// edits the section as HTML and as texts, leaves forms with typed text, creates what the server refuses, saves settings that somebody
// else changed, publishes, checks the live page, sets up the blog, types on right after dialogs while the page is busy, marks words of a
// long article with the mouse, writes an article without HTML, undoes a change, rolls back and restores the draft, changes the opening
// hours with the keyboard, connects an app on the approval page without JavaScript and ends its access, signs in
// as a person for every website at two addresses, and takes screenshots at 1440 and 390 px, of the tables also at the widths of a tablet (failed.png:
// the moment when a step failed). It measures every screen at 1440, 1920 and 2560 px, at five sizes whether something lies over the field that a refused
// save marked, and in every language the names in the search and, on a phone, the screens that say what waits for a publish while much does. Then it sells
// something on a second website (e2e-shop.mjs, which also runs alone).
// Usage: node admin/scripts/e2e.mjs [outDir] [chromium|webkit]   (needs a built admin: npm run build:admin; Chromium from Playwright,
// or set CHROME_PATH). With webkit, the engine of Safari, only the steps of the article editor run; Playwright brings it with
// npx playwright-core install webkit. Exits non-zero on the first failed step. E2E_SLOW=6 slows the browser six times (Chromium) and
// lets every answer of the server come 0.25 s late, as on the small machine of a git host: a step that reads the screen before it is drawn
// again fails here, not after the release.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { chromium, webkit } from 'playwright-core';
import { findChrome, testPng } from '../../scripts/smoke.mjs';
import { tempFolder } from '../../tests/temp.mjs';
import { walkSelling } from './e2e-shop.mjs';

const root = path.resolve(import.meta.dirname, '..', '..');
const out = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'keelzen-admin-e2e'));
fs.mkdirSync(out, { recursive: true });
const engine = { chromium, webkit }[process.argv[3] ?? 'chromium'];
if (!engine) throw new Error(`There is no browser ${process.argv[3]}: chromium or webkit.`);
// Before the data folder: without a browser there is nothing to clean up.
const browser = await engine.launch({ executablePath: engine === chromium ? findChrome() : undefined, headless: true }).catch(() => engine.launch({ headless: true }));
const { dir: data, remove } = tempFolder('keelzen-e2e-data');
process.on('exit', remove);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1));
const port = Number(process.env.E2E_PORT ?? 8791);
const base = `http://127.0.0.1:${port}`;
// Prefer the compiled server (lighter on memory); fall back to running the sources through tsx.
const builtCli = path.join(root, 'dist', 'entry', 'cli.js');
const cli = fs.existsSync(builtCli) ? [builtCli] : [path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'src/entry/cli.ts'];
const env = { ...process.env, KEELZEN_DATA: data, PORT: String(port), KEELZEN_IMAGES: 'none' };
for (const k of Object.keys(env)) if (k.startsWith('CLOUDFLARE_')) delete env[k]; // never touch a real Cloudflare account
const results = [];
const step = async (name, fn) => {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t0 });
    console.log(`ok   ${name} (${Date.now() - t0} ms)`);
  } catch (e) {
    results.push({ name, ok: false, error: String(e?.message ?? e) });
    console.log(`FAIL ${name}: ${e?.message ?? e}`);
    throw e;
  }
};
/** In WebKit only the article editor is driven: there the engine places the cursor, marks words and scrolls in its own way. */
const inChromium = engine === chromium ? step : async () => undefined;

if (!fs.existsSync(path.join(root, 'admin', 'dist', 'index.html'))) throw new Error('admin/dist is missing: run npm run build:admin first.');

// 1. Instance with one site and an admin token.
const init = spawnSync(process.execPath, [...cli, 'init', '--site', 'demo', '--name', 'Demo Nails', '--locales', 'en,vi', '--preset', 'luxe'], { cwd: root, env, encoding: 'utf8' });
if (init.status !== 0) throw new Error('init failed: ' + init.stderr);
const token = JSON.parse(init.stdout.slice(init.stdout.indexOf('{'))).adminToken;

// 2. Server.
const server = spawn(process.execPath, [...cli, 'serve', '--port', String(port), '--host', '127.0.0.1'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));
const ended = new Promise((r) => { server.once('exit', r); });
process.prependListener('exit', () => server.kill()); // before its data goes
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(base + '/healthz')).ok) break; } catch { /* not yet */ }
  await new Promise((r) => setTimeout(r, 150));
}

const consoleErrors = [];
let failed = false;
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  if (process.env.E2E_SLOW && engine === chromium) {
    await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.E2E_SLOW) });
    await ctx.route('**/api/cmd/**', async (r) => { await new Promise((x) => setTimeout(x, 250)); await r.continue().catch(() => undefined); });
  }
  let shooting = false; // in WebKit, Playwright adds a stylesheet of its own for each picture, which the CSP of the admin refuses
  page.on('console', (m) => { if (m.type() === 'error' && !(shooting && /apply a stylesheet/.test(m.text()))) consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
  const shot = async (name) => {
    shooting = true;
    await page.screenshot({ path: path.join(out, name + '.png'), fullPage: true });
    shooting = false;
  };
  const toast = (re) => page.locator('.toast', { hasText: re }).first().waitFor({ timeout: 10000 });
  /** Nothing typed is left to save, on an article as well as on a page; a message from an earlier save does not count. */
  const saved = async () => {
    await page.locator('.write-s.un').waitFor({ state: 'detached', timeout: 10000 });
    await page.getByText(/changes? (is|are) not saved/).waitFor({ state: 'detached', timeout: 10000 });
  };
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  /** Messages, the bar that saves and dialogs slide in from 24 pixels lower: waits until each stands where it stays, and says which one never does. */
  const atRest = async (on = page) => {
    const moving = await on.evaluate(async () => {
      const slides = () => [...document.querySelectorAll('.toast,.saver,dialog')].flatMap((el) => el.getAnimations().filter((a) => a.playState !== 'finished').map((a) => `${el.className || el.localName} (${a.animationName ?? a.transitionProperty})`));
      const end = performance.now() + 5000;
      do await new Promise(requestAnimationFrame); while (slides().length && performance.now() < end);
      return slides();
    });
    check(!moving.length, `still moving after 5 seconds: ${moving.join(', ')}`);
  };
  const apiCall = async (name, input = {}) => {
    const r = await fetch(`${base}/api/cmd/${name}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-keelzen-site': 'demo' }, body: JSON.stringify(input) });
    const j = await r.json();
    if (!j.ok) throw new Error(`${name}: ${JSON.stringify(j.error)}`);
    return j.data;
  };
  const dialog = page.locator('dialog[open]');
  const panel = page.locator('dialog.panel[open]');
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  /** The picture of a page beside its texts; it has no scripts, so it lies in the document as it is. */
  const look = page.frameLocator('iframe[title="How the page looks"]');
  const goLive = panel.getByRole('button', { name: /^Publish \d+ changes?$/ });
  const toMenu = (name) => page.locator('nav.m').getByRole('link', { name, exact: true }).click();
  /** Opens the panel of changes from the bar, and waits for its list. */
  const openPanel = async () => {
    await page.locator('.bar .state-n').click();
    await panel.locator('.ch').first().waitFor({ timeout: 15000 });
  };
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
  const closePanel = () => button('Close', panel.locator('header').first()).click(); // a message in the panel has a Close of its own
  const live = async (at) => {
    const r = await fetch(base + at);
    check(r.status === 200, `GET ${at} -> ${r.status}`);
    return r.text();
  };

  await step('login screen renders', async () => {
    await page.goto(base + '/admin/');
    await page.getByRole('heading', { name: 'Sign in to the admin' }).waitFor();
    await shot('01-login-1440');
  });
  await step('sign in with the admin token', async () => {
    await page.getByPlaceholder('kz_…').fill(token);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(/#\/s\/demo$/); // the only site there is
  });
  await step('a new site opens with its first steps', async () => {
    await page.getByText('A few steps, and visitors can come.').waitFor();
    await page.getByText('0 of').or(page.getByText('1 of')).first().waitFor();
    await shot('03-home-new-1440');
  });
  await inChromium('before the first publish visitors and search engines see only that the website is not published', async () => {
    for (const at of ['/', '/services']) {
      const r = await fetch(base + at);
      const html = await r.text();
      check(r.status === 503 && r.headers.get('x-robots-tag') === 'noindex' && html.includes('This website is not published yet') && !html.includes('Demo Nails'), `GET ${at} -> ${r.status} ${html}`);
    }
    check((await fetch(base + '/sitemap.xml')).status === 404, 'there is a sitemap');
    check((await apiCall('preview.render', { path: '/' })).html.includes('Demo Nails'), 'the preview does not show the draft');
    const visitor = await browser.newPage();
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await visitor.setViewportSize({ width, height });
      await visitor.goto(base);
      await visitor.screenshot({ path: path.join(out, `03b-not-published-${width}.png`) });
    }
    await visitor.close();
  });
  if (engine === webkit) {
    await step('agent makes a page and publishes it (API)', async () => {
      await apiCall('pages.create', { slug: 'services', title: 'Services', status: 'published' });
      await apiCall('publish', { message: 'Add services page' });
    });
  }
  await inChromium('create a page', async () => {
    await toMenu('Pages');
    await button('New page').click();
    await dialog.waitFor();
    await page.keyboard.type('Services'); // the title has the focus
    check((await dialog.getByLabel('Title', { exact: true }).inputValue()) === 'Services', 'the typed title is not in its field');
    await dialog.getByRole('switch').click();
    await button('Create', dialog).click();
    await page.getByRole('heading', { name: 'Services', level: 1 }).waitFor();
    await toast(/Page created/);
    await tab('Page details').click();
    await page.getByLabel(/^Description/).fill('Manicures, pedicures and nail art in a bright, relaxing salon. Book online in a minute.');
    await page.keyboard.press('Control+S');
    await saved();
    await tab('Sections').click();
  });
  await inChromium('add a section and edit its HTML in CodeMirror', async () => {
    await button('Add section').click();
    await button('Text', dialog).click();
    await page.locator('.fg').first().waitFor({ timeout: 15000 }); // the texts come first
    await tab('HTML').click();
    await page.locator('.cm-content').waitFor({ timeout: 15000 });
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+A');
    await page.keyboard.insertText('<section data-kz-section="services-1" class="kz-section">\n  <div class="kz-container kz-stack">\n    <h1>Our nail services</h1>\n    <p>Gel manicures, spa pedicures and nail art by <strong>friendly</strong>  technicians.</p>\n    <!-- a note -->\n    <a  class=\'kz-btn\' href="/services" >Book now</a>\n  </div>\n</section>\n');
    await page.keyboard.press('Control+S');
    await saved();
    await look.locator('h1', { hasText: 'Our nail services' }).waitFor({ timeout: 10000 });
    await shot('04-section-editor-1440');
    // The menu stays where it is, also at the end of a long page.
    const [top, below] = await page.evaluate(() => { scrollTo(0, 1e6); const r = document.querySelector('.menu').getBoundingClientRect(); scrollTo(0, 0); return [r.top, r.bottom - innerHeight]; });
    check(Math.abs(top) <= 1 && Math.abs(below) <= 1, `the menu is ${top} px from the top and ${below} px from the end of the window`);
  });
  await inChromium('unsafe HTML is rejected in the words of the reader, with the particulars behind a button', async () => {
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText('<script>alert(1)</script>');
    await page.keyboard.press('Control+S');
    await page.locator('.note.bad').waitFor();
    await page.locator('.note.bad', { hasText: 'Take it out and save again.' }).waitFor();
    await page.locator('.note.bad summary', { hasText: 'Details for support' }).click();
    await page.locator('.note.bad', { hasText: '<script>' }).waitFor();
    await button('Discard').click();
    await button('Discard', dialog).click();
    await saved();
  });
  await inChromium('edit a heading and a button in the text view; the rest of the markup keeps every byte', async () => {
    const before = (await apiCall('sections.get', { id: 'services-1' })).html;
    await tab('Text').click();
    await page.getByRole('textbox', { name: 'Heading', exact: true }).fill('Nail services & prices');
    await page.getByRole('textbox', { name: 'Button', exact: true }).fill('Book a visit');
    await page.getByLabel('Link address').fill('example.com/book');
    await page.keyboard.press('Control+S');
    await saved();
    await look.locator('h1', { hasText: 'Nail services & prices' }).waitFor({ timeout: 10000 });
    const after = (await apiCall('sections.get', { id: 'services-1' })).html;
    const want = before.replace('Our nail services', 'Nail services &amp; prices').replace('Book now', 'Book a visit').replace('href="/services"', 'href="https://example.com/book"');
    check(want !== before && after === want, `the section is now ${after}`);
    await shot('04b-section-text-1440');
  });
  await inChromium('leaving with unsaved text asks first', async () => {
    const field = page.getByRole('textbox', { name: 'Heading', exact: true });
    await field.fill('Half a thought');
    await toMenu('Pictures & files');
    await button('Cancel', dialog).click();
    check((await field.inputValue()) === 'Half a thought', 'the text is gone');
    // The page and its sections are one form: between them nobody is asked, and the text stays.
    const [list, one] = ['#/s/demo/pages/services', page.url().split('/admin/')[1]];
    const unsaved = page.getByText('1 change is not saved');
    await page.goBack();
    await field.waitFor({ state: 'detached' });
    await unsaved.waitFor();
    check(page.url().endsWith(list), `Back opened ${page.url()}`);
    // Back out of the page asks at once, however often somebody stayed; staying leaves the address and the way back as they were.
    for (let i = 0; i < 2; i++) {
      await page.goBack();
      await button('Cancel', dialog).click();
      await dialog.waitFor({ state: 'detached' });
      check(page.url().endsWith(list) && await unsaved.isVisible(), `after Back and Cancel the address is ${page.url()}`);
    }
    // Cancel in the moment the question comes, and Back again at once, faster than a hand: each press asks.
    const asked = await page.evaluate(async () => {
      const open = () => document.querySelector('dialog[open]');
      let last = null;
      for (let n = 0; n < 5; n++) {
        const next = new Promise((done) => {
          new MutationObserver((_, seen) => { if (open() && open() !== last) { seen.disconnect(); done(open()); } }).observe(document.body, { subtree: true, childList: true, attributeFilter: ['open'] });
          setTimeout(done, 5000);
        });
        history.back();
        last = await next;
        if (!last) return n;
        if (n < 4) [...last.querySelectorAll('button')].find((b) => b.textContent === 'Cancel').click();
      }
      return 5;
    });
    check(asked === 5, `Back asked ${asked} times and then no more`);
    await button('Cancel', dialog).click();
    await dialog.waitFor({ state: 'detached' });
    check(page.url().endsWith(list) && await unsaved.isVisible(), `after five times Cancel and Back the address is ${page.url()}`);
    // And then Back with Leave opens the screen from before, and Forward this one again, without the text.
    const number = () => page.evaluate(() => history.state.step);
    const n = await number();
    await page.goBack();
    await button('Leave', dialog).click();
    await unsaved.waitFor({ state: 'detached' });
    check(page.url().endsWith('#/s/demo/pages') && (await number()) === n - 1, `Back and Leave opened ${page.url()} (step ${await number()} after ${n}), not the list`);
    await page.goForward();
    await page.getByRole('heading', { name: 'Services', level: 1 }).waitFor();
    check((await unsaved.count()) === 0, 'the text is still there');
    await page.goForward();
    await field.waitFor();
    check(page.url().endsWith(one) && (await field.inputValue()) === 'Nail services & prices', `Forward opened ${page.url()}`);
    await field.fill('Half a thought');
    // Back after Leave, before the next screen has loaded: the text is still there, so it is asked about again.
    let load;
    const held = new Promise((r) => { load = r; });
    await page.route('**/assets/Media-*.js', async (r) => { await held; await r.continue(); });
    await toMenu('Pictures & files');
    await button('Leave', dialog).click();
    await field.waitFor({ state: 'hidden' });
    await page.goBack();
    await field.waitFor();
    check((await field.inputValue()) === 'Half a thought', 'the text went before the next screen came');
    await toMenu('Pictures & files');
    await button('Leave', dialog).click();
    load();
    await page.getByRole('heading', { name: 'Pictures & files', exact: true }).waitFor();
    await page.unroute('**/assets/Media-*.js');
  });
  const leave = page.getByText('Leave without saving? Your changes will be lost.');
  const focused = (control) => control.evaluate((x) => x === document.activeElement);
  /** Goes somewhere else, stays when asked, and goes there again. */
  const asks = async (field, text, go) => {
    await field.fill(text);
    await go();
    await leave.waitFor();
    check(await focused(button('Cancel', dialog.last())), 'the focus is not on Cancel');
    await button('Cancel', dialog.last()).click();
    await leave.waitFor({ state: 'detached' });
    check((await field.inputValue()) === text, `"${text}" is gone`);
    await go();
    await button('Leave', dialog).click();
    await field.waitFor({ state: 'detached' });
  };
  /** The line in the main language; the settings write each language for itself. */
  const tagline = async () => { const x = (await apiCall('site.get')).settings.tagline; return typeof x === 'string' ? x : x?.en; };
  await inChromium('page settings, SEO and site settings ask before typed text is lost', async () => {
    await toMenu('Pages');
    await page.getByRole('link', { name: 'Services', exact: true }).click();
    await tab('Page details').click();
    await asks(page.getByLabel(/^Another title for Google/), 'Half a title', () => page.goBack());
    await toMenu('Search engines');
    await asks(page.getByLabel('Title in search results: Services'), 'Half a title', () => toMenu('Pictures & files'));
    await toMenu('Settings');
    await asks(page.getByLabel(/^Tagline/), 'Half a tagline', () => toMenu('Pictures & files'));
    // A saved form does not ask.
    await toMenu('Settings');
    await page.getByLabel(/^Tagline/).fill('Nails and more');
    await page.locator('.toast', { hasText: 'Saved' }).first().waitFor({ state: 'detached' }); // the message of an earlier save
    await button('Save').click();
    await toast(/Saved/);
    await toMenu('Pictures & files');
    await page.getByRole('heading', { name: 'Pictures & files', exact: true }).waitFor();
    check((await tagline()) === 'Nails and more', 'the tagline was not saved');
  });
  await inChromium('a screen from the side menu starts at its top, and Back leads to the screen before', async () => {
    await page.setViewportSize({ width: 1440, height: 700 });
    await toMenu('Design');
    await page.getByText('Fonts of this site').waitFor();
    await page.evaluate(() => scrollTo(0, 1e6));
    check((await page.evaluate(() => scrollY)) > 300, 'the page is too short for this step');
    await toMenu('Settings'); // it was open before, so it stands there at once, as long as it is
    await page.getByLabel(/^Tagline/).waitFor();
    const y = await page.evaluate(() => scrollY);
    check(y === 0, `the screen starts at ${y} px`);
    await page.goBack();
    await page.getByText('Fonts of this site').waitFor();
    await page.goForward();
    await page.getByLabel(/^Tagline/).waitFor();
    await page.setViewportSize({ width: 1440, height: 900 });
  });
  await inChromium('moving a section keeps the typed title and SEO text of the page', async () => {
    const { id } = await apiCall('sections.create', { page: 'services', html: '<section><h2>Second</h2></section>' });
    await page.goto(`${base}/admin/#/s/demo/pages/services`);
    await tab('Page details').click();
    const [title, found] = [page.getByLabel('Title', { exact: true }), page.getByLabel(/^Another title for Google/)];
    await title.fill('Our services');
    await found.fill('Nail services in town');
    await tab('Sections').click();
    await button('Move “Nail services & prices”').press('ArrowDown');
    await page.locator('.secs li:first-child', { hasText: 'Second' }).waitFor();
    await tab('Page details').click();
    const typed = [await title.inputValue(), await found.inputValue()];
    check(typed.join('|') === 'Our services|Nail services in town', `the form says ${typed}`);
    await shot('04c-page-moved-1440');
    await page.keyboard.press('Control+S');
    await saved();
    const now = await apiCall('pages.get', { id: 'services' });
    check(now.title === 'Our services' && now.seo.title === 'Nail services in town' && now.sections[0] === id, JSON.stringify(now));
    await apiCall('sections.delete', { id });
    await apiCall('pages.update', { id: 'services', title: 'Services', seo: { title: null } });
  });
  await inChromium('the form of an entry asks before typed text is lost, and has a date', async () => {
    await apiCall('types.set', { id: 'team', def: { name: 'Team', fields: [{ name: 'photo', label: 'Photo', type: 'image' }] } });
    await page.goto(`${base}/admin/#/s/demo/items/team`);
    const title = dialog.getByLabel('Name', { exact: true });
    const typed = async () => { await button('New entry').click(); await title.waitFor(); await page.keyboard.type('Robin'); };
    await typed();
    // Esc in the picture chooser closes only the chooser.
    await button('Choose picture: Photo').click();
    await dialog.getByText('Choose a picture').waitFor();
    await page.keyboard.press('Escape');
    await dialog.getByText('Choose a picture').waitFor({ state: 'detached' });
    check((await title.inputValue()) === 'Robin', 'the entry was closed with the picture chooser');
    // Esc asks, also when it is pressed again and again: the browser then closes a dialog without asking the page.
    await title.focus();
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Escape');
      await leave.waitFor();
      await page.keyboard.press('Escape');
      await leave.waitFor({ state: 'detached' });
      check(await title.isVisible(), `the form is gone after Esc number ${2 * i + 2}`);
    }
    check((await title.inputValue()) === 'Robin', 'the typed text is gone');
    await title.focus();
    await button('Cancel', dialog).click();
    await leave.waitFor();
    await shot('04d-entry-asks-1440');
    await button('Leave', dialog).click();
    await title.waitFor({ state: 'detached' });
    await typed();
    await dialog.getByText('Place, date and address').click();
    await dialog.getByLabel(/^Date/).fill('2027-03-04');
    await button('Save', dialog).click();
    await title.waitFor({ state: 'detached' });
    const { entries } = await apiCall('entries.list', { type: 'team' });
    check(entries.length === 1 && entries[0].date === '2027-03-04', JSON.stringify(entries));
    await apiCall('entries.delete', { id: entries[0].id });
    await apiCall('types.delete', { id: 'team' });
    await page.reload();
  });
  await inChromium('what a dialog cannot create is said inside it, at the field, in words for a person', async () => {
    await apiCall('types.set', { id: 'team', def: { name: 'Team', fields: [], url: '/team/{slug}' } });
    const robin = await apiCall('entries.create', { type: 'team', title: 'Robin', slug: 'robin' });
    const translated = await apiCall('pages.create', { slug: 'dich-vu', locale: 'vi', title: 'Dịch vụ của tiệm' });
    const input = (label) => dialog.first().locator('.field', { hasText: new RegExp(`^${label}`) }).locator('input');
    const CASES = [
      ['page', 's/demo/pages', () => button('New page').click(), { Title: 'What we do', Address: 'services' }, 'Create', 'The page “Services” has this address already.'],
      ['server', 's/demo/pages', () => button('New page').click(), { Title: 'For the staff', Address: 'admin' }, 'Create', 'Keelzen uses this address itself.'],
      ['translation', 's/demo/pages', () => button('“Services” in Vietnamese').click(), { Title: 'Dịch vụ', Address: 'dich-vu' }, 'Translate', 'The page “Dịch vụ của tiệm” has this address already.'],
      ['entry', 's/demo/items/team', async () => { await button('New entry').click(); await dialog.getByText('Place, date and address').click(); }, { Name: 'Another Robin', Address: 'robin' }, 'Save', 'The entry “Robin” has this address already.'],
      ['site', 'sites', () => button('New site').click(), { Name: 'Another shop', 'Site id': 'demo' }, 'Create', 'Another site has this id already.'],
      ['domain', 'sites', () => page.getByRole('button', { name: 'Domain' }).first().click(), { Domain: 'not a domain' }, 'Add', 'This is not a domain.'],
    ];
    for (const [width, height] of [[390, 844], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      for (const [name, hash, open, fill, send, says] of CASES) {
        await page.goto(`${base}/admin/#/${hash}`);
        await open();
        for (const [label, text] of Object.entries(fill)) await input(label).fill(text);
        await button(send, dialog).click();
        await dialog.locator('.field.has-err', { hasText: says }).waitFor({ timeout: 10000 });
        const field = input(Object.keys(fill).at(-1));
        check(await focused(field), `${name}: the focus is not in the field`);
        check((await page.locator('.toast.bad').count()) === 0, `${name}: the message is behind the dialog too`);
        const [right, wide] = await dialog.evaluate((d) => [d.getBoundingClientRect().right, d.scrollWidth - d.clientWidth]);
        check(right <= width && wide <= 0, `${name}: the dialog is too wide at ${width}`);
        await shot(`04e-refused-${name}-${width}`);
        // A question whose yes loses the typed text starts on Cancel.
        await button('Cancel', dialog).click();
        await leave.waitFor();
        check(await focused(button('Cancel', dialog.last())), `${name}: the question does not start on Cancel`);
        if (name === 'page') await shot(`04f-question-${width}`);
        await button('Leave', dialog).click();
        await leave.waitFor({ state: 'detached' });
      }
    }
    await apiCall('pages.delete', { id: translated.id });
    await apiCall('entries.delete', { id: robin.id });
    await apiCall('types.delete', { id: 'team' });
    await page.goto(`${base}/admin/#/s/demo/settings`);
    await page.reload();
  });
  await inChromium('saving the settings asks before it overwrites what somebody else saved, and says who; another setting of theirs stays without a question', async () => {
    const asked = dialog.getByText(/ changed the settings on .+, after you opened them/);
    for (const [width, height] of [[390, 844], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      const [mine, theirs] = [`Mine at ${width}`, `Theirs at ${width}`];
      await page.getByLabel(/^Tagline/).fill(mine);
      await apiCall('site.update', { patch: { tagline: theirs } });
      await button('Save').click();
      await asked.waitFor();
      check(await focused(button('Cancel', dialog)), 'the question does not start on Cancel');
      await shot(`04g-settings-ask-${width}`);
      await button('Cancel', dialog).click();
      check((await tagline()) === theirs, 'it was saved without asking');
      check((await page.getByLabel(/^Tagline/).inputValue()) === mine, 'the typed text is gone');
      await button('Save').click();
      await button('Overwrite', dialog).click();
      for (let i = 0; (await tagline()) !== mine; i++) {
        check(i < 50, 'it was not saved');
        await page.waitForTimeout(100);
      }
    }
    const { currency = null } = (await apiCall('site.get')).settings, money = page.getByLabel(/^Currency/);
    await page.getByLabel(/^Tagline/).fill('Mine beside theirs');
    await apiCall('site.update', { patch: { currency: 'CHF' } });
    await button('Save').click();
    for (let i = 0; (await money.inputValue()) !== 'CHF'; i++) {
      check(!(await dialog.count()) && i < 50, 'it asks, or does not show what they saved');
      await page.waitForTimeout(100);
    }
    check((await tagline()) === 'Mine beside theirs' && (await apiCall('site.get')).settings.currency === 'CHF', 'one of the two is not stored');
    await apiCall('site.update', { patch: { currency } });
  });
  await inChromium('agent adds a contact form (API)', async () => {
    await apiCall('forms.set', { id: 'contact', fields: [{ name: 'name', label: 'Name', type: 'text', required: true }, { name: 'phone', label: 'Phone', type: 'tel', required: true }, { name: 'message', label: 'Message', type: 'textarea' }] });
  });
  await inChromium('publish the draft from the panel of changes', async () => {
    const note = async () => { await button('Add a note for the history', panel).click(); await page.keyboard.type('Add services page'); };
    await openPanel();
    await panel.locator('.ch', { hasText: 'Services' }).first().waitFor();
    await note();
    // Somebody else saves while the list is on the screen: it is shown before it can go live.
    await apiCall('pages.create', { slug: 'later', title: 'Saved later' });
    await goLive.click();
    await panel.locator('.ch', { hasText: 'just saved' }).getByText('Saved later').waitFor();
    check((await fetch(base + '/later')).status === 503, 'a change that nobody saw is live');
    await shot('05a-publish-again-1440');
    await apiCall('pages.delete', { id: 'later' });
    await page.reload();
    await openPanel();
    await note();
    await goLive.click();
    await panel.getByText('Your changes are live').waitFor();
    await shot('05-publish-1440');
    await closePanel();
    const { snapshots } = await apiCall('history.list', {});
    check(snapshots.length === 1 && snapshots[0].message === 'Add services page', JSON.stringify(snapshots));
  });
  await inChromium('the copy at Cloudflare stands in the settings and says what is missing (no credentials here)', async () => {
    await page.goto(`${base}/admin/#/s/demo/settings/cloudflare`);
    await button('Check account').click();
    await page.getByText('Account checks').waitFor({ timeout: 15000 });
    await page.locator('main li', { hasText: 'Access to the account' }).first().waitFor();
    await shot('05c-cloudflare-1440');
  });
  await inChromium('live site serves the new page', async () => {
    const r = await fetch(base + '/services');
    const html = await r.text();
    if (r.status !== 200 || !html.includes('Nail services &amp; prices') || !html.includes('Book a visit')) throw new Error(`GET /services -> ${r.status}`);
  });
  await inChromium('a visitor lead shows up and its status can be changed', async () => {
    const r = await fetch(base + '/_kz/lead', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ form: 'contact', name: 'Ann Lee', phone: '+15555550100', message: 'Gel manicure on Saturday?' }) });
    const j = await r.json();
    if (!j.ok) throw new Error('lead rejected: ' + JSON.stringify(j));
    await toMenu('Requests');
    await page.locator('.inbox-r').getByText('Ann Lee').waitFor();
    await page.locator('.req blockquote', { hasText: 'Gel manicure' }).waitFor();
    await page.locator('.track').getByRole('button', { name: 'Contacted' }).click();
    for (let i = 0; i < 40; i++) {
      if ((await apiCall('leads.list', { status: 'contacted', limit: 1 })).total === 1) break;
      if (i === 39) throw new Error('status did not change');
      await page.waitForTimeout(100);
    }
    await shot('05b-leads-1440');
  });
  await inChromium('email about requests: a warning while nobody is told, then settings, and a test that fails and one that works', async () => {
    const card = page.locator('.box', { hasText: 'Email about new requests' });
    /** Pictures of this state at both widths; nothing is wider than the phone. */
    const both = async (name) => {
      await shot(`${name}-1440`);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(400); // the menu slides away
      const wide = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('dialog[open], main .box')].filter((el) => el.getBoundingClientRect().right > 391 || (!el.querySelector('table') && el.scrollWidth > el.clientWidth + 1)).map((el) => el.className || el.localName));
      check(!wide.length, `${name}: ${wide.join(', ')} is wider than the phone`);
      await shot(`${name}-390`);
      await page.setViewportSize({ width: 1440, height: 900 });
    };
    const { id } = await apiCall('sections.create', { page: 'services', html: '<section class="kz-section"><div class="kz-container"><kz-form name="contact"></kz-form></div></section>' });
    await toMenu('Forms');
    await card.getByText('Nobody gets an email when somebody sends: Contact form.').waitFor();
    await both('05d-email-off');
    await card.getByRole('button', { name: 'Set up email' }).click();
    await dialog.getByLabel('Sent through').selectOption('webhook');
    await dialog.getByLabel('Who gets it').fill('owner@example.com');
    await dialog.getByLabel('Webhook address').fill('https://hooks.invalid/requests'); // ".invalid" never exists: the test fails without the internet
    await both('05e-email-settings');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await card.getByText('On', { exact: true }).waitFor();
    await both('05f-email-on');
    await card.getByRole('button', { name: 'Send a test' }).click();
    await card.getByText('Test not sent').waitFor();
    check(!(await page.content()).includes('hooks.invalid'), 'the stored webhook address is shown again');
    await both('05g-email-failed');
    await apiCall('notifications.set', { provider: 'log' });
    await page.reload();
    await card.getByRole('button', { name: 'Send a test' }).click();
    await page.getByText('Test written to the server log').waitFor();
    await apiCall('sections.delete', { id });
    await page.reload();
  });
  await inChromium('design, media, agents screens render', async () => {
    for (const [nav, marker, file] of [['Design', 'How well each text reads', '06-design-1440'], ['Pictures & files', 'No pictures yet', '07-media-1440'], ['Assistants & keys', 'Connect your first assistant', '08-agents-1440'], ['Settings', 'Name of the website', '09-settings-1440']]) {
      await toMenu(nav);
      await page.getByText(marker).first().waitFor();
      await shot(file);
    }
  });
  await inChromium('the MCP address shown works from here, also with a domain that does not point here', async () => {
    await apiCall('site.domains.add', { domain: 'example.com' });
    await page.goto(`${base}/admin/#/s/demo/agents/connect`);
    await page.reload();
    // ChatGPT cannot open the address of this computer, so it is offered the domain.
    await page.locator('.cn-a code', { hasText: 'https://example.com/mcp' }).waitFor();
    await shot('08b-connect-1440');
    await tab('Another program').click();
    await button('Any other').click();
    await page.getByRole('radio', { name: /example\.com/ }).waitFor();
    await button('Fill in my key').click();
    const cfg = JSON.parse(await page.locator('pre.code').innerText());
    const r = await fetch(cfg.url, { method: 'POST', headers: { ...cfg.headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'site_get', arguments: {} } }) });
    const text = await r.text();
    if (r.status !== 200 || !text.includes('Demo Nails')) throw new Error(`${cfg.url} -> ${r.status} ${text.slice(0, 200)}`);
    await button('Hide my key').click();
    await shot('08c-connect-program-1440');
    await apiCall('site.domains.remove', { domain: 'example.com' });
  });
  await inChromium('an app gets access on the approval page without JavaScript, stands in the admin, and loses it there', async () => {
    // The app: a program on this computer that waits for the answer.
    const answers = [];
    const app = http.createServer((req, res) => { answers.push(req.url); res.end('Back in the app'); }).listen(0, '127.0.0.1');
    await new Promise((r) => app.once('listening', r));
    const noScript = await browser.newContext({ viewport: { width: 1440, height: 900 }, javaScriptEnabled: false });
    try {
      const redirect = `http://127.0.0.1:${app.address().port}/callback`;
      const client = await (await fetch(`${base}/_kz/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Example Assistant', redirect_uris: [redirect] }) })).json();
      const verifier = 'v'.repeat(43);
      const ask = `${base}/_kz/oauth/authorize?` + new URLSearchParams({ client_id: client.client_id, redirect_uri: redirect, response_type: 'code', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', scope: 'read content design publish', state: 'e2e' });
      const approval = await noScript.newPage();
      const errors = [];
      approval.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      for (const [lang, title] of [['vi', 'Example Assistant xin quyền vào website của bạn'], ['en', 'Example Assistant asks for access to your website']]) {
        for (const width of [1440, 390]) {
          await approval.setViewportSize({ width, height: 900 });
          await approval.goto(`${ask}&ui_locales=${lang}`);
          await approval.getByRole('heading', { name: title }).waitFor();
          const w = await approval.evaluate(() => document.documentElement.scrollWidth);
          check(w <= width, `the approval page overflows: ${w}px at ${width}`);
          await approval.screenshot({ path: path.join(out, `31-approval-${lang}-${width}.png`), fullPage: true });
        }
      }
      check(await approval.getByRole('radio', { name: 'Prepare changes, I publish them myself' }).isChecked(), 'the smaller choice is not the one that is made');
      await approval.getByLabel('Key of this website').fill('kz_' + 'x'.repeat(32));
      await approval.keyboard.press('Enter');
      await approval.getByRole('alert').getByText('This key is wrong').waitFor();
      await approval.screenshot({ path: path.join(out, '32-approval-wrong-key-390.png'), fullPage: true });
      await approval.getByLabel('Key of this website').fill(token);
      await approval.getByRole('button', { name: 'Allow' }).click();
      await approval.getByText('Back in the app').waitFor();
      const back = new URLSearchParams(answers[0].split('?')[1]);
      check(back.get('state') === 'e2e' && back.get('iss') === base, `the app got ${answers[0]}`);
      const got = await (await fetch(`${base}/_kz/oauth/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code: back.get('code'), code_verifier: verifier, client_id: client.client_id, redirect_uri: redirect }) })).json();
      const use = () => fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${got.access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tokens_applyPreset', arguments: { preset: 'luxe' } } }) });
      check((await use()).status === 200, 'the app cannot use its access');

      await page.goto(`${base}/admin/#/s/demo/agents`);
      await page.reload();
      const row = page.locator('tr', { hasText: 'Example Assistant' }).filter({ hasText: 'Connected with the key' });
      await row.getByText('Change the design too, but not publish').waitFor();
      await page.getByText('Technical log').click();
      await page.locator('td', { hasText: 'Example Assistant (admin)' }).first().waitFor();
      await shot('33-connected-apps-1440');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(300);
      const w = await page.evaluate(() => document.documentElement.scrollWidth);
      check(w <= 392, `the agents screen overflows: ${w}px`);
      await shot('34-connected-apps-390');
      await page.setViewportSize({ width: 1440, height: 900 });
      await button('End access Example Assistant').click();
      await button('End access', dialog).click();
      await page.getByRole('heading', { name: /^Connect (your first|an) assistant$/ }).waitFor();
      check((await use()).status === 401, 'the app still has access');
      check(!errors.filter((e) => !/status of 403/.test(e)).length, errors.join(' | '));
    } finally {
      await noScript.close();
      app.close();
    }
  });
  await inChromium('a new key is shown once, closing without a copy asks, and it ends with one button', async () => {
    await page.goto(`${base}/admin/#/s/demo/agents`);
    await page.reload();
    await button('New key').click();
    await page.keyboard.type('Weekly backup'); // the name has the focus
    await dialog.getByRole('radio', { name: 'Look, change nothing' }).check();
    await button('Create', dialog).click();
    await dialog.getByText('The key “Weekly backup” is ready').waitFor();
    const key = await dialog.locator('code').innerText();
    const use = () => fetch(`${base}/api/cmd/site.get`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'x-keelzen-site': 'demo' }, body: '{}' });
    check((await use()).status === 200, 'the new key does not work');
    await button('Done', dialog).click();
    await dialog.getByText('You have not copied the key').waitFor();
    await button('Close', dialog.last()).last().click();
    await dialog.first().waitFor({ state: 'detached' });
    check(!(await page.content()).includes(key), 'the key is still on the page');
    await button('End the key Weekly backup').click();
    await button('End the key', dialog).click();
    await toast(/The key no longer works/);
    check((await use()).status === 401, 'the key still works');
  });
  await inChromium('upload a picture that is bigger than one request takes', async () => {
    await toMenu('Pictures & files');
    // A real PNG header, then filler up to 9 MB.
    const png = Buffer.alloc(9 * 1024 * 1024, 7);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 40, 0, 0, 0, 30]);
    await page.locator('main input[type=file]').first().setInputFiles({ name: 'Big Picture.png', mimeType: 'image/png', buffer: png });
    await page.locator('.file-c', { hasText: 'big-picture.png' }).waitFor({ timeout: 30000 });
    check((await fetch(base + '/media/big-picture.png')).status === 404, 'a picture is public before it is published');
    const back = Buffer.from(await (await fetch(base + '/media/big-picture.png', { headers: { authorization: `Bearer ${token}` } })).arrayBuffer());
    if (!back.equals(png)) throw new Error(`read back ${back.length} other bytes`);
  });
  await inChromium('command palette jumps to a section (Ctrl+K)', async () => {
    await page.keyboard.press('Control+K');
    await page.getByPlaceholder(/^Search or do something/).fill('nail services');
    await dialog.getByRole('option', { name: 'Nail services & prices' }).waitFor(); // the pages come from the server
    await page.keyboard.press('Enter');
    await page.locator('.fg').first().waitFor({ timeout: 15000 });
  });
  await step('set up the blog from the admin', async () => {
    await toMenu('Blog');
    await button('Set up a blog').click();
    await page.getByText('Your blog is ready at /blog').waitFor();
    await page.getByText('No articles in this language').waitFor();
    await shot('16-blog-empty-1440');
    await openPanel();
    const lines = await panel.locator('.ch-t').allInnerTexts();
    check(lines.filter((x) => /^Blog\b/.test(x)).length === 1 && !lines.some((x) => /Shared part|Articles|Authors|Categories/.test(x)), `the blog is not one line: ${lines.join(' | ')}`);
    await closePanel();
  });
  /** Presses `key`, which keeps the page busy for a moment, and types `text` meanwhile: what fast typing on a slow computer is. */
  const typeWhileBusy = async (key, text) => {
    await page.evaluate(() => addEventListener('keydown', () => { for (const end = performance.now() + 300; performance.now() < end;); }, { once: true, capture: true }));
    await Promise.all([key, ...text].map((k) => page.keyboard.press(k)));
  };
  await step('what somebody types right after a dialog or a button of the toolbar is not lost, also on a slow computer', async () => {
    const is = (what, now, want) => check(now === want, `${what}: ${now}`);
    /** Opens the command palette over the field that has the focus, closes it and types on. */
    const throughPalette = async (text) => {
      await page.keyboard.press('Control+K');
      await dialog.waitFor();
      await typeWhileBusy('Escape', text);
    };
    await page.getByRole('link', { name: 'New article' }).first().click();
    const title = page.getByRole('textbox', { name: 'Title', exact: true });
    await title.click();
    await page.keyboard.type('Soft ');
    await throughPalette('colors');
    is('the title', await title.inputValue(), 'Soft colors');
    const body = page.locator('.ProseMirror');
    const text = () => body.locator('p').first().innerHTML();
    await body.click();
    await page.keyboard.type('Look at ');
    await button('Link').click();
    await dialog.getByLabel('Link address').fill('services');
    await dialog.getByLabel('Text of the link').fill('our services'); // last: in WebKit, Enter in the address only closes the suggestions
    await typeWhileBusy('Enter', ' and');
    is('after a link', await text(), 'Look at <a href="/services">our services</a> and');
    await throughPalette(' choose');
    is('after the palette', await text(), 'Look at <a href="/services">our services</a> and choose');
    await button('Link').click();
    await dialog.getByLabel('Text of the link').waitFor();
    await typeWhileBusy('Escape', ': ');
    await button('Bold').focus();
    await typeWhileBusy('Enter', 'red');
    is('after a cancelled link and the button for bold', await text(), 'Look at <a href="/services">our services</a> and choose: <strong>red</strong>');
    await button('Redo').focus();
    await typeWhileBusy('Tab', '!');
    is('after coming back with Tab', await text(), 'Look at <a href="/services">our services</a> and choose: <strong>red!</strong>');
    await button('HTML').click();
    const code = page.locator('.cm-content');
    await code.click();
    await page.keyboard.press('Control+End');
    await throughPalette(' End');
    check((await code.innerText()).endsWith('</p> End'), `the HTML view: ${await code.innerText()}`);
    await toMenu('Blog');
    await button('Leave', dialog).click();
    await page.getByRole('link', { name: 'New article' }).first().waitFor();
  });
  await step('the mouse marks the words under it in a long article, wherever the focus was before, and the page stays where it is', async () => {
    const body = Array.from({ length: 9 }, (_, p) => `<p>${Array.from({ length: 55 }, (_, w) => `p${p + 1}w${w + 1}`).join(' ')}</p>`).join('');
    const { id } = await apiCall('entries.create', { type: 'article', title: 'Long story', status: 'draft', fields: { body } });
    const category = await apiCall('entries.create', { type: 'category', title: 'Stories' });
    /** The page and the HTML view, once everything that a press or a dialog started is on the screen. */
    const scrolled = () => page.evaluate(() => new Promise((r) => { setTimeout(() => requestAnimationFrame(() => r(`${scrollY} ${document.querySelector('.cm-host')?.scrollTop ?? ''}`)), 50); }));
    for (const view of ['Text', 'HTML']) {
      const editor = page.locator(view === 'HTML' ? '.cm-content' : '.ProseMirror');
      const shown = async () => {
        await page.locator('.ProseMirror p').nth(8).waitFor();
        if (view === 'HTML') await button('HTML').click();
        await editor.waitFor();
      };
      const place = (words) => editor.evaluate((el, w) => {
        const range = document.createRange();
        const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n; (n = texts.nextNode());) {
          const i = `${n.nodeValue} `.indexOf(`${w} `);
          if (i >= 0) { range.setStart(n, i); range.setEnd(n, i + w.length); break; }
        }
        const [first, last] = [range.getClientRects()[0], [...range.getClientRects()].at(-1)];
        return { x: first.left + 1, y: first.top + first.height / 2, endX: last.right - 1, endY: last.top + last.height / 2, top: el.getBoundingClientRect().top };
      }, words);
      /**
       * Scrolls to `words`, from the end or the beginning of the page, and says where they begin and end. The HTML view measures its
       * lines after it opened and after a jump, and the words move once more: so again, until they are where they were the last time.
       */
      const find = async (words, fromEnd) => {
        let at, y;
        do {
          y = at?.y;
          await page.evaluate((to) => { document.querySelector('.cm-host')?.scrollTo(0, to); window.scrollTo(0, to); }, fromEnd ? 1e6 : 0);
          await scrolled();
          await page.evaluate(([to, end]) => { const off = to - innerHeight / 2; window.scrollBy(0, end ? Math.min(0, off) : Math.max(0, off)); }, [(await place(words)).y, fromEnd]);
          await scrolled();
          at = await place(words);
        } while (at.y !== y);
        return at;
      };
      const drag = async (at, still = async () => undefined) => {
        await page.mouse.move(at.x, at.y);
        await page.mouse.down();
        await still();
        await page.mouse.move(at.endX, at.endY, { steps: 4 });
        await page.mouse.up();
      };
      let row = 0;
      /**
       * The cursor goes into paragraph `from`, or marks a word there; `leave` takes the focus out of the text and leaves that behind;
       * then `press` is made in paragraph `to`, and what is typed replaces exactly what it marks.
       */
      const press = async (kind, way, leave, { from = 2, to = 8, marked = false } = {}) => {
        const name = `${view}, ${kind} after ${way}`;
        const n = 3 * ++row; // other words in each row
        const old = from && await find(`p${from}w${n}`, from > 5);
        if (old) {
          await page.mouse.click(old.endX, old.endY);
          await page.keyboard.type(' Z');
          if (marked) await drag(await find(`p${from}w${n}`, from > 5));
        }
        await leave();
        const words = kind === 'a drag' ? `p${to}w${n} p${to}w${n + 1}` : `p${to}w${n}`;
        const at = await find(words, to > 5);
        if (to > 5) check(at.top < 0, `${name}: the beginning is still in sight (${at.top})`);
        const before = await scrolled(), text = await editor.innerText();
        const still = async () => { const now = await scrolled(); check(now === before, `${name}: the page went from ${before} to ${now}`); };
        let want = text.replace(`${words} `, 'X ');
        if (kind === 'a drag') await drag(at, still);
        if (kind === 'a double click') await page.mouse.dblclick(at.x + 8, at.y);
        if (kind === 'Shift and a click') {
          want = text.slice(0, text.indexOf('Z') + 1) + 'X' + text.slice(text.indexOf(`${words} `));
          await page.keyboard.down('Shift');
          await page.mouse.click(at.x, at.y);
          await page.keyboard.up('Shift');
        }
        await still();
        await page.keyboard.type('X');
        const now = await editor.innerText();
        check(now === want, `${name}: the text is now ${now}`);
      };
      const save = async () => { await button('Save').click(); await saved(); };
      const other = view === 'HTML' ? 'Text' : 'HTML';
      const open = async () => {
        await apiCall('entries.update', { id, fields: { body } });
        await page.goto(`${base}/admin/#/s/demo/blog/edit/${id}`);
        await shown();
      };
      const leaveIt = async () => {
        await toMenu('Blog');
        await button('Leave', dialog).click();
        await page.getByRole('link', { name: 'New article' }).first().waitFor();
      };

      await open();
      await press('a drag', 'opening the article', async () => undefined, { from: 0 });
      await press('a double click', 'Save', save);
      await press('a drag', 'Save, back to the beginning', save, { from: 8, to: 2 });
      await press('a drag', 'Save, with a word marked', save, { marked: true });
      for (const [way, leave] of [
        ['Save', save],
        ['the panel of changes', async () => { await openPanel(); await closePanel(); await panel.waitFor({ state: 'detached' }); }],
        ['a category', () => page.getByRole('checkbox', { name: 'Stories' }).click()],
        ['the switch for visitors', () => page.getByRole('switch', { name: 'On the website' }).click()],
        ['a field at the side', async () => { await page.getByLabel('Title for search engines').click(); await page.keyboard.type('S'); }],
        ...(view === 'HTML' ? [] : [['the link dialog and Cancel', async () => { await button('Link').click(); await button('Cancel', dialog).click(); }]]),
        ['the command palette and Esc', async () => { await page.locator('.find').click(); await dialog.waitFor(); await page.keyboard.press('Escape'); }],
        ['the side menu and Cancel', async () => { await toMenu('Pictures & files'); await button('Cancel', dialog).click(); }],
        [`the view ${other} and back`, async () => { await button(other).click(); await editor.waitFor({ state: 'detached' }); await button(view).click(); await editor.waitFor(); }],
        ['another screen and back', async () => { await toMenu('Pictures & files'); await button('Leave', dialog).click(); await page.getByRole('heading', { name: 'Pictures & files', exact: true }).waitFor(); await page.goBack(); await shown(); }],
      ]) await press('a drag', way, leave);
      await leaveIt();
      await open();
      // Everything from the old cursor on.
      await press('Shift and a click', 'Save', save);
      // A dialog over the text, while the cursor is out of sight.
      const cursor = await find('p1w3', false);
      await page.mouse.click(cursor.x, cursor.y);
      await find('p9w20', true);
      const before = await scrolled();
      await page.keyboard.press('Control+K');
      await dialog.waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      const now = await scrolled();
      check(now === before, `${view}: closing a dialog moved the page from ${before} to ${now}`);
      await leaveIt();
    }
    for (const x of [id, category.id]) await apiCall('entries.delete', { id: x });
    await page.reload();
  });
  const picture = (name) => ({ name, mimeType: 'image/png', buffer: testPng(640, 400) });
  /** Waits until a picture is there, with the width when it is given. */
  // The browser draws nothing in a preview that is out of sight, because it has an origin of its own: the frame comes into view first, then the
  // picture, because some load lazily. Not scrollIntoViewIfNeeded: that waits for two frames, and WebKit hardly draws such a preview.
  const loaded = async (img, width) => {
    const show = (x) => x.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const preview = page.locator('.preview-box iframe');
    if (await preview.count()) await show(preview);
    await show(img);
    for (let i = 0, w; !(w = await img.evaluate((x) => (x.complete ? x.naturalWidth : 0))) || (width && w !== width); i++) {
      check(i < 50, `${await img.getAttribute('src')} is not shown (width ${w})`);
      await page.waitForTimeout(100);
    }
  };
  await step('write an article with a cover, heading, link, list and picture, without HTML', async () => {
    await page.getByRole('link', { name: 'New article' }).first().click();
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Colors of the season');
    await page.getByRole('textbox', { name: /^Summary/ }).fill('Three soft colors for spring.');
    await page.getByRole('button', { name: 'Choose picture: Cover picture' }).click();
    await dialog.locator('input[type=file]').setInputFiles(picture('Cover.png'));
    await page.locator('.pic', { hasText: 'cover.png' }).waitFor();
    const body = page.locator('.ProseMirror');
    await body.click();
    await button('Heading').click();
    await page.locator('.ProseMirror:focus').waitFor();
    await page.keyboard.type('Soft colors first');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Look at ');
    await button('Link').click();
    await dialog.getByLabel('Text of the link').fill('our services');
    await dialog.getByLabel('Link address').fill('services');
    await button('OK', dialog).click();
    await page.locator('.ProseMirror:focus').waitFor();
    await page.keyboard.type(' and choose:');
    await page.keyboard.press('Enter');
    await button('Bulleted list').click();
    await page.keyboard.type('Blush');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Cream');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await button('Insert picture').click();
    // Another picture with the same file name gets a name of its own.
    await dialog.locator('input[type=file]').setInputFiles(picture('Cover.png'));
    await dialog.getByLabel('Picture description').fill('Three bottles of polish');
    await button('Insert picture', dialog).click();
    await body.locator('img[src^="/media/cover-2.png"]').waitFor();
    await page.locator('.ProseMirror:focus').waitFor();
    await page.getByRole('textbox', { name: 'Add to Categories' }).fill('News');
    await page.keyboard.press('Enter');
    await page.getByRole('checkbox', { name: 'News' }).waitFor();
    check(await page.getByRole('checkbox', { name: 'News' }).isChecked(), 'the new category is not chosen');
    await page.getByLabel('Date').fill('2027-03-04');
    await shot('17-article-1440');
    await button('Save').click();
    await saved();
    await page.waitForURL(/#\/s\/demo\/blog\/edit\/./);
    const { entries } = await apiCall('entries.list', { type: 'article' });
    check(entries.length === 1 && entries[0].status === 'draft' && entries[0].date === '2027-03-04', JSON.stringify(entries));
    const want = '<h2>Soft colors first</h2><p>Look at <a href="/services">our services</a> and choose:</p><ul><li>Blush</li><li>Cream</li></ul><img src="/media/cover-2.png" alt="Three bottles of polish">';
    check(entries[0].fields.body === want, `the body is ${entries[0].fields.body}`);
    // Nobody else can load the new pictures yet; the form, the text and the preview show them.
    for (const p of ['/media/cover.png', '/media/cover-2.png']) check((await fetch(base + p)).status === 404, `${p} is public before it is published`);
    await button('Preview').click();
    const frame = page.frameLocator('.preview-box iframe');
    for (const img of [page.locator('.cover img'), body.locator('img'), frame.locator('img[src^="/media/cover.png"]').first(), frame.locator('img[src^="/media/cover-2.png"]')]) await loaded(img);
  });
  await step('Publish on the article opens the list of all that goes live, with the article on top, and nothing is live before a yes', async () => {
    const snapshots = async () => (await apiCall('history.list', {})).snapshots.length;
    const n = await snapshots();
    const publish = button('Publish', page.locator('.write-h'));
    await publish.click();
    await panel.locator('.ch').first().waitFor();
    check((await panel.locator('.ch').first().innerText()).includes('Colors of the season'), 'the article is not on top');
    const list = await panel.innerText();
    for (const x of ['Blog', 'News', 'cover.png', 'cover-2.png']) check(list.includes(x), `the list has no ${x}: ${list}`);
    await shot('18-goes-live-1440');
    await closePanel();
    check((await snapshots()) === n, 'it was published without asking');
    await publish.click();
    await panel.locator('.ch').first().waitFor();
    // Somebody else saves a page while the list is open.
    await apiCall('pages.update', { id: 'services', seo: { description: 'Saved while the list was open.' } });
    await goLive.click();
    await panel.locator('.ch', { hasText: 'just saved' }).getByText('Services', { exact: true }).waitFor();
    check((await snapshots()) === n, 'it was published with a change that nobody saw');
    await shot('18b-goes-live-again-1440');
    await goLive.click();
    await panel.getByText('Your changes are live').waitFor();
    check((await snapshots()) === n + 1, 'nothing was published');
    await closePanel();
  });
  await step('the article is on /blog, in the feed, and whole on its own page', async () => {
    for (const at of ['/blog', '/blog/feed.xml', '/blog/category/news']) check((await live(at)).includes('Colors of the season'), `${at} does not show the article`);
    const html = await live('/blog/colors-of-the-season');
    for (const part of ['Soft colors first</h2>', 'href="/services"', '<li>Blush</li>', 'alt="Three bottles of polish"', '/media/cover.png', 'Three soft colors for spring.', 'News']) check(html.includes(part), `the article has no ${part}`);
    await toMenu('Blog');
    const row = page.locator('.arts li', { hasText: 'Colors of the season' });
    await row.getByText('News').waitFor();
    check((await row.getByText(/Draft|not live yet/).count()) === 0, 'the list calls a live article a draft');
    await shot('19-blog-1440');
  });
  const tagged = '<p class="kz-lead">Open  every day <kz-icon name="star"></kz-icon></p>\n<p>Come in.</p>';
  await step('an article with a kz- tag opens as HTML and saves without losing it', async () => {
    const e = await apiCall('entries.create', { type: 'article', title: 'Opening hours', fields: { body: tagged } });
    const stored = (await apiCall('entries.get', { id: e.id })).fields.body;
    check(stored.includes('<kz-icon name="star"></kz-icon>'), stored);
    await page.goto(`${base}/admin/#/s/demo/blog/edit/${e.id}`);
    await page.getByText(/open as HTML because .*<kz-icon>/).waitFor();
    await page.locator('.cm-content').waitFor();
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('New opening hours');
    await button('Save').click();
    await saved();
    const now = await apiCall('entries.get', { id: e.id });
    check(now.title === 'New opening hours' && now.fields.body === stored, JSON.stringify(now));
    // Also when the HTML itself is edited.
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText('<p>Bye.</p>');
    await button('Save').click();
    for (let i = 0; (await apiCall('entries.get', { id: e.id })).fields.body !== stored + '<p>Bye.</p>'; i++) {
      check(i < 50, 'the edited HTML was not saved as written');
      await page.waitForTimeout(100);
    }
    await saved();
  });
  await step('saving asks before it overwrites what somebody else saved', async () => {
    const { entries } = await apiCall('entries.list', { type: 'article' });
    const id = entries.find((e) => e.slug === 'colors-of-the-season').id;
    await page.goto(`${base}/admin/#/s/demo/blog/edit/${id}`);
    await page.locator('.ProseMirror h2').waitFor();
    await apiCall('entries.update', { id, fields: { summary: 'Written by an agent.' } });
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Colors of the year');
    await button('Save').click();
    await button('Cancel', dialog).click();
    check((await apiCall('entries.get', { id })).title === 'Colors of the season', 'it was saved without asking');
    await button('Save').click();
    await button('Overwrite', dialog).click();
    await saved();
    const e = await apiCall('entries.get', { id });
    check(e.title === 'Colors of the year' && e.fields.summary === 'Written by an agent.', JSON.stringify(e));
  });
  await step('pasted text keeps its bold words and loses its colors and fonts', async () => {
    await page.locator('.ProseMirror p').first().click();
    await page.keyboard.press('End');
    await page.locator('.ProseMirror').evaluate((el) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/html', '<style>p{color:red}</style><b style="font-weight:normal"><p class="Word" style="color:red;font-family:Arial">Pasted <span style="font-weight:700;color:blue">words</span></p></b>');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
    await page.locator('.ProseMirror strong').waitFor();
    check((await page.locator('.ProseMirror strong').allInnerTexts()).join('|') === 'words', 'other words are bold');
    const html = await page.locator('.ProseMirror').innerHTML();
    check(!/style=|Word|color/.test(html.replace('Soft colors first', '')), html);
    await button('Undo').click();
  });
  await step('the preview of an article: its sentence stands above the page, both are there on a slow line without a title and back from "As a visitor", it names a lost connection, and the place stays', async () => {
    const end = 'The last words of all', { id } = await apiCall('entries.create', { type: 'article', title: 'Winter care', slug: 'winter-care', fields: { body: `${Array.from({ length: 40 }, (_, i) => `<h2>Part ${i + 1}</h2><p>${'Hands and feet in good care. '.repeat(20)}</p>`).join('')}<p>${end}</p>` } });
    const words = page.locator('.write .ProseMirror'), title = page.getByRole('textbox', { name: 'Title', exact: true }), says = page.locator('.pv-says'), shown = page.frameLocator('.preview-box iframe');
    const turn = () => page.locator('.write-h').getByRole('button', { name: /^(Preview|Edit)$/ }).click();
    const open = async (width, height) => { await page.setViewportSize({ width, height }); await page.goto(`${base}/admin/#/s/demo/blog`); await page.goto(`${base}/admin/#/s/demo/blog/edit/${id}`); await words.waitFor(); };
    const stands = (text) => shown.getByText(text).first().waitFor({ state: 'attached' });
    const late = async (r) => { await new Promise((x) => setTimeout(x, 900)); await r.continue().catch(() => undefined); };
    /** The sentence is there and does not cover the page, which begins at the top of its box and can be read down to its foot. */
    const whole = async (where, text) => {
      await says.filter({ hasText: text }).waitFor();
      await stands(end);
      // The sentence makes the box lower, and the page takes its new height a moment later.
      await page.waitForFunction(() => { const [box, frame] = ['.preview-box', '.preview-box iframe'].map((x) => document.querySelector(x).getBoundingClientRect().bottom); return frame <= box + 1; }, null, { timeout: 5000 }).catch(() => undefined);
      const [bar, sentence, box, frame] = await page.evaluate(() => ['.pv-bar', '.pv-says', '.preview-box', '.preview-box iframe'].map((x) => { const r = document.querySelector(x).getBoundingClientRect(); return [r.top, r.bottom].map(Math.round); }));
      check(sentence[0] >= bar[1] && box[0] >= sentence[1] && frame[0] === box[0], `${where}: the bar ${bar}, the sentence ${sentence}, the box ${box}, the page ${frame}`);
      const [from, foot] = await shown.locator('.kzf').evaluate((el) => { scrollTo({ top: 0, behavior: 'instant' }); const from = document.body.getBoundingClientRect().top; scrollTo({ top: 1e6, behavior: 'instant' }); return [from, el.getBoundingClientRect().bottom - innerHeight].map(Math.round); });
      check(from >= 0 && foot <= 1 && frame[1] <= box[1] + 1, `${where}: the page begins at ${from}, its foot ends ${foot} below the frame, the frame ${frame[1] - box[1]} below the box`);
    };
    for (const [width, height] of [[390, 844], [1440, 900], [1920, 1080]]) {
      await open(width, height);
      await title.fill('');
      await page.evaluate(() => { window.red = 0; new MutationObserver(() => { if (document.querySelector('.pv-in [role=alert]')) window.red++; }).observe(document.body, { childList: true, subtree: true }); });
      await page.route('**/api/cmd/**', late);
      await turn();
      await whole(`typed at ${width}`, /^The preview waits/);
      await shot(`19e-preview-${width}`);
      await button('As a visitor').click();
      await whole(`as a visitor at ${width}`, 'Your changes show here after you save');
      await button('As a visitor').click();
      await whole(`back at ${width}`, /^The preview waits/);
      check(await page.evaluate(() => !window.red), `an error stood in place of the page at ${width}`);
      await page.unroute('**/api/cmd/**', late);
      if (width < 700) await turn();
      await title.fill('Winter care');
    }
    await stands('Winter care');
    const known = consoleErrors.length;
    await ctx.setOffline(true);
    await title.fill('Typed without a line');
    await whole('without a connection', /^No connection to your website/);
    await ctx.setOffline(false);
    await stands('Typed without a line');
    await says.waitFor({ state: 'detached' });
    // On a phone nothing stands there yet when the preview is opened without a connection.
    await title.fill('Winter care');
    await open(390, 844);
    await ctx.setOffline(true);
    await title.fill('Typed on a phone');
    await turn();
    await says.filter({ hasText: /^No connection to your website/ }).waitFor();
    await shot('19e-preview-offline-390');
    await button('As a visitor').click();
    check(/^No connection/.test(await says.innerText()) && !(await page.locator('.pv-in [role=alert]').count()), 'as a visitor the lost connection is not named');
    await ctx.setOffline(false);
    await whole('as a visitor when the connection is back', 'Your changes show here after you save');
    await button('As a visitor').click();
    await stands('Typed on a phone');
    await turn();
    consoleErrors.push(...consoleErrors.splice(known).filter((x) => !/Failed to load resource/.test(x))); // the browser names each question that found no line
    await title.fill('Winter care');
    for (const [width, height] of [[844, 390], [820, 1180], [1100, 800], [1440, 900]]) {
      await open(width, height);
      await page.evaluate(() => scrollTo({ top: 2000, behavior: 'instant' }));
      const at = await page.evaluate(() => scrollY);
      await turn();
      await stands(end);
      const alone = !(await words.isVisible()), [top, during] = await page.evaluate(() => [document.querySelector('.pv-bar').getBoundingClientRect().top, scrollY]);
      check(alone === width < 1440 && (alone ? top >= 0 && top < height / 2 : during === at), `at ${width} the preview ${alone ? `alone begins at ${top}` : `beside the sheet moved it from ${at} to ${during}`}`);
      await turn();
      const now = await page.evaluate(() => scrollY);
      check(at > 1500 && Math.abs(now - at) <= 10, `at ${width} the sheet stands at ${now} and not at ${at}`);
    }
    await page.goto(`${base}/admin/#/s/demo/blog`);
    await apiCall('entries.delete', { id });
  });
  await inChromium('take back a change in the history; the other changes stay', async () => {
    const html = (await apiCall('sections.get', { id: 'services-1' })).html;
    await apiCall('sections.patch', { id: 'services-1', ops: [{ op: 'setText', path: '0.0', text: 'A mistake' }] });
    await apiCall('pages.create', { slug: 'team', title: 'Our team' });
    await page.waitForTimeout(1100); // the admin reads what happened when the history is opened, though not twice in a second
    await toMenu('History');
    await button('All changes').click();
    await page.locator('.hist-c li', { hasText: 'A mistake' }).getByRole('button', { name: 'Undo: Services' }).click();
    const side = async (name) => (await dialog.locator('section', { has: page.getByRole('heading', { name, exact: true }) }).locator('li').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ')).join('|');
    await dialog.getByRole('heading', { name: 'This comes back' }).waitFor();
    const [goes, comes] = [await side('This goes away'), await side('This comes back')];
    check(goes.endsWith('A mistake') && comes.endsWith('Nail services & prices') && !/\|/.test(goes + comes), `it shows ${goes} -> ${comes}`);
    check(!/<\w/.test(await dialog.innerText()), 'the undo window shows HTML');
    await shot('25-undo-1440');
    await button('Show it as code', dialog).click();
    await dialog.locator('pre', { hasText: '<h1>A mistake</h1>' }).waitFor();
    await shot('25b-undo-html-1440');
    await button('Undo', dialog).click();
    await toast(/Undone/);
    check((await apiCall('sections.get', { id: 'services-1' })).html === html, 'the section is not as it was');
    check((await apiCall('pages.get', { id: 'team' })).title === 'Our team', 'the page made after the mistake is gone');
  });
  await inChromium('a new font and a new script count in the bar, stand in the list of changes, and go back from there', async () => {
    const waiting = async () => { const now = await apiCall('publish.pending'); return now.added.length + now.changed.length + now.removed.length; };
    const inBar = async () => Number(/\d+/.exec(await page.locator('.bar .state-n').innerText())?.[0] ?? 0);
    // The number follows the list as soon as it was read again, on a slow machine a moment later.
    const barSays = async (n) => { for (let i = 0, is; (is = await inBar()) !== n; i++) { check(i < 100, `the bar says ${is}, not ${n}`); await page.waitForTimeout(100); } };
    await page.reload();
    await page.locator('.bar .state-n').waitFor();
    const before = await inBar(); // a new page and its sections are one change there
    await apiCall('scripts.set', { id: 'door-bell', code: 'customElements.define("door-bell", class extends HTMLElement {});', description: 'A bell' });
    await apiCall('fonts.upload', { family: 'brand-sans', name: 'Brand Sans', data: fs.readFileSync(path.join(root, 'assets/fonts/inter-latin-400-normal.woff2')).toString('base64') });
    const n = await waiting();
    await page.reload();
    await page.locator('.bar .state-n').waitFor();
    await barSays(before + 2);
    await openPanel();
    for (const name of ['Brand Sans', 'A bell']) await panel.locator('.ch', { hasText: name }).waitFor();
    await shot('25c-files-wait-1440');
    for (const name of ['Brand Sans', 'A bell']) {
      await panel.locator('.ch', { hasText: name }).getByRole('button', { name: /^Undo/ }).click();
      await panel.locator('.ch.gone', { hasText: name }).getByRole('button', { name: /^Put it back/ }).waitFor();
    }
    check((await waiting()) === n - 2, 'more or less than the two went back');
    check((await apiCall('scripts.list')).scripts.length === 0 && !(await apiCall('fonts.list')).fonts.some((f) => f.site), 'the font or the script is still there');
    await barSays(before);
    await closePanel();
  });
  await inChromium('going back to an older version says what happens to the newer changes, and takes them back when asked; drafts survive', async () => {
    await apiCall('publish', { message: 'With a team page' });
    await apiCall('pages.create', { slug: 'soon', title: 'Not ready yet', status: 'draft' });
    // Both are published in the version that comes back, and somebody is rewriting them.
    const article = (await apiCall('entries.list', { type: 'article' })).entries.find((e) => e.title === 'Colors of the year').id;
    await apiCall('pages.update', { id: 'services', status: 'draft' });
    await apiCall('sections.patch', { id: 'services-1', ops: [{ op: 'setText', path: '0.0', text: 'Services, rewritten' }] });
    await apiCall('entries.update', { id: article, status: 'draft', fields: { summary: 'Summary, rewritten' } });
    const { snapshots } = await apiCall('history.list', {});
    await page.goto(`${base}/admin/#/s/demo/history/${snapshots[1].id}`);
    await page.reload();
    await button('Go back to this version').click();
    await dialog.getByRole('radio', { name: /^Keep them here/ }).waitFor();
    check(await dialog.getByRole('radio', { name: /^Keep them here/ }).isChecked(), 'the newer changes go away unless somebody notices');
    await dialog.getByRole('radio', { name: /^Undo them too/ }).check();
    await shot('26-go-back-1440');
    await button('Go back to this version', dialog).click();
    await dialog.getByText('Drafts that stayed').waitFor();
    for (const title of ['Not ready yet', 'Colors of the year', 'Our team']) await dialog.getByText(title).waitFor();
    await shot('27-restored-1440');
    await button('OK', dialog).click();
    const { pages } = await apiCall('pages.list', {});
    check(pages.some((p) => p.id === 'soon') && !pages.some((p) => p.id === 'team'), JSON.stringify(pages.map((p) => p.id)));
    const kept = await apiCall('entries.get', { id: article });
    check(kept.status === 'draft' && kept.fields.summary === 'Summary, rewritten', JSON.stringify(kept));
    check(pages.find((p) => p.id === 'services').status === 'draft', 'the services page is published again');
    check((await apiCall('sections.get', { id: 'services-1' })).html.includes('Services, rewritten'), 'the draft text of the services page is gone');
    check((await live('/services')).includes('Nail services'), 'the live page shows the draft');
  });
  await inChromium('Vietnamese UI', async () => {
    const language = async (name, to) => { await page.locator('.me-btn').click(); await page.getByLabel(name, { exact: true }).selectOption(to); await page.keyboard.press('Escape'); };
    await language('Interface language', 'vi');
    await toMenu('Trang chính');
    await page.getByRole('heading', { name: 'Bạn hay sửa' }).waitFor();
    await shot('10-home-vi-1440');
    const { entries } = await apiCall('entries.list', { type: 'article' });
    for (const [hash, marker, file] of [['blog', 'Tin tức, mẹo và câu chuyện', '20-blog-vi-1440'], [`blog/edit/${entries[0].id}`, 'Trên Google', '21-article-vi-1440'], ['pages/services/sections/services-1', 'Địa chỉ liên kết|Nội dung', '22-section-vi-1440'], ['history', 'Đã thay đổi gì', '23-history-vi-1440'], ['settings', 'Biểu tượng trên thẻ trình duyệt', '24-settings-vi-1440'], ['business', 'Giờ mở cửa', '25-business-vi-1440']]) {
      await page.goto(`${base}/admin/#/s/demo/${hash}`);
      await page.getByText(new RegExp(marker)).first().waitFor();
      await page.waitForTimeout(300);
      // The list of warnings names places like settings.icon.
      const text = await page.locator('main').evaluate((m) => { const c = m.cloneNode(true); for (const x of c.querySelectorAll('.issues')) x.remove(); return c.textContent; });
      const raw = text.match(/\b(blog|body|business|common|home|kind|list|log|panel|pending|pic|publish|sections|settings|state|text|write)\.[a-z]\w*/);
      check(!raw, `${hash} shows the key ${raw?.[0]}`);
      await shot(file);
    }
    await language('Ngôn ngữ giao diện', 'en');
  });
  await inChromium('phone width (390): no horizontal overflow, menu works', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { entries } = await apiCall('entries.list', { type: 'article' });
    for (const [hash, file] of [['blog', '16-blog-390'], ['blog/new', '17-article-new-390'], ...entries.map((e, i) => [`blog/edit/${e.id}`, `18-article-${i + 1}-390`]), ['settings', '19-settings-390'], ['business', '19b-business-390'], ['seo', '20-seo-390'], ['', '11-dashboard-390'], ['pages', '12-pages-390'], ['pages/services/sections/services-1', '13-editor-390'], ['publish', '14-publish-390'], ['leads', '15-leads-390']]) {
      await page.goto(`${base}/admin/#/s/demo/${hash}`);
      await page.locator('main :is(h1, h2, .title):visible').first().waitFor(); // while a section is open, its name stands there and not that of the page
      await page.waitForTimeout(300);
      const w = await page.evaluate(() => document.documentElement.scrollWidth);
      if (w > 392) throw new Error(`${hash || 'dashboard'} overflows: ${w}px`);
      // Nothing inside the writing screens scrolls sideways either.
      if (/^blog|sections/.test(hash)) {
        const wide = await page.evaluate(() => [...document.querySelectorAll('main *')].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1).map((el) => el.className || el.localName));
        check(!wide.length, `${hash}: ${wide.join(', ')} scrolls sideways`);
      }
      await shot(file);
    }
    await page.goto(`${base}/admin/#/s/demo/blog/new`);
    await page.getByRole('button', { name: 'Choose picture: Cover picture' }).click();
    await dialog.locator('.file-c').first().waitFor();
    const box = await dialog.evaluate((d) => [d.getBoundingClientRect().right, d.scrollWidth - d.clientWidth]);
    check(box[0] <= 390 && box[1] <= 0, `the picture chooser is too wide: ${box}`);
    await shot('21-pictures-390');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'More' }).click();
    await page.locator('dialog.sheet').getByRole('link', { name: 'People' }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Content' }).click();
    await page.locator('dialog.sheet').getByRole('link', { name: 'Pictures & files' }).click();
    await page.locator('.file-c').first().waitFor();
  });
  await inChromium('on a phone no message lies over buttons or over the head of the panel, and a sign says when all is live', async () => {
    const free = async (...of) => {
      await atRest();
      const [said, ...others] = await Promise.all(['.toast', ...of].map((x) => page.locator(x).evaluateAll((l) => l.map((el) => el.getBoundingClientRect()).filter((r) => r.height).map((r) => [Math.round(r.top), Math.round(r.bottom)]))));
      for (const [top, bottom] of said) for (const [t, b] of others.flat()) check(bottom <= t || top >= b, `a message at ${top}-${bottom} lies over ${of} at ${t}-${b}`);
      check(said.length, `no message stands beside ${of}, so nothing was measured`);
    };
    await page.goto(`${base}/admin/#/s/demo/settings`);
    // A message goes by itself after some seconds, on a slow machine before the panel is open. Here it stays until somebody closes it.
    await page.evaluate(() => { const real = window.setTimeout; window.setTimeout = (fn, ms, ...x) => real(fn, ms >= 3000 ? 600_000 : ms, ...x); });
    await page.getByLabel(/^Tagline/).fill('Nails by the harbour');
    await button('Save').click();
    await toast(/^Saved/);
    await page.locator('.saver').waitFor({ state: 'detached' });
    await free('.dock', '.bar');
    await page.locator('.in-dock .state-go').click();
    await panel.locator('.ch').first().waitFor();
    await free('.panel-h', '.panel-f');
    await shot('21b-message-390');
    await button('Close', panel.locator('.toast')).click();
    await goLive.click();
    await panel.getByText('Your changes are live').waitFor();
    await closePanel();
    await page.locator('.bar').getByRole('button', { name: 'Everything is live' }).waitFor();
    await shot('21c-live-390');
  });
  await inChromium('a refused save leads to the marked field, and nothing lies over it or its message, in a window of any size', async () => {
    const [article] = (await apiCall('entries.list', { type: 'article' })).entries;
    const wrong = { settings: ['Your pages on social networks', 'our page'], business: ['Map link', 'our map'], design: ['Main color: color code', 'gold'], [`blog/edit/${article.id}`]: ['Address', 'our article'] };
    for (const [width, height] of [[1920, 1080], [1440, 900], [820, 1180], [844, 390], [390, 844]]) {
      await page.setViewportSize({ width, height });
      for (const [hash, [name, text]] of Object.entries(wrong)) {
        await page.goto(`${base}/admin/#/s/demo/${hash}`);
        await page.reload(); // the messages of the step before stay until somebody closes them
        const field = page.getByRole('textbox', { name }), stored = await field.inputValue();
        await field.fill(text);
        await page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); });
        await button('Save').dispatchEvent('click'); // at once: click() waits until the bar has come in
        const message = page.locator('.err').first();
        await message.waitFor();
        await atRest();
        check(await focused(field), `${hash} at ${width}: the focus is not in the marked field`);
        const over = await message.evaluate((err) => [document.activeElement, err].flatMap((el) => {
          const r = el.getBoundingClientRect();
          return [r.top + 2, r.bottom - 2].map((y) => document.elementFromPoint(r.left + r.width / 2, y)).filter((x) => !el.contains(x)).map((x) => x?.className ?? 'the edge of the window');
        }));
        check(!over.length, `${hash} at ${width}: over the marked field or its message lies ${over.join(', ')}`);
        if (await button('Discard').count()) {
          await button('Discard').click();
          await button('Discard').waitFor({ state: 'detached' });
        } else await field.fill(stored); // the article editor has no such button
      }
    }
  });
  await inChromium('old addresses get a page from the list, many come in by paste, and the check says what works', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${base}/admin/#/s/demo/redirects`);
    await page.reload();
    await page.getByLabel('Old address').fill('/our-news.html');
    const to = page.getByRole('combobox', { name: 'Leads to' });
    await to.focus();
    await page.keyboard.type('blog');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    check((await to.inputValue()) === '/blog', `the page chosen by keyboard is ${await to.inputValue()}`);
    await button('Add').click();
    await toast(/Added/);
    await button('Paste many').click();
    await page.keyboard.insertText('/a.html\t/blog\nRedirect 301 /b.html /nowhere\n/c.html');
    await dialog.getByText('No new address').waitFor();
    await shot('28a-redirects-paste-1440');
    await button('Add 2 redirects', dialog).click();
    await toast(/Added 2 redirects/);
    await apiCall('publish', { message: 'Old addresses' });
    await page.reload();
    await button('Check them').click();
    const row = (from) => page.locator('main li', { hasText: from });
    await row('/our-news.html').getByText('Works', { exact: true }).waitFor();
    await row('/b.html').getByText('No page there').waitFor();
    await shot('28b-redirects-1440');
    await button('Delete /b.html').click();
    await button('Delete', dialog).click();
    await row('/b.html').waitFor({ state: 'detached' });
    const { redirects } = await apiCall('redirects.list', {});
    check(redirects.length === 2, JSON.stringify(redirects));
    for (const { from } of redirects) await apiCall('redirects.delete', { from });
  });
  await inChromium('the search texts of several pages are written in one table and saved together', async () => {
    await toMenu('Search engines');
    await page.reload();
    await page.getByRole('textbox', { name: 'Title in search results: Services', exact: true }).fill('Nail services in town');
    const first = page.getByRole('textbox', { name: /^Text in search results: / }).first();
    await first.focus();
    await page.keyboard.press('Enter'); // on to the next page
    const second = await page.evaluate(() => document.activeElement.getAttribute('aria-label'));
    check(/^Text in search results: /.test(second) && second !== (await first.getAttribute('aria-label')), `Enter leads to ${second}`);
    await page.keyboard.press('Control+A');
    await page.keyboard.type('What is new in the salon, season by season.');
    await page.locator('main aside').getByText('What is new in the salon').first().waitFor(); // as Google shows it
    await shot('28c-search-1440');
    await button('Save').click();
    await toast(/Saved/);
    const { pages } = await apiCall('pages.list', {});
    const seo = await Promise.all(pages.filter((p) => p.locale === 'en').map(async (p) => (await apiCall('pages.get', { id: p.id })).seo));
    check(seo.some((x) => x.title === 'Nail services in town') && seo.some((x) => x.description === 'What is new in the salon, season by season.'), JSON.stringify(seo));
  });
  await inChromium('the draft pictures of a second site show in the admin on the address of the first', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await apiCall('site.domains.add', { domain: '127.0.0.1' });
    const second = async (name, input) => {
      const r = await fetch(`${base}/api/cmd/${name}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-keelzen-site': 'second' }, body: JSON.stringify(input) });
      const j = await r.json();
      check(j.ok, `${name}: ${JSON.stringify(j.error)}`);
      return j.data;
    };
    await second('site.create', { slug: 'second', name: 'Second Shop' });
    await second('blog.setup', {});
    // The first site has a cover.png too, 640 pixels wide.
    await second('media.upload', { path: 'cover.png', data: testPng(320, 200).toString('base64'), alt: 'Shelves' });
    const { id } = await second('entries.create', { type: 'article', title: 'Second story', status: 'draft', fields: { cover: '/media/cover.png', body: '<p>Look:</p><img src="/media/cover.png" alt="Shelves">' } });
    await page.goto(`${base}/admin/#/s/second/media`);
    await loaded(page.locator('.file-c img'), 320);
    await page.goto(`${base}/admin/#/s/second/blog/edit/${id}`);
    await button('Preview').click();
    for (const img of [page.locator('.cover img'), page.locator('.ProseMirror img'), page.frameLocator('.preview-box iframe').locator('main img').first()]) await loaded(img, 320);
    await shot('28-second-site-1440');
    check((await fetch(`${base}/media/cover.png?site=second`)).status === 404, 'a visitor gets the draft picture of the second site');
  });
  await inChromium('Publish on an article names its new cover, and also a new file whose name is a part of the name of the cover', async () => {
    await apiCall('publish', { message: 'Nothing else is waiting' });
    await apiCall('media.upload', { path: 'flyer.svg.png', data: testPng(320, 200).toString('base64'), alt: 'Flyer' });
    await apiCall('media.upload', { path: 'flyer.svg', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path d="M0 0h9v9z"/></svg>').toString('base64'), alt: 'Not for the public yet' });
    const { id } = await apiCall('entries.create', { type: 'article', title: 'Our flyer', status: 'draft', fields: { cover: '/media/flyer.svg.png', body: '<p>Here it is.</p>' } });
    await page.goto(`${base}/admin/#/s/demo/blog/edit/${id}`);
    await button('Publish', page.locator('.write-h')).click();
    await panel.locator('.ch', { hasText: 'flyer.svg.png' }).waitFor();
    const files = (await panel.locator('.ch-t span').allInnerTexts()).filter((x) => x.startsWith('flyer')).sort();
    check(files.join('|') === 'flyer.svg|flyer.svg.png', `the list says ${files}`);
    await shot('29-similar-file-1440');
    await closePanel();
    check((await fetch(base + '/media/flyer.svg')).status === 404, 'the file is public without a yes');
  });
  await inChromium('a restored page and a draft article that took its address can both be opened', async () => {
    const blog = (await apiCall('pages.list', {})).pages.find((p) => p.path === '/blog').id;
    await apiCall('pages.create', { id: 'spring', slug: 'spring', title: 'Spring page', parent: blog });
    await apiCall('sections.create', { page: 'spring', html: '<section><h2>Text of the spring page</h2></section>' });
    const { snapshot } = await apiCall('publish', { message: 'With a spring page' });
    await apiCall('pages.delete', { id: 'spring' });
    const { id } = await apiCall('entries.create', { type: 'article', slug: 'spring', title: 'Spring article', status: 'draft', fields: { body: '<p>Text of the spring article</p>' } });
    await page.goto(`${base}/admin/#/s/demo/history/${snapshot}`);
    await page.locator('.hist-d').getByRole('button', { name: 'More about this version' }).click();
    await page.getByRole('button', { name: /^Go on working from here/ }).click();
    await button('Go on working from here', dialog).click();
    await dialog.getByText('has the address spring again, so this draft is now at spring-draft').waitFor();
    await shot('30-new-address-1440');
    await button('OK', dialog).click();
    const frame = page.frameLocator('.preview-box iframe');
    await page.goto(`${base}/admin/#/s/demo/blog/edit/${id}`);
    await button('Preview').click();
    await frame.getByText('Text of the spring article').waitFor();
    await page.goto(`${base}/admin/#/s/demo/pages/spring`);
    await look.getByText('Text of the spring page').waitFor();
    for (const [at, text] of [['/blog/spring', 'Text of the spring page'], ['/blog/spring-draft', 'Text of the spring article']]) {
      const r = await apiCall('preview.render', { path: at });
      check(r.status === 200 && r.html.includes(text), `the preview of ${at} does not show "${text}"`);
    }
  });
  await inChromium('with a key for content the owner changes Sunday and the phone by keyboard; footer, page and structured data show it after the publish', async () => {
    const hours = [{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'], opens: '09:30', closes: '19:30' }, { days: ['Su'], opens: '11:00', closes: '18:00' }];
    await apiCall('site.update', { patch: { timezone: 'America/Chicago', business: { type: 'NailSalon', phone: '+15555550123', hours } } });
    await apiCall('pages.create', { id: 'visit', slug: 'visit', title: 'Visit us' });
    await apiCall('sections.create', { page: 'visit', html: '<section class="kz-section"><div class="kz-container"><h1>Visit us</h1><kz-slot name="hours"></kz-slot></div></section>' });
    const key = (await apiCall('auth.tokens.create', { name: 'desk', scopes: ['content'], site: 'demo' })).token;
    const theirs = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const desk = await theirs.newPage();
    desk.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    await desk.addInitScript((k) => sessionStorage.setItem('kz.token', k), key);
    await desk.goto(`${base}/admin/#/s/demo`);
    await desk.locator('.ways').getByRole('link', { name: 'Hours & contact' }).click();
    const field = (name) => desk.getByLabel(name);
    /** Tab until the field has the focus; it must not lie under the header or the bar with the button. */
    const reach = async (what) => {
      for (let i = 0; !(await focused(what)); i++) { check(i < 60, 'the Tab key does not lead there'); await desk.keyboard.press('Tab'); }
      await atRest(desk);
      check(await what.evaluate((el) => { const b = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)); }), 'the field with the focus is covered');
    };
    await reach(desk.getByRole('button', { name: /^Sunday/ })); // on a phone a day opens when it is chosen
    await desk.keyboard.press('Enter');
    await reach(field('Sunday: closes'));
    await desk.keyboard.type('5:00 P');
    await reach(field(/^Phone(?! as)/));
    await desk.keyboard.press('Control+A');
    await desk.keyboard.type('call us');
    await desk.keyboard.press('Enter');
    await desk.getByText('A number has digits, spaces').waitFor();
    // What is typed and not saved yet is yellow, not red like a mistake.
    const [r, g, b] = (await field('Sunday: closes').evaluate((el) => getComputedStyle(el).backgroundColor)).match(/\d+/g).map(Number);
    check(r - g < g - b, `the ground of a changed day is rgb(${r}, ${g}, ${b})`);
    check(await focused(field(/^Phone(?! as)/)), 'the focus is not in the wrong field');
    await desk.screenshot({ path: path.join(out, '31-business-wrong-390.png') });
    await desk.keyboard.press('Control+A');
    await desk.keyboard.type('+1 555 555 0199');
    await desk.keyboard.press('Enter');
    await desk.getByText(/^Saved\. Visitors see it after/).waitFor();
    await desk.screenshot({ path: path.join(out, '32-business-saved-390.png') });
    await theirs.close();
    await apiCall('publish', { message: 'New hours on Sunday' });
    const html = await live('/visit');
    const row = '<th scope="row">Sunday</th><td>11:00 AM – 5:00 PM</td>';
    check(html.split(row).length === 3, 'the page and the footer do not both show the new hours');
    check(html.includes('"dayOfWeek":["https://schema.org/Sunday"],"opens":"11:00","closes":"17:00"') && html.includes('"telephone":"+1 555 555 0199"'), 'the structured data is not new');
    await page.goto(`${base}/admin/#/s/demo/business`);
    await page.getByLabel('Sunday: closes').waitFor();
    check((await page.getByLabel('Sunday: closes').inputValue()) === '17:00', 'the screen shows other hours');
    await shot('33-business-1440');
  });
  await inChromium('an undo in the panel changes the screen behind it, a second tap takes nothing else, and it can be put back', async () => {
    const stored = async () => (await apiCall('site.get')).settings.announcement?.text ?? null;
    await apiCall('site.update', { patch: { announcement: { text: 'Closed on Monday' } } });
    await apiCall('pages.update', { id: 'visit', title: 'Come and see us' });
    await page.reload();
    const shown = async (text) => { for (let i = 0; i < 100; i++) { if ((await page.evaluate((x) => [...document.querySelectorAll('main input')].some((el) => el.value === x), 'Closed on Monday')) === text) return; await page.waitForTimeout(100); } throw new Error(`the screen behind ${text ? 'does not show' : 'still shows'} the line`); };
    await shown(true);
    await openPanel();
    const row = panel.locator('.ch', { hasText: 'Line at the top' });
    const other = panel.locator('.ch', { hasText: 'Come and see us' });
    await row.getByRole('button', { name: /^Undo/ }).dblclick();
    await row.getByRole('button', { name: /^Put it back/ }).waitFor();
    await shown(false);
    check((await stored()) === null, 'the line is still stored');
    await other.getByRole('button', { name: /^Undo/ }).waitFor(); // the second tap did not take this one back
    await shot('34-undone-1440');
    await row.getByRole('button', { name: /^Put it back/ }).click();
    await row.getByRole('button', { name: /^Undo/ }).waitFor();
    await shown(true);
    check((await stored()) === 'Closed on Monday', 'the line is not back');
    await closePanel();
  });
  await inChromium('"View site" opens the page that is open here, and the search finds a screen by the words of an owner', async () => {
    const view = async () => new URL(await page.locator('.bar a.view').getAttribute('href')).pathname;
    check((await view()) === '/', `on this screen it opens ${await view()}`);
    await page.goto(`${base}/admin/#/s/demo/pages/visit`);
    await page.locator('.bar a.view[href$="/visit"]').waitFor();
    await page.keyboard.press('Control+K');
    await page.getByPlaceholder(/^Search or do something/).fill('holiday');
    await dialog.getByRole('option', { name: /^Close or change a day/ }).waitFor();
    await shot('35-search-1440');
    await page.keyboard.press('Enter');
    await dialog.getByRole('heading', { name: 'Close or change a day' }).waitFor();
    await shot('36-day-1440');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
  });
  await inChromium('on a tablet a price list and the people keep every button in their card, and the page does not scroll sideways', async () => {
    const text = (name, label) => ({ name, label, type: 'text' });
    await apiCall('types.set', { id: 'extra', def: { name: 'Extras', fields: [{ name: 'photo', label: 'Photo', type: 'image' }, text('for', 'What it is for'), text('know', 'Good to know'), text('not', 'Not together with'), { name: 'price', label: 'Price', type: 'money' }] } });
    await apiCall('entries.create', { type: 'extra', title: 'Dip powder with long almond tips', status: 'published', fields: { price: 45 } });
    const r = await fetch(base + '/_kz/lead', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ form: 'contact', name: 'Maximiliane Hohenstein', phone: '+15555550101', message: 'Are you open on Friday?' }) });
    check((await r.json()).ok, 'the request was refused');
    await apiCall('people.invite', { name: 'Maximiliane Hohenstein', email: 'maximiliane.hohenstein@example.com', role: 'publish', send: false });
    for (const width of [768, 820, 900, 1024, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const [screen, seen] of [['items/extra', page.getByRole('switch', { name: /^Shown/ })], ['people', button('Edit Maximiliane Hohenstein')]]) {
        await page.goto(`${base}/admin/#/s/demo/${screen}`);
        await seen.waitFor();
        const out = await page.evaluate(() => {
          const card = document.querySelector('.tbl').closest('.box').getBoundingClientRect();
          return [...document.querySelectorAll('.tbl :is(button, input, textarea)')].filter((el) => el.getBoundingClientRect().right > card.right).map((el) => el.getAttribute('aria-label') ?? el.textContent);
        });
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        check(!out.length && wide <= 0, `${screen} at ${width} px: ${out.join(', ')} outside of the card, the page ${wide} px too wide`);
        await shot(`38-${screen.replace('items/', '')}-${width}`);
      }
      await page.goto(`${base}/admin/#/s/demo`);
      const name = page.locator('.reqs b', { hasText: 'Maximiliane' }).first();
      await name.waitFor();
      const at = await name.evaluate((b) => [b.clientWidth, b.clientHeight]);
      check(at[0] > 120 && at[1] < 60, `Home at ${width} px: a name under Requests has ${at.join(' x ')} px`);
      await shot(`38-home-${width}`);
    }
  });
  await inChromium('on a phone the menu of a price hides it and shows it again, and the line says that it is hidden', async () => {
    const more = button('More for Dip powder with long almond tips'), hidden = page.locator('.c-title').getByText('Hidden', { exact: true }), shows = page.getByRole('switch', { name: /^Shown/ });
    const choose = async (what) => { await more.click(); await button(what).click(); await button('Save').click(); await page.getByText(/^Unsaved changes/).waitFor({ state: 'detached' }); };
    const status = async () => (await apiCall('entries.list', { type: 'extra' })).entries[0].status;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/admin/#/s/demo/items/extra`);
    await choose('Hide');
    check((await status()) === 'draft', 'the price is still shown to visitors');
    await page.reload();
    await hidden.waitFor();
    await shot('38-extra-hidden-390');
    await more.click();
    await button('Show').waitFor();
    await shot('38-extra-menu-390');
    // Where the switch stands in the line, it says all of this.
    await page.setViewportSize({ width: 1440, height: 900 });
    await shows.waitFor();
    check(!(await hidden.isVisible()) && !(await button('Show').isVisible()), 'at 1440 px the line says it twice');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 390, height: 844 });
    await choose('Show');
    check((await status()) === 'published' && !(await hidden.count()), 'the price is not shown again');
  });
  await inChromium('every screen fills its width at 1440, 1920 and 2560 px, with nothing left empty at one side', async () => {
    await apiCall('types.set', { id: 'staff', def: { name: 'Staff', fields: [{ name: 'photo', label: 'Photo', type: 'image' }] } });
    await apiCall('entries.create', { type: 'staff', title: 'Robin Example', status: 'published' });
    const last = async (name, key, input = {}) => (await apiCall(name, input))[key].at(-1).id;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${base}/admin/#/s/demo/items/staff`);
    await page.locator('nav.m').getByRole('link', { name: 'Staff' }).waitFor();
    // All that the menu has, and the screens behind them.
    const screens = [...await page.locator('nav.m a').evaluateAll((list) => list.map((a) => a.getAttribute('href'))), ...[
      'items', 'items/author', 'items/category', 'pages/services', 'pages/services/sections/services-1', 'blog/new', `blog/edit/${await last('entries.list', 'entries', { type: 'article' })}`, `leads/${await last('leads.list', 'leads')}`,
      'agents/connect', `history/${await last('history.list', 'snapshots')}`, 'history/changes', '100',
    ].map((x) => `#/s/demo/${x}`), '#/sites', '#/people'];
    check(screens.length > 28, `only ${screens.length} screens`);
    /** For how much of its height, in percent, the content below the heading reaches the start and the end of the screen; a note or a button alone is little. */
    const reach = () => page.evaluate(() => {
      const main = document.querySelector('#main'), pad = getComputedStyle(main), at = main.getBoundingClientRect();
      const start = at.left + parseFloat(pad.paddingLeft), end = at.right - parseFloat(pad.paddingRight);
      const seen = [...main.querySelectorAll('*')].filter((el) => !el.closest('.page-h, .list-h, .write-h, dialog')).map((el) => {
        const s = getComputedStyle(el);
        return { r: el.getBoundingClientRect(), hidden: s.visibility === 'hidden', ground: s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.borderBottomWidth !== '0px' || /^(IMG|IFRAME|INPUT|SELECT|TEXTAREA)$/.test(el.tagName), text: [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) };
      }).filter(({ r, hidden, ground, text }) => !hidden && r.width > 8 && r.height > 8 && (ground || text));
      const top = Math.min(...seen.map(({ r }) => r.top)), bottom = Math.min(innerHeight, Math.max(...seen.map(({ r }) => r.bottom)));
      const share = (list) => {
        let sum = 0, y = top;
        for (const { r } of list.sort((a, b) => a.r.top - b.r.top)) { const to = Math.min(r.bottom, bottom); if (to > y) { sum += to - Math.max(r.top, y); y = to; } }
        return Math.round((sum / (bottom - top)) * 100);
      };
      return {
        start: share(seen.filter(({ r }) => r.left <= start + 48)), end: share(seen.filter(({ r, ground }) => ground && r.right >= end - 2)), wide: document.documentElement.scrollWidth - innerWidth,
        loose: [...main.querySelectorAll('.sheet-t .c-more button')].filter((b) => b.closest('.box').getBoundingClientRect().right - b.getBoundingClientRect().right > 40).length,
      };
    });
    const bad = [];
    for (const hash of screens) {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(`${base}/admin/${hash}`);
      await page.locator('main :is(h1, h2, .title, .note):visible').first().waitFor();
      await page.waitForFunction(() => !document.querySelector('main .loading, main [aria-busy=true]'));
      const tabs = page.locator('main .tabs button');
      for (let i = 0, n = await tabs.count(); i < Math.max(1, n); i++) {
        await page.setViewportSize({ width: 1440, height: 1000 });
        if (n) await tabs.nth(i).click();
        for (const width of [1440, 1920, 2560]) {
          await page.setViewportSize({ width, height: 1000 });
          await page.waitForTimeout(200);
          const r = await reach();
          if (r.start < 10 || r.end < 10 || r.wide > 0 || r.loose) bad.push(`${hash}${n ? ` tab ${i + 1}` : ''} at ${width}: ${JSON.stringify(r)}`);
          if (width === 1920 && /changes|settings|staff|connect|demo$/.test(hash)) await shot(`39-${hash.replace(/#\/s\/demo\/?/, '').replaceAll('/', '-') || 'home'}-${i + 1}-1920`);
        }
      }
    }
    check(!bad.length, bad.join('\n     '));
    // The page before somebody is in, and the same over the screen when the key has ended: a drawing and the form, each a half.
    const door = await (await browser.newContext()).newPage();
    for (const width of [1440, 1920, 2560]) {
      await door.setViewportSize({ width, height: 1000 });
      await door.goto(`${base}/admin/`);
      await door.locator('.door-b h1').waitFor();
      const halves = await door.evaluate(() => ['.door-a', '.door-b'].map((x) => { const r = document.querySelector(x).getBoundingClientRect(); return [r.left, r.right, r.height >= innerHeight]; }));
      check(JSON.stringify(halves) === JSON.stringify([[0, width / 2, true], [width / 2, width, true]]), `the sign-in page at ${width}: ${JSON.stringify(halves)}`);
    }
    await door.context().close();
    await page.setViewportSize({ width: 1440, height: 900 });
  });
  await inChromium('in every language the search names each action and screen in full on a phone, and the headings of the search texts and the buttons above a preview stay in their card', async () => {
    const speak = (id) => page.evaluate((x) => localStorage.setItem('kz.lang', x), id);
    const ids = fs.readdirSync(path.join(root, 'admin', 'src', 'i18n')).filter((f) => f.endsWith('.json')).map((f) => path.basename(f, '.json'));
    const bad = [], article = (await apiCall('entries.list', { type: 'article' })).entries.find((e) => e.path).id;
    for (const id of ids) {
      await speak(id);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${base}/admin/#/s/demo/seo`);
      await page.reload();
      await page.locator('.seo-t th').first().waitFor();
      bad.push(...await page.evaluate((lang) => [...document.querySelectorAll('.seo-t th')].filter((th) => { const words = document.createRange(); words.selectNodeContents(th); const a = words.getBoundingClientRect(), b = th.getBoundingClientRect(); return a.left < b.left || a.right > b.right; }).map((th) => `${lang}: the heading ${th.textContent}`), id));
      await page.setViewportSize({ width: 390, height: 844 });
      await page.keyboard.press('Control+K');
      const found = page.locator('.palette [role=option]');
      await found.nth(25).waitFor();
      await page.waitForTimeout(300);
      bad.push(...await found.evaluateAll((list, lang) => list.flatMap((li) => [...li.querySelectorAll('span')]).filter((x) => x.scrollWidth > x.clientWidth || x.scrollHeight > x.clientHeight + 4).map((x) => `${lang}: ${x.textContent}`), id));
      if (['nb', 'ja', 'hi'].includes(id)) await page.screenshot({ path: path.join(out, `40-search-${id}-390.png`) });
      await page.keyboard.press('Escape');
      await page.goto(`${base}/admin/#/s/demo/blog/edit/${article}`);
      await page.locator('.write-h .only-phone button').click();
      await page.locator('.pv-bar a').waitFor();
      bad.push(...await page.evaluate((lang) => {
        const card = document.querySelector('.pv-bar').closest('.look').getBoundingClientRect();
        return [...document.querySelectorAll('.pv-bar :is(a, button)')].map((el) => [el.getAttribute('aria-label') ?? el.textContent, el.getBoundingClientRect()]).filter(([, r]) => r.left < card.left || r.right > card.right).map(([name, r]) => `${lang}: ${name} goes from ${r.left} to ${r.right}, its card from ${card.left} to ${card.right}`);
      }, id));
      if (['nb', 'ja'].includes(id)) await page.screenshot({ path: path.join(out, `40-preview-${id}-390.png`) });
    }
    await speak('en');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    check(!bad.length, bad.join('\n     '));
  });
  await inChromium('in every language Settings, Home and Hours & contact do not scroll sideways on a phone while many changes wait, and a heading has one sign for all of them', async () => {
    const { settings: was } = await apiCall('site.get');
    const cta = (label, href) => ({ cta: { label, href } }), bad = [];
    // Everything that Settings has a sign for, and more: a site as after an afternoon of work.
    await apiCall('site.update', { patch: { name: 'Demo Nails and Beauty', tagline: 'Nails since 1999', header: cta({ en: 'Book', vi: 'Đặt lịch' }, '/visit'), dock: { enabled: true, ...cta('Call us', 'tel:+15555550100') }, currency: 'EUR', pageTransitions: true, footer: { note: 'All ours' }, announcement: { text: 'We are closed on Thursday, December 24.', until: null } } });
    await apiCall('site.update', { patch: { logo: { text: 'Demo' } } });
    for (const id of fs.readdirSync(path.join(root, 'admin', 'src', 'i18n')).filter((f) => f.endsWith('.json')).map((f) => path.basename(f, '.json'))) {
      await page.evaluate((x) => localStorage.setItem('kz.lang', x), id);
      await page.reload();
      for (const [screen, signs] of [['settings', '#set-buttons h2 .not-live'], ['settings', '#set-name h2 .not-live'], ['business', '.page-h .not-live'], ['', '.harbour-s .not-live']]) {
        await page.goto(`${base}/admin/#/s/demo/${screen}`);
        await page.locator(signs).first().waitFor();
        const n = await page.locator(signs).count();
        if (n !== 1) bad.push(`${id}: ${n} signs at ${signs}`);
        for (const width of [390, 360]) {
          await page.setViewportSize({ width, height: 844 });
          const wide = await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll('main .box')].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.id || el.className)]);
          if (wide[0] > 0 || wide.length > 1) bad.push(`${id}: ${screen || 'home'} at ${width}: ${wide.join(', ')}`);
          if (id === 'de' && !/name/.test(signs)) await page.screenshot({ path: path.join(out, `41-waits-${screen || 'home'}-${width}.png`) });
        }
      }
    }
    await page.evaluate(() => localStorage.setItem('kz.lang', 'en'));
    await apiCall('site.update', { patch: Object.fromEntries(['name', 'tagline', 'header', 'dock', 'currency', 'pageTransitions', 'footer', 'announcement', 'logo'].map((k) => [k, was[k] === undefined ? null : ['header', 'dock', 'footer', 'logo'].includes(k) ? { cta: null, note: null, text: null, ...was[k] } : was[k]])) });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    check(!bad.length, bad.join('\n     '));
  });
  await inChromium('Requests and History opened in a narrow window open the first of the list beside it when the window gets wide', async () => {
    for (const [screen, open] of [['leads', '.req h2'], ['history', '.hist-d h2']]) {
      await page.setViewportSize({ width: 768, height: 900 });
      await page.goto(`${base}/admin/#/s/demo/${screen}`);
      await page.reload();
      await page.locator('.inbox-r a').first().waitFor();
      check(!(await page.locator(open).count()), `${screen}: something is open at 768 px`);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.locator(open).waitFor();
    }
  });
  await inChromium('on a phone the menu is closed after Cancel in the question about unsaved text, and an address with a broken % keeps the menu', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/admin/#/s/demo/business`);
    const phone = page.getByLabel(/^Phone(?! as)/);
    const was = await phone.inputValue();
    await phone.fill('+1 555 555 0111');
    await page.getByRole('button', { name: 'More' }).click();
    await shot('37-more-390');
    await page.locator('dialog.sheet').getByRole('link', { name: 'People' }).click();
    await button('Cancel', dialog).click();
    await dialog.waitFor({ state: 'detached' });
    check((await phone.inputValue()) === '+1 555 555 0111' && page.url().endsWith('/business'), 'the text or the address is not as it was');
    await phone.fill(was);
    await page.goto(`${base}/admin/#/s/demo/100%`);
    await page.getByText('This page of the admin does not exist.').waitFor();
    check(await page.getByRole('button', { name: 'More' }).isVisible(), 'the menu is gone');
    await page.setViewportSize({ width: 1440, height: 900 });
  });
  await step('when the key ends while somebody types, the text is still there after signing in again', async () => {
    const make = async () => apiCall('auth.tokens.create', { name: 'desk', scopes: ['content'], site: 'demo' });
    const [first, second] = [await make(), await make()];
    const theirs = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const desk = await theirs.newPage();
    await desk.goto(`${base}/admin/#/s/demo/business`);
    const signIn = async (key) => { await desk.getByPlaceholder('kz_…').fill(key); await desk.keyboard.press('Enter'); };
    await signIn(first.token);
    const email = desk.getByLabel('Email', { exact: true });
    await email.fill('desk@example.com');
    await apiCall('auth.tokens.revoke', { id: first.id });
    await desk.keyboard.press('Enter'); // saves; or the page has asked the server for something meanwhile, and the question stands there already
    const over = desk.locator('dialog.over');
    await over.getByText('what you typed is still here').waitFor();
    await desk.screenshot({ path: path.join(out, '34-sign-in-again-390.png') });
    await desk.keyboard.press('Escape');
    await desk.getByText('Your changes will be lost').waitFor();
    await desk.getByRole('button', { name: 'Cancel' }).click();
    await signIn(second.token);
    await over.waitFor({ state: 'detached' });
    check((await email.inputValue()) === 'desk@example.com', 'the text is gone');
    await desk.getByRole('button', { name: 'Save' }).click();
    await desk.getByText(/^Saved\. Visitors see it after/).waitFor();
    await theirs.close();
    check((await apiCall('site.get')).settings.business.email === 'desk@example.com', 'the text was not saved');
  });
  await inChromium('every preview shows the whole page down to its foot, also with a long stylesheet and a long text, and with what is not saved yet', async () => {
    const { css } = await apiCall('theme.getCss'), { id: home } = (await apiCall('pages.list')).pages.find((p) => p.path === '/');
    await apiCall('theme.setCss', { css: `${css}\n${Array.from({ length: 1700 }, (_, i) => `.long-${i}{color:var(--kz-ink);margin-inline:auto}`).join('\n')}\n.long-end{letter-spacing:3px}` });
    const { id: long } = await apiCall('sections.create', { page: home, html: `<section class="kz-section"><div class="kz-container"><h2>A long story</h2>${`<p>${'Hands and feet in good care. '.repeat(100)}</p>`.repeat(36)}<p class="long-end">Here ends the long story</p></div></section>` });
    await apiCall('menus.set', { name: 'main', items: [{ label: 'Home', href: '/' }] });
    const { id: story } = await apiCall('entries.create', { type: 'article', title: 'The long story', slug: 'long-story', fields: { body: `<p>${'Hands and feet in good care. '.repeat(3000)}</p><p>Here ends the long story</p>` } });
    const [own, all] = [(await apiCall('theme.getCss')).css.length, (await apiCall('preview.render', { path: '/', full: true, uncut: true })).html.length];
    check(own > 80_000 && all > 200_000, `the stylesheet has ${own} characters and the page ${all}`);
    // The last words of the page and its foot stand in the frame, in the look of the last rule of the stylesheet, and what was typed too. All in one look: a preview
    // that reads its page again puts a new body in place of the old one, and an element found a moment before has no look any more.
    const whole = async (where, frame, { end = true, typed } = {}) => {
      await frame.locator('.kzf').waitFor({ state: 'attached' });
      if (typed) await frame.getByText(typed).first().waitFor({ state: 'attached' });
      const [ends, foot, spacing] = await frame.locator('html').evaluate((html) => {
        const last = [...html.querySelectorAll('p')].filter((p) => p.textContent.includes('Here ends the long story'));
        return [last.length, html.querySelector('.kzf')?.innerText ?? '', last[0] && getComputedStyle(last[0]).letterSpacing];
      });
      check(ends === 1 && foot.includes('Demo Nails'), `${where}: the page is not whole`);
      if (end) check(spacing === '3px', `${where}: the stylesheet is not whole`);
    };
    const framed = (title) => page.frameLocator(`iframe[title="${title}"]`).first();
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await page.setViewportSize({ width, height });
      const drop = async () => { await button('Discard').click(); await button('Discard').waitFor({ state: 'detached' }); };
      await page.goto(`${base}/admin/#/s/demo/design`);
      await whole(`Design at ${width}`, framed('Page of the site'));
      await page.getByRole('textbox', { name: 'Main color: color code', exact: true }).fill('#123456');
      await framed('Page of the site').locator('html').evaluate(async (el) => { while (getComputedStyle(el).getPropertyValue('--kz-primary').trim() !== '#123456') await new Promise((r) => setTimeout(r, 50)); });
      await shot(`42-long-design-${width}`);
      await drop();
      await page.goto(`${base}/admin/#/s/demo/menus`);
      if (width < 700) await page.locator('[data-row] .opener').first().click();
      await page.getByRole('textbox', { name: 'Label', exact: true }).first().fill('Typed just now');
      await whole(`Menus at ${width}`, framed(width < 700 ? 'On a phone' : 'At the top'), { typed: 'Typed just now' });
      await shot(`42-long-menus-${width}`);
      await drop();
      await page.goto(`${base}/admin/#/s/demo/business`);
      await page.getByLabel(/^Phone(?! as)/).fill('+1 555 555 0177');
      await whole(`Hours & contact at ${width}`, framed('How it looks on the site'), { typed: /555.*0177/ });
      await shot(`42-long-business-${width}`);
      await drop();
      await page.goto(`${base}/admin/#/s/demo/pages/${home}/sections/${long}`);
      await page.getByRole('textbox', { name: 'Heading', exact: true }).first().fill('A story typed just now');
      await whole(`Page at ${width}`, look, { typed: 'A story typed just now' });
      await shot(`42-long-page-${width}`);
      await button('Discard').click();
      await button('Discard', dialog).click();
      await saved();
      await page.goto(`${base}/admin/#/s/demo/blog/edit/${story}`);
      const words = page.locator('.write .ProseMirror'), typed = `Typed just now at ${width}`;
      // Beside the sheet it follows what is typed; on a phone it stands in place of the sheet, and "Edit" leads back.
      if (width > 700) await button('Preview').click();
      await words.click();
      await page.keyboard.type(` ${typed}. `);
      const at = await page.evaluate(() => scrollY);
      if (width < 700) await button('Preview').click();
      const t0 = Date.now(), slow = 3000 * Number(process.env.E2E_SLOW ?? 1);
      await whole(`Article at ${width}`, page.frameLocator('.preview-box iframe'), { end: false, typed: new RegExp(typed) });
      check(Date.now() - t0 < slow, `the article shows what is typed after ${Date.now() - t0} ms`);
      check(await words.isVisible() === width > 700, 'the sheet and the preview are not where they belong');
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `the article scrolls sideways at ${width}`);
      await page.screenshot({ path: path.join(out, `42-long-article-${width}.png`) });
      // The sentence about what is saved can be read whole, and nothing lies on it.
      await button('As a visitor').click();
      const says = page.locator('.pv-says');
      check(await says.evaluate((el) => { const r = el.getBoundingClientRect(); return el.scrollWidth <= el.clientWidth && r.height < 60 && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), `the sentence of the preview has no room at ${width}`);
      await page.screenshot({ path: path.join(out, `42-long-article-visitor-${width}.png`) });
      await button('As a visitor').click();
      if (width < 700) {
        await button('Edit').click();
        const now = await page.evaluate(() => scrollY);
        check(at > 100 && Math.abs(now - at) < 3, `the sheet stands at ${now} and not at ${at}`);
      }
      check((await words.innerText()).includes(typed), 'what was typed is gone');
      await button('Save', page.locator('.write-h')).click();
      await page.locator('.write-s:not(.un)').waitFor();
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await apiCall('sections.delete', { id: long });
    await apiCall('entries.delete', { id: story });
    await apiCall('menus.delete', { name: 'main' });
    await apiCall('theme.setCss', { css });
  });
  await inChromium('from a price list that stands on one page View site opens that page, also after the publish, and the home page once it stands on two', async () => {
    await apiCall('types.set', { id: 'care', def: { name: 'Care', fields: [{ name: 'price', label: 'Price', type: 'money' }] } });
    await apiCall('entries.create', { type: 'care', title: 'Hand mask', fields: { price: 12 } });
    await apiCall('pages.create', { id: 'care', slug: 'care', title: 'Care' });
    const list = '<section class="kz-section"><div class="kz-container"><h1>Care</h1><kz-slot name="list" of="care"></kz-slot></div></section>';
    await apiCall('sections.create', { page: 'care', html: list });
    const view = page.locator('.bar .view'), leads = (link, to) => link.and(page.locator(`[href$="${to}"]`)).waitFor();
    await page.goto(`${base}/admin/#/s/demo/items/care`);
    await page.reload();
    await page.getByText('On the page Care').waitFor();
    await leads(view, '/'); // visitors have no such page yet
    await apiCall('publish', { message: 'Care' });
    await page.reload();
    await leads(view, '/care');
    await page.getByLabel('Price: Hand mask').fill('14');
    await button('Save').click();
    await toast(/Saved/);
    await openPanel();
    await goLive.click();
    await panel.getByText('Your changes are live').waitFor();
    await leads(panel.getByRole('link', { name: 'View site' }), '/care');
    await shot('44-list-live-1440');
    await closePanel();
    await page.setViewportSize({ width: 390, height: 844 });
    await leads(view, '/care');
    await page.setViewportSize({ width: 1440, height: 900 });
    await apiCall('pages.create', { id: 'care-too', slug: 'care-too', title: 'Care too' });
    await apiCall('sections.create', { page: 'care-too', html: list });
    await page.reload();
    await page.getByText('On the page').waitFor();
    await leads(view, '/');
    await apiCall('pages.delete', { id: 'care-too' });
  });
  await inChromium('of several domains the main one is the address of the website everywhere, and a light logo stands on the dark header that it is made for', async () => {
    const { css } = await apiCall('theme.getCss'), { settings: was, domains: had } = await apiCall('site.get');
    for (const domain of ['old.example.com', 'www.example.com']) await apiCall('site.domains.add', { domain });
    for (const [name, tone] of [['light', '#fff'], ['red', '#c23c20'], ['yellow', '#f2b437']]) await apiCall('media.upload', { path: `${name}.svg`, data: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 30"><path fill="${tone}" d="M5 5h80v20H5z"/></svg>`).toString('base64'), alt: 'Demo Nails' });
    await apiCall('site.update', { patch: { primaryDomain: 'www.example.com', logo: { src: '/media/light.svg' }, icon: '/media/yellow.svg' } });
    await apiCall('theme.setCss', { css: `${css}\n.kzh{background:#0b1f33}` });
    await page.goto(`${base}/admin/#/s/demo`);
    await page.reload();
    await page.locator('.menu .switch', { hasText: 'www.example.com' }).waitFor();
    await page.locator('.harbour-s', { hasText: 'www.example.com' }).waitFor();
    for (const link of await page.getByRole('link', { name: 'View site' }).all()) check((await link.getAttribute('href')).startsWith('https://www.example.com/'), 'View site opens another address');
    await page.goto(`${base}/admin/#/s/demo/seo`);
    await page.locator('.found small', { hasText: /^www\.example\.com/ }).first().waitFor();
    /** The ground of the logo, once it is the one that is expected. */
    const ground = (at, want) => page.waitForFunction(([at, want]) => { const el = document.querySelector(at); return el && getComputedStyle(el).backgroundColor === want; }, [at, want]);
    for (const [width, height, theme] of [[1440, 900, 'light'], [390, 844, 'dark']]) {
      await page.setViewportSize({ width, height });
      await page.evaluate((x) => localStorage.setItem('kz.theme', x), theme);
      await page.goto(`${base}/admin/#/s/demo/settings`);
      await page.reload();
      await ground('#set-name .pic-thumb', 'rgb(11, 31, 51)');
      await shot(`43-logo-${theme}-${width}`);
      await page.getByRole('button', { name: 'Change picture: Logo' }).click();
      await ground('dialog .file-c>img', 'rgb(11, 31, 51)');
      await shot(`43-logo-choose-${theme}-${width}`);
      await page.keyboard.press('Escape');
      // One of a middle tone reads on neither of the greys behind the pictures, a yellow mark not on the light ground in the menu.
      await page.goto(`${base}/admin/#/s/demo/media`);
      for (const [at, plate] of [['.file-c img[src*="red.svg"]', 'rgb(247, 244, 238)'], ['.site-mark img', 'rgb(23, 50, 71)']]) await ground(at, plate);
      check(await page.locator('.file-c img[src*="light.svg"]').evaluate((el) => getComputedStyle(el).backgroundImage.startsWith('conic-gradient')), 'the white logo does not stand on the greys');
      await shot(`43-logo-files-${theme}-${width}`);
    }
    await page.evaluate(() => localStorage.removeItem('kz.theme'));
    await page.setViewportSize({ width: 1440, height: 900 });
    // A header that lets the picture behind it through: its white writing tells that this is dark.
    await apiCall('theme.setCss', { css: `${css}\n.kzh{position:absolute;inset:0 0 auto;background:none}.kzh :is(a,summary){color:#fff}:root{--kz-surface-dark:#102030}` });
    await page.goto(`${base}/admin/#/s/demo/settings`);
    await page.reload();
    await ground('#set-name .pic-thumb', 'rgb(16, 32, 48)');
    await apiCall('theme.setCss', { css });
    await apiCall('site.update', { patch: { primaryDomain: was.primaryDomain ?? null, logo: { src: null, ...was.logo }, icon: was.icon ?? null } });
    for (const domain of ['old.example.com', 'www.example.com']) if (!had.includes(domain)) await apiCall('site.domains.remove', { domain });
    await page.reload();
  });
  await inChromium('a section on two pages, both undone at once: each has it again, whichever line is put back first', async () => {
    for (const id of ['tulips-here', 'tulips-there']) await apiCall('pages.create', { id, slug: id, title: id });
    await apiCall('publish', { message: 'Two pages' });
    await apiCall('sections.create', { id: 'tulip', page: 'tulips-here', html: '<section data-kz-section="tulip" class="kz-section"><h2>Tulips</h2></section>' });
    await apiCall('pages.update', { id: 'tulips-there', sections: ['tulip'] });
    const on = async () => (await Promise.all(['tulips-here', 'tulips-there'].map((id) => apiCall('pages.get', { id })))).map((p) => p.sections.map((s) => s.id ?? s).includes('tulip'));
    const both = async (want) => { for (let i = 0, is; (is = await on()).some((x) => x !== want); i++) { check(i < 100, `on the two pages: ${is}`); await page.waitForTimeout(100); } };
    const back = panel.getByRole('button', { name: /^Put it back/ });
    for (const first of ['top', 'bottom']) {
      await page.reload();
      await openPanel();
      check(await panel.locator('.ch').count() === 2, 'more or less than the two lines');
      await button('Undo all', panel).click();
      await back.nth(1).waitFor();
      await both(false);
      await shot(`44-both-undone-${first}-1440`);
      await (first === 'top' ? back.first() : back.last()).click();
      // The other page stays as it is, without a question, until its own line is put back.
      await back.nth(1).waitFor({ state: 'detached' });
      check((await on()).filter(Boolean).length === 1, 'one line put back is not one page with the section');
      await back.click();
      await both(true);
      await back.waitFor({ state: 'detached' });
      await shot(`44-both-back-${first}-1440`);
      await closePanel();
    }
    for (const id of ['tulips-here', 'tulips-there']) await apiCall('pages.delete', { id });
    await apiCall('publish', { message: 'Without them' });
    await page.reload();
  });
  await inChromium('while the website is still checked, the panel shows what an undo left and takes the next one; only the publish waits, and says so', async () => {
    const ids = ['slow-a', 'slow-b', 'slow-c'], at = '**/api/cmd/validate';
    let come, held;
    await page.route(at, async (r) => { await held; await r.continue().catch(() => undefined); }); // most are given up by then
    for (const id of ids) await apiCall('pages.create', { id, slug: id, title: id });
    for (const [width, height, open] of [[390, 844, '.in-dock .state-n'], [1440, 900, '.bar .state-n']]) {
      const waits = button('Checking your website…', panel);
      held = new Promise((r) => { come = r; });
      await page.setViewportSize({ width, height });
      await page.reload();
      await page.locator(open).click();
      for (const id of ids.slice(0, 2)) {
        await button(`Undo: ${id}`, panel).click();
        await button(`Put it back: ${id}`, panel).waitFor();
        await waits.waitFor();
        check(await waits.isDisabled(), 'a publish does not wait for the check');
      }
      await shot(`45-checking-${width}`);
      await button('Put it back: slow-a', panel).click();
      await button('Undo: slow-a', panel).waitFor();
      check(!(await goLive.count()), 'a publish does not wait for the check');
      come();
      await panel.getByRole('button', { name: 'Publish 2 changes' }).and(panel.locator(':enabled')).waitFor();
      await shot(`45-checked-${width}`);
      await button('Put it back: slow-b', panel).click();
      await button('Undo: slow-b', panel).waitFor();
      await closePanel();
    }
    await page.unroute(at);
    for (const id of ids) await apiCall('pages.delete', { id });
    await page.reload();
  });
  // Last, because the steps before count on the only site there is.
  await inChromium('somebody who may work on every website starts on that of the address, or chooses from the list, and gets on everywhere', async () => {
    await apiCall('site.create', { slug: 'garden', name: 'Garden Club', domains: ['garden.localhost'] });
    const { link } = await apiCall('people.invite', { name: 'Kim Every', email: 'kim@example.com', role: 'publish' });
    const password = 'four green boats on land';
    const open = async (address, size) => {
      const p = await (await browser.newContext({ viewport: size })).newPage();
      p.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`every website, ${p.url()}: ${m.text()}`); });
      await p.goto(address);
      return p;
    };
    const kim = await open(`http://server.localhost:${port}/admin/${new URL(link).hash}`, { width: 1440, height: 900 });
    await kim.getByLabel('New password').fill(password);
    await kim.keyboard.press('Enter');
    await kim.getByRole('heading', { name: 'Sites', level: 1 }).waitFor();
    await kim.getByRole('link', { name: 'Garden Club' }).waitFor();
    const rows = await kim.locator('main tbody tr').allInnerTexts();
    check(['Demo Nails', 'Garden Club'].every((n) => rows.some((x) => x.includes(n))), `the list does not have both websites: ${rows.join(' | ')}`);
    check(await kim.locator('main').getByRole('button').count() === 0, 'the list offers what only an admin may do');
    await kim.screenshot({ path: path.join(out, '35-sites-every-1440.png') });
    await kim.getByRole('link', { name: 'Demo Nails' }).click();
    await kim.waitForURL(/#\/s\/demo$/);
    const links = kim.locator('nav.m a');
    await links.first().waitFor();
    for (let i = 0, n = await links.count(); i < n; i++) {
      await links.nth(i).click();
      await kim.locator('main h1').first().waitFor();
      await kim.waitForTimeout(300);
      await kim.waitForFunction(() => !document.querySelector('main .loading'));
      check(await kim.locator('main .note.bad, main [role="alert"]').count() === 0, `an error stands on ${kim.url()}`);
    }
    await kim.locator('.menu .switch').click();
    await kim.locator('.menu .drop-menu').getByRole('link', { name: 'Garden Club' }).click();
    await kim.waitForURL(/#\/s\/garden$/);
    await kim.context().close();

    const there = await open(`http://garden.localhost:${port}/admin/`, { width: 390, height: 844 });
    await there.getByLabel('Email').fill('kim@example.com');
    await there.getByLabel('Password', { exact: true }).fill(password);
    await there.keyboard.press('Enter');
    await there.waitForURL(/#\/s\/garden$/);
    await there.getByText('A few steps, and visitors can come.').waitFor();
    await there.screenshot({ path: path.join(out, '36-home-of-the-address-390.png') });
    await there.context().close();

    // Whoever has one website is there at every address, and reads nothing of the other.
    const { token: own } = await apiCall('auth.tokens.create', { name: 'one', scopes: ['publish'], site: 'demo' });
    const one = await open(`http://garden.localhost:${port}/admin/#/sites`, { width: 1440, height: 900 });
    await one.getByRole('button', { name: 'Use a key' }).click();
    await one.getByPlaceholder('kz_…').fill(own);
    await one.keyboard.press('Enter');
    await one.waitForURL(/#\/s\/demo$/);
    await one.locator('.menu .switch', { hasText: 'Demo Nails' }).waitFor();
    check(await one.locator('.menu button.switch').count() === 0 && !(await one.locator('body').innerText()).includes('Garden'), 'the other website shows');
    await one.context().close();
  });
  if (engine === chromium) await walkSelling({ browser, step, out, port: port + 1 });
  // Expected noise: the unsafe-HTML step gets a 400 on purpose.
  const relevant = consoleErrors.filter((e) => !/favicon|status of 400/.test(e));
  await step('no console errors or CSP violations', async () => {
    if (relevant.length) throw new Error(relevant.slice(0, 5).join(' | '));
  });
} catch (e) {
  failed = true;
  // Which line it was, and what the browser had open: a run on another machine can only be read, not looked at.
  console.log(String(e?.stack).split('\n').filter((x) => x.includes('e2e.mjs:')).join('\n'));
  for (const p of browser.contexts().flatMap((c) => c.pages())) {
    await p.screenshot({ path: path.join(out, 'failed.png') }).catch(() => undefined);
    const now = await p.evaluate(() => ({ address: location.href, step: history.state?.step, dialogs: [...document.querySelectorAll('dialog[open]')].map((d) => d.innerText) })).catch((x) => ({ error: x.message }));
    console.log(`     open then: ${JSON.stringify(now)}`);
  }
} finally {
  await browser.close();
  server.kill();
  await ended; // Windows removes no file that a program has open
  fs.writeFileSync(path.join(out, 'e2e-results.json'), JSON.stringify({ results, consoleErrors, serverLog: serverLog.slice(-4000) }, null, 2));
}
console.log(`${results.filter((r) => r.ok).length}/${results.length} steps passed · screenshots in ${out}`);
process.exit(failed ? 1 : 0);
