// The website that is open, on the server itself: every part of the window names it as it is stored, whoever changed it, and a save replaces only what
// was changed in that form.
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useUnsaved } from '../src/lib/editing';
import { useSite } from '../src/lib/session';
import Business from '../src/screens/Business';
import Lists from '../src/screens/Lists';
import Media from '../src/screens/Media';
import Seo from '../src/screens/Seo';
import Settings from '../src/screens/Settings';
import Sites from '../src/screens/Sites';
import { Shell } from '../src/shell/Shell';
import { open, person, start, type Env } from './server';

let env: Env;
beforeEach(async () => {
  env = await start({ locales: ['en', 'vi'] });
  await env.ok('site.domains.add', { domain: 'example.com' });
  await env.ok('site.domains.add', { domain: 'www.example.com' });
  await env.ok('site.domains.remove', { domain: 'demo.test' });
  await env.ok('site.create', { slug: 'other', name: 'Other', domains: ['other.example'] });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); env.close(); });

const kim = person('Kim');
const press = async (name: string | RegExp) => fireEvent.click((await screen.findAllByRole('button', { name })).at(-1)!);
const field = (name: string | RegExp) => screen.getByLabelText(name) as HTMLInputElement;
const write = (name: string | RegExp, value: string) => fireEvent.change(field(name), { target: { value } });
const names = (el: Element) => ['b', 'small'].map((x) => el.querySelector(x)!.textContent);
const button = () => document.querySelector<HTMLElement>('.menu .switch')!;
/** What the top left says: the name of the website and its address. */
const top = () => names(button());
/** The websites in the list below it, while that is open. */
const listed = () => [...document.querySelectorAll('.menu .drop-menu a[href^="#/s/"]')].map(names);
/** The same when it is opened, and closed again. */
const list = () => { fireEvent.click(button()); const all = listed(); fireEvent.click(button()); return all; };
/** Opens it, and closes it once it names these. */
const listNames = async (...sites: string[][]) => { fireEvent.click(button()); await waitFor(() => expect(listed()).toEqual(sites)); fireEvent.click(button()); };
const other = ['Other', 'other.example'];
/** The window gets the focus, as when somebody comes back from another one. */
const back = () => act(async () => { window.dispatchEvent(new Event('focus')); });
/** What was asked for is there. */
const settled = () => act(async () => { await new Promise((r) => setTimeout(r, 50)); });
const settings = async (o?: Parameters<typeof open>[2]) => { const r = await open(env, <Shell><Settings /></Shell>, { route: 'settings', ...o }); await screen.findByLabelText(/^Main address/); return r; };
const stored = async () => (await env.ok('site.get')).settings;

