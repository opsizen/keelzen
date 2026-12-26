import { generateKeyPairSync, sign } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { dangerousUrl, vectorsInDocument, vectorsInFragment } from '../src/core/html/safe.js';
import { isPrivateAddress, assertPublicHttpUrl } from '../src/core/net.js';
import { hasScope } from '../src/core/instance.js';
import { NodeFetcher } from '../src/adapters/node/fetch.js';
import { makeEnv, hero, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const codes = (html: string) => vectorsInFragment(html).map((v) => v.code).sort();

describe('sanitizer: script vectors', () => {
  it('finds scripts, handlers, style, unsafe URLs, srcdoc, unsafe tags, meta refresh and SMIL', () => {
    expect(codes('<script>alert(1)</script>')).toEqual(['script_tag']);
    expect(codes('<img src="/a.jpg" onerror="x()">')).toEqual(['inline_handler']);
    expect(codes('<p style="color:red">x</p>')).toEqual(['inline_style']);
    expect(codes('<style>p{}</style>')).toEqual(['style_tag']);
    expect(codes('<a href="java\tscript:alert(1)">x</a>')).toEqual(['unsafe_url']);
    expect(codes('<a href="data:text/html,<b>x</b>">x</a>')).toEqual(['unsafe_url']);
    expect(codes('<iframe srcdoc="<script>1</script>"></iframe>')).toContain('iframe_srcdoc');
    for (const t of ['<object data="/x"></object>', '<embed src="/x">', '<base href="/">', '<link rel="stylesheet" href="/x.css">']) expect(codes(t)).toContain('unsafe_tag');
    expect(vectorsInDocument('<html><head><meta http-equiv="refresh" content="0;url=/x"></head><body></body></html>').map((v) => v.code)).toContain('meta_refresh');
    expect(codes('<svg><a><animate attributeName="href" values="javascript:alert(1)"/></a></svg>').length).toBeGreaterThan(0);
    expect(codes('<form action="javascript:x()"><button formaction="javascript:y()">x</button></form>')).toEqual(['unsafe_url', 'unsafe_url']);
  });

  it('allows normal markup, platform JSON-LD and bitmap data images', () => {
    expect(codes('<a href="/contact" class="kz-btn">Contact</a><img src="data:image/png;base64,iVBORw0KGgo=" alt="">')).toEqual([]);
    // JSON-LD is a platform script: allowed in rendered pages, but content sections still may not carry it (seo.set schema does).
    expect(vectorsInDocument('<html><head></head><body><script type="application/ld+json">{"@type":"Thing"}</script></body></html>', { platform: true })).toEqual([]);
    expect(codes('<script type="application/ld+json">{}</script>')).toEqual(['script_tag']);
    expect(dangerousUrl('https://example.com/?q=javascript:')).toBe(false);
    expect(dangerousUrl('JaVaScRiPt:alert(1)')).toBe(true);
    expect(dangerousUrl('\u200bjavascript:alert(1)')).toBe(true);
  });

  it('sections.create / sections.update refuse vectors with a fix', async () => {
    env = await makeEnv();
    for (const bad of ['<script>x()</script>', '<img src="/a.jpg" onerror="x()">', '<p style="color:red">x</p>', '<a href="javascript:x()">x</a>', '<iframe srcdoc="<b>x</b>"></iframe>']) {
      const r = await env.run('sections.create', { id: 'evil', html: hero('evil', 'Hi', bad) });
      expect(r.ok, bad).toBe(false);
      expect(r.error.fix.length).toBeGreaterThan(5);
    }
    const r = await env.run('sections.update', { id: 'home-hero', html: hero('home-hero', 'x', '<script>1</script>') });
    expect(r.ok).toBe(false);
  });

  it('menus and redirects refuse javascript: URLs at save time', async () => {
    env = await makeEnv();
    expect((await env.run('menus.set', { name: 'main', items: [{ label: 'x', href: 'javascript:alert(1)' }] })).ok).toBe(false);
    expect((await env.run('redirects.set', { from: '/old', to: 'javascript:alert(1)' })).ok).toBe(false);
  });

  it('the canonical address of a page is a path or a web address', async () => {
    env = await makeEnv();
    const set = (canonical: string | null) => env!.run('seo.set', { page: 'home', patch: { canonical } });
    for (const bad of ['javascript:alert(1)', '//example.com/', 'services', 'data:text/html,x']) expect((await set(bad)).error, bad).toMatchObject({ code: 'invalid_link', field: 'patch.canonical', fix: expect.stringContaining('https://') });
    for (const good of ['/services', 'https://example.com/roses', null]) expect((await set(good)).ok, String(good)).toBe(true);
  });

  it('pages and entries refuse the same in seo as seo.set, and check only what is sent', async () => {
    env = await makeEnv();
    await env.ok('types.set', { id: 'service', def: { name: 'Service', fields: [], url: '/services/{slug}' } });
    await env.ok('entries.create', { type: 'service', title: 'Brakes' });
    const calls: [string, object][] = [['pages.create', { slug: 'about', title: 'About' }], ['pages.update', { id: 'home' }], ['entries.create', { type: 'service', title: 'Tires' }], ['entries.update', { id: 'service-brakes' }]];
    const bad: [object, string, string][] = [
      [{ image: 'ftp://example.com/x.png' }, 'invalid_image', 'seo.image'], [{ image: 'home/x.png' }, 'invalid_image', 'seo.image'],
      [{ canonical: 'javascript:alert(1)' }, 'invalid_link', 'seo.canonical'], [{ schema: [{ name: 'x' }] }, 'invalid_schema', 'seo.schema'],
    ];
    for (const [cmd, input] of calls) for (const [seo, code, field] of bad) expect((await env.run(cmd, { ...input, seo })).error, `${cmd} ${JSON.stringify(seo)}`).toMatchObject({ code, field });
    expect([(await env.ok('pages.list')).pages.length, (await env.ok('entries.list', { type: 'service' })).entries.length]).toEqual([1, 1]);
    const good = { image: 'https://example.com/x.png', canonical: '/services', schema: [{ '@type': 'Service', name: 'x' }] };
    for (const [cmd, input] of calls) await env.ok(cmd, { ...input, seo: good });

    // What is stored from before does not stand in the way of another change, and can be taken out.
    const site = env.platform.site('demo');
    site.putPage('test', { ...site.page('home')!, seo: { image: 'ftp://example.com/old.png' } });
    await env.ok('pages.update', { id: 'home', seo: { description: 'New.' } });
    await env.ok('seo.set', { page: 'home', patch: { title: 'New' } });
    expect((await env.ok('pages.get', { id: 'home' })).seo).toMatchObject({ image: 'ftp://example.com/old.png', description: 'New.', title: 'New' });
    await env.ok('pages.update', { id: 'home', seo: { image: null } });
    expect((await env.ok('pages.get', { id: 'home' })).seo).not.toHaveProperty('image');
  });

  it('links in the settings refuse javascript: and other schemes at save time; those from before stay, and an undo brings them back', async () => {
    env = await makeEnv();
    const bad: [string, (href: string) => unknown, string[]][] = [
      ['business.sameAs', (x) => ({ business: { sameAs: ['https://example.com/rose', x] } }), ['javascript:alert(1)', 'JavaScript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', 'ftp://example.com/', 'mailto:ann@example.com', 'vbscript:x']],
      ['logo.src', (x) => ({ logo: { src: x } }), ['javascript:alert(1)', ' javascript:alert(1)', 'data:text/html,x', 'file:///a.png']],
      ['seo.image', (x) => ({ seo: { image: x } }), ['javascript:alert(1)', 'data:image/png;base64,AA==', 'ftp://example.com/a.png']],
      ['header.cta.href', (x) => ({ header: { cta: { label: 'Book', href: x } } }), ['javascript:alert(1)', 'data:text/html,x']],
      ['dock.cta.href', (x) => ({ dock: { cta: { label: 'Book', href: x } } }), ['javascript:alert(1)']],
      ['announcement.href', (x) => ({ announcement: { text: 'New', href: x } }), ['javascript:alert(1)']],
      ['business.directionsUrl', (x) => ({ business: { directionsUrl: x } }), ['javascript:alert(1)']],
      ['business.mapEmbed', (x) => ({ business: { mapEmbed: x } }), ['javascript:alert(1)', 'http://example.com/map']],
    ];
    const before = JSON.stringify((await env.ok('site.get')).settings);
    for (const [field, patch, values] of bad) for (const value of values) {
      const r = await env.run('site.update', { patch: patch(value) });
      expect(r.ok, `${field} ${value}`).toBe(false);
      expect(r.error.issues?.[0]?.field ?? r.error.field, `${field} ${value}`).toContain(field);
      expect(r.error.fix.length).toBeGreaterThan(5);
    }
    expect(JSON.stringify((await env.ok('site.get')).settings)).toBe(before);
    await env.ok('site.update', { patch: { business: { sameAs: ['https://example.com/rose', 'http://example.com/'] }, logo: { src: '/media/logo.svg' }, seo: { image: 'https://example.com/share.png' } } });

    // Stored by an older version.
    const site = env.platform.site('demo');
    const old = { ...site.settings(), business: { type: 'LocalBusiness', sameAs: ['javascript:alert(1)'] } };
    site.db.run("UPDATE meta SET value=? WHERE key='settings'", JSON.stringify(old));
    await env.ok('site.update', { patch: { tagline: 'Roses' } });
    expect((await env.run('site.update', { patch: { business: { sameAs: ['javascript:alert(1)', 'javascript:alert(2)'] } } })).ok).toBe(false);
    await env.ok('site.update', { patch: { business: { sameAs: null } } });
    await env.ok('undo');
    expect((await env.ok('site.get')).settings.business.sameAs).toEqual(['javascript:alert(1)']);
  });

  it('theme CSS cannot break out of <style>', async () => {
    env = await makeEnv();
    await env.ok('theme.setCss', { css: '.x{color:red}</style><script>alert(1)</script>' }).catch(() => undefined);
    await env.ok('publish', {});
    const html = await (await env.get('/')).text();
    expect(html).not.toMatch(/<\/style><script>alert/);
  });

  it('theme CSS takes scroll-behavior and its like, and not the old property that ran a script', async () => {
    env = await makeEnv();
    for (const css of ['html{scroll-behavior:smooth}', '.x{overscroll-behavior : contain;overscroll-behavior-x:none}', '.x{transition-behavior:allow-discrete}', ':root{--my-behavior:1}']) {
      expect(await env.run('theme.setCss', { css }), css).toMatchObject({ ok: true });
    }
    for (const css of ['.x{behavior:url(/media/a.htc)}', '.x{color:red;BEHAVIOR : url(#default#time2)}', '.x{/**/behavior:url(#x)}', '.x{*behavior:url(#x)}']) {
      expect((await env.run('theme.setCss', { css })).error, css).toMatchObject({ code: 'unsafe_css', message: 'The stylesheet contains script-like values.' });
    }
  });

  it('theme CSS loads pictures of the site, with or without quotes, and nothing from elsewhere', async () => {
    env = await makeEnv();
    await env.ok('media.upload', { path: 'a.svg', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>').toString('base64') });
    const good = ['/media/a.svg', '"/media/a.svg"', "'/media/a.svg'", ' "/media/a.svg" ', ' /media/a.svg ', '"data:image/png;base64,AA=="', "'#dots'"];
    for (const address of good) expect(await env.run('theme.setCss', { css: `.x{background:url(${address})}` }), address).toMatchObject({ ok: true });
    // A picture written into the stylesheet can hold brackets, quotes and addresses of its own, all of them inside its string.
    const drawn = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Cpath fill='url(%23g)' transform='rotate(45)' d='M0 0h8v8'/%3E%3C/svg%3E";
    for (const [q, address] of [['"', drawn], ["'", drawn.replaceAll("'", '"')], ['"', drawn.replaceAll('%3C', '<').replaceAll('%3E', '>').replaceAll('%23', '#')]] as const) {
      expect(await env.run('theme.setCss', { css: `.x{mask:url(${q}${address}${q}) center/contain no-repeat}` }), address).toMatchObject({ ok: true });
      const r = await env.run('theme.setCss', { css: `.x{background:url(${q}${address}${q}),url(${q}https://example.com/a.jpg${q})}` });
      expect(r.error, address).toMatchObject({ code: 'unsafe_css', message: 'The stylesheet loads "https://example.com/a.jpg", which is not under /media/.' });
    }
    const foreign = ['https://example.com/a.jpg', '//example.com/a.jpg', 'media/a.svg', '/other/a.svg', 'data:text/html,x', 'https://example.com/media/a.svg'];
    for (const address of foreign) {
      for (const q of ['', '"', "'", ' ', '" ', ' "']) {
        const r = await env.run('theme.setCss', { css: `.a{background:url("/media/a.svg")}.x{background:URL(${q}${address}${q.trim()})}` });
        expect(r.error, q + address).toMatchObject({ code: 'unsafe_css', message: `The stylesheet loads "${address}", which is not under /media/.`, fix: expect.stringContaining('url("/media/a.jpg")') });
      }
    }
    // image-set() takes an address as a string as well.
    const sets = [
      'image-set("https://example.com/a.jpg" 1x)', "image-set('https://example.com/a.jpg' 1x, '/media/a.svg' 2x)", '-webkit-image-set("https://example.com/a.jpg" 1x)', 'IMAGE-SET( "https://example.com/a.jpg" type("image/avif") 1x )',
      'image-set("/media/a.svg" 1x,/* 2x */"https://example.com/a.jpg" 2x)', 'image-set(url("https://example.com/a.jpg") 1x)', 'image-set("https:\\2f\\2f example.com/a.jpg" 1x)', 'im\\61ge-set("https://example.com/a.jpg" 1x)',
      'cross-fade(image-set("https://example.com/a.jpg" 1x), url("/media/a.svg"))', '-webkit-image-set(var(--a) 1x, "https://example.com/a.jpg" 2x)',
    ];
    for (const set of sets) {
      const r = await env.run('theme.setCss', { css: `.a{content:"https://example.com/"}.x{background-image:${set}}` });
      expect(r.error, set).toMatchObject({ code: 'unsafe_css', message: 'The stylesheet loads "https://example.com/a.jpg", which is not under /media/.', fix: expect.stringContaining('url("/media/a.jpg")') });
    }
    // So do image(), cross-fade() and src(), and a variable can stand for a string that nobody checked.
    for (const f of ['image("https://example.com/a.jpg")', 'cross-fade("https://example.com/a.jpg", url("/media/a.svg"))', 'src("https://example.com/a.jpg")', '-webkit-cross-fade("https://example.com/a.jpg", url(/media/a.svg), 50%)']) {
      expect((await env.run('theme.setCss', { css: `.x{background:${f}}` })).error, f).toMatchObject({ code: 'unsafe_css', message: 'The stylesheet loads "https://example.com/a.jpg", which is not under /media/.' });
    }
    for (const [f, uses] of [['image-set(var(--u) 1x)', 'var() in image-set()'], ['image-set("/media/a.svg" 1x, (var( --u, "/media/a.svg" )) 2x)', 'var() in image-set()'], ['src(var(--u))', 'var() in src()'], ['image(VAR(--u))', 'var() in image()'],
      ['cross-fade(v\\61r(--u), url("/media/a.svg"))', 'var() in cross-fade()'], ['image-set(--mine() 1x)', '--mine() in image-set()'], ['src(attr(data-u))', 'attr() in src()'], ['url(/media/a.svg), image-set(image(var(--u)) 1x)', 'var() in image()']] as const) {
      expect((await env.run('theme.setCss', { css: `:root{--u:"https://example.com/a.jpg"}.x{background:${f}}` })).error, f).toMatchObject({ code: 'unsafe_css', message: `The stylesheet uses ${uses}, which hides the address that is loaded.` });
    }
    await env.ok('theme.setCss', { css: '.x{color:var(--kz-ink);background:image-set(linear-gradient(var(--kz-brand),#fff) 1x),url("/media/a.svg") var(--at)}@font-face{font-family:X;src:url("/media/x.woff2") format("woff2")}' });
    await env.ok('theme.setCss', { css: '.x{background:image-set("/media/a.svg" type("image/svg+xml") 1x,url("/media/a.svg") 2x)}.y::before{content:"image-set(\\"https://example.com/a.jpg\\" 1x)"}/* image-set("https://example.com/a.jpg" 1x) */' });

    await env.ok('theme.setCss', { css: '.x{background:url("/media/a.svg")}.y{background:url(\'/media/a.svg\')}' });
    await env.ok('publish', {});
    expect(await (await env.get('/')).text()).toContain('.x{background:url("/media/a.svg")}.y{background:url(\'/media/a.svg\')}');
  });
});

describe('SSRF', () => {
  it('classifies private, loopback, link-local, CGNAT, ULA, mapped and multicast addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1']) expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it('refuses private hosts, integer IPs, dotless names and non-http schemes', () => {
    for (const u of ['http://127.0.0.1/x', 'http://2130706433/x', 'http://localhost/x', 'file:///etc/passwd', 'http://[::1]/x', 'http://intranet/x']) expect(() => assertPublicHttpUrl(u), u).toThrow();
    expect(assertPublicHttpUrl('https://example.com/a.jpg').hostname).toBe('example.com');
  });

  it('names that resolve to a private address are blocked before connecting', async () => {
    const f = new NodeFetcher({ resolve: async () => [{ address: '10.0.0.5', family: 4 }, { address: '93.184.216.34', family: 4 }] });
    await expect(f.safeFetch('http://evil.example/a.jpg', { maxBytes: 1000 })).rejects.toMatchObject({ code: 'url_forbidden' });
  });

  it('gives a sign-in to no other website that a redirect leads to', async () => {
    const got: (string | undefined)[] = [];
    const servers = [1, 2].map(() => http.createServer((req, res) => {
      got.push(req.headers.authorization);
      if (req.url === '/x') res.writeHead(302, { location: '/y' }).end(); else if (req.url === '/y') res.writeHead(302, { location: at(1) }).end(); else res.end('hello');
    }));
    const at = (i: number) => `http://127.0.0.1:${(servers[i]!.address() as AddressInfo).port}/`;
    await Promise.all(servers.map((s) => new Promise<void>((done) => s.listen(0, '127.0.0.1', done))));
    try {
      await new NodeFetcher({ allowPrivate: true }).safeFetch(`${at(0)}x`, { headers: { authorization: 'Basic eA==' } });
      expect(got).toEqual(['Basic eA==', 'Basic eA==', undefined]);
    } finally { servers.forEach((s) => s.close()); }
  });

  it('names what is wrong with a certificate, and nothing else of a connection that fails', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), hex = (x: string) => Buffer.from(x, 'hex');
    const der = (tag: number, ...parts: Buffer[]) => { const b = Buffer.concat(parts), n = b.length; return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : [tag, 0x82, n >> 8, n & 255]), b]); };
    /** A certificate that somebody has signed himself, until some year. */
    const signed = (until: string) => {
      const how = der(0x30, hex('06082a8648ce3d040302')), name = der(0x30, der(0x31, der(0x30, hex('0603550403'), der(0x0c, Buffer.from('old.example'))))), day = (x: string) => der(0x17, Buffer.from(`${x}0101000000Z`));
      const says = der(0x30, der(0xa0, hex('020102')), hex('020101'), how, name, der(0x30, day('20'), day(until)), name, publicKey.export({ type: 'spki', format: 'der' }));
      return `-----BEGIN CERTIFICATE-----\n${der(0x30, says, how, der(0x03, hex('00'), sign('sha256', says, privateKey))).toString('base64')}\n-----END CERTIFICATE-----`;
    };
    const servers = [...['49', '21'].map((until) => https.createServer({ key: privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: signed(until) }, (_, res) => res.end('hello'))), http.createServer((_, res) => res.end('hello'))];
    await Promise.all(servers.map((s) => new Promise<void>((done) => s.listen(0, '127.0.0.1', done))));
    try {
      const said = await Promise.all([...servers.map((s) => (s.address() as AddressInfo).port), 9].map((port) => new NodeFetcher({ allowPrivate: true }).safeFetch(`https://127.0.0.1:${port}/`).catch((e) => [e.message, e.data])));
      expect(said).toEqual([
        ['Could not fetch the URL (its certificate is signed by nobody who is known).', { why: 'its certificate is signed by nobody who is known' }], ['Could not fetch the URL (its certificate has run out).', { why: 'its certificate has run out' }],
        ...[1, 2].map(() => ['Could not fetch the URL (could not connect or timed out).', undefined]),
      ]);
    } finally { servers.forEach((s) => s.close()); }
  });

  it('media.upload by URL is refused for internal targets', async () => {
    env = await makeEnv({ resolve: async () => [{ address: '127.0.0.1', family: 4 }] });
    for (const url of ['http://127.0.0.1:8080/a.jpg', 'http://rebind.example/a.jpg', 'http://169.254.169.254/latest/meta-data']) {
      const r = await env.run('media.upload', { url, path: 'a.jpg' });
      expect(r.ok, url).toBe(false);
      expect(r.error.code).toBe('url_forbidden');
    }
  });
});

