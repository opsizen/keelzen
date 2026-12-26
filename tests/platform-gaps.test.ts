// Second round of platform gaps: lead re-notification, persistent lead rate limits, per-locale media alt text, the preview
// token in a cookie instead of the URL, and no-JS form success on static pages (CSS :target).
import { afterEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { createNodePlatform } from '../src/adapters/node/platform.js';
import { createApp } from '../src/http/app.js';
import { exportSite } from '../src/export/static.js';
import { LEAD_LIMITS, takeRate } from '../src/core/leads.js';
import { LIMITS as WORKER_LIMITS } from '../src/deploy/cloudflare/worker.js';
import { hmacSha256Hex } from '../src/core/sha256.js';
import { SITE_SCHEMA_VERSION } from '../src/core/db-schema.js';
import { makeEnv, UNDO_V4, type Env } from './helpers.js';
import type { Actor } from '../src/core/instance.js';

let env: Env | undefined;
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanups.splice(0)) f();
  env?.close();
  env = undefined;
});

const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
let ipSeq = 0;
const nextIp = () => `192.0.2.${(++ipSeq % 250) + 1}`;

const send = (e: Env, body: Record<string, string>, o: { ip?: string; json?: boolean; app?: Env['app'] } = {}) =>
  (o.app ?? e.app).request('/_kz/lead', {
    method: 'POST',
    headers: { host: 'demo.test', 'content-type': 'application/x-www-form-urlencoded', 'x-test-ip': o.ip ?? nextIp(), ...(o.json === false ? {} : { accept: 'application/json' }) },
    body: new URLSearchParams(body).toString(),
  });
const contact = { _form: 'contact', _kz_locale: 'en', _kz_page: '/', name: 'Ann', email: 'ann@example.com' };

async function contactSite(o: { now?: () => Date } = {}) {
  const e = await makeEnv({ now: o.now });
  await e.ok('forms.set', { id: 'contact', fields: [{ name: 'name', label: 'Name', required: true }, { name: 'email', label: 'Email', type: 'email', required: true }] });
  await e.ok('publish', {});
  return e;
}

function mcp(e: Env, token: string) {
  let id = 0;
  return async (name: string, args: unknown) => {
    const res = await e.app.request('/mcp', {
      method: 'POST',
      headers: { host: 'demo.test', authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }),
    });
    return (await res.json()) as any;
  };
}

