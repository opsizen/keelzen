import { afterEach, describe, expect, it } from 'vitest';
import { createNodePlatform } from '../src/adapters/node/platform.js';
import type { Site } from '../src/core/site.js';
import { exportSite } from '../src/export/static.js';
import { normPath, safePath } from '../src/core/urls.js';
import { makeEnv, hero, run, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const text = async (e: Env, p: string, host?: string) => (await e.get(p, host)).text();

describe('paths', () => {
  it('normPath and safePath', () => {
    expect(normPath('/a/b/')).toBe('/a/b');
    expect(normPath('/')).toBe('/');
    expect(safePath('/dịch-vụ/móng.tay')).toBe(true);
    for (const p of ['/../x', '/a/./b', 'x', '/a b', '/a?b']) expect(safePath(p), p).toBe(false);
  });

  it('pages.create refuses traversal slugs', async () => {
    env = await makeEnv();
    expect((await env.run('pages.create', { slug: '../../etc', title: 'x' })).ok).toBe(false);
  });
});

describe('publish, rollback, restore', () => {
  it('nothing is live until publish; publish makes the draft live; later edits stay draft', async () => {
    env = await makeEnv();
    expect((await env.get('/')).status).toBe(503);
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'First headline') });
    const p1 = await env.ok('publish', { message: 'v1' });
    expect(p1.snapshot).toBe(1);
    expect(await text(env, '/')).toContain('First headline');
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Second headline') });
    expect(await text(env, '/')).toContain('First headline');
    const preview = await env.ok('preview.render', { path: '/', full: true });
    expect(JSON.stringify(preview)).toContain('Second headline');
    await env.ok('publish', { message: 'v2' });
    expect(await text(env, '/')).toContain('Second headline');
  });

  it('preview.render shows an entry with what somebody types, in its page and in the lists, and stores none of it', async () => {
    env = await makeEnv();
    await env.ok('blog.setup');
    const { id, path } = await env.ok('entries.create', { type: 'article', title: 'Autumn colors', status: 'draft', fields: { body: '<p>Saved words</p>', summary: 'Short' } });
    const was = [await env.ok('entries.get', { id }), (await env.ok('revisions.list', { limit: 1 })).revisions[0].id];
    const typed = { id, title: 'Winter colors', fields: { body: '<p>Typed just now</p>' }, seo: { title: 'Winter' }, date: '2027-01-02' };
    const { html } = await env.ok('preview.render', { path, full: true, entry: typed });
    expect([html.includes('Winter colors'), html.includes('Typed just now'), html.includes('<title>Winter</title>'), html.includes('Saved words')]).toEqual([true, true, true, false]);
    expect((await env.ok('preview.render', { path: '/blog', entry: typed })).html).toContain('Winter colors');
    expect((await env.ok('preview.render', { path })).html).toContain('Saved words');
    expect([await env.ok('entries.get', { id }), (await env.ok('revisions.list', { limit: 1 })).revisions[0].id]).toEqual(was);
    // It is checked as when it is saved, a draft stays one, and the live site shows nothing of it.
    const refused = async (input: object) => { const r = await env!.run('preview.render', { path, ...input }); return r.ok ? r.data.status : r.error.code; };
    expect(await refused({ entry: { id, fields: { body: '<script>x</script>' } } })).toBe('unsafe_html');
    expect(await refused({ entry: { id: 'nobody' } })).toBe('entry_not_found');
    expect(await refused({ entry: typed, as: 'visitor' })).toBe(404);
    await env.ok('publish');
    expect(await refused({ entry: typed, as: 'live' })).toBe('invalid_input');
  });

  it('rollback repoints live without touching the draft; history.restore brings the draft back', async () => {
    env = await makeEnv();
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Version one') });
    await env.ok('publish', {});
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Version two') });
    await env.ok('publish', {});
    await env.ok('rollback', { snapshot: 1 });
    expect(await text(env, '/')).toContain('Version one');
    expect((await env.ok('sections.get', { id: 'home-hero' })).html).toContain('Version two');
    const hist = await env.ok('history.list', {});
    const snaps = (hist.snapshots ?? hist) as { id: number; published: boolean }[];
    expect(snaps.find((s) => s.published)?.id).toBe(1);
    await env.ok('history.restore', { snapshot: 1 });
    expect((await env.ok('sections.get', { id: 'home-hero' })).html).toContain('Version one');
    expect((await env.run('rollback', { snapshot: 99 })).ok).toBe(false);
  });

  it('history.list goes on after a page until the first publish, and loses and repeats nothing', async () => {
    env = await makeEnv();
    for (let i = 1; i <= 7; i++) {
      await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', `Version ${i}`) });
      await env.ok('publish', { message: `Version ${i}` });
    }
    await env.ok('rollback', { snapshot: 2 });
    const pages: any[] = [];
    for (let before: number | undefined; before !== null; before = pages.at(-1).next) pages.push(await env.ok('history.list', { limit: 3, ...(before ? { before } : {}) }));
    expect(pages.map((p) => p.snapshots.map((s: any) => s.id))).toEqual([[7, 6, 5], [4, 3, 2], [1]]);
    expect(pages.map((p) => [p.total, p.next, p.live])).toEqual([[7, 5, 2], [7, 2, 2], [7, null, 2]]);
    expect(pages.flatMap((p) => p.snapshots).filter((s: any) => s.published).map((s: any) => s.message)).toEqual(['Version 2']);
    // A page that ends with the first publish says so, and a new publish in between moves nothing.
    expect(await env.ok('history.list', { limit: 7 })).toMatchObject({ total: 7, next: null });
    await env.ok('publish');
    expect((await env.ok('history.list', { limit: 3, before: 5 })).snapshots.map((s: any) => s.id)).toEqual([4, 3, 2]);
    expect(await env.ok('history.list', { before: 1 })).toMatchObject({ snapshots: [], total: 8, next: null });
    expect((await env.run('history.list', { before: 0 })).ok).toBe(false);
  });

  it('revisions record before and after of each change', async () => {
    env = await makeEnv();
    await env.ok('pages.update', { id: 'home', title: 'New title' });
    const r = await env.ok('revisions.list', { entity: 'page', id: 'home', withBodies: true });
    const list = (r.revisions ?? r) as { before?: string | null; after?: string | null }[];
    expect(list.length).toBeGreaterThan(0);
    expect(String(list[0]!.after)).toContain('New title');
  });

  it('identical content shares objects (content addressed)', async () => {
    env = await makeEnv();
    await env.ok('publish', {});
    const n1 = env.platform.site('demo').db.get<{ n: number }>('SELECT COUNT(*) AS n FROM objects')!.n;
    await env.ok('publish', {});
    const n2 = env.platform.site('demo').db.get<{ n: number }>('SELECT COUNT(*) AS n FROM objects')!.n;
    expect(n2).toBe(n1);
  });
});

