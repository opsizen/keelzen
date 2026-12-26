// `keelzen import` to its end: it goes on after every break of the old website, gives up only when nothing comes any more, and speaks as a shell does.
import { afterEach, expect, it, vi } from 'vitest';
import type { Env } from './helpers.js';
import { articles, start, type OldBlogSim } from './wordpress-sim.js';

/** What happens in the breaks, which take no time here. */
const breaks = vi.hoisted(() => ({ n: 0, over: () => {} }));
vi.mock('node:timers/promises', async (real) => ({ ...(await real<object>()), setTimeout: async () => { breaks.n++; breaks.over(); } }));
const { importInShell } = await import('../src/entry/import.js'), { Refused } = await import('../src/entry/shell.js');
afterEach(() => { Object.assign(breaks, { n: 0, over: () => {} }); });

async function shell(e: Env, ...args: string[]): Promise<{ status: number; said: string }> {
  const said: string[] = [], spies = (['stdout', 'stderr'] as const).map((to) => vi.spyOn(process[to], 'write').mockImplementation((x) => { said.push(String(x)); return true; }));
  const run = async (name: string, input: unknown) => { const r: any = await e.run(name, input as object); if (!r.ok) throw new Refused(r.error.message, r.error.fix); return r.data; };
  try { return { status: await importInShell([...args, '--site', 'demo'], async () => ({ run, close() {} })), said: said.join('') }; } finally { for (const s of spies) s.mockRestore(); }
}
/** The old website answers so many requests between two breaks. */
function counts(old: OldBlogSim, n: number): void {
  const { answer } = old;
  let left = n;
  breaks.over = () => { left = n; };
  old.answer = (url, authorization) => (left-- > 0 ? answer(url, authorization) : { status: 429, headers: { 'retry-after': '20' }, body: '' });
}

it('goes on as long as something comes between two breaks, from the first request on', async () => {
  const { e, old, at } = await start();
  counts(old, 10);
  // Somebody has asked before, and the first request meets a break already.
  for (let i = 0; i < 10; i++) old.answer(`${at}/`);
  const look = await shell(e, 'wordpress', at, '--look');
  expect(look).toMatchObject({ status: 0, said: expect.stringContaining('26 articles, 3 pages') });
  const all = await shell(e, 'wordpress', at);
  expect(breaks.n).toBeGreaterThan(12);
  expect(all).toMatchObject({ status: 1, said: expect.stringContaining('25 of 26 articles and 62 files') });
  expect(all.said).toContain('MISSING (1):\n  /stories/secret');
  // Each call that goes on with the same ten names it, and here it stands once.
  expect(all.said.split('  ! /stories/secret: ')).toHaveLength(2);
  expect(articles(e).size).toBe(25);
  expect((await shell(e, 'wordpress', at)).said).toContain('Blog: nothing new among 3 categories, ');
  // What an agent calls and sends has other words here.
  expect(all.said).toContain('Copy it by hand in the admin if it is still needed, with its old address in the field "Address". Else leave it out: --skip 106.');
  for (const { said } of [look, all, await shell(e, 'check', at)]) expect(said).not.toMatch(/entries\.create|(?<!cmd )import\.wordpress|"path"/);
});

