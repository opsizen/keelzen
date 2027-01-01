// What comes after the purchase: the months of new versions and their renewal, the emails about a new version, refunds, and buyers that the seller adds. Against the practice PayPal
// (scripts/paypal-practice.mjs), with a set clock. How an order gets paid is in shop.test.ts, and what a buyer downloads in shop-files.test.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { execute, getCommand, listCommands, toolName } from '../src/commands/index.js';
import { KzError } from '../src/core/errors.js';
import { PayPal } from '../src/core/paypal.js';
import { savePayPal } from '../src/core/shop.js';
import { ADMIN, makeEnv, withoutPractice, type Env } from './helpers.js';

const { startPractice } = await import(new URL('../scripts/paypal-practice.mjs', import.meta.url).href);
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, BUYER = 'jo.buyer@example.com', START = '2027-01-31T09:00:00.000Z', END = '2028-01-31T09:00:00.000Z';
const RESEND = { provider: 'resend', from: 'Demo Salon <shop@example.com>', to: ['owner@example.com'], secret: 're_0123456789abcdef' };

let env: Env, paypal: any, clock: { now: Date };
afterEach(async () => { vi.restoreAllMocks(); env?.close(); await paypal?.stop(); paypal = undefined; });

const at = (iso: string) => { clock.now = new Date(iso); };
const later = (ms: number) => { clock.now = new Date(clock.now.getTime() + ms); };
/** A published site that sells the guide in version 1.0.0, for $49 and $20 for a renewal. */
async function shop(product: object = {}) {
  clock = { now: new Date(START) };
  paypal = await startPractice();
  env = await makeEnv({ now: () => clock.now, paypal: paypal.url, locales: ['en', 'de'] });
  vi.spyOn(env.platform, 'log').mockImplementation(() => undefined);
  await env.ok('products.set', { id: 'guide', name: { en: 'Repair guide', de: 'Reparaturheft' }, currency: 'USD', price: 4900, renewalPrice: 2000, ...product });
  await release('1.0.0');
  await env.ok('products.set', { id: 'guide', onSale: true });
  await env.ok('sections.create', { page: 'home', id: 'buy', html: '<section class="kz-section"><div class="kz-container"><kz-slot name="product" of="guide"></kz-slot></div></section>' });
  await env.ok('publish', {});
}
const make = (version: string) => env.ok('products.versions.upload', { product: 'guide', version, file: 'guide.zip', index: 0, data: Buffer.from(`file ${version}`).toString('base64'), done: true });
async function release(version: string, notify = false) { await make(version); return env.ok('products.versions.release', { product: 'guide', version, notify }); }
const emailsOf = async (version: string) => (await env.ok('products.versions.list', { product: 'guide' })).versions.find((v: any) => v.version === version).emails;

/** An email service of the kind of Resend. `daily`: so many a day, of which each answer counts the used ones. */
function service(daily?: number) {
  const got: any[] = [], used = new Map<string, number>();
  env.platform.notifier.fetchImpl = (async (_: string, init: any) => {
    const day = clock.now.toISOString().slice(0, 10), n = (used.get(day) ?? 0) + 1;
    if (daily && n > daily) return Response.json({ statusCode: 429, name: 'daily_quota_exceeded', message: 'You have reached your daily email sending quota.' }, { status: 429 });
    used.set(day, n);
    got.push({ ...JSON.parse(init.body), day });
    return Response.json({ id: String(n) }, daily ? { headers: { 'x-resend-daily-quota': String(n) } } : undefined);
  }) as any;
  const notices = (version = '') => got.filter((m) => /version .* is here|ist da/i.test(m.subject) && m.subject.includes(version));
  return { got, used, notices, to: (who: string) => got.filter((m) => m.to.includes(who)) };
}
const send = async (times = 6) => { for (let i = 0; i < times; i++) { await env.platform.mails.tick(); later(15_000); } };

