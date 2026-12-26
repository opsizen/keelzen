// A site gets other languages: nothing that is written there goes without a word, each link leads where it led before, and there is a way back.
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { exportSite } from '../src/export/static.js';
import { hero, makeEnv, type Env } from './helpers.js';

let env: Env;
afterEach(() => env.close());

const site = () => env.platform.site('demo');
/** All that is written in the draft, without the moments of saving. */
const written = () => { const { at: _, scripts: __, fonts: ___, ...d } = site().loadDraft(); return JSON.parse(JSON.stringify(d, (k, v) => (k === 'updatedAt' ? undefined : v instanceof Map ? Object.fromEntries(v) : v))); };
const picture = () => site().putMedia('test', { path: 'shop.png', mime: 'image/png', size: 9, sha: 'x', alt: 'The shop', createdAt: '2026-01-01T00:00:00Z' });

/** A small website, with something in the main language of every kind that Keelzen keeps by language. */
async function write(): Promise<void> {
  await env.ok('types.set', { id: 'job', def: { name: 'Job', url: '/jobs/{slug}', template: 'job-page', fields: [{ name: 'kind', type: 'select', label: 'Kind', options: [{ slug: 'full', name: { en: 'Full time' } }] }] } });
  await env.ok('components.set', { name: 'job-page', html: '<article class="kz-section"><h1>{title}</h1><a href="/about">About us</a></article>' });
  await env.ok('pages.create', { id: 'about', slug: 'about', title: 'About us' });
  await env.ok('pages.create', { id: 'team', slug: 'team', title: 'Team', parent: 'about' });
  await env.ok('pages.create', { id: 'plans', slug: 'plans', title: 'Plans', status: 'draft' });
  await env.ok('sections.create', { id: 'about-1', page: 'about', html: hero('about-1', 'About us', '<p><a href="/">Home</a> <a class="kz-btn" href="/about/team/?from=about#top">Team</a> <a href="https://example.com/">Elsewhere</a></p>') });
  await env.ok('entries.create', { id: 'baker', type: 'job', slug: 'baker', title: 'Baker', fields: { kind: 'full' } });
  await env.ok('entries.create', { id: 'clerk', type: 'job', slug: 'clerk', title: 'Clerk', path: '/2019/05/clerk' });
  await env.ok('menus.set', { name: 'main', items: [{ label: 'Home', href: '/' }, { label: 'About us', href: '/about', children: [{ label: 'Baker', href: '/jobs/baker' }] }] });
  await env.ok('forms.set', { id: 'ask', fields: [{ name: 'email', type: 'email', label: { en: 'Your email' } }], submitLabel: { en: 'Send' } });
  await env.ok('redirects.set', { from: '/who', to: '/about' });
  await env.ok('site.update', { patch: { tagline: { en: 'Bread and rolls' }, header: { cta: { label: { en: 'Book' }, href: '/about' } } } });
  picture();
}
const say = (r: any) => (r.notes ?? []).map((x: any) => x.code);

