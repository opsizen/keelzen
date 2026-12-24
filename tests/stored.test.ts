// What the database holds where an older release would not know the value (src/core/stored.ts), and that nobody but the database sees it.
import { afterEach, describe, expect, it } from 'vitest';
import { makeEnv, type Env } from './helpers.js';

let env: Env;
afterEach(() => env?.close());

const db = () => env.platform.site('demo').db;
const row = (sql: string, ...args: string[]) => JSON.parse(db().get<{ v: string }>(sql, ...args)!.v);
const settings = () => row("SELECT value AS v FROM meta WHERE key='settings'");
const form = (id = 'booking') => row('SELECT def AS v FROM forms WHERE id=?', id);
/** A record of the live snapshot. */
const live = (key: string) => row('SELECT body AS v FROM objects WHERE hash=(SELECT json_extract(manifest, ?) FROM snapshots ORDER BY id DESC LIMIT 1)', `$."${key}"`);
const pending = async () => { const { added, changed, removed } = await env.ok('publish.pending'); return [...added, ...changed, ...removed].map((r: any) => `${r.kind}:${r.id}`); };
const hours = (opens: string, closes: string, days = ['Mo', 'Fr']) => env.ok('site.update', { patch: { business: { hours: [{ days, opens, closes }] } } });
/** Saves the settings the way an older release does: what it does not know stays, and no currency is USD. */
const olderRelease = (change: (s: any) => void) => { const s = { currency: 'USD', ...settings() }; change(s); db().run("UPDATE meta SET value=? WHERE key='settings'", JSON.stringify(s)); };

describe('a form that follows the opening hours', () => {
  it('has the hours as rows in the database, in the draft, the snapshot and the revisions, and "business" everywhere else', async () => {
    env = await makeEnv();
    await hours('10:00', '19:00');
    const made = await env.ok('forms.create', { preset: 'booking' });
    const rows = [{ day: 1, open: '10:00', close: '19:00' }, { day: 5, open: '10:00', close: '19:00' }];
    expect(form().booking).toMatchObject({ openHours: rows, hoursFrom: 'business' });
    await env.ok('publish');
    expect(live('form:booking').booking).toMatchObject({ openHours: rows, hoursFrom: 'business' });

    const { revisions } = await env.ok('revisions.list', { entity: 'form', withBodies: true });
    for (const def of [made.form, (await env.ok('forms.get', { id: 'booking' })).form, JSON.parse(revisions[0].after), JSON.parse((await env.ok('revisions.get', { id: revisions[0].id })).after)]) {
      expect([def.booking.openHours, 'hoursFrom' in def.booking]).toEqual(['business', false]);
    }
    expect(row('SELECT after AS v FROM revisions WHERE id=?', String(revisions[0].id)).booking).toMatchObject({ openHours: rows });
  });

  it('gets the new rows when the hours change, without a change of its own; undo and restore bring back the form that follows', async () => {
    env = await makeEnv();
    await hours('10:00', '19:00');
    await env.ok('forms.create', { preset: 'booking' });
    await env.ok('publish'); // 1
    await hours('20:00', '02:00', ['Sa']);
    expect(form().booking.openHours).toEqual([{ day: 6, open: '20:00', close: '23:59' }, { day: 0, open: '00:00', close: '02:00' }]); // 1.0.0 knows no 24:00
    expect(await pending()).toEqual(['settings:site']);
    expect((await env.ok('revisions.list', { entity: 'form' })).revisions).toHaveLength(1);
    await env.ok('undo');
    expect(form().booking.openHours).toEqual([{ day: 1, open: '10:00', close: '19:00' }, { day: 5, open: '10:00', close: '19:00' }]);
    expect(await pending()).toEqual([]);

    // Without hours there is nothing to write: such a form takes any time.
    await env.ok('site.update', { patch: { business: { hours: null } } });
    expect(form().booking).toMatchObject({ hoursFrom: 'business' });
    expect(form().booking).not.toHaveProperty('openHours');

    await env.ok('forms.update', { id: 'booking', patch: { booking: { openHours: [{ day: 2, open: '09:00', close: '10:00' }] } } });
    expect(form().booking).toMatchObject({ openHours: [{ day: 2, open: '09:00', close: '10:00' }] });
    expect(form().booking).not.toHaveProperty('hoursFrom');
    await env.ok('undo');
    expect((await env.ok('forms.get', { id: 'booking' })).form.booking.openHours).toBe('business');
    await env.ok('forms.delete', { id: 'booking' });
    await env.ok('history.restore', { snapshot: 1 });
    expect((await env.ok('forms.get', { id: 'booking' })).form.booking.openHours).toBe('business');
    expect([await pending(), form().booking.openHours]).toEqual([[], [{ day: 1, open: '10:00', close: '19:00' }, { day: 5, open: '10:00', close: '19:00' }]]);
  });

  it('that an older release saved has the hours of that day as its own', async () => {
    env = await makeEnv();
    await hours('10:00', '19:00', ['Mo']);
    await env.ok('forms.create', { preset: 'booking' });
    const { hoursFrom: _, ...booking } = form().booking;
    db().run("UPDATE forms SET def=? WHERE id='booking'", JSON.stringify({ ...form(), booking }));
    await hours('08:00', '12:00');
    expect((await env.ok('forms.get', { id: 'booking' })).form.booking.openHours).toEqual([{ day: 1, open: '10:00', close: '19:00' }]);
  });
});

