// Section and page editor against a server where somebody else saves in the same moment.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { applyOps } from '../../src/core/html/ops';
import { ApiError } from '../src/lib/api';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import PageEdit from '../src/screens/PageEdit';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';
import { batch } from './stage';

vi.mock('../src/ui/CodeEditor', () => ({ default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <textarea aria-label="code" value={value} onChange={(e) => onChange(e.target.value)} /> }));

afterEach(cleanup);

const section = (h: string, p: string) => `<section data-kz-section="s"><h1>${h}</h1><p>${p}</p></section>`;
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));
const cancel = () => fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' }).at(-1)!);

/** A server with one page and one section that checks versions like Keelzen does. `before(n)` runs when the n-th save arrives. */
function open(ui: React.ReactNode, before: (n: number) => void = () => {}) {
  const db = { html: section('Title', 'Text'), page: { title: 'About', sections: ['s', 'b'] }, stamp: 1 };
  let n = 0;
  const pageNow = () => ({ id: 'about', locale: 'en', slug: 'about', status: 'published', path: null, group: 'about', seo: {}, translations: [], sectionOutlines: [], ...db.page, updatedAt: `v${db.stamp}` });
  const call = async (name: string, input: any): Promise<any> => {
    if (name === 'sections.get') return { id: 's', html: db.html, version: db.html };
    if (name === 'pages.get') return pageNow();
    if (name === 'pages.list') return { pages: [] };
    if (name === 'batch') return batch(call, input);
    if (!/^(sections\.(update|patch)|pages\.update)$/.test(name)) return { entries: [], types: [], errors: [], warnings: [], revisions: [] };
    before(++n);
    if (name === 'pages.update') {
      if (input.ifUpdatedAt !== `v${db.stamp}`) throw new ApiError({ code: 'page_changed', message: 'Page changed.' });
      db.page = { title: input.title ?? db.page.title, sections: input.sections ?? db.page.sections };
      db.stamp++;
      return { id: 'about', title: db.page.title }; // like the server: without the new updatedAt
    }
    if (input.ifVersion !== db.html) throw new ApiError({ code: 'section_changed', message: 'Section changed.' });
    db.html = name === 'sections.update' ? input.html : applyOps(db.html, input.ops, 's');
    return { id: 's' };
  };
  const settings = { name: 'Demo', locales: ['en'], defaultLocale: 'en', currency: 'USD', timezone: 'UTC' };
  const site: SiteState = { slug: 'demo', info: { slug: 'demo', settings, domains: [], published: 1 }, types: [], error: undefined, reload: () => {}, renew: async () => {}, epoch: 0, locale: 'en', setLocale: () => {}, call };
  const session = makeSession({ id: 't', name: 'n', scopes: ['content'], site: 'demo' }, ['sections.update', 'sections.patch', 'pages.update'].map((name) => ({ name, title: '', scope: 'content' as const, write: true })), () => {});
  render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}>{ui}</SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
  return db;
}
const details = async () => fireEvent.click(await screen.findByRole('tab', { name: 'Page details' }));
const type = async (was: string, now: string) => fireEvent.change(await screen.findByDisplayValue(was), { target: { value: now } });

