// The list of what is not live yet leaves nothing out: every setting that the schema knows, pages with their sections, and texts in several languages.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { z } from 'zod';
import { COLOR_ROLES, FormDefSchema, ItemTypeSchema, SettingsSchema, TokensSchema, type Entry, type MediaItem, type Page, type Redirect } from '../../src/core/schema';
import type { SiteScript } from '../../src/core/scripts';
import type { ComponentRec } from '../../src/core/site';
import type { SiteFont } from '../../src/core/site-fonts';
import { mergePatch } from '../../src/core/util';
import en from '../src/i18n/en.json';
import { areaKey, detailsOf, factsOf, saves, type Detail } from '../src/lib/details';
import { changesOf, type Change, type Pending, type PendingRecord, type Revision } from '../src/lib/log';
import History from '../src/screens/History';
import PageEdit from '../src/screens/PageEdit';
import type { ItemType } from '../src/screens/shared';
import { ChangesPanel } from '../src/shell/Changes';
import { press, stage } from './stage';

afterEach(cleanup);

let n = 0;
const rev = (entity: string, entityId: string, before: unknown, after: unknown, more: Partial<Revision> = {}): Revision => {
  const text = (v: unknown) => (v === null || typeof v === 'string' ? v : JSON.stringify(v));
  return { id: ++n, at: new Date(Date.UTC(2027, 0, 2) + n * 60_000).toISOString(), actor: 'Ann', by: { id: 'per_ann', kind: 'person', name: 'Ann' }, entity, entityId, change: before === null ? 'create' : after === null ? 'delete' : 'update', needs: 'content', before: text(before), after: text(after), ...more };
};
const LIVE = '2027-01-01T00:00:00Z';
const waits = (o: Partial<Pending> = {}): Pending => ({ live: 1, added: [], changed: [], removed: [], review: '1-a', ...o });
const list = (o: Partial<Pending>, revs: Revision[]) => changesOf(waits(o), [...revs].reverse(), LIVE);

