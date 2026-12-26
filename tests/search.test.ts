// Visitors search a website: the field <kz-slot name="search">, the index that the browser searches in, and the script that finds.
import { gzipSync } from 'node:zlib';
import type { Browser, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadPublished } from '../src/core/publish.js';
import type { Entry } from '../src/core/schema.js';
import { UrlTable } from '../src/core/urls.js';
import { slugify } from '../src/core/util.js';
import { startServer } from '../src/entry/node.js';
import { exportSite } from '../src/export/static.js';
import { Ahead } from '../src/render/ahead.js';
import { SEARCH_JS_PATH } from '../src/render/assets.js';
import { searchIndex } from '../src/render/search-index.js';
import { FIND_JS } from '../src/render/search-js.js';
import { chrome, inPage, launch, listen } from './browser.js';
import { freePort, hero, makeEnv, type Env } from './helpers.js';

let env: Env;
afterEach(() => env?.close());

/** What the browser runs, without a page around it. */
const js = new Function('self', `${FIND_JS}\nreturn { read, find, partly, meant, marked, textOf };`)(globalThis) as { read: (x: unknown) => any; find: (x: any, q: string) => any[] | undefined; partly: (x: any, q: string) => number | false; meant: (x: any, q: string) => { q: string; rows: any[] }[]; marked: (s: string, parts: string[]) => [string, boolean][]; textOf: (x: any, row: any) => string };
const addressIn = (html: string) => / data-kz-search="([^"]+)"/.exec(html)?.[1];
const main = async (path: string) => /<main[\s\S]*<\/main>/.exec(await (await env.get(path)).text())![0];
/** Words made by chance, some of them often and many of them rarely, as in a language: up to so many different ones. */
function chance(vocabulary: number) {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const word = () => { let n = Math.floor(vocabulary ** random()), w = ''; do { w += 'bcdghklmnprstv'[n % 14]! + 'aeiou'[Math.floor(n / 14) % 5]!; n = Math.floor(n / 70); } while (n); return w; };
  return (n: number) => Array.from({ length: n }, word).join(' ');
}
/** The website as it is published, with these articles in place of its own. */
async function withArticles(of: { title: string; body: string; summary: string }[]) {
  await withBlog(['en']);
  const first = await article('First', '<p>Text.</p>');
  await env.ok('publish');
  const d = loadPublished(env.platform.site('demo'))!, model = d.entries.find((e) => e.id === first.id)!;
  return { ...d, entries: of.map(({ title, ...fields }, i): Entry => ({ ...model, id: `a${i}`, group: `a${i}`, slug: `a${i}`, title, fields })) };
}
/** The search of the page at `path`: titles of what is found for some words. */
async function searchOn(path: string) {
  const index = js.read(await (await env.get(addressIn(await (await env.get(path)).text())!)).json());
  return Object.assign((q: string): string[] | undefined => js.find(index, q)?.map((r) => r.page.title), { index, rows: (q: string) => js.find(index, q)! });
}
const article = (title: string, body: string, more: Record<string, unknown> = {}) => {
  const { fields, ...rest } = { fields: {}, ...more } as { fields: object };
  return env.ok('entries.create', { type: 'article', title, fields: { body, summary: 'Ngắn gọn.', ...fields }, ...rest });
};
const withBlog = async (locales: string[], more: object = {}) => { env = await makeEnv({ locales }); await env.ok('blog.setup', more); };

