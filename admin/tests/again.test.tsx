// The key runs out while somebody types: the screen stays with the text in it, and the sign-in lies over it. Also: several questions at once.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../src/App';
import { forgetMe, tokenStore } from '../src/lib/api';
import { replaceRoute } from '../src/lib/router';
import { ConfirmProvider, useConfirm } from '../src/ui/kit';

const PAGE = { id: 'about', locale: 'en', slug: 'about', title: 'About', status: 'published', path: '/about', group: 'about', seo: {}, sections: [], sectionOutlines: [], translations: [], updatedAt: 'v1' };
const SITE = { slug: 'demo', settings: { name: 'Demo', locales: ['en'], defaultLocale: 'en', timezone: 'UTC' }, domains: [], published: 1 };
const COMMANDS = ['pages.list', 'pages.get', 'pages.update', 'pages.create', 'seo.set', 'site.get'].map((name) => ({ name, title: '', scope: 'read', write: !/\.(get|list)$/.test(name) }));

// Its frame would ask a real server.
vi.mock('../src/ui/Preview', () => ({ Preview: () => null }));

/** A server with these keys: each opens every site (null) or one. Ann signs in with a password, for the site `ann.site`. */
function serve(keys: Record<string, string | null>) {
  const saved: unknown[] = [];
  const ann = { site: 'demo', signedOut: 0 };
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    const headers = init.headers as Record<string, string>;
    const key = /^Bearer (.+)/.exec(headers.authorization ?? '')?.[1] ?? headers['x-keelzen-session'] ?? '';
    const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (path === '/api/session' && init.method === 'POST') {
      if (JSON.parse(String(init.body)).password !== 'three odd words') return answer(401, { ok: false, error: { code: 'sign_in_failed', message: 'No.' } });
      keys['page-key'] = ann.site;
      return answer(200, { ok: true, data: { key: 'page-key' } });
    }
    if (path === '/api/session') { ann.signedOut++; delete keys['page-key']; return answer(200, { ok: true, data: {} }); }
    if (!(key in keys)) return answer(401, { ok: false, error: { code: 'unauthorized', message: 'Missing or invalid bearer token.' } });
    const name = path.replace('/api/cmd/', '');
    if (name === 'pages.update') saved.push(JSON.parse(String(init.body)));
    const data: Record<string, unknown> = { 'auth.whoami': { id: key, name: key, scopes: ['admin'], site: keys[key] }, '/api/commands': { commands: COMMANDS }, 'site.get': SITE, 'types.list': { types: [] }, 'pages.list': { pages: [PAGE] }, 'pages.get': PAGE, 'pages.update': PAGE };
    return answer(200, { ok: true, data: data[name] ?? {} });
  });
  return { saved, keys, ann };
}
const open = (hash: string) => { replaceRoute(hash); tokenStore.set('old', false); render(<App />); };
/** The title of the page: it is in its details, beside the page itself. */
const title = async () => {
  const tab = await screen.findByRole('tab', { name: 'Page details' });
  if (tab.getAttribute('aria-selected') !== 'true') fireEvent.click(tab);
  return screen.findByLabelText<HTMLInputElement>('Title');
};
const save = async () => fireEvent.click((await screen.findAllByRole('button', { name: /^Save/ }))[0]!);
const over = () => document.querySelector<HTMLElement>('dialog.over');
const signIn = async (key: string) => {
  await waitFor(() => expect(over()).toBeTruthy());
  fireEvent.change(within(over()!).getByLabelText(/^Key/), { target: { value: key } });
  fireEvent.click(within(over()!).getByRole('button', { name: 'Sign in' }));
};

afterEach(() => { cleanup(); replaceRoute('#/'); forgetMe(); vi.unstubAllGlobals(); });

