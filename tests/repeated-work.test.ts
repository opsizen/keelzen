// Work that is done once: the addresses of the draft, the list of what a publish would change, and the check of the whole website are kept until
// somebody writes something, whoever it is, and the website goes on answering while the check runs.
import crypto from 'node:crypto';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NodeSqlite } from '../src/adapters/node/sqlite.js';
import { createNodePlatform } from '../src/adapters/node/platform.js';
import { execute } from '../src/commands/index.js';
import { createSite } from '../src/commands/site.js';
import { KzError } from '../src/core/errors.js';
import type { Entry } from '../src/core/schema.js';
import { sha256Hex } from '../src/core/sha256.js';
import { entryFromRow, Site } from '../src/core/site.js';
import { buildUrlTable, UrlTable } from '../src/core/urls.js';
import { otherwise } from '../src/core/used-on.js';
import { sameJson, stableJson } from '../src/core/util.js';
import { ADMIN, hero, makeEnv, type Env } from './helpers.js';

let env: Env;
const cleaners: (() => void)[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const c of cleaners.splice(0).reverse()) c(); });
const start = async (pages = 0, now?: () => Date) => {
  env = await makeEnv({ now });
  cleaners.push(env.close);
  for (let i = 0; i < pages; i++) {
    await env.ok('sections.create', { id: `part-${i}`, html: hero(`part-${i}`, `Part ${i}`, `<p><a href="/page-${(i + 1) % pages}">Next</a></p>`) });
    await env.ok('pages.create', { id: `page-${i}`, title: `Page ${i}`, slug: `page-${i}`, sections: [`part-${i}`] });
  }
  return env.platform.site('demo');
};
const places = async () => {
  await env.ok('types.set', { id: 'place', def: { name: 'Place', url: '/places/{slug}', fields: [{ name: 'text', label: 'Text', type: 'richtext' }] } });
  for (let i = 0; i < 12; i++) await env.ok('entries.create', { type: 'place', id: `place-${i}`, title: `Place ${i}`, order: i % 3, status: i % 4 ? 'published' : 'draft', fields: { text: `<p>Text ${i}</p>` } });
};
/** Another process with the same data folder, as the command line is one beside the server. */
const other = async () => {
  const { platform, runner } = await createNodePlatform({ dataDir: env.dir, images: 'none', quiet: true });
  cleaners.push(() => { runner.stopAll(); platform.closeAll(); platform.ports.instanceDb.close(); });
  return async (cmd: string, input: unknown) => { const r = await execute({ platform, actor: ADMIN, siteSlug: 'demo' }, cmd, input); if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.data as any; };
};

describe('reading an entry, a page or a list', () => {
  it('reads the draft of the whole website for none of them, and not where each page stands either, when that is known', async () => {
    await start();
    await places();
    const draft = vi.spyOn(Site.prototype, 'loadDraft'), outlines = vi.spyOn(Site.prototype, 'outlines');
    const { results } = await env.ok('batch', { ops: [
      ...Array.from({ length: 12 }, (_, i) => ({ cmd: 'entries.get', input: { id: `place-${i}` } })),
      { cmd: 'entries.list', input: { type: 'place' } }, { cmd: 'pages.get', input: { id: 'home' } }, { cmd: 'media.list', input: {} },
    ] });
    expect(results.map((r: any) => r.ok)).not.toContain(false);
    expect(results.slice(0, 12).map((r: any) => r.data.path)).toEqual(Array.from({ length: 12 }, (_, i) => `/places/place-${i}`));
    expect([draft.mock.calls.length, outlines.mock.calls.length]).toEqual([0, 0]);
  });

  it('tells the address of now after every kind of write', async () => {
    const site = await start(1);
    await places();
    const at = async () => [(await env.ok('entries.get', { id: 'place-1' })).path, (await env.ok('pages.get', { id: 'page-0' })).path, (await env.ok('entries.list', { type: 'place', limit: 1000 })).entries.find((e: any) => e.id === 'place-1').path];
    expect(await at()).toEqual(['/places/place-1', '/page-0', '/places/place-1']);
    await env.ok('entries.update', { id: 'place-1', slug: 'one' });
    expect(await at()).toEqual(['/places/one', '/page-0', '/places/one']);
    await env.ok('types.set', { id: 'place', def: { name: 'Place', url: '/where/{slug}', fields: [] } });
    expect(await at()).toEqual(['/where/one', '/page-0', '/where/one']);
    await (await other())('pages.update', { id: 'page-0', slug: 'beside' });
    expect(await at()).toEqual(['/where/one', '/beside', '/where/one']);
    // What a change made that was taken back: the same number of writes later the table is another one.
    const change = (slug: string) => site.putPage('test', { ...site.page('page-0')!, slug });
    expect(() => site.db.transaction(() => { change('never'); expect(site.addresses().pathOf('page', 'page-0')).toBe('/never'); throw new Error('no'); })).toThrow('no');
    expect(site.addresses().pathOf('page', 'page-0')).toBe('/beside');
    change('again');
    expect(await at()).toEqual(['/where/one', '/again', '/where/one']);
  });

  it('gives the pages of a list as they are in the whole one', async () => {
    const site = await start();
    await places();
    for (const which of [{}, { status: 'draft' }, { status: 'published' }, { locale: 'en' }, { locale: 'fr' }, { q: 'place 1' }] as { status?: string; locale?: string; q?: string }[]) {
      const all = site.entries('place').filter((e) => (!which.status || e.status === which.status) && (!which.locale || e.locale === which.locale) && (!which.q || e.title.toLowerCase().includes(which.q))).map((e) => e.id);
      const got: string[] = [];
      for (let offset: number | null = 0; offset !== null;) {
        const r: any = await env.ok('entries.list', { type: 'place', limit: 5, offset, ...which });
        got.push(...r.entries.map((e: any) => e.id));
        expect([r.total, r.offset, r.limit]).toEqual([all.length, offset, 5]);
        offset = r.next;
      }
      expect(got).toEqual(all);
    }
  });
});