let ip = 0;
const post = (path: string, fields: Record<string, string>) =>
  env.app.request(path, { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/x-www-form-urlencoded', 'x-test-ip': `198.51.100.${++ip % 250}` }, body: new URLSearchParams(fields).toString() });
const page = async (path: string) => { const r = await env.get(path); return { status: r.status, html: await r.text() }; };
const theirsOf = async (r: Response) => { expect(r.status, await r.clone().text()).toBe(303); return paypal.orders.get(new URL(r.headers.get('location')!).searchParams.get('token')); };
/** Pays at PayPal and comes back; the answer is where the buyer ends. */
const pay = async (theirs: any) => { const u = new URL(paypal.choose(theirs, 'pay')), r = await env.get(u.pathname + u.search); expect(r.status, await r.clone().text()).toBe(303); return r.headers.get('location')!; };
interface Bought { id: string; home: string; theirs: any }
async function buy(email = BUYER, lang = 'en'): Promise<Bought> {
  const form = await page(`/_kz/shop/checkout?product=guide&lang=${lang}`), fields = Object.fromEntries([...form.html.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
  const theirs = await theirsOf(await post('/_kz/shop/checkout', { ...fields, email }));
  return { theirs, id: theirs.purchase_units[0].custom_id, home: await pay(theirs) };
}
const priceIn = (html: string) => /name="price" value="([^"]+)"/.exec(html)?.[1];
const toRenew = async (home: string) => theirsOf(await post(`${home}/renew`, { price: priceIn((await page(home)).html)! }));
const order = (id: string) => env.ok('orders.get', { id });
const file = async (home: string, version: string) => (await env.get(`${home}/${version}/guide.zip`)).status;
const refund = (id: string, amount = 4900, currency = 'USD') => env.run('orders.refund', { id, amount, currency });
const refunds = () => paypal.calls.filter((c: string) => c.endsWith('/refund')).length;
const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (await ok()) return; throw new Error(`timed out waiting: ${what}`); };

describe('the months of new versions', () => {
  it('have a version of their last moment and none of the moment after, and what belongs to the order stays for years', async () => {
    await shop();
    const { id, home } = await buy();
    expect((await order(id)).updatesUntil).toBe(END);
    expect((await page(home)).html).toContain('New versions are included until January 31, 2028.');
    at(END);
    await release('2.0.0');
    at('2028-01-31T09:00:00.001Z');
    await release('3.0.0');
    at('2030-01-31T09:00:00.000Z');
    expect([await file(home, '1.0.0'), await file(home, '2.0.0'), await file(home, '3.0.0')]).toEqual([200, 200, 404]);
    const { html } = await page(home);
    for (const part of ['New versions were included until January 31, 2028.', 'Released since then:', '<li>Version 3.0.0', 'Renew for $20', 'released until January 31, 2031']) expect(html).toContain(part);
  });

  it('get longer by a renewal: before the end from there on, after it from the payment on, at the renewal price, and the link stays', async () => {
    await shop({ launch: { price: 900, places: 50 } });
    const early = await buy(), late = await buy('b@example.com');
    at('2027-12-01T10:00:00.000Z');
    expect(priceIn((await page(early.home)).html)).toBe('2000 USD');
    const renewal = await toRenew(early.home);
    expect(renewal.purchase_units[0].amount).toEqual({ value: '20.00', currency_code: 'USD' });
    expect(await pay(renewal)).toBe(early.home);
    const own = await order(early.id), extra = await order(renewal.purchase_units[0].custom_id);
    expect(own).toMatchObject({ updatesUntil: '2029-01-31T09:00:00.000Z', renewals: [{ id: extra.id, status: 'paid' }] });
    expect(extra).toMatchObject({ kind: 'renewal', renews: early.id, amount: 2000, launch: false, email: BUYER, status: 'paid' });
    expect((await env.ok('products.get', { id: 'guide' })).launch.left).toBe(48);
    expect((await page(early.home)).html).toContain('Renewal: Repair guide');

    at('2028-03-01T00:00:00.000Z');
    await release('2.0.0');
    expect([await file(early.home, '2.0.0'), await file(late.home, '2.0.0')]).toEqual([200, 404]);
    at('2028-06-15T10:00:00.000Z');
    expect(await pay(await toRenew(late.home))).toBe(late.home);
    expect([(await order(late.id)).updatesUntil, await file(late.home, '2.0.0')]).toEqual(['2029-06-15T10:00:00.000Z', 200]);
  });

  it('get longer twice when two renewals are paid at the same moment', async () => {
    await shop();
    const { id, home } = await buy(), two = [await toRenew(home), await toRenew(home)];
    expect(await Promise.all(two.map(pay))).toEqual([home, home]);
    expect(await order(id)).toMatchObject({ updatesUntil: '2030-01-31T09:00:00.000Z', renewals: [{ status: 'paid' }, { status: 'paid' }] });
  });

  it('cannot be renewed at a price that the buyer has not read, or while the product is off sale', async () => {
    await shop();
    const { home } = await buy(), calls = paypal.calls.length;
    await env.ok('products.set', { id: 'guide', renewalPrice: 2500 });
    const r = await post(`${home}/renew`, { price: '2000 USD' });
    expect([r.status, priceIn(await r.text())]).toEqual([409, '2500 USD']);
    await env.ok('products.set', { id: 'guide', onSale: false });
    expect([(await post(`${home}/renew`, { price: '2500 USD' })).status, priceIn((await page(home)).html), paypal.calls.length]).toEqual([409, undefined, calls]);
  });

  it('are renewed at the amount that was set, also when it was the same as the price, and at the price when none was set', async () => {
    await shop({ renewalPrice: 4900 });
    const { home } = await buy(), set = (patch: object) => env.ok('products.set', { id: 'guide', ...patch });
    expect(await set({ price: 5900 })).toMatchObject({ price: 5900, renewalPrice: 4900, renewalFixed: true });
    expect((await toRenew(home)).purchase_units[0].amount).toEqual({ value: '49.00', currency_code: 'USD' });
    expect(await set({ renewalPrice: null })).toMatchObject({ renewalPrice: 5900, renewalFixed: false });
    await set({ price: 6900 });
    expect((await env.ok('products.list')).products[0]).toMatchObject({ renewalPrice: 6900, renewalFixed: false });
    expect(priceIn((await page(home)).html)).toBe('6900 USD');
  });

  it('of a test end at once with a day that is over: what was released stays, the next version is locked, and a renewal opens it through the same link', async () => {
    await shop();
    const { id, home } = await buy(), files = async () => [await file(home, '1.0.0'), await file(home, '1.1.0'), await file(home, '1.2.0')];
    later(HOUR);
    await release('1.1.0');
    later(HOUR);
    expect((await env.ok('orders.update', { id, updatesUntil: '2020-01-01' })).updatesUntil).toBe(clock.now.toISOString());
    later(HOUR);
    await release('1.2.0');
    expect(await files()).toEqual([200, 200, 404]);
    const { html } = await page(home);
    for (const part of ['New versions were included until January 31, 2027.', 'Released since then:', '<li>Version 1.2.0', 'Renew for $20']) expect(html).toContain(part);
    expect(await pay(await toRenew(home))).toBe(home);
    expect(await files()).toEqual([200, 200, 200]);
    // And once more, after the renewal; a day to come is taken as it is.
    later(HOUR);
    expect((await env.ok('orders.update', { id, updatesUntil: '2027-01-31T00:00:00Z' })).updatesUntil).toBe(clock.now.toISOString());
    expect((await env.ok('orders.update', { id, updatesUntil: '2027-03-01' })).updatesUntil).toBe('2027-03-01T23:59:59.999Z');
  });

  it('of a test end with yesterday also in the early morning in the east, where that day is not over in UTC, and stay ended when somebody chooses a day once more', async () => {
    await shop();
    await env.ok('site.update', { patch: { timezone: 'Asia/Ho_Chi_Minh' } });
    at('2027-02-01T22:00:00.000Z');
    const { id, home } = await buy(), files = async () => [await file(home, '1.0.0'), await file(home, '1.1.0'), await file(home, '1.2.0')], choose = async (updatesUntil: string) => (await env.ok('orders.update', { id, updatesUntil })).updatesUntil;
    later(MINUTE);
    await release('1.1.0');
    at('2027-02-01T23:30:00.000Z'); // 06:30 on February 2
    expect(await choose('2027-02-01')).toBe('2027-02-01T23:30:00.000Z');
    later(MINUTE);
    await release('1.2.0');
    expect(await files()).toEqual([200, 200, 404]);
    later(MINUTE);
    expect([await choose('2027-01-31'), await choose('2027-02-01'), await files()]).toEqual(['2027-02-01T23:30:00.000Z', '2027-02-01T23:30:00.000Z', [200, 200, 404]]);
    expect(await pay(await toRenew(home))).toBe(home);
    expect(await files()).toEqual([200, 200, 200]);
    // Today is not over.
    expect(await choose('2027-02-02')).toBe('2027-02-02T23:59:59.999Z');
  });
});

describe('the emails about a new version', () => {
  it('go once to every buyer who has a right to it, with the notes in the language of the order, and to nobody else', async () => {
    await shop();
    const mail = service();
    await env.ok('notifications.set', RESEND);
    const a = await buy('A@example.com'), b = await buy('b@example.com', 'de');
    await buy('a@example.com');
    const back = await buy('refunded@example.com'), no = await buy('declined@example.com'), test = await buy('sandbox@example.com');
    expect((await refund(back.id)).data.status).toBe('refunded');
    env.platform.site('demo').db.run("UPDATE orders SET mode='sandbox' WHERE id=?", test.id);
    await env.ok('orders.add', { product: 'guide', email: 'hand@example.com', send: false });
    await env.ok('orders.add', { product: 'guide', email: 'over@example.com', paidAt: '2025-06-01', send: false });

    // Programs that check emails open the link in them: only the button changes something.
    expect((await page(`${no.home}/emails`)).html).toContain('You get an email when there is a new version of Repair guide.');
    expect((await order(no.id)).notices).toBe(true);
    expect(await (await post(`${no.home}/emails`, { want: 'no' })).text()).toContain('You get no emails about new versions');
    expect((await order(no.id)).notices).toBe(false);

    later(DAY);
    await env.ok('products.versions.set', { product: 'guide', version: '2.0.0', notes: { en: '- New colors', de: '- Neue Farben' } });
    await make('2.0.0');
    const right = ['a@example.com', 'b@example.com', 'hand@example.com'], told = () => mail.notices('2.0.0').map((m) => m.to[0].toLowerCase()).sort();
    expect((await env.run('products.versions.release', { product: 'guide', version: '2.0.0' })).error).toMatchObject({ code: 'invalid_input', field: 'notify' });
    expect((await emailsOf('2.0.0')).next).toBe(3);
    expect(await env.ok('products.versions.release', { product: 'guide', version: '2.0.0', notify: true })).toMatchObject({ notified: 3, emails: { next: 0, sent: 0, waiting: 3, failed: 0 } });
    // Withdrawn before they went out: nobody hears of it, until it is back.
    await env.ok('products.versions.withdraw', { product: 'guide', version: '2.0.0' });
    await send();
    expect(told()).toEqual([]);
    const again = () => env.ok('products.versions.release', { product: 'guide', version: '2.0.0', notify: true });
    expect((await again()).notified).toBe(3);
    await send();
    expect(told()).toEqual(right);
    expect(await emailsOf('2.0.0')).toEqual({ next: 0, sent: 3, waiting: 0, failed: 0 });
    const german = mail.to('b@example.com').at(-1), english = mail.to('A@example.com').concat(mail.to('a@example.com')).at(-1);
    for (const part of ['Neue Farben', b.home, `${b.home}/emails`]) for (const body of [german.text, german.html]) expect(body).toContain(part);
    expect([german.text.includes('New colors'), english.text.includes('New colors'), english.text.includes('/_kz/shop/o/')]).toEqual([false, true, true]);
    expect(a.home).not.toBe(b.home);

    expect((await again()).notified).toBe(0);
    await env.ok('products.versions.withdraw', { product: 'guide', version: '2.0.0' });
    expect((await again()).notified).toBe(0);
    await send();
    expect(told()).toEqual(right);

    later(DAY);
    const count = mail.got.length;
    expect(await release('3.0.0')).toMatchObject({ notified: 0, emails: { next: 3, sent: 0, waiting: 0 } });
    await send();
    expect(mail.got).toHaveLength(count);
    // Whoever wants them again gets the next one.
    await post(`${no.home}/emails`, { want: 'yes' });
    expect((await emailsOf('3.0.0')).next).toBe(4);
  });

  it('reach 250 buyers in three days when the service takes 100 a day, and a receipt in between goes out at once', async () => {
    await shop();
    const mail = service(100);
    await env.ok('notifications.set', RESEND);
    for (let i = 0; i < 250; i++) await env.ok('orders.add', { product: 'guide', email: `buyer${i}@example.com`, send: false });
    later(HOUR);
    expect((await release('2.0.0', true)).notified).toBe(250);
    for (const day of [0, 1, 2]) {
      at(new Date(Date.parse(START) + day * DAY + 2 * HOUR).toISOString());
      await send(20);
      if (day) continue;
      // The day is nearly used up, and what is left of it is not for notices.
      expect([mail.notices().length, await emailsOf('2.0.0')]).toEqual([90, { next: 0, sent: 90, waiting: 160, failed: 0 }]);
      const { emails: { buyer } } = await env.ok('orders.add', { product: 'guide', email: 'new@example.com', send: true });
      expect([buyer.status, mail.to('new@example.com')[0].day]).toEqual(['sent', START.slice(0, 10)]);
    }
    expect([mail.notices().length, new Set(mail.notices().map((m) => m.to[0])).size, Math.max(...mail.used.values()) <= 100]).toEqual([250, 250, true]);
    expect(await emailsOf('2.0.0')).toMatchObject({ sent: 250, waiting: 0, failed: 0 });
  }, 120_000);

  it('wait for the next day when the service only says no, and are given up after seven', async () => {
    await shop();
    await env.ok('notifications.set', RESEND);
    const { id } = await env.ok('orders.add', { product: 'guide', email: BUYER, send: false });
    let asked = 0;
    env.platform.notifier.fetchImpl = (async () => { asked++; return Response.json({ name: 'daily_quota_exceeded' }, { status: 429 }); }) as any;
    later(HOUR);
    await release('2.0.0', true);
    await send();
    expect([asked, await emailsOf('2.0.0')]).toEqual([1, { next: 0, sent: 0, waiting: 1, failed: 0 }]);
    for (let day = 0; day < 9; day++) { later(DAY); await send(2); }
    expect([asked <= 8, (await emailsOf('2.0.0')).failed]).toEqual([true, 1]);
    // Released once more, it is tried again.
    const mail = service();
    expect((await env.ok('products.versions.release', { product: 'guide', version: '2.0.0', notify: true })).notified).toBe(1);
    await send();
    expect([mail.to(BUYER).length, (await order(id)).status]).toEqual([1, 'paid']);
  });
});

describe('a refund', () => {
  const locked = async ({ id, home }: Bought) => {
    later(MINUTE);
    await release('2.0.0');
    expect([(await order(id)).status, await file(home, '1.0.0'), await file(home, '2.0.0')]).toEqual(['refunded', 200, 404]);
  };

  it('asks PayPal once, however often it is repeated, and locks what is released later and nothing before', async () => {
    await shop();
    const bought = await buy(), calls = paypal.calls.length;
    for (const [amount, currency, field] of [[4800, 'USD', 'amount'], [4900, 'EUR', 'currency']] as const) expect((await refund(bought.id, amount, currency)).error).toMatchObject({ code: 'amount_mismatch', field });
    expect([paypal.calls.length, (await order(bought.id)).refund]).toEqual([calls, null]);
    later(HOUR);
    for (const r of [...await Promise.all([refund(bought.id), refund(bought.id)]), await refund(bought.id)]) expect(r).toMatchObject({ ok: true, data: { refund: { status: 'refunded', amount: 4900 } } });
    expect(refunds()).toBe(1);
    expect(await order(bought.id)).toMatchObject({ updatesUntil: clock.now.toISOString(), refund: { at: clock.now.toISOString() } });
    await locked(bought);
    const { html } = await page(bought.home);
    for (const part of ['This order was refunded', 'What was released before the refund stays here to download.', '<dt>Refunded on</dt>']) expect(html).toContain(part);
    expect([priceIn(html), (await post(`${bought.home}/renew`, { price: '2000 USD' })).status]).toEqual([undefined, 409]);
  });

  it('that somebody makes at PayPal does the same, heard of by its call or by orders.check', async () => {
    await shop();
    const one = await buy(), two = await buy('b@example.com');
    later(HOUR);
    paypal.refund(one.theirs);
    await env.app.request('/_kz/shop/paypal', { method: 'POST', headers: { host: 'demo.test' }, body: JSON.stringify({ event_type: 'PAYMENT.CAPTURE.REFUNDED', resource: { custom_id: one.id } }) });
    await until('the order is refunded', async () => (await order(one.id)).status === 'refunded');
    paypal.refund(two.theirs);
    expect((await env.ok('orders.check', { id: two.id })).status).toBe('refunded');
    await locked(one);
    expect([await file(two.home, '1.0.0'), await file(two.home, '2.0.0'), refunds()]).toEqual([200, 404, 0]);
  });

  it('of a part, made at PayPal, is shown and locks nothing', async () => {
    await shop();
    const { id, home, theirs } = await buy();
    paypal.refund(theirs, '10.00');
    expect(await env.ok('orders.check', { id })).toMatchObject({ status: 'paid', updatesUntil: END, refund: { status: 'partial', amount: 1000 } });
    later(HOUR);
    await release('2.0.0');
    expect(await file(home, '2.0.0')).toBe(200);
    expect((await refund(id)).data).toMatchObject({ status: 'refunded', refund: { status: 'refunded', amount: 4900 } });
  });

  it('is under way until PayPal has confirmed it, and is asked about again without a second one', async () => {
    await shop();
    const real = PayPal.prototype.refund, broken = (sent: boolean) => vi.spyOn(PayPal.prototype, 'refund').mockImplementationOnce(async function (this: PayPal, ...a) {
      if (sent) await real.apply(this, a);
      throw new KzError('paypal_unreachable', 'PayPal did not answer: timeout', 'Try again in a minute.');
    });
    for (const sent of [true, false]) {
      const bought = await buy(sent ? BUYER : 'b@example.com'), before = refunds();
      later(HOUR);
      broken(sent);
      const { data } = await refund(bought.id);
      expect(data).toMatchObject({ status: 'paid', refund: { status: 'under_way', since: clock.now.toISOString() }, next: expect.stringContaining('has not confirmed') });
      expect((await page(bought.home)).html).toContain('PayPal has not confirmed it yet.');
      later(10 * MINUTE);
      await env.platform.shop.tick();
      expect([(await order(bought.id)).refund.status, refunds() - before]).toEqual(['refunded', 1]);
    }
  });

  it('that PayPal refuses changes nothing and says why in plain words, and can be tried again', async () => {
    await shop();
    const { id, home } = await buy();
    paypal.noRefund = 'REFUND_NOT_ALLOWED_AFTER_180_DAYS';
    expect((await refund(id)).error).toMatchObject({ code: 'refund_refused', message: 'PayPal sends money back only within 180 days of the payment, and this payment is older. No money was moved.' });
    expect(await order(id)).toMatchObject({ status: 'paid', updatesUntil: END, refund: null });
    expect((await page(home)).html).toContain('Renew for $20');
    paypal.noRefund = undefined;
    expect((await refund(id)).data.status).toBe('refunded');
  });

  it('of a renewal takes back its months and nothing else', async () => {
    await shop();
    const { id, home } = await buy(), [first, second] = [await toRenew(home), await toRenew(home)];
    await pay(first);
    later(HOUR);
    await pay(second);
    expect((await order(id)).updatesUntil).toBe('2030-01-31T09:00:00.000Z');
    expect((await refund(first.purchase_units[0].custom_id, 2000)).data.status).toBe('refunded');
    expect(await order(id)).toMatchObject({ status: 'paid', updatesUntil: '2029-01-31T09:00:00.000Z', renewals: [{ status: 'refunded' }, { status: 'paid' }] });
    paypal.refund(second);
    await env.ok('orders.check', { id: second.purchase_units[0].custom_id });
    expect(await order(id)).toMatchObject({ status: 'paid', updatesUntil: END, refund: null });
  });
});

describe('a buyer added by hand', () => {
  it('gets the link and the receipt and new versions like any other, and the journal has neither the email nor the note', async () => {
    await shop({ launch: { price: 900, places: 5 } });
    (env.platform.ports as any).practice = undefined;
    const mail = service();
    await env.ok('notifications.set', RESEND);
    const made = await env.ok('orders.add', { product: 'guide', email: 'hand@example.com', amount: 3000, note: 'Transfer of Jo Sample', send: true }), [receipt] = mail.to('hand@example.com');
    expect(made).toMatchObject({ mode: 'manual', status: 'paid', test: false, amount: 3000, launch: false, updatesUntil: END, note: 'Transfer of Jo Sample', emails: { buyer: { status: 'sent' }, seller: null } });
    expect((await env.ok('products.get', { id: 'guide' })).launch.left).toBe(5);
    expect(receipt.text).toContain('Amount: $30');
    const home = /https:\/\/demo\.test(\/_kz\/shop\/o\/\S+)/.exec(receipt.text)![1]!;
    expect(await file(home, '1.0.0')).toBe(200);
    later(DAY);
    expect((await release('2.0.0', true)).notified).toBe(1);
    await send();
    expect([mail.notices('2.0.0').map((m) => m.to[0]), await file(home, '2.0.0')]).toEqual([['hand@example.com'], 200]);

    // Another address: the old link is over, and nothing goes out by itself.
    const sent = mail.got.length, moved = await env.ok('orders.update', { id: made.id, email: 'right@example.com', updatesUntil: '2029-12-31' });
    expect(moved).toMatchObject({ email: 'right@example.com', updatesUntil: '2029-12-31T23:59:59.999Z', next: expect.stringContaining('orders.resend') });
    expect([(await env.get(home)).status, mail.got.length]).toEqual([404, sent]);
    await env.ok('orders.resend', { id: made.id });
    const now = /https:\/\/demo\.test(\/_kz\/shop\/o\/\S+)/.exec(mail.to('right@example.com')[0].text)![1]!;
    expect(await file(now, '1.0.0')).toBe(200);
    expect((await env.run('orders.update', { id: made.id, updatesUntil: '2027-05-01' })).error.code).toBe('updates_too_short');

    expect((await refund(made.id, 3000)).data).toMatchObject({ status: 'refunded', next: expect.stringContaining('Return $30 to the buyer yourself') });
    expect([refunds(), await file(now, '2.0.0')]).toEqual([0, 200]);
    const journal = JSON.stringify(await env.ok('journal.list', { limit: 500 }));
    expect(journal).toContain('orders.add');
    for (const part of ['hand@example.com', 'right@example.com', 'Jo Sample']) expect(journal).not.toContain(part);
  });

  it('gets the private link in the server log while the practice PayPal runs without a mail service, and nobody finds that of an order from the website there', async () => {
    await shop();
    const add = (origin: string, email: string) => execute({ platform: env.platform, actor: ADMIN, siteSlug: 'demo', origin }, 'orders.add', { product: 'guide', email, send: true }) as Promise<any>;
    const logged = (kind: string) => vi.mocked(env.platform.log).mock.calls.filter(([, said]) => said === `${kind} (log provider)`).map(([, , about]) => about as { to: string; text: string });
    const { data: made } = await add('http://localhost:8080', 'hand@example.com'), [mail, ...more] = logged('email about an order to the buyer');
    expect(made).toMatchObject({ mode: 'practice', test: true, emails: { buyer: { status: 'sent', error: null }, onlyLogged: true } });
    expect([mail!.to, more]).toEqual(['hand@example.com', []]);
    const home = /http:\/\/localhost:8080(\/_kz\/shop\/o\/\S+)/.exec(mail!.text)![1]!, shown = await env.get(home, 'localhost:8080');
    expect([shown.status, (await shown.text()).includes('Receipt'), await (await env.get(`${home}/1.0.0/guide.zip`, 'localhost:8080')).text()]).toEqual([200, true, 'file 1.0.0']);
    // A new version reaches them in the same way.
    later(DAY);
    expect((await release('2.0.0', true)).notified).toBe(1);
    await send();
    expect([logged('email about a new version to the buyer').map((m) => [m.to, m.text.includes(home)]), await file(home, '2.0.0')]).toEqual([[['hand@example.com', true]], 200]);

    expect((await add('https://www.example.com', 'real@example.com')).data).toMatchObject({ mode: 'manual', test: false, emails: { buyer: { status: 'failed', error: expect.stringContaining('Email is off') }, onlyLogged: false } });
    expect(JSON.stringify(vi.mocked(env.platform.log).mock.calls)).not.toContain('real@example.com');
  });

  it('while Keelzen runs with the practice PayPal is a test for good, also when the shop sells with live PayPal later, and one that is added then is a real sale', async () => {
    await shop();
    const mail = service(), add = (email: string) => env.ok('orders.add', { product: 'guide', email, send: false });
    await env.ok('notifications.set', RESEND);
    const tried = await add('bank@example.com'), other = await add('other@example.com');
    expect(tried).toMatchObject({ mode: 'practice', test: true, status: 'paid', updatesUntil: END });
    later(HOUR);
    expect((await release('1.1.0', true)).notified).toBe(2);

    // Started again without it, before the emails of the test went out.
    (env.platform.ports as any).practice = undefined;
    savePayPal(env.platform.site('demo'), 'live', { clientId: 'client-of-live', secret: 'Secret-0123456789' });
    expect((await env.ok('products.list')).mode).toBe('live');
    const sold = await add('real@example.com');
    expect(sold).toMatchObject({ mode: 'manual', test: false, status: 'paid' });
    await send();
    expect(mail.got).toEqual([]);
    later(HOUR);
    expect((await release('1.2.0', true)).notified).toBe(1);
    await send();
    expect(mail.got.map((m) => m.to[0])).toEqual(['real@example.com']);

    expect((await order(tried.id)).test).toBe(true);
    const { csv } = await env.ok('orders.export'), rows = csv.trim().split('\r\n').map((x: string) => x.split(','));
    expect(rows.map((x: string[]) => [x[rows[0].indexOf('email')], x[rows[0].indexOf('test')]])).toEqual([['email', 'test'], ['bank@example.com', 'yes'], ['other@example.com', 'yes'], ['real@example.com', 'no']]);
    expect((await refund(other.id)).data).toMatchObject({ status: 'refunded', next: expect.stringContaining('nobody has paid') });
    expect(await env.ok('orders.delete', { id: tried.id, number: 1 })).toEqual({ deleted: tried.id, number: 1 });
    expect((await env.run('orders.delete', { id: sold.id })).error.code).toBe('order_is_real');
  });

  it('in a terminal gets the link of the port on which the server runs, and is what the server says, whatever variable the terminal has', async () => {
    await shop();
    const add = async (email: string) => ((await execute({ platform: env.platform, actor: ADMIN, siteSlug: 'demo' }, 'orders.add', { product: 'guide', email, send: true })) as any).data;
    const texts = () => vi.mocked(env.platform.log).mock.calls.map(([, , about]) => (about as any)?.text).filter(Boolean);
    env.platform.instance.noteServed({ origin: 'http://localhost:3000', practice: true });
    expect(await withoutPractice(env, () => add('bank@example.com'))).toMatchObject({ test: true, origin: 'http://localhost:3000', emails: { buyer: { status: 'sent' }, onlyLogged: true } });
    expect(texts()).toEqual([expect.stringMatching(/http:\/\/localhost:3000\/_kz\/shop\/o\/ord_/)]);
    expect(env.platform.shop.testOrigin(env.platform.site('demo'))).toBe('http://localhost:3000');
    env.platform.instance.noteServed({ origin: 'http://localhost:3000', practice: false });
    expect(await add('real@example.com')).toMatchObject({ mode: 'manual', test: false });
  });

  it('is not deleted, and an order of a test is, and no number comes twice', async () => {
    await shop();
    const real = await withoutPractice(env, () => env.ok('orders.add', { product: 'guide', email: 'hand@example.com', send: false })), { id, home } = await buy();
    expect((await env.run('orders.delete', { id: real.id })).error.code).toBe('order_is_real');
    expect(await env.ok('orders.delete', { id, number: 2 })).toEqual({ deleted: id, number: 2 });
    expect([(await env.get(home)).status, (await env.run('orders.get', { id })).error.code]).toEqual([404, 'order_not_found']);
    expect((await order((await buy()).id)).number).toBe(3);
    expect((await env.run('orders.add', { product: 'guide', email: 'x@example.com', paidAt: '2027-02-02', send: false })).error.code).toBe('date_in_future');
  });
});

describe('selling through MCP', () => {
  it('takes a publish key for everything but the account at PayPal, and what writes to people or moves money is announced as that', async () => {
    await shop();
    const { id } = await buy(), key = env.token(['publish']);
    const mcp = async (method: string, params: object = {}) => (await (await env.app.request('/mcp', { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${key}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json() as any).result;
    const call = async (name: string, args: object) => { const r = await mcp('tools/call', { name, arguments: args }); expect(r.isError, `${name}: ${JSON.stringify(r)}`).toBeFalsy(); return r.structuredContent; };
    const { tools } = await mcp('tools/list'), offered = tools.map((t: any) => t.name), selling = listCommands().map((c) => c.name).filter((n) => /^(products|orders|shop)\./.test(n));
    expect(selling).toEqual(expect.arrayContaining(['orders.add', 'orders.update', 'orders.refund', 'orders.delete', 'products.versions.release']));
    expect(selling.filter((n) => !offered.includes(toolName(n)))).toEqual([]);
    expect(offered.filter((n: string) => n.startsWith('paypal_'))).toEqual([]);
    expect(getCommand('paypal.set')!.scope).toBe('admin');
    for (const name of ['orders_add', 'orders_refund', 'orders_resend', 'products_versions_release']) expect(tools.find((t: any) => t.name === name).annotations, name).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: true });

    const product = 'guide', version = '2.0.0';
    await call('products_versions_upload', { product, version, file: 'a.txt', index: 0, data: 'QQ==', done: true });
    await call('products_versions_release', { product, version, notify: true });
    await call('orders_add', { product, email: 'hand@example.com', send: false });
    await call('orders_update', { id, note: 'x' });
    await call('orders_resend', { id });
    await call('orders_refund', { id, amount: 4900, currency: 'USD' });
    await call('orders_check', { id });
    await call('orders_delete', { id, number: 1 });
    expect(refunds()).toBe(1);
  });
});
