// People who sign in with email and password: the way of somebody who is invited, and what keeps everybody else out. This is the door of
// every website on an installation, so each thing that somebody could try has a test here.
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '../src/core/instance.js';
import { Instance } from '../src/core/instance.js';
import { network, SIGN_IN_LIMITS } from '../src/http/people.js';
import { execute } from '../src/commands/index.js';
import { ADMIN, makeEnv, type Env } from './helpers.js';
import { approve, CALLBACK, pkce, formOf, type Send as SendForm } from './oauth-client.js';
import { Browser, metaOf, OTHER_SITE, PAGE, PASSWORD, PHONE, SCRIPT, secretOf } from './people-client.js';

const ANN = { name: 'Ann Miller', email: 'ann@example.com', role: 'publish', site: 'demo' };
const DAY = 24 * 3600_000;

let env: Env;
let clock = 0;
/** How often a password was worked on: what somebody outside could measure as time. */
let hashed = 0;

beforeEach(async () => {
  // The real work takes half a second for each password, on purpose. Here it is only a function of password and salt; password.test.ts and
  // workers-people.test.ts use the real one.
  const raw = new WeakMap<object, Uint8Array>();
  vi.spyOn(crypto.subtle, 'importKey').mockImplementation(async (...[, bytes]: any[]) => { const k = {}; raw.set(k, new Uint8Array(bytes)); return k as any; });
  vi.spyOn(crypto.subtle, 'deriveBits').mockImplementation(async (how: any, k) => { hashed++; return new Uint8Array(createHmac('sha256', raw.get(k)!).update(how.salt).digest()).buffer as ArrayBuffer; });
  clock = Date.parse('2027-01-10T08:00:00Z');
  env = await makeEnv({ now: () => new Date(clock) });
  env.platform.ports.assets.admin = async (file) => (file === 'index.html' ? new TextEncoder().encode('<!doctype html><html lang="en"><head><title>Keelzen admin</title></head><body></body></html>') : null);
});
afterEach(() => { env.close(); vi.restoreAllMocks(); });

const browser = (o: { ip?: string; agent?: string; origin?: string } = {}) => {
  const origin = o.origin ?? 'https://demo.test';
  return new Browser(async (path, init) => env.app.request(origin + path, { ...init, headers: { host: new URL(origin).host, 'x-test-ip': o.ip ?? '203.0.113.9', ...init.headers } }), o.agent);
};
/** Invite somebody, and let them choose a password in a browser. */
async function join(who: Partial<typeof ANN> & { role?: string } = {}, b = browser()) {
  const { person, link } = await env.ok('people.invite', { ...ANN, ...who });
  expect((await b.accept(link)).json).toMatchObject({ ok: true });
  return { id: person.id as string, email: person.email as string, link: link as string, b };
}
const limits = () => env.platform.instance.db.all<{ key: string; n: number }>('SELECT key, n FROM rate_limits');
const journal = (site = false) => (site ? env.platform.site('demo').db : env.platform.instance.db).all<{ actor: string; command: string; args: string; ok: number }>('SELECT actor, command, args, ok FROM journal ORDER BY id');

