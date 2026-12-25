import { afterEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { parse } from 'parse5';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { entryDay, entryInstant, isEntryDate, isoWithOffset } from '../src/core/dates.js';
import { exportSite } from '../src/export/static.js';
import { startOf } from '../src/render/blog.js';
import en from '../src/i18n/locales/en.json' with { type: 'json' };
import vi from '../src/i18n/locales/vi.json' with { type: 'json' };
import { hero, makeEnv, whenMade, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const text = async (p: string) => {
  const r = await env!.get(p);
  expect(r.status, p).toBe(200);
  return r.text();
};
const status = async (p: string) => (await env!.get(p)).status;
const body = '<p>Some text.</p>';
const article = (title: string, o: Record<string, any> = {}) => {
  const { fields, ...rest } = o;
  return env!.ok('entries.create', { type: 'article', title, fields: { body, ...fields }, ...rest });
};
const upload = async (path: string, width = 1000, height = 600) => {
  const png = await sharp({ create: { width, height, channels: 3, background: { r: 90, g: 120, b: 200 } } }).png().toBuffer();
  await env!.ok('media.upload', { data: png.toString('base64'), path, alt: 'A picture' });
  return png.length;
};
const jsonLd = (html: string): any[] => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1]!));
const main = (html: string) => /<main id="main">([\s\S]*)<\/main>/.exec(html)![1]!;

