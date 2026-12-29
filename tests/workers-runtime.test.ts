// The whole platform in the real Workers runtime (local simulator).
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/core/sha256.js';
import { SETUP_KEY, script, setUp, simDir, startSim, type Sim } from './workers-sim.js';

const running: Sim[] = [];
const cleaners: (() => void)[] = [];
const start = async (dir: string, o?: Parameters<typeof startSim>[1]) => {
  const s = await startSim(dir, o);
  running.push(s);
  return s;
};
const fresh = () => {
  const d = simDir();
  cleaners.push(d.clean);
  return d.dir;
};
afterEach(async () => {
  for (const s of running.splice(0)) await s.stop();
  for (const c of cleaners.splice(0)) c();
});
const until = async (what: string, ok: () => boolean | Promise<boolean>, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await ok()) return;
  throw new Error(`timed out waiting: ${what}`);
};
const CONTACT = { id: 'contact', fields: [{ name: 'name', label: 'Name', type: 'text', required: true }, { name: 'message', label: 'Message', type: 'textarea' }] };
const postLead = async (url: string, fields: Record<string, string>) =>
  (await fetch(`${url}/_kz/lead`, { method: 'POST', headers: { accept: 'application/json' }, body: new URLSearchParams({ _form: 'contact', ...fields }) })).json() as Promise<any>;

