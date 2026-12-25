// The lists of a site: their order, the sheet with its cells, and the articles of a blog.
import { Fragment } from 'react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { api, ApiError } from '../src/lib/api';
import { LiveProvider } from '../src/lib/live';
import { navAt, navGroups } from '../src/lib/nav';
import { asTree, inOrder, place } from '../src/lib/records';
import { hasUnsaved } from '../src/lib/router';
import { makeSession, SessionCtx, SiteCtx, SiteProvider, useSite, type SiteState } from '../src/lib/session';
import ArticleEditor from '../src/screens/ArticleEditor';
import Blog from '../src/screens/Blog';
import PageEdit from '../src/screens/PageEdit';
import Records, { columns, pageOfList } from '../src/screens/Records';
import type { Entry, ItemType, ShownOn, TypeField } from '../src/screens/shared';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';
import { stage, widths } from './stage';

afterEach(cleanup);

const prices = { id: 'manicure', name: 'Manicures', fields: [{ name: 'price', label: 'Price', type: 'money' }, { name: 'note', label: 'Note', type: 'text' }] } as ItemType;
const entry = (title: string, order = 0, o: Partial<Entry> = {}): Entry => ({ id: title.toLowerCase().replace(/ /g, '-'), type: 'manicure', locale: 'en', group: title.toLowerCase(), slug: 'x', title, status: 'published', order, path: null, updatedAt: 'v1', fields: { price: 40 + order }, ...o });

describe('the order of a list', () => {
  const titles = (list: Entry[]) => list.map((e) => e.title).join('');
  it('is the one that visitors see', () => {
    const all = [entry('B', 1), entry('A', 1), entry('C', 0, { fields: { price: 9 }, date: '2027-01-01' })];
    expect([undefined, 'title', 'price', '-price', '-date'].map((sort) => titles(inOrder({ ...prices, sort }, all)))).toEqual(['CAB', 'ABC', 'CAB', 'ABC', 'CAB']);
  });
  it('an entry moves to every place, whatever numbers the list has', () => {
    for (const numbers of [[0, 0, 0, 0, 0], [1, 2, 3, 4, 5], [1, 1, 2, 2, 9], [10, 20, 30, 40, 50], [-3, 0, 0, 7, 8]]) {
      const all = numbers.map((order, i) => entry('ABCDE'[i]!, order));
      for (let from = 0; from < 5; from++) for (let to = 0; to < 5; to++) {
        if (from === to) continue;
        const wanted = [...all];
        wanted.splice(to, 0, ...wanted.splice(from, 1));
        const now = place(wanted, to);
        expect(titles(inOrder(prices, all.map((e) => ({ ...e, order: now[e.id] ?? e.order }))))).toBe(titles(wanted));
      }
    }
  });
  it('and changes as few others as it can', () => {
    const changes = (numbers: number[], at: number) => Object.keys(place(numbers.map((order, i) => ({ id: String(i), order })), at)).length;
    expect([changes([1, 2, 4, 3, 5, 6, 7], 2), changes([20, 40, 60, 50], 1), changes([3, 9, 1], 2)]).toEqual([2, 1, 1]);
  });
  it('visitors read it on one page, unless it stands on several that they can open', () => {
    const on = (id: string, o: Partial<ShownOn> = {}): ShownOn => ({ kind: 'page', id, title: id, locale: 'en', status: 'published', path: `/${id}`, ...o });
    const at = (...usedOn: ShownOn[]) => pageOfList({ ...prices, usedOn }, 'en')?.path;
    expect([at(), at(on('prices')), at(on('prices'), on('home'))]).toEqual([undefined, '/prices', undefined]);
    expect(at(on('prices'), on('new', { status: 'draft' }), on('priser', { locale: 'nb' }), on('lost', { path: null }), on('book', { form: true }))).toBe('/prices');
    expect([at(on('book', { form: true })), at(on('new', { status: 'draft' }))]).toEqual(['/book', undefined]);
  });
  it('the price always has a column', () => {
    const f = (name: string, type: TypeField['type']) => ({ name, label: name, type });
    expect(columns({ ...prices, fields: [f('a', 'text'), f('b', 'text'), f('photo', 'image'), f('c', 'number'), f('d', 'text'), f('e', 'text'), f('price', 'money')] }).map((x) => [x.name, x.rank])).toEqual([['a', 1], ['b', 2], ['c', 3], ['price', 0]]);
  });
});

