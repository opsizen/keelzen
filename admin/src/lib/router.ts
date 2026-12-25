// Hash router: #/sites, #/s/<site>/<screen>/<arg>/<arg2>?q=… — the server only serves index.html and hashed assets.
// Any other hash, like the #main of a link inside the page, is no screen and leaves the open one as it is.
// A screen with unsaved text sets a guard; the address then changes only after the person agreed to leave.
// Each step in the history of the tab carries its number, so a new step, which has none yet, can be told from Back and Forward, and the way
// back to the open screen leaves no second copy of it behind.
import { useEffect, useState, useSyncExternalStore } from 'react';

export interface Route { parts: string[]; query: URLSearchParams }

const isScreen = (hash: string) => hash === '' || hash.startsWith('#/');

/** A part of an address; one that is broken, like "100%", stays as it is and leads to "Not found". */
const decoded = (part: string) => { try { return decodeURIComponent(part); } catch { return part; } };

export function parseHash(hash: string): Route {
  const raw = isScreen(hash) ? hash.slice(2) : '';
  const [path, qs] = raw.split('?');
  return { parts: (path ?? '').split('/').filter(Boolean).map(decoded), query: new URLSearchParams(qs ?? '') };
}

export const href = (...parts: (string | number | undefined | null)[]) => '#/' + parts.filter((p) => p !== undefined && p !== null && p !== '').map((p) => encodeURIComponent(String(p))).join('/');
export const siteHref = (site: string, ...parts: (string | number | undefined | null)[]) => href('s', site, ...parts);
export const go = (to: string) => { if (location.hash !== to) location.hash = to; };

/** `keeps`: the text stays when this address opens, for example another part of the same page; then nobody has to be asked. */
interface Guard { ask: () => Promise<boolean>; keeps?: (to: string) => boolean }
/** One for each form with unsaved text that is open; the last one lies on top, like a dialog over a page. */
let guards: Guard[] = [];
/** Who shows whether something is not saved (useHasUnsaved). */
const watching = new Set<() => void>();
const guard = (now: Guard[]) => { guards = now; for (const f of watching) f(); };
let asking = false;
let shown = location.hash;
const numberOf = (): number | undefined => (history.state as { step?: number } | null)?.step;
/** The number of the screen that is shown. */
let step = numberOf() ?? 0;
const number = (n: number, to?: string) => { step = n; history.replaceState({ step }, '', to); };
number(step);
const listeners = new Set<() => void>();
const show = (hash: string) => { shown = hash; for (const f of listeners) f(); };

/** Ask before the address changes. Returns the function that removes the guard. */
export function setGuard(ask: Guard['ask'], keeps?: Guard['keeps']): () => void {
  const g = { ask, keeps };
  guard([...guards, g]);
  return () => guard(guards.filter((x) => x !== g));
}

/** Whether a form with unsaved text is open. */
export const hasUnsaved = () => guards.length > 0;
const watch = (f: () => void) => { watching.add(f); return () => { watching.delete(f); }; };
/** The same for what is drawn: it changes with the first letter, and again once everything is saved. */
export const useHasUnsaved = () => useSyncExternalStore(watch, hasUnsaved);

/** True when nothing is unsaved, or the person agreed to lose it. */
export async function mayLeave(): Promise<boolean> {
  const top = guards.at(-1);
  if (!top) return true;
  if (asking) return false;
  asking = true;
  try {
    const ok = await top.ask();
    if (ok) guard([]);
    return ok;
  } finally { asking = false; }
}

/** The person has just agreed to lose what is not saved: the forms do not let the browser ask the same once more. */
let agreed = false;
// Here, before any form: Chromium calls the listeners of this event in the order in which they came, also one with `capture`.
window.addEventListener('beforeunload', (e) => { if (agreed) e.stopImmediatePropagation(); agreed = false; });

/** Loads the whole page again, once the person agreed to lose what is not saved. */
export async function reload(): Promise<void> {
  const asks = hasUnsaved();
  if (!(await mayLeave())) return;
  agreed = asks;
  location.reload();
}

/** Where somebody wanted to go from a screen with unsaved text, until the address is that of the screen again and the question can come. */
let wish: { to: string; had: number | undefined } | undefined;

// popstate, not hashchange: it comes with each change of the address, before the next one can happen. hashchange comes later; when somebody
// presses Back again meanwhile, two of them read the same address, and one step is taken back twice or not at all.
window.addEventListener('popstate', () => {
  const to = location.hash;
  if (to === shown) {
    step = numberOf() ?? step;
    // Only now: when a question is answered while the address is still on its way back, the browser drops the next press on Back.
    if (wish) void leaveFor(wish);
    wish = undefined;
    return;
  }
  // Under another address the number of the shown screen counts as none: going 0 steps would load the page anew, and the text would be gone.
  const had = numberOf() === step ? undefined : numberOf();
  if (isScreen(to) && guards.every((g) => g.keeps?.(to))) {
    number(had ?? step + 1);
    wish = undefined;
    // Another screen starts at its top. Back and Forward go to where the browser remembers it.
    if (had === undefined && to.split('?')[0] !== shown.split('?')[0]) window.scrollTo({ top: 0, behavior: 'instant' });
    return show(to);
  }
  if (isScreen(to)) wish ??= { to, had };
  history.go(step - (had ?? step + 1));
});

async function leaveFor({ to, had }: NonNullable<typeof wish>) {
  if (!(await mayLeave())) return;
  if (had === undefined) go(to); else history.go(had - step);
}

/** Open another screen after the work of this one is stored: there is nothing left to ask. */
export function goSaved(to: string) {
  guard([]);
  go(to);
}

/** Change the address without a step in the history and without asking: the same work under its new address. */
export function replaceRoute(to: string) {
  number(step, to);
  show(to);
}

export function useRoute(): Route {
  const [r, setR] = useState(() => parseHash(shown));
  useEffect(() => {
    const on = () => setR(parseHash(shown));
    on(); // the address may have changed before this effect ran
    listeners.add(on);
    return () => { listeners.delete(on); };
  }, []);
  return r;
}
