// The switch of the preview between the draft with everything and the page as visitors will get it.
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Preview } from '../src/ui/Preview';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows the draft first, and what visitors get while "As a visitor" is on', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ ok: true, data: { site: 'demo', url: '/', expiresIn: 7200 } }));
  (window as any).happyDOM.settings.disableIframePageLoading = true;
  vi.stubGlobal('ResizeObserver', class { observe() { /* no layout here */ } disconnect() { /* no layout here */ } });
  render(<Preview site="demo" path="/prices" version={3} />);
  const frame = () => document.querySelector('iframe')!;
  // Scripts of the site run in it, away from the access key in this window: never allow-same-origin.
  expect(frame().getAttribute('sandbox')).toBe('allow-scripts');
  const shown = () => [frame().getAttribute('src'), screen.getByRole('link', { name: 'Open the preview in a new tab' }).getAttribute('href')];
  const plain = '/_kz/preview/prices?site=demo&v=3', visitor = '/_kz/preview/prices?site=demo&as=visitor&v=3';
  await waitFor(() => expect(shown()).toEqual([plain, plain]));
  const before = frame();
  const button = screen.getByRole('button', { name: 'As a visitor' });
  expect(button.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(button);
  expect(button.getAttribute('aria-pressed')).toBe('true');
  expect(shown()).toEqual([visitor, visitor]);
  expect(frame()).not.toBe(before); // a new frame: the Back button of the browser does not step through the two
  expect(frame().style.width).toMatch(/^(1440|390)px$/);
  fireEvent.click(button);
  expect(shown()).toEqual([plain, plain]);
});
