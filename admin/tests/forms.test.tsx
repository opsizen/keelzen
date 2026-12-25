// What a person typed is not lost: focus of dialogs, the question before a form is left, and what an undo shows.
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '../src/lib/api';
import { changedLines, type Line } from '../src/lib/changes';
import { useUnsaved } from '../src/lib/editing';
import { mayLeave } from '../src/lib/router';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import ArticleEditor from '../src/screens/ArticleEditor';
import Business from '../src/screens/Business';
import Design from '../src/screens/Design';
import Records from '../src/screens/Records';
import Media from '../src/screens/Media';
import Menus from '../src/screens/Menus';
import PageEdit from '../src/screens/PageEdit';
import Pages from '../src/screens/Pages';
import Redirects from '../src/screens/Redirects';
import Settings from '../src/screens/Settings';
import type { ItemType } from '../src/screens/shared';
import { FormModal } from '../src/ui/FormModal';
import { ConfirmProvider, Modal, ToastProvider, useConfirm } from '../src/ui/kit';
import { defaultTokens } from '../../src/core/tokens';
import { mergePatch } from '../../src/core/util';
import { batch } from './stage';

afterEach(cleanup);

/** Like a browser: nothing in a closed dialog takes the focus, and showModal() gives it to the first button or field. */
beforeEach(() => {
  const focus = HTMLElement.prototype.focus;
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement) { if (!this.closest('dialog:not([open])')) focus.call(this); });
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
    this.querySelector<HTMLElement>('button,input,select,textarea')?.focus();
  });
  return () => { vi.restoreAllMocks(); };
});

const service = { id: 'service', name: 'Service', fields: [{ name: 'note', label: 'Note', type: 'text' }, { name: 'photo', label: 'Photo', type: 'image' }] } as ItemType;
const article = { id: 'article', name: 'Article', kind: 'article', url: '/blog/{slug}', fields: [{ name: 'summary', label: 'Summary', type: 'text' }] } as ItemType;
const tokens = defaultTokens('luxe');