describe('the entries, which stay in memory,', () => {
  /** Always the same numbers below `n`, one after the other. */
  const dice = (seed: number) => (n: number) => Math.floor((seed = (seed * 48271) % 2147483647) / 2147483647 * n);
  const entry = (id: string, more: Partial<Entry> = {}): Entry => ({ id, type: 'place', locale: 'en', slug: id, title: id, group: id, status: 'published', fields: {}, sections: [], seo: {}, order: 0, updatedAt: '2027-03-01T10:00:00.000Z', ...more });
  /** Whether a website reads all of its entries from the file for what is done here. */
  const readsAll = (site: Site) => { const read = vi.spyOn(site.db, 'all'); return (work: () => unknown) => { read.mockClear(); work(); return read.mock.calls.some(([sql]) => sql.startsWith('SELECT * FROM entries ORDER')); }; };

  it.each([1, 2, 3, 4, 5])('are those of the file after whatever was written, taken back or written by another process (%i)', async (seed) => {
    const site = await start(1), any = dice(seed), beside = new Site('demo', new NodeSqlite(path.join(env.dir, 'sites', 'demo', 'site.db'))), whole = readsAll(site);
    cleaners.push(() => beside.close());
    await places();
    const one = () => `place-${any(16)}`, now = (id: string, more: Partial<Entry> = {}, of = site) => entry(id, { ...of.entry(id), ...more });
    let fromFile = 0, times = 0;
    const same = () => {
      const all = site.db.all<any>('select * from entries order by type, locale, ord, title').map(entryFromRow), outlines = all.map(({ date: _, ...e }) => ({ ...e, fields: {} }));
      const table = buildUrlTable({ settings: site.settings(), types: site.types(), pages: site.pages(), entries: outlines }, { drafts: true });
      times++;
      if (any(2)) expect(site.outlines()).toEqual(outlines);
      if (whole(() => expect(site.entries()).toEqual(all))) fromFile++;
      expect(site.entries('place')).toEqual(all.filter((e) => e.type === 'place'));
      expect(site.outlines('place')).toEqual(outlines.filter((e) => e.type === 'place'));
      for (const part of ['byPath', 'byKey', 'byGroup'] as const) expect([...site.addresses()[part]]).toEqual([...table[part]]);
    };
    const writes = [
      () => site.putEntry('test', now(one(), { fields: { text: `<p>Text ${any(1e6)}</p>` } })),
      () => site.putEntry('test', now(one(), { title: `Place ${any(5)}`, order: any(3), status: any(2) ? 'draft' : 'published', sections: any(2) ? [] : ['home-hero'], seo: { title: `T${any(9)}` }, ...(any(2) ? { date: '2027-01-01' } : {}) })),
      () => site.putEntry('test', now(one(), { type: any(2) ? 'place' : 'other', slug: `slug-${any(40)}` })),
      () => { const [a, b] = [now(one()), now(one())]; site.putEntries('test', a.id === b.id ? [a] : [{ ...a, slug: b.slug }, { ...b, slug: a.slug }]); },
      () => site.deleteEntry('test', one()),
      () => site.putType('test', 'place', { ...site.types().get('place')!, url: any(2) ? '/places/{slug}' : '/where/{slug}' }),
      () => site.putPage('test', { ...site.page('page-0')!, slug: `page-${any(3)}` }),
      () => { site.db.run('UPDATE entries SET title=? WHERE id=?', `Another way ${any(9)}`, one()); },
    ];
    /** Or nothing: two records never have the same address. */
    const tried = (work: () => unknown) => { try { work(); } catch (e) { if (!(e instanceof KzError)) throw e; } }, write = (n = writes.length) => tried(writes[any(n)]!);
    for (let i = 0; i < 120; i++) {
      const what = any(12);
      if (what === 0) expect(() => site.db.transaction(() => { for (let n = any(4); n >= 0; n--) write(); if (any(2)) same(); write(); throw new Error('no'); })).toThrow('no');
      else if (what === 1) site.db.transaction(() => { write(); expect(() => site.db.transaction(() => { write(); throw new Error('no'); })).toThrow('no'); });
      else if (what === 2) tried(() => beside.putEntry('test', now(one(), { fields: { text: `<p>Beside ${i}</p>` } }, beside)));
      else write(any(4) ? 7 : 8);
      if (any(3)) same();
    }
    same();
    // It would be right, and no use, to read them all each time.
    expect(times).toBeGreaterThan(60);
    expect(fromFile).toBeLessThan(times / 2);
  });

  it('are copies for whoever asks: nothing that is done with them is there for the next one', async () => {
    const site = await start();
    await places();
    const was = structuredClone(site.entries());
    for (const read of [() => site.entries(), () => site.entries('place'), () => site.outlines()]) {
      for (const e of read() as Entry[]) { e.title = 'x'; e.sections.push('x'); e.fields.text = 'x'; e.seo.title = 'x'; }
      expect(site.entries()).toEqual(was);
    }
  });

  it('are at most so many letters for all websites together, and the one that nobody has asked for the longest gives way', async () => {
    await start();
    const sites = ['one', 'two', 'three'].map((slug) => createSite(env.platform, 'test', { slug, name: slug })), text = (letters: number) => ({ fields: { text: 'x'.repeat(letters) } });
    for (const site of sites) { Object.defineProperty(site.db, 'keeps', { value: 2500 }); site.putEntry('test', entry('a', text(1000))); }
    const reads = sites.map(readsAll), fromFile = (i: number) => reads[i]!(() => sites[i]!.entries());
    expect([0, 0, 1, 1, 0, 2, 0, 1, 1, 0].map(fromFile)).toEqual([true, false, true, false, false, true, false, true, false, false]);
    // Whoever is closed leaves the room to the others.
    env.platform.close('one');
    expect([2, 1, 2].map(fromFile)).toEqual([true, false, false]);
    // One that grows while it is there takes the room that it needs now, and one that needs more than there is has none.
    sites[1]!.putEntry('test', entry('a', text(2000)));
    expect([1, 2, 1].map(fromFile)).toEqual([false, true, true]);
    sites[2]!.putEntry('test', entry('b', text(3000)));
    expect([2, 2].map(fromFile)).toEqual([true, true]);
  });
});

