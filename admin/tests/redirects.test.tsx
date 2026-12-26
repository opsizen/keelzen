// Redirects: reading what people paste, one line to add one, a preview before many are saved, and the check against the live site.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { pathOf, readLines, redirectForm, redirectOf, targetOf } from '../src/lib/redirects';
import { mayLeave } from '../src/lib/router';
import Redirects from '../src/screens/Redirects';
import { press, stage, write } from './stage';

afterEach(cleanup);

describe('what people paste', () => {
  it('an old address is a path without the domain, the question part and the last slash, as the server keeps it', () => {
    expect(['https://www.old.example/Prices.html?x=1#a', 'prices/', '/', '//a//b/', ' /x '].map(pathOf)).toEqual(['/Prices.html', '/prices', '/', '/a/b', '/x']);
    expect(['https://old.example/?p=12', '/gi%E1%BA%A3i-ph%C3%A1p/', '/price list.pdf', 'https://old.example'].map(pathOf)).toEqual(['/?p=12', '/giải-pháp', '/price%20list.pdf', '/']);
  });
  it('a new one is a page of this site, or another website', () => {
    expect(['https://demo.example/about', 'https://www.demo.example/', 'about', 'https://maps.example/x', 'instagram.com/demo', 'price-list.pdf', 'mailto:a@b.example'].map((x) => targetOf(x, ['demo.example'])))
      .toEqual(['/about', '/', '/about', 'https://maps.example/x', 'https://instagram.com/demo', '/price-list.pdf', 'mailto:a@b.example']);
  });
  it('lines from a table, a .htaccess and by hand; what cannot be is marked', () => {
    const text = ['Old,New', '/a.html,/a', 'Redirect 302 /b.html https://demo.example/b', '/c -> /c-new', '# a note', '', '"/d"\t"/d-new"', '/e', '/f /f/', '/a.html;/a2'].join('\n');
    expect(readLines(text, ['demo.example']).map(({ from, to, code, problem }) => [from, to, code, problem])).toEqual([
      ['/a.html', '/a', 301, 'twice'], ['/b.html', '/b', 302, undefined], ['/c', '/c-new', 301, undefined], ['/d', '/d-new', 301, undefined], ['/e', '', 301, 'noTarget'], ['/f', '/f/', 301, 'same'], ['/a.html', '/a2', 301, undefined],
    ]);
  });
  it('what the plugins of WordPress for redirects export, and of an .htaccess only what leads to another address', () => {
    const read = (...lines: string[]) => readLines(lines.join('\n'), ['demo.example']).map(({ from, to, code, problem }) => [from, to, code, problem]);
    expect(read('source,target,regex,code,type,hits,title,status', '"/old-offer/","/blog/offers/",0,301,"url",12,"","enabled"', '"/sale/","",0,410,"error",3,"","enabled"')).toEqual([['/old-offer', '/blog/offers/', 301, undefined], ['/sale', '', 410, undefined]]);
    expect(read('"Origin","Target","Type","Format"', '"/a.html","https://www.demo.example/b/","302","plain"')).toEqual([['/a.html', '/b/', 302, undefined]]);
    expect(read('id,source,matching,destination,type,category,status,ignore', '302,old-offer,exact,https://demo.example/blog/offers/,301,,active,', '7,"old, sale",exact,,410,,active,', '8,never,exact,/blog,301,,inactive,')).toEqual([['/old-offer', '/blog/offers/', 301, undefined], ['/old,%20sale', '', 410, undefined]]);
    expect(read('Old URL;New URL;Redirect type', '/a b.html;/c;302', '/d;gone')).toEqual([['/a%20b.html', '/c', 302, undefined], ['/d', '', 410, undefined]]);
    expect(read('Old New', '/a /b')).toEqual([['/a', '/b', 301, undefined]]);
    expect(read(
      '<IfModule mod_rewrite.c>', 'RewriteEngine On', 'RewriteBase /', 'RewriteRule ^index\\.php$ - [L]', 'RewriteCond %{REQUEST_FILENAME} !-f', 'RewriteRule . /index.php [L]',
      'RewriteCond %{HTTP_HOST} ^old\\.example$', 'RewriteRule ^(.*)$ https://demo.example/$1 [R=301,L]', 'RewriteRule ^(.*)$ https://%{HTTP_HOST}/$1 [R=301,L]',
      'RewriteRule ^old-price\\.html/?$ https://demo.example/prices/ [R=301,L]', 'RewriteRule "^shop/(.*)$" "/products/$1" [L,R]', 'RewriteRule ^sale/?$ - [G]', '</IfModule>',
    )).toEqual([['/old-price.html', '/prices/', 301, undefined], ['/shop/*', '/products/*', 302, undefined], ['/sale', '', 410, undefined]]);
  });
  it('what stands behind the "?" of an old address is not cut off unseen: such a line says so', () => {
    const read = (...lines: string[]) => readLines(lines.join('\n'), ['demo.example']).map(({ from, to, problem }) => [from, to, problem]);
    expect(read('/index.php?option=com_content&id=12 /roses', '/index.php?option=com_content&id=13 /tulips', 'https://old.example/page.php?id=7,/bees', '/gone.php?id=3 410')).toEqual([
      ['/index.php?option=com_content&id=12', '/roses', 'query'], ['/index.php?option=com_content&id=13', '/tulips', 'query'], ['/page.php?id=7', '/bees', 'query'], ['/gone.php?id=3', '', 'query'],
    ]);
    expect(read('/?p=12 /roses', '/blog/?cat=4 /tulips', '/menu? /menu-today', '/a#b?c /d', '/a /b?c=1')).toEqual([['/?p=12', '/roses', undefined], ['/blog/?cat=4', '/tulips', undefined], ['/menu', '/menu-today', undefined], ['/a', '/d', 'twice'], ['/a', '/b?c=1', undefined]]);
  });
  it('an .htaccess as it is: each word for how long, addresses with a space, folders, and the reason beside a rule that cannot be kept', () => {
    const read = (...lines: string[]) => readLines(lines.join('\n'), ['demo.example']).map(({ from, to, code, problem }) => [from, to, code, problem]);
    expect(read(
      'Options -Indexes', 'ErrorDocument 404 /404.html', 'php_value upload_max_filesize 64M', 'Redirect permanent /a https://www.demo.example/b', 'Redirect temp /c /d', 'RedirectPermanent /e /f', 'RedirectTemp /g /h', 'Redirect /i /j',
      'Redirect 301 "/spring sale/" /shop/', 'Redirect gone "/old shop/"', 'Redirect 404 /never', 'RewriteRule ^summer\\ sale/?$ /shop/ [R=permanent, L]',
    )).toEqual([
      ['/a', '/b', 301, undefined], ['/c', '/d', 302, undefined], ['/e', '/f', 301, undefined], ['/g', '/h', 302, undefined], ['/i', '/j', 302, undefined],
      ['/spring%20sale', '/shop/', 301, undefined], ['/old%20shop', '', 410, undefined], ['/summer%20sale', '/shop/', 301, undefined],
    ]);
    // For everybody or for some, folders and what is none.
    expect(read(
      'RewriteCond %{HTTPS} off', 'RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]', 'RewriteCond %{HTTP_HOST} !^www\\.', 'RewriteRule ^(.*)$ https://www.%{HTTP_HOST}/$1 [R=301,L]',
      'RewriteCond %{QUERY_STRING} ^id=7$', 'RewriteRule ^page\\.php$ /bees/? [R=301,L]', 'RewriteRule ^wasps$ /bees/ [R=301,L]', 'RewriteCond %{QUERY_STRING} ^$', 'RewriteCond %{REQUEST_FILENAME} !-f', 'RewriteRule ^tag/bugs/$ /ladybirds/? [R=301,L]',
      'RewriteRule ^garden/(.*)$ /$1 [R=301,L]', 'RewriteRule ^forum/.* /contact/ [R=301,L]', 'RewriteRule ^news(/.*)?$ /blog$1 [R=301,L]', 'RewriteRule ^team /about [R=301,L]', 'RewriteRule ^(\\d{4})/(.*)$ /$2 [R=301,L]', 'RewriteRule ^product-(.*)$ /shop/$1 [R=301,L]',
      'RewriteRule ^all/(.*)$ /new-$1 [R=301,L]',
    )).toEqual([
      ['/page.php', '/bees/', 301, 'condition'], ['/wasps', '/bees/', 301, undefined], ['/tag/bugs', '/ladybirds/', 301, undefined], ['/garden/*', '/*', 301, undefined], ['/forum/*', '/contact/', 301, undefined], ['/news/*', '/blog/*', 301, undefined],
      ['/team/*', '/about', 301, undefined], ['^(\\d{4})/(.*)$', '/$2', 301, 'pattern'], ['^product-(.*)$', '/shop/$1', 301, 'pattern'], ['^all/(.*)$', '/new-$1', 301, 'pattern'],
    ]);
  });
  it('the patterns in the tables of plugins are folders, or say that they cannot be kept', () => {
    const read = (...lines: string[]) => readLines(lines.join('\n'), ['demo.example']).map(({ from, to, code, problem }) => [from, to, code, problem]);
    expect(read('"Origin","Target","Type","Format"', '"^/garden/(.*)$","$1","301","regex"', '"^\\/old\\/(.*)$","new/$1","302","regex"', '"^/(\\d{4})/(\\d{2})/(.*)$","$3","301","regex"', '"spring sale","shop","301","plain"', '"page.php?id=7","bees","301","plain"')).toEqual([
      ['/garden/*', '/*', 301, undefined], ['/old/*', '/new/*', 302, undefined], ['^/(\\d{4})/(\\d{2})/(.*)$', '$3', 301, 'pattern'], ['/spring%20sale', '/shop', 301, undefined], ['page.php?id=7', '/bees', 301, 'query'],
    ]);
    const kinds = ['1,"^garden/(.*)$",regex,"https://www.demo.example/$1",301,,active', '2,old-news,start,/blog,301,,active', '3,garden,contains,/roses,301,,active', '4,.php,end,/,301,,active', '5,a+b,exact,/c,301,,active', '6,secret,exact,,451,,active'];
    expect(read('id,source,matching,destination,type,category,status', ...kinds)).toEqual([
      ['/garden/*', '/*', 301, undefined], ['/old-news/*', '/blog', 301, undefined], ['/garden', '/roses', 301, 'pattern'], ['/.php', '/', 301, 'pattern'], ['/a+b', '/c', 301, undefined], ['/secret', '', 301, 'noTarget'],
    ]);
    // Without the names of its columns.
    expect(read('"rosen","roses","301","plain"', '"^/garden/(.*)$","/$1","301","regex"')).toEqual([['/rosen', '/roses', 301, undefined], ['/garden/*', '/*', 301, undefined]]);
  });
  it('lines for whole folders, for what is gone and for the short addresses of WordPress', () => {
    const text = ['/blog/* /news/*', 'RedirectMatch 301 ^/shop/(.*)$ /products/$1', 'https://old.example/team/* /about', '/sale 410', 'Redirect gone /offers/*', '/?p=12 /prices', '/news/* /news/*'].join('\n');
    expect(readLines(text, []).map(({ from, to, code, problem }) => [from, to, code, problem])).toEqual([
      ['/blog/*', '/news/*', 301, undefined], ['/shop/*', '/products/*', 301, undefined], ['/team/*', '/about', 301, undefined], ['/sale', '', 410, undefined], ['/offers/*', '', 410, undefined], ['/?p=12', '/prices', 301, undefined], ['/news/*', '/news/*', 301, 'same'],
    ]);
  });
  it('a redirect goes into the form and comes back the same', () => {
    for (const r of [{ from: '/a', to: '/b', code: 302 }, { from: '/old/*', to: '/new/*', code: 301 }, { from: '/old/*', to: '/b', code: 301 }, { from: '/*', to: 'https://shop.example/*', code: 308 }, { from: '/*', to: '/*', code: 301 }]) expect(redirectOf(redirectForm(r), [])).toEqual(r);
    expect(redirectOf(redirectForm({ from: '/old/*', to: '', code: 410 }), [])).toEqual({ from: '/old/*', code: 410 });
    expect(redirectOf({ from: 'https://old.example/blog/', to: 'news/', code: 301, folder: true, along: true }, [])).toEqual({ from: '/blog/*', to: '/news/*', code: 301 });
  });
});

