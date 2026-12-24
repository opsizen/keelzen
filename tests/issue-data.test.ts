// Beside the sentences for agents an answer names what it is about as data, so that a screen can say it in the language of its reader and lead there.
import { afterEach, expect, it } from 'vitest';
import { newSection } from '../src/core/starter.js';
import { hero, makeEnv, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

it('validate names the menu, the item, the page and the section', async () => {
  env = await makeEnv();
  await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Shoes') });
  await env.ok('sections.create', { id: 'home-2', page: 'home', html: newSection });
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

it('a refusal names who has it, what kind of film it is and which rule an input broke', async () => {
  env = await makeEnv();
  await env.ok('blog.setup', { categories: [{ en: 'News' }] });
  await env.ok('entries.create', { type: 'article', title: 'Open again', fields: { body: '<p>x</p>', categories: ['news'] } });
  expect((await env.run('entries.delete', { id: 'category-news' })).error.data).toMatchObject({ title: 'News', total: 1, users: [{ title: 'Open again', type: 'article' }] });
  const mov = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypqt  '), Buffer.alloc(40)]).toString('base64');
  expect((await env.run('media.upload', { path: 'a.mp4', data: mov })).error).toMatchObject({ code: 'unsupported_type', data: { film: true } });
  expect((await env.run('pages.create', { title: 'x'.repeat(5000) })).error.data[0]).toMatchObject({ field: 'title', code: 'too_big', max: expect.any(Number) });
});
