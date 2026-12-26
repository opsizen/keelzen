// Before the first publish the public sees nothing of a site, and what a published site says about itself is what somebody entered:
// no currency that nobody chose, and no robots.txt that hides a noindex.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createSite } from '../src/commands/site.js';
import type { SiteDb } from '../src/core/ports.js';
import { sha256Hex } from '../src/core/sha256.js';
import { stableJson } from '../src/core/util.js';
import { exportSite } from '../src/export/static.js';
import { hero, makeEnv, run, UNDO_V9, type Env } from './helpers.js';

let env: Env;
afterEach(() => env?.close());

const site = () => env.platform.site('demo');
const text = async (at: string) => (await env.get(at)).text();
/** The accepted currency that the home page states in its schema.org data. */
const stated = async () => {
  await env.ok('publish');
  return /"currenciesAccepted":"([^"]*)"/.exec(await text('/'))?.[1];
};

describe('a site that was never published', () => {
  /** Visitors and search engines get the plain page at this address, and no word of the draft. */
  async function hidden(at: string, says = 'This website is not published yet') {
    const r = await env.get(at);
    expect(r.status, at).toBe(503);
    expect(r.headers.get('x-robots-tag')).toBe('noindex');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('retry-after')).toBeTruthy();
    const html = await r.text();
    expect(html).toContain(`<h1>${says}</h1>`);
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).not.toMatch(/Rose Studio|Demo Salon/);
    return html;
  }

  it('is not public after the setup page: a plain page, no sitemap, no name; the preview shows the draft', async () => {
    env = await makeEnv({ site: false });
    env.platform.opts.setupKey = 'secret';
    const done = await (await env.app.request('/_kz/setup', { method: 'POST', body: new URLSearchParams({ name: 'Rose Studio', slug: 'demo', domain: 'demo.test', key: 'secret' }) })).text();
    const authorization = `Bearer ${/kz_[A-Za-z0-9_-]{20,}/.exec(done)![0]}`;
    for (const at of ['/', '/about', '/blog/feed.xml', '/favicon.ico']) await hidden(at);
    for (const at of ['/sitemap.xml', '/robots.txt', '/llms.txt']) expect((await env.get(at)).status, at).toBe(404);
    // The guide says neither the name nor the id, but how to see the draft; with a key it has the id.
    for (const at of ['SKILL.md', 'mail.md']) expect(await text(`/_kz/agent/${at}`)).not.toMatch(/Rose Studio|site=demo|keelzen-demo|http demo /);
    expect(await text('/_kz/agent/SKILL.md')).toContain('/_kz/preview-entry?token=<TOKEN>&path=/');
    expect(await (await env.get('/_kz/agent/SKILL.md', 'demo.test', { authorization })).text()).toContain('name: keelzen-demo');

    const preview = await env.get('/_kz/preview/', 'demo.test', { authorization });
    expect(preview.status).toBe(200);
    expect(await preview.text()).toContain('Rose Studio');
    expect((await env.ok('preview.render', { path: '/' })).html).toContain('Rose Studio');

    await env.ok('publish');
    const live = await env.get('/');
    expect(live.status).toBe(200);
    expect(live.headers.get('x-robots-tag')).toBeNull();
    expect(await live.text()).toContain('Rose Studio');
    expect(await text('/sitemap.xml')).toContain('<loc>https://demo.test/</loc>');
    expect(await text('/_kz/agent/SKILL.md')).toContain('Rose Studio');
  });

  it('is not public after site.create either, and says so in the language of the site', async () => {
    env = await makeEnv({ site: false });
    await env.ok('site.create', { slug: 'demo', name: 'Rose Studio', locales: ['vi'], domains: ['demo.test'] });
    expect(await hidden('/', 'Trang web này chưa được đăng lên')).toContain('<html lang="vi">');
    env.platform.instance.removeDomain('demo', 'demo.test');
    createSite(env.platform, 'test', { slug: 'second', name: 'Rose Studio', locales: ['pt-BR'], domains: ['demo.test'] });
    expect(await hidden('/')).toContain('<html lang="en">'); // no text in this language
  });

  it('is not public after keelzen init', async () => {
    env = await makeEnv({ site: false });
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'keelzen-init-'));
    const cli = (...args: string[]) => run(process.execPath, ['--import', 'tsx', 'src/entry/cli.ts', ...args], process.cwd(), { ...process.env, KEELZEN_DATA: data, KEELZEN_IMAGES: 'none' });
    const init = await cli('init', '--site', 'demo', '--name', 'Rose Studio');
    expect(init.status, init.out).toBe(0);
    const get = await cli('cmd', 'site.get', '{}', '--site', 'demo');
    expect(get.stdout, get.out).toMatch(/"published": ?null/);
    // What the shell refuses is said in words, not with the lines of the source.
    const copy = await cli('export', '--site', 'demo', '--out', path.join(data, 'copy'));
    expect([copy.status, copy.out]).toEqual([1, expect.stringMatching(/nothing published yet\. Publish first [^\n]*\n$/)]);
    expect(JSON.parse(init.stdout).warnings).toBeUndefined();
    const second = await cli('init', '--site', 'second', '--name', 'Lily Studio', '--domain', 'lily.example');
    expect(JSON.parse(second.stdout).warnings).toEqual([expect.stringContaining('"demo" has none yet, "second" under lily.example.')]);
    fs.rmSync(data, { recursive: true, force: true });
  });
});

