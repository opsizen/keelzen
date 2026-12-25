// The parts under the page editor and the files: the page as a still picture, names and copies of sections, the tree of pages.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { below, pageTree, slugOfNew, slugOfTranslation } from '../src/lib/pageTree';
import { sectionTexts } from '../src/lib/sectionText';
import { copyOf, isHidden, layout, nameOf, sourcesOf } from '../src/lib/sections';
import { dress, fieldAt, locate, pageHtml, show, stillCss, stillPage } from '../src/lib/still';
import { findFiles } from '../src/ui/Pictures';
import PageEdit from '../src/screens/PageEdit';
import Pages from '../src/screens/Pages';
import type { MediaItem, PageSummary } from '../src/screens/shared';
import { press, stage } from './stage';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the page as a still picture', () => {
  const html = `<!doctype html><html lang="en"><head><style>.a{height:50vh}</style></head><body class="x"><header>Marigold</header><main><section data-kz-section="s" style="color:red"><p>What we do</p><h2>Two  <em>small</em> words</h2><img src="/media/a.jpg?v=1" srcset="/media/_v/1/480.webp 480w" alt="A"><a href="/x">All</a></section></main><script>alert(1)</script></body></html>`;
  const source = '<section data-kz-section="s" style="color:red"><p>What we do</p><h2>Two <em>small</em> words</h2><img src="/media/a.jpg" alt="A"><a href="/x">All</a></section>';

  it('has no script, its styles apart, and names the site for each file', () => {
    const page = stillPage(html, 'demo');
    expect(page.css).toContain('.a{height:50vh}');
    expect(page.body.querySelector('script,style')).toBe(null);
    expect(page.body.querySelector('img')!.getAttribute('src')).toContain('site=demo');
    expect(page.body.querySelector('[style]')).toBe(null);
    dress(page.body);
    expect(page.body.querySelector<HTMLElement>('section')!.style.color).toBe('red');
  });
  it('says in place of a frame what it is, with its size, and never takes these words for those of the section', () => {
    const section = '<section><iframe src="https://www.video.example/7" title="What we do" width="560"></iframe><p>What we do</p></section>';
    const { body, css } = stillPage(`<!doctype html><html lang="de"><head><style>.x iframe{height:9rem}.iframe{background:url(/media/iframe.png)}</style></head><body>${section}</body></html>`, 'demo');
    expect(body.querySelector('iframe')).toBe(null);
    const note = body.querySelector<HTMLElement>('kz-frame')!;
    expect(note.textContent).toBe('What we doDieser Teil kommt von video.example und erscheint auf der veröffentlichten Seite.');
    dress(body);
    expect([note.style.getPropertyValue('--kz-frame-width'), css.includes('.x :is(iframe,kz-frame){height:9rem}.iframe{background:url(/media/iframe.png?site=demo)}')]).toEqual(['560px', true]);
    expect(fieldAt(body.querySelector('p')!, locate(body.querySelector('section')!, sectionTexts(section)))).toBeDefined();
  });
  it('is asked for whole, also as visitors have it, at the address that another one leads to', async () => {
    const sent: any[] = [];
    const read = (path: string, as?: 'live') => pageHtml(async (_, input: any) => { sent.push(input); return (input.path === '/old' ? { status: 301, location: '/new' } : input.path === '/round' ? { status: 301, location: '/round' } : { html: input.path }) as any; }, path, as);
    expect([await read('/old', 'live'), await read('/round')]).toEqual(['/new', undefined]);
    expect(sent.slice(0, 2)).toEqual(['/old', '/new'].map((path) => ({ path, full: true, uncut: true, as: 'live' })));
    expect(sent.every((x) => x.uncut)).toBe(true);
  });
  it('measures a part of the window by a window, not by the height of the frame', () => {
    expect(stillCss('.a{height:50vh;min-height:calc(100svh - 10px)}@media (scripting:enabled){.b{opacity:0}}', [1440, 900])).toBe('.a{height:450px;min-height:calc(900px - 10px)}@media (max-width:0){.b{opacity:0}}');
  });
  it('finds the field of a text or picture, and writes into it', () => {
    const groups = sectionTexts(source);
    const { body } = stillPage(html, 'demo');
    const places = locate(body.querySelector('section')!, groups);
    const key = (value: string) => groups.flatMap((g) => g.fields).find((f) => f.value === value)!.key;
    expect(fieldAt(body.querySelector('p')!, places)).toBe(key('What we do'));
    expect(fieldAt(body.querySelector('img')!, places)).toBe(key('/media/a.jpg'));
    show(places.get(key('What we do'))!, 'What we love', 'demo');
    expect(body.querySelector('p')!.textContent).toBe('What we love');
    show(places.get(key('/media/a.jpg'))!, '/media/b.jpg', 'demo');
    expect(body.querySelector('img')!.getAttribute('src')).toBe('/media/b.jpg?site=demo');
    expect(body.querySelector('img')!.hasAttribute('srcset')).toBe(false);
  });
});