/** A site with one record of each kind. `before(name)` runs when a command arrives, before it is carried out. */
function open(ui: React.ReactNode, before: (name: string, db: any) => unknown = () => {}, settings: object = {}) {
  const calls: [string, any][] = [];
  let stamp = 1;
  const db = {
    version: 'v1',
    settings: { name: 'Demo', tagline: { en: 'Nails', vi: 'Salon' }, locales: ['en', 'vi'], defaultLocale: 'en', currency: 'USD', timezone: 'UTC', seo: {}, ...settings } as any,
    page: { id: 'about', locale: 'en', slug: 'about', title: 'About', status: 'published', path: null, group: 'about', seo: { title: 'SEO about' }, sections: ['a', 'b'], translations: [], sectionOutlines: [], updatedAt: 'v1' } as any,
    entry: { id: 'cut', type: 'service', locale: 'en', group: 'cut', slug: 'cut', title: 'Cut', status: 'published', order: 0, path: null, date: '2027-01-31T08:00:00Z', fields: { note: 'Short' }, updatedAt: 'v1' } as any,
    menus: [{ name: 'main', locale: 'en', items: [{ label: 'Home', href: '/' }] }] as any[],
    html: '<section data-kz-section="a"><h1>Title</h1><p>Text</p></section>',
  };
  const run = (name: string, input: any): any => {
    switch (name) {
      case 'pages.get': return db.page;
      case 'pages.list': return { pages: [db.page] };
      case 'pages.update': {
        if (input.ifUpdatedAt !== db.page.updatedAt) throw new ApiError({ code: 'page_changed', message: 'Page changed.' });
        const { ifUpdatedAt: _known, seo, ...rest } = input;
        return (db.page = { ...db.page, ...rest, seo: { ...db.page.seo, ...seo }, updatedAt: `v${++stamp}` });
      }
      case 'site.get': return { slug: 'demo', settings: db.settings, version: db.version, domains: [], published: 1 };
      case 'site.update': db.settings = mergePatch(db.settings, input.patch); show(); return { version: db.version };
      case 'types.list': return { types: [service, article] };
      case 'entries.list': return { entries: [db.entry] };
      case 'entries.get': return db.entry;
      case 'entries.update': case 'entries.create': return (db.entry = { ...db.entry, ...input, fields: { ...db.entry.fields, ...input.fields } });
      case 'menus.list': return { menus: db.menus };
      case 'menus.set': db.menus = [...db.menus.filter((m) => m.name !== input.name || m.locale !== input.locale), input]; return input;
      case 'media.list': return { total: 1, media: [{ path: 'a.png', mime: 'image/png', size: 1, alt: 'A room', sha: 'a'.repeat(64), createdAt: '2027-01-31T00:00:00Z', src: '/media/a.png' }] };
      case 'redirects.list': return { redirects: [] };
      case 'tokens.get': return { tokens, contrast: [] };
      case 'sections.get': return { id: 'a', html: db.html, version: db.html };
      case 'sections.patch': db.html = db.html.replace('Title', input.ops[0].text); return {};
      case 'validate': return { ok: true, errors: [], warnings: [], checked: { routes: 1, sections: 1 } };
      case 'publish.pending': return { live: 1, added: [], changed: [], removed: [], review: '1-a' };
      case 'history.list': return { live: null, snapshots: [] };
      case 'revisions.list': return { revisions: [] };
      default: return { presets: [], fonts: [], components: [] };
    }
  };
  const call = async (name: string, input: any = {}): Promise<any> => { calls.push([name, input]); await before(name, db); return name === 'batch' ? batch(call, input) : structuredClone(run(name, input)); };
  const session = makeSession({ id: 't', name: 'n', scopes: ['admin'], site: 'demo' }, ['pages.create', 'pages.update', 'site.update', 'entries.create', 'entries.update', 'menus.set', 'media.update', 'redirects.set', 'tokens.update', 'sections.update', 'sections.patch', 'publish'].map((name) => ({ name, title: '', scope: 'content' as const, write: true })), () => {});
  let locale = 'en';
  const tree = () => {
    const site: SiteState = { slug: 'demo', info: { slug: 'demo', settings: structuredClone(db.settings), version: db.version, domains: [], published: 1 }, types: [service, article], error: undefined, reload: () => { void Promise.resolve().then(() => show()); }, renew: async () => {}, epoch: 0, locale, setLocale: () => {}, call };
    return <ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}>{ui}</SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>;
  };
  const view = render(tree());
  const show = () => { if (view.container.isConnected) act(() => view.rerender(tree())); };
  return { db, sent: (name: string) => calls.filter(([n]) => n === name).map(([, input]) => input), language: (l: string) => { locale = l; show(); } };
}
const type = async (was: string, now: string) => fireEvent.change(await screen.findByDisplayValue(was), { target: { value: now } });
const tab = async (name: string) => fireEvent.click(await screen.findByRole('tab', { name }));
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));
const question = () => screen.findByText('Leave without saving? Your changes will be lost.');
const answer = async (name: string) => { fireEvent.click(screen.getAllByRole('button', { name }).at(-1)!); await waitFor(() => expect(screen.queryByText(/Leave without saving/)).toBe(null)); };
const openCut = async () => { await press('More for Cut'); await press('Open all fields'); };
const dialogField = (label: string | RegExp) => within(document.querySelector<HTMLElement>('dialog')!).getByLabelText(label) as HTMLInputElement;
const newEntry = async () => { await press('New entry'); fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Typed' } }); };

describe('focus of a dialog', () => {
  it('New page: the title', async () => {
    open(<Pages />);
    await press('New page');
    expect(document.activeElement).toBe(screen.getByLabelText('Title'));
  });
  it('a question: the button that says yes', () => {
    const Ask = () => { const confirm = useConfirm(); return <button type="button" onClick={() => void confirm('Really?', { ok: 'Yes' })}>Ask</button>; };
    render(<ConfirmProvider><Ask /></ConfirmProvider>);
    fireEvent.click(screen.getByText('Ask'));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Yes' }));
  });
  it('a question whose yes loses something: Cancel, so that Enter loses nothing', async () => {
    const answers: boolean[] = [];
    const Ask = () => { const confirm = useConfirm(); return <button type="button" onClick={async () => { answers.push(await confirm('Delete it?', { danger: true, ok: 'Delete' })); }}>Ask</button>; };
    render(<ConfirmProvider><Ask /></ConfirmProvider>);
    fireEvent.click(screen.getByText('Ask'));
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel);
    await waitFor(() => expect(answers).toEqual([false]));
  });
  it('a question before typed text is lost: Cancel', async () => {
    open(<Design />);
    fireEvent.change(await screen.findByLabelText('Text: color code'), { target: { value: '#222222' } });
    const left = mayLeave();
    await question();
    expect(document.activeElement).toBe(screen.getAllByRole('button', { name: 'Cancel' }).at(-1));
    await answer('Cancel');
    expect(await left).toBe(false);
  });
  it('without such an element: the first button', () => {
    render(<Modal title="Info" onClose={() => {}} footer={<button type="button">OK</button>}>Text</Modal>);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
  });
});

