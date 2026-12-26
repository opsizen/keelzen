// Redirects for the addresses of a former website: one address, a whole folder, what is gone for good, the short addresses of WordPress; and the
// addresses that need none, because their last part says which page is meant, or the page before an ending of WordPress is.
import { afterEach, describe, expect, it } from 'vitest';
import { buildUrlTable } from '../src/core/urls.js';
import { exportSite } from '../src/export/static.js';
import { hero, makeEnv, quickest, type Env } from './helpers.js';

let env: Env;
afterEach(() => env.close());

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const answer = async (path: string, host = 'demo.test') => { const r = await env.get(path, host); return [r.status, r.headers.get('location')]; };
const set = (from: string, to?: string, code?: number) => env.ok('redirects.set', { from, ...(to === undefined ? {} : { to }), ...(code ? { code } : {}) });
const live = (patch?: object) => (patch ? env.ok('site.update', { patch }) : Promise.resolve()).then(() => env.ok('publish', { force: true }));
async function start(locales = ['en']) {
  env = await makeEnv({ locales });
  await env.ok('blog.setup', { categories: ['News'], authors: ['Robin Example'] });
  await env.ok('pages.create', { slug: 'prices', title: 'Prices' });
  await env.ok('pages.create', { slug: 'team', title: 'Team', parent: 'prices' });
  await env.ok('entries.create', { type: 'article', title: 'First steps', fields: { body: '<p>x</p>', categories: ['news'] } });
}

