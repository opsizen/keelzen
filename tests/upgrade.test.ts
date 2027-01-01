// npm run deploy:workers -- --name my-site --upgrade | --rollback, with the real wrangler against a stand-in for Cloudflare that runs the uploads.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudflareSim } from './cloudflare-sim.js';
import { makeEnv, run } from './helpers.js';
import { book, knows, NEW, selling, type On } from './new-data.js';
import { Browser, sendTo } from './people-client.js';
import { commands, fill, release, releases, root, state, visit } from './releases.js';
import { script, setUp, simDir } from './workers-sim.js';

const d = simDir();
let cloud: Awaited<ReturnType<typeof cloudflareSim>>;
let code: string;
beforeAll(async () => {
  cloud = await cloudflareSim(d.dir);
  code = await (await script('build-platform-worker.mjs')).bundlePlatformWorker();
});
afterAll(async () => {
  await cloud?.stop();
  for (const name of fs.readdirSync(d.dir)) if (fs.existsSync(path.join(d.dir, name, 'node_modules'))) fs.unlinkSync(path.join(d.dir, name, 'node_modules'));
  d.clean();
});

const tags = await releases();
const own = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version as string;
/** The program of this source as if it were another version; `change` breaks something in it. */
const program = (version: string, change = (text: string) => text) => change(code.replaceAll(`"${own}"`, `"${version}"`));

