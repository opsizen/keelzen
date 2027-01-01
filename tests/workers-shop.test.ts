// Selling in the real Workers runtime (local simulator) against the practice PayPal: from the page to the paid order and its file, and by the alarm when the buyer never comes back, paid or not.
import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { released } from './helpers.js';
import { script, setUp, simDir, startSim, type Sim } from './workers-sim.js';

const { startPractice } = await script('paypal-practice.mjs');
const cleaners: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleaners.splice(0).reverse()) await c(); });

const entry = 'tests/workers-alarm-entry.ts';
const until = async (what: string, ok: () => boolean | Promise<boolean>) => {
  for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await ok()) return;
  throw new Error(`timed out waiting: ${what}`);
};

async function shop(more: { outbound?: (req: Request) => Response | Promise<Response> } = {}) {
  const paypal = await startPractice(), d = simDir(), o = { entry, vars: { KEELZEN_PAYPAL_URL: paypal.url }, ...more };
  cleaners.push(d.clean, paypal.stop);
  const running: Sim[] = [];
  cleaners.push(async () => { for (const s of running.splice(0)) await s.stop(); });
  const start = async () => { const s = await startSim(d.dir, o); running.push(s); return s; };
  const stop = async () => { for (const s of running.splice(0)) await s.stop(); };
  const s = await start(), token = await setUp(s.url);
  const ok = async (on: Sim, name: string, input?: unknown) => { const r = await on.cmd(token, name, input); expect(r.ok, JSON.stringify(r)).toBe(true); return r.data; };
  await ok(s, 'products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900, launch: { price: 2900, places: 1 } });
  await released((name, input) => ok(s, name, input), 'guide');
  await ok(s, 'products.set', { id: 'guide', onSale: true });
  await ok(s, 'sections.create', { page: 'home', id: 'buy', html: '<section class="kz-section"><kz-slot name="product" of="guide"></kz-slot></section>' });
  await ok(s, 'publish', {});
  return { paypal, s, start, stop, ok };
}
/** From the page to PayPal, as a browser does it; the answer is the order there. */
async function toPayPal({ url }: Sim, paypal: any) {
  const r = await send(url);
  return paypal.orders.get(new URL(r.headers.get('location')!).searchParams.get('token'));
}
/** The answer to the form of the checkout, that of the page or one with a discount code. */
async function send(url: string, code?: string) {
  const link = /href="(\/_kz\/shop\/checkout[^"]*)"/.exec(await (await fetch(url)).text())![1]!.replaceAll('&amp;', '&');
  const form = await (await fetch(url + link + (code ? `&code=${code}` : ''))).text(), fields = Object.fromEntries([...form.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
  const r = await fetch(`${url}/_kz/shop/checkout`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ ...fields, ...(code ? { code } : {}), email: 'jo.buyer@example.com' }) });
  expect(r.status, await r.clone().text()).toBe(303);
  return r;
}

const RESEND = { provider: 'resend', from: 'Shop <shop@example.com>', to: ['owner@example.com'], secret: 're_0123456789abcdef' };
/** The practice PayPal is asked over the same way as the email service. */
const elsewhere = async (req: Request) => fetch(req.url, { method: req.method, headers: Object.fromEntries(req.headers), body: req.method === 'GET' ? undefined : await req.text() });
/** Somebody who has lost the links asks for them; the answer, and where it leads. */
const askLinks = async ({ url }: Sim, email: string) => { const r = await fetch(`${url}/_kz/shop/downloads`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ email, lang: 'en' }) }); return [r.status, r.headers.get('location')]; };

