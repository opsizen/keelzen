// Search engines: what a page lacks, the table that saves many pages at once, and what counts for every page.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '../src/lib/api';
import { mayLeave } from '../src/lib/router';
import { cut, headOf, lacksOf, plainTitle, roomFor, seoOps, type SeoRow } from '../src/lib/seo';
import Seo from '../src/screens/Seo';
import { press, stage, write } from './stage';

afterEach(cleanup);

const row = (more: Partial<SeoRow> = {}): SeoRow => ({ key: 'page:a', kind: 'page', id: 'a', title: 'About', path: '/about', draft: false, home: false, seo: {}, updatedAt: 'v1', ...more });
const st = { name: 'Salon', locales: ['en'], defaultLocale: 'en', timezone: 'UTC' } as any;
const GOOD = 'Manicures, pedicures and gel nails on Maple Street, by appointment and without.';

describe('what a page lacks', () => {
  it('a text of its own, a length that fits; nothing for a hidden page or a draft', () => {
    expect(lacksOf(row(), {}, st)).toEqual(['noText']);
    expect(lacksOf(row(), { description: GOOD }, st)).toEqual([]);
    expect(lacksOf(row(), { description: 'Short.' }, st)).toEqual(['long']);
    expect(lacksOf(row(), { description: GOOD, title: 'x'.repeat(61) }, st)).toEqual(['long']);
    expect(lacksOf(row({ kind: 'entry', summary: 'What it is about.' }), {}, st)).toEqual([]);
    expect(lacksOf(row(), { noindex: true }, st)).toEqual(['hidden']);
    expect(lacksOf(row({ draft: true }), {}, st)).toEqual([]);
  });
  it('the title without one of its own is the one that the server makes', () => {
    expect([plainTitle(row(), st), plainTitle(row({ home: true, title: 'Salon' }), st), plainTitle(row({ home: true, title: 'Nails' }), st), plainTitle(row(), { ...st, seo: { titleTemplate: '%site: %s' } })]).toEqual(['About | Salon', 'Salon', 'Salon | Nails', 'Salon: About']);
  });
  it('an emptied text takes the own one away', () => {
    expect(seoOps([row(), row({ key: 'entry:b', kind: 'entry', id: 'b' })], { 'page:a': { title: ' ', noindex: false }, 'entry:b': { description: ' Text ' } }).map((x) => x.op)).toEqual([
      { cmd: 'pages.update', input: { id: 'a', ifUpdatedAt: 'v1', seo: { title: null, noindex: null } } }, { cmd: 'entries.update', input: { id: 'b', ifUpdatedAt: 'v1', seo: { description: 'Text' } } },
    ]);
  });
  it('reads the head of a page', () => {
    expect(headOf('<title>A</title><meta name="description" content="B"><meta property="og:image" content="/c.png">')).toEqual({ title: 'A', text: 'B', image: '/c.png' });
    expect(headOf('<head><style>p{color:red}</style><title>A</title></head><body><title>B</title><p style="color:red">').title).toBe('A');
  });
});

/** Two pages, one without a text. `pages` is what the server has. */
function open(o: Parameters<typeof stage>[1] = {}) {
  const page = (id: string, title: string, path: string, seo: object) => ({ id, locale: 'en', slug: id, title, status: 'published', path, group: id, sections: [], seo, updatedAt: 'v1' });
  const pages: Record<string, any> = { home: page('home', 'Start', '/', { description: GOOD }), about: page('about', 'About', '/about', {}) };
  const update = ({ input }: any) => {
    const p = pages[input.id];
    if (p.updatedAt !== input.ifUpdatedAt) return { ok: false, error: { code: 'page_changed', message: 'Changed.' } };
    p.seo = Object.fromEntries(Object.entries({ ...p.seo, ...input.seo }).filter(([, v]) => v !== null)); p.updatedAt += '+';
    return { ok: true, data: p };
  };
  const site = stage(<Seo />, { route: 'seo', ...o, answers: { 'pages.list': { pages: Object.values(pages) }, 'pages.get': ({ id }: any) => pages[id], batch: ({ ops }: any) => ({ results: ops.map(update) }), 'preview.render': { html: '<title>x</title>' }, ...o.answers } });
  return { ...site, pages };
}
const cell = (what: string, page: string) => screen.findByRole('textbox', { name: `${what}: ${page}` }) as Promise<HTMLTextAreaElement>;

