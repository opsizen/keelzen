// What stays behind on the old website: whatever somebody says of the address of an article, that it is gone or where to go instead, counts for every other address that led to it there.
// And the short addresses, "/?p=12", which no list of the old website names: the check counts all of them.
import { describe, expect, it } from 'vitest';
import { buildUrlTable } from '../src/core/urls.js';
import type { Redirect } from '../src/core/schema.js';
import { quickest, type Env } from './helpers.js';
import { moveIn, start } from './wordpress-sim.js';

/** The source of a small blog in a JSON file. */
const json = async (e: Env, at: string, lists: object) => ({ file: (await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(JSON.stringify({ index: { home: at, name: 'Evenings', language: 'en-US' }, ...lists })).toString('base64') })).upload });
const post = (id: number, link: string, more: object = {}) => ({ id, slug: link.split('/').at(-2), link, date: `2019-01-${String(id).padStart(2, '0')}T12:00:00`, title: { rendered: `Ride ${id}` }, content: { rendered: '<p>x</p>' }, ...more });
const site = (e: Env) => e.platform.site('demo')!, article = (e: Env, slug: string) => site(e).entries('article').find((x) => x.slug === slug);
const publish = (e: Env) => e.ok('publish', { force: true });
const answers = async (e: Env, paths: string[]) => Object.fromEntries(await Promise.all(paths.map(async (x) => { const r = await e.get(encodeURI(x)); return [x, [r.status, r.headers.get('location')]] as const; })));
/** The same answer for each. */
const all = (paths: string[], status: number, to: string | null = null) => Object.fromEntries(paths.map((x) => [x, [status, to]]));
/** Every address below `root` that led to an article there: its own, the short ones, and those that WordPress finds by the name. `day`: its date. */
const named = (main: string, day: string, root = '') => { const slug = main.split('/').pop()!; return [`${root}/${slug}`, `${root}/${slug}/`, `${root}/${day.slice(0, 4)}/${slug}/`, `${root}/${day}/${slug}/`, `${root}/${day}/${slug}/feed/`, `${root}/elsewhere/${slug}`]; };
const short = (id: number, root = '') => [`${root}/?p=${id}`, `${root}/?page_id=${id}`, `${root}/index.php?p=${id}`];
const own = (main: string) => [main, `${main}/`, `${main}/feed/`, `${main}/amp`, main.toUpperCase(), `/index.php${main}/`];
/** What `validate` says of redirects and links. That there is no picture yet to which those of the old website could lead is no news. */
const troubles = async (e: Env) => { const { errors, warnings } = await e.ok('validate'); return [...errors, ...warnings].filter((x: any) => /redirect|broken/.test(x.code) && x.where !== 'redirect:/wp-content/uploads/*').map((x: any) => x.message); };
const shorts = async (e: Env, url: string) => { const { groups, nowhere = [], missing } = await e.ok('import.check', { url }); return { counted: groups['short addresses'], missing, listed: nowhere.find((x: any) => x.kind === 'short addresses') }; };

