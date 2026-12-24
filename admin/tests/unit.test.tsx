import fs from 'node:fs';
import path from 'node:path';
import { useLayoutEffect } from 'react';
import { describe, expect, it, afterEach, vi as vitest } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import en from '../src/i18n/en.json';
import vi from '../src/i18n/vi.json';
import { loadDict, makeFmt, translate } from '../src/i18n';
import { api, ApiError, hasScope, openPreview, previewUrl, tokenStore, unwrap } from '../src/lib/api';
import { returnCursor } from '../src/lib/editing';
import { parseHash, siteHref } from '../src/lib/router';
import { PART_BYTES, uploadFile, uploadNew } from '../src/lib/upload';
import { makeSession, SessionCtx, SiteCtx, SiteProvider, useSite, type SiteState } from '../src/lib/session';
import { articleFiles, articleForm, articleInput, mergeForm } from '../src/lib/article';
import { navItems } from '../src/lib/nav';
import { cleanPaste, survives } from '../src/lib/richText';
import { cleanHref, editsFit, sectionTexts, textPatch } from '../src/lib/sectionText';
import { applyOps, type Op } from '../../src/core/html/ops';
import Agents from '../src/screens/Agents';
import ArticleEditor from '../src/screens/ArticleEditor';
import Items from '../src/screens/Items';
import Media from '../src/screens/Media';
import Palette from '../src/screens/Palette';
import Publish from '../src/screens/Publish';
import Seo from '../src/screens/Seo';
import { actorName, changedText, coerceField, contrastRatio, dayIn, loc, mcpConfigs, moveItem, translationMatrix, type Entry, type ItemType, type MediaItem, type PageSummary } from '../src/screens/shared';
import BodyEditor from '../src/ui/BodyEditor';
import { PictureInput } from '../src/ui/Pictures';
import { ConfirmProvider, ErrorBox, Modal, ToastProvider } from '../src/ui/kit';
import { Login } from '../src/screens/Login';

afterEach(cleanup);

const srcDir = path.join(import.meta.dirname, '..', 'src');
const sources = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));

