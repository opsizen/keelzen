// What a buyer gets: the versions of a product and their files, how a file comes in, the private link, and the emails. Against the practice PayPal (scripts/paypal-practice.mjs);
// how an order gets paid is in shop.test.ts, and the same in the Workers runtime in workers-shop.test.ts.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNodePlatform } from '../src/adapters/node/platform.js';
import { withCompression } from '../src/adapters/node/compress.js';
import { hostMail } from '../src/adapters/workers/email.js';
import { sha256Add, sha256Hex, sha256Of } from '../src/core/sha256.js';
import { addMonths, orderKey, versionsFor } from '../src/core/shop-link.js';
import { orderOf } from '../src/core/shop.js';
import { exportSite } from '../src/export/static.js';
import { listen } from './browser.js';
import { makeEnv, run, type Env } from './helpers.js';

const { startPractice } = await import(new URL('../scripts/paypal-practice.mjs', import.meta.url).href);
const root = path.resolve(import.meta.dirname, '..');
const MB = 1024 * 1024, PART = 4 * MB, MINUTE = 60_000, HOUR = 60 * MINUTE, BUYER = 'jo.buyer@example.com', V1 = { product: 'guide', version: '1.0.0' };
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

let env: Env, paypal: any, clock: { now: Date }, logged: [string, any][];
const cleaners: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleaners.splice(0).reverse()) await c(); env?.close(); await paypal?.stop(); paypal = undefined; });

/** A published site with a product that nobody can buy yet. */
async function site(o: { locales?: string[]; product?: object; paypal?: boolean } = {}) {
  clock = { now: new Date('2027-01-31T09:00:00Z') };
  paypal = await startPractice();
  env = await makeEnv({ now: () => clock.now, paypal: o.paypal === false ? undefined : paypal.url, locales: o.locales });
  logged = [];
  vi.spyOn(env.platform, 'log').mockImplementation((_, said, about) => { logged.push([said, about]); });
  await env.ok('site.update', { patch: { business: { legalName: 'Demo Salon Ltd', email: 'hello@demo.test', address: { street: '1 Main Street', locality: 'Springfield', region: 'IL', postalCode: '62701', country: 'US' } } } });
  await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900, ...o.product });
  await env.ok('sections.create', { page: 'home', id: 'buy', html: '<section class="kz-section"><div class="kz-container"><kz-slot name="product" of="guide"></kz-slot><kz-slot name="product" of="guide" show="versions"></kz-slot></div></section>' });
  await env.ok('publish', {});
}
/** In parts like those of the script, and released. */
async function upload(bytes: Uint8Array, o: { version?: string; file?: string; release?: boolean; part?: number } = {}) {
  const at = { product: 'guide', version: o.version ?? '1.0.0', file: o.file ?? 'guide.zip' }, part = o.part ?? PART;
  let r: any;
  for (let i = 0; i * part < bytes.length; i++) r = await env.ok('products.versions.upload', { ...at, index: i, data: b64(bytes.subarray(i * part, (i + 1) * part)), done: (i + 1) * part >= bytes.length });
  if (o.release !== false) await env.ok('products.versions.release', { product: at.product, version: at.version, notify: false });
  return r;
}
async function onSale(bytes: Uint8Array = Buffer.from('the file of the guide')) { await upload(bytes); await env.ok('products.set', { id: 'guide', onSale: true }); }