describe('the redirect of a whole folder', () => {
  it('carries over what stands behind it, or leads all of it to one address', async () => {
    await start();
    await set('/old/*', '/prices/*');
    await set('/shop/*', '/prices');
    await set('/shop/deep/er/*', 'https://example.com/x/*');
    await set('/shop/one', '/blog', 302);
    await set('/ガイド/*', '/*');
    await live();
    for (const [from, to] of [
      ['/old/team', '/prices/team'], ['/old/team/', '/prices/team'], ['/old', '/prices'], ['/old/', '/prices'], ['/old/x/y', '/prices/x/y'], ['/old/x/y/', '/prices/x/y/'],
      ['/shop/a/b/c', '/prices'], ['/shop/deep/er', 'https://example.com/x'], ['/shop/deep/er/a%20b/%E1%BA%A1/', 'https://example.com/x/a%20b/%E1%BA%A1/'],
      ['/%E3%82%AC%E3%82%A4%E3%83%89/blog', '/blog'], ['/%e3%82%ac%e3%82%a4%e3%83%89', '/'],
    ]) expect(await answer(from!), from).toEqual([301, to]);
    // One address goes before its folder, a folder is no beginning of a name, and an address cannot lead to another website by what it carries over.
    expect(await answer('/shop/one')).toEqual([302, '/blog']);
    expect(await answer('/older')).toEqual([404, null]);
    for (const at of ['/ガイド//example.com', '/ガイド/%5Cexample.com', '/ガイド/%2F%2Fexample.com']) expect((await answer(encodeURI(at).replace(/%255C/g, '%5C').replace(/%252F/g, '%2F')))[1], at).toMatch(/^(?:\/(?![\\/]).*)?$/);
  });

  it('gives way to pages and files', async () => {
    await start();
    await env.ok('media.upload', { path: 'a/list.pdf', data: Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64') });
    await set('/prices/*', '/blog');
    await set('/media/a/*', '/prices');
    await set('/*', '/blog');
    await live();
    for (const at of ['/', '/prices', '/prices/team', '/blog/first-steps', '/blog/feed.xml', '/media/a/list.pdf', '/sitemap.xml', '/healthz']) expect((await answer(at))[0], at).toBe(200);
    expect(await answer('/prices/other')).toEqual([301, '/blog']);
    expect(await answer('/media/a/other.pdf')).toEqual([301, '/prices']);
    expect(await answer('/anything/at/all')).toEqual([301, '/blog']);
  });

  it('gives way to a page in it also where something of WordPress stands behind that, and to a redirect there', async () => {
    await start();
    await set('/blog/*', undefined, 410);
    await set('/blog/moved', '/prices/team');
    await set('/blog/first-steps/page/*', '/prices');
    await set('/old', '/prices');
    await set('/old/*', 'https://example.com/*');
    await live();
    for (const end of ['feed', 'amp/', 'comment-page-2', 'embed/amp']) expect(await answer(`/blog/first-steps/${end}`), end).toEqual([301, '/blog/first-steps']);
    for (const [from, to] of [['/blog/feed', '/blog/feed.xml'], ['/blog/page/9', '/blog'], ['/blog/moved/feed/', '/prices/team'], ['/blog/first-steps/page/2', '/prices'], ['/old/feed', 'https://example.com/feed']]) expect(await answer(from!), from).toEqual([301, to]);
    for (const at of ['/blog/other', '/blog/other/feed', '/blog/x/first-steps']) expect(await answer(at), at).toEqual([410, null]);
  });

  it('that leads to the pictures finds the picture behind each of the copies that WordPress makes', async () => {
    await start();
    for (const path of ['2019/02/photo.png', '2019/02/big-scaled.png', '2019/02/real-300x200.png']) await env.ok('media.upload', { path, data: PNG, alt: '' });
    await set('/wp-content/uploads/*', '/media/*');
    await set('/pictures/one-300x200.png', '/media/2019/02/photo-300x200.png');
    await set('/wp-content/uploads/2019/02/Núi xanh.png', '/media/2019/02/photo.png');
    await live();
    const at = (name: string) => answer(`/wp-content/uploads/2019/02/${name}`), there = (name: string) => [301, `/media/2019/02/${name}`];
    for (const name of ['photo.png', 'photo-300x200.png', 'photo-1024x683.png', 'photo-scaled.png', 'photo-rotated.png', 'photo.webp', 'photo-300x200.webp']) expect(await at(name), name).toEqual(there('photo.png'));
    for (const name of ['big.png', 'big-150x150.png']) expect(await at(name), name).toEqual(there('big-scaled.png'));
    expect(await at('real-300x200.png')).toEqual(there('real-300x200.png'));
    for (const name of ['Núi xanh.png', 'Núi xanh-300x200.png', 'Núi xanh-scaled.png']) expect(await at(encodeURI(name)), name).toEqual(there('photo.png'));
    for (const name of ['other.png', 'photo-300x200.jpg', 'photo-300.png']) expect(await at(name), name).toEqual([404, null]);
  });
});

it('many come at once: all of them, in one step that can be taken back, or none', async () => {
  await start();
  await live();
  const list = async () => (await env.ok('redirects.list')).redirects.map((r: any) => [r.from, r.to, r.code]);
  const redirects = [{ from: '/old-prices/', to: '/prices' }, { from: '/old/*', to: '/prices/*', code: 302 }, { from: '/summer-sale', code: 410 }];
  const wrong = await env.run('redirects.set', { redirects: [...redirects, { from: '/ring', to: '/ring' }] });
  expect(wrong.error).toMatchObject({ code: 'redirect_loop', message: '/ring: A redirect cannot point to itself.', field: 'redirects.3.to' });
  expect(await list()).toEqual([]);
  for (const beside of [{ from: '/a' }, { code: 302 }]) expect((await env.run('redirects.set', { ...beside, redirects })).error).toMatchObject({ code: 'invalid_input', field: Object.keys(beside)[0] });
  expect((await env.run('redirects.set', { to: '/prices' })).error).toMatchObject({ code: 'invalid_input', field: 'from', fix: expect.stringContaining('"redirects":[') });
  expect((await env.ok('redirects.set', { redirects })).redirects).toEqual([{ from: '/old-prices', to: '/prices', code: 301 }, { from: '/old/*', to: '/prices/*', code: 302 }, { from: '/summer-sale', to: '', code: 410 }]);
  expect((await list()).sort()).toEqual([['/old-prices', '/prices', 301], ['/old/*', '/prices/*', 302], ['/summer-sale', '', 410]]);
  await live();
  expect([await answer('/old-prices'), await answer('/old/team'), (await answer('/summer-sale'))[0]]).toEqual([[301, '/prices'], [302, '/prices/team'], 410]);
  await env.ok('undo');
  expect(await list()).toEqual([]);
});

it('what is gone for good answers 410, and says so', async () => {
  await start();
  await env.ok('site.update', { patch: { notFound: { title: 'Not here' } } });
  expect(await env.ok('redirects.set', { from: '/summer-sale/', code: 410 })).toEqual({ from: '/summer-sale', to: '', code: 410 });
  await set('/2009/*', undefined, 410);
  await set('/2009/best', '/prices');
  await set('/media/old/*', undefined, 410);
  await set('/moved-twice', '/summer-sale');
  await live();
  for (const at of ['/summer-sale', '/summer-sale/', '/2009', '/2009/03/x', '/media/old/x.pdf', '/moved-twice', '/2009/first-steps']) {
    const r = await env.get(at);
    expect([at, r.status, r.headers.get('location')]).toEqual([at, 410, null]);
    expect(await r.text()).toContain('<h1>This page is gone</h1>');
  }
  expect(await answer('/2009/best')).toEqual([301, '/prices']);
  expect((await env.ok('preview.render', { path: '/summer-sale' })).status).toBe(410);
  expect((await env.ok('redirects.list')).redirects).toContainEqual({ from: '/summer-sale', to: '', code: 410, auto: false });
});

describe('nobody goes from one redirect to the next', () => {
  it('each leads to the end of the way, for good only when every step is', async () => {
    await start();
    for (const [from, to, code] of [['/a', '/b'], ['/b', '/c/x'], ['/c/*', '/prices/*'], ['/prices/x', '/prices#top'], ['/t', '/u'], ['/u', '/prices', 302], ['/ring', '/round'], ['/round', '/ring'], ['/r/*', '/r/r/*'], ['/v', '/w#top'], ['/w', '/prices']] as const) await set(from, to, code);
    await live();
    for (const from of ['/a', '/b', '/c/x', '/v']) expect(await answer(from), from).toEqual([301, '/prices#top']);
    expect(await answer('/t')).toEqual([302, '/prices']);
    for (const at of ['/ring', '/round', '/r/x']) expect(await answer(at), at).toEqual([404, null]);
  });

  it('nor from one to the slash at the end', async () => {
    await start();
    for (const [from, to] of [['/a', '/prices'], ['/b/*', '/prices/*'], ['/c', '/prices?x=1#top'], ['/d', '/blog/feed.xml'], ['/e', '/nothing'], ['/f', 'https://example.com/x']] as const) await set(from, to);
    await live({ trailingSlash: true });
    for (const [from, to] of [['/a', '/prices/'], ['/a/', '/prices/'], ['/b/team', '/prices/team/'], ['/c', '/prices/?x=1#top'], ['/d', '/blog/feed.xml'], ['/e', '/nothing'], ['/f', 'https://example.com/x']]) expect(await answer(from!), from).toEqual([301, to]);
    // What stands behind the "?", like the name of a campaign, goes along.
    for (const [from, to] of [['/a?utm_source=x&b=%2F', '/prices/?utm_source=x&b=%2F'], ['/b/team/?a=1', '/prices/team/?a=1'], ['/c?a=1', '/prices/?x=1&a=1#top'], ['/f?a=1', 'https://example.com/x?a=1']]) expect(await answer(from!), from).toEqual([301, to]);
  });
});

describe('an address whose last part names one page', () => {
  it('leads there from every address that the former website had for it', async () => {
    await start();
    for (const [title, path, slug] of [['Second', '/guides/web/ガイド', 'guide-2'], ['Third', '/2019/09/はじめに.html', 'third']]) await env.ok('entries.create', { type: 'article', title, path, slug, fields: { body: '<p>x</p>' } });
    await live();
    for (const at of ['/first-steps', '/2018/09/first-steps/', '/blog/old-category/first-steps', '/media/first-steps']) expect(await answer(at), at).toEqual([301, '/blog/first-steps']);
    for (const at of [encodeURI('/2018/ガイド/'), '/x/guide-2']) expect(await answer(at), at).toEqual([301, encodeURI('/guides/web/ガイド')]);
    // Where addresses end with ".html", the name is what stands before it.
    for (const at of ['/2019/09/はじめに/', '/はじめに', '/x/はじめに.html', '/x/third']) expect(await answer(encodeURI(at)), at).toEqual([301, encodeURI('/2019/09/はじめに.html')]);
    expect(await answer('/team?utm_source=x')).toEqual([301, '/prices/team?utm_source=x']);
    expect(await answer('/category/news/')).toEqual([301, '/blog/category/news']);
    for (const at of ['/2018/09', '/2018/09/03', '/2018/first', '/first-steps/2', '/api/first-steps', '/media/first-steps.jpg']) expect(await answer(at), at).toEqual([404, null]);
    // The day of a month goes with it.
    await set('/2018/09', '/blog');
    await live();
    for (const at of ['/2018/09/03/', '/2018/09/03/page/2/', '/2018/09/']) expect(await answer(at), at).toEqual([301, '/blog']);
    expect(await answer('/2018/09/03/feed/')).toEqual([301, '/blog/feed.xml']);
    for (const at of ['/2018/10/03', '/2018/09/3x', '/2018/09/03/04']) expect(await answer(at), at).toEqual([404, null]);
    // A redirect of the site goes before.
    await set('/2018/*', '/prices');
    await set('/first-steps', undefined, 410);
    await live({ trailingSlash: true });
    expect(await answer('/2018/09/first-steps/')).toEqual([301, '/prices/']);
    expect(await answer('/first-steps')).toEqual([410, null]);
    expect(await answer('/2019/first-steps')).toEqual([301, '/blog/first-steps/']);
    // A number can be a slug, but at the end of an address it is mostly the number of something else, or a year.
    for (const [slug, path] of [['7132'], ['about-us', '/archives/14907'], ['our-boats', '/archives/14908.html'], ['our-harbour', '/index.php/archives/14909'], ['2019']]) await env.ok('entries.create', { type: 'article', title: slug, slug, ...(path ? { path } : {}), fields: { body: '<p>x</p>' } });
    await set('/index.php/2017/05', '/blog');
    await live();
    expect(await answer('/2019/03/7132/')).toEqual([301, '/blog/7132/']);
    // With "index.php" in it an address is the one without.
    for (const [from, to] of [['/index.php/archives/14907', '/archives/14907/'], ['/index.php/archives/14907/feed/', '/archives/14907/'], ['/index.php/2019/first-steps/', '/blog/first-steps/'], ['/index.php/2018/09/x', '/prices/'], ['/prices/index.php', '/prices/'], ['/index.php', '/'], ['/Index.php/', '/']]) expect(await answer(from!), from).toEqual([301, to]);
    // Unless the address here has it itself.
    for (const at of ['/index.php/archives/14909/feed/', '/index.php/archives/14909/page/2/', '/INDEX.PHP/Archives/14909']) expect(await answer(at), at).toEqual([301, '/index.php/archives/14909/']);
    expect(await answer('/index.php/2017/05/03/')).toEqual([301, '/blog/']);
    for (const at of ['/shop/14907', '/shop/14908', '/x/2019']) expect(await answer(at), at).toEqual([404, null]);
  });

  it('and also from those with a name that it had before, unless another one has that name today', async () => {
    await start();
    await live();
    await env.ok('entries.update', { id: 'article-first-steps', slug: 'next-steps' });
    await live();
    for (const at of ['/blog/first-steps', '/first-steps', '/2018/09/first-steps/', '/other/First-Steps/feed/']) expect(await answer(at), at).toEqual([301, '/blog/next-steps']);
    await env.ok('entries.create', { type: 'article', title: 'First steps', slug: 'first-steps', path: '/guides/first-steps', fields: { body: '<p>x</p>' } });
    await live();
    expect(await answer('/2018/09/first-steps/')).toEqual([301, '/guides/first-steps']);
    expect(await answer('/blog/first-steps')).toEqual([301, '/blog/next-steps']);
  });

  it('but not by what a page was called, nor by a redirect that somebody made: those are for their own address, and what was deleted stays deleted', async () => {
    await start();
    for (const season of ['spring', 'autumn']) { await env.ok('pages.create', { slug: season, title: season }); await env.ok('pages.create', { slug: 'registration', title: 'Registration', parent: season, id: `${season}-registration` }); }
    await live();
    await env.ok('pages.update', { id: 'spring-registration', slug: 'sign-up' });
    await env.ok('pages.delete', { id: 'autumn-registration' });
    await env.ok('entries.update', { id: 'category-news', slug: 'reports' });
    const made = [['/hamburg/staff', '/prices/team'], ['/products/default.aspx', '/prices'], ['/old/summer', '/blog/first-steps']] as const;
    for (const [from, to] of made) await set(from, to);
    await live();
    for (const [from, to] of [['/spring/registration', '/spring/sign-up'], ['/blog/category/news', '/blog/category/reports'], ...made]) expect(await answer(from!), from).toEqual([301, to]);
    for (const at of ['/autumn/registration', '/registration', '/category/news', '/munich/staff', '/services/default.aspx', '/2018/summer', '/summer']) expect(await answer(at), at).toEqual([404, null]);
  });

  it('nothing is guessed between two; an article goes before a category, that before a tag or an author unless the address says which, and the language of the address before the other', async () => {
    await start(['en', 'vi']);
    await env.ok('blog.setup', { categories: ['Robin Example'], tags: ['News', 'Winter'], authors: ['Winter'] });
    await env.ok('entries.update', { id: 'category-news', slug: 'reports' });
    await env.ok('entries.create', { type: 'category', title: 'News' });
    await env.ok('entries.update', { id: 'tag-winter', slug: 'cold' });
    await live();
    for (const [from, to] of [['/news/', '/blog/category/news'], ['/robin-example/feed/', '/blog/category/robin-example'], ['/cold', '/blog/tag/cold'], ['/tag/news/', '/blog/tag/news'], ['/author/robin-example/', '/blog/author/robin-example'], ['/category/news/', '/blog/category/news']]) expect(await answer(from!), from).toEqual([301, to]);
    await env.ok('entries.create', { type: 'article', title: 'News', fields: { body: '<p>x</p>' } });
    await env.ok('entries.create', { type: 'article', title: 'Bước đầu', slug: 'first-steps', locale: 'vi', translationOf: 'article-first-steps', fields: { body: '<p>x</p>' } });
    await env.ok('pages.create', { slug: 'draft-only', title: 'Draft', status: 'draft' });
    await live();
    expect(await answer('/2018/news')).toEqual([301, '/blog/news']);
    expect(await answer('/2018/first-steps')).toEqual([301, '/blog/first-steps']);
    expect(await answer('/vi/2018/first-steps')).toEqual([301, '/vi/blog/first-steps']);
    for (const at of ['/x/draft-only', '/x/vi', '/x/en']) expect(await answer(at), at).toEqual([404, null]);
    await env.ok('pages.create', { slug: 'first-steps', title: 'First steps', parent: 'prices' });
    await live();
    expect(await answer('/x/first-steps')).toEqual([404, null]);
    // Below a date WordPress has nothing but articles.
    expect(await answer('/2018/first-steps')).toEqual([301, '/blog/first-steps']);
    expect(await answer('/old/prices/first-steps')).toEqual([301, '/prices/first-steps']);
    expect(await answer('/vi/2018/first-steps')).toEqual([301, '/vi/blog/first-steps']);
  });

  it('a category goes before every article where the address says so: with the folder of categories in it, and alone where articles stand below their categories', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', { categories: ['Guides', 'Tips', 'Web'], tags: ['Boats', 'Tips'], paths: { list: '/journal', category: '/topics/{slug}', tag: '/tag/{slug}' } });
    await env.ok('entries.update', { id: 'category-web', path: '/topics/guides/web' });
    const post = (slug: string, path: string) => env.ok('entries.create', { type: 'article', title: slug, slug, path, id: slug, fields: { body: '<p>x</p>' } });
    for (const [slug, path] of [['guides', '/tips/guides'], ['boats', '/guides/web/boats'], ['tips', '/guides/tips'], ['web', '/tips/web']] as const) await post(slug, path);
    await live();
    await env.ok('entries.update', { id: 'guides', slug: 'our-guides', path: '/tips/our-guides' });
    await env.ok('entries.update', { id: 'boats', slug: 'our-boats', path: '/guides/web/our-boats' });
    await live();
    const leads = async (to: string, ...from: string[]) => { for (const at of from) expect(await answer(at), at).toEqual([301, to]); };
    // The article has this name today, or had it before.
    await leads('/topics/tips', '/tips/', '/category/tips', '/topics/older/tips/', '/Topics/older/Tips');
    await leads('/topics/guides', '/guides/', '/category/guides', '/guides/feed/', '/tag/guides');
    await leads('/topics/guides/web', '/web/', '/topics/web', '/category/guides/web/');
    await leads('/tag/tips', '/label/tag/tips');
    // Alone it is nothing of WordPress; the tag is here, and the article was. Everywhere else WordPress finds the article by its former name.
    await leads('/tag/boats', '/boats');
    await leads('/tips/our-guides', '/tips/guides', '/2018/09/guides/', '/2018/09/30/guides', '/older/guides');
    await leads('/guides/tips', '/2018/09/tips', '/older/tips');
    // In a blog without categories in its addresses the name alone is the article too.
    for (const [id, path] of [['guides', '/our-guides'], ['boats', '/our-boats'], ['tips', '/new-tips'], ['web', '/new-web']]) await env.ok('entries.update', { id, path });
    await live();
    await leads('/our-guides', '/guides');
    await leads('/topics/guides', '/category/guides');
  });
});

describe('an address with something of WordPress behind it, or in other letters', () => {
  const ARTICLE = '/guides/web/first-steps', CATEGORY = '/topics/news';
  /** An article and a category at addresses of their own, the category with two pages; `/category/news` is where it was before. */
  async function moved(patch?: object) {
    await start();
    await env.ok('entries.update', { id: 'article-first-steps', path: ARTICLE });
    await env.ok('entries.update', { id: 'category-news', path: CATEGORY });
    await env.ok('batch', { ops: Array.from({ length: 12 }, (_, n) => ({ cmd: 'entries.create', input: { type: 'article', title: `Note ${n}`, fields: { body: '<p>x</p>', categories: ['category-news'] } } })) });
    await env.ok('entries.create', { type: 'article', title: 'Một bài', path: '/hướng-dẫn/đầu-tiên', fields: { body: '<p>x</p>' } });
    await set('/category/news', CATEGORY);
    await live(patch);
  }
  const leads = async (to: string, ...from: string[]) => { for (const at of from) expect(await answer(at), at).toEqual([301, to]); };

  it.each(['embed', 'feed', 'amp', 'trackback', 'comment-page-2', 'page/2', 'EMBED', 'Comment-Page-12'])('/%s behind an article or a category leads there in one step', async (end) => {
    await moved();
    await leads(ARTICLE, `${ARTICLE}/${end}`, `${ARTICLE}/${end}/`, `/2018/09/first-steps/${end}/`, `/Guides/Web/First-Steps/${end}`);
    if (end !== 'page/2') await leads(CATEGORY, `${CATEGORY}/${end}`, `${CATEGORY}/${end}/`, `/category/news/${end}/`);
    await live({ trailingSlash: true });
    await leads(`${ARTICLE}/`, `${ARTICLE}/${end}`, `${ARTICLE}/${end}/`);
    expect(await answer(`${ARTICLE}/${end}/?utm_source=x`)).toEqual([301, `${ARTICLE}/?utm_source=x`]);
  }, 60_000);

  it('/page/2 leads to that page of the list when it is there, else to the list', async () => {
    await moved();
    for (const at of [`${CATEGORY}/page/2`, `${CATEGORY}/page/2/`]) expect(await answer(at), at).toEqual([200, null]);
    await leads(`${CATEGORY}/page/2`, '/category/news/page/2/', '/2018/news/page/2', '/Topics/News/Page/2', `${CATEGORY}/page/2/amp`);
    await leads(CATEGORY, `${CATEGORY}/page/3`, `${CATEGORY}/page/3/`, `${CATEGORY}/page/1/`, '/category/news/page/99999999999');
    await leads('/', '/page/2');
    await set('/old-list', `${CATEGORY}/page/9`);
    await set('/old/*', `${CATEGORY}/*`);
    await live({ trailingSlash: true });
    await leads(`${CATEGORY}/`, '/old-list', '/old/page/9', `${CATEGORY}/page/9`);
    await leads(`${CATEGORY}/page/2/`, '/old/page/2', '/category/news/page/2');
  });

  it('capital letters lead to the address in small ones, and percent codes count in both', async () => {
    await moved();
    await leads(ARTICLE, '/GUIDES/web/first-steps', '/Guides/Web/First-Steps/');
    await leads('/prices', '/Prices');
    await leads(CATEGORY, '/Category/News/');
    const own = encodeURI('/hướng-dẫn/đầu-tiên');
    for (const at of [own, own.replace(/%[\dA-F]{2}/g, (x) => x.toLowerCase())]) expect((await answer(at))[0], at).toBe(200);
    await leads(own, encodeURI('/HƯỚNG-dẫn/Đầu-tiên'), encodeURI('/HƯỚNG-dẫn/Đầu-tiên/feed/').toLowerCase());
    // Two pages have the name; the rest of the address says which.
    await env.ok('pages.create', { slug: 'first-steps', title: 'First steps', parent: 'prices' });
    await live();
    await leads(ARTICLE, '/Guides/Web/First-Steps');
    expect(await answer('/First-Steps')).toEqual([404, null]);
  });

  it('gives way to a page and a redirect at just that address, and never leads from one redirect to the next', async () => {
    await moved();
    await env.ok('pages.create', { slug: 'feed', title: 'Feed for horses', parent: 'prices' });
    await set(`${ARTICLE}/amp`, '/prices');
    await set(`${ARTICLE}/embed`, undefined, 410);
    await set('/Prices/Team', '/blog');
    await set('/moved', '/moved-again', 302);
    await set('/moved-again', '/2018/First-Steps/feed#top');
    await set('/outside', 'https://example.com/x');
    await set('/gone/*', undefined, 410);
    await live({ trailingSlash: true });
    expect(await answer('/prices/feed/')).toEqual([200, null]);
    await leads('/prices/feed/', '/Prices/Feed', '/prices/feed/amp/');
    await leads('/prices/', `${ARTICLE}/amp/`);
    await leads('/blog/', '/Prices/Team/');
    expect(await answer(`${ARTICLE}/embed/`)).toEqual([410, null]);
    expect(await answer('/moved/feed/')).toEqual([302, `${ARTICLE}/#top`]);
    await leads('https://example.com/x', '/outside/amp/', '/Outside');
    expect(await answer('/gone/x/feed')).toEqual([410, null]);
    for (const at of ['/nothing/amp/', '/2018/09/embed', '/Nothing', '/page/x', '/api/feed', '/media/2019/feed.png']) expect(await answer(at), at).toEqual([404, null]);
  });

  it('an article whose name is such an ending is found by it, when no page stands before it', async () => {
    await moved();
    await env.ok('entries.create', { type: 'article', title: 'AMP', slug: 'amp', fields: { body: '<p>x</p>' } });
    await live();
    await leads('/blog/amp', '/amp', '/2018/09/amp/', '/blog/amp/feed');
    await leads(ARTICLE, `${ARTICLE}/amp`);
  });

  it('/feed of the whole website or of the blog leads to the feed of that language', async () => {
    await start(['en', 'vi']);
    await live({ trailingSlash: true });
    await leads('/blog/feed.xml', '/feed/', '/feed', '/blog/feed/', '/Feed');
    await leads('/vi/blog/feed.xml', '/vi/feed/', '/vi/blog/feed');
    await leads('/prices/', '/prices/feed/');
  });
});

describe('the short addresses of WordPress', () => {
  it('lead to the page, also with more in the query, and the home page answers all others', async () => {
    await start();
    expect(await env.ok('redirects.set', { from: '/?p=14907', to: '/blog/first-steps' })).toEqual({ from: '/?p=14907', to: '/blog/first-steps', code: 301 });
    await set('/?page_id=12', '/old-prices?x=1#top');
    await set('/old-prices', '/prices');
    await set('/?cat=3', undefined, 410);
    await set('/?p=7', '/?p=14907');
    await set('/?feed=rss2', '/blog/feed.xml');
    await live({ trailingSlash: true });
    // WordPress counts articles and pages in one row, and opens each of them by p and by page_id.
    for (const at of ['/?p=14907', '/?page_id=14907', '/?p=7', '/index.php?p=14907', '/index.php/?p=7', '/Index.php?page_id=7']) expect(await answer(at), at).toEqual([301, '/blog/first-steps/']);
    expect(await answer('/?utm_source=a%20b&p=14907&utm_medium=mail')).toEqual([301, '/blog/first-steps/?utm_source=a%20b&utm_medium=mail']);
    for (const at of ['/?page_id=12&q=1', '/?p=12&q=1']) expect(await answer(at), at).toEqual([301, '/prices/?q=1#top']);
    expect(await answer('/?cat=3')).toEqual([410, null]);
    expect(await answer('/?feed=rss2')).toEqual([301, '/blog/feed.xml']);
    for (const at of ['/', '/?feed=atom', '/?p=1', '/?p=149070', '/?p=', '/?q=14907', '/?cat=14907', '/prices/?p=14907', '/?x=1&?p=14907']) expect((await answer(at))[0], at).toBe(200);
    expect((await env.ok('redirects.delete', { from: '/?p=14907' })).deleted).toBe('/?p=14907');
    await live();
    expect((await answer('/?p=14907'))[0]).toBe(200);
  });

  it('stand below the folder of a blog too, with a slash before the "?" or without', async () => {
    await start();
    for (const from of ['/blog/index.php?p=100', '/blog?p=100']) expect(await env.ok('redirects.set', { from, to: '/blog/first-steps' })).toMatchObject({ from: '/blog/?p=100' });
    await set('/ガイド/?page_id=5', '/blog/?p=100');
    await live();
    for (const at of ['/blog/?p=100', '/blog?p=100', '/blog/index.php?p=100', `${encodeURI('/ガイド/')}?page_id=5`]) expect(await answer(at), at).toEqual([301, '/blog/first-steps']);
    expect(await answer('/blog/?a=1&p=100')).toEqual([301, '/blog/first-steps?a=1']);
    expect((await answer('/blog'))[0]).toBe(200);
    for (const at of ['/?p=100', '/blog?p=101']) expect((await answer(at))[1] ?? '', at).not.toContain('first-steps');
    expect((await env.ok('redirects.delete', { from: '/blog?p=100' })).deleted).toBe('/blog/?p=100');
  });
});

it('one name of the site answers, and every other one leads there in one step', async () => {
  await start();
  await set('/old/*', '/prices/*');
  await set('/?p=5', '/blog/first-steps');
  await live({ primaryDomain: 'example.com', redirectToPrimary: true, trailingSlash: true });
  const home = 'https://example.com';
  for (const [at, to] of [
    ['/', '/'], ['/prices/', '/prices/'], ['/prices', '/prices'], ['/prices?a=1&b=%2F', '/prices?a=1&b=%2F'], ['/Prices?a=1', '/prices/?a=1'], ['/prices/team/?a=1', '/prices/team/?a=1'], ['/old/team', '/prices/team/'],
    ['/2018/first-steps?a=1', '/blog/first-steps/?a=1'], ['/2018/First-Steps/amp?a=1', '/blog/first-steps/?a=1'], ['/?p=5&a=1', '/blog/first-steps/?a=1'], ['/nothing/?a=1', '/nothing/?a=1'],
  ]) expect(await answer(at!, 'www.example.com'), at).toEqual([301, home + to]);
  // The page cache holds an answer for each form, so none of them gets the page of the other.
  for (const [at, expected] of [['/prices/', [200, null]], ['/Prices', [301, '/prices/']], ['/prices/', [200, null]], ['/Prices', [301, '/prices/']], ['/prices', [200, null]]] as const) expect(await answer(at, 'example.com'), at).toEqual(expected);
  expect((await answer('/api/nothing', 'www.example.com'))[0]).toBe(404);
  // The admin, the commands, AI agents and health checks answer under every name; so do pages where an installation is set up.
  for (const at of ['/admin/', '/healthz', '/_kz/agent/SKILL.md', '/sitemap.xml']) expect((await answer(at, 'www.example.com'))[0], at).toBe(200);
  for (const [method, at] of [['GET', '/api/commands'], ['POST', '/api/cmd/site.get'], ['POST', '/mcp']]) expect((await env.app.request(at!, { method, headers: { host: 'www.example.com' } })).status, at).toBe(401);
  for (const host of ['localhost', 'localhost:8787', '127.0.0.1', '203.0.113.7:8787', '[::1]:8787', 'unknown.example.net']) expect((await answer('/prices/', host))[0], host).toBe(200);
  await live({ redirectToPrimary: null });
  expect((await answer('/prices/', 'www.example.com'))[0]).toBe(200);
});

it('the main name with or without "www." leads on also when nobody added it, but beside other sites of the server only once it is added', async () => {
  await start();
  await live({ primaryDomain: 'example.com', redirectToPrimary: true });
  const www = async () => [await answer('/prices', 'www.example.com'), (await env.ok('site.get')).everyName], leads = [301, 'https://example.com/prices'];
  expect(await www()).toEqual([leads, true]);
  await env.ok('site.create', { slug: 'other', name: 'Other' });
  expect(await www()).toEqual([[404, null], false]);
  await env.ok('site.domains.add', { domain: 'www.example.com' });
  expect(await www()).toEqual([leads, false]);
});

it('refuses what cannot work, and says what can', async () => {
  await start();
  const refused = async (input: object) => { const { error } = await env.run('redirects.set', input); return [error.code, error.field]; };
  for (const from of ['/old*', '/*/old', '/old/*/x', '/?tag=x', '/?feed=news', '/?p=1&q=2', '/?p=x', '/?author=1', '/a/../b', '/blog/?tag=x', '/old.php?id=3', '/old/*?p=1']) expect(await refused({ from, to: '/prices' }), from).toEqual(['bad_path', 'from']);
  for (const from of ['/admin/*', '/api', '/_kz/*']) expect(await refused({ from, to: '/prices' }), from).toEqual(['address_reserved', 'from']);
  expect(await refused({ from: '/old', to: '/new/*' })).toEqual(['invalid_input', 'to']);
  expect(await refused({ from: '/?p=1', to: '/new/*' })).toEqual(['invalid_input', 'to']);
  expect(await refused({ from: '/old', to: '/prices', code: 410 })).toEqual(['invalid_input', 'to']);
  expect(await refused({ from: '/old' })).toEqual(['invalid_input', 'to']);
  for (const [from, to] of [['/old/*', '/old/*'], ['/?p=1', '/?p=1'], ['/old/?p=1', '/old?p=1'], ['/old', '/old/']]) expect(await refused({ from, to }), from).toEqual(['redirect_loop', 'to']);
  expect((await env.run('redirects.set', { from: '/?tag=x', to: '/prices' })).error.fix).toContain('/?p=14907');
  expect((await env.run('redirects.set', { from: '/old.php?id=3', to: '/prices' })).error.fix).toContain('"/old.php" is led on whatever stands behind it');
});

it('the check names links to what is gone, and folders that lead to nothing', async () => {
  await start();
  await set('/sale/*', undefined, 410);
  await set('/old/*', '/prices/*');
  await set('/x/*', '/nothing/*');
  await set('/?p=5', '/nowhere');
  await set('/?p=20', '/sale/2010');
  await env.ok('sections.create', { id: 'links', page: 'prices', html: hero('links', 'Links', ['/sale/2009', '/old/team', '/2018/first-steps', '/?p=5', '/index.php?p=20', '/?ref=5', '/?p=6', '/nothing-at-all'].map((x) => `<a href="${x}">${x}</a>`).join(' ')) });
  await env.ok('menus.set', { name: 'main', items: [{ label: 'Sale', href: '/sale' }] });
  const { errors, warnings } = await env.ok('validate');
  const found = (list: any[], code: string) => list.filter((x) => x.code === code).map((x) => [x.where, x.data.to]);
  expect(found(errors, 'broken_link')).toEqual([['page:prices', '/nothing-at-all']]);
  expect(found(warnings, 'link_gone')).toEqual([['menu:main:en', '/sale'], ['page:prices', '/sale/2009'], ['page:prices', '/index.php?p=20']]);
  // A short address that leads nowhere keeps nothing from going live: nobody was told of one before.
  expect(warnings.filter((x: any) => x.code === 'broken_link')).toMatchObject([{ where: 'page:prices', message: 'Link to /?p=5 does not resolve.', fix: expect.stringMatching(/ \/\?p=5 leads to \/nowhere: /), data: { to: '/?p=5' } }]);
  expect(warnings.find((x: any) => x.code === 'link_gone')).toMatchObject({ message: 'Menu "main:en" links to /sale, which is gone for good.' });
  expect(warnings.filter((x: any) => x.code === 'redirect_target_missing').map((x: any) => x.data)).toEqual([{ from: '/?p=5', to: '/nowhere' }, { from: '/x/*', to: '/nothing/*' }]);
});

it('a target with a name of the website itself is a path of it, and one from before it had that name counts as one', async () => {
  await start();
  const kept = async (to: string) => (await env.ok('redirects.set', { from: '/old', to })).to, wrong = async () => (await env.ok('validate')).warnings.filter((x: any) => x.code === 'redirect_target_missing').map((x: any) => x.data);
  await set('/contact', 'https://www.example.com/nowhere');
  await set('/round', 'https://example.com/round/');
  expect(await wrong()).toEqual([]);
  await env.ok('site.domains.add', { domain: 'example.com' });
  expect(await wrong()).toEqual([{ from: '/contact', to: '/nowhere' }, { from: '/round', to: '/round/' }]);
  expect((await env.run('redirects.set', { from: '/round', to: 'https://example.com/round/' })).error).toMatchObject({ code: 'redirect_loop', fix: 'https://example.com/round/ is /round/ on this website. Pick another target.' });
  await env.ok('site.update', { patch: { primaryDomain: 'shop.example.org' } });
  for (const [typed, to] of [
    ['https://example.com/prices#fees', '/prices#fees'], ['http://WWW.example.com:80/new/', '/new/'], ['https://www.shop.example.org?a=1', '/?a=1'], ['https://example.com//example.net/x', '/example.net/x'],
    ['https://example.com:8443/mail', 0], ['https://example.org/', 0], ['https://example.com.example.net/', 0], ['https://me@example.com/', 0],
  ] as const) expect(await kept(typed), typed).toBe(to || typed);
  expect(await env.ok('redirects.set', { from: '/old/*', to: 'https://example.com/prices/*' })).toMatchObject({ to: '/prices/*' });
});

it('a page that moves takes the redirects to it along, and leaves alone what is gone', async () => {
  await start();
  await set('/?p=5', '/prices');
  await set('/gone', undefined, 410);
  await live();
  await env.ok('pages.update', { id: 'prices', slug: 'fees' });
  await live();
  const { redirects } = await env.ok('redirects.list');
  expect(redirects).toEqual(expect.arrayContaining([{ from: '/?p=5', to: '/fees', code: 301, auto: false }, { from: '/gone', to: '', code: 410, auto: false }, { from: '/prices', to: '/fees', code: 301, auto: true }]));
  expect(await answer('/?p=5')).toEqual([301, '/fees']);
});

it('the list says which ones wait for a word about an article that stayed behind, until there is one', async () => {
  await start();
  // As an import keeps them: the short address and a former one of an article that it did not bring.
  for (const [from, to] of [['/?p=7', '/2018/roses'], ['/roses', '/2018/roses'], ['/?p=8', '/2018/first-steps'], ['/?p=9', '/prices'], ['/moved', '/nothing']] as const) env.platform.site('demo')!.putRedirect('test', { from, to, code: 301, auto: true });
  await set('/typed', '/2018/roses');
  // A page of another website of that name is not the one that is here.
  await set('/prices', 'https://example.com/prices');
  const states = async () => Object.fromEntries((await env.ok('redirects.list')).redirects.map((r: any) => [r.from, r.state]));
  const none = { '/?p=8': undefined, '/?p=9': undefined, '/moved': undefined, '/typed': undefined, '/prices': undefined };
  expect(await states()).toEqual({ ...none, '/?p=7': 'waiting', '/roses': 'waiting' });
  await set('/2018/roses', undefined, 410);
  expect(await states()).toEqual({ ...none, '/?p=7': undefined, '/roses': undefined, '/2018/roses': undefined });
  await live();
  // Then visitors read at each of them that it is gone.
  for (const path of ['/?p=7', '/roses', '/typed']) expect(await env.ok('preview.render', { path, as: 'live' }), path).toMatchObject({ status: 410 });
});

it('the feed goes with the articles to another folder, and the redirects to it go along', async () => {
  await start();
  await set('/news/rss', '/blog/feed.xml');
  await live();
  const move = async (url: string) => { await env.ok('types.set', { id: 'article', def: { ...env.platform.site('demo')!.types().get('article')!, url } }); await live(); };
  await move('/stories/{slug}');
  for (const at of ['/blog/feed.xml', '/news/rss', '/feed/']) expect(await answer(at), at).toEqual([301, '/stories/feed.xml']);
  expect((await answer('/stories/feed.xml'))[0]).toBe(200);
  await move('/blog/{slug}');
  for (const at of ['/stories/feed.xml', '/news/rss']) expect(await answer(at), at).toEqual([301, '/blog/feed.xml']);
  expect((await answer('/blog/feed.xml'))[0]).toBe(200);
});

describe('the static export', () => {
  const exported = async () => {
    let lines: string[] = [];
    const pages = new Map<string, string>();
    const { redirectsLeft } = await exportSite(env.platform, 'demo', async (path, body) => {
      if (path === '_redirects') lines = String(body).split('\n').filter(Boolean);
      else if (path.endsWith('.html')) pages.set(path, String(body));
    }, { origin: 'https://demo.test' });
    return { lines, pages, left: Object.fromEntries(redirectsLeft.flatMap(({ why, from }) => from.map((x) => [x, why]))) };
  };

  /** What leads the endings of WordPress on, for every page. */
  const ends = (slash: string, not?: string) => ['feed', 'embed', 'amp', 'trackback', 'comment-page-:n', 'page/:n'].filter((x) => x !== not).flatMap((x) => [`/*/${x} /:splat${slash} 301`, `/*/${x}/ /:splat${slash} 301`]);

  it('has what its host can follow, each address in every spelling, and names the rest', async () => {
    await start();
    for (const [from, to, code] of [
      ['/old-prices', '/prices'], ['/chain', '/old-prices#top'], ['/ガイド', '/chain', 302], ['/old.html', 'https://example.com/x'], ['/old/*', '/prices/*'], ['/old/deep/er/*', '/chain'], ['/wp-content/uploads/*', '/media/*'],
      ['/prices', '/blog'], ['/prices/*', '/blog'], ['/ring', '/round'], ['/round', '/ring'], ['/r/*', '/r/r/*'], ['/?p=5', '/prices'], ['/gone', undefined, 410], ['/gone/*', undefined, 410], ['/*', '/'],
    ] as const) await set(from, to, code);
    await live();
    const { lines, pages, left } = await exported();
    // The redirect of /prices, which has a page, may be kept in browsers: what leads there shows the page itself, as on a server.
    expect([pages.get('old-prices.html') === pages.get('prices.html'), (await answer('/old-prices'))[0]]).toEqual([true, 200]);
    expect(lines).toEqual([
      '/chain /prices#top 301', '/old.html https://example.com/x 301', '/old /prices 301', '/old/deep/er /prices#top 301', '/prices/ /prices 301', '/wp-content/uploads / 301', '/%E3%82%AC%E3%82%A4%E3%83%89 /prices#top 302',
      '/chain/ /prices#top 301', '/old/ /prices 301', '/old/deep/er/ /prices#top 301', '/wp-content/uploads/ / 301',
      '/%e3%82%ac%e3%82%a4%e3%83%89 /prices#top 302', '/%E3%82%AC%E3%82%A4%E3%83%89/ /prices#top 302', '/%e3%82%ac%e3%82%a4%e3%83%89/ /prices#top 302',
      // The home page and the blog go before "/*" also with these endings.
      ...[['/feed', '/blog/feed.xml'], ['/embed', '/'], ['/amp', '/'], ['/trackback', '/'], ['/blog/feed', '/blog/feed.xml']].flatMap(([from, to]) => [`${from} ${to} 301`, `${from}/ ${to} 301`]),
      '/old/deep/er/* /prices#top 301', '/wp-content/uploads/* /media/:splat 301', '/old/* /prices/:splat 301', ...ends(''),
    ]);
    expect(Object.keys(left).sort()).toEqual(['/*', '/?p=5', '/gone', '/gone/*', '/prices/*', '/r/*', '/ring', '/round', '/wp-content/uploads/*']);
    expect([left['/?p=5'], left['/gone/*'], left['/r/*'], left['/prices/*'], left['/wp-content/uploads/*']]).toEqual([expect.stringContaining('"?"'), expect.stringContaining('410'), 'It leads in a circle.', expect.stringContaining('before it looks for pages'), expect.stringContaining('photo-300x200.jpg')]);
  });

  it('leads the feed on, and leaves an ending to the pages that have it themselves', async () => {
    await start();
    await env.ok('pages.create', { slug: 'amp', title: 'Amp repair', parent: 'prices' });
    await live({ trailingSlash: true });
    const both = (from: string, to: string) => [`${from}/ ${to} 301`, `${from} ${to} 301`];
    expect((await exported()).lines).toEqual([...both('/feed', '/blog/feed.xml'), ...both('/embed', '/'), ...both('/amp', '/prices/amp/'), ...both('/trackback', '/'), ...both('/blog/feed', '/blog/feed.xml'), ...ends('/', 'amp')]);
    await env.ok('pages.delete', { id: 'amp' });
    await env.ok('batch', { ops: Array.from({ length: 12 }, (_, n) => ({ cmd: 'entries.create', input: { type: 'article', title: `Note ${n}`, fields: { body: '<p>x</p>' } } })) });
    await live();
    expect((await exported()).lines.slice(10)).toEqual(ends('/', 'page/:n'));
  });

  it('writes the form that the site has first, and names what is more than the host reads', async () => {
    await start();
    const site = env.platform.site('demo');
    site.db.transaction(() => { for (let n = 1000; n < 2100; n++) site.putRedirect('test', { from: `/n-${n}`, to: '/prices', code: 301, auto: false }); });
    await live({ trailingSlash: true });
    const { lines, left } = await exported();
    expect([lines[0], lines[1099], lines[1100], lines[1999], ...lines.slice(2000)]).toEqual(['/n-1000/ /prices/ 301', '/n-2099/ /prices/ 301', '/n-1000 /prices/ 301', '/n-1899 /prices/ 301', ...ends('/')]);
    expect([Object.keys(left).length, left['/n-1900'], left['/n-1899']]).toEqual([200, expect.stringContaining('2000 lines'), undefined]);
  });
});

it('thousands of redirects and pages are not gone through for each address', async () => {
  await start();
  const site = env.platform.site('demo'), data = site.loadDraft(), article = site.entry('article-first-steps')!;
  data.redirects = Array.from({ length: 3000 }, (_, n) => ({ from: n % 3 ? `/old/${n}/page` : `/f/${n}/*`, to: n % 3 ? '/prices' : '/prices/*', code: 301, auto: false }));
  data.entries = Array.from({ length: 1000 }, (_, n) => ({ ...article, id: `a-${n}`, slug: `a-${n}` }));
  const table = buildUrlTable(data);
  expect([table.redirectOf('/f/2997/team')?.to, table.redirectOf('/old/2999/page')?.to, table.redirectOf('/2018/a-999')?.to, table.redirectOf('/x/y/z')]).toEqual(['/prices/team', '/prices', '/blog/a-999', undefined]);
  expect(await quickest(() => { for (let n = 0; n < 3000; n++) for (const at of [`/f/${n - (n % 3)}/team`, `/2018/a-${n}/feed`, `/Nonsense/${n}/x/page/${n}`]) table.redirectOf(at); })).toBeLessThan(1000);
});
