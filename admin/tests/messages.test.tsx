// The messages of the program: when an error goes, and where they stand on a phone.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { api, ApiError } from '../src/lib/api';
import { makeSession, SessionCtx, SiteProvider, useSite } from '../src/lib/session';
import { Modal, ToastProvider, useAction, useRefusal, useToast } from '../src/ui/kit';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const said = () => [...document.querySelectorAll('.toast')].map((x) => x.textContent);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('an error', () => {
  /** A site whose server refuses until `good`. */
  function open(what: (o: { site: ReturnType<typeof useSite>; toast: ReturnType<typeof useToast>; refusal: ReturnType<typeof useRefusal>; run: ReturnType<typeof useAction> }) => Record<string, () => unknown>) {
    const server = { good: false };
    vi.spyOn(api, 'call').mockImplementation(async (cmd: string, input: any) => {
      if (cmd === 'site.get') return { slug: 'demo', settings: { name: 'Demo', locales: ['en'], defaultLocale: 'en', timezone: 'UTC' }, domains: [], published: 1 } as any;
      if (cmd === 'entries.update' && !server.good) throw new ApiError({ code: 'crash', message: `Refused ${input.id}` });
      return { types: [] } as any;
    });
    const Screen = () => {
      const o = { site: useSite(), toast: useToast(), refusal: useRefusal(), run: useAction() };
      return <>{Object.entries(what(o)).map(([name, fn]) => <button key={name} onClick={() => void fn()}>{name}</button>)}</>;
    };
    const session = makeSession({ id: 't', name: 'n', scopes: ['content'], site: null }, [{ name: 'entries.update', title: '', scope: 'content', write: true }], () => {});
    render(<ToastProvider><SessionCtx.Provider value={session}><SiteProvider slug="demo"><Screen /></SiteProvider></SessionCtx.Provider></ToastProvider>);
    return server;
  }

  it('goes when the corrected value is saved, also by a screen that then says nothing', async () => {
    const server = open(({ site, toast, run }) => ({ Wrong: () => toast('Enter a number.', 'bad'), Save: () => run(() => site.call('entries.update', { id: 'a' }), '') }));
    press('Wrong');
    expect(said()).toEqual(['Enter a number.']);
    server.good = true;
    press('Save');
    await waitFor(() => expect(said()).toEqual([]), { timeout: 4000 }); // by itself it goes after nine seconds
  });
  it('goes when somebody tried again, whatever came of it', () => {
    open(({ toast }) => ({ Wrong: () => toast('Enter a number.', 'bad'), Other: () => toast('Fill in the name.', 'bad'), Good: () => toast('Saved') }));
    press('Wrong'); press('Other');
    expect(said()).toEqual(['Fill in the name.']);
    press('Good'); press('Good');
    expect(said()).toEqual(['Saved']);
    press('Wrong');
    expect(said()).toEqual(['Saved', 'Enter a number.']); // what went well goes by itself
  });
  it('stays beside the others of the same go: two of three files were refused', async () => {
    const server = open(({ site, refusal, toast }) => ({ Upload: async () => {
      for (const id of ['a', 'b', 'c']) { server.good = id === 'c'; try { await site.call('entries.update', { id }); } catch (e) { refusal(e, `No ${id}`); } }
      toast('1 uploaded');
    } }));
    press('Upload');
    await waitFor(() => expect(said().map((x) => x!.replace(/Show details.*|Details.*/s, ''))).toEqual([expect.stringContaining('No a'), expect.stringContaining('No b'), '1 uploaded']));
  });
});

describe('where they stand at 390 px', () => {
  /** Puts things where a phone has them: from the top and as high as this. The messages stand on their `bottom`. */
  function phone(places: Record<string, [number, number]>, height = 844) {
    vi.stubGlobal('visualViewport', Object.assign(new EventTarget(), { offsetTop: 0, height }));
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const box = (top: number, h: number) => ({ top, bottom: top + h, height: h, left: 14, right: 376, width: 362, x: 14, y: top }) as DOMRect;
      if (this.matches('.toasts')) { const bottom = 844 - parseFloat((this as HTMLElement).style.bottom || '0'); return box(bottom - 68, 68); }
      const at = Object.entries(places).find(([of]) => this.matches(of));
      return at ? box(...at[1]) : box(0, 0);
    });
  }
  const floor = () => 844 - parseFloat(document.querySelector<HTMLElement>('.toasts')!.style.bottom || '0');
  const Say = () => { const toast = useToast(); return <button onClick={() => toast('Saved')}>Say</button>; };
  afterEach(() => vi.unstubAllGlobals());

  it('above the bar at the foot, and above what is not saved yet', async () => {
    phone({ '.dock': [718, 126], '.saver': [640, 64] });
    const page = (saver: boolean) => <ToastProvider><Say />{saver && <div className="saver" />}<div className="dock" /></ToastProvider>;
    const view = render(page(true));
    press('Say');
    expect(floor()).toBe(628);
    act(() => view.rerender(page(false)));
    await waitFor(() => expect(floor()).toBe(706));
  });
  it('in a panel above its button, and above the keyboard when that is open', () => {
    phone({ '.panel-h': [68, 88], '.panel-f': [723, 121] });
    const Panel = () => <Modal title="Three changes" onClose={() => {}}><div className="panel-f" /><Say /></Modal>;
    render(<ToastProvider><Panel /></ToastProvider>);
    press('Say');
    expect([!!document.querySelector('dialog .toast'), floor()]).toEqual([true, 711]);
    Object.assign(window.visualViewport!, { height: 500 });
    act(() => { window.visualViewport!.dispatchEvent(new Event('resize')); });
    expect(floor()).toBe(488);
  });
  it('above a small dialog, when they would lie over its head', () => {
    phone({ '.modal-h': [320, 60], '.modal-f': [420, 70] }, 500);
    render(<ToastProvider><Modal title="Delete?" onClose={() => {}} footer={<button>OK</button>}><Say /></Modal></ToastProvider>);
    press('Say');
    expect(floor()).toBe(308);
  });
});
