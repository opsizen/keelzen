// Install from source: when npm start builds, the setup key of the first run, a port in use, one version number, and what the
// README tells a newcomer to type.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import type http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeFetcher } from '../src/adapters/node/fetch.js';
import { WorkersFetcher } from '../src/adapters/workers/fetch.js';
import { createSite } from '../src/commands/site.js';
import { OLDEST_RELEASE } from '../src/core/db-schema.js';
import { VERSION } from '../src/core/platform.js';
import { sha256Hex } from '../src/core/sha256.js';
import { reachedAt, startServer } from '../src/entry/node.js';
import { TOPICS } from '../src/mcp/skill.js';
import { freePort, makeEnv, run } from './helpers.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const pkg = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string> };

const cleaners: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const c of cleaners.splice(0).reverse()) await c(); });
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keelzen-start-'));
  cleaners.push(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows may hold files briefly */ } });
  return dir;
};

const windows = process.platform === 'win32';
/** The source of today as somebody has it who cloned it, with its packages in the folder above. `git` answers what git prints there. */
async function clone() {
  const above = tempDir(), dir = path.join(above, 'keelzen'), modules = path.join(above, 'node_modules');
  for (const name of ['src', 'scripts', 'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.build.json', '.gitignore']) fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), modules, 'junction');
  cleaners.push(() => fs.unlinkSync(modules)); // before the folder goes, so that nobody follows it
  const git = async (...args: string[]) => {
    const r = await run('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false', ...args], dir);
    expect(r.status, r.out).toBe(0);
    return r.stdout;
  };
  await git('init', '-q');
  await git('add', '.');
  await git('commit', '-qm', 'the source');
  return { dir, git };
}

describe('npm start builds when it has to', () => {
  /** A checkout with the real start and build scripts; the build steps only note that they ran and write the smallest result. */
  function checkout() {
    const dir = tempDir();
    const put = (rel: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    };
    for (const name of ['start.mjs', 'build.mjs', 'source-hash.mjs']) put(`scripts/${name}`, read(`scripts/${name}`));
    put('package.json', '{"type":"module"}');
    put('src/entry/cli.ts', 'version one');
    put('admin/src/main.tsx', 'admin one');
    put('package-lock.json', '{}');
    put('scripts/gen-assets.mjs', "import fs from 'node:fs'; for (const d of ['assets/fonts', 'src/generated']) fs.mkdirSync(d, { recursive: true }); fs.writeFileSync('src/generated/version.ts', String(Math.random()));");
    put('scripts/build-worker.mjs', '');
    put('scripts/build-admin.mjs', "import fs from 'node:fs'; if (fs.existsSync('fail')) process.exit(3); fs.mkdirSync('admin/dist', { recursive: true }); fs.writeFileSync('admin/dist/index.html', '');");
    put('scripts/build-platform-worker.mjs', "console.log('BUILT');");
    put('node_modules/typescript/package.json', '{}');
    put('node_modules/typescript/bin/tsc', "const fs = require('node:fs'); fs.mkdirSync('dist/entry', { recursive: true }); fs.writeFileSync('dist/entry/cli.js', 'console.log(\"SERVED \" + process.argv.slice(2).join(\" \"))');");
    put('node_modules/esbuild/package.json', '{}');
    const start = async (...args: string[]) => {
      const r = await run(process.execPath, ['scripts/start.mjs', ...args], dir);
      return { code: r.status, err: r.stderr, builds: r.stdout.split('BUILT').length - 1, served: /^SERVED (.*)$/m.exec(r.stdout)?.[1] };
    };
    return { dir, put, start, remove: (rel: string) => fs.rmSync(path.join(dir, rel), { recursive: true }) };
  }

  it('once for the first start, once after a change to the source, not otherwise', async () => {
    const c = checkout();
    expect(await c.start()).toMatchObject({ code: 0, builds: 1, served: 'serve' });
    expect(await c.start()).toMatchObject({ code: 0, builds: 0, served: 'serve' });
    for (const rel of ['src/entry/cli.ts', 'admin/src/main.tsx', 'package-lock.json']) {
      c.put(rel, '{"changed":true}');
      expect(await c.start(), rel).toMatchObject({ builds: 1, served: 'serve' });
      expect(await c.start(), rel).toMatchObject({ builds: 0 });
    }
    c.remove('admin/dist');
    expect(await c.start()).toMatchObject({ builds: 1, served: 'serve' });
  });

  it('again after a failed build, also when the source is put back', async () => {
    const c = checkout();
    await c.start();
    c.put('src/entry/cli.ts', 'version two');
    c.put('fail', '');
    expect(await c.start()).toMatchObject({ code: 3, served: undefined });
    c.remove('fail');
    c.put('src/entry/cli.ts', 'version one');
    expect(await c.start()).toMatchObject({ builds: 1, served: 'serve' });
  });

  it('never without the source, and says what to run when the build tools are missing', async () => {
    const c = checkout();
    await c.start();
    c.remove('node_modules/typescript');
    expect(await c.start()).toMatchObject({ code: 0, builds: 0, served: 'serve' });
    c.put('src/entry/cli.ts', 'version two');
    const r = await c.start();
    expect(r).toMatchObject({ code: 1, served: undefined });
    expect(r.err).toContain('npm install --include=dev\n  npm start\n');
    c.remove('src');
    expect(await c.start()).toMatchObject({ code: 0, builds: 0, served: 'serve' });
  });

  it('passes the port on, also when PowerShell has dropped the "--"', async () => {
    const c = checkout();
    expect((await c.start('--port', '8081')).served).toBe('serve --port 8081');
    expect((await c.start('8081')).served).toBe('serve --port 8081');
  });

  it('also when a hosting panel loads the startup file with require()', async () => {
    const c = checkout();
    await c.start();
    c.put('panel.cjs', "require('./scripts/start.mjs');");
    const r = await run(process.execPath, ['panel.cjs'], c.dir);
    expect(r.stdout, r.stderr).toContain('SERVED serve');
  });

  it('the admin packages are installed again when the lock file names others', async () => {
    const { packagesCurrent } = await import(new URL('../scripts/build-admin.mjs', import.meta.url).href) as { packagesCurrent: (dir: string) => boolean };
    const dir = tempDir();
    const write = (rel: string, packages: object) => fs.writeFileSync(path.join(dir, rel), JSON.stringify({ packages }));
    const lock = { '': { version: '1.0.0' }, 'node_modules/a': { version: '1.0.0', integrity: 'x' }, 'node_modules/other-system': { version: '1.0.0', optional: true } };
    write('package-lock.json', lock);
    expect(packagesCurrent(dir)).toBe(false);
    fs.mkdirSync(path.join(dir, 'node_modules'));
    write('node_modules/.package-lock.json', { 'node_modules/a': lock['node_modules/a'] });
    expect(packagesCurrent(dir)).toBe(true);
    write('package-lock.json', { ...lock, 'node_modules/a': { version: '1.0.1', integrity: 'y' } });
    expect(packagesCurrent(dir)).toBe(false);
    write('package-lock.json', { ...lock, 'node_modules/b': { version: '1.0.0' } });
    expect(packagesCurrent(dir)).toBe(false);
  });
});