describe('leads.renotify', () => {
  it('re-sends one failed lead after the settings are fixed and updates its delivery fields', async () => {
    env = await contactSite();
    await env.ok('notifications.set', { provider: 'webhook', to: ['owner@example.com'], secret: 'https://hooks.example.com/hook/SECRET-1' });
    let status = 400;
    const bodies: any[] = [];
    env.platform.notifier.fetchImpl = (async (_u: string, init: RequestInit) => { bodies.push(JSON.parse(String(init.body))); return new Response('x', { status }); }) as unknown as typeof fetch;
    const id = (await (await send(env, contact)).json()).id;
    await settle();
    let lead = await env.ok('leads.get', { id });
    expect(lead.notify).toMatchObject({ status: 'failed', attempts: 1 });
    expect(lead.notify.error).toContain('HTTP 400');

    status = 200;
    const r = await env.ok('leads.renotify', { id });
    expect(r.results).toEqual([{ id, result: 'sent', error: null, attempts: 1 }]);
    expect(r.summary).toEqual({ total: 1, sent: 1, retry: 0, failed: 0, skipped: 0 });
    lead = await env.ok('leads.get', { id });
    expect(lead.notify).toMatchObject({ status: 'sent', error: null, attempts: 1, nextAt: null });
    expect(bodies).toHaveLength(2);
    expect(bodies[1].to).toEqual(['owner@example.com']);

    // Already delivered: skipped unless forced.
    expect((await env.ok('leads.renotify', { id })).results[0].result).toBe('skipped');
    expect((await env.ok('leads.renotify', { id, force: true })).results[0].result).toBe('sent');
    expect(bodies).toHaveLength(3);
    expect((await env.ok('notifications.get')).deliveries).toEqual({ sent: 1, pending: 0, failed: 0 });
  });

  it('re-sends every failed lead since a time, skips spam, restarts the backoff and pages with next.since', async () => {
    const clock = { now: new Date('2027-02-01T10:00:00Z') };
    env = await contactSite({ now: () => clock.now });
    await env.ok('notifications.set', { provider: 'webhook', to: ['owner@example.com'], secret: 'https://hooks.example.com/hook/SECRET-2' });
    let status = 400;
    env.platform.notifier.fetchImpl = (async () => new Response('x', { status })) as unknown as typeof fetch;
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      clock.now = new Date(Date.UTC(2027, 1, 1, 10, i));
      ids.push((await (await send(env, { ...contact, name: `N${i}` })).json()).id);
      await settle();
    }
    await env.ok('leads.update', { id: ids[3], status: 'spam' });
    // Old failures before `since` stay as they are.
    const r1 = await env.ok('leads.renotify', { since: '2027-02-01T10:01:00Z', limit: 1 });
    expect(r1.results.map((x: { id: string }) => x.id)).toEqual([ids[1]]);
    expect(r1.results[0].result).toBe('failed');
    expect(r1.next).toEqual({ since: '2027-02-01T10:02:00.000Z' });

    // A retryable failure starts a fresh retry series (attempt 1, retry in a minute).
    status = 503;
    const r2 = await env.ok('leads.renotify', { since: r1.next.since });
    expect(r2.results.map((x: { id: string; result: string }) => [x.id, x.result])).toEqual([[ids[2], 'retry']]);
    expect(r2.next).toBeNull();
    const pending = await env.ok('leads.get', { id: ids[2] });
    expect(pending.notify).toMatchObject({ status: 'pending', attempts: 1 });

    status = 200;
    const r3 = await env.ok('leads.renotify', { since: '2027-01-01' });
    expect(r3.summary).toEqual({ total: 3, sent: 3, retry: 0, failed: 0, skipped: 0 });
    const spam = await env.ok('leads.get', { id: ids[3] });
    expect(spam.notify.status).toBe('failed');
    expect(env.platform.notifier.pendingCount()).toBe(0);
  });

  it('needs admin, a provider and exactly one of id or since; MCP exposes it as leads_renotify', async () => {
    env = await contactSite();
    const publisher: Actor = { id: 'p', name: 'agent', scopes: ['publish'], site: 'demo', via: 'mcp' };
    expect((await env.run('leads.renotify', { since: '2027-01-01' }, publisher)).error.code).toBe('forbidden');
    expect((await env.run('leads.renotify', { since: '2027-01-01' })).error.code).toBe('notify_off');
    await env.ok('notifications.set', { provider: 'log' });
    expect((await env.run('leads.renotify', {})).error.code).toBe('invalid_input');
    expect((await env.run('leads.renotify', { id: 'lead_missing' })).error.code).toBe('lead_not_found');
    const id = (await (await send(env, contact)).json()).id;
    await settle();
    const admin = env.platform.instance.createToken('root', ['admin'], null).token;
    const res = await mcp(env, admin)('leads_renotify', { id, force: true });
    expect(res.result.isError).toBeFalsy();
    expect(JSON.stringify(res.result)).toContain('"result":"sent"');
  });
});

