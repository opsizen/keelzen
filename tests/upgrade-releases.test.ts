// Data of every earlier release opens in this version, works there, and opens again in the release it came from: on Workers and on Node. So does
// data with everything that only this version can store (new-data.ts).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeSqlite } from '../src/adapters/node/sqlite.js';
import { OLDEST_RELEASE, migrate, oldestRelease } from '../src/core/db-schema.js';
import { VERSION } from '../src/core/platform.js';
import { mergePatch } from '../src/core/util.js';
import { cloudflareSim } from './cloudflare-sim.js';
import { freePort } from './helpers.js';
import { book, knows, NEW, OWNER, page, selling, type On } from './new-data.js';
import { commands, fill, release, releases, revisions, root, SETTINGS, state, visit } from './releases.js';
import { script, setUp, SETUP_KEY, simDir } from './workers-sim.js';

const cleaners: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleaners.splice(0).reverse()) await c(); });

const tags = await releases();
const sent = (s: any) => s.leads.map((l: any) => l.fields.name).sort();
/** What a publish would change, as "kind:id". */
const waiting = async (cmd: On['cmd']) => { const { added, changed, removed } = await cmd('publish.pending'); return [...added, ...changed, ...removed].map((r: any) => `${r.kind}:${r.id}`); };

type State = Awaited<ReturnType<typeof state>>;
/** Another release says the same. It may say more of the settings and of the changes, never less. */
function same(now: State, before: State): void {
  expect({ ...now, settings: 0, revisions: 0 }).toEqual({ ...before, settings: 0, revisions: 0 });
  expect(now.settings).toMatchObject(before.settings);
  expect(now.revisions).toEqual(expect.arrayContaining(before.revisions));
}
/** Publishes with the version of today: every change before it is still in the list. */
async function publish(cmd: On['cmd'], message: string): Promise<number> {
  const made = await revisions(cmd);
  const { snapshot } = await cmd('publish', { message });
  expect(await revisions(cmd)).toEqual(expect.arrayContaining(made));
  return snapshot;
}

/** The way of every site: filled by the old release, taken up, used, taken back, used, taken up again. `run` starts a program on the same data and returns its address. */
async function thereAndBack(run: (which: 'old' | 'new') => Promise<string>) {
  let url = await run('old');
  const token = await setUp(url);
  const { reader } = await fill(url, token);
  const before = await state(url, token, reader);
  expect(before.visitors[1]![2]).toContain('About us');
  expect(before.settings).toMatchObject(SETTINGS);

  url = await run('new');
  same(await state(url, token, reader), before);
  const cmd = commands(url, token);
  const { added, changed, removed } = await cmd('publish.pending');
  expect([added, changed.map((c: any) => c.id), removed]).toEqual([[], ['about-text'], []]); // the draft of before, and nothing that the upgrade changed
  await visit(url, 'Kim New');
  await cmd('pages.create', { slug: 'later', title: 'Later' });
  const patch = { tagline: 'By the new version', currency: 'EUR' }, settings = { ...before.settings, ...patch };
  await cmd('site.update', { patch });
  expect((await cmd('site.get')).settings).toMatchObject(settings);
  await publish(cmd, 'By the new version');

  url = await run('old');
  expect(await waiting(commands(url, token))).toEqual([]); // the older release reads all that this one published as its own draft
  const back = await state(url, token, reader);
  expect(sent(back)).toEqual(['Kim New', 'Sam Before']);
  expect(back.settings).toMatchObject(settings);
  expect(back.revisions).toEqual(expect.arrayContaining(before.revisions));
  expect(back.pages.map((p: any) => p.path)).toContain('/later');
  expect(back.visitors[1]![2]).toContain('About us, a draft');
  await visit(url, 'Lee Back');

  url = await run('new');
  const again = await state(url, token, reader);
  expect(sent(again)).toEqual(['Kim New', 'Lee Back', 'Sam Before']);
  same({ ...again, leads: [] }, { ...back, leads: [] });

  // An older release takes the slash at the end without a word, and leads "/about/" to "/about" all the same, which browsers keep for good. Here nobody may be led back from there.
  const older = commands(await run('old'), token);
  await older('site.update', { patch: { trailingSlash: true } });
  await older('publish', { force: true });
  url = await run('new');
  for (const at of ['/about', '/about/']) {
    const r = await fetch(url + at, { redirect: 'manual' });
    expect([r.status, /<a href="(\/about[^"]*)"/.exec(await r.text())?.[1]], at).toEqual([200, '/about/']);
  }
}
/** Right after a publish, in the version of today: neither list names anything. */
const nothingWaits = async (on: On) => expect([await waiting(on.cmd), (await on.cmd('revisions.list', { since: 'live' })).revisions]).toEqual([[], []]);

