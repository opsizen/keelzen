// The Menus screen: items as rows that move, links by the names of the pages, one menu for each language.
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '../src/lib/api';
import { inLanguage, itemsOf, place, rowsOf, step, topButton, type Way } from '../src/lib/menu';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import Menus from '../src/screens/Menus';
import type { Localized, MenuItem } from '../src/screens/shared';
import Settings from '../src/screens/Settings';
import { Shell } from '../src/shell/Shell';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';
import { LinkInput, useSitePaths } from '../src/ui/LinkInput';
import { targetOf, type Target } from '../src/ui/LinkPick';
import { batch, stage } from './stage';

afterEach(cleanup);

const ITEMS: MenuItem[] = [{ label: 'Company', href: '/about', children: [{ label: 'Team', href: '/team' }, { label: 'Jobs', href: '/jobs' }] }, { label: 'Contact', href: '/contact' }];
const PAGES = [
  ['/about', 'About us', 'en', 'a'], ['/team', 'Our team', 'en', 't'], ['/jobs', 'Jobs', 'en', 'j'], ['/contact', 'Contact', 'en', 'c'], ['/prices', 'Prices', 'en', 'p'],
  ['/vi/lien-he', 'Liên hệ', 'vi', 'c'],
].map(([path, title, locale, group]) => ({ id: path, slug: path!.slice(1), path, title, locale, group, status: 'published', sections: [] }));
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
interface Menu { name: string; locale: string; items: MenuItem[] }

/** What shop.get says of the page for the downloads; `taken`: the languages in which something else has its easy address. */
const again = (...taken: string[]) => ({ refunds: true, downloads: { path: '/_kz/shop/downloads', short: taken.includes('en') ? null : '/my-downloads', taken, inDraft: taken } });
/** The same when that is not published yet, like a redirect that was just saved. */
const soon = (...inDraft: string[]) => ({ refunds: true, downloads: { ...again().downloads, inDraft } });
/** The screen on a server with these menus; `sent`: what was saved. `shop`: the answer of shop.get; without one it refuses. */
function open({ menus = [{ name: 'main', locale: 'en', items: ITEMS }] as Menu[], locale = 'en', locales = ['en', 'vi'], defaultLocale = 'en', settings = {}, products = 0, shop = undefined as ReturnType<typeof again> | undefined, pages = PAGES, can = ['menus.set', 'menus.delete', 'revisions.revert'] } = {}) {
  const sent: any[] = [], asked: string[] = [];
  const server = { menus: plain(menus) as Menu[] };
  let gone: Menu[] = [];
  const revisions = [{ id: 1, entity: 'menu', entityId: 'main:en', actor: 'Claude (tok_1)', at: '2026-12-01T10:00:00Z' }];
  const call = async (name: string, input?: any): Promise<any> => {
    if (name === 'menus.list') return plain({ menus: server.menus });
    if (name === 'pages.list') return { pages };
    if (name === 'shop.get') { asked.push(name); if (!shop) throw new ApiError({ code: 'forbidden', message: 'no' }); return plain(shop); }
    if (name === 'revisions.list') return { revisions: plain(revisions) };
    if (name === 'batch') return batch(call, input);
    if (name === 'preview.render') return { html: '<!doctype html><html lang="en"><head></head><body></body></html>' };
    if (name === 'menus.set') { sent.push(plain(input)); server.menus = [...server.menus.filter((m) => m.name !== input.name || m.locale !== input.locale), plain(input)]; return input; }
    if (name === 'revisions.revert') { server.menus = gone; return { revision: 3 }; }
    if (name === 'menus.delete') { gone = server.menus; revisions.unshift({ ...revisions[0]!, id: 2, entityId: `${input.name}:${input.locale}` }); server.menus = server.menus.filter((m) => m.name !== input.name || m.locale !== input.locale); return {}; }
    return {};
  };
  const site = { slug: 'demo', locale, setLocale: () => {}, reload: () => {}, call, info: { slug: 'demo', settings: { name: 'Demo', locales, defaultLocale, ...settings }, domains: [], published: 1, products } } as unknown as SiteState;
  const session = makeSession({ id: 't', name: 'n', scopes: ['content'], site: 'demo' }, can.map((name) => ({ name, title: '', scope: 'content' as const, write: true })), () => {});
  render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><Menus /></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
  return { sent, server, asked };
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
    const begun = (items: MenuItem[]) => inLanguage(items, PAGES as never, { defaultLocale: 'en' }, 'vi');
    expect(begun(ITEMS).at(-1)).toEqual({ label: 'Liên hệ', href: '/vi/lien-he' });
    expect(begun(ITEMS)[0]).toEqual(ITEMS[0]);
    // The label names a part of the page here, so it stays for somebody to translate.
    for (const href of ['/contact#hours', '/contact/#hours']) expect(begun([{ label: 'Our hours', href }])).toEqual([{ label: 'Our hours', href: '/vi/lien-he#hours' }]);
    // Links to one page in both languages are there to choose between them.
    const choice = [{ label: 'Languages', children: [{ label: 'English', href: '/contact' }, { label: 'Tiếng Việt', href: '/vi/lien-he' }] }];
    expect(begun(choice)).toEqual(choice);
  });
  it('and a section gets the button at the top as the site shows it in the language of the page', () => {
    const button = (label: Localized, href: string, locale: string) => topButton({ name: 'Demo', timezone: 'UTC', locales: ['en', 'vi'], defaultLocale: 'en', header: { cta: { label, href } } }, PAGES as never, locale);
    const both = { en: 'Contact', vi: 'Liên hệ' };
    expect([button(both, '/contact', 'vi'), button(both, '/vi/lien-he', 'en')]).toEqual([{ label: 'Liên hệ', href: '/vi/lien-he' }, { label: 'Contact', href: '/contact' }]);
    // It is there for a language: from every page it leads to that one.
    expect(button('Tiếng Việt', '/vi/lien-he', 'en')).toEqual({ label: 'Tiếng Việt', href: '/vi/lien-he' });
  });
});

