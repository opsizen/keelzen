// Two people save the same text: the later one never writes over a version that they did not read, whether the other save came
// through this server or from another process on the same database, like the CLI beside a server.
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeSqlite } from '../src/adapters/node/sqlite.js';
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

  it('a command that fails half way stores nothing', async () => {
    await start();
    expect((await env.run('sections.create', { id: 'lost', page: 'about', html: hero('lost', 'Lost'), position: 0 }, { id: 'c', name: 'c', scopes: ['content'], site: 'demo', via: 'mcp' })).ok).toBe(true);
    const s = site() as any;
    s.putPage = () => { delete s.putPage; throw new Error('disk full'); };
    expect((await env.run('sections.create', { id: 'half', page: 'about', html: hero('half', 'Half') })).ok).toBe(false);
    expect(site().section('half')).toBeUndefined();
  });
});
