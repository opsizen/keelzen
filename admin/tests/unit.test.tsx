import fs from 'node:fs';
import path from 'node:path';
import { useLayoutEffect } from 'react';
import { Editor } from '@tiptap/core';
import { describe, expect, it, afterEach, vi as vitest } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import en from '../src/i18n/en.json';
import vi from '../src/i18n/vi.json';
import { loadDict, makeFmt, translate } from '../src/i18n';
import { api, ApiError, hasScope, openPreview, previewUrl, tokenStore, unwrap } from '../src/lib/api';
import { returnCursor } from '../src/lib/editing';
import { clock, span } from '../src/lib/fmt';
import { hourName } from '../src/lib/moments';
import { parseHash, siteHref } from '../src/lib/router';
import { PART_BYTES, uploadFile, uploadNew } from '../src/lib/upload';
import { makeSession, SessionCtx, SiteCtx, SiteProvider, useSite, type SiteState } from '../src/lib/session';
import { articleForm, articleInput, mergeForm } from '../src/lib/article';
import { navGroups } from '../src/lib/nav';
import { toggleCaption, type Change } from '../src/lib/richNodes';
import { cleanPaste, editorHtml, extensions, survives } from '../src/lib/richText';
import { cleanHref, editsFit, sectionTexts, textPatch } from '../src/lib/sectionText';
import { applyOps, type Op } from '../../src/core/html/ops';
import ArticleEditor from '../src/screens/ArticleEditor';
import Records from '../src/screens/Records';
import Media from '../src/screens/Media';
import Palette from '../src/screens/Palette';
import { actorName, changedText, coerceField, contrastRatio, dayIn, loc, mcpConfigs, moveItem, translationMatrix, type Entry, type ItemType, type MediaItem, type PageSummary } from '../src/screens/shared';
import BodyEditor from '../src/ui/BodyEditor';
import { PictureInput } from '../src/ui/Pictures';
import { ConfirmProvider, ErrorBox, Modal, ToastProvider } from '../src/ui/kit';
import { Login } from '../src/screens/Login';

afterEach(cleanup);

const srcDir = path.join(import.meta.dirname, '..', 'src');
const sources = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));

// The browser draws a date field in its own language, so nobody uses one without the day in words under it.
it('there is one field for a day', () => {
  expect(sources(srcDir).filter((f) => /type="date"|'date' : 'text'/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.basename(f))).toEqual(['DateInput.tsx']);
});

// So whoever deletes or takes back something hears first what others lose with it (UndoBar.tsx, useTakeBack.ts). A request and an order are used nowhere,
// a whole website asks for its name, and a product, which no undo brings back, names the pages that show it. A discount code, which no undo brings back either, goes only
// while no order names it (Discounts.tsx).
it('there is one way to take something away, and one to take it back', () => {
  const sent = sources(srcDir).flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/\bcall(?:<.*?>)?\('(undo|revisions\.revert|[\w.]+\.delete)'/g)].map((m) => m[1]!));
  expect([...new Set(sent)].sort()).toEqual(['discounts.delete', 'leads.delete', 'orders.delete', 'products.delete', 'site.delete']);
});

describe('i18n', () => {
  it('Vietnamese text lives only in vi.json', () => {
    const viChars = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;
    // Language names in the picker are written in their own language (endonyms); everything else comes from vi.json.
    const offenders = sources(srcDir).filter((f) => viChars.test(fs.readFileSync(f, 'utf8').replace(/'Tiếng Việt'/g, '')));
    expect(offenders.map((f) => path.basename(f))).toEqual([]);
  });
  it('translates with variables and falls back to English', async () => {
    await loadDict('vi');
    expect(translate('vi', 'common.removeOf', { name: 'A' })).toBe('Gỡ A');
    expect(translate('xx', 'common.save')).toBe('Save');
    expect(translate('en', 'no.such.key')).toBe('no.such.key');
  });
  it('formats money and dates with the site currency and time zone', () => {
    const f = makeFmt('en-US', { currency: 'USD', timeZone: 'America/Chicago' });
    expect(f.money(35)).toBe('$35');
    expect(f.money(35.5)).toBe('$35.50');
    expect(f.date('2026-12-22T15:00:00Z')).toContain('9:00');
    expect(makeFmt('vi', { currency: 'VND' }).money(150000)).toContain('150.000');
  });
  it('writes dates and times in the way of the region that the browser names beside the language', () => {
    const languages = vitest.spyOn(navigator, 'languages', 'get');
    const written = (browser: string[], id: string) => {
      languages.mockReturnValue(browser);
      const f = makeFmt(id, { timeZone: 'UTC' });
      return [f.date('2025-03-08T21:46:00Z'), f.weekday('2025-03-08', '09:30'), clock(id, '21:46'), span(id, '10:00', '19:00'), hourName(id, 1260)].map((x) => x.replace(/\s/g, ' '));
    };
    const [us, gb] = [['Mar 8, 2025, 9:46 PM', 'Sat, Mar 8, 9:30 AM', '9:46 PM', '10 AM – 7 PM', '9 PM'], ['8 Mar 2025, 21:46', 'Sat 8 Mar, 09:30', '21:46', '10:00–19:00', '21']];
    expect(written(['en-US', 'en'], 'en')).toEqual(us);
    expect(written(['en-GB', 'en-US', 'en'], 'en')).toEqual(gb);
    // Somebody uses the admin in another language than the browser, or the browser names no region.
    expect([written(['de-AT', 'de'], 'en'), written(['en'], 'en')]).toEqual([us, us]);
    expect([written(['es-ES'], 'es')[0], written(['es-MX', 'es'], 'es')[0]]).toEqual(['8 mar 2025, 21:46', '8 mar 2025, 9:46 p.m.']);
    // Such a time ends the sentence, and any other has the period of the sentence behind it.
    expect(['9:46 p.m.', '21:46'].flatMap((time) => [translate('en', 'settings.timeNow', { time }), translate('en', 'hist.seen', { from: time, to: time })]))
      .toEqual(['It is 9:46 p.m. there now.', 'Visitors saw it from 9:46 p.m. to 9:46 p.m.', 'It is 21:46 there now.', 'Visitors saw it from 21:46 to 21:46.']);
    // The signs of the admin stay, whatever those of the region are.
    expect(written(['zh-Hant-TW', 'zh'], 'zh')[1]).toBe('3月8日周六 09:30');
    languages.mockRestore();
  });
  it('shows a calendar day as that day in every time zone', () => {
    for (const timeZone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) expect(makeFmt('en-US', { timeZone }).day('2027-01-31')).toBe('Jan 31, 2027');
    expect(['en', 'nb', 'de', 'ja', 'vi'].map((id) => makeFmt(id, { timeZone: 'Pacific/Pago_Pago' }).fullDay('2027-04-03'))).toEqual(['Saturday, April 3, 2027', 'lørdag 3. april 2027', 'Samstag, 3. April 2027', '2027年4月3日土曜日', 'Thứ Bảy, 3 tháng 4, 2027']);
    expect(dayIn('2027-01-31', 'America/Chicago')).toBe('2027-01-31');
    expect(dayIn('2027-02-01T03:00:00Z', 'America/Chicago')).toBe('2027-01-31');
  });
});

