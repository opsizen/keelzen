// Signing in with email and password, the page behind an invitation, and the screen People. What the server checks is in tests/people.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import en from '../src/i18n/en.json';
import { needsHttps } from '../src/screens/Login';
import { actorName } from '../src/screens/shared';

const KEY = 'f'.repeat(64);
const ANN = { id: 'per_1', name: 'Ann Miller', email: 'ann@example.com', scopes: ['admin'], site: null, version: '1' };
type Call = { method: string; url: string; headers: Record<string, string>; credentials?: string; body: any };
let calls: Call[] = [];
/** What the server answers, by command or address; a function gets the body. */
let answers: Record<string, unknown> = {};
const refuse = (status: number, code: string, more: object = {}) => ({ refuse: status, error: { code, message: `the server says ${code}`, ...more } });

beforeEach(() => {
  calls = [];
  answers = {
    '/api/commands': { commands: ['people.list', 'people.invite', 'people.update', 'site.list', 'site.create'].map((name) => ({ name, title: '', scope: 'admin', write: false })) },
    'auth.whoami': ANN, 'site.list': { sites: [{ slug: 'rose', name: 'Rose Nails', domains: [], createdAt: '2027-01-01T00:00:00Z' }] }, 'people.list': { people: [] },
    '/api/session/devices': { devices: [] },
  };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init.method ?? 'GET', url, headers: init.headers as Record<string, string>, credentials: init.credentials, body });
    const a = answers[url.replace('/api/cmd/', '')], data: any = typeof a === 'function' ? a(body) : a ?? {};
    return data.refuse ? Response.json({ ok: false, error: data.error }, { status: data.refuse }) : Response.json({ ok: true, data });
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetModules(); localStorage.clear(); sessionStorage.clear(); document.head.innerHTML = ''; location.hash = ''; });

/** The admin as the server sends it: what it knows of this browser stands in the page. */
async function open(o: { key?: string; tokensOnly?: boolean; hash?: string } = {}) {
  document.head.innerHTML = (o.key ? `<meta name="kz-session" content="${o.key}">` : '') + (o.tokensOnly ? '<meta name="kz-sign-in" content="token">' : '');
  if (o.hash) location.hash = o.hash;
  vi.resetModules();
  const { App } = await import('../src/App');
  render(<App />);
}
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const stored = () => JSON.stringify({ ...localStorage, ...sessionStorage });

