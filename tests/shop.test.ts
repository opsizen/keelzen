// Selling, against the practice PayPal (scripts/paypal-practice.mjs): from the page to the paid order, everything that must not make an order paid, the places at the launch
// price, and who may buy where. tests/workers-shop.test.ts does it in the Workers runtime.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { execute } from '../src/commands/index.js';
import { practiceOrigin } from '../src/core/paypal.js';
import { createSite } from '../src/commands/site.js';
import { exportSite } from '../src/export/static.js';
import { chrome, inPage, launch, listen } from './browser.js';
import { ADMIN, makeEnv, released, type Env } from './helpers.js';

const { startPractice, onThisComputer } = await import(new URL('../scripts/paypal-practice.mjs', import.meta.url).href);
const MINUTE = 60_000, HOUR = 60 * MINUTE, BUYER = 'jo.buyer@example.com', PRODUCT = { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900 };
const SLOT = '<section class="kz-section"><div class="kz-container kz-stack"><h2>Repair guide</h2><kz-slot name="product" of="guide"></kz-slot></div></section>';

let env: Env, paypal: any, clock: { now: Date };
afterEach(async () => { vi.useRealTimers(); env?.close(); await paypal?.stop(); paypal = undefined; });

/** A published site with a product on its home page. `real`: not started with the practice PayPal, so that sandbox and live are what they are. */
async function start(o: { real?: boolean; product?: object; locales?: string[] } = {}) {
  clock = { now: new Date('2027-03-01T09:00:00Z') };
  paypal = await startPractice();
  env = await makeEnv({ now: () => clock.now, paypal: o.real ? undefined : paypal.url, locales: o.locales });
  await env.ok('products.set', { ...PRODUCT, ...o.product });
  await released(env.ok, 'guide');
  if (!o.real) await env.ok('products.set', { id: 'guide', onSale: true });
  await env.ok('sections.create', { page: 'home', id: 'buy', html: SLOT });
  await env.ok('publish', {});
}
const later = (ms: number) => { clock.now = new Date(clock.now.getTime() + ms); };
const tick = () => env.platform.shop.tick();
const order = async (id?: string) => (id ? env.ok('orders.get', { id }) : (await env.ok('orders.list')).orders[0]);
/** The purchases that nobody has paid yet, the newest first: they are no orders. */
const unfinished = async () => (await env.ok('orders.list', { unfinished: true })).orders;
const count = (call: string) => paypal.calls.filter((c: string) => c.endsWith(call)).length;
const captures = () => [...paypal.orders.values()].flatMap((o: any) => o.purchase_units[0].payments?.captures ?? []);

