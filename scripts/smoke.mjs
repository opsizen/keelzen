// Smoke test of a fresh Keelzen installation, whatever it runs on (Node, Docker, Workers):
//   npm run smoke -- <url> --setup-key <key> [--wait <seconds>]
// It does what a newcomer and an agent do: first-run setup, MCP connection, tools, guide, four pages with a menu and colors,
// publish, visitor posts the form, the lead arrives, a picture is uploaded and shown on a published page in every size, edit,
// publish, one more page, a blog with three articles and its feed, an article is edited and rolled back, undo, a file is sold and
// downloaded, the admin UI is served, somebody signs in there and publishes, and the site is rolled back to its first version.
// The sale needs the practice PayPal: npm run paypal:practice, and KEELZEN_PAYPAL_URL for the server. Without it the step is left out.
// The admin is used in a browser: the Chrome of CHROME_PATH, or else the Chromium of Playwright. Without one the smoke test sends the
// requests that the screens of the admin send, and the names of these steps say so.
// The installation must be new (the setup page works once). With --wait it first asks /healthz until the server is up, for at most
// that long. Prints one line per step, and exits non-zero at the first one that fails, with the answer it got.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const check = (ok, message) => { if (!ok) throw new Error(message); };
/** Why something failed. The message of fetch is only "fetch failed"; its cause says more. */
const why = (e) => `${e?.message ?? e}${e?.cause ? ` (${e.cause.message || e.cause.code || e.cause})` : ''}`;
/** The beginning of an answer in one line, without the markup of a page. */
const said = (text) => text.replace(/<(style|script)\b.*?<\/\1>|<[^>]+>/gs, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) || 'an empty answer';

/** A PNG with a color gradient. */
export function testPng(width, height) {
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set([(x * 255) / width, (y * 255) / height, 160], y * (1 + width * 3) + 1 + x * 3);
  const chunk = (type, data) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0);
    b.write(type, 4, 'latin1');
    b.set(data, 8);
    b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8); // 8 bits, RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Every picture address in the HTML of a page: <img src> and all sizes in srcset. */
export const pictureUrls = (html) => [...new Set([...html.matchAll(/<img[^>]+src="(\/media\/[^"]+)"/g)].map((m) => m[1]).concat([...html.matchAll(/srcset="([^"]+)"/g)].flatMap((m) => m[1].split(', ').map((s) => s.split(' ')[0]))))];

