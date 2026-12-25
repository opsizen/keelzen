import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { getCommand } from '../src/commands/registry.js';
import { handle, resetCaches, LIMITS, type D1, type D1Stmt, type Env } from '../src/deploy/cloudflare/worker.js';
import { D1_SCHEMA, FORMS_GLOBAL, isoInZone, type FormsFile } from '../src/deploy/cloudflare/shared.js';
import { CfConfigSchema, notifyFor, wranglerConfig, prerequisites } from '../src/deploy/cloudflare/config.js';
import { MAX_BUNDLE_BYTES } from '../src/adapters/node/deploy-cloudflare.js';
import { uiLocales } from '../src/i18n/index.js';
import { pageCsp } from '../src/core/csp.js';
import { exportSite } from '../src/export/static.js';
import { makeEnv, type Env as TestEnv } from './helpers.js';

// ---- in-memory D1 on node:sqlite ----
function d1(): D1 & { sql: DatabaseSync } {
  const sql = new DatabaseSync(':memory:');
  for (const s of D1_SCHEMA) sql.exec(s);
  // node:sqlite does not bind ?NNN like D1 does: expand numbered parameters into plain ones.
  const stmt = (q0: string, a0: unknown[] = []): D1Stmt & { exec(): Record<string, unknown>[] } => {
    const args: unknown[] = [];
    const q = /\?\d/.test(q0) ? q0.replace(/\?(\d+)/g, (_, n) => { args.push(a0[Number(n) - 1]); return '?'; }) : q0;
    if (!/\?\d/.test(q0)) args.push(...a0);
    return {
    bind: (...v: unknown[]) => stmt(q0, v),
    exec: () => sql.prepare(q).all(...(args as never[])) as Record<string, unknown>[],
    async first<T>() { return ((sql.prepare(q).all(...(args as never[]))[0]) ?? null) as T | null; },
    async all<T>() { return { results: sql.prepare(q).all(...(args as never[])) as T[], success: true }; },
    async run() { sql.prepare(q).run(...(args as never[])); return { results: [], success: true }; },
    };
  };
  return {
    sql,
    prepare: (q) => stmt(q),
    async batch<T>(stmts: D1Stmt[]) { return stmts.map((s) => ({ results: (s as ReturnType<typeof stmt>).exec() as T[], success: true })); },
  };
}

const FORMS: FormsFile = {
  version: 1,
  site: { slug: 'salon', name: 'Demo Salon', defaultLocale: 'en', locales: ['en', 'vi'], timezone: 'America/Chicago' },
  forms: [{ id: 'booking', kind: 'booking', fields: [
    { name: 'name', type: 'text', label: { en: 'Name', vi: 'Tên' }, required: true },
    { name: 'email', type: 'email', label: 'Email', required: true },
    { name: 'service', type: 'select', label: 'Service', options: [{ value: 'gel', label: 'Gel' }, { value: 'acrylic', label: 'Acrylic' }] },
  ], notify: { to: ['business@example.com'] } }],
};
const g = globalThis as Record<string, unknown>;

function workerEnv(over: Partial<Env> = {}) {
  const db = d1();
  const assetHits: string[] = [];
  const env: Env = {
    ASSETS: {
      async fetch(req) {
        const u = new URL(typeof req === 'string' ? req : req.url);
        assetHits.push(u.pathname);
        return new Response('<h1>404</h1>', { status: 404, headers: { 'content-type': 'text/html' } });
      },
    },
    DB: db,
    KZ_SITE: 'salon',
    KZ_NOTIFY: JSON.stringify({ provider: 'send_email', from: 'booking@salon.test', to: ['owner@example.net'], origin: 'https://salon.test' }),
    ...over,
  };
  const waits: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void waits.push(p) };
  const rows = () => db.sql.prepare('SELECT * FROM leads ORDER BY rowid').all() as Record<string, string | null>[];
  return { env, ctx, db, waits, rows, assetHits, settle: () => Promise.all(waits) };
}