describe('leaving a form with typed text asks first', () => {
  const change = (was: string, now = 'Typed') => async () => { await type(was, now); return now; };
  it.each<[string, React.ReactNode, () => Promise<string>]>([
    ['page settings', <PageEdit id="about" />, async () => { await tab('Page details'); return change('About')(); }],
    ['the SEO fields of a page', <PageEdit id="about" />, async () => { await tab('Page details'); return change('SEO about')(); }],
    ['a text of a section', <PageEdit id="about" section="a" />, change('Text')],
    ['site settings', <Settings />, change('Demo')],
    ['a new entry', <Records type={service} />, async () => { await newEntry(); return 'Typed'; }],
    ['an entry', <Records type={service} />, async () => { await openCut(); fireEvent.change(dialogField('Note'), { target: { value: 'Typed' } }); return 'Typed'; }],
    ['a new page', <Pages />, async () => { await press('New page'); fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Typed' } }); return 'Typed'; }],
    ['a menu', <Menus />, change('Home')],
    ['the description of a picture', <Media />, async () => { await press('a.png'); return change('A room')(); }],
    ['a new redirect', <Redirects />, async () => { fireEvent.change(await screen.findByPlaceholderText('/old-prices.html'), { target: { value: '/typed' } }); return '/typed'; }],
    ['the design', <Design />, async () => { fireEvent.change(await screen.findByLabelText('Text: color code'), { target: { value: '#222222' } }); return '#222222'; }],
  ])('%s', async (_name, ui, fill) => {
    open(ui);
    await screen.findAllByRole('heading');
    expect(await mayLeave()).toBe(true);
    const text = await fill();
    let left = mayLeave();
    await question();
    await answer('Cancel');
    expect(await left).toBe(false);
    expect(screen.getAllByDisplayValue(text).length).toBeGreaterThan(0);
    left = mayLeave();
    await question();
    await answer('Leave');
    expect(await left).toBe(true);
  });

  const form = () => document.querySelector('#entry-form')!;
  const dialogOf = (el: Element) => el.closest('dialog')!;
  it.each<[string, () => void]>([
    ['Cancel', () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
    ['the ×', () => fireEvent.click(screen.getByRole('button', { name: 'Close' }))],
    ['Esc', () => fireEvent(dialogOf(form()), new Event('cancel', { cancelable: true }))],
    // The browser does not let a page stop the second Esc in a row.
    ['a second Esc', () => { act(() => dialogOf(form()).close()); }],
  ])('a dialog, with %s', async (_name, close) => {
    open(<Records type={service} />);
    await newEntry();
    close();
    await question();
    await answer('Cancel');
    expect(dialogOf(form()).open).toBe(true);
    expect(screen.getByDisplayValue('Typed')).toBeTruthy();
    close();
    await question();
    await answer('Leave');
    expect(form()).toBe(null);
  });
  it('a dialog without typed text closes at once', async () => {
    open(<Records type={service} />);
    await press('New entry');
    fireEvent(dialogOf(form()), new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(form()).toBe(null));
  });
  it('a dialog over a page with typed text: the page still asks after the dialog was left', async () => {
    const Page = () => { const [dialog, setDialog] = useState(true); useUnsaved(true); return dialog ? <FormModal dirty title="Link" onClose={() => setDialog(false)}>…</FormModal> : <p>The page</p>; };
    render(<ConfirmProvider><Page /></ConfirmProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await question();
    await answer('Leave');
    await screen.findByText('The page');
    const left = mayLeave();
    await question();
    await answer('Cancel');
    expect(await left).toBe(false);
  });
  it('Esc in the picture chooser closes the chooser and not the entry behind it', async () => {
    open(<Records type={service} />);
    await newEntry();
    await press('Choose picture: Photo');
    fireEvent(dialogOf(await screen.findByRole('button', { name: 'a.png' })), new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'a.png' })).toBe(null));
    expect(screen.getByDisplayValue('Typed')).toBeTruthy();
    expect(screen.queryByText(/Leave without saving/)).toBe(null);
  });
  it.each<[string, React.ReactNode, string]>([['page settings', <PageEdit id="about" />, 'About'], ['site settings', <Settings />, 'Demo']])('%s: not after it was saved', async (_name, ui, was) => {
    open(ui);
    if (was === 'About') await tab('Page details');
    await type(was, 'Typed %s');
    fireEvent.submit(document.querySelector('form')!);
    await screen.findByText(/^Saved/);
    await waitFor(async () => expect(screen.queryByText(/Unsaved changes|not saved/)).toBe(null));
    expect(await mayLeave()).toBe(true);
    expect(screen.getByDisplayValue('Typed %s')).toBeTruthy();
  });
});

describe('typed text stays', () => {
  const down = async () => { await tab('Sections'); fireEvent.click((await screen.findAllByRole('button', { name: /^More for/ }))[0]!); await press('Move down'); };
  it('when a section of the page is moved, and is saved afterwards without a question', async () => {
    const { db } = open(<PageEdit id="about" />);
    await tab('Page details');
    await type('About', 'My title');
    await type('SEO about', 'My SEO title');
    await down();
    await waitFor(() => expect(db.page.sections).toEqual(['b', 'a']));
    await waitFor(() => expect(document.querySelector('.secs li')!.getAttribute('data-id')).toBe('b'));
    await tab('Page details');
    expect(screen.getByDisplayValue('My title')).toBeTruthy();
    expect(screen.getByDisplayValue('My SEO title')).toBeTruthy();
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(db.page).toMatchObject({ title: 'My title', seo: { title: 'My SEO title' }, sections: ['b', 'a'] }));
  });
  it('when a section is moved after somebody else saved the page: their other texts appear, and the same text is not replaced unasked', async () => {
    let kim = false;
    const { db } = open(<PageEdit id="about" />, (name, x) => { if (name === 'pages.update' && !kim) { kim = true; x.page = { ...x.page, title: 'By Kim', navTitle: 'Kim', updatedAt: 'kim' }; } });
    await tab('Page details');
    await type('About', 'Mine');
    await down();
    await tab('Page details');
    await screen.findByDisplayValue('Kim');
    expect(screen.getByDisplayValue('Mine')).toBeTruthy();
    fireEvent.submit(document.querySelector('form')!);
    await screen.findByText(/Somebody else changed this page/);
    expect(db.page.title).toBe('By Kim');
    await press('Overwrite');
    await waitFor(() => expect(db.page.title).toBe('Mine'));
  });
  it.each<[string, React.ReactNode, string, string]>([['a page', <PageEdit id="about" />, 'About', 'pages.update'], ['the site settings', <Settings />, 'Demo', 'site.update']])('while %s is being saved', async (_name, ui, was, command) => {
    let go = () => {};
    const { sent } = open(ui, (name) => (name === command ? new Promise<void>((r) => { go = r; }) : undefined));
    if (was === 'About') await tab('Page details');
    await type(was, 'Sent');
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(sent(command)).toHaveLength(1));
    await type('Sent', 'Typed on');
    go();
    await screen.findByText(/^Saved/);
    expect(screen.getByDisplayValue('Typed on')).toBeTruthy();
    const left = mayLeave();
    await question();
    await answer('Leave');
    expect(await left).toBe(true);
  });
  it('while a section is being saved', async () => {
    let go = () => {};
    const { db } = open(<PageEdit id="about" section="a" />, (name) => (name === 'sections.patch' ? new Promise<void>((r) => { go = r; }) : undefined));
    await type('Title', 'Sent');
    await press(/^Save/);
    await type('Text', 'Typed on');
    go();
    await waitFor(() => expect(db.html).toContain('<h1>Sent</h1>'));
    await screen.findByText('1 change is not saved');
    expect(screen.getByDisplayValue('Sent')).toBeTruthy();
    expect(screen.getByDisplayValue('Typed on')).toBeTruthy();
  });
  it('in a menu when another one or another language is opened', async () => {
    const { db, language } = open(<Menus />);
    await type('Home', 'Start');
    fireEvent.click(screen.getByRole('tab', { name: /^At the foot/ }));
    expect(screen.queryByDisplayValue('Start')).toBe(null);
    language('vi');
    language('en');
    fireEvent.click(screen.getByRole('tab', { name: 'At the top Unsaved changes' }));
    expect(screen.getByDisplayValue('Start')).toBeTruthy();
    await press('Save');
    await waitFor(() => expect(db.menus[0].items).toEqual([{ label: 'Start', href: '/' }]));
    await screen.findByRole('tab', { name: 'At the top' });
    expect(await mayLeave()).toBe(true);
  });
  it('in the tagline when another language is opened, and each language keeps its own', async () => {
    const { db, language } = open(<Settings />);
    await type('Nails', 'Nails and more');
    language('vi');
    await screen.findByDisplayValue('Salon');
    language('en');
    expect(screen.getByDisplayValue('Nails and more')).toBeTruthy();
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(db.settings.tagline).toEqual({ en: 'Nails and more', vi: 'Salon' }));
  });
});