describe('the table', () => {
  it('leads from what is missing to the field, and saves many pages in one step', async () => {
    const { sent, pages } = open();
    await screen.findByText('1 page has no text of its own for search results');
    await press('Write');
    expect(screen.queryByRole('textbox', { name: 'Text in search results: Start' })).toBe(null);
    const text = await cell('Text in search results', 'About');
    await waitFor(() => expect(document.activeElement).toBe(text));
    write(text, `${GOOD}\n`);
    await press(/^All pages/);
    write(await cell('Title in search results', 'Start'), 'Nail salon in Austin');
    fireEvent.click(screen.getByRole('switch', { name: 'In Google: About' }));
    const left = mayLeave();
    await screen.findByText(/^Leave without saving/);
    await press('Cancel');
    expect(await left).toBe(false);
    expect(screen.getByText('Unsaved changes on 2 pages')).toBeTruthy();
    await press('Save');
    await waitFor(() => expect(sent('batch')).toHaveLength(1));
    expect([pages.home.seo, pages.about.seo]).toEqual([{ description: GOOD, title: 'Nail salon in Austin' }, { description: GOOD, noindex: true }]);
    await waitFor(async () => expect(await mayLeave()).toBe(true));
  });
  it('Enter goes to the same field of the next page, Shift and Enter back', async () => {
    open();
    const [first, second] = [await cell('Title in search results', 'Start'), await cell('Title in search results', 'About')];
    first.focus();
    fireEvent.keyDown(first, { key: 'Enter' });
    expect(document.activeElement).toBe(second);
    expect((second as HTMLTextAreaElement).selectionStart).toBe((second as HTMLTextAreaElement).value.length);
    fireEvent.keyDown(second, { key: 'Enter', shiftKey: true });
    expect(document.activeElement).toBe(first);
  });
  it('a page that somebody saved meanwhile: other fields of theirs stay unasked, their search texts only after a question', async () => {
    const { pages, sent } = open();
    write(await cell('Title in search results', 'About'), 'Mine');
    pages.about = { ...pages.about, title: 'About us', updatedAt: 'ann' };
    await press('Save');
    await waitFor(() => expect(pages.about).toMatchObject({ title: 'About us', seo: { title: 'Mine' } }));
    expect(sent('batch')).toHaveLength(2);

    write(await cell('Title in search results', 'About us'), 'Mine again');
    pages.about = { ...pages.about, seo: { title: 'By Ann' }, updatedAt: 'ann2' };
    await press('Save');
    await screen.findByText(/^Somebody else changed the search texts of these pages.*About us/);
    expect(pages.about.seo).toEqual({ title: 'By Ann' });
    await press('Overwrite');
    await waitFor(() => expect(pages.about.seo).toEqual({ title: 'Mine again' }));
  });
  it('whoever may not change it reads it', async () => {
    open({ scopes: ['read'] });
    expect((await cell('Title in search results', 'About')).readOnly).toBe(true);
    expect((screen.getByRole('switch', { name: 'In Google: About' }) as HTMLInputElement).disabled).toBe(true);
    await press('For all pages');
    expect((screen.getByLabelText(/^Pattern of the titles/) as HTMLInputElement).closest('fieldset')!.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save' })).toBe(null);
  });
});

describe('for all pages', () => {
  it('sets the picture from those that apps can show, the general text and the pattern', async () => {
    const media = ['a.svg', 'b.jpg', 'c.avif'].map((path) => ({ path, src: `/media/${path}`, mime: { svg: 'image/svg+xml', jpg: 'image/jpeg', avif: 'image/avif' }[path.split('.')[1]!], size: 1, sha: 'x' }));
    const { sent } = open({ answers: { 'media.list': { media } } });
    await cell('Title in search results', 'About');
    await press('For all pages');
    write(screen.getByLabelText(/^General text of the website/), GOOD);
    write(screen.getByLabelText(/^Pattern of the titles/), '%site: %s');
    expect(screen.getByText(/^Example: Demo: About\./)).toBeTruthy();
    fireEvent.click(within(document.querySelector<HTMLElement>('dialog')!).getByRole('button', { name: 'Choose picture: Picture for pages without their own' }));
    await screen.findByRole('button', { name: 'b.jpg' });
    expect(screen.queryByRole('button', { name: /svg|avif/ })).toBe(null);
    await press('b.jpg');
    await press('Save');
    await waitFor(() => expect(sent('site.update').map((x) => x.patch)).toEqual([{ seo: { titleTemplate: '%site: %s', image: '/media/b.jpg' }, description: GOOD }]));
  });
  it('takes the code out of a pasted tag, for the service that it is from', async () => {
    const { sent, now, show } = open({ settings: { seo: { verification: { yandex: 'abc' } } } });
    await cell('Title in search results', 'About');
    await press('For all pages');
    const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
    write(field('Google'), '<meta name="google-site-verification" content="AbC-1_2=" />');
    write(field('Google'), '<meta name="msvalidate.01" content="0123AB" />');
    write(field('Pinterest'), ' 0a1b ');
    write(field('Yandex'), '');
    expect(['Google', 'Bing', 'Facebook'].map((x) => field(x).value)).toEqual(['AbC-1_2=', '0123AB', '']);
    await press('Save');
    await waitFor(() => expect(sent('site.update').map((x) => x.patch.seo.verification)).toEqual([{ google: 'AbC-1_2=', bing: '0123AB', pinterest: '0a1b', yandex: null }]));
    now.settings.seo = { verification: { bing: '0123AB' } };
    show();
    await press('For all pages');
    write(field('Bing'), '');
    await press('Save');
    await waitFor(() => expect(sent('site.update')[1]?.patch.seo.verification).toBe(null));
  });
  it('a code that is refused stands at its field with what is wrong, also when somebody closed the part that holds it', async () => {
    open({ settings: { seo: { verification: { bing: '0123AB' } } }, answers: { 'site.update': () => { throw new ApiError({ code: 'invalid_input', message: 'No.', data: [{ field: 'seo.verification.google', message: 'No.' }] }); } } });
    await cell('Title in search results', 'About');
    await press('For all pages');
    write(screen.getByLabelText('Google'), 'our site');
    const box = screen.getByText('Codes of Google, Bing and other services').closest('details')!;
    box.open = false;
    fireEvent(box, new Event('toggle'));
    expect(screen.queryByLabelText('Google')).toBe(null);
    await press('Save');
    const field = await screen.findByLabelText(/^Google/);
    expect([field.closest('.has-err') !== null, document.activeElement]).toEqual([true, field]);
  });
  it.each<[string, boolean, object]>([['the same text', true, { description: 'By Ann' }], ['another setting', false, { name: 'By Ann' }]])('when somebody else saved %s since, it asks: %s', async (_what, asks, theirs) => {
    let ann = true;
    const { sent, now } = open({ answers: { 'site.update': () => { if (ann) { ann = false; now.version = 'v2'; Object.assign(now.settings, theirs); throw new ApiError({ code: 'settings_changed', message: 'Changed.', field: 'ifVersion', data: { by: 'ann (t1)', at: '2027-01-31T08:00:00Z' } }); } return { version: 'v3' }; } } });
    await cell('Title in search results', 'About');
    await press('For all pages');
    write(screen.getByLabelText(/^General text of the website/), 'Mine');
    await press('Save');
    if (asks) {
      expect((await screen.findByText(/changed the settings on/)).textContent).toMatch(/^ann /);
      await press('Overwrite');
    }
    await waitFor(() => expect(sent('site.update')).toEqual(['v1', 'v2'].map((ifVersion) => ({ patch: { description: 'Mine' }, ifVersion }))));
  });
});

it('counts by width: a Chinese or Japanese character takes the room of two letters', () => {
  expect(roomFor('Nails in Fairhaven', 60)).toEqual({ n: 18, max: 60 });
  expect(roomFor('法式美甲', 60)).toEqual({ n: 4, max: 30 });
  expect(roomFor('', 160, 'ja')).toEqual({ n: 0, max: 80 });
  expect(cut('One two three four', 11)).toBe('One two …');
  expect(cut('法式美甲价格', 8)).toBe('法式美甲…');
  expect(cut('Short', 60)).toBe('Short');
});
