// Keelzen in a folder with spaces in its path, like "My Sites": the real start, build and deploy scripts on a copy of the source.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { freePort, run } from './helpers.js';
import { script } from './workers-sim.js';

const root = path.resolve(import.meta.dirname, '..');
const { findChrome, runSmoke } = await script('smoke.mjs') as { findChrome: () => string | undefined; runSmoke: (url: string, o: object) => Promise<unknown> };

const SLOW = 600_000;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'keelzen-spaces-'));
const app = path.join(tmp, 'My Sites', 'keelzen copy');
const links = ['node_modules', 'admin/node_modules'];
/** Without the settings of this machine, so the folder decides where everything is and no real account is touched. */
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLOUDFLARE|KEELZEN)_/.test(k)));

const running: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const stop of running.splice(0)) await stop(); });

/** Runs a start script until it prints the setup address, or ends. */
async function start(name: string) {
  const child = spawn(process.execPath, [`scripts/${name}`], { cwd: app, env: { ...cleanEnv, PORT: String(await freePort()) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  const ended = new Promise<void>((r) => child.once('close', () => r()));
  running.push(async () => {
    // Windows ends only the process itself, and the Workers simulator is a child of it.
    if (process.platform === 'win32') await run('taskkill', ['/pid', String(child.pid), '/t', '/f'], root);
    else child.kill();
    await ended;
  });
  const address = /(http:\/\/localhost:\d+)\/_kz\/setup\?key=(\w+)/;
  const ready = new Promise<void>((r) => { for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { log += d; if (address.test(log)) r(); }); });
  await Promise.race([ended, ready]);
  const [, url, setupKey] = address.exec(log) ?? [];
  expect(url, log).toBeTruthy();
  return { url: url!, setupKey };
}

beforeAll(() => {
  const skip = ['admin/node_modules', 'admin/dist', 'src/generated'].map((rel) => path.join(root, rel));
  for (const rel of ['src', 'scripts', 'admin', 'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.build.json', 'wrangler.jsonc'])
    fs.cpSync(path.join(root, rel), path.join(app, rel), { recursive: true, filter: (f) => !skip.includes(f) });
  // The packages of the checkout, which npm test has installed.
  for (const rel of links) fs.symlinkSync(path.join(root, rel), path.join(app, rel), 'junction');
});

afterAll(() => {
  // The links first, so that nothing can delete through them.
  for (const rel of links) if (fs.existsSync(path.join(app, rel))) fs.unlinkSync(path.join(app, rel));
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows may hold files briefly */ }
});

describe('in a folder with spaces', () => {
  it('npm start builds Keelzen and serves the site and the admin', async () => {
    const s = await start('start.mjs');
    await runSmoke(s.url, { setupKey: s.setupKey, chrome: findChrome(), log: () => undefined });
  }, SLOW);

  it('npm run start:workers builds Keelzen and serves the site and the admin', async () => {
    const s = await start('start-workers.mjs');
    await runSmoke(s.url, { setupKey: s.setupKey, chrome: findChrome(), log: () => undefined });
    for (const rel of ['.dev.vars', '.data/workers']) expect(fs.existsSync(path.join(app, rel)), rel).toBe(true);
  }, SLOW);

  it('the dry run of npm run deploy:workers builds Keelzen and succeeds', async () => {
    const r = await run(process.execPath, ['scripts/deploy-workers.mjs', '--name', 'my-site', '--dry-run'], app, cleanEnv);
    expect(r.status, r.out).toBe(0);
    expect(r.stdout).toContain('the dry run is fine; nothing was uploaded');
  }, SLOW);

  it('no script takes a path from the text of a URL, where a space is %20', () => {
    const files = ['scripts', 'admin/scripts'].flatMap((dir) => fs.readdirSync(path.join(root, dir)).map((name) => `${dir}/${name}`));
    expect(files.filter((f) => /import\.meta\.url\)\.pathname/.test(fs.readFileSync(path.join(root, f), 'utf8')))).toEqual([]);
  });
});
