// What the admin reads of the shop: what is missing as names, the orders that somebody has to look at, how many there are of each kind, and the list for the accounting.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '../src/core/instance.js';
import { makeEnv, released, withoutPractice, type Env } from './helpers.js';

const BUYER = 'jo.buyer@example.com';
let env: Env;
afterEach(() => { vi.restoreAllMocks(); env?.close(); });

async function shop() {
  env = await makeEnv({ paypal: 'http://127.0.0.1:4010' });
  vi.spyOn(env.platform, 'log').mockImplementation(() => undefined);
  await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900 });
}
const add = (email: string, more: object = {}) => env.ok('orders.add', { product: 'guide', email, amount: 4900, currency: 'USD', send: false, ...more });
const db = () => env.platform.site('demo').db;
const list = (input: object = {}) => env.ok('orders.list', input);

describe('what is missing before somebody can buy', () => {
  it('has a name for each sentence of todo, and gets shorter with each step', async () => {
    await shop();
    const missing = async () => { const { todo, missing: names } = await env.ok('products.get', { id: 'guide' }); expect(names).toHaveLength(todo.length); return names; };
    expect(await missing()).toEqual(['version', 'sale', 'page', 'practice']);
    await released(env.ok, 'guide');
    await env.ok('products.set', { id: 'guide', onSale: true });
    expect(await missing()).toEqual(['page', 'practice']);
  });

  it('names email before there is a PayPal, so that nobody finds out about it last', async () => {
    env = await makeEnv();
    await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900 });
    expect((await env.ok('products.get', { id: 'guide' })).missing).toEqual(['paypal', 'version', 'sale', 'page', 'email']);
    expect((await env.ok('products.list')).mode).toBeNull();
  });

  it('knows a page that shows the product after the next publish', async () => {
    await shop();
    const { slot } = await env.ok('products.get', { id: 'guide' });
    await env.ok('sections.create', { page: 'home', html: `<section class="kz-section"><div class="kz-container">${slot}</div></section>` });
    expect(await env.ok('products.get', { id: 'guide' })).toMatchObject({ pages: [], inDraft: ['/'], missing: expect.arrayContaining(['page']) });
    await env.ok('publish', {});
    expect(await env.ok('products.get', { id: 'guide' })).toMatchObject({ pages: ['/'], inDraft: ['/'], missing: expect.not.arrayContaining(['page']) });
    expect(await env.ok('products.list')).toMatchObject({ mode: 'practice' });
  });

  it('and site.get counts the products, for a menu that shows selling only to whoever sells', async () => {
    env = await makeEnv();
    expect((await env.ok('site.get')).products).toBe(0);
    await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900 });
    expect((await env.ok('site.get')).products).toBe(1);
  });
});

describe('the orders to look at', () => {
  it('are those in review and those whose email did not reach the buyer, counted beside every status', async () => {
    await shop();
    await released(env.ok, 'guide');
    const [fine, unsent, odd] = [await add('a@example.com'), await add('b@example.com'), await add('c@example.com')];
    db().run('INSERT INTO shop_mails(order_id, kind, attempts, error, created_at) VALUES(?,?,?,?,?)', unsent.id, 'buyer', 6, 'The mailbox does not exist.', new Date().toISOString());
    db().run("UPDATE orders SET status='review' WHERE id=?", odd.id);
    const all = await list();
    expect(all.counts).toEqual({ all: 3, look: 2, unfinished: 0, paid: 2, review: 1 });
    expect(all.orders.map((x: any) => [x.id, x.look])).toEqual([[odd.id, true], [unsent.id, true], [fine.id, false]]);
    expect((await list({ look: true })).orders.map((x: any) => x.id)).toEqual([odd.id, unsent.id]);
    expect((await list({ look: false })).orders.map((x: any) => x.id)).toEqual([fine.id]);
    // The numbers beside the filters stay when one of them is chosen, and follow a search.
    expect((await list({ status: 'review' })).counts).toEqual(all.counts);
    expect((await list({ q: 'b@' })).counts).toEqual({ all: 1, look: 1, unfinished: 0, paid: 1 });
    expect((await env.ok('orders.get', { id: unsent.id })).look).toBe(true);
  });
});

describe('orders.export', () => {
  it('gives the orders that match, with decimals, and no cell that a spreadsheet would run, and says which one is a test', async () => {
    await shop();
    await released(env.ok, 'guide');
    await withoutPractice(env, () => add(BUYER, { note: '=HYPERLINK("https://example.com")' }));
    const { id } = await add('second@example.com', { note: 'paid by bank' });
    await env.ok('orders.refund', { id, amount: 4900, currency: 'USD' });
    const { csv, rows, filename, columns } = await env.ok('orders.export');
    const [head, first, second] = csv.trim().split('\r\n');
    expect([rows, head]).toEqual([2, columns.join(',')]);
    expect(filename).toMatch(/^demo-orders-\d{4}-\d\d-\d\d\.csv$/);
    expect(first).toMatch(/^1,.*,paid,no,guide,new,jo\.buyer@example\.com,en,49\.00,USD,,,/);
    expect(first).toContain(`"'=HYPERLINK(""https://example.com"")"`);
    expect(second).toMatch(/,refunded,yes,guide,new,second@example\.com,en,49\.00,USD,49\.00,/);
    expect((await env.ok('orders.export', { status: 'refunded' })).rows).toBe(1);
  });

  it('needs the right "content", like the list', async () => {
    await shop();
    const as = (scope: 'read' | 'content'): Actor => ({ id: 'per_kim', name: 'Kim', scopes: [scope], site: 'demo', via: 'http' });
    expect((await env.run('orders.export', {}, as('content'))).ok).toBe(true);
    expect((await env.run('orders.export', {}, as('read'))).error.code).toBe('forbidden');
  });
});