const page = (id: string, title: string, path: string) => ({ id, locale: 'en', slug: id, title, status: 'published', path, group: id, sections: [] });
const PAGES = { pages: [page('home', 'Start', '/'), page('prices', 'Price list', '/prices')] };
const open = (redirects: object[], answers: Record<string, unknown> = {}) => stage(<Redirects />, { route: 'redirects', domains: ['demo.example'], answers: { 'pages.list': PAGES, 'redirects.list': { redirects }, 'history.list': { snapshots: [{ id: 1, createdAt: '2027-01-01T00:00:00Z', actor: 'Sam', message: '', published: true }] }, ...answers } });
const line = (from: string) => screen.getByText(from, { selector: '.redir-a' }).closest('li')!;

it('one is added in one line, with the page chosen by its name; typed text is not lost unasked', async () => {
  const { sent } = open([]);
  await screen.findByText('No redirects yet');
  write(screen.getByLabelText('Old address'), 'https://demo.example/old-prices.html');
  const left = mayLeave();
  await screen.findByText(/^Leave without saving/);
  await press('Cancel');
  expect(await left).toBe(false);
  const to = screen.getByRole('combobox', { name: 'Leads to' }) as HTMLInputElement;
  fireEvent.focus(to);
  write(to, 'price');
  fireEvent.keyDown(to, { key: 'ArrowDown' });
  expect(to.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: /Price list/ }).id);
  fireEvent.keyDown(to, { key: 'Enter' });
  expect(to.value).toBe('/prices');
  await press('Add');
  await waitFor(() => expect(sent('redirects.set')).toEqual([{ from: '/old-prices.html', to: '/prices', code: 301 }]));
  await waitFor(async () => expect(await mayLeave()).toBe(true));
});

