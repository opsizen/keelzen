// Runs the platform Worker (src/entry/worker.ts, bundled like the build does) in the local Workers runtime for tests.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = path.resolve(import.meta.dirname, '..');
// The simulator that wrangler dev itself uses, so tests and npm run start:workers run on the same one.
const fromWrangler = createRequire(createRequire(import.meta.url).resolve('wrangler/package.json'));
export const { Log, Miniflare, convertV4MiniflareOptions } = fromWrangler('miniflare');
/** The sharp behind the simulator's Images binding. Tests that use both must take this one: two versions in one process do not load. */
export const sharp: typeof import('sharp').default = createRequire(fromWrangler.resolve('miniflare'))('sharp');
export const script = (name: string): Promise<any> => import(new URL(`../scripts/${name}`, import.meta.url).href);

export const SETUP_KEY = 'test-setup-key';
export const ADMIN_HTML = '<!doctype html><head><title>Keelzen admin</title><script type="module" src="/admin/assets/index-test.js"></script>';
const bundles = new Map<string | undefined, Promise<string>>();

export interface Sim {
  url: string;
  mf: any;
  /** Run a command over HTTP; returns the {ok, data | error} envelope. */
  cmd: (token: string, name: string, input?: unknown) => Promise<any>;
  stop: () => Promise<void>;
}

/** A data directory and an assets folder with a stand-in admin, both removed by `clean`. */
export function simDir(): { dir: string; clean: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keelzen-workers-'));
  fs.mkdirSync(path.join(dir, 'assets', 'admin', 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'assets', 'admin', 'index.html'), ADMIN_HTML);
  fs.writeFileSync(path.join(dir, 'assets', 'admin', 'assets', 'index-test.js'), 'console.log(1)');
  fs.cpSync(path.join(root, 'assets', 'fonts'), path.join(dir, 'assets', 'fonts'), { recursive: true });
  return { dir, clean: () => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows may hold files briefly */ } } };
}

/** Start the Worker on the data in `dir`. `images: false`: without the Cloudflare Images binding. `entry`: a test entry instead of src/entry/worker.ts. `vars`: more settings of the Worker. `outbound` answers every request the Worker sends to the internet. `email`: with the binding EMAIL of the simulator, and what it says about each message goes there. */
export async function startSim(dir: string, o: { setupKey?: string | null; entry?: string; images?: boolean; vars?: Record<string, string>; outbound?: (req: Request) => Response | Promise<Response>; email?: (line: string) => void } = {}): Promise<Sim> {
  if (!bundles.has(o.entry)) bundles.set(o.entry, script('build-platform-worker.mjs').then((m) => m.bundlePlatformWorker(o.entry && path.join(root, o.entry))));
  const key = o.setupKey === undefined ? SETUP_KEY : o.setupKey;
  const { email } = o;
  class EmailLog extends Log { logWithLevel(_level: unknown, line: string) { if (line.includes('send_email')) email!(line); } }
  const mf = new Miniflare(convertV4MiniflareOptions({
    ...(email ? { email: { send_email: [{ name: 'EMAIL' }] }, log: new EmailLog() } : {}),
    name: 'keelzen', cf: false, port: 0, host: '127.0.0.1', compatibilityDate: '2026-06-01', compatibilityFlags: ['nodejs_compat'], resourcePersistencePath: path.join(dir, 'data'),
    modules: [{ type: 'ESModule', path: 'worker.js', contents: await bundles.get(o.entry) }],
    bindings: { ...(key ? { KEELZEN_SETUP_KEY: key } : {}), ...o.vars },
    ...(o.images === false ? {} : { images: { binding: 'IMAGES' } }),
    durableObjects: { KEELZEN: { className: 'KeelzenObject', useSQLite: true } },
    assets: { directory: path.join(dir, 'assets'), binding: 'ASSETS', run_worker_first: true, assetConfig: { html_handling: 'none', not_found_handling: 'none' }, routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true } },
    ...(o.outbound ? { outboundService: o.outbound } : {}),
  }));
  const url = String(await mf.ready).replace(/\/$/, '');
  return {
    url, mf,
    cmd: async (token, name, input = {}) => (await fetch(`${url}/api/cmd/${name}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(input) })).json(),
    stop: () => mf.dispose(),
  };
}

/** First-run setup; returns the admin token. `me`: the first person, with a password. */
export async function setUp(url: string, slug = 'demo', me: { person: string; email: string; password: string } | {} = {}): Promise<string> {
  const html = await (await fetch(`${url}/_kz/setup`, { method: 'POST', body: new URLSearchParams({ name: 'Demo Studio', slug, key: SETUP_KEY, ...me }) })).text();
  const token = /kz_[A-Za-z0-9_-]{20,}/.exec(html)?.[0];
  if (!token) throw new Error('setup failed: ' + html);
  return token;
}
