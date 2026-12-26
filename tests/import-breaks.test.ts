// An import from an old website that counts requests, is slow, or keeps some of its answers to itself: nothing goes missing without a word.
import { expect, it, vi } from 'vitest';
import { articles, moveIn, start } from './wordpress-sim.js';
import { fail } from '../src/core/errors.js';

type Answer = { status: number; body?: string; headers?: Record<string, string> };
type Full = Required<Answer>;
const BREAK: Answer = { status: 429, headers: { 'retry-after': '20' } }, UNSAID = 'words for search engines';
/** Moves the old blog, whose words for search engines stand only on its public pages, as with some plugins. `gives`: another answer for the `n`th request of a call. */
async function moved(gives?: (u: URL, n: number) => Answer | undefined, more: (x: Awaited<ReturnType<typeof start>>) => object = () => ({})) {
  const started = await start(), { e, old, at } = started, { answer } = old, looks: Record<string, any>[] = [], waits: string[] = [];
  let n = 0;
  old.answer = (url, authorization) => {
    const other = gives?.(new URL(url), ++n), r = answer(url, authorization);
    return other ? { headers: {}, body: '', ...other } : r.headers['content-type'] === 'application/json' ? { ...r, body: JSON.stringify(JSON.parse(String(r.body)), (k, x) => (k === 'yoast_head_json' ? undefined : x)) } : r;
  };
  const r = await moveIn(e, { url: at, ...more(started) }, {}, {}, (x) => { n = 0; if (x.step === 'look') looks.push(x); if (x.wait) waits.push(x.why); });
  const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x).replaceAll(at, 'http://old')), { found, addresses, before, pagesThere } = r.look!;
  return { e, old, at, looks, waits, r, look: plain({ found, addresses, before, pagesThere }), report: plain(r.report!), articles: plain([...articles(e)].map(([path, x]) => ({ path, seo: x.seo, fields: x.fields }))) };
}

it('looks on after each break until it knows as much as without any, and so it does with the articles', async () => {
  const all = await moved();
  expect(all.articles.filter((x) => x.seo?.description)).toHaveLength(1);
  expect(all.looks).toHaveLength(1);
  for (const n of [6, 15]) {
    const some = await moved((_, i) => (i > n ? BREAK : undefined));
    expect(some.looks.length).toBeGreaterThan(1);
    expect(some.looks[0]).toMatchObject({ step: 'look', finished: false, read: n, answers: n, wait: 20, next: { cmd: 'import.wordpress', input: { source: { url: some.at } } } });
    expect([some.look, some.articles, some.report.articles, some.report.pictures, some.report.toFinish]).toEqual([all.look, all.articles, all.report.articles, all.report.pictures, all.report.toFinish]);
  }
});

it('waits three times for one address and goes on without it, and names what did not come', async () => {
  const never = (path: string) => (u: URL): Answer | undefined => (u.pathname === path ? { ...BREAK, status: 503 } : undefined);
  const lists = await moved(never('/wp-json/wp/v2/pages'));
  expect(lists.waits).toHaveLength(2);
  expect(lists.look).toMatchObject({ found: { articles: 26, pages: null }, before: expect.arrayContaining([expect.stringContaining('pages (HTTP 503)')]) });
  // One page of the articles does not come. Each run asks for it once more.
  let well = false;
  const page = await moved((u) => (well ? undefined : never('/guides/repairs/chain/')(u)));
  expect([page.report.articles.here, page.report.toFinish.find((x: any) => x.path === '/guides/repairs/chain').lost]).toEqual([25, expect.arrayContaining([{ kind: UNSAID, what: expect.stringContaining('HTTP 503') }])]);
  well = true;
  await moveIn(page.e, { url: page.at });
  expect(articles(page.e).get('/guides/repairs/chain')!.seo?.description).toContain('Ten minutes');
  // Every page is refused like that, and nothing else is: no break helps, so only the first ones get theirs.
  const pages = await moved((u) => (/^\/(?:wp-|robots)/.test(u.pathname) || u.pathname === '/' ? undefined : { ...BREAK, status: 503 }));
  expect(pages.waits.length).toBeLessThan(5);
  // Three categories are among them.
  expect([pages.report.articles.here, pages.report.left[UNSAID]]).toEqual([25, 28]);
});