describe('publish.pending', () => {
  const short = (list: { kind: string; id: string }[]) => list.map((r) => `${r.kind}:${r.id}`).sort();

  it('lists what a publish adds, changes and removes, and is empty after it', async () => {
    env = await makeEnv();
    const first = await env.ok('publish.pending', {});
    expect(first.live).toBe(null);
    expect(short(first.added)).toEqual(['page:home', 'section:home-hero', 'settings:site', 'tokens:site']);
    await env.ok('pages.create', { slug: 'services', title: 'Services' });
    await env.ok('pages.create', { slug: 'old', title: 'Old page' });
    await env.ok('publish', {});
    expect(await env.ok('publish.pending', {})).toEqual({ live: 1, added: [], changed: [], removed: [], review: expect.any(String) });

    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'New headline') });
    await env.ok('pages.update', { id: 'services', slug: 'nail-services' });
    await env.ok('pages.update', { id: 'home', title: 'Demo Salon' }); // saved again, nothing changed
    await env.ok('pages.delete', { id: 'old' });
    await env.ok('pages.create', { slug: 'secret', title: 'Not ready', status: 'draft' });
    await env.ok('blog.setup', { categories: ['News'] });
    await env.ok('entries.create', { type: 'article', title: 'Hello', fields: { body: '<p>Hi.</p>' } });
    await env.ok('media.upload', { path: 'dot.svg', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64') });
    const p = await env.ok('publish.pending', {});
    expect(short(p.changed)).toEqual(['page:services', 'section:home-hero']);
    expect(p.changed).toContainEqual({ kind: 'section', id: 'home-hero', title: 'Demo Salon', locale: 'en', on: 'page:home' });
    expect(p.changed).toContainEqual({ kind: 'page', id: 'services', title: 'Services', locale: 'en' });
    expect(p.removed).toEqual([{ kind: 'page', id: 'old', title: 'Old page', locale: 'en' }]);
    expect(p.added).toContainEqual({ kind: 'entry', id: 'article-hello', title: 'Hello', locale: 'en', type: 'article' });
    expect(p.added).toContainEqual({ kind: 'media', id: 'dot.svg' });
    expect(p.added).toContainEqual({ kind: 'redirect', id: '/services', to: '/nail-services' });
    expect(p.added).toContainEqual({ kind: 'type', id: 'article', title: 'Article' });
    expect(short(p.added)).not.toContain('page:secret');
    await env.ok('publish', {});
    expect(await env.ok('publish.pending', {})).toEqual({ live: 2, added: [], changed: [], removed: [], review: expect.any(String) });
  });

  it('changes nothing in the database', async () => {
    env = await makeEnv();
    await env.ok('publish', {});
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Unpublished headline') });
    await env.ok('pages.update', { id: 'home', slug: 'start' });
    const db = env.platform.site('demo').db;
    const dump = () => JSON.stringify(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").map(({ name }) => [name, db.all(`SELECT * FROM "${name}"`)]));
    const writes = () => db.get<{ n: number }>('SELECT total_changes() AS n')!.n;
    const before = dump(), n = writes();
    const p = await env.ok('publish.pending', {});
    expect(p.changed.length).toBeGreaterThan(0);
    expect(writes()).toBe(n);
    expect(dump()).toBe(before);
  });
});