describe('lead rate limits in the site database', () => {
  it('match the Worker numbers and count like its D1 counter (fixed window, over-limit hits still count)', () => {
    expect(LEAD_LIMITS.perVisitor).toEqual(WORKER_LIMITS.perVisitor);
    expect(LEAD_LIMITS.perSite).toEqual(WORKER_LIMITS.perSite);
  });

  it('survive a restart, are shared by a second process and reset when the window ends', async () => {
    const clock = { now: new Date('2027-03-01T12:00:00Z') };
    env = await contactSite({ now: () => clock.now });
    const ip = '198.51.100.77';
    for (let i = 0; i < 5; i++) expect((await send(env, contact, { ip })).status).toBe(200);
    expect((await send(env, contact, { ip })).status).toBe(429);
    const db = env.platform.site('demo').db;
    expect(db.get<{ n: number }>("SELECT n FROM rate_limits WHERE key LIKE 'v:%'")!.n).toBe(6);
    expect(db.get<{ n: number }>("SELECT n FROM rate_limits WHERE key='s:demo'")!.n).toBe(6);

    // Restart: the site database is reopened, the count is still there.
    env.platform.close('demo');
    expect((await send(env, contact, { ip })).status).toBe(429);

    // Another server process on the same data directory sees the same count.
    const other = await createNodePlatform({ dataDir: env.dir, images: 'none', quiet: true, now: () => clock.now });
    cleanups.push(() => { other.runner.stopAll(); other.platform.closeAll(); other.platform.ports.instanceDb.close(); });
    const app2 = createApp(other.platform, { clientIp: (c) => c.req.header('x-test-ip') ?? '203.0.113.9' });
    expect((await send(env, contact, { ip, app: app2 })).status).toBe(429);
    expect((await send(env, contact, { app: app2 })).status).toBe(200);

    clock.now = new Date('2027-03-01T12:10:00Z'); // the 10-minute visitor window has ended
    expect((await send(env, contact, { ip })).status).toBe(200);
  });

  it('takeRate counts every hit in the window and starts over after it', async () => {
    env = await makeEnv();
    const db = env.platform.site('demo').db;
    const k = [{ key: 't', max: 2, windowMs: 1000 }];
    expect([takeRate(db, k, 0), takeRate(db, k, 10), takeRate(db, k, 20), takeRate(db, k, 999)]).toEqual([true, true, false, false]);
    expect(db.get<{ n: number; until: number }>("SELECT n, until FROM rate_limits WHERE key='t'")).toEqual({ n: 4, until: 1000 });
    expect(takeRate(db, k, 1000)).toBe(true);
    expect(db.get<{ n: number; until: number }>("SELECT n, until FROM rate_limits WHERE key='t'")).toEqual({ n: 1, until: 2000 });
  });
});