describe('the top left and the list of websites below it', () => {
  it.each([['had been opened', true], ['had not been opened', false]])('name the same main address after it was saved, when the list %s before', async (_name, before) => {
    await settings();
    if (before) await listNames(['Demo Salon', 'example.com'], other);
    write(/^Main address/, 'www.example.com');
    await press('Save');
    await waitFor(() => expect(top()).toEqual(['Demo Salon', 'www.example.com']));
    expect(list()).toEqual([['Demo Salon', 'www.example.com'], other]);
  });

  it('name the same after another name was saved and an address was added or removed', async () => {
    await settings();
    write('Name of the website', 'Rose Salon');
    await press('Save');
    await waitFor(() => expect(top()).toEqual(['Rose Salon', 'example.com']));
    expect(list()[0]).toEqual(top());
    await press('Remove example.com');
    await press('Remove');
    await waitFor(() => expect(top()).toEqual(['Rose Salon', 'www.example.com']));
    expect(list()[0]).toEqual(top());
    // The main one stays that when another comes, also one that stands before it in the alphabet.
    write(/^Add an address/, 'a.example');
    await press('Add');
    await screen.findByRole('button', { name: 'Remove a.example' });
    expect([top(), list()[0]]).toEqual([['Rose Salon', 'www.example.com'], ['Rose Salon', 'www.example.com']]);
    await press('Remove www.example.com');
    await press('Remove');
    await waitFor(() => expect(top()).toEqual(['Rose Salon', 'a.example']));
    expect(list()[0]).toEqual(top());
  });

  it('show what somebody else did to this website, and the list the others as they are when it is opened', async () => {
    await settings();
    await env.ok('site.update', { patch: { name: 'Rose Salon', primaryDomain: 'www.example.com' } }, kim);
    await env.ok('site.create', { slug: 'third', name: 'Third' }, kim);
    await back();
    await waitFor(() => expect(top()).toEqual(['Rose Salon', 'www.example.com']));
    expect(field('Name of the website').value).toBe('Rose Salon');
    await listNames(['Rose Salon', 'www.example.com'], other, ['Third', 'no address of its own yet']);
  });

  it('show what somebody else did to this website as soon as the list is opened, and so does the way to it', async () => {
    await settings();
    await listNames(['Demo Salon', 'example.com'], other);
    await settled();
    await env.ok('site.update', { patch: { name: 'Rose Salon', primaryDomain: 'www.example.com' } }, kim);
    fireEvent.click(button());
    await waitFor(() => expect(listed()[0]).toEqual(['Rose Salon', 'www.example.com']));
    expect([top(), screen.getByRole('link', { name: 'View site' }).getAttribute('href')]).toEqual([['Rose Salon', 'www.example.com'], 'https://www.example.com/']);
  });
});

