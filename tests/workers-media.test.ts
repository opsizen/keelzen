// Pictures on Workers, in the local simulator: uploads from the admin and through MCP, sizes from the Images binding, the
// original when that binding is missing or fails, the body cap, the cache of the front Worker, and what a deploy uploads.
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { uploadFile } from '../admin/src/lib/upload.js';
import { SqliteBlob } from '../src/adapters/workers/blob-sqlite.js';
import { BindingImages } from '../src/adapters/workers/images.js';
import type { ImagesBinding } from '../src/adapters/workers/types.js';
import { NodeSqlite } from '../src/adapters/node/sqlite.js';
import { sha256Hex, sha256HexNative } from '../src/core/sha256.js';
import { makeEnv, run, whenMade } from './helpers.js';
import { script, setUp, sharp, simDir, startSim, type Sim } from './workers-sim.js';

const root = path.resolve(import.meta.dirname, '..');
const cleaners: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const c of cleaners.splice(0).reverse()) await c(); });

async function start(o?: Parameters<typeof startSim>[1]) {
  const d = simDir();
  cleaners.push(d.clean);
  const s = await startSim(d.dir, o);
  cleaners.push(() => s.stop());
  const token = await setUp(s.url);
  const ok = async (name: string, input: unknown = {}) => {
    const r = await s.cmd(token, name, input);
    if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
    return r.data;
  };
  return { s, token, ok };
}
const noise = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 7919 + (i >> 8)) & 255; return b; };
/** A photo that is `bytes` long: a real JPEG, filled up behind its end, which image readers skip. */
async function jpeg(bytes: number, width = 1000): Promise<Uint8Array> {
  const real = await sharp({ create: { width, height: 600, channels: 3, background: '#7a5' } }).jpeg().toBuffer();
  const out = noise(bytes);
  out.set(real);
  return out;
}
const png = async (width = 640) => new Uint8Array(await sharp({ create: { width, height: 400, channels: 3, background: '#57a' } }).png().toBuffer());
const bytesOf = async (url: string) => new Uint8Array(await (await fetch(url)).arrayBuffer());
const mcp = async (s: Sim, token: string) => {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${s.url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  cleaners.push(() => client.close());
  return client;
};

/** Put pictures on the home page, publish it and load every address a browser could pick; returns what each answered. */
async function showAndLoad(s: Sim, ok: (name: string, input?: unknown) => Promise<any>, paths: string[]) {
  await ok('sections.update', { id: 'home-hero', html: `<section data-kz-section="home-hero" class="kz-section"><div class="kz-container"><h1>Pictures</h1>${paths.map((p) => `<img src="/media/${p}" alt="Picture">`).join('')}</div></section>` });
  await ok('publish');
  const html = await (await fetch(s.url)).text();
  const urls: string[] = (await script('smoke.mjs')).pictureUrls(html);
  for (const p of paths) expect(urls).toContain(`/media/${p}`);
  const loaded = [];
  for (const u of urls) {
    const r = await fetch(s.url + u);
    const body = new Uint8Array(await r.arrayBuffer());
    expect([u, r.status, r.headers.get('content-type')?.split('/')[0]]).toEqual([u, 200, 'image']);
    expect((await sharp(body).metadata()).width, u).toBeGreaterThan(0);
    loaded.push({ url: u, type: r.headers.get('content-type'), size: body.length });
  }
  return { html, loaded };
}

describe('pictures on Workers', () => {
  it('a 10 MB JPEG from the admin and a PNG through MCP show on a published page and come back byte for byte', async () => {
    const { s, token, ok } = await start();
    const photo = await jpeg(10 * 1024 * 1024);
    // The upload code of the admin's media screen, on the API of the simulator.
    const stored = await uploadFile<any>(ok as any, new Blob([photo as Uint8Array<ArrayBuffer>]), 'photo.jpg');
    expect(stored).toMatchObject({ path: 'photo.jpg', mime: 'image/jpeg', size: photo.length, width: 1000, height: 600, sha: sha256Hex(photo) });
    const logo = await png();
    const viaMcp = await (await mcp(s, token)).callTool({ name: 'media_upload', arguments: { path: 'logo.png', data: Buffer.from(logo).toString('base64') } });
    expect(viaMcp.isError, JSON.stringify(viaMcp.content)).toBeFalsy();

    const { html, loaded } = await showAndLoad(s, ok, ['photo.jpg', 'logo.png']);
    expect(html).toContain('<picture>');
    // Nobody waits for Cloudflare Images: whoever is early gets the file itself, or the one size that was made after the upload.
    const sizes = loaded.filter((l) => l.url.startsWith('/media/_v/')), made = [];
    for (const l of sizes) {
      const r = await whenMade(() => fetch(s.url + l.url, { redirect: 'manual' }));
      made.push({ type: r.headers.get('content-type'), size: (await r.arrayBuffer()).byteLength });
    }
    expect(made.map((l) => l.type)).toEqual(expect.arrayContaining(['image/avif', 'image/webp']));
    expect(Math.max(...made.map((l) => l.size))).toBeLessThan(100_000);
    expect(sha256Hex(await bytesOf(`${s.url}/media/photo.jpg`))).toBe(sha256Hex(photo));
    expect(sha256Hex(await bytesOf(`${s.url}/media/logo.png`))).toBe(sha256Hex(logo));
  });

  it('without the Images binding every picture of the page is the original', async () => {
    const { s, ok } = await start({ images: false });
    await ok('media.upload', { path: 'a.png', data: Buffer.from(await png()).toString('base64') });
    const { html, loaded } = await showAndLoad(s, ok, ['a.png']);
    expect(html).not.toContain('<picture>');
    expect(loaded.map((l) => l.url)).toEqual(['/media/a.png']);
  });

  it('when the Images binding fails every address on the page still shows the original, and so does the site icon', async () => {
    const { s, ok } = await start({ entry: 'tests/workers-images-entry.ts' });
    const icon = await png();
    const photo = await jpeg(10 * 1024 * 1024);
    await ok('media.upload', { path: 'icon.png', data: Buffer.from(icon).toString('base64') });
    await uploadFile(ok as any, new Blob([photo as Uint8Array<ArrayBuffer>]), 'photo.jpg');
    await ok('site.update', { patch: { icon: '/media/icon.png' } });
    const { html, loaded } = await showAndLoad(s, ok, ['photo.jpg']);
    expect(html).toContain('<picture>');
    expect(loaded.length).toBeGreaterThan(2);
    for (const l of loaded) expect(l).toMatchObject({ type: 'image/jpeg', size: photo.length });
    expect(sha256Hex(await bytesOf(`${s.url}/apple-touch-icon.png`))).toBe(sha256Hex(icon));
  });

  it('a video comes in parts, from the store and from the cache of the front Worker', async () => {
    const { s, ok } = await start({ images: false });
    // Longer than two rows of the store: a real clip, filled up behind its end.
    const film = noise(2_500_000);
    film.set(fs.readFileSync(path.join(root, 'tests', 'fixtures', 'clip.mp4')));
    await uploadFile(ok as any, new Blob([film as Uint8Array<ArrayBuffer>]), 'clip.mp4');
    await showAndLoad(s, ok, []);
    const part = async (range: string) => {
      const r = await fetch(`${s.url}/media/clip.mp4`, { headers: { range } });
      return { status: r.status, range: r.headers.get('content-range'), sha: sha256Hex(new Uint8Array(await r.arrayBuffer())), cache: r.headers.get('cf-cache-status') };
    };
    const n = film.length;
    const check = async () => {
      for (const [ask, a, b] of [['bytes=0-1', 0, 2], ['bytes=1048570-1048600', 1048570, 1048601], ['bytes=2400000-', 2400000, n], ['bytes=-9', n - 9, n]] as const) {
        expect(await part(ask), ask).toMatchObject({ status: 206, range: `bytes ${a}-${b - 1}/${n}`, sha: sha256Hex(film.slice(a, b)) });
      }
      for (const ask of [`bytes=${n}-`, 'bytes=9-3']) expect((await part(ask)).status, ask).toBe(416);
    };
    await check();
    // A browser begins with "bytes=0-". That answer holds the whole file, so everything after it comes from the cache.
    expect(await part('bytes=0-')).toMatchObject({ status: 206, range: `bytes 0-${n - 1}/${n}`, sha: sha256Hex(film) });
    await expect.poll(async () => (await part('bytes=0-1')).cache).toBe('HIT');
    await check();
  });

  it('site.delete removes the stored files as well, upload parts included', async () => {
    const { s, ok } = await start({ entry: 'tests/workers-images-entry.ts' });
    const rows = async () => ((await (await fetch(`${s.url}/__test/rows`)).json()) as { n: number }).n;
    await ok('media.upload', { path: 'a.jpg', data: Buffer.from(await jpeg(2_500_000)).toString('base64') });
    expect(await rows()).toBe(3);
    await ok('media.uploadChunk', { index: 0, data: Buffer.from(noise(1000)).toString('base64') });
    expect(await rows()).toBe(4);
    await ok('site.delete', { slug: 'demo', confirm: 'demo' });
    expect(await rows()).toBe(0);
  });

  it('a request over the body cap gets an error naming media.uploadChunk, and the guide and the tools state the same limit', async () => {
    const { s, token, ok } = await start({ images: false });
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    const big = JSON.stringify({ path: 'big.png', data: 'A'.repeat(8 * 1024 * 1024) });
    const api = (await (await fetch(`${s.url}/api/cmd/media.upload`, { method: 'POST', headers, body: big })).json()) as any;
    expect(api.error).toMatchObject({ code: 'too_large', message: 'Request body is larger than 8 MB.', fix: expect.stringContaining('media.uploadChunk') });

    const call = `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"media_upload","arguments":${big}}}`;
    for (const init of [{ body: call }, { body: new Blob([call]).stream(), duplex: 'half' }] as RequestInit[]) { // with and without a content-length
      const r = await fetch(`${s.url}/mcp`, { method: 'POST', headers, ...init });
      expect(r.status).toBe(413);
      expect(((await r.json()) as any).error.message).toMatch(/8388608 bytes.*media\.uploadChunk/);
    }

    const said = '8 MB of JSON';
    expect(await (await fetch(`${s.url}/_kz/agent/SKILL.md`)).text()).toContain(`${said}, enough for a 5 MB file`);
    expect((await ok('site.guide')).skill).toContain(said);
    const { tools } = await (await mcp(s, token)).listTools();
    expect(tools.find((t) => t.name === 'media_upload')!.description).toContain(`${said}, so base64 works for files up to 5 MB`);
    // What the texts promise is true: 5 MB in one request, and a 4 MB part.
    await ok('media.upload', { path: 'five.jpg', data: Buffer.from(await jpeg(5 * 1024 * 1024)).toString('base64') });
    await ok('media.uploadChunk', { index: 0, data: Buffer.from(noise(4 * 1024 * 1024)).toString('base64') });
  });

  it('a page below /media/ is no picture: it comes from the object each time, with the headers of pages and what stands behind the "?"', async () => {
    const { s, ok } = await start({ images: false });
    await ok('blog.setup', {});
    const { id } = await ok('entries.create', { type: 'article', title: 'Story', path: '/media/story', fields: { body: '<p>First words</p>' } });
    await ok('pages.create', { slug: 'media', title: 'Media' });
    await ok('publish');
    const headers = async (path: string) => { const r = await fetch(s.url + path); await r.body?.cancel(); return [r.status, ...['content-type', 'cache-control', 'content-security-policy', 'cf-cache-status'].map((x) => r.headers.get(x))]; };
    for (const path of ['/media', '/media/story']) expect(await headers(path), path).toEqual(await headers('/blog'));
    expect(await (await fetch(`${s.url}/media/story`)).text()).toContain('First words');
    await ok('entries.update', { id, fields: { body: '<p>Other words</p>' } });
    await ok('publish');
    expect(await (await fetch(`${s.url}/media/story`)).text()).toContain('Other words');
    const moved = await fetch(`${s.url}/media/2019/story?utm_source=mail`, { redirect: 'manual' });
    expect([moved.status, moved.headers.get('location')]).toEqual([301, '/media/story?utm_source=mail']);
  });

  it('the front Worker answers a picture from its cache the second time, also parts of it and revalidations', async () => {
    const { s, token, ok } = await start({ images: false });
    const photo = await jpeg(2_500_000);
    await ok('media.upload', { path: 'a.jpg', data: Buffer.from(photo).toString('base64') });
    await ok('publish');
    const url = `${s.url}/media/a.jpg`;
    const first = await fetch(url);
    expect(first.headers.get('cf-cache-status')).toBe(null);
    expect(sha256Hex(new Uint8Array(await first.arrayBuffer()))).toBe(sha256Hex(photo));
    let second = await fetch(`${url}?other=query`);
    for (let i = 0; i < 50 && second.headers.get('cf-cache-status') !== 'HIT'; i++) { // stored after the answer
      await second.body?.cancel();
      await new Promise((r) => setTimeout(r, 100));
      second = await fetch(`${url}?other=query`);
    }
    expect(second.headers.get('cf-cache-status')).toBe('HIT');
    expect(second.headers.get('content-type')).toBe('image/jpeg');
    expect(second.headers.get('x-content-type-options')).toBe('nosniff');
    expect(sha256Hex(new Uint8Array(await second.arrayBuffer()))).toBe(sha256Hex(photo));
    const range = await fetch(url, { headers: { range: 'bytes=10-19' } });
    expect([range.status, Buffer.from(await range.arrayBuffer()).equals(Buffer.from(photo.subarray(10, 20)))]).toEqual([206, true]);
    expect((await fetch(url, { headers: { 'if-none-match': first.headers.get('etag')! } })).status).toBe(304);
    // A replaced picture has another address, so neither the publish nor a rollback meets the kept answer of the other one.
    const shown = async () => {
      const src = /<img src="([^"]+)"/.exec(await (await fetch(s.url)).text())![1]!;
      const body = sha256Hex(await bytesOf(s.url + src));
      await new Promise((r) => setTimeout(r, 300)); // stored after the answer
      expect(sha256Hex(await bytesOf(s.url + src))).toBe(body);
      return body;
    };
    await ok('sections.update', { id: 'home-hero', html: '<section data-kz-section="home-hero" class="kz-section"><h1>Pictures</h1><img src="/media/a.jpg" alt="Picture"></section>' });
    const { snapshot } = await ok('publish');
    expect(await shown()).toBe(sha256Hex(photo));
    const next = await jpeg(1_500_000, 900);
    const { sha } = await ok('media.upload', { path: 'a.jpg', data: Buffer.from(next).toString('base64'), overwrite: true });
    // Somebody who knows the new address too early gets the live picture, and that answer is not kept.
    expect(sha256Hex(await bytesOf(`${url}?v=${sha.slice(0, 16)}`))).toBe(sha256Hex(photo));
    await new Promise((r) => setTimeout(r, 300)); // stored after the answer
    await ok('publish');
    expect(await shown()).toBe(sha256Hex(next));
    // An old link that is opened while the new picture is live leaves nothing that the rollback would meet.
    await ok('media.upload', { path: 'b.jpg', data: Buffer.from(photo).toString('base64') });
    const { snapshot: withB } = await ok('publish');
    await ok('media.upload', { path: 'b.jpg', data: Buffer.from(next).toString('base64'), overwrite: true });
    await ok('publish');
    expect(sha256Hex(await bytesOf(`${s.url}/media/b.jpg`))).toBe(sha256Hex(next));
    await new Promise((r) => setTimeout(r, 300)); // stored after the answer
    await ok('rollback', { snapshot: withB });
    expect(sha256Hex(await bytesOf(`${s.url}/media/b.jpg`))).toBe(sha256Hex(photo));
    await ok('rollback', { snapshot });
    expect(await shown()).toBe(sha256Hex(photo));
    // Neither a missing picture nor one of the draft is kept: visitors get the file as soon as it is published, not before.
    const later = `${s.url}/media/later.jpg`;
    expect((await fetch(later)).status).toBe(404);
    await ok('media.upload', { path: 'later.jpg', data: Buffer.from(photo).toString('base64') });
    const mine = await fetch(later, { headers: { authorization: `Bearer ${token}` } });
    expect([mine.status, mine.headers.get('cache-control'), sha256Hex(new Uint8Array(await mine.arrayBuffer()))]).toEqual([200, 'no-store', sha256Hex(photo)]);
    await new Promise((r) => setTimeout(r, 300)); // stored after the answer
    expect((await fetch(later)).status).toBe(404);
    await ok('publish');
    expect((await fetch(later)).status).toBe(200);
  });
});

