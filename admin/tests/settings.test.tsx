// The screen Settings: one form for what goes live with the next publish; addresses of the website and its deletion act at once.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { liveUrl } from '../src/lib/address';
import { api, ApiError } from '../src/lib/api';
import { langName } from '../src/lib/langs';
import { hostOf, isLanguage, languageNames, timeIn } from '../src/lib/places';
import { mayLeave } from '../src/lib/router';
import { CloudflarePanel } from '../src/screens/CloudflarePanel';
import Settings from '../src/screens/Settings';
import Sites from '../src/screens/Sites';
import { Shell } from '../src/shell/Shell';
import { press, stage, write } from './stage';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** The screen of a site with these settings; `saved`: the patches it sent. */
function open(more: Record<string, unknown> = {}, o: Parameters<typeof stage>[1] = {}) {
  const site = stage(<Settings />, { settings: { currency: 'USD', ...more }, scopes: ['design'], ...o });
  return { ...site, saved: () => site.sent('site.update').map((x) => x.patch) };
}
const field = (name: string | RegExp) => screen.getByLabelText(name) as HTMLInputElement;
const save = async (n: number, sent: () => unknown[]) => { await press('Save'); await waitFor(() => expect(sent()).toHaveLength(n)); };
const button = (name: string) => screen.queryByRole('button', { name });

it('shows a way to save only while something is not saved, and gives the old text back', async () => {
  const { saved } = open();
  expect(button('Save')).toBe(null);
  write(field('Name of the website'), 'New name');
  expect(await Promise.race([mayLeave(), new Promise((r) => setTimeout(r, 20, 'asks'))])).toBe('asks');
  await press('Cancel');
  await press('Discard');
  expect([field('Name of the website').value, button('Save')]).toEqual(['Demo', null]);
  expect(saved()).toEqual([]);
  expect(await mayLeave()).toBe(true);
});

it('whoever may not change it reads it', () => {
  open({}, { scopes: ['content'] });
  expect(field('Name of the website').closest('fieldset')!.disabled).toBe(true);
  expect([button('Add a language'), button('Delete the website')]).toEqual([null, null]);
  expect(screen.getByText('An admin of this server adds addresses.')).toBeTruthy();
});

it('the texts of each language can be written here: the language is chosen on this screen, nobody is asked, and what is typed stays', async () => {
  const site = stage(<Shell><Settings /></Shell>, { route: 'settings', settings: { locales: ['en', 'fr'], tagline: { en: 'Hair and color' } }, scopes: ['design'] });
  const gone = () => screen.getByRole('group', { name: /^What people read where something was removed for good/ });
  const heading = () => within(gone()).getAllByRole('textbox')[0] as HTMLInputElement;
  expect(gone().textContent).toContain('English');
  write(heading(), 'The sale is over');
  await press('French');
  await waitFor(() => expect(site.now.locale).toBe('fr'));
  site.show();
  expect(gone().textContent).toContain('French');
  expect([heading().value, screen.queryByRole('dialog')]).toEqual(['', null]);
  // A tagline that this language does not have is not there as if it were its own: behind the empty field stands what its visitors read.
  const tagline = screen.getByRole('textbox', { name: /^Tagline \(French\)/ }) as HTMLInputElement;
  expect([tagline.value, tagline.placeholder]).toEqual(['', 'Hair and color']);
  expect(screen.getByRole('group', { name: 'Last line of every page (French)' })).toBeTruthy();
  write(heading(), 'La vente est terminée');
  await press('Save');
  await waitFor(() => expect(site.sent('site.update').map((x) => x.patch.gone)).toEqual([{ title: { en: 'The sale is over', fr: 'La vente est terminée' }, text: null }]));
});

describe('the logo', () => {
  const logo = { src: '/media/logo.svg', alt: 'A flower', element: 'my-logo' };
  it('goes away with the script that draws it, which cannot stand without the picture', async () => {
    const { saved } = open({ logo });
    await press('Remove Logo');
    await save(1, saved);
    expect(saved()[0].logo).toEqual({ src: null, alt: null, element: null });
  });
  it('keeps that script when something else is saved, and does not send it: it may be gone by then', async () => {
    const { saved } = open({ logo });
    write(field('Name of the website'), 'New name');
    write(field('What the logo shows, in words'), 'A leaf');
    await save(1, saved);
    expect(saved()[0].name).toBe('New name');
    expect(saved()[0].logo).toEqual({ alt: 'A leaf' });
  });
  it('another picture takes the place of the script', async () => {
    const { saved } = open({ logo }, { answers: { 'media.list': { media: [{ path: 'b.svg', src: '/media/b.svg', mime: 'image/svg+xml', size: 1, sha: 'x', alt: 'A leaf' }] } } });
    await press('Change picture: Logo');
    await press('b.svg');
    await save(1, saved);
    expect(saved()[0].logo).toEqual({ src: '/media/b.svg', alt: 'A leaf', element: null });
  });
});

