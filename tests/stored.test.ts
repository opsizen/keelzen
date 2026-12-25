// What the database holds where an older release would not know the value (src/core/stored.ts), and that nobody but the database sees it.
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from '../src/core/html/ops.js';
import { readStored, storedHtml } from '../src/core/stored.js';
import { stableJson } from '../src/core/util.js';
import { fontFile } from './font-file.js';
import { makeEnv, UNDO_V9, type Env } from './helpers.js';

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

describe('a design that an older release does not know', () => {
  const tokens = () => row("SELECT value AS v FROM meta WHERE key='tokens'");
  const write = (change: (t: any) => void) => { const t = tokens(); change(t); db().run("UPDATE meta SET value=? WHERE key='tokens'", JSON.stringify(t)); };
  const heading = async () => (await env.ok('tokens.get')).tokens.fonts.heading;

  it('has a built-in font of the same kind in place of one of the site, and motion within the layout', async () => {
    env = await makeEnv();
    for (const [family, category] of [['brand-serif', 'serif'], ['brand-sans', 'sans-serif']]) await env.ok('fonts.upload', { family, category, data: fontFile({ weight: 700 }).toString('base64'), license: 'Own' });
    await env.ok('tokens.update', { patch: { motion: { duration: 400 }, fonts: { heading: { family: 'brand-serif', weight: 700 }, body: { family: 'brand-sans' }, accent: { family: 'great-vibes' } } } });
    const { snapshot } = await env.ok('publish');
    expect(snapshot).toBe(1);
    for (const t of [tokens(), live('tokens'), row("SELECT after AS v FROM revisions WHERE entity='tokens' ORDER BY id DESC LIMIT 1")]) {
      expect(t.fonts).toMatchObject({ heading: { family: 'lora', weight: 700, laterFamily: { id: 'brand-serif', shownAs: 'lora' } }, body: { family: 'inter', laterFamily: { id: 'brand-sans', shownAs: 'inter' } } });
      expect([t.layout.motion.duration, 'motion' in t, t.fonts.accent]).toEqual([400, false, { family: 'great-vibes' }]);
    }
    expect((await env.ok('tokens.get')).tokens).toMatchObject({ motion: { duration: 400 }, fonts: { heading: { family: 'brand-serif' }, body: { family: 'brand-sans' } } });
    expect(JSON.stringify(await env.ok('tokens.get')) + (await env.ok('revisions.list', { entity: 'tokens', withBodies: true })).revisions[0].after).not.toContain('laterFamily');
    expect(await pending()).toEqual([]);
  });

  it('comes back with the font of the site, unless the older release chose another one', async () => {
    env = await makeEnv();
    await env.ok('fonts.upload', { family: 'brand-sans', data: fontFile({ weight: 700 }).toString('base64'), license: 'Own' });
    await env.ok('tokens.update', { patch: { fonts: { heading: { family: 'brand-sans', weight: 700 } } } });
    await env.ok('publish');
    write((t) => { t.fonts.heading.weight = 600; });
    expect(await heading()).toEqual({ family: 'brand-sans', weight: 600 });
    write((t) => { t.fonts.heading.family = 'playfair-display'; });
    expect(await heading()).toEqual({ family: 'playfair-display', weight: 600 });

    // An older release published: its snapshot names no fonts of the site.
    const site = env.platform.site('demo');
    const { id, manifest } = db().get<{ id: number; manifest: string }>('SELECT id, manifest FROM snapshots')!;
    const { 'font:brand-sans': font, ...rest } = JSON.parse(manifest);
    expect(font).toBeDefined();
    db().run('INSERT INTO snapshots(created_at, actor, message, manifest) VALUES(?,?,?,?)', site.iso(), 'x', 'By an older release', JSON.stringify(rest));
    site.setMeta('published', String(id + 1));
    expect(await (await env.get('/')).text()).toContain('/_kz/site/brand-sans.');
  });
});