describe('text view of a section', () => {
  const html = `<section data-kz-section="a"   class='kz-section'>
  <!-- keep me -->
  <h2>Our <em>best</em> nails &amp; care</h2>
  <p>
    One<br>two
  </p>
  <ul><li>First</li><li><a href="/x">Second</a></li></ul>
  <a class="kz-btn" href="/book" >Book now</a>
  <img src="/media/a.jpg" alt="A room">
  <svg viewBox="0 0 1 1"><text>no text of the page</text></svg>
</section>`;
  const key = (value: string) => sectionTexts(html).flatMap((g) => g.fields).find((f) => f.value === value)!.key;
  it('lists headings, paragraphs, list items, buttons, links and pictures with their full text', () => {
    expect(sectionTexts(html).map((g) => [g.kind, ...g.fields.map((f) => f.value)])).toEqual([
      ['heading', 'Our', 'best', 'nails & care'],
      ['paragraph', 'One', 'two'],
      ['listItem', 'First'],
      ['listItem', 'Second', '/x'],
      ['button', 'Book now', '/book'],
      ['picture', '/media/a.jpg', 'A room'],
    ]);
    const long = 'word '.repeat(200).trim();
    expect(sectionTexts(`<section><p>${long}</p></section>`)[0]!.fields[0]!.value).toBe(long);
  });
  it('changes only the edited texts; the server keeps every other byte', () => {
    const edits = { [key('best')]: 'finest', [key('nails & care')]: 'nails < hands', [key('two')]: 'three', [key('Book now')]: 'Book a visit', [key('/book')]: 'example.com/book', [key('A room')]: 'The room' };
    expect(applyOps(html, textPatch(sectionTexts(html), edits) as Op[])).toBe(html
      .replace('<em>best</em> nails &amp; care', '<em>finest</em> nails &lt; hands').replace('<br>two', '<br>three')
      .replace('href="/book" >Book now', 'href="https://example.com/book" >Book a visit').replace('alt="A room"', 'alt="The room"'));
    expect(textPatch(sectionTexts(html), { [key('best')]: 'best' })).toEqual([]);
  });
  it('emptying a text leaves the texts after it in their place', () => {
    expect(applyOps(html, textPatch(sectionTexts(html), { [key('One')]: '', [key('two')]: 'Two' }) as Op[])).toMatch(/<p>\s*<br>Two\s*<\/p>/);
  });
  it('edits fit a newer version only where it still says the same', () => {
    const edits = { [key('best')]: 'finest' };
    expect(editsFit(sectionTexts(html), sectionTexts(html.replace('First', 'Other')), edits)).toBe(true);
    expect(editsFit(sectionTexts(html), sectionTexts(html.replace('best', 'great')), edits)).toBe(false);
    expect(editsFit(sectionTexts(html), sectionTexts(html.replace('<!-- keep me -->', '<h2>New <em>one</em></h2>')), edits)).toBe(false);
  });
  it('makes a link of an address as people type it', () => {
    expect(['/a', '#top', 'tel:+15555550100', '{phone}', 'example.com/a', 'me@example.com', 'contact', ''].map(cleanHref))
      .toEqual(['/a', '#top', 'tel:+15555550100', '{phone}', 'https://example.com/a', 'mailto:me@example.com', '/contact', '']);
  });
});

