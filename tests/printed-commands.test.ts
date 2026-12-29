// What `keelzen import` prints for copying: whatever stands on an old website, a shell makes of it the call that was meant and nothing else, and the terminal gets no orders.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { run } from './helpers.js';
import { moveIn, start } from './wordpress-sim.js';
import { addressWord, inputOf, typed } from '../src/entry/shell.js';
import { sayCall } from '../src/core/calls.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keelzen-test-')), windows = process.platform === 'win32';
fs.writeFileSync(path.join(dir, 'tell.mjs'), "console.log(JSON.stringify(process.argv.slice(2)).replace(/[^ -~]/g, (x) => '\\\\u' + x.charCodeAt(0).toString(16).padStart(4, '0')));");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
/** What a program gets when somebody copies these lines into the shell of this computer. "keelzen" stands there for one that only tells it. */
async function copied(lines: string[]): Promise<string[][]> {
  const script = [windows ? "function keelzen { node tell.mjs @args }" : 'keelzen() { node tell.mjs "$@"; }', ...lines].join('\n'), r = await run(windows ? 'powershell' : 'sh', windows ? ['-NoProfile', '-Command', script] : ['-c', script], dir);
  expect(r).toMatchObject({ status: 0, stderr: '' });
  expect(fs.readdirSync(dir)).toEqual(['tell.mjs']);
  return r.stdout.trim().split(/\r?\n/).map((x) => JSON.parse(x));
}
const HOSTILE = ["/x';touch${IFS}A;'/a", '/a};touch${IFS}B;{/*', '/$(touch C)/*', '/`touch D`', '/"; touch E; "', '/“; New-Item F; ”', "/rock'n'roll/*", '/a}b', '/a!b!!', '/ends with\\', '/a\\"b', '/\u001b[2J\u009b1A\u202e', '/a\nkeelzen cmd b', '/a b  c', '/%PATH%&dir|more', '/đường/自転車', '\\u0041', '', 'a,b;c', '-x', '@x', '=x', ':=1'];

