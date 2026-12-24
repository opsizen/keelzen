// The lists of a site: their order, the sheet with its cells, and the articles of a blog.
import { Fragment } from 'react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { api } from '../src/lib/api';
import { LiveProvider } from '../src/lib/live';
import { navAt, navGroups } from '../src/lib/nav';
import { inOrder, place } from '../src/lib/records';
import { makeSession, SessionCtx, SiteCtx, SiteProvider, useSite, type SiteState } from '../src/lib/session';
import Blog from '../src/screens/Blog';
import Records, { columns, pageOfList } from '../src/screens/Records';
import type { Entry, ItemType, ShownOn, TypeField } from '../src/screens/shared';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';
import { widths } from './stage';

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
function open(ui: (types: ItemType[]) => React.ReactNode, o: { entries: Entry[]; types?: ItemType[]; refuses?: string[]; locales?: string[]; locale?: string; pending?: any; revisions?: any[] } ) {
  const types = o.types ?? [prices];
  let entries = o.entries;
  const batches: any[][] = [];
  const one = (name: string, input: any): any => {
    if (o.refuses?.includes(input.id)) { o.refuses = o.refuses.filter((x) => x !== input.id); entries = entries.map((e) => (e.id === input.id ? { ...e, updatedAt: 'v2', fields: { price: 44 } } : e)); return { ok: false, error: { code: 'entry_changed', message: 'no' } }; }
    if (name === 'entries.create') entries = [...entries, { ...entry(input.title), ...input, id: `new-${entries.length}` }];
    else entries = entries.map((e) => (e.id === input.id ? { ...e, ...input, fields: { ...e.fields, ...input.fields }, updatedAt: 'v3' } : e));
    return { ok: true, data: {} };
  };
  const call = async (name: string, input: any = {}): Promise<any> => {
    switch (name) {
      case 'entries.list': { const all = entries.filter((e) => e.type === input.type); const page = all.slice(input.offset, input.offset + 1000); return { entries: page, total: all.length, next: all.length > input.offset + 1000 ? input.offset + 1000 : null }; }
      case 'batch': batches.push(input.ops); return { results: input.ops.map((x: any) => one(x.cmd, x.input)) };
      case 'publish.pending': return o.pending ?? { live: 1, added: [], changed: [], removed: [], review: 'r' };
      case 'history.list': return { snapshots: [{ id: 1, createdAt: '2027-01-01T00:00:00Z', actor: 'Sam', message: '', published: true }] };
      default: return { revisions: o.revisions ?? [], entries: [], errors: [], warnings: [] };
    }
  };
  const settings = { name: 'Demo', locales: o.locales ?? ['en'], defaultLocale: 'en', currency: 'USD', timezone: 'UTC' };
  const site: SiteState = { slug: 'demo', info: { slug: 'demo', settings, domains: ['demo.example'], published: 1 }, types, error: undefined, reload: () => {}, renew: async () => {}, epoch: 0, locale: o.locale ?? 'en', setLocale: () => {}, call: call as SiteState['call'] };
  const commands = ['entries.create', 'entries.update', 'entries.delete', 'publish.pending', 'history.list', 'revisions.list'].map((name) => ({ name, title: '', scope: 'content' as const, write: true }));
  render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={makeSession({ id: 't', name: 'n', scopes: ['content'], site: 'demo' }, commands, () => {})}><SiteCtx.Provider value={site}><LiveProvider>{ui(types)}</LiveProvider></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
  return { batches, now: () => entries };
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
  it('the page beside it is the one that visitors get with the next publish, without what is switched off; a draft shows itself', async () => {
    (window as any).happyDOM.settings.disableIframePageLoading = true;
    const on = { kind: 'page' as const, id: 'prices', title: 'Prices', locale: 'en', path: '/prices' }, width = widths(390);
    onTestFinished(width.undo);
    const src = async () => { await cell('Price: Gel'); width.to(390); return document.querySelector('iframe')!.getAttribute('src'); };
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
  it('its categories belong to it in the menu', () => {
    const at = (parts: string[]) => navAt(navGroups(() => true, [article, category, prices]), parts, [article, category, prices])?.item;
    expect([at(['items', 'category'])?.id, at(['items', 'manicure'])?.arg]).toEqual(['blog', 'manicure']);
  });
});