describe('article editor', () => {
  const type: ItemType = {
    id: 'article', name: 'Article', kind: 'article', url: '/blog/{slug}',
    fields: [
      { name: 'summary', label: 'Summary', type: 'text' }, { name: 'cover', label: 'Cover picture', type: 'image' }, { name: 'body', label: 'Text', type: 'richtext', required: true },
      { name: 'categories', label: 'Categories', type: 'ref', to: 'category', many: true }, { name: 'author', label: 'Author', type: 'ref', to: 'author' },
    ],
  } as ItemType;
  const entry: Entry = { id: 'article-a', type: 'article', locale: 'en', group: 'article-a', slug: 'a', title: 'A', status: 'draft', order: 0, path: null, date: '2027-02-01T03:00:00Z', updatedAt: 'v1', fields: { body: '<p>Hi <kz-icon name="star"></kz-icon></p>', categories: ['news'], author: 'robin' }, seo: { description: 'D' } };

  it('opens a text in the visual editor only when it survives the round trip', () => {
    for (const ok of ['', '<p>One</p>', 'Plain text', '<h2>A</h2>\n<p>B <b>c</b> <i>d</i></p>\n', '<ul>\n  <li>One</li>\n  <li>Two<ol><li>Three</li></ol></li>\n</ul>', '<p><em><strong>x</strong></em> <a href="/a">y</a></p>', '<blockquote>Said</blockquote><img src="/media/a.jpg" alt="A">', '<p>A<br>B</p><hr>',
      // What an article from another website has.
      '<h2 id="part-2">Two</h2><p><a href="#part-2">Back</a></p>',
      '<a href="/media/a-large.jpg"><img src="/media/a.jpg" alt="A"></a>', '<figure><img src="/media/a.jpg" alt=""><figcaption>At <a href="/x"><em>home</em></a></figcaption></figure>\n<figure><a href="/b" rel="nofollow"><img src="/media/a.jpg" alt="A"></a><figcaption>There</figcaption></figure>',
      '<div class="kz-gallery tight">\n<a href="/media/a-large.jpg"><img src="/media/a.jpg" alt="A"></a>\n<figure><a href="/media/b-large.jpg"><img src="/media/b.jpg" alt=""></a><figcaption>At home</figcaption></figure>\n<img src="/media/c.jpg" alt="C">\n</div>\n<p>On.</p>',
      '<table>\n<thead>\n<tr><th>Ride</th><th scope="col">Oil</th></tr>\n</thead>\n<tbody>\n<tr><td rowspan="2">Wet</td><td>Much<ul><li>and often</li></ul></td></tr>\n<tr><td><p>A</p><p>B</p></td></tr>\n</tbody>\n</table>', '<table><tr><td>1</td></tr></table>',
      '<div class="kz-media ratio-16x9"><iframe src="https://player.vimeo.com/video/12345" title="A ride" loading="lazy" allowfullscreen></iframe></div><kz-video mp4="/media/a.mp4" controls title="A bell"></kz-video>', '<p>3 m<sup>2</sup> of <strong>H<sub>2</sub>O</strong></p>', '<pre><code>.a {\n  color: red;\n}</code></pre>'])
      expect([ok, survives(ok)]).toEqual([ok, { ok: true, lost: [] }]);
    expect(survives('<p>Hi <kz-icon name="star"></kz-icon></p>')).toEqual({ ok: false, lost: ['<kz-icon>'] });
    expect(survives('<p class="kz-lead">Hi</p>')).toEqual({ ok: false, lost: ['class'] });
    expect(survives('<table class="kz-table"><tr><td>1</td></tr></table>')).toEqual({ ok: false, lost: ['class'] });
    expect(survives('<a href="/a" class="kz-btn"><img src="/media/a.jpg" alt="A"></a>').ok).toBe(false);
    expect(survives('<div class="kz-gallery"><div><img src="/media/a.jpg" alt="A"></div></div>').ok).toBe(false);
    expect(survives('<p><a href="/a" target="_blank" rel="noopener">x</a></p>').ok).toBe(true);
  });
  it('turns the bold and italic styles of a pasted text into tags and drops the other styles', () => {
    expect(cleanPaste('<style>p{color:red}</style><b style="font-weight:normal"><p style="color:red">One <span style="font-weight:700">two</span> <span style="font-style:italic">three</span></p></b><h2 style=\'font-weight:700\'>Four</h2>'))
      .toBe('<p>One <span><strong>two</strong></span> <span><em>three</em></span></p><h2>Four</h2>');
  });
  it('shows such a text as HTML and says why', async () => {
    const site = { slug: 'demo', locale: 'en', call: async () => ({ pages: [] }) } as unknown as SiteState;
    let got = '';
    const { container } = render(<SiteCtx.Provider value={site}><BodyEditor value={entry.fields.body as string} onChange={(x) => { got = x; }} label="Text" locale="en" /></SiteCtx.Provider>);
    expect(screen.getByText(/open as HTML because/).textContent).toContain('<kz-icon>');
    expect(container.querySelector('.ProseMirror')).toBe(null);
    expect(got).toBe('');
  });
  it('loads the pictures of the site that is open, also on the host of another one, and keeps their plain address in the text', async () => {
    const item: MediaItem = { path: 'cover.png', mime: 'image/png', size: 1, sha: 'a'.repeat(64), createdAt: '2027-01-31T00:00:00Z', src: '/media/cover.png' };
    const site = { slug: 'second', locale: 'en', types: [], info: { settings: { locales: ['en'], defaultLocale: 'en' } }, call: async (name: string) => (name === 'media.list' ? { total: 1, media: [item] } : { pages: [] }) } as unknown as SiteState;
    const session = makeSession({ id: 't', name: 'n', scopes: ['content'], site: null }, [], () => {});
    const show = (ui: React.ReactNode) => render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}>{ui}</SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
    const shown = () => [...document.querySelectorAll('img')].map((x) => x.getAttribute('src'));
    const draft = `/media/cover.png?v=${'a'.repeat(16)}&site=second`;

    show(<Media />);
    await screen.findByText('cover.png');
    expect(shown()).toEqual([draft]);
    fireEvent.click(screen.getByRole('button', { name: 'cover.png' }));
    expect(shown()).toEqual([draft, draft]);
    cleanup();

    show(<><PictureInput value="/media/cover.png" label="Cover" onChange={() => {}} /><PictureInput value="https://example.com/a.png" label="Other" onChange={() => {}} /></>);
    expect(shown()).toEqual(['/media/cover.png?site=second', 'https://example.com/a.png']);
    fireEvent.click(screen.getByRole('button', { name: 'Change picture: Cover' }));
    await screen.findByText('cover.png');
    expect(shown()).toContain(draft);
    cleanup();

    let got = '';
    show(<BodyEditor value={'<p>Hi</p><img src="/media/cover.png" alt="A">'} onChange={(x) => { got = x; }} label="Text" locale="en" />);
    await screen.findByText('Hi');
    expect(shown()).toEqual(['/media/cover.png?site=second']);
    fireEvent.click(screen.getByText('Hi'));
    fireEvent.click(screen.getByRole('button', { name: 'Heading' }));
    expect(got).toBe('<h2>Hi</h2><img src="/media/cover.png" alt="A">');
  });
  it('has the focus in the text as soon as a button or the link dialog is done, not a frame later', async () => {
    const site = { slug: 'demo', locale: 'en', call: async () => ({ pages: [] }) } as unknown as SiteState;
    let got = '';
    const { container } = render(<ConfirmProvider><SiteCtx.Provider value={site}><BodyEditor value="<p>Hi</p>" onChange={(x) => { got = x; }} label="Text" locale="en" /></SiteCtx.Provider></ConfirmProvider>);
    const text = container.querySelector<HTMLElement>('.ProseMirror')!;
    const tool = (name: string) => screen.getByRole('button', { name });
    tool('Heading').focus();
    fireEvent.click(tool('Heading'));
    expect([document.activeElement === text, got]).toEqual([true, '<h2>Hi</h2>']);
    tool('Link').focus();
    fireEvent.click(tool('Link'));
    fireEvent.change(await screen.findByLabelText('Text of the link'), { target: { value: 'Us' } });
    fireEvent.change(screen.getByLabelText(/^Link address/), { target: { value: 'about' } });
    fireEvent.submit(document.getElementById('link-form')!);
    expect([document.querySelector('dialog'), document.activeElement === text]).toEqual([null, true]);
    expect(got).toContain('<a href="/about">Us</a>');
  });
  it('takes films and tables', async () => {
    const site = { slug: 'demo', locale: 'en', call: async () => ({ pages: [] }) } as unknown as SiteState;
    let got = '';
    render(<ConfirmProvider><SiteCtx.Provider value={site}><BodyEditor value="<p>Hi</p>" onChange={(x) => { got = x; }} label="Text" locale="en" /></SiteCtx.Provider></ConfirmProvider>);
    const tool = async (name: string) => fireEvent.click(await screen.findByRole('button', { name })), dialog = (id: string) => fireEvent.submit(document.getElementById(id)!);
    const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(await screen.findByText('Hi'));
    await tool('Insert table');
    expect(got).toContain('<thead><tr><th></th><th></th><th></th></tr></thead><tbody><tr><td></td><td></td><td></td></tr>');
    await tool('Add row');
    await tool('Delete column');
    expect(got.match(/<tr>/g)).toHaveLength(4);
    expect(got.match(/<th>/g)).toHaveLength(2);
    await tool('Delete table');
    await tool('Insert video');
    type(/^Link to the video/, 'https://example.com/film');
    type(/^What the video shows/, 'A ride');
    dialog('film-form');
    expect(await screen.findByText(/leads to no video/)).toBeTruthy();
    // The marked field gets the focus with each refusal, and not with each letter that somebody writes in the other one.
    const at = (label: RegExp) => expect(document.activeElement).toBe(screen.getByLabelText(label));
    at(/^Link to the video/);
    screen.getByLabelText(/^What the video shows/).focus();
    type(/^What the video shows/, 'A ride home');
    at(/^What the video shows/);
    dialog('film-form');
    at(/^Link to the video/);
    type(/^What the video shows/, 'A ride');
    type(/^Link to the video/, 'https://youtu.be/abcdefghijk?t=30');
    dialog('film-form');
    expect(got).toContain('<div class="kz-media ratio-16x9"><iframe src="https://www.youtube-nocookie.com/embed/abcdefghijk?start=30" title="A ride" loading="lazy" allowfullscreen=""></iframe></div>');
  });
  it('keeps the link and the caption of a picture together', () => {
    const ed = new Editor({ element: null, injectCSS: false, extensions: extensions(), content: '<p>Hi</p><img src="/media/a.jpg" alt="A">' }), run = (change: Change) => change(ed.chain()).run(), img = '<img src="/media/a.jpg" alt="A">';
    ed.commands.setNodeSelection(4);
    run((c) => c.updateAttributes('image', { href: '/a' }));
    expect(editorHtml(ed)).toBe(`<p>Hi</p><a href="/a">${img}</a>`);
    run(toggleCaption);
    // As long as nothing is written there is none.
    expect(editorHtml(ed)).toBe(`<p>Hi</p><a href="/a">${img}</a>`);
    ed.commands.insertContent('A ride');
    expect(editorHtml(ed)).toBe(`<p>Hi</p><figure><a href="/a">${img}</a><figcaption>A ride</figcaption></figure>`);
    run((c) => c.updateAttributes('figure', { href: null }));
    run(toggleCaption);
    expect(editorHtml(ed)).toBe(`<p>Hi</p>${img}`);
    ed.destroy();
  });
  it('keeps the name that links to a heading have, at the first half of one that somebody splits', () => {
    const ed = new Editor({ element: document.createElement('div'), injectCSS: false, extensions: extensions(), content: '<h2 id="part-2">One two</h2>' });
    ed.commands.setTextSelection(5);
    ed.commands.toggleHeading({ level: 3 });
    ed.commands.splitBlock();
    expect(editorHtml(ed)).toBe('<h3 id="part-2">One </h3><h3>two</h3>');
    ed.destroy();
  });
  it('puts the cursor back with the focus of a dialog or of Tab, but never with that of a press', () => {
    const { container } = render(<><div data-testid="box"><textarea aria-label="in" /></div><input aria-label="out" /></>);
    const [text, other] = [screen.getByLabelText('in'), screen.getByLabelText('out')];
    let n = 0;
    const stop = returnCursor(container.querySelector<HTMLElement>('[data-testid=box]')!, text, () => { n++; });
    text.focus();
    expect(n).toBe(1);
    other.focus();
    fireEvent.pointerDown(text);
    fireEvent.mouseDown(text);
    expect([n, document.activeElement === text]).toEqual([1, true]);
    // The next time it comes back without the mouse.
    other.focus();
    text.focus();
    expect(n).toBe(2);
    stop();
    other.focus();
    text.focus();
    expect(n).toBe(2);
  });
  it('leaves the page where it is when a press gives the focus to a text whose old cursor is out of sight', () => {
    const { container } = render(<><div data-testid="box"><textarea aria-label="in" /></div><input aria-label="out" /></>);
    const [text, other] = [screen.getByLabelText('in'), screen.getByLabelText('out')];
    const page = document.documentElement;
    const stop = returnCursor(container.querySelector<HTMLElement>('[data-testid=box]')!, text, () => {});
    // What WebKit does: the old cursor is at the top, and the text scrolls to it.
    let had = false;
    text.addEventListener('focus', () => { page.scrollTop = 0; });
    // The editor asks for the focus when it hears of the press.
    text.addEventListener('mousedown', () => { had = document.activeElement === text; text.focus(); });
    other.focus();
    page.scrollTop = 1200;
    fireEvent.pointerDown(text);
    fireEvent.mouseDown(text);
    expect([had, page.scrollTop]).toEqual([true, 1200]);
    // A button around the text does not take the focus into it.
    other.focus();
    fireEvent.mouseDown(container.querySelector('[data-testid=box]')!);
    expect(document.activeElement).toBe(other);
    stop();
  });
  it('sends only what changed, so an untouched text keeps its kz- tags and the date its time', () => {
    const base = articleForm(type, entry, 'America/Chicago');
    expect(base).toMatchObject({ date: '2027-01-31', seoDescription: 'D', fields: { categories: ['news'], author: ['robin'] } });
    expect(articleInput(type, { ...base, title: ' B ' }, base)).toEqual({ title: 'B' });
    expect(articleInput(type, { ...base, seoDescription: '', fields: { ...base.fields, categories: [], author: ['kim'] } }, base)).toEqual({ seo: { description: null }, fields: { categories: null, author: 'kim' } });
    const fresh = { ...articleForm(type, null, 'UTC'), title: 'New', date: '2027-01-31', fields: { ...base.fields, summary: '' } };
    expect(articleInput(type, fresh, null)).toEqual({ title: 'New', status: 'draft', date: '2027-01-31', fields: entry.fields });
  });
  it('keeps what was typed while a save was running', () => {
    const sent = articleForm(type, entry, 'UTC');
    const stored = { ...sent, slug: 'made-by-server' };
    expect(mergeForm({ ...sent, title: 'Typed on', status: 'draftAll' }, sent, stored)).toEqual({ ...stored, title: 'Typed on', status: 'draftAll' });
  });

  /** A server that holds one entry and checks ifUpdatedAt like entries.update does. `before` runs before each update arrives. */
  const store = (def: ItemType, first: Entry, before: (n: number, save: (patch: Partial<Entry>) => void) => void) => {
    let stored = first, n = 0, version = 1;
    const save = (patch: Partial<Entry>) => { stored = { ...stored, ...patch, updatedAt: `v${++version}` }; };
    const call = async (name: string, input: any): Promise<any> => {
      if (name === 'entries.get') return stored;
      if (name === 'types.list') return { types: [def] };
      if (name === 'entries.list') return { entries: [stored], total: 1, next: null };
      if (name !== 'entries.update') return { entries: [], pages: [] };
      before(++n, save);
      const { id: _id, ifUpdatedAt, fields, ...rest } = input;
      if (ifUpdatedAt !== undefined && ifUpdatedAt !== stored.updatedAt) throw new ApiError({ code: 'entry_changed', message: 'no' });
      save({ ...rest, fields: { ...stored.fields, ...fields } });
      return stored;
    };
    const settings = { name: 'Demo', locales: ['en'], defaultLocale: 'en', currency: 'USD', timezone: 'UTC' };
    const site: SiteState = { slug: 'demo', info: { slug: 'demo', settings, domains: [], published: 1 }, types: [def], error: undefined, reload: () => {}, renew: async () => {}, epoch: 0, locale: 'en', setLocale: () => {}, call };
    const session = makeSession({ id: 't', name: 'n', scopes: ['content'], site: 'demo' }, [{ name: 'entries.update', title: '', scope: 'content', write: true }], () => {});
    const show = (screenOf: React.ReactNode) => render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}>{screenOf}</SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
    return { show, now: () => stored };
  };
  const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
  it('Save keeps what somebody saved in the same moment, each time, until the person agrees to overwrite it', async () => {
    const s = store(type, entry, (n, save) => { if (n <= 2) save({ title: `Kim ${n}` }); });
    s.show(<ArticleEditor id="article-a" />);
    const field = await screen.findByDisplayValue('A');
    fireEvent.change(field, { target: { value: 'Mine' } });
    await press('Save');
    await screen.findByText(/Somebody else changed this article/);
    expect(s.now().title).toBe('Kim 1');
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' }).at(-1)!);
    await screen.findByText('Not saved yet');
    expect(s.now().title).toBe('Kim 1');
    expect((field as HTMLInputElement).value).toBe('Mine');

    await press('Save'); // Kim saves again before this one arrives.
    await screen.findByText(/Somebody else changed this article/);
    expect(s.now().title).toBe('Kim 2');
    await press('Overwrite');
    await waitFor(() => expect(s.now().title).toBe('Mine'));
  });
  it('the form of an entry asks too before it replaces a newer version', async () => {
    const def = { id: 'service', name: 'Service', fields: [{ name: 'note', label: 'Note', type: 'text' }] } as ItemType;
    const s = store(def, { ...entry, id: 'service-a', type: 'service', fields: { note: 'Old' } }, (n, save) => { if (n === 1) save({ fields: { note: 'By Kim' } }); });
    s.show(<Records type={def} />);
    await press('More for A');
    await press('Open all fields');
    fireEvent.change(document.querySelector('#entry-form textarea')!, { target: { value: 'Mine' } });
    fireEvent.submit(document.querySelector('#entry-form')!);
    await screen.findByText(/Somebody else changed this entry/);
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' }).at(-1)!);
    expect(s.now().fields).toEqual({ note: 'By Kim' });
    expect(document.querySelector('#entry-form')).toBeTruthy();
    fireEvent.submit(document.querySelector('#entry-form')!);
    await screen.findByText(/Somebody else changed this entry/);
    await press('Overwrite');
    await waitFor(() => expect(document.querySelector('#entry-form')).toBe(null));
    expect(s.now().fields).toEqual({ note: 'Mine' });
  });
  it('the menu shows the blog to everybody when the site has one, else to those who may set it up', () => {
    const has = (types: ItemType[], can: string[]) => navGroups((c) => can.includes(c), types).flatMap((g) => g.items).some((n) => n.id === 'blog');
    expect([has([type], ['entries.list']), has([], ['entries.list']), has([], ['entries.list', 'blog.setup'])]).toEqual([true, false, true]);
  });
});