/** Every name has words in the tables or was given by the site, and no value is one that only the program knows. */
function inWords(d: Detail): void {
  if (d.key) expect(en).toHaveProperty([d.key]);
  if (d.label) expect(type.fields.map((f) => f.label)).toContain(d.label);
  expect(JSON.stringify([d.before, d.after])).not.toMatch(/zz-|[{}]/);
}
/** What only the program knows begins with "zz-". */
const type: ItemType = { id: 'zz-type', name: 'Treatments', fields: [
  { name: 'zz-price', label: 'Price', type: 'money' }, { name: 'zz-photo', label: 'Photo', type: 'image' }, { name: 'zz-text', label: 'About it', type: 'richtext' }, { name: 'zz-ref', label: 'Who does it', type: 'ref', to: 'zz-people' },
  { name: 'zz-kind', label: 'For whom', type: 'select', options: [{ slug: 'zz-a', name: { en: 'Adults' } }, { slug: 'zz-b', name: 'Children' }] }, { name: 'zz-day', label: 'Since', type: 'date' }, { name: 'zz-new', label: 'New', type: 'bool' },
] };
const seo = (x: string) => ({ title: `Title ${x}`, description: `About ${x}`, image: `/media/${x}.jpg`, noindex: x === 'b', canonical: `zz-${x}`, schema: [{ '@type': `zz-${x}` }] });
const page = (x: string): Required<Page> => ({ id: 'zz-page', locale: 'nb', slug: `team-${x}`, title: `Team ${x}`, parent: `zz-${x}`, group: `zz-${x}`, status: x === 'b' ? 'draft' : 'published', sections: ['zz-1', 'zz-2', `zz-${x}`], seo: seo(x), navTitle: `Us ${x}`, order: x === 'b' ? 7001 : 7002, updatedAt: `zz-${x}` });
const RECORDS: Record<string, [id: string, of: (x: string) => object | string]> = {
  page: ['zz-page', page],
  entry: ['zz-entry', (x): Required<Entry> => ({ ...page(x), type: 'zz-type', path: `/guides/${x}`, date: x === 'b' ? '2027-01-02' : '2027-01-03', textAt: `zz-${x}`, changedAt: x === 'b' ? '2020-01-02' : '2020-01-03', guid: `zz-${x}`, fields: { 'zz-price': x === 'b' ? 40 : 45, 'zz-photo': `/media/${x}.jpg`, 'zz-text': `<p>Text ${x}</p>`, 'zz-ref': [`zz-${x}`], 'zz-kind': x === 'b' ? 'zz-b' : 'zz-a', 'zz-day': x === 'b' ? '2020-01-01' : '2021-01-01', 'zz-new': x === 'b' } })],
  section: ['zz-1', (x) => `<section data-kz-section="zz-1" class="zz-${x}"><h2>Hello ${x}</h2><p>Text ${x}</p><a href="/${x}">Book</a><img src="/media/${x}.jpg" alt="Room ${x}"></section>`],
  menu: ['main:nb', (x) => [{ label: 'Team', href: `/team-${x}`, children: [{ label: `Sub ${x}`, href: '/sub' }] }]],
  form: ['zz-form', (x) => ({
    id: 'zz-form', kind: x === 'b' ? 'contact' : 'custom', submitLabel: { en: `Send ${x}`, nb: 'Send' }, success: `Thanks ${x}`, failure: `Sorry ${x}`, notify: { to: [`${x}@example.com`], subject: `zz-${x}`, replyToField: `zz-${x}`, autoReply: { field: `zz-${x}`, subject: 'S', body: 'B' } },
    fields: [{ name: 'zz-name', type: 'text', label: { en: `Name ${x}`, nb: 'Navn' }, required: x === 'b' }], booking: { timezone: `zz-${x}`, slotMinutes: x === 'b' ? 30 : 15 },
  })],
  type: ['zz-type', (x) => ({ ...type, name: `Treatments ${x}`, kind: x === 'b' ? 'article' : undefined, url: `/zz-${x}/{slug}`, template: `zz-${x}`, card: `zz-${x}`, sort: `zz-${x}`, order: x === 'b' ? 7001 : 7002, fields: type.fields.slice(x === 'b' ? 0 : 1) })],
  tokens: ['zz-tokens', (x) => ({
    preset: `zz-${x}`, colors: { primary: x === 'b' ? '#aa0000' : '#00aa00' }, fonts: { heading: { family: x === 'b' ? 'inter' : 'playfair-display' }, body: { family: 'inter' } }, fontSize: { m: [x === 'b' ? 16 : 17, 18] }, space: { m: x === 'b' ? 16 : 20 },
    radius: { m: x === 'b' ? 4 : 8 }, shape: { button: x === 'b' ? 'pill' : 'none' }, shadow: { s: `zz-${x}` }, layout: { container: x === 'b' ? 7001 : 7002 }, motion: { ease: `zz-${x}` },
  })],
  media: ['rooms/salon.jpg', (x): Required<MediaItem> => ({ path: 'rooms/salon.jpg', mime: 'image/jpeg', size: x === 'b' ? 7001 : 7002, width: x === 'b' ? 7001 : 7002, height: x === 'b' ? 7001 : 7002, alt: `Room ${x}`, alts: { nb: `Rom ${x}` }, sha: `zz-${x}`, replaced: x === 'b', createdAt: `zz-${x}` })],
  redirect: ['/old', (x): Redirect => ({ from: '/old', to: `/new-${x}`, code: x === 'b' ? 7001 : 7002, auto: x === 'b' })],
  component: ['zz-part', (x): Required<ComponentRec> => ({ html: `<p class="zz-${x}">Hi</p>`, description: `A card ${x}` })],
  script: ['zz-script', (x): Required<SiteScript> => ({ code: `zz-${x}()`, elements: [`zz-${x}`], everywhere: x === 'b', description: `A bell ${x}` })],
  font: ['zz-font', (x): Required<SiteFont> => ({ name: `Brand ${x}`, category: 'sans' as SiteFont['category'], license: `zz-${x}`, metrics: { zz: `zz-${x}` } as never, faces: [{ sha: `zz-${x}` }] as never })],
};

