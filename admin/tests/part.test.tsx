// A tab that stayed open while Keelzen was replaced: its files are gone from the server. What somebody typed stays, a message stands where the part
// would be, and no page becomes empty, whatever goes wrong while it is drawn.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import type { Editor } from '@tiptap/core';
import en from '../src/i18n/en.json';
import de from '../src/i18n/de.json';
import { replaceRoute } from '../src/lib/router';
import ArticleEditor from '../src/screens/ArticleEditor';
import Business from '../src/screens/Business';
import type { Entry, ItemType } from '../src/screens/shared';
import { onDemand, Part } from '../src/ui/Part';
import { press, stage, write } from './stage';

/** What the server does not have at the moment, and what breaks when it is drawn. */
const now = vi.hoisted(() => ({ gone: new Set<string>(), breaks: '' }));
const GONE = 'Failed to fetch dynamically imported module';
vi.mock('../src/ui/CodeEditor', async () => { if (now.gone.has('html')) throw new TypeError(GONE); return { default: ({ value }: { value: string }) => <textarea aria-label="code" readOnly value={value} /> }; });
vi.mock('../src/i18n', async (real) => {
  const i18n = await real<typeof import('../src/i18n')>();
  return { ...i18n, loadDict: async (id: string) => { if (now.gone.has(id)) throw new TypeError(GONE); return i18n.loadDict(id); } };
});
vi.mock('../src/screens/Media', () => ({ default: () => { if (now.breaks === 'screen') throw new Error('a picture without a name'); return <h1>All pictures</h1>; } }));
vi.mock('../src/shell/State', () => ({ StateControl: () => { if (now.breaks === 'frame') throw new Error('no state'); return null; } }));

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); }); // React tells of each error that a Part catches
afterEach(() => { cleanup(); now.gone.clear(); now.breaks = ''; vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); document.head.innerHTML = ''; });

const button = (name: string) => screen.getByRole('button', { name });
/** An editor whose file does not come the first `times`. */
const late = (times: number) => { let n = 0; const load = vi.fn(async () => { if (n++ < times) throw new TypeError(GONE); return { default: () => <p>The editor</p> }; }); return { load, Editor: onDemand(load) }; };

describe('a part that does not come', () => {
  it('leaves everything around it as it is, and comes at the second try without loading the page again', async () => {
    const { load, Editor } = late(1);
    stage(<><input aria-label="Title" autoFocus /><Part><Editor /></Part></>);
    write(screen.getByLabelText('Title'), 'Typed');
    const message = await screen.findByRole('alert');
    expect(message.textContent).toContain(en['load.missing'] + en['load.missingWhy']);
    expect(document.activeElement).toBe(screen.getByLabelText('Title')); // the message does not take the focus
    await press('Retry');
    await screen.findByText('The editor');
    expect([screen.queryByRole('alert'), (screen.getByLabelText('Title') as HTMLInputElement).value, load.mock.calls.length]).toEqual([null, 'Typed', 2]);
  });

  it('is asked for again when somebody opens it anew or goes to another address, and the pressed button keeps the focus', async () => {
    const { load, Editor } = late(3);
    const Box = () => { const [on, setOn] = useState(true); return <><button onClick={() => setOn(!on)}>Open</button>{on && <Part><Editor /></Part>}</>; };
    stage(<Box />);
    await screen.findByRole('alert');
    act(() => button('Retry').focus());
    await press('Retry');
    await waitFor(() => expect([load.mock.calls.length, document.activeElement?.textContent]).toEqual([2, 'Retry']));
    await press('Open');
    expect(screen.queryByRole('alert')).toBeNull();
    await press('Open');
    await screen.findByRole('alert');
    expect(load).toHaveBeenCalledTimes(3);
    act(() => replaceRoute('#/s/demo/media'));
    await screen.findByText('The editor');
  });

  it('says so in a dialog where it is one', async () => {
    const { Editor } = late(9), close = vi.fn();
    stage(<Part onClose={close}><Editor /></Part>);
    const dialog = await screen.findByRole('dialog', { name: en['load.missing'] });
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Retry')); // Enter, pressed without reading, does no harm
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(close).toHaveBeenCalledTimes(1);
  });

  describe('with styles', () => {
    const link = () => document.head.querySelector('link')!;
    /** A style from the address `href` does not come. Only the getter knows the address: happy-dom would ask for the file. */
    const lacks = (href: string) => {
      vi.spyOn(HTMLLinkElement.prototype, 'href', 'get').mockReturnValue(href);
      document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet' }));
      link().dispatchEvent(new Event('error'));
    };

    it('brings those too that did not come: Vite asks for each of them only once', async () => {
      const { load, Editor } = late(0);
      lacks(location.origin + '/admin/assets/editor.css');
      const first = link();
      stage(<Part><Editor /></Part>);
      await waitFor(() => expect(link()).not.toBe(first));
      const second = link();
      act(() => { second.dispatchEvent(new Event('error')); });
      await screen.findByRole('alert');
      expect(load).not.toHaveBeenCalled(); // it would stand there without its styles
      await press('Retry');
      await waitFor(() => expect(link()).not.toBe(second));
      act(() => { link().dispatchEvent(new Event('load')); });
      await screen.findByText('The editor');
      expect(document.head.querySelectorAll('link').length).toBe(1);
    });

    it('waits for none that an extension of the browser put into the page', async () => {
      lacks('https://fonts.example/a.css');
      const { Editor } = late(0);
      stage(<Part><Editor /></Part>);
      await screen.findByText('The editor');
    });
  });
});

