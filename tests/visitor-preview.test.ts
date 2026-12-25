// What a preview can show beside the draft. "As a visitor": the draft without what is still marked as a draft, which is what a publish would make
// public. "Live": what is public now.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { hero, makeEnv, whenMade, type Env } from './helpers.js';

let env: Env;
beforeEach(async () => {
  env = await makeEnv();
  await env.ok('types.set', { id: 'price', def: { name: 'Price', fields: [{ name: 'price', label: 'Price', type: 'money' }] } });
  await env.ok('entries.create', { type: 'price', title: 'Manicure', fields: { price: 30 } });
  await env.ok('entries.create', { type: 'price', title: 'Winter offer', status: 'draft', fields: { price: 20 } });
  await env.ok('forms.set', { id: 'ask', fields: [{ name: 'service', label: 'Service', type: 'select', optionsFrom: { type: 'price' } }] });
  await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Prices', '<kz-slot name="list" of="price"></kz-slot><kz-form name="ask"></kz-form>') });
  await env.ok('pages.create', { id: 'team', slug: 'team', title: 'Team' });
  await env.ok('publish');
  await env.ok('pages.update', { id: 'team', slug: 'people' });
  await env.ok('pages.create', { slug: 'jobs', title: 'Jobs', status: 'draft' });
  await env.ok('entries.create', { type: 'price', title: 'Pedicure', fields: { price: 40 } });
});
afterEach(() => env.close());

const main = (html: string) => /<main id="main">([\s\S]*)<\/main>/.exec(html)![1]!;

describe('preview.render', () => {
  it('shows drafts among the rest, and with asVisitor exactly what the next publish makes public', async () => {
    const all = await env.ok('preview.render', { path: '/' });
    for (const title of ['Manicure', 'Winter offer', 'Pedicure']) expect(all.html).toContain(title);
    expect((await env.ok('preview.render', { path: '/jobs' })).status).toBe(200);
    expect((await env.ok('preview.render', { path: '/team' })).status).toBe(404);

    const seen = await env.ok('preview.render', { path: '/', asVisitor: true });
    expect(seen.html).toContain('Pedicure');
    expect(seen.html).not.toContain('Winter offer');
    expect((await env.ok('preview.render', { path: '/jobs', asVisitor: true })).status).toBe(404);
    expect(await env.ok('preview.render', { path: '/team', asVisitor: true })).toEqual({ status: 301, location: '/people' });

    expect((await env.ok('redirects.list')).redirects).toEqual([]); // it only looked
    await env.ok('publish');
    expect(main(await (await env.get('/')).text())).toBe(seen.html);
    expect((await env.get('/jobs')).status).toBe(404);
    expect((await env.get('/team')).headers.get('location')).toBe('/people');
  });

  it('ends a long answer after 60,000 characters, and with uncut gives the whole page to who may read it', async () => {
    await env.ok('theme.setCss', { css: '.long{color:red}\n'.repeat(5_000) });
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Prices', `${'<p>Many words</p>'.repeat(4_000)}<p>The last words</p>`) });
    await env.ok('publish');
    for (const input of [{ full: true }, { full: false }, { full: true, as: 'live' }]) {
      const { html } = await env.ok('preview.render', { path: '/', ...input });
      expect([html.length, html.endsWith('\n<!-- truncated -->')]).toEqual([60_019, true]);
      const { html: all } = await env.ok('preview.render', { path: '/', ...input, uncut: true });
      expect(all.length).toBeGreaterThan(input.full ? 140_000 : 60_019);
      expect(all).toContain('The last words');
      expect([all.includes('<footer class="kzf"'), all.includes('truncated')]).toEqual([input.full, false]);
    }
  });
});

describe('/_kz/preview', () => {
  it('leaves drafts out with ?as=visitor, also after a redirect, and shows them without', async () => {
    const token = env.token(['read']);
    const open = (path: string) => env.get(path, 'demo.test', { authorization: `Bearer ${token}` });
    expect(await (await open('/_kz/preview/?site=demo')).text()).toContain('Winter offer');
    const seen = await open('/_kz/preview/?site=demo&as=visitor');
    expect(seen.headers.get('cache-control')).toBe('no-store');
    const html = await seen.text();
    expect(html).toContain('Pedicure');
    expect(html).not.toContain('Winter offer');
    expect([(await open('/_kz/preview/jobs?site=demo')).status, (await open('/_kz/preview/jobs?site=demo&as=visitor')).status]).toEqual([200, 404]);
    expect((await open('/_kz/preview/team?site=demo&as=visitor')).headers.get('location')).toBe('/_kz/preview/people?site=demo&as=visitor');
    expect((await env.get(`/_kz/preview-entry?token=${token}&site=demo&path=/people&as=visitor`)).headers.get('location')).toBe('/_kz/preview/people?site=demo&as=visitor');
    expect((await env.get('/_kz/preview/?site=demo&as=visitor')).status).toBe(401);
  });
});

