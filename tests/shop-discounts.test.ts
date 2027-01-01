// Discount codes, against the practice PayPal (scripts/paypal-practice.mjs) with a set clock: what the buyer pays and reads, down to a price of 0 without PayPal, how often a code counts, and who
// never gets to know one. How an order gets paid is in shop.test.ts; tests/workers-shop.test.ts buys with a code in the Workers runtime.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Scope } from '../src/core/instance.js';
import { savePayPal } from '../src/core/shop.js';
import { exportSite } from '../src/export/static.js';
import { chrome, inPage, launch, listen } from './browser.js';
import { ADMIN, makeEnv, released, type Env } from './helpers.js';

const { startPractice } = await import(new URL('../scripts/paypal-practice.mjs', import.meta.url).href);
const MINUTE = 60_000, BUYER = 'jo.buyer@example.com', CHECKOUT = '/_kz/shop/checkout', CHANGED = 'The price has changed';

let env: Env, paypal: any, clock: { now: Date }, mails: any[], log: any;
afterEach(async () => { vi.restoreAllMocks(); env?.close(); await paypal?.stop(); paypal = undefined; });

/** A published website that sells the guide for $49, with email that arrives. */
async function start(product: object = {}) {
  clock = { now: new Date('2027-03-01T09:00:00Z') };
  paypal = await startPractice();
  env = await makeEnv({ now: () => clock.now, paypal: paypal.url, locales: ['en', 'de'] });
  log = vi.spyOn(env.platform, 'log').mockImplementation(() => undefined);
  mails = [];
  env.platform.notifier.fetchImpl = (async (_: string, init: any) => { mails.push(JSON.parse(init.body)); return Response.json({ id: '1' }); }) as any;
  await env.ok('notifications.set', { provider: 'resend', from: 'Demo Salon <shop@example.com>', to: ['owner@example.com'], secret: 're_0123456789abcdef' });
  await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900, renewalPrice: 2000, ...product });
  await released(env.ok, 'guide');
  await env.ok('products.set', { id: 'guide', onSale: true });
  await env.ok('sections.create', { page: 'home', id: 'buy', html: '<section class="kz-section"><kz-slot name="product" of="guide"></kz-slot></section>' });
  await env.ok('publish', {});
}
const later = (ms: number) => { clock.now = new Date(clock.now.getTime() + ms); };
const create = (code: string, more: object) => env.ok('discounts.create', { code, product: 'guide', ...more });
const discount = (code: string) => env.ok('discounts.get', { code });
const orders = async (): Promise<any[]> => (await env.ok('orders.list')).orders;
/** With the purchases that nobody has paid: everything that a form can have made. */
const all = async (): Promise<any[]> => [...await orders(), ...(await env.ok('orders.list', { unfinished: true })).orders];