it('who gets the email about requests acts at once, so it does not wait for a publish', async () => {
  env = await makeEnv();
  await env.ok('publish');
  await env.ok('notifications.set', { provider: 'log' });
  expect((await env.ok('publish.pending')).changed).toEqual([]);
  await env.ok('site.update', { patch: { currency: 'EUR' } });
  expect((await env.ok('publish.pending')).changed).toEqual([{ kind: 'settings', id: 'site' }]);
});

describe('publish with the review of publish.pending', () => {
  const start = async () => {
    env = await makeEnv();
    await env.ok('pages.create', { slug: 'about', title: 'About' });
    await env.ok('publish', {});
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Seen headline') });
    return env;
  };

  it('publishes the list that was shown', async () => {
    const e = await start();
    const { review } = await e.ok('publish.pending', {});
    expect((await e.ok('publish.pending', { review })).review).toBe(review);
    expect((await e.ok('publish', { review })).snapshot).toBe(2);
    expect(await text(e, '/')).toContain('Seen headline');
  });

  it('is refused when somebody saved something after it; the fresh list marks that, and its review publishes', async () => {
    const e = await start();
    const { review } = await e.ok('publish.pending', {});
    await e.ok('pages.update', { id: 'about', title: 'About, edited later' });
    await e.ok('menus.set', { name: 'main', items: [{ label: 'About', href: '/about' }] });
    const r = await e.run('publish', { review });
    expect(r.error).toMatchObject({ code: 'draft_changed', data: { live: 1 } });
    expect(await text(e, '/')).not.toContain('Seen headline');
    const { added, changed } = r.error.data;
    expect(changed).toContainEqual({ kind: 'page', id: 'about', title: 'About, edited later', locale: 'en', sinceReview: true });
    expect([...added, ...changed]).toContainEqual({ kind: 'menu', id: 'main', locale: 'en', sinceReview: true });
    expect(changed).toContainEqual({ kind: 'section', id: 'home-hero', title: 'Demo Salon', locale: 'en', on: 'page:home' });
    expect((await e.run('publish.pending', { review })).error.code).toBe('draft_changed');
    expect((await e.ok('publish', { review: r.error.data.review })).snapshot).toBe(2);
    expect(await text(e, '/about')).toContain('About, edited later');
  });

  it('notices a second change of a record that the list named already', async () => {
    const e = await start();
    const { review } = await e.ok('publish.pending', {});
    await e.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Unseen headline') });
    expect((await e.run('publish', { review })).error.data.changed).toEqual([{ kind: 'section', id: 'home-hero', title: 'Demo Salon', locale: 'en', on: 'page:home', sinceReview: true }]);
  });

  it('is refused when another version went live meanwhile', async () => {
    const e = await start();
    await e.ok('publish', {});
    const { review } = await e.ok('publish.pending', {});
    await e.ok('rollback', { snapshot: 1 });
    expect((await e.run('publish', { review })).error).toMatchObject({ code: 'draft_changed', data: { live: 1, changed: [{ id: 'home-hero' }] } });
  });

  it('is not disturbed by drafts and by saving the same again, which put nothing else live', async () => {
    const e = await start();
    const { review } = await e.ok('publish.pending', {});
    await e.ok('pages.create', { slug: 'secret', title: 'Not ready', status: 'draft' });
    await e.ok('pages.update', { id: 'about', title: 'About' });
    expect((await e.ok('publish', { review })).snapshot).toBe(2);
  });

  it('a batch checks the review before it saves an article and publishes', async () => {
    const e = await start();
    await e.ok('blog.setup', { categories: ['News'] });
    const { id, updatedAt } = await e.ok('entries.create', { type: 'article', title: 'Hello', status: 'draft', fields: { body: '<p>Hi.</p>' } });
    const seen = await e.ok('publish.pending', {});
    const go = async (review: string) => (await e.ok('batch', { ops: [{ cmd: 'publish.pending', input: { review } }, { cmd: 'entries.update', input: { id, ifUpdatedAt: updatedAt, status: 'published' } }, { cmd: 'publish' }] })).results;
    await e.ok('pages.update', { id: 'about', title: 'Unseen' });
    const refused = await go(seen.review);
    expect(refused).toHaveLength(1);
    expect(refused[0].error.code).toBe('draft_changed');
    expect((await e.ok('entries.get', { id })).status).toBe('draft');
    expect((await go(refused[0].error.data.review)).map((r: { ok: boolean }) => r.ok)).toEqual([true, true, true]);
    expect((await e.get('/blog/hello')).status).toBe(200);
  });

  it('entries.update with ifUpdatedAt does not write over a version that was not read', async () => {
    let now = Date.parse('2027-01-31T08:00:00Z');
    env = await makeEnv({ now: () => new Date(now) });
    await env.ok('blog.setup', { categories: ['News'] });
    const { id, updatedAt } = await env.ok('entries.create', { type: 'article', title: 'Hello', fields: { body: '<p>Hi.</p>' } });
    now += 1000;
    const theirs = await env.ok('entries.update', { id, title: 'Theirs', ifUpdatedAt: updatedAt });
    expect((await env.run('entries.update', { id, title: 'Mine', ifUpdatedAt: updatedAt })).error.code).toBe('entry_changed');
    expect((await env.ok('entries.get', { id })).title).toBe('Theirs');
    expect(theirs.updatedAt).not.toBe(updatedAt);
  });
});