it('gives up where nothing comes any more, and says why its articles do not', async () => {
  const { e, old, at } = await start(), { answer } = old, no = { status: 503, headers: {}, body: '' }, lists = (url: string) => new URL(url).searchParams.get('orderby') === 'id' && url.includes('/posts?');
  let first = true;
  // From the articles on it is in the middle of an update that never ends.
  old.answer = (url, authorization) => { if (lists(url) && url.includes('content')) first = false; return first ? answer(url, authorization) : no; };
  const gone = await shell(e, 'wordpress', at);
  expect(gone).toMatchObject({ status: 1, said: expect.stringContaining('The old website has asked for a break 10 times in a row and given nothing: it refuses so many requests at the moment, or is closed for repairs.\nRun the same command once more later: it goes on where it stopped, and what has come is kept. Without the pictures: --no-pictures\n') });
  expect(breaks.n).toBe(10);
  // It gives everything beside its articles, however often it is asked.
  old.answer = (url, authorization) => (lists(url) ? no : answer(url, authorization));
  expect(await shell(e, 'wordpress', at)).toMatchObject({ status: 1, said: expect.stringContaining(`${at} is busy, or closed for repairs, at the moment (HTTP 503).`) });
  expect(breaks.n).toBeLessThan(16);
  old.answer = answer;
  expect((await shell(e, 'wordpress', at)).said).toContain('25 of 26 articles');
});

