// The smaller sizes of a picture: nobody waits until one is made, and a server makes those in advance that a page or an entry shows. The original on its way.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { Encoder } from '../src/adapters/node/encoder.js';
import { createNodePlatform } from '../src/adapters/node/platform.js';
import { createSite } from '../src/commands/site.js';
import type { Platform } from '../src/core/platform.js';
import type { Images } from '../src/core/ports.js';
import { Ahead, howFar } from '../src/render/ahead.js';
import { makeEnv, run, whenMade, type Env } from './helpers.js';

const cleaners: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const c of cleaners.splice(0).reverse()) await c(); });

const png = (width: number, background = '#57a') => sharp({ create: { width, height: width / 2, channels: 3, background } }).png().toBuffer();
async function start(now?: () => Date): Promise<Env> {
  const env = await makeEnv({ images: 'sharp', now });
  cleaners.push(() => env.close());
  return env;
}
/** Uploads a picture; returns the beginning of the addresses of its sizes. */
const upload = async (env: Env, name: string, width: number, background?: string): Promise<string> => `/media/_v/${(await env.ok('media.upload', { path: `${name}.png`, alt: name, data: (await png(width, background)).toString('base64') })).sha.slice(0, 16)}/`;
const show = (env: Env, ...names: string[]) => env.ok('sections.update', { id: 'home-hero', html: `<section data-kz-section="home-hero" class="kz-section"><h1>Pictures</h1>${names.map((n) => `<img src="/media/${n}.png" alt="">`).join('')}</section>` });
/** What an address answers, and where it leads. */
const answer = async (env: Env, at: string) => { const r = await env.get(at); return [r.status, r.headers.get('location'), r.headers.get('cache-control')]; };
/** Notes what sharp is asked for; `during` runs before each. */
function watch(images: Images, during: () => unknown = () => undefined): string[] {
  const resize = images.resize.bind(images), asked: string[] = [];
  images.resize = async (body, o) => { asked.push(`${o.width}.${o.format}${o.behind ? '' : ' at once'}`); await during(); return resize(body, o); };
  return asked;
}

