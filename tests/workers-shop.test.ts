// Selling in the real Workers runtime (local simulator) against the practice PayPal: from the page to the paid order, and by the alarm when the buyer never comes back.
import { afterEach, describe, expect, it } from 'vitest';
import { script, setUp, simDir, startSim, type Sim } from './workers-sim.js';

const { startPractice } = await script('paypal-practice.mjs');
const cleaners: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleaners.splice(0).reverse()) await c(); });

const entry = 'tests/workers-alarm-entry.ts';
const until = async (what: string, ok: () => boolean | Promise<boolean>) => {
  for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await ok()) return;
  throw new Error(`timed out waiting: ${what}`);
};

async function shop() {
  const paypal = await startPractice(), d = simDir(), o = { entry, vars: { KEELZEN_PAYPAL_URL: paypal.url } };
  cleaners.push(d.clean, paypal.stop);
  const running: Sim[] = [];
  cleaners.push(async () => { for (const s of running.splice(0)) await s.stop(); });
  const start = async () => { const s = await startSim(d.dir, o); running.push(s); return s; };
  const stop = async () => { for (const s of running.splice(0)) await s.stop(); };
  const s = await start(), token = await setUp(s.url);
  const ok = async (on: Sim, name: string, input?: unknown) => { const r = await on.cmd(token, name, input); expect(r.ok, JSON.stringify(r)).toBe(true); return r.data; };
  await ok(s, 'products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900, launch: { price: 2900, places: 1 }, onSale: true });
  await ok(s, 'sections.create', { page: 'home', id: 'buy', html: '<section class="kz-section"><kz-slot name="product" of="guide"></kz-slot></section>' });
  await ok(s, 'publish', {});
  return { paypal, s, start, stop, ok };
}
/** From the page to PayPal, as a browser does it; the answer is the order there. */
async function toPayPal({ url }: Sim, paypal: any) {
  const link = /href="(\/_kz\/shop\/checkout[^"]*)"/.exec(await (await fetch(url)).text())![1]!.replaceAll('&amp;', '&');
  const form = await (await fetch(url + link)).text(), fields = Object.fromEntries([...form.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
  const r = await fetch(`${url}/_kz/shop/checkout`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ ...fields, email: 'jo.buyer@example.com' }) });
  expect(r.status, await r.clone().text()).toBe(303);
  return paypal.orders.get(new URL(r.headers.get('location')!).searchParams.get('token'));
}

describe('selling on Workers', () => {
  it('goes from the page to the paid order, once, and the page then has the normal price without a publish', async () => {
    const { paypal, s, ok } = await shop();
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
});