describe('access control', () => {
  it('scope ladder', () => {
    expect(hasScope(['publish'], 'content')).toBe(true);
    expect(hasScope(['content'], 'publish')).toBe(false);
    expect(hasScope(['admin'], 'admin')).toBe(true);
  });

  it('a content token cannot publish; a site token cannot touch another site or instance commands', async () => {
    env = await makeEnv();
    await env.ok('site.create', { slug: 'other', name: 'Other' });
    const content = env.token(['content']);
    const auth = (t: string, site?: string) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json', ...(site ? { 'x-keelzen-site': site } : {}) });
    const post = (name: string, t: string, body: unknown, site?: string) => env!.app.request(`/api/cmd/${name}`, { method: 'POST', headers: { host: 'demo.test', ...auth(t, site) }, body: JSON.stringify(body) });
    expect((await (await post('pages.list', content, {})).json()).ok).toBe(true);
    const pub = await (await post('publish', content, {})).json();
    expect(pub.error.code).toBe('forbidden');
    const cross = await (await post('pages.list', content, {}, 'other')).json();
    expect(cross.error.code).toBe('forbidden');
    const inst = await (await post('site.create', env.token(['publish']), { slug: 'x', name: 'X' })).json();
    expect(inst.error.code).toBe('forbidden');
    const none = await env.app.request('/api/cmd/pages.list', { method: 'POST', headers: { host: 'demo.test' }, body: '{}' });
    expect(none.status).toBe(401);
    const bad = await post('pages.list', 'kz_not-a-real-token', {});
    expect(bad.status).toBe(401);
  });

  it('revoked tokens stop working; /mcp needs a token', async () => {
    env = await makeEnv();
    const { token, rec } = env.platform.instance.createToken('agent', ['content'], 'demo');
    env.platform.instance.revokeToken(rec.id);
    const r = await env.app.request('/api/cmd/pages.list', { method: 'POST', headers: { host: 'demo.test', authorization: `Bearer ${token}` }, body: '{}' });
    expect(r.status).toBe(401);
    const m = await env.app.request('/mcp', { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    expect(m.status).toBe(401);
  });

  it('publish with validation errors is blocked; force needs admin', async () => {
    env = await makeEnv();
    await env.ok('sections.create', { id: 'broken', page: 'home', html: hero('broken', 'x', '<a href="/missing-page">dead</a>') });
    const pubTok = { id: 'p', name: 'p', scopes: ['publish' as const], site: 'demo', via: 'http' as const };
    const r = await env.run('publish', {}, pubTok);
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe('publish_blocked');
    expect((await env.run('publish', { force: true }, pubTok)).error.code).toBe('forbidden');
    expect((await env.run('publish', { force: true })).ok).toBe(true);
  });

  it('every write lands in the journal', async () => {
    env = await makeEnv();
    await env.ok('pages.create', { slug: 'about', title: 'About' });
    await env.run('pages.create', { slug: 'about', title: 'About' });
    const j = await env.ok('journal.list', {});
    const rows = j.entries as { command: string; ok: boolean | number }[];
    const mine = rows.filter((x) => x.command === 'pages.create');
    expect(mine.length).toBe(2);
    expect(mine.some((x) => !x.ok)).toBe(true);
  });

  it('setup page closes once a site exists', async () => {
    env = await makeEnv();
    const r = await env.get('/_kz/setup');
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe('/');
    const post = await env.app.request('/_kz/setup', { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/x-www-form-urlencoded' }, body: 'name=X&slug=x' });
    expect(post.status).toBe(409);
  });
});

describe('public responses and leads', () => {
  it('pages carry CSP and security headers; bodies are capped', async () => {
    env = await makeEnv();
    await env.ok('publish', {});
    const res = await env.get('/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const big = await env.app.request('/_kz/lead', { method: 'POST', headers: { host: 'demo.test', 'content-length': String(10 * 1024 * 1024), 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=1' });
    expect(big.status).toBe(413);
  });

  it('leads: stored with locale and ISO time; honeypot stores nothing; rate limited per visitor', async () => {
    env = await makeEnv();
    await env.ok('forms.set', { id: 'contact', fields: [{ name: 'name', label: 'Name', required: true }, { name: 'email', label: 'Email', type: 'email', required: true }] });
    await env.ok('publish', {});
    const send = (body: Record<string, string>, ip: string) => env!.app.request('/_kz/lead', { method: 'POST', headers: { host: 'demo.test', 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', 'x-test-ip': ip }, body: new URLSearchParams(body).toString() });
    const ok = await send({ form: 'contact', name: 'Ann', email: 'ann@example.com', page: '/' }, '198.51.100.1');
    expect((await ok.json()).ok).toBe(true);
    await send({ form: 'contact', name: 'Bot', email: 'bot@example.com', website: 'http://spam' }, '198.51.100.2');
    const missing = await send({ form: 'contact', name: 'NoMail' }, '198.51.100.3');
    expect(missing.status).toBe(400);
    const leads = await env.ok('leads.list', {});
    const items = leads.leads as { fields: Record<string, string>; locale: string; createdAt: string }[];
    expect(items.length).toBe(1);
    expect(items[0]!.fields.name).toBe('Ann');
    expect(items[0]!.locale).toBe('en');
    expect(items[0]!.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$/);
    let last = 200;
    for (let i = 0; i < 6; i++) last = (await send({ form: 'contact', name: 'R', email: 'r@example.com' }, '198.51.100.9')).status;
    expect(last).toBe(429);
  });
});
