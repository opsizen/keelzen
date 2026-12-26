// A blog on WordPress moves in: from its API and from its export file, in portions, and as often as somebody likes.
import fs from 'node:fs';
import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { Site } from '../src/core/site.js';
import { articlesByName, formerPaths, yearsBelow, type About, type Kept } from '../src/import/memory.js';
import { frontOf } from '../src/import/survey.js';
import { crowdedDays, ownTermTitle } from '../src/import/wordpress.js';
import { makeEnv, run, type Env } from './helpers.js';
import { articles, moveIn, oldBlog, open, start } from './wordpress-sim.js';
import { setUp, simDir, startSim } from './workers-sim.js';

/** The source of a small blog in a JSON file. */
const json = async (e: Env, at: string, lists: object) => ({ file: (await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(JSON.stringify({ index: { home: at, name: 'Evenings', language: 'en-US' }, ...lists })).toString('base64') })).upload });
/** All that an import keeps beside the website. */
async function keptOf(e: Env): Promise<string> {
  const { blob } = e.platform.ports, keys = (await blob.list('sites/demo/')).filter((k) => !k.includes('/blobs/'));
  expect(keys.length).toBeGreaterThan(3);
  return (await Promise.all(keys.map(async (k) => new TextDecoder().decode((await blob.get(k))!.body)))).join('\n');
}
/** What the categories or tags tell search engines. */
const told = (e: Env, type: string) => Object.fromEntries(e.platform.site('demo')!.entries(type).map((x) => [x.slug, x.seo]));
const TOLD = { guides: {}, repairs: { title: 'Repair your bike yourself – Slow Rides', description: 'What breaks on a bike, and how to mend it.' }, stories: { title: 'Stories from the road | Slow Rides' } };

