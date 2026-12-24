// Names in every script: a title always gets an address, over each command that makes one, and what is made this way is plain ASCII that
// every release reads. addressFor and fileNameFor of core/util.ts are also what the admin takes.
import { afterEach, describe, expect, it } from 'vitest';
import { NodeFetcher } from '../src/adapters/node/fetch.js';
import { addressFor, fileNameFor, slugify } from '../src/core/util.js';
import { idStr, slugStr } from '../src/core/schema.js';
import { makeEnv, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

/** The same as an assistant sends them. */
async function mcp(e: Env, name: string, args: Record<string, unknown>) {
  const r = await e.app.request('/mcp', { method: 'POST', headers: { host: 'demo.test', authorization: `Bearer ${e.token(['publish', 'design', 'content'])}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  const { result } = (await r.json()) as any;
  if (result.isError) throw new Error(JSON.stringify(result.content));
  return result.structuredContent.data ?? result.structuredContent;
}

const LATIN: [string, string][] = [
  ['Giới thiệu về chúng tôi', 'gioi-thieu-ve-chung-toi'], ['Đặt lịch', 'dat-lich'], ['Über uns', 'uber-uns'], ['Fußpflege & Maniküre', 'fusspflege-manikure'], ['GRÖẞE', 'grosse'],
  ['Smørbrød på Ås', 'smorbrod-pa-as'], ['Ærlig håndverk', 'aerlig-handverk'], ['Œuvres d’été', 'oeuvres-d-ete'], ['Año nuevo', 'ano-nuevo'], ['Łódź', 'lodz'], ['Þjónusta í Reykjavík', 'thjonusta-i-reykjavik'],
  ['ＧＥＬ　Ｎａｉｌ １', 'gel-nail-1'], ['iPhone修理', 'iphone'], ['2027', '2027'], ['24/7', '24-7'], ['50 m²', '50-m'],
];
/** Nothing in Latin letters, or only what says nothing without the rest. */
const OTHERS = ['关于我们', '法式美甲', '3つのコース', 'ネイル＆ハンドケア', 'हमारे बारे में', 'من نحن', 'О нас', 'Маникюр и педикюр', 'Σχετικά', '소개', 'A班', '٣ خدمات', '🎁', '…'];

it('a text keeps its Latin letters, also those that do not come apart, and other scripts leave none that say nothing', () => {
  expect(LATIN.map(([title]) => [title, slugify(title)])).toEqual(LATIN);
  expect(OTHERS.map((title) => [title, slugify(title)])).toEqual(OTHERS.map((title) => [title, '']));
});

it('addressFor makes a free one of every title, fileNameFor of every file', () => {
  const taken = (list: string[]) => (x: string) => list.includes(x);
  expect(addressFor('Über uns', 'page', taken([]), 4)).toBe('uber-uns');
  expect(addressFor('Über uns', 'page', taken(['uber-uns']), 4)).toBe('uber-uns-2');
  expect(addressFor('关于我们', 'page', taken([]), 2)).toBe('page-2');
  expect(addressFor('关于我们', 'page', taken(['page-2', 'page-3']), 2)).toBe('page-4');
  expect(addressFor('', '价格', taken([]))).toBe('item-1');
  for (const title of [...LATIN.map(([t]) => t), ...OTHERS, 'x'.repeat(200), '字'.repeat(200)]) expect(addressFor(title, 'page', taken([]))).toMatch(/^[a-z0-9][a-z0-9-]{0,79}$/);

  const files = (list: string[], o = {}) => list.map((x) => fileNameFor(x, taken(['file-3.jpg']), { from: 3, ...o }));
  expect(files(['IMG_2027.01.JPG', 'Ảnh đẹp nhất.jpg', 'Fußpflege.webp', 'photo', '.jpg'])).toEqual(['img_2027.01.jpg', 'anh-dep-nhat.jpg', 'fusspflege.webp', 'photo.bin', 'file-4.jpg']);
  expect(files(['店の写真.jpg', '图片1.png', 'фото.PNG', 'فيلم.mp4'])).toEqual(['file-4.jpg', 'file-3.png', 'file-3.png', 'file-3.mp4']);
  expect(files(['foto.tmp', '写真.tmp'], { ext: 'webp' })).toEqual(['foto.webp', 'file-3.webp']);
});

describe('every command that makes an address takes a title in any script', () => {
  it('pages: the address is free, never the home page, and one that is given stays', async () => {
    const e = env = await makeEnv({ locales: ['zh', 'en'] });
    const made: any[] = [];
    for (const title of OTHERS) made.push(await mcp(e, 'pages_create', { title }));
    expect(made.map((p) => p.path)).toEqual(OTHERS.map((_, i) => `/page-${i + 2}`));
    expect(made.map((p) => p.id)).toEqual(OTHERS.map((_, i) => `page-${i + 2}`));
    // Below another page, in another language, and beside one that somebody named page-18.
    expect(await mcp(e, 'pages_create', { title: '团队', parent: 'page-2' })).toMatchObject({ path: '/page-2/page-16', id: 'page-16' });
    expect(await mcp(e, 'pages_create', { title: '关于', locale: 'en' })).toMatchObject({ path: '/en/page-2', id: 'page-2-en' });
    await mcp(e, 'pages_create', { title: 'Eighteen', slug: 'page-18' });
    expect(await mcp(e, 'pages_create', { title: '价格' })).toMatchObject({ path: '/page-19' });
    expect(await mcp(e, 'pages_create', { title: '价格', slug: 'jia-ge' })).toMatchObject({ path: '/jia-ge', id: 'jia-ge' });

    for (const [title, slug] of LATIN.slice(0, 7)) expect((await mcp(e, 'pages_create', { title })).path).toBe(`/${slug}`);
    expect((await mcp(e, 'pages_create', { title: 'Über uns' })).path).toBe('/uber-uns-2');
    // An address of the server is none for a page: it takes the next one instead of an error about a word that nobody typed.
    expect((await mcp(e, 'pages_create', { title: 'Media' })).path).toBe('/media-2');
    // Only who says so gets the home page.
    expect((await e.run('pages.create', { title: '首页', slug: '' })).error?.code).toBe('slug_taken');
    expect((await e.run('pages.create', { title: '团队', parent: 'nobody' })).error?.code).toBe('page_not_found');
    expect((await e.ok('validate')).errors).toEqual([]);

    // Sections and translations take the id of the page.
    expect(await mcp(e, 'sections_create', { page: 'page-2', html: '<section class="kz-section"><h1>关于我们</h1></section>' })).toMatchObject({ id: 'page-2-1' });
    expect(await mcp(e, 'pages_translate', { id: 'page-2', locale: 'en', title: 'About us' })).toMatchObject({ id: 'page-2-en-2', path: '/en/page-2-2' });
    expect(await mcp(e, 'pages_translate', { id: 'page-3', locale: 'en', title: 'Nails' })).toMatchObject({ id: 'page-3-en', path: '/en/page-3' });
  });

  it('entries: in a list without pages, with pages, and in another language', async () => {
    const e = env = await makeEnv({ locales: ['ja', 'en'] });
    await e.ok('types.set', { id: 'price', def: { name: '料金', fields: [{ name: 'price', label: '価格', type: 'money' }] } });
    await e.ok('types.set', { id: 'course', def: { name: 'コース', url: '/courses/{slug}', fields: [] } });
    const ids: string[] = [];
    for (const title of OTHERS) ids.push((await mcp(e, 'entries_create', { type: 'price', title, fields: { price: 30 } })).id);
    expect(ids).toEqual(OTHERS.map((_, i) => `price-${i + 1}`));
    const [first, second] = [await mcp(e, 'entries_create', { type: 'course', title: 'ジェルネイル' }), await mcp(e, 'entries_create', { type: 'course', title: 'ジェルネイル' })];
    expect([first.path, second.path]).toEqual(['/courses/course-1', '/courses/course-2']);
    expect(first).not.toHaveProperty('slugAdjusted');
    expect(await mcp(e, 'entries_create', { type: 'course', title: 'ネイル', locale: 'en', translationOf: first.id })).toMatchObject({ id: 'course-1-en', path: '/en/courses/course-1' });
    expect(await mcp(e, 'entries_create', { type: 'course', title: 'Gel', slug: '' })).toMatchObject({ path: '/courses/gel', id: 'course-gel' });
    // One that was deleted leaves a number free, and one that is there keeps it.
    await e.ok('entries.delete', { id: 'price-3' });
    expect((await mcp(e, 'entries_create', { type: 'price', title: '新しい' })).id).toBe('price-15');
    await e.ok('publish');
    expect(await (await e.get('/courses/course-1')).text()).toContain('ジェルネイル');
  });

  it('a blog: categories, authors and articles, and the second run adds none again', async () => {
    const e = env = await makeEnv({ locales: ['zh', 'en'] });
    const input = { categories: ['新闻', { zh: '指南', en: 'Guides' }, 'Новости'], authors: ['王芳', 'Åse Bjørk'] };
    const { created } = await mcp(e, 'blog_setup', input);
    expect(created.filter((x: string) => x.startsWith('entry '))).toEqual(['entry category-1', 'entry category-2', 'entry category-guides-en', 'entry category-3', 'entry author-1', 'entry author-ase-bjork']);
    expect((await mcp(e, 'blog_setup', input)).created).toEqual([]);
    expect(await mcp(e, 'entries_create', { type: 'article', title: '春季新款', fields: { summary: '…', body: '<p>…</p>', categories: ['category-1'], author: 'author-1' } })).toMatchObject({ id: 'article-1', path: '/blog/article-1' });
    expect((await e.ok('validate')).errors).toEqual([]);
  });

  it('pictures from an address with such a name', async () => {
    const e = env = await makeEnv();
    const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    e.platform.ports.fetcher = { safeFetch: async () => ({ ok: true, status: 200, body: png, headers: new Headers() }) } as unknown as NodeFetcher;
    const from = async (name: string) => (await mcp(e, 'media_upload', { url: `https://example.com/${name}`, alt: 'x' })).path;
    expect([await from(encodeURIComponent('店の写真.jpg')), await from(encodeURIComponent('图片.png')), await from(encodeURIComponent('Ảnh đẹp.png')), await from('%E5%85.png')]).toEqual(['file-1.png', 'file-2.png', 'anh-dep.png', 'e5-85.png']);
  });

  it('ids and links of a list by a value in another script lead to each other', async () => {
    const e = env = await makeEnv({ locales: ['zh'] });
    await e.ok('types.set', { id: 'service', def: { name: '服务', card: 'row', fields: [{ name: 'kind', label: '类别', type: 'text' }] } });
    await e.ok('components.set', { name: 'row', html: '<div id="{kind}"><a href="/#{kind}"><kz-field name="kind"></kz-field></a></div>' });
    for (const [title, kind] of [['法式', '美甲'], ['足部', '护理'], ['Spa', 'Fuß']]) await e.ok('entries.create', { type: 'service', title, fields: { kind } });
    await e.ok('sections.create', { page: 'home', html: '<section class="kz-section"><kz-slot name="list" of="service"></kz-slot></section>' });
    const { html } = await e.ok('preview.render', { path: '/', full: true });
    const pairs = [...html.matchAll(/<div id="([^"]*)"><a href="\/#([^"]*)"/g)].map((m: RegExpMatchArray) => [m[1], m[2]]);
    expect(pairs).toHaveLength(3);
    for (const [id, link] of pairs) expect(id).toBe(link);
    expect(new Set(pairs.map(([id]) => id)).size).toBe(3);
    expect(pairs.map(([id]) => id)).toContain('fuss');
  });
});

it('what is made this way is what every release takes as an id and a slug', () => {
  for (const title of [...OTHERS, ...LATIN.map(([t]) => t)]) {
    const a = addressFor(title, 'page', () => false);
    expect([idStr.safeParse(a).success, slugStr.safeParse(a).success], title).toEqual([true, true]);
  }
});