/** A strict reader for the XML that a feed uses: refuses tags that do not close, bare & and <, and unknown references. */
interface Xml { name: string; attrs: Record<string, string>; children: Xml[]; text: string }
function parseXml(src: string): Xml {
  const undo = (s: string) => {
    if (/&(?!#x?[0-9a-fA-F]+;|amp;|lt;|gt;|quot;|apos;)/.test(s) || s.includes('<')) throw new Error(`not well-formed: ${s}`);
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    return s.replace(/&(?:#x([0-9a-fA-F]+)|(\w+));/g, (_, hex, name) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : named[name]!));
  };
  const decl = /^<\?xml version="1\.0" encoding="UTF-8"\?>\s*/.exec(src);
  if (!decl) throw new Error('no XML declaration');
  const root: Xml = { name: '', attrs: {}, children: [], text: '' };
  const stack = [root];
  let pos = decl[0].length;
  for (const m of src.matchAll(/<(\/?)([\w:]+)((?:\s+[\w:]+="[^"<]*")*)\s*(\/?)>/g)) {
    if (m.index < pos) continue;
    stack.at(-1)!.text += undo(src.slice(pos, m.index));
    pos = m.index + m[0].length;
    if (m[1]) {
      if (stack.pop()!.name !== m[2]) throw new Error(`</${m[2]}> closes another tag`);
      continue;
    }
    const el: Xml = { name: m[2]!, attrs: Object.fromEntries([...m[3]!.matchAll(/([\w:]+)="([^"]*)"/g)].map((a) => [a[1], undo(a[2]!)])), children: [], text: '' };
    stack.at(-1)!.children.push(el);
    if (!m[4]) stack.push(el);
  }
  if (stack.length !== 1 || src.slice(pos).trim() || root.children.length !== 1) throw new Error('not one closed root element');
  return root.children[0]!;
}
const all = (x: Xml, name: string) => x.children.filter((c) => c.name === name);
const one = (x: Xml, name: string) => { const l = all(x, name); expect(l.length, name).toBe(1); return l[0]!; };
const items = (feed: string) => all(one(parseXml(feed), 'channel'), 'item');

describe('a blog through MCP', () => {
  it('blog.setup, three entries.create and publish give list, articles, category, author and feed without a restart', async () => {
    env = await makeEnv();
    const e = env;
    await e.ok('publish', {});
    expect(await status('/blog')).toBe(404); // also puts the 404 into the page cache
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL('http://demo.test/mcp'), {
      requestInit: { headers: { authorization: `Bearer ${e.token(['publish'])}`, host: 'demo.test' } },
      fetch: async (url, init) => e.app.request(String(url), init as RequestInit),
    }));
    const tool = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args });
      expect(r.isError, JSON.stringify(r.structuredContent)).toBe(false);
      return (r.structuredContent as any).data;
    };
    const setup = await tool('blog_setup', { categories: ['News', 'Guides'], authors: ['Robin Example'] });
    expect(setup.pages).toEqual([{ locale: 'en', path: '/blog' }]);
    expect(setup.next.join(' ')).toContain('entries.create');
    for (const [title, category] of [['Alpha', 'news'], ['Beta', 'guides'], ['Gamma', 'news']])
      await tool('entries_create', { type: 'article', title, fields: { summary: `About ${title}.`, body: `<p>Text of ${title}.</p>`, categories: [category], author: 'robin-example' } });
    expect((await tool('validate')).errors).toEqual([]);
    await tool('publish', { message: 'Blog' });
    await client.close();

    const list = main(await text('/blog'));
    for (const t of ['Alpha', 'Beta', 'Gamma']) {
      expect(list).toContain(`href="/blog/${t.toLowerCase()}"`);
      expect(main(await text(`/blog/${t.toLowerCase()}`))).toContain(`Text of ${t}.`);
    }
    const news = main(await text('/blog/category/news'));
    expect(news).toContain('Alpha');
    expect(news).toContain('Gamma');
    expect(news).not.toContain('Beta');
    const author = main(await text('/blog/author/robin-example'));
    for (const t of ['Alpha', 'Beta', 'Gamma']) expect(author).toContain(t);
    const feed = await e.get('/blog/feed.xml');
    expect(feed.headers.get('content-type')).toBe('application/rss+xml; charset=utf-8');
    expect(items(await feed.text()).map((i) => one(i, 'title').text).sort()).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('a change goes to the article, the list and the feed at the next request; rollback takes it back in all three', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', {});
    const a = await article('Old title', { slug: 'story', fields: { summary: 'Old summary.' } });
    const first = await env.ok('publish', {});
    const seen = async () => Promise.all(['/blog/story', '/blog', '/blog/feed.xml'].map(text));
    for (const t of await seen()) { expect(t).toContain('Old title'); expect(t).toContain('Old summary.'); }
    await env.ok('entries.update', { id: a.id, title: 'New title', fields: { summary: 'New summary.' } });
    for (const t of await seen()) expect(t).not.toContain('New title');
    await env.ok('publish', {});
    for (const t of await seen()) { expect(t).toContain('New title'); expect(t).toContain('New summary.'); expect(t).not.toContain('Old title'); }
    await env.ok('rollback', { snapshot: first.snapshot });
    for (const t of await seen()) { expect(t).toContain('Old title'); expect(t).toContain('Old summary.'); expect(t).not.toContain('New title'); }
  });

  it('a new address of an article redirects the old one; a draft article is nowhere', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', {});
    const a = await article('Moved');
    await article('Not yet', { status: 'draft', fields: { cover: '/media/missing.png' } });
    await env.ok('publish', {}); // the missing picture of a draft does not block it
    await env.ok('entries.update', { id: a.id, slug: 'moved-on' });
    await env.ok('publish', {});
    const r = await env.get('/blog/moved');
    expect([r.status, r.headers.get('location')]).toEqual([301, '/blog/moved-on']);
    expect(await status('/blog/not-yet')).toBe(404);
    for (const p of ['/blog', '/blog/feed.xml', '/sitemap.xml', '/llms.txt']) expect(await text(p), p).not.toMatch(/Not yet|not-yet/);
  });
});

describe('blog.setup', () => {
  it('can be run again: it adds a new language and keeps what somebody changed', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', { categories: ['News'] });
    await env.ok('components.set', { name: 'blog-article-card', html: '<p class="mine"><kz-field name="title"></kz-field></p>' });
    const types = (await env.ok('types.list')).types.find((t: any) => t.id === 'article');
    const { id: _id, entries: _n, ...def } = types;
    await env.ok('types.set', { id: 'article', def: { ...def, fields: [...def.fields, { name: 'minutes', label: 'Minutes', type: 'number' }] } });
    const again = await env.ok('blog.setup', { categories: ['News'] });
    expect(again.created).toEqual([]);
    expect(again.kept).toContain('entry category-news');
    await env.ok('site.update', { patch: { locales: ['en', 'vi'] } });
    const third = await env.ok('blog.setup', { categories: [{ en: 'News', vi: 'Tin tức' }] });
    expect(third.created).toEqual(['page blog-vi', 'entry category-tin-tuc-vi']);
    expect((await env.ok('entries.get', { id: 'category-tin-tuc-vi' })).group).toBe('category-news');
    expect((await env.ok('components.get', { name: 'blog-article-card' })).html).toContain('mine');
    expect((await env.ok('types.list')).types.find((t: any) => t.id === 'article').fields.map((f: any) => f.name)).toContain('minutes');
    expect((await env.ok('pages.get', { id: 'blog-vi' })).group).toBe('blog');
  });

  it('gives a plain /blog page in every language the list of articles, keeps its content, and says so', async () => {
    env = await makeEnv({ locales: ['en', 'vi'] });
    await env.ok('pages.create', { slug: 'blog', title: 'Stories' });
    await env.ok('sections.create', { id: 'blog-list', page: 'blog', html: hero('blog-list', 'Our stories') }); // the usual id is taken
    await env.ok('pages.create', { slug: 'chuyen', title: 'Tom & Jerry', locale: 'vi', translationOf: 'blog' });
    const r = await env.ok('blog.setup', {});
    expect(r.pages).toEqual([{ locale: 'en', path: '/blog' }, { locale: 'vi', path: '/vi/chuyen' }]);
    expect(r.kept).toEqual(['page blog', 'page chuyen-vi']);
    expect(r.created).toEqual(expect.arrayContaining(['section blog-list-2', 'section blog-list-vi']));
    expect(r.next[0]).toContain('pages.update {"id":"blog","sections":["blog-list","blog-list-2"]}');
    const a = await article('Alpha');
    await article('Một', { locale: 'vi', translationOf: a.id });
    expect((await env.ok('validate')).warnings.filter((w: any) => w.code === 'h1_count')).toEqual([]);
    await env.ok('publish', {});
    const enPage = main(await text('/blog'));
    expect(enPage).toContain('Our stories');
    expect(enPage).toContain('href="/blog/alpha"');
    const viPage = main(await text('/vi/chuyen'));
    expect(viPage).toContain('<h1>Tom &amp; Jerry</h1>');
    expect(viPage).toContain('href="/vi/blog/mot"');
    expect((await env.ok('blog.setup', {})).created).toEqual([]);
  });

  it('leaves a /blog page alone that lists articles itself, also through a component, and names a page that is a draft', async () => {
    env = await makeEnv();
    await env.ok('components.set', { name: 'latest', html: '<div><kz-slot name="list" of="article" limit="3"></kz-slot></div>' });
    await env.ok('pages.create', { slug: 'blog', title: 'Stories', status: 'draft' });
    await env.ok('sections.create', { id: 'stories', page: 'blog', html: hero('stories', 'Our stories', '<kz-component name="latest"></kz-component>') });
    const r = await env.ok('blog.setup', {});
    expect((await env.ok('pages.get', { id: 'blog' })).sections).toEqual(['stories']);
    expect(r.created.filter((x: string) => x.startsWith('section'))).toEqual([]);
    expect(r.next[0]).toContain('pages.update {"id":"blog","status":"published"}');
  });

  it('takes the addresses of a former blog and its number of articles per page, and keeps them when it runs again', async () => {
    env = await makeEnv();
    const paths = { list: '/news', article: '/{slug}', category: '/topic/{slug}' };
    expect((await env.ok('blog.setup', { paths, perPage: 2 })).pages).toEqual([{ locale: 'en', path: '/news' }]);
    expect((await env.ok('blog.setup', { categories: ['Guides'] })).pages).toEqual([{ locale: 'en', path: '/news' }]);
    for (const title of ['One', 'Two', 'Three']) await article(title, { fields: { categories: ['guides'] } });
    await env.ok('publish');
    expect(await Promise.all(['/news', '/news/page/2', '/news/page/3', '/one', '/topic/guides/page/2', '/blog'].map(status))).toEqual([200, 200, 301, 200, 200, 404]);
    // What has entries keeps its addresses.
    expect((await env.ok('blog.setup', { paths: { ...paths, article: '/stories/{slug}', author: '/people/{slug}' } })).created).toEqual(['url /people/{slug} of type author']);
  });

  it.each([['/blog', { article: '/guides/web/{slug}' }], ['/', { list: '/' }]])('puts the list at %s when no page stands above the articles yet', async (path, paths) => {
    env = await makeEnv({ locales: ['en', 'vi'] });
    for (const id of ['home', 'home-vi']) await env.ok('pages.delete', { id });
    const pages = [{ locale: 'en', path }, { locale: 'vi', path: path === '/' ? '/vi' : `/vi${path}` }];
    expect((await env.ok('blog.setup', { paths })).pages).toEqual(pages);
    expect(await env.ok('blog.setup', { paths })).toMatchObject({ pages, created: [] });
  });

  it('the cards of a new blog show the start of a text that has no summary; those of an older blog stay as they are', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', {});
    const text = '<h2>What you need</h2><p>A bucket of warm water and an old brush. Nothing else has to be bought.</p><h2>How to clean</h2><p>Begin at the top.</p>';
    await article('Bare', { fields: { body: text } });
    await article('Told', { fields: { body: text, summary: 'In ten minutes.' } });
    const cards = async () => Object.fromEntries([...main(await (await env!.get('/blog')).text()).matchAll(/<h2[^>]*>.*?>(\w+)<\/a><\/h2>\s*<p>(.*?)<\/p>/gs)].map((m) => [m[1], m[2]]));
    await env.ok('publish');
    expect(await cards()).toEqual({ Bare: 'A bucket of warm water and an old brush. Nothing else has to be bought.', Told: 'In ten minutes.' });
    // Above the text itself its own beginning would stand twice.
    expect(main(await (await env.get('/blog/bare')).text()).match(/A bucket/g)).toHaveLength(1);

    const card = (await env.ok('components.get', { name: 'blog-article-card' })).html as string, older = card.replace(' else="body"', '');
    expect(older).not.toBe(card);
    await env.ok('components.set', { name: 'blog-article-card', html: older });
    expect((await env.ok('blog.setup', { tags: ['Winter'] })).kept).toContain('component blog-article-card');
    expect((await env.ok('components.get', { name: 'blog-article-card' })).html).toBe(older);
    await env.ok('publish');
    expect(await cards()).toEqual({ Bare: '', Told: 'In ten minutes.' });

    await env.ok('components.set', { name: 'blog-article-card', html: card.replace('else="body"', 'else="text"') });
    expect((await env.ok('validate')).errors.map((x: any) => x.message)).toContainEqual(expect.stringContaining('type "article" has no richtext field "text"'));
  });

  it('the page of an article shows a cover that its text begins with once, in a new blog; an older one stays as it is', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', {});
    await upload('red.png'); await upload('blue.png', 900);
    const red = '<figure><a href="/media/red.png"><img src="/media/red.png" alt="The door" width="300"></a><figcaption>Our door</figcaption></figure>', blue = '<p><img src="/media/blue.png" alt="A tile"></p>';
    const texts = { Begins: `<p>We are open.</p>${red}<h2>Come in</h2>${blue}`, Other: `${blue}${red}`, Below: `<h2>The door</h2>${red}`, Words: '<p>We are open.</p>' };
    for (const [title, body] of Object.entries(texts)) await article(title, { fields: { body, cover: '/media/red.png' } });
    const covers = async () => Object.fromEntries(await Promise.all(Object.keys(texts).map(async (x) => [x, /<div class="kz-media">(.*?)<\/div>/s.exec(main(await text(`/blog/${x.toLowerCase()}`)))![1] !== ''])));
    await env.ok('publish');
    expect(await covers()).toEqual({ Begins: false, Other: true, Below: true, Words: true });
    // Everywhere else it is the picture of the article as before.
    const page = await text('/blog/begins');
    expect(page).toMatch(/<meta property="og:image" content="[^"]+\/media\/red\.png">/);
    expect(jsonLd(page).find((x) => x['@type'] === 'BlogPosting').image).toEqual([expect.stringMatching(/\/media\/red\.png$/)]);
    expect(main(await text('/blog')).match(/<img src="\/media\/red\.png"/g)).toHaveLength(4);
    expect((await text('/blog/feed.xml')).match(/<enclosure url="[^"]*red\.png"/g)).toHaveLength(4);

    // Above the text it says what is on it, on a card what the link opens.
    const says = async (path: string) => [...main(await text(path)).matchAll(/<img src="\/media\/red\.png"[^>]* alt="([^"]*)"/g)].map((m) => m[1]!);
    expect([(await says('/blog/words'))[0], (await says('/blog')).sort()]).toEqual(['A picture', Object.keys(texts).sort()]);
    await env.ok('media.update', { path: 'red.png', alt: '' });
    await env.ok('publish');
    expect((await says('/blog/words'))[0]).toBe('Words');
    await env.ok('media.update', { path: 'red.png', alt: 'A picture' });

    const { html } = await env.ok('components.get', { name: 'blog-article' }), older = html.replace(' unless="body"', '');
    expect(older).not.toBe(html);
    await env.ok('components.set', { name: 'blog-article', html: older });
    expect((await env.ok('blog.setup', { tags: ['Winter'] })).kept).toContain('component blog-article');
    expect((await env.ok('components.get', { name: 'blog-article' })).html).toBe(older);
    await env.ok('publish');
    expect([await covers(), (await says('/blog/words'))[0]]).toEqual([{ Begins: true, Other: true, Below: true, Words: true }, 'Words']);

    await env.ok('components.set', { name: 'blog-article', html: html.replace('unless="body"', 'unless="text"') });
    expect((await env.ok('validate')).errors.map((x: any) => x.message)).toContainEqual(expect.stringContaining('type "article" has no richtext field "text"'));
  });

  it('puts the list on the page that a language has at that address already, also when the main language came later', async () => {
    env = await makeEnv();
    await env.ok('site.update', { patch: { locales: ['de', 'en'], defaultLocale: 'de' } });
    const pages = [{ locale: 'de', path: '/' }, { locale: 'en', path: '/en' }];
    expect(await env.ok('blog.setup', { paths: { list: '/' } })).toMatchObject({ pages, kept: expect.arrayContaining(['page home']) });
    // The new home page is known as the translation of the one that was there.
    expect(env.platform.site('demo')!.pages().map((p) => [p.locale, p.slug, p.group])).toEqual([['de', '', 'home'], ['en', '', 'home']]);
    expect(await env.ok('blog.setup', { paths: { list: '/' } })).toMatchObject({ pages, created: [] });
  });

  it('never overwrites a type with another definition: it fails with a fix and changes nothing', async () => {
    env = await makeEnv();
    const def = { name: 'Magazine article', fields: [{ name: 'price', label: 'Price', type: 'money' }] };
    await env.ok('types.set', { id: 'article', def });
    const r = await env.run('blog.setup', {});
    expect(r.error.code).toBe('type_exists');
    expect(r.error.fix).toContain('types.set');
    const types = (await env.ok('types.list')).types;
    expect(types.map((t: any) => t.id)).toEqual(['article']);
    expect(types[0].fields).toHaveLength(1);
    expect((await env.ok('components.list')).components).toEqual([]);
    expect((await env.ok('pages.list')).pages).toHaveLength(1);
  });

  it('needs the scope design', async () => {
    env = await makeEnv();
    expect((await env.run('blog.setup', {}, { id: 'w', name: 'w', scopes: ['content'], site: 'demo', via: 'mcp' })).error.code).toBe('forbidden');
  });
});

describe('the start of a text', () => {
  const long = 'We looked at every kind of lamp that is sold for a kitchen, at the warm ones and at the cold ones, by day and in the evening, and asked the people who cook there what they would buy again without thinking twice about it, and why.';
  it.each([
    ['is two sentences of its paragraphs, without headings and captions', 'en', '<h2>Light</h2><figure><img src="/media/a.png"><figcaption>The room at noon</figcaption></figure><p>A room begins with its light. Look at it <b>twice</b> a day. Then choose.</p>', 'A room begins with its light. Look at it twice a day.'],
    ['holds nothing from below the next heading', 'en', '<p>A room begins with its light, and so do we.</p><h2>Morning</h2><p>It comes from the east.</p>', 'A room begins with its light, and so do we.'],
    ['leaves out what a step is called', 'en', '<h2>Water</h2><p><strong>Step 1:</strong> Close the valve under the sink by hand.</p><p><strong>Step 2:</strong> Open the tap until it is dry.</p><p>Step 3: Wait.</p>', 'Close the valve under the sink by hand. Open the tap until it is dry.'],
    ['leaves that out in another language too', 'vi', '<p>Bước 1: Vào trang quản trị rồi chọn Sản phẩm.</p><p>Bước 2: Bấm Lưu.</p>', 'Vào trang quản trị rồi chọn Sản phẩm. Bấm Lưu.'],
    ['leaves it out where the number stands in the middle', 'zh', '<p>第一步：关上水槽下面的阀门，再把水龙头打开，直到里面的水全部流完为止。</p><p>第2步：用扳手松开旧的水龙头，把它小心地拿下来。</p>', '关上水槽下面的阀门，再把水龙头打开，直到里面的水全部流完为止。 用扳手松开旧的水龙头，把它小心地拿下来。'],
    ['keeps a name with a number', 'en', '<p>PHP 8: faster than PHP 7, and stricter with old themes.</p><h2>PHP 7</h2><p>It is no longer looked after.</p>', 'PHP 8: faster than PHP 7, and stricter with old themes.'],
    ['keeps what kinds are called', 'en', '<p>Type 1: the body makes no insulin of its own.</p><p>Type 2: it makes too little.</p>', 'Type 1: the body makes no insulin of its own. Type 2: it makes too little.'],
    ['keeps a sentence about a step', 'en', '<p>Step 1 is the hardest of them all, so take your time.</p>', 'Step 1 is the hardest of them all, so take your time.'],
    ['keeps a date, which is no step', 'de', '<p>Am 5. Mai haben wir den neuen Laden am Markt eröffnet.</p>', 'Am 5. Mai haben wir den neuen Laden am Markt eröffnet.'],
    ['does not announce a list that is not there', 'en', '<p>Before you begin you need three things from the shop:</p><ul><li>Soil</li></ul><p>Now begin.</p>', 'Before you begin you need three things from the shop…'],
    ['ends a long sentence with a whole word', 'en', `<p>${long}</p>`, `${long.slice(0, long.lastIndexOf(' ', 199))}…`],
    ['goes on after a greeting', 'en', '<p>Hello!</p><p>Today we paint a door.</p><p>It takes an hour.</p>', 'Hello! Today we paint a door. It takes an hour.'],
    ['takes more than two that say little', 'en', '<p>Cut. Boil. Stir. Salt it well. Then wait for an hour. Serve it warm.</p>', 'Cut. Boil. Stir. Salt it well. Then wait for an hour.'],
    ['counts the sentences of Japanese', 'ja', '<h2>土</h2><p>手順1：鉢の底に小さな石を敷いて、水が流れるようにします。</p><p>手順2：新しい土を鉢の縁から二センチ下まで入れます。軽く押さえてください。</p>', '鉢の底に小さな石を敷いて、水が流れるようにします。 新しい土を鉢の縁から二センチ下まで入れます。'],
    ['is there without paragraphs', 'en', 'Just <b>a line</b> that somebody typed in a hurry, nothing more.', 'Just a line that somebody typed in a hurry, nothing more.'],
    ['is empty where no sentence is', 'en', '<h2>Prices</h2><table><tr><td>Oil</td></tr></table>', ''],
  ])('%s', (_, locale, html, start) => expect(startOf({ locale, fields: { body: html } } as any, 'body')).toBe(start));
});

describe('refs', () => {
  it('take slug or id, store the group, refuse what is not there, and show only targets of the language', async () => {
    env = await makeEnv({ locales: ['en', 'vi'] });
    await env.ok('blog.setup', { categories: [{ en: 'News', vi: 'Tin tức' }, 'Guides'], authors: ['Robin Example'] });
    const a = await article('One', { fields: { categories: ['news', 'category-guides', 'news'], author: 'author-robin-example' } });
    expect(a.fields.categories).toEqual(['category-news', 'category-guides']);
    expect(a.fields.author).toBe('author-robin-example');
    await article('Một', { locale: 'vi', translationOf: a.id, fields: { categories: ['tin-tuc', 'guides'] } });
    const bad = await env.run('entries.create', { type: 'article', title: 'X', fields: { body, categories: ['nope'] } });
    expect(bad.error.code).toBe('ref_not_found');
    expect(bad.error.fix).toContain('guides');
    expect((await env.run('entries.create', { type: 'article', title: 'X', fields: { body, author: ['robin-example'] } })).error.code).toBe('field_invalid');
    expect((await env.run('entries.create', { type: 'article', title: 'X', fields: { body, categories: [3] } })).error.code).toBe('field_invalid');
    await env.ok('publish', {});
    const enPage = main(await text('/blog/one'));
    expect(enPage).toContain('<div class="kz-chips"><a href="/blog/category/news">News</a><a href="/blog/category/guides">Guides</a></div>');
    expect(enPage).toContain('<a href="/blog/author/robin-example">Robin Example</a>');
    const viPage = main(await text('/vi/blog/mot'));
    expect(viPage).toContain('<a href="/vi/blog/category/tin-tuc">Tin tức</a>');
    expect(viPage).not.toContain('Guides');
  });

  it('an entry that others refer to cannot be deleted, and the error names them', async () => {
    env = await makeEnv({ locales: ['en', 'vi'] });
    await env.ok('blog.setup', { categories: [{ en: 'News', vi: 'Tin tức' }] });
    const a = await article('Uses news', { fields: { categories: ['news'] } });
    const r = await env.run('entries.delete', { id: 'category-news' });
    expect(r.error.code).toBe('entry_in_use');
    expect(r.error.message).toContain(`"Uses news" (${a.id})`);
    await env.ok('entries.delete', { id: 'category-tin-tuc-vi' }); // no article in Vietnamese uses it
    await env.ok('entries.update', { id: a.id, fields: { categories: [] } });
    await env.ok('entries.delete', { id: 'category-news' });
  });

  it('a type that a ref field of another type points to cannot go away: not by types.delete, undo or revert', async () => {
    env = await makeEnv();
    const def = (name: string, ...fields: object[]) => ({ name, fields });
    const ref = { name: 'place', label: 'Place', type: 'ref', to: 'place' };
    await env.ok('types.set', { id: 'place', def: def('Place', { name: 'near', label: 'Near', type: 'ref', to: 'place' }) });
    await env.ok('types.set', { id: 'job', def: def('Job', ref) });
    const r = await env.run('types.delete', { id: 'place' });
    expect(r.error).toMatchObject({ code: 'type_in_use', message: expect.stringContaining('"place" of type "job"'), fix: expect.stringContaining('types.set') });
    const [made] = (await env.ok('revisions.list', { entity: 'type', id: 'place' })).revisions;
    expect((await env.run('revisions.revert', { id: made.id })).error).toMatchObject({ code: 'type_in_use', message: expect.stringContaining('"place" of type "job"') });
    expect((await env.ok('types.list')).types.map((t: any) => t.id)).toEqual(['job', 'place']);

    // Without the field it goes, also with a ref to itself; the definition with the field then does not come back alone.
    await env.ok('types.set', { id: 'job', def: def('Job') });
    const [dropped] = (await env.ok('revisions.list', { entity: 'type', id: 'job' })).revisions;
    await env.ok('types.delete', { id: 'place' });
    expect((await env.run('revisions.revert', { id: dropped.id })).error).toMatchObject({ code: 'type_in_use', message: expect.stringContaining('Item type "place" is needed') });
    // The three types of a blog point to each other, and one undo takes all of them away.
    await env.ok('blog.setup', {});
    expect((await env.run('types.delete', { id: 'category' })).error.message).toContain('"categories" of type "article"');
    await env.ok('undo');
    expect((await env.ok('types.list')).types.map((t: any) => t.id)).toEqual(['job']);
  });

  it('a snapshot that was published without such a type comes back with it', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', {});
    // As types.delete once left it.
    env.platform.site('demo').db.run("DELETE FROM item_types WHERE id='author'");
    await env.ok('publish', { force: true });
    await env.ok('types.set', { id: 'author', def: { name: 'Author', fields: [] } });
    expect((await env.ok('history.restore', { snapshot: 1 })).kept).toMatchObject([{ kind: 'type', id: 'author' }]);
    expect((await env.ok('types.list')).types.map((t: any) => t.id)).toEqual(['article', 'author', 'category']);
  });

  it('work for types of one\'s own; where matches a slug, an id and the entry of the page', async () => {
    env = await makeEnv();
    expect((await env.run('types.set', { id: 'job', def: { name: 'Job', fields: [{ name: 'place', label: 'Place', type: 'ref' }] } })).error.code).toBe('ref_type_unknown');
    await env.ok('types.set', { id: 'place', def: { name: 'Place', fields: [], url: '/places/{slug}', template: 'place' } });
    await env.ok('types.set', { id: 'job', def: { name: 'Job', fields: [{ name: 'place', label: 'Place', type: 'ref', to: 'place' }] } });
    await env.ok('components.set', { name: 'place', html: '<section class="kz-section"><h1><kz-field name="title"></kz-field></h1><kz-slot name="list" of="job" where="place={slug}"></kz-slot></section>' });
    for (const p of ['North', 'South']) await env.ok('entries.create', { type: 'place', title: p, id: `p-${p.toLowerCase()}` });
    for (const [t, p] of [['Cook', 'north'], ['Driver', 'south']]) await env.ok('entries.create', { type: 'job', title: t, fields: { place: p } });
    const list = async (where: string) => {
      await env!.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Jobs', `<kz-slot name="list" of="job" where="${where}"></kz-slot>`) });
      const h = (await env!.ok('preview.render', { path: '/' })).html;
      return ['Cook', 'Driver'].filter((t) => h.includes(t));
    };
    expect(await list('place=north')).toEqual(['Cook']);
    expect(await list('place=p-south')).toEqual(['Driver']);
    expect(await list('place!=north')).toEqual(['Driver']);
    const north = (await env.ok('preview.render', { path: '/places/north' })).html;
    expect(north).toContain('Cook');
    expect(north).not.toContain('Driver');
  });
});

