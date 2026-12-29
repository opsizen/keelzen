// What a shop owner changes most: a key with the scope "content" may save the facts of the business and the line at the top of every
// page, and no other setting; the site shows them everywhere after the publish.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hoursRows, weekHours, type HoursSource } from '../src/core/hours.js';
import type { Actor, Scope } from '../src/core/instance.js';
import { BusinessSchema, SettingsSchema } from '../src/core/schema.js';
import { hero, makeEnv, type Env } from './helpers.js';

let env: Env;
const HOURS = [{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr'], opens: '09:30', closes: '19:30' }, { days: ['Sa'], opens: '09:00', closes: '19:00' }, { days: ['Su'], opens: '11:00', closes: '18:00' }];
const START = { timezone: 'America/Chicago', business: { type: 'NailSalon', phone: '+15555550123', phoneDisplay: '(555) 555-0123', email: 'owner@example.com', hours: HOURS, sameAs: ['https://github.com/example'], priceRange: '$$' }, announcement: { text: 'Under new management' } };
beforeEach(async () => {
  env = await makeEnv();
  await env.ok('site.update', { patch: START });
});
afterEach(() => env.close());

const as = (...scopes: Scope[]): Actor => ({ id: scopes[0]!, name: scopes[0]!, scopes, site: 'demo', via: 'mcp' });
const settings = async () => (await env.ok('site.get')).settings;
/** site.update over HTTP and as a tool, like the admin and an agent send it. */
async function overBoth(token: string, input: unknown): Promise<any[]> {
  const headers = { host: 'demo.test', authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  const http = await env.app.request('/api/cmd/site.update', { method: 'POST', headers, body: JSON.stringify(input) });
  const mcp = await env.app.request('/mcp', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'site_update', arguments: input } }) });
  return [await http.json(), ((await mcp.json()) as any).result.structuredContent];
}

