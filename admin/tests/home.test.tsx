// Home, and the requests of visitors.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '../src/lib/api';
import { LiveProvider, useLive } from '../src/lib/live';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import { Home } from '../src/screens/Home';
import Business from '../src/screens/Business';
import Forms from '../src/screens/Forms';
import Requests from '../src/screens/Requests';
import type { ItemType } from '../src/screens/shared';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';
import { widths } from './stage';

afterEach(() => { cleanup(); vi.useRealTimers(); });
const LIVE = '2027-01-01T00:00:00Z';
const lead = (id: string, name: string, status = 'new') => ({ id, form: 'booking', fields: { name, phone: '(555) 555-0100', service: 'Gel Manicure', date: '2027-01-09', time: '10:30', message: 'A soft pink?' }, locale: 'en', page: '/book', source: {}, createdAt: LIVE, status, notes: '' });

function open(ui: React.ReactNode, o: { leads?: any[]; pending?: any; published?: boolean; answer?: (name: string, input: any) => any; scopes?: any[]; mail?: boolean; settings?: Record<string, unknown>; types?: ItemType[] } = {}) {
  const calls: [string, any][] = [];
  let leads = o.leads ?? [];
  const call = async (name: string, input: any = {}): Promise<any> => {
    calls.push([name, input]);
    const own = await o.answer?.(name, input);
    if (own !== undefined) return own;
    switch (name) {
      case 'leads.list': { const all = leads.filter((l) => (input.status ? l.status === input.status : l.status !== 'spam') && (!input.q || JSON.stringify(l.fields).toLowerCase().includes(input.q))); return { leads: all.slice(0, input.limit), total: all.length }; }
      case 'leads.get': return leads.find((l) => l.id === input.id);
      case 'leads.update': leads = leads.map((l) => (l.id === input.id ? { ...l, ...input } : l)); return {};
      case 'publish.pending': return o.pending ?? { live: o.published === false ? null : 1, added: [], changed: [], removed: [], review: 'r' };
      case 'history.list': return { snapshots: o.published === false ? [] : [{ id: 1, createdAt: LIVE, actor: 'Sam', message: '', published: true }] };
      default: return { revisions: [], entries: [], errors: [], warnings: [], pages: [], unheard: [] };
    }
  };
  const settings = { name: 'Demo Studio', locales: ['en', 'es'], defaultLocale: 'en', currency: 'USD', timezone: 'UTC', ...o.settings };
  const site: SiteState = { slug: 'demo', info: { slug: 'demo', settings, domains: ['demo.example'], published: 1 }, types: o.types ?? [], error: undefined, reload: () => {}, renew: async () => {}, epoch: 0, locale: 'es', setLocale: () => {}, call: call as SiteState['call'] };
  const names = ['publish.pending', 'revisions.list', 'history.list', 'validate', 'leads.list', 'leads.update', 'leads.delete', 'pages.update', 'site.update', 'forms.update', 'publish', ...(o.mail ? ['notifications.get'] : [])].map((name) => ({ name, title: '', scope: name === 'publish' ? 'publish' as const : 'content' as const, write: true }));
  const Panel = () => <i data-testid="panel">{JSON.stringify(useLive().panel)}</i>;
  render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={makeSession({ id: 't', name: 'n', scopes: o.scopes ?? ['publish'], site: 'demo' }, names, () => {})}><SiteCtx.Provider value={site}><LiveProvider>{ui}<Panel /></LiveProvider></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
  return { sent: (name: string) => calls.filter(([x]) => x === name).map(([, input]) => input), now: () => leads };
}
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));