/** A server that keeps entries and refuses to change those in `refuses`. */
function open(ui: (types: ItemType[]) => React.ReactNode, o: { entries: Entry[]; types?: ItemType[]; refuses?: string[]; locales?: string[]; locale?: string; pending?: any; revisions?: any[]; reading?: Promise<void> } ) {
  const types = o.types ?? [prices];
  let entries = o.entries;
  const batches: any[][] = [], sent: [string, any][] = [];
  const one = (name: string, input: any): any => {
    if (o.refuses?.includes(input.id)) { o.refuses = o.refuses.filter((x) => x !== input.id); entries = entries.map((e) => (e.id === input.id ? { ...e, updatedAt: 'v2', fields: { price: 44 } } : e)); return { ok: false, error: { code: 'entry_changed', message: 'no' } }; }
    if (name === 'entries.create') entries = [...entries, { ...entry(input.title), ...input, id: `new-${entries.length}` }];
    else entries = entries.map((e) => (e.id === input.id ? { ...e, ...input, fields: { ...e.fields, ...input.fields }, updatedAt: 'v3' } : e));
    return { ok: true, data: {} };
  };
  const call = async (name: string, input: any = {}): Promise<any> => {
    if (['types.set', 'entries.update', 'entries.create'].includes(name)) { sent.push([name, input]); if (name !== 'types.set') return one(name, input).data; }
    switch (name) {
      case 'types.list': return { types };
      case 'entries.list': { await o.reading; const { offset = 0 } = input, all = entries.filter((e) => e.type === input.type); return { entries: all.slice(offset, offset + 1000), total: all.length, next: all.length > offset + 1000 ? offset + 1000 : null }; }
      case 'batch': batches.push(input.ops); return { results: input.ops.map((x: any) => one(x.cmd, x.input)) };
      case 'publish.pending': return o.pending ?? { live: 1, added: [], changed: [], removed: [], review: 'r' };
      case 'history.list': return { snapshots: [{ id: 1, createdAt: '2027-01-01T00:00:00Z', actor: 'Sam', message: '', published: true }] };
      default: return { revisions: o.revisions ?? [], entries: [], errors: [], warnings: [] };
    }
  };
  const settings = { name: 'Demo', locales: o.locales ?? ['en'], defaultLocale: 'en', currency: 'USD', timezone: 'UTC' };
  const site: SiteState = { slug: 'demo', info: { slug: 'demo', settings, domains: ['demo.example'], published: 1 }, types, error: undefined, reload: () => {}, renew: async () => {}, epoch: 0, locale: o.locale ?? 'en', setLocale: () => {}, call: call as SiteState['call'] };
  const commands = ['entries.create', 'entries.update', 'entries.delete', 'types.set', 'publish.pending', 'history.list', 'revisions.list'].map((name) => ({ name, title: '', scope: 'content' as const, write: true }));
  render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={makeSession({ id: 't', name: 'n', scopes: ['content'], site: 'demo' }, commands, () => {})}><SiteCtx.Provider value={site}><LiveProvider>{ui(types)}</LiveProvider></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
  return { batches, sent, now: () => entries };
}
const sheet = ([type]: ItemType[]) => <Records type={type!} />;
const cell = async (label: string) => (await screen.findByLabelText(label)) as HTMLInputElement;
const type = async (label: string, value: string) => fireEvent.change(await cell(label), { target: { value } });
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));
const names = () => screen.getAllByLabelText(/^Name: /).map((x) => (x as HTMLInputElement).value);