describe('finding', () => {
  it('goes by the beginning of words, without regard to accents, capitals and their order, and wants every word', async () => {
    await withBlog(['vi']);
    await article('Tạo Website bán hàng', '<p>Nội dung.</p>');
    await article('Đổi mật khẩu quản trị', '<p>Vào trang cài đặt.</p>');
    await article('Chọn tên miền', '<p>Mua ở nhà cung cấp nào?</p>');
    await env.ok('publish');
    const find = await searchOn('/blog');
    for (const q of ['tao website', 'WEBSITE TẠO', 'tạo web', ' website,  ban ', 'ｗｅｂｓｉｔｅ']) expect([q, find(q)]).toEqual([q, ['Tạo Website bán hàng']]);
    expect(find('doi mat khau')).toEqual(['Đổi mật khẩu quản trị']);
    expect(find('cung cap')).toEqual(['Chọn tên miền']); // only in the text
    expect(find('website mật')).toEqual([]);
    expect(find('ebsite')).toEqual([]);
    for (const q of ['', '?', 'w']) expect(find(q)).toBeUndefined();
    expect(js.marked('Cách tạo Website', ['tao', 'web'])).toEqual([['Cách ', false], ['tạo Web', true], ['site', false]]);
  });

  it('puts the title before the headings and these before the text, and the newer one first among equals', async () => {
    await withBlog(['vi']);
    await article('Mới', '<p>Nói về hosting.</p>', { date: '2026-06-01' });
    await article('Vừa', '<h2>Hosting là gì</h2><p>Chữ.</p>', { date: '2026-05-01' });
    await article('Hosting cũ', '<p>Chữ.</p>', { date: '2026-01-01' });
    await article('Hosting mới hơn', '<p>Chữ.</p>', { date: '2026-02-01' });
    await env.ok('publish');
    const find = await searchOn('/blog');
    expect(find('hosting')).toEqual(['Hosting mới hơn', 'Hosting cũ', 'Vừa', 'Mới']);
    // A result shows the heading or the word that was found.
    expect(find.rows('hosting').slice(2).map((r) => js.textOf(find.index, r))).toEqual(['Hosting là gì … Ngắn gọn.', 'hosting … Ngắn gọn.']);
    expect(find.rows('mới')[0].page).toMatchObject({ title: 'Mới', place: 'Blog', day: '2026-06-01', href: '/blog/moi' });
    // Those that have the accents that somebody typed come first.
    await article('Bàn phím', '<p>Chữ.</p>', { date: '2026-03-01' });
    await article('Bán hàng', '<p>Chữ.</p>', { date: '2026-02-01' });
    await env.ok('publish');
    const again = await searchOn('/blog');
    expect([again('bán'), again('ban')]).toEqual([['Bán hàng', 'Bàn phím'], ['Bàn phím', 'Bán hàng']]);
  });

  it('finds Japanese and Chinese by parts of the text, and foreign words in either kana', async () => {
    await withBlog(['ja', 'zh']);
    await article('はじめてのWordPress設定', '<p>プラグインを追加する方法を説明します。</p>');
    await article('写真の撮り方', '<p>光の向きに注意してください。</p>');
    await article('如何设置网站速度', '<p>先压缩图片，再检查服务器。</p>', { locale: 'zh' });
    await article('选择域名', '<p>名字要短。</p>', { locale: 'zh' });
    await env.ok('publish');
    const ja = await searchOn('/blog'), zh = await searchOn('/zh/blog');
    for (const q of ['設定', 'wordpress', 'WordPressの設定', '設定 はじめて', 'プラグイン', 'ぷらぐいん', '追加方法']) expect([q, ja(q)]).toEqual([q, ['はじめてのWordPress設定']]);
    expect(ja('写真 設定')).toEqual([]);
    for (const q of ['网站', '网站设置', '压缩图片', '服务器']) expect([q, zh(q)]).toEqual([q, ['如何设置网站速度']]);
    expect(js.marked('WordPress設定の方法', ['設定'])).toEqual([['WordPress', false], ['設定', true], ['の方法', false]]);
  });

  it('knows what somebody meant whose word is one letter away from those of the website, and offers several that are as near', async () => {
    await withBlog(['en', 'ja', 'hi']);
    await article('Setting up a website', '<h2>Links</h2><p>What a link is.</p>');
    await article('A line of text on two websites', '<p>Tiền mặt, 2026 and html5.</p>');
    await article('写真の撮り方', '<p>WordPressの設定です。</p>', { locale: 'ja' });
    await article('गुलाब और पुदीना', '<p>घास काटना।</p>', { locale: 'hi' });
    await env.ok('publish');
    const { index } = await searchOn('/blog'), meant = (q: string, x = index) => js.meant(x, q).map((r) => [r.q, r.rows.length]);
    // Another letter, one that is missing, one too many, two swapped, at the beginning too.
    for (const q of ['wepsite', 'wbsite', 'webbsite', 'webiste', 'ewbsite', 'WEPSITE']) expect([q, meant(q)]).toEqual([q, [['website', 2]]]);
    expect([meant('linr'), meant('setting linr'), meant('tien linr')]).toEqual([[['line', 1], ['link', 1]], [['setting link', 1]], [['tien line', 1]]]);
    expect(meant('tiien')).toEqual([['tiền', 1]]);
    // Not for a word that is there, a short one, a number, two at a time, or two letters away.
    for (const q of ['website link line', 'txo', '2027', 'html6', 'wepsite linr', 'wepsife', 'ebsit']) expect([q, meant(q)]).toEqual([q, []]);
    // A mistake in one of the texts is nothing to choose, once the right word is on ten times as many pages.
    await article('Another one', '<p>My webstie.</p>');
    await env.ok('publish');
    expect(meant('websie', (await searchOn('/blog')).index)).toEqual([['website', 2], ['webstie', 1]]);
    for (let i = 0; i < 8; i++) await article(`Tip ${i}`, '<p>For your website.</p>');
    await env.ok('publish');
    expect(meant('websie', (await searchOn('/blog')).index)).toEqual([['website', 10]]);
    const ja = (await searchOn('/ja/blog')).index;
    expect([meant('写眞', ja), meant('設走', ja), meant('写真の撮り万', ja), meant('wordpres', ja), meant('wordbress', ja)]).toEqual([[], [], [], [], [['wordpress', 1]]]);
    // The vowel signs of Hindi are letters of a word too.
    const hi = (await searchOn('/hi/blog')).index;
    expect([meant('गुलाप', hi), meant('पुदिना', hi), meant('घाल', hi)]).toEqual([[['गुलाब', 1]], [['पुदीना', 1]], []]);
  });

  it('answers a whole question with the pages that fit it best, though none is written in its words', async () => {
    await withBlog(['en', 'ja']);
    const all = 'How often do you do it? Once a week is what I do, and my neighbour does it too. You should not wait too long, and it is best in the morning.';
    const garden = [['How to grow tomatoes on a balcony', 'Watering in summer', 'They want a pot of twenty litres.'], ['When to prune roses', 'After the winter', 'Cut the dead stems first.'], ['Repotting an orchid', 'Fresh bark', 'The roots need air.'], ['Slugs in the vegetable bed', 'Copper tape', 'They come at night.'], ['A lawn without moss', 'Feeding it', 'Rake it out in spring.'], ['Storing potatoes', 'A dark cellar', 'Never beside apples.'], ['The first frost', 'Fleece', 'Water the pots before a cold night, tomatoes too.']];
    for (const [title, head, own] of garden) await article(title!, `<p>${all}</p><h2>${head}</h2><p>${own}</p>`, { fields: { summary: 'Short.' } });
    await article('トマトを育てる', '<h2>夏の水やり</h2><p>毎朝、根元に水をあげます。</p>', { locale: 'ja' });
    await article('バラの剪定', '<p>二月に枝を切ります。</p>', { locale: 'ja' });
    await env.ok('publish');
    const find = await searchOn('/blog'), first = (q: string) => [q, find(q)![0]];
    for (const [q, title] of [['how often should i water my tomatoes', garden[0]], ['what can i do against slugs in my vegetable bed', garden[3]], ['how do i get the moss out of my lawn', garden[4]], ['when is the best time to cut back my roses', garden[1]]] as const) expect(first(q)).toEqual([q, title[0]]);
    // The one that has every word somewhere is there as well, and so it is with a typing error in a longer word.
    expect(find('how often should i water my tomatoes')).toEqual([garden[0]![0], garden[6]![0]]);
    expect(find('how often should i water my tomatos')).toEqual([garden[0]![0], garden[6]![0]]);
    // What stands there word for word is the first. Another subject finds nothing, and up to three words want each of them as before.
    for (const [title, head] of garden) for (const q of [title!, `${title} ${head}`]) expect(first(q)).toEqual([q, title]);
    for (const q of ['how do i change the tyres of my car', 'where can i buy a cheap laptop', 'tomatoes orchid', 'water tomatoes lawn']) expect([q, find(q)]).toEqual([q, []]);
    const ja = await searchOn('/ja/blog');
    expect([ja('トマトの水やりはどのくらいの頻度でしますか'), ja('バラはいつ剪定すればいいですか'), ja('車のタイヤはどうやって交換しますか')]).toEqual([['トマトを育てる'], ['バラの剪定'], []]);
  });

  it('knows what a question is about on a website of few pages, where a small word is on fewer of them than the subject', async () => {
    await withBlog(['en', 'ja']);
    const texts: [string, string][] = [
      ['How to sharpen a hoe', '<h2>How often?</h2><p>My neighbour does it twice a year.</p>'], ['Tomatoes from seed to sauce', '<h2>Water and feed</h2><p>A can for each plant.</p>'], ['What went wrong', '<p>My tomatoes had no water in June.</p>'], ['Soup from the winter garden', '<p>Two tomatoes from the jar, water and salt.</p>'],
      ['Compost without the smell', '<p>No tomatoes. You should turn it often.</p>'], ['Water from the roof', '<p>The butt should have a lid.</p>'], ['Which wheelbarrow?', '<p>One that should last. You can park it behind my shed.</p>'], ['Mint in its place', '<p>Water it when it is dry.</p>'], ['Garlic goes in now', '<p>Each clove needs a place of its own.</p>'],
    ];
    for (const [title, body] of texts) await article(title, `<p>This is how we do it.</p>${body}`, { fields: { summary: 'Short.' } });
    for (const [title, body] of [['道具の手入れ', '<h2>どのくらいの頻度で？</h2><p>冬の前に油を塗ります。錆は紙やすりで落とします。</p>'], ['トマトを育てる', '<p>毎朝、根元に水をあげます。</p>'], ['ミントを増やしすぎない方法', '<p>鉢のまま土に埋めます。</p>'], ['芝生の苔', '<p>春に熊手でかき出します。</p>']] as const) await article(title, body, { locale: 'ja', fields: { summary: '短い。' } });
    await env.ok('publish');
    const find = await searchOn('/blog'), ja = await searchOn('/ja/blog');
    expect(find('how often should i water my tomatoes')![0]).toBe('Tomatoes from seed to sauce');
    expect(ja('トマトの水やりはどのくらいの頻度でしますか')![0]).toBe('トマトを育てる');
    // Where no title has a word of the question, each of them counts in full beside one that is nowhere.
    expect(find('can you park a trailer behind a shed')).toEqual(['Which wheelbarrow?']);
  });

  it('finds a word in the text of every page that has it, also one that is on all of them, and those first that name it in the title', async () => {
    await withBlog(['vi']);
    const title = (i: number) => (i === 20 ? 'Plugin nên dùng' : `Bài ${String.fromCharCode(97 + i).repeat(3)}`);
    for (let i = 0; i < 24; i++) await article(title(i), `<p>Trang này nói về wordpress${i < 11 ? ' và plugin' : ''}.</p>`, { date: `2026-01-${String(28 - i).padStart(2, '0')}` });
    await env.ok('publish');
    const find = await searchOn('/blog');
    expect(find('plugin')).toEqual([title(20), ...Array.from({ length: 11 }, (_, i) => title(i))]);
    expect([find('wordpress')!.length, find('trang nay')!.length, find('khongco wordpress')]).toEqual([24, 24, []]);
    expect(['plugin', 'wordpress', 'trang nay'].map((q) => js.partly(find.index, q))).toEqual([0, 0, 0]);
  });
});

