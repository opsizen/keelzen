// What visitors see at an address that is not there: a page of the site, else its texts for each language, else the standard ones.
import { afterEach, describe, expect, it } from 'vitest';
import { loadPublished } from '../src/core/publish.js';
import { exportSite } from '../src/export/static.js';
import { searchIndex } from '../src/render/search-index.js';
import { makeEnv, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const texts = (html: string): Record<string, string | undefined> => ({
  tab: /<title>([^<]*)<\/title>/.exec(html)![1], ...(/<main id="main">.*?<h1>(?<title>[^<]*)<\/h1><p class="kz-lead">(?<text>[^<]*)<\/p><a class="kz-btn primary" href="(?<home>[^"]*)">(?<button>[^<]*)<\/a>/s.exec(html)!.groups),
});
async function shown(notFound: unknown, path = '/no-such-page') {
  await env!.ok('site.update', { patch: { notFound } });
  await env!.ok('publish', {});
  const res = await env!.get(path);
  expect(res.status).toBe(404);
  return texts(await res.text());
}
/** The text files of a static copy. */
async function copy() {
  const files = new Map<string, string>();
  await exportSite(env!.platform, 'demo', async (path, body) => { if (typeof body === 'string') files.set(path, body); });
  return files;
}
const EN = { tab: 'Page not found | Demo Salon', title: 'Page not found', text: 'The page you are looking for does not exist or has moved.', home: '/', button: 'Back to home' };

it('are the standard ones until the site sets its own, one by one, and again when they are deleted', async () => {
  env = await makeEnv();
  expect(await shown(null)).toEqual(EN);
  expect(await shown({ title: 'Lost <here>?' })).toEqual({ ...EN, tab: 'Lost &lt;here&gt;? | Demo Salon', title: 'Lost &lt;here&gt;?' });
  expect(await shown({ text: 'Call us.', button: 'Start again' })).toEqual({ ...EN, tab: 'Lost &lt;here&gt;? | Demo Salon', title: 'Lost &lt;here&gt;?', text: 'Call us.', button: 'Start again' });
  expect(await shown({ title: '', text: ' ' })).toEqual({ ...EN, button: 'Start again' });
  expect(await shown(null)).toEqual(EN);
});

it('are written per language; a language without its own has the standard text of that language', async () => {
  env = await makeEnv({ locales: ['en', 'vi'] });
  const standard = await shown(null, '/vi/no-such-page');
  expect(standard).toMatchObject({ title: 'Không tìm thấy trang', home: '/vi' });
  const own = { title: { en: 'Lost?' }, button: { en: 'Home', vi: 'Về trang đầu' } };
  expect(await shown(own)).toEqual({ ...EN, tab: 'Lost? | Demo Salon', title: 'Lost?', button: 'Home' });
  expect(await shown(own, '/vi/no-such-page')).toEqual({ ...standard, button: 'Về trang đầu' });
  // One text for all languages.
  expect(await shown({ title: '404' }, '/vi/no-such-page')).toMatchObject({ title: '404' });
});

it('are those of the draft in the preview and in a static copy of the site', async () => {
  env = await makeEnv();
  await shown({ title: 'Lost?' });
  expect(texts((await copy()).get('404.html')!).title).toBe('Lost?');
  expect((await env.run('site.update', { patch: { notFound: { title: 'Lost?', href: '/shop' } } })).error).toMatchObject({ code: 'unknown_setting', field: 'patch.notFound.href', message: expect.stringContaining('"notFound.href"'), fix: expect.stringContaining('title, text, button') });
  await env.ok('site.update', { patch: { notFound: { title: 'Lost again?', href: null } } });
  expect((await env.ok('preview.render', { path: '/no-such-page' })).html).toContain('<h1>Lost again?</h1>');
});

