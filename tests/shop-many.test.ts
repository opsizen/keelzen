// Many clicks, by a person or a machine: the same form makes one purchase, what nobody pays holds up no order and does not pile up, and no buyer is refused for it. Against the practice PayPal
// (scripts/paypal-practice.mjs) with a set clock. How an unfinished purchase becomes an order or goes away is in shop-unfinished.test.ts.
import crypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportSite } from '../src/export/static.js';
import { ADMIN, makeEnv, released, type Env } from './helpers.js';

const { startPractice } = await import(new URL('../scripts/paypal-practice.mjs', import.meta.url).href);
const MINUTE = 60_000, HOUR = 60 * MINUTE, CHECKOUT = '/_kz/shop/checkout', BUYER = 'jo.buyer@example.com';

let env: Env, paypal: any, clock: { now: Date }, log: any;
afterEach(async () => { vi.restoreAllMocks(); env?.close(); await paypal?.stop(); paypal = undefined; });

/** A published website that sells the guide for $49. */
async function start(product: object = {}) {
  clock = { now: new Date('2027-03-01T09:00:00Z') };
  paypal = await startPractice();
  env = await makeEnv({ now: () => clock.now, paypal: paypal.url });
  log = vi.spyOn(env.platform, 'log').mockImplementation(() => undefined);
  await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900, renewalPrice: 2000, ...product });
  await released(env.ok, 'guide');
  await env.ok('products.set', { id: 'guide', onSale: true });
  await env.ok('publish', {});
}
const later = (ms: number) => { clock.now = new Date(clock.now.getTime() + ms); };
const tick = () => env.platform.shop.tick();
const db = () => env.platform.site('demo').db;
const unfinished = async (): Promise<any[]> => (await env.ok('orders.list', { unfinished: true })).orders;
const count = () => db().get<{ n: number }>('SELECT COUNT(*) AS n FROM orders WHERE order_at IS NULL')!.n;
const row = (id: string) => db().get<any>('SELECT * FROM orders WHERE id=?', id);
const ours = (theirs: any): string => theirs.purchase_units[0].custom_id;
const questions = (theirs?: any) => paypal.calls.filter((c: string) => (theirs ? c === `GET /v2/checkout/orders/${theirs.id}` : c.startsWith('GET /v2/checkout/orders/'))).length;
const left = async () => (await env.ok('products.get', { id: 'guide' })).launch.left;