describe('the first-run page', () => {
  const page = async (accept?: string) => env.app.request('/_kz/setup', { headers: { host: 'demo.test', ...(accept === undefined ? {} : { 'accept-language': accept }) } });
  const post = (form: Record<string, string>, accept = 'en') => env.app.request('/_kz/setup', { method: 'POST', headers: { host: 'demo.test', 'accept-language': accept }, body: new URLSearchParams({ name: 'Demo', slug: 'demo', key: 'secret', ...form }) });
  const chosen = (html: string) => [...html.matchAll(/<option value="([^"]*)"[^>]* selected>([^<]*)</g)].map((m) => [m[1], m[2]]);
  const start = async () => { env = await makeEnv({ site: false }); env.platform.opts.setupKey = 'secret'; };

  it('asks for the language of the website, first the one of the browser', async () => {
    await start();
    for (const [accept, id] of [
      ['de-CH,de;q=0.9,en;q=0.8', 'de'], ['vi', 'vi'], ['en-GB,en;q=0.9', 'en'], ['nb-NO,no;q=0.9', 'nb'], ['no', 'nb'], ['fr;q=0.4,ja;q=0.9', 'ja'],
      // Keelzen does not speak these, and a website can be in them all the same, also in one that is not on the list.
      ['pt-BR,pt;q=0.9,en;q=0.8', 'pt-BR'], ['pt-PT', 'pt'], ['es-MX,es;q=0.9', 'es-MX'], ['es-AR', 'es'], ['sv-SE', 'sv'], ['is-IS,is;q=0.9,en;q=0.8', 'is'],
      // Two tags of one language; and traditional characters are not what "zh" stands for.
      ['iw', 'he'], ['fil-PH', 'tl'], ['zh-TW,zh;q=0.9,en;q=0.8', 'zh-TW'], ['zh-Hant-HK', 'zh-HK'], ['zh-CN,zh;q=0.9', 'zh'],
      ['*', 'en'], ['', 'en'], [undefined, 'en'], ['"><script>,not a language', 'en'],
    ] as const) expect(chosen(await (await page(accept)).text()).map(([x]) => x), accept).toEqual([id]);
    expect(chosen(await (await page('de')).text())).toEqual([['de', 'Deutsch']]);
    const other = await (await page('is')).text();
    expect(chosen(other)).toEqual([['is', 'Icelandic']]);
    // The styles show the sentence beside the choice only for a language in which Keelzen has no words of its own.
    expect(other).toContain('</select><small class="en">Keelzen does not speak this language yet');
    expect(['is', 'pt-BR', 'zh-TW', 'zh', 'es-MX', 'nb', 'en'].filter((L) => new RegExp(`<option value="${L}" data-en[ >]`).test(other))).toEqual(['is', 'pt-BR', 'zh-TW']);
  });

  it('makes the site in that language and in the time zone of the browser', async () => {
    await start();
    // Only the one script that names the time zone runs there.
    const res = await page('vi'), html = await res.text(), script = /<script>([^]*?)<\/script>/.exec(html)![1]!;
    expect(res.headers.get('content-security-policy')).toContain(`; script-src 'sha256-${createHash('sha256').update(script).digest('base64')}'`);
    const field = { value: '' };
    new Function('document', script)({ forms: [{ elements: { timezone: field } }] });
    expect(field.value).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    // A mistake elsewhere does not cost the choice.
    const again = await post({ slug: 'Đ', locale: 'is' }, 'vi');
    expect([again.status, chosen(await again.text())]).toEqual([400, [['is', 'Tiếng Iceland']]]);
    // And the language of the browser is still there to choose.
    const other = await (await post({ slug: 'Đ', locale: 'da' }, 'is')).text();
    expect([chosen(other), /<option value="is"[^>]*>/.test(other)]).toEqual([[['da', 'Danish']], true]);
    expect((await post({ locale: 'English' })).status).toBe(400);
    // Nor does a name without a letter, which the browser lets through.
    const unnamed = await post({ name: '   ', locale: 'da', domain: 'example.com' }, 'de'), form = await unnamed.text();
    expect([unnamed.status, chosen(form), form.includes('value="example.com"')]).toEqual([400, [['da', 'Dänisch']], true]);
    expect(form).toContain('<p class="err" role="alert">Geben Sie der Website einen Namen.</p>');
    expect(env.platform.instance.sites()).toEqual([]);

    const done = await (await post({ locale: 'vi', timezone: 'Asia/Ho_Chi_Minh' }, 'vi')).text();
    expect(done).toContain('Ngôn ngữ: Tiếng Việt. Múi giờ: Asia/Ho_Chi_Minh.');
    expect(site().settings()).toMatchObject({ locales: ['vi'], defaultLocale: 'vi', timezone: 'Asia/Ho_Chi_Minh' });
    expect(site().page('home')!.locale).toBe('vi');
    expect((await env.ok('validate')).errors).toEqual([]);
  });

  it('a call without them, or with a time zone that is none, makes the site as before', async () => {
    for (const form of [{}, { locale: '', timezone: 'Mars/Olympus' }] as Record<string, string>[]) {
      await start();
      expect((await post(form)).status).toBe(200);
      expect(site().settings()).toMatchObject({ locales: ['en'], defaultLocale: 'en', timezone: 'UTC' });
      if (!('locale' in form)) env.close();
    }
  });
});

describe('a site that began in the wrong language', () => {
  it('is in the right one after one call, with all that is written in it, and undo takes the call back', async () => {
    env = await makeEnv();
    await write();
    const before = written();
    const r = await env.ok('site.update', { patch: { locales: ['vi'], defaultLocale: 'vi' } });
    expect(r.notes).toEqual([{ code: 'language_moved', from: 'en', to: 'vi' }]);
    expect(r.warnings).toEqual(['Everything that was written in "en" is "vi" now: pages: 4, entries: 2, menus: 1, texts in the settings: 2, forms with texts: 1, item types with texts: 1.']);
    const now = written();
    expect([...now.pages, ...now.entries].map((x: any) => `${x.id} ${x.locale}`).sort()).toEqual(['about vi', 'baker vi', 'clerk vi', 'home vi', 'plans vi', 'team vi']);
    expect([Object.keys(now.menus), now.settings.tagline, r.settings.header.cta.label, now.forms.ask.submitLabel, now.types.job.fields[0].options[0].name, now.media['shop.png'].alt])
      .toEqual([['main:vi'], { vi: 'Bread and rolls' }, { vi: 'Book' }, { vi: 'Send' }, { vi: 'Full time' }, 'The shop']);
    // Only the language is another one: the addresses are the same, and so are the links.
    expect([now.sections, now.redirects, now.entries.find((e: any) => e.id === 'clerk').path]).toEqual([before.sections, before.redirects, '/2019/05/clerk']);
    expect((await env.ok('validate')).errors).toEqual([]);
    await env.ok('publish');
    const html = await (await env.get('/')).text();
    expect(html).toContain('<html lang="vi"');
    for (const x of ['>Book</a>', '>About us</a>']) expect(html).toContain(x);
    expect((await env.get('/2019/05/clerk')).status).toBe(200);

    await env.ok('undo');
    expect(written()).toEqual(before);
    expect((await env.ok('validate')).errors).toEqual([]);
  });

  it('also when the call comes twice at once, and texts in the new language come with it', async () => {
    env = await makeEnv();
    await write();
    const call = { patch: { locales: ['vi', 'fr'], defaultLocale: 'vi', tagline: { vi: 'Bánh mì' } } };
    const both = await Promise.all([env.ok('site.update', call), env.ok('site.update', call)]);
    expect(both.map(say)).toEqual([['language_moved'], []]);
    expect([site().settings().tagline, site().page('home')!.locale]).toEqual([{ en: 'Bread and rolls', vi: 'Bánh mì' }, 'vi']);
  });
});