it('what a change takes from others is found the quick way as the long way, where only words change', async () => {
  const site = await start(3);
  await places();
  await env.ok('sections.create', { id: 'both', html: hero('both', 'Both', '<p><a href="/places/place-1">Place</a> <a href="/nowhere">Nowhere</a></p>') });
  for (const id of ['page-0', 'page-1']) await env.ok('pages.update', { id, sections: ['both', `part-${id.slice(-1)}`] });
  const was = site.loadDraft(), only = { path: 'nobody-names-this.jpg' } as never;
  const changes: [string, unknown][] = [
    ['entries.update', { id: 'place-1', fields: { text: '<p>Other words with <a href="/page-1">a link</a></p>' } }], ['sections.update', { id: 'part-0', html: hero('part-0', 'Other words') }],
    ['pages.update', { id: 'page-0', sections: ['part-0'] }], ['sections.update', { id: 'both', html: hero('both', 'Both').replace('<section ', '<section hidden ') }], ['sections.delete', { id: 'part-1' }],
  ];
  const kinds: number[] = [];
  for (const [cmd, input] of changes) {
    await env.ok(cmd, input);
    const is = site.loadDraft(), quick = otherwise(was, is);
    // A file that is there no more is reason enough to look through everything.
    expect(quick).toEqual(otherwise({ ...was, media: new Map([...was.media, ['nobody-names-this.jpg', only]]) }, is));
    kinds.push(quick.length);
  }
  expect(kinds[0]).toBe(0);
  expect(Math.max(...kinds)).toBeGreaterThan(1);
  await env.ok('pages.update', { id: 'page-1', status: 'draft' });
  expect(otherwise(was, site.loadDraft()).map((x) => x.id)).toContain('place-1');
});