/** From the form to the order at PayPal, which is the answer. */
let ip = 0;
async function toPayPal(lang = 'en', email = BUYER, host = 'demo.test') {
  const form = await (await env.get(`/_kz/shop/checkout?product=guide&lang=${lang}`, host)).text(), fields = Object.fromEntries([...form.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
  const r = await env.app.request('/_kz/shop/checkout', { method: 'POST', headers: { host, 'content-type': 'application/x-www-form-urlencoded', 'x-test-ip': `198.51.100.${++ip % 250}` }, body: new URLSearchParams({ ...fields, email }).toString() });
  expect(r.status, await r.clone().text()).toBe(303);
  return paypal.orders.get(new URL(r.headers.get('location')!).searchParams.get('token'));
}
/** Buys the guide; `at` is the private address, to which the buyer is led. */
async function buy(lang = 'en', email = BUYER): Promise<{ id: string; at: string; home: string }> {
  const theirs = await toPayPal(lang, email), home = paypal.choose(theirs, 'pay'), u = new URL(home), r = await env.get(u.pathname + u.search);
  expect([r.status, r.headers.get('cache-control')]).toEqual([303, 'no-store']);
  return { id: theirs.purchase_units[0].custom_id, at: r.headers.get('location')!, home: u.pathname + u.search };
}
const order = (id: string) => env.ok('orders.get', { id });
const page = async (at: string) => { const r = await env.get(at); return { status: r.status, headers: r.headers, html: await r.text() }; };
const downloads = (html: string) => [...html.matchAll(/href="(\/_kz\/shop\/o\/[^"]+\/[^"]+\/[^"]+)"/g)].map((m) => m[1]!);
const bytesAt = async (at: string, headers = {}) => { const r = await env.get(at, 'demo.test', headers); return { status: r.status, headers: r.headers, bytes: new Uint8Array(await r.arrayBuffer()) }; };
const stored = () => env.platform.ports.blob.list('sites/demo/products/');
const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (await ok()) return; throw new Error(`timed out waiting: ${what}`); };
const sent = (kind: string) => logged.filter(([said]) => said === `email about an order to the ${kind} (log provider)`).map(([, about]) => about);

describe('SHA-256 from part to part', () => {
  it('is that of the whole, wherever it is cut, and can be read in between', () => {
    const all = crypto.randomBytes(1000);
    for (const cuts of [[], [0], [1], [63], [64], [65], [55, 56], [1, 2, 3, 63, 64, 127, 128, 129], [500, 500, 999]]) {
      let state = '', at = 0;
      for (const to of [...cuts, all.length]) { state = sha256Add(state, all.subarray(at, to)); at = to; expect(sha256Of(state), `${cuts} to ${to}`).toBe(sha(all.subarray(0, to))); }
    }
    expect([sha256Of(''), sha256Hex(all)]).toEqual([sha(new Uint8Array()), sha(all)]);
  });
});

describe('a file', () => {
  it('of more than 100 MB comes in parts and goes out as the same bytes, whole and in ranges, and nothing holds more than a part of it', async () => {
    await site();
    const { blob } = env.platform.ports, sizes = { put: 0, get: 0, gets: 0 }, put = blob.put.bind(blob), get = blob.get.bind(blob);
    blob.put = async (key, body, o) => { if (key.includes('/products/')) sizes.put = Math.max(sizes.put, body.length); return put(key, body, o); };
    blob.get = async (key, range) => { const r = await get(key, range); if (key.includes('/products/')) { sizes.get = Math.max(sizes.get, r?.body.length ?? 0); sizes.gets++; } return r; };
    const file = crypto.randomBytes(101 * MB + 77);
    const up = await upload(file);
    expect(up).toMatchObject({ file: 'guide.zip', size: file.length, sha256: sha(file), done: true });
    expect([sizes.put, sizes.gets, (await stored()).length]).toEqual([PART, 0, 26]);
    await env.ok('products.set', { id: 'guide', onSale: true });

    const [at] = downloads((await page((await buy()).at)).html), whole = await env.get(at!), hash = crypto.createHash('sha256'), reader = whole.body!.getReader();
    let n = 0;
    for (let first = true; ; first = false) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      n += value.length;
      if (first) expect(sizes.gets).toBeLessThan(4); // it is read as it is taken
    }
    expect([whole.status, whole.headers.get('content-length'), n, hash.digest('hex')]).toEqual([200, String(file.length), file.length, sha(file)]);
    expect(sizes.get).toBeLessThanOrEqual(MB);
    for (const [range, from, to] of [['bytes=0-0', 0, 1], [`bytes=${PART - 3}-${PART + 3}`, PART - 3, PART + 4], [`bytes=${3 * MB}-${9 * MB}`, 3 * MB, 9 * MB + 1], ['bytes=-50', file.length - 50, file.length], [`bytes=${100 * MB}-`, 100 * MB, file.length]] as const) {
      const r = await bytesAt(at!, { range });
      expect([r.status, r.headers.get('content-range'), r.bytes.length], range).toEqual([206, `bytes ${from}-${to - 1}/${file.length}`, to - from]);
      expect(Buffer.from(r.bytes).equals(file.subarray(from, to)), range).toBe(true);
    }
  }, 180_000);

  it('goes out as an attachment that nothing caches, compresses or shows, and a range of an older file is answered with the whole one', async () => {
    await site();
    const text = Buffer.from('<script>alert(1)</script>'.repeat(200));
    await upload(text, { file: 'Räder & "x".html'.replace(/"/g, ''), release: false });
    await env.ok('products.versions.release', { ...V1, notify: false });
    await env.ok('products.set', { id: 'guide', onSale: true });
    const { id, at: own } = await buy(), [at] = downloads((await page(own)).html);
    const r = await withCompression(env.app.fetch as any)(new Request(`http://demo.test${at}`, { headers: { host: 'demo.test', 'accept-encoding': 'gzip, br' } }));
    expect(Object.fromEntries(['content-type', 'content-disposition', 'cache-control', 'x-content-type-options', 'x-robots-tag', 'referrer-policy', 'accept-ranges', 'content-length', 'content-encoding'].map((k) => [k, r.headers.get(k)]))).toEqual({
      'content-type': 'application/octet-stream', 'content-disposition': "attachment; filename=\"R_der & x.html\"; filename*=UTF-8''R%C3%A4der%20%26%20x.html", 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer', 'accept-ranges': 'bytes', 'content-length': String(text.length), 'content-encoding': null,
    });
    expect(Buffer.from(await r.arrayBuffer()).equals(text)).toBe(true);
    const etag = r.headers.get('etag')!;
    expect(etag).toBe(`"${sha(text)}"`);
    expect((await bytesAt(at!, { range: 'bytes=5-9', 'if-range': etag })).status).toBe(206);
    expect((await bytesAt(at!, { range: 'bytes=5-9', 'if-range': '"older"' })).bytes.length).toBe(text.length);
    const none = await bytesAt(at!, { range: `bytes=${text.length}-` });
    expect([none.status, none.headers.get('content-range')]).toEqual([416, `bytes */${text.length}`]);

    // Whole twice, once with a wrong If-Range; the ranges that go on, and a HEAD, are no download.
    const before = (await order(id)).downloads.count;
    clock.now = new Date(clock.now.getTime() + HOUR);
    await bytesAt(at!, { range: 'bytes=10-' });
    const head = await env.app.request(at!, { method: 'HEAD', headers: { host: 'demo.test' } });
    expect([head.status, head.headers.get('content-length'), (await head.arrayBuffer()).byteLength]).toEqual([200, String(text.length), 0]);
    expect((await order(id)).downloads.count).toBe(before);
    await bytesAt(at!, { range: 'bytes=0-' });
    expect((await order(id)).downloads).toEqual({ count: before + 1, last: clock.now.toISOString() });
    expect(before).toBe(2);
  });

  it('is uploaded in order: the answer names the next part, one that is sent again changes nothing, and a break goes on where it was', async () => {
    await site();
    const at = { ...V1, file: 'guide.zip' }, file = crypto.randomBytes(3000), part = (i: number) => ({ ...at, index: i, data: b64(file.subarray(i * 1000, (i + 1) * 1000)) });
    expect(await env.ok('products.versions.upload', at)).toEqual({ ...at, done: false, next: 0, received: 0, sha256: null });
    expect((await env.run('products.versions.upload', part(1))).error).toMatchObject({ code: 'upload_not_found', data: { next: 0 } });
    await env.ok('products.versions.upload', part(0));
    expect(await env.ok('products.versions.upload', part(1))).toMatchObject({ next: 2, received: 2000, sha256: sha(file.subarray(0, 2000)) });
    expect(await env.ok('products.versions.upload', part(1))).toMatchObject({ next: 2, received: 2000 });
    expect((await env.run('products.versions.upload', { ...part(1), data: b64(file.subarray(0, 1000)) })).error).toMatchObject({ code: 'wrong_part', data: { next: 2 } });
    expect((await env.run('products.versions.upload', { ...part(2), index: 3 })).error).toMatchObject({ code: 'wrong_part', data: { next: 2 } });
    expect((await env.run('products.versions.release', { ...V1, notify: false })).error.code).toBe('upload_unfinished');
    expect((await env.run('products.versions.upload', { ...part(2), done: true, sha256: '0'.repeat(64) })).error).toMatchObject({ code: 'checksum_mismatch', data: { next: 0 } });
    const whole = { ...at, done: true, size: 3000, sha256: sha(file) };
    expect(await env.ok('products.versions.upload', { ...part(2), done: true, sha256: sha(file) })).toEqual(whole);
    // The answer got lost: asked again, sent again.
    expect(await env.ok('products.versions.upload', { ...part(2), done: true, sha256: sha(file) })).toEqual(whole);
    expect(await env.ok('products.versions.upload', at)).toEqual(whole);
    // Another one in its place, which counts when it is complete.
    await env.ok('products.versions.upload', { ...at, index: 0, data: b64(Buffer.from('new')) });
    expect((await env.ok('products.versions.list', { product: 'guide' })).versions[0]).toMatchObject({ files: [{ size: 3000 }], uploads: [{ received: 3, next: 1 }] });
    await env.ok('products.versions.upload', { ...at, done: true });
    expect([(await env.ok('products.versions.list', { product: 'guide' })).size, (await stored()).length]).toEqual([3, 1]);
  });

  it('refuses what no file can be, and more than five of them', async () => {
    await site();
    const send = (o: object) => env.run('products.versions.upload', { ...V1, file: 'a.zip', index: 0, data: 'QQ==', done: true, ...o });
    for (const file of ['../a', 'a/b', 'a\\b', '.', '.htaccess', 'a:b', 'a\nb', 'a\u202egpj.exe', ' a', '']) expect((await send({ file })).error?.code, JSON.stringify(file)).toBe('invalid_input');
    for (const version of ['', '1 0', '../1', '1/2']) expect((await send({ version })).error?.code, version).toBe('invalid_input');
    expect((await send({ data: '' })).error.code).toBe('empty_file');
    expect((await send({ data: 'no base64!' })).error.code).toBe('invalid_base64');
    expect((await send({ data: b64(new Uint8Array(PART + 1)) })).error.code).toBe('part_too_large');
    expect((await env.ok('products.versions.list', { product: 'guide' })).versions).toEqual([]);
    for (let i = 0; i < 5; i++) expect((await send({ file: `${i}.zip` })).ok).toBe(true);
    expect((await send({ file: '5.zip' })).error.code).toBe('too_many_files');
    // 500 MB: the next byte is refused.
    await env.ok('products.versions.upload', { ...V1, version: '2', file: 'big.zip', index: 0, data: 'QQ==' });
    env.platform.site('demo').db.run('UPDATE product_files SET size=? WHERE sha IS NULL', 500 * MB);
    expect((await env.run('products.versions.upload', { ...V1, version: '2', file: 'big.zip', index: 1, data: 'QQ==' })).error.code).toBe('too_large');
  });

  it('that nobody goes on with is gone after 24 hours, and a deleted version or product frees its storage', async () => {
    await site();
    const half = { ...V1, version: '2.0.0', file: 'half.zip' };
    await env.ok('products.versions.upload', { ...half, index: 0, data: 'QQ==' });
    clock.now = new Date(clock.now.getTime() + 23 * HOUR);
    await env.ok('products.versions.upload', { ...half, index: 1, data: 'QQ==' });
    clock.now = new Date(clock.now.getTime() + 23 * HOUR);
    await env.platform.shop.tick();
    expect((await stored()).length).toBe(2);
    clock.now = new Date(clock.now.getTime() + HOUR + 1);
    expect(await env.ok('products.versions.upload', half)).toMatchObject({ next: 0, received: 0 });
    await env.platform.shop.tick();
    expect([await stored(), env.platform.site('demo').db.all('SELECT id FROM product_files')]).toEqual([[], []]);

    await onSale();
    // Buyers would pay for nothing.
    for (const name of ['withdraw', 'delete']) expect((await env.run(`products.versions.${name}`, V1)).error.code).toBe('version_needed');
    await upload(Buffer.from('two'), { version: '2.0.0' });
    expect(await env.ok('products.versions.delete', V1)).toEqual({ deleted: '1.0.0', freed: 21 });
    expect((await stored()).length).toBe(1);
    expect((await env.run('products.versions.upload', { ...V1, version: '2.0.0', file: 'x', index: 0, data: 'QQ==' })).error.code).toBe('version_released');
    expect((await env.run('products.versions.set', { ...V1, version: '2.0.0', removeFiles: ['guide.zip'] })).error.code).toBe('version_released');
    await env.ok('products.delete', { id: 'guide' });
    await until('the storage of the product is free', async () => !(await stored()).length);
  });
});

describe('a file from an address', () => {
  /** A host of files, as the port for requests sees it. */
  function host(file: Uint8Array, o: { ranges?: boolean; etag?: string } = {}) {
    const self = { file, etag: o.etag ?? '"1"', asked: [] as string[], fail: 0 };
    (env.platform.ports as any).fetcher = { safeFetch: async (url: string, q: any) => {
      self.asked.push(q.headers.range);
      if (self.fail && !--self.fail) return { ok: false, status: 502, url, headers: {}, body: new Uint8Array() };
      const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(q.headers.range)!.map(Number), body = o.ranges === false ? self.file : self.file.subarray(from, to! + 1);
      if (body.length > q.maxBytes) throw Object.assign(new (await import('../src/core/errors.js')).KzError('too_large', 'too large', 'smaller'));
      return o.ranges === false ? { ok: true, status: 200, url, headers: {}, body } : { ok: true, status: 206, url, headers: { etag: self.etag, 'content-range': `bytes ${from}-${from! + body.length - 1}/${self.file.length}` }, body };
    } };
    return self;
  }
  const from = { ...V1, url: 'https://files.example.com/builds/guide-1.0.0.zip' };

  it('comes in ranges, some per call, goes on after an error, and begins again when it changed there', async () => {
    await site();
    const h = host(crypto.randomBytes(41 * MB));
    const first = await env.ok('products.versions.fetch', from);
    expect(first).toEqual({ ...V1, file: 'guide-1.0.0.zip', done: false, received: 32 * MB, size: 41 * MB, next: { cmd: 'products.versions.fetch', input: from } });
    h.fail = 2;
    expect((await env.run('products.versions.fetch', from)).error).toMatchObject({ code: 'fetch_failed', field: 'url' });
    h.asked.length = 0;
    expect(await env.ok('products.versions.fetch', from)).toEqual({ ...V1, file: 'guide-1.0.0.zip', done: true, size: 41 * MB, sha256: sha(h.file) });
    expect(h.asked[0]).toBe(`bytes=${36 * MB}-${40 * MB - 1}`);

    const again = { ...from, version: '2.0.0' };
    await env.ok('products.versions.fetch', again);
    [h.file, h.etag] = [crypto.randomBytes(20 * MB), '"2"'];
    expect(await env.ok('products.versions.fetch', again)).toMatchObject({ done: true, sha256: sha(h.file) });
    expect((await stored()).length).toBe(11 + 5);
  }, 60_000);

  it('that knows no ranges works up to 15 MB, and what to do above that is said', async () => {
    await site();
    const h = host(crypto.randomBytes(15 * MB), { ranges: false });
    expect(await env.ok('products.versions.fetch', from)).toMatchObject({ done: true, size: 15 * MB, sha256: sha(h.file) });
    h.file = new Uint8Array(15 * MB + 1);
    expect((await env.run('products.versions.fetch', { ...from, version: '2' })).error).toMatchObject({ code: 'no_ranges', fix: expect.stringContaining('product:upload') });
    expect((await env.run('products.versions.fetch', { ...from, url: 'http://files.example.com/a.zip' })).error.code).toBe('url_not_https');
  });

  it('is never one of a private network', async () => {
    await site();
    for (const url of ['https://127.0.0.1/a.zip', 'https://10.0.0.1/a.zip', 'https://localhost/a.zip']) expect((await env.run('products.versions.fetch', { ...from, url })).error.code, url).toBe('url_forbidden');
  });
});

describe('the script product:upload', () => {
  it('stores a file on a running server, and goes on after it was stopped in the middle', async () => {
    await site();
    const s = await listen(env), dir = fs.mkdtempSync(path.join(env.dir, 'files-')), at = path.join(dir, 'guide 1.zip'), file = crypto.randomBytes(30 * MB + 5);
    cleaners.push(s.stop);
    fs.writeFileSync(at, file);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts['product:upload']).toBe('node scripts/product-upload.mjs');
    const args = ['scripts/product-upload.mjs', at, '--to', s.url, '--product', 'guide', '--version', '1.0.0'], vars = { ...process.env, KEELZEN_TOKEN: env.token(['publish']) };
    const child = spawn(process.execPath, args, { cwd: root, env: vars, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    await new Promise<void>((done) => {
      child.stdout.setEncoding('utf8').on('data', (d) => { out += d; if (/8\.0 MB of 30\.0 MB sent/.test(out)) child.kill('SIGKILL'); });
      child.once('close', () => done());
    });
    const { versions: [half] } = await env.ok('products.versions.list', { product: 'guide' });
    expect(half.files).toEqual([]);
    expect(half.uploads[0].next).toBeGreaterThanOrEqual(2);
    expect(half.uploads[0].next).toBeLessThan(8);

    const second = await run(process.execPath, args, root, vars);
    expect([second.status, second.stderr]).toEqual([0, '']);
    expect(second.stdout).toMatch(/^Going on after \d+\.0 MB of 30\.0 MB/);
    expect(second.stdout).toContain(sha(file));
    expect((await env.ok('products.versions.list', { product: 'guide' })).versions[0]).toMatchObject({ files: [{ file: 'guide 1.zip', size: file.length, sha256: sha(file) }], uploads: [] });
    expect((await run(process.execPath, args, root, vars)).stdout).toContain('already there');

    // Another file under the same name is no continuation of the one that was begun.
    await env.ok('products.versions.upload', { ...V1, version: '2.0.0', file: 'guide 1.zip', index: 0, data: b64(Buffer.from('other')) });
    const other = await run(process.execPath, [...args.slice(0, -1), '2.0.0'], root, vars);
    expect([other.status, /begins again/.test(other.stdout)]).toEqual([0, true]);
    expect((await env.ok('products.versions.list', { product: 'guide' })).versions.map((v: any) => v.files[0].sha256)).toEqual([sha(file), sha(file)]);
  }, 60_000);

  it('says what is wrong, and sends the key nowhere without https', async () => {
    await site();
    const s = await listen(env), at = path.join(env.dir, 'a.zip');
    cleaners.push(s.stop);
    fs.writeFileSync(at, 'x');
    const call = async (o: { to?: string; token?: string; file?: string }) => { const r = await run(process.execPath, ['scripts/product-upload.mjs', o.file ?? at, '--to', o.to ?? s.url, '--product', 'guide', '--version', '1.0.0'], root, { ...process.env, KEELZEN_TOKEN: o.token ?? 'kz_wrong' }); return [r.status, r.stderr]; };
    const [a, b, c, d, usage] = await Promise.all([call({ to: 'http://www.example.com' }), call({}), call({ token: '' }), call({ file: path.join(env.dir, 'none.zip') }), run(process.execPath, ['scripts/product-upload.mjs'], root)]);
    expect(a).toEqual([1, expect.stringContaining('has no https')]);
    expect(b).toEqual([1, expect.stringContaining('does not know the key')]);
    expect(c).toEqual([1, expect.stringContaining('set KEELZEN_TOKEN')]);
    expect(d).toEqual([1, expect.stringContaining('cannot be read')]);
    expect([usage.status, usage.stderr]).toEqual([2, expect.stringContaining('Usage: npm run product:upload')]);
  }, 60_000);
});

describe('the private link', () => {
  it('shows receipt and downloads of its order, in the language of the purchase, and opening it changes nothing', async () => {
    await site({ locales: ['en', 'de'], product: { name: { en: 'Repair guide', de: 'Reparaturanleitung' }, updateMonths: 1 } });
    await onSale();
    await env.ok('products.versions.set', { ...V1, notes: { en: 'First one.\n\n- With <b>pictures</b>', de: 'Die erste.' } });
    const { id, at } = await buy(), before = JSON.stringify(await order(id)), p = await page(at);
    expect([p.status, ...['cache-control', 'x-robots-tag', 'referrer-policy'].map((k) => p.headers.get(k))]).toEqual([200, 'no-store', 'noindex, nofollow', 'no-referrer']);
    for (const part of ['Paid. Thank you!', 'We have received $49 for Repair guide.', '<dt>Order number</dt><dd>1</dd>', '<dt>Date</dt><dd>January 31, 2027</dd>', '<dt>Amount</dt><dd>$49</dd>', 'Demo Salon Ltd, 1 Main Street, Springfield, IL 62701, US',
      '<dt>New versions included until</dt><dd>February 28, 2027</dd>', 'Version 1.0.0', '<p>First one.</p><ul><li>With &lt;b&gt;pictures&lt;/b&gt;</li></ul>', 'guide.zip', '21 byte', sha(Buffer.from('the file of the guide')), 'Test: no real money']) expect(p.html).toContain(part);
    expect(p.html).not.toContain('<script');
    expect(JSON.stringify(await order(id))).toBe(before);

    const german = await buy('de'), g = await page(german.at);
    for (const part of ['<html lang="de"', 'Reparaturanleitung', 'Die erste.', '28. Februar 2027', 'Ihr Download']) expect(g.html).toContain(part);
    await until('the emails went out', () => sent('buyer').length === 2);
    expect(sent('buyer').find((m) => m.text.includes(german.at))).toMatchObject({ to: BUYER, subject: 'Ihr Download: Reparaturanleitung | Demo Salon' });
  });

  it('is the only way to a byte: no other key, no unpaid order, no media address and no static copy has the file', async () => {
    await site();
    const secret = 'THE-BYTES-OF-THE-GUIDE';
    await onSale(Buffer.from(secret));
    const a = await buy(), b = await buy('en', 'b@example.com'), file = '/1.0.0/guide.zip', key = a.at.split('/').at(-1)!, [id, link, sign] = key.split('.') as [string, string, string];
    const unpaid = await toPayPal('en', 'c@example.com'), db = env.platform.site('demo').db, open = orderOf(env.platform.site('demo'), unpaid.purchase_units[0].custom_id)!;
    const no = async (at: string, headers = {}) => { const r = await env.get(at, 'demo.test', headers), text = await r.text(); expect([at, r.status, text.includes(secret)]).toEqual([at, 404, false]); return text; };
    expect(new TextDecoder().decode((await bytesAt(a.at + file)).bytes)).toBe(secret);

    // One character changed, at every place of the key.
    const other = (c: string) => (c === '1' ? '2' : c === '.' ? '-' : '1');
    for (let i = 0; i < key.length; i++) await no(`/_kz/shop/o/${key.slice(0, i)}${other(key[i]!)}${key.slice(i + 1)}${file}`);
    const keyB = b.at.split('/').at(-1)!, idB = keyB.split('.')[0]!;
    for (const wrong of ['', 'x', id, `${id}.${link}`, `${id}.${link}.`, `${idB}.${link}.${sign}`, `${id}.0${link}.${sign}`, `${id}.${Number(link) + 1}.${sign}`, `${key}0`, key.toUpperCase()]) { await no(`/_kz/shop/o/${wrong}${file}`); await no(`/_kz/shop/o/${wrong}`); }
    // An unpaid order, with a key that is right for it: it shows how the order stands, and no file.
    const openAt = `/_kz/shop/o/${orderKey(env.platform.site('demo'), open)}`;
    expect((await page(openAt)).html).toContain('Not paid yet');
    expect((await page(openAt)).html).not.toContain('guide.zip');
    await no(openAt + file);
    await no(openAt + file, { range: 'bytes=0-3' });
    for (const status of ['open', 'pending', 'refused', 'launch_over', 'expired', 'review']) { db.run('UPDATE orders SET status=? WHERE id=?', status, idB); await no(b.at + file); }
    // Other versions and files of the right order.
    for (const wrong of ['/1.0.1/guide.zip', '/1.0.0/other.zip', '/1.0.0/..%2Fguide.zip', '/1.0.0/']) await no(a.at + wrong);

    // The parts as they lie in the storage, and the file by its name.
    const [part] = await stored();
    for (const at of ['/media/guide.zip', `/media/${part}`, '/media/products/guide.zip', `/${part}`, `/_kz/${part}`, `/media/..%2F..%2F${part}`]) { const r = await env.get(at); expect([at, r.status === 200, (await r.text()).includes(secret)]).toEqual([at, false, false]); }
    const copy: string[] = [];
    await exportSite(env.platform, 'demo', async (name, body) => { copy.push(name, typeof body === 'string' ? body : Buffer.from(body).toString('latin1')); }, { origin: 'https://www.example.com' });
    expect(copy.join('\n')).not.toContain(secret);
    expect(copy.join('\n')).not.toContain('guide.zip');
    expect(copy.join('\n')).toContain('Version 1.0.0');

    // Replaced: the old one is over, everywhere.
    expect((await env.ok('orders.resend', { id, newLink: true })).emails.buyer.status).toBe('sent');
    await no(a.at + file);
    await no(a.at);
    const now = /http:\/\/demo\.test(\/_kz\/shop\/o\/\S+)/.exec(sent('buyer').at(-1).text)![1]!;
    expect((await bytesAt(now + file)).status).toBe(200);
    // Whoever has an old link knows the order, but gets no new link for it at the address to which PayPal leads back.
    for (const at of [a.home, `/_kz/shop/return?order=${id}`]) { const r = await env.get(at); expect([r.status, (await r.text()).includes('/_kz/shop/o/')]).toEqual([200, false]); }
  });

  it('is not given to somebody who only knows the id of an order, and is in no log and no answer', async () => {
    await site();
    await onSale();
    const { id, at } = await buy(), key = at.split('/').at(-1)!;
    for (const proof of ['', '&proof=', `&proof=${'0'.repeat(64)}`, `&proof=${key.split('.')[2]}`]) {
      const r = await env.get(`/_kz/shop/return?order=${id}${proof}`), html = await r.text();
      expect([r.status, html.includes('/_kz/shop/o/'), html.includes('comes by email')], proof).toEqual([200, false, true]);
    }
    expect(JSON.stringify([await order(id), await env.ok('orders.list'), await env.ok('orders.resend', { id })])).not.toContain(key);
    logged.length = 0;
    const { shop } = env.platform, now = env.platform.now;
    env.platform.now = () => { throw new Error('out of order'); };
    expect((await env.get(`${at}/1.0.0/guide.zip`)).status).toBeGreaterThanOrEqual(200);
    env.platform.now = now;
    vi.spyOn(shop, 'open').mockImplementation(() => { throw new Error('out of order'); });
    (env.platform.site('demo') as any).db.run('UPDATE product_versions SET notes=?', '{');
    expect((await env.get(at)).status).toBe(500);
    expect(JSON.stringify(logged)).toContain('/_kz/shop/o/[redacted]');
    expect(JSON.stringify(logged)).not.toContain(key.split('.')[2]);
  });

  it('has the versions that were released until the updates of the order end, by the calendar, and no draft or withdrawn one', async () => {
    expect([addMonths('2027-01-31T09:00:00.000Z', 1), addMonths('2028-01-31T09:00:00.000Z', 1), addMonths('2027-08-31T00:00:00.000Z', 6), addMonths('2027-03-15T23:59:59.999Z', 12), addMonths('2027-11-30T10:00:00.000Z', 3)])
      .toEqual(['2027-02-28T09:00:00.000Z', '2028-02-29T09:00:00.000Z', '2028-02-29T00:00:00.000Z', '2028-03-15T23:59:59.999Z', '2028-02-29T10:00:00.000Z']);
    await site({ product: { updateMonths: 1 } });
    await onSale();
    const { id, at } = await buy(), has = () => versionsFor(env.platform.site('demo'), orderOf(env.platform.site('demo'), id)!).map((v) => v.label);
    expect((await order(id)).updatesUntil).toBe('2027-02-28T09:00:00.000Z');
    // A later change of the product is for later buyers.
    await env.ok('products.set', { id: 'guide', updateMonths: 24 });
    await upload(Buffer.from('two'), { version: '2.0.0', release: false });
    expect(has()).toEqual(['1.0.0']);
    clock.now = new Date('2027-02-28T09:00:00.000Z');
    await env.ok('products.versions.release', { product: 'guide', version: '2.0.0', notify: false });
    clock.now = new Date('2027-02-28T09:00:00.001Z');
    await upload(Buffer.from('three'), { version: '3.0.0' });
    expect(has()).toEqual(['2.0.0', '1.0.0']);
    expect((await env.get(`${at}/3.0.0/guide.zip`)).status).toBe(404);
    expect((await env.get(`${at}/2.0.0/guide.zip`)).status).toBe(200);
    await env.ok('products.versions.withdraw', { product: 'guide', version: '2.0.0' });
    expect([has(), (await env.get(`${at}/2.0.0/guide.zip`)).status]).toEqual([['1.0.0'], 404]);
    // Back with the moment of its first release, so it still belongs to the order.
    clock.now = new Date('2027-06-01T00:00:00.000Z');
    await env.ok('products.versions.release', { product: 'guide', version: '2.0.0', notify: false });
    expect(has()).toEqual(['2.0.0', '1.0.0']);
    const home = await (await env.get('/')).text();
    expect([...home.matchAll(/<h3>Version ([\d.]+)<\/h3>/g)].map((m) => m[1])).toEqual(['3.0.0', '2.0.0', '1.0.0']);
    expect(home).not.toContain('guide.zip');
    expect((await env.ok('publish.pending')).changed ?? []).toEqual([]);
  });
});

describe('the emails', () => {
  const RESEND = { provider: 'resend', from: 'Demo Salon <shop@example.com>', to: ['owner@example.com'], secret: 're_0123456789abcdef' };
  /** The service for email: `say` answers each message. */
  function service(platform = env.platform, say: (m: any) => Response | Promise<Response> = () => Response.json({ id: '1' })) {
    const got: any[] = [], self = { got, say, to: (who: string) => got.filter((m) => m.to.includes(who)) };
    platform.notifier.fetchImpl = (async (_: string, init: any) => { const m = JSON.parse(init.body); got.push(m); return self.say(m); }) as any;
    return self;
  }

  it('of a practice order stand in the server log, and the link in it opens the page with receipt and download', async () => {
    await site();
    await onSale();
    const { id } = await buy();
    await until('both went out', () => sent('buyer').length && sent('seller').length);
    const [mail] = sent('buyer'), [toSeller] = sent('seller');
    expect(mail).toMatchObject({ to: BUYER, subject: 'Your download: Repair guide | Demo Salon' });
    for (const part of ['Order number: 1', 'Amount: $49', 'Seller: Demo Salon Ltd, 1 Main Street, Springfield, IL 62701, US', 'New versions included until: January 31, 2028']) expect(mail.text).toContain(part);
    const link = /http:\/\/demo\.test(\/_kz\/shop\/o\/\S+)/.exec(mail.text)!;
    expect(link.index).toBeLessThan(500);
    const p = await page(link[1]!);
    expect([p.status, p.html.includes('Receipt'), new TextDecoder().decode((await bytesAt(downloads(p.html)[0]!)).bytes)]).toEqual([200, true, 'the file of the guide']);
    expect(toSeller).toMatchObject({ to: 'hello@demo.test', subject: 'New order 1: Repair guide' });
    expect(toSeller.text).toContain(BUYER);
    expect(toSeller.text).not.toContain('/_kz/shop/o/');
    expect((await order(id)).emails).toMatchObject({ buyer: { status: 'sent', attempts: 1, sentAt: clock.now.toISOString(), error: null }, seller: { status: 'sent' } });
  });

  it('are sent a third time after the service has failed twice, also after a restart, and the buyer gets one', async () => {
    await site();
    await env.ok('notifications.set', RESEND);
    const first = service(env.platform, (m) => new Response(`busy with ${m.text} and ${RESEND.secret}`, { status: 503 }));
    await onSale();
    const { id, at } = await buy();
    await until('the first try', async () => (await order(id)).emails.buyer.error && (await order(id)).emails.seller.error);
    const { buyer } = (await order(id)).emails;
    expect(buyer).toMatchObject({ status: 'waiting', attempts: 1, sentAt: null, nextTryAt: new Date(clock.now.getTime() + MINUTE).toISOString(), error: expect.stringContaining('HTTP 503') });
    clock.now = new Date(clock.now.getTime() + MINUTE);
    await env.platform.mails.tick();
    expect((await order(id)).emails.buyer).toMatchObject({ status: 'waiting', attempts: 2, nextTryAt: new Date(clock.now.getTime() + 5 * MINUTE).toISOString() });
    await env.platform.mails.tick(); // not before its time
    expect(first.to(BUYER)).toHaveLength(2);
    // Neither the key of the service nor the private link, which it repeated, are in the error or in the log.
    const said = JSON.stringify([await order(id), logged.filter(([, about]) => about?.order)]);
    for (const x of [RESEND.secret, at, at.split('.').at(-1)!]) expect(said).not.toContain(x);
    expect(JSON.stringify(logged)).not.toContain(BUYER);

    // A new process on the same data knows nothing but what is stored.
    env.platform.closeAll();
    const { platform, runner } = await createNodePlatform({ dataDir: env.dir, images: 'none', quiet: true, now: () => clock.now, paypalUrl: paypal.url }), second = service(platform);
    cleaners.push(() => { runner.stopAll(); platform.closeAll(); platform.ports.instanceDb.close(); });
    clock.now = new Date(clock.now.getTime() + 5 * MINUTE);
    platform.notifier.resume();
    await Promise.all([platform.mails.tick(), platform.mails.tick()]);
    await platform.mails.tick();
    expect(second.got.map((m) => m.to[0]).sort()).toEqual([BUYER, 'owner@example.com']);
    expect(second.to(BUYER)[0]).toMatchObject({ from: RESEND.from, reply_to: 'hello@demo.test', text: expect.stringContaining(at), html: expect.stringContaining(at) });
    expect(second.to('owner@example.com')[0]).toMatchObject({ reply_to: BUYER });
    expect(JSON.stringify(second.to('owner@example.com'))).not.toContain('/_kz/shop/o/');
    clock.now = new Date(clock.now.getTime() + 24 * HOUR);
    await platform.mails.tick();
    expect([second.to(BUYER).length, (await order(id)).emails.buyer]).toEqual([1, expect.objectContaining({ status: 'sent', attempts: 3 })]);
  });

  it('that the service refuses for good are not tried again, and orders.resend sends the link when it is repaired', async () => {
    await site();
    await env.ok('notifications.set', RESEND);
    const mail = service(env.platform, () => new Response('the domain is not verified', { status: 403 }));
    await onSale();
    const { id, at } = await buy();
    await until('the first try', async () => (await order(id)).emails.buyer.status === 'failed');
    expect((await order(id)).emails.buyer).toMatchObject({ nextTryAt: null, error: expect.stringContaining('the domain is not verified') });
    mail.say = () => Response.json({ id: '2' });
    expect((await env.ok('orders.resend', { id })).emails.buyer).toMatchObject({ status: 'sent', attempts: 1, error: null });
    expect(mail.to(BUYER).at(-1).text).toContain(at);
    const unpaid = (await toPayPal('en', 'c@example.com')).purchase_units[0].custom_id;
    expect((await env.run('orders.resend', { id: unpaid })).error.code).toBe('order_not_paid');
  });

  it('name a domain that an admin has given to the website, whatever name the buyer came with', async () => {
    await site();
    const { shop, instance } = env.platform, demo = env.platform.site('demo'), at = (origin: string, mode = 'live') => shop.linkOrigin(demo, { origin, mode });
    expect(at('http://localhost:8080')).toBe('http://localhost:8080');
    expect(at('https://thief.example.org')).toBeUndefined();
    instance.addDomain('demo', 'www.example.com');
    instance.addDomain('demo', 'shop.example.com');
    await env.ok('site.update', { patch: { primaryDomain: 'www.example.com' } });
    expect([at('https://shop.example.com'), at('https://thief.example.org'), at('http://localhost:8080')]).toEqual(['https://shop.example.com', 'https://www.example.com', 'https://www.example.com']);
    expect(at('http://localhost:8080', 'practice')).toBe('http://localhost:8080');
  });
});

describe('with live PayPal', () => {
  /** PayPal itself, as far as the site can tell. */
  const asRealPayPal = () => {
    (env.platform.ports as any).fetcher = { safeFetch: async (url: string, o: any = {}) => {
      const u = new URL(url), r = await fetch(paypal.url + u.pathname + u.search, { method: o.method ?? 'GET', headers: o.headers, body: o.body });
      return { ok: r.ok, status: r.status, url, headers: {}, body: new TextEncoder().encode((await r.text()).replaceAll(paypal.url, 'https://www.paypal.com')) };
    } };
  };
  const connect = (mode: string) => env.run('paypal.set', { mode, clientId: `client-of-${mode}`, secret: 'Secret-0123456789' });
  const GOOD = { provider: 'resend', from: 'Shop <shop@example.com>', secret: 're_0123456789abcdef' };

  it('nothing goes on sale while email does not reach the buyers, and the refusal says what to do', async () => {
    await site({ paypal: false });
    asRealPayPal();
    await env.ok('site.domains.add', { domain: 'www.example.com' });
    expect((await connect('live')).ok).toBe(true);
    await upload(Buffer.from('x'));
    for (const [cfg, why] of [[{ provider: 'none' }, 'Email is off'], [{ provider: 'log' }, 'server log'], [{ provider: 'webhook', secret: 'https://hooks.example.com/x' }, 'webhook']] as const) {
      await env.ok('notifications.set', cfg);
      const { error } = await env.run('products.set', { id: 'guide', onSale: true });
      expect(error, cfg.provider).toMatchObject({ code: 'email_required', field: 'onSale', message: expect.stringContaining(why), fix: expect.stringContaining('notifications.set') });
      expect((await env.ok('products.get', { id: 'guide' })).todo.join(' ')).toContain('nobody can buy until then');
    }
    await env.ok('notifications.set', GOOD);
    expect(await env.ok('products.set', { id: 'guide', onSale: true })).toMatchObject({ onSale: true, todo: [] });
    const button = async () => (await (await env.get('/', 'www.example.com')).text()).includes('/_kz/shop/checkout');
    expect(await button()).toBe(true);
    // Switched off later: the button goes, and whoever did it reads so.
    expect((await env.ok('notifications.set', { provider: 'log' })).selling).toContain('Nobody can buy your products now.');
    expect([await button(), (await env.get('/_kz/shop/checkout?product=guide', 'www.example.com')).status]).toEqual([false, 404]);
    expect(await env.ok('notifications.set', GOOD)).not.toHaveProperty('selling');
    expect(await button()).toBe(true);
  });

  it('a product that is on sale in the sandbox keeps PayPal from going live before email works', async () => {
    await site({ paypal: false });
    asRealPayPal();
    await connect('sandbox');
    await onSale();
    expect((await connect('live')).error).toMatchObject({ code: 'email_required', field: 'mode', fix: expect.stringContaining('notifications.set') });
    expect((await env.ok('paypal.get')).mode).toBe('sandbox');
    await env.ok('notifications.set', GOOD);
    expect((await connect('live')).ok).toBe(true);
  });

  it('email through Cloudflare opens the sale only once an admin has said that it reaches everybody, and until Cloudflare refuses a buyer', async () => {
    await site({ paypal: false });
    asRealPayPal();
    await env.ok('site.domains.add', { domain: 'www.example.com' });
    await connect('sandbox');
    let refusal: { code: string } | undefined;
    const got: string[] = [], binding = { send: async (m: any) => { if (refusal) throw Object.assign(new Error('refused'), refusal); got.push(...m.to); return { messageId: '1' }; } };
    (env.platform.ports as any).email = hostMail(binding as any);
    const CLOUDFLARE = { provider: 'cloudflare', from: 'Shop <shop@example.com>', to: ['owner@example.com'] };
    const button = async () => (await (await env.get('/', 'www.example.com')).text()).includes('/_kz/shop/checkout'), guide = () => env.ok('products.get', { id: 'guide' });
    const closed = { code: 'email_required', message: expect.stringContaining('Workers Free plan'), fix: expect.stringContaining('notifications.set {"anyRecipient":true}'), data: { why: 'only_verified' } };

    // Nobody has said anything yet: neither way leads to a live checkout.
    expect((await env.ok('notifications.set', CLOUDFLARE)).anyRecipient).toBe(false);
    await onSale();
    expect((await connect('live')).error).toMatchObject({ ...closed, field: 'mode' });
    await env.ok('products.set', { id: 'guide', onSale: false });
    expect((await connect('live')).ok).toBe(true);
    expect((await env.run('products.set', { id: 'guide', onSale: true })).error).toMatchObject({ ...closed, field: 'onSale' });
    expect(await guide()).toMatchObject({ noEmail: 'only_verified', missing: expect.arrayContaining(['email']), todo: expect.arrayContaining([expect.stringContaining('Workers Paid plan')]) });

    expect(await env.ok('notifications.set', { anyRecipient: true })).toMatchObject({ provider: 'cloudflare', to: ['owner@example.com'], anyRecipient: true });
    expect(await env.ok('products.set', { id: 'guide', onSale: true })).toMatchObject({ onSale: true, noEmail: null, missing: [] });
    expect(await button()).toBe(true);
    // Another change of the settings leaves it as it was said.
    expect((await env.ok('notifications.set', { from: 'Shop <hello@example.com>' })).anyRecipient).toBe(true);

    // The plan is not what somebody said: the first buyer that Cloudflare refuses closes the sale again.
    refusal = { code: 'E_RECIPIENT_PLAN_RESTRICTED' };
    const { id, emails } = await env.ok('orders.add', { product: 'guide', email: BUYER, send: true });
    expect([emails.buyer.status, await button(), (await env.ok('notifications.get')).anyRecipient]).toEqual(['waiting', false, false]);
    expect(await guide()).toMatchObject({ onSale: true, noEmail: 'only_verified', missing: ['email'], todo: [expect.stringContaining('has refused an address')] });
    // Who has paid is written to all the same as soon as it goes, and that alone opens nothing.
    refusal = undefined;
    expect((await env.ok('orders.resend', { id })).emails.buyer.status).toBe('sent');
    expect([got.at(-1), await button()]).toEqual([BUYER, false]);
    await env.ok('notifications.set', { anyRecipient: true });
    expect(await button()).toBe(true);

    // It was said of this provider, and does not come back with it.
    expect((await env.ok('notifications.set', GOOD)).anyRecipient).toBeNull();
    expect(await button()).toBe(true);
    expect((await env.ok('notifications.set', { ...CLOUDFLARE, secret: null })).selling).toContain('Nobody can buy your products now.');
    expect(await button()).toBe(false);
  });

  it('nothing is sold without a version', async () => {
    await site({ paypal: false });
    asRealPayPal();
    await connect('live');
    await env.ok('notifications.set', GOOD);
    expect((await env.run('products.set', { id: 'guide', onSale: true })).error).toMatchObject({ code: 'version_required', fix: expect.stringContaining('products.versions') });
    expect((await env.run('products.versions.release', { ...V1, notify: false })).error.code).toBe('version_not_found');
    await env.ok('products.versions.set', V1);
    expect((await env.run('products.versions.release', { ...V1, notify: false })).error.code).toBe('version_empty');
    await upload(Buffer.from('x'));
    expect((await env.ok('products.set', { id: 'guide', onSale: true })).onSale).toBe(true);
  });
});
