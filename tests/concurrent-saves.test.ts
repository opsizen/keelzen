// Two people save the same text: the later one never writes over a version that they did not read, whether the other save came
// through this server or from another process on the same database, like the CLI beside a server.
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeSqlite } from '../src/adapters/node/sqlite.js';
import { define, o, type SlowCtx } from '../src/commands/registry.js';
import { hero, makeEnv, type Env } from './helpers.js';

let env: Env;
let other: NodeSqlite | undefined;
afterEach(() => { other?.close(); other = undefined; env.close(); });

const site = () => env.platform.site('demo');

async function start() {
  let now = Date.parse('2027-01-31T08:00:00Z');
  env = await makeEnv({ now: () => new Date((now += 1000)) });
  await env.ok('types.set', { id: 'note', def: { name: 'Note', fields: [{ name: 'body', label: 'Text', type: 'richtext' }, { name: 'summary', label: 'Summary', type: 'text' }] } });
  await env.ok('entries.create', { id: 'n', type: 'note', title: 'First', fields: { body: '<p>First</p>', summary: 'First' } });
  await env.ok('pages.create', { id: 'about', slug: 'about', title: 'First' });
  await env.ok('sections.create', { id: 's', page: 'about', html: hero('s', 'First') });
  // Another process: a connection of its own, which reports a locked database at once instead of waiting for it.
  other = new NodeSqlite(path.join(env.dir, 'sites', 'demo', 'site.db'));
  other.exec('PRAGMA busy_timeout=0');
}

/** Runs `write` right after the next command has read this record, which is before it stores its change. */
function betweenReadAndWrite(record: 'entry' | 'page' | 'section', write: () => void): { error?: string; ran: boolean } {
  const s = site() as any;
  const read = s[record].bind(s);
  const seen: { error?: string; ran: boolean } = { ran: false };
  s[record] = (id: string) => {
    const value = read(id);
    delete s[record];
    seen.ran = true;
    try { write(); } catch (e) { seen.error = String((e as Error).message); }
    return value;
  };
  return seen;
}

const STAMP = '2027-02-01T00:00:00.000Z';
const theirs = {
  entry: () => other!.run("UPDATE entries SET title='Theirs', fields=?, updated_at=? WHERE id='n'", JSON.stringify({ body: '<p>Theirs</p>', summary: 'Theirs' }), STAMP),
  page: () => other!.run("UPDATE pages SET title='Theirs', updated_at=? WHERE id='about'", STAMP),
  section: () => other!.run("UPDATE sections SET html=?, updated_at=? WHERE id='s'", hero('s', 'Theirs'), STAMP),
};
const get = { entry: ['entries.get', 'n'], page: ['pages.get', 'about'], section: ['sections.get', 's'] } as const;
const guard = async (kind: keyof typeof get) => {
  const now = await env.ok(get[kind][0], { id: get[kind][1] });
  return kind === 'section' ? { ifVersion: now.version } : { ifUpdatedAt: now.updatedAt };
};

const saves = [
  ['entries.update', 'entry', { id: 'n', title: 'Mine' }, 'entry_changed'],
  ['pages.update', 'page', { id: 'about', title: 'Mine' }, 'page_changed'],
  ['sections.update', 'section', { id: 's', html: hero('s', 'Mine') }, 'section_changed'],
  ['sections.patch', 'section', { id: 's', ops: [{ op: 'setText', path: '0.0', text: 'Mine' }] }, 'section_changed'],
] as const;

