// One address, one page or entry: no change of the draft gives a page or entry the address of another one, because only one of the two
// could be opened. Sites that have such a pair from before are reported by validate and can still be edited.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hero, makeEnv, type Env } from './helpers.js';

let env: Env;
beforeEach(async () => {
  env = await makeEnv({ locales: ['en', 'vi'] });
  await env.ok('types.set', { id: 'article', def: { name: 'Article', fields: [], url: '/blog/{slug}' } });
  await env.ok('pages.create', { id: 'blog', slug: 'blog', title: 'Blog' });
});
afterEach(() => env.close());

const site = () => env.platform.site('demo');
const pagePath = async (id: string) => (await env.ok('pages.get', { id })).path;
const entryPath = async (id: string) => (await env.ok('entries.get', { id })).path;
/** The command is refused, names the one that has the address, says how to move it, and stores nothing. */
async function refused(cmd: string, input: unknown, there: { kind: 'page' | 'entry'; id: string; title: string; path: string }) {
  const before = JSON.stringify([site().pages(), site().entries(), [...site().types()], site().settings()]);
  const { ok, error } = await env.run(cmd, input);
  expect(ok, `${cmd} ${JSON.stringify(input)}`).toBe(false);
  expect(error.code).toBe('address_taken');
  expect(error.message).toContain(`The address ${there.path} is in use by the ${there.kind} "${there.id}" ("${there.title}")`);
  expect(JSON.stringify([site().pages(), site().entries(), [...site().types()], site().settings()])).toBe(before);
  return error;
}
const article = { kind: 'entry', id: 'spring-article', title: 'Spring article', path: '/blog/spring' } as const;
const page = { kind: 'page', id: 'spring-page', title: 'Spring page', path: '/blog/spring' } as const;
const addArticle = (more = {}) => env.ok('entries.create', { type: 'article', id: article.id, slug: 'spring', title: article.title, ...more });
const addPage = (more = {}) => env.ok('pages.create', { id: page.id, slug: 'spring', title: page.title, parent: 'blog', ...more });

describe('an address in use', () => {
  it('is not given to a page: created, renamed, or moved below another one', async () => {
    await addArticle();
    const error = await refused('pages.create', { slug: 'spring', title: 'Spring', parent: 'blog' }, article);
    expect(error).toMatchObject({ field: 'slug', fix: expect.stringContaining('entries.update {"id":"spring-article","slug":"…"}') });
    await env.ok('pages.create', { id: 'summer', slug: 'summer', title: 'Summer', parent: 'blog' });
    await refused('pages.update', { id: 'summer', slug: 'spring' }, article);
    await env.ok('pages.create', { id: 'top', slug: 'spring', title: 'Top' });
    await refused('pages.update', { id: 'top', parent: 'blog' }, article);
    expect(await entryPath(article.id)).toBe('/blog/spring');
    // The way out that the error names.
    await env.ok('entries.update', { id: article.id, slug: 'spring-news' });
    await env.ok('pages.update', { id: 'top', parent: 'blog' });
    expect([await pagePath('top'), await entryPath(article.id)]).toEqual(['/blog/spring', '/blog/spring-news']);
  });

  it('is not given to an entry: created with a slug or only a title, or renamed', async () => {
    await addPage({ status: 'draft' });
    const error = await refused('entries.create', { type: 'article', title: 'News', slug: 'spring' }, page);
    expect(error.fix).toContain('pages.update {"id":"spring-page","slug":"…"}');
    await refused('entries.create', { type: 'article', title: 'Spring' }, page);
    await env.ok('entries.create', { type: 'article', id: 'summer', title: 'Summer' });
    await refused('entries.update', { id: 'summer', slug: 'spring' }, page);
    expect((await env.ok('preview.render', { path: '/blog/spring' })).status).toBe(200);
    // Two entries of one type: named too.
    const same = await env.run('entries.create', { type: 'article', title: 'Other', slug: 'summer' });
    expect(same.error).toMatchObject({ code: 'slug_taken', message: expect.stringContaining('"summer" ("Summer")') });
  });

  it('is not given to a page that moves with another one', async () => {
    await addArticle();
    await env.ok('pages.create', { id: 'journal', slug: 'journal', title: 'Journal' });
    await env.ok('pages.create', { id: 'sub', slug: 'spring', title: 'Below', parent: 'journal' });
    await env.ok('pages.delete', { id: 'blog' });
    await refused('pages.update', { id: 'journal', slug: 'blog' }, article);
    // Without the page above it, the subpage would be at the top level.
    await env.ok('pages.create', { id: 'top', slug: 'spring', title: 'Top' });
    await refused('pages.delete', { id: 'journal' }, { kind: 'page', id: 'top', title: 'Top', path: '/spring' });
    await env.ok('pages.update', { id: 'top', slug: 'spring-offers' });
    await env.ok('pages.delete', { id: 'journal' });
    expect(await pagePath('sub')).toBe('/spring');
  });

  it('is not given to a translation, nor by the address pattern of a type or the languages of the site', async () => {
    await env.ok('pages.translate', { id: 'blog', locale: 'vi' });
    await addArticle({ id: 'xuan', locale: 'vi', slug: 'xuan', title: 'Xuân' });
    await addPage();
    await refused('pages.translate', { id: page.id, locale: 'vi', slug: 'xuan' }, { kind: 'entry', id: 'xuan', title: 'Xuân', path: '/vi/blog/xuan' });

    await env.ok('types.set', { id: 'story', def: { name: 'Story', fields: [], url: '/stories/{slug}' } });
    await env.ok('entries.create', { type: 'story', title: 'Spring' });
    await refused('types.set', { id: 'story', def: { name: 'Story', fields: [], url: '/blog/{slug}' } }, page);

    await env.ok('site.update', { patch: { locales: ['en', 'vi', 'de'] } });
    await env.ok('pages.create', { id: 'home-de', slug: '', title: 'Start', locale: 'de' });
    await env.ok('site.update', { patch: { locales: ['en', 'vi'] } });
    await env.ok('pages.create', { id: 'germany', slug: 'de', title: 'Germany' });
    await refused('site.update', { patch: { locales: ['en', 'vi', 'de'] } }, { kind: 'page', id: 'germany', title: 'Germany', path: '/de' });
    // A home page is not told to move away.
    await env.ok('pages.delete', { id: 'germany' });
    await env.ok('site.update', { patch: { locales: ['en', 'vi', 'de'] } });
    const { fix } = await refused('pages.create', { slug: 'de', title: 'Germany' }, { kind: 'page', id: 'home-de', title: 'Start', path: '/de' });
    expect(fix).toBe('Choose another address.');
  });

  it('is not given back by an undo or a revert, whichever of the two comes back', async () => {
    await addArticle();
    await env.ok('entries.delete', { id: article.id });
    const { revisions } = await env.ok('revisions.list', { entity: 'entry', id: article.id });
    await addPage();
    const by = { id: 'other', name: 'other', scopes: ['admin' as const], site: 'demo', via: 'mcp' as const };
    const undone = await env.run('revisions.revert', { id: revisions[0].id }, by);
    expect(undone.error).toMatchObject({ code: 'address_taken', message: expect.stringContaining('"spring-page" ("Spring page")') });
    expect(site().entry(article.id)).toBeUndefined();
    await env.ok('pages.delete', { id: page.id });
    await env.ok('revisions.revert', { id: revisions[0].id });
    const deleted = (await env.ok('revisions.list', { entity: 'page', id: page.id })).revisions[0];
    expect((await env.run('revisions.revert', { id: deleted.id })).error).toMatchObject({ code: 'address_taken', message: expect.stringContaining('"spring-article" ("Spring article")') });
  });

  it('is refused by the store itself, whoever writes', async () => {
    await addArticle();
    const blog = site().page('blog')!;
    expect(() => site().putPage('test', { ...blog, id: 'x', group: 'x', slug: 'spring', parent: 'blog' })).toThrow('spring-article');
    expect(site().page('x')).toBeUndefined();
  });
});

