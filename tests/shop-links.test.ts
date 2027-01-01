// The page on which a buyer who has lost the link gets those of all orders of an email address again: what it says and to whom, its limits, the one email, and its place in the day of the mail service.
// Against the practice PayPal (scripts/paypal-practice.mjs), with a set clock. The emails that go out by themselves are in shop-updates.test.ts.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNodePlatform } from '../src/adapters/node/platform.js';
import { hostMail } from '../src/adapters/workers/email.js';
import { t } from '../src/i18n/access.js';
import { freePort, makeEnv, withoutPractice, type Env } from './helpers.js';
import { release as releaseOf, releases } from './releases.js';
import { simDir } from './workers-sim.js';

const { startPractice } = await import(new URL('../scripts/paypal-practice.mjs', import.meta.url).href);
const PAGE = '/_kz/shop/downloads', MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = '2027-01-31T09:00:00.000Z', TOMORROW = '2027-02-01T00:05:00.000Z';
const RESEND = { provider: 'resend', from: 'Demo Salon <shop@example.com>', to: ['owner@example.com'], secret: 're_0123456789abcdef' };

let env: Env, paypal: any, clock: { now: Date };
/** What the page has left for after its answer. */
let later: (() => unknown)[] = [];
const cleaners: (() => unknown)[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const c of cleaners.splice(0).reverse()) await c(); env?.close(); await paypal?.stop(); paypal = undefined; });

const wait = (ms: number) => { clock.now = new Date(clock.now.getTime() + ms); };
async function release(product: string, version: string, notify = false) {
  await env.ok('products.versions.upload', { product, version, file: `${product}.zip`, index: 0, data: Buffer.from(`${product} ${version}`).toString('base64'), done: true });
  await env.ok('products.versions.release', { product, version, notify });
}
/** A published site that sells a guide in version 1.0.0 and an atlas in version 2.0.0. */
async function shop({ locales = ['en', 'de'], mail = true } = {}) {
  clock = { now: new Date(START) };
  later = [];
  paypal = await startPractice();
  env = await makeEnv({ now: () => clock.now, paypal: paypal.url, locales });
  vi.spyOn(env.platform, 'log').mockImplementation(() => undefined);
  const { runner } = env.platform.ports, defer = runner.defer.bind(runner);
  vi.spyOn(runner, 'defer').mockImplementation((name, task) => { if (name === 'shop-links') later.push(task); else defer(name, task); });
  for (const [id, name, version] of [['guide', 'Repair guide', '1.0.0'], ['atlas', 'Road atlas', '2.0.0']] as const) {
    await env.ok('products.set', { id, name, currency: 'USD', price: 4900 });
    await release(id, version);
    await env.ok('products.set', { id, onSale: true });
  }
  await env.ok('site.update', { patch: { business: { email: 'hello@example.com' } } });
  await env.ok('publish', {});
  if (mail) await env.ok('notifications.set', RESEND);
}
/** An email service of the kind of Resend. `used`: so many of the 100 of today went out before. `down`: it does not answer. */
function service(used = 0) {
  const got: any[] = [], days = new Map([[clock.now.toISOString().slice(0, 10), used]]), it = { down: false, got, links: () => got.filter((m) => m.subject.startsWith('Your downloads')), to: (who: string) => got.filter((m) => m.to.includes(who)) };
  env.platform.notifier.fetchImpl = (async (_: string, init: any) => {
    if (it.down) return new Response('busy', { status: 503 });
    const day = clock.now.toISOString().slice(0, 10), n = (days.get(day) ?? 0) + 1;
    days.set(day, n);
    got.push(JSON.parse(init.body));
    return Response.json({ id: '1' }, { headers: { 'x-resend-daily-quota': String(n) } });
  }) as any;
  return it;
}

let ip = 0;
const post = (at: string, fields: Record<string, string>, { from = `198.51.100.${++ip % 250}`, host = 'demo.test' } = {}) =>
  env.app.request(at, { method: 'POST', headers: { host, 'content-type': 'application/x-www-form-urlencoded', 'x-test-ip': from }, body: new URLSearchParams(fields).toString() });