const post = (body: string | Record<string, unknown>, headers: Record<string, string> = {}) => new Request('https://salon.test/_kz/lead', {
  method: 'POST',
  headers: typeof body === 'string' ? { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '198.51.100.7', ...headers } : { 'content-type': 'application/json', accept: 'application/json', 'cf-connecting-ip': '198.51.100.7', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const NOW = new Date('2026-12-22T15:30:00.000Z');

describe('cloudflare worker', () => {
  beforeEach(() => {
    resetCaches();
    g[FORMS_GLOBAL] = FORMS; // what the deploy embeds at the top of worker.js
  });
  afterEach(() => { delete g[FORMS_GLOBAL]; });

  it('refuses leads when no forms were embedded', async () => {
    delete g[FORMS_GLOBAL];
    const w = workerEnv();
    const res = await handle(post({ _form: 'booking', name: 'Jane', email: 'jane@example.com' }), w.env, w.ctx);
    expect(res.status).toBe(500);
    expect(((await res.json()) as any).error.code).toBe('forms_missing');
  });

  it('stores a JSON lead in D1 with a site-timezone timestamp and emails via send_email', async () => {
    const sent: { from: string; to: string; raw: string }[] = [];
    const w = workerEnv({ EMAIL: { async send(m) { sent.push(m as never); } } });
    class EmailMessage { constructor(public from: string, public to: string, public raw: string) {} }
    const res = await handle(post({ _form: 'booking', name: 'Jane', email: 'jane@example.com', service: 'gel', _kz_locale: 'vi', _kz_page: '/vi/booking', utm_source: 'google' }), w.env, w.ctx, { now: () => NOW, EmailMessage });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; id: string };
    expect(body.ok).toBe(true);
    await w.settle();
    const [row] = w.rows();
    expect(row).toMatchObject({ id: body.id, site: 'salon', form_id: 'booking', locale: 'vi', page: '/vi/booking', created_at: '2026-12-22T09:30:00.000-06:00', status: 'new', notify_error: null });
    expect(JSON.parse(row!.fields!)).toEqual({ name: 'Jane', email: 'jane@example.com', service: 'gel' });
    expect(JSON.parse(row!.source!)).toEqual({ utm_source: 'google' });
    expect(row!.notified_at).toBe('2026-12-22T09:30:00.000-06:00');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.from).toBe('booking@salon.test');
    expect(sent[0]!.to).toBe('owner@example.net');
    expect(sent[0]!.raw).toContain('Reply-To: jane@example.com');
    expect(sent[0]!.raw).toContain('Message-ID: <');
  });

  it('redirects urlencoded posts back to the page at the #kz-sent-<form> success anchor', async () => {
    const w = workerEnv();
    const res = await handle(post('_form=booking&name=Jane&email=jane%40example.com&_kz_page=%2Fbooking'), w.env, w.ctx, { now: () => NOW });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/booking#kz-sent-booking');
    expect(w.rows()).toHaveLength(1);
    // A line break in the page would add a line to the email, and is no part of an address.
    const broken = await handle(post('_form=booking&name=Jane&email=jane%40example.com&_kz_page=%2Fbooking%0APage%3A%20x'), w.env, w.ctx, { now: () => NOW });
    expect([broken.status, broken.headers.get('location')]).toEqual([303, '/bookingPage: x#kz-sent-booking']);
  });

  it('honeypot: pretends success and stores nothing', async () => {
    const w = workerEnv();
    const res = await handle(post({ _form: 'booking', name: 'Bot', email: 'bot@example.com', _kz_hp: 'http://spam' }), w.env, w.ctx);
    expect(await res.json()).toEqual({ ok: true, id: null });
    expect(w.rows()).toHaveLength(0);
  });

  it('rejects invalid input and unknown forms with structured errors', async () => {
    const w = workerEnv();
    const bad = await handle(post({ _form: 'booking', name: 'Jane', email: 'nope' }), w.env, w.ctx);
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as any).error).toMatchObject({ code: 'lead_invalid', field: 'email' });
    const unknown = await handle(post({ _form: 'ghost', name: 'x' }), w.env, w.ctx);
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as any).error.code).toBe('lead_unknown_form');
    const html = await handle(post('_form=booking&name=Jane&email=nope&_kz_page=%2Fx'), w.env, w.ctx);
    expect(html.status).toBe(400);
    expect(html.headers.get('content-type')).toContain('text/html');
    expect(await html.text()).toContain('href="/x"');
    expect(w.rows()).toHaveLength(0);
  });

  it('accepts multipart/form-data posts (curl -F, enctype=multipart) like urlencoded ones', async () => {
    const w = workerEnv();
    const fd = new FormData();
    for (const [k, v] of Object.entries({ _form: 'booking', name: 'Jane', email: 'jane@example.com', service: 'gel', _kz_page: '/booking' })) fd.append(k, v);
    fd.append('photo', new File([], ''), ''); // an empty file input, which browsers always send: ignored
    const res = await handle(new Request('https://salon.test/_kz/lead', { method: 'POST', headers: { 'cf-connecting-ip': '198.51.100.7' }, body: fd }), w.env, w.ctx, { now: () => NOW });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/booking#kz-sent-booking');
    expect(JSON.parse(w.rows()[0]!.fields!)).toEqual({ name: 'Jane', email: 'jane@example.com', service: 'gel' });
  });

  it('rejects multipart file uploads and unreadable bodies with a clear error', async () => {
    const w = workerEnv();
    const fd = new FormData();
    fd.append('_form', 'booking');
    fd.append('name', 'Jane');
    fd.append('email', 'jane@example.com');
    fd.append('photo', new File(['GIF89a'], 'nails.gif', { type: 'image/gif' }));
    const res = await handle(new Request('https://salon.test/_kz/lead', { method: 'POST', headers: { accept: 'application/json' }, body: fd }), w.env, w.ctx, { now: () => NOW });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error).toMatchObject({ code: 'lead_file_unsupported', field: 'photo' });
    const noBoundary = await handle(post('x', { 'content-type': 'multipart/form-data', accept: 'application/json' }), w.env, w.ctx);
    expect(noBoundary.status).toBe(400);
    expect(((await noBoundary.json()) as any).error).toMatchObject({ code: 'invalid_body', fix: expect.stringContaining('multipart/form-data') });
    expect(w.rows()).toHaveLength(0);
  });

  it('rate limits per visitor in D1 (fixed window)', async () => {
    const w = workerEnv();
    const statuses: number[] = [];
    for (let i = 0; i < LIMITS.perVisitor.max + 1; i++) statuses.push((await handle(post({ _form: 'booking', name: 'J', email: 'j@example.com' }), w.env, w.ctx, { now: () => NOW })).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    const other = await handle(post({ _form: 'booking', name: 'K', email: 'k@example.com' }, { 'cf-connecting-ip': '198.51.100.8' }), w.env, w.ctx, { now: () => NOW });
    expect(other.status).toBe(200);
    const later = await handle(post({ _form: 'booking', name: 'J', email: 'j@example.com' }), w.env, w.ctx, { now: () => new Date(NOW.getTime() + LIMITS.perVisitor.windowMs + 1) });
    expect(later.status).toBe(200);
  });

  it('never fails the visitor when email fails; records notify_error', async () => {
    const w = workerEnv({ EMAIL: { async send() { throw new Error('destination address not verified'); } } });
    class EmailMessage { constructor(public from: string, public to: string, public raw: string) {} }
    const res = await handle(post({ _form: 'booking', name: 'Jane', email: 'jane@example.com' }), w.env, w.ctx, { now: () => NOW, EmailMessage });
    expect(res.status).toBe(200);
    await w.settle();
    expect(w.rows()[0]).toMatchObject({ notified_at: null, notify_error: 'destination address not verified' });
  });

  it('uses Resend when RESEND_API_KEY is bound and records a missing provider', async () => {
    const calls: { url: string; body: any; auth: string | null }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get('authorization') });
      return new Response('{"id":"x"}', { status: 200 });
    }) as unknown as typeof fetch;
    const w = workerEnv({ RESEND_API_KEY: 're_test', KZ_NOTIFY: JSON.stringify({ provider: 'resend', from: 'Demo Salon <booking@salon.test>', to: ['owner@example.net'] }) });
    await handle(post({ _form: 'booking', name: 'Jane', email: 'jane@example.com' }), w.env, w.ctx, { now: () => NOW, fetch: fakeFetch });
    await w.settle();
    expect(calls[0]).toMatchObject({ url: 'https://api.resend.com/emails', auth: 'Bearer re_test', body: { from: 'Demo Salon <booking@salon.test>', to: ['owner@example.net'], reply_to: 'jane@example.com' } });
    expect(w.rows()[0]!.notify_error).toBeNull();

    resetCaches();
    const none = workerEnv({ KZ_NOTIFY: JSON.stringify({ provider: 'send_email', to: [] }) });
    await handle(post({ _form: 'booking', name: 'Jane', email: 'jane@example.com' }), none.env, none.ctx, { now: () => NOW });
    await none.settle();
    expect(none.rows()[0]!.notify_error).toContain('no email provider bound');
  });

  it("sends to the form's notify.to when the deploy settings have no recipients", async () => {
    const sent: { to: string }[] = [];
    const w = workerEnv({ EMAIL: { async send(m) { sent.push(m as never); } }, KZ_NOTIFY: JSON.stringify({ provider: 'send_email', from: 'booking@salon.test', to: [] }) });
    class EmailMessage { constructor(public from: string, public to: string, public raw: string) {} }
    await handle(post({ _form: 'booking', name: 'Jane', email: 'jane@example.com' }), w.env, w.ctx, { now: () => NOW, EmailMessage });
    await w.settle();
    expect(sent.map((m) => m.to)).toEqual(['business@example.com']);
  });

  it('serves health and hands every other path to the assets binding (404 page)', async () => {
    const w = workerEnv({ CF_VERSION: { id: 'v-123' } });
    const h = await handle(new Request('https://salon.test/_kz/health'), w.env, w.ctx);
    expect(await h.json()).toEqual({ ok: true, site: 'salon', version: 'v-123' });
    const nf = await handle(new Request('https://salon.test/missing'), w.env, w.ctx);
    expect(nf.status).toBe(404);
    expect(w.assetHits).toContain('/missing');
    expect((await handle(new Request('https://salon.test/_kz/lead'), w.env, w.ctx)).status).toBe(405);
  });

  it('isoInZone gives local time with the zone offset (DST aware)', () => {
    expect(isoInZone(new Date('2026-07-01T12:00:00.123Z'), 'America/Chicago')).toBe('2026-07-01T07:00:00.123-05:00');
    expect(isoInZone(new Date('2026-12-22T00:30:00Z'), 'Asia/Ho_Chi_Minh')).toBe('2026-12-22T07:30:00.000+07:00');
    expect(isoInZone(new Date('2026-12-22T00:30:00Z'), 'UTC')).toBe('2026-12-22T00:30:00.000Z');
    expect(isoInZone(new Date('2026-12-22T00:30:00Z'), 'Not/AZone')).toBe('2026-12-22T00:30:00.000Z');
  });
});