describe('every kind of record', () => {
  const KINDS = Object.entries(RECORDS).map(([kind, [id, of]]) => ({ kind, id, of }));
  it('the samples have every field that a record can have', () => {
    for (const [kind, schema] of [['form', FormDefSchema], ['type', ItemTypeSchema], ['tokens', TokensSchema]] as const) expect(Object.keys(RECORDS[kind]![1]('b'))).toEqual(expect.arrayContaining(Object.keys(schema.shape)));
  });
  it.each(KINDS)('$kind: what changed in one field, and what a whole one holds, has only names in words', ({ kind, of }) => {
    const text = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));
    const [a, b] = [of('a'), of('b')] as [any, any];
    detailsOf(kind, text(a), text(b), type).forEach(inWords);
    if (kind !== 'section') factsOf(kind, text(b), type).forEach(inWords);
    if (typeof a === 'object' && !Array.isArray(a)) for (const k of Object.keys(b)) {
      detailsOf(kind, text(a), text({ ...a, [k]: b[k] }), type).forEach(inWords);
      for (const part of ['fields', 'seo', 'notify']) if (k === part && !Array.isArray(b[k])) for (const x of Object.keys(b[k])) detailsOf(kind, text(a), text({ ...a, [k]: { ...a[k], [x]: b[k][x] } }), type).forEach(inWords);
    }
  });
  it('an entry with an address of its own is told by that one, and what is gone by a name', () => {
    const at = (path?: string) => JSON.stringify({ slug: 'care', path }), told = (a: string | null, b: string) => detailsOf('entry', a, b, type);
    expect([told(at(), at('/guides/care')), told(at('/guides/care'), at())]).toEqual([[{ key: 'log.address', as: 'text', before: 'care', after: '/guides/care' }], [{ key: 'log.address', as: 'text', before: '/guides/care', after: 'care' }]]);
    expect(detailsOf('redirect', JSON.stringify({ to: '/a', code: 301 }), JSON.stringify({ to: '', code: 410 }))).toEqual([{ key: 'redirects.gone', as: 'text' }]);
  });
  it('a day of the last change that somebody has set is told, and that it is gone only where nothing else changed', () => {
    const at = (changedAt?: string, title = 'One') => JSON.stringify({ title, changedAt }), told = (a: string, b: string) => detailsOf('entry', a, b, type), day = { key: 'log.changedAt', as: 'day' };
    expect([told(at(), at('2020-03-05')), told(at('2020-03-05'), at())]).toEqual([[{ ...day, after: '2020-03-05' }], [{ ...day, before: '2020-03-05' }]]);
    expect(told(at('2020-03-05'), at(undefined, 'Two')).map((d) => d.key)).toEqual(['log.title']);
  });
  it('an article that got back its mark in the feed says so where nothing else changed', () => {
    const at = (guid?: string, title = 'One') => JSON.stringify({ title, guid }), told = (a: string, b: string) => detailsOf('entry', a, b, type);
    expect([told(at(), at('https://example.com/?p=7')), told(at('https://example.com/?p=7'), at())]).toEqual([[{ key: 'log.guid', as: 'text' }], [{ key: 'log.guid', as: 'text' }]]);
    expect(told(at(), at('https://example.com/?p=7', 'Two')).map((d) => d.key)).toEqual(['log.title']);
  });
  const ASKED = KINDS.flatMap(({ kind, id, of }) => ([['comes back', of('a'), null], ['goes away', null, of('b')], ['will be as it was before this change', of('a'), of('b')]] as const).map(([says, before, after]) => ({ kind, says, id, before, after })));
  it.each(ASKED)('the question before an undo: $kind $says', async ({ kind, says, id, before, after }) => {
    const step = { step: 'zz-step' }, r = rev(kind, id, before, after, step), beside = rev('menu', 'zz-other:nb', [], [{ label: 'B', href: '/b' }], step);
    const { sent } = stage(<History />, { route: 'history/changes', types: [type], settings: { locales: ['en', 'nb'] }, answers: { 'revisions.list': { revisions: [beside, r], next: null }, 'revisions.get': { now: r.after, uses: [], undone: false, newer: [], sameCommand: [{ id: beside.id, entity: 'menu', entityId: 'zz-other:nb' }] } } });
    const list = (await screen.findAllByRole('button', { name: /^Undo: / })).map((x) => x.closest('li')!);
    const row = list.find((x) => !/^Menu$/.test(x.querySelector('.ch-t span')!.textContent!))!;
    row.querySelector<HTMLButtonElement>('.icon-btn')!.click();
    const dialog = await waitFor(() => { const d = document.querySelector('dialog[open]')!; expect(d.textContent).toContain('Changed in the same step'); return d; });
    for (const text of [row.textContent!, dialog.textContent!]) { expect(text).not.toMatch(/zz-|[{}]|undefined|\[object|700[12]/); expect(text).not.toMatch(/\b(nb|locale|group|id)\b/); }
    expect(dialog.textContent).toContain(says);
    if (kind === 'page' && !after) { expect(dialog.textContent).toContain('The page “Team a” comes back with its 3 sections.'); expect(dialog.textContent).toContain('LanguageNorwegian Bokmål'); expect(dialog.textContent).toContain('On the websiteYes'); }
    if (kind === 'section' && !after) expect(dialog.textContent).toContain('Hello a');
    expect(sent('revisions.revert')).toEqual([]);
  });
});

