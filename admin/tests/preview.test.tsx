// The preview of an article beside its editor: the switch between what is typed and the page as visitors will get it, and what stands there while
// the answers come late, refuse what is half typed, or do not come at all.
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { ApiError } from '../src/lib/api';
import { useStillPage } from '../src/ui/LivePage';
import { Preview } from '../src/ui/Preview';
import { press, stage } from './stage';

const WAITS = 'The preview waits: something is still empty or not complete.', OFFLINE = 'No connection to your website. The preview updates by itself once the connection is back.';
const refusal = () => new ApiError({ code: 'invalid_input', message: 'no' }, 400), silence = () => new ApiError({ code: 'network', message: 'no' }, 0);
const page = (text: string) => ({ html: `<html lang="en"><body>${text}</body></html>` });

beforeEach(() => {
  vi.stubGlobal('fetch', async () => Response.json({ ok: true, data: { site: 'demo', url: '/', expiresIn: 7200 } }));
  vi.stubGlobal('ResizeObserver', class { observe() { /* no layout here */ } disconnect() { /* no layout here */ } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('shows the draft with what is typed first, and what visitors get while "As a visitor" is on; back from there the page still stands', async () => {
  const { sent } = stage(<Preview site="demo" path="/prices" version={3} typed={{ id: 'a', title: '' }} />, { answers: { 'preview.render': (input: any) => { if ('title' in input.entry) throw refusal(); return page('Prices'); } } });
  const frame = () => document.querySelector('iframe')!, says = () => document.querySelector('.pv-says')?.textContent;
  const link = () => screen.getByRole('link', { name: 'Open the preview in a new tab' }).getAttribute('href');
  // The first thing typed cannot be shown: the page comes as it is saved.
  await screen.findByText(WAITS);
  expect(sent('preview.render').map((x) => x.entry)).toEqual([{ id: 'a', title: '' }, { id: 'a' }]);
  expect([frame().getAttribute('src'), link()]).toEqual([null, '/_kz/preview/prices?site=demo&v=3']);
  const before = frame(), button = screen.getByRole('button', { name: 'As a visitor' });
  expect(button.getAttribute('aria-pressed')).toBe('false');
  await press('As a visitor');
  expect(button.getAttribute('aria-pressed')).toBe('true');
  const visitor = '/_kz/preview/prices?site=demo&as=visitor&v=3';
  await waitFor(() => expect([frame().getAttribute('src'), link()]).toEqual([visitor, visitor]));
  // Scripts of the site run in it, away from the access key in this window: never allow-same-origin.
  expect(frame().getAttribute('sandbox')).toBe('allow-scripts');
  expect(frame()).not.toBe(before); // a new frame: the Back button of the browser does not step through the two
  expect(frame().style.width).toMatch(/^(1440|390)px$/);
  expect(says()).toBe('Your changes show here after you save');
  await press('As a visitor');
  // At once: nothing is asked again.
  expect([says(), frame().getAttribute('sandbox'), screen.queryByRole('alert')]).toEqual([WAITS, 'allow-same-origin', null]);
  expect(sent('preview.render').length).toBe(2);
});

it('opened without a connection, it says so instead of an error, and everything comes by itself when the connection is back', async () => {
  let there = false;
  vi.stubGlobal('fetch', async () => { if (!there) throw new TypeError('no line'); return Response.json({ ok: true, data: { site: 'demo', url: '/', expiresIn: 7200 } }); });
  stage(<Preview site="late" path="/prices" version={3} typed={{ id: 'a', title: 'New' }} />, { answers: { 'preview.render': () => { if (!there) throw silence(); return page('Prices'); } } });
  const frame = () => document.querySelector('iframe')!, says = () => document.querySelector('.pv-says')?.textContent;
  await screen.findByText(OFFLINE);
  await press('As a visitor');
  expect([says(), frame().getAttribute('src'), screen.queryByRole('alert')]).toEqual([OFFLINE, 'about:blank', null]);
  const before = frame();
  there = true;
  await act(async () => { window.dispatchEvent(new Event('online')); });
  await waitFor(() => expect([says(), frame().getAttribute('src')]).toEqual(['Your changes show here after you save', '/_kz/preview/prices?site=late&as=visitor&v=3']));
  expect(frame()).not.toBe(before); // the browser had put its own page into that one
  const same = frame();
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(frame()).not.toBe(same); // also when nothing was asked while the connection was away
  await press('As a visitor');
  expect([says(), frame().getAttribute('sandbox'), screen.queryByRole('alert')]).toEqual([undefined, 'allow-same-origin', null]);
});

describe('the page with what is typed', () => {
  /** Each question waits for its answer; `now` is what stands there. */
  function ask() {
    const answers: ((x: { html: string } | ApiError) => Promise<void>)[] = [];
    let now: ReturnType<typeof useStillPage>, type: (typed: object) => void;
    function Probe() {
      const [typed, set] = useState<object>({});
      type = set;
      now = useStillPage('/blog/a', 0, undefined, { id: 'a', ...typed });
      return null;
    }
    const { sent } = stage(<Probe />, { answers: { 'preview.render': () => new Promise((yes, no) => { answers.push((x) => act(async () => { if (x instanceof ApiError) no(x); else yes(x); })); }) } });
    return { answers, type: (title: string) => act(async () => type({ title })), shows: () => [now.data?.body.textContent, now.waits, now.error], asked: () => sent('preview.render').map((x) => x.entry.title) };
  }

  it('shows each answer that is newer than what is there, however late it comes, and never an older one', async () => {
    const { answers, type, shows } = ask();
    await type('One');
    await type('Two');
    expect(shows()).toEqual([undefined, undefined, undefined]);
    await answers[1]!(page('One'));
    expect(shows()).toEqual(['One', undefined, undefined]);
    await answers[0]!(page('Saved'));
    expect(shows()).toEqual(['One', undefined, undefined]);
    await answers[2]!(page('Two'));
    expect(shows()).toEqual(['Two', undefined, undefined]);
  });

  it('keeps the page while something is half typed, also when the page itself comes after that was refused', async () => {
    const { answers, type, shows, asked } = ask();
    await type('');
    await answers[1]!(refusal());
    expect(shows()).toEqual([undefined, undefined, undefined]); // no red box: the page is on its way
    await answers[0]!(page('Saved'));
    expect(shows()).toEqual(['Saved', undefined, undefined]);
    expect(asked()).toEqual([undefined, '', undefined]);
    await answers[2]!(page('Saved'));
    expect(shows()).toEqual(['Saved', WAITS, undefined]);
    await type('Whole');
    await type('Whole again');
    await answers[3]!(page('Whole'));
    expect(shows()).toEqual(['Whole', undefined, undefined]);
  });

  it('names a lost connection, and catches up when the browser or a look now and then finds it again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { answers, type, shows, asked } = ask();
    await answers[0]!(silence());
    expect(shows()).toEqual([undefined, OFFLINE, undefined]);
    await act(async () => vi.advanceTimersByTime(5000));
    await answers[1]!(page('Saved'));
    await type('Typed without a connection');
    await answers[2]!(new ApiError({ code: 'error', message: 'HTTP 502' }, 502));
    expect(shows()).toEqual(['Saved', OFFLINE, undefined]);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await answers[3]!(page('Typed without a connection'));
    expect(shows()).toEqual(['Typed without a connection', undefined, undefined]);
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(asked()).toEqual([undefined, undefined, 'Typed without a connection', 'Typed without a connection']);
  });
});