describe('the published version (as=live)', () => {
  const red = '#c83232', blue = '#3232c8';
  const png = (background: string) => sharp({ create: { width: 900, height: 600, channels: 3, background } }).png().toBuffer();
  const b64 = async (background: string) => (await png(background)).toString('base64');
  const logo = (word: string) => `customElements.define('my-logo', class extends HTMLElement { connectedCallback() { this.title = '${word}'; } });`;
  const files = (html: string) => [...new Set([...html.matchAll(/(?<=["'(\s])\/(?:media|_kz\/site)\/[^\s"'()]+/g)].map((m) => m[0].replace(/&amp;/g, '&')))];

  it('preview.render: what visitors get now, whatever the draft says', async () => {
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'New words', '<kz-slot name="list" of="price"></kz-slot>') });
    const now = await env.ok('preview.render', { path: '/', as: 'live' });
    expect(now.html).toBe(main(await (await env.get('/')).text()));
    expect(now.html).toContain('Manicure');
    for (const later of ['New words', 'Winter offer', 'Pedicure']) expect(now.html).not.toContain(later);
    expect([(await env.ok('preview.render', { path: '/team', as: 'live' })).status, (await env.ok('preview.render', { path: '/people', as: 'live' })).status]).toEqual([200, 404]);
    expect((await env.ok('preview.render', { path: '/', as: 'visitor' })).html).toBe((await env.ok('preview.render', { path: '/', asVisitor: true })).html);
    expect((await env.ok('preview.render', { path: '/', as: 'draft' })).html).toContain('Winter offer');
  });

  it('/_kz/preview: with the pictures and scripts of that version, for those who may see the draft, on an origin of its own', async () => {
    env.close();
    env = await makeEnv({ images: 'sharp' });
    await env.ok('media.upload', { path: 'shop.png', data: await b64(red), alt: 'The shop' });
    await env.ok('scripts.set', { id: 'logo', code: logo('old') });
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Old words', '<my-logo></my-logo><img src="/media/shop.png">') });
    await env.ok('pages.create', { id: 'team', slug: 'team', title: 'Team' });
    await env.ok('publish');
    await env.ok('pages.update', { id: 'team', slug: 'people' });
    await env.ok('publish');
    await env.ok('media.upload', { path: 'shop.png', data: await b64(blue), alt: 'The shop', overwrite: true });
    await env.ok('scripts.set', { id: 'logo', code: logo('new') });
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'New words', '<my-logo></my-logo><img src="/media/shop.png">') });

    const token = env.token(['read'], null);
    // On the host of the site, and in an admin on another host.
    for (const host of ['demo.test', 'admin.test']) {
      const open = (path: string) => env.get(path, host, { authorization: `Bearer ${token}` });
      const seen = await open('/_kz/preview/?site=demo&as=live');
      expect([seen.status, seen.headers.get('cache-control'), seen.headers.get('x-robots-tag')]).toEqual([200, 'no-store', 'noindex, nofollow']);
      expect(seen.headers.get('content-security-policy')).toMatch(/frame-ancestors 'self'; sandbox allow-scripts allow-forms allow-popups allow-modals$/);
      const html = await seen.text();
      expect(html).toContain('Old words');
      expect(html).not.toContain('New words');
      const urls = files(html);
      expect(urls.map((u) => u.split('?')[0]!.replace(/\.[0-9a-f]{16}\.|\/[0-9a-f]{16}\//, ' ')).sort()).toEqual(expect.arrayContaining(['/_kz/site/logo js', '/media/_v 480.avif', '/media/_v 900.webp', '/media/shop.png']));
      for (const url of urls) {
        expect(url).toContain('ticket=');
        const r = await whenMade(() => env.get(url, host)); // the ticket alone opens it
        expect([url, r.status, r.headers.get('cache-control')]).toEqual([url, 200, 'no-store']);
        const got = Buffer.from(await r.arrayBuffer());
        if (url.includes('.js')) expect(got.toString()).toBe(logo('old'));
        else {
          const { dominant } = await sharp(got).stats();
          expect(dominant.r, url).toBeGreaterThan(dominant.b);
        }
      }
      expect((await open('/_kz/preview/team?site=demo&as=live')).headers.get('location')).toBe('/_kz/preview/people?site=demo&as=live');
      expect(await (await open('/_kz/preview/?site=demo')).text()).toContain('New words');
      expect((await env.get('/_kz/preview/?site=demo&as=live', host)).status).toBe(401);
      expect((await env.get('/_kz/preview/?site=demo&as=live', host, { authorization: `Bearer ${token}`, 'sec-fetch-mode': 'cors' })).status).toBe(200);
      expect((await env.get(`/_kz/preview-entry?token=${token}&site=demo&path=/people&as=live`, host)).headers.get('location')).toBe('/_kz/preview/people?site=demo&as=live');
    }
  });

  it('shows the version that is live after a rollback', async () => {
    await env.ok('publish');
    expect((await env.ok('preview.render', { path: '/', as: 'live' })).html).toContain('Pedicure');
    await env.ok('rollback', { snapshot: 1 });
    expect((await env.ok('preview.render', { path: '/', as: 'live' })).html).not.toContain('Pedicure');
  });

  it('says before the first publish that there is none', async () => {
    env.close();
    env = await makeEnv({ locales: ['vi', 'en'] });
    const r = await env.run('preview.render', { path: '/', as: 'live' });
    expect(r.error).toMatchObject({ code: 'not_published', message: expect.stringContaining('not published yet'), field: 'as' });
    const page = await env.get('/_kz/preview/?site=demo&as=live', 'demo.test', { authorization: `Bearer ${env.token(['read'])}` });
    expect([page.status, page.headers.get('cache-control')]).toEqual([503, 'no-store']);
    // The admin shows it in a frame, like every preview.
    expect(page.headers.get('content-security-policy')).toMatch(/style-src [^;]*'unsafe-inline'.*frame-ancestors 'self'; sandbox/);
    const html = await page.text();
    expect(html).toContain('Trang web này chưa được đăng lên');
    expect(html).not.toContain('Demo Salon');
  });
});
