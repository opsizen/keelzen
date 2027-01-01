import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createNodePlatform } from '../src/adapters/node/platform.js';
import { createApp } from '../src/http/app.js';
import { execute } from '../src/commands/index.js';
import { createSite } from '../src/commands/site.js';
import type { Actor, Scope } from '../src/core/instance.js';
import type { Platform } from '../src/core/platform.js';

/** A port that no program uses. */
export const freePort = () => new Promise<number>((resolve) => {
  const s = net.createServer().listen(0, () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)); });
});

/** Runs a program to its end. Not spawnSync: Vitest gives up on a test process that does not answer for a minute. */
export const run = (cmd: string, args: readonly string[], cwd: string, env = process.env) => new Promise<{ status: number | null; stdout: string; stderr: string; out: string }>((resolve, reject) => {
  const child = spawn(cmd, args, { cwd, env, shell: cmd === 'npm' && process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
  const r = { stdout: '', stderr: '', out: '' };
  for (const name of ['stdout', 'stderr'] as const) child[name].setEncoding('utf8').on('data', (d) => { r[name] += d; r.out += d; });
  child.once('error', reject);
  child.once('close', (status) => resolve({ status, ...r }));
});

/** How many ms of the processor it takes, the best of three. Not the time on the clock: on a busy computer that says how busy it is. */
export async function quickest(work: () => unknown): Promise<number> {
  let best = Infinity;
  for (let i = 0; i < 3; i++) { const t = process.cpuUsage(); await work(); const { user, system } = process.cpuUsage(t); best = Math.min(best, (user + system) / 1000); }
  return best;
}

/** What the address of a size answers once the size is made: until then it leads to what stands in for it. */
export async function whenMade(ask: () => Response | Promise<Response>): Promise<Response> {
  for (;;) {
    const r = await ask();
    if (r.status !== 302) return r;
    await new Promise((go) => setTimeout(go, 50));
  }
}

export const ADMIN: Actor = { id: 'test', name: 'test', scopes: ['admin'], site: null, via: 'cli' };

export interface Env {
  dir: string;
  platform: Platform;
  app: ReturnType<typeof createApp>;
  run: (cmd: string, input?: unknown, actor?: Actor) => Promise<any>;
  ok: (cmd: string, input?: unknown, actor?: Actor) => Promise<any>;
  token: (scopes: Scope[], site?: string | null) => string;
  get: (path: string, host?: string, headers?: Record<string, string>) => Promise<Response>;
  close: () => void;
}

/** A fresh instance in a temp dir with one site "demo" (en default). `privateFetch`: it may ask the servers of this computer. `paypal`: the address of a practice PayPal. */
export async function makeEnv(o: { images?: 'sharp' | 'none'; locales?: string[]; now?: () => Date; site?: boolean; privateFetch?: boolean; paypal?: string; resolve?: (h: string) => Promise<{ address: string; family: number }[]> } = {}): Promise<Env> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keelzen-test-'));
  const { platform, runner } = await createNodePlatform({ dataDir: dir, images: o.images ?? 'none', quiet: true, now: o.now, resolve: o.resolve, allowPrivateFetch: o.privateFetch, paypalUrl: o.paypal });
  if (o.site !== false) createSite(platform, 'test', { slug: 'demo', name: 'Demo Salon', locales: o.locales ?? ['en'], domains: ['demo.test'] });
  const app = createApp(platform, { clientIp: (c) => c.req.header('x-test-ip') ?? '203.0.113.9' });
  const run = (cmd: string, input: unknown = {}, actor: Actor = ADMIN) => execute({ platform, actor, siteSlug: 'demo', origin: 'https://demo.test' }, cmd, input);
  const ok = async (cmd: string, input: unknown = {}, actor: Actor = ADMIN) => {
    const r = await run(cmd, input, actor);
    if (!r.ok) throw new Error(`${cmd} failed: ${JSON.stringify(r.error)}`);
    return r.data;
  };
  return {
    dir, platform, app, run, ok,
    token: (scopes, site = 'demo') => platform.instance.createToken('agent', scopes, site).token,
    get: async (p, host = 'demo.test', headers = {}) => app.request(p, { headers: { host, ...headers } }),
    close: () => {
      runner.stopAll();
      platform.closeAll();
      platform.ports.instanceDb.close();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may hold files briefly */ }
    },
  };
}

/** Gives a product a released version with one small file, without which it does not go on sale. `ok`: runs a command and gives its data. */
export async function released(ok: (cmd: string, input?: unknown) => Promise<any>, product: string): Promise<void> {
  await ok('products.versions.upload', { product, version: '1.0.0', file: `${product}.txt`, index: 0, data: 'VGhlIGZpbGUu', done: true });
  await ok('products.versions.release', { product, version: '1.0.0', notify: false });
}

/** Does something as in the shop itself, which runs without the practice PayPal: a buyer that somebody adds there by hand is a real sale. */
export async function withoutPractice<T>({ platform }: Env, work: () => Promise<T>): Promise<T> {
  const ports = platform.ports as { practice?: unknown }, { practice } = ports;
  ports.practice = undefined;
  try { return await work(); } finally { ports.practice = practice; }
}

/** Takes the additions of schema v13, and the later ones with them, out of a database, for tests that open one of an older version. */
export const UNDO_V13 = 'DROP INDEX orders_email; DROP INDEX shop_mails_links; DROP INDEX shop_mails_links_sent; ALTER TABLE orders DROP COLUMN pay_page; DROP INDEX orders_unfinished; ALTER TABLE orders DROP COLUMN order_at;';
/** The same for the additions of schema v11, and the later ones with them. */
const UNDO_V11 = `${UNDO_V13} ALTER TABLE orders DROP COLUMN no_refunds; DROP TABLE discounts; DROP INDEX orders_code; DROP INDEX orders_form; ALTER TABLE orders DROP COLUMN code; ALTER TABLE orders DROP COLUMN discount; ALTER TABLE orders DROP COLUMN code_gone;
  ALTER TABLE orders DROP COLUMN form;`;
/** The same for the columns of schema v9, and v11 with them. */
export const UNDO_V9 = `${UNDO_V11} ALTER TABLE revisions DROP COLUMN step_app; ALTER TABLE later_revisions DROP COLUMN step_app; ALTER TABLE snapshots DROP COLUMN revision;
  ALTER TABLE item_types DROP COLUMN ord;`;
/** The same for the additions of schema v4, and v9 with them. */
export const UNDO_V4 = `${UNDO_V9} DROP INDEX revisions_step; DROP INDEX revisions_undoes; ALTER TABLE revisions DROP COLUMN step; ALTER TABLE revisions DROP COLUMN step_actor;
  ALTER TABLE revisions DROP COLUMN undoes; ALTER TABLE media DROP COLUMN replaced; UPDATE meta SET value='3' WHERE key='schema_version'; DELETE FROM meta WHERE key='schema_steps';`;

export const hero = (id: string, h1: string, extra = '') => `<section data-kz-section="${id}" class="kz-section kz-hero">\n  <div class="kz-container kz-stack">\n    <h1>${h1}</h1>${extra}\n  </div>\n</section>\n`;
