// <kz-video> and the files behind it: what is taken in, how parts are sent, what a page holds, and what a browser loads and plays.
import fs from 'node:fs';
import type { Browser, Page } from 'playwright-core';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { NodeSqlite } from '../src/adapters/node/sqlite.js';
import { SqliteBlob } from '../src/adapters/workers/blob-sqlite.js';
import { fragmentProblems } from '../src/core/html/safe.js';
import { probeVideo, sniffVideo } from '../src/core/video.js';
import { isWhole, rangeOf } from '../src/http/range.js';
import { previewMedia } from '../src/render/preview-media.js';
import { validate } from '../src/render/validate.js';
import { chrome, inPage, launch, listen } from './browser.js';
import { makeEnv, quickest, type Env } from './helpers.js';

const file = (name: string) => new Uint8Array(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const mp4 = file('clip.mp4'), webm = file('clip.webm');
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

let env: Env;
afterEach(() => { env?.close(); });
const upload = (path: string, data: Uint8Array) => env.run('media.upload', { path, alt: path, data: b64(data) });
const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#246' } }).webp().toBuffer();
const ATTRS = 'webm="/media/clip.webm" mp4="/media/clip.mp4" poster="/media/poster.webp"';

/** A site with the two clips, a wide and a tall poster, and these sections on its home page. */
async function site(sections: string[], locales = ['en']): Promise<void> {
  env = await makeEnv({ images: 'sharp', locales });
  for (const [path, data] of [['clip.webm', webm], ['clip.mp4', mp4], ['poster.webp', await picture(1280, 720)], ['tall.webp', await picture(720, 1280)]] as const) expect((await upload(path, data)).ok).toBe(true);
  await env.ok('sections.delete', { id: 'home-hero' });
  for (const [i, html] of sections.entries()) await env.ok('sections.create', { id: `s-${i}`, page: 'home', html: `<section class="kz-section"><div class="kz-container">${html}</div></section>` });
}
const issues = async () => { const r = await env.ok('validate', {}); return [...r.errors.map((x: any) => 'error ' + x.code), ...r.warnings.map((x: any) => x.code)].filter((c) => /video|^error/.test(c)); };
const home = async () => { await env.ok('publish', {}); return (await env.get('/')).text(); };

describe('files', () => {
  it('are known by their bytes, with the size of the picture', () => {
    expect([sniffVideo(mp4), sniffVideo(webm)]).toEqual(['video/mp4', 'video/webm']);
    expect(probeVideo(mp4, 'video/mp4')).toEqual({ width: 160, height: 90 });
    expect(probeVideo(webm, 'video/webm')).toEqual({ width: 160, height: 90 });
    const brand = (b: string) => { const c = mp4.slice(); c.set(Buffer.from(b), 8); return c; };
    for (const b of ['qt  ', 'M4A ', 'heic', 'avif']) expect(sniffVideo(brand(b)), b).toBeUndefined();
    expect(sniffVideo(new Uint8Array(webm).fill(0x6d, 20, 60)), 'mkv').toBeUndefined();
    expect(probeVideo(mp4.slice(0, 60), 'video/mp4')).toBeNull();
  });

  it('that are nothing but empty parts, or parts in parts, are given up at once', async () => {
    const head = (b: Uint8Array, n: number) => Buffer.from(b.subarray(0, n)), size = 15 * 1024 * 1024;
    const box = (n: number, type: string, body = Buffer.alloc(0)) => { const h = Buffer.alloc(8); h.writeUInt32BE(n, 0); h.write(type, 4); return Buffer.concat([h, body]); };
    const ftyp = head(mp4, mp4[3]!), empty = box(8, 'free'), room = Math.floor(size / 8) * 8;
    const ebml = head(webm, Buffer.from(webm).indexOf(Buffer.from([0x18, 0x53, 0x80, 0x67])));
    const files: [string, string, Buffer][] = [
      ['boxes', 'video/mp4', Buffer.concat([ftyp, Buffer.alloc(room, empty)])],
      ['boxes in moov', 'video/mp4', Buffer.concat([ftyp, box(0, 'moov', Buffer.alloc(room, empty))])],
      ['moov without an end', 'video/mp4', Buffer.concat([ftyp, Buffer.alloc(room, box(0, 'moov'))])],
      ['elements', 'video/webm', Buffer.concat([ebml, Buffer.alloc(size, Buffer.from([0xec, 0x80]))])],
      ['tracks in tracks', 'video/webm', Buffer.concat([ebml, Buffer.alloc(size, Buffer.from([0xae, 0xff]))])],
      ['a width of many bytes', 'video/webm', Buffer.concat([ebml, Buffer.from([0xb0, 0xff]), Buffer.alloc(size)])],
    ];
    for (const [what, type, file] of files) {
      expect(sniffVideo(file), what).toBe(type);
      expect(await quickest(() => expect(probeVideo(file, type), what).toBeNull()), what).toBeLessThan(1000);
    }
  });

  it('are stored with that size; a film of a phone (.mov) is refused with the way out', async () => {
    env = await makeEnv();
    expect((await upload('a/clip.mp4', mp4)).data).toMatchObject({ mime: 'video/mp4', width: 160, height: 90 });
    const mov = mp4.slice();
    mov.set(Buffer.from('qt  '), 8);
    const r = await upload('clip.mp4', mov);
    expect(r.ok).toBe(false);
    expect(r.error.fix).toContain('ffmpeg');
    expect((await upload('clip.webm', mp4)).ok, 'the name has to fit the bytes').toBe(false);
  });
});

describe('parts of a file', () => {
  it('a Range header is one part, none or the whole file', () => {
    const cases: [string | undefined, unknown][] = [
      ['bytes=0-9', { start: 0, end: 9 }], ['bytes=90-', { start: 90, end: 99 }], ['bytes=90-500', { start: 90, end: 99 }], ['bytes=-10', { start: 90, end: 99 }], ['bytes=-500', { start: 0, end: 99 }],
      ['bytes=100-', 'none'], ['bytes=-0', 'none'], ['bytes=9-3', 'none'],
      [undefined, undefined], ['bytes=-', undefined], ['bytes=0-1,5-6', undefined], ['lines=0-1', undefined], ['bytes=a-b', undefined],
    ];
    for (const [header, want] of cases) expect(rangeOf(header, 100), String(header)).toEqual(want);
    expect(rangeOf('bytes=0-', 0)).toBe('none');
    expect(['bytes 0-99/100', 'bytes 0-98/100', 'bytes 1-99/100', null].map(isWhole)).toEqual([true, false, false, false]);
  });

  it('come with 206 and the right bytes, wrong ones with 416', async () => {
    env = await makeEnv();
    await upload('clip.mp4', mp4);
    await env.ok('publish', {});
    const get = async (range: string, more = {}) => {
      const r = await env.get('/media/clip.mp4', undefined, { range, ...more });
      return { status: r.status, range: r.headers.get('content-range'), length: r.headers.get('content-length'), type: r.headers.get('content-type'), body: Buffer.from(await r.arrayBuffer()), etag: r.headers.get('etag')! };
    };
    const n = mp4.length;
    const part = await get('bytes=100-199');
    expect(part).toMatchObject({ status: 206, range: `bytes 100-199/${n}`, length: '100', type: 'video/mp4' });
    expect(part.body.equals(Buffer.from(mp4.slice(100, 200)))).toBe(true);
    expect((await get('bytes=-7')).body.equals(Buffer.from(mp4.slice(-7)))).toBe(true);
    expect(await get(`bytes=${n}-`)).toMatchObject({ status: 416, range: `bytes */${n}` });
    expect((await get('bytes=0-9', { 'if-range': part.etag })).status).toBe(206);
    expect((await get('bytes=0-9', { 'if-range': '"another"' })).status, 'the file was replaced since').toBe(200);
    const whole = await env.get('/media/clip.mp4');
    expect([whole.status, whole.headers.get('accept-ranges')]).toEqual([200, 'bytes']);
  });

  it('are cut out of the stored pieces of a Durable Object', async () => {
    const blob = new SqliteBlob(new NodeSqlite(':memory:'), 'files');
    const MB = 1024 * 1024;
    const big = Uint8Array.from({ length: 2 * MB + 500 }, (_, i) => (i * 31 + (i >> 9)) & 255);
    await blob.put('k', big);
    for (const [start, end] of [[0, 9], [MB - 5, MB + 5], [10, 2 * MB + 20], [2 * MB, big.length - 1]] as const) {
      const want = Buffer.from(big.slice(start, end + 1));
      expect(Buffer.from((await blob.get('k', { start, end }))!.body).equals(want), `get ${start}-${end}`).toBe(true);
      const s = await blob.stream!('k', { start, end });
      expect(Buffer.from(await new Response(s!.body as any).arrayBuffer()).equals(want), `stream ${start}-${end}`).toBe(true);
    }
  });
});

describe('on a page', () => {
  it('a loop is its poster, and a video in a template', async () => {
    await site([`<h1>Hi</h1><kz-video ${ATTRS} width="1280" height="720" alt="A clip" class="wide" id="v"></kz-video>`]);
    expect(await issues()).toEqual([]);
    const html = await home();
    expect(html).toMatch(/<div id="v" class="kz-video wide" style="--kz-v:1280\/720" data-kz-video><picture>/);
    expect(html).toMatch(/<img src="\/media\/poster\.webp" alt="A clip"[^>]*fetchpriority="high"/);
    const inner = /<template>(.*?)<\/template>/.exec(html)![1]!;
    expect(inner).toBe('<video muted loop playsinline tabindex="-1" aria-hidden="true" disablepictureinpicture><source src="/media/clip.webm" type="video/webm"><source src="/media/clip.mp4" type="video/mp4"></video>');
    expect(html).toContain('aria-label="Pause the video" data-play="Play the video"');
    expect(html).not.toContain('VideoObject');
  });

  it('phones get their own files and shape, further loops a lazy poster', async () => {
    await site(['<h1>Hi</h1><img src="/media/poster.webp" alt="First">', `<kz-video ${ATTRS} mobile-mp4="/media/clip.mp4" mobile-poster="/media/tall.webp" alt=""></kz-video>`]);
    expect(await issues()).toEqual([]);
    const html = await home();
    expect(html).toContain('style="--kz-v:1280/720;--kz-vm:720/1280"');
    expect(html).toContain('<source media="(max-width:767px)" src="/media/clip.mp4" type="video/mp4"><source src="/media/clip.webm"');
    expect(html).toMatch(/<picture><source media="\(max-width:767px\)" type="image\/avif"/);
    expect(html).toMatch(/<img src="\/media\/poster\.webp" alt=""[^>]*loading="lazy"/);
  });

  it('mobile-sizes says how wide the poster of phones is drawn, which is else the window', async () => {
    const phone = async (attrs: string) => {
      await site([`<h1>Hi</h1><kz-video ${ATTRS} mobile-poster="/media/tall.webp" sizes="50vw"${attrs} alt=""></kz-video>`]);
      const html = await home();
      env.close();
      expect(html).not.toContain('mobile-');
      return [...html.matchAll(/<source media="\(max-width:767px\)" type="image\/\w+"[^>]* sizes="([^"]*)" width="720" height="1280">/g)].map((m) => m[1]);
    };
    expect(await phone('')).toEqual(['100vw', '100vw']);
    expect(await phone(' mobile-sizes="(max-width: 480px) 60vw, 240px"')).toEqual(['(max-width: 480px) 60vw, 240px', '(max-width: 480px) 60vw, 240px']);
  });

  it('a player loads nothing by itself, and only one with a title is a VideoObject', async () => {
    await site([`<h1>Hi</h1><kz-video ${ATTRS} controls alt="Without title"></kz-video>`]);
    let html = await home();
    expect(html).toMatch(/<video controls playsinline preload="none" poster="data:image\/gif[^"]*" aria-label="Without title">/);
    expect(html).not.toContain('VideoObject');
    await env.ok('sections.create', { id: 'two', page: 'home', html: `<section class="kz-section"><div class="kz-container"><kz-video ${ATTRS} controls title="Our workshop" alt="A walk through it"></kz-video></div></section>` });
    html = await home();
    const ld = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].flatMap((m) => JSON.parse(m[1]!)).filter((x) => x['@type'] === 'VideoObject');
    expect(ld).toHaveLength(1);
    expect(ld[0]).toMatchObject({ name: 'Our workshop', description: 'A walk through it', contentUrl: expect.stringContaining('/media/clip.mp4'), thumbnailUrl: expect.stringContaining('/media/poster.webp') });
    expect(ld[0].uploadDate).toMatch(/^\d{4}-/);
  });

  it('in a draft preview on the address of another site every file says whose it is', async () => {
    await site([`<h1>Hi</h1><kz-video ${ATTRS} mobile-mp4="/media/clip.mp4" alt=""></kz-video><kz-video ${ATTRS} controls alt="Film"></kz-video>`]);
    const html = previewMedia(await home(), env.platform.site('demo').loadDraft(), { site: 'demo' });
    const files = [...html.matchAll(/<source[^>]* src="([^"]+)"/g)].map((m) => m[1]!);
    expect(files).toHaveLength(5);
    for (const f of files) expect(f).toMatch(/\?site=demo$/);
  });

  it('the empty poster of a player is a bitmap, and nothing else may stand there as data', () => {
    const codes = (html: string) => fragmentProblems(html).map((p) => p.code);
    expect(codes('<video poster="data:image/gif;base64,R0lGOD"></video>')).toEqual([]);
    for (const bad of ['data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html,x', 'javascript:alert(1)']) expect(codes(`<video poster="${bad}"></video>`), bad).toEqual(['unsafe_url']);
  });

  it('the button speaks the language of the page', async () => {
    await site([`<h1>Hi</h1><kz-video ${ATTRS} alt=""></kz-video>`], ['vi']);
    expect(await home()).toContain('aria-label="Tạm dừng video" data-play="Phát video"');
  });

  it('validate names what is missing', async () => {
    await site(['<h1>Hi</h1><kz-video mp4="/media/clip.mp4" alt=""></kz-video>']);
    expect(await issues()).toEqual(['video_no_poster']);
    const change = (html: string) => env.ok('sections.update', { id: 's-0', html: `<section data-kz-section="s-0" class="kz-section"><h1>Hi</h1>${html}</section>` });
    await change('<kz-video mp4="/media/no.mp4" poster="/media/poster.webp" alt=""></kz-video>');
    expect(await issues()).toEqual(['error video_missing']);
    await change('<kz-video mp4="/media/clip.webm" poster="/media/poster.webp" alt=""></kz-video>');
    expect(await issues()).toEqual(['error video_missing']);
    await change('<kz-video poster="/media/poster.webp" alt=""></kz-video>');
    expect(await issues()).toEqual(['error video_missing']);
    await change('<kz-video mp4="/media/clip.mp4" poster="/media/no.webp" alt=""></kz-video>');
    expect(await issues()).toEqual(['error image_missing']);
    await change(`<kz-video ${ATTRS} controls></kz-video>`);
    expect(await issues()).toEqual(['video_no_name']);
  });

  it('a loop above 4 MB is named in the first view only', async () => {
    await site([`<h1>Hi</h1><kz-video ${ATTRS} alt=""></kz-video>`, `<kz-video ${ATTRS} alt=""></kz-video>`]);
    const data = env.platform.site('demo').loadDraft();
    const m = data.media.get('clip.mp4')!;
    data.media.set('clip.mp4', { ...m, size: 5 * 1024 * 1024 });
    const heavy = () => validate(data, { origin: 'https://demo.test', now: new Date(), canTransform: true }).warnings.filter((x) => x.code === 'video_heavy');
    expect(heavy().map((x) => x.message)).toEqual(['The video clip.mp4 in the first view has 5.0 MB.']);
    data.pages.find((p) => p.id === 'home')!.sections = ['s-1'];
    expect(heavy()).toHaveLength(1);
    data.sections.set('s-0', '<section data-kz-section="s-0" class="kz-section"><h1>Hi</h1></section>');
    data.pages.find((p) => p.id === 'home')!.sections = ['s-0', 's-1'];
    expect(heavy()).toEqual([]);
  });
});