describe('cloudflare config', () => {
  it('generates wrangler config: assets, D1, custom domains, send_email binding', () => {
    const cfg = CfConfigSchema.parse({ domains: ['bakery.example', 'www.bakery.example'], email: { from: 'booking@bakery.example', to: ['owner@example.net'] } });
    const file: FormsFile = { ...FORMS, forms: [{ ...FORMS.forms[0]!, notify: { to: ['desk@example.net'], subject: 'New booking' } }] };
    const { notify, recipients } = notifyFor(file, cfg, 'https://bakery.example');
    expect(recipients).toEqual(['owner@example.net']); // deploy settings replace the forms' recipients
    expect(notifyFor(file, CfConfigSchema.parse({}), 'https://bakery.example').recipients).toEqual(['desk@example.net']);
    expect(notifyFor(file, CfConfigSchema.parse({ domains: ['www.bakery.example'] }), 'x').notify.from).toBe('booking@bakery.example');
    const c = wranglerConfig({ slug: 'bakery', cfg, accountId: 'a'.repeat(32), d1Id: 'db-1', notify, recipients });
    expect(c).toMatchSnapshot();
    const one = wranglerConfig({ slug: 'bakery', cfg: CfConfigSchema.parse({ email: { to: ['o@example.net'] } }), d1Id: 'db-1', notify, recipients: ['o@example.net'] });
    expect(one.send_email).toEqual([{ name: 'EMAIL', destination_address: 'o@example.net' }]);
    expect(one.workers_dev).toBe(true);
    expect(one).not.toHaveProperty('routes');
    const resend = wranglerConfig({ slug: 'bakery', cfg: CfConfigSchema.parse({ email: { provider: 'resend' } }), d1Id: 'db-1', notify, recipients: [] });
    expect(resend).not.toHaveProperty('send_email');
    expect(prerequisites('bakery', cfg, recipients).join('\n')).toMatch(/Email Routing is enabled on the zone of bakery\.example[\s\S]*owner@example\.net is verified/);
  });
});