describe('Keelzen on Workers', () => {
  it('shows visitors only that the website is not published yet until somebody publishes it, over a restart too', async () => {
    const dir = fresh();
    const hidden = async (url: string) => {
      const page = await fetch(url);
      expect(page.status).toBe(503);
      expect(page.headers.get('x-robots-tag')).toBe('noindex');
      const html = await page.text();
      expect(html).toContain('This website is not published yet');
      expect(html).not.toContain('Demo Studio');
      expect((await fetch(`${url}/sitemap.xml`)).status).toBe(404);
    };
    const a = await start(dir);
    const token = await setUp(a.url);
    await hidden(a.url);
    const preview = await fetch(`${a.url}/_kz/preview/`, { headers: { authorization: `Bearer ${token}` } });
    expect([preview.status, (await preview.text()).includes('Demo Studio')]).toEqual([200, true]);
    // Nor does a form of the draft take a request from them; somebody with a key tries it in the preview.
    await a.cmd(token, 'forms.set', CONTACT);
    await a.cmd(token, 'sections.create', { id: 'ask', page: 'home', html: '<section data-kz-section="ask" class="kz-section"><div class="kz-container"><h2>Ask</h2><kz-form name="contact"></kz-form></div></section>' });
    for (const fields of [{}, { name: 'Ann' }]) {
      const { ok, error } = await postLead(a.url, fields as Record<string, string>);
      expect([ok, error.code, error.fields]).toEqual([false, 'lead_unknown_form', undefined]);
    }
    expect((await a.cmd(token, 'leads.list')).data.total).toBe(0);
    const draft = await (await fetch(`${a.url}/_kz/preview/`, { headers: { authorization: `Bearer ${token}` } })).text();
    const to = /<form[^>]* action="([^"]*)"/.exec(draft)![1]!.replaceAll('&amp;', '&');
    expect((await fetch(a.url + to, { method: 'POST', headers: { origin: 'null', accept: 'application/json' }, body: new URLSearchParams({ _form: 'contact', name: 'Ann' }) })).status).toBe(200);
    expect((await a.cmd(token, 'leads.list')).data.total).toBe(1);
    await a.stop();
    running.pop();

    const b = await start(dir);
    await hidden(b.url);
    expect((await b.cmd(token, 'publish')).ok).toBe(true);
    const page = await fetch(b.url);
    expect([page.status, page.headers.get('x-robots-tag')]).toEqual([200, null]);
    const html = await page.text();
    expect(html).toContain('Demo Studio');
    expect(html).not.toContain('currenciesAccepted');
    expect(await (await fetch(`${b.url}/robots.txt`)).text()).toContain(`Sitemap: ${b.url}/sitemap.xml`);

    // Hidden from search engines: they may read the pages, because there they find the noindex.
    await b.cmd(token, 'site.update', { patch: { seo: { noindex: true } } });
    await b.cmd(token, 'publish');
    expect(await (await fetch(`${b.url}/robots.txt`)).text()).toBe('User-agent: *\nAllow: /\nDisallow: /_kz/preview/\n');
    expect(await (await fetch(b.url)).text()).toMatch(/<meta name="robots" content="noindex/);
    for (const slug of ['admin', 'api']) expect((await b.cmd(token, 'pages.create', { slug, title: 'Taken' })).error.code).toBe('address_reserved');
  });

  it('passes the smoke test, and keeps site, leads and keys over a restart', async () => {
    const dir = fresh(), lines: string[] = [], paypal = await (await script('paypal-practice.mjs')).startPractice();
    const a = await start(dir, { vars: { KEELZEN_PAYPAL_URL: paypal.url } });
    const { token } = await (await script('smoke.mjs')).runSmoke(a.url, { setupKey: SETUP_KEY, log: (l: string) => lines.push(l) });
    await paypal.stop();
    expect(lines.filter((l) => l.startsWith('ok   sell a file and download it'))).toHaveLength(1);
    await a.stop();
    running.pop();

    const b = await start(dir);
    expect(await (await fetch(`${b.url}/smoke-page`)).text()).toContain('First version');
    const leads = await b.cmd(token, 'leads.list');
    expect(leads.ok, JSON.stringify(leads)).toBe(true);
    expect(leads.data.leads.map((l: any) => l.fields.name)).toEqual(['Sam Visitor']);
    expect((await fetch(`${b.url}/_kz/setup`, { redirect: 'manual' })).status).toBe(302);
  });

  it('tries undos before it does them, and keeps nothing of the trial', async () => {
    const a = await start(fresh()), token = await setUp(a.url);
    await a.cmd(token, 'sections.create', { id: 'ask', page: 'home', html: '<section data-kz-section="ask" class="kz-section"><h2>Ask</h2></section>' });
    const newest = async () => (await a.cmd(token, 'revisions.list', { limit: 1 })).data.revisions[0].id;
    const { id } = (await a.cmd(token, 'revisions.list', { entity: 'section', id: 'ask' })).data.revisions[0], was = await newest();
    const back = (more = {}) => a.cmd(token, 'batch', { ifUnchanged: { revision: was, records: [], undoes: [id], ...more }, ops: [{ cmd: 'revisions.revert', input: { id } }] });
    expect((await back({ patches: [{ locales: ['xx'] }] })).error.code).toBe('invalid_locales');
    expect(await newest()).toBe(was);
    expect((await back()).data.results[0]).toMatchObject({ ok: true, data: { change: 'delete' } });
    expect(await newest()).toBe(was + 2); // the section, and the page that listed it
  });

  it('tells the address of now after each save, lets visitors have their pages while the website is checked, and does the next check when somebody gave one up', async () => {
    const a = await start(fresh(), { entry: 'tests/workers-images-entry.ts' }), token = await setUp(a.url);
    const [before, read, written, takenBack] = await (await fetch(`${a.url}/__test/versions`)).json() as string[][];
    const stayed = (now: string[], was: string[]) => now.map((x, i) => x === was[i]);
    // Of the whole database, of the table that is written, and of another one: the rows of a table are again those from before what is taken back.
    expect([stayed(read!, before!), stayed(written!, read!), stayed(takenBack!, written!)]).toEqual([[true, true, true], [false, false, true], [false, true, true]]);
    const ids = Array.from({ length: 40 }, (_, i) => `page-${i}`), at = async (id: string) => (await a.cmd(token, 'pages.get', { id })).data.path;
    expect((await a.cmd(token, 'batch', { ops: ids.map((id) => ({ cmd: 'pages.create', input: { id, title: id, slug: id } })) })).data.results.every((r: any) => r.ok)).toBe(true);
    expect(await at('page-1')).toBe('/page-1');
    await a.cmd(token, 'pages.update', { id: 'page-1', slug: 'moved' });
    expect(await at('page-1')).toBe('/moved');
    expect((await a.cmd(token, 'publish', { force: true })).ok).toBe(true);
    await a.cmd(token, 'pages.update', { id: 'page-2', title: 'Another title' });
    let done = false, answered = 0;
    const report = a.cmd(token, 'validate').finally(() => { done = true; });
    while (!done) { expect((await fetch(`${a.url}/moved`)).status).toBe(200); if (!done) answered++; }
    expect(answered).toBeGreaterThan(0);
    expect((await report).data.checked.routes).toBe(41);
    await a.cmd(token, 'batch', { ops: ids.map((id) => ({ cmd: 'pages.update', input: { id, title: `${id} again` } })) });
    const gone = new AbortController(), headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const left = fetch(`${a.url}/api/cmd/validate`, { method: 'POST', headers, body: '{}', signal: gone.signal }).then(() => 'it came', (e) => e.name);
    expect((await fetch(`${a.url}/moved`)).status).toBe(200);
    gone.abort();
    expect(await left).toBe('AbortError');
    expect((await a.cmd(token, 'validate')).data.checked.routes).toBe(41);
  });

  it('retries a failed lead notification from an alarm, also when the object is no longer in memory', async () => {
    const sent: any[] = [];
    let status = 503;
    const dir = fresh();
    const o = { entry: 'tests/workers-alarm-entry.ts', outbound: async (req: Request) => { sent.push(await req.json()); return new Response('x', { status }); } };
    let s = await start(dir, o);
    const token = await setUp(s.url);
    const ok = async (name: string, input: unknown) => {
      const r = await s.cmd(token, name, input);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      return r.data;
    };
    await ok('forms.set', CONTACT);
    await ok('publish', {});
    await ok('notifications.set', { provider: 'webhook', to: ['owner@example.com'], secret: 'https://hooks.example.com/keelzen' });
    const { id } = await postLead(s.url, { name: 'Ann' });
    await until('the first delivery fails', async () => (await ok('leads.get', { id })).notify.attempts === 1);
    const first = (await ok('leads.get', { id })).notify;
    expect(first.status).toBe('pending');
    expect(Date.parse(first.nextAt) - Date.now()).toBeGreaterThan(30_000);

    // Bring the retry closer than its real minute, then end the runtime and start it on the same data: the object and its
    // queue are gone, and only the stored alarm can start a new one, because nothing calls the Worker while we wait.
    // (Miniflare's unsafeEvictDurableObject is no use here: it blocks this process, which has to answer the webhook.)
    await fetch(`${s.url}/__test/retry-in?ms=4000`, { method: 'POST' });
    await s.stop();
    running.pop();
    expect(sent.length).toBe(1);
    status = 200;
    s = await start(dir, o);
    await until('the alarm sends it again', () => sent.length === 2);
    await until('the lead is marked as sent', async () => (await ok('leads.get', { id })).notify.status === 'sent');
    expect((await ok('leads.get', { id })).notify.attempts).toBe(2);
  });

  it('sends a request of a form through the Email binding, with sender, recipient, subject and answers', async () => {
    const calls: string[] = [];
    const s = await start(fresh(), { email: (line) => calls.push(line) });
    const token = await setUp(s.url);
    const ok = async (name: string, input: unknown = {}) => {
      const r = await s.cmd(token, name, input);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      return r.data;
    };
    await ok('forms.set', CONTACT);
    await ok('publish');
    expect((await ok('notifications.get')).cloudflare).toEqual({ ready: true, todo: null });
    await ok('notifications.set', { provider: 'cloudflare', from: 'Demo Studio <website@example.com>', to: ['owner@example.com', 'front@example.com'] });
    const { id } = await postLead(s.url, { name: 'Ann', message: 'Is Saturday free?' });
    await until('the binding is called', () => calls.length === 1);
    for (const part of ['website@example.com', 'Demo Studio', 'owner@example.com', 'front@example.com', 'New message from Ann']) expect(calls[0]).toContain(part);
    // The simulator keeps the text of a message in a file and names it.
    const text = fs.readFileSync(/Text: (.+)/.exec(calls[0]!)![1]!.trim(), 'utf8');
    for (const answer of ['Name: Ann', 'Message: Is Saturday free?']) expect(text).toContain(answer);
    await until('the lead is marked as sent', async () => (await ok('leads.get', { id })).notify.status === 'sent');
    expect((await ok('notifications.test')).to).toEqual(['owner@example.com', 'front@example.com']);
    expect(await ok('notifications.get')).toMatchObject({ state: 'on', last: { kind: 'test', ok: true } });
  });

  it('without the Email binding says what is missing instead of taking the provider', async () => {
    const s = await start(fresh());
    const token = await setUp(s.url);
    expect((await s.cmd(token, 'notifications.get')).data).toMatchObject({ state: 'off', cloudflare: { ready: false, todo: expect.stringContaining('--email') } });
    expect((await s.cmd(token, 'notifications.set', { provider: 'cloudflare', from: 'website@example.com', to: ['owner@example.com'] })).error.code).toBe('provider_not_ready');
  });

  it('holds one site: a second is refused with the reason, and deleting the site makes room without losing the token', async () => {
    const s = await start(fresh());
    const token = await setUp(s.url);
    await s.cmd(token, 'publish');
    const second = await s.cmd(token, 'site.create', { slug: 'second', name: 'Second' });
    expect(second.error.code).toBe('site_limit');
    expect(second.error.message).toContain('one site');
    expect(second.error.fix).toContain('Node host');
    expect(await (await fetch(s.url)).text()).toContain('Demo Studio'); // the refusal did not touch the first site

    expect((await s.cmd(token, 'site.delete', { slug: 'demo', confirm: 'demo' })).ok).toBe(true);
    expect((await s.cmd(token, 'site.create', { slug: 'second', name: 'Second', domains: ['not a host'] })).error.code).toBe('invalid_domain');
    const again = await s.cmd(token, 'site.create', { slug: 'second', name: 'Second' });
    expect(again.ok, JSON.stringify(again)).toBe(true);
    expect((await s.cmd(token, 'site.list')).data.sites.map((x: any) => x.slug)).toEqual(['second']);
  });

  it('stores media above the 2 MB value limit, searches leads with long text and hides what cannot run here', async () => {
    const s = await start(fresh());
    const token = await setUp(s.url);
    const png = new Uint8Array(2_500_000).map((_, i) => i % 251);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 40, 0, 0, 0, 30]);
    const up = await s.cmd(token, 'media.upload', { path: 'big.png', data: Buffer.from(png).toString('base64') });
    expect(up.ok, JSON.stringify(up)).toBe(true);
    expect(up.data).toMatchObject({ width: 40, height: 30 });
    await s.cmd(token, 'publish');
    const got = await fetch(`${s.url}/media/big.png`);
    expect(got.headers.get('content-type')).toBe('image/png');
    expect(sha256Hex(new Uint8Array(await got.arrayBuffer()))).toBe(sha256Hex(png));

    await s.cmd(token, 'forms.set', CONTACT);
    await s.cmd(token, 'publish');
    const text = 'Could you please tell me whether the workshop on Saturday still has free places?';
    expect((await postLead(s.url, { name: 'Ann', message: text })).ok).toBe(true);
    expect((await postLead(s.url, { name: 'Bob', message: 'Hi' })).ok).toBe(true);
    expect((await s.cmd(token, 'leads.list', { q: text.toUpperCase() })).data.total).toBe(1);

    const list = (await (await fetch(`${s.url}/api/commands`, { headers: { authorization: `Bearer ${token}` } })).json()) as any;
    const names: string[] = list.commands.map((c: any) => c.name);
    expect(names).toContain('publish');
    expect(names.filter((n) => n.startsWith('deploy.') || n === 'leads.pull')).toEqual([]);
    expect((await s.cmd(token, 'deploy.cloudflare.publish')).error.code).toBe('deploy_unavailable');
    expect((await fetch(`${s.url}/_kz/fonts/inter-latin-400-normal.woff2`)).headers.get('content-type')).toBe('font/woff2');
    expect((await fetch(`${s.url}/fonts/inter-latin-400-normal.woff2`)).status).toBe(404);
  });

  it('sends the old address of a file where the site says, until a file is there', async () => {
    const s = await start(fresh());
    const token = await setUp(s.url);
    const ok = async (name: string, input?: unknown) => { const r = await s.cmd(token, name, input); expect(r.ok, JSON.stringify(r)).toBe(true); };
    const answer = async (path: string) => { const r = await fetch(s.url + path, { redirect: 'manual' }); await r.arrayBuffer(); return [r.status, r.headers.get('location')]; };
    await ok('redirects.set', { from: '/media/prices.pdf', to: '/' });
    await ok('publish');
    expect(await answer('/media/prices.pdf')).toEqual([301, '/']);
    expect(await answer('/media/other.pdf')).toEqual([404, null]);
    await ok('media.upload', { path: 'prices.pdf', data: Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64') });
    await ok('publish');
    expect(await answer('/media/prices.pdf')).toEqual([200, null]);
  });

  it('public pages allow the counter of Cloudflare Web Analytics unless it is switched off; admin, setup and previews never do', async () => {
    const dir = fresh();
    const csp = async (at: string, headers = {}) => (await fetch(at, { headers })).headers.get('content-security-policy');
    const counter = /cloudflareinsights/;
    const on = await start(dir);
    expect(await csp(`${on.url}/_kz/setup`)).toMatch(/^(?!.*cloudflareinsights).+$/);
    const token = await setUp(on.url);
    await on.cmd(token, 'publish');
    for (const at of ['/', '/no-such-page']) {
      const page = await csp(on.url + at);
      expect(page, at).toContain("script-src 'self' https://static.cloudflareinsights.com;");
      expect(page, at).toContain("connect-src 'self' https://cloudflareinsights.com;");
    }
    const closed = async (url: string) => {
      expect(await csp(`${url}/admin/`)).toContain("script-src 'self';");
      expect(await csp(`${url}/admin/`)).not.toMatch(counter);
      expect(await csp(`${url}/_kz/preview/`, { authorization: `Bearer ${token}` })).toContain("script-src 'self';");
      expect(await csp(`${url}/_kz/preview/`, { authorization: `Bearer ${token}` })).not.toMatch(counter);
    };
    await closed(on.url);
    await on.stop();
    running.pop();

    const off = await start(dir, { vars: { KEELZEN_ANALYTICS: 'none' } });
    for (const at of ['/', '/no-such-page']) {
      expect(await csp(off.url + at), at).toContain("script-src 'self';");
      expect(await csp(off.url + at), at).not.toMatch(counter);
    }
    await closed(off.url);
  });

  it('refuses the setup without the secret KEELZEN_SETUP_KEY and says how to set it', async () => {
    const s = await start(fresh(), { setupKey: null });
    const page = await fetch(`${s.url}/_kz/setup`);
    expect(page.status).toBe(403);
    expect(await page.text()).toContain('wrangler secret put KEELZEN_SETUP_KEY');
    const post = await fetch(`${s.url}/_kz/setup`, { method: 'POST', body: new URLSearchParams({ name: 'Demo', slug: 'demo' }) });
    expect(post.status).toBe(403);
    expect(await post.text()).not.toContain('kz_');
  });
});