/** The browser for the admin: the program in CHROME_PATH, else the newest Chromium that Playwright has installed, else undefined. */
export function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const dir = process.env.PLAYWRIGHT_BROWSERS_PATH || (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright') : path.join(os.homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright'));
  const cands = fs.existsSync(dir) ? fs.readdirSync(dir).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1])) : [];
  for (const c of cands) for (const rel of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe', 'chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) {
    const p = path.join(dir, c, rel);
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

/** The admin as a person uses it, in the browser `chrome`. */
function adminInBrowser(base, chrome) {
  let browser;
  let page;
  const errors = [];
  /** When something does not appear, say what the screen shows instead. */
  const see = async (fn) => {
    try {
      return await fn();
    } catch (e) {
      const text = await page?.locator('body').innerText({ timeout: 1000 }).catch(() => '');
      throw new Error(`${e.message.split('\n')[0]} The admin shows: ${said(text ?? '')}${errors.length ? `; errors in the browser: ${errors.slice(0, 3).join(' | ')}` : ''}`);
    }
  };
  return {
    signIn: (token) => see(async () => {
      const { chromium } = await import('playwright-core');
      browser = await chromium.launch({ executablePath: chrome });
      page = await browser.newPage({ locale: 'en-US' }); // the admin takes its language from the browser
      page.setDefaultTimeout(15_000);
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${base}/admin/`);
      await page.getByPlaceholder('kz_…').fill(token);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.locator('.menu .switch', { hasText: 'Smoke Test Studio' }).waitFor(); // the only site there is opens at once
      await page.locator('nav.m').getByRole('link', { name: 'Pages', exact: true }).waitFor();
    }),
    /** From the bar at the top: the list of changes, a note for the history, and the button that takes them live. */
    publish: ({ title }, message) => see(async () => {
      await page.reload();
      await page.locator('.bar .state-n').click();
      const panel = page.locator('dialog.panel[open]');
      await panel.locator('.ch', { hasText: title }).first().waitFor();
      await panel.getByRole('button', { name: 'Add a note for the history' }).click();
      await panel.getByRole('textbox').fill(message);
      await panel.getByRole('button', { name: /^Publish \d+ changes?$/ }).click();
      await panel.getByText('Your changes are live').waitFor();
    }),
    close: () => browser?.close(),
  };
}

/** The requests that the admin sends to sign in and to publish (admin/src/lib/api.ts), for a machine without a browser. */
function adminByRequests(base) {
  let token;
  const send = async (at, init) => {
    const r = await fetch(base + at, init);
    const text = await r.text();
    let json;
    try { json = JSON.parse(text); } catch { /* shown below */ }
    check(r.status === 200 && json && json.ok !== false, `${at} answered ${r.status}: ${json?.error ? JSON.stringify(json.error) : said(text)}`);
    return json;
  };
  const call = async (name, input = {}) => (await send(`/api/cmd/${name}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-keelzen-site': 'smoke' }, body: JSON.stringify(input) })).data;
  return {
    signIn: async (t) => {
      token = t;
      const me = await call('auth.whoami');
      check(me.scopes.includes('admin'), `the token of the setup may only ${me.scopes.join(', ')}`);
      const { commands } = await send('/api/commands', { headers: { authorization: `Bearer ${token}` } });
      check(commands.some((c) => c.name === 'publish'), 'the admin gets no command to publish');
      const { sites } = await call('site.list');
      check(sites.some((s) => s.slug === 'smoke'), `the admin does not list the site: ${JSON.stringify(sites)}`);
    },
    publish: async ({ section }, message) => {
      const report = await call('validate');
      check(report.ok, `the draft is not ready to publish: ${JSON.stringify(report.errors)}`);
      const pending = await call('publish.pending');
      check(pending.changed.some((r) => r.id === section), `${section} is not among the changes that go live: ${JSON.stringify(pending)}`);
      await call('publish', { message, review: pending.review });
    },
    close: () => undefined,
  };
}

/**
 * Run every step against `url`; resolves to {token, site} of the new installation, rejects at the first failure. `wait`: seconds that
 * the server may take to start. `chrome`: the program of the browser for the admin (findChrome); without it only its requests are sent.
 */
export async function runSmoke(url, { setupKey, wait = 0, chrome, log = console.log } = {}) {
  const base = url.replace(/\/+$/, '');
  const step = async (name, fn) => {
    const t0 = Date.now();
    try {
      const r = await fn();
      log(`ok   ${name} (${Date.now() - t0} ms)`);
      return r;
    } catch (e) {
      log(`FAIL ${name}: ${why(e)}`);
      throw e;
    }
  };
  const page = async (at) => {
    const r = await fetch(base + at, { redirect: 'manual' });
    return { status: r.status, headers: r.headers, text: await r.text() };
  };
  /** Read a page that has to be there, with every text of `yes` and none of `no`. */
  const shows = async (at, yes, no = []) => {
    const p = await page(at);
    check(p.status === 200, `GET ${at} answered ${p.status}: ${said(p.text)}`);
    for (const s of yes) check(p.text.includes(s), `GET ${at} does not show "${s}": ${said(p.text)}`);
    for (const s of no) check(!p.text.includes(s), `GET ${at} shows "${s}": ${said(p.text)}`);
    return p;
  };
  /** Ask for a page that must not be there. */
  const gone = async (at, why) => {
    const p = await page(at);
    check(p.status === 404, `${why}: GET ${at} answered ${p.status} ${said(p.text)}`);
  };
  /** Ask for an address of the site while nothing is published: visitors and search engines get the plain page and no word of the draft. */
  const unpublished = async (at) => {
    const p = await page(at);
    check(p.status === 503 && p.text.includes('This website is not published yet'), `GET ${at} answered ${p.status} before the first publish: ${said(p.text)}`);
    check(p.headers.get('x-robots-tag') === 'noindex', `GET ${at} lets search engines keep the page of an unpublished website`);
    check(!p.text.includes('Smoke Test Studio'), `GET ${at} names the website before the first publish: ${said(p.text)}`);
  };
  const setup = (key) => fetch(`${base}/_kz/setup`, { method: 'POST', body: new URLSearchParams({ name: 'Smoke Test Studio', slug: 'smoke', ...(key ? { key } : {}) }) });

  if (wait) {
    await step('wait for the server to start', async () => {
      for (const end = Date.now() + wait * 1000; ; await new Promise((r) => setTimeout(r, 500))) {
        let answer;
        try {
          const r = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(5000) });
          if (r.ok) return;
          answer = `it answered ${r.status}: ${said(await r.text())}`;
        } catch (e) {
          answer = why(e);
        }
        check(Date.now() < end, `${base}/healthz was not up after ${wait} s, the output of the server says why; the last try: ${answer}`);
      }
    });
  }

  const token = await step('first-run setup', async () => {
    const open = await page('/_kz/setup');
    check(open.status !== 302, 'this installation is already set up; the smoke test needs a new one (an empty data directory).');
    check(open.status === 200, `GET /_kz/setup answered ${open.status}: ${said(open.text)}`);
    const none = (await setup()).status;
    check(none === 403, `the setup without a key answered ${none}, not 403`);
    if (setupKey) {
      const wrong = (await setup(`${setupKey}-wrong`)).status;
      check(wrong === 403, `the setup with a wrong key answered ${wrong}, not 403`);
    }
    const r = await setup(setupKey);
    const html = await r.text();
    const found = /kz_[A-Za-z0-9_-]{20,}/.exec(html)?.[0];
    check(r.status === 200 && found, `setup answered ${r.status}${r.status === 403 ? ' (wrong or missing --setup-key)' : ''}: ${said(html)}`);
    await unpublished('/');
    return found;
  });

  const admin = chrome ? adminInBrowser(base, chrome) : adminByRequests(base);
  const how = chrome ? 'in a browser' : 'by its requests, without a browser';
  const client = new Client({ name: 'keelzen-smoke', version: '1.0.0' });
  await step('connect to /mcp', async () => {
    const denied = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    check(denied.status === 401, `/mcp without a token answered ${denied.status}, not 401`);
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  });
  const tool = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    check(!r.isError, `${name}: ${JSON.stringify(r.structuredContent?.error ?? r.content)}`);
    return r.structuredContent.data;
  };
  try {
    await step('list the tools', async () => {
      const names = (await client.listTools()).tools.map((t) => t.name);
      for (const n of ['site_guide', 'pages_create', 'sections_create', 'menus_set', 'tokens_update', 'forms_create', 'media_upload', 'blog_setup', 'entries_create', 'entries_update', 'publish', 'undo', 'rollback', 'leads_list', 'products_versions_upload', 'orders_get'])
        check(names.includes(n), `tool ${n} is missing among ${names.join(', ')}`);
    });
    await step('read the guide', async () => {
      const g = await tool('site_guide');
      check(g.skill.includes(`${base}/mcp`), `the guide does not name ${base}/mcp but ${/https?:\/\/\S+\/mcp/.exec(g.skill)?.[0] ?? 'no address'}`);
    });
    const section = (id, heading, more = '') => `<section data-kz-section="${id}" class="kz-section"><div class="kz-container kz-stack"><h1>${heading}</h1><p>Written by the smoke test.</p>${more}</div></section>`;
    const contact = (heading) => section('smoke-contact', heading, '<kz-form name="smoke"></kz-form>');
    const COLOR = '#1b5e4b';
    const PAGES = [['/', 'Home', 'A studio for tests'], ['/services', 'Services', 'What we test'], ['/about', 'About', 'Who we are'], ['/smoke-page', 'Contact', 'First version']];
    await step('make four pages with a menu, colors and a form', async () => {
      await tool('forms_create', { id: 'smoke', fields: [{ name: 'name', label: 'Name', type: 'text', required: true }, { name: 'message', label: 'Message', type: 'textarea' }] });
      const [[, , home], ...others] = PAGES;
      await tool('sections_update', { id: 'home-hero', html: section('home-hero', home) }); // the setup made this page
      for (const [href, title, heading] of others) {
        const slug = href.slice(1);
        await tool('pages_create', { slug, title, seo: { description: 'A page made by the Keelzen smoke test to prove that publishing works.' } });
        await tool('sections_create', slug === 'smoke-page' ? { id: 'smoke-contact', page: slug, html: contact(heading) } : { id: `${slug}-text`, page: slug, html: section(`${slug}-text`, heading) });
      }
      await tool('menus_set', { name: 'main', items: PAGES.map(([href, label]) => ({ href, label })) });
      await tool('tokens_update', { patch: { colors: { primary: COLOR } } });
      for (const [href] of PAGES) await unpublished(href);
      await gone('/sitemap.xml', 'there is a sitemap before the first publish');
    });
    const first = await step('publish', () => tool('publish', { message: 'Smoke test: first version' }));
    await step('read the four live pages', async () => {
      for (const [href, , heading] of PAGES) {
        const { text } = await shows(href, [heading, `--kz-primary:${COLOR}`]);
        const menu = /<ul class="kzh-nav">.*?<\/ul>/s.exec(text)?.[0] ?? 'no menu';
        for (const [to, label] of PAGES) check(menu.includes(`<a href="${to}"`) && menu.includes(`>${label}</a>`), `the menu of ${href} does not lead to ${label}: ${menu}`);
      }
      await shows('/smoke-page', ['name="_form" value="smoke"']);
    });
    await step('post the form and find the lead', async () => {
      const r = await fetch(`${base}/_kz/lead`, { method: 'POST', headers: { accept: 'application/json' }, body: new URLSearchParams({ _form: 'smoke', _kz_page: '/smoke-page', name: 'Sam Visitor', message: 'Hello from the smoke test' }) });
      const text = await r.text();
      check(r.status === 200, `the form answered ${r.status}: ${said(text)}`);
      const j = JSON.parse(text);
      check(j.ok, `the form was refused: ${JSON.stringify(j.error)}`);
      const { leads } = await tool('leads_list', { form: 'smoke' });
      check(leads.some((l) => l.id === j.id && l.fields.name === 'Sam Visitor'), `the lead ${j.id} is not in leads_list: ${JSON.stringify(leads)}`);
    });
    await step('upload a picture and show it on a published page', async () => {
      const png = testPng(640, 400);
      const up = await tool('media_upload', { path: 'smoke/picture.png', data: png.toString('base64'), alt: 'A color gradient' });
      check(up.width === 640 && up.height === 400, `the picture was stored as ${up.width}x${up.height}`);
      await tool('sections_create', { id: 'smoke-picture', page: 'smoke-page', html: `<section data-kz-section="smoke-picture" class="kz-section"><div class="kz-container"><img src="${up.src}"></div></section>` });
      await tool('publish', { message: 'Smoke test: a picture' });
      const urls = pictureUrls((await page('/smoke-page')).text);
      check(urls.includes(up.src), `the picture ${up.src} is not on the page: ${urls.join(', ') || 'no picture'}`);
      for (const u of urls) {
        const r = await fetch(base + u);
        check(r.status === 200 && r.headers.get('content-type')?.startsWith('image/'), `${u} answered ${r.status} ${r.headers.get('content-type')}`);
        const bytes = Buffer.from(await r.arrayBuffer());
        check(bytes.length > 0 && (u !== up.src || bytes.equals(png)), `${u} is not the picture that was uploaded but ${bytes.length} other bytes`);
      }
    });
    await step('edit, publish and see the change without a restart', async () => {
      await tool('sections_update', { id: 'smoke-contact', html: contact('Second version') });
      await shows('/smoke-page', ['First version'], ['Second version']); // not live before publishing
      await tool('publish', { message: 'Smoke test: second version' });
      await shows('/smoke-page', ['Second version'], ['First version']);
    });
    await step('add a page to the published site', async () => {
      await tool('pages_create', { slug: 'smoke-later', title: 'Prices', seo: { description: 'A page that the Keelzen smoke test adds when the site is already live.' } });
      await tool('sections_create', { id: 'smoke-later-text', page: 'smoke-later', html: section('smoke-later-text', 'Added later') });
      await tool('menus_set', { name: 'main', items: [...PAGES.map(([href, label]) => ({ href, label })), { href: '/smoke-later', label: 'Prices' }] });
      await gone('/smoke-later', 'the new page is public before publishing');
      await tool('publish', { message: 'Smoke test: one more page' });
      await shows('/smoke-later', ['Added later']);
      await shows('/', ['<a href="/smoke-later"']);
    });
    const { article, before } = await step('set up a blog, write three articles and read the feed', async () => {
      await tool('blog_setup', { categories: ['News', 'Guides'], authors: ['Robin Example'] });
      const { src } = await tool('media_upload', { path: 'smoke/cover.png', data: testPng(800, 450).toString('base64'), alt: 'A cover' });
      const made = [];
      for (const [title, category] of [['First article', 'news'], ['Second article', 'guides'], ['Third article', 'news']])
        made.push(await tool('entries_create', { type: 'article', title, fields: { summary: `${title} in short.`, cover: src, body: `<p>${title} of the smoke test.</p><img src="${src}">`, categories: [category], author: 'robin-example' } }));
      const { snapshot } = await tool('publish', { message: 'Smoke test: a blog' });
      const all = ['First article', 'Second article', 'Third article'];
      await shows('/blog', all);
      for (const t of all) await shows(`/blog/${t.toLowerCase().replace(' ', '-')}`, [`${t} of the smoke test.`, '"BlogPosting"', 'width="800"']);
      await shows('/blog/category/news', ['First article', 'Third article'], ['Second article']);
      await shows('/blog/author/robin-example', all);
      const feed = await shows('/blog/feed.xml', ['<rss version="2.0"', ...all]);
      check(feed.headers.get('content-type')?.startsWith('application/rss+xml'), `the feed is ${feed.headers.get('content-type')}`);
      const items = feed.text.split('<item>').length - 1;
      check(items === 3, `the feed has ${items} articles, not 3`);
      return { article: made[0].id, before: snapshot };
    });
    const [OLD, NEW] = ['First article of the smoke test.', 'First article, written again.'];
    await step('edit an article and publish it', async () => {
      await tool('entries_update', { id: article, fields: { summary: 'A new summary.', body: `<p>${NEW}</p>` } });
      await shows('/blog/first-article', [OLD], [NEW]); // not live before publishing
      await tool('publish', { message: 'Smoke test: an article edited' });
      await shows('/blog/first-article', [NEW], [OLD]);
      await shows('/blog/feed.xml', ['A new summary.'], ['First article in short.']);
    });
    await step('roll back the article', async () => {
      await tool('rollback', { snapshot: before });
      await shows('/blog/first-article', [OLD], [NEW]);
      await shows('/blog/feed.xml', ['First article in short.'], ['A new summary.']);
    });
    await step('undo an edit and keep another one', async () => {
      await tool('sections_update', { id: 'smoke-contact', html: contact('A mistake') });
      await tool('publish', { message: 'Smoke test: a mistake' });
      await shows('/smoke-page', ['A mistake']);
      await tool('undo');
      await tool('publish', { message: 'Smoke test: without the mistake' });
      await shows('/smoke-page', ['Second version', '/media/smoke/picture.png'], ['A mistake']);
    });
    if ((await tool('paypal_get')).mode !== 'practice') log('left out: sell a file and download it (the server runs without the practice PayPal, KEELZEN_PAYPAL_URL)');
    else await step('sell a file and download it', async () => {
      // More than one part, and nothing that a page or an archive would have.
      const file = crypto.randomBytes(5 * 1024 * 1024 + 11), PART = 4 * 1024 * 1024, sha256 = crypto.createHash('sha256').update(file).digest('hex'), what = { product: 'smoke-guide', version: '1.0.0' };
      await tool('products_set', { id: 'smoke-guide', name: 'Smoke guide', currency: 'USD', price: 1900 });
      for (let i = 0; i * PART < file.length; i++) await tool('products_versions_upload', { ...what, file: 'smoke guide.zip', index: i, data: file.subarray(i * PART, (i + 1) * PART).toString('base64') });
      const up = await tool('products_versions_upload', { ...what, file: 'smoke guide.zip', done: true, sha256 });
      check(up.done && up.size === file.length, `the file was stored as ${JSON.stringify(up)}`);
      await tool('products_versions_set', { ...what, notes: '- Sold by the smoke test' });
      await tool('products_versions_release', { ...what, notify: false });
      await tool('products_set', { id: 'smoke-guide', onSale: true });
      await tool('sections_create', { id: 'smoke-buy', page: 'services', html: section('smoke-buy', 'Smoke guide', '<kz-slot name="product" of="smoke-guide"></kz-slot><kz-slot name="product" of="smoke-guide" show="versions"></kz-slot>') });
      await tool('publish', { message: 'Smoke test: a product' });
      const { text } = await shows('/services', ['$19', 'Sold by the smoke test'], ['smoke guide.zip']);
      const checkout = /href="(\/_kz\/shop\/checkout[^"]*)"/.exec(text)?.[1]?.replaceAll('&amp;', '&');
      check(checkout, `the page has no button to buy: ${said(text)}`);
      const form = await shows(checkout, ['$19']);
      const fields = Object.fromEntries([...form.text.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]));
      const go = await fetch(`${base}/_kz/shop/checkout`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ ...fields, email: 'buyer@example.com' }) });
      check(go.status === 303, `the checkout answered ${go.status}: ${said(await go.text())}`);
      const paypal = new URL(go.headers.get('location'));
      const paid = await fetch(`${paypal.origin}/checkoutnow`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ token: paypal.searchParams.get('token'), how: 'pay' }) });
      check(paid.status === 303, `the practice PayPal answered ${paid.status}`);
      const back = await fetch(paid.headers.get('location'), { redirect: 'manual' }), own = back.headers.get('location');
      check(back.status === 303 && own?.startsWith('/_kz/shop/o/'), `the buyer who paid is not led to the download: ${back.status} ${said(await back.text())}`);
      const order = await shows(own, ['Smoke guide', '$19', sha256]);
      const href = /href="(\/_kz\/shop\/o\/[^"]+\/1\.0\.0\/[^"]+)"/.exec(order.text)?.[1];
      check(href, `the page of the order has no download: ${said(order.text)}`);
      const whole = await fetch(base + href), bytes = Buffer.from(await whole.arrayBuffer());
      check(whole.status === 200 && bytes.equals(file), `the download answered ${whole.status} with ${bytes.length} bytes, which are not the file`);
      const part = await fetch(base + href, { headers: { range: 'bytes=4194300-4194310' } }), middle = Buffer.from(await part.arrayBuffer());
      check(part.status === 206 && middle.equals(file.subarray(4194300, 4194311)), `a part of the download answered ${part.status} with ${middle.length} bytes`);
      const wrong = await fetch(base + href.replace(/.(?=\/1\.0\.0\/)/, (x) => (x === '0' ? '1' : '0')));
      check(wrong.status === 404, `a wrong link answered ${wrong.status}`);
      const { orders: [sold] } = await tool('orders_list', { product: 'smoke-guide' });
      check(sold?.status === 'paid' && sold.downloads.count === 1, `the order is ${JSON.stringify(sold)}`);
      for (const end = Date.now() + 15_000; ; await new Promise((r) => setTimeout(r, 200))) {
        const { emails } = await tool('orders_get', { id: sold.id });
        if (emails.buyer?.status === 'sent' && emails.seller?.status === 'sent') break;
        check(Date.now() < end, `the emails about the order did not go out: ${JSON.stringify(emails)}`);
      }
    });
    await step('/admin/ serves the built admin', async () => {
      const p = await page('/admin/');
      const script = /<script[^>]+src="(\/admin\/assets\/[^"]+\.js)"/.exec(p.text)?.[1];
      check(p.status === 200 && script, `/admin/ answered ${p.status} without the built admin (npm run build:admin): ${said(p.text)}`);
      const csp = p.headers.get('content-security-policy');
      check(csp?.includes("script-src 'self'"), `the content security policy of /admin/ is ${csp}`);
      const js = await page(script);
      check(js.status === 200 && js.headers.get('content-type')?.includes('javascript'), `${script} answered ${js.status} ${js.headers.get('content-type')}`);
    });
    await step(`sign in to the admin ${how}`, () => admin.signIn(token));
    await step(`publish in the admin ${how}`, async () => {
      await tool('sections_update', { id: 'smoke-contact', html: contact('Published in the admin') });
      const message = 'Smoke test: published in the admin';
      await admin.publish({ section: 'smoke-contact', title: 'Contact' }, message);
      const [{ message: kept }] = (await tool('history_list')).snapshots;
      check(kept === message, `the history has the note "${kept}"`);
      await shows('/smoke-page', ['Published in the admin'], ['Second version']);
    });
    await step('roll back to the first version', async () => {
      await tool('rollback', { snapshot: first.snapshot });
      await shows('/smoke-page', ['First version'], ['Published in the admin']);
      await gone('/smoke-later', 'the page that was added later is still there');
    });
  } finally {
    await admin.close();
    await client.close();
  }
  return { token, site: 'smoke' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { 'setup-key': { type: 'string' }, wait: { type: 'string' } } });
  // PowerShell drops the "--" of "npm run smoke -- ...", and the key and the seconds then arrive as bare words.
  const [url, setupKey = values['setup-key'], wait = values.wait ?? '0', ...more] = positionals;
  if (!url || more.length || !/^\d+$/.test(wait)) {
    console.error('Usage: npm run smoke -- <url> --setup-key <key> [--wait <seconds>]');
    process.exit(2);
  }
  runSmoke(url, { setupKey, wait: Number(wait), chrome: findChrome() }).then(() => console.log(`smoke: ${url} works`), (e) => {
    console.error(`smoke: ${url} failed: ${why(e)}`);
    process.exitCode = 1;
  });
}