describe('settings that an older release does not know', () => {
  const cloudflare = { provider: 'cloudflare', from: 'Salon <website@example.com>', to: ['owner@example.com'] };
  const asWorker = async () => { env = await makeEnv(); env.platform.ports.email = { mailer: { send: async () => {} } }; };
  const provider = async () => (await env.ok('notifications.get')).provider;

  it('email through Cloudflare is off for it, in the draft, the snapshot and the revisions, and on here', async () => {
    await asWorker();
    await env.ok('notifications.set', cloudflare);
    await env.ok('publish');
    for (const stored of [settings(), live('settings'), row("SELECT after AS v FROM revisions WHERE entity='settings' ORDER BY id DESC LIMIT 1")])
      expect(stored.notifications).toEqual({ ...cloudflare, provider: 'none', laterProvider: 'cloudflare' });
    expect((await env.ok('site.get')).settings.notifications).toEqual(cloudflare);
    const [last] = (await env.ok('revisions.list', { entity: 'settings', withBodies: true })).revisions;
    expect([JSON.parse(last.after).notifications, last.needs, last.after.includes('noCurrency')]).toEqual([cloudflare, 'admin', false]);
    expect(await pending()).toEqual([]);
  });

  it('what the older release sets wins, and what it leaves alone is there again', async () => {
    await asWorker();
    await env.ok('notifications.set', cloudflare);
    olderRelease((s) => { s.tagline = 'By the older one'; });
    expect((await env.ok('site.get')).settings).toMatchObject({ tagline: 'By the older one', notifications: cloudflare });
    olderRelease((s) => { s.notifications.provider = 'resend'; });
    expect(await provider()).toBe('resend');
    await env.ok('notifications.set', { provider: 'none' });
    expect([await provider(), settings().notifications.laterProvider]).toEqual(['none', undefined]);
  });

  it('a provider of a later release is off here, and still there when that one runs again', async () => {
    env = await makeEnv();
    olderRelease((s) => { s.notifications = { provider: 'none', laterProvider: 'pigeon', to: ['owner@example.com'] }; });
    expect(await provider()).toBe('none');
    await env.ok('site.update', { patch: { tagline: 'Here' } });
    expect(settings().notifications).toEqual({ provider: 'none', laterProvider: 'pigeon', to: ['owner@example.com'] });
  });

  it('a site without a currency has none again after an older release wrote USD, but keeps one that somebody chose', async () => {
    env = await makeEnv();
    await env.ok('site.update', { patch: { tagline: 'New' } });
    expect(settings()).toMatchObject({ noCurrency: true });
    olderRelease(() => {});
    const { settings: s } = await env.ok('site.get');
    expect([s.currency, 'noCurrency' in s]).toEqual([undefined, false]);
    olderRelease((x) => { x.currency = 'EUR'; });
    expect((await env.ok('site.get')).settings.currency).toBe('EUR');
    await env.ok('site.update', { patch: { currency: 'USD' } });
    expect([settings().currency, settings().noCurrency]).toEqual(['USD', undefined]);
  });
});