describe('parts of the media path', () => {
  const store = () => {
    const db = new NodeSqlite(':memory:');
    cleaners.push(() => db.close());
    return new SqliteBlob(db, 'files');
  };

  it('files are stored in rows of 1 MB at most and come back whole or as a stream', async () => {
    const db = new NodeSqlite(':memory:');
    cleaners.push(() => db.close());
    const blob = new SqliteBlob(db, 'files');
    const MB = 1024 * 1024;
    for (const n of [0, 5, MB, MB + 1, 3 * MB]) {
      const body = noise(n);
      await blob.put('sites/a/media/x.bin', body, { contentType: 'image/png' });
      const got = (await blob.get('sites/a/media/x.bin'))!;
      expect([got.size, got.contentType, Buffer.from(got.body).equals(Buffer.from(body))]).toEqual([n, 'image/png', true]);
      const s = (await blob.stream('sites/a/media/x.bin'))!;
      expect(s.size).toBe(n);
      expect(Buffer.from(await new Response(s.body).arrayBuffer()).equals(Buffer.from(body))).toBe(true);
    }
    expect(db.get('SELECT COUNT(*) AS n, MAX(length(body)) AS max FROM files')).toEqual({ n: 3, max: MB });
    expect(await blob.stream('sites/a/media/none')).toBe(null);
    expect(await blob.list('sites/a/')).toEqual(['sites/a/media/x.bin']);
    await blob.delete('sites/a/media/x.bin');
    expect(await blob.has('sites/a/media/x.bin')).toBe(false);
  });

  it('a file replaced or deleted while it is being sent breaks off instead of mixing two files', async () => {
    const blob = store();
    for (const change of [() => blob.put('k', noise(3_000_000).reverse()), () => blob.delete('k')]) {
      await blob.put('k', noise(3_000_000));
      const reader = (await blob.stream('k'))!.body.getReader();
      expect((await reader.read()).value!.length).toBe(1024 * 1024);
      await change();
      await expect(reader.read()).rejects.toThrow('changed');
    }
  });

  it('BindingImages: sizes, icons and AVIF dimensions; null for SVG', async () => {
    const asked: unknown[] = [];
    const binding: ImagesBinding = {
      info: async () => ({ format: 'image/avif', width: 90, height: 60 }),
      input: () => ({ transform(o) { asked.push(o); return this; }, output: async (o) => { asked.push(o); return { response: () => new Response('made') }; } }),
    };
    const images = new BindingImages(binding, () => undefined);
    expect(images.counted).toBe(true);
    const photo = await png(20);
    expect(new TextDecoder().decode((await images.resize(photo, { width: 480, format: 'webp', quality: 78 }))!)).toBe('made');
    await images.resize(photo, { width: 180, format: 'png', icon: true });
    expect(asked).toEqual([{ width: 480, fit: 'scale-down' }, { format: 'image/webp', quality: 78 }, { width: 180, height: 180, fit: 'pad', background: 'rgba(0,0,0,0)' }, { format: 'image/png' }]);
    expect(await images.resize(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), { width: 48, format: 'png', icon: true })).toBe(null);
    expect(await images.probe(photo)).toMatchObject({ width: 20, height: 400 });
    expect(await images.probe(new Uint8Array(await sharp(photo).avif().toBuffer()))).toEqual({ width: 90, height: 60, format: 'avif' });
  });

  it('a size made in another format is served as what it is, and one that is ready after site.delete is not stored', async () => {
    const env = await makeEnv();
    cleaners.push(() => env.close());
    const webp = new Uint8Array(await sharp(await png()).webp().toBuffer());
    let during: () => Promise<unknown> = async () => undefined;
    Object.assign(env.platform.ports.images, { canTransform: true, resize: async () => { await during(); return webp; } });
    const item = await env.ok('media.upload', { path: 'a.png', data: Buffer.from(await png()).toString('base64') });
    await env.ok('publish');
    expect((await whenMade(() => env.get(`/media/_v/${item.sha.slice(0, 16)}/480.avif`))).headers.get('content-type')).toBe('image/webp');
    const other = await env.ok('media.upload', { path: 'b.png', data: Buffer.from(await png(700)).toString('base64') });
    during = async () => env.platform.instance.removeSite('demo');
    await env.platform.sizes.make({ site: env.platform.site('demo'), item: other, width: 800, fmt: 'webp' });
    expect(await env.platform.ports.blob.list('sites/demo/variants/')).not.toContain(`sites/demo/variants/${other.sha.slice(0, 16)}/800.webp`);
  });

  it('the native digest is the same as the portable one', async () => {
    const b = noise(100_000);
    expect(await sha256HexNative(b.subarray(5))).toBe(sha256Hex(b.subarray(5)));
  });
});

