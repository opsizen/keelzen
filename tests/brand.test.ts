// The brand on the pages that the server writes itself, in the README, and the one address of the maker.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PLATFORM_ICON } from '../src/http/platform-page.js';
import { makeEnv, type Env } from './helpers.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('the setup pages', () => {
  let env: Env;
  beforeEach(async () => { env = await makeEnv({ site: false }); });
  afterEach(() => env.close());
  const post = (form: Record<string, string>) => env.app.request('/_kz/setup', { method: 'POST', headers: { host: 'demo.test' }, body: new URLSearchParams(form) });

  it('all wear the icon and the colours of the admin, and so does /admin when it is not built', async () => {
    env.platform.ports.assets.admin = async () => null;
    const pages: [string, number, Response][] = [['Keelzen admin</h1>', 200, await env.get('/admin/')], ['A setup key is needed first', 403, await env.get('/_kz/setup')]];
    env.platform.opts.setupKey = 'secret';
    pages.push(
      ['Create site</button>', 200, await env.get('/_kz/setup?key=secret')],
      ['The setup key is wrong.', 403, await post({ name: 'Demo', slug: 'demo', key: 'guess' })],
      ['Site "Demo" is ready', 200, await post({ name: 'Demo', slug: 'demo', key: 'secret' })],
    );
    const icon = `data:image/svg+xml,${encodeURIComponent(PLATFORM_ICON)}`;
    const token = (name: string) => new RegExp(`--${name}:(#[0-9a-f]{3,6});`).exec(read('admin/src/styles/tokens.css'))![1]!;
    for (const [text, status, res] of pages) {
      const html = await res.text();
      expect(res.status, text).toBe(status);
      expect(html).toContain(text);
      expect(html).toContain(`<link rel="icon" href="${icon}" type="image/svg+xml">`);
      expect(html).toContain(`<img src="${icon}" alt=""`);
      expect(html).toContain(`body{margin:0;padding:2.5rem 1rem;background:${token('bg')};color:${token('ink')};`);
      expect(html).toContain(`background:${token('ink')};color:${token('surface')};cursor`); // the main button
      // The pages load nothing, so the CSP has to allow a picture that is part of the page.
      expect(res.headers.get('content-security-policy')).toMatch(/img-src [^;]*data:/);
    }
  });

  it('speak the language of the browser, also when they refuse something', async () => {
    const vi = { host: 'demo.test', 'accept-language': 'vi-VN,vi;q=0.9,en;q=0.5' };
    const send = async (form: Record<string, string>) => (await env.app.request('https://demo.test/_kz/setup', { method: 'POST', headers: vi, body: new URLSearchParams(form) })).text();
    const get = async (headers: Record<string, string>) => (await env.app.request('/_kz/setup?key=secret', { headers })).text();
    expect(await get(vi)).toMatch(/<html lang="vi">[^]*Trước hết cần có mã cài đặt/);
    env.platform.opts.setupKey = 'secret';
    const page = await get(vi);
    expect(page).toMatch(/<html lang="vi">[^]*Tên website<input name="name"[^]*Tạo website<\/button>/);
    // Every text is there in Vietnamese: nothing is left of the English page but what is the same in both, like the names of some languages.
    const texts = (html: string) => html.replace(/<(style|script|select)\b[^]*?<\/\1>/g, '').split(/<[^>]*>/).map((x) => x.trim()).filter((x) => /[a-z]{3}/i.test(x));
    const english = texts(await get({ host: 'demo.test', 'accept-language': 'pt' }));
    expect(english).toContain('Create site');
    expect(texts(page).filter((x) => english.includes(x))).toEqual(['Keelzen', 'Email']);

    const me = { name: 'Demo', slug: 'demo', person: 'Ann', email: 'ann@example.com', password: 'seven grey lanterns drift' };
    for (const [form, says] of [
      [{ ...me, key: 'guess' }, 'Mã cài đặt không đúng.'], [me, 'Chưa có mã cài đặt.'], [{ ...me, key: 'secret', email: '' }, 'Hoặc để trống cả ba ô.'],
      [{ ...me, key: 'secret', password: 'short' }, 'ít nhất 12 ký tự.'], [{ ...me, key: 'secret', password: 'password1234' }, 'Mật khẩu này dễ đoán'],
      [{ ...me, key: 'secret', email: 'ann' }, 'Đây không phải địa chỉ email.'], [{ ...me, key: 'secret', slug: 'Không' }, 'Mã website không hợp lệ.'],
      [{ ...me, key: 'secret', domain: 'not a domain' }, 'Đây không phải tên miền.'],
    ] as const) expect(/role="alert">([^<]*)</.exec(await send(form))?.[1], says).toContain(says);
    expect(await send({ ...me, key: 'secret' })).toMatch(/<html lang="vi">[^]*Website "Demo" đã sẵn sàng[^]*<strong>ann@example\.com<\/strong>/);
  });

  it('after an error the form still holds what was typed, but no wrong key', async () => {
    env.platform.opts.setupKey = 'secret';
    const typed = { name: 'Ann & "Bob"', slug: 'ann-bob', domain: 'example.com' };
    const value = (html: string, field: string) => /value="([^"]*)"/.exec(new RegExp(`<input name="${field}"[^>]*>`).exec(html)![0])?.[1];
    const cases: [Record<string, string>, number, string | undefined][] = [
      [{ ...typed, key: 'guess' }, 403, undefined], [typed, 403, undefined],
      [{ ...typed, slug: 'Ann Bob', key: 'secret' }, 400, 'secret'], [{ ...typed, domain: 'not a domain', key: 'secret' }, 400, 'secret'],
    ];
    for (const [form, status, key] of cases) {
      const res = await post(form);
      expect(res.status).toBe(status);
      const html = await res.text();
      expect([value(html, 'name'), value(html, 'domain'), value(html, 'key')]).toEqual(['Ann &amp; &quot;Bob&quot;', form.domain, key]);
      expect(value(html, 'slug')).toBe(form.slug);
      expect(html).toContain('role="alert"');
    }
    expect(env.platform.instance.sites()).toEqual([]);
    expect((await post({ ...typed, key: 'secret' })).status).toBe(200);
  });

  it('a site without an icon of its own does not get that of the platform', async () => {
    env.platform.opts.setupKey = 'secret';
    await post({ name: 'Demo', slug: 'demo', key: 'secret', domain: 'demo.test' });
    await env.ok('publish');
    expect((await env.get('/favicon.ico')).status).toBe(404);
    expect(await (await env.get('/')).text()).not.toContain('rel="icon"');
  });
});

