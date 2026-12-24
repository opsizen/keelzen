// The list of draft changes: what came since the last publish, page by page, and who made each change.
import { afterEach, describe, expect, it } from 'vitest';
import { newStep } from '../src/core/site.js';
import type { Actor } from '../src/core/instance.js';
import type { AppScope } from '../src/core/oauth.js';
import { hero, makeEnv, UNDO_V9, type Env } from './helpers.js';
import { CALLBACK, pkce } from './oauth-client.js';
import { fontFile } from './font-file.js';

let env: Env;
afterEach(() => env?.close());
const site = () => env.platform.site('demo');
const list = async (input: object = {}, actor?: Actor) => env.ok('revisions.list', input, actor);
const titles = async (input: object) => (await list({ entity: 'page', withBodies: true, ...input })).revisions.map((r: any) => JSON.parse(r.after ?? r.before).title);
const page = (title: string) => env.ok('pages.create', { slug: title.toLowerCase(), title });

describe('revisions.list {since}', () => {
  it('"live": everything since the publish, exactly, also when all of it happens in one moment', async () => {
    env = await makeEnv({ now: () => new Date('2027-01-10T08:00:00Z') });
    await page('One');
    const all = await list({ since: 'live' });
    expect(all.since).toBeUndefined(); // nothing is published: every change counts
    expect(all.total).toBe((await list()).total);
    await env.ok('publish');
    expect(await list({ since: 'live' })).toEqual({ since: { snapshot: 1, at: '2027-01-10T08:00:00.000Z' }, revisions: [], total: 0, limit: 30, next: null });
    await page('Two');
    expect(await titles({ since: 'live' })).toEqual(['Two']);
    // The redirects that a publish writes went live with it.
    await env.ok('pages.update', { id: 'one', slug: 'first' });
    await env.ok('publish');
    expect((await list({ entity: 'redirect' })).total).toBe(1);
    expect((await list({ since: 'live' })).revisions).toEqual([]);
    await page('Three');
    expect(await titles({ since: 'live' })).toEqual(['Three']);
    expect(await titles({ since: 1 })).toEqual(['Three', 'One', 'Two']);
    // After a rollback the draft holds everything since that version.
    await env.ok('rollback', { snapshot: 1 });
    expect(await titles({ since: 'live' })).toEqual(['Three', 'One', 'Two']);
    expect((await env.run('revisions.list', { since: 9 })).error).toMatchObject({ code: 'snapshot_not_found', fix: expect.stringContaining('history.list') });
  });

  it('counts the changes of fonts and scripts, which stand in a table of their own, like all others', async () => {
    env = await makeEnv({ now: () => new Date('2027-01-10T08:00:00Z') });
    await page('One');
    await env.ok('fonts.upload', { family: 'brand-sans', data: fontFile().toString('base64'), license: 'Own' });
    await env.ok('scripts.set', { id: 'my-logo', code: 'document.title = 1' }); // the last one before the publish
    await env.ok('publish');
    const live = async () => { const r = await list({ since: 'live', limit: 2 }); return [r.total, r.revisions.map((x: any) => x.entity), r.next !== null]; };
    expect(await live()).toEqual([0, [], false]);
    await env.ok('scripts.set', { id: 'my-logo', code: 'document.title = 2' });
    await page('Two');
    await env.ok('fonts.delete', { family: 'brand-sans' });
    expect(await live()).toEqual([3, ['font', 'page'], true]);
    // For a version that an older release published the time has to do.
    site().db.run('UPDATE snapshots SET revision=NULL');
    expect(await live()).toEqual([0, [], false]);
  });

  it('a time, with any offset; other words are refused', async () => {
    let now = '2027-01-10T08:00:00.000Z';
    env = await makeEnv({ now: () => new Date(now) });
    await page('One');
    now = '2027-01-11T08:00:00.000Z';
    await page('Two');
    expect(await titles({ since: '2027-01-11T08:00:00Z' })).toEqual(['Two']);
    expect(await titles({ since: '2027-01-11T10:00:00+02:00' })).toEqual(['Two']);
    expect(await titles({ since: '2027-01-11T08:00:01Z' })).toEqual([]);
    for (const since of ['yesterday', '2027-01-11T08:00:00', 0]) expect((await env.run('revisions.list', { since })).error).toMatchObject({ code: 'invalid_input', field: 'since' });
  });

  it('comes in pages that neither lose nor repeat a change when somebody saves meanwhile', async () => {
    env = await makeEnv();
    await env.ok('publish');
    for (let i = 1; i <= 5; i++) await page(`P${i}`);
    const first = await list({ since: 'live', limit: 2 });
    expect([first.total, first.revisions.map((r: any) => r.entityId)]).toEqual([5, ['p5', 'p4']]);
    await page('Late');
    const second = await list({ since: 'live', limit: 2, before: first.next });
    expect(second.revisions.map((r: any) => r.entityId)).toEqual(['p3', 'p2']);
    const last = await list({ since: 'live', limit: 2, before: second.next });
    expect([last.revisions.map((r: any) => r.entityId), last.next]).toEqual([['p1'], null]);
    expect((await list({ since: 'live', limit: 6 })).next).toBeNull(); // the end is exactly a full page
  });

  it('works for versions that an older release published', async () => {
    let now = '2027-01-10T08:00:00.000Z';
    env = await makeEnv({ now: () => new Date(now) });
    await page('One');
    await env.ok('publish');
    now = '2027-01-10T09:00:00.000Z';
    await page('Two');
    site().db.exec(`${UNDO_V9} UPDATE meta SET value='8' WHERE key='schema_steps'`);
    env.platform.close('demo');
    expect(await titles({ since: 'live' })).toEqual(['Two']);
  });
});

