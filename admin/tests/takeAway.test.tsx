// What a screen takes away and takes back while others work at the same website, on the server itself: nobody loses anything that was not named.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import Design from '../src/screens/Design';
import History from '../src/screens/History';
import Media from '../src/screens/Media';
import PageEdit from '../src/screens/PageEdit';
import Pages from '../src/screens/Pages';
import Requests from '../src/screens/Requests';
import { ChangesPanel } from '../src/shell/Changes';
import { open, person, start, type Env } from './server';

let env: Env;
beforeEach(async () => {
  env = await start();
  for (const id of ['prices', 'team']) await env.ok('pages.create', { id, slug: id, title: id === 'team' ? 'Team' : 'Prices' });
  for (const id of ['welcome', 'offer']) await env.ok('sections.create', { id, page: 'home', html: text(id) });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); env.close(); });

const [dana, kim] = [person('Dana'), person('Kim')];
const text = (id: string) => `<section data-kz-section="${id}" class="kz-section"><h2>${id}</h2></section>`;
/** Once it can be pressed: not while the state after the last answer is still read. */
const press = async (name: string | RegExp) => fireEvent.click(await waitFor(() => { const button = screen.getAllByRole<HTMLButtonElement>('button', { name }).at(-1)!; expect(button.disabled).toBe(false); return button; }));
/** An entry of the menu of a section or a page. */
const pick = async (of: string, what: string) => { await press(`More for “${of}”`); await press(what); };
/** What the open question says, and the answer to it. The panel of changes, below it, is a dialog too. */
const questions = () => screen.queryAllByRole('dialog').filter((x) => !x.matches('.panel'));
const question = async () => within(await waitFor(() => { expect(questions()).toHaveLength(1); return questions()[0]!; }));
const asked = async () => (await question()).getAllByText(/\?|:/)[0]!.textContent;
const answer = async (name: string) => { fireEvent.click((await question()).getByRole('button', { name })); await waitFor(() => expect(questions()).toHaveLength(0)); };
const on = (...ids: string[]): Promise<string[][]> => Promise.all(ids.map(async (id) => (await env.ok('pages.get', { id })).sections));
const HOME = ['home-hero', 'welcome', 'offer'];
const editor = async (o?: Parameters<typeof open>[2]) => { const r = await open(env, <PageEdit id="home" />, o); fireEvent.click(await screen.findByRole('tab', { name: 'Sections' })); return r; };

describe('the way back in a message', () => {
  /** A new section by the button, and its id. */
  const add = async () => {
    const [was] = await on('home');
    await press('Add section');
    await press('Text');
    await screen.findByText('Section created');
    return (await on('home'))[0]!.find((x) => !was!.includes(x))!;
  };

  it('asks before a new section goes from a page on which somebody put it since, and names that page', async () => {
    await editor();
    const id = await add();
    await env.ok('pages.update', { id: 'prices', sections: [id] }, kim);
    await press('Undo');
    expect(await asked()).toBe('“New section” is also used here by now: Prices. It will be missing there.');
    const both = [[...HOME, id], [id]];
    expect(await on('home', 'prices')).toEqual(both);
    await answer('Cancel');
    expect(await on('home', 'prices')).toEqual(both);
    await press('Undo');
    await answer('Undo anyway');
    await screen.findByText('Undone.');
    expect(await on('home', 'prices')).toEqual([HOME, []]);
  });

  it('is one tap when nobody else touched it', async () => {
    await editor();
    await add();
    await press('Undo');
    await screen.findByText('Undone.');
    expect([screen.queryByRole('dialog'), screen.queryByRole('button', { name: 'Undo' }), await on('home')]).toEqual([null, null, [HOME]]);
  });

  it('takes back what the message says, not what the same person did last in another window', async () => {
    await editor();
    await pick('offer', 'Delete');
    await answer('Delete');
    await screen.findByText('“offer” is deleted.');
    await env.ok('pages.update', { id: 'team', title: 'Our team' }, dana);
    await press('Undo');
    await screen.findByText('Undone.');
    expect([await on('home'), (await env.ok('pages.get', { id: 'team' })).title]).toEqual([[HOME], 'Our team']);
  });

  it('says who changed the same thing in between, and does nothing', async () => {
    await editor();
    await pick('offer', 'Delete');
    await answer('Delete');
    await env.ok('undo', {}, dana); // in another window
    await env.ok('pages.update', { id: 'team', title: 'Our team' }, dana);
    await env.ok('sections.update', { id: 'offer', html: text('offer').replace('<h2>offer', '<h2>By Kim') }, kim);
    await press('Undo');
    await screen.findByText(/^Kim changed this while you were looking, so nothing was undone\./);
    expect([await on('home'), (await env.ok('sections.get', { id: 'offer' })).html, (await env.ok('pages.get', { id: 'team' })).title]).toEqual([[HOME], expect.stringContaining('By Kim'), 'Our team']);
  });

  it('has the website read once for it, and also when somebody was in the way', async () => {
    const { sent } = await editor(), reads = () => ['publish.pending', 'site.get', 'types.list'].map((x) => sent(x).length);
    const undo = async (says: string | RegExp) => {
      const before = reads();
      await press('Undo');
      await screen.findByText(says);
      await waitFor(() => expect(screen.getAllByRole<HTMLButtonElement>('button', { name: 'Add section' }).at(-1)!.disabled).toBe(false));
      return reads().map((n, i) => n - before[i]!);
    };
    await add();
    expect(await undo('Undone.')).toEqual([1, 1, 1]);
    const id = await add();
    await env.ok('sections.update', { id, html: text(id).replace('<h2>', '<h2>By Kim ') }, kim);
    // Nothing of the website is another by this, only the list of what changed.
    expect(await undo(/^Kim changed this while you were looking/)).toEqual([1, 0, 0]);
  });

  it('is not there when somebody else had done it already', async () => {
    await env.ok('pages.update', { id: 'team', title: 'Our team' }, dana);
    await editor();
    await screen.findByRole('button', { name: 'More for “offer”' });
    await env.ok('sections.delete', { id: 'offer' }, kim);
    await pick('offer', 'Delete');
    await answer('Delete');
    await screen.findByText('“offer” is deleted.');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });
});