describe('the check of the website', () => {
  it.each([['validate', {}], ['publish', { force: true }], ['batch', { ops: [{ cmd: 'publish', input: { force: true } }] }]])('lets visitors have their pages while %s runs', async (cmd, input) => {
    await start(30);
    await env.ok('publish', { force: true });
    await env.ok('pages.update', { id: 'page-1', title: 'Another title' });
    let done = false, answered = 0;
    const all = env.ok(cmd, input).finally(() => { done = true; });
    while (!done) {
      expect((await env.get('/page-2')).status).toBe(200);
      await new Promise((go) => setTimeout(go));
      if (!done) answered++;
    }
    expect(answered).toBeGreaterThan(5);
    await all;
  });

  it('before a publish keeps nobody from saving, and what was saved meanwhile is checked too', async () => {
    await start(30);
    const ended: string[] = [], note = async (cmd: string, input: unknown) => { const r = await env.run(cmd, input); ended.push(cmd); return r; };
    const [published] = await Promise.all([note('publish', {}), note('pages.update', { id: 'page-1', status: 'draft' })]);
    expect(ended).toEqual(['pages.update', 'publish']);
    expect(published).toMatchObject({ ok: false, error: { code: 'publish_blocked', data: { errors: [{ code: 'broken_link', data: { to: '/page-1' } }] } } });
  });

  it('is made once for everybody, until something is saved or an hour is over', async () => {
    let now = '2027-03-01T10:59:59Z';
    await start(3, () => new Date(now));
    const rendered = vi.spyOn(UrlTable.prototype, 'href'), pages = () => { const n = rendered.mock.calls.length; rendered.mockClear(); return n; };
    const [first, second] = await Promise.all([env.ok('validate', {}), env.ok('validate', {})]);
    expect(second).toEqual(first);
    const once = pages();
    expect(once).toBeGreaterThan(0);
    // Neither who asks again nor the publish does it over, and it holds for the version that is live then.
    now = '2027-03-01T11:00:01Z';
    expect(await env.ok('validate', {})).toEqual(first);
    expect((await env.ok('publish', { force: true })).warnings).toBe(first.warnings.length);
    expect(await env.ok('validate', {})).toEqual(first);
    expect(pages()).toBe(0);
    now = '2027-03-01T12:00:00Z';
    await env.ok('validate', {});
    expect(pages()).toBe(once);
    await env.ok('pages.update', { id: 'page-1', title: 'Another title' });
    await env.ok('publish', { force: true });
    expect(pages()).toBeGreaterThanOrEqual(once);
  });

  it('is never that of a draft from before', async () => {
    const site = await start(3), beside = await other();
    const broken = async () => (await env.ok('validate', {})).errors.filter((x: any) => x.code === 'broken_link').map((x: any) => x.data.to);
    expect(await broken()).toEqual([]);
    // The page with the link is the same as before, letter for letter.
    await env.ok('pages.update', { id: 'page-1', status: 'draft' });
    expect(await broken()).toEqual(['/page-1']);
    await beside('pages.update', { id: 'page-1', status: 'published' });
    expect(await broken()).toEqual([]);
    // Another process saves after the check and before the publish, which looks at the draft that it takes.
    const taken = vi.spyOn(site.db, 'transaction').mockImplementationOnce((fn) => { taken.mockRestore(); file.run("UPDATE pages SET status='draft' WHERE id='page-2'"); file.run("INSERT INTO revisions(at, actor, entity, entity_id) VALUES('2027-01-01', 'other', 'page', 'page-2')"); return site.db.transaction(fn); });
    const file = new NodeSqlite(path.join(env.dir, 'sites', 'demo', 'site.db'));
    cleaners.push(() => file.close());
    expect(await env.run('publish', {})).toMatchObject({ ok: false, error: { code: 'publish_blocked', data: { errors: [{ code: 'broken_link', data: { to: '/page-2' } }] } } });
  });

  it('is not that for another live version, from whose addresses the moved pages lead on', async () => {
    await start(2);
    const move = (slug: string) => env.ok('pages.update', { id: 'page-1', slug }), errors = async () => (await env.ok('validate', {})).errors.map((x: any) => x.data.to);
    await env.ok('redirects.set', { from: '/page-1', to: '/' });
    await env.ok('publish', {});
    await env.ok('redirects.delete', { from: '/page-1' });
    await move('second');
    await env.ok('sections.update', { id: 'part-0', html: hero('part-0', 'Part 0', '<p><a href="/second">Next</a></p>') });
    await env.ok('publish', {});
    await move('third');
    expect(await errors()).toEqual([]);
    await env.ok('rollback', { snapshot: 1 });
    expect(await errors()).toEqual(['/second']);
  });

  it('keeps out of the way of whoever saves meanwhile, and goes on when nobody asks for the next one', async () => {
    await start(30);
    const rendered = vi.spyOn(UrlTable.prototype, 'href'), wait = (ms: number) => new Promise((go) => setTimeout(go, ms));
    let done = false;
    const early = env.ok('validate', {}).finally(() => { done = true; });
    while (!rendered.mock.calls.length) await wait(0);
    await env.ok('pages.update', { id: 'page-1', status: 'draft' });
    await wait(30);
    const pages = rendered.mock.calls.length;
    await wait(300);
    expect([rendered.mock.calls.length, done]).toEqual([pages, false]);
    expect((await early).errors).toEqual([]);
    expect(rendered.mock.calls.length).toBeGreaterThan(pages);
    // The website is closed under it, as when somebody deletes it: whoever waits hears what was found.
    rendered.mockClear();
    const last = env.ok('validate', {});
    while (!rendered.mock.calls.length) await wait(0);
    env.platform.close('demo');
    expect((await last).errors).toMatchObject([{ code: 'broken_link', data: { to: '/page-1' } }]);
  });

  it('that a save overtakes is made for the draft that is there then', async () => {
    await start(20);
    const early = env.ok('validate', {});
    await env.ok('pages.update', { id: 'page-1', status: 'draft' });
    const late = env.ok('validate', {});
    expect((await early).errors.map((x: any) => x.code)).toEqual(['broken_link']);
    expect(await late).toEqual(await early);
  });
});