const html = async (at: string, host?: string) => (await env.get(at, host)).text();
const begin = async (email: string, { product = 'guide', lang = 'en', from = undefined as string | undefined } = {}) => {
  const form = await html(`/_kz/shop/checkout?product=${product}&lang=${lang}`), fields = Object.fromEntries([...form.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
  const r = await post('/_kz/shop/checkout', { ...fields, email }, { from });
  expect(r.status, await r.clone().text()).toBe(303);
  return paypal.orders.get(new URL(r.headers.get('location')!).searchParams.get('token'));
};
const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((r) => setTimeout(r, 10))) if (await ok()) return; throw new Error(`timed out waiting: ${what}`); };
const order = (id: string) => env.ok('orders.get', { id });
/** Buys and pays, and waits until both emails of the order were tried. */
async function buy(email: string, o: { product?: string; lang?: string } = {}): Promise<{ id: string; home: string }> {
  const theirs = await begin(email, o), back = new URL(paypal.choose(theirs, 'pay')), home = (await env.get(back.pathname + back.search)).headers.get('location')!, id = theirs.purchase_units[0].custom_id;
  await until('the emails of the order', async () => { const { emails: { buyer, seller } } = await order(id); return (buyer.status !== 'waiting' || buyer.error) && (seller.status !== 'waiting' || seller.error); });
  wait(MINUTE);
  return { id, home };
}
const afterwards = async () => { for (const task of later.splice(0)) await task(); };
/** Asks on the page, and lets the server do what it does after the answer. */
async function ask(email: string, o: { from?: string; host?: string } = {}) { const r = await post(PAGE, { email, lang: 'en' }, o); await afterwards(); return r.status; }
const linksOf = async (id: string) => (await order(id)).emails.links;
const waitingRows = () => env.platform.site('demo').db.all<{ kind: string; address: string; due_at: string }>("SELECT kind, address, due_at FROM shop_mails WHERE due_at IS NOT NULL AND kind='links' ORDER BY id");
const logged = () => vi.mocked(env.platform.log).mock.calls.map(([, , about]) => about as any).filter((x) => x?.text && x.subject.startsWith('Your downloads'));