describe('keelzen deploy cloudflare (node)', () => {
  let t: TestEnv;
  let out: string;
  beforeEach(async () => {
    t = await makeEnv();
    out = path.join(t.dir, 'cf-out');
    await t.ok('forms.set', { id: 'booking', notify: { to: ['business@example.com'] }, fields: [{ name: 'name', label: 'Name', required: true }, { name: 'email', label: 'Email', type: 'email', required: true }] });
    await t.ok('publish', { force: true });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    t.close();
  });

  it('the links in the emails go to a domain of the deploy settings, the canonical links to primaryDomain', async () => {
    const built = async () => {
      const r = await t.ok('deploy.cloudflare.publish', { dryRun: true, domains: ['www.salon.example', 'salon.example'], outDir: out, skipWranglerCheck: true });
      const cfg = JSON.parse(fs.readFileSync(path.join(out, 'wrangler.jsonc'), 'utf8').replace(/^\/\/.*\n/, ''));
      return [r.origin, JSON.parse(cfg.vars.KZ_NOTIFY).origin];
    };
    const originOf = async (primaryDomain: string) => {
      await t.ok('site.update', { patch: { primaryDomain } });
      await t.ok('publish', { force: true });
      return built();
    };
    expect(await originOf('evil.example')).toEqual(['https://evil.example', 'https://www.salon.example']);
    // One that was taken off this installation counts only when the copy has it.
    for (const [domain, origin] of [['old.example', 'https://www.salon.example'], ['salon.example', 'https://salon.example']] as const) {
      await t.ok('site.domains.add', { domain });
      expect((await originOf(domain))[0]).toBe(`https://${domain}`);
      await t.ok('site.domains.remove', { domain });
      expect(await built()).toEqual([origin, origin]);
    }
  });

  it('dry run writes wrangler.jsonc, a small Worker bundle, schema.sql and public assets without credentials', async () => {
    await t.ok('deploy.cloudflare.set', { email: { from: 'booking@demo.test', to: ['owner@example.net'] } });
    const r = await t.ok('deploy.cloudflare.publish', { dryRun: true, domains: ['demo.test'], outDir: out, skipWranglerCheck: true });
    expect(r).toMatchObject({ dryRun: true, worker: 'kz-demo', domains: ['demo.test'], origin: 'https://demo.test', recipients: ['owner@example.net'], unchanged: false });
    expect(r.bundleBytes).toBeLessThan((25 + 12 * uiLocales().length) * 1024); // the code, and the texts of each language
    expect(r.bundleBytes).toBeLessThan(MAX_BUNDLE_BYTES);
    const jsonc = fs.readFileSync(path.join(out, 'wrangler.jsonc'), 'utf8');
    const cfg = JSON.parse(jsonc.replace(/^\/\/.*\n/, ''));
    expect(cfg).toMatchObject({
      name: 'kz-demo', main: 'worker.js', no_bundle: true, workers_dev: false,
      assets: { directory: './public', binding: 'ASSETS', not_found_handling: '404-page', html_handling: 'auto-trailing-slash' },
      d1_databases: [{ binding: 'DB', database_name: 'keelzen-demo', database_id: '00000000-0000-0000-0000-000000000000' }],
      routes: [{ pattern: 'demo.test', custom_domain: true }],
      send_email: [{ name: 'EMAIL', destination_address: 'owner@example.net' }],
    });
    const worker = fs.readFileSync(path.join(out, 'worker.js'), 'utf8');
    expect(worker).toContain('/_kz/lead');
    expect(worker).not.toMatch(/from\s*["']node:/);
    for (const f of ['public/index.html', 'public/404.html', 'public/_headers', 'public/_redirects', 'public/sitemap.xml', 'schema.sql']) expect(fs.existsSync(path.join(out, f)), f).toBe(true);
    // forms (with recipients) are embedded in the Worker, never uploaded as a public asset
    expect(fs.existsSync(path.join(out, 'public/_kz/forms.json'))).toBe(false);
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [e.name]));
    expect(walk(path.join(out, 'public'))).not.toContain('forms.json');
    expect(fs.readFileSync(path.join(out, 'public/.assetsignore'), 'utf8')).toContain('_kz/forms.json');
    expect(worker.startsWith(`globalThis.${FORMS_GLOBAL} = `)).toBe(true);
    const forms = JSON.parse(worker.slice(worker.indexOf('=') + 1, worker.indexOf(';\n'))) as FormsFile;
    expect(forms.site).toMatchObject({ slug: 'demo', defaultLocale: 'en' });
    expect(forms.forms.map((f) => f.id)).toEqual(['booking']);
    expect(forms.forms[0]!.notify?.to).toEqual(['business@example.com']);
    expect(r.workerBytes).toBeGreaterThan(r.bundleBytes);
    // dry run never saves overrides
    expect((await t.ok('deploy.cloudflare.get')).domains).toEqual([]);
    // deterministic
    const again = await t.ok('deploy.cloudflare.publish', { dryRun: true, domains: ['demo.test'], outDir: out, skipWranglerCheck: true });
    expect(again.exportHash).toBe(r.exportHash);
    // It says what the host does not do of the redirects, and which picture has no smaller sizes.
    for (const what of ['redirectsLeft', 'picturesLeft']) expect(r).not.toHaveProperty(what);
    await t.ok('redirects.set', { from: '/gone', code: 410 });
    await t.ok('media.upload', { path: 'damaged.png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' });
    Object.assign(t.platform.ports.images, { canTransform: true, resize: async () => { throw new Error('An invented error.'); } });
    await t.ok('publish');
    expect(await t.ok('deploy.cloudflare.publish', { dryRun: true, outDir: out, skipWranglerCheck: true })).toMatchObject({
      redirectsLeft: [{ why: expect.stringContaining('410'), from: ['/gone'] }], picturesLeft: [{ path: 'damaged.png', why: expect.stringContaining('An invented error.') }],
    });
  });

  it('allows the Cloudflare Web Analytics beacon in the deployed CSP unless analytics is none', async () => {
    const csp = (dir: string) => /Content-Security-Policy: (.*)/.exec(fs.readFileSync(path.join(dir, 'public/_headers'), 'utf8'))![1]!;
    await t.ok('deploy.cloudflare.publish', { dryRun: true, outDir: out, skipWranglerCheck: true });
    expect((await t.ok('deploy.cloudflare.get')).analytics).toBe('cloudflare');
    const on = csp(out);
    expect(on).toContain("script-src 'self' https://static.cloudflareinsights.com;");
    expect(on).toContain("connect-src 'self' https://cloudflareinsights.com;");
    expect(on).toContain("default-src 'self';");

    expect((await t.ok('deploy.cloudflare.set', { analytics: 'none' })).analytics).toBe('none');
    await t.ok('deploy.cloudflare.publish', { dryRun: true, outDir: out, skipWranglerCheck: true });
    expect(csp(out)).toBe(pageCsp());
    expect(csp(out)).not.toContain('cloudflareinsights');
    expect((await t.run('deploy.cloudflare.set', { analytics: 'google' })).ok).toBe(false);

    // A plain static export and the Node server, unless it is set there, keep the strict same-origin CSP.
    const files = new Map<string, string>();
    await exportSite(t.platform, 'demo', async (p, b) => { if (p === '_headers') files.set(p, String(b)); });
    expect(files.get('_headers')).toContain("Content-Security-Policy: default-src 'self'; img-src 'self' data: https:; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; frame-src https:; form-action 'self'; base-uri 'self'; object-src 'none'\n");
    const page = await t.get('/');
    expect(page.headers.get('content-security-policy')).not.toContain('cloudflareinsights');
    expect(page.headers.get('content-security-policy')).toContain("script-src 'self';");
  });

  it('deploy.cloudflare.set changes only what it is sent', async () => {
    const saved = {
      accountId: 'a'.repeat(32), workerName: 'bakery-site', domains: ['bakery.example', 'www.bakery.example'], d1Name: 'bakery-leads', analytics: 'none', compatibilityDate: '2026-05-01',
      email: { provider: 'resend', from: 'booking@bakery.example', to: ['owner@example.net'] },
    };
    await t.ok('deploy.cloudflare.set', saved);
    const before = await t.ok('deploy.cloudflare.get');
    expect(before).toMatchObject({ domains: saved.domains, analytics: 'none' });

    await t.ok('deploy.cloudflare.set', { email: { from: 'hello@bakery.example' } });
    const after = await t.ok('deploy.cloudflare.get');
    expect(after).toEqual({ ...before, email: { ...before.email, from: 'hello@bakery.example' } });
    // The next static copy goes to the saved domains, with the saved page policy.
    const r = await t.ok('deploy.cloudflare.publish', { dryRun: true, outDir: out, skipWranglerCheck: true });
    expect(r.domains).toEqual(saved.domains);
    expect(fs.readFileSync(path.join(out, 'public/_headers'), 'utf8')).not.toContain('cloudflareinsights');

    // Every setting sent alone with the value it has, and nothing at all: the rest stays.
    for (const patch of [{}, ...Object.entries({ ...saved, email: {} }).map(([k, v]) => ({ [k]: v }))]) {
      await t.ok('deploy.cloudflare.set', patch);
      expect(await t.ok('deploy.cloudflare.get'), JSON.stringify(patch)).toEqual(after);
    }
    expect(await t.ok('deploy.cloudflare.set', { domains: [] })).toMatchObject({ domains: [], analytics: 'none' });
  });

  it('no deploy command fills in a target that was not sent, and agents see none as a default', () => {
    for (const name of ['deploy.cloudflare.set', 'deploy.cloudflare.publish', 'deploy.cloudflare.preflight']) {
      const { input } = getCommand(name)!;
      for (const key of ['domains', 'analytics']) expect(input.parse({}), name).not.toHaveProperty(key);
      const { domains } = z.toJSONSchema(input, { io: 'input' }).properties as Record<string, { default?: unknown; description?: string }>;
      expect(domains).not.toHaveProperty('default');
      expect(domains!.description).toMatch(/^Custom domains/);
    }
  });

  it('real deploy without credentials fails cleanly; outDir is CLI-only', async () => {
    vi.stubEnv('CLOUDFLARE_API_TOKEN', '');
    const r = await t.run('deploy.cloudflare.publish', {});
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe('cloudflare_credentials');
    const mcp = await t.run('deploy.cloudflare.publish', { dryRun: true, outDir: out }, { id: 'a', name: 'agent', scopes: ['admin'], site: 'demo', via: 'mcp' });
    expect(mcp.error.code).toBe('forbidden');
    const scoped = await t.run('deploy.cloudflare.publish', { dryRun: true }, { id: 'a', name: 'agent', scopes: ['publish'], site: 'demo', via: 'mcp' });
    expect(scoped.error.code).toBe('forbidden');
  });

  it('leads.pull copies D1 rows into site.db idempotently and resumes from the cursor', async () => {
    vi.stubEnv('CLOUDFLARE_API_TOKEN', 'cf-test-token-123456');
    vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'b'.repeat(32));
    t.platform.site('demo').setMeta('deploy.cloudflare', JSON.stringify({ d1: { name: 'keelzen-demo', id: 'db-1' } }));
    const remote = [1, 2, 3].map((n) => ({ _rowid: n, id: `lead_${n}`, form_id: 'booking', fields: JSON.stringify({ name: `N${n}` }), locale: 'en', page: '/', source: '{}', created_at: `2026-12-22T09:0${n}:00.000-06:00`, status: 'new', notified_at: null, notify_error: null }));
    const seen: any[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      seen.push({ url, body, auth: new Headers(init.headers).get('authorization') });
      const after = Number(body.params[0]);
      return new Response(JSON.stringify({ success: true, errors: [], result: [{ success: true, results: remote.filter((r) => r._rowid > after) }] }));
    });
    expect(await t.ok('leads.pull', {})).toEqual({ pulled: 3, inserted: 3, cursor: 3 });
    expect(seen[0].url).toBe(`https://api.cloudflare.com/client/v4/accounts/${'b'.repeat(32)}/d1/database/db-1/query`);
    expect(seen[0].auth).toBe('Bearer cf-test-token-123456');
    expect(await t.ok('leads.pull', {})).toEqual({ pulled: 0, inserted: 0, cursor: 3 });
    const local = t.platform.site('demo').db.all<{ id: string; created_at: string }>('SELECT id, created_at FROM leads ORDER BY id');
    expect(local.map((r) => r.id)).toEqual(['lead_1', 'lead_2', 'lead_3']);
    expect((await t.ok('leads.list', {}))).toBeTruthy();
  });

  it('preflight checks the --domain / --account / --worker-name values when given, without saving them', async () => {
    vi.stubEnv('CLOUDFLARE_API_TOKEN', 'cf-test-token-123456');
    vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', '');
    await t.ok('deploy.cloudflare.set', { email: { to: ['owner@example.net'] } });
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      const u = new URL(url);
      seen.push(u.pathname + u.search);
      const ok = (result: unknown) => new Response(JSON.stringify({ success: true, errors: [], result }));
      if (u.pathname.endsWith('/tokens/verify')) return ok({ status: 'active' });
      if (u.pathname.endsWith('/d1/database')) return ok([]);
      if (u.pathname.endsWith('/zones')) return ok(u.searchParams.get('name') === 'bakery.example' ? [{ id: 'z1', name: 'bakery.example', status: 'active' }] : []);
      if (u.pathname.endsWith('/dns_records')) return ok([]);
      if (u.pathname.endsWith('/email/routing')) return ok({ enabled: true, status: 'ready' });
      if (u.pathname.endsWith('/email/routing/addresses')) return ok([{ email: 'owner@example.net', verified: '2026-12-01T00:00:00Z' }]);
      if (/\/accounts\/d+$/.test(u.pathname)) return ok({ id: 'd'.repeat(32), name: 'Owner account' });
      return new Response(JSON.stringify({ success: false, errors: [{ code: 7003, message: 'no route' }] }), { status: 404 });
    });
    // Nothing saved yet: without overrides there is no account and no domain to check.
    const bare = await t.ok('deploy.cloudflare.preflight', {});
    expect(bare).toMatchObject({ ok: false, domains: [], checks: [{ check: 'credentials', ok: false }] });

    const r = await t.ok('deploy.cloudflare.preflight', { accountId: 'd'.repeat(32), workerName: 'bakery-site', domains: ['bakery.example', 'www.bakery.example'] });
    const by = Object.fromEntries(r.checks.map((c: any) => [c.check, c]));
    expect(r).toMatchObject({ ok: true, worker: 'bakery-site', domains: ['bakery.example', 'www.bakery.example'] });
    expect(by.account).toMatchObject({ ok: true, detail: 'Owner account' });
    expect(by['domain bakery.example']).toMatchObject({ ok: true });
    expect(by['dns bakery.example']).toMatchObject({ ok: true });
    expect(by['domain www.bakery.example']).toMatchObject({ ok: true, detail: 'zone bakery.example (active)' });
    expect(by['dns www.bakery.example']).toMatchObject({ ok: true });
    // the sender defaults to booking@<first domain>, so Email Routing is checked on that zone
    expect(by['email routing']).toMatchObject({ ok: true, detail: expect.stringContaining('bakery.example') });
    expect(by['destination owner@example.net'].ok).toBe(true);
    expect(seen.some((p) => p.startsWith(`/client/v4/accounts/${'d'.repeat(32)}`))).toBe(true);
    // the overrides are not saved
    expect(await t.ok('deploy.cloudflare.get')).toMatchObject({ domains: [], workerName: 'kz-demo' });
    expect((await t.ok('deploy.cloudflare.get')).accountId).toBeUndefined();
  });

  it('preflight reports Email Routing and destination status with fixes (read-only)', async () => {
    vi.stubEnv('CLOUDFLARE_API_TOKEN', 'cf-test-token-123456');
    vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'c'.repeat(32));
    await t.ok('deploy.cloudflare.set', { domains: ['bakery.example'], email: { from: 'booking@bakery.example', to: ['owner@example.net', 'other@example.net'] } });
    const methods = new Set<string>();
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      methods.add(init.method ?? 'GET');
      const u = new URL(url);
      const ok = (result: unknown) => new Response(JSON.stringify({ success: true, errors: [], result }));
      if (u.pathname.endsWith('/tokens/verify')) return ok({ status: 'active' });
      if (u.pathname.endsWith('/d1/database')) return ok([]);
      if (u.pathname.endsWith('/zones')) return ok(u.searchParams.get('name') === 'bakery.example' ? [{ id: 'z1', name: 'bakery.example', status: 'active' }] : []);
      if (u.pathname.endsWith('/dns_records')) return ok([{ type: 'CNAME', name: 'bakery.example', content: 'old.host' }]);
      if (u.pathname.endsWith('/email/routing')) return ok({ enabled: false, status: 'unconfigured' });
      if (u.pathname.endsWith('/email/routing/addresses')) return ok([{ email: 'owner@example.net', verified: '2026-12-01T00:00:00Z' }, { email: 'other@example.net', verified: null }]);
      if (/\/accounts\/c+$/.test(u.pathname)) return ok({ id: 'c'.repeat(32), name: 'Owner account' });
      return new Response(JSON.stringify({ success: false, errors: [{ code: 7003, message: 'no route' }] }), { status: 404 });
    });
    const r = await t.ok('deploy.cloudflare.preflight', {});
    const by = Object.fromEntries(r.checks.map((c: any) => [c.check, c]));
    expect(r.ok).toBe(false);
    expect(by.token.ok).toBe(true);
    expect(by['domain bakery.example'].ok).toBe(true);
    expect(by['dns bakery.example']).toMatchObject({ ok: false });
    expect(by['email routing']).toMatchObject({ ok: false, fix: expect.stringContaining('Enable Email Routing') });
    expect(by['destination owner@example.net'].ok).toBe(true);
    expect(by['destination other@example.net']).toMatchObject({ ok: false, detail: 'pending verification' });
    expect([...methods]).toEqual(['GET']);
  });
});