describe('i18n', () => {
  it('en and vi have the same keys', () => {
    expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
  });
  it('every literal t("key") used in the source exists in en.json', () => {
    const missing: string[] = [];
    for (const f of sources(srcDir)) {
      for (const m of fs.readFileSync(f, 'utf8').matchAll(/\bt\('([a-zA-Z0-9_.]+)'\s*[,)]/g)) if (!(m[1]! in en)) missing.push(`${path.basename(f)}: ${m[1]}`);
    }
    expect(missing).toEqual([]);
  });
  it('Vietnamese text lives only in vi.json', () => {
    const viChars = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;
    // Language names in the picker are written in their own language (endonyms); everything else comes from vi.json.
    const offenders = sources(srcDir).filter((f) => viChars.test(fs.readFileSync(f, 'utf8').replace(/'Tiếng Việt'/g, '')));
    expect(offenders.map((f) => path.basename(f))).toEqual([]);
  });
  it('translates with variables and falls back to English', async () => {
    await loadDict('vi');
    expect(translate('vi', 'publish.done', { id: 3 })).toBe('Đã xuất bản bản #3');
    expect(translate('xx', 'common.save')).toBe('Save');
    expect(translate('en', 'no.such.key')).toBe('no.such.key');
  });
  it('formats money and dates with the site currency and time zone', () => {
    const f = makeFmt('en-US', { currency: 'USD', timeZone: 'America/Chicago' });
    expect(f.money(35)).toBe('$35.00');
    expect(f.date('2026-12-22T15:00:00Z')).toContain('9:00');
    expect(makeFmt('vi', { currency: 'VND' }).money(150000)).toContain('150.000');
  });
  it('shows a calendar day as that day in every time zone', () => {
    for (const timeZone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) expect(makeFmt('en-US', { timeZone }).day('2027-01-31')).toBe('Jan 31, 2027');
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
    for (const ok of ['', '<p>One</p>', 'Plain text', '<h2>A</h2>\n<p>B <b>c</b> <i>d</i></p>\n', '<ul>\n  <li>One</li>\n  <li>Two<ol><li>Three</li></ol></li>\n</ul>', '<p><em><strong>x</strong></em> <a href="/a">y</a></p>', '<blockquote>Said</blockquote><img src="/media/a.jpg" alt="A">', '<p>A<br>B</p><hr>'])
      expect([ok, survives(ok)]).toEqual([ok, { ok: true, lost: [] }]);
    expect(survives('<p>Hi <kz-icon name="star"></kz-icon></p>')).toEqual({ ok: false, lost: ['<kz-icon>'] });
    expect(survives('<p class="kz-lead">Hi</p>')).toEqual({ ok: false, lost: ['class'] });
    expect(survives('<table><tr><td>1</td></tr></table>').ok).toBe(false);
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
    const site = { slug: 'second', locale: 'en', call: async (name: string) => (name === 'media.list' ? { total: 1, media: [item] } : { pages: [] }) } as unknown as SiteState;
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
    expect(mergeForm({ ...sent, title: 'Typed on' }, sent, stored)).toEqual({ ...stored, title: 'Typed on' });
  });

  const listed = { live: 1, added: [{ kind: 'entry', id: 'article-a', title: 'A' }], changed: [{ kind: 'page', id: 'home', title: 'Start page' }], removed: [], review: '1-a' };
  /** Opens the editor on a server that answers each batch with the next of `batches`; `stored` is the article there. */
  const open = (batches: any[][], stored: { now: Entry } = { now: entry }, list: any = listed, id: string | undefined = 'article-a') => {
    const calls: [string, any][] = [];
    const call = async (name: string, input: any): Promise<any> => {
      calls.push([name, input]);
      if (name === 'entries.get') return stored.now;
      if (name === 'publish.pending') return list;
      if (name === 'batch') return { results: batches.shift() };
      return { entries: [], pages: [] };
    };
    const settings = { name: 'Demo', locales: ['en'], defaultLocale: 'en', currency: 'USD', timezone: 'UTC' };
    const site: SiteState = { slug: 'demo', info: { slug: 'demo', settings, domains: [], published: 1 }, types: [type], error: undefined, reload: () => {}, locale: 'en', setLocale: () => {}, call };
    const session = makeSession({ id: 't', name: 'n', scopes: ['content', 'publish'], site: 'demo' }, ['entries.create', 'entries.update', 'publish'].map((name) => ({ name, title: '', scope: name === 'publish' ? 'publish' : 'content', write: true })) as any, () => {});
    render(<ToastProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><ArticleEditor id={id || undefined} /></SiteCtx.Provider></SessionCtx.Provider></ToastProvider>);
    return { batches: () => calls.filter(([name]) => name === 'batch').map(([, input]) => input.ops) };
  };
  const published = [{ cmd: 'publish.pending', ok: true, data: listed }, { cmd: 'entries.update', ok: true, data: { ...entry, status: 'published', updatedAt: 'v2' } }, { cmd: 'publish', ok: true, data: { snapshot: 2 } }];
  const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
  const rows = () => [...document.querySelectorAll('dialog .pending li')].map((li) => li.textContent);
  /** The commands that publish what the list with this review showed. */
  const ops = (review: string, ifUpdatedAt = 'v1') => [{ cmd: 'publish.pending', input: { review } }, { cmd: 'entries.update', input: { id: 'article-a', ifUpdatedAt, status: 'published' } }, { cmd: 'publish', input: { message: 'A' } }];

  it('Publish lists other unpublished changes first and does nothing until they are accepted', async () => {
    const { batches } = open([published]);
    await press('Publish');
    expect((await screen.findByText('Start page')).closest('ul')!.querySelectorAll('li')).toHaveLength(1);
    expect(batches()).toEqual([]);
    await press('Cancel');
    await press('Publish');
    await press('Publish all');
    await screen.findByText('Published snapshot #2');
    expect(batches()).toEqual([ops('1-a')]);
  });
  it('shows a fresh list when somebody saved something after it, and publishes that one only when it is accepted', async () => {
    const fresh = { ...listed, changed: [...listed.changed, { kind: 'page', id: 'about', title: 'Edited later', sinceReview: true }], review: '2-b' };
    const { batches } = open([[{ cmd: 'publish.pending', ok: false, error: { code: 'draft_changed', message: 'no', data: fresh } }], published]);
    await press('Publish');
    await press('Publish all');
    expect((await screen.findByText('Edited later')).closest('li')!.textContent).toContain('just saved');
    expect(screen.getByText(/nothing was published yet/)).toBeTruthy();
    expect(rows()[0]).toContain('Edited later');
    expect(batches()).toHaveLength(1);
    await press('Publish all');
    await screen.findByText('Published snapshot #2');
    expect(batches()).toEqual([ops('1-a'), ops('2-b')]);
  });
  it('asks also when nothing else was waiting before', async () => {
    const alone = { ...listed, changed: [], review: '1-a' };
    const fresh = { ...alone, added: [...alone.added, { kind: 'page', id: 'about', title: 'Edited later', sinceReview: true }], review: '2-b' };
    const { batches } = open([[{ cmd: 'publish.pending', ok: false, error: { code: 'draft_changed', message: 'no', data: fresh } }], published], { now: entry }, alone);
    await press('Publish');
    await screen.findByText('Edited later');
    await press('Cancel');
    expect(batches()).toHaveLength(1);
  });
  it('lists the article itself when somebody else saved it, before or after the first list', async () => {
    const stored = { now: { ...entry, updatedAt: 'v2' } };
    const { batches } = open([[{ cmd: 'publish.pending', ok: true, data: listed }, { cmd: 'entries.update', ok: false, error: { code: 'entry_changed', message: 'no' } }], published], stored);
    await screen.findByRole('button', { name: 'Publish' });
    stored.now = { ...entry, title: 'A by Kim', updatedAt: 'v3' };
    await press('Publish');
    await screen.findByText('A by Kim');
    stored.now = { ...entry, title: 'A by Robin', updatedAt: 'v4' };
    await press('Publish all');
    await screen.findByText('A by Robin');
    await press('Publish all');
    await screen.findByText('Published snapshot #2');
    expect(batches()).toEqual([ops('1-a', 'v3'), ops('1-a', 'v4')]);
  });
  it.each([['an article', 'article-a', 'entries.update'], ['a new article', '', 'entries.create']])('goes on with %s that was saved when the CLI saved something before the publish', async (_name, id, save) => {
    const mine = { ...entry, status: 'published', updatedAt: 'v2' } as Entry;
    const stored = { now: entry };
    const alone = { ...listed, added: [], changed: [], review: '1-a' };
    const fresh = { ...listed, changed: [{ kind: 'page', id: 'about', title: 'From the shell', sinceReview: true }], review: '2-b' };
    const first = [{ cmd: 'publish.pending', ok: true, data: alone }, { cmd: save, ok: true, get data() { stored.now = mine; return mine; } }, { cmd: 'publish', ok: false, error: { code: 'draft_changed', message: 'no', data: fresh } }];
    const { batches } = open([first, [published[0], published[2]]], stored, alone, id);
    await press('Publish');
    expect((await screen.findByText('From the shell')).closest('li')!.textContent).toContain('just saved');
    // Neither the article itself nor its own save is news.
    expect(rows()).toHaveLength(1);
    expect(batches()).toHaveLength(1);
    expect(batches()[0].map((x: any) => x.cmd)).toEqual(['publish.pending', save, 'publish']);
    await press('Publish all');
    await screen.findByText('Published snapshot #2');
    expect(batches()).toHaveLength(2);
    expect(batches()[1].map((x: any) => [x.cmd, x.input.review])).toEqual([['publish.pending', '2-b'], ['publish', undefined]]);
  });
  it('Publish lists a new file whose name is only a part of the name of the cover', async () => {
    const files = { ...listed, added: [...listed.added, { kind: 'media', id: 'cover.svg.png' }, { kind: 'media', id: 'cover.svg' }], changed: [] };
    const { batches } = open([published], { now: { ...entry, fields: { ...entry.fields, cover: '/media/cover.svg.png' } } }, files);
    await press('Publish');
    await screen.findByText('cover.svg');
    expect([...document.querySelectorAll('dialog .pending code')].map((x) => x.textContent)).toEqual(['cover.svg']);
    expect(batches()).toEqual([]);
    await press('Publish all');
    await screen.findByText('Published snapshot #2');
  });
  it('knows the files of an article by their whole address', () => {
    const files = (fields: Record<string, unknown>) => [...articleFiles(type, { ...articleForm(type, null, 'UTC'), fields })];
    expect(files({ cover: '/media/cover.svg.png' })).toEqual(['cover.svg.png']);
    expect(files({ body: '<p><img src="/media/a.jpg?v=0123456789abcdef"> <a href="/media/docs/price%2Dlist.pdf#page=2">Prices</a> <a href="/contact">Us</a></p>' })).toEqual(['a.jpg', 'docs/price-list.pdf']);
    // Other files that hold the address of a pending one, and texts that only mention it.
    expect(files({ cover: '/media/x/media/cover.svg', summary: '/media/cover.svg', body: '<p>/media/cover.svg <img src="https://example.com/media/cover.svg"> <img src="/media/%E0%A4%A"></p>' })).toEqual(['x/media/cover.svg']);
  });
  it('lists every one of 101 other changes before it publishes them', async () => {
    const many = { ...listed, changed: Array.from({ length: 101 }, (_, i) => ({ kind: 'page', id: `p${i}`, title: `Page ${i}` })) };
    const { batches } = open([published], undefined, many);
    await press('Publish');
    await screen.findByText('Page 100');
    expect(rows()).toHaveLength(101);
    expect(new Set(rows()).size).toBe(101);
    expect(batches()).toEqual([]);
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
    const site: SiteState = { slug: 'demo', info: { slug: 'demo', settings, domains: [], published: 1 }, types: [def], error: undefined, reload: () => {}, locale: 'en', setLocale: () => {}, call };
    const session = makeSession({ id: 't', name: 'n', scopes: ['content'], site: 'demo' }, [{ name: 'entries.update', title: '', scope: 'content', write: true }], () => {});
    const show = (screenOf: React.ReactNode) => render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}>{screenOf}</SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
    return { show, now: () => stored };
  };
  it('Save draft keeps what somebody saved in the same moment, each time, until the person agrees to overwrite it', async () => {
    const s = store(type, entry, (n, save) => { if (n <= 2) save({ title: `Kim ${n}` }); });
    s.show(<ArticleEditor id="article-a" />);
    const field = await screen.findByDisplayValue('A');
    fireEvent.change(field, { target: { value: 'Mine' } });
    await press('Save draft');
    await screen.findByText(/Somebody else changed this article/);
    expect(s.now().title).toBe('Kim 1');
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' }).at(-1)!);
    await screen.findByText('Unsaved changes');
    expect(s.now().title).toBe('Kim 1');
    expect((field as HTMLInputElement).value).toBe('Mine');

    await press('Save draft'); // Kim saves again before this one arrives.
    await screen.findByText(/Somebody else changed this article/);
    expect(s.now().title).toBe('Kim 2');
    await press('Overwrite');
    await waitFor(() => expect(s.now().title).toBe('Mine'));
  });
  it('the form of an entry asks too before it replaces a newer version', async () => {
    const def = { id: 'service', name: 'Service', fields: [{ name: 'note', label: 'Note', type: 'text' }] } as ItemType;
    const s = store(def, { ...entry, id: 'service-a', type: 'service', fields: { note: 'Old' } }, (n, save) => { if (n === 1) save({ fields: { note: 'By Kim' } }); });
    s.show(<Items type="service" />);
    await press('A');
    fireEvent.submit(document.querySelector('#entry-form')!);
    await screen.findByText(/Somebody else changed this entry/);
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' }).at(-1)!);
    expect(s.now().fields).toEqual({ note: 'By Kim' });
    expect(document.querySelector('#entry-form')).toBeTruthy();
    fireEvent.submit(document.querySelector('#entry-form')!);
    await screen.findByText(/Somebody else changed this entry/);
    await press('Overwrite');
    await waitFor(() => expect(document.querySelector('#entry-form')).toBe(null));
    expect(s.now().fields).toEqual({ note: 'Old' });
  });
  it('the menu shows the blog when the site has a type for articles', () => {
    const ids = (types: ItemType[]) => navItems(() => true, types).map((n) => n.id);
    expect(ids([type])).toContain('blog');
    expect(ids([{ ...type, kind: undefined }])).not.toContain('blog');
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
    vitest.stubGlobal('fetch', async (url: string) => {
      if (url === '/_kz/preview-entry') await new Promise<void>((r) => { answer = r; });
      const data = url.endsWith('site.get') ? { slug: 'pictures', settings: { name: 'Pictures', locales: ['en'], defaultLocale: 'en' } } : { types: [], expiresIn: 7200 };
      return new Response(JSON.stringify({ ok: true, data }), { status: 200 });
    });
    const Name = () => { const { info, types } = useSite(); return <p>{info ? info.settings.name : types ? 'waiting' : ''}</p>; };
    try {
      render(<SiteProvider slug="pictures"><Name /></SiteProvider>);
      await screen.findByText('waiting');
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
    expect(await uploadNew(call, new File(['x'], `${'a'.repeat(200)}.jpg`))).toEqual({ path: `${'a'.repeat(76)}.jpg` });
    await expect(uploadNew(async () => { throw new ApiError({ code: 'too_large', message: 'no' }, 413); }, new File(['x'], 'a.png'))).rejects.toThrow('no');
  });
  it('parses hash routes', () => {
    const r = parseHash('#/s/demo/pages/home/sections/home-hero?x=1');
    expect(r.parts).toEqual(['s', 'demo', 'pages', 'home', 'sections', 'home-hero']);
    expect(r.query.get('x')).toBe('1');
    expect(siteHref('demo', 'pages', '')).toBe('#/s/demo/pages');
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
    expect(changedText('{"title":"A","slug":"x"}', '{"title":"B","slug":"x"}')).toEqual({ before: '{\n  "title": "A",\n  "slug": "x"\n}', after: '{\n  "title": "B",\n  "slug": "x"\n}' });
    expect(changedText(null, '<p>New</p>')).toEqual({ before: null, after: '<p>New</p>' });
  });
  it('computes WCAG contrast', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBe(21);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 1);
  });
  it('coerces entry fields by declared type', () => {
    expect(coerceField({ name: 'p', label: 'P', type: 'money' }, '35')).toBe(35);
    expect(coerceField({ name: 'p', label: 'P', type: 'text' }, '')).toBe(null);
    expect(coerceField({ name: 'b', label: 'B', type: 'bool' }, true)).toBe(true);
    expect(coerceField({ name: 'c', label: 'C', type: 'ref', to: 'category', many: true }, 'category-news,category-guides')).toEqual(['category-news', 'category-guides']);
    expect(coerceField({ name: 'c', label: 'C', type: 'ref', to: 'category', many: true }, '')).toBe(null);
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
  it('ErrorBox shows the message, the fix and detail issues', () => {
    render(<ErrorBox error={new ApiError({ code: 'unsafe_html', message: 'Section HTML is not allowed', fix: 'Remove the script', data: [{ message: 'Unsafe <script>.', fix: 'Delete it' }] })} />);
    expect(screen.getByRole('alert').textContent).toContain('Section HTML is not allowed');
    expect(screen.getByText(/Remove the script/)).toBeTruthy();
    expect(screen.getByText(/Unsafe <script>/)).toBeTruthy();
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
  it('Login submits the trimmed token and shows server errors', async () => {
    let got = '';
    render(<Login keyFirst onPassword={async () => {}} onToken={async (t) => { got = t; throw new ApiError({ code: 'unauthorized', message: 'Missing or invalid bearer token.' }, 401); }} />);
    fireEvent.change(screen.getByPlaceholderText('kz_…'), { target: { value: '  kz_x  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(got).toBe('kz_x');
  });

  describe('Publish', () => {
    const line = { at: '2027-01-31T08:00:00Z', actor: 'claude', entityId: 'home', change: 'update' };
    const show = async (scopes: any[], answers: Record<string, unknown> = {}) => {
      const calls: [string, any][] = [];
      const data: Record<string, unknown> = {
        validate: { ok: true, errors: [], warnings: [], checked: { routes: 1, sections: 1 } },
        'publish.pending': { live: 2, added: [], changed: [], removed: [], review: '1-a' },
        'history.list': { live: 2, snapshots: [2, 1].map((id) => ({ id, createdAt: line.at, actor: 'claude', message: `v${id}`, records: 3, published: id === 2 })) },
        'revisions.list': { revisions: [{ ...line, id: 7, entity: 'section', needs: 'content' }, { ...line, id: 6, entity: 'tokens', needs: 'design' }] },
        ...answers,
      };
      const call = async (name: string, input: any): Promise<any> => { calls.push([name, input]); const x = data[name]; return typeof x === 'function' ? x(input) : x ?? {}; };
      const settings = { name: 'Demo', locales: ['en'], defaultLocale: 'en', currency: 'USD', timezone: 'UTC' };
      const site: SiteState = { slug: 'demo', info: { slug: 'demo', settings, domains: [], published: 2 }, error: undefined, reload: () => {}, locale: 'en', setLocale: () => {}, call };
      const session = makeSession({ id: 't', name: 'n', scopes, site: 'demo' }, [['revisions.revert', 'content'], ['publish', 'publish'], ['rollback', 'publish'], ['history.restore', 'publish']].map(([name, scope]) => ({ name, title: '', scope, write: true })) as any, () => {});
      render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><Publish /></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
      await screen.findByText('v1');
      return calls;
    };
    it('publishes only the list on the screen: when it is out of date the fresh one appears, and the next click takes that', async () => {
      const list = (review: string, ...changed: any[]) => ({ live: 2, added: [], changed: [{ kind: 'page', id: 'home', title: 'Start page' }, ...changed], removed: [], review });
      const calls = await show(['publish'], {
        'publish.pending': list('1-a'),
        publish: ({ review }: any) => {
          if (review !== '2-b') throw new ApiError({ code: 'draft_changed', message: 'no', data: list('2-b', { kind: 'page', id: 'about', title: 'Edited later', sinceReview: true }) });
          return { snapshot: 3 };
        },
      });
      const sent = () => calls.filter(([n]) => n === 'publish').map(([, input]) => input);
      await screen.findByText('Start page');
      fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
      expect((await screen.findByText('Edited later')).closest('li')!.textContent).toContain('just saved');
      expect(screen.getByRole('alert').textContent).toContain('nothing was published');
      expect(sent()).toEqual([{ message: '', review: '1-a' }]);
      fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
      await screen.findByText('Published snapshot #3');
      expect(sent()[1]).toEqual({ message: '', review: '2-b' });
      expect(screen.queryByRole('alert')).toBe(null);
    });
    it('lists every one of 101 records', async () => {
      await show(['publish'], { 'publish.pending': { live: 2, added: [], changed: Array.from({ length: 101 }, (_, i) => ({ kind: 'page', id: `p${i}`, title: `Page ${i}` })), removed: [], review: '1-a' } });
      await screen.findByText('Page 0');
      expect([...document.querySelectorAll('.pending li b')].map((b) => b.textContent)).toEqual(Array.from({ length: 101 }, (_, i) => `Page ${i}`));
    });
    it('cannot publish before the list is there', async () => {
      await show(['publish'], { 'publish.pending': () => { throw new ApiError({ code: 'network', message: 'Could not reach the server.' }); } });
      await screen.findByText('Could not reach the server.');
      expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(true);
    });
    it('Undo shows both texts and the later changes first, and is there only for what the token may take back', async () => {
      const calls = await show(['content'], {
        'revisions.get': { ...line, id: 7, entity: 'section', needs: 'content', before: '<h1>Old</h1>', after: '<h1>New</h1>', undone: false, newer: [{ ...line, id: 9, actor: 'kim', entity: 'section', needs: 'content' }], sameCommand: [] },
        'revisions.revert': { reverted: 7 },
      });
      expect(screen.queryByRole('button', { name: 'Undo: Design home' })).toBe(null);
      fireEvent.click(screen.getByRole('button', { name: 'Undo: Section home' }));
      expect((await screen.findByRole('region', { name: 'Before' })).textContent).toBe('BeforeHeading 1Old');
      expect(screen.getByRole('region', { name: 'After' }).textContent).toBe('AfterHeading 1New');
      expect(document.querySelector('dialog')!.textContent).not.toContain('<h1>');
      fireEvent.click(screen.getByRole('button', { name: 'Show the HTML' }));
      expect(screen.getByText('<h1>Old</h1>')).toBeTruthy();
      expect(screen.getByText('<h1>New</h1>')).toBeTruthy();
      expect(screen.getByRole('alert').textContent).toContain('kim');
      expect(calls.some(([n]) => n === 'revisions.revert')).toBe(false);
      fireEvent.click(screen.getByRole('button', { name: 'Undo anyway' }));
      await screen.findByText('Change undone in the draft');
      expect(calls.find(([n]) => n === 'revisions.revert')![1]).toEqual({ id: 7, force: true });
    });
    it('after a rollback it says that the draft is newer, restores it when asked, and lists what was kept', async () => {
      const calls = await show(['publish'], {
        rollback: { live: 1, previous: 2 },
        'history.restore': { restoredFrom: 1, kept: [{ kind: 'page', id: 'offers-2', title: 'New offers', locale: 'en', slug: { was: 'offers', now: 'offers-draft' } }], removed: [{ kind: 'page', id: 'done', title: 'Done', locale: 'en' }] },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Roll back' }));
      fireEvent.click(screen.getAllByRole('button', { name: 'Roll back' }).at(-1)!);
      expect((await screen.findByText(/The draft still holds the newer state/)).textContent).toContain('Restore the draft from #1 too?');
      expect(calls.some(([n]) => n === 'history.restore')).toBe(false);
      fireEvent.click(screen.getAllByRole('button', { name: 'Restore draft' }).at(-1)!);
      expect(await screen.findByText(/this draft is now offers-draft/)).toBeTruthy();
      expect(screen.getByText('Done')).toBeTruthy();
      expect(calls.find(([n]) => n === 'history.restore')![1]).toEqual({ snapshot: 1 });
      expect(screen.queryByText(/Still on/)).toBe(null);
    });
    it('after a restore it names the language that stayed on and the draft that moved to the top level', async () => {
      await show(['publish'], {
        'history.restore': { restoredFrom: 1, kept: [{ kind: 'page', id: 'gioi-thieu', title: 'Giới thiệu', locale: 'vi', parent: { was: 'team' } }], removed: [], locales: ['vi'] },
      });
      fireEvent.click(screen.getAllByRole('button', { name: 'Restore draft' }).at(-1)!);
      await screen.findByText(/Replace the draft with snapshot #1/);
      fireEvent.click(screen.getAllByRole('button', { name: 'Restore draft' }).at(-1)!);
      expect((await screen.findByText(/Still on/)).textContent).toContain('VI');
      expect(screen.getByText(/cannot stay under the page team/).closest('li')!.textContent).toContain('Giới thiệu');
    });
  });

  it('SEO sets the share image of the site from the pictures that apps can show', async () => {
    const settings = { name: 'Salon', locales: ['en'], defaultLocale: 'en', currency: 'USD', timezone: 'UTC' };
    const saved: unknown[] = [];
    const media = ['a.svg', 'b.jpg', 'c.avif'].map((path) => ({ path, src: `/media/${path}`, mime: { svg: 'image/svg+xml', jpg: 'image/jpeg', avif: 'image/avif' }[path.split('.')[1]!], size: 1, sha: 'x' }));
    const call = async (name: string, input: unknown): Promise<any> => { if (name === 'site.update') saved.push(input); return { pages: [], media }; };
    const site: SiteState = { slug: 'salon', info: { slug: 'salon', settings, domains: [], published: 1 }, error: undefined, reload: () => {}, locale: 'en', setLocale: () => {}, call };
    const session = makeSession({ id: 't', name: 'n', scopes: ['design'], site: 'salon' }, [{ name: 'site.update', title: '', scope: 'design', write: true }], () => {});
    render(<ToastProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><Seo /></SiteCtx.Provider></SessionCtx.Provider></ToastProvider>);
    await screen.findByText(/every page without its own picture/);
    fireEvent.click(screen.getByRole('button', { name: 'Choose picture: Share image' }));
    fireEvent.click(await screen.findByRole('button', { name: 'b.jpg' }));
    expect(screen.queryByRole('button', { name: /svg|avif/ })).toBe(null);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toEqual([{ patch: { seo: { titleTemplate: '%s | %site', image: '/media/b.jpg', noindex: false } } }]));
  });

  describe('Agents shows an MCP address that works', () => {
    const show = async (domains: string[]) => {
      const settings = { name: 'Salon', locales: ['en'], defaultLocale: 'en', currency: 'USD', timezone: 'UTC' };
      const site: SiteState = { slug: 'salon', info: { slug: 'salon', settings, domains, published: 1 }, error: undefined, reload: () => {}, locale: 'en', setLocale: () => {}, call: async () => ({ entries: [] }) as any };
      const session = makeSession({ id: 't', name: 'n', scopes: ['read'], site: 'salon' }, [], () => {});
      const { container } = render(<SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><Agents /></SiteCtx.Provider></SessionCtx.Provider>);
      await screen.findByText('No activity yet');
      fireEvent.click(screen.getByRole('tab', { name: 'Claude Code' }));
      return { config: () => container.querySelector('pre.code')!.textContent!, guide: () => screen.getByRole('link', { name: 'Agent guide' }).getAttribute('href') };
    };
    it('the one the admin is open on, and the domain as a second choice', async () => {
      const { config, guide } = await show(['example.com']);
      expect(location.hostname).toBe('localhost');
      expect(config()).toContain(` ${location.origin}/mcp `);
      expect(config()).toContain('X-Keelzen-Site: salon');
      expect(config()).not.toContain('example.com');
      fireEvent.click(screen.getByRole('radio', { name: /example\.com/ }));
      expect(config()).toContain(' https://example.com/mcp ');
      expect(config()).not.toContain('X-Keelzen-Site');
      expect(guide()).toBe('https://example.com/_kz/agent/SKILL.md');
    });
    it('no choice for a site without a domain', async () => {
      const { config } = await show([]);
      expect(config()).toContain(` ${location.origin}/mcp `);
      expect(screen.queryAllByRole('radio')).toEqual([]);
    });
    it('for ChatGPT and Claude the domain of the site, alone and with the steps, and a warning when it has none', async () => {
      const { config } = await show(['example.com']);
      for (const [tab, link] of [['ChatGPT', 'https://chatgpt.com/plugins'], ['Claude', 'https://claude.ai/customize/connectors']] as const) {
        fireEvent.click(screen.getByRole('tab', { name: tab }));
        expect(config()).toBe('https://example.com/mcp');
        expect(screen.getByRole('link', { name: `Open ${tab}` }).getAttribute('href')).toBe(link);
        expect(screen.getAllByRole('listitem').length).toBe(4);
        expect(screen.queryByRole('radio')).toBe(null);
        expect(screen.queryByText(/must be a public one/)).toBe(null);
      }
      cleanup();
      const none = await show([]);
      fireEvent.click(screen.getByRole('tab', { name: 'ChatGPT' }));
      expect(none.config()).toBe(`${location.origin}/mcp`);
      expect(screen.getByText(/must be a public one/)).toBeTruthy();
    });
  });

  it('Agents lists the connected apps and ends the access of one after a question', async () => {
    const settings = { name: 'Salon', locales: ['en'], defaultLocale: 'en', currency: 'USD', timezone: 'UTC' };
    let apps = [{ id: 'app_1', name: 'ChatGPT', scope: 'design', key: 'owner', keyId: 'tok_1', createdAt: '2027-01-01T00:00:00Z', lastUsedAt: new Date().toISOString() }, { id: 'app_2', name: 'Claude', scope: 'publish', key: 'Ann Miller', keyId: 'per_1', createdAt: '2027-01-01T00:00:00Z' }];
    const ended: unknown[] = [];
    const call = async (name: string, input?: Record<string, unknown>) => {
      if (name === 'auth.apps.list') return { apps };
      if (name === 'auth.apps.revoke') { ended.push(input); apps = []; return {}; }
      return { entries: [] };
    };
    const site: SiteState = { slug: 'salon', info: { slug: 'salon', settings, domains: [], published: 1 }, error: undefined, reload: () => {}, locale: 'en', setLocale: () => {}, call: call as any };
    const session = makeSession({ id: 't', name: 'n', scopes: ['publish'], site: 'salon' }, [{ name: 'auth.apps.list', title: '', scope: 'read', write: false }], () => {});
    render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><Agents /></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
    const row = (await screen.findByText('connected with the token "owner"')).closest('tr')!;
    expect(row.textContent).toContain('ChatGPT');
    expect(row.textContent).toContain('Prepare changes');
    expect(screen.getByText('connected by Ann Miller').closest('tr')!.textContent).toContain('Claude');
    fireEvent.click(screen.getAllByRole('button', { name: 'End access' })[0]!);
    await screen.findByText(/End the access of "ChatGPT"\?/);
    expect(ended).toEqual([]);
    fireEvent.click(screen.getAllByRole('button', { name: 'End access' }).at(-1)!);
    await screen.findByText('No connected apps');
    expect(ended).toEqual([{ id: 'app_1' }]);
  });
});