describe('api helpers', () => {
  it('unwraps data and turns errors into ApiError with issues', () => {
    expect(unwrap(200, { ok: true, data: { a: 1 } })).toEqual({ a: 1 });
    try {
      unwrap(400, { ok: false, error: { code: 'publish_blocked', message: 'Blocked', fix: 'Fix it', data: { errors: [{ code: 'x', message: 'bad', where: 'page:home' }] } } });
      throw new Error('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError);
      expect((e as ApiError).code).toBe('publish_blocked');
      expect((e as ApiError).issues).toHaveLength(1);
    }
  });
  it('scopes are a ladder and the session hides commands the token cannot run', () => {
    expect(hasScope(['publish'], 'content')).toBe(true);
    expect(hasScope(['content'], 'publish')).toBe(false);
    const s = makeSession({ id: 't', name: 'n', scopes: ['content'], site: 'demo' }, [
      { name: 'pages.update', title: '', scope: 'content', write: true },
      { name: 'publish', title: '', scope: 'publish', write: true },
    ], () => {});
    expect(s.can('pages.update')).toBe(true);
    expect(s.can('publish')).toBe(false);
    expect(s.can('leads.update')).toBe(false);
    expect(s.has('publish')).toBe(true);
  });
  it('takes an answer that breaks off for a lost connection, not for an empty answer', async () => {
    const begun = new TextEncoder().encode('{"ok":true,"data":{"errors":[');
    vitest.stubGlobal('fetch', async () => new Response(new ReadableStream({ start(c) { c.enqueue(begun); }, pull(c) { c.error(new TypeError('terminated')); } }), { status: 200 }));
    try {
      await expect(api.call('validate', {}, 'demo')).rejects.toMatchObject({ code: 'network', status: 0 });
    } finally {
      vitest.unstubAllGlobals();
    }
  });
  it('opens the preview with the token in a header, never in the frame URL', async () => {
    tokenStore.set('kz_secret_token_value_123456', false);
    const calls: { url: string; init: RequestInit }[] = [];
    vitest.stubGlobal('fetch', async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ ok: true, data: { expiresIn: 7200 } }), { status: 200 }); });
    try {
      expect(await openPreview('demo', 1000)).toBe(true);
      expect(await openPreview('demo', 2000)).toBe(true); // still fresh: no second request
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe('/_kz/preview-entry');
      expect(calls[0]!.init).toMatchObject({ method: 'POST', credentials: 'same-origin', headers: { authorization: 'Bearer kz_secret_token_value_123456', 'x-keelzen-site': 'demo' } });
      expect(await openPreview('demo', 1000 + 3600_001)).toBe(true); // half the lifetime passed: renewed
      expect(calls).toHaveLength(2);
      expect(previewUrl('/about', 'demo')).toBe('/_kz/preview/about?site=demo');
    } finally {
      vitest.unstubAllGlobals();
      tokenStore.clear();
    }
  });
  it('shows no screen of a site before the preview cookie is there, because pictures of the draft need it', async () => {
    let answer = () => {};
    const asked: string[] = [];
    vitest.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      if (url === '/_kz/preview-entry') await new Promise<void>((r) => { answer = r; });
      const data = url.endsWith('site.get') ? { slug: 'pictures', settings: { name: 'Pictures', locales: ['en'], defaultLocale: 'en' } } : { types: [], expiresIn: 7200 };
      return new Response(JSON.stringify({ ok: true, data }), { status: 200 });
    });
    const Name = () => <p>{useSite().info?.settings.name ?? 'waiting'}</p>;
    try {
      render(<SessionCtx.Provider value={makeSession({ id: 't', name: 'n', scopes: ['admin'], site: null }, [], () => {})}><SiteProvider slug="pictures"><Name /></SiteProvider></SessionCtx.Provider>);
      await waitFor(() => expect(asked).toHaveLength(3));
      await new Promise((r) => setTimeout(r, 20));
      screen.getByText('waiting');
      answer();
      await screen.findByText('Pictures');
    } finally {
      vitest.unstubAllGlobals();
    }
  });
  it('uploads a small file in one request and a big one in parts that fit under every body cap', async () => {
    const calls: [string, Record<string, unknown>][] = [];
    const call = async (name: string, input: Record<string, unknown>): Promise<any> => { calls.push([name, input]); return { upload: 'up1-abc', src: '/media/x' }; };
    await uploadFile(call, new Blob([new Uint8Array([1, 2, 3])]), 'small.png');
    expect(calls.splice(0)).toEqual([['media.upload', { data: 'AQID', path: 'small.png' }]]);

    const bytes = new Uint8Array(PART_BYTES * 2 + 5).map((_, i) => i % 251);
    await uploadFile(call, new Blob([bytes]), 'big.jpg');
    expect(calls.map(([name, { data: _data, ...rest }]) => [name, rest])).toEqual([
      ['media.uploadChunk', { index: 0 }],
      ['media.uploadChunk', { upload: 'up1-abc', index: 1 }],
      ['media.uploadChunk', { upload: 'up1-abc', index: 2, done: true, path: 'big.jpg' }],
    ]);
    const sent = calls.map(([, input]) => Uint8Array.from(atob(input.data as string), (c) => c.charCodeAt(0)));
    expect(sent.map((p) => p.length)).toEqual([PART_BYTES, PART_BYTES, 5]);
    expect(sent.every((p, n) => p.every((b, i) => b === (n * PART_BYTES + i) % 251))).toBe(true);
  });
  it('stores a picture under a free name when its own is taken', async () => {
    const taken = new Set(['my-photo.png', 'my-photo-2.png']);
    const call = async (_name: string, input: Record<string, unknown>): Promise<any> => {
      if (taken.has(input.path as string)) throw new ApiError({ code: 'media_exists', message: 'exists' }, 409);
      return { path: input.path };
    };
    expect(await uploadNew(call, new File(['x'], 'My Photo.PNG'))).toEqual({ path: 'my-photo-3.png' });
    // A long name keeps its ending, without which the server takes no picture.
    expect(await uploadNew(call, new File(['x'], `${'a'.repeat(200)}.jpg`))).toEqual({ path: `${'a'.repeat(60)}.jpg` });
    // A name that says nothing in Latin letters gets the next number, so that a hundred of them do not try each other's.
    taken.add('file-8.png');
    const list = { total: 7, media: [...taken].map((path) => ({ path })) };
    expect(await uploadNew(async (name: string, input: Record<string, unknown>): Promise<any> => (name === 'media.list' ? list : call(name, input)), new File(['x'], '写真.png'))).toEqual({ path: 'file-9.png' });
    await expect(uploadNew(async () => { throw new ApiError({ code: 'too_large', message: 'no' }, 413); }, new File(['x'], 'a.png'))).rejects.toThrow('no');
  });
  it('parses hash routes', () => {
    const r = parseHash('#/s/demo/pages/home/sections/home-hero?x=1');
    expect(r.parts).toEqual(['s', 'demo', 'pages', 'home', 'sections', 'home-hero']);
    expect(r.query.get('x')).toBe('1');
    expect(siteHref('demo', 'pages', '')).toBe('#/s/demo/pages');
    // A broken % is part of an address that leads nowhere, not the end of the admin.
    expect(parseHash('#/s/demo/100%/%C3%A9').parts).toEqual(['s', 'demo', '100%', 'é']);
  });
});