describe('languages and region', () => {
  it('a language is added and taken out by its name; the main one stays', async () => {
    const { saved } = open({ locales: ['en', 'es'] });
    expect([button('Remove English'), button('Remove Spanish')!.tagName]).toEqual([null, 'BUTTON']);
    write(field('Add a language'), 'vi');
    expect(screen.getByText(/in the new language are yours to write/)).toBeTruthy();
    await press('Remove Spanish');
    expect(screen.getByText(/no longer see the pages in the language you took out/)).toBeTruthy();
    write(field('Add a language'), '?');
    write(field('Code of the language'), 'Norsk');
    expect((button('Add')! as HTMLButtonElement).disabled).toBe(true);
    write(field('Code of the language'), 'nn');
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]!);
    await save(1, saved);
    expect(saved()[0].locales).toEqual(['en', 'vi', 'nn']);
  });
  const at = (id: string, locale: string, title: string, group = id) => ({ id, locale, slug: id, title, status: 'published', path: `/${id}`, group, sections: [] });
  const former = (name: string) => screen.findByLabelText(new RegExp(`^What is written in ${name}`)) as Promise<HTMLSelectElement>;
  const choices = (el: HTMLSelectElement) => [el.selectedOptions[0]!.text, [...el.options].map((o) => o.text)];
  it('a website with one language gets another one in its place, and what is written counts as that', async () => {
    const pages = [at('home', 'en', 'Trang chủ'), at('about', 'en', 'Giới thiệu')];
    const { saved, sent, answers } = open({}, { answers: { 'pages.list': { pages }, 'site.update': { version: 'v2', warnings: ['x'], notes: [{ code: 'language_moved', from: 'en', to: 'vi' }] } } });
    const main = field(/^Main language/) as unknown as HTMLSelectElement;
    expect([main.value, main.options.length > 50]).toEqual(['en', true]);
    write(main, 'vi');
    const what = await former('English');
    expect(choices(what)).toEqual(['Counts as Vietnamese from now on', ['Visitors do not see it', 'Counts as Vietnamese from now on']]);
    expect(what.closest('.field')!.textContent).toContain('2 pages: Trang chủ and Giới thiệuThe texts stay as they are.');
    expect(screen.queryByText(/no longer see the pages in the language you took out|yours to write/)).toBe(null);
    (answers['pages.list'] as any).pages = pages.map((x) => ({ ...x, locale: 'vi' }));
    await save(1, saved);
    expect(sent('site.update')[0]).toMatchObject({ patch: { locales: ['vi'], defaultLocale: 'vi' }, formerLocales: { en: 'vi' } });
    expect(await screen.findByText('What was written in English counts as Vietnamese now. The texts are the same.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText(/^What is written in English/)).toBe(null));
  });
  it('a language with something written in it goes only when the person knows what, or says which language it is', async () => {
    const uses = [{ entity: 'page', id: 'om', title: 'Om oss' }, { entity: 'menu', id: 'main:nb' }, { entity: 'settings', id: 'tagline' }].map((x) => ({ ...x, gone: { entity: 'settings', id: 'locales' } }));
    const { saved, sent } = open({ locales: ['en', 'nb'] }, { answers: {
      'pages.list': { pages: [at('home', 'en', 'Home'), at('om', 'nb', 'Om oss'), at('team', 'en', 'Team'), at('team-nb', 'nb', 'Folk', 'team')] },
      'site.update': (x: any) => { if (!x.patch.locales.includes('nb') && !x.formerLocales) throw new ApiError({ code: 'language_in_use', message: 'no', data: { locales: ['nb'], total: 3, uses } }); return { version: 'v2' }; },
    } });
    await press('Remove Norwegian Bokmål');
    // Not English: the page "Team" is there in both.
    expect(choices(await former('Norwegian Bokmål'))).toEqual(['Visitors do not see it', ['Visitors do not see it']]);
    await press('Save');
    expect(await screen.findByText('Visitors will no longer see what is written in Norwegian Bokmål: Om oss, Menu: At the top, and Tagline. It stays stored, and is back when you add the language again.')).toBeTruthy();
    await press('Cancel');
    await waitFor(() => expect(button('Take the language out')).toBe(null));
    expect(saved()).toHaveLength(1);
    await press('Save');
    await press('Take the language out');
    await waitFor(() => expect(sent('site.update')).toHaveLength(3));
    expect(sent('site.update')[2]).toMatchObject({ patch: { locales: ['en'] }, formerLocales: { nb: 'hide' } });
  });
  it('what is there in both languages is named, also an article that the screen does not know', async () => {
    const both = ['Balayage', 'Gel'].map((title) => ({ entity: 'entry', id: title, title }));
    open({ locales: ['en', 'vi'] }, { answers: {
      'pages.list': { pages: [at('home', 'en', 'Home')] },
      'site.update': (x: any) => { if (x.formerLocales?.en === 'vi') throw new ApiError({ code: 'translation_exists', message: 'no', field: 'formerLocales.en', data: { total: 7, both } }); return { version: 'v2' }; },
    } });
    write(field(/^Main language/), 'vi');
    await press('Remove English');
    const what = await former('English');
    expect(what.value).toBe('vi');
    await press('Save');
    await waitFor(() => expect(what.closest('.field')!.querySelector('.err')?.textContent).toBe('These are there in both languages: Balayage, Gel, and 2 more. Delete one of each, or choose “Visitors do not see it”.'));
  });
  it('a website from before whose home page is in a language that it does not have says so, and what is there can count as the main one', async () => {
    const { sent } = open({ locales: ['de'], defaultLocale: 'de' }, { answers: { 'pages.list': { pages: [at('home', 'en', 'Start')] }, 'site.update': { version: 'v1' } } });
    const what = await former('English');
    expect(what.value).toBe('hide');
    write(what, 'de');
    await press('Save');
    // The settings stay as they are: there is nothing else to send.
    await waitFor(() => expect(sent('site.update')[0]).toEqual({ patch: {}, ifVersion: 'v1', formerLocales: { en: 'de' } }));
  });
  it('a currency is chosen by its name, and can be none', async () => {
    const { saved } = open();
    const currency = field(/^Currency/);
    expect((currency as unknown as HTMLSelectElement).selectedOptions[0]!.textContent).toBe('US Dollar (USD)');
    write(currency, '');
    await save(1, saved);
    expect(saved()[0].currency).toBe(null);
  });
  it('says what time it is in the time zone, or that there is none like it', () => {
    open();
    expect(screen.getByText(/^It is .+ there now\.$/)).toBeTruthy();
    write(field(/^Time zone/), 'Chicago');
    expect(screen.getByText(/Choose one from the list/)).toBeTruthy();
  });
  it('knows a language code and the host in an address', () => {
    expect(['en', 'es-MX', 'EN', 'english', 'e'].map(isLanguage)).toEqual([true, true, false, false, false]);
    expect(['https://www.Example.com/shop?a=1', ' example.com ', 'http://example.com'].map(hostOf)).toEqual(['www.example.com', 'example.com', 'example.com']);
    // With a capital on its own, and small within a sentence, where the language writes it so.
    expect([languageNames('vi')('es'), langName('es', 'vi'), langName('es', 'de'), timeIn('Nowhere/None', 'en')]).toEqual(['Tiếng Tây Ban Nha', 'tiếng Tây Ban Nha', 'Spanisch', undefined]);
  });
});