describe('the email with the links', () => {
  it('goes out once, with every paid order of the address: product, number, newest version of its own, end of the updates, and a link that opens it', async () => {
    await shop();
    const mail = service(), guide = await buy('Jo.Buyer@Example.com');
    await env.ok('orders.update', { id: guide.id, updatesUntil: '2020-01-01' });
    wait(HOUR);
    await release('guide', '1.1.0');
    const atlas = await buy('jo.buyer@example.com', { product: 'atlas' }), other = await buy('other@example.com');
    await begin('jo.buyer@example.com');
    expect(await linksOf(guide.id)).toBeNull();
    expect(await ask(' jo.BUYER@example.com ')).toBe(303);

    expect(mail.links()).toHaveLength(1);
    const { to, reply_to: replyTo, subject, text, html: shown } = mail.links()[0], at = (home: string) => `${/https?:\/\/[^/\s]+/.exec(text)![0]}${home}`;
    expect([to, replyTo, subject]).toEqual([['jo.buyer@example.com'], 'hello@example.com', 'Your downloads | Demo Salon']);
    const test = t('en', 'shop.test'), blocks = text.split('\n\n');
    expect(blocks[1]).toBe(`Road atlas · ${test}\n${at(atlas.home)}\n${t('en', 'shop.receipt.number')}: 2\nNewest version for this order: 2.0.0\n${t('en', 'shop.receipt.updates')}: January 31, 2028`);
    expect(blocks[2]).toBe(`Repair guide · ${test}\n${at(guide.home)}\n${t('en', 'shop.receipt.number')}: 1\nNewest version for this order: 1.0.0\n${t('en', 'shop.receipt.updates')}: January 31, 2027`);
    expect(text).toContain('hello@example.com');
    for (const home of [atlas.home, guide.home]) {
      expect(shown).toContain(`${home}"`);
      expect(await html(home)).toContain(t('en', 'shop.receipt'));
    }
    for (const no of ['$', other.home]) expect(text).not.toContain(no);
    expect([(await env.get(`${guide.home}/1.0.0/guide.zip`)).status, (await env.get(`${guide.home}/1.1.0/guide.zip`)).status]).toEqual([200, 404]);

    expect(await linksOf(guide.id)).toMatchObject({ status: 'sent', attempts: 1, error: null });
    expect(await linksOf(other.id)).toBeNull();
    expect((await env.ok('orders.list', { look: true })).orders).toEqual([]);
  });

  it('follows what has happened to an order: a refund, a corrected address, another link', async () => {
    await shop();
    const mail = service(), back = await buy('back@example.com'), wrong = await buy('wrong@example.com'), moved = await buy('moved@example.com');
    await release('guide', '1.1.0');
    wait(HOUR);
    expect((await env.ok('orders.refund', { id: back.id, amount: 4900, currency: 'USD' })).status).toBe('refunded');
    wait(HOUR);
    await release('guide', '1.2.0');
    await ask('back@example.com');
    expect(mail.links()[0].text).toMatch(/Newest version for this order: 1\.1\.0\n[^\n]*: January 31, 2027\n/);
    expect(mail.links()[0].text).toContain(`${t('en', 'shop.receipt.refunded')}: January 31, 2027`);

    // Asked for with the former address while the service was down, and corrected before the email went out.
    mail.down = true;
    await ask('wrong@example.com');
    expect(await linksOf(wrong.id)).toMatchObject({ status: 'waiting', attempts: 1 });
    await env.ok('orders.update', { id: wrong.id, email: 'right@example.com' });
    mail.down = false;
    wait(5 * MINUTE);
    await env.platform.mails.tick();
    expect([mail.links().length, waitingRows()]).toEqual([1, []]);
    await ask('wrong@example.com');
    expect(mail.links()).toHaveLength(1);
    await ask('right@example.com');
    expect(mail.links()[1].to).toEqual(['right@example.com']);

    await env.ok('orders.resend', { id: moved.id, newLink: true });
    await ask('moved@example.com');
    const [now] = /\/_kz\/shop\/o\/\S+/.exec(mail.links()[2].text)!;
    expect([now === moved.home, (await env.get(now)).status, (await env.get(moved.home)).status]).toEqual([false, 200, 404]);
  });

  it('has a renewal only as a part of its order, goes to who wants no notices, and says when there is nothing to download', async () => {
    await shop();
    const mail = service(), { id, home } = await buy('first@example.com');
    const form = await html(home), again = await post(`${home}/renew`, { price: /name="price" value="([^"]+)"/.exec(form)![1]! }), theirs = paypal.orders.get(new URL(again.headers.get('location')!).searchParams.get('token'));
    const u = new URL(paypal.choose(theirs, 'pay'));
    await env.get(u.pathname + u.search);
    await env.ok('orders.update', { id, email: 'second@example.com' });
    await ask('first@example.com');
    expect(mail.links()).toEqual([]); // the renewal still has this address
    env.platform.mails.decline(env.platform.site('demo'), { product: 'guide', email: 'second@example.com' }, true);
    await env.ok('products.set', { id: 'guide', onSale: false });
    await env.ok('products.versions.withdraw', { product: 'guide', version: '1.0.0' });
    await ask('second@example.com');
    expect(mail.links()).toHaveLength(1);
    expect(mail.links()[0].text.match(/\/_kz\/shop\/o\//g)).toHaveLength(1);
    expect(mail.links()[0].text).toContain('Newest version for this order: nothing to download at the moment');
  });

  it('has no order of a test once the site runs without it, and no real order in the log of the server', async () => {
    await shop({ mail: false });
    const real = await withoutPractice(env, () => env.ok('orders.add', { product: 'atlas', email: 'jo@example.com', send: false }));
    await ask('jo@example.com');
    expect([logged(), await linksOf(real.id)]).toEqual([[], null]);
    const { home } = await buy('jo@example.com');
    await ask('jo@example.com');
    expect(logged()).toHaveLength(1);
    expect([logged()[0].text.includes(home), logged()[0].text.includes('Road atlas')]).toEqual([true, false]);

    await env.ok('notifications.set', RESEND);
    const mail = service();
    await withoutPractice(env, () => ask('jo@example.com'));
    expect(mail.links()).toHaveLength(1);
    expect([mail.links()[0].text.includes('Road atlas'), mail.links()[0].text.includes(home)]).toEqual([true, false]);
  });

  it('is in each of the nine languages, and two orders with their links are in the part of it that the log shows', async () => {
    const locales = ['en', 'de', 'es', 'fr', 'hi', 'ja', 'nb', 'vi', 'zh'];
    await shop({ locales, mail: false });
    for (const lang of locales) {
      const email = `${lang}@example.com`, homes = [(await buy(email, { lang })).home, (await buy(email, { lang, product: 'atlas' })).home];
      const form = await html(`${PAGE}?lang=${lang}`), sent = await html(`${PAGE}?sent=1&lang=${lang}`);
      for (const key of ['shop.links', 'shop.links.intro', 'shop.links.send']) expect(form, lang).toContain(t(lang, key));
      for (const key of ['shop.links.sent', 'shop.links.sent.text', 'shop.links.sent.try', 'shop.links.other']) expect(sent, lang).toContain(t(lang, key));
      expect(sent).toContain('<a href="mailto:hello@example.com">hello@example.com</a>');
      await ask(email);
      const { subject, text } = vi.mocked(env.platform.log).mock.calls.map(([, , x]) => x as any).filter((x) => x?.text).at(-1);
      expect(subject).toContain(t(lang, 'shop.links.subject'));
      expect([text.length <= 2000, ...homes.map((h) => text.includes(h)), text.split(t(lang, 'shop.links.version')).length, text.includes('shop.')], lang).toEqual([true, true, true, 3, false]);
    }
  });
});

describe('the page', () => {
  it('gives the same answer for an address with orders, without, with an unfinished purchase only, and with its limit used up, and looks no order up before it', async () => {
    await shop();
    const mail = service(), { home } = await buy('has@example.com');
    await buy('often@example.com');
    await begin('begun@example.com');
    for (let i = 0; i < 3; i++) await ask('often@example.com');
    const sent = mail.links().length, { db } = env.platform.site('demo'), asked: string[] = [];
    for (const how of ['all', 'get', 'run'] as const) { const real = (db as any)[how].bind(db); vi.spyOn(db as any, how).mockImplementation((...a: any[]) => { asked.push(a[0]); return real(...a); }); }
    const answers: unknown[] = [], looksUp = () => asked.filter((sql) => /\b(orders|shop_mails)\b/.test(sql)).length;
    for (const email of ['has@example.com', 'nobody@example.com', 'begun@example.com', 'often@example.com']) {
      asked.length = 0;
      const r = await post(PAGE, { email, lang: 'en' }), to = r.headers.get('location')!, page = await env.get(to);
      const said = { status: r.status, headers: [...r.headers], body: await r.text(), then: { status: page.status, headers: [...page.headers], body: await page.text() } };
      expect([r.status, to, page.status, looksUp()], email).toEqual([303, `${PAGE}?sent=1&lang=en`, 200, 0]);
      for (const no of [email, home, '/shop/o/', 'Repair guide']) expect(JSON.stringify(said)).not.toContain(no);
      answers.push(said);
      expect(later).toHaveLength(1);
      await afterwards();
      expect(looksUp() > 0, email).toBe(email !== 'often@example.com');
    }
    for (const a of answers) expect(a).toEqual(answers[0]);
    expect((answers[0] as any).then.body).toContain('If there is an order with this address, an email with the links is on its way.');
    expect(Object.fromEntries((answers[0] as any).headers)).toMatchObject({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' });
    expect(mail.links().slice(sent).map((m) => m.to)).toEqual([['has@example.com']]);

    // The address is stored nowhere but in the row of the email, and is in no log.
    expect(JSON.stringify(db.all('SELECT key FROM rate_limits'))).not.toContain('@');
    expect(JSON.stringify(vi.mocked(env.platform.log).mock.calls)).not.toMatch(/(has|nobody|begun|often)@/);
  });

  it('finds the orders of an address by the index', async () => {
    await shop();
    const plan = (sql: string) => env.platform.site('demo').db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, 'x').map((r) => r.detail).join();
    expect(plan("SELECT * FROM orders WHERE lower(email)=? AND kind='new' AND order_at IS NOT NULL ORDER BY number DESC")).toContain('orders_email');
    expect(plan("SELECT id FROM shop_mails WHERE kind='links' AND address=? AND due_at IS NOT NULL LIMIT 1")).toContain('shop_mails_links');
    expect(plan("SELECT COUNT(*) AS n FROM shop_mails WHERE kind='links' AND sent_at>=?")).toContain('shop_mails_links_sent');
  });

  it('is there as soon as there is a product, also off sale, in the language that was asked for, and the page of a link that does not work leads to it', async () => {
    clock = { now: new Date(START) };
    env = await makeEnv({ locales: ['en', 'de'], now: () => clock.now });
    expect((await env.get(PAGE)).status).toBe(503);
    await env.ok('publish', {});
    const none = await env.get(PAGE), dead = '/_kz/shop/o/nothing';
    expect([none.status, await none.text()]).toEqual([404, await html('/_kz/shop/checkout?product=none')]);
    expect(await html(dead)).not.toContain(PAGE);
    await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900 });
    await env.ok('notifications.set', RESEND);
    const form = await html(`${PAGE}?lang=de`);
    expect([(await env.get(PAGE)).status, form.includes('<html lang="de"'), form.includes('>Links zusenden</button>'), form.match(/<input(?! type="hidden")/g)?.length]).toEqual([200, true, true, 1]);
    expect(await html(dead)).toContain(`href="${PAGE}?lang=en"`);
    const bad = await post(PAGE, { email: 'no-address', lang: 'de' }), said = await bad.text();
    expect([bad.status, said.includes(t('de', 'lead.err.email')), said.includes('no-address')]).toEqual([400, true, false]);
  });

  it('has no form and promises nothing while no email reaches buyers, and names the contact', async () => {
    await shop({ mail: false });
    await env.ok('site.domains.add', { domain: 'www.example.com' });
    const { id } = await buy('jo@example.com'), host = 'www.example.com', before = vi.mocked(env.platform.log).mock.calls.length;
    (env.platform.ports as any).email = hostMail({ send: async () => ({ messageId: '1' }) } as any);
    const off = async (why: string, contact: string | RegExp) => {
      for (const r of [await env.get(PAGE, host), await env.get(`${PAGE}?sent=1`, host), await post(PAGE, { email: 'jo@example.com', lang: 'en' }, { host })]) {
        const said = await r.text();
        expect([r.status, said.includes('<form'), said.includes('on its way'), said.includes('cannot send the links by email')], why).toEqual([200, false, false, true]);
        expect(said, why).toMatch(contact);
      }
      expect([later, await linksOf(id)], why).toEqual([[], null]);
    };
    for (const cfg of [{ provider: 'none' }, { provider: 'log' }, { provider: 'webhook', secret: 'https://hooks.example.com/x' }, { provider: 'cloudflare', from: 'Shop <shop@example.com>', secret: null }]) {
      await env.ok('notifications.set', cfg);
      await off(cfg.provider, /Write to <a href="mailto:hello@example\.com">hello@example\.com<\/a> and give the email address/);
    }
    expect(vi.mocked(env.platform.log).mock.calls.slice(before).filter(([, , x]) => (x as any)?.text)).toEqual([]);
    // On one's own computer the emails of a try can be read in the log, so there the form is shown.
    await env.ok('notifications.set', { provider: 'none' });
    expect(await html(PAGE, 'localhost:8080')).toContain('<form');
    for (const [business, contact] of [[{ email: null, phone: '+15555550123' }, /Call <a href="tel:[^"]+">[^<]+<\/a> and give/], [{ email: null, phone: null }, /Write to the seller and give the email address/]] as const) {
      await env.ok('site.update', { patch: { business } });
      await env.ok('publish', {});
      await off('contact', contact);
    }
  });
});

describe('the limits', () => {
  it('of an address: the 4th request within an hour and the 6th within 24 hours send nothing', async () => {
    await shop();
    const mail = service();
    await buy('jo@example.com');
    const sent = async () => { expect(await ask('Jo@example.com')).toBe(303); wait(MINUTE); return mail.links().length; };
    expect([await sent(), await sent(), await sent(), await sent()]).toEqual([1, 2, 3, 3]);
    await buy('kim@example.com');
    const kims = async () => { await ask('kim@example.com'); wait(MINUTE); return mail.links().filter((m) => m.to[0] === 'kim@example.com').length; };
    expect([await kims(), await kims(), await kims()]).toEqual([1, 2, 3]);
    wait(HOUR);
    expect([await kims(), await kims()]).toEqual([4, 5]);
    wait(HOUR);
    expect(await kims()).toBe(5);
    wait(DAY);
    expect(await kims()).toBe(6);
  });

  it('of a visitor: the 11th request within 10 minutes gets 429, whatever the address, and the checkout still works', async () => {
    await shop();
    service();
    const from = '203.0.113.50';
    for (let i = 0; i < 10; i++) expect(await ask(`a${i}@example.com`, { from })).toBe(303);
    const r = await post(PAGE, { email: 'a11@example.com', lang: 'en' }, { from }), said = await r.text();
    expect([r.status, said.includes(t('en', 'shop.err.rate')), said.includes('a11@'), later]).toEqual([429, true, false, []]);
    await begin('a11@example.com', { from });
    expect(await ask('a11@example.com')).toBe(303);
    wait(10 * MINUTE);
    expect(await ask('a11@example.com', { from })).toBe(303);
  });
});

describe('the day of the mail service', () => {
  it('keeps the last ten emails for receipts: requests after that wait for the next day, one for an address, and go out before the notices', async () => {
    await shop();
    await buy('early@example.com'); // tried with no service yet
    const mail = service(88), { id } = await buy('jo@example.com');
    await until('both are out', () => mail.got.length === 2);
    for (let i = 0; i < 2; i++) await ask('jo@example.com');
    expect([mail.links(), await linksOf(id)]).toEqual([[], expect.objectContaining({ status: 'waiting', attempts: 0, nextTryAt: TOMORROW })]);
    await ask('early@example.com');
    expect(waitingRows().map((r) => [r.address, r.due_at])).toEqual([['jo@example.com', TOMORROW], ['early@example.com', TOMORROW]]);
    await buy('new@example.com');
    expect(mail.to('new@example.com')).toHaveLength(1);
    await env.platform.mails.tick();
    expect(mail.links()).toEqual([]);

    await release('guide', '1.1.0', true);
    clock.now = new Date(Date.parse(TOMORROW) + MINUTE);
    const { db } = env.platform.site('demo');
    db.run("UPDATE shop_mails SET due_at=? WHERE due_at IS NOT NULL", TOMORROW);
    db.run("INSERT INTO shop_mails(order_id, kind, created_at, due_at) VALUES(?,'buyer',?,?)", id, TOMORROW, TOMORROW);
    mail.got.length = 0;
    await env.platform.mails.tick();
    const kinds = mail.got.filter((m) => m.to[0] !== 'owner@example.com').map((m) => (m.subject.startsWith('Your downloads') ? 'links' : /1\.1\.0/.test(m.subject) ? 'notice' : 'receipt'));
    expect([kinds[0], kinds.filter((k) => k === 'links').length, kinds.join()]).toEqual(['receipt', 2, expect.stringMatching(/^(receipt,)+links,links(,notice)+$/)]);
  });

  it('sends what is asked for at once, also for two at the same moment and while the clock goes on, without waiting for the timer', async () => {
    await shop();
    const mail = service();
    for (const who of ['a', 'b']) await buy(`${who}@example.com`);
    let ms = 0;
    vi.spyOn(env.platform, 'now').mockImplementation(() => new Date(clock.now.getTime() + ms++));
    for (const who of ['a', 'b']) await post(PAGE, { email: `${who}@example.com`, lang: 'en' });
    await Promise.all(later.splice(0).map((task) => task()));
    await until('both are out', () => mail.links().length === 2);
    expect([mail.links().map((m) => m.to[0]), waitingRows()]).toEqual([['a@example.com', 'b@example.com'], []]);
  });

  it('sends a small group at a time when many have waited for the day, and the timer goes on with the rest', async () => {
    await shop();
    const mail = service(), { id } = await buy('a@example.com'), { db } = env.platform.site('demo'), many = Array.from({ length: 9 }, (_, i) => `w${i}@example.com`);
    for (const email of many) {
      await env.ok('orders.add', { product: 'guide', email, send: false });
      db.run("INSERT INTO shop_mails(order_id, kind, created_at, due_at, address) VALUES(?,'links',?,?,?)", id, START, START, email);
    }
    await ask('a@example.com');
    expect([mail.links().length, waitingRows().length]).toEqual([8, 2]);
    await env.platform.mails.tick();
    expect([mail.links().map((m) => m.to[0]), waitingRows()]).toEqual([[...many, 'a@example.com'], []]);
  });

  it('has 50 of these emails at most, and the 51st waits; one that waits for seven days is given up', async () => {
    await shop();
    const mail = service(), [a, b, c] = [await buy('a@example.com'), await buy('b@example.com'), await buy('c@example.com')], { db } = env.platform.site('demo');
    for (let i = 0; i < 49; i++) db.run("INSERT INTO shop_mails(order_id, kind, created_at, sent_at, address) VALUES(?,'links',?,?,?)", a.id, START, START, `x${i}@example.com`);
    // Both at the same time: the count holds all the same.
    for (const email of ['a@example.com', 'b@example.com']) await post(PAGE, { email, lang: 'en' });
    await Promise.all(later.splice(0).map((task) => task()));
    await env.platform.mails.tick();
    expect([mail.links().length, await linksOf(a.id), await linksOf(b.id)]).toEqual([1, expect.objectContaining({ status: 'sent' }), expect.objectContaining({ status: 'waiting', attempts: 0, nextTryAt: TOMORROW })]);
    await env.ok('orders.resend', { id: b.id });
    expect(mail.to('b@example.com')).toHaveLength(2);
    clock.now = new Date(Date.parse(TOMORROW) + MINUTE);
    await env.platform.mails.tick();
    expect(await linksOf(b.id)).toMatchObject({ status: 'sent' });

    mail.down = true;
    await ask('c@example.com');
    wait(8 * DAY);
    await env.platform.mails.tick();
    expect(await linksOf(c.id)).toMatchObject({ status: 'failed', error: expect.stringContaining('Gave up after seven days') });
    expect((await env.ok('orders.list', { look: true })).orders).toEqual([]);
  });
});

const before = 'v1.0.11';
it.skipIf(!(await releases()).includes(before))('an email with links that waits goes out in the release before as the usual one of the newest order, and the way up again is open', async () => {
  await shop({ mail: false });
  await buy('jo@example.com');
  const { id, home } = await buy('Jo@example.com');
  env.platform.site('demo').setMeta('shop.mail.held', '2099-01-01T00:00:00.000Z');
  await ask('jo@example.com');
  expect(waitingRows()).toHaveLength(1);

  const old = await releaseOf(before), d = simDir(), data = path.join(d.dir, 'data'), port = await freePort();
  cleaners.push(d.clean, old.clean);
  // Nothing waits between these two: the timer of this platform would take what is due.
  env.platform.site('demo').db.run("UPDATE shop_mails SET due_at='2020-01-01T00:00:00.000Z' WHERE kind='links'");
  fs.cpSync(env.dir, data, { recursive: true });
  const child = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/entry/cli.ts', 'serve', '--port', String(port)], { cwd: old.dir, env: { ...process.env, KEELZEN_DATA: data, KEELZEN_IMAGES: 'none', KEELZEN_PAYPAL_URL: paypal.url }, stdio: ['ignore', 'pipe', 'pipe'] });
  const ended = new Promise((done) => child.once('exit', done)), stop = async () => { child.kill(); await ended; };
  cleaners.push(stop);
  let out = '';
  for (const from of [child.stdout, child.stderr]) from.on('data', (x) => { out += x; });
  const mails = () => out.split('\n').filter((x) => x.includes('(log provider)')).map((x) => JSON.parse(x));
  // It has to start first, and its timer runs every 15 seconds.
  for (const end = Date.now() + 180_000; !mails().length && !out.includes('"level":"error"') && child.exitCode === null && Date.now() < end;) await new Promise((r) => setTimeout(r, 200));
  expect(mails(), out).toHaveLength(1);
  expect([mails()[0].to, mails()[0].subject.startsWith('Your download: Repair guide'), mails()[0].text.includes(home), mails()[0].text.match(/\/_kz\/shop\/o\//g).length]).toEqual(['Jo@example.com', true, true, 1]);
  expect((await fetch(`http://127.0.0.1:${port}${PAGE}`, { headers: { host: 'demo.test' } })).status).toBe(404);
  await stop();

  const { platform, runner } = await createNodePlatform({ dataDir: data, images: 'none', quiet: true });
  cleaners.push(() => { runner.stopAll(); platform.closeAll(); platform.ports.instanceDb.close(); });
  expect(platform.mails.linksState(platform.site('demo'), 'jo@example.com')).toMatchObject({ status: 'sent', error: null });
  expect(platform.site('demo').db.get<{ number: number }>('SELECT number FROM orders WHERE id=?', id)).toEqual({ number: 2 });
}, 300_000);
