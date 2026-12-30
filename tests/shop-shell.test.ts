// A seller who works in the shell beside the server: two processes on the same data. What a command leaves behind is done by the server, also in a site that nobody visits, and a link that is
// sent again opens at the port of now.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNodePlatform } from '../src/adapters/node/platform.js';
import { DiskRegistry } from '../src/adapters/node/registry.js';
import { execute } from '../src/commands/index.js';
import { createSite } from '../src/commands/site.js';
import type { Platform } from '../src/core/platform.js';
import { startServer } from '../src/entry/node.js';
import { ADMIN, freePort, makeEnv, released, run, type Env } from './helpers.js';

const cleaners: (() => unknown)[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const c of cleaners.splice(0).reverse()) await c(); });
const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 45_000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await ok()) return; throw new Error(`timed out waiting: ${what}`); };

const root = path.resolve(import.meta.dirname, '..'), PRACTICE = 'http://127.0.0.1:4010';
const RESEND = { provider: 'resend', from: 'Demo Salon <shop@example.com>', to: ['owner@example.com'], secret: 're_0123456789abcdef' };
const commands = (platform: Platform, origin?: string) => async (cmd: string, input: unknown = {}): Promise<any> => {
  const r = await execute({ platform, actor: ADMIN, siteSlug: 'demo', origin }, cmd, input);
  if (!r.ok) throw new Error(`${cmd} failed: ${JSON.stringify(r.error)}`);
  return r.data;
};
/** `keelzen cmd` as a process of its own, in a terminal that knows only where the data is. */
const shell = async (dataDir: string, ...args: string[]) => {
  const env: NodeJS.ProcessEnv = { ...process.env, KEELZEN_DATA: dataDir, KEELZEN_IMAGES: 'none' };
  delete env.KEELZEN_PAYPAL_URL;
  const r = await run(process.execPath, ['--import', 'tsx', 'src/entry/cli.ts', 'cmd', ...args, '--site', 'demo'], root, env);
  expect(r.status, r.out).toBe(0);
  return r;
};
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keelzen-shell-'));
  cleaners.push(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows may hold files briefly */ } });
  return dir;
};
/** A running server; `end` stops it, once. */
async function serve(dataDir: string, o: { port: number; idleMs?: number; paypalUrl?: string }) {
  const s = await startServer({ dataDir, images: 'none', quiet: true, ...o });
  let ended: Promise<void> | undefined;
  const end = () => (ended ??= s.close());
  cleaners.push(end);
  return { platform: s.platform, end };
}
const product = async (ok: (cmd: string, input?: unknown) => Promise<any>) => { await ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900 }); await released(ok, 'guide'); };

describe('a release in the shell', () => {
  it('reaches the buyer once, while the server runs and nobody opens the website', async () => {
    const dataDir = tempDir(), { platform } = await serve(dataDir, { port: await freePort(), idleMs: 300 }), ok = commands(platform, 'http://localhost:8080'), got: any[] = [];
    platform.notifier.fetchImpl = (async (_: string, init: any) => { got.push(JSON.parse(init.body)); return Response.json({ id: '1' }); }) as any;
    createSite(platform, 'test', { slug: 'demo', name: 'Demo Salon' });
    await product(ok);
    await ok('publish');
    await ok('notifications.set', RESEND);
    await ok('orders.add', { product: 'guide', email: 'buyer@example.com', send: false });
    await ok('products.versions.upload', { product: 'guide', version: '2.0.0', file: 'guide.txt', index: 0, data: 'dHdv', done: true });
    await until('the site is idle', () => !platform.openSites().length);

    const { stdout } = await shell(dataDir, 'products.versions.release', 'product=guide', 'version=2.0.0', 'notify:=true');
    expect(JSON.parse(stdout).data).toMatchObject({ notified: 1, emails: { waiting: 1, sent: 0 } });
    await until('the email about the version', () => got.length);
    await until('the outcome is stored', async () => (await ok('products.versions.list', { product: 'guide' })).versions[0].emails.sent === 1);
    await platform.mails.tick();
    expect(got.map((m) => [m.to, m.subject.includes('2.0.0')])).toEqual([[['buyer@example.com'], true]]);
  }, 120_000);
});

