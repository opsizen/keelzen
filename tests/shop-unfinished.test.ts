// A purchase becomes an order, with a number, only when it is paid or needs the seller. Until then it is an unfinished one: it stands apart, can still be paid late, and goes away by itself once PayPal has
// said that nothing was paid. Against the practice PayPal (scripts/paypal-practice.mjs) with a set clock. tests/workers-shop.test.ts clears one by the alarm in the Workers runtime.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNodePlatform } from '../src/adapters/node/platform.js';
import { orderOf } from '../src/core/shop.js';
import { ADMIN, makeEnv, released, UNDO_V13, type Env } from './helpers.js';

const { startPractice } = await import(new URL('../scripts/paypal-practice.mjs', import.meta.url).href);
const MINUTE = 60_000, HOUR = 60 * MINUTE, CHECKOUT = '/_kz/shop/checkout';

let env: Env, paypal: any, clock: { now: Date }, mails: any[];
const cleaners: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleaners.splice(0).reverse()) await c(); env?.close(); await paypal?.stop(); paypal = undefined; });

/** A published website that sells the guide for $49, with email that arrives. `live`: for real money, as far as the site can tell. */
async function start(o: { live?: boolean; product?: object; locales?: string[] } = {}) {
  clock = { now: new Date('2027-03-01T09:00:00Z') };
  paypal = await startPractice();
  env = await makeEnv({ now: () => clock.now, paypal: o.live ? undefined : paypal.url, locales: o.locales });
  vi.spyOn(env.platform, 'log').mockImplementation(() => undefined);
  mails = [];
  env.platform.notifier.fetchImpl = (async (_: string, init: any) => { mails.push(JSON.parse(init.body)); return Response.json({ id: '1' }); }) as any;
  await env.ok('notifications.set', { provider: 'resend', from: 'Demo Salon <shop@example.com>', to: ['owner@example.com'], secret: 're_0123456789abcdef' });
  if (o.live) await goLive();
  await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900, ...o.product });
  await released(env.ok, 'guide');
  await env.ok('products.set', { id: 'guide', onSale: true });
  await env.ok('publish', {});
}
/** PayPal itself, as far as the site can tell: its own address, answered by the practice server. */
async function goLive() {
  (env.platform.ports as any).fetcher = {
    safeFetch: async (url: string, o: any = {}) => {
      const u = new URL(url);
      if (!/^api-m(\.sandbox)?\.paypal\.com$/.test(u.hostname)) throw new Error(`not PayPal: ${url}`);
      const r = await fetch(paypal.url + u.pathname + u.search, { method: o.method ?? 'GET', headers: o.headers, body: o.body });
      return { ok: r.ok, status: r.status, url, headers: {}, body: new TextEncoder().encode((await r.text()).replaceAll(paypal.url, 'https://www.paypal.com')) };
    },
  };
  await env.ok('paypal.set', { mode: 'live', clientId: 'client-of-live', secret: 'LiveSecret-0123456789abc' });
}
const later = (ms: number) => { clock.now = new Date(clock.now.getTime() + ms); };
const tick = () => env.platform.shop.tick();
const db = () => env.platform.site('demo').db;
const list = (input: object = {}) => env.ok('orders.list', input);
const unfinished = async (): Promise<any[]> => (await list({ unfinished: true })).orders;
const ids = async () => (await unfinished()).map((o) => o.id).sort();
const captures = () => paypal.calls.filter((c: string) => c.endsWith('/capture')).length;
const ours = (theirs: any): string => theirs.purchase_units[0].custom_id;
const silent = () => { paypal.tamper = () => { throw new Error('out of order'); }; };
const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (await ok()) return; throw new Error(`timed out waiting: ${what}`); };