const lastRevision = async (on: On) => (await on.cmd('revisions.list', { limit: 1 })).revisions[0].id as number;
/** The admin key takes back every change after that revision, 50 commands at once. */
async function undoTo(on: On, revision: number): Promise<void> {
  const { revisions } = await on.cmd('revisions.list', { limit: 200 });
  expect(revisions.at(-1).id).toBeLessThanOrEqual(revision); // 1.0.0 lists no more than these
  const all = new Set(revisions.filter((r: any) => r.id > revision && r.actor === 'admin').map((r: any) => r.step)).size;
  for (let left = all; left > 0; left -= 50) expect((await on.cmd('undo', { steps: Math.min(left, 50) })).undone).toHaveLength(Math.min(left, 50));
}

/** Every record and every list can be read, and every page answers. */
async function allOf(on: On): Promise<void> {
  const { commands: list } = await (await fetch(`${on.url}/api/commands`, { headers: { authorization: `Bearer ${on.token}` } })).json() as { commands: { name: string; write: boolean; input: { required?: string[] } }[] };
  for (const c of list) if (!c.write && !c.input.required?.length && c.name !== 'deploy.cloudflare.preflight') await on.cmd(c.name);
  const all = (await on.cmd('pages.list')).pages, pages = all.filter((p: any) => p.path); // one in a language that is off has no address
  for (const p of all) await on.cmd('pages.get', { id: p.id });
  for (const p of pages) await on.cmd('preview.render', { path: p.path });
  for (const f of (await on.cmd('forms.list')).forms) await on.cmd('forms.get', { id: f.id });
  for (const s of (await on.cmd('sections.list')).sections) await on.cmd('sections.get', { id: s.id });
  for (const r of (await on.cmd('revisions.list', { limit: 200, withBodies: true })).revisions) await on.cmd('revisions.get', { id: r.id });
  for (const l of (await on.cmd('leads.list')).leads) await on.cmd('leads.get', { id: l.id });
  const { entries } = await on.cmd('entries.list', { type: 'article' });
  for (const at of [...pages, ...entries].filter((x: any) => x.status === 'published' && !x.notFound).map((x: any) => x.path)) await page(on, at);
  await page(on, '/nothing', 404);
}

/** The way of a site that uses all that is new: made and filled by the version of today, run by the older release `tag`, and back again. */
async function newDataThereAndBack(run: (which: 'old' | 'new', paypal?: string) => Promise<string>, workers: boolean, tag: string) {
  let patch = {}; // of the settings, all that was sent
  const at = async (which: 'old' | 'new', o: { token: string; kept: On['kept'] }): Promise<On> => {
    const url = await run(which), send = commands(url, o.token);
    return { ...o, url, workers, selling: selling((paypal) => run('new', paypal)), cmd: (name, input: any) => { if (name === 'site.update') patch = mergePatch(patch, input.patch); return send(name, input); } };
  };
  const settings = async () => (await on.cmd('site.get')).settings;
  const first = await run('new');
  const o = { token: await setUp(first, 'demo', OWNER), kept: {} };
  // Nobody published it yet: the older release says that too.
  expect((await fetch((await at('old', o)).url)).status).toBe(503);
  let on = await at('new', o);
  const { reader } = await fill(on.url, on.token);
  const things = NEW.filter((x) => x.only?.(on) ?? true);
  // The revision before the first thing that the older release does not know, or before those of the newest release: the tag of this version, once it is out, knows them all.
  let last = 0;
  for (const x of things) {
    if (!last && (!knows(tag, x) || x.since === things.at(-1)!.since)) last = await lastRevision(on);
    await x.make(on);
    if (x.atOnce) last = 0;
  }
  const live = await publish(on.cmd, 'All that is new');
  await nothingWaits(on);
  const [set, made] = [await settings(), await revisions(on.cmd)];
  expect(set).toMatchObject(mergePatch(SETTINGS, patch)); // what is read is what was written
  const untouched = Object.fromEntries(Object.entries(SETTINGS).filter(([k]) => !(k in patch)));
  await book(on, 'Ann New');
  const read = async () => Object.fromEntries(await Promise.all(things.map(async (x) => [x.what, await x.read(on)])));
  const before = await read();
  await on.cmd('pages.create', { slug: 'draft', title: 'Not published', status: 'draft' });
  // Without the last visit, to the 404 page, and without the settings and changes that only this version knows: the older release has its own there.
  const seen = async () => { const { settings: _, revisions: __, ...s } = await state(on.url, on.token, reader); return { ...s, visitors: s.visitors.slice(0, -1) }; };
  const was = await seen();

  on = await at('old', o);
  expect(await waiting(on.cmd)).toEqual([]);
  await allOf(on);
  expect(await seen()).toEqual(was);
  expect(await settings()).toMatchObject(untouched);
  await book(on, 'Bo Old');
  await visit(on.url, 'Cy Old');
  for (const x of things) if (knows(tag, x)) expect(await x.read(on), x.what).toEqual(before[x.what]); else await x.older?.(on);
  await on.cmd('pages.update', { id: was.pages.find((p: any) => p.path === '/contact')!.id, title: 'Write to us' });
  await on.cmd('site.update', { patch: { tagline: 'By the older release' } });
  await on.cmd('publish', { message: 'By the older release' });
  await allOf(on);
  await undoTo(on, last);
  await on.cmd('history.restore', { snapshot: live });
  await on.cmd('publish', { message: 'Back to all that is new' });
  await allOf(on);

  on = await at('new', o);
  expect(await read()).toEqual(before);
  expect(await settings()).toEqual(set);
  expect(await revisions(on.cmd)).toEqual(expect.arrayContaining(made));
  await allOf(on);
  await nothingWaits(on);
  expect(sent(await seen())).toEqual(['Ann New', 'Bo Old', 'Cy Old', 'Sam Before']);

  // Also what the older release saved and this one published.
  on = await at('old', o);
  await on.cmd('types.set', { id: 'team', def: { name: 'The team', fields: [] } });
  on = await at('new', o);
  await on.cmd('publish', { message: 'Saved by the older release' });
  on = await at('old', o);
  expect(await waiting(on.cmd)).toEqual([]);
}