describe('the screen', () => {
  it('knows the easy address of the downloads in every language as soon as there is a product, and a new language begins with its own', async () => {
    const menus = [{ name: 'main', locale: 'en', items: [{ label: 'My downloads', href: '/my-downloads' }, { label: 'Auf Vietnamesisch', href: '/vi/my-downloads' }, { label: 'Gone', href: '/gone' }] }];
    const marked = async (products: number) => { open({ menus, products }); await screen.findByText('No page has this address.', { selector: '[data-row]:last-child *' }); const n = screen.getAllByText('No page has this address.').length; cleanup(); return n; };
    expect([await marked(1), await marked(0)]).toEqual([1, 3]);
    expect(inLanguage(menus[0]!.items.slice(0, 1), PAGES as never, { defaultLocale: 'en' }, 'vi')).toEqual([{ label: 'My downloads', href: '/vi/my-downloads' }]);
  });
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

describe('the page where buyers get their downloads again', () => {
  const NAME = 'Get my downloads again', GERMAN = 'Meine Downloads noch einmal erhalten';
  /** Adds an item and types into its link; the names that are offered. */
  const look = async (typed = 'download') => {
    await screen.findByRole('button', { name: 'Add an item' });
    await act(async () => press('Add an item'));
    await act(async () => { fireEvent.change(field('Link').at(-1)!, { target: { value: typed } }); });
    return screen.queryAllByRole('option').map((x) => x.querySelector('b')!.textContent);
  };
  const choose = async (name: string) => { fireEvent.click(screen.getByRole('option', { name: new RegExp(name) })); await act(async () => {}); };

  it.each([['en', NAME, '/_kz/shop/downloads'], ['de', GERMAN, '/_kz/shop/downloads?lang=de']])('is offered in the menu in "%s" once there is a product, by its name in that language and with its long address', async (locale, name, href) => {
    const { sent } = open({ locale, locales: ['en', 'de'], products: 1, shop: again() });
    expect(await look()).toEqual([name]);
    await choose(name);
    expect([field('Label').at(-1)!.value, field('Link').at(-1)!.value, field('Link').at(-1)!.title, screen.queryByText('No page has this address.')]).toEqual([name, name, href, null]);
    press('Save');
    await waitFor(() => expect(sent[0]?.items.at(-1)).toEqual({ label: name, href }));
  });

  it('is offered beside the pages, which a language without pages of its own still has', async () => {
    open({ locale: 'de', locales: ['en', 'de'], products: 1, shop: again() });
    expect(await look('')).toEqual([...PAGES.map((x) => x.title), GERMAN]);
  });

  it('stands below more pages than the list shows', async () => {
    open({ products: 1, shop: again(), pages: Array.from({ length: 70 }, (_, i) => ({ ...PAGES[0]!, id: `p${i}`, path: `/p${i}`, title: `Page ${i}`, group: `p${i}` })) });
    const all = await look('');
    expect([all.length, all.at(-1)]).toEqual([61, NAME]);
  });

  it('is not offered without a product, and the server is not asked', async () => {
    const { asked } = open({ shop: again() });
    expect([await look(), asked]).toEqual([[], []]);
  });

  it('is missing without an error for whoever may not read products, and the pages are there', async () => {
    const { asked } = open({ products: 1 });
    expect([await look(), asked, screen.queryByRole('alert')]).toEqual([[], ['shop.get'], null]);
    await act(async () => { fireEvent.change(field('Link').at(-1)!, { target: { value: 'pric' } }); });
    expect(screen.getByRole('option', { name: /Prices/ })).toBeTruthy();
  });

  it('has its long address whatever stands at the easy one, in each language, also when that is not published yet', async () => {
    const free = { ...again('de').downloads, inDraft: [] };
    for (const [locale, name, href, shop] of [
      ['en', NAME, LONG, again('en')], ['de', GERMAN, `${LONG}?lang=de`, again('de')], ['de', GERMAN, `${LONG}?lang=de`, again('en')],
      ['en', NAME, LONG, soon('en')], ['de', GERMAN, `${LONG}?lang=de`, soon('de')], ['de', GERMAN, `${LONG}?lang=de`, soon('en')],
      ['de', GERMAN, `${LONG}?lang=de`, { refunds: true, downloads: free }], // it is there until the next publish
    ] as const) {
      const { sent } = open({ locale, locales: ['en', 'de'], products: 1, shop });
      expect(await look('downloads')).toContain(name);
      await choose(name);
      expect([field('Link').at(-1)!.value, screen.queryByText('No page has this address.')]).toEqual([name, null]);
      press('Save');
      await waitFor(() => expect(sent[0]?.items.at(-1)).toEqual({ label: name, href }));
      cleanup();
    }
  });

  const LONG = '/_kz/shop/downloads';
  /** The page as one can link to it in both languages; `free`: those in which nothing of the website has its easy address. */
  const both = (...free: string[]) => [['en', NAME, LONG, '/my-downloads'], ['de', GERMAN, `${LONG}?lang=de`, '/de/my-downloads']].map(([locale, title, path, easy]): Target => ({ path: path!, ...(free.includes(locale!) ? { easy } : {}), title: title!, locale: locale!, group: 'downloads', kind: 'shop' }));

  it('is known by its long address, in the language that it names, and by the easy one while nothing else has that', () => {
    const title = (...free: string[]) => [LONG, `${LONG}?lang=de`, `${LONG}?lang=fr`, '/_kz/shop/checkout', '/my-downloads', '/de/my-downloads'].map((x) => targetOf(x, both(...free))?.title);
    expect([title('en', 'de'), title('en')]).toEqual([[NAME, GERMAN, NAME, undefined, NAME, GERMAN], [NAME, GERMAN, NAME, undefined, NAME, undefined]]);
  });

  it('gets its long address also where somebody types the easy one or chooses it again in an item that has that', async () => {
    const menus = [{ name: 'main', locale: 'en', items: [{ label: NAME, href: '/my-downloads' }] }], { sent } = open({ menus, products: 1, shop: again() });
    await waitFor(() => expect(field('Link')[0]!.value).toBe(NAME));
    fireEvent.click(field('Link')[0]!);
    const option = await screen.findByRole('option', { name: new RegExp(NAME) });
    expect(option.getAttribute('aria-selected')).toBe('true');
    fireEvent.click(option);
    press('Add an item');
    fireEvent.change(field('Label').at(-1)!, { target: { value: 'Lost it?' } });
    fireEvent.change(field('Link').at(-1)!, { target: { value: '/my-downloads' } });
    expect(screen.getAllByRole('option').length).toBe(1);
    fireEvent.blur(field('Link').at(-1)!);
    press('Add an item');
    fireEvent.change(field('Label').at(-1)!, { target: { value: 'Once more' } });
    fireEvent.change(field('Link').at(-1)!, { target: { value: '/My-Downloads/' } });
    fireEvent.keyDown(field('Link').at(-1)!, { key: 'Enter' });
    press('Save');
    await waitFor(() => expect(sent[0]?.items).toEqual([{ label: NAME, href: LONG }, { label: 'Lost it?', href: LONG }, { label: 'Once more', href: LONG }]));
  });

  describe('by the easy address with a language behind it', () => {
    /** Types each address into a new item of the German menu of a German website with English, and saves; the names that the items took, and what is stored. */
    const typed = async (addresses: string[], leave: (x: HTMLElement) => unknown, shop = again()) => {
      const { sent } = open({ menus: [], locale: 'de', locales: ['de', 'en'], defaultLocale: 'de', products: 1, shop });
      for (const address of addresses) {
        await look(address);
        await act(async () => { leave(field('Link').at(-1)!); });
        if (!field('Label').at(-1)!.value) fireEvent.change(field('Label').at(-1)!, { target: { value: 'Downloads' } });
      }
      press('Save');
      await waitFor(() => expect(sent).toHaveLength(1));
      cleanup();
      return (sent[0].items as MenuItem[]).map((x) => [x.label, x.href]);
    };
    const blur = (x: HTMLElement) => fireEvent.blur(x);

    it.each<[string, (x: HTMLElement) => unknown]>([
      ['leaving the field', blur], ['Enter', (x) => fireEvent.keyDown(x, { key: 'Enter' })], ['a click on it in the list', () => fireEvent.click(screen.getAllByRole('option').at(-1)!)],
    ])('keeps the language after %s, and takes the name of the page in it', async (_, leave) => {
      expect(await typed(['/my-downloads?lang=en', '/my-downloads?lang=de', '/my-downloads', '/en/my-downloads'], leave)).toEqual([[NAME, `${LONG}?lang=en`], [GERMAN, `${LONG}?lang=de`], [GERMAN, LONG], [NAME, `${LONG}?lang=en`]]);
    });

    it('keeps what else stands there, takes the language of the link before that of the address, and leaves out one that the website does not have', async () => {
      const all = ['/My-Downloads/?lang=en', '/my-downloads?from=footer&lang=en#form', '/en/my-downloads?lang=de', '/en/my-downloads?from=footer', '/my-downloads?lang=fr', '/en/my-downloads?lang=fr', `${LONG}?lang=en`];
      expect((await typed(all, blur)).map(([, href]) => href)).toEqual([`${LONG}?lang=en`, `${LONG}?from=footer&lang=en#form`, `${LONG}?lang=de`, `${LONG}?lang=en&from=footer`, LONG, `${LONG}?lang=en`, `${LONG}?lang=en`]);
    });

    it('stays as it is typed where the website has something of its own at the easy address', async () => {
      expect((await typed(['/my-downloads?lang=en'], blur, again('de')))[0]![1]).toBe('/my-downloads?lang=en');
    });

    it('is known in the language that the link names, also where somebody else wrote it', () => {
      expect(['/my-downloads?lang=de', '/de/my-downloads?lang=en', '/de/my-downloads?lang=fr', `${LONG}?lang=de#form`].map((x) => targetOf(x, both('en', 'de'))?.title)).toEqual([GERMAN, NAME, GERMAN, GERMAN]);
    });

    it('keeps it for the button at the top too', async () => {
      const { sent } = stage(<Settings />, { products: 1, answers: { 'shop.get': again(), 'site.update': {} }, route: 'settings', settings: { locales: ['de', 'en'], defaultLocale: 'de', header: { cta: { label: 'Downloads', href: '/_kz/shop/downloads' } } } });
      await waitFor(() => expect(field('Link')[0]!.value).toBe(GERMAN)); // the addresses are read
      fireEvent.change(field('Link')[0]!, { target: { value: '/my-downloads?lang=en' } });
      await act(async () => { blur(field('Link')[0]!); });
      press('Save');
      await waitFor(() => expect(sent('site.update')[0]?.patch.header.cta.href).toBe(`${LONG}?lang=en`));
    });
  });

  it('gets its name in the other language when a menu begins there with that of the main one', () => {
    for (const href of [LONG, '/my-downloads']) expect(inLanguage([{ label: NAME, href }], both('en', 'de'), { defaultLocale: 'en' }, 'de'), href).toEqual([{ label: GERMAN, href: `${LONG}?lang=de` }]);
  });

  it('also when something else has the easy address in that language; what has that of the main language is meant by a link to it', () => {
    const begun = (...free: string[]) => inLanguage([{ label: NAME, href: '/my-downloads' }], both(...free), { defaultLocale: 'en' }, 'de');
    expect([begun('en'), begun('de')]).toEqual([[{ label: GERMAN, href: `${LONG}?lang=de` }], [{ label: NAME, href: '/my-downloads' }]]);
  });

  it('a menu that begins with that of the main language, and the button at the top, lead there by the long address, whatever stands at the easy one', () => {
    const begun = (href: string, pages: Target[]) => inLanguage([{ label: NAME, href }], pages, { defaultLocale: 'en' }, 'de')[0];
    for (const at of [both('en', 'de'), both('en')]) expect(topButton({ name: 'Demo', timezone: 'UTC', locales: ['en', 'de'], defaultLocale: 'en', header: { cta: { label: { en: 'Downloads', de: 'Zum Download' }, href: '/my-downloads' } } }, at, 'de')).toEqual({ label: 'Zum Download', href: `${LONG}?lang=de` });
    // The easy address is taken in the main language: the menu there has the long one, and the easy one means what the website has at it.
    const english = both('de');
    expect([begun(LONG, english), begun('/my-downloads', english)]).toEqual([{ label: GERMAN, href: `${LONG}?lang=de` }, { label: NAME, href: '/my-downloads' }]);
  });

  it('is offered for the button at the top and the bar on phones, and among the addresses for a link in a text', async () => {
    const stored = { products: 1, answers: { 'shop.get': again() } };
    stage(<Settings />, { ...stored, route: 'settings', settings: { header: { cta: { label: 'Downloads', href: '/my-downloads' } }, dock: { enabled: true, cta: { label: 'Downloads', href: '/my-downloads' } } } });
    await waitFor(() => expect(field('Link').map((x) => x.value)).toEqual([NAME, NAME]));
    expect(screen.queryByText('No page has this address.')).toBeNull();
    cleanup();
    const Text = () => <LinkInput value="" onChange={() => {}} paths={useSitePaths()} />;
    for (const shop of [again(), soon('en')]) {
      stage(<Text />, { products: 1, answers: { 'shop.get': shop } });
      await waitFor(() => expect([...document.querySelectorAll('datalist option')].map((x) => [x.getAttribute('value'), x.textContent])).toEqual([[LONG, NAME]]));
      cleanup();
    }
  });
});

describe('several languages', () => {
  const JA: MenuItem[] = [{ label: '会社', href: '/ja/about' }, { label: '連絡先', href: '/ja/contact' }];
  const label = (i: number, value: string) => fireEvent.change(field('Label')[i]!, { target: { value } });
  /** The screen in its frame, with a choice of the languages. */
  const both = async () => {
    const s = stage(<Shell><Menus /></Shell>, { route: 'menus', settings: { locales: ['en', 'ja', 'de'] }, answers: { 'menus.list': { menus: [{ name: 'main', locale: 'en', items: ITEMS }, { name: 'main', locale: 'ja', items: JA }] }, 'menus.set': {}, 'menus.delete': {} } });
    await screen.findAllByLabelText('Label');
    const choice = () => within(screen.getByRole('group', { name: 'Language of the content' })).getAllByRole('button');
    return { ...s, to: async (name: RegExp) => { await act(async () => fireEvent.click(choice().find((x) => name.test(x.textContent!))!)); s.show(); }, marked: () => choice().filter((x) => x.title === 'Unsaved changes').map((x) => x.textContent), bar: () => document.querySelector('.saver')?.textContent };
  };

  it('names the languages in which something is not saved, and discards only what is typed in the one that shows', async () => {
    const { to, marked, bar } = await both();
    label(0, 'Us');
    expect([marked(), bar()]).toEqual([[], 'Unsaved changesDiscardSave']);
    await to(/Japanese/);
    expect([rows(), marked(), bar()]).toEqual([['会社', '連絡先'], ['English'], 'Unsaved changes in EnglishSave']);
    label(1, 'お問い合わせ');
    expect(bar()).toBe('Unsaved changes in English and JapaneseDiscard hereSave');
    press('Discard here');
    expect([rows(), marked(), bar()]).toEqual([['会社', '連絡先'], ['English'], 'Unsaved changes in EnglishSave']);
    await to(/English/);
    expect([rows()[0], marked(), bar()]).toEqual(['Us', [], 'Unsaved changesDiscardSave']);
  });

  it('a Discard in one language leaves the question before the changes of somebody else in another one are overwritten', async () => {
    const { to, answers, sent } = await both();
    label(0, 'Us');
    await to(/Japanese/);
    label(0, '私たち');
    answers['menus.list'] = { menus: [{ name: 'main', locale: 'en', items: [{ label: 'New', href: '/prices' }] }, { name: 'main', locale: 'ja', items: [{ label: '新しい', href: '/ja/new' }] }] };
    press('Discard here');
    await waitFor(() => expect(rows()).toEqual(['新しい']));
    press('Save');
    await screen.findByRole('button', { name: 'Overwrite' });
    expect(sent('menus.set')).toEqual([]);
  });

  it('a refusal in another language leads there, and what was saved before it is saved', async () => {
    const { now, show, to, marked, bar, answers } = await both();
    label(0, 'Us');
    await to(/Japanese/);
    label(0, '私たち');
    await to(/English/);
    answers['menus.set'] = ({ locale }: Menu) => { if (locale === 'ja') throw new ApiError({ code: 'invalid_input', message: 'No.', data: [{ field: 'items.0.label', message: 'No.' }] }); };
    press('Save');
    await waitFor(() => expect(now.locale).toBe('ja'));
    show();
    expect([field('Label').map((x) => x.getAttribute('aria-invalid')), marked(), bar()]).toEqual([['true', null], [], 'Unsaved changesDiscardSave']);
  });

  it('goes to the language of the row that a step back or forth changes; saving goes nowhere', async () => {
    const { now, show, to, sent, bar } = await both();
    const step = (name: string) => { press(name); show(); };
    label(0, 'Us');
    await to(/Japanese/);
    label(0, '私たち');
    step('Undo');
    expect([now.locale, rows()[0]]).toEqual(['ja', '会社']);
    step('Undo');
    expect([now.locale, rows()[0], bar()]).toEqual(['en', 'Company', undefined]);
    step('Redo');
    expect([now.locale, rows()[0]]).toEqual(['en', 'Us']);
    step('Redo');
    expect([now.locale, rows()[0]]).toEqual(['ja', '私たち']);
    step('Undo');
    press('Save');
    await waitFor(() => expect(sent('menus.set').map((x) => [x.locale, x.items[0].label])).toEqual([['en', 'Us']]));
    await waitFor(() => expect(bar()).toBe(undefined));
    show();
    expect([now.locale, rows()[0]]).toEqual(['ja', '会社']);
  });
});
