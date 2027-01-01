// What a version stores that the releases before it do not know. After an upgrade the way back stays open, so each of them has to go on with
// it: tests/upgrade-releases.test.ts makes everything in this list with the version of today, starts every earlier release on that data, and
// comes back. A new version adds what it stores newly to the end of NEW, and nothing else. What an older release cannot show it leaves out,
// but every page answers, every command works, and the version of today finds all of it again.
import fs from 'node:fs';
import path from 'node:path';
import { expect } from 'vitest';
import { fontFile } from './font-file.js';
import { approve, CALLBACK, pkce, type Send } from './oauth-client.js';
import { Browser, PASSWORD, sendTo } from './people-client.js';
import { commands, PNG, root } from './releases.js';

const { startPractice } = await import(new URL('../scripts/paypal-practice.mjs', import.meta.url).href);

/** A running installation with the site of `fill`. */
export interface On {
  url: string;
  /** Its admin key. */
  token: string;
  cmd: ReturnType<typeof commands>;
  /** It runs on Workers, with the email of Cloudflare. */
  workers: boolean;
  /** What a thing has to know again later, like a key. */
  kept: Record<string, any>;
  /** Runs the same release with a practice PayPal while `work` buys something there, at the same address. */
  selling: (work: (paypal: any) => Promise<void>) => Promise<void>;
}
/** On.selling. `run` starts the release again on the same data, with the address of a practice PayPal or without one. */
export const selling = (run: (paypal?: string) => Promise<unknown>): On['selling'] => async (work) => {
  const paypal = await startPractice();
  try { await run(paypal.url); await work(paypal); } finally { await run(); await paypal.stop(); }
};
interface NewThing {
  since: string;
  what: string;
  /** Only where it can be made. */
  only?: (on: On) => boolean;
  /** It acts at once and is in no version of the site: what an older release takes back of it, no version brings again. */
  atOnce?: true;
  /** Make it in the draft; it is published afterwards. */
  make(on: On): Promise<unknown>;
  /** What the version of today says about it: the same before and after the older release ran. It also looks for what `make` wrote; of the settings the test does that. */
  read(on: On): Promise<unknown>;
  /** What an older release has to do with it beyond the pages and commands that are tried for everything. */
  older?(on: On): Promise<void>;
}

/** Whether a release, "v1.0.2", came with this thing or after it. */
export function knows(tag: string, { since }: Pick<NewThing, 'since'>): boolean {
  const [a, b] = [tag.slice(1), since].map((v) => v.split('.').map(Number)) as [number[], number[]];
  const i = a.findIndex((n, k) => n !== b[k]);
  return i < 0 || a[i]! > b[i]!;
}
/** The first person of the site, from the setup page. */
export const OWNER = { person: 'Robin Example', email: 'robin@example.com', password: PASSWORD };

/** The text of a page for visitors. */
export async function page(on: Pick<On, 'url'>, at: string, status = 200): Promise<string> {
  const r = await fetch(on.url + at, { redirect: 'manual' });
  const html = await r.text();
  expect([at, r.status], html.slice(0, 500)).toEqual([at, status]);
  return html;
}
const section = (id: string, html: string, more = '') => `<section data-kz-section="${id}" class="kz-section${more}"><div class="kz-container">${html}</div></section>`;
const newPage = async (on: On, slug: string, title: string, html: string, more = '') => {
  await on.cmd('pages.create', { slug, title });
  await on.cmd('sections.create', { id: `${slug}-text`, page: slug, html: section(`${slug}-text`, `<h1>${title}</h1>${html}`, more) });
};
const main = async (on: On, at: string) => /<main[^>]*>(.*)<\/main>/s.exec(await page(on, at))![1]!;
/** The page of an order without the lines that only 1.0.12 and later have: where the buyer gets the link again, and where new versions come. */
const orderPage = async (on: On, at: string) => (await main(on, at)).replace(/<p><small><a href="\/_kz\/shop\/downloads[^"]*">[^<]*<\/a><\/small><\/p>\n/, '').replace(/\n<p>They appear on this page[^<]*<\/p>/, '');
/** The same of the draft, for `older`: the oldest releases go back to an earlier version on the way, and show visitors that one. */
const drafted = async (on: On, path: string): Promise<string> => (await on.cmd('preview.render', { path })).html;
/** The text of an article. The releases before 1.0.6 show less around it, and guess how wide the first picture in it is. */
const textOf = async (on: On, at: string) => /<div class="kz-prose">(.*?)<div class="kz-cluster[^"]* kz-more">/s.exec(await main(on, at))![1]!.replace(/ sizes="[^"]*"/g, '');

/** A blog on WordPress moves in from a file. */
async function movedIn(on: On, file: object): Promise<void> {
  const { upload } = await on.cmd('media.uploadChunk', { index: 0, data: Buffer.from(JSON.stringify(file)).toString('base64') });
  for (let next: any = { cmd: 'import.wordpress', input: { source: { file: upload } } }; next.cmd === 'import.wordpress';) next = (await on.cmd(next.cmd, next.input)).next;
}

let visitors = 0;
/** A visitor with a connection of their own books a time a week from now. */
export async function book(on: On, name: string, time = '10:00', status = 200): Promise<void> {
  const date = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const r = await fetch(`${on.url}/_kz/lead`, { method: 'POST', headers: { accept: 'application/json', 'cf-connecting-ip': `198.51.100.${++visitors}` }, body: new URLSearchParams({ _form: 'booking', _kz_page: '/book', name, phone: '+1 555 555 0100', service: 'Cut', date, time }) });
  expect(r.status, await r.text()).toBe(status);
}