describe('dates', () => {
  it('are a day or a full time with offset; everything else is refused', async () => {
    env = await makeEnv();
    for (const d of ['2027-01-31', '2027-01-31T08:00:00Z', '2027-01-31T08:00-06:00', '2027-01-31T08:00:00.123+07:00']) expect(isEntryDate(d), d).toBe(true);
    for (const d of ['', 'yesterday', '31.01.2027', '2027-02-30', '2027-1-5', '2027-01-31T08:00:00', '2027-01-31 08:00Z', '2027-02-30T08:00:00Z', '2027-01-31T25:00:00Z']) expect(isEntryDate(d), d).toBe(false);
    await env.ok('blog.setup', {});
    const r = await env.run('entries.create', { type: 'article', title: 'X', date: 'March 3', fields: { body } });
    expect(r.error.message).toContain('YYYY-MM-DD');
    const a = await article('Y');
    expect((await env.run('entries.update', { id: a.id, date: '2027-13-01' })).ok).toBe(false);
  });

  it('sent in fields, like slug or status, the error names the right place and shows the call', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', {});
    const made = await env.run('entries.create', { type: 'article', title: 'X', fields: { body, date: '2027-01-31' } });
    expect(made.error).toMatchObject({ code: 'field_unknown', field: 'fields.date' });
    expect(made.error.message).toContain('"date" is no field of type "Article": every entry has it, and it belongs next to "title"');
    expect(made.error.fix).toBe('Send it there: entries.create {"type":"…","title":"…","date":"YYYY-MM-DD","fields":{…}}.');
    expect((await article('X', { date: '2027-01-31' })).date).toBe('2027-01-31');
    const changed = await env.run('entries.update', { id: 'article-x', fields: { date: '2027-02-01' } });
    expect(changed.error.fix).toBe('Send it there: entries.update {"id":"…","date":"YYYY-MM-DD","fields":{…}}.');
    expect((await env.ok('entries.update', { id: 'article-x', date: '2027-02-01' })).date).toBe('2027-02-01');
    // types.set refuses a field with a built-in name, so no error may send there for one.
    for (const k of ['title', 'slug', 'url', 'date', 'id', 'status', 'locale']) expect((await env.run('entries.create', { type: 'article', title: 'Y', fields: { body, [k]: 'x' } })).error.fix, k).not.toContain('types.set');
    expect((await env.run('entries.create', { type: 'article', title: 'Y', fields: { body, price: 3 } })).error.fix).toContain('Add it with types.set');
    expect((await env.ok('site.guide', { topic: 'blog' })).skill).toMatch(/entries_create \{"type":"article","title":"[^"]+","date":"\d{4}-\d\d-\d\d","fields":/);
  });

  it('a new article gets today\'s date in the site time zone; other entries get none', async () => {
    env = await makeEnv({ now: () => new Date('2027-01-31T03:00:00Z') });
    await env.ok('site.update', { patch: { timezone: 'America/Chicago' } });
    await env.ok('blog.setup', { categories: ['News'] });
    expect((await article('Late')).date).toBe('2027-01-30');
    expect((await env.ok('entries.get', { id: 'category-news' })).date).toBeUndefined();
  });

  it('a day is midnight in the site time zone, also when the clocks change', () => {
    const tz = 'America/Chicago';
    expect(entryInstant('2027-01-31', tz)!.toISOString()).toBe('2027-01-31T06:00:00.000Z');
    expect(entryInstant('2027-07-01', tz)!.toISOString()).toBe('2027-07-01T05:00:00.000Z');
    expect(entryInstant('2027-03-14', tz)!.toISOString()).toBe('2027-03-14T06:00:00.000Z');
    expect(entryInstant('some day', tz)).toBeUndefined();
    expect(isoWithOffset(entryInstant('2027-01-31', tz)!, tz)).toBe('2027-01-31T00:00:00-06:00');
    expect(isoWithOffset(entryInstant('2027-01-31', 'Asia/Kolkata')!, 'Asia/Kolkata')).toBe('2027-01-31T00:00:00+05:30');
    expect(entryDay('2027-01-31T03:00:00Z', tz)).toBe('2027-01-30');
  });

  it('lists of articles are newest first, whatever way the date is written', async () => {
    env = await makeEnv();
    await env.ok('types.set', { id: 'story', def: { name: 'Story', kind: 'article', fields: [], url: '/stories/{slug}' } });
    for (const [title, date] of [['Noon', '2027-01-31T12:00:00+00:00'], ['Later', '2027-01-31T10:00:00-06:00'], ['Before', '2027-01-30'], ['Day', '2027-01-31']])
      await env.ok('entries.create', { type: 'story', title, date });
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Hi', '<kz-slot name="list" of="story"></kz-slot>') });
    await env.ok('publish', {});
    expect([...main(await text('/')).matchAll(/href="\/stories\/(\w+)"/g)].map((m) => m[1])).toEqual(['later', 'noon', 'day', 'before']);
    expect(items(await text('/stories/feed.xml')).map((i) => one(i, 'title').text)).toEqual(['Later', 'Noon', 'Day', 'Before']);
  });
});

