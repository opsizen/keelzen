// How a buyer finds the page with the downloads (shop-links.test.ts): the easy address /my-downloads, which gives way to what the website has there, the links to it in menus and texts, and those at the
// checkout, on the page of an order and in the receipt. And where that page says that new versions come. Against the practice PayPal (scripts/paypal-practice.mjs), with a set clock.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportSite } from '../src/export/static.js';
import { longDownloads } from '../src/core/urls.js';
import { t } from '../src/i18n/access.js';
import { chrome, inPage, launch, listen } from './browser.js';
import { hero, makeEnv, released, withoutPractice, type Env } from './helpers.js';

const { startPractice } = await import(new URL('../scripts/paypal-practice.mjs', import.meta.url).href);
const PAGE = '/_kz/shop/downloads', EASY = '/my-downloads', START = '2027-01-31T09:00:00.000Z', LANGUAGES = ['en', 'de', 'es', 'fr', 'hi', 'ja', 'nb', 'vi', 'zh'];
const RESEND = { provider: 'resend', from: 'Demo Salon <shop@example.com>', to: ['owner@example.com'], secret: 're_0123456789abcdef' };
const DARK = {
  primary: '#f5b841', 'primary-ink': '#14100b', accent: '#7dd3fc', 'accent-ink': '#0b1220', ink: '#f4f1ea', 'ink-soft': '#d6d3cb', muted: '#a8a59c',
  surface: '#0e1116', 'surface-alt': '#1a1f27', 'surface-dark': '#05070a', border: '#2a313c', success: '#4ade80', warning: '#fbbf24', danger: '#f87171',
};

let env: Env, paypal: any, clock: { now: Date };
afterEach(async () => { vi.restoreAllMocks(); env?.close(); await paypal?.stop(); paypal = undefined; });