describe('the settings', () => {
  type Path = [path: string, type: string];
  const inner = (s: any): any => (['optional', 'default'].includes(s.def.type) ? inner(s.def.innerType) : s);
  const paths = (schema: z.ZodType, at = ''): Path[] => { const s = inner(schema); return s.def.type === 'object' ? Object.entries<any>(s.shape).flatMap(([k, v]) => paths(v, at ? `${at}.${k}` : k)) : [[at, s.def.type]]; };
  /** A union stands for a text that may have one for each language. */
  const value = ([path, type]: Path, second: boolean): unknown => (path === 'business.hours' ? [{ days: ['Fr'], opens: second ? '10:00' : '09:00', closes: '18:00' }]
    : type === 'boolean' ? second : type === 'number' ? (second ? 2 : 1) : type === 'array' ? (second ? ['b'] : ['a', 'b']) : type === 'union' ? (second ? { en: 'New', nb: 'Ny' } : { en: 'Old', nb: 'Gammel' }) : second ? 'new' : 'old');
  /** The groups that the server fills in are always there. */
  const GROUPS = Object.fromEntries(Object.entries<any>(SettingsSchema.shape).filter(([, s]) => s.def.type === 'default' && inner(s).def.type === 'object').map(([k]) => [k, {}]));
  const put = (all: [Path, unknown][]) => all.reduce<Record<string, any>>((out, [[path], v]) => mergePatch(out, path.split('.').reduceRight<unknown>((x, k) => ({ [k]: x }), v)), GROUPS);
  const ALL = paths(SettingsSchema), HOURS = ALL.find(([p]) => p === 'business.hours')!, OTHER = ALL.filter(([p]) => !p.startsWith('business.hours'));
  const settled = (was: unknown, is: unknown, review = '') => list({ changed: [{ kind: 'settings', id: 'site' }], review }, [rev('settings', 'site', was, is)]);
  const undone = (changes: Change[], from: any, way: 'patch' | 'again') => changes.reduce((s, c) => mergePatch(s, c[way]), from);

  it('knows the schema', () => { expect(ALL.length).toBeGreaterThan(50); });
  it.each(OTHER)('%s stands beside the opening hours, by a name of its own, and both go back', (path, type) => {
    const p: Path = [path, type];
    // Changed, set for the first time, and taken away.
    for (const [a, b] of [[value(p, false), value(p, true)], [undefined, value(p, true)], [value(p, true), undefined]]) {
      const [was, is] = [a, b].map((v, i) => put([[HOURS, value(HOURS, !!i)], ...(v === undefined ? [] : [[p, v] as [Path, unknown]])]));
      const changes = settled(was, is);
      expect(changes.map((c) => c.area)).toContain('hours');
      expect(changes).toHaveLength(2);
      const other = changes.find((c) => c.area !== 'hours')!;
      expect(other.area).not.toBe('settings');
      expect(en).toHaveProperty([areaKey(other.area)]);
      if (!['css', 'home'].includes(path)) expect(other.details.length).toBeGreaterThan(0);
      other.details.forEach(inWords);
      expect(other.details.map((d) => d.key)).not.toContain('log.noField');
      expect(undone(changes, is, 'patch')).toEqual(was);
      expect(undone(changes, was, 'again')).toEqual(is);
    }
  });
  it('all of them at once: together the lines are the whole difference', () => {
    const [was, is] = [false, true].map((second) => put(ALL.map((p) => [p, value(p, second)])));
    const changes = settled(was, is);
    expect(new Set(changes.map((c) => c.key)).size).toBe(changes.length);
    expect(undone(changes, is, 'patch')).toEqual(was);
    expect(undone(changes, was, 'again')).toEqual(is);
    // Who gets the requests is decided at once: the history shows it, and no publish waits for it.
    expect(settled(was, is, '1-a').map((c) => c.area)).toEqual(changes.map((c) => c.area).filter((a) => a !== 'mail'));
  });
  it('one that nobody gave a name has a line, which says so', () => {
    const changes = settled({ name: 'A', extra: { a: 1 }, business: { chairs: 4 } }, { name: 'B', extra: { a: 2 }, business: { chairs: 5 } });
    expect(changes.map((c) => [c.area, c.details.map((d) => [d.label ?? d.key, d.before, d.after])])).toEqual([['settings', [['log.noField', undefined, undefined]]], ['name', [[undefined, 'A', 'B']]]]);
  });
  it('each patch goes to the command that takes it', () => {
    expect([saves({ css: null }), saves({ currency: null })]).toEqual([['theme.setCss', { css: '' }], ['site.update', { patch: { currency: null } }]]);
  });
});