describe('feed', () => {
  it('is valid RSS 2.0 with absolute links, RFC 822 dates, author, categories and cover', async () => {
    env = await makeEnv();
    await env.ok('site.update', { patch: { timezone: 'America/Chicago' } });
    await env.ok('blog.setup', { categories: ['Tips & Tricks', 'News'], authors: ['Robin Example'] });
    const size = await upload('blog/cover.png');
    const a = await article('Salt & <Pepper>', { slug: 'salt', date: '2027-01-31', fields: { summary: 'Is 1 < 2 & 3?', cover: '/media/blog/cover.png', categories: ['tips-tricks', 'news'], author: 'robin-example' } });
    await article('Plain', { date: '2027-01-30T22:15:00+07:00', fields: { body: '<p>First words.</p><p>More.</p>' } });
    await article('道', { slug: 'road', date: '2027-01-29', fields: { body: `<h2>はじめに</h2><p>${'ゆっくり走る。'.repeat(40)}</p>` } });
    await env.ok('publish', {});
    const xml = await text('/blog/feed.xml');
    const rss = parseXml(xml);
    expect([rss.name, rss.attrs.version]).toEqual(['rss', '2.0']);
    const ch = one(rss, 'channel');
    expect(one(ch, 'title').text).toBe('Blog | Demo Salon');
    expect(one(ch, 'link').text).toBe('https://demo.test/blog');
    expect(one(ch, 'description').text).toBeTruthy();
    expect(one(ch, 'language').text).toBe('en');
    expect(one(ch, 'atom:link').attrs).toEqual({ href: 'https://demo.test/blog/feed.xml', rel: 'self', type: 'application/rss+xml' });
    const known = ['title', 'link', 'guid', 'description', 'pubDate', 'dc:creator', 'category', 'enclosure'];
    const RFC822 = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;
    expect(one(ch, 'lastBuildDate').text).toMatch(RFC822);
    const [salt, plain, road] = all(ch, 'item') as [Xml, Xml, Xml];
    for (const i of [salt, plain, road]) {
      for (const c of i.children) expect(known).toContain(c.name);
      expect(one(i, 'link').text).toMatch(/^https:\/\/demo\.test\/blog\/\w+$/);
      expect(one(i, 'pubDate').text).toMatch(RFC822);
      expect(one(i, 'guid').attrs.isPermaLink).toBe('false');
    }
    expect(one(salt, 'title').text).toBe('Salt & <Pepper>');
    expect(one(salt, 'description').text).toBe('Is 1 &lt; 2 &amp; 3?'); // a description is HTML
    expect(one(salt, 'pubDate').text).toBe('Sun, 31 Jan 2027 06:00:00 GMT');
    expect(one(salt, 'dc:creator').text).toBe('Robin Example');
    expect(all(salt, 'category').map((c) => c.text)).toEqual(['Tips & Tricks', 'News']);
    expect(one(salt, 'enclosure').attrs).toEqual({ url: 'https://demo.test/media/blog/cover.png', length: String(size), type: 'image/png' });
    expect(one(plain, 'pubDate').text).toBe('Sat, 30 Jan 2027 15:15:00 GMT');
    expect(one(plain, 'description').text).toBe('First words. More.');
    expect(one(road, 'description').text).toMatch(/^はじめに ゆっくり走る。.{180,}…$/); // no spaces between the words

    const guid = one(salt, 'guid').text;
    await env.ok('entries.update', { id: a.id, slug: 'pepper' });
    await env.ok('publish', {});
    expect(one(items(await text('/blog/feed.xml'))[0]!, 'guid').text).toBe(guid); // not a new article for feed readers
  });

  it('has a link in the head of blog pages only', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', { categories: ['News'], authors: ['Robin Example'] });
    await article('One', { fields: { categories: ['news'], author: 'robin-example' } });
    await env.ok('publish', {});
    const link = '<link rel="alternate" type="application/rss+xml" title="Blog | Demo Salon" href="https://demo.test/blog/feed.xml">';
    for (const p of ['/blog', '/blog/one', '/blog/category/news', '/blog/author/robin-example']) expect(await text(p), p).toContain(link);
    expect(await text('/')).not.toContain('application/rss+xml');
    const slash = await env.get('/blog/feed.xml/');
    expect([slash.status, slash.headers.get('location')]).toEqual([301, '/blog/feed.xml']);
    expect((await env.ok('preview.render', { path: '/blog/feed.xml' })).body).toContain('<rss');
  });
});

