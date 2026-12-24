// The way back from a screen with unsaved text. The browser here is a model: it changes the address first and tells of it with hashchange
// `late` milliseconds after, as real ones do when they are busy, so somebody can press Back again before that.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Tab { location: { hash: string }; history: Pick<History, 'state' | 'go' | 'back' | 'replaceState'>; addresses: string[]; at: number }

/** A tab that opened these addresses one after the other and shows the last one. */
function openTab(addresses: string[], late: number): Tab {
  const steps = addresses.map((hash, step) => ({ hash, state: { step } as unknown }));
  let at = steps.length - 1;
  const arrive = (to: number) => {
    at = to;
    window.dispatchEvent(new Event('popstate'));
    setTimeout(() => window.dispatchEvent(new Event('hashchange')), late);
  };
  const go = (by = 0) => void setTimeout(() => { if (by && steps[at + by]) arrive(at + by); }, 2);
  return {
    location: {
      get hash() { return steps[at]!.hash; },
      set hash(hash) { if (hash === steps[at]!.hash) return; steps.splice(at + 1, Infinity, { hash, state: null }); arrive(at + 1); },
    },
    history: { get state() { return steps[at]!.state; }, go, back: () => go(-1), replaceState(state, _title, to) { steps[at] = { state, hash: to ? String(to) : steps[at]!.hash }; } },
    get addresses() { return steps.map((x) => x.hash); },
    get at() { return at; },
  };
}

const [list, page, section, media] = ['#/s/demo/pages', '#/s/demo/pages/about', '#/s/demo/pages/about/sections/hero', '#/s/demo/media'];

describe.each([0, 1, 5, 40])('Back from unsaved text, when hashchange comes %i ms late', (late) => {
  let tab: Tab;
  /** The open question: true leaves, false stays. */
  let answer: ((ok: boolean) => void) | undefined;
  let asked = 0;
  let router: typeof import('../src/lib/router');
  const wait = (ms = 200) => vi.advanceTimersByTimeAsync(ms);
  const question = async () => { for (let i = 0; i < 100 && !answer; i++) await wait(1); if (!answer) throw new Error(`nothing is asked, at ${tab.location.hash}`); };
  const say = (ok: boolean) => { const a = answer!; answer = undefined; a(ok); };

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    tab = openTab([list, page, section], late);
    vi.stubGlobal('location', tab.location);
    vi.stubGlobal('history', tab.history);
    // A router of its own for each test; those of the tests before no longer hear the browser.
    const add = window.addEventListener.bind(window), heard: [string, EventListener][] = [];
    vi.spyOn(window, 'addEventListener').mockImplementation(((kind: string, f: EventListener, o?: AddEventListenerOptions) => { heard.push([kind, f]); add(kind, f, o); }) as typeof window.addEventListener);
    asked = 0;
    answer = undefined;
    router = await import('../src/lib/router');
    router.setGuard(() => new Promise((r) => { asked++; answer = r; }));
    return () => { for (const [kind, f] of heard) window.removeEventListener(kind, f); };
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('each press asks, also right after Cancel, and the address is that of the screen', async () => {
    for (let i = 1; i <= 5; i++) {
      tab.history.back();
      await question();
      expect([asked, tab.location.hash]).toEqual([i, section]);
      say(false);
    }
    await wait();
    expect([asked, tab.location.hash, tab.addresses]).toEqual([5, section, [list, page, section]]);
  });

  it('Back twice in a row asks once; Leave goes the one step, and Forward leads here again', async () => {
    tab.history.back();
    tab.history.back();
    await question();
    await wait();
    expect([asked, tab.location.hash]).toEqual([1, section]);
    say(true);
    await wait();
    expect([tab.location.hash, tab.addresses]).toEqual([page, [list, page, section]]);
    tab.history.go(1);
    await wait();
    expect([asked, tab.location.hash]).toEqual([1, section]);
  });

  it('Back while the question is open changes nothing', async () => {
    router.go(media);
    await question();
    tab.history.back();
    await wait();
    expect([asked, tab.location.hash]).toEqual([1, section]);
    say(true);
    await wait();
    expect([tab.location.hash, tab.at]).toEqual([media, 3]);
  });

  it('after a new address that was not opened, Back asks and goes the way from before', async () => {
    router.go(media);
    await question();
    say(false);
    tab.history.back();
    await question();
    say(true);
    await wait();
    expect([asked, tab.location.hash]).toEqual([2, page]);
  });
});
