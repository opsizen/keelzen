// A dialog that creates something says a refusal of the server itself: at the field it is about, in words for a person. The words of the
// server are for agents, and a message on the page would lie behind the dialog.
import { useLayoutEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { api, ApiError, type ErrorBody } from '../src/lib/api';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import ArticleEditor from '../src/screens/ArticleEditor';
import Records from '../src/screens/Records';
import PageEdit from '../src/screens/PageEdit';
import Pages from '../src/screens/Pages';
import Sites from '../src/screens/Sites';
import type { ItemType } from '../src/screens/shared';
import { FormModal } from '../src/ui/FormModal';
import { MediaPicker } from '../src/ui/Pictures';
import { ConfirmProvider, Field, ToastProvider } from '../src/ui/kit';
import { stage } from './stage';

vi.mock('../src/ui/BodyEditor', () => ({ default: ({ label }: { label: string }) => <textarea aria-label={label} /> }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const team = { id: 'team', name: 'Team', url: '/team/{slug}', fields: [{ name: 'role', label: 'Role', type: 'text', required: true }] } as ItemType;
const posts = { id: 'posts', name: 'Article', kind: 'article', url: '/blog/{slug}', fields: [{ name: 'body', label: 'Text', type: 'richtext', required: true }] } as ItemType;
const services = { id: 'services', locale: 'en', slug: 'services', title: 'Services', status: 'published', path: '/services', group: 'services', seo: {}, sections: [], translations: [], updatedAt: 'v1' };

/** What `validate` and `publish.pending` answer. */
const REPORT = {
  ok: true, errors: [], checked: { routes: 2, sections: 1 }, live: null, snapshots: [], added: [], changed: [], removed: [], revisions: [], review: 'r',
  warnings: [{ code: 'duplicate_path', where: 'page:x', message: 'The page "x" cannot be opened.', fix: 'Give one of them another address (pages.update {"id":"x","slug":"…"}).' }, { code: 'no_alt', where: 'section:s', message: 'A picture has no text.', fix: 'Add alt.' }],
};

/** A screen on a server that refuses `command` with `error` until `allow()`. */
function open(ui: React.ReactNode, command: string, error: ErrorBody) {
  let refused = true;
  const sent: any[] = [];
  const call = async (name: string, input?: unknown): Promise<any> => {
    if (name === command) {
      sent.push(input);
      if (refused) throw new ApiError(error);
      return { id: 'new', token: 'kz_new' };
    }
    if (name === 'pages.get') return { ...services, path: null, sectionOutlines: [] };
    return { ...REPORT, pages: [services], entries: [], tokens: [], types: [team], media: [], sites: [{ slug: 'demo', name: 'Demo', createdAt: '2027-01-31T00:00:00Z', domains: [] }] };
  };
  vi.spyOn(api, 'call').mockImplementation(call as typeof api.call);
  const commands = ['pages.create', 'pages.translate', 'pages.update', 'entries.create', 'site.create', 'site.domains.add', 'auth.tokens.create', 'media.upload'];
  const session = makeSession({ id: 't', name: 'n', scopes: ['admin'], site: null }, commands.map((name) => ({ name, title: '', scope: 'admin' as const, write: true })), () => {});
  const site: SiteState = { slug: 'demo', info: { slug: 'demo', settings: { name: 'Demo', locales: ['en', 'vi'], defaultLocale: 'en', timezone: 'UTC' }, domains: [], published: 1 }, types: [team, posts], error: undefined, reload: () => {}, renew: async () => {}, epoch: 0, locale: 'en', setLocale: () => {}, call };
  render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}>{ui}</SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
  return { sent, allow: () => { refused = false; } };
}
const press = async (name: string | RegExp) => fireEvent.click((await screen.findAllByRole('button', { name }))[0]!);
const dialog = () => within(document.querySelector<HTMLElement>('dialog')!);
const field = (label: string) => dialog().getByLabelText(new RegExp(`^${label}`)) as HTMLInputElement;
const write = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const send = () => fireEvent.submit(document.querySelector('dialog form')!);

const holder = (kind: 'page' | 'entry', title: string) => ({ holder: { kind, id: 'x', title } });
const FOR_AGENTS = { message: 'Words for agents.', fix: 'Call a.command {json}.' };
const newPage = async () => { await press('New page'); write('Title', 'What we do'); write('Address', 'services'); };
const newEntry = async () => { await press('New entry'); write('Name', 'Robin'); write('Role', 'Gardener'); };
const newSite = async () => { await press('New site'); write('Name', 'Another shop'); };
const newDomain = async () => { await press('Domain'); write('Domain', 'example.com'); };

describe('a refusal is said at the field of the dialog', () => {
  it.each<[string, React.ReactNode, () => Promise<void>, string, Partial<ErrorBody> & { code: string }, string, string]>([
    ['New page, the address of a page', <Pages />, newPage, 'pages.create', { code: 'slug_taken', field: 'slug', data: holder('page', 'Services') }, 'Address', 'The page “Services” has this address already.'],
    ['New page, the address of an article', <Pages />, newPage, 'pages.create', { code: 'address_taken', field: 'slug', data: { path: '/services', ...holder('entry', 'Our services') } }, 'Address', 'The entry “Our services” has this address already.'],
    ['New page, an address of the server', <Pages />, newPage, 'pages.create', { code: 'address_reserved', field: 'slug' }, 'Address', 'Keelzen uses this address itself.'],
    ['New page, a slug with a wrong letter', <Pages />, newPage, 'pages.create', { code: 'invalid_input', field: 'slug', data: [{ field: 'slug', message: 'Slug: lowercase …' }] }, 'Address', 'Use only the letters a to z, digits and hyphens'],
    ['a translation', <Pages />, async () => { await press('“Services” in Vietnamese'); write('Address', 'dich-vu'); }, 'pages.translate', { code: 'slug_taken', field: 'slug', data: holder('page', 'Dịch vụ') }, 'Address', 'The page “Dịch vụ” has this address already.'],
    ['New entry, the address of an entry', <Records type={team} />, newEntry, 'entries.create', { code: 'slug_taken', field: 'slug', data: holder('entry', 'Robin R.') }, 'Address', 'The entry “Robin R.” has this address already.'],
    ['New entry, a whole address that an entry has', <Records type={team} />, async () => { await newEntry(); write('Address', '/people/robin/'); }, 'entries.create', { code: 'address_taken', field: 'path', data: { path: '/people/robin', ...holder('entry', 'Robin R.') } }, 'Address', 'The entry “Robin R.” has this address already.'],
    ['New entry, a whole address of another language', <Records type={team} />, async () => { await newEntry(); write('Address', '/vi/robin'); }, 'entries.create', { code: 'address_language', field: 'path', data: { path: '/vi/robin', starts: '/vi/' } }, 'Address', 'Addresses that start with /vi/ are for another language.'],
    ['New entry, a required field', <Records type={team} />, newEntry, 'entries.create', { code: 'field_required', field: 'fields.role' }, 'Role', 'Fill in this field.'],
    ['New site, the id of a site', <Sites />, newSite, 'site.create', { code: 'site_exists', field: 'slug' }, 'Site id', 'Another site has this id already.'],
    ['New site, the domain of a site', <Sites />, newSite, 'site.create', { code: 'domain_taken', field: 'domain', data: { site: 'demo' } }, 'Domain', 'The site “demo” has this domain already.'],
    ['New site, a wrong currency', <Sites />, newSite, 'site.create', { code: 'invalid_input', field: 'currency', data: [{ field: 'currency', message: 'Invalid string' }] }, 'Currency', 'Use a code of three letters'],
    ['New site, a wrong language', <Sites />, newSite, 'site.create', { code: 'invalid_input', field: 'locales.0', data: [{ field: 'locales.0', message: 'Locale: a BCP 47 …' }] }, 'Languages', 'Use language codes like en, vi or es-MX'],
    ['a domain that another site has', <Sites />, newDomain, 'site.domains.add', { code: 'domain_taken', field: 'domain', data: { site: 'rose' } }, 'Domain', 'The site “rose” has this domain already.'],
    ['a domain that is none', <Sites />, newDomain, 'site.domains.add', { code: 'invalid_domain', field: 'domain' }, 'Domain', 'This is not a domain.'],
  ])('%s', async (_name, ui, fill, command, error, label, says) => {
    const { sent, allow } = open(ui, command, { ...FOR_AGENTS, ...error });
    await fill();
    send();
    const text = await dialog().findByText((t) => t.startsWith(says));
    const at = text.closest('.field')!;
    expect(at.classList.contains('has-err')).toBe(true);
    expect(at.contains(field(label))).toBe(true);
    expect(document.activeElement).toBe(field(label));
    expect(document.querySelectorAll('.has-err')).toHaveLength(1);
    // Nowhere the words for agents, nor a second message behind the dialog.
    expect(document.body.textContent).not.toMatch(/Words for agents|a\.command/);
    expect(document.querySelector('.toast')).toBe(null);

    allow();
    send();
    await waitFor(() => expect(sent).toHaveLength(2));
    await waitFor(() => expect(document.querySelector('dialog form')).toBe(null));
  });
});

it('the focus is at the field in the same step as the message, so a slow computer sends no key elsewhere', async () => {
  const fields: unknown[] = [];
  const Form = () => {
    const [errs, setErrs] = useState<Record<string, string>>({});
    // Runs before the page can change again, and before every plain effect.
    useLayoutEffect(() => { if (errs.slug) fields.push(document.activeElement?.id); }, [errs]);
    return <FormModal title="New" dirty={false} onClose={() => {}} errs={errs} footer={<button type="button" onClick={() => setErrs({ slug: 'Taken.' })}>Create</button>}><Field label="Title"><input autoFocus /></Field><Field label="Slug" error={errs.slug}><input id="slug" /></Field></FormModal>;
  };
  render(<ConfirmProvider><Form /></ConfirmProvider>);
  await press('Create');
  expect(fields).toEqual(['slug']);
});

describe('a refusal that belongs to no field is said at the top of the dialog', () => {
  it.each<[string, React.ReactNode, () => Promise<void>, string]>([
    ['New page', <Pages />, newPage, 'pages.create'], ['New entry', <Records type={team} />, newEntry, 'entries.create'], ['New site', <Sites />, newSite, 'site.create'],
    ['Domain', <Sites />, newDomain, 'site.domains.add'],
  ])('%s', async (_name, ui, fill, command) => {
    open(ui, command, { code: 'network', message: 'Could not reach the server.', fix: 'Check the connection and try again.' });
    await fill();
    send();
    const alert = await dialog().findByRole('alert');
    expect(alert.textContent).toBe('Your website does not answer. Check your internet connection, then try again.');
    expect(document.activeElement).toBe(alert);
    expect(document.querySelector('.toast')).toBe(null);
  });

  it('a picture that cannot be uploaded, or is of a kind that does not fit here', async () => {
    const file = (name: string, size = 10) => { const f = new File(['x'], name, { type: 'image/png' }); Object.defineProperty(f, 'size', { value: size }); return f; };
    const { allow } = open(<MediaPicker onPick={() => {}} onClose={() => {}} types={['image/jpeg']} />, 'media.upload', { code: 'invalid_media', message: 'The file is damaged.' });
    const choose = async (f: File) => { await screen.findByText(/^Choose a picture/); fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [f] } }); };
    await choose(file('big.png', 1e9));
    expect((await dialog().findByRole('alert')).textContent).toContain('15 MB at most');
    await choose(file('a.png'));
    await waitFor(() => expect(dialog().getByRole('alert').textContent).toContain('The file is damaged.'));
    expect(document.querySelector('.toast.bad')).toBe(null);
    allow();
  });
});