describe('structured data', () => {
  it('an article has BlogPosting, article tags, its cover as share image and breadcrumbs through the blog; a service has none', async () => {
    env = await makeEnv();
    await env.ok('site.update', { patch: { timezone: 'America/Chicago', description: 'A salon.', seo: { image: 'https://example.com/site.png' } } });
    await env.ok('blog.setup', { categories: ['News'], authors: ['Robin Example'] });
    await upload('blog/cover.png');
    await article('Big news', { date: '2020-05-01', fields: { summary: 'It is big.', cover: '/media/blog/cover.png', categories: ['news'], author: 'robin-example' } });
    await article('Bare', { date: '2099-01-01' });
    await env.ok('types.set', { id: 'service', def: { name: 'Service', fields: [], url: '/services/{slug}' } });
    await env.ok('entries.create', { type: 'service', title: 'Gel' });
    await env.ok('publish', {});

    const html = await text('/blog/big-news');
    const post = jsonLd(html).find((x) => x['@type'] === 'BlogPosting');
    expect(post).toMatchObject({
      headline: 'Big news', description: 'It is big.', datePublished: '2020-05-01T00:00:00-05:00', image: ['https://demo.test/media/blog/cover.png'],
      author: [{ '@type': 'Person', name: 'Robin Example', url: 'https://demo.test/blog/author/robin-example' }],
      publisher: { '@type': 'Organization', name: 'Demo Salon' }, mainEntityOfPage: 'https://demo.test/blog/big-news',
    });
    expect(post.dateModified).toBe(post.datePublished); // an older text that somebody brings in
    expect(html).toContain('<meta property="og:type" content="article">');
    expect(html).toContain('<meta property="article:published_time" content="2020-05-01T00:00:00-05:00">');
    expect(html).toContain('<meta property="article:author" content="https://demo.test/blog/author/robin-example">');
    expect(html).toContain('<meta property="article:section" content="News">');
    expect(html).toContain('<meta property="og:image" content="https://demo.test/media/blog/cover.png">');
    expect(html).toContain('<meta name="description" content="It is big.">');
    const crumbs = jsonLd(html).find((x) => x['@type'] === 'BreadcrumbList').itemListElement.map((i: any) => i.item);
    expect(crumbs).toEqual(['https://demo.test/', 'https://demo.test/blog', 'https://demo.test/blog/category/news', 'https://demo.test/blog/big-news']);
    expect(main(html)).toContain('<a href="/blog">Blog</a>');

    const bare = jsonLd(await text('/blog/bare')).find((x) => x['@type'] === 'BlogPosting');
    expect(bare.author).toMatchObject([{ '@type': 'Organization', name: 'Demo Salon' }]);
    expect(bare.dateModified).toBe(bare.datePublished); // never modified before it was published
    await env.ok('entries.update', { id: 'article-big-news', title: 'Bigger news' });
    await env.ok('publish', {});
    const changed = jsonLd(await text('/blog/big-news')).find((x) => x['@type'] === 'BlogPosting');
    expect(changed.dateModified).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    expect(Date.parse(changed.dateModified)).toBeGreaterThan(Date.parse(changed.datePublished));

    const service = await text('/services/gel');
    expect(service).not.toContain('BlogPosting');
    expect(service).toContain('<meta property="og:type" content="website">');
    expect(service).not.toContain('article:');
  });

  it('llms.txt lists articles apart; categories without published articles are not in the sitemap', async () => {
    env = await makeEnv({ locales: ['en', 'vi'] });
    await env.ok('blog.setup', { categories: [{ en: 'News', vi: 'Tin tức' }, 'Guides', 'Drafts'], authors: ['Robin Example'] });
    await article('One', { fields: { summary: 'Short.', categories: ['news'] } });
    await article('Two', { status: 'draft', fields: { categories: ['drafts'] } });
    await env.ok('publish', {});
    const llms = await text('/llms.txt');
    const part = (h: string) => llms.split(`## ${h}\n`)[1]?.split('\n## ')[0] ?? '';
    expect(part('Articles').trim()).toBe('- [One](https://demo.test/blog/one): Short.');
    expect(part('Items')).toContain('/blog/category/news');
    expect(part('Items')).not.toContain('/blog/one');
    const locs = [...(await text('/sitemap.xml')).matchAll(/https:\/\/demo\.test[^<"]*/g)].map((m) => m[0]);
    expect(locs).toContain('https://demo.test/blog/category/news');
    for (const p of ['guides', 'drafts', 'tin-tuc']) expect(locs.join(' '), p).not.toContain(p);
    expect(await status('/blog/category/guides')).toBe(200);
  });

  it('what names another address as the right one is not in the sitemap', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', {});
    const names: Record<string, string> = { One: '/blog/two', Two: '/blog/two/', Three: 'https://www.demo.test/blog/three', Four: 'https://example.org/blog/four' };
    for (const [title, canonical] of Object.entries(names)) await env.ok('seo.set', { entry: (await article(title)).id, patch: { canonical } });
    await env.ok('pages.create', { title: 'About', slug: 'about' });
    await env.ok('seo.set', { page: 'about', patch: { canonical: '/' } });
    await env.ok('publish', { force: true });
    expect([...(await text('/sitemap.xml')).matchAll(/<loc>https:\/\/demo\.test([^<]*)/g)].map((m) => m[1])).toEqual(['/', '/blog', '/blog/three', '/blog/two']);
  });
});

describe('pages of a list', () => {
  const many = async (n: number, o: Record<string, unknown> = {}) => {
    for (let i = 1; i <= n; i++) await article(`Item ${i}`, { date: `2027-01-${String(i).padStart(2, '0')}`, ...o });
  };
  const cards = (html: string) => [...main(html).matchAll(/<h2[^>]*><a href="\/blog\/(item-\d+)"/g)].map((m) => m[1]);

  it('25 articles at 10 per page: page 3 has five, page 4 is 404', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', { categories: ['News'] });
    await many(25, { fields: { categories: ['news'] } });
    expect((await env.ok('validate')).errors).toEqual([]);
    await env.ok('publish', {});
    const [p1, p2, p3] = [await text('/blog'), await text('/blog/page/2'), await text('/blog/page/3')];
    expect(cards(p1)).toHaveLength(10);
    expect(cards(p1)[0]).toBe('item-25');
    expect(cards(p2)).toHaveLength(10);
    expect(cards(p3)).toEqual(['item-5', 'item-4', 'item-3', 'item-2', 'item-1']);
    for (const [p, to] of [['/blog/page/4', '/blog'], ['/blog/page/1', '/blog'], ['/blog/page/0', '/blog'], ['/blog/page/02', '/blog/page/2'], ['/page/2', '/'], ['/blog/item-1/page/2', '/blog/item-1']]) { const r = await env.get(p!); expect([r.status, r.headers.get('location')], p).toEqual([301, to]); }
    expect(await status('/blog/page/x')).toBe(404);
    expect(cards(await text('/blog/category/news/page/3'))).toHaveLength(5);

    expect(p3).toContain('<link rel="canonical" href="https://demo.test/blog/page/3">');
    expect(p3).toContain('<title>Blog | Demo Salon – Page 3</title>');
    expect(p1).toMatch(/<a href="\/blog\/page\/2" rel="next">Next<\/a>/);
    expect(p2).toMatch(/<a href="\/blog" rel="prev">Previous<\/a>/);
    expect(p3).not.toContain('rel="next"');
    expect(p3).toContain('<span aria-current="page">3</span>');
    expect(await text('/sitemap.xml')).not.toContain('/page/');
    const slash = await env.get('/blog/page/2/');
    expect([slash.status, slash.headers.get('location')]).toEqual([301, '/blog/page/2']);
  });

  it('validate accepts links to existing pages and the feed, and reports others', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', {});
    await many(11);
    await env.ok('menus.set', { name: 'main', items: [{ label: 'Older', href: '/blog/page/2' }, { label: 'RSS', href: '/blog/feed.xml' }] });
    expect((await env.ok('validate')).errors).toEqual([]);
    await env.ok('menus.set', { name: 'main', items: [{ label: 'Older', href: '/blog/page/x' }] });
    expect((await env.ok('validate')).errors.map((e: any) => e.code)).toEqual(['broken_link']);
  });

  it('works for lists of other types on any page', async () => {
    env = await makeEnv();
    await env.ok('types.set', { id: 'item', def: { name: 'Item', fields: [] } });
    for (let i = 1; i <= 3; i++) await env.ok('entries.create', { type: 'item', title: `Thing ${i}`, order: i });
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Hi', '<kz-slot name="list" of="item" per-page="2"></kz-slot>') });
    await env.ok('publish', {});
    expect(main(await text('/'))).toContain('Thing 2');
    const p2 = main(await text('/page/2'));
    expect(p2).toContain('Thing 3');
    expect(p2).not.toContain('Thing 1');
  });

  it('the static export writes the pages and the feed', async () => {
    env = await makeEnv({ locales: ['en', 'vi'] });
    await env.ok('blog.setup', {});
    await many(25);
    await article('Bài một', { locale: 'vi' });
    await env.ok('publish', {});
    const files = new Map<string, string>();
    await exportSite(env.platform, 'demo', async (p, b) => { files.set(p, typeof b === 'string' ? b : ''); }, { origin: 'https://example.com' });
    expect([...files.keys()].filter((f) => f.includes('/page/') || f.endsWith('feed.xml'))).toEqual(['blog/feed.xml', 'blog/page/2.html', 'blog/page/3.html', 'vi/blog/feed.xml']);
    expect(cards(files.get('blog/page/3.html')!)).toHaveLength(5);
    const feed = items(files.get('blog/feed.xml')!);
    expect(feed).toHaveLength(20);
    expect(one(feed[0]!, 'link').text).toBe('https://example.com/blog/item-25');
  });
});

