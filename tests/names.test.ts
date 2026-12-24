// Names that the platform makes itself, when the one that a title gives is in use: ids and addresses of entries, pages and sections.
import { afterEach, describe, expect, it } from 'vitest';
import { freeName, slugify } from '../src/core/util.js';
import { idStr } from '../src/core/schema.js';
import { makeEnv } from './helpers.js';
import { setUp, simDir, startSim } from './workers-sim.js';

const cleaners: (() => unknown)[] = [];
afterEach(async () => { for (const clean of cleaners.splice(0).reverse()) await clean(); });

/** A title with this many letters, of words like those of a real one. */
const title = (letters: number) => 'How to choose a colour that lasts '.repeat(9).slice(0, letters - 1) + 'x';

describe('a free name', () => {
  const names = (n: number, base: string, o?: Parameters<typeof freeName>[2]) => {
    const taken = new Set<string>();
    for (let i = 0; i < n; i++) taken.add(freeName(base, (x) => taken.has(x), o));
    return [...taken];
  };

  it('is the base, then counts', () => {
    expect(names(3, 'home')).toEqual(['home', 'home-2', 'home-3']);
    expect(names(3, 'home', { suffix: '-vi' })).toEqual(['home-vi', 'home-vi-2', 'home-vi-3']);
    expect(names(2, 'home', { from: 4 })).toEqual(['home-4', 'home-5']);
  });

  it('cuts what is too long off the base, never the language or the number', () => {
    const a = 'a'.repeat(200);
    expect(names(11, a, { suffix: '-pt-br' })).toEqual(['', ...Array.from({ length: 10 }, (_, i) => `-${i + 2}`)].map((n) => `${'a'.repeat(74 - n.length)}-pt-br${n}`));
    expect(names(2, `${'a'.repeat(77)}-bcd`)).toEqual([`${'a'.repeat(77)}-bc`, `${'a'.repeat(77)}-2`]);
    expect(slugify(`${'a'.repeat(79)} b`)).toBe('a'.repeat(79));
  });

  it('comes to an end', () => {
    const many = names(1003, 'x'.repeat(90));
    expect(new Set(many).size).toBe(1003);
    for (const x of many) expect(idStr.safeParse(x).success, x).toBe(true);
    expect(() => freeName('home', () => true)).toThrow('Found no free name for "home"');
  });
});

type Cmd = (name: string, input: unknown) => Promise<any>;
const RUN: Record<string, () => Promise<Cmd>> = {
  async Node() {
    const env = await makeEnv({ locales: ['en', 'pt-BR'] });
    cleaners.push(env.close);
    return env.ok;
  },
  async Workers() {
    const d = simDir();
    cleaners.push(d.clean);
    const sim = await startSim(d.dir);
    cleaners.push(sim.stop);
    const token = await setUp(sim.url);
    const cmd: Cmd = async (name, input) => {
      const r = await sim.cmd(token, name, input);
      if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
      return r.data;
    };
    await cmd('site.update', { patch: { locales: ['en', 'pt-BR'] } });
    return cmd;
  },
};

describe.each(Object.keys(RUN))('long titles on %s', (where) => {
  it('may come again and again, in every language', async () => {
    const cmd = await RUN[where]!();
    await cmd('blog.setup', {});
    const all: { id: string; slug: string }[] = [];
    for (const letters of [92, 200]) for (const type of ['article', 'category']) for (const locale of ['en', 'pt-BR']) {
      for (let i = 0; i < 3; i++) {
        const e = await cmd('entries.create', { type, locale, title: title(letters), fields: type === 'article' ? { body: '<p>Text.</p>' } : {} });
        for (const name of [e.id, e.slug]) expect(idStr.safeParse(name).success, name).toBe(true);
        expect(e.id).toMatch(new RegExp(`^${type}-how-to-choose-.*${locale === 'en' ? '' : '-pt-br'}(-\\d+)?$`));
        if (i) expect(e.slug).toMatch(/-\d+$/);
        all.push(e);
      }
    }
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
    // Each has a page of its own.
    await cmd('publish', {});
    const { entries } = await cmd('entries.list', { type: 'article', limit: 100 });
    expect(new Set(entries.map((e: any) => e.path)).size).toBe(12);
  });

  it('a page and its translation keep sections with long ids apart', async () => {
    const cmd = await RUN[where]!();
    const long = (end: string) => 'our-section-'.repeat(7).slice(0, 80 - end.length) + end;
    const ids = [long('a'), long('b'), long('-pt-br'), long('')];
    const slug = 'our-page-'.repeat(9).slice(0, 80);
    const page = await cmd('pages.create', { slug, title: title(200) });
    expect(page.id).toBe(slug);
    for (const id of ids) await cmd('sections.create', { id, page: page.id, html: `<section class="kz-section"><p>${id}</p></section>` });
    const own = await cmd('sections.create', { page: page.id, html: '<section class="kz-section"><p>own</p></section>' });
    expect(own.id).toBe(`${slug.slice(0, 78)}-5`);
    const other = await cmd('pages.translate', { id: page.id, locale: 'pt-BR' });
    const { sections } = await cmd('pages.get', { id: other.id });
    const names = sections.map((s: any) => s.id ?? s);
    expect(other.id).toBe(`${slug.slice(0, 74).replace(/-$/, '')}-pt-br`);
    expect(names).toHaveLength(5);
    expect(new Set([...names, ...ids, own.id]).size).toBe(10);
    for (const [i, id] of names.entries()) {
      expect(id).toMatch(/-pt-br(-\d)?$/);
      expect((await cmd('sections.get', { id })).html).toContain(`data-kz-section="${id}" class="kz-section"><p>${[...ids, 'own'][i]}</p>`);
    }
    // A second page with the same title in the other language, and the validity of all of it.
    expect((await cmd('pages.create', { slug, title: title(200), parent: page.id })).id).toMatch(/-2$/);
    expect((await cmd('validate', {})).errors).toEqual([]);
  });
});
