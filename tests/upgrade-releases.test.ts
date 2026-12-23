// Data of every earlier release opens in this version, works there, and opens again in the release it came from: on Workers and on Node.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeSqlite } from '../src/adapters/node/sqlite.js';
import { OLDEST_RELEASE, migrate, oldestRelease } from '../src/core/db-schema.js';
import { VERSION } from '../src/core/platform.js';
import { cloudflareSim } from './cloudflare-sim.js';
import { freePort } from './helpers.js';
import { commands, fill, release, releases, root, state, visit } from './releases.js';
import { script, setUp, SETUP_KEY, simDir } from './workers-sim.js';

const cleaners: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleaners.splice(0).reverse()) await c(); });

const tags = await releases();
const sent = (s: any) => s.leads.map((l: any) => l.fields.name).sort();

/** The way of every site: filled by the old release, taken up, used, taken back, used, taken up again. `run` starts a program on the same data and returns its address. */
async function thereAndBack(run: (which: 'old' | 'new') => Promise<string>) {
  let url = await run('old');
  const token = await setUp(url);
  const { reader } = await fill(url, token);
  const before = await state(url, token, reader);
  expect(before.visitors[1]![2]).toContain('About us');

  url = await run('new');
  expect(await state(url, token, reader)).toEqual(before);
  const { added, changed, removed } = await commands(url, token)('publish.pending');
  expect([added, changed.map((c: any) => c.id), removed]).toEqual([[], ['about-text'], []]); // the draft of before, and nothing that the upgrade changed
  await visit(url, 'Kim New');
  await commands(url, token)('pages.create', { slug: 'later', title: 'Later' });
  await commands(url, token)('publish', { message: 'By the new version' });

  url = await run('old');
  const back = await state(url, token, reader);
  expect(sent(back)).toEqual(['Kim New', 'Sam Before']);
  expect(back.pages.map((p: any) => p.path)).toContain('/later');
  expect(back.visitors[1]![2]).toContain('About us, a draft');
  await visit(url, 'Lee Back');

  url = await run('new');
  const again = await state(url, token, reader);
  expect(sent(again)).toEqual(['Kim New', 'Lee Back', 'Sam Before']);
  expect({ ...again, leads: 0 }).toEqual({ ...back, leads: 0 });
}

it('knows the earlier releases on the git host, where nobody would see that none was tested', () => {
  if (process.env.CI) expect(tags).not.toEqual([]);
});

describe.each(tags)('data of %s', (tag) => {
  it('goes up and back on Workers', async () => {
    const [old, d] = [await release(tag), simDir()];
    const cloud = await cloudflareSim(d.dir);
    cleaners.push(d.clean, old.clean, cloud.stop);
    const w = await cloud.worker('my-site', await old.worker(), path.join(d.dir, 'assets'), [{ type: 'images', name: 'IMAGES' }]);
    const code = { old: w.versions[0]!.code, new: await (await script('build-platform-worker.mjs')).bundlePlatformWorker() };
    await thereAndBack(async (which) => { w.versions[0]!.code = code[which]; await cloud.show('my-site', w.versions[0]!.id); return w.url; });
  });

  it('goes up and back on Node', async () => {
    const [old, d] = [await release(tag), simDir()];
    let stop = async () => {};
    cleaners.push(d.clean, old.clean, () => stop());
    await thereAndBack(async (which) => {
      await stop();
      const port = await freePort();
      const child = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/entry/cli.ts', 'serve', '--port', String(port)], {
        cwd: which === 'old' ? old.dir : root, env: { ...process.env, KEELZEN_DATA: path.join(d.dir, 'node'), KEELZEN_SETUP_KEY: SETUP_KEY }, stdio: ['ignore', 'ignore', 'inherit'],
      });
      const ended = new Promise((done) => child.once('exit', done));
      stop = async () => { child.kill(); await ended; };
      const url = `http://127.0.0.1:${port}`;
      for (let i = 0; i < 300; i++) {
        if (await fetch(`${url}/healthz`).then((r) => r.ok, () => false)) return url;
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error(`${which} did not start`);
    });
  });
});

describe('the steps of the database', () => {
  const marks = (db: NodeSqlite) => Object.fromEntries(db.all<{ key: string; value: string }>("SELECT key, value FROM meta WHERE key LIKE 'schema%'").map((r) => [r.key, Number(r.value)]));
  const add = (name: string, breaks?: string) => ({ up: `CREATE TABLE ${name}(id INTEGER)`, ...(breaks ? { breaks } : {}) });

  it('are not done again when a site comes back from an older release', () => {
    const db = new NodeSqlite(':memory:');
    migrate(db, [add('a')], 1);
    migrate(db, [add('a'), add('b')], 1);
    expect(marks(db)).toEqual({ schema_steps: 2, schema_version: 1 });
    migrate(db, [add('a')], 1); // the older program: its number is that of schema_version
    migrate(db, [add('a'), add('b'), add('c')], 1); // CREATE TABLE b would fail a second time
    expect(marks(db)).toEqual({ schema_steps: 3, schema_version: 1 });
  });

  it('say when no older release can use the database, and that one refuses it', () => {
    const db = new NodeSqlite(':memory:');
    const steps = [add('a'), add('b', '1.2.0'), add('c')];
    migrate(db, steps, 1);
    expect(marks(db)).toEqual({ schema_steps: 3, schema_version: 2 });
    expect(() => migrate(db, [add('a')], 1)).toThrow('newer than this Keelzen');
    migrate(db, steps.slice(0, 2), 1);
    expect([oldestRelease(steps), oldestRelease(steps, [add('d', '1.10.0')]), oldestRelease([add('a')])]).toEqual(['1.2.0', '1.10.0', '1.0.0']);
  });

  it('are done all or not at all', () => {
    const db = new NodeSqlite(':memory:');
    migrate(db, [add('a')], 1);
    expect(() => migrate(db, [add('a'), add('b'), { up: 'NOT SQL' }], 1)).toThrow();
    expect(marks(db)).toEqual({ schema_steps: 1, schema_version: 1 });
    migrate(db, [add('a'), add('b')], 1);
  });

  it('leave the way back to the first release open; a step that closes it needs a line in CHANGELOG.md', () => {
    if (OLDEST_RELEASE !== '1.0.0') expect(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')).toContain(`before ${OLDEST_RELEASE}`);
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });
});