describe('the buttons', () => {
  const group = (name: string) => within(screen.getByRole('group', { name }));
  const cta = { label: { en: 'Contact', vi: 'Liên hệ' }, href: '/contact', icon: 'mail' };
  it('the button at the top has a text in each language, says what visitors read where one is empty, and goes when all are', async () => {
    const { saved, now, show } = open({ locales: ['en', 'vi'], header: { cta: { ...cta, label: { ...cta.label, de: 'Kontakt' } } } }, { locale: 'vi' });
    expect(screen.queryByRole('group', { name: 'Bar at the bottom of phones' })).toBe(null);
    const top = group('Button at the top'), text = (l: string) => top.getByLabelText(`Text (${l})`) as HTMLInputElement;
    expect([text('English').value, text('Vietnamese').value]).toEqual(['Contact', 'Liên hệ']);
    write(text('Vietnamese'), ' ');
    expect(text('Vietnamese').placeholder).toBe('Contact');
    await save(1, saved);
    expect(saved()[0].header).toEqual({ cta: { label: { vi: null } } });
    write(text('English'), '');
    expect(top.getByText('Empty: visitors read the text in another language. All empty: no button.')).toBeTruthy();
    await save(2, saved);
    expect(saved()[1].header).toEqual({ cta: null }); // also with a text in a language that the site does not show now
    write(text('English'), 'Contact');
    write(text('Vietnamese'), 'Đặt lịch');
    const link = top.getByRole('combobox');
    write(link, '/book');
    fireEvent.blur(link);
    await save(3, saved);
    expect(saved()[2].header).toEqual({ cta: { label: { en: 'Contact', vi: 'Đặt lịch' }, href: '/book' } });
    now.settings.header = { cta: { label: 'Contact', href: '/contact' } };
    now.settings.locales = ['en'];
    show();
    write(group('Button at the top').getByRole('textbox'), '');
    await save(4, saved);
    expect(saved()[3].header).toEqual({ cta: null });
  });
  it('the bar on phones has its fields as long as it is on, also after its own button went', async () => {
    const { saved, now, show } = open({ dock: { enabled: true, cta: { label: 'Book', href: '/book' } } });
    const bar = () => group('Bar at the bottom of phones'), link = () => bar().getByRole('combobox');
    write(bar().getByRole('textbox'), '');
    await save(1, saved);
    expect(saved()[0].dock).toEqual({ cta: null });
    now.settings.dock = { enabled: true };
    show();
    write(bar().getByRole('textbox'), 'Call us');
    write(link(), '');
    fireEvent.blur(link());
    await press('Save');
    // Only the link is missing, so only that field is marked.
    await waitFor(() => expect(link().getAttribute('aria-invalid')).toBe('true'));
    expect([bar().getByRole('textbox').closest('.has-err'), bar().getByRole('textbox').getAttribute('aria-invalid')]).toEqual([null, null]);
    expect(link().closest('.has-err')!.textContent).toContain('Choose where it leads.');
    expect(document.activeElement).toBe(link());
    write(link(), '/book');
    fireEvent.blur(link());
    await save(2, saved);
    expect(saved()[1].dock).toEqual({ cta: { label: 'Call us', href: '/book' } });
  });
  it('a heading has one sign, however many of its settings wait for a publish', async () => {
    const was = { name: 'Demo' }, is = { name: 'Demo 2', logo: { src: '/media/a.svg' }, header: { cta }, dock: { enabled: true, cta } };
    const revision = { id: 7, at: '2027-01-02T00:00:00Z', actor: 'Sam', entity: 'settings', entityId: 'site', change: 'update', needs: 'design', before: JSON.stringify(was), after: JSON.stringify(is) };
    open(is, { answers: { 'publish.pending': { live: 1, added: [], changed: [{ kind: 'settings', id: 'site' }], removed: [], review: 'r' }, 'revisions.list': { revisions: [revision], next: null }, 'history.list': { snapshots: [{ id: 1, createdAt: '2027-01-01T00:00:00Z', actor: 'Sam', message: '', published: true }] } } });
    for (const name of [/^Buttons/, /^Name and logo/]) await waitFor(() => expect(within(screen.getByRole('heading', { level: 2, name })).getAllByRole('button', { name: 'Change not live yet' })).toHaveLength(1));
  });
  it('a button without a link is not saved, and what was not touched is not sent', async () => {
    const { saved } = open({ dock: { enabled: true, cta } });
    write(field('Name of the website'), 'Demo 2');
    await save(1, saved);
    expect([saved()[0].header, saved()[0].dock]).toEqual([undefined, undefined]);
    expect(group('Bar at the bottom of phones').getByText(/the bar has the button from the top/)).toBeTruthy();
    write(group('Button at the top').getByRole('textbox'), 'Book');
    await press('Save');
    expect(await screen.findByText('Choose where it leads.')).toBeTruthy();
    expect(saved()).toHaveLength(1);
  });
});

