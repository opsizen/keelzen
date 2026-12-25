// Beside the sentences for agents an answer names what it is about as data, so that a screen can say it in the language of its reader and lead there.
import { afterEach, expect, it } from 'vitest';
import { newSection } from '../src/core/starter.js';
import { hero, makeEnv, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

it('validate names the menu, the item, the page and the section', async () => {
  env = await makeEnv();
  await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Shoes') });
  await env.ok('sections.create', { id: 'home-2', page: 'home', html: newSection('en') });
  await env.ok('sections.create', { id: 'home-3', page: 'home', html: '<section class="kz-section"><div class="kz-container"><a href="/gone">Gone</a></div></section>' });
  const about = await env.ok('pages.create', { title: 'About', slug: 'about' });
  await env.ok('menus.set', { name: 'main', items: [{ label: 'About us', href: '/about' }] });
  await env.ok('pages.delete', { id: about.id });
  const v = await env.ok('validate');
  const { title } = await env.ok('pages.get', { id: 'home' });
  const at = { kind: 'page', id: 'home', title, locale: 'en' };
  expect(v.errors.map((x: any) => x.data)).toEqual(expect.arrayContaining([
    { at: { kind: 'menu', id: 'main', locale: 'en' }, to: '/about', label: 'About us' },
    { at: { ...at, section: 'home-3', nr: 3 }, to: '/gone', label: 'Gone' },
  ]));
  expect(v.warnings.filter((x: any) => x.code === 'sample_text').map((x: any) => x.data)).toEqual(['New section', 'Write the content here.'].map((text) => ({ at: { ...at, section: 'home-2', nr: 2 }, text })));
});

it('a language that is off stops nothing: what is stored in it is not checked, comes back with it, and its menu can be deleted', async () => {
  env = await makeEnv({ locales: ['en', 'nb'] });
  await env.ok('pages.create', { id: 'om', slug: 'om', locale: 'nb', title: 'Om oss' });
  await env.ok('sections.create', { id: 'om-1', page: 'om', html: newSection('en').replace('</h2>', '</h2><a href="/borte">Borte</a><kz-icon name="none"></kz-icon>') });
  await env.ok('menus.set', { name: 'main', locale: 'nb', items: [{ label: 'Kontakt', href: '/nb/kontakt' }] });
  await env.ok('redirects.set', { from: '/nb/gammel', to: '/nb/ny' });
  const about = async () => { const { errors, warnings } = await env!.ok('validate'); return [...errors, ...warnings].filter((x: any) => /nb|om\b|om-1/.test(`${x.where} ${x.message}`)).map((x: any) => `${x.code} ${x.where}`); };
  const all = await about();
  expect(all).toEqual(expect.arrayContaining(['broken_link menu:main:nb', 'broken_link page:om', 'icon_unknown section:om-1', 'redirect_target_missing redirect:/nb/gammel']));
  await env.ok('site.update', { patch: { locales: ['en'] }, formerLocales: { nb: 'hide' } });
  expect(await about()).toEqual([]);
  await env.ok('publish');
  expect((await env.get('/nb')).headers.get('location')).toBe('/');
  expect((await env.get('/')).status).toBe(200);
  await env.ok('site.update', { patch: { locales: ['en', 'nb'] } });
  expect(await about()).toEqual(all);
  await env.ok('site.update', { patch: { locales: ['en'] }, formerLocales: { nb: 'hide' } });
  expect(await env.ok('menus.delete', { name: 'main', locale: 'nb' })).toEqual({ deleted: 'main:nb' });
  expect((await env.run('menus.delete', { name: 'main', locale: 'nb' })).error.code).toBe('locale_not_enabled');
});

it('validate names links in the settings that lead nowhere, and the site can still be published', async () => {
  env = await makeEnv();
  const links = async (patch: object) => { await env!.ok('site.update', { patch }); return (await env!.ok('validate')).warnings.filter((x: any) => x.code === 'broken_link').map((x: any) => [x.where, x.data]); };
  const cta = { label: 'Contact', href: '/contact' }, to = { to: '/contact' };
  expect(await links({ header: { cta }, announcement: { text: 'Closed today', href: '/contact' }, dock: { enabled: true, cta }, business: { directionsUrl: '/contact' } }))
    .toEqual([['settings.header.cta', to], ['settings.dock.cta', to], ['settings.announcement', to], ['settings.business.directionsUrl', to]]);
  expect((await env.ok('validate')).errors).toEqual([]);
  await env.ok('publish');
  // What nobody sees leads nobody astray, and an address on the web is not checked.
  expect(await links({ announcement: { until: '2020-01-01T00:00:00Z' }, dock: { enabled: false }, business: { directionsUrl: 'https://example.com' } })).toEqual([['settings.header.cta', to]]);
  await env.ok('pages.create', { slug: 'contact', title: 'Contact' });
  expect(await links({ announcement: { until: null }, dock: { enabled: true } })).toEqual([]);
});

it('validate names a button whose text is in no language of the site', async () => {
  env = await makeEnv();
  const found = async (patch: object) => { await env!.ok('site.update', { patch }); const { warnings, errors } = await env!.ok('validate'); return [...warnings, ...errors].filter((x: any) => x.code === 'button_language').map((x: any) => [x.where, x.data.text]); };
  const cta = { label: { nb: 'Bestill' }, href: '/' };
  expect(await found({ header: { cta }, dock: { enabled: true, cta } })).toEqual([['settings.header.cta', 'Bestill'], ['settings.dock.cta', 'Bestill']]);
  expect(await found({ header: { cta: { label: { 'en-GB': 'Book' } } }, dock: { enabled: false } })).toEqual([]);
  // Without any text there is no button by choice.
  expect(await found({ header: { cta: { label: '' } } })).toEqual([]);
});

it('a refusal names who has it, what kind of film it is and which rule an input broke', async () => {
  env = await makeEnv();
  await env.ok('blog.setup', { categories: [{ en: 'News' }] });
  await env.ok('entries.create', { type: 'article', title: 'Open again', fields: { body: '<p>x</p>', categories: ['news'] } });
  expect((await env.run('entries.delete', { id: 'category-news' })).error.data).toMatchObject({ title: 'News', total: 1, users: [{ title: 'Open again', type: 'article' }] });
  const mov = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypqt  '), Buffer.alloc(40)]).toString('base64');
  expect((await env.run('media.upload', { path: 'a.mp4', data: mov })).error).toMatchObject({ code: 'unsupported_type', data: { film: true } });
  expect((await env.run('pages.create', { title: 'x'.repeat(5000) })).error.data[0]).toMatchObject({ field: 'title', code: 'too_big', max: expect.any(Number) });
});