describe('the index', () => {
  it('has only what a visitor can open, and of a page only what stands on it', async () => {
    await withBlog(['en'], { categories: ['Guides', 'Nothing yet'], authors: ['Robin Example'] });
    await env.ok('types.set', { id: 'price', def: { name: 'Price', fields: [{ name: 'price', label: 'Price', type: 'money' }] } });
    await env.ok('entries.create', { type: 'price', title: 'Balayage', fields: { price: 90 } });
    await env.ok('pages.create', { id: 'prices', slug: 'prices', title: 'Prices' });
    await env.ok('sections.create', { id: 'prices-list', page: 'prices', html: '<section class="kz-section"><div class="kz-container"><h1>Prices</h1><nav>Menuword</nav><p hidden>Hiddenword</p><kz-slot name="list" of="price"></kz-slot></div></section>' });
    const { id: _id, entries: _entries, usedOn: _usedOn, ...def } = (await env.ok('types.list')).types.find((t: any) => t.id === 'article');
    await env.ok('types.set', { id: 'article', def: { ...def, fields: [...def.fields, { name: 'note', label: 'Note for us', type: 'text' }] } });
    await article('Open', '<h2>Loudheading</h2><p>Quietword</p>', { fields: { categories: ['guides'], author: 'robin-example', note: 'Internalword' } });
    await article('Waiting', '<p>Draftword</p>', { status: 'draft' });
    const secret = await article('Unlisted', '<p>Unlistedword</p>');
    await env.ok('seo.set', { entry: secret.id, patch: { noindex: true } });
    await env.ok('publish');
    const text = (await searchIndex(loadPublished(env.platform.site('demo'))!, 'en'))!;
    for (const word of ['Draftword', 'Unlistedword', 'Internalword', 'Hiddenword', 'Menuword', 'Nothing yet', 'JavaScript']) expect(text.toLowerCase()).not.toContain(word.toLowerCase());
    const find = await searchOn('/blog');
    expect([find('quietword'), find('loudheading'), find('unlisted'), find('waiting')]).toEqual([['Open'], ['Open'], [], []]);
    expect(find('balayage')).toEqual(['Prices']); // without a page of its own it is found where the list is
    expect(find.rows('open')[0].page).toMatchObject({ title: 'Open', place: 'Guides' });
    expect(find('robin')).toEqual(['Robin Example', 'Open']);
    // Nor is there one for a language that the site does not have.
    expect((await env.get('/_kz/search/de.000000000000.json')).status).toBe(404);
  });

  it('tells nobody a name that no page shows, and a website without a search has no index', async () => {
    env = await makeEnv({ locales: ['en'] });
    await env.ok('types.set', { id: 'supplier', def: { name: 'Supplier', fields: [] } });
    await env.ok('types.set', { id: 'dish', def: { name: 'Dish', url: '/dishes/{slug}', template: 'dish', fields: [{ name: 'about', label: 'About', type: 'richtext' }, { name: 'from', label: 'Bought from (for us)', type: 'ref', to: 'supplier' }] } });
    await env.ok('components.set', { name: 'dish', html: '<section><h1><kz-field name="title"></kz-field></h1><kz-field name="about"></kz-field></section>' });
    await env.ok('entries.create', { type: 'supplier', title: 'Zorbak Farm', slug: 'zorbak' });
    await env.ok('entries.create', { type: 'dish', title: 'Soup', slug: 'soup', fields: { about: '<p>Fresh from the farm.</p>', from: 'zorbak' } });
    await env.ok('publish');
    expect((await env.get('/_kz/search/en.json')).status).toBe(404);
    // It can stand in the text of an entry alone.
    await env.ok('entries.create', { type: 'dish', title: 'Find', slug: 'find', fields: { about: '<kz-slot name="search"></kz-slot>' } });
    await env.ok('publish');
    const find = await searchOn('/dishes/find');
    expect([find('soup'), find('farm'), find('zorbak')]).toEqual([['Soup'], ['Soup'], []]);
    expect(await (await env.get('/_kz/search/en.json')).text()).not.toMatch(/zorbak/i);
  });

  it('says of an article its category, of a category the one above it, and no more about them than their pages', async () => {
    await withBlog(['en'], { categories: ['Garden', 'Pots'] });
    await env.ok('entries.update', { id: 'category-pots', fields: { parent: 'garden' } });
    await env.ok('components.set', { name: 'blog-category', html: `${(await env.ok('components.get', { name: 'blog-category' })).html}<p>Articles: <kz-field name="count"></kz-field></p>` });
    for (const title of ['Spring', 'Summer']) await article(title, `<h2>Soil</h2><h2>Water</h2><h2>Light</h2><p>${'Words. '.repeat(400)}</p>`, { fields: { categories: ['pots'] } });
    await env.ok('publish');
    const find = await searchOn('/blog');
    expect(await main('/blog/spring')).toMatch(/2 min read.*Related articles/s);
    expect([find('read'), find('related'), find('contents')]).toEqual([[], [], []]);
    expect(['spring', 'pots', 'garden'].map((q) => find.rows(q)[0].page).map((p) => [p.title, p.place, p.text])).toEqual([['Spring', 'Pots', 'Ngắn gọn.'], ['Pots', 'Garden', 'Articles: 2'], ['Garden', 'Blog', 'Articles: 2']]);
  });

  it('has a new address after each publish; a page that is open since before gets what is there now', async () => {
    await withBlog(['en']);
    await env.ok('publish');
    const old = addressIn(await (await env.get('/blog')).text())!;
    const first = await env.get(old);
    expect([first.status, first.headers.get('content-type'), first.headers.get('cache-control')]).toEqual([200, 'application/json; charset=utf-8', 'public, max-age=31536000, immutable']);
    await article('Later', '<p>Text.</p>');
    await env.ok('publish');
    const now = addressIn(await (await env.get('/blog')).text())!;
    expect(now).not.toBe(old);
    const late = await env.get(old);
    expect([late.headers.get('cache-control'), await late.text()]).toEqual(['no-store', await (await env.get(now)).text()]);
  });

  it('is there before anybody searches: a server makes it after each publish', async () => {
    await withBlog(['en', 'vi']);
    const ahead = new Ahead(env.platform);
    for (const title of ['One', 'Two']) {
      await article(title, '<p>Text.</p>');
      await env.ok('publish');
      await ahead.look();
      const made = vi.spyOn(UrlTable.prototype, 'href');
      const [english, vietnamese] = await Promise.all(['en', 'vi'].map(async (locale) => (await env.get(`/_kz/search/${locale}.x.json`)).text()));
      expect(made).not.toHaveBeenCalled();
      made.mockRestore();
      expect([english, vietnamese]).toEqual([expect.stringContaining(title), expect.stringContaining('/vi/blog')]);
    }
  });

  it('is there from the start of the server on, also of one that makes no sizes of pictures', async () => {
    await withBlog(['en']);
    await env.ok('publish');
    env.platform.closeAll();
    const made = vi.spyOn(UrlTable.prototype, 'href'), { close } = await startServer({ port: await freePort(), host: '127.0.0.1', dataDir: env.dir, images: 'none', quiet: true });
    try { await expect.poll(() => made.mock.calls.length).toBeGreaterThan(0); } finally { made.mockRestore(); await close(); }
  });

  it('that is made in advance rests between its steps, until somebody wants it', async () => {
    await withBlog(['en']);
    for (const title of ['One', 'Two', 'Three', 'Four', 'Five', 'Six']) await article(title, '<p>Text.</p>');
    await env.ok('publish');
    const d = loadPublished(env.platform.site('demo'))!, rest = vi.fn(() => new Promise(() => undefined)); // it never ends
    const early = searchIndex(d, 'en', false, rest);
    await expect.poll(() => rest.mock.calls.length).toBe(1);
    expect(JSON.parse((await searchIndex(d, 'en'))!).pages.length).toBeGreaterThan(6);
    expect(await early).toBe(await searchIndex(d, 'en'));
    expect(rest).toHaveBeenCalledTimes(1);
  });

  it('knows every heading of an article, before the same words in a text, and shows the one with most of them', async () => {
    await withBlog(['en']);
    const parts = ['What is a website?', ...Array.from({ length: 30 }, (_, i) => `Question ${i + 1} about tires and rims`), 'What is a landing page?'];
    await article('Long', parts.map((x, i) => `<h${2 + (i % 2)}>${x}</h${2 + (i % 2)}><p>Words.</p>`).join(''), { date: '2026-01-01' });
    await article('Newer', '<p>A landing page: what it is.</p>', { date: '2026-02-01' });
    await env.ok('publish');
    const find = await searchOn('/blog');
    expect([find('landing page'), find('question 30')]).toEqual([['Long', 'Newer'], ['Long']]);
    expect(js.textOf(find.index, find.rows('what is a landing page')[0])).toBe('What is a landing page? … Ngắn gọn.');
  });

  it('has the first headings of each article where those of the whole website would weigh too much', async () => {
    const d = await withArticles(Array.from({ length: 60 }, (_, i) => ({ title: `Article ${i}`, summary: 'Short.', body: Array.from({ length: i ? 300 : 9 }, (_, n) => `<h2>Heading ${n} of all that stand here</h2>`).join('') })));
    const heads: string[][] = JSON.parse((await searchIndex(d, 'en'))!).pages.filter((p: string[]) => p[0]!.startsWith('Article')).map((p: string[]) => p[5]!.split('\n'));
    expect(heads.flat().join('').length).toBeLessThan(400_000);
    expect(heads.map((x) => x[0])).toEqual(heads.map(() => 'Heading 0 of all that stand here'));
    expect(heads.map((x) => x.length).sort((a, b) => a - b).slice(0, 2)).toEqual([9, heads.at(-1)!.length]);
  });

  it('has every word of 200 articles of 1,200 words, and weighs less than 160 KB for 300 of them', async () => {
    const words = chance(4_000), texts = Array.from({ length: 300 }, () => ({ title: words(8), summary: words(30), body: Array.from({ length: 8 }, () => `<h2>${words(6)}</h2><p>${words(144)}</p>`).join('') }));
    const d = await withArticles(texts), some = texts.slice(0, 200), index = js.read(JSON.parse((await searchIndex({ ...d, entries: d.entries.slice(0, 200) }, 'en'))!));
    const all = some.map((x) => new Set(`${x.title} ${x.summary} ${x.body}`.match(/[a-z]+/g)!));
    // Each fortieth word of the texts, from one that is on all pages to one that is on a single one.
    for (const w of [...new Set(all.flatMap((x) => [...x]))].filter((x, i) => i % 40 === 0 && x.length > 1)) expect([w, js.find(index, w)!.length, js.partly(index, w)]).toEqual([w, all.filter((x) => [...x].some((y) => y.startsWith(w))).length, 0]);
    const file = (await searchIndex(d, 'en'))!;
    expect(JSON.parse(file).pages).toHaveLength(302);
    expect(gzipSync(file).length).toBeLessThan(160 * 1024);
  });

  it('of a larger website has the words that tell most about each page, and says of which others there are more', async () => {
    const words = chance(30_000), body = (i: number) => `<p>${words(4_000)} everywhere ${i < 40 ? 'oftenword' : ''} ${i < 30 ? 'seldomword '.repeat(i === 9 ? 6 : 1) : ''} ${i === 7 ? 'topicword '.repeat(9) : ''}</p>`;
    const d = await withArticles(Array.from({ length: 140 }, (_, i) => ({ title: i === 3 ? 'Everywhere' : `Page ${i}`, summary: 'Short.', body: `${i === 5 ? '<h2>Oftenword and headword</h2>' : ''}${body(i)}` })));
    const file = (await searchIndex(d, 'en'))!, x = JSON.parse(file), index = js.read(x), found = (q: string) => [js.find(index, q)!.map((r) => r.page.title), js.partly(index, q)];
    expect(x.words.length).toBeLessThan(330_000);
    expect([` ${x.common} `, ` ${x.often} `]).toEqual([expect.stringContaining(' everywhere '), expect.stringContaining(' oftenword ')]);
    // What is on many pages is known where it shows. It loses no page that has the other words, and a word that is nowhere is told as before.
    expect([found('everywhere'), found('oftenword'), found('everywhere oftenword'), found('topicword'), found('headword')]).toEqual([[['Everywhere'], 2], [['Page 5'], 2], [['Page 5'], 2], [['Page 7'], 0], [['Page 5'], 0]]);
    expect([found('topicword everywhere'), found('nowhere everywhere')]).toEqual([[['Page 7'], 1], [[], 1]]);
    // One that tells little about most of its pages is known where it tells most.
    const some = js.find(index, 'seldomword')!.map((r) => r.page.title);
    expect([some.includes('Page 9'), some.length < 30, js.partly(index, 'seldomword')]).toEqual([true, true, 2]);
    // Page 7 has it too, which the index does not know: a page with the other words is shown then, but where one is known to have all of them only such pages.
    expect([some.includes('Page 7'), found('topicword seldomword'), found('nowhere seldomword')]).toEqual([false, [['Page 7'], 1], [[], 1]]);
    expect(js.find(index, 'page seldomword')!.map((r) => r.page.title)).toEqual(some);
  });
});

