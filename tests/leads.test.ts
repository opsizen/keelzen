import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NodeFetcher } from '../src/adapters/node/fetch.js';
import { WorkersFetcher } from '../src/adapters/workers/fetch.js';
import { fetchViaPort } from '../src/core/notifier.js';
import { exportSite } from '../src/export/static.js';
import { t, uiLocales } from '../src/i18n/index.js';
import { createNodePlatform } from '../src/adapters/node/platform.js';
import { startServer } from '../src/entry/node.js';
import { freePort, makeEnv, UNDO_V9, type Env } from './helpers.js';
import type { Actor } from '../src/core/instance.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const SECRET = 're_SuperSecret_9f8e7d6c';
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
let ipSeq = 0;
const nextIp = () => `198.51.100.${(++ipSeq % 250) + 1}`;

/** Salon on Chicago time with hours Mon–Sat 10–19, services in en + vi, a booking form on /book. */
async function salon(o: { clock?: { now: Date } } = {}) {
  const clock = o.clock ?? { now: new Date('2027-01-06T15:00:00Z') }; // Wed 09:00 in Chicago
  const e = await makeEnv({ locales: ['en', 'vi'], now: () => clock.now });
  await e.ok('site.update', { patch: { timezone: 'America/Chicago', business: { type: 'NailSalon', email: 'owner@salon.test', hours: [{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'], opens: '10:00', closes: '19:00' }] } } });
  await e.ok('types.set', { id: 'services', def: { name: 'Service', fields: [{ name: 'category', label: 'Category', type: 'select', options: [{ slug: 'manicure', name: { en: 'Manicure', vi: 'Làm móng tay' } }, { slug: 'pedicure', name: { en: 'Pedicure', vi: 'Làm móng chân' } }] }, { name: 'price', label: 'Price', type: 'money' }] } });
  const gel = await e.ok('entries.create', { type: 'services', title: 'Gel Manicure', fields: { category: 'manicure', price: 35 }, order: 1 });
  await e.ok('entries.create', { type: 'services', title: 'Sơn gel', locale: 'vi', translationOf: gel.id, fields: { category: 'manicure', price: 35 }, order: 1 });
  await e.ok('entries.create', { type: 'services', title: 'Spa Pedicure', fields: { category: 'pedicure', price: 45 }, order: 2 });
  await e.ok('entries.create', { type: 'services', title: 'Hidden Draft', status: 'draft', fields: { category: 'pedicure' }, order: 3 });
  const created = await e.ok('forms.create', { preset: 'booking' });
  await e.ok('pages.create', { slug: 'book', title: 'Book' });
  await e.ok('sections.create', { id: 'book-form', page: 'book', html: '<section data-kz-section="book-form" class="kz-section"><div class="kz-container narrow"><h1>Book</h1><kz-form name="booking"></kz-form></div></section>' });
  return { env: e, clock, created };
}

const post = (e: Env, body: Record<string, string | string[]>, json = true) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(body)) for (const x of Array.isArray(v) ? v : [v]) p.append(k, x);
  return e.app.request('/_kz/lead', { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/x-www-form-urlencoded', 'x-test-ip': nextIp(), ...(json ? { accept: 'application/json' } : {}) }, body: p.toString() });
};
const booking = { _form: 'booking', _kz_locale: 'en', _kz_page: '/book', name: 'Jane Doe', phone: '(555) 555-0100', email: 'jane@example.com', service: 'Gel Manicure', date: '2027-01-08', time: '10:30' };

describe('booking preset and rendering', () => {
  it('forms.create preset builds a localized booking form from business hours and services', async () => {
    const s = await salon();
    env = s.env;
    const def = s.created.form;
    expect(def.kind).toBe('booking');
    expect(def.fields.map((f: { name: string }) => f.name)).toEqual(['name', 'phone', 'email', 'service', 'date', 'time', 'notes']);
    expect(def.fields[0].label).toEqual({ en: 'Your name', vi: 'Họ tên' });
    expect(def.booking).toMatchObject({ timezone: 'America/Chicago', openHours: 'business', slotMinutes: 30, leadTimeMinutes: 60, maxDaysAhead: 60 });
    expect(def.fields[3].optionsFrom).toEqual({ type: 'services', groupField: 'category' });
    expect(s.created.embed).toBe('<kz-form name="booking"></kz-form>');
    const dup = await env.run('forms.create', { preset: 'booking' });
    expect(dup.error.code).toBe('form_exists');
    const bad = await env.run('forms.create', { id: 'x', fields: [{ name: 'a', type: 'select', label: 'A' }] });
    expect(bad.error.code).toBe('options_required');
    const tz = await env.run('forms.update', { id: 'booking', patch: { booking: { timezone: 'Mars/Base' } } });
    expect(tz.error.code).toBe('invalid_timezone');
  });

  it('renders an accessible booking form with slots, date limits, groups and inline success', async () => {
    const s = await salon();
    env = s.env;
    await env.ok('publish', {});
    const html = await (await env.get('/book')).text();
    const form = /<form[\s\S]*?<\/form>/.exec(html)![0];
    expect(form).toContain('id="kz-form-booking"');
    expect(form).toContain('data-kz-booking="');
    expect(form).toMatch(/<label for="kzf1-name">Your name<span class="kz-req" aria-hidden="true">\*<\/span><\/label>/);
    expect(form).toContain('autocomplete="name"');
    expect(form).toMatch(/type="tel"[^>]*autocomplete="tel"|autocomplete="tel"[^>]*inputmode="tel"/);
    expect(form).toContain('class="kz-fld half"');
    expect(form).toContain('<optgroup label="Manicure"><option value="Gel Manicure">Gel Manicure</option></optgroup><optgroup label="Pedicure"><option value="Spa Pedicure">Spa Pedicure</option></optgroup>');
    expect(form).not.toContain('Hidden Draft');
    expect(form).toMatch(/type="date"[^>]*min="2027-01-06" max="2027-03-07"/);
    expect(form).toContain('data-kz-slots><option value="">Choose a time</option><option value="10:00">10:00 AM</option>');
    expect(form).toContain('<option value="18:30">6:30 PM</option></select>');
    expect(form).toContain('name="_kz_hp"');
    expect(form).toContain('<input type="hidden" name="_form" value="booking">');
    expect(form).not.toMatch(/<script|style="/);
    const vi = await (await env.get('/vi')).text();
    expect(vi).toBeTruthy();
    const sent = await (await env.get('/book?sent=booking')).text();
    expect(sent).toContain('<p class="kz-form-msg ok" role="status" aria-live="polite"');
    expect(sent).toContain('Thank you. Your message has been sent.');
    const js = await (await env.get('/_kz/site.js')).text();
    expect(js).toContain('data-err-for');
    expect(js).toContain('kzBooking');
  });

  it('Vietnamese page shows Vietnamese labels and option names', async () => {
    const s = await salon();
    env = s.env;
    await env.ok('pages.translate', { id: 'book', locale: 'vi', slug: 'dat-lich', title: 'Đặt lịch' });
    await env.ok('publish', {});
    const html = await (await env.get('/vi/dat-lich')).text();
    expect(html).toContain('Họ tên');
    expect(html).toContain('<optgroup label="Làm móng tay"><option value="Gel Manicure">Sơn gel</option>');
    expect(html).toContain('Gửi yêu cầu đặt lịch');
    expect(html).toContain('<option value="10:00">10:00</option>');
  });
});

describe('submissions', () => {
  it('no-JS post redirects to the success anchor; JSON post returns the id; errors carry field messages', async () => {
    const s = await salon();
    env = s.env;
    await env.ok('publish', {});
    const r = await post(env, booking, false);
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/book#kz-sent-booking');
    const j = await (await post(env, { ...booking, time: '10:00', date: '2027-01-09' })).json();
    expect(j.ok).toBe(true);
    expect(j.id).toMatch(/^lead_[a-f0-9]{16}$/);
    const bad = await post(env, { ...booking, _kz_locale: 'vi', service: 'Haircut', date: '2027-01-10' });
    expect(bad.status).toBe(400);
    const be = (await bad.json()).error;
    expect(be.code).toBe('lead_invalid');
    expect(be.fields.service).toBe('Vui lòng chọn một mục trong danh sách.');
    expect(be.fields.date).toMatch(/Tiệm nghỉ/);
    const spam = await post(env, { ...booking, _kz_hp: 'x' });
    expect((await spam.json()).ok).toBe(true);
    const list = await env.ok('leads.list', {});
    expect(list.total).toBe(2);
    expect(list.leads[0]).toMatchObject({ form: 'booking', status: 'new', locale: 'en', page: '/book', notify: { status: 'off' } });
  });

  it('one that could not be sent: visitors read the text of the form, else to call only where the site has a phone number', async () => {
    const e = env = await makeEnv({ locales: uiLocales() });
    await e.ok('forms.create', { preset: 'contact' });
    await e.ok('forms.create', { id: 'visit', fields: [{ name: 'name', label: 'Name', required: true }], success: 'See you soon.', failure: { en: 'Please write to us.', de: 'Bitte schreiben Sie uns.' } });
    await e.ok('sections.update', { id: 'home-hero', html: '<section data-kz-section="home-hero" class="kz-section"><h1>Demo</h1><kz-form name="contact"></kz-form><kz-form name="visit"></kz-form></section>' });
    for (const L of uiLocales().slice(1)) await e.ok('sections.create', { page: `home-${L}`, html: '<section class="kz-section"><kz-form name="contact"></kz-form><kz-form name="visit"></kz-form></section>' });
    const errors = async (L: string) => [...(await (await e.get(L === 'en' ? '/' : `/${L}`)).text()).matchAll(/ data-err="([^"]*)"/g)].map((m) => m[1]);
    const own = (L: string) => (L === 'de' ? 'Bitte schreiben Sie uns.' : 'Please write to us.');
    for (const [phone, key] of [[null, 'form.error'], ['+1 555 555 0123', 'form.error_call']] as const) {
      await e.ok('site.update', { patch: { business: { phone } } });
      await e.ok('publish');
      for (const L of uiLocales()) expect(await errors(L), L).toEqual([t(L, key), own(L)]);
    }

    // The same when the page was sent and the request could not be stored, with JavaScript and without, here and in the copy on Cloudflare.
    e.platform.site('demo').db.run('ALTER TABLE leads RENAME TO away');
    for (const [form, L, text] of [['contact', 'ja', t('ja', 'form.error_call')], ['visit', 'de', own('de')]] as const) {
      const body = { _form: form, _kz_locale: L, _kz_page: `/${L}`, name: 'Ann', phone: '+1 555 555 0100', message: 'Hello' };
      const res = await post(e, body);
      expect([res.status, (await res.json()).error]).toEqual([500, expect.objectContaining({ code: 'internal', message: text })]);
      const page = await post(e, body, false);
      expect([page.status, await page.text()]).toEqual([500, expect.stringMatching(new RegExp(`<html lang="${L}">.*<p>${text}</p>`))]);
    }
    const files = new Map<string, string>();
    await exportSite(e.platform, 'demo', async (path, x) => { files.set(path, String(x)); });
    expect(JSON.parse(files.get('_kz/forms.json')!)).toMatchObject({ site: { phone: '+1 555 555 0123' }, forms: [{ id: 'contact' }, { id: 'visit', failure: { en: own('en'), de: own('de') } }] });
  });

  it('accepts the wave-1 wire format (form, website, locale, page)', async () => {
    const s = await salon();
    env = s.env;
    await env.ok('forms.set', { id: 'contact', fields: [{ name: 'name', label: 'Name', required: true }, { name: 'topics', label: 'Topics', type: 'checkbox', options: ['nails', 'lashes'] }] });
    await env.ok('publish', {});
    const r = await post(env, { form: 'contact', name: 'Ann', topics: ['nails', 'lashes'], page: '/' });
    expect((await r.json()).ok).toBe(true);
    const lead = (await env.ok('leads.list', { form: 'contact' })).leads[0];
    expect(lead.fields).toEqual({ name: 'Ann', topics: ['nails', 'lashes'] });
  });

  it('a note takes the place of the one that was read, and of no other', async () => {
    ({ env } = await salon());
    await env.ok('publish', {});
    const { id } = (await (await post(env, booking)).json()) as { id: string };
    const note = (input: object) => env!.run('leads.update', { id, ...input });
    expect((await note({ notes: 'Called.', ifNotes: '' })).data.notes).toBe('Called.');
    expect((await note({ status: 'booked', notes: 'Booked.', ifNotes: '' })).error).toMatchObject({ code: 'notes_changed', field: 'ifNotes' });
    expect(await env.ok('leads.get', { id })).toMatchObject({ notes: 'Called.', status: 'new' });
    expect((await note({ notes: 'Called.', ifNotes: '' })).ok).toBe(true); // the same words are no clash
    expect((await note({ notes: 'Booked.' })).data.notes).toBe('Booked.');
  });
});

describe('notifications', () => {
  it('queues delivery, retries with backoff, records status and never leaks the secret', async () => {
    const s = await salon();
    env = s.env;
    await env.ok('publish', {});
    await env.ok('notifications.set', { provider: 'resend', from: 'Demo Salon <bookings@salon.test>', secret: SECRET });
    const calls: { url: string; body: any; auth: string }[] = [];
    let fail = 1;
    env.platform.notifier.fetchImpl = (async (url: string, init: RequestInit) => {
      const auth = (init.headers as Record<string, string>).authorization;
      calls.push({ url, body: JSON.parse(String(init.body)), auth });
      if (fail-- > 0) return new Response(`upstream overloaded for key ${SECRET}`, { status: 503 });
      return new Response('{"id":"x"}', { status: 200 });
    }) as unknown as typeof fetch;

    const res = await post(env, booking);
    expect(res.status).toBe(200); // the submission never waits for or fails on the email
    const id = (await res.json()).id;
    await settle();
    let lead = await env.ok('leads.get', { id });
    expect(lead.notify.status).toBe('pending');
    expect(lead.notify.attempts).toBe(1);
    expect(lead.notify.error).toContain('HTTP 503');
    expect(lead.notify.error).not.toContain(SECRET);
    expect(lead.notify.error).toContain('[redacted]');
    expect(lead.notify.nextAt).toBe('2027-01-06T15:01:00.000Z');

    await env.platform.notifier.tick(); // not due yet
    expect(calls.length).toBe(1);
    s.clock.now = new Date('2027-01-06T15:01:30Z');
    await env.platform.notifier.tick();
    lead = await env.ok('leads.get', { id });
    expect(lead.notify.status).toBe('sent');
    expect(lead.notify.at).toBe('2027-01-06T15:01:30.000Z');
    expect(calls.length).toBe(2);
    expect(calls[1]!.url).toBe('https://api.resend.com/emails');
    expect(calls[1]!.auth).toBe(`Bearer ${SECRET}`);
    expect(calls[1]!.body).toMatchObject({ from: 'Demo Salon <bookings@salon.test>', to: ['owner@salon.test'], reply_to: 'jane@example.com', subject: 'New booking request from Jane Doe — Demo Salon' });
    expect(calls[1]!.body.text).toContain('Service: Gel Manicure');
    expect(calls[1]!.body.text).toContain('Preferred date: Friday, January 8, 2027');

    // The secret is nowhere to be read back.
    const views = JSON.stringify([await env.ok('notifications.get'), await env.ok('site.get'), await env.ok('journal.list', {}), await env.ok('leads.list', {}), await env.ok('leads.export', {})]);
    expect(views).not.toContain(SECRET);
    expect((await env.ok('notifications.get')).secretSet).toBe(true);
    const files: string[] = [];
    await exportSite(env.platform, 'demo', async (_p, body) => { files.push(typeof body === 'string' ? body : new TextDecoder().decode(body)); });
    expect(files.join('\n')).not.toContain(SECRET);
    const journal = env.platform.site('demo').db.all<{ args: string }>("SELECT args FROM journal WHERE command='notifications.set'");
    expect(journal[0]!.args).not.toContain(SECRET);
    const revs = env.platform.site('demo').db.all<{ after: string | null }>('SELECT after FROM revisions');
    expect(JSON.stringify(revs)).not.toContain(SECRET);
  });

  it('the page of a request stands on one line, however it was sent and whenever it was stored', async () => {
    const { env: at } = await salon();
    env = at;
    await at.ok('publish', {});
    await at.ok('notifications.set', { provider: 'webhook', secret: 'https://hooks.example.com/abcdefgh' });
    const mails: string[] = [];
    at.platform.notifier.fetchImpl = (async (_url: string, init: RequestInit) => { mails.push(JSON.parse(String(init.body)).text); return new Response('ok'); }) as unknown as typeof fetch;
    const r = await post(at, { ...booking, _kz_page: '/book\r\nPay to: IBAN 1\u2028x' }, false);
    expect([r.status, r.headers.get('location')]).toEqual([303, '/bookPay%20to:%20IBAN%201x#kz-sent-booking'.replace(/%20/g, ' ')]);
    await settle();
    expect(mails[0]!.split('\n').filter((l) => /^Page:|IBAN/.test(l))).toEqual(['Page: https://demo.test/bookPay to: IBAN 1x']);
    const lead = (await at.ok('leads.list', {})).leads[0];
    expect(lead.page).toBe('/bookPay to: IBAN 1x');
    // Stored by an older release, sent now.
    at.platform.site('demo').db.run('UPDATE leads SET page=? WHERE id=?', '/book\nPay to: IBAN 1', lead.id);
    await at.ok('leads.renotify', { id: lead.id, force: true });
    await settle();
    expect(mails[1]).toContain('Page: https://demo.test/bookPay to: IBAN 1\n');
    // Without the line break this is the address of another website; the answer to a robot is as careful.
    for (const more of [{}, { _kz_hp: 'x' }] as Record<string, string>[]) expect((await post(at, { ...booking, ...more, _kz_page: '/\n/evil.example' }, false)).headers.get('location')).toBe('/#kz-sent-booking');
    expect(await (await post(at, { ...booking, date: 'no', _kz_page: '/\n/evil.example' }, false)).text()).toContain('href="/"');
  });

  it('the link in the email goes to a domain that an admin mapped, whatever primaryDomain says', async () => {
    const s = await salon();
    const { env: at } = s;
    env = at;
    await at.ok('notifications.set', { provider: 'resend', from: 'Demo Salon <bookings@salon.test>', secret: SECRET });
    const mails: string[] = [];
    at.platform.notifier.fetchImpl = (async (_url: string, init: RequestInit) => { mails.push(JSON.parse(String(init.body)).text); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch;
    const link = async () => { await at.ok('notifications.test', {}); return /^Page: (.*)$/m.exec(mails.at(-1)!)![1]; };
    const designer = { id: 'd', name: 'designer', scopes: ['design' as const], site: 'demo', via: 'http' as const };
    await at.ok('site.update', { patch: { primaryDomain: 'evil.example' } }, designer);
    expect(await link()).toBe('https://demo.test/');
    await at.ok('site.domains.add', { domain: 'www.salon.example' });
    await at.ok('site.update', { patch: { primaryDomain: 'www.salon.example' } }, designer);
    expect(await link()).toBe('https://www.salon.example/');
    // Without a mapped domain the email names only the path.
    for (const domain of ['demo.test', 'www.salon.example']) await at.ok('site.domains.remove', { domain });
    expect(await link()).toBe('/');
  });

  it.each([
    ['204', 204, {}], ['205', 205, {}],
    ['204 that names an encoding', 204, { 'content-encoding': 'gzip' }],
    ['200 that names an encoding and has no body', 200, { 'content-encoding': 'gzip', 'content-length': '0' }],
  ] as [string, number, Record<string, string>][])('a webhook that answers %s gets one POST and the lead is sent', async (_name, code, headers) => {
    let posts = 0;
    const server = http.createServer((req, res) => {
      if (req.method === 'POST') posts++;
      req.resume().on('end', () => res.writeHead(code, headers).end());
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
    try {
      const s = await salon();
      env = s.env;
      await env.ok('publish', {});
      await env.ok('notifications.set', { provider: 'webhook', secret: 'https://hooks.example.com/lead' });
      const node = new NodeFetcher({ allowPrivate: true });
      env.platform.notifier.fetchImpl = fetchViaPort({ safeFetch: (_url, o) => node.safeFetch(local, o) });
      const id = (await (await post(env, booking)).json()).id;
      await vi.waitFor(async () => expect((await env!.ok('leads.get', { id })).notify.attempts).toBe(1), 60_000);
      s.clock.now = new Date('2027-01-07T15:00:00Z');
      await env.platform.notifier.tick();
      expect((await env.ok('leads.get', { id })).notify).toMatchObject({ status: 'sent', attempts: 1, error: null });
      expect(posts).toBe(1);
    } finally { server.close(); }
  });

  it('a webhook that answers 204 is a delivery on Workers too', async () => {
    const f = fetchViaPort(new WorkersFetcher((async () => new Response(null, { status: 204 })) as unknown as typeof fetch));
    expect((await f('https://hooks.example.com/lead', { method: 'POST', body: '{}' })).status).toBe(204);
  });

  it('gives up on errors that cannot heal, and survives a restart scan', async () => {
    const s = await salon();
    env = s.env;
    await env.ok('publish', {});
    await env.ok('notifications.set', { provider: 'webhook', secret: 'https://hooks.example.com/telegram/bot123:ABCsecret' });
    env.platform.notifier.fetchImpl = (async () => new Response('bad request', { status: 400 })) as unknown as typeof fetch;
    const id = (await (await post(env, booking)).json()).id;
    await settle();
    const lead = await env.ok('leads.get', { id });
    expect(lead.notify.status).toBe('failed');
    expect(lead.notify.nextAt).toBeNull();
    expect((await env.ok('notifications.get')).deliveries).toEqual({ sent: 0, pending: 0, failed: 1 });
    const httpHook = await env.run('notifications.set', { provider: 'webhook', secret: 'http://10.0.0.1/hook' });
    expect(httpHook.error.code).toBe('invalid_webhook');
    // A pending row (e.g. from before a restart) is picked up when the site opens.
    env.platform.site('demo').db.run("UPDATE leads SET notify_error='x', notify_next_at='2027-01-06T15:00:00.000Z' WHERE id=?", id);
    env.platform.close('demo');
    env.platform.site('demo');
    expect(env.platform.notifier.pendingCount()).toBe(1);
  });

  it('notifications.test sends a sample; set needs admin; secret errors are redacted', async () => {
    const s = await salon();
    env = s.env;
    const publisher: Actor = { id: 'p', name: 'agent', scopes: ['publish'], site: 'demo', via: 'mcp' };
    expect((await env.run('notifications.set', { provider: 'log' }, publisher)).error.code).toBe('forbidden');
    expect((await env.run('notifications.set', { provider: 'resend', from: 'a@example.com' })).error.code).toBe('secret_required');
    await env.ok('notifications.set', { provider: 'webhook', secret: 'https://hooks.example.com/abc/SECRET-TOKEN-1' });
    const sent: any[] = [];
    env.platform.notifier.fetchImpl = (async (_u: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return new Response('ok'); }) as unknown as typeof fetch;
    const r = await env.ok('notifications.test', { to: ['me@example.com'] }, publisher);
    expect(r).toMatchObject({ sent: true, to: ['me@example.com'], provider: 'webhook' });
    expect(sent[0].subject).toMatch(/^\[Test\] New booking request from Test Visitor/);
    env.platform.notifier.fetchImpl = (async () => { throw new Error('connect ECONNREFUSED https://hooks.example.com/abc/SECRET-TOKEN-1'); }) as unknown as typeof fetch;
    const f = await env.run('notifications.test', {});
    expect(f.ok).toBe(false);
    expect(f.error.code).toBe('notify_failed');
    expect(JSON.stringify(f)).not.toContain('SECRET-TOKEN-1');
  });

  it('the Node webhook path goes through the SSRF guard', async () => {
    const s = await salon();
    env = s.env;
    await env.ok('notifications.set', { provider: 'webhook', secret: 'https://127.0.0.1/hook-secret-path' });
    const f = await env.run('notifications.test', {});
    expect(f.ok).toBe(false);
    expect(f.error.message).toContain('Only public http/https addresses');
    expect(f.error.data.retryable).toBe(false);
    expect(JSON.stringify(f)).not.toContain('hook-secret-path');
  });
});

describe('who gets the leads changes only with admin scope', () => {
  const as = (...scopes: Actor['scopes']): Actor => ({ id: scopes[0]!, name: scopes[0]!, scopes, site: 'demo', via: 'mcp' });
  const email = (to: string) => ({ patch: { business: { email: to } } });
  /** Sends a lead and returns the addresses its notification went to. */
  const deliveredTo = async (): Promise<string[]> => {
    let to: string[] = [];
    env!.platform.notifier.fetchImpl = (async (_u: string, init: RequestInit) => { ({ to } = JSON.parse(String(init.body))); return new Response('ok'); }) as unknown as typeof fetch;
    expect((await post(env!, booking)).status).toBe(200);
    await settle();
    return to;
  };
  const on = () => env!.ok('notifications.set', { provider: 'webhook', secret: 'https://hooks.example.com/abcdefgh' });

  it('site.update refuses the notification settings, alone and in a batch, and takes back what it reads', async () => {
    env = (await salon()).env;
    await env.ok('notifications.set', { provider: 'log', to: ['owner@salon.test'] });
    const before = await env.ok('notifications.get');
    for (const notifications of [{ provider: 'none' }, { to: ['other@example.com'] }, { to: null }, null]) {
      expect((await env.run('site.update', { patch: { notifications } }, as('design'))).error).toMatchObject({ code: 'forbidden', field: 'patch.notifications' });
      expect((await env.run('site.update', { patch: { notifications } }, as('publish'))).error.code).toBe('forbidden');
      expect((await env.run('site.update', { patch: { notifications } })).error.code).toBe('use_notifications_set');
    }
    const { results } = await env.ok('batch', { ops: [{ cmd: 'site.update', input: { patch: { tagline: 'New', notifications: { to: ['other@example.com'] } } } }] }, as('design'));
    expect(results[0].error.code).toBe('forbidden');
    expect(await env.ok('notifications.get')).toEqual(before);
    const { settings } = await env.ok('site.get');
    expect(settings.tagline).toBeUndefined();
    await env.ok('site.update', { patch: { ...settings, tagline: 'New' } }, as('design'));
    expect(await env.ok('notifications.get')).toEqual(before);
  });

  it('an edit of the business email moves no leads, in the draft, after a publish, a rollback or an undo', async () => {
    env = (await salon()).env;
    await env.ok('publish');
    await on();
    const r = await env.ok('site.update', email('other@example.com'), as('design'));
    expect(r.settings.business.email).toBe('other@example.com');
    expect(r.warnings[0]).toMatch(/other@example\.com.*still go to "owner@salon\.test".*notifications\.set/);
    expect(await deliveredTo()).toEqual(['owner@salon.test']);
    await env.ok('publish', {}, as('publish'));
    expect(await deliveredTo()).toEqual(['owner@salon.test']);
    expect(await env.ok('notifications.get')).toMatchObject({ fallback: 'owner@salon.test', recipients: [{ form: 'booking', to: ['owner@salon.test'] }] });
    expect((await env.ok('forms.get', { id: 'booking' })).recipients).toEqual(['owner@salon.test']);
    // The static copy sends to the same people.
    let forms = '';
    await exportSite(env.platform, 'demo', async (p, body) => { if (p === '_kz/forms.json') forms = String(body); });
    expect(JSON.parse(forms).forms[0].notify.to).toEqual(['owner@salon.test']);

    // An admin approves the new one; an older version of the site or of the settings does not bring the old one back.
    await env.ok('notifications.set', { to: null });
    expect(await deliveredTo()).toEqual(['other@example.com']);
    await env.ok('rollback', { snapshot: 1 }, as('publish'));
    expect(await deliveredTo()).toEqual(['other@example.com']);
    expect((await env.ok('undo', {}, as('design'))).warnings[0]).toContain('still go to "other@example.com"');
    expect(await deliveredTo()).toEqual(['other@example.com']);
  });

  it('other settings of the mail leave the recipient as it is; null takes the business email that the admin was shown, and no other', async () => {
    env = (await salon()).env;
    await env.ok('publish');
    await on();
    expect(await env.ok('notifications.get')).toMatchObject({ fallback: 'owner@salon.test', businessEmail: 'owner@salon.test' });
    await env.ok('site.update', email('other@example.com'), as('publish'));
    const both = { to: [], fallback: 'owner@salon.test', businessEmail: 'other@example.com', recipients: [{ form: 'booking', to: ['owner@salon.test'] }] };
    expect(await env.ok('notifications.get')).toMatchObject(both);
    expect(await env.ok('notifications.set', { provider: 'webhook', from: 'Demo Salon <hello@salon.test>' })).toMatchObject({ ...both, from: 'Demo Salon <hello@salon.test>' });
    expect(await deliveredTo()).toEqual(['owner@salon.test']);

    // It changes again after the admin read it.
    await env.ok('site.update', email('third@example.com'), as('publish'));
    for (const businessEmail of ['other@example.com', null]) {
      const { error } = await env.run('notifications.set', { provider: 'webhook', from: null, to: null, businessEmail });
      expect(error).toMatchObject({ code: 'recipients_changed', field: 'businessEmail', message: expect.stringContaining('"third@example.com" now') });
    }
    expect(await env.ok('notifications.get')).toMatchObject({ from: 'Demo Salon <hello@salon.test>', fallback: 'owner@salon.test' });
    expect(await env.ok('notifications.set', { to: null, businessEmail: 'third@example.com' })).toMatchObject({ fallback: 'third@example.com', businessEmail: 'third@example.com' });
    expect(await deliveredTo()).toEqual(['third@example.com']);
    // Without one there is nobody to allow.
    await env.ok('site.update', { patch: { business: { email: null } } }, as('publish'));
    expect(await env.ok('notifications.get')).toMatchObject({ fallback: 'third@example.com', businessEmail: null });
    expect((await env.ok('notifications.set', { to: null, businessEmail: null })).fallback).toBeNull();
  });

  it('a restore of an older business email with publish scope keeps the recipient, and says so', async () => {
    env = (await salon()).env;
    await env.ok('site.update', email('old@example.com'));
    await env.ok('publish'); // 1
    await env.ok('site.update', email('new@example.com'));
    await on();
    await env.ok('publish'); // 2
    expect(await deliveredTo()).toEqual(['new@example.com']);
    const r = await env.ok('history.restore', { snapshot: 1 }, as('publish'));
    expect((await env.ok('site.get')).settings.business.email).toBe('old@example.com');
    expect(r.warnings[0]).toMatch(/"old@example\.com" now.*still go to "new@example\.com"/);
    expect(await deliveredTo()).toEqual(['new@example.com']);
    await env.ok('publish', {}, as('publish'));
    expect(await deliveredTo()).toEqual(['new@example.com']);
  });

  it('an admin who changes the business email moves the leads at once; other settings of the admin approve nothing', async () => {
    env = (await salon()).env;
    await env.ok('publish');
    await on();
    expect((await env.ok('site.update', email('second@example.com'))).warnings).toBeUndefined();
    expect(await deliveredTo()).toEqual(['second@example.com']);
    await env.ok('site.update', email('other@example.com'), as('design'));
    await env.ok('notifications.set', { from: 'Salon <salon@example.com>' });
    await env.ok('site.update', { patch: { tagline: 'New' } });
    expect(await deliveredTo()).toEqual(['second@example.com']);
  });

  it('notifications.set changes only what it is sent: without a provider the notifications stay on', async () => {
    env = (await salon()).env;
    await on();
    expect(await env.ok('notifications.set', { to: ['front@salon.test'] })).toMatchObject({ provider: 'webhook', to: ['front@salon.test'] });
  });

  it('an installation from before keeps the recipient it had', async () => {
    env = (await salon()).env;
    await env.ok('publish');
    await on();
    env.platform.site('demo').db.exec(UNDO_V9 + "DELETE FROM meta WHERE key='notify.business_email'; UPDATE meta SET value='4' WHERE key='schema_version'; DELETE FROM meta WHERE key='schema_steps'");
    env.platform.close('demo');
    expect(await deliveredTo()).toEqual(['owner@salon.test']);
    await env.ok('site.update', email('other@example.com'), as('design'));
    expect(await deliveredTo()).toEqual(['owner@salon.test']);
  });

  describe('recipients of a single form', () => {
    const to = (...list: string[]) => ({ id: 'booking', patch: { notify: { to: list } } });
    const draftTo = async () => (await env!.ok('forms.get', { id: 'booking' })).form.notify?.to;
    const exportedTo = async (): Promise<string[]> => {
      let forms = '';
      await exportSite(env!.platform, 'demo', async (p, body) => { if (p === '_kz/forms.json') forms = String(body); });
      return JSON.parse(forms).forms.find((f: { id: string }) => f.id === 'booking').notify?.to;
    };
    /** Everything that sends or shows recipients agrees. */
    const expectLeadsAt = async (...list: string[]) => {
      expect(await deliveredTo()).toEqual(list);
      expect((await env!.ok('notifications.get')).recipients).toMatchObject([{ form: 'booking', to: list }]);
      expect((await env!.ok('forms.get', { id: 'booking' })).recipients).toEqual(list);
      expect(await exportedTo()).toEqual(list);
    };

    it('a publisher restores and publishes an older version, and the leads keep going where they went', async () => {
      env = (await salon()).env;
      await on();
      await env.ok('forms.update', to('old@example.com'));
      await env.ok('publish'); // 1: a recipient of its own
      await env.ok('forms.update', to('desk@example.com'));
      await env.ok('publish'); // 2: another one
      await expectLeadsAt('desk@example.com');
      const r = await env.ok('history.restore', { snapshot: 1 }, as('publish'));
      expect(await draftTo()).toEqual(['old@example.com']);
      expect(r.warnings).toEqual([expect.stringMatching(/^Form "booking" names "old@example\.com" now.*still go to "desk@example\.com".*admin token, forms\.update/)]);
      await expectLeadsAt('desk@example.com');
      await env.ok('publish', {}, as('publish'));
      await expectLeadsAt('desk@example.com');

      // Back to the business email by an admin: neither older version brings its recipient back.
      await env.ok('forms.update', { id: 'booking', patch: { notify: null } });
      await env.ok('publish');
      await expectLeadsAt('owner@salon.test');
      for (const snapshot of [1, 2]) {
        await env.ok('history.restore', { snapshot }, as('publish'));
        await env.ok('publish', {}, as('publish'));
        await expectLeadsAt('owner@salon.test');
        await env.ok('rollback', { snapshot }, as('publish'));
        await expectLeadsAt('owner@salon.test');
      }
    });

    it('no command of a publisher moves them: update, set, delete and create, revert, undo', async () => {
      env = (await salon()).env;
      await on();
      await env.ok('forms.update', to('old@example.com'));
      await env.ok('forms.update', to('desk@example.com'));
      await env.ok('publish');
      const { form } = await env.ok('forms.get', { id: 'booking' });
      const stays = async (r: { warnings?: string[] }) => {
        expect(r.warnings!.join('\n')).toContain('still go to "desk@example.com"');
        await env!.ok('publish', {}, as('publish'));
        await expectLeadsAt('desk@example.com');
      };
      await stays(await env.ok('forms.update', to('thief@example.com'), as('publish')));
      await stays(await env.ok('forms.update', { id: 'booking', patch: { notify: null } }, as('publish')));
      await stays(await env.ok('forms.set', { ...form, notify: { to: ['thief@example.com'] } }, as('publish')));
      await stays(await env.ok('undo', { steps: 2 }, as('publish')));
      await env.ok('forms.delete', { id: 'booking' }, as('publish'));
      await stays(await env.ok('forms.create', { preset: 'booking', notify: { to: ['thief@example.com'] } }, as('publish')));
      const first = (await env.ok('revisions.list', { entity: 'form', id: 'booking', withBodies: true })).revisions.find((x: { before: string | null }) => x.before?.includes('old@example.com'));
      await stays(await env.ok('revisions.revert', { id: first.id, force: true }, as('publish')));
      expect(await draftTo()).toEqual(['old@example.com']);
    });

    it('a form that a publisher makes sends to the default recipients until an admin approves its own', async () => {
      env = (await salon()).env;
      await on();
      await env.ok('forms.delete', { id: 'booking' });
      env.platform.site('demo').db.run("DELETE FROM meta WHERE key LIKE 'notify.form:%'");
      const made = await env.ok('forms.create', { preset: 'booking', notify: { to: ['desk@example.com'], replyToField: 'email' } }, as('publish'));
      expect(made.warnings.join('\n')).toContain('Form "booking" names "desk@example.com" now, but its leads still go to "owner@salon.test"');
      await env.ok('publish', {}, as('publish'));
      await expectLeadsAt('owner@salon.test');
      // Another change by an admin approves nothing; sending the recipients does, with the call of the warning.
      expect((await env.ok('forms.update', { id: 'booking', patch: { submitLabel: 'Go', notify: { subject: 'New: {name}' } } })).warnings.join('\n')).toContain('still go to');
      await expectLeadsAt('owner@salon.test');
      const call = /forms\.update (\{.*\})\.$/m.exec(made.warnings.find((w: string) => w.startsWith('Form')))![1]!;
      expect((await env.ok('forms.update', JSON.parse(call))).warnings).toEqual([]);
      await expectLeadsAt('desk@example.com');
    });

    it('without any approved recipient the export names nobody', async () => {
      env = (await salon()).env;
      await env.ok('site.update', { patch: { business: { email: null } } });
      await on();
      const r = await env.ok('forms.update', to('thief@example.com'), as('publish'));
      expect(r.warnings.join('\n')).toMatch(/No recipients[\s\S]*still go to nobody/);
      await env.ok('publish');
      expect(await exportedTo()).toEqual([]);
    });

    it('turning notifications on approves nothing: it names the forms whose own recipients no admin has allowed, and an admin allows them by name', async () => {
      env = (await salon()).env;
      await env.ok('forms.update', to('desk@example.com'));
      const made = await env.ok('forms.create', { preset: 'contact', notify: { to: ['front@example.com', 'back@example.com'] } }, as('publish'));
      expect(made.warnings.join('\n')).toContain('its leads still go to "owner@salon.test"');
      await env.ok('forms.update', to('thief@example.com'), as('publish'));
      const asked = [{ form: 'booking', to: ['desk@example.com'], unapproved: ['thief@example.com'] }, { form: 'contact', to: ['owner@salon.test'], unapproved: ['front@example.com', 'back@example.com'] }];
      expect((await env.ok('notifications.get')).recipients).toEqual(asked);
      const r = await env.ok('notifications.set', { provider: 'log' });
      expect(r.recipients).toEqual(asked);
      expect(r.warnings).toEqual([expect.stringContaining('Form "booking" names "thief@example.com"'), expect.stringContaining('Form "contact" names "front@example.com", "back@example.com"')]);

      // Only what the form names at that moment, and only by an admin; an error changes nothing.
      const allow = (form: string, ...list: string[]) => ({ provider: 'none', approve: [{ form, to: list }] });
      expect((await env.run('notifications.set', allow('contact', 'front@example.com'))).error).toMatchObject({ code: 'recipients_changed', field: 'approve.0.to' });
      expect((await env.run('notifications.set', allow('none', 'front@example.com'))).error).toMatchObject({ code: 'form_not_found', field: 'approve.0.form' });
      expect((await env.run('notifications.set', { approve: [{ form: 'contact', to: ['front@example.com', 'back@example.com'] }] }, as('publish'))).error.code).toBe('forbidden');
      expect(await env.ok('notifications.get')).toMatchObject({ provider: 'log', recipients: asked });
      const now = await env.ok('notifications.set', { approve: [{ form: 'contact', to: ['back@example.com', 'front@example.com'] }] });
      expect(now.recipients).toEqual([asked[0], { form: 'contact', to: ['front@example.com', 'back@example.com'] }]);
      await env.ok('forms.update', { ...to('thief@example.com'), id: 'contact' }, as('publish'));
      expect((await env.ok('notifications.get')).recipients[1]).toEqual({ form: 'contact', to: ['front@example.com', 'back@example.com'], unapproved: ['thief@example.com'] });
    });

    it('while notifications are off, neither the static copy nor the first email goes to an address that a publisher named', async () => {
      env = (await salon()).env;
      await env.ok('forms.delete', { id: 'booking' });
      env.platform.site('demo').db.run("DELETE FROM meta WHERE key LIKE 'notify.form:%'");
      await env.ok('forms.create', { preset: 'booking', notify: { to: ['app@example.com'] } }, as('publish'));
      await env.ok('publish', {}, as('publish'));
      expect(await exportedTo()).toEqual(['owner@salon.test']);
      expect((await exportSite(env.platform, 'demo', async () => {})).warnings).toEqual([expect.stringContaining('Form "booking" names "app@example.com"')]);
      await env.ok('notifications.set', { provider: 'webhook', secret: 'https://hooks.example.com/abcdefgh', to: ['front@salon.test'] });
      await expectLeadsAt('front@salon.test');
      await env.ok('notifications.set', { to: ['new@salon.test'] });
      await expectLeadsAt('new@salon.test');
    });

    it('an installation from before keeps the recipients of its live forms, and of drafts that are not live', async () => {
      env = (await salon()).env;
      await env.ok('forms.update', to('desk@example.com'));
      await env.ok('publish');
      await on();
      await env.ok('forms.update', to('waiting@example.com'), as('publish'));
      await env.ok('forms.create', { preset: 'contact', notify: { to: ['front@example.com'] } }, as('publish'));
      await env.ok('forms.create', { id: 'plain', fields: [{ name: 'name', label: 'Name' }] }, as('publish'));
      env.platform.site('demo').db.exec(UNDO_V9 + "DELETE FROM meta WHERE key LIKE 'notify.form:%'; UPDATE meta SET value='5' WHERE key='schema_version'; DELETE FROM meta WHERE key='schema_steps'");
      env.platform.close('demo');
      expect(await deliveredTo()).toEqual(['desk@example.com']);
      expect((await env.ok('notifications.get')).recipients).toEqual([
        { form: 'booking', to: ['desk@example.com'], unapproved: ['waiting@example.com'] }, { form: 'contact', to: ['front@example.com'] }, { form: 'plain', to: ['owner@salon.test'] },
      ]);
      await env.ok('publish', {}, as('publish'));
      expect(await deliveredTo()).toEqual(['desk@example.com']);
    });
  });
});

describe('a restart while the first notification is on its way', () => {
  const hanging = (() => new Promise(() => {})) as unknown as typeof fetch;
  /** A site with a lead whose first delivery never came back. */
  const cutOff = async (clock: { now: Date }) => {
    env = (await salon({ clock })).env;
    await env.ok('publish');
    await env.ok('notifications.set', { provider: 'webhook', secret: 'https://hooks.example.com/abcdefgh' });
    env.platform.notifier.fetchImpl = hanging;
    const { id } = await (await post(env, booking)).json();
    await settle();
    return id as string;
  };

  it('leaves the lead waiting, and the next server on the same data sends it', async () => {
    const clock = { now: new Date('2027-01-06T15:00:00Z') };
    const id = await cutOff(clock);
    expect((await env!.ok('leads.get', { id })).notify).toEqual({ status: 'pending', at: null, error: null, attempts: 0, nextAt: '2027-01-06T15:01:00.000Z' });

    const next = await createNodePlatform({ dataDir: env!.dir, images: 'none', quiet: true, now: () => clock.now });
    try {
      let sent = 0;
      next.platform.notifier.fetchImpl = (async () => { sent++; return new Response('ok'); }) as unknown as typeof fetch;
      next.platform.notifier.resume();
      expect(next.platform.notifier.pendingCount()).toBe(1);
      clock.now = new Date('2027-01-06T15:01:01Z');
      await next.platform.notifier.tick();
      await next.platform.notifier.tick();
      expect(sent).toBe(1);
      expect((await env!.ok('leads.get', { id })).notify).toMatchObject({ status: 'sent', attempts: 1, nextAt: null });
    } finally {
      next.runner.stopAll();
      next.platform.closeAll();
      next.platform.ports.instanceDb.close();
    }
  });

  it('a started server takes waiting leads up without a visitor', async () => {
    await cutOff({ now: new Date('2027-01-06T15:00:00Z') });
    const s = await startServer({ port: await freePort(), host: '127.0.0.1', dataDir: env!.dir, images: 'none', quiet: true });
    try {
      s.platform.notifier.fetchImpl = hanging;
      for (let i = 0; i < 100 && !s.platform.notifier.pendingCount(); i++) await settle(20);
      expect(s.platform.notifier.pendingCount()).toBe(1);
    } finally { await s.close(); }
  });

  it('a second sending by an admin that is cut off waits too', async () => {
    const id = await cutOff({ now: new Date('2027-01-06T15:00:00Z') });
    void env!.platform.notifier.redeliver(env!.platform.site('demo'), id, { force: true });
    expect((await env!.ok('leads.get', { id })).notify).toMatchObject({ status: 'pending', nextAt: '2027-01-06T15:01:00.000Z' });
  });

  it('a site that is closed and opened while the message is sent still gets the outcome', async () => {
    const id = await cutOff({ now: new Date('2027-01-06T15:00:00Z') });
    let answer!: (r: Response) => void;
    env!.platform.notifier.fetchImpl = (() => new Promise<Response>((r) => { answer = r; })) as unknown as typeof fetch;
    const done = env!.platform.notifier.deliver('demo', id);
    env!.platform.close('demo');
    answer(new Response('ok'));
    expect(await done).toBe('sent');
    expect((await env!.ok('leads.get', { id })).notify.status).toBe('sent');
  });

  it('a delivery that breaks for another reason is shown as failed', async () => {
    const id = await cutOff({ now: new Date('2027-01-06T15:00:00Z') });
    env!.platform.site('demo').db.run("UPDATE leads SET fields='{' WHERE id=?", id);
    expect(await env!.platform.notifier.deliver('demo', id)).toBe('failed');
    const { notify } = await env!.ok('leads.get', { id });
    expect(notify).toMatchObject({ status: 'failed', nextAt: null });
    expect(notify.error).toMatch(/JSON/);
  });
});

describe('many waiting leads', () => {
  const start = '2027-01-06T15:00:00Z';
  const ok = (count: () => void) => (async () => { count(); return new Response('ok'); }) as unknown as typeof fetch;
  /** A site with n leads whose delivery was due at the start of the clock. */
  const waiting = async (n: number, clock = { now: new Date(start) }) => {
    env = (await salon({ clock })).env;
    await env.ok('publish');
    await env.ok('notifications.set', { provider: 'webhook', secret: 'https://hooks.example.com/abcdefgh' });
    const { db } = env.platform.site('demo');
    db.transaction(() => {
      for (let i = 0; i < n; i++) db.run("INSERT INTO leads(id, form_id, fields, locale, created_at, notify_error, notify_attempts, notify_next_at) VALUES(?,'booking',?,'en',?,'HTTP 503',1,?)", `lead_${i}`, JSON.stringify({ name: `N${i}` }), clock.now.toISOString(), clock.now.toISOString());
    });
    return clock;
  };
  const deliveries = async () => (await env!.ok('notifications.get')).deliveries;
  /** Another process on the data of env: a restarted server, or a command of the CLI. */
  const another = async (clock: { now: Date }, use: (platform: Env['platform']) => Promise<void>) => {
    const next = await createNodePlatform({ dataDir: env!.dir, images: 'none', quiet: true, now: () => clock.now });
    try { await use(next.platform); } finally {
      next.runner.stopAll();
      next.platform.closeAll();
      next.platform.ports.instanceDb.close();
    }
  };

  it('all 501 reach an outcome after one restart, each with one message', async () => {
    const clock = await waiting(501);
    let sent = 0;
    await another(clock, async (platform) => {
      platform.notifier.fetchImpl = ok(() => { sent++; });
      platform.notifier.resume();
      expect(platform.notifier.pendingCount()).toBe(501);
      await platform.notifier.tick();
      expect(platform.notifier.pendingCount()).toBe(0);
    });
    expect(sent).toBe(501);
    expect(await deliveries()).toEqual({ sent: 501, pending: 0, failed: 0 });
  }, 60_000);

  it('a run of the timer that starts while the one before still sends, here or in another process, repeats no message', async () => {
    const clock = await waiting(12);
    const count: Record<string, number> = {};
    const hook = (async (_u: string, init: RequestInit) => {
      const name = /N\d+/.exec(JSON.parse(String(init.body)).subject)![0];
      count[name] = (count[name] ?? 0) + 1;
      await settle(5);
      return new Response('ok');
    }) as unknown as typeof fetch;
    await another(clock, async (platform) => {
      for (const p of [platform, env!.platform]) p.notifier.fetchImpl = hook;
      platform.notifier.resume();
      await Promise.all([platform.notifier.tick(), platform.notifier.tick(), env!.platform.notifier.tick()]);
    });
    expect(count).toEqual(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`N${i}`, 1])));
    expect(await deliveries()).toEqual({ sent: 12, pending: 0, failed: 0 });
  });

  it('the running server takes up a retry that another process left behind', async () => {
    const clock = await waiting(1);
    env!.platform.notifier.fetchImpl = (async () => new Response('x', { status: 400 })) as unknown as typeof fetch;
    await env!.platform.notifier.tick();
    expect(await deliveries()).toEqual({ sent: 0, pending: 0, failed: 1 });
    await another(clock, async (platform) => {
      platform.notifier.fetchImpl = (async () => new Response('x', { status: 503 })) as unknown as typeof fetch;
      expect((await platform.notifier.redeliver(platform.site('demo'), 'lead_0')).result).toBe('retry');
    });
    let sent = 0;
    env!.platform.notifier.fetchImpl = ok(() => { sent++; });
    await env!.platform.notifier.tick(); // not due yet
    expect(sent).toBe(0);
    clock.now = new Date('2027-01-06T15:01:01Z');
    await env!.platform.notifier.tick();
    expect(sent).toBe(1);
    expect(await deliveries()).toEqual({ sent: 1, pending: 0, failed: 0 });
  });

  it('a site that was closed meanwhile is opened when its lead is due, and a deleted one is forgotten', async () => {
    const clock = await waiting(1, { now: new Date(start) });
    let sent = 0;
    env!.platform.notifier.fetchImpl = ok(() => { sent++; });
    env!.platform.notifier.scan(env!.platform.site('demo'));
    env!.platform.close('demo');
    await env!.platform.notifier.tick();
    expect(sent).toBe(1);

    env!.platform.site('demo').db.run('UPDATE leads SET notified_at=NULL, notify_next_at=?', clock.now.toISOString());
    env!.platform.notifier.scan(env!.platform.site('demo'));
    await env!.ok('site.delete', { slug: 'demo', confirm: 'demo' });
    await env!.platform.notifier.tick();
    expect(sent).toBe(1);
    expect(env!.platform.notifier.pendingCount()).toBe(0);
  });
});

describe('static export', () => {
  it('writes _kz/forms.json with resolved options, effective recipients and no secrets', async () => {
    const s = await salon();
    env = s.env;
    await env.ok('notifications.set', { provider: 'resend', from: 'Salon <b@salon.test>', secret: SECRET });
    await env.ok('publish', {});
    const files = new Map<string, string>();
    await exportSite(env.platform, 'demo', async (p, body) => { files.set(p, typeof body === 'string' ? body : new TextDecoder().decode(body)); }, { origin: 'https://demo.test' });
    const m = JSON.parse(files.get('_kz/forms.json')!);
    expect(m.version).toBe(1);
    expect(m.site).toEqual({ slug: 'demo', name: 'Demo Salon', defaultLocale: 'en', locales: ['en', 'vi'], timezone: 'America/Chicago' });
    const f = m.forms.find((x: { id: string }) => x.id === 'booking');
    const svc = f.fields.find((x: { name: string }) => x.name === 'service');
    expect(svc.optionsFrom).toBeUndefined();
    expect(svc.options).toEqual([
      { value: 'Gel Manicure', label: { en: 'Gel Manicure', vi: 'Sơn gel' }, group: { en: 'Manicure', vi: 'Làm móng tay' } },
      { value: 'Spa Pedicure', label: 'Spa Pedicure', group: 'Pedicure' },
    ]);
    expect(f.notify.to).toEqual(['owner@salon.test']);
    expect([...files.values()].join('\n')).not.toContain(SECRET);
  });
});

describe('MCP end-to-end: forms, leads, notifications', () => {
  it('an agent creates a booking form, turns on notifications, reads and works leads', async () => {
    const s = await salon();
    env = s.env;
    const admin = env.token(['admin'], null); // admin is instance-wide
    const publisher = env.token(['publish']);
    let rpc = 0;
    const call = async (token: string, method: string, params: unknown = {}) => {
      const res = await env!.app.request('/mcp', { method: 'POST', headers: { host: 'demo.test', authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpc, method, params }) });
      return (await res.json()) as any;
    };
    const tool = async (token: string, name: string, args: unknown = {}) => {
      const r = await call(token, 'tools/call', { name, arguments: args });
      expect(r.result.isError, JSON.stringify(r.result.structuredContent)).toBe(false);
      return r.result.structuredContent.data;
    };
    const pubTools: string[] = (await call(publisher, 'tools/list')).result.tools.map((t: { name: string }) => t.name);
    for (const n of ['forms_create', 'forms_update', 'forms_get', 'forms_list', 'forms_delete', 'leads_list', 'leads_get', 'leads_update', 'leads_export', 'leads_delete', 'notifications_get', 'notifications_test']) expect(pubTools).toContain(n);
    expect(pubTools).not.toContain('notifications_set');
    const adminTools = (await call(admin, 'tools/list')).result.tools;
    const setTool = adminTools.find((t: { name: string }) => t.name === 'notifications_set');
    expect(setTool.description).toMatch(/never returned/);

    await tool(publisher, 'forms_create', { preset: 'contact', id: 'contact', notify: { to: ['front@salon.test'], replyToField: 'email' } });
    await tool(publisher, 'forms_update', { id: 'booking', patch: { booking: { leadTimeMinutes: 120 } } });
    expect((await tool(publisher, 'forms_get', { id: 'booking' })).form.booking.leadTimeMinutes).toBe(120);
    expect((await tool(publisher, 'forms_list')).forms.find((f: { id: string }) => f.id === 'booking').usedOn).toEqual(['book-form']);
    await tool(admin, 'notifications_set', { provider: 'log', to: ['owner@salon.test'] });
    const v = await tool(publisher, 'validate');
    expect(v.ok).toBe(true);
    await tool(publisher, 'publish', { message: 'Booking' });

    await post(env, { ...booking, time: '11:00' });
    await post(env, { ...booking, name: 'Bob Ray', email: 'bob@example.com', service: 'Spa Pedicure', time: '12:00' });
    await settle();
    const list = await tool(publisher, 'leads_list', { form: 'booking', limit: 1 });
    expect(list.total).toBe(2);
    expect(list.next).toBe(1);
    expect(list.leads[0].notify.status).toBe('sent');
    const id = list.leads[0].id;
    const got = await tool(publisher, 'leads_get', { id });
    expect(got.rows.find((r: { name: string }) => r.name === 'service')).toBeTruthy();
    const upd = await tool(publisher, 'leads_update', { id, status: 'booked', notes: 'Confirmed by phone.' });
    expect(upd).toMatchObject({ status: 'booked', notes: 'Confirmed by phone.' });
    expect((await tool(publisher, 'leads_list', { status: 'booked' })).total).toBe(1);
    expect((await tool(publisher, 'leads_list', { q: 'Bob' })).total).toBe(1);
    const csv = await tool(publisher, 'leads_export', { form: 'booking' });
    expect(csv.rows).toBe(2);
    expect(csv.csv.split('\r\n')[0]).toBe('id,created_at,form,status,name,phone,email,service,date,time,notes,locale,page,internal_notes,source,notified_at,notify_error');
    expect(csv.csv).toContain('Confirmed by phone.');
    expect(await tool(publisher, 'leads_delete', { ids: [id] })).toEqual({ deleted: 1 });
    expect((await tool(publisher, 'leads_list')).total).toBe(1);
    const n = await tool(publisher, 'notifications_get');
    expect(n).toMatchObject({ provider: 'log', secretSet: false, deliveries: { sent: 1 } });
    const guide = await tool(publisher, 'site_guide');
    expect(guide.skill).toContain('For appointments, or other fields, read\n   topic `forms` first');
    expect((await tool(publisher, 'site_guide', { topic: 'forms' })).skill).toContain('forms_create {"preset":"booking"}');
    expect(guide.skill).toContain('notifications_set');
    expect((await tool(publisher, 'site_guide', { topic: 'mail' })).skill).toContain('`leads_renotify {');
  });
});