describe('settings that somebody else saved meanwhile', () => {
  const clash = (more: object = {}) => new ApiError({ code: 'settings_changed', message: 'The settings were saved again.', field: 'ifVersion', data: { by: 'ann (t1)', at: '2027-01-31T08:00:00Z' }, ...more });
  /** A server that compares the version. Ann saves when the first save arrives. */
  const withAnn = (ui: React.ReactNode, theirs: object, { error = clash(), before = {} }: { error?: ApiError; before?: object } = {}) => {
    let ann = false;
    const known: unknown[] = [];
    const site = open(ui, (name, db) => {
      if (name !== 'site.update') return;
      if (!ann) { ann = true; db.settings = { ...db.settings, ...theirs }; db.version = 'v2'; }
      known.push(site.sent('site.update').at(-1).ifVersion);
      if (known.at(-1) !== db.version) throw error;
      db.version = `v${Number(db.version.slice(1)) + 1}`;
    }, before);
    return { ...site, known };
  };
  it.each<[string, React.ReactNode, string, string, (s: any) => unknown]>([
    ['the settings', <Settings />, 'Demo', 'Mine', (s) => s.name],
  ])('%s: the question says who and when; Cancel saves nothing and keeps the text, Overwrite saves', async (_name, ui, was, mine, read) => {
    const { db, known } = withAnn(ui, { name: 'By Ann', seo: { titleTemplate: 'By Ann' } });
    await type(was, mine);
    fireEvent.submit(document.querySelector('form')!);
    const asked = await screen.findByText(/changed the settings on .*2027.*, after you opened them/);
    expect(asked.textContent).toMatch(/^ann /);
    expect(document.activeElement).toBe(screen.getAllByRole('button', { name: 'Cancel' }).at(-1));
    fireEvent.click(document.activeElement!);
    await waitFor(() => expect(screen.queryByText(/changed the settings on/)).toBe(null));
    expect(read(db.settings)).toBe('By Ann');
    expect(screen.getByDisplayValue(mine)).toBeTruthy();
    expect(screen.queryByText('Saved')).toBe(null);

    fireEvent.submit(document.querySelector('form')!);
    await screen.findByText(/changed the settings on/);
    await press('Overwrite');
    await screen.findByText('Saved');
    expect(read(db.settings)).toBe(mine);
    expect(known).toEqual(['v1', 'v1', 'v2']);
  });
  it('without a name in the answer it says somebody else', async () => {
    withAnn(<Settings />, { name: 'By Ann' }, { error: clash({ data: undefined }) });
    await type('Demo', 'Mine');
    fireEvent.submit(document.querySelector('form')!);
    await screen.findByText(/^Somebody else changed the settings/);
  });
  const hours = (...closes: string[]) => closes.map((x, i) => ({ days: [['Mo', 'Tu'][i]], opens: '09:00', closes: x }));
  const save = () => fireEvent.keyDown(window, { key: 's', ctrlKey: true });
  const at = (street: string, more: object = {}) => ({ business: { address: { street, ...more }, hours: hours('locality' in more ? '18:00' : '17:00') } });
  it.each<[string, React.ReactNode, [was: string, now: string], object, object, shows: string[]]>([
    ['another setting', <Settings />, ['Demo', 'Mine'], { timezone: 'Europe/Oslo' }, { name: 'Mine', timezone: 'Europe/Oslo' }, ['Mine', 'Europe/Oslo']],
    ['the same text in another language', <Settings />, ['Nails', 'Mine'], { tagline: { en: 'Nails', vi: 'By Ann' } }, { tagline: { en: 'Mine', vi: 'By Ann' } }, ['Mine']],
    ['the same field to the same text', <Settings />, ['Demo', 'Both'], { name: 'Both' }, { name: 'Both' }, ['Both']],
    ['the town and the hours, and not the street', <Business />, ['Old Street', 'Mine'], at('Old Street', { locality: 'By Ann' }), at('Mine', { locality: 'By Ann' }), ['Mine', 'By Ann']],
  ])('nobody is asked when they changed %s: both are stored, and shown', async (_what, ui, [was, mine], theirs, both, shows) => {
    const { db, known } = withAnn(ui, theirs, { before: at('Old Street') });
    await type(was, mine);
    save();
    await screen.findByText(/^Saved/, { selector: '.toast .grow' });
    expect([known, screen.queryByText(/changed the settings/)]).toEqual([['v1', 'v2'], null]);
    expect(db.settings).toMatchObject(both);
    for (const x of shows) await screen.findByDisplayValue(x);
  });
  it('the week is one field: another day of theirs would be lost', async () => {
    const { db } = withAnn(<Business />, { business: { hours: hours('17:00', '18:00') } }, { before: { business: { hours: hours('17:00', '17:00') } } });
    fireEvent.change(await screen.findByLabelText('Monday: closes'), { target: { value: '16:00' } });
    save();
    await screen.findByText(/^ann \(t1\) changed the settings/);
    await press('Cancel');
    expect(db.settings.business.hours).toEqual(hours('17:00', '18:00'));
  });
});

