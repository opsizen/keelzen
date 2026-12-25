// Old addresses of files below /media/, for example a price list that other websites link to: a file goes first, else the redirect of the site.
import { afterEach, describe, expect, it } from 'vitest';
import { createSite } from '../src/commands/site.js';
import { hero, makeEnv, type Env } from './helpers.js';

let env: Env;
afterEach(() => env.close());

const OLD = '/media/files/prices.pdf';
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64');
const answer = async (path: string, host = 'demo.test', headers = {}) => {
  const r = await env.get(path, host, headers);
  return [r.status, r.headers.get('location')];
};
async function start() {
  env = await makeEnv();
  await env.ok('pages.create', { slug: 'prices', title: 'Prices' });
  await env.ok('redirects.set', { from: OLD, to: '/prices' });
}

describe('a redirect from the old address of a file', () => {
  it('is read when no file is there, from the first publish on', async () => {
    await start();
    expect(await answer(OLD)).toEqual([404, null]);
    await env.ok('publish');
    expect(await answer(OLD)).toEqual([301, '/prices']);
    expect(await answer(`${OLD}?v=2`)).toEqual([301, '/prices']);
    expect(await answer(`${OLD}?utm_source=x&v=2&b=%2F`)).toEqual([301, '/prices?utm_source=x&b=%2F']);
    const head = await env.app.request(OLD, { method: 'HEAD', headers: { host: 'demo.test' } });
    expect([head.status, head.headers.get('location')]).toEqual([301, '/prices']);
    // A file can come to this address later, so no cache keeps the answer.
    expect((await env.get(OLD)).headers.get('cache-control')).toBe('no-store');
    expect(await answer('/media/files/other.pdf')).toEqual([404, null]);

    for (const from of ['/media/_v/0123456789abcdef/800.avif', '/media/_v/old/photo.jpg', '/media/bảng-giá.pdf']) await env.ok('redirects.set', { from, to: 'https://example.com/prices', code: 302 });
    await env.ok('publish');
    for (const from of ['/media/_v/0123456789abcdef/800.avif', '/media/_v/old/photo.jpg', encodeURI('/media/bảng-giá.pdf')]) expect(await answer(from), from).toEqual([302, 'https://example.com/prices']);
  });

  it('gives way to a file at that address; one that is only in the draft shows to those who may see the draft', async () => {
    await start();
    await env.ok('publish');
    await env.ok('media.upload', { path: OLD.slice('/media/'.length), data: PDF });
    const editor = { authorization: `Bearer ${env.token(['read'])}` };
    expect(await answer(OLD)).toEqual([301, '/prices']);
    expect(await answer(OLD, 'demo.test', editor)).toEqual([200, null]);
    await env.ok('publish');
    expect(await answer(OLD)).toEqual([200, null]);
    await env.ok('media.delete', { path: OLD.slice('/media/'.length) });
    await env.ok('publish');
    expect(await answer(OLD)).toEqual([301, '/prices']);
  });

  it('is that of the site of the host, also when another one is named', async () => {
    await start();
    await env.ok('publish');
    createSite(env.platform, 'test', { slug: 'second', name: 'Second Shop', domains: ['second.test'] });
    expect(await answer(OLD, 'second.test')).toEqual([404, null]);
    expect(await answer(`${OLD}?site=demo`, 'second.test')).toEqual([404, null]);
    expect(await answer(`${OLD}?site=demo`, 'second.test', { authorization: `Bearer ${env.token(['read'])}` })).toEqual([404, null]);
    expect(await answer(`${OLD}?site=second`)).toEqual([404, null]);
    expect(await answer(`${OLD}?site=demo`)).toEqual([301, '/prices']);
  });

  it('makes a link to the old file one that leads somewhere', async () => {
    await start();
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Prices', `<a href="${OLD}">Price list</a><a href="/media/gone.pdf">Gone</a>`) });
    const broken = (await env.ok('validate')).errors.filter((e: any) => e.code === 'broken_link').map((e: any) => e.message);
    expect(broken).toEqual(['Link to /media/gone.pdf does not resolve.']);
  });
});