describe('the sign-in page', () => {
  it('asks for email and password first, says what went wrong, and keeps the key of the session out of storage', async () => {
    sessionStorage.setItem('kz.other', 'x');
    answers['/api/session'] = ({ password }: any) => (password === 'right one' ? { key: KEY } : refuse(401, 'sign_in_failed'));
    await open();
    type('Email', ' ann@example.com ');
    type('Password', 'wrong one');
    press('Sign in');
    expect((await screen.findByRole('alert')).textContent).toBe('Email or password is wrong.');
    type('Password', 'right one');
    fireEvent.click(screen.getByLabelText('Remember on this device'));
    press('Sign in');
    await screen.findByRole('heading', { name: 'Sites' });
    expect(calls.filter((c) => c.url === '/api/session').map((c) => c.body)).toEqual([{ email: 'ann@example.com', password: 'wrong one', remember: false }, { email: 'ann@example.com', password: 'right one', remember: true }]);
    const later = calls.at(-1)!;
    expect(later).toMatchObject({ credentials: 'same-origin', headers: { 'x-keelzen-session': KEY } });
    expect(later.headers).not.toHaveProperty('authorization');
    expect(stored()).not.toMatch(/f{64}|right one|kz_/);
  });

  describe('leads', () => {
    const SITES = [{ slug: 'rose', name: 'Rose Nails', domains: ['rose.example'], createdAt: '2027-01-01T00:00:00Z' }, { slug: 'garden', name: 'Garden Club', domains: [], createdAt: '2027-01-02T00:00:00Z' }];
    /** Somebody opens the admin at `hash`, signed in as a person who may publish; the server says which website this address belongs to. */
    const enter = async (o: { site?: string; target?: string | null; sites?: typeof SITES; hash?: string }) => {
      const commands = [['site.list', 'read'], ['site.get', 'read'], ['types.list', 'read'], ...['site.create', 'site.delete', 'site.domains.add', 'site.domains.remove', 'people.list'].map((x) => [x, 'admin'])];
      answers['/api/commands'] = { commands: commands.map(([name, scope]) => ({ name, title: '', scope, write: false })) };
      answers['auth.whoami'] = { ...ANN, scopes: ['publish'], site: o.site ?? null, target: o.site ?? o.target ?? null };
      answers['site.list'] = { sites: o.site ? SITES.filter((x) => x.slug === o.site) : o.sites ?? SITES };
      answers['site.get'] = { slug: 'rose', settings: { name: 'Rose Nails', locales: ['en'], defaultLocale: 'en', timezone: 'UTC' }, domains: ['rose.example'], published: 1 };
      answers['types.list'] = { types: [] };
      await open({ key: KEY, hash: o.hash });
    };
    /** The name of the website at the top left: a button only where there are others to choose from. */
    const switcher = () => document.querySelector<HTMLElement>('.menu .switch')!;

    it('to the website of the address, with the way to the others', async () => {
      await enter({ target: 'rose' });
      await waitFor(() => expect(location.hash).toBe('#/s/rose'));
      await waitFor(() => expect(switcher()?.tagName).toBe('BUTTON'));
      fireEvent.click(switcher());
      await waitFor(() => expect([...document.querySelectorAll('.menu .drop-menu a')].map((x) => x.getAttribute('href'))).toEqual(['#/s/rose', '#/s/garden', '#/sites']));
    });
    it('to the list where the address belongs to none, without what only an admin may do', async () => {
      await enter({});
      await screen.findByRole('heading', { name: 'Sites' });
      expect((await screen.findAllByRole('link', { name: 'Open' })).map((x) => x.getAttribute('href'))).toEqual(['#/s/rose', '#/s/garden']);
      expect(screen.queryByRole('button', { name: /New site|Domain|Delete|Remove/ })).toBe(null);
      expect(screen.queryByRole('link', { name: 'People' })).toBe(null);
    });
    it.each(['', '#/sites', '#/people', '#/s/garden/pages'])('to the only website of the person, also from %j, and nothing says that there are others', async (hash) => {
      await enter({ site: 'rose', hash });
      await waitFor(() => expect(location.hash).toBe('#/s/rose'));
      await waitFor(() => expect(switcher()?.textContent).toContain('Rose Nails'));
      expect(switcher().tagName).toBe('DIV');
      expect(document.body.textContent).not.toContain('Garden');
      expect(calls.some((c) => c.url.endsWith('site.list'))).toBe(false);
    });
    it('to the only website there is, without a switch that has nothing to offer', async () => {
      await enter({ target: 'rose', sites: SITES.slice(0, 1) });
      await waitFor(() => expect(switcher()?.textContent).toContain('Rose Nails'));
      await waitFor(() => expect(calls.some((c) => c.url.endsWith('site.list'))).toBe(true));
      expect(switcher().tagName).toBe('DIV');
    });
    it('to a word about it where there is no website yet', async () => {
      await enter({ sites: [] });
      await screen.findByText('As soon as an admin creates one, you can open it here.');
      expect(screen.queryByRole('button', { name: 'New site' })).toBe(null);
    });
  });

  it.each([
    [refuse(429, 'too_many_tries', { data: { minutes: 7 } }), 'Too many tries. Try again in 7 minutes.'],
    [refuse(400, 'https_needed'), 'Passwords are only sent over https.'],
  ])('has words of its own for %j', async (answer, text) => {
    answers['/api/session'] = answer;
    await open();
    type('Email', 'ann@example.com');
    type('Password', 'x');
    press('Sign in');
    expect((await screen.findByRole('alert')).textContent).toBe(text);
  });

  it('takes an access token as the second way, or first while nobody has a password', async () => {
    await open();
    expect(screen.queryByPlaceholderText('kz_…')).toBe(null);
    press('Use a key');
    fireEvent.change(screen.getByPlaceholderText('kz_…'), { target: { value: 'kz_x' } });
    press('Sign in');
    await screen.findByRole('heading', { name: 'Sites' });
    expect(calls.at(-1)).toMatchObject({ credentials: 'omit', headers: { authorization: 'Bearer kz_x' } });
    cleanup();
    sessionStorage.clear();
    location.hash = '';
    await open({ tokensOnly: true });
    expect(screen.getByPlaceholderText('kz_…')).toBeTruthy();
    press('Use email and password');
    expect(screen.getByLabelText('Email')).toBeTruthy();
  });

  it('shows a password on request', async () => {
    await open();
    const field = () => screen.getByLabelText('Password') as HTMLInputElement;
    expect([field().type, field().autocomplete]).toEqual(['password', 'current-password']);
    press('Show');
    expect(field().type).toBe('text');
  });

  it('sends no password to an address without https, but for one\'s own computer', () => {
    const at = (url: string) => needsHttps(new URL(url) as any);
    expect(['http://rose.example', 'http://192.168.1.5:8080', 'http://localhost.example'].map(at)).toEqual([true, true, true]);
    expect(['https://rose.example', 'http://localhost:8080', 'http://127.0.0.1:8080', 'http://[::1]:8080', 'http://rose.localhost:8080'].map(at)).toEqual([false, false, false, false, false]);
  });
});

