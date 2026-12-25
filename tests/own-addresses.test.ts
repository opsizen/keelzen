// An address of its own for an entry (path of entries.create and entries.update): what a former website had stays, whatever the type makes of it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exportSite } from '../src/export/static.js';
import { hero, makeEnv, type Env } from './helpers.js';

let env: Env;
beforeEach(async () => {
  env = await makeEnv({ locales: ['en', 'ja'] });
  await env.ok('blog.setup', { categories: [{ en: 'News', ja: 'お知らせ' }], authors: ['Robin Example'] });
});
afterEach(() => env.close());

const article = (title: string, more: Record<string, unknown> = {}) => env.ok('entries.create', { type: 'article', title, fields: { body: `<p>${title}</p>` }, ...more });
const status = async (path: string) => { const r = await env.get(encodeURI(path)); return [r.status, r.headers.get('location')]; };
const html = async (path: string) => (await env.get(encodeURI(path))).text();
/** Why a new article with this is refused, or another command. */
const refusal = async (input: object, cmd = 'entries.create') => {
  const { ok, error } = await env.run(cmd, { ...(cmd === 'entries.create' ? { type: 'article', title: 'Other', fields: { body: '<p>x</p>' } } : {}), ...input });
  return ok ? 'taken' : [error.code, error.field, error.fix];
};