describe('a form that is open while others change the website', () => {
  it('is saved without a question over what somebody else changed in other fields, and keeps that', async () => {
    await settings();
    await env.ok('site.update', { patch: { currency: 'EUR' } }, kim);
    await back();
    await waitFor(() => expect(field(/^Currency/).value).toBe('EUR'));
    write('Name of the website', 'Rose Salon');
    await press('Save');
    await waitFor(async () => expect(await stored()).toMatchObject({ name: 'Rose Salon', currency: 'EUR' }));
  });

  /** Presses Save, and answers the question that comes because of Kim. */
  const over = async (answer: string) => { const says = /^Kim changed the settings/; await press('Save'); await screen.findByText(says); await press(answer); await waitFor(() => expect(screen.queryByText(says)).toBeNull()); };
  const ways: [string, () => unknown][] = [['at once', () => {}], ['after the screen has read it', async () => { await back(); await settled(); }], ['after leaving it the first time', async () => { await over('Cancel'); await settled(); }]];

  it.each(ways)('replaces only what was changed in it, also in one language of a text, when somebody chose to overwrite: %s', async (_name, meanwhile) => {
    const texts = (en: string, vi: string) => ({ tagline: { en, vi }, footer: { note: { en, vi } }, notFound: { title: { en, vi } }, gone: { title: { en, vi } }, header: { cta: { label: { en, vi }, href: '/contact' } } });
    await env.ok('site.update', { patch: texts('Open all week', 'Mở cả tuần') });
    await settings();
    write('Name of the website', 'Rose Salon');
    for (const name of [/^Tagline \(English\)/, 'Last line of every page (English)', 'Text (English)']) fireEvent.change(screen.getByRole('textbox', { name }), { target: { value: 'Open every day' } });
    // That for a wrong address, and that for what is gone.
    for (const heading of screen.getAllByLabelText('Heading')) fireEvent.change(heading, { target: { value: 'Open every day' } });
    await env.ok('site.update', { patch: { name: 'Kim Salon', currency: 'EUR', timezone: 'Europe/Oslo', ...texts('Open all week', 'Mở cửa hằng ngày') } }, kim);
    await meanwhile();
    await over('Overwrite');
    await waitFor(async () => expect((await stored()).name).toBe('Rose Salon'));
    expect(await stored()).toMatchObject({ currency: 'EUR', timezone: 'Europe/Oslo', ...texts('Open every day', 'Mở cửa hằng ngày') });
  });

  it.each(ways)('replaces only one language of the text for search engines: %s', async (_name, meanwhile) => {
    await env.ok('site.update', { patch: { description: { en: 'Hair.', vi: 'Tóc.' } } });
    await open(env, <Seo />, { route: 'seo' });
    await press('For all pages');
    write(/^General text of the website/, 'Hair and nails.');
    await env.ok('site.update', { patch: { description: { en: 'Hair by Kim.', vi: 'Tóc và móng.' } } }, kim);
    await meanwhile();
    await over('Overwrite');
    await waitFor(async () => expect((await stored()).description).toEqual({ en: 'Hair and nails.', vi: 'Tóc và móng.' }));
  });

  it('leaves the text of a language that is switched off', async () => {
    await env.ok('site.update', { patch: { tagline: { en: 'Hair', vi: 'Tóc' }, locales: ['en'] }, formerLocales: { vi: 'hide' } });
    await settings();
    write(/^Tagline/, 'Hair and nails');
    await press('Save');
    await waitFor(async () => expect((await stored()).tagline).toEqual({ en: 'Hair and nails', vi: 'Tóc' }));
  });

  it.each<[string, () => Promise<void>]>([['is still on its way', () => new Promise(() => {})], ['was lost', () => Promise.reject(new Error('down'))]])('stores a change that is put back at once, while the answer with the first one %s', async (_name, lost) => {
    let saved = false;
    const { sent } = await settings({ meanwhile: (name) => { if (name === 'site.update') saved = true; return saved && name === 'site.get' ? lost() : undefined; } });
    for (const name of ['Rose Salon', 'Demo Salon']) {
      write('Name of the website', name);
      await press('Save');
      await waitFor(async () => expect((await stored()).name).toBe(name));
      await waitFor(() => expect(screen.queryByText('Not saved yet')).toBeNull());
    }
    expect(sent('site.update').map((x) => x.patch)).toEqual([{ name: 'Rose Salon' }, { name: 'Demo Salon' }]);
  });

  it('shows no website to search engines that somebody hid from them, when only the text for them was changed', async () => {
    await open(env, <Seo />, { route: 'seo' });
    await press('For all pages');
    write(/^General text of the website/, 'Hair and nails in the old town.');
    await env.ok('site.update', { patch: { seo: { noindex: true, titleTemplate: '%site: %s' } } }, kim);
    await press('Save');
    await waitFor(async () => expect((await stored()).description).toEqual({ en: 'Hair and nails in the old town.', vi: '' }));
    expect((await stored()).seo).toEqual({ noindex: true, titleTemplate: '%site: %s' });
  });

  it('stays, with what is typed, when the server does not answer once', async () => {
    let down = 0;
    await settings({ meanwhile: (name) => { if (down && name === 'site.get') { down++; throw new Error('down'); } } });
    write('Name of the website', 'Rose Salon');
    down = 1;
    write(/^Add an address/, 'a.example');
    await press('Add');
    await waitFor(() => expect(down).toBeGreaterThan(1));
    await settled();
    expect(field('Name of the website').value).toBe('Rose Salon');
    down = 0;
    await back();
    await screen.findByRole('button', { name: 'Remove a.example' });
    expect(field('Name of the website').value).toBe('Rose Salon');
  });

  it('stays in the language in which somebody writes, until that is saved, when the language is switched off', async () => {
    const Text = () => { const { locale, setLocale } = useSite(), [typed, setTyped] = useState(false); useUnsaved(typed); return <><button type="button" onClick={() => { setLocale('vi'); setTyped(true); }}>Write</button><button type="button" onClick={() => setTyped(false)}>Done</button><i>{locale}</i></>; };
    const { sent } = await open(env, <Text />);
    const language = () => document.querySelector('i')!.textContent;
    await press('Write');
    await env.ok('site.update', { patch: { locales: ['en'] }, formerLocales: { vi: 'hide' } }, kim);
    const read = sent('site.get').length;
    await back();
    await waitFor(() => expect(sent('site.get').length).toBeGreaterThan(read));
    await settled();
    expect(language()).toBe('vi');
    await press('Done');
    await back();
    await waitFor(() => expect(language()).toBe('en'));
  });

  it('sends the description of a picture only in the languages that were changed', async () => {
    const gif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    await env.ok('media.upload', { path: 'door.gif', data: gif, alt: { en: 'A door' } });
    await open(env, <Media />, { route: 'media' });
    await press(/door/);
    await screen.findByDisplayValue('A door');
    await env.ok('media.update', { path: 'door.gif', alt: { vi: 'Cửa ra vào' } }, kim);
    fireEvent.change(screen.getByDisplayValue('A door'), { target: { value: 'The blue door' } });
    await press('Save');
    await waitFor(async () => expect((await env.ok('media.list')).media[0]).toMatchObject({ alt: 'The blue door', alts: { vi: 'Cửa ra vào' } }));
  });
});