it('what somebody takes back later comes back in the language that it is now', async () => {
  env = await makeEnv();
  await write();
  await env.ok('pages.delete', { id: 'team' });
  const last = async (entity: string, id: string) => (await env.ok('revisions.list', { limit: 200 })).revisions.find((r: any) => r.entity === entity && r.entityId === id).id;
  const gone = await last('page', 'team');
  await env.ok('pages.update', { id: 'about', title: 'About the shop' });
  const title = await last('page', 'about');
  await env.ok('forms.update', { id: 'ask', patch: { submitLabel: { en: 'Go' } } });
  const label = await last('form', 'ask');
  await env.ok('site.update', { patch: { tagline: { en: 'Bread' } } });
  const tagline = await last('settings', 'site');
  await env.ok('menus.set', { name: 'main', items: [{ label: 'Team', href: '/about/team' }] });
  const menu = await last('menu', 'main:en');
  const ann = { id: 'tok_ann', name: 'Ann', scopes: ['publish'], site: null, via: 'cli' } as any;
  await env.ok('site.update', { patch: { locales: ['de'], defaultLocale: 'de' } }, ann);
  await env.ok('site.update', { patch: { locales: ['vi'], defaultLocale: 'vi' } }, ann);
  // Nobody changed them since but for the language, so none of it needs force.
  for (const id of [gone, title, label, tagline, menu]) expect((await env.ok('revisions.revert', { id })).revision, String(id)).toBeGreaterThan(id);
  expect(site().page('team')).toMatchObject({ locale: 'vi', title: 'Team' });
  expect([site().page('about')!.title, site().page('about')!.locale, site().forms().get('ask')!.submitLabel, site().settings().tagline, site().settings().locales]).toEqual(['About us', 'vi', { vi: 'Send' }, { vi: 'Bread and rolls' }, ['vi']]);
  expect([...site().menus()]).toEqual([['main:vi', [{ label: 'Home', href: '/' }, expect.objectContaining({ label: 'About us' })]]]);
  // One page of the change alone does not go back to a language that is no more.
  const languages = (await env.ok('revisions.list', { limit: 200 })).revisions.find((r: any) => r.entity === 'settings' && r.by?.name === 'Ann').id;
  expect(await env.ok('revisions.revert', { id: await last('page', 'home') })).toEqual({ reverted: null, note: expect.stringMatching(new RegExp(`but for its language.*: revisions\\.revert \\{"id":${languages}\\}\\.$`)) });
  // With the settings of it goes everything else.
  expect((await env.ok('revisions.revert', { id: languages, force: true })).notes).toBeUndefined();
  expect([site().settings().locales, site().page('team')!.locale, site().forms().get('ask')!.submitLabel]).toEqual([['de'], 'de', { de: 'Send' }]);
  expect((await env.ok('validate')).errors).toEqual([]);
});

