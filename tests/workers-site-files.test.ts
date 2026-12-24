// Fonts and scripts of a site in the real Workers runtime: Brotli, R2 or SQLite blobs, and what the cache at the edge may keep.
import fs from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { setUp, simDir, startSim, type Sim } from './workers-sim.js';
import { fontFile } from './font-file.js';

let sim: Sim | undefined, clean = () => {};
afterEach(async () => { await sim?.stop(); clean(); sim = undefined; });

it('reads an uploaded font, shows it and a script on the page and in the preview, and keeps no draft in the cache', async () => {
  const at = simDir();
  clean = at.clean;
  sim = await startSim(at.dir);
  const token = await setUp(sim.url);
  const ok = async (cmd: string, input: object = {}) => { const r = await sim!.cmd(token, cmd, input); expect(r.ok, `${cmd} ${JSON.stringify(r.error)}`).toBe(true); return r.data; };
  const get = async (url: string, headers = {}) => { const r = await fetch(sim!.url + url, { headers }); return { status: r.status, type: r.headers.get('content-type'), cache: r.headers.get('cache-control'), body: Buffer.from(await r.arrayBuffer()) }; };

  // A real font: what is in it is larger than one step of the runtime's Brotli.
  const real = fs.readFileSync('assets/fonts/inter-latin-400-normal.woff2').toString('base64');
  expect(await ok('fonts.upload', { family: 'real-sans', data: real, category: 'sans-serif' })).toMatchObject({ family: 'Inter Site', weights: [400] });
  const body = fontFile({ name: 'Brand Sans', license: 'OFL', weight: [200, 800] });
  expect(await ok('fonts.upload', { family: 'brand-sans', data: body.toString('base64') })).toMatchObject({ id: 'brand-sans', files: [{ weight: [200, 800], style: 'normal' }] });
  await ok('tokens.update', { patch: { fonts: { heading: { family: 'brand-sans', weight: 700 } } } });
  const code = "customElements.define('my-logo', class extends HTMLElement {});";
  await ok('scripts.set', { id: 'logo', code });
  const [home] = (await ok('pages.list')).pages;
  await ok('sections.create', { page: home.id, html: '<section class="kz-section"><h2>Fresh bread</h2><my-logo></my-logo></section>' });

  const files = (html: string) => [...new Set([...html.matchAll(/\/_kz\/site\/[^"')\s]+/g)].map((m) => m[0].replace(/&amp;/g, '&')))].sort();
  const preview = files((await get('/_kz/preview/', { authorization: `Bearer ${token}` })).body.toString());
  expect(preview.map((u) => u.replace(/\.[0-9a-f]{16}|=.*/g, ''))).toEqual(['/_kz/site/brand-sans.woff2?ticket', '/_kz/site/logo.js?ticket']);
  for (const url of preview) {
    expect(await get(url)).toMatchObject({ status: 200, cache: 'no-store' });
    expect((await get(url.split('?')[0]!)).status).toBe(404);
  }
  await ok('publish');
  const page = files((await get('/')).body.toString());
  expect(page).toEqual(preview.map((u) => u.split('?')[0]));
  // Twice: the second answer may come from the cache.
  for (let i = 0; i < 2; i++) {
    const [font, js] = [await get(page[0]!), await get(page[1]!)];
    expect([font.status, font.type, font.cache, font.body.equals(body)]).toEqual([200, 'font/woff2', 'public, max-age=31536000, immutable', true]);
    expect([js.status, js.type, js.body.toString()]).toEqual([200, 'text/javascript; charset=utf-8', code]);
    expect(await get(`${page[1]}?ticket=x`)).toMatchObject({ status: 200, cache: 'no-store' });
  }
  // Off the site after the publish, also where the cache had it: pages no longer name it.
  await ok('scripts.delete', { id: 'logo' });
  await ok('publish');
  expect(files((await get('/')).body.toString())).toEqual([page[0]]);
}, 120_000);