describe('per-locale media alt text', () => {
  const png = () => sharp({ create: { width: 8, height: 6, channels: 3, background: '#c4953a' } }).png().toBuffer();

  async function bilingual() {
    const e = await makeEnv({ locales: ['en', 'vi'] });
    await e.ok('pages.create', { slug: 'gallery', title: 'Gallery', seo: { description: 'Photos.' } });
    await e.ok('sections.create', { id: 'pics', page: 'gallery', html: '<section data-kz-section="pics" class="kz-section"><div class="kz-container"><h1>Gallery</h1><img src="/media/salon.png"><img src="/media/salon.png" alt="Own text"></div></section>' });
    await e.ok('pages.translate', { id: 'gallery', locale: 'vi', slug: 'thu-vien', title: 'Thư viện' });
    return e;
  }
  const alts = (html: string) => [...html.matchAll(/<img[^>]*\balt="([^"]*)"/g)].map((m) => m[1]);

  it('stores alt per locale, renders the page locale with default-locale fallback, and keeps it through publish and export', async () => {
    env = await bilingual();
    const up = await env.ok('media.upload', { data: (await png()).toString('base64'), path: 'salon.png', alt: { en: 'Salon interior', vi: 'Không gian tiệm' } });
    expect(up).toMatchObject({ alt: 'Salon interior', alts: { vi: 'Không gian tiệm' } });
    await env.ok('publish', {});
    expect(alts(await (await env.get('/gallery')).text())).toEqual(['Salon interior', 'Own text']);
    expect(alts(await (await env.get('/vi/thu-vien')).text())).toEqual(['Không gian tiệm', 'Own text']);

    // A string with locale sets one locale; "" removes it and the default-locale text shows again.
    expect(await env.ok('media.update', { path: 'salon.png', alt: 'Tiệm sáng sủa', locale: 'vi' })).toMatchObject({ alt: 'Salon interior', alts: { vi: 'Tiệm sáng sủa' } });
    const cleared = await env.ok('media.update', { path: 'salon.png', alt: { vi: '' } });
    expect(cleared.alts).toBeUndefined();
    await env.ok('publish', {});
    expect(alts(await (await env.get('/vi/thu-vien')).text())).toEqual(['Salon interior', 'Own text']);
    // A plain string keeps its old meaning: the default-locale alt.
    expect(await env.ok('media.update', { path: 'salon.png', alt: 'Salon' })).toMatchObject({ alt: 'Salon' });
    expect((await env.run('media.update', { path: 'salon.png', alt: { fr: 'Salon' } })).error.code).toBe('unknown_locale');
    expect((await env.run('media.update', { path: 'salon.png', alt: { vi: 'x' }, locale: 'vi' })).error.code).toBe('invalid_input');
    expect((await env.ok('media.list', { q: 'sáng' })).total).toBe(0);

    await env.ok('media.update', { path: 'salon.png', alt: { vi: 'Tiệm sáng sủa' } });
    expect((await env.ok('media.list', { q: 'sáng' })).total).toBe(1);
    await env.ok('publish', {});
    const files = new Map<string, string>();
    await exportSite(env.platform, 'demo', async (p, b) => { if (p.endsWith('.html')) files.set(p, String(b)); });
    expect(alts(files.get('vi/thu-vien.html')!)).toEqual(['Tiệm sáng sủa', 'Own text']);
    expect(alts(files.get('gallery.html')!)).toEqual(['Salon', 'Own text']);
  });

  it('MCP media tools accept localized alt', async () => {
    env = await bilingual();
    const call = mcp(env, env.token(['content']));
    const up = await call('media_upload', { data: (await png()).toString('base64'), path: 'salon.png', alt: 'Salon' });
    expect(up.result.isError).toBeFalsy();
    const res = await call('media_update', { path: 'salon.png', alt: { vi: 'Tiệm' } });
    expect(res.result.isError).toBeFalsy();
    expect(env.platform.site('demo').media('salon.png')).toMatchObject({ alt: 'Salon', alts: { vi: 'Tiệm' } });
  });

  it('the list of the files has pages, also what a search finds', async () => {
    env = await makeEnv();
    const data = (await png()).toString('base64');
    for (const n of ['a', 'b', 'c', 'd', 'e']) await env.ok('media.upload', { path: `${n}.png`, data, alt: 'bd'.includes(n) ? 'The window' : 'The door' });
    const list = async (x: object) => { const { media, ...page } = await env!.ok('media.list', x); return [media.map((m: any) => m.path[0]).join(''), page]; };
    expect(await list({ limit: 2 })).toEqual(['ab', { total: 5, offset: 0, limit: 2, next: 2 }]);
    expect(await list({ limit: 2, offset: 2 })).toEqual(['cd', { total: 5, offset: 2, limit: 2, next: 4 }]);
    expect(await list({ limit: 2, offset: 4 })).toEqual(['e', { total: 5, offset: 4, limit: 2, next: null }]);
    expect(await list({ offset: 9 })).toEqual(['', { total: 5, offset: 9, limit: 200, next: null }]);
    expect([await list({ q: 'door', limit: 2 }), await list({ q: 'door', limit: 2, offset: 2 })]).toEqual([['ac', { total: 3, offset: 0, limit: 2, next: 2 }], ['e', { total: 3, offset: 2, limit: 2, next: null }]]);
  });

  it('migrates a v2 site database additively and keeps existing alt text', async () => {
    env = await makeEnv();
    const db = env.platform.site('demo').db;
    // Turn the fresh database back into a v2 one with a media row.
    db.exec(`${UNDO_V4} DROP TABLE rate_limits; ALTER TABLE media DROP COLUMN alts; UPDATE meta SET value='2' WHERE key='schema_version'; DELETE FROM meta WHERE key='schema_steps';`);
    db.run("INSERT INTO media(path, mime, size, width, height, alt, sha, created_at) VALUES('old.png','image/png',10,8,6,'Old alt','abc','2026-01-01T00:00:00.000Z')");
    env.platform.close('demo');
    const site = env.platform.site('demo');
    expect(site.db.get<{ value: string }>("SELECT value FROM meta WHERE key='schema_steps'")!.value).toBe(String(SITE_SCHEMA_VERSION));
    expect(site.media('old.png')).toMatchObject({ alt: 'Old alt' });
    expect(site.media('old.png')!.alts).toBeUndefined();
    expect(site.db.all('SELECT * FROM rate_limits')).toEqual([]);
  });
});

