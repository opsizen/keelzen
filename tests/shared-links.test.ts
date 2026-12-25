// The settings have one link for all languages, like that of the button in the header, a language without a menu of its own shows the one of the main
// language, and a component is the same in all of them: on each page such a link leads to the translation in the language that is shown, unless it is
// there to lead to a language.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { exportSite } from '../src/export/static.js';
import { hero, makeEnv, type Env } from './helpers.js';

let env: Env;
/** A page about the contact and one of the types with addresses, in English and Japanese; Vietnamese has only its home page. */
beforeEach(async () => {
  env = await makeEnv({ locales: ['en', 'ja', 'vi'] });
  await env.ok('pages.create', { id: 'contact', slug: 'contact', title: 'Contact' });
  await env.ok('sections.create', { id: 'contact-text', page: 'contact', html: hero('contact-text', 'Contact', '<kz-slot name="contact"></kz-slot><kz-slot name="map" mode="link"></kz-slot>') });
  await env.ok('pages.translate', { id: 'contact', locale: 'ja', slug: 'yoyaku', title: 'ご予約' });
  await env.ok('types.set', { id: 'services', def: { name: 'Service', url: '/services/{slug}', fields: [] } });
  await env.ok('entries.create', { type: 'services', title: 'Cut', slug: 'cut' });
  await env.ok('entries.create', { type: 'services', title: 'カット', slug: 'katto', locale: 'ja', translationOf: 'services-cut' });
});
afterEach(() => env.close());

