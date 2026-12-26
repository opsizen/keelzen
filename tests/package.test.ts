// The ready-made downloads. The package is built from exactly the files that the Docker build gets, so this also shows that nothing is
// missing there; then it is unpacked in an empty folder, installed and used like on a small host. Installing needs the npm registry.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { freePort, run } from './helpers.js';
import { unread } from './older-signs.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const { findChrome, runSmoke } = await import(new URL('../scripts/smoke.mjs', import.meta.url).href) as { findChrome: () => string | undefined; runSmoke: (url: string, o: object) => Promise<unknown> };

const SLOW = 600_000;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'keelzen-package-'));
const source = path.join(tmp, 'source');
const app = path.join(tmp, 'app');
const links = ['node_modules', 'admin/node_modules'];
let files: Map<string, Buffer>;

/** Whether the Docker build gets a file: the last line of .dockerignore that matches it or a folder above it decides. */
function inContext(rel: string): boolean {
  const above = rel.split('/').map((_, i, all) => all.slice(0, i + 1).join('/'));
  let sent = true;
  for (const line of read('.dockerignore').split('\n').filter(Boolean)) {
    const pattern = line.replace(/^!/, '').replace(/[.]/g, '\\.').replace(/(\*\*\/)|\*/g, (_, deep) => (deep ? '(?:.*/)?' : '[^/]*'));
    if (above.some((p) => new RegExp(`^${pattern}$`).test(p))) sent = line.startsWith('!');
  }
  return sent;
}

