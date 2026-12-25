// An article leads on: ids at its headings, its contents, the articles beside it and related to it, categories below others, tags, and the facts
// about reading it.
import { afterEach, describe, expect, it } from 'vitest';
import { exportSite } from '../src/export/static.js';
import { t } from '../src/i18n/index.js';
import { TOC_JS_PATH } from '../src/render/assets.js';
import { makeEnv, type Env } from './helpers.js';

let env: Env;
afterEach(() => env?.close());

const page = async (path: string) => {
  const r = await env.ok('preview.render', { path, full: true, uncut: true });
  expect(r.status, path).toBe(200);
  return r.html as string;
};
const main = (html: string) => /<main id="main">([\s\S]*)<\/main>/.exec(html)![1]!;
const jsonLd = (html: string, type: string): any => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1]!)).find((x) => x['@type'] === type);
/** The page of an article, or of another entry, made of one component. */
const design = (html: string, name = 'blog-article') => env.ok('components.set', { name, html });
const article = (title: string, o: Record<string, any> = {}) => {
  const { body = '<p>Text.</p>', categories, tags, ...rest } = o;
  return env.ok('entries.create', { type: 'article', title, fields: { body, ...(categories && { categories }), ...(tags && { tags }) }, ...rest });
};
const blog = async (o: Parameters<typeof makeEnv>[0] = {}, input: object = {}) => { env = await makeEnv(o); await env.ok('blog.setup', input); };
/** What readers, search engines and the sitemap are told about the last change of an article, after a publish. */
const told = async (path = '/blog/one') => {
  await env.ok('publish');
  const html = await (await env.get(path)).text(), sitemap = await (await env.get('/sitemap.xml')).text();
  return [/\[(.*?)\]/.exec(main(html))![1], jsonLd(html, 'BlogPosting').dateModified.slice(0, 10), /article:modified_time" content="(.{10})/.exec(html)![1], new RegExp(`${path}</loc><lastmod>(.*?)<`).exec(sitemap)![1]];
};
const day = (d: string, text: string) => [text, d, d, d];
const titles = (html: string) => [...html.matchAll(/<a [^>]*>(?:<small>.*?<\/small>)?(?:<span>)?([^<]*)/g)].map((m) => m[1]);

