// The texts of the 404 page: those of the site for each language, else the standard ones.
import { afterEach, expect, it } from 'vitest';
import { exportSite } from '../src/export/static.js';
import { makeEnv, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const texts = (html: string): Record<string, string | undefined> => ({
  tab: /<title>([^<]*)<\/title>/.exec(html)![1], ...(/<main id="main">.*?<h1>(?<title>[^<]*)<\/h1><p class="kz-lead">(?<text>[^<]*)<\/p><a class="kz-btn primary" href="(?<home>[^"]*)">(?<button>[^<]*)<\/a>/s.exec(html)!.groups),
});
async function shown(notFound: unknown, path = '/no-such-page') {
  await env!.ok('site.update', { patch: { notFound } });
  await env!.ok('publish', {});
  const res = await env!.get(path);
  expect(res.status).toBe(404);
  return texts(await res.text());
}
const EN = { tab: 'Page not found | Demo Salon', title: 'Page not found', text: 'The page you are looking for does not exist or has moved.', home: '/', button: 'Back to home' };

it('are the standard ones until the site sets its own, one by one, and again when they are deleted', async () => {
  env = await makeEnv();
  expect(await shown(null)).toEqual(EN);
  expect(await shown({ title: 'Lost <here>?' })).toEqual({ ...EN, tab: 'Lost &lt;here&gt;? | Demo Salon', title: 'Lost &lt;here&gt;?' });
  expect(await shown({ text: 'Call us.', button: 'Start again' })).toEqual({ ...EN, tab: 'Lost &lt;here&gt;? | Demo Salon', title: 'Lost &lt;here&gt;?', text: 'Call us.', button: 'Start again' });
  expect(await shown({ title: '', text: ' ' })).toEqual({ ...EN, button: 'Start again' });
  expect(await shown(null)).toEqual(EN);
});

it('are written per language; a language without its own has the standard text of that language', async () => {
  env = await makeEnv({ locales: ['en', 'vi'] });
  const standard = await shown(null, '/vi/no-such-page');
  expect(standard).toMatchObject({ title: 'Không tìm thấy trang', home: '/vi' });
  const own = { title: { en: 'Lost?' }, button: { en: 'Home', vi: 'Về trang đầu' } };
  expect(await shown(own)).toEqual({ ...EN, tab: 'Lost? | Demo Salon', title: 'Lost?', button: 'Home' });
  expect(await shown(own, '/vi/no-such-page')).toEqual({ ...standard, button: 'Về trang đầu' });
  // One text for all languages.
  expect(await shown({ title: '404' }, '/vi/no-such-page')).toMatchObject({ title: '404' });
});

it('are those of the draft in the preview and in a static copy of the site', async () => {
  env = await makeEnv();
  await shown({ title: 'Lost?' });
  const files = new Map<string, string>();
  await exportSite(env.platform, 'demo', async (path, body) => { if (typeof body === 'string') files.set(path, body); });
  expect(texts(files.get('404.html')!).title).toBe('Lost?');
  expect((await env.run('site.update', { patch: { notFound: { title: 'Lost?', href: '/shop' } } })).error).toMatchObject({ code: 'unknown_setting', field: 'patch.notFound.href', message: expect.stringContaining('"href"'), fix: expect.stringContaining('title, text, button') });
  await env.ok('site.update', { patch: { notFound: { title: 'Lost again?', href: null } } });
  expect((await env.ok('preview.render', { path: '/no-such-page' })).html).toContain('<h1>Lost again?</h1>');
});
