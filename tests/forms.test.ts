import { describe, expect, it } from 'vitest';
import { normalizeFormDef, resolveFormDef, validateSubmission, type FormDef, type ResolvedForm } from '../src/core/forms.js';
import { leadEmail, redact, resendMailer, webhookMailer, autoReplyEmail } from '../src/core/notify.js';
import { KzError } from '../src/core/errors.js';
import { htmlPattern } from '../src/core/util.js';
import { makeEnv } from './helpers.js';

// Wednesday 2027-01-06 09:00 in Chicago (UTC-6).
const NOW = new Date('2027-01-06T15:00:00Z');
const opts = (now = NOW) => ({ now, locales: ['en', 'vi'], defaultLocale: 'en' });

const booking: ResolvedForm = {
  id: 'booking', kind: 'booking',
  booking: { timezone: 'America/Chicago', openHours: [1, 2, 3, 4, 5, 6].map((day) => ({ day: day as 1, open: '10:00', close: '19:00' })), slotMinutes: 30, leadTimeMinutes: 60, maxDaysAhead: 30 },
  fields: [
    { name: 'name', type: 'text', label: { en: 'Your name', vi: 'Họ tên' }, required: true },
    { name: 'phone', type: 'tel', label: 'Phone', required: true },
    { name: 'email', type: 'email', label: 'Email' },
    { name: 'service', type: 'select', label: 'Service', required: true, options: [{ value: 'Gel Manicure', label: { en: 'Gel Manicure', vi: 'Sơn gel' } }, { value: 'Pedicure', label: 'Pedicure' }] },
    { name: 'date', type: 'date', label: 'Date', required: true },
    { name: 'time', type: 'time', label: 'Time', required: true },
    { name: 'extras', type: 'checkbox', label: 'Extras', options: [{ value: 'paraffin', label: 'Paraffin' }, { value: 'french', label: 'French tips' }, { value: 'art', label: 'Nail art' }] },
    { name: 'guests', type: 'number', label: 'Guests', min: 1, max: 4, step: 1 },
    { name: 'agree', type: 'checkbox', label: 'I agree' },
    { name: 'notes', type: 'textarea', label: 'Notes', maxLength: 20 },
  ],
};

const good = { _form: 'booking', name: ' Jane  Doe ', phone: '(555) 555-0100', service: 'Gel Manicure', date: '2027-01-08', time: '10:30', _kz_locale: 'en', _kz_page: '/book' };

function errorOf(fn: () => unknown): KzError {
  try { fn(); } catch (e) { if (e instanceof KzError) return e; throw e; }
  throw new Error('expected a KzError');
}

