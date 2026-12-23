// Admin smoke test: starts a Keelzen server on a temp data dir, signs in with a token, creates a page and a section,
// edits the section as HTML and as texts, leaves forms with typed text, publishes, checks the live page, sets up the blog, types on
// right after dialogs while the page is busy, marks words of a long article with the mouse, writes an article without HTML, undoes a
// change, rolls back and restores the draft, and takes screenshots at 1440 and 390 px (failed.png: the moment when a step failed).
// Usage: node admin/scripts/e2e.mjs [outDir] [chromium|webkit]   (needs a built admin: npm run build:admin; Chromium from Playwright,
// or set CHROME_PATH). With webkit, the engine of Safari, only the steps of the article editor run; Playwright brings it with
// npx playwright-core install webkit. Exits non-zero on the first failed step.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { chromium, webkit } from 'playwright-core';
import { findChrome, testPng } from '../../scripts/smoke.mjs';

const root = path.resolve(import.meta.dirname, '..', '..');
const out = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'keelzen-admin-e2e'));
fs.mkdirSync(out, { recursive: true });
const engine = { chromium, webkit }[process.argv[3] ?? 'chromium'];
if (!engine) throw new Error(`There is no browser ${process.argv[3]}: chromium or webkit.`);
// Before the data folder: without a browser there is nothing to clean up.
const browser = await engine.launch({ executablePath: engine === chromium ? findChrome() : undefined, headless: true }).catch(() => engine.launch({ headless: true }));
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'keelzen-e2e-data-'));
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
process.on('exit', () => server.kill());
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(base + '/healthz')).ok) break; } catch { /* not yet */ }
  await new Promise((r) => setTimeout(r, 150));
}

