// Names and links that only a screen reader or the keyboard meets: the button that closes, "Skip to content", the pattern of a field.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../src/App';
import en from '../src/i18n/en.json';
import viTexts from '../src/i18n/vi.json';
import { saveLang } from '../src/i18n';
import { tokenStore } from '../src/lib/api';
import { parseHash, replaceRoute } from '../src/lib/router';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); tokenStore.clear(); localStorage.clear(); replaceRoute('#/'); });

/** The admin of somebody who may do everything, on the screen Sites. */
async function open(texts: Record<string, string>) {
  vi.stubGlobal('fetch', async (url: string) => Response.json(url === '/api/commands'
    ? { commands: ['site.list', 'site.create'].map((name) => ({ name, title: '', scope: 'admin', write: false })) }
    : url.endsWith('whoami') ? { ok: true, data: { id: 't', name: 'admin', scopes: ['admin'], site: null } }
      : url.endsWith('site.create') ? { ok: true, data: { slug: 'shop' } } : { ok: true, data: { sites: [] } }));
  tokenStore.set('kz_x', false);
  render(<App />);
  return (await screen.findAllByRole('button', { name: texts['sites.new'] }))[0]!;
}

describe.each([['en', en, 'Close'], ['vi', viTexts, 'Đóng']] as const)('in the language %s', (lang, texts, close) => {
  beforeEach(() => saveLang(lang));

  it('the button that closes a dialog or a message says so', async () => {
    fireEvent.click(await open(texts));
    const dialog = await screen.findByRole('dialog');
    const names = () => [...document.querySelectorAll('.modal-h .icon-btn, .toast .icon-btn')].map((x) => x.getAttribute('aria-label'));
    expect(names()).toEqual([close]);
    fireEvent.change(dialog.querySelector('input')!, { target: { value: 'Shop' } });
    fireEvent.submit(dialog.querySelector('form')!);
    // What the server refuses is said inside the dialog (create.test.tsx); the message comes when the site is there and the dialog is gone.
    await waitFor(() => expect(document.querySelector('.toast')).not.toBe(null));
    await waitFor(() => expect(document.querySelector('dialog')).toBe(null));
    expect(names()).toEqual([close]);
  });
});

describe('Skip to content', () => {
  it('goes to the content and leaves the address alone', async () => {
    await open(en);
    location.hash = '#/sites';
    const link = screen.getByRole('link', { name: 'Skip to content' });
    expect(fireEvent.click(link)).toBe(false); // the browser does not follow it
    expect(document.activeElement).toBe(document.querySelector('main'));
    expect(location.hash).toBe('#/sites');
  });

  it('an address inside the page is no screen, and the open one stays', async () => {
    expect(parseHash('#main').parts).toEqual([]);
    expect(parseHash('#/sites').parts).toEqual(['sites']);
    await open(en);
    location.hash = '#/sites';
    await waitFor(() => expect(location.hash).toBe('#/sites'));
    await act(async () => { location.hash = '#main'; await new Promise((r) => setTimeout(r, 50)); });
    await waitFor(() => expect(location.hash).toBe('#/sites'));
  });
});

it('the browser can read the pattern of the field Site id', async () => {
  fireEvent.click(await open(en));
  const pattern = (await screen.findByLabelText(/^Site id/)).getAttribute('pattern')!;
  expect(new RegExp(`^(?:${pattern})$`, 'v').test('my-shop-2')).toBe(true);
  expect(new RegExp(`^(?:${pattern})$`, 'v').test('My shop')).toBe(false);
});