const set = (patch: Record<string, unknown>) => env.ok('site.update', { patch });
const live = async (path: string) => (await env.get(path)).text();
const line = (html: string) => /class="kz-announce"[^>]*><a href="([^"]*)"/.exec(html)?.[1];
const button = (html: string, part: 'header' | 'dock') => /class="kz-btn primary[^"]*" href="([^"]*)"/.exec(html.slice(html.indexOf(part === 'dock' ? '<div class="kz-dock">' : '<header')))?.[1];

it('the button in the header and the one on phones lead to the page in the language that is shown', async () => {
  // Whichever of the translations somebody chose.
  await set({ header: { cta: { label: { en: 'Book', ja: '予約する' }, href: '/contact' } }, dock: { enabled: true, cta: { label: { en: 'Book', ja: '予約する' }, href: '/ja/yoyaku?from=bar#form' } } });
  await env.ok('publish');
  const [en, ja, vi] = await Promise.all(['/', '/ja', '/vi'].map(live)) as [string, string, string];
  expect([en, ja, vi].map((x) => button(x, 'header'))).toEqual(['/contact', '/ja/yoyaku', '/contact']);
  expect([en, ja, vi].map((x) => button(x, 'dock'))).toEqual(['/contact?from=bar#form', '/ja/yoyaku?from=bar#form', '/ja/yoyaku?from=bar#form']);
  const files = new Map<string, string>();
  await exportSite(env.platform, 'demo', async (path, body) => { files.set(path, String(body)); });
  expect(button(files.get('ja.html')!, 'header')).toBe('/ja/yoyaku');

  // To an entry, to an address that has changed since, in the way that the site writes its addresses; and to what is none of its pages.
  const leads = async (href: string) => { await set({ header: { cta: { href } } }); await env.ok('publish'); return button(await live('/ja/'), 'header'); };
  await set({ trailingSlash: true });
  expect(await leads('/services/cut')).toBe('/ja/services/katto/');
  await env.ok('pages.update', { id: 'contact', slug: 'write-to-us' });
  expect(await leads('/contact#form')).toBe('/ja/yoyaku/#form');
  await env.ok('redirects.set', { from: '/?p=14907', to: '/services/cut?from=old' });
  expect(await leads('/?p=14907')).toBe('/ja/services/katto/?from=old');
  for (const href of ['https://book.example.com/contact', 'tel:+15555550123', '#form', '/ja/yoyaku/']) expect(await leads(href)).toBe(href);
});

it('a button or a line at the top that is there for a language leads to it from every page', async () => {
  /** Where all three lead from an English, a Japanese and a Vietnamese page when they have this text and link. */
  const leads = async (text: string | Record<string, string>, href: string) => {
    await set({ announcement: null, header: { cta: null }, dock: { enabled: true, cta: null } });
    await set({ announcement: { text, href }, header: { cta: { label: text, href } }, dock: { cta: { label: text, href } } });
    await env.ok('publish');
    return Promise.all(['/contact', '/ja', '/vi'].map(async (path) => {
      const html = await live(path), to = [...new Set([line(html), button(html, 'header'), button(html, 'dock')])];
      expect(to, `${href} on ${path}`).toHaveLength(1);
      return to[0];
    }));
  };
  const both = { en: 'Now in Japanese', ja: '日本語サイトができました' };
  // To the home page of that language, or to another page there under a text that is not written for both.
  for (const [text, href] of [[both, '/ja'], ['日本語', '/ja/?from=top#news'], ['日本語で予約', '/ja/yoyaku'], [{ ja: '日本語で予約' }, '/ja/yoyaku'], [{ en: 'Book in Japanese' }, '/ja/yoyaku']] as const)
    expect(await leads(text, href), JSON.stringify(text)).toEqual([href, href, href]);
  // The main language is where a link begins, whatever its text.
  expect(await leads(both, '/ja/yoyaku')).toEqual(['/contact', '/ja/yoyaku', '/ja/yoyaku']);
  expect(await leads('Start', '/')).toEqual(['/', '/ja', '/vi']);
});

it('so do the line at the top, the way to the business, and the menu of the main language', async () => {
  await set({ announcement: { text: { en: 'New hours', ja: '営業時間が変わりました' }, href: '/contact' }, business: { address: { street: '1 Main Street' }, directionsUrl: '/services/cut' } });
  // An item that leads to another language than that of its menu is there for the language.
  const items = [{ label: 'Contact', href: '/contact' }, { label: 'More', children: [{ label: 'Cut', href: '/services/cut' }] }, { label: '日本語', href: '/ja' }];
  for (const name of ['main', 'footer']) await env.ok('menus.set', { name, items });
  await env.ok('publish');
  const ja = await live('/ja/yoyaku');
  expect(ja).toContain('<div class="kz-announce"><a href="/ja/yoyaku">');
  expect(ja.match(/<a[^>]* href="\/ja\/services\/katto" rel="noopener">/g)).toHaveLength(2);
  expect(ja.match(/<li><a href="\/ja\/yoyaku" aria-current="page">Contact<\/a><\/li>/g)).toHaveLength(2); // for computers and for phones
  expect(ja.match(/<li><a href="\/ja\/services\/katto">Cut<\/a><\/li>/g)).toHaveLength(3);
  expect(ja).not.toMatch(/<a href="\/(contact|services\/cut)">/); // only where somebody chooses the language
  expect(await live('/vi')).toContain('<a href="/ja">日本語</a>');

  // A menu of its own says itself where it leads.
  await env.ok('menus.set', { name: 'main', locale: 'ja', items: [{ label: 'English', href: '/contact' }] });
  await env.ok('publish');
  expect(await live('/ja')).toContain('<li><a href="/contact">English</a></li>');
});

it('so do the links in a component, like the page and the card of an article, and not those that an entry has itself', async () => {
  await env.ok('components.set', { name: 'book', html: '<p><a href="/contact#form">1</a> <a href="/" hreflang="en" lang="en">English</a> <a href="/ja">日本語</a></p>' });
  await env.ok('components.set', { name: 'service', html: '<section class="kz-section"><h1><kz-field name="title"></kz-field></h1><kz-component name="book"></kz-component><a href="/contact?of={slug}">2</a><kz-field name="text"></kz-field><a href="{link}">4</a></section>' });
  await env.ok('components.set', { name: 'service-card', html: '<div><kz-link><kz-field name="title"></kz-field></kz-link><a href="/contact">5</a></div>' });
  await env.ok('types.set', { id: 'services', def: { name: 'Service', url: '/services/{slug}', template: 'service', card: 'service-card', fields: [{ name: 'text', label: 'Text', type: 'richtext' }, { name: 'link', label: 'Link', type: 'url' }] } });
  for (const id of ['services-cut', 'services-katto-ja']) await env.ok('entries.update', { id, fields: { text: '<p><a href="/contact">3</a></p>', link: '/contact' } });
  await env.ok('sections.create', { id: 'home-more', page: 'home-ja', html: hero('home-more', 'もっと', '<a href="/contact">6</a><kz-slot name="list" of="services"></kz-slot><a href="/contact">7</a>') });
  await env.ok('publish');
  const links = async (path: string) => [...(await live(path)).matchAll(/<a href="([^"]*)"[^>]*>(\d|English|日本語)<\/a>/g)].map((m) => `${m[2]} ${m[1]}`);
  expect(await links('/services/cut')).toEqual(['1 /contact#form', 'English /', '日本語 /ja', '2 /contact?of=cut', '3 /contact', '4 /contact']);
  expect(await links('/ja/services/katto')).toEqual(['1 /ja/yoyaku#form', 'English /', '日本語 /ja', '2 /ja/yoyaku?of=katto', '3 /contact', '4 /contact']);
  expect(await links('/ja')).toEqual(['6 /contact', '5 /ja/yoyaku', '7 /contact']);
});

it('links to one page in several languages, in the same menu or component, lead to each of them from every page', async () => {
  const pair = [{ label: 'English', href: '/' }, { label: '日本語', href: '/ja' }];
  await env.ok('menus.set', { name: 'main', items: [{ label: 'Home', href: '/' }, { label: 'Contact', href: '/contact' }] });
  await env.ok('menus.set', { name: 'footer', items: [{ label: 'Contact', href: '/contact' }, { label: 'Languages', children: pair }] });
  await env.ok('components.set', { name: 'service', html: '<section class="kz-section"><h1><kz-field name="title"></kz-field></h1><kz-tabs><div data-tab="1"><a href="/">English</a></div><div data-tab="2"><a href="/ja/#top">日本語</a></div></kz-tabs><a href="/contact">Contact</a></section>' });
  await env.ok('types.set', { id: 'services', def: { name: 'Service', url: '/services/{slug}', template: 'service', fields: [] } });
  await env.ok('publish');
  /** The links in the header (without its menu for phones), the page and the footer; "*" at the one of this page. */
  const links = async (path: string) => {
    const [, header, main, footer] = /<header([\s\S]*?)<details[\s\S]*<main([\s\S]*)<\/main>[\s\S]*<footer([\s\S]*)<\/footer>/.exec(await live(path))!;
    return [header, main, footer].map((html) => [...html!.matchAll(/<a href="([^"]*)"( aria-current="page")?>(Home|Contact|English|日本語)</g)].map((m) => `${m[3]} ${m[1]}${m[2] ? '*' : ''}`).join(', '));
  };
  expect(await links('/ja')).toEqual(['Home /ja*, Contact /ja/yoyaku', '', 'English /, 日本語 /ja, Contact /ja/yoyaku']);
  expect(await links('/ja/services/katto')).toEqual(['Home /ja, Contact /ja/yoyaku', 'English /, 日本語 /ja/#top, Contact /ja/yoyaku', 'English /, 日本語 /ja, Contact /ja/yoyaku']);
  expect(await links('/vi')).toEqual(['Home /vi*, Contact /contact', '', 'English /, 日本語 /ja, Contact /contact']);
  await env.ok('menus.set', { name: 'main', items: [...pair, { label: 'Contact', href: '/contact' }] });
  await env.ok('publish');
  expect((await links('/ja'))[0]).toBe('English /, 日本語 /ja*, Contact /ja/yoyaku');
});