it('takes what a firewall shows first for no page of the old website, and names the category too whose words did not come', async () => {
  const body = '<!DOCTYPE html><html><head><meta name="robots" content="noindex, nofollow"><title>One moment, please...</title></head><body><h1>Please wait while your request is being verified...</h1><script>setTimeout(function () { location.reload(); }, 5000);</script></body></html>';
  let well = false;
  const { e, at, look, report, articles: all } = await moved((u) => (!well && /^\/(?:stories\/lamp|guides\/repairs\/chain|topics\/guides\/repairs)\/$/.test(u.pathname) ? { status: 200, body } : undefined)), why = expect.stringContaining('a firewall there looks at each visitor first');
  expect(look.before).toContainEqual(why);
  expect(all.filter((x) => x.seo?.noindex || /moment/.test(String(x.seo?.title)))).toEqual([]);
  for (const path of ['/topics/guides/repairs', '/guides/repairs/chain']) expect(report.toFinish.find((x: any) => x.path === path)?.lost, path).toContainEqual({ kind: UNSAID, what: why });
  well = true;
  expect((await moveIn(e, { url: at })).report.left).not.toHaveProperty([UNSAID]);
  expect(articles(e).get('/guides/repairs/chain')!.seo).toMatchObject({ description: expect.stringContaining('Ten minutes') });
  expect(e.platform.site('demo')!.entries('category').find((x) => x.slug === 'repairs')!.seo).toMatchObject({ description: 'What breaks on a bike, and how to mend it.' });
});

it('takes over nothing from a page that a closed website shows at every address, and brings it from the right ones later', async () => {
  // Everybody can read the API, and the newest article says nothing to search engines that somebody has written.
  for (const head of ['', '<meta name="description" content="We are building something new.">']) {
    let open = false;
    const soon = `<!DOCTYPE html><html><head><title>Coming soon - Slow Rides</title>${head}</head><body><h1>Coming soon</h1><p>Follow us <a href="https://social.example/slow">there</a>.</p></body></html>`;
    const { e, at, report, articles: all } = await moved((u) => (open || /^\/(?:wp-|robots)|\.\w+$/.test(u.pathname) ? undefined : { status: 200, body: soon })), seos = () => JSON.stringify([...articles(e).values(), ...e.platform.site('demo')!.entries('category')].map((x) => x.seo));
    expect([all.length, report.left[UNSAID]]).toEqual([25, 28]);
    expect(report.toFinish.find((x: any) => x.path === '/guides/repairs/chain').lost).toContainEqual({ kind: UNSAID, what: expect.stringContaining('another page stands at its address') });
    expect(seos()).not.toMatch(/Coming|building/);
    open = true;
    expect((await moveIn(e, { url: at })).report.left).not.toHaveProperty([UNSAID]);
    for (const x of ['Ten minutes with a rag', 'What breaks on a bike', 'All about bike tires']) expect(seos()).toContain(x);
  }
});

it('gets farther with each call, also where ten articles take more requests than there may be between two breaks', async () => {
  const seen = new Set<string>(), twice: string[] = [];
  // An article that no list can show with its text makes ten of one, and a list says no more than its first ten.
  const some = await moved((u, i) => {
    if (i > 7) return BREAK;
    const list = u.searchParams.get('orderby') === 'id' && /content/.test(u.search);
    if (list) { if (seen.has(u.href)) twice.push(u.href); else seen.add(u.href); }
    return list && u.searchParams.get('per_page') === '10' && u.searchParams.get('page') === '2' ? { status: 500 } : undefined;
  });
  expect(some.report.articles).toMatchObject({ there: 26, here: 25 });
  expect(twice).toEqual([]);
});

