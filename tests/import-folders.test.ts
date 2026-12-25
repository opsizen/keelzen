// A blog whose articles lie deeper than one folder: "/company/news/first-steps/", "/en/blog/first-steps/", all of one month. Its list stands where a page of this website can be, and the old address of it leads there.
import { describe, expect, it } from 'vitest';
import type { Env } from './helpers.js';
import { articles, moveIn, start, type OldBlogSim } from './wordpress-sim.js';

/** Twenty articles in a folder, and the page that lists them there. */
function deeper(old: OldBlogSim, at: string, folder: string, list = `${folder}/`): void {
  const { answer } = old, names = Array.from({ length: 20 }, (_, i) => `${folder}/story-${i + 1}/`);
  old.posts.splice(0, Infinity, ...names.map((path, i) => ({ id: i + 1, path, title: `Story ${i + 1}`, author: 1, categories: ['stories'], html: '<p>We rode home.</p>' })));
  old.pages.splice(1, Infinity, { id: 3, path: list, title: 'News', html: '' });
  const newest = () => [...names].sort((a, b) => ((x: (n: string) => number) => x(b) - x(a))((n) => (Number(/\d+/.exec(n.split('story-')[1]!)![0]) % 28)));
  old.answer = (url, authorization) => {
    const { pathname } = new URL(url), n = pathname === list ? 1 : pathname === `${list}page/2/` ? 2 : 0;
    return n ? { status: 200, headers: { 'content-type': 'text/html' }, body: `<html><body><main>${newest().slice((n - 1) * 6, n * 6).map((x) => `<a href="${at}${x}">x</a>`).join('')}<a href="${at}${list}page/2/">Older</a></main></body></html>` } : answer(url, authorization);
  };
}
/** The addresses of the pages with a list of articles. */
const listsOf = (e: Env) => { const site = e.platform.site('demo')!; return site.pages().filter((p) => p.sections.some((x) => x.startsWith('blog-list'))).map((p) => site.addresses().pathOf('page', p.id)); };

describe('import.wordpress of a blog in deeper folders', () => {
  it.each(['/company/news', '/en/blog', '/2024/01'])('comes over whole, and the old address of its list leads to the new one: %s', async (folder) => {
    const { e, old, at } = await start(), site = e.platform.site('demo')!;
    deeper(old, at, folder);
    const r = await moveIn(e, { url: at });
    expect(r.look.addresses).toMatchObject({ list: folder });
    expect(r.look.before.filter((x: string) => x.includes(`to a page like /blog, and ${folder} leads there`))).toHaveLength(1);
    expect(r.report.articles).toEqual({ there: 20, here: 20 });
    expect([...articles(e).values()].map((x) => site.addresses().pathOf('entry', x.id)).sort()).toEqual(Array.from({ length: 20 }, (_, i) => `${folder}/story-${i + 1}`).sort());
    await e.ok('publish');
    expect(listsOf(e)).toEqual(['/blog']);
    for (const x of ['/', '/page/2/']) expect((await e.get(folder + x)).headers.get('location'), folder + x).toBe(`/blog${x}`);
    expect((await e.get('/blog/')).status).toBe(200);
    const { groups } = await e.ok('import.check', { url: at });
    for (const kind of ['pages', 'articles', 'dates', 'articles with /page/2']) expect(groups[kind], kind).not.toHaveProperty('missing');
    // Once more nothing is made a second time, also when a page stands above the old address by now.
    if (folder === '/company/news') await e.ok('pages.create', { slug: 'company', title: 'Company' });
    expect((await moveIn(e, { url: at })).blog.created).toEqual([]);
    expect(listsOf(e)).toEqual(['/blog']);
  });

  it('gives the list its old address where a page stands above it here, also one that somebody has named, and says beforehand how to get there', async () => {
    const { e, old, at } = await start();
    deeper(old, at, '/company/news', '/company/all-news/');
    const look = await e.ok('import.wordpress', { source: { url: at }, list: '/company/all-news' }), [call] = look.before.flatMap((x: string) => /pages\.create (\{.*\})/.exec(x)?.[1] ?? []);
    expect(JSON.parse(call)).toEqual({ slug: 'company', title: '…' });
    await e.ok('pages.create', { ...JSON.parse(call), title: 'Company' });
    const r = await moveIn(e, { url: at }, { list: '/company/all-news' });
    expect(r.look.before.join()).not.toContain('leads there');
    await e.ok('publish');
    expect(listsOf(e)).toEqual(['/company/all-news']);
    expect((await e.get('/company/all-news/')).status).toBe(200);
    expect(await e.run('blog.setup', { paths: { list: '/people/news' } })).toMatchObject({ ok: false, error: { code: 'not_found', fix: expect.stringContaining('pages.create {"slug":"people","title":"…"}') } });
  });

  it('has its list where the export file says that it was, also when nobody sees that page any more and it is not the only empty one', async () => {
    const { e, old, at } = await start(), page = (id: number, path: string) => ({ id, link: at + path, status: 'publish', title: `Page ${id}`, content: '' });
    old.answer = () => ({ status: 404, headers: {}, body: '' });
    const posts = [1, 2, 3].map((id) => ({ id, slug: `ride-${id}`, link: `${at}/ride-${id}/`, date: `2024-01-0${id}T10:00:00`, title: `Ride ${id}`, content: '<p>We rode home.</p>' }));
    const file = { index: { home: at, name: 'Slow Rides', language: 'en-GB', page_for_posts: 12 }, pages: [page(11, '/welcome/'), page(12, '/stories/')], posts };
    const { look } = await moveIn(e, { file: (await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(JSON.stringify(file)).toString('base64') })).upload });
    expect([look.addresses.list, look.before.filter((x: string) => x.includes('lists the articles'))]).toEqual(['/stories', []]);
    expect(listsOf(e)).toEqual(['/stories']);
  });

  it('comes over from a file too when the old website is gone', async () => {
    const { e, old, at } = await start(), file = (deeper(old, at, '/company/news'), old.xml());
    old.answer = () => ({ status: 404, headers: {}, body: '' });
    const r = await moveIn(e, { file: (await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(file).toString('base64') })).upload });
    expect(r.report.articles).toEqual({ there: 20, here: 20 });
    expect(listsOf(e)).toEqual(['/blog']);
  });
});
