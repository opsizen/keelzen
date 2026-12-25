import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { emptyFor, twinsIn } from '../src/adapters/node/copy-folder.js';
import { exportSite } from '../src/export/static.js';
import { sha256Hex } from '../src/core/sha256.js';
import { makeEnv, whenMade, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

function mcp(e: Env, token: string) {
  let id = 0;
  return async (method: string, params: unknown = {}) => {
    const res = await e.app.request('/mcp', {
      method: 'POST',
      headers: { host: 'demo.test', authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as any;
  };
}

describe('MCP over HTTP', () => {
  it('an agent token builds, styles and publishes a page; the public site shows it', async () => {
    env = await makeEnv();
    const call = mcp(env, env.token(['publish']));
    const init = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(init.result.serverInfo.name).toBe('keelzen');
    const list = await call('tools/list');
    const names: string[] = list.result.tools.map((t: { name: string }) => t.name);
    for (const n of ['pages_create', 'sections_create', 'sections_patch', 'tokens_update', 'media_upload', 'publish', 'rollback', 'validate', 'site_guide']) expect(names).toContain(n);
    expect(names).not.toContain('site_create'); // it needs admin
    const tool = async (name: string, args: unknown) => {
      const r = await call('tools/call', { name, arguments: args });
      expect(r.result.isError, JSON.stringify(r.result.structuredContent)).toBe(false);
      return r.result.structuredContent.data;
    };
    await tool('pages_create', { slug: 'services', title: 'Services', seo: { description: 'Manicures and pedicures.' } });
    await tool('sections_create', { id: 'svc-hero', page: 'services', html: '<section data-kz-section="svc-hero" class="kz-section kz-hero"><div class="kz-container kz-stack"><h1>Gel manicure from <kz-money value="35"></kz-money></h1></div></section>' });
    await tool('sections_patch', { id: 'svc-hero', ops: [{ op: 'insertHTML', path: '0', position: 'append', html: '<p class="kz-lead">Walk-ins welcome.</p>' }] });
    expect((await call('tools/call', { name: 'tokens_update', arguments: { patch: { color: { primary: '#8a6624' } } } })).result.isError).toBe(true); // unknown top-level key
    await tool('tokens_update', { patch: { colors: { primary: '#8a6624' } } });
    const v = await tool('validate', {});
    expect(v.ok).toBe(true);
    const p = await tool('publish', { message: 'Services page' });
    expect(p.snapshot).toBe(1);
    const html = await (await env.get('/services')).text();
    expect(html).toContain('Gel manicure from $35');
    expect(html).toContain('Walk-ins welcome.');
    expect(html).toContain('#8a6624');
    const bad = await call('tools/call', { name: 'sections_create', arguments: { html: '<section data-kz-section="x"><script>1</script></section>' } });
    expect(bad.result.isError).toBe(true);
    expect(bad.result.structuredContent.error.fix).toBeTruthy();
  });

  it('serves the agent skill guide', async () => {
    env = await makeEnv();
    const r = await env.get('/_kz/agent/SKILL.md');
    expect(r.status).toBe(200);
    const md = await r.text();
    expect(md).toContain('/mcp');
    expect(md).toMatch(/publish/);
  });
});

describe('media and images', () => {
  it('base64 upload, <picture> with avif/webp variants, variants served on demand', async () => {
    env = await makeEnv({ images: 'sharp' });
    const png = await sharp({ create: { width: 1000, height: 600, channels: 3, background: { r: 200, g: 150, b: 90 } } }).png().toBuffer();
    const up = await env.ok('media.upload', { data: png.toString('base64'), path: 'salon/front.png', alt: 'Salon front' });
    expect(up.width ?? up.item?.width).toBe(1000);
    await env.ok('sections.update', { id: 'home-hero', html: '<section data-kz-section="home-hero" class="kz-section kz-hero"><div class="kz-container"><h1>Hi</h1><img src="/media/salon/front.png"></div></section>' });
    await env.ok('publish', {});
    const html = await (await env.get('/')).text();
    expect(html).toContain('<picture>');
    expect(html).toContain('type="image/avif"');
    expect(html).toContain('alt="Salon front"');
    expect(html).toContain('width="1000" height="600"');
    const m = /\/media\/_v\/[a-f0-9]{16}\/800\.webp/.exec(html);
    expect(m).toBeTruthy();
    const vr = await whenMade(() => env!.get(m![0]));
    expect(vr.status).toBe(200);
    expect(vr.headers.get('content-type')).toBe('image/webp');
    const meta = await sharp(Buffer.from(await vr.arrayBuffer())).metadata();
    expect(meta.width).toBe(800);
    expect((await env.get('/media/salon/front.png')).status).toBe(200);
  });

  it('rejects files that are not what they claim', async () => {
    env = await makeEnv();
    const r = await env.run('media.upload', { data: Buffer.from('<html>not an image</html>').toString('base64'), path: 'x.png' });
    expect(r.ok).toBe(false);
  });
});

describe('static export', () => {
  it('writes pages, sitemap, robots, llms.txt and _redirects; two exports are byte-identical', async () => {
    env = await makeEnv({ locales: ['en', 'vi'] });
    await env.ok('pages.create', { slug: 'about', title: 'About' });
    await env.ok('redirects.set', { from: '/old', to: '/about' });
    await env.ok('publish', {});
    const run = async () => {
      const files = new Map<string, string>();
      await exportSite(env!.platform, 'demo', async (p, body) => { files.set(p, sha256Hex(typeof body === 'string' ? new TextEncoder().encode(body) : body)); }, { origin: 'https://demo.test' });
      return files;
    };
    const a = await run();
    await new Promise((r) => setTimeout(r, 20));
    const b = await run();
    for (const f of ['index.html', 'about.html', 'vi.html', '404.html', 'sitemap.xml', 'robots.txt', 'llms.txt', '_redirects', '_kz/site.js']) expect(a.has(f), f).toBe(true);
    expect([...a.entries()]).toEqual([...b.entries()]);
  });

  it('a disk that takes two names for one when only their capitals differ gets no copy, and the former one stays', async () => {
    env = await makeEnv();
    await env.ok('blog.setup');
    await env.ok('entries.create', { type: 'article', title: 'Old', path: '/Blog/old', fields: { body: '<p>Old</p>' } });
    await env.ok('publish', { force: true });
    const dir = path.join(env.dir, 'copy'), written: string[] = [];
    const copy = (oneForBoth: boolean) => exportSite(env!.platform, 'demo', async (p) => { written.push(p); }, { before: (files) => emptyFor(dir, files, () => oneForBoth) });
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'index.html'), 'the former copy');
    await expect(copy(true)).rejects.toMatchObject({ code: 'capitals_only', data: { path: '/Blog/old', to: expect.stringMatching(/^\/blog\//) } });
    expect([written, fs.readdirSync(dir)]).toEqual([[], ['index.html']]);
    await copy(false);
    expect(written).toEqual(expect.arrayContaining(['Blog/old.html', 'blog/feed.xml']));
    expect(fs.readdirSync(dir)).toEqual([]);
    expect([twinsIn(['media/Photo.jpg', 'media/photo.jpg']), twinsIn(['Blog.html', 'blog/a.html', 'blog/a/b.html'])]).toEqual([['media/Photo.jpg', 'media/photo.jpg'], undefined]);
  });
});