/** A checkout of a release that is built already: the source of today with another number. */
async function releaseFolder(version: string, worker = program(version)) {
  const dir = path.join(d.dir, `keelzen-${version}`);
  for (const name of ['src', 'scripts', 'wrangler.jsonc', 'package.json', 'CHANGELOG.md', '.gitignore']) fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
  const edit = (name: string, fn: (text: string) => string) => fs.writeFileSync(path.join(dir, name), fn(fs.readFileSync(path.join(dir, name), 'utf8')));
  edit('package.json', (t) => t.replace(`"version": "${own}"`, `"version": "${version}"`));
  // Whether the lines of the source are still under "Unreleased" or have their version already: they are older than this release.
  edit('CHANGELOG.md', (t) => t.replace('## Unreleased', `## ${own} — 2027-01-01`).replace(/^## /m, `## Unreleased\n\n- You wait for this.\n\n## ${version} — 2027-02-01\n\n- You can do more in ${version}: with a long explanation.\n\n## `));
  const git = async (...args: string[]) => { const r = await run('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false', ...args], dir); expect(r.status, r.out).toBe(0); };
  await git('init', '-q');
  await git('add', 'src', 'scripts', 'wrangler.jsonc', 'package.json', 'CHANGELOG.md', '.gitignore');
  await git('commit', '-qm', `version ${version}`);
  await git('tag', `v${version}`);
  const dist = path.join(dir, 'dist', 'workers');
  fs.cpSync(path.join(d.dir, 'assets'), path.join(dist, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dist, 'worker.js'), worker);
  const { sourceHash } = await import(new URL('../scripts/source-hash.mjs', import.meta.url).href);
  fs.writeFileSync(path.join(dist, '.source-hash'), sourceHash(dir));
  return dir;
}
const deploy = (dir: string, name: string, token: string, ...args: string[]) => run(process.execPath, ['scripts/deploy-workers.mjs', '--name', name, ...args], dir, { ...cloud.env, KEELZEN_TOKEN: token });
/** An installation with content. `more`: bindings that its owner added. */
async function site(name: string, version = own, more: any[] = [], worker = program(version)) {
  const w = await cloud.worker(name, worker, path.join(d.dir, 'assets'), more);
  const o = { token: await setUp(w.url) };
  const { reader } = await fill(w.url, o.token);
  const runs = async () => (await (await fetch(`${w.url}/_kz/health`, { headers: { authorization: `Bearer ${reader}` } })).json()).version;
  return Object.assign(o, w, { w, reader, runs, state: () => state(w.url, o.token, reader), up: (dir: string, ...args: string[]) => deploy(dir, name, reader, '--url', w.url, ...args) });
}

describe('npm run deploy:workers -- --upgrade', () => {
  it('takes two sites from the same folder to the new release, keeps what each has of its own, and takes one back', async () => {
    const dir = await releaseFolder('9.1.0');
    const kv = { type: 'kv_namespace', name: 'MINE', namespace_id: 'abc' }, text = { type: 'plain_text', name: 'KEELZEN_ANALYTICS', text: 'none' };
    const a = await site('site-a', own, [{ type: 'images', name: 'IMAGES' }, { type: 'send_email', name: 'EMAIL' }, kv, text]);
    const b = await site('site-b');
    const before = [await a.state(), await b.state()];

    const dry = await a.up(dir, '--upgrade', '--dry-run');
    expect(dry.status, dry.out).toBe(0);
    expect(dry.stdout).toContain('nothing was uploaded');
    expect(a.w.versions).toHaveLength(1);

    for (const s of [a, b]) {
      const r = await s.up(dir, '--upgrade');
      expect(r.status, r.out).toBe(0);
      for (const part of [`runs Keelzen ${own}.`, 'New in 9.1.0', '- You can do more in 9.1.0', `The way back to ${own} stays open`, 'runs Keelzen 9.1.0 now', 'the form on /contact']) expect(r.stdout).toContain(part);
      expect(r.stdout).not.toContain('You wait for this');
      expect(await s.runs()).toBe('9.1.0');
    }
    expect([await a.state(), await b.state()]).toEqual(before);
    expect(a.w.versions[1]!.bindings).toEqual(expect.arrayContaining(a.w.versions[0]!.bindings.map((x) => expect.objectContaining({ name: x.name, type: x.type }))));
    expect(a.w.versions[1]!.bindings).toEqual(expect.arrayContaining([kv, text]));
    expect(b.w.versions[1]!.bindings.map((x) => x.name).sort()).toEqual(['ASSETS', 'KEELZEN', 'KEELZEN_SETUP_KEY']); // without Images, as before
    expect(cloud.requests.filter((r) => /^(PUT|PATCH|DELETE)|domains|schedules|subdomain|routes/.test(r))).toEqual([]);
    expect((await run('git', ['status', '--porcelain', '--untracked-files=no'], dir)).stdout).toBe('');

    const again = await a.up(dir, '--upgrade');
    expect([again.status, a.w.versions.length], again.out).toEqual([0, 2]);
    expect(again.stdout).toContain('nothing to do');

    await visit(a.url, 'Kim New');
    const back = await a.up(dir, '--rollback');
    expect(back.status, back.out).toBe(0);
    expect(back.stdout).toContain(`runs Keelzen ${own} again`);
    expect([await a.runs(), await b.runs()]).toEqual([own, '9.1.0']);
    expect((await a.state()).leads.map((l: any) => l.fields.name).sort()).toEqual(['Kim New', 'Sam Before']);
    const twice = await a.up(dir, '--rollback');
    expect([twice.status, await a.runs()], twice.out).toEqual([1, own]);
    expect(twice.stderr).toContain('hold no upgrade');
  });

  it.each(tags)('%s comes back with --rollback after everything that is new was used', async (tag) => {
    const old = await release(tag);
    try {
      const version = tag.slice(1), name = `from-${version.replaceAll('.', '-')}`;
      const s = await site(name, version, [{ type: 'images', name: 'IMAGES' }], await old.worker());
      const up = await s.up(await releaseFolder(`9.6.${version.split('.').at(-1)}`), '--upgrade', '--email');
      expect(up.status, up.out).toBe(0);
      expect(up.stdout).toContain(`The way back to ${version} stays open`);
      const on: On = { url: s.url, token: s.token, cmd: commands(s.url, s.token), workers: true, kept: {}, selling: selling((paypal) => cloud.restart(name, paypal ? { KEELZEN_PAYPAL_URL: paypal } : {})) };
      for (const x of NEW) if (x.only?.(on) ?? true) await x.make(on);
      await on.cmd('publish', { message: 'All that is new' });
      await book(on, 'Ann New');
      // Who has a password needs no key any more, but the older release knows nothing else.
      if (!knows(tag, { since: '1.0.3' })) {
        expect(up.stdout).toContain('keep a key with the right admin');
        const boss = new Browser(sendTo(on.url));
        await boss.open();
        await boss.accept((await on.cmd('people.invite', { name: 'Kim Boss', email: 'kim@example.com', role: 'admin' })).link);
        for (const t of (await on.cmd('auth.tokens.list')).tokens) if (t.scopes.includes('admin')) expect(await boss.cmd('auth.tokens.revoke', { id: t.id })).toMatchObject({ ok: true });
        const refused = await s.up(path.join(d.dir, `keelzen-9.6.${version.split('.').at(-1)}`), '--rollback');
        expect([refused.status, await s.runs()], refused.out).toEqual([1, `9.6.${version.split('.').at(-1)}`]);
        expect(refused.stderr).toContain('Make a key with the right admin first');
        s.token = (await boss.cmd('auth.tokens.create', { name: 'admin', scopes: ['admin'] })).data.token;
      }
      const back = await s.up(path.join(d.dir, `keelzen-9.6.${version.split('.').at(-1)}`), '--rollback');
      expect(back.status, back.out).toBe(0);
      expect(back.stdout).toContain(`runs Keelzen ${version} again`);
      await book(on, 'Bo Old');
      expect((await s.state()).leads.map((l: any) => l.fields.name).sort()).toEqual(['Ann New', 'Bo Old', 'Sam Before']);
    } finally { old.clean(); }
  });

  it('puts the version before back when a check fails, and says so', async () => {
    const s = await site('site-c');
    const before = await s.state();
    const dir = await releaseFolder('9.2.0', program('9.2.0', (text) => text.replaceAll('"/_kz/lead"', '"/_kz/dael"')));
    const r = await s.up(dir, '--upgrade');
    expect(r.status, r.out).toBe(1);
    for (const part of ['Keelzen 9.2.0 does not work', 'page with a form', `Keelzen ${own} is back and works as before`]) expect(r.stdout).toContain(part);
    expect([await s.runs(), await s.state()]).toEqual([own, before]);
  });

  it('leaves a release up that closed the way back, and says that before and after', async () => {
    const s = await site('site-d');
    const closed = (text: string) => text.replace(/oldest:\s*[\w$]+/, 'oldest:"9.3.0"');
    const dir = await releaseFolder('9.3.0', program('9.3.0', closed));
    const schema = path.join(dir, 'src', 'core', 'db-schema.ts');
    fs.writeFileSync(schema, fs.readFileSync(schema, 'utf8').replace('{ up: siteV7 }', "{ up: siteV7, breaks: '9.3.0' }"));
    const { sourceHash } = await import(new URL('../scripts/source-hash.mjs', import.meta.url).href);
    fs.writeFileSync(path.join(dir, 'dist', 'workers', '.source-hash'), sourceHash(dir));
    const up = await s.up(dir, '--upgrade', '--allow-changes');
    expect(up.status, up.out).toBe(0);
    expect(up.stdout).toContain('There is no way back after this upgrade');
    const back = await s.up(dir, '--rollback');
    expect([back.status, await s.runs()], back.out).toEqual([1, '9.3.0']);
    expect(back.stderr).toContain(`there is no way back to ${own}: 9.3.0 changed the database`);
  });

  it('changes nothing for a source with changed files, an older release, a wrong key or no key', async () => {
    const s = await site('site-e', '9.9.0');
    const dir = await releaseFolder('9.4.0');
    const refused = async (part: string, r: Awaited<ReturnType<typeof run>>) => {
      expect([r.status, r.stderr.includes(part), r.stderr.includes('Nothing was changed.')], r.out).toEqual([1, true, true]);
      expect(s.w.versions).toHaveLength(1);
    };
    await refused('is older', await s.up(dir, '--upgrade'));
    await refused('does not know the key', await deploy(dir, 'site-e', `kz_${'x'.repeat(32)}`, '--url', s.url, '--upgrade'));
    await refused('set KEELZEN_TOKEN', await deploy(dir, 'site-e', '', '--url', s.url, '--upgrade'));
    await refused('no Worker "site-x"', await deploy(dir, 'site-x', s.reader, '--upgrade'));
    fs.appendFileSync(path.join(dir, 'src', 'core', 'css.ts'), '// mine\n');
    fs.writeFileSync(path.join(dir, 'src', 'mine.ts'), '');
    await refused('differ from the release: src/core/css.ts, src/mine.ts', await s.up(dir, '--upgrade'));
  });
});

describe('the parts of the upgrade', () => {
  it('compares versions by their numbers', async () => {
    const { compare } = await script('upgrade-workers.mjs');
    expect([compare('1.0.10', '1.0.9'), compare('1.2.0', '1.2.0'), compare('1.9.9', '2.0.0'), compare('1.2.0-rc.1', '1.2.0'), compare('1.2.0-rc.10', '1.2.0-rc.9')]).toEqual([1, 0, -1, -1, 1]);
  });

  it('knows a release from other checkouts', async () => {
    const { whyNotRelease } = await script('upgrade-workers.mjs');
    const dir = await releaseFolder('9.5.0');
    expect(whyNotRelease(dir, '9.5.0')).toBeUndefined();
    expect(whyNotRelease(dir, '9.6.0')).toContain('git checkout v9.6.0');
    expect(whyNotRelease(path.join(dir, 'src'), '9.5.0')).toContain('not a Git checkout');
  });

  it('reads the changes between two versions out of CHANGELOG.md', async () => {
    const { changesBetween } = await script('upgrade-workers.mjs');
    const log = '# Changelog\n\n## Unreleased\n\n- Not yet.\n\n## 1.2.0 — 2027-02-01\n\n- You can fly: far. And high.\n- You can swim.\n\n## 1.1.0 — 2027-01-01\n\n- You can walk.\n\n## 1.0.0 — 2026-12-23\n\n- All.\n';
    expect(changesBetween(log, '1.0.0', '1.2.0')).toEqual([{ version: '1.2.0', lines: ['You can fly', 'You can swim.'] }, { version: '1.1.0', lines: ['You can walk.'] }]);
    expect(changesBetween(log, '1.2.0', '1.2.0')).toEqual([]);
  });

  it('writes the choices of one site into a file of its own, and takes --no-images also from PowerShell', async () => {
    const { choice, settingsFile } = await script('email-binding.mjs');
    const dir = path.join(d.dir, 'keelzen-9.5.0');
    const settings = async (o: object) => JSON.parse(fs.readFileSync(await settingsFile(o, 'mine', path.join(dir, 'wrangler.jsonc')), 'utf8'));
    expect((await settings({})).images).toEqual({ binding: 'IMAGES' });
    const own = await settings({ images: false, email: true, keep: [{ type: 'secret_text', name: 'KEY' }, { type: 'images', name: 'IMAGES' }, { type: 'd1', name: 'DB' }] });
    expect([own.images, own.send_email, own.unsafe.bindings]).toEqual([undefined, [{ name: 'EMAIL' }], [{ name: 'DB', type: 'inherit' }]]);
    expect([choice('images', {}, {}), choice('images', { 'no-images': true }, {}), choice('images', {}, { npm_config_images: '' })]).toEqual([undefined, false, false]);
  });

  it('finds the address by itself: the domain of the Worker', async () => {
    const dir = path.join(d.dir, 'keelzen-9.5.0');
    const r = await deploy(dir, 'site-b', 'kz_x', '--upgrade');
    expect(r.stderr).toContain('https://site-b.test does not answer');
  });
});

describe('the version of an installation', () => {
  it('is told by /_kz/health and MCP for a key, and to nobody else', async () => {
    const env = await makeEnv();
    try {
      await env.ok('publish', { message: 'x' });
      const auth = { authorization: `Bearer ${env.token(['read'])}` };
      expect(await (await env.get('/_kz/health', 'demo.test', auth)).json()).toEqual({ ok: true, version: own, database: { oldest: expect.stringMatching(/^\d+\.\d+\.\d+$/) }, adminToken: false });
      env.token(['admin'], null);
      expect(await (await env.get('/_kz/health', 'demo.test', auth)).json()).toMatchObject({ adminToken: true });
      expect((await env.get('/_kz/health')).status).toBe(401);
      expect(await (await env.get('/healthz')).json()).toEqual({ ok: true });
      for (const at of ['/', '/_kz/health', '/_kz/agent/SKILL.md', '/admin/', '/robots.txt', '/llms.txt', '/nothing']) {
        const r = await env.get(at);
        expect([at, (await r.text()).includes(own), JSON.stringify([...r.headers]).includes(own)]).toEqual([at, false, false]);
      }
      expect((await env.ok('site.guide')).skill).toContain(`(v${own})`);
    } finally { env.close(); }
  });
});