describe('a site that has two at one address already', () => {
  /** As a version without the rule left it: the page hides the article. */
  async function pair(status = 'published') {
    await addArticle();
    await addPage({ slug: 'elsewhere', status });
    await env.ok('sections.create', { id: 'spring-1', page: page.id, html: hero('spring-1', 'Page text') });
    site().db.run("UPDATE pages SET slug='spring' WHERE id=?", page.id);
  }

  it('validate names both and how to part them, and nothing is published until then', async () => {
    await pair();
    const v = await env.ok('validate');
    const [error] = v.errors.filter((e: any) => e.code === 'duplicate_path');
    expect(error).toMatchObject({ where: 'entry:spring-article', message: 'The entry "spring-article" ("Spring article") cannot be opened: the page "spring-page" ("Spring page") has the same address /blog/spring.' });
    expect(error.fix).toContain('entries.update {"id":"spring-article","slug":"…"} or pages.update {"id":"spring-page","slug":"…"}');
    expect((await env.run('publish')).error.code).toBe('publish_blocked');
    await env.ok('entries.update', { id: article.id, slug: 'spring-news' });
    expect((await env.ok('validate')).errors).toEqual([]);
    await env.ok('publish');
    expect([(await env.get('/blog/spring')).status, (await env.get('/blog/spring-news')).status]).toEqual([200, 200]);
  });

  it('a draft that has the address of a published one is a warning and does not hold up a publish', async () => {
    await pair('draft');
    const v = await env.ok('validate');
    expect(v.errors).toEqual([]);
    expect(v.warnings.find((w: any) => w.code === 'duplicate_path').message).toContain('One of them is a draft');
    await env.ok('publish');
    expect(await (await env.get('/blog/spring')).text()).toContain('Spring article');
  });

  it('can still be edited, but does not get a third one there', async () => {
    await pair();
    await env.ok('entries.update', { id: article.id, title: 'New title' });
    await env.ok('pages.update', { id: page.id, title: 'New title' });
    await env.ok('pages.update', { id: 'blog', order: 3 });
    await env.ok('types.set', { id: 'story', def: { name: 'Story', fields: [], url: '/stories/{slug}' } });
    await env.ok('entries.create', { type: 'story', title: 'Spring' });
    expect((await env.run('types.set', { id: 'story', def: { name: 'Story', fields: [], url: '/blog/{slug}' } })).error.code).toBe('address_taken');
    await env.ok('pages.delete', { id: page.id });
    expect((await env.ok('validate')).errors).toEqual([]);
  });

  it('comes back from a snapshot as it was', async () => {
    await pair();
    await env.ok('publish', { force: true });
    await env.ok('entries.update', { id: article.id, slug: 'spring-news' });
    await env.ok('history.restore', { snapshot: 1 });
    expect(site().entry(article.id)!.slug).toBe('spring');
    expect((await env.ok('validate')).errors.map((e: any) => e.code)).toContain('duplicate_path');
  });
});