describe('the date', () => {
  it('of an article is set in its editor', async () => {
    const { sent } = open(<ArticleEditor id="cut" />, (_name, db) => { db.entry.type = 'article'; });
    fireEvent.change(await screen.findByLabelText(/^Date/), { target: { value: '2027-03-04' } });
    await press('Save');
    await screen.findByText('Saved', { selector: '.toast .grow' });
    expect(sent('entries.update')).toEqual([{ id: 'cut', ifUpdatedAt: 'v1', date: '2027-03-04' }]);
  });
  it('of any other entry is set in its form; a stored time stays when the day does', async () => {
    const { sent } = open(<Records type={service} />);
    const save = async (n: number) => { fireEvent.submit(document.querySelector('#entry-form')!); await waitFor(() => expect(sent('entries.update')).toHaveLength(n)); await waitFor(() => expect(document.querySelector('#entry-form')).toBe(null)); };
    await openCut();
    expect(dialogField(/^Date/).value).toBe('2027-01-31');
    fireEvent.change(dialogField('Note'), { target: { value: 'Long' } });
    await save(1);
    expect(sent('entries.update')[0]).toEqual({ id: 'cut', ifUpdatedAt: 'v1', fields: { note: 'Long' } });
    await openCut();
    fireEvent.change(dialogField(/^Date/), { target: { value: '2027-03-04' } });
    await save(2);
    expect(sent('entries.update')[1].date).toBe('2027-03-04');
    await waitFor(async () => { await openCut(); expect(dialogField(/^Date/).value).toBe('2027-03-04'); });
    fireEvent.change(dialogField(/^Date/), { target: { value: '' } });
    await save(3);
    expect(sent('entries.update')[2].date).toBe(null);
  });
});

