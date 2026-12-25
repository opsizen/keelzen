// Addresses that end with "/" (settings.trailingSlash), as many former websites have them: every address that the site writes, and every request.
import { afterEach, describe, expect, it } from 'vitest';
import { exportSite } from '../src/export/static.js';
import { hero, makeEnv, type Env } from './helpers.js';

let env: Env;
afterEach(() => env.close());

const get = async (path: string) => { const r = await env.get(path); return { status: r.status, to: r.headers.get('location'), html: await r.text(), cache: r.headers.get('cache-control') }; };
const answer = async (path: string) => { const { status, to } = await get(path); return [status, to]; };
/** The addresses of this site in a page or a file, in links and in what machines read; those of files and of the server have no slash. */
const inside = (html: string) => new Set([...html.matchAll(/(?:href|content|action)="(?:https:\/\/demo\.test)?(\/[^"]*)"|"https:\/\/demo\.test(\/[^"]*)"|<(?:loc|link)>https:\/\/demo\.test([^<]*)<|\(https:\/\/demo\.test([^)]*)\)/g)]
  .map((m) => (m[1] ?? m[2] ?? m[3] ?? m[4])!.replace(/[?#].*$/, '')).filter((x) => !/^\/(?:_kz|media)\/|\.\w+$/.test(x)));

async function start(patch: object = { trailingSlash: true }) {
  env = await makeEnv({ locales: ['en', 'ja'] });
  await env.ok('blog.setup', { categories: [{ en: 'News', ja: 'お知らせ' }], authors: ['Robin Example'] });
  const { html } = await env.ok('sections.get', { id: 'blog-list' });
  await env.ok('sections.update', { id: 'blog-list', html: html.replace(/per-page="\d+"/, 'per-page="3"') });
  await env.ok('pages.create', { slug: 'about', title: 'About' });
  await env.ok('pages.create', { slug: 'team', title: 'Team', parent: 'about' });
  await env.ok('forms.create', { preset: 'contact' });
  await env.ok('components.set', { name: 'note', html: '<p><a href="/about/team">The team</a></p>' });
  await env.ok('sections.create', { id: 'about-text', page: 'about', html: hero('about-text', 'About', '<kz-slot name="breadcrumb"></kz-slot><kz-component name="note"></kz-component><kz-form name="contact"></kz-form>') });
  await env.ok('sections.create', { id: 'team-text', page: 'team', html: hero('team-text', 'Team', '<kz-slot name="breadcrumb"></kz-slot><a href="/about?from=team#top" data-x=\'1\'>About</a> <a href="https://example.com/about">Out</a> <a href="https://salon.example/about#top">Copied</a> <a href="/media/x.pdf">File</a> <a href="/blog/feed.xml">Feed</a>') });
  await env.ok('menus.set', { name: 'main', items: [{ label: 'About', href: '/about', children: [{ label: 'Team', href: '/about/team/' }] }, { label: 'Blog', href: '/blog' }, { label: 'Page 2', href: '/blog/page/2' }] });
  await env.ok('site.update', { patch: { header: { cta: { label: 'About us', href: '/about#top' } }, announcement: { text: 'New', href: '/blog' }, business: { address: { street: '1 Main St' }, directionsUrl: '/about' }, ...patch } });
  for (let n = 1; n <= 7; n++) await env.ok('entries.create', { type: 'article', title: `Article ${n}`, date: `2026-12-0${n}`, fields: { body: `<p>Read <a href="/blog/article-1">the first</a>.</p>`, categories: ['news'], author: 'robin-example' }, ...(n === 7 ? { path: '/old/ガイド/first.html' } : n === 6 ? { path: '/old/ガイド/last' } : {}) });
  await env.ok('entries.create', { type: 'article', title: '最初', locale: 'ja', translationOf: 'article-article-6', path: '/ja/ガイド/最初', fields: { body: '<p>x</p>', categories: ['news'] } });
  await env.ok('publish', { force: true });
}

describe('with the slash at the end', () => {
  it('no address that the site writes leads through a redirect, and each has its slash', async () => {
    await start();
    const locs = [...(await get('/sitemap.xml')).html.matchAll(/<loc>https:\/\/demo\.test([^<]*)</g)].map((m) => m[1]!);
    expect(locs).toEqual(expect.arrayContaining(['/', '/ja/', '/about/', '/about/team/', '/blog/', '/blog/article-1/', '/blog/category/news/', encodeURI('/old/ガイド/first.html'), encodeURI('/old/ガイド/last/'), encodeURI('/ja/ガイド/最初/')]));
    const seen = new Set<string>(), todo = [...locs, '/blog/page/2/', '/llms.txt', '/blog/feed.xml'];
    for (const at of todo) {
      if (seen.has(at)) continue;
      seen.add(at);
      const { status, html } = await get(at);
      expect([at, status]).toEqual([at, 200]);
      if (!/\.\w+$/.test(at) || at.endsWith('.html')) expect(html, at).toContain(`<link rel="canonical" href="https://demo.test${at}">`);
      for (const link of inside(html)) { expect(link, at).toMatch(/\/$/); if (!seen.has(link)) todo.push(link); }
    }
    expect([...seen]).toEqual(expect.arrayContaining(['/blog/page/3/', '/blog/author/robin-example/']));
    const { html } = await get('/about/team/');
    expect(html).toContain('<a href="/about/?from=team#top" data-x="1">');
    expect(html).toMatch(/<a href="\/about\/team\/" aria-current="page">Team</);
    expect((await get('/about/')).html).toContain('name="_kz_page" value="/about/"');
  });

  // Many a website led one of the two forms to the other and did not say for how long, so browsers keep that for good. Led back there, such a visitor would go in a circle.
  it('an address without it shows the same page, which names the one with it as its own', async () => {
    await start();
    for (const at of ['/about', '/about/team', '/ja', '/blog', '/blog/page/2', '/blog/article-1', '/blog/category/news', encodeURI('/old/ガイド/last'), encodeURI('/ja/ガイド/最初')]) {
      const { status, html } = await get(`${at}?utm_source=x`);
      expect([at, status]).toEqual([at, 200]);
      expect(html, at).toBe((await get(`${at}/`)).html);
      for (const own of ['<link rel="canonical" href', 'property="og:url" content']) expect(html, at).toContain(`${own}="https://demo.test${at}/"`);
    }
    // Another name of the website leads to its main one first.
    await env.ok('site.domains.add', { domain: 'www.salon.example' });
    await env.ok('site.update', { patch: { primaryDomain: 'salon.example', redirectToPrimary: true } });
    await env.ok('publish', { force: true });
    expect((await env.get('/about?x=1', 'www.salon.example')).headers.get('location')).toBe('https://salon.example/about?x=1');
    const there = await env.get('/about?x=1', 'salon.example');
    expect([there.status, await there.text()]).toEqual([200, expect.stringContaining('<link rel="canonical" href="https://salon.example/about/">')]);
  });

  it('leads everything else there in one step, with its query, and finds nothing where nothing is', async () => {
    await start();
    for (const [from, to] of [['//about//', '/about/'], ['//about', '/about/'], ['/About', '/about/'], ['/x/article-1', '/blog/article-1/'], [encodeURI('/JA/ガイド/最初'), encodeURI('/ja/ガイド/最初/')], ['/blog/feed.xml/', '/blog/feed.xml']])
      for (const query of ['', '?utm_source=x&b=%2F']) expect(await answer(from! + query), from).toEqual([301, to! + query]);
    for (const at of ['/nothing', '/nothing/', '/nothing/page/9/']) expect(await answer(at), at).toEqual([404, null]);
    for (const at of ['/blog/page/9', '/blog/page/9/']) expect(await answer(at), at).toEqual([301, '/blog/']);
    // A browser that kept the answer would go in a circle when a redirect is changed.
    expect((await get('/About')).cache).toBe('public, max-age=0, must-revalidate');
    // By a link that somebody copied with the main name as well.
    await env.ok('site.update', { patch: { primaryDomain: 'salon.example' } });
    await env.ok('redirects.set', { from: '/who', to: 'https://salon.example/about' });
    await env.ok('publish', { force: true });
    expect(await answer('/who')).toEqual([301, '/about/']);
    const { html } = await get('/about/team/');
    for (const to of ['https://salon.example/about/#top', 'https://example.com/about']) expect(html).toContain(`<a href="${to}">`);
  });

  it('is in the static export too, and a preview shows a page by either address', async () => {
    await start();
    const files = new Map<string, string>();
    await exportSite(env.platform, 'demo', async (path, body) => { files.set(path, String(body)); }, { origin: 'https://demo.test' });
    for (const file of ['index.html', 'ja/index.html', 'about/index.html', 'about/team/index.html', 'blog/page/2/index.html', 'blog/feed.xml', 'old/ガイド/last/index.html', 'old/ガイド/first.html.html', 'ja/ガイド/最初/index.html', '404.html']) expect(files.has(file), file).toBe(true);
    expect(files.has('about.html')).toBe(false);
    expect(files.get('about/index.html')).toBe((await get('/about/')).html);
    for (const path of ['/about', '/about/']) expect((await env.ok('preview.render', { path })).status, path).toBe(200);
    const headers = { authorization: `Bearer ${env.token(['read'])}` };
    for (const path of ['/about', '/about/']) expect((await env.get(`/_kz/preview${path}?site=demo`, 'demo.test', headers)).status, path).toBe(200);
  });
});

it('without the setting an address with it shows the same page as well, which names the one without it as its own', async () => {
  await start({});
  const own = ['/about', '/about/team', '/ja', '/blog', '/blog/page/2', '/blog/article-1', '/blog/category/news', '/old/ガイド/last', '/old/ガイド/first.html', '/ja/ガイド/最初'].map((x) => encodeURI(x));
  for (const at of own) {
    const { status, html } = await get(`${at}/?utm_source=x`);
    expect([at, status]).toEqual([at, 200]);
    expect(html, at).toBe((await get(at)).html);
    for (const x of ['<link rel="canonical" href', 'property="og:url" content']) expect(html, at).toContain(`${x}="https://demo.test${at}"`);
  }
  // Nothing that the site writes has it.
  const locs = [...(await get('/sitemap.xml')).html.matchAll(/<loc>https:\/\/demo\.test([^<]*)</g)].map((m) => m[1]!);
  expect(locs).toEqual(expect.arrayContaining(own.filter((x) => !x.includes('/page/'))));
  expect([...locs, ...inside((await get('/blog/')).html), ...inside((await get('/blog/feed.xml')).html), ...inside((await get('/llms.txt')).html)].filter((x) => x !== '/' && x.endsWith('/') && x !== '/about/team/')).toEqual([]);
  for (const [from, to] of [['//about/', '/about'], ['/About/', '/about'], ['/x/article-1/', '/blog/article-1'], ['/blog/feed.xml/', '/blog/feed.xml'], ['/index.php/about/', '/about']]) expect(await answer(`${from}?utm_source=x&b=%2F`), from).toEqual([301, `${to}?utm_source=x&b=%2F`]);
  const { html } = await get('/about/team');
  expect(html).toContain('<link rel="canonical" href="https://demo.test/about/team">');
  // What somebody wrote stays as it was written.
  expect(html).toContain('<a href="/about?from=team#top" data-x=\'1\'>');
  expect(html).toContain('href="/about/team/"');
  expect((await env.ok('site.get')).settings).not.toHaveProperty('trailingSlash');
});