describe('an article that stayed behind', () => {
  const TIRES = [...own('/guides/tires'), ...short(102), ...named('/guides/tires', '2024/01/19')], SECRET = [...own('/stories/secret'), ...short(106), ...named('/stories/secret', '2024/01/23')], CHAIN = [...own('/guides/repairs/chain'), ...short(101), ...named('/guides/repairs/chain', '2024/01/18')];

  it('is gone under all its old addresses, or leads on from each of them in one step, whenever that is said', async () => {
    const { e, at } = await start();
    // One is left out before anything was moved, one can be read only with a password, and one is left out as well.
    await e.ok('redirects.set', { from: '/guides/tires', code: 410 });
    const r = await moveIn(e, { url: at }, { skip: [101, 102] });
    expect([...r.articles.leftOut, ...r.articles.refused.map((x: any) => x.path)].sort()).toEqual(['/guides/repairs/chain', '/guides/tires', '/stories/secret']);
    await publish(e);
    expect(await answers(e, TIRES)).toEqual(all(TIRES, 410));
    // Nobody has said anything of the others: they answer as their own address does, and nobody hears of it when they publish.
    const quiet = SECRET.filter((x) => !x.includes('?'));
    expect(await answers(e, quiet)).toEqual(all(quiet, 404));
    expect(await answers(e, short(106))).toEqual(all(short(106), 301, '/stories/secret/'));
    expect(await troubles(e)).toEqual([]);

    // No other run of the import is needed for it.
    await e.ok('redirects.set', { from: '/stories/secret', to: '/stories/lamp' });
    await e.ok('redirects.set', { from: '/guides/repairs/chain', to: 'https://shop.example/chains?sort=new' });
    await publish(e);
    expect(await answers(e, SECRET)).toEqual(all(SECRET, 301, '/stories/lamp/'));
    expect(await answers(e, CHAIN)).toEqual(all(CHAIN, 301, 'https://shop.example/chains?sort=new'));
    expect((await e.get('/2024/secret/?utm_source=x')).headers.get('location')).toBe('/stories/lamp/?utm_source=x');
    expect((await e.get('/?utm_source=x&p=106&b=%2F')).headers.get('location')).toBe('/stories/lamp/?utm_source=x&b=%2F');

    // And another one changes nothing, says nothing of it, and brings an article that somebody wants after all.
    const before = site(e).redirects(), again = await moveIn(e, { url: at });
    expect(again.redirects).toMatchObject({ made: 0 });
    expect(again.redirects).not.toHaveProperty('thereWithAnotherTarget');
    expect(site(e).redirects()).toEqual(before);
    await e.ok('redirects.delete', { from: '/guides/tires' });
    await moveIn(e, { url: at }, { skip: [101] });
    await publish(e);
    const there = ['/guides/tires', '/guides/tires/'], other = TIRES.filter((x) => !there.includes(x));
    expect(await answers(e, there)).toEqual(all(there, 200));
    expect(await answers(e, other)).toEqual(all(other, 301, '/guides/tires/'));
    expect(await answers(e, SECRET)).toEqual(all(SECRET, 301, '/stories/lamp/'));
  });

  it('by a redirect for its whole folder too, and not by one that leads to nothing', async () => {
    const { e, at } = await start();
    await moveIn(e, await json(e, at, { posts: [post(1, `${at}/tips/oil/`), post(2, `${at}/tips/rust/`), post(3, `${at}/news/spring/`), post(4, `${at}/news/fair/`)] }), { skip: [1, 2, 3] });
    await e.ok('redirects.set', { from: '/tips/*', code: 410 });
    await e.ok('redirects.set', { from: '/news/spring', to: '/old/spring' });
    await publish(e);
    const gone = [...own('/tips/oil'), ...short(2), ...named('/tips/rust', '2019/01/02')];
    expect(await answers(e, gone)).toEqual(all(gone, 410));
    expect(await answers(e, ['/spring', '/2019/spring', '/old/spring'])).toEqual(all(['/spring', '/2019/spring', '/old/spring'], 404));
    // A folder that goes along leads every article to where it is not either: no address goes in a circle.
    await e.ok('redirects.set', { from: '/tips/*', to: '/advice/*' });
    await publish(e);
    expect(await answers(e, ['/advice/oil', '/oil', '/2019/oil'])).toEqual(all(['/advice/oil', '/oil', '/2019/oil'], 404));
    expect(await answers(e, ['/?p=1', '/tips/oil'])).toEqual(all(['/?p=1', '/tips/oil'], 301, '/advice/oil'));
    // Until it is there.
    await e.ok('pages.create', { slug: 'advice', title: 'Advice' });
    await e.ok('pages.create', { slug: 'oil', title: 'Oil', parent: 'advice' });
    await publish(e);
    expect(await answers(e, ['/?p=1', '/tips/oil', '/2019/oil', '/oil'])).toEqual(all(['/?p=1', '/tips/oil', '/2019/oil', '/oil'], 301, '/advice/oil/'));
  });

  it('leaves its name to an article that has it here, and takes it from one that had it before', async () => {
    const { e, at } = await start();
    await moveIn(e, await json(e, at, { posts: [post(1, `${at}/tips/oil/`), post(2, `${at}/tips/rust/`), post(3, `${at}/news/spring/`, { old_slugs: ['rust', 'autumn'] })] }), { skip: [1, 2] });
    await e.ok('entries.create', { type: 'article', title: 'Oil', path: '/garage/oil', fields: { body: '<p>x</p>' } });
    for (const from of ['/tips/oil', '/tips/rust']) await e.ok('redirects.set', { from, code: 410 });
    await publish(e);
    const oil = [...own('/tips/oil'), ...short(1)], rust = [...own('/tips/rust'), ...short(2), ...named('/tips/rust', '2019/01/02')];
    expect(await answers(e, oil)).toEqual(all(oil, 410));
    expect(await answers(e, named('/tips/oil', '2019/01/01'))).toEqual(all(named('/tips/oil', '2019/01/01'), 301, '/garage/oil/'));
    expect(await answers(e, rust)).toEqual(all(rust, 410));
    expect(await answers(e, ['/news/rust', '/news/autumn', '/2019/autumn'])).toEqual({ '/news/rust': [410, null], ...all(['/news/autumn', '/2019/autumn'], 301, '/news/spring/') });
    expect(await troubles(e)).toEqual([]);
    expect((await e.ok('import.check', { url: at })).groups['former addresses of articles']).toEqual({ redirect: 3 });
  });

  it('under the names that it had before, for its further parts, and where its address does not say its name', async () => {
    const { e, at } = await start(), source = await json(e, at, { posts: [
      post(1, `${at}/tips/oil/`, { old_slugs: ['grease'], content: { rendered: '<p>One.</p><!--nextpage--><p>Two.</p><!--nextpage--><p>Three.</p>' } }), post(2, `${at}/archives/2/`, { slug: '春', old_slugs: ['haru'] }), post(3, `${at}/news/spring/`),
    ] });
    await moveIn(e, source, { skip: [1, 2] });
    await publish(e);
    expect(await troubles(e)).toEqual([]);
    await e.ok('redirects.set', { from: '/tips/oil', code: 410 });
    await e.ok('redirects.set', { from: '/archives/2', to: '/news/spring' });
    await publish(e);
    const gone = ['/tips/grease', '/tips/grease/feed/', '/2019/01/grease/', '/grease', '/tips/oil/2/', '/tips/oil/3', ...own('/tips/oil')], leads = ['/archives/2', '/archives/haru', '/haru', '/2019/haru/', '/春', '/archives/春/', '/?p=2'];
    expect(await answers(e, gone)).toEqual(all(gone, 410));
    expect(await answers(e, leads)).toEqual(all(leads, 301, '/news/spring/'));
    // Only the file has these names. They stay with the article when it comes after all, also when nobody says them any more.
    const later = await json(e, at, { posts: [post(1, `${at}/tips/oil/`), post(2, `${at}/archives/2/`, { slug: '春' }), post(3, `${at}/news/spring/`)] });
    await e.ok('redirects.delete', { from: '/tips/oil' });
    await moveIn(e, later, { skip: [] });
    expect(article(e, 'oil')).toBeTruthy();
    await publish(e);
    expect(await answers(e, ['/grease', '/2019/01/grease/', '/tips/oil/2/'])).toEqual(all(['/grease', '/2019/01/grease/', '/tips/oil/2/'], 301, '/tips/oil/'));
    // The report does not trouble anybody with them.
    const { e: other } = await start(), r = await moveIn(other, await json(other, at, { posts: [post(1, `${at}/tips/oil/`, { old_slugs: ['grease'], content: { rendered: '' } })] }));
    expect(r.report.notHere).toEqual([{ path: '/tips/oil', title: 'Ride 1', date: '2019-01-01', why: expect.any(String), fix: expect.any(String) }]);
    expect(r.articles.refused[0]).not.toHaveProperty('formerSlugs');
  });

  it('of a blog that stood in a folder, and one that was deleted here', async () => {
    const { e, at } = await start(), home = `${at}/blog`;
    await moveIn(e, await json(e, home, { posts: [post(1, `${home}/2019/01/ride-one/`), post(2, `${home}/2019/01/ride-two/`), post(3, `${home}/2019/01/ride-three/`)] }), { skip: [1] });
    await e.ok('entries.delete', { id: article(e, 'ride-two')!.id });
    await e.ok('redirects.set', { from: '/blog/2019/01/ride-one', code: 410 });
    await e.ok('redirects.set', { from: '/blog/2019/01/ride-two', to: '/blog/2019/01/ride-three' });
    await publish(e);
    const one = [...own('/blog/2019/01/ride-one'), ...short(1, '/blog'), ...named('/x/ride-one', '2019/01/01', '/blog')], two = [...own('/blog/2019/01/ride-two'), ...short(2, '/blog'), ...named('/x/ride-two', '2019/01/02', '/blog')];
    expect(await answers(e, one)).toEqual(all(one, 410));
    expect(await answers(e, two)).toEqual(all(two, 301, '/blog/2019/01/ride-three/'));
    // The numbers are those of the blog, not of the website around it.
    expect(await answers(e, ['/?p=1'])).toEqual({ '/?p=1': [200, null] });
    expect(await shorts(e, home)).toEqual({ counted: { redirect: 2, gone: 1 }, missing: 0, listed: undefined });
  });

  it('a link to it in another article waits like one to its own address, and goes where that goes', async () => {
    const { e, at } = await start(), link = (id: number) => `<p><a href="${at}/?p=${id}">Ride</a></p>`;
    const source = await json(e, at, { posts: [post(1, `${at}/tips/oil/`), post(2, `${at}/tips/rust/`, { content: { rendered: link(1) } })] }), body = () => String(article(e, 'rust')!.fields.body);
    await moveIn(e, source, { skip: [1] });
    expect(body()).toContain('href="/?p=1"');
    await e.ok('redirects.set', { from: '/tips/oil', to: 'https://shop.example/oil' });
    await moveIn(e, { file: new URL(at).host });
    expect(body()).toContain('href="https://shop.example/oil"');
  });
});