describe('an entry with an address of its own', () => {
  it('is there and nowhere else: page, lists, canonical, languages, sitemap, feed, preview, export', async () => {
    const en = await article('First steps', { path: '/guides/web/first-steps/' });
    expect(en).toMatchObject({ path: '/guides/web/first-steps', ownPath: true, slug: 'first-steps' });
    const ja = await article('はじめに', { locale: 'ja', translationOf: en.id, path: '/ja/%E3%82%AC%E3%82%A4%E3%83%89/【初心者】はじめに' });
    expect(ja.path).toBe('/ja/ガイド/【初心者】はじめに');
    expect((await env.ok('entries.list', { type: 'article', q: '初心者' })).entries).toMatchObject([{ id: ja.id, path: ja.path, ownPath: true }]);
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Hi', `<a class='kz-btn' href="${ja.path}?from=home#top">Guide</a>`) });
    await env.ok('publish');
    expect(await status(en.path)).toEqual([200, null]);
    expect(await status(ja.path)).toEqual([200, null]);
    // The address that the type would make is no second one: its last part leads to the entry.
    expect(await status('/blog/first-steps')).toEqual([301, en.path]);
    const page = await html(en.path), there = `https://demo.test${encodeURI(ja.path)}`;
    expect(page).toContain(`<link rel="canonical" href="https://demo.test${en.path}">`);
    expect(page).toContain(`hreflang="ja" href="${there}"`);
    expect(await html(ja.path)).toContain(`<meta property="og:url" content="${there}">`);
    expect(await html('/')).toContain(`<a class="kz-btn" href="${encodeURI(ja.path)}?from=home#top">`);
    expect(await html('/blog')).toContain(`href="${en.path}"`);
    expect(await html('/ja/blog')).toContain(`href="${encodeURI(ja.path)}"`);
    for (const file of ['/sitemap.xml', '/llms.txt']) expect(await html(file)).toContain(there);
    expect(await html('/ja/blog/feed.xml')).toContain(`<link>${there}</link>`);
    for (const path of [ja.path, encodeURI(ja.path)]) expect(await env.ok('preview.render', { path }), path).toMatchObject({ status: 200 });
    const files: string[] = [];
    await exportSite(env.platform, 'demo', async (path) => { files.push(path); }, { origin: 'https://demo.test' });
    expect(files).toEqual(expect.arrayContaining([`${en.path.slice(1)}.html`, `${ja.path.slice(1)}.html`]));
    expect(files).not.toContain('blog/first-steps.html');
  });

  it('is for every type with a template, and its lists go on below it', async () => {
    const news = (await env.ok('entries.list', { type: 'category', locale: 'en' })).entries[0];
    await env.ok('entries.update', { id: news.id, path: '/topics/news' });
    for (let n = 1; n <= 13; n++) await article(`Article ${n}`, { fields: { body: '<p>x</p>', categories: [news.id] } });
    await env.ok('components.set', { name: 'place', html: '<section class="kz-section"><h1><kz-field name="title"></kz-field></h1></section>' });
    await env.ok('types.set', { id: 'place', def: { name: 'Place', fields: [], template: 'place' } });
    const place = await env.ok('entries.create', { type: 'place', title: 'Harbour', path: '/places/harbour.html' }), hidden = await env.ok('entries.create', { type: 'place', title: 'Station' });
    expect([place.path, hidden.path]).toEqual(['/places/harbour.html', null]);
    await env.ok('publish');
    for (const path of ['/topics/news', '/topics/news/page/2', '/places/harbour.html']) expect(await status(path), path).toEqual([200, null]);
    expect(await status('/topics/news/page/9')).toEqual([301, '/topics/news']);
    expect(await html('/topics/news')).toContain('href="/topics/news/page/2"');
    expect(await html('/topics/news/page/2')).toContain('<link rel="canonical" href="https://demo.test/topics/news/page/2">');
    // Without a page there is nothing to give an address to.
    await env.ok('types.set', { id: 'fact', def: { name: 'Fact', fields: [] } });
    expect(await refusal({ type: 'fact', path: '/facts/one', fields: {} })).toEqual(['type_without_pages', 'path', expect.stringContaining('template')]);
  });

  it('can be below /media/ too, beside the files there: with the headers of a page, in lists, previews, redirects and the export', async () => {
    const news = (await env.ok('entries.list', { type: 'category', locale: 'en' })).entries[0], PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    await env.ok('entries.update', { id: news.id, path: '/media' });
    await env.ok('media.upload', { path: 'story/photo.png', data: PNG, alt: 'Photo' });
    for (let n = 1; n <= 13; n++) await article(`Story ${n}`, { path: `/media/story-${n}`, fields: { body: '<p><a href="/media/story-1">One</a><img src="/media/story/photo.png" alt="Photo"></p>', categories: [news.id] } });
    await env.ok('pages.create', { slug: 'story', title: 'Our stories', parent: (await env.ok('pages.create', { slug: 'press', title: 'Press' })).id });
    await env.ok('redirects.set', { from: '/media/old-story', to: '/media/story-1' });
    expect((await env.ok('validate')).errors).toEqual([]);
    await env.ok('publish');
    const headers = async (path: string) => { const { status, headers: h } = await env.get(path); return [status, ...[...h].filter(([name]) => name !== 'etag')]; };
    for (const path of ['/media', '/media/page/2', '/media/story-1', '/media/story-1?ticket=x']) expect(await headers(path), path).toEqual(await headers('/blog'));
    expect((await env.get('/media/story/photo.png')).headers.get('content-type')).toBe('image/png');
    for (const [from, to] of [['/media/story-1/', '/media/story-1'], ['/media/2019/story-2?a=1', '/media/story-2?a=1'], ['/media/old-story', '/media/story-1'], ['/media/STORY-3/amp', '/media/story-3']]) expect(await status(from!), from).toEqual([301, to]);
    expect((await env.get('/media/2019')).headers.get('cache-control')).toBe((await env.get('/2019')).headers.get('cache-control'));
    // In a preview only files carry what opens them.
    const preview = await (await env.get('/_kz/preview/media/story-1', undefined, { authorization: `Bearer ${env.token(['read'])}` })).text();
    expect(preview).toContain('href="/media/story-1"');
    expect(preview).toMatch(/src="\/media\/story\/photo\.png\?[^"]*ticket=/);
    const rules = async () => { const out = new Map<string, string>(); await exportSite(env.platform, 'demo', async (path, body) => { out.set(path, String(body)); }, { origin: 'https://demo.test' }); return [out.has('media/story-1.html') && out.has('media/story/photo.png'), out.get('_headers')!.match(/^\/media.*$/gm)]; };
    expect(await rules()).toEqual([true, ['/media/*.png', '/media/_v/*']]); // no browser keeps a page for a day
  });

  it('is refused where it cannot be: with a fix for each', async () => {
    for (const path of ['guides/x', '/', '/a b', '/a?b=1', '/a/../b', '/a#b', '/100%25']) expect((await refusal({ path }))[0], path).toBe('bad_path');
    for (const path of ['/admin/x', '/media/x.jpg', '/mcp', '/sitemap.xml', '/guides/page/2', '/guides/feed.xml']) expect((await refusal({ path }))[0], path).toBe('address_reserved');
    expect(await refusal({ path: '/guides/x', locale: 'ja' })).toEqual(['address_language', 'path', 'Send "/ja/guides/x".']);
    expect(await refusal({ path: '/ja/guides/x' })).toEqual(['address_language', 'path', expect.stringContaining('"locale":"ja"')]);
    expect((await refusal({ path: '/ja' }))[0]).toBe('address_language');
  });

  it('is taken both ways: pages, entries of every type, drafts too', async () => {
    await env.ok('pages.create', { slug: 'about', title: 'About', status: 'draft' });
    const own = await article('Own', { path: '/guides', status: 'draft' }), plain = await article('Plain');
    for (const path of ['/about', '/guides/', '/blog/plain', '/blog/category/news']) expect((await refusal({ path })).slice(0, 2), path).toEqual(['address_taken', 'path']);
    expect((await refusal({ id: plain.id, path: '/guides' }, 'entries.update')).slice(0, 2)).toEqual(['address_taken', 'path']);
    const [code, field, fix] = await refusal({ slug: 'guides', title: 'Guides' }, 'pages.create');
    expect([code, field]).toEqual(['address_taken', 'slug']);
    expect(fix).toContain(`entries.update {"id":"${own.id}","path":"…"}`);
    // The address of the type is free for others while the entry has one of its own.
    await env.ok('entries.update', { id: plain.id, path: '/simple' });
    await article('Plain again', { path: '/blog/plain' });
    expect((await refusal({ id: plain.id, path: null }, 'entries.update'))[0]).toBe('address_taken');
  });

  it('leads the old address on when it changes, stays when the slug changes, and comes back with undo, revert and rollback', async () => {
    const e = await article('Prices', { path: '/old/prices' });
    const { snapshot } = await env.ok('publish');
    await env.ok('entries.update', { id: e.id, slug: 'costs' });
    expect((await env.ok('entries.get', { id: e.id })).path).toBe('/old/prices');
    await env.ok('entries.update', { id: e.id, path: '/new/prices' });
    const { added, changed } = await env.ok('publish.pending');
    expect([added, changed]).toMatchObject([[{ kind: 'redirect', id: '/old/prices' }], [{ kind: 'entry', id: e.id }]]);
    await env.ok('publish');
    expect(await status('/old/prices')).toEqual([301, '/new/prices']);
    await env.ok('entries.update', { id: e.id, path: null });
    expect(await env.ok('entries.get', { id: e.id })).toMatchObject({ path: '/blog/costs', slug: 'costs' });
    await env.ok('undo');
    expect(await env.ok('entries.get', { id: e.id })).toMatchObject({ path: '/new/prices', ownPath: true });
    await env.ok('entries.update', { id: e.id, path: null });
    await env.ok('publish');
    for (const path of ['/old/prices', '/new/prices']) expect(await status(path), path).toEqual([301, '/blog/costs']);
    await env.ok('rollback', { snapshot });
    expect(await status('/old/prices')).toEqual([200, null]);
  });

  it('of a kept draft gives way to what a restore brings back', async () => {
    const first = await article('First', { path: '/guides/first' });
    const { snapshot } = await env.ok('publish');
    await env.ok('entries.delete', { id: first.id });
    const draft = await article('Second', { path: '/guides/first', status: 'draft' });
    const { kept } = await env.ok('history.restore', { snapshot });
    expect(kept).toMatchObject([{ id: draft.id, path: { was: '/guides/first', now: '/blog/second' } }]);
    expect((await env.ok('entries.get', { id: first.id })).path).toBe('/guides/first');
    expect(await env.ok('entries.get', { id: draft.id })).toMatchObject({ path: '/blog/second', slug: 'second' });
  });

  it('is stored where a release that does not know it keeps it, and shows in no answer there', async () => {
    const e = await article('Kept', { path: '/kept', seo: { title: 'Kept here' } });
    const row = env.platform.site('demo').db.get<{ seo: string }>('SELECT seo FROM entries WHERE id=?', e.id)!;
    expect(JSON.parse(row.seo)).toEqual({ title: 'Kept here', laterPath: '/kept' });
    expect((await env.ok('entries.get', { id: e.id })).seo).toEqual({ title: 'Kept here' });
    await env.ok('seo.set', { entry: e.id, patch: { title: null } });
    expect(await env.ok('entries.get', { id: e.id })).toMatchObject({ path: '/kept', seo: {} });
  });
});