let ip = 0;
/** A buyer gets as far as the page of PayPal; the answer is the order there. */
async function toPayPal(email: string, lang = 'en', code = '') {
  const { html } = await get(`${CHECKOUT}?product=guide&lang=${lang}${code && `&code=${code}`}`), fields = Object.fromEntries([...html.matchAll(/<input (?:type="hidden" name="(\w+)"|name="(code)"[^>]*?) value="([^"]*)"/g)].map((m) => [m[1] ?? m[2]!, m[3]!]));
  const r = await env.app.request(CHECKOUT, { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/x-www-form-urlencoded', 'x-test-ip': `198.51.100.${++ip % 250}` }, body: new URLSearchParams({ ...fields, email }).toString() });
  expect(r.status, await r.clone().text()).toBe(303);
  return paypal.orders.get(new URL(r.headers.get('location')!).searchParams.get('token'));
}
const get = async (path: string) => { const r = await env.get(path); return { status: r.status, to: r.headers.get('location'), html: await r.text() }; };
/** The browser goes where PayPal leads it, and on to the page of the order when it is paid. */
async function back(href: string) { const u = new URL(href), first = await get(u.pathname + u.search); return first.status === 303 ? get(first.to!) : first; }
const buy = async (email: string) => { const theirs = await toPayPal(email); expect((await back(paypal.choose(theirs, 'pay'))).html).toContain('Paid. Thank you!'); return ours(theirs); };

describe('an unfinished purchase', () => {
  it('is no order: it has no number, stands in neither the list nor the export, and is listed apart with the time when it goes', async () => {
    await start();
    const [a, b, c] = [await toPayPal('a@example.com'), await toPayPal('b@example.com'), await toPayPal('c@example.com')], paid = await buy('paid@example.com');
    expect(await list()).toMatchObject({ total: 1, orders: [{ id: paid, number: 1, removedAt: null }], counts: { all: 1, look: 0, unfinished: 3, paid: 1 } });
    const { rows, csv } = await env.ok('orders.export');
    expect([rows, csv.trim().split('\r\n').length]).toEqual([1, 2]);
    const removedAt = new Date(clock.now.getTime() + 73 * HOUR).toISOString();
    expect(await list({ unfinished: true })).toMatchObject({ total: 3, orders: [c, b, a].map((x) => ({ id: ours(x), number: null, removedAt, status: 'open' })) });

    // open exists only there and chooses it by itself, refused does not. No list or search shows what stands in place of the number.
    for (const [input, n] of [[{ status: 'open' }, 3], [{ status: 'expired' }, 0], [{ status: 'refused' }, 0], [{ unfinished: true, status: 'refused' }, 0], [{ unfinished: true, q: 'b@' }, 1], [{ unfinished: true, q: '1' }, 0], [{ unfinished: true, mode: 'live' }, 0]] as const) expect((await list(input)).total, JSON.stringify(input)).toBe(n);
    expect((await list({ q: 'b@' })).counts).toEqual({ all: 0, look: 0, unfinished: 1 });
    expect((await env.ok('orders.export', { status: 'open' })).rows).toBe(0);
    expect(await env.ok('orders.get', { id: ours(a) })).toMatchObject({ number: null, removedAt, refundable: false });
    expect((await env.run('orders.refund', { id: ours(a), amount: 4900, currency: 'USD' })).error.code).toBe('order_not_paid');
    expect(JSON.stringify([await list(), await list({ unfinished: true })])).not.toMatch(/"number":-/);
    const reader = { ...ADMIN, scopes: ['content' as const] };
    for (const o of (await env.ok('orders.list', { unfinished: true }, reader)).orders) expect([o.code, o.paypal.order]).toEqual([null, null]);
  });

  it('becomes the next order when it is paid late, by the return address, by a webhook and by the timer alone, with receipt, file and both emails, and the money is taken once', async () => {
    await start();
    const [a, b, c] = [await toPayPal('a@example.com'), await toPayPal('b@example.com'), await toPayPal('c@example.com')];
    await buy('paid@example.com');
    await until('the emails of the first order', () => mails.length === 2);
    const ways: [any, (home: string) => Promise<unknown>][] = [
      [b, (home) => back(home)],
      [c, async () => env.app.request('/_kz/shop/paypal', { method: 'POST', headers: { host: 'demo.test' }, body: JSON.stringify({ event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id: c.id } }) })],
      [a, async () => { later(30 * HOUR); await tick(); }],
    ];
    for (const [i, [theirs, pays]] of ways.entries()) {
      const id = ours(theirs), number = i + 2, home = paypal.choose(theirs, 'pay');
      mails.length = 0;
      later(20 * HOUR);
      await pays(home);
      await until('it is paid', async () => (await env.ok('orders.get', { id })).status === 'paid');
      expect((await list()).orders[0]).toMatchObject({ id, number, removedAt: null });
      const page = await back(home), file = /href="(\/_kz\/shop\/o\/[^"]+\/1\.0\.0\/guide\.txt)"/.exec(page.html)![1]!;
      expect(page.html).toContain(`<dt>Order number</dt><dd>${number}</dd>`);
      expect((await get(file)).html).toBe('The file.');
      await until('both emails', () => mails.length === 2);
      expect(mails.find((m) => !m.to.includes('owner@example.com')).text).toContain(`Order number: ${number}`);
      expect(mails.find((m) => m.to.includes('owner@example.com')).subject).toContain(`New order ${number}`);
      expect(captures()).toBe(number);
    }
    expect((await list()).counts).toEqual({ all: 4, look: 0, unfinished: 0, paid: 4 });
  });

  it('stays an order once PayPal has held the payment back, also when it is refused then', async () => {
    await start();
    const theirs = await toPayPal('a@example.com'), id = ours(theirs);
    await back(paypal.choose(theirs, 'pending'));
    expect((await list()).orders).toMatchObject([{ id, number: 1, status: 'pending' }]);
    paypal.finish(theirs, 'DECLINED');
    later(HOUR);
    await tick();
    expect(await list({ status: 'refused' })).toMatchObject({ orders: [{ id, number: 1, status: 'refused', removedAt: null, nextCheckAt: null }], counts: { all: 1, unfinished: 0 } });
    later(100 * HOUR);
    await tick();
    expect((await list()).total).toBe(1);
  });

  it('is deleted with its email address after 73 hours, whatever its status, once PayPal has answered and never before', async () => {
    await start({ product: { launch: { price: 2900, places: 1 } } });
    const slow = await toPayPal('slow@example.com');
    later(31 * MINUTE);
    await buy('paid@example.com');
    await back(paypal.choose(slow, 'pay'));
    const [open, refused, expired] = [await toPayPal('open@example.com'), await toPayPal('refused@example.com'), await toPayPal('expired@example.com')];
    await back(paypal.choose(refused, 'refused'));
    db().run("UPDATE orders SET status='expired' WHERE id=?", ours(expired));
    const all = [slow, open, refused, expired];
    expect((await Promise.all(all.map((x) => env.ok('orders.get', { id: ours(x) })))).map((o) => o.status)).toEqual(['launch_over', 'open', 'refused', 'expired']);
    const taken = captures(), emails = () => db().all<{ email: string }>('SELECT email FROM orders ORDER BY email').map((r) => r.email);

    later(72 * HOUR);
    await tick();
    expect(await ids()).toEqual(all.map(ours).sort());
    silent();
    for (const hours of [2, 3, 100]) {
      later(hours * HOUR);
      await tick();
      expect(await ids(), `${hours} hours`).toEqual(all.map(ours).sort());
      for (const o of await unfinished()) expect([Date.parse(o.nextCheckAt) > clock.now.getTime(), o.removedAt], o.status).toEqual([true, o.nextCheckAt]);
    }
    paypal.tamper = undefined;
    later(3 * HOUR);
    await tick();
    expect([await unfinished(), emails(), captures()]).toEqual([[], ['paid@example.com'], taken]);
    expect(await list()).toMatchObject({ total: 1, counts: { all: 1, unfinished: 0 }, orders: [{ number: 1 }] });
    // It gives back what it held.
    expect((await env.ok('products.get', { id: 'guide' })).launch.taken).toBe(1);
  });

  it('goes at once when PayPal has closed it or does not know it, and when it was never confirmed there', async () => {
    await start();
    const [voided, unknown, lost] = [await toPayPal('a@example.com'), await toPayPal('b@example.com'), await toPayPal('c@example.com')];
    voided.status = 'VOIDED';
    expect(await env.ok('orders.check', { id: ours(voided) })).toEqual({ id: ours(voided), gone: true, message: expect.stringContaining('no money was taken') });
    paypal.orders.delete(unknown.id);
    later(3 * MINUTE);
    await tick();
    expect(await ids()).toEqual([ours(lost)]);
    // As after a stop of the server between the two.
    db().run('UPDATE orders SET paypal_order=NULL WHERE id=?', ours(lost));
    later(5 * MINUTE);
    await tick();
    expect(await ids()).toEqual([]);
  });

  it('leads nobody to PayPal when it was deleted before PayPal had confirmed it', async () => {
    await start();
    paypal.tamper = (o: any) => { db().run('DELETE FROM orders'); return o; };
    const { html } = await get(`${CHECKOUT}?product=guide&lang=en`), fields = Object.fromEntries([...html.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
    const r = await env.app.request(CHECKOUT, { method: 'POST', headers: { host: 'demo.test' }, body: new URLSearchParams({ ...fields, email: 'a@example.com' }) });
    expect([r.status, (await r.text()).includes('No money was taken.')]).toEqual([502, true]);
  });

  it('is never deleted while PayPal was asked for the money and nobody knows what came of it: it becomes an order to look at', async () => {
    await start();
    const theirs = await toPayPal('a@example.com'), id = ours(theirs);
    paypal.tamper = (o: any) => { if (o.purchase_units[0].payments) throw new Error('out of order'); return o; };
    expect((await back(paypal.choose(theirs, 'pay'))).html).toContain('Please do not pay again.');
    expect(await env.ok('orders.get', { id })).toMatchObject({ status: 'open', number: null, removedAt: null });
    env.platform.site('demo').db.transaction(() => expect(env.platform.shop.drop('demo', orderOf(env.platform.site('demo'), id)!)).toBe(false));
    later(74 * HOUR);
    await tick();
    expect(await list()).toMatchObject({ orders: [{ id, number: 1, status: 'review', look: true }], counts: { all: 1, unfinished: 0 } });
    // And when PayPal can say it again, it is what it is.
    paypal.tamper = undefined;
    expect(await env.ok('orders.check', { id })).toMatchObject({ number: 1, status: 'paid' });
  });

  it('of a test goes at that age without a question when its PayPal is not connected any more, one with real money stays', async () => {
    await start({ live: true });
    const real = await toPayPal('real@example.com');
    await env.ok('paypal.set', { mode: 'sandbox', clientId: 'client-of-sandbox', secret: 'SandboxSecret-0123456789' });
    const tried = await toPayPal('test@example.com');
    for (const mode of ['live', 'sandbox']) await env.ok('paypal.set', { mode, secret: null });
    later(72 * HOUR);
    await tick();
    expect(await ids()).toEqual([ours(real), ours(tried)].sort());
    later(3 * HOUR);
    await tick();
    expect(await ids()).toEqual([ours(real)]);
    expect((await env.run('orders.delete', { id: ours(real) })).error).toMatchObject({ code: 'paypal_not_asked', fix: expect.stringContaining('paypal.set') });
  });

  it('is paid all the same when the server stops between the approval and the answer of PayPal', async () => {
    await start();
    const theirs = await toPayPal('a@example.com'), id = ours(theirs), practice = env.platform.ports.practice as any, ask = practice.safeFetch.bind(practice);
    // PayPal takes the money, and its answer reaches nobody any more.
    practice.safeFetch = async (url: string, o: any) => { const r = await ask(url, o); return url.endsWith('/capture') ? new Promise(() => undefined) : r; };
    void back(paypal.choose(theirs, 'pay'));
    await until('PayPal was asked for the money', () => theirs.purchase_units[0].payments);
    const next = await createNodePlatform({ dataDir: env.dir, images: 'none', quiet: true, now: () => clock.now, paypalUrl: paypal.url });
    cleaners.push(() => { next.runner.stopAll(); next.platform.closeAll(); next.platform.ports.instanceDb.close(); });
    const row = () => orderOf(next.platform.site('demo'), id)!;
    expect([row().status, row().order_at]).toEqual(['open', null]);
    later(3 * MINUTE);
    await next.platform.shop.tick();
    expect(row()).toMatchObject({ status: 'paid', number: 1, paid_at: clock.now.toISOString() });
    expect(theirs.purchase_units[0].payments.captures).toHaveLength(1);
  });
});

describe('orders.delete', () => {
  const remove = (id: string, number?: number) => env.run('orders.delete', { id, number });

  it('keeps an order of a test that was still unfinished when somebody looked, and its download, until its own number is sent', async () => {
    await start();
    await buy('first@example.com');
    const theirs = await toPayPal('late@example.com'), id = ours(theirs);
    expect((await unfinished()).map((o) => [o.id, o.number])).toEqual([[id, null]]);
    const receipt = await back(paypal.choose(theirs, 'pay')), file = /href="(\/_kz\/shop\/o\/[^"]+\/1\.0\.0\/guide\.txt)"/.exec(receipt.html)![1]!;

    expect((await remove(id)).error).toMatchObject({ code: 'number_mismatch', message: expect.stringContaining('this is order 2'), fix: expect.stringContaining('"number":2') });
    expect((await remove(id, 1)).error).toMatchObject({ code: 'number_mismatch', message: expect.stringContaining('the number 1') });
    expect((await list()).orders[0]).toMatchObject({ id, number: 2, status: 'paid' });
    expect((await get(file)).html).toBe('The file.');

    expect((await remove(id, 2)).data).toEqual({ deleted: id, number: 2 });
    expect([(await list()).total, (await get(file)).status]).toEqual([1, 404]);
  });

  it('takes a real unfinished purchase after it has asked PayPal, and nothing when PayPal does not answer, was asked for the money, or says that it is paid', async () => {
    await start({ live: true });
    const [a, b, c, d] = [await toPayPal('a@example.com'), await toPayPal('b@example.com'), await toPayPal('c@example.com'), await toPayPal('d@example.com')], asked = (x: any) => paypal.calls.filter((call: string) => call === `GET /v2/checkout/orders/${x.id}`).length;
    expect((await env.run('batch', { ops: [{ cmd: 'orders.delete', input: { id: ours(a) } }] })).error.code).toBe('batch_slow');
    expect([(await remove(ours(a))).data, asked(a)]).toEqual([{ deleted: ours(a), number: null }, 1]);
    expect((await remove(ours(a))).error.code).toBe('order_not_found');

    silent();
    expect((await remove(ours(b))).error).toMatchObject({ code: 'paypal_not_asked', message: expect.stringContaining('Nothing was deleted'), fix: expect.stringContaining('Try again later') });
    paypal.tamper = undefined;
    // Approved meanwhile, and the buyer did not come back.
    paypal.choose(c, 'pay');
    expect((await remove(ours(c))).error).toMatchObject({ code: 'order_is_real', message: expect.stringMatching(/has paid meanwhile.*Order 1 /) });
    expect(await env.ok('orders.get', { id: ours(c) })).toMatchObject({ status: 'paid', number: 1, mode: 'live' });
    paypal.tamper = (o: any) => { if (o.purchase_units[0].payments) throw new Error('out of order'); return o; };
    paypal.choose(d, 'pay');
    expect((await remove(ours(d))).error).toMatchObject({ code: 'payment_unknown', fix: expect.stringContaining('orders.check') });
    expect(await ids()).toEqual([ours(b), ours(d)].sort());
    paypal.tamper = undefined;
    expect(await env.ok('orders.check', { id: ours(d) })).toMatchObject({ status: 'paid', number: 2 });
    expect((await remove(ours(b))).ok).toBe(true);
  });

  it('refuses every real order, whatever its status, and takes tests as before, orders and unfinished ones', async () => {
    await start({ live: true });
    const id = await buy('a@example.com');
    for (const status of ['paid', 'pending', 'refunded', 'review', 'refused']) {
      db().run('UPDATE orders SET status=? WHERE id=?', status, id);
      expect((await remove(id)).error, status).toMatchObject({ code: 'order_is_real', message: expect.stringContaining('Order 1 ') });
    }
    await env.ok('paypal.set', { mode: 'sandbox', clientId: 'client-of-sandbox', secret: 'SandboxSecret-0123456789' });
    const open = await toPayPal('b@example.com'), tried = await buy('c@example.com');
    silent(); // a test needs no answer
    expect([(await remove(ours(open))).data, (await remove(tried, 2)).data]).toEqual([{ deleted: ours(open), number: null }, { deleted: tried, number: 2 }]);
    expect(await list({ unfinished: true })).toMatchObject({ total: 0, counts: { all: 1, unfinished: 0 } });
  });
});

