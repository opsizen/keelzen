// One admin for several sites: the draft of a site is opened on the host of another one, and its pictures have to be its own. And what a preview has in
// place of a frame.
import { afterEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { createSite } from '../src/commands/site.js';
import { execute } from '../src/commands/index.js';
import { cssForFrames } from '../src/core/frames.js';
import { siteMedia } from '../src/core/media.js';
import { previewMedia } from '../src/render/preview-media.js';
import { ADMIN, makeEnv, whenMade, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const png = (background: string) => sharp({ create: { width: 1000, height: 600, channels: 3, background } }).png().toBuffer();
const bytes = async (r: Response) => Buffer.from(await r.arrayBuffer());
const cacheOf = (r: Response) => r.headers.get('cache-control');

/** A command on the site "second". */
const second = async (cmd: string, input: unknown = {}) => {
  const r = await execute({ platform: env!.platform, actor: ADMIN, siteSlug: 'second', origin: 'https://demo.test' }, cmd, input) as any;
  if (!r.ok) throw new Error(`${cmd} failed: ${JSON.stringify(r.error)}`);
  return r.data;
};
/** Signs in to the preview of a site on `host`, as the admin does; the answer sends the cookies that a browser would send. */
const signIn = async (token: string, site: string, host: string) => {
  const r = await env!.app.request('/_kz/preview-entry', { method: 'POST', headers: { host, authorization: `Bearer ${token}`, 'x-keelzen-site': site } });
  expect(r.status).toBe(200);
  const jar = r.headers.getSetCookie().map((c) => ({ pair: c.split(';')[0]!, path: /; Path=([^;]+)/.exec(c)![1]! }));
  return (p: string, more: Record<string, string> = {}) => env!.get(p, host, { cookie: jar.filter((c) => p.startsWith(c.path + '/')).map((c) => c.pair).join('; '), ...more });
};
/** Every /media/ address that the page loads or links. */
const addresses = (html: string) => [...new Set([...html.matchAll(/(?<=["'(\s])\/media\/[^\s"'()]+/g)].map((m) => m[0].replace(/&amp;/g, '&')))];
/** The address without the ticket that opens a file of the draft, as somebody would type it who knows the path alone. */
const plain = (url: string) => url.replace(/[?&]ticket=[\w.-]+/, '');

/** "demo" is live with a cover of its own; "second" has another cover under the same path, in an article that is a draft. */
async function twoSites(images: 'sharp' | 'none') {
  env = await makeEnv({ images });
  createSite(env.platform, 'test', { slug: 'second', name: 'Second Shop', domains: ['second.test'] });
  const [theirs, own] = [await png('#c85a5a'), await png('#5ac878')];
  await env.ok('media.upload', { path: 'blog/cover.png', data: theirs.toString('base64'), alt: 'A cover' });
  await env.ok('publish', {});
  await second('blog.setup');
  const { sha } = await second('media.upload', { path: 'blog/cover.png', data: own.toString('base64'), alt: 'A cover' });
  await second('media.upload', { path: 'icon.png', data: own.toString('base64'), alt: 'Icon' });
  await second('site.update', { patch: { logo: { src: '/media/blog/cover.png', alt: 'Logo' }, icon: '/media/icon.png' } });
  await second('theme.setCss', { css: '.x{background:url(/media/blog/cover.png)}' });
  const { id } = await second('entries.create', { type: 'article', title: 'Fresh', status: 'draft', fields: { cover: '/media/blog/cover.png', body: '<p>Text and <a href="/media/blog/cover.png">the picture</a>.</p>' } });
  return { theirs, own, id, v: sha.slice(0, 16) as string };
}

describe('the draft of a site on the host of another one', () => {
  for (const host of ['demo.test', 'admin.test']) it(`an editor sees its cover and variants on ${host}; nobody else does`, async () => {
    const { own, v } = await twoSites('sharp');
    const editor = await signIn(env!.token(['read'], null), 'second', host);
    const page = await editor('/_kz/preview/blog/fresh?site=second');
    expect(page.status).toBe(200);
    const html = await page.text();
    const urls = addresses(html);
    for (const u of urls) expect(u).toMatch(/[?&]ticket=tok_/);
    expect(urls.map(plain)).toEqual(expect.arrayContaining([
      `/media/blog/cover.png?v=${v}&site=second`, `/media/_v/${v}/480.avif?site=second`, `/media/_v/${v}/480.webp?site=second`, '/media/blog/cover.png?site=second',
    ]));
    expect(html).toContain(`url(/media/blog/cover.png?v=${v}&site=second&ticket=`);
    expect(html).toMatch(/<link rel="icon" href="\/media\/icon\.png\?v=[0-9a-f]{16}&amp;site=second&amp;ticket=/);
    expect(html).not.toContain('/_kz/icon-192.png');

    const strangers: [string, (p: string) => Promise<Response>][] = [
      ['visitor', (p) => env!.get(p, host)],
      ['token of the other site', (p) => env!.get(p, host, { authorization: `Bearer ${env!.token(['publish'], 'demo')}` })],
      ['preview of the other site', await signIn(env!.token(['publish'], 'demo'), 'demo', host)],
    ];
    for (const u of urls) {
      expect(u).toContain('site=second');
      const r = await whenMade(() => editor(u));
      expect([u, r.status, cacheOf(r)]).toEqual([u, 200, 'no-store']);
      const got = await bytes(r);
      if (u.startsWith('/media/_v/')) expect((await sharp(got).stats()).dominant.g, u).toBeGreaterThan(150);
      else expect(got.equals(own), u).toBe(true);
      // A page with an origin of its own sends no cookies: the ticket in the address is what opens the file.
      expect([u, (await env!.get(u, host)).status]).toEqual([u, 200]);
      for (const [who, get] of strangers) {
        const no = await get(plain(u));
        expect([who, u, no.status, cacheOf(no)]).toEqual([who, u, 404, 'no-store']);
      }
    }
    // The ticket is for the draft of its site only.
    const icon = urls.find((u) => u.startsWith('/media/icon.png'))!.replace('site=second&', '');
    expect((await env!.get(icon, 'demo.test')).status).toBe(404);
    const bearer = await env!.get(`/media/blog/cover.png?v=${v}&site=second`, host, { authorization: `Bearer ${env!.token(['read'], 'second')}` });
    expect((await bytes(bearer)).equals(own)).toBe(true);
  });

  it('after its publish the pictures are public on its own host only, and the shared admin still shows them', async () => {
    const { theirs, own, id, v } = await twoSites('sharp');
    await second('entries.update', { id, status: 'published' });
    await second('publish');
    const editor = await signIn(env!.token(['read'], null), 'second', 'demo.test');
    for (const u of ['/media/blog/cover.png', `/media/blog/cover.png?v=${v}`, `/media/_v/${v}/480.webp`]) {
      const visitor = await whenMade(() => env!.get(u, 'second.test'));
      expect([u, visitor.status, cacheOf(visitor)]).toEqual([u, 200, expect.stringContaining('public')]);
      const named = siteMedia(u, 'second');
      expect((await env!.get(named)).status, named).toBe(404);
      const r = await editor(named);
      expect([named, r.status, cacheOf(r)]).toEqual([named, 200, 'no-store']);
    }
    expect((await bytes(await env!.get('/media/blog/cover.png?site=second', 'second.test'))).equals(own)).toBe(true);
    // The addresses without a site stay those of the host.
    for (const get of [editor, (p: string) => env!.get(p)]) expect((await bytes(await get('/media/blog/cover.png'))).equals(theirs)).toBe(true);
  });

  it('a size that cannot be made leads to the original of the same site; an unknown site answers like a refused one', async () => {
    const { own, v } = await twoSites('none');
    const editor = await signIn(env!.token(['read'], null), 'second', 'demo.test');
    const r = await editor(`/media/_v/${v}/480.webp?site=second`);
    expect(r.status).toBe(302);
    expect((await bytes(await editor(r.headers.get('location')!))).equals(own)).toBe(true);
    for (const u of ['/media/blog/cover.png?site=nobody', `/media/_v/${v}/480.webp?site=nobody`]) {
      const no = await editor(u);
      expect([u, no.status, cacheOf(no)]).toEqual([u, 404, 'no-store']);
    }
  });

  it('on its own host the addresses name no site', async () => {
    await twoSites('sharp');
    const editor = await signIn(env!.token(['read'], null), 'second', 'second.test');
    const urls = addresses(await (await editor('/_kz/preview/blog/fresh?site=second')).text());
    expect(urls.length).toBeGreaterThan(2);
    expect(urls.filter((u) => u.includes('site='))).toEqual([]);
  });
});

describe('previewMedia', () => {
  const none = { settings: {}, media: new Map() } as unknown as Parameters<typeof previewMedia>[1];
  it('names the site in every address of a picture or file and changes nothing else', () => {
    const page = (site: string, amp: string) => `<!doctype html>
<html><head><style>.a{background:url("/media/a.png?v=1${site && '&' + site}")} .b{background:image-set('/media/b.png${site && '?' + site}' 1x)}</style></head>
<body><IMG alt='/media/a.png' src="/media/a.png?v=1${amp}">
<picture><source srcset="/media/a.png${site && '?' + site} 1x, /media/b.png${site && '?' + site} 2x"></picture>
<video poster="/media/a.png${site && '?' + site}"></video><svg><image xlink:href="/media/a.svg${site && '?' + site}#x"/></svg>
<a href="/media-kit">Kit</a> <a href='https://example.com/media/a.png'>Other</a> /media/a.png &copy; </body></html>`;
    expect(previewMedia(page('', ''), none, { site: 'second' })).toBe(page('site=second', '&amp;site=second'));
  });
});

describe('a frame of another website', () => {
  it('has the rules for frames in a preview, wherever they stand in the stylesheet, and none for a name that only looks like it', () => {
    for (const css of ['@{}', '@.wide{}', '@#map[src]{}', 'IFRAME{}', '@ @{}', '@+@{}', 'a,@,.x>@,b{}', '.a:has(@){}', '/* c */@{}', '}\n@:hover{}']) expect(cssForFrames(css.replaceAll('@', 'iframe')), css).toBe(css.replace(/@|IFRAME/g, ':is(iframe,kz-frame)'));
    for (const css of ['.iframe{}', '#iframe{}', 'my-iframe{}', '.x_iframe{}', 'iframe-box{}', 'iframes{}', 'a{background:url(/media/iframe/iframe.png)}']) expect(cssForFrames(css), css).toBe(css);
  });

  it('says in a preview what it is, with the size of the frame, and opens by itself from a tab; visitors get the frame', async () => {
    env = await makeEnv();
    const video = '<iframe class="film" src="https://www.video.example/embed/7?a=1&amp;b=2" title="How we work" width="560" height="50%" allowfullscreen=""></iframe>';
    await env.ok('theme.setCss', { css: '.film-box iframe{width:80%}.my-iframe{width:70%}' });
    await env.ok('sections.create', { id: 'home-film', page: 'home', html: `<section data-kz-section="home-film" class="kz-section"><div class="kz-container film-box my-iframe">${video}</div></section>` });
    const open = await signIn(env.token(['read'], null), 'demo', 'demo.test'), at = '/_kz/preview/?site=demo&as=visitor';
    const tab = await open(at), html = await tab.text(), inAdmin = await (await open(at, { 'sec-fetch-dest': 'iframe' })).text();
    const link = '<a href="/_kz/preview/?site=demo&amp;as=visitor&amp;frame=1">Show it now</a>', words = '<b>How we work</b><span>This part comes from video.example and shows on the published page.</span>';
    expect(html).toContain(`style="--kz-frame-width:560px;--kz-frame-height:50%;"><span>${words}${link}</span></kz-frame>`);
    expect(inAdmin).toContain(`<span>${words}</span></kz-frame>`);
    for (const x of [html, inAdmin]) {
      expect(x).not.toContain('<iframe');
      expect(x).toContain('.film-box :is(iframe,kz-frame){width:80%}.my-iframe{width:70%}');
    }
    // By itself it is a page without a sandbox, in which nothing but the other website can run.
    const alone = await open(`${at}&frame=1`), [policy, sandboxed] = [alone, tab].map((r) => r.headers.get('content-security-policy')!);
    expect(await alone.text()).toMatch(new RegExp(`<body>${video.replace(/[?]/g, '\\?')}</body></html>$`));
    expect(policy).toMatch(/^default-src 'none'; .*frame-ancestors 'none'; frame-src https:$/);
    expect(policy).not.toMatch(/script-src|sandbox/);
    expect(sandboxed).toMatch(/; sandbox allow-scripts allow-forms allow-popups allow-modals$/);
    expect(alone.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect((await open(`${at}&frame=2`)).headers.get('content-security-policy')).toBe(sandboxed);
    expect((await env.get('/_kz/preview/?site=demo&frame=1')).status).toBe(401);

    expect((await env.ok('preview.render', { path: '/', full: true })).html).toContain(video);
    await env.ok('publish');
    expect(await (await env.get('/')).text()).toContain(video);
  });
});
