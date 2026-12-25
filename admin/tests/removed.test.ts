// Undo in the list of what is not live, against the server itself: which revisions it takes back, and what waits after that.
import { afterEach, describe, expect, it } from 'vitest';
import en from '../src/i18n/en.json';
import nb from '../src/i18n/nb.json';
import { changesOf, isAbout, madeBy, sayTold, tell } from '../src/lib/log';
import { namedTypes, partKey, partName } from '../src/lib/own';
import { nameOf } from '../src/lib/sections';
import { sectionTexts } from '../src/lib/sectionText';

/** The helpers of the server's tests, by a pattern that the type check does not follow: the admin is also built where those tests are not. */
const [helpers] = Object.values(import.meta.glob<{ makeEnv: (o: { now: () => Date; locales?: string[] }) => Promise<Env> }>('../../tests/helpers.ts'));
const { makeEnv } = await helpers!();
interface Env { ok: (name: string, input?: object) => Promise<any>; platform: { site: (slug: string) => any }; close: () => void }

let env: Env;
afterEach(() => env?.close());
/** Its clock moves with each change: what happens in the same millisecond as the publish counts as published. */
const start = (o: { locales?: string[] } = {}) => { let clock = Date.now(); return makeEnv({ ...o, now: () => new Date(clock += 5) }); };
const site = () => env.platform.site('demo');

