// The Menus screen: items as rows that move, links by the names of the pages, one menu for each language.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { inLanguage, itemsOf, place, rowsOf, step, type Way } from '../src/lib/menu';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import Menus from '../src/screens/Menus';
import type { MenuItem } from '../src/screens/shared';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';
import { batch } from './stage';

afterEach(cleanup);

const ITEMS: MenuItem[] = [{ label: 'Company', href: '/about', children: [{ label: 'Team', href: '/team' }, { label: 'Jobs', href: '/jobs' }] }, { label: 'Contact', href: '/contact' }];
const PAGES = [
  ['/about', 'About us', 'en', 'a'], ['/team', 'Our team', 'en', 't'], ['/jobs', 'Jobs', 'en', 'j'], ['/contact', 'Contact', 'en', 'c'], ['/prices', 'Prices', 'en', 'p'],
  ['/vi/lien-he', 'Liên hệ', 'vi', 'c'],
].map(([path, title, locale, group]) => ({ id: path, slug: path!.slice(1), path, title, locale, group, status: 'published', sections: [] }));
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
interface Menu { name: string; locale: string; items: MenuItem[] }

/** The screen on a server with these menus; `sent`: what was saved. */
function open({ menus = [{ name: 'main', locale: 'en', items: ITEMS }] as Menu[], locale = 'en', locales = ['en', 'vi'], settings = {}, can = ['menus.set', 'menus.delete', 'revisions.revert'] } = {}) {
  const sent: any[] = [];
  const server = { menus: plain(menus) as Menu[] };
  let gone: Menu[] = [];
  const revisions = [{ id: 1, entity: 'menu', entityId: 'main:en', actor: 'Claude (tok_1)', at: '2026-12-01T10:00:00Z' }];
  const call = async (name: string, input?: any): Promise<any> => {
    if (name === 'menus.list') return plain({ menus: server.menus });
    if (name === 'pages.list') return { pages: PAGES };
    if (name === 'revisions.list') return { revisions: plain(revisions) };
    if (name === 'batch') return batch(call, input);
    if (name === 'preview.render') return { html: '<!doctype html><html lang="en"><head></head><body></body></html>' };
    if (name === 'menus.set') { sent.push(plain(input)); server.menus = [...server.menus.filter((m) => m.name !== input.name || m.locale !== input.locale), plain(input)]; return input; }
    if (name === 'revisions.revert') { server.menus = gone; return { revision: 3 }; }
    if (name === 'menus.delete') { gone = server.menus; revisions.unshift({ ...revisions[0]!, id: 2, entityId: `${input.name}:${input.locale}` }); server.menus = server.menus.filter((m) => m.name !== input.name || m.locale !== input.locale); return {}; }
    return {};
  };
  const site = { slug: 'demo', locale, setLocale: () => {}, reload: () => {}, call, info: { slug: 'demo', settings: { name: 'Demo', locales, defaultLocale: 'en', ...settings }, domains: [], published: 1 } } as unknown as SiteState;
  const session = makeSession({ id: 't', name: 'n', scopes: ['content'], site: 'demo' }, can.map((name) => ({ name, title: '', scope: 'content' as const, write: true })), () => {});
  render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><Menus /></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
  return { sent, server };
}
const field = (name: string) => screen.getAllByLabelText(name, { selector: 'input' }) as HTMLInputElement[];
const rows = () => field('Label').map((x) => (x.closest('li')!.className.includes('child') ? '- ' : '') + x.value);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const pick = (item: string, name: string) => { press(`More for ${item}`); press(name); };
const key = (item: string, k: string) => fireEvent.keyDown(screen.getByRole('button', { name: `Move ${item}` }), { key: k });
const said = () => [...document.querySelectorAll('[role=status].vh')].map((x) => x.textContent).filter(Boolean).at(-1);