describe('a save over a version that was not read', () => {
  it.each(saves)('%s is refused after an intervening write, and goes through with the version of that write', async (cmd, kind, input, code) => {
    await start();
    const known = await guard(kind);
    theirs[kind]();
    const before = await env.ok(get[kind][0], { id: get[kind][1] });
    expect((await env.run(cmd, { ...input, ...known })).error.code).toBe(code);
    expect(await env.ok(get[kind][0], { id: get[kind][1] })).toEqual(before);
    expect(JSON.stringify(before)).toContain('Theirs');

    await env.ok(cmd, { ...input, ...(await guard(kind)) });
    expect(JSON.stringify(await env.ok(get[kind][0], { id: get[kind][1] }))).toContain('Mine');
  });

  it.each(saves)('%s: another process cannot write between the check and the save', async (cmd, kind, input, code) => {
    await start();
    const known = await guard(kind);
    const between = betweenReadAndWrite(kind, theirs[kind]);
    await env.ok(cmd, { ...input, ...known });
    expect(between).toEqual({ ran: true, error: expect.stringMatching(/locked/) });
    // Its save comes after this one, and is then the version that the next one must know.
    theirs[kind]();
    expect((await env.run(cmd, { ...input, ...known })).error.code).toBe(code);
    expect(JSON.stringify(await env.ok(get[kind][0], { id: get[kind][1] }))).toContain('Theirs');
  });

  it('a change of one field or of the SEO never writes back the older rest of the record', async () => {
    await start();
    for (const [cmd, input] of [['entries.update', { id: 'n', fields: { summary: 'Mine' } }], ['seo.set', { entry: 'n', patch: { description: 'Mine' } }]] as const) {
      const between = betweenReadAndWrite('entry', theirs.entry);
      await env.ok(cmd, input);
      expect(between.error, cmd).toMatch(/locked/);
    }
  });

  it('the version of a section is that of its text, and every answer names it', async () => {
    await start();
    const first = await env.ok('sections.get', { id: 's' });
    const patched = await env.ok('sections.patch', { id: 's', ops: [{ op: 'setText', path: '0.0', text: 'Second' }], ifVersion: first.version });
    expect(patched.version).not.toBe(first.version);
    expect((await env.ok('sections.update', { id: 's', html: first.html, ifVersion: patched.version })).version).toBe(first.version);
  });

  it('site.update with the version of the settings is refused when somebody else saved since, and says who and when; without one it saves', async () => {
    await start();
    const as = (name: string) => ({ id: name, name, scopes: ['design' as const], site: 'demo', via: 'mcp' as const });
    const known = (await env.ok('site.get')).version;
    expect(known).toMatch(/^\S{8,}$/);
    await env.ok('site.update', { patch: { tagline: 'Theirs' } }, as('ann'));
    const at = site().db.get<{ at: string }>('SELECT at FROM revisions ORDER BY id DESC LIMIT 1')!.at;
    // What has a command of its own is no change of these settings, and hides nobody.
    await env.ok('theme.setCss', { css: '.x{color:red}' }, as('bob'));
    await env.ok('notifications.set', { provider: 'log' });

    const { ok, error } = await env.run('site.update', { patch: { tagline: 'Mine' }, ifVersion: known }, as('cy'));
    expect(ok).toBe(false);
    expect(error).toMatchObject({ code: 'settings_changed', field: 'ifVersion', data: { by: expect.stringContaining('ann'), at }, fix: expect.stringContaining('site.get') });
    expect(error.message).toContain('ann');
    const now = await env.ok('site.get');
    expect(now.settings.tagline).toBe('Theirs');

    const saved = await env.ok('site.update', { patch: { tagline: 'Mine' }, ifVersion: now.version }, as('cy'));
    expect(saved.version).not.toBe(now.version);
    expect((await env.ok('site.get')).version).toBe(saved.version);
    // As before: without a version the patch goes over what is there.
    await env.ok('site.update', { patch: { tagline: 'Theirs again' } }, as('ann'));
    expect((await env.ok('site.update', { patch: { currency: 'EUR' } })).settings).toMatchObject({ tagline: 'Theirs again', currency: 'EUR' });
  });

  it('a command that fails half way stores nothing', async () => {
    await start();
    expect((await env.run('sections.create', { id: 'lost', page: 'about', html: hero('lost', 'Lost'), position: 0 }, { id: 'c', name: 'c', scopes: ['content'], site: 'demo', via: 'mcp' })).ok).toBe(true);
    const s = site() as any;
    s.putPage = () => { delete s.putPage; throw new Error('disk full'); };
    expect((await env.run('sections.create', { id: 'half', page: 'about', html: hero('half', 'Half') })).ok).toBe(false);
    expect(site().section('half')).toBeUndefined();
  });

  it('nobody waits for a command that waits for another computer, and all that it stores is one step', async () => {
    await start();
    let answer!: () => void;
    const answered = new Promise<void>((done) => { answer = done; });
    define({
      name: 'test.slow', title: 'Slow', description: 'Slow', scope: 'content', write: true, slow: true, input: o({}),
      async run(ctx) {
        const { save, site } = ctx as SlowCtx, name = (page: string, title: string) => save(() => site.putPage('test', { ...site.page(page)!, title }));
        await name('about', 'Slow');
        await answered;
        await name('home', 'Slow');
      },
    });
    const slow = env.run('test.slow');
    // With the lock held this would never come back.
    await env.ok('sections.update', { id: 's', html: hero('s', 'Meanwhile') }, { id: 'ann', name: 'ann', scopes: ['admin'], site: null, via: 'mcp' });
    answer();
    expect(await slow).toMatchObject({ ok: true });
    expect([site().page('about')!.title, site().page('home')!.title]).toEqual(['Slow', 'Slow']);
    await env.ok('undo');
    expect([site().page('about')!.title, site().page('home')!.title]).not.toContain('Slow');
    expect(site().section('s')).toContain('Meanwhile');
    expect((await env.run('batch', { ops: [{ cmd: 'test.slow', input: {} }] })).error.code).toBe('batch_slow');
  });
});