describe('shared helpers', () => {
  it('builds the translation matrix', () => {
    const p = (id: string, locale: string, group: string): PageSummary => ({ id, locale, group, slug: '', title: id, status: 'published', path: '/', sections: [] });
    const m = translationMatrix([p('home', 'en', 'home'), p('home-vi', 'vi', 'home'), p('about', 'en', 'about')], ['en', 'vi']);
    expect(m).toHaveLength(2);
    expect(m.find((r) => r.group === 'about')!.missing).toEqual(['vi']);
  });
  it('moves items, reads localized text, names actors', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(['a'], 0, -1)).toEqual(['a']);
    expect(loc({ en: 'Name', vi: 'Tên' }, 'vi')).toBe('Tên');
    expect(loc('Name', 'vi')).toBe('Name');
    expect(actorName('claude (tok_123)')).toBe('claude');
    expect(actorName('cli (cli)')).toBe('cli');
    // A connected app is named with the token it was connected with, in the journal (with its id) and in the list of versions.
    expect(actorName('ChatGPT (owner) (app_12ab)')).toBe('ChatGPT (owner)');
    expect(actorName('ChatGPT (owner)')).toBe('ChatGPT (owner)');
  });
  it('cuts the source of a revision down to what differs', () => {
    expect(changedText('a\nb\nc\nold\nd\ne\nf', 'a\nb\nc\nnew\nd\ne\nf')).toEqual({ before: '…\nb\nc\nold\nd\ne\n…', after: '…\nb\nc\nnew\nd\ne\n…' });
    expect(changedText(null, '<p>New</p>')).toEqual({ before: null, after: '<p>New</p>' });
  });
  it('computes WCAG contrast', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBe(21);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 1);
  });
  it('coerces entry fields by declared type', () => {
    expect(coerceField({ name: 'p', label: 'P', type: 'money' }, '35')).toBe(35);
    expect(['45,5', '1,000'].map((x) => coerceField({ name: 'p', label: 'P', type: 'money' }, x))).toEqual([45.5, '1,000']); // a comma for cents; no guess for the other
    expect(coerceField({ name: 'p', label: 'P', type: 'text' }, '')).toBe(null);
    expect(coerceField({ name: 'b', label: 'B', type: 'bool' }, true)).toBe(true);
    expect(coerceField({ name: 'a', label: 'A', type: 'ref', to: 'author' }, 'author-robin')).toBe('author-robin');
  });
  it('MCP configs carry the URL and bearer token', () => {
    const c = mcpConfigs('https://example.com', 'kz_abc', 'salon');
    expect(c.claudeCode).toBe('claude mcp add --transport http salon https://example.com/mcp --header "Authorization: Bearer kz_abc"');
    expect(JSON.parse(c.cursor).mcpServers.salon.url).toBe('https://example.com/mcp');
  });
  it('MCP configs name the site when the address does not tell it', () => {
    const c = mcpConfigs('http://localhost:8080', 'kz_abc', 'salon', 'salon');
    expect(c.claudeCode).toBe('claude mcp add --transport http salon http://localhost:8080/mcp --header "Authorization: Bearer kz_abc" --header "X-Keelzen-Site: salon"');
    const headers = { Authorization: 'Bearer kz_abc', 'X-Keelzen-Site': 'salon' };
    expect(JSON.parse(c.cursor).mcpServers.salon.headers).toEqual(headers);
    expect(JSON.parse(c.generic).headers).toEqual(headers);
  });
});

