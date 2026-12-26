// An import that meets trouble: calls that end in the middle, an old website that answers with nonsense, files that are cut off, and people who work here meanwhile.
import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { makeEnv, type Env } from './helpers.js';
import { PNG, articles, moveIn, oldBlog, open, start, type OldBlogSim } from './wordpress-sim.js';
import { fail } from '../src/core/errors.js';
import { forbiddenUrl, withoutPasswords } from '../src/core/net.js';
import { Site } from '../src/core/site.js';
import { fileSource, keepFiles } from '../src/import/files.js';
import { sumOf } from '../src/import/memory.js';

type Answer = { status: number; body?: string | Buffer; headers?: Record<string, string> };
/** The old website gives another answer where `fn` has one, until the function that this returns is called. */
function instead(old: OldBlogSim, fn: (u: URL) => Answer | undefined): () => void {
  const { answer } = old;
  old.answer = (url, authorization) => { const x = fn(new URL(url)); if (!x) return answer(url, authorization); old.asked.push({ url: url.replace(/^\w+:\/\/[^/]+/, '') }); return { headers: {}, body: '', ...x }; };
  return () => { old.answer = answer; };
}
/** So many requests a call may send, as on Cloudflare. */
const allow = (e: Env, perCall: number | undefined) => Object.assign(e.platform.ports.fetcher, { perCall });
/** An export file as an assistant sends it. */
const sent = async (e: Env, file: string | Buffer) => ({ source: { file: (await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(file).toString('base64') })).upload as string } });
const listOf = (u: URL) => (u.pathname === '/wp-json/wp/v2/posts' && u.searchParams.get('orderby') === 'id' ? `${u.searchParams.get('per_page')}/${u.searchParams.get('page')}` : undefined);
/** Where `fn` says so, a request waits as long as it may, on a clock of its own, and nothing comes. Ends when the function that this returns is called. */
function hangs(e: Env, fn: (u: URL) => boolean | undefined): () => void {
  const { fetcher } = e.platform.ports, { safeFetch } = fetcher, now = Date.now;
  let ahead = 0;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + ahead);
  fetcher.safeFetch = async (url, o) => { if (!fn(new URL(url))) return safeFetch.call(fetcher, url, o); ahead += o!.timeoutMs!; return fail('fetch_failed', 'No answer.', 'Try again.'); };
  return () => { fetcher.safeFetch = safeFetch; clock.mockRestore(); };
}