it('ends where each page of a list shows the same, and names what has not come', async () => {
  // A cache that takes no notice of the page that somebody asks for, and one that takes none of anything behind the "?".
  for (const [forgets, notHere, unnamed, read, away] of [['page', 17, undefined, 0, '/stories/ride-19'], [undefined, 1, 'The old website does not say what 16 of its articles are called.', 1, '/guides/repairs/chain']] as const) {
    const { e, old, at } = await start(), { answer } = old, steps: string[] = [];
    old.tags.push(...Array.from({ length: 118 }, (_, i) => ({ id: 1000 + i, slug: `tag-${i}`, name: `Tag ${i}` })));
    old.posts.find((x) => x.id === 201)!.tags = old.tags.map((x) => x.slug);
    Object.assign(old.posts.find((x) => x.id === 103)!, { html: `<p><a href="${at}/about/">us</a> <a href="${at}${away}/">more</a></p>` });
    old.answer = (url, authorization) => { const u = new URL(url); if (u.pathname === '/wp-json/wp/v2/posts') { if (forgets) u.searchParams.delete(forgets); else u.search = ''; } if (u.pathname.endsWith('/tags')) u.searchParams.delete('page'); return answer(u.href, authorization); };
    const { look, articles: brought, report } = await moveIn(e, { url: at }, {}, {}, (x) => { steps.push(x.step); if (steps.length > 9) throw new Error('It never ends.'); });
    expect(look!.before).toContainEqual(expect.stringContaining('20 of 120 tags (each page of the list shows the same ones)'));
    expect(brought).toMatchObject({ progress: '10 of 26', hint: expect.stringContaining('the same articles on each page of its list') });
    expect(report.articles).toMatchObject({ there: 26, notHere: 17 });
    expect([report.notHere.length, report.unnamed, report.hint]).toEqual([notHere, unnamed, brought.hint]);
    if (forgets) expect(report.notHere.at(-1)).toEqual({ path: '/stories/ride-19', title: 'Ride 19', why: 'It stood on no page of the list of articles there.', fix: 'Import once more when each page of that list shows others.' });
    let check: any = await e.ok('import.check', { url: at }), calls = 1;
    while (check.next && calls++ < 9) check = await e.ok('import.check', check.next.input);
    expect((check.notRead?.list ?? []).filter(([, why]: string[]) => why === 'shows the same 10 articles on each page of its list')).toHaveLength(read);
    // The links to those that are missing wait for them, whoever takes out the others.
    const text = () => articles(e).get('/stories/lamp')!.fields.body, links = await e.ok('import.wordpress', { source: { url: at }, step: 'links', remove: true });
    expect([links.toBuild.find((x: any) => x.path === away).waits, links.removed.map((x: any) => x.path), text()]).toEqual([true, ['/about'], `<p>us <a href="${away}">more</a></p>`]);
    // Once that is repaired, all of them come.
    old.answer = answer;
    const { articles: rest, report: end } = await moveIn(e, { url: at });
    expect([rest.hint, end.hint, end.articles.here, text()]).toEqual([undefined, undefined, 25, `<p>us <a href="${away}">more</a></p>`]);
  }
});

it('asks each article for its words where the look could not see whether there are any, and brings them later where nobody had asked', async () => {
  const newest = '/stories/ride-8/';
  const closed = await moved((u) => (u.pathname === newest ? { status: 403 } : undefined));
  expect(closed.articles.find((x) => x.path === '/guides/repairs/chain')!.seo?.description).toContain('Ten minutes');
  // The first time no plugin says them.
  const { e, old, at } = await start(), { answer } = old, said = () => articles(e).get('/guides/repairs/chain')!.seo?.description;
  old.answer = (url, authorization) => { const r = answer(url, authorization); return { ...r, body: typeof r.body === 'string' ? r.body.replace(/"yoast_head_json"/g, '"x"').replace(/<meta (?:property="og:title"|name="description")[^>]*>/g, '') : r.body }; };
  await moveIn(e, { url: at });
  expect(said()).toBeUndefined();
  old.answer = (url, authorization) => { const r = answer(url, authorization); return { ...r, body: typeof r.body === 'string' ? r.body.replace(/"yoast_head_json"/g, '"x"') : r.body }; };
  await moveIn(e, { url: at });
  expect(said()).toContain('Ten minutes');
});

it('looks at a slow website in several calls', async () => {
  const now = Date.now;
  let later = 0;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + later);
  const slow = await moved(() => { later += 3000; return undefined; }).finally(() => clock.mockRestore());
  expect(slow.looks[0]).toMatchObject({ finished: false, hint: expect.stringContaining('goes on where this one stopped') });
  expect(slow.looks[0]!.wait).toBeUndefined();
  expect(slow.look).toEqual((await moved()).look);
});

