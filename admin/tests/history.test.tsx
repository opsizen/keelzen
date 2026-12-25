// The history of the site: what each version brought, in words; going back to one; and taking one change back.
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { placesOf, type Revision } from '../src/lib/log';
import { atPatch, baseOf, piecesOf, stepsOf, timeline, type Version } from '../src/lib/versions';
import History from '../src/screens/History';
import type { ItemType } from '../src/screens/shared';
import { batch, press, refuseStale, refuseUsed, stage, widths } from './stage';

afterEach(cleanup);

const manicure = { id: 'manicure', name: 'Manicures', fields: [{ name: 'price', label: 'Price', type: 'money' }] } as ItemType;
let n = 0;
const ANN = { id: 'per_ann', kind: 'person', name: 'Ann' } as const, BOT = { id: 'app_1', kind: 'app', name: 'ChatGPT', for: { id: 'per_ann', name: 'Ann' } } as const;
const rev = (r: Partial<Revision>): Revision => ({ id: ++n, at: '2027-01-02T10:00:00Z', actor: 'Ann', by: ANN, entity: 'entry', entityId: 'gel', change: 'update', needs: 'content', ...r });
const gel = (price: number, more = {}) => JSON.stringify({ id: 'gel', type: 'manicure', title: 'Gel', status: 'published', fields: { price }, ...more });
const day = (d: number) => `2027-01-0${d}T12:00:00Z`;
const version = (id: number, more: Partial<Version> = {}): Version => ({ id, createdAt: day(id), actor: 'Ann', message: '', records: 3, published: false, ...more });

describe('versions', () => {
  it('visitors see one after the other, and an older one again after somebody went back', () => {
    const versions = [version(3), version(2), version(1, { published: true })];
    const line = timeline(versions, [{ id: 1, at: day(4) }]);
    expect(line.map((x) => [x.id, x.from.slice(8, 10), x.to?.slice(8, 10), !!x.back])).toEqual([[1, '01', '02', false], [2, '02', '03', false], [3, '03', '04', false], [1, '04', undefined, true]]);
    expect([baseOf(versions[0]!, line, versions)?.id, baseOf(versions[2]!, line, versions)]).toEqual([2, undefined]);
  });
  it('after going back, the next version is compared with the older one', () => {
    const versions = [version(5), version(2), version(1)];
    expect(baseOf(versions[0]!, timeline(versions, [{ id: 1, at: day(3) }]), versions)?.id).toBe(1);
  });
});

