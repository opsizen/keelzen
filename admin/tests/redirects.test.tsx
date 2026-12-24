// Redirects: reading what people paste, one line to add one, a preview before many are saved, and the check against the live site.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { pathOf, readLines, targetOf } from '../src/lib/redirects';
import { mayLeave } from '../src/lib/router';
import Redirects from '../src/screens/Redirects';
import { press, stage, write } from './stage';

afterEach(cleanup);

describe('what people paste', () => {
  it('an old address is a path without the domain, the question part and the last slash', () => {
    expect(['https://www.old.example/Prices.html?x=1#a', 'prices/', '/', '//a//b/', ' /x '].map(pathOf)).toEqual(['/Prices.html', '/prices', '/', '/a/b', '/x']);
  });
  it('a new one is a page of this site, or another website', () => {
    expect(['https://demo.example/about', 'https://www.demo.example/', 'about', 'https://maps.example/x', 'instagram.com/demo', 'price-list.pdf', 'mailto:a@b.example'].map((x) => targetOf(x, ['demo.example'])))
      .toEqual(['/about', '/', '/about', 'https://maps.example/x', 'https://instagram.com/demo', '/price-list.pdf', 'mailto:a@b.example']);
  });
  it('lines from a table, a .htaccess and by hand; what cannot be is marked', () => {
    const text = ['Old,New', '/a.html,/a', 'Redirect 302 /b.html https://demo.example/b', '/c -> /c-new', '# a note', '', '"/d"\t"/d-new"', '/e', '/f /f/', '/a.html;/a2'].join('\n');
    expect(readLines(text, ['demo.example']).map(({ from, to, code, problem }) => [from, to, code, problem])).toEqual([
      ['/a.html', '/a', 301, 'twice'], ['/b.html', '/b', 302, undefined], ['/c', '/c-new', 301, undefined], ['/d', '/d-new', 301, undefined], ['/e', '', 301, 'noTarget'], ['/f', '/f/', 301, 'same'], ['/a.html', '/a2', 301, undefined],
    ]);
  });
});

const page = (id: string, title: string, path: string) => ({ id, locale: 'en', slug: id, title, status: 'published', path, group: id, sections: [] });
const PAGES = { pages: [page('home', 'Start', '/'), page('prices', 'Price list', '/prices')] };
const open = (redirects: object[], answers: Record<string, unknown> = {}) => stage(<Redirects />, { route: 'redirects', domains: ['demo.example'], answers: { 'pages.list': PAGES, 'redirects.list': { redirects }, 'history.list': { snapshots: [{ id: 1, createdAt: '2027-01-01T00:00:00Z', actor: 'Sam', message: '', published: true }] }, ...answers } });
const line = (from: string) => screen.getByText(from, { selector: '.redir-a' }).closest('li')!;

it('one is added in one line, with the page chosen by its name; typed text is not lost unasked', async () => {
  const { sent } = open([]);
  await screen.findByText('No redirects yet');
  write(screen.getByLabelText('Old address'), 'https://demo.example/old-prices.html');
  const left = mayLeave();
  await screen.findByText(/^Leave without saving/);
  await press('Cancel');
  expect(await left).toBe(false);
  const to = screen.getByRole('combobox', { name: 'Leads to' }) as HTMLInputElement;
  fireEvent.focus(to);
  write(to, 'price');
  fireEvent.keyDown(to, { key: 'ArrowDown' });
  expect(to.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: /Price list/ }).id);
  fireEvent.keyDown(to, { key: 'Enter' });
  expect(to.value).toBe('/prices');
  await press('Add');
  await waitFor(() => expect(sent('redirects.set')).toEqual([{ from: '/old-prices.html', to: '/prices', code: 301 }]));
  await waitFor(async () => expect(await mayLeave()).toBe(true));
});

it('says when the old address already leads somewhere, or is a page', async () => {
  open([{ from: '/old', to: '/prices', code: 301 }]);
  await screen.findByText('/old');
  write(screen.getByLabelText(/^Old address/), '/old/');
  expect(screen.getByText('This address already leads to /prices. Saving replaces that.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Replace' })).toBeTruthy();
  write(screen.getByLabelText(/^Old address/), '/prices');
  expect(screen.getByText(/^The page “Price list” is at this address/)).toBeTruthy();
});

it('many at once: what each line does is seen first, and what the server refuses stays to be repaired', async () => {
  const { sent } = open([{ from: '/a', to: '/', code: 301 }], { batch: ({ ops }: any) => ({ results: ops.map((o: any) => (o.input.from === '/b' ? { ok: false, error: { code: 'x', message: 'No such place.' } } : { ok: true })) }) });
  await screen.findByText('/a');
  await press('Paste many');
  const box = screen.getByLabelText(/^One redirect in each line/) as HTMLTextAreaElement;
  write(box, '/a /prices\n/b /nowhere\n/c');
  const seen = within(screen.getByRole('list', { name: 'What will be added' })).getAllByRole('listitem').map((x) => x.textContent);
  expect(seen).toEqual(['/aPrice listReplaces one', '/b/nowhereNo page there', '/cNo new address']);
  await press('Add 2 redirects');
  await screen.findByText(/No such place\./);
  expect(sent('batch')[0]).toMatchObject({ stopOnError: false, ops: [{ cmd: 'redirects.set', input: { from: '/a', to: '/prices', code: 301 } }, { input: { from: '/b' } }] });
  expect(box.value).toBe('/b /nowhere');
});

it('the check follows each of them on the live website', async () => {
  const live: Record<string, object> = { '/works': { status: 301, location: '/step' }, '/step': { status: 301, location: '/prices' }, '/prices': { status: 200 }, '/dead': { status: 301, location: '/gone' }, '/gone': { status: 404 }, '/new': { status: 404 } };
  open([{ from: '/works', to: '/step', code: 301 }, { from: '/dead', to: '/gone', code: 301 }, { from: '/new', to: '/prices', code: 301 }], { 'preview.render': ({ path }: any) => live[path] });
  await press('Check them');
  await waitFor(() => expect(['/works', '/dead', '/new'].map((x) => line(x).querySelector('.redir-s')!.textContent)).toEqual(['Works', 'No page there', 'Not on the live website']));
  await press(/^Need a look/);
  expect([...document.querySelectorAll('.redir-a')].map((x) => x.textContent)).toEqual(['/dead']);
});

it('is changed in a dialog and deleted after a question', async () => {
  const { sent } = open([{ from: '/old', to: '/', code: 302 }]);
  await press('Edit /old');
  const dialog = within(document.querySelector<HTMLElement>('dialog')!);
  write(dialog.getByRole('combobox', { name: 'Leads to' }), '/prices');
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(sent('redirects.set')).toEqual([{ from: '/old', to: '/prices', code: 302 }]));
  await press('Delete /old');
  await screen.findByText(/^Delete the redirect from \/old\?/);
  await press('Delete');
  await waitFor(() => expect(sent('redirects.delete')).toEqual([{ from: '/old' }]));
});