describe('validateSubmission', () => {
  it('accepts a valid booking, trims values, keeps page, locale and UTM source', () => {
    const r = validateSubmission(booking, { ...good, utm_source: 'google', gclid: 'abc', junk: 'x' }, opts());
    expect(r.fields).toEqual({ name: 'Jane Doe', phone: '(555) 555-0100', service: 'Gel Manicure', date: '2027-01-08', time: '10:30' });
    expect(r.locale).toBe('en');
    expect(r.page).toBe('/book');
    expect(r.source).toEqual({ utm_source: 'google', gclid: 'abc' });
  });

  it('reports every bad field with a localized message', () => {
    const e = errorOf(() => validateSubmission(booking, { _kz_locale: 'vi', phone: '12', email: 'nope', service: 'Haircut', date: '2027-02-30', time: '25:00', notes: 'x'.repeat(21) }, opts()));
    expect(e.code).toBe('lead_invalid');
    expect(Object.keys(e.fields!).sort()).toEqual(['date', 'email', 'name', 'notes', 'phone', 'service', 'time'].sort());
    expect(e.fields!.name).toBe('Vui lòng điền “Họ tên”.');
    expect(e.toJSON().fields).toEqual(e.fields);
    expect(e.message).toBe('Vui lòng kiểm tra các ô được đánh dấu.');
  });

  it('numbers: min, max and step', () => {
    expect(validateSubmission(booking, { ...good, guests: '2' }, opts()).fields.guests).toBe('2');
    expect(errorOf(() => validateSubmission(booking, { ...good, guests: '5' }, opts())).fields).toHaveProperty('guests');
    expect(errorOf(() => validateSubmission(booking, { ...good, guests: '1.5' }, opts())).fields).toHaveProperty('guests');
    expect(errorOf(() => validateSubmission(booking, { ...good, guests: 'two' }, opts())).fields).toHaveProperty('guests');
  });

  it('multi checkbox keeps an array of allowed values; single checkbox becomes "yes"', () => {
    const r = validateSubmission(booking, { ...good, extras: ['paraffin', 'art', 'art'], agree: 'on' }, opts());
    expect(r.fields.extras).toEqual(['paraffin', 'art']);
    expect(r.fields.agree).toBe('yes');
    expect(errorOf(() => validateSubmission(booking, { ...good, extras: ['paraffin', 'gold'] }, opts())).fields).toHaveProperty('extras');
    const req: ResolvedForm = { ...booking, fields: booking.fields.map((f) => (f.name === 'extras' || f.name === 'agree' ? { ...f, required: true } : f)) };
    expect(Object.keys(errorOf(() => validateSubmission(req, good, opts())).fields!).sort()).toEqual(['agree', 'extras']);
  });

  it('booking dates: lead time, max days ahead, closed days', () => {
    const f = (date: string, time = '12:00') => errorOf(() => validateSubmission(booking, { ...good, date, time }, opts())).fields!;
    expect(f('2027-01-05').date).toMatch(/January 6, 2027 or later/);
    expect(f('2027-02-10').date).toMatch(/February 5, 2027 or earlier/);
    expect(f('2027-01-10').date).toMatch(/closed on this day/); // Sunday
  });

  it('booking times: open hours, slot grid and lead time on the first day', () => {
    const f = (time: string, date = '2027-01-06') => errorOf(() => validateSubmission(booking, { ...good, date, time }, opts())).fields!.time;
    expect(f('09:30')).toMatch(/closed at that time/);
    expect(f('19:00')).toMatch(/closed at that time/);
    expect(f('10:15')).toMatch(/from the list/);
    // 09:00 in Chicago + 60 min lead → 10:00 is the earliest slot today.
    expect(validateSubmission(booking, { ...good, date: '2027-01-06', time: '10:00' }, opts()).fields.time).toBe('10:00');
  });

  it('uses the business time zone, not UTC', () => {
    // 04:30 UTC on Jan 7 is still Jan 6, 22:30 in Chicago: Jan 6 is a valid date but its remaining slots are gone.
    const late = new Date('2027-01-07T04:30:00Z');
    const e = errorOf(() => validateSubmission(booking, { ...good, date: '2027-01-06', time: '18:30' }, opts(late)));
    expect(e.fields!.date).toBeUndefined();
    expect(e.fields!.time).toMatch(/too soon/);
    expect(validateSubmission(booking, { ...good, date: '2027-01-07', time: '10:00' }, opts(late)).fields.date).toBe('2027-01-07');
  });

  it('honeypot → spam; unknown locale → default; unsafe page → null; empty → lead_empty', () => {
    expect(errorOf(() => validateSubmission(booking, { ...good, _kz_hp: 'http://spam' }, opts())).code).toBe('spam');
    const r = validateSubmission(booking, { ...good, _kz_locale: 'fr', _kz_page: '//evil.example/x' }, opts());
    expect(r.locale).toBe('en');
    expect(r.page).toBeNull();
    const page = (sent: string) => validateSubmission(booking, { ...good, _kz_page: sent }, opts()).page;
    expect(['/book\nPage: /x', ' /book\r\n', '/\n/evil.example', '\t/book', '/a\\b', 'book'].map(page)).toEqual(['/bookPage: /x', '/book', null, '/book', null, null]);
    const contact: ResolvedForm = { id: 'c', fields: [{ name: 'message', type: 'textarea', label: 'Message' }] };
    expect(errorOf(() => validateSubmission(contact, {}, opts())).code).toBe('lead_empty');
  });

  it('date/time/datetime plain fields with min and max', () => {
    const def: ResolvedForm = { id: 'x', fields: [
      { name: 'd', type: 'date', label: 'D', min: 0, max: 7 },
      { name: 't', type: 'time', label: 'T', min: '08:00', max: '12:00' },
      { name: 'dt', type: 'datetime', label: 'DT', min: '2027-01-01T00:00' },
      { name: 'zip', type: 'text', label: 'ZIP', pattern: '[0-9]{5}' },
    ] };
    const r = validateSubmission(def, { d: '2027-01-06', t: '08:00:00', dt: '2027-03-01 09:15', zip: '01234' }, opts());
    expect(r.fields).toEqual({ d: '2027-01-06', t: '08:00', dt: '2027-03-01T09:15', zip: '01234' });
    const e = errorOf(() => validateSubmission(def, { d: '2027-01-20', t: '13:00', dt: '2026-12-01T09:00', zip: '0123' }, opts()));
    expect(Object.keys(e.fields!).sort()).toEqual(['d', 'dt', 't', 'zip']);
  });
});