describe('the search at the top', () => {
  const page = (locale: string, path: string, title: string, search?: true) => ({ id: path, locale, slug: path, title, status: 'published', path, group: title === 'Home' ? 'home' : 'blog', sections: [], search });
  const select = () => field(/^Search at the top/) as unknown as HTMLSelectElement;
  const choices = () => [...select().options].map((o) => o.text);
  it('leads to a page that shows results, one for all languages, and is off until somebody chooses it', async () => {
    const { saved, now, show } = open({ locales: ['en', 'vi'] }, { answers: { 'pages.list': { pages: [page('en', '/', 'Home'), page('vi', '/vi/blog', 'Bài viết', true), page('en', '/blog', 'Blog', true)] } } });
    await waitFor(() => expect(choices()).toEqual(['No search', 'Blog']));
    write(select(), '/blog');
    await save(1, saved);
    expect(saved()[0].header).toEqual({ search: '/blog' });
    now.settings.header = { search: '/vi/blog' };
    show();
    expect(select().value).toBe('/blog');
    write(select(), '');
    await save(2, saved);
    expect(saved()[1].header).toEqual({ search: null });
    for (const [search, said] of [['/', /^The search at the top leads to \/, but that page has no search/], ['/gone', 'No page has this address.']] as const) {
      now.settings.header = { search };
      show();
      expect([choices().at(-1), !!screen.getByText(said)]).toEqual([search, true]);
    }
  });
  it('says what is missing when no page shows results', async () => {
    open({}, { answers: { 'pages.list': { pages: [page('en', '/', 'Home')] } } });
    expect(await screen.findByText('None of your pages has a search yet. Your assistant can add one.')).toBeTruthy();
    expect(select().disabled).toBe(true);
  });
});