describe('preview token in a cookie', () => {
  const cookieOf = (r: Response) => r.headers.get('set-cookie') ?? '';

  it('POST /_kz/preview-entry trades the bearer token for an HttpOnly SameSite=Lax cookie that holds no token', async () => {
    env = await makeEnv();
    const token = env.token(['read']);
    const r = await env.app.request('/_kz/preview-entry?path=/about', { method: 'POST', headers: { host: 'demo.test', authorization: `Bearer ${token}` } });
    expect(r.status).toBe(200);
    expect((await r.json()).data).toEqual({ site: 'demo', url: '/_kz/preview/about?site=demo', expiresIn: 7200 });
    const set = cookieOf(r);
    expect(set).toMatch(/^kz_preview_demo=tok_[a-f0-9]+\.\d+\.[a-f0-9]{64}; /);
    expect(set).toContain('HttpOnly');
    expect(set).toContain('SameSite=Lax');
    expect(set).toContain('Path=/_kz/preview');
    expect(set).toContain('Max-Age=7200');
    expect(set).not.toContain('Secure');
    expect(set).not.toContain(token);
    expect(r.headers.get('referrer-policy')).toBe('no-referrer');

    const page = await env.get('/_kz/preview/', 'demo.test', { cookie: set.split(';')[0]! });
    expect(page.status).toBe(200);
    expect(page.headers.get('referrer-policy')).toBe('no-referrer');
    expect(page.headers.get('x-robots-tag')).toContain('noindex');
    expect(page.headers.get('cache-control')).toBe('no-store');
    expect(await page.text()).toMatch(/<meta name="robots" content="noindex/);

    const https = await env.app.request('/_kz/preview-entry', { method: 'POST', headers: { host: 'demo.test', 'x-forwarded-proto': 'https', authorization: `Bearer ${token}` } });
    expect(cookieOf(https)).toContain('Secure');
  });

  it('GET /_kz/preview-entry?token= sets the cookie and redirects without the token; the bare preview needs it', async () => {
    env = await makeEnv();
    const token = env.token(['read']);
    const r = await env.get(`/_kz/preview-entry?token=${token}&site=demo&path=/about`);
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/_kz/preview/about?site=demo');
    expect(r.headers.get('referrer-policy')).toBe('no-referrer');
    const cookie = cookieOf(r).split(';')[0]!;
    expect((await env.get('/_kz/preview/?site=demo')).status).toBe(401);
    expect((await env.get('/_kz/preview/?site=demo', 'demo.test', { cookie })).status).toBe(200);
    expect((await env.get('/_kz/preview-entry?token=kz_wrong_wrong_wrong_wrong_wrong&site=demo')).status).toBe(401);
    // A header token still works directly (agents, curl).
    expect((await env.get('/_kz/preview/', 'demo.test', { authorization: `Bearer ${token}` })).status).toBe(200);
  });

  it('the ticket is bound to its site, cannot be forged, ends with revocation and expires', async () => {
    const clock = { now: new Date('2027-04-01T08:00:00Z') };
    env = await makeEnv({ now: () => clock.now });
    env.platform.instance.addSite('other', 'Other');
    env.platform.instance.addDomain('other', 'other.test');
    const admin = env.platform.instance.createToken('root', ['admin'], null);
    const r = await env.app.request('/_kz/preview-entry', { method: 'POST', headers: { host: 'demo.test', authorization: `Bearer ${admin.token}` } });
    const value = cookieOf(r).split(';')[0]!.split('=')[1]!;
    expect((await env.get('/_kz/preview/', 'demo.test', { cookie: `kz_preview_demo=${value}` })).status).toBe(200);
    expect((await env.get('/_kz/preview/', 'other.test', { cookie: `kz_preview_other=${value}` })).status).toBe(401);
    const forged = value.replace(/\.(\d+)\./, (_m, exp) => `.${Number(exp) + 3600_000}.`);
    expect((await env.get('/_kz/preview/', 'demo.test', { cookie: `kz_preview_demo=${forged}` })).status).toBe(401);
    // A site-bound token cannot open another site's preview.
    const bound = env.token(['read'], 'demo');
    expect((await env.app.request('/_kz/preview-entry', { method: 'POST', headers: { host: 'demo.test', authorization: `Bearer ${bound}`, 'x-keelzen-site': 'other' } })).status).toBe(401);

    clock.now = new Date('2027-04-01T10:00:01Z'); // past the 2-hour lifetime
    expect((await env.get('/_kz/preview/', 'demo.test', { cookie: `kz_preview_demo=${value}` })).status).toBe(401);
    clock.now = new Date('2027-04-01T08:30:00Z');
    expect((await env.get('/_kz/preview/', 'demo.test', { cookie: `kz_preview_demo=${value}` })).status).toBe(200);
    env.platform.instance.revokeToken(admin.rec.id);
    expect((await env.get('/_kz/preview/', 'demo.test', { cookie: `kz_preview_demo=${value}` })).status).toBe(401);
  });

  it('HMAC-SHA-256 matches RFC 4231', () => {
    expect(hmacSha256Hex('Jefe', 'what do ya want for nothing?')).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
    expect(hmacSha256Hex(new Uint8Array(131).fill(0xaa), 'Test Using Larger Than Block-Size Key - Hash Key First')).toBe('60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54');
  });
});

describe('no-JS form success on static pages', () => {
  async function formPage() {
    const e = await contactSite();
    await e.ok('pages.create', { slug: 'contact', title: 'Contact', seo: { description: 'Write to us.' } });
    await e.ok('sections.create', { id: 'c', page: 'contact', html: '<section data-kz-section="c" class="kz-section"><div class="kz-container"><h1>Contact</h1><kz-form name="contact"></kz-form><kz-form name="contact"></kz-form></div></section>' });
    await e.ok('publish', {});
    return e;
  }

  it('the page carries the success text hidden, shown by CSS :target; the redirect lands on that anchor', async () => {
    env = await formPage();
    const html = await (await env.get('/contact')).text();
    expect(html.match(/id="kz-sent-contact"/g)).toHaveLength(1); // a second form of the same name gets no duplicate id
    expect(html).toContain('role="status" aria-live="polite"');
    expect(html).toMatch(/<p class="kz-form-msg" [^>]*><span class="kz-sent" id="kz-sent-contact">[^<]+<\/span><\/p>/);
    const css = html + (await Promise.all([...html.matchAll(/href="(\/_kz\/[^"]+\.css)"/g)].map(async (m) => (await env!.get(m[1]!)).text()))).join('');
    expect(css).toContain('.kz-sent{display:none;');
    expect(css).toContain('.kz-sent:target{display:inline}');

    const r = await send(env, { ...contact, _kz_page: '/contact' }, { json: false });
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/contact#kz-sent-contact');
    // Honeypot hits land on the same anchor (bots learn nothing).
    const bot = await send(env, { ...contact, _kz_page: '/contact', _kz_hp: 'x' }, { json: false });
    expect(bot.headers.get('location')).toBe('/contact#kz-sent-contact');
    // Old ?sent links still render the message server-side.
    expect(await (await env.get('/contact?sent=contact')).text()).toContain('<p class="kz-form-msg ok"');
  });

  it('static export pages contain the hidden success text (no query string or JS needed)', async () => {
    env = await formPage();
    const files = new Map<string, string>();
    await exportSite(env.platform, 'demo', async (p, b) => { if (p.endsWith('.html')) files.set(p, String(b)); });
    expect(files.get('contact.html')).toContain('<span class="kz-sent" id="kz-sent-contact">');
  });
});