describe.skipIf(!chrome)('in a browser', () => {
  let browser: Browser;
  let stop: (() => Promise<void>) | undefined;
  beforeAll(async () => { browser = await launch(); });
  afterAll(() => browser?.close());
  afterEach(async () => { await stop?.(); stop = undefined; });

  /** Publishes, opens the page and hands over the video requests so far. */
  async function open(options: Parameters<typeof inPage>[1], fn: (page: Page, asked: string[]) => Promise<void>, before?: (page: Page) => Promise<void>) {
    const at = await listen(env);
    stop = at.stop;
    await inPage(browser, options, async (page) => {
      const asked: string[] = [];
      page.on('request', (r) => { if (/\.(mp4|webm)/.test(r.url())) asked.push(new URL(r.url()).pathname); });
      await before?.(page);
      await page.goto(at.url, { waitUntil: 'load' });
      await fn(page, asked);
    });
  }
  const state = (page: Page) => page.locator('video').first().evaluate((v: HTMLVideoElement) => ({ paused: v.paused, muted: v.muted, file: v.currentSrc.split('/').pop() }));
  const deep = () => `</div><div class="deep"></div><div class="kz-container">`;

  it('a loop plays silently while it is on the screen, and its button stops it with the keyboard', async () => {
    await site([`<h1>Hi</h1><kz-video ${ATTRS} alt="A clip"></kz-video>${deep()}<p id="end">End</p>`]);
    await env.ok('theme.setCss', { css: '.deep{height:3000px}' });
    await env.ok('publish', {});
    await open({}, async (page) => {
      const button = page.getByRole('button', { name: 'Pause the video' });
      await button.waitFor();
      expect(await state(page)).toEqual({ paused: false, muted: true, file: 'clip.webm' });
      await page.locator('#end').scrollIntoViewIfNeeded();
      await expect.poll(async () => (await state(page)).paused).toBe(true);
      await page.evaluate(() => scrollTo(0, 0));
      await expect.poll(async () => (await state(page)).paused).toBe(false);
      await button.focus();
      await page.keyboard.press('Enter');
      await expect.poll(async () => (await state(page)).paused).toBe(true);
      // Whoever stopped it finds it stopped when they come back.
      await page.locator('#end').scrollIntoViewIfNeeded();
      await page.evaluate(() => scrollTo(0, 0));
      await page.waitForTimeout(300);
      expect((await state(page)).paused).toBe(true);
      await page.getByRole('button', { name: 'Play the video' }).focus();
      await page.keyboard.press('Space');
      await expect.poll(async () => (await state(page)).paused).toBe(false);
      await button.waitFor();
    });
  });

  it('a file that cannot be decoded makes room for the next one, and the last one for the poster', async () => {
    await site([`<h1>Hi</h1><kz-video ${ATTRS} alt="A clip"></kz-video>`]);
    const broken = (b: Uint8Array, from: number) => b.slice().fill(0x5a, from, b.length - 40);
    await env.ok('media.upload', { path: 'clip.webm', overwrite: true, data: b64(broken(webm, 700)) });
    await env.ok('publish', {});
    await open({}, async (page) => {
      await expect.poll(async () => (await state(page)).file).toBe('clip.mp4');
      await page.getByRole('button', { name: 'Pause the video' }).waitFor();
      expect((await state(page)).paused).toBe(false);
    });
    await stop!();
    await env.ok('media.upload', { path: 'clip.mp4', overwrite: true, data: b64(broken(mp4, 1300)) });
    await env.ok('publish', {});
    await open({}, async (page) => {
      await expect.poll(() => page.locator('video').count()).toBe(0);
      expect(await page.locator('.kz-video-btn').count()).toBe(0);
      expect(await page.locator('.kz-video picture').evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
    });
  });

  it('a file that shows no picture and reports no error makes room for the next one; the last one is waited for', async () => {
    await site([`<h1>Hi</h1><kz-video ${ATTRS} alt="A clip"></kz-video>`]);
    await env.ok('publish', {});
    // An answer that never comes looks the same to the page as a file that the browser takes and never decodes.
    const silent = (what: string) => async (page: Page) => { await page.route(what, () => undefined); };
    await open({}, async (page, asked) => {
      await expect.poll(async () => (await state(page)).file, { timeout: 15_000 }).toBe('clip.mp4');
      await page.getByRole('button', { name: 'Pause the video' }).waitFor();
      expect(asked[0]).toBe('/media/clip.webm');
    }, silent('**/clip.webm'));
    await stop!();
    await open({}, async (page) => {
      await expect.poll(async () => (await state(page)).file, { timeout: 15_000 }).toBe('clip.mp4');
      await page.waitForTimeout(6000);
      expect(await page.locator('video').count()).toBe(1);
    }, silent('**/clip.*'));
  });

  it('it loads when it comes near the screen, the phone its own file', async () => {
    await site([`<h1>Hi</h1>${deep()}<kz-video webm="/media/clip.webm" poster="/media/poster.webp" mobile-mp4="/media/clip.mp4" mobile-poster="/media/tall.webp" alt=""></kz-video>`]);
    await env.ok('theme.setCss', { css: '.deep{height:3000px}' });
    await env.ok('publish', {});
    await open({ viewport: { width: 390, height: 800 } }, async (page, asked) => {
      await page.waitForTimeout(400);
      expect(asked).toEqual([]);
      const box = await page.locator('.kz-video').evaluate((el) => el.getBoundingClientRect().height / el.getBoundingClientRect().width);
      expect(box).toBeCloseTo(1280 / 720, 1);
      await page.locator('.kz-video').scrollIntoViewIfNeeded();
      await page.getByRole('button', { name: 'Pause the video' }).waitFor();
      expect(new Set(asked)).toEqual(new Set(['/media/clip.mp4']));
    });
  });

  it.each([
    ['reduced motion', { reducedMotion: 'reduce' as const }], ['Save-Data', {}], ['no JavaScript', { javaScriptEnabled: false }],
  ])('with %s only the poster comes', async (name, options) => {
    await site([`<h1>Hi</h1><kz-video ${ATTRS} alt="A clip"></kz-video>`]);
    await env.ok('publish', {});
    await open(options, async (page, asked) => {
      await page.waitForTimeout(500);
      expect(asked).toEqual([]);
      expect(await page.locator('.kz-video img').isVisible()).toBe(true);
      expect(await page.locator('.kz-video-btn').isVisible()).toBe(false);
    }, name === 'Save-Data' ? async (page) => { await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } })); } : undefined);
  });

  it('a player asks for the film only when it is started', async () => {
    await site([`<h1>Hi</h1><kz-video ${ATTRS} controls title="Our workshop"></kz-video>`]);
    await env.ok('publish', {});
    await open({}, async (page, asked) => {
      await page.waitForTimeout(400);
      expect(asked).toEqual([]);
      await page.locator('video').evaluate((v: HTMLVideoElement) => v.play());
      expect(asked[0]).toBe('/media/clip.webm');
    });
  });

  it('a player without a poster shows the first moment of the film and how long it is, and does not start it', async () => {
    await site(['<h1>Hi</h1><kz-video mp4="/media/clip.mp4" controls title="Our workshop"></kz-video>']);
    expect((await env.ok('validate')).warnings.filter((x: any) => x.code === 'video_no_poster').map((x: any) => x.message)).toEqual([expect.stringContaining('shows the first moment')]);
    await env.ok('publish', {});
    await open({}, async (page, asked) => {
      const film = page.locator('video');
      // 2: the frame at this moment is there.
      await expect.poll(() => film.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2);
      expect(await film.evaluate((v: HTMLVideoElement) => [v.paused, v.currentTime < 0.1, v.duration > 0.1])).toEqual([true, true, true]);
      expect(new Set(asked)).toEqual(new Set(['/media/clip.mp4']));
    });
  });

  it('as the ground of a section it fills it, with the button on top', async () => {
    await site(['<h1>Hi</h1>']);
    await env.ok('sections.update', { id: 's-0', html: `<section data-kz-section="s-0" class="kz-section kz-hero cover"><div class="kz-cover-bg"><kz-video ${ATTRS} alt=""></kz-video></div><div class="kz-container"><h1>Hi</h1></div></section>` });
    await env.ok('publish', {});
    await open({}, async (page) => {
      await page.getByRole('button', { name: 'Pause the video' }).click();
      expect((await state(page)).paused).toBe(true);
      const size = (sel: string) => page.locator(sel).first().evaluate((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
      expect(await size('video')).toEqual(await size('.kz-hero'));
    });
  });
});