describe('a key with the scope "content"', () => {
  it('changes the hours of one day, and footer, contact page and structured data show them after the publish', async () => {
    await env.ok('pages.create', { id: 'contact', slug: 'contact', title: 'Contact' });
    await env.ok('sections.create', { id: 'contact-main', page: 'contact', html: hero('contact-main', 'Contact', '<kz-slot name="hours"></kz-slot>') });
    await env.ok('publish');
    const hours = [...HOURS.slice(0, 2), { days: ['Su'], opens: '11:00', closes: '17:00' }];
    await env.ok('site.update', { patch: { business: { hours } } }, as('content'));
    const page = async () => (await env.get('/contact')).text();
    expect(await page()).not.toContain('5:00 PM');
    await env.ok('publish', {}, as('publish'));
    const html = await page();
    const [main, footer] = [/<main[\s\S]*<\/main>/, /<footer[\s\S]*<\/footer>/].map((re) => re.exec(html)![0]);
    for (const part of [main, footer]) expect(part).toContain('<th scope="row">Sunday</th><td>11:00 AM – 5:00 PM</td>');
    expect(html).not.toContain('6:00 PM');
    const data = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]!)).find((x) => x['@type'] === 'NailSalon');
    expect(data.openingHoursSpecification).toContainEqual({ '@type': 'OpeningHoursSpecification', dayOfWeek: ['https://schema.org/Sunday'], opens: '11:00', closes: '17:00' });
  });

  it('days with the same hours are one row where a page asks for it, in its language, and always for search engines', async () => {
    const locales = ['en', 'de', 'es', 'fr', 'hi', 'ja', 'nb', 'vi', 'zh'], rows = async (path: string) => [...(await (await env.get(path)).text()).matchAll(/<th scope="row">(.*?)<\/th><td>(.*?)<\/td>/g)].map((m) => [m[1], m[2]!.replace(/<\/?span>/g, '')] as string[]);
    // A row for each day, as an agent may send them. Nobody said anything about Thursday, so it stands between two rows.
    const [short, long] = [[{ opens: '09:00', closes: '12:00' }, { opens: '13:00', closes: '17:30' }], [{ opens: '09:00', closes: '17:30' }]];
    const hours = [...['Mo', 'Tu'].flatMap((day) => long.map((x) => ({ days: [day], ...x }))), ...['We', 'Fr', 'Sa'].flatMap((day) => short.map((x) => ({ days: [day], ...x }))), { days: ['Su'], closed: true }];
    await env.ok('site.update', { patch: { locales, footer: { note: '' }, business: { hours, hoursUnlisted: 'unknown' } } });
    for (const locale of locales) {
      const id = `hours-${locale}`;
      await env.ok('pages.create', { id, slug: 'hours', title: 'Hours', locale, ...(locale === 'en' ? {} : { translationOf: 'hours-en' }) });
      await env.ok('sections.create', { id, page: id, html: hero(id, 'Hours', '<kz-slot name="hours" group></kz-slot>') });
    }
    await env.ok('publish');
    const all: Record<string, string[][]> = Object.fromEntries(await Promise.all(locales.map(async (L) => [L, (await rows(L === 'en' ? '/hours' : `/${L}/hours`)).slice(0, 4)])));
    expect(all.en![0]![0]).toBe('Mon\u00a0–\u00a0Tue'); // a narrow card does not break it
    for (const x of Object.values(all)) for (const row of x) row[0] = row[0]!.replaceAll('\u00a0', ' ');
    expect(all.en).toEqual([['Mon – Tue', '9:00 AM – 5:30 PM'], ['Wed', '9:00 AM – 12:00 PM, 1:00 PM – 5:30 PM'], ['Fri – Sat', '9:00 AM – 12:00 PM, 1:00 PM – 5:30 PM'], ['Sun', 'Closed']]);
    // How short a day is comes with Node: a newer one writes "Thứ 2".
    expect(Object.fromEntries(Object.entries(all).map(([L, [first, , , last]]) => [L, [first![0], last![0]]]))).toEqual({
      en: ['Mon – Tue', 'Sun'], de: ['Mo – Di', 'So'], es: ['Lun – mar', 'Dom'], fr: ['Lun. – mar.', 'Dim.'], hi: ['सोम – मंगल', 'रवि'], ja: ['月～火', '日'], nb: ['Man.–tir.', 'Søn.'], vi: [expect.stringMatching(/^Thứ? 2 – Thứ? 3$/), 'CN'], zh: ['周一 – 周二', '周日'],
    });
    // The table without that word, here in the footer, has each day as before.
    expect((await rows('/hours')).slice(4).map(([day]) => day)).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Friday', 'Saturday', 'Sunday']);
    const data = [...(await (await env.get('/hours')).text()).matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]!)).find((x) => x['@type'] === 'NailSalon');
    const days = (...names: string[]) => names.map((x) => `https://schema.org/${x}`);
    expect(data.openingHoursSpecification.map((x: any) => [x.dayOfWeek, x.opens, x.closes])).toEqual([[days('Monday', 'Tuesday'), '09:00', '17:30'], [days('Wednesday', 'Friday', 'Saturday'), '09:00', '12:00'], [days('Wednesday', 'Friday', 'Saturday'), '13:00', '17:30']]);
  });

  it('saves each of these fields, over HTTP and MCP', async () => {
    const token = env.token(['content']);
    const business: Record<string, unknown> = {
      type: 'BeautySalon', phone: '+15555550199', phoneDisplay: '(555) 555-0199', email: 'hello@example.com', address: { street: '1 Main Street', locality: 'Springfield' }, geo: { lat: 1, lng: 2 },
      directionsUrl: 'https://maps.example.com/1', mapEmbed: 'https://maps.example.com/embed', hours: [{ days: ['Mo'], closed: true }], hoursUnlisted: 'unknown',
    };
    for (const patch of [...Object.entries(business).map(([k, v]) => ({ business: { [k]: v } })), { announcement: { text: { en: 'Closed on Monday' }, href: '/contact', until: '2027-02-20T00:00:00-06:00' } }]) {
      await env.ok('site.update', { patch: START });
      for (const r of await overBoth(token, { patch })) expect(r.ok, JSON.stringify([patch, r.error])).toBe(true);
      expect(await settings()).toMatchObject(patch);
    }
    expect((await overBoth(token, { patch: { announcement: null } })).map((r) => r.ok)).toEqual([true, true]);
    expect((await settings()).announcement).toBeUndefined();
  });

  it('is refused every other setting, over HTTP and MCP, and nothing of the patch is stored', async () => {
    const other: Record<string, unknown> = {
      name: 'Other', tagline: 'Other', description: 'Other', locales: ['en', 'vi'], defaultLocale: 'vi', currency: 'EUR', timezone: 'Asia/Tokyo', home: 'other', primaryDomain: 'example.com', redirectToPrimary: true, trailingSlash: true,
      icon: '/media/icon.png', logo: { text: 'Other' }, header: { sticky: false }, footer: { note: '' }, notFound: { title: 'Gone' }, gone: { title: 'Gone' }, notFoundPage: 'lost', legal: { privacy: 'home' }, dock: { enabled: true }, seo: { noindex: true }, css: 'a{color:red}', notifications: { provider: 'log' }, pageTransitions: true, somethingNew: 1,
    };
    const facts: Record<string, unknown> = { legalName: 'Other Ltd', priceRange: '$', sameAs: ['https://example.com'], somethingNew: 1 };
    // A setting that comes later has to be decided on here.
    expect(Object.keys(SettingsSchema.shape).filter((k) => !(k in other)).sort()).toEqual(['announcement', 'business']);
    expect(Object.keys(BusinessSchema.shape).filter((k) => !(k in facts)).sort()).toEqual(['address', 'directionsUrl', 'email', 'geo', 'hours', 'hoursUnlisted', 'mapEmbed', 'phone', 'phoneDisplay', 'type']);
    const token = env.token(['content']);
    const before = await env.ok('site.get');
    for (const patch of [...Object.entries(other).map(([k, v]) => ({ [k]: v })), ...Object.entries(facts).map(([k, v]) => ({ business: { [k]: v } })), { business: null }, { business: { sameAs: null } }] as any[]) {
      const sent = { patch: { announcement: { text: 'Mine' }, ...patch, ...(patch.business ? { business: { phone: '1234', ...patch.business } } : {}) } };
      for (const r of await overBoth(token, sent)) expect([r.ok, r.error?.code], JSON.stringify(patch)).toEqual([false, 'css' in patch ? 'use_theme_css' : patch.defaultLocale ? 'invalid_locales' : 'somethingNew' in { ...patch, ...patch.business } ? 'unknown_setting' : 'forbidden']);
    }
    expect(await env.ok('site.get')).toEqual(before);
    const { error } = await env.run('site.update', { patch: { business: { sameAs: [] } } }, as('content'));
    expect(error).toMatchObject({ field: 'patch.business.sameAs', fix: expect.stringContaining('design') });
    expect(error.message).toContain('hoursUnlisted');
    for (const patch of [{ defaultLocale: 'vi', locales: ['en', 'vi'] }, { tagline: 'Other' }]) expect((await env.run('site.update', { patch }, as('content'))).error.code).toBe('forbidden');
    await env.ok('site.update', { patch: { tagline: 'Other' } }, as('design'));
    expect((await env.run('site.update', { patch: { announcement: null } }, as('read'))).error.code).toBe('forbidden');
  });

  it('takes its own change back, and not one of another setting', async () => {
    const writer = as('content');
    await env.ok('site.update', { patch: { business: { phone: '+15555550199' } } }, writer);
    const [mine] = (await env.ok('revisions.list', { entity: 'settings' })).revisions;
    expect(mine.needs).toBe('content');
    await env.ok('undo', {}, writer);
    expect((await settings()).business.phone).toBe(START.business.phone);
    await env.ok('site.update', { patch: { tagline: 'New' } });
    const [other] = (await env.ok('revisions.list', { entity: 'settings' })).revisions;
    expect(other.needs).toBe('design');
    expect((await env.run('revisions.revert', { id: other.id }, writer)).error.code).toBe('forbidden');
  });

  it('changes the email address on the site, not who gets the leads, and is told so', async () => {
    await env.ok('notifications.set', { provider: 'log' });
    const { warnings } = await env.ok('site.update', { patch: { business: { email: 'other@example.com' } } }, as('content'));
    expect(warnings.join()).toContain('leads still go to "owner@example.com"');
    expect((await env.ok('site.update', { patch: { business: { hours: HOURS.slice(1) } } }, as('content'))).warnings).toBeUndefined();
  });
});