describe('a language that goes', () => {
  it('is refused with the number and the names of what nobody would see any more, until somebody says what becomes of it', async () => {
    env = await makeEnv({ locales: ['en', 'nb'] });
    await write();
    await env.ok('pages.create', { id: 'om', slug: 'om', title: 'Om oss', locale: 'nb' });
    await env.ok('entries.create', { id: 'baker-nb', type: 'job', slug: 'baker', title: 'Baker', locale: 'nb' });
    await env.ok('menus.set', { name: 'main', locale: 'nb', items: [{ label: 'Om oss', href: '/nb/om' }] });
    await env.ok('site.update', { patch: { tagline: { nb: 'Brød' } } });
    const before = written(), off = { patch: { locales: ['en'] } };
    const { error } = await env.run('site.update', off);
    expect(error).toMatchObject({ code: 'language_in_use', field: 'patch.locales', data: { locales: ['nb'], total: 5 } });
    expect(error.message).toContain('"nb": pages: 2 (home-nb "Demo Salon", om "Om oss"), entries: 1 (baker-nb "Baker"), menus: 1 (main:nb), texts in the settings: 1 (tagline).');
    expect(error.data.uses).toHaveLength(5);
    expect(written()).toEqual(before);
    // Both have a home page, so one cannot simply become the other.
    expect(error.fix).not.toContain('"nb":"en"');
    expect(error.fix).toContain('beside "patch"');
    expect((await env.run('site.update', { patch: { ...off.patch, formerLocales: { nb: 'hide' } } })).error).toMatchObject({ code: 'unknown_setting', field: 'patch.formerLocales', fix: expect.stringContaining('beside "patch"') });
    expect((await env.run('site.update', { ...off, formerLocales: { nb: 'en' } })).error).toMatchObject({ code: 'translation_exists', message: expect.stringContaining('home-nb "Demo Salon"') });
    expect(written()).toEqual(before);

    expect(say(await env.ok('site.update', { ...off, formerLocales: { nb: 'hide' } }))).toEqual([]);
    expect((await env.ok('validate')).errors).toEqual([]);
    await env.ok('site.update', { patch: { locales: ['en', 'nb'] } });
    expect(written()).toEqual(before);
    // Without the page that both have, it can.
    await env.ok('pages.delete', { id: 'home-nb' });
    expect((await env.run('site.update', off)).error.fix).toContain('"formerLocales":{"nb":"en"}');
    await env.ok('menus.delete', { name: 'main', locale: 'nb' });
    await env.ok('entries.delete', { id: 'baker-nb' });
    await env.ok('site.update', { ...off, formerLocales: { nb: 'en' } });
    expect([site().page('om')!.locale, site().settings().tagline]).toEqual(['en', { en: 'Bread and rolls', nb: 'Brød' }]);
  });

  it('leaves its addresses to its translations: a link to one of its pages leads on, also from another website', async () => {
    env = await makeEnv({ locales: ['en', 'de'] });
    await write();
    await env.ok('pages.create', { id: 'ueber', slug: 'ueber', title: 'Über uns', locale: 'de', translationOf: 'about' });
    await env.ok('sections.create', { id: 'ueber-1', page: 'ueber', html: hero('ueber-1', 'Über uns', '<p><a href="/about">About us</a> <a href="/about/team">Team</a></p>') });
    await env.ok('publish');
    await env.ok('site.update', { patch: { locales: ['de'], defaultLocale: 'de' }, formerLocales: { en: 'hide' } });
    // Nobody wrote about the team in German: that link leads nowhere, and the one page that has it is named.
    const { errors, warnings } = await env.ok('validate');
    expect([errors.map((x: any) => [x.code, x.data.at.id, x.data.to]), warnings.filter((x: any) => x.code === 'broken_link')]).toEqual([[['broken_link', 'ueber', '/en/about/team']], []]);
    await env.ok('sections.update', { id: 'ueber-1', html: hero('ueber-1', 'Über uns', '<p><a href="/about">About us</a></p>') });
    await env.ok('publish');
    const there = async (path: string) => { const r = await env.get(path); return [r.status, r.headers.get('location')]; };
    expect(await Promise.all(['/', '/ueber', '/about', '/de/ueber', '/about/team'].map(there))).toEqual([[200, null], [200, null], [301, '/ueber'], [301, '/ueber'], [404, null]]);
    // With the language its pages have their addresses again.
    await env.ok('site.update', { patch: { locales: ['en', 'de'], defaultLocale: 'en' } });
    await env.ok('publish');
    expect(await Promise.all(['/about', '/about/team', '/de/ueber', '/ueber'].map(there))).toEqual([[200, null], [200, null], [200, null], [301, '/de/ueber']]);
  });

  it('is not the main one unless something is there in the new one, or everything goes over', async () => {
    env = await makeEnv({ locales: ['en', 'nb'] });
    expect((await env.run('site.update', { patch: { locales: ['nb'], defaultLocale: 'nb' } })).error).toMatchObject({ code: 'language_in_use', data: { uses: [{ entity: 'page', id: 'home' }] } });
    for (const [formerLocales, code] of [[{ nb: 'hide' }, 'invalid_locales'], [{ de: 'fr' }, 'invalid_locales'], [{ de: 'en' }, 'nothing_written']] as const) expect((await env.run('site.update', { patch: {}, formerLocales })).error.code).toBe(code);
    const content = { id: 'k', name: 'k', scopes: ['content'], site: null, via: 'cli' } as const;
    expect((await env.run('site.update', { patch: {}, formerLocales: { de: 'hide' } }, content as any)).error).toMatchObject({ code: 'forbidden', field: 'formerLocales' });
  });
});

it('another main language takes the short addresses: each link follows its page, menus and texts stay, and the way back gives the same site', async () => {
  env = await makeEnv({ locales: ['en', 'de'] });
  await write();
  await env.ok('pages.create', { id: 'ueber', slug: 'about', title: 'Über uns', locale: 'de', translationOf: 'about' });
  await env.ok('sections.create', { id: 'ueber-1', page: 'ueber', html: hero('ueber-1', 'Über uns', '<p><a href="/de">Start</a> <a href="/de/about">Über uns</a> <a href="/about">English</a> <a href="/?p=7">Team</a></p>') });
  await env.ok('redirects.set', { from: '/?p=7', to: '/about/team' });
  await env.ok('entries.create', { id: 'koch', type: 'job', slug: 'koch', title: 'Koch', locale: 'de', path: '/de/2019/koch' });
  await env.ok('media.update', { path: 'shop.png', alt: 'Der Laden', locale: 'de' });
  await env.ok('sections.create', { id: 'team-1', page: 'team', html: hero('team-1', 'Team', '<p><a href="/about">About</a> <a href="/de/about">Über uns</a></p>') });
  await env.ok('sections.update', { id: 'team-1', html: hero('team-1', 'Team', '<p>Nobody yet.</p>') });
  const before = written();
  await env.ok('site.update', { patch: { defaultLocale: 'de' } });
  const now = written();
  expect(now.sections['about-1']).toContain('<a href="/en">Home</a> <a class="kz-btn" href="/en/about/team/?from=about#top">Team</a> <a href="https://example.com/">');
  // The short address of a former website leads on by its redirect, wherever the home page is.
  expect(now.sections['ueber-1']).toContain('<a href="/">Start</a> <a href="/about">Über uns</a> <a href="/en/about">English</a> <a href="/?p=7">Team</a>');
  // German pages had no menu of their own and showed the one of the main language.
  const menu = [{ label: 'Home', href: '/en' }, { label: 'About us', href: '/en/about', children: [{ label: 'Baker', href: '/en/jobs/baker' }] }];
  expect([now.menus, now.settings.header.cta.href, now.redirects.map((r: any) => r.to), now.components['job-page'].html]).toEqual([{ 'main:en': menu, 'main:de': menu }, '/en/about', ['/en/about/team', '/en/about'], expect.stringContaining('href="/en/about"')]);
  expect(now.media['shop.png']).toMatchObject({ alt: 'Der Laden', alts: { en: 'The shop' } });
  expect((await env.ok('validate')).errors).toEqual([]);
  await env.ok('media.update', { path: 'shop.png', alt: 'Unser Laden' });
  await env.ok('undo');
  // A text from before comes back with the addresses of today. Whoever did not touch it since but for the addresses has no change to lose, and its new addresses alone do not go back.
  const saved = async (id: string) => (await env.ok('revisions.list', { entity: 'section', id })).revisions.map((r: any) => r.id);
  expect((await env.ok('revisions.get', { id: (await saved('about-1')).at(-1) })).newer).toEqual([]);
  expect((await env.ok('revisions.revert', { id: (await saved('about-1'))[0] })).reverted).toBeNull();
  const [edited] = await saved('team-1');
  expect(await env.ok('revisions.get', { id: edited })).toMatchObject({ undone: false, newer: [] });
  await env.ok('revisions.revert', { id: edited });
  expect(site().section('team-1')).toContain('<a href="/en/about">About</a> <a href="/about">Über uns</a>');
  expect((await env.ok('revisions.get', { id: edited })).undone).toBe(true);
  await env.ok('undo');
  await env.ok('site.update', { patch: { defaultLocale: 'en' } });
  await env.ok('menus.delete', { name: 'main', locale: 'de' });
  expect(written()).toEqual(before);
});