describe('the sheet', () => {
  it('saves only the cells that changed, and says what a price was', async () => {
    const { batches } = open(sheet, { entries: [entry('Gel', 1), entry('Dip', 2)] });
    await type('Price: Gel', '48');
    expect((await cell('Price: Gel')).closest('td')!.textContent).toContain('$41');
    await type('Price: Dip', '50');
    await type('Price: Dip', '42'); // as it was: no change
    expect(screen.getByText('Unsaved changes in 1 entry')).toBeTruthy();
    await press('Save');
    await screen.findByText('Saved. Visitors see it after you publish.');
    expect(batches).toEqual([[{ cmd: 'entries.update', input: { id: 'gel', ifUpdatedAt: 'v1', fields: { price: 48 } } }]]);
    await waitFor(() => expect(screen.queryByText('Unsaved changes in 1 entry')).toBe(null));
  });
  it('on a phone the menu of a line hides its entry and shows it again, and the line says so', async () => {
    const { batches } = open(sheet, { entries: [entry('Gel', 1), entry('Dip', 2)] });
    const row = async (name: string) => (await cell(`Name: ${name}`)).closest('tr')!, says = async () => [(await row('Gel')).className, (await row('Gel')).querySelector('.tag')?.textContent, (await row('Dip')).querySelector('.tag')];
    const choose = async (what: string) => { await press('More for Gel'); await press(what); };
    expect(await says()).toEqual(['', undefined, null]);
    await choose('Hide');
    expect([await says(), screen.queryByRole('button', { name: 'Hide' }), (await cell('Shown: Gel')).checked]).toEqual([['off', 'Hidden', null], null, false]);
    await press('Save');
    await waitFor(() => expect(batches).toEqual([[{ cmd: 'entries.update', input: { id: 'gel', ifUpdatedAt: 'v1', status: 'draft' } }]]));
    await waitFor(() => expect(screen.queryByText(/^Unsaved changes/)).toBe(null));
    expect(await says()).toEqual(['off', 'Hidden', null]);
    await choose('Show');
    expect(await says()).toEqual(['', undefined, null]);
  });
  it('shows what was saved, and never the old value again, while the list is read anew', async () => {
    const o: Parameters<typeof open>[1] = { entries: [entry('Gel', 1)] }, { batches } = open(sheet, o), gel = await cell('Price: Gel');
    await type('Price: Gel', '48');
    let done = () => {};
    o.reading = new Promise((r) => { done = r; });
    await press('Save');
    await waitFor(() => expect(batches).toHaveLength(1));
    await act(async () => {});
    expect(gel.value).toBe('48');
    done();
    await waitFor(() => expect(screen.queryByText('Unsaved changes in 1 entry')).toBe(null));
    expect(gel.value).toBe('48');
  });
  it.each<[string, string, Partial<Entry>, object | undefined]>([
    ['Visitors still see this price', 'of a price that they see', {}, undefined],
    ['', 'of an entry that is switched off', { status: 'draft' }, undefined],
    ['', 'before the first publish', {}, { live: null, added: [], changed: [], removed: [], review: 'r' }],
  ])('says "%s" over the old price %s', async (said, _, more, pending) => {
    open(sheet, { entries: [entry('Gel', 1, more)], pending });
    await type('Price: Gel', '48');
    await act(async () => {}); // what waits for a publish is there
    expect(screen.getByText('$41').title).toBe(said);
  });
  it('the page beside it is the one that visitors get with the next publish, without what is switched off; a draft shows itself', async () => {
    const on = { kind: 'page' as const, id: 'prices', title: 'Prices', locale: 'en', path: '/prices' }, width = widths(390);
    onTestFinished(width.undo);
    // The picture listens for its width a moment after the row is there.
    const src = async () => { await cell('Price: Gel'); return waitFor(() => { width.to(390); return document.querySelector('iframe')!.getAttribute('src'); }); };
    open(sheet, { types: [{ ...prices, usedOn: [on] }], entries: [entry('Gel', 1)] });
    expect(await src()).toContain('/prices?site=demo&as=visitor');
    cleanup();
    open(sheet, { types: [{ ...prices, usedOn: [{ ...on, status: 'draft' }] }], entries: [entry('Gel', 1)] });
    expect(await src()).not.toContain('as=');
  });
  it('writes a day out in the language of the admin, under the field that the browser draws', async () => {
    const events: ItemType = { id: 'event', name: 'Events', fields: [{ name: 'day', label: 'day', type: 'date' }] };
    open(sheet, { types: [events], entries: [{ ...entry('Party'), type: 'event', fields: { day: '2027-04-03' } }] });
    const day = await cell('day: Party'), told = () => document.getElementById(day.getAttribute('aria-describedby')!)!.textContent;
    expect([day.type, told()]).toEqual(['date', 'Saturday, April 3, 2027']);
    await type('day: Party', '');
    expect(told()).toBe('');
  });

  it('writes prices with cents like everywhere, and leaves alone what somebody types', async () => {
    const { batches } = open(sheet, { entries: [entry('Gel', 1, { fields: { price: 15.5 } }), entry('Dip', 2)] });
    const gel = await cell('Price: Gel');
    expect([gel.value, (await cell('Price: Dip')).value]).toEqual(['15.50', '42']);
    for (const text of ['15.5', '15.', '15.50']) { await type('Price: Gel', text); expect(gel.value).toBe(text); }
    expect(screen.queryByText(/^Unsaved changes/)).toBe(null); // the same price as before
    await type('Price: Gel', '16,5');
    expect([gel.value, gel.closest('td')!.textContent]).toEqual(['16,5', expect.stringContaining('$15.50')]);
    fireEvent.blur(gel);
    expect(gel.value).toBe('16.50');
    await type('Price: Dip', 'free');
    expect((await cell('Price: Dip')).value).toBe('free');
    await press('Discard');
    expect([gel.value, (await cell('Price: Dip')).value]).toEqual(['15.50', '42']);
    await type('Price: Gel', '16.50');
    await press('Save');
    await waitFor(() => expect(batches[0]![0]!.input.fields).toEqual({ price: 16.5 }));
  });
  it('a changed price that is not live says so in its row, with the price that visitors see', async () => {
    const was = { id: 'gel', type: 'manicure', title: 'Gel', status: 'published', order: 1, fields: { price: 45 } };
    open(sheet, {
      entries: [entry('Gel', 1, { fields: { price: 48 } }), entry('Dip', 2)], pending: { live: 1, added: [], removed: [], changed: [{ kind: 'entry', id: 'gel', title: 'Gel', type: 'manicure' }], review: 'r' },
      revisions: [{ id: 1, at: '2027-01-02T00:00:00Z', actor: 'Kim', entity: 'entry', entityId: 'gel', change: 'update', needs: 'content', before: JSON.stringify(was), after: JSON.stringify({ ...was, fields: { price: 48 } }) }],
    });
    const rowOf = async (name: string) => (await cell(`Price: ${name}`)).closest('tr')!;
    await waitFor(async () => expect((await rowOf('Gel')).querySelector('.not-live')).toBeTruthy());
    expect((await rowOf('Gel')).querySelector('del')!.textContent).toBe('$45');
    expect((await rowOf('Dip')).querySelector('.not-live,del')).toBe(null);
    await type('Price: Gel', '50');
    expect((await rowOf('Gel')).querySelector('del')!.textContent).toBe('$45'); // what visitors see, not what is stored
  });
  it('a price that is no number is not sent, and says what to write', async () => {
    const { batches } = open(sheet, { entries: [entry('Gel', 1)] });
    await type('Price: Gel', '5o');
    expect((await cell('Price: Gel')).getAttribute('aria-invalid')).toBe('true');
    await press('Save');
    await screen.findByText('Write a number here, like 45 or 15.50.');
    expect([batches, (await cell('Price: Gel')).value]).toEqual([[], '5o']);
  });
  it('what the server refuses stays typed, beside the value that somebody else saved; the rest is saved', async () => {
    const { batches, now } = open(sheet, { entries: [entry('Gel', 1), entry('Dip', 2)], refuses: ['gel'] });
    await type('Price: Gel', '48');
    await type('Price: Dip', '50');
    await press('Save');
    await screen.findByText(/Somebody else changed “Gel”/);
    await screen.findByText('Unsaved changes in 1 entry');
    await waitFor(async () => expect((await cell('Price: Gel')).closest('td')!.textContent).toContain('$44'));
    expect((await cell('Price: Gel')).value).toBe('48');
    await press('Save');
    await waitFor(() => expect(now().map((e) => e.fields.price)).toEqual([48, 50]));
    expect(batches[1]).toEqual([{ cmd: 'entries.update', input: { id: 'gel', ifUpdatedAt: 'v2', fields: { price: 48 } } }]);
  });
  it('shows what is stored now when something was taken back beside typed cells, which stay', async () => {
    let list = [entry('Gel', 1, { fields: { price: 17 } }), entry('Dip', 2), entry('Spa', 3)];
    vi.spyOn(api, 'call').mockImplementation(async (cmd: string) => (({
      'site.get': { slug: 'demo', settings: { name: 'Demo', locales: ['en'], defaultLocale: 'en', currency: 'USD', timezone: 'UTC' }, domains: [], published: 1 }, 'types.list': { types: [structuredClone(prices)] }, 'entries.list': { entries: structuredClone(list), next: null },
    } as Record<string, unknown>)[cmd] ?? {}) as any);
    const Open = () => { const site = useSite(), type = site.types?.[0]; return type ? <><button onClick={() => void site.renew()}>Taken back</button><Fragment key={site.epoch}><Records key={type.id} type={type} /></Fragment></> : null; };
    render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={makeSession({ id: 't', name: 'n', scopes: ['content'], site: 'demo' }, [{ name: 'entries.update', title: '', scope: 'content', write: true }], () => {})}><SiteProvider slug="demo"><Open /></SiteProvider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
    await type('Note: Gel', 'with massage');
    await type('Note: Spa', 'by Kim');
    const all = list;
    list = [entry('Gel', 1, { fields: { price: 15 } }), entry('Dip', 2)];
    await press('Taken back');
    await waitFor(async () => expect((await cell('Price: Gel')).value).toBe('15'));
    expect((await cell('Note: Gel')).value).toBe('with massage');
    screen.getByText('Unsaved changes in 1 entry'); // not in the one that is gone
    list = [list[0]!, ...all.slice(1)];
    await press('Taken back');
    expect((await cell('Note: Spa')).value).toBe('by Kim');
    await press('Discard');
    expect([(await cell('Price: Gel')).value, (await cell('Note: Gel')).value, (await cell('Note: Spa')).value]).toEqual(['15', '', '']);
    vi.restoreAllMocks();
  });
  it('changes many prices at once, in cells that are not saved yet', async () => {
    const { batches } = open(sheet, { entries: [entry('Gel', 1), entry('Dip', 10), entry('Free', 3, { fields: {} })] });
    await press('Change prices');
    await screen.findByText('Raise 2 prices by');
    await press('Fill in the new prices');
    expect([(await cell('Price: Gel')).value, (await cell('Price: Dip')).value, (await cell('Price: Free')).value]).toEqual(['43', '53', '']);
    expect(batches).toEqual([]);
  });
  it('moves an entry, saves the new order, and puts it back', async () => {
    const { batches } = open(sheet, { entries: [entry('A', 1), entry('B', 2), entry('C', 3)] });
    await press('More for C');
    await press('Move up');
    expect(names()).toEqual(['A', 'C', 'B']);
    await press('Move up');
    expect(names()).toEqual(['C', 'A', 'B']);
    expect(screen.queryByRole('button', { name: 'Move up' })).toBe(null);
    await press('Discard');
    expect(names()).toEqual(['A', 'B', 'C']);
    await press('Move up');
    expect(screen.getByText('The new order is not saved yet')).toBeTruthy();
    await press('Save');
    await waitFor(() => expect(batches[0]?.map((x) => [x.input.id, x.input.order])).toEqual([['c', 2], ['b', 3]]));
  });
  it('a new entry comes last, or where the person puts it', async () => {
    const { now } = open(sheet, { entries: [entry('A', 1), entry('B', 2)] });
    // entries.create goes alone, not in a batch
    await press('New entry');
    const form = within(document.querySelector<HTMLElement>('dialog')!);
    expect((form.getByLabelText('Place in the list') as HTMLSelectElement).selectedOptions[0]!.textContent).toBe('After B');
    expect((form.getByLabelText(/^Shown/) as HTMLInputElement).checked).toBe(true);
    expect(now()).toHaveLength(2);
  });
  it('200 entries come in parts, and Change prices reaches all of them', async () => {
    const { batches } = open(sheet, { entries: Array.from({ length: 230 }, (_, i) => entry(`E${i}`, i)) });
    await screen.findByText('230 prices');
    expect(names()).toHaveLength(50);
    await press('Show 50 more');
    expect(names()).toHaveLength(100);
    await press('Change prices');
    await press('Fill in the new prices');
    await screen.findByText('Unsaved changes in 230 entries');
    await press('Save');
    await waitFor(() => expect(batches.map((x) => x.length)).toEqual([200, 30]));
  });
  it('copies what is missing in a language, hidden until it is translated', async () => {
    const { batches } = open(sheet, { entries: [entry('Gel', 1), entry('Dip', 2)], locales: ['en', 'es'], locale: 'es' });
    await screen.findByText('2 entries of the other languages are not in this one yet.');
    await press('Copy them here');
    await waitFor(() => expect(names()).toEqual(['Gel', 'Dip']));
    expect(batches[0]![0]).toEqual({ cmd: 'entries.create', input: { type: 'manicure', locale: 'es', title: 'Gel', status: 'draft', fields: { price: 41 }, order: 1, translationOf: 'gel' } });
    expect((await cell('Shown: Gel')).checked).toBe(false);
  });
});