describe('the field', () => {
  it('is on the list of a new blog; one that is there stays as it is, and a page without it gets no script', async () => {
    await withBlog(['en']);
    await env.ok('publish');
    const html = await main('/blog');
    expect(html).toMatch(/<h1>Blog<\/h1>\s*<div class="kz-search" data-kz-search="[^"]+"><form class="kz-search-form" role="search" action="\/blog" method="get"><label class="sr-only" for="kz-search">Search this website<\/label><input type="search" id="kz-search" name="q"/);
    expect(html).toContain('<noscript><p>To search, please turn on JavaScript in your browser.</p></noscript>');
    expect(await (await env.get('/blog')).text()).toContain(`<script src="${SEARCH_JS_PATH}" defer></script>`);
    const home = await (await env.get('/')).text();
    expect([home.includes(SEARCH_JS_PATH), home.includes('kz-search')]).toEqual([false, false]);
    await env.ok('sections.update', { id: 'blog-list', html: '<section data-kz-section="blog-list"><h1>Blog</h1><kz-slot name="list" of="article"></kz-slot></section>' });
    await env.ok('blog.setup');
    expect((await env.ok('sections.get', { id: 'blog-list' })).html).not.toContain('search');
  });

  it('with results= is only the field and leads to that page in the language of the reader', async () => {
    await withBlog(['en', 'vi']);
    const field = (id: string, to: string) => env.ok('sections.update', { id, html: hero(id, 'Welcome', `<kz-slot name="search" results="${to}" label="Find a guide"></kz-slot>`) });
    await field('home-hero', '/blog');
    await field('home-vi-hero', '/blog');
    await env.ok('publish');
    const html = await main('/');
    expect(html).toContain('<form class="kz-search-form" role="search" action="/blog" method="get"><label class="sr-only" for="kz-search">Find a guide</label>');
    expect([html.includes('data-kz-search'), (await (await env.get('/')).text()).includes(SEARCH_JS_PATH)]).toEqual([false, false]);
    expect(await main('/vi')).toContain('action="/vi/blog"');
    // A field that leads to nothing is a broken link.
    const wrong = async (to: string) => { await field('home-hero', to); return (await env.ok('validate')).errors.map((x: any) => [x.code, x.data.to, x.data.at.section]); };
    expect(await wrong('/blog')).toEqual([]);
    expect(await wrong('/none')).toEqual([['broken_link', '/none', 'home-hero']]);
    expect(await wrong('/')).toEqual([['search_no_results', '/', 'home-hero']]);
  });

  it('stands in the header of every page when the site names the page of the results', async () => {
    await withBlog(['en', 'vi']);
    const header = async (path: string) => /<header class="kzh[\s\S]*?<\/header>/.exec(await (await env.get(path)).text())![0];
    const leads = async (path: string) => /<div class="kzh-find"><form class="kz-search-form" role="search" action="([^"]+)"/.exec(await header(path))?.[1];
    const lead = async (search: string | null) => {
      await env.ok('site.update', { patch: { header: { search } } });
      const { warnings } = await env.ok('validate');
      await env.ok('publish');
      return warnings.filter((x: any) => x.where === 'settings.header.search').map((x: any) => [x.code, x.data.to]);
    };
    await env.ok('publish');
    expect(await header('/')).not.toContain('search');
    expect((await env.ok('pages.list')).pages.filter((p: any) => p.search).map((p: any) => p.path).sort()).toEqual(['/blog', '/vi/blog']);
    expect(await lead('/blog')).toEqual([]);
    expect([await leads('/'), await leads('/vi')]).toEqual(['/blog', '/vi/blog']);
    // A form loses the words when its address is sent on, so it follows a page that gets another address.
    await env.ok('pages.update', { id: 'blog', slug: 'news' });
    expect(await lead('/blog')).toEqual([]);
    expect([await leads('/'), await leads('/vi')]).toEqual(['/news', '/vi/blog']);
    // It has gone live like that perhaps, so it holds up no publish.
    expect([await lead('/'), await lead('/none')]).toEqual([[['search_no_results', '/'], ['search_no_results', '/vi']], [['broken_link', '/none']]]);
    expect([await lead(null), await leads('/')]).toEqual([[], undefined]);
  });

  it('searches the draft in a preview, for who has the page of the preview', async () => {
    await withBlog(['en']);
    await env.ok('publish');
    await article('Not public yet', '<p>Text.</p>');
    await article('Half written', '<p>Text.</p>', { status: 'draft' });
    const headers = { authorization: `Bearer ${env.token(['read'])}` };
    const open = async (query = '') => {
      const page = await env.get(`/_kz/preview/blog?site=demo${query}`, 'demo.test', headers);
      expect(page.headers.get('content-security-policy')).toContain('http://demo.test/_kz/search/');
      const address = addressIn(await page.text())!.replaceAll('&amp;', '&'), res = await env.get(address);
      expect([res.status, res.headers.get('cache-control'), res.headers.get('access-control-allow-origin')]).toEqual([200, 'no-store', '*']);
      const index = js.read(await res.json());
      return { address, found: ['public', 'written'].map((q) => js.find(index, q)!.length) };
    };
    const draft = await open();
    expect([draft.found, (await open('&as=visitor')).found, (await open('&as=live')).found]).toEqual([[1, 1], [1, 0], [0, 0]]);
    expect((await env.get(draft.address.replace(/ticket=[^&]+/, 'ticket=x'))).status).toBe(404);
    // Without a ticket there is only what is public, whatever name is asked for.
    expect(await (await env.get('/_kz/search/en.draft.json')).text()).not.toContain('public');
    // The ticket of a picture opens no texts.
    const other = env.platform.instance.previewTicket(env.platform.instance.tokens()[0]!.id, 'demo', 60_000, 'files')!.value;
    expect((await env.get(`/_kz/search/en.draft.json?ticket=${other}`)).status).toBe(404);
  });

  it('works in a folder of files: with each language that has the field goes its index', async () => {
    await withBlog(['en', 'vi']);
    await article('Only here', '<p>Text.</p>');
    const files = async () => { await env.ok('publish'); const out = new Map<string, string>(); await exportSite(env.platform, 'demo', async (p, b) => { out.set(p, typeof b === 'string' ? b : ''); }, { origin: 'https://example.com' }); return out; };
    const out = await files(), en = addressIn(out.get('blog.html')!)!, vi = addressIn(out.get('vi/blog.html')!)!;
    expect([...out.keys()].filter((p) => /search/.test(p)).sort()).toEqual([SEARCH_JS_PATH, en, vi].map((p) => p.slice(1)).sort());
    expect([out.get(en.slice(1))!.includes('Only here'), out.get(vi.slice(1))!.includes('Only here')]).toEqual([true, false]);
    expect(out.get('_headers')).toContain('/_kz/search/*\n  Cache-Control: public, max-age=31536000, immutable');
    for (const id of ['blog-list', 'blog-list-vi']) await env.ok('sections.update', { id, html: `<section data-kz-section="${id}"><h1>Blog</h1></section>` });
    expect([...(await files()).keys()].filter((p) => p.startsWith('_kz/search/'))).toEqual([]);
  });
});

