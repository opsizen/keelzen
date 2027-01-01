// The switch for refunds (shop.set): what buyers read while it is off, what each receipt says for good, which orders can still be refunded, and that what PayPal says counts either way.
// Against the practice PayPal (scripts/paypal-practice.mjs), which also stands in for the real one. Refunds themselves are in shop-updates.test.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KzError } from '../src/core/errors.js';
import { PayPal } from '../src/core/paypal.js';
import { t } from '../src/i18n/access.js';
import { makeEnv, released, withoutPractice, type Env } from './helpers.js';

const { startPractice } = await import(new URL('../scripts/paypal-practice.mjs', import.meta.url).href);
const MINUTE = 60_000, BUYER = 'jo.buyer@example.com', FINAL = 'All sales are final. No refunds.', GERMAN = 'Alle Verkäufe sind endgültig. Keine Erstattung.';
const SECRETS = { sandbox: 'SandboxSecret-0123456789', live: 'LiveSecret-0123456789abc' };

let env: Env, paypal: any, clock: { now: Date }, mails: any[];
afterEach(async () => { vi.restoreAllMocks(); env?.close(); await paypal?.stop(); paypal = undefined; });
const later = (ms: number) => { clock.now = new Date(clock.now.getTime() + ms); };

/** A published site that sells the guide for $49, and $20 for a renewal. `real`: it was not started with the practice PayPal, which answers at the addresses of the real one instead. */
async function shop({ real = false, locales = ['en', 'de'] } = {}) {
  clock = { now: new Date('2027-01-31T09:00:00.000Z') };
  paypal = await startPractice();
  env = await makeEnv({ now: () => clock.now, paypal: real ? undefined : paypal.url, locales });
  vi.spyOn(env.platform, 'log').mockImplementation(() => undefined);
  mails = [];
  env.platform.notifier.fetchImpl = (async (_: string, init: any) => { mails.push(JSON.parse(init.body)); return Response.json({ id: String(mails.length) }); }) as any;
  await env.ok('notifications.set', { provider: 'resend', from: 'Shop <shop@example.com>', to: ['owner@example.com'], secret: 're_0123456789abcdef' });
  if (real) {
    (env.platform.ports as any).fetcher = {
      safeFetch: async (url: string, o: any = {}) => {
        const u = new URL(url);
        if (!['https://api-m.sandbox.paypal.com', 'https://api-m.paypal.com'].includes(u.origin)) throw new Error(`not PayPal: ${url}`);
        const r = await fetch(paypal.url + u.pathname + u.search, { method: o.method ?? 'GET', headers: o.headers, body: o.body });
        return { ok: r.ok, status: r.status, url, headers: {}, body: new TextEncoder().encode((await r.text()).replaceAll(paypal.url, 'https://www.paypal.com')) };
      },
    };
    await connect('live');
  }
  await env.ok('products.set', { id: 'guide', name: { en: 'Repair guide', de: 'Reparaturheft' }, currency: 'USD', price: 4900, renewalPrice: 2000 });
  await released(env.ok, 'guide');
  await env.ok('products.set', { id: 'guide', onSale: true });
  await env.ok('publish', {});
}
const connect = (mode: 'sandbox' | 'live') => env.ok('paypal.set', { mode, clientId: `client-of-${mode}`, secret: SECRETS[mode] });

