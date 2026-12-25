// Fonts and scripts of the site on the Design screen: what an admin can do, and what everybody else sees.
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError, type Scope } from '../src/lib/api';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import { FontFiles, Scripts } from '../src/screens/SiteFiles';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';
import { useUndoBar } from '../src/ui/UndoBar';

afterEach(cleanup);

const logo = { id: 'my-logo', elements: ['my-logo', 'my-mark'], everywhere: false, description: 'Logo that moves', bytes: 32_000, by: 'Kim', at: '2026-05-04T08:00:00.000Z', live: false };
const COMMANDS: [string, Scope][] = [['scripts.list', 'read'], ['scripts.get', 'admin'], ['scripts.set', 'admin'], ['scripts.delete', 'admin'], ['fonts.list', 'read'], ['fonts.upload', 'design'], ['fonts.delete', 'design']];

/** The list with the way back that its screen has. */
const Bar = ({ of: List }: { of: (x: Pick<ReturnType<typeof useUndoBar>, 'command'>) => React.ReactNode }) => { const { command, bar } = useUndoBar(() => {}); return <>{List({ command })}{bar}</>; };

function open(ui: React.ReactNode, scope: Scope, answer: (name: string, input: any) => unknown) {
  const sent: [string, any][] = [];
  const call = async (name: string, input: any = {}): Promise<any> => { sent.push([name, input]); return answer(name, input); };
  const settings = { name: 'Demo', locales: ['en'], defaultLocale: 'en', timezone: 'UTC' };
  const site: SiteState = { slug: 'demo', info: { slug: 'demo', settings, domains: [], published: 1 }, types: [], error: undefined, reload: () => {}, renew: async () => {}, epoch: 0, locale: 'en', setLocale: () => {}, call };
  const session = makeSession({ id: 't', name: 'n', scopes: [scope], site: null }, COMMANDS.map(([name, s]) => ({ name, title: '', scope: s, write: true })), () => {});
  render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}>{ui}</SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
  return sent;
}

it('a key without admin sees that there is a script, its size and who set it, and can change nothing', async () => {
  const sent = open(<Bar of={(x) => <Scripts {...x} />} />, 'publish', () => ({ scripts: [logo] }));
  const row = (await screen.findByText('my-logo')).closest('li')!;
  expect(row.textContent).toMatch(/Not live yet.*Logo that moves.*<my-logo> <my-mark>.*3[12](\.\d)? kB.*Kim/);
  expect(screen.queryAllByRole('button')).toEqual([]);
  screen.getByText('Only an admin can add, change or delete scripts.');
  expect(sent.map(([name]) => name).sort()).toEqual(['revisions.list', 'scripts.list']);
});

it('an admin changes the code, and an error of the server stands beside its field', async () => {
  let refused = true, stored = 'old()';
  const sent = open(<Bar of={(x) => <Scripts {...x} />} />, 'admin', (name) => {
    if (name === 'scripts.get') return { code: stored };
    if (name === 'scripts.set' && refused) { refused = false; throw new ApiError({ code: 'element_taken', message: 'Words for agents', field: 'elements', data: { script: 'logo', element: 'my-logo' } }); }
    return name === 'scripts.list' ? { scripts: [logo] } : {};
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Edit my-logo' }));
  fireEvent.change(await screen.findByDisplayValue('old()'), { target: { value: 'next()' } });
  const save = screen.getByRole('button', { name: 'Save' });
  fireEvent.submit(document.querySelector('#set-script')!);
  expect((await screen.findByText(/^The script “logo” already has the element my-logo/)).closest('.field')).not.toBe(null);
  expect(save.closest('dialog')).not.toBe(null);
  // Somebody took a change back meanwhile: the code from before does not come back unasked.
  stored = 'older()';
  const sets = () => sent.filter(([name]) => name === 'scripts.set').length;
  fireEvent.submit(document.querySelector('#set-script')!);
  fireEvent.click(await screen.findByRole('button', { name: 'Overwrite' }));
  await waitFor(() => expect(sets()).toBe(2));
  await waitFor(() => expect(document.querySelector('dialog')).toBe(null));
  expect(sent.filter(([name]) => name === 'scripts.set').at(-1)![1]).toEqual({ id: 'my-logo', code: 'next()', everywhere: false, elements: ['my-logo', 'my-mark'], description: 'Logo that moves' });
});

it('font files go up one by one under one name', async () => {
  let shown: unknown;
  const sent = open(<Bar of={(x) => <FontFiles fonts={[{ id: 'inter', family: 'Inter', category: 'sans-serif', weights: [400] }]} onChange={(f) => { shown = f; }} {...x} />} />, 'design', (name) => (name === 'fonts.list' ? { fonts: ['new list'] } : {}));
  screen.getByText('No fonts of its own');
  fireEvent.click(screen.getByRole('button', { name: 'Add font files' }));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.change(dialog.getByLabelText(/^Files/), { target: { files: [new File(['a'], 'Brand Sans-latin-variable.woff2'), new File(['b'], 'Brand Sans-vietnamese.woff2')] } });
  expect((dialog.getByLabelText(/^Short name/) as HTMLInputElement).value).toBe('brand-sans');
  fireEvent.submit(document.querySelector('#add-font')!);
  await waitFor(() => expect(shown).toEqual(['new list']));
  expect(sent.filter(([name]) => name === 'fonts.upload').map(([, input]) => input)).toEqual([{ family: 'brand-sans', data: btoa('a') }, { family: 'brand-sans', data: btoa('b') }]);
});