describe.skipIf(!chrome)('in a browser', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await launch(); });
  afterAll(() => browser.close());

  it('shows results while somebody types, keeps the words in the address, and the way back leads to the page as it was', async () => {
    await withBlog(['vi']);
    for (let i = 1; i <= 12; i++) await article(`Hướng dẫn số ${i}`, '<p>Nội dung.</p>', { date: `2026-01-${String(i).padStart(2, '0')}` });
    await env.ok('publish');
    const { url, stop } = await listen(env);
    try {
      await inPage(browser, {}, async (page) => {
        const asked: string[] = [];
        page.on('request', (r) => asked.push(new URL(r.url()).pathname));
        const rows = page.locator('.kz-search-list > li'), said = page.locator('.kz-search-said'), articles = page.locator('.kz-card');
        await page.goto(`${url}/blog`, { waitUntil: 'networkidle' });
        expect(asked.filter((p) => p.startsWith('/_kz/search/'))).toEqual([]);
        await page.locator('#kz-search').focus();
        await page.keyboard.type('huong');
        await rows.first().waitFor();
        expect([await rows.count(), await said.textContent(), await articles.first().isVisible(), new URL(page.url()).search]).toEqual([10, 'Tìm thấy 12 kết quả', false, '?q=huong']);
        expect(await rows.first().locator('a').innerHTML()).toBe('<mark>Hướng</mark> dẫn số 12');
        expect(await rows.first().locator('.kz-search-where').textContent()).toBe('Blog · 12 tháng 1, 2026');
        await page.getByRole('button', { name: 'Xem thêm' }).press('Enter');
        expect([await rows.count(), await page.evaluate(() => document.activeElement?.textContent)]).toEqual([12, 'Hướng dẫn số 2']);
        await page.locator('#kz-search').fill('khong co');
        await expect.poll(() => said.textContent()).toBe('Không có kết quả nào cho “khong co”. Hãy thử từ khác hoặc dùng ít từ hơn.');
        expect([await rows.count(), await articles.first().isVisible()]).toEqual([0, true]);
        await page.goBack();
        await expect.poll(() => page.locator('#kz-search').inputValue()).toBe('');
        expect([new URL(page.url()).search, await said.textContent()]).toEqual(['', '']);
        // One letter is wrong: the results of the word that is meant, or the words to choose from, each with an address.
        await article('Khung ảnh', '<p>Khuôn và khung.</p>');
        await env.ok('publish');
        await page.goto(`${url}/blog?q=huogn+dan`);
        await expect.poll(() => said.textContent()).toBe('Không có kết quả nào cho “huogn dan”. Đây là kết quả cho “hướng dan”.');
        expect([await rows.count(), new URL(page.url()).search]).toEqual([10, '?q=huogn+dan']);
        await page.locator('#kz-search').fill('khuong');
        await expect.poll(() => said.textContent()).toBe('Không có kết quả nào cho “khuong”. Có phải bạn muốn tìm khung hoặc khuôn?');
        expect([await rows.count(), await articles.first().isVisible()]).toEqual([0, true]);
        await said.getByRole('link', { name: 'khung' }).click();
        await expect.poll(() => said.textContent()).toBe('Tìm thấy 1 kết quả');
        expect([await page.locator('#kz-search').inputValue(), new URL(page.url()).searchParams.get('q')]).toEqual(['khung', 'khung']);
        // A whole question is answered with what fits it best, and nobody reads that there is nothing.
        await page.goto(`${url}/blog?q=${encodeURIComponent('cho tôi xem hướng dẫn số 12 với')}`);
        await expect.poll(() => said.textContent()).toBe('Tìm thấy 1 kết quả');
        expect(await rows.locator('a').innerHTML()).toBe('<mark>Hướng dẫn số 12</mark>');
        // Somebody sends the address on, and the words are only words.
        await page.goto(`${url}/blog?q=${encodeURIComponent('số <img src=x onerror=alert(1)>')}`);
        await expect.poll(() => said.textContent()).toContain('<img src=x onerror=alert(1)>');
        expect(await page.locator('main img').count()).toBe(0);
      });
      await inPage(browser, { javaScriptEnabled: false }, async (page) => {
        await page.goto(`${url}/blog`);
        await page.locator('#kz-search').fill('huong dan');
        await page.keyboard.press('Enter');
        await page.waitForURL(`${url}/blog?q=huong+dan`);
        expect([await page.locator('.kz-search noscript p').isVisible(), await page.locator('.kz-card').first().isVisible()]).toEqual([true, true]);
      });
    } finally { await stop(); }
  });

  it('says that there are more pages where the file of a large website does not know them all', async () => {
    await withBlog(['en']);
    await article('Choose your hosting', '<p>Text.</p>');
    await env.ok('publish');
    const { url, stop } = await listen(env);
    try {
      await inPage(browser, {}, async (page) => {
        await page.route('**/_kz/search/*', async (route) => { const response = await route.fetch(); await route.fulfill({ response, json: { ...(await response.json()), common: 'google', often: 'hosting' } }); });
        const said = page.locator('.kz-search-said'), rows = page.locator('.kz-search-list > li');
        await page.goto(`${url}/blog?q=hosting`);
        await expect.poll(() => said.textContent()).toBe('Best results: 1. More pages may have “hosting” in their text. Add a word to find the right one.');
        expect(await rows.count()).toBe(1);
        await page.locator('#kz-search').fill('google');
        await expect.poll(() => said.textContent()).toBe('“google” is on many pages. Add a word to find the right one.');
        await page.locator('#kz-search').fill('choose');
        await expect.poll(() => said.textContent()).toBe('Results: 1');
      });
    } finally { await stop(); }
  });

  it('in the header is a field where there is room, else an icon that opens it, a button gives way to the name of the site, and without one the search stands at the end', async () => {
    await withBlog(['vi']);
    await article('Tạo Website', '<p>Nội dung.</p>');
    await env.ok('menus.set', { name: 'main', items: Array.from({ length: 7 }, (_, i) => ({ label: `Mục thứ ${i + 1}`, href: '/blog' })) });
    const header = async (more: object) => { await env.ok('site.update', { patch: { header: { search: '/blog' }, ...more } }); await env.ok('publish'); };
    await header({});
    const { url, stop } = await listen(env);
    /** The field of the header at this width: whether it shows, how wide it is with the focus, and by how much the page is wider than the window. */
    const at = (width: number, then?: (page: Page) => Promise<void>) => inPage(browser, { viewport: { width, height: 700 } }, async (page) => {
      await page.goto(url);
      const now = () => page.evaluate(() => { const x = document.querySelector('.kzh-find input')!; return getComputedStyle(x).opacity === '1' && x.getBoundingClientRect().width; });
      const field = !!await now();
      await page.locator('.kzh-find').click();
      const open = await now(), over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      await then?.(page);
      return { field, open, over };
    });
    try {
      expect(await at(1280)).toEqual({ field: true, open: 224, over: 0 });
      expect(await at(390, async (page) => {
        await page.keyboard.type('tao web');
        await page.keyboard.press('Enter');
        await page.locator('.kz-search-list > li').first().waitFor();
        expect(page.url()).toBe(`${url}/blog?q=tao+web`);
      })).toEqual({ field: false, open: 286, over: 0 });
      await header({ name: 'Nova', business: { phone: '+15555550123' } });
      await env.ok('site.update', { patch: { header: { cta: { label: 'Đặt lịch hẹn', href: '/' } } } });
      await env.ok('publish');
      for (const width of [1100, 1024]) expect([width, await at(width)]).toEqual([width, { field: false, open: 224, over: 0 }]);
      const button = (width: number) => inPage(browser, { viewport: { width, height: 700 } }, async (page) => {
        await page.goto(url);
        return page.evaluate(() => { const b = document.querySelector('.kzh-cta .primary')!.getBoundingClientRect(), row = document.querySelector('.kzh')!.getBoundingClientRect(); return b.bottom < row.bottom; });
      });
      expect(await button(390)).toBe(true);
      await header({ name: 'Tiệm bánh mì bến cảng' });
      expect([await button(390), await button(900)]).toEqual([false, true]);
      /** What is left at the end of the header, and between the search and the icon of the menu beside the usual gap. */
      const ends = (width: number) => inPage(browser, { viewport: { width, height: 700 } }, async (page) => {
        await page.goto(url);
        return page.evaluate(() => {
          const row = document.querySelector('.kzh-in')!, { paddingRight, columnGap } = getComputedStyle(row), box = (at: string) => row.querySelector(at)!.getBoundingClientRect();
          const menu = box('.kzh-menu'), last = Math.max(...[...row.children].map((x) => x.getBoundingClientRect().right));
          return [row.getBoundingClientRect().right - parseFloat(paddingRight) - last, menu.width && menu.left - box('.kzh-find').right - parseFloat(columnGap)].map(Math.round);
        });
      });
      for (const phone of ['+15555550123', null]) {
        await header({ header: { cta: null }, business: { phone } });
        for (const width of [1280, 900, 390]) expect([phone, width, await ends(width)]).toEqual([phone, width, [0, 0]]);
      }
    } finally { await stop(); }
  });

  it('in a full header leaves the menu in one line', async () => {
    await withBlog(['vi']);
    await env.ok('menus.set', { name: 'main', items: ['Trang chủ', 'Dịch vụ', 'Bảng giá', 'Bài viết', 'Giới thiệu', 'Liên hệ'].map((label) => ({ label, href: '/blog' })) });
    await env.ok('site.update', { patch: { business: { phone: '+15555550123' }, header: { cta: { label: 'Đặt lịch hẹn', href: '/' } } } });
    await env.ok('publish');
    const { url, stop } = await listen(env);
    /** So many letters can the name of the website have before the menu breaks. */
    const letters = () => inPage(browser, { viewport: { width: 1280, height: 700 } }, async (page) => {
      await page.goto(url);
      return page.evaluate(() => {
        const name = document.querySelector('.kzh-brand')!, menu = document.querySelector('.kzh-nav')!, line = menu.getBoundingClientRect().height;
        let n = 0;
        do name.textContent = 'n'.repeat(++n); while (n < 200 && menu.getBoundingClientRect().height === line);
        return n - 1;
      });
    });
    try {
      const before = await letters();
      expect(before).toBeGreaterThan(0);
      await env.ok('site.update', { patch: { header: { search: '/blog' } } });
      await env.ok('publish');
      expect(await letters()).toBeGreaterThanOrEqual(before);
    } finally { await stop(); }
  });
});
