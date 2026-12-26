// Platform gaps found while building a whole site through MCP only (G1–G16): each test proves the workaround is gone.
import { afterEach, describe, expect, it, vi } from 'vitest';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { exportSite } from '../src/export/static.js';
import { sha256Hex } from '../src/core/sha256.js';
import { baseCss, baseCssFor } from '../src/core/css.js';
import { withCompression, pickEncoding } from '../src/adapters/node/compress.js';
import { SITE_JS_PATH } from '../src/render/assets.js';
import { makeEnv, hero, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const page = async (e: Env, slug: string, html: string) => {
  await e.ok('pages.create', { slug, title: slug[0]!.toUpperCase() + slug.slice(1), seo: { description: 'Test page.' } });
  await e.ok('sections.create', { id: `${slug}-s`, page: slug, html: `<section data-kz-section="${slug}-s" class="kz-section"><div class="kz-container"><h1>${slug}</h1>${html}</div></section>` });
};
const publishAndGet = async (e: Env, path: string, host = 'demo.test') => {
  await e.ok('publish', { message: 't' });
  const r = await e.get(path, host);
  return { status: r.status, html: await r.text(), res: r };
};
/** A PDF of `n` bytes (sniffed by its header). */
const pdf = (n: number) => { const b = new Uint8Array(n); b.set(new TextEncoder().encode('%PDF-1.7\n')); for (let i = 9; i < n; i++) b[i] = (i * 7919) & 255; return b; };

function mcp(e: Env, token: string) {
  let id = 0;
  return async (name: string, args: unknown) => {
    const res = await e.app.request('/mcp', {
      method: 'POST',
      headers: { host: 'demo.test', authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
}

describe('G1 media uploads larger than 4 MB', () => {
  it('MCP accepts a 6 MB base64 upload (was capped at 4 MB by the SDK default)', async () => {
    env = await makeEnv();
    const call = mcp(env, env.token(['content']));
    const file = pdf(6 * 1024 * 1024);
    const r = await call('media_upload', { data: b64(file), path: 'menu/price-menu.pdf' });
    expect(r.status).toBe(200);
    expect(r.body.result.isError, JSON.stringify(r.body.result.structuredContent?.error)).toBe(false);
    expect(r.body.result.structuredContent.data).toMatchObject({ path: 'menu/price-menu.pdf', size: file.length, sha: sha256Hex(file) });
  });

  it('media.uploadChunk assembles parts, checks order and size, and states the real limits', async () => {
    env = await makeEnv();
    const file = pdf(9 * 1024 * 1024 + 123);
    const parts = [0, 1, 2].map((i) => file.subarray(i * 4 * 1024 * 1024, (i + 1) * 4 * 1024 * 1024));
    const first = await env.ok('media.uploadChunk', { index: 0, data: b64(parts[0]!) });
    expect(first.upload).toMatch(/^up[0-9a-z]+-[0-9a-f]{12}$/);
    const missing = await env.run('media.uploadChunk', { upload: first.upload, index: 2, data: b64(parts[2]!), done: true, path: 'menu/big.pdf' });
    expect(missing.error.code).toBe('part_missing');
    await env.ok('media.uploadChunk', { upload: first.upload, index: 1, data: b64(parts[1]!) });
    const done = await env.ok('media.uploadChunk', { upload: first.upload, index: 2, data: b64(parts[2]!), done: true, path: 'menu/big.pdf', alt: 'Price menu' });
    expect(done).toMatchObject({ path: 'menu/big.pdf', size: file.length, sha: sha256Hex(file), parts: 3 });
    expect(await env.platform.ports.blob.list('sites/demo/uploads/')).toEqual([]);
    const tooBig = await env.run('media.uploadChunk', { index: 0, data: b64(new Uint8Array(4 * 1024 * 1024 + 1)) });
    expect(tooBig.error.code).toBe('part_too_large');
    const cmds = await (await env.app.request('/api/commands', { headers: { host: 'demo.test', authorization: `Bearer ${env.token(['admin'], null)}` } })).json() as any;
    const desc = cmds.commands.find((c: any) => c.name === 'media.upload').description;
    expect(desc).toContain('media.uploadChunk');
  });

  it('an over-limit MCP request names the limit and the fix', async () => {
    env = await makeEnv();
    const res = await env.app.request('/mcp', { method: 'POST', headers: { host: 'demo.test', authorization: `Bearer ${env.token(['content'])}`, 'content-type': 'application/json', accept: 'application/json', 'content-length': String(30 * 1024 * 1024) }, body: '{}' });
    expect(res.status).toBe(413);
    expect(((await res.json()) as any).error.message).toMatch(/26214400 bytes \(a 15 MB file as base64\).*media_uploadChunk/);
  });
});

describe('G2 G3 G4 item fields and option sources', () => {
  async function menu(e: Env) {
    await e.ok('types.set', { id: 'menu-item', def: { name: 'Menu item', fields: [{ name: 'group', label: 'Group', type: 'text' }, { name: 'order', label: 'Order', type: 'number' }, { name: 'price', label: 'Price', type: 'text' }] } });
    for (const [title, group] of [['Full set', 'Acrylic'], ['Exotic shape', 'Acrylic'], ['Full set', 'Solar ombré'], ['Exotic shape', 'Solar ombré']] as const)
      await e.ok('entries.create', { type: 'menu-item', title, fields: { group, order: 1, price: '$30 & up' } });
  }

  it('a field named group is kept (entry meta does not overwrite it) and the booking preset groups by it', async () => {
    env = await makeEnv();
    await menu(env);
    await env.ok('types.set', { id: 'services', def: { name: 'Service', fields: [{ name: 'group', label: 'Group', type: 'text' }] } });
    await env.ok('entries.create', { type: 'services', title: 'Gel', fields: { group: 'Manicure' } });
    await env.ok('entries.create', { type: 'services', title: 'Spa', fields: { group: 'Pedicure' } });
    const f = await env.ok('forms.create', { preset: 'booking' });
    expect(f.form.fields.find((x: any) => x.name === 'service').optionsFrom).toEqual({ type: 'services', groupField: 'group' });
    const got = await env.ok('forms.get', { id: 'booking' });
    expect(got.resolvedOptions.service).toEqual([{ value: 'Gel', label: 'Gel', group: 'Manicure' }, { value: 'Spa', label: 'Spa', group: 'Pedicure' }]);
  });

  it('the same title in two groups is qualified with its group instead of being dropped; real duplicates warn', async () => {
    env = await makeEnv();
    await menu(env);
    const r = await env.ok('forms.create', { id: 'pick', fields: [{ name: 'item', label: 'Item', type: 'select', optionsFrom: { type: 'menu-item', groupField: 'group' } }, { name: 'name', label: 'Name', required: true }] });
    expect(r.warnings.join(' ')).not.toMatch(/repeats/);
    const opts = (await env.ok('forms.get', { id: 'pick' })).resolvedOptions.item;
    expect(opts.map((o: any) => o.value)).toEqual(['Acrylic · Exotic shape', 'Acrylic · Full set', 'Solar ombré · Exotic shape', 'Solar ombré · Full set']);
    expect(opts.map((o: any) => o.label)).toEqual(['Exotic shape', 'Full set', 'Exotic shape', 'Full set']);
    await env.ok('entries.create', { type: 'menu-item', title: 'Full set', fields: { group: 'Acrylic' } });
    const again = await env.ok('forms.get', { id: 'pick' });
    expect(again.warnings.join(' ')).toMatch(/Acrylic · Full set.*repeats/);
  });

  it('list-only types suffix a taken slug; types with pages keep the URL unique', async () => {
    env = await makeEnv();
    await menu(env);
    const list = await env.ok('entries.list', { type: 'menu-item' });
    expect(list.entries.map((e: any) => e.slug)).toEqual(['exotic-shape', 'exotic-shape-2', 'full-set', 'full-set-2']);
    const explicit = await env.ok('entries.create', { type: 'menu-item', title: 'Full set', slug: 'full-set' });
    expect(explicit.slugAdjusted).toEqual({ asked: 'full-set', used: 'full-set-3' });
    await env.ok('types.set', { id: 'service', def: { name: 'Service', fields: [], url: '/services/{slug}' } });
    await env.ok('entries.create', { type: 'service', title: 'Gel' });
    expect((await env.ok('entries.create', { type: 'service', title: 'Gel' })).slug).toBe('gel-2');
    const taken = await env.run('entries.create', { type: 'service', title: 'Gel', slug: 'gel' });
    expect(taken.error.code).toBe('slug_taken');
    expect(taken.error.message).toContain('/services/{slug}');
  });
});

describe('G5 opening hours with unknown days', () => {
  it('hoursUnlisted "unknown" lists only known days everywhere; closed rows and split shifts work', async () => {
    env = await makeEnv();
    await env.ok('site.update', { patch: { timezone: 'America/Chicago', business: { type: 'NailSalon', hoursUnlisted: 'unknown', hours: [{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr'], opens: '10:00', closes: '19:00' }] } } });
    await page(env, 'contact', '<kz-slot name="hours"></kz-slot>');
    const { html } = await publishAndGet(env, '/contact');
    expect(html).toContain('Monday');
    expect(html).not.toContain('Saturday');
    expect(html).not.toContain('Closed');
    expect(html).not.toContain('schema.org/Saturday');
    expect((await (await env.get('/llms.txt')).text())).not.toMatch(/Saturday|Closed/);
    await env.ok('site.update', { patch: { business: { hours: [{ days: ['Mo'], opens: '09:00', closes: '12:00' }, { days: ['Mo'], opens: '13:00', closes: '18:00' }, { days: ['Su'], closed: true }] } } });
    const two = await publishAndGet(env, '/contact');
    expect(two.html).toMatch(/Monday<\/th><td><span>9:00 AM – 12:00 PM,<\/span> <span>1:00 PM – 6:00 PM<\/span><\/td>/);
    expect(two.html).toMatch(/Sunday<\/th><td>Closed/);
    expect(two.html).not.toContain('Tuesday');
    expect((await env.run('site.update', { patch: { business: { hours: [{ days: ['Mo'], opens: '09:00' }] } } })).error.code).toBe('invalid_input');
  });

  it('the booking preset is open on the known days only, warns about the closed-day message, and uses booking.closedMessage', async () => {
    env = await makeEnv({ now: () => new Date('2027-01-06T15:00:00Z') });
    await env.ok('site.update', { patch: { timezone: 'America/Chicago', business: { hoursUnlisted: 'unknown', hours: [{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr'], opens: '10:00', closes: '19:00' }] } } });
    const a = await env.ok('forms.create', { preset: 'booking' });
    expect(a.form.booking.openHours).toBe('business');
    expect(a.warnings.join(' ')).toContain('booking.closedMessage');
    expect(a.warnings.join(' ')).not.toContain('any day and time is accepted');
    const b = await env.ok('forms.create', { preset: 'booking', id: 'b2', booking: { openHours: [{ day: 1, open: '10:00', close: '19:00' }], closedMessage: 'Please call us to book on this day.' } });
    expect(b.warnings.join(' ')).not.toMatch(/openHours is empty|closedMessage/);
    await page(env, 'book', '<kz-form name="b2"></kz-form>');
    const { html } = await publishAndGet(env, '/book');
    expect(html).toContain('Please call us to book on this day.');
    const res = await env.app.request('/_kz/lead', { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams({ _form: 'b2', _kz_locale: 'en', name: 'Jo', phone: '(555) 555-0100', date: '2027-01-09', time: '10:30' }).toString() });
    expect(((await res.json()) as any).error.fields.date).toBe('Please call us to book on this day.');
  });
});

describe('G6 G7 G8 G13 chrome, attribute binding, tabs, painting', () => {
  it('header CTA shows on phones unless ctaOnMobile is false', async () => {
    env = await makeEnv();
    await env.ok('site.update', { patch: { header: { cta: { label: 'Book now', href: '/' } } } });
    let { html } = await publishAndGet(env, '/');
    expect(html).toMatch(/<a class="kz-btn primary" href="\/">Book now/);
    await env.ok('site.update', { patch: { header: { ctaOnMobile: false } } });
    ({ html } = await publishAndGet(env, '/'));
    expect(html).toContain('<a class="kz-btn primary hide-m" href="/">Book now');
  });

  it('{field} placeholders fill id, href and aria attributes in cards, escaped and URL-checked', async () => {
    env = await makeEnv();
    await env.ok('types.set', { id: 'cat', def: { name: 'Category', fields: [{ name: 'group', label: 'Group', type: 'select', options: [{ slug: 'gel-acrylic', name: 'Gel & Acrylic' }] }, { name: 'link', label: 'Link', type: 'url' }, { name: 'note', label: 'Note', type: 'text' }] } });
    await env.ok('components.set', { name: 'cat-card', html: '<article class="kz-card" id="{group}" aria-label="{group} – {title}" data-note="{note}"><a href="/services#{group}">Go</a> <a href="{link}">More</a><img src="/media/x.png" alt="{title}"></article>' });
    await env.ok('media.upload', { data: (await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).png().toBuffer()).toString('base64'), path: 'x.png' });
    await env.ok('entries.create', { type: 'cat', title: 'Nails "Pro" <b>', fields: { group: 'gel-acrylic', link: '/services#acrylic', note: 'a"b' } });
    await page(env, 'services', '<kz-slot name="list" of="cat" card="cat-card"></kz-slot>');
    const { html } = await publishAndGet(env, '/services');
    expect(html).toContain('<article class="kz-card" id="gel-acrylic" aria-label="Gel &amp; Acrylic – Nails &quot;Pro&quot; &lt;b&gt;" data-note="a&quot;b">');
    expect(html).toContain('<a href="/services#gel-acrylic">Go</a>');
    expect(html).toContain('<a href="/services#acrylic">More</a>');
    expect(html).toContain('alt="Nails &quot;Pro&quot; &lt;b&gt;"');
    await env.ok('components.set', { name: 'cat-card', html: '<a class="kz-card" href="{note}">x</a>' });
    const bad = await publishAndGet(env, '/services');
    expect(bad.html).toContain('<a class="kz-card">x</a>');
  });

  it('<kz-tabs> renders no-JS tabs from data-tab children, deep-linkable by id', async () => {
    env = await makeEnv();
    await page(env, 'menu', '<kz-tabs label="Price menu" all="All"><div data-tab="Manicure" id="manicure"><p>Gel $35</p></div><div data-tab="Pedicure & Spa"><p>Spa $45</p></div></kz-tabs>');
    const v = await env.ok('validate');
    expect(v.errors).toEqual([]);
    expect(v.warnings.filter((w: any) => w.code === 'unknown_tag' || w.code === 'unknown_class')).toEqual([]);
    const { html } = await publishAndGet(env, '/menu');
    expect(html).toContain('<nav class="kz-tab-list" aria-label="Price menu"><a class="kz-tab" href="#kz-tabs-1-all" data-kz-tab="all">All</a><a class="kz-tab" href="#manicure" data-kz-tab="1">Manicure</a><a class="kz-tab" href="#pedicure-spa" data-kz-tab="2">Pedicure &amp; Spa</a></nav>');
    expect(html).toContain('<div class="kz-tab-panel" id="pedicure-spa" data-kz-panel="2" tabindex="-1"><p>Spa $45</p></div>');
    expect(html).toContain('.kz-tabset>.kz-tab-panel:target');
    expect(html).toContain('.kz-tabset:has(>[data-kz-panel="2"]:target) .kz-tab[data-kz-tab="2"]');
  });

  it('<kz-tabs of="page"> makes tabs from the page sections that carry data-tab and an id', async () => {
    env = await makeEnv();
    await page(env, 'menu', '<kz-tabs of="page" label="Price menu" all="All"></kz-tabs>');
    for (const [id, label] of [['manicure', 'Manicure'], ['lash-brow', 'Lash & Brow']])
      await env.ok('sections.create', { id: `menu-${id}`, page: 'menu', html: `<section data-kz-section="menu-${id}" class="kz-section" id="${id}" data-tab="${label}"><div class="kz-container"><h2>${label}</h2></div></section>` });
    expect((await env.ok('validate')).errors).toEqual([]);
    const { html } = await publishAndGet(env, '/menu');
    expect(html).toContain('<nav class="kz-tab-list" aria-label="Price menu"><a class="kz-tab" href="#main" data-kz-tab="all">All</a><a class="kz-tab" href="#manicure">Manicure</a><a class="kz-tab" href="#lash-brow">Lash &amp; Brow</a></nav>');
    expect(html).toContain('main:has(>section[data-tab]:target)>section[data-tab]:not(:target){display:none}');
    expect(html).toContain('main:has(>#lash-brow:target) .kz-tab[href="#lash-brow"]');
  });

  it('content is painted without scrolling (content-visibility only on opt-in .kz-section.defer)', () => {
    expect(baseCss()).not.toMatch(/main>section[^{]*\{content-visibility/);
    expect(baseCss()).toContain('.kz-section.defer{content-visibility:auto');
  });
});

describe('G9 G14 site icon and primary domain', () => {
  it('settings.icon serves favicon, touch icon, manifest and head links; the favicon redirect is not needed', async () => {
    env = await makeEnv({ images: 'sharp' });
    expect((await env.ok('validate')).warnings.map((w: any) => w.code)).toContain('icon_not_set');
    const png = await sharp({ create: { width: 600, height: 600, channels: 4, background: '#8a6624' } }).png().toBuffer();
    await env.ok('media.upload', { data: png.toString('base64'), path: 'brand/icon.png' });
    await env.ok('redirects.set', { from: '/old-favicon.ico', to: '/media/brand/icon.png' });
    await env.ok('site.update', { patch: { icon: '/media/brand/icon.png' } });
    const v = await env.ok('validate');
    expect(v.warnings.map((w: any) => w.code)).not.toContain('icon_not_set');
    expect(v.warnings.map((w: any) => w.code)).not.toContain('redirect_target_missing');
    const { html } = await publishAndGet(env, '/');
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png">');
    expect(html).toContain('<link rel="manifest" href="/site.webmanifest">');
    for (const [p, size] of [['/favicon.ico', 48], ['/apple-touch-icon.png', 180], ['/_kz/icon-512.png', 512]] as const) {
      const r = await env.get(p);
      expect(r.status).toBe(200);
      expect(r.headers.get('content-type')).toBe('image/png');
      expect((await sharp(Buffer.from(await r.arrayBuffer())).metadata()).width).toBe(size);
    }
    const m = await (await env.get('/site.webmanifest')).json() as any;
    expect(m).toMatchObject({ name: 'Demo Salon', icons: [{ src: '/_kz/icon-192.png' }, { src: '/_kz/icon-512.png' }] });
    const files: string[] = [];
    await exportSite(env.platform, 'demo', async (p) => { files.push(p); });
    expect(files).toEqual(expect.arrayContaining(['favicon.ico', 'apple-touch-icon.png', '_kz/icon-192.png', '_kz/icon-512.png', 'site.webmanifest']));
  });

  it('primaryDomain drives canonical, og:url, sitemap and export; redirectToPrimary 301s other mapped hosts only', async () => {
    env = await makeEnv();
    await env.ok('site.domains.add', { domain: 'www.salon.example' });
    await env.ok('site.update', { patch: { primaryDomain: 'salon.example' } });
    const { html } = await publishAndGet(env, '/', 'demo.test');
    expect(html).toContain('<link rel="canonical" href="https://salon.example/">');
    expect(html).toContain('<meta property="og:url" content="https://salon.example/">');
    expect(await (await env.get('/sitemap.xml')).text()).toContain('<loc>https://salon.example/</loc>');
    expect((await exportSite(env.platform, 'demo', async () => undefined)).origin).toBe('https://salon.example');
    expect((await env.get('/', 'www.salon.example')).status).toBe(200); // redirect is opt-in
    await env.ok('site.update', { patch: { redirectToPrimary: true } });
    await env.ok('publish', { message: 'redirect' });
    const r = await env.get('/?utm_source=x', 'www.salon.example');
    expect(r.status).toBe(301);
    expect(r.headers.get('location')).toBe('https://salon.example/?utm_source=x');
    expect((await env.get('/', 'demo.test')).status).toBe(200); // test/local hosts are never redirected
    expect((await env.get('/', 'localhost')).status).toBe(200);
    expect((await env.run('site.update', { patch: { primaryDomain: 'https://salon.example/' } })).error.code).toBe('invalid_input');
  });

  it('a primaryDomain that is taken off the site counts no more, live at once: the first of the others takes its place until another is chosen or it is back', async () => {
    env = await makeEnv();
    const [a, b, c] = ['a', 'b', 'c'].map((x) => `${x}.salon.example`) as [string, string, string];
    for (const domain of [a, b]) await env.ok('site.domains.add', { domain });
    await env.ok('site.domains.remove', { domain: 'demo.test' });
    await env.ok('site.update', { patch: { primaryDomain: b, redirectToPrimary: true } });
    await env.ok('publish', {});
    const writer = { id: 'writer', name: 'Writer', scopes: ['content' as const], site: 'demo', via: 'mcp' as const };
    /** The addresses that a visitor of `host` is told, and the export; the status of the page. */
    const told = async (host: string) => {
      const r = await env!.get('/', host), map = await (await env!.get('/sitemap.xml', host)).text(), html = await r.text();
      const of = (re: RegExp, text = html) => re.exec(text)?.[1];
      return [r.status, of(/rel="canonical" href="https:\/\/([^/"]+)/), of(/property="og:url" content="https:\/\/([^/"]+)/), of(/<loc>https:\/\/([^/<]+)/, map), new URL((await exportSite(env!.platform, 'demo', async () => undefined)).origin).host];
    };
    const main = async () => { const { primaryDomain, redirectToPrimary } = (await env!.ok('site.get')).settings; return [primaryDomain, redirectToPrimary]; };
    expect([(await env.get('/', a)).status, await told(b), await main()]).toEqual([301, [200, b, b, b, b], [b, true]]);

    expect(await env.ok('site.domains.remove', { domain: `HTTPS://${b.toUpperCase()}/` })).toEqual({ domains: [a], primaryDomain: a });
    expect([await told(a), await main()]).toEqual([[200, a, a, a, a], [undefined, false]]);
    // It stays so after another change, for which nobody needs to be allowed more than before, and after publishing it.
    await env.ok('site.update', { patch: { business: { phone: '+15555550123' } } }, writer);
    await env.ok('publish', {});
    expect([await told(a), await main()]).toEqual([[200, a, a, a, a], [undefined, false]]);
    // Whoever chooses another one gets what he saw: no redirect.
    await env.ok('site.domains.add', { domain: c });
    expect((await env.ok('site.update', { patch: { primaryDomain: c } })).settings).toMatchObject({ primaryDomain: c, redirectToPrimary: false });
    await env.ok('publish', {});
    expect(await told(a)).toEqual([200, c, c, c, c]);
    // One that is gone is not the main one either when somebody names it, like whoever takes a change back; as soon as the site has it again, it is.
    await env.ok('site.domains.remove', { domain: c });
    const named = await env.ok('site.update', { patch: { primaryDomain: c } });
    expect([named.settings.primaryDomain, named.notes, named.warnings]).toEqual([undefined, [{ code: 'address_gone', domain: c }], [expect.stringContaining(`go by "${a}"`)]]);
    expect([await told(a), await main()]).toEqual([[200, a, a, a, a], [undefined, false]]);
    await env.ok('site.domains.add', { domain: c });
    expect([await told(a), await main()]).toEqual([[200, c, c, c, c], [c, false]]);
    // One that the site never had stays: it may be served there from elsewhere. It is said all the same, because it can be a slip.
    expect((await env.ok('site.update', { patch: { primaryDomain: 'elsewhere.example' } })).notes).toEqual([{ code: 'domain_not_mapped', to: 'elsewhere.example' }]);
    expect(await main()).toEqual(['elsewhere.example', false]);
  });

  it('a main address that is none of the domains is said when it is set and by validate, not while the site has only local ones', async () => {
    env = await makeEnv();
    const said = async (patch: object) => [(await env!.ok('site.update', { patch })).notes, (await env!.ok('validate')).warnings.find((x: any) => x.code === 'domain_not_mapped')?.message];
    expect(await said({ primaryDomain: 'typo.example.org' })).toEqual([undefined, undefined]);
    await env.ok('site.domains.add', { domain: 'salon.example' });
    expect(await said({ redirectToPrimary: true })).toEqual([[{ code: 'domain_not_mapped', to: 'typo.example.org' }], expect.stringMatching(/typo\.example\.org .*\(salon\.example\)\. After publish visitors of all of them are sent there/)]);
    expect(await said({ redirectToPrimary: false })).toEqual([expect.anything(), expect.stringContaining('canonical links')]);
    expect(await said({ tagline: 'New' })).toEqual([undefined, expect.anything()]);
    expect(await said({ primaryDomain: 'www.salon.example' })).toEqual([undefined, undefined]);
    // Under this one stands its copy at Cloudflare.
    await env.ok('deploy.cloudflare.set', { domains: ['copy.example'] });
    expect(await said({ primaryDomain: 'copy.example' })).toEqual([undefined, undefined]);
  });
});

describe('G10 log notifications', () => {
  it('provider log needs no recipients: the lead is logged and marked sent; test works too', async () => {
    env = await makeEnv();
    await env.ok('forms.create', { preset: 'contact' });
    await page(env, 'contact', '<kz-form name="contact"></kz-form>');
    await env.ok('notifications.set', { provider: 'log' });
    await env.ok('publish', { message: 'p' });
    const res = await env.app.request('/_kz/lead', { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams({ _form: 'contact', _kz_locale: 'en', name: 'Jo', phone: '(555) 555-0100', message: 'Hi' }).toString() });
    expect(res.status).toBe(200);
    await settle();
    const lead = (await env.ok('leads.list')).leads[0];
    expect(lead.notify.status).toBe('sent');
    expect(await env.ok('notifications.test')).toMatchObject({ sent: true, to: [], provider: 'log' });
    expect((await env.ok('forms.update', { id: 'contact', patch: { submitLabel: 'Send' } })).warnings.join(' ')).not.toContain('No recipients');
    const warn = await env.run('notifications.set', { provider: 'webhook', secret: 'https://hooks.example.com/x/abcdefgh' });
    expect(warn.data.warnings.join(' ')).toContain('No recipients for form(s) contact');
  });
});

describe('G11 G12 serving performance and digits', () => {
  it('compresses text responses with brotli or gzip by Accept-Encoding and caches by ETag', async () => {
    env = await makeEnv();
    await page(env, 'about', '<p>' + 'Nail care and spa. '.repeat(200) + '</p>');
    await env.ok('publish', { message: 'p' });
    const fetch = withCompression(env.app.fetch as any);
    const req = (enc: string) => fetch(new Request('http://demo.test/about', { headers: { host: 'demo.test', 'accept-encoding': enc } }));
    const br = await req('gzip, deflate, br');
    expect(br.headers.get('content-encoding')).toBe('br');
    expect(br.headers.get('vary')).toContain('Accept-Encoding');
    expect(br.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');
    const html = zlib.brotliDecompressSync(Buffer.from(await br.arrayBuffer())).toString();
    expect(html).toContain('Nail care and spa.');
    const gz = await req('gzip');
    expect(gz.headers.get('content-encoding')).toBe('gzip');
    expect(zlib.gunzipSync(Buffer.from(await gz.arrayBuffer())).toString()).toBe(html);
    expect((await req('identity')).headers.get('content-encoding')).toBeNull();
    expect(pickEncoding('br;q=0, gzip')).toBe('gzip');
    // The page for a wrong address, or for one that is gone, is as large as any other.
    await env.ok('redirects.set', { from: '/old', code: 410 });
    await env.ok('publish', { message: 'p' });
    for (const [path, status, title] of [['/nowhere', 404, 'Page not found'], ['/old', 410, 'This page is gone']] as const) {
      const res = await fetch(new Request(`http://demo.test${path}`, { headers: { host: 'demo.test', 'accept-encoding': 'br' } }));
      expect([res.status, ...['content-encoding', 'vary', 'cache-control'].map((x) => res.headers.get(x))]).toEqual([status, 'br', 'Accept-Encoding', 'public, max-age=0, must-revalidate']);
      expect(zlib.brotliDecompressSync(Buffer.from(await res.arrayBuffer())).toString()).toContain(`<h1>${title}</h1>`);
    }
  });

  it('site.js has a hashed immutable URL; export _headers mirror the cache policy; inline CSS keeps only used rules', async () => {
    env = await makeEnv();
    const { html } = await publishAndGet(env, '/');
    expect(SITE_JS_PATH).toMatch(/^\/_kz\/js\/site\.[0-9a-f]{12}\.js$/);
    expect(html).toContain(`<script src="${SITE_JS_PATH}" defer></script>`);
    const js = await env.get(SITE_JS_PATH);
    expect(js.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect((await env.get('/_kz/site.js')).status).toBe(200);
    expect(html).not.toContain('.kz-form{');
    expect(html).not.toContain('.kz-tab-list{');
    expect(html).toContain('.kz-hero{');
    expect(baseCssFor(['kz-card']).length).toBeLessThan(baseCss().length / 2);
    expect(baseCssFor(['kz-card'])).toContain('.kz-card:not(.ghost)'); // :not() arguments are not required
    const files = new Map<string, string>();
    await exportSite(env.platform, 'demo', async (p, b) => { files.set(p, typeof b === 'string' ? b : ''); });
    expect(files.get('_headers')).toMatch(/\/_kz\/js\/\*\n {2}Cache-Control: public, max-age=31536000, immutable/);
    expect(files.has(SITE_JS_PATH.slice(1))).toBe(true);
  });

  it('theme.setCss warns about a rule that hits the platform by one of its modifiers alone, and refuses nothing', async () => {
    env = await makeEnv();
    const warnings = async (css: string): Promise<string[]> => (await env!.ok('theme.setCss', { css })).warnings;
    const [top, ...more] = await warnings('.top{padding-block:6rem}');
    expect(more).toEqual([]);
    expect(top).toBe('.top: the platform uses "top" for parts of its own, .kz-split.top, and this changes them too. Combine it with the kz- class as written here, or take another name for something of your own, like .my-top.');
    expect((await env.ok('theme.getCss')).css).toBe('.top{padding-block:6rem}');

    for (const name of ['top', 'narrow', 'half', 'dark', 'feat', 'cover', 'sticky', 'primary', 'center', 'lg', 'cols-2', 'ratio-1x1', 'check']) expect((await warnings(`.${name}{margin:0}`))[0], name).toContain(`uses "${name}" for parts of its own`);
    // Wherever the rule stands and whatever is before the class: the platform's part inside is hit as well.
    for (const css of ['.page .top{margin:0}', '.page > .top{margin:0}', '.mine,\n.top{margin:0}', '*.top{margin:0}', '.top:hover{margin:0}', '.top::before{content:"}"}', '.top:not(:last-child){margin:0}', '.top.narrow{margin:0}',
      '@media (min-width:40rem){.top{margin:0}}', '@layer a,b;.top{margin:0}', '.page{color:red;.top{margin:0}}', '.a{background:url("data:image/svg+xml,{")}/* .x{ */.top{margin:0}']) expect((await warnings(css)).length, css).toBe(1);
    for (const css of ['.kz-section.top{margin:0}', '.page-top{margin:0}', '.top-bar{margin:0}', '.page.top{margin:0}', '#intro.top{margin:0}', '.top .title{margin:0}', '.kz-split{&.top{margin:0}}', '.top:not(.kz-split){margin:0}',
      '.a{background:url("#x.top{")}', '.a::after{content:".top{"}', '/* .top{} */.a{margin:0}', '@keyframes top{from{margin:0}}', '.c-accent{margin:0}', '.photo-ring{margin:0}']) expect(await warnings(css), css).toEqual([]);
    // One warning for one name, with every selector that has it.
    expect(await warnings('.top{margin:0}.page .top{margin:0}.top{padding:0}.dark{color:red}')).toEqual([expect.stringMatching(/^\.top, \.page \.top: /), expect.stringMatching(/^\.dark: .* \.kz-section\.dark,/)]);
  });

  it('prices use lining digits; fonts.numerals sets them site-wide', async () => {
    env = await makeEnv();
    expect(baseCss()).toContain('.kz-price,.kz-amount,.kz-stat b,.kz-hours td,.nums{font-variant-numeric:lining-nums tabular-nums}');
    const css = await env.ok('theme.setCss', { css: '.lx-from{font-variant-numeric:lining-nums;font:600 1rem/1.2 serif}' });
    expect(css.warnings[0]).toContain('"font:" after "font-variant-numeric" resets it');
    await env.ok('tokens.update', { patch: { fonts: { numerals: 'lining' } } });
    const { html } = await publishAndGet(env, '/');
    expect(html).toContain('--kz-nums:lining-nums');
  });
});

describe('G15 G16 lists, paging, map', () => {
  it('the default price list shows a text price field and a description line', async () => {
    env = await makeEnv();
    await env.ok('types.set', { id: 'menu-item', def: { name: 'Menu item', fields: [{ name: 'price', label: 'Price', type: 'text' }, { name: 'note', label: 'Note', type: 'text' }] } });
    await env.ok('entries.create', { type: 'menu-item', title: 'Polish change', fields: { price: '$7 / $13', note: 'Hands / feet' } });
    await env.ok('entries.create', { type: 'menu-item', title: 'Gel X', fields: { price: '+$5 & up' } });
    await page(env, 'menu', '<kz-slot name="list" of="menu-item" desc="note"></kz-slot>');
    const { html } = await publishAndGet(env, '/menu');
    expect(html).toContain('<li class="kz-price-row"><span>Polish change<small>Hands / feet</small></span><span class="kz-amount">$7 / $13</span></li>');
    expect(html).toContain('<span class="kz-amount">+$5 &amp; up</span>');
  });

  it('sections.list names who uses each section, and reads the pages and entries once for all of them', async () => {
    env = await makeEnv();
    for (const slug of ['about', 'team', 'prices']) await page(env, slug, '');
    await env.ok('pages.update', { id: 'team', sections: ['team-s', 'about-s'] });
    const reads = (['pages', 'entries'] as const).map((x) => vi.spyOn(env!.platform.site('demo'), x));
    const { sections } = await env.ok('sections.list');
    expect(reads.map((x) => x.mock.calls.length)).toEqual([1, 1]);
    expect(Object.fromEntries(sections.map((x: any) => [x.id, x.usedBy]))).toMatchObject({ 'about-s': ['page:about', 'page:team'], 'team-s': ['page:team'], 'prices-s': ['page:prices'] });
    expect((await env.ok('sections.get', { id: 'about-s' })).usedBy).toEqual(['page:about', 'page:team']);
    expect((await env.ok('pages.delete', { id: 'team' })).sectionsDeleted).toEqual(['team-s']);
  });

  it('entries.list pages with limit/offset; map slot has a link mode without an iframe', async () => {
    env = await makeEnv();
    await env.ok('types.set', { id: 'svc', def: { name: 'S', fields: [] } });
    for (let i = 0; i < 5; i++) await env.ok('entries.create', { type: 'svc', title: `S${i}`, order: i });
    const p1 = await env.ok('entries.list', { type: 'svc', limit: 2 });
    expect(p1).toMatchObject({ total: 5, offset: 0, limit: 2, next: 2 });
    expect((await env.ok('entries.list', { type: 'svc', limit: 2, offset: 4 })).next).toBeNull();
    await env.ok('site.update', { patch: { business: { address: { street: '1 Main St', locality: 'Wrenfield', region: 'WF' }, mapEmbed: 'https://www.google.com/maps/embed?pb=x' } } });
    await page(env, 'contact', '<kz-slot name="map" mode="link"></kz-slot>');
    const { html } = await publishAndGet(env, '/contact');
    expect(html).not.toContain('<iframe');
    expect(html).toContain('href="https://www.google.com/maps/search/?api=1&amp;query=Demo%20Salon%2C%201%20Main%20St%2C%20Wrenfield%2C%20WF"');
    void hero;
  });
});