it('a refused save leads to the marked field and brings it out from under the bar with Save, with its message', async () => {
  let y = 0; // happy-dom lays nothing out: the field ends 10 pixels above the edge of the window, the bar 16, and it is 80 tall
  const at = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 900, height: bottom - top }) as DOMRect;
  vi.spyOn(window, 'scrollBy').mockImplementation(((_: number, by: number) => { y += by; }) as typeof scrollBy);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.matches('.saver') ? at(innerHeight - 96, innerHeight - 16) : this.closest('.has-err') ? at(innerHeight - 90 - y, innerHeight - 10 - y) : at(0, 0);
  });
  open({ dock: { enabled: true } });
  write(within(screen.getByRole('group', { name: 'Bar at the bottom of phones' })).getByRole('textbox'), 'Call us');
  await press('Save');
  const message = await screen.findByText('Choose where it leads.'), marked = message.closest('.has-err')!;
  expect(marked.contains(document.activeElement)).toBe(true);
  expect(marked.getBoundingClientRect().bottom).toBeLessThan(innerHeight - 96);
});

describe('the last line of every page', () => {
  const standard = () => screen.getByRole('radio', { name: /All rights reserved/ }) as HTMLInputElement;
  const line = () => screen.queryByRole('textbox', { name: /^Last line of every page/ }) as HTMLInputElement | null;
  it('is the standard one until the person writes another, and can go back to it', async () => {
    const { saved, now, show } = open();
    expect([standard().checked, line()]).toEqual([true, null]);
    fireEvent.click(screen.getByRole('radio', { name: 'My own line' }));
    expect(line()!.value).toBe('© {year} Demo');
    write(line()!, 'Texts under CC BY 4.0');
    await save(1, saved);
    expect(saved()[0].footer).toEqual({ note: 'Texts under CC BY 4.0' });
    now.settings.footer = { note: 'Texts under CC BY 4.0' };
    show();
    fireEvent.click(standard());
    await save(2, saved);
    expect(saved()[1].footer).toEqual({ note: null });
  });
  it('can be empty, which is not the standard line', async () => {
    const { saved, now, show } = open();
    fireEvent.click(screen.getByRole('radio', { name: 'My own line' }));
    write(line()!, '');
    await save(1, saved);
    expect(saved()[0].footer).toEqual({ note: '' });
    now.settings.footer = { note: '' };
    show();
    expect([standard().checked, line()!.value]).toEqual([false, '']);
  });
  it('is changed only for the language that is open', async () => {
    const { saved } = open({ locales: ['en', 'vi'], footer: { note: '© {year} Salon' } }, { locale: 'vi' });
    write(line()!, 'CC BY 4.0');
    await save(1, saved);
    expect(saved()[0].footer).toEqual({ note: { en: '© {year} Salon', vi: 'CC BY 4.0' } });
  });
});

describe('the pages on social networks', () => {
  const profiles = () => field(/^Your pages on social networks/);
  it('are one address per line, also as people type it', async () => {
    const { saved } = open({ business: { sameAs: ['https://github.com/example'] } });
    write(profiles(), 'https://github.com/example\n\n linkedin.com/company/example \n');
    await save(1, saved);
    expect(saved()[0].business).toEqual({ sameAs: ['https://github.com/example', 'https://linkedin.com/company/example'] });
  });
  it('a line that is no web address is named, and nothing is saved', async () => {
    const { saved } = open();
    for (const wrong of ['our page', 'me@example.com', 'javascript:alert(1)']) {
      write(profiles(), `https://github.com/example\n${wrong}`);
      await press('Save');
      await waitFor(() => expect(profiles().closest('.field')!.textContent).toContain(`“${wrong}” is not a web address`));
      expect(document.activeElement).toBe(profiles());
    }
    expect(saved()).toEqual([]);
  });
});

/** A field of the group with this name: the heading and the text stand in two of them. */
const inGroup = (group: RegExp, name: string) => within(screen.getByRole('group', { name: group })).getByLabelText(name) as HTMLInputElement;
const wrong = (name: string) => inGroup(/^What people read at a wrong address/, name);
const gone = (name: string) => inGroup(/^What people read where something was removed for good/, name);

describe('the texts for a wrong address', () => {
  const all = () => ['Heading', 'Text', 'Button to the home page'].map(wrong);
  it('show the standard ones as a hint, in the language that is open, and are saved only where the person wrote one', async () => {
    const { saved } = open({ locales: ['en', 'vi'] }, { locale: 'vi' });
    expect(all().map((x) => [x.value, x.placeholder])).toEqual([['', 'Không tìm thấy trang'], ['', 'Trang bạn tìm không tồn tại hoặc đã chuyển chỗ.'], ['', 'Về trang chủ']]);
    write(wrong('Heading'), 'Lạc đường?');
    await save(1, saved);
    expect(saved()[0]).toEqual({ notFound: { title: { en: '', vi: 'Lạc đường?' }, text: null, button: null } });
  });
  it('are changed only for the language that is open; an empty one is the standard one again', async () => {
    const { saved } = open({ locales: ['en', 'vi'], notFound: { title: 'Lost?', text: { en: 'Call us.' }, button: { vi: 'Trang đầu' } } });
    expect(all().map((x) => x.value)).toEqual(['Lost?', 'Call us.', '']);
    write(wrong('Heading'), 'Gone');
    write(wrong('Text'), '');
    await save(1, saved);
    expect(saved()[0].notFound).toEqual({ title: { en: 'Gone', vi: 'Lost?' }, text: null });
  });
  it('are others where something was removed for good, also with a page of the site at wrong addresses', async () => {
    const { saved } = open({ locales: ['en', 'vi'], notFoundPage: 'lost', gone: { text: { en: 'Ask us.' } } });
    expect(['Heading', 'Text'].map(gone).map((x) => [x.value, x.placeholder])).toEqual([['', 'This page is gone'], ['Ask us.', 'It was removed for good and has not moved to another address.']]);
    write(gone('Heading'), 'The sale is over');
    await save(1, saved);
    expect(saved()[0]).toEqual({ gone: { title: { en: 'The sale is over', vi: '' } } });
    write(gone('Heading'), '');
    write(gone('Text'), '');
    await save(2, saved);
    expect(saved()[1]).toEqual({ gone: null });
  });
});