describe('a closed site', () => {
  let env: Env;
  /** Does something as another process on the same data, which ends after it. */
  async function elsewhere(work: (platform: Platform) => unknown) {
    const { platform, runner } = await createNodePlatform({ dataDir: env.dir, images: 'none', quiet: true });
    try { await work(platform); } finally { runner.stopAll(); platform.closeAll(); platform.ports.instanceDb.close(); }
  }
  const start = async () => { env = await makeEnv(); cleaners.push(env.close); };

  it('is opened for what another process has left in any of the queues: a lead, an order that PayPal is asked about, an email', async () => {
    await start();
    await product(env.ok);
    const { id } = await env.ok('orders.add', { product: 'guide', email: 'buyer@example.com', send: false }), { platform } = env, past = '2020-01-01T00:00:00.000Z';
    const asked = vi.spyOn(platform.shop, 'settle').mockResolvedValue(), notified = vi.spyOn(platform.notifier, 'deliver').mockResolvedValue('sent'), mailed = vi.spyOn(platform.mails, 'deliver').mockResolvedValue();
    const left = async (sql: string, ...params: string[]) => { platform.close('demo'); await elsewhere((p) => p.site('demo').db.run(sql, ...params)); expect(platform.openSites()).toEqual([]); };

    await left("INSERT INTO leads(id, form_id, fields, locale, created_at, notify_next_at) VALUES('lead_1','booking','{}','en',?,?)", past, past);
    await platform.notifier.tick();
    expect(notified.mock.calls).toEqual([['demo', 'lead_1']]);
    await left('UPDATE orders SET next_check_at=? WHERE id=?', past, id);
    await platform.shop.tick();
    expect(asked.mock.calls).toEqual([['demo', id]]);
    await left("INSERT INTO shop_mails(order_id, kind, created_at, due_at) VALUES(?,'buyer',?,?)", id, past, past);
    await platform.mails.tick();
    expect(mailed.mock.calls[0]!.slice(0, 1)).toEqual(['demo']);
  });

  it('keeps what was written just before it was closed, and stays closed while nobody writes to it', async () => {
    await start();
    const { platform } = env, notified = vi.spyOn(platform.notifier, 'deliver').mockResolvedValue('sent');
    // After the last look of the timer and before the end of its idle time.
    await elsewhere((p) => p.site('demo').db.run("INSERT INTO leads(id, form_id, fields, locale, created_at, notify_next_at) VALUES('lead_1','booking','{}','en',?,?)", '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z'));
    platform.close('demo');
    await platform.notifier.tick();
    expect(notified).toHaveBeenCalledTimes(1);

    // Its last write was a while ago.
    platform.close('demo');
    fs.utimesSync(path.join(env.dir, 'sites', 'demo', 'site.db'), new Date(), new Date(Date.now() - 60_000));
    platform.site('demo');
    platform.close('demo');
    expect(platform.sitesToScan()).toEqual([]);
    await elsewhere((p) => p.site('demo').settings());
    expect(platform.sitesToScan()).toEqual([]);
    await elsewhere((p) => p.site('demo').setMeta('test', 'x'));
    expect(platform.sitesToScan().map((s) => s.slug)).toEqual(['demo']);
  });

  it('shows each write of another process, also one in the same moment as the write before', async () => {
    const registry = new DiskRegistry(tempDir()), write = (sql: string) => { const db = registry.open('demo'); db.run(sql); db.close(); };
    expect(registry.stamp('demo')).toBe('');
    write('CREATE TABLE a(x)');
    write('INSERT INTO a VALUES(0)');
    for (let i = 0; i < 100; i++) {
      const was = registry.stamp('demo');
      write('UPDATE a SET x=x+1');
      expect(registry.stamp('demo'), `write ${i}`).not.toBe(was);
    }
  });

  it('that another process has made is found by the server, and a command in the shell opens none but its own', async () => {
    await start();
    await elsewhere((p) => createSite(p, 'test', { slug: 'second', name: 'Second' }));
    const open = () => env.platform.sitesToScan().map((s) => s.slug).sort();
    expect(open()).toEqual(['demo']);
    env.platform.notifier.resume();
    env.platform.close('second');
    await elsewhere((p) => createSite(p, 'test', { slug: 'third', name: 'Third' }));
    expect(open()).toEqual(expect.arrayContaining(['demo', 'third']));
  });
});