describe('a second process on the same database', () => {
  const start = async () => {
    env = await makeEnv();
    await env.ok('pages.create', { slug: 'about', title: 'About' });
    await env.ok('blog.setup');
    const { id } = await env.ok('entries.create', { type: 'article', title: 'Hello', status: 'draft', fields: { body: '<p>Hi.</p>' } });
    await env.ok('publish', {});
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Seen headline') });
    return { e: env, id: id as string, review: (await env.ok('publish.pending', {})).review as string };
  };

  /**
   * Runs `publish` again and again on a new site, each time with a save of another process right after the next read of the draft,
   * until there is no further read. Tells for each time whether the save got through, and what `publish` answered.
   */
  const atEachMoment = async (save: (theirs: Site) => void, publish: (e: Env, id: string, review: string) => Promise<any>, look: (e: Env, r: any, saved: boolean) => Promise<void>) => {
    const seen: boolean[] = [];
    for (let moment = 1; ; moment++) {
      const { e, id, review } = await start();
      const other = await createNodePlatform({ dataDir: e.dir, images: 'none', quiet: true });
      const theirs = other.platform.site('demo');
      theirs.db.exec('PRAGMA busy_timeout=0');
      const mine = e.platform.site('demo'), load = mine.loadDraft.bind(mine);
      let n = 0, saved: boolean | undefined;
      mine.loadDraft = () => {
        const d = load();
        if (++n === moment) {
          try { save(theirs); saved = true; } catch (x) { expect(String(x)).toMatch(/locked/); saved = false; }
        }
        return d;
      };
      try {
        const r = await publish(e, id, review);
        mine.loadDraft = load;
        if (saved === undefined) return seen;
        seen.push(saved);
        await look(e, r, saved);
      } finally {
        other.runner.stopAll();
        other.platform.closeAll();
        other.platform.ports.instanceDb.close();
        e.close();
      }
    }
  };
  const unseen = (theirs: Site) => theirs.putSection('cli', 'home-hero', hero('home-hero', 'Unseen headline'));

  it('a save through the CLI after the review leaves the live site alone and gives a fresh review', async () => {
    const { e, review } = await start();
    const cli = await run(process.execPath, ['--import', 'tsx', 'src/entry/cli.ts', 'cmd', 'pages.update', JSON.stringify({ id: 'about', title: 'From the shell' }), '--site', 'demo'], process.cwd(), { ...process.env, KEELZEN_DATA: e.dir });
    expect(cli.status, cli.out).toBe(0);
    const r = await e.run('publish', { review });
    expect(r.error).toMatchObject({ code: 'draft_changed', data: { live: 1, changed: expect.arrayContaining([{ kind: 'page', id: 'about', title: 'From the shell', locale: 'en', sinceReview: true }]) } });
    expect(r.error.data.review).not.toBe(review);
    expect((await e.ok('history.list', {})).snapshots).toHaveLength(1);
    expect(await text(e, '/about')).not.toContain('From the shell');
    expect((await e.ok('publish', { review: r.error.data.review })).snapshot).toBe(2);
    expect(await text(e, '/about')).toContain('From the shell');
  }, 60_000);

  it('cannot save between the check of the review and the snapshot (Publish screen)', async () => {
    const saves = await atEachMoment(unseen, (e, _id, review) => e.run('publish', { review }), async (e, r, saved) => {
      // What comes before that, while the website is checked, stops the publish.
      expect(r).toMatchObject(saved ? { ok: false, error: { code: 'draft_changed' } } : { ok: true, data: { snapshot: 2 } });
      expect((await text(e, '/')).includes('Seen headline')).toBe(!saved);
      expect(await text(e, '/')).not.toContain('Unseen headline');
    });
    expect(saves).toEqual([true, false]);
  }, 60_000);

  const batch = (id: string, review: string) => ({ ops: [{ cmd: 'publish.pending', input: { review } }, { cmd: 'entries.update', input: { id, status: 'published' } }, { cmd: 'publish' }] });

  it('a save between the commands of a batch stops its publish (article editor)', async () => {
    const saves = await atEachMoment(unseen, (e, id, review) => e.ok('batch', batch(id, review)), async (e, { results }, saved) => {
      const last = results.at(-1);
      expect(last).toMatchObject({ cmd: 'publish', ok: !saved });
      expect(await text(e, '/')).not.toContain('Unseen headline');
      if (!saved) return expect(await text(e, '/')).toContain('Seen headline');
      expect(last.error).toMatchObject({ code: 'draft_changed', data: { live: 1, changed: expect.arrayContaining([{ kind: 'section', id: 'home-hero', title: 'Demo Salon', locale: 'en', on: 'page:home', sinceReview: true }]) } });
      expect((await e.ok('history.list', {})).snapshots).toHaveLength(1);
      expect((await e.get('/blog/hello')).status).toBe(404);
      // What the batch saved itself is not marked.
      expect(last.error.data.added).toContainEqual({ kind: 'entry', id: 'article-hello', title: 'Hello', locale: 'en', type: 'article' });
      expect((await e.ok('publish', { review: last.error.data.review })).snapshot).toBe(2);
      expect(await text(e, '/')).toContain('Unseen headline');
    });
    expect(saves).toContain(true);
    expect(saves.at(-1)).toBe(false);
  }, 60_000);

  it('a draft saved meanwhile does not stop a batch, and its review stands for one publish', async () => {
    await atEachMoment((theirs) => theirs.putPage('cli', { ...theirs.page('about')!, id: 'secret', slug: 'secret', group: 'secret', status: 'draft' }), async (e, id, review) => {
      const { ops } = batch(id, review);
      return e.ok('batch', { ops: [...ops, { cmd: 'pages.update', input: { id: 'about', title: 'Next' } }, { cmd: 'publish' }] });
    }, async (_e, { results }) => expect(results.map((r: { ok: boolean }) => r.ok)).toEqual([true, true, true, true, true]));
  }, 60_000);

  it('a rollback between the commands of a batch stops its publish', async () => {
    const { e, id } = await start();
    await e.ok('publish', {});
    await e.ok('pages.update', { id: 'about', title: 'About us' });
    const { ops } = batch(id, (await e.ok('publish.pending', {})).review);
    const { results } = await e.ok('batch', { ops: [ops[0], { cmd: 'rollback', input: { snapshot: 1 } }, ops[2]] });
    expect(results.at(-1).error).toMatchObject({ code: 'draft_changed', data: { live: 1 } });
  });
});