describe('the page for a wrong address', () => {
  const page = (id: string, locale: string, slug: string, title: string, more = {}) => ({ id, locale, slug, title, status: 'published', path: `/${slug}`, group: id.replace('-vi', ''), sections: [], ...more });
  const select = () => field('Page to show') as unknown as HTMLSelectElement;
  it('is any of the site but the home page, and the texts wait for whoever goes back to them', async () => {
    const pages = [page('home', 'en', '', 'Home'), page('lost-vi', 'vi', 'lac-duong', 'Lạc đường?'), page('lost', 'en', 'lost', 'Lost page')];
    const { saved, now, show } = open({ locales: ['en', 'vi'], notFound: { title: 'Lost?' } }, { answers: { 'pages.list': { pages } } });
    await waitFor(() => expect([...select().options].map((o) => o.text)).toEqual(['None, only the text below', 'Lost page']));
    write(select(), 'lost');
    expect([screen.getAllByLabelText('Heading'), !!screen.getByText(/^Visitors see this page at every wrong address/)]).toEqual([[gone('Heading')], true]);
    await save(1, saved);
    expect(saved()[0]).toEqual({ notFoundPage: 'lost' });
    now.settings.notFoundPage = 'gone';
    show();
    expect(select().selectedOptions[0]!.text).toBe('gone');
    write(select(), '');
    expect(wrong('Heading').value).toBe('Lost?');
    await save(2, saved);
    expect(saved()[1].notFoundPage).toBe(null);
  });
  it('has no address, so no link can lead there', async () => {
    open({ notFoundPage: 'lost', header: { cta: { label: 'Go', href: '/lost' } } }, { answers: { 'pages.list': { pages: [page('home', 'en', '', 'Home'), page('lost', 'en', 'lost', 'Lost page', { notFound: true })] } } });
    expect(await screen.findByText('No page has this address.')).toBeTruthy();
    await waitFor(() => expect(select().selectedOptions[0]!.text).toBe('Lost page'));
  });
});

describe('the pages for buyers', () => {
  const page = (id: string, locale: string, slug: string, title: string) => ({ id, locale, slug, title, status: 'published', path: `/${slug}`, group: id.replace('-vi', ''), sections: [] });
  const PAGES = [page('home', 'en', '', 'Home'), page('privacy-vi', 'vi', 'rieng-tu', 'Quyền riêng tư'), page('privacy', 'en', 'privacy', 'Privacy'), page('terms', 'en', 'terms', 'Terms of sale'), page('lost', 'en', 'lost', 'Lost page')];
  const chosen = () => ['Privacy page', 'Page with your terms'].map((name) => field(name) as unknown as HTMLSelectElement);
  it('are chosen among those of the site that have an address, and taken out again', async () => {
    const { saved, now, show } = open({ locales: ['en', 'vi'], notFoundPage: 'lost' }, { answers: { 'pages.list': { pages: PAGES } } });
    await waitFor(() => expect(chosen().map((x) => [...x.options].map((o) => o.text))).toEqual([['Not chosen', 'Privacy', 'Terms of sale'], ['Not chosen', 'Privacy', 'Terms of sale']]));
    expect(screen.getByText(/^Buyers find a link to each at the checkout/)).toBeTruthy();
    write(chosen()[0]!, 'privacy');
    write(chosen()[1]!, 'terms');
    await save(1, saved);
    expect(saved()[0]).toEqual({ legal: { privacy: 'privacy', terms: 'terms' } });
    now.settings.legal = { privacy: 'privacy', terms: 'terms' };
    show();
    expect(chosen().map((x) => x.selectedOptions[0]!.text)).toEqual(['Privacy', 'Terms of sale']);
    write(chosen()[0]!, '');
    await save(2, saved);
    expect(saved()[1]).toEqual({ legal: { privacy: null } });
    now.settings.legal = { terms: 'terms' };
    show();
    write(chosen()[1]!, '');
    await save(3, saved);
    expect(saved()[2]).toEqual({ legal: null });
  });
});

