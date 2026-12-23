// Hash router: #/sites, #/s/<site>/<screen>/<arg>/<arg2>?q=… — the server only serves index.html and hashed assets.
// A screen with unsaved text sets a guard; the address then changes only after the person agreed to leave.
import { useEffect, useState } from 'react';

export interface Route { parts: string[]; query: URLSearchParams }

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  return { parts: (path ?? '').split('/').filter(Boolean).map((p) => decodeURIComponent(p)), query: new URLSearchParams(qs ?? '') };
}

export const href = (...parts: (string | number | undefined | null)[]) => '#/' + parts.filter((p) => p !== undefined && p !== null && p !== '').map((p) => encodeURIComponent(String(p))).join('/');
export const siteHref = (site: string, ...parts: (string | number | undefined | null)[]) => href('s', site, ...parts);
export const go = (to: string) => { if (location.hash !== to) location.hash = to; };

type Guard = () => Promise<boolean>;
let guard: Guard | null = null;
let asking = false;
let shown = location.hash;
const listeners = new Set<() => void>();
const show = (hash: string) => { shown = hash; for (const f of listeners) f(); };

/** Ask `g` before the address changes. Returns the function that removes the guard. */
export function setGuard(g: Guard): () => void {
  guard = g;
  return () => { if (guard === g) guard = null; };
}

/** True when nothing is unsaved, or the person agreed to lose it. */
export async function mayLeave(): Promise<boolean> {
  if (!guard) return true;
  if (asking) return false;
  asking = true;
  try {
    const ok = await guard();
    if (ok) guard = null;
    return ok;
  } finally { asking = false; }
}

window.addEventListener('hashchange', () => {
  const to = location.hash;
  if (to === shown) return;
  if (!guard) return show(to);
  history.replaceState(null, '', shown || location.pathname);
  void mayLeave().then((ok) => { if (ok) go(to); });
});

/** Change the address without a step in the history and without asking: the same work under its new address. */
export function replaceRoute(to: string) {
  history.replaceState(null, '', to);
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