describe('import.wordpress in trouble', () => {
  it('brings the last articles too when a call ends among them, and counts those that need nothing more', async () => {
    const { e, at } = await start(), done: number[] = [];
    await e.ok('import.wordpress', { source: { url: at } });
    allow(e, 9);
    const r = await moveIn(e, { url: at }, { step: 'blog' }, {}, (x) => { if (x.step === 'articles') done.push(parseInt(x.progress, 10)); });
    expect(r.report).toMatchObject({ articles: { there: 26, here: 25, notHere: 1 }, notHere: [{ path: '/stories/secret' }] });
    expect(done).toEqual([...done].sort((a, b) => a - b));
    expect(done.filter((n) => n > 20).length).toBeGreaterThan(2);
    expect(done.at(-1)).toBe(26);
  });

  it('does not take a broken answer for the end of the list, and names what the old website keeps to itself', async () => {
    for (const answer of [{ status: 400, body: 'Bad request' }, { status: 200, body: '[]' }, { status: 403 }]) {
      const { e, old, at } = await start();
      instead(old, (u) => (listOf(u) === '10/2' ? answer : undefined));
      expect((await moveIn(e, { url: at })).report.articles, JSON.stringify(answer)).toEqual({ there: 26, here: 25, notHere: 1 });
    }
    // Article 7 of the list comes in no way, only its name is there.
    const { e, old, at } = await start(), well = instead(old, (u) => (/^(?:10\/1|1\/7)$/.test(listOf(u) ?? '') ? { status: 500 } : undefined));
    const r = await moveIn(e, { url: at });
    expect(r.articles.progress).toBe('25 of 26');
    expect(r.report).toMatchObject({ articles: { there: 26, here: 24, notHere: 2 }, notHere: [{ path: '/stories/secret' }, { path: '/guides/everything', title: 'All our guides', why: expect.stringContaining('did not come') }] });
    well();
    expect((await moveIn(e, { url: at })).report).toMatchObject({ articles: { there: 26, here: 25, notHere: 1 }, notHere: [{ path: '/stories/secret' }] });
    // One that the old website only refuses for the moment is nothing to copy by hand.
    const { e: other, old: busy, at: there } = await start(), calm = instead(busy, (u) => (/^(?:10\/1|1\/7)$/.test(listOf(u) ?? '') && u.search.includes('content') ? { status: 429 } : undefined));
    expect((await moveIn(other, { url: there })).report.notHere).toMatchObject([{ path: '/stories/secret' }, { path: '/guides/everything', why: 'The old website did not give its text (HTTP 429).', fix: 'Later make import.wordpress once more from the step "articles". Else leave it out: "skip":[108] in the next call.' }]);
    calm();
    expect((await moveIn(other, { url: there })).report.articles).toMatchObject({ here: 25, notHere: 1 });
  });

  it('names a list that did not come whole, and does not begin without the categories or the tags', async () => {
    const { e, old, at } = await start(), look = () => e.run('import.wordpress', { source: { url: at } }), list = (u: URL) => (u.searchParams.get('rest_route') ?? u.pathname.replace('/wp-json', '')).replace('/wp/v2/', ''), page = { status: 200, body: '<h1>Checking your browser</h1>' };
    for (let i = 1; i <= 120; i++) old.pages.push({ id: 3000 + i, path: `/info/p-${i}/`, title: `P ${i}`, html: '<p>Words.</p>' });
    for (const [answer, why] of [[{ status: 500 }, 'pages (HTTP 500)'], [{ status: 200, body: '[{"id":1,"li' }, 'pages (a broken answer)']] as const) {
      const well = instead(old, (u) => (list(u) === 'pages' && u.searchParams.get('page') === '2' ? answer : undefined)), { data } = await look();
      expect(data).toMatchObject({ found: { pages: null }, before: expect.arrayContaining([expect.stringContaining(why)]) });
      well();
    }
    const { data } = await look();
    expect(data.found.pages).toBe(123);
    expect(data.before.join()).not.toContain('could be read');
    for (const kind of ['categories', 'tags']) {
      const well = instead(old, (u) => (list(u) === kind ? page : undefined));
      expect(await look(), kind).toMatchObject({ ok: false, error: { code: 'import_closed', message: expect.stringContaining('(a page in place of data)') } });
      well();
    }
    // Where only one of its two ways is closed the other one does.
    instead(old, (u) => (u.pathname.startsWith('/wp-json/') ? page : undefined));
    expect((await look()).data.found).toMatchObject({ articles: 26, tags: 2 });
  });

  it('goes on with a look where the old website has refused it, with the key that it had, and tells an error of its server from a closed one', async () => {
    const { e, old, at } = await start({ closed: true }), look = (more: object = {}) => e.run('import.wordpress', { source: { url: at, ...more } }), tags = (u: URL) => u.pathname === '/wp-json/wp/v2/tags';
    let status = 429;
    const well = instead(old, (u) => (tags(u) ? { status } : undefined)), said = async (more?: object) => { for (let i = 0; i < 9; i++) { const r: any = await e.run('import.wordpress', { source: { url: at, ...more }, skip: [104] }); if (!r.ok) return r.error; expect(r.data).toMatchObject({ finished: false, wait: 30 }); } };
    expect(await said({ user: 'mia', key: 'let me in' })).toMatchObject({ code: 'fetch_failed', message: `${at} refuses so many requests at the moment (HTTP 429).`, fix: `Make this call once more later, in some minutes or tomorrow: import.wordpress {"source":{"url":"${at}"},"skip":[104]}. It goes on where it stopped, and what has come is kept.` });
    old.asked.length = 0;
    // Only what was refused is asked for, and nobody has to send the key again.
    expect(await look()).toMatchObject({ ok: true, data: { finished: false } });
    expect(old.asked.map((x) => x.url.split('?')[0])).toEqual(['/wp-json/wp/v2/tags']);
    well();
    expect(await look()).toMatchObject({ ok: true, data: { found: { articles: 26, tags: 2 } } });
    expect(new Set(old.asked.slice(1).flatMap((x) => (x.url.startsWith('/wp-json/') ? [x.user] : [])))).toEqual(new Set(['mia:let me in']));
    for (const [n, words, file] of [[500, 'answers with an error at the moment (HTTP 500).', true], [503, 'is busy, or closed for repairs, at the moment (HTTP 503).', false]] as const) {
      const { e: other, old: also, at: there } = await start();
      status = n;
      instead(also, (u) => (tags(u) ? { status } : undefined));
      let r: any;
      do r = await other.run('import.wordpress', { source: { url: there } }); while (r.ok);
      expect([r.error.code, r.error.message, r.error.fix.includes('export file')]).toEqual(['fetch_failed', `${there} ${words}`, file]);
    }
  });

  it('goes on when something never comes in time, names it, and brings it once it comes', async () => {
    // Ten articles at once, the text of one, the public pages of an article and of a category; then the names for the report.
    const never = [(u: URL) => /^(?:10\/1|1\/7)$/.test(listOf(u) ?? '') && u.search.includes('content'), (u: URL) => /^\/(?:guides\/tires|topics\/guides)\/$/.test(u.pathname), (u: URL) => listOf(u) === '100/1' && !u.search.includes('excerpt')];
    for (const [i, notHere] of [[{ path: '/stories/secret' }, { path: '/guides/everything' }], [{ path: '/stories/secret' }], undefined].entries()) {
      const { e, at } = await start(), well = hangs(e, never[i]!), { report } = await moveIn(e, { url: at }).finally(well);
      expect(report, String(i)).toMatchObject({ articles: { there: 26, here: i ? 25 : 24 }, ...(notHere ? { notHere } : { unnamed: expect.stringContaining('does not say') }) });
      expect((await moveIn(e, { url: at })).report).toMatchObject({ articles: { there: 26, here: 25, notHere: 1 }, notHere: [{ path: '/stories/secret' }] });
    }
  });

  it('asks each article what search engines are told when the page that would show it for all does not come, and names those that keep silent', async () => {
    const { e, old, at } = await start(), kind = 'words for search engines', told = () => [...articles(e)].flatMap(([path, x]) => (x.seo?.title || x.seo?.description ? [path] : [])).sort();
    for (const p of old.posts) p.odd = { yoast_head_json: undefined };
    // The newest article, at which the first call looks, and one that has such words.
    const well = instead(old, (u) => (/^\/(?:stories\/lamp|guides\/repairs\/chain)\/$/.test(u.pathname) ? { status: 500 } : undefined)), { report } = await moveIn(e, { url: at });
    expect(told()).toEqual(['/guides/tires']);
    expect(report.left[kind]).toBe(2);
    expect(report.toFinish.find((x: any) => x.path === '/guides/repairs/chain').lost).toContainEqual({ kind, what: expect.stringContaining('HTTP 500') });
    well();
    expect((await moveIn(e, { url: at })).report.left).not.toHaveProperty([kind]);
    expect(told()).toEqual(['/guides/repairs/chain', '/guides/tires']);
  });

  it('says so when the old website is in a private network, or leads there, and does not call it silent', async () => {
    const e = await makeEnv({ resolve: async () => [{ address: '10.0.0.5', family: 4 }] });
    open.push(e);
    for (const url of ['http://127.0.0.1:8899', 'http://nas.local/blog', 'https://old.example.com']) expect(await e.run('import.wordpress', { source: { url } }), url).toMatchObject({ ok: false, error: { code: 'url_forbidden', message: expect.stringContaining(`${url} is an address in a private network, or leads to one`), fix: expect.stringContaining('KEELZEN_ALLOW_PRIVATE_FETCH=1') } });
    // Another website may answer and lead there.
    e.platform.ports.fetcher = { safeFetch: async (url) => (url === 'https://old.example.com/' ? forbiddenUrl() : fail('fetch_failed', 'x', 'y')) };
    expect((await e.run('import.wordpress', { source: { url: 'https://old.example.com' } })).error.code).toBe('url_forbidden');
    expect((await e.run('import.wordpress', { source: { url: 'https://silent.example.com' } })).error).toMatchObject({ code: 'fetch_failed', message: 'https://silent.example.com does not answer.' });
  });

  it('finds the API also where the old pages name it without the website', async () => {
    const { e, old, at } = await start(), { answer } = old;
    old.answer = (url, authorization) => { const x = answer(url, authorization); return { ...x, body: typeof x.body === 'string' && x.body.startsWith('<!DOCTYPE') ? x.body.replaceAll(`href="${at}/`, 'href="/') : x.body }; };
    expect((await e.ok('import.wordpress', { source: { url: at } })).found.articles).toBe(26);
  });

  it('refuses a file that is cut off, wherever it ends and however it was written', async () => {
    const { e, old, at } = await start(), xml = old.xml(), inside = xml.indexOf('We rode 70'), between = xml.indexOf('</item>', inside) + 7;
    const posts = [1, 2, 3].map((id) => JSON.stringify({ posts: [{ id, slug: `ride-${id}`, link: `${at}/ride-${id}/`, date: '2024-01-01T10:00:00', title: `Ride ${id}`, content: '<p>We rode home.</p>' }] })), lines = [JSON.stringify({ index: { home: at, name: 'Slow Rides', articles: 4 } }), ...posts];
    const broken = {
      'in an article': xml.slice(0, inside), 'between two': xml.slice(0, between), 'one letter short': xml.slice(0, -1), 'by an error of PHP': `${xml.slice(0, between)}\n<b>Fatal error</b>: Allowed memory size exhausted`, packed: gzipSync(xml).subarray(0, 3000),
      'after a line': lines.join('\n'), 'in a line': lines.join('\n').slice(0, -30),
    };
    for (const [where, file] of Object.entries(broken)) expect(await e.run('import.wordpress', await sent(e, file)), where).toMatchObject({ ok: false, error: { code: 'unsupported_file', message: expect.stringContaining('cut off'), fix: expect.stringContaining('once more') } });
    expect(articles(e).size).toBe(0);
    // A whole one can have too little as well: the old website has counted.
    expect((await e.ok('import.wordpress', await sent(e, [...lines, '{"end":true}'].join('\n')))).before.join()).toContain('counts 4 published articles, and 1 of them are not in this file');
  });

  it('says how much of a file this host has room for, and reads no more than that', async () => {
    const { e, old } = await start(), { blob } = e.platform.ports, xml = old.xml(), MB = 1 << 20, long = xml.replace('</channel>', `${`<item><wp:post_type>slide</wp:post_type>${' '.repeat(MB)}</item>`.repeat(40)}</channel>`), tags = Array.from({ length: 30_000 }, (_, i) => `<wp:tag><wp:term_id>${i + 100}</wp:term_id><wp:tag_slug>t${i}</wp:tag_slug><wp:tag_name>T ${i}</wp:tag_name></wp:tag>`).join('');
    let pieces = 0;
    const read = (file: string | Buffer) => keepFiles(blob, 'demo', [(async function* () { for (; pieces * MB < file.length; pieces++) yield new Uint8Array(Buffer.from(file.slice(pieces * MB, (pieces + 1) * MB))); })()], { memory: 2 * MB, whole: 8 * MB });
    for (const [file, why, most] of [
      [long, 'Unpacked the file has more than 8 MB', 9], [gzipSync(long), 'Unpacked the file has more than 8 MB', 2],
      [xml.replace('We rode 70', 'We rode '.repeat(5 * MB)), 'One article or one line of the file has more than 2 MB', 4], [xml.replace('</channel>', `${tags}</channel>`), 'Without its articles the file has more than 2 MB', 5],
      ['x\n'.repeat(3 * MB), 'One article or one line of the file has more than 2 MB', 3],
    ] as const) {
      pieces = 0;
      await expect(read(file), why).rejects.toMatchObject({ code: 'unsupported_file', message: expect.stringContaining(why), fix: expect.stringContaining('the articles of one year after the other') });
      expect(pieces, why).toBeLessThan(most);
    }
    // A million lines of a program that says something between two pieces are passed over, and quickly.
    pieces = 0;
    const begun = Date.now();
    await expect(read(`{"index":{"home":"https://example.com"}}\n${'x\n'.repeat(MB)}{"end":true}`)).rejects.toMatchObject({ message: 'There is no published article in this file.' });
    expect(Date.now() - begun).toBeLessThan(3000);
    // Nothing of them is kept.
    expect((await blob.list('sites/demo/imports/')).filter((x) => x.includes('/read/'))).toEqual([]);
  });

  it('asks in each run once more for files that were refused, and takes the original of a picture when it is there again', async () => {
    const { e, old, at } = await start(), ride = '/stories/ride-1', files = (u: URL) => u.pathname.includes('/uploads/'), body = () => articles(e).get(ride)!.fields.body as string;
    const page = { status: 200, body: '<h1>Checking your browser</h1>' };
    let well = instead(old, (u) => (files(u) ? { status: 403 } : undefined));
    const first = await moveIn(e, { url: at });
    expect(first.report).toMatchObject({ articles: { here: 25 }, pictures: { stored: 0, answer: expect.stringContaining('firewall') } });
    expect(await e.ok('import.check', { url: at })).toMatchObject({ pictures: { articles: 23, missing: first.report.pictures.missing, answer: first.report.pictures.answer, in: expect.arrayContaining([ride]) } });
    // Asked for once in a run, however often the call is made.
    old.asked.length = 0;
    expect(await e.ok('import.wordpress', { source: { url: at }, step: 'blog' })).toBeTruthy();
    expect(old.asked.filter((x) => x.url.includes('/uploads/'))).toEqual([]);
    for (const answer of [{ status: 404 }, page]) {
      well();
      well = instead(old, (u) => (files(u) ? answer : undefined));
      expect((await moveIn(e, { url: at })).articles, JSON.stringify(answer)).toMatchObject({ same: 25 });
    }
    // The small copies are there, and the originals still are not.
    well();
    well = instead(old, (u) => (files(u) && !/-\d+x\d+\.png$/.test(u.pathname) ? { status: 500 } : undefined));
    await moveIn(e, { url: at });
    expect(articles(e).get('/guides/repairs/chain')!.fields.body).toContain('src="/media/2024/02/oil-300x200.png"');
    expect(e.platform.site('demo')!.redirect('/wp-content/uploads/2024/02/oil.png')).toMatchObject({ to: '/media/2024/02/oil-300x200.png' });
    well();
    const last = await moveIn(e, { url: at });
    expect(last.report.toFinish.map((x: any) => x.missing).filter(Boolean)).toEqual([[[`${at}/wp-content/uploads/2024/03/lost.jpg`, 'HTTP 404', 'Then home.'], ['#1', 'is not in the old library', 'And wet']]]);
    expect(body()).toContain('src="/media/2024/01/ride-1-1.png"');
    expect(articles(e).get('/guides/repairs/chain')!.fields.body).toContain('src="/media/2024/02/oil.png"');
    expect(e.platform.site('demo')!.redirect('/wp-content/uploads/2024/02/oil.png')).toBeUndefined();
    // What is as it was makes no version.
    const versions = () => e.platform.site('demo')!.db.get<{ n: number }>('SELECT count(*) AS n FROM revisions')!.n, before = versions();
    await moveIn(e, { url: at });
    expect(versions()).toBe(before);
  });

  it('leaves a text that the website has printed when its export file comes on top, and brings only the files that were missing', async () => {
    const { e, old, at } = await start(), post = (id: number) => old.posts.find((p) => p.id === id)!, body = (path: string) => articles(e).get(path)!.fields.body as string, up = 'src="/media/2024', typed = post(201).html;
    const pics = (...some: number[]) => some.map((n) => `<img ${up}/01/ride-1-${n}.png" alt="Photo ${n}">`), versions = () => e.platform.site('demo')!.db.get<{ n: number }>("SELECT count(*) AS n FROM revisions WHERE entity = 'entry'")!.n, file = async () => moveIn(e, (await sent(e, old.xml())).source);
    // A text as somebody typed it, and as WordPress prints it. The first picture of one is refused, and the cover and the original of another one.
    post(201).html = typed.replace('We rode', '“We rode”');
    const well = instead(old, (u) => (/\/(?:ride-1-1|chain|oil)\.(?:png|jpg)$/.test(u.pathname) ? { status: 403 } : undefined));
    await moveIn(e, { url: at });
    const first = body('/stories/ride-1');
    expect(first).toBe(['<p>“We rode” 10 kilometres.</p>', ...pics(2, 3)].join('\n'));
    expect([articles(e).get('/guides/repairs/chain')!.fields.cover, body('/guides/repairs/chain').includes(`${up}/02/oil-300x200.png"`)]).toEqual([undefined, true]);

    post(201).html = typed.replace('We rode', '"We rode"');
    const before = versions();
    expect((await file()).report.toFinish.map((x: any) => x.path)).toEqual(expect.arrayContaining(['/stories/ride-1', '/guides/repairs/chain']));
    expect([body('/stories/ride-1'), versions()]).toEqual([first, before]);

    well();
    await file();
    expect(body('/stories/ride-1')).toBe(['<p>“We rode” 10 kilometres.</p>', ...pics(1, 2, 3)].join('\n'));
    expect([articles(e).get('/guides/repairs/chain')!.fields.cover, body('/guides/repairs/chain').includes(`${up}/02/oil.png"`)]).toEqual(['/media/2024/02/chain.jpg', true]);
    // A file that is newer brings its text.
    Object.assign(post(201), { html: '<p>We "walked".</p>', changed: '2024-06-01T10:00:00' });
    await file();
    expect(body('/stories/ride-1')).toBe('<p>We "walked".</p>');
  });

  it('gives a picture that came without its description the one of the old library later, and not again when somebody takes it away here', async () => {
    const { e, old, at } = await start(), alt = () => e.platform.site('demo')!.media('2024/02/oil.png')!.alt, well = instead(old, (u) => (u.pathname.endsWith('/wp/v2/media') ? { status: 500 } : undefined));
    await moveIn(e, { url: at });
    expect(alt()).toBeUndefined();
    well();
    await moveIn(e, { url: at });
    expect(alt()).toBe('Oil');
    await e.ok('media.update', { path: '2024/02/oil.png', alt: '' });
    const chain = old.posts.find((p) => p.id === 101)!;
    Object.assign(chain, { changed: '2024-07-01T08:30:00', html: `${chain.html}<p>And wipe it.</p>` });
    await moveIn(e, { url: at });
    expect(articles(e).get('/guides/repairs/chain')!.fields.body).toContain('And wipe it.');
    expect(alt()).toBeUndefined();
  });

  it('leaves the description of a picture empty that somebody has emptied here, also after an import of before', async () => {
    const { e, old, at } = await start(), site = e.platform.site('demo')!, chain = old.posts.find((p) => p.id === 101)!, alts = () => ['chain.jpg', 'oil.png'].map((x) => site.media(`2024/02/${x}`)!.alt);
    await moveIn(e, { url: at });
    expect(alts()).toEqual(['A chain', 'Oil']);
    // As 1.0.6 has remembered it, which kept nothing of the words of a file.
    for (const [address, x] of new Map(site.metaBelow(`import:${new URL(at).host}:file:`))) { const { said: _, ...was } = JSON.parse(x); site.setMeta(`import:${new URL(at).host}:file:${address}`, JSON.stringify(was)); }
    for (const x of ['chain.jpg', 'oil.png']) await e.ok('media.update', { path: `2024/02/${x}`, alt: '' });
    Object.assign(chain, { changed: '2024-07-01T08:30:00', html: `${chain.html}<p>And wipe it.</p>` });
    expect((await moveIn(e, { url: at })).articles).toMatchObject({ updated: 1 });
    expect(alts()).toEqual([undefined, undefined]);
  });

  it('replaces an article with its pictures, also when they were refused in the same run', async () => {
    const { e, old, at } = await start(), well = instead(old, (u) => (u.pathname.includes('/uploads/') ? { status: 403 } : undefined));
    await moveIn(e, { url: at });
    well();
    expect(await e.ok('import.wordpress', { source: { url: at }, step: 'articles', replace: ['/stories/ride-1'] })).toMatchObject({ updated: 1, pictures: { stored: 3 } });
    expect(articles(e).get('/stories/ride-1')!.fields.body).toContain('src="/media/2024/01/ride-1-1.png"');
  });

  it('keeps two files apart whose names differ only in capitals, also on a computer that does not', async () => {
    const { e, old, at } = await start(), up = '/wp-content/uploads/2023/05', ride = old.posts.find((p) => p.path === '/stories/ride-1/')!, bytes = (name: string) => Buffer.concat([PNG, Buffer.from(name)]);
    ride.html = ['Logo', 'logo', 'LOGO'].map((x) => `<p><img src="${at}${up}/${x}.png" alt="${x}"></p>`).join('');
    instead(old, (u) => (/\/logo\.png$/i.test(u.pathname) ? { status: 200, body: bytes(/(\w+)\.png/.exec(u.pathname)![1]!) } : undefined));
    const shows = () => Object.fromEntries([...(articles(e).get('/stories/ride-1')!.fields.body as string).matchAll(/src="([^"]+)"[^>]* alt="(\w+)"/g)].map((m) => [m[2]!, m[1]!]));
    await moveIn(e, { url: at });
    const places = shows();
    expect(Object.keys(places)).toEqual(['Logo', 'logo', 'LOGO']);
    expect(new Set(Object.values(places).map((x) => x.toLowerCase())).size).toBe(3);
    await e.ok('pages.create', { slug: 'about', title: 'About' });
    await e.ok('publish');
    for (const [name, src] of Object.entries(places)) {
      expect(Buffer.from(await (await e.get(src)).arrayBuffer()).equals(bytes(name)), src).toBe(true);
      const lead = await e.get(`${up}/${name}.png`);
      expect([name, lead.status, lead.headers.get('location')]).toEqual([name, 301, src]);
    }
    await moveIn(e, { url: at });
    expect(shows()).toEqual(places);
  });

  it('gives a server its breaks, and goes on without the files of one that never gives in', async () => {
    // One asks for a break each time, and one takes every request and never answers.
    const { e, old, at } = await start(), pictures = (host: string) => (p: { id: number; html: string }) => { p.html += `<img src="https://${host}/${p.id}.png" alt="">`; };
    old.posts.filter((p) => p.id > 200).forEach(pictures('busy.example'));
    old.posts.filter((p) => p.id < 106).forEach(pictures('tar.example'));
    const { fetcher } = e.platform.ports, real = fetcher.safeFetch.bind(fetcher), now = Date.now, asked: string[] = [], waits: string[] = [];
    let later = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + later);
    fetcher.safeFetch = async (url, o) => {
      const { host } = new URL(url);
      if (!host.endsWith('.example')) return real(url, o);
      asked.push(host);
      if (host === 'busy.example') return { url, status: 503, ok: false, headers: { 'retry-after': '20' }, body: new Uint8Array() };
      // Whatever else is on its way has long come when this one is given up.
      await new Promise((done) => setTimeout(done, 100));
      later += 30_000;
      return fail('fetch_failed', 'No answer.', 'Try again.');
    };
    let calls = 0;
    const r = await moveIn(e, { url: at }, {}, {}, (x) => { calls++; if (x.wait) waits.push(x.why); }).finally(() => clock.mockRestore());
    expect(r.report).toMatchObject({ articles: { here: 25 }, pictures: { stored: 62 } });
    expect(calls).toBeLessThan(20);
    expect(waits).toEqual(['busy.example asks for a break. Make the next call in 20 seconds.', 'busy.example asks for a break. Make the next call in 20 seconds.']);
    // Three times for the first file, and once for each of three more.
    expect(asked.filter((x) => x === 'busy.example')).toHaveLength(6);
    expect(asked.filter((x) => x === 'tar.example').length).toBeLessThan(10);
    expect(r.report.toFinish.find((x: any) => x.path === '/stories/ride-19').missing).toEqual([['https://busy.example/219.png', 'was not asked for, because its server gave HTTP 503 each time', 'We rode 190 kilometres.']]);
  });

  /** `n` articles with one picture each. `broken`: the number of an article whose picture does not come, and how. */
  async function withPictures(n: number, broken: (n: number) => 'circle' | 'cut' | undefined) {
    const { e, old, at } = await start(), up = `${at}/wp-content/uploads/2024/01`, { fetcher } = e.platform.ports, real = fetcher.safeFetch.bind(fetcher);
    old.posts.splice(0, Infinity, ...Array.from({ length: n }, (_, i) => ({ id: i + 1, path: `/a${i + 1}/`, title: `A ${i + 1}`, author: 1, categories: ['stories'], html: `<p>Text ${i + 1}.</p><img src="${up}/ride-${i + 1}-1.png" alt="Ride">` })));
    const how = (url: string) => { const x = /ride-(\d+)-1\./.exec(url)?.[1]; return x ? broken(Number(x)) : undefined; };
    instead(old, (u) => (how(u.href) === 'circle' ? { status: 302, headers: { location: u.href } } : undefined));
    fetcher.safeFetch = (url, o) => (how(url) === 'cut' ? fail('fetch_failed', 'No answer.', 'Try again.') : real(url, o));
    return { e, old, at, missing: (r: any) => (r.report.toFinish as { path: string; missing?: string[][] }[]).flatMap((x) => (x.missing ? [`${x.path} ${x.missing[0]![1]}`] : [])) };
  }
  it.each([['circle', 'leads in a circle'], ['cut', 'no answer']] as const)('does not give up the pictures of a server for a few of them in a row that are dead: %s', async (how, why) => {
    const { e, at, missing } = await withPictures(45, (n) => (n > 10 && n < 16 ? how : undefined)), r = await moveIn(e, { url: at });
    expect([r.report.pictures.stored, missing(r)]).toEqual([40, [11, 12, 13, 14, 15].map((n) => `/a${n} ${why}`)]);
  });

  it('begins the next run with the files that nobody has asked for, where a server had been given up', async () => {
    const { e, at, missing } = await withPictures(40, (n) => (n > 5 && n < 31 ? 'cut' : undefined)), first = await moveIn(e, { url: at });
    expect([first.report.pictures.stored, missing(first).filter((x) => x.endsWith('was not asked for, because its server does not answer')).length]).toEqual([5, 15]);
    const second = await moveIn(e, { url: at });
    expect([second.report.pictures.stored, missing(second).length]).toEqual([15, 25]);
  });

  it('asks for each copy of a picture that an article names, also when the original is gone, and gives an answer only for what was asked', async () => {
    const { e, old, at } = await start(), up = `${at}/wp-content/uploads/2024/05`, there = ['pier-300x200.jpg', 'pier-150x150.jpg', 'chain-150x150.jpg'], body = (n: number) => articles(e).get(`p${n}`)!.fields.body as string;
    const files = { status: 200, body: PNG, headers: { 'content-type': 'image/png' } };
    instead(old, (u) => (/2024\/05|chain/.test(u.pathname) && u.pathname.startsWith('/wp-content/') ? (there.includes(u.pathname.split('/').pop()!) ? files : { status: 404 }) : undefined));
    old.posts.splice(0, Infinity, ...['pier.jpg', 'pier-300x200.jpg', 'pier-150x150.jpg', 'pier-90x90.jpg'].map((name, i) => ({ id: i + 1, path: `/p${i + 1}/`, title: `P ${i + 1}`, author: 1, categories: ['stories'], html: `<p>Text ${i + 1}.</p><img src="${up}/${name}" alt="Pier">` })),
      { id: 5, path: '/p5/', title: 'P 5', author: 1, categories: ['stories'], cover: 501, html: `<p>Text 5.</p><img src="${at}/wp-content/uploads/2024/02/chain-150x150.jpg" alt="Chain">` });
    const r = await moveIn(e, { url: at }), named = (x: any) => x.report.toFinish.flatMap((y: any) => y.missing ?? []);
    expect([2, 3, 5].map((n) => /src="([^"]+)"/.exec(body(n))?.[1])).toEqual([expect.stringMatching(/pier-\d+x\d+\.png$/), expect.stringMatching(/pier-\d+x\d+\.png$/), expect.stringMatching(/chain-150x150\.png$/)]);
    // The first of them names the original alone, before anybody knows a copy of it.
    expect(named(r)).toEqual([[`${up}/pier.jpg`, 'HTTP 404', 'Text 1.']]);
    for (const [address] of named(r)) expect(old.asked.map((x) => at + x.url)).toContain(address);
    // Now one is here, and no picture goes away again.
    const again = await moveIn(e, { url: at });
    expect([named(again), [1, 2, 3, 4, 5].map((n) => body(n).includes('<img')), articles(e).get('p5')!.fields.cover]).toEqual([[], [true, true, true, true, true], expect.stringContaining('chain-150x150')]);
  });

  it('comes to its end also where the work before the first request takes all the time that a call has', async () => {
    const { e, at } = await start(), site = e.platform.site('demo')!, now = Date.now, read = site.loadDraft.bind(site);
    let later = 0, calls = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + later);
    site.loadDraft = (o) => { later += 30_000; return read(o); };
    const r = await moveIn(e, { url: at }, {}, {}, () => { calls++; }).finally(() => clock.mockRestore());
    expect(r.links).toMatchObject({ step: 'links', next: { input: { step: 'report' } } });
    expect(r.report).toMatchObject({ articles: { there: 26, here: 25, notHere: 1 } });
    expect(calls).toBeLessThan(20);
  });

  it('never holds the texts of all articles together, also with a link to the search of the old website', async () => {
    const { e, old, at } = await start(), site = e.platform.site('demo')!, { entries, loadDraft } = site, all: string[] = [];
    old.posts.find((p) => p.id === 103)!.html += `<p>Look for <a href="${at}/?s=wet">wet roads</a>.</p>`;
    let step = 'look';
    const seen = <T extends { fields: Record<string, unknown> }>(list: T[], by: string) => { if (list.filter((x) => x.fields.body).length > 1) all.push(`${step}: ${by}`); };
    site.entries = (type) => { const list = entries.call(site, type); seen(list, `entries ${type}`); return list; };
    site.loadDraft = (o) => { const d = loadDraft.call(site, o); seen(d.entries, 'loadDraft'); return d; };
    const r = await moveIn(e, { url: at }, {}, {}, (x) => { step = `after ${x.step}`; });
    expect(r.report).toMatchObject({ articles: { there: 26, here: 25, notHere: 1 } });
    for (let next: object | undefined = { url: at }; next;) { step = 'import.check'; const x = await e.ok('import.check', next); next = x.next?.cmd === 'import.check' ? x.next.input : undefined; }
    expect(all).toEqual([]);
  });

  it('gives each author an entry of their own, also while nobody says their names, and the names when somebody does', async () => {
    const { e, old, at } = await start(), site = e.platform.site('demo')!, names = () => Object.fromEntries([...articles(e)].map(([path, x]) => [path, site.entry(x.fields.author as string)!.title]));
    // The names are closed, and the public pages do not say them either.
    old.posts.forEach((p, i) => { p.author = 1 + (i % 2); });
    const closed = instead(old, (u) => (u.pathname === '/wp-json/wp/v2/users' ? { status: 403 } : /^\/(?:guides|stories)\//.test(u.pathname) ? { status: 200, body: '<title>x</title>' } : undefined));
    const first = await moveIn(e, { url: at });
    expect(first.look.before.join()).toContain('does not say what its authors are called (HTTP 403');
    expect(first.blog.authors).toMatchObject({ made: 2 });
    expect(new Set(Object.values(names()))).toEqual(new Set(['Slow Rides']));
    const { list } = first.report.authorsWithoutName, [one, two] = list;
    expect([list.length, one.articles + two.articles]).toEqual([2, 25]);
    // As an import left it that gave all of them one entry. One article was changed here since.
    const kept = (id: number) => `import:${new URL(at).host}:author:${id}`, all = [...articles(e).values()], own = all.find((x) => x.fields.author === two.entry)!;
    for (const x of all) if (x.fields.author === two.entry) await e.ok('entries.update', { id: x.id, fields: { author: one.entry } });
    for (const [id, x] of new Map([...site.metaBelow(`import:${new URL(at).host}:article:`)])) { const had = JSON.parse(x), now = site.entry(had.entry)!; site.setMeta(`import:${new URL(at).host}:article:${id}`, JSON.stringify({ ...had, sum: sumOf(now) })); }
    await e.ok('entries.delete', { id: two.entry });
    expect((await e.ok('import.wordpress', { source: { url: at }, step: 'blog' })).authors).toEqual({ made: 0, same: 1, deletedHere: ['#2'] });
    site.setMeta(kept(2), site.meta(kept(1))!);
    site.setMeta(kept(0), site.meta(kept(1))!);
    await e.ok('entries.update', { id: own.id, title: 'My own title' });
    closed();
    const open = instead(old, (u) => (u.pathname === '/wp-json/wp/v2/users' ? { status: 200, headers: { 'x-wp-total': '2' }, body: JSON.stringify([[1, 'mia', 'Mia Holt'], [2, 'jon', 'Jon Berg']].map(([id, slug, name]) => ({ id, name, link: `${at}/author/${slug}/` }))) } : undefined));
    const again = await moveIn(e, { url: at });
    open();
    expect(again.report.authorsWithoutName).toMatchObject({ list: [{ entry: one.entry, articles: 1 }] });
    const wrote = names();
    for (const p of old.posts.filter((x) => articles(e).has(decodeURI(x.path.slice(0, -1))))) expect([p.path, wrote[decodeURI(p.path.slice(0, -1))]]).toEqual([p.path, p.path.includes(own.slug) ? 'Slow Rides' : p.author === 1 ? 'Mia Holt' : 'Jon Berg']);
    expect(site.entry(own.id)).toMatchObject({ title: 'My own title' });
    // Closed once more: what is known stays, and nobody is asked for names that are here.
    instead(old, (u) => (u.pathname === '/wp-json/wp/v2/users' ? { status: 403 } : undefined));
    expect((await moveIn(e, { url: at })).look.before.join()).not.toContain('what its authors are called');
    expect(names()).toEqual(wrote);
  });

  it('takes the words about an author from the data that a page has for search engines, and names those whose words nobody could read', async () => {
    const { e, old, at } = await start(), { answer } = old, site = e.platform.site('demo')!, words = () => Object.fromEntries(site.entries('author').map((x) => [x.title, x.fields.summary ?? ''])), note = (r: any) => r.report.notes?.find((x: string) => x.includes('authors could not be read'));
    const says = (data: string) => { old.answer = (url, authorization) => { const x = answer(url, authorization); return { ...x, body: typeof x.body === 'string' ? x.body.replace('</head>', `${data}</head>`) : x.body }; }; }, person = (name: string, slug?: string, description?: string) => ({ '@type': 'Person', '@id': `${at}/#/schema/person/${name.length}`, name, ...(slug ? { url: `${at}/author/${slug}/` } : {}), ...(description ? { description } : {}) });
    // Nobody says anything: not the list of the users, which is closed, and no page.
    const first = await moveIn(e, { url: at });
    expect(note(first)).toBe('Whether the old website has some words about its authors could not be read: Mia Holt, Jon Berg. If it shows them below their articles, write them here under Blog, Authors, "Short bio".');
    // Somebody writes them for one. Then the pages say those of both, and what stands here stays.
    await e.ok('entries.update', { id: site.entries('author').find((x) => x.title === 'Jon Berg')!.id, fields: { summary: 'Mine.' } });
    expect(note(await moveIn(e, { url: at }))).toContain('could not be read: Mia Holt. If');
    says(`<script type="application/ld+json">{"broken</script>\n<SCRIPT data-x='1' type='application/ld+json'>${JSON.stringify([{ '@context': 'https://schema.org', '@type': 'BlogPosting', author: person('MIA HOLT', undefined, 'Mia rides &amp; writes.\nSlowly.') }, person('Somebody', 'jon', 'Jon mends.')])}</SCRIPT>`);
    expect(note(await moveIn(e, { url: at }))).toBeUndefined();
    expect(words()).toEqual({ 'Mia Holt': 'Mia rides & writes. Slowly.', 'Jon Berg': 'Mine.' });
    // The data of Yoast has all the words that there are, so of somebody without any nothing is missing.
    const { e: other, at: there, old: one } = await start(), plain = one.answer;
    one.answer = (url, authorization) => { const x = plain(url, authorization); return { ...x, body: typeof x.body === 'string' ? x.body.replace('</head>', `<script type="application/ld+json" class="yoast-schema-graph">${JSON.stringify({ '@graph': [{ '@type': ['Person', 'Organization'], name: 'Mia Holt', description: 'Mia rides.' }, { '@type': 'Person', name: 'Jon Berg' }] })}</script></head>`) : x.body }; };
    expect(note(await moveIn(other, { url: there }))).toBeUndefined();
    expect(other.platform.site('demo')!.entries('author').map((x) => [x.title, x.fields.summary ?? '']).sort()).toEqual([['Jon Berg', ''], ['Mia Holt', 'Mia rides.']]);
  });

  it('leaves out an article that nobody can read, by its name and with the reason, and brings the others', async () => {
    const { e, old, at } = await start();
    old.posts.find((p) => p.id === 104)!.html = `${'<div>'.repeat(600)}Slowly.`;
    expect((await moveIn(e, { url: at })).report).toMatchObject({ articles: { there: 26, here: 24, notHere: 2 }, notHere: [{ path: '/guides/xe-đạp', title: 'Xe đạp', why: expect.stringContaining('512 elements stand inside each other'), fix: expect.stringContaining('"skip":[104]') }, { path: '/stories/secret' }] });
  });

  it('leads the year, month and day pages of articles that stay behind on like all others, and names those that nobody leads on', async () => {
    const { e, old, at } = await start(), source = { url: at }, site = e.platform.site('demo')!, days = new Map([[104, '2016-05-03'], [106, '2017-12-04'], [108, '2018-02-09'], [205, '2019-03-01']]);
    for (const p of old.posts) if (days.has(p.id)) p.date = `${days.get(p.id)}T00:30:00`;
    // One is left out, one has a password, the old server does not give the third, and nobody can read the last.
    old.posts.find((p) => p.id === 205)!.html = '<div>'.repeat(600);
    instead(old, (u) => (/^(?:10\/1|1\/7)$/.test(listOf(u) ?? '') && u.search.includes('content') ? { status: 500 } : undefined));
    const lists = [...days.values()].flatMap((day) => [day.slice(0, 4), day.slice(0, 7), day].map((x) => `/${x.replaceAll('-', '/')}`)), leads = async (path: string) => (await e.get(`${path}/`)).headers.get('location');
    const missing = async () => (await e.ok('import.check', { url: at })).nowhere.find((x: any) => x.kind === 'dates')?.addresses;
    expect((await moveIn(e, source, { skip: [104] })).report.articles).toEqual({ there: 26, here: 22, leftOut: 1, notHere: 3 });
    await e.ok('publish', { force: true });
    for (const path of lists) expect(await leads(path), path).toBe('/journal/');
    expect(await missing()).toBeUndefined();
    for (const from of ['/2016/05', '/2017']) await e.ok('redirects.delete', { from });
    expect((await missing()).sort()).toEqual(['/2016/05', '/2016/05/03', '/2017']);
    // An import of before did not keep these days. Nothing asks for them then, and the next run fills them in.
    for (const { key, value } of site.db.all<{ key: string; value: string }>("SELECT key, value FROM meta WHERE key LIKE 'import:%:left:%' OR key LIKE 'import:%:refused:%'")) { const { date, ...was } = JSON.parse(value); expect(date, key).toMatch(/^201\d-/); site.setMeta(key, JSON.stringify(was)); }
    expect(await missing()).toBeUndefined();
    await moveIn(e, source);
    expect(await missing()).toBeUndefined();
    expect(site.redirect('/2016/05')).toMatchObject({ to: '/journal/', code: 301 });
  });

  it('keeps the links to an article that could not come yet, when somebody takes out those to pages that are not here', async () => {
    const { e, old, at } = await start(), source = { url: at }, tires = old.posts.find((p) => p.id === 102)!, { html } = tires, text = () => (articles(e).get('/guides/repairs/chain')!.fields.body as string).split('</figure>')[1];
    tires.html = '<div>'.repeat(600);
    await moveIn(e, source);
    expect(await e.ok('import.wordpress', { source, step: 'links', remove: true })).toMatchObject({ takenOut: 1, toBuild: [{ path: '/guides/tires', waits: true }, { path: '/guides/tyres', waits: true }], removed: [{ path: '/about' }] });
    expect(text()).toContain('See <a href="/guides/tires#pressure">the tires</a>, <a href="/stories/lamp">the lamp</a>, who we are, <a href="/guides/tyres">an old guide</a>, an old offer');
    tires.html = html;
    await moveIn(e, source);
    expect(text()).toContain('See <a href="/guides/tires">the tires</a>, <a href="/stories/lamp">the lamp</a>, who we are, <a href="/guides/tires">an old guide</a>, an old offer');
    // Whoever leaves it out does without it.
    await moveIn(e, source, { skip: [103] });
    await e.ok('entries.delete', { id: articles(e).get('/stories/lamp')!.id });
    expect(await e.ok('import.wordpress', { source, step: 'links', remove: true })).toMatchObject({ takenOut: 1, toBuild: [], removed: [{ path: '/stories/lamp' }] });
  });

  it('says that a publish waits for the links for which it does, and names the others apart', async () => {
    const { e, old, at } = await start(), source = { url: at }, step = async (more: object = {}) => e.ok('import.wordpress', { source, step: 'links', ...more }), paths = (x: any[] = []) => x.map((l) => l.path).sort();
    const broken = async () => { const r = await e.ok('validate'), of = (list: any[], code: string) => [...new Set(list.flatMap((x) => (x.code === code ? [x.data.to.split('#')[0]] : [])))].sort(); return { errors: of(r.errors, 'broken_link'), warnings: of(r.warnings, 'broken_link'), gone: of(r.warnings, 'link_gone') }; };
    old.posts.find((p) => p.id === 203)!.html = `<p>See <a href="${at}/stories/ride-1/">one</a>, <a href="${at}/?p=202">two</a> and <a href="${at}/about/">us</a>.</p>`;
    await moveIn(e, source, { skip: [201, 202] });
    // The short address of an article that was left out leads to the one that it had, and nothing is there.
    const first = await step();
    expect([paths(first.toBuild), paths(first.deadLinks)]).toEqual([['/about', '/stories/ride-1'], ['/?p=202']]);
    expect(await broken()).toEqual({ errors: ['/about', '/stories/ride-1'], warnings: ['/?p=202'], gone: [] });
    expect(first.hint).toMatch(/until then publish waits for them\. deadLinks lead to what is said to be gone here, .*publish does not wait/);
    await e.ok('redirects.set', { redirects: ['/stories/ride-1', '/about'].map((from) => ({ from, code: 410 })) });
    const then = await step();
    expect([then.toBuild, paths(then.deadLinks)]).toEqual([[], ['/?p=202', '/about', '/stories/ride-1']]);
    expect(then.hint).not.toContain('toBuild');
    expect(await broken()).toEqual({ errors: [], warnings: ['/?p=202'], gone: ['/about', '/stories/ride-1'] });
    // Also while the old website does not say what is there.
    const silent = instead(old, (u) => (/^\/(?:wp-|$)/.test(u.pathname) && !u.search.startsWith('?p=') ? undefined : { status: 500 })), site = e.platform.site('demo')!;
    site.db.run('DELETE FROM meta WHERE key LIKE ?', `import:${new URL(at).host}:link:%`);
    const quiet = await step();
    expect([quiet.toBuild, paths(quiet.notReached), paths(quiet.deadLinks)]).toEqual([[], ['/?p=202'], ['/about', '/stories/ride-1']]);
    silent();
    expect(paths((await step({ remove: true })).removed)).toEqual(['/?p=202', '/about', '/stories/ride-1']);
    expect(await broken()).toEqual({ errors: [], warnings: [], gone: [] });
  });

  it('names a link as taken out only with the articles that have lost it', async () => {
    const { e, old, at } = await start(), source = { url: at }, text = (path: string) => articles(e).get(path)!.fields.body as string, link = `<p>See <a href="${at}/about/">us</a> and <a href="${at}/team/">them</a>.</p>`;
    old.pages.push({ id: 4, path: '/team/', title: 'Team', html: '<p>Two.</p>' });
    old.posts.find((p) => p.id === 201)!.html = link;
    old.posts.find((p) => p.id === 202)!.html = `<p>See <a href="${at}/about/">us</a>.</p>`;
    await moveIn(e, source);
    const { id } = articles(e).get('/stories/ride-1')!;
    await e.ok('entries.update', { id, title: 'My ride' });
    const r = await e.ok('import.wordpress', { source, step: 'links', remove: true });
    expect(r.removed).toEqual([{ path: '/about', articles: 2, in: ['/guides/repairs/chain', '/stories/ride-2'] }]);
    expect(r).toMatchObject({ takenOut: 2, changedHere: [{ entry: id, title: 'My ride', links: ['/about', '/team'] }] });
    expect([text('/stories/ride-1'), text('/stories/ride-2')]).toEqual(['<p>See <a href="/about">us</a> and <a href="/team">them</a>.</p>', '<p>See us.</p>']);
  });

  it('keeps the links to an article that no list has shown, because another one went away meanwhile', async () => {
    const { e, old, at } = await start(), text = () => articles(e).get('/stories/ride-9')!.fields.body as string, link = '<a href="/stories/ride-14">ride 14</a>';
    old.posts.find((p) => p.id === 209)!.html = `<p>See <a href="${at}/stories/ride-14/">ride 14</a>, <a href="${at}/about/">us</a> and <a href="${at}/gone/">more</a>.</p>`;
    allow(e, 40);
    let first = true;
    const r = await moveIn(e, { url: at }, {}, {}, (x) => { if (x.step === 'articles' && first) { first = false; old.posts.splice(old.posts.findIndex((p) => p.id === 201), 1); } });
    expect(r.report.notHere).toMatchObject([{ path: '/stories/secret' }, { path: '/stories/ride-14' }]);
    const links = await e.ok('import.wordpress', { source: { url: at }, step: 'links', remove: true });
    expect(links.toBuild).toMatchObject([{ path: '/stories/ride-14', waits: true }]);
    expect(links.removed).toEqual([{ path: '/about', articles: 2, in: ['/guides/repairs/chain', '/stories/ride-9'] }]);
    expect(text()).toBe(`<p>See ${link}, us and more.</p>`);
    // What the report needs too is asked for once.
    old.asked.length = 0;
    const again = await moveIn(e, { url: at });
    const names = old.asked.map((x) => x.url).filter((x) => /orderby=id.*title.*per_page=100/.test(x));
    expect(names.length && names).toEqual([...new Set(names)]);
    expect([again.report.articles.here, text()]).toEqual([24, `<p>See ${link}, us and more.</p>`]);
  });

  it('takes a link out only where the old website has nothing at its address, and says of which article', async () => {
    const { e, old, at } = await start(), html = `<p>Read <a href="${at}/?p=999">what nobody has</a>.</p>`;
    // The short address of nothing is no home page.
    old.posts.push({ id: 300, path: '/stories/short/', title: 'Short', author: 1, categories: ['stories'], html });
    const none = instead(old, (u) => (u.searchParams.get('p') === '999' ? { status: 404 } : undefined));
    expect((await moveIn(e, { url: at })).links).toMatchObject({ takenOut: 2, toBuild: [{ path: '/about' }], removed: [{ path: '/gone', status: 404, articles: 1, in: ['/guides/repairs/chain'] }, { path: '/?p=999', in: ['/stories/short'] }] });
    old.posts.pop();
    none();
    // A copy that finds none of its own pages either.
    const seen = async (page: Answer | undefined, source: object = { url: at }) => {
      const { e: other } = await start(), end = page ? instead(old, (u) => (/^\/(?:wp-|$)/.test(u.pathname) ? undefined : page)) : () => {};
      const { links } = await moveIn(other, source).finally(end);
      return { links, text: articles(other).get('/guides/repairs/chain')!.fields.body as string, seo: articles(other).get('/guides/repairs/chain')!.seo };
    };
    const lost = await seen({ status: 404 });
    expect(lost.links).toMatchObject({ takenOut: 0, toBuild: [{ path: '/about', status: 404 }], notReached: [{ path: '/guides/tyres', status: 404 }, { path: '/gone', status: 404 }] });
    expect(lost.links.removed).toBeUndefined();
    for (const x of ['/about', '/gone', '/guides/tyres']) expect(lost.text).toContain(`<a href="${x}">`);
  });

  it('says in the check that an import has stopped in the middle, and gives up no address before its end', async () => {
    const { e, old, at } = await start(), check = async (x: Env) => { let r: any = await x.ok('import.check', { url: at }); while (r.done === false) r = await x.ok('import.check', r.next.input); return r; };
    const call = async (input: object) => (await e.ok('import.wordpress', { source: { url: at }, ...input })).next.input, files: number[] = [];
    allow(e, 60);
    expect(await call(await call(await call({})))).toMatchObject({ step: 'articles', page: 3 });
    // A look at what is new changes nothing about that.
    for (const again of [false, true]) {
      if (again) await call({});
      const half = await check(e);
      expect(half.unfinished).toBe(`The import of this website has stopped at its step "articles", so nobody can say yet which addresses lead nowhere. Go on with it, and make this check at its end: import.wordpress {"source":{"url":"${at}"},"step":"articles"${again ? '' : ',"page":3'}}.`);
      expect(half.hint).toBeUndefined();
      expect(half.nowhere.map((x: any) => x.kind)).toEqual(expect.arrayContaining(['files', 'pages']));
      for (const x of half.nowhere) expect(x.answer).toBe('Look at these again when the import has come to its end.');
      files.push(half.groups.files.missing);
    }
    await moveIn(e, { url: at });
    const end = await check(e);
    expect(end.unfinished).toBeUndefined();
    expect(end.nowhere.find((x: any) => x.kind === 'pages').answer).toContain('"code":410');
    // What came after the first check is looked at too.
    expect(end.groups.files.missing).toBeUndefined();
    expect(end.groups.files.redirect).toBeGreaterThan(files[0]!);
    // From a file: its next call has the name of the old website.
    const { e: other } = await start(), { source } = await sent(other, old.xml()), file = new URL(at).host;
    await other.ok('import.wordpress', { source });
    await other.ok('import.wordpress', { source: { file }, step: 'blog' });
    expect((await other.ok('import.wordpress', { source: { file }, step: 'articles', pictures: false })).next.input).toMatchObject({ step: 'redirects' });
    expect((await check(other)).unfinished).toContain(`: import.wordpress {"source":{"file":"${file}"},"step":"redirects"}.`);
  });

  it('takes nothing from a page of Keelzen where the domain of the old website leads here already', async () => {
    const { e, old, at } = await start(), ours = '<!doctype html><html lang="en"><head><title>Not found | New</title><meta name="description" content="New."><meta name="robots" content="noindex"><script src="/_kz/js/site.0.js" defer></script></head><body></body></html>';
    const file = await sent(e, old.xml());
    instead(old, (u) => (u.pathname.startsWith('/wp-') ? undefined : { status: u.pathname === '/' ? 200 : 404, body: ours }));
    expect((await e.run('import.wordpress', { source: { url: at } }) as any).error).toMatchObject({ code: 'import_elsewhere', message: expect.stringContaining('Keelzen answers there by now') });
    const r = await moveIn(e, file.source);
    expect(r.look.before).toContainEqual(expect.stringContaining('does not give anything (Keelzen answers there by now)'));
    expect(r.links).toMatchObject({ takenOut: 0, notReached: [{ path: '/guides/tyres' }, { path: '/gone', status: 'Keelzen answers there by now' }] });
    // The file itself says that about this one.
    expect([...articles(e).values()].filter((x) => x.seo?.noindex || /New/.test(JSON.stringify(x.seo ?? {}))).map((x) => x.slug)).toEqual(['tires']);
  });

  it('brings an odd article too, and names what of it does not fit here', async () => {
    const { e, old, at } = await start(), odd = (id: number, fields: Record<string, unknown>) => { old.posts.find((p) => p.id === id)!.odd = fields; };
    const nowhere = '0000-00-00T00:00:00', long = `/stories/${'a'.repeat(600)}`;
    odd(201, { content: null });
    odd(202, { title: { rendered: 2024 }, slug: null, excerpt: null, categories: null, tags: 'none', author: 'mia', featured_media: 'x' });
    odd(203, { yoast_head_json: { title: 5, description: { a: 1 }, robots: 7, canonical: [] } });
    odd(204, { date: nowhere, date_gmt: nowhere, modified_gmt: '2021-02-03T04:05:06' });
    odd(205, { date: '2024-02-31T25:61:00', date_gmt: null, modified_gmt: null });
    odd(206, { title: { rendered: `${'a'.repeat(199)}\u{1F6B2} and a word` } });
    odd(207, { title: null });
    odd(208, { link: `${at}${long}/` });
    odd(209, { link: '', slug: 'without-an-address' });
    const r = (await moveIn(e, { url: at })).report, of = (path: string) => r.toFinish.find((x: any) => x.path === path)?.lost;
    expect(r).toMatchObject({ articles: { there: 26, here: 24, notHere: 2 }, notHere: [{ path: '/stories/secret' }, { path: '/stories/ride-1', why: 'It has no text there.', fix: expect.stringContaining('"skip":[201]') }], left: { title: 2, date: 2, address: 1 } });
    expect(articles(e).get('/stories/ride-2')).toMatchObject({ title: '2024' });
    expect(articles(e).get('/stories/ride-4')).toMatchObject({ date: '2021-02-03T04:05:06Z' });
    expect(of('/stories/ride-4')).toEqual([{ kind: 'date', what: expect.stringContaining('it has the day of its last change') }]);
    expect(of('/stories/ride-5')).toEqual([{ kind: 'date', what: expect.stringMatching(/2024-02-31.*on which it came here/) }]);
    expect(articles(e).get('/stories/ride-6')!.title).toBe('a'.repeat(199));
    expect(of('/stories/ride-6')).toEqual([{ kind: 'title', what: 'it has 212 letters, and the first 200 are here' }]);
    expect(of('/stories/ride-7')).toEqual([{ kind: 'title', what: 'there is none, so it is called #207 here' }]);
    expect(of(long)).toEqual([{ kind: 'address', what: expect.stringContaining('500 are the most here') }]);
    // Its old address leads on.
    expect(e.platform.site('demo')!.redirect(long)?.to).toMatch(/^\/blog\/|^\/journal\/|^\//);
    expect(articles(e).get('without-an-address')).toBeTruthy();
  });

  it('reads a file whatever stands in its fields, and says when what it has read is gone', async () => {
    const { e } = await start(), { blob } = e.platform.ports, room = { memory: 1e8, whole: 1e9 }, read = (all: object) => keepFiles(blob, 'demo', [(async function* () { yield new TextEncoder().encode(JSON.stringify(all)); })()], room);
    const odd = [null, true, 7, -1.5, 1e300, '', 'x', '2024-02-31T10:00:00', [], [null, 5, 'a', {}, [[]]], {}, { rendered: 5 }, { rendered: null, raw: [] }, { title: {}, robots: { a: { b: [] } }, canonical: 3 }];
    const usual = { id: 1, link: 'https://example.com/a', slug: 'a', title: 'A', content: '<p>A.</p>' }, fields = 'id slug link date date_gmt modified_gmt title content excerpt author featured_media categories tags yoast_head_json aioseo_head_json head old_slugs'.split(' ');
    const posts = fields.flatMap((f, i) => odd.map((x, j) => ({ ...usual, id: 1000 + 100 * i + j, link: `https://example.com/${f}-${j}`, [f]: x })));
    const blog = await read({ posts, pages: posts.slice(0, 40).map((x) => ({ ...x, id: x.id && 9000 })), categories: [...odd, ...odd.map((name) => ({ id: name, slug: 'x', name, parent: name, link: name }))], tags: odd, users: [...odd, { id: 7, name: 5, link: {}, avatar_urls: [] }], media: odd.map((x) => ({ id: x, source_url: x, alt_text: x })), index: { home: 'https://example.com', name: 7, gmt_offset: 'x', timezone_string: {}, language: [], posts_per_page: '6' }, blocks: { 1: 5, 2: 'b' }, other: { shop_order: 'many', book: 3 }, comments: 'x' });
    expect(blog).toMatchObject({ articles: posts.length, name: '7', perPage: 6, other: { book: 3 } });
    const source = fileSource(blob, 'demo', blog), all = [];
    for (let n = 1, ten = await source.articles(n); ten!.length; ten = await source.articles(++n)) all.push(...ten!);
    expect(all.length).toBe(posts.length);
    expect(new Set(all.map((a) => a.id)).size).toBe(posts.length);
    for (const a of all) expect([typeof a.title, typeof a.html, typeof a.slug, Number.isNaN(Date.parse(a.date ?? '2024'))], JSON.stringify(a)).toEqual(['string', 'string', 'string', false]);
    await blob.delete((await blob.list('sites/demo/imports/')).filter((x) => /\/0+2\.json$/.test(x))[0]!);
    await expect(source.articles(2)).rejects.toMatchObject({ code: 'import_not_begun', fix: expect.stringContaining('Send the file again') });
    expect(await source.articles(1)).toHaveLength(10);
  });

  it('names an article at which it fails itself, and stops where the host does', async () => {
    const { e, at } = await start(), site = e.platform.site('demo')!, { putEntry } = site, breaks = (error: Error) => { site.putEntry = (by, x) => { if (x.title === 'Ride 5') throw error; return putEntry.call(site, by, x); }; };
    breaks(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }));
    await e.ok('import.wordpress', { source: { url: at } });
    await e.ok('import.wordpress', { source: { url: at }, step: 'blog' });
    expect(await e.run('import.wordpress', { source: { url: at }, step: 'articles', page: 2 })).toMatchObject({ ok: false, error: { code: 'internal', message: expect.stringContaining('no space left') } });
    breaks(new TypeError('x is not a function'));
    expect((await moveIn(e, { url: at })).report).toMatchObject({ articles: { there: 26, here: 24, notHere: 2 }, notHere: [{ path: '/stories/secret' }, { path: '/stories/ride-5', title: 'Ride 5', why: expect.stringContaining('x is not a function'), fix: expect.stringContaining('issues') }] });
    site.putEntry = putEntry;
    expect((await moveIn(e, { url: at })).report.articles).toEqual({ there: 26, here: 25, notHere: 1 });
  });

  it('leaves alone what somebody saves while it works', async () => {
    const { e, old, at } = await start(), site = e.platform.site('demo')!, source = { url: at };
    await moveIn(e, source);
    const { id } = articles(e).get('/guides/repairs/chain')!, versions = () => site.db.get<{ n: number }>("SELECT count(*) AS n FROM revisions WHERE entity_id=? AND actor<>'ed'", id)!.n;
    await e.ok('import.wordpress', { source, step: 'articles', replace: ['/guides/repairs/chain'] });
    // Somebody corrects the article while the old website is asked where its links lead.
    const before = versions(), edit = () => { const x = site.entry(id)!; if (x.title !== 'Mine') site.putEntry('ed', { ...x, title: 'Mine', fields: { ...x.fields, summary: 'My words.' } }); return undefined; };
    instead(old, (u) => (u.pathname === '/gone/' ? edit() : undefined));
    expect((await e.ok('import.wordpress', { source, step: 'links' })).changedHere).toMatchObject([{ entry: id, title: 'Mine', links: expect.arrayContaining(['/gone']) }]);
    expect(site.entry(id)).toMatchObject({ title: 'Mine', fields: { summary: 'My words.' } });
    expect(versions()).toBe(before);
  });

  it('gives user and key to the old website alone, wherever its address leads', async () => {
    const { e } = await start(), site = e.platform.site('demo')!, { fetcher } = e.platform.ports, home = 'https://www.example.com', old = oldBlog(home, { closed: true }), signedIn = new Set<string>();
    let leads = home;
    fetcher.safeFetch = async (url, o) => {
      const u = new URL(url), front = u.pathname === '/' && !u.search, sent = (o?.headers as Record<string, string> | undefined)?.authorization, a = old.answer(home + u.pathname + u.search, sent);
      if (sent) signedIn.add(u.origin);
      return { url: front ? `${leads}/` : url, status: a.status, ok: a.status < 400, headers: a.headers, body: new Uint8Array(Buffer.from(a.body)) };
    };
    const look = (url: string, more: object = { user: 'mia', key: 'let me in' }) => e.run('import.wordpress', { source: { url, ...more } });
    // Another website, another port of the same one, and the way back to http, where everybody can read along.
    for (const [from, to] of [['https://old.example', home], ['https://example.com:8443', home], ['https://example.com', 'http://www.example.com']] as const) {
      leads = to;
      expect(await look(from), from).toMatchObject({ ok: false, error: { code: 'import_elsewhere', message: expect.stringContaining(`${from} leads to ${to === home ? 'another website: ' : ''}${to}`) } });
      expect(site.secret(`import:${new URL(from).host}`)).toBeUndefined();
    }
    expect([...signedIn]).toEqual([]);
    // Its own main address, with www and https. The key is remembered for the next calls, and goes no other way then either.
    leads = home;
    expect(await look('http://example.com')).toMatchObject({ ok: true, data: { website: { address: home }, found: { articles: 26 } } });
    expect(await look('example.com', {})).toMatchObject({ ok: true });
    expect([...signedIn]).toEqual([home]);
    leads = 'http://www.example.com';
    expect(await look('example.com', {})).toMatchObject({ ok: false, error: { code: 'import_closed' } });
    expect([...signedIn]).toEqual([home]);
  });

  it('import.check names what it could not read, comes to its end all the same, and reads it when it is told to', async () => {
    const { e, old, at } = await start(), calls = async (input: object) => { let n = 1, r = await e.ok('import.check', { url: at, ...input }); for (; r.done === false && n < 9; n++) r = await e.ok('import.check', r.next.input); return { ...r, calls: n }; };
    const names = (u: URL) => u.pathname === '/wp-json/wp/v2/posts' && u.searchParams.get('per_page') === '100' && u.searchParams.get('orderby') === 'id', sitemap = (name: string) => `${at}/${name}-sitemap.xml`;
    let stumbled = false;
    let well = instead(old, (u) => (u.pathname === '/post-sitemap.xml' || names(u) ? { status: 500 } : u.pathname === '/product-sitemap.xml' ? { status: 503, headers: { 'retry-after': '20' } } : u.pathname === '/page-sitemap.xml' ? { status: 200, body: '<h1>Checking your browser</h1>' }
      : u.pathname === '/category-sitemap.xml' && !stumbled ? (stumbled = true, { status: 502 }) : undefined));
    // Nothing has come over yet, and what the look knows leads nowhere.
    await e.ok('import.wordpress', { source: { url: at } });
    const first = await calls({});
    first.notRead.list.sort();
    expect(first.notRead.list).toEqual([[sitemap('page'), 'is no sitemap'], [sitemap('post'), 'HTTP 500'], [sitemap('product'), 'HTTP 503'], [`${at}/wp-json/`, 'does not give its articles']]);
    expect(first).toMatchObject({ calls: 3, groups: { categories: { missing: 4 } } });
    expect(first.groups.articles).toBeUndefined();
    well();
    // Read once: also what could not be read is asked for again only when somebody says so.
    old.asked.length = 0;
    expect((await calls({})).notRead.list.sort()).toEqual(first.notRead.list);
    expect(old.asked).toEqual([]);
    const all = await calls({ fresh: true });
    expect(all).toMatchObject({ groups: { articles: { missing: 26 }, products: { missing: 2 } } });
    expect(all.notRead).toBeUndefined();

    // Its sitemaps never answer, however long somebody waits. The list of its articles does.
    const { fetcher } = e.platform.ports, real = fetcher.safeFetch.bind(fetcher), now = Date.now;
    let later = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + later);
    fetcher.safeFetch = async (url, o) => { if (!/robots|sitemap/.test(url)) return real(url, o); later += 15_000; return fail('fetch_failed', 'No answer.', 'Try again.'); };
    const silent = await calls({ fresh: true }).finally(() => { clock.mockRestore(); fetcher.safeFetch = real; });
    expect(silent).toMatchObject({ calls: expect.any(Number), notRead: { list: [['its sitemaps', 'no answer']] }, groups: { articles: { missing: 26 } } });
    // Of a website that nobody has imported and that says nothing no address is guessed.
    expect(await calls({ url: 'http://127.0.0.1:9' })).toMatchObject({ calls: 2, addresses: 0, missing: 0, notRead: { list: [['its sitemaps', 'no answer']] }, hint: expect.stringContaining('its sitemaps could not be read') });
    // Without any trouble nothing is said.
    well = instead(old, () => undefined);
    expect((await calls({ fresh: true })).notRead).toBeUndefined();
    well();
  });

  it('makes many tags without a look at all entries for each, and lets others go first in between', async () => {
    const { e, old, at } = await start(), blog = async () => e.ok('import.wordpress', (await e.ok('import.wordpress', { source: { url: at } })).next.input), many = (from: number) => {
      old.tags.push(...Array.from({ length: 150 }, (_, i) => ({ id: 1000 + from + i, slug: `tag-${from + i}`, name: `Tag ${from + i}` })));
      old.posts.find((x) => x.id === 201)!.tags = old.tags.map((x) => x.slug);
    };
    many(0);
    const looks = vi.spyOn(Site.prototype, 'outlines'), timer = vi.spyOn(globalThis, 'setTimeout'), { tags } = await blog(), n = looks.mock.calls.length, turns = timer.mock.calls.filter(([, ms]) => ms === 0).length;
    for (const x of [looks, timer]) x.mockRestore();
    expect(tags).toEqual({ made: 152 });
    expect(turns).toBeGreaterThan(3);
    expect(n).toBeLessThan(50);
    // What stands here at the address of one keeps no other back.
    many(150);
    const { id: parent } = await e.ok('pages.create', { slug: 'label', title: 'Labels' });
    await e.ok('pages.create', { slug: 'tag-170', title: 'Mine', parent });
    await e.ok('entries.create', { type: 'tag', title: 'Mine too', slug: 'tag-180' });
    expect(await blog()).toMatchObject({ tags: { made: 148, same: 152, alreadyThere: ['/label/tag-180'] }, refused: [{ path: '/label/tag-170', title: 'Tag 170', why: expect.stringContaining('is in use by the page') }] });
  });

  it('looks at all entries once for a page of the list and not for each of its articles, and one that is refused keeps none of them back', async () => {
    const { e, old, at } = await start(), articles = async () => { const next = (await e.ok('import.wordpress', (await e.ok('import.wordpress', { source: { url: at } })).next.input)).next.input, looks = vi.spyOn(Site.prototype, 'outlines'), r: any = await e.ok('import.wordpress', next), n = looks.mock.calls.length; looks.mockRestore(); return { ...r, looks: n }; };
    const first = await articles();
    expect(first).toMatchObject({ progress: '26 of 26', made: 25, refused: [{ path: '/stories/secret' }] });
    expect(first.looks).toBeLessThan(12);
    expect(await e.ok('import.wordpress', { source: { url: at }, step: 'articles', page: 9999 })).toMatchObject({ progress: '26 of 26', made: 0 });
    const { id: parent } = await e.ok('pages.create', { slug: 'stories', title: 'Stories' });
    await e.ok('pages.create', { slug: 'trip-3', title: 'Mine', parent });
    for (let i = 1; i <= 9; i++) old.posts.push({ id: 300 + i, path: `/stories/trip-${i}/`, title: `Trip ${i}`, author: 1, categories: ['stories'], html: `<p>Trip ${i}.</p>` });
    expect(await articles()).toMatchObject({ made: 8, same: 25, refused: [{ path: '/stories/secret' }, { path: '/stories/trip-3', why: expect.stringContaining('is in use by the page') }] });
  });

  it('gives the links of many articles their new targets in as many calls as that takes, and lets others go first in between', async () => {
    const { e, old, at } = await start(), rides = old.posts.filter((p) => p.id > 200), now = Date.now, { putEntry } = Site.prototype;
    for (const p of rides) p.html += `<p><a href="${at}/guides/tyres/">Our tires</a></p>`;
    let next = (await e.ok('import.wordpress', { source: { url: at } })).next.input, ahead = 0;
    while (next.step !== 'links') next = (await e.ok('import.wordpress', next)).next.input;
    // Each text takes eight seconds.
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + ahead), timer = vi.spyOn(globalThis, 'setTimeout'), led: number[] = [];
    const slow = vi.spyOn(Site.prototype, 'putEntry').mockImplementation(function (this: Site, ...of) { ahead += 8000; return putEntry.apply(this, of); });
    while (next.step === 'links') { const r = await e.ok('import.wordpress', next); led.push(r.ledOn); next = r.next.input; }
    const turns = timer.mock.calls.filter(([, ms]) => ms === 0).length;
    for (const x of [clock, timer, slow]) x.mockRestore();
    expect([next.step, led.length, led.reduce((a, b) => a + b)]).toEqual(['report', 7, rides.length + 2]);
    expect(turns).toBeGreaterThan(rides.length - led.length);
    for (const p of rides) expect(articles(e).get(p.path.replace(/\/$/, ''))!.fields.body).toContain('<a href="/guides/tires">Our tires</a>');
  });

  it('ends where a list of the old website has no end, and says which one it is', async () => {
    const { e, old, at } = await start(), look = async () => { let r: any = await e.run('import.wordpress', { source: { url: at } }); for (calls = 1; r.data?.finished === false; calls++) r = await e.run(r.data.next.cmd, r.data.next.input); return r; };
    const tags = (page: number, long: number) => Array.from({ length: 100 }, (_, i) => ({ id: page * 100 + i, slug: `t${page * 100 + i}`, name: 'Tag', description: 'x'.repeat(long), count: 1 }));
    let calls = 0, long = 1;
    const plugin = () => instead(old, (u) => (u.pathname === '/wp-json/wp/v2/tags' ? { status: 200, body: JSON.stringify(tags(Number(u.searchParams.get('page')), long)) } : undefined)), off = plugin();
    // Over as many calls as it takes.
    allow(e, 100);
    expect(await look()).toMatchObject({ ok: false, error: { code: 'import_too_big', message: expect.stringContaining(' has more than the first 40000 tags'), fix: expect.stringMatching(/export file[\s\S]*a plugin there/) } });
    expect(calls).toBeGreaterThan(3);
    // Somebody has switched the plugin off.
    off();
    expect((await look()).data.found.tags).toBe(2);
    plugin();
    // Or where this host has no more room for them.
    allow(e, undefined);
    long = 1000;
    e.platform.ports.maxApiBody = 500_000;
    old.asked.length = 0;
    expect((await look()).error.code).toBe('import_too_big');
    expect(old.asked.filter((x) => x.url.includes('/tags')).length).toBeLessThan(15);
  });

  it('import.check ends where the sitemaps of a website have no end, and names what it has left out', async () => {
    const { e, old, at } = await start(), xml = (tag: string, paths: string[]) => ({ status: 200, body: `<${tag}>${paths.map((x) => `<loc>${at}${x}</loc>`).join('')}</${tag}>` });
    instead(old, ({ pathname }) => {
      const [, kind, n] = /^\/(more|pages)-(\d+)\.xml$/.exec(pathname) ?? [];
      return pathname === '/robots.txt' ? { status: 200, body: `Sitemap: ${at}/more-0.xml` } : kind === 'more' ? xml('sitemapindex', [`/pages-${n}.xml`, `/more-${Number(n) + 1}.xml`]) : kind ? xml('urlset', Array.from({ length: 200 }, (_, i) => `/p-${n}-${i}`)) : undefined;
    });
    e.platform.ports.maxApiBody = 20_000;
    let calls = 1, r = await e.ok('import.check', { url: at });
    for (; r.done === false && calls < 5; calls++) r = await e.ok('import.check', r.next.input);
    expect(r).toMatchObject({ readOn: expect.any(String), notRead: { list: [['more addresses', expect.stringMatching(/^left out: .* more than the \d+ /)]] } });
    expect(r.addresses).toBeGreaterThan(2000);
    // Nothing begins once more, also when somebody asks for it.
    old.asked.length = 0;
    expect((await e.ok('import.check', { url: at, fresh: true })).addresses).toBe(r.addresses);
    expect(old.asked.length).toBeLessThan(10);
  });

  it('takes no password in an address, and the history of the actions shows none', async () => {
    const { e, old, at } = await start(), site = e.platform.site('demo')!, url = 'https://mia:hunter2@example.com/blog/';
    for (const source of [{ url }, { file: `${url}export.xml` }]) {
      const r = await e.run('import.wordpress', { source });
      expect(r).toMatchObject({ ok: false, error: { code: 'invalid_input', message: expect.stringContaining('password stands in') } });
      expect(JSON.stringify(r)).not.toContain('hunter2');
    }
    expect((await e.run('import.wordpress', { source: { url } }) as any).error.fix).toContain('"source":{"url":"https://example.com/blog","user":"…","key":"…"}');
    await e.run('media.upload', { url: `${url}a.png` });
    expect(old.asked).toEqual([]);
    // Typed without "https://", as other systems write it, and with signs that stand in no address.
    const typed = ['mia:hunter2@example.com/blog', '//mia:hunter2@example.com/blog', 'HTTPS:\\\\mia:hunter2@example.com/blog', 'mia:hunt er/hunter2@example.com/blog', 'https://mia:?hunter2#@example.com/blog'];
    for (const x of typed) {
      for (const [cmd, input] of [['import.wordpress', { source: { url: x } }], ['import.wordpress', { source: { file: x } }], ['import.wordpress', { source: { file: [x] } }], ['import.wordpress', { source: { url: at }, list: x }], ['import.check', { url: x }], ['media.upload', { url: x }]] as const) {
        const r = await e.run(cmd, input);
        expect(r.ok, `${cmd} ${JSON.stringify(input)}`).toBe(false);
        expect(JSON.stringify(r)).not.toContain('hunter2');
      }
    }
    await e.run('import.wordpress', { source: { url: at, user: 'mia:hunter2' } });
    expect(JSON.stringify(site.db.all('SELECT args FROM journal'))).not.toContain('hunter2');
    // As older releases kept it.
    for (const x of [url, ...typed]) site.journal('ed', 'mcp', 'media.upload', JSON.stringify({ url: x }), false, 'url_forbidden');
    site.journal('ed', 'mcp', 'import.wordpress', JSON.stringify({ source: { file: typed, url: 'x'.repeat(200) } }).slice(0, 300), false, 'invalid_input');
    const { entries } = await e.ok('journal.list', {});
    expect(entries.map((x: any) => x.command)).toEqual(expect.arrayContaining(['import.wordpress', 'media.upload']));
    expect(JSON.stringify(entries)).toContain('https://…@example.com/blog/a.png');
    expect(entries.filter((x: any) => x.command === 'media.upload').map((x: any) => x.args.url)).toContain('…@example.com/blog');
    expect(JSON.stringify(entries)).not.toContain('hunter2');
    // What only looks like one stays.
    for (const x of ['https://medium.example/@mia/post', 'mailto:ann@example.com', 'Mail: ann@example.com', '@media(width:9px){a:hover{color:red}}', '<a href="mailto:ann@example.com">Ann</a>']) expect(withoutPasswords(x)).toBe(x);
  });
});