describe('a video', () => {
  const VIDEO = '<kz-video mp4="/media/a.mp4" poster="/media/a.jpg" alt="A &amp; B"><p>In words</p></kz-video>';
  const STORED = '<span data-kz-tag="kz-video" mp4="/media/a.mp4" poster="/media/a.jpg" alt="A &amp; B"><p>In words</p></span>';

  it('is an element for an older release that it takes, wherever HTML is stored', async () => {
    env = await makeEnv();
    await env.ok('blog.setup');
    const html = `<section data-kz-section="film" class="kz-section"><h2>Film</h2>${VIDEO}</section>`;
    await env.ok('sections.create', { id: 'film', page: 'home', html });
    await env.ok('components.set', { name: 'film', html: `<div>${VIDEO}</div>` });
    await env.ok('entries.create', { id: 'film', type: 'article', title: 'Film', fields: { body: `<p>Look:</p>${VIDEO}` } });
    const text = (sql: string) => db().get<{ v: string }>(sql)!.v;
    expect(text("SELECT html AS v FROM sections WHERE id='film'")).toBe(html.replace(VIDEO, STORED));
    expect(text("SELECT html AS v FROM components WHERE name='film'")).toBe(`<div>${STORED}</div>`);
    expect(JSON.parse(text("SELECT fields AS v FROM entries WHERE id='film'")).body).toBe(`<p>Look:</p>${STORED}`);
    expect(db().all("SELECT id FROM revisions WHERE after LIKE '%<kz-video%'")).toEqual([]);

    expect((await env.ok('sections.get', { id: 'film' })).html).toBe(html);
    expect((await env.ok('components.get', { name: 'film' })).html).toBe(`<div>${VIDEO}</div>`);
    expect((await env.ok('entries.get', { id: 'film' })).fields.body).toBe(`<p>Look:</p>${VIDEO}`);
    for (const r of (await env.ok('revisions.list', { withBodies: true })).revisions) expect(r.after ?? '').not.toContain('data-kz-tag');
    await env.ok('sections.update', { id: 'film', html: '<section class="kz-section"><p>No film</p></section>' });
    await env.ok('undo');
    expect((await env.ok('sections.get', { id: 'film' })).html).toBe(html);
  });

  it('keeps the rest of the text as it was written', () => {
    for (const html of [
      VIDEO, `<p>One ${VIDEO} two ${VIDEO}</p>`, '<kz-video\n  mp4="/media/a.mp4"></kz-video>', '<kz-video mp4="/media/a.mp4">never closed', `<template>${VIDEO}</template>`,
      '<!-- <kz-video></kz-video> --><p title="<kz-video>">Text</p>', '<span data-kz-tag="other">x</span>', `<table><tr><td>${VIDEO}</td></tr></table>`, `<kz-tabs><div data-tab="1">${VIDEO}</div></kz-tabs>`,
    ]) {
      const kept = storedHtml(html, () => new Map());
      expect(readStored('section', kept)).toBe(html);
      expect(parse(kept).childNodes.length).toBe(parse(html).childNodes.length);
      expect(/<kz-video/.test(kept.replace(/<!--.*?-->|title="[^"]*"/gs, ''))).toBe(false);
    }
  });
});

describe('the slots and fields of an article that came later', () => {
  const html = '<div><kz-slot name="toc" of="body"></kz-slot><kz-field name="minutes"></kz-field><kz-field name="title"></kz-field><kz-slot name="next"></kz-slot><kz-slot name="list" of="service"></kz-slot></div>';
  const stored = (name = 'part') => db().get<{ html: string }>('SELECT html FROM components WHERE name=?', name)!.html;

  it('are elements that an older release takes, and it goes on with those it knows', async () => {
    env = await makeEnv();
    await env.ok('components.set', { name: 'part', html });
    expect(stored()).toBe('<div><span data-kz-tag="kz-slot" name="toc" of="body"></span><span data-kz-tag="kz-field" name="minutes"></span><kz-field name="title"></kz-field><span data-kz-tag="kz-slot" name="next"></span><kz-slot name="list" of="service"></kz-slot></div>');
    expect((await env.ok('components.get', { name: 'part' })).html).toBe(html);
    await env.ok('publish');
    expect(await pending()).toEqual([]);
  });

  it('leave a field of the site alone that has the same name', async () => {
    env = await makeEnv();
    await env.ok('types.set', { id: 'service', def: { name: 'Service', fields: [{ name: 'minutes', label: 'Minutes', type: 'number' }] } });
    await env.ok('components.set', { name: 'part', html });
    expect(stored()).toContain('<kz-field name="minutes"></kz-field>');
    expect(stored()).toContain('<span data-kz-tag="kz-slot" name="toc" of="body"></span>');
  });
});

describe('the moment of the words of an entry', () => {
  it('stands within its search data, and counts no longer when an older release saved the entry since', async () => {
    let now = new Date('2026-05-04T12:00:00Z');
    env = await makeEnv({ now: () => now });
    await env.ok('blog.setup', { categories: ['News'] });
    await env.ok('entries.create', { type: 'article', title: 'One', fields: { body: '<p>Text.</p>' }, seo: { title: 'Found' } });
    now = new Date('2026-05-05T12:00:00Z');
    await env.ok('entries.update', { id: 'article-one', fields: { categories: ['news'] } });
    await env.ok('publish');
    const seo = () => row("SELECT seo AS v FROM entries WHERE id='article-one'"), kept = { title: 'Found', laterText: { at: '2026-05-04T12:00:00.000Z', saved: '2026-05-05T12:00:00.000Z' } };
    expect([seo(), live('entry:article-one').seo]).toEqual([kept, kept]);
    const textAt = async () => { const { seo, textAt } = await env.ok('entries.get', { id: 'article-one' }); expect(seo).toEqual({ title: 'Found' }); return textAt; };
    expect([await textAt(), await pending()]).toEqual(['2026-05-04T12:00:00.000Z', []]);
    // An older release compares the two before it takes a change back. Whoever reads a change sees nothing of it.
    expect(row("SELECT after AS v FROM revisions WHERE entity='entry' AND entity_id='article-one' ORDER BY id DESC LIMIT 1").seo).toEqual(kept);
    const { revisions } = await env.ok('revisions.list', { entity: 'entry', withBodies: true });
    expect(JSON.stringify(revisions)).not.toMatch(/laterText|textAt/);

    // One that somebody has set is known as that, also from the live version.
    await env.ok('entries.update', { id: 'article-one', changedAt: '2026-05-04' });
    expect(await pending()).toEqual(['entry:article-one']);
    await env.ok('publish');
    const set = { ...kept, laterText: { ...kept.laterText, at: '2026-05-04', set: true } };
    expect([seo(), live('entry:article-one').seo, await textAt(), await pending()]).toEqual([set, set, '2026-05-04', []]);

    // An older release keeps what it does not know.
    db().run("UPDATE entries SET title='Other words', updated_at='2026-05-06T12:00:00.000Z' WHERE id='article-one'");
    expect(await textAt()).toBeUndefined();
  });
});

describe('the order of an item type', () => {
  const type = (id: string, def: object) => env.ok('types.set', { id, def: { name: id, fields: [], ...def } });
  const order = async () => (await env.ok('types.list')).types.map((t: any) => [t.id, t.name, t.order]);
  /** How the releases before 1.0.4 save a type: what they do not know is gone from the definition. */
  const olderSaves = (id: string, def: object) => {
    const at = '2027-01-10T08:00:00.000Z', before = db().get<{ def: string }>('SELECT def FROM item_types WHERE id=?', id)?.def ?? null, after = JSON.stringify({ fields: [], ...def });
    db().run('INSERT INTO item_types(id, def, updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET def=excluded.def, updated_at=excluded.updated_at', id, after, at);
    db().run("INSERT INTO revisions(at, actor, entity, entity_id, before, after, step, step_actor) VALUES(?,'admin','type',?,?,?,?,'admin')", at, id, before, after, `st_${++steps}`);
  };
  let steps = 0;

  it('stays when an older release saves the type, publishes it or puts an earlier definition back', async () => {
    env = await makeEnv();
    await type('team', { order: 2 });
    await type('price', { order: 1 });
    await env.ok('publish');
    olderSaves('team', { name: 'Our team' });
    olderSaves('car', { name: 'Cars' });
    expect(await order()).toEqual([['car', 'Cars', 0], ['price', 'price', 1], ['team', 'Our team', 2]]);
    expect((await pending()).sort()).toEqual(['type:car', 'type:team']);

    // The version that it publishes says nothing about the order, so a restore of it takes none away.
    const { snapshot } = await env.ok('publish');
    const manifest = row('SELECT manifest AS v FROM snapshots WHERE id=?', String(snapshot));
    db().run('INSERT INTO objects(hash, body) VALUES(?,?)', 'older', JSON.stringify({ name: 'Our team', fields: [] }));
    db().run('UPDATE snapshots SET revision=NULL, manifest=? WHERE id=?', JSON.stringify({ ...manifest, 'type:team': 'older' }), String(snapshot));
    env.platform.closeAll();
    expect(await pending()).toEqual([]);
    await type('team', { name: 'Team', order: 3 });
    await env.ok('history.restore', { snapshot });
    expect(await order()).toEqual([['car', 'Cars', 0], ['price', 'price', 1], ['team', 'Our team', 3]]);

    // An undo there writes a definition with the order that it had.
    olderSaves('team', { name: 'team', order: -1 });
    expect((await order())[0]).toEqual(['team', 'team', -1]);
  });

  it('is named only where somebody set one, and an older release finds every type as it was published', async () => {
    env = await makeEnv();
    const named = () => db().all<{ id: string; def: string }>('SELECT id, def FROM item_types ORDER BY id').map((r) => ({ id: r.id, def: JSON.parse(r.def) })).filter(({ id, def }) => {
      expect(stableJson(live(`type:${id}`)), id).toBe(stableJson(def)); // what an older release compares, word by word
      return 'order' in def;
    }).map(({ id }) => id);
    olderSaves('service', { name: 'Services' });
    await env.ok('blog.setup');
    await type('car', {});
    await env.ok('publish');
    expect(named()).toEqual([]);

    await type('service', { name: 'Our services' }); // saved again without a word about the order
    await type('team', { order: 2 });
    await type('car', { order: 1 });
    olderSaves('team', { name: 'Our team' });
    await env.ok('publish');
    expect(named()).toEqual(['car']);
    expect((await order()).slice(-2)).toEqual([['car', 'car', 1], ['team', 'Our team', 2]]);

    // A type that comes back stands where it stood.
    for (const id of ['team', 'service']) { await env.ok('types.delete', { id }); await env.ok('undo'); }
    expect((await order()).slice(-3)).toEqual([['service', 'Our services', 0], ['car', 'car', 1], ['team', 'Our team', 2]]);
  });

  it('can be taken back, here and in an older release', async () => {
    env = await makeEnv();
    await type('team', {});
    await type('team', { order: 2 });
    await env.ok('undo');
    expect(await order()).toEqual([['team', 'team', 0]]);
    await type('team', { order: 2 });
    olderSaves('team', JSON.parse((await env.ok('revisions.list', { limit: 1, withBodies: true })).revisions[0].before)); // its undo writes that text
    expect(await order()).toEqual([['team', 'team', 0]]);
  });

  it('stays when somebody takes back here what an older release saved', async () => {
    env = await makeEnv();
    await type('team', { order: 2 });
    olderSaves('team', { name: 'One' });
    olderSaves('team', { name: 'Two' });
    const [two, one, first] = (await env.ok('revisions.list', { entity: 'type', id: 'team' })).revisions.map((r: any) => r.id);
    await env.ok('revisions.revert', { id: two });
    expect(await order()).toEqual([['team', 'One', 2]]);
    expect((await env.ok('revisions.revert', { id: two })).reverted).toBeNull(); // it is back already
    await env.ok('revisions.revert', { id: one });
    expect(await order()).toEqual([['team', 'team', 2]]);
    await env.ok('revisions.revert', { id: first });
    expect(await order()).toEqual([]);
  });
});

describe('changes of fonts and scripts', () => {
  it('stand apart from those that an older release can take back, with numbers in one row', async () => {
    env = await makeEnv();
    await env.ok('sections.create', { id: 'a', page: 'home', html: '<section class="kz-section"><p>A</p></section>' });
    await env.ok('scripts.set', { id: 'my-logo', code: 'document.title = 1' });
    await env.ok('fonts.upload', { family: 'brand-sans', data: fontFile().toString('base64'), license: 'Own' });
    await env.ok('scripts.set', { id: 'my-logo', code: 'document.title = 2' });
    await env.ok('sections.update', { id: 'a', html: '<section class="kz-section"><p>B</p></section>' });
    expect(db().all("SELECT id FROM revisions WHERE entity IN ('font', 'script')")).toEqual([]);
    const { revisions } = await env.ok('revisions.list');
    const ids = revisions.map((r: any) => r.id);
    expect(revisions.slice(0, 4).map((r: any) => r.entity)).toEqual(['section', 'script', 'font', 'script']);
    expect(ids).toEqual([...new Set(ids)].sort((x: any, y: any) => y - x));
    db().exec(`${UNDO_V9} DROP TABLE later_revisions; UPDATE meta SET value='8' WHERE key='schema_steps'`); // a database of a trial build
    env.platform.closeAll();
    expect(new Set((await env.ok('revisions.list')).revisions.map((r: any) => r.entity))).toEqual(new Set(['section', 'page']));
    await env.ok('scripts.set', { id: 'my-logo', code: 'document.title = 3' });
    expect((await env.ok('revisions.list', { limit: 1 })).revisions).toMatchObject([{ entity: 'script', by: { kind: 'cli' } }]);
  });

  it('are taken back like all others', async () => {
    env = await makeEnv();
    await env.ok('scripts.set', { id: 'my-logo', code: 'document.title = 1' });
    await env.ok('fonts.upload', { family: 'brand-sans', data: fontFile().toString('base64'), license: 'Own' });
    await env.ok('scripts.set', { id: 'my-logo', code: 'document.title = 2' });
    await env.ok('sections.update', { id: 'home-hero', html: '<section class="kz-section"><h1>B</h1></section>' });
    const { revisions } = await env.ok('revisions.list');
    await env.ok('undo', { steps: 2 });
    expect((await env.ok('scripts.get', { id: 'my-logo' })).code).toBe('document.title = 1');
    await env.ok('revisions.revert', { id: revisions[2].id });
    expect((await env.ok('fonts.list')).fonts.some((f: any) => f.id === 'brand-sans')).toBe(false);
  });
});