describe('import.check and the short addresses', () => {
  const CALL = (url: string) => `import.wordpress {"source":{"url":"${url}"},"step":"redirects"}`;

  it('counts those of every article, page and category, and one call leads all on that show the home page', async () => {
    const { e, at } = await start();
    await moveIn(e, { url: at }, { skip: [102] });
    // 24 articles, three categories and the page with their list are here, twice by its number; one article is left out, one refused, and a page not made yet.
    expect(await shorts(e, at)).toEqual({ counted: { redirect: 24 + 3 + 2, waits: 1 + 1 + 2 }, missing: 5, listed: undefined });
    // As an import leaves them that knew nothing of what stayed behind, or somebody who has taken them all out.
    const rows = site(e).redirects().filter((x) => /\?(?:p|page_id|cat)=/.test(x.from));
    for (const { from } of rows) await e.ok('redirects.delete', { from });
    await publish(e);
    expect((await e.get('/?p=103')).status).toBe(200);
    const { counted, missing, listed } = await shorts(e, at);
    expect([counted, missing]).toEqual([{ missing: 24 + 3 + 2 + 1 + 1 + 2 }, 5 + 33]);
    expect(listed).toMatchObject({ n: 33, answer: expect.stringContaining(`One call leads all of them on, each to the address that its article, page or category had: ${CALL(at)}. Then publish.`) });
    expect(listed.addresses).toHaveLength(20);
    // A long list of them makes no more pages, and stands on the first one.
    const first = await e.ok('import.check', { url: at, perPage: 1 }), second = await e.ok('import.check', first.next.input);
    expect(first.pages).toBe((await e.ok('import.check', { url: at, perPage: 1, page: 2 })).pages);
    expect([first, second].map((x) => x.nowhere.find((y: any) => y.kind === 'short addresses').addresses.length)).toEqual([20, 0]);

    await e.ok('import.wordpress', JSON.parse(CALL(at).replace('import.wordpress ', '')));
    expect(site(e).redirects().filter((x) => /\?(?:p|page_id|cat)=/.test(x.from))).toEqual(rows);
    expect(await shorts(e, at)).toEqual({ counted: { redirect: 29, waits: 4 }, missing: 5, listed: undefined });
    // What is said of the others counts for the short ones too, and nothing is left then.
    for (const from of ['/guides/tires', '/stories/secret', '/shop/*']) await e.ok('redirects.set', { from, code: 410 });
    await e.ok('pages.create', { slug: 'about', title: 'About' });
    const r = await e.ok('import.check', { url: at });
    expect(r).toMatchObject({ missing: 0, hint: expect.stringContaining('leads to what stood there'), groups: { 'short addresses': { redirect: 31, gone: 2 } } });
    expect(r.gone).toEqual(expect.not.arrayContaining([expect.stringContaining('?')]));
  });

  it('page and article open by p and by page_id, as in WordPress', async () => {
    const { e, at } = await start();
    await moveIn(e, { url: at });
    await e.ok('pages.create', { slug: 'about', title: 'About' });
    await publish(e);
    expect(await answers(e, ['/?page_id=2', '/?p=2', '/?p=2&x=1', '/index.php?p=2', '/?p=103', '/?page_id=103'])).toEqual({ ...all(['/?page_id=2', '/?p=2', '/index.php?p=2'], 301, '/about/'), '/?p=2&x=1': [301, '/about/?x=1'], ...all(['/?p=103', '/?page_id=103'], 301, '/stories/lamp/') });
    // A number of something else, like a picture, is none of these.
    expect(await answers(e, ['/?p=501', '/?cat=2', '/?attachment_id=2'])).toEqual(all(['/?p=501', '/?cat=2', '/?attachment_id=2'], 200));
    // Somebody may lead one of the two elsewhere.
    await e.ok('redirects.set', { from: '/?p=2', to: '/stories/lamp' });
    await publish(e);
    expect(await answers(e, ['/?p=2', '/?page_id=2'])).toEqual({ '/?p=2': [301, '/stories/lamp/'], '/?page_id=2': [301, '/about/'] });
  });

  it('asks for a word where an article had no other address, or one that this server needs', async () => {
    const { e, old, at } = await start();
    old.answer = () => ({ status: 404, headers: {}, body: '' });
    await moveIn(e, await json(e, at, { posts: [post(1, `${at}/?p=1`, { slug: 'oil' }), post(2, `${at}/?p=2`, { slug: 'rust' }), post(3, `${at}/admin/keys/`)], pages: [{ id: 7, link: `${at}/mcp/`, title: { rendered: 'MCP' } }] }), { skip: [2, 3] });
    const left = async () => { const { nowhere = [], groups } = await e.ok('import.check', { url: at }); return [Object.fromEntries(nowhere.map((x: any) => [x.kind, x.addresses])), groups['short addresses']]; };
    expect(await left()).toEqual([{ pages: ['/?page_id=7'], 'articles left out': ['/?p=2', '/?p=3'], 'short addresses': ['/?p=7'] }, { missing: 1 }]);
    for (const from of ['/?p=2', '/?p=3', '/?page_id=7']) await e.ok('redirects.set', { from, code: 410 });
    expect(await left()).toEqual([{}, { gone: 1 }]);
    await publish(e);
    expect(await answers(e, ['/?p=2', '/?p=3', '/?p=7'])).toEqual(all(['/?p=2', '/?p=3', '/?p=7'], 410));
  });

  it('says at its end what nobody has counted, also of a website that was not imported', async () => {
    const { e, at } = await start();
    expect((await e.ok('import.check', { url: at })).notCounted).toMatch(/stands in no sitemap.*files.*\/\?p=12.*\/\?s=/);
    await moveIn(e, { url: at });
    expect((await e.ok('import.check', { url: at })).notCounted).toMatch(/pictures and files that no article here uses.*attachment_id.*tag=.*author=.*\/\?s=/);
  });

  it('takes no longer for a website of twenty thousand articles that stayed behind', async () => {
    const settings = { locales: ['en'], defaultLocale: 'en' }, rows: Redirect[] = Array.from({ length: 20_000 }, (_, n) => [{ from: `/?p=${n}`, to: `/tips/ride-${n}`, code: 301, auto: true }, { from: `/tips/ride-${n}`, to: '', code: 410, auto: false }]).flat() as Redirect[];
    const table = () => buildUrlTable({ settings, pages: [], entries: [], types: new Map(), redirects: rows } as never), asked = table();
    expect([asked.redirectOf('/?p=7'), asked.redirectOf('/ride-19999')]).toMatchObject([{ code: 410 }, { code: 410, named: 'first' }]);
    expect(await quickest(() => { table().redirectOf('/ride-7'); })).toBeLessThan(1500);
    expect(await quickest(() => { for (let n = 0; n < 20_000; n++) asked.redirectOf(`/2019/01/ride-${n}/feed`); })).toBeLessThan(1500);
  });
});

it('the look counts the articles of a page of the list, also where the next one stands beside them', async () => {
  const { e, old, at } = await start(), { answer } = old, newest = [...old.posts].filter((p) => p.status === undefined).sort((a, b) => (b.date ?? `2024-01-${String(1 + (b.id % 28)).padStart(2, '0')}T12:00:00`).localeCompare(a.date ?? `2024-01-${String(1 + (a.id % 28)).padStart(2, '0')}T12:00:00`) || b.id - a.id);
  const beside = (some: number[]) => some.map((n) => `<a href="${at}${newest[n]!.path}">Read this too</a>`).join('');
  let more: Record<string, string> = {};
  old.answer = (url, key) => { const r = answer(url, key), extra = more[new URL(url).pathname]; return extra ? { ...r, body: String(r.body).replace('</body>', `${extra}</body>`) } : r; };
  const look = async () => (await e.ok('import.wordpress', { source: { url: at } })).addresses.perPage;
  for (const some of [[], [6], [0, 1, 2], [0, 6, 7]]) {
    more = { '/journal/': beside(some), '/journal/page/2/': beside(some.filter((n) => n < 6)) };
    expect(await look(), some.join()).toBe(6);
  }
});
