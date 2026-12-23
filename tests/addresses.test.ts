// Addresses of requests and links: the host a page was asked for, and percent codes that cannot be decoded.
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { withCompression } from '../src/adapters/node/compress.js';
import { createSite } from '../src/commands/site.js';
import { makeEnv, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

/** The site "demo" as the setup page makes it when no domain is given, published. */
async function withoutDomain(): Promise<Env> {
  const e = (env = await makeEnv({ site: false }));
  createSite(e.platform, 'test', { slug: 'demo', name: 'Demo Studio' });
  await e.ok('publish', {});
  return e;
}
const canonical = (html: string) => /<link rel="canonical" href="([^"]*)">/.exec(html)?.[1];

describe('the host of a request in cached pages', () => {
  it('a foreign Host header does not reach the next visitor of a site without a domain', async () => {
    const e = await withoutDomain();
    for (const path of ['/', '/no-such-page']) {
      expect(await (await e.get(path, 'foreign.example')).text()).toContain('foreign.example');
      const next = await (await e.get(path, 'localhost:8080')).text();
      expect(next).not.toContain('foreign.example');
      expect(next).toContain(`<meta property="og:url" content="http://localhost:8080${path}">`);
    }
    // The scheme a client claims is a part of the address as well.
    await e.get('/', 'example.com', { 'x-forwarded-proto': 'https' });
    expect(canonical(await (await e.get('/', 'example.com')).text())).toBe('http://example.com/');
  });

  it('neither does it through the cache of compressed pages', async () => {
    const e = await withoutDomain();
    const fetch = withCompression(e.app.fetch);
    const page = async (host: string) => {
      const res = await fetch(new Request('http://localhost/', { headers: { host, 'accept-encoding': 'gzip' } }));
      expect(res.headers.get('content-encoding')).toBe('gzip');
      return zlib.gunzipSync(new Uint8Array(await res.arrayBuffer())).toString();
    };
    expect(await page('foreign.example')).toContain('foreign.example');
    expect(await page('localhost:8080')).not.toContain('foreign.example');
  });

  it('a page seen before site.domains.add names the new domain at the next view', async () => {
    const e = await withoutDomain();
    const view = async () => canonical(await (await e.get('/', 'localhost:8080')).text());
    expect(await view()).toBe('http://localhost:8080/');
    await e.ok('site.domains.add', { domain: 'example.com' });
    expect(await view()).toBe('https://example.com/');
    await e.ok('site.domains.remove', { domain: 'example.com' });
    expect(await view()).toBe('http://localhost:8080/');
  });
});

describe('broken percent codes', () => {
  const BROKEN = '%E0%A4%A';

  it('answer 404, and a sound code still finds the file', async () => {
    env = await makeEnv();
    await env.ok('media.upload', { path: 'mark.svg', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64') });
    await env.ok('publish', {});
    for (const path of [`/media/${BROKEN}`, `/media/_v/${BROKEN}/480.webp`, `/${BROKEN}`]) expect((await env.get(path)).status, path).toBe(404);
    expect((await env.get('/media/m%61rk.svg')).status).toBe(200);
  });

  it('are reported as broken links and block the publish', async () => {
    env = await makeEnv();
    await env.ok('sections.update', { id: 'home-hero', html: `<section data-kz-section="home-hero" class="kz-section"><h1>Demo</h1><a href="/${BROKEN}">Prices</a></section>` });
    await env.ok('menus.set', { name: 'main', items: [{ label: 'Prices', href: `/menu-${BROKEN}` }] });
    await env.ok('redirects.set', { from: '/old', to: `/new-${BROKEN}` });
    const report = await env.ok('validate');
    expect(report.errors.map((x: any) => [x.code, x.where])).toEqual([['broken_link', 'menu:main:en'], ['broken_link', 'page:home']]);
    expect(report.errors[1].message).toContain(`/${BROKEN}`);
    expect(report.warnings.map((x: any) => x.code)).toContain('redirect_target_missing');
    expect((await env.run('publish', {})).error.code).toBe('publish_blocked');
  });

  it('in a picture are reported as a missing picture', async () => {
    env = await makeEnv();
    await env.ok('sections.update', { id: 'home-hero', html: `<section data-kz-section="home-hero" class="kz-section"><h1>Demo</h1><img src="/media/${BROKEN}.jpg" alt="Shop"></section>` });
    const report = await env.ok('validate');
    expect(report.errors).toEqual([expect.objectContaining({ code: 'image_missing', where: 'page:home', message: expect.stringContaining(BROKEN) })]);
  });
});