it('the list of what a publish changes is made anew after a save', async () => {
  await start(1);
  await env.ok('publish', { force: true });
  const beside = await other(), changed = async () => { const p = await env.ok('publish.pending', {}); return [...p.added, ...p.changed, ...p.removed].map((x: any) => x.id); };
  expect(await changed()).toEqual([]);
  await env.ok('pages.update', { id: 'page-0', title: 'One' });
  expect(await changed()).toEqual(['page-0']);
  await beside('pages.update', { id: 'home', title: 'Two' });
  expect((await changed()).sort()).toEqual(['home', 'page-0']);
});

it('the quick comparison of two records takes none for the other', () => {
  const values = [null, undefined, 0, '0', '', false, [], {}, [1], [1, 2], [2, 1], [[1], 2], { a: 1 }, { a: undefined }, { a: null }, { a: 1, b: undefined }, { b: undefined, a: 1 }, { a: 1, b: 2 }, { b: 2, a: 1 }, { a: { b: [1, { c: 'x' }] } }, { a: { b: [1, { c: 'y' }] } }, { a: { b: [1] } }, { 0: 1 }];
  for (const a of values) for (const b of values) if (sameJson(a, b)) expect(stableJson(a)).toBe(stableJson(b));
  for (const v of values) expect(sameJson(v, structuredClone(v))).toBe(true);
  expect([sameJson({ a: 1, b: undefined }, { a: 1 }), sameJson({ a: 1 }, { b: undefined, a: 1 }), sameJson({ a: 1, b: 2 }, { b: 2, a: 1 })]).toEqual([true, true, true]);
});

it('the synchronous SHA-256 is the one of everybody', () => {
  for (const n of [0, 1, 3, 55, 56, 63, 64, 65, 119, 120, 1000, 4097]) { const text = 'é€x'.repeat(n).slice(0, n); expect(sha256Hex(text)).toBe(crypto.createHash('sha256').update(text).digest('hex')); }
});