it('a site is created without a currency unless the person names one', async () => {
  const { sent, allow } = open(<Sites />, 'site.create', { code: 'network', message: 'No.' });
  await newSite();
  send();
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).not.toHaveProperty('currency');
  await dialog().findByRole('alert');
  write('Currency', 'eur');
  allow();
  send();
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1].currency).toBe('EUR');
});

it('another website begins in the language of the browser', async () => {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['de-AT', 'de', 'en']);
  const { sent, allow } = open(<Sites />, 'site.create', { code: 'network', message: 'No.' });
  allow();
  await newSite();
  expect(field('Languages').value).toBe('de');
  send();
  await waitFor(() => expect(sent).toEqual([expect.objectContaining({ locales: ['de'] })]));
});

describe('a refusal on a screen speaks to a person too', () => {
  const said = () => [...document.querySelectorAll('.toast, .note, .has-err')].map((x) => x.textContent).join(' ');

  it('a new article without its text: the field has the name that the screen gives it', async () => {
    const { sent } = open(<ArticleEditor type="posts" />, 'entries.create', { code: 'field_required', field: 'fields.body', message: 'Field "body" is required for Article.', fix: 'Send fields.body.' });
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'A new door' } });
    await press(/^Save$/);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect((await screen.findAllByText('Fill in “Text”.')).map((x) => !!x.closest('.toast'))).toEqual(expect.arrayContaining([true, false]));
    const marked = screen.getByText('Fill in this field.').closest('.has-err')!;
    expect([marked.textContent, marked.contains(document.activeElement)]).toEqual([expect.stringMatching(/^Text \*/), true]);
    expect(said()).not.toMatch(/fields\.|"body"/);
  });

  it('a page that moves to an address in use: no call for agents at the field or in the message', async () => {
    const { sent } = open(<PageEdit id="services" />, 'pages.update', { code: 'address_taken', field: 'slug', ...FOR_AGENTS, data: { path: '/x', ...holder('entry', 'Brakes') } });
    fireEvent.click(await screen.findByRole('tab', { name: 'Page details' }));
    fireEvent.change(await screen.findByDisplayValue('services'), { target: { value: 'brakes' } });
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(sent).toHaveLength(1));
    const texts = await screen.findAllByText(/^The entry “Brakes” has this address already\./);
    expect(texts.map((x) => !!x.closest('.has-err')).sort()).toEqual([false, true]);
    expect(said()).not.toMatch(/Words for agents|a\.command/);
  });
});