describe('two languages', () => {
  it('each has a blog, categories and a feed, linked by hreflang', async () => {
    env = await makeEnv({ locales: ['en', 'vi'] });
    await env.ok('blog.setup', { categories: [{ en: 'News', vi: 'Tin tức' }] });
    const a = await article('Hello', { fields: { categories: ['news'] } });
    await article('Xin chào', { locale: 'vi', translationOf: a.id, fields: { categories: ['news'] } });
    await env.ok('publish', {});
    for (const [enPath, viPath] of [['/blog', '/vi/blog'], ['/blog/hello', '/vi/blog/xin-chao'], ['/blog/category/news', '/vi/blog/category/tin-tuc']] as const) {
      for (const p of [enPath, viPath]) {
        const html = await text(p);
        expect(html, p).toContain(`hreflang="en" href="https://demo.test${enPath}"`);
        expect(html, p).toContain(`hreflang="vi" href="https://demo.test${viPath}"`);
      }
    }
    const viCat = main(await text('/vi/blog/category/tin-tuc'));
    expect(viCat).toContain('Xin chào');
    expect(viCat).not.toContain('Hello');
    expect(await text('/vi/blog')).toContain('href="https://demo.test/vi/blog/feed.xml"');
    const feed = parseXml(await text('/vi/blog/feed.xml'));
    expect(one(one(feed, 'channel'), 'language').text).toBe('vi');
    expect(all(one(feed, 'channel'), 'item').map((i) => one(i, 'link').text)).toEqual(['https://demo.test/vi/blog/xin-chao']);
    expect(items(await text('/blog/feed.xml')).map((i) => one(i, 'title').text)).toEqual(['Hello']);
  });

  it('the locale files have the same keys', () => {
    expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
  });
});