describe('a menu as rows', () => {
  const names = (rows: ReturnType<typeof rowsOf>) => rows.map((r) => '-'.repeat(r.depth) + r.label).join(' ');
  const go = (of: string, ...ways: Way[]) => { let r = rowsOf(ITEMS); const id = r.find((x) => x.label === of)!.id; for (const w of ways) r = step(r, id, w); return names(r); };
  it('keeps what an assistant wrote deeper than the screen shows', () => {
    const deep: MenuItem[] = [{ label: 'A', children: [{ label: 'B', href: '/b', children: [{ label: 'C', href: '/c', children: [{ label: 'D', href: '/d' }] }] }] }];
    expect(itemsOf(rowsOf(deep))).toEqual(deep);
    const r = rowsOf(deep);
    expect(itemsOf(step(r, r[1]!.id, 'out'))).toEqual([{ label: 'A' }, { label: 'B', href: '/b', children: [{ label: 'C', href: '/c', children: [{ label: 'D', href: '/d' }] }] }]);
  });
  it('moves with its sub-items, and never between those of another item', () => {
    expect([go('Company', 'down'), go('Contact', 'up'), go('Company', 'up'), go('Contact', 'down'), go('Company', 'in')]).toEqual(['Contact Company -Team -Jobs', 'Contact Company -Team -Jobs', ...Array(3).fill('Company -Team -Jobs Contact')]);
    expect([go('Jobs', 'up'), go('Jobs', 'up', 'up'), go('Jobs', 'down'), go('Team', 'out'), go('Contact', 'in'), go('Contact', 'in', 'out')]).toEqual(['Company -Jobs -Team Contact', 'Jobs Company -Team Contact', 'Company -Team Contact -Jobs', 'Company -Jobs Team Contact', 'Company -Team -Jobs -Contact', 'Company -Team -Jobs Contact']);
    const r = rowsOf(ITEMS);
    expect(names(place(r, r[3]!.id, 1, 0))).toBe('Company -Team -Jobs Contact');
    expect(names(place(r, r[3]!.id, 1, 1))).toBe('Company -Contact -Team -Jobs');
  });
  it('begins in another language with the pages that are translated', () => {
    expect(inLanguage(ITEMS, PAGES as never, 'vi').at(-1)).toEqual({ label: 'Liên hệ', href: '/vi/lien-he' });
    expect(inLanguage(ITEMS, PAGES as never, 'vi')[0]).toEqual(ITEMS[0]);
  });
});

