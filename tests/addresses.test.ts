// Addresses of requests and links: the host a page was asked for, and percent codes that cannot be decoded.
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { withCompression } from '../src/adapters/node/compress.js';
import { execute } from '../src/commands/index.js';
import { createSite } from '../src/commands/site.js';
import { ADMIN, makeEnv, type Env } from './helpers.js';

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

describe('the main address while nobody has chosen one', () => {
  /** What the live pages, the sitemap and robots.txt name, asked for under a name that is none of its own. */
  const main = async (e: Env) => {
    const [home, sitemap, robots] = await Promise.all(['/', '/sitemap.xml', '/robots.txt'].map(async (path) => (await e.get(path, 'localhost:8080')).text())) as [string, string, string];
    const said = [canonical(home), /property="og:url" content="([^"]*)"/.exec(home)?.[1], /<loc>([^<]*)</.exec(sitemap)?.[1], /^Sitemap: (.*)sitemap\.xml$/m.exec(robots)?.[1]];
    expect(new Set(said).size, said.join(' ')).toBe(1);
    return said[0];
  };

  it('stays the same when others come and go, until somebody chooses another one and publishes', async () => {
    const e = await withoutDomain();
    expect(await e.ok('site.domains.add', { domain: 'salon.example' })).toEqual({ domain: 'salon.example', domains: ['salon.example'], primaryDomain: 'salon.example' });
    await e.ok('site.domains.add', { domain: 'bergen.example' });
    expect(await e.ok('site.domains.add', { domain: 'aaa.example' })).toEqual({ domain: 'aaa.example', domains: ['salon.example', 'aaa.example', 'bergen.example'], primaryDomain: 'salon.example' });
    expect(await main(e)).toBe('https://salon.example/');
    await e.ok('site.domains.remove', { domain: 'aaa.example' });
    expect(await main(e)).toBe('https://salon.example/');
    await e.ok('site.update', { patch: { primaryDomain: 'bergen.example' } });
    expect(await main(e)).toBe('https://salon.example/');
    await e.ok('publish', {});
    expect(await main(e)).toBe('https://bergen.example/');
  });

  it('is the first of the others when it goes, and stays that one', async () => {
    const e = await withoutDomain();
    for (const domain of ['salon.example', 'bergen.example', 'oslo.example']) await e.ok('site.domains.add', { domain });
    expect(await e.ok('site.domains.remove', { domain: 'salon.example' })).toEqual({ domains: ['bergen.example', 'oslo.example'], primaryDomain: 'bergen.example' });
    for (const domain of ['aaa.example', 'salon.example']) await e.ok('site.domains.add', { domain });
    expect(await main(e)).toBe('https://bergen.example/');
    // Nothing of it stays behind for the next website of that name.
    await e.ok('site.delete', { slug: 'demo', confirm: 'demo' });
    createSite(e.platform, 'test', { slug: 'demo', name: 'Demo Studio', domains: ['oslo.example', 'aaa.example'] });
    expect((await e.ok('site.domains.add', { domain: 'bergen.example' })).primaryDomain).toBe('oslo.example');
  });

  it('is never a name of one\'s own computer or an IP address while the website has a domain', async () => {
    const e = await withoutDomain(), add = async (domain: string) => (await e.ok('site.domains.add', { domain })).primaryDomain;
    expect([await add('localhost'), await add('127.0.0.1'), await add('salon.localhost')]).toEqual(['localhost', 'localhost', 'localhost']);
    expect([await add('salon.example'), await add('aaa.example')]).toEqual(['salon.example', 'salon.example']);
    expect(await main(e)).toBe('https://salon.example/');
    expect((await e.ok('site.list')).sites[0].domains).toEqual(['salon.example', 'aaa.example', '127.0.0.1', 'localhost', 'salon.localhost']);
  });

  it('is the first in the alphabet for a website that has several from before, and stays it too', async () => {
    const e = await withoutDomain();
    for (const host of ['salon.example', 'bergen.example']) e.platform.instance.db.run('INSERT INTO domains(host, site, created_at) VALUES(?,?,?)', host, 'demo', '2026-01-01T00:00:00.000Z');
    expect(await main(e)).toBe('https://bergen.example/');
    await e.ok('site.domains.add', { domain: 'aaa.example' });
    await e.ok('site.domains.remove', { domain: 'salon.example' });
    expect(await main(e)).toBe('https://bergen.example/');
  });
});