it('knows the earlier releases on the git host, where nobody would see that none was tested', () => {
  if (process.env.CI) expect(tags).not.toEqual([]);
});

/** Starts the release and the version of today in turn on the same data: as a Worker, or as a program on Node. */
const RUN = {
  async Workers(tag: string) {
    const [old, d] = [await release(tag), simDir()];
    const cloud = await cloudflareSim(d.dir);
    cleaners.push(d.clean, old.clean, cloud.stop);
    const w = await cloud.worker('my-site', await old.worker(), path.join(d.dir, 'assets'), [{ type: 'images', name: 'IMAGES' }, { type: 'send_email', name: 'EMAIL' }]);
    const code = { old: w.versions[0]!.code, new: await (await script('build-platform-worker.mjs')).bundlePlatformWorker() };
    return async (which: 'old' | 'new', paypal?: string) => {
      w.versions[0]!.code = code[which];
      await cloud.restart('my-site', paypal ? { KEELZEN_PAYPAL_URL: paypal } : {});
      return w.url;
    };
  },
  async Node(tag: string) {
    const [old, d, port] = [await release(tag), simDir(), await freePort()]; // one address, which the access of an app is bound to
    let stop = async () => {};
    cleaners.push(d.clean, old.clean, () => stop());
    return async (which: 'old' | 'new', paypal?: string) => {
      await stop();
      const child = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/entry/cli.ts', 'serve', '--port', String(port)], {
        cwd: which === 'old' ? old.dir : root, env: { ...process.env, KEELZEN_DATA: path.join(d.dir, 'node'), KEELZEN_SETUP_KEY: SETUP_KEY, ...(paypal ? { KEELZEN_PAYPAL_URL: paypal } : {}) }, stdio: ['ignore', 'ignore', 'inherit'],
      });
      const ended = new Promise((done) => child.once('exit', done));
      stop = async () => { child.kill(); await ended; };
      const url = `http://127.0.0.1:${port}`;
      for (let i = 0; i < 300; i++) {
        if (await fetch(`${url}/healthz`).then((r) => r.ok, () => false)) return url;
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error(`${which} did not start`);
    };
  },
};

describe.each(tags)('data of %s', (tag) => {
  it.each(['Workers', 'Node'] as const)('goes up and back on %s', async (where) => thereAndBack(await RUN[where](tag)));
  it.each(['Workers', 'Node'] as const)('and back with all that is new today, on %s', async (where) => newDataThereAndBack(await RUN[where](tag), where === 'Workers', tag));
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