describe('components', () => {
  it('ErrorBox says a refusal in its own words, with those of the server behind a toggle', () => {
    render(<ErrorBox error={new ApiError({ code: 'unsafe_html', message: 'Section HTML is not allowed', fix: 'Remove the script', data: [{ message: 'Unsafe <script>.', fix: 'Delete it' }] })} />);
    expect(screen.getByRole('alert').querySelector('b')!.textContent).toBe(translate('en', 'refused.unsafe'));
    const more = screen.getByText('Details for support').closest('details')!;
    expect(more.open).toBe(false);
    for (const x of ['Section HTML is not allowed', 'Remove the script', 'Unsafe <script>.', 'unsafe_html']) expect(more.textContent).toContain(x);
  });
  it.each([
    ['a dialog', <Modal title="Confirm" onClose={() => {}}>Sure?</Modal>],
    ['the command palette', <SessionCtx.Provider value={makeSession({ id: 't', name: 'n', scopes: ['read'], site: null }, [], () => {})}><Palette onClose={() => {}} /></SessionCtx.Provider>],
  ])('%s is open in the same step that puts it on the page, so nothing meets it closed on a busy machine', (_name, ui) => {
    const open: boolean[] = [];
    // Runs before the page can change again, and before every plain effect.
    const Look = () => { useLayoutEffect(() => { open.push(document.querySelector('dialog')!.open); }, []); return null; };
    render(<>{ui}<Look /></>);
    expect(open).toEqual([true]);
  });
  it('Enter in the command palette before the pages have arrived opens the page as soon as they are here', async () => {
    let arrive: (data: unknown) => void = () => {};
    vitest.spyOn(api, 'call').mockImplementation((() => new Promise((resolve) => { arrive = resolve; })) as unknown as typeof api.call);
    const session = makeSession({ id: 't', name: 'n', scopes: ['read'], site: null }, [{ name: 'pages.list', title: '', scope: 'read', write: false }], () => {});
    const palette = () => { location.hash = '#/s/demo'; const onClose = vitest.fn(); render(<SessionCtx.Provider value={session}><Palette site="demo" types={[]} onClose={onClose} /></SessionCtx.Provider>); return onClose; };
    const input = () => screen.getByRole('combobox');
    const here = () => act(async () => arrive({ pages: [{ id: 'about', locale: 'en', title: 'About us', path: '/about', sections: [] }] }));

    let closed = palette();
    fireEvent.change(input(), { target: { value: 'about' } });
    expect(screen.getByRole('listbox').textContent).toBe('Loading…');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(closed).not.toHaveBeenCalled();
    await here();
    expect(closed).toHaveBeenCalledOnce();
    expect(location.hash).toBe('#/s/demo/pages/about');
    cleanup();

    // Other words since: the Enter was not for these.
    closed = palette();
    fireEvent.change(input(), { target: { value: 'abo' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    fireEvent.change(input(), { target: { value: 'about' } });
    await here();
    expect(screen.getByRole('option').textContent).toContain('About us');
    expect(closed).not.toHaveBeenCalled();
    fireEvent.change(input(), { target: { value: 'nothing like it' } });
    expect(screen.getByRole('listbox').textContent).toBe('Nothing found');
    vitest.restoreAllMocks();
  });
  it('search finds a screen by the words that people use, in their language and in English, and a request by the name', async () => {
    const lead = { id: 'l1', form: 'booking', fields: { name: 'Priya Nair' }, locale: 'en', page: '/', source: {}, createdAt: '2027-01-01T00:00:00Z', status: 'new', notes: '' };
    const asked: any[] = [];
    vitest.spyOn(api, 'call').mockImplementation((async (name: string, input: any) => { if (name === 'leads.list') { asked.push(input); return { leads: /pri/i.test(input.q) ? [lead] : [] }; } return {}; }) as unknown as typeof api.call);
    const commands = [['leads.list', 'read'], ['site.update', 'content'], ['tokens.update', 'design'], ['history.list', 'read']].map(([name, scope]) => ({ name: name!, title: '', scope: scope as any, write: false }));
    const open = (scopes: any[], without: string[] = []) => render(<SessionCtx.Provider value={makeSession({ id: 't', name: 'n', scopes, site: null }, commands.filter((c) => !without.includes(c.name)), () => {})}><Palette site="demo" types={[]} onClose={() => {}} onAccount={() => {}} /></SessionCtx.Provider>);
    const find = (q: string) => { fireEvent.change(screen.getByRole('combobox'), { target: { value: q } }); return screen.queryAllByRole('option').map((x) => x.textContent!); };
    open(['admin']);
    for (const [q, label] of [['holiday', 'Close or change a day'], ['Holidays', 'Close or change a day'], ['colour', 'Design'], ['color', 'Design'], ['undo', 'History'], ['password', 'Your account'], ['opening hours', 'Hours & contact']] as const) expect(find(q).join(' | '), q).toContain(label);
    expect(find('zebra')).toEqual([]);
    find('priya');
    expect((await screen.findByRole('option')).textContent).toContain('Priya Nair');
    expect(asked).toEqual([{ q: 'priya', limit: 8 }]);
    cleanup();
    // Not for somebody who may not read them.
    open(['content'], ['leads.list']);
    find('priya');
    await new Promise((r) => setTimeout(r, 250));
    expect(asked).toHaveLength(1);
    vitest.restoreAllMocks();
  });
  it('search calls a section by its heading with the page it stands on, and one without words by its place; the id finds it too', async () => {
    const answers: Record<string, unknown> = {
      'pages.list': { pages: [{ id: 'home', locale: 'en', title: 'Home', path: '/', sections: ['home-hero', 'home-map'] }] },
      'sections.list': { sections: [{ id: 'home-hero', title: 'Fresh bread every morning', usedBy: ['page:home'] }, { id: 'home-map', usedBy: ['page:home'] }] },
    };
    vitest.spyOn(api, 'call').mockImplementation((async (name: string) => answers[name]) as unknown as typeof api.call);
    const session = makeSession({ id: 't', name: 'n', scopes: ['read'], site: null }, Object.keys(answers).map((name) => ({ name, title: '', scope: 'read' as const, write: false })), () => {});
    render(<SessionCtx.Provider value={session}><Palette site="demo" types={[]} onClose={() => {}} /></SessionCtx.Provider>);
    const find = (q: string) => { fireEvent.change(screen.getByRole('combobox'), { target: { value: q } }); return screen.queryAllByRole('option').map((x) => x.textContent); };
    await waitFor(() => expect(find('· home')).toEqual(['Fresh bread every morningSection · Home', 'Section 2Section · Home']));
    expect(find('home-hero')).toEqual(['Fresh bread every morningSection · Home']);
    cleanup();
    // The same heading in two languages: the language tells them apart, as it does for the pages.
    answers['pages.list'] = { pages: [{ id: 'home', locale: 'en', title: 'Menu', path: '/', sections: ['home-hero'] }, { id: 'home-de', locale: 'de', title: 'Menu', path: '/de', sections: ['home-map'] }] };
    answers['sections.list'] = { sections: ['home-hero', 'home-map'].map((id) => ({ id, title: 'Pizza' })) };
    render(<SessionCtx.Provider value={session}><Palette site="demo" types={[]} onClose={() => {}} /></SessionCtx.Provider>);
    await waitFor(() => expect(find('pizza')).toEqual(['PizzaEN · Section · Menu', 'PizzaDE · Section · Menu']));
    vitest.restoreAllMocks();
  });
  it('Login submits the trimmed token and shows server errors', async () => {
    let got = '';
    render(<Login keyFirst onPassword={async () => {}} onToken={async (t) => { got = t; throw new ApiError({ code: 'unauthorized', message: 'Missing or invalid bearer token.' }, 401); }} />);
    fireEvent.change(screen.getByPlaceholderText('kz_…'), { target: { value: '  kz_x  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(got).toBe('kz_x');
  });
});