/** Makes the database what the version before left: USD in the settings of every site, in their revisions and in the snapshots. */
function likeBefore(db: SiteDb) {
  const usd = (json: string) => { const { noCurrency: _, ...s } = JSON.parse(json) as Record<string, unknown>; return { currency: 'USD', ...s }; };
  db.run("UPDATE meta SET value=? WHERE key='settings'", JSON.stringify(usd(db.get<{ value: string }>("SELECT value FROM meta WHERE key='settings'")!.value)));
  for (const r of db.all<{ id: number; before: string; after: string }>("SELECT id, before, after FROM revisions WHERE entity='settings'"))
    db.run('UPDATE revisions SET before=?, after=? WHERE id=?', JSON.stringify(usd(r.before)), JSON.stringify(usd(r.after)), r.id);
  for (const s of db.all<{ id: number; manifest: string }>('SELECT id, manifest FROM snapshots')) {
    const keys = JSON.parse(s.manifest);
    const body = stableJson(usd(db.get<{ body: string }>('SELECT body FROM objects WHERE hash=?', keys.settings)!.body));
    db.run('INSERT OR IGNORE INTO objects(hash, body) VALUES(?, ?)', sha256Hex(body), body);
    db.run('UPDATE snapshots SET manifest=? WHERE id=?', JSON.stringify({ ...keys, settings: sha256Hex(body) }), s.id);
  }
  db.exec(UNDO_V9 + "UPDATE meta SET value='6' WHERE key='schema_version'; DELETE FROM meta WHERE key='schema_steps'");
}
const upgrade = () => {
  likeBefore(site().db);
  env.platform.close('demo');
};

describe('the currency of a site', () => {
  it('is stated only when somebody set it or a price is on the site', async () => {
    env = await makeEnv();
    expect((await env.ok('site.get')).settings).not.toHaveProperty('currency');
    expect(await stated()).toBeUndefined();

    await env.ok('site.update', { patch: { currency: 'EUR' } });
    expect(await stated()).toBe('EUR');
    await env.ok('site.update', { patch: { currency: null } });
    expect(await stated()).toBeUndefined();

    // A price without a currency is shown in USD, and that is what the site then says.
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Bouquets from <kz-money value="45"></kz-money>') });
    expect(await stated()).toBe('USD');
    expect(await text('/')).toContain('$45');
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Bouquets') });
    expect(await stated()).toBeUndefined();

    await env.ok('types.set', { id: 'bouquet', def: { name: 'Bouquet', fields: [{ name: 'price', label: 'Price', type: 'money' }] } });
    const { id } = await env.ok('entries.create', { type: 'bouquet', title: 'Spring', status: 'draft', fields: { price: 45 } });
    expect(await stated()).toBeUndefined();
    await env.ok('entries.update', { id, status: 'published' });
    expect(await stated()).toBe('USD');
  });

  it('is refused when it is no currency code, in words that help', async () => {
    env = await makeEnv();
    expect((await env.run('site.update', { patch: { currency: 'dollar' } })).error).toMatchObject({ code: 'invalid_input', message: expect.stringContaining('three capital letters') });
  });
});

