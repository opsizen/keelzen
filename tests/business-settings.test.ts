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
      name: 'Other', tagline: 'Other', description: 'Other', locales: ['en', 'vi'], defaultLocale: 'vi', currency: 'EUR', timezone: 'Asia/Tokyo', home: 'other', primaryDomain: 'example.com', redirectToPrimary: true,
      icon: '/media/icon.png', logo: { text: 'Other' }, header: { sticky: false }, footer: { note: '' }, notFound: { title: 'Gone' }, dock: { enabled: true }, seo: { noindex: true }, css: 'a{color:red}', notifications: { provider: 'log' }, somethingNew: 1,
    };
    const facts: Record<string, unknown> = { legalName: 'Other Ltd', priceRange: '$', sameAs: ['https://example.com'], somethingNew: 1 };
    // A setting that comes later has to be decided on here.
    expect(Object.keys(SettingsSchema.shape).filter((k) => !(k in other)).sort()).toEqual(['announcement', 'business']);
    expect(Object.keys(BusinessSchema.shape).filter((k) => !(k in facts)).sort()).toEqual(['address', 'directionsUrl', 'email', 'geo', 'hours', 'hoursUnlisted', 'mapEmbed', 'phone', 'phoneDisplay', 'type']);
    const token = env.token(['content']);
    const before = await env.ok('site.get');
    for (const patch of [...Object.entries(other).map(([k, v]) => ({ [k]: v })), ...Object.entries(facts).map(([k, v]) => ({ business: { [k]: v } })), { business: null }, { business: { sameAs: null } }] as any[]) {
      const sent = { patch: { announcement: { text: 'Mine' }, ...patch, ...(patch.business ? { business: { phone: '1234', ...patch.business } } : {}) } };
      for (const r of await overBoth(token, sent)) expect([r.ok, r.error?.code], JSON.stringify(patch)).toEqual([false, 'css' in patch ? 'use_theme_css' : patch.defaultLocale ? 'invalid_locales' : 'forbidden']);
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