describe('what is switched off in one language', () => {
  const inJa = (e: Entry, status: Entry['status'] = 'published'): Entry => ({ ...e, id: `${e.id}-ja`, locale: 'ja', status });
  const still = () => screen.queryAllByText(/^Still shown/).map((x) => x.textContent), tick = () => screen.getByLabelText<HTMLInputElement>('Switch off there too');
  const gel = entry('Gel', 1), dip = entry('Dip', 2, { status: 'draft' });

  it('says in the sheet where it is still shown, and one tick switches it off there with the same Save; a copy that waits for its text says nothing', async () => {
    const { batches } = open(sheet, { locales: ['en', 'ja'], entries: [gel, inJa(gel), dip, inJa(dip)] });
    const on = await cell('Shown: Gel');
    expect(still()).toEqual([]);
    fireEvent.click(on);
    expect(still()).toEqual(['Still shown in Japanese.']);
    fireEvent.click(tick());
    screen.getByText('Unsaved changes in 2 entries');
    fireEvent.click(on);
    expect([still(), screen.queryByText(/^Unsaved changes/)]).toEqual([[], null]);
    fireEvent.click(on);
    await press('Save');
    await waitFor(() => expect(screen.queryByText(/^Unsaved changes/)).toBe(null));
    expect(still()).toEqual(['Still shown in Japanese.']); // saved, and it still is
    fireEvent.click(tick());
    await press('Save');
    await waitFor(() => expect(still()).toEqual([]));
    expect(batches.flat().map((x) => [x.input.id, x.input.status])).toEqual([['gel', 'draft'], ['gel-ja', 'draft']]);
  });
  const translations = ['en', 'ja', 'fr', 'de'].map((locale) => ({ id: locale === 'en' ? 'x' : `x-${locale}`, locale, status: 'published' })), x = { ...gel, id: 'x', translations };
  const inAll = { entries: translations.slice(0, 3).map(({ id, locale }) => ({ ...x, id, locale })) };
  it.each<[string, string, React.ReactNode, () => Promise<unknown>]>([
    ['the dialog of an entry', 'entries.update', <Records type={prices} />, async () => { await press('More for Gel'); await press('Open all fields'); }],
    ['a page', 'pages.update', <PageEdit id="x" />, async () => fireEvent.click(await screen.findByRole('tab', { name: 'Page details' }))],
    ['an article', 'entries.update', <ArticleEditor id="x" />, async () => screen.findByDisplayValue('Gel')],
  ])('%s says and does the same, with the languages in the order of the website', async (what, save, ui, start) => {
    const { sent } = stage(ui, { settings: { locales: ['en', 'fr', 'ja'] }, types: [{ ...prices, kind: what === 'an article' ? 'article' : undefined }], answers: { 'entries.list': inAll, 'entries.get': x, 'pages.get': { ...x, seo: {}, sections: [] }, 'entries.update': x } });
    await start();
    fireEvent.click(screen.getAllByRole('switch').at(-1)!);
    expect(still()).toEqual(['Still shown in French and Japanese.']); // the website has no German
    fireEvent.click(tick());
    await act(async () => fireEvent.click(screen.getAllByRole('button', { name: 'Save' }).at(-1)!));
    await waitFor(() => expect(sent(save).map((i) => [i.id, i.status])).toEqual([['x', 'draft'], ['x-fr', 'draft'], ['x-ja', 'draft']]));
  });
  it('the dialog of an entry does not say "Saved" when one of the languages stays on, and switches off the others', async () => {
    const { sent } = stage(<Records type={prices} />, { settings: { locales: ['en', 'fr', 'ja'] }, types: [prices], answers: { 'entries.list': inAll, 'entries.update': ({ id }: Entry) => { if (id === 'x-fr') throw new ApiError({ code: 'not_found', message: 'No.' }); return x; } } });
    await press('More for Gel');
    await press('Open all fields');
    fireEvent.click(screen.getAllByRole('switch').at(-1)!);
    fireEvent.click(tick());
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' }).at(-1)!);
    await waitFor(() => expect(document.querySelector('.toast')?.className).toBe('toast bad'));
    expect([document.querySelector('dialog'), document.querySelector('.toast.ok'), sent('entries.update').map((i) => i.id)]).toEqual([null, null, ['x', 'x-fr', 'x-ja']]);
  });
  it.each<[string, string | undefined]>([['with a new title', 'Gel nails'], ['with nothing else changed', undefined]])('an article that is published after all, %s, stays on in every language, and nothing is left to save', async (_, title) => {
    const { sent } = stage(<ArticleEditor id="x" />, { settings: { locales: ['en', 'ja'] }, types: [{ ...prices, kind: 'article' }], answers: { 'entries.get': x, 'entries.update': (i: Partial<Entry>) => ({ ...x, ...i }) } });
    const field = await screen.findByDisplayValue('Gel'), on = () => screen.getByRole<HTMLInputElement>('switch').checked;
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(tick());
    if (title) fireEvent.change(field, { target: { value: title } });
    await press('Publish');
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Publish' }).disabled).toBe(false));
    expect([on(), still(), screen.queryByText('Not saved yet'), screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled, hasUnsaved()]).toEqual([true, [], null, true, false]);
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await act(async () => {});
    expect(sent('entries.update')).toEqual(title ? [{ id: 'x', ifUpdatedAt: 'v1', title }] : []);
  });
});

