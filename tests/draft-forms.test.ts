// A form that only the draft has: visitors do not find it, before the first publish and after; somebody with access tries it in the preview.
import type { Browser } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSite } from '../src/commands/site.js';
import { execute } from '../src/commands/index.js';
import { FORMS_GLOBAL } from '../src/deploy/cloudflare/shared.js';
import { handle, resetCaches } from '../src/deploy/cloudflare/worker.js';
import { exportSite } from '../src/export/static.js';
import { chrome, inPage, launch, listen } from './browser.js';
import { ADMIN, hero, makeEnv, type Env } from './helpers.js';

let env: Env;
beforeEach(async () => { env = await makeEnv(); });
afterEach(() => env.close());

const form = (id: string, label: string) => ({ id, fields: [{ name: 'name', label, required: true }, { name: 'wish', label: 'Secret wish', required: true }] });
const placed = (id: string) => hero('home-hero', 'Hi', `<kz-form name="${id}"></kz-form>`);
let visitor = 0;
interface How { to?: string; json?: boolean; headers?: Record<string, string> }
const send = (body: Record<string, string>, o: How = {}) =>
  env.app.request(o.to ?? '/_kz/lead', { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/x-www-form-urlencoded', 'x-test-ip': `198.51.100.${++visitor}`, ...(o.json === false ? {} : { accept: 'application/json' }), ...o.headers }, body: new URLSearchParams(body).toString() });
const full = (id: string) => ({ _form: id, _kz_page: '/', name: 'Ann', wish: 'Tulips' });
const leads = async (site = 'demo') => (await execute({ platform: env.platform, actor: ADMIN, siteSlug: site, origin: 'https://demo.test' }, 'leads.list', {}) as any).data.leads.map((l: any) => l.form);
/** The page of the preview as somebody with this key gets it, and the address its form is sent to. */
const preview = async (token: string, o: { site?: string; host?: string; as?: string } = {}) => {
  const r = await env.get(`/_kz/preview/?${new URLSearchParams({ ...(o.site ? { site: o.site } : {}), ...(o.as ? { as: o.as } : {}) })}`, o.host, { authorization: `Bearer ${token}` });
  const html = await r.text();
  return { html, to: /<form[^>]* action="([^"]*)"/.exec(html)![1]!.replaceAll('&amp;', '&') };
};

describe('a form that only the draft has', () => {
  it('is not there for a visitor, before the first publish and after: no label, nothing stored, like a form that does not exist', async () => {
    await env.ok('forms.set', form('quote', 'Your secret name'));
    await env.ok('sections.update', { id: 'home-hero', html: placed('quote') });
    /** What a visitor gets who sends these forms, whole and with nothing in them, with and without JavaScript, and with things a stranger can add. */
    const refused = async (id: string) => {
      const answers: string[] = [];
      for (const body of [full(id), { _form: id }, { form: id, name: 'Ann' }] as Record<string, string>[]) for (const o of [
        {}, { json: false }, { headers: { authorization: 'Bearer kz_made_up' } }, { headers: { origin: 'null' } }, { to: '/_kz/lead?ticket=x' }, { to: `/_kz/lead?ticket=tok_0a.${Date.now() + 1e6}.${'0'.repeat(64)}` }, { to: '/_kz/lead?site=demo' },
      ] as How[]) {
        const r = await send(body, o), text = await r.text();
        expect([r.status, r.headers.get('location')], text).toEqual([400, null]);
        expect(text).toContain('This form is not available.');
        expect(text).not.toMatch(/secret|wish|"fields"/i);
        answers.push(text);
      }
      return answers;
    };
    expect(await refused('quote')).toEqual(await refused('nothing'));
    expect(await leads()).toEqual([]);

    await env.ok('publish');
    expect((await send(full('quote'))).status).toBe(200);
    // One that comes later is not there before the next publish, and a change of the one on the site neither.
    await env.ok('forms.set', form('late', 'Your secret name'));
    await env.ok('forms.set', { id: 'quote', fields: [...form('quote', 'Name').fields, { name: 'budget', label: 'Budget', required: true }] });
    expect(await refused('late')).toEqual(await refused('nothing'));
    expect((await send(full('quote'))).status).toBe(200);
    // Taken out of the draft, it is on the site until the next publish.
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Hi') });
    await env.ok('forms.delete', { id: 'quote' });
    expect((await send(full('quote'))).status).toBe(200);
    await env.ok('publish');
    expect(await refused('quote')).toEqual(await refused('nothing'));
    expect((await send(full('late'))).status).toBe(200);
    expect(await leads()).toEqual(['late', 'quote', 'quote', 'quote']);
  });

  it('is tried in the preview by somebody with a key, and the email about it has its labels', async () => {
    await env.ok('forms.set', form('quote', 'Your name'));
    await env.ok('sections.update', { id: 'home-hero', html: placed('quote') });
    await env.ok('notifications.set', { provider: 'webhook', to: ['owner@example.com'], secret: 'https://hooks.example.com/abcdefgh' });
    const mails: string[] = [];
    env.platform.notifier.fetchImpl = (async (_u: string, init: RequestInit) => { mails.push(JSON.parse(String(init.body)).text); return new Response('ok'); }) as unknown as typeof fetch;
    const { token, rec } = env.platform.instance.createToken('Reader', ['read'], 'demo');
    // A preview page has an origin of its own and sends no cookie.
    const headers = { origin: 'null' };
    for (const as of [undefined, 'visitor']) {
      const { to } = await preview(token, { as });
      expect(to).toMatch(/^\/_kz\/lead\?ticket=tok_/);
      expect((await (await send({ _form: 'quote', name: 'Ann' }, { to, headers })).json() as any).error.fields).toHaveProperty('wish');
      const r = await send(full('quote'), { to, headers });
      expect([r.status, r.headers.get('access-control-allow-origin')]).toEqual([200, '*']);
    }
    expect(await leads()).toEqual(['quote', 'quote']);
    await new Promise((r) => setTimeout(r, 40));
    expect(mails[0]).toContain('Secret wish: Tulips');

    // The ticket is for this alone: it opens no file and no page, and the one for files sends no form.
    const { html, to } = await preview(token);
    await env.ok('media.upload', { path: 'a.png', alt: 'A', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' });
    const own = new URL(to, 'https://demo.test').searchParams.get('ticket')!, files = env.platform.instance.previewTicket(rec.id, 'demo', 60_000, 'files')!.value;
    const picture = async (ticket: string) => (await env.get(`/media/a.png?ticket=${encodeURIComponent(ticket)}`)).status;
    expect([await picture(files), await picture(own)]).toEqual([200, 404]);
    expect((await env.get('/_kz/preview/', 'demo.test', { cookie: `kz_preview_demo=${own}` })).status).toBe(401);
    expect((await send(full('quote'), { to: `/_kz/lead?ticket=${encodeURIComponent(files)}` })).status).toBe(400);
    expect(html).not.toContain('action="/_kz/lead"');
    // It ends with the key that opened the preview.
    env.platform.instance.revokeToken(rec.id);
    expect((await send(full('quote'), { to })).status).toBe(400);
    expect(await leads()).toHaveLength(2);
  });

  it('goes to its own site from a preview on the host of another one, and to none without the ticket', async () => {
    createSite(env.platform, 'test', { slug: 'second', name: 'Second Shop', domains: ['second.test'] });
    const second = (cmd: string, input: unknown) => execute({ platform: env.platform, actor: ADMIN, siteSlug: 'second', origin: 'https://demo.test' }, cmd, input);
    await env.ok('forms.set', form('quote', 'Name'));
    await env.ok('publish');
    await second('forms.set', form('quote', 'Name'));
    await second('sections.update', { id: 'home-hero', html: placed('quote') });
    const { to } = await preview(env.token(['read'], null), { site: 'second' });
    expect(to).toMatch(/^\/_kz\/lead\?site=second&ticket=tok_/);
    expect((await send(full('quote'), { to })).status).toBe(200);
    expect([await leads('second'), await leads()]).toEqual([['quote'], []]);
    // The form of the same name on the host does not get what was meant for another site.
    for (const bad of ['/_kz/lead?site=second', to.replace(/.$/, (x) => (x === '0' ? '1' : '0')), to.replace('site=second', 'site=nobody')]) {
      const r = await send(full('quote'), { to: bad });
      expect([r.status, (await r.json() as any).error.code], bad).toEqual([400, 'lead_unknown_form']);
    }
    expect((await send(full('quote'), { to: to.replace('site=second&', '') })).status).toBe(200); // the live form of the host, as for every visitor
    expect([await leads('second'), await leads()]).toEqual([['quote'], ['quote']]);
  });

  it('is not in a static export, so its small Worker does not know it', async () => {
    await env.ok('forms.set', form('quote', 'Name'));
    await env.ok('publish');
    await env.ok('forms.set', form('late', 'Your secret name'));
    let forms = '';
    await exportSite(env.platform, 'demo', async (p, body) => { if (p === '_kz/forms.json') forms = String(body); });
    expect(forms).not.toMatch(/late|secret name/);
    const g = globalThis as Record<string, unknown>;
    resetCaches();
    g[FORMS_GLOBAL] = JSON.parse(forms);
    try {
      const nothing = new Proxy({}, { get: () => { throw new Error('the database is not asked'); } });
      const r = await handle(new Request('https://salon.test/_kz/lead', { method: 'POST', headers: { accept: 'application/json' }, body: new URLSearchParams({ _form: 'late', name: 'Ann' }) }), { DB: nothing } as any, { waitUntil: () => undefined } as any);
      const { error } = await r.json() as any;
      expect([r.status, error.code, error.message, error.fields]).toEqual([400, 'lead_unknown_form', 'This form is not available.', undefined]);
    } finally { delete g[FORMS_GLOBAL]; resetCaches(); }
  });
});

describe.skipIf(!chrome)('in a browser', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await launch(); });
  afterAll(() => browser?.close());

  it.each([true, false])('the preview sends the form and shows the answer (JavaScript: %s)', async (javaScriptEnabled) => {
    await env.ok('forms.set', { ...form('quote', 'Your name'), success: 'Thank you, Ann.' });
    await env.ok('sections.update', { id: 'home-hero', html: placed('quote') });
    const { url, stop } = await listen(env);
    try {
      await env.ok('site.domains.add', { domain: '127.0.0.1' });
      await inPage(browser, { javaScriptEnabled }, async (page) => {
        await page.goto(`${url}/_kz/preview-entry?token=${env.token(['read'])}&site=demo&path=/`);
        await page.getByLabel('Your name').fill('Ann');
        await page.getByLabel('Secret wish').fill('Tulips');
        const answer = page.waitForResponse((r) => r.url().includes('/_kz/lead'));
        await page.locator('.kz-form button[type=submit]').click();
        expect((await answer).status()).toBe(javaScriptEnabled ? 200 : 303);
        if (javaScriptEnabled) await page.getByText('Thank you, Ann.').waitFor();
      });
    } finally { await stop(); }
    expect(await leads()).toEqual(['quote']);
  });
});
