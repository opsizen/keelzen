// Taking changes back: undo, revisions.revert, history.restore that keeps drafts, and replaced pictures that come back.
import { afterEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { afterUndo } from '../admin/src/lib/afterUndo.js';
import { SITE_SCHEMA_VERSION } from '../src/core/db-schema.js';
import type { Actor, Scope } from '../src/core/instance.js';
import { mediaCss, originalKey, originalsPrefix } from '../src/core/media.js';
import { exportSite } from '../src/export/static.js';
import { hero, makeEnv, UNDO_V4, whenMade, type Env } from './helpers.js';

let env: Env;
afterEach(() => env?.close());

/** Call tools over MCP with a token of its own, as an agent does. */
function agent(e: Env, scopes: Scope[] = ['publish']) {
  const token = e.token(scopes);
  return async (name: string, args: unknown = {}) => {
    const r = await e.app.request('/mcp', {
      method: 'POST', headers: { host: 'demo.test', authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const { result } = (await r.json()) as any;
    return result.structuredContent as { ok: boolean; data: any; error: any };
  };
}
const actor = (id: string, scopes: Scope[]): Actor => ({ id, name: id, scopes, site: 'demo', via: 'mcp' });
const live = async (path = '/') => (await env.get(path)).text();
const site = () => env.platform.site('demo');
const svg = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="${color}"/></svg>`;
const b64 = (body: string | Uint8Array) => Buffer.from(body).toString('base64');
const revisionsOf = async (entity: string, id?: string) => (await env.ok('revisions.list', { entity, ...(id ? { id } : {}) })).revisions as { id: number; change: string }[];

describe('undo', () => {
  it('through MCP: edit a section, publish, undo, publish; the old text is live again and changes made in between stay', async () => {
    env = await makeEnv();
    const call = agent(env), other = agent(env);
    await call('sections_update', { id: 'home-hero', html: hero('home-hero', 'Good text') });
    await call('pages_create', { slug: 'about', title: 'About' });
    await call('publish');
    await call('sections_update', { id: 'home-hero', html: hero('home-hero', 'Bad text') });
    // Another agent with the same token name works in between; its changes are not the caller's.
    await other('sections_create', { id: 'about-team', page: 'about', html: hero('about-team', 'Our team') });
    await call('publish');
    expect(await live()).toContain('Bad text');

    const r = await call('undo');
    expect(r.data.undone).toMatchObject([{ records: [{ entity: 'section', entityId: 'home-hero', change: 'update' }] }]);
    expect(r.data.undone).toHaveLength(1);
    expect(await live()).toContain('Bad text');
    await call('publish');
    expect(await live()).toContain('Good text');
    expect(await live()).not.toContain('Bad text');
    expect(await live('/about')).toContain('Our team');
  });

  it('takes a section and its place on the page back in one step', async () => {
    env = await makeEnv();
    const call = agent(env);
    await call('sections_create', { id: 'extra', page: 'home', html: hero('extra', 'Extra') });
    expect(site().page('home')!.sections).toEqual(['home-hero', 'extra']);
    const r = await call('undo');
    expect(r.data.undone).toHaveLength(1);
    expect(r.data.undone[0].records.map((x: any) => `${x.entity}:${x.entityId}`).sort()).toEqual(['page:home', 'section:extra']);
    expect(site().page('home')!.sections).toEqual(['home-hero']);
    expect(site().section('extra')).toBeUndefined();
  });

  it('goes further back each time, counts the commands of a batch one by one, and stops at the new site itself', async () => {
    env = await makeEnv();
    const title = () => site().page('home')!.title;
    await env.ok('batch', { ops: ['One', 'Two', 'Three', 'Four'].map((t) => ({ cmd: 'pages.update', input: { id: 'home', title: t } })) });
    await env.ok('undo');
    expect(title()).toBe('Three');
    expect((await env.ok('undo', { steps: 2 })).undone).toHaveLength(2);
    expect(title()).toBe('One');
    await env.ok('pages.update', { id: 'home', title: 'Five' });
    expect((await env.ok('undo', { steps: 9 })).undone).toHaveLength(2);
    expect(title()).toBe('Demo Salon');
    expect((await env.run('undo')).error.code).toBe('nothing_to_undo');
    expect(title()).toBe('Demo Salon');
  });

  it('an undo can be undone', async () => {
    env = await makeEnv();
    await env.ok('pages.update', { id: 'home', title: 'Wanted' });
    const { undone } = await env.ok('undo');
    expect(site().page('home')!.title).toBe('Demo Salon');
    await env.ok('revisions.revert', { id: undone[0].records[0].revision });
    expect(site().page('home')!.title).toBe('Wanted');
    await env.ok('undo');
    expect(site().page('home')!.title).toBe('Demo Salon');
  });

  it('refuses all steps when somebody else changed one of the records later', async () => {
    env = await makeEnv();
    const a = agent(env), b = agent(env);
    await a('pages_update', { id: 'home', title: 'From A' });
    await b('pages_update', { id: 'home', title: 'From B' });
    await a('sections_update', { id: 'home-hero', html: hero('home-hero', 'From A') });
    const r = await a('undo', { steps: 2 });
    expect(r.error).toMatchObject({ code: 'changed_later', data: { newer: [{ entity: 'page', entityId: 'home', actor: 'agent' }] } });
    expect(site().section('home-hero')).toContain('From A');
    expect((await a('undo')).ok).toBe(true);
  });

  it('after a publish it takes back the last edit, not the redirects the publish made', async () => {
    env = await makeEnv();
    await env.ok('pages.create', { slug: 'old', title: 'Page' });
    await env.ok('publish');
    await env.ok('pages.update', { id: 'old', slug: 'new' });
    expect((await env.ok('publish')).redirectsAdded).toHaveLength(1);
    const { undone } = await env.ok('undo');
    expect(undone[0].records).toMatchObject([{ entity: 'page', entityId: 'old' }]);
    await env.ok('publish');
    expect((await env.get('/old')).status).toBe(200);
    // Browsers can remember that the old address led to the new one, so the page is shown there too.
    const between = await env.get('/new');
    expect(between.status).toBe(200);
    expect(await between.text()).toContain('<link rel="canonical" href="https://demo.test/old">');
  });
});

describe('revisions.revert', () => {
  it('puts every kind of record back: created, changed and deleted ones', async () => {
    env = await makeEnv();
    await env.ok('types.set', { id: 'tag', def: { name: 'Tag', fields: [] } });
    const media = (color: string) => ['media.upload', { path: 'a.svg', data: b64(svg(color)), overwrite: true }] as const;
    const type = (name: string) => ({ id: 'team', def: { name, fields: [{ name: 'role', label: 'Role', type: 'text' }] } });
    const kinds: Record<string, { id: string; make?: readonly [string, unknown]; change: readonly [string, unknown]; remove?: readonly [string, unknown] }> = {
      page: { id: 'p', make: ['pages.create', { id: 'p', slug: 'p', title: 'One' }], change: ['pages.update', { id: 'p', title: 'Two', navTitle: 'T' }], remove: ['pages.delete', { id: 'p' }] },
      section: { id: 's', make: ['sections.create', { id: 's', html: hero('s', 'One') }], change: ['sections.update', { id: 's', html: hero('s', 'Two') }], remove: ['sections.delete', { id: 's' }] },
      entry: { id: 'e', make: ['entries.create', { id: 'e', type: 'tag', title: 'One' }], change: ['entries.update', { id: 'e', title: 'Two' }], remove: ['entries.delete', { id: 'e' }] },
      component: { id: 'c', make: ['components.set', { name: 'c', html: '<b>1</b>', description: 'D' }], change: ['components.set', { name: 'c', html: '<b>2</b>' }], remove: ['components.delete', { name: 'c' }] },
      menu: { id: 'main:en', make: ['menus.set', { name: 'main', items: [{ label: 'Home', href: '/' }] }], change: ['menus.set', { name: 'main', items: [] }], remove: ['menus.delete', { name: 'main' }] },
      form: { id: 'f', make: ['forms.set', { id: 'f', fields: [{ name: 'name', label: 'Name' }] }], change: ['forms.set', { id: 'f', fields: [{ name: 'phone', label: 'Phone' }] }], remove: ['forms.delete', { id: 'f' }] },
      type: { id: 'team', make: ['types.set', type('One')], change: ['types.set', type('Two')], remove: ['types.delete', { id: 'team' }] },
      media: { id: 'a.svg', make: media('red'), change: media('blue'), remove: ['media.delete', { path: 'a.svg' }] },
      redirect: { id: '/x', make: ['redirects.set', { from: '/x', to: '/' }], change: ['redirects.set', { from: '/x', to: '/p' }], remove: ['redirects.delete', { from: '/x' }] },
      settings: { id: 'site', change: ['site.update', { patch: { name: 'Other name' } }] },
      tokens: { id: 'site', change: ['tokens.update', { patch: { colors: { primary: '#123456' } } }] },
    };
    const state = () => {
      const d = site().loadDraft();
      const plain = (x: any) => { const { updatedAt: _a, createdAt: _b, textAt: _c, ...rest } = x; return rest; };
      return JSON.parse(JSON.stringify({ ...d, at: '', pages: d.pages.map(plain), entries: d.entries.map(plain), media: [...d.media.values()].map(plain), sections: [...d.sections].sort(), components: [...d.components], menus: [...d.menus], forms: [...d.forms], types: [...d.types] }));
    };
    for (const [entity, k] of Object.entries(kinds)) {
      for (const [cmd, input] of [k.make, k.change, k.remove].filter((x) => !!x)) {
        const before = state();
        await env.ok(cmd, input);
        const after = state();
        expect(after, cmd).not.toEqual(before);
        const [r] = await revisionsOf(entity, k.id);
        expect(await env.ok('revisions.revert', { id: r!.id }), cmd).toMatchObject({ reverted: r!.id, entity, entityId: k.id });
        expect(state(), `${cmd} taken back`).toEqual(before);
        const [back] = await revisionsOf(entity, k.id);
        await env.ok('revisions.revert', { id: back!.id });
        expect(state(), `${cmd} again`).toEqual(after);
      }
    }
    expect(env.platform.instance.sites()[0]!.name).toBe('Other name');
    const [r] = await revisionsOf('settings');
    await env.ok('undo', { steps: 1 });
    expect(r).toBeDefined();
  });

  it('refuses when the record changed later and names the later change; force goes ahead', async () => {
    env = await makeEnv();
    await env.ok('pages.update', { id: 'home', title: 'Second' });
    const [r] = await revisionsOf('page', 'home');
    await env.ok('pages.update', { id: 'home', title: 'Third' }, actor('kim', ['content']));
    const [later] = await revisionsOf('page', 'home');
    const no = await env.run('revisions.revert', { id: r!.id });
    expect(no.error).toMatchObject({ code: 'changed_later', data: { newer: [{ id: later!.id, actor: 'kim', change: 'update' }] } });
    expect(no.error.message).toContain(`revision ${later!.id} (update by kim`);
    expect(site().page('home')!.title).toBe('Third');
    expect((await env.ok('revisions.get', { id: r!.id })).newer).toMatchObject([{ id: later!.id }]);
    await env.ok('revisions.revert', { id: r!.id, force: true });
    expect(site().page('home')!.title).toBe('Demo Salon');
    // A second time there is nothing left to do.
    expect(await env.ok('revisions.revert', { id: r!.id })).toMatchObject({ reverted: null });
    expect(await env.ok('revisions.get', { id: r!.id })).toMatchObject({ undone: true, newer: [], before: expect.stringContaining('Demo Salon'), after: expect.stringContaining('Second') });
    expect((await env.run('revisions.revert', { id: 9999 })).error.code).toBe('revision_not_found');
  });

  it('a later change that was taken back itself is not in the way', async () => {
    env = await makeEnv();
    await env.ok('pages.update', { id: 'home', title: 'Second' });
    const [r] = await revisionsOf('page', 'home');
    await env.ok('pages.update', { id: 'home', title: 'Third' });
    await env.ok('undo');
    await env.ok('revisions.revert', { id: r!.id });
    expect(site().page('home')!.title).toBe('Demo Salon');
  });

  it('needs the scope of the original change', async () => {
    env = await makeEnv();
    const writer = actor('writer', ['content']), designer = actor('designer', ['design']);
    await env.ok('pages.update', { id: 'home', title: 'New' });
    await env.ok('tokens.update', { patch: { colors: { primary: '#123456' } } });
    await env.ok('media.upload', { path: 'a.svg', data: b64(svg('red')) });
    await env.ok('media.upload', { path: 'a.svg', data: b64(svg('blue')), overwrite: true });
    await env.ok('notifications.set', { provider: 'log' });
    const tries = async (entity: string, who: Actor) => {
      const [r] = await revisionsOf(entity);
      const res = await env.run('revisions.revert', { id: r!.id }, who);
      return res.ok ? 'ok' : `${res.error.code}: ${/scope "(\w+)"/.exec(res.error.message)?.[1]}`;
    };
    expect(await tries('tokens', writer)).toBe('forbidden: design');
    expect(await tries('settings', designer)).toBe('forbidden: admin');
    expect(await tries('media', designer)).toBe('forbidden: publish');
    expect(await tries('tokens', designer)).toBe('ok');
    expect(await tries('page', writer)).toBe('ok');
    expect(await tries('page', actor('reader', ['read']))).toBe('forbidden: content');
  });
});

describe('taking back from a list that is out of date (batch, ifUnchanged)', () => {
  const dana = actor('Dana', ['publish']), bob = actor('Bob', ['publish']);
  const text = (id: string, words: string) => `<section data-kz-section="${id}" class="kz-section"><h2>${words}</h2></section>`;
  const newest = async () => (await env.ok('revisions.list', { limit: 1 })).revisions[0].id as number;
  /** Takes the first change of each record since the publish back with force, as the panel of the admin does. */
  const back = async (revision: number, records: string[], more = {}) => {
    const ops = records.map((key) => { const [entity, id] = key.split(':') as [string, string]; return { cmd: 'revisions.revert', input: { id: firsts.get(`${entity}:${id}`), force: true, keepSections: true } }; });
    return env.run('batch', { ifUnchanged: { revision, records, ...more }, ops }, dana);
  };
  const firsts = new Map<string, number>();
  const start = async () => {
    env = await makeEnv();
    for (const id of ['a', 'b']) await env.ok('sections.create', { id, page: 'home', html: text(id, id) });
    await env.ok('publish');
    await env.ok('sections.update', { id: 'a', html: text('a', 'By Dana') }, dana);
    firsts.set('section:a', await newest());
    await env.ok('pages.update', { id: 'home', title: 'By Dana' }, dana);
    firsts.set('page:home', await newest());
  };

  it.each([
    ['a new text', 'section:a', 'sections.update', { id: 'a', html: text('a', 'By Bob') }],
    ['another field', 'page:home', 'pages.update', { id: 'home', navTitle: 'By Bob' }],
    ['a new order', 'page:home', 'pages.update', { id: 'home', sections: ['b', 'a', 'home-hero'] }],
    ['a deleted section', 'page:home', 'sections.delete', { id: 'b' }],
  ])('%s of somebody else stays, nothing is taken back, and the refusal says who it was', async (_, key, cmd, input) => {
    await start();
    const seen = await newest();
    await env.ok(cmd, input, bob);
    const state = () => [site().page('home'), site().section('a'), site().section('b')], was = state();
    expect((await back(seen, ['section:a', 'page:home'])).error).toMatchObject({ code: 'changed_since', data: { newer: [{ actor: 'Bob', entity: key.split(':')[0] }], live: 1 } });
    expect(state()).toEqual(was);
    // Whoever has read it may take it back, and all of it goes.
    expect((await back(await newest(), ['section:a', 'page:home'])).data.results.map((r: any) => r.ok)).toEqual([true, true]);
    expect([site().page('home')!.title, site().page('home')!.navTitle, site().section('a')]).toEqual(['Demo Salon', undefined, text('a', 'a')]);
  });

  it('what somebody else did elsewhere, or took back again, is not in the way', async () => {
    await start();
    const seen = await newest();
    await env.ok('sections.update', { id: 'b', html: text('b', 'By Bob') }, bob);
    await env.ok('sections.update', { id: 'a', html: text('a', 'By Bob') }, bob);
    await env.ok('undo', {}, bob);
    expect((await back(seen, ['section:a'], { live: 1 })).ok).toBe(true);
    expect([site().section('a'), site().section('b')]).toEqual([text('a', 'a'), text('b', 'By Bob')]);
  });

  it('a setting counts for itself; another live version stops all, and so does a record that cannot be', async () => {
    await start();
    const seen = await newest(), phone = (records: string[], more = {}) => env.run('batch', { ifUnchanged: { revision: seen, records, ...more }, ops: [{ cmd: 'site.update', input: { patch: { business: { phone: '+15555550100' } } } }] }, dana);
    await env.ok('site.update', { patch: { business: { hours: [{ days: ['Mo'], opens: '09:00', closes: '17:00' }] } } }, bob);
    expect((await phone(['settings:business.phone'])).ok).toBe(true);
    expect((await phone(['settings:business.phone', 'settings:business.hours'])).error).toMatchObject({ code: 'changed_since', data: { newer: [{ actor: 'Bob' }, { actor: 'Dana' }] } });
    expect((await phone(['settings:site'])).error.code).toBe('changed_since');
    expect((await phone(['pages:home'])).error.code).toBe('invalid_input');
    for (const none of ['nope', 'business.nope', 'header.cta.href.x', 'currency.x']) expect((await phone([`settings:${none}`])).error, none).toMatchObject({ code: 'invalid_input', message: `There is no setting "${none}".`, field: 'ifUnchanged.records' });
    for (const there of ['header.cta', 'header.cta.href', 'announcement.text.en', 'business.address.country', 'notifications.provider', 'notFound.title', 'css', 'dock.enabled']) expect((await phone([`settings:${there}`])).ok, there).toBe(true);
    await env.ok('publish', {}, bob);
    expect((await phone(['section:a'], { live: 1 })).error).toMatchObject({ code: 'changed_since', data: { newer: [], live: 2 } });
  });
});

describe('something new that is used elsewhere by now', () => {
  const dana = actor('Dana', ['admin']), bob = actor('Bob', ['admin']);
  const text = (id: string, inner = `<h2>${id}</h2>`) => `<section data-kz-section="${id}" class="kz-section">${inner}</section>`;
  /** Dana makes something; the id of its revision. */
  const make = async (cmd: string, input: object, entity: string, id: string) => { await env.ok(cmd, input, dana); return (await revisionsOf(entity, id)).find((r: any) => r.change === 'create')!.id as number; };
  const last = () => site().db.get<{ id: number }>('SELECT MAX(id) AS id FROM revisions')!.id;
  const back = (ids: number[], { patches = [], ...more }: { patches?: object[]; [k: string]: unknown } = {}, by = dana) => env.run('batch', { ifUnchanged: { revision: last(), records: [], undoes: ids, patches, ...more },
    ops: [...ids.map((id) => ({ cmd: 'revisions.revert', input: { id, force: true, keepSections: true } })), ...patches.map((patch) => ({ cmd: 'site.update', input: { patch } }))] }, by);
  const start = async () => {
    env = await makeEnv();
    await env.ok('pages.create', { id: 'team', slug: 'team', title: 'Team' });
    await env.ok('sections.create', { id: 'words', page: 'team', html: text('words') });
    await env.ok('media.upload', { path: 'logo.svg', data: b64(svg('red')), alt: 'Logo' });
    await env.ok('publish');
  };
  const script = 'customElements.define("a-bell", class extends HTMLElement {});';
  const drawing = { path: 'a-b.svg', data: b64('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>'), alt: 'A' };

  it.each<[string, string, object, string, string, string, object, object]>([
    ['a section on a page', 'sections.create', { id: 'offer', page: 'home', html: text('offer') }, 'section', 'offer', 'pages.update', { id: 'team', sections: ['words', 'offer'] }, { entity: 'page', id: 'team', title: 'Team' }],
    ['a component in a text', 'components.set', { name: 'hint', html: '<p>Hint</p>' }, 'component', 'hint', 'sections.update', { id: 'words', html: text('words', '<kz-component name="hint"></kz-component>') }, { entity: 'page', id: 'team', title: 'Team' }],
    ['a component in another one', 'components.set', { name: 'hint', html: '<p>Hint</p>' }, 'component', 'hint', 'components.set', { name: 'box', html: '<kz-component name="hint"></kz-component>', description: 'A box' }, { entity: 'component', id: 'box', title: 'A box' }],
    ['a form in a text', 'forms.create', { id: 'ask', fields: [{ name: 'email', type: 'email', label: 'Email' }] }, 'form', 'ask', 'sections.update', { id: 'words', html: text('words', '<kz-form name="ask"></kz-form>') }, { entity: 'page', id: 'team', title: 'Team' }],
    ['a picture in a text', 'media.upload', drawing, 'media', 'a-b.svg', 'sections.update', { id: 'words', html: text('words', '<img src="/media/a-b.svg" alt="A">') }, { entity: 'page', id: 'team', title: 'Team', section: 'words' }],
    ['the same, typed without the first slash', 'media.upload', drawing, 'media', 'a-b.svg', 'sections.update', { id: 'words', html: text('words', '<img src="media/a-b.svg" alt="A">') }, { entity: 'page', id: 'team', title: 'Team', section: 'words' }],
    ['a file behind an item of a menu', 'media.upload', drawing, 'media', 'a-b.svg', 'menus.set', { name: 'main', items: [{ label: 'Card', href: '/media/a-b.svg' }] }, { entity: 'menu', id: 'main:en' }],
    ['a file behind an old address', 'media.upload', drawing, 'media', 'a-b.svg', 'redirects.set', { from: '/card', to: '/media/a-b.svg' }, { entity: 'redirect', id: '/card' }],
    ['a list in a text', 'types.set', { id: 'price', def: { name: 'Prices', fields: [] } }, 'type', 'price', 'sections.update', { id: 'words', html: text('words', '<kz-slot name="list" of="price"></kz-slot>') }, { entity: 'page', id: 'team', title: 'Team' }],
    ['a script in a text', 'scripts.set', { id: 'bell', code: script, elements: ['a-bell'] }, 'script', 'bell', 'sections.update', { id: 'words', html: text('words', '<a-bell>Ring</a-bell>') }, { entity: 'page', id: 'team', title: 'Team' }],
    ['a page in a menu', 'pages.create', { id: 'jobs', slug: 'jobs', title: 'Jobs' }, 'page', 'jobs', 'menus.set', { name: 'main', items: [{ label: 'Us', children: [{ label: 'Jobs', href: '/jobs#now' }] }] }, { entity: 'menu', id: 'main:en' }],
    ['a page in a text', 'pages.create', { id: 'jobs', slug: 'jobs', title: 'Jobs' }, 'page', 'jobs', 'sections.update', { id: 'words', html: text('words', '<a href="/jobs">Jobs</a>') }, { entity: 'page', id: 'team', title: 'Team' }],
    ['a page behind the button', 'pages.create', { id: 'jobs', slug: 'jobs', title: 'Jobs' }, 'page', 'jobs', 'site.update', { patch: { header: { cta: { label: 'Jobs', href: '/jobs' } } } }, { entity: 'settings', id: 'header.cta.href' }],
    ['a page above another one', 'pages.create', { id: 'jobs', slug: 'jobs', title: 'Jobs' }, 'page', 'jobs', 'pages.create', { id: 'cook', slug: 'cook', title: 'Cook', parent: 'jobs' }, { entity: 'page', id: 'cook', title: 'Cook' }],
    ['a list behind the choices of a form', 'types.set', { id: 'price', def: { name: 'Prices', fields: [] } }, 'type', 'price', 'forms.create', { id: 'ask', fields: [{ name: 'what', type: 'select', label: 'What', optionsFrom: { type: 'price' } }] }, { entity: 'form', id: 'ask' }],
    ['a card of a list', 'components.set', { name: 'hint', html: '<p>Hint</p>' }, 'component', 'hint', 'types.set', { id: 'price', def: { name: 'Prices', fields: [], card: 'hint' } }, { entity: 'type', id: 'price', title: 'Prices' }],
    ['the page of an entry', 'components.set', { name: 'hint', html: '<p>Hint</p>' }, 'component', 'hint', 'types.set', { id: 'price', def: { name: 'Prices', fields: [], template: 'hint' } }, { entity: 'type', id: 'price', title: 'Prices' }],
    ['a page behind an old address', 'pages.create', { id: 'jobs', slug: 'jobs', title: 'Jobs' }, 'page', 'jobs', 'redirects.set', { from: '/work', to: '/jobs' }, { entity: 'redirect', id: '/work' }],
    ['the short address of a former website in a menu', 'redirects.set', { from: '/?p=5', to: '/team' }, 'redirect', '/?p=5', 'menus.set', { name: 'main', items: [{ label: 'Team', href: '/?p=5' }] }, { entity: 'menu', id: 'main:en' }],
    ['a menu at the top', 'menus.set', { name: 'short', items: [{ label: 'Team', href: '/team' }] }, 'menu', 'short:en', 'site.update', { patch: { header: { menu: 'short' } } }, { entity: 'settings', id: 'header.menu' }],
    ['a script that draws the logo', 'scripts.set', { id: 'bell', code: script, elements: ['a-bell'] }, 'script', 'bell', 'site.update', { patch: { logo: { src: '/media/logo.svg', element: 'a-bell' } } }, { entity: 'settings', id: 'logo.element' }],
  ])('%s: nothing goes away before whoever undoes it knows', async (_, cmd, input, entity, id, use, by, where) => {
    await start();
    const made = await make(cmd, input, entity, id);
    const read = () => env.ok('revisions.get', { id: made }, dana);
    expect((await read()).uses).toEqual([]);
    await env.ok(use, by, bob);
    const { uses } = await read();
    expect(uses).toMatchObject([{ ...where, gone: { entity, id } }]);
    const was = site().loadDraft(), { at: _at, ...draft } = was;
    const refused = await back([made]);
    expect(refused.error).toMatchObject({ code: 'used_elsewhere', data: { uses } });
    expect(site().loadDraft()).toMatchObject(draft);
    // The same for a command that deletes it or hides it, before the question and with the answer.
    const goes = (more = {}) => env.run('batch', { ifUnchanged: { revision: 0, records: [], goes: [`${entity}:${id}`], ...more }, ops: [{ cmd: 'revisions.list', input: { limit: 1 } }] }, bob);
    const { error } = await goes();
    expect(error).toMatchObject({ code: 'used_elsewhere', field: 'ifUnchanged.goes', data: { uses: expect.arrayContaining(uses) } });
    expect((await goes({ uses: error.data.uses })).ok).toBe(true);
    const done = await back([made], { uses: refused.error.data.uses });
    expect(done.data.results[0]).toMatchObject({ ok: true, data: { change: 'delete' } });
  });

  it('put back is exactly what the change touched, on every page that lost it by that; what somebody took off since stays off, and who loses something is named before', async () => {
    await start();
    const on = (id: string) => ['home', 'team'].filter((x) => site().page(x)!.sections.includes(id));
    /** As the panel does it: with a question for what is used elsewhere. `by`: the revisions that put it back. */
    const go = async (ids: number[], force: boolean) => {
      const send = (uses: any[]) => env.run('batch', { ifUnchanged: { revision: last(), records: [], undoes: ids, uses }, ops: [{ cmd: 'revisions.revert', input: { id: ids[0], with: ids.slice(1), force, keepSections: true } }] }, dana);
      const first = await send([]), asked = first.ok ? [] : first.error.data.uses, r = (first.ok ? first : await send(asked)).data.results[0].data;
      return { asked: asked.map((x: any) => x.id), by: [r, ...(r.with ?? []), ...(r.along ?? []).filter((x: any) => x.change === 'create')].map((x: any) => x.revision as number) };
    };
    const offer = await make('sections.create', { id: 'offer', page: 'home', html: text('offer') }, 'section', 'offer');
    await env.ok('pages.update', { id: 'team', sections: ['words', 'offer'] }, bob);
    const undone = await go([offer], true);
    expect([undone.asked, on('offer')]).toEqual([['team'], []]);
    const back = await go(undone.by, false);
    expect([back.asked, on('offer')]).toEqual([[], ['home', 'team']]);
    // The same when that goes again and somebody has it on one page less by then.
    await env.ok('pages.update', { id: 'team', sections: ['words'] }, bob);
    const again = await go(back.by, true);
    expect([again.asked, on('offer')]).toEqual([[], []]);
    await go(again.by, false);
    expect(on('offer')).toEqual(['home']);

    // Dana put a section of Team on the home page and took that back; Bob deletes it since. Hers comes back, his deletion stays.
    await env.ok('pages.update', { id: 'home', sections: [...site().page('home')!.sections, 'words'] }, dana);
    const { by } = await go([last()], true);
    await env.ok('sections.delete', { id: 'words' }, bob);
    await go(by, false);
    expect([on('words'), site().section('words')]).toEqual([['home'], text('words')]);
  });

  it('what is deleted goes only from the places that somebody agreed to, also when one came since the question', async () => {
    await start();
    await env.ok('pages.create', { id: 'prices', slug: 'prices', title: 'Prices' });
    await env.ok('sections.create', { id: 'offer', page: 'home', html: text('offer') }, bob);
    const del = (uses: object[]) => env.run('batch', { ifUnchanged: { revision: 0, records: [], goes: ['section:offer'], uses }, ops: [{ cmd: 'sections.delete', input: { id: 'offer' } }] }, dana);
    const on = (id: string, title: string) => ({ entity: 'page', id, title, gone: { entity: 'section', id: 'offer', title: 'offer' } });
    const home = [on('home', site().page('home')!.title)];
    // Every page that shows it is named, also the one where whoever deletes it made it.
    expect((await del([])).error.data.uses).toEqual(home);
    await env.ok('pages.update', { id: 'team', sections: ['words', 'offer'] }, bob);
    const { error } = await del(home);
    expect(error).toMatchObject({ code: 'used_elsewhere', data: { uses: expect.arrayContaining([...home, on('team', 'Team')]) } });
    expect(site().page('team')!.sections).toEqual(['words', 'offer']);
    expect((await del(error.data.uses)).data.results).toMatchObject([{ ok: true }]);
    expect([site().page('team')!.sections, site().section('offer')]).toEqual([['words'], undefined]);
    // Nobody misses what is gone, and a list of things that do not exist is a mistake.
    expect((await del([])).ok).toBe(true);
    expect((await env.run('batch', { ifUnchanged: { revision: 0, records: [], goes: ['sections:offer'] }, ops: [{ cmd: 'validate' }] })).error.code).toBe('invalid_input');
  });

  it('a batch that only reads leaves nothing in the journal, one that is refused before it writes does', async () => {
    await start();
    const kept = async () => (await env.ok('journal.list', { command: 'batch' })).entries.map((x: any) => [x.ok, x.error, x.args.ops]);
    const goes = (ops: object[]) => env.run('batch', { ifUnchanged: { revision: 0, records: [], goes: ['section:words'] }, ops }, dana);
    expect([(await goes([{ cmd: 'revisions.list' }])).error.code, (await env.run('batch', { ops: [{ cmd: 'validate' }] })).ok, await kept()]).toEqual(['used_elsewhere', true, []]);
    await goes([{ cmd: 'revisions.list' }, { cmd: 'sections.delete', input: { id: 'words' } }]);
    expect(await kept()).toEqual([[false, 'used_elsewhere', ['revisions.list', 'sections.delete']]]);
  });

  // The other page stands before the one where the section was made, or behind it.
  describe.each(['about', 'team'])('a section that is on "%s" too', (other) => {
    const waits = async (id: string) => { const { added, changed } = await env.ok('publish.pending'); return [...added, ...changed].find((x: any) => x.kind === 'section' && x.id === id)?.on; };
    const uses = async (ids: number[], by = dana) => (await env.ok('revisions.get', { id: ids[0], with: ids.slice(1) }, by)).uses.map((x: any) => `${x.entity}:${x.id} ${x.gone.entity}:${x.gone.title}`);
    const lost = [`page:${other} section:Winter offer`];
    const open = async () => { await start(); await env.ok('pages.create', { id: 'about', slug: 'about', title: 'About us' }); await env.ok('pages.create', { id: 'prices', slug: 'prices', title: 'Prices' }); await env.ok('publish'); };
    const list = (id: string, by: Actor) => env.ok('pages.update', { id, sections: [...site().page(id)!.sections, 'offer'] }, by).then(last);
    const section = (page?: string) => make('sections.create', { id: 'offer', ...(page ? { page } : {}), html: text('offer', '<h2>Winter offer</h2>') }, 'section', 'offer');

    it('goes with its new page only after a question, and both come back together', async () => {
      await open();
      const page = await make('pages.create', { id: 'gift', slug: 'gift', title: 'Gift vouchers' }, 'page', 'gift'), offer = await section('gift');
      expect(await uses([page, offer])).toEqual([]);
      await list(other, bob);
      expect([await waits('offer'), await uses([page, offer]), await uses([offer])]).toEqual(['page:gift', lost, lost]);
      const refused = (await back([page, offer])).error;
      expect(refused).toMatchObject({ code: 'used_elsewhere', data: { uses: [{ entity: 'page', id: other, gone: { entity: 'section', id: 'offer', title: 'Winter offer' } }] } });
      const gone = await env.ok('revisions.revert', { id: page, with: [offer], force: true, keepSections: true }, dana);
      expect(site().page(other)!.sections).not.toContain('offer');
      await env.ok('revisions.revert', { id: gone.revision, with: gone.with.map((x: any) => x.revision), keepSections: true }, dana);
      expect([site().page('gift')!.sections, site().page(other)!.sections.includes('offer'), await waits('offer')]).toEqual([['offer'], true, 'page:gift']);
      // Whoever brought it back did not put it there.
      expect(await uses([(await revisionsOf('page', 'gift'))[0]!.id, (await revisionsOf('section', 'offer'))[0]!.id])).toEqual(lost);
    });

    it('is named by the page where it was made, and the question names the other one', async () => {
      await open();
      const offer = await section('prices');
      await list(other, bob);
      expect([await waits('offer'), await uses([offer]), await uses([offer], bob)]).toEqual(['page:prices', lost, lost]);
      // Gone and brought back in one go to both, it is still from there.
      const { revision } = await env.ok('revisions.revert', { id: offer, force: true }, dana);
      await env.ok('revisions.revert', { id: revision }, dana);
      expect([await waits('offer'), await uses([(await revisionsOf('section', 'offer'))[0]!.id])]).toEqual(['page:prices', lost]);
      // It moves away from there: nobody made it where it is now.
      await env.ok('pages.update', { id: 'prices', sections: [] }, bob);
      expect([await waits('offer'), await uses([offer])]).toEqual([`page:${other}`, lost]);
    });

    it('made for no page belongs to the one where its maker put it first, else to nobody', async () => {
      await open();
      const offer = await section(), put = await list('prices', dana);
      expect([await waits('offer'), await uses([offer])]).toEqual(['page:prices', []]);
      const mine = await list(other, dana);
      // Her own change counts as known when it goes too, and only hers.
      expect([await uses([offer, put]), await uses([offer, put, mine]), await uses([offer, put, mine], bob)]).toEqual([lost, [], lost]);
      await env.ok('pages.update', { id: other, sections: site().page(other)!.sections.filter((x) => x !== 'offer') }, dana);
      const his = await list(other, bob);
      expect(await uses([offer, put, mine, his])).toEqual(lost);
      site().db.run("UPDATE revisions SET step=NULL, step_actor=NULL WHERE entity='page'");
      expect((await uses([offer, put])).sort()).toEqual([...lost, 'page:prices section:Winter offer'].sort());
    });

    it('raises no question about a page that whoever undoes it changed before, and that goes back from there on', async () => {
      await open();
      const offer = await section('prices');
      await env.ok('pages.update', { id: other, title: 'New title' }, dana);
      const title = last();
      await list(other, dana);
      expect([await uses([offer]), await uses([offer, title]), await uses([offer, title], bob)]).toEqual([lost, [], lost]);
    });

    it('that somebody else put on a page first belongs to nobody', async () => {
      await open();
      const offer = await section();
      await list(other, bob);
      expect([await waits('offer'), await uses([offer])]).toEqual([`page:${other}`, lost]);
    });
  });

  describe('a section on a second page', () => {
    const lists = () => ['home', 'team'].map((id) => site().page(id)!.sections);
    const uses = async (id: number) => (await env.ok('revisions.get', { id }, dana)).uses;
    const at = (id: string, title: string, as: string) => ({ entity: 'page', id, title, gone: { entity: 'section', id: 'offer', title: 'offer' }, as });
    const set = (hidden: boolean) => env.ok('sections.patch', { id: 'offer', ops: [hidden ? { op: 'setAttr', path: '', name: 'hidden', value: '' } : { op: 'removeAttr', path: '', name: 'hidden' }] }, dana).then(last);
    const hidden = () => site().section('offer')!.includes('hidden');
    const offer = async (on: string[]) => { await start(); await env.ok('sections.create', { id: 'offer', page: 'home', html: text('offer') }, bob); for (const id of on) await env.ok('pages.update', { id, sections: [...site().page(id)!.sections, 'offer'] }, bob); };

    it('is hidden there with an undo, or when that is put back, only after a question; nobody is asked when it stands on one page', async () => {
      await offer([]);
      await set(true);
      const alone = await set(false);
      expect(await uses(alone)).toEqual([]);
      await env.ok('pages.update', { id: 'team', sections: ['words', 'offer'] }, bob);
      const both = [at('home', site().page('home')!.title, 'hidden'), at('team', 'Team', 'hidden')];
      expect(await uses(alone)).toEqual(both);
      expect((await back([alone])).error).toMatchObject({ code: 'used_elsewhere', message: expect.stringContaining('page:team ("Team") shows section:offer no more (hidden)'), data: { uses: both } });
      // Whoever agreed that it goes from a page did not agree to hide it, nor the other way round.
      expect((await back([alone], { uses: both.map(({ as: _, ...x }) => x) })).error.code).toBe('used_elsewhere');
      expect(hidden()).toBe(false);
      expect((await back([alone], { uses: both })).ok).toBe(true);
      expect([hidden(), lists()]).toEqual([true, [['home-hero', 'offer'], ['words', 'offer']]]);
      const shown = await set(false), again = (await env.ok('revisions.revert', { id: shown, keepSections: true }, dana)).revision;
      await env.ok('revisions.revert', { id: again, keepSections: true }, dana);
      expect([hidden(), await uses(last())]).toEqual([false, both]);
      const { undone, warnings } = await env.ok('undo', {}, dana);
      expect([hidden(), undone[0].uses, warnings]).toEqual([true, both, [expect.stringContaining('page:team ("Team") shows section:offer no more (hidden).')]]);
      // The page that has it alone by now is not the one where it was shown.
      await set(false);
      await env.ok('pages.update', { id: 'home', sections: ['home-hero'] }, bob);
      expect(await uses(alone)).toEqual([both[1]]);
    });

    it.each([[false], [true]])('comes back alone on the page that goes back, when somebody deleted it since: no other page changes, so nobody is asked (force: %s)', async (force) => {
      await offer(['team']);
      await env.ok('pages.update', { id: 'home', sections: ['home-hero'] }, dana);
      const off = last(), was = lists();
      await env.ok('sections.delete', { id: 'offer' }, bob);
      const gone = lists(), deleted = (await revisionsOf('section', 'offer'))[0]!.id;
      expect(await uses(off)).toEqual([]);
      const r = await env.run('batch', { ifUnchanged: { revision: last(), records: ['page:home'], undoes: [off] }, ops: [{ cmd: 'revisions.revert', input: { id: off, force, keepSections: true } }] }, dana);
      expect(r.data.results[0]).toMatchObject({ ok: true, data: { reverted: off } });
      expect([lists(), site().section('offer')]).toEqual([[['home-hero', 'offer'], gone[1]], text('offer')]);
      // The other page has it again with the deletion that took it off there.
      await env.ok('revisions.revert', { id: deleted }, dana);
      expect(lists()).toEqual([['home-hero', 'offer'], was[1]]);
    });

    it('comes back alone with a page that had it, and on the other one with its own deletion', async () => {
      await offer(['team']);
      await env.ok('pages.delete', { id: 'home' }, dana);
      const gone = (await revisionsOf('page', 'home'))[0]!.id;
      await env.ok('sections.delete', { id: 'offer' }, bob);
      expect(await uses(gone)).toEqual([]);
      const { undone, warnings } = await env.ok('undo', {}, dana);
      expect([undone[0].uses, warnings, lists()]).toEqual([undefined, undefined, [['home-hero', 'offer'], ['words']]]);
      // Whoever takes the deletion itself back knows where it comes back.
      const deleted = (await revisionsOf('section', 'offer')).find((r: any) => r.change === 'delete')!.id;
      expect(await uses(deleted)).toEqual([]);
      expect((await env.ok('undo', {}, bob)).undone[0].uses).toBeUndefined();
      expect(lists()).toEqual([['home-hero', 'offer'], ['words', 'offer']]);
    });
  });

  it('what is taken back in the same go is not elsewhere', async () => {
    await start();
    const section = await make('sections.create', { id: 'offer', html: text('offer', '<kz-component name="hint"></kz-component><a href="/jobs">Jobs</a>') }, 'section', 'offer');
    await env.ok('pages.update', { id: 'home', sections: ['home-hero', 'offer'] }, dana);
    const listed = (await revisionsOf('page', 'home'))[0]!.id;
    const [hint, jobs] = [await make('components.set', { name: 'hint', html: '<p>Hint</p>' }, 'component', 'hint'), await make('pages.create', { id: 'jobs', slug: 'jobs', title: 'Jobs' }, 'page', 'jobs')];
    await env.ok('site.update', { patch: { dock: { enabled: true, cta: { label: 'Jobs', href: '/jobs' } } } }, dana);
    // The button leads there as long as the caller does not change that very part too.
    expect((await back([jobs, hint, listed, section])).error.data.uses).toEqual([{ entity: 'settings', id: 'dock.cta.href', gone: { entity: 'page', id: 'jobs', title: 'Jobs' } }]);
    expect((await back([jobs, hint, listed, section], { patches: [{ dock: { cta: { label: 'Work' } } }] })).error.code).toBe('used_elsewhere');
    expect((await back([jobs, hint, listed, section], { patches: [{ dock: { cta: null } }] })).data.results.map((r: any) => r.ok)).toEqual([true, true, true, true, true]);
  });

  it('of several nothing goes when one of them has to stay', async () => {
    await start();
    const [hint, price] = [await make('components.set', { name: 'hint', html: '<p>Hint</p>' }, 'component', 'hint'), await make('types.set', { id: 'price', def: { name: 'Prices', fields: [] } }, 'type', 'price')];
    await env.ok('entries.create', { type: 'price', title: 'Cut' }, bob);
    expect((await back([hint, price])).error).toMatchObject({ code: 'type_in_use', data: { name: 'Prices' } });
    expect(site().components().has('hint')).toBe(true);
  });

  it('nothing goes when a later one cannot: the page would be above its own parent, or the key may not change that', async () => {
    await start();
    const cara = actor('Cara', ['publish']);
    await env.ok('pages.create', { id: 'jobs', slug: 'jobs', title: 'Jobs', parent: 'team' });
    const words = async () => { await env.ok('sections.update', { id: 'words', html: text('words', `<h2>${last()}</h2>`) }, cara); return last(); };
    const first = await words();
    await env.ok('pages.update', { id: 'jobs', parent: null }, dana);
    const moved = last();
    await env.ok('pages.update', { id: 'team', parent: 'jobs' }, bob);
    const [bell, was] = [await make('scripts.set', { id: 'bell', code: script, elements: ['a-bell'] }, 'script', 'bell'), last()];
    expect((await back([first, moved])).error).toMatchObject({ code: 'invalid_parent', message: expect.stringContaining('above its own parent') });
    expect((await back([first, bell], {}, cara)).error).toMatchObject({ code: 'forbidden', message: expect.stringContaining('needs scope "admin"') });
    expect((await back([first], { patches: [{ name: 'New' }] }, actor('Eve', ['content']))).error.code).toBe('forbidden');
    expect((await back([first], { patches: [{ locales: ['nb'] }] })).error.code).toBe('invalid_locales');
    expect([last(), site().section('words'), site().page('jobs')!.parent]).toEqual([was, expect.stringContaining(String(first - 1)), undefined]);
    expect((await back([first, bell])).data.results.map((r: any) => r.ok)).toEqual([true, true]);
  });

  it('a language does not go off before whoever undoes it knows what is written in it', async () => {
    await start();
    await env.ok('types.set', { id: 'news', def: { name: 'News', fields: [] } });
    await env.ok('site.update', { patch: { locales: ['en', 'nb'] } }, dana);
    const on = last(), off = { patches: [{ locales: ['en'] }] };
    expect((await env.ok('revisions.get', { id: on })).uses).toEqual([]);
    await env.ok('pages.create', { id: 'om', slug: 'om', title: 'Om oss', locale: 'nb' }, bob);
    const page = last();
    await env.ok('entries.create', { type: 'news', id: 'nytt', title: 'Nytt', locale: 'nb' }, bob);
    // A menu that leads there is not named: the page itself is.
    await env.ok('menus.set', { name: 'main', items: [{ label: 'Om oss', href: '/nb/om' }] }, bob);
    const gone = { entity: 'settings', id: 'locales' }, uses = [{ entity: 'page', id: 'om', title: 'Om oss', gone }, { entity: 'entry', id: 'nytt', title: 'Nytt', type: 'news', gone }];
    expect((await env.ok('revisions.get', { id: on })).uses).toEqual(uses);
    for (const refused of [await back([on]), await back([], off)]) expect(refused.error).toMatchObject({ code: 'used_elsewhere', data: { uses } });
    expect((await back([page], off)).error.data.uses).toEqual(expect.arrayContaining([uses[1]]));
    expect(site().settings().locales).toEqual(['en', 'nb']);
    expect((await back([], { ...off, uses })).data.results[0].ok).toBe(true);
    expect([site().settings().locales, site().page('om')?.title]).toEqual([['en'], 'Om oss']);
  });

  it('an address that goes away is missed as well: the page is a draft again', async () => {
    await start();
    await env.ok('pages.create', { id: 'jobs', slug: 'jobs', title: 'Jobs', status: 'draft' }, dana);
    await env.ok('pages.update', { id: 'jobs', status: 'published' }, dana);
    const { id } = (await revisionsOf('page', 'jobs'))[0]!;
    await env.ok('menus.set', { name: 'main', items: [{ label: 'Jobs', href: '/jobs' }] }, bob);
    expect((await back([id])).error).toMatchObject({ code: 'used_elsewhere', data: { uses: [{ entity: 'menu', id: 'main:en' }] } });
  });

  it('a revision is read with the record as it is now', async () => {
    await start();
    await env.ok('sections.update', { id: 'words', html: text('words', '<h2>Dana</h2>') }, dana);
    const { id } = (await revisionsOf('section', 'words'))[0]!;
    await env.ok('sections.update', { id: 'words', html: text('words', '<h2>Bob</h2>') }, bob);
    expect(await env.ok('revisions.get', { id })).toMatchObject({ after: expect.stringContaining('Dana'), now: expect.stringContaining('Bob'), newer: [{ actor: 'Bob' }] });
    await env.ok('pages.update', { id: 'team', sections: [] });
    await env.ok('sections.delete', { id: 'words' });
    expect((await env.ok('revisions.get', { id })).now).toBe(null);
  });
});

describe('a page and its sections go back together', () => {
  const page = () => site().page('team')?.sections;
  const waits = async () => { const { added, changed, removed } = await env.ok('publish.pending'); return [...added, ...changed, ...removed].map((x: any) => `${x.kind}:${x.id}`); };
  const text = (id: string, words = id) => `<section data-kz-section="${id}" class="kz-section"><h2>${words}</h2></section>`;
  /** The page Team with the sections a, b and c, live. */
  const start = async () => {
    env = await makeEnv();
    await env.ok('pages.create', { id: 'team', slug: 'team', title: 'Team' });
    for (const id of ['a', 'b', 'c']) await env.ok('sections.create', { id, page: 'team', html: text(id) });
    await env.ok('publish');
  };
  const last = async (entity: string, id: string) => (await revisionsOf(entity, id))[0]!.id;

  it('a deleted page comes back with its sections, and what waited before it was deleted waits again', async () => {
    await start();
    await env.ok('sections.update', { id: 'a', html: text('a', 'New words') });
    await env.ok('pages.delete', { id: 'team' });
    const gone = await env.ok('publish.pending');
    expect(gone.removed).toEqual([{ kind: 'page', id: 'team', title: 'Team', locale: 'en' }, ...['a', 'b', 'c'].map((id) => ({ kind: 'section', id, title: 'Team', locale: 'en', on: 'page:team' }))]);
    const r = await env.ok('revisions.revert', { id: await last('page', 'team') });
    expect(r).toMatchObject({ entity: 'page', entityId: 'team', change: 'create', along: ['a', 'b', 'c'].map((entityId) => ({ entity: 'section', entityId })) });
    expect(r.sameCommand).toBeUndefined();
    expect([page(), site().section('a')]).toEqual([['a', 'b', 'c'], expect.stringContaining('New words')]);
    expect(await waits()).toEqual(['section:a']);
    // The page goes again, and comes back with what the revisions say, all in one go.
    await env.ok('revisions.revert', { id: r.revision, with: r.along.map((x: any) => x.revision) });
    expect([page(), site().section('b')]).toEqual([undefined, undefined]);
    const first = (await revisionsOf('section', 'a')).at(-2)!.id; // New words
    const all = [await last('page', 'team'), first, await last('section', 'b'), await last('section', 'c')];
    expect((await env.ok('revisions.revert', { id: all[0], with: all.slice(1), force: true })).with).toHaveLength(3);
    expect(await waits()).toEqual([]);
  });

  it('a deleted section takes its place again, whatever else was changed since, and leaves it again', async () => {
    await start();
    await env.ok('sections.delete', { id: 'b' });
    await env.ok('sections.delete', { id: 'a' });
    await env.ok('pages.update', { id: 'team', title: 'Our team' });
    const b = await env.ok('revisions.revert', { id: await last('section', 'b') });
    expect([page(), b.along]).toEqual([['b', 'c'], [expect.objectContaining({ entity: 'page', entityId: 'team' })]]);
    await env.ok('revisions.revert', { id: await last('section', 'a') });
    expect([page(), site().page('team')!.title]).toEqual([['a', 'b', 'c'], 'Our team']);
    await env.ok('revisions.revert', { id: b.revision });
    expect(page()).toEqual(['a', 'c']);
    expect((await env.ok('validate')).errors).toEqual([]);
  });

  it('keepSections: the page gets its title and the order back, and keeps what was made and deleted since', async () => {
    await start();
    await env.ok('sections.create', { id: 'new', page: 'team', position: 1, html: text('new') });
    const first = await last('page', 'team');
    await env.ok('sections.delete', { id: 'b' });
    await env.ok('pages.update', { id: 'team', title: 'Our team', sections: ['c', 'a', 'new'] });
    const r = await env.ok('revisions.revert', { id: first, force: true, keepSections: true });
    expect(site().page('team')).toMatchObject({ title: 'Team', sections: ['a', 'new', 'c'] });
    expect((await waits()).sort()).toEqual(['page:team', 'section:b', 'section:new']);
    // Another section on the page is no change that putting it back would lose; another title is.
    await env.ok('sections.delete', { id: 'new' });
    await env.ok('revisions.revert', { id: r.revision, keepSections: true });
    expect(site().page('team')).toMatchObject({ title: 'Our team', sections: ['c', 'a'] });
    await env.ok('pages.update', { id: 'team', title: 'Crew' });
    expect((await env.run('revisions.revert', { id: (await revisionsOf('page', 'team'))[1]!.id, keepSections: true })).error.code).toBe('changed_later');
  });

  it('a deleted section finds its page, whatever other page had its name as id or slug since', async () => {
    await start();
    await env.ok('sections.delete', { id: 'b' });
    await env.ok('pages.create', { id: 'b', slug: 'b', title: 'b' });
    await env.ok('pages.update', { id: 'b', slug: 'bee' });
    await env.ok('pages.delete', { id: 'b' });
    expect((await env.ok('revisions.revert', { id: await last('section', 'b') })).along).toEqual([expect.objectContaining({ entity: 'page', entityId: 'team' })]);
    expect(page()).toEqual(['a', 'b', 'c']);
  });

  it('a page comes back with its own text under a free id when another section has the id by now, and that one stays', async () => {
    await start();
    await env.ok('pages.delete', { id: 'team' });
    const gone = [await last('page', 'team'), await last('section', 'a'), await last('section', 'b'), await last('section', 'c')];
    await env.ok('pages.create', { id: 'shop', slug: 'shop', title: 'Shop' });
    await env.ok('sections.create', { id: 'b', page: 'shop', html: text('b', 'Prices') });
    const is = (sections?: string[]) => {
      expect([page(), site().page('shop')!.sections, site().section('b')]).toEqual([sections, ['b'], text('b', 'Prices')]);
      expect(site().section('b-2')).toBe(sections && text('b-2', 'b'));
    };
    const copy = expect.objectContaining({ entity: 'section', entityId: 'b-2', copyOf: 'b', change: 'create' });
    // The page alone, and as the admin does it: with its sections, and with force.
    const alone = await env.ok('revisions.revert', { id: gone[0] });
    expect([alone.along[1], alone.sameCommand]).toEqual([copy, undefined]);
    is(['a', 'b-2', 'c']);
    await env.ok('undo');
    is();
    const r = await env.ok('revisions.revert', { id: gone[0], with: gone.slice(1), force: true, keepSections: true });
    expect([r.with[1], r.along]).toEqual([copy, undefined]);
    is(['a', 'b-2', 'c']);
    await env.ok('revisions.revert', { id: r.revision, with: r.with.map((x: any) => x.revision), keepSections: true });
    is();
    // A section on its own page goes back to its text, also when it was deleted and made anew there: one line of the panel is gone with one undo.
    await env.ok('sections.delete', { id: 'b' });
    const b = await last('section', 'b');
    await env.ok('sections.create', { id: 'b', page: 'shop', html: text('b', 'Hours') });
    expect((await env.ok('revisions.revert', { id: b, force: true, keepSections: true })).along).toBeUndefined();
    is();
  });

  it('keepSections without force: the order that somebody else made since stays, or stops what would lose it', async () => {
    await start();
    await env.ok('sections.create', { id: 'old', html: text('old') });
    await env.ok('pages.update', { id: 'team', title: 'Our team' });
    const title = await last('page', 'team');
    await env.ok('pages.update', { id: 'team', sections: ['c', 'old', 'b', 'a'] });
    const order = await last('page', 'team');
    await env.ok('revisions.revert', { id: title, keepSections: true });
    expect(site().page('team')).toMatchObject({ title: 'Team', sections: ['c', 'old', 'b', 'a'] });
    await env.ok('pages.update', { id: 'team', sections: ['b', 'c', 'a'] });
    expect((await env.run('revisions.revert', { id: order, keepSections: true })).error.code).toBe('changed_later');
    await env.ok('revisions.revert', { id: order, keepSections: true, force: true });
    expect(page()).toEqual(['a', 'b', 'c']);
  });

  // As the panel of changes does it: each line is taken back on its own, a page before the section, and each is put back on its own.
  const undoLine = async (id: number) => {
    const r = await env.ok('revisions.revert', { id, force: true, keepSections: true });
    return [r, ...(r.with ?? []), ...(r.along ?? []).filter((x: any) => x.change === 'create')].map((x: any) => x.revision as number);
  };
  /** What the panel says of the line before is what the server does. */
  const putBack = async (by: number[]) => {
    const [id, ...more] = by, says = afterUndo(by, (await env.ok('revisions.list', { limit: 200, withBodies: true })).revisions);
    const r = await env.run('revisions.revert', { id, with: more, keepSections: true });
    expect(says).toBe(r.error?.code === 'changed_later' ? 'later' : r.data.reverted ? 'undone' : 'back');
    return r;
  };

  it.each([
    ['a page that was there', false, true], ['a new page', true, true], ['a new page, when the section was undone before it', true, false],
  ])('a new section on its page and on %s: both have it again, whichever line is put back first', async (_, isNew, undoPageFirst) => {
    for (const pageFirst of [true, false]) {
      await start();
      await env.ok('sections.create', { id: 'offer', page: 'home', html: text('offer') });
      const id = isNew ? 'shop' : 'team', was = site().page('home')!.sections;
      if (isNew) await env.ok('pages.create', { id, slug: id, title: 'Shop' });
      await env.ok('pages.update', { id, sections: ['offer', ...site().page(id)!.sections] });
      const on = site().page(id)!.sections, line = (isNew ? (await revisionsOf('page', id)).at(-1) : (await revisionsOf('page', id))[0])!.id;
      const offer = await last('section', 'offer'), before = undoPageFirst ? undefined : await undoLine(offer), pageLine = await undoLine(line);
      const lines = [pageLine, before ?? await undoLine(offer)];
      expect([site().section('offer'), site().page('home')!.sections.includes('offer'), !!site().page(id)?.sections.includes('offer')]).toEqual([undefined, false, false]);
      for (const by of pageFirst ? lines : lines.toReversed()) {
        expect((await putBack(by)).ok).toBe(true);
        // The other page brings it for itself alone; the panel offers the line of the section as long as its own page is without it.
        expect(site().page('home')!.sections.includes('offer')).toBe(by === lines[1] || !pageFirst);
      }
      expect([site().page('home')!.sections, site().page(id)!.sections, site().section('offer')]).toEqual([was, on, text('offer')]);
      // Once more changes nothing, also when somebody took the section off again.
      await env.ok('pages.update', { id: 'home', sections: was.filter((x) => x !== 'offer') });
      expect((await putBack(lines[1]!)).data.reverted).toBeNull();
      expect(site().page('home')!.sections).not.toContain('offer');
      env.close();
    }
  });

  it('what a change took off a page is back there with its undo, also when it was deleted since; what only stood beside that stays away, and so does what another page lost', async () => {
    await start();
    await env.ok('sections.create', { id: 'offer', page: 'home', html: text('offer') });
    await env.ok('pages.update', { id: 'team', sections: ['a', 'b', 'c', 'offer'] });
    await env.ok('publish');
    await env.ok('pages.update', { id: 'team', sections: ['a', 'b', 'c'] });
    const off = await last('page', 'team');
    for (const id of ['offer', 'b']) await env.ok('sections.delete', { id });
    expect((await env.ok('revisions.revert', { id: off, force: true, keepSections: true })).reverted).toBe(off);
    expect([page(), site().page('home')!.sections, site().section('b')]).toEqual([['a', 'c', 'offer'], ['home-hero'], undefined]);
  });

  it('a section that is put back on a page does not lose what somebody else did to the page meanwhile', async () => {
    await start();
    await env.ok('sections.create', { id: 'offer', page: 'home', html: text('offer') });
    await env.ok('pages.update', { id: 'team', sections: ['a', 'b', 'c', 'offer'] });
    const lines = [await undoLine(await last('page', 'team')), await undoLine(await last('section', 'offer'))];
    await env.ok('sections.create', { id: 'new', page: 'team', position: 0, html: text('new') });
    await putBack(lines[1]!);
    expect((await putBack(lines[0]!)).ok).toBe(true);
    expect(page()).toEqual(['new', 'a', 'b', 'c', 'offer']);
    // Without force it does not write over an order that somebody made since.
    const again = await undoLine(await last('page', 'team'));
    await env.ok('pages.update', { id: 'team', sections: ['c', 'b', 'a', 'new'] });
    expect((await putBack(again)).error.code).toBe('changed_later');
  });

  it.each([['a change of a page', false], ['a new page', true]])('%s that is put back has its section again, and a page from which somebody deleted it since stays without it', async (_, isNew) => {
    await start();
    const id = isNew ? 'shop' : 'home', on = isNew ? ['b'] : [...site().page('home')!.sections, 'b'];
    if (isNew) await env.ok('pages.create', { id, slug: id, title: 'Shop', sections: on }); else await env.ok('pages.update', { id, sections: on });
    const line = await undoLine(await last('page', id));
    await env.ok('sections.delete', { id: 'b' });
    expect((await putBack(line)).data.along).toEqual([expect.objectContaining({ change: 'create', entity: 'section', entityId: 'b' })]);
    expect([site().page(id)!.sections, page()]).toEqual([on, ['a', 'c']]);
    // Whoever takes the deletion back has it on its page again.
    await env.ok('revisions.revert', { id: (await revisionsOf('section', 'b')).find((r: any) => r.change === 'delete')!.id });
    expect(page()).toEqual(['a', 'b', 'c']);
  });

  it('a copy of a section has its new id however the attribute is quoted', async () => {
    env = await makeEnv({ locales: ['en', 'vi'] });
    await env.ok('pages.create', { id: 'team', slug: 'team', title: 'Team' });
    const own = (root: string) => `<section class=kz-section ${root} title="data-kz-section">\n<h2>data-kz-section="b"</h2></section>`;
    for (const root of ["data-kz-section='b'", 'data-kz-section=b', 'DATA-KZ-SECTION = "b"']) {
      await env.ok('sections.create', { id: 'b', page: 'team', html: own(root) });
      await env.ok('pages.translate', { id: 'team', locale: 'vi', newId: 'team-vi' });
      expect(site().section('b-vi')).toBe(own('data-kz-section="b-vi"'));
      await env.ok('pages.delete', { id: 'team-vi' });
      await env.ok('pages.delete', { id: 'team' });
      await env.ok('sections.create', { id: 'b', page: 'home', html: text('b', 'Prices') });
      await env.ok('revisions.revert', { id: await last('page', 'team') });
      expect([page(), site().section('b-2')]).toEqual([['b-2'], own('data-kz-section="b-2"')]);
      expect((await env.ok('validate')).errors).toEqual([]);
      for (const id of ['b', 'b-2']) await env.ok('sections.delete', { id });
    }
  });

  it('a page comes back as it was when it went, without a section that had left it before', async () => {
    await start();
    const made = (await revisionsOf('page', 'team')).at(-1)!.id;
    await env.ok('sections.delete', { id: 'b' });
    // The page goes in the go that brings the section back, and both are taken back.
    await env.ok('revisions.revert', { id: made, with: [await last('section', 'b')], force: true });
    expect([page(), site().section('b')]).toEqual([undefined, text('b')]);
    await env.ok('undo');
    expect([page(), site().section('b')]).toEqual([['a', 'c'], undefined]);
    // Somebody makes the section again for another page.
    await env.ok('sections.create', { id: 'b', page: 'home', html: text('b') });
    await env.ok('pages.delete', { id: 'team' });
    await env.ok('undo');
    expect(page()).toEqual(['a', 'c']);
  });

  it('undo: a new section goes away from the page too on which somebody else put it', async () => {
    await start();
    const mine = actor('tok_mine', ['content']);
    await env.ok('sections.create', { id: 'new', page: 'team', html: text('new') }, mine);
    await env.ok('pages.create', { id: 'shop', slug: 'shop', title: 'Shop' });
    await env.ok('pages.update', { id: 'shop', sections: ['new', 'a'] });
    const { undone, warnings } = await env.ok('undo', {}, mine);
    expect(undone[0].records.map((x: any) => `${x.change} ${x.entity}:${x.entityId}`).sort()).toEqual(['delete section:new', 'update page:shop', 'update page:team']);
    expect([page(), site().page('shop')!.sections]).toEqual([['a', 'b', 'c'], ['a']]);
    expect((await env.ok('validate')).errors).toEqual([]);
    // Whoever undoes it hears that the other page lost it too, and of nothing else.
    expect(undone[0].uses).toEqual([{ entity: 'page', id: 'shop', title: 'Shop', gone: { entity: 'section', id: 'new', title: 'new' } }]);
    expect(warnings).toEqual([expect.stringContaining('page:shop ("Shop") is without section:new.')]);
  });

  it('undo: says when somebody wrote a page in the language that goes off with it, and says nothing when nobody loses anything', async () => {
    env = await makeEnv();
    const mine = actor('tok_mine', ['design']);
    await env.ok('site.update', { patch: { locales: ['en', 'nb'] } }, mine);
    await env.ok('pages.create', { id: 'om', slug: 'om', title: 'Om oss', locale: 'nb' });
    await env.ok('sections.create', { id: 'new', page: 'home', html: text('new') }, mine);
    const first = await env.ok('undo', {}, mine), second = await env.ok('undo', {}, mine);
    expect([first.undone[0].uses, first.warnings]).toEqual([undefined, undefined]);
    expect([second.undone[0].uses, second.warnings]).toEqual([[{ entity: 'page', id: 'om', title: 'Om oss', gone: { entity: 'settings', id: 'locales' } }], [expect.stringMatching(/^The site no longer has "nb", and nobody sees what is written in it until .+: pages: 1 \(om "Om oss"\)\.$/)]]);
  });

  it('whatever is done and taken back: no page is left with a section that is not there, and undo takes each revert back exactly', async () => {
    env = await makeEnv();
    let seed = 105;
    const below = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
    const any = <T>(list: T[]) => list[below(list.length)]!;
    const state = () => { const pages = site().pages().map(({ updatedAt: _, ...p }) => p); return { pages, sections: [...new Set([...'abcd'].flatMap((x) => [x, ...[2, 3, 4, 5, 6].map((n) => `${x}-${n}`)]))].map((s) => site().section(s)) }; };
    const ids = (x: any) => ({ id: x[0].revision, with: x.slice(1).map((y: any) => y.revision) });
    let reverts = 0;
    for (let i = 0; i < 150; i++) {
      const id = any(['p', 'q', 'r']), s = any([...'abcd']), html = text(s, `Words ${i}`), there = [...'abcd'].filter((x) => site().section(x));
      const [name, input] = any<[string, unknown]>([
        ['pages.create', { id, slug: id, title: id }], ['pages.delete', { id }], ['pages.update', { id, title: `Title ${i}` }], ['pages.update', { id, sections: there.filter(() => below(2)).sort(() => below(3) - 1) }],
        ['sections.create', { id: s, page: id, html }], ['sections.create', { id: s, page: id, html }], ['sections.update', { id: s, html }], ['sections.delete', { id: s }], ['undo', {}],
      ]);
      await env.run(name, input);
      const list = (await env.ok('revisions.list', { limit: 30 })).revisions as { id: number }[];
      const before = state(), r = await env.run('revisions.revert', { id: any(list).id, ...(below(3) ? {} : { with: [any(list).id] }), force: !!below(3), keepSections: !!below(2) });
      const after = state();
      for (const p of after.pages) expect(p.sections.filter((x) => site().section(x) === undefined), `step ${i}: ${p.id}`).toEqual([]);
      if (!r.ok || !r.data.reverted) { expect(after).toEqual(before); continue; }
      reverts++;
      const { undone } = await env.ok('undo');
      expect(state(), `step ${i}`).toEqual(before);
      await env.ok('revisions.revert', { ...ids(undone[0].records), force: true });
      expect(state(), `step ${i}`).toEqual(after);
    }
    expect(reverts).toBeGreaterThan(50);
  });
});

describe('history.restore', () => {
  it('keeps pages and entries of status draft with what they show, and tells what it kept and removed', async () => {
    env = await makeEnv();
    await env.ok('publish');
    await env.ok('blog.setup', { categories: ['News', 'Guides'] });
    await env.ok('forms.set', { id: 'ask', fields: [{ name: 'name', label: 'Name' }] });
    await env.ok('forms.set', { id: 'unused', fields: [{ name: 'name', label: 'Name' }] });
    await env.ok('pages.create', { slug: 'soon', title: 'Coming soon', status: 'draft' });
    await env.ok('sections.create', { id: 'soon-1', page: 'soon', html: '<section data-kz-section="soon-1" class="kz-section"><h1>Soon</h1><kz-form name="ask"></kz-form></section>' });
    await env.ok('entries.create', { type: 'article', title: 'Half written', status: 'draft', fields: { body: '<p>Text</p>', categories: ['news'] } });
    await env.ok('pages.create', { slug: 'done', title: 'Done' });

    const r = await env.ok('history.restore', { snapshot: 1 });
    const names = (l: any[]) => l.map((x) => `${x.kind}:${x.id}`);
    expect(site().page('soon')).toMatchObject({ status: 'draft', sections: ['soon-1'], slug: 'soon' });
    expect(site().section('soon-1')).toContain('Soon');
    expect(site().entry('article-half-written')).toMatchObject({ status: 'draft', title: 'Half written' });
    expect(names(r.kept)).toEqual(expect.arrayContaining(['page:soon', 'entry:article-half-written', 'entry:category-news', 'type:article', 'type:category', 'component:blog-article', 'form:ask']));
    expect(names(r.removed)).toEqual(expect.arrayContaining(['page:blog', 'page:done', 'entry:category-guides', 'form:unused']));
    expect(site().page('done')).toBeUndefined();
    expect([...site().forms().keys()]).toEqual(['ask']);
    // The draft still shows, and the site can be published as it was.
    const html = (await env.ok('preview.render', { path: '/blog/half-written' })).html;
    expect(html).toContain('<p>Text</p>');
    expect((await env.ok('publish')).snapshot).toBe(2);

    // The whole restore is one command.
    await env.ok('undo');
    expect(site().page('done')).toMatchObject({ title: 'Done' });
    expect(site().entry('category-guides')).toBeDefined();
  });

  it('a kept draft keeps its category and author from after the snapshot, and its text can be edited', async () => {
    env = await makeEnv();
    await env.ok('publish');
    await env.ok('blog.setup', { categories: ['News'], authors: ['Robin Example'] });
    const { id, fields } = await env.ok('entries.create', { type: 'article', title: 'Half written', status: 'draft', fields: { body: '<p>Text</p>', categories: ['news'], author: 'robin-example' } });
    const r = await env.ok('history.restore', { snapshot: 1 });
    expect(r.kept).toContainEqual({ kind: 'entry', id: 'category-news', title: 'News', locale: 'en', type: 'category' });
    expect(site().entry(id)!.fields).toEqual(fields);
    const edited = await env.ok('entries.update', { id, fields: { body: '<p>Better text</p>' } });
    expect(edited.fields).toEqual({ ...fields, body: '<p>Better text</p>' });
    const html = (await env.ok('preview.render', { path: '/blog/half-written' })).html;
    for (const words of ['Better text', 'News', 'Robin Example']) expect(html).toContain(words);
    await env.ok('entries.update', { id, status: 'published' });
    await env.ok('publish');
    expect(await live('/blog/half-written')).toContain('News');
  });

  it('keeps a category in the language of the draft, and what the entries it names need themselves', async () => {
    env = await makeEnv({ locales: ['en', 'vi'] });
    const ref = (name: string, to: string) => ({ name, label: name, type: 'ref', to });
    await env.ok('types.set', { id: 'area', def: { name: 'Area', fields: [] } });
    await env.ok('types.set', { id: 'team', def: { name: 'Team', fields: [ref('area', 'area')] } });
    await env.ok('types.set', { id: 'person', def: { name: 'Person', fields: [ref('team', 'team'), { name: 'bio', label: 'Bio', type: 'text' }] } });
    await env.ok('entries.create', { id: 'north', type: 'area', title: 'North' });
    await env.ok('publish');
    await env.ok('entries.create', { id: 'north-vi', type: 'area', title: 'Bắc', locale: 'vi', translationOf: 'north' });
    await env.ok('entries.create', { id: 'south', type: 'area', title: 'South' });
    await env.ok('entries.create', { id: 'crew', type: 'team', title: 'Crew', locale: 'vi', fields: { area: 'north' } });
    await env.ok('entries.create', { id: 'kim', type: 'person', title: 'Kim', locale: 'vi', status: 'draft', fields: { team: 'crew' } });
    const r = await env.ok('history.restore', { snapshot: 1 });
    expect(r.kept.filter((x: any) => x.kind === 'entry').map((x: any) => x.id).sort()).toEqual(['crew', 'kim', 'north-vi']);
    expect(r.removed).toMatchObject([{ kind: 'entry', id: 'south' }]);
    await env.ok('entries.update', { id: 'kim', fields: { bio: 'New here' } });
    await env.ok('entries.update', { id: 'crew', fields: { area: 'north-vi' } });
  });

  it('an article of the snapshot keeps a category that was a draft then', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', { categories: ['News'] });
    await env.ok('entries.update', { id: 'category-news', status: 'draft' });
    const { id } = await env.ok('entries.create', { type: 'article', title: 'Hello', fields: { body: '<p>Hi.</p>', categories: ['news'] } });
    await env.ok('publish');
    await env.ok('entries.update', { id: 'category-news', status: 'published' });
    await env.ok('history.restore', { snapshot: 1 });
    expect(site().entry('category-news')).toBeDefined();
    expect((await env.ok('entries.update', { id, fields: { body: '<p>Edited.</p>' } })).fields.categories).toEqual(['category-news']);
  });

  it('a published page and article that were saved as drafts since keep their draft text and status', async () => {
    env = await makeEnv();
    const text = (id: string, words: string) => `<section data-kz-section="${id}" class="kz-section"><h2>${words}</h2></section>`;
    await env.ok('blog.setup');
    await env.ok('pages.create', { id: 'offers', slug: 'offers', title: 'Offers' });
    await env.ok('sections.create', { id: 'offers-1', page: 'offers', html: text('offers-1', 'Published offer') });
    await env.ok('sections.create', { id: 'news-1', html: text('news-1', 'Published extra') });
    await env.ok('entries.create', { id: 'news', type: 'article', title: 'News', slug: 'news', fields: { body: '<p>Published article</p>' }, sections: ['news-1'] });
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Home then') });
    await env.ok('publish');

    await env.ok('pages.update', { id: 'offers', title: 'Offers, rewritten', status: 'draft' });
    await env.ok('sections.update', { id: 'offers-1', html: text('offers-1', 'Draft offer') });
    await env.ok('entries.update', { id: 'news', title: 'News, rewritten', status: 'draft', fields: { body: '<p>Draft article</p>' } });
    await env.ok('sections.update', { id: 'news-1', html: text('news-1', 'Draft extra') });
    await env.ok('sections.update', { id: 'home-hero', html: hero('home-hero', 'Home since') });
    const before = { page: site().page('offers'), entry: site().entry('news') };

    const r = await env.ok('history.restore', { snapshot: 1 });
    expect({ page: site().page('offers'), entry: site().entry('news') }).toEqual(before);
    expect(before).toMatchObject({ page: { status: 'draft', title: 'Offers, rewritten' }, entry: { status: 'draft', title: 'News, rewritten', fields: { body: '<p>Draft article</p>' } } });
    expect(r.kept).toEqual([
      { kind: 'page', id: 'offers', title: 'Offers, rewritten', locale: 'en' },
      { kind: 'entry', id: 'news', title: 'News, rewritten', locale: 'en', type: 'article' },
    ]);
    const preview = async (path: string) => (await env.ok('preview.render', { path })).html;
    expect(await preview('/offers')).toContain('Draft offer');
    expect(await preview('/blog/news')).toContain('<p>Draft article</p>');
    expect(await preview('/blog/news')).toContain('Draft extra');
    expect(await preview('/')).toContain('Home then');
  });

  it('a section that a kept draft shares with a restored page has the text of each', async () => {
    env = await makeEnv();
    const text = (id: string, words: string) => `<section data-kz-section="${id}" class="kz-section"><h2>${words}</h2></section>`;
    await env.ok('sections.create', { id: 'hours', page: 'home', html: text('hours', 'Open until five') });
    await env.ok('pages.create', { id: 'visit', slug: 'visit', title: 'Visit', sections: ['hours'] });
    await env.ok('publish');
    await env.ok('pages.update', { id: 'visit', status: 'draft' });
    await env.ok('sections.update', { id: 'hours', html: text('hours', 'Open until eight') });

    const r = await env.ok('history.restore', { snapshot: 1 });
    expect(r.kept).toEqual([{ kind: 'page', id: 'visit', title: 'Visit', locale: 'en' }, { kind: 'section', id: 'hours-draft' }]);
    expect(site().section('hours')).toBe(text('hours', 'Open until five'));
    expect(site().page('visit')).toMatchObject({ status: 'draft', sections: ['hours-draft'] });
    expect(site().section('hours-draft')).toBe(text('hours-draft', 'Open until eight'));
    await env.ok('undo');
    expect(site().page('visit')).toMatchObject({ status: 'draft', sections: ['hours'] });
    expect(site().section('hours')).toBe(text('hours', 'Open until eight'));
    expect(site().section('hours-draft')).toBeUndefined();
  });

  it('gives a kept draft a new slug when a restored page needs its address', async () => {
    env = await makeEnv();
    await env.ok('pages.create', { id: 'offers', slug: 'offers', title: 'Offers' });
    await env.ok('publish');
    await env.ok('pages.delete', { id: 'offers' });
    await env.ok('pages.create', { id: 'offers-2', slug: 'offers', title: 'New offers', status: 'draft' });
    const r = await env.ok('history.restore', { snapshot: 1 });
    expect(r.kept).toEqual([{ kind: 'page', id: 'offers-2', title: 'New offers', locale: 'en', slug: { was: 'offers', now: 'offers-draft' } }]);
    expect(site().page('offers')!.slug).toBe('offers');
    expect(site().page('offers-2')).toMatchObject({ slug: 'offers-draft', status: 'draft' });
  });

  const article = { id: 'article', def: { name: 'Article', fields: [], url: '/blog/{slug}' } };
  const preview = async (path: string) => { const r = await env.ok('preview.render', { path }); return `${r.status} ${/<h1>([^<]*)/.exec(r.html)?.[1]}`; };

  it('a restored page and a draft article that took its address both have a preview', async () => {
    env = await makeEnv();
    await env.ok('types.set', article);
    await env.ok('pages.create', { id: 'blog', slug: 'blog', title: 'Blog' });
    await env.ok('pages.create', { id: 'spring', slug: 'spring', title: 'Spring page', parent: 'blog' });
    await env.ok('sections.create', { id: 'spring-1', page: 'spring', html: hero('spring-1', 'Page text') });
    await env.ok('publish');
    await env.ok('pages.delete', { id: 'spring' });
    // The article has the same id as the page, and the first free name is in use by another article.
    await env.ok('entries.create', { id: 'spring', type: 'article', slug: 'spring', title: 'Spring article', status: 'draft' });
    await env.ok('entries.create', { id: 'other', type: 'article', slug: 'spring-draft', title: 'Other', status: 'draft' });
    expect(await preview('/blog/spring')).toBe('200 Spring article');

    const r = await env.ok('history.restore', { snapshot: 1 });
    expect(r.kept).toEqual([
      { kind: 'entry', id: 'other', title: 'Other', locale: 'en', type: 'article' },
      { kind: 'entry', id: 'spring', title: 'Spring article', locale: 'en', type: 'article', slug: { was: 'spring', now: 'spring-draft-2' } },
    ]);
    expect(await preview('/blog/spring')).toBe('200 Page text');
    expect(await preview('/blog/spring-draft-2')).toBe('200 Spring article');
    expect(await env.ok('entries.get', { id: 'spring' })).toMatchObject({ path: '/blog/spring-draft-2', status: 'draft' });
    expect((await env.ok('entries.get', { id: 'other' })).path).toBe('/blog/spring-draft');
    await env.ok('undo');
    expect(await preview('/blog/spring')).toBe('200 Spring article');
  });

  it('a draft page that took the address of a restored article moves, and its subpages with it', async () => {
    env = await makeEnv();
    await env.ok('types.set', article);
    await env.ok('pages.create', { id: 'blog', slug: 'blog', title: 'Blog' });
    await env.ok('entries.create', { id: 'spring', type: 'article', slug: 'spring', title: 'Spring article' });
    await env.ok('publish');
    await env.ok('entries.delete', { id: 'spring' });
    await env.ok('pages.create', { id: 'spring', slug: 'spring', title: 'Spring page', parent: 'blog', status: 'draft' });
    await env.ok('pages.create', { id: 'more', slug: 'more', title: 'More', parent: 'spring', status: 'draft' });
    const r = await env.ok('history.restore', { snapshot: 1 });
    expect(r.kept.find((x: any) => x.id === 'spring')).toEqual({ kind: 'page', id: 'spring', title: 'Spring page', locale: 'en', slug: { was: 'spring', now: 'spring-draft' } });
    const paths = Object.fromEntries((await env.ok('pages.list')).pages.map((p: any) => [p.id, p.path]));
    expect(paths).toMatchObject({ spring: '/blog/spring-draft', more: '/blog/spring-draft/more' });
    expect((await env.ok('entries.get', { id: 'spring' })).path).toBe('/blog/spring');
  });

  it('a draft in a language that the snapshot does not have can still be edited and previewed', async () => {
    env = await makeEnv();
    await env.ok('types.set', { id: 'tag', def: { name: 'Tag', fields: [], url: '/tag/{slug}' } });
    await env.ok('publish');
    await env.ok('site.update', { patch: { locales: ['en', 'vi', 'de', 'fr'], tagline: 'Since' } });
    await env.ok('pages.create', { id: 'about-vi', slug: 'gioi-thieu', title: 'Giới thiệu', locale: 'vi', status: 'draft' });
    await env.ok('sections.create', { id: 'about-vi-1', page: 'about-vi', html: hero('about-vi-1', 'Xin chào') });
    await env.ok('entries.create', { id: 'neu', type: 'tag', slug: 'neu', title: 'Neu', locale: 'de', status: 'draft' });
    // French has only a published page, which goes; so does the language.
    await env.ok('pages.create', { id: 'about-fr', slug: 'a-propos', title: 'À propos', locale: 'fr' });

    const r = await env.ok('history.restore', { snapshot: 1 });
    expect(r.locales).toEqual(['vi', 'de']);
    expect(site().settings().locales).toEqual(['en', 'vi', 'de']);
    expect(site().settings().tagline).toBeUndefined();
    const page = async () => (await env.ok('pages.list', { locale: 'vi' })).pages;
    expect(await page()).toMatchObject([{ id: 'about-vi', path: '/vi/gioi-thieu', status: 'draft' }]);
    await env.ok('sections.update', { id: 'about-vi-1', html: hero('about-vi-1', 'Chào bạn') });
    const shown = await env.ok('preview.render', { path: '/vi/gioi-thieu' });
    expect(shown).toMatchObject({ status: 200, html: expect.stringContaining('Chào bạn') });
    expect((await env.ok('preview.render', { path: '/de/tag/neu' })).status).toBe(200);
    // It is still a draft: the publish leaves it out.
    await env.ok('publish');
    expect((await env.get('/vi/gioi-thieu')).status).toBe(404);
    expect((await env.get('/')).status).toBe(200);

    // A language that was off before the restore is not switched on by it.
    await env.ok('site.update', { patch: { locales: ['en'] }, formerLocales: { vi: 'hide', de: 'hide' } });
    expect(await env.ok('history.restore', { snapshot: 1 })).not.toHaveProperty('locales');
    expect(site().settings().locales).toEqual(['en']);
  });

  /** The parents of all pages but home, as "page<parent". */
  const parents = () => site().pages().filter((p) => p.id !== 'home').map((p) => `${p.id}<${p.parent ?? ''}`).sort();

  it('never leaves pages of the snapshot and kept drafts under one another', async () => {
    env = await makeEnv();
    for (const [id, parent] of [['a'], ['b', 'a'], ['c', 'b'], ['x', 'a']]) await env.ok('pages.create', { id, slug: id, title: id, ...(parent ? { parent } : {}) });
    await env.ok('publish');
    // The other way round since: a and x are drafts below c and b.
    await env.ok('pages.update', { id: 'c', parent: null });
    await env.ok('pages.update', { id: 'b', parent: null });
    await env.ok('pages.update', { id: 'a', parent: 'c', status: 'draft' });
    await env.ok('pages.update', { id: 'x', parent: 'b', status: 'draft' });
    const since = parents();
    expect(since).toEqual(['a<c', 'b<', 'c<', 'x<b']);

    const r = await env.ok('history.restore', { snapshot: 1 });
    expect(parents()).toEqual(['a<', 'b<a', 'c<b', 'x<b']);
    expect(r.kept).toEqual([{ kind: 'page', id: 'a', title: 'a', locale: 'en', parent: { was: 'c', title: 'c' } }, { kind: 'page', id: 'x', title: 'x', locale: 'en' }]);
    for (const path of ['/a', '/a/b', '/a/b/c', '/a/b/x']) expect((await env.ok('preview.render', { path })).status, path).toBe(200);
    await env.ok('undo');
    expect(parents()).toEqual(since);
  });

  it('a draft that moves to the top level gets a new slug when the address is taken there', async () => {
    env = await makeEnv();
    await env.ok('pages.create', { id: 'a', slug: 'a', title: 'A' });
    await env.ok('pages.create', { id: 'b', slug: 'b', title: 'B', parent: 'a' });
    await env.ok('pages.create', { id: 'team', slug: 'team', title: 'Team' });
    await env.ok('publish');
    await env.ok('pages.update', { id: 'b', parent: null });
    await env.ok('pages.update', { id: 'a', slug: 'team', parent: 'b', status: 'draft' });
    const r = await env.ok('history.restore', { snapshot: 1 });
    expect(r.kept).toEqual([{ kind: 'page', id: 'a', title: 'A', locale: 'en', slug: { was: 'team', now: 'team-draft' }, parent: { was: 'b', title: 'B' } }]);
    expect(parents()).toEqual(['a<', 'b<a', 'team<']);
    for (const path of ['/team', '/team-draft', '/team-draft/b']) expect((await env.ok('preview.render', { path })).status, path).toBe(200);
  });

  it('a snapshot whose own pages are under one another comes back without the circle', async () => {
    env = await makeEnv();
    for (const id of ['a', 'b']) await env.ok('pages.create', { id, slug: id, title: id });
    // Keelzen once let two pages be saved like this.
    for (const [id, parent] of [['a', 'b'], ['b', 'a']] as const) site().putPage('test', { ...site().page(id)!, parent });
    await env.ok('publish');
    expect(await env.ok('history.restore', { snapshot: 1 })).toMatchObject({ kept: [], removed: [] });
    expect(parents()).toEqual(['a<', 'b<a']);
    expect((await env.ok('preview.render', { path: '/a/b' })).status).toBe(200);
  });

  it('with publish scope it leaves the notification provider and recipients alone, and brings the other settings back', async () => {
    env = await makeEnv();
    const call = agent(env);
    const set = async () => { const { provider, from, to } = await env.ok('notifications.get'); return { provider, from, to }; };
    await env.ok('publish'); // 1: never set
    await env.ok('notifications.set', { provider: 'webhook', from: 'Old <old@example.com>', to: ['old@example.com'], secret: 'https://hooks.example.com/old' });
    await env.ok('publish'); // 2: other settings than today
    await env.ok('notifications.set', { provider: 'log', from: 'New <new@example.com>', to: ['new@example.com'] });
    const today = { provider: 'log', from: 'New <new@example.com>', to: ['new@example.com'] };
    for (const snapshot of [1, 2]) {
      await env.ok('site.update', { patch: { tagline: 'Changed since' } });
      expect((await call('history_restore', { snapshot })).ok).toBe(true);
      expect(await set()).toEqual(today);
      expect(site().settings().tagline).not.toBe('Changed since');
      // Taking the restore back needs no admin either.
      expect((await call('undo')).ok).toBe(true);
      expect(site().settings().tagline).toBe('Changed since');
      expect(await set()).toEqual(today);
    }
    // Notifications that were turned off since stay off.
    await env.ok('notifications.set', { provider: 'none', from: null, to: null });
    expect((await call('history_restore', { snapshot: 2 })).ok).toBe(true);
    expect(await set()).toEqual({ provider: 'none', from: null, to: [] });
  });

  it('pages and entries that traded slugs go back, by restore and by undo', async () => {
    env = await makeEnv();
    await env.ok('types.set', { id: 'tag', def: { name: 'Tag', fields: [], url: '/tag/{slug}' } });
    for (const id of ['a', 'b']) {
      await env.ok('pages.create', { id, slug: id, title: id });
      await env.ok('entries.create', { id: `tag-${id}`, type: 'tag', slug: id, title: id });
    }
    await env.ok('publish');
    for (const [cmd, a, b] of [['pages.update', 'a', 'b'], ['entries.update', 'tag-a', 'tag-b']] as const) {
      await env.ok(cmd, { id: a, slug: 'between' });
      await env.ok(cmd, { id: b, slug: 'a' });
      await env.ok(cmd, { id: a, slug: 'b' });
    }
    const slugs = () => [...site().pages().filter((p) => p.id !== 'home'), ...site().entries()].map((x) => `${x.id}=${x.slug}`).sort();
    const traded = ['a=b', 'b=a', 'tag-a=b', 'tag-b=a'], first = ['a=a', 'b=b', 'tag-a=a', 'tag-b=b'];
    expect(slugs()).toEqual(traded);
    expect(await env.ok('history.restore', { snapshot: 1 })).toMatchObject({ kept: [], removed: [] });
    expect(slugs()).toEqual(first);
    await env.ok('undo');
    expect(slugs()).toEqual(traded);
    const [r] = (await env.ok('revisions.list', { entity: 'page', id: 'a', withBodies: true })).revisions;
    expect([r.before, r.after].map((x) => JSON.parse(x).slug)).toEqual(['a', 'b']);
  });
});

describe('the other ways to the same faults', () => {
  it('undo and revert switch a language off and on like site.update does: a draft in it waits', async () => {
    env = await makeEnv();
    const a = agent(env), b = agent(env), on = async () => (await env.ok('preview.render', { path: '/vi/gioi-thieu' })).status === 200;
    await a('site_update', { patch: { locales: ['en', 'vi'] } });
    await b('pages_create', { id: 'about-vi', slug: 'gioi-thieu', title: 'Giới thiệu', locale: 'vi', status: 'draft' });
    // Off, on with undo, and off again by taking that back.
    await a('site_update', { patch: { locales: ['en'] }, formerLocales: { vi: 'hide' } });
    const { undone } = (await a('undo')).data;
    expect([site().settings().locales, await on()]).toEqual([['en', 'vi'], true]);
    expect((await a('revisions_revert', { id: undone[0].records[0].revision })).ok).toBe(true);
    expect([site().settings().locales, await on(), site().page('about-vi')!.title]).toEqual([['en'], false, 'Giới thiệu']);
    // Nor is the draft in the way when the language that was new goes.
    await a('site_update', { patch: { locales: ['en', 'vi'] } });
    expect((await a('undo')).data.notes).toEqual([{ code: 'language_hidden', locale: 'vi' }]);
    expect([site().settings().locales, (await env.ok('validate')).errors]).toEqual([['en'], []]);
  });

  it('undo does not take away a category that an article of somebody else uses', async () => {
    env = await makeEnv();
    await env.ok('blog.setup');
    const a = agent(env), b = agent(env);
    await a('entries_create', { id: 'news', type: 'category', title: 'News' });
    await b('entries_create', { id: 'hello', type: 'article', title: 'Hello', status: 'draft', fields: { body: '<p>Hi.</p>', categories: ['news'] } });
    expect((await a('undo')).error).toMatchObject({ code: 'entry_in_use', message: expect.stringContaining('"Hello" (hello)') });
    const [r] = await revisionsOf('entry', 'news');
    expect((await env.run('revisions.revert', { id: r!.id })).error.code).toBe('entry_in_use');
    expect(site().entry('news')).toBeDefined();
    await b('entries_update', { id: 'hello', fields: { categories: null } });
    expect((await a('undo')).ok).toBe(true);
    expect(site().entry('news')).toBeUndefined();
  });

  it('an article whose category is gone already can be edited, but not given another one that is not there', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', { categories: ['News'] });
    await env.ok('entries.create', { id: 'hello', type: 'article', title: 'Hello', status: 'draft', fields: { body: '<p>Hi.</p>', categories: ['news'] } });
    // As a restore once left it.
    site().deleteEntry('test', 'category-news');
    const { fields } = await env.ok('entries.update', { id: 'hello', fields: { body: '<p>Edited.</p>' } });
    expect(fields).toEqual({ body: '<p>Edited.</p>', categories: ['category-news'] });
    expect((await env.run('entries.update', { id: 'hello', fields: { categories: ['category-news', 'guides'] } })).error.code).toBe('ref_not_found');
    expect((await env.ok('entries.update', { id: 'hello', fields: { categories: null } })).fields).toEqual({ body: '<p>Edited.</p>' });
  });

  it('undo and revert do not take the address of an article that somebody wrote since', async () => {
    env = await makeEnv();
    const a = agent(env), b = agent(env);
    await env.ok('types.set', { id: 'article', def: { name: 'Article', fields: [], url: '/blog/{slug}' } });
    await a('pages_create', { id: 'blog', slug: 'blog', title: 'Blog' });
    await a('pages_create', { id: 'old', slug: 'spring', title: 'Old page', parent: 'blog' });
    await a('pages_delete', { id: 'old' });
    const [deleted] = await revisionsOf('page', 'old');
    await b('entries_create', { id: 'new', type: 'article', slug: 'spring', title: 'New article', status: 'draft' });

    expect((await a('undo')).error).toMatchObject({ code: 'address_taken', message: expect.stringContaining('"New article"'), fix: expect.stringContaining('entries.update {"id":"new"') });
    expect((await env.run('revisions.revert', { id: deleted!.id, force: true })).error.code).toBe('address_taken');
    expect(site().page('old')).toBeUndefined();
    expect((await env.ok('entries.get', { id: 'new' })).path).toBe('/blog/spring');

    await b('entries_update', { id: 'new', slug: 'spring-news' });
    expect((await a('undo')).ok).toBe(true);
    expect((await env.ok('pages.get', { id: 'old' })).path).toBe('/blog/spring');
    expect((await env.ok('entries.get', { id: 'new' })).path).toBe('/blog/spring-news');
  });

  it('no command puts a page under its own subpage', async () => {
    env = await makeEnv();
    for (const id of ['a', 'b']) await env.ok('pages.create', { id, slug: id, title: id });
    await env.ok('pages.update', { id: 'a', parent: 'b' });
    await env.ok('pages.update', { id: 'a', parent: null });
    const [cleared] = await revisionsOf('page', 'a');
    await env.ok('pages.update', { id: 'b', parent: 'a' });
    expect((await env.run('revisions.revert', { id: cleared!.id })).error.code).toBe('invalid_parent');
    await env.ok('pages.create', { id: 'c', slug: 'c', title: 'c', parent: 'b' });
    for (const parent of ['a', 'b', 'c']) expect((await env.run('pages.update', { id: 'a', parent })).error, parent).toMatchObject({ code: 'invalid_parent' });
    expect(site().page('a')!.parent).toBeUndefined();
    // b still names the deleted page as its parent.
    await env.ok('pages.delete', { id: 'a' });
    expect((await env.run('pages.create', { id: 'a', slug: 'a', title: 'a', parent: 'c' })).error.code).toBe('invalid_parent');
    expect((await env.ok('preview.render', { path: '/b/c' })).status).toBe(200);
  });

  it('nor a category below itself; a restore ends such a circle', async () => {
    env = await makeEnv();
    await env.ok('blog.setup', { categories: ['a', 'b', 'c'] });
    const put = (c: string, parent: string | null, o: object = {}) => env.run('entries.update', { id: `category-${c}`, fields: { parent }, ...o });
    const above = () => site().entries('category').map((e) => `${e.slug}<${String(e.fields.parent ?? '').replace('category-', '')}`);
    await put('a', 'b');
    await put('a', null);
    const [cleared] = await revisionsOf('entry', 'category-a');
    await put('b', 'a');
    expect((await env.run('revisions.revert', { id: cleared!.id })).error).toMatchObject({ code: 'invalid_parent', message: expect.stringContaining('"a" (category-a)') });
    await put('c', 'b');
    for (const parent of ['a', 'b', 'c']) expect((await put('a', parent)).error, parent).toMatchObject({ code: 'invalid_parent', field: 'fields.parent' });
    const was = ['a<', 'b<a', 'c<b'];
    expect(above()).toEqual(was);
    await env.ok('publish');
    // The other way round since: a is a draft below c.
    for (const c of ['c', 'b']) await put(c, null);
    await put('a', 'c', { status: 'draft' });
    const [snapshot] = (await env.ok('history.list')).snapshots;
    const r = await env.ok('history.restore', { snapshot: snapshot.id });
    expect([above(), r.kept]).toEqual([was, [{ kind: 'entry', id: 'category-a', type: 'category', title: 'a', locale: 'en', parent: { was: 'category-c', title: 'c' } }]]);

    // An older version let two categories be saved like this. Their pages answer, and the next restore puts one of them on top.
    for (const [c, parent] of [['a', 'b'], ['b', 'a']] as const) site().putEntry('test', { ...site().entry(`category-${c}`)!, status: 'published', fields: { parent: `category-${parent}` } });
    expect((await env.ok('preview.render', { path: '/blog/category/c' })).status).toBe(200);
    await env.ok('publish');
    await env.ok('history.restore', { snapshot: (await env.ok('history.list')).snapshots[0].id });
    expect(above()).toEqual(was);
  });
});

describe('replaced pictures', () => {
  const red = svg('red'), blue = svg('blue');
  const page = (src: string) => `<section data-kz-section="home-hero" class="kz-section"><h1>Hi</h1><img src="${src}" alt="A"></section>`;
  const file = async (at: string, headers?: Record<string, string>) => { const r = await env.get(at, 'demo.test', headers); return { body: Buffer.from(await r.arrayBuffer()), etag: r.headers.get('etag') }; };
  const shown = async () => file(/<img src="([^"]+)"/.exec(await live())![1]!);

  it('the live site keeps its picture until publish and serves the old bytes after a rollback', async () => {
    env = await makeEnv();
    await env.ok('media.upload', { path: 'a.svg', data: b64(red) });
    await env.ok('sections.update', { id: 'home-hero', html: page('/media/a.svg') });
    await env.ok('publish');
    const old = await shown();
    await env.ok('media.upload', { path: 'a.svg', data: b64(blue), overwrite: true });
    expect((await shown()).body.toString()).toBe(red);
    expect((await env.ok('preview.render', { path: '/' })).html).toMatch(/src="\/media\/a\.svg\?v=[0-9a-f]{16}"/);

    await env.ok('publish');
    const now = await shown();
    expect(now.body.toString()).toBe(blue);
    expect(now.etag).not.toBe(old.etag);
    // Browsers keep an address for a day, so another picture has another one.
    const address = (html: string) => /<img src="([^"]+)"/.exec(html)![1];
    const newAddress = address(await live());
    expect(newAddress).not.toBe('/media/a.svg');

    await env.ok('rollback', { snapshot: 1 });
    expect(address(await live())).toBe('/media/a.svg');
    expect(await shown()).toEqual(old);
    expect(old.body.toString()).toBe(red);
    const again = await env.get('/media/a.svg', 'demo.test', { 'if-none-match': now.etag! });
    expect(again.status).toBe(200);
    const files = new Map<string, unknown>();
    await exportSite(env.platform, 'demo', async (p, b) => void files.set(p, b));
    expect(Buffer.from(files.get('media/a.svg') as Uint8Array).toString()).toBe(red);
  });

  it('with a warm cache the background, the share image and the feed show the new bytes after a replacement and the old ones after a rollback', async () => {
    env = await makeEnv();
    // Keeps what it may keep, as a browser or a CDN does within the first day.
    const kept = new Map<string, string>();
    const load = async (address: string) => {
      const { pathname, search } = new URL(address, 'https://demo.test');
      const at = pathname + search;
      if (kept.has(at)) return kept.get(at)!;
      const r = await env.get(at);
      expect(r.status, at).toBe(200);
      const body = Buffer.from(await r.arrayBuffer()).toString('latin1');
      if (/max-age=[1-9]/.test(r.headers.get('cache-control')!)) kept.set(at, body);
      return body;
    };
    const png = (color: string) => sharp({ create: { width: 20, height: 10, channels: 3, background: color } }).png().toBuffer();
    const [oldCover, newCover] = [await png('red'), await png('blue')];
    const put = async (color: string, cover: Buffer, overwrite = false) => {
      await env.ok('media.upload', { path: 'bg.svg', data: b64(svg(color)), overwrite });
      await env.ok('media.upload', { path: 'cover.png', data: b64(cover), overwrite });
      await env.ok('media.upload', { path: 'share.png', data: b64(cover), overwrite });
    };
    const one = (text: string, re: RegExp) => { const m = re.exec(text); expect(m, String(re)).not.toBe(null); return m![1]!.replace(/&#x26;/g, '&'); };
    const addresses = async () => {
      const [home, post, feed] = [await live(), await live('/blog/hello'), await live('/blog/feed.xml')];
      return {
        svgs: [one(home, /\.a\{background:url\(([^)]+)\)/), one(home, /\.b\{background:center\/cover URL\(([^)]+)\)/), one(home, /\.c\{background:image-set\("([^"]+)" 1x/), one(home, /image-set\("[^"]+" 1x, url\(([^)]+)\) 2x\)/)],
        pngs: [one(home, /property="og:image" content="([^"]+)"/), one(home, /"image":"([^"]+)"/), one(post, /property="og:image" content="([^"]+)"/), one(post, /"image":\["([^"]+)"\]/), one(feed, /<enclosure url="([^"]+)"/)],
        length: one(feed, /<enclosure [^>]*length="(\d+)"/),
      };
    };
    const expectShown = async (color: string, cover: Buffer) => {
      const a = await addresses();
      for (const x of a.svgs) expect(await load(x), x).toBe(svg(color));
      for (const x of a.pngs) expect(await load(x), x).toBe(cover.toString('latin1'));
      expect(a.length).toBe(String(cover.length));
      return a;
    };

    await put('red', oldCover);
    await env.ok('blog.setup', {});
    await env.ok('entries.create', { type: 'article', title: 'Hello', fields: { body: '<p>Text.</p>', cover: '/media/cover.png' } });
    await env.ok('site.update', { patch: { seo: { image: '/media/share.png' } } });
    await env.ok('theme.setCss', { css: `.a{background:url(/media/bg.svg)}.b{background:center/cover URL(/media/bg.svg)}.c{background:image-set("/media/bg.svg" 1x, url(/media/bg.svg) 2x)}.d{background:url(#dots)}img[src="/media/bg.svg"]{border:0}` });
    const { snapshot } = await env.ok('publish');
    const before = await expectShown('red', oldCover);

    await put('blue', newCover, true);
    await expectShown('red', oldCover);
    // The draft preview shows the picture of the draft in the background too.
    const preview = await env.get('/_kz/preview/?site=demo', 'demo.test', { authorization: `Bearer ${env.token(['read'])}` });
    expect(await preview.text()).toMatch(/\.a\{background:url\(\/media\/bg\.svg\?v=[0-9a-f]{16}&ticket=[\w.-]+\)\}/);
    await env.ok('publish');
    await expectShown('blue', newCover);
    expect(await live()).toContain('.d{background:url(#dots)}img[src="/media/bg.svg"]{border:0}');
    const v = `/media/bg.svg?v=${site().media('bg.svg')!.sha.slice(0, 16)}`;
    expect(mediaCss(site().loadDraft(), `.a{background:url( "/media/bg.svg" ),url('/media/bg.svg#dots'),url("/media/none.svg")}`)).toBe(`.a{background:url( "${v}" ),url('${v}#dots'),url("/media/none.svg")}`);
    // Another visitor, with an empty cache, comes from an old link while the new pictures are live.
    kept.clear();
    for (const x of [...before.svgs, ...before.pngs]) await load(x);

    await env.ok('rollback', { snapshot });
    expect(await expectShown('red', oldCover)).toEqual(before);
  });

  it('undo, restore and uploading over a deleted file lose no bytes', async () => {
    env = await makeEnv();
    const authorization = `Bearer ${env.token(['read'])}`;
    const draft = () => file(`/media/a.svg?v=${site().media('a.svg')!.sha.slice(0, 16)}`, { authorization });
    await env.ok('media.upload', { path: 'a.svg', data: b64(red), alt: 'Red' });
    await env.ok('publish');
    await env.ok('media.upload', { path: 'a.svg', data: b64(blue), overwrite: true });
    await env.ok('undo');
    expect(site().media('a.svg')).toMatchObject({ alt: 'Red' });
    expect((await draft()).body.toString()).toBe(red);
    // The path still holds the blue file, which a revision needs.
    await env.ok('media.upload', { path: 'a.svg', data: b64(svg('green')), overwrite: true });
    const [, , blueUpload] = await revisionsOf('media', 'a.svg');
    await env.ok('history.restore', { snapshot: 1 });
    expect((await draft()).body.toString()).toBe(red);
    await env.ok('revisions.revert', { id: (await revisionsOf('media', 'a.svg'))[0]!.id });
    expect((await draft()).body.toString()).toBe(svg('green'));
    expect(blueUpload).toBeDefined();
    expect(await env.platform.ports.blob.list(originalsPrefix('demo'))).toHaveLength(2);

    await env.ok('media.delete', { path: 'a.svg' });
    await env.ok('media.upload', { path: 'a.svg', data: b64(svg('black')) });
    expect((await file('/media/a.svg')).body.toString()).toBe(red);
  });

  it('smaller sizes are made from the picture they are named after', async () => {
    env = await makeEnv({ images: 'sharp' });
    const png = (color: string) => sharp({ create: { width: 600, height: 300, channels: 3, background: color } }).png().toBuffer();
    const { sha } = await env.ok('media.upload', { path: 'a.png', data: b64(await png('#ff0000')) });
    await env.ok('publish');
    await env.ok('media.upload', { path: 'a.png', data: b64(await png('#0000ff')), overwrite: true });
    const small = await whenMade(() => env.get(`/media/_v/${sha.slice(0, 16)}/480.webp`));
    const { data } = await sharp(await small.arrayBuffer()).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(200);
    expect(data[2]).toBeLessThan(60);
  });

  it('a copy goes away only when no snapshot and no revision needs it', async () => {
    env = await makeEnv();
    const { blob } = env.platform.ports;
    const first = await env.ok('media.upload', { path: 'a.svg', data: b64(red) });
    await env.ok('publish');
    const stray = originalKey('demo', 'f'.repeat(64));
    await blob.put(stray, Buffer.from('nobody needs this'));
    // Only the snapshot knows the red file now.
    site().db.run("DELETE FROM revisions WHERE entity='media'");
    await env.ok('media.upload', { path: 'a.svg', data: b64(blue), overwrite: true });
    expect(await blob.list(originalsPrefix('demo'))).toEqual([originalKey('demo', first.sha)]);
    site().db.run('DELETE FROM snapshots');
    site().db.run("DELETE FROM revisions WHERE entity='media'");
    await env.ok('media.upload', { path: 'a.svg', data: b64(svg('green')), overwrite: true });
    expect((await blob.list(originalsPrefix('demo'))).includes(originalKey('demo', first.sha))).toBe(false);
  });

  it('says so when the file was replaced before replaced files were kept', async () => {
    env = await makeEnv();
    await env.ok('media.upload', { path: 'a.svg', data: b64(red) });
    await env.ok('media.upload', { path: 'a.svg', data: b64(blue), overwrite: true });
    for (const k of await env.platform.ports.blob.list(originalsPrefix('demo'))) await env.platform.ports.blob.delete(k);
    expect((await env.ok('undo')).warnings).toEqual([expect.stringContaining('"a.svg"')]);
  });
});

describe('a database of the version before', () => {
  it('opens, migrates, undoes new changes, and takes old ones back one by one', async () => {
    env = await makeEnv();
    const call = agent(env);
    await call('sections_create', { id: 'old', page: 'home', html: hero('old', 'Old') });
    await call('pages_update', { id: 'home', title: 'Old title' });
    const before = site().db.all('SELECT id, at, actor, entity, entity_id, before, after FROM revisions');
    site().db.exec(UNDO_V4);
    env.platform.close('demo');

    expect(site().meta('schema_steps')).toBe(String(SITE_SCHEMA_VERSION));
    expect(site().db.all('SELECT id, at, actor, entity, entity_id, before, after FROM revisions')).toEqual(before);
    await call('sections_create', { id: 'new', page: 'home', html: hero('new', 'New') });
    expect((await call('undo')).data.undone[0].records).toHaveLength(2);
    expect(site().page('home')).toMatchObject({ title: 'Old title', sections: ['home-hero', 'old'] });
    // Old revisions do not know their command: the title, then the place on the page, then the section.
    expect((await call('undo')).data.undone[0].records).toMatchObject([{ entity: 'page' }]);
    expect(site().page('home')).toMatchObject({ title: 'Demo Salon', sections: ['home-hero', 'old'] });
    expect((await call('undo')).data.undone[0].records).toMatchObject([{ entity: 'page' }]);
    expect(site().page('home')!.sections).toEqual(['home-hero']);
    expect(site().section('old')).toBeDefined();
    expect((await call('undo')).data.undone[0].records).toMatchObject([{ entity: 'section', entityId: 'old', change: 'delete' }]);
    expect((await call('undo')).error.code).toBe('nothing_to_undo');
  });
});
