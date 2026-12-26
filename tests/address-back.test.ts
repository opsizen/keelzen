// A page that gets a former address back. Earlier releases did not say for how long a redirect counts, so browsers keep those for good, and each visitor has kept other ones.
import { afterEach, describe, expect, it } from 'vitest';
import { exportSite } from '../src/export/static.js';
import { hero, makeEnv, type Env } from './helpers.js';

let env: Env;
afterEach(() => env.close());

const answer = async (path: string) => { const r = await env.get(path); return [r.status, r.headers.get('location')]; };
const publish = () => env.ok('publish', { force: true });
const rename = async (id: string, slug: string) => { await env.ok('pages.update', { id, slug }); await publish(); };
/** What an earlier release answered: one step for just that address, and none for what has a slash at its end but that without it. */
const answered = async () => new Map((await env.ok('redirects.list')).redirects.filter((r: any) => r.code === 301 && !r.from.includes('*')).map((r: any) => [r.from, r.to]) as [string, string][]);

/** Goes where a browser goes that has kept these redirects, and asks the server for the rest; undefined: in a circle. */
async function visit(from: string, kept: Map<string, string>): Promise<{ at: string; status: number; html: string } | undefined> {
  for (let at = from, steps = 0; steps < 20; steps++) {
    const path = at.replace(/#.*/, ''), before = kept.get(path), r = before === undefined ? await env.get(path) : undefined, to = before ?? r!.headers.get('location');
    if (to === null) return { at, status: r!.status, html: await r!.text() };
    at = to;
  }
  return undefined;
}
/** Every choice of what a browser can have kept: of each address one of the answers that it ever had, or none. */
function choices(had: Map<string, string>[]): Map<string, string>[] {
  const each = new Map<string, Set<string>>();
  for (const [from, to] of had.flatMap((x) => [...x])) each.set(from, (each.get(from) ?? new Set()).add(to));
  return [...each].reduce<Map<string, string>[]>((all, [from, to]) => all.flatMap((x) => [x, ...[...to].map((y) => new Map([...x, [from, y]]))]), [new Map()]);
}
/** The files of a static copy, by their names. */
async function copy(): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  await exportSite(env.platform, 'demo', async (path, body) => { files.set(path, String(body)); }, { origin: 'https://demo.test' });
  return files;
}
/** Whatever a browser has kept, it opens the page of this heading at each of these addresses, which names its own one. */
async function opens(had: Map<string, string>[], pages: Record<string, [heading: string, own: string]>): Promise<void> {
  const all = choices(had);
  for (const kept of all) for (const [from, [heading, own]] of Object.entries(pages)) {
    const got = await visit(from, kept), what = `${from} with ${JSON.stringify([...kept])}`;
    expect(got?.status, what).toBe(200);
    expect(got!.html, what).toContain(`<h1>${heading}</h1>`);
    expect(got!.html, what).toContain(`<link rel="canonical" href="https://demo.test${own}">`);
  }
}

/** The page /workshop with /workshop/directions below it, and a redirect of the owner from /shop to it. */
async function start(patch: object = {}) {
  env = await makeEnv();
  await env.ok('pages.create', { slug: 'workshop', title: 'Workshop' });
  await env.ok('pages.create', { slug: 'directions', title: 'Directions', parent: 'workshop' });
  await env.ok('sections.create', { id: 'shop-text', page: 'workshop', html: hero('shop-text', 'Workshop', '<p><a href="/workshop/directions">The way</a></p>') });
  await env.ok('sections.create', { id: 'way-text', page: 'directions', html: hero('way-text', 'Directions') });
  await env.ok('redirects.set', { from: '/shop', to: '/workshop' });
  await env.ok('site.update', { patch });
  await publish();
}