describe('the screen', () => {
  it('saves a heading without its link; an item without sub-items needs one', async () => {
    const { sent } = open();
    await screen.findByText(/Sub-items open below their item/);
    await waitFor(() => expect(field('Link').map((x) => x.value)).toEqual(['About us', 'Our team', 'Jobs', 'Contact']));
    for (const i of [0, 3]) { fireEvent.change(field('Link')[i]!, { target: { value: '' } }); fireEvent.blur(field('Link')[i]!); }
    expect(field('Link')[0]!.placeholder).toBe('no link, only a heading');
    press('Save');
    expect(await screen.findByText('Choose where it leads.')).toBeTruthy();
    expect(document.activeElement).toBe(field('Link')[3]);
    fireEvent.change(field('Link')[3]!, { target: { value: 'pric' } });
    fireEvent.keyDown(field('Link')[3]!, { key: 'Enter' });
    press('Save');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ name: 'main', locale: 'en', items: [{ label: 'Company', children: ITEMS[0]!.children }, { label: 'Contact', href: '/prices' }] });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).toBe(null));
  });

  it('a new item asks for its page first and takes the name of the page; an address can be typed', async () => {
    const { sent } = open();
    await screen.findAllByLabelText('Label');
    press('Add an item');
    expect(document.activeElement).toBe(field('Link').at(-1));
    fireEvent.click(await screen.findByRole('option', { name: /Prices/ }));
    expect([rows().at(-1), document.activeElement === field('Label').at(-1)]).toEqual(['Prices', true]);
    pick('Prices', 'Add a sub-item');
    fireEvent.change(field('Link').at(-1)!, { target: { value: '555 555 0100' } });
    fireEvent.click(screen.getByRole('option', { name: /555 555 0100/ }));
    fireEvent.change(field('Label').at(-1)!, { target: { value: 'Ask us' } });
    press('Save');
    await waitFor(() => expect(sent[0]?.items.at(-1)).toEqual({ label: 'Prices', href: '/prices', children: [{ label: 'Ask us', href: 'tel:5555550100' }] }));
  });

  it('moves with the arrow keys, keeps the focus, says where it is, and goes back', async () => {
    open();
    await screen.findAllByLabelText('Label');
    key('Contact', 'ArrowRight');
    expect([rows(), said()]).toEqual([['Company', '- Team', '- Jobs', '- Contact'], 'Contact is now number 3 under Company.']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move Contact' }));
    key('Contact', 'ArrowLeft');
    key('Contact', 'ArrowUp');
    expect([rows(), said()]).toEqual([['Contact', 'Company', '- Team', '- Jobs'], 'Contact is now number 1.']);
    press('Undo');
    expect(rows()).toEqual(['Company', '- Team', '- Jobs', 'Contact']);
    pick('Company', 'Remove');
    expect(rows()).toEqual(['Contact']);
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    expect(rows()).toHaveLength(4);
    pick('Company', 'Remove');
    press('Discard');
    expect([rows(), screen.queryByRole('button', { name: 'Save' })]).toEqual([['Company', '- Team', '- Jobs', 'Contact'], null]);
  });

  it('keeps what is not saved in one menu while another one shows, and saves both', async () => {
    const { sent } = open();
    fireEvent.change((await screen.findAllByLabelText('Label'))[0]!, { target: { value: 'Us' } });
    fireEvent.click(screen.getByRole('tab', { name: /At the foot/ }));
    expect(screen.getByRole('tab', { name: /At the top/ }).textContent).toContain('Unsaved changes');
    press('Add an item');
    fireEvent.click(await screen.findByRole('option', { name: /Contact/ }));
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => expect(sent.map((x) => [x.name, x.items[0].label])).toEqual([['main', 'Us'], ['footer', 'Contact']]));
  });

  it('asks before it saves over what somebody else changed meanwhile', async () => {
    const { sent, server } = open();
    fireEvent.change((await screen.findAllByLabelText('Label'))[0]!, { target: { value: 'Us' } });
    server.menus[0]!.items = [{ label: 'New', href: '/prices' }];
    press('Save');
    const ask = await screen.findByText(/^Claude changed this on .* Save yours over theirs\?$/);
    fireEvent.click(within(ask.closest('dialog')!).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText(/Save yours over theirs/)).toBe(null));
    expect(sent).toEqual([]);
    press('Save');
    fireEvent.click(await screen.findByRole('button', { name: 'Overwrite' }));
    await waitFor(() => expect(sent).toHaveLength(1));
  });

  it('a language without a menu shows that of the default language and can begin with it', async () => {
    const { sent } = open({ locale: 'vi' });
    expect(await screen.findByText('This language has no menu of its own. Visitors see the one in English.')).toBeTruthy();
    await waitFor(() => { press('Begin with the menu in English'); expect(rows().at(-1)).toBe('Liên hệ'); });
    press('Save');
    await waitFor(() => expect(sent[0]).toMatchObject({ name: 'main', locale: 'vi' }));
  });

  it('new menus and other ones: a name for the server, a word that the site does not show them, and deleting', async () => {
    const { server } = open({ menus: [{ name: 'main', locale: 'en', items: ITEMS }, { name: 'legal', locale: 'en', items: [{ label: 'Gone', href: '/gone' }] }], settings: { footer: { menu: 'legal' } } });
    await screen.findAllByLabelText('Label');
    expect(screen.getAllByRole('tab').map((x) => x.textContent)).toEqual(['At the top', 'At the foot']);
    fireEvent.click(screen.getByRole('tab', { name: 'At the foot' }));
    expect(await screen.findByText('No page has this address.')).toBeTruthy();
    press('New menu or delete');
    press('New menu');
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Main' } });
    expect(screen.getByText('There is a menu of this name already.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: ' Für Gäste ' } });
    press('Create');
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Fur gaste not set');
    expect(screen.getByText(/Visitors do not see this menu/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'At the foot' }));
    press('New menu or delete');
    press('Delete this menu');
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(server.menus.map((m) => m.name)).toEqual(['main']));
    // The way back stands where the button to save stands.
    expect(await screen.findByText('Menu deleted')).toBeTruthy();
    press(/^Undo/);
    await waitFor(() => expect(server.menus.map((m) => m.name)).toEqual(['main', 'legal']));
    await screen.findByRole('tab', { name: 'At the foot' });
  });

  it('somebody who may only read sees the items and changes nothing', async () => {
    open({ can: [] });
    expect((await screen.findAllByLabelText('Label', { selector: 'input' }) as HTMLInputElement[]).every((x) => x.readOnly)).toBe(true);
    expect([screen.queryByRole('button', { name: /^Move|^Add|^More for/ }), field('Link').every((x) => x.disabled)]).toEqual([null, true]);
  });
});