describe('what was removed for good', () => {
  const start = async (locales: string[]) => {
    env = await makeEnv({ locales });
    for (const from of ['/sale', '/vi/sale', '/de/sale']) await env.ok('redirects.set', { from, code: 410 });
  };
  const gone = async (path: string) => { const res = await env!.get(path); expect(res.status).toBe(410); return texts(await res.text()); };

  it('says so in the language of the page, with the texts of the site where it has some', async () => {
    await start(['en', 'vi', 'de']);
    // What the site says where nobody knows of the address is no word about this one, but the button is the same.
    await shown({ title: 'Lost?', text: 'Call us.', button: { en: 'Home' } });
    const standard = { tab: 'This page is gone | Demo Salon', title: 'This page is gone', text: 'It was removed for good and has not moved to another address.', home: '/', button: 'Home' };
    expect(await gone('/sale')).toEqual(standard);
    expect(await gone('/vi/sale')).toMatchObject({ title: 'Trang này không còn nữa', home: '/vi', button: 'Về trang chủ' });
    await env!.ok('site.update', { patch: { gone: { title: { en: 'The sale is over', vi: 'Đã hết giảm giá' }, text: { en: 'See our <prices>.' } } } });
    await env!.ok('publish');
    expect(await gone('/sale')).toEqual({ ...standard, tab: 'The sale is over | Demo Salon', title: 'The sale is over', text: 'See our &lt;prices&gt;.' });
    expect(await gone('/vi/sale')).toMatchObject({ title: 'Đã hết giảm giá', text: 'Trang đã được gỡ bỏ hẳn và không chuyển sang địa chỉ khác.' });
    expect(await gone('/de/sale')).toMatchObject({ title: 'Diese Seite gibt es nicht mehr' });
    expect((await env!.get('/no-such-page')).status).toBe(404);
  });

  it('stands in a line above the page that a site has at wrong addresses', async () => {
    await start(['en']);
    await env!.ok('pages.create', { id: 'lost', slug: 'lost', title: 'Lost?' });
    await env!.ok('sections.create', { id: 'lost-text', page: 'lost', html: '<section class="kz-section"><div class="kz-container"><h1>Gone fishing</h1></div></section>' });
    await env!.ok('site.update', { patch: { notFoundPage: 'lost' } });
    await env!.ok('publish');
    const [away, wrong] = await Promise.all(['/sale', '/no-such-page'].map(async (path) => (await env!.get(path)).text()));
    expect(away).toMatch(/<main id="main"><div class="kz-announce"><strong>This page is gone<\/strong> It was removed for good and has not moved to another address\.<\/div>.*<h1>Gone fishing<\/h1>/s);
    expect(/<title>([^<]*)/.exec(away!)![1]).toBe('This page is gone | Demo Salon');
    expect(wrong).toContain('<h1>Gone fishing</h1>');
    expect(wrong).not.toContain('kz-announce');
  });
});

