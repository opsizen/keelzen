// validate warns with sample_text while text that Keelzen or an example wrote is still on a live page, or a page is empty.
import { afterEach, describe, expect, it } from 'vitest';
import { getCommand } from '../src/commands/index.js';
import { EXAMPLES, newSection } from '../src/core/starter.js';
import { hero, makeEnv, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const found = async (e: Env): Promise<{ where: string; message: string }[]> => {
  const v = await e.ok('validate');
  expect(v.ok).toBe(true); // it warns, it does not block
  return v.warnings.filter((w: any) => w.code === 'sample_text');
};
const section = (inner: string) => `<section class="kz-section"><div class="kz-container">${inner}</div></section>`;

describe('sample_text', () => {
  it('is reported for the starter page of a new site in every language, until its text is replaced', async () => {
    env = await makeEnv({ locales: ['en', 'vi'] });
    expect(await found(env)).toEqual([
      expect.objectContaining({ where: 'section:home-hero', message: expect.stringContaining('"Welcome."') }),
      expect.objectContaining({ where: 'section:home-vi-hero' }),
    ]);
    await env.ok('sections.patch', { id: 'home-hero', ops: [{ op: 'setText', path: '0.1', text: 'Shoes that fit wide feet.' }] });
    await env.ok('sections.update', { id: 'home-vi-hero', html: hero('home-vi-hero', 'Giày cho bàn chân rộng') });
    expect(await found(env)).toEqual([]);
  });

  it('is reported for the section the admin inserts, for both of its texts', async () => {
    env = await makeEnv();
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Shoes') });
    await env.ok('sections.create', { id: 'home-2', page: 'home', html: newSection('en') });
    expect((await found(env)).map((w) => [w.where, /"(.*)"/.exec(w.message)![1]])).toEqual([['section:home-2', 'New section'], ['section:home-2', 'Write the content here.']]);
    await env.ok('sections.patch', { id: 'home-2', ops: [{ op: 'setText', path: '0.0', text: 'Repairs' }, { op: 'setText', path: '0.1', text: 'We resole boots.' }] });
    expect(await found(env)).toEqual([]);
  });

  it('is in the language of the page, English where Keelzen does not speak it, and known in each', async () => {
    const texts: Record<string, [string, string, string]> = {
      nb: ['Velkommen.', 'Ny seksjon', 'Skriv innholdet her.'], 'de-CH': ['Willkommen.', 'Neuer Abschnitt', 'Schreiben Sie hier Ihren Text.'],
      ja: ['ようこそ。', '新しいセクション', 'ここに文章を入力してください。'], 'pt-BR': ['Welcome.', 'New section', 'Write the content here.'],
    };
    env = await makeEnv({ locales: Object.keys(texts) });
    for (const L of Object.keys(texts)) await env.ok('sections.create', { page: L === 'nb' ? 'home' : `home-${L.toLowerCase()}`, html: newSection(L) });
    expect((await found(env)).map((w) => /"(.*)"/.exec(w.message)![1]).sort()).toEqual(Object.values(texts).flat().sort());
  });

  it('knows the starter words from the same words in a sentence', async () => {
    env = await makeEnv();
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Shoes', '<p>Dogs are always Welcome. New section of the shop: kids.</p>') });
    expect(await found(env)).toEqual([]);
  });

  it('is reported for lorem ipsum and for names from the examples, wherever they show', async () => {
    env = await makeEnv();
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Shoes', '<p>Lorem <b>ipsum</b> dolor sit amet.</p>') });
    await env.ok('pages.create', { slug: 'about', title: 'About', seo: { description: `The people of ${EXAMPLES.dental.name}.` } });
    await env.ok('sections.create', { page: 'about', html: section('<h1>About</h1>') });
    await env.ok('site.update', { patch: { footer: { text: `Part of ${EXAMPLES.repair.name}` } } });
    await env.ok('blog.setup', getCommand('blog.setup')!.example);
    await env.ok('entries.create', { type: 'article', title: 'A first text', fields: { body: '<p>Text.</p>', author: 'robin-example' } });
    const at = (await found(env)).map((w) => `${w.where} ${/"(.*)"/.exec(w.message)![1]}`);
    expect(at).toContain('section:home-hero Lorem ipsum');
    expect(at).toContain(`page:about ${EXAMPLES.dental.word}`);
    expect(at.filter((x) => x.startsWith('settings'))).toEqual([`settings ${EXAMPLES.repair.word}`]); // once, not on every page
    expect(at).toContain('entry:article-a-first-text Robin Example');
  });

  it('is reported for the examples of the commands when somebody sends them as they are', async () => {
    env = await makeEnv();
    await env.ok('pages.create', { slug: 'contact', title: 'Contact' }); // the example section links to it
    const hit =async (cmd: string) => {
      await env!.ok(cmd, getCommand(cmd)!.example);
      return (await found(env!)).map((w) => w.where);
    };
    expect(await hit('sections.create')).toContain('section:home-offer');
    expect(await hit('pages.create')).toContain('page:services');
    await env.ok('seo.set', { page: 'services', patch: { description: 'Shoes and boots.' } });
    await env.ok('sections.create', { page: 'services', html: section('<h1>Services</h1>') });
    expect((await found(env)).map((w) => w.where)).not.toContain('page:services');
    expect(await hit('seo.set')).toContain('page:services');
  });

  it('is reported for a live page without content, not for a draft or a page with only a picture or a form', async () => {
    env = await makeEnv();
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Shoes') });
    await env.ok('pages.create', { slug: 'team', title: 'Team' });
    expect(await found(env)).toEqual([expect.objectContaining({ where: 'page:team', message: 'The page /team has no content.' })]);
    await env.ok('sections.create', { id: 'team-1', page: 'team', html: section('<div class="kz-stack">\n</div>') });
    expect(await found(env)).toHaveLength(1);
    await env.ok('pages.update', { id: 'team', status: 'draft' });
    expect(await found(env)).toEqual([]);
    await env.ok('pages.update', { id: 'team', status: 'published' });
    await env.ok('media.upload', { path: 'team.svg', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"/>').toString('base64'), alt: 'The team' });
    await env.ok('sections.update', { id: 'team-1', html: section('<img src="/media/team.svg">') });
    expect(await found(env)).toEqual([]);
  });
});