describe('several websites on one server', () => {
  /** Which website somebody gets under each of these names of the server; a number is the answer without one. */
  const NAMES = ['localhost:8080', '127.0.0.1:8080', 'second.localhost:8080', 'www.salon.example'];
  const opens = (e: Env) => Promise.all(NAMES.map(async (host) => { const r = await e.get('/', host); return r.ok ? /<title>([^<]*)/.exec(await r.text())![1] : r.status; }));
  const at = async (e: Env, siteSlug: string, name: string, input: object = {}) => {
    const r = await execute({ platform: e.platform, actor: ADMIN, siteSlug }, name, input);
    return r.ok ? r.data as any : expect.fail(JSON.stringify(r.error));
  };
  const everyName = async (e: Env) => (await e.ok('site.list')).sites.filter((s: { everyName: boolean }) => s.everyName).map((s: { slug: string }) => s.slug);

  it('open each under their own names, and whoever makes the second is told which have none', async () => {
    const e = await withoutDomain();
    expect(await opens(e)).toEqual(Array(4).fill('Demo Studio'));
    expect(await everyName(e)).toEqual(['demo']);
    const { warnings } = await e.ok('site.create', { slug: 'second', name: 'Second' });
    await at(e, 'second', 'publish');
    // Neither of them has a domain, so the first is gone as well.
    expect(await opens(e)).toEqual([404, 404, 404, 404]);
    expect(await (await e.get('/', '127.0.0.1:8080')).text()).toMatch(/Unknown site.*Is this your server\? .*Settings, Address of the website/);
    expect(await everyName(e)).toEqual([]);
    expect(warnings).toEqual([expect.stringMatching(/^From now on each site .* its own domains.*: "demo" has none yet, "second" has none yet\. .*localhost.*"Unknown site".*site\.domains\.add \{"domain":"www\.example\.com"\}.*second\.localhost/)]);
    // What it says to do helps, also on one's own computer.
    for (const [site, domain] of [['demo', 'www.salon.example'], ['demo', '127.0.0.1'], ['second', 'second.localhost']] as const) await at(e, site, 'site.domains.add', { domain });
    expect(await opens(e)).toEqual([404, 'Demo Studio', 'Second', 'Demo Studio']);
  });

  it('are named with the domains that they have; later only a new one without any is worth a word', async () => {
    const e = await withoutDomain(), create = async (slug: string, ...domains: string[]) => (await e.ok('site.create', { slug, name: slug, domains })).warnings;
    await e.ok('site.domains.add', { domain: 'salon.example' });
    // It loses www.salon.example, which nobody had added, although both have a domain.
    expect(await create('second', 'second.example')).toEqual([expect.stringContaining('"demo" under salon.example, "second" under second.example.')]);
    expect(await opens(e)).toEqual([404, 404, 404, 404]);
    expect(await create('third', 'third.example')).toBeUndefined();
    expect(await create('fourth')).toEqual([expect.stringMatching(/^Each site .*: "fourth" has none yet\./)]);
  });

  it('leave the other names to the one that the server names for them', async () => {
    const e = await withoutDomain();
    e.platform.opts.defaultSite = 'demo';
    const { warnings } = await e.ok('site.create', { slug: 'second', name: 'Second' });
    expect(await opens(e)).toEqual(Array(4).fill('Demo Studio'));
    expect(await everyName(e)).toEqual(['demo']);
    expect(warnings).toEqual([expect.stringMatching(/: "second" has none yet\. Under any other name, .* visitors see "demo"\./)]);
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
