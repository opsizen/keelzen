// The head of a page as apps and social networks read it: the share picture, and the title exactly as it was written.
import { afterEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { hero, makeEnv, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const text = async (p: string) => {
  const r = await env!.get(p);
  expect(r.status, p).toBe(200);
  return r.text();
};
const metas = (html: string) => Object.fromEntries([...html.matchAll(/<meta (?:property|name)="((?:og|twitter):[^"]+)" content="([^"]*)">/g)].map((m) => [m[1]!, m[2]!]));
/** What a shared link to a live page shows. */
const shared = async (p: string) => {
  const m = metas(await text(p));
  return { image: m['og:image']?.replace('https://demo.test/media/', ''), size: m['og:image:width'] && `${m['og:image:width']}x${m['og:image:height']}`, alt: m['og:image:alt'], card: m['twitter:card'] };
};
const NONE = { image: undefined, size: undefined, alt: undefined, card: 'summary' };

const upload = async (path: string, width: number, height: number, alt?: unknown) => {
  const img = sharp({ create: { width, height, channels: 3, background: '#57a' } });
  const data = await (path.endsWith('.jpg') ? img.jpeg() : path.endsWith('.avif') ? img.avif() : img.png()).toBuffer();
  await env!.ok('media.upload', { path, data: data.toString('base64'), ...(alt ? { alt } : {}) });
};
const uploadSvg = (path: string) => env!.ok('media.upload', { path, data: btoa('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><path d="M0 0h9v9H0z"/></svg>') });
const page = async (slug: string, inner = '') => {
  await env!.ok('pages.create', { slug, title: slug });
  await env!.ok('sections.create', { id: `${slug}-main`, page: slug, html: hero(`${slug}-main`, slug, inner) });
};
const siteImage = (image: string | null) => env!.ok('site.update', { patch: { seo: { image } } });
const publish = () => env!.ok('publish', {});
/** Warnings about share pictures, as "code where". */
const warned = async () => (await env!.ok('validate')).warnings.filter((w: any) => w.code.startsWith('share_image')).map((w: any) => `${w.code} ${w.where}`).sort();

describe('the share picture', () => {
  it('is the one of the page, else that of the site, else the first big raster picture of the page', async () => {
    env = await makeEnv({ locales: ['en', 'vi'] });
    await upload('site.jpg', 1200, 630, 'The salon from the street');
    await upload('own.png', 1000, 500);
    await upload('logo.png', 900, 300, 'Logo');
    await upload('small.png', 599, 400, 'Small');
    await upload('big.png', 600, 400, { en: 'Two chairs', vi: 'Hai chiếc ghế' });
    await upload('later.png', 2000, 900);
    await uploadSvg('drawing.svg');
    await env.ok('site.update', { patch: { logo: { src: '/media/logo.png' } } });
    await page('about', '<img src="/media/drawing.svg" alt="Drawing"><img src="/media/small.png" alt="Small"><img src="/media/big.png"><img src="/media/later.png" alt="Later">');
    await page('team', '<img src="/media/later.png" alt="Our &quot;team&quot;">');
    await page('plain');
    await env.ok('pages.translate', { id: 'about', locale: 'vi' });
    await env.ok('seo.set', { page: 'team', patch: { image: '/media/own.png' } });

    await publish();
    expect(await shared('/about')).toEqual({ image: 'big.png', size: '600x400', alt: 'Two chairs', card: 'summary_large_image' });
    expect((await shared('/vi/about')).alt).toBe('Hai chiếc ghế');
    expect(await shared('/team')).toEqual({ image: 'own.png', size: '1000x500', alt: undefined, card: 'summary_large_image' });
    expect(await shared('/plain')).toEqual(NONE); // the logo in the header is no picture of the page

    await siteImage('/media/site.jpg');
    await env.ok('seo.set', { page: 'team', patch: { image: null } });
    await publish();
    for (const p of ['/', '/about', '/team', '/plain']) expect(await shared(p), p).toEqual({ image: 'site.jpg', size: '1200x630', alt: 'The salon from the street', card: 'summary_large_image' });

    await siteImage(null);
    await publish();
    expect(await shared('/team')).toEqual({ image: 'later.png', size: '2000x900', alt: 'Our &quot;team&quot;', card: 'summary_large_image' });
  });

  it('comes from cards and components too; an article shows its cover before the picture of the site', async () => {
    env = await makeEnv();
    await upload('cover.png', 500, 300);
    await upload('body.png', 800, 500);
    await upload('oven.png', 900, 600);
    await upload('site.jpg', 1200, 630);
    await env.ok('components.set', { name: 'work-card', html: '<div class="kz-card"><kz-field name="photo"></kz-field></div>' });
    await env.ok('types.set', { id: 'work', def: { name: 'Work', card: 'work-card', fields: [{ name: 'photo', label: 'Photo', type: 'image' }] } });
    await env.ok('entries.create', { type: 'work', title: 'Oven', fields: { photo: '/media/oven.png' } });
    await page('works', '<kz-slot name="list" of="work"></kz-slot>');
    await env.ok('blog.setup', {});
    const article = (title: string, cover?: string) => env!.ok('entries.create', { type: 'article', title, fields: { body: '<p>Text.</p><p><img src="/media/body.png" alt="A table"></p>', ...(cover ? { cover } : {}) } });
    await article('With cover', '/media/cover.png');
    await article('Without cover');
    await publish();
    expect(await shared('/works')).toMatchObject({ image: 'oven.png', alt: 'Oven' });
    expect((await shared('/blog/with-cover')).image).toBe('cover.png');
    expect(await shared('/blog/without-cover')).toMatchObject({ image: 'body.png', alt: 'A table' });
    expect(await text('/blog/without-cover')).toContain('"image":["https://demo.test/media/body.png"]');

    await siteImage('/media/site.jpg');
    await publish();
    expect((await shared('/blog/with-cover')).image).toBe('cover.png');
    expect((await shared('/blog/without-cover')).image).toBe('site.jpg');
  });

  it('is never an SVG, an AVIF or a file that is not there: the next one is taken, and validate names the one that nobody would see', async () => {
    env = await makeEnv();
    await uploadSvg('drawing.svg');
    await upload('photo.avif', 1200, 630);
    await upload('site.jpg', 1200, 630);
    await env.ok('blog.setup', {});
    await env.ok('entries.create', { id: 'drawn', type: 'article', title: 'Drawn', fields: { body: '<p>Text.</p>', cover: '/media/drawing.svg' } });
    await page('about', '<img src="/media/photo.avif" alt="A photo">');
    await publish();
    expect(await shared('/about')).toEqual(NONE);
    expect(await shared('/blog/drawn')).toEqual(NONE);
    expect(await text('/blog/drawn')).toContain('"image":["https://demo.test/media/drawing.svg"]'); // search engines do read it

    await siteImage('/media/site.jpg');
    for (const image of ['/media/drawing.svg', '/media/photo.avif', '/media/gone.jpg', 'https://example.com/a.SVG?v=2']) {
      await env.ok('seo.set', { page: 'about', patch: { image } });
      await publish();
      expect((await shared('/about')).image, image).toBe('site.jpg');
      expect(await warned(), image).toEqual(['share_image_ignored page:about']);
    }
    expect((await shared('/blog/drawn')).image).toBe('site.jpg');

    await env.ok('seo.set', { page: 'about', patch: { image: 'https://example.com/a.jpg' } });
    await siteImage('/media/drawing.svg');
    await publish();
    expect(await shared('/about')).toEqual({ image: 'https://example.com/a.jpg', size: undefined, alt: undefined, card: 'summary_large_image' });
    expect(await shared('/')).toEqual(NONE);
    expect(await warned()).toContain('share_image_ignored settings.seo.image');
  });

  it('that is too small for the large card stands beside the text', async () => {
    env = await makeEnv();
    await upload('tiny.png', 200, 200);
    await siteImage('/media/tiny.png');
    await publish();
    expect(await shared('/')).toEqual({ image: 'tiny.png', size: '200x200', alt: undefined, card: 'summary' });
  });

  it('is missing: validate names each page and what sets one for all', async () => {
    env = await makeEnv();
    await upload('big.png', 1200, 630);
    await page('plain');
    await page('gallery', '<img src="/media/big.png" alt="The salon">');
    expect(await warned()).toEqual(['share_image_missing page:home', 'share_image_missing page:plain']);
    const { message, fix } = (await env.ok('validate')).warnings.find((w: any) => w.where === 'page:plain' && w.code === 'share_image_missing');
    expect(message).toContain('/plain');
    expect(fix).toContain('site.update {"patch":{"seo":{"image":');
    await siteImage('/media/big.png');
    expect(await warned()).toEqual([]);
  });
});

describe('the title', () => {
  const PRICE = 'Save $$ with $& and $1, $` or %site';
  const IN_HTML = 'Save $$ with $&amp; and $1, $` or %site';

  it('is printed as written, with $$, $& or %site in it, in <title>, og:title and the feed', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', {});
    await env.ok('pages.create', { slug: 'offers', title: PRICE });
    await env.ok('entries.create', { type: 'article', slug: 'offers', title: PRICE, fields: { body: '<p>Text.</p>' } });
    await publish();
    for (const p of ['/offers', '/blog/offers']) {
      const html = await text(p);
      expect(html, p).toContain(`<title>${IN_HTML} | Demo Salon</title>`);
      expect(metas(html)['og:title'], p).toBe(`${IN_HTML} | Demo Salon`);
    }
    expect(await text('/blog/feed.xml')).toContain('<title>Save $$ with $&#x26; and $1, $` or %site</title>');
  });

  it('keeps such a site name too, wherever the template puts it', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', {});
    await env.ok('site.update', { patch: { name: 'Cash $$ & $& %s', seo: { titleTemplate: '%site: %s' } } });
    await env.ok('pages.create', { slug: 'offers', title: PRICE });
    await publish();
    const name = 'Cash $$ &amp; $&amp; %s';
    const html = await text('/offers');
    expect(html).toContain(`<title>${name}: ${IN_HTML}</title>`);
    expect(metas(html)['og:title']).toBe(`${name}: ${IN_HTML}`);
    expect(await text('/blog/feed.xml')).toContain('| Cash $$ &#x26; $&#x26; %s</title>');
  });
});
