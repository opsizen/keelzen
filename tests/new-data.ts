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
import { commands, root } from './releases.js';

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
}
interface NewThing {
  since: string;
  what: string;
  /** Only where it can be made. */
  only?: (on: On) => boolean;
  /** Make it in the draft; it is published afterwards. */
  make(on: On): Promise<unknown>;
  /** What the version of today says about it: the same before and after the older release ran. */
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
async function asApp(on: On, token: string): Promise<unknown> {
  const r = await fetch(`${on.url}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'site_get', arguments: {} } }) });
  return r.status === 200 ? ((await r.json()) as any).result.structuredContent.ok : r.status;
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
    since: '1.0.2', what: 'email about leads through Cloudflare', only: (on) => on.workers,
    make: (on) => on.cmd('notifications.set', { provider: 'cloudflare', from: 'Salon <website@example.com>', to: ['owner@example.com'] }),
    read: async (on) => { const { provider, from, to } = await on.cmd('notifications.get'); expect(provider).toBe('cloudflare'); return { provider, from, to }; },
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
    read: async (on) => (await on.cmd('theme.getCss')).css,
  },
  {
    since: '1.0.2', what: 'sizes on a picture, a wide table and questions on a dark section',
    make: async (on) => {
      await newPage(on, 'prices', 'Prices', '<div class="shelf"><img src="/media/team/photo.png" alt="The shelf" width="300" height="200" sizes="(min-width: 60rem) 20rem, 100vw"></div><div class="kz-faq"><details><summary>Do you repair on Sundays?</summary><p>No.</p></details></div>', ' dark');
      await on.cmd('entries.create', { type: 'article', title: 'Wide table', fields: { summary: 'Prices.', body: `<table><tr>${'<th>Size</th>'.repeat(12)}</tr><tr>${'<td>$ 100.00</td>'.repeat(12)}</tr></table>`, categories: ['news'], author: 'robin-example' } });
    },
    read: async (on) => [(await on.cmd('sections.get', { id: 'prices-text' })).html, (await main(on, '/prices')).replace(/\s+/g, ' ')],
    older: async (on) => expect(await main(on, '/prices')).toContain('Do you repair on Sundays?'),
  },
  {
    since: '1.0.2', what: 'a form with recipients that nobody approved',
    make: async (on) => {
      const { token } = await on.cmd('auth.tokens.create', { name: 'builder', scopes: ['publish'], site: (await on.cmd('site.get')).slug });
      await commands(on.url, token)('forms.create', { preset: 'contact', id: 'ask', notify: { to: ['builder@example.com'] } });
    },
    read: async (on) => [(await on.cmd('forms.get', { id: 'ask' })).form, (await on.cmd('forms.get', { id: 'ask' })).recipients],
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
      const pages = await Promise.all(['/films', '/blog/a-film'].map((at) => main(on, at)));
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
      return [(await on.cmd('scripts.list')).scripts, await main(on, '/logo')];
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
      return (await on.cmd('people.list')).people.map((p: any) => [p.name, p.email, p.role, p.site, p.hasPassword, p.invitedUntil]);
    },
    older: async (on) => {
      const { browser } = on.kept.ann as { browser: Browser };
      expect((await browser.at(sendTo(on.url)).cmd('auth.whoami')).status).toBe(401);
      expect(await asApp(on, on.kept.annsApp)).toBe(401);
    },
  },
];