describe('the headings of an article', () => {
  it('have ids of their words, each once on the page; those that somebody wrote stay', async () => {
    await blog();
    await design('<div id="harvest"><kz-field name="body"></kz-field></div>');
    await article('One', { body: '<h2>Soil &amp; <em>pots</em></h2><h3 class="fs-l">Soil &amp; pots</h3><h2>Mine</h2><h2 id="mine">Third</h2><h2>Tưới nước</h2><h2>水やり</h2><h2>水やり</h2><h2>Harvest</h2><h2>Main</h2><h2></h2><p>End</p>' });
    const html = main(await page('/blog/one'));
    const ids = [...html.matchAll(/<h[23][^>]*?(?: id="([^"]*)")?[^>]*>/g)].map((m) => m[0]);
    expect(ids.map((x) => / id="([^"]*)"/.exec(x)?.[1])).toEqual(['soil-pots', 'soil-pots-2', 'mine-2', 'mine', 'tuoi-nuoc', expect.stringMatching(/^a-[0-9a-f]{8}$/), expect.stringMatching(/^a-[0-9a-f]{8}-2$/), 'harvest-2', 'main-2', undefined]);
    expect(ids[1]).toBe('<h3 id="soil-pots-2" class="fs-l">');
    // The text is stored as it was written, and a list that shows several texts has no ids twice.
    expect((await env.ok('entries.get', { id: 'article-one' })).fields.body).not.toContain('soil-pots');
    await design('<kz-field name="body"></kz-field>', 'blog-article-card');
    expect(main(await page('/blog'))).toContain('<h2>Soil &amp; <em>pots</em></h2>');
  });
});

describe('the contents of an article', () => {
  it('do not keep others waiting in a text that has thousands of them', async () => {
    await blog();
    await article('Long', { body: Array.from({ length: 10_000 }, (_, i) => `<h2>Part ${i}</h2><p>Text.</p>`).join('') });
    const began = Date.now();
    expect(await page('/blog/long')).toContain('<h2 id="part-9999">');
    expect(Date.now() - began).toBeLessThan(6000);
  });

  it('say what a step is about whose heading is only its number', async () => {
    await blog();
    await article('Guide', { body: '<h2>Step 1</h2><p>On the page that opens you go down to the part “State”, where you choose the new one.</p><h2>Step 2: Air</h2><p>Pump.</p><h2>Schritt 3:</h2><img src="/media/a.jpg" alt="A"><p>Los &amp; fertig.</p><h2>ステップ4</h2><p>次のページが開いたら、下にある「状態」の欄まで進んで、新しい状態を選んでください。</p><h2>Step 5</h2><ul><li>One</li></ul><h2>Step 6</h2><h2>Windows 11</h2><p>Text.</p>' });
    const html = await page('/blog/guide'), list = html.slice(html.indexOf('</summary>'), html.indexOf('</details>'));
    expect([...list.matchAll(/">([^<]*)<\/a>/g)].map((x) => x[1])).toEqual(['Step 1: On the page that opens you go down to the part “State”…', 'Step 2: Air', 'Schritt 3: Los &amp; fertig.', 'ステップ4: 次のページが開いたら、下にある「状態」の欄まで進んで、新しい…', 'Step 5', 'Step 6', 'Windows 11']);
    expect(html).toContain('<h2 id="step-1">Step 1</h2>');
  });
  it('come from its h2 and h3, in the language of the page, with a script only where they are', async () => {
    await blog({ locales: ['en', 'vi'] });
    await article('Long', { body: '<h1>No</h1><h3>Before</h3><h2>One &lt;b&gt;</h2><h3>In one</h3><h4>Too deep</h4><h3>Also</h3><h2>Two</h2>' });
    await article('Two', { body: '<h2>One</h2><h2>Two</h2>' });
    await article('Dài', { locale: 'vi', body: '<h2>Một</h2><h2>Hai</h2><h2>Ba</h2>' });
    const long = await page('/blog/long');
    expect(long).toContain('<nav class="kz-toc" id="kz-toc" aria-label="Contents"><p aria-hidden="true">Contents</p><details><summary>Contents</summary><ol><li><a href="#before">Before</a></li><li><a href="#one-b">One &lt;b&gt;</a><ol><li><a href="#in-one">In one</a></li><li><a href="#also">Also</a></li></ol></li><li><a href="#two">Two</a></li></ol></details></nav>');
    expect(await page('/vi/blog/dai')).toContain(`<summary>${t('vi', 'contents')}</summary>`);
    expect(long).toContain(TOC_JS_PATH);
    const two = await page('/blog/two');
    expect([two.includes('kz-toc'), two.includes(TOC_JS_PATH), (await page('/blog')).includes(TOC_JS_PATH)]).toEqual([false, false, false]);
    await design('<kz-slot name="toc" min="2"></kz-slot><kz-field name="body"></kz-field>');
    expect(main(await page('/blog/two'))).toContain('<a href="#two">Two</a>');

    await env.ok('publish');
    expect((await env.get(TOC_JS_PATH)).headers.get('content-type')).toContain('javascript');
    const files = new Set<string>();
    await exportSite(env.platform, 'demo', async (path) => { files.add(path); });
    expect(files.has(TOC_JS_PATH.slice(1))).toBe(true);
  });
  it('go down to its h4 where a single h2 stands above all the rest, and nowhere else', async () => {
    await blog();
    await design('<kz-slot name="toc"></kz-slot><kz-field name="body"></kz-field>');
    const list = async (title: string, body: string) => { await article(title, { body }); return /<summary>Contents<\/summary>(.*)<\/details>/.exec(main(await page(`/blog/${title.toLowerCase()}`)))?.[1]!.replace(/<\/?a[^>]*>|<\/li>/g, ''); };
    expect(await list('Single', '<h2>All of it</h2><h4>First</h4><h3>More</h3><h4>Second</h4><h5>No</h5><h3>End</h3>')).toBe('<ol><li>All of it<ol><li>First<li>More<ol><li>Second</ol><li>End</ol></ol>');
    expect(await list('Several', '<h2>One</h2><h4>No</h4><h4>No</h4><h2>Two</h2>')).toBeUndefined();
    expect(await list('Late', '<h3>Before</h3><h2>One</h2><h4>No</h4><h4>No</h4>')).toBeUndefined();
  });
  it('with float have a button and a sheet at the end of the page, once, and only where there are contents', async () => {
    await blog({ locales: ['en', 'vi'] });
    const body = '<h2>One</h2><h2>Two</h2><h2>Three</h2>';
    await article('Long', { body });
    await article('Dài', { locale: 'vi', body });
    await article('Short', { body: '<h2>One</h2>' });
    const parts = async (path = '/blog/long') => { const html = await page(path); return [html.match(/id="kz-toc"/g)?.length ?? 0, main(html).match(/kz-toc-go/g)?.length ?? 0, html.split('</footer>')[1]!.match(/<a class="kz-toc-go" href="#kz-toc">|<dialog class="kz-toc kz-toc-sheet"|<\/dialog>/g)]; };
    const there = ['<a class="kz-toc-go" href="#kz-toc">', '<dialog class="kz-toc kz-toc-sheet"', '</dialog>'];
    expect(await parts()).toEqual([1, 0, there]);
    expect(await parts('/blog/short')).toEqual([0, 0, null]);
    expect(await page('/vi/blog/dai')).toContain('<button aria-label="Đóng">');
    await design('<kz-slot name="toc" float></kz-slot><kz-slot name="toc" float></kz-slot><kz-field name="body"></kz-field>');
    expect(await parts()).toEqual([1, 0, there]);
    await design('<kz-slot name="toc"></kz-slot><kz-field name="body"></kz-field>');
    expect(await parts()).toEqual([0, 0, null]);
  });
  it('says what is wrong in a component', async () => {
    await blog();
    await article('One');
    await design('<kz-slot name="toc" of="summary"></kz-slot><kz-slot name="next" same="body"></kz-slot><kz-slot name="previous" card="gone"></kz-slot>');
    await article('Two', { date: '2020-01-01' });
    const codes = (await env.ok('validate')).errors.map((x: any) => `${x.code} ${x.message}`).join('\n');
    expect(codes).toContain('field_unknown');
    expect(codes).toContain('no richtext field "summary"');
    expect(codes).toContain('no ref field "body"');
    expect(codes).toContain('component_missing');
  });
});

describe('the articles beside one', () => {
  it('are the nearest by date with a page, in the same language, or within the first category', async () => {
    await blog({ locales: ['en', 'vi'] }, { categories: ['News', 'Care'] });
    await design('<kz-slot name="previous"></kz-slot><kz-slot name="next"></kz-slot><hr><kz-slot name="previous" same="categories"></kz-slot><kz-slot name="next" same="categories" card="mini"></kz-slot>');
    await design('<b><kz-field name="title"></kz-field></b>', 'mini');
    for (const [title, day, categories] of [['A', '01', ['news']], ['B', '02', ['care']], ['C', '03', ['news', 'care']], ['D', '04', ['care']], ['E', '05', ['news']]] as const) await article(title, { date: `2026-05-${day}`, categories });
    await article('Hai', { locale: 'vi', date: '2026-05-03' });
    const at = async (x: string) => main(await page(`/blog/${x}`)).trim();
    expect(await at('c')).toBe('<a class="kz-turn" href="/blog/b" rel="prev"><small>Previous article</small><span>B</span></a><a class="kz-turn" href="/blog/d" rel="next"><small>Next article</small><span>D</span></a><hr><a class="kz-turn" href="/blog/a" rel="prev"><small>Previous article</small><span>A</span></a><b>E</b>');
    expect([titles(await at('a')), titles(await at('e'))]).toEqual([['B'], ['D', 'C']]);
    expect(main(await page('/vi/blog/hai')).trim()).toBe('<hr>');
    // What visitors cannot open is left out.
    await env.ok('entries.update', { id: 'article-d', status: 'draft' });
    await env.ok('publish');
    expect(titles(main(await (await env.get('/blog/c')).text()))).toEqual(['B', 'E', 'A']);
  });
  it('within the first category are those that name the same one first, so the way back leads here again', async () => {
    await blog({}, { categories: ['Guides', 'Tires', 'Care'] });
    await env.ok('entries.update', { id: 'category-tires', fields: { parent: 'guides' } });
    await design('<kz-slot name="previous" same="categories"></kz-slot><hr><kz-slot name="next" same="categories"></kz-slot>');
    for (const [title, day, categories] of [['One', 1, ['guides']], ['Below', 2, ['tires']], ['Two', 3, ['guides', 'care']], ['Beside', 4, ['care', 'guides']], ['Three', 5, ['guides']], ['Loose', 6, []]] as const) await article(title, { date: `2026-05-0${day}`, categories });
    const at = async (x: string) => main(await page(`/blog/${x}`)).split('<hr>').map((link) => titles(link)[0]);
    expect([await at('one'), await at('two'), await at('three')]).toEqual([[undefined, 'Two'], ['One', 'Three'], ['Two', undefined]]);
    expect([await at('below'), await at('beside')]).toEqual([[undefined, undefined], [undefined, undefined]]);
    // One without a category stands beside all.
    expect(await at('loose')).toEqual(['Three', undefined]);
    // What visitors do not see is not the first of an article for them, on the same draft that the check of a publish reads.
    await env.ok('entries.update', { id: 'category-guides', status: 'draft' });
    await env.ok('publish');
    expect(await at('two')).toEqual(['One', 'Three']);
    expect(titles(main(await (await env.get('/blog/two')).text()))).toEqual(['Beside']);
  });
});

describe('related articles', () => {
  it('share most, the nearest in date first among equals, and never the article itself', async () => {
    await blog({ locales: ['en', 'vi'] }, { categories: ['News', 'Care', 'Tires'], tags: ['Winter', 'Snow'], authors: ['Robin Example'] });
    await env.ok('entries.update', { id: 'category-tires', fields: { parent: 'care' } });
    await design('<kz-slot name="list" of="article" related limit="4" heading as="chips"></kz-slot>');
    const add = (title: string, day: number, categories: string[], tags: string[] = []) => article(title, { date: `2026-05-${String(day).padStart(2, '0')}`, categories, tags });
    await add('Me', 10, ['tires'], ['winter', 'snow']);
    await add('Tag and category', 1, ['tires'], ['winter']);
    await add('Both tags', 2, ['news'], ['winter', 'snow']);
    await add('Same parent', 3, ['care']);
    await add('Newest', 28, ['news']);
    await add('New', 27, []);
    const related = async (x: string) => { const html = main(await page(`/blog/${x}`)); return [/<h2>(.*?)<\/h2>/.exec(html)?.[1], ...titles(html)]; };
    expect(await related('me')).toEqual(['Related articles', 'Tag and category', 'Both tags', 'Same parent', 'New']);
    expect(await related('new')).toEqual(['Related articles', 'Newest', 'Me', 'Same parent', 'Both tags']);
    // The first and only one of its language.
    await article('Một', { locale: 'vi' });
    expect(main(await page('/vi/blog/mot')).trim()).toBe('');
    // What stood in components before goes on as it did.
    await design('<kz-slot name="list" of="article" where="categories={categories}; id!={id}" limit="3"></kz-slot>');
    await design('<kz-field name="title"></kz-field>;', 'blog-article-card');
    expect(main(await page('/blog/both-tags'))).toContain('>Newest;<');
  });
  it('are not the same ones under every article: the lessons beside one, and every article is offered somewhere', async () => {
    await blog({}, { categories: ['Lessons', 'Notes'] });
    await design('<kz-slot name="list" of="article" related as="chips"></kz-slot>');
    for (let n = 1; n <= 8; n++) await article(`Lesson ${n}`, { date: `2026-0${n}-01`, categories: ['lessons'] });
    // All of one day, as in a blog that is set up in one go.
    for (let n = 1; n <= 8; n++) await article(`Note ${n}`, { date: '2026-09-01', categories: ['notes'] });
    const related = async (x: string) => titles(main(await page(`/blog/${x}`))) as string[];
    expect((await related('lesson-2')).sort()).toEqual(['Lesson 1', 'Lesson 3', 'Lesson 4']);
    for (const what of ['lesson', 'note']) expect(new Set((await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map((n) => related(`${what}-${n}`)))).flat()).size, what).toBe(8);
  });
  it('are others than the one before and the one after that the page shows above them, where enough others share something', async () => {
    await blog({}, { categories: ['Lessons', 'Notes'] });
    await design('<kz-slot name="previous"></kz-slot><kz-slot name="next"></kz-slot><hr><kz-slot name="list" of="article" related as="chips"></kz-slot>');
    for (let n = 1; n <= 6; n++) await article(`Lesson ${n}`, { date: `2026-0${n}-01`, categories: ['lessons'] });
    for (let n = 1; n <= 3; n++) await article(`Note ${n}`, { date: `2026-08-0${n}`, categories: ['notes'] });
    await article('Loose', { date: '2026-09-01' });
    const seen = async (x: string) => main(await page(`/blog/${x}`)).split('<hr>').map(titles);
    expect(await seen('lesson-3')).toEqual([['Lesson 2', 'Lesson 4'], ['Lesson 1', 'Lesson 5', 'Lesson 6']]);
    // Of three notes there are no others: these go before what has nothing to do with them, and what is beside one and shares nothing comes last.
    expect(await seen('note-2')).toEqual([['Note 1', 'Note 3'], ['Note 3', 'Note 1', 'Loose']]);
    expect(await seen('note-3')).toEqual([['Note 2', 'Loose'], ['Note 1', 'Note 2', 'Lesson 6']]);
    expect(await seen('loose')).toEqual([['Note 3'], ['Note 2', 'Note 1', 'Lesson 6']]);
    // Without them above it, the list alone has the nearest.
    await design('<kz-slot name="list" of="article" related as="chips"></kz-slot>');
    expect(await seen('lesson-3')).toEqual([['Lesson 2', 'Lesson 4', 'Lesson 1']]);
  });
  it('of a page without a date, like a product, are the newest, and of its own kind those next to it in the list', async () => {
    await blog({}, { categories: ['Care', 'News'] });
    await env.ok('types.set', { id: 'product', def: { name: 'Product', url: '/product/{slug}', template: 'product', fields: [{ name: 'about', label: 'About', type: 'ref', to: 'category', many: true }] } });
    for (const [title, date, categories] of [['Older', '2019-05-01', ['care']], ['Old', '2020-05-01', ['care']], ['New', '2026-05-01', ['care']], ['Newest', '2026-06-01', ['news']]] as const) await article(title, { date, categories });
    for (const title of ['Barrow', 'Can', 'Hoe', 'Pot', 'Spade']) await env.ok('entries.create', { type: 'product', title, ...(title === 'Pot' && { fields: { about: ['care'] } }) });
    const offered = async (of: string, path: string) => { await design(`<kz-slot name="list" of="${of}" related as="chips"></kz-slot>`, 'product'); return titles(main(await page(path))); };
    expect([await offered('article', '/product/pot'), await offered('article', '/product/can')]).toEqual([['New', 'Old', 'Older'], ['Newest', 'New', 'Old']]);
    expect((await offered('product', '/product/hoe')).slice(0, 2).sort()).toEqual(['Can', 'Pot']);
  });
});

describe('a list that somebody picks', () => {
  it('has the entries named in where, and with sort="given" in the order given there', async () => {
    await blog({ locales: ['en', 'vi'] }, { categories: ['News', 'Care', 'Tires'] });
    await env.ok('entries.update', { id: 'category-tires', fields: { parent: 'care' } });
    for (const [title, day, categories] of [['A', 1, ['news']], ['B', 2, ['care']], ['C', 3, ['tires']], ['D', 4, ['news', 'care']]] as const) {
      await article(title, { date: `2026-05-0${day}`, categories });
      await article(`${title} vi`, { locale: 'vi', slug: `${title.toLowerCase()}-vi`, date: '2026-05-01', translationOf: `article-${title.toLowerCase()}` });
    }
    // A learning path is an entry whose field names its articles.
    await env.ok('types.set', { id: 'path', def: { name: 'Path', url: '/path/{slug}', template: 'path', fields: [{ name: 'steps', label: 'Steps', type: 'ref', to: 'article', many: true }] } });
    await env.ok('entries.create', { type: 'path', title: 'First steps', slug: 'first', fields: { steps: ['c', 'a', 'd'] } });
    await env.ok('entries.create', { type: 'path', title: 'Bước đầu', slug: 'dau', locale: 'vi', fields: { steps: ['c', 'a', 'd'] } });
    const list = async (attrs: string, path = '/path/first') => { await design(`<kz-slot name="list" of="article" card="mini" ${attrs}></kz-slot>`, 'path'); return main(await page(path)).replace(/<[^>]+>|\s/g, ''); };
    await design('<kz-field name="title"></kz-field>', 'mini');
    expect(await list('where="slug=c, a,d"')).toBe('DCA');
    expect(await list('where="slug=c, a,d" sort="given"')).toBe('CAD');
    expect(await list('where="slug!=c,a,d"')).toBe('B');
    expect(await list('where="date!=x; id=article-d,article-gone,article-b" sort="given" limit="1"')).toBe('D');
    expect(await list('where="categories=care,news" sort="given"')).toBe('DCBA');
    expect(await list('where="categories=tires,news" sort="given"')).toBe('CDA');
    expect(await list('where="id={steps}" sort="given"')).toBe('CAD');
    expect(await list('where="id={steps}" sort="given"', '/vi/path/dau')).toBe('CviAviDvi');
    // The page of an article shows the paths that it is part of, each with its steps.
    await design('<kz-field name="title"></kz-field>:<kz-slot name="list" of="article" where="id={steps}" sort="given" card="mini"></kz-slot>;', 'path-steps');
    await design('<kz-slot name="list" of="path" where="steps={id}" card="path-steps"></kz-slot>');
    expect((await Promise.all(['a', 'b'].map((x) => page(`/blog/${x}`)))).map((x) => main(x).replace(/<[^>]+>|\s/g, ''))).toEqual(['Firststeps:CAD;', '']);
    expect((await env.ok('validate')).warnings.map((x: any) => x.code)).not.toContain('list_where_invalid');
    expect(await list('sort="given" limit="1"')).toBe('D');
    expect((await env.ok('validate')).warnings.map((x: any) => x.code)).toContain('list_where_invalid');
    // Without a value: those that have none.
    await design('<kz-slot name="list" of="category" where="parent=" as="chips"></kz-slot>', 'path');
    expect(titles(main(await page('/path/first')))).toEqual(['Care', 'News']);
  });
});

describe('categories below others', () => {
  const nested = async () => {
    await blog({ locales: ['en', 'vi'] }, { categories: ['Growing', 'Vegetables', 'Tomatoes', 'Care', 'Empty', 'Nothing in it'] });
    for (const [c, parent] of [['vegetables', 'growing'], ['tomatoes', 'vegetables'], ['nothing-in-it', 'empty']]) await env.ok('entries.update', { id: `category-${c}`, fields: { parent } });
    await article('Red ones', { categories: ['tomatoes', 'care'], date: '2026-05-02' });
    await article('Beans', { categories: ['vegetables'], date: '2026-05-01' });
    await article('Loose', { date: '2026-04-01' });
  };
  const crumbs = async (path: string) => {
    const html = await page(path), nav = /<nav aria-label="Breadcrumb">(.*?)<\/nav>/s.exec(html)![1]!;
    const seen = [...nav.matchAll(/<li[^>]*>(?:<a href="([^"]*)">)?([^<]*)/g)].map((m) => [m[2], m[1] ?? path]);
    // What search engines read is what people see.
    expect(jsonLd(html, 'BreadcrumbList').itemListElement.map((x: any) => [x.name, x.item.replace('https://demo.test', '')])).toEqual(seen.map(([name, at]) => [name, at === '/' ? '/' : at]));
    expect(jsonLd(html, 'BreadcrumbList').itemListElement.map((x: any) => x.position)).toEqual(seen.map((_, i) => i + 1));
    return seen.map(([name]) => name).join(' / ');
  };
  it('stand in the breadcrumb, and their articles count for those above', async () => {
    await nested();
    expect(await crumbs('/blog/red-ones')).toBe('Home / Blog / Growing / Vegetables / Tomatoes / Red ones');
    expect(await crumbs('/blog/category/tomatoes')).toBe('Home / Blog / Growing / Vegetables / Tomatoes');
    expect(await crumbs('/blog/loose')).toBe('Home / Blog / Loose');
    const list = async (c: string) => [...main(await page(`/blog/category/${c}`)).matchAll(/<h2[^>]*><a [^>]*>(.*?)<\/a>/g)].map((m) => m[1]);
    expect([await list('growing'), await list('vegetables'), await list('tomatoes'), await list('care')]).toEqual([['Red ones', 'Beans'], ['Red ones', 'Beans'], ['Red ones'], ['Red ones']]);
    // The page of a category shows those right below it.
    expect(/<div class="kz-chips">(.*?)<\/div>/.exec(main(await page('/blog/category/growing')))![1]).toBe('<a href="/blog/category/vegetables">Vegetables</a>');

    await env.ok('publish');
    const sitemap = await (await env.get('/sitemap.xml')).text();
    for (const [c, there] of [['growing', true], ['vegetables', true], ['tomatoes', true], ['empty', false], ['nothing-in-it', false]] as const) expect(sitemap.includes(`/blog/category/${c}<`), c).toBe(there);
  });
  it('the first category with a page counts, in the language of the article', async () => {
    await nested();
    await env.ok('entries.create', { type: 'category', locale: 'vi', title: 'Rau củ', translationOf: 'category-vegetables', fields: { parent: 'growing' } });
    await article('Cà chua', { locale: 'vi', categories: ['tomatoes', 'rau-cu'] });
    expect(jsonLd(await page('/vi/blog/ca-chua'), 'BreadcrumbList').itemListElement.map((x: any) => x.item)).toEqual(['https://demo.test/vi', 'https://demo.test/vi/blog', 'https://demo.test/vi/blog/category/rau-cu', 'https://demo.test/vi/blog/ca-chua']);
  });
  it('say how many articles they have, with those below them or without', async () => {
    await nested();
    await article('Not yet', { categories: ['tomatoes'], status: 'draft' });
    await article('Both', { categories: ['tomatoes', 'vegetables'] });
    await env.ok('entries.create', { type: 'author', title: 'Robin Example' });
    await env.ok('entries.update', { id: 'article-beans', fields: { author: 'robin-example' } });
    const count = '<kz-field name="title"></kz-field>:<kz-field name="count"></kz-field>/<kz-field name="count" own></kz-field>;';
    await design(count, 'count-card');
    await env.ok('pages.create', { id: 'all', slug: 'all', title: 'All' });
    const shown = async (list: string) => { await env.ok('sections.update', { id: 'all-list', html: `<section data-kz-section="all-list" class="kz-section">${list}</section>` }); return main(await page('/all')).replace(/<[^>]+>|\s/g, ''); };
    await env.ok('sections.create', { id: 'all-list', page: 'all', html: '<section data-kz-section="all-list"></section>' });
    expect(await shown('<kz-slot name="list" of="category" card="count-card" sort="title"></kz-slot>')).toBe('Care:1/1;Empty:0/0;Growing:3/0;Nothinginit:0/0;Tomatoes:2/2;Vegetables:3/2;');
    expect(await shown('<kz-slot name="list" of="author" card="count-card"></kz-slot>')).toBe('RobinExample:1/1;');
    expect((await env.ok('validate')).errors).toEqual([]);

    // Of another type, when it says so.
    await env.ok('types.set', { id: 'group', def: { name: 'Group', fields: [] } });
    await env.ok('types.set', { id: 'service', def: { name: 'Service', fields: [{ name: 'group', label: 'Group', type: 'ref', to: 'group' }] } });
    await env.ok('entries.create', { type: 'group', title: 'Brakes' });
    await env.ok('entries.create', { type: 'service', title: 'Brake check', fields: { group: 'brakes' } });
    expect(await shown('<kz-slot name="list" of="group" card="count-card"></kz-slot>')).toBe('Brakes:/;');
    expect((await env.ok('validate')).errors.map((x: any) => `${x.code} ${x.message}`)).toEqual([expect.stringMatching(/^field_unknown .*name the type that has one with of="…"/)]);
    await design('<kz-field name="count" of="service"></kz-field>', 'count-card');
    expect(await shown('<kz-slot name="list" of="group" card="count-card"></kz-slot>')).toBe('1');
  });
  it('one that is written in a type of its own works the same', async () => {
    env = await makeEnv();
    await env.ok('types.set', { id: 'topic', def: { name: 'Topic', kind: 'category', url: '/t/{slug}', fields: [{ name: 'parent', label: 'Above', type: 'ref', to: 'topic' }] } });
    await env.ok('types.set', { id: 'post', def: { name: 'Post', kind: 'article', url: '/p/{slug}', fields: [{ name: 'topics', label: 'Topics', type: 'ref', to: 'topic', many: true }] } });
    await env.ok('entries.create', { type: 'topic', title: 'Up' });
    await env.ok('entries.create', { type: 'topic', title: 'Down', fields: { parent: 'up' } });
    await env.ok('entries.create', { type: 'post', title: 'Hello', fields: { topics: ['down'] } });
    expect(await crumbs('/p/hello')).toBe('Home / Up / Down / Hello');
    expect((await env.run('entries.update', { id: 'topic-up', fields: { parent: 'down' } })).error).toMatchObject({ code: 'invalid_parent', field: 'fields.parent', fix: expect.stringContaining('"parent":null') });
  });
});

describe('the facts of an article', () => {
  it('the minutes come from its words, and from the characters of Japanese and Chinese', async () => {
    await blog({ locales: ['en', 'ja', 'zh', 'vi'] });
    await design('[<kz-field name="minutes"></kz-field>]');
    const words = (n: number) => `<p>${'word '.repeat(n)}</p>`;
    await article('Short', { body: words(3) });
    await article('Pictures', { body: '<p><img src="/media/plan.png" alt="The plan"></p>' });
    await article('Long', { body: `${words(1000)}<h2>It’s well-known</h2>${words(150)}` });
    const say = async (path: string) => /\[(.*?)\]/.exec(main(await page(path)))![1];
    expect([await say('/blog/pictures'), await say('/blog/short'), await say('/blog/long')]).toEqual(['', '1 min read', '5 min read']);
    for (const [locale, text] of [['ja', 'ベランダで野菜を育てる。'], ['zh', '在阳台上种植蔬菜和香草。']] as const) {
      await article('x', { locale, slug: 'x', body: `<p>${text.repeat(120)}</p>` });
      expect(await say(`/${locale}/blog/x`), locale).toBe(t(locale, 'minutes', { n: 3 }));
    }
    // A field with such a name, of a site that had it before, stays what it is.
    const { types } = await env.ok('types.list'), { id, entries: _, usedOn: __, ...def } = types.find((x: any) => x.id === 'article');
    await env.ok('types.set', { id, def: { ...def, fields: [...def.fields, { name: 'minutes', label: 'Minutes', type: 'number' }] } });
    await env.ok('entries.update', { id: 'article-short', fields: { minutes: 45 } });
    expect([await say('/blog/short'), await say('/blog/long')]).toEqual(['45', '']);
  });
  it('the day of the last change is the one on which its words changed, shown from the second day after its date on', async () => {
    let now = new Date('2026-05-04T12:00:00Z');
    await blog({ now: () => now }, { categories: ['News'], tags: ['Snow'] });
    await design('[<kz-field name="updated"></kz-field>]');
    await article('One', { date: '2026-05-04' });
    const on = (day: string) => { now = new Date(`${day}T12:00:00Z`); };
    const save = (input: object, id = 'article-one') => env.ok('entries.update', { id, ...input });
    on('2026-05-05');
    await save({ fields: { body: '<p>More text.</p>' } });
    expect(await told()).toEqual(day('2026-05-05', ''));
    on('2026-05-06');
    await save({ title: 'One more' });
    const written = day('2026-05-06', 'Updated May 6, 2026');
    expect(await told()).toEqual(written);

    // Not what stands around them, however it is saved.
    on('2026-06-01');
    await save({ fields: { tags: ['snow'], categories: ['news'], body: '<p class="lead">More  <a href="/blog">text</a>.</p>' }, order: 3 });
    await env.ok('seo.set', { entry: 'article-one', patch: { title: 'For search engines' } });
    expect(await told()).toEqual(written);
    expect(await env.ok('entries.get', { id: 'article-one' })).toMatchObject({ updatedAt: '2026-06-01T12:00:00.000Z', textAt: '2026-05-06T12:00:00.000Z' });
    // An undo brings words back with their day; a preview shows the new one before the save.
    on('2026-07-01');
    const { html } = await env.ok('preview.render', { path: '/blog/one', entry: { id: 'article-one', fields: { summary: 'New.' } } });
    expect(html).toContain('[Updated July 1, 2026]');
    await save({ fields: { summary: 'New.' } });
    expect(await told()).toEqual(day('2026-07-01', 'Updated July 1, 2026'));
    on('2026-07-02');
    await env.ok('undo');
    expect(await told()).toEqual(written);

    // An article of a former website has the day that it had there, until somebody writes in it.
    const site = env.platform.site('demo'), { textAt: _, ...one } = site.entry('article-one')!;
    site.putEntry('import', { ...one, id: 'article-moved', group: 'article-moved', slug: 'moved', date: '2019-01-01', updatedAt: '2021-03-05T09:00:00Z' });
    expect(await told('/blog/moved')).toEqual(day('2021-03-05', 'Updated March 5, 2021'));
    await save({ fields: { tags: [] } }, 'article-moved');
    expect(await told('/blog/moved')).toEqual(day('2021-03-05', 'Updated March 5, 2021'));
    await env.ok('publish.pending').then((x) => expect(x.changed).toEqual([]));
  });
  it('an older text that somebody brings in with its date did not change today', async () => {
    let now = new Date('2026-05-04T12:00:00Z');
    await blog({ now: () => now }, { tags: ['Snow'] });
    await env.ok('site.update', { patch: { timezone: 'Asia/Tokyo' } });
    await design('[<kz-field name="updated"></kz-field>]');
    const told = async (path: string) => { const html = await page(path); return [/\[(.*?)\]/.exec(main(html))![1], jsonLd(html, 'BlogPosting').dateModified]; };
    const save = (input: object) => env.ok('entries.update', { id: 'article-old', ...input });
    await article('Old', { date: '2019-01-01' });
    expect(await told('/blog/old')).toEqual(['', '2019-01-01T00:00:00+09:00']);
    // Or first made, then given its date; and a tag that it gets later changes nothing.
    await article('Later');
    now = new Date('2026-05-08T12:00:00Z');
    await env.ok('entries.update', { id: 'article-later', date: '2018-07-01T08:00:00+09:00' });
    await save({ fields: { tags: ['snow'] } });
    expect([await told('/blog/later'), await told('/blog/old')]).toEqual([['', '2018-07-01T08:00:00+09:00'], ['', '2019-01-01T00:00:00+09:00']]);
    // New words do, and stay the last change when the date is put right after them.
    await save({ title: 'Old one' });
    now = new Date('2026-06-01T12:00:00Z');
    await save({ date: '2019-02-01' });
    expect(await told('/blog/old')).toEqual(['Updated May 8, 2026', '2026-05-08T21:00:00+09:00']);
    // A day is over where the website is: yesterday in the morning in Tokyo, but not today in the evening in Chicago, when it is tomorrow in UTC.
    const made = async (title: string, timezone: string, at: string, date?: string) => {
      now = new Date(at);
      await env.ok('site.update', { patch: { timezone } });
      const { id } = await article(title, { ...(date && { date }) }), e = await env.ok('entries.get', { id });
      return [e.date, e.textAt];
    };
    expect(await made('Yesterday', 'Asia/Tokyo', '2026-06-01T23:00:00Z', '2026-06-01')).toEqual(['2026-06-01', '2026-06-01']);
    expect(await made('Tonight', 'America/Chicago', '2026-06-03T02:00:00Z')).toEqual(['2026-06-02', undefined]);
  });
  it('a correction that brings nothing new leaves it as it is, and somebody can set it', async () => {
    let now = new Date('2026-05-04T12:00:00Z');
    await blog({ now: () => now }, { tags: ['Snow'] });
    await env.ok('site.update', { patch: { timezone: 'Asia/Tokyo' } });
    await design('[<kz-field name="updated"></kz-field>]<kz-field name="title"></kz-field>');
    const save = (input: object, id = 'article-one') => env.ok('entries.update', { id, ...input });
    const changed = async () => (await env.ok('publish.pending')).changed.map((x: any) => x.id);
    await article('One', { date: '2019-01-01' });
    await article('Two', { date: '2019-01-01', changedAt: '2020-02-02' });
    expect([await told(), await told('/blog/two')]).toEqual([day('2019-01-01', ''), day('2020-02-02', 'Updated February 2, 2020')]);

    now = new Date('2026-05-08T12:00:00Z');
    await save({ title: 'One, put right', changedAt: 'keep' });
    await save({ fields: { summary: 'Put right.' }, changedAt: 'keep' }, 'article-two');
    expect([await told(), await told('/blog/two')]).toEqual([day('2019-01-01', ''), day('2020-02-02', 'Updated February 2, 2020')]);
    expect(main(await page('/blog/one'))).toContain('One, put right');
    // A text that is of its day goes along with another date then too.
    await save({ title: 'One', date: '2018-01-01', changedAt: 'keep' });
    expect(await told()).toEqual(day('2018-01-01', ''));

    // A day alone is a change like every other: the list before a publish has it, and an undo takes it back. A time is of the day that it is where the website is.
    await save({ changedAt: '2020-03-05T20:00:00Z' });
    expect(await changed()).toEqual(['article-one']);
    const set = day('2020-03-06', 'Updated March 6, 2020');
    expect([await told(), await changed()]).toEqual([set, []]);
    expect((await env.ok('undo')).undone[0].records).toMatchObject([{ entity: 'entry', entityId: 'article-one' }]);
    expect(await changed()).toEqual(['article-one']);
    expect(await told()).toEqual(day('2018-01-01', ''));
    const [{ id }] = (await env.ok('revisions.list', { entity: 'entry', id: 'article-one', limit: 1 })).revisions;
    await env.ok('revisions.revert', { id });
    // It stays with a tag, and with a correction. Other words that somebody saves are of today, as ever.
    await save({ fields: { tags: ['snow'] } });
    await save({ title: 'One, put right', changedAt: 'keep' });
    expect(await told()).toEqual(set);
    const { html } = await env.ok('preview.render', { path: '/blog/one', entry: { id: 'article-one', changedAt: '2021-01-01' } });
    expect(html).toContain('[Updated January 1, 2021]');
    now = new Date('2026-05-08T20:00:00Z');
    await save({ title: 'One more' });
    expect(await told()).toEqual(day('2026-05-09', 'Updated May 9, 2026'));
    expect(await env.ok('entries.get', { id: 'article-one' })).not.toHaveProperty('changedAt');
  });
  it('is from the date of the article until now', async () => {
    await blog({ now: () => new Date('2026-05-04T12:00:00Z') });
    const no = async (changedAt: string, cmd = 'entries.update', input: object = { id: 'article-one' }) => { const { error } = await env.run(cmd, { ...input, changedAt }); return [error.code, error.field, error.message, error.fix]; };
    await article('One', { date: '2019-01-01T08:00:00+00:00' });
    const allowed = 'changedAt goes from the date of the entry, 2019-01-01, until now.';
    expect(await no('2018-12-31')).toEqual(['invalid_input', 'changedAt', 'The words of this entry cannot have changed before its date.', allowed]);
    expect(await no('2026-05-05')).toEqual(['invalid_input', 'changedAt', 'The words of this entry cannot have changed in the future.', allowed]);
    expect(await no('yesterday')).toEqual(['invalid_input', 'changedAt', expect.stringContaining('Send "keep", YYYY-MM-DD, or a full time'), expect.any(String)]);
    // An article that says no date is of today.
    expect(await no('2019-01-01', 'entries.create', { type: 'article', title: 'Two', fields: { body: '<p>Text.</p>' } })).toContain('changedAt goes from the date of the entry, 2026-05-04, until now.');
    for (const changedAt of ['2019-01-01', '2026-05-04', '2026-05-04T12:00:00Z']) expect(await env.ok('entries.update', { id: 'article-one', changedAt })).toMatchObject({ textAt: changedAt, changedAt });
  });
});

describe('tags', () => {
  it('are links under the article, pages of their own, keywords for search engines, and in the feed', async () => {
    await blog({}, { categories: ['News'], tags: ['Winter tires', 'Snow'] });
    await article('One', { categories: ['news'], tags: ['snow', 'winter-tires'] });
    await article('Two', { categories: ['news'] });
    const html = await page('/blog/one');
    expect(html).toContain('<div class="kz-chips"><a href="/blog/category/news">News</a></div><div class="kz-chips"><a href="/blog/tag/snow">Snow</a><a href="/blog/tag/winter-tires">Winter tires</a></div>');
    expect(jsonLd(html, 'BlogPosting')).toMatchObject({ articleSection: ['News'], keywords: ['Snow', 'Winter tires'] });
    expect(html.match(/<meta property="article:(?:tag|section)"[^>]*>/g)).toEqual(['<meta property="article:section" content="News">', '<meta property="article:tag" content="Snow">', '<meta property="article:tag" content="Winter tires">']);
    // Not the way to the article.
    expect(jsonLd(html, 'BreadcrumbList').itemListElement.map((x: any) => x.name)).toEqual(['Home', 'Blog', 'News', 'One']);
    const tag = main(await page('/blog/tag/snow'));
    expect([tag.includes('<h1>Snow</h1>'), tag.includes('/blog/one'), tag.includes('/blog/two')]).toEqual([true, true, false]);
    await env.ok('publish');
    expect((await (await env.get('/blog/feed.xml')).text()).match(/<category>[^<]*<\/category>/g)!.sort()).toEqual(['<category>News</category>', '<category>News</category>', '<category>Snow</category>', '<category>Winter tires</category>']);
  });
  it('one with the name of a category of the article is not a second button there; its page stays', async () => {
    await blog({}, { categories: ['News', 'Snow tires'], tags: ['news', 'Snow', 'snow-tires'] });
    await article('One', { categories: ['news', 'snow-tires'], tags: ['news', 'snow', 'snow-tires'] });
    await article('Two', { categories: ['snow-tires'], tags: ['news'] });
    const chips = (html: string) => [...html.matchAll(/<div class="kz-chips">.*?<\/div>/g)].map((m) => [...m[0].matchAll(/href="\/blog\/([^"]*)"/g)].map((x) => x[1]));
    expect(chips(main(await page('/blog/one')))).toEqual([['category/news', 'category/snow-tires'], ['tag/snow']]);
    expect(chips(main(await page('/blog/two')))).toEqual([['category/snow-tires'], ['tag/news']]);
    expect(main(await page('/blog/tag/news'))).toContain('/blog/one');
    // A design that shows the tags alone has them all, and the same buttons a second time.
    const tags = '<kz-field name="tags" as="chips"></kz-field>';
    await design(tags + tags);
    expect(chips(main(await page('/blog/one')))).toEqual(Array(2).fill(['tag/news', 'tag/snow', 'tag/snow-tires']));
  });
});

describe('the links in all of this', () => {
  it('lead to the addresses as the site writes them: closed with a slash, or of their own', async () => {
    await blog({}, { categories: ['Care'], tags: ['Winter'] });
    await env.ok('site.update', { patch: { trailingSlash: true } });
    await env.ok('entries.create', { type: 'category', title: 'Pots', path: '/topics/植木鉢', fields: { parent: 'care' } });
    for (const [title, path] of [['A', '/2018/05/a.html'], ['B'], ['C', '/guides/c']] as const) await article(title, { ...(path && { path }), date: `2026-05-0${'ABC'.indexOf(title) + 1}`, categories: ['pots'], tags: ['winter'] });
    const html = await page('/blog/b'), pots = encodeURI('/topics/植木鉢/');
    expect(jsonLd(html, 'BreadcrumbList').itemListElement.map((x: any) => x.item.replace('https://demo.test', ''))).toEqual(['/', '/blog/', '/blog/category/care/', pots, '/blog/b/']);
    expect([...new Set([...main(html).matchAll(/ href="([^"]*)"/g)].map((m) => m[1]))]).toEqual(['/', '/blog/', '/blog/category/care/', pots, '/blog/tag/winter/', '/2018/05/a.html', '/guides/c/']);
    expect(main(await page('/blog/category/care'))).toContain(`<div class="kz-chips"><a href="${pots}">Pots</a></div>`);
  });
});

describe('blog.setup again', () => {
  const fieldsOf = async (id: string) => (await env.ok('types.list')).types.find((x: any) => x.id === id).fields.map((f: any) => f.name);
  it('gives an older blog the new fields, and leaves its components as they are', async () => {
    await blog();
    // As an older version made it, with a design of its own.
    const { id, entries: _, usedOn: __, ...def } = (await env.ok('types.list')).types.find((x: any) => x.id === 'category');
    await env.ok('types.set', { id, def: { ...def, fields: def.fields.filter((f: any) => f.name !== 'parent') } });
    await design('<h1><kz-field name="title"></kz-field></h1>');
    expect((await env.ok('blog.setup')).created).toEqual(['field category.parent']);
    expect((await env.ok('blog.setup')).created).toEqual([]);
    const again = await env.ok('blog.setup', { tags: ['Winter'] });
    expect(again.created).toEqual(['type tag', 'field article.tags', 'component blog-tag', 'entry tag-winter']);
    expect(again.next.join(' ')).toContain('<kz-field name="tags" as="chips">');
    expect((await env.ok('components.get', { name: 'blog-article' })).html).toBe('<h1><kz-field name="title"></kz-field></h1>');
    expect([await fieldsOf('category'), await fieldsOf('article')]).toEqual([['summary', 'parent'], ['summary', 'cover', 'body', 'categories', 'tags', 'author']]);
  });
  it('a blog without tags says nothing of them', async () => {
    await blog();
    expect((await env.ok('components.get', { name: 'blog-article' })).html).not.toContain('tags');
    expect(await fieldsOf('article')).not.toContain('tags');
    await article('One');
    expect((await env.ok('validate')).errors).toEqual([]);
  });
});