describe('lead body types: Node server and Worker accept the same', () => {
  let t: TestEnv;
  beforeEach(async () => {
    resetCaches();
    g[FORMS_GLOBAL] = FORMS;
    t = await makeEnv();
    await t.ok('forms.set', { id: 'booking', fields: [{ name: 'name', label: 'Name', required: true }, { name: 'email', label: 'Email', type: 'email', required: true }, { name: 'service', label: 'Service', type: 'select', options: [{ value: 'gel', label: 'Gel' }, { value: 'acrylic', label: 'Acrylic' }] }] });
    await t.ok('publish', { force: true });
  });
  afterEach(() => { delete g[FORMS_GLOBAL]; t.close(); });

  const fields = { _form: 'booking', _kz_page: '/booking', name: 'Jane', email: 'jane@example.com', service: 'gel' };
  const bodies: Record<string, () => { body: BodyInit; headers: Record<string, string> }> = {
    urlencoded: () => ({ body: new URLSearchParams(fields).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } }),
    multipart: () => { const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.append(k, v); return { body: fd, headers: {} }; },
    json: () => ({ body: JSON.stringify(fields), headers: { 'content-type': 'application/json' } }),
  };
  let ip = 0;
  const node = (b: { body: BodyInit; headers: Record<string, string> }, accept = 'application/json') =>
    t.app.request('/_kz/lead', { method: 'POST', headers: { host: 'demo.test', accept, 'x-test-ip': `203.0.113.${++ip}`, ...b.headers }, body: b.body });
  const worker = (w: ReturnType<typeof workerEnv>, b: { body: BodyInit; headers: Record<string, string> }, accept = 'application/json') =>
    handle(new Request('https://salon.test/_kz/lead', { method: 'POST', headers: { accept, 'cf-connecting-ip': `198.51.100.${++ip}`, ...b.headers }, body: b.body }), w.env, w.ctx, { now: () => NOW });

  for (const kind of Object.keys(bodies)) {
    it(`stores a ${kind} lead on both targets`, async () => {
      const n = await node(bodies[kind]!());
      expect(n.status, await n.clone().text()).toBe(200);
      const stored = t.platform.site('demo').db.all<{ fields: string }>('SELECT fields FROM leads');
      expect(stored.map((r) => JSON.parse(r.fields))).toEqual([{ name: 'Jane', email: 'jane@example.com', service: 'gel' }]);
      const w = workerEnv();
      const c = await worker(w, bodies[kind]!());
      expect(c.status).toBe(200);
      expect(JSON.parse(w.rows()[0]!.fields!)).toEqual({ name: 'Jane', email: 'jane@example.com', service: 'gel' });
    });
  }

  it('redirects a no-JS multipart post to the success anchor on both targets', async () => {
    const n = await node(bodies.multipart!(), 'text/html');
    expect(n.status).toBe(303);
    expect(n.headers.get('location')).toBe('/booking#kz-sent-booking');
    const c = await worker(workerEnv(), bodies.multipart!(), 'text/html');
    expect(c.status).toBe(303);
    expect(c.headers.get('location')).toBe('/booking#kz-sent-booking');
  });

  it('rejects a multipart file upload with the same error on both targets', async () => {
    const withFile = () => { const b = bodies.multipart!(); (b.body as FormData).append('photo', new File(['GIF89a'], 'nails.gif', { type: 'image/gif' })); return b; };
    const n = await node(withFile());
    expect(n.status).toBe(400);
    const w = workerEnv();
    const c = await worker(w, withFile());
    expect(c.status).toBe(400);
    const [ne, ce] = [((await n.json()) as any).error, ((await c.json()) as any).error];
    expect(ne).toMatchObject({ code: 'lead_file_unsupported', field: 'photo', message: 'This form does not accept file uploads.' });
    expect(ce).toEqual(ne);
    expect(t.platform.site('demo').db.all('SELECT id FROM leads')).toHaveLength(0);
    expect(w.rows()).toHaveLength(0);
  });
});