it('says when the old address already leads somewhere, or is a page', async () => {
  open([{ from: '/old', to: '/prices', code: 301 }]);
  await screen.findByText('/old');
  write(screen.getByLabelText(/^Old address/), '/old/');
  expect(screen.getByText('This address already leads to /prices. Saving replaces that.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Replace' })).toBeTruthy();
  write(screen.getByLabelText(/^Old address/), '/prices');
  expect(screen.getByText(/^The page “Price list” is at this address/)).toBeTruthy();
});

it('many at once: what each line does is seen first, and what the server refuses stays to be repaired', async () => {
  const { sent } = open([{ from: '/a', to: '/', code: 301 }], { batch: ({ ops }: any) => ({ results: ops.map((o: any) => (o.input.from === '/b' ? { ok: false, error: { code: 'x', message: 'No such place.' } } : { ok: true })) }) });
  await screen.findByText('/a');
  await press('Paste many');
  const box = screen.getByLabelText(/^One redirect in each line/) as HTMLTextAreaElement;
  write(box, '/a /prices\n/b /nowhere\n/c');
  const seen = within(screen.getByRole('list', { name: 'What will be added' })).getAllByRole('listitem').map((x) => x.textContent);
  expect(seen).toEqual(['/aPrice list/pricesReplaces one', '/b/nowhereNo page there', '/cNo new address']);
  await press('Add 2 redirects');
  await screen.findByText(/No such place\./);
  expect(sent('batch')[0]).toMatchObject({ stopOnError: false, ops: [{ cmd: 'redirects.set', input: { from: '/a', to: '/prices', code: 301 } }, { input: { from: '/b' } }] });
  expect(box.value).toBe('/b /nowhere');
});

