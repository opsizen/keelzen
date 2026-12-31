// A website that sells, for the tests of the screens: the server itself with a practice PayPal, and a buyer who pays there.
import http from 'node:http';
import { start, type Env } from './server';

const [practice] = Object.values(import.meta.glob<{ startPractice: () => Promise<any> }>('../../scripts/paypal-practice.mjs'));
export const BUYER = 'jo.buyer@example.com';

/** Asks the practice PayPal past the fetch of the window, which keeps to the rules of a browser for other origins and which each screen replaces. */
const ask = (url: string, { method = 'GET', headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: string } = {}) => new Promise((resolve, reject) => {
  http.request(url, { method, headers }, (res) => {
    const parts: Uint8Array[] = [];
    res.on('data', (part) => parts.push(part)).on('end', () => resolve({ ok: res.statusCode! < 300, status: res.statusCode, url, headers: res.headers, body: new Uint8Array(Buffer.concat(parts)) }));
  }).on('error', reject).end(body);
});

export interface Shop { env: Env; paypal: any; begin: (email?: string, code?: string) => Promise<{ id: string; pay: () => Promise<void>; theirs: any }>; buy: (email?: string, code?: string) => Promise<string>; close: () => Promise<void> }
/** `ready`: the product is on sale, and its price is on the home page. `published`: the website is, with all of that. */
export async function shop({ ready = true, published = true, locales }: { ready?: boolean; published?: boolean; locales?: string[] } = {}): Promise<Shop> {
  const paypal = await (await practice!()).startPractice(), env = await start({ paypal: paypal.url, locales });
  (env.platform as any).ports.practice.safeFetch = ask;
  await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900 });
  if (ready) {
    await version(env, '1.0', true);
    await env.ok('products.set', { id: 'guide', onSale: true });
    await env.ok('sections.create', { page: 'home', html: `<section class="kz-section"><div class="kz-container">${(await env.ok('products.get', { id: 'guide' })).slot}</div></section>` });
  }
  if (published) await env.ok('publish', {});
  let visitor = 0;
  /**
   * A visitor of the website goes as far as PayPal and has not paid; `pay` pays there and comes back. `theirs`: the order as PayPal has it. `code`: a discount code, as its link brings it. When it leaves
   * nothing to pay, PayPal is not asked, and the order is there at once.
   */
  const begin = async (email = BUYER, code?: string) => {
    const ip = `198.51.100.${++visitor % 250}`;
    // The Request of happy-dom takes no host, as in a browser; it is set afterwards.
    const visit = (path: string, body?: URLSearchParams): Promise<Response> => {
      const req = new Request(`http://demo.test${path}`, body && { method: 'POST', body: body.toString() });
      for (const [k, v] of [['host', 'demo.test'], ['x-test-ip', ip], ...(body ? [['content-type', 'application/x-www-form-urlencoded']] : [])]) req.headers.set(k!, v!);
      return (env as any).app.request(req);
    };
    const html = await (await visit(`/_kz/shop/checkout?product=guide&lang=en${code ? `&code=${code}` : ''}`)).text(), fields = Object.fromEntries([...html.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
    const r = await visit('/_kz/shop/checkout', new URLSearchParams({ ...fields, email, ...(code ? { code } : {}) }));
    if (r.status !== 303) throw new Error(`the checkout answers ${r.status}`);
    const to = r.headers.get('location')!;
    if (to.startsWith('/')) return { id: (await env.ok('orders.list', { limit: 1 })).orders[0].id as string, pay: async () => {}, theirs: undefined };
    const theirs = paypal.orders.get(new URL(to).searchParams.get('token'));
    return { id: theirs.purchase_units[0].custom_id as string, theirs, pay: async () => { const back = new URL(paypal.choose(theirs, 'pay')); await visit(back.pathname + back.search); } };
  };
  /** Pays too; the answer is the id of the order. */
  const buy = async (email?: string, code?: string) => { const { id, pay } = await begin(email, code); await pay(); return id; };
  return { env, paypal, begin, buy, close: async () => { env.close(); await paypal.stop(); } };
}
/** One with a small file. */
export async function version(env: Env, name: string, release = false): Promise<void> {
  await env.ok('products.versions.upload', { product: 'guide', version: name, file: 'guide.txt', index: 0, data: btoa(`file ${name}`), done: true });
  if (release) await env.ok('products.versions.release', { product: 'guide', version: name, notify: false });
}