describe('somebody who is invited', () => {
  it('chooses a password from the link, signs in on another browser, changes a price and publishes, and the journal names them', async () => {
    await env.ok('sections.create', { page: 'home', id: 'prices', html: '<section class="kz-section"><p>Manicure $45</p></section>' });
    await env.ok('publish', {});
    const { person, link, expiresAt, mail } = await env.ok('people.invite', ANN);
    expect(person).toEqual({ id: expect.stringMatching(/^per_[0-9a-f]{12}$/), ...ANN, createdAt: '2027-01-10T08:00:00.000Z', hasPassword: false, invitedUntil: '2027-01-17T08:00:00.000Z' });
    expect(link).toMatch(/^https:\/\/demo\.test\/admin\/#\/invite\/kzi_[A-Za-z0-9_-]{43}$/);
    expect(expiresAt).toBe('2027-01-17T08:00:00.000Z');
    expect(mail).toEqual({ sent: false, why: 'off' });

    const first = browser();
    expect(await first.invitation(link)).toEqual({ status: 200, json: { ok: true, data: { name: 'Ann Miller', email: 'ann@example.com', again: false, site: 'Demo Salon' } } });
    expect((await first.accept(link)).status).toBe(200);
    expect((await first.cmd('auth.whoami')).data).toMatchObject({ id: person.id, name: 'Ann Miller', email: 'ann@example.com', scopes: ['publish'], site: 'demo' });

    const second = browser({ agent: PHONE, ip: '198.51.100.7' });
    expect(metaOf(await second.open(), 'kz-session')).toBeUndefined();
    expect((await second.signIn(' Ann@Example.com ', PASSWORD, true)).status).toBe(200);
    const { data: section } = await second.cmd('sections.get', { id: 'prices' });
    expect((await second.cmd('sections.update', { id: 'prices', html: section.html.replace('$45', '$49') })).ok).toBe(true);
    expect((await second.cmd('publish', { message: 'New price' })).ok).toBe(true);
    expect(await (await env.get('/')).text()).toContain('$49');

    const name = `Ann Miller (${person.id})`;
    expect(journal(true).filter((j) => ['sections.update', 'publish'].includes(j.command)).at(-1)).toMatchObject({ actor: name, command: 'publish', ok: 1 });
    expect((await env.ok('revisions.list', { limit: 1 })).revisions[0].actor).toBe('Ann Miller');
    expect(journal().filter((j) => j.actor === name).map((j) => j.command)).toEqual(['people.password', 'people.signIn', 'people.signIn']);

    // Opened again, as a person does the next day, the page knows who it is.
    clock += DAY;
    expect(await second.open()).toContain('kz-session');
    expect((await second.cmd('auth.whoami')).data.id).toBe(person.id);
    const [listed] = (await env.ok('people.list')).people;
    expect(listed).toMatchObject({ id: person.id, hasPassword: true, devices: 1, signedInAt: '2027-01-10T08:00:00.000Z', lastSeenAt: '2027-01-11T08:00:00.000Z' });
    expect(listed.invitedUntil).toBeUndefined();
  });

  it('is refused a password that others would guess, and the link still works', async () => {
    const { link } = await env.ok('people.invite', ANN);
    const b = browser();
    for (const [password, code] of [['short', 'password_short'], ['password1234', 'password_common'], ['Ann.Miller1990', 'password_common'], ['Demo Salon 2027', 'password_common'], ['ann@example.com', 'password_common'], ['x'.repeat(201), 'password_long']] as const) {
      const r = await b.accept(link, password);
      expect([r.status, r.json.error?.code], password).toEqual([400, code]);
    }
    expect(b.jar.size).toBe(0);
    expect((await b.accept(link)).status).toBe(200);
  });

  it('may not do more than the role, nor work on another site', async () => {
    await env.ok('site.create', { slug: 'other', name: 'Other' });
    const { b } = await join({ role: 'content' });
    expect((await b.cmd('publish')).error).toMatchObject({ code: 'forbidden', fix: 'Ask an admin for the role "publish", on the screen People.' });
    expect((await b.cmd('pages.list', {}, 'other')).error.message).toContain('You have access to site "demo"');
    for (const name of ['people.list', 'people.invite', 'people.update', 'people.signOut', 'people.remove', 'auth.tokens.create']) expect((await b.cmd(name)).error.code, name).toBe('forbidden');
  });
});

describe('the websites that somebody may open', () => {
  /** What the admin learns at an address, without naming a site: where it starts, and what it lists. */
  type Ask = (name: string) => Promise<any>;
  const seen = async (ask: Ask) => ({ target: (await ask('auth.whoami')).target, sites: (await ask('site.list')).sites.map((s: { slug: string }) => s.slug) });
  const page = (b: Browser): Ask => async (name) => ((await (await b.api('POST', `/api/cmd/${name}`, {})).json()) as any).data;
  const key = (token: string, host: string): Ask => async (name) => ((await (await env.app.request(`/api/cmd/${name}`, { method: 'POST', headers: { host, authorization: `Bearer ${token}` } })).json()) as any).data;
  let n = 0;
  const person = async (who: Parameters<typeof join>[0], host: string) => page((await join({ email: `p${++n}@example.com`, ...who }, browser({ origin: `https://${host}` }))).b);
  /** An address of the installation that belongs to no site. */
  const NONE = 'server.test';

  it('are all of them for a person and a key without a site, whatever the role, and only their own for the others', async () => {
    await env.ok('site.create', { slug: 'garden', name: 'Garden Club', domains: ['garden.test'] });
    const every = ['demo', 'garden'];
    for (const role of ['content', 'publish', 'admin']) {
      const site = undefined as unknown as string;
      expect(await seen(await person({ role, site }, 'garden.test')), role).toEqual({ target: 'garden', sites: every });
      expect(await seen(await person({ role, site }, NONE)), role).toEqual({ target: null, sites: every });
      const { token } = env.platform.instance.createToken('k', [role as 'publish'], null);
      expect(await seen(key(token, 'demo.test')), role).toEqual({ target: 'demo', sites: every });
      expect(await seen(key(token, NONE)), role).toEqual({ target: null, sites: every });
    }
    // Also at the address of another site, neither learns that there is one.
    for (const host of ['demo.test', 'garden.test', NONE]) {
      for (const ask of [await person({ role: 'publish' }, host), key(env.token(['publish']), host)]) {
        expect(await seen(ask), host).toEqual({ target: 'demo', sites: ['demo'] });
        expect(JSON.stringify([await ask('auth.whoami'), await ask('site.list')])).not.toMatch(/garden/i);
      }
    }
  });

  it('come with their main domain, where there are several to choose from', async () => {
    const listed = async () => (await env.ok('site.list')).sites.map((s: any) => [s.domains, s.primaryDomain]);
    await env.ok('site.update', { patch: { primaryDomain: 'www.shop.example' } });
    expect(await listed()).toEqual([[['demo.test'], undefined]]);
    await env.ok('site.domains.add', { domain: 'www.shop.example' });
    expect(await listed()).toEqual([[['demo.test', 'www.shop.example'], 'www.shop.example']]);
    // One that the settings name and the site does not have, or no longer has, is none of them.
    await env.ok('site.domains.add', { domain: 'shop.example' });
    await env.ok('site.domains.remove', { domain: 'www.shop.example' });
    expect(await listed()).toEqual([[['demo.test', 'shop.example'], undefined]]);
  });

  it('are none before the first; the only one opens at every address, and one that is named and does not exist is no target', async () => {
    const root = env.platform.instance.createToken('k', ['publish'], null).token;
    expect(await seen(key(root, NONE))).toEqual({ target: 'demo', sites: ['demo'] });
    expect(await env.ok('auth.whoami')).toMatchObject({ site: null, target: 'demo' });
    expect((await execute({ platform: env.platform, actor: ADMIN, siteSlug: 'nope' }, 'auth.whoami', {}) as any).data.target).toBeNull();
    await env.ok('site.delete', { slug: 'demo', confirm: 'demo' });
    expect(await seen(key(root, NONE))).toEqual({ target: null, sites: [] });
  });

  it('can be worked on without a site of one\'s own, up to the role, and nothing of the installation can', async () => {
    await env.ok('site.create', { slug: 'garden', name: 'Garden Club' });
    const { b } = await join({ site: undefined });
    for (const site of ['demo', 'garden']) {
      expect((await b.cmd('site.update', { patch: { business: { phone: '+15555550123' } } }, site)).ok).toBe(true);
      expect((await b.cmd('publish', {}, site)).ok).toBe(true);
    }
    for (const name of ['site.create', 'site.delete', 'site.domains.add', 'site.domains.remove', 'people.list', 'auth.tokens.list']) expect((await b.cmd(name)).error.code, name).toBe('forbidden');
  });
});

describe('an invitation', () => {
  it('works once', async () => {
    const { link, b } = await join();
    const thief = browser({ ip: '198.51.100.7' });
    expect((await thief.invitation(link)).status).toBe(410);
    expect(await thief.accept(link, 'another long password here')).toMatchObject({ status: 410, json: { error: { code: 'invitation_ended' } } });
    expect((await b.cmd('auth.whoami')).ok).toBe(true);
    // Not twice at the same moment either.
    const { link: again } = await env.ok('people.invite', { ...ANN, email: 'bo@example.com' });
    const both = await Promise.all([browser().accept(again), browser().accept(again, 'another long password here')]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 410]);
  });

  it('ends after 7 days, with a newer one, with the person, and when everything of the person is ended', async () => {
    const b = browser();
    const { person: { id }, link: old } = await env.ok('people.invite', ANN);
    clock += 7 * DAY - 1000;
    expect((await b.invitation(old)).status).toBe(200);
    clock += 1000;
    expect((await b.invitation(old)).status).toBe(410);
    expect((await b.accept(old)).status).toBe(410);
    const { link: first } = await env.ok('people.invite', { id });
    const { link: second } = await env.ok('people.invite', { id });
    expect((await b.accept(first)).status).toBe(410);
    expect((await b.invitation(second)).status).toBe(200);
    await env.ok('people.signOut', { id });
    expect((await b.accept(second)).status).toBe(410);
    const { link: third } = await env.ok('people.invite', { id });
    await env.ok('people.remove', { id });
    expect((await b.accept(third)).status).toBe(410);
  });

  it('is the way to a new password: the old one works until then, and after that nothing of before does', async () => {
    const { id, b, email } = await join();
    const { link } = await env.ok('people.invite', { id });
    expect((await browser().signIn(email, PASSWORD)).status).toBe(200);
    expect((await browser().invitation(link)).json.data.again).toBe(true);
    const anew = browser();
    expect((await anew.accept(link, 'four green lamps in snow')).status).toBe(200);
    expect((await b.cmd('auth.whoami')).status).toBe(401);
    expect((await browser().signIn(email, PASSWORD)).status).toBe(401);
    expect((await browser().signIn(email, 'four green lamps in snow')).status).toBe(200);
    expect((await anew.cmd('auth.whoami')).ok).toBe(true);
  });

  it('never stands where others read: the server gets it in the body of a request only, and stores a hash', async () => {
    const said: string[] = [];
    for (const m of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation((...x) => { said.push(x.join(' ')); });
    const { b, link } = await join();
    await b.accept(link);
    const secret = secretOf(link), cookie = [...b.jar.values()].map((x) => x.value);
    const dump = (db: any) => db.all("SELECT name FROM sqlite_master WHERE type='table'").map((t: any) => JSON.stringify(db.all(`SELECT * FROM ${t.name}`))).join('\n');
    const stored = dump(env.platform.instance.db) + dump(env.platform.site('demo').db) + said.join('\n');
    for (const x of [secret, PASSWORD, b.key!, ...cookie]) expect(stored).not.toContain(x);
    // Behind the # nothing goes to a server, a proxy or, as referrer, to another website.
    expect(new URL(link).pathname + new URL(link).search).toBe('/admin/');
    expect((await b.request('GET', '/admin/', PAGE)).headers.get('referrer-policy')).toMatch(/no-referrer|origin/);
  });

  it('goes out by email in the language of the site when that reaches the person, and never to a log or a program', async () => {
    const sent: any[] = [];
    env.platform.notifier.fetchImpl = (async (url: string, init: any) => { sent.push([url, JSON.parse(init.body)]); return Response.json({ id: '1' }); }) as any;
    const mailOf = async (email: string) => (await env.ok('people.invite', { ...ANN, email })).mail;
    await env.ok('notifications.set', { provider: 'log' });
    expect(await mailOf('a@example.com')).toEqual({ sent: false, why: 'not_to_people' });
    await env.ok('notifications.set', { provider: 'webhook', secret: 'https://hooks.example.com/x' });
    expect(await mailOf('b@example.com')).toEqual({ sent: false, why: 'not_to_people' });
    expect(sent).toEqual([]);
    await env.ok('notifications.set', { provider: 'resend', from: 'Demo <hello@demo.test>', to: ['owner@demo.test'], secret: 're_test_key' });
    expect((await env.ok('people.invite', { ...ANN, email: 'c@example.com', send: false })).mail).toBeUndefined();
    expect(sent).toEqual([]);
    const { mail, link } = await env.ok('people.invite', { ...ANN, name: 'Ann <b>Miller</b>' });
    expect(mail).toEqual({ sent: true, to: 'ann@example.com' });
    expect(sent).toHaveLength(1);
    expect(sent[0][1]).toMatchObject({ to: ['ann@example.com'], subject: 'Your access to the website Demo Salon' });
    expect(sent[0][1].text).toContain(link);
    expect(sent[0][1].text).toContain('once, until January 17, 2027');
    expect(sent[0][1].html).toContain('Ann &lt;b&gt;Miller&lt;/b&gt;');
    // What a mail service answers can repeat the message.
    env.platform.notifier.fetchImpl = (async (_: string, init: any) => new Response(`no: ${init.body}`, { status: 422 })) as any;
    const refused = await env.ok('people.invite', { ...ANN, email: 'd@example.com' });
    expect(refused.mail).toMatchObject({ sent: false, why: 'failed' });
    expect(JSON.stringify(refused.mail)).not.toContain(secretOf(refused.link));
    expect(journal(true).concat(journal()).map((j) => j.args).join()).not.toContain('kzi_');
  });
});

describe('the address of a link', () => {
  const link = async () => (await execute({ platform: env.platform, actor: ADMIN, siteSlug: 'demo' }, 'people.invite', { ...ANN, email: `p${Math.random()}@example.com` }) as any).data;

  it('is a domain that an admin mapped, not what somebody with the right to design enters', async () => {
    const designer: Actor = { id: 'd', name: 'designer', scopes: ['design'], site: 'demo', via: 'http' };
    await env.ok('site.domains.remove', { domain: 'demo.test' });
    await env.ok('site.domains.add', { domain: 'shop.example' });
    await env.ok('site.update', { patch: { primaryDomain: 'evil.example' } }, designer);
    // On the command line there is no address of a request.
    const made = await link();
    expect(made.link).toMatch(/^https:\/\/shop\.example\/admin\/#\/invite\/kzi_/);
    expect(made.note).not.toContain('localhost');
    await env.ok('site.domains.add', { domain: 'www.shop.example' });
    await env.ok('site.update', { patch: { primaryDomain: 'www.shop.example' } }, designer);
    expect((await link()).link).toMatch(/^https:\/\/www\.shop\.example\/admin\//);
  });

  it('says so when no domain is known', async () => {
    await env.ok('site.domains.remove', { domain: 'demo.test' });
    await env.ok('site.update', { patch: { primaryDomain: 'evil.example' } });
    const made = await link();
    expect(made.link).toMatch(/^http:\/\/localhost:8080\/admin\//);
    expect(made.note).toContain('put the address of your admin in its place');
    // The server was started on another port.
    env.platform.instance.noteServed({ origin: 'http://localhost:3000', practice: false });
    const { link: there, note } = await link();
    expect([there.startsWith('http://localhost:3000/admin/'), note.includes('begins with http://localhost:3000:')]).toEqual([true, true]);
  });
});

describe('the end of access', () => {
  it('comes with the next request for a removed person and an ended session, also for the preview', async () => {
    const { id, b, email } = await join();
    const other = browser({ agent: PHONE });
    await other.signIn(email, PASSWORD);
    const preview = async (x: Browser) => (await x.request('GET', '/_kz/preview/?site=demo', PAGE)).status;
    for (const x of [b, other]) { expect((await x.request('POST', '/_kz/preview-entry', { ...SCRIPT, 'x-keelzen-session': x.key!, 'x-keelzen-site': 'demo' })).status).toBe(200); expect(await preview(x)).toBe(200); }

    const { devices } = (await (await b.api('GET', '/api/session/devices')).json() as any).data;
    expect(devices.map((d: any) => [d.name, d.here])).toEqual(expect.arrayContaining([['Chrome, Windows', true], ['Safari, iPhone', false]]));
    const phone = devices.find((d: any) => !d.here).id;
    expect((await b.api('DELETE', `/api/session/devices/${phone}`)).status).toBe(200);
    expect((await other.cmd('auth.whoami')).status).toBe(401);
    expect(await preview(other)).not.toBe(200);
    expect(metaOf(await other.open(), 'kz-session')).toBeUndefined();
    expect((await b.cmd('auth.whoami')).ok).toBe(true);

    await env.ok('people.remove', { id });
    expect((await b.cmd('auth.whoami')).status).toBe(401);
    expect(await preview(b)).not.toBe(200);
    expect((await b.signIn(email, PASSWORD)).status).toBe(401);
  });

  it('comes with signing out, on this device only, and the cookie goes too', async () => {
    const { b, email } = await join();
    const other = browser();
    await other.signIn(email, PASSWORD);
    const cookies = new Map(b.jar);
    expect((await b.api('DELETE', '/api/session')).status).toBe(200);
    expect(b.jar.has('__Host-Http-kz_session')).toBe(false);
    for (const [k, v] of cookies) b.jar.set(k, v);
    expect((await b.cmd('auth.whoami')).status).toBe(401);
    expect((await other.cmd('auth.whoami')).ok).toBe(true);
    // Everywhere else, from the list of devices.
    await b.signIn(email, PASSWORD);
    expect(await (await b.api('DELETE', '/api/session/devices/others')).json()).toEqual({ ok: true, data: { ended: 1 } });
    expect((await other.cmd('auth.whoami')).status).toBe(401);
    expect((await b.cmd('auth.whoami')).ok).toBe(true);
  });

  it('of a device is only for the own ones', async () => {
    const { b } = await join();
    const bo = await join({ email: 'bo@example.com' });
    const id = ((await (await bo.b.api('GET', '/api/session/devices')).json()) as any).data.devices[0].id;
    expect(await (await b.api('DELETE', `/api/session/devices/${id}`)).json()).toEqual({ ok: true, data: { ended: 0 } });
    expect((await bo.b.cmd('auth.whoami')).ok).toBe(true);
  });

  it('comes after 30 days with "remember", and after a day without it', async () => {
    const { b: long, email } = await join();
    const short = browser();
    await short.signIn(email, PASSWORD);
    await long.signIn(email, PASSWORD, true);
    clock += DAY - 1000;
    expect((await short.cmd('auth.whoami')).ok).toBe(true);
    clock += 1000;
    expect((await short.cmd('auth.whoami')).status).toBe(401);
    // Using it does not make it longer.
    clock += 29 * DAY - 1000;
    expect((await long.cmd('auth.whoami')).ok).toBe(true);
    clock += 1000;
    expect((await long.cmd('auth.whoami')).status).toBe(401);
  });

  it('comes at once for what a smaller role or another site does not allow', async () => {
    await env.ok('site.create', { slug: 'other', name: 'Other' });
    const { id, b } = await join();
    expect((await b.cmd('publish')).ok).toBe(true);
    await env.ok('people.update', { id, role: 'content' });
    expect((await b.cmd('publish')).error.code).toBe('forbidden');
    expect((await b.cmd('pages.list')).ok).toBe(true);
    await env.ok('people.update', { id, site: 'other' });
    expect((await b.cmd('pages.list')).error.code).toBe('forbidden');
    expect((await b.cmd('pages.list', {}, 'other')).ok).toBe(true);
  });

  it.each(['this release', 'an older one, which knows no people'])('comes with the site, deleted by %s: a later one with the same slug is another one', async (by) => {
    await env.ok('site.create', { slug: 'other', name: 'Other' });
    const { b } = await join({ site: 'other' });
    const { link: waiting } = await env.ok('people.invite', { ...ANN, email: 'cy@example.com', site: 'other' });
    const stays = await join({ email: 'bo@example.com' });
    if (by === 'this release') {
      await env.ok('site.delete', { slug: 'other', confirm: 'other' });
      await env.ok('site.create', { slug: 'other', name: 'Another' });
    } else {
      // The statements of 1.0.2 (Instance.removeSite, addSite), before this release runs again.
      env.platform.instance.db.run('DELETE FROM sites WHERE slug=?', 'other');
      env.platform.instance.db.run('INSERT INTO sites(slug, name, created_at) VALUES(?,?,?)', 'other', 'Another', '2027-01-10T09:00:00.000Z');
    }
    expect((await b.cmd('pages.list', {}, 'other')).status).toBe(401);
    expect((await browser().accept(waiting)).status).toBe(410);
    expect((await browser().signIn('ann@example.com', PASSWORD)).status).toBe(401);
    expect((await env.ok('people.list')).people.map((p: any) => p.email)).toEqual(['bo@example.com']);
    expect(env.platform.instance.db.all('SELECT id FROM sessions')).toHaveLength(1);
    expect((await stays.b.cmd('pages.list')).ok).toBe(true);
  });
});

describe('trying passwords', () => {
  const wrong = 'not the password of anybody';

  it('gets the same answer and the same work for a wrong password, a wrong email and somebody without a password', async () => {
    await join();
    await env.ok('people.invite', { ...ANN, email: 'new@example.com' });
    const answers = [];
    for (const email of ['ann@example.com', 'nobody@example.com', 'new@example.com', '', 'x'.repeat(3000)]) {
      const before = hashed, r = await browser().signIn(email, wrong);
      answers.push(JSON.stringify([r.status, r.json, [...r.headers].filter(([k]) => k !== 'date'), hashed - before]));
    }
    expect(JSON.parse(answers[0]!)).toMatchObject([401, { ok: false, error: { code: 'sign_in_failed' } }, expect.anything(), 6]);
    expect(new Set(answers).size).toBe(1);
  });

  it('stops for one address after 10 tries, whatever the accounts, and an address with IPv6 is its whole network', async () => {
    const { email } = await join();
    const from = async (ip: string, mail: string, password = wrong) => (await browser({ ip }).signIn(mail, password)).status;
    for (let i = 0; i < 10; i++) expect(await from('198.51.100.7', `p${i}@example.com`)).toBe(401);
    const before = hashed;
    const stopped = await browser({ ip: '198.51.100.7' }).signIn(email, PASSWORD);
    expect([stopped.status, stopped.json.error.code, stopped.json.error.data, stopped.headers.get('retry-after'), hashed - before]).toEqual([429, 'too_many_tries', { minutes: 10 }, '600', 0]);
    expect(await from('198.51.100.8', email, PASSWORD)).toBe(200);
    for (let i = 0; i < 10; i++) expect(await from(`2001:db8:1:2::${i + 1}`, `q${i}@example.com`)).toBe(401);
    expect(await from('2001:db8:1:2:ffff::1', email, PASSWORD)).toBe(429);
    expect(await from('2001:db8:1:3::1', email, PASSWORD)).toBe(200);
    clock += SIGN_IN_LIMITS.address.windowMs;
    expect(await from('198.51.100.7', email, PASSWORD)).toBe(200);
    expect([network('2001:db8:1:2::1'), network('::1'), network('203.0.113.9'), network('::ffff:203.0.113.9')]).toEqual(['2001:db8:1:2::/64', '0:0:0:0::/64', '203.0.113.9', '::ffff:203.0.113.9']);
  });

  /** Tries from one address until it is stopped. */
  const left = async (ip: string, mail: string) => { let n = 0; while ((await browser({ ip }).signIn(mail, wrong)).status === 401) n++; return n; };
  /** What strangers do from many addresses: every counter that all visitors share is full. */
  const siege = async (email: string) => {
    await browser({ ip: '192.0.2.1' }).signIn(email, wrong);
    for (const kind of ['account', 'accountDay', 'everybody'] as const) expect(env.platform.instance.db.run('UPDATE rate_limits SET n=? WHERE key LIKE ?', SIGN_IN_LIMITS[kind].max, `in:${kind}:%`).changes, kind).toBeGreaterThan(0);
  };

  it('stops for one account after 10 tries from many addresses and 3 more from each, the same for one that does not exist', async () => {
    const { email } = await join();
    for (const mail of [email, 'nobody@example.com']) {
      for (let i = 0; i < 10; i++) expect((await browser({ ip: `198.51.100.${i}` }).signIn(mail, wrong)).status).toBe(401);
      expect(await left('198.51.100.99', mail.toUpperCase()), mail).toBe(3);
      clock += SIGN_IN_LIMITS.address.windowMs;
    }
    clock += SIGN_IN_LIMITS.account.windowMs;
    expect((await browser({ ip: '198.51.100.99' }).signIn(email, PASSWORD)).status).toBe(200);
  });

  it('stops for one account after 50 tries in a day, and then after 3 a day from each address', async () => {
    const { email } = await join();
    for (let i = 0; i < 60; i++) {
      expect((await browser({ ip: `198.51.100.${i}` }).signIn(email, wrong)).status).toBe(401);
      if (i % 10 === 9) clock += SIGN_IN_LIMITS.account.windowMs;
    }
    expect(limits().find((r) => r.key.startsWith('in:accountDay:'))!.n).toBe(50);
    expect(await left('198.51.100.55', email)).toBe(2); // its first one was after the 50
    expect(await left('203.0.113.77', email)).toBe(3);
    clock += SIGN_IN_LIMITS.account.windowMs;
    expect(await left('203.0.113.77', email)).toBe(0);
  });

  it('by strangers does not lock out the person on a new browser: an address that has hardly tried has tries of its own', async () => {
    const { email } = await join();
    await siege(email);
    for (let i = 0; i < 5; i++) expect((await browser({ ip: '198.51.100.7' }).signIn(email, PASSWORD)).status).toBe(200);
    for (let i = 0; i < 2; i++) expect((await browser({ ip: '198.51.100.8' }).signIn(email, wrong)).status).toBe(401);
    expect((await browser({ ip: '198.51.100.8' }).signIn(email, PASSWORD)).status).toBe(200);
    // The strangers get no new tries by that.
    expect(await left('192.0.2.1', email)).toBe(3);
    expect(limits().find((r) => r.key.startsWith('in:accountDay:'))!.n).toBe(50);
    // And on the next day the same again.
    expect((await browser({ ip: '192.0.2.1' }).signIn(email, PASSWORD)).status).toBe(429);
    clock += DAY;
    await siege(email);
    expect((await browser({ ip: '198.51.100.8' }).signIn(email, PASSWORD)).status).toBe(200);
  });

  it('from the many networks of one IPv6 customer counts together (/48)', async () => {
    const { email } = await join();
    let tries = 0;
    for (let i = 0; i < 40; i++) if ((await browser({ ip: `2001:db8:1:${i.toString(16)}::1` }).signIn(`q${i}@example.com`, wrong)).status === 401) tries++;
    expect(tries).toBe(SIGN_IN_LIMITS.block.max);
    clock += SIGN_IN_LIMITS.block.windowMs;
    await siege(email);
    tries = 0;
    for (let i = 0; i < 20; i++) if ((await browser({ ip: `2001:db8:1:${i.toString(16)}::1` }).signIn(email, wrong)).status === 401) tries++;
    expect(tries).toBe(SIGN_IN_LIMITS.ownBlock.max);
    expect((await browser({ ip: '2001:db8:2:1::1' }).signIn(email, PASSWORD)).status).toBe(200);
    expect([network('2001:db8:1:2::1', 48), network('203.0.113.9', 48)]).toEqual(['2001:db8:1::/48', '203.0.113.9']);
  });

  it('does not lock out the person: a browser where they signed in before has tries of its own', async () => {
    const { b, email } = await join();
    await b.api('DELETE', '/api/session');
    for (let i = 0; i < 12; i++) await browser({ ip: `198.51.100.${i}` }).signIn(email, wrong);
    expect(await left('198.51.100.99', email)).toBe(3);
    expect((await browser({ ip: '198.51.100.99' }).signIn(email, PASSWORD)).status).toBe(429);
    expect((await b.signIn(email, PASSWORD)).status).toBe(200);
    // They are counted too, are good for that person only, and end with the password.
    await b.api('DELETE', '/api/session');
    for (let i = 0; i < 10; i++) expect((await b.signIn(email, wrong)).status).toBe(401);
    expect((await b.signIn(email, wrong)).status).toBe(429);
    const mark = b.jar.get('__Host-Http-kz_device')!.value;
    expect(env.platform.people.knownDevice(email, mark)).toBeTruthy();
    await join({ email: 'bo@example.com' });
    expect(env.platform.people.knownDevice('bo@example.com', mark)).toBeUndefined();
    expect(env.platform.people.knownDevice('nobody@example.com', mark)).toBeUndefined();
    const { link } = await env.ok('people.invite', { id: (await env.ok('people.list')).people.find((p: any) => p.email === email).id });
    await browser().accept(link, 'four green lamps in snow');
    expect(env.platform.people.knownDevice(email, mark)).toBeUndefined();
  });

  it('stops when many addresses try many accounts, and then costs no work', async () => {
    await siege('a@example.com');
    expect((await browser({ ip: '198.51.100.6' }).signIn('b@example.com', wrong)).status).toBe(401);
    env.platform.instance.db.run("UPDATE rate_limits SET n=? WHERE key LIKE 'in:reserve:%'", SIGN_IN_LIMITS.reserve.max);
    const before = hashed;
    expect((await browser({ ip: '198.51.100.7' }).signIn('b@example.com', wrong)).status).toBe(429);
    expect(hashed).toBe(before);
  });

  it('of links stops too, and no address or email stands in the table of tries', async () => {
    const b = browser();
    const guess = 'https://demo.test/admin/#/invite/kzi_' + 'x'.repeat(43);
    for (let i = 0; i < SIGN_IN_LIMITS.invitation.max; i++) expect((await b.invitation(guess)).status).toBe(410);
    expect((await b.accept(guess)).status).toBe(429);
    await b.signIn('ann@example.com', wrong);
    expect(limits().length).toBeGreaterThan(3);
    for (const { key } of limits()) expect(key).toMatch(/^in:[a-zA-Z]+:[0-9a-f]{24}$/);
  });
});

describe('the session', () => {
  it('is in a cookie that no script can read or set, that only this host gets, over https', async () => {
    const { b, email } = await join();
    expect([...b.jar].map(([k, v]) => [k, v.attributes])).toEqual([
      ['__Host-Http-kz_session', '; Path=/; HttpOnly; Secure; SameSite=Lax'],
      ['__Host-Http-kz_device', '; Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Lax'],
    ]);
    await b.signIn(email, PASSWORD, true);
    expect(b.jar.get('__Host-Http-kz_session')!.attributes).toBe('; Max-Age=2592000; Path=/; HttpOnly; Secure; SameSite=Lax');
  });

  it('needs https, or one\'s own computer; a proxy that does not say https is seen through', async () => {
    const { email } = await join();
    const { link } = await env.ok('people.invite', { ...ANN, email: 'bo@example.com' });
    const plain = browser({ origin: 'http://demo.test' });
    // A browser sends no Sec-Fetch headers to an address without https.
    for (const [path, body] of [['/api/session', { email, password: PASSWORD }], ['/api/invitation/accept', { token: secretOf(link), password: PASSWORD }]] as const) {
      const r = await plain.request('POST', path, { origin: 'http://demo.test' }, body);
      expect([r.status, ((await r.json()) as any).error.code], path).toEqual([400, 'https_needed']);
    }
    expect(plain.jar.size).toBe(0);
    const proxied = await plain.request('POST', '/api/session', { ...SCRIPT, origin: 'https://demo.test' }, { email, password: PASSWORD });
    expect([proxied.status, [...plain.jar.keys()]]).toEqual([200, ['__Host-Http-kz_session', '__Host-Http-kz_device']]);
    const own = browser({ origin: 'http://localhost:8080' });
    expect((await own.signIn(email, PASSWORD)).status).toBe(200);
    expect([...own.jar].map(([k, v]) => k + v.attributes)).toEqual(['kz_session; Path=/; HttpOnly; SameSite=Lax', 'kz_device; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax']);
    expect((await own.cmd('auth.whoami')).ok).toBe(true);
    // Elsewhere the plain name counts for nothing: any program on a neighbouring host could set it.
    const planted = browser();
    planted.jar.set('kz_session', own.jar.get('kz_session')!);
    planted.key = own.key;
    expect((await planted.cmd('auth.whoami')).status).toBe(401);
  });

  it('is always a new one: what stood in the browser before is not taken over, and ends', async () => {
    const { b, email } = await join();
    const before = b.jar.get('__Host-Http-kz_session')!, key = b.key!;
    await b.signIn(email, PASSWORD);
    expect(b.jar.get('__Host-Http-kz_session')!.value).not.toBe(before.value);
    const old = browser();
    old.jar.set('__Host-Http-kz_session', before);
    old.key = key;
    expect((await old.cmd('auth.whoami')).status).toBe(401);
    // A made-up one, planted before the sign-in, is not made good by it.
    const planted = browser();
    planted.jar.set('__Host-Http-kz_session', { value: 'kzs_' + 'a'.repeat(43), attributes: '' });
    await planted.signIn(email, PASSWORD);
    expect(planted.jar.get('__Host-Http-kz_session')!.value).not.toContain('aaaa');
  });

  it('is of no use without the key of the page: not for a write, not for a read, not for a preview', async () => {
    const { b } = await join();
    const good = { ...SCRIPT, 'x-keelzen-session': b.key! };
    const callers: Record<string, string>[] = [SCRIPT, { ...good, 'x-keelzen-session': '0'.repeat(64) }, { ...good, 'x-keelzen-session': '' }, { ...good, ...OTHER_SITE }, { ...good, 'sec-fetch-site': 'same-site' }, { 'x-keelzen-session': b.key!, origin: 'https://evil.example' }, OTHER_SITE, {}];
    const asks: [string, string, unknown?][] = [['POST', '/api/cmd/publish', {}], ['POST', '/api/cmd/pages.list', {}], ['GET', '/api/commands'], ['POST', '/_kz/preview-entry'], ['GET', '/api/session/devices'], ['DELETE', '/api/session/devices/others'], ['DELETE', '/api/session']];
    for (const headers of callers) {
      for (const [method, path, body] of asks) expect((await b.request(method, path, { ...headers, 'x-keelzen-site': 'demo' }, body)).status, `${method} ${path} ${JSON.stringify(headers)}`).toBe(401);
    }
    // A form of another website cannot send JSON, and cannot sign somebody in to an account that is not theirs.
    for (const [headers, status] of [[{ ...SCRIPT, 'content-type': 'text/plain' }, 415], [{ 'content-type': 'application/json', ...OTHER_SITE }, 403], [{ 'content-type': 'application/json', origin: 'https://evil.example' }, 403]] as const) {
      for (const path of ['/api/session', '/api/invitation', '/api/invitation/accept']) expect((await b.request('POST', path, headers, { email: 'x@example.com', password: PASSWORD })).status, path).toBe(status);
    }
    expect((await b.cmd('auth.whoami')).ok).toBe(true);
    // An address or a cookie alone is no way into /mcp, and the token of an agent stays as it was.
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' }, accept = 'application/json, text/event-stream';
    expect((await b.request('POST', '/mcp', { ...good, accept }, list)).status).toBe(401);
    const bearer = { authorization: `Bearer ${env.token(['publish'])}` };
    expect((await browser().request('POST', '/mcp', { ...bearer, accept }, list)).status).toBe(200);
    expect((await browser().request('POST', '/api/cmd/pages.list', { ...bearer, ...OTHER_SITE }, {})).status).toBe(200);
    // A bad token is not made good by the cookie beside it.
    expect((await b.request('POST', '/api/cmd/pages.list', { ...good, authorization: 'Bearer kz_wrong' }, {})).status).toBe(401);
  });

  it('gives its key only to a page that the browser opens as a page, which nobody can keep, frame or hold', async () => {
    const { b } = await join();
    const page = await b.request('GET', '/admin/', PAGE);
    expect(metaOf(await page.text(), 'kz-session')).toBe(b.key);
    expect(page.headers.get('cache-control')).toBe('no-store');
    expect(page.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    // What a script on a public page of the same origin can do: fetch it, frame it, load it as something else. An old browser says nothing.
    for (const headers of [SCRIPT, { ...SCRIPT, 'sec-fetch-mode': 'same-origin' }, { ...PAGE, 'sec-fetch-dest': 'iframe' }, { ...PAGE, 'sec-fetch-dest': 'object' }, { ...PAGE, 'sec-fetch-mode': 'cors' }, {}]) {
      for (const path of ['/admin/', '/admin/index.html', '/admin/anything']) expect(await (await b.request('GET', path, headers)).text(), path + JSON.stringify(headers)).not.toContain(b.key!);
    }
    const page2 = await browser().request('GET', '/admin/', PAGE);
    expect([page2.headers.get('cache-control'), page2.headers.get('cross-origin-opener-policy')]).toEqual(['no-cache', 'same-origin']);
  });

  it('can have an address of its own, where no public page and so no script of the site is', async () => {
    await env.ok('site.domains.add', { domain: 'example.com' });
    await env.ok('site.domains.add', { domain: 'admin.example.com' });
    await env.ok('site.update', { patch: { primaryDomain: 'example.com', redirectToPrimary: true } });
    await env.ok('publish', {});
    const { b, email } = await join({}, browser({ origin: 'https://admin.example.com' }));
    expect(await b.open()).toContain('kz-session');
    expect((await b.cmd('auth.whoami')).data.email).toBe(email);
    const home = await b.request('GET', '/', PAGE);
    expect([home.status, home.headers.get('location')]).toEqual([301, 'https://example.com/']);
  });

  it('gives a script on a public page no draft either: the preview cookie opens pages to look at, not requests of a script', async () => {
    const { b } = await join();
    expect((await b.request('POST', '/_kz/preview-entry', { ...SCRIPT, 'x-keelzen-session': b.key!, 'x-keelzen-site': 'demo' })).status).toBe(200);
    expect((await b.request('GET', '/_kz/preview/?site=demo', PAGE)).status).toBe(200);
    expect((await b.request('GET', '/_kz/preview/?site=demo', { ...PAGE, 'sec-fetch-dest': 'iframe' })).status).toBe(200);
    for (const mode of ['cors', 'same-origin', 'no-cors']) expect((await b.request('GET', '/_kz/preview/?site=demo', { ...SCRIPT, 'sec-fetch-mode': mode })).status, mode).toBe(401);
  });

  it('gives a ticket for the files of the draft only in the name of who asks, whatever stands in the preview cookie', async () => {
    await env.ok('media.upload', { path: 'a.png', alt: 'A', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' });
    await env.ok('sections.update', { id: 'home-hero', html: '<section class="kz-section"><h1>Hi</h1><img src="/media/a.png" alt="A"></section>' });
    const { b, id } = await join();
    const other = env.platform.instance.createToken('admin', ['admin'], null).rec.id;
    b.jar.set('kz_preview_demo', { value: `${other}.1.x`, attributes: '' });
    const page = await b.request('GET', '/_kz/preview/?site=demo', { ...SCRIPT, 'sec-fetch-mode': 'navigate', 'x-keelzen-session': b.key! });
    const ticket = /[?&;]ticket=((?:ses|tok)_[^"&\s]+)/.exec(await page.text())![1]!;
    expect(ticket).toMatch(/^ses_/);
    const picture = async () => (await env.get(`/media/a.png?ticket=${ticket}`)).status;
    expect(await picture()).toBe(200);
    await env.ok('people.remove', { id });
    expect(await picture()).toBe(404);
  });

  it('cannot be watched by a service worker: none can be installed', async () => {
    for (const path of ['/', '/admin/', '/_kz/site.js', '/media/x.js']) expect((await env.get(path, 'demo.test', { 'service-worker': 'script' })).status, path).toBe(404);
  });
});

describe('apps that a person connects', () => {
  const askFor = (verifier: ReturnType<typeof pkce>, id: string) => `https://demo.test/_kz/oauth/authorize?${new URLSearchParams({ client_id: id, redirect_uri: CALLBACK, response_type: 'code', code_challenge: verifier.challenge, code_challenge_method: 'S256', resource: 'https://demo.test/mcp', scope: 'read content design publish', state: 's' })}`;
  const send: SendForm = async (url, init) => env.app.request(url, { ...init, headers: { host: new URL(url).host, 'x-test-ip': '203.0.113.9', ...init?.headers } });
  const register = async () => ((await (await env.app.request('https://demo.test/_kz/oauth/register', { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Example Assistant', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' }) })).json()) as any).client_id as string;
  /** Fill in the page and take the answer. */
  async function allow(o: { email?: string; password?: string; key?: string; scope: string; cookies?: Record<string, string> }) {
    const p = pkce(), id = await register(), url = askFor(p, id);
    const page = await send(url), form = formOf(await page.clone().text());
    const cookie = page.headers.get('set-cookie')!.split(';')[0]!;
    const body = new URLSearchParams({ form: form.token, scope: o.scope, decision: 'allow', key: o.key ?? '', email: o.email ?? '', password: o.password ?? '' });
    const r = await send(new URL(form.action, url).href, { method: 'POST', headers: { cookie: [cookie, ...Object.entries(o.cookies ?? {}).map(([k, v]) => `${k}=${v}`)].join('; '), 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    if (r.status !== 303) return { status: r.status, html: await r.text(), page: await page.text() };
    const code = new URL(r.headers.get('location')!).searchParams.get('code')!;
    const t = await send('https://demo.test/_kz/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK, client_id: id, code_verifier: p.verifier }).toString() });
    return { status: 303, page: await page.text(), client: id, ...(await t.json() as { access_token: string; refresh_token: string }) };
  }
  const tool = async (access: string, name: string, args: unknown = {}) => {
    const r = await env.app.request('https://demo.test/mcp', { method: 'POST', headers: { host: 'demo.test', authorization: `Bearer ${access}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    return r.status === 200 ? { status: 200, ...((await r.json()) as any).result.structuredContent } : { status: r.status };
  };

  it('act for that person, never do more than the person may by now, and end with them', async () => {
    const { id, b, email } = await join();
    const r = await allow({ email, password: PASSWORD, scope: 'publish' });
    expect(r.page).toContain('name="email"');
    expect(r.page).toContain('<details><summary>Use a key instead</summary>');
    const access = (r as any).access_token as string;
    expect((await tool(access, 'publish')).ok).toBe(true);
    expect(journal(true).at(-1)!.actor).toMatch(/^Example Assistant \(Ann Miller\) \(app_/);
    expect((await b.cmd('auth.apps.list')).data.apps).toMatchObject([{ name: 'Example Assistant', scope: 'publish', key: 'Ann Miller', keyId: id }]);

    await env.ok('people.update', { id, role: 'content' });
    expect((await tool(access, 'publish')).error.code).toBe('forbidden');
    expect((await tool(access, 'pages_list')).ok).toBe(true);
    expect((await env.ok('auth.apps.list')).apps[0].scope).toBe('content');
    const refresh = async () => send('https://demo.test/_kz/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: (r as any).refresh_token, client_id: (r as any).client }).toString() });
    const renewed: any = await (await refresh()).json();
    expect(renewed.scope).toBe('read content offline_access');
    Object.assign(r, { refresh_token: renewed.refresh_token });

    // Signing out on a device leaves the app; removing the person does not.
    await b.api('DELETE', '/api/session');
    expect((await tool(access, 'pages_list')).status).toBe(200);
    await env.ok('people.remove', { id });
    expect((await tool(access, 'pages_list')).status).toBe(401);
    expect((await refresh()).status).toBe(400);
  });

  it('end with another site, a new password and people.signOut', async () => {
    await env.ok('site.create', { slug: 'other', name: 'Other' });
    const { id, email } = await join();
    const connected = async (password = PASSWORD) => ((await allow({ email, password, scope: 'design' })) as any).access_token as string;
    const a = await connected();
    await env.ok('people.update', { id, site: 'other' });
    expect((await tool(a, 'pages_list')).status).toBe(401);
    await env.ok('people.update', { id, site: 'demo' });
    const c = await connected();
    await env.ok('people.signOut', { id });
    expect((await tool(c, 'pages_list')).status).toBe(401);
    const d = await connected();
    await browser().accept((await env.ok('people.invite', { id })).link, 'four green lamps in snow');
    expect((await tool(d, 'pages_list')).status).toBe(401);
  });

  it('get nothing by a session alone, a wrong password, for another site or for more than the role', async () => {
    await env.ok('site.create', { slug: 'other', name: 'Other' });
    const { b, email } = await join({ role: 'content' });
    const elsewhere = await join({ email: 'bo@example.com', site: 'other' });
    const cookies = Object.fromEntries([...b.jar].map(([k, v]) => [k, v.value]));
    expect(await allow({ scope: 'content', cookies })).toMatchObject({ status: 403, html: expect.stringContaining('Email or password is wrong') });
    const wrong = await allow({ email, password: 'not this one at all', scope: 'content' });
    expect(wrong).toMatchObject({ status: 403, html: expect.stringContaining(`value="${email}"`) });
    expect(wrong.html).not.toContain('not this one');
    expect(await allow({ email: elsewhere.email, password: PASSWORD, scope: 'content' })).toMatchObject({ status: 403, html: expect.stringContaining('You have no access to this website.') });
    expect(await allow({ email, password: PASSWORD, scope: 'publish' })).toMatchObject({ status: 403, html: expect.stringContaining('You cannot give that much') });
    // The tries are those of the sign-in page: both count together.
    for (let i = 0; i < 10; i++) await browser({ ip: '203.0.113.9' }).signIn(`p${i}@example.com`, 'x');
    expect(await allow({ email, password: PASSWORD, scope: 'content' })).toMatchObject({ status: 429, html: expect.stringContaining('Try again in') });
  });

  it('go on working with an access key, also beside people', async () => {
    const key = env.token(['publish']);
    const p = pkce(), url = askFor(p, await register());
    expect((await approve(send, url, { key, scope: 'publish' })).status).toBe(303);
    await join();
    expect((await approve(send, askFor(pkce(), await register()), { key, scope: 'publish' })).status).toBe(303);
    expect((await allow({ key: 'kz_wrong', scope: 'publish' })).html).toContain('<details open>');
  });
});

describe('an admin', () => {
  it('cannot leave the installation without one', async () => {
    const { b, id } = await join({ role: 'admin', site: undefined });
    expect((await b.cmd('people.remove', { id })).error.code).toBe('last_admin');
    expect((await b.cmd('people.update', { id, role: 'publish' })).error.code).toBe('last_admin');
    // Somebody who has not chosen a password yet cannot help.
    const { person } = await env.ok('people.invite', { name: 'Bo', email: 'bo@example.com', role: 'admin' });
    expect((await b.cmd('people.remove', { id })).error.code).toBe('last_admin');
    await browser().accept((await env.ok('people.invite', { id: person.id })).link);
    expect((await b.cmd('people.update', { id, role: 'publish', site: 'demo' })).data.person).toMatchObject({ role: 'publish', site: 'demo' });
    expect((await b.cmd('people.list')).error.code).toBe('forbidden');
  });

  it('gets clear answers to what cannot be', async () => {
    await env.ok('people.invite', ANN);
    const code = async (name: string, input: unknown) => (await env.run(name, input)).error;
    expect(await code('people.invite', { ...ANN, email: 'ANN@example.com ' })).toMatchObject({ code: 'person_exists', field: 'email' });
    expect(await code('people.invite', { name: 'Bo', email: 'bo@example.com' })).toMatchObject({ code: 'invalid_input', field: 'role' });
    expect(await code('people.invite', { ...ANN, email: 'bo' + '@' })).toMatchObject({ code: 'invalid_email' });
    expect(await code('people.invite', { ...ANN, email: 'bo@example.com', role: 'admin' })).toMatchObject({ code: 'invalid_role' });
    expect(await code('people.invite', { ...ANN, email: 'bo@example.com', site: 'nowhere' })).toMatchObject({ code: 'site_not_found' });
    expect(await code('people.invite', { ...ANN, email: 'bo@example.com', role: 'read' })).toMatchObject({ code: 'invalid_input' });
    expect(await code('people.invite', { id: 'per_none' })).toMatchObject({ code: 'person_not_found' });
    expect(await code('people.signOut', {})).toMatchObject({ code: 'invalid_input' });
    expect((await env.ok('people.list')).people).toHaveLength(1);
  });

  it('sees on a site who may work there', async () => {
    await env.ok('site.create', { slug: 'other', name: 'Other' });
    await env.ok('people.invite', ANN);
    await env.ok('people.invite', { name: 'Bo', email: 'bo@example.com', role: 'publish', site: 'other' });
    await env.ok('people.invite', { name: 'Cy', email: 'cy@example.com', role: 'admin' });
    const names = async (input = {}) => (await env.ok('people.list', input)).people.map((p: any) => p.name).sort();
    expect(await names()).toEqual(['Ann Miller', 'Bo', 'Cy']);
    expect(await names({ site: 'demo' })).toEqual(['Ann Miller', 'Cy']);
  });
});

describe('a backup that is put back', () => {
  it('brings back the people, links and sessions of its day, and people.signOut {"everybody":true} ends them', async () => {
    const { b, id, email } = await join();
    const { link } = await env.ok('people.invite', { ...ANN, email: 'bo@example.com' });
    const { db } = env.platform.instance;
    const saved = ['people', 'sessions'].map((t) => [t, db.all<Record<string, any>>(`SELECT * FROM ${t}`)] as const);
    await env.ok('people.remove', { id });
    expect((await b.cmd('auth.whoami')).status).toBe(401);
    for (const [t, rows] of saved) { db.run(`DELETE FROM ${t}`); for (const r of rows) db.run(`INSERT INTO ${t}(${Object.keys(r).join()}) VALUES(${Object.keys(r).map(() => '?').join()})`, ...Object.values(r)); }
    expect((await b.cmd('auth.whoami')).ok).toBe(true);
    expect((await env.ok('people.signOut', { everybody: true })).signedOut).toHaveLength(2);
    expect((await b.cmd('auth.whoami')).status).toBe(401);
    expect((await browser().accept(link)).status).toBe(410);
    // The password is that of the backup.
    expect((await browser().signIn(email, PASSWORD)).status).toBe(200);
  });
});

describe('an installation', () => {
  it('from an older version gets the tables, and its tokens go on working', async () => {
    const key = env.token(['publish']);
    const { db } = env.platform.instance;
    db.exec("DROP TABLE people; DROP TABLE sessions; UPDATE meta SET value='2' WHERE key='schema_steps'");
    const upgraded = new Instance(db);
    expect(upgraded.verify(key)).toMatchObject({ scopes: ['publish'] });
    await join();
    expect((await env.ok('people.list')).people).toHaveLength(1);
  });

  it('says on the sign-in page whether anybody has a password yet', async () => {
    expect(metaOf(await browser().open(), 'kz-sign-in')).toBe('token');
    await env.ok('people.invite', ANN);
    expect(metaOf(await browser().open(), 'kz-sign-in')).toBe('token');
    await join({ email: 'bo@example.com' });
    expect(metaOf(await browser().open(), 'kz-sign-in')).toBeUndefined();
  });

  it('makes the first person on the set-up page, signs them in, and still hands out a token for machines', async () => {
    const empty = await makeEnv({ site: false });
    try {
      empty.platform.opts.setupKey = 'secret';
      const post = (more: Record<string, string>) => empty.app.request('https://new.test/_kz/setup', { method: 'POST', headers: { host: 'new.test' }, body: new URLSearchParams({ key: 'secret', name: 'Rose Studio', slug: 'rose', ...more }) });
      const me = { person: 'Ann Miller', email: 'ann@example.com', password: PASSWORD };
      for (const [bad, text] of [[{ person: 'Ann' }, 'fill in your name, email and password'], [{ ...me, password: 'short' }, 'at least 12 characters'], [{ ...me, email: 'ann' }, 'is not an email address'], [{ ...me, slug: 'Not a slug' }, 'slug'], [{ ...me, key: 'wrong' }, 'setup key is wrong']] as const) {
        const html = await (await post(bad as Record<string, string>)).text();
        expect(html).toContain(text);
        expect(html).not.toContain(PASSWORD);
        expect([empty.platform.people.list(), empty.platform.instance.sites()]).toEqual([[], []]);
      }
      const done = await post(me);
      const html = await done.text();
      expect(done.status, html).toBe(200);
      expect(html).toContain('You are signed in as <strong>ann@example.com</strong>');
      expect(html).toMatch(/kz_[A-Za-z0-9_-]{20,}/);
      const cookie = done.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
      empty.platform.ports.assets.admin = env.platform.ports.assets.admin;
      const page = await empty.app.request('https://new.test/admin/', { headers: { host: 'new.test', cookie, ...PAGE } });
      const key = metaOf(await page.text(), 'kz-session')!;
      const me2 = await empty.app.request('https://new.test/api/cmd/auth.whoami', { method: 'POST', headers: { host: 'new.test', cookie, 'content-type': 'application/json', ...SCRIPT, 'x-keelzen-session': key }, body: '{}' });
      expect(((await me2.json()) as any).data).toMatchObject({ email: 'ann@example.com', scopes: ['admin'], site: null });
      expect(empty.platform.people.list()).toMatchObject([{ name: 'Ann Miller', role: 'admin', site: null, hasPassword: true, devices: 1 }]);
      expect(empty.platform.setupOpen).toBe(false);
    } finally { empty.close(); }
  });
});

it('a person is the actor of a command only through a session, so nobody can name one', async () => {
  const { id } = await join();
  const actor: Actor = { ...ADMIN, id, name: 'Ann Miller' };
  expect(await env.ok('auth.whoami', {}, actor)).not.toHaveProperty('email');
});