describe('taking something back that stands on another page too', () => {
  const show = (id: string, on: boolean) => env.ok('sections.patch', { id, ops: [on ? { op: 'removeAttr', path: '', name: 'hidden' } : { op: 'setAttr', path: '', name: 'hidden', value: '' }] }, dana);
  const isHidden = async (id: string) => / hidden[ =>]/.test((await env.ok('sections.get', { id })).html);
  const panel = () => open(env, <ChangesPanel onClose={() => {}} />);
  /** The arrows in the list of all changes, the latest first. */
  const arrows = () => screen.findAllByRole('button', { name: /^Undo: / });
  const history = async () => { await open(env, <History />, { route: 'history/changes' }); await arrows(); return async () => { fireEvent.click((await arrows())[0]!); }; };
  const hides = '“offer” will be hidden on these pages too: Prices.';
  beforeEach(async () => { await env.ok('pages.update', { id: 'prices', sections: ['offer'] }, kim); });

  it.each<[string, () => Promise<() => Promise<unknown>>]>([
    ['the message', async () => { await editor(); await pick('offer', 'Show'); await screen.findByText('“offer” shows again.'); return () => press('Undo'); }],
    ['the panel of changes', async () => { await show('offer', true); await panel(); return () => press(/^Undo: /); }],
    ['the history', async () => { await show('offer', true); return history(); }],
  ])('names the page where a section will be hidden again: %s', async (_name, begin) => {
    await show('offer', false);
    await env.ok('publish', {});
    const undo = await begin();
    await undo();
    await (await question()).findByText(hides);
    expect(await isHidden('offer')).toBe(false);
    await answer('Cancel');
    expect(await isHidden('offer')).toBe(false);
    await undo();
    await answer('Undo anyway');
    await screen.findByText(/^Undone/);
    expect(await isHidden('offer')).toBe(true);
  });

  it('names it too when the hiding was taken back and is put back', async () => {
    await env.ok('publish', {});
    await show('offer', false);
    await panel();
    await press(/^Undo: /);
    await screen.findByText('Undone.');
    expect(await isHidden('offer')).toBe(false);
    await press(/^Put it back: /);
    expect(await asked()).toBe(hides);
    await answer('Cancel');
    expect(await isHidden('offer')).toBe(false);
    await press(/^Put it back: /);
    await answer('Put it back');
    await waitFor(async () => expect(await isHidden('offer')).toBe(true));
  });

  it('asks nothing when no other page shows the section', async () => {
    await show('welcome', false);
    await editor();
    await pick('welcome', 'Show');
    await screen.findByText('“welcome” shows again.');
    await press('Undo');
    await screen.findByText('Undone.');
    expect([screen.queryByRole('dialog'), await isHidden('welcome')]).toEqual([null, true]);
  });

  it.each<[string, () => Promise<() => Promise<unknown>>]>([
    ['the message', async () => { await editor(); await pick('offer', 'Take off this page only'); await screen.findByText('“offer” is off this page.'); return () => press('Undo'); }],
    ['the history', async () => { await env.ok('pages.update', { id: 'home', sections: ['home-hero', 'welcome'] }, dana); const look = await history(); return async () => { await look(); await answer('Undo'); }; }],
  ])('brings a section that somebody deleted since back to the page alone that it was taken off, and asks nothing: %s', async (_name, begin) => {
    const undo = await begin();
    await env.ok('sections.delete', { id: 'offer' }, kim);
    await undo();
    await screen.findByText(/^Undone/);
    expect([questions().length, await on('home', 'prices')]).toEqual([0, [HOME, []]]);
  });

  it('never says that it was undone when nothing changed', async () => {
    await env.ok('pages.update', { id: 'home', sections: ['home-hero', 'offer', 'welcome'] }, dana);
    await env.ok('sections.delete', { id: 'offer' }, kim);
    await history();
    fireEvent.click((await arrows())[1]!);
    fireEvent.click(await (await question()).findByRole('button', { name: /^Undo/ }));
    expect((await screen.findAllByText('Nothing changed. There is nothing left to undo here.')).length).toBe(2);
    expect([screen.queryByText(/^Undone|when you publish/), await on('home')]).toEqual([null, [['home-hero', 'welcome']]]);
  });
});