describe('a page that opens signed in', () => {
  it('takes the key out of the page, and forgets a token that was kept', async () => {
    localStorage.setItem('kz.token', 'kz_old');
    await open({ key: KEY });
    await screen.findByRole('heading', { name: 'Sites' });
    expect(document.querySelector('meta[name="kz-session"]')).toBe(null);
    expect(calls.every((c) => c.headers['x-keelzen-session'] === KEY && !c.headers.authorization)).toBe(true);
    press('Ann Miller'); // the menu of the person, in the bar
    answers['/api/session'] = {};
    press('Sign out');
    await screen.findByLabelText('Password');
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', url: '/api/session' });
    expect(stored()).not.toContain('kz_old');
  });

  it('stays signed in when the server does not hear the sign-out, and says so', async () => {
    await open({ key: KEY });
    await screen.findByRole('heading', { name: 'Sites' });
    answers['/api/session'] = refuse(500, 'internal');
    press('Ann Miller');
    press('Sign out');
    await screen.findByText(/the server says internal/);
    expect(screen.getByRole('heading', { name: 'Sites' })).toBeTruthy();
  });

  it('goes to the sign-in page when the session ends', async () => {
    await open({ key: KEY });
    await screen.findByRole('heading', { name: 'Sites' });
    answers['people.list'] = refuse(401, 'unauthorized');
    fireEvent.click(screen.getAllByRole('link', { name: 'People' })[0]!);
    location.hash = '#/people';
    expect((await screen.findByRole('alert')).textContent).toBe('You are signed out. Please sign in again.');
  });

  it('lists the devices, and signs out on one or on all others', async () => {
    const device = { signedInAt: '2027-01-01T00:00:00Z', lastSeenAt: '2027-01-01T00:00:00Z', expiresAt: '2027-02-01T00:00:00Z' };
    answers['/api/session/devices'] = { devices: [{ ...device, id: 'ses_1', name: 'Chrome, Windows', here: true }, { ...device, id: 'ses_2', name: '', here: false }] };
    await open({ key: KEY });
    await screen.findByRole('heading', { name: 'Sites' });
    press('Ann Miller');
    press('Your account');
    expect((await screen.findByText('Unknown device')).closest('li')!.textContent).toContain('Sign out');
    expect(screen.getByText('Chrome, Windows').closest('li')!.textContent).toContain('this device');
    fireEvent.click(screen.getByText('Unknown device').closest('li')!.querySelector('button')!);
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/session/devices/ses_2')).toBe(true));
    press('Sign out everywhere else');
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/session/devices/others')).toBe(true));
  });
});

describe('an invitation', () => {
  const hash = '#/invite/kzi_secret';
  it('says who it is for, refuses a weak password in words, and leads into the admin', async () => {
    answers['/api/invitation'] = { name: 'Ann Miller', email: 'ann@example.com', again: false, site: 'Rose Nails' };
    answers['/api/invitation/accept'] = ({ password }: any) => (password.length < 12 ? refuse(400, 'password_short', { field: 'password' }) : { key: KEY });
    await open({ hash });
    await screen.findByText(/Hello Ann Miller, you now have access to the website Rose Nails\./);
    expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('ann@example.com');
    expect((screen.getByLabelText(/New password/) as HTMLInputElement).autocomplete).toBe('new-password');
    type(/New password/, 'short');
    press('Save and sign in');
    expect(await screen.findByText(en['invite.err.short'])).toBeTruthy();
    expect(location.hash).toBe(hash);
    type(/New password/, 'three red bicycles under water');
    press('Save and sign in');
    await screen.findByRole('heading', { name: 'Sites' });
    expect(calls.find((c) => c.url === '/api/invitation')).toMatchObject({ method: 'POST', body: { token: 'kzi_secret' } });
    expect(calls.every((c) => !c.url.includes('kzi_'))).toBe(true);
    expect(location.href).not.toContain('kzi_');
  });

  it('that was used or is too old says what to do now', async () => {
    answers['/api/invitation'] = refuse(410, 'invitation_ended');
    await open({ hash });
    await screen.findByRole('heading', { name: 'This link does not work any more' });
    press('Sign in');
    expect(await screen.findByLabelText('Password')).toBeTruthy();
  });

  it('warns when somebody else is signed in on this device', async () => {
    answers['/api/invitation'] = { name: 'Bo', email: 'bo@example.com', again: true, site: 'Rose Nails' };
    await open({ hash, key: KEY });
    await screen.findByText(/choose a new password/);
    expect(screen.getByText(en['invite.signedIn'])).toBeTruthy();
  });
});