/** A published website, without a product. */
async function site(locales = ['en', 'de']) {
  clock = { now: new Date(START) };
  paypal = await startPractice();
  env = await makeEnv({ now: () => clock.now, paypal: paypal.url, locales });
  vi.spyOn(env.platform, 'log').mockImplementation(() => undefined);
  await env.ok('publish', {});
}
const product = () => env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900 });
/** The same with a guide on sale. */
async function shop(locales?: string[]) {
  await site(locales);
  await product();
  await released(env.ok, 'guide');
  await env.ok('products.set', { id: 'guide', onSale: true });
}
/** An email service; `to`: what somebody got. */
async function service() {
  const got: any[] = [];
  env.platform.notifier.fetchImpl = (async (_: string, init: any) => { got.push(JSON.parse(init.body)); return Response.json({ id: String(got.length) }); }) as any;
  await env.ok('notifications.set', RESEND);
  return { to: (who: string) => got.filter((m) => m.to.includes(who)) };
}
const html = async (at: string) => (await env.get(at)).text();
const answer = async (at: string, host?: string) => { const r = await env.get(at, host); return [r.status, r.headers.get('location'), r.headers.get('cache-control')]; };
const LEADS = (lang: string) => [302, `${PAGE}?lang=${lang}`, 'no-store'];
const checkout = (lang = 'en') => `/_kz/shop/checkout?product=guide&lang=${lang}`;
let ip = 0;
const post = (at: string, fields: Record<string, string>) =>
  env.app.request(at, { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/x-www-form-urlencoded', 'x-test-ip': `198.51.100.${++ip % 250}` }, body: new URLSearchParams(fields).toString() });
const pay = async (r: Response): Promise<string> => {
  expect(r.status, await r.clone().text()).toBe(303);
  const back = new URL(paypal.choose(paypal.orders.get(new URL(r.headers.get('location')!).searchParams.get('token')), 'pay'));
  return (await env.get(back.pathname + back.search)).headers.get('location')!;
};
/** Buys and pays; the answer is the private page. */
async function buy(email: string, lang = 'en'): Promise<string> {
  const fields = Object.fromEntries([...(await html(checkout(lang))).matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
  return pay(await post('/_kz/shop/checkout', { ...fields, email }));
}
const count = (text: string, part: string) => text.split(part).length - 1;
const arrived = async (mail: { to: (who: string) => any[] }, who: string, n = 1) => { await expect.poll(() => mail.to(who).length).toBe(n); return mail.to(who).at(-1); };

describe('the easy address', () => {
  it('leads to the page in the language that it names on a website with a product, and is not there without one', async () => {
    await site();
    const none = [404, null, 'public, max-age=0, must-revalidate'];
    for (const at of [EASY, `/de${EASY}`]) expect(await answer(at), at).toEqual(none);
    // The page that said so stands in the cache; the product comes without a publish.
    await product();
    expect(await answer(EASY)).toEqual(LEADS('en'));
    for (const [at, lang] of [[`/de${EASY}`, 'de'], [`${EASY}/`, 'en'], ['/My-Downloads?from=card', 'en'], [`/de${EASY}/`, 'de']] as const) expect(await answer(at), at).toEqual(LEADS(lang));
    expect((await env.app.request(EASY, { method: 'HEAD', headers: { host: 'demo.test' } })).status).toBe(302);
    expect(await html(`${PAGE}?lang=de`)).toContain('<html lang="de"');
    for (const at of [`/fr${EASY}`, `/en${EASY}`, `/about${EASY}`, `${EASY}-2`]) expect((await env.get(at)).status, at).toBe(404);
    await env.ok('products.delete', { id: 'guide' });
    for (const at of [EASY, `/de${EASY}`]) expect(await answer(at), at).toEqual(none);
  });

  it('goes to the main domain first, as pages do', async () => {
    await shop();
    for (const domain of ['www.example.com', 'shop.example.com']) await env.ok('site.domains.add', { domain });
    await env.ok('site.update', { patch: { primaryDomain: 'www.example.com', redirectToPrimary: true } });
    await env.ok('publish', {});
    const page = await answer('/?a=1', 'shop.example.com');
    expect(page).toEqual([301, 'https://www.example.com/?a=1', 'public, max-age=0, must-revalidate']);
    expect(await answer(`/de${EASY}?a=1`, 'shop.example.com')).toEqual([301, `https://www.example.com/de${EASY}?a=1`, page[2]]);
    expect(await answer(`/de${EASY}?a=1`, 'www.example.com')).toEqual(LEADS('de'));
  });

  it('gives way to a page, an entry and a redirect of the website, and the checkout, the order and the email still open the page', async () => {
    await shop(['en']);
    const mail = await service(), home = await buy('jo@example.com'), sent = await arrived(mail, 'jo@example.com');
    const short = async () => (await env.ok('shop.get')).downloads;
    expect(await short()).toEqual({ path: PAGE, short: EASY, taken: [], inDraft: [] });
    /** The way of a buyer stays, whatever stands at the easy address. */
    const still = async (what: string) => {
      const links = [/href="([^"]*shop\/downloads[^"]*)"/.exec(await html(checkout())), /href="([^"]*shop\/downloads[^"]*)"/.exec(await html(home)), /(https?:\/\/\S*shop\/downloads\S*)/.exec(sent.text)].map((m) => new URL(m![1]!, 'http://demo.test'));
      for (const u of links) expect(await html(u.pathname + u.search), what).toContain(t('en', 'shop.links.send'));
      expect(await short(), what).toEqual({ path: PAGE, short: null, taken: ['en'], inDraft: ['en'] });
    };
    await env.ok('pages.create', { id: 'own', slug: 'my-downloads', title: 'Price lists' });
    await env.ok('sections.create', { id: 'own-text', page: 'own', html: hero('own-text', 'All price lists') });
    // A draft hides nothing.
    expect([await answer(EASY), (await short()).short]).toEqual([LEADS('en'), EASY]);
    await env.ok('publish', {});
    expect([(await env.get(EASY)).status, (await html(EASY)).includes('All price lists')]).toEqual([200, true]);
    await still('a page');

    await env.ok('pages.delete', { id: 'own' });
    await env.ok('types.set', { id: 'help', def: { name: 'Help', url: '/{slug}', fields: [] } });
    await env.ok('entries.create', { id: 'files', type: 'help', slug: 'my-downloads', title: 'Files for everybody', status: 'published' });
    await env.ok('publish', {});
    expect([(await env.get(EASY)).status, (await html(EASY)).includes('Files for everybody')]).toEqual([200, true]);
    await still('an entry');

    await env.ok('entries.delete', { id: 'files' });
    await env.ok('pages.create', { id: 'contact', slug: 'contact', title: 'Contact' });
    await env.ok('redirects.set', { from: EASY, to: '/contact' });
    await env.ok('publish', {});
    expect((await answer(EASY)).slice(0, 2)).toEqual([301, '/contact']);
    await still('a redirect');

    await env.ok('redirects.delete', { from: EASY });
    await env.ok('publish', {});
    expect([await answer(EASY), (await short()).short]).toEqual([LEADS('en'), EASY]);
  });

  it('is taken in each language for itself, which shop.get says', async () => {
    await shop();
    const now = async () => (await env.ok('shop.get')).downloads;
    expect(await now()).toEqual({ path: PAGE, short: EASY, taken: [], inDraft: [] });
    await env.ok('pages.create', { id: 'contact', slug: 'contact', title: 'Contact' });
    await env.ok('redirects.set', { from: `/de${EASY}`, to: '/contact' });
    await env.ok('publish', {});
    expect([await now(), await answer(EASY), (await answer(`/de${EASY}`)).slice(0, 2)]).toEqual([{ path: PAGE, short: EASY, taken: ['de'], inDraft: ['de'] }, LEADS('en'), [301, '/contact']]);
  });

  it('is said to be taken in the draft as soon as a redirect, a page or an entry that is not published yet stands there, and no more once that is gone', async () => {
    await shop();
    const now = async () => { const { short, taken, inDraft } = (await env.ok('shop.get')).downloads; return [short, taken, inDraft]; };
    await env.ok('pages.create', { id: 'contact', slug: 'contact', title: 'Contact' });
    await env.ok('types.set', { id: 'help', def: { name: 'Help', url: '/{slug}', fields: [] } });
    const ways: [string, object, string, object, string[]][] = [
      ['redirects.set', { from: EASY, to: '/contact' }, 'redirects.delete', { from: EASY }, ['en']],
      ['redirects.set', { from: '/de/*', to: '/contact' }, 'redirects.delete', { from: '/de/*' }, ['de']], // a whole folder around it
      ['redirects.set', { from: EASY, code: 410 }, 'redirects.delete', { from: EASY }, ['en']],
      // A page is found by the last part of its address too, so it has that of the other language as well.
      ['pages.create', { id: 'own', slug: 'my-downloads', title: 'Price lists', status: 'draft' }, 'pages.delete', { id: 'own' }, ['en', 'de']],
      ['entries.create', { id: 'files', type: 'help', slug: 'my-downloads', title: 'Dateien', locale: 'de', status: 'published' }, 'entries.delete', { id: 'files' }, ['en', 'de']],
    ];
    for (const [make, what, undo, which, inDraft] of ways) {
      await env.ok(make, what);
      expect(await now(), JSON.stringify(what)).toEqual([EASY, [], inDraft]);
      await env.ok(undo, which);
      expect(await now(), undo).toEqual([EASY, [], []]);
    }
    // What is published stays until the next publish.
    await env.ok('redirects.set', { from: EASY, to: '/contact' });
    await env.ok('publish', {});
    await env.ok('redirects.delete', { from: EASY });
    expect(await now()).toEqual([null, ['en'], []]);
  });

  it('is taken by a redirect also before the first publish', async () => {
    env = await makeEnv({ locales: ['en', 'de'] });
    await env.ok('redirects.set', { from: EASY, to: '/' });
    expect((await env.ok('shop.get')).downloads).toEqual({ path: PAGE, short: null, taken: ['en'], inDraft: ['en'] });
  });
});

describe('a link to the easy address', () => {
  const broken = async () => (await env.ok('validate')).errors.filter((x: any) => x.code === 'broken_link').map((x: any) => x.where).sort();
  /** It stands in the menu, in the footer and in a section. */
  async function link() {
    for (const name of ['main', 'footer']) await env.ok('menus.set', { name, items: [{ label: 'My downloads', href: EASY }] });
    await env.ok('sections.create', { id: 'ask', page: 'home', html: `<section class="kz-section"><div class="kz-container"><h2>Bought before?</h2><a href="${EASY}">Here</a></div></section>` });
  }

  it('leads somewhere on a website with a product and nowhere without one, in a menu, the footer and a section', async () => {
    await site(['en']);
    await link();
    expect(await broken()).toEqual(['menu:footer:en', 'menu:main:en', 'page:home']);
    expect((await env.run('publish', {})).ok).toBe(false);
    await env.ok('redirects.set', { from: '/files', to: EASY });
    const lost = async () => (await env.ok('validate')).warnings.filter((x: any) => x.code === 'redirect_target_missing').length;
    expect(await lost()).toBe(1);
    await product();
    expect([await broken(), await lost()]).toEqual([[], 0]);
    await env.ok('publish', {});
    expect((await answer('/files')).slice(0, 2)).toEqual([301, EASY]);
    // Another address that is not there is still named.
    await env.ok('menus.set', { name: 'main', items: [{ label: 'My downloads', href: `${EASY}-2` }] });
    expect(await broken()).toEqual(['menu:main:en']);
  });

  it('that another language takes over leads to the page in that language, also with a slash at the end and from the button in the header', async () => {
    await shop();
    await link();
    await env.ok('site.update', { patch: { header: { cta: { label: { en: 'Downloads', de: 'Zum Download' }, href: EASY } } } });
    await env.ok('publish', {});
    const links = async (at: string) => [...(await html(at)).matchAll(/href="([^"]*my-downloads[^"]*)"[^>]*>(My downloads|Downloads|Zum Download)</g)].map((m) => m[1]);
    const [english, german] = [new Set(await links('/')), await links('/de')];
    expect([...english]).toEqual([EASY]);
    expect(german.length).toBeGreaterThan(2);
    expect(new Set(german)).toEqual(new Set([`/de${EASY}`]));
    expect(await answer(german[0]!)).toEqual(LEADS('de'));
    await env.ok('site.update', { patch: { trailingSlash: true } });
    await env.ok('publish', {});
    expect(new Set(await links('/de/'))).toEqual(new Set([`/de${EASY}/`]));
    expect(await answer(`/de${EASY}/`)).toEqual(LEADS('de'));
    // A page of the website at the address of the main language is meant then.
    await env.ok('pages.create', { id: 'own', slug: 'my-downloads', title: 'Price lists' });
    await env.ok('publish', {});
    expect(new Set(await links('/de/'))).toEqual(new Set([`${EASY}/`]));
  });

  describe('that another language takes over where the website has something at the easy address of that language', () => {
    const GERMAN = `${PAGE}?lang=de`, TEXT = 'My downloads|Downloads|Zum Download|Lost it\\?';
    const links = async (at: string) => [...(await html(at)).matchAll(new RegExp(`<a[^>]* href="([^"]*)"[^>]*>(?:${TEXT})<`, 'g'))].map((m) => m[1]!);
    /** Puts the link into the menu, the footer, the button at the top, that of the bar on phones and a component. */
    async function everywhere(href: string) {
      for (const name of ['main', 'footer']) await env.ok('menus.set', { name, items: [{ label: 'Help', children: [{ label: 'My downloads', href }] }, { label: 'My downloads', href }] });
      const cta = { label: { en: 'Downloads', de: 'Zum Download' }, href };
      await env.ok('site.update', { patch: { header: { cta }, dock: { enabled: true, cta } } });
      await env.ok('components.set', { name: 'lost', html: `<p><a href="${href}">Lost it?</a></p>` });
    }
    /** The same, with a redirect at the easy address in German. */
    async function redirected() {
      await shop();
      await service();
      await everywhere(EASY);
      for (const page of ['home', 'home-de']) await env.ok('sections.create', { id: `lost-${page}`, page, html: '<section class="kz-section"><div class="kz-container"><h2>Bought before?</h2><kz-component name="lost"></kz-component></div></section>' });
      await env.ok('pages.create', { id: 'contact', slug: 'contact', title: 'Contact' });
      await env.ok('redirects.set', { from: `/de${EASY}`, to: '/contact' });
      await env.ok('publish', {});
    }
    /** What all of these links are on a page. */
    const all = async (at: string) => { const found = await links(at); expect(found.length, at).toBeGreaterThanOrEqual(7); return [...new Set(found)]; };

    it('opens the form in that language, and the redirect there goes on', async () => {
      await redirected();
      expect([await all('/'), await all('/de')]).toEqual([[EASY], [GERMAN]]);
      const form = await html(GERMAN);
      expect([form.includes('<html lang="de"'), form.includes(t('de', 'shop.links.send'))]).toEqual([true, true]);
      expect([(await answer(`/de${EASY}`)).slice(0, 2), await answer(EASY)]).toEqual([[301, '/contact'], LEADS('en')]);
      // The address of the server has no slash at its end, also where those of the website have one.
      await env.ok('site.update', { patch: { trailingSlash: true } });
      await env.ok('publish', {});
      expect(await all('/de/')).toEqual([GERMAN]);
      await env.ok('site.update', { patch: { trailingSlash: false } });
      await env.ok('redirects.delete', { from: `/de${EASY}` });
      // A page there has the name of the easy address in every language, so the links of the website have the long one.
      await env.ok('pages.create', { id: 'own', slug: 'my-downloads', title: 'Preislisten', locale: 'de' });
      await everywhere(PAGE);
      await env.ok('publish', {});
      expect([(await env.ok('shop.get')).downloads.short, await all('/de'), (await env.get(`/de${EASY}`)).status]).toEqual([null, [GERMAN], 200]);
    });

    it.skipIf(!chrome)('opens the form in that language in a browser, when somebody follows the link in the footer', async () => {
      await redirected();
      const server = await listen(env), browser = await launch();
      try {
        await inPage(browser, { viewport: { width: 1280, height: 800 }, locale: 'en-US' }, async (page) => {
          await page.goto(`${server.url}/de`);
          await page.click('footer a:text-is("My downloads") >> nth=-1');
          await page.waitForURL('**/shop/downloads**');
          expect([await page.evaluate(() => document.documentElement.lang), await page.textContent('button[type=submit]')]).toEqual(['de', t('de', 'shop.links.send')]);
          await page.goto(`${server.url}/de${EASY}`);
          expect(new URL(page.url()).pathname).toBe('/contact');
        });
      } finally { await browser.close(); await server.stop(); }
    }, 120_000);

    it('opens it in that language also by the long address and by a redirect to the page, and a link that names a language keeps it', async () => {
      await shop();
      await env.ok('pages.create', { id: 'contact', slug: 'contact', title: 'Contact' });
      await env.ok('redirects.set', { from: '/files', to: EASY });
      for (const [href, free, taken] of [[PAGE, GERMAN, GERMAN], ['/files', `/de${EASY}`, GERMAN], [`${PAGE}?lang=en`, `${PAGE}?lang=en`, `${PAGE}?lang=en`]] as const) {
        await env.ok('menus.set', { name: 'footer', items: [{ label: 'My downloads', href }] });
        await env.ok('publish', {});
        const main = href === PAGE ? `${PAGE}?lang=en` : href;
        expect([await links('/'), await links('/de')], href).toEqual([[main], [free]]);
        await env.ok('redirects.set', { from: `/de${EASY}`, to: '/contact' });
        await env.ok('publish', {});
        expect([await links('/'), await links('/de')], href).toEqual([[main], [taken]]);
        await env.ok('redirects.delete', { from: `/de${EASY}` });
      }
    });
  });

  describe('by the long address without a language, which the admin stores, with a browser in another language than the page', () => {
    const ENGLISH = { 'accept-language': 'en' };
    const links = async (at: string) => [...(await html(at)).matchAll(/<a[^>]* href="([^"]*)"[^>]*>(?:Downloads|Zum Download|Lost it\?)</g)].map((m) => m[1]!);
    const formAt = async (at: string) => { const page = await (await env.get(at, 'demo.test', ENGLISH)).text(); return [/<html lang="(\w+)"/.exec(page)![1], page.includes(t('de', 'shop.links.send'))]; };
    /** A German website with English as a further language. The link stands in the menu, the footer, the buttons, the line at the top, a section and a component. `from`: an address that leads to the page. */
    async function german(href: string, from?: string) {
      await shop(['de', 'en']);
      if (from) await env.ok('redirects.set', { from, to: PAGE });
      await service();
      for (const name of ['main', 'footer']) await env.ok('menus.set', { name, items: [{ label: 'Hilfe', children: [{ label: 'Downloads', href }] }, { label: 'Downloads', href }] });
      const text = { de: 'Zum Download', en: 'Downloads' }, cta = { label: text, href };
      await env.ok('site.update', { patch: { header: { cta }, dock: { enabled: true, cta }, announcement: { text, href } } });
      await env.ok('components.set', { name: 'lost', html: `<p><a href="${href}">Lost it?</a></p>` });
      for (const page of ['home', 'home-en']) await env.ok('sections.create', { id: `lost-${page}`, page, html: `<section class="kz-section"><div class="kz-container"><h2>Downloads</h2><p><a href="${href}">Lost it?</a></p><kz-component name="lost"></kz-component></div></section>` });
      await env.ok('publish', {});
    }

    it('opens the form in the main language from every link of its pages, and in the further one from those that take the links over', async () => {
      await german(PAGE);
      for (const [at, lang] of [['/', 'de'], ['/en', 'en']] as const) {
        const found = await links(at);
        expect(found.length, at).toBeGreaterThanOrEqual(10);
        expect(new Set(found), at).toEqual(new Set([`${PAGE}?lang=${lang}`]));
      }
      expect(await formAt(`${PAGE}?lang=de`)).toEqual(['de', true]);
      // Whoever types the address, without a page that it stands on, still gets the language of the browser.
      expect(await formAt(PAGE)).toEqual(['en', false]);
    });

    it('does so by a redirect to the page, keeps what else the link has, and a link that names a language itself keeps that', async () => {
      await german(PAGE);
      await env.ok('redirects.set', { from: '/files', to: PAGE });
      const all = ['/files', `${PAGE}?from=footer#form`, `${PAGE}?lang=en`, EASY];
      await env.ok('menus.set', { name: 'footer', items: all.map((href) => ({ label: 'Lost it?', href })) });
      await env.ok('publish', {});
      const footer = /<footer[^]*<\/footer>/.exec(await html('/'))![0];
      expect([...footer.matchAll(/href="([^"]*)"[^>]*>Lost it\?</g)].map((m) => m[1]!.replace('&amp;', '&'))).toEqual([`${PAGE}?lang=de`, `${PAGE}?from=footer&lang=de#form`, `${PAGE}?lang=en`, EASY]);
      expect(await answer(EASY)).toEqual(LEADS('de'));
    });

    describe('with a language that the link names itself, by a redirect to the page', () => {
      /** Where the links of the footer lead on a page, each with the language of the form that an English or a German browser gets there in the end. */
      async function forms(at: string, hrefs: string[], browser = 'en') {
        await env.ok('menus.set', { name: 'footer', items: hrefs.map((href) => ({ label: 'Lost it?', href })) });
        await env.ok('publish', {});
        const footer = /<footer[^]*<\/footer>/.exec(await html(at))![0], out: string[] = [];
        for (const [, href] of footer.matchAll(/href="([^"]*)"[^>]*>Lost it\?</g)) {
          let to = href!.replaceAll('&amp;', '&'), page = await env.get(to, 'demo.test', { 'accept-language': browser });
          for (let n = 0; page.status >= 300 && page.status < 400 && n < 5; n++) { to = page.headers.get('location')!; page = await env.get(to, 'demo.test', { 'accept-language': browser }); }
          expect([page.status, new URL(to, 'http://demo.test').pathname], href).toEqual([200, PAGE]);
          out.push(/<html lang="(\w+)"/.exec(await page.text())![1]!);
        }
        return out;
      }
      const redirect = (from: string, to: string) => env.ok('redirects.set', { from, to });

      it('opens the English form from the German footer, and the German one from the same link without a language', async () => {
        await german(PAGE);
        await redirect('/recover', PAGE);
        // The browser speaks the other language each time, so the form has its language from the link.
        expect(await forms('/', ['/recover?lang=en'], 'de')).toEqual(['en']);
        expect(await forms('/', ['/recover'], 'en')).toEqual(['de']);
        expect(await forms('/en', ['/recover?lang=de', '/recover'], 'de')).toEqual(['de', 'en']);
        await env.ok('menus.set', { name: 'footer', items: ['/recover?lang=en', '/recover?from=footer&lang=en#form', '/recover?from=footer#form'].map((href) => ({ label: 'Lost it?', href })) });
        await env.ok('publish', {});
        const footer = /<footer[^]*<\/footer>/.exec(await html('/'))![0];
        expect([...footer.matchAll(/href="([^"]*)"[^>]*>Lost it\?</g)].map((m) => m[1]!.replaceAll('&amp;', '&'))).toEqual([`${PAGE}?lang=en`, `${PAGE}?from=footer&lang=en#form`, `${PAGE}?from=footer&lang=de#form`]);
      });

      it('does so from every place of a page that can have a link, in both languages', async () => {
        await german('/recover?lang=en', '/recover');
        for (const at of ['/', '/en']) {
          const found = await links(at);
          expect(found.length, at).toBeGreaterThanOrEqual(10);
          expect(new Set(found), at).toEqual(new Set([`${PAGE}?lang=en`]));
        }
      });

      it('does so by the easy address, by several redirects, by a short address and by a redirect that names another language', async () => {
        await german(PAGE);
        await redirect('/easy', EASY);
        await redirect('/recover', PAGE);
        await redirect('/english', '/recover?lang=en');
        await redirect('/twice', '/easy');
        await redirect('/deutsch', `${PAGE}?lang=de`);
        await redirect('/einfach', `${EASY}?lang=de`);
        await redirect('/?p=7', PAGE);
        const named = [`${EASY}?lang=en`, '/easy?lang=en', '/english', '/twice?lang=en', '/deutsch?lang=en', '/einfach?lang=en', '/?p=7&lang=en'];
        expect(await forms('/', named, 'de')).toEqual(named.map(() => 'en'));
        expect(await forms('/en', named, 'de')).toEqual(named.map(() => 'en'));
        const plain = [EASY, '/easy', '/twice', '/?p=7'];
        expect(await forms('/', plain, 'en')).toEqual(plain.map(() => 'de'));
        expect(await forms('/en', plain, 'de')).toEqual(plain.map(() => 'en'));
        expect(await forms('/en', ['/deutsch', '/einfach', '/english?lang=de'], 'en')).toEqual(['de', 'de', 'de']);
      });

      it('opens the English form from the German footer by what the admin stores for the easy address that somebody types with a language', async () => {
        await german(PAGE);
        /** As the admin gives it to menus.set (LinkPick): `path` is the long address of the language whose easy one is typed. */
        const stored = (typed: string, path = PAGE) => longDownloads(path, typed, ['de', 'en']);
        const typed = [stored(`${EASY}?lang=en`), stored(`${EASY}?from=footer&lang=en#form`), stored(`/en${EASY}`, `${PAGE}?lang=en`), stored(`/en${EASY}?lang=de`, `${PAGE}?lang=en`), stored(EASY)];
        expect(typed).toEqual([`${PAGE}?lang=en`, `${PAGE}?from=footer&lang=en#form`, `${PAGE}?lang=en`, `${PAGE}?lang=de`, PAGE]);
        expect(await forms('/', typed, 'de')).toEqual(['en', 'en', 'en', 'de', 'de']);
        // One that the website does not have counts for nothing, so the form has the language of the page and not that of the browser.
        expect(await forms('/', [stored(`${EASY}?lang=fr`)], 'en')).toEqual(['de']);
        // A redirect that gets the easy address later takes nothing away.
        await redirect(EASY, '/');
        expect(await forms('/', typed.slice(0, 1), 'de')).toEqual(['en']);
      });

      it.skipIf(!chrome)('opens both forms in a browser, when somebody follows the two links in the German footer', async () => {
        await german(PAGE);
        await redirect('/recover', PAGE);
        await env.ok('menus.set', { name: 'footer', items: [{ label: 'English', href: '/recover?lang=en' }, { label: 'Deutsch', href: '/recover' }] });
        await env.ok('publish', {});
        const server = await listen(env), browser = await launch();
        try {
          // Each form is in the other language than the browser.
          for (const [label, lang, locale] of [['English', 'en', 'de-DE'], ['Deutsch', 'de', 'en-US']] as const) await inPage(browser, { viewport: { width: 1280, height: 800 }, locale }, async (page) => {
            await page.goto(server.url);
            await page.click(`footer a:text-is("${label}") >> nth=-1`);
            await page.waitForURL('**/shop/downloads**');
            expect([await page.evaluate(() => document.documentElement.lang), await page.textContent('button[type=submit]')], label).toEqual([lang, t(lang, 'shop.links.send')]);
          });
        } finally { await browser.close(); await server.stop(); }
      }, 120_000);

      it('leads a visitor who types or follows such an address from elsewhere to the form in that language', async () => {
        await german(PAGE);
        await redirect('/recover', PAGE);
        await redirect('/deutsch', `${PAGE}?lang=de&from=card`);
        await env.ok('publish', {});
        const to = async (at: string) => (await answer(at))[1];
        expect([await to('/recover?lang=en'), await to('/deutsch?lang=en'), await to('/deutsch')]).toEqual([`${PAGE}?lang=en`, `${PAGE}?from=card&lang=en`, `${PAGE}?lang=de&from=card`]);
        expect([await to(`${EASY}?lang=en`), await to(`/en${EASY}?lang=de`), await to(`${EASY}?lang=fr`)]).toEqual([`${PAGE}?lang=en`, `${PAGE}?lang=de`, `${PAGE}?lang=de`]);
      });
    });

    it('opens it in the language of a menu that a further language has itself, and in the one that the link says it is in', async () => {
      await shop();
      await env.ok('menus.set', { name: 'footer', locale: 'de', items: [{ label: 'Downloads', href: PAGE }] });
      await env.ok('sections.create', { id: 'lost', page: 'home', html: `<section class="kz-section"><div class="kz-container"><h2>Bought before?</h2><a href="${PAGE}" hreflang="de">Lost it?</a></div></section>` });
      await env.ok('publish', {});
      expect([await links('/de'), await links('/')]).toEqual([[`${PAGE}?lang=de`], [`${PAGE}?lang=de`]]);
    });

    it.skipIf(!chrome)('opens the German form in an English browser, when somebody follows the link in the footer', async () => {
      await german(PAGE);
      const server = await listen(env), browser = await launch();
      try {
        await inPage(browser, { viewport: { width: 1280, height: 800 }, locale: 'en-US' }, async (page) => {
          await page.goto(server.url);
          await page.click('footer a:text-is("Downloads") >> nth=-1');
          await page.waitForURL('**/shop/downloads**');
          expect([await page.evaluate(() => document.documentElement.lang), await page.textContent('button[type=submit]')]).toEqual(['de', t('de', 'shop.links.send')]);
        });
      } finally { await browser.close(); await server.stop(); }
    }, 120_000);
  });

  it('is named by the export of a static copy, which has no server that could answer', async () => {
    await shop();
    const about = async () => (await exportSite(env.platform, 'demo', async () => undefined, { origin: 'https://www.example.com' })).shop;
    expect(await about()).toEqual([]);
    await link();
    await env.ok('publish', {});
    const [said, ...more] = await about();
    expect([said!.includes(`/de${EASY} and ${EASY} lead nowhere`), more]).toEqual([true, []]);
  });
});

describe('the links that Keelzen has itself', () => {
  it('are one at the checkout, in a new tab, one on the page of an order and one in the receipt, in each of the nine languages', async () => {
    await shop(LANGUAGES);
    const mail = await service();
    for (const lang of LANGUAGES) {
      const form = await html(checkout(lang)), home = await buy(`${lang}@example.com`, lang), page = await html(home), { text, html: shown } = await arrived(mail, `${lang}@example.com`);
      const origin = /https?:\/\/[^/\s]+(?=\/_kz\/shop\/o\/)/.exec(text)![0], to = `${PAGE}?lang=${lang}`, lost = t(lang, 'shop.links.lost');
      expect([form, page, text, shown].map((x) => [count(x, PAGE), count(x, EASY)]), lang).toEqual(Array(4).fill([1, 0]));
      expect(form.indexOf(`<a href="${to}" target="_blank" rel="noopener">${t(lang, 'shop.links.bought')}</a>`), lang).toBeGreaterThan(form.lastIndexOf('</form>'));
      expect(page, lang).toContain(`<a href="${to}">${lost}</a>`);
      expect(text.trim().endsWith(`${t(lang, 'email.line', { label: lost, value: `${origin}${to}` })}`), lang).toBe(true);
      expect(shown, lang).toContain(`<a href="${origin}${to}" style="color:#5d6b77">${lost}</a></p></div></body></html>`);
      expect(page, lang).toContain(`<p>${t(lang, 'shop.updates.mail')}</p>`);
      for (const key of ['shop.links.bought', 'shop.links.lost', 'shop.updates.here', 'shop.updates.mail']) expect([t(lang, key).startsWith('shop.'), lang === 'en' || t(lang, key) !== t('en', key)], `${lang} ${key}`).toEqual([false, true]);
    }
  });

  it('are in the email of a renewal, of a buyer added by hand and of a link that is sent again, and not in the one about a new version or the one with all links', async () => {
    await shop();
    const mail = await service(), who = 'jo@example.com', home = await buy(who);
    await arrived(mail, who);
    expect(await pay(await post(`${home}/renew`, { price: /name="price" value="([^"]+)"/.exec(await html(home))![1]! }))).toBe(home);
    expect(count((await arrived(mail, who, 2)).text, PAGE)).toBe(1);
    const { id } = await env.ok('orders.add', { product: 'guide', email: 'hand@example.com', send: true });
    expect(count((await arrived(mail, 'hand@example.com')).text, PAGE)).toBe(1);
    await env.ok('orders.resend', { id });
    expect(count((await arrived(mail, 'hand@example.com', 2)).text, PAGE)).toBe(1);

    await env.ok('products.versions.upload', { product: 'guide', version: '2.0.0', file: 'guide.txt', index: 0, data: 'VGhlIGZpbGUu', done: true });
    await env.ok('products.versions.release', { product: 'guide', version: '2.0.0', notify: true });
    await env.platform.mails.tick();
    const notice = await arrived(mail, who, 3);
    for (const body of [notice.text, notice.html]) expect([count(body, PAGE), count(body, `${home}/emails`)]).toEqual([0, 1]);
    await env.platform.mails.askLinks('demo', who);
    const all = await arrived(mail, who, 4);
    expect([all.subject.startsWith('Your downloads'), count(all.text, PAGE), count(all.html, PAGE)]).toEqual([true, 0, 0]);
  });
});

describe('where new versions come', () => {
  const HERE = 'They appear on this page.', MAIL = 'They appear on this page, and you get an email when there is one.';
  const said = async (home: string) => { const page = await html(home); return [page.includes(HERE), page.includes(MAIL)]; };

  it('is on this page and by email while the updates run; without the email once the buyer has stopped it, and neither after their end or a refund', async () => {
    await shop();
    await service();
    const home = await buy('jo@example.com'), { orders: [{ id }] } = await env.ok('orders.list');
    expect(await said(home)).toEqual([false, true]);
    await post(`${home}/emails`, { want: 'no' });
    expect(await said(home)).toEqual([true, false]);
    await post(`${home}/emails`, { want: 'yes' });
    expect(await said(home)).toEqual([false, true]);
    clock.now = new Date('2028-02-01T09:00:00.000Z');
    expect(await said(home)).toEqual([false, false]);
    await pay(await post(`${home}/renew`, { price: /name="price" value="([^"]+)"/.exec(await html(home))![1]! }));
    expect(await said(home)).toEqual([false, true]);
    await env.ok('orders.refund', { id, amount: 4900, currency: 'USD' });
    expect([await said(home), (await html(home)).includes(`${PAGE}?lang=en`)]).toEqual([[false, false], true]);
  });

  it('names no email while none can reach a buyer; a try whose emails go to the log counts as one that does', async () => {
    await shop();
    const tried = await buy('try@example.com');
    expect(await said(tried)).toEqual([false, true]);
    await withoutPractice(env, async () => {
      const { id } = await env.ok('orders.add', { product: 'guide', email: 'real@example.com', send: false });
      const mail = await service();
      await env.ok('orders.resend', { id });
      const home = /\/_kz\/shop\/o\/\S+/.exec((await arrived(mail, 'real@example.com')).text)![0];
      expect(await said(home)).toEqual([false, true]);
      for (const provider of ['none', 'log']) {
        await env.ok('notifications.set', { provider });
        expect(await said(home), provider).toEqual([true, false]);
      }
      // That try is over: nobody is written to about it.
      await env.ok('notifications.set', RESEND);
      expect([await said(home), await said(tried)]).toEqual([[false, true], [true, false]]);
    });
  });
});

it.skipIf(!chrome)('the checkout, the page of an order and the page with the downloads have no sideways scrolling in a browser at 360 px, in German too and with a dark design', async () => {
  await shop();
  const homes = { en: await buy('en@example.com'), de: await buy('de@example.com', 'de') }, server = await listen(env), browser = await launch();
  try {
    for (const colors of [undefined, DARK]) {
      if (colors) { await env.ok('tokens.update', { patch: { colors } }); await env.ok('publish', {}); }
      await inPage(browser, { viewport: { width: 360, height: 740 } }, async (page) => {
        for (const lang of ['en', 'de'] as const) for (const at of [checkout(lang), homes[lang], `${PAGE}?lang=${lang}`]) {
          await page.goto(server.url + at);
          const seen = await page.evaluate(() => { const root = document.scrollingElement!; return { lang: document.documentElement.lang, over: root.scrollWidth - root.clientWidth, ground: getComputedStyle(document.body).backgroundColor, links: document.querySelectorAll('a[href*="/shop/downloads"]').length }; });
          expect({ ...seen, ground: seen.ground === 'rgb(14, 17, 22)' }, `${at} ${colors ? 'dark' : 'light'}`).toEqual({ lang, over: 0, ground: !!colors, links: at.startsWith(PAGE) ? 0 : 1 });
        }
      });
    }
  } finally { await browser.close(); await server.stop(); }
}, 120_000);