/** What a form sends as it is, with the code in its line. */
const fieldsOf = (html: string): Record<string, string> => Object.fromEntries([...html.matchAll(/<input (?:type="hidden" name="(\w+)"|name="(code)"[^>]*?) value="([^"]*)"/g)].map((m) => [m[1] ?? m[2]!, m[3]!]));
/** The same when the button beside the code sends it: a browser adds the name of the button that was used. */
const applyOf = (html: string): Record<string, string> => {
  const button = /<button class="second"[^>]*>/.exec(html)![0], name = / name="([^"]*)"/.exec(button)?.[1];
  return { ...fieldsOf(html), ...(name ? { [name]: / value="([^"]*)"/.exec(button)?.[1] ?? '' } : {}) };
};
const errorIn = (html: string) => /<p class="err" role="alert">([^<]*)</.exec(html)?.[1];
const hasLine = (html: string) => html.includes('name="code"');
let ip = 0;
const answer = async (r: Response) => ({ status: r.status, to: r.headers.get('location'), csp: r.headers.get('content-security-policy'), html: await r.text() });
const post = async (path: string, fields: Record<string, string>, from = `198.51.100.${++ip % 250}`) =>
  answer(await env.app.request(path, { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/x-www-form-urlencoded', 'x-test-ip': from }, body: new URLSearchParams(fields).toString() }));
const get = async (path: string, from = `198.51.100.${++ip % 250}`) => answer(await env.get(path, 'demo.test', { 'x-test-ip': from }));
const open = (code?: string, more = '', from?: string) => get(`${CHECKOUT}?product=guide&lang=en${code ? `&code=${encodeURIComponent(code)}` : ''}${more}`, from);
const theirsOf = (to: string | null) => paypal.orders.get(new URL(to!).searchParams.get('token'));
/** Opens the link with the code and sends its form: a buyer at PayPal; the answer is the order there. */
async function toPayPal(code?: string, email = BUYER) {
  const r = await post(CHECKOUT, { ...fieldsOf((await open(code)).html), email });
  expect(r.status, r.html).toBe(303);
  return theirsOf(r.to);
}
/** Back from PayPal, and on to the page of the order when it is paid. */
async function back(href: string) {
  const u = new URL(href), first = await get(u.pathname + u.search);
  return first.status === 303 ? { ...(await get(first.to!)), home: first.to! } : { ...first, home: '' };
}
const ours = (o: any): string => o.purchase_units[0].custom_id;
const captures = () => paypal.calls.filter((c: string) => c.endsWith('/capture')).length;
const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (await ok()) return; throw new Error(`timed out waiting: ${what}`); };
const mailTo = (who: string) => mails.find((m) => m.to.includes(who));

describe('a code for a part of the price', () => {
  it('goes from the link to the paid order: PayPal gets the reduced amount, and page, emails and export have the price before, the discount and what was paid', async () => {
    await start();
    const { links } = await create('HALF', { percent: 50 }), link = new URL(links[0].url);
    expect(links).toEqual([{ product: 'guide', url: `https://demo.test${CHECKOUT}?product=guide&code=HALF` }]);
    const form = await get(link.pathname + link.search);
    expect(form.html).toContain('<dt>Price before the discount</dt><dd>$49</dd><dt>Discount with the code HALF</dt><dd>-$24.50</dd><dt>To pay</dt><dd>$24.50</dd>');
    // To open a link holds nothing.
    expect(await discount('HALF')).toMatchObject({ used: 0, held: 0, left: 1, state: 'usable' });

    const sent = await post(CHECKOUT, { ...fieldsOf(form.html), email: BUYER }), theirs = theirsOf(sent.to);
    expect(theirs.purchase_units[0].amount).toEqual({ value: '24.50', currency_code: 'USD' });
    const paid = await back(paypal.choose(theirs, 'pay')), rows = '<dt>Price before the discount</dt><dd>$49</dd><dt>Discount with the code HALF</dt><dd>-$24.50</dd><dt>Amount paid</dt><dd>$24.50</dd>';
    expect(paid.html).toContain('Paid. Thank you!');
    expect(paid.html).toContain(rows);
    await until('both emails', () => mails.length === 2);
    for (const who of [BUYER, 'owner@example.com']) for (const part of ['Price before the discount: $49', 'Discount with the code HALF: -$24.50', 'Amount paid: $24.50']) expect(mailTo(who).text).toContain(part);

    const { csv } = await env.ok('orders.export'), [header, row] = csv.trim().split('\r\n').map((x: string) => x.split(','));
    expect(header.slice(-4)).toEqual(['id', 'code', 'discount', 'price_before']);
    expect([row[header.indexOf('amount')], ...row.slice(-3)]).toEqual(['24.50', 'HALF', '24.50', '49.00']);
    expect(await discount('HALF')).toMatchObject({ used: 1, left: 0, state: 'used_up', orders: [{ id: ours(theirs), status: 'paid', email: BUYER, total: '$24.50' }] });
    expect([(await env.ok('orders.list', { code: ' half ' })).total, (await env.ok('orders.list', { code: 'OTHER' })).total]).toEqual([1, 0]);
  });

  it('is typed in small letters with a space around it: the page shows the new price first, keeps the email and does not say that a price has changed', async () => {
    await start();
    await create('SPRING-20', { percent: 20 });
    const { html } = await open();
    expect(html).toMatch(/<button class="second" type="submit" [^>]*formnovalidate>Apply<\/button>/);
    const applied = await post(CHECKOUT, { ...applyOf(html), code: ' spring-20 ', email: 'half an addr' });
    expect([applied.status, errorIn(applied.html), fieldsOf(applied.html)]).toMatchObject([200, undefined, { code: 'SPRING-20', price: '3920 USD' }]);
    expect(applied.html).toContain('value="half an addr"');
    expect(await all()).toEqual([]);
    expect(errorIn((await post(CHECKOUT, { ...fieldsOf(applied.html), email: 'half an addr' })).html)).toContain('email');
    // Without the code it is the normal price again, and that is no news either.
    const without = await post(CHECKOUT, { ...fieldsOf(applied.html), code: '', email: BUYER });
    expect([without.status, errorIn(without.html), fieldsOf(without.html).price]).toEqual([200, undefined, '4900 USD']);
    expect((await post(CHECKOUT, { ...fieldsOf(applied.html), email: BUYER })).status).toBe(303);
  });

  it('is counted by the server alone: a changed price in the form buys nothing, and another amount at PayPal ends in review', async () => {
    await start();
    await create('HALF', { percent: 50, uses: 5 });
    const fields = fieldsOf((await open('HALF')).html);
    for (const price of ['1 USD', '0 USD', '2450 EUR', 'x']) {
      const r = await post(CHECKOUT, { ...fields, price, form: '0'.repeat(32), email: BUYER });
      expect([r.status, errorIn(r.html)?.includes(CHANGED), fieldsOf(r.html).price], price).toEqual([409, true, '2450 USD']);
    }
    await env.ok('products.set', { id: 'guide', price: 5900 });
    expect(errorIn((await post(CHECKOUT, { ...fields, email: BUYER })).html)).toContain('The price has changed. It is now $29.50.');
    expect(await all()).toEqual([]);

    const theirs = await toPayPal('HALF');
    paypal.tamper = (o: any) => { o.purchase_units[0].amount.value = '59.00'; return o; };
    expect((await back(paypal.choose(theirs, 'pay'))).html).toContain('We have to look at this payment');
    expect([(await orders())[0].status, captures()]).toEqual(['review', 0]);
  });

  it('counts on the price of the moment, leaves at least one unit below 100 percent, and never less than nothing', async () => {
    await start({ launch: { price: 2900, places: 1 } });
    await create('HALF', { percent: 50, uses: 9 });
    await create('MUCH', { amount: 99_999 });
    expect(fieldsOf((await open('HALF')).html).price).toBe('1450 USD');
    expect(fieldsOf((await open('MUCH')).html).price).toBe('0 USD');
    // The reduced launch price takes the place.
    await back(paypal.choose(await toPayPal('HALF'), 'pay'));
    expect((await orders())[0]).toMatchObject({ amount: 1450, priceBefore: 2900, launch: true });
    expect(fieldsOf((await open('HALF')).html).price).toBe('2450 USD');

    await env.ok('products.set', { id: 'yen', name: 'Card', currency: 'JPY', price: 1 });
    await released(env.ok, 'yen');
    await env.ok('products.set', { id: 'yen', onSale: true });
    await env.ok('discounts.create', { code: 'NEARLY', percent: 99 });
    await env.ok('discounts.create', { code: 'DOLLARS', amount: 100, currency: 'USD' });
    const yen = (code: string) => get(`${CHECKOUT}?product=yen&lang=en&code=${code}`);
    expect(fieldsOf((await yen('NEARLY')).html).price).toBe('1 JPY');
    const other = await yen('DOLLARS');
    expect([errorIn(other.html), fieldsOf(other.html).price]).toEqual(['This discount code does not exist, or it does not count here.', '1 JPY']);
    expect((await discount('DOLLARS')).links.map((l: any) => l.product)).toEqual(['guide']);
  });

  it('stays in the way back after the buyer has cancelled or PayPal has refused', async () => {
    await start();
    await create('HALF', { percent: 50 });
    for (const how of ['cancel', 'refused']) {
      expect((await back(paypal.choose(await toPayPal('HALF'), how))).html, how).toContain(`href="${CHECKOUT}?product=guide&amp;lang=en&amp;code=HALF"`);
      const again = await toPayPal('HALF');
      expect(again.purchase_units[0].amount.value, how).toBe('24.50');
      await back(paypal.choose(again, 'cancel'));
    }
  });

  it('is on no page after PayPal for who has only what the rights Content and Design read of an order, whatever became of it, and on that of its buyer', async () => {
    await start({ launch: { price: 2900, places: 1 } });
    await create('SECRET-7', { percent: 50, uses: 9, renewals: true });
    const late = await toPayPal('SECRET-7');
    later(31 * MINUTE);
    // Takes the place at the launch price.
    const { home } = await back(paypal.choose(await toPayPal('SECRET-7'), 'pay'));
    const open = await toPayPal('SECRET-7'), cancelled = await toPayPal('SECRET-7'), refused = await toPayPal('SECRET-7'), expired = await toPayPal('SECRET-7');
    const renewal = theirsOf((await post(`${home}/renew`, fieldsOf((await get(`${home}?code=SECRET-7`)).html))).to);
    // As a renewal has it whose order was refunded, or a purchase of an older release.
    env.platform.site('demo').db.run("UPDATE orders SET status='expired' WHERE id=?", ours(expired));

    const ways: [any, string][] = [[late, paypal.choose(late, 'pay')], [cancelled, paypal.choose(cancelled, 'cancel')], [refused, paypal.choose(refused, 'refused')], [renewal, paypal.choose(renewal, 'cancel')], [open, open.back], [expired, expired.back]];
    for (const [theirs, href] of ways) expect((await back(href)).html, href).toMatch(/href="[^"]*[?;]code=SECRET-7"/);
    const became = Object.fromEntries((await all()).map((o) => [o.id, o.status]));
    expect([late, cancelled, refused, renewal, open, expired].map((o) => became[ours(o)])).toEqual(['launch_over', 'open', 'refused', 'open', 'open', 'expired']);

    const proofOf = (o: any) => new URL(o.back).searchParams.get('proof')!;
    for (const scope of ['content', 'design'] as const) {
      const me = { ...ADMIN, scopes: [scope] }, lists = [await env.ok('orders.list', {}, me), await env.ok('orders.list', { unfinished: true }, me)], listed: any[] = lists.flatMap((l) => l.orders), seen: unknown[] = [lists, await env.ok('orders.export', {}, me), await env.ok('orders.check', { id: ours(open) }, me)];
      expect(lists.map((l) => l.orders.length)).toEqual([1, 6]);
      for (const { id } of listed) {
        seen.push(await env.ok('orders.get', { id }, me));
        for (const page of ['return', 'cancel']) for (const proof of ['', '&proof=', `&proof=${'0'.repeat(64)}`, `&proof=${proofOf(id === ours(open) ? refused : open)}`]) {
          const r = await get(`/_kz/shop/${page}?order=${id}${proof}`);
          expect([r.status, /secret-/i.test(r.html), r.html.includes('/_kz/shop/o/')], `${scope}: ${page} ${became[id]} ${proof}`).toEqual([200, false, false]);
        }
      }
      // Whoever has the id of the order at PayPal can open its page there and cancel, and comes back like the buyer.
      for (const { id } of paypal.orders.values()) expect(JSON.stringify(seen), scope).not.toContain(id);
      expect(listed.filter((o) => o.paypal.capture)).toHaveLength(1);
    }
    expect((await get(`/_kz/shop/cancel?order=${ours(open)}`)).html).toContain(`href="${CHECKOUT}?product=guide&amp;lang=en"`);
    expect((await env.ok('orders.get', { id: ours(open) }, { ...ADMIN, scopes: ['publish'] })).paypal.order).toBe(open.id);
  });

  it.skipIf(!chrome)('works in a browser without JavaScript, also before the email is typed', async () => {
    await start();
    await create('HALF', { percent: 50 });
    const site = await listen(env), browser = await launch();
    try {
      await inPage(browser, { javaScriptEnabled: false }, async (page) => {
        await page.goto(`${site.url}${CHECKOUT}?product=guide&lang=en`);
        await page.fill('input[name=code]', 'half');
        await page.click('button.second');
        await page.fill('input[name=email]', BUYER);
        await page.click('form > button[type=submit]');
        await page.waitForURL(`${paypal.url}/checkoutnow?*`);
        expect(await page.textContent('strong')).toBe('24.50 USD');
      });
    } finally { await browser.close(); await site.stop(); }
  });
});

describe('a code for all of the price', () => {
  it('leads to the download without PayPal, once however often the form is sent, with both emails, twelve months and no launch place', async () => {
    await start({ launch: { price: 2900, places: 1 } });
    await create('TEAM', { percent: 100, uses: 3 });
    const form = await open('TEAM'), calls = paypal.calls.length;
    expect(form.html).toContain('<button type="submit">Get the download</button>');
    expect(form.html).not.toMatch(/PayPal/);
    expect(form.csp).toContain("form-action 'self';");
    const fields = { ...fieldsOf(form.html), email: BUYER }, first = await post(CHECKOUT, fields), again = await post(CHECKOUT, fields);
    expect([first.status, first.to, again.to]).toEqual([303, expect.stringMatching(/^\/_kz\/shop\/o\//), first.to]);
    const home = await get(first.to!);
    for (const part of ['Done. Thank you!', '/1.0.0/guide.txt"', '<dt>Amount paid</dt><dd>$0</dd>', 'Discount with the code TEAM']) expect(home.html).toContain(part);
    expect(home.html).not.toContain('We have received');
    const all = await orders();
    expect(all).toMatchObject([{ status: 'paid', amount: 0, discount: 2900, priceBefore: 2900, code: 'TEAM', launch: false, updatesUntil: '2028-03-01T09:00:00.000Z', paypal: { order: null, capture: null } }]);
    await until('both emails', () => mails.length === 2);
    expect(mailTo(BUYER).text).toContain('Thank you for your order.');
    expect(mailTo('owner@example.com').text).toContain(`${BUYER} has ordered Repair guide with a discount code. There was nothing to pay.`);
    expect([paypal.calls.length, (await env.ok('products.get', { id: 'guide' })).launch.left]).toEqual([calls, 1]);

    // Another form of the same buyer is another order: nobody is recognised by email and code.
    expect((await post(CHECKOUT, { ...fieldsOf((await open('TEAM')).html), email: BUYER })).to).not.toBe(first.to);
    expect((await discount('TEAM')).left).toBe(1);
    // The same form leads there also when the product is off sale by now.
    await env.ok('products.set', { id: 'guide', onSale: false });
    expect((await post(CHECKOUT, fields)).to).toBe(first.to);
    expect((await open('TEAM')).status).toBe(404);

    const { error } = await env.run('orders.refund', { id: all[0].id, amount: 0, currency: 'USD' });
    expect([error.code, error.message]).toEqual(['nothing_paid', expect.stringContaining('Nothing was paid')]);
    expect((await env.ok('orders.get', { id: all[0].id })).status).toBe('paid');
    await env.ok('orders.delete', { id: all[0].id, number: all[0].number });
    expect((await discount('TEAM')).left).toBe(2);
  });

  it('is shown before it is taken: who types it with an address sees first that nothing is to be paid', async () => {
    await start();
    await create('TEAM', { percent: 100 });
    const typed = await post(CHECKOUT, { ...fieldsOf((await open()).html), code: 'team', email: BUYER });
    expect([typed.status, fieldsOf(typed.html)]).toMatchObject([200, { price: '0 USD', form: expect.stringMatching(/^[0-9a-f]{32}$/) }]);
    expect(await all()).toEqual([]);
    expect((await post(CHECKOUT, { ...fieldsOf(typed.html), form: 'x', email: BUYER })).status).toBe(200);
    expect(await all()).toEqual([]);
    expect((await post(CHECKOUT, { ...fieldsOf(typed.html), email: BUYER })).status).toBe(303);
  });

  it('leaves a gift that was added by hand as it is', async () => {
    await start();
    const gift = await env.ok('orders.add', { product: 'guide', email: BUYER, amount: 0, send: false });
    expect(gift).toMatchObject({ amount: 0, code: null });
    expect(await env.ok('orders.refund', { id: gift.id, amount: 0, currency: 'USD' })).toMatchObject({ status: 'refunded' });
  });
});

describe('the button Apply', () => {
  it('makes no order of a form that is complete and unchanged, free or not: no use, no email and no word to PayPal, only the button that buys does', async () => {
    await start();
    await create('TEAM', { percent: 100, uses: 3 });
    await create('HALF', { percent: 50, uses: 3 });
    const calls = paypal.calls.length;
    for (const [code, price] of [['TEAM', '0 USD'], ['HALF', '2450 USD']] as const) {
      const applied = await post(CHECKOUT, { ...applyOf((await open(code)).html), email: BUYER });
      expect([applied.status, errorIn(applied.html), fieldsOf(applied.html)], code).toMatchObject([200, undefined, { code, price }]);
      expect(applied.html, code).toContain(`value="${BUYER}"`);
      // However often: the page that comes back is no different.
      expect((await post(CHECKOUT, { ...applyOf(applied.html), email: BUYER })).status, code).toBe(200);
      expect(await discount(code), code).toMatchObject({ used: 0, held: 0, left: 3 });
    }
    expect([await all(), mails, paypal.calls.length]).toEqual([[], [], calls]);

    // A price that has changed meanwhile is said, and an empty line is the normal price.
    const { html } = await open('HALF');
    await env.ok('products.set', { id: 'guide', price: 5900 });
    expect(errorIn((await post(CHECKOUT, { ...applyOf(html), email: BUYER })).html)).toContain('The price has changed. It is now $29.50.');
    const empty = await post(CHECKOUT, { ...applyOf((await open()).html), email: BUYER });
    expect([empty.status, errorIn(empty.html), fieldsOf(empty.html).price]).toEqual([200, undefined, '5900 USD']);
    expect(await all()).toEqual([]);

    const applied = await post(CHECKOUT, { ...applyOf((await open('TEAM')).html), email: BUYER });
    expect((await post(CHECKOUT, { ...fieldsOf(applied.html), email: BUYER })).to).toMatch(/^\/_kz\/shop\/o\//);
    await until('both emails', () => mails.length === 2);
    expect([(await orders()).length, (await discount('TEAM')).used]).toEqual([1, 1]);
  });

  it('renews nothing either, free or not', async () => {
    await start();
    await create('LOYAL', { percent: 100, uses: 3, renewals: true });
    await create('AGAIN', { amount: 500, uses: 3, renewals: true });
    const { home } = await back(paypal.choose(await toPayPal(), 'pay'));
    await until('both emails of the purchase', () => mails.length === 2);
    const before = await all(), calls = paypal.calls.length;
    for (const [code, price] of [['LOYAL', '0 USD'], ['AGAIN', '1500 USD']] as const) {
      const applied = await post(`${home}/renew`, applyOf((await get(`${home}?code=${code}`)).html));
      expect([applied.status, errorIn(applied.html), fieldsOf(applied.html)], code).toMatchObject([200, undefined, { code, price }]);
      expect(await discount(code), code).toMatchObject({ used: 0, held: 0, left: 3 });
    }
    expect([await all(), mails.length, paypal.calls.length]).toEqual([before, 2, calls]);

    const applied = await post(`${home}/renew`, applyOf((await get(`${home}?code=LOYAL`)).html));
    expect((await post(`${home}/renew`, fieldsOf(applied.html))).to).toBe(home);
    expect([(await orders()).length, (await discount('LOYAL')).used]).toEqual([2, 1]);
  });

  it.skipIf(!chrome)('does the same in a browser, also with the Enter key, and the other button buys and renews', async () => {
    await start();
    await create('TEAM', { percent: 100, uses: 3, renewals: true });
    const site = await listen(env), browser = await launch();
    try {
      await inPage(browser, { javaScriptEnabled: false }, async (page) => {
        const sends = (act: () => Promise<unknown>) => Promise.all([page.waitForResponse((r) => r.request().method() === 'POST'), act()]).then(([r]) => r.status());
        await page.goto(`${site.url}${CHECKOUT}?product=guide&lang=en&code=TEAM`);
        await page.fill('input[name=email]', BUYER);
        expect(await sends(() => page.click('button.second'))).toBe(200);
        expect(await page.inputValue('input[name=email]')).toBe(BUYER);
        expect(await sends(() => page.press('input[name=code]', 'Enter'))).toBe(200);
        expect(await all()).toEqual([]);
        expect(await sends(() => page.click('form > button[type=submit]'))).toBe(303);
        await page.waitForURL(`${site.url}/_kz/shop/o/*`);

        await page.goto(`${page.url()}?code=TEAM`);
        expect(await sends(() => page.click('button.second'))).toBe(200);
        expect(await all()).toHaveLength(1);
        expect(await sends(() => page.click('form > button[type=submit]'))).toBe(303);
        expect(await all()).toHaveLength(2);
      });
    } finally { await browser.close(); await site.stop(); }
  });
});

describe('the last use', () => {
  it('goes to one of two buyers at the same moment, is free at once after a cancelled payment, and after 30 minutes when somebody left', async () => {
    await start();
    await create('ONCE', { percent: 50 });
    const pages = [await open('ONCE'), await open('ONCE')], both = await Promise.all(['a@example.com', 'b@example.com'].map((email, i) => post(CHECKOUT, { ...fieldsOf(pages[i]!.html), email })));
    expect(both.map((r) => r.status).sort()).toEqual([303, 409]);
    const refused = both.find((r) => r.status === 409)!;
    expect([errorIn(refused.html)?.includes('Somebody is paying with the last use'), fieldsOf(refused.html)]).toMatchObject([true, { price: '4900 USD', code: '' }]);
    // Only held, so the line stays for the others.
    expect(hasLine((await open()).html)).toBe(true);
    const theirs = theirsOf(both.find((r) => r.status === 303)!.to);
    await back(paypal.choose(theirs, 'cancel'));
    expect((await discount('ONCE')).left).toBe(1);
    await toPayPal('ONCE');
    later(29 * MINUTE);
    expect(await discount('ONCE')).toMatchObject({ held: 1, left: 0, state: 'usable' });
    later(2 * MINUTE);
    expect(await discount('ONCE')).toMatchObject({ held: 0, left: 1 });

    await env.ok('discounts.create', { code: 'FREE-ONCE', percent: 100 });
    const forms = [fieldsOf((await open('FREE-ONCE')).html), fieldsOf((await open('FREE-ONCE')).html)], got = await Promise.all(forms.map((f) => post(CHECKOUT, { ...f, email: BUYER })));
    expect([got.map((r) => r.status).sort(), (await env.ok('orders.list', { code: 'FREE-ONCE' })).total]).toEqual([[303, 409], 1]);
  });

  it('is gone for who approves too late: nothing is charged, and page and order say that the code is used up and what it costs now', async () => {
    await start();
    await create('ONCE', { percent: 50 });
    const slow = await toPayPal('ONCE');
    later(31 * MINUTE);
    await back(paypal.choose(await toPayPal('ONCE', 'fast@example.com'), 'pay'));
    const late = await back(paypal.choose(slow, 'pay'));
    expect(late.html).toMatch(/The discount code does not count any more[\s\S]*This discount code is used up\.[\s\S]*No money was taken\. Repair guide now costs \$49\./);
    expect(late.html).toContain(`href="${CHECKOUT}?product=guide&amp;lang=en"`);
    expect(captures()).toBe(1);
    expect(await env.ok('orders.get', { id: ours(slow) })).toMatchObject({ status: 'launch_over', codeGone: 'used', code: 'ONCE' });
    // The money goes back, the use does not.
    const { id } = (await env.ok('orders.list', { status: 'paid' })).orders[0];
    await env.ok('orders.refund', { id, amount: 2450, currency: 'USD' });
    expect(await discount('ONCE')).toMatchObject({ used: 1, state: 'used_up' });
  });

  it('is still there for who comes back late while it is free, and for 30 minutes also when the code was switched off meanwhile', async () => {
    await start();
    await create('TWICE', { percent: 50, uses: 2 });
    const slow = await toPayPal('TWICE');
    later(40 * MINUTE);
    expect((await back(paypal.choose(slow, 'pay'))).html).toContain('We have received $24.50');
    const quick = await toPayPal('TWICE');
    await env.ok('discounts.update', { code: 'TWICE', on: false });
    later(20 * MINUTE);
    expect((await back(paypal.choose(quick, 'pay'))).html).toContain('We have received $24.50');
  });
});

describe('a code that does not count', () => {
  it('gets one sentence in the language of the buyer, with the normal price at which the next click buys', async () => {
    await start();
    await create('GOOD', { percent: 50, uses: 9 });
    await create('OFF', { percent: 50, on: false });
    await create('OVER', { percent: 50, until: '2027-02-28' });
    await create('USED', { percent: 50 });
    await back(paypal.choose(await toPayPal('USED'), 'pay'));
    const said: [string, string, string][] = [
      ['NOTHING', 'This discount code does not exist, or it does not count here.', 'Diesen Rabattcode gibt es nicht, oder er gilt hier nicht.'], ['OFF', 'This discount code does not exist, or it does not count here.', 'Diesen Rabattcode gibt es nicht, oder er gilt hier nicht.'],
      ['OVER', 'This discount code has ended.', 'Dieser Rabattcode ist abgelaufen.'], ['USED', 'This discount code is used up.', 'Dieser Rabattcode ist aufgebraucht.'],
    ];
    for (const [code, en, de] of said) {
      expect(errorIn((await get(`${CHECKOUT}?product=guide&lang=de&code=${code}`)).html), code).toBe(de);
      const r = await post(CHECKOUT, { ...fieldsOf((await open()).html), code, email: BUYER });
      expect([errorIn(r.html), fieldsOf(r.html).code, r.html.includes(`value="${BUYER}"`)], code).toEqual([en, '', true]);
      const next = await post(CHECKOUT, { ...fieldsOf(r.html), email: BUYER });
      expect([next.status, theirsOf(next.to).purchase_units[0].amount.value], code).toEqual([303, '49.00']);
    }
    // It counts on its last day, where the website is.
    await env.ok('discounts.update', { code: 'OVER', until: '2027-03-01' });
    expect(errorIn((await open('OVER')).html)).toBeUndefined();
  });

  it('is not even looked for after ten wrong ones, also when it is right, while buying without a code goes on', async () => {
    await start();
    await create('GOOD', { percent: 50, uses: 20 });
    const from = '192.0.2.77';
    // Right ones are no tries.
    for (let i = 0; i < 12; i++) expect((await open('GOOD', '', from)).status).toBe(200);
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? await open(`WRONG-${i}`, '', from) : await post(CHECKOUT, { ...fieldsOf((await open(undefined, '', from)).html), code: `WRONG-${i}` }, from);
      expect(errorIn(r.html)).toBe('This discount code does not exist, or it does not count here.');
    }
    for (const r of [await open('GOOD', '', from), await post(CHECKOUT, { ...fieldsOf((await open()).html), code: 'GOOD', email: BUYER }, from)]) {
      expect([r.status, errorIn(r.html), fieldsOf(r.html).price]).toEqual([429, expect.not.stringContaining('discount code'), '4900 USD']);
    }
    expect((await post(CHECKOUT, { ...fieldsOf((await open(undefined, '', from)).html), email: BUYER }, from)).status).toBe(303);
    expect((await open('GOOD')).status).toBe(200);
    later(11 * MINUTE);
    expect(errorIn((await open('GOOD', '', from)).html)).toBeUndefined();
  });

  it('has no line at the checkout: only while one counts for the product, and is on, not over and not used up', async () => {
    await start();
    const line = async () => hasLine((await open()).html);
    expect(await line()).toBe(false);
    await env.ok('products.set', { id: 'other', name: 'Other', currency: 'EUR', price: 100 });
    await env.ok('discounts.create', { code: 'OTHER', percent: 50, product: 'other' });
    await env.ok('discounts.create', { code: 'EUROS', amount: 50, currency: 'EUR' });
    await create('OFF', { percent: 50, on: false });
    await create('OVER', { percent: 50, until: '2027-02-28' });
    expect(await line()).toBe(false);
    // The sentence of a link stands there all the same.
    const { html } = await open('OVER');
    expect([hasLine(html), errorIn(html)]).toEqual([false, 'This discount code has ended.']);
    await create('ONCE', { percent: 50 });
    expect(await line()).toBe(true);
    await back(paypal.choose(await toPayPal('ONCE'), 'pay'));
    expect(await line()).toBe(false);
  });
});

describe('a renewal', () => {
  const buy = async () => (await back(paypal.choose(await toPayPal(), 'pay'))).home;

  it('takes no code but one that is for renewals, and then costs less', async () => {
    await start();
    await create('NEW-ONLY', { percent: 50, uses: 5 });
    const home = await buy();
    expect(hasLine((await get(home)).html)).toBe(false);
    const refused = await post(`${home}/renew`, { ...fieldsOf((await get(home)).html), code: 'NEW-ONLY' });
    expect([errorIn(refused.html), fieldsOf(refused.html).price]).toEqual(['This discount code does not exist, or it does not count here.', '2000 USD']);

    await create('AGAIN', { amount: 500, renewals: true });
    const applied = await post(`${home}/renew`, { ...fieldsOf((await get(home)).html), code: 'again' });
    expect([applied.status, errorIn(applied.html), fieldsOf(applied.html)]).toMatchObject([200, undefined, { price: '1500 USD', code: 'AGAIN' }]);
    expect(applied.html).toContain('Renew for $15');
    const sent = await post(`${home}/renew`, fieldsOf(applied.html)), theirs = theirsOf(sent.to);
    expect(theirs.purchase_units[0].amount).toEqual({ value: '15.00', currency_code: 'USD' });
    const cancelled = await back(paypal.choose(theirs, 'cancel'));
    expect(cancelled.html).toContain(`href="${home}?code=AGAIN"`);
    const again = await post(`${home}/renew`, fieldsOf((await get(`${home}?code=AGAIN`)).html)), paid = await back(paypal.choose(theirsOf(again.to), 'pay'));
    expect([paid.home, paid.html.includes('<dt>Amount paid</dt><dd>$15</dd>')]).toEqual([home, true]);
    expect((await orders()).find((o) => o.status === 'paid' && o.kind === 'renewal')).toMatchObject({ amount: 1500, discount: 500, priceBefore: 2000, code: 'AGAIN' });
  });

  it('of 100 percent is paid at once and leads back to the same page, once for each form', async () => {
    await start();
    await create('LOYAL', { percent: 100, uses: 5, renewals: true });
    const home = await buy(), calls = paypal.calls.length, form = await get(`${home}?code=LOYAL`);
    expect(form.html).toContain('>Renew for free</button>');
    const fields = fieldsOf(form.html), sent = [await post(`${home}/renew`, fields), await post(`${home}/renew`, fields)];
    expect(sent.map((r) => [r.status, r.to])).toEqual([[303, home], [303, home]]);
    expect(paypal.calls.length).toBe(calls);
    const [renewal, first] = await orders();
    expect([renewal, first.updatesUntil]).toMatchObject([{ kind: 'renewal', status: 'paid', amount: 0, code: 'LOYAL' }, '2029-03-01T09:00:00.000Z']);
    expect(await orders()).toHaveLength(2);
  });

  it('counts wrong codes like the checkout', async () => {
    await start();
    await create('LOYAL', { percent: 50, uses: 5, renewals: true });
    const home = await buy(), from = '192.0.2.78';
    for (let i = 0; i < 10; i++) await get(`${home}?code=WRONG-${i}`, from);
    const r = await post(`${home}/renew`, { ...fieldsOf((await get(home, from)).html), code: 'LOYAL' }, from);
    expect([r.status, fieldsOf(r.html).price]).toEqual([429, '2000 USD']);
    expect((await post(`${home}/renew`, fieldsOf((await get(home, from)).html), from)).status).toBe(303);
  });
});

describe('the commands', () => {
  it('make, change and delete codes, and refuse with a reason what cannot be', async () => {
    await start();
    const made = await env.ok('discounts.create', { percent: 10 });
    expect(made).toMatchObject({ code: expect.stringMatching(/^[A-Z2-9]{10}$/), product: null, uses: 1, until: null, renewals: false, on: true, state: 'usable' });
    expect(await create('  ten-off ', { amount: 1000, uses: 3 })).toMatchObject({ code: 'TEN-OFF', amount: 1000, currency: 'USD', percent: null });
    await env.ok('products.set', { id: 'euro', name: 'Euro', currency: 'EUR', price: 100 });
    const refused = async (cmd: string, input: object) => { const r = await env.run(cmd, input); expect(JSON.stringify(r)).not.toMatch(/ten-off/i); return r.error?.code; };
    expect([
      await refused('discounts.create', { code: 'Ten-Off', percent: 90 }), await refused('discounts.create', { code: 'no', percent: 1 }), await refused('discounts.create', { code: 'with space', percent: 1 }),
      await refused('discounts.create', { percent: 10, amount: 10, currency: 'USD' }), await refused('discounts.create', {}), await refused('discounts.create', { percent: 101 }), await refused('discounts.create', { amount: 10 }),
      await refused('discounts.create', { amount: 10, currency: 'VND' }), await refused('discounts.create', { amount: 10, currency: 'USD', product: 'euro' }), await refused('discounts.update', { code: 'TEN-OFF', product: 'euro' }),
      await refused('discounts.create', { percent: 10, product: 'none' }), await refused('discounts.create', { percent: 10, until: '2027-02-30' }), await refused('discounts.update', { code: 'TEN-OFF' }), await refused('discounts.get', { code: 'GONE' }),
    ]).toEqual(['code_taken', 'invalid_input', 'invalid_input', 'percent_or_amount', 'percent_or_amount', 'invalid_input', 'field_required', 'currency_not_supported', 'currency_mismatch', 'currency_mismatch', 'product_not_found', 'invalid_input', 'nothing_to_change', 'discount_not_found']);
    expect(await discount('ten-off')).toMatchObject({ amount: 1000 });

    // While somebody can still pay with it, it stays, also when the use is free again.
    const theirs = await toPayPal('TEN-OFF');
    await back(theirs.cancel);
    expect(await discount('TEN-OFF')).toMatchObject({ held: 0, orders: [] });
    expect((await env.run('discounts.delete', { code: 'TEN-OFF' })).error).toMatchObject({ code: 'code_in_use', data: { unfinished: true }, message: expect.stringContaining('unfinished purchase'), fix: expect.stringMatching(/goes away by itself.*orders\.delete/) });
    // Later buyers get the change; who has paid keeps the amount.
    await back(paypal.choose(theirs, 'pay'));
    expect(await env.ok('discounts.update', { code: 'TEN-OFF', percent: 20, until: '2027-12-31', note: 'Fair' })).toMatchObject({ percent: 20, amount: null, currency: null, until: '2027-12-31', uses: 3, used: 1 });
    expect([(await orders())[0].amount, fieldsOf((await open('TEN-OFF')).html).price]).toEqual([3900, '3920 USD']);
    expect(await refused('discounts.delete', { code: 'TEN-OFF' })).toBe('code_in_use');
    expect((await env.ok('discounts.update', { code: 'TEN-OFF', on: false })).state).toBe('off');
    await env.ok('discounts.delete', { code: made.code });
    await env.ok('discounts.create', { code: 'EURO-10', percent: 10, product: 'euro' });
    await env.ok('products.delete', { id: 'euro' });
    // No undo and no older version touches them.
    await env.ok('pages.create', { slug: 'later', title: 'Later' });
    await env.ok('undo', {});
    await env.ok('history.restore', { snapshot: (await env.ok('history.list')).snapshots[0].id });
    expect((await env.ok('discounts.list')).discounts.map((d: any) => d.code)).toEqual(['TEN-OFF']);
  });

  it('take the right publish, and nobody without it learns a code: not from the journal, the log, a page, the copy or an answer', async () => {
    await start();
    const code = 'SECRET-7', note = 'For Kim Example', input = { code, percent: 100, uses: 3, product: 'guide', note }, may = (scope: Scope) => ({ ...ADMIN, scopes: [scope] });
    await env.ok('discounts.create', input);
    await env.ok('discounts.update', { code, uses: 4 });
    await env.run('discounts.create', input);
    await env.run('discounts.delete', { code: `${code}-X` });
    // The provider "log" writes emails into the log of the server.
    await env.ok('notifications.set', { provider: 'log' });
    const { to } = await post(CHECKOUT, { ...fieldsOf((await open(code)).html), email: BUYER });
    await env.run('discounts.delete', { code });
    await until('the emails are in the log', async () => (await orders())[0].status === 'paid' && (await env.ok('orders.get', { id: (await orders())[0].id })).emails.seller?.status === 'sent');
    expect(to).toMatch(/^\/_kz\/shop\/o\//);
    for (const cmd of ['discounts.list', 'discounts.get', 'discounts.create', 'discounts.update', 'discounts.delete']) expect((await env.run(cmd, cmd.endsWith('list') ? {} : { code }, may('design'))).error?.code, cmd).toBe('forbidden');

    const copy: string[] = [];
    await exportSite(env.platform, 'demo', async (_, body) => { copy.push(typeof body === 'string' ? body : Buffer.from(body).toString('latin1')); }, { origin: 'https://www.example.com' });
    const read = may('read'), seen: Record<string, unknown> = {
      journal: await env.ok('journal.list', {}, read), log: log.mock.calls, copy, home: (await get('/')).html, checkout: (await open()).html,
      'products.get': await env.ok('products.get', { id: 'guide' }, read), 'products.list': await env.ok('products.list', {}, read), validate: await env.ok('validate', {}, read), 'site.get': await env.ok('site.get', {}, read), revisions: await env.ok('revisions.list', {}, read),
    };
    expect(JSON.stringify(seen.journal)).toContain('discounts.create');
    for (const [where, what] of Object.entries(seen)) for (const word of [code, 'Kim Example']) expect(JSON.stringify(what).toUpperCase().includes(word.toUpperCase()), `${word} in ${where}`).toBe(false);
  });

  it('about orders give the code, and find orders by it, only with the right publish; the amounts are there for everybody who reads orders', async () => {
    await start();
    await create('SECRET-7', { percent: 50, uses: 9 });
    await create('SECRET-8', { percent: 100, uses: 9 });
    const theirs = await toPayPal('SECRET-7'), half = ours(theirs);
    await back(paypal.choose(theirs, 'pay'));
    expect((await post(CHECKOUT, { ...fieldsOf((await open('SECRET-8')).html), email: BUYER })).status).toBe(303);
    const free = (await orders()).find((x) => x.amount === 0).id, by = (scope: Scope) => ({ ...ADMIN, scopes: [scope] });
    const batch = (input: object) => ({ ops: [{ cmd: 'orders.list', input }] });

    for (const scope of ['content', 'design'] as const) {
      const me = by(scope), list = await env.ok('orders.list', {}, me), file = await env.ok('orders.export', {}, me);
      const seen: Record<string, unknown> = { 'orders.list': list, 'orders.export': file, batch: await env.ok('batch', batch({}), me) };
      for (const id of [half, free]) for (const cmd of ['orders.get', 'orders.check']) seen[`${cmd} ${id}`] = await env.ok(cmd, { id }, me);
      for (const [where, what] of Object.entries(seen)) expect(JSON.stringify(what), `${scope}: ${where}`).not.toMatch(/secret-/i);
      expect(list.orders).toMatchObject([{ id: free, code: null, amount: 0, discount: 4900, priceBefore: 4900, total: '$0' }, { id: half, code: null, amount: 2450, discount: 2450, priceBefore: 4900, total: '$24.50' }]);
      const [header, first] = file.csv.trim().split('\r\n').map((x: string) => x.split(','));
      expect([header.slice(-3), first.slice(-3)]).toEqual([['code', 'discount', 'price_before'], ['', '24.50', '49.00']]);

      // A code that is there gets the same answer as one that is not.
      for (const cmd of ['orders.list', 'orders.export']) {
        const [real, none] = [await env.run(cmd, { code: 'SECRET-7' }, me), await env.run(cmd, { code: 'NOTHING' }, me)];
        expect(real.error, `${scope}: ${cmd}`).toMatchObject({ code: 'forbidden', field: 'code' });
        expect(real).toEqual(none);
      }
      const [r] = (await env.ok('batch', batch({ code: 'SECRET-7' }), me)).results;
      expect([r.ok, r.error?.code]).toEqual([false, 'forbidden']);
      // The search is for the email and the number.
      expect((await env.ok('orders.list', { q: 'SECRET-7' }, me)).total).toBe(0);
    }

    const publish = by('publish');
    expect((await env.ok('orders.list', { code: 'secret-7' }, publish)).orders).toMatchObject([{ id: half, code: 'SECRET-7' }]);
    expect((await env.ok('orders.export', { code: 'SECRET-8' }, publish)).csv).toContain(',SECRET-8,49.00,49.00');
    for (const cmd of ['orders.get', 'orders.check']) expect((await env.ok(cmd, { id: half }, publish)).code, cmd).toBe('SECRET-7');
  });

  it('say in sandbox mode how to try a code: its link opens nothing under a domain, the test address with the code does', async () => {
    clock = { now: new Date('2027-03-01T09:00:00Z') };
    env = await makeEnv({ now: () => clock.now });
    savePayPal(env.platform.site('demo'), 'sandbox', { clientId: 'client-of-sandbox', secret: 'Secret-0123456789' });
    await env.ok('site.domains.add', { domain: 'www.example.com' });
    await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900 });
    await released(env.ok, 'guide');
    await env.ok('products.set', { id: 'guide', onSale: true });
    await env.ok('publish', {});
    await create('HALF', { percent: 50 });
    const { links, hint } = await discount('HALF'), at = async (url: string) => { const u = new URL(url), r = await env.get(u.pathname + u.search, u.host); return { status: r.status, html: await r.text() }; };
    expect([hint, (await at(links[0].url)).status]).toEqual([expect.stringContaining('paypal.get'), 404]);
    const { test } = await env.ok('paypal.get'), opened = await at(`${test.addresses[0].url}&code=HALF`);
    expect([opened.status, fieldsOf(opened.html).price]).toEqual([200, '2450 USD']);
  });
});