it('what is written in a language that is off leads to its pages again when the language is back, also when an older release let it go', async () => {
  env = await makeEnv({ locales: ['en', 'de'] });
  await write();
  await env.ok('pages.create', { id: 'ueber', slug: 'ueber', title: 'Über uns', locale: 'de', translationOf: 'about' });
  await env.ok('sections.create', { id: 'ueber-1', page: 'ueber', html: hero('ueber-1', 'Über uns', '<p><a href="/de">Start</a></p>') });
  await env.ok('sections.create', { id: 'about-2', page: 'about', html: hero('about-2', 'Hours', '<p><a href="/">Home</a> <a href="/de/ueber">Deutsch</a></p>') });
  const before = written(), german = { locales: ['de'], defaultLocale: 'de' };
  const edited = async (id: string) => { await env.ok('sections.update', { id, html: hero(id, 'New', '<p>New</p>') }); return (await env.ok('revisions.list', { entity: 'section', id })).revisions[0].id; };
  for (const older of [false, true]) {
    const edits = [await edited('ueber-1'), await edited('about-2')];
    if (older) site().setSettings('test', { ...site().settings(), ...german }); else await env.ok('site.update', { patch: german, formerLocales: { en: 'hide' } });
    // Also what somebody takes back now names each page by the address that it has, or would have. An older release led no link on in what it let go.
    for (const id of edits) await env.ok('revisions.revert', { id });
    expect([site().section('ueber-1'), site().section('about-2')]).toEqual([before.sections['ueber-1'].replace('"/de"', '"/"'), older ? before.sections['about-2'] : before.sections['about-2'].replace('"/"', '"/en"').replace('/de/ueber', '/ueber')]);
    const late = await edited('about-2');
    await env.ok('site.update', { patch: { locales: ['de', 'en'] } });
    await env.ok('revisions.revert', { id: late });
    expect(site().section('about-2')).toContain('<a href="/en">Home</a> <a href="/ueber">Deutsch</a>');
    expect(site().menus().get('main:en')).toMatchObject([{ href: '/en' }, { href: '/en/about', children: [{ href: '/en/jobs/baker' }] }]);
    expect((await env.ok('validate')).errors.filter((x: any) => x.data?.at?.locale === 'en')).toEqual([]);
    await env.ok('site.update', { patch: { locales: ['en', 'de'], defaultLocale: 'en' } });
    const now = written();
    // The older release took the text of a picture for one in German.
    for (const part of ['pages', 'entries', 'sections', 'menus', ...(older ? [] : ['media'])]) expect(now[part], part).toEqual(before[part]);
  }
});

it('a main language without a home page is told at once, and validate names a way out that works, also on a website from before', async () => {
  env = await makeEnv();
  await write();
  const r = await env.ok('site.update', { patch: { locales: ['vi', 'en'], defaultLocale: 'vi' } });
  expect([r.notes, r.warnings[0]]).toEqual([[{ code: 'home_missing', locale: 'vi' }], expect.stringContaining('pages.translate {"id":"home","locale":"vi"}')]);
  const command = async () => { const e = (await env.ok('validate')).errors.find((x: any) => x.code === 'no_home'); return { ...e, input: JSON.parse(/site\.update (\{.*?\}) makes/.exec(e.fix)![1]!) }; };
  const wayOut = async () => { await env.ok('site.update', (await command()).input); return [(await env.ok('validate')).errors, site().page('home')!.locale, site().settings().locales]; };
  expect(await wayOut()).toEqual([[], 'vi', ['vi']]);

  // An older release let the language go, and the home page with it.
  site().setSettings('test', { ...site().settings(), locales: ['de'], defaultLocale: 'de' });
  await env.ok('pages.create', { id: 'kontakt', slug: 'kontakt', title: 'Kontakt' });
  expect(await command()).toMatchObject({ message: 'No published home page for "de": "home" is in "vi", which the site does not have.', where: 'settings.locales', data: { locale: 'de', from: 'vi' } });
  const hidden = written();
  expect(await wayOut()).toEqual([[], 'de', ['de']]);
  // The way back from there: as nobody saw it before.
  await env.ok('undo');
  expect(written()).toEqual(hidden);
  expect(await wayOut()).toEqual([[], 'de', ['de']]);
  // Of one page of it: the answer names the whole command.
  const home = (await env.ok('revisions.list', { limit: 200 })).revisions.find((r: any) => r.entity === 'page' && r.entityId === 'home').id;
  const { note } = await env.ok('revisions.revert', { id: home });
  await env.ok('revisions.revert', JSON.parse(/revisions\.revert (\{.*\})\.$/.exec(note)![1]!));
  expect(written()).toEqual(hidden);
});