describe('who made a change', () => {
  /** An app that somebody connected with the person or token `key`. */
  const connect = (key: { id: string; name: string }, name = 'Claude', scope: AppScope = 'content'): Actor => {
    const { oauth } = env.platform, { verifier, challenge } = pkce(), resource = 'https://demo.test/mcp';
    const client = oauth.register({ client_name: name, redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' });
    const code = oauth.createCode({ client, redirectUri: CALLBACK, challenge, resource, site: 'demo', scope, key });
    const issued = oauth.exchange(code, { clientId: client.id, redirectUri: CALLBACK, resource, verifier });
    if (typeof issued === 'string') throw new Error(issued);
    return oauth.verify(issued.access, { site: 'demo', resource })!;
  };
  const by = async (actor: Actor, id: string) => { await env.ok('pages.create', { id, slug: id, title: id }, actor); return (await list({ entity: 'page', id })).revisions[0].by; };

  it('a person, a token, an app with whom it acts for, the command line, or Keelzen itself', async () => {
    env = await makeEnv();
    const ann = env.platform.people.add({ name: 'Ann Miller', email: 'ann@example.com', role: 'publish', site: 'demo' });
    // Its name says "Claude" too: the kind is what tells them apart.
    const { rec } = env.platform.instance.createToken('Claude', ['publish'], 'demo');
    const asAnn: Actor = { id: ann.id, name: ann.name, scopes: ['publish'], site: 'demo', via: 'http', session: 'ses_1' };
    const asToken: Actor = { id: rec.id, name: rec.name, scopes: rec.scopes, site: rec.site, via: 'mcp' };
    const app = connect(ann), other = connect(rec, 'Example Assistant');

    expect(await by(asAnn, 'a')).toEqual({ id: ann.id, kind: 'person', name: 'Ann Miller' });
    expect(await by(asToken, 'b')).toEqual({ id: rec.id, kind: 'token', name: 'Claude' });
    expect(await by(app, 'c')).toEqual({ id: app.id, kind: 'app', name: 'Claude', for: { id: ann.id, kind: 'person', name: 'Ann Miller' } });
    expect(await by(other, 'd')).toEqual({ id: other.id, kind: 'app', name: 'Example Assistant', for: { id: rec.id, kind: 'token', name: 'Claude' } });
    expect(await by({ id: 'cli', name: 'cli', scopes: ['admin'], site: null, via: 'cli' }, 'e')).toEqual({ id: 'cli', kind: 'cli', name: 'cli' });
    expect((await list({ entity: 'page', id: 'home' })).revisions[0].by).toEqual({ id: null, kind: 'system', name: 'Keelzen' });

    // An undo is a change of whoever undoes. revisions.get says the same.
    await env.ok('undo', {}, app);
    const undone = (await list({ limit: 1 })).revisions[0];
    expect(undone).toMatchObject({ entityId: 'c', change: 'delete', by: { id: app.id, kind: 'app', for: { id: ann.id } } });
    expect((await env.ok('revisions.get', { id: undone.id })).by).toEqual(undone.by);

    // Still known when the app was disconnected and the person is gone.
    env.platform.people.remove(ann.id);
    expect(env.platform.oauth.apps('demo').map((a) => a.id)).toEqual([other.id]);
    expect((await list({ limit: 1 })).revisions[0].by).toEqual({ ...undone.by, ended: true });
    env.platform.instance.revokeToken(rec.id);
    expect((await list({ entity: 'page', id: 'b' })).revisions[0].by).toEqual({ id: rec.id, kind: 'token', name: 'Claude', ended: true });
  });

  it('is kept for fonts and scripts too', async () => {
    env = await makeEnv();
    const { rec } = env.platform.instance.createToken('Desk', ['admin'], null);
    const app = connect(rec, 'Claude', 'design');
    await env.ok('fonts.upload', { family: 'brand-sans', data: fontFile().toString('base64'), license: 'Own' }, app);
    await env.ok('scripts.set', { id: 'my-logo', code: 'document.title = 1' }, { id: rec.id, name: rec.name, scopes: rec.scopes, site: rec.site, via: 'http' });
    env.platform.oauth.end(app.id);
    expect((await list({ limit: 2 })).revisions.map((r: any) => [r.entity, r.by])).toEqual([
      ['script', { id: rec.id, kind: 'token', name: 'Desk' }],
      ['font', { id: app.id, kind: 'app', name: 'Claude', for: { id: rec.id, kind: 'token', name: 'Desk' }, ended: true }],
    ]);
  });

  it('gives nobody an email address or a secret', async () => {
    env = await makeEnv();
    const ann = env.platform.people.add({ name: 'Ann Miller', email: 'ann@example.com', role: 'publish', site: 'demo' });
    await by(connect(ann), 'team');
    const reader: Actor = { id: 'tok_1', name: 'Reader', scopes: ['read'], site: 'demo', via: 'http' };
    expect((await env.run('people.list', {}, reader)).error.code).toBe('forbidden');
    const text = JSON.stringify(await list({ limit: 200, withBodies: true }, reader));
    expect(text).toContain('Ann Miller');
    expect(text).not.toMatch(/ann@example\.com|kz[a-z]?_[A-Za-z0-9_-]{20}/);
  });

  it('of an older release: an app that is still connected is known, a change without a command says nothing', async () => {
    env = await makeEnv();
    const { rec } = env.platform.instance.createToken('Desk', ['publish'], 'demo');
    const app = connect(rec);
    await by(app, 'team');
    site().marked({ ...newStep(app), app: undefined }, () => site().putSection('Claude (Desk)', 'old', hero('old', 'Old')));
    expect((await list({ entity: 'section', id: 'old' })).revisions[0].by).toEqual({ id: app.id, kind: 'app', name: 'Claude', for: { id: rec.id, kind: 'token', name: 'Desk' } });
    env.platform.oauth.end(app.id);
    expect((await list({ entity: 'section', id: 'old' })).revisions[0].by).toEqual({ id: app.id, kind: 'app', name: 'Claude (Desk)', ended: true });
    site().putSection('somebody', 'older', hero('older', 'Older'));
    expect((await list({ entity: 'section', id: 'older' })).revisions[0]).not.toHaveProperty('by');
  });
});