describe('the screen People', () => {
  const bo = { id: 'per_2', name: 'Bo', email: 'bo@example.com', role: 'publish', site: 'rose', hasPassword: true, devices: 1, lastSeenAt: '2027-01-01T00:00:00Z' };
  const link = 'https://rose.example/admin/#/invite/kzi_new';
  const start = async () => {
    answers['people.list'] = { people: [bo, { ...bo, id: 'per_1', name: 'Ann Miller', email: 'ann@example.com', role: 'admin', site: null }] };
    await open({ key: KEY, hash: '#/people' });
    await screen.findByText('Bo');
  };
  const sent = (name: string) => calls.filter((c) => c.url === `/api/cmd/${name}`).map((c) => c.body);

  it('invites, puts a refusal at its field, and shows the link with what became of the email', async () => {
    await start();
    expect(screen.getByText('Ann Miller', { selector: 'td b' }).closest('td')!.textContent).toContain('you');
    press('Invite a person');
    type(/^Name/, 'Cy');
    type(/^Email/, 'bo@example.com');
    answers['people.invite'] = ({ email }: any) => (email === 'bo@example.com' ? refuse(400, 'person_exists', { field: 'email' }) : { person: { ...bo, name: 'Cy' }, link, expiresAt: '2027-01-08T00:00:00Z', mail: { sent: false, why: 'off' } });
    press('Make the link');
    expect((await screen.findByText(en['people.taken'])).closest('.field')!.textContent).toContain('Email');
    type(/^Email/, 'cy@example.com');
    press('Make the link');
    expect(await screen.findByText(link)).toBeTruthy();
    expect(screen.getByText(en['people.mailOff'])).toBeTruthy();
    expect(sent('people.invite').at(-1)).toEqual({ name: 'Cy', email: 'cy@example.com', role: 'content', site: 'rose', send: true }); // the smaller right, until somebody chooses another
  });

  it('binds nobody who becomes an admin to one website', async () => {
    await start();
    press('Edit Bo');
    fireEvent.click(screen.getByRole('radio', { name: /^Admin/ }));
    expect((screen.getByLabelText('Website') as HTMLSelectElement).disabled).toBe(true);
    press('Save');
    await waitFor(() => expect(sent('people.update')).toEqual([{ id: 'per_2', role: 'admin', site: null }]));
  });

  it('corrects a name and sends nothing else: somebody else may have changed the role meanwhile', async () => {
    await start();
    press('Edit Bo');
    fireEvent.change(await screen.findByDisplayValue('Bo'), { target: { value: 'Bob ' } });
    press('Save');
    await waitFor(() => expect(sent('people.update')).toEqual([{ id: 'per_2', name: 'Bob' }]));
  });

  it('asks before a new link for somebody who has a password, before signing out everywhere and before removing', async () => {
    await start();
    answers['people.invite'] = { person: bo, link, expiresAt: '2027-01-08T00:00:00Z', mail: { sent: true, to: bo.email } };
    fireEvent.click(screen.getAllByRole('button', { name: 'New link' })[0]!);
    expect(await screen.findByText(/The old password works until then/)).toBeTruthy();
    expect(sent('people.invite')).toEqual([]);
    fireEvent.click(screen.getAllByRole('button', { name: 'New link' }).at(-1)!);
    expect(await screen.findByText('The link was sent to bo@example.com.')).toBeTruthy();
    press('Done');
    for (const [button, cmd] of [['Sign out everywhere', 'people.signOut'], ['Remove', 'people.remove']] as const) {
      press('Edit Bo');
      press(button);
      await screen.findByText(new RegExp(cmd === 'people.remove' ? 'Remove Bo\\?' : 'Sign Bo out'));
      expect(sent(cmd)).toEqual([]);
      fireEvent.click(screen.getAllByRole('button', { name: button }).at(-1)!);
      await waitFor(() => expect(sent(cmd)).toEqual([{ id: 'per_2' }]));
      await waitFor(() => expect(document.querySelector('dialog')).toBe(null));
    }
  });
});

it('the journal shows the name of a person without the id', () => {
  expect([actorName('Ann Miller (per_0123456789ab)'), actorName('ChatGPT (Ann Miller) (app_01)')]).toEqual(['Ann Miller', 'ChatGPT (Ann Miller)']);
});

it('the preview of a page in the admin never has scripts and this origin together: those of the site could use the admin around it', async () => {
  const { Preview } = await import('../src/ui/Preview'), { stage } = await import('./stage');
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  stage(<Preview site="demo" path="/blog/a" version={1} typed={{ id: 'a' }} />);
  const may = () => document.querySelector('iframe')!.getAttribute('sandbox')!.split(' ');
  expect(may()).toEqual(['allow-same-origin']);
  press('As a visitor');
  expect(may()).toEqual(['allow-scripts']);
});