describe('an installation of the version before, after the upgrade', () => {
  it('that was published stays public, no longer states the USD that nobody chose, and has nothing to publish', async () => {
    env = await makeEnv();
    await env.ok('site.update', { patch: { tagline: 'Before' } });
    await env.ok('publish');
    await env.ok('site.update', { patch: { tagline: 'After' } });
    await env.ok('publish');
    upgrade();

    const home = await env.get('/');
    expect(home.status).toBe(200);
    const html = await home.text();
    expect(html).toContain('Demo Salon');
    expect(html).not.toContain('currenciesAccepted');
    expect((await env.get('/sitemap.xml')).status).toBe(200);
    expect(await env.ok('publish.pending')).toMatchObject({ added: [], changed: [], removed: [] });
    // Neither an undo nor an older snapshot brings the USD back.
    await env.ok('undo');
    expect((await env.ok('site.get')).settings).toMatchObject({ tagline: 'Before' });
    await env.ok('rollback', { snapshot: 1 });
    expect(await text('/')).not.toContain('currenciesAccepted');
    await env.ok('history.restore', { snapshot: 1 });
    expect((await env.ok('site.get')).settings).not.toHaveProperty('currency');
    // Nor does the version before, when it runs again on this data and writes it with the next change.
    const { value } = site().db.get<{ value: string }>("SELECT value FROM meta WHERE key='settings'")!;
    site().db.run("UPDATE meta SET value=? WHERE key='settings'", JSON.stringify({ ...JSON.parse(value), currency: 'USD' }));
    expect((await env.ok('site.get')).settings).not.toHaveProperty('currency');
  });

  it('that was not published is hidden until it is', async () => {
    env = await makeEnv();
    upgrade();
    expect((await env.get('/')).status).toBe(503);
  });

  it('keeps a currency that somebody chose, USD too', async () => {
    env = await makeEnv({ site: false });
    createSite(env.platform, 'test', { slug: 'demo', name: 'Demo Salon', currency: 'EUR', domains: ['demo.test'] });
    await env.ok('publish');
    site().db.exec(UNDO_V9 + "UPDATE meta SET value='6' WHERE key='schema_version'; DELETE FROM meta WHERE key='schema_steps'");
    env.platform.close('demo');
    expect(await text('/')).toContain('"currenciesAccepted":"EUR"');

    await env.ok('site.update', { patch: { currency: 'USD' } });
    await env.ok('publish');
    site().db.exec(UNDO_V9 + "UPDATE meta SET value='6' WHERE key='schema_version'; DELETE FROM meta WHERE key='schema_steps'");
    env.platform.close('demo');
    expect(await text('/')).toContain('"currenciesAccepted":"USD"');
    expect((await env.ok('site.get')).settings.currency).toBe('USD');
  });
});

describe('a site that is hidden from search engines', () => {
  it('lets them read the noindex, and names no sitemap; the static export does the same', async () => {
    env = await makeEnv();
    await env.ok('publish');
    expect(await text('/robots.txt')).toBe('User-agent: *\nAllow: /\nDisallow: /_kz/preview/\n\nSitemap: https://demo.test/sitemap.xml\n');
    await env.ok('site.update', { patch: { seo: { noindex: true } } });
    await env.ok('publish');
    const robots = await text('/robots.txt');
    expect(robots).toBe('User-agent: *\nAllow: /\nDisallow: /_kz/preview/\n');
    expect(await text('/')).toContain('<meta name="robots" content="noindex">');
    const files = new Map<string, string>();
    await exportSite(env.platform, 'demo', async (p, body) => { if (typeof body === 'string') files.set(p, body); }, { origin: 'https://demo.test' });
    expect(files.get('robots.txt')).toBe(robots);
    expect(files.get('index.html')).toContain('<meta name="robots" content="noindex">');
  });
});