describe('first run on Node', () => {
  /** keelzen serve from the source; resolves when it has printed its address or ended. */
  async function serve(data: string, port: number, settings: Record<string, string> = {}) {
    const env = { ...process.env, KEELZEN_DATA: data, KEELZEN_IMAGES: 'none', PORT: String(port), ...settings };
    delete (env as NodeJS.ProcessEnv).KEELZEN_SETUP_KEY;
    const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'src/entry/cli.ts', 'serve'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const ended = new Promise<void>((r) => child.once('close', () => r()));
    const stop = () => { child.kill(); return ended; };
    cleaners.push(stop);
    const seen = { out: '', err: '' };
    child.stderr!.on('data', (d) => (seen.err += d));
    await Promise.race([ended, new Promise<void>((r) => child.stdout!.on('data', (d) => { seen.out += d; if (/http:\/\/localhost:\d+.*\n/.test(seen.out)) r(); }))]);
    return { ...seen, child, stop };
  }

  it('public pages allow the counter of Cloudflare Web Analytics only when KEELZEN_ANALYTICS says so, the admin never', async () => {
    const data = tempDir();
    const port = await freePort();
    const csp = async (at: string) => (await fetch(`http://localhost:${port}${at}`)).headers.get('content-security-policy')!;
    const plain = await serve(data, port);
    const key = /\?key=([a-f0-9]{32})/.exec(plain.out)![1]!;
    const done = await (await fetch(`http://localhost:${port}/_kz/setup`, { method: 'POST', body: new URLSearchParams({ name: 'Demo Studio', slug: 'demo', key }) })).text();
    await fetch(`http://localhost:${port}/api/cmd/publish`, { method: 'POST', headers: { authorization: `Bearer ${/kz_[A-Za-z0-9_-]{20,}/.exec(done)![0]}` } });
    expect(await csp('/')).toContain("script-src 'self';");
    expect(await csp('/')).not.toContain('cloudflareinsights');
    await plain.stop();

    await serve(data, port, { KEELZEN_ANALYTICS: 'cloudflare' });
    expect(await csp('/')).toContain("script-src 'self' https://static.cloudflareinsights.com; connect-src 'self' https://cloudflareinsights.com;");
    expect(await csp('/admin/')).not.toContain('cloudflareinsights');
  });

  it('prints the setup address with a key it keeps, refuses without the key, and stops printing it after the setup', async () => {
    const data = tempDir();
    const port = await freePort();
    const base = `http://localhost:${port}`;
    const address = (out: string) => new RegExp(`${base}/_kz/setup\\?key=([a-f0-9]{32})`).exec(out);
    const first = await serve(data, port);
    const key = address(first.out)?.[1];
    expect(key, first.out + first.err).toBeTruthy();
    await first.stop();

    const second = await serve(data, port);
    expect(address(second.out)?.[1]).toBe(key);
    const page = await (await fetch(`${base}/_kz/setup?key=${key}`)).text();
    expect(page).toContain(`value="${key}"`);
    const post = (extra: Record<string, string>) => fetch(`${base}/_kz/setup`, { method: 'POST', body: new URLSearchParams({ name: 'Demo Studio', slug: 'demo', ...extra }) });
    for (const wrong of [{}, { key: '' }, { key: 'guess' }] as Record<string, string>[]) {
      const r = await post(wrong);
      expect(r.status).toBe(403);
      expect(await r.text()).not.toContain('kz_');
    }
    const done = await (await post({ key: key! })).text();
    expect(done).toContain(`<pre>${base}/mcp</pre>`);
    expect(done).toContain('href="/admin/"');
    const token = /kz_[A-Za-z0-9_-]{20,}/.exec(done)![0];
    const who = await (await fetch(`${base}/api/cmd/auth.whoami`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })).json() as any;
    expect(who.data.scopes).toEqual(['admin']);

    for (const host of ['127.0.0.1', '[::1]']) expect((await fetch(`http://${host}:${port}/healthz`)).status, host).toBe(200);

    const third = await serve(tempDir(), port);
    expect(third.child.exitCode).toBe(1);
    expect(third.out).toBe('');
    expect(third.err.trimEnd().split('\n')).toEqual([expect.stringMatching(new RegExp(`Port ${port} is already in use.*--port \\d+.*PORT`))]);
    await second.stop();

    const fourth = await serve(data, port);
    expect(fourth.out).toContain(`${base}/admin/`);
    expect(fourth.out).not.toContain('key=');
  });

  it('prints the address that HOST names, because "localhost" can mean ::1 for a program', () => {
    expect([undefined, '', '0.0.0.0', '::', '127.0.0.1', '192.0.2.7', '::1', 'keelzen.lan'].map((h) => reachedAt(h, 8080))).toEqual([
      ...Array.from({ length: 4 }, () => 'http://localhost:8080'), 'http://127.0.0.1:8080', 'http://192.0.2.7:8080', 'http://[::1]:8080', 'http://keelzen.lan:8080',
    ]);
  });

  it('does not start with a KEELZEN_PAYPAL_URL that is not on this computer, and names the practice PayPal when it is', async () => {
    for (const url of ['https://api-m.sandbox.paypal.com', 'http://192.0.2.7:4010']) {
      const data = tempDir(), { child, out, err } = await serve(data, await freePort(), { KEELZEN_PAYPAL_URL: url });
      expect([child.exitCode, out]).toEqual([1, '']);
      expect(err).toContain(`KEELZEN_PAYPAL_URL is "${url}", but it only takes the address of the practice PayPal on this computer.`);
      expect(err).not.toContain('    at ');
      expect(fs.readdirSync(data)).toEqual([]);
    }
    const port = await freePort(), on = await serve(tempDir(), port, { KEELZEN_PAYPAL_URL: 'http://127.0.0.1:4010' });
    expect(on.out).toContain(`http://localhost:${port}`);
    expect(on.out).toContain('Payments go to the practice PayPal at http://127.0.0.1:4010.');
    const { status, stderr } = await run(process.execPath, ['scripts/start-workers.mjs'], root, { ...process.env, KEELZEN_PAYPAL_URL: 'https://api-m.paypal.com' });
    expect([status, stderr]).toEqual([1, expect.stringContaining('KEELZEN_PAYPAL_URL only takes the address of the practice PayPal')]);
  });

  it('docs/sell.md leads from an empty folder to a paid practice order, past unfinished purchases and the end of its new versions to a renewal, to a buyer added by hand, to discount codes, and to the links that a buyer has lost', async () => {
    const practice = spawn(process.execPath, ['scripts/paypal-practice.mjs', '--port', String(await freePort())], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
    const ended = new Promise<string>((r) => { practice.once('close', () => r('ended')); });
    cleaners.push(async () => { practice.kill(); await ended; });
    const said = await Promise.race([ended, new Promise<string>((r) => { let out = ''; practice.stdout.on('data', (d) => { out += d; if (/npm start\s*$/.test(out)) r(out); }); })]);
    const paypal = { url: /KEELZEN_PAYPAL_URL=(http:\/\/127\.0\.0\.1:\d+) npm start/.exec(said)![1]! };
    const { dir, git } = await clone(), data = path.join(dir, '.data'), port = await freePort(), base = `http://localhost:${port}`;
    const steps = read('docs/sell.md').replaceAll('\r\n', '\n').split('## Try it without an account\n')[1]!.split('\n## ')[0]!;
    const env: NodeJS.ProcessEnv = { ...process.env, KEELZEN_IMAGES: 'none' };
    delete env.KEELZEN_DATA;
    const init = await run(process.execPath, ['--import', 'tsx', 'src/entry/cli.ts', 'init', '--site', 'my-site', '--name', 'My Site', '--locales', 'en'], dir, env);
    const token = /kz_[A-Za-z0-9_-]{20,}/.exec(init.stdout)?.[0];
    expect(token, init.out).toBeTruthy();
    const server = await serve(data, port, { KEELZEN_PAYPAL_URL: paypal.url });

    // What somebody copies in the third terminal, from step 3 on: the same commands for both kinds of shell.
    const third = steps.slice(steps.indexOf('\n**3. '));
    const blocks = (shell: string) => [...third.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)].filter((m) => m[1] === shell).map((m) => m[2]!);
    const sh = blocks('sh'), powershell = blocks('powershell');
    expect(powershell).toEqual(sh.map((x) => x.replace(/^export (\w+)=(.*)$/gm, '$env:$1 = "$2"').replaceAll(' -- ', ' "--" ')));
    expect([...sh.join('').matchAll(/^npm run (?:keelzen -- cmd )?(\S+)/gm)].map((m) => m[1])).toEqual(['products.set', 'product:upload', 'products.versions.release', 'products.set', 'sections.create', 'publish',
      'pages.create', 'pages.create', 'site.update', 'publish', 'orders.list', 'orders.delete', 'orders.list', 'product:upload', 'products.versions.release', 'orders.update', 'product:upload', 'products.versions.release', 'orders.add', 'discounts.create', 'discounts.create', 'orders.list', 'orders.update', 'product:upload', 'products.versions.release']);
    /** Types these blocks into one terminal of this computer, as they are but for the addresses, the key and the id. Ends at the first command that fails. */
    const copied = async (lines: string[], more: NodeJS.ProcessEnv = {}) => {
      const text = lines.join('').replaceAll('http://127.0.0.1:4010', paypal.url).replaceAll('http://localhost:8080', base).replaceAll('kz_...', token!);
      const r = await (windows
        ? run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', text.replace(/^npm .*$/gm, '$&\nif ($LASTEXITCODE) { exit $LASTEXITCODE }')], dir, { ...env, ...more })
        : run('sh', ['-ec', text], dir, { ...env, ...more }));
      expect(r.status, r.out).toBe(0);
      return r;
    };
    const mine = windows ? powershell : sh, listed = mine.findIndex((x) => x.includes('orders.list'));
    const set = { KEELZEN_PAYPAL_URL: paypal.url, KEELZEN_TOKEN: token }; // what the block of step 3 has set in this terminal
    fs.writeFileSync(path.join(dir, 'checklist.pdf'), 'twenty checks');
    await copied(mine.slice(0, listed));
    expect(await git('status', '--porcelain')).toBe('');

    const page = async (url: string, form?: Record<string, string>) => (await fetch(url, form && { method: 'POST', body: new URLSearchParams(form) })).text();
    const link = /href="(\/_kz\/shop\/checkout[^"]*)"[^>]*>Buy now</.exec(await page(base))![1]!.replaceAll('&amp;', '&'), checkout = await page(base + link);
    expect(checkout).toContain('Pay with PayPal');
    // What the guide says that stands below the button and at the foot.
    const legal = [...(/<p class="legal">.*?<\/p>/.exec(checkout)?.[0] ?? '').matchAll(/<a href="(\/[^"]*)" target="_blank" rel="noopener">([^<]*)</g)].map((m) => [m[1], m[2]]);
    expect(legal).toEqual([['/privacy', 'Privacy'], ['/terms', 'Terms of sale']]);
    for (const [, title] of legal) expect(steps).toContain(`**${title}**`);
    expect(checkout).toContain('<a href="mailto:hello@example.com">hello@example.com</a>');
    const hiddenIn = (html: string) => Object.fromEntries([...html.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
    const payment = await page(`${base}/_kz/shop/checkout`, { ...hiddenIn(checkout), email: 'buyer@example.com' });
    const buttons = [...steps.matchAll(/^\| ((?:Pay|Cancel)[^|]*) \|/gm)].map((m) => m[1]!);
    expect([...payment.matchAll(/<button[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual(buttons);
    const pays = (asked: string) => page(`${paypal.url}/checkoutnow`, { token: /name="token" value="(\w+)"/.exec(asked)![1]!, how: 'pay' });
    const files = (html: string) => [...html.matchAll(/href="(\/_kz\/shop\/o\/[^"]+\/([\d.]+)\/checklist\.pdf)"/g)].map((m) => ({ at: base + m[1]!, version: m[2]! })), versions = (html: string) => files(html).map((f) => f.version).sort();
    const thanks = await pays(payment);
    expect(thanks).toContain('Paid. Thank you!');
    expect(await page(files(thanks)[0]!.at)).toBe('twenty checks');

    // Three that nobody pays at once: one turns back, one closes the tab, and one is paid late, after the first was deleted.
    const dataOf = (answer: string) => JSON.parse(/^\{[\s\S]*^\}/m.exec(answer)![0]).data;
    const begun: string[] = [...steps.matchAll(/^- with `([^`]+)`/gm)].map((m) => m[1]!), asked3: string[] = [];
    expect(begun).toEqual(['cancel@example.com', 'closed@example.com', 'late@example.com']);
    for (const email of begun) asked3.push(await page(`${base}/_kz/shop/checkout`, { ...hiddenIn(await page(base + link)), email }));
    expect(await page(`${paypal.url}/checkoutnow`, { token: /name="token" value="(\w+)"/.exec(asked3[0]!)![1]!, how: 'cancel' })).toContain('You cancelled the payment');
    const [unfinished, away, all] = mine.slice(listed), left = dataOf((await copied([unfinished!], set)).stdout);
    expect(left.orders.map((x: any) => [x.email, x.number, typeof x.removedAt])).toEqual([...begun].reverse().map((email) => [email, null, 'string']));
    expect((await copied([away!.replace('ord_...', left.orders.find((x: any) => x.email === begun[0]).id)], set)).stdout).toContain('"deleted"');
    expect(await pays(asked3[2]!)).toContain('Paid. Thank you!');
    const { orders, counts } = dataOf((await copied([all!], set)).stdout);
    expect([orders.map((x: any) => [x.number, x.email, x.status, x.test]), counts.unfinished]).toEqual([[[2, 'late@example.com', 'paid', true], [1, 'buyer@example.com', 'paid', true]], 1]);

    // The new versions end, the next one is locked, and a renewal opens it through the same link.
    const home = files(thanks)[0]!.at.replace('/1.0/checklist.pdf', '');
    const [next, end, byHand, codes, twice, last] = mine.slice(listed + 3);
    await copied([next!], set);
    expect(versions(await page(home))).toEqual(['1.0', '1.1']);
    await copied([end!.replace('ord_...', orders[1].id)], set);
    const locked = await page(home), [, since] = locked.split('Released since then'), [, renew] = />(Renew for \$\d+)</.exec(locked)!;
    expect([versions(locked), since!.includes('Version 1.2'), steps.includes(`**${renew}**`)]).toEqual([['1.0', '1.1'], true, true]);
    await pays(await page(`${home}/renew`, { price: /name="price" value="([^"]+)"/.exec(locked)![1]! }));
    expect(versions(await page(home))).toEqual(['1.0', '1.1', '1.2']);

    // The buyer added by hand: the email stands above the answer, with a link that works as it is printed. Also from a new terminal, which knows nothing of the practice PayPal.
    let tried = { id: '', number: 0 };
    for (const terminal of [set, { KEELZEN_TOKEN: token }]) {
      const { stdout: answer, stderr: mail } = await copied([byHand!], terminal), made = dataOf(answer);
      expect(made).toMatchObject({ mode: 'practice', test: true, emails: { buyer: { status: 'sent' }, onlyLogged: true } });
      expect(mail).toContain('To: bank@example.com');
      const theirs = await page(/http:\/\/\S+\/_kz\/shop\/o\/\S+/.exec(mail)![0]);
      expect([theirs.includes('Receipt'), await page(files(theirs)[0]!.at)]).toEqual([true, 'twenty checks']);
      tried = made;
    }

    // Both codes, each through the link of its answer: half of the price once, and then not any more; and all of it, without PayPal.
    const { stdout: given } = await copied([codes!], set), [half, team] = [...given.matchAll(/"url": "([^"]+)"/g)].map((m) => m[1]!);
    const fields = (html: string) => Object.fromEntries([...html.matchAll(/<input (?:type="hidden" name="(\w+)"|name="(code)"[^>]*?) value="([^"]*)"/g)].map((m) => [m[1] ?? m[2]!, m[3]!]));
    const cheaper = await page(half!);
    for (const part of ['$19', '$9.50', 'Discount code']) expect(cheaper).toContain(part);
    const asked = await page(`${base}/_kz/shop/checkout`, { ...fields(cheaper), email: 'half@example.com' });
    expect(asked).toContain('9.50 USD');
    expect(await pays(asked)).toMatch(/Paid\. Thank you![\s\S]*Discount with the code HALF/);
    const over = await page(half!);
    expect([over.includes('This discount code is used up.'), fields(over).price]).toEqual([true, '1900 USD']);
    const free = await page(team!), got = await page(`${base}/_kz/shop/checkout`, { ...fields(free), email: 'team@example.com' });
    expect([free.includes('>Get the download</button>'), got.includes('Discount with the code TEAM'), await page(files(got)[0]!.at)]).toEqual([true, true, 'twenty checks']);

    // All links are lost: both orders of one address stand in one email in the terminal of the server, each with the newest version that it may have and a link that opens it.
    let terminal = '';
    server.child.stdout!.on('data', (d) => { terminal += d; });
    for (const email of ['twice@example.com', 'Twice@example.com']) {
      expect(steps).toContain(`\`${email}\``);
      expect(await pays(await page(`${base}/_kz/shop/checkout`, { ...hiddenIn(await page(base + link)), email }))).toContain('Paid. Thank you!');
    }
    const pair = dataOf((await copied([twice!], set)).stdout).orders;
    expect(pair.map((x: any) => x.email)).toEqual(['Twice@example.com', 'twice@example.com']);
    await copied([last!.replace('ord_...', pair[1].id)], set);
    const lostAt = /http:\/\/localhost:8080(\/_kz\/shop\/downloads)/.exec(steps)![1]!, asks = await page(base + lostAt);
    expect([asks.includes('>Send me the links</button>'), steps.includes('**Send me the links**')]).toEqual([true, true]);
    expect(await page(base + lostAt, { ...hiddenIn(asks), email: 'twice@example.com' })).toContain('If there is an order with this address');
    const mails = () => terminal.split('\n').filter((x) => x.includes('links to all orders'));
    for (const end = Date.now() + 20_000; !mails().length && Date.now() < end;) await new Promise((r) => setTimeout(r, 100));
    expect(mails()).toHaveLength(1);
    const { to, text } = JSON.parse(mails()[0]!), homes: string[] = text.match(/http:\/\/\S+\/_kz\/shop\/o\/\S+/g);
    expect([to, homes.length, text.match(/Newest version for this order: \S+/g)]).toEqual(['twice@example.com', 2, ['Newest version for this order: 1.3', 'Newest version for this order: 1.2']]);
    expect([versions(await page(homes[0]!)), versions(await page(homes[1]!))]).toEqual([['1.0', '1.1', '1.2', '1.3'], ['1.0', '1.1', '1.2']]);
    expect(await git('status', '--porcelain')).toBe('');

    // Later the shop runs without the practice PayPal. What was tried is a test all the same, and who is added now, also from the terminal of before, is a real sale.
    await server.stop();
    await serve(data, port);
    const cmd = async (...args: string[]) => { const r = await run(process.execPath, ['--import', 'tsx', 'src/entry/cli.ts', 'cmd', ...args, '--site', 'my-site'], dir, { ...env, ...set }); expect(r.status, r.out).toBe(0); return dataOf(r.stdout); };
    const real = await cmd('orders.add', 'product=checklist', 'email=real@example.com', 'send:=false');
    expect(real).toMatchObject({ mode: 'manual', test: false });
    // The refusal that the part about refunds shows without an account at PayPal.
    expect(await cmd('shop.set', 'refunds:=false')).toMatchObject({ refunds: false });
    const no = await run(process.execPath, ['--import', 'tsx', 'src/entry/cli.ts', 'cmd', 'orders.refund', `id=${real.id}`, 'amount:=1900', 'currency=USD', '--site', 'my-site'], dir, { ...env, ...set });
    expect([no.status === 0, no.out.includes('refunds_off')]).toEqual([false, true]);
    expect(await cmd('shop.set', 'refunds:=true')).toMatchObject({ refunds: true });
    const lines: string[] = (await cmd('orders.export')).csv.trim().split('\r\n').slice(1);
    expect(lines.map((x) => [/[\w.]+@example\.com/.exec(x)![0], /,(yes|no),/.exec(x)![1]])).toEqual([['buyer@example.com', 'yes'], ['late@example.com', 'yes'], ['buyer@example.com', 'yes'], ['bank@example.com', 'yes'], ['bank@example.com', 'yes'], ['half@example.com', 'yes'], ['team@example.com', 'yes'], ['twice@example.com', 'yes'], ['Twice@example.com', 'yes'], ['real@example.com', 'no']]);
    expect(await cmd('orders.delete', `id=${tried.id}`, `number:=${tried.number}`)).toMatchObject({ deleted: tried.id, number: tried.number });
  });

  it('does not share a port that another program has on IPv4 only', async () => {
    const other = net.createServer();
    await new Promise<void>((r) => other.listen(0, '0.0.0.0', r));
    cleaners.push(() => { other.close(); });
    const { port } = other.address() as net.AddressInfo;
    await expect(startServer({ port, dataDir: tempDir(), images: 'none', quiet: true })).rejects.toMatchObject({ code: 'EADDRINUSE' });
  });

  it('knows a trusted proxy by its IPv4 address', async () => {
    const s = await startServer({ port: 0, dataDir: tempDir(), images: 'none', quiet: true, trustProxy: ['127.0.0.1'] });
    cleaners.push(s.close);
    createSite(s.platform, 'test', { slug: 'demo', name: 'Demo' });
    const { port } = s.server.address() as net.AddressInfo;
    await fetch(`http://127.0.0.1:${port}/_kz/lead`, { method: 'POST', headers: { 'x-forwarded-for': '198.51.100.1' }, body: new URLSearchParams({ _form: 'contact' }) });
    // The rate limit counts per visitor, not per proxy.
    expect(s.platform.site('demo').db.all<{ key: string }>('SELECT key FROM rate_limits').map((r) => r.key)).toContain('v:' + sha256Hex('demo|198.51.100.1').slice(0, 24));
  });

  it('leaves the end of an idle connection to the proxy in front, so a save never comes on one that was closed just then', async () => {
    const s = await startServer({ port: 0, host: '127.0.0.1', dataDir: tempDir(), images: 'none', quiet: true });
    cleaners.push(() => s.close());
    // One connection for both, and no look at how long the server says it keeps it: as nginx does it.
    const line = net.connect((s.server.address() as net.AddressInfo).port, '127.0.0.1').on('error', () => undefined);
    const lost = new Promise<string>((r) => { line.once('close', () => r('lost')); });
    const save = () => {
      const answer = new Promise<string>((r) => { line.once('data', (d) => r(String(d).split('\r\n')[0]!)); });
      line.write('POST /mcp HTTP/1.1\r\nHost: localhost\r\nContent-Length: 2\r\n\r\n{}');
      return Promise.race([answer, lost]);
    };
    expect(await save()).toBe('HTTP/1.1 401 Unauthorized');
    await new Promise((r) => setTimeout(r, 7000));
    expect(await save()).toBe('HTTP/1.1 401 Unauthorized');
    const { keepAliveTimeout, headersTimeout } = s.server as http.Server;
    expect(keepAliveTimeout).toBeGreaterThan(120_000);
    expect(headersTimeout).toBeGreaterThan(keepAliveTimeout);
  });

  it('ends without waiting for a connection on which nothing comes, but for the answer of a request, though not for ever', async () => {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    /** Stops a server with an idle connection, one that a browser opened in advance, and one on which a request is on its way; its last letter comes, or not. */
    const stop = async (last: string) => {
      const s = await startServer({ port: 0, host: '127.0.0.1', dataDir: tempDir(), images: 'none', quiet: true });
      createSite(s.platform, 'test', { slug: 'demo', name: 'Demo' });
      const said = ['', 'GET /healthz HTTP/1.1\r\nHost: localhost\r\n\r\n', 'POST /_kz/lead HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: 6\r\n\r\nform='];
      const lines = said.map((first) => { const l = net.connect((s.server.address() as net.AddressInfo).port, '127.0.0.1').on('error', () => undefined); l.write(first); return l; });
      cleaners.push(() => { for (const l of lines) l.destroy(); });
      let answer = '';
      const all = new Promise<string>((r) => { lines[2]!.on('data', (d) => { answer += d; }).once('close', () => r(answer.split('\r\n')[0]!)); });
      await wait(500);
      const t = Date.now(), ended = s.close().then(() => Date.now() - t);
      await wait(500);
      lines[2]!.write(last);
      const took = await Promise.race([ended, wait(12_000).then(() => Infinity)]);
      return { took, answer: took < Infinity && (await all) };
    };
    const [whole, half] = await Promise.all([stop('x'), stop('')]);
    expect(whole.took).toBeLessThan(3000);
    expect(whole.answer).toMatch(/^HTTP\/1\.1 4/);
    // Docker ends a container by force after ten seconds.
    expect([half.answer, half.took > 5000, half.took < 9500]).toEqual(['', true, true]);
  });

  it('a platform without a key refuses the setup', async () => {
    const env = await makeEnv({ site: false });
    cleaners.push(env.close);
    expect((await env.get('/_kz/setup')).status).toBe(403);
    const post = await env.app.request('/_kz/setup', { method: 'POST', body: new URLSearchParams({ name: 'Demo', slug: 'demo' }) });
    expect(post.status).toBe(403);
    expect(env.platform.instance.sites()).toEqual([]);
  });
});

describe('one version number', () => {
  it('comes from package.json, also in the user agent', async () => {
    expect(VERSION).toBe(pkg.version);
    const agents: (string | null | undefined)[] = [];
    const server = (await import('node:http')).createServer((req, res) => { agents.push(req.headers['user-agent']); res.end('ok'); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    cleaners.push(() => { server.close(); });
    await new NodeFetcher({ allowPrivate: true }).safeFetch(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}/`);
    await new WorkersFetcher((async (_: string, init: RequestInit) => { agents.push(new Headers(init.headers).get('user-agent')); return new Response('ok'); }) as unknown as typeof fetch).safeFetch('https://a.example.com/');
    expect(agents).toEqual(Array(2).fill(expect.stringContaining(`Keelzen/${pkg.version} `)));
  });

  it('is written by hand nowhere else', () => {
    const files = ['README.md', 'Dockerfile', 'wrangler.jsonc'];
    for (const dir of ['src', 'scripts', 'docs', 'admin/src']) for (const f of fs.readdirSync(path.join(root, dir), { recursive: true, encoding: 'utf8' })) if (/\.(ts|tsx|mjs|json|md)$/.test(f) && !f.startsWith('generated')) files.push(`${dir}/${f}`);
    const named = /[Kk]eelzen[\s:/@-]+v?\d+\.\d+|\bcheckout v?\d|\bVERSION\s*=\s*['"]|^Status: \d/m;
    expect(files.filter((f) => named.test(read(f)))).toEqual([]);
    expect(Object.values(pkg.scripts).filter((s) => /\d+\.\d+/.test(s))).toEqual([]);
  });

  it('is in no command that people and agents copy from the README, the docs and the guide: X.Y.Z stands for the one they want', async () => {
    const env = await makeEnv();
    cleaners.push(env.close);
    const texts = new Map(['README.md', ...fs.readdirSync(path.join(root, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)].map((f) => [f, read(f)]));
    for (const topic of [undefined, ...TOPICS.map((t) => t.id)]) texts.set(`guide ${topic ?? ''}`, (await env.ok('site.guide', topic ? { topic } : {})).skill);
    // Prose may say what an older release does; an address like 127.0.0.1 is no version, and how far the way back goes is a fact of this one.
    const release = /(?<![\d.])v?[1-9]\d*\.\d+\.\d+(?![\d.])|\bv\d+\.\d+/g;
    const inCode = (text: string) => [...text.matchAll(/```[\s\S]*?```|`[^`\n]+`/g)].flatMap(([code]) => code.replaceAll(`"oldest":"${OLDEST_RELEASE}"`, '').match(release) ?? []);
    expect(inCode('```sh\ngit checkout v1.0.3\ncurl http://127.0.0.1:8080\n```\nSince 1.0.3 `{"version":"1.0.4","oldest":"' + OLDEST_RELEASE + '"}`')).toEqual(['v1.0.3', '1.0.4']);
    expect([...texts].flatMap(([at, text]) => inCode(text).map((v) => [at, v]))).toEqual([]);
    expect(texts.size).toBeGreaterThan(20);
  });
});

describe('the README works in a source checkout', () => {
  const blocks = (text: string) => [...text.matchAll(/```sh\n([\s\S]*?)```/g)].map((m) => m[1]!).join('\n');

  it.each(['README.md', 'docs/deploy-cloudflare.md', 'docs/docker.md', 'docs/sell.md', 'docs/small-hosts.md', 'docs/upgrade.md', 'docs/workers.md'])('%s: every npm script exists and no command needs keelzen on the path', (file) => {
    const code = blocks(read(file));
    for (const [, name] of code.matchAll(/npm run ([\w:]+)/g)) expect(Object.keys(pkg.scripts)).toContain(name);
    expect(code).not.toMatch(/^\s*keelzen /m);
  });

  it('a file that a command reads stands in quotes, because PowerShell takes a bare @ for its own, and git leaves it out', async () => {
    const texts = ['README.md', 'src/entry/shell.ts', ...fs.readdirSync(path.join(root, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)].map((f) => [f, read(f)] as const);
    expect(texts.flatMap(([f, text]) => [...text.matchAll(/(?<!")@[\w.-]+\.json\b/g)].map((m) => `${f}: ${m[0]}`))).toEqual([]);
    const named = texts.flatMap(([, text]) => [...text.matchAll(/"@([\w.-]+\.json)"|product:upload (?:--|"--") ([\w.-]+)/g)].map((m) => m[1] ?? m[2]!));
    expect(named).toEqual(expect.arrayContaining(['input.json', 'account.json', 'my-logo.json', 'setup.json', 'checklist.pdf', 'theme-1.4.zip']));
    const { dir, git } = await clone();
    for (const name of named) fs.writeFileSync(path.join(dir, name), 'x');
    expect(await git('status', '--porcelain')).toBe('');
    expect((await git('ls-files', '--', ':(glob)*.json')).trim().split('\n')).toEqual(['package-lock.json', 'package.json', 'tsconfig.build.json', 'tsconfig.json']);
  });

  it('lists every setting the server reads, as the help text does', () => {
    const readme = read('README.md');
    const cli = read('src/entry/cli.ts');
    const help = cli.slice(cli.indexOf('Environment:'), cli.indexOf('async function platformOnly'));
    const names = new Set(['src/entry/cli.ts', 'src/adapters/node/deploy-cloudflare.ts'].flatMap((f) => [...read(f).matchAll(/\benv\.([A-Z][A-Z_]+)/g)].map((m) => m[1]!)));
    expect(names.size).toBeGreaterThan(8);
    for (const n of names) {
      expect(readme, n).toContain(`\`${n}\``);
      expect(help, n).toContain(`  ${n} `);
    }
  });
});