describe('a page and its sections', () => {
  const page = (id: string, title: string, sections: string[]) => ({ id, title, status: 'published', sections });
  const said = (c: Change) => [c.key, c.act, c.title, c.section, c.undo];
  const section = (id: string, title: string, on: string): PendingRecord => ({ kind: 'section', id, title, on });

  it('a deleted page is one thing with all its sections, and goes back with them', () => {
    const revs = [rev('page', 'team', page('team', 'Team', ['t1', 't2']), null), rev('section', 't1', '<h1>Team</h1>', null), rev('section', 't2', '<p>Us</p>', null)].map((r) => ({ ...r, step: 's1' }));
    const all = list({ removed: [{ kind: 'page', id: 'team', title: 'Team' }, section('t1', 'Team', 'page:team'), section('t2', 'Team', 'page:team')] }, revs);
    expect(all.map(said)).toEqual([['page:team', 'removed', 'Team', undefined, [revs[0]!.id, revs[2]!.id, revs[1]!.id]]]);
  });
  it('one section deleted from a page or made on it is one thing, which names both; the list of the page is part of it', () => {
    const gone = [rev('page', 'home', page('home', 'Home', ['a', 'b']), page('home', 'Home', ['a'])), rev('section', 'b', '<h2>Our prices</h2>', null)];
    expect(list({ changed: [{ kind: 'page', id: 'home', title: 'Home' }], removed: [section('b', 'Home', 'page:home')] }, gone).map(said)).toEqual([['section:b', 'removed', 'Home', 'Our prices', [gone[1]!.id]]]);
    const made = [rev('section', 'c', null, '<h2>Gifts</h2>'), rev('page', 'home', page('home', 'Home', ['a']), page('home', 'Home', ['a', 'c']))];
    expect(list({ changed: [{ kind: 'page', id: 'home', title: 'Home' }], added: [section('c', 'Home', 'page:home')] }, made).map(said)).toEqual([['section:c', 'added', 'Home', 'Gifts', [made[0]!.id]]]);
  });
  it('the page is on the list for what else changed on it', () => {
    const revs = [rev('page', 'home', page('home', 'Home', ['a', 'b', 'c']), page('home', 'Start', ['c', 'a'])), rev('section', 'b', '<h2>Our prices</h2>', null)];
    const all = list({ changed: [{ kind: 'page', id: 'home', title: 'Start' }], removed: [section('b', 'Start', 'page:home')] }, revs);
    expect(all.map((c) => [c.key, c.details.map((d) => d.key)])).toEqual([['section:b', []], ['page:home', ['log.title', 'log.sections']]]);
  });
});