/** What the Dockerfile copies from the checkout. */
const copied = [...new Set([...read('Dockerfile').matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap((m) => m[1]!.split(' ')))];

/** The files in a zip, read through its directory like every zip program does. */
function unzip(zip: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  for (let i = 0, at = zip.readUInt32LE(end + 16); i < zip.readUInt16LE(end + 10); i++) {
    const [crc, packed, size, nameLength] = [zip.readUInt32LE(at + 16), zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 24), zip.readUInt16LE(at + 28)];
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zlib.inflateRawSync(zip.subarray(start, start + packed));
    if (data.length !== size || zlib.crc32(data) !== crc) throw new Error(`${name} is damaged`);
    out.set(name, data);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return out;
}

function unpack() {
  for (const [name, data] of files) {
    fs.mkdirSync(path.dirname(path.join(app, name)), { recursive: true });
    fs.writeFileSync(path.join(app, name), data);
  }
}

const running: (() => Promise<void>)[] = [];
afterEach(async () => { for (const stop of running.splice(0)) await stop(); });

/** Does what npm start does in the unpacked package; resolves when the address is printed. */
async function start(data: string) {
  const port = await freePort();
  const env: NodeJS.ProcessEnv = { ...process.env, KEELZEN_DATA: path.join(tmp, data), PORT: String(port) };
  for (const name of ['KEELZEN_IMAGES', 'KEELZEN_SETUP_KEY']) delete env[name];
  const child = spawn(process.execPath, ['scripts/start.mjs'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  const ended = new Promise<void>((r) => child.once('close', () => r()));
  const stop = () => { child.kill(); return ended; };
  running.push(stop);
  const ready = new Promise<void>((r) => { for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { log += d; if (/http:\/\/localhost:\d+.*\n/.test(log)) r(); }); });
  await Promise.race([ended, ready]);
  expect(child.exitCode, log).toBeNull();
  return { url: `http://localhost:${port}`, log, setupKey: /setup\?key=(\w+)/.exec(log)?.[1], stop };
}

beforeAll(async () => {
  for (const rel of [...copied, 'README.md', 'CHANGELOG.md', 'docs'])
    fs.cpSync(path.join(root, rel), path.join(source, rel), { recursive: true, filter: (f) => !copied.includes(rel) || inContext(path.relative(root, f).split(path.sep).join('/')) });
  // The packages of the checkout, which npm test has installed: unpacking them again can take minutes on a busy machine.
  for (const rel of links) fs.symlinkSync(path.join(root, rel), path.join(source, rel), 'junction');
  // What a used checkout has in it, and none of which may be published.
  for (const rel of ['.data/instance.db', '.dev.vars', '.env', 'docs/.env', 'dist/removed.js', 'dist/entry/cli.test.js', 'dist/entry/cli.js.map']) {
    fs.mkdirSync(path.dirname(path.join(source, rel)), { recursive: true });
    fs.writeFileSync(path.join(source, rel), 'private');
  }
  const r = await run(process.execPath, ['scripts/package.mjs'], source);
  expect(r.status, r.out).toBe(0);
  const { version } = JSON.parse(read('package.json'));
  expect(fs.readdirSync(path.join(source, 'dist-package'))).toEqual([`keelzen-${version}.zip`]);
  files = unzip(fs.readFileSync(path.join(source, 'dist-package', `keelzen-${version}.zip`)));
}, SLOW);

afterAll(() => {
  // The links first, so that nothing can delete through them.
  for (const rel of links) if (fs.existsSync(path.join(source, rel))) fs.unlinkSync(path.join(source, rel));
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows may hold files briefly */ }
});

describe('the package for small hosts', () => {
  it('holds the program and nothing else: no data, keys, tests, source maps or files of an older build', () => {
    const names = [...files.keys()];
    expect(names).toEqual(expect.arrayContaining(['dist/entry/cli.js', 'dist/deploy/cloudflare/worker.bundle.js', 'admin/dist/index.html', 'assets/fonts/inter-latin-400-normal.woff2', 'docs/small-hosts.md']));
    expect(names.filter((n) => !n.includes('/')).sort()).toEqual(['CHANGELOG.md', 'LICENSE', 'README.md', 'package-lock.json', 'package.json']);
    expect(names.filter((n) => n.startsWith('scripts/')).sort()).toEqual(['scripts/source-hash.mjs', 'scripts/start.mjs']);
    expect(names.filter((n) => !/^(dist|admin\/dist|assets\/fonts|docs|scripts)\/|^[^/]+$/.test(n))).toEqual([]);
    expect(names.filter((n) => /(^|\/)\.|\.(db|db-wal|db-shm|sqlite|key|pem|map|ts|tsx|log|zip)$|\.test\.|(^|\/)(tests?|node_modules|sites|setup-key)(\/|$)|^dist\/(workers|removed)/.test(n))).toEqual([]);
    expect(names.filter((n) => files.get(n)!.equals(Buffer.from('private')))).toEqual([]);
    expect(names.filter((n) => /\.(js|css)$/.test(n) && /sourceMappingURL=(?!data:)/.test(files.get(n)!.toString()))).toEqual([]);
  });

  it('brings an admin that older browsers can read, with everything that it takes from its packages', () => {
    const built = [...files].filter(([name]) => /^admin\/dist\/assets\/.+\.js$/.test(name));
    expect(built.length).toBeGreaterThan(20);
    expect(built.flatMap(([name, code]) => unread(name, code.toString()))).toEqual([]);
  });

  it('is installed with its own lock file, without a build tool', async () => {
    unpack();
    const pkg = JSON.parse(files.get('package.json')!.toString());
    expect(pkg.scripts.start).toBe('node scripts/start.mjs');
    expect(pkg.devDependencies).toBeUndefined();
    expect(Object.keys(pkg.optionalDependencies)).toEqual(['sharp']);
    const r = await run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], app);
    expect(r.status, r.out).toBe(0);
    // npm corrects a lock file that does not fit.
    expect(JSON.parse(fs.readFileSync(path.join(app, 'package-lock.json'), 'utf8'))).toEqual(JSON.parse(files.get('package-lock.json')!.toString()));
    const installed = fs.readdirSync(path.join(app, 'node_modules'));
    expect(installed).toEqual(expect.arrayContaining(['hono', 'sharp']));
    expect(installed.filter((n) => ['typescript', 'vite', 'wrangler', 'esbuild', 'tsx', '@types'].includes(n))).toEqual([]);
  }, SLOW);

  // The first releases without the holes of GHSA-rmxm-3fg6-px4f (@hono/node-server) and GHSA-f88m-g3jw-g9cj, GHSA-rgj7-g3m4-5g8c
  // and GHSA-wq5f-xc86-pv6w (sharp).
  it.each([['@hono/node-server', '2.1.3'], ['sharp', '0.35.5']])('brings no %s older than %s, which has known security holes', (name, fixed) => {
    const { packages } = JSON.parse(files.get('package-lock.json')!.toString()) as { packages: Record<string, { version: string }> };
    const locked = Object.entries(packages).filter(([key]) => key.endsWith(`node_modules/${name}`)).map(([, p]) => p.version);
    const installed = JSON.parse(fs.readFileSync(path.join(app, 'node_modules', name, 'package.json'), 'utf8')).version as string;
    expect(locked).toContain(installed);
    expect(locked.filter((v) => v.localeCompare(fixed, 'en', { numeric: true }) < 0)).toEqual([]);
  });

  it('runs the site and the admin, and keeps the data when the program is replaced', async () => {
    const first = await start('data');
    expect(first.log).not.toContain('Image sizes are off');
    await runSmoke(first.url, { setupKey: first.setupKey, chrome: findChrome(), log: () => undefined });
    await first.stop();

    for (const name of ['dist', 'admin', 'assets', 'docs', 'scripts']) fs.rmSync(path.join(app, name), { recursive: true });
    unpack();
    const second = await start('data');
    expect(second.setupKey).toBeUndefined();
    expect(await (await fetch(`${second.url}/smoke-page`)).text()).toContain('First version');
  }, SLOW);

  it('runs without sharp: says once that image sizes are off, and pictures show', async () => {
    for (const name of ['sharp', '@img']) fs.rmSync(path.join(app, 'node_modules', name), { recursive: true });
    const s = await start('data-without-sharp');
    expect(s.log.split('Image sizes are off, because the package sharp is not installed').length).toBe(2);
    await runSmoke(s.url, { setupKey: s.setupKey, log: () => undefined });
  }, SLOW);

  it.skipIf(process.getuid?.() === 0)('says what to do when the data folder belongs to somebody else', async () => {
    const data = path.join(tmp, 'data-of-another-user');
    fs.mkdirSync(data);
    fs.writeFileSync(path.join(data, 'instance.db'), '', { mode: 0o444 });
    const r = await run(process.execPath, ['dist/entry/cli.js', 'sites'], app, { ...process.env, KEELZEN_DATA: data });
    fs.chmodSync(path.join(data, 'instance.db'), 0o644);
    expect(r.status).toBe(1);
    expect(r.out).toContain(`Keelzen cannot write to its data folder ${data} (`);
    expect(r.out).toContain(process.getuid ? `chown -R ${process.getuid()}:${process.getgid!()} ${data}` : 'Allow the user that runs Keelzen');
    expect(r.out).not.toMatch(/^\s+at /m);
  });
});