describe('the lines of a change', () => {
  const lines = (list: Line[] | null) => list?.map((l) => [l.kind, l.text]);
  const of = (before: string | null, after: string | null) => {
    const r = changedLines(before, after);
    return [lines(r.before), lines(r.after)];
  };
  const html = (heading: string, link = '/book') => `<section data-kz-section="a" class="kz-section">\n  <h2>${heading}</h2>\n  <p>Open <strong>every</strong> day.</p>\n  <a class="kz-btn" href="${link}">Book</a>\n  <img src="/media/a.jpg" alt="A room">\n</section>`;
  it('of a section are its changed texts, whole and without tags', () => {
    expect(of(html('Our <em>best</em>, for you &amp; me'), html('Our <em>new</em> one'))).toEqual([[['heading', 'Our best, for you & me']], [['heading', 'Our new one']]]);
    expect(of(html('A'), html('A', '/visit'))).toEqual([[['href', '/book']], [['href', '/visit']]]);
    expect(of(html('A'), html('A').replace('  <img', '  <p>One<br>two</p>\n  <img'))).toEqual([[], [['paragraph', 'One two']]]);
    expect(of(html('A'), html('A').replace('kz-section"', 'kz-section kz-wide"'))).toEqual([[], []]);
    expect(of(null, '<section><h2>New</h2></section>')).toEqual([undefined, [['heading', 'New']]]);
  });
  it('of a rich text are those of all its parts', () => {
    expect(of('<p>One</p><h2>Two</h2><p>Three</p>', '<p>One</p><h2>Zwei</h2><p>Three</p>')).toEqual([[['heading', 'Two']], [['heading', 'Zwei']]]);
  });
  it('show both orders when only the order changed', () => {
    expect(of('<section><p>1</p><p>2</p><p>3</p></section>', '<section><p>2</p><p>1</p><p>3</p></section>')).toEqual([[['paragraph', '1'], ['paragraph', '2']], [['paragraph', '2'], ['paragraph', '1']]]);
  });
});