describe('the link of an order that is sent again after a start on another port', () => {
  it('opens the receipt and the download as it is printed', async () => {
    const dataDir = tempDir(), before = await freePort(), first = await serve(dataDir, { port: before, paypalUrl: PRACTICE });
    createSite(first.platform, 'test', { slug: 'demo', name: 'Demo Salon' });
    const ok = commands(first.platform, `http://localhost:${before}`);
    await product(ok);
    await ok('publish');
    const { id, origin, mode } = await ok('orders.add', { product: 'guide', email: 'buyer@example.com', send: true });
    expect([origin, mode]).toEqual([`http://localhost:${before}`, 'practice']);
    await first.end();

    const now = await freePort();
    expect(now).not.toBe(before);
    await serve(dataDir, { port: now, paypalUrl: PRACTICE });
    const { stderr } = await shell(dataDir, 'orders.resend', `id=${id}`), link = /http:\/\/\S+\/_kz\/shop\/o\/\S+/.exec(stderr)![0];
    expect(new URL(link).origin).toBe(`http://localhost:${now}`);
    const page = await fetch(link), html = await page.text(), file = /href="(\/_kz\/shop\/o\/[^"]+\/guide\.txt)"/.exec(html)?.[1];
    expect(file, `${page.status} ${html}`).toBeTruthy();
    expect([html.includes('Receipt'),await (await fetch(new URL(file!, link))).text()]).toEqual([true, 'The file.']);
  }, 60_000);

  it('keeps its name, and the port of a proxy or of Docker in front of the server', async () => {
    const env = await makeEnv(), { instance, shop } = env.platform, demo = env.platform.site('demo');
    cleaners.push(env.close);
    const at = (origin: string, mode = 'practice') => shop.linkOrigin(demo, { origin, mode });
    instance.noteServed({ origin: 'http://localhost:3000', practice: true });
    // 8080 is also what an order has that was added before the first start.
    expect(['http://localhost:8080', 'http://shop.localhost:8080', 'http://192.168.1.5:8080', 'http://localhost:3000'].map((x) => at(x))).toEqual(['http://localhost:3000', 'http://shop.localhost:3000', 'http://192.168.1.5:3000', 'http://localhost:3000']);
    expect(['http://localhost:8081', 'http://shop.test', 'https://shop.test'].map((x) => at(x))).toEqual(['http://localhost:8081', 'http://shop.test', 'https://shop.test']);
    expect(at('http://localhost:8080', 'live')).toBe('http://localhost:3000');
    // Whatever port it had in between, and back again.
    instance.noteServed({ origin: 'http://127.0.0.1:4000', practice: true });
    expect([at('http://localhost:8080'), at('http://localhost:3000')]).toEqual(['http://localhost:4000', 'http://localhost:4000']);
    instance.noteServed({ origin: 'http://localhost:8080', practice: false });
    expect([at('http://localhost:8080'), at('http://localhost:3000'), at('http://localhost:4000')]).toEqual(Array(3).fill('http://localhost:8080'));
    expect(instance.served()).toMatchObject({ origin: 'http://localhost:8080', practice: false });
  });
});