describe('npm run deploy:workers', () => {
  it('asks for a usable name and takes nothing else, before it builds', async () => {
    for (const [args, message] of [[[], '--name'], [['--name', 'My Site'], 'cannot be a Worker name'], [['--name', 'my-site', '--domain', 'example.com'], '--domain'], [['my-site', 'example.com'], 'example.com']] as const) {
      const r = await run(process.execPath, ['scripts/deploy-workers.mjs', ...args], root);
      expect([r.status, r.stdout]).toEqual([2, '']);
      expect(r.stderr).toContain(message);
    }
  });

  it('uploads no R2 bucket and names no route or domain, so a deploy leaves the ones of the dashboard alone', async () => {
    // The shared settings on a build in a folder of its own, because other tests run on the generated files of this one.
    const d = simDir();
    cleaners.push(d.clean);
    const dist = path.join(d.dir, 'dist', 'workers');
    fs.mkdirSync(dist, { recursive: true });
    fs.renameSync(path.join(d.dir, 'assets'), path.join(dist, 'assets'));
    fs.writeFileSync(path.join(dist, 'worker.js'), await (await script('build-platform-worker.mjs')).bundlePlatformWorker());
    const text = fs.readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8');
    fs.writeFileSync(path.join(d.dir, 'wrangler.jsonc'), text);
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLOUDFLARE_')));
    const r = await run(process.execPath, [path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'deploy', '--config', path.join(d.dir, 'wrangler.jsonc'), '--name', 'my-site', '--dry-run'], d.dir, { ...env, WRANGLER_SEND_METRICS: 'false' });
    expect(r.status, r.stderr).toBe(0);
    expect([...r.stdout.matchAll(/env\.(\w+)/g)].map((m) => m[1])).toEqual(['KEELZEN', 'IMAGES', 'ASSETS']);
    expect(r.stdout).not.toContain('R2');
    const config = JSON.parse(text.replace(/^\s*\/\/.*$/gm, ''));
    for (const key of ['r2_buckets', 'route', 'routes']) expect(config).not.toHaveProperty(key);
  });
});