describe('Home', () => {
  // The frames need a size and an idle browser.
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { constructor(private fn: () => void) {} observe() { queueMicrotask(this.fn); } disconnect() {} });
    vi.stubGlobal('requestIdleCallback', (fn: () => void) => setTimeout(fn, 0));
    vi.stubGlobal('cancelIdleCallback', (id: number) => clearTimeout(id));
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 720 });
    window.innerWidth = 1440;
    return () => { vi.unstubAllGlobals(); delete (HTMLElement.prototype as any).clientWidth; };
  });
  const frames = () => document.querySelectorAll('iframe');

  it('shows the live site; the phone comes when that has loaded and nobody has pressed anything for a while', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    open(<Home />);
    await screen.findByText('Everything is live');
    await waitFor(() => expect(frames()).toHaveLength(1));
    expect(frames()[0]!.src).toContain('as=live');
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(frames()).toHaveLength(1); // not loaded yet
    fireEvent.load(frames()[0]!);
    for (let i = 0; i < 4; i++) { await act(() => vi.advanceTimersByTimeAsync(1200)); fireEvent.pointerDown(document.body); }
    expect(frames()).toHaveLength(1); // somebody works
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(frames()).toHaveLength(2);
  });
  it('one press on what is not live opens the panel; a click on the site opens it, and "Edit pages" the pages', async () => {
    open(<Home />, { pending: { live: 1, added: [], removed: [], changed: [{ kind: 'page', id: 'about', title: 'About' }], review: 'r' } });
    await press(/1 change is not live yet/);
    expect(screen.getByTestId('panel').textContent).toBe('{}');
    expect(screen.getByRole('link', { name: 'View site' }).getAttribute('href')).toBe('https://demo.example/');
    expect(screen.getByRole('link', { name: 'Edit pages' }).getAttribute('href')).toBe('#/s/demo/pages');
  });
  it('a server that does not answer: said at first, and later what was known stays', async () => {
    let down = true;
    const waiting = { live: 1, added: [], removed: [], changed: [{ kind: 'page', id: 'about', title: 'About' }], review: 'r' };
    const { sent } = open(<Home />, { pending: waiting, answer: () => { if (down) throw new ApiError({ code: 'internal', message: 'The database is locked.' }); } });
    expect((await screen.findByRole('alert')).textContent).toContain('The database is locked.');
    down = false;
    await press('Retry');
    await screen.findByText('1 change is not live yet');
    down = true;
    const before = sent('publish.pending').length;
    fireEvent.focus(window);
    await waitFor(() => expect(sent('publish.pending').length).toBe(before + 1));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.getByText('1 change is not live yet')).toBeTruthy();
    expect(screen.queryByText('Everything is live')).toBeNull();
  });
  it('says beside the hours of the week the line at the top of the site, whatever that is about', async () => {
    const business = { hours: [{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'], opens: '00:00', closes: '23:59' }] };
    open(<Home />, { settings: { business } });
    expect(await screen.findAllByText('Open today until 11:59 PM')).toHaveLength(2);
    cleanup();
    for (const [en, es] of [['We are closed today.', 'Hoy cerramos.'], ['Free delivery', 'Envío gratis']]) {
      open(<Home />, { settings: { business, announcement: { text: { en, es }, until: '2099-01-01T00:00:00Z' } } });
      expect(await screen.findByText(`At the top of your website: “${es}”`)).toBeTruthy();
      expect(screen.getAllByText('Open until 11:59 PM by your weekly hours')).toHaveLength(2);
      expect(screen.queryByText(/^Open today/)).toBe(null);
      cleanup();
    }
  });

  it('says on both screens that visitors still read a line that was taken away or has ended, until the publish', async () => {
    const line = { text: { en: 'We are closed today.', es: 'Hoy cerramos.' }, until: '2099-01-01T00:00:00Z' }, business = { hours: [{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'], opens: '00:00', closes: '23:59' }] };
    for (const [ui, now] of [[<Home />, {}], [<Business />, {}], [<Home />, { announcement: { ...line, until: '2020-01-01T00:00:00Z' } }]] as const) {
      const revision = { id: 7, at: '2027-01-02T00:00:00Z', actor: 'Sam', entity: 'settings', entityId: 'site', change: 'update', needs: 'content', before: JSON.stringify({ business, announcement: line }), after: JSON.stringify({ business, ...now }) };
      open(ui, { settings: { business, ...now }, pending: { live: 1, added: [], removed: [], changed: [{ kind: 'settings', id: 'site' }], review: 'r' }, answer: (name) => (name === 'revisions.list' ? { revisions: [revision] } : undefined) });
      expect((await screen.findByText(/^Visitors still read this line until the next publish: “Hoy cerramos\.”/)).textContent).toContain('Change not live yet');
      expect(screen.getAllByText(/^Open until 11:59.PM by your weekly hours$/).length).toBeGreaterThan(0);
      cleanup();
    }
  });
  it('says how many lines there are besides those it shows', async () => {
    open(<Home />, { pending: { live: 1, added: [], removed: [], changed: ['tokens', 'page', 'menu', 'form', 'settings'].map((kind) => ({ kind, id: kind, title: kind === 'page' ? 'About' : undefined })), review: 'r' } });
    await screen.findByText('5 changes are not live yet');
    expect([...document.querySelectorAll('.below-t .told')].map((x) => x.textContent).slice(3)).toEqual(['and 2 more']);
  });
  it('says what could be better and leads to the place; of several things the first, and how many more', async () => {
    const icon = { code: 'icon_not_set', message: 'For agents.', fix: 'For agents.', where: 'settings.icon' };
    const link = (id: string) => ({ code: 'broken_link', message: 'For agents.', fix: 'For agents.', where: `page:${id}`, data: { to: '/gone', at: { kind: 'page', id, title: id, section: `${id}-1`, nr: 2 } } });
    const alt = { code: 'img_no_alt', message: 'For agents.', fix: 'For agents.', where: 'page:team', data: { at: { kind: 'page', id: 'team', title: 'team', section: 'team-1', nr: 1 } } };
    const lines = async (...warnings: unknown[]) => {
      open(<Home />, { answer: (name) => (name === 'validate' ? { errors: [], warnings } : undefined) });
      const list = (await screen.findByRole('heading', { name: 'Could be better' })).closest('section')!;
      const out = within(list).getAllByRole('listitem').map((li) => [li.textContent, within(li).getByRole('link', { name: 'Fix' }).getAttribute('href')]);
      cleanup();
      return out;
    };
    expect(await lines(icon)).toEqual([['SettingsYour website has no icon. Choose a square picture: browsers show it beside the name.Fix', '#/s/demo/settings/name']]);
    expect(await lines(link('about'), link('team'), icon, alt)).toEqual([
      ['1 picture has no descriptionPeople who cannot see a picture do not know what it shows.Fix', '#/s/demo/pages/team/sections/team-1'],
      ['about, section 2A link leads to /gone, but there is no page there. Choose another page for it. and 2 moreFix', '#/s/demo/pages/about/sections/about-1'],
    ]);
    const button = { code: 'button_language', message: 'For agents.', fix: 'For agents.', where: 'settings.header.cta', data: { text: 'Đặt lịch' } };
    expect((await lines(link('about'), icon, button))[0]![0]).toMatch(/Đặt lịch.* and 2 moreFix$/);
  });
  it('counts the prices that are shown, with the range of the same ones, and names the last article that is', async () => {
    const types = [{ id: 'price', name: 'Prices', fields: [{ name: 'price', label: 'Price', type: 'money' }] }, { id: 'news', name: 'News', kind: 'article', fields: [] }] as unknown as ItemType[];
    const price = (price: number, status = 'published') => ({ id: String(price), status, fields: { price } }), news = (date: string, status = 'published') => ({ id: date, status, date, fields: {} });
    const lists: Record<string, unknown[]> = { price: [price(5, 'draft'), price(45), price(60), price(900, 'draft')], news: [news('2026-11-03'), news('2026-12-24', 'draft')] };
    open(<Home />, { types, answer: (name, input) => (name === 'entries.list' ? { entries: lists[input.type] } : undefined) });
    expect(await screen.findByText('2 prices, $45 to $60')).toBeTruthy();
    expect(screen.getByText(/^Last one: /).textContent).toMatch(/Nov 3/);
  });
  it('does not call the next article the first one when there are drafts, nor before it knows', async () => {
    const types = [{ id: 'news', name: 'News', kind: 'article', fields: [] }] as unknown as ItemType[];
    let read = () => {};
    const reading = new Promise<void>((r) => { read = r; });
    open(<Home />, { types, answer: (name) => (name === 'entries.list' ? reading.then(() => ({ entries: [{ id: 'a', status: 'draft', date: '2026-12-24', fields: {} }] })) : undefined) });
    const way = (await screen.findByText('Write an article')).parentElement!;
    expect(way.textContent!.trim()).toBe('Write an article');
    read();
    await waitFor(() => expect(way.textContent).toBe('Write an articleDrafts: 1'));
  });
  it('a new site shows its next step instead', async () => {
    open(<Home />, { published: false });
    await screen.findByText('A few steps, and visitors can come.');
    expect(screen.queryByText('Everything is live')).toBe(null);
  });
});

describe('requests', () => {
  it('says so when nobody ever asked', async () => {
    open(<Requests />);
    await screen.findByText('Nobody is waiting for an answer.');
    expect(screen.getByRole('link', { name: 'Look at the forms' })).toBeTruthy();
  });
  it('shows one with a number to call, and stores where it stands', async () => {
    const { sent } = open(<Requests id="a" />, { leads: [lead('a', 'Priya Nair'), lead('b', 'Tom Becker', 'done')] });
    expect((await screen.findByRole('link', { name: /555-0100/ })).getAttribute('href')).toBe('tel:5555550100');
    const at = within(screen.getByRole('article')).getByRole('group', { name: 'Status' });
    fireEvent.click(within(at).getByRole('button', { name: 'Booked' }));
    await waitFor(() => expect(sent('leads.update')).toEqual([{ id: 'a', status: 'booked' }]));
    expect(within(at).getByRole('button', { name: 'Booked' }).getAttribute('aria-pressed')).toBe('true');
  });
  it('opens the first beside the list as soon as the window has room for both, and keeps what somebody types there', async () => {
    const width = widths(700);
    onTestFinished(width.undo);
    open(<Requests />, { leads: [lead('a', 'Priya Nair'), lead('b', 'Tom Becker')] });
    await screen.findByText('Tom Becker');
    expect(screen.queryByRole('article')).toBe(null);
    width.to(1000);
    const notes = () => within(screen.getByRole('article')).getByRole<HTMLTextAreaElement>('textbox');
    await waitFor(() => notes());
    fireEvent.change(notes(), { target: { value: 'Calls back' } });
    width.to(700);
    expect(notes().value).toBe('Calls back');
  });
  it('a change that the server refuses does not stay on the screen', async () => {
    open(<Requests id="a" />, { leads: [lead('a', 'Priya Nair')], answer: (name) => { if (name === 'leads.update') throw new ApiError({ code: 'network', message: 'Could not reach the server.' }); } });
    const at = within(await screen.findByRole('article')).getByRole('group', { name: 'Status' });
    fireEvent.click(within(at).getByRole('button', { name: 'Booked' }));
    await screen.findByText(/^Your website does not answer/);
    await waitFor(() => expect(within(at).getByRole('button', { name: 'New' }).getAttribute('aria-pressed')).toBe('true'));
  });
  it('200 come in parts', async () => {
    const { sent } = open(<Requests id="l0" />, { leads: Array.from({ length: 120 }, (_, i) => lead(`l${i}`, `Guest ${i}`)) });
    await press('Show older ones');
    await waitFor(() => expect(sent('leads.list').at(-1)).toMatchObject({ limit: 100 }));
    expect(document.querySelectorAll('.inbox-r a').length).toBeGreaterThanOrEqual(50);
  });
});

it('a form that somebody else changed since it was opened is not replaced unasked', async () => {
  let label = 'Your name';
  const { sent } = open(<Forms />, { answer: (name) => (name === 'forms.list' ? { forms: [{ id: 'contact', kind: 'contact', fields: [], usedOn: [], embed: '' }] } : name === 'forms.get' ? { form: { id: 'contact', fields: [{ name: 'name', type: 'text', label }] } } : undefined) });
  await press('Edit');
  fireEvent.change(await screen.findByLabelText('Question 1'), { target: { value: 'Who are you?' } });
  label = 'Name (as before)'; // an undo in the panel, or another person
  await press('Save');
  await screen.findByText(/^Somebody else changed this after you opened it/);
  fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' }).at(-1)!);
  expect(sent('forms.update')).toEqual([]);
  await press('Save');
  await press('Overwrite');
  await waitFor(() => expect(sent('forms.update')).toHaveLength(1));
});
it('who may not switch the email on is told who can', async () => {
  const answer = (name: string) => (name === 'notifications.get' ? { unheard: [{ form: 'contact' }] } : undefined);
  open(<Requests />, { leads: [lead('a', 'Priya Nair')], answer, mail: true });
  expect((await screen.findByText(/^Nobody gets an email when somebody asks\./)).textContent).toContain('An admin of this website can switch it on, under Forms.');
  expect(screen.queryByRole('link', { name: 'Set up email' })).toBe(null);
});
it('a form: a new text in one language keeps the others', async () => {
  const form = { id: 'contact', fields: [{ name: 'name', type: 'text', label: 'Your name', required: true }], submitLabel: { en: 'Send', es: 'Enviar' } };
  const { sent } = open(<Forms />, { settings: { business: { phone: '+34 900 000 000' } }, answer: (name) => (name === 'forms.list' ? { forms: [{ id: 'contact', kind: 'contact', fields: [], usedOn: [], embed: '<kz-form name="contact"></kz-form>' }] } : name === 'forms.get' ? { form } : undefined) });
  await press('Edit');
  fireEvent.change(await screen.findByLabelText('Question 1'), { target: { value: 'Su nombre' } });
  fireEvent.change(screen.getByLabelText('Text on the button'), { target: { value: 'Mandar' } });
  // Where nothing is written the field shows what visitors read.
  const [sentText, failure] = ['What visitors read after sending', 'What visitors read if sending fails'].map((x) => screen.getByLabelText<HTMLTextAreaElement>(x));
  expect([sentText, failure].map((x) => x!.placeholder)).toEqual(['Gracias. Hemos recibido tu mensaje.', 'Algo salió mal. Inténtalo de nuevo o llámanos.']);
  fireEvent.change(failure!, { target: { value: 'Escríbenos, por favor.' } });
  await press('Save');
  await waitFor(() => expect(sent('forms.update')).toEqual([{ id: 'contact', patch: { fields: [{ name: 'name', type: 'text', label: { en: 'Your name', es: 'Su nombre' }, required: true }], submitLabel: { en: 'Send', es: 'Mandar' }, failure: { en: '', es: 'Escríbenos, por favor.' } } }]));
});
