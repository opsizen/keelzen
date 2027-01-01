// Data of every earlier release opens in this version, works there, and opens again in the release it came from: on Workers here, and on Node in
// upgrade-releases-node.test.ts. So does data with everything that only this version can store (new-data.ts).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeSqlite } from '../src/adapters/node/sqlite.js';
import { OLDEST_RELEASE, migrate, oldestRelease } from '../src/core/db-schema.js';
import { VERSION } from '../src/core/platform.js';
import { releases, root } from './releases.js';
import { clean, newDataThereAndBack, RUN, thereAndBack } from './there-and-back.js';

afterEach(clean);

const tags = await releases();

it('knows the earlier releases on the git host, where nobody would see that none was tested', () => {
  if (process.env.CI) expect(tags).not.toEqual([]);
});

describe.each(tags)('data of %s', (tag) => {
  it('goes up and back on Workers', async () => thereAndBack(await RUN.Workers(tag)));
  it('and back with all that is new today, on Workers', async () => newDataThereAndBack(await RUN.Workers(tag), true, tag));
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
