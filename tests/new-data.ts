// What a version stores that the releases before it do not know. After an upgrade the way back stays open, so each of them has to go on with
// it: tests/upgrade-releases.test.ts makes everything in this list with the version of today, starts every earlier release on that data, and
// comes back. A new version adds what it stores newly to the end of NEW, and nothing else. What an older release cannot show it leaves out,
// but every page answers, every command works, and the version of today finds all of it again.
import { expect } from 'vitest';
import { approve, CALLBACK, pkce, type Send } from './oauth-client.js';
import { commands } from './releases.js';

/** A running installation with the site of `fill`. */
export interface On {
  url: string;
  /** Its admin key. */
  token: string;
  cmd: ReturnType<typeof commands>;
  /** It runs on Workers, with the email of Cloudflare. */
  workers: boolean;
  /** What a thing has to know again later, like a key. */
  kept: Record<string, string>;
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

/** What an app that is connected can do: the names of the pages, or the status that refuses it. */
async function asApp(on: On): Promise<unknown> {
  const r = await fetch(`${on.url}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${on.kept.app}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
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
    make: async (on) => {
      const json = async (r: Response) => { const body = await r.json() as any; expect(r.ok, JSON.stringify(body)).toBe(true); return body; };
      const { client_id } = await json(await fetch(`${on.url}/_kz/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Example Assistant', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' }) }));
      const { verifier, challenge } = pkce(), resource = `${on.url}/mcp`;
      const ask = new URLSearchParams({ client_id, redirect_uri: CALLBACK, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', resource, scope: 'read content design' });
      const send: Send = (url, init) => fetch(url, { ...init, redirect: 'manual' });
      const allowed = await approve(send, `${on.url}/_kz/oauth/authorize?${ask}`, { key: on.token });
      const code = new URL(allowed.headers.get('location')!).searchParams.get('code')!;
      on.kept.app = (await json(await fetch(`${on.url}/_kz/oauth/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id, redirect_uri: CALLBACK, resource }) }))).access_token;
    },
    read: async (on) => { expect(await asApp(on)).toBe(true); return (await on.cmd('auth.apps.list')).apps.map(({ lastUsedAt: _, ...a }: any) => a); },
    older: async (on) => expect(await asApp(on)).toBe(401),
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
];