it('what cannot be kept is shown with its reason and not sent, one by one and among many', async () => {
  const { sent } = open([{ from: '/index.php', to: '/', code: 301 }]);
  await screen.findByText('/index.php');
  const from = screen.getByLabelText(/^Old address/);
  write(from, '/index.php?option=com_content&id=12');
  // It is about another address than the one that is there.
  expect([screen.queryByText(/^This address already leads to/), screen.queryByRole('button', { name: 'Replace' })]).toEqual([null, null]);
  write(screen.getByRole('combobox', { name: 'Leads to' }), '/prices');
  await press('Add');
  screen.getByText('The part after “?” cannot be kept');
  expect(sent('redirects.set')).toEqual([]);
  write(from, '');
  await press('Paste many');
  write(screen.getByLabelText(/^One redirect in each line/), '/index.php?option=com_content&id=12 /prices\nRewriteCond %{HTTP_USER_AGENT} Mobile\nRewriteRule ^m$ /prices [R=301,L]\nRedirectMatch 301 ^/(\\d+)/(.*)$ /$2\n/b /prices');
  expect(within(screen.getByRole('list', { name: 'What will be added' })).getAllByRole('listitem').map((x) => x.textContent)).toEqual([
    '/index.php?option=com_content&id=12Price list/pricesThe part after “?” cannot be kept', '/mPrice list/pricesApplies only under a condition', '^/(\\d+)/(.*)$/$2This pattern cannot be kept', '/bPrice list/prices',
  ]);
  await press('Add 1 redirect');
  await waitFor(() => expect(sent('batch')).toEqual([{ stopOnError: false, ops: [{ cmd: 'redirects.set', input: { from: '/b', to: '/prices', code: 301 } }] }]));
});