describe('form definitions', () => {
  it('normalizes the wave-1 shape', () => {
    const d = normalizeFormDef({ title: 'Contact', submit: 'Send', fields: [{ name: 'topic', label: 'Topic', type: 'select', options: ['A', 'B'] }, { name: 'name', label: 'Name' }] }, 'contact');
    expect(d).toEqual({ id: 'contact', submitLabel: 'Send', fields: [{ name: 'topic', type: 'select', label: 'Topic', options: [{ value: 'A', label: 'A' }, { value: 'B', label: 'B' }] }, { name: 'name', type: 'text', label: 'Name' }] });
  });

  it('resolveFormDef fills optionsFrom with localized labels and groups', () => {
    const def: FormDef = { id: 'b', fields: [{ name: 'service', type: 'select', label: 'Service', optionsFrom: { type: 'services', groupField: 'category' } }] };
    const recs: Record<string, Record<string, unknown>[]> = {
      services: [
        { id: 's1', group: 's1', locale: 'en', title: 'Gel Manicure', category: 'Manicure' },
        { id: 's1-vi', group: 's1', locale: 'vi', title: 'Sơn gel', category: 'Làm móng tay' },
        { id: 's2', group: 's2', locale: 'en', title: 'Spa Pedicure', category: 'Pedicure' },
        { id: 's3', group: 's3', locale: 'en', title: 'Acrylic Full Set', category: 'Manicure' },
      ],
    };
    const r = resolveFormDef(def, { entries: (t) => recs[t] ?? [] });
    expect(r.fields[0]!.optionsFrom).toBeUndefined();
    expect(r.fields[0]!.options).toEqual([
      { value: 'Gel Manicure', label: { en: 'Gel Manicure', vi: 'Sơn gel' }, group: { en: 'Manicure', vi: 'Làm móng tay' } },
      { value: 'Acrylic Full Set', label: 'Acrylic Full Set', group: 'Manicure' },
      { value: 'Spa Pedicure', label: 'Spa Pedicure', group: 'Pedicure' },
    ]);
  });
});