const fieldsOf = (html: string): Record<string, string> => Object.fromEntries([...html.matchAll(/<input (?:type="hidden" name="(\w+)"|name="(code)"[^>]*?) value="([^"]*)"/g)].map((m) => [m[1] ?? m[2]!, m[3]!]));
let ip = 0;
const answer = async (r: Response) => ({ status: r.status, to: r.headers.get('location') ?? '', html: await r.text() });
const post = async (path: string, fields: Record<string, string>) =>
  answer(await env.app.request(path, { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/x-www-form-urlencoded', 'x-test-ip': `198.51.${100 + (++ip >> 8) % 100}.${ip % 256}` }, body: new URLSearchParams(fields).toString() }));
const get = async (path: string) => answer(await env.get(path));
const open = async (code = '') => fieldsOf((await get(`${CHECKOUT}?product=guide&lang=en${code && `&code=${code}`}`)).html);
const theirsOf = (to: string) => paypal.orders.get(new URL(to).searchParams.get('token'));
/** The browser goes where PayPal leads it, and on to the page of the order when it is paid. */
async function back(href: string) {
  const u = new URL(href), first = await get(u.pathname + u.search);
  return first.status === 303 ? { ...(await get(first.to)), home: first.to } : { ...first, home: '' };
}
async function toPayPal(email = BUYER) {
  const r = await post(CHECKOUT, { ...await open(), email });
  expect(r.status, r.html).toBe(303);
  return theirsOf(r.to);
}
const atPayPal = expect.stringContaining('/checkoutnow?token=');

describe('a form that is sent twice', () => {
  /** Sends it one after the other, or at the same moment, and says what came of it. */
  async function twice(path: string, fields: () => Promise<Record<string, string>>) {
    for (const together of [false, true]) {
      const [before, there] = [count(), paypal.orders.size], sent = await fields();
      const got = together ? await Promise.all([1, 2, 3].map(() => post(path, sent))) : [await post(path, sent), await post(path, sent), await post(path, sent)];
      expect(got.map((r) => [r.status, r.to]), `together: ${together}`).toEqual(Array(3).fill([303, got[0]!.to]));
      expect(got[0]!.to).toEqual(atPayPal);
      expect([count() - before, paypal.orders.size - there], `together: ${together}`).toEqual([1, 1]);
    }
  }

  it('makes one purchase and one order at PayPal, one click after the other and at the same moment, also with the last place and the last use of a code', async () => {
    await start({ launch: { price: 2900, places: 2 } });
    await twice(CHECKOUT, async () => ({ ...await open(), email: BUYER }));
    expect(await left()).toBe(0);
    await env.ok('discounts.create', { code: 'TWICE', percent: 50, uses: 2 });
    await twice(CHECKOUT, async () => ({ ...await open('TWICE'), email: BUYER }));
    expect(await env.ok('discounts.get', { code: 'TWICE' })).toMatchObject({ held: 2, left: 0 });
  });

  it('does the same for a renewal', async () => {
    await start();
    const { home } = await back(paypal.choose(await toPayPal(), 'pay'));
    await twice(`${home}/renew`, async () => fieldsOf((await get(home)).html));
    expect((await unfinished()).map((o) => o.kind)).toEqual(['renewal', 'renewal']);
  });

  it('tells both clicks when PayPal does not answer, and begins again with the next one', async () => {
    await start();
    const sent = { ...await open(), email: BUYER };
    paypal.tamper = () => { throw new Error('out of order'); };
    expect((await Promise.all([post(CHECKOUT, sent), post(CHECKOUT, sent)])).map((r) => [r.status, r.html.includes('No money was taken.')])).toEqual([[502, true], [502, true]]);
    expect(count()).toBe(0);
    paypal.tamper = undefined;
    expect((await post(CHECKOUT, sent)).to).toEqual(atPayPal);
    expect(count()).toBe(1);
  });

  it('with another email address makes a new purchase with it, which takes over the number, the launch place and the code, also while the first one still waits for PayPal', async () => {
    await start({ launch: { price: 2900, places: 1 } });
    await env.ok('discounts.create', { code: 'ONCE', percent: 50 });
    const sent = await open('ONCE'), wrong = await post(CHECKOUT, { ...sent, email: 'jo.byer@example.com' }), right = await post(CHECKOUT, { ...sent, email: BUYER });
    expect([wrong.status, right.status, right.to === wrong.to]).toEqual([303, 303, false]);
    expect((await post(CHECKOUT, { ...sent, email: BUYER })).to).toBe(right.to);
    expect(row(ours(theirsOf(wrong.to)))).toMatchObject({ form: null, pay_page: null, held_until: null });
    const paid = await back(paypal.choose(theirsOf(right.to), 'pay'));
    expect(paid.html).toContain('Paid. Thank you!');
    expect((await env.ok('orders.list')).orders).toMatchObject([{ email: BUYER, amount: 1450, launch: true, code: 'ONCE', status: 'paid' }]);

    const next = await open(), both = await Promise.all([post(CHECKOUT, { ...next, email: 'jo.byer@example.com' }), post(CHECKOUT, { ...next, email: BUYER })]);
    expect(both.map((r) => r.status)).toEqual([303, 303]);
    expect((await post(CHECKOUT, { ...next, email: BUYER })).to).toBe(both[1]!.to);
    expect(row(ours(theirsOf(both[1]!.to)))).toMatchObject({ email: BUYER, form: next.form });
  });

  it('leads to the page of the order once it is paid, or once the money was asked for, and nobody pays twice', async () => {
    await start();
    const sent = { ...await open(), email: BUYER }, theirs = theirsOf((await post(CHECKOUT, sent)).to);
    paypal.tamper = (o: any) => { if (o.purchase_units[0].payments) throw new Error('out of order'); return o; };
    await back(paypal.choose(theirs, 'pay'));
    expect(row(ours(theirs))).toMatchObject({ status: 'open', capture_at: expect.any(String), pay_page: null });
    for (const email of [BUYER, 'other@example.com']) {
      const asked = await post(CHECKOUT, { ...sent, email });
      expect([asked.status, asked.to.startsWith('/_kz/shop/return?')]).toEqual([303, true]);
      expect((await get(asked.to)).html).toContain('Please do not pay again.');
    }
    paypal.tamper = undefined;
    const { home } = await back(theirs.back);
    expect((await post(CHECKOUT, sent)).to).toBe(home);
    expect([paypal.orders.size, count()]).toEqual([1, 0]);
  });

  it('begins again when the first one was refused, or when PayPal takes no more money for it', async () => {
    await start();
    const sent = { ...await open(), email: BUYER }, refused = theirsOf((await post(CHECKOUT, sent)).to);
    await back(paypal.choose(refused, 'refused'));
    const second = await post(CHECKOUT, sent);
    expect([second.to, theirsOf(second.to) === refused]).toEqual([atPayPal, false]);
    later(3 * HOUR);
    const third = await post(CHECKOUT, sent);
    expect([third.to, third.to === second.to]).toEqual([atPayPal, false]);
    expect((await back(paypal.choose(theirsOf(third.to), 'pay'))).html).toContain('Paid. Thank you!');
  });

  it('holds the launch place again after the buyer has cancelled, and shows the price of now when somebody else has it', async () => {
    await start({ launch: { price: 2900, places: 1 } });
    const sent = { ...await open(), email: BUYER }, first = await post(CHECKOUT, sent);
    await back(paypal.choose(theirsOf(first.to), 'cancel'));
    expect(await left()).toBe(1);
    expect([(await post(CHECKOUT, sent)).to, await left()]).toEqual([first.to, 0]);
    await back(paypal.choose(theirsOf(first.to), 'cancel'));
    await toPayPal('quick@example.com');
    const over = await post(CHECKOUT, sent);
    expect([over.status, over.html.includes('It is now $49.')]).toEqual([409, true]);
  });

  it('works without a number too, as a page of an older release sends it', async () => {
    await start();
    const { form: _, ...old } = await open();
    for (const more of [{}, {}, { form: 'x' }] as Record<string, string>[]) expect((await post(CHECKOUT, { ...old, ...more, email: BUYER })).to).toEqual(atPayPal);
    expect([count(), paypal.orders.size]).toEqual([3, 3]);
    expect(db().get<{ n: number }>('SELECT COUNT(*) AS n FROM orders WHERE form IS NOT NULL OR pay_page IS NOT NULL')!.n).toBe(0);
  });

  it('is known by its number and never by the email address, and the address of the payment page is in no answer of a command, no log line and no export', async () => {
    await start();
    const first = await post(CHECKOUT, { ...await open(), email: BUYER }), second = await post(CHECKOUT, { ...await open(), email: BUYER }), id = ours(theirsOf(first.to));
    expect(first.to).not.toBe(second.to);
    expect((await unfinished()).map((o) => o.email)).toEqual([BUYER, BUYER]);
    expect(row(id).pay_page).toBe(first.to);

    const copy: string[] = [], seen: Record<string, unknown> = {};
    const look = async (when: string) => {
      for (const [cmd, input] of [['orders.list', { unfinished: true }], ['orders.list', {}], ['orders.export', {}], ['orders.get', { id }], ['orders.check', { id }], ['orders.update', { id, note: 'Seen' }], ['journal.list', {}], ['revisions.list', {}], ['products.get', { id: 'guide' }], ['paypal.get', {}], ['site.get', {}]] as const) seen[`${cmd} ${JSON.stringify(input)} ${when}`] = await env.run(cmd, input, ADMIN);
    };
    await look('open');
    await back(paypal.choose(theirsOf(first.to), 'pay'));
    await look('paid');
    await exportSite(env.platform, 'demo', async (_, body) => { copy.push(typeof body === 'string' ? body : Buffer.from(body).toString('latin1')); }, { origin: 'https://www.example.com' });
    for (const [where, what] of Object.entries({ ...seen, copy, log: log.mock.calls })) expect(JSON.stringify(what), where).not.toMatch(/checkoutnow|pay_?page/i);
    expect(row(id)).toMatchObject({ status: 'paid', pay_page: null });
  });
});

describe('the questions to PayPal', () => {
  it('are at most 20 for a purchase that nobody pays, at the times that docs/sell.md names, and none after it is gone', async () => {
    await start();
    const begun = clock.now.getTime(), theirs = await toPayPal(), at: number[] = [];
    for (let asked = 0; clock.now.getTime() - begun < 76 * HOUR;) {
      later(MINUTE);
      await tick();
      if (questions(theirs) > asked) { asked = questions(theirs); at.push((clock.now.getTime() - begun) / MINUTE); }
    }
    expect(at).toEqual([2, 5, 10, 20, 40, 70, 130, 250, ...[1, 2, 3, 4, 5].map((n) => 250 + n * 720), 73 * 60]);
    expect([questions(theirs) <= 20, count()]).toEqual([true, 0]);
  });

  it('find a payment that was approved without a return at the next of these times', async () => {
    await start();
    for (const [approved, paid] of [[1, 2], [25, 40], [100, 130], [140, 250], [300, 970]] as const) {
      const theirs = await toPayPal(), begun = clock.now.getTime(), to = async (minutes: number) => { while (clock.now.getTime() < begun + minutes * MINUTE) { later(MINUTE); await tick(); } };
      await to(approved);
      paypal.choose(theirs, 'pay');
      await to(paid - 1);
      expect(row(ours(theirs)).status, `${approved}`).toBe('open');
      await to(paid);
      expect(row(ours(theirs)).status, `${approved}`).toBe('paid');
    }
  });

  it('go on as before for a purchase whose money was asked for', async () => {
    await start();
    const theirs = await toPayPal();
    later(4 * HOUR);
    paypal.tamper = (o: any) => { if (o.purchase_units[0].payments) throw new Error('out of order'); return o; };
    await back(paypal.choose(theirs, 'pay'));
    expect(row(ours(theirs))).toMatchObject({ status: 'open', capture_at: expect.any(String) });
    expect(Date.parse(row(ours(theirs)).next_check_at) - clock.now.getTime()).toBeLessThanOrEqual(2 * HOUR);
    paypal.tamper = undefined;
    later(2 * HOUR);
    await tick();
    expect(row(ours(theirs)).status).toBe('paid');
  });

  it('are about orders and asked payments first, however many unfinished purchases are due before them', async () => {
    await start();
    // As on the free plan of Workers: ten in one run.
    (env.platform.ports.fetcher as any).perCall = 50;
    const [refund, asked] = [await toPayPal('refund@example.com'), await toPayPal('asked@example.com')];
    await back(paypal.choose(refund, 'pay'));
    for (let i = 0; i < 30; i++) await toPayPal(`${i}@example.com`);
    later(HOUR);
    paypal.tamper = () => { throw new Error('out of order'); };
    expect((await env.ok('orders.refund', { id: ours(refund), amount: 4900, currency: 'USD' })).refund.status).toBe('under_way');
    paypal.tamper = (o: any) => { if (o.purchase_units[0].payments) throw new Error('out of order'); return o; };
    await back(paypal.choose(asked, 'pay'));
    paypal.tamper = undefined;
    later(HOUR);
    paypal.calls.length = 0;
    await tick();
    expect([row(ours(refund)).status, row(ours(asked)).status]).toEqual(['refunded', 'paid']);
    const order = paypal.calls.filter((c: string) => c.startsWith('GET /v2/checkout/orders/')).map((c: string) => c.split('/').at(-1));
    expect(new Set(order.slice(0, order.findIndex((id: string) => ![refund.id, asked.id].includes(id))))).toEqual(new Set([refund.id, asked.id]));
    expect(new Set(order).size).toBe(10);
  });
});

describe('more than 500 unfinished purchases', () => {
  /** A machine sends forms, as many as the limits let through. */
  async function flood(n: number) {
    const fields = await open(), all: any[] = [];
    for (let i = 0; i < n; i += 50) {
      if (i % 250 === 0) later(10 * MINUTE);
      const got = await Promise.all(Array.from({ length: Math.min(50, n - i) }, (_, k) => post(CHECKOUT, { ...fields, form: crypto.randomBytes(16).toString('hex'), email: `${i + k}@example.com` })));
      for (const r of got) { expect(r.status, r.html).toBe(303); all.push(theirsOf(r.to)); }
      later(1000);
    }
    return all;
  }
  const buys = async (email: string) => expect((await back(paypal.choose(await toPayPal(email), 'pay'))).html, email).toContain('Paid. Thank you!');

  it('lose the oldest after three hours, once PayPal has said that nobody approved them, and one that was approved is paid; a new buyer can buy all the time', async () => {
    await start();
    const all = await flood(520), [approved, asked] = [all[2], all[1]];
    await buys('during@example.com');
    later(HOUR);
    for (let i = 0; i < 4; i++) await tick();
    expect(count()).toBe(520);
    // All were asked not long ago, so none of them is due when the three hours are over.
    later(HOUR);
    db().run('UPDATE orders SET checks=7, next_check_at=? WHERE order_at IS NULL', new Date(clock.now.getTime() + 2 * HOUR).toISOString());
    db().run('UPDATE orders SET capture_at=? WHERE id=?', clock.now.toISOString(), ours(asked));
    paypal.choose(approved, 'pay');
    later(HOUR);

    // Nothing goes without an answer, and PayPal is not asked about all of them again and again.
    paypal.tamper = () => { throw new Error('out of order'); };
    const before = questions();
    for (let i = 0; i < 5; i++) { await tick(); later(15_000); }
    expect(count()).toBe(520);
    expect(questions() - before).toBeLessThan(10);
    paypal.tamper = undefined;
    later(5 * MINUTE);
    for (let i = 0; i < 4; i++) { await tick(); later(15_000); }

    expect(count()).toBeLessThanOrEqual(500);
    expect(row(ours(approved))).toMatchObject({ status: 'paid', email: '2@example.com' });
    expect(row(ours(asked))).toBeDefined();
    // The oldest have gone and no more than had to; the newer ones are all there.
    expect(all.slice(40).filter((x) => !row(ours(x)))).toEqual([]);
    expect(count()).toBeGreaterThan(490);
    await buys('after@example.com');
  });
});

describe('the cancel address', () => {
  it('frees the launch place and the use of a code only with the proof of the buyer, and shows its page to everybody', async () => {
    await start({ launch: { price: 2900, places: 1 } });
    await env.ok('discounts.create', { code: 'ONCE', percent: 50 });
    const theirs = theirsOf((await post(CHECKOUT, { ...await open('ONCE'), email: BUYER })).to), other = await toPayPal('other@example.com'), held = async () => [await left(), (await env.ok('discounts.get', { code: 'ONCE' })).held];
    expect(await held()).toEqual([0, 1]);
    for (const proof of ['', '&proof=', `&proof=${'0'.repeat(64)}`, `&proof=${new URL(other.cancel).searchParams.get('proof')}`]) {
      const r = await get(`/_kz/shop/cancel?order=${ours(theirs)}${proof}`);
      expect([r.status, r.html.includes('You cancelled the payment'), await held()], proof).toEqual([200, true, [0, 1]]);
    }
    expect((await back(theirs.cancel)).html).toContain('You cancelled the payment');
    expect(await held()).toEqual([1, 0]);
  });
});