describe('redirects', () => {
  it('changing a published slug adds a 301; renaming again collapses the chain', async () => {
    env = await makeEnv();
    await env.ok('pages.create', { slug: 'services', title: 'Services' });
    await env.ok('sections.create', { id: 'svc', page: 'services', html: hero('svc', 'Our services') });
    await env.ok('publish', {});
    expect(await text(env, '/services')).toContain('Our services');
    await env.ok('pages.update', { id: 'services', slug: 'nail-services' });
    const p = await env.ok('publish', {});
    expect(p.redirectsAdded.length).toBe(1);
    let r = await env.get('/services');
    expect(r.status).toBe(301);
    expect(r.headers.get('location')).toBe('/nail-services');
    await env.ok('pages.update', { id: 'services', slug: 'menu' });
    await env.ok('publish', {});
    r = await env.get('/services');
    expect(r.headers.get('location')).toBe('/menu');
    r = await env.get('/nail-services');
    expect(r.headers.get('location')).toBe('/menu');
    expect((await env.get('/menu')).status).toBe(200);
  });

  it('a link to the address that a page had does not stop the publish that leads it on', async () => {
    env = await makeEnv();
    await env.ok('pages.create', { slug: 'about', title: 'About' });
    await env.ok('menus.set', { name: 'main', items: [{ label: 'About', href: '/about' }] });
    await env.ok('publish', {});
    const errors = async () => (await env!.ok('validate')).errors.map((e: any) => e.data.to);
    await env.ok('pages.update', { id: 'about', status: 'draft' });
    expect(await errors()).toEqual(['/about']);
    await env.ok('pages.update', { id: 'about', status: 'published', slug: 'team' });
    expect(await errors()).toEqual([]);
    expect((await env.ok('publish', {})).redirectsAdded).toMatchObject([{ from: '/about', to: '/team' }]);
  });

  it('manual redirects; a slash at the end shows the same page; unknown paths 404', async () => {
    env = await makeEnv();
    await env.ok('pages.create', { slug: 'about', title: 'About' });
    await env.ok('redirects.set', { from: '/old-about', to: '/about' });
    await env.ok('publish', {});
    const r = await env.get('/old-about');
    expect(r.status).toBe(301);
    expect(r.headers.get('location')).toBe('/about');
    const t = await env.get('/about/');
    expect(t.status).toBe(200);
    expect(await t.text()).toBe(await (await env.get('/about')).text());
    expect((await env.get('/nope')).status).toBe(404);
  });

  it('the address of a former website can have a space, typed or encoded: one redirect, also in the static export', async () => {
    env = await makeEnv();
    const list = async () => (await env!.ok('redirects.list')).redirects.map((r: any) => [r.from, r.to]);
    const at = async (path: string) => { const r = await env!.get(path); return [r.status, r.headers.get('location')]; };
    for (const [from, stored] of [['/old price.html', '/old%20price.html'], ['/files/Gi%C3%A1%20list.pdf', '/files/Giá%20list.pdf'], ['/media/menu (1).pdf', '/media/menu%20(1).pdf'], ["/Tom & Kim's, 50+.html ", "/Tom%20&%20Kim's,%2050+.html"]])
      expect((await env.ok('redirects.set', { from, to: '/' })).from, from).toBe(stored);
    // The other way to write it is the same one.
    await env.ok('redirects.set', { from: '/old%20price.html', to: '/#prices' });
    expect((await list()).filter(([from]: string[]) => from!.startsWith('/old'))).toEqual([['/old%20price.html', '/#prices']]);
    for (const [from, code] of [['/100%.html', 'bad_path'], ['/a%2Fb', 'bad_path'], ['/a%20/%2E%2E/b', 'bad_path'], ['/a\nb', 'bad_path'], ['/a*', 'bad_path'], ['/a:b', 'bad_path'], ['/%61dmin/old page', 'address_reserved']])
      expect((await env.run('redirects.set', { from, to: '/' })).error?.code, from).toBe(code);
    expect((await env.run('redirects.set', { from: '/a b', to: '/a%20b' })).error.code).toBe('redirect_loop');

    // A link of the site to such an address is no broken one.
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Hi', '<a href="/old%20price.html">Prices</a>') });
    await env.ok('publish', {});
    for (const [path, query] of [['/old%20price.html', ''], ['/old%20price.html/', ''], ['/old%20price.html?x=1', '?x=1']]) expect(await at(path!), path).toEqual([301, `/${query}#prices`]);
    expect(await at('/files/Gi%C3%A1%20list.pdf')).toEqual([301, '/']);
    for (const path of ['/media/menu%20(1).pdf', '/media/menu%20%281%29.pdf', "/Tom%20&%20Kim's,%2050+.html"]) expect(await at(path), path).toEqual([301, '/']);
    for (const path of ['/old', '/old%2520price.html', '/old+price.html']) expect((await at(path))[0], path).toBe(404);
    let lines: string[] = [];
    await exportSite(env.platform, 'demo', async (p, body) => { if (p === '_redirects') lines = String(body).split('\n').filter((x) => x && !/^\/(?:\*|feed|embed|amp|trackback)/.test(x)); }, { origin: 'https://demo.test' });
    // One line each, beside those for the endings of WordPress; "á" is written with small letters in the code too, as WordPress does.
    expect(lines).toHaveLength(5);
    for (const line of lines) expect(line.split(' '), line).toHaveLength(3);

    expect((await env.ok('redirects.delete', { from: '/old price.html' })).deleted).toBe('/old%20price.html');
    expect(await list()).toHaveLength(3);
    await env.ok('undo');
    expect(await list()).toHaveLength(4);
  });
});