describe('undo in the list', () => {
  /** What waits, as the panel shows it, and its Undo. */
  const list = async () => {
    const [pending, { revisions }, { snapshots }] = [await env.ok('publish.pending'), await env.ok('revisions.list', { since: 'live', withBodies: true, limit: 200 }), await env.ok('history.list')];
    return changesOf(pending, revisions, snapshots.find((x: any) => x.published)?.createdAt);
  };
  const lines = async () => (await list()).map((c) => `${c.act} ${c.key}`).sort();
  const words = (id: string, w = id) => `<section data-kz-section="${id}" class="kz-section"><h2>${w}</h2></section>`;
  const undo = async (key: string) => { const [id, ...more] = (await list()).find((c) => c.key === key)!.undo!; const r = await env.ok('revisions.revert', { id, with: more, force: true, keepSections: true }); return [r.revision, ...(r.with ?? []).map((x: any) => x.revision)]; };

  it('says for a price that was switched off, a page or an article that is a draft again, and all of them back, another word than for deleted and new', async () => {
    env = await start();
    await env.ok('types.set', { id: 'price', def: { name: 'Prices', fields: [] } });
    await env.ok('blog.setup');
    const make = async (id: string, type: string) => (await env.ok('entries.create', { type, title: id, ...(type === 'article' ? { fields: { body: '<p>Text</p>' } } : {}) })).id;
    const [gel, dip, wax] = [await make('Gel', 'price'), await make('Dip', 'price'), await make('Wax', 'price')], [news, old] = [await make('News', 'article'), await make('Old', 'article')];
    for (const id of ['team', 'jobs']) await env.ok('pages.create', { id, slug: id, title: id });
    const said = (x: any) => sayTold((k, v) => { const text = (en as Record<string, string>)[k] ?? (en as Record<string, string>)[`${k}.${v?.n === 1 ? 'one' : 'other'}`]!; return text.replace(/\{(\w+)\}/g, (_, w) => String(v?.[w])); }, x);
    /** What the panel and Home say of what waits; what Home and the history say of it when they look at the saves alone. */
    const words = async () => {
      const { revisions } = await env.ok('revisions.list', { since: 'live', withBodies: true, limit: 200 }), types = [...site().types()].map(([id, x]: any) => ({ id, ...x }));
      const [pending, { snapshots }] = [await env.ok('publish.pending'), await env.ok('history.list')], at = snapshots.find((x: any) => x.published).createdAt;
      return [changesOf(pending, revisions, at, types), changesOf(madeBy(revisions), revisions, undefined, types)].map((list) => tell(list).map(said).sort());
    };
    const status = async (to: string) => { for (const id of [gel, dip, news]) await env.ok('entries.update', { id, status: to }); await env.ok('pages.update', { id: 'team', status: to }); };
    await env.ok('publish');
    await status('draft');
    for (const id of [wax, old]) await env.ok('entries.delete', { id });
    await env.ok('pages.delete', { id: 'jobs' });
    const off = ['2 entries in Prices no longer shown', '“News” no longer shown', '“team” no longer shown', 'Removed “Old”', 'Removed “Wax”', 'Removed “jobs”'].sort();
    expect(await words()).toEqual([off, off]);
    await env.ok('publish');
    await status('published');
    await make('Nail art', 'price');
    const on = ['2 entries in Prices now shown', '“News” now shown', '“team” now shown', 'Added “Nail art”'].sort();
    expect(await words()).toEqual([on, on]);
    // Switched off and deleted after that: it is gone.
    await env.ok('publish');
    await env.ok('entries.update', { id: gel, status: 'draft' });
    await env.ok('entries.delete', { id: gel });
    expect(await words()).toEqual([['Removed “Gel”'], ['Removed “Gel”']]);
  });

  it('brings back what was removed as it was just before, and what was not live then is a change of its own', async () => {
    env = await start();
    await env.ok('pages.create', { id: 'team', slug: 'team', title: 'Team' });
    for (const id of ['a', 'b', 'c']) await env.ok('sections.create', { id, page: 'team', html: words(id) });
    await env.ok('blog.setup');
    const { id: entry } = await env.ok('entries.create', { type: 'article', title: 'Old', fields: { body: '<p>Text</p>' } });
    await env.ok('menus.set', { name: 'side', items: [{ label: 'Old', href: '/team' }] });
    await env.ok('forms.set', { id: 'ask', fields: [{ name: 'name', label: 'Old' }] });
    const { path } = await env.ok('media.upload', { path: 'a.svg', data: btoa('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>'), alt: 'Old' });
    await env.ok('publish');
    // Everything gets new words that are not live, one section goes and one comes, and then all of it is deleted.
    await env.ok('pages.update', { id: 'team', title: 'Our team' });
    await env.ok('sections.update', { id: 'a', html: words('a', 'New') });
    await env.ok('sections.delete', { id: 'b' });
    await env.ok('sections.create', { id: 'new', page: 'team', html: words('new') });
    await env.ok('entries.update', { id: entry, title: 'New' });
    await env.ok('menus.set', { name: 'side', items: [{ label: 'New', href: '/team' }] });
    await env.ok('forms.set', { id: 'ask', fields: [{ name: 'name', label: 'New' }] });
    await env.ok('media.update', { path, alt: 'New' });
    const before = await lines();
    await env.ok('menus.delete', { name: 'side' });
    await env.ok('pages.delete', { id: 'team' });
    await env.ok('entries.delete', { id: entry });
    await env.ok('forms.delete', { id: 'ask' });
    await env.ok('media.delete', { path });
    const keys = ['page:team', `entry:${entry}`, 'menu:side:en', 'form:ask', `media:${path}`], gone = keys.map((k) => `removed ${k}`).sort();
    expect(await lines()).toEqual(gone);
    const by = await undo('page:team');
    for (const k of keys.slice(1)) await undo(k);
    expect([site().page('team'), site().section('a'), site().entry(entry)!.title]).toEqual([expect.objectContaining({ title: 'Our team', sections: ['a', 'c', 'new'] }), words('a', 'New'), 'New']);
    expect(JSON.stringify([site().menus().get('side:en'), site().forms().get('ask'), site().media(path)])).not.toContain('Old');
    expect(await lines()).toEqual(before);
    // Put back, the page is gone with everything that came with it; and each line leads back to what is live.
    await env.ok('revisions.revert', { id: by[0], with: by.slice(1), keepSections: true });
    expect([site().page('team'), site().section('new'), (await lines()).filter((x) => x.startsWith('removed'))]).toEqual([undefined, undefined, ['removed page:team']]);
    for (let n = 0; n < 20 && (await list())[0]; n++) await undo((await list())[0]!.key);
    expect(await lines()).toEqual([]);
  });

  it('a page that was made a draft goes live again with the title that it had then', async () => {
    env = await start();
    await env.ok('pages.create', { id: 'team', slug: 'team', title: 'Team' });
    await env.ok('publish');
    await env.ok('pages.update', { id: 'team', title: 'Our team' });
    await env.ok('pages.update', { id: 'team', status: 'draft' });
    expect(await lines()).toEqual(['removed page:team']);
    await undo('page:team');
    expect([site().page('team'), await lines()]).toEqual([expect.objectContaining({ title: 'Our team', status: 'published' }), ['changed page:team']]);
  });

  it.each([['first line first', 0], ['last line first', -1]])('each line is gone with one undo, also when a section was made anew under its old name: %s', async (_, at) => {
    env = await start();
    for (const [page, ids] of [['team', ['a', 'b']], ['shop', []], ['old', ['c']]] as const) {
      await env.ok('pages.create', { id: page, slug: page, title: page, ...(page === 'old' ? { status: 'draft' } : {}) });
      for (const id of ids) await env.ok('sections.create', { id, page, html: words(id) });
    }
    await env.ok('publish');
    const live = JSON.stringify([['team', 'shop'].map((x) => site().page(x)!.sections), site().section('a'), site().section('b')]);
    // On its own page, on another one, and with the name that a section of a draft had.
    await env.ok('sections.delete', { id: 'a' });
    await env.ok('sections.create', { id: 'a', page: 'team', html: words('a', 'New') });
    await env.ok('sections.delete', { id: 'b' });
    await env.ok('sections.create', { id: 'b', page: 'shop', html: words('b', 'New') });
    await env.ok('pages.delete', { id: 'old' });
    await env.ok('sections.create', { id: 'c', page: 'shop', html: words('c', 'New') });
    for (let n = 0; n < 9 && (await list()).length; n++) await undo((await list()).at(at)!.key);
    expect([await lines(), JSON.stringify([['team', 'shop'].map((x) => site().page(x)!.sections), site().section('a'), site().section('b')])]).toEqual([[], live]);
  });

  it('what one command made is one line, with one undo for all of it and one way back, whatever the site already had', async () => {
    env = await start({ locales: ['en', 'nb'] });
    await env.ok('publish');
    const { created } = await env.ok('blog.setup', { categories: ['News'] });
    const [blog, ...more] = await list();
    expect([blog!.title, blog!.act, blog!.kind, blog!.needs, more]).toEqual(['Blog', 'added', 'page', 'design', []]);
    // What belongs to it still says on its own screen that it is not live. The sections of a new page were one with it before.
    expect(created.filter((x: string) => !isAbout(blog!, x.replace(' ', ':')))).toEqual([]);
    const parts = () => [[...site().types().keys()], [...site().components().keys()], site().pages().map((p: any) => p.id), site().entries().length];
    const all = parts(), by = await undo(blog!.key);
    expect([parts(), await lines()]).toEqual([[[], [], ['home', 'home-nb'], 0], []]);
    await env.ok('revisions.revert', { id: by[0], with: by.slice(1), keepSections: true });
    expect([parts(), (await list()).map((c) => c.title)]).toEqual([all, ['Blog']]);
    // The same when all of it goes from the live site.
    const { revisions } = await env.ok('revisions.list', { since: 'live', withBodies: true, limit: 200 });
    await env.ok('publish');
    const [id, ...rest] = revisions.filter((r: any) => r.step === revisions[0].step).map((r: any) => r.id);
    await env.ok('revisions.revert', { id, with: rest, force: true, keepSections: true });
    expect((await list()).map((c) => [c.act, c.title])).toEqual([['removed', 'Blog']]);
    await undo((await list())[0]!.key);
    expect([parts(), await lines()]).toEqual([all, []]);
    // Two commands are two lines.
    await env.ok('pages.create', { id: 'news', slug: 'news', title: 'News' });
    await env.ok('types.set', { id: 'team', def: { name: 'Team', fields: [] } });
    expect(await lines()).toEqual(['added page:news', 'added type:team']);
  });

  it('a section has one name, on its page and in the list that the search reads', async () => {
    env = await start();
    const inside = {
      heading: '<span>Since 1999</span><h2>Our<br>bakery &amp; <em>shop</em></h2>', words: '<svg><title>No</title></svg><p>We <b>open</b> daily</p>', long: `<h1>${'Bread '.repeat(20)}</h1>`,
      picture: '<h2></h2><img src="/media/a.jpg" alt="A shelf">', form: '<kz-form name="contact" title="Write to us"></kz-form>', hours: '<kz-slot name="hours"></kz-slot>',
    };
    for (const [id, html] of Object.entries(inside)) await env.ok('sections.create', { id, html: `<section data-kz-section="${id}" class="kz-section">${html}</section>` });
    const { sections } = await env.ok('sections.list'), titles = Object.fromEntries(sections.map((x: any) => [x.id, x.title]));
    expect(titles).toMatchObject({ heading: 'Our bakery & shop', words: 'We open daily', picture: 'A shelf', form: 'Write to us', hours: undefined });
    for (const id of Object.keys(inside)) expect(nameOf(sectionTexts((await env.ok('sections.get', { id })).html)), id).toBe(titles[id]);
  });

  it('every list and shared part that Keelzen makes has a name in the tables', async () => {
    env = await start();
    await env.ok('blog.setup');
    const names = [...[...site().types().values()].map((x: any) => x.name), ...[...site().components().values()].map((x: any) => x.description)];
    expect(names.length).toBe(9);
    expect(names.filter((x) => !(partKey(x) as string in en))).toEqual([]);
    expect(names.map((x) => partName((k) => (nb as Record<string, string>)[k]!, x))).toContain('Siden til en artikkel');
    const { types } = await env.ok('types.list'), own = { id: 'dish', name: 'Category', fields: [{ name: 'photo', label: 'Photo', type: 'image' as const }] };
    const shown = namedTypes((k) => (nb as Record<string, string>)[k] ?? `no ${k}`, [...types.map((x: any) => (x.id === 'author' ? { ...x, name: 'Our writers' } : x)), own]);
    expect(Object.fromEntries(shown.map((x) => [x.name, x.fields.map((f) => f.label)]))).toEqual({
      Artikler: ['Ingress', 'Hovedbilde', 'Tekst', 'Kategorier', 'Forfatter'], Kategorier: ['Beskrivelse', 'Overordnet kategori'], 'Our writers': ['Bilde', 'Kort om personen'], Category: ['Photo'],
    });
  });
});