const consoleErrors = [];
let failed = false;
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  let shooting = false; // in WebKit, Playwright adds a stylesheet of its own for each picture, which the CSP of the admin refuses
  page.on('console', (m) => { if (m.type() === 'error' && !(shooting && /apply a stylesheet/.test(m.text()))) consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
  const shot = async (name) => {
    shooting = true;
    await page.screenshot({ path: path.join(out, name + '.png'), fullPage: true });
    shooting = false;
  };
  const toast = (re) => page.locator('.toast', { hasText: re }).first().waitFor({ timeout: 10000 });
  /** The open editor has nothing unsaved; a message from an earlier save does not count. */
  const saved = () => page.locator('.page-h').getByText('Saved', { exact: true }).waitFor({ timeout: 10000 });
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const apiCall = async (name, input = {}) => {
    const r = await fetch(`${base}/api/cmd/${name}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-keelzen-site': 'demo' }, body: JSON.stringify(input) });
    const j = await r.json();
    if (!j.ok) throw new Error(`${name}: ${JSON.stringify(j.error)}`);
    return j.data;
  };
  const dialog = page.locator('dialog[open]');
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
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
    await page.getByRole('heading', { name: 'Sites' }).waitFor();
    await shot('02-sites-1440');
  });
  await step('open the site dashboard', async () => {
    await page.getByRole('link', { name: 'Demo Nails' }).first().click();
    await page.getByText('Live snapshot').waitFor();
    await page.locator('.kpi .v').first().waitFor();
    await shot('03-dashboard-1440');
  });
  if (engine === webkit) {
    await step('agent makes a page and publishes it (API)', async () => {
      await apiCall('pages.create', { slug: 'services', title: 'Services', status: 'published' });
      await apiCall('publish', { message: 'Add services page' });
    });
  }
  await inChromium('create a page', async () => {
    await page.locator('nav.side').getByRole('link', { name: 'Pages' }).click();
    await page.getByRole('button', { name: 'New page' }).click();
    const dlg = page.locator('dialog[open]');
    await dlg.waitFor();
    await page.keyboard.type('Services'); // the title has the focus
    check((await dlg.getByLabel('Title').inputValue()) === 'Services', 'the typed title is not in its field');
    await dlg.getByLabel('Status').selectOption('published');
    await dlg.getByLabel('Meta description').fill('Manicures, pedicures and nail art in a bright, relaxing salon. Book online in a minute.');
    await dlg.getByRole('button', { name: 'Create' }).click();
    await page.getByRole('heading', { name: 'Services' }).waitFor();
    await toast(/Page created/);
  });
  await inChromium('add a section and edit its HTML in CodeMirror', async () => {
    await page.getByRole('button', { name: 'Add section' }).click();
    await page.locator('.text-group').first().waitFor({ timeout: 15000 }); // the texts come first
    await page.getByRole('tab', { name: 'HTML' }).click();
    await page.locator('.cm-content').waitFor({ timeout: 15000 });
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+A');
    await page.keyboard.insertText('<section data-kz-section="services-1" class="kz-section">\n  <div class="kz-container kz-stack">\n    <h1>Our nail services</h1>\n    <p>Gel manicures, spa pedicures and nail art by <strong>friendly</strong>  technicians.</p>\n    <!-- a note -->\n    <a  class=\'kz-btn\' href="/services" >Book now</a>\n  </div>\n</section>\n');
    await page.keyboard.press('Control+S');
    await saved();
    await page.frameLocator('.preview iframe').getByRole('heading', { name: 'Our nail services' }).waitFor({ timeout: 10000 });
    await shot('04-section-editor-1440');
    // The sidebar column runs down the whole page, also when the page is taller than the window.
    const [col, body] = await page.evaluate(() => ['.side-col', '.body'].map((q) => document.querySelector(q).getBoundingClientRect().height));
    if (Math.abs(col - body) > 1) throw new Error(`sidebar column is ${col}px tall, page body ${body}px`);
  });
  await inChromium('unsafe HTML is rejected with its fix shown inline', async () => {
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText('<script>alert(1)</script>');
    await page.keyboard.press('Control+S');
    await page.locator('.alert.bad').waitFor();
    const txt = await page.locator('.alert.bad').innerText();
    if (!/How to fix/.test(txt)) throw new Error('no fix shown: ' + txt);
    await page.getByRole('button', { name: 'Revert' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Revert' }).click();
  });
  await inChromium('edit a heading and a button in the text view; the rest of the markup keeps every byte', async () => {
    const before = (await apiCall('sections.get', { id: 'services-1' })).html;
    await page.getByRole('tab', { name: 'Text' }).click();
    await page.getByRole('group', { name: 'Heading 1' }).getByRole('textbox').fill('Nail services & prices');
    await page.getByRole('group', { name: 'Button' }).getByRole('textbox').fill('Book a visit');
    await page.getByLabel('Link address').fill('example.com/book');
    await page.keyboard.press('Control+S');
    await saved();
    await page.frameLocator('.preview iframe').getByRole('heading', { name: 'Nail services & prices' }).waitFor({ timeout: 10000 });
    const after = (await apiCall('sections.get', { id: 'services-1' })).html;
    const want = before.replace('Our nail services', 'Nail services &amp; prices').replace('Book now', 'Book a visit').replace('href="/services"', 'href="https://example.com/book"');
    check(want !== before && after === want, `the section is now ${after}`);
    await shot('04b-section-text-1440');
  });
  await inChromium('leaving with unsaved text asks first', async () => {
    const field = page.getByRole('group', { name: 'Heading 1' }).getByRole('textbox');
    await field.fill('Half a thought');
    await page.locator('nav.side').getByRole('link', { name: 'Media' }).click();
    await button('Cancel', dialog).click();
    check((await field.inputValue()) === 'Half a thought', 'the text is gone');
    await page.locator('nav.side').getByRole('link', { name: 'Media' }).click();
    await button('Leave', dialog).click();
    await page.getByRole('heading', { name: 'Media', exact: true }).waitFor();
  });
  const leave = page.getByText('Leave without saving? Your changes will be lost.');
  /** Goes somewhere else, stays when asked, and goes there again. */
  const asks = async (field, text, go) => {
    await field.fill(text);
    await go();
    await leave.waitFor();
    check(await button('Leave', dialog).evaluate((b) => b === document.activeElement), 'the button that says yes has no focus');
    await button('Cancel', dialog.last()).click();
    await leave.waitFor({ state: 'detached' });
    check((await field.inputValue()) === text, `"${text}" is gone`);
    await go();
    await button('Leave', dialog).click();
    await field.waitFor({ state: 'detached' });
  };
  const toMenu = (name) => () => page.locator('nav.side').getByRole('link', { name, exact: true }).click();
  await inChromium('page settings, SEO and site settings ask before typed text is lost', async () => {
    await toMenu('Pages')();
    await page.getByRole('link', { name: 'Services' }).click();
    await page.locator('.sec-list li').first().waitFor();
    await asks(page.getByLabel('SEO title'), 'Half a title', () => page.goBack());
    await toMenu('SEO')();
    await asks(page.getByLabel('Title template'), '%s at %site', toMenu('Media'));
    await toMenu('Settings')();
    await asks(page.getByLabel('Tagline'), 'Half a tagline', toMenu('Media'));
    // A saved form does not ask.
    await toMenu('Settings')();
    await page.getByLabel('Tagline').fill('Nails and more');
    await page.locator('.toast', { hasText: 'Saved' }).first().waitFor({ state: 'detached' }); // the message of an earlier save
    await button('Save').click();
    await toast(/Saved/);
    await toMenu('Media')();
    await page.getByRole('heading', { name: 'Media', exact: true }).waitFor();
    check((await apiCall('site.get')).settings.tagline === 'Nails and more', 'the tagline was not saved');
  });
  await inChromium('moving a section keeps the typed title and SEO text of the page', async () => {
    const { id } = await apiCall('sections.create', { page: 'services', html: '<section><h2>Second</h2></section>' });
    await page.goto(`${base}/admin/#/s/demo/pages/services`);
    await page.getByLabel('Title', { exact: true }).fill('Our services');
    await page.getByLabel('SEO title').fill('Nail services in town');
    await button('Move down').first().click();
    await toast(/Order saved/);
    await page.locator('.sec-list li').first().getByRole('link', { name: id, exact: true }).waitFor();
    const typed = [await page.getByLabel('Title', { exact: true }).inputValue(), await page.getByLabel('SEO title').inputValue()];
    check(typed.join('|') === 'Our services|Nail services in town', `the form says ${typed}`);
    await shot('04c-page-moved-1440');
    await button('Save').first().click();
    await page.locator('.page-h').getByText('Unsaved changes').waitFor({ state: 'detached' });
    const saved = await apiCall('pages.get', { id: 'services' });
    check(saved.title === 'Our services' && saved.seo.title === 'Nail services in town' && saved.sections[0] === id, JSON.stringify(saved));
    await apiCall('sections.delete', { id });
    await apiCall('pages.update', { id: 'services', title: 'Services', seo: { title: null } });
  });
  await inChromium('the form of an entry asks before typed text is lost, and has a date', async () => {
    await apiCall('types.set', { id: 'team', def: { name: 'Team', fields: [{ name: 'photo', label: 'Photo', type: 'image' }] } });
    await page.goto(`${base}/admin/#/s/demo/items/team`);
    const title = dialog.getByLabel('Title');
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
    await dialog.getByLabel('Date').fill('2027-03-04');
    await button('Save', dialog).click();
    await title.waitFor({ state: 'detached' });
    const { entries } = await apiCall('entries.list', { type: 'team' });
    check(entries.length === 1 && entries[0].date === '2027-03-04', JSON.stringify(entries));
    await apiCall('entries.delete', { id: entries[0].id });
    await apiCall('types.delete', { id: 'team' });
    await page.reload();
  });
  await inChromium('agent adds a contact form (API)', async () => {
    await apiCall('forms.set', { id: 'contact', fields: [{ name: 'name', label: 'Name', type: 'text', required: true }, { name: 'phone', label: 'Phone', type: 'tel', required: true }, { name: 'message', label: 'Message', type: 'textarea' }] });
  });
  await inChromium('publish the draft', async () => {
    await page.locator('nav.side').getByRole('link', { name: 'Publish' }).click();
    await page.getByText('Ready to publish').waitFor({ timeout: 15000 });
    await page.locator('.pending li', { hasText: 'Services' }).first().waitFor();
    await page.getByLabel('Message').fill('Add services page');
    // Somebody else saves while the list is on the screen: it is shown before it can go live.
    await apiCall('pages.create', { slug: 'later', title: 'Saved later' });
    await page.getByRole('button', { name: 'Publish', exact: true }).click();
    await page.locator('.pending li', { hasText: 'just saved' }).getByText('Saved later').waitFor();
    check((await fetch(base + '/later')).status === 404, 'a change that nobody saw is live');
    await shot('05a-publish-again-1440');
    await apiCall('pages.delete', { id: 'later' });
    await page.reload();
    await page.getByText('Ready to publish').waitFor({ timeout: 15000 });
    await page.getByLabel('Message').fill('Add services page');
    await page.getByRole('button', { name: 'Publish', exact: true }).click();
    await toast(/Published snapshot #2/);
    await shot('05-publish-1440');
  });
  await inChromium('Cloudflare panel shows preflight results (no credentials here)', async () => {
    await page.getByRole('heading', { name: 'Publish to Cloudflare' }).waitFor();
    await page.getByRole('button', { name: 'Check account' }).click();
    await page.getByText('Account checks').waitFor({ timeout: 15000 });
    await page.locator('.issues li', { hasText: 'credentials' }).first().waitFor();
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
    await page.locator('nav.side').getByRole('link', { name: 'Forms & leads' }).click();
    await page.getByText('Ann Lee').first().waitFor();
    await page.locator('table.tbl select').first().selectOption('contacted');
    for (let i = 0; i < 40; i++) {
      if ((await apiCall('leads.list', { status: 'contacted', limit: 1 })).total === 1) break;
      if (i === 39) throw new Error('status did not change');
      await page.waitForTimeout(100);
    }
    await shot('05b-leads-1440');
  });
  await inChromium('design, media, agents screens render', async () => {
    for (const [nav, marker, file] of [['Design', 'Contrast', '06-design-1440'], ['Media', 'No media yet', '07-media-1440'], ['Agents & tokens', 'Connect an AI agent', '08-agents-1440'], ['Settings', 'Default language', '09-settings-1440']]) {
      await page.locator('nav.side').getByRole('link', { name: nav }).click();
      await page.getByText(marker).first().waitFor();
      await shot(file);
    }
  });
  await inChromium('the MCP address shown works from here, also with a domain that does not point here', async () => {
    await apiCall('site.domains.add', { domain: 'example.com' });
    await page.goto(`${base}/admin/#/s/demo/agents`);
    await page.reload();
    await page.getByRole('radio', { name: 'https://example.com/mcp' }).waitFor();
    await page.getByRole('tab', { name: 'Other MCP clients' }).click();
    await page.getByRole('button', { name: 'Fill in my token' }).click();
    const cfg = JSON.parse(await page.locator('pre.code').innerText());
    const r = await fetch(cfg.url, { method: 'POST', headers: { ...cfg.headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'site_get', arguments: {} } }) });
    const text = await r.text();
    if (r.status !== 200 || !text.includes('Demo Nails')) throw new Error(`${cfg.url} -> ${r.status} ${text.slice(0, 200)}`);
    await page.getByRole('button', { name: 'Hide token' }).click();
    await shot('08b-agents-domain-1440');
    await apiCall('site.domains.remove', { domain: 'example.com' });
  });
  await inChromium('upload a picture that is bigger than one request takes', async () => {
    await page.locator('nav.side').getByRole('link', { name: 'Media' }).click();
    // A real PNG header, then filler up to 9 MB.
    const png = Buffer.alloc(9 * 1024 * 1024, 7);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 40, 0, 0, 0, 30]);
    await page.locator('input[type=file]').setInputFiles({ name: 'Big Picture.png', mimeType: 'image/png', buffer: png });
    await page.locator('.media-card', { hasText: 'big-picture.png' }).waitFor({ timeout: 30000 });
    check((await fetch(base + '/media/big-picture.png')).status === 404, 'a picture is public before it is published');
    const back = Buffer.from(await (await fetch(base + '/media/big-picture.png', { headers: { authorization: `Bearer ${token}` } })).arrayBuffer());
    if (!back.equals(png)) throw new Error(`read back ${back.length} other bytes`);
  });
  await inChromium('command palette jumps to a section (Ctrl+K)', async () => {
    await page.keyboard.press('Control+K');
    await page.getByPlaceholder('Jump to a page, section or screen…').fill('services-1');
    await dialog.getByRole('option', { name: 'services-1' }).waitFor(); // the pages come from the server
    await page.keyboard.press('Enter');
    await page.locator('.text-group').first().waitFor({ timeout: 15000 });
  });
  await step('set up the blog from the admin', async () => {
    await page.locator('nav.side').getByRole('link', { name: 'Dashboard' }).click();
    check((await page.locator('nav.side').getByRole('link', { name: 'Blog' }).count()) === 0, 'the menu shows a blog that does not exist');
    await page.getByRole('link', { name: 'Set up a blog' }).click();
    await button('Set up a blog').click();
    await page.locator('nav.side').getByRole('link', { name: 'Blog' }).waitFor();
    await page.getByText('No articles in this language').waitFor();
    await shot('16-blog-empty-1440');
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
    await page.getByRole('link', { name: 'New article' }).click();
    const title = page.getByLabel('Title *');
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
    await toMenu('Blog')();
    await button('Leave', dialog).click();
    await page.getByRole('link', { name: 'New article' }).waitFor();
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
      const save = async () => { await button('Save draft').click(); await saved(); };
      const other = view === 'HTML' ? 'Text' : 'HTML';
      const open = async () => {
        await apiCall('entries.update', { id, fields: { body } });
        await page.goto(`${base}/admin/#/s/demo/blog/edit/${id}`);
        await shown();
      };
      const leaveIt = async () => {
        await toMenu('Blog')();
        await button('Leave', dialog).click();
        await page.getByRole('link', { name: 'New article' }).waitFor();
      };

      await open();
      await press('a drag', 'opening the article', async () => undefined, { from: 0 });
      await press('a double click', 'Save draft', save);
      await press('a drag', 'Save draft, back to the beginning', save, { from: 8, to: 2 });
      await press('a drag', 'Save draft, with a word marked', save, { marked: true });
      for (const [way, leave] of [
        ['Save draft', save],
        ['Publish and Cancel', async () => { await button('Publish').click(); await button('Cancel', dialog).click(); }],
        ['a category', () => page.getByRole('checkbox', { name: 'Stories' }).click()],
        ['the status', async () => { await page.getByLabel('Status').focus(); await page.getByLabel('Status').selectOption('published'); }],
        ['a field at the side', async () => { await page.getByLabel('Title for search engines').click(); await page.keyboard.type('S'); }],
        ...(view === 'HTML' ? [] : [['the link dialog and Cancel', async () => { await button('Link').click(); await button('Cancel', dialog).click(); }]]),
        ['the command palette and Esc', async () => { await page.locator('.search-btn').click(); await dialog.waitFor(); await page.keyboard.press('Escape'); }],
        ['the side menu and Cancel', async () => { await toMenu('Media')(); await button('Cancel', dialog).click(); }],
        [`the view ${other} and back`, async () => { await button(other).click(); await editor.waitFor({ state: 'detached' }); await button(view).click(); await editor.waitFor(); }],
        ['another screen and back', async () => { await toMenu('Media')(); await button('Leave', dialog).click(); await page.getByRole('heading', { name: 'Media', exact: true }).waitFor(); await page.goBack(); await shown(); }],
      ]) await press('a drag', way, leave);
      await leaveIt();
      await open();
      // Everything from the old cursor on.
      await press('Shift and a click', 'Save draft', save);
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
  const loaded = async (img, width) => {
    // Some load lazily. Not scrollIntoViewIfNeeded: that waits for two frames, and WebKit hardly draws a preview that is out of sight.
    await img.evaluate((x) => x.scrollIntoView({ block: 'center' }));
    for (let i = 0, w; !(w = await img.evaluate((x) => (x.complete ? x.naturalWidth : 0))) || (width && w !== width); i++) {
      check(i < 50, `${await img.getAttribute('src')} is not shown (width ${w})`);
      await page.waitForTimeout(100);
    }
  };
  await step('write an article with a cover, heading, link, list and picture, without HTML', async () => {
    await page.getByRole('link', { name: 'New article' }).click();
    await page.getByLabel('Title *').fill('Colors of the season');
    await page.getByRole('textbox', { name: /^Summary/ }).fill('Three soft colors for spring.');
    await page.getByRole('button', { name: 'Choose picture: Cover picture' }).click();
    await dialog.locator('input[type=file]').setInputFiles(picture('Cover.png'));
    await page.locator('.pic', { hasText: '/media/cover.png' }).waitFor();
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
    await page.getByLabel('Add to Categories').fill('News');
    await page.keyboard.press('Enter');
    await page.getByRole('checkbox', { name: 'News' }).waitFor();
    check(await page.getByRole('checkbox', { name: 'News' }).isChecked(), 'the new category is not chosen');
    await page.getByLabel('Date').fill('2027-03-04');
    await shot('17-article-1440');
    await button('Save draft').click();
    await saved();
    await page.waitForURL(/#\/s\/demo\/blog\/edit\/./);
    const { entries } = await apiCall('entries.list', { type: 'article' });
    check(entries.length === 1 && entries[0].status === 'draft' && entries[0].date === '2027-03-04', JSON.stringify(entries));
    const want = '<h2>Soft colors first</h2><p>Look at <a href="/services">our services</a> and choose:</p><ul><li>Blush</li><li>Cream</li></ul><img src="/media/cover-2.png" alt="Three bottles of polish">';
    check(entries[0].fields.body === want, `the body is ${entries[0].fields.body}`);
    // Nobody else can load the new pictures yet; the form, the text and the preview show them.
    for (const p of ['/media/cover.png', '/media/cover-2.png']) check((await fetch(base + p)).status === 404, `${p} is public before it is published`);
    const frame = page.frameLocator('.preview iframe');
    for (const img of [page.locator('.pic-thumb img').first(), body.locator('img'), frame.locator('img[src^="/media/cover.png"]').first(), frame.locator('img[src^="/media/cover-2.png"]')]) await loaded(img);
  });
  await step('publishing the article lists the other changes first', async () => {
    const snapshots = async () => (await apiCall('history.list', {})).snapshots.length;
    const n = await snapshots();
    await button('Publish').click();
    await dialog.getByText('This goes live too').waitFor();
    const list = await dialog.locator('.pending').innerText();
    check(/Page Blog/.test(list) && /News/.test(list) && !/Colors of the season|cover/.test(list), `the list says ${list}`);
    await shot('18-goes-live-too-1440');
    await button('Cancel', dialog).click();
    check((await snapshots()) === n, 'it was published without asking');
    await button('Publish').click();
    await dialog.getByText('This goes live too').waitFor();
    // Somebody else saves a page while the list is open.
    await apiCall('pages.update', { id: 'services', seo: { description: 'Saved while the list was open.' } });
    await button('Publish all', dialog).click();
    await dialog.locator('.pending li', { hasText: 'just saved' }).getByText('Services', { exact: true }).waitFor();
    check((await snapshots()) === n, 'it was published with a change that nobody saw');
    await shot('18b-goes-live-again-1440');
    await button('Publish all', dialog).click();
    await toast(/Published snapshot/);
    check((await snapshots()) === n + 1, 'nothing was published');
  });
  await step('the article is on /blog, in the feed, and whole on its own page', async () => {
    for (const at of ['/blog', '/blog/feed.xml', '/blog/category/news']) check((await live(at)).includes('Colors of the season'), `${at} does not show the article`);
    const html = await live('/blog/colors-of-the-season');
    for (const part of ['Soft colors first</h2>', 'href="/services"', '<li>Blush</li>', 'alt="Three bottles of polish"', '/media/cover.png', 'Three soft colors for spring.', 'News']) check(html.includes(part), `the article has no ${part}`);
    await page.locator('nav.side').getByRole('link', { name: 'Blog' }).click();
    await page.getByRole('searchbox', { name: 'Search articles' }).fill('news');
    await page.locator('table.tbl tr', { hasText: 'Colors of the season' }).getByText('Published').waitFor();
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
    await page.getByLabel('Title *').fill('New opening hours');
    await button('Save draft').click();
    await saved();
    const now = await apiCall('entries.get', { id: e.id });
    check(now.title === 'New opening hours' && now.fields.body === stored, JSON.stringify(now));
    // Also when the HTML itself is edited.
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText('<p>Bye.</p>');
    await button('Save draft').click();
    for (let i = 0; (await apiCall('entries.get', { id: e.id })).fields.body !== stored + '<p>Bye.</p>'; i++) {
      check(i < 50, 'the edited HTML was not saved as written');
      await page.waitForTimeout(100);
    }
    await page.locator('.page-h').getByText('Unsaved').waitFor({ state: 'detached' });
  });
  await step('saving asks before it overwrites what somebody else saved', async () => {
    const { entries } = await apiCall('entries.list', { type: 'article' });
    const id = entries.find((e) => e.slug === 'colors-of-the-season').id;
    await page.goto(`${base}/admin/#/s/demo/blog/edit/${id}`);
    await page.locator('.ProseMirror h2').waitFor();
    await apiCall('entries.update', { id, fields: { summary: 'Written by an agent.' } });
    await page.getByLabel('Title *').fill('Colors of the year');
    await button('Save draft').click();
    await button('Cancel', dialog).click();
    check((await apiCall('entries.get', { id })).title === 'Colors of the season', 'it was saved without asking');
    await button('Save draft').click();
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
  await inChromium('undo a change with the button on the Publish screen; the other changes stay', async () => {
    const html = (await apiCall('sections.get', { id: 'services-1' })).html;
    await apiCall('sections.patch', { id: 'services-1', ops: [{ op: 'setText', path: '0.0', text: 'A mistake' }] });
    await apiCall('pages.create', { slug: 'team', title: 'Our team' });
    await page.locator('nav.side').getByRole('link', { name: 'Publish' }).click();
    await button('Undo: Section services-1').first().click();
    const side = async (name) => (await dialog.getByRole('region', { name }).locator('li').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ')).join('|');
    await dialog.getByRole('region', { name: 'After' }).waitFor();
    check((await side('Before')) === 'Heading 1 Nail services & prices' && (await side('After')) === 'Heading 1 A mistake', `it shows ${await side('Before')} -> ${await side('After')}`);
    check(!/<\w/.test(await dialog.innerText()), 'the undo window shows HTML');
    await shot('25-undo-1440');
    await button('Show the HTML', dialog).click();
    await dialog.locator('pre', { hasText: '<h1>A mistake</h1>' }).waitFor();
    await shot('25b-undo-html-1440');
    await button('Undo', dialog).click();
    await toast(/Change undone/);
    check((await apiCall('sections.get', { id: 'services-1' })).html === html, 'the section is not as it was');
    check((await apiCall('pages.get', { id: 'team' })).title === 'Our team', 'the page made after the mistake is gone');
  });
  await inChromium('a rollback says that the draft is newer and offers to restore it; drafts survive', async () => {
    await apiCall('publish', { message: 'With a team page' });
    await apiCall('pages.create', { slug: 'soon', title: 'Not ready yet', status: 'draft' });
    // Both are published in the version that comes back, and somebody is rewriting them.
    const article = (await apiCall('entries.list', { type: 'article' })).entries.find((e) => e.title === 'Colors of the year').id;
    await apiCall('pages.update', { id: 'services', status: 'draft' });
    await apiCall('sections.patch', { id: 'services-1', ops: [{ op: 'setText', path: '0.0', text: 'Services, rewritten' }] });
    await apiCall('entries.update', { id: article, status: 'draft', fields: { summary: 'Summary, rewritten' } });
    await page.reload();
    const { snapshots } = await apiCall('history.list', {});
    await page.locator('table.tbl tr', { hasText: `#${snapshots[1].id}` }).getByRole('button', { name: 'Roll back' }).click();
    await button('Roll back', dialog).click();
    await dialog.getByText('The draft still holds the newer state').waitFor();
    await shot('26-rolled-back-1440');
    await button('Restore draft', dialog).click();
    await dialog.getByText('Kept, because a snapshot holds no drafts').waitFor();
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
    await page.locator('.top .lang select').selectOption('vi');
    await page.locator('nav.side').getByRole('link', { name: 'Tổng quan' }).click();
    await page.getByText('Bản đang chạy').waitFor();
    await shot('10-dashboard-vi-1440');
    const { entries } = await apiCall('entries.list', { type: 'article' });
    for (const [hash, marker, file] of [['blog', 'Bài viết của blog|Các bài viết', '20-blog-vi-1440'], [`blog/edit/${entries[0].id}`, 'Địa chỉ và tìm kiếm', '21-article-vi-1440'], ['pages/services/sections/services-1', 'Địa chỉ liên kết|Nội dung', '22-section-vi-1440'], ['publish', 'Những gì sẽ lên site', '23-publish-vi-1440'], ['settings', 'Biểu tượng site', '24-settings-vi-1440']]) {
      await page.goto(`${base}/admin/#/s/demo/${hash}`);
      await page.getByText(new RegExp(marker)).first().waitFor();
      await page.waitForTimeout(300);
      // The list of warnings names places like settings.icon.
      const text = await page.locator('main').evaluate((m) => { const c = m.cloneNode(true); for (const x of c.querySelectorAll('.issues')) x.remove(); return c.textContent; });
      const raw = text.match(/\b(blog|body|common|kind|pending|pic|publish|sections|settings|text)\.[a-z]\w*/i);
      check(!raw, `${hash} shows the key ${raw?.[0]}`);
      await shot(file);
    }
    await page.locator('.top .lang select').selectOption('en');
  });
  await inChromium('phone width (390): no horizontal overflow, menu works', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { entries } = await apiCall('entries.list', { type: 'article' });
    for (const [hash, file] of [['blog', '16-blog-390'], ['blog/new', '17-article-new-390'], ...entries.map((e, i) => [`blog/edit/${e.id}`, `18-article-${i + 1}-390`]), ['settings', '19-settings-390'], ['seo', '20-seo-390'], ['', '11-dashboard-390'], ['pages', '12-pages-390'], ['pages/services/sections/services-1', '13-editor-390'], ['publish', '14-publish-390'], ['leads', '15-leads-390']]) {
      await page.goto(`${base}/admin/#/s/demo/${hash}`);
      await page.locator('.page-h h1').waitFor();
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
    await dialog.locator('.media-card').first().waitFor();
    const box = await dialog.evaluate((d) => [d.getBoundingClientRect().right, d.scrollWidth - d.clientWidth]);
    check(box[0] <= 390 && box[1] <= 0, `the picture chooser is too wide: ${box}`);
    await shot('21-pictures-390');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.locator('nav.side.open').getByRole('link', { name: 'Media' }).click();
    await page.locator('.media-card').first().waitFor();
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
    await loaded(page.locator('.media-card img'), 320);
    await page.goto(`${base}/admin/#/s/second/blog/edit/${id}`);
    for (const img of [page.locator('.pic-thumb img').first(), page.locator('.ProseMirror img'), page.frameLocator('.preview iframe').locator('main img').first()]) await loaded(img, 320);
    await shot('28-second-site-1440');
    check((await fetch(`${base}/media/cover.png?site=second`)).status === 404, 'a visitor gets the draft picture of the second site');
  });
  await inChromium('publishing an article lists a new file whose name is only a part of the name of its cover', async () => {
    await apiCall('publish', { message: 'Nothing else is waiting' });
    await apiCall('media.upload', { path: 'flyer.svg.png', data: testPng(320, 200).toString('base64'), alt: 'Flyer' });
    await apiCall('media.upload', { path: 'flyer.svg', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path d="M0 0h9v9z"/></svg>').toString('base64'), alt: 'Not for the public yet' });
    const { id } = await apiCall('entries.create', { type: 'article', title: 'Our flyer', status: 'draft', fields: { cover: '/media/flyer.svg.png', body: '<p>Here it is.</p>' } });
    await page.goto(`${base}/admin/#/s/demo/blog/edit/${id}`);
    await button('Publish').click();
    await dialog.getByText('This goes live too').waitFor();
    const files = await dialog.locator('.pending code').allInnerTexts();
    check(files.join('|') === 'flyer.svg', `the list says ${files}`);
    await shot('29-similar-file-1440');
    await button('Cancel', dialog).click();
    check((await fetch(base + '/media/flyer.svg')).status === 404, 'the file is public without a yes');
  });
  await inChromium('a restored page and a draft article that took its address can both be opened', async () => {
    const blog = (await apiCall('pages.list', {})).pages.find((p) => p.path === '/blog').id;
    await apiCall('pages.create', { id: 'spring', slug: 'spring', title: 'Spring page', parent: blog });
    await apiCall('sections.create', { page: 'spring', html: '<section><h2>Text of the spring page</h2></section>' });
    const { snapshot } = await apiCall('publish', { message: 'With a spring page' });
    await apiCall('pages.delete', { id: 'spring' });
    const { id } = await apiCall('entries.create', { type: 'article', slug: 'spring', title: 'Spring article', status: 'draft', fields: { body: '<p>Text of the spring article</p>' } });
    await page.goto(`${base}/admin/#/s/demo/publish`);
    await page.locator('table.tbl tr', { hasText: `#${snapshot}` }).getByRole('button', { name: 'Restore draft' }).click();
    await button('Restore draft', dialog).click();
    await dialog.getByText('has the address spring, so this draft is now spring-draft').waitFor();
    await shot('30-new-address-1440');
    await button('OK', dialog).click();
    const frame = page.frameLocator('.preview iframe');
    await page.goto(`${base}/admin/#/s/demo/blog/edit/${id}`);
    await frame.getByText('Text of the spring article').waitFor();
    await page.goto(`${base}/admin/#/s/demo/pages/spring`);
    await frame.getByText('Text of the spring page').waitFor();
    for (const [at, text] of [['/blog/spring', 'Text of the spring page'], ['/blog/spring-draft', 'Text of the spring article']]) {
      const r = await apiCall('preview.render', { path: at });
      check(r.status === 200 && r.html.includes(text), `the preview of ${at} does not show "${text}"`);
    }
  });
  // Expected noise: the sandboxed preview frame may not run scripts; the unsafe-HTML step gets a 400 on purpose.
  const relevant = consoleErrors.filter((e) => !/favicon|frame is sandboxed|status of 400/.test(e));
  await step('no console errors or CSP violations', async () => {
    if (relevant.length) throw new Error(relevant.slice(0, 5).join(' | '));
  });
} catch {
  failed = true;
  for (const p of browser.contexts().flatMap((c) => c.pages())) await p.screenshot({ path: path.join(out, 'failed.png') }).catch(() => undefined);
} finally {
  await browser.close();
  server.kill();
  await ended; // Windows removes no file that a program has open
  fs.writeFileSync(path.join(out, 'e2e-results.json'), JSON.stringify({ results, consoleErrors, serverLog: serverLog.slice(-4000) }, null, 2));
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
console.log(`${results.filter((r) => r.ok).length}/${results.length} steps passed · screenshots in ${out}`);
process.exit(failed ? 1 : 0);