describe('the article editor', () => {
  const type = { id: 'article', name: 'Article', kind: 'article', url: '/blog/{slug}', fields: [{ name: 'body', label: 'Text', type: 'richtext' }] } as unknown as ItemType;
  const article = { id: 'a', type: 'article', locale: 'en', slug: 'a', path: '/blog/a', status: 'draft', title: 'Old title', fields: { body: '<p>Old text</p>' }, translations: [], updatedAt: 'v1' } as unknown as Entry;
  const open = () => stage(<ArticleEditor id="a" />, { types: [type], answers: { 'entries.get': article, 'entries.update': ({ id: _, ...x }: any) => ({ ...article, ...x, fields: { ...article.fields, ...x.fields }, updatedAt: 'v2' }) } });
  const text = () => document.querySelector<HTMLElement & { editor: Editor }>('.ProseMirror')!;
  /** Somebody writes in the title and in the text, and the HTML editor does not come. */
  const typed = async () => {
    now.gone.add('html');
    const s = open();
    write(await screen.findByDisplayValue('Old title'), 'New title');
    await waitFor(() => expect(text()).toBeTruthy());
    act(() => { text().editor.commands.insertContentAt(1, 'New and '); });
    await press('HTML');
    return { ...s, message: await screen.findByRole('alert') };
  };
  /** Whether the browser would ask before the tab closes. */
  const asks = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };

  it('loads the page again only after the question whether what was typed may go, and the browser does not ask a second time', async () => {
    const again = vi.spyOn(location, 'reload').mockImplementation(() => {});
    await typed();
    expect(asks()).toBe(true);
    await press(en['load.again']);
    await screen.findByText(en['common.confirmLeave']);
    await press('Cancel');
    await waitFor(() => expect(screen.queryByText(en['common.confirmLeave'])).toBeNull());
    expect([again.mock.calls.length, asks(), !!screen.getByDisplayValue('New title')]).toEqual([0, true, true]);
    await press(en['load.again']);
    await press('Leave');
    await waitFor(() => expect(again).toHaveBeenCalledTimes(1));
    expect([asks(), asks()]).toEqual([false, true]); // the answer was for this once
    await press(en['load.again']);
    await waitFor(() => expect(again).toHaveBeenCalledTimes(2));
    expect(asks()).toBe(true); // a form that nobody was asked about any more: the browser does it
  });

  it('loads the page again at once when nothing is typed', async () => {
    const again = vi.spyOn(location, 'reload').mockImplementation(() => {});
    now.gone.add('html');
    open();
    await press('HTML');
    expect((await screen.findByRole('alert')).textContent).not.toContain(en['load.unsaved']);
    await press(en['load.again']);
    await waitFor(() => expect(again).toHaveBeenCalledTimes(1));
    expect(asks()).toBe(false);
  });

  // The last one here: a file that came once is there for good, for the tests as in a browser.
  it('keeps what was typed when the HTML does not come: it can be saved, and the text goes on', async () => {
    const { sent, message } = await typed();
    expect(message.textContent).toContain(en['load.unsaved']);
    expect(screen.getByDisplayValue('New title')).toBeTruthy();
    await press('Save');
    await waitFor(() => expect(screen.getByRole('alert').textContent).not.toContain(en['load.unsaved'])); // there is nothing left to save
    expect(sent('entries.update')).toMatchObject([{ id: 'a', title: 'New title', fields: { body: '<p>New and Old text</p>' } }]);
    await press('Text');
    expect(screen.queryByRole('alert')).toBeNull();
    await waitFor(() => expect(text().textContent).toBe('New and Old text'));
    now.gone.clear();
    await press('HTML');
    expect(((await screen.findByLabelText('code')) as HTMLTextAreaElement).value).toBe('<p>New and Old text</p>');
  });
});