describe('i18n', () => {
  it('English default, /vi prefix, hreflang alternates, translated UI strings and sitemap alternates', async () => {
    env = await makeEnv({ locales: ['en', 'vi'] });
    await env.ok('pages.create', { slug: 'services', title: 'Services' });
    await env.ok('pages.translate', { id: 'services', locale: 'vi', slug: 'dich-vu', title: 'Dịch vụ' });
    await env.ok('forms.set', { id: 'contact', fields: [{ name: 'name', label: { en: 'Name', vi: 'Tên' }, required: true }] });
    await env.ok('sections.create', { id: 'form-vi', page: 'services-vi', html: '<section data-kz-section="form-vi" class="kz-section"><div class="kz-container"><kz-form name="contact"></kz-form></div></section>' });
    await env.ok('publish', {});
    const en = await text(env, '/services');
    expect(en).toContain('<html lang="en"');
    expect(en).toMatch(/hreflang="vi" href="https:\/\/demo\.test\/vi\/dich-vu"/);
    expect(en).toMatch(/hreflang="x-default"/);
    const vi = await text(env, '/vi/dich-vu');
    expect(vi).toContain('<html lang="vi"');
    expect(vi).toContain('Tên');
    expect(vi).toContain('name="_kz_locale" value="vi"');
    const sm = await text(env, '/sitemap.xml');
    expect(sm).toContain('<loc>https://demo.test/services</loc>');
    expect(sm).toContain('xhtml:link rel="alternate" hreflang="vi" href="https://demo.test/vi/dich-vu"');
    expect((await env.get('/vi')).status).toBe(200);
  });

  it('money is formatted with the site currency', async () => {
    env = await makeEnv();
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Gel manicure <kz-money value="45"></kz-money>') });
    await env.ok('publish', {});
    expect(await text(env, '/')).toContain('$45');
  });
});