describe('the Docker image', () => {
  it('gets every file it copies, and no data, keys or packages of the checkout', () => {
    expect(copied).toEqual(expect.arrayContaining(['src', 'scripts', 'admin', 'package.json', 'LICENSE']));
    for (const rel of copied) expect([rel, inContext(rel), fs.existsSync(path.join(root, rel))]).toEqual([rel, true, true]);
    for (const rel of ['.data/instance.db', '.dev.vars', '.env', '.git/config', 'admin/.env.local', 'src/.dev.vars', 'scripts/deep/.env', 'admin/node_modules/x.js', 'node_modules/x.js', 'dist-package/x.zip'])
      expect([rel, inContext(rel)]).toEqual([rel, false]);
  });

  it('has the Node binary on the Alpine version it was made for', () => {
    const bases = [...read('Dockerfile').matchAll(/^FROM (?:--platform=\S+ )?(\S+)/gm)].map((m) => m[1]);
    expect(bases).toEqual(['node:24-alpine${ALPINE_VERSION}', 'node:24-alpine${ALPINE_VERSION}', 'alpine:${ALPINE_VERSION}']);
  });
});

describe('the release workflow', () => {
  const file = '.github/workflows/release.yml';
  it('has no mistake that actionlint finds, and runs for version tags only', async () => {
    const { createLinter } = await import('actionlint');
    const lint = await createLinter();
    expect(lint(read(file), file)).toEqual([]);
    expect(lint(read(file).replace('runs-on: ubuntu-latest', 'needs: nothing'), file)).not.toEqual([]);
    expect(/^on:\n([\s\S]*?)\n\n/m.exec(read(file))![1]).toBe("  push:\n    tags: ['v*']");
  });

  it('names no owner and no secret but the token of the run', () => {
    const text = read(file);
    expect(text).not.toMatch(/secrets\.|opsizen/i);
    expect(text).toContain('ghcr.io/${GITHUB_REPOSITORY,,}');
    expect([...new Set([...text.matchAll(/(?:password|TOKEN): (.+)/g)].map((m) => m[1]))]).toEqual(['${{ github.token }}']);
  });

  it('writes only to folders that git ignores', () => {
    for (const dir of ['dist/', 'dist-package/', 'dist-image/', 'assets/fonts/', 'src/generated/']) expect(read('.gitignore').split('\n')).toContain(dir);
  });
});
