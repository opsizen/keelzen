// Scripts that belong to a site: who may touch one, over every way in; where they load; and what undo, rollback, restore and export do.
import { afterEach, describe, expect, it } from 'vitest';
import { getCommand, listCommands } from '../src/commands/index.js';
import { createSite } from '../src/commands/site.js';
import { KzError } from '../src/core/errors.js';
import { SCOPES, type Actor, type Scope } from '../src/core/instance.js';
import { definedElements, scriptWarnings } from '../src/core/scripts.js';
import { jsFault } from '../src/adapters/node/js-fault.js';
import { restoreDraft } from '../src/core/publish.js';
import { settle } from '../src/core/undo.js';
import { exportSite } from '../src/export/static.js';
import { chrome, inPage, launch, listen } from './browser.js';
import { ADMIN, hero, makeEnv, UNDO_V9, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const LOWER = SCOPES.filter((s) => s !== 'admin');
const actor = (scope: Scope, more: Partial<Actor> = {}): Actor => ({ id: `tok_${scope}`, name: scope, scopes: [scope], site: 'demo', via: 'mcp', ...more });
const code = (name: string, mark = 'one') => `customElements.define('${name}', class extends HTMLElement { connectedCallback() { this.dataset.mark = '${mark}'; } });`;
const setLogo = (mark?: string) => env!.ok('scripts.set', { id: 'logo', code: code('my-logo', mark) });
const home = (extra: string) => env!.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Fresh bread', extra) });
const loaded = (html: string) => [...html.matchAll(/<script src="(\/_kz\/site\/[^"]+)" defer><\/script>/g)].map((m) => m[1]!.replace(/&amp;/g, '&'));
const live = async (path = '/') => loaded(await (await env!.get(path)).text());
const draft = async (path = '/') => loaded((await env!.ok('preview.render', { path, full: true })).html);
const ids = async () => (await env!.ok('scripts.list')).scripts.map((s: any) => s.id);
const lastOf = async (entity: string) => (await env!.ok('revisions.list', { entity })).revisions[0].id as number;

describe('who may touch a script', () => {
  it('only admin can set, read and delete one, also inside a batch', async () => {
    env = await makeEnv();
    await setLogo();
    for (const scope of LOWER) for (const [cmd, input] of [['scripts.set', { id: 'logo', code: 'x()' }], ['scripts.set', { id: 'other', code: 'x()' }], ['scripts.get', { id: 'logo' }], ['scripts.delete', { id: 'logo' }]] as const) {
      expect((await env.run(cmd, input, actor(scope))).error?.code, `${cmd} ${scope}`).toBe('forbidden');
      expect((await env.run('batch', { ops: [{ cmd, input }] }, actor(scope))).error?.code, `batch ${cmd} ${scope}`).toBe('forbidden');
      // An app that somebody connected never has admin.
      expect((await env.run(cmd, input, actor(scope, { app: 'Chat' }))).error?.fix).toContain('never');
    }
    expect((await env.ok('scripts.get', { id: 'logo' })).code).toBe(code('my-logo'));
    expect(await ids()).toEqual(['logo']);
  });

  it('the same over HTTP and MCP, with real keys', async () => {
    env = await makeEnv();
    await setLogo();
    for (const scope of LOWER) {
      const headers = { host: 'demo.test', authorization: `Bearer ${env.token([scope])}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
      for (const [cmd, input] of [['scripts.set', { id: 'logo', code: 'x()' }], ['scripts.delete', { id: 'logo' }], ['scripts.get', { id: 'logo' }]] as const) {
        const http = await env.app.request(`/api/cmd/${cmd}`, { method: 'POST', headers, body: JSON.stringify(input) });
        expect([scope, cmd, http.status]).toEqual([scope, cmd, 403]);
        const mcp = await (await env.app.request('/mcp', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: cmd.replace('.', '_'), arguments: input } }) })).text();
        expect(mcp).toMatch(/forbidden|"isError":true|not found/i);
      }
      const tools = await (await env.app.request('/mcp', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) })).text();
      expect([tools.includes('"scripts_list"'), tools.includes('"scripts_set"')]).toEqual([true, false]);
    }
    expect((await env.ok('scripts.get', { id: 'logo' })).code).toBe(code('my-logo'));
  });

  it('the journal, which every key reads, has the length of the code and nothing of it, also from releases that kept its beginning', async () => {
    env = await makeEnv();
    await setLogo();
    const db = env.platform.site('demo').db;
    expect(db.all('SELECT args FROM journal').map((r: any) => r.args).join()).not.toContain('customElements');
    const long = 'let secret = 1;'.repeat(20);
    for (const kept of [long.slice(0, 200) + `…(${long.length} chars)`, 'let secret'])
      db.run("INSERT INTO journal(at, actor, via, command, args, ok) VALUES('2026-12-01T08:00:00Z', 'Ann', 'http', 'scripts.set', ?, 1)", JSON.stringify({ id: 'old', code: kept, everywhere: false }));
    const { entries } = await env.ok('journal.list', { command: 'scripts.set' }, actor('read'));
    expect(entries.map((e: any) => e.args.code)).toEqual(['[10 chars]', '[300 chars]', `[${code('my-logo').length} chars]`]);
    expect(entries[0].args).toEqual({ id: 'old', code: '[10 chars]', everywhere: false });
  });

  it('the data layer refuses it by itself, so a way in that is added later cannot forget it', async () => {
    env = await makeEnv();
    await setLogo();
    const site = env.platform.site('demo');
    const def = { code: 'x()', elements: [] };
    const before = site.scripts();
    for (const scope of LOWER) {
      for (const go of [
        () => site.putScript(actor(scope), 'logo', def),
        () => site.deleteScript(actor(scope), 'logo'),
        () => settle(site, actor(scope), [{ entity: 'script', id: 'new', value: def }]),
        () => settle(site, actor(scope), [{ entity: 'script', id: 'logo', value: undefined }]),
      ]) expect(go).toThrow(KzError);
    }
    expect(site.scripts()).toEqual(before);
    // Nobody else writes the table.
    const { readdirSync, readFileSync } = await import('node:fs');
    const writers = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && /(INTO|UPDATE|FROM) scripts\b|putDef\('scripts'/.test(readFileSync(`src/${f}`, 'utf8')));
    expect(writers.map((f) => f.replaceAll('\\', '/'))).toEqual(['core/site.ts']);
  });

  it('a key without admin sees which scripts there are and who set them, not their code', async () => {
    env = await makeEnv();
    await env.ok('scripts.set', { id: 'logo', code: code('my-logo', 'secret-mark'), description: 'Logo that moves' });
    const reader = actor('read');
    expect((await env.ok('scripts.list', {}, reader)).scripts).toEqual([{ id: 'logo', elements: ['my-logo'], everywhere: false, description: 'Logo that moves', bytes: code('my-logo', 'secret-mark').length, by: 'test', at: expect.any(String), live: false }]);
    const seen = JSON.stringify([await env.ok('revisions.list', { withBodies: true }, reader), await env.ok('revisions.get', { id: await lastOf('script') }, reader), await env.ok('publish.pending', {}, reader), await env.ok('journal.list', {}, reader)]);
    expect(seen).toContain('"entityId":"logo"');
    expect(seen).not.toContain('secret-mark');
    expect(seen).toContain(`[${code('my-logo', 'secret-mark').length} chars]`);
    expect((await env.ok('revisions.get', { id: await lastOf('script') })).after).toContain('secret-mark');
  });

  it('the journal names who set and who deleted one', async () => {
    env = await makeEnv();
    const kim = actor('admin', { id: 'tok_kim', name: 'Kim', site: null });
    await env.ok('scripts.set', { id: 'logo', code: code('my-logo') }, kim);
    await env.run('scripts.delete', { id: 'logo' }, actor('publish'));
    await env.ok('scripts.delete', { id: 'logo' }, kim);
    const rows = env.platform.site('demo').db.all<{ actor: string; command: string; ok: number }>("SELECT actor, command, ok FROM journal WHERE command LIKE 'scripts.%' ORDER BY id");
    expect(rows).toEqual([{ actor: 'Kim (tok_kim)', command: 'scripts.set', ok: 1 }, { actor: 'Kim (tok_kim)', command: 'scripts.delete', ok: 1 }]);
  });
});

describe('taking a script back', () => {
  it('undo and revert of a script need admin', async () => {
    env = await makeEnv();
    await setLogo('one');
    await setLogo('two');
    const id = await lastOf('script');
    for (const scope of LOWER.filter((s) => s !== 'read')) {
      expect((await env.run('revisions.revert', { id }, actor(scope))).error.code).toBe('forbidden');
      expect((await env.run('revisions.revert', { id, force: true }, actor(scope))).error.code).toBe('forbidden');
      // Also with the id of the admin who set it, as after a key was made narrower.
      expect((await env.run('undo', {}, actor(scope, { id: ADMIN.id }))).error.code).toBe('forbidden');
    }
    expect((await env.ok('scripts.get', { id: 'logo' })).code).toContain('two');
    await env.ok('undo');
    expect((await env.ok('scripts.get', { id: 'logo' })).code).toContain('one');
    await env.ok('undo');
    expect(await ids()).toEqual([]);
  });

  it('a rollback without admin leaves the scripts of the live site as they are; an admin takes them along', async () => {
    env = await makeEnv();
    await home('<my-logo></my-logo><p>Old price</p>');
    await setLogo('bad');
    const first = (await env.ok('publish')).snapshot;
    const bad = (await live())[0]!;
    // The admin takes the script off the site, and somebody changes a price.
    await env.ok('scripts.delete', { id: 'logo' });
    await home('<my-logo></my-logo><p>New price</p>');
    const second = (await env.ok('publish')).snapshot;
    expect(await live()).toEqual([]);

    const publisher = actor('publish');
    expect(await env.ok('rollback', { snapshot: first }, publisher)).toMatchObject({ live: first, scriptsKept: ['logo'] });
    expect(await (await env.get('/')).text()).toContain('Old price');
    expect(await live()).toEqual([]);
    expect((await env.get(bad)).status).toBe(404);
    expect(await env.ok('history.list')).toMatchObject({ live: first, scriptsFrom: second });
    // Again, and back and forth: the scripts are still those of the last publish.
    await env.ok('rollback', { snapshot: first }, publisher);
    expect(await live()).toEqual([]);
    // publish.pending compares with what visitors really get.
    expect((await env.ok('publish.pending')).removed.filter((r: any) => r.kind === 'script')).toEqual([]);
    expect(await env.ok('rollback', { snapshot: second }, publisher)).not.toHaveProperty('scriptsKept');
    expect(await env.ok('history.list')).not.toHaveProperty('scriptsFrom');

    expect(await env.ok('rollback', { snapshot: first })).toMatchObject({ scriptsBack: ['logo'] });
    expect(await live()).toEqual([bad]);
    expect((await env.get(bad)).status).toBe(200);
    // And the other way round: a rollback without admin does not take away what is live, either.
    expect(await env.ok('rollback', { snapshot: second }, publisher)).toMatchObject({ scriptsKept: ['logo'] });
    expect(await live()).toEqual([bad]);
    // An admin who goes back to a version without a script hears that the draft still has it.
    await setLogo('bad');
    const gone = await env.ok('rollback', { snapshot: second });
    expect(gone).toMatchObject({ scriptsRemoved: ['logo'], next: expect.stringContaining('also of the scripts logo') });
    expect(await live()).toEqual([]);
  });

  it('what an older release publishes or rolls back on this database brings no script back and takes none away', async () => {
    env = await makeEnv();
    await home('<my-logo></my-logo><p>Old price</p>');
    await setLogo('bad');
    const first = (await env.ok('publish')).snapshot;
    await env.ok('scripts.delete', { id: 'logo' });
    await env.ok('scripts.set', { id: 'menu', code: 'document.body.dataset.menu = 1' });
    await home('<my-logo></my-logo><p>New price</p>');
    await env.ok('publish');
    const now = await live();
    expect(now.map((u) => u.split('.')[0])).toEqual(['/_kz/site/menu']);
    // Its rollback points `published` at another snapshot, and nothing more.
    const site = env.platform.site('demo');
    site.setMeta('published', String(first));
    expect(await (await env.get('/')).text()).toContain('Old price');
    expect(await live()).toEqual(now);
    // Its publish stores a snapshot without the records that it does not know.
    const { manifest } = site.db.get<{ manifest: string }>('SELECT manifest FROM snapshots WHERE id=?', first)!;
    site.db.run('INSERT INTO snapshots(created_at, actor, message, manifest) VALUES(?,?,?,?)', site.iso(), 'old', '', JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(manifest)).filter(([k]) => !k.startsWith('script:')))));
    site.setMeta('published', String(first + 2));
    expect(await live()).toEqual(now);
    await env.ok('publish');
    expect(await live()).toEqual(now);
    expect(await env.ok('history.list')).not.toHaveProperty('scriptsFrom');
  });

  it('restoring a snapshot without admin keeps the scripts of the draft; with admin they come back', async () => {
    env = await makeEnv();
    await home('<my-logo></my-logo>');
    await setLogo('old');
    const first = (await env.ok('publish')).snapshot;
    await env.ok('scripts.delete', { id: 'logo' });
    await env.ok('scripts.set', { id: 'menu', code: 'document.body.dataset.menu = 1' });
    await env.ok('publish');
    expect(await env.ok('history.restore', { snapshot: first }, actor('publish'))).toMatchObject({ scriptsKept: ['logo', 'menu'] });
    expect(await ids()).toEqual(['menu']);
    await env.ok('publish', {}, actor('publish'));
    expect((await live()).map((u) => u.split('.')[0])).toEqual(['/_kz/site/menu']);

    expect(await env.ok('history.restore', { snapshot: first })).toMatchObject({ scriptsBack: ['logo'], scriptsRemoved: ['menu'] });
    expect(await ids()).toEqual(['logo']);
    await env.ok('undo');
    expect(await ids()).toEqual(['menu']);
    // The core of it, without the command around it.
    restoreDraft(env.platform.site('demo'), actor('publish'), first);
    expect(await ids()).toEqual(['menu']);
  });

  it('a site from before scripts and fonts opens, and its snapshots have none', async () => {
    env = await makeEnv();
    const { snapshot } = await env.ok('publish');
    const { db } = env.platform.site('demo');
    db.exec(UNDO_V9 + "DROP TABLE fonts; DROP TABLE scripts; UPDATE meta SET value='7' WHERE key='schema_steps'");
    env.platform.close('demo');
    await setLogo();
    expect(await env.ok('rollback', { snapshot }, actor('publish'))).toMatchObject({ live: snapshot });
    expect(await live()).toEqual([]);
  });
});

describe('where a script loads', () => {
  it('on the pages with one of its elements, after the script of the platform, in the live site and the preview alike', async () => {
    env = await makeEnv();
    await env.ok('pages.create', { id: 'about', slug: 'about', title: 'About' });
    await env.ok('sections.create', { page: 'about', html: '<section class="kz-section"><h1>About</h1><p>Write &lt;my-logo&gt; here</p></section>' });
    await home('<my-logo height="40">Bakery</my-logo>');
    await setLogo();
    expect([await live(), (await draft()).length]).toEqual([[], 1]);
    await env.ok('publish');
    const html = await (await env.get('/')).text();
    const [url] = loaded(html);
    expect(url).toMatch(/^\/_kz\/site\/logo\.[0-9a-f]{16}\.js$/);
    expect(html.indexOf('/_kz/js/site.')).toBeLessThan(html.indexOf(url!));
    expect(html).toContain('<my-logo height="40">Bakery</my-logo>');
    expect(await live('/about')).toEqual([]);
    expect(await live('/no-such-page')).toEqual([]);
    // The content policy is that of every page.
    expect((await env.get('/')).headers.get('content-security-policy')).toMatch(/script-src 'self';/);
    const js = await env.get(url!);
    expect([js.status, js.headers.get('content-type'), js.headers.get('x-content-type-options'), js.headers.get('cache-control')]).toEqual([200, 'text/javascript; charset=utf-8', 'nosniff', 'public, max-age=31536000, immutable']);
    expect(await js.text()).toBe(code('my-logo'));

    await env.ok('scripts.set', { id: 'logo', code: code('my-logo'), everywhere: true });
    await env.ok('scripts.set', { id: 'all', code: 'document.documentElement.dataset.on = 1' });
    await env.ok('publish');
    expect((await live('/about')).map((u) => u.split('.')[0])).toEqual(['/_kz/site/all', '/_kz/site/logo']);
  });

  it('the address of a script opens nothing but that script', async () => {
    env = await makeEnv();
    await home('<my-logo></my-logo>');
    await setLogo('one');
    await env.ok('publish');
    const [one] = await live();
    await setLogo('two');
    const two = (await draft())[0]!;
    expect(two).not.toBe(one);
    const status = async (url: string, headers = {}) => { const r = await env!.get(url, 'demo.test', headers); return [r.status, r.headers.get('cache-control')]; };
    // What is only in the draft is for those who may see the draft, and in no cache.
    expect(await status(two)).toEqual([404, 'no-store']);
    expect(await status(two, { authorization: `Bearer ${env.token(['read'])}` })).toEqual([200, 'no-store']);
    for (const wrong of [one!.replace('logo.', 'other.'), one!.replace(/\.js$/, '.woff2'), '/_kz/site/logo.js', '/_kz/site/logo.0000000000000000.js', '/_kz/site/..%2f..%2finstance.db', `${two}?ticket=x`]) expect(await status(wrong), wrong).toEqual([404, 'no-store']);
    // It never becomes a service worker, which would stand between visitors and the site.
    expect((await status(one!, { 'service-worker': 'script' }))[0]).toBeGreaterThanOrEqual(400);
    await env.ok('publish');
    expect([await status(one!), await status(two)]).toEqual([[404, 'no-store'], [200, 'public, max-age=31536000, immutable']]);
  });

  it('is in the static export with the same addresses', async () => {
    env = await makeEnv();
    await home('<my-logo></my-logo>');
    await setLogo();
    await env.ok('publish');
    const out = new Map<string, string | Uint8Array>();
    await exportSite(env.platform, 'demo', async (path, body) => { out.set(path, body); });
    const [url] = loaded(String(out.get('index.html')));
    expect(out.get(url!.slice(1))).toBe(code('my-logo'));
    expect(String(out.get('_headers'))).toContain("script-src 'self';");
  });
});

describe('the preview keeps a script away from the admin', () => {
  it('gives the draft to a window or a frame, not to a script that fetches it with the cookie', async () => {
    env = await makeEnv();
    const token = env.token(['read']), cookie = await entry(token);
    const status = async (headers: Record<string, string>) => (await env!.get('/_kz/preview/', 'demo.test', headers)).status;
    expect([await status({ cookie }), await status({ cookie, 'sec-fetch-mode': 'navigate' })]).toEqual([200, 200]);
    for (const mode of ['cors', 'no-cors', 'same-origin']) expect([mode, await status({ cookie, 'sec-fetch-mode': mode })]).toEqual([mode, 401]);
    expect(await status({ authorization: `Bearer ${token}`, 'sec-fetch-mode': 'cors' })).toBe(200);
  });

  // A script can send any Authorization header, and the browser adds the cookie to its request.
  const MADE_UP = ['Bearer x', 'Bearer kz_0000000000000000000000000000000000000000', 'Bearer', 'Basic eDp5', 'x', ''];

  it('a request with an Authorization header has that key and never the cookie, for a page and for the files of the draft', async () => {
    env = await makeEnv();
    await home('<my-logo picture="/media/a.png"></my-logo>');
    await setLogo();
    const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    await env.ok('media.upload', { path: 'a.png', alt: 'A', data });
    createSite(env.platform, 'test', { slug: 'second', name: 'Second Shop', domains: ['second.test'] });
    const token = env.token(['read'], null), cookie = await entry(token);
    const [script] = loaded(await (await env.get('/_kz/preview/', 'demo.test', { cookie })).text());
    const pages = ['/_kz/preview/', '/_kz/preview/?as=visitor', '/_kz/preview/?site=demo', '/_kz/preview/?as=live'], files = ['/media/a.png', script!.replace(/\?.*/, '')];
    const status = async (path: string, headers: Record<string, string>, host?: string) => (await env!.get(path, host, headers)).status;
    for (const [paths, no] of [[pages, 401], [files, 404]] as const) for (const path of paths) {
      // What a browser sends for a frame or a picture, and what an app sends with its key.
      const dest = no === 401 ? { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' } : { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' };
      const right: Record<string, string>[] = [{ cookie }, { cookie, ...dest }, { authorization: `Bearer ${token}` }, { authorization: `Bearer ${token}`, 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }];
      // Nothing is published yet: who may see the draft is told that, and nobody else.
      for (const headers of right) expect([path, headers, await status(path, headers)]).toEqual([path, headers, path.includes('as=live') ? 503 : 200]);
      for (const authorization of MADE_UP) for (const how of [{}, dest, { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }]) {
        expect([path, authorization, how, await status(path, { cookie, authorization, ...how })]).toEqual([path, authorization, how, no]);
      }
      for (const mode of ['cors', 'no-cors', 'same-origin']) expect([path, mode, await status(path, { cookie, 'sec-fetch-mode': mode, 'sec-fetch-dest': 'empty' })]).toEqual([path, mode, no]);
    }
    // On the host of another site too, where ?site= names whose file it is.
    const named = '/media/a.png?site=demo';
    expect([await status(named, { cookie }, 'second.test'), await status(named, { cookie, authorization: 'Bearer x' }, 'second.test')]).toEqual([200, 404]);
    await env.ok('publish');
    const live = (headers: Record<string, string>) => status('/_kz/preview/?as=live', { cookie, ...headers });
    expect(await live({})).toBe(200);
    for (const authorization of MADE_UP) expect([authorization, await live({ authorization })]).toEqual([authorization, 401]);
    expect(await live({ 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' })).toBe(401);
  });

  it('a made-up Authorization header gets no cookie, no link and no answer of a command either', async () => {
    env = await makeEnv();
    const cookie = await entry(env.token(['read']));
    for (const authorization of MADE_UP) for (const [method, path] of [['POST', '/_kz/preview-entry'], ['GET', '/_kz/preview-entry?path=/'], ['GET', '/api/commands'], ['POST', '/api/cmd/preview.render']] as const) {
      const r = await env.app.request(path, { method, headers: { host: 'demo.test', cookie, authorization }, ...(method === 'POST' ? { body: '{}' } : {}) });
      expect([path, authorization, r.status, r.headers.getSetCookie()]).toEqual([path, authorization, 401, []]);
    }
  });

  const entry = async (token: string) => {
    const r = await env!.app.request('/_kz/preview-entry', { method: 'POST', headers: { host: 'demo.test', authorization: `Bearer ${token}` } });
    return r.headers.getSetCookie()[0]!.split(';')[0]!;
  };

  it('has an origin of its own, in every answer, and its files open with a ticket that opens no preview', async () => {
    env = await makeEnv();
    await home('<my-logo picture="/media/a.png"></my-logo>');
    await setLogo();
    const { token, rec } = env.platform.instance.createToken('Reader', ['read'], 'demo');
    const cookie = await entry(token);
    for (const path of ['/', '/?as=visitor', '/no-such-page']) {
      const policy = (await env.get(`/_kz/preview${path}`, 'demo.test', { cookie })).headers.get('content-security-policy')!;
      expect(policy).toMatch(/(^|; )sandbox allow-scripts allow-forms allow-popups allow-modals$/);
      expect(policy).toContain("script-src 'self';");
      expect(policy).toContain("connect-src 'self' http://demo.test/_kz/lead http://demo.test/_kz/search/;");
      // With these two the page would be the admin's neighbour again, or could open a window that is.
      expect(policy).not.toMatch(/allow-same-origin|escape-sandbox|allow-top-navigation/);
    }
    const html = await (await env.get('/_kz/preview/', 'demo.test', { cookie })).text();
    const [url] = loaded(html);
    // A page with an origin of its own sends no cookies: the address alone has to do.
    const js = await env.get(url!);
    expect([js.status, js.headers.get('cache-control')]).toEqual([200, 'no-store']);
    expect(html).toMatch(/picture="\/media\/a\.png\?ticket=/);
    const ticket = new URL(url!, 'https://demo.test').searchParams.get('ticket')!;
    expect((await env.get(`/_kz/preview/?ticket=${ticket}`)).status).toBe(401);
    expect((await env.get('/_kz/preview/', 'demo.test', { cookie: `kz_preview_demo=${ticket}` })).status).toBe(401);
    expect((await env.get('/api/commands', 'demo.test', { authorization: `Bearer ${ticket}` })).status).toBe(401);
    // And the cookie of the preview is no ticket for files.
    expect((await env.get(url!.replace(ticket, cookie.split('=')[1]!))).status).toBe(404);
    // It ends with the token of who opened the preview.
    env.platform.instance.revokeToken(rec.id);
    expect((await env.get(url!)).status).toBe(404);
  });

  it('the admin gives no hold of its window to a page that opens it', async () => {
    env = await makeEnv();
    env.platform.ports.assets.admin = async (path) => (path === 'index.html' ? new TextEncoder().encode('<!doctype html>') : null);
    const r = await env.get('/admin/');
    expect(r.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });

  it('a form tried in the preview gets its answer, and a site page is not opened to other origins', async () => {
    env = await makeEnv();
    await env.ok('publish');
    const post = (origin: string) => env!.app.request('/_kz/lead', { method: 'POST', headers: { host: 'demo.test', origin, accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: 'form=none' });
    expect((await post('null')).headers.get('access-control-allow-origin')).toBe('*');
    expect((await post('https://evil.example')).headers.get('access-control-allow-origin')).toBe(null);
  });
});

describe('what scripts.set checks', () => {
  it('names, size and number, and one script for each element', async () => {
    env = await makeEnv();
    const set = async (input: object) => { const r = await env!.run('scripts.set', { id: 'logo', code: code('my-logo'), ...input }); return r.ok ? r.data : r.error.code; };
    expect(await set({ code: 'é'.repeat(50_001) })).toBe('too_large');
    for (const name of ['logo', 'My-Logo', 'kz-form', 'my-logo onclick', '-a', 'a-']) expect(await set({ elements: [name] }), name).toBe('bad_element_name');
    const loop = "for (const n of ['a-b', 'c-d']) customElements.define(n, class extends HTMLElement {});";
    expect(await set({ code: loop })).toBe('elements_missing');
    expect(await set({ code: loop, elements: ['a-b', 'c-d'] })).toMatchObject({ created: true, elements: ['a-b', 'c-d'] });
    expect(await set({ id: 'other', code: code('c-d') })).toBe('element_taken');
    expect(await set({})).toMatchObject({ created: false, elements: ['my-logo'] });
    for (let i = 1; i < 20; i++) await env.ok('scripts.set', { id: `s${i}`, code: `f(${i})` });
    expect(await set({ id: 's20', code: 'f(20)' })).toBe('too_many_scripts');
    expect(await set({})).toMatchObject({ created: false });
  });

  it('reads the elements from the code and warns about what the policy or a plain script refuses', () => {
    expect(definedElements("customElements.define('a-b', A); window.customElements . define(`c-d`, C) // customElements.define('x-y', X)\n/* customElements.define('v-w', V) */")).toEqual({ names: ['a-b', 'c-d'], computed: false });
    expect(scriptWarnings(code('my-logo'))).toEqual([]);
    expect(scriptWarnings("import x from './x.js';\nexport default x")).toHaveLength(1);
    expect(scriptWarnings('eval("1")')).toHaveLength(1);
    expect(scriptWarnings('const s = "https://cdn.example.com/lib.min.js"')).toHaveLength(1);
    expect(scriptWarnings('<script>go()</script>')).toHaveLength(1);
    expect(scriptWarnings('go(', jsFault)).toEqual([expect.stringMatching(/cannot read this code.*line 1/)]);
    expect(scriptWarnings('const ok = () => 1;\nok();', jsFault)).toEqual([]);
    expect(jsFault('throw new Error("never runs")')).toBeUndefined();
  });
  it('code that no browser can read is stored with a warning', async () => {
    env = await makeEnv();
    expect((await env.ok('scripts.set', { id: 'broken', code: 'function go( {' })).warnings).toEqual([expect.stringContaining('run nothing of it')]);
  });
});

describe('elements in content', () => {
  it('are allowed with plain attributes, never with code in one', async () => {
    env = await makeEnv();
    await home('<my-logo height="40" theme="dark" href="/about"><b>Bakery</b></my-logo>');
    for (const bad of ['onclick="x()"', 'link="javascript:alert(1)"', 'data-to=" java\tscript:alert(1)"', 'src="data:text/html,x"', 'style="color:red"']) {
      const r = await env.run('sections.update', { id: 'home-hero', html: hero('home-hero', 'Fresh bread', `<my-logo ${bad}></my-logo>`) });
      expect(r.error?.code, bad).toBe('unsafe_html');
    }
    expect((await env.run('sections.update', { id: 'home-hero', html: hero('home-hero', 'x', '<script src="/_kz/site/logo.0000000000000000.js"></script>') })).error.code).toBe('unsafe_html');
  });

  it('validate names an element that no script defines, once and where it stands', async () => {
    env = await makeEnv();
    await home('<my-logo></my-logo><my-logo></my-logo><svg viewBox="0 0 1 1"><font-face></font-face></svg>');
    await env.ok('components.set', { name: 'card', html: '<my-card></my-card>' });
    const undefinedOnes = async () => (await env!.ok('validate')).warnings.filter((w: any) => w.code === 'element_undefined').map((w: any) => [w.where, /<([^>]+)>/.exec(w.message)![1]]);
    expect(await undefinedOnes()).toEqual([['section:home-hero', 'my-logo'], ['component:card', 'my-card']]);
    await setLogo();
    expect(await undefinedOnes()).toEqual([['component:card', 'my-card']]);
    // A draft without the script still publishes: the page is readable without it.
    expect((await env.ok('validate')).ok).toBe(true);
  });
});

describe('an element as the logo of the header', () => {
  const svg = (w: number, h: number) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#246"/></svg>`).toString('base64');
  const brand = (html: string) => /<a class="kzh-brand".*?<\/a>/s.exec(html)![0];
  const setElement = (logo: unknown, who: Actor = actor('design')) => env!.run('site.update', { patch: { logo } }, who);
  async function site() {
    env = await makeEnv();
    await env.ok('media.upload', { path: 'logo.svg', data: svg(300, 100) });
    await setLogo();
  }

  it('has the picture inside, keeps its room, and its script loads on every page', async () => {
    await site();
    expect((await setElement({ src: '/media/logo.svg', alt: 'Example Bakery', element: 'my-logo' })).ok).toBe(true);
    await env!.ok('publish');
    const html = await (await env!.get('/')).text();
    expect(brand(html)).toMatch(/^<a class="kzh-brand" href="\/" aria-label="Example Bakery"><my-logo class="kzh-logo" style="--kz-logo:300\/100"><img src="\/media\/logo\.svg" alt="Example Bakery" width="300" height="100"[^>]*><\/my-logo><\/a>$/);
    expect(html).toContain('.kzh-brand .kzh-logo{');
    expect((await live()).map((u) => u.split('.')[0])).toEqual(['/_kz/site/logo']);
    expect((await live('/no-such-page')).map((u) => u.split('.')[0])).toEqual(['/_kz/site/logo']);
    expect((await env!.ok('validate')).warnings.filter((w: any) => w.code === 'element_undefined')).toEqual([]);
    const out = new Map<string, string | Uint8Array>();
    await exportSite(env!.platform, 'demo', async (path, body) => { out.set(path, body); });
    expect(brand(String(out.get('index.html')))).toContain('<my-logo class="kzh-logo"');
  });

  it('can only be one that a script defines, with a picture whose size is known, and takes the scope design', async () => {
    await site();
    const error = async (logo: unknown, who?: Actor) => { const r = await setElement(logo, who); return [r.error?.code, r.error?.field]; };
    expect(await error({ src: '/media/logo.svg', element: 'my-mark' })).toEqual(['element_undefined', 'patch.logo.element']);
    expect((await setElement({ src: '/media/logo.svg', element: 'my-mark' })).error.fix).toContain('"my-logo"');
    for (const bad of ['script', 'my-logo onload=x', 'img']) expect(await error({ src: '/media/logo.svg', element: bad }), bad).toEqual(['element_undefined', 'patch.logo.element']);
    expect(await error({ element: 'my-logo' })).toEqual(['logo_needs_picture', 'patch.logo.src']);
    expect(await error({ src: '/media/none.svg', element: 'my-logo' })).toEqual(['logo_needs_picture', 'patch.logo.src']);
    expect((await error({ src: '/media/logo.svg', element: 'my-logo' }, actor('content')))[0]).toBe('forbidden');
    expect((await env!.ok('site.get')).settings.logo).toEqual({});
  });

  it('without its script the picture stands there alone, validate says so, and other settings can still be saved', async () => {
    await site();
    await setElement({ src: '/media/logo.svg', element: 'my-logo' });
    await env!.ok('scripts.delete', { id: 'logo' });
    const found = (await env!.ok('validate')).warnings.filter((w: any) => w.code === 'element_undefined');
    expect(found.map((w: any) => [w.where, w.message.includes('<my-logo>')])).toEqual([['settings.logo.element', true]]);
    await env!.ok('publish');
    const html = await (await env!.get('/')).text();
    expect(brand(html)).toMatch(/^<a class="kzh-brand" href="\/"><img [^>]*><\/a>$/);
    expect((await env!.run('site.update', { patch: { tagline: 'Since noon' } }, actor('design'))).ok).toBe(true);
    // The logo itself too, also when the element that is there already comes with it. Only another element needs a script, and the error names the way out.
    await env!.ok('media.upload', { path: 'other.svg', data: svg(200, 100) });
    for (const logo of [{ alt: 'Example Bakery' }, { src: '/media/other.svg' }, { src: '/media/logo.svg', alt: 'The bakery', element: 'my-logo' }]) expect((await setElement(logo)).data?.settings.logo, JSON.stringify(logo)).toMatchObject({ ...logo, element: 'my-logo' });
    const refused = (await setElement({ alt: 'Not saved', element: 'my-mark' })).error;
    expect([refused.code, refused.field, refused.fix.includes('"element":null')]).toEqual(['element_undefined', 'patch.logo.element', true]);
    expect((await env!.ok('site.get')).settings.logo).toEqual({ src: '/media/logo.svg', alt: 'The bakery', element: 'my-logo' });
    expect((await setElement({ element: null })).ok).toBe(true);
    expect((await env!.ok('validate')).warnings.filter((w: any) => w.code === 'element_undefined')).toEqual([]);
  });

  it.skipIf(!chrome)('nothing jumps when the script puts something else there, and without JavaScript the picture is seen', async () => {
    await site();
    // Empties itself, as one that draws in a canvas does, and one that hides what is inside behind a shadow root.
    for (const does of ['this.replaceChildren()', "this.attachShadow({ mode: 'open' })"]) {
      await env!.ok('scripts.set', { id: 'logo', code: `customElements.define('my-logo', class extends HTMLElement { connectedCallback() { ${does}; this.dataset.on = ''; } });` });
      await setElement({ src: '/media/logo.svg', alt: 'Example Bakery', element: 'my-logo' });
      await env!.ok('publish');
      const server = await listen(env!);
      const browser = await launch();
      try {
        const box = async (width: number, javaScriptEnabled: boolean) => inPage(browser, { viewport: { width, height: 700 }, javaScriptEnabled }, async (page) => {
          if (javaScriptEnabled) await page.addInitScript(() => { (window as any).moved = 0; new PerformanceObserver((l) => { for (const e of l.getEntries() as any[]) (window as any).moved += e.value; }).observe({ type: 'layout-shift', buffered: true }); });
          await page.goto(server.url, { waitUntil: 'load' });
          if (javaScriptEnabled) {
            await page.locator('my-logo[data-on]').waitFor();
            expect(await page.evaluate(() => (window as any).moved)).toBe(0);
          } else expect(await page.locator('my-logo img').boundingBox()).toMatchObject({ width: 132, height: 44 });
          expect(await page.getByRole('link', { name: 'Example Bakery' }).count()).toBe(1);
          return page.locator('my-logo').boundingBox();
        });
        for (const width of [1280, 390]) {
          const still = await box(width, false);
          expect(still).toMatchObject({ width: 132, height: 44 });
          expect(await box(width, true), does).toEqual(still);
        }
      } finally {
        await browser.close();
        await server.stop();
      }
    }
  });
});

it('every command that writes scripts is for admins', () => {
  const names = listCommands().filter((c) => c.name.startsWith('scripts.')).map((c) => [c.name, c.scope]);
  expect(names).toEqual([['scripts.list', 'read'], ['scripts.get', 'admin'], ['scripts.set', 'admin'], ['scripts.delete', 'admin']]);
  expect(getCommand('scripts_set')!.additive).toBe(undefined);
});