it('takes smaller pages from an API that gives no more, and says why another one gives nothing', async () => {
  const twenty = await moved((u) => (Number(u.searchParams.get('per_page')) > 20 ? { status: 400, body: '{"code":"rest_invalid_param"}', headers: { 'content-type': 'application/json' } } : undefined)), all = await moved();
  expect([twenty.look, twenty.report.articles, twenty.articles.length]).toEqual([all.look, all.report.articles, all.articles.length]);

  const { e, old, at } = await start(), { answer } = old, look = async () => (await e.run('import.wordpress', { source: { url: at } }) as any).error;
  // Everything leads to the page where people sign in.
  old.answer = (url): Full => { const { pathname } = new URL(url); return pathname === '/wp-login.php' ? { status: 200, headers: { 'content-type': 'text/html' }, body: '<html><head><meta name="robots" content="noindex"></head><form></form></html>' } : { status: 302, headers: { location: `/wp-login.php?redirect_to=${encodeURIComponent(url)}` }, body: '' }; };
  expect(await look()).toMatchObject({ code: 'import_closed', message: `${at} is closed to visitors: it leads them to its login page.` });
  let check: any = await e.ok('import.check', { url: at });
  while (check.next) check = await e.ok('import.check', check.next.input);
  expect(check).toMatchObject({ addresses: 0, notRead: { list: expect.arrayContaining([[`${at}/sitemap_index.xml`, 'leads to the login page']]) }, hint: expect.stringContaining('could not be read') });
  // Its pages alone are closed. What stands on the page for signing in is nothing about an article.
  old.answer = (url, authorization) => (/^\/(?:wp-json|wp-content|wp-login)/.test(new URL(url).pathname) ? answer(url, authorization) : { status: 302, headers: { location: '/wp-login.php?redirect_to=x' }, body: '' });
  await moveIn(e, { url: at });
  expect(articles(e).get('/stories/ride-1')!.seo?.noindex).toBeUndefined();

  const { fetcher } = e.platform.ports;
  for (const [why, message] of [['its certificate has run out', `${at} cannot be read: its certificate has run out.`], [undefined, `${at} does not answer.`]] as const) {
    fetcher.safeFetch = async () => fail('fetch_failed', 'x', 'y', undefined, why && { why });
    expect(await look()).toMatchObject({ code: 'fetch_failed', message, fix: expect.stringContaining(why ? 'repaired' : 'in a browser') });
  }
});

it('takes the addresses of the articles where WordPress itself is on another website, and gives the key only to that one', async () => {
  const { e, old, at } = await start({ closed: true }), www = 'http://www.shop.example', { answer } = old, { fetcher } = e.platform.ports, real = fetcher.safeFetch.bind(fetcher), signedIn = new Set<string>();
  old.answer = (url, authorization) => { const r = answer(url, authorization); return { ...r, body: typeof r.body === 'string' ? r.body.replaceAll(`${at}/`, `${www}/`).replaceAll(`"${at}"`, `"${www}"`).replaceAll(`${www}/wp-json/`, `${at}/wp-json/`) : r.body }; };
  fetcher.safeFetch = async (url, o) => { const { origin } = new URL(url); if (o?.headers?.authorization) signedIn.add(origin); const r = await real(url.replace(www, at), o); return { ...r, url: r.url.replace(at, origin) }; };
  const r = await moveIn(e, { url: at, user: 'mia', key: 'let me in' });
  expect(r.look).toMatchObject({ website: { address: www }, before: expect.arrayContaining([expect.stringContaining(`WordPress is at ${at}`)]), next: { input: { source: { url: www } } } });
  expect(r.report.articles.here).toBe(25);
  expect(articles(e).has('/guides/repairs/chain')).toBe(true);
  expect([...signedIn]).toEqual([at]);
});

it('says beforehand where articles come to stand whose addresses are only numbers', async () => {
  const { e, old, at } = await start(), { answer } = old;
  old.answer = (url, authorization) => { const r = answer(url, authorization), list = url.includes('/posts?') && JSON.parse(String(r.body)); return Array.isArray(list) ? { ...r, body: JSON.stringify(list.map((p: { id: number }) => ({ ...p, link: `${at}/?p=${p.id}` }))) } : r; };
  const { look } = await moveIn(e, { url: at });
  expect(look!.before).toContainEqual(expect.stringContaining('no addresses with words there, only numbers like /?p=12'));
  expect(e.platform.site('demo')!.redirects().find((x) => x.from === '/?p=103')?.to).toBe('/blog/lamp');
});

it('goes on with a file when its old website asks for a break or is gone', async () => {
  const { e, old, at } = await start(), { answer } = old, host = new URL(at).host, file = async () => ({ file: (await e.ok('media.uploadChunk', { index: 0, data: Buffer.from(old.xml()).toString('base64') })).upload as string });
  let n = 0;
  old.answer = (url, authorization) => (++n > 2 ? { status: 429, headers: {}, body: '' } : answer(url, authorization));
  const first = await e.ok('import.wordpress', { source: await file(), skip: [201] });
  expect(first).toMatchObject({ finished: false, next: { input: { source: { file: host }, skip: [201] } } });
  old.answer = answer;
  const second = await e.ok('import.wordpress', first.next.input);
  expect(second).toMatchObject({ found: { articles: 26 }, skip: ['201'] });
  // Nobody waits for one that is not there any more.
  const { fetcher } = e.platform.ports;
  fetcher.safeFetch = async () => fail('fetch_failed', 'x', 'y');
  expect(await e.ok('import.wordpress', { source: await file() })).toMatchObject({ found: { articles: 26 }, requests: 2, before: expect.arrayContaining([expect.stringContaining('does not give anything (no answer)')]) });
});