describe('the key runs out', () => {
  it('unsaved text is still there after signing in again, and can be saved', async () => {
    const { keys, saved } = serve({ old: null });
    open('#/s/demo/pages/about');
    fireEvent.change(await title(), { target: { value: 'About our shop' } });
    delete keys.old;
    keys.new = 'demo';
    await save();
    await signIn('wrong');
    await within(over()!).findByText(/This key does not work/);
    expect((await title()).value).toBe('About our shop');
    await signIn('new');
    await waitFor(() => expect(over()).toBe(null));
    expect((await title()).value).toBe('About our shop');
    await save();
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ title: 'About our shop' });
    expect(tokenStore.get()).toBe('new');
  });

  it('a key for another site does not take the text away', async () => {
    const { keys } = serve({ old: null });
    open('#/s/demo/pages/about');
    fireEvent.change(await title(), { target: { value: 'Mine' } });
    delete keys.old;
    keys.other = 'rose';
    await save();
    await signIn('other');
    await within(over()!).findByText(/belongs to the website “rose”/);
    expect((await title()).value).toBe('Mine');
    expect(location.hash).toBe('#/s/demo/pages/about');
  });

  it('with email and password it goes on too, only on the same site', async () => {
    const { keys, saved, ann } = serve({ old: null });
    open('#/s/demo/pages/about');
    fireEvent.change(await title(), { target: { value: 'About our shop' } });
    delete keys.old;
    ann.site = 'rose';
    await save();
    await waitFor(() => expect(over()?.querySelector('input')).toBeTruthy());
    const its = () => within(over()!);
    fireEvent.click(its().getByRole('button', { name: /password/ }));
    const enter = (password: string) => {
      fireEvent.change(its().getByLabelText('Email'), { target: { value: 'ann@example.com' } });
      fireEvent.change(over()!.querySelector('input[name=password]')!, { target: { value: password } });
      fireEvent.click(its().getByRole('button', { name: 'Sign in' }));
    };
    enter('wrong');
    await its().findByText('Email or password is wrong.');
    enter('three odd words');
    await its().findByText(/belongs to the website “rose”/);
    expect(ann.signedOut).toBe(1);
    ann.site = 'demo';
    enter('three odd words');
    await waitFor(() => expect(over()).toBe(null));
    expect((await title()).value).toBe('About our shop');
    await save();
    await waitFor(() => expect(saved).toHaveLength(1));

    // The session ends as well: this time the password is asked for first.
    fireEvent.change(await title(), { target: { value: 'Again' } });
    delete keys['page-key'];
    await save();
    await waitFor(() => expect(over()?.querySelector('input[type=email]')).toBeTruthy());
    enter('three odd words');
    await waitFor(() => expect(over()).toBe(null));
    expect((await title()).value).toBe('Again');
  });

  it('leaving asks before the text is lost, and shows the sign-in page alone', async () => {
    const { keys } = serve({ old: null });
    open('#/s/demo/pages/about');
    fireEvent.change(await title(), { target: { value: 'Mine' } });
    delete keys.old;
    await save();
    await waitFor(() => expect(over()?.querySelector('input')).toBeTruthy());
    fireEvent(over()!, new Event('cancel', { cancelable: true }));
    fireEvent.click(await screen.findByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(over()).toBe(null));
    expect(screen.queryByLabelText('Title')).toBe(null);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  });

  it('without unsaved text the sign-in page comes as before', async () => {
    const { keys } = serve({ old: null });
    open('#/s/demo/pages/about');
    await title();
    delete keys.old;
    location.hash = '#/s/demo/pages';
    await screen.findByRole('button', { name: 'Sign in' });
    expect(over()).toBe(null);
    expect(document.querySelector('.app')).toBe(null);
  });
});

describe('several questions', () => {
  function Ask({ name, answers }: { name: string; answers: string[] }) {
    const confirm = useConfirm();
    return <button type="button" onClick={async () => { answers.push(`${name} ${await confirm(`${name}?`, { ok: `${name} it` })}`); }}>{name}</button>;
  }
  const ask = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  it('a second one lies over the first, and each gets its own answer', async () => {
    const answers: string[] = [];
    render(<ConfirmProvider><Ask name="Overwrite" answers={answers} /><Ask name="Leave" answers={answers} /></ConfirmProvider>);
    ask('Overwrite');
    ask('Leave');
    expect([...document.querySelectorAll('dialog p')].map((p) => p.textContent)).toEqual(['Overwrite?', 'Leave?']);
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' }).at(-1)!);
    await waitFor(() => expect(answers).toEqual(['Leave false']));
    ask('Overwrite it');
    await waitFor(() => expect(answers).toEqual(['Leave false', 'Overwrite true']));
    expect(document.querySelector('dialog')).toBe(null);
  });

  it('the question of a screen that is gone counts as cancelled', async () => {
    const answers: string[] = [];
    const page = (shown: boolean) => <ConfirmProvider>{shown && <Ask name="Overwrite" answers={answers} />}</ConfirmProvider>;
    const { rerender } = render(page(true));
    ask('Overwrite');
    rerender(page(false));
    await waitFor(() => expect(answers).toEqual(['Overwrite false']));
    expect(document.querySelector('dialog')).toBe(null);
  });
});