it('an article shows the whole address that it has of its own, changes it, and goes back to the normal one', async () => {
  const own = { id: 'a', type: 'posts', locale: 'en', group: 'a', slug: 'first-steps', title: 'First steps', status: 'published', order: 0, fields: { body: '<p>Text</p>' }, path: '/guides/web/first-steps', ownPath: true, updatedAt: 'v1' };
  const { sent } = stage(<ArticleEditor id="a" />, { types: [posts], settings: { trailingSlash: true }, answers: { 'entries.get': own, 'entries.update': ({ path, slug }: any) => ({ ...own, slug: slug ?? own.slug, path: path ?? `/blog/${slug ?? own.slug}`, ownPath: !!path, updatedAt: 'v2' }) } });
  const address = async () => (await screen.findByLabelText(/^Address/)) as HTMLInputElement, change = async (value: string) => fireEvent.change(await address(), { target: { value } });
  const save = async (n: number) => { await press(/^Save$/); await waitFor(() => expect(sent('entries.update')).toHaveLength(n)); const { id: _, ifUpdatedAt: __, ...more } = sent('entries.update')[n - 1]; return more; };
  expect((await address()).value).toBe('/guides/web/first-steps/');
  // As the bar of a browser gives it.
  await change('https://old.example/gi%E1%BA%A3i-ph%C3%A1p/first/?utm_source=x');
  expect((await address()).value).toBe('/giải-pháp/first');
  expect(await save(1)).toEqual({ path: '/giải-pháp/first' });
  await press('Go back to /blog/first-steps/');
  expect((await address()).value).toBe('first-steps');
  expect(await save(2)).toEqual({ path: null });
  await press('Write the whole address yourself');
  expect((await address()).value).toBe('/blog/first-steps/');
  await change('');
  await change('steps');
  expect(await save(3)).toEqual({ slug: 'steps' });
});

it('the dialogs say which address it will be when nobody writes one, and leave it to the server then', async () => {
  const { sent } = open(<Pages />, 'pages.create', { code: 'network', message: 'No.' });
  await press('New page');
  write('Title', 'What we do');
  const hint = () => field('Address').closest('.field')!.textContent;
  expect(hint()).toContain('it will be /what-we-do.');
  write('Title', 'Services');
  await waitFor(() => expect(hint()).toContain('it will be /services-2.'));
  write('Title', '私たちについて');
  expect(hint()).toContain('it will be /page-2.');
  send();
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toEqual({ title: '私たちについて', locale: 'en', status: 'draft' });

  cleanup();
  const entries = open(<Records type={team} />, 'entries.create', { code: 'network', message: 'No.' });
  await newEntry();
  expect(hint()).toContain('it will be /team/robin.');
  send();
  await waitFor(() => expect(entries.sent).toHaveLength(1));
  expect(entries.sent[0]).not.toHaveProperty('slug');
});
