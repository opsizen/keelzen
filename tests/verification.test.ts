// The codes with which search engines and networks know whose website it is (settings.seo.verification).
import { afterEach, expect, it } from 'vitest';
import { exportSite } from '../src/export/static.js';
import { makeEnv, type Env } from './helpers.js';

let env: Env;
afterEach(() => env.close());
const set = (verification: object | null) => env.run('site.update', { patch: { seo: { verification } } });
const html = async (path: string) => (await env.get(path)).text();

it('keeps the code of a tag that somebody pasted, and puts it on the home page of each language', async () => {
  env = await makeEnv({ locales: ['en', 'vi'] });
  await env.ok('pages.create', { slug: 'about', title: 'About' });
  await env.ok('publish', { force: true });
  const before = await html('/');
  const r = await set({
    google: '<meta name="google-site-verification" content="AbC_12-3xyz=" />', bing: "<META content='0123456789ABCDEF' name='msvalidate.01'>", pinterest: ' 0a1b2c ',
    yandex: '<meta name=“yandex-verification” content=“1f2e3d” />', facebook: 'facebook-domain-verification=q1w2e3',
  });
  const codes = { google: 'AbC_12-3xyz=', bing: '0123456789ABCDEF', pinterest: '0a1b2c', yandex: '1f2e3d', facebook: 'q1w2e3' };
  expect(r.data.settings.seo.verification).toEqual(codes);
  await env.ok('publish', { force: true });
  const tags = ['google-site-verification', 'msvalidate.01', 'p:domain_verify', 'yandex-verification', 'facebook-domain-verification'].map((name, i) => `<meta name="${name}" content="${Object.values(codes)[i]}">\n`).join('');
  expect(await html('/')).toBe(before.replace('<meta property="og:type"', `${tags}<meta property="og:type"`));
  expect(await html('/vi')).toContain(tags);
  expect(await html('/about')).not.toContain('google-site-verification');
  await exportSite(env.platform, 'demo', async (path, body) => { if (path === 'index.html') expect(String(body)).toContain(tags); }, { origin: 'https://demo.test' });
  // One goes, the others stay.
  await set({ google: null });
  expect((await env.ok('site.get')).settings.seo.verification).toEqual({ ...codes, google: undefined });
});

it('says what is wrong with anything else, and stores nothing', async () => {
  env = await makeEnv();
  for (const [patch, field, words] of [
    [{ google: '<meta name="msvalidate.01" content="0123">' }, 'google', 'the tag for bing'], [{ google: 'a b' }, 'google', '<meta name="google-site-verification" content="…">'], [{ google: 'google123.html' }, 'google', 'or the whole tag'], [{ google: '<meta name="another-verification" content="0123">' }, 'google', 'or the whole tag'],
    [{ google: '' }, 'google', 'or the whole tag'], [{ bing: '<meta name="msvalidate.01" content="x\\"><script>alert(1)</script>">' }, 'bing', 'or the whole tag'], [{ naver: 'abc' }, 'naver', 'no setting "seo.verification.naver"'],
  ] as const) {
    const { ok, error } = await set(patch);
    expect([ok, error.field], JSON.stringify(patch)).toEqual([false, expect.stringMatching(new RegExp(`seo\\.verification\\.${field}$`))]);
    expect(error.message).toContain(words);
  }
  expect((await env.ok('site.get')).settings.seo).not.toHaveProperty('verification');
});