it('the fade between pages can be switched on and off', async () => {
  const { saved, now, show } = open();
  const box = () => screen.getByRole('checkbox', { name: /^Fade from one page to the next/ }) as HTMLInputElement;
  fireEvent.click(box());
  await save(1, saved);
  expect(saved()[0].pageTransitions).toBe(true);
  now.settings.pageTransitions = true;
  show();
  fireEvent.click(box());
  await save(2, saved);
  expect(saved()[1].pageTransitions).toBe(null);
});

describe('the address of the website', () => {
  it('is added as people paste it and works at once; a refusal stands at the field', async () => {
    let refuse = true;
    const { sent, now } = open({}, {
      scopes: ['admin'], answers: { 'site.domains.add': ({ domain }: any) => { if (refuse) throw new ApiError({ code: 'domain_taken', message: 'Taken.', field: 'domain', data: { site: 'rose' } }); now.domains = [domain]; return {}; } },
    });
    const box = field(/^Add an address/);
    write(box, 'https://www.example.com/');
    await press('Add');
    await waitFor(() => expect(box.closest('.has-err')!.textContent).toContain('The site “rose” has this domain already.'));
    refuse = false;
    await press('Add');
    expect((await screen.findByRole('link', { name: 'www.example.com' })).getAttribute('href')).toBe('https://www.example.com');
    expect(sent('site.domains.add')).toEqual([{ domain: 'www.example.com' }, { domain: 'www.example.com' }]);
    expect(sent('site.update')).toEqual([]);
  });
  it('before the first publish it says that the website opens there after that', async () => {
    const { calls } = open({}, { scopes: ['admin'], answers: { 'site.domains.add': {}, 'publish.pending': { live: null, added: [], changed: [], removed: [], review: '1-a' } } });
    await waitFor(() => expect(calls.some(([name]) => name === 'publish.pending')).toBe(true));
    write(field(/^Add an address/), 'www.example.com');
    await press('Add');
    expect((await screen.findByText(/^www\.example\.com is added\./)).textContent).toMatch(/leads to this server and you have published\.$/);
  });
  it('goes away after a question', async () => {
    const { sent } = open({}, { scopes: ['admin'], domains: ['example.com'] });
    await press('Remove example.com');
    await screen.findByText(/^Remove example\.com\?/);
    expect(sent('site.domains.remove')).toEqual([]);
    await press('Remove');
    await waitFor(() => expect(sent('site.domains.remove')).toEqual([{ domain: 'example.com' }]));
  });
  it('one of several is the main one, and the others can lead there', async () => {
    const { saved } = open({}, { domains: ['example.com', 'www.example.com'] });
    write(field(/^Main address/), 'www.example.com');
    fireEvent.click(field('Send visitors of the other addresses there'));
    await save(1, saved);
    expect(saved()[0]).toMatchObject({ primaryDomain: 'www.example.com', redirectToPrimary: true });
  });
  it('says what counts at once and what waits for a publish', () => {
    open({}, { domains: ['example.com', 'www.example.com'] });
    expect(screen.getByText(/Adding or removing an address works at once\.$/)).toBeTruthy();
    expect(field(/^Main address/).closest('.field')!.textContent).toMatch(/goes live once you save and publish\.$/);
  });
  it('stays out of what is saved while nobody chose a main one', async () => {
    const { saved } = open({}, { domains: ['example.com', 'www.example.com'] });
    write(field('Name of the website'), 'New name');
    await save(1, saved);
    for (const x of ['primaryDomain', 'trailingSlash']) expect(Object.keys(saved()[0])).not.toContain(x);
  });
  it('alone, the same name with or without www can lead there', async () => {
    const { saved } = open({}, { domains: ['www.example.com'] });
    fireEvent.click(field('Send visitors of example.com to www.example.com'));
    await save(1, saved);
    expect(saved()[0]).toMatchObject({ primaryDomain: 'www.example.com', redirectToPrimary: true });
  });
  it('alone on a server with other websites it says that the other name has to be added too', () => {
    const said = () => field(/^Send visitors of/).closest('label')!.textContent;
    open({}, { domains: ['example.com'], everyName: false });
    expect(said()).toMatch(/^Send visitors of www\.example\.com to example\.com.*www\.example\.com must be in the list above too/);
    cleanup();
    open({}, { domains: ['example.com', 'www.example.com'], everyName: false });
    expect(said()).toBe('Send visitors of the other addresses there');
  });
  it('on one\'s own computer opens where the admin does, with its port, and has no other name that could lead there', () => {
    open({}, { domains: ['shop.localhost'] });
    expect(screen.queryByLabelText(/^Send visitors/)).toBeNull();
    cleanup();
    open({}, { domains: ['example.com', '127.0.0.1', 'shop.localhost'] });
    const { port } = location, leads = screen.getAllByRole('link').map((x) => x.getAttribute('href'));
    expect(port).toMatch(/\d/);
    expect(leads.filter((x) => /example\.com|127|shop/.test(x!))).toEqual(['https://example.com', `http://127.0.0.1:${port}`, `http://shop.localhost:${port}`]);
    expect(liveUrl({ slug: 'demo', settings: { name: 'Demo' }, domains: ['shop.localhost'], published: 1 } as any, '/prices')).toBe(`http://shop.localhost:${port}/prices`);
  });
  it('is needed beside other websites: without one it says that visitors cannot open this one', () => {
    open();
    expect(screen.getByText('Your website has no address of its own yet.')).toBeTruthy();
    cleanup();
    open({}, { everyName: false });
    expect(screen.getByText(/^Visitors cannot open this website\. .* each opens only at its own addresses\.$/)).toBeTruthy();
  });
  it('that is no address of the website is said once more when others are to lead there', async () => {
    const to = 'typo.example.org';
    const { saved } = open({ primaryDomain: to }, { domains: ['example.com'], answers: { 'site.update': { version: 'b', warnings: ['x'], notes: [{ code: 'domain_not_mapped', to }] } } });
    fireEvent.click(field(`Send visitors of www.${to} to ${to}`));
    await save(1, saved);
    expect(await screen.findByText(/^The main address typo\.example\.org does not belong to this website/)).toBeTruthy();
  });
  it('ends with a slash when those of a former website did, also before it has a domain', async () => {
    const { saved, now, show } = open();
    fireEvent.click(field(/^Addresses end with a slash/));
    await save(1, saved);
    expect(saved()[0].trailingSlash).toBe(true);
    now.settings.trailingSlash = true;
    show();
    fireEvent.click(field(/^Addresses end with a slash/));
    await save(2, saved);
    expect(saved()[1].trailingSlash).toBe(null);
  });
});