it('stops where the old website refuses again and again, says so, and names the same command for later, without a key or a file', async () => {
  const { e, old, at } = await start(), { answer } = old, refuses = (fn: (url: URL) => boolean) => { old.answer = (url, authorization) => (fn(new URL(url)) ? { status: 429, headers: { 'retry-after': '3' }, body: '' } : answer(url, authorization)); };
  const why = `${at} refuses so many requests at the moment (HTTP 429).\nRun the same command once more later, in some minutes or tomorrow. It goes on where it stopped, and what has come is kept.\n`;
  // From the first request on.
  refuses(() => true);
  expect(await shell(e, 'wordpress', at)).toEqual({ status: 1, said: expect.stringMatching(new RegExp(`${why.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)) });
  expect(breaks.n).toBe(2);
  // From the eleventh article on: these alone, twice with the same patience, and then all that there is.
  const list = (u: URL) => u.searchParams.get('orderby') === 'id' && (u.searchParams.get('per_page') === '1' || u.searchParams.get('page') === '2');
  let all = false, more = false;
  refuses((u) => list(u) && (more = true) || (all && more));
  for (const n of [2, 2, 11]) {
    Object.assign(breaks, { n: 0 });
    [all, more] = [n > 2, false];
    const { status, said } = await shell(e, 'wordpress', at), end = said.slice(said.lastIndexOf('It goes on in 15 seconds.\n') + 26);
    expect([status, end, articles(e).size, breaks.n]).toEqual([1, all ? 'The old website has asked for a break 10 times in a row and given nothing: it refuses so many requests at the moment, or is closed for repairs.\nRun the same command once more later: it goes on where it stopped, and what has come is kept. Without the pictures: --no-pictures\n' : why, 9, n]);
  }
  old.answer = answer;
  expect((await shell(e, 'wordpress', at)).said).toMatch(/Articles: 26 of 26, 16 written[\s\S]*25 of 26 articles/);
});

it('names the command that goes on with an import that has stopped in the middle, and no other', async () => {
  const { e, at } = await start();
  let input: object = { source: { url: at } };
  for (let i = 0; i < 2; i++) input = (await e.ok('import.wordpress', input)).next.input;
  const { status, said } = await shell(e, 'check', at);
  expect([status, said.match(/^ *keelzen .*$/gm)]).toEqual([1, [`    keelzen import wordpress ${at} --site demo`]]);
  expect(said).toContain('The import of this website has stopped at its step "articles"');
});

it('says which article comes after all and which name no article has, and changes nothing with --look', async () => {
  const { e, at } = await start(), none = '  No article there has this number, slug or address, so it leaves nothing out (--bring takes it off the list): garlic\n', said = async (...args: string[]) => (await shell(e, 'wordpress', at, ...args)).said;
  expect(await said('--look', '--skip', '202')).toContain('26 articles, 3 pages');
  const first = await said('--skip', '201,garlic');
  expect(first).toContain('  Left out: /stories/ride-1\n');
  expect(first).toContain(none);
  // As the line about the article with a password says it.
  expect(first).toContain('Else leave it out: --skip 106.');
  expect(await said('--skip', '106')).toMatch(/ {2}Left out: (?=.*\/stories\/secret)(?=.*\/stories\/ride-1\b)[^,\n]*, [^,\n]*\n/);
  await said('--look', '--bring', '201');
  const last = await said('--bring', '201,garlic');
  expect(last).toContain('  Left out: /stories/secret\n');
  expect(last).toContain('  Left out or deleted here before, and to come now: /stories/ride-1\n');
  expect(last).not.toContain(none);
  const late = await said('--skip', '201'), id = articles(e).get('/stories/ride-1')!.id;
  expect(late).toContain(`  ! /stories/ride-1: You leave it out, and it is still here from a run before. What takes it away:\n        keelzen cmd entries.delete --site demo id=${id}\n`);
  expect(late).toContain('  Left out: /stories/secret\n');
});

it('names the pages for which a publish waits, apart from the links that keep nothing from going live', async () => {
  const { e, old, at } = await start(), waits = 'Articles link to these pages, and publish waits for them.', others = 'Articles link to these too: they are said to be gone, or are short addresses of something that is not here. Publish does not wait for them. To take the links out, run this again with --remove-dead-links:\n';
  old.posts.find((p) => p.id === 203)!.html = `<p>See <a href="${at}/stories/ride-1/">one</a> and <a href="${at}/?p=202">two</a>.</p>`;
  const first = (await shell(e, 'wordpress', at, '--skip', '201,202')).said;
  const [held, free] = first.slice(first.indexOf(waits)).split(others);
  expect(held!.match(/^ {2}\/.*$/gm)!.sort()).toEqual(['  /about (1 article)', '  /stories/ride-1 (1 article)']);
  expect(free).toMatch(/^ {2}\/\?p=202 \(1 article\)\n(?! )/);
  await e.ok('redirects.set', { redirects: ['/stories/ride-1', '/about'].map((from) => ({ from, code: 410 })) });
  const then = (await shell(e, 'wordpress', at)).said;
  expect(then).not.toContain(waits);
  expect(then.split(others)[1]).toMatch(/^(?: {2}\/(?:about|stories\/ride-1|\?p=202) \(1 article\)\n){3}/);
  await e.ok('entries.update', { id: articles(e).get('/stories/ride-3')!.id, title: 'My ride' });
  const last = (await shell(e, 'wordpress', at, '--remove-dead-links')).said;
  expect(last).toContain('  Taken out: /about, in /guides/repairs/chain\n');
  expect(last).not.toContain('Taken out: /stories/ride-1');
  expect(last).toMatch(/ {2}Changed here since, so it stays as it is: My ride \(links to (?=.*\/stories\/ride-1)(?=.*\/\?p=202)[^)]*\)\n/);
});

it('says options where an agent reads fields, and ends with a fault where nothing could be checked', async () => {
  const { e, at } = await start({ closed: true });
  const closed = await shell(e, 'wordpress', at);
  expect(closed).toMatchObject({ status: 1, said: expect.stringContaining('add it with --key, and the user name with --user') });
  expect(closed.said).toContain('Then: keelzen import wordpress export.xml');
  expect((await shell(e, 'wordpress', 'https://mia:hunter2@example.com')).said).toContain('give the two beside it, with --user and --key');
  for (const x of ['https://..', 'htp://example.com', 'file:///etc/hosts', './tests']) expect((await shell(e, 'wordpress', x)).said).toContain(`"${x}" is no address of a website.`);
  for (const x of [closed, await shell(e, 'wordpress', at, '--user', 'mia')]) expect(x.said).not.toMatch(/"source"|uploadChunk|source\.(?:user|key)/);

  const { e: other, old, at: there } = await start();
  old.answer = () => ({ status: 404, headers: {}, body: '' });
  expect(await shell(other, 'check', there)).toMatchObject({ status: 1, said: expect.stringContaining('No address of this website is known: it has no sitemap, and the import has not read it.') });
});
