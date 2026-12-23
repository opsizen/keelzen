// A booking form that follows the opening hours of the site: one place to change them, and nobody can book a time when nobody is there.
import { afterEach, describe, expect, it } from 'vitest';
import { formsManifest } from '../src/export/static.js';
import { loadPublished } from '../src/core/publish.js';
import { bookingHours } from '../src/core/hours.js';
import { hero, makeEnv, type Env } from './helpers.js';

let env: Env;
afterEach(() => env.close());

// Monday, 4 January 2027, 9 in the morning in Chicago.
const NOW = new Date('2027-01-04T15:00:00Z');
const [WED, SUN] = ['2027-01-06', '2027-01-10'];
const WEEK = [{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr'], opens: '10:00', closes: '18:00' }];

async function start(hours: unknown = WEEK, booking: unknown = undefined) {
  env = await makeEnv({ now: () => NOW });
  await env.ok('site.update', { patch: { timezone: 'America/Chicago', business: { hours } } });
  const made = await env.ok('forms.create', { preset: 'booking', booking });
  await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Book', '<kz-form name="booking"></kz-form>') });
  await env.ok('publish');
  return made;
}
const setHours = async (hours: unknown) => { await env.ok('site.update', { patch: { business: { hours } } }); await env.ok('publish'); };
let visitor = 0;
/** What a visitor gets who asks for this time: "booked", else the first field that is refused. */
async function book(date: string, time: string): Promise<string> {
  const body = new URLSearchParams({ _form: 'booking', name: 'Ann', phone: '555 555 0100', service: 'Haircut', date, time });
  const r = await env.app.request('/_kz/lead', { method: 'POST', headers: { host: 'demo.test', accept: 'application/json', 'x-test-ip': `198.51.100.${++visitor}` }, body });
  const j = await r.json() as any;
  return j.ok ? 'booked' : Object.keys(j.error.fields)[0]!;
}
const page = async () => {
  const html = await (await env.get('/')).text();
  const cfg = JSON.parse(/data-kz-booking="([^"]*)"/.exec(html)![1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'"));
  return { hours: cfg.hours, times: [...html.matchAll(/<option value="(\d\d:\d\d)">/g)].map((m) => m[1]) };
};

describe('a booking form with openHours "business"', () => {
  it('is what the preset makes, and moves with business.hours at the publish', async () => {
    const { form, warnings } = await start();
    expect(form.booking.openHours).toBe('business');
    expect(warnings.join()).not.toContain('any day and time');
    expect([await book(WED, '10:00'), await book(WED, '18:00'), await book(SUN, '12:00')]).toEqual(['booked', 'time', 'date']);
    expect((await page()).times).toContain('17:30');

    await env.ok('site.update', { patch: { business: { hours: [{ days: ['We'], opens: '13:00', closes: '15:00' }, { days: ['Su'], opens: '12:00', closes: '14:00' }] } } });
    expect(await book(WED, '10:30')).toBe('booked'); // not live yet
    await env.ok('publish');
    expect([await book(WED, '10:00'), await book(WED, '13:00'), await book(SUN, '12:00'), await book(SUN, '14:00'), await book('2027-01-07', '13:00')]).toEqual(['time', 'booked', 'booked', 'time', 'date']);
    expect(await page()).toEqual({ hours: [[3, '13:00', '15:00'], [0, '12:00', '14:00']], times: ['12:00', '12:30', '13:00', '13:30', '14:00', '14:30'] });
    // The Worker of a static copy checks requests with the rows of that publish.
    const site = env.platform.site('demo');
    expect(formsManifest(site, loadPublished(site)!).forms[0]!.booking!.openHours).toEqual([{ day: 3, open: '13:00', close: '15:00' }, { day: 0, open: '12:00', close: '14:00' }]);
  });

  it('takes nothing while the business is closed on all days, and any time while it names no hours', async () => {
    await start([{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'], closed: true }]);
    expect([await book(WED, '12:00'), await book(SUN, '12:00')]).toEqual(['date', 'date']);
    expect(await page()).toEqual({ hours: [], times: [] });
    await setHours(null);
    expect([await book(WED, '03:15'), await book(SUN, '12:00')]).toEqual(['booked', 'booked']);
    const { warnings } = await env.ok('forms.update', { id: 'booking', patch: { submitLabel: 'Book' } });
    expect(warnings.join('\n')).toContain('The site has no opening hours yet: any day and time is accepted.');
  });

  it('has hours of its own when it names them, and can go back to those of the business', async () => {
    await start(WEEK, { openHours: [{ day: 0, open: '09:00', close: '11:00' }] });
    expect([await book(SUN, '09:30'), await book(WED, '10:00')]).toEqual(['booked', 'date']);
    await setHours([{ days: ['We'], opens: '13:00', closes: '15:00' }]);
    expect(await book(SUN, '10:00')).toBe('booked');
    await env.ok('forms.update', { id: 'booking', patch: { booking: { openHours: 'business' } } });
    await env.ok('publish');
    expect([await book(SUN, '10:00'), await book(WED, '13:00')]).toEqual(['date', 'booked']);
    expect((await env.run('forms.update', { id: 'booking', patch: { booking: { openHours: 'always' } } })).ok).toBe(false);
  });

  it('goes on after midnight when the business does', async () => {
    await start([{ days: ['Sa'], opens: '20:00', closes: '02:00' }, { days: ['Fr'], opens: '20:00', closes: '00:00' }]);
    expect([await book('2027-01-09', '23:30'), await book(SUN, '01:30'), await book(SUN, '02:00'), await book('2027-01-08', '23:30'), await book('2027-01-09', '00:00')]).toEqual(['booked', 'booked', 'time', 'booked', 'time']);
    expect(bookingHours({ hours: [{ days: ['Su'], opens: '22:00', closes: '01:00' }] })).toEqual([{ day: 0, open: '22:00', close: '24:00' }, { day: 1, open: '00:00', close: '01:00' }]);
  });
});
