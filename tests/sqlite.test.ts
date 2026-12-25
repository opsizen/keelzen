// Site databases on disk: closing one really closes the file, so its write-ahead log is gone and its folder can be deleted.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeSqlite } from '../src/adapters/node/sqlite.js';
import { createSite } from '../src/commands/site.js';
import { publish } from '../src/core/publish.js';
import { TableWrites } from '../src/core/table-writes.js';
import { startServer } from '../src/entry/node.js';
import { makeEnv } from './helpers.js';

const cleaners: (() => void)[] = [];
afterEach(() => { for (const c of cleaners.splice(0).reverse()) c(); });
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keelzen-sqlite-'));
  cleaners.push(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a failed test may leave a file open */ } });
  return dir;
};
const logs = (dir: string) => fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('-wal')).sort();

describe('site databases on disk', () => {
  it('a closed site leaves no write-ahead log and its folder can be deleted', async () => {
    const env = await makeEnv();
    cleaners.push(env.close);
    const dir = path.join(env.dir, 'sites', 'demo');
    expect(logs(dir)).toEqual(['site.db-wal']);
    env.platform.close('demo');
    expect(logs(dir)).toEqual([]);
    fs.rmSync(dir, { recursive: true });
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('site.delete removes the folder of a site that is in use', async () => {
    const env = await makeEnv();
    cleaners.push(env.close);
    await env.ok('publish', {});
    expect((await env.get('/')).status).toBe(200);
    expect(await env.ok('site.delete', { slug: 'demo', confirm: 'demo' })).toEqual({ deleted: 'demo' });
    expect(fs.existsSync(path.join(env.dir, 'sites', 'demo'))).toBe(false);
  });

  it('a clean stop of the server leaves no write-ahead log', async () => {
    const dataDir = tempDir();
    const s = await startServer({ port: 0, dataDir, images: 'none', quiet: true });
    publish(createSite(s.platform, 'test', { slug: 'demo', name: 'Demo' }), 'test', 'First publish');
    expect((await fetch(`http://127.0.0.1:${(s.server.address() as net.AddressInfo).port}/`)).status).toBe(200);
    expect(logs(dataDir)).toEqual(['instance.db-wal', path.join('sites', 'demo', 'site.db-wal')]);
    await s.close();
    expect(logs(dataDir)).toEqual([]);
  });

  it('tell of each table whether it is as it was, also after a change that was taken back or that somebody else made', () => {
    const file = path.join(tempDir(), 'a.db'), db = new NodeSqlite(file);
    cleaners.push(() => db.close());
    db.exec('CREATE TABLE a(x INTEGER PRIMARY KEY, y); CREATE TABLE b(x); INSERT INTO a VALUES(1, 1)');
    const beside = new NodeSqlite(file);
    cleaners.push(() => beside.close());
    /** Which of the tables have another version after it, and none that they ever had. */
    const seen = { a: new Set([db.version('a')]), b: new Set([db.version('b')]) };
    const changes = (work: () => unknown) => {
      const was = { a: db.version('a'), b: db.version('b') }, both = db.version('a', 'b');
      work();
      const other = (['a', 'b'] as const).filter((t) => db.version(t) !== was[t]);
      for (const t of other) { expect(seen[t].has(db.version(t))).toBe(false); seen[t].add(db.version(t)); }
      expect(db.version('a', 'b') !== both).toBe(other.length > 0);
      return other.join();
    };
    expect(changes(() => db.all('SELECT * FROM a, b'))).toBe('');
    expect(changes(() => db.run('INSERT INTO b VALUES(1)'))).toBe('b');
    expect(changes(() => db.run('UPDATE a SET y=2 WHERE x=1'))).toBe('a');
    expect(changes(() => db.get('INSERT INTO a VALUES(2, 1) ON CONFLICT DO UPDATE SET y=3 RETURNING y'))).toBe('a');
    expect(changes(() => db.all('DELETE FROM b RETURNING x'))).toBe('b');
    expect(changes(() => db.exec('DELETE FROM b'))).toBe('a,b');
    expect(changes(() => { try { db.transaction(() => { expect(changes(() => db.run('DELETE FROM a'))).toBe('a'); throw new Error('no'); }); } catch { /* as it should */ } })).toBe('');
    expect(db.get('SELECT COUNT(*) AS n FROM a')).toEqual({ n: 2 });
    expect(changes(() => db.run('DELETE FROM a WHERE x=2'))).toBe('a');
    expect(changes(() => db.transaction(() => { try { db.transaction(() => { db.run('INSERT INTO b VALUES(2)'); throw new Error('no'); }); } catch { /* its rows stay with the others */ } }))).toBe('b');
    expect(changes(() => beside.run('INSERT INTO b VALUES(3)'))).toBe('a,b');
  });

  it.each([
    ['insert into a values(1)', 'a'], ['INSERT OR IGNORE INTO "a"(x) VALUES(1)', 'a'], ['REPLACE INTO [a] VALUES(1)', 'a'], ['  UPDATE OR ROLLBACK `a` SET x=1', 'a'], ['DELETE\nFROM a', 'a'],
    ['WITH t AS (SELECT 1) INSERT INTO a SELECT * FROM t', 'a,b'], ['DROP TABLE a', 'a,b'], ['CREATE TABLE c(x)', 'a,b'],
  ])('know the table that a statement writes, or take it for all: %s', (sql, tables) => {
    const writes = new TableWrites(), was = [writes.of(['a']), writes.of(['b'])];
    writes.note(sql);
    expect(['a', 'b'].filter((t, i) => writes.of([t]) !== was[i]).join()).toBe(tables);
  });

  it('closing twice is harmless', () => {
    const db = new NodeSqlite(path.join(tempDir(), 'a.db'));
    db.close();
    expect(() => db.close()).not.toThrow();
    expect(() => db.get('SELECT 1')).toThrow();
  });
});