describe('on the screen', () => {
  const settings = { name: 'Demo', locales: ['en', 'nb'], defaultLocale: 'en', timezone: 'UTC' };
  const line = (en: string, nb: string) => ({ en, nb });
  it('a text in two languages shows the one that changed, with its language; a button both of its own', async () => {
    const was = { ...settings, announcement: { text: line('Open', 'Åpent') }, header: { cta: { label: line('Book', 'Bestill'), href: '/book' } } };
    const is = { ...settings, announcement: { text: line('Closed today', 'Åpent') }, header: { cta: { label: line('Book now', 'Bestill nå'), href: '/book' } } };
    stage(<ChangesPanel onClose={() => {}} />, { settings: is, answers: { 'publish.pending': waits({ changed: [{ kind: 'settings', id: 'site' }] }), 'revisions.list': { revisions: [rev('settings', 'site', was, is)], next: null } } });
    const row = async (name: string) => (await screen.findByRole('button', { name: `Undo: ${name}` })).closest('li')!.textContent;
    expect(await row('Line at the top')).toBe('Line at the topEnglishOpenClosed today');
    expect(await row('Button at the top')).toBe('Button at the topEnglishBookBook nowNorwegian BokmålBestillBestill nå');
    expect(document.body.textContent).not.toContain('[object');
  });
  it('a colour has its name beside it, the main one first; of a whole new look as many as one line of the list can hold', async () => {
    const look = (colors: Record<string, string>) => ({ colors }), roles = COLOR_ROLES.map((r) => [r, '#111111'] as const);
    const show = (a: Record<string, string>, b: Record<string, string>) => stage(<ChangesPanel onClose={() => {}} />, { answers: { 'publish.pending': waits({ changed: [{ kind: 'tokens', id: 'tokens' }] }), 'revisions.list': { revisions: [rev('tokens', 'tokens', look(a), look(b))], next: null } } });
    const row = async () => (await screen.findByRole('button', { name: 'Undo: Colors and fonts' })).closest('li')!;
    show({ ink: '#111111', primary: '#aa0000' }, { ink: '#222222', primary: '#00aa00' });
    expect((await row()).textContent).toBe('Colors and fontsMain colorText');
    expect(within(await row()).getAllByRole('img').map((x) => x.getAttribute('aria-label'))).toEqual(['#aa0000', '#00aa00', '#111111', '#222222']);
    cleanup();
    show(Object.fromEntries(roles), Object.fromEntries(roles.map(([r]) => [r, '#222222'])));
    expect((await row()).textContent).toBe(`Colors and fontsMain colorSecond colorDark sectionsTinted sectionsTextLinesand ${roles.length - 6} more`);
  });
  it('a section without a heading is called by what it shows: a form by its kind, a shared part by its description, a list by its name', async () => {
    const inside = ['<h2>Welcome</h2>', '<kz-form name="zz-contact"></kz-form>', '<kz-form name="gift-wishes"></kz-form>', '<kz-component name="zz-part"></kz-component>', '<kz-component name="opening-offer"></kz-component>', '<kz-slot name="list" of="zz-type"></kz-slot>', '<hr>'];
    const sections = inside.map((_, i) => `zz-${i}`);
    const open = (section?: string) => stage(<PageEdit id="zz-home" section={section} />, { types: [type], answers: {
      'pages.get': { id: 'zz-home', locale: 'en', title: 'Home', slug: '', path: '/', status: 'published', sections, translations: [], seo: {} },
      'sections.get': ({ id }: { id: string }) => ({ id, html: `<section data-kz-section="${id}">${inside[sections.indexOf(id)]}</section>`, version: 'v', usedBy: ['page:zz-home'] }),
      'forms.list': { forms: [{ id: 'zz-contact', kind: 'contact' }, { id: 'gift-wishes', kind: 'custom' }] }, 'components.list': { components: [{ name: 'zz-part', description: 'What a visit costs' }, { name: 'opening-offer' }] },
    } });
    open('zz-1');
    await screen.findByRole('heading', { level: 2, name: 'Contact form' });
    expect(screen.getByRole('link', { name: 'Contact form' }).getAttribute('href')).toBe('#/s/demo/forms');
    cleanup();
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Sections' }));
    await waitFor(() => expect([...document.querySelectorAll('.secs b')].map((x) => x.textContent)).toEqual(['Welcome', 'Contact form', 'Form “Gift wishes”', 'Shared part “What a visit costs”', 'Shared part “Opening offer”', 'Treatments', 'Section 7']));
  });
  it('an undo that finds nothing to do says so', async () => {
    const answers = { 'publish.pending': waits({ changed: [{ kind: 'page', id: 'a', title: 'About' }] }), 'revisions.list': { revisions: [rev('page', 'a', { id: 'a', title: 'Us' }, { id: 'a', title: 'About' })], next: null }, 'revisions.revert': { reverted: null } };
    stage(<ChangesPanel onClose={() => {}} />, { answers });
    await press('Undo: About');
    await screen.findByText('Nothing changed. There is nothing left to undo here.');
  });
  it('in the history only what still waits is not live yet: not a change that was taken back, nor the way back', async () => {
    const price = (v: number, id = 'gel') => ({ id, type: 'manicure', title: id, status: 'published', fields: { price: v } });
    const revisions = [rev('entry', 'gel', price(1), price(2)), rev('entry', 'gel', price(2), price(1)), rev('entry', 'dip', price(5, 'dip'), price(6, 'dip'))].reverse();
    stage(<History />, { route: 'history/changes', scopes: ['publish'], answers: {
      'history.list': { live: 1, snapshots: [{ id: 1, createdAt: LIVE, actor: 'Ann', message: '', records: 3, published: true }] },
      'publish.pending': waits({ changed: [{ kind: 'entry', id: 'dip', title: 'dip', type: 'manicure' }] }), 'revisions.list': { revisions, next: null },
    } });
    const rows = async () => (await screen.findAllByText(/^(gel|dip)$/)).map((x) => [x.textContent, !!within(x.closest('.rows > li') as HTMLElement).queryByText('Not live yet')]);
    await waitFor(async () => expect(await rows()).toEqual([['dip', true], ['gel', false], ['gel', false]]));
  });
  it('forward to the newest version with everything after it gives one message', async () => {
    const version = (id: number, published = false) => ({ id, createdAt: `2027-01-0${id}T00:00:00Z`, actor: 'Ann', message: '', records: 3, published });
    const { sent } = stage(<History />, { route: 'history/2', scopes: ['publish'], answers: {
      'history.list': { live: 1, snapshots: [version(2), version(1, true)] }, rollback: { live: 2, previous: 1 }, 'history.restore': { restoredFrom: 2, kept: [], removed: [] },
      'publish.pending': waits({ changed: [{ kind: 'page', id: 'a', title: 'About' }] }), 'revisions.list': { revisions: [], next: null },
    } });
    await press('Go back to this version');
    (await screen.findByRole('radio', { name: /^Undo them too/ })).click();
    await press('Go back to this version');
    await screen.findByText('The newest version is live again');
    await waitFor(() => expect(sent('history.restore')).toHaveLength(1));
    expect(screen.queryByText(/You now work from/)).toBe(null);
  });
});
