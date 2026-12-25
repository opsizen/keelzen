// What an assistant reads: every answer of an import and of the checks stays short enough, says the numbers and the next call first, and nothing is lost between its pages.
import { describe, expect, it } from 'vitest';
import type { Actor } from '../src/core/instance.js';
import { inPages, shortened } from '../src/commands/in-pages.js';
import { ADMIN } from './helpers.js';
import { start, whole } from './wordpress-sim.js';

/** Letters of an answer as the tools print it. */
const sizeOf = (data: unknown) => JSON.stringify({ ok: true, data }, null, 1).length;
const MOST = 20_000, AGENT: Actor = { ...ADMIN, via: 'mcp' };

describe('long answers', () => {
  it('cuts lists into pages without losing an item, and shortens them with their numbers', () => {
    const lists: Record<string, unknown[]> = { a: Array.from({ length: 25 }, (_, i) => i), b: ['x'.repeat(30_000), 'y'], c: Array.from({ length: 30 }, (_, i) => ({ i, text: 'z'.repeat(1000) })) }, pages = inPages(lists);
    for (const k of ['a', 'b', 'c']) expect(pages.flatMap((p) => p[k] ?? [])).toEqual(lists[k]);
    expect(pages.every((p) => Object.values(p).flat().length <= 20)).toBe(true);
    expect(pages.filter((p) => sizeOf(p) > 14_000)).toHaveLength(1);
    expect(inPages({ a: [] })).toEqual([{}]);
    const short = shortened(lists);
    expect(short.a).toEqual(lists.a);
    expect(short.more).toEqual({ b: 2, c: 30 - short.c!.length });
    expect(short.c!.length).toBeGreaterThan(9);
    expect(sizeOf(short)).toBeLessThan(14_000);
    expect(shortened({ a: [1] })).toEqual({ a: [1] });
  });

  it('import.wordpress, import.check and validate say it in portions that an assistant can read', async () => {
    const { e, old, at } = await start(), up = `${at}/wp-content/uploads`, sizes: Record<string, number> = {}, ask = async (cmd: string, input: object) => {
      const r = await e.ok(cmd, input, AGENT), step = `${cmd} ${r.step ?? ''}`;
      sizes[step] = Math.max(sizes[step] ?? 0, sizeOf(r));
      // What a program cuts off must not be the way on.
      if (r.next) expect(JSON.stringify(r).indexOf('"next":'), step).toBeLessThan(4000);
      return r;
    };
    // Each has more than anybody wants to read: pictures that are gone, forms, links to pages that nobody has made here, a title as long as a text.
    for (let i = 0; i < 40; i++) old.posts.push({
      id: 1000 + i, path: `/stories/long-${i}/`, title: `Long ride ${i}${i % 9 ? '' : ' and home again'.repeat(100)}`, author: 1, categories: ['stories'], tags: [`tag-${i}`],
      html: `${i % 20 ? '' : Array.from({ length: 60 }, (_, n) => `<p><img src="${up}/2023/01/a-very-long-name-of-a-picture-that-is-gone-${i}-${n}.png" alt="Gone"></p>`).join('')}${Array.from({ length: 12 }, (_, n) => `<p>Words ${n}.</p><form><input placeholder="A long question in a form ${n}"></form><p><a href="${at}/a-page-of-the-old-website-with-a-long-name-${(i * 12 + n) % 180}/">more</a></p>`).join('')}`,
    });
    old.tags.push(...Array.from({ length: 40 }, (_, i) => ({ id: 3000 + i, slug: `tag-${i}`, name: `Tag ${i}` })));
    old.pages.push(...Array.from({ length: 180 }, (_, i) => ({ id: 5000 + i, path: `/a-page-of-the-old-website-with-a-long-name-${i}/`, title: `A page of the old website ${i}`, html: '<p>Hi.</p>' })));
    const steps: Record<string, any> = {};
    for (let input: any = { source: { url: at } }; input;) {
      const first = await ask('import.wordpress', input), r = await whole(ask, first);
      steps[r.step] = r;
      input = first.next.cmd === 'import.wordpress' ? first.next.input : undefined;
    }
    expect(steps.look.pagesThere).toHaveLength(182);
    const { report } = steps, titles = report.toFinish.map((x: any) => x.title);
    expect(report.unfinished).toBeGreaterThan(40);
    expect(new Set(titles).size).toBe(report.unfinished);
    expect(titles).toHaveLength(report.unfinished);
    const gone = report.toFinish.find((x: any) => x.title === 'Long ride 20');
    expect(gone.missing.length + gone.more.missing).toBe(60);
    // The pages of the check come with `next`.
    const pages = new Set<string>();
    for (let r = await ask('import.check', { url: at }); r; r = r.next && await ask('import.check', r.next.input)) for (const x of r.nowhere ?? []) if (x.kind === 'pages') for (const path of x.addresses) pages.add(path);
    expect(pages.size).toBe(181);
    // A program gets everything of validate at once, as ever.
    const all = await e.ok('validate'), first = await ask('validate', {}), second = await ask('validate', first.next.input), last = await ask('validate', { page: first.pages });
    expect(Object.keys(all).sort()).toEqual(['checked', 'errors', 'ok', 'warnings']);
    expect(all.errors.length).toBeGreaterThan(400);
    expect(first).toMatchObject({ ok: false, found: { errors: { broken_link: all.errors.filter((x: any) => x.code === 'broken_link').length } } });
    expect([...first.errors, ...second.errors]).toEqual(all.errors.slice(0, first.errors.length + second.errors.length));
    expect(last).not.toHaveProperty('next');
    expect([...last.errors, ...last.warnings].at(-1)).toEqual([...all.errors, ...all.warnings].at(-1));
    expect(Object.entries(sizes).filter(([, n]) => n > MOST)).toEqual([]);
  }, 60_000);
});
