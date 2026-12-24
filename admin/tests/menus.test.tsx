// The Menus screen: an item with sub-items can be saved without a link.
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import Menus from '../src/screens/Menus';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';

afterEach(cleanup);

it('saves a heading without its link, and says where sub-items show', async () => {
  const items = [{ label: 'Company', href: '/about', children: [{ label: 'Team', href: '/team' }] }, { label: 'Contact', href: '/contact' }];
  const sent: unknown[] = [];
  const site = {
    slug: 'demo', locale: 'en',
    call: async (name: string, input?: unknown) => {
      if (name !== 'menus.set') return { menus: [{ name: 'main', locale: 'en', items }] };
      sent.push(JSON.parse(JSON.stringify(input)));
      return sent.at(-1);
    },
  } as unknown as SiteState;
  const session = makeSession({ id: 't', name: 'n', scopes: ['content'], site: 'demo' }, [{ name: 'menus.set', title: '', scope: 'content', write: true }], () => {});
  render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><Menus /></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
  await screen.findByText(/Sub-items open below their item/);
  const links = await screen.findAllByLabelText('Link') as HTMLInputElement[];
  expect(links.map((l) => l.placeholder)).toEqual(['no link, only a heading', '/page', '/page']);
  fireEvent.change(links[0]!, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toEqual({ name: 'main', locale: 'en', items: [{ label: 'Company', children: items[0]!.children }, items[1]] });
});

it('a new row takes the focus, so that what somebody types next goes into its label', async () => {
  const items = [{ label: 'Company', href: '/about', children: [{ label: 'Team', href: '/team' }] }, { label: 'Contact', href: '/contact' }];
  const site = { slug: 'demo', locale: 'en', call: async () => ({ menus: [{ name: 'main', locale: 'en', items }] }) } as unknown as SiteState;
  const session = makeSession({ id: 't', name: 'n', scopes: ['content'], site: 'demo' }, [{ name: 'menus.set', title: '', scope: 'content', write: true }], () => {});
  render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><Menus /></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
  const labels = async () => (await screen.findAllByLabelText('Label')) as HTMLInputElement[];
  const rows = async () => (await labels()).map((x) => x.value + (x === document.activeElement ? '|' : ''));
  expect(await rows()).toEqual(['Company', 'Team', 'Contact']);
  const press = (name: string, i = 0) => { const b = screen.getAllByRole('button', { name })[i]!; b.focus(); fireEvent.click(b); };
  press('Add sub-item');
  expect(await rows()).toEqual(['Company', 'Team', '|', 'Contact']);
  press('Add sub-item', 1); // the first one of an item
  expect(await rows()).toEqual(['Company', 'Team', '', 'Contact', '|']);
  press('Add item');
  expect(await rows()).toEqual(['Company', 'Team', '', 'Contact', '', '|']);
  // Only when it is new: the focus stays where somebody goes afterwards.
  (await labels())[0]!.focus();
  fireEvent.change((await labels())[0]!, { target: { value: 'Us' } });
  expect(await rows()).toEqual(['Us|', 'Team', '', 'Contact', '', '']);
});