describe('the whole admin', () => {
  const ANN = { id: 'per_1', name: 'Ann Miller', email: 'ann@example.com', scopes: ['admin'], site: null, target: 'rose', version: '1' };
  const answers: Record<string, unknown> = {
    '/api/commands': { commands: ['site.get', 'site.list', 'types.list', 'media.list'].map((name) => ({ name, title: '', scope: 'read', write: false })) },
    'auth.whoami': ANN, 'types.list': { types: [] }, 'site.list': { sites: [{ slug: 'rose', name: 'Rose Nails', domains: [] }] },
    'site.get': { slug: 'rose', settings: { name: 'Rose Nails', locales: ['en'], defaultLocale: 'en', timezone: 'UTC' }, domains: ['rose.example'], published: 1 },
  };
  const enter = async (signedIn = true) => {
    vi.stubGlobal('fetch', async (url: string) => Response.json({ ok: true, data: answers[url.replace('/api/cmd/', '')] ?? {} }));
    if (signedIn) document.head.innerHTML = `<meta name="kz-session" content="${'f'.repeat(64)}">`;
    replaceRoute('#/s/rose/media');
    vi.resetModules();
    const { App } = await import('../src/App');
    render(<App />);
  };

  it('stays when a screen cannot be drawn, with the way to another one and the details for whoever helps', async () => {
    now.breaks = 'screen';
    await enter();
    const message = await screen.findByRole('alert');
    expect(message.textContent).toContain(en['load.broken'] + en['load.brokenWhy']);
    expect(message.textContent).toContain('Error: a picture without a name');
    expect([within(message).queryByRole('button', { name: 'Retry' }), !!within(message).getByRole('button', { name: en['load.again'] })]).toEqual([null, true]);
    now.breaks = '';
    fireEvent.click(screen.getAllByRole('link', { name: 'Home' })[0]!);
    await waitFor(() => expect(screen.queryByText(en['load.broken'])).toBeNull());
    fireEvent.click(screen.getAllByRole('link', { name: 'Pictures & files' })[0]!);
    await screen.findByRole('heading', { name: 'All pictures' });
  });

  it('says so in place of an empty page when the frame itself cannot be drawn', async () => {
    now.breaks = 'frame';
    await enter();
    const again = vi.spyOn(location, 'reload').mockImplementation(() => {});
    expect((await screen.findByRole('alert')).textContent).toContain(en['load.broken']);
    await press(en['load.again']);
    await waitFor(() => expect(again).toHaveBeenCalledTimes(1));
  });

  it('says when a language does not come, and speaks it at the second try', async () => {
    now.gone.add('de');
    await enter(false);
    fireEvent.change(await screen.findByLabelText('Interface language'), { target: { value: 'de' } });
    const dialog = await screen.findByRole('dialog', { name: en['load.missing'] });
    now.gone.clear();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
    await screen.findByRole('heading', { name: de['auth.title'] });
    expect([screen.queryByRole('dialog'), localStorage.getItem('kz.lang')]).toEqual([null, 'de']);
  });
});

it('a language that does not come for the line of one day is left for the person to write', async () => {
  now.gone.add('vi');
  stage(<Business />, { settings: { locales: ['en', 'vi'] } });
  await press(en['business.day']);
  const dialog = await screen.findByRole('dialog', { name: en['business.day'] });
  await within(dialog).findByText(/We are closed on/);
  expect(dialog.textContent).toContain('Please write it yourself for: Vietnamese.');
});