describe('a page of the site', () => {
  /** A site in three languages with a page that has a heading and a search, and its translation into the second. */
  async function withPage() {
    env = await makeEnv({ locales: ['en', 'vi', 'de'] });
    await env.ok('pages.create', { id: 'lost', slug: 'lost', title: 'Lost?', seo: { description: 'Where to go from here.' } });
    await env.ok('sections.create', { id: 'lost-text', page: 'lost', html: '<section class="kz-section"><div class="kz-container"><h1>Gone fishing</h1><kz-slot name="search"></kz-slot><p><a href="/">Home</a></p></div></section>' });
    await env.ok('pages.translate', { id: 'lost', locale: 'vi', slug: 'lac-duong', title: 'Lạc đường?' });
    await env.ok('sections.patch', { id: 'lost-text-vi', ops: [{ op: 'setText', path: '0.0', text: 'Đi câu rồi' }] });
  }
  const at = async (path: string) => { const res = await env!.get(path), html = await res.text(); return [res.status, /<title>([^<]*)/.exec(html)![1], /<h1>([^<]*)/.exec(html)![1], html.includes('<meta name="robots" content="noindex">')]; };
  const set = async (notFoundPage: string | null) => { const { settings } = await env!.ok('site.update', { patch: { notFoundPage } }); await env!.ok('publish'); return settings.notFoundPage; };
  const EN_PAGE = [404, 'Lost? | Demo Salon', 'Gone fishing', true], VI_PAGE = [404, 'Lạc đường? | Demo Salon', 'Đi câu rồi', true];

  it('stands there with its sections, each language with its own, and has no address any more', async () => {
    await withPage();
    await env!.ok('publish');
    expect((await at('/lost'))[0]).toBe(200);
    // By whichever language it is named, it is one page.
    expect(await set('lost-vi')).toBe('lost');
    expect([await at('/no-such-page'), await at('/lost'), await at('/vi/no-such-page'), await at('/vi/lac-duong')]).toEqual([EN_PAGE, EN_PAGE, VI_PAGE, VI_PAGE]);
    expect(await at('/de/no-such-page')).toEqual([404, 'Seite nicht gefunden | Demo Salon', 'Seite nicht gefunden', true]);
    for (const file of ['/sitemap.xml', '/llms.txt']) expect(await (await env!.get(file)).text()).not.toMatch(/lost|lac-duong/i);
    for (const L of ['en', 'vi']) expect(await searchIndex(loadPublished(env!.platform.site('demo'))!, L)).not.toMatch(/fishing|câu/);
    expect((await env!.ok('pages.list')).pages.filter((p: any) => p.notFound || p.search).map((p: any) => [p.id, p.search])).toEqual([['lost', undefined], ['lost-vi', undefined]]);
    expect(await set(null)).toBeUndefined();
    expect([(await at('/lost'))[0], await at('/no-such-page')]).toEqual([200, [404, EN.tab, EN.title, true]]);
  });

  it('shows in the preview of the draft at its own address too, and in a static copy in each language that has it', async () => {
    await withPage();
    await env!.ok('publish');
    await env!.ok('site.update', { patch: { notFoundPage: 'lost' } });
    for (const path of ['/lost', '/no-such-page']) expect((await env!.ok('preview.render', { path })).html).toContain('<h1>Gone fishing</h1>');
    expect((await at('/no-such-page'))[2]).toBe(EN.title);
    expect(await searchIndex(env!.platform.site('demo').loadDraft(), 'en', true)).not.toContain('fishing');
    await env!.ok('publish');
    const files = await copy();
    expect(files.get('404.html')).toContain('<h1>Gone fishing</h1>');
    expect(files.get('vi/404.html')).toContain('<h1>Đi câu rồi</h1>');
    expect([...files.keys()].filter((f) => /404|lost|lac-duong|de\/|search/.test(f)).map((f) => f.replace(/\.[a-z\d]{10,16}\./, '.')).sort()).toEqual(['404.html', '_kz/js/search.js', '_kz/search/en.json', '_kz/search/vi.json', 'vi/404.html']);
  });

  it('is checked like the others, and named when nobody can see it', async () => {
    await withPage();
    const notes = async () => { const { errors, warnings } = await env!.ok('validate'); return [...errors, ...warnings].filter((x: any) => /lost|settings\.notFound/.test(x.where)).map((x: any) => [x.code, x.where]); };
    await env!.ok('sections.patch', { id: 'lost-text', ops: [{ op: 'setAttr', path: '0.2.0', name: 'href', value: '/none' }] });
    await env!.ok('site.update', { patch: { notFoundPage: 'lost' } });
    // A search of its own needs no page to lead to; the words for search engines and apps are of no use here.
    expect(await notes()).toEqual([['broken_link', 'page:lost'], ['translation_missing', 'page:lost']]);
    await env!.ok('pages.update', { id: 'lost-vi', status: 'draft' });
    expect(await notes()).toContainEqual(['not_found_page', 'page:lost-vi']);
    await env!.ok('pages.update', { id: 'lost', status: 'draft' });
    expect(await notes()).toEqual([['not_found_page', 'settings.notFoundPage']]);
    await env!.ok('publish');
    expect((await at('/no-such-page'))[2]).toBe(EN.title);
  });

  it('is a page that is there and no home page; whoever takes it away is told', async () => {
    await withPage();
    const refused = async (notFoundPage: string) => { const { code, field } = (await env!.run('site.update', { patch: { notFoundPage } })).error; return [code, field]; };
    expect([await refused('nowhere'), await refused('home'), await refused('home-vi')]).toEqual([['page_not_found', 'patch.notFoundPage'], ['page_is_home', 'patch.notFoundPage'], ['page_is_home', 'patch.notFoundPage']]);
    await env!.ok('site.update', { patch: { notFoundPage: 'lost' } });
    const [last, ...before] = (await env!.ok('revisions.list', { limit: 200 })).revisions.filter((r: any) => r.entity === 'page' && r.entityId === 'lost').map((r: any) => r.id);
    expect((await env!.ok('revisions.get', { id: last, with: before })).uses).toContainEqual(expect.objectContaining({ entity: 'settings', id: 'notFoundPage', gone: expect.objectContaining({ entity: 'page', id: 'lost' }) }));
  });
});