describe('a size that is not there yet', () => {
  it('leads whoever asks to the original at once, kept by no cache, and is made once behind the answers', async () => {
    const env = await start(), at = await upload(env, 'a', 1000);
    await show(env, 'a');
    await env.ok('publish');
    let go!: () => void;
    const held = new Promise<void>((r) => { go = r; }), asked = watch(env.platform.ports.images, () => held);
    const original = `/media/a.png?v=${at.split('/')[3]}`;
    expect(await Promise.all([1, 2, 3].map(() => answer(env, `${at}800.avif`)))).toEqual(Array(3).fill([302, original, 'no-store']));
    // The encoder is at work, and the next visitor does not wait either.
    await expect.poll(() => asked.length).toBe(1);
    expect(await answer(env, `${at}800.avif`)).toEqual([302, original, 'no-store']);
    go();
    const made = await whenMade(() => env.get(`${at}800.avif`));
    expect([made.headers.get('content-type'), made.headers.get('cache-control')]).toEqual(['image/avif', 'public, max-age=31536000, immutable']);
    expect((await sharp(await made.arrayBuffer()).metadata()).width).toBe(800);
    expect(asked).toEqual(['800.avif']);
  });

  it('has the smallest file that is as wide in its place, and none that the browser cannot show', async () => {
    const env = await start(), at = await upload(env, 'a', 1300);
    await show(env, 'a');
    await env.ok('publish');
    watch(env.platform.ports.images, () => new Promise(() => undefined)); // nothing gets ready
    const put = (file: string) => env.platform.ports.blob.put(`sites/demo/variants/${at.split('/')[3]}/${file}`, new Uint8Array([1]));
    const [, original] = await answer(env, `${at}480.avif`);
    await put('1200.avif');
    expect((await answer(env, `${at}480.avif`))[1]).toBe(`${at}1200.avif`);
    // Who asks for WebP does not know AVIF.
    expect((await answer(env, `${at}480.webp`))[1]).toBe(original);
    await put('800.webp');
    for (const f of ['avif', 'webp']) expect((await answer(env, `${at}480.${f}`))[1]).toBe(`${at}800.webp`);
    expect((await answer(env, `${at}1300.avif`))[1]).toBe(original);
  });

  it('is made in the widths that pages name and in no other, however large the picture is', async () => {
    const env = await start(), at = await upload(env, 'a', 2100), moving = `/media/_v/${(await env.ok('media.upload', { path: 'b.gif', data: Buffer.from(await sharp(await png(600)).gif().toBuffer()).toString('base64') })).sha.slice(0, 16)}/`;
    await show(env, 'a');
    await env.ok('publish');
    const asked = watch(env.platform.ports.images), named = [...(await (await env.get('/')).text()).matchAll(/\/media\/_v\/\S+/g)].map(([x]) => x);
    expect(named).toEqual(['avif', 'webp'].flatMap((f) => [480, 800, 1200, 1600, 2000].map((w) => `${at}${w}.${f}`)));
    for (const other of [`${at}2100.avif`, `${at}500.avif`, `${moving}480.webp`, `${moving}600.webp`]) expect([other, (await env.get(other)).status]).toEqual([other, 404]);
    await whenMade(() => env.get(named[0]!));
    expect(asked).toEqual(['480.avif']);
  });

  it('is tried once an hour when it cannot be made, and visitors get the original', async () => {
    let now = new Date('2030-01-01T08:00:00Z');
    const env = await start(() => now), at = await upload(env, 'a', 600);
    await show(env, 'a');
    await env.ok('publish');
    const asked = watch(env.platform.ports.images, () => { throw new Error('too big for this machine'); });
    for (const later of [0, 10, 40]) {
      now = new Date(now.getTime() + later * 60_000);
      expect((await answer(env, `${at}480.webp`))[0]).toBe(302);
      await expect.poll(() => asked.length).toBe(1);
    }
    now = new Date(now.getTime() + 11 * 60_000);
    expect((await answer(env, `${at}480.webp`))[0]).toBe(302);
    await expect.poll(() => asked.length).toBe(2);
  });

  it('is made for an export, which needs the file itself', async () => {
    const env = await start(), at = await upload(env, 'a', 600), asked = watch(env.platform.ports.images);
    await env.ok('publish');
    const files = new Map<string, unknown>();
    await (await import('../src/export/static.js')).exportSite(env.platform, 'demo', async (p, body) => { files.set(`/${p}`, body); });
    for (const f of ['480.avif', '600.webp']) expect((await sharp(files.get(at + f) as Uint8Array).metadata()).width).toBe(parseInt(f));
    expect(asked.toSorted()).toEqual(['480.avif', '480.webp', '600.avif', '600.webp'].map((x) => `${x} at once`));
  });

  it('is missing in an export when the file is damaged: that has the original of it, names it and goes on', async () => {
    const env = await start(), whole = await upload(env, 'whole', 600), jpeg = await sharp(await png(900)).jpeg().toBuffer();
    const { sha } = await env.ok('media.upload', { path: 'cut.jpg', data: jpeg.subarray(0, jpeg.length / 2).toString('base64') });
    await env.ok('sections.update', { id: 'home-hero', html: '<section data-kz-section="home-hero" class="kz-section"><h1>Pictures</h1><img src="/media/whole.png" alt=""><img src="/media/cut.jpg" alt=""></section>' });
    await env.ok('publish');
    const files = new Map<string, unknown>();
    const { picturesLeft } = await (await import('../src/export/static.js')).exportSite(env.platform, 'demo', async (p, body) => { files.set(p, body); });
    expect(picturesLeft).toEqual([{ path: 'cut.jpg', why: expect.stringMatching(/^No smaller size of it could be made, .*JPEG/) }]);
    const page = String(files.get('index.html')), named = [...page.matchAll(/\/(media\/[^\s"?]+)/g)].map(([, file]) => file!);
    expect(named.filter((file) => !files.has(file))).toEqual([]);
    expect([page.includes(whole), page.includes(sha.slice(0, 16) + '/'), files.has('media/cut.jpg')]).toEqual([true, false, true]);
  });
});

describe('an original on its way', () => {
  /** A photo of two megabytes that everybody can load. */
  async function photo(env: Env): Promise<Buffer> {
    const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), crypto.randomBytes(2_000_000)]);
    await env.ok('media.upload', { path: 'photo.jpg', data: bytes.toString('base64') });
    await env.ok('publish');
    return bytes;
  }

  it('is read piece by piece as far as somebody takes it, and of all that are on their way one piece at a time', async () => {
    const env = await start(), bytes = await photo(env);
    const some = await fs.promises.open(import.meta.filename), handle = Object.getPrototypeOf(some) as fs.promises.FileHandle, { read } = handle;
    await some.close();
    let taken = 0, reading = 0, most = 0;
    handle.read = async function (this: fs.promises.FileHandle, ...how: any[]) {
      most = Math.max(most, ++reading);
      try { const r = await (read as any).apply(this, how); taken += r.bytesRead; return r; } finally { reading--; }
    } as typeof read;
    cleaners.push(() => { handle.read = read; });
    const streams = (await Promise.all([1, 2, 3, 4].map(() => env.get('/media/photo.jpg')))).map((r) => r.body!.getReader());
    const first = await Promise.all(streams.map((s) => s.read()));
    expect(taken).toBeGreaterThan(0);
    expect(taken).toBeLessThan(bytes.length / 2);
    await streams.pop()!.cancel();
    const whole = await Promise.all(streams.map(async (s, i) => {
      const parts = [first[i]!.value!];
      for (let p; !(p = await s.read()).done;) parts.push(p.value);
      return Buffer.concat(parts).equals(bytes);
    }));
    expect(whole).toEqual([true, true, true]);
    expect(most).toBe(1);
  });

  it('breaks off when another file has taken its place', async () => {
    const env = await start();
    await photo(env);
    const answer = await env.get('/media/photo.jpg');
    await env.platform.ports.blob.put('sites/demo/media/photo.jpg', new Uint8Array(3_000_000));
    expect(await answer.arrayBuffer().then((b) => b.byteLength, (e) => e.message)).toBe('the file was changed while it was being sent');
  });
});

it('a file that cannot be stored leaves nothing on the disk', async () => {
  const { platform: { ports: { blob } }, dir } = await start(), one = new Uint8Array([1]);
  await blob.put('sites/demo/variants/folder/480.avif', one);
  await expect(blob.put('sites/demo/variants/folder', one)).rejects.toThrow();
  expect(fs.readdirSync(path.join(dir, 'sites/demo/variants'))).toEqual(['folder']);
});

describe('sizes made in advance', () => {
  /** All that is made of a picture. */
  const files = (env: Pick<Env, 'platform'>, at: string) => env.platform.ports.blob.list(`sites/demo/variants/${at.split('/')[3]}/`).then((l) => l.map((k) => k.split('/').pop()));
  const done = (platform: Platform, snapshot: number | null) => expect.poll(async () => { const f = await howFar(platform, 'demo'); return f && [f.snapshot, f.left]; }, { timeout: 60_000 }).toEqual([snapshot, 0]);

  it('are those of the pictures that a page or an entry shows, as soon as that is saved, so they are there at the publish', async () => {
    const env = await start(), wide = await upload(env, 'wide', 1700), small = await upload(env, 'small', 500, '#a57');
    const others = [await upload(env, 'spare', 500, '#111'), await upload(env, 'linked', 500, '#222'), await upload(env, 'shared', 500, '#333')];
    const ahead = new Ahead(env.platform), asked = watch(env.platform.ports.images);
    await env.ok('types.set', { id: 'offer', def: { name: 'Offer', fields: [{ name: 'photo', label: 'Photo', type: 'image' }] } });
    await env.ok('entries.create', { type: 'offer', title: 'Cut', fields: { photo: '/media/small.png' } });
    await env.ok('sections.update', { id: 'home-hero', html: '<section data-kz-section="home-hero" class="kz-section"><h1>Pictures</h1><img src="/media/wide.png" alt=""><a href="/media/linked.png">One more</a></section>' });
    await env.ok('pages.update', { id: 'home', seo: { image: '/media/shared.png' } });
    await ahead.look();
    await expect.poll(() => asked.length, { timeout: 60_000 }).toBe(14);
    // First what stands in for all other sizes of a picture, then for the browsers that nearly everybody has.
    expect(asked.slice(0, 5).toSorted()).toEqual(['1200.avif', '1200.webp', '1700.webp', '500.avif', '500.webp']);
    expect(asked.slice(0, 3).map((x) => x.split('.')[1])).toEqual(['webp', 'webp', 'webp']);
    expect(asked.slice(5, 10).map((x) => x.split('.')[1])).toEqual(Array(5).fill('avif'));
    await done(env.platform, null);
    await env.ok('publish');
    expect((await env.get(`${wide}800.avif`)).status).toBe(200);
    await ahead.look();
    await done(env.platform, 1);
    expect(await howFar(env.platform, 'demo')).toMatchObject({ total: 14, failed: 0 });
    expect([asked.length, (await files(env, small)).length]).toEqual([14, 4]);
    for (const at of others) expect(await files(env, at)).toEqual([]);
    // A picture that takes the place of another one is shown without a save of the page.
    const { sha } = await env.ok('media.upload', { path: 'wide.png', data: (await png(600, '#7a5')).toString('base64'), overwrite: true });
    await ahead.look();
    await expect.poll(() => files(env, `/media/_v/${sha.slice(0, 16)}/`)).toHaveLength(4);
  });

  it('are also those that the published pages name elsewhere, after each publish', async () => {
    const env = await start(), at = await upload(env, 'a', 500), ahead = new Ahead(env.platform);
    await env.ok('components.set', { name: 'badge', html: '<img src="/media/a.png" alt="">' });
    await env.ok('publish');
    await ahead.look();
    await done(env.platform, 1);
    expect(await files(env, at)).toEqual([]);
    await env.ok('sections.update', { id: 'home-hero', html: '<section data-kz-section="home-hero" class="kz-section"><h1>Pictures</h1><kz-component name="badge"></kz-component></section>' });
    await env.ok('publish');
    await ahead.look();
    await done(env.platform, 2);
    expect(await files(env, at)).toHaveLength(4);
  });

  it('are one of each new picture and no more where the host counts every size', async () => {
    const env = await start(), asked = watch(env.platform.ports.images);
    await upload(env, 'here', 1700);
    Object.assign(env.platform.ports.images, { counted: true });
    await upload(env, 'wide', 1700, '#a57');
    await upload(env, 'small', 700, '#111');
    await expect.poll(() => asked).toEqual(['1200.avif', '700.avif']);
  });

  it('are counted anew when something else is published meanwhile', async () => {
    const env = await start(), at = await upload(env, 'a', 500);
    await env.ok('publish');
    let next = false, quiet = true;
    const ahead = new Ahead(env.platform, undefined, () => { if (next) { next = quiet = false; void env.ok('publish').then(() => { quiet = true; }); } return quiet; });
    await ahead.look();
    await show(env, 'a');
    await env.ok('publish');
    next = true;
    await ahead.look();
    await done(env.platform, 3);
    expect(await files(env, at)).toHaveLength(4);
  });

  it('are those of one website, not of another one that gets its name', async () => {
    const env = await start(), at = await upload(env, 'a', 900);
    await show(env, 'a');
    await env.ok('publish');
    let go!: () => void;
    const held = new Promise<void>((r) => { go = r; }), asked = watch(env.platform.ports.images, () => held), ahead = new Ahead(env.platform);
    await ahead.look();
    await expect.poll(() => asked.length).toBe(1);
    await env.ok('site.delete', { slug: 'demo', confirm: 'demo' });
    createSite(env.platform, 'test', { slug: 'demo', name: 'Another one', domains: ['demo.test'] });
    const other = await upload(env, 'b', 700, '#a57');
    await show(env, 'b');
    await env.ok('publish');
    go();
    await expect.poll(() => (env.platform.sizes as unknown as { working: boolean }).working).toBe(false);
    expect(await env.platform.ports.blob.list('sites/demo/variants/')).toEqual([]);
    await ahead.look();
    await done(env.platform, 1);
    expect(await howFar(env.platform, 'demo')).toMatchObject({ total: 4, failed: 0 });
    expect([await files(env, at), await files(env, other)]).toEqual([[], ['480.avif', '480.webp', '700.avif', '700.webp']]);
  });

  it('go on after a restart, leave the way to what somebody asks for, and wait while the disk is nearly full', async () => {
    const env = await start(), at = await upload(env, 'a', 900), other = await upload(env, 'b', 700, '#a57');
    await show(env, 'a');
    await env.ok('publish');
    let after = 2;
    watch(env.platform.ports.images, () => (after-- > 0 ? undefined : new Promise(() => undefined)));
    await new Ahead(env.platform).look();
    await expect.poll(async () => (await files(env, at)).length).toBe(2);
    env.platform.closeAll();

    const { platform, runner } = await createNodePlatform({ dataDir: env.dir, images: 'sharp', quiet: true });
    cleaners.push(() => { runner.stopAll(); platform.closeAll(); platform.ports.instanceDb.close(); });
    let room = false;
    const asked = watch(platform.ports.images), ahead = new Ahead(platform, async () => room);
    await ahead.look();
    expect(await howFar(platform, 'demo')).toMatchObject({ snapshot: 1, total: 6, left: 4 });
    const item = platform.site('demo').media('b.png')!;
    platform.sizes.ask({ site: platform.site('demo'), item, width: 480, fmt: 'avif' });
    await expect.poll(() => files({ platform }, other)).toEqual(['480.avif']);
    expect(asked).toEqual(['480.avif']);
    room = true;
    await ahead.look();
    platform.sizes.ask({ site: platform.site('demo'), item, width: 700, fmt: 'webp' });
    await done(platform, 1);
    expect(asked).toHaveLength(6);
    expect(asked.slice(1, 3)).toContain('700.webp');
    // The shell says how far that is, and right after a save that the server has not looked yet.
    const shell = async (...args: string[]) => { const r = await run(process.execPath, ['--import', 'tsx', 'src/entry/cli.ts', ...args], path.resolve(import.meta.dirname, '..'), { ...process.env, KEELZEN_DATA: env.dir }); return [r.status, r.out]; };
    expect(await shell('pictures')).toEqual([0, 'demo: all 6 sizes of pictures are ready.\n']);
    expect(await shell('pictures', '--site', 'nowhere')).toEqual([1, 'There is no site "nowhere". "keelzen sites" lists those that are there.\n']);
    await shell('cmd', 'pages.update', '{"id":"home","title":"Start"}');
    const uncounted = [0, expect.stringMatching(/^demo: the sizes of its pictures are not counted yet\./)];
    expect(await shell('pictures')).toEqual(uncounted);
    await ahead.look();
    expect(await shell('pictures')).toEqual([0, 'demo: all 6 sizes of pictures are ready.\n']);
    // A power cut can leave the note about it empty.
    await platform.ports.blob.put('sites/demo/variants/made.json', new Uint8Array());
    expect(await shell('pictures')).toEqual(uncounted);
    await new Ahead(platform).look();
    await done(platform, 1);
  });
});

describe.skipIf(process.platform === 'win32')('the process that makes sizes', () => {
  const small = { width: 200, format: 'avif' } as const;
  const pidOf = (e: Encoder) => (e as unknown as { child?: { pid: number } }).child?.pid;

  it('gives way to everything else, and stands still while a request is answered', async () => {
    const encoder = new Encoder(), picture = await png(400);
    cleaners.push(() => encoder.stop());
    const answered = encoder.hold();
    let made = false;
    const size = encoder.resize(picture, small).then((b) => { made = true; return b; });
    await new Promise((r) => setTimeout(r, 2500));
    expect(made).toBe(false);
    answered();
    expect((await sharp(await size).metadata()).width).toBe(200);
    if (process.platform === 'linux') {
      const proc = (file: string) => fs.readFileSync(`/proc/${pidOf(encoder)}/${file}`, 'utf8');
      expect(Number(proc('stat').split(') ')[1]!.split(' ')[16])).toBe(19);
      expect(proc('oom_score_adj').trim()).toBe('1000');
    }
  });

  it('starts again after a picture that ended it, and says of a broken one what is wrong', async () => {
    const encoder = new Encoder(), picture = await png(400);
    cleaners.push(() => encoder.stop());
    await encoder.resize(picture, small);
    const answered = encoder.hold(), lost = encoder.resize(picture, small);
    await new Promise((r) => setTimeout(r, 200));
    process.kill(pidOf(encoder)!, 'SIGKILL');
    await expect(lost).rejects.toThrow('SIGKILL');
    answered();
    await expect(encoder.resize(new TextEncoder().encode('no picture'), small)).rejects.toThrow(/unsupported image/);
    expect((await encoder.resize(picture, small)).length).toBeGreaterThan(100);
  });

  it('ends with the server, also when an error ends that while a request is answered', async () => {
    const server = `import fs from 'node:fs'; import { Encoder } from ${JSON.stringify(new URL('../src/adapters/node/encoder.ts', import.meta.url).href)};
      const encoder = new Encoder(); void encoder.resize(new Uint8Array(1), { width: 1, format: 'avif' }); encoder.hold();
      setTimeout(() => { fs.writeSync(1, String(encoder.child.pid)); throw new Error('An invented error.'); }, 100);`;
    const pid = Number(spawnSync(process.execPath, ['--input-type=module', '-e', server], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).stdout);
    expect(pid).toBeGreaterThan(0);
    cleaners.push(() => { try { process.kill(pid, 'SIGKILL'); } catch { /* as it should be */ } });
    // Linux says "T" of one that stands still, and "Z" of one that ended and that nobody has looked after yet.
    const state = () => { try { process.kill(pid, 0); return process.platform === 'linux' ? fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]![0] : 'there'; } catch { return 'gone'; } };
    await expect.poll(state).toMatch(/gone|Z/);
  });
});