describe('section editor', () => {
  const editor = <PageEdit id="about" section="s" />;

  it('keeps the same text that somebody saved in that moment, until the person decides', async () => {
    const db = open(editor, (n) => { if (n === 1) db.html = section('By Kim', 'Text'); });
    await type('Title', 'Mine');
    await press(/^Save/);
    await screen.findByText(/Somebody else changed the same texts/);
    cancel();
    await screen.findByDisplayValue('Mine');
    expect(db.html).toBe(section('By Kim', 'Text'));
    await press(/^Save/);
    await screen.findByText(/Somebody else changed the same texts/);
    await press('Load');
    await screen.findByDisplayValue('By Kim');
    await type('By Kim', 'Agreed');
    await press(/^Save/);
    await waitFor(() => expect(db.html).toBe(section('Agreed', 'Text')));
  });

  it('shows after Discard what is stored now, also when it was taken back meanwhile', async () => {
    const db = open(editor, () => {});
    await type('Title', 'Mine');
    db.html = section('Before', 'Text');
    await press('Discard');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Discard' }));
    await screen.findByDisplayValue('Before');
  });

  it('puts an edit into the version of somebody who changed another text, each time one arrives', async () => {
    const db = open(editor, (n) => { if (n <= 2) db.html = section('Title', `Kim ${n}`); });
    await type('Title', 'Mine');
    await press(/^Save/);
    await waitFor(() => expect(db.html).toBe(section('Mine', 'Kim 2')));
    await screen.findByDisplayValue('Kim 2');
  });

  it('asks before the HTML replaces a newer version, again for each newer one', async () => {
    const db = open(editor, (n) => { if (n <= 2) db.html = section(`Kim ${n}`, 'Text'); });
    fireEvent.click(await screen.findByRole('tab', { name: 'HTML' }));
    fireEvent.change(await screen.findByLabelText('code'), { target: { value: section('Mine', 'Text') } });
    await press(/^Save/);
    await screen.findByText(/Overwrite their version/);
    expect(db.html).toBe(section('Kim 1', 'Text'));
    await press('Overwrite');
    await waitFor(() => expect(db.html).toBe(section('Kim 2', 'Text')));
    await screen.findByText(/Overwrite their version/);
    await press('Overwrite');
    await waitFor(() => expect(db.html).toBe(section('Mine', 'Text')));
  });
});

describe('page editor', () => {
  const editor = <PageEdit id="about" />;
  const kim = (db: ReturnType<typeof open>, patch: Partial<ReturnType<typeof open>['page']>) => { db.page = { ...db.page, ...patch }; db.stamp++; };

  it('asks before it replaces the title that somebody saved meanwhile', async () => {
    const db = open(editor, (n) => { if (n === 1) kim(db, { title: 'By Kim' }); });
    await details();
    await type('About', 'Mine');
    fireEvent.submit(document.querySelector('form')!);
    await screen.findByText(/Somebody else changed this page/);
    cancel();
    await screen.findByDisplayValue('Mine');
    expect(db.page.title).toBe('By Kim');
    fireEvent.submit(document.querySelector('form')!);
    await screen.findByText(/Somebody else changed this page/);
    await press('Overwrite');
    await waitFor(() => expect(db.page.title).toBe('Mine'));
  });

  it('moving a section never drops one that somebody added meanwhile, and shows it', async () => {
    const db = open(editor, (n) => { if (n === 1) kim(db, { sections: ['s', 'b', 'new'] }); });
    fireEvent.click(await screen.findByRole('tab', { name: 'Sections' }));
    const down = async () => { fireEvent.click((await screen.findAllByRole('button', { name: /^More for/ }))[0]!); fireEvent.click(await screen.findByRole('button', { name: 'Move down' })); };
    await down();
    await waitFor(() => expect(document.querySelector('[data-id=new]')).toBeTruthy());
    expect(db.page.sections).toEqual(['s', 'b', 'new']);
    await down();
    await waitFor(() => expect(db.page.sections).toEqual(['b', 's', 'new']));
  });

  it('stores an order from the keyboard before what is saved right after it, without a question, and also when somebody leaves at once', async () => {
    const db = open(editor);
    await details();
    await type('About', 'Mine');
    const move = async (key: string) => { fireEvent.click(await screen.findByRole('tab', { name: 'Sections' })); fireEvent.keyDown((await screen.findAllByRole('button', { name: /^Move “/ }))[0]!, { key }); };
    await move('ArrowDown');
    await press(/^Save/);
    await waitFor(() => expect(db.page).toEqual({ title: 'Mine', sections: ['b', 's'] }));
    await waitFor(() => expect(screen.queryByText(/not saved/)).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
    await move('ArrowDown');
    cleanup();
    await waitFor(() => expect(db.page.sections).toEqual(['s', 'b']));
  });
});