it('the list of websites says which of them visitors cannot open, and who makes another one reads that each needs its names', async () => {
  const site = (slug: string, domains: string[], everyName = false) => ({ slug, name: slug, createdAt: '2027-01-01T00:00:00Z', domains, everyName });
  const shut = async (...sites: object[]) => {
    vi.spyOn(api, 'call').mockImplementation(async () => ({ sites }) as any);
    stage(<Sites />, { answers: { 'site.create': {} } });
    const rows = (await screen.findAllByRole('row')).slice(1), names = rows.filter((x) => x.textContent!.includes('Visitors cannot open this website.')).map((x) => x.querySelector('b')!.textContent);
    await press('New site');
    const hint = within(document.querySelector<HTMLElement>('dialog')!).queryByText(/each opens only at its own domains\. .* www\.$/);
    cleanup();
    return [names, !!hint];
  };
  expect(await shut(site('rose', []), site('lily', ['lily.example']))).toEqual([['rose'], true]);
  expect(await shut(site('rose', [], true), site('lily', []))).toEqual([['lily'], true]); // the server takes the first for every other name
  expect(await shut(site('rose', [], true))).toEqual([[], true]);
});

it('the website is deleted only when somebody typed its id', async () => {
  const deleted: unknown[] = [];
  vi.spyOn(api, 'call').mockImplementation(async (name, input) => { deleted.push([name, input]); return {} as any; });
  open({}, { scopes: ['admin'] });
  await press('Delete the website');
  const dialog = within(document.querySelector<HTMLElement>('dialog')!);
  const go = dialog.getByRole('button', { name: 'Delete for good' }) as HTMLButtonElement;
  write(dialog.getByLabelText('Type demo to confirm'), 'dem');
  expect(go.disabled).toBe(true);
  write(dialog.getByLabelText('Type demo to confirm'), 'demo');
  fireEvent.click(go);
  await waitFor(() => expect(deleted).toEqual([['site.delete', { slug: 'demo', confirm: 'demo' }]]));
  await waitFor(() => expect(location.hash).toBe('#/sites'));
});

it('the copy at Cloudflare says what it does not have: redirects, and the smaller sizes of damaged pictures', async () => {
  const left = { redirectsLeft: [{ why: 'Gone for good.', from: ['/a', '/b'] }], picturesLeft: [{ path: 'photo.jpg', why: 'The file ends too early.' }] };
  stage(<CloudflarePanel liveSnapshot={1} />, { answers: { 'deploy.cloudflare.get': { workerName: 'kz-demo', domains: [], prerequisites: [] }, 'deploy.cloudflare.publish': { dryRun: true, files: 3, bytes: 1000, snapshot: 1, ...left } } });
  await press('Dry run');
  await screen.findByText('1 picture is damaged, so the copy has it only in its original size. Upload it again.');
  for (const said of ['photo.jpg', '2 redirects do not fully work in the copy at Cloudflare.']) expect(screen.getByText(said)).toBeTruthy();
});
