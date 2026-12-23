// Site databases on disk: closing one really closes the file, so its write-ahead log is gone and its folder can be deleted.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeSqlite } from '../src/adapters/node/sqlite.js';
import { createSite } from '../src/commands/site.js';
import { publish } from '../src/core/publish.js';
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

  it('closing twice is harmless', () => {
    const db = new NodeSqlite(path.join(tempDir(), 'a.db'));
    db.close();
    expect(() => db.close()).not.toThrow();
    expect(() => db.get('SELECT 1')).toThrow();
  });
});