it('the check follows each of them on the live website', async () => {
  const live: Record<string, object> = { '/works': { status: 301, location: '/step' }, '/step': { status: 301, location: '/prices' }, '/prices': { status: 200 }, '/dead': { status: 301, location: '/gone' }, '/gone': { status: 404 }, '/new': { status: 404 } };
  open([{ from: '/works', to: '/step', code: 301 }, { from: '/dead', to: '/gone', code: 301 }, { from: '/new', to: '/prices', code: 301 }], { 'preview.render': ({ path }: any) => live[path] });
  await press('Check them');
  await waitFor(() => expect(['/works', '/dead', '/new'].map((x) => line(x).querySelector('.redir-s')!.textContent)).toEqual(['Works', 'No page there', 'Not on the live website']));
  await press(/^Need a look/);
  expect([...document.querySelectorAll('.redir-a')].map((x) => x.textContent)).toEqual(['/dead']);
});

it('a whole folder goes to one page or each address to the same one there, and what is gone leads nowhere', async () => {
  const { sent } = open([{ from: '/shop/*', to: '/prices/*', code: 301 }, { from: '/sale', to: '', code: 410 }]);
  await screen.findByText('/shop/…');
  expect(line('/shop/…').textContent).toBe('/shop/…The whole folder/prices/…');
  expect(line('/sale').textContent).toBe('/saleGone for good');
  const box = (name: RegExp) => screen.queryByRole('checkbox', { name }) as HTMLInputElement;
  // Typed with the star that the lists of other programs have, or chosen.
  write(screen.getByLabelText('Old address'), '/blog/*');
  expect([box(/^The whole folder/).checked, (screen.getByLabelText('Old address') as HTMLInputElement).value]).toEqual([true, '/blog']);
  write(screen.getByRole('combobox', { name: 'Leads to' }), '/news');
  fireEvent.click(box(/^Keep the rest of each address: \/blog\/… leads to \/news\/…$/));
  await press('Add');
  await waitFor(() => expect(sent('redirects.set')).toEqual([{ from: '/blog/*', to: '/news/*', code: 301 }]));
  await waitFor(() => expect(box(/^The whole folder/).checked).toBe(false));
  write(screen.getByLabelText('Old address'), '/sale');
  fireEvent.click(box(/^Gone for good/));
  expect([screen.queryByRole('combobox', { name: 'Leads to' }), screen.queryByLabelText('For how long')]).toEqual([null, null]);
  screen.getByText('This address is marked as gone for good. Saving replaces that.');
  await press('Replace');
  await waitFor(() => expect(sent('redirects.set')[1]).toEqual({ from: '/sale', code: 410 }));
  // A folder stays one when it is changed.
  await press('Edit /shop/…');
  const dialog = within(document.querySelector<HTMLElement>('dialog')!);
  expect(dialog.queryByRole('checkbox', { name: /^The whole folder/ })).toBe(null);
  fireEvent.click(dialog.getByRole('checkbox', { name: /^Keep the rest/ }));
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(sent('redirects.set')[2]).toEqual({ from: '/shop/*', to: '/prices', code: 301 }));
});

it('the check asks for something in a folder, and for what is gone', async () => {
  const live: Record<string, object> = { '/blog/keelzen-check': { status: 301, location: '/news/keelzen-check' }, '/shop/keelzen-check': { status: 301, location: '/gone' }, '/gone': { status: 404 }, '/sale': { status: 410 }, '/offers/keelzen-check': { status: 404 } };
  open([{ from: '/blog/*', to: '/news/*', code: 301 }, { from: '/shop/*', to: '/gone', code: 301 }, { from: '/sale', to: '', code: 410 }, { from: '/offers/*', to: '', code: 410 }], { 'preview.render': ({ path }: any) => live[path] });
  await press('Check them');
  await waitFor(() => expect(['/blog/…', '/shop/…', '/sale', '/offers/…'].map((x) => line(x).querySelector('.redir-s')!.textContent)).toEqual(['Works', 'No page there', 'Works', 'Not on the live website']));
});

