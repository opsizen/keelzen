// Addresses that end with "/" (settings.trailingSlash), as many former websites have them: every address that the site writes, and every request.
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { UrlTable } from '../src/core/urls.js';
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

describe('an address that somebody typed without a slash at its beginning', () => {
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const text = (id: string, inner: string) => hero(id, id, inner);
  async function typed(patch: object = {}) {
    env = await makeEnv({ locales: ['en', 'vi'] });
    for (const path of ['one.png', 'large.png']) await env.ok('media.upload', { path, data: PNG, alt: 'x' });
    await env.ok('blog.setup', { categories: ['News'], authors: ['Robin Example'] });
    for (const [slug, parent] of [['about'], ['team'], ['services'], ['tires', 'services'], ['prices', 'services']]) await env.ok('pages.create', { slug, title: slug, ...(parent ? { parent } : {}) });
    const vi = await env.ok('pages.create', { slug: 'doi-ngu', title: 'Đội ngũ', locale: 'vi', translationOf: 'team' });
    await env.ok('components.set', { name: 'note', html: '<p class="note"><a href="team">The team</a> <img src="media/one.png" alt=""></p>' });
    await env.ok('sections.create', { id: 'about-text', page: 'about', html: text('about-text', '<a href="team">1</a><a href="./team?x=1#top">2</a><a href="../team">3</a><a href="services/tires">4</a><img src="media/one.png" mobile-src="media/large.png" alt=""><a href="#top">5</a><a href="?x=1">6</a><a href="mailto:a@example.com">7</a><a href="//example.com/a">8</a><a href="/team">9</a><my-map src="paris"></my-map><kz-component name="note"></kz-component><kz-slot name="search" results="team"></kz-slot>') });
    await env.ok('sections.create', { id: 'tires-text', page: 'tires', html: text('tires-text', '<a href="prices">1</a><a href="../team">2</a><a href="team">3</a><kz-component name="note"></kz-component>') });
    await env.ok('sections.create', { id: 'team-text', page: 'team', html: text('team-text', '<kz-slot name="search"></kz-slot>') });
    await env.ok('sections.create', { id: 'team-vi', page: vi.id, html: text('team-vi', '<kz-component name="note"></kz-component>') });
    await env.ok('entries.create', { type: 'article', title: 'First', fields: { body: '<p><a href="second">Next</a></p><p><img src="media/one.png" alt=""></p>', categories: ['news'] } });
    await env.ok('entries.create', { type: 'article', title: 'Second', fields: { body: '<p>x</p>', categories: ['news'] } });
    await env.ok('site.update', { patch: { name: 'Demo', ...patch } });
  }
  /** Where the links with these texts lead, and which pictures there are, at an address and at its other form: they have to be the same. */
  async function at(path: string) {
    const [one, two] = [await get(path), await get(`${path}/`)];
    expect([one.status, two.status, two.html], path).toEqual([200, 200, one.html]);
    const main = one.html.slice(one.html.indexOf('<main'), one.html.indexOf('</main'));
    return { links: [...main.matchAll(/<a href="([^"]*)"[^>]*>(?:\d|Next|The team)</g)].map((m) => m[1]), files: [...main.matchAll(/<(?:img|source)[^>]* (?:src|srcset)="([^" ]*)/g)].map((m) => m[1]), html: one.html };
  }

  /** What the check says of links and pictures, without an error. */
  async function said(): Promise<any[]> {
    const { errors, warnings } = await env.ok('validate');
    expect(errors).toEqual([]);
    return warnings.filter((x: any) => /^(?:broken_link|link_gone|image_missing)$/.test(x.code));
  }

  it('leads from both addresses of a page to the same place, where it led from the one without the slash', async () => {
    await typed();
    expect(await said()).toEqual([]);
    await env.ok('publish', {});
    const about = await at('/about');
    expect(about.links).toEqual(['/team', '/team?x=1#top', '/team', '/services/tires', '#top', '?x=1', 'mailto:a@example.com', '//example.com/a', '/team', '/team']);
    expect(about.files).toEqual(['/media/large.png', '/media/one.png', '/media/one.png']);
    for (const x of ['action="/team"', '<my-map src="paris">']) expect(about.html).toContain(x);
    // Beside the page, else from the root: a component stands on pages of every depth.
    expect(await at('/services/tires')).toMatchObject({ links: ['/services/prices', '/team', '/team', '/team'], files: ['/media/one.png'] });
    expect((await at('/vi/doi-ngu')).links).toEqual(['/vi/doi-ngu']);
    expect(await at('/blog/first')).toMatchObject({ links: ['/blog/second'], files: ['/media/one.png'] });
    // What is stored stays as it was typed. Menus and the stylesheet take no such address.
    expect((await env.ok('components.get', { name: 'note' })).html).toContain('<a href="team">The team</a> <img src="media/one.png"');
    expect((await env.run('menus.set', { name: 'main', items: [{ label: 'Team', href: 'team' }] })).error.message).toContain('must start with');
    expect((await env.run('theme.setCss', { css: '.a{background:url(media/one.png)}' })).error.code).toBe('unsafe_css');
  });

  it('starts where the addresses of the site have the slash', async () => {
    await typed({ trailingSlash: true });
    await env.ok('pages.create', { slug: 'team', id: 'about-team', title: 'Team of the page', parent: 'about' });
    await env.ok('publish', {});
    expect((await at('/about')).links.slice(0, 4)).toEqual(['/about/team/', '/about/team/?x=1#top', '/team/', '/services/tires/']);
    expect((await at('/blog/first')).links).toEqual(['/blog/second/']);
  });

  it('changes nothing but the address of a picture, which is as large as its author has made it, also where the design looks for it', async () => {
    env = await makeEnv({ images: 'sharp' });
    for (const [name, width, height] of [['logo', 400, 200], ['shop', 1200, 676]] as const) {
      await env.ok('media.upload', { path: `${name}.png`, data: (await sharp({ create: { width, height, channels: 3, background: '#57a' } }).png().toBuffer()).toString('base64'), alt: `The ${name}` });
    }
    // A width alone, once small and once of a large file; two in a line; one in a box of the design; a class and both sizes.
    const pieces = (m: string) => [`<img src="${m}logo.png" width="120">`, `<img src="${m}shop.png" width="300">`, `<img src="${m}shop.png" width="200" alt="a"><img src="${m}shop.png" width="200" alt="b">`, `<span class="logos"><img src="${m}logo.png" alt=""></span>`, `<img class="wide" src="${m}shop.png" width="300" height="169">`];
    const lists = '<picture><source srcset="media/shop.png 2x, media/logo.png" media="(min-width:600px)"><img src="media/logo.png" alt=""></picture>';
    await env.ok('pages.create', { slug: 'about', title: 'About' });
    // The first picture of a page has other marks, so it is none of these.
    await env.ok('sections.create', { id: 'about-text', page: 'about', html: text('about-text', ['<img src="/media/logo.png" alt="">', ...pieces('media/'), ...pieces('/media/'), lists].map((x) => `<div class="x">${x}</div>`).join('')) });
    await env.ok('blog.setup', { categories: ['News'], authors: ['Robin Example'] });
    await env.ok('entries.create', { type: 'article', title: 'First', fields: { body: '<p><img src="media/shop.png"></p><p><a href="media/shop.png"><img src="media/logo.png"></a></p><p><img src="/media/shop.png"></p>', categories: ['news'] } });
    await env.ok('publish', {});
    const { html } = await at('/about'), rest = ' loading="lazy" decoding="async">', [, ...all] = [...html.matchAll(/<div class="x">(.*?)<\/div>/g)].map((m) => m[1]!);
    expect(all.slice(0, 5)).toEqual([
      `<img src="/media/logo.png" width="120" alt="The logo"${rest}`, `<img src="/media/shop.png" width="300" alt="The shop"${rest}`, `<img src="/media/shop.png" width="200" alt="a"${rest}<img src="/media/shop.png" width="200" alt="b"${rest}`,
      `<span class="logos"><img src="/media/logo.png" alt=""${rest}</span>`, `<img class="wide" src="/media/shop.png" width="300" height="169" alt="The shop"${rest}`,
    ]);
    // With the slash it has the sizes for each screen and the place of the whole file, as always.
    expect(all.slice(5, 10).map((x) => [x.includes('<picture><source type="image/avif" srcset='), /<img [^>]*width="(\d+)"/.exec(x)?.[1]])).toEqual([[true, '400'], [true, '1200'], [true, '1200'], [true, '400'], [true, '300']]);
    expect(all[10]).toContain('<source srcset="/media/shop.png 2x, /media/logo.png" media="(min-width:600px)"><img src="/media/logo.png" alt=""');
    const article = (await at('/blog/first')).html, [body = ''] = /<p><(?:img|picture)[^]*data-large[^>]*>/.exec(article) ?? [];
    expect([...body.matchAll(/<(?:img|a) [^>]*>/g)].map((m) => [/ (?:src|href)="([^"]*)"/.exec(m[0])![1], / data-large="([^"]*)"/.exec(m[0])?.[1]])).toEqual([['/media/shop.png', undefined], ['/media/shop.png', undefined], ['/media/logo.png', undefined], ['/media/shop.png', '1200 676']]);
  });

  it('is read as a browser reads it', () => {
    const from = (typed: string) => new UrlTable('en').fromRoot(typed, '/about');
    expect([' team ', 'te\nam', '..//team', './/team', '..'].map(from)).toEqual(['/team', '/team', '/team', '/team', '/']);
    for (const other of ['mailto\n:a@example.com', 'ht\ttps://example.com/a', 'http\n://', '\n/team', '\x01//example.com', '#top\n']) expect(from(other)).toBe(other);
  });

  it('is named when nothing is there, and lets the site publish', async () => {
    await typed();
    await env.ok('sections.create', { id: 'tires-more', page: 'tires', html: text('tires-more', '<a href="nowhere">1</a><img src="media/gone.png" alt=""><img src="lost.png" alt=""><img src="uploads/one.png" alt="">').replace(/h1/g, 'h2') });
    await env.ok('redirects.set', { from: '/uploads/*', to: '/media/*' });
    const all = await said();
    expect(all.map((x) => [x.code, x.data.to ?? x.data.file])).toEqual([['image_missing', '/media/gone.png'], ['image_missing', '/services/lost.png'], ['broken_link', '/services/nowhere']]);
    expect(all.map((x) => x.message)).toEqual(['No media file media/gone.png', 'No media file lost.png', 'Link to /services/nowhere, typed as "nowhere", does not resolve.']);
    await env.ok('publish', {});
  });
});