it.each([['Hours & contact', Business], ['All lists', Lists]])('the screen %s reads the website again when it opens, and can be left', async (name, Screen) => {
  const Two = () => { const [left, leave] = useState(false); return left ? <p>The next one</p> : <><Screen /><button type="button" onClick={() => leave(true)}>Leave</button></>; };
  const { sent } = await open(env, <Two />);
  await screen.findByRole('heading', { name });
  await waitFor(() => expect(sent('site.get').length).toBeGreaterThan(1));
  await press('Leave');
  screen.getByText('The next one');
});

describe('an address is taken off the website', () => {
  const question = async () => within(await screen.findByRole('dialog')).getByText(/^Remove /).textContent;
  const answer = async (name: string) => { fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name })); await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); };
  const plain = 'Remove example.com? Visitors may no longer reach the website there.';

  it.each<[string, React.ReactNode, string]>([['the settings', <Settings />, 'settings'], ['the list of websites', <Sites />, '']])('in %s: the question says which one takes the place of the main one', async (_name, ui, route) => {
    await env.ok('site.update', { patch: { primaryDomain: 'www.example.com' } });
    await open(env, ui, { route });
    await press('Remove example.com');
    expect(await question()).toBe(plain);
    await answer('Cancel');
    await press('Remove www.example.com');
    expect(await question()).toBe('Remove the main address www.example.com? Visitors may no longer reach the website there. example.com takes its place.');
    await answer('Remove');
    await waitFor(async () => expect((await env.ok('site.get')).domains).toEqual(['example.com']));
    await press('Remove example.com');
    expect(await question()).toBe(plain);
  });

  it('and the next one is the main one in the settings, at the top left, in the list and on the way to the website', async () => {
    await env.ok('site.domains.add', { domain: 'salon.example' });
    await env.ok('site.update', { patch: { primaryDomain: 'www.example.com', redirectToPrimary: true } });
    await settings();
    const says = async (main: string, sendsOn: boolean) => {
      await waitFor(() => expect(top()[1]).toBe(main));
      await settled();
      expect([list()[0]?.[1], field(/^Main address/).value, screen.getByRole('link', { name: 'View site' }).getAttribute('href'), field('Send visitors of the other addresses there').checked]).toEqual([main, main, `https://${main}/`, sendsOn]);
    };
    await says('www.example.com', true);
    await press('Remove www.example.com');
    await answer('Remove');
    await says('example.com', false);
    write(/^Main address/, 'salon.example');
    await press('Save');
    await says('salon.example', false);
  });

  it('and is not the main one again when an undo names it, which says why', async () => {
    await env.ok('site.update', { patch: { primaryDomain: 'www.example.com' } });
    await env.ok('publish', {});
    await env.ok('site.update', { patch: { primaryDomain: 'example.com' } });
    await env.ok('site.domains.remove', { domain: 'www.example.com' }, kim);
    await env.ok('site.domains.add', { domain: 'salon.example' }, kim);
    await settings();
    await press(/^1 change is not live yet/);
    await press('Undo: Main address');
    await screen.findByText('www.example.com is no longer an address of this website. It becomes the main address again when you add it.');
    expect([top()[1], field(/^Main address/).value, (await stored()).primaryDomain]).toEqual(['example.com', 'example.com', undefined]);
  });
});