describe('changes in words', () => {
  const of = (list: Revision[], onSite = true) => piecesOf([...list].reverse(), [manicure], placesOf(list, [{ id: 'home', title: 'Start', sections: ['hero'] }]), onSite).map((p) => [p.title ?? p.area, p.act, p.details.map((d) => [d.label ?? d.key, d.before, d.after])]);
  it.each([['about', 'gift'], ['gift', 'about']])('a section is on the page that had it first, whatever their order: %s, %s', (...order) => {
    const page = (id: string, ...sections: string[]) => ({ id, title: { gift: 'Gift vouchers', about: 'About us' }[id]!, sections }), body = (...x: Parameters<typeof page>) => JSON.stringify(page(...x));
    const list = [rev({ entity: 'section', entityId: 'offer', change: 'create', before: null, after: '<h2>Offer</h2>', step: 's' }), rev({ entity: 'page', entityId: 'gift', before: body('gift'), after: body('gift', 'offer'), step: 's' }), rev({ entity: 'page', entityId: 'about', before: body('about'), after: body('about', 'offer') })].reverse();
    const on = (pages: ReturnType<typeof page>[]) => placesOf(list, pages).get('offer');
    expect(on(order.map((id) => page(id, 'offer')))).toEqual({ on: 'page:gift', title: 'Gift vouchers' });
    expect(on(order.map((id) => page(id, ...(id === 'about' ? ['offer'] : []))))).toEqual({ on: 'page:about', title: 'About us' });
    expect(piecesOf(list, [], placesOf(list, order.map((id) => page(id, 'offer')))).map((p) => [p.key, p.on]).sort()).toEqual([['page:about', undefined], ['section:offer', 'page:gift']]);
  });
  it('a record counts once, from its first to its last value; what ended as it began is no change', () => {
    expect(of([rev({ before: gel(45), after: gel(46) }), rev({ before: gel(46), after: gel(48) })])).toEqual([['Gel', 'changed', [['Price', 45, 48]]]]);
    expect(of([rev({ before: gel(45), after: gel(46) }), rev({ before: gel(46), after: gel(45) })])).toEqual([]);
  });
  it('visitors never saw a draft, but whoever looks at every change does', () => {
    const draft = [rev({ before: gel(45, { status: 'draft' }), after: gel(46, { status: 'draft' }) })];
    expect([of(draft).length, of(draft, false).length]).toEqual([0, 1]);
    expect(of([rev({ before: gel(45, { status: 'draft' }), after: gel(46) })])[0]!.slice(0, 2)).toEqual(['Gel', 'added']);
  });
  it('a text is named by the page it stands on, a redirect by its old address, a menu by its entries', () => {
    expect(of([rev({ entity: 'section', entityId: 'hero', before: '<h1>Old</h1><p>Same</p>', after: '<h1>New</h1><p>Same</p>' })])).toEqual([['Start', 'changed', [['area.section', 'Old', 'New']]]]);
    expect(of([rev({ entity: 'redirect', entityId: '/old', before: null, after: JSON.stringify({ from: '/old', to: '/new', code: 301 }) })])).toEqual([['/old', 'added', [['redirects.to', undefined, '/new']]]]);
    expect(of([rev({ entity: 'redirect', entityId: '/old/*', before: null, after: JSON.stringify({ from: '/old/*', to: '/caf%C3%A9/*', code: 301 }) })])).toEqual([['/old/…', 'added', [['redirects.to', undefined, '/café/…']]]]);
    expect(of([rev({ entity: 'menu', entityId: 'main:en', before: JSON.stringify([{ label: 'A', href: '/a' }]), after: JSON.stringify([{ label: 'A', href: '/a' }, { label: 'B', href: '/b' }]) })])[0]![2]).toEqual([[undefined, 'A', 'A · B']]);
  });
  it('each part of the settings is one thing, and goes back alone', () => {
    const was = { name: 'Demo', currency: 'USD', seo: { titleTemplate: '%s' } }, is = { name: 'New', currency: 'EUR', seo: { titleTemplate: '%s', image: '/media/a.jpg' } };
    const list = piecesOf([rev({ entity: 'settings', entityId: 'site', before: JSON.stringify(was), after: JSON.stringify(is) })], [], new Map());
    expect(list.map((p) => [p.key, p.patch])).toEqual([['settings:name', { name: 'Demo' }], ['settings:currency', { currency: 'USD' }], ['settings:seo', { seo: { image: null } }]]);
    expect(atPatch(list[2]!.patch!, is)).toEqual(['/media/a.jpg']);
  });
  it('the languages that changed twice are one thing, from the first change to the last', () => {
    const at = (id: string, locale: string) => JSON.stringify({ id, locale, title: id, status: 'published' }), turned = (step: string, from: string, to: string) => ['om', 'hus'].map((id) => rev({ entity: 'page', entityId: id, step, before: at(id, from), after: at(id, to) }));
    const list = [...turned('s', 'nb', 'en'), ...turned('t', 'en', 'vi')], [piece, ...rest] = piecesOf([...list].reverse(), [], new Map());
    expect([piece!.key, piece!.details, [piece!.first, piece!.last].map((r) => list.indexOf(r)), rest]).toEqual(['settings:languages', [{ as: 'languages', before: 'nb', after: 'vi' }], [0, 2], []]);
  });
  it('one command is one step', () => {
    expect(stepsOf([rev({ step: 'x' }), rev({ step: 'x' }), rev({}), rev({})]).map((x) => x.length)).toEqual([2, 1, 1]);
  });
});

/** Three versions; the third is live. ChatGPT changed a price for it, and Ann another one since. */
function open(o: Parameters<typeof stage>[1] = {}) {
  n = 0;
  const revisions = [
    rev({ at: day(1), before: null, after: gel(40) }), rev({ at: '2027-01-03T10:00:00Z', actor: 'ChatGPT', by: BOT, before: gel(40), after: gel(45) }),
    rev({ at: day(4), entityId: 'french', before: gel(50, { id: 'french', title: 'French' }), after: gel(55, { id: 'french', title: 'French' }) }),
  ].reverse();
  const snapshots = [version(3, { published: true, message: 'Winter prices' }), version(2), version(1, { message: 'The first one' })];
  return stage(<History />, { route: 'history', types: [manicure], scopes: ['publish'], ...o, answers: { 'history.list': { live: 3, snapshots }, 'revisions.list': { revisions, next: null }, 'publish.pending': { live: 3, added: [], changed: [{ kind: 'entry', id: 'french', title: 'French', type: 'manicure' }], removed: [], review: '1-a' }, ...o.answers } });
}