describe('opening hours that no clock shows', () => {
  const row = (opens: string, closes: string, days = ['Mo']) => ({ days, opens, closes });
  const set = (...hours: object[]) => env.run('site.update', { patch: { business: { hours } } }, as('content'));

  it('are refused with the field named; midnight can be 00:00 and 24:00', async () => {
    const before = (await settings()).business.hours;
    for (const [hours, field, time] of [
      [[row('99:99', '25:00')], '0.opens', '99:99'], [[row('09:00', '24:01')], '0.closes', '24:01'], [[HOURS[0]!, row('09:60', '10:00')], '1.opens', '09:60'],
    ] as const) {
      const { error } = await set(...hours);
      expect(error).toMatchObject({ code: 'invalid_hours', field: `patch.business.hours.${field}`, message: expect.stringContaining(time), fix: expect.stringContaining('24:00') });
    }
    expect((await settings()).business.hours).toEqual(before);
    expect((await set(row('00:00', '24:00'), row('22:00', '02:00', ['Fr']))).ok).toBe(true);
  });

  it('that were stored before still open, publish and let the rest be edited, and validate names them', async () => {
    const site = env.platform.site('demo');
    await env.ok('forms.create', { preset: 'booking' });
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Hi', '<kz-form name="booking"></kz-form><kz-slot name="hours"></kz-slot>') });
    const old = [row('99:99', '25:00'), HOURS[1]!];
    site.setSettings('test', SettingsSchema.parse({ ...site.settings(), business: { ...site.settings().business, hours: old } }), { stored: true });
    expect((await settings()).business.hours).toEqual(old);
    await env.ok('site.update', { patch: { business: { phone: '+15555550199' } } }, as('content'));
    // The admin sends all hours of the week again: the old row may stay beside a new one, a new wrong time may not come in.
    expect((await set(...old, row('10:00', '11:00', ['Su']))).ok).toBe(true);
    expect((await set(...old, row('10:00', '30:00', ['Su']))).error).toMatchObject({ code: 'invalid_hours', field: 'patch.business.hours.2.closes' });
    expect((await env.ok('validate')).warnings.filter((w: any) => w.code === 'invalid_hours')).toMatchObject([{ where: 'settings.business.hours.0.opens' }, { where: 'settings.business.hours.0.closes' }]);
    await env.ok('publish');
    expect((await env.get('/')).status).toBe(200);
    // Undo brings settings back as they were.
    await set(HOURS[1]!);
    await env.ok('undo', {}, as('content'));
    expect((await settings()).business.hours[0]).toEqual(old[0]);
  });
});

describe('hoursRows', () => {
  it('says the week that weekHours read, days with the same hours in one row', () => {
    const weeks: HoursSource[] = [
      { hours: HOURS as any },
      { hours: [{ days: ['Mo', 'We'], opens: '09:00', closes: '12:00' }, { days: ['Mo', 'We'], opens: '13:00', closes: '18:00' }, { days: ['Su'], closed: true }], hoursUnlisted: 'unknown' },
    ];
    for (const b of weeks) expect(weekHours({ ...b, hours: hoursRows(weekHours(b)) })).toEqual(weekHours(b));
    expect(hoursRows(weekHours(weeks[0]!))).toEqual(HOURS);
    expect(hoursRows(weekHours({ hours: [HOURS[2]] as any }))).toEqual([{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'], closed: true }, HOURS[2]]);
    expect(hoursRows(weekHours({ hoursUnlisted: 'unknown' }))).toEqual([]);
  });
});
