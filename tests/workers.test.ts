// Parts of the Workers adapter that need no Workers runtime, and the same promises on Node.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startServer } from '../src/entry/node.js';
import { WorkersFetcher } from '../src/adapters/workers/fetch.js';
import { ObjectSqlite } from '../src/adapters/workers/sqlite.js';
import { NodeSqlite } from '../src/adapters/node/sqlite.js';
import { SITE_SCHEMA_VERSION } from '../src/core/db-schema.js';
import { Instance } from '../src/core/instance.js';
import { Site } from '../src/core/site.js';
import { listCommands } from '../src/commands/index.js';
import { makeEnv, type Env } from './helpers.js';
import { ADMIN_HTML, script } from './workers-sim.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

describe('one database for instance and site', () => {
  const tables = (db: NodeSqlite) => db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((r) => r.name);

  it('prefixed instance tables live next to the site tables without mixing', () => {
    const db = new NodeSqlite(':memory:');
    const inst = new Instance(db, undefined, 'inst_');
    inst.addSite('demo', 'Demo');
    const site = new Site('demo', db);
    site.init({ name: 'Demo' });
    inst.journal('a', 'cli', 'instance.command', '{}', true);
    site.journal('a', 'cli', 'site.command', '{}', true);
    const { token } = inst.createToken('admin', ['admin'], null);
    expect(inst.verify(token)?.name).toBe('admin');
    expect(db.all<{ command: string }>('SELECT command FROM journal').map((r) => r.command)).toEqual(['site.command']);
    expect(db.all<{ command: string }>('SELECT command FROM inst_journal').map((r) => r.command)).toEqual(['instance.command']);
    expect([db.get('SELECT value FROM meta WHERE key=?', 'schema_steps'), db.get('SELECT value FROM inst_meta WHERE key=?', 'schema_steps')]).toMatchObject([{ value: String(SITE_SCHEMA_VERSION) }, { value: '4' }]);
    db.close();
  });

  it('the names on Node have no prefix', () => {
    const db = new NodeSqlite(':memory:');
    new Instance(db);
    expect(tables(db)).toEqual(['domains', 'journal', 'meta', 'oauth_clients', 'oauth_codes', 'oauth_grants', 'oauth_tokens', 'people', 'rate_limits', 'sessions', 'sites', 'tokens']);
    db.close();
  });
});