describe('the list of versions', () => {
  it('has a word of its own for what was switched off, in the versions and in the changes, and does not say it twice', async () => {
    const off = rev({ at: '2027-01-03T10:00:00Z', before: gel(40), after: gel(45, { status: 'draft' }) }), answers = { 'revisions.list': { revisions: [off], next: null }, 'publish.pending': { live: 3, added: [], changed: [], removed: [], review: 'r' } };
    for (const route of ['history/3', 'history/changes']) {
      open({ route, answers });
      const row = (await screen.findAllByText('Gel')).at(-1)!.closest('li.ch')!;
      expect([route, row.textContent]).toEqual([route, expect.stringMatching(/^Gelno longer shown/)]);
      expect(row.textContent).not.toMatch(/removed|On the website/);
      cleanup();
    }
  });
  it('says who changed what for the version that is live, with the old and the new value', async () => {
    open({ route: 'history/3' });
    await screen.findAllByText('Winter prices');
    const gelRow = (await screen.findAllByText('Gel')).at(-1)!.closest('li')!;
    expect(gelRow.textContent).toMatch(/\$40.*\$45/);
    expect(screen.getAllByText('ChatGPT').length).toBeGreaterThan(0);
    expect(screen.queryByText('French')).toBe(null);
  });
  it('opens the first beside the list as soon as the window has room for both', async () => {
    const width = widths(700);
    onTestFinished(width.undo);
    open();
    await screen.findByText('Winter prices');
    expect(screen.queryByRole('button', { name: /^Go back to this version/ })).toBe(null);
    expect(screen.queryByRole('heading', { level: 2, name: 'Winter prices' })).toBe(null);
    width.to(1000);
    expect(await screen.findByRole('heading', { level: 2, name: 'Winter prices' })).toBeTruthy();
  });
  it('without any it says so, and what stops a publish stands on top with its fix', async () => {
    let asked = 0, wait: Promise<void> | undefined, done = () => {};
    open({ answers: { 'history.list': { live: null, snapshots: [] }, validate: async () => { asked++; await wait; return { errors: [{ code: 'duplicate_path', message: 'Two pages have /about.', fix: 'Call pages.update {json}.', where: 'page:a', data: { at: { kind: 'page', id: 'a', title: 'About' }, by: { kind: 'page', id: 'b', title: 'Team' }, path: '/about' } }, { code: 'x', message: 'No x.', fix: 'Call x.', where: 'page:b' }], warnings: [] }; } } });
    await screen.findByText(/When you publish for the first time/);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('“About” and “Team” have the same address: /about.');
    expect(alert.textContent).not.toContain('pages.update');
    expect(within(alert).getByRole('link', { name: 'About' }).getAttribute('href')).toBe('#/s/demo/pages/a');
    expect(within(alert).getByText('No x. Call x. (x, page:b)').closest('details')!.open).toBe(false);
    const before = asked, grey = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Check again' }).disabled;
    wait = new Promise((r) => { done = r; });
    await press('Check again');
    await waitFor(() => expect(asked).toBe(before + 1));
    expect(grey()).toBe(true);
    done();
    await waitFor(() => expect(grey()).toBe(false));
  });
  it('reads on past the first answer when somebody wants older versions, and as far as the version in the address', async () => {
    const all = Array.from({ length: 450 }, (_, i) => version(450 - i, { createdAt: new Date(Date.UTC(2027, 0, 1) - i * 864e5).toISOString(), message: `Version ${450 - i}`, published: !i }));
    const list = ({ before = 1e9, limit }: { before?: number; limit: number }) => { const at = all.filter((x) => x.id < before), snapshots = at.slice(0, limit); return { live: 450, snapshots, total: 450, next: at.length > limit ? snapshots.at(-1)!.id : null }; };
    open({ route: 'history/60', answers: { 'history.list': list } });
    expect((await screen.findAllByText('Version 60')).length).toBeGreaterThan(0);
    cleanup();
    open({ answers: { 'history.list': list } });
    await screen.findAllByText('Version 450');
    for (let i = 0; screen.queryAllByText('Version 1').length === 0 && i < 20; i++) { await press('Show older ones'); await waitFor(() => expect(document.querySelector('.inbox-l .btn[aria-busy=true],.inbox-l .btn:disabled')).toBe(null)); }
    expect(screen.queryAllByText('Version 1').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Show older ones' })).toBe(null);
  });
  it('tells whoever serves the site from Cloudflare that the copy there is older', async () => {
    const cloudflare = (lastSnapshot?: number) => ({ answers: { 'deploy.cloudflare.get': { lastSnapshot }, 'deploy.cloudflare.publish': {} } });
    open(cloudflare(2));
    expect((await screen.findByRole('link', { name: 'Update the copy' })).getAttribute('href')).toBe('#/s/demo/settings/cloudflare');
    for (const same of [3, undefined]) {
      cleanup();
      const { sent } = open(cloudflare(same));
      await screen.findAllByText('Winter prices');
      await waitFor(() => expect(sent('deploy.cloudflare.get')).toHaveLength(1));
      expect(screen.queryByText(/The copy at Cloudflare/)).toBe(null);
    }
  });
});

describe('going back to a version', () => {
  const back = async (o: Parameters<typeof stage>[1] = {}) => {
    const site = open({ route: 'history/1', ...o });
    await press('Go back to this version');
    await screen.findByText('Go back to this version?');
    return site;
  };
  it('puts it live after a question; what came later stays here as not live yet', async () => {
    const { sent } = await back({ answers: { rollback: { live: 1, previous: 3 } } });
    expect(sent('rollback')).toEqual([]);
    expect((screen.getByRole('radio', { name: /^Keep them here/ }) as HTMLInputElement).checked).toBe(true);
    await press('Go back to this version');
    await waitFor(() => expect(sent('rollback')).toEqual([{ snapshot: 1 }]));
    expect(sent('history.restore')).toEqual([]);
  });
  it('takes later changes back too when somebody wants that, and says what did not come back as it was', async () => {
    const { sent } = await back({ answers: { rollback: { live: 1, previous: 3 }, 'history.restore': {
      restoredFrom: 1, locales: ['vi'], removed: [{ kind: 'page', id: 'done', title: 'Done', locale: 'en' }],
      kept: [{ kind: 'page', id: 'offers-2', title: 'New offers', locale: 'en', slug: { was: 'offers', now: 'offers-draft' } }, { kind: 'page', id: 'gioi-thieu', title: 'Giới thiệu', locale: 'vi', parent: { was: 'team' } }, { kind: 'entry', id: 'care', type: 'article', title: 'Care', locale: 'en', path: { was: '/guides/care', now: '/blog/care' } }],
    } } });
    fireEvent.click(screen.getByRole('radio', { name: /^Undo them too/ }));
    await press('Go back to this version');
    const text = (await screen.findByText(/this draft is now at offers-draft/)).closest('dialog')!.textContent!;
    expect(text).toContain('because a draft is written in them: Vietnamese.');
    expect(text).toContain('It cannot stay under team');
    expect(text).toContain('has the address /guides/care again, so this draft is now at /blog/care.');
    expect(text).toContain('Done');
    expect(sent('rollback').length + sent('history.restore').length).toBe(2);
    expect(sent('history.restore')).toEqual([{ snapshot: 1 }]);
  });
  it('forward to the newest version is not called an older one', async () => {
    const { sent } = open({ route: 'history/3', answers: { rollback: { live: 3, previous: 1 }, 'publish.pending': { live: 1, added: [], changed: [], removed: [], review: 'r' }, 'history.list': { live: 1, snapshots: [version(3), version(2), version(1, { published: true })] } } });
    await press('Go back to this version');
    await screen.findByText('Go back to this version?');
    await press('Go back to this version');
    await screen.findByText('The newest version is live again');
    expect(sent('rollback')).toEqual([{ snapshot: 3 }]);
  });
  it('is not offered to somebody who may not publish', async () => {
    open({ route: 'history/1', scopes: ['content'] });
    await screen.findAllByText('The first one');
    expect(screen.queryByRole('button', { name: 'Go back to this version' })).toBe(null);
  });
});

describe('all changes', () => {
  it('by person: only those of the assistant', async () => {
    open({ route: 'history/changes' });
    await screen.findAllByText('French');
    await press('ChatGPT');
    await waitFor(() => expect(screen.queryByText('French')).toBe(null));
    expect(location.hash).toBe('#/s/demo/history/changes?who=app_1');
    expect(screen.getAllByText('Gel').length).toBe(1);
  });
  it('one is taken back after what stands there now, what comes back and what came later were shown', async () => {
    const { sent } = open({ route: 'history/changes?who=app_1', answers: {
      'revisions.get': { now: gel(50), uses: [], undone: false, newer: [{ ...rev({}), id: 99, actor: 'Kim', by: { id: 'per_kim', kind: 'person', name: 'Kim' } }], sameCommand: [] }, 'revisions.revert': { reverted: 2, revision: 100 },
    } });
    await press('Undo: Gel');
    const dialog = within((await screen.findByText('Undo: Gel')).closest('dialog')!);
    expect((await dialog.findByRole('alert')).textContent).toBe('Kim changed this once more after that. That change goes away too.');
    expect([dialog.getByText('$50').tagName, dialog.getByText('$40').tagName, dialog.queryByText('$45')]).toEqual(['DEL', 'INS', null]);
    dialog.getByText('“Gel” will be as it was before this change.');
    expect(dialog.queryByRole('button', { name: 'Show it as code' })).toBe(null); // nobody wrote it as code
    expect(sent('revisions.revert')).toEqual([]);
    fireEvent.click(dialog.getByRole('button', { name: 'Undo anyway' }));
    await screen.findByText(/^Undone/);
    expect(sent('revisions.revert')).toEqual([{ id: 2, force: true, keepSections: true }]);
  });
  const KIM = { actor: 'Kim', by: { id: 'per_kim', kind: 'person', name: 'Kim' } } as const;
  it('what somebody saved while the question stood there is not lost: it says who, and the question tells of it', async () => {
    n = 0;
    const section = (text: string) => ({ entity: 'section', entityId: 'offers-hero', after: `<h1>${text}</h1>` });
    const revs = [rev({ entity: 'page', entityId: 'offers', change: 'create', step: 's', before: null, after: JSON.stringify({ id: 'offers', title: 'Offers', status: 'published', sections: ['offers-hero'] }) }), rev({ ...section('Hello'), change: 'create', step: 's', before: null })];
    const { sent } = open({ route: 'history/changes', answers: {
      'revisions.list': () => ({ revisions: [...revs].reverse(), next: null }), 'revisions.get': { now: revs[0]!.after, uses: [], undone: false, newer: [], sameCommand: [] },
      batch: async (input: any) => { refuseStale(revs, input); return batch(async () => ({ revision: 100 }), input); },
    } });
    await press('Undo: Offers');
    const dialog = within((await screen.findByText('Undo: Offers')).closest('dialog')!);
    await dialog.findByText('The page “Offers” goes away with its section.');
    expect(dialog.queryByRole('alert')).toBe(null);
    revs.push(rev({ ...section('Better'), before: '<h1>Hello</h1>', ...KIM }));
    fireEvent.click(dialog.getByRole('button', { name: 'Undo' }));
    await screen.findByText('Kim changed this while you were looking, so nothing was undone. You see here what stands there now.');
    await dialog.findByText('Kim changed this once more after that. That change goes away too.');
    await waitFor(() => expect((dialog.getByRole('button', { name: 'Undo anyway' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(dialog.getByRole('button', { name: 'Undo anyway' }));
    await screen.findByText(/^Undone/);
    expect(sent('batch').map((x) => [x.ifUnchanged, x.ops[0]])).toEqual([2, revs[2]!.id].map((revision) => [{ revision, records: ['section:offers-hero', 'page:offers'], undoes: [1, 2], patches: [], uses: [] }, { cmd: 'revisions.revert', input: { id: 1, force: true, keepSections: true, with: [2] } }]));
  });
  it('what was written in a language that the website does not have goes back to it as one, also after somebody changed one of the pages', async () => {
    n = 0;
    const at = (id: string, locale: string, title = id) => JSON.stringify({ id, locale, title, status: 'published', sections: [] }), page = (id: string) => ({ entity: 'page', entityId: id });
    const turned = (step: string, from: string, to: string, ...ids: string[]) => ids.map((id) => rev({ ...page(id), step, before: at(id, from), after: at(id, to) })), named = (id: string) => rev({ ...page(id), step: id, before: at(id, 'en'), after: at(id, 'en', 'Team'), ...KIM });
    // Of two pages it was taken back and put back since: nothing of that goes away, only what Kim wrote.
    const revs = [...turned('s', 'nb', 'en', 'folk', 'om', 'hus'), ...turned('u', 'en', 'nb', 'folk', 'hus'), named('om'), ...turned('v', 'nb', 'en', 'folk', 'hus'), named('folk')];
    const { sent } = open({ route: 'history/changes', answers: { 'revisions.list': { revisions: [...revs].reverse(), next: null }, 'revisions.get': { now: at('folk', 'en', 'Team'), uses: [], undone: false, newer: revs.filter((r) => r.id > 1 && r.entityId === 'folk'), sameCommand: [revs[1], revs[2]] }, 'revisions.revert': { revision: 10 } } });
    await press('Undo: Languages');
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText('It was changed 2 more times after that, by Kim. Those changes go away too.');
    expect([dialog.getByText('Norwegian Bokmål').tagName, dialog.getByText('English').tagName]).toEqual(['INS', 'DEL']);
    fireEvent.click(dialog.getByRole('button', { name: 'Undo anyway' }));
    await screen.findByText(/^Undone/);
    expect(sent('revisions.revert')).toEqual([{ id: 1, force: true, keepSections: true, with: [2, 3] }]);
  });
  it('a change of the languages goes back as it was with all that went along, as long as nothing else came to that, and then by its values', async () => {
    const set = (locale: string) => JSON.stringify({ name: 'Demo', defaultLocale: locale, locales: ['en', 'vi'] }), link = (to: string) => `<p><a href="${to}">About</a></p>`, about = { entity: 'section', entityId: 'home-1' };
    for (const later of [false, true]) {
      n = 0;
      const revs = [rev({ ...about, step: 's', before: link('/about'), after: link('/en/about') }), rev({ entity: 'settings', entityId: 'site', step: 's', before: set('en'), after: set('vi') })];
      if (later) revs.push(rev({ ...about, before: link('/en/about'), after: '<p>Hello</p>', ...KIM }));
      const { sent } = open({ route: 'history/changes', answers: { 'revisions.list': { revisions: [...revs].reverse(), next: null }, 'revisions.get': { now: set('vi'), uses: [], undone: false, newer: [], sameCommand: [revs[0]] }, 'revisions.revert': { revision: 10 } } });
      await press('Undo: Languages');
      const dialog = within(await screen.findByRole('dialog'));
      await dialog.findByText('Visitors see it only when you publish.');
      expect([dialog.queryByRole('alert'), dialog.queryByText(/^Changed in the same step/)]).toEqual([null, null]);
      fireEvent.click(dialog.getByRole('button', { name: 'Undo' }));
      await screen.findByText(/^Undone/);
      expect(sent('batch').map((x) => x.ops[0])).toEqual([later ? { cmd: 'site.update', input: { patch: { defaultLocale: 'en' } } } : { cmd: 'revisions.revert', input: { id: 2, force: true, keepSections: true, with: [1] } }]);
      cleanup();
    }
  });
  it('something new that is used elsewhere by now: the dialog names where, and a place that comes meanwhile is asked about', async () => {
    n = 0;
    const page = (id: string, title: string) => ({ entity: 'page', id, title, gone: { entity: 'section', id: 'offer', title: 'Winter offer' } });
    const uses = [page('team', 'Team')];
    const made = rev({ entity: 'section', entityId: 'offer', change: 'create', before: null, after: '<section><h2>Winter offer</h2></section>' });
    const { sent } = open({ route: 'history/changes', answers: {
      'pages.list': { pages: [{ id: 'home', title: 'Start', sections: ['offer'] }] }, 'revisions.list': { revisions: [made], next: null }, 'revisions.get': () => ({ now: made.after, uses, undone: false, newer: [], sameCommand: [] }),
      batch: async (input: any) => { refuseUsed(uses, input); return batch(async () => ({ revision: 100 }), input); },
    } });
    await press('Undo: Section “Winter offer” on “Start”');
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText('“Winter offer” is also used here by now: Team. It will be missing there.');
    uses.push(page('prices', 'Prices'));
    fireEvent.click(dialog.getByRole('button', { name: 'Undo anyway' }));
    const question = within((await screen.findByText('“Winter offer” is also used here by now: Prices. It will be missing there.')).closest('dialog')!);
    expect(sent('batch')).toHaveLength(1);
    fireEvent.click(question.getByRole('button', { name: 'Undo anyway' }));
    await screen.findByText(/^Undone/);
    expect(sent('batch')[1].ifUnchanged).toMatchObject({ undoes: [1], uses: expect.arrayContaining(uses) });
  });
  it('says before the undo of a language which pages are written in it', async () => {
    n = 0;
    const set = (more: object) => JSON.stringify({ name: 'Demo', defaultLocale: 'en', locales: ['en'], ...more }), after = set({ name: 'New', locales: ['en', 'nb'] });
    const uses = [{ entity: 'page', id: 'om', title: 'Om oss', gone: { entity: 'settings', id: 'locales' } }];
    const { sent } = open({ route: 'history/changes', settings: { locales: ['en', 'nb'] }, answers: { 'revisions.list': { revisions: [rev({ entity: 'settings', entityId: 'site', before: set({}), after })], next: null }, 'revisions.get': { now: after, uses, undone: false, newer: [], sameCommand: [] } } });
    const says = 'Visitors will no longer see what is written in the language that goes away: Om oss. It stays stored.';
    for (const line of await screen.findAllByRole('button', { name: /^Undo: / })) {
      fireEvent.click(line);
      const dialog = within(await screen.findByRole('dialog')), language = /Languages/.test(line.getAttribute('aria-label') ?? line.textContent!);
      await dialog.findByText('Visitors see it only when you publish.');
      expect(!!dialog.queryByText(says)).toBe(language);
      if (!language) { fireEvent.click(dialog.getByRole('button', { name: 'Cancel' })); continue; }
      fireEvent.click(dialog.getByRole('button', { name: 'Undo anyway' }));
      await screen.findByText(/^Undone/);
    }
    expect(sent('batch').map((x) => x.ifUnchanged)).toEqual([expect.objectContaining({ patches: [{ locales: ['en'] }], uses })]);
  });
  it('a part of the settings goes by the latest change too, not by the settings that were read with the site', async () => {
    n = 0;
    const name = (before: string, after: string, more = {}) => rev({ entity: 'settings', entityId: 'site', before: JSON.stringify({ name: before }), after: JSON.stringify({ name: after }), ...more });
    const { sent } = open({ route: 'history/changes', settings: { name: 'New' }, answers: { 'revisions.list': { revisions: [name('Demo', 'New'), name('New', 'Newest', KIM)].reverse(), next: null }, 'revisions.get': { now: '{"name":"Newest"}', uses: [], undone: false, newer: [], sameCommand: [] } } });
    fireEvent.click((await screen.findAllByRole('button', { name: /^Undo: / })).at(-1)!);
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText('Somebody changed this again after that. That change goes away too.');
    expect([dialog.getByText('Newest').tagName, dialog.getByText('Demo').tagName, dialog.queryByText('New')]).toEqual(['DEL', 'INS', null]);
    fireEvent.click(dialog.getByRole('button', { name: 'Undo anyway' }));
    await screen.findByText(/^Undone/);
    expect(sent('batch')[0]).toMatchObject({ ifUnchanged: { revision: 2, records: ['settings:name'] }, ops: [{ cmd: 'site.update', input: { patch: { name: 'Demo' } } }, {}] });
  });
  it('is offered only for what the key may change', async () => {
    open({ route: 'history/changes', scopes: ['content'], answers: { 'revisions.list': { revisions: [rev({ entity: 'tokens', entityId: 'site', needs: 'design', before: '{"colors":{"ink":"#000000"}}', after: '{"colors":{"ink":"#111111"}}' }), rev({ before: gel(1), after: gel(2) })], next: null } } });
    await screen.findAllByText('Gel');
    expect(screen.getAllByRole('button', { name: /^Undo/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Undo: Gel']);
  });
});