describe('a section', () => {
  it('is called by its first heading, else by its first text', () => {
    expect(nameOf(sectionTexts('<section><p>Small</p><h2>Big</h2></section>'))).toBe('Big');
    expect(nameOf(sectionTexts('<section><p>Small</p></section>'))).toBe('Small');
    expect(nameOf(sectionTexts('<section><kz-slot name="hours"></kz-slot></section>'))).toBe(undefined);
  });
  it('says what comes from elsewhere, and whether it is hidden', () => {
    expect(sourcesOf('<section><kz-slot name="list" of="prices"></kz-slot><kz-form name="visit"></kz-form><kz-slot name="hours"></kz-slot></section>')).toEqual([{ kind: 'list', name: 'prices' }, { kind: 'form', name: 'visit' }, { kind: 'business' }]);
    expect([isHidden('<section hidden><p>x</p></section>'), isHidden('<section><p hidden>x</p></section>')]).toEqual([true, false]);
  });
  it('a copy has its own ids, and its links and labels go to them', () => {
    const html = '<section data-kz-section="a"><a href="#more">x</a><h2 id="more">y</h2><input aria-labelledby="more other"></section>';
    expect(copyOf(html, [html])).toBe('<section><a href="#more-2">x</a><h2 id="more-2">y</h2><input aria-labelledby="more-2 other"></section>');
    expect(copyOf(html, [html, copyOf(html, [html])])).toContain('id="more-3"');
  });
  it('starts with a text, with a picture or with a button', () => {
    expect(sectionTexts(layout('en')).map((g) => g.kind)).toEqual(['heading', 'paragraph']);
    expect(sectionTexts(layout('en', { picture: { src: '/media/a.jpg', alt: 'A "b"' } })).at(-1)!.fields.map((f) => f.value)).toEqual(['/media/a.jpg', 'A "b"']);
    expect(sectionTexts(layout('en', { button: { label: 'Book', href: '/contact' } })).at(-1)).toMatchObject({ kind: 'button', text: 'Book' });
  });
  it('a new one speaks the language of its page, whatever the admin shows, and its button leads to a page in it', async () => {
    const { sent } = stage(<PageEdit id="yoyaku" />, { settings: { locales: ['nb', 'ja'], defaultLocale: 'nb', header: { cta: { label: { nb: 'Bestill', ja: '予約する' }, href: '/kontakt#form' } } }, locale: 'nb', answers: {
      'pages.get': { ...page('yoyaku', { locale: 'ja', path: '/ja/yoyaku' }), translations: [], seo: {} }, 'sections.create': { id: 'new' },
      'pages.list': { pages: [page('kontakt', { locale: 'nb' }), page('yoyaku', { locale: 'ja', path: '/ja/yoyaku', group: 'kontakt' })] },
    } });
    fireEvent.click(await screen.findByRole('tab', { name: 'Sections' }));
    await press('Add section');
    await press('Text and the button “予約する”');
    await waitFor(() => expect(sent('sections.create')).toHaveLength(1));
    const fields = sectionTexts(sent('sections.create')[0].html).flatMap((g) => g.fields.map((f) => f.value));
    expect(fields).toEqual(['新しいセクション', 'ここに文章を入力してください。', '予約する', '/ja/yoyaku#form']);
  });
});