describe('import.wordpress', () => {
  it('first says what there is and what stays behind, and changes nothing', async () => {
    const { e, at } = await start(), site = e.platform.site('demo')!, revisions = () => site.db.get<{ n: number }>('SELECT count(*) AS n FROM revisions')!.n, before = revisions();
    const r = await e.ok('import.wordpress', { source: { url: `${at}/wp-admin/` } });
    expect(r).toMatchObject({
      website: { name: 'Slow Rides', about: 'Bikes & quiet roads', language: 'en-GB', timezone: 'Europe/Oslo' },
      found: { articles: 26, pages: 3, categories: 3, tags: 2, authors: 2, pictures: 3, comments: 7, product: 2 },
      addresses: { endWithSlash: true, list: '/journal', perPage: 6, category: '/topics/{slug}', tag: '/label/{slug}', author: '/author/{slug}', feed: '/feed' },
      pagesThere: [{ path: '/', title: 'Home' }, { path: '/about', title: 'About' }], next: { cmd: 'import.wordpress', input: { source: { url: at }, step: 'blog' } },
    });
    expect(r.littleText).toEqual([{ id: 108, path: '/guides/everything', title: 'All our guides', had: ['list of articles'] }]);
    expect(r.before).toEqual([expect.stringContaining('"29 April 2023" there is "April 29, 2023" here'), expect.stringContaining('"skip":[108]'), expect.stringContaining('"verification":{"google":"abcDEF123"}'), expect.stringContaining('what its authors are called (HTTP 401'), expect.stringContaining('does not say which names the articles had before')]);
    expect(revisions()).toBe(before);
  });

  it('brings the articles to their old addresses, with what belongs to them, and with the day of their last change', async () => {
    const { e, at } = await start(), r = await moveIn(e, { url: at }), site = e.platform.site('demo')!, all = articles(e), chain = all.get('/guides/repairs/chain')!, lamp = all.get('/stories/lamp')!;
    expect(r.blog).toMatchObject({ settings: { timezone: 'Europe/Oslo', trailingSlash: true }, authors: { made: 2 }, categories: { made: 3 }, tags: { made: 2 } });
    expect(r.articles).toMatchObject({ progress: '26 of 26', made: 25, refused: [{ path: '/stories/secret', why: 'Only visitors with a password can read it.' }], pictures: { stored: 62 } });
    // What cannot come over, what is not there, and what was found under another name.
    expect(r.articles.toFinish).toEqual([{
      path: '/stories/lamp', title: 'A lamp – and a dark road', entry: lamp.id, lost: [{ kind: 'form', what: 'Email', after: 'Write to us.' }, { kind: 'map', what: 'https://www.google.com/maps/embed?pb=1', after: 'Write to us.' }],
      missing: [[`${at}/wp-content/uploads/2024/03/lost.jpg`, 'HTTP 404', 'Then home.'], ['#1', 'is not in the old library', 'And wet']], took: [[`${at}/wp-content/uploads/2024/03/moved.webp`, `${at}/wp-content/uploads/2024/03/moved.png`]],
    }, { path: '/guides/everything', title: 'All our guides', entry: all.get('/guides/everything')!.id, lost: [{ kind: 'list of articles', what: '[vc_basic_grid post_type="post" taxonomies="11"]', after: 'All guides in one place.' }] }]);
    expect(r.links).toMatchObject({ ledOn: 2, takenOut: 1, redirects: { made: 1, some: [{ from: '/guides/tyres', to: '/guides/tires/', code: 301 }] }, toBuild: [{ path: '/about', articles: 1, in: [chain.id] }] });
    const [guides, repairs] = ['/topics/guides', '/topics/guides/repairs'].map((x) => site.entries('category').find((c) => (c.path ?? `/topics/${c.slug}`) === x)!), of = (type: string, slug: string) => site.entries(type).find((x) => x.slug === slug)!.group;
    expect(repairs).toMatchObject({ title: 'Repairs & care', fields: { parent: guides!.group } });
    expect(chain).toMatchObject({
      title: 'Clean a chain', date: '2024-01-18T12:00:00+01:00', updatedAt: '2024-06-01T08:30:00.000Z', seo: { description: 'Ten minutes with a rag and some oil keep a chain quiet.' },
      fields: { summary: 'Ten minutes with a rag.', cover: '/media/2024/02/chain.jpg', categories: [repairs!.group, guides!.group], tags: [of('tag', 'winter')], author: of('author', 'mia') },
    });
    expect(chain.seo.title).toBeUndefined();
    expect(chain.fields.body).toBe(`<p>Do it after each <strong>wet</strong> ride.</p>
<figure><a href="/media/2024/02/oil.png"><img src="/media/2024/02/oil.png" alt="Oil"></a><figcaption>Oil <em>and</em> a rag</figcaption></figure>
<p>See <a href="/guides/tires">the tires</a>, <a href="/stories/lamp">the lamp</a>, <a href="/about">who we are</a>, <a href="/guides/tires">an old guide</a>, an old offer and <a href="https://elsewhere.example/oil">elsewhere</a>.</p>
<table>
<thead>
<tr><th>Ride</th><th>Oil</th></tr>
</thead>
<tbody>
<tr><td>Wet</td><td>Much</td></tr>
</tbody>
</table>`);
    // The shortcodes ran only on the public page.
    expect(all.get('/guides/tires')).toMatchObject({ seo: { title: 'All about bike tires | Slow Rides', noindex: true }, fields: { cover: '/media/2024/02/tire.webp', body: `<div class="kz-media ratio-16x9"><iframe src="https://www.youtube-nocookie.com/embed/bcdefghijkl" title="Tires" loading="lazy" allowfullscreen></iframe></div>
<p>Air first. Look at the side of the tire before you pump it up.</p>\n<h2>How much?</h2>\n<p>Four bar.</p>\n<img src="/media/2024/02/tire.webp" alt="A tire">` } });
    // What WordPress makes of the first words is no summary.
    expect([...all].filter(([, x]) => x.fields.summary).map(([path]) => path)).toEqual(['/guides/repairs/chain']);
    // Somebody has written these for search engines. "Guides Archives | Slow Rides" the old website has made itself.
    expect([told(e, 'category'), told(e, 'tag')]).toEqual([TOLD, { winter: {}, 'mua-dong': { noindex: true } }]);
    // Half past midnight in Oslo is the day before in London.
    expect(lamp).toMatchObject({ title: 'A lamp – and a dark road', date: '2024-04-01T00:30:00+02:00', seo: {} });
    expect([...all.keys()]).toEqual(expect.arrayContaining(['/guides/xe-đạp', '/stories/自転車の旅']));

    // Online: the same addresses, one step from the others, and nothing says that it was changed today.
    await e.ok('pages.create', { slug: 'about', title: 'About' });
    await e.ok('publish');
    const get = async (path: string) => { const x = await e.get(path); return [x.status, x.headers.get('location')]; };
    expect(await Promise.all(['/guides/repairs/chain/', '/topics/guides/repairs/', '/label/winter/', '/author/mia/', '/journal/page/2/', '/stories/%E8%87%AA%E8%BB%A2%E8%BB%8A%E3%81%AE%E6%97%85/'].map(get))).toEqual(Array.from({ length: 6 }, () => [200, null]));
    // It answered below its other category too, and links from outside have the same letters in capitals or an ending of WordPress behind them.
    expect(await Promise.all(['/guides/chain/', '/2024/01/chain/', '/guides/repairs/chain/embed/', '/guides/repairs/chain/feed/', '/guides/repairs/chain/amp/', '/guides/repairs/CHAIN/'].map(get))).toEqual(Array.from({ length: 6 }, () => [301, '/guides/repairs/chain/']));
    expect(await Promise.all(['/?p=103', '/feed/', '/post-sitemap.xml', '/wp-content/uploads/2024/02/oil-300x200.png', '/wp-content/uploads/2024/03/moved.webp', '/author/gone/', '/2024/04/', '/2024/04/01/', '/comments/feed/'].map(get))).toEqual([
      [301, '/stories/lamp/'], [301, '/journal/feed.xml'], [301, '/sitemap.xml'], [301, '/media/2024/02/oil.png'], [301, '/media/2024/03/moved.png'], [301, '/journal/'], [301, '/journal/'], [301, '/journal/'], [410, null],
    ]);
    // Everybody who reads the blog in a feed reader, at whichever address WordPress has ever given, goes on reading it.
    for (const x of ['/?feed=rss2', '/?feed=atom', '/index.php?feed=rss', '/feed/atom/', '/wp-feed.php', '/wp-rss2.php', '/wp-rdf.php']) expect(await get(x), x).toEqual([301, '/journal/feed.xml']);
    expect(await get('/wp-commentsrss2.php')).toEqual([410, null]);
    const page = await (await e.get('/guides/repairs/chain/')).text();
    expect(page).toContain('"dateModified":"2024-06-01T');
    // The cover says what the old library has of it.
    expect(page).toMatch(/<div class="kz-media">(?:(?!<\/div>).)* alt="A chain"/s);
    expect(await (await e.get('/sitemap.xml')).text()).toMatch(/\/guides\/repairs\/chain\/<\/loc>\s*<lastmod>2024-06-01/);
  });

  it('brings only what is new when it runs again, and leaves what was changed or deleted here', async () => {
    const { e, old, at } = await start(), site = e.platform.site('demo')!;
    await moveIn(e, { url: at });
    const all = articles(e), chain = all.get('/guides/repairs/chain')!, tires = all.get('/guides/tires')!, ride = all.get('/stories/ride-1')!, before = site.redirects().length;
    await e.ok('entries.update', { id: chain.id, title: 'Clean a chain in ten minutes' });
    await e.ok('entries.update', { id: all.get('/stories/ride-2')!.id, fields: { body: '<p>We rode 25 kilometres.</p>' } });
    await e.ok('entries.delete', { id: ride.id });
    const change = (id: number, x: object) => Object.assign(old.posts.find((p) => p.id === id)!, { changed: '2024-07-01T09:00:00', ...x });
    change(101, { html: '<p>New there too.</p>' });
    change(102, { html: '<p>Now with a pump that has a gauge.</p>', shown: undefined });
    change(107, { status: 'publish' });
    old.asked.length = 0;
    const r = await moveIn(e, { url: at });
    expect(r.blog).toMatchObject({ settings: {}, created: [], categories: { made: 0, same: 3 }, authors: { same: 2 } });
    expect(r.articles).toMatchObject({ made: 1, updated: 1, same: 21, changedHere: ['/stories/ride-2'], changedThereToo: ['/guides/repairs/chain'], deletedHere: ['/stories/ride-1'], pictures: { stored: 0 } });
    expect(site.entry(chain.id)).toMatchObject({ title: 'Clean a chain in ten minutes', fields: chain.fields });
    expect(articles(e).get('/stories/ride-2')!.fields.body).toBe('<p>We rode 25 kilometres.</p>');
    expect(site.entry(tires.id)).toMatchObject({ updatedAt: '2024-07-01T09:00:00.000Z', fields: { body: '<p>Now with a pump that has a gauge.</p>' } });
    expect(articles(e).get('/stories/not-yet')?.fields.body).toBe('<p>Soon.</p>');
    expect(site.redirects()).toHaveLength(before + 1);
    // Of the files only the one that was not there is asked for once more.
    expect(old.asked.filter((x) => x.url.includes('/uploads/') && !/\/2024\/03\/lost\.\w+$/.test(x.url))).toEqual([]);
    // Somebody wants the text of the old website after all.
    const over = await e.ok('import.wordpress', { source: { url: at }, step: 'articles', replace: [`${at}/guides/repairs/chain/`] });
    expect(over).toMatchObject({ updated: 1 });
    expect(site.entry(chain.id)).toMatchObject({ title: 'Clean a chain', fields: { body: '<p>New there too.</p>' } });
  });

  it('leaves out the articles that nobody wants here, until somebody says otherwise', async () => {
    const { e, at } = await start(), out = ['/guides/everything', '/guides/xe-đạp', '/stories/ride-2'], two = [108, `${at}/guides/xe-%C4%91%E1%BA%A1p/`], r = await moveIn(e, { url: at }, { skip: [...two, 'ride-2'] });
    const leftOut = async () => (await e.ok('import.check', { url: at })).nowhere.find((x: any) => x.kind === 'articles left out');
    expect(r.look).not.toHaveProperty('littleText');
    expect(r.articles).toMatchObject({ made: 22, leftOut: expect.arrayContaining(out) });
    expect(r.report).toMatchObject({ articles: { there: 26, here: 22, leftOut: 3, notHere: 1 }, notHere: [{ path: '/stories/secret', why: 'Only visitors with a password can read it.' }] });
    expect(out.filter((x) => articles(e).has(x))).toEqual([]);
    expect([...(await leftOut()).addresses].sort()).toEqual(out);
    // The next look still knows of it, and so does each other step.
    expect((await e.ok('import.wordpress', { source: { url: at } })).skip).toHaveLength(3);
    // Each by another of its names than the one with which it was left out.
    expect(await e.ok('import.wordpress', { source: { url: at }, step: 'articles', bring: [202] })).toMatchObject({ made: 1 });
    await e.ok('import.wordpress', { source: { url: at }, step: 'redirects' });
    // All that is left out stood in one folder, but other articles are there.
    expect(await leftOut()).toMatchObject({ n: 2, answer: expect.stringMatching(/\{"from":"\/guides\/[^*"]+","code":410\}/) });
    expect(await e.ok('import.wordpress', { source: { url: at }, step: 'articles', bring: ['xe-đạp'] })).toMatchObject({ made: 1, leftOut: ['/guides/everything'] });
    expect((await e.ok('import.wordpress', { source: { url: at }, bring: ['/guides/everything'] })).skip).toBeUndefined();
  });

  it('names the ways around a closed API, and signs in only at the old website', async () => {
    const { e, old, at } = await start({ closed: true });
    expect(await e.run('import.wordpress', { source: { url: at } })).toMatchObject({ ok: false, error: { code: 'import_closed', field: 'source.url', fix: expect.stringMatching(/Application passwords[\s\S]*media\.uploadChunk/) } });
    expect(await e.run('import.wordpress', { source: { url: at, user: 'mia', key: 'wrong' } })).toMatchObject({ ok: false, error: { code: 'import_refused' } });
    old.asked.length = 0;
    const look = await e.ok('import.wordpress', { source: { url: at, user: 'mia', key: 'let me in' } }), site = e.platform.site('demo')!;
    // With a key more is seen, but it does not come: drafts, and the accounts of those who wrote nothing.
    expect(look.found).toMatchObject({ articles: 26, authors: 2, 'article: draft': 1 });
    expect(JSON.stringify([look, e.platform.ports.instanceDb.all('SELECT args FROM journal')])).not.toMatch(/let me in|wrong/);
    const r = await moveIn(e, look.next.input.source);
    expect(r.articles).toMatchObject({ made: 25 });
    expect(site.entries('author').map((x) => x.title).sort()).toEqual(['Jon Berg', 'Mia Holt']);
    expect(old.asked.filter((x) => x.user && !/wp-json|rest_route/.test(x.url))).toEqual([]);
    expect(site.secret(`import:${new URL(at).host}`)).toBeUndefined();
    // With the key gone nobody gives the check the list of the articles, but the export file has it.
    const check = () => e.ok('import.check', { url: at, fresh: true });
    expect((await check()).notRead).toEqual({ answer: expect.stringMatching(/ Where http\S+\/wp-json\/ opens only with a key, .* import the export file of WordPress too before that/), list: [[`${at}/wp-json/`, 'does not give its articles']] });
    await moveIn(e, { file: (await e.ok('media.uploadChunk', { index: 0, data: gzipSync(old.xml()).toString('base64') })).upload });
    expect(await check()).not.toHaveProperty('notRead');
  });

  it('comes from the export file just as from the API, and no address of an author with it', async () => {
    const { e, old, at } = await start(), { e: api } = { e: await makeEnv({ privateFetch: true }) }, host = new URL(at).host;
    open.push(api);
    const { upload } = await e.ok('media.uploadChunk', { index: 0, data: gzipSync(old.xml()).toString('base64') }), r = await moveIn(e, { file: upload });
    await moveIn(api, { url: at });
    expect(r.look).toMatchObject({ website: { name: 'Slow Rides', language: 'en-GB', timezone: 'Europe/Berlin' }, found: { articles: 26, pages: 3, 'article: draft': 1 }, littleText: [{ id: 108 }], addresses: { list: '/journal', perPage: 6, category: '/topics/{slug}', tag: '/label/{slug}', author: '/author/{slug}' }, next: { input: { source: { file: host } } } });
    const plain = (x: Env) => [...articles(x)].map(([path, { title, date, updatedAt, fields, seo }]) => ({ path, title, date, updatedAt, fields, seo })).sort((a, b) => (a.path < b.path ? -1 : 1));
    expect(plain(e)).toEqual(plain(api));
    const names = (x: Env, type: string) => x.platform.site('demo')!.entries(type).map(({ title, path, fields }) => ({ title, path, fields }));
    for (const type of ['category', 'tag', 'author']) expect(names(e, type)).toEqual(names(api, type));
    expect([told(e, 'category'), told(api, 'category')]).toEqual([TOLD, TOLD]);
    // Only the file knows what an article was called before.
    expect(e.platform.site('demo')!.redirect('/guides/repairs/chain-care')).toMatchObject({ to: '/guides/repairs/chain/' });
    expect(await keptOf(e) + JSON.stringify(r)).not.toMatch(/[a-z]@example\.com|Kim Customer/);
    // The file is read once; its name stands for it after that.
    expect(await e.run('import.wordpress', { source: { file: upload } })).toMatchObject({ ok: false, error: { code: 'upload_not_found', fix: expect.stringContaining('example.com') } });
    expect(await e.ok('import.wordpress', { source: { file: host }, step: 'articles' })).toMatchObject({ made: 0, same: 25 });
  });

  it('reads an article of a page builder from its page where the file has only a copy of its words, and names it where its page does not show it', async () => {
    const copy = '<h2>What a trip costs</h2><p>Ten days on quiet roads, with a guide and a van for the bags.</p>\t\t\ta month€8950a month<p>Write to us before June, and bring your own helmet.</p>', box = (kind: string, inside: string) => `<div class="elementor-element elementor-widget elementor-widget-${kind}"><div class="elementor-widget-container">${inside}</div></div>`;
    const shown = `<div class="elementor elementor-300"><div class="elementor-element elementor-section">${box('heading', '<h2>What a trip costs</h2>')}${box('text-editor', '<p>Ten days on quiet roads, with a guide and a van for the bags.</p>')}${box('video', '<iframe src="https://www.youtube.com/embed/cdefghijklm"></iframe>')}${box('text-editor', '<p>Write to us before June, and bring your own helmet.</p>')}</div></div>`;
    const from = async (meta: Record<string, string>, { gone = false, html = copy } = {}) => {
      const { e, old, at } = await start(), path = '/guides/prices/', { answer } = old;
      old.posts.splice(0, old.posts.length, { id: 300, path, title: 'Prices', html, shown, author: 1, categories: ['guides'], seo: { title: 'What it costs' }, meta });
      if (gone) old.answer = (url, authorization) => (new URL(url).pathname === path ? { status: 404, headers: {}, body: '' } : answer(url, authorization));
      const r = await moveIn(e, { file: (await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(old.xml()).toString('base64') })).upload });
      return { body: [...articles(e).values()][0]!.fields.body, lost: (r.report.toFinish as { lost: { kind: string; what: string }[] }[]).flatMap((x) => x.lost), little: (r.look.littleText ?? []).length };
    };
    const whole = '<h2>What a trip costs</h2>\n<p>Ten days on quiet roads, with a guide and a van for the bags.</p>\n<div class="kz-media ratio-16x9"><iframe src="https://www.youtube-nocookie.com/embed/cdefghijklm" title="Prices" loading="lazy" allowfullscreen></iframe></div>\n<p>Write to us before June, and bring your own helmet.</p>';
    for (const [field, says] of [['_elementor_edit_mode', 'builder'], ['_fl_builder_enabled', '1'], ['_bricks_editor_mode', 'bricks'], ['tcb_editor_enabled', '1'], ['panels_data', 'a:3:{s:7:"widgets";a:2:{i:0;a:1:{s:4:"text";s:1:"x";}}s:5:"grids";a:0:{}}']] as const) expect(await from({ [field]: says }), field).toEqual({ body: whole, lost: [], little: 0 });
    // The copy does not say how much there is to read.
    const html = '<h2>What a trip costs</h2><form><input name="day"></form>';
    expect([await from({ _elementor_edit_mode: 'builder' }, { html }), (await from({}, { html })).little]).toEqual([{ body: whole, lost: [], little: 0 }, 1]);
    expect(await from({ _elementor_edit_mode: 'builder' }, { gone: true })).toMatchObject({ body: expect.stringContaining('€8950'), lost: [{ kind: 'page builder', what: expect.stringMatching(/^Elementor keeps the text elsewhere/) }] });
    // Somebody went back to the editor of WordPress: the text is the one that readers see.
    for (const meta of [{}, { _bricks_editor_mode: 'wordpress' }, { panels_data: 'a:3:{s:7:"widgets";a:0:{}s:5:"grids";a:0:{}}' }] as Record<string, string>[]) expect(await from(meta)).toMatchObject({ body: expect.stringContaining('€8950'), lost: [] });
  });

  it('finds an article under the names that it had before, which only a file says, also after the articles have come', async () => {
    const { e, old, at } = await start(), names = expect.stringMatching(/does not say which names the articles had before.*the export of WordPress.*old-blog\.php/);
    const former = async () => { const { formerNames, groups } = await e.ok('import.check', { url: at }); return [formerNames, groups['former addresses of articles']]; };
    expect((await moveIn(e, { url: at })).report.formerNames).toEqual(names);
    expect(await former()).toEqual([names, undefined]);
    await e.ok('entries.update', { id: articles(e).get('/guides/tires')!.id, title: 'Good tires' });
    // Somebody writes on over there: one article has got another name, one that was changed here another address.
    Object.assign(old.posts.find((p) => p.id === 103)!, { oldSlugs: ['light', 'ride-1', '7132', '2024'] });
    Object.assign(old.posts.find((p) => p.id === 102)!, { path: '/guides/wheels/', oldSlugs: ['tires'] });
    // One is here from an import that did not say yet what it was made for.
    await e.ok('redirects.set', { from: '/guides/repairs/chain-care', to: '/guides/repairs/chain/' });
    const { upload } = await e.ok('media.uploadChunk', { index: 0, data: gzipSync(old.xml()).toString('base64') }), r = await moveIn(e, { file: upload });
    expect(r.look.before).not.toContainEqual(names);
    // The file does not know that search engines are not to show a tag, and nothing else has changed.
    expect(r.blog).toMatchObject({ categories: { made: 0, same: 3 }, tags: { made: 0, same: 2 } });
    expect(told(e, 'tag')).toEqual({ winter: {}, 'mua-dong': { noindex: true } });
    expect(r.articles).toMatchObject({ made: 0, same: 24, changedThereToo: ['/guides/wheels'] });
    expect(r.report).not.toHaveProperty('formerNames');
    // Dated and bare too, and in the folder that the article has today.
    expect(await former()).toEqual([undefined, { redirect: 14 }]);
    await e.ok('pages.create', { slug: 'about', title: 'About' });
    await e.ok('publish');
    const leads = async (path: string) => (await e.get(path)).headers.get('location');
    for (const path of ['/guides/repairs/chain-care/', '/2024/01/chain-care/', '/chain-care/', '/stories/chain-care/feed/']) expect(await leads(path), path).toBe('/guides/repairs/chain/');
    for (const path of ['/stories/light/', '/2024/04/light/', '/light', '/7132/', '/2024/04/7132/', '/stories/2024/']) expect(await leads(path), path).toBe('/stories/lamp/');
    expect(await leads('/2024/')).toBe('/journal/');
    expect(await leads('/guides/wheels/')).toBe('/guides/tires/');
    // Another article has this name today.
    expect(await leads('/2024/04/ride-1/')).toBe('/stories/ride-1/');
    // What somebody has taken out comes with the next import, as the check says.
    for (const from of ['/guides/repairs/chain-care', '/2024/01']) await e.ok('redirects.delete', { from });
    const again = expect.stringMatching(/^Make import\.wordpress once more from the step "redirects"/);
    expect((await e.ok('import.check', { url: at })).nowhere).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'dates', answer: again }), expect.objectContaining({ kind: 'former addresses of articles', n: 3, answer: again })]));
    await e.ok('import.wordpress', { source: { file: new URL(at).host }, step: 'redirects' });
    expect(await former()).toEqual([undefined, { redirect: 14 }]);
    expect((await e.ok('import.check', { url: at })).groups.dates).not.toHaveProperty('missing');
    // The API does not know the names that are here by now.
    expect((await moveIn(e, { url: at })).look.before).not.toContainEqual(names);
    expect((await former())[0]).toBeUndefined();
  });

  it('reads what a category tells search engines from its page where the API does not say it, and clears nothing of which nobody says anything', async () => {
    const { e, old, at } = await start(), answer = old.answer, heads = /\/(?:categories|tags)\?include=/, fails = (what: RegExp, status = 500) => { old.answer = (url, key) => (what.test(url) ? { status, headers: {}, body: '' } : answer(url, key)); };
    const bring = async () => { const { blog } = await moveIn(e, { url: at }); return [blog.categories, told(e, 'category')]; };
    fails(heads);
    expect(await bring()).toEqual([{ made: 3 }, TOLD]);
    fails(new RegExp(`${heads.source}|/topics/`));
    expect(await bring()).toEqual([{ made: 0, same: 3 }, TOLD]);
    // After the move the new website stands at these addresses.
    old.answer = (url, key) => (/\/topics\//.test(url) ? { status: 200, headers: {}, body: '<title>Bikes | Another name</title><script src="/_kz/site.js"></script>' } : heads.test(url) ? { status: 500, headers: {}, body: '' } : answer(url, key));
    expect(await bring()).toEqual([{ made: 0, same: 3 }, TOLD]);
    // Somebody has taken a title away there.
    old.answer = (url, key) => { const r = answer(url, key); return { ...r, body: typeof r.body === 'string' ? r.body.replaceAll('Repair your bike yourself &#8211; Slow Rides', 'Repairs &amp; care Archives | Slow Rides') : r.body }; };
    expect(await bring()).toEqual([{ made: 0, same: 2, updated: 1 }, { ...TOLD, repairs: { description: TOLD.repairs.description } }]);
  });

  it('takes the title that a plugin makes for every category for nobody\'s own', () => {
    const of = (title: string, name = 'News') => ownTermTitle(title, name, { name: 'Example' });
    for (const x of ['News', 'News | Example', 'News Archives - Example', 'News Archive - Example', 'Archives des News - Example', 'News-arkiv - Example', 'Arquivos News - Example', 'Архивы News - Example', 'Lưu trữ News - Example', 'News アーカイブ - Example', 'News归档 - Example']) expect(of(x), x).toBeUndefined();
    for (const x of ['News from the road - Example', 'The archives of our news | Example', 'All news']) expect(of(x), x).toBe(x);
    expect(of('Archiv - Example', 'Archiv')).toBeUndefined();
  });

  it('puts a former name where the present one stands in an address', () => {
    const at = (path: string, slug = 'first-steps', root = '') => formerPaths({ entry: '', mark: '', sum: '', paths: ['/older', path], formerSlugs: ['begin'], slug }, root);
    expect(at('/news/first-steps')).toEqual(['/news/begin']);
    expect(at('/2019/01/first-steps.html')).toEqual(['/2019/01/begin.html', '/begin']);
    expect(at('/blog/12-first-steps', undefined, '/blog')).toEqual(['/blog/12-begin', '/blog/begin']);
    expect(at('/archives/123')).toEqual(['/archives/begin']);
    expect(at('/ガイド/$&', '$&')).toEqual(['/ガイド/begin']);
    // Unless one of these is what an article is called today, also in letters that its slug has not and before ".html".
    expect([...articlesByName([{ type: 'article', id: 'guide', slug: 'guide', path: '/2019/02/ガイド.html' }] as never).keys()]).toEqual(['guide', 'ガイド.html', 'ガイド']);
    // The feed of the month, and not the article.
    expect(formerPaths({ entry: '', mark: '', sum: '', paths: ['/2019/01/first-steps'], formerSlugs: ['feed', 'begin', 'amp'], slug: 'first-steps' }, '')).toEqual(['/2019/01/begin']);
  });

  it('takes of a JSON file what it needs and no account of somebody who wrote nothing, and says when a piece is missing or broken', async () => {
    const { e, old, at } = await start(), ask = (path: string) => JSON.parse(String(old.answer(`${at}/wp-json/${path}?per_page=100`, `Basic ${btoa('mia:let me in')}`).body));
    const lists = ['users', 'categories', 'tags', 'pages', 'posts', 'media'].flatMap((list) => ask(`wp/v2/${list}`).map((x: { id: number }) => ({ [list]: [{ ...x, meta: { shop_phone: '555 0100' }, ...(x.id === 101 ? { old_slugs: ['chain-care', 'chain__trashed'] } : {}) }] })));
    const lines = [{ index: { ...ask(''), timezone_string: '+01:00', ends: true } }, { other: { product: 2, custom_css: 1 }, comments: 7 }, ...lists, { end: true }].map((x) => JSON.stringify(x));
    const read = async (file: string[]): Promise<object> => ({ source: { file: (await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(file.join('\n')).toString('base64') })).upload } });
    // A plugin of the old server said something between two pieces.
    const { source } = await read([...lines.slice(0, 3), '[01-Jan-2024 06:00:00 UTC] PHP Warning:  Undefined variable $x', '', ...lines.slice(3)]) as { source: object }, r = await moveIn(e, source);
    expect(r.look.found).toEqual({ articles: 26, pages: 3, categories: 3, tags: 2, authors: 2, pictures: 3, comments: 7, product: 2 });
    expect(r.look).toMatchObject({ website: { timezone: 'Europe/Berlin' }, before: expect.arrayContaining([expect.stringContaining('One line of the file is no JSON and was left out: "[01-Jan-2024')]) });
    expect(r.articles).toMatchObject({ made: 25, pictures: { stored: 62 } });
    expect(e.platform.site('demo')!.entries('author').map((x) => x.title).sort()).toEqual(['Jon Berg', 'Mia Holt']);
    expect([told(e, 'category'), told(e, 'tag')]).toEqual([TOLD, { winter: {}, 'mua-dong': { noindex: true } }]);
    expect(e.platform.site('demo')!.redirects().filter((x) => x.to === '/guides/repairs/chain/').map((x) => x.from).sort()).toEqual(['/?p=101', '/guides/repairs/chain-care']);
    expect(await keptOf(e)).not.toMatch(/Kim Customer|555 0100/);
    for (const [file, why] of [[[...lines.slice(0, 30), lines[30]!.slice(0, 200)], 'cut off or broken in the line that begins with {"'], [lines.slice(0, -1), 'cut off: its last line is missing']] as const)
      expect(await e.run('import.wordpress', await read([...file]))).toMatchObject({ ok: false, error: { code: 'unsupported_file', message: expect.stringContaining(why) } });
    // What was read before a broken file is still there, and nothing of the broken one.
    expect(await e.ok('import.wordpress', { source: { file: new URL(at).host }, step: 'articles' })).toMatchObject({ made: 0, same: 25 });
    expect(new Set((await e.platform.ports.blob.list('sites/demo/imports/')).flatMap((k) => /\/read\/([^/]+)/.exec(k)?.[1] ?? [])).size).toBe(1);
  });

  it('says what came in place of what, and nothing where the text names the very file that came', async () => {
    const { e, at } = await start(), site = e.platform.site('demo')!, up = `${at}/wp-content/uploads/2024/03`, day = '2024-02-01T10:00:00';
    const post = (id: number, name: string) => ({ id, slug: name, link: `${at}/${name}/`, date: day, date_gmt: day, modified_gmt: day, title: { rendered: name }, content: { rendered: `<p>Far away.</p><img class="wp-image-${id}" src="${up}/${name}${id === 8 ? '-300x200.png' : '.webp'}">` } });
    // Of both the old library names a file that is gone: the road is there in the other format, as its article shows it, and the bridge only small.
    const old = { index: { home: at, name: 'Roads', language: 'en' }, posts: [post(7, 'road'), post(8, 'bridge')], media: [7, 8].map((id) => ({ id, source_url: `${up}/${id === 8 ? 'bridge' : 'road'}.png`, alt_text: '' })) };
    const { upload } = await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(JSON.stringify(old)).toString('base64') }), { report } = await moveIn(e, { file: upload });
    expect(site.mediaList().map((x) => x.path).sort()).toEqual(['2024/03/bridge-300x200.png', '2024/03/road.webp']);
    expect(report).toMatchObject({ left: { 'file under another name': 1 }, toFinish: [{ path: '/bridge', took: [[`${up}/bridge.png`, `${up}/bridge-300x200.png`]] }] });
    // An import that ran before may have kept the same address twice.
    const kept = `import:${new URL(at).host}:article:8`;
    site.setMeta(kept, JSON.stringify({ ...JSON.parse(site.meta(kept)!), took: [[`${up}/bridge-300x200.png`, `${up}/bridge-300x200.png`]] }));
    expect(await e.ok('import.wordpress', { source: { file: new URL(at).host }, step: 'report' })).toMatchObject({ left: {}, toFinish: [] });
  });

  it('gives an article or a category whose address this server needs itself another one, and names both', async () => {
    const { e, at } = await start(), post = (id: number, path: string, text = 'We rode home.') => ({ id, slug: path.split('/').at(-2), link: at + path, date: `2024-01-${String(1 + (id % 28)).padStart(2, '0')}T12:00:00`, title: { rendered: `Ride ${id}` }, content: { rendered: `<p>${text}</p>` } });
    const others = Array.from({ length: 40 }, (_, i) => post(100 + i, `/ride-${i}/`)), links = `<a href="${at}/admin/tips/">Tips</a> and <a href="${at}/api/clients/">clients</a>`;
    const r = await moveIn(e, await json(e, at, { categories: [{ id: 5, slug: 'admin', name: 'Admin', link: `${at}/admin/` }], posts: [post(1, '/api/clients/'), { ...post(2, '/admin/tips/'), categories: [5] }, post(3, '/mcp/'), post(4, '/media/story/', links), post(6, '/api/'), { ...post(1201, '/admin/1201/'), slug: 'oil' }, ...others] }));
    expect(r.articles).toMatchObject({ progress: '46 of 46', made: 46 });
    const [clients, ...rest] = [{ path: '/api/clients', now: '/clients', leadsOn: true }, { path: '/admin/tips', now: '/tips', leadsOn: false }, { path: '/mcp', now: '/blog/mcp', leadsOn: false }, { path: '/admin', now: '/blog/category/admin', leadsOn: false }, { path: '/api', now: '/blog/api', leadsOn: false }, { path: '/admin/1201', now: '/oil', leadsOn: false }];
    expect(r.report.moved).toEqual(expect.arrayContaining([clients, ...rest]));
    expect(r.report.moved).toHaveLength(6);
    expect(articles(e).get('/media/story')!.fields.body).toBe('<p><a href="/tips">Tips</a> and <a href="/api/clients">clients</a></p>');
    await e.ok('publish');
    expect(await Promise.all(['/media/story/', '/api/clients/?a=1', '/api/clients/feed/', '/tips/'].map(async (path) => { const x = await e.get(path); return [x.status, x.headers.get('location')]; }))).toEqual([[200, null], [301, '/clients/?a=1'], [301, '/clients/'], [200, null]]);
    // Nobody can do more about those, so they are no work that is left.
    const check = await e.ok('import.check', { url: at });
    expect(check).toMatchObject({ groups: { articles: { same: 41, notKept: 4 }, categories: { notKept: 1 } }, notKept: { n: 5 } });
    expect(JSON.stringify(check.nowhere)).not.toMatch(/\/(?:admin|api|mcp)\b/i);
    expect(check.notKept.addresses).toEqual(expect.arrayContaining(rest.map(({ path, now }) => ({ path, now }))));
  });

  it('gives each of two its own address whose names are one in Latin letters, whichever comes first', async () => {
    const { e, at } = await start(), site = e.platform.site('demo')!, there = (path: string) => `${at}/${encodeURI(path)}/`;
    const term = (kind: string) => (slug: string, i: number) => ({ id: i + 1, slug: encodeURI(slug).toLowerCase(), name: slug.toUpperCase(), link: there(`${kind}/${slug}`) });
    const categories = ['web制作', 'web'].map(term('category')), tags = ['seo対策', 'seo', 'google', 'googleアナリティクス'].map(term('tag'));
    const post = (slug: string, i: number) => ({ id: i + 1, slug: encodeURI(slug).toLowerCase(), link: there(slug), date: `2024-01-0${i + 1}T12:00:00`, title: { rendered: `About ${slug}` }, content: { rendered: '<p>x</p>' }, categories: [1, 2], tags: [1, 2, 3, 4] });
    const names = ['seoとは', 'seo', 'wordpress', 'wordpressテーマの選び方', 'smør', 'brød', 'smor', 'brod', 'honey'], posts = names.map(post), bring = async (some: object[]) => moveIn(e, await json(e, at, { categories, tags, posts: some }));
    const slugs = (type: string) => Object.fromEntries(site.entries(type).map((x) => [(x.path ?? x.slug).split('/').pop(), x.slug]));
    const refused = (r: Record<string, any>) => Object.values(r).flatMap((x) => x.refused ?? []);
    const first = await bring(posts.slice(0, 6));
    expect([first.blog, first.articles, refused(first)]).toMatchObject([{ categories: { made: 2 }, tags: { made: 4 } }, { made: 6 }, []]);
    expect(slugs('category')).toEqual({ web制作: 'web-2', web: 'web' });
    expect(slugs('tag')).toEqual({ seo対策: 'seo-2', seo: 'seo', google: 'google', googleアナリティクス: 'google-2' });
    // What somebody has written or changed here keeps its slug. One of the others has another title over there.
    await e.ok('entries.create', { type: 'article', title: 'By hand', slug: 'honey', path: '/kitchen/jam', fields: { body: '<p>x</p>' } });
    await e.ok('entries.update', { id: articles(e).get('/brød')!.id, title: 'Bread' });
    const second = await bring([...posts.slice(1), { ...posts[0]!, title: { rendered: 'What SEO is' } }]);
    expect([second.blog, second.articles, refused(second)]).toMatchObject([{ categories: { same: 2 }, tags: { same: 4 } }, { made: 3, updated: 1, same: 4, changedHere: ['/brød'] }, []]);
    expect(slugs('article')).toEqual({ seoとは: 'seo-2', seo: 'seo', wordpress: 'wordpress', wordpressテーマの選び方: 'wordpress-2', smør: 'smor-2', smor: 'smor', brød: 'brod', brod: 'brod-2', jam: 'honey', honey: 'honey-2' });
    expect((await bring(posts)).articles).toMatchObject({ made: 0, updated: 1, same: 7 });
    await e.ok('publish');
    for (const x of names) expect(await (await e.get(encodeURI(`/${x}/`))).text(), x).toContain(x === 'brød' ? '<h1>Bread</h1>' : `<h1>About ${x}</h1>`);
    for (const x of ['category/web', 'category/web制作', 'tag/seo', 'tag/seo対策', 'tag/google']) expect(await (await e.get(encodeURI(`/${x}/`))).text(), x).toContain(`<h1>${x.split('/')[1]!.toUpperCase()}</h1>`);
    expect(await e.ok('import.check', { url: at })).toMatchObject({ groups: { articles: { same: 9 }, categories: { same: 2 }, tags: { same: 4 } } });
  });

  it('takes no longer for an article the more of them are here', async () => {
    const { e, at } = await start(), post = (i: number) => ({ id: i, slug: `day-${i}`, link: `${at}/day-${i}/`, date: '2024-01-01T12:00:00', title: { rendered: `Day ${i}` }, content: { rendered: '<p>x</p>' } });
    /** So often the settings of the website are read for each article that is written again. */
    const each = async (n: number) => {
      const bring = async (more: object) => moveIn(e, await json(e, at, { posts: Array.from({ length: n }, (_, i) => ({ ...post(i + 1), ...more })) }));
      await bring({});
      const read = vi.spyOn(Site.prototype, 'settings'), { articles } = await bring({ content: { rendered: `<p>${n}</p>` } }), times = read.mock.calls.length;
      read.mockRestore();
      expect(articles).toMatchObject({ updated: n });
      return times / n;
    };
    const few = await each(10);
    expect(await each(60)).toBeLessThanOrEqual(few);
  });

  it('comes also where all articles stand below an address of this server', async () => {
    const { e, at } = await start(), r = await moveIn(e, await json(e, at, { posts: [1, 2, 3].map((id) => ({ id, slug: `part-${id}`, link: `${at}/api/part-${id}/`, date: `2024-01-0${id}T12:00:00`, title: { rendered: `Part ${id}` }, content: { rendered: '<p>x</p>' } })) }));
    expect(r.articles).toMatchObject({ made: 3 });
    expect(r.report.moved).toContainEqual({ path: '/api/part-1', now: '/blog/part-1', leadsOn: true });
  });

  it('says when a day is written otherwise there, and names the call that keeps it', async () => {
    const { e, at } = await start(), look = async (): Promise<string[]> => (await e.ok('import.wordpress', { source: { url: at } })).before, [line] = await look();
    await e.ok('site.update', JSON.parse(/site\.update (\{.*?\}+)(?=[ ,.])/.exec(line!)![1]!));
    expect((await look()).join()).not.toContain('29 April 2023');
    await moveIn(e, { url: at });
    await e.ok('publish', { force: true });
    expect(await (await e.get('/stories/lamp/')).text()).toContain('1 April 2024');
  });

  it('names the calls that make this website ready for a blog in another language, and runs to its end after them and after others', async () => {
    const post = (at: string) => ({ id: 1, slug: 'yuki', link: `${at}/yuki/`, date: '2024-01-01T12:00:00', title: { rendered: '雪' }, content: { rendered: '<p>雪が降る。</p>' } });
    // As told: what is here is in that language from then on. With the old language beside it, the home page translated, made alone, or not there; and where that language had a page.
    const both = { patch: { locales: ['ja', 'en'], defaultLocale: 'ja' } }, home = { id: 'home', locale: 'ja' };
    const ways: [first: ((e: Env) => Promise<unknown>) | undefined, way: (e: Env, told: (cmd: string) => any) => Promise<unknown>, homes: string[]][] = [
      [undefined, async (e, told) => e.ok('site.update', told('site.update')), ['ja home']],
      [undefined, async (e) => { await e.ok('site.update', both); await e.ok('pages.translate', home); }, ['en home', 'ja home']],
      [undefined, async (e) => { await e.ok('site.update', both); await e.ok('pages.create', { slug: '', title: 'ホーム' }); }, ['en home', 'ja home-2']],
      [undefined, async (e) => e.ok('site.update', both), ['en home', 'ja home']],
      [async (e) => { await e.ok('site.update', { patch: { locales: ['en', 'ja'] } }); await e.ok('pages.create', { slug: 'about', title: '概要', locale: 'ja' }); },
        async (e, told) => { await e.ok('site.update', told('site.update')); await e.ok('pages.translate', told('pages.translate')); }, ['en home', 'ja home']],
    ];
    for (const [i, [first, way, homes]] of ways.entries()) {
      const { e, at } = await start();
      await first?.(e);
      const source = await json(e, at, { index: { home: at, name: '雪の話', language: 'ja' }, posts: [post(at)] }), { before } = await e.ok('import.wordpress', { source, list: '/' });
      expect(before[0]).toContain('written in "ja"');
      const told = (cmd: string) => JSON.parse(new RegExp(`${cmd.replace('.', '\\.')} (\\{.*?\\}+)(?=[ ,.])`).exec(before[0])![1]!);
      expect((await e.run('import.wordpress', { source: { file: new URL(at).host }, step: 'blog' })).error, String(i)).toMatchObject({ code: 'import_language', fix: expect.stringContaining(first ? 'pages.translate {"id":"home","locale":"ja"}' : 'what is marked "en" here, like the home page, is "ja" from then on') });
      await way(e, told);
      expect(await moveIn(e, { file: new URL(at).host }, { list: '/' }), String(i)).toMatchObject({ articles: { made: 1 }, report: {} });
      await e.ok('publish');
      expect(await (await e.get('/')).text(), String(i)).toContain('href="/yuki/"');
      // Each language has one page at the address of the list, and they know each other unless somebody has made one of them alone.
      expect([i, ...e.platform.site('demo')!.pages().filter((p) => !p.slug).map((p) => `${p.locale} ${p.group}`)]).toEqual([i, ...homes]);
    }
  });

  it('says with which calls an old page comes here, also one whose address no page can have', async () => {
    const { e, old, at } = await start(), answer = old.answer, paths = ['/about', '/会社概要', '/about_us', '/prices.html', '/about/team'], link = (x: string) => `${at}${encodeURI(x)}/`;
    old.answer = (url, key) => (paths.some((x) => url === link(x)) ? { status: 200, headers: {}, body: '<p>Here.</p>' } : answer(url, key));
    const post = { id: 1, slug: 'ride', link: link('/ride'), date: '2024-01-01T12:00:00', title: { rendered: 'Ride' }, content: { rendered: `<p>${paths.map((x) => `<a href="${link(x)}">there</a>`).join(' ')}</p>` } };
    const r = await moveIn(e, await json(e, at, { posts: [post], pages: paths.map((x, i) => ({ id: 50 + i, link: link(x), title: { rendered: x } })) }));
    expect(r.look.stays[0]).toBe('5 pages: make those that are still needed (pagesThere), with the same addresses; a page has only a to z, digits and hyphens in its address, so one like /会社概要 gets another, with a redirect from the old one.');
    const both = ['pages.create {"slug":"about","title":"…"}', 'pages.create {"slug":"its-name","title":"…"}, redirects.set {"from":"/会社概要","to":"/its-name"}'];
    for (const x of both) expect(r.links.hint).toContain(x);
    // The calls as they stand there, until no page is left. The one below another is made with it.
    const left = async () => (await e.ok('import.check', { url: at })).nowhere?.find((x: any) => x.kind === 'pages') as { answer: string; addresses: string[] } | undefined;
    for (const x of both) expect((await left())!.answer).toContain(x);
    await e.ok('pages.create', { id: 'about', slug: 'about', title: 'About' });
    await e.ok('pages.create', { slug: 'team', title: 'Team', parent: 'about' });
    for (let n = 0; n < 5; n++) for (const [, cmd, input] of ((await left())?.answer ?? '').matchAll(/(pages\.create|redirects\.set) (\{[^}]*\})/g)) if (!/"to":"\/…"|:410/.test(input!)) await e.ok(cmd!, JSON.parse(input!));
    expect(await left()).toBe(undefined);
    // On the day of the move the import runs once more: then the short addresses of these pages lead on too.
    await moveIn(e, { file: new URL(at).host });
    await e.ok('publish');
    const leads = async (x: string) => (await e.get(x)).headers.get('location');
    expect(await Promise.all(paths.map((x) => leads(encodeURI(`${x}/`))))).toEqual([null, '/its-name/', '/about-us/', '/prices/', null]);
    expect(await Promise.all(paths.map((_, i) => leads(`/?page_id=${50 + i}`)))).toEqual(['/about/', '/its-name/', '/about-us/', '/prices/', '/about/team/']);
  });

  it('leads the short address of an old page wherever its own address leads: to another website, with a whole folder, to nothing any more', async () => {
    const { e, at } = await start(), pages = ['/contact', '/courses/autumn', '/shop', '/cart', '/unknown'];
    const post = { id: 1, slug: 'ride', link: `${at}/ride/`, date: '2024-01-01T12:00:00', title: { rendered: 'Ride' }, content: { rendered: '<p>x</p>' } };
    await moveIn(e, await json(e, at, { posts: [post], pages: pages.map((x, i) => ({ id: 50 + i, link: `${at}${x}/`, title: { rendered: x } })) }));
    for (const r of [{ from: '/contact', to: '/ride/' }, { from: '/courses/*', to: '/ride/' }, { from: '/shop', to: 'https://shop.example.com/all?sort=new' }, { from: '/cart', code: 410 }]) await e.ok('redirects.set', r);
    await moveIn(e, { file: new URL(at).host });
    await e.ok('publish');
    const leads = async (x: string) => { const r = await e.get(x); return [r.status, r.headers.get('location')]; };
    for (const name of ['page_id', 'p']) expect(await Promise.all(pages.map((_, i) => leads(`/?${name}=${50 + i}`))), name).toEqual([[301, '/ride/'], [301, '/ride/'], [301, 'https://shop.example.com/all?sort=new'], [410, null], [301, '/unknown/']]);
    // As the list shows it, so that whoever leads the page to another one later has led both.
    expect((await e.ok('redirects.list')).redirects.filter((r: any) => /page_id/.test(r.from)).map((r: any) => [r.from, r.to])).toEqual([['/?page_id=50', '/contact/'], ['/?page_id=51', '/courses/autumn/'], ['/?page_id=52', '/shop/'], ['/?page_id=53', '/cart/'], ['/?page_id=54', '/unknown/']]);
    await e.ok('redirects.set', { from: '/unknown', to: '/ride' });
    await e.ok('publish');
    expect(await leads('/?page_id=54')).toEqual([301, '/ride/']);
  });

  it('leads to the feed from the page that lists the articles, also where they stand right below the domain', async () => {
    const { e, at } = await start(), posts = [1, 2, 3].map((id) => ({ id, slug: `ride-${id}`, link: `${at}/ride-${id}/`, date: `2019-01-0${id}T12:00:00`, title: { rendered: `Ride ${id}` }, content: { rendered: '<p>x</p>' } }));
    await moveIn(e, await json(e, at, { posts }), { list: '/journal' });
    await e.ok('publish');
    for (const x of ['/feed/', '/journal/feed/', '/journal/feed/atom/']) expect((await e.get(x)).headers.get('location'), x).toBe('/feed.xml');
    expect((await e.get('/feed.xml')).status).toBe(200);
  });

  it('leads the short addresses on of a blog that stood in a folder', async () => {
    const { e, at } = await start(), home = `${at}/blog`, link = (id: number) => `<a href="${home}/?p=${id}">${id}</a>`;
    const posts = [1, 2, 3].map((id) => ({ id, slug: `ride-${id}`, link: `${home}/2019/01/ride-${id}/`, date: `2019-01-0${id}T12:00:00`, categories: [5], title: { rendered: `Ride ${id}` }, content: { rendered: `<p>${link(2)} ${link(99)}</p>` } }));
    await moveIn(e, await json(e, home, { categories: [{ id: 5, slug: 'trips', name: 'Trips', link: `${home}/category/trips/` }], posts }));
    expect(articles(e).get('/blog/2019/01/ride-1')!.fields.body).toBe('<p><a href="/blog/2019/01/ride-2">2</a> 99</p>');
    await e.ok('publish', { force: true });
    for (const [from, to] of [['/blog/?p=1', '/blog/2019/01/ride-1/'], ['/blog/?cat=5', '/blog/category/trips/']]) expect((await e.get(from!)).headers.get('location')).toBe(to);
    expect((await e.ok('import.check', { url: home })).groups['short addresses']).toEqual({ redirect: 4 });
  });

  it('leads an address on that the old website led on by itself, once a link has shown it and its target is here', async () => {
    const { e, old, at } = await start(), answer = old.answer, site = e.platform.site('demo')!;
    // By a plugin or its .htaccess, which no list names. What it does not find it leads home.
    const led: Record<string, string> = { '/offer/': '/ride-2/', '/prices.html': '/ride-1/', '/who/': '/team/', '/lost/': '/', '/shop.php?id=3': '/ride-1/', '/start/': '/journal/' };
    old.answer = (url, key) => { const path = url.slice(at.length), to = led[path]; return to ? { status: 301, headers: { location: at + to }, body: '' } : /^\/(?:ride-\d|team|journal)\/$/.test(path) ? { status: 200, headers: {}, body: '<p>Here.</p>' } : answer(url, key); };
    const posts = [1, 2].map((id) => ({ id, slug: `ride-${id}`, link: `${at}/ride-${id}/`, date: `2024-01-0${id}T12:00:00`, title: { rendered: `Ride ${id}` }, content: { rendered: `<p>${Object.keys(led).map((x) => `<a href="${at}${x}">${x}</a>`).join(' ')}</p>` } }));
    await e.ok('redirects.set', { from: '/start', to: '/ride-1' });
    const links = async (r: any) => r.links?.redirects ?? (await e.ok('import.wordpress', { source: { file: new URL(at).host }, step: 'links' })).redirects;
    expect(await links(await moveIn(e, await json(e, at, { posts })))).toEqual({ made: 2, some: [{ from: '/offer', to: '/ride-2/', code: 301 }, { from: '/prices.html', to: '/ride-1/', code: 301 }] });
    // Somebody makes the page that one of them led to.
    await e.ok('pages.create', { slug: 'team', title: 'Team' });
    expect(await links({})).toEqual({ made: 1, some: [{ from: '/who', to: '/team/', code: 301 }] });
    expect(await links({})).toBeUndefined();
    expect(['/lost', '/shop.php', '/start'].map((x) => site.redirect(x)?.to)).toEqual([undefined, undefined, '/ride-1']);
    await e.ok('publish', { force: true });
    expect(await Promise.all(['/offer/?a=1', '/prices.html', '/who/'].map(async (x) => (await e.get(x)).headers.get('location')))).toEqual(['/ride-2/?a=1', '/ride-1/', '/team/']);
  });

  it('leaves an article from an evening in America on its day, also when it changes there', async () => {
    const { e, at } = await start(), site = e.platform.site('demo')!;
    const post = (id: number, date: string, date_gmt: string, modified_gmt: string, text = 'We rode home.') => ({ id, slug: `evening-${id}`, link: `${at}/evening-${id}/`, date, date_gmt, modified_gmt, title: { rendered: `Evening ${id}` }, content: { rendered: `<p>${text}</p>` } });
    const read = async (...posts: object[]) => moveIn(e, await json(e, at, { posts }));
    const shown = async (id: number) => { await e.ok('publish', {}); return (await (await e.get(`/evening-${id}/`)).text()).replace(/<[^>]*>/g, ' '); };
    // The first one is older than the time zone of the blog, and of the last one only the day is known.
    const others = [post(1, '2023-12-01T10:00:00', '2023-12-01T10:00:00', '2023-12-01T10:00:00'), post(3, '2024-07-04T21:00:00', '2024-07-05T02:00:00', '2024-07-05T02:00:00'), post(4, '2019-05-06T22:00:00', '0000-00-00T00:00:00', '0000-00-00T00:00:00')];
    expect((await read(post(2, '2024-02-01T20:30:00', '2024-02-02T02:30:00', '2024-02-02T03:00:00'), ...others)).look.website.timezone).toBe('America/Chicago');
    expect(site.entries('article').map((x) => [x.slug, x.date, x.updatedAt, x.textAt]).sort()).toEqual([
      ['evening-1', '2023-12-01T10:00:00+00:00', '2023-12-01T10:00:00.000Z', undefined], ['evening-2', '2024-02-01T20:30:00-06:00', '2024-02-02T03:00:00.000Z', undefined],
      ['evening-3', '2024-07-04T21:00:00-05:00', '2024-07-05T02:00:00.000Z', undefined], ['evening-4', '2019-05-06', '2019-05-06T05:00:00.000Z', undefined],
    ]);
    expect(await shown(2)).toMatch(/February 1, 2024(?![\s\S]*Updated)/);
    expect((await read(post(2, '2024-02-01T20:30:00', '2024-02-02T02:30:00', '2024-02-04T03:00:00', 'We rode home in the snow.'), ...others)).articles).toMatchObject({ updated: 1, same: 3 });
    expect(await shown(2)).toMatch(/February 1, 2024[\s\S]*Updated February 3, 2024/);
  });

  it('names the one command for a website that began in another language than the blog, and after it the blog moves in', async () => {
    const { e, at } = await start(), site = e.platform.site('demo')!;
    // The setup page took the time zone of whoever sat at the computer. That of the blog is known.
    site.setMeta('timezone_of_browser', 'Europe/Paris');
    await e.ok('site.update', { patch: { timezone: 'Europe/Paris' } });
    const post = { id: 1, slug: 'xin-chao', link: `${at}/xin-chao/`, date: '2024-02-01T23:30:00', date_gmt: '2024-02-01T16:30:00', modified_gmt: '2024-02-01T16:30:00', title: { rendered: 'Xin chào' }, content: { rendered: '<p>Chào các bạn.</p>' } };
    const { upload } = await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(JSON.stringify({ index: { home: at, name: 'Tiệm', language: 'vi', timezone_string: 'Asia/Ho_Chi_Minh' }, posts: [post] })).toString('base64') });
    const look = await e.ok('import.wordpress', { source: { file: upload } }), { source } = look.next.input, { error } = await e.run('import.wordpress', { source, step: 'blog' });
    expect(error).toMatchObject({ code: 'import_language', field: 'source' });
    expect(look.before.join('\n')).toContain(error.fix);
    await e.ok('site.update', JSON.parse(/site\.update (\{.*\})/.exec(error.fix)![1]!));
    expect((await moveIn(e, source, { step: 'blog' })).articles).toMatchObject({ made: 1 });
    expect(site.settings()).toMatchObject({ locales: ['vi'], timezone: 'Asia/Ho_Chi_Minh' });
    expect((await e.ok('validate')).errors).toEqual([]);
    await e.ok('publish', {});
    for (const path of ['/', '/xin-chao/']) expect((await e.get(path)).status, path).toBe(200);
  });

  it('takes no day of change on which many articles changed at once, and leaves an article the one that it has here', async () => {
    const { e, at } = await start(), site = e.platform.site('demo')!, days = () => Object.fromEntries(site.entries('article').map((x) => [x.slug, (x.textAt ?? x.updatedAt).slice(0, 10)]));
    const read = async (changed: (id: number) => string) => {
      const posts = Array.from({ length: 12 }, (_, i) => i + 1).map((id) => ({ id, slug: `a${id}`, link: `${at}/a${id}/`, date: '2019-05-01T10:00:00', date_gmt: '2019-05-01T10:00:00', modified_gmt: `${changed(id)}T04:00:00`, title: { rendered: `A ${id}` }, content: { rendered: '<p>We ride.</p>' } }));
      const { upload } = await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(JSON.stringify({ index: { home: at, name: 'Rides', language: 'en-GB' }, posts })).toString('base64') });
      return (await moveIn(e, { file: upload })).report.notes;
    };
    expect(await read((id) => (id > 2 ? '2022-03-01' : '2021-06-07'))).toEqual([expect.stringContaining('on 2022-03-01.')]);
    const known = { ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`a${i + 1}`, '2019-05-01'])), a1: '2021-06-07', a2: '2021-06-07' };
    expect(days()).toEqual(known);
    // A plugin of the old website touches them all before the last run.
    expect(await read(() => '2024-08-09')).toEqual([expect.stringContaining('on 2024-08-09.')]);
    expect(days()).toEqual(known);
  });
  it('a day is of many articles from ten on, when they are one in ten of all', () => {
    const some = (n: number, changed: string, date = '2019-05-01') => Array.from({ length: n }, () => ({ date, changed: `${changed}T04:00:00Z` }));
    expect(crowdedDays([...some(10, '2022-03-01'), ...some(9, '2022-03-02'), ...some(80, '2019-05-01')])).toEqual(['2022-03-01']);
    expect(crowdedDays([...some(10, '2022-03-01'), ...some(91, '2019-05-01')])).toEqual([]);
    // Written on that day, all of them.
    expect(crowdedDays(some(30, '2022-03-01', '2022-03-01'))).toEqual([]);
  });

  it('brings the picture itself where a text shows a copy of another kind, one word for category and tag, and titles in place of old addresses', async () => {
    const { e, old, at } = await start(), site = e.platform.site('demo')!, up = `${at}/wp-content/uploads/2024/05`;
    const post = (id: number, slug: string, title: string, html: string, categories: number[], tags: number[]) => ({ id, slug, link: `${at}/${slug}/`, date: `2024-05-0${id}T12:00:00`, title: { rendered: title }, content: { rendered: html }, categories, tags, ...(id === 1 ? { featured_media: 50 } : {}) });
    const seas = [50, 51].map((id) => `<a href="${up}/sea.${id === 50 ? 'png' : 'jpg'}"><img class="wp-image-${id}" src="${up}/sea.webp" alt="Sea ${id}"></a>`), first = post(1, 'by-the-sea', 'By the sea & back', `${seas.join('')}<p>We swam.</p><p>${seas[1]}</p>`, [1], [21, 22]);
    const posts = [first, post(2, 'packing', 'What to pack', `<p>For <a href="${at}/2024/05/by-the-sea/"><strong>${at}/2024/05/by-the-sea/</strong></a> see <a href="${at}/?s=wet+road">wet roads</a> or <a href="${at}/">${at}</a>, not <a href="${at}/by-the-sea/">${at}/nowhere/</a>.</p>`, [2], [21, 23])];
    const term = (id: number, slug: string, name: string) => ({ id, slug, name });
    const read = async () => {
      const lists = { index: { home: at, name: 'Trips', language: 'en-GB' }, categories: [term(1, 'news', 'News'), term(2, 'good-advice', 'Good advice')], tags: [term(21, 'news-2', 'news'), term(22, 'summer', 'Summer'), term(23, 'tips', 'Good-Advice')], media: [50, 51].map((id) => ({ id, source_url: `${up}/sea.webp`, alt_text: '' })), posts };
      return moveIn(e, { file: (await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(JSON.stringify(lists)).toString('base64') })).upload }, { list: `${at}/trips/` });
    };
    const r = await read(), [sea, packing] = ['by-the-sea', 'packing'].map((slug) => site.entries('article').find((x) => x.slug === slug)!) as [any, any], names = (x: any) => ['categories', 'tags'].map((f) => (x.fields[f] ?? []).map((group: string) => site.entries().find((y) => y.group === group)!.title));
    // "sea.webp" stands for both; the text leads to the two pictures themselves. The first is the one above the text.
    expect(sea.fields).toMatchObject({ cover: '/media/2024/05/sea.png', body: '<a href="/media/2024/05/sea.jpg"><img src="/media/2024/05/sea.jpg" alt="Sea 51"></a>\n<p>We swam.</p>\n<a href="/media/2024/05/sea.jpg"><img src="/media/2024/05/sea.jpg" alt="Sea 51"></a>' });
    expect(site.mediaList().map((x) => x.path).sort()).toEqual(['2024/05/sea.jpg', '2024/05/sea.png']);
    expect(r.articles.toFinish).toEqual([]);
    // The tag "news" comes for the article that is not in the category, "Good-Advice" not at all.
    expect(names(sea)).toEqual([['News'], ['Summer']]);
    expect(names(packing)).toEqual([['Good advice'], ['news']]);
    expect(site.redirects().find((x) => x.from.endsWith('/tips'))).toMatchObject({ to: expect.stringMatching(/\/good-advice\/?$/) });
    expect(packing.fields.body).toBe(`<p>For <a href="/2024/05/by-the-sea"><strong>By the sea &amp; back</strong></a> see <a href="/trips?q=wet+road">wet roads</a> or <a href="/">${at}</a>, not <a href="/by-the-sea">${at}/nowhere/</a>.</p>`);
    // Somebody has written an address there again.
    const own = `<p><a href="/by-the-sea">${at}/by-the-sea/</a></p>`;
    await e.ok('entries.update', { id: packing.id, fields: { body: own } });
    old.asked.length = 0;
    expect((await read()).articles).toMatchObject({ made: 0, same: 1, changedHere: ['/packing'] });
    expect(site.entry(packing.id)!.fields.body).toBe(own);
    expect(site.entries('tag').map((x) => x.title)).not.toContain('Good-Advice');
  });

  it('names a link to the search of the old website where no page here has one', async () => {
    const { e, old, at } = await start(), site = e.platform.site('demo')!, field = '<kz-slot name="search"></kz-slot>';
    old.posts.find((p) => p.id === 104)!.html = `<p>See <a href="${at}/?s=wet+road">wet roads</a> or <a href="${at}/">all of it</a>.</p>`;
    const without = (r: Record<string, unknown>) => { if (r.step === 'blog') for (const [id, html] of site.loadDraft().sections) if (html.includes(field)) site.putSection('test', id, html.replace(field, '')); };
    const r = await moveIn(e, { url: at }, {}, {}, without), to = articles(e).get('/guides/xe-đạp')!;
    expect(to.fields.body).toBe('<p>See <a href="/">wet roads</a> or <a href="/">all of it</a>.</p>');
    expect(r.report.toFinish.find((x: any) => x.entry === to.id)).toMatchObject({ lost: [{ kind: 'search link', what: '"wet road" leads to the home page, because no page here has a search' }] });
  });

  it('says at the end how many tags only one article has here', async () => {
    const { e, at } = await start(), site = e.platform.site('demo')!, tags = ['Rain', 'Sea', 'Wind'].map((name, i) => ({ id: 21 + i, slug: name.toLowerCase(), name }));
    const posts = [[21, 22], [22], [22, 23]].map((of, i) => ({ id: i + 1, slug: `a${i}`, link: `${at}/a${i}/`, date: '2024-05-01T12:00:00', title: { rendered: 'A' }, content: { rendered: '<p>It rains.</p>' }, tags: of }));
    const report = async () => (await moveIn(e, { file: (await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(JSON.stringify({ index: { home: at, name: 'Trips', language: 'en-GB' }, tags, posts })).toString('base64') })).upload })).report;
    // Its sitemap names two more tags, which no article of the file has.
    expect((await report()).notes).toEqual([expect.stringContaining('did not come: /label/winter, /label/mua-dong.'), expect.stringContaining('only one article has: 2 of 3.')]);
    // Somebody has taken "Rain" out of the first.
    const first = site.entries('article').find((x) => x.slug === 'a0')!;
    await e.ok('entries.update', { id: first.id, fields: { tags: (first.fields.tags as string[]).slice(1) } });
    expect((await report()).notes.slice(1)).toEqual([expect.stringContaining('without an article: /label/rain.'), expect.stringContaining('only one article has: 1 of 2.')]);
  });

  it('says at the end which articles name another website as the one of their original', async () => {
    const { e, old, at } = await start(), site = e.platform.site('demo')!, was = (id: number, canonical: string) => { old.posts.find((p) => p.id === id)!.seo = { canonical }; };
    was(103, 'https://old.example.org/lamp/');
    was(204, 'https://old.example.org/ride-4/');
    was(205, 'https://news.example.com/ride');
    // The name that this website has itself.
    was(206, 'https://www.demo.test/stories/ride-6/');
    const report = async () => (await moveIn(e, { url: at })).report.notes.filter((x: string) => x.includes('original')), [said] = await report(), lamp = articles(e).get('/stories/lamp')!;
    expect(said).toContain('their original stands: 3 (old.example.org 2, news.example.com 1).');
    expect(said).toMatch(/seo\.set \{"entry":"article-[^"]+","patch":\{"canonical":null\}\}/);
    expect(site.entry(lamp.id)!.seo.canonical).toBe('https://old.example.org/lamp/');
    for (const x of ['/stories/lamp', '/stories/ride-4', '/stories/ride-5']) await e.ok('seo.set', { entry: articles(e).get(x)!.id, patch: { canonical: null } });
    expect(await report()).toEqual([]);
  });

  it('keeps a picture whose large file is gone as the text shows it, and names it when only a small copy is left', async () => {
    const { e, at } = await start(), up = `${at}/wp-content/uploads/2024/05`, shows = (file: string, copy: string) => `<p><a href="${up}/${file}"><img src="${up}/${copy}" alt="A place"></a></p>`;
    const post = (id: number, slug: string, html: string) => ({ id, slug, link: `${at}/${slug}/`, date: `2024-05-0${id}T12:00:00`, title: { rendered: slug }, content: { rendered: html } });
    // The words of another article have led to the large file before.
    const posts = [post(1, 'walks', `<p>From <a href="${up}/pier.jpg">the pier</a>.</p>`), post(2, 'coast', `<p>Look.</p>${shows('pier.jpg', 'pier-300x200.jpg')}${shows('hut.png', 'hut-300x200.webp')}`)];
    const file = { index: { home: at, name: 'Trips', language: 'en-GB' }, categories: [], tags: [], media: [], posts };
    const r = await moveIn(e, { file: (await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(JSON.stringify(file)).toString('base64') })).upload });
    const body = String(e.platform.site('demo')!.entries('article').find((x) => x.slug === 'coast')!.fields.body);
    expect(body.match(/<img [^>]*src="[^"]*"/g)).toEqual(['pier-300x200.jpg', 'hut.webp'].map((x) => `<img src="/media/2024/05/${x}"`));
    expect(body).not.toContain(at);
    expect(r.articles.toFinish).toMatchObject([{ path: '/walks', missing: [[`${up}/pier.jpg`, 'HTTP 404']] }, { path: '/coast', took: [[`${up}/pier.jpg`, `${up}/pier-300x200.jpg`]] }]);
    expect(r.report.toFinish).toMatchObject([{ path: '/walks' }, { path: '/coast', took: [[`${up}/pier.jpg`, `${up}/pier-300x200.jpg`]] }]);
  });

  it('runs to its end in the shell, from the address and from the file, and tells which addresses lead nowhere', async () => {
    const { e, old, at } = await start(), file = `${e.dir}/export.xml`, slug = new URL(at).host, map = (n: number) => `<iframe src="https://www.google.com/maps/embed?pb=${n}"></iframe>`;
    old.posts.find((p) => p.id === 201)!.html += `<p>Begin here.</p>${map(7)}<p>End here.</p>${map(8)}`;
    fs.writeFileSync(file, old.xml());
    const shell = (...args: string[]) => run(process.execPath, ['--import', 'tsx', 'src/entry/cli.ts', 'import', ...args, '--site', 'demo'], process.cwd(), { ...process.env, KEELZEN_DATA: e.dir, KEELZEN_IMAGES: 'none', KEELZEN_ALLOW_PRIVATE_FETCH: '1' });
    const look = await shell('wordpress', at, '--look');
    expect(look.out).toContain('26 articles, 3 pages, 3 categories, 2 tags, 2 authors');
    expect(look.out).toContain('--skip 108');
    expect(look.out).toContain('Keep it:\n        keelzen cmd site.update --site demo patch.seo.verification.google=abcDEF123\n');
    // Somebody has to know of an article that did not come.
    const move = await shell('wordpress', at, '--skip', '108');
    expect(move).toMatchObject({ status: 1, stderr: '' });
    for (const line of ['Articles: 26 of 26, 24 written, 62 files', '24 of 26 articles', 'MISSING (1):\n  /stories/secret: Only visitors with a password can read it.', '--skip 106.', '  ! Tags that only one article has: 2 of 2. ', '/stories/lamp: form (Email) after "Write to us."; map (', `gone on the old website too: ${at}/wp-content/uploads/2024/03/lost.jpg after "Then home."; `, '/stories/ride-1: 2 × map (https://www.google.com/maps/embed?pb=7) after "Begin here.", (https://www.google.com/maps/embed?pb=8) after "End here."\n', '  /about (1 article)', '  The old website led these on by itself, and now this one does: /guides/tyres → /guides/tires/', `keelzen import check ${at} --site demo`]) expect(move.stdout).toContain(line);
    // The file knows of the same blog, and of what was left out.
    // What was left out before stays out, and one that is named in both comes.
    const again = await shell('wordpress', file, '--skip', '106,103', '--bring', '103', '--remove-dead-links');
    expect(again).toMatchObject({ status: 0, stderr: '' });
    expect(again.stdout).toMatch(/Articles: 26 of 26, 0 written, [\s\S]*Left out: \/stories\/secret, \/guides\/everything/);
    expect(again.stdout).toContain('  Taken out: /about, in /guides/repairs/chain\n');
    expect(again.stdout).not.toContain('Articles link to');
    await e.ok('redirects.set', { from: '/2024/*', to: '/journal' });
    const missing = await shell('check', slug);
    expect(missing).toMatchObject({ status: 1 });
    expect(missing.stdout).toMatch(/\n {36} +same +redirect +gone +draft +elsewhere +waits +MISSING\n[\s\S]*\nshort addresses +0 +30 +0 +0 +0 +4 +0\n/);
    expect(missing.stdout).toMatch(/\n\d+ missing\.\nNot counted: pictures and files .*\n$/);
    expect(missing.stdout).toMatch(/ELSEWHERE \(25\)\. .* unless it is meant so:\n {4}keelzen cmd redirects\.delete --site demo "from=\/2024\/\*"\n  \/2024\/\* → \/journal: 25 addresses, like \/2024\/\d\d\//);
    await e.ok('redirects.delete', { from: '/2024/*' });
    expect(missing.stdout).toContain('MISSING, products (2). Lead them to the page that shows what you sell. All of them at once:\n    keelzen cmd redirects.set --site demo "from=/shop/*" "to=/…"\nPages that are here go before it. When nothing here stands for it, say so:\n    keelzen cmd redirects.set --site demo "from=/shop/*" code:=410\n  /shop/bell\n');
    for (const from of ['/shop/*', '/stories/secret', '/guides/everything', '/about']) await e.ok('redirects.set', { from, code: 410 });
    expect(await shell('check', slug)).toMatchObject({ status: 0, stdout: expect.stringMatching(/Every old address that is known here leads to what stood there, or where you have said, on a running Keelzen\. .*\.htaccess/) });
    expect(await shell('wordpress', 'nothing.xml')).toMatchObject({ status: 1, stderr: 'There is no file nothing.xml.\n' });
    expect((await shell('wordpress')).status).toBe(2);
  });

  it('import.check says of every old address where it leads, and reads them only once', async () => {
    const { e, old, at } = await start();
    await moveIn(e, { url: at });
    const r = await e.ok('import.check', { url: at });
    const answered = { redirect: 25 };
    expect(r.groups).toMatchObject({ 'further addresses of articles': { redirect: 1 }, 'articles below their date': answered, 'categories by their name alone': { redirect: 3 }, 'articles in capitals': answered, 'articles with /feed': answered, 'articles with /embed': answered, 'articles with /amp': answered, 'articles with /page/2': answered });
    expect(r).toMatchObject({ missing: 4, groups: { articles: { same: 25, missing: 1 }, pages: { same: 2, missing: 1 }, categories: { same: 3, redirect: 1 }, tags: { same: 2 }, authors: { same: 2 }, products: { missing: 2 }, files: { redirect: 63 }, 'short addresses': { redirect: 31, waits: 3 } } });
    expect(r.nowhere.map((x: any) => [x.kind, x.addresses])).toEqual([['pages', ['/about']], ['articles', ['/stories/secret']], ['products', ['/shop/bell', '/shop/lock']]]);
    expect(r.redirects).toEqual(expect.arrayContaining([['/feed', '/journal/feed.xml'], ['/product-sitemap.xml', '/sitemap.xml']]));
    // The old website still answers there, but not when its name is that of this one.
    for (const from of ['/about', '/shop/bell']) expect(await e.ok('redirects.set', { from, to: `${at}/nowhere` })).toMatchObject({ to: `${at}/nowhere` });
    expect((await e.ok('import.check', { url: at })).nowhere).toEqual(r.nowhere);
    expect((await e.ok('validate')).warnings.filter((x: any) => x.code === 'redirect_target_missing').map((x: any) => x.data)).toEqual([{ from: '/about', to: '/nowhere' }, { from: '/shop/bell', to: '/nowhere' }]);
    for (const from of ['/about', '/shop/bell']) await e.ok('redirects.delete', { from });
    // What its answer proposes, and a page that is only a draft.
    expect(r.nowhere[2].answer).toContain('{"from":"/shop/*","code":410}');
    await e.ok('redirects.set', { from: '/shop/*', code: 410 });
    await e.ok('redirects.set', { from: '/stories/secret', to: '/stories/lamp' });
    await e.ok('pages.create', { slug: 'about', title: 'About', status: 'draft' });
    old.asked.length = 0;
    const next = await e.ok('import.check', { url: at.replace('http://', '') });
    expect(next).toMatchObject({ missing: 0, gone: ['/shop/bell', '/shop/lock'], drafts: { addresses: ['/about'] } });
    expect(next.hint).toBeUndefined();
    await e.ok('pages.update', { id: 'about', status: 'published' });
    expect((await e.ok('import.check', { url: at })).hint).toMatch(/^Every old address that is known here .*Redirection, Yoast, Rank Math.*redirects\.set/);
    // A redirect for a whole folder goes before the articles that are found below it, and one of a single address may name another one.
    for (const more of [{ from: '/2024/*', code: 410 }, { from: '/2024/01/chain', to: '/stories/lamp' }, { from: '/2024/01/tires', to: '/journal' }]) await e.ok('redirects.set', more);
    const away = await e.ok('import.check', { url: at });
    expect(away).toMatchObject({ missing: 0, groups: { 'articles below their date': { elsewhere: 25 } }, elsewhere: { n: 25, answer: expect.stringContaining('redirects.delete {"from":"/2024/*"}') } });
    expect(away.elsewhere).not.toHaveProperty('byName');
    expect(away.elsewhere.redirects).toEqual([{ from: '/2024/*', code: 410, n: 23, like: expect.stringMatching(/^\/2024\/\d\d\/[\w-]+$/), now: expect.stringMatching(/^\/(?:guides|stories)\//) },
      { from: '/2024/01/chain', to: '/stories/lamp', n: 1, like: '/2024/01/chain', now: '/guides/repairs/chain' }, { from: '/2024/01/tires', to: '/journal', n: 1, like: '/2024/01/tires', now: '/guides/tires' }]);
    expect(away.hint).toBeUndefined();
    expect(old.asked).toEqual([]);
  });

  it('import.check counts an address only when it leads to what stood there, and names each of the others with where it leads', async () => {
    const { e, old, at } = await start(), link = (path: string) => `${at}${path}/`, title = (slug: string) => ({ title: { rendered: slug.toUpperCase() }, content: { rendered: '<p>x</p>' } });
    old.answer = () => ({ status: 404, headers: {}, body: '' });
    const terms = (kind: string, slugs: string[]) => slugs.map((slug, i) => ({ id: i + 1, slug, name: `${kind} ${slug}`, link: link(`/blog/${kind}/${slug}`) }));
    await moveIn(e, await json(e, at, {
      categories: terms('category', ['oak', 'ash']), tags: terms('tag', ['oak', 'elm']), users: [{ id: 7, name: 'Mia Holt', link: link('/blog/author/mia') }], pages: ['oak', 'maple', 'team'].map((slug, i) => ({ id: 50 + i, slug, link: link(`/${slug}`), ...title(slug) })),
      posts: ['birch', 'lime', 'pine'].map((slug, i) => ({ id: i + 1, slug, link: link(`/blog/${slug}`), date: `2016-01-0${i + 1}T12:00:00`, ...title(slug), categories: [1, 2], tags: [1, 2], author: 7, old_slugs: slug === 'lime' ? ['maple'] : [] })),
    }));
    const check = async () => { const { groups, missing, elsewhere, hint } = await e.ok('import.check', { url: at }); return { groups, missing, elsewhere, hint }; };
    // Only their names are found here. A page that had this address after an article has it for itself.
    expect(e.platform.site('demo')!.redirect('/maple')).toBeUndefined();
    const first = await check();
    expect(first).toMatchObject({ missing: 1, groups: { pages: { elsewhere: 2, missing: 1 }, articles: { same: 3 }, categories: { same: 2 }, tags: { same: 2 }, 'former addresses of articles': { redirect: 2 } } });
    expect(first.elsewhere).toEqual({ n: 2, answer: expect.stringMatching(/\(byName\).* redirects\.set \{"from":"\/oak","to":"\/…"\}\.$/), byName: [{ from: '/oak', to: '/blog/category/oak/', n: 1 }, { from: '/maple', to: '/blog/lime/', n: 1 }] });
    // Somebody has said where it is to go, or has made it again.
    await e.ok('redirects.set', { from: '/oak', to: '/blog/category/oak' });
    for (const slug of ['maple', 'team']) await e.ok('pages.create', { slug, title: slug });
    expect(await check()).toMatchObject({ missing: 0, groups: { pages: { redirect: 1, same: 2 } }, hint: expect.stringContaining('to what stood there') });
    // An article that leads to another one, a category to an article, and a tag to another tag.
    const id = (type: string, slug: string) => e.platform.site('demo')!.entries(type).find((x) => x.slug === slug)!.id;
    for (const [type, slug, path] of [['category', 'ash', '/topics/ash'], ['tag', 'elm', '/labels/elm'], ['article', 'pine', '/trees/pine']] as const) await e.ok('entries.update', { id: id(type, slug), path });
    for (const [from, to] of [['/blog/category/ash', '/blog/lime'], ['/blog/tag/elm', '/blog/tag/oak'], ['/blog/pine', '/blog/birch']] as const) await e.ok('redirects.set', { from, to });
    const led = await check();
    expect(led.groups).toMatchObject({ articles: { same: 2, elsewhere: 1 }, categories: { same: 1, elsewhere: 1 }, tags: { same: 1, elsewhere: 1 }, 'articles with /feed': { redirect: 2, elsewhere: 1 } });
    expect(led.elsewhere.redirects.map(({ from, to, now }: any) => [from, to, now])).toEqual(expect.arrayContaining([['/blog/pine', '/blog/birch', '/trees/pine'], ['/blog/category/ash', '/blog/lime', '/topics/ash'], ['/blog/tag/elm', '/blog/tag/oak', '/labels/elm']]));
    expect(led.hint).toBeUndefined();
    // The redirect for all authors takes the page of this one away, which its name finds.
    await e.ok('entries.update', { id: id('author', 'mia'), path: '/people/mia' });
    for (const x of ['/blog/category/ash', '/blog/tag/elm', '/blog/pine']) await e.ok('redirects.delete', { from: x });
    expect((await check()).elsewhere).toEqual({ n: 1, answer: expect.stringMatching(/ or an author is found by the last part .* unless it is meant so: redirects\.delete \{"from":"\/blog\/author\/\*"\}\.$/), redirects: [{ from: '/blog/author/*', to: '/blog/', n: 1, like: '/blog/author/mia', now: '/people/mia' }] });
    await e.ok('redirects.delete', { from: '/blog/author/*' });
    expect(await check()).toMatchObject({ missing: 0, groups: { authors: { redirect: 1 } }, hint: expect.stringContaining('to what stood there') });
  });

  it('leads the years and months on from below the folder that the old website had before its whole blog, and asks for them there', async () => {
    const { e, old, at } = await start(), link = (path: string) => at + path;
    old.answer = () => ({ status: 404, headers: {}, body: '' });
    const posts = ['2016-01-05', '2016-01-09', '2017-06-08'].map((day, i) => ({ id: 101 + i, slug: `ride-${i + 1}`, link: link(`/blog/ride-${i + 1}/`), date: `${day}T12:00:00`, title: { rendered: `Ride ${i + 1}` }, content: { rendered: '<p>x</p>' }, categories: [5] }));
    // A file of WordPress says of a category only its name; its address has that folder too.
    const r = await moveIn(e, await json(e, at, { categories: [{ id: 5, slug: 'trips', name: 'Trips' }], posts }));
    expect(r.look.addresses).toMatchObject({ category: '/blog/category/{slug}', tag: '/blog/tag/{slug}', author: '/blog/author/{slug}' });
    expect(e.platform.site('demo')!.redirects().map((x) => x.from).filter((x) => /\d{4}/.test(x)).sort()).toEqual(['/blog/2016', '/blog/2016/01', '/blog/2017', '/blog/2017/06']);
    await e.ok('publish');
    for (const path of ['/blog/2016/', '/blog/2016/01/', '/blog/2016/01/09/', '/blog/category/trips/feed/']) expect((await e.get(path)).headers.get('location'), path).toBe(/trips/.test(path) ? '/blog/category/trips/' : '/blog/');
    expect((await e.ok('import.check', { url: at })).groups).toMatchObject({ dates: { redirect: 7 }, categories: { same: 1 } });
    await e.ok('redirects.delete', { from: '/blog/2016/01' });
    expect((await e.ok('import.check', { url: at })).nowhere).toMatchObject([{ kind: 'dates', addresses: ['/blog/2016/01', '/blog/2016/01/05', '/blog/2016/01/09'], answer: expect.stringMatching(/redirects\.set \{"from":"\/blog\/2016\/01","to":"\/blog"\}.* as "\/blog\/2016\/\*"/) }]);
  });

  it('knows that folder from the lists of the old website, else from its articles, and where their numbers move the years', () => {
    const blog = (newest: string[], lists: string[] = [], home = 'https://www.example.com') => ({ home, newest, categories: ['guides', 'web'].map((slug) => ({ slug, path: lists.find((x) => x.endsWith(`/${slug}`)) })), tags: [], people: [] });
    expect(frontOf(blog(['/blog/a', '/blog/b']))).toBe('/blog');
    expect(frontOf(blog(['/blog/2016/05/a', '/blog/2017/01/b']))).toBe('/blog');
    // The dates and the categories of the articles are no such folder, and neither is one that only the articles have.
    for (const paths of [['/2016/05/a'], ['/guides/web/a', '/guides/b'], ['/a', '/news/b']]) expect(frontOf(blog(paths)), paths[0]).toBe('');
    expect(frontOf(blog(['/news/a', '/news/b'], ['/category/guides', '/category/guides/web']))).toBe('');
    expect(frontOf(blog(['/x/a', '/x/b'], ['/blog/category/guides', '/web']))).toBe('/blog');
    // A whole WordPress that stands in a folder.
    expect(frontOf(blog(['/guides/web/a'], [], 'https://www.example.com/guides'))).toBe('/guides');
    const years = (...paths: string[]) => yearsBelow({ blog: blog(paths) } as unknown as About, new Map(paths.map((path, i): [string, Kept] => [String(1201 + i), { entry: '', mark: '', sum: '', paths: ['/former', path] }])));
    expect([years('/archives/1201', '/archives/1202'), years('/1201/a', '/1202/b'), years('/a-1201.html', '/b-1202.html'), years('/2016/05/1201', '/2017/01/1202')]).toEqual(['/archives/date', '/date', '/date', '/date']);
    expect([years('/2016/05/03/1201', '/2017/01/12/1202'), years('/2016/05/a-1201', '/2017/01/b-1202'), years('/blog/a', '/blog/b')]).toEqual(['', '', '/blog']);
  });

  it('import.check asks for no address with a date that never was one: a number is no name, neither is a word that WordPress has for itself, and a blog with short addresses alone has none', async () => {
    const { e, old, at } = await start(), post = (id: number, path: string, slug: string, old_slugs: string[] = []) => ({ id, slug, link: at + path, date: '2016-01-05T12:00:00', title: { rendered: slug }, content: { rendered: '<p>x</p>' }, old_slugs });
    old.answer = () => ({ status: 404, headers: {}, body: '' });
    await moveIn(e, await json(e, at, { posts: [post(1201, '/archives/1201', 'harbour'), post(14907, '/archives/14907.html', 'boats'), post(3, '/words/feed', 'feed'), post(4, '/words/embed', 'embed'), post(5, '/words/oak', 'oak', ['amp', 'elm']), post(6, '/?p=6', 'pine', ['fir'])] }));
    const { groups, missing, elsewhere } = await e.ok('import.check', { url: at });
    expect(groups).toMatchObject({ articles: { same: 5, redirect: 1 }, 'articles below their date': { redirect: 3 }, 'former addresses of articles': { redirect: 3 } });
    expect([missing, elsewhere]).toEqual([0, undefined]);
    // They end without a slash.
    await e.ok('site.update', { patch: { trailingSlash: true } });
    expect(await e.ok('import.check', { url: at })).toMatchObject({ groups: { articles: { same: 5, redirect: 1 } }, slash: expect.stringMatching(/end without "\/", those here with it: each shows its page[\s\S]*"trailingSlash":false/) });
  });

  it('finds an article by the name that it has there also where its address says only its number, in letters that no slug has too, and by the one before', async () => {
    const { e, old, at } = await start(), post = (id: number, slug: string) => ({ id, slug: encodeURI(slug).toLowerCase(), link: `${at}/archives/${id}`, date: '2016-01-05T12:00:00', title: { rendered: slug }, content: { rendered: '<p>x</p>' } });
    old.answer = () => ({ status: 404, headers: {}, body: '' });
    const bring = async (...names: string[]) => { await moveIn(e, await json(e, at, { posts: names.map((x, i) => post(1201 + i, x)) })); await e.ok('publish'); const { missing, groups } = await e.ok('import.check', { url: at }); return [missing, groups['articles below their date']]; };
    const leads = async (path: string) => (await e.get(encodeURI(path))).headers.get('location');
    expect(await bring('はじめに', 'harbour')).toEqual([0, { redirect: 2 }]);
    for (const x of ['/2016/01/はじめに/', '/はじめに', '/news/はじめに/feed/']) expect(await leads(x), x).toBe('/archives/1201');
    expect(await leads('/2016/01/harbour/')).toBe('/archives/1202');
    expect(await bring('最初の一歩', 'harbour')).toEqual([0, { redirect: 2 }]);
    for (const x of ['/2016/01/はじめに/', '/2016/01/最初の一歩/', '/最初の一歩']) expect(await leads(x), x).toBe('/archives/1201');
  });

  it('leads on to the old website as somebody says it, when only its blog moves and the rest stays where it is', async () => {
    const e = await makeEnv({ resolve: async () => { throw new Error('ENOTFOUND'); } }), shop = 'https://www.shop.example.com';
    open.push(e);
    await moveIn(e, await json(e, `${shop}/blog`, { posts: [{ id: 1, slug: 'blue-mug', link: `${shop}/blog/blue-mug/`, date: '2019-01-01T12:00:00', title: { rendered: 'Blue mug' }, content: { rendered: '<p>x</p>' } }] }));
    await e.ok('site.domains.add', { domain: 'blog.shop.example.com' });
    const kept = { '/blue-mug-offer': `${shop}/product/blue-mug/`, '/shop': `${shop}/shop/`, '/cart/*': `${shop}/cart/*` };
    for (const [from, to] of Object.entries(kept)) expect(await e.ok('redirects.set', { from, to })).toMatchObject({ from, to });
    const lost = (await e.ok('validate')).warnings.flatMap((x: any) => (x.code === 'redirect_target_missing' ? x.data.from : []));
    expect(Object.keys(kept).filter((from) => lost.includes(from))).toEqual([]);
    await e.ok('publish');
    expect(await Promise.all(['/blue-mug-offer', '/shop/', '/cart/7', '/2019/01/blue-mug/'].map(async (path) => (await e.get(path)).headers.get('location')))).toEqual([`${shop}/product/blue-mug/`, `${shop}/shop/`, `${shop}/cart/7`, '/blog/blue-mug/']);
    // With the names of this website it is a path of it.
    expect(await e.ok('redirects.set', { from: '/shop', to: 'https://www.blog.shop.example.com/blog' })).toMatchObject({ to: '/blog' });
  });

  it('import.check has the call for the other name of the old website too, with www. or without, where another website stands on the same server', async () => {
    const e = await makeEnv({ resolve: async () => { throw new Error('ENOTFOUND'); } }), at = 'https://www.shop.example.com';
    open.push(e);
    await moveIn(e, await json(e, at, { posts: [{ id: 1, slug: 'mugs', link: `${at}/mugs/`, date: '2019-01-01T12:00:00', title: { rendered: 'Mugs' }, content: { rendered: '<p>x</p>' } }] }));
    const says = async () => { const { mainName, hint } = await e.ok('import.check', { url: at }); return [mainName, hint]; };
    await e.ok('site.domains.add', { domain: 'www.shop.example.com' });
    await e.ok('site.update', { patch: { primaryDomain: 'www.shop.example.com', redirectToPrimary: true } });
    // Alone on a server it answers under every name.
    expect(await says()).toEqual([{ old: 'www.shop.example.com', here: 'www.shop.example.com' }, expect.stringContaining('After publish the domain can move here.')]);
    await e.ok('site.create', { slug: 'other', name: 'Other' });
    expect((await e.get('/mugs/', 'shop.example.com')).status).toBe(404);
    expect(await says()).toEqual([{ old: 'www.shop.example.com', here: 'www.shop.example.com', answer: expect.stringMatching(/shop\.example\.com is this one: .* site\.domains\.add \{"domain":"shop\.example\.com"\}\.$/) }, expect.stringContaining('Set its names as said (mainName) and publish, then the domain can move here.')]);
    await e.ok('site.domains.add', { domain: 'shop.example.com' });
    expect((await says())[0]).toEqual({ old: 'www.shop.example.com', here: 'www.shop.example.com' });
  });

  it('import.check comes to its end also when the old website does not answer any more', async () => {
    const e = await makeEnv({ resolve: async () => { throw new Error('ENOTFOUND'); } }), at = 'https://www.example.com';
    open.push(e);
    await moveIn(e, await json(e, at, { categories: [{ id: 5, slug: 'trips', name: 'Trips', link: `${at}/category/trips/` }], pages: [{ id: 9, slug: 'about', link: `${at}/about/`, title: { rendered: 'About' }, content: { rendered: '<p>x</p>' } }], posts: [1, 2].map((id) => ({ id, slug: `ride-${id}`, link: `${at}/ride-${id}/`, date: `2019-01-0${id}T12:00:00`, categories: [5], title: { rendered: `Ride ${id}` }, content: { rendered: '<p>x</p>' } })) }));
    expect(await e.ok('import.check', { url: at })).toMatchObject({ missing: 1, groups: { articles: { same: 2 }, categories: { same: 1 }, pages: { missing: 1 } }, notRead: { answer: expect.stringMatching(/^https:\/\/www\.example\.com does not answer\. .* import\.wordpress has read.*"fresh":true/), list: [['its sitemaps', 'no answer']] } });
    // Of a website that has not come with an import nothing is known then.
    expect(await e.ok('import.check', { url: 'https://other.example.com' })).toMatchObject({ read: 0, done: false, wait: 60 });
  });

  it('keeps within the requests that Cloudflare allows a call, and the main name of the old website', async () => {
    const at = 'https://www.rides.example', old = oldBlog(at), d = simDir();
    // As WordPress does it: the name without "www." leads to its main one.
    const outbound = (req: Request) => { if (new URL(req.url).hostname === 'rides.example') return Response.redirect(req.url.replace('//', '//www.'), 301); const r = old.answer(req.url, req.headers.get('authorization')); return new Response(new Uint8Array(Buffer.from(r.body)), { status: r.status, headers: r.headers }); };
    const s = await startSim(d.dir, { outbound });
    open.push({ close: () => void s.stop().then(d.clean) });
    const token = await setUp(s.url), sent: number[] = [];
    const ok = async (name: string, input: unknown) => { old.asked.length = 0; const r = await s.cmd(token, name, input); if (!r.ok) throw new Error(JSON.stringify(r.error)); sent.push(old.asked.length); return r.data; };
    const mainName = async () => { let r = await ok('import.check', { url: 'rides.example' }); while (!r.groups) r = await ok('import.check', r.next.input); return r.mainName; };
    // Also of a website that does not come with an import.
    expect(await mainName()).toEqual({ old: 'www.rides.example', here: null, answer: expect.stringContaining('site.domains.add {"domain":"www.rides.example"}, site.domains.add {"domain":"rides.example"}, site.update {"patch":{"primaryDomain":"www.rides.example","redirectToPrimary":true}}, then publish') });
    const r = await moveIn({ ok }, { url: 'rides.example' });
    expect(r.look).toMatchObject({ website: { address: at }, mainName: expect.stringContaining('is www.rides.example. Keep it') });
    for (const domain of ['rides.example', 'www.rides.example']) await ok('site.domains.add', { domain });
    expect(await mainName()).toMatchObject({ here: 'rides.example', answer: expect.stringContaining('moves here: site.update {') });
    await ok('site.update', { patch: { primaryDomain: 'www.rides.example', redirectToPrimary: true } });
    expect(await mainName()).toEqual({ old: 'www.rides.example', here: 'www.rides.example' });
    expect(r.report).toMatchObject({ articles: { there: 26, here: 25 }, pictures: { stored: 62 } });
    expect(Math.max(...sent)).toBeLessThanOrEqual(50);
    expect(sent.length).toBeGreaterThan(6);
    // The file of the same blog has nothing new.
    const { upload } = await ok('media.uploadChunk', { index: 0, data: gzipSync(old.xml()).toString('base64') });
    expect((await moveIn({ ok }, { file: upload })).articles).toMatchObject({ made: 0, same: 25 });
    expect(await ok('import.check', { url: at })).toMatchObject({ groups: { articles: { same: 25, missing: 1 } } });
  });
});