describe('the logo that a script draws', () => {
  const drawn = async () => [(await env.ok('scripts.list')).scripts.length, (await env.ok('site.get')).settings.logo.element];
  beforeEach(async () => {
    await env.ok('media.upload', { path: 'rose.svg', data: btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 1" width="40" height="10"></svg>'), alt: 'Rose' });
    await env.ok('publish', {});
    await env.ok('scripts.set', { id: 'rose', code: 'customElements.define("rose-logo", class extends HTMLElement {})', elements: ['rose-logo'] }, dana);
    await env.ok('site.update', { patch: { logo: { src: '/media/rose.svg', element: 'rose-logo' } } }, kim);
  });

  it('is named before the script is deleted, and before its addition is taken back', async () => {
    await open(env, <Design />, { route: 'design' });
    await press('Delete rose');
    expect(await asked()).toBe('Delete “rose”? It is used here and will be missing: Logo.');
    await answer('Cancel');
    cleanup();
    await open(env, <ChangesPanel onClose={() => {}} />);
    await press('Undo: Script');
    expect(await asked()).toBe('“Script” is also used here by now: Logo. It will be missing there.');
    await answer('Cancel');
    expect(await drawn()).toEqual([1, 'rose-logo']);
  });
});

describe('the question before something goes', () => {
  it('names the pages that show a section by now, also one that came while it was open', async () => {
    await editor();
    await screen.findByRole('button', { name: 'More for “offer”' });
    await env.ok('pages.update', { id: 'prices', sections: ['offer'] }, kim);
    await pick('offer', 'Delete');
    expect(await asked()).toBe('Delete the section “offer”? It goes from these pages too: Prices.');
    await env.ok('pages.update', { id: 'team', sections: ['offer'] }, kim);
    fireEvent.click((await question()).getByRole('button', { name: 'Delete' }));
    await screen.findByText('Delete the section “offer”? It goes from these pages too: Prices and Team.');
    await answer('Cancel');
    expect(await on('home', 'prices', 'team')).toEqual([HOME, ['offer'], ['offer']]);
    await pick('offer', 'Hide');
    expect(await asked()).toBe('Hide the section “offer”? It will be hidden on these pages too: Prices and Team.');
    await answer('Hide');
    await screen.findByText('“offer” is hidden.');
    await pick('offer', 'Show');
    await screen.findByText('“offer” shows again.');
    await pick('welcome', 'Hide');
    await screen.findByText('“welcome” is hidden.');
  });

  it('names what lies below a page by now, and what leads to it', async () => {
    await open(env, <Pages />);
    await screen.findByRole('button', { name: 'More for “Prices”' });
    await env.ok('pages.create', { id: 'nails', slug: 'nails', title: 'Nails', parent: 'prices' }, kim);
    await env.ok('menus.set', { name: 'main', items: [{ label: 'Prices', href: '/prices' }] }, kim);
    await env.ok('redirects.set', { from: '/old-prices', to: '/prices' }, kim);
    await pick('Prices', 'Delete');
    expect(await asked()).toBe('Delete the page “Prices”? These link to it, or lie below it and get another address: Nails, Menu: At the top, and Redirect: /old-prices.');
    await answer('Delete');
    await screen.findByText('“Prices” is deleted.');
    await press('Undo');
    await screen.findByText('Undone.');
    expect((await env.ok('pages.get', { id: 'nails' })).path).toBe('/prices/nails');
  });

  it('names whatever shows a file: a text, an article, a menu, the settings and the stylesheet; and its dialog leads there', async () => {
    const data = btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>');
    for (const path of ['door.svg', 'free.svg']) await env.ok('media.upload', { path, data, alt: 'A door' });
    await env.ok('blog.setup');
    await open(env, <Media />);
    fireEvent.click(await screen.findByRole('button', { name: /door\.svg|A door/ }));
    await screen.findByText('Nowhere yet.');
    await answer('Close');
    const { id } = await env.ok('entries.create', { type: 'article', title: 'News', fields: { body: '<p>Text</p>' } }, kim);
    await env.ok('seo.set', { entry: id, patch: { image: '/media/door.svg' } }, kim);
    await env.ok('sections.create', { id: 'door', page: 'team', html: text('door').replace('</h2>', '</h2><img src="/media/door.svg" alt="A door">') }, kim);
    await env.ok('menus.set', { name: 'main', items: [{ label: 'Door', href: '/media/door.svg' }] }, kim);
    await env.ok('site.update', { patch: { logo: { src: '/media/door.svg' } } }, kim);
    await env.ok('theme.setCss', { css: '.door{background:url(/media/door.svg)}' }, kim);
    fireEvent.click(await screen.findByRole('button', { name: /door\.svg/ }));
    const links = await waitFor(async () => { const all = (await question()).getAllByRole('link').filter((x) => x.closest('li')); expect(all.length).toBeGreaterThan(0); return all; });
    expect(links.map((x) => [x.textContent, x.getAttribute('href')!.replace(/^.*#\/s\/demo/, '')])).toEqual([['News', `/blog/edit/${id}`], ['Team', '/pages/team/sections/door'], ['Menu: At the top', '/menus/main/en'], ['Logo', '/settings/name'], ['Stylesheet', '/design']]);
    fireEvent.click((await question()).getByRole('button', { name: 'Delete' }));
    await screen.findByText('Delete door.svg? It is used here and will be missing: News, Team, Menu: At the top, Logo, and Stylesheet.');
  });
});

describe('the note on a request', () => {
  const field = () => screen.getByLabelText<HTMLTextAreaElement>('Internal notes');
  const leave = (value: string) => { fireEvent.change(field(), { target: { value } }); fireEvent.blur(field()); };
  const stored = async () => (await env.ok('leads.get', { id: 'lead_1' })).notes;
  const colleague = (notes: string) => env.ok('leads.update', { id: 'lead_1', notes }, kim);
  beforeEach(async () => {
    env.platform.site('demo').db.run("INSERT INTO leads(id, form_id, fields, locale, created_at, notes) VALUES('lead_1', 'contact', '{\"name\":\"Priya Nair\"}', 'en', '2027-01-01T00:00:00Z', 'Called.')");
    await open(env, <Requests id="lead_1" />, { route: 'leads/lead_1' });
    await screen.findByLabelText('Internal notes');
  });

  it('keeps what a colleague wrote meanwhile, with the new words below it', async () => {
    await colleague('Called. Booked for Friday.');
    leave('Called. Wants a soft pink.');
    await screen.findByText('Somebody else wrote a note here meanwhile. It stays, and yours stands below it.');
    expect([await stored(), field().value]).toEqual(Array(2).fill('Called. Booked for Friday.\nWants a soft pink.'));
    leave('Called.'); // she has seen it now
    await screen.findByText('Saved');
    expect(await stored()).toBe('Called.');
  });
  it('comes back when a colleague changed it and it was only emptied here', async () => {
    await colleague('Called. Booked for Friday.');
    leave('');
    await screen.findByText(/^Somebody else changed this in the meantime, so nothing was saved/);
    expect([await stored(), field().value]).toEqual(Array(2).fill('Called. Booked for Friday.'));
  });
  it('is never taken for that of a colleague when it is saved twice in a row', async () => {
    leave('Wants a soft pink.');
    leave('Wants a soft pink, on Friday.');
    await waitFor(async () => expect(await stored()).toBe('Wants a soft pink, on Friday.'));
    expect(field().value).toBe('Wants a soft pink, on Friday.');
  });
});