describe('the blog', () => {
  const article = { id: 'article', name: 'Article', kind: 'article', url: '/blog/{slug}', fields: [{ name: 'categories', label: 'Categories', type: 'ref', to: 'category', many: true }] } as ItemType;
  const category = { id: 'category', name: 'Category', kind: 'category', sort: 'title', fields: [] } as ItemType;
  const post = (title: string, date: string, o: Partial<Entry> = {}) => entry(title, 0, { type: 'article', date, path: `/blog/${title}`, fields: {}, ...o });
  it('has the newest article first, says what is not live, and finds by category', async () => {
    open(() => <Blog />, { types: [article, category], pending: { live: 1, review: 'r', added: [], removed: [], changed: [{ kind: 'entry', id: 'new', title: 'New', type: 'article' }] },
      entries: [post('Old', '2026-01-01', { fields: { categories: ['care'] } }), post('New', '2027-01-01'), post('Idea', '2026-06-01', { status: 'draft' }), entry('Care', 0, { type: 'category' })] });
    const rows = async () => (await screen.findAllByRole('listitem')).map((x) => x.querySelector('b')!.textContent);
    expect(await rows()).toEqual(['New', 'Idea', 'Old']);
    await screen.findByRole('button', { name: 'Change not live yet' });
    expect(screen.getAllByText('New')[0]!.closest('li')!.textContent).toContain('Change not live yet');
    expect(document.querySelector('.side-look b')!.textContent).toBe('New');
    expect(screen.getByText('Old').closest('li')!.textContent).toContain('Care');
    await press(/^Drafts/);
    expect(await rows()).toEqual(['Idea']);
  });
  const parent: TypeField = { name: 'parent', label: 'Parent category', type: 'ref', to: 'category' };
  const nested = { ...category, fields: [parent] };
  const below = (title: string, over?: string, o: Partial<Entry> = {}) => entry(title, 0, { type: 'category', fields: over ? { parent: over } : {}, ...o });
  const choose = async (title: string) => { await press(`More for ${title}`); await press('Open all fields'); return screen.findByRole<HTMLSelectElement>('combobox', { name: 'Parent category' }); };
  const send = () => fireEvent.submit(document.querySelector('#entry-form')!);
  it('shows categories below those that they belong to, and offers as a parent only what does not stand below them', async () => {
    const { sent } = open(sheet, { types: [nested], entries: [below('Openings', 'news'), below('Care'), below('News'), below('Grand openings', 'openings')] });
    await cell('Name: Care');
    expect(names()).toEqual(['Care', 'News', 'Openings', 'Grand openings']);
    const field = await choose('News');
    expect([...field.options].map((x) => x.textContent)).toEqual(['—', 'Care']);
    expect(screen.queryByLabelText('Add to Parent category')).toBe(null);
    fireEvent.change(field, { target: { value: 'care' } });
    send();
    await waitFor(() => expect(sent).toEqual([['entries.update', { id: 'news', ifUpdatedAt: 'v1', fields: { parent: 'care' } }]]));
    await waitFor(() => expect(names()).toEqual(['Care', 'News', 'Openings', 'Grand openings']));
  });
  it('a blog from before gets the field with the first category that is put below another', async () => {
    const { sent } = open(sheet, { types: [{ ...category, entries: 2, usedOn: [] }], entries: [below('News'), below('Openings')] });
    fireEvent.change(await choose('Openings'), { target: { value: 'news' } });
    send();
    await waitFor(() => expect(sent.map(([name, x]) => [name, x.def ?? x.fields])).toEqual([['types.set', { name: 'Category', kind: 'category', sort: 'title', fields: [parent] }], ['entries.update', { parent: 'news' }]]));
  });
  it('a long list of tags has those of the article first, says what is like the typed one, and makes no second one of the same name', async () => {
    const tags = ['Balcony', 'Bơ', 'Bò', 'Compost', 'Light', 'Pests', 'Pots', 'Seeds', 'Soil', 'Spring', 'Watering'];
    const list = { ...category, fields: [{ name: 'tags', label: 'Tags', type: 'ref', to: 'tag', many: true }] } as ItemType;
    const { sent } = open(sheet, { types: [list, { ...category, id: 'tag' }], entries: [below('News', undefined, { fields: { tags: ['watering'] } }), ...tags.map((x) => entry(x, 0, { type: 'tag' }))] });
    await cell('Name: News');
    await press('More for News');
    await press('Open all fields');
    const names = () => [...document.querySelectorAll('.checks label')].map((x) => x.textContent);
    await waitFor(() => expect(names()).toEqual(['Watering', ...tags.slice(0, -1)]));
    const field = screen.getByPlaceholderText<HTMLInputElement>('Add to Tags');
    const type = (value: string) => fireEvent.change(field, { target: { value } });
    type('bo');
    expect(names()).toEqual(['Bơ', 'Bò']);
    type('SPRING');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect([names().slice(0, 3), field.value, sent]).toEqual([['Spring', 'Watering', 'Balcony'], '', []]);
    send();
    await waitFor(() => expect(sent).toEqual([['entries.update', expect.objectContaining({ fields: { tags: ['watering', 'spring'] } })]]));
  });
  it('categories that an older version let stand in a circle are all there', () => {
    const all = [below('A', 'b'), below('B', 'a'), below('C', 'a'), below('D')];
    expect(asTree(all).map((x) => [x.entry.title, x.depth])).toEqual([['A', 0], ['B', 0], ['C', 0], ['D', 0]]);
  });
  it('its categories belong to it in the menu', () => {
    const at = (parts: string[]) => navAt(navGroups(() => true, [article, category, prices]), parts, [article, category, prices])?.item;
    expect([at(['items', 'category'])?.id, at(['items', 'manicure'])?.arg]).toEqual(['blog', 'manicure']);
  });
});
