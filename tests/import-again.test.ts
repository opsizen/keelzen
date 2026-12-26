// An import into a website that has a life of its own: pages that are online, an undo, an older version of the draft, and an old website that goes on changing.
import { describe, expect, it } from 'vitest';
import { makeEnv, type Env } from './helpers.js';
import { fail } from '../src/core/errors.js';
import { articles, moveIn, open, start } from './wordpress-sim.js';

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

    // Until somebody thinks better of it, and a look alone decides nothing. From then on the import does not touch them any more.
    expect((await look({ keepSettings: false })).changesHere).toEqual(AS_THERE);
    expect((await moveIn(e, source)).blog.settings).toEqual({});
    expect((await moveIn(e, source, { keepSettings: false })).blog.settings).toEqual(AS_THERE);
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

  it('follows articles that have changed their addresses with each other, and the redirects to them', async () => {
    const { e, old, at } = await start(), post = (id: number) => old.posts.find((p) => p.id === id)!, moves = (id: number, path: string) => Object.assign(post(id), { path, changed: '2024-08-01T10:00:00' });
    const titles = (...paths: string[]) => paths.map((x) => articles(e).get(x)?.title), to = (from: string) => e.platform.site('demo')!.redirect(from)?.to, all = async () => { const r = await moveIn(e, { url: at }); return [r.report.articles.here, r.report.notHere.length, r.report.differentThere, r.report.toFinish.filter((x: any) => x.lost?.some((l: any) => l.kind === 'address'))]; };
    await all();
    expect([to('/?p=201'), to('/?p=205')]).toEqual(['/stories/ride-1/', '/stories/ride-5/']);
    // Two change places, three more go round, and one gives its address to a new article that comes before it in the list.
    moves(201, '/stories/ride-2/');
    moves(202, '/stories/ride-1/');
    for (const [id, n] of [[205, 6], [206, 7], [207, 5]] as const) moves(id, `/stories/ride-${n}/`);
    moves(203, '/stories/trip/');
    old.posts.push({ ...post(204), id: 190, path: '/stories/ride-3/', title: 'New' });
    expect(await all()).toEqual([26, 1, undefined, []]);
    expect(titles('/stories/ride-1', '/stories/ride-2', '/stories/ride-3', '/stories/trip', '/stories/ride-5', '/stories/ride-6', '/stories/ride-7')).toEqual(['Ride 2', 'Ride 1', 'New', 'Ride 3', 'Ride 7', 'Ride 5', 'Ride 6']);
    expect([201, 202, 203, 190, 205, 206, 207].map((id) => to(`/?p=${id}`))).toEqual([2, 1, 0, 3, 6, 7, 5].map((n) => (n ? `/stories/ride-${n}/` : '/stories/trip/')));
    expect(articles(e).size).toBe(26);
    let check: any = await e.ok('import.check', { url: at });
    while (check.done === false) check = await e.ok('import.check', check.next.input);
    expect(check.elsewhere).toBeUndefined();
    // Two that say the same address there: the second one comes too, beside it, and stays there.
    old.posts.push({ ...post(204), id: 230, title: 'Twice' });
    const twice = [{ path: '/stories/ride-4', title: 'Twice', entry: expect.any(String), lost: [{ kind: 'address', what: '/stories/ride-4: the article "Ride 4" has it here, and this one is at /stories/ride-4-2' }] }];
    for (const n of [1, 2, 3]) {
      if (n === 3) Object.assign(post(230), { html: '<p>Other words.</p>', changed: '2024-09-01T10:00:00' });
      expect(await all()).toEqual([27, 1, undefined, twice]);
      expect([titles('/stories/ride-4', '/stories/ride-4-2'), to('/?p=230')]).toEqual([['Ride 4', 'Twice'], '/stories/ride-4-2/']);
    }
    // Also where the address is as long as titles in some languages make it.
    const long = `/stories/${'自転車の旅-'.repeat(30)}1`;
    old.posts.push(...[232, 233].map((id) => ({ ...post(204), id, path: `${encodeURI(long)}/`, title: `Long ${id}` })));
    await all();
    expect(titles(long, `${long}-2`)).toEqual(['Long 232', 'Long 233']);
    // One that somebody has written here keeps its address.
    await e.ok('entries.create', { type: 'article', title: 'Mine', path: '/stories/mine', fields: { body: '<p>Mine.</p>' } });
    old.posts.push({ ...post(204), id: 231, path: '/stories/mine/', title: 'Theirs' });
    expect((await moveIn(e, { url: at })).report.alreadyThere).toEqual(['/stories/mine']);
    expect(titles('/stories/mine')).toEqual(['Mine']);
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

  it('says nothing more of what is done here, and asks nobody for a file that is gone there too', async () => {
    const { e, old, at } = await start(), source = { url: at }, look = async () => { const { before, stays, pagesThere, littleText } = await e.ok('import.wordpress', { source }); expect(littleText).toBeUndefined(); return { google: before.some((x: string) => x.includes('Google knows the owner')), pages: pagesThere.map((x: any) => x.path), stays: stays[0] }; };
    for (const [id, name] of [[8, 'terms'], [9, 'help']] as const) old.pages.push({ id, path: `/${name}/`, title: name, html: '' });
    const first = await moveIn(e, source);
    expect(first.look.pagesThere.map((x: any) => x.path)).toEqual(['/', '/about', '/terms', '/help']);
    expect(first.look.littleText).toMatchObject([{ path: '/guides/everything' }]);
    expect(first.report.pictures).toEqual({ stored: 62, MB: expect.any(Number), goneThere: { n: 2, answer: expect.stringMatching(/^The old website does not have them either \(HTTP 404\)\. toFinish names each .* leave it\. /) } });
    expect(first.report.left).toMatchObject({ 'file that is gone there too': 2 });
    expect(await e.ok('import.check', { url: at })).not.toHaveProperty('pictures');
    // The home page was here before anybody had made one of the old.
    expect(await look()).toEqual({ google: true, pages: ['/about', '/terms', '/help'], stays: expect.stringMatching(/^3 pages: make those/) });
    await e.ok('site.update', { patch: { seo: { verification: { google: 'abcDEF123' } } } });
    await e.ok('pages.create', { slug: 'about', title: 'About', status: 'draft' });
    await e.ok('redirects.set', { from: '/terms', to: '/about' });
    expect(await look()).toEqual({ google: false, pages: ['/help'], stays: expect.stringMatching(/^1 page: make those/) });
    await e.ok('redirects.set', { from: '/help/*', code: 410 });
    expect(await look()).toEqual({ google: false, pages: [], stays: expect.not.stringContaining('page') });
    // Nobody knows whether somebody who has changed an article has done all of it.
    const lamp = first.report.toFinish.find((x: any) => x.path === '/stories/lamp');
    expect(first.report.toFinish.at(-1).path).not.toBe('/stories/lamp');
    await e.ok('entries.update', { id: lamp.entry, title: 'A lamp and a map' });
    const { toFinish } = (await moveIn(e, source)).report;
    expect(toFinish).toEqual([...first.report.toFinish.filter((x: any) => x !== lamp), { ...lamp, title: 'A lamp and a map', changedHere: true }]);
  });

  it('leaves the articles in the feed the marks by which its readers know them, also where an import of before did not, and shows none that the old one had no more', async () => {
    const { e, old, at } = await start(), source = { url: at }, site = e.platform.site('demo')!, was = (id: number) => `${at}/?p=${id}`, plain = () => [...articles(e).values()].map(({ guid: _, ...x }) => x);
    const write = async (n: number, date: string) => { for (let i = 0; i < n; i++) await e.ok('entries.create', { type: 'article', title: `Ours ${date} ${i}`, date, fields: { body: '<p>x</p>' } }); };
    const marks = async () => { await e.ok('publish', { force: true }); return [...(await (await e.get('/journal/feed.xml')).text()).matchAll(/<guid isPermaLink="false">([^<]*)<\/guid>/g)].map((x) => x[1]!); };
    await moveIn(e, source);
    // The ten newest there, but for the one with a password.
    const said = [103, 108, 219, 218, 217, 105, 216, 104, 215].map(was);
    expect(await marks()).toEqual(said);
    // As the versions before this one have left them: each with a mark of this website, and one that somebody has changed since.
    for (const x of articles(e).values()) site.putEntry('admin', { ...x, guid: undefined });
    const lamp = articles(e).get('/stories/lamp')!;
    await e.ok('entries.update', { id: lamp.id, title: 'My lamp' });
    const own = await marks();
    expect([own.length, own[0]]).toEqual([20, `demo.test:${lamp.id}`]);
    const before = plain(), again = await moveIn(e, source);
    expect(again.articles).toMatchObject({ made: 0, same: 24, changedHere: ['/stories/lamp'], feed: expect.stringMatching(/^9 of the newest articles have got back the mark \(guid\) .*Nothing else has changed\.$/) });
    expect(plain()).toEqual(before);
    // Nobody has to publish the others once more.
    expect([...articles(e).values()].filter((x) => x.guid).map((x) => x.guid).sort()).toEqual([...said].sort());
    expect(await marks()).toEqual(said);
    // One that is new there has pushed another one out of that feed.
    old.posts.push({ ...old.posts.find((p) => p.id === 201)!, id: 301, path: '/stories/new/', title: 'New', date: '2025-01-01T12:00:00' });
    const third = await moveIn(e, source);
    expect(third.articles).toMatchObject({ made: 1, same: 24, changedHere: ['/stories/lamp'] });
    expect(third.articles).not.toHaveProperty('feed');
    const now = [was(301), ...said.slice(0, 8)];
    expect(await marks()).toEqual(now);
    // With what is written here it grows to its twenty, and from then on the newest are in it like in any other.
    await write(2, '2025-02-01');
    expect((await marks()).slice(2)).toEqual(now);
    await write(10, '2025-02-02');
    expect([(await marks()).length, (await marks()).slice(12)]).toEqual([20, now.slice(0, 8)]);
    await write(12, '2025-02-03');
    expect([(await marks()).length, (await marks()).filter((x) => x.startsWith(at))]).toEqual([20, []]);
  });

  it('ends its feed there with an export file too, and changes no mark any more when the domain of the old website leads here', async () => {
    const e = await makeEnv(), was = (id: number) => `https://rides.example/?p=${id}`, posts = Array.from({ length: 13 }, (_, i) => ({ id: i + 1, guid: was(i + 1), slug: `ride-${i + 1}`, link: `https://rides.example/blog/ride-${i + 1}`, title: `Ride ${i + 1}`, content: '<p>Up.</p>', date_gmt: `2019-05-${String(i + 1).padStart(2, '0')}T10:00:00` }));
    open.push(e);
    const bring = async () => moveIn(e, { file: (await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(JSON.stringify({ index: { name: 'Rides', home: 'https://rides.example', language: 'en' }, posts })).toString('base64') })).upload });
    const guids = () => Object.fromEntries([...articles(e).values()].flatMap((x) => (x.guid ? [[x.slug, x.guid]] : []))), ten = Object.fromEntries(posts.slice(3).map((p) => [p.slug, p.guid]));
    await bring();
    expect(guids()).toEqual(ten);
    for (const x of articles(e).values()) e.platform.site('demo')!.putEntry('admin', { ...x, guid: undefined });
    await e.ok('site.domains.add', { domain: 'www.rides.example' });
    // Whoever reads the feed here knows these by the marks that they have now. Of a new one nobody knows any.
    posts.push({ ...posts[0]!, id: 14, guid: was(14), slug: 'lake', link: 'https://rides.example/blog/lake', title: 'Round the lake', date_gmt: '2019-06-01T10:00:00' });
    expect((await bring()).articles).not.toHaveProperty('feed');
    expect(guids()).toEqual({ lake: was(14) });
  });

  it('keeps the addresses of categories, tags and authors that a file does not say, when the old website is gone or its domain leads here', async () => {
    const { e, old, at } = await start(), site = e.platform.site('demo')!, { answer } = old, xml = old.xml(), ours = '<!doctype html><html lang="en"><head><title>New</title><meta name="robots" content="noindex"><script src="/_kz/js/site.0.js" defer></script></head><body></body></html>';
    const bring = async (file = xml) => moveIn(e, { file: (await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(file).toString('base64') })).upload });
    const places = () => { const table = site.addresses(); return ['category', 'tag', 'author'].flatMap((type) => site.entries(type).map((x) => [table.pathOf('entry', x.id), x.title, site.entry(String(x.fields.parent))?.title])).sort(); }, redirects = async () => (await e.ok('redirects.list')).redirects.map((r: any) => `${r.from} → ${r.to}`).sort();
    const first = await bring(), here = places(), led = await redirects();
    expect(here).toEqual([['/author/jon', 'Jon Berg', undefined], ['/author/mia', 'Mia Holt', undefined], ['/label/mua-dong', 'Mùa đông', undefined], ['/label/winter', 'Winter', undefined], ['/topics/guides', 'Guides', undefined], ['/topics/guides/repairs', 'Repairs & care', 'Guides'], ['/topics/stories', 'Stories', undefined]]);
    // Without the lists of a whole export, and with no article in the category that stands above another.
    const posts = xml.replace(/<wp:category>.*?<\/wp:category>|<wp:tag>.*?<\/wp:tag>|<category domain="category" nicename="guides">.*?<\/category>/gs, '');
    const none = { status: 0, headers: {}, body: '' }, says = { silent: undefined, refuses: { ...none, status: 403 }, leads: { ...none, status: 200, body: ours } }, { fetcher } = e.platform.ports, asks = fetcher.safeFetch;
    for (const [how, r] of Object.entries(says)) for (const file of [xml, posts]) {
      old.answer = (url, authorization) => (r ?? answer(url, authorization));
      fetcher.safeFetch = async (url, o) => (r ? asks.call(fetcher, url, o) : fail('fetch_failed', 'No answer.', 'Try again.'));
      const { look, blog } = await bring(file);
      expect([how, look.addresses]).toEqual([how, first.look.addresses]);
      expect([how, blog.movedAsThere, places(), await redirects()]).toEqual([how, undefined, here, led]);
    }
    // What has moved there moves here too, as soon as the old website says it, and an author is named as well.
    fetcher.safeFetch = asks;
    old.answer = (url, authorization) => { const x = answer(url.replace('/author/mia-h/', '/author/mia/'), authorization); return { ...x, body: typeof x.body === 'string' ? x.body.replaceAll('/author/mia/', '/author/mia-h/') : x.body }; };
    expect((await bring()).blog.movedAsThere).toEqual(['/author/mia → /author/mia-h']);
    expect(places()[1]).toEqual(['/author/mia-h', 'Mia Holt', undefined]);
  });

  it('makes a redirect again that somebody has deleted, and leaves one alone that leads elsewhere or says that something is gone', async () => {
    const { e, at } = await start(), site = e.platform.site('demo')!, froms = ['/?p=201', '/?p=202', '/?p=203', '/feed'], led = () => froms.map((x) => { const r = site.redirect(x); return r && [r.to, r.code]; });
    await moveIn(e, { url: at });
    await e.ok('redirects.delete', { from: '/?p=201' });
    await e.ok('redirects.set', { redirects: [{ from: '/?p=202', to: '/stories/ride-9' }, { from: '/?p=203', code: 410 }, { from: '/feed', to: '/stories/ride-9' }] });
    const [gone, ...said] = led();
    expect([gone, said.map((x) => x?.[1])]).toEqual([undefined, [301, 410, 301]]);
    await moveIn(e, { url: at });
    expect(led()).toEqual([['/stories/ride-1/', 301], ...said]);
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