describe('notifications', () => {
  const lead = { fields: { name: 'Jane Doe', phone: '(555) 555-0100', email: 'jane@example.com', service: 'Gel Manicure', date: '2027-01-08', time: '10:30', extras: ['paraffin', 'art'] }, locale: 'vi', page: '/vi/dat-lich', createdAt: '2027-01-06T15:00:00.000Z' };
  const site = { name: 'Demo Salon & Spa', defaultLocale: 'en', locales: ['en', 'vi'], timezone: 'America/Chicago', origin: 'https://salon.test' };

  it('leadEmail: subject with the name, labelled rows, local times, escaped HTML', () => {
    const m = leadEmail(booking, { ...lead, fields: { ...lead.fields, notes: '<b>hi</b>' } }, site);
    expect(m.subject).toBe('New booking request from Jane Doe — Demo Salon & Spa');
    expect(m.text).toContain('Your name: Jane Doe');
    expect(m.text).toContain('Date: Friday, January 8, 2027');
    expect(m.text).toContain('Time: 10:30 AM');
    expect(m.text).toContain('Extras: Paraffin, Nail art');
    expect(m.text).toContain('Page: https://salon.test/vi/dat-lich');
    expect(m.text).toMatch(/Received: Jan 6, 2027, 9:00\s?AM/);
    expect(m.html).toContain('&lt;b&gt;hi&lt;/b&gt;');
    expect(m.html).not.toContain('<b>hi</b>');
    const custom = leadEmail({ ...booking, notify: { to: ['a@example.com'], subject: 'Booking: {name} for {service} on {date}' } }, lead, site);
    expect(custom.subject).toBe('Booking: Jane Doe for Gel Manicure on Friday, January 8, 2027');
  });

  it('autoReplyEmail is written in the visitor locale', () => {
    const def: FormDef = { ...booking, notify: { to: ['owner@example.com'], autoReply: { field: 'email', subject: { en: 'We got your request', vi: 'Đã nhận yêu cầu của {name}' }, body: { en: 'Thanks!', vi: 'Cảm ơn {name}!' } } } };
    const r = autoReplyEmail(def, lead, site)!;
    expect(r.to).toBe('jane@example.com');
    expect(r.subject).toBe('Đã nhận yêu cầu của Jane Doe');
    expect(r.text).toContain('Cảm ơn Jane Doe!');
    expect(autoReplyEmail(booking, lead, site)).toBeNull();
  });

  it('resend and webhook mailers post the right payloads; failures say whether to retry', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const ok = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch;
    await resendMailer('re_key_123', ok).send({ to: ['o@example.com'], from: 'Salon <b@example.com>', replyTo: 'j@example.com', subject: 'S', text: 'T', html: '<p>T</p>' });
    expect(calls[0]!.url).toBe('https://api.resend.com/emails');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer re_key_123');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ from: 'Salon <b@example.com>', to: ['o@example.com'], subject: 'S', text: 'T', html: '<p>T</p>', reply_to: 'j@example.com' });
    await webhookMailer('https://hooks.example.com/x', ok).send({ to: ['o@example.com'], from: 'f@example.com', subject: 'S', text: 'T' });
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ to: ['o@example.com'], from: 'f@example.com', subject: 'S', text: 'T' });
    const status = (n: number) => (async () => new Response('nope', { status: n })) as unknown as typeof fetch;
    const e401 = await resendMailer('k', status(401)).send({ to: ['a@example.com'], from: 'f@example.com', subject: 's', text: 't' }).catch((e) => e);
    expect(e401).toBeInstanceOf(KzError);
    expect((e401 as KzError).data).toMatchObject({ retryable: false, status: 401 });
    const e503 = await resendMailer('k', status(503)).send({ to: ['a@example.com'], from: 'f@example.com', subject: 's', text: 't' }).catch((e) => e);
    expect((e503 as KzError).data).toMatchObject({ retryable: true });
  });

  it('redact removes secrets and their URL-encoded form', () => {
    expect(redact('failed https://x.test/hook?token=abc/def+1 abc%2Fdef%2B1', ['abc/def+1'])).toBe('failed https://x.test/hook?token=[redacted] [redacted]');
  });
});

describe('patterns', () => {
  it('reach the browser in the way it reads them, with the same meaning', () => {
    const values = ['', '5', '-', '5-5', '55 5', '(5)', 'a|b', 'a/b', '^', '[', ']', '\\', '.', 'a-'];
    for (const pattern of ['[0-9 -]+', '[-a-z]*', '[^-x]+', '[()]?[0-9][()|/{}]?.*', '[\\w-]+', '[a-z\\-]+', '[+-.]', 'a|b', '\\[', '\\d{1,3}-?\\d*', '[\\]\\\\[]']) {
      const [ours, browser] = [new RegExp(`^(?:${pattern})$`, 'u'), new RegExp(`^(?:${htmlPattern(pattern)})$`, 'v')];
      expect(values.filter((v) => browser.test(v)), pattern).toEqual(values.filter((v) => ours.test(v)));
    }
    expect(htmlPattern('[0-9]{5}')).toBe('[0-9]{5}');
    expect(htmlPattern('[a-z0-9][a-z0-9-]{0,47}')).toBe('[a-z0-9][a-z0-9\\-]{0,47}');
  });

  it('are valid on the setup page and in a form', async () => {
    const patterns = (html: string) => [...html.matchAll(/ pattern="([^"]*)"/g)].map((m) => m[1]!);
    const empty = await makeEnv({ site: false });
    empty.platform.opts.setupKey = 'secret';
    const setup = patterns(await (await empty.get('/_kz/setup?key=secret')).text());
    empty.close();
    const env = await makeEnv();
    await env.ok('forms.create', { id: 'order', kind: 'custom', fields: [{ name: 'phone', type: 'tel', label: 'Phone', pattern: '[0-9 -]+' }] });
    const form = patterns((await env.ok('sections.update', { id: 'home-hero', html: '<section class="kz-section"><h1>Order</h1><kz-form name="order"></kz-form></section>' }), (await env.ok('preview.render')).html));
    env.close();
    expect([setup.length, form]).toEqual([1, ['[0-9 \\-]+']]);
    for (const p of [...setup, ...form]) expect(() => new RegExp(p, 'v'), p).not.toThrow();
    expect(new RegExp(`^(?:${setup[0]})$`, 'v').test('my-shop-2')).toBe(true);
  });
});