const page = (id: string, more: Partial<PageSummary> = {}): PageSummary => ({ id, locale: 'en', slug: id, title: id, status: 'published', path: '/' + id, group: id, sections: [], ...more });
describe('the tree of pages', () => {
  it('has the home page first, pages under their parent, and each once for all languages', () => {
    const tree = pageTree([page('about'), page('team', { parent: 'about' }), page('home', { slug: '' }), page('gioi-thieu', { locale: 'vi', group: 'about' })], ['en', 'vi'], 'en');
    expect(tree.map((r) => [r.page.id, r.under.map((x) => x.page.id)])).toEqual([['home', []], ['about', ['team']]]);
    expect(tree[1]!.byLocale.vi!.id).toBe('gioi-thieu');
  });
  it('shows a page whose parent is missing, and pages that are each under the other', () => {
    expect(pageTree([page('a', { parent: 'gone' })], ['en'], 'en')).toHaveLength(1);
    expect(pageTree([page('a', { parent: 'b' }), page('b', { parent: 'a' })], ['en'], 'en').length).toBeGreaterThan(0);
  });
  it('knows what lies below a page', () => {
    const pages = [page('a'), page('b', { parent: 'a' }), page('c', { parent: 'b' })];
    expect([below(pages, 'a', 'c'), below(pages, 'c', 'a')]).toEqual([true, false]);
  });
  it('says which address a new page gets: from its title in any script, and free among the pages beside it', () => {
    const pages = [page('home', { slug: '' }), page('about'), page('team', { parent: 'about' }), page('gioi-thieu', { locale: 'vi', group: 'about' })];
    expect([slugOfNew(pages, 'Dịch vụ & Đặt lịch', 'en'), slugOfNew(pages, 'About', 'en'), slugOfNew(pages, 'About', 'en', 'about'), slugOfNew(pages, '关于我们', 'en'), slugOfNew(pages, '', 'vi')]).toEqual(['dich-vu-dat-lich', 'about-2', 'about', 'page-4', 'page-2']);
    expect(slugOfTranslation(pages, 'team', 'team', 'vi')).toEqual({ slug: 'team', parent: pages[3] });
    expect(slugOfTranslation([...pages, page('x', { slug: 'about', locale: 'vi' })], 'about', 'about', 'vi').slug).toBe('about-2');
    expect(slugOfTranslation(pages, '', 'home', 'vi').slug).toBe('');
  });
});

describe('files', () => {
  const file = (path: string, more: Partial<MediaItem> = {}): MediaItem => ({ path, mime: 'image/png', size: 1, sha: 'a'.repeat(64), createdAt: '2026-01-01T00:00:00Z', src: '/media/' + path, ...more });
  it('are found by name and description in any language, the newest first', () => {
    const list = [file('a.png', { alt: 'Chairs' }), file('b.png', { alts: { vi: 'Ghế' }, createdAt: '2026-02-01T00:00:00Z' })];
    expect(findFiles(list, '').map((m) => m.path)).toEqual(['b.png', 'a.png']);
    expect([findFiles(list, 'chair')[0]!.path, findFiles(list, 'ghế')[0]!.path]).toEqual(['a.png', 'b.png']);
  });
});

describe('the list of pages', () => {
  const ago = (days: number) => new Date(Date.now() - days * 864e5).toISOString();
  const rev = (id: number, entityId: string, at: string) => ({ id, at, actor: 'Ana', by: { id: 'per_ana', kind: 'person', name: 'Ana' }, entity: 'page', entityId, change: 'update', needs: 'content' });
  const page = (id: string, title: string): PageSummary => ({ id, locale: 'en', slug: id, title, status: 'published', path: `/${id}`, group: id, sections: [] });

  it('says who worked on a page while that is news, or while visitors do not see it yet', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    stage(<Pages />, { answers: {
      'pages.list': { pages: [page('new', 'New'), page('old', 'Old'), page('waits', 'Waits')] },
      'revisions.list': { revisions: [rev(3, 'new', ago(2)), rev(2, 'waits', ago(20)), rev(1, 'old', ago(40))], next: null },
      'publish.pending': { live: 1, added: [], changed: [{ kind: 'page', id: 'waits', title: 'Waits' }], removed: [], review: '1-b' },
    } });
    const lineOf = async (name: string) => (await screen.findByRole('link', { name })).closest('li')!.textContent;
    await waitFor(async () => expect(await lineOf('New')).toContain('Ana, 2 days ago'));
    expect(await lineOf('Waits')).toContain('Ana, 20 days ago');
    expect(await lineOf('Old')).not.toContain('Ana');
  });
});