/** Connects an app the way ChatGPT does it; returns its access token. */
async function connect(on: On, who: { key: string } | { email: string; password: string }): Promise<string> {
  const json = async (r: Response) => { const body = await r.json() as any; expect(r.ok, JSON.stringify(body)).toBe(true); return body; };
  const { client_id } = await json(await fetch(`${on.url}/_kz/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Example Assistant', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' }) }));
  const { verifier, challenge } = pkce(), resource = `${on.url}/mcp`;
  const ask = new URLSearchParams({ client_id, redirect_uri: CALLBACK, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', resource, scope: 'read content design' });
  const send: Send = (url, init) => fetch(url, { ...init, redirect: 'manual' });
  const allowed = await approve(send, `${on.url}/_kz/oauth/authorize?${ask}`, who);
  const code = new URL(allowed.headers.get('location')!).searchParams.get('code')!;
  return (await json(await fetch(`${on.url}/_kz/oauth/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id, redirect_uri: CALLBACK, resource }) }))).access_token;
}
/** What an app that is connected can do: true, or the status that refuses it. */
async function asApp(on: On, token: string, name = 'site_get', input: object = {}): Promise<unknown> {
  const r = await fetch(`${on.url}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }) });
  return r.status === 200 ? ((await r.json()) as any).result.structuredContent.ok : r.status;
}

/** What stands at a checkout and with a receipt while there are no refunds. */
const FINAL = 'All sales are final. No refunds.';
/** Where an answer of the shop leads. */
async function goOn(on: On, url: string, init: RequestInit = {}): Promise<URL> {
  const r = await fetch(url, { ...init, redirect: 'manual' });
  expect(r.status, await r.clone().text()).toBe(303);
  return new URL(r.headers.get('location')!, on.url);
}
const ofOurs = (theirs: any): string => theirs.purchase_units[0].custom_id;
/** Somebody wants to buy the product `poster` and gets as far as the practice PayPal; the answer is the order there. */
async function atPayPal(on: On, paypal: any, email: string, code?: string): Promise<any> {
  const form = await page(on, `/_kz/shop/checkout?product=poster&lang=en${code ? `&code=${code}` : ''}`), fields = Object.fromEntries([...form.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
  const there = await goOn(on, `${on.url}/_kz/shop/checkout`, { method: 'POST', body: new URLSearchParams({ ...fields, ...(code ? { code } : {}), email }) });
  return paypal.orders.get(there.searchParams.get('token'));
}
/** The same, and pays: the order and its private page. */
async function buyPoster(on: On, paypal: any, email: string, code?: string): Promise<{ id: string; home: string }> {
  const theirs = await atPayPal(on, paypal, email, code);
  return { id: ofOurs(theirs), home: (await goOn(on, paypal.choose(theirs, 'pay'))).pathname };
}

export const NEW: NewThing[] = [
  {
    since: '1.0.2', what: 'opening hours, contact and the line at the top from the screen Business, with a night past midnight',
    make: (on) => on.cmd('site.update', { patch: {
      business: { phone: '+15555550100', phoneDisplay: '(555) 555-0100', email: 'salon@example.com', hoursUnlisted: 'unknown', mapEmbed: 'https://www.example.com/map',
        hours: [{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'], opens: '08:00', closes: '12:30' }, { days: ['Mo', 'Tu', 'We', 'Th'], opens: '13:30', closes: '17:30' }, { days: ['Fr', 'Sa'], opens: '20:00', closes: '02:00' }] },
      announcement: { text: { en: 'Closed on Monday' }, until: '2099-01-01T00:00:00Z' } } }),
    read: async (on) => { const { business, announcement } = (await on.cmd('site.get')).settings; return { business, announcement }; },
    older: async (on) => expect(await page(on, '/')).toContain('Closed on Monday'),
  },
  {
    since: '1.0.2', what: 'a booking form that follows the opening hours',
    make: async (on) => {
      await on.cmd('forms.create', { preset: 'booking' });
      await newPage(on, 'book', 'Book', '<kz-form name="booking"></kz-form>');
    },
    read: async (on) => { const { form } = await on.cmd('forms.get', { id: 'booking' }); expect(form.booking.openHours).toBe('business'); return [form, (await main(on, '/book')).match(/<option value="\d\d:\d\d"/g)]; },
    older: async (on) => {
      const { form } = await on.cmd('forms.get', { id: 'booking' });
      expect(form.booking.openHours).toContainEqual({ day: 6, open: '20:00', close: '23:59' });
      expect(await main(on, '/book')).toContain('<option value="13:30"');
      await book(on, 'Too early', '05:00', 400);
    },
  },
  {
    since: '1.0.2', what: 'email about leads through Cloudflare', only: (on) => on.workers, atOnce: true,
    make: (on) => on.cmd('notifications.set', { provider: 'cloudflare', from: 'Salon <website@example.com>', to: ['owner@example.com'] }),
    read: async (on) => { const { provider, from, to } = await on.cmd('notifications.get'); expect({ provider, from, to }).toMatchObject({ provider: 'cloudflare', to: ['owner@example.com'] }); return { provider, from, to }; },
    older: async (on) => expect(await on.cmd('notifications.get')).toMatchObject({ provider: 'none', to: ['owner@example.com'] }),
  },
  {
    since: '1.0.2', what: 'texts of its own on the 404 page, and no currency',
    make: (on) => on.cmd('site.update', { patch: { notFound: { title: { en: 'This page is gone' }, text: 'Look at our services.', button: 'Home' } } }),
    read: async (on) => { const { settings } = await on.cmd('site.get'); expect(await page(on, '/gone', 404)).toContain('This page is gone'); return [settings.notFound, 'currency' in settings]; },
  },
  {
    since: '1.0.2', what: 'an app that somebody connected',
    make: async (on) => { on.kept.app = await connect(on, { key: on.token }); },
    read: async (on) => { expect(await asApp(on, on.kept.app)).toBe(true); return (await on.cmd('auth.apps.list')).apps.filter((a: any) => a.key === 'admin').map(({ lastUsedAt: _, ...a }: any) => a); },
    older: async (on) => expect(await asApp(on, on.kept.app)).toBe(401),
  },
  {
    since: '1.0.2', what: 'a redirect of a file that is gone',
    make: (on) => on.cmd('redirects.set', { from: '/media/prices.pdf', to: '/about' }),
    read: async (on) => { await page(on, '/media/prices.pdf', 301); return (await on.cmd('redirects.list')).redirects; },
    older: async (on) => { await page(on, '/media/prices.pdf', 404); },
  },
  {
    since: '1.0.2', what: 'a drawing and image-set() in the stylesheet of the site',
    make: (on) => on.cmd('theme.setCss', { css: `.dots{background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Cdefs%3E%3ClinearGradient id='g'/%3E%3C/defs%3E%3Cpath fill='url(%23g)' d='M0 0h9v9z'/%3E%3C/svg%3E")}.set{background:image-set("/media/team/photo.png" 1x)}` }),
    read: async (on) => { const { css } = await on.cmd('theme.getCss'); expect(css).toMatch(/linearGradient.*image-set\("\/media\/team\/photo\.png" 1x\)/s); return css; },
  },
  {
    since: '1.0.2', what: 'sizes on a picture, a wide table and questions on a dark section',
    make: async (on) => {
      await newPage(on, 'prices', 'Prices', '<div class="shelf"><img src="/media/team/photo.png" alt="The shelf" width="300" height="200" sizes="(min-width: 60rem) 20rem, 100vw"></div><div class="kz-faq"><details><summary>Do you repair on Sundays?</summary><p>No.</p></details></div>', ' dark');
      await on.cmd('entries.create', { type: 'article', title: 'Wide table', fields: { summary: 'Prices.', body: `<table><tr>${'<th>Size</th>'.repeat(12)}</tr><tr>${'<td>$ 100.00</td>'.repeat(12)}</tr></table>`, categories: ['news'], author: 'robin-example' } });
    },
    read: async (on) => {
      const { html } = await on.cmd('sections.get', { id: 'prices-text' });
      expect(html).toContain('sizes="(min-width: 60rem) 20rem, 100vw"');
      return [html, (await main(on, '/prices')).replace(/\s+/g, ' ')];
    },
    older: async (on) => expect(await main(on, '/prices')).toContain('Do you repair on Sundays?'),
  },
  {
    since: '1.0.2', what: 'a form with recipients that nobody approved',
    make: async (on) => {
      const { token } = await on.cmd('auth.tokens.create', { name: 'builder', scopes: ['publish'], site: (await on.cmd('site.get')).slug });
      await commands(on.url, token)('forms.create', { preset: 'contact', id: 'ask', notify: { to: ['builder@example.com'] } });
    },
    read: async (on) => { const { form, recipients } = await on.cmd('forms.get', { id: 'ask' }); expect(form.notify.to).toEqual(['builder@example.com']); return [form, recipients]; },
  },
  {
    since: '1.0.3', what: 'movement while people scroll, and pages that fade',
    make: async (on) => {
      await on.cmd('tokens.update', { patch: { motion: { duration: 400, ease: 'ease-out' } } });
      await on.cmd('site.update', { patch: { pageTransitions: true } });
      await newPage(on, 'moving', 'Moving', '<p data-kz-in="up">It moves.</p><ul data-kz-in-children="up"><li>One</li><li>Two</li></ul><div data-kz-pin><div class="kz-stack"><ol><li data-kz-step>First</li><li data-kz-step>Second</li></ol></div></div>');
    },
    read: async (on) => {
      const html = await page(on, '/moving');
      expect(html).toContain('--kz-motion-duration:400ms');
      return [(await on.cmd('tokens.get')).tokens.motion, (await on.cmd('site.get')).settings.pageTransitions, (await on.cmd('sections.get', { id: 'moving-text' })).html, await main(on, '/moving')];
    },
    older: async (on) => {
      expect(await main(on, '/moving')).toContain('It moves.');
      await on.cmd('tokens.update', { patch: { layout: { container: 1100 } } });
    },
  },
  {
    since: '1.0.3', what: 'a redirect from an old address with a space',
    make: (on) => on.cmd('redirects.set', { from: '/old price.html', to: '/about' }),
    read: async (on) => { await page(on, '/old%20price.html', 301); return (await on.cmd('redirects.list')).redirects; },
    older: async (on) => { await page(on, '/old%20price.html', 404); },
  },
  {
    since: '1.0.3', what: 'a stylesheet that scrolls softly',
    make: async (on) => on.cmd('theme.setCss', { css: `${(await on.cmd('theme.getCss')).css}html{scroll-behavior:smooth;overscroll-behavior:none}` }),
    read: async (on) => { expect(await page(on, '/')).toContain('scroll-behavior:smooth'); return (await on.cmd('theme.getCss')).css; },
  },
  {
    since: '1.0.3', what: 'a video in a section, a component and an article',
    make: async (on) => {
      await on.cmd('media.upload', { path: 'clip.mp4', data: fs.readFileSync(path.join(root, 'tests/fixtures/clip.mp4')).toString('base64'), alt: 'A clip' });
      const video = (name: string) => `<kz-video mp4="/media/clip.mp4" poster="/media/team/photo.png" alt="${name}"><p>Text of ${name}</p></kz-video>`;
      await on.cmd('components.set', { name: 'film', html: `<div class="kz-stack">${video('the component')}</div>` });
      await newPage(on, 'films', 'Films', `<p>Before ${video('the section')} after</p><kz-component name="film"></kz-component>`);
      await on.cmd('entries.create', { type: 'article', title: 'A film', fields: { summary: 'With a film.', body: `<p>See this.</p>${video('the article')}`, categories: ['news'], author: 'robin-example' } });
    },
    read: async (on) => {
      const texts = [(await on.cmd('sections.get', { id: 'films-text' })).html, (await on.cmd('components.get', { name: 'film' })).html, (await on.cmd('entries.get', { id: 'article-a-film' })).fields.body];
      const pages = [await main(on, '/films'), await textOf(on, '/blog/a-film')];
      for (const x of texts) expect(x).toContain('<kz-video mp4=');
      expect(pages.map((x) => x.match(/<source src="[^"]*clip\.mp4/g)?.length)).toEqual([2, 1]);
      return [texts, pages];
    },
    older: async (on) => {
      for (const at of ['/films', '/blog/a-film']) expect(await main(on, at)).not.toContain('kz-video mp4');
      await on.cmd('sections.patch', { id: 'films-text', ops: [{ op: 'setText', path: '0.0', text: 'All films' }] });
      await on.cmd('entries.update', { id: 'article-a-film', title: 'Our film' });
    },
  },
  {
    since: '1.0.3', what: 'a font of the site, chosen for the headings',
    make: async (on) => {
      await on.cmd('fonts.upload', { family: 'brand-sans', data: fontFile({ weight: 700 }).toString('base64'), license: 'SIL Open Font License 1.1' });
      await on.cmd('tokens.update', { patch: { fonts: { heading: { family: 'brand-sans', weight: 700 } } } });
    },
    read: async (on) => {
      const html = await page(on, '/');
      expect(html).toContain('/_kz/site/brand-sans.');
      return [(await on.cmd('tokens.get')).tokens.fonts, (await on.cmd('fonts.list')).fonts.filter((f: any) => f.id === 'brand-sans'), /@font-face\{[^}]*brand-sans[^}]*\}/.exec(html)?.[0]];
    },
    older: async (on) => {
      expect((await on.cmd('tokens.get')).tokens.fonts.heading).toMatchObject({ family: 'inter', weight: 700 });
      await on.cmd('tokens.update', { patch: { fonts: { heading: { weight: 600 } }, radius: { m: 9 } } });
    },
  },
  {
    since: '1.0.3', what: 'a script with an element of its own, and one that an admin took off the site',
    make: async (on) => {
      await on.cmd('scripts.set', { id: 'my-logo', code: "customElements.define('my-logo', class extends HTMLElement {});" });
      await newPage(on, 'logo', 'Logo', '<my-logo>Bakery</my-logo>');
      await on.cmd('scripts.set', { id: 'gone', code: 'document.title = 1' });
      on.kept.gone = (await on.cmd('publish', { message: 'With a script that was no good' })).snapshot;
      await on.cmd('scripts.delete', { id: 'gone' });
    },
    read: async (on) => {
      const html = await page(on, '/logo');
      expect(html).toContain('/_kz/site/my-logo.');
      expect(html).not.toContain('/_kz/site/gone.');
      // Without the time: a release that knows scripts writes this one again when it takes changes back.
      return [(await on.cmd('scripts.list')).scripts.map(({ at: _, ...x }: any) => x), await main(on, '/logo')];
    },
    older: async (on) => {
      const html = await page(on, '/logo');
      expect(html).toContain('<my-logo>Bakery</my-logo>');
      expect(html).not.toContain('/_kz/site/');
      // It knows nothing of scripts, so this may not bring the one back that was taken off.
      await on.cmd('rollback', { snapshot: on.kept.gone });
    },
  },
  {
    since: '1.0.3', what: 'people with a role and a password, where they are signed in, and an app that one of them connected',
    make: async (on) => {
      const { person, link } = await on.cmd('people.invite', { name: 'Ann Miller', email: 'ann@example.com', role: 'publish', site: (await on.cmd('site.get')).slug });
      on.kept.ann = { id: person.id, browser: new Browser(sendTo(on.url)) };
      await on.kept.ann.browser.open();
      expect((await on.kept.ann.browser.accept(link)).json).toMatchObject({ ok: true });
      on.kept.ann.key = on.kept.ann.browser.key;
      await on.cmd('people.invite', { name: 'Bo Invited', email: 'bo@example.com', role: 'content' });
      on.kept.annsApp = await connect(on, { email: 'ann@example.com', password: PASSWORD });
    },
    read: async (on) => {
      const { browser } = on.kept.ann as { browser: Browser };
      await browser.at(sendTo(on.url)).open();
      browser.key ??= on.kept.ann.key; // npm test needs no built admin, and on Node no other page gives the key
      expect(await browser.cmd('auth.whoami')).toMatchObject({ status: 200, data: { name: 'Ann Miller', email: 'ann@example.com' } });
      expect((await new Browser(sendTo(on.url)).signIn('ann@example.com', PASSWORD)).status).toBe(200);
      expect(await asApp(on, on.kept.annsApp)).toBe(true);
      const people = (await on.cmd('people.list')).people.map((p: any) => [p.name, p.email, p.role, p.site, p.hasPassword, p.invitedUntil]);
      expect(people).toEqual(expect.arrayContaining([['Ann Miller', 'ann@example.com', 'publish', expect.any(String), true, undefined], ['Bo Invited', 'bo@example.com', 'content', null, false, expect.any(String)]]));
      return people;
    },
    older: async (on) => {
      const { browser } = on.kept.ann as { browser: Browser };
      expect((await browser.at(sendTo(on.url)).cmd('auth.whoami')).status).toBe(401);
      expect(await asApp(on, on.kept.annsApp)).toBe(401);
    },
  },
  {
    since: '1.0.4', what: 'item types in an order of their own',
    make: async (on) => {
      for (const [id, order] of [['team', 1], ['car', 2]] as const) await on.cmd('types.set', { id, def: { name: id, fields: [{ name: 'role', label: 'Role', type: 'text' }], order } });
    },
    read: async (on) => {
      const types = (await on.cmd('types.list')).types.map((t: any) => [t.id, t.name, t.order]).filter(([id]: string[]) => ['team', 'car'].includes(id!));
      expect(types.map(([id]: string[]) => id)).toEqual(['team', 'car']);
      expect(types[0][2]).toBeLessThan(types[1][2]);
      return types;
    },
    older: async (on) => {
      await on.cmd('types.set', { id: 'team', def: { name: 'Our team', fields: [] } });
      await on.cmd('entries.create', { type: 'team', title: 'Robin' });
    },
  },
  {
    since: '1.0.4', what: 'a page, an entry and a picture whose names have no Latin letters',
    make: async (on) => {
      on.kept.page = (await on.cmd('pages.create', { title: '关于我们', sections: [] })).id;
      await on.cmd('types.set', { id: 'treatment', def: { name: '项目', fields: [{ name: 'price', label: '价格', type: 'money' }] } });
      on.kept.entry = (await on.cmd('entries.create', { type: 'treatment', title: '法式美甲', fields: { price: 30 } })).id;
    },
    read: async (on) => {
      expect([on.kept.page, on.kept.entry]).toEqual([expect.stringMatching(/^page-\d+$/), expect.stringMatching(/^treatment-\d+$/)]);
      const titles = [(await on.cmd('pages.get', { id: on.kept.page })).title, (await on.cmd('entries.get', { id: on.kept.entry })).title];
      expect(titles).toEqual(['关于我们', '法式美甲']);
      return titles;
    },
    older: async (on) => {
      await on.cmd('pages.update', { id: on.kept.page, navTitle: '关于' });
      expect((await on.cmd('entries.get', { id: on.kept.entry })).title).toBe('法式美甲');
    },
  },
  {
    since: '1.0.4', what: 'an element of a script as the logo in the header',
    make: (on) => on.cmd('site.update', { patch: { logo: { src: '/media/team/photo.png', alt: 'Bakery', element: 'my-logo' } } }),
    read: async (on) => {
      const brand = /<a class="kzh-brand".*?<\/a>/s.exec(await page(on, '/'))![0];
      expect(brand).toMatch(/<my-logo[^>]*>.*<img[^>]*alt="Bakery"/s);
      return [(await on.cmd('site.get')).settings.logo, brand];
    },
    older: async (on) => {
      const { html } = await on.cmd('preview.render', { path: '/', full: true });
      expect(/<a class="kzh-brand".*?<\/a>/s.exec(html)![0]).toMatch(/^(?!.*my-logo).*<img[^>]*alt="Bakery"/s);
      await on.cmd('site.update', { patch: { logo: { alt: 'Our bakery' } } });
    },
  },
  {
    since: '1.0.4', what: 'another picture for phones, in a section and as the poster of a video, and movement inside one step of a scene',
    make: async (on) => {
      await on.cmd('theme.setCss', { css: `${(await on.cmd('theme.getCss')).css}.bar{transform:scaleX(var(--kz-step-p,1))}` });
      await on.cmd('media.upload', { path: 'tall.png', data: PNG, alt: 'The shelf, tall' });
      await newPage(on, 'phones', 'Phones', '<img src="/media/team/photo.png" mobile-src="/media/tall.png" mobile-sizes="50vw" alt="The shelf"><kz-video mp4="/media/clip.mp4" poster="/media/team/photo.png" mobile-poster="/media/tall.png" mobile-sizes="50vw" alt="A clip"><p>Text of the clip</p></kz-video><div data-kz-pin><ol><li data-kz-step><i class="bar"></i>First</li><li data-kz-step>Second</li></ol></div>');
    },
    read: async (on) => {
      const { html } = await on.cmd('sections.get', { id: 'phones-text' }), shown = await main(on, '/phones');
      expect(html).toContain('mobile-src="/media/tall.png" mobile-sizes="50vw"');
      expect(shown.match(/<source media="[^"]*" srcset="[^"]*tall/g)).toHaveLength(2);
      expect(await page(on, '/')).toContain('var(--kz-step-p,1)');
      return [html, shown, (await on.cmd('theme.getCss')).css];
    },
    older: async (on) => {
      const { html } = await on.cmd('preview.render', { path: '/phones' });
      expect(html).toMatch(/<img[^>]*src="\/media\/team\/photo\.png[^"]*"[^>]*alt="The shelf"/);
      expect(html).toContain('First');
      await on.cmd('sections.patch', { id: 'phones-text', ops: [{ op: 'setText', path: '0.0', text: 'All pictures' }] });
    },
  },
  {
    since: '1.0.4', what: 'who changed what since a version, also an app that is no longer connected',
    make: async (on) => {
      const apps = async () => (await on.cmd('auth.apps.list')).apps.map((a: any) => a.id) as string[];
      const others = await apps(), app = await connect(on, { key: on.token });
      on.kept.version = (await on.cmd('publish', { message: 'Before the app' })).snapshot;
      expect(await asApp(on, app, 'pages_create', { slug: 'by-the-app', title: 'By the app' })).toBe(true);
      expect(await asApp(on, app, 'fonts_upload', { family: 'brand-sans', data: fontFile({ weight: 400 }).toString('base64'), license: 'SIL Open Font License 1.1' })).toBe(true);
      await on.cmd('auth.apps.revoke', { id: (await apps()).find((id) => !others.includes(id)) });
    },
    read: async (on) => {
      const revisions: any[] = [];
      for (let next: number | null | undefined; next !== null;) {
        const r = await on.cmd('revisions.list', { since: on.kept.version, limit: 200, ...(next ? { before: next } : {}) });
        revisions.push(...r.revisions);
        next = r.next ?? null;
      }
      const first = revisions.slice(-2).map((r: any) => [r.entity, r.entityId, r.by.kind, r.by.name, r.by.for?.name]);
      expect(first).toEqual([['font', 'brand-sans', 'app', 'Example Assistant', 'admin'], ['page', 'by-the-app', 'app', 'Example Assistant', 'admin']]);
      return revisions.slice(-2);
    },
  },
  {
    since: '1.0.6', what: 'an entry with an address of its own',
    make: async (on) => {
      await on.cmd('types.set', { id: 'guide', def: { name: 'Guide', url: '/guides/{slug}', fields: [{ name: 'text', label: 'Text', type: 'richtext' }] } });
      await on.cmd('entries.create', { type: 'guide', title: 'First steps', path: '/old/ガイド/first-steps/', fields: { text: '<p>Begin here.</p>' }, seo: { title: 'Begin' } });
      await on.cmd('entries.create', { type: 'guide', title: 'In the papers', path: '/media/our-story', fields: { text: '<p>They came by.</p>' } });
    },
    read: async (on) => {
      const [{ path, slug, title, seo }] = [await on.cmd('entries.get', { id: 'guide-first-steps' })];
      expect([path, seo]).toEqual(['/old/ガイド/first-steps', { title: 'Begin' }]);
      return [path, slug, title, await main(on, encodeURI(path)), await main(on, '/media/our-story')];
    },
    older: async (on) => {
      expect(await drafted(on, '/guides/first-steps')).toContain('First steps');
      expect(await drafted(on, '/guides/in-the-papers')).toContain('In the papers');
      await page(on, '/media/our-story', 404);
      await on.cmd('seo.set', { entry: 'guide-first-steps', patch: { description: 'By the older release' } });
    },
  },
  {
    since: '1.0.6', what: 'redirects of a folder and of a short address, and what is gone for good',
    make: async (on) => { for (const r of [{ from: '/shop/*', to: '/blog/*' }, { from: '/?p=14907', to: '/about' }, { from: '/blog/?p=14907', to: '/about' }, { from: '/api/clients', to: '/about' }, { from: '/summer-sale', code: 410 }]) await on.cmd('redirects.set', r); },
    read: async (on) => {
      for (const [at, status] of [['/shop/x', 301], ['/?p=14907', 301], ['/blog?p=14907', 301], ['/api/clients', 301], ['/summer-sale', 410]] as const) await page(on, at, status);
      return (await on.cmd('redirects.list')).redirects;
    },
    older: async (on) => { await page(on, '/shop/x', 404); for (const at of ['/?p=14907', '/blog?p=14907']) await page(on, at); },
  },
  {
    since: '1.0.6', what: 'the code that shows a search engine whose website it is',
    make: (on) => on.cmd('site.update', { patch: { seo: { verification: { google: 'AbC_12-3xyz=' } } } }),
    read: async (on) => { expect(await page(on, '/')).toContain('<meta name="google-site-verification" content="AbC_12-3xyz=">'); return (await on.cmd('site.get')).settings.seo; },
  },
  {
    since: '1.0.6', what: 'an article that leads on: its contents, those beside it and related to it, the minutes, tags, the start of its text on its card, and a category below another with the number of its articles',
    make: async (on) => {
      await on.cmd('blog.setup', { categories: ['Garden', 'Pots'], tags: ['Spring'] });
      await on.cmd('entries.update', { id: 'category-pots', fields: { parent: 'garden' } });
      const body = ['Soil', 'Water', 'Light'].map((h) => `<h2>${h}</h2><p>${'Some words. '.repeat(100)}</p>`).join('');
      await on.cmd('entries.create', { type: 'article', title: 'Pots in spring', date: '2026-01-02', fields: { body, categories: ['pots'] } });
      await on.cmd('entries.update', { id: 'article-pots-in-spring', fields: { tags: ['spring'] } });
      const list = '<p>Articles: <kz-field name="count"></kz-field></p><kz-slot name="list" of="article" where="slug=pots-in-spring,first-article" sort="given"></kz-slot>';
      await on.cmd('components.set', { name: 'blog-category', html: `${(await on.cmd('components.get', { name: 'blog-category' })).html}${list}` });
    },
    read: async (on) => {
      const { html } = await on.cmd('components.get', { name: 'blog-article' }), shown = await main(on, '/blog/pots-in-spring');
      for (const x of ['<kz-slot name="toc" of="body" float', '<kz-slot name="previous">', '<kz-slot name="next">', '<kz-field name="minutes">', '<kz-field name="updated">']) expect(html).toContain(x);
      for (const x of ['>Garden</a>', '<a href="#water">', 'class="kz-turn"', 'Related articles', '3 min read']) expect(shown).toContain(x);
      expect(await main(on, '/blog/tag/spring')).toContain('Pots in spring');
      expect(await main(on, '/blog')).toContain('<p>Some words. Some words.');
      expect((await main(on, '/blog/category/garden')).replace(/<[^>]*>/g, ' ')).toMatch(/Articles: 1 .*Pots in spring.*First article/s);
      const { updatedAt, textAt } = await on.cmd('entries.get', { id: 'article-pots-in-spring' });
      expect(Date.parse(textAt)).toBeLessThan(Date.parse(updatedAt));
      return [html, shown, textAt, (await on.cmd('entries.get', { id: 'category-pots' })).fields, (await on.cmd('types.list')).types.find((x: any) => x.id === 'article').fields];
    },
    older: async (on) => {
      const shown = await drafted(on, '/blog/pots-in-spring');
      expect(shown).toContain('<h2>Water</h2>');
      expect(shown).not.toMatch(/kz-toc|kz-turn|min read/);
      expect(await drafted(on, '/blog/category/garden')).toContain('Articles: ');
      expect(await drafted(on, '/blog')).not.toContain('Some words.');
      await on.cmd('components.set', { name: 'blog-article', html: `${(await on.cmd('components.get', { name: 'blog-article' })).html}<p>The end</p>` });
      await on.cmd('entries.update', { id: 'category-pots', fields: { summary: 'Everything in pots.' } });
    },
  },
  {
    since: '1.0.6', what: 'a search on a page and in the header, and a page for wrong addresses',
    make: async (on) => {
      await newPage(on, 'find', 'Find', '<kz-slot name="search"></kz-slot><p>Or ask us.</p>');
      await newPage(on, 'lost', 'This page is gone', '<kz-slot name="search" results="/find" label="Look again"></kz-slot><p>Or start again.</p>');
      await on.cmd('site.update', { patch: { header: { search: '/find' }, notFoundPage: 'lost' } });
    },
    read: async (on) => {
      const texts = await Promise.all(['find-text', 'lost-text'].map(async (id) => (await on.cmd('sections.get', { id })).html));
      expect(texts[0]).toContain('<kz-slot name="search"></kz-slot><p>');
      expect(await page(on, /data-kz-search="([^"]+)"/.exec(await main(on, '/find'))![1]!)).toContain('Or ask us.');
      const lost = await page(on, '/nowhere', 404);
      expect([await page(on, '/'), lost].map((x) => x.split('<form class="kz-search-form" role="search" action="/find"').length - 1)).toEqual([1, 2]);
      expect(lost).toContain('Or start again.');
      return texts;
    },
    older: async (on) => {
      expect(await drafted(on, '/find')).toMatch(/<h1>Find<\/h1><span[^>]*><\/span><p>Or ask us\.<\/p>/);
      expect(await drafted(on, '/nowhere')).not.toContain('Or start again.');
      expect(await drafted(on, '/lost')).toContain('Or start again.');
      await on.cmd('sections.patch', { id: 'find-text', ops: [{ op: 'setText', path: '0.0', text: 'Find it' }] });
    },
  },
  {
    since: '1.0.6', what: 'a blog that moved in from WordPress, and what the next run of the import knows of it',
    make: async (on) => {
      // Nobody answers there: everything is in the file.
      const old = 'http://127.0.0.1:1', file = {
        index: { name: 'Slow Rides', home: old, language: 'en-GB' }, users: [{ id: 1, name: 'Mia Holt', slug: 'mia', link: `${old}/author/mia` }], categories: [{ id: 2, name: 'Rides', slug: 'rides', link: `${old}/topics/rides` }],
        posts: [{
          id: 7, slug: 'over-the-pass', link: `${old}/blog/over-the-pass`, title: 'Over the pass', author: 1, categories: [2], date_gmt: '2019-05-04T10:00:00', modified_gmt: '2020-06-07T08:09:10',
          content: '<h1>The way up</h1><table><tr><td>Metres</td><td>900</td></tr></table><p>Up again.</p><iframe src="https://www.google.com/maps/embed?pb=1"></iframe>',
        }],
      };
      await movedIn(on, file);
      // Not for good: the releases before 1.0.6 give what they put back with an undo the time of that.
      expect((await on.cmd('entries.get', { id: 'article-over-the-pass' })).updatedAt).toBe('2020-06-07T08:09:10.000Z');
    },
    read: async (on) => {
      const { path, fields } = await on.cmd('entries.get', { id: 'article-over-the-pass' });
      expect(path).toBe('/blog/over-the-pass');
      expect(await on.cmd('import.wordpress', { source: { file: '127.0.0.1:1' }, step: 'articles' })).toMatchObject({ made: 0, same: 1 });
      expect(await on.cmd('import.wordpress', { source: { file: '127.0.0.1:1' }, step: 'report' })).toMatchObject({ left: { map: 1 } });
      await page(on, '/?p=7', 301);
      return [fields, await textOf(on, path), await main(on, '/topics/rides')];
    },
    older: async (on) => {
      expect(await drafted(on, '/blog/over-the-pass')).toContain('<td>900</td>');
      await on.cmd('entries.update', { id: 'article-over-the-pass', title: 'Over the high pass' });
    },
  },
  {
    since: '1.0.6', what: 'a language that got another name and then left the website',
    make: async ({ cmd, kept }) => {
      const { locales } = (await cmd('site.get')).settings, languages = (more: string[], formerLocales?: object) => cmd('site.update', { patch: { locales: [...locales, ...more] }, formerLocales });
      await languages(['da']);
      kept.away = (await cmd('pages.translate', { id: 'about', locale: 'da', slug: 'om-os', title: 'Om os' })).id;
      await languages(['nb'], { da: 'nb' });
      await languages([], { nb: 'hide' });
    },
    read: async (on) => {
      const { headers } = await fetch(`${on.url}/nb/om-os`, { redirect: 'manual' }), { page: p, sections } = await on.cmd('pages.get', { id: on.kept.away });
      expect(headers.get('location')).toMatch(/\/about$/);
      return [p, sections];
    },
    older: async (on) => { await page(on, '/nb/om-os', 404); },
  },
  {
    since: '1.0.7', what: 'the words where something was removed for good',
    make: async ({ cmd }) => {
      await cmd('redirects.set', { from: '/spring-sale', code: 410 });
      await cmd('site.update', { patch: { gone: { title: 'The sale is over', text: { en: 'See our prices.' } } } });
    },
    read: async (on) => {
      const html = await page(on, '/spring-sale', 410);
      expect(html).toContain('<strong>The sale is over</strong> See our prices.');
      return html.includes('Or start again.');
    },
  },
  {
    since: '1.0.7', what: 'the mark that an article had in the feed of its former website',
    make: async (on) => {
      const old = 'http://127.0.0.1:2', posts = [{ id: 9, guid: `${old}/?p=9`, slug: 'along-the-river', link: `${old}/blog/along-the-river`, title: 'Along the river', excerpt: 'By the water.', date_gmt: '2021-05-04T10:00:00', content: '<p>Slowly.</p>' }];
      await movedIn(on, { index: { name: 'Slow Walks', home: old, language: 'en-GB' }, posts });
    },
    read: async (on) => {
      const { guid, seo } = await on.cmd('entries.get', { id: 'article-along-the-river' });
      expect([guid, seo]).toEqual(['http://127.0.0.1:2/?p=9', {}]);
      expect(await (await fetch(`${on.url}/blog/feed.xml`)).text()).toContain(`<guid isPermaLink="false">${guid}</guid>`);
      return guid;
    },
    older: async (on) => { await on.cmd('entries.update', { id: 'article-along-the-river', fields: { summary: 'By the older release.' } }); },
  },
  {
    since: '1.0.8', what: 'a product with a launch price, and its place on a page',
    make: async (on) => {
      await on.cmd('products.set', { id: 'checklist', name: 'Check list', currency: 'EUR', price: 1900, launch: { price: 900, places: 50 } });
      await newPage(on, 'checklist', 'Check list', '<kz-slot name="product" of="checklist"></kz-slot><p>As a PDF.</p>');
    },
    read: async (on) => {
      // What buyers can read about the seller is no part of the product, and older releases do not say it.
      const shown = await main(on, '/checklist'), { buyerInfo: _, ...product } = await on.cmd('products.get', { id: 'checklist' });
      expect(shown).toMatch(/€9<\/span> <s>€19<\/s>.*As a PDF\./s);
      expect(product).toMatchObject({ price: 1900, launch: { price: 900, places: 50, left: 50 }, onSale: false });
      return [shown, product, (await on.cmd('orders.list', { product: 'checklist' })).total];
    },
    older: async (on) => {
      const shown = await drafted(on, '/checklist');
      expect(shown).toContain('As a PDF.');
      expect(shown).not.toContain('€19');
      await page(on, '/_kz/shop/checkout?product=checklist', 404);
      await on.cmd('sections.patch', { id: 'checklist-text', ops: [{ op: 'setText', path: '0.0', text: 'The check list' }] });
    },
  },
  {
    since: '1.0.8', what: 'the versions of a product: one that is released, with its file, and an upload that is not complete',
    make: async (on) => {
      const at = { product: 'planner', version: '1.0.0' };
      await on.cmd('products.set', { id: 'planner', name: 'Tour planner', currency: 'EUR', price: 2900 });
      await on.cmd('products.versions.set', { ...at, notes: { en: '- For long rides' } });
      await on.cmd('products.versions.upload', { ...at, file: 'planner.zip', index: 0, data: 'VGhlIHBsYW4u', done: true });
      await on.cmd('products.versions.release', { ...at, notify: false });
      await on.cmd('products.versions.upload', { ...at, version: '1.1.0', file: 'planner.zip', index: 0, data: 'VGhlIG5leHQ=' });
      await newPage(on, 'planner', 'Planner', '<kz-slot name="product" of="planner" show="versions"></kz-slot><p>For the road.</p>');
    },
    read: async (on) => {
      const shown = await main(on, '/planner'), all = await on.cmd('products.versions.list', { product: 'planner' });
      expect(shown).toMatch(/<h3>Version 1\.0\.0<\/h3>.*<li>For long rides<\/li>/s);
      expect(all.versions).toMatchObject([{ version: '1.1.0', status: 'draft', uploads: [{ file: 'planner.zip', next: 1 }] }, { version: '1.0.0', status: 'released', files: [{ file: 'planner.zip', size: 9 }] }]);
      return [shown, all];
    },
    older: async (on) => {
      const shown = await drafted(on, '/planner');
      expect(shown).toContain('For the road.');
      expect(shown).not.toContain('Version 1.0.0');
    },
  },
  {
    since: '1.0.8', what: 'orders added by hand: one with a note and longer updates, and one that was refunded',
    make: async (on) => {
      const at = { product: 'binder', version: '1.0.0' }, add = (more: object) => on.cmd('orders.add', { product: 'binder', email: 'buyer@example.com', send: false, ...more });
      await on.cmd('products.set', { id: 'binder', name: 'Binder', currency: 'EUR', price: 2900, renewalPrice: 900 });
      await on.cmd('products.versions.upload', { ...at, file: 'binder.zip', index: 0, data: 'VGhlIGJpbmRlci4=', done: true });
      await on.cmd('products.versions.release', { ...at, notify: false });
      const { id } = await add({ note: 'Bank transfer' }), back = await add({ email: 'other@example.com' });
      await on.cmd('orders.update', { id, updatesUntil: '2099-12-31' });
      await on.cmd('orders.refund', { id: back.id, amount: 2900, currency: 'EUR' });
      on.kept.orders = [id, back.id];
    },
    read: async (on) => {
      const [paid, back] = [await on.cmd('orders.get', { id: on.kept.orders[0] }), await on.cmd('orders.get', { id: on.kept.orders[1] })];
      expect(paid).toMatchObject({ mode: 'manual', status: 'paid', note: 'Bank transfer', updatesUntil: '2099-12-31T23:59:59.999Z', refund: null });
      expect(back).toMatchObject({ status: 'refunded', refund: { status: 'refunded', amount: 2900 } });
      // Older releases say nothing of discount codes, nor of whether an order can be refunded, nor when one goes away, nor of the email with all links.
      return [paid, back].map(({ code: _, discount: _d, priceBefore: _p, codeGone: _g, refundable: _r, removedAt: _a, emails: { links: _l, ...emails }, ...order }: any) => ({ ...order, emails }));
    },
  },
  {
    since: '1.0.9', what: 'the two pages that buyers find at the checkout',
    make: async (on) => {
      await newPage(on, 'data-protection', 'Data protection', '<p>What we keep.</p>');
      await newPage(on, 'terms-of-sale', 'Terms of sale', '<p>What we promise.</p>');
      await on.cmd('site.update', { patch: { legal: { privacy: 'data-protection', terms: 'terms-of-sale' } } });
    },
    read: async (on) => {
      const { legal } = (await on.cmd('site.get')).settings, links = [...(await page(on, '/_kz/shop/checkout?product=none', 404)).matchAll(/<a href="([^"]*)" target="_blank" rel="noopener">([^<]*)</g)].map((m) => [m[1], m[2]]);
      expect(legal).toEqual({ privacy: 'data-protection', terms: 'terms-of-sale' });
      expect(links).toEqual([['/data-protection', 'Data protection'], ['/terms-of-sale', 'Terms of sale']]);
      return [legal, links];
    },
    older: async (on) => { expect(await drafted(on, '/terms-of-sale')).toContain('What we promise.'); },
  },
  {
    since: '1.0.10', what: 'discount codes, and an order that was paid with one',
    make: async (on) => {
      const at = { product: 'poster', version: '1.0.0' };
      await on.cmd('products.set', { id: 'poster', name: 'Poster', currency: 'EUR', price: 1900 });
      await on.cmd('products.versions.upload', { ...at, file: 'poster.zip', index: 0, data: 'VGhlIHBvc3Rlci4=', done: true });
      await on.cmd('products.versions.release', { ...at, notify: false });
      await on.cmd('discounts.create', { code: 'HALF-OFF', percent: 50, product: 'poster', uses: 3, until: '2099-12-31', note: 'For readers' });
      await on.cmd('discounts.create', { code: 'SPARE', amount: 500, currency: 'EUR', renewals: true, on: false });
      await on.selling(async (paypal) => {
        await on.cmd('products.set', { id: 'poster', onSale: true });
        on.kept.poster = await buyPoster(on, paypal, 'reader@example.com', 'half-off');
      });
    },
    read: async (on) => {
      const { discounts } = await on.cmd('discounts.list'), { emails: _, removedAt: _a, ...order } = await on.cmd('orders.get', { id: on.kept.poster.id }), receipt = await orderPage(on, on.kept.poster.home);
      expect(discounts).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'HALF-OFF', percent: 50, uses: 3, state: 'usable' }), expect.objectContaining({ code: 'SPARE', amount: 500, renewals: true, state: 'off' })]));
      expect(order).toMatchObject({ status: 'paid', amount: 950, code: 'HALF-OFF', discount: 950, priceBefore: 1900 });
      expect(receipt).toMatch(/€19[\s\S]*HALF-OFF[\s\S]*€9\.50/);
      return [discounts, order, receipt];
    },
    older: async (on) => {
      // The releases that sell show the receipt with the amount that was paid; those before them have no such page.
      const r = await fetch(on.url + on.kept.poster.home), html = await r.text();
      expect([r.status, html.includes('€9.50'), html.includes('HALF-OFF')]).toEqual(r.status === 404 ? [404, false, false] : [200, true, false]);
    },
  },
  {
    since: '1.0.10', what: 'the switch for refunds, and an order that was made while it was off',
    make: async (on) => {
      await on.cmd('shop.set', { refunds: false });
      await on.selling(async (paypal) => { on.kept.final = await buyPoster(on, paypal, 'final@example.com'); });
    },
    read: async (on) => {
      // Older releases do not say where buyers get their downloads again.
      const { downloads: _w, ...shop } = await on.cmd('shop.get'), { emails: _, removedAt: _a, ...order } = await on.cmd('orders.get', { id: on.kept.final.id }), receipt = await orderPage(on, on.kept.final.home);
      expect(shop).toEqual({ refunds: false });
      expect(order).toMatchObject({ status: 'paid', amount: 1900 });
      expect(receipt).toContain(FINAL);
      expect(await main(on, on.kept.poster.home)).not.toContain(FINAL);
      return [shop, order, receipt];
    },
    older: async (on) => {
      const r = await fetch(on.url + on.kept.final.home), html = await r.text();
      expect([r.status, html.includes('€19'), html.includes(FINAL)]).toEqual(r.status === 404 ? [404, false, false] : [200, true, false]);
    },
  },
  {
    since: '1.0.11', what: 'two unfinished purchases, one of which is paid late',
    make: (on) => on.selling(async (paypal) => {
      const [stays, late] = [await atPayPal(on, paypal, 'left@example.com'), await atPayPal(on, paypal, 'late@example.com')];
      on.kept.unfinished = { stays: ofOurs(stays), late: ofOurs(late), theirs: structuredClone(late) };
    }),
    read: async (on) => {
      const { stays, late, paid } = on.kept.unfinished, { orders, counts } = await on.cmd('orders.list'), left = await on.cmd('orders.list', { unfinished: true }), one = left.orders.find((o: any) => o.id === stays);
      expect(one).toMatchObject({ status: 'open', number: null, email: 'left@example.com', removedAt: expect.any(String) });
      expect(orders.map((o: any) => o.id)).not.toContain(stays);
      // Every order has a number of its own, above 0; the one that an older release has sold has the highest.
      const numbers = orders.map((o: any) => o.number);
      expect([Math.min(...numbers) > 0, new Set(numbers).size, counts.all]).toEqual([true, orders.length, orders.length]);
      if (paid) expect(orders[0]).toMatchObject({ id: late, status: 'paid', email: 'late@example.com' });
      else expect(left.orders.map((o: any) => o.id)).toContain(late);
      return [one.id, one.createdAt, one.amount, one.removedAt];
    },
    older: async (on) => {
      if ((await fetch(on.url + on.kept.poster.home)).status === 404) return; // it does not sell
      const { late, theirs } = on.kept.unfinished;
      await on.selling(async (paypal) => {
        paypal.orders.set(theirs.id, theirs);
        expect(await (await fetch(paypal.choose(theirs, 'pay'))).text()).toContain('Paid. Thank you!');
      });
      const order = await on.cmd('orders.get', { id: late });
      expect([order.status, order.number < 0]).toEqual(['paid', true]);
      on.kept.unfinished.paid = true;
    },
  },
  {
    // With the email of Cloudflare nobody has said that the account has the paid plan, so the page there has no form.
    since: '1.0.12', what: 'an email with the links to all orders of an address', only: (on) => !on.workers,
    make: (on) => on.selling(async () => {
      expect((await goOn(on, `${on.url}/_kz/shop/downloads`, { method: 'POST', body: new URLSearchParams({ email: 'Final@example.com', lang: 'en' }) })).search).toBe('?sent=1&lang=en');
      await expect.poll(async () => (await on.cmd('orders.get', { id: on.kept.final.id })).emails.links?.status, { timeout: 20_000 }).toBe('sent');
    }),
    read: async (on) => (await on.cmd('orders.get', { id: on.kept.final.id })).emails.links,
    older: async (on) => {
      for (const at of ['/_kz/shop/downloads', '/my-downloads']) expect((await fetch(on.url + at)).status, at).toBe(404);
      if ((await fetch(on.url + on.kept.poster.home)).status === 404) return; // it does not sell
      // As docs/upgrade.md says: a link to the easy address stops a publish there.
      const broken = async () => (await on.cmd('validate')).errors.map((x: any) => x.code);
      expect(await broken()).toEqual([]);
      await on.cmd('menus.set', { name: 'help', items: [{ label: 'My downloads', href: '/my-downloads' }] });
      expect(await broken()).toEqual(['broken_link']);
      await expect(on.cmd('publish')).rejects.toThrow('broken_link');
      await on.cmd('menus.delete', { name: 'help' });
    },
  },
];