describe.each([['without', {}, ''], ['with', { trailingSlash: true }, '/']])('%s a slash at the end', (_, patch, end) => {
  const closed = (all: string[]) => new Map(all.map((x) => [`${x}/`, x]));

  it('renamed and back again: each visitor finds the page and those below it at every address that they had', async () => {
    await start(patch);
    const had = [await answered()];
    await rename('workshop', 'about');
    had.push(await answered(), closed(['/about', '/workshop']));
    // What somebody links to by the name that it has now.
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Home', '<p><a href="/about">1</a><a href="/about/directions/#map">2</a><a href="/shop?from=home">3</a><a href="https://example.com/about">4</a></p>') });
    await env.ok('menus.set', { name: 'main', items: [{ label: 'Shop', href: '/about' }, { label: 'Way', href: '/shop/directions' }] });
    await rename('workshop', 'workshop');
    const shop: [string, string] = ['Workshop', `/workshop${end}`], way: [string, string] = ['Directions', `/workshop/directions${end}`];
    await opens(had, { '/workshop': shop, '/workshop/': shop, '/about': shop, '/about/': shop, '/shop': shop, '/workshop/directions': way, '/about/directions': way, '/about/directions/': way });
    // Everybody else gets it there too, and the website names the one address everywhere.
    expect(await answer('/about')).toEqual([200, null]);
    expect(await (await env.get('/about')).text()).toBe(await (await env.get('/workshop')).text());
    const map = await (await env.get('/sitemap.xml')).text();
    expect(map).toContain(`<loc>https://demo.test/workshop${end}</loc>`);
    expect(map).not.toContain('about');
    const home = await (await env.get('/')).text();
    expect([...home.matchAll(/<a href="([^"]*)">(?:\d|Shop|Way)</g)].map((m) => m[1])).toEqual([`/workshop${end}`, '/shop/directions', `/workshop${end}`, '/shop/directions', `/workshop${end}`, `/workshop/directions${end}#map`, `/workshop${end}?from=home`, 'https://example.com/about']);
    expect(await (await env.get('/about')).text()).toContain(`<a href="/workshop${end}" aria-current="page">Shop</a>`);
    // A program that looks where an address leads reads it all the same.
    for (const [path, location] of [['/about', `/workshop${end}`], ['/about/directions/', `/workshop/directions${end}`], ['/shop', `/workshop${end}`]]) expect(await env.ok('preview.render', { path, as: 'live' }), path).toMatchObject({ status: 200, location });
    expect(await env.ok('preview.render', { path: '/workshop', as: 'live' })).not.toHaveProperty('location');
    // The list says which redirects are there for that alone.
    const states = Object.fromEntries((await env.ok('redirects.list')).redirects.map((r: any) => [r.from, r.state]));
    expect(states).toEqual({ '/workshop': 'back', '/workshop/directions': 'back', '/about': undefined, '/about/directions': undefined, '/shop': undefined });
    // A static copy has the same page there, and leads nobody back from there.
    const files = await copy(), file = (path: string) => files.get(end ? `${path}/index.html` : `${path}.html`);
    expect([file('about'), file('shop'), file('about/directions')]).toEqual([file('workshop'), file('workshop'), file('workshop/directions')]);
    expect(file('about')).toContain('<h1>Workshop</h1>');
    expect(files.get('_redirects')).not.toMatch(/^\/(?:about|shop|workshop)/m);
  });

  it('three names one after the other', async () => {
    await start(patch);
    const had = [await answered(), closed(['/workshop'])];
    for (const slug of ['about', 'studio']) { await rename('workshop', slug); had.push(await answered()); }
    await rename('workshop', 'workshop');
    const shop: [string, string] = ['Workshop', `/workshop${end}`];
    await opens(had.map((x) => new Map([...x].filter(([from]) => !from.includes('directions')))), { '/workshop': shop, '/about': shop, '/studio': shop, '/shop': shop, '/studio/': shop });
    await opens(had.map((x) => new Map([...x].filter(([from]) => from.includes('directions')))), { '/workshop/directions': ['Directions', `/workshop/directions${end}`], '/studio/directions': ['Directions', `/workshop/directions${end}`] });
  });
});

it('a page that was called back to its second name is shown at the first one', async () => {
  await start();
  const had = [await answered()];
  for (const slug of ['about', 'workshop']) { await rename('workshop', slug); had.push(await answered()); }
  await rename('workshop', 'about');
  const about: [string, string] = ['Workshop', '/about'];
  // Nobody can help a browser that has kept both ways: it does not ask any more.
  for (const kept of choices(had).filter((x) => !(x.get('/workshop') === '/about' && x.get('/about') === '/workshop'))) for (const from of ['/workshop', '/about', '/shop']) expect((await visit(from, kept))?.html, `${from} with ${JSON.stringify([...kept])}`).toContain(`<h1>${about[0]}</h1>`);
});

it('a static copy leads on from an address that differs from the page in capital letters only: they are one file on many computers', async () => {
  env = await makeEnv();
  await env.ok('blog.setup', { categories: ['News'], authors: ['Robin Example'] });
  await env.ok('entries.create', { type: 'article', id: 'way', title: 'The way', path: '/Guides/way', fields: { body: '<p>x</p>', categories: ['news'] } });
  await publish();
  for (const path of ['/guides/way', '/Guides/way']) { await env.ok('entries.update', { id: 'way', path }); await publish(); }
  expect(await answer('/guides/way')).toEqual([200, null]);
  const files = await copy();
  expect([...files.keys()].filter((x) => /way/i.test(x))).toEqual(['Guides/way.html']);
  expect(files.get('_redirects')).toContain('/guides/way /Guides/way 301\n');
});

it('the rest leads on as before: a page that was never away, a part of a page, a list and a feed, and what is gone or away for a time', async () => {
  env = await makeEnv({ locales: ['en', 'ja'] });
  await env.ok('blog.setup', { categories: [{ en: 'News', ja: 'お知らせ' }], authors: ['Robin Example'] });
  const { html } = await env.ok('sections.get', { id: 'blog-list' });
  await env.ok('sections.update', { id: 'blog-list', html: html.replace(/per-page="\d+"/, 'per-page="2"') });
  for (let n = 1; n <= 5; n++) await env.ok('entries.create', { type: 'article', title: `Article ${n}`, fields: { body: '<p>x</p>', categories: ['news'] } });
  for (const slug of ['prices', 'summer', 'winter']) await env.ok('pages.create', { slug, title: slug });
  await env.ok('pages.create', { slug: 'workshop', title: 'Workshop' });
  await env.ok('pages.create', { slug: 'workshop', title: '工房', locale: 'ja', translationOf: 'workshop' });
  await publish();
  for (const slug of ['about', 'workshop']) await rename('workshop', slug);
  for (const [from, to, code] of [['/old-prices', '/prices'], ['/way', '/workshop#way'], ['/from', '/workshop?from=x'], ['/away', '/workshop'], ['/old-summer', '/summer'], ['/old-winter', '/winter'], ['/outside', 'https://demo.test.example/workshop']] as [string, string, number?][]) await env.ok('redirects.set', { from, to, ...(code ? { code } : {}) });
  await env.ok('redirects.set', { from: '/summer', code: 410 });
  await env.ok('redirects.set', { from: '/winter', to: '/prices', code: 302 });
  await publish();
  for (const [from, to] of [['/old-prices', '/prices'], ['/way', '/workshop#way'], ['/from', '/workshop?from=x'], ['/old-summer', '/summer'], ['/old-winter', '/winter'], ['/outside', 'https://demo.test.example/workshop']]) expect(await answer(from!), from).toEqual([301, to]);
  for (const at of ['/away', '/about', '/workshop', '/summer', '/winter']) expect(await answer(at), at).toEqual([200, null]);
  // The page in another language never had another name.
  expect(await answer('/ja/workshop')).toEqual([200, null]);
  expect(await (await env.get('/about')).text()).toMatch(/hreflang="ja" href="https:\/\/demo\.test\/ja\/workshop"/);
  // The list of the blog under another address and back.
  await env.ok('pages.update', { id: 'blog', slug: 'journal' });
  await publish();
  await env.ok('pages.update', { id: 'blog', slug: 'blog' });
  await publish();
  expect(await answer('/journal')).toEqual([200, null]);
  expect(await answer('/journal/page/2')).toEqual([301, '/blog/page/2']);
  // What stands behind the "?" plays no part, and a browser that has the page need not load it again.
  const there = await env.get('/about?utm_source=x');
  expect(there.status).toBe(200);
  expect((await env.get('/about', 'demo.test', { 'if-none-match': there.headers.get('etag')! })).status).toBe(304);
});

it('an old picture that led to such a page shows it as well, and a folder that leads there', async () => {
  await start();
  await env.ok('redirects.set', { from: '/media/plan.pdf', to: '/workshop' });
  await env.ok('redirects.set', { from: '/old/*', to: '/workshop' });
  await env.ok('redirects.set', { from: '/older/*', to: '/workshop/*' });
  await publish();
  for (const at of ['/media/plan.pdf', '/old/x']) expect(await answer(at), at).toEqual([301, '/workshop']);
  for (const slug of ['about', 'workshop']) await rename('workshop', slug);
  for (const at of ['/media/plan.pdf', '/old', '/old/x/y', '/older', '/older/directions']) expect(await answer(at), at).toEqual([200, null]);
  expect(await answer('/older/nothing')).toEqual([301, '/workshop/nothing']);
});