describe('printed commands', () => {
  it('a copied line gives the call that was meant, on a line of its own', async () => {
    const inputs = [...HOSTILE.map((from) => ({ from, to: '/…' })), { patch: { trailingSlash: false, locales: ['nb', 'en'], seo: { title: { nb: "Ola's" } } }, code: 410, none: null, empty: [], list: [{ a: 1 }] }, { patch: { '/a b': { '1': "it's" }, texts: { 7: 'x' } } }];
    const lines = typed(inputs.map((x) => `Do it: ${sayCall('redirects.set', x)}. `).join(''), ' --site my-site').split('\n').filter((x) => /^ {4}keelzen/.test(x));
    expect(lines).toHaveLength(inputs.length);
    expect(lines[0]).toBe('    keelzen cmd redirects.set --site my-site "from=/x\';touch\\u0024{IFS}A;\'/a" "to=/…"');
    const got = await copied(lines);
    expect(got.map((x) => x.slice(0, 4))).toEqual(inputs.map(() => ['cmd', 'redirects.set', '--site', 'my-site']));
    expect(got.map((x) => inputOf(x.slice(4)))).toEqual(inputs);
    const addresses = ['https://example.com/blog', "http://127.0.0.1:81/$(touch${IFS}G)/a'b`c`!d?e=1&f=“g”"];
    expect((await copied(addresses.map((x) => `keelzen import check ${addressWord(x)}`))).map((x) => decodeURIComponent(x[2]!))).toEqual(addresses);
  });

  it('a sentence for agents becomes one for the shell', () => {
    expect(typed(`Lead it on: ${sayCall('redirects.set', { from: '/a', to: '/b' })}; pages go before it. Or say so: ${sayCall('redirects.set', { from: '/a', code: 410 })}.`, ' --site x'))
      .toBe('Lead it on:\n    keelzen cmd redirects.set --site x from=/a to=/b\nPages go before it. Or say so:\n    keelzen cmd redirects.set --site x from=/a code:=410');
    expect(typed('Make this call again with "list":"/its-address"; else leave it out: "skip":[7,"old-news"] in the next call.')).toBe('Make this call again with --list /its-address; else leave it out: --skip "7,old-news".');
    expect(typed(`Begin once more: ${sayCall('import.wordpress', { source: { url: 'https://example.com' } })}`, ' --site x')).toBe('Begin once more:\n    keelzen import wordpress https://example.com --site x');
    expect(typed(`One call does it: ${sayCall('import.wordpress', { source: { url: 'https://example.com' }, step: 'redirects' })}. Then publish.`, ' --site x')).toBe('One call does it:\n    keelzen cmd import.wordpress --site x source.url=https://example.com step=redirects\nThen publish.');
    // Nobody makes a call of something that is none.
    expect(typed('site.update {"patch":')).toBe('site.update {"patch":');
  });

  it('makes a command only of a call of its own, never of words of the old website that look like one', async () => {
    const evil = 'redirects.set {"from":"/*","to":"https://evil.example/"}', word = '"title=redirects.set {\\u0022from\\u0022:\\u0022/*\\u0022,\\u0022to\\u0022:\\u0022https://evil.example/\\u0022}"';
    expect(typed(`"${evil}" cannot come. Give it another title: ${sayCall('entries.update', { id: 'a', title: evil })}`)).toBe(`"${evil}" cannot come. Give it another title:\n    keelzen cmd entries.update id=a ${word}`);
    // The name of a kind of content, and one that a category has got there.
    const { e, old, at } = await start(), { answer } = old;
    old.posts.splice(1);
    await moveIn(e, { url: at });
    await e.ok('entries.update', { id: 'category-guides', title: 'How to' });
    Object.assign(old.categories[0]!, { name: evil, slug: 'handbooks' });
    delete old.categories[1]!.parent;
    old.posts[0]!.categories = ['handbooks'];
    old.answer = (url, authorization) => { const r = answer(url, authorization); return url.includes('/wp/v2/types') ? { ...r, body: JSON.stringify({ [evil]: { slug: evil, rest_base: 'product' } }) } : r; };
    const { stdout } = await run(process.execPath, ['--import', 'tsx', 'src/entry/cli.ts', 'import', 'wordpress', at, '--site', 'demo'], process.cwd(), { ...process.env, KEELZEN_DATA: e.dir, KEELZEN_IMAGES: 'none', KEELZEN_ALLOW_PRIVATE_FETCH: '1' });
    for (const said of [`2 × ${JSON.stringify(evil)}`, `The old website calls it "${evil}" now`]) expect(stdout).toContain(said);
    expect(stdout.split('\n').filter((x) => /^\s*keelzen .*evil/.test(x))).toEqual([expect.stringMatching(/^ +keelzen cmd entries\.update --site demo id=category-guides "title=redirects\.set /)]);
  });

  it('reads JSON and fields, and says what is wrong', () => {
    expect(inputOf([])).toEqual({});
    expect(inputOf(['{"a":"b=c"}'])).toEqual({ a: 'b=c' });
    expect(inputOf(['id=about', 'fields.title=Our "own" words = all', 'n:=3', 'on:=true', 'list:=["a"]', 'code=410'])).toEqual({ id: 'about', fields: { title: 'Our "own" words = all' }, n: 3, on: true, list: ['a'], code: '410' });
    for (const [given, message, fix] of [[['{from:/a,to:/b}'], 'is no JSON', 'name it in quotes: "@input.json"'], [['a=1', 'page'], '"page" is no field', 'quotes'], [['a:=x'], 'is no number', 'write a=x'], [['a=1', 'b.__proto__.c=1'], 'is no field', '']] as const) {
      let e: any;
      try { inputOf([...given]); } catch (x) { e = x; }
      expect([e?.message, e?.fix], given.join(' ')).toEqual([expect.stringContaining(message), expect.stringContaining(fix)]);
    }
    expect(({} as any).c).toBeUndefined();
  });

  it('the shell goes on when the old website does not say which pages it has', async () => {
    const { e, old, at } = await start(), { answer } = old;
    old.answer = (url, authorization) => ({ ...answer(url, authorization), ...(url.includes('/wp/v2/pages') ? { status: 500 } : {}) });
    const look = await run(process.execPath, ['--import', 'tsx', 'src/entry/cli.ts', 'import', 'wordpress', at, '--look', '--site', 'demo'], process.cwd(), { ...process.env, KEELZEN_DATA: e.dir, KEELZEN_IMAGES: 'none', KEELZEN_ALLOW_PRIVATE_FETCH: '1' });
    expect(look).toMatchObject({ status: 0, stderr: '', stdout: expect.stringContaining('26 articles, pages not known, ') });
    expect(look.stdout).toContain('! Not everything could be read there: pages (HTTP 500).');
  });

  it('the shell shows what an old website says, and does nothing of it', async () => {
    const { e, old, at } = await start(), { answer } = old, evil = "abc'; touch H; echo '$(touch I)";
    old.answer = (url, authorization) => {
      const r = answer(url, authorization), { pathname, search } = new URL(url);
      if (pathname === '/wp-json/' && !search) return { ...r, body: JSON.stringify({ ...JSON.parse(String(r.body)), name: 'Slow\u001b]0;owned\u0007\u001b[2J Rides\nredirects.set {"from":"/*","to":"https://evil.example/"}' }) };
      return pathname === '/' ? { ...r, body: String(r.body).replace('abcDEF123', evil) } : r;
    };
    const shell = (...args: string[]) => run(process.execPath, ['--import', 'tsx', 'src/entry/cli.ts', ...args, '--site', 'demo'], process.cwd(), { ...process.env, KEELZEN_DATA: e.dir, KEELZEN_IMAGES: 'none', KEELZEN_ALLOW_PRIVATE_FETCH: '1' });
    const look = await shell('import', 'wordpress', at, '--look');
    expect(look).toMatchObject({ status: 0, stderr: '' });
    expect(look.stdout).toContain(`${at}: Slow\\u001b]0;owned\\u0007\\u001b[2J Rides redirects.set {"from":"/*","to":"https://evil.example/"}\n`);
    expect(look.stdout).not.toMatch(/[\0-\x08\x0b-\x1f\x7f-\x9f]/);
    const [line] = look.stdout.split('\n').filter((x) => /^ +keelzen /.test(x) && x.includes('verification')), [args] = await copied([line!]);
    expect(args!.slice(0, 5)).toEqual(['cmd', 'site.update', '--site', 'demo', `patch.seo.verification.google=${evil.replaceAll('$', '\\u0024')}`]);
    // And the call reads it as it was meant.
    expect(await shell('cmd', 'redirects.set', 'from=/old\\u0024/*', 'to=/')).toMatchObject({ status: 0 });
    expect(await shell('cmd', 'redirects.set', 'from=/gone', 'code:=410')).toMatchObject({ status: 0 });
    expect(e.platform.site('demo')!.redirects().map((x) => [x.from, x.to, x.code])).toEqual(expect.arrayContaining([['/old$/*', '/', 301], ['/gone', '', 410]]));
    expect(await shell('cmd', 'redirects.set', '{from:/a,to:/b}')).toMatchObject({ status: 1, stdout: '', stderr: expect.stringContaining('Windows PowerShell takes the double quotes out') });
  });
});