/** What the page with the form sends. */
const fieldsOf = (html: string) => Object.fromEntries([...html.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
let ip = 0;
const send = (fields: Record<string, string>, host = 'demo.test', from = `198.51.100.${++ip % 250}`) =>
  env.app.request('/_kz/shop/checkout', { method: 'POST', headers: { host, 'content-type': 'application/x-www-form-urlencoded', 'x-test-ip': from }, body: new URLSearchParams(fields).toString() });
const checkout = async (at = '/_kz/shop/checkout?product=guide&lang=en', host = 'demo.test') => { const r = await env.get(at, host); return { status: r.status, headers: r.headers, html: await r.text() }; };
/** A buyer gets as far as the page of PayPal; the answer is the order there. */
async function toPayPal(email = BUYER) {
  const r = await send({ ...fieldsOf((await checkout()).html), email });
  expect(r.status, await r.clone().text()).toBe(303);
  return paypal.orders.get(new URL(r.headers.get('location')!).searchParams.get('token'));
}
/** Opens the address to which PayPal leads the buyer back, and goes on to the page of the order when it is paid. */
const back = async (href: string) => { const u = new URL(href), first = await env.get(u.pathname + u.search, u.host), r = first.status === 303 ? await env.get(first.headers.get('location')!, u.host) : first; return { status: r.status, headers: r.headers, html: await r.text() }; };
const webhook = (body: unknown) => env.app.request('/_kz/shop/paypal', { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/json' }, body: JSON.stringify(body) });
const ours = (o: any): string => o.purchase_units[0].custom_id;
const until = async (what: string, ok: () => boolean | Promise<boolean>) => {
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (await ok()) return;
  throw new Error(`timed out waiting: ${what}`);
};

/** PayPal itself, as far as the site can tell: its own addresses, answered by the practice server. It takes one secret for each mode. */
const SECRETS = { sandbox: 'SandboxSecret-0123456789', live: 'LiveSecret-0123456789abc' };
function asRealPayPal() {
  (env.platform.ports as any).fetcher = {
    safeFetch: async (url: string, o: any = {}) => {
      const u = new URL(url), mode = ({ 'https://api-m.sandbox.paypal.com': 'sandbox', 'https://api-m.paypal.com': 'live' } as const)[u.origin];
      if (!mode) throw new Error(`not PayPal: ${url}`);
      const good = u.pathname !== '/v1/oauth2/token' || atob(o.headers.authorization.slice(6)).endsWith(`:${SECRETS[mode]}`);
      const r = await fetch(paypal.url + u.pathname + u.search, { method: o.method ?? 'GET', headers: { ...o.headers, ...(good ? {} : { authorization: 'none' }) }, body: o.body });
      return { ok: r.ok, status: r.status, url, headers: {}, body: new TextEncoder().encode((await r.text()).replaceAll(paypal.url, 'https://www.paypal.com')) };
    },
  };
}
/** Email that reaches buyers, without which nothing is sold for real money. */
const withEmail = () => env.ok('notifications.set', { provider: 'resend', from: 'Shop <shop@example.com>', to: ['owner@example.com'], secret: 're_0123456789abcdef' });
const connect = (mode: 'sandbox' | 'live') => env.ok('paypal.set', { mode, clientId: `client-of-${mode}`, secret: SECRETS[mode] });

describe('buying', () => {
  it('goes from the page to the paid order, and a reloaded page takes no money again', async () => {
    await start();
    const page = await env.get('/'), html = await page.text();
    expect(page.headers.get('content-security-policy')).toContain("form-action 'self';");
    expect(html).toContain('<span class="kz-amount">$49</span>');
    expect(JSON.parse(/<script type="application\/ld\+json">(\{[^<]*"@type":"Product".*?)<\/script>/.exec(html)![1]!)).toMatchObject({ name: 'Repair guide', offers: { price: '49.00', priceCurrency: 'USD' } });
    const link = /href="(\/_kz\/shop\/checkout[^"]*)"/.exec(html)![1]!.replaceAll('&amp;', '&');

    const form = await checkout(link);
    expect(form.status).toBe(200);
    expect(form.headers.get('content-security-policy')).toContain(`form-action 'self' ${paypal.url};`);
    expect([form.headers.get('cache-control'), form.headers.get('x-robots-tag')]).toEqual(['no-store', 'noindex, nofollow']);
    for (const part of ['Repair guide', '$49', 'Pay with PayPal', 'Test: no real money is charged.']) expect(form.html).toContain(part);
    expect(form.html).not.toContain('<script');

    const sent = await send({ ...fieldsOf(form.html), email: BUYER }), at = sent.headers.get('location')!;
    expect([sent.status, new URL(at).origin]).toEqual([303, paypal.url]);
    expect(sent.headers.get('content-security-policy')).toContain(paypal.url);
    const theirs = paypal.orders.get(new URL(at).searchParams.get('token'));
    const [{ id }] = await unfinished();
    expect(theirs).toMatchObject({ intent: 'CAPTURE', purchase_units: [{ custom_id: id, invoice_id: id, amount: { value: '49.00', currency_code: 'USD' } }] });
    expect(await order(id)).toMatchObject({ number: null, removedAt: new Date(clock.now.getTime() + 73 * HOUR).toISOString(), status: 'open', mode: 'practice', test: true, email: BUYER, amount: 4900, total: '$49', locale: 'en', origin: 'http://demo.test' });

    expect(await (await fetch(at)).text()).toContain('49.00 USD');
    const paid = await fetch(`${paypal.url}/checkoutnow`, { method: 'POST', body: new URLSearchParams({ token: theirs.id, how: 'pay' }), redirect: 'manual' });
    const home = paid.headers.get('location')!, thanks = await back(home);
    for (const part of ['Paid. Thank you!', 'We have received $49 for Repair guide.', '<dt>Order number</dt><dd>1</dd>']) expect(thanks.html).toContain(part);
    expect([thanks.headers.get('cache-control'), thanks.headers.get('x-robots-tag')]).toEqual(['no-store', 'noindex, nofollow']);
    expect(await order()).toMatchObject({ id, number: 1, removedAt: null, status: 'paid', paidAt: clock.now.toISOString(), nextCheckAt: null, lastError: null, paypal: { order: theirs.id, capture: captures()[0].id } });

    for (let i = 0; i < 3; i++) expect((await back(home)).html).toContain('Paid. Thank you!');
    expect([count('/capture'), captures().length]).toEqual([1, 1]);
  });

  it.skipIf(!chrome)('works in a browser without JavaScript, which holds each form to the addresses that its page allows', async () => {
    await start();
    const site = await listen(env), browser = await launch();
    try {
      await inPage(browser, { javaScriptEnabled: false }, async (page) => {
        await page.goto(site.url);
        await page.click('a[href^="/_kz/shop/checkout"]');
        await page.fill('input[name=email]', BUYER);
        await page.click('button[type=submit]');
        await page.waitForURL(`${paypal.url}/checkoutnow?*`);
        await page.click('button[value=pay]');
        await page.waitForURL(`${site.url}/_kz/shop/o/*`);
        expect(await page.textContent('h1')).toBe('Paid. Thank you!');
      });
    } finally { await browser.close(); await site.stop(); }
    expect(await order()).toMatchObject({ status: 'paid', email: BUYER, origin: site.url });
  });

  it('says on each page whether money was taken and what to do next, in the language of the page that the buyer came from', async () => {
    await start({ locales: ['en', 'de'], product: { name: { en: 'Repair guide', de: 'Reparaturanleitung' } } });
    const cancelled = await toPayPal();
    expect((await back(paypal.choose(cancelled, 'cancel'))).html).toMatch(/You cancelled the payment[\s\S]*No money was taken[\s\S]*Try again/);
    const refused = await back(paypal.choose(await toPayPal(), 'refused'));
    expect(refused.html).toMatch(/The payment did not go through[\s\S]*no money was taken[\s\S]*href="\/_kz\/shop\/checkout\?product=guide&amp;lang=en"/);
    expect((await unfinished()).find((x: any) => x.status === 'refused')).toMatchObject({ number: null, lastError: expect.stringContaining('INSTRUMENT_DECLINED') });

    const form = await checkout('/_kz/shop/checkout?product=guide&lang=de');
    expect(form.html).toContain('<html lang="de"');
    for (const part of ['Reparaturanleitung', 'Mit PayPal bezahlen', '49\u00a0$']) expect(form.html).toContain(part);
    const r = await send({ ...fieldsOf(form.html), email: BUYER }), theirs = paypal.orders.get(new URL(r.headers.get('location')!).searchParams.get('token'));
    expect((await back(paypal.choose(theirs, 'pay'))).html).toContain('Bezahlt. Vielen Dank!');
    expect((await back('http://demo.test/_kz/shop/return?order=ord_00000000000000000000000000000000')).status).toBe(404);
  });

  it('asks again when the price has changed since the buyer saw it, and sells nothing that is off sale or that nobody published', async () => {
    await start();
    const { html } = await checkout();
    await env.ok('products.set', { id: 'guide', price: 5900 });
    const r = await send({ ...fieldsOf(html), email: BUYER }), again = await r.text();
    expect(r.status).toBe(409);
    expect(again).toContain('The price has changed. It is now $59.');
    expect(again).toContain(`value="${BUYER}"`);
    expect(await env.ok('orders.list')).toMatchObject({ total: 0, counts: { all: 0, unfinished: 0 } });
    expect((await send({ ...fieldsOf(again), email: BUYER })).status).toBe(303);
    expect((await send({ ...fieldsOf(again), email: 'no address' })).status).toBe(400);

    await env.ok('products.set', { id: 'guide', onSale: false });
    expect((await send({ ...fieldsOf(again), form: '0'.repeat(32), email: BUYER })).status).toBe(404);
    expect(await (await env.get('/')).text()).not.toContain('/_kz/shop/checkout');

    await env.ok('site.create', { slug: 'other', name: 'Other', domains: ['other.test'] });
    expect((await env.get('/_kz/shop/checkout?product=guide', 'other.test')).status).toBe(503);
  });

  it('limits the tries of a visitor, and tells who cannot reach PayPal that nothing was paid', async () => {
    await start();
    const fresh = async () => ({ ...fieldsOf((await checkout()).html), email: BUYER }), tries: number[] = [];
    for (let i = 0; i < 11; i++) tries.push((await send(await fresh(), 'demo.test', '192.0.2.77')).status);
    expect(tries).toEqual([...Array(10).fill(303), 429]);
    await paypal.stop();
    const r = await send(await fresh());
    expect([r.status, (await r.text()).includes('No money was taken.')]).toEqual([502, true]);
    // Sent to nobody, so nothing of it stays.
    expect(await env.ok('orders.list')).toMatchObject({ total: 0, counts: { all: 0, unfinished: 10 } });
  });
});

describe('an order is not paid', () => {
  /** Every way in which the site can hear of a payment. */
  async function ask(href: string, id: string) {
    const { html } = await back(href);
    await webhook({ event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { custom_id: id, status: 'COMPLETED' } });
    later(5 * MINUTE);
    await tick();
    await env.ok('orders.check', { id });
    return html;
  }

  it('by opening the return address without paying, or by a made-up webhook', async () => {
    await start();
    const theirs = await toPayPal(), id = ours(theirs);
    const html = await ask(`${theirs.back}&token=${theirs.id}&PayerID=ME`, id);
    expect(html).toContain('Not paid yet');
    expect(await order(id)).toMatchObject({ status: 'open', paidAt: null });
    for (const body of [{ id }, 'nothing', { resource: { id: 'NOTHINGOFOURS1' } }, { a: [theirs.id, id] }]) expect([(await webhook(body)).status, await (await webhook(body)).text()]).toEqual([200, '']);
    expect([count('/capture'), (await order(id)).status]).toEqual([0, 'open']);
  });

  const unit = (o: any) => o.purchase_units[0], capture = (o: any) => unit(o).payments?.captures[0];
  it.each([
    ['another amount', (x: any) => { x.amount.value = '1.00'; }, 'the amount is 1.00 USD'],
    ['another currency', (x: any) => { x.amount.currency_code = 'MXN'; }, 'the amount is 49.00 MXN'],
    ['another custom_id', (x: any) => { x.custom_id = 'ord_ffffffffffffffffffffffffffffffff'; }, 'the custom_id is that of something else'],
  ])('with %s, in the order at PayPal or only in the capture; the seller has to look', async (_, change, why) => {
    await start();
    // PayPal says so before the money is asked for: it is never asked for.
    const first = await toPayPal();
    paypal.tamper = (o: any) => { change(unit(o)); return o; };
    expect(await ask(paypal.choose(first, 'pay'), ours(first))).toContain('We have to look at this payment');
    expect(await order(ours(first))).toMatchObject({ status: 'review', paidAt: null, lastError: expect.stringContaining(why) });
    expect(count('/capture')).toBe(0);

    paypal.tamper = undefined;
    const second = await toPayPal();
    paypal.tamper = (o: any) => { if (capture(o)) change(capture(o)); return o; };
    expect(await ask(paypal.choose(second, 'pay'), ours(second))).toContain('Money may have been taken.');
    expect(await order(ours(second))).toMatchObject({ status: 'review', paidAt: null, lastError: expect.stringContaining(why) });
  });

  it('while PayPal holds the payment back; it is when the money comes, and refunded when it goes back', async () => {
    await start();
    const theirs = await toPayPal(), id = ours(theirs), home = paypal.choose(theirs, 'pending');
    expect(await ask(home, id)).toContain('PayPal is holding the payment');
    expect(await order(id)).toMatchObject({ status: 'pending', paidAt: null, lastError: 'PayPal holds the payment back (PENDING_REVIEW).' });
    later(2 * 24 * HOUR);
    await tick();
    expect((await order(id)).status).toBe('pending');
    paypal.finish(theirs);
    later(24 * HOUR);
    await tick();
    expect(await order(id)).toMatchObject({ status: 'paid', paidAt: clock.now.toISOString() });
    paypal.refund(theirs);
    await webhook({ event_type: 'PAYMENT.CAPTURE.REFUNDED', resource: { links: [{ href: `https://api-m.paypal.com/v2/payments/captures/${captures()[0].id}` }] } });
    await until('the order is refunded', async () => (await order(id)).status === 'refunded');
    expect((await back(home)).html).toContain('PayPal has refunded this payment.');
    expect(count('/capture')).toBe(1);
  });

  it('when nobody ever approved it: it is asked about for three days and then deleted', async () => {
    await start();
    const begun = clock.now.getTime(), id = ours(await toPayPal()), there = async () => (await env.run('orders.get', { id })).ok;
    for (let i = 0; i < 60 && await there(); i++) { expect(await order(id)).toMatchObject({ status: 'open', paidAt: null, nextCheckAt: expect.any(String) }); later(2 * HOUR); await tick(); }
    expect((await env.run('orders.get', { id })).error.code).toBe('order_not_found');
    expect(clock.now.getTime() - begun).toBeGreaterThan(72 * HOUR);
    expect(clock.now.getTime() - begun).toBeLessThan(76 * HOUR);
  });
});

describe('an order is paid once', () => {
  it('when the return, the webhook and the timer come at the same time', async () => {
    await start();
    const log = vi.spyOn(env.platform, 'log');
    const theirs = await toPayPal(), id = ours(theirs), home = paypal.choose(theirs, 'pay');
    later(3 * MINUTE);
    const [page] = await Promise.all([back(home), webhook({ event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id: theirs.id } }), tick()]);
    expect(page.html).toContain('Paid. Thank you!');
    expect([count('/capture'), captures().length, (await order(id)).status]).toEqual([1, 1, 'paid']);

    // Also where they do not know of each other, as in two processes: PayPal takes the money once, and one of them makes the change.
    const other = await toPayPal(), at = ours(other), shop = env.platform.shop as any, store = (fn: () => unknown) => env.platform.site('demo').db.transaction(fn);
    paypal.choose(other, 'pay');
    await Promise.all([1, 2, 3].map(() => shop.ask('demo', at, store)));
    expect([captures().length, (await order(at)).status, (await env.ok('orders.list', { status: 'paid' })).total]).toEqual([2, 'paid', 2]);
    expect(log.mock.calls.filter(([, said, about]) => said === 'order is paid' && (about as any).order === at)).toHaveLength(1);
  });

  it('by the timer, when the buyer approves and never comes back', async () => {
    vi.useFakeTimers({ toFake: ['setInterval'] });
    await start();
    const theirs = await toPayPal(), id = ours(theirs);
    paypal.choose(theirs, 'pay');
    vi.advanceTimersByTime(20_000);
    expect(count('/capture')).toBe(0); // its time has not come
    later(3 * MINUTE);
    vi.advanceTimersByTime(20_000);
    await until('the timer has asked PayPal', async () => (await order(id)).status === 'paid');
    expect(captures()).toHaveLength(1);
  });

  it('and nobody says that no money was taken when PayPal was asked for it and then does not know the order any more', async () => {
    await start();
    const theirs = await toPayPal(), id = ours(theirs), home = paypal.choose(theirs, 'pay');
    paypal.tamper = (o: any) => { if (o.purchase_units[0].payments) throw new Error('out of order'); return o; };
    await back(home);
    expect(await order(id)).toMatchObject({ status: 'open', lastError: expect.stringContaining('PayPal has a problem') });
    paypal.orders.delete(theirs.id);
    later(HOUR);
    await tick();
    expect(await order(id)).toMatchObject({ status: 'review', paidAt: null });
    expect((await back(home)).html).toContain('Money may have been taken.');
  });

  it('or not at all: whatever reason PayPal gives for not taking the money, the buyer reads that none was taken', async () => {
    await start();
    const theirs = await toPayPal(), id = ours(theirs);
    // It reads as approved, and the capture is refused for a reason that is not about the card.
    paypal.tamper = (o: any) => ({ ...o, status: 'APPROVED' });
    expect((await back(`${theirs.back}&token=${theirs.id}`)).html).toMatch(/The payment did not go through[\s\S]*no money was taken[\s\S]*Try again/);
    expect(await order(id)).toMatchObject({ status: 'refused', number: null, paidAt: null, nextCheckAt: new Date(clock.now.getTime() + 73 * HOUR).toISOString(), lastError: 'PayPal did not take the payment (ORDER_NOT_APPROVED).' });
  });

  it('after PayPal could not be asked, without anybody doing something', async () => {
    await start();
    const theirs = await toPayPal(), id = ours(theirs), home = paypal.choose(theirs, 'pay');
    paypal.tamper = () => { throw new Error('out of order'); };
    expect((await back(home)).html).toContain('Please do not pay again.');
    expect(await order(id)).toMatchObject({ status: 'open', lastError: expect.stringContaining('PayPal has a problem') });
    paypal.tamper = undefined;
    later(HOUR);
    await tick();
    expect(await order(id)).toMatchObject({ status: 'paid', lastError: null });
  });
});

describe('the launch price', () => {
  const LAUNCH = { launch: { price: 2900, places: 1 } };
  const home = async () => await (await env.get('/')).text();

  it('is never paid by more buyers than there are places, and the page changes without a publish', async () => {
    await start({ product: LAUNCH });
    expect(await home()).toMatch(/\$29<\/span> <s>\$49<\/s>[\s\S]*Launch price · places left: 1/);
    const live = (await env.ok('history.list')).snapshots.length, etag = (await env.get('/')).headers.get('etag');

    // Both have the page with the lower price open and send it at the same moment.
    const [one, other] = [fieldsOf((await checkout()).html), fieldsOf((await checkout()).html)];
    const both = await Promise.all([send({ ...one, email: 'a@example.com' }), send({ ...other, email: 'b@example.com' })]);
    expect(both.map((r) => r.status).sort()).toEqual([303, 409]);
    expect(await both.find((r) => r.status === 409)!.text()).toContain('It is now $49.');
    expect(await home()).not.toContain('$29');

    // The first one takes longer than the place is kept, so a second one gets it. Then both approve, and both come back at once.
    const [first] = paypal.orders.values();
    later(31 * MINUTE);
    expect(await home()).toContain('$29');
    const second = await toPayPal('c@example.com');
    expect(second.purchase_units[0].amount.value).toBe('29.00');
    const pages = await Promise.all([first, second].map((o) => back(paypal.choose(o, 'pay'))));
    expect(pages[0]!.html).toMatch(/The launch price is over[\s\S]*No money was taken\. Repair guide now costs \$49\.[\s\S]*Try again/);
    expect(pages[1]!.html).toContain('Paid. Thank you!');
    expect([(await order(ours(first))).status, (await order(ours(second))).status, captures().length]).toEqual(['launch_over', 'paid', 1]);

    const now = await home();
    expect(now).toContain('$49');
    expect(now).not.toContain('$29');
    expect((await env.get('/')).headers.get('etag')).not.toBe(etag);
    expect((await env.ok('history.list')).snapshots).toHaveLength(live);
    // The money goes back, the place does not; the seller can add one.
    paypal.refund(second);
    await env.ok('orders.check', { id: ours(second) });
    expect([(await order(ours(second))).status, (await home()).includes('$29')]).toEqual(['refunded', false]);
    await env.ok('products.set', { id: 'guide', launch: { price: 2900, places: 2 } });
    expect(await home()).toContain('$29');
  });

  it('is still there for who comes back late while a place is free, and free again at once when somebody turns back', async () => {
    await start({ product: LAUNCH });
    const slow = await toPayPal();
    later(40 * MINUTE);
    expect((await back(paypal.choose(slow, 'pay'))).html).toContain('We have received $29');
    await env.ok('products.set', { id: 'guide', launch: { price: 2900, places: 2 } });
    const gone = await toPayPal();
    expect(await home()).not.toContain('$29');
    await back(paypal.choose(gone, 'cancel'));
    expect(await home()).toContain('$29');
    expect((await env.ok('products.get', { id: 'guide' })).launch).toEqual({ price: 2900, places: 2, taken: 1, left: 1 });
  });
});

describe('who may buy where', () => {
  const real = async () => { await start({ real: true }); asRealPayPal(); };

  it('in sandbox mode only the signed test address opens the checkout under a real domain, for 24 hours', async () => {
    await real();
    expect((await env.run('products.set', { id: 'guide', onSale: true })).error).toMatchObject({ code: 'paypal_not_connected', fix: expect.stringContaining('paypal.set') });
    await connect('sandbox');
    await env.ok('products.set', { id: 'guide', onSale: true });
    // On one's own computer, before there is a domain.
    expect((await checkout()).status).toBe(200);

    await env.ok('site.domains.add', { domain: 'www.example.com' });
    const shown = await (await env.get('/', 'www.example.com')).text();
    expect([shown.includes('$49'), shown.includes('/_kz/shop/'), shown.includes('"Product"')]).toEqual([true, false, false]);
    const plain = '/_kz/shop/checkout?product=guide&lang=en';
    // A local name proves nothing any more: anybody can send one.
    for (const host of ['www.example.com', 'demo.test', 'localhost', 'other.example.org']) expect((await checkout(plain, host)).status, host).toBe(404);
    expect((await send({ product: 'guide', price: '4900 USD', lang: 'en', email: BUYER }, 'www.example.com')).status).toBe(404);

    const { test } = await env.ok('paypal.get'), u = new URL(test.addresses[0].url), at = u.pathname + u.search;
    expect([u.origin, test.addresses[0].product, test.until]).toEqual(['https://www.example.com', 'guide', new Date(clock.now.getTime() + 24 * HOUR).toISOString()]);
    const form = await checkout(at, u.host);
    expect(form.headers.get('content-security-policy')).toContain("form-action 'self' https://*.paypal.com;");
    const r = await send({ ...fieldsOf(form.html), email: BUYER }, u.host);
    expect([r.status, new URL(r.headers.get('location')!).origin]).toEqual([303, 'https://www.paypal.com']);
    const [theirs] = paypal.orders.values();
    expect((await back(paypal.choose(theirs, 'pay'))).html).toContain('Paid. Thank you!');
    expect(await order()).toMatchObject({ status: 'paid', mode: 'sandbox', test: true, origin: 'https://www.example.com' });

    const [until, sign] = u.searchParams.get('test')!.split('.');
    for (const wrong of [`${Number(until) + 1}.${sign}`, `${until}.${'0'.repeat(64)}`, '1', '']) expect((await checkout(`${plain}&test=${wrong}`, u.host)).status, wrong).toBe(404);
    later(24 * HOUR + 1);
    expect((await checkout(at, u.host)).status).toBe(404);
  });

  it('gives no test address that would not open: on the internet the website needs a domain first', async () => {
    clock = { now: new Date('2027-03-01T09:00:00Z') };
    paypal = await startPractice();
    env = await makeEnv({ now: () => clock.now, site: false });
    createSite(env.platform, 'test', { slug: 'demo', name: 'Demo Salon' });
    asRealPayPal();
    const from = async (origin: string, name: string, input = {}) => (await execute({ platform: env.platform, actor: ADMIN, siteSlug: 'demo', origin }, name, input) as any).data;
    await env.ok('publish', {});
    await connect('sandbox');
    await env.ok('products.set', PRODUCT);
    await released(env.ok, 'guide');
    await env.ok('products.set', { id: 'guide', onSale: true });
    const at = async (origin: string) => (await from(origin, 'paypal.get')).test.addresses.map((x: any) => new URL(x.url)), todo = async (origin: string) => (await from(origin, 'products.get', { id: 'guide' })).todo.join(' ');
    const [own] = await at('http://localhost:8080');
    expect([own.origin, (await checkout(own.pathname + own.search, own.host)).status]).toEqual(['http://localhost:8080', 200]);
    expect(await todo('http://localhost:8080')).not.toContain('site.domains.add');

    const host = 'my-site.example.workers.dev';
    expect(await at(`https://${host}`)).toEqual([]);
    expect(await todo(`https://${host}`)).toContain('site.domains.add');
    await env.ok('site.domains.add', { domain: host });
    const [there] = await at(`https://${host}`);
    expect([there.origin, (await checkout(there.pathname + there.search, there.host)).status]).toEqual([`https://${host}`, 200]);
  });

  it('in live mode everybody, and PayPal leads back to a domain of the site, whatever name the request had', async () => {
    await real();
    await withEmail();
    await connect('live');
    await env.ok('products.set', { id: 'guide', onSale: true });
    await env.ok('site.domains.add', { domain: 'www.example.com' });
    expect(await (await env.get('/', 'www.example.com')).text()).toContain('/_kz/shop/checkout');
    const form = await checkout(undefined, 'www.example.com');
    expect(form.html).not.toContain('Test:');
    expect((await send({ ...fieldsOf(form.html), email: BUYER }, 'thief.example.org')).status).toBe(303);
    const [theirs] = paypal.orders.values();
    expect([theirs.back, theirs.cancel].map((x: string) => new URL(x).origin)).toEqual(['https://www.example.com', 'https://www.example.com']);
    expect((await env.ok('products.get', { id: 'guide' })).todo).toEqual([]);
    // Orders of the sandbox take no launch place of the real sale.
    await env.ok('products.set', { id: 'guide', launch: { price: 2900, places: 1 } });
    await toPayPalAt('www.example.com');
    expect((await env.ok('products.get', { id: 'guide' })).launch.left).toBe(0);
    await connect('sandbox');
    expect((await env.ok('products.get', { id: 'guide' })).launch.left).toBe(1);
  });
  const toPayPalAt = async (host: string) => expect((await send({ ...fieldsOf((await checkout(undefined, host)).html), email: BUYER }, host)).status).toBe(303);

  it('with the practice PayPal only under names of one\'s own computer or network', async () => {
    await start();
    await env.ok('site.domains.add', { domain: 'www.example.com' });
    for (const [host, status] of [['www.example.com', 404], ['8.8.8.8', 404], ['localhost:8080', 200], ['127.0.0.1:8080', 200], ['192.168.1.20', 200], ['demo.test', 200]] as const) expect((await checkout(undefined, host)).status, host).toBe(status);
    expect(await (await env.get('/', 'www.example.com')).text()).not.toContain('/_kz/shop/');
    expect(await (await env.get('/', 'localhost:8080')).text()).toContain('/_kz/shop/');
  });

  it('only a practice PayPal on this computer is taken, and the guard against private addresses stays closed for everything else', async () => {
    const good = ['http://127.0.0.1:4010', 'http://localhost:4010', 'http://127.0.0.1:4010/'];
    const bad = ['https://127.0.0.1:4010', 'http://127.0.0.2:4010', 'http://192.168.1.4:4010', 'https://api-m.paypal.com', 'http://localhost.example.com', 'http://127.0.0.1:4010/v2', 'http://me@127.0.0.1:4010', 'http://127.0.0.1:4010?x', 'practice'];
    for (const x of good) expect([onThisComputer(x), practiceOrigin(x)], x).toEqual([true, new URL(x).origin]);
    for (const x of bad) { expect(onThisComputer(x), x).toBe(false); expect(() => practiceOrigin(x), x).toThrow('KEELZEN_PAYPAL_URL'); }
    await start();
    await expect(env.platform.ports.practice!.safeFetch('http://127.0.0.1:1/')).rejects.toMatchObject({ code: 'url_forbidden' });
    await expect(env.platform.ports.fetcher.safeFetch(paypal.url)).rejects.toMatchObject({ code: 'url_forbidden' });
    expect((await env.run('media.upload', { url: `${paypal.url}/x.png`, alt: 'x' })).error.code).toBe('url_forbidden');
  });
});

describe('the account at PayPal', () => {
  it('is asked before it is stored, is told one address to call, and its secret and the email of a buyer are in no journal, answer or log', async () => {
    await start({ real: true });
    asRealPayPal();
    const said: string[] = [], log = vi.spyOn(env.platform, 'log'), print = (['log', 'warn', 'error'] as const).map((k) => vi.spyOn(console, k));
    const ask = async (name: string, input: unknown = {}) => { const r = await env.run(name, input); said.push(JSON.stringify(r)); return r; };
    const wrong = 'WrongSecret-0123456789';
    expect((await ask('paypal.set', { mode: 'sandbox', clientId: 'client-of-sandbox', secret: wrong })).error).toMatchObject({ code: 'paypal_denied' });
    expect((await ask('paypal.get')).data).toMatchObject({ connected: false, sandbox: { clientId: null, secretSet: false } });
    expect((await ask('paypal.set', { mode: 'sandbox', secret: `${SECRETS.sandbox} with a space` })).ok).toBe(false);
    expect((await ask('paypal.set', { mode: 'sandbox', clientId: 'client-of-sandbox', secret: SECRETS.sandbox })).data).toMatchObject({ connected: true, webhook: null, problem: expect.stringContaining('domain') });
    await env.ok('site.domains.add', { domain: 'www.example.com' });
    for (let i = 0; i < 2; i++) expect((await ask('paypal.check')).data.webhook).toEqual({ url: 'https://www.example.com/_kz/shop/paypal', registered: true });
    expect((await ask('paypal.set', { mode: 'live', clientId: 'client-of-live', secret: SECRETS.live })).data).toMatchObject({ mode: 'live', sandbox: { secretSet: true }, live: { clientId: 'client-of-live', secretSet: true } });
    // Sandbox and live are one server here, so the second one finds the address there.
    expect(paypal.webhooks.map((w: any) => w.url)).toEqual(['https://www.example.com/_kz/shop/paypal']);
    expect(paypal.webhooks[0].event_types.map((x: any) => x.name)).toEqual(expect.arrayContaining(['CHECKOUT.ORDER.APPROVED', 'PAYMENT.CAPTURE.COMPLETED', 'PAYMENT.CAPTURE.REFUNDED']));

    await withEmail();
    await ask('products.set', { id: 'guide', onSale: true });
    await send({ ...fieldsOf((await checkout(undefined, 'www.example.com')).html), email: BUYER }, 'www.example.com');
    const [{ id }] = await unfinished();
    paypal.tamper = () => { throw new Error('out of order'); };
    await ask('orders.check', { id });
    await ask('orders.check', { id: BUYER });
    paypal.tamper = undefined;
    await ask('orders.list', { q: BUYER, unfinished: true });
    await ask('batch', { commands: [{ cmd: 'orders.list', input: { q: BUYER } }, { cmd: 'products.set', input: { id: 'guide', price: 5000 } }] });
    const { commands } = await (await env.app.request('/api/commands', { headers: { host: 'demo.test', authorization: `Bearer ${env.token(['admin'], null)}` } })).json() as any;
    for (const c of commands) if (!c.write && !c.input.required?.length) await ask(c.name);
    const journal = JSON.stringify((await env.ok('journal.list', { limit: 200 })).entries);
    for (const name of ['paypal.set', 'products.set', 'orders.check']) expect(journal).toContain(name);
    expect(journal).not.toContain(BUYER);
    const lines = JSON.stringify([...log.mock.calls, ...print.flatMap((s) => s.mock.calls)]);
    expect(lines).toContain('PayPal could not be asked');
    expect(lines).not.toContain(BUYER);
    for (const secret of [wrong, SECRETS.sandbox, SECRETS.live]) for (const text of [said.join('\n'), journal, lines]) expect(text).not.toContain(secret);

    expect((await ask('paypal.set', { mode: 'live', secret: null })).data).toMatchObject({ connected: false, live: { clientId: null, secretSet: false } });
    expect(await (await env.get('/', 'www.example.com')).text()).not.toContain('/_kz/shop/');
  });
});

describe('products', () => {
  it('refuse a currency that PayPal does not take, and take the currency of the site when it does', async () => {
    env = await makeEnv();
    const p = { id: 'guide', name: 'Repair guide', price: 4900 };
    for (const make of [() => env.run('products.set', { ...p, currency: 'VND' }), async () => { await env.ok('site.update', { patch: { currency: 'VND' } }); return env.run('products.set', p); }]) {
      expect((await make()).error).toMatchObject({ code: 'currency_not_supported', field: 'currency', message: expect.stringContaining('VND'), fix: expect.stringMatching(/USD.*VND/) });
    }
    await env.ok('site.update', { patch: { currency: 'JPY' } });
    expect(await env.ok('products.set', p)).toMatchObject({ currency: 'JPY', now: { price: 4900, text: '¥4,900' }, renewalPrice: 4900, updateMonths: 12, onSale: false });
    expect((await env.run('products.set', { id: 'guide', currency: 'EUR' })).error).toMatchObject({ code: 'field_required', field: 'price' });
    for (const price of [49.5, 0, -1]) expect((await env.run('products.set', { ...p, price })).error.code).toBe('invalid_input');
    expect((await env.run('products.set', { ...p, launch: { price: 4900, places: 5 } })).error.code).toBe('invalid_price');
    expect((await env.run('products.set', { id: 'other' })).error).toMatchObject({ code: 'field_required', field: 'name' });
  });

  it('count at once: they need the scope publish, no undo or restore touches them, and one with orders stays', async () => {
    await start();
    const design = { ...ADMIN, scopes: ['design' as const] }, publisher = { ...ADMIN, scopes: ['publish' as const] }, reader = { ...ADMIN, scopes: ['read' as const] };
    expect((await env.run('products.set', { id: 'guide', price: 100 }, design)).error.code).toBe('forbidden');
    expect((await env.run('orders.list', {}, reader)).error.code).toBe('forbidden');
    expect((await env.run('paypal.get', {}, publisher)).error.code).toBe('forbidden');
    const { live } = await env.ok('history.list').then((h) => ({ live: h.snapshots[0].id }));
    await env.ok('products.set', { id: 'guide', price: 5900 }, publisher);
    await env.ok('sections.update', { id: 'buy', html: SLOT.replace('<h2>Repair guide', '<h2>The repair guide') });
    await env.ok('undo', {});
    await env.ok('history.restore', { snapshot: live });
    await env.ok('rollback', { snapshot: live });
    expect(await env.ok('products.get', { id: 'guide' })).toMatchObject({ price: 5900, pages: ['/'] });
    expect((await env.ok('journal.list', { command: 'products.set' })).entries).toHaveLength(3);

    await env.ok('products.set', { id: 'spare', name: 'Spare', price: 100 });
    expect(await env.ok('products.delete', { id: 'spare' })).toEqual({ deleted: 'spare', pages: [] });
    // An unfinished purchase can still be paid. Then there is an order, which names the product for good.
    const theirs = await toPayPal();
    expect((await env.run('products.delete', { id: 'guide' })).error).toMatchObject({ code: 'product_in_use', data: { unfinished: true }, message: expect.stringContaining('unfinished purchase'), fix: expect.stringMatching(/goes away by itself.*orders\.delete/) });
    await back(paypal.choose(theirs, 'pay'));
    expect((await env.run('products.delete', { id: 'guide' })).error).toMatchObject({ code: 'product_in_use', message: expect.stringContaining('has orders') });
  });

  it('have a slot that is stored with a mark of its own, which 1.0.6 and 1.0.7 do not take for a slot that they lack', async () => {
    await start();
    const stored = () => env.platform.site('demo').db.get<{ html: string }>("SELECT html FROM sections WHERE id='buy'")!.html;
    expect(stored()).toContain('<span data-kz-tag="later:kz-slot" name="product" of="guide"></span>');
    expect(stored()).not.toContain('<kz-slot');
    expect((await env.ok('sections.get', { id: 'buy' })).html).toContain('<kz-slot name="product" of="guide"></kz-slot>');
  });

  it('say what is missing before they can be sold, and validate names a slot without its product', async () => {
    env = await makeEnv();
    const { todo } = await env.ok('products.set', PRODUCT);
    expect(todo.map((x: string) => x.split(/[ :]/)[0])).toEqual(['Connect', 'Add', 'Put', 'Put']);
    await env.ok('sections.create', { page: 'home', id: 'buy', html: SLOT.replace('of="guide"', 'of="nothing"') });
    expect((await env.ok('validate')).errors).toMatchObject([{ code: 'product_missing' }]);
  });

  it('are shown in a static copy with the normal price and without the button, and the export says so', async () => {
    await start({ product: { launch: { price: 2900, places: 5 } } });
    const files = new Map<string, string | Uint8Array>();
    const { warnings } = await exportSite(env.platform, 'demo', async (path, body) => { files.set(path, body); }, { origin: 'https://www.example.com' });
    const html = String(files.get('index.html'));
    expect([html.includes('$49'), html.includes('$29'), html.includes('/_kz/shop/')]).toEqual([true, false, false]);
    expect(warnings).toEqual([expect.stringContaining('Nobody can buy in a static copy')]);
  });
});