let ip = 0;
const post = (path: string, fields: Record<string, string>) =>
  env.app.request(path, { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/x-www-form-urlencoded', 'x-test-ip': `198.51.100.${++ip % 250}` }, body: new URLSearchParams(fields).toString() });
const page = async (path: string) => (await env.get(path)).text();
const checkout = (lang = 'en') => page(`/_kz/shop/checkout?product=guide&lang=${lang}`);
const fieldsOf = (html: string) => Object.fromEntries([...html.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
const theirsOf = async (r: Response) => { expect(r.status, await r.clone().text()).toBe(303); return paypal.orders.get(new URL(r.headers.get('location')!).searchParams.get('token')); };
/** Pays at PayPal and comes back; the answer is where the buyer ends. */
const pay = async (theirs: any) => { const u = new URL(paypal.choose(theirs, 'pay')), r = await env.get(u.pathname + u.search); expect(r.status, await r.clone().text()).toBe(303); return r.headers.get('location')!; };
interface Bought { id: string; home: string; theirs: any }
async function buy(email = BUYER, lang = 'en'): Promise<Bought> {
  const theirs = await theirsOf(await post('/_kz/shop/checkout', { ...fieldsOf(await checkout(lang)), email }));
  return { theirs, id: theirs.purchase_units[0].custom_id, home: await pay(theirs) };
}
const toRenew = async (home: string) => theirsOf(await post(`${home}/renew`, fieldsOf((await page(home)).split('/renew"')[1]!)));
const byHand = (email: string) => env.ok('orders.add', { product: 'guide', email, send: true });
const order = (id: string) => env.ok('orders.get', { id });
const row = (id: string) => env.platform.site('demo').db.get('SELECT * FROM orders WHERE id=?', id);
const refund = (id: string, amount = 4900) => env.run('orders.refund', { id, amount, currency: 'USD' });
const refunds = (on: boolean) => env.ok('shop.set', { refunds: on });
const atPayPal = () => paypal.calls.filter((c: string) => c.endsWith('/refund')).length;
/** The text of the email with the receipt to somebody. */
const mailTo = (email: string): Promise<{ text: string; html: string }> => vi.waitFor(() => { const mail = mails.find((m) => m.to.includes(email)); if (!mail) throw new Error(`no email to ${email}`); return mail; }, { timeout: 20_000, interval: 20 });
const times = (html: string, text: string) => html.split(text).length - 1;
/** How often a text stands on the page of an order: in all, in the form of the renewal, and below each receipt. */
const places = (html: string, text: string) => ({ all: times(html, text), button: times(html.split('/renew"')[1]?.split('</form>')[0] ?? '', text), receipts: html.split('<dl>').slice(1).map((x) => times(x, text)) });
const NINE = ['de', 'en', 'es', 'fr', 'hi', 'ja', 'nb', 'vi', 'zh'];

describe('what buyers read', () => {
  it('is the same as ever on a site on which nobody has used the switch, and refunds work there', async () => {
    await shop();
    const form = await checkout(), { id, home } = await buy(), mail = await mailTo(BUYER);
    expect([env.platform.site('demo').meta('shop.refunds'), await env.ok('shop.get')]).toEqual([undefined, expect.objectContaining({ refunds: true })]);
    expect(Object.keys(fieldsOf(form))).toEqual(['product', 'price', 'form', 'lang']);
    for (const text of [form, await page(home), mail.text, mail.html]) expect(text).not.toMatch(/final|refund/i);
    expect(form).toContain('autocomplete="email" value=""></label>\n<button type="submit">');
    // The page of the order is what it is again after the switch was off and on, to the letter, but for the random number of its form.
    const same = (html: string) => html.replace(/(name="form" value=")[0-9a-f]{32}"/, '$1"'), before = await page(home);
    await refunds(false);
    await refunds(true);
    expect([await page(home), await checkout()].map(same)).toEqual([before, form].map(same));
    expect(await order(id)).toMatchObject({ refundable: true, refund: null });
    expect((await refund(id)).data).toMatchObject({ status: 'refunded', refundable: false });
    expect(atPayPal()).toBe(1);
  });

  it('is the sentence in their language from the next request on, at each button that pays, without a publish; a receipt has it when it was so at the purchase, and keeps it', async () => {
    await shop();
    const old = await buy('old@example.com'), oldMail = await mailTo('old@example.com'), { version } = await env.ok('site.get');
    expect(await refunds(false)).toMatchObject({ refunds: false });
    expect([(await env.ok('site.get')).version, (await env.ok('publish.pending')).changed]).toEqual([version, []]);
    const form = await checkout();
    expect([form, await checkout('de')].map((x, i) => times(x, [FINAL, GERMAN][i]!))).toEqual([1, 1]);
    expect(form).toContain(`<p>${FINAL}</p>\n<button type="submit">`);

    // The page of an order from before: at the button of the renewal, and not at the receipt.
    const was = await page(old.home), [top, renewal] = was.split('/renew"') as [string, string];
    expect([times(top, FINAL), times(renewal.split('</form>')[0]!, FINAL), times(was, FINAL), oldMail.text.includes(FINAL)]).toEqual([0, 1, 1, false]);

    const made = [await buy('new@example.com'), await buy('neu@example.com', 'de')];
    await byHand('hand@example.com');
    await pay(await toRenew(old.home));
    expect((await order(old.id)).renewals).toMatchObject([{ status: 'paid' }]);
    // While it is off it stands at the button, and not at the receipt too.
    expect([places(await page(made[0]!.home), FINAL), places(await page(made[1]!.home), GERMAN)]).toEqual([{ all: 1, button: 1, receipts: [0] }, { all: 1, button: 1, receipts: [0] }]);
    for (const [email, text] of [['new@example.com', FINAL], ['neu@example.com', GERMAN], ['hand@example.com', FINAL]] as const) { const m = await mailTo(email); expect([times(m.text, text), times(m.html, text)], email).toEqual([1, 1]); }

    await refunds(true);
    expect(await checkout()).not.toContain(FINAL);
    const kept = await Promise.all([made[0]!.home, made[1]!.home, new URL(/https:\S+\/_kz\/shop\/o\/\S+/.exec((await mailTo('hand@example.com')).text)![0]).pathname, old.home].map(page));
    expect([times(kept[0]!, FINAL), times(kept[1]!, GERMAN), times(kept[2]!, FINAL)]).toEqual([1, 1, 1]);
    // Of the order from before only the renewal was bought without refunds: it stands at that receipt.
    expect([times(kept[3]!, FINAL), times(kept[3]!.split('Renewal: Repair guide')[1]!, FINAL)]).toEqual([1, 1]);
    const again = await buy('again@example.com');
    expect(await page(again.home)).not.toContain(FINAL);
  });

  it('is on the form before an order is made, also for whoever had it open when refunds were switched off', async () => {
    await shop();
    const open = fieldsOf(await checkout()), { home } = await buy(), renew = fieldsOf((await page(home)).split('/renew"')[1]!), count = paypal.orders.size;
    await refunds(false);
    for (const r of [await post('/_kz/shop/checkout', { ...open, email: BUYER }), await post(`${home}/renew`, renew)]) {
      const html = await r.text();
      expect(r.status).toBe(409);
      expect(html).toContain(`<p class="err" role="alert">${FINAL}</p>`);
      expect(fieldsOf(html).final).toBe('1');
    }
    expect(paypal.orders.size).toBe(count);
    // And the other way round nobody is asked twice.
    const shown = fieldsOf(await checkout());
    await refunds(true);
    const theirs = await theirsOf(await post('/_kz/shop/checkout', { ...shown, email: BUYER }));
    expect((row(theirs.purchase_units[0].custom_id) as any).no_refunds).toBe(0);
  });

  it.each(NINE)('stands exactly once on every page of a purchase (%s)', async (lang) => {
    await shop({ locales: [...new Set(['en', lang])] });
    const said = t(lang, 'shop.final'), onSale = (on: boolean) => env.ok('products.set', { id: 'guide', onSale: on }), atButton = (n: number) => ({ all: 1, button: 1, receipts: Array(n).fill(0) });
    const open = fieldsOf(await checkout(lang)), old = await buy('old@example.com', lang), renew = fieldsOf((await page(old.home)).split('/renew"')[1]!);
    await refunds(false);

    // Both pages were open meanwhile: the message at the top says it, and the next click buys.
    const asked = await post('/_kz/shop/checkout', { ...open, email: BUYER }), askedToRenew = await post(`${old.home}/renew`, renew), again = [await asked.text(), await askedToRenew.text()];
    expect([asked.status, askedToRenew.status]).toEqual([409, 409]);
    for (const html of again) expect([times(html, said), times(html, `<p class="err" role="alert">${said}</p>`), fieldsOf(html).final]).toEqual([1, 1, '1']);
    const home = await pay(await theirsOf(await post('/_kz/shop/checkout', { ...fieldsOf(again[0]!), email: BUYER })));
    await theirsOf(await post(`${old.home}/renew`, fieldsOf(again[1]!.split('/renew"')[1]!)));

    const form = await checkout(lang);
    expect([times(form, said), times(form, `<p>${said}</p>\n<button type="submit">`)]).toEqual([1, 1]);
    expect([places(await page(old.home), said), places(await page(home), said)]).toEqual([atButton(1), atButton(1)]);
    const mail = await mailTo(BUYER);
    expect([times(mail.text, said), times(mail.html, said)]).toEqual([1, 1]);

    // Without the button it stands below the receipt.
    await onSale(false);
    expect([places(await page(old.home), said).all, places(await page(home), said)]).toEqual([0, { all: 1, button: 0, receipts: [1] }]);
    await onSale(true);

    // With two renewals all three receipts have it: at the button, or else below the last one.
    for (let i = 0; i < 2; i++) await pay(await toRenew(home));
    expect(places(await page(home), said)).toEqual(atButton(3));
    await onSale(false);
    const last = { all: 1, button: 0, receipts: [0, 0, 1] };
    expect(places(await page(home), said)).toEqual(last);
    await onSale(true);
    await refunds(true);
    expect([places(await page(home), said), places(await page(old.home), said).all, times(await checkout(lang), said)]).toEqual([last, 0, 0]);
  });

  /** Chooses at PayPal and comes back; the page on which the buyer ends, and its address. */
  const end = async (theirs: any, how: string) => { const u = new URL(paypal.choose(theirs, how)), path = u.pathname + u.search; return { path, html: await page(path) }; };
  const begin = async (email = BUYER, lang = 'en') => theirsOf(await post('/_kz/shop/checkout', { ...fieldsOf(await checkout(lang)), email }));

  it.each(NINE)('stands exactly once on the page of a payment that PayPal holds back, when it was so at the purchase (%s)', async (lang) => {
    await shop({ locales: [...new Set(['en', lang])] });
    const said = t(lang, 'shop.final'), title = `<h1>${t(lang, 'shop.pending')}</h1>`, seen = (html: string) => [times(html, title), times(html, said)];
    const before = await end(await begin('before@example.com', lang), 'pending'), old = await buy('old@example.com', lang);
    await refunds(false);
    const held = await end(await begin(BUYER, lang), 'pending'), renewal = await end(await toRenew(old.home), 'pending');
    expect([held, renewal].map((x) => seen(x.html))).toEqual([[1, 1], [1, 1]]);
    expect(held.html).toContain(`<p>${said}</p><p><a class="button"`);
    // The switch of now changes nothing for a purchase that was made.
    expect([seen(before.html), seen(await page(before.path)), seen(await page(held.path))]).toEqual([[1, 0], [1, 0], [1, 1]]);
    await refunds(true);
    expect(seen(await page(held.path))).toEqual([1, 1]);
  });

  it('stands once on every other page to which PayPal leads back, and on none that says that no money was taken', async () => {
    await shop();
    await refunds(false);
    const seen = (html: string, title: string) => [times(html, `<h1>${title}</h1>`), times(html, FINAL)];
    for (const [how, title] of [['cancel', 'You cancelled the payment'], ['refused', 'The payment did not go through']] as const) expect(seen((await end(await begin(`${how}@example.com`), how)).html, title), how).toEqual([1, 0]);
    const open = await begin('open@example.com'), { pathname, search } = new URL(open.back);
    expect(seen(await page(pathname + search), 'Not paid yet')).toEqual([1, 0]);

    // PayPal does not answer when it is asked for the money.
    const unsure = await begin('unsure@example.com');
    paypal.tamper = () => { throw new Error('out of order'); };
    expect(seen((await end(unsure, 'pay')).html, 'We are waiting for PayPal')).toEqual([1, 1]);
    paypal.tamper = (o: any) => { o.purchase_units[0].amount.value = '1.00'; return o; };
    expect(seen((await end(await begin('look@example.com'), 'pay')).html, 'We have to look at this payment')).toEqual([1, 1]);
    paypal.tamper = undefined;

    // Another browser than that of the buyer is not led to the order, and reads only how it stands.
    const { id } = await buy(), other = `/_kz/shop/return?order=${id}`;
    expect(seen(await page(other), 'Paid. Thank you!')).toEqual([1, 1]);
    expect((await refund(id)).data.status).toBe('refunded');
    expect(seen(await page(other), 'The money was sent back')).toEqual([1, 1]);
  });

  it('stands below the last receipt that has it, also after a refund, and at the button when another message is at the top', async () => {
    await shop();
    await env.ok('discounts.create', { code: 'HALF', percent: 50 });
    await refunds(false);
    const { id, home } = await buy();
    for (const path of ['/_kz/shop/checkout?product=guide&lang=en&code=WRONG', `${home}?code=WRONG`]) {
      const html = await page(path);
      expect([times(html, 'role="alert"'), times(html, FINAL), times(html, `<p>${FINAL}</p>\n<button type="submit">`)], path).toEqual([1, 1, 1]);
    }
    // A renewal that is bought with refunds on does not have it: it stays below the first receipt.
    await refunds(true);
    await pay(await toRenew(home));
    expect(places(await page(home), FINAL)).toEqual({ all: 1, button: 0, receipts: [1, 0] });
    await refunds(false);
    expect(places(await page(home), FINAL)).toEqual({ all: 1, button: 1, receipts: [0, 0] });
    expect((await refund(id)).data.status).toBe('refunded');
    expect(places(await page(home), FINAL)).toEqual({ all: 1, button: 0, receipts: [1, 0] });
  });

  it('is there in all nine languages', () => {
    const all = NINE.map((lang) => t(lang, 'shop.final'));
    expect(new Set(all).size).toBe(9);
    expect([all[0], all[1]]).toEqual([GERMAN, FINAL]);
  });
});

describe('with refunds switched off', () => {
  it('a live order and one added by hand are refused, whenever they were bought, PayPal is not asked and nothing changes; an order of the sandbox can be refunded, and all of them when it is on again', async () => {
    await shop({ real: true });
    const live = await buy(), hand = await byHand('hand@example.com');
    await connect('sandbox');
    const sandbox = await buy('sandbox@example.com');
    await connect('live');
    await refunds(false);
    const late = await buy('late@example.com'), real = [live.id, hand.id, late.id];
    expect(await Promise.all([...real, sandbox.id].map(async (id) => { const x = await order(id); return [x.mode, x.refundable]; }))).toEqual([['live', false], ['manual', false], ['live', false], ['sandbox', true]]);
    const calls = paypal.calls.length, was = real.map(row);
    for (const id of real) {
      const { error } = await refund(id);
      expect(error).toMatchObject({ code: 'refunds_off', field: 'id' });
      for (const way of ['Settings', 'Sell a download', 'shop.set {"refunds":true}']) expect(error.fix).toContain(way);
    }
    expect([paypal.calls.length, real.map(row)]).toEqual([calls, was]);
    // What the core offers beside the command is held by the same rule.
    expect(() => env.platform.shop.noteRefund('demo', hand.id)).toThrow(expect.objectContaining({ code: 'refunds_off' }));
    expect(real.map(row)).toEqual(was);
    expect((await env.run('orders.delete', { id: live.id })).error).toMatchObject({ code: 'order_is_real', fix: expect.stringContaining('Refunds are switched off') });

    expect((await refund(sandbox.id)).data.status).toBe('refunded');
    expect(atPayPal()).toBe(1);
    await refunds(true);
    expect((await order(live.id)).refundable).toBe(true);
    for (const id of real) expect((await refund(id)).data).toMatchObject({ status: 'refunded', refundable: false });
    expect(atPayPal()).toBe(3);
    // Once refunded, it answers as ever and refuses nothing.
    await refunds(false);
    for (const id of real) expect((await refund(id)).data.status).toBe('refunded');
    expect(atPayPal()).toBe(3);
  });

  it('a real order is refused for that reason also where PayPal is not connected', async () => {
    await shop();
    const { id } = await withoutPractice(env, () => byHand('hand@example.com'));
    await refunds(false);
    await withoutPractice(env, async () => expect((await refund(id)).error.code).toBe('refunds_off'));
  });

  it('orders of the practice PayPal can be refunded, paid there or added by hand; one that cost nothing cannot, whatever the switch says', async () => {
    await shop();
    await env.ok('discounts.create', { code: 'FREE-ONE', percent: 100 });
    await refunds(false);
    const form = await page('/_kz/shop/checkout?product=guide&lang=en&code=FREE-ONE');
    expect(form).toContain(`<p>${FINAL}</p>\n<button type="submit">`);
    expect((await post('/_kz/shop/checkout', { ...fieldsOf(form), code: 'FREE-ONE', email: 'free@example.com' })).status).toBe(303);
    const free = (await env.ok('orders.list', { q: 'free@example.com' })).orders[0].id;
    for (const id of [(await buy()).id, (await byHand('hand@example.com')).id]) {
      expect((await order(id)).refundable).toBe(true);
      expect((await refund(id)).data.status).toBe('refunded');
    }
    for (const on of [false, true]) {
      await refunds(on);
      expect([(await order(free)).refundable, (await refund(free, 0)).error.code]).toEqual([false, 'nothing_paid']);
    }
  });

  it('what goes back at PayPal is stored as before: whole, in part, and taken back by the buyer', async () => {
    await shop({ real: true });
    const [whole, part, taken] = [await buy('a@example.com'), await buy('b@example.com'), await buy('c@example.com')];
    await refunds(false);
    later(MINUTE);
    paypal.refund(whole.theirs);
    await env.app.request('/_kz/shop/paypal', { method: 'POST', headers: { host: 'demo.test' }, body: JSON.stringify({ event_type: 'PAYMENT.CAPTURE.REFUNDED', resource: { custom_id: whole.id } }) });
    await vi.waitFor(async () => expect((await order(whole.id)).status).toBe('refunded'), { timeout: 20_000, interval: 20 });
    paypal.refund(part.theirs, '10.00');
    expect(await env.ok('orders.check', { id: part.id })).toMatchObject({ status: 'paid', refund: { status: 'partial', amount: 1000 }, refundable: false });
    paypal.finish(taken.theirs, 'REVERSED');
    expect((await env.ok('orders.check', { id: taken.id })).status).toBe('refunded');
    expect(atPayPal()).toBe(0);
  });

  it('a refund that was under way is finished, and asking for it again is answered as before', async () => {
    await shop({ real: true });
    const { id } = await buy();
    vi.spyOn(PayPal.prototype, 'refund').mockImplementationOnce(async () => { throw new KzError('paypal_unreachable', 'PayPal did not answer: timeout', 'Try again in a minute.'); });
    expect((await refund(id)).data).toMatchObject({ refund: { status: 'under_way' }, refundable: false });
    await refunds(false);
    expect((await refund(id)).ok).toBe(true);
    later(10 * MINUTE);
    await env.platform.shop.tick();
    expect([(await order(id)).status, atPayPal()]).toEqual(['refunded', 1]);
  });

  it('the timer alone finishes one that nobody asks for again', async () => {
    await shop({ real: true });
    const { id } = await buy();
    vi.spyOn(PayPal.prototype, 'refund').mockImplementationOnce(async () => { throw new KzError('paypal_unreachable', 'PayPal did not answer: timeout', 'Try again in a minute.'); });
    await refund(id);
    await refunds(false);
    later(10 * MINUTE);
    await env.platform.shop.tick();
    expect([(await order(id)).status, atPayPal()]).toEqual(['refunded', 1]);
  });

  it('a renewal paid for an order whose money went back leads to the PayPal account or the switch, and to orders.refund when that works', async () => {
    await shop({ real: true });
    const { id, home } = await buy(), theirs = await toRenew(home), renewal = theirs.purchase_units[0].custom_id;
    // PayPal held it back, and lets it through after the first order was refunded.
    const u = new URL(paypal.choose(theirs, 'pending'));
    await env.get(u.pathname + u.search);
    expect((await refund(id)).data.status).toBe('refunded');
    paypal.finish(theirs);
    expect((await env.ok('orders.check', { id: renewal })).status).toBe('paid');
    const said = async () => (await order(renewal)).lastError;
    expect(await said()).toBe('The order that it renews was refunded meanwhile, so it brings nothing: send this money back too, with orders.refund.');
    await refunds(false);
    expect(await said()).toMatch(/in your PayPal account\..*shop\.set \{"refunds":true\}/);
    expect((await env.ok('orders.list', { look: true })).orders[0].lastError).toBe(await said());
    await refunds(true);
    expect(await said()).toContain('with orders.refund.');
  });
});

describe('the switch', () => {
  it('needs the right publish, is read by whoever may read, stands in the journal, and no undo or rollback touches it', async () => {
    await shop();
    const call = async (scope: string, name: string, body = {}) => { const r = await env.app.request(`/api/cmd/${name}`, { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/json', authorization: `Bearer ${env.token([scope] as any)}` }, body: JSON.stringify(body) }); return [r.status, await r.json() as any] as const; };
    for (const scope of ['read', 'content', 'design']) {
      const [status, { ok }] = await call(scope, 'shop.set', { refunds: false });
      expect([scope, status, ok]).toEqual([scope, 403, false]);
    }
    expect((await call('read', 'shop.get'))[1].data).toMatchObject({ refunds: true });
    expect((await call('publish', 'shop.set', { refunds: false }))[1].data).toMatchObject({ refunds: false });
    expect(JSON.stringify(await env.ok('journal.list', { limit: 5 }))).toContain('shop.set');
    await env.ok('site.update', { patch: { name: 'Other name' } });
    await env.ok('publish', {});
    await env.run('undo', {});
    await env.run('rollback', {});
    expect(await env.ok('shop.get')).toMatchObject({ refunds: false });
    expect((await env.run('shop.set', {})).error.code).toBe('invalid_input');
  });
});