describe('the page of the buyer', () => {
  it('says after the purchase was deleted that no money was taken, in the language of the buyer, and nothing without a good proof', async () => {
    await start({ locales: ['en', 'de'] });
    const [en, de, late] = [await toPayPal('a@example.com'), await toPayPal('b@example.com', 'de'), await toPayPal('c@example.com')];
    for (const x of [en, de]) await env.ok('orders.delete', { id: ours(x) });
    for (const href of [en.back, en.cancel, paypal.choose(en, 'pay')]) {
      const { status, html } = await back(href);
      expect([status, /This purchase has ended[\s\S]*no money was taken[\s\S]*<a class="button" href="\/">Go to the home page<\/a>/.test(html)], href).toEqual([200, true]);
    }
    expect((await back(de.cancel)).html).toMatch(/<html lang="de"[\s\S]*Dieser Kauf ist beendet[\s\S]*kein Geld abgebucht[\s\S]*href="\/de\/?">Zur Startseite/);
    for (const proof of ['', '&proof=', `&proof=${new URL(de.back).searchParams.get('proof')}`]) for (const page of ['return', 'cancel']) {
      const { status, html } = await get(`/_kz/shop/${page}?order=${ours(en)}${proof}`);
      expect([status, html.includes('Not for sale here'), html.includes('has ended')]).toEqual([404, true, false]);
    }
    // Deleted by the very answer of PayPal that this visit has asked for.
    late.status = 'VOIDED';
    expect((await back(late.back)).html).toContain('This purchase has ended');
    expect(captures()).toBe(0);
  });

  it('shows no order number as long as there is none', async () => {
    await start({ locales: ['en', 'de'], product: { launch: { price: 2900, places: 1 } } });
    const none = (html: string, words: string) => { expect(html).toContain(words); expect(html).not.toMatch(/Order number|Bestellnummer|\{number\}|-\d+<\//); };
    const slow = await toPayPal('slow@example.com');
    later(31 * MINUTE);
    const quick = await toPayPal('quick@example.com'), paid = await back(paypal.choose(quick, 'pay'));
    expect(paid.html).toContain('<dt>Order number</dt><dd>1</dd>');
    none((await back(paypal.choose(slow, 'pay'))).html, 'The launch price is over');
    const [open, german, expired, asked] = [await toPayPal('a@example.com'), await toPayPal('b@example.com', 'de'), await toPayPal('c@example.com'), await toPayPal('d@example.com')];
    none((await back(open.back)).html, 'Not paid yet');
    none((await back(open.cancel)).html, 'You cancelled the payment');
    none((await back(german.cancel)).html, 'kein Geld');
    none((await back(paypal.choose(open, 'refused'))).html, 'The payment did not go through');
    db().run("UPDATE orders SET status='expired' WHERE id=?", ours(expired));
    none((await back(expired.back)).html, 'This order is closed');
    paypal.tamper = (o: any) => { if (o.purchase_units[0].payments) throw new Error('out of order'); return o; };
    none((await back(paypal.choose(asked, 'pay'))).html, 'Please do not pay again.');
    // Now it needs the seller, so it has one to name.
    later(74 * HOUR);
    await tick();
    expect((await back(asked.back)).html).toContain('Order number: 2');
  });
});

describe('a database of an older release', () => {
  it('keeps the numbers of paid orders, clears the old unpaid ones, and the next sale gets the number after the highest order, also after a way back', async () => {
    await start();
    const paid = [await buy('one@example.com'), await buy('four@example.com')], open = await toPayPal('open@example.com'), old = [await toPayPal('two@example.com'), await toPayPal('five@example.com'), await toPayPal('six@example.com')];
    /** As 1.0.10 has stored it: every purchase with a number, and nothing asked any more about what it has closed. */
    const asBefore = () => {
      const put = (id: string, number: number, status: string) => db().run(`UPDATE orders SET number=?, status=?, next_check_at=CASE WHEN ?='open' THEN next_check_at END WHERE id=?`, number, status, status, id);
      db().run('UPDATE orders SET number=number-100');
      put(paid[0]!, 1, 'paid'); put(ours(old[0]), 2, 'expired'); put(ours(open), 3, 'open'); put(paid[1]!, 4, 'paid'); put(ours(old[1]), 5, 'refused'); put(ours(old[2]), 6, 'launch_over');
    };
    const again = () => { env.platform.close('demo'); env.platform.site('demo'); };
    const right = async () => {
      expect((await list()).orders.map((o: any) => [o.id, o.number])).toEqual([[paid[1], 4], [paid[0], 1]]);
      expect((await list()).counts).toEqual({ all: 2, look: 0, unfinished: 4, paid: 2 });
      for (const o of await unfinished()) expect([o.number, typeof o.nextCheckAt], o.status).toEqual([null, 'string']);
    };
    asBefore();
    db().exec(`${UNDO_V13} UPDATE meta SET value='12' WHERE key='schema_steps'`);
    again();
    await right();
    const rows = () => db().all('SELECT * FROM orders ORDER BY id'), first = rows();
    again(); // often, and nothing changes any more
    expect(rows()).toEqual(first);

    // Back to 1.0.10, which writes no order_at, and up again: the step does not run a second time.
    db().run('UPDATE orders SET order_at=NULL');
    asBefore();
    again();
    await right();
    // One that was begun here was paid there, and kept what stood in place of its number.
    db().run("UPDATE orders SET status='paid', paid_at=?, next_check_at=NULL WHERE id=?", clock.now.toISOString(), ours(open));
    again();
    expect((await list()).orders[0]).toMatchObject({ id: ours(open), number: 5, status: 'paid', removedAt: null });

    expect((await env.ok('orders.get', { id: await buy('next@example.com') })).number).toBe(6);
    later(74 * HOUR);
    await tick();
    expect(await list()).toMatchObject({ counts: { all: 4, unfinished: 0 } });
    expect(db().get<{ n: number }>('SELECT COUNT(*) AS n FROM orders')!.n).toBe(4);
  });
});