describe('pictures of a draft', () => {
  const png = (background: string) => sharp({ create: { width: 1000, height: 600, channels: 3, background } }).png().toBuffer();
  const put = (data: Buffer, overwrite = false) => env!.ok('media.upload', { path: 'blog/cover.png', data: data.toString('base64'), alt: 'A cover', overwrite });
  const bytes = async (r: Response | Promise<Response>) => Buffer.from(await (await r).arrayBuffer());
  /** Every address of the pictures on a page: the originals and their sizes. */
  const pictures = (html: string) => [...new Set([
    ...[...html.matchAll(/<img[^>]* src="(\/media\/[^"]+)"/g)].map((m) => m[1]!),
    ...[...html.matchAll(/srcset="([^"]+)"/g)].flatMap((m) => m[1]!.split(', ').map((s) => s.split(' ')[0]!)),
  ])];
  /** Signs in to the preview of a site; the answer loads an address with the cookies that a browser would send there. */
  const signIn = async (site: string) => {
    const r = await env!.app.request('/_kz/preview-entry', { method: 'POST', headers: { host: 'demo.test', authorization: `Bearer ${env!.token(['read'], site)}`, 'x-keelzen-site': site } });
    expect(r.status).toBe(200);
    const jar = r.headers.getSetCookie().map((c) => ({ pair: c.split(';')[0]!, path: /; Path=([^;]+)/.exec(c)![1]! }));
    return (p: string) => env!.get(p, 'demo.test', { cookie: jar.filter((c) => p.startsWith(c.path + '/')).map((c) => c.pair).join('; ') });
  };

  it('a new cover answers 404 until the publish and then with its own bytes; the preview shows it before', async () => {
    env = await makeEnv({ images: 'sharp' });
    await env.ok('blog.setup', {});
    await env.ok('publish', {});
    const cover = await png('#5a78c8');
    await put(cover);
    const { id } = await article('Fresh', { status: 'draft', fields: { cover: '/media/blog/cover.png' } });

    const owner = await signIn('demo');
    const page = await owner('/_kz/preview/blog/fresh?site=demo');
    expect(page.status).toBe(200);
    const urls = pictures(await page.text());
    expect(urls.length).toBeGreaterThan(2);
    for (const u of [...urls, '/media/blog/cover.png']) {
      const visitor = await env.get(u.replace(/[?&]ticket=[\w.-]+/, ''));
      expect([u, visitor.status, visitor.headers.get('cache-control')]).toEqual([u, 404, 'no-store']);
      const r = await whenMade(() => owner(u));
      expect([u, r.status, r.headers.get('cache-control')]).toEqual([u, 200, 'no-store']);
      expect((await sharp(await bytes(r)).metadata()).width, u).toBeGreaterThan(0);
    }

    await env.ok('entries.update', { id, status: 'published' });
    await env.ok('publish', {});
    const live = pictures(await text('/blog/fresh'));
    expect(live).toContain('/media/blog/cover.png');
    for (const u of live) {
      const visitor = await env.get(u);
      expect([u, visitor.status, visitor.headers.get('cache-control')]).toEqual([u, 200, expect.stringContaining('public')]);
    }
    expect((await bytes(env.get('/media/blog/cover.png'))).equals(cover)).toBe(true);
  });

  it('a replaced picture shows its new bytes only to who may see the draft of this site', async () => {
    env = await makeEnv({ images: 'sharp' });
    const [old, next] = [await png('#c85a5a'), await png('#5ac878')];
    await put(old);
    await env.ok('publish', {});
    const sha = (await put(next, true)).sha.slice(0, 16);
    const at = `/media/blog/cover.png?v=${sha}`, size = `/media/_v/${sha}/480.webp`;
    env.platform.instance.addSite('other', 'Other');
    const withToken = (site: string) => { const authorization = `Bearer ${env!.token(['read'], site)}`; return (p: string) => env!.get(p, 'demo.test', { authorization }); };
    for (const get of [(p: string) => env!.get(p), await signIn('other'), withToken('other')]) {
      expect((await bytes(get(at))).equals(old)).toBe(true);
      expect((await get(size)).status).toBe(404);
    }
    for (const get of [await signIn('demo'), withToken('demo')]) {
      expect((await bytes(get(at))).equals(next)).toBe(true);
      expect((await whenMade(() => get(size))).status).toBe(200);
      expect((await bytes(get('/media/blog/cover.png'))).equals(old)).toBe(true);
    }
  });
});

