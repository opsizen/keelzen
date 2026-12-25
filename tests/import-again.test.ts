// An import into a website that has a life of its own: pages that are online, an undo, an older version of the draft, and an old website that goes on changing.
import { describe, expect, it } from 'vitest';
import type { Env } from './helpers.js';
import { articles, moveIn, start } from './wordpress-sim.js';

const settingsOf = (e: Env) => { const { trailingSlash = false, timezone } = e.platform.site('demo')!.settings(); return { trailingSlash, timezone }; };
/** Takes back all that was written with this key. */
const undoAll = async (e: Env) => { while ((await e.run('undo', { steps: 50 })).ok); };
const EMPTY = { trailingSlash: false, timezone: 'UTC' }, AS_THERE = { trailingSlash: true, timezone: 'Europe/Oslo' };

describe('import.wordpress once more', () => {
  it('says beforehand what changes for the whole website, and leaves its settings alone when somebody wants that', async () => {
    const { e, at } = await start(), source = { url: at }, look = (more: object = {}) => e.ok('import.wordpress', { source, ...more });
    // Nobody knows the addresses of a website that was never online.
    const first = await look();
    expect(first.changesHere).toEqual(AS_THERE);
    expect(first.before.join()).not.toContain('is online');
    await e.ok('pages.create', { slug: 'services', title: 'Services' });
    await e.ok('publish', { force: true });
    expect((await look()).before.filter((x: string) => x.includes('is online'))).toEqual([expect.stringMatching(/\/services becomes \/services\/[\s\S]*"keepSettings":true/)]);

    // Said once, it counts for every later call and every later import.
    const kept = await moveIn(e, source, { keepSettings: true });
    expect(kept.look).not.toHaveProperty('changesHere');
    expect(kept.look.before.join()).not.toContain('is online');
    expect(kept.blog.settings).toEqual({});
    await moveIn(e, source);
    expect(settingsOf(e)).toEqual(EMPTY);
    await e.ok('publish', { force: true });
    expect((await e.get('/services')).status).toBe(200);
    const lamp = await e.get('/stories/lamp/');
    expect([lamp.status, await lamp.text()]).toEqual([200, expect.stringContaining('/stories/lamp">')]);
    expect((await e.ok('import.check', { url: at })).slash).toMatch(/end with "\/", those here do not: each shows its page, but names the other one to search engines\.[\s\S]*"trailingSlash":true/);

    // Until somebody thinks better of it. From then on the import does not touch them any more.
    expect((await look({ keepSettings: false })).changesHere).toEqual(AS_THERE);
    expect((await moveIn(e, source)).blog.settings).toEqual(AS_THERE);
    await e.ok('site.update', { patch: { trailingSlash: false } });
    expect((await moveIn(e, source)).blog.settings).toEqual({});
    expect(settingsOf(e)).toEqual({ ...AS_THERE, trailingSlash: false });
  });

  it('begins afresh after an undo and after an older version of the draft, and takes neither for a deletion', async () => {
    const { e, old, at } = await start(), source = { url: at }, site = e.platform.site('demo')!, all = { there: 26, here: 25, notHere: 1 };
    const { snapshot: empty } = await e.ok('publish', { force: true });
    await moveIn(e, source);
    const whole = [...articles(e).values()].map(({ title, path, slug, fields }) => ({ title, path, slug, ...fields }));
    await undoAll(e);
    expect([articles(e).size, settingsOf(e)]).toEqual([0, EMPTY]);
    // Nothing goes on where there is no blog any more.
    expect(await e.run('import.wordpress', { source, step: 'articles' })).toMatchObject({ ok: false, error: { code: 'import_not_begun', fix: expect.stringContaining('"step":"blog"') } });
    expect((await moveIn(e, source)).report.articles).toEqual(all);
    expect(settingsOf(e)).toEqual(AS_THERE);

    const { snapshot: moved } = await e.ok('publish', { force: true });
    await e.ok('history.restore', { snapshot: empty });
    expect([articles(e).size, site.entries('category').length, settingsOf(e)]).toEqual([0, 0, EMPTY]);
    expect((await moveIn(e, source)).report.articles).toEqual(all);
    expect([...articles(e).values()].map(({ title, path, slug, fields }) => ({ title, path, slug, ...fields }))).toEqual(whole);
    expect(settingsOf(e)).toEqual(AS_THERE);

    // The older version lacks one article alone, and somebody has deleted another one on purpose.
    await e.ok('publish', { force: true });
    old.posts.find((p) => p.status === 'draft')!.status = 'publish';
    expect((await moveIn(e, source)).articles).toMatchObject({ made: 1 });
    await e.ok('publish', { force: true });
    await e.ok('history.restore', { snapshot: moved });
    expect(articles(e).has('/stories/not-yet')).toBe(false);
    await e.ok('entries.delete', { id: articles(e).get('/stories/lamp')!.id });
    expect((await moveIn(e, source)).articles).toMatchObject({ made: 1, deletedHere: ['/stories/lamp'] });
    expect(articles(e).has('/stories/not-yet')).toBe(true);
    // An older release left no note beside its restore; one command of a person deletes one entry.
    site.db.run("DELETE FROM meta WHERE key LIKE 'restored:%'");
    await e.ok('history.restore', { snapshot: empty });
    site.db.run("DELETE FROM meta WHERE key LIKE 'restored:%'");
    expect((await moveIn(e, source)).report.articles).toMatchObject({ there: 27, here: 25, deletedHere: 1 });
  });

  it('leads to the same place in another article, also from an address that it had once, and to its top where that place is none', async () => {
    const { e, old, at } = await start(), post = (id: number) => old.posts.find((p) => p.id === id)!, link = (to: string) => `<a href="${to}">x</a>`;
    Object.assign(post(103), { html: '<h2><span id="Rain">Rain</span></h2><p>Wet.</p>' });
    Object.assign(post(102), { shown: post(102).shown!.replace('<h4>', '<h4 id="much">') });
    Object.assign(post(104), { html: `<p>${['/stories/lamp/#Rain', '/?p=103#Rain', '/guides/tyres/#much', '/guides/tyres/#no', '/stories/lamp/#respond', '/about/#team', '/wp-content/uploads/2024/02/oil.png#x'].map((x) => link(at + x)).join(' ')}</p>` });
    const { links } = await moveIn(e, { url: at });
    expect(articles(e).get('/guides/xe-đạp')!.fields.body).toBe(`<p>${['/stories/lamp#Rain', '/stories/lamp#Rain', '/guides/tires#much', '/guides/tires', '/stories/lamp', '/about#team', '/media/2024/02/oil.png'].map(link).join(' ')}</p>`);
    expect(links.toBuild).toMatchObject([{ path: '/about', articles: 2 }]);
    await e.ok('publish', { force: true });
    expect(await (await e.get('/guides/xe-%C4%91%E1%BA%A1p/')).text()).toContain('href="/stories/lamp/#Rain"');
    expect(await (await e.get('/stories/lamp/')).text()).toContain('<h2 id="Rain">Rain</h2>');
  });

  it('sees the links in a text that somebody has written here as a browser does', async () => {
    const { e, at } = await start(), { id } = (await moveIn(e, { url: at }), articles(e).get('/stories/lamp')!);
    const body = `<p><a href='/gone-1'>a</a> <a title="b > a" href="/gone-2"id="b">b</a> <A HREF=/gone-3>c</A></p>\n<pre><code>&lt;a href="/shown"&gt;</code></pre>\n<p>d<!-- <a href="/hidden">e</a> --></p>`;
    await e.ok('entries.update', { id, fields: { body } });
    expect(await e.ok('import.wordpress', { source: { url: at }, step: 'links' })).toMatchObject({ changedHere: [{ entry: id, links: ['/gone-1', '/gone-2', '/gone-3'] }] });
  });

  it('follows a category that has another name there now, with its articles and its old address', async () => {
    const { e, old, at } = await start(), source = { url: at }, site = e.platform.site('demo')!, rename = (from: string, to: string, name: string) => {
      Object.assign(old.categories.find((x) => x.slug === from)!, { slug: to, name });
      for (const p of old.posts) p.categories = p.categories?.map((x) => (x === from ? to : x));
    };
    await moveIn(e, source);
    const stories = site.entries('category').find((x) => x.slug === 'stories')!;
    rename('stories', 'rides', 'Our rides');
    // A new one has the address that the other one had.
    old.categories.push({ id: 15, slug: 'stories', name: 'Tales' });
    old.posts.find((p) => p.id === 103)!.categories = ['stories'];
    Object.assign(old.posts.find((p) => p.id === 103)!, { changed: '2024-07-01T09:00:00' });
    const r = await moveIn(e, source);
    expect(r.blog).toMatchObject({ categories: { made: 1, updated: 1, same: 2 }, movedAsThere: ['/topics/stories → /topics/rides'] });
    expect(site.entry(stories.id)).toMatchObject({ title: 'Our rides', slug: 'rides' });
    const tales = site.entries('category').find((x) => x.slug === 'stories')!;
    expect(tales).toMatchObject({ title: 'Tales' });
    expect(articles(e).get('/stories/lamp')!.fields.categories).toEqual([tales.group]);
    expect(articles(e).get('/stories/ride-1')!.fields.categories).toEqual([stories.group]);
    // Somebody has changed this one here: it stays, and the report has the call that follows.
    const guides = site.entries('category').find((x) => x.slug === 'guides')!;
    await e.ok('entries.update', { id: guides.id, title: 'All guides' });
    rename('guides', 'how-to', 'How to');
    const { report } = await moveIn(e, source);
    expect(site.entry(guides.id)).toMatchObject({ title: 'All guides', slug: 'guides' });
    expect(report.differentThere.list).toEqual([{ path: '/topics/guides', title: 'All guides', entry: guides.id, why: expect.stringContaining('"How to" now, at /topics/how-to'), call: `entries.update {"id":"${guides.id}","title":"How to","slug":"how-to"}` }]);
    const [, name, input] = /^(\S+) (.*)$/.exec(report.differentThere.list[0].call)!;
    await e.ok(name!, JSON.parse(input!));
    expect((await moveIn(e, source)).report).not.toHaveProperty('differentThere');
    expect(site.entries('category')).toHaveLength(4);
  });

  it('names what the old website does not show any more, and takes nothing away by itself', async () => {
    const { e, old, at } = await start(), source = { url: at }, site = e.platform.site('demo')!, post = (id: number) => old.posts.find((p) => p.id === id)!;
    await moveIn(e, source);
    const [lamp, ride, tires, xe] = ['/stories/lamp', '/stories/ride-1', '/guides/tires', '/guides/xe-đạp'].map((x) => articles(e).get(x)!), winter = site.entries('tag').find((x) => x.slug === 'winter')!, song = site.entries('tag').find((x) => x.slug !== 'winter')!;
    // Taken offline, given a password, and rewritten so that nobody can read it; a tag that no article has any more.
    post(103).status = 'draft';
    Object.assign(post(201), { locked: true, changed: '2024-07-01T09:00:00' });
    Object.assign(post(102), { html: '<div>'.repeat(3000), changed: '2024-07-01T09:00:00' });
    Object.assign(post(101), { tags: [], changed: '2024-07-01T09:00:00' });
    post(104).status = 'draft';
    await e.ok('entries.delete', { id: xe!.id });
    const { report } = await moveIn(e, source), { list } = report.differentThere;
    expect(report.articles).toEqual({ there: 24, here: 23, notHere: 1, goneThere: 2 });
    expect(list).toEqual([
      { path: '/guides/tires', title: 'Tires', entry: tires!.id, why: expect.stringMatching(/could not come[\s\S]*stayed here/) },
      { path: '/stories/lamp', title: lamp!.title, entry: lamp!.id, why: expect.stringContaining('shows it no more'), call: `entries.update {"id":"${lamp!.id}","status":"draft"}` },
      { path: '/stories/ride-1', title: 'Ride 1', entry: ride!.id, why: expect.stringContaining('password'), call: `entries.update {"id":"${ride!.id}","status":"draft"}` },
      { path: '/label/mua-dong', title: song.title, entry: song.id, why: expect.stringContaining('has it no more'), call: `entries.delete {"id":"${song.id}"}` },
      { path: '/label/winter', title: 'Winter', entry: winter.id, why: expect.stringContaining('has it no more'), call: `entries.delete {"id":"${winter.id}"}` },
    ]);
    expect([lamp, ride, tires].map((x) => site.entry(x!.id)!.status)).toEqual(['published', 'published', 'published']);
    // Each call does what it says, and then there is nothing left to say about it.
    for (const x of list) if (x.call) { const [, name, input] = /^(\S+) (.*)$/.exec(x.call)!; await e.ok(name!, JSON.parse(input!)); }
    post(102).html = '<p>Air first.</p>';
    expect((await moveIn(e, source)).report).not.toHaveProperty('differentThere');
  });

  it('says what keeps an article back only as long as it does', async () => {
    const { e, old, at } = await start(), source = { url: at }, post = (id: number) => old.posts.find((p) => p.id === id)!;
    await e.ok('blog.setup', {});
    await e.ok('entries.create', { type: 'article', title: 'Our own tires', path: '/guides/tires', fields: { body: '<p>Ours.</p>' } });
    post(104).html = '<div>'.repeat(3000);
    expect((await moveIn(e, source, { skip: [103] })).report).toMatchObject({ articles: { there: 26, here: 23, leftOut: 1, alreadyThere: 1, notHere: 2 }, alreadyThere: ['/guides/tires'], notHere: [{ path: '/guides/xe-đạp' }, { path: '/stories/secret' }] });
    // Nobody leaves it out any more, and now it has a password; the other one can be read again.
    Object.assign(post(103), { locked: true });
    post(104).html = '<p>Đi chậm.</p>';
    expect((await moveIn(e, source, { skip: [] })).report).toMatchObject({ articles: { there: 26, here: 24, notHere: 2 }, notHere: [{ path: '/stories/lamp' }, { path: '/stories/secret' }] });
  });
});