it('what leads to something that is gone for good works, and visitors read there that it is gone', async () => {
  open([{ from: '/moved', to: '/sale', code: 301 }, { from: '/?p=7', to: '/2018/roses', code: 301, auto: true }], { 'preview.render': ({ path }: any) => (/^\/(?:moved|\?p=7)$/.test(path) ? { status: 410 } : { status: 404 }) });
  await press('Check them');
  await waitFor(() => expect(['/moved', '/?p=7'].map((x) => line(x).querySelector('.redir-s')!.textContent)).toEqual(['Works', 'WorksAdded by Keelzen']));
  expect(screen.queryByRole('button', { name: /^Need a look/ })).toBe(null);
});

it('what is kept for browsers that remember it, and what waits for a word, need no look, and say so; the first is not deleted unwarned', async () => {
  const { sent } = open([{ from: '/prices', to: '/fees', code: 301, auto: true, state: 'back' }, { from: '/fees', to: '/prices', code: 301, auto: true }, { from: '/?p=7', to: '/2018/roses', code: 301, auto: true, state: 'waiting' }], { 'preview.render': ({ path }: any) => (path === '/fees' ? { status: 301, location: '/prices' } : { status: path === '/prices' ? 200 : 404 }) });
  const says = () => ['/prices', '/fees', '/?p=7'].map((x) => line(x).querySelector('.redir-s')!.textContent);
  const [back, waits] = ['The page is back hereKept for visitors whose browser remembers the change.', 'Not decided yetLead /2018/roses on or mark it as gone for good, and this address follows.'];
  await screen.findByText('/fees', { selector: '.redir-a' });
  expect(says()).toEqual([back, 'Added by Keelzen', waits]);
  await press('Check them');
  await waitFor(() => expect(says()).toEqual([back, 'WorksAdded by Keelzen', waits]));
  expect(sent('preview.render').map((x: any) => x.path)).toEqual(['/fees', '/prices']);
  expect(screen.queryByRole('button', { name: /^Need a look/ })).toBe(null);
  await press('Delete /prices');
  await screen.findByText(/^Delete the redirect from \/prices\? The page is at this address again\. Visitors whose browser remembers the change find it only as long as this entry is here\./);
});

it('the check knows the files of the website and those that the server writes itself, and asks a folder that leads to them for one that is there', async () => {
  const live: Record<string, object> = { '/uploads/2019/a.jpg': { status: 301, location: '/media/old/2019/a.jpg' }, '/list.pdf': { status: 301, location: '/media/old/list.pdf' }, '/lost.pdf': { status: 301, location: '/media/lost.pdf' }, '/press': { status: 301, location: '/media/story' }, '/media/story': { status: 200 }, '/sitemap_index.xml': { status: 301, location: '/sitemap.xml' }, '/sitemap.xml': { status: 404 } };
  const media = [{ path: 'an-old/x.jpg' }, { path: 'old/2019/a.jpg' }, { path: 'old/list.pdf' }];
  open([{ from: '/uploads/*', to: '/media/old/*', code: 301 }, { from: '/empty/*', to: '/media/none/*', code: 301 }, { from: '/list.pdf', to: '/media/old/list.pdf', code: 301 }, { from: '/lost.pdf', to: '/media/lost.pdf', code: 301 }, { from: '/press', to: '/media/story', code: 301 }, { from: '/sitemap_index.xml', to: '/sitemap.xml', code: 301 }],
    { 'preview.render': ({ path }: any) => live[path], 'media.list': ({ q }: any) => ({ media: media.filter((m) => m.path.includes(q)) }) });
  await press('Check them');
  await waitFor(() => expect(['/uploads/…', '/empty/…', '/list.pdf', '/lost.pdf', '/press', '/sitemap_index.xml'].map((x) => line(x).querySelector('.redir-s')!.textContent)).toEqual(['Works', 'No page there', 'Works', 'No page there', 'Works', 'Works']));
});

it('is changed in a dialog and deleted after a question', async () => {
  const { sent } = open([{ from: '/old', to: '/', code: 302 }]);
  await press('Edit /old');
  const dialog = within(document.querySelector<HTMLElement>('dialog')!);
  write(dialog.getByRole('combobox', { name: 'Leads to' }), '/prices');
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(sent('redirects.set')).toEqual([{ from: '/old', to: '/prices', code: 302 }]));
  await press('Delete /old');
  await screen.findByText(/^Delete the redirect from \/old\?/);
  await press('Delete');
  await waitFor(() => expect(sent('redirects.delete')).toEqual([{ from: '/old' }]));
});