describe('text of an article', () => {
  it('a picture in it has width, height and variants; a missing one blocks publishing', async () => {
    env = await makeEnv({ images: 'sharp' });
    await env.ok('blog.setup', {});
    await upload('blog/inside.png');
    const a = await article('Pictures', { fields: { body: '<p>Look, {title}:</p><img src="/media/blog/inside.png">' } });
    await env.ok('publish', {});
    const html = main(await text('/blog/pictures'));
    expect(html).toContain('<source type="image/avif"');
    expect(html).toMatch(/<img src="\/media\/blog\/inside\.png"[^>]* width="1000" height="600"/);
    expect(html).toContain('Look, {title}:');
    const variant = /\/media\/_v\/[a-f0-9]{16}\/800\.webp/.exec(html)![0];
    expect((await whenMade(() => env!.get(variant))).status).toBe(200);

    await env.ok('entries.update', { id: a.id, fields: { body: '<img src="/media/blog/gone.png" alt="">' } });
    const r = await env.run('publish', {});
    expect(r.error.code).toBe('publish_blocked');
    expect(JSON.stringify(r.error)).toContain('image_missing');
  });

  it('a card holds no link inside a link', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', { categories: ['News'] });
    await env.ok('components.set', { name: 'blog-article-card', html: '<kz-link class="kz-card"><kz-field name="title"></kz-field> <kz-field name="categories"></kz-field></kz-link>' });
    await article('One', { fields: { categories: ['news'] } });
    await env.ok('publish', {});
    const html = await text('/blog');
    expect(main(html)).toContain('<a href="/blog/one" class="kz-card">One News</a>');
    parse(html, { onParseError: (e) => { if (/end-tag|misnested/.test(e.code)) throw new Error(e.code); } });
  });
});