it('there is one icon: that of the admin, of the setup pages and of the README on a dark page', () => {
  for (const file of ['admin/public/icon.svg', 'docs/logo-dark.svg']) expect(read(file).trim(), file).toBe(PLATFORM_ICON);
});

it('the README starts with the logo, for a light and a dark page', () => {
  const top = read('README.md').split('\n# Keelzen\n')[0]!;
  const files = [...top.matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]!);
  expect(files).toEqual(['docs/logo-dark.svg', 'docs/logo.svg']);
  for (const file of files) expect(read(file)).toMatch(/^<svg [^>]*aria-label="Keelzen">/);
});

it('no link leads to an address that is not the website of the maker', () => {
  const files = (rel: string): string[] => (fs.statSync(path.join(root, rel)).isDirectory()
    ? fs.readdirSync(path.join(root, rel)).filter((name) => !['node_modules', 'dist'].includes(name)).flatMap((name) => files(`${rel}/${name}`)) : [rel]);
  const wrong = ['src', 'admin', 'docs', 'scripts', '.github', 'README.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'LICENSE', 'package.json', 'Dockerfile', 'wrangler.jsonc']
    .flatMap(files).filter((rel) => /opsizen\.(?!com\b)[a-z]{2,}/i.test(read(rel)));
  expect(wrong).toEqual([]);
});