it.each([['goes', false], ['went before', true]])('what is there in both languages stops one from becoming the other when it %s: the refusal names it, and validate names only ways out that work', async (_when, off) => {
  env = await makeEnv({ locales: ['en', 'vi'] });
  await write();
  await env.ok('entries.create', { id: 'tho', type: 'job', slug: 'tho', title: 'Thợ làm bánh', locale: 'vi', translationOf: 'baker' });
  site().deletePage('test', 'home-vi');
  site().setSettings('test', { ...site().settings(), locales: off ? ['vi'] : ['vi', 'en'], defaultLocale: 'vi' });
  const { error } = await env.run('site.update', { patch: { locales: ['vi'] }, formerLocales: { en: 'vi' } });
  expect(error).toMatchObject({ code: 'translation_exists', field: 'formerLocales.en', data: { total: 1, both: [{ entity: 'entry', id: 'baker', title: 'Baker' }] } });
  // Nobody sees it already.
  expect(error.fix.includes('"hide"')).toBe(!off);
  const missing = async () => (await env.ok('validate')).errors.find((x: any) => x.code === 'no_home'), { fix, ...found } = await missing();
  expect(found).toMatchObject({ where: 'pages', data: { locale: 'vi', from: 'en' } });
  const ways = [...fix.matchAll(/([a-z]+\.[a-z]+) (\{.*?\}) makes/g)].map((m: string[]) => [m[1]!, JSON.parse(m[2]!)] as const);
  expect(ways.map(([command]) => command)).toEqual(['pages.translate', 'site.update']);
  for (const [command, input] of ways) {
    await env.ok(command, input);
    expect(await missing(), command).toBeUndefined();
    await env.ok('undo');
    expect(await missing()).toBeDefined();
  }
});