describe('selling on Workers', () => {
  it('goes from the page to the paid order, once, and the page then has the normal price without a publish, and sends the links again to who asks for them', async () => {
    const got: any[] = [], { paypal, s, ok } = await shop({ outbound: async (req) => {
      if (!req.url.includes('api.resend.com')) return elsewhere(req);
      got.push(await req.json());
      return Response.json({ id: '1' });
    } });
    await ok(s, 'notifications.set', RESEND);
    expect(await (await fetch(s.url)).text()).toContain('places left: 1');
    const theirs = await toPayPal(s, paypal), home = paypal.choose(theirs, 'pay');
    expect(new URL(home).origin).toBe(s.url);
    const id = theirs.purchase_units[0].custom_id;
    const [page] = await Promise.all([fetch(home).then((r) => r.text()), fetch(`${s.url}/_kz/shop/paypal`, { method: 'POST', body: JSON.stringify({ resource: { id: theirs.id } }) }), ok(s, 'orders.check', { id })]);
    expect(page).toContain('Paid. Thank you!');
    expect(await ok(s, 'orders.get', { id })).toMatchObject({ status: 'paid', mode: 'practice', test: true, amount: 2900 });
    expect(await (await fetch(home)).text()).toContain('Paid. Thank you!');
    expect(paypal.calls.filter((c: string) => c.endsWith('/capture'))).toHaveLength(1);
    const now = await (await fetch(s.url)).text();
    expect([now.includes('$49'), now.includes('$29')]).toEqual([true, false]);
    const links = () => got.filter((m) => m.subject.startsWith('Your downloads'));
    for (const email of ['nobody@example.com', 'Jo.Buyer@example.com']) expect(await askLinks(s, email)).toEqual([303, '/_kz/shop/downloads?sent=1&lang=en']);
    await until('the links are sent', () => links().length > 0);
    await until('it is stored', async () => (await ok(s, 'orders.get', { id })).emails.links?.status === 'sent');
    expect(links().map((m) => m.to)).toEqual([['jo.buyer@example.com']]);
    expect(links()[0].text).toContain('Newest version for this order: 1.0.0');
    expect(await (await fetch(/http:\/\/\S+\/_kz\/shop\/o\/\S+/.exec(links()[0].text)![0])).text()).toContain('/1.0.0/guide.txt"');
  });

  it('sells once with a discount code at the lower price, and once with 100 percent without PayPal', async () => {
    const { paypal, s, ok } = await shop();
    await ok(s, 'discounts.create', { code: 'HALF', percent: 50, product: 'guide' });
    await ok(s, 'discounts.create', { code: 'TEAM', percent: 100, product: 'guide', uses: 2 });
    const there = await send(s.url, 'HALF'), theirs = paypal.orders.get(new URL(there.headers.get('location')!).searchParams.get('token'));
    expect(theirs.purchase_units[0].amount).toEqual({ value: '14.50', currency_code: 'USD' });
    expect(await (await fetch(paypal.choose(theirs, 'pay'))).text()).toMatch(/Paid\. Thank you![\s\S]*Discount with the code HALF/);
    const calls = paypal.calls.length, free = await send(s.url, 'TEAM'), home = await (await fetch(new URL(free.headers.get('location')!, s.url))).text();
    expect([home.includes('Done. Thank you!'), home.includes('/1.0.0/guide.txt"'), paypal.calls.length]).toEqual([true, true, calls]);
    expect((await ok(s, 'orders.list')).orders).toMatchObject([{ status: 'paid', amount: 0, code: 'TEAM', discount: 4900, launch: false }, { status: 'paid', amount: 1450, code: 'HALF', discount: 1450, priceBefore: 2900 }]);
    expect((await ok(s, 'discounts.list')).discounts.map((d: any) => [d.code, d.used, d.left, d.state]).sort()).toEqual([['HALF', 1, 0, 'used_up'], ['TEAM', 1, 1, 'usable']]);
  });

  it('asks PayPal from the alarm when the buyer never comes back, also when the object is no longer in memory', async () => {
    const { paypal, s, start, stop, ok } = await shop();
    const theirs = await toPayPal(s, paypal), id = theirs.purchase_units[0].custom_id;
    const { nextCheckAt } = await ok(s, 'orders.get', { id });
    expect(Date.parse(nextCheckAt) - Date.now()).toBeGreaterThan(60_000);
    // PayPal has to answer at the address that the running object knows, so only the time is brought closer.
    await fetch(`${s.url}/__test/retry-in?ms=6000`, { method: 'POST' });
    paypal.choose(theirs, 'pay');
    await stop();
    expect(paypal.calls.some((c: string) => c.endsWith('/capture'))).toBe(false);
    const again = await start(); // nobody calls it: only the stored alarm can start the object
    await until('the alarm has asked PayPal', () => paypal.calls.some((c: string) => c.endsWith('/capture')));
    await until('the order is paid', async () => (await ok(again, 'orders.get', { id })).status === 'paid');
  });

  it('clears an unfinished purchase by the alarm, after PayPal was asked once more, and keeps the order that was paid', async () => {
    const { paypal, s, start, stop, ok } = await shop();
    const theirs = await toPayPal(s, paypal), id = theirs.purchase_units[0].custom_id, paid = await toPayPal(s, paypal);
    expect(await (await fetch(paypal.choose(paid, 'pay'))).text()).toContain('Paid. Thank you!');
    const list = async (on: Sim, input = {}) => { const { orders, counts } = await ok(on, 'orders.list', input); return [orders.map((o: any) => [o.id, o.number, typeof o.removedAt]), counts.all, counts.unfinished]; };
    const sold = [paid.purchase_units[0].custom_id, 1, 'object'];
    expect(await list(s)).toEqual([[sold], 1, 1]);
    expect(await list(s, { unfinished: true })).toEqual([[[id, null, 'string']], 1, 1]);
    await fetch(`${s.url}/__test/retry-in?ms=6000&begun=74`, { method: 'POST' });
    await stop();
    const asked = () => paypal.calls.filter((c: string) => c === `GET /v2/checkout/orders/${theirs.id}`).length, before = asked();
    const again = await start(); // nobody calls it: only the stored alarm can start the object
    await until('the alarm has asked PayPal', () => asked() > before);
    await until('the purchase is gone', async () => (await ok(again, 'orders.list')).counts.unfinished === 0);
    expect(await list(again)).toEqual([[sold], 1, 0]);
    const { pathname, search } = new URL(theirs.back); // the simulator has another port now
    expect(await (await fetch(again.url + pathname + search)).text()).toMatch(/This purchase has ended[\s\S]*no money was taken/);
  });

  it('gives the buyer a file of more than 20 MB, the same bytes whole and in a range, and to nobody else', async () => {
    const { paypal, s, ok } = await shop(), MB = 1024 * 1024, PART = 4 * MB, file = crypto.randomBytes(21 * MB + 9), at = { product: 'guide', version: '2.0.0', file: 'guide.bin' };
    for (let i = 0; i * PART < file.length; i++) expect(await ok(s, 'products.versions.upload', { ...at, index: i, data: file.subarray(i * PART, (i + 1) * PART).toString('base64') })).toMatchObject({ next: i + 1 });
    const sha256 = crypto.createHash('sha256').update(file).digest('hex');
    expect(await ok(s, 'products.versions.upload', { ...at, done: true, sha256 })).toMatchObject({ done: true, sha256 });
    await ok(s, 'products.versions.release', { product: 'guide', version: '2.0.0', notify: false });
    const home = paypal.choose(await toPayPal(s, paypal), 'pay'), page = await fetch(home), html = await page.text();
    expect([page.status, page.headers.get('cache-control'), html.includes(sha256)]).toEqual([200, 'no-store', true]);
    const href = [...html.matchAll(/href="(\/_kz\/shop\/o\/[^"]+\/guide\.bin)"/g)][0]![1]!;
    for (let n = 0; n < 2; n++) {
      const whole = await fetch(s.url + href), bytes = Buffer.from(await whole.arrayBuffer());
      expect([whole.status, whole.headers.get('content-length'), whole.headers.get('cache-control'), bytes.equals(file)]).toEqual([200, String(file.length), 'private, no-store', true]);
    }
    const part = await fetch(s.url + href, { headers: { range: `bytes=${PART - 5}-${3 * PART + 5}` } }), middle = Buffer.from(await part.arrayBuffer());
    expect([part.status, middle.length, middle.equals(file.subarray(PART - 5, 3 * PART + 6))]).toEqual([206, 2 * PART + 11, true]);
    // The two whole ones were counted, so no cache in front of the object has answered.
    expect((await ok(s, 'orders.list')).orders[0].downloads.count).toBe(2);
    expect((await fetch(s.url + href.replace(/.(?=\/2\.0\.0\/)/, (x) => (x === '0' ? '1' : '0')))).status).toBe(404);
    // Deleted from the storage too: the parts were rows of the database.
    expect(await ok(s, 'products.versions.delete', { product: 'guide', version: '2.0.0' })).toMatchObject({ freed: file.length });
    expect((await fetch(s.url + href)).status).toBe(404);
  });

  it('sends the email again from the alarm after the service has failed, also when the object is no longer in memory', async () => {
    const got: any[] = [];
    let up = false;
    const { paypal, s, start, stop, ok } = await shop({ outbound: async (req) => {
      if (!req.url.includes('api.resend.com')) return elsewhere(req);
      got.push(await req.json());
      return up ? Response.json({ id: '1' }) : new Response('busy', { status: 503 });
    } });
    await ok(s, 'notifications.set', RESEND);
    const theirs = await toPayPal(s, paypal), id = theirs.purchase_units[0].custom_id;
    await (await fetch(paypal.choose(theirs, 'pay'))).text();
    await until('both were tried', async () => { const { emails: { buyer, seller } } = await ok(s, 'orders.get', { id }); return buyer?.error && seller?.error; });
    expect((await ok(s, 'orders.get', { id })).emails.buyer).toMatchObject({ status: 'waiting', attempts: 1 });
    await askLinks(s, 'jo.buyer@example.com');
    await until('the links were tried', async () => (await ok(s, 'orders.get', { id })).emails.links?.error);
    await fetch(`${s.url}/__test/retry-in?ms=6000`, { method: 'POST' });
    await stop();
    [up, got.length] = [true, 0];
    const again = await start();
    await until('the alarm has sent them', () => got.length >= 3);
    await until('it is stored', async () => (await ok(again, 'orders.get', { id })).emails.links.status === 'sent');
    expect((await ok(again, 'orders.get', { id })).emails.buyer.status).toBe('sent');
    expect(got.map((m) => m.to[0]).sort()).toEqual(['jo.buyer@example.com', 'jo.buyer@example.com', 'owner@example.com']);
  });
});