describe('Node keeps what Workers cannot do', () => {
  it('holds several sites and lists the Cloudflare deploy commands', async () => {
    env = await makeEnv();
    await env.ok('site.create', { slug: 'second', name: 'Second' });
    await env.ok('site.create', { slug: 'third', name: 'Third' });
    expect(env.platform.instance.sites().map((s) => s.slug)).toEqual(['demo', 'second', 'third']);
    expect(listCommands().map((c) => c.name)).toEqual(expect.arrayContaining(['deploy.cloudflare.get', 'deploy.cloudflare.publish', 'leads.pull']));
  });

  it.each([['with the practice PayPal', true], ['without it, and says what is left out', false]])('passes the same smoke test on a Node server, %s', async (_, practice) => {
    const paypal = practice ? await (await script('paypal-practice.mjs')).startPractice() : undefined, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keelzen-smoke-'));
    const s = await startServer({ port: 0, host: '127.0.0.1', dataDir: dir, images: 'none', quiet: true, setupKey: 'node-key', paypalUrl: paypal?.url });
    try {
      s.platform.ports.assets.admin = async (p) => (p === 'index.html' ? new TextEncoder().encode(ADMIN_HTML) : p === 'assets/index-test.js' ? new TextEncoder().encode('1') : null);
      if (!s.server.listening) await new Promise<void>((r) => s.server.once('listening', () => r()));
      const { port } = s.server.address() as { port: number };
      const url = `http://127.0.0.1:${port}`;
      const smoke = await script('smoke.mjs');
      const lines: string[] = [];
      await smoke.runSmoke(url, { setupKey: 'node-key', log: (l: string) => lines.push(l) });
      expect(lines.map((l) => /^ok {3}(.+) \(\d+ ms\)$/.exec(l)?.[1] ?? /^left out: [^(]+(?= \()/.exec(l)?.[0])).toEqual([
        'first-run setup', 'connect to /mcp', 'list the tools', 'read the guide', 'make four pages with a menu, colors and a form', 'publish', 'read the four live pages',
        'post the form and find the lead', 'upload a picture and show it on a published page', 'edit, publish and see the change without a restart',
        'add a page to the published site', 'set up a blog, write three articles and read the feed', 'edit an article and publish it', 'roll back the article',
        'undo an edit and keep another one', practice ? 'sell a file and download it' : 'left out: sell a file and download it', '/admin/ serves the built admin', 'sign in to the admin by its requests, without a browser',
        'publish in the admin by its requests, without a browser', 'roll back to the first version',
      ]);
      for (const at of ['/', '/services', '/about', '/smoke-page']) expect((await fetch(url + at)).status, at).toBe(200);
      await expect(smoke.runSmoke(url, { setupKey: 'node-key', log: () => undefined })).rejects.toThrow('already set up');
    } finally {
      await s.close();
      await paypal?.stop();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may hold files briefly */ }
    }
  });

  it('the setup page fills in the key from the address and escapes it', async () => {
    env = await makeEnv({ site: false });
    env.platform.opts.setupKey = 'secret';
    expect(await (await env.get('/_kz/setup?key=abc%22%3E%3Cb%3E')).text()).toContain('type="password" required value="abc&quot;&gt;&lt;b&gt;"');
  });
});

describe('retries that nobody waits for', () => {
  it('a retry that comes due after notifications were turned off is dropped, not asked for again', async () => {
    env = await makeEnv();
    await env.ok('forms.set', { id: 'contact', fields: [{ name: 'name', label: 'Name', required: true }] });
    await env.ok('publish', {});
    const db = env.platform.site('demo').db;
    db.run("INSERT INTO leads(id, form_id, fields, locale, created_at, notify_error, notify_attempts, notify_next_at) VALUES('lead_1','contact','{}','en','2027-01-01T00:00:00.000Z','HTTP 503',1,'2027-01-01T00:01:00.000Z')");
    expect(await env.platform.notifier.deliver('demo', 'lead_1')).toBe('off');
    expect(db.get('SELECT notify_next_at, notify_error, notify_attempts FROM leads')).toMatchObject({ notify_next_at: null, notify_error: 'HTTP 503', notify_attempts: 1 });
  });
});

describe('Workers fetcher', () => {
  const fetcher = (answer: (url: string, init: RequestInit) => Response) => {
    const calls: { url: string; init: RequestInit }[] = [];
    return { calls, f: new WorkersFetcher((async (url: string, init: RequestInit) => { calls.push({ url, init }); return answer(url, init); }) as unknown as typeof fetch) };
  };
  const to = (location: string, status = 302) => new Response(null, { status, headers: { location } });

  it('follows public redirects by hand and turns a redirected POST into a GET', async () => {
    const { f, calls } = fetcher((url) => (url === 'https://a.example.com/x' ? to('/y') : new Response('hello')));
    const r = await f.safeFetch('https://a.example.com/x', { method: 'POST', body: 'data' });
    expect(new TextDecoder().decode(r.body)).toBe('hello');
    expect(r.url).toBe('https://a.example.com/y');
    expect(calls.map((c) => [c.init.method, c.init.redirect, c.init.body])).toEqual([['POST', 'manual', 'data'], ['GET', 'manual', undefined]]);
  });

  it('checks every hop: a redirect to a private address is never fetched', async () => {
    const { f, calls } = fetcher(() => to('http://169.254.169.254/latest/meta-data'));
    await expect(f.safeFetch('https://a.example.com/x')).rejects.toMatchObject({ code: 'url_forbidden' });
    expect(calls.length).toBe(1);
    await expect(f.safeFetch('http://localhost/')).rejects.toMatchObject({ code: 'url_forbidden' });
    expect(calls.length).toBe(1);
  });

  it('gives a sign-in to no other website that a redirect leads to', async () => {
    const { f, calls } = fetcher((url) => (url.endsWith('/x') ? to('/y') : url.endsWith('/y') ? to('https://b.example.net/z') : new Response('hello')));
    await f.safeFetch('https://a.example.com/x', { headers: { authorization: 'Basic eA==', 'x-a': '1' } });
    expect(calls.map((c) => [new Headers(c.init.headers).get('authorization'), new Headers(c.init.headers).get('x-a')])).toEqual([['Basic eA==', '1'], ['Basic eA==', '1'], [null, '1']]);
  });

  it('stops endless redirects and answers above the byte cap', async () => {
    await expect(fetcher(() => to('/again')).f.safeFetch('https://a.example.com/')).rejects.toMatchObject({ code: 'fetch_failed' });
    await expect(fetcher(() => new Response('x'.repeat(2000))).f.safeFetch('https://a.example.com/', { maxBytes: 1000 })).rejects.toMatchObject({ code: 'too_large' });
  });
});

describe('Workers storage and size limits', () => {
  it('a record above the storage limit gives an error with a fix', () => {
    const db = new ObjectSqlite({ sql: { exec: () => { throw new Error('string or blob too big: SQLITE_TOOBIG'); } } } as never);
    expect(() => db.run('INSERT INTO t VALUES(?)', 'x')).toThrow(expect.objectContaining({ code: 'too_large' }));
  });

  it('the build accepts the Worker as it is and fails above 3 MB compressed', async () => {
    const { bundlePlatformWorker, checkWorkerSize } = await script('build-platform-worker.mjs');
    const size = checkWorkerSize(await bundlePlatformWorker());
    expect(size.gzip).toBeGreaterThan(100_000);
    expect(size.line).toMatch(/\d+ KB compressed/);
    expect(() => checkWorkerSize(crypto.randomBytes(3_100_000))).toThrow('too big for the Workers Free plan');
  });
});