describe('each address and each link names its page, whatever the languages become one after the other', () => {
  /** A website in English and Vietnamese: a page and a blog in each, and links to all of them on both pages, in the menus, the settings, a component and a redirect. */
  async function both(): Promise<void> {
    env = await makeEnv({ locales: ['en', 'vi'] });
    await env.ok('types.set', { id: 'article', def: { name: 'Article', kind: 'article', url: '/blog/{slug}', fields: [{ name: 'text', type: 'richtext', label: 'Text' }] } });
    await env.ok('components.set', { name: 'more', html: '<div><a href="/about">About</a> <a href="/vi/gioi-thieu">Giới thiệu</a></div>' });
    const links = '<p><a href="/">Home</a> <a href="/about">About</a> <a href="/vi/gioi-thieu/?a=1#gio">Giới thiệu</a> <a href="/blog/feed.xml">Feed</a> <a href="/vi/blog/feed.xml">Tin</a></p><kz-component name="more"></kz-component>';
    for (const [id, locale, translationOf] of [['about', 'en'], ['gioi-thieu', 'vi', 'about']] as const) {
      await env.ok('pages.create', { id, slug: id, title: id, locale, translationOf });
      await env.ok('sections.create', { id: `${id}-1`, page: id, html: hero(`${id}-1`, id, links) });
    }
    await env.ok('entries.create', { id: 'first', type: 'article', slug: 'first', title: 'First', locale: 'en' });
    await env.ok('entries.create', { id: 'dau', type: 'article', slug: 'dau', title: 'Đầu', locale: 'vi', translationOf: 'first', fields: { text: '<p><a href="/vi/gioi-thieu">Giới thiệu</a></p>' } });
    await env.ok('menus.set', { name: 'main', locale: 'en', items: [{ label: 'About', href: '/about' }, { label: 'Contact', href: '#contact' }] });
    await env.ok('menus.set', { name: 'main', locale: 'vi', items: [{ label: 'Giới thiệu', href: '/vi/gioi-thieu' }] });
    await env.ok('site.update', { patch: { header: { cta: { label: { en: 'About', vi: 'Về' }, href: '/about' } }, announcement: { text: { en: 'News', vi: 'Tin' }, href: '/vi/blog/dau' } } });
    await env.ok('redirects.set', { from: '/who', to: '/vi/gioi-thieu' });
  }
  const swap = { patch: { defaultLocale: 'vi' } }, hide = (L: 'en' | 'vi') => ({ patch: L === 'en' ? { locales: ['vi'], defaultLocale: 'vi' } : { locales: ['en'] }, formerLocales: { [L]: 'hide' } }), rename = (from: string, to: string) => ({ patch: { locales: ['en', to] }, formerLocales: { [from]: to } });
  /** Where addresses lead a visitor: 200, or the address of the one step there. */
  const lead = (...paths: string[]) => Promise.all(paths.map(async (path) => { const r = await env.get(path); return r.headers.get('location') ?? r.status; }));
  const errors = async () => (await env.ok('validate')).errors;
  const last = async (entity: string, id: string) => (await env.ok('revisions.list', { entity, id })).revisions[0].id as number;

  it.each([['site.update', { patch: { defaultLocale: 'en' } }], ['undo', {}], ['history.restore', { snapshot: 1 }]])('the addresses of a language that goes lead to its translations, also when it was the main one until %s', async (command, input) => {
    await both();
    await env.ok('publish');
    await env.ok('site.update', swap);
    await env.ok('publish');
    await env.ok(command, input);
    await env.ok('site.update', hide('vi'));
    await env.ok('publish');
    expect(await lead('/vi', '/vi/gioi-thieu', '/gioi-thieu', '/en/about', '/vi/blog/dau', '/vi/blog/feed.xml', '/who')).toEqual(['/', '/about', '/about', '/about', '/blog/first', '/blog/feed.xml', '/about']);
    expect((await env.ok('redirects.list')).redirects.filter((r: any) => r.from === r.to)).toEqual([]);
    let lines: string[] = [];
    await exportSite(env.platform, 'demo', async (path, body) => { if (path === '_redirects') lines = String(body).split('\n'); }, { origin: 'https://demo.test' });
    expect(lines).toEqual(expect.arrayContaining(['/vi/gioi-thieu /about 301', '/gioi-thieu /about 301', '/who /about 301']));
    // And to its own pages when it is back.
    await env.ok('site.update', { patch: { locales: ['en', 'vi'] } });
    await env.ok('publish');
    expect(await lead('/vi/gioi-thieu', '/gioi-thieu', '/who')).toEqual([200, '/vi/gioi-thieu', '/vi/gioi-thieu']);
  });

  it('two changes without a publish between make the same website as one, and pages that show the menu of the language that goes keep what of it still leads somewhere', async () => {
    await both();
    await env.ok('pages.create', { id: 'team', slug: 'team', title: 'Team' });
    await env.ok('menus.set', { name: 'main', locale: 'en', items: [{ label: 'About', href: '/about', children: [{ label: 'Team', href: '/team' }] }, { label: 'Team', href: '/team' }, { label: 'Contact', href: '#contact' }] });
    await env.ok('menus.delete', { name: 'main', locale: 'vi' });
    await env.ok('publish');
    const before = written();
    await env.ok('site.update', hide('en'));
    const once = written();
    expect(once.menus['main:vi']).toEqual([{ label: 'About', href: '/en/about' }, { label: 'Contact', href: '#contact' }]);
    // As the admin takes it back.
    await env.ok('site.update', { patch: { locales: ['en', 'vi'], defaultLocale: 'en' } });
    expect(written()).toEqual(before);
    await env.ok('site.update', swap);
    expect(await errors()).toEqual([]);
    await env.ok('site.update', hide('en'));
    expect(written()).toEqual(once);
    expect(await errors()).toEqual([]);
    await env.ok('publish');
    // What visitors see has the addresses that are there.
    const html = await (await env.get('/gioi-thieu')).text();
    expect(html).toContain('<a href="/">Home</a> <a href="/gioi-thieu">About</a> <a href="/gioi-thieu/?a=1#gio">Giới thiệu</a> <a href="/blog/feed.xml">Feed</a> <a href="/blog/feed.xml">Tin</a>');
    expect(html).not.toMatch(/href="\/(en|vi)\b/);
  });

  it('the feed goes with its language, in links and for whoever has its address', async () => {
    await both();
    await env.ok('publish');
    await env.ok('site.update', rename('vi', 'de'));
    expect([site().section('about-1')!.includes('href="/de/blog/feed.xml"'), await errors()]).toEqual([true, []]);
    await env.ok('site.update', { patch: { defaultLocale: 'de' } });
    expect(site().section('about-1')).toContain('<a href="/en/blog/feed.xml">Feed</a> <a href="/blog/feed.xml">Tin</a>');
    await env.ok('publish');
    expect(await lead('/vi/blog/feed.xml', '/en/blog/feed.xml')).toEqual(['/blog/feed.xml', 200]);
  });

  it('a language that comes back as the second one has its addresses again, and a link to the address that a page had before goes along', async () => {
    await both();
    await env.ok('publish');
    await env.ok('pages.update', { id: 'about', slug: 'about-us' });
    await env.ok('pages.update', { id: 'gioi-thieu', slug: 'about' });
    await env.ok('publish');
    await env.ok('site.update', hide('en'));
    await env.ok('publish');
    await env.ok('site.update', { patch: { locales: ['vi', 'en'] } });
    await env.ok('publish');
    // "/about" is the Vietnamese page now. Browsers may remember that it led away, so its former address shows it too.
    expect(await lead('/about', '/about-us', '/vi/gioi-thieu')).toEqual([200, '/en/about-us', 200]);
    expect(await (await env.get('/vi/gioi-thieu')).text()).toBe(await (await env.get('/about')).text());
    expect(site().section('about-1')).toContain('<a href="/en/about-us">About</a> <a href="/about/?a=1#gio">Giới thiệu</a>');
  });

  it('what a publish wrote itself is no later change: undo goes past it, and a redirect leads where it led', async () => {
    await both();
    await env.ok('publish');
    await env.ok('redirects.set', { from: '/us', to: '/about' });
    await env.ok('pages.update', { id: 'about', slug: 'about-us' });
    await env.ok('publish');
    expect(site().redirect('/us')!.to).toBe('/about-us');
    await env.ok('undo', { steps: 2 });
    expect([site().page('about')!.slug, site().redirect('/us')]).toEqual(['about', undefined]);
    await env.ok('publish');
    for (const input of [rename('vi', 'de'), { patch: { locales: ['en'] }, formerLocales: { de: 'hide' } }]) { await env.ok('site.update', input); await env.ok('publish'); }
    expect(await lead('/who')).toEqual(['/about']);
    await env.ok('undo', { steps: 2 });
    expect([site().settings().locales, site().redirect('/who')!.to]).toEqual([['en', 'vi'], '/vi/gioi-thieu']);
  });

  it('what somebody wrote before a language got another name comes back with the addresses of today, and the name alone is no later change', async () => {
    await both();
    const before = written(), edits: number[] = [];
    await env.ok('sections.update', { id: 'gioi-thieu-1', html: hero('gioi-thieu-1', 'Mới') });
    await env.ok('menus.set', { name: 'main', locale: 'vi', items: [{ label: 'Mới', href: '/vi' }] });
    await env.ok('entries.update', { id: 'dau', fields: { text: '<p>Mới</p>' } });
    for (const [entity, id] of [['section', 'gioi-thieu-1'], ['menu', 'main:vi'], ['entry', 'dau']] as const) edits.push(await last(entity, id));
    await env.ok('site.update', rename('vi', 'de'));
    for (const id of edits) await env.ok('revisions.revert', { id });
    expect([site().section('gioi-thieu-1'), site().menus().get('main:de'), site().entry('dau')!.fields.text])
      .toEqual([before.sections['gioi-thieu-1'].replaceAll('"/vi/', '"/de/'), [{ label: 'Giới thiệu', href: '/de/gioi-thieu' }], '<p><a href="/de/gioi-thieu">Giới thiệu</a></p>']);
  });

  it('an older version brings back the name that a language had, also for the drafts that stay, and no address is lost with it', async () => {
    await both();
    await env.ok('pages.create', { id: 'nhap', slug: 'nhap', title: 'Nháp', locale: 'vi', status: 'draft' });
    await env.ok('sections.create', { id: 'nhap-1', page: 'nhap', html: hero('nhap-1', 'Nháp', '<p><a href="/vi/gioi-thieu">Giới thiệu</a></p>') });
    const before = written();
    await env.ok('publish');
    await env.ok('site.update', rename('vi', 'de'));
    await env.ok('pages.create', { id: 'later', slug: 'later', title: 'Later' });
    await env.ok('publish');
    await env.ok('pages.update', { id: 'later', slug: 'later-on' });
    await env.ok('publish');
    expect((await env.ok('history.restore', { snapshot: 1 })).locales).toBeUndefined();
    const now = written();
    for (const part of ['settings', 'pages', 'entries', 'sections', 'menus']) expect(now[part], part).toEqual(before[part]);
    expect([await errors(), (await env.ok('redirects.list')).redirects.map((r: any) => r.from).filter((x: string) => x.includes('later'))]).toEqual([[], []]);
    await env.ok('publish');
    expect(await lead('/de/gioi-thieu', '/vi/gioi-thieu')).toEqual(['/vi/gioi-thieu', 200]);
  });

  it('a language that got another name has the old one again when the admin takes that back, also when somebody wrote something since', async () => {
    await both();
    const before = written(), patch = { locales: ['en', 'vi'], defaultLocale: 'en' };
    await env.ok('site.update', rename('vi', 'de'));
    await env.ok('pages.update', { id: 'about', title: 'About the shop' });
    const { results: [r] } = await env.ok('batch', { ifUnchanged: { revision: await last('page', 'about'), records: ['settings:locales'], patches: [patch] }, ops: [{ cmd: 'site.update', input: { patch } }] });
    expect(r.data.notes).toEqual([{ code: 'language_moved', from: 'de', to: 'vi' }]);
    expect(written()).toEqual({ ...before, pages: before.pages.map((p: any) => (p.id === 'about' ? { ...p, title: 'About the shop' } : p)) });
  });
});

it('validate calls the translation that somebody began a draft, and names as missing only what is not there', async () => {
  env = await makeEnv({ locales: ['en', 'vi', 'de'] });
  await env.ok('pages.create', { id: 'about', slug: 'about', title: 'About' });
  await env.ok('pages.translate', { id: 'about', locale: 'vi', slug: 'gioi-thieu' });
  const notes = async () => (await env.ok('validate')).warnings.filter((x: any) => x.where.startsWith('page:about')).filter((x: any) => x.code.startsWith('translation')).map((x: any) => [x.code, x.where, x.data.locale]);
  expect(await notes()).toEqual([['translation_missing', 'page:about', 'de']]);
  await env.ok('pages.update', { id: 'about-vi', status: 'draft' });
  expect(await notes()).toEqual([['translation_draft', 'page:about-vi', 'vi'], ['translation_missing', 'page:about', 'de']]);
  // What it says to do about it works.
  const { fix } = (await env.ok('validate')).warnings.find((x: any) => x.code === 'translation_draft');
  await env.ok('pages.update', JSON.parse(/pages\.update (\{.*\})/.exec(fix)![1]!));
  expect(await notes()).toEqual([['translation_missing', 'page:about', 'de']]);
});
