// What somebody did in a screen since it opened, one step after the other, to go back and forth in it.
import { useCallback, useEffect, useRef, useState } from 'react';

interface Steps<T> { past: T[]; now: T; next: T[]; last?: string }

/** `set(value, 'colour:ink')`: what follows under the same name, like the letters of a word, is one step with it. */
export function useSteps<T>(first: T) {
  const [s, setS] = useState<Steps<T>>({ past: [], now: first, next: [] });
  const set = useCallback((to: T | ((now: T) => T), name?: string) => setS((x) => {
    const now = typeof to === 'function' ? (to as (now: T) => T)(x.now) : to;
    return now === x.now ? x : { past: name && name === x.last ? x.past : [...x.past.slice(-99), x.now], now, next: [], last: name };
  }), []);
  const undo = useCallback(() => setS((x) => (x.past.length ? { past: x.past.slice(0, -1), now: x.past.at(-1)!, next: [x.now, ...x.next] } : x)), []);
  const redo = useCallback(() => setS((x) => (x.next.length ? { past: [...x.past, x.now], now: x.next[0]!, next: x.next.slice(1) } : x)), []);
  /** A new beginning: what is stored now. */
  const start = useCallback((now: T) => setS({ past: [], now, next: [] }), []);
  const keys = useRef({ undo, redo });
  useEffect(() => {
    // In a text field the keys belong to the text.
    const on = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement;
      if (!(e.ctrlKey || e.metaKey) || e.altKey || !/^[zy]$/i.test(e.key) || (at.closest?.('textarea,[contenteditable],input:not([type=color],[type=range],[type=radio],[type=checkbox])'))) return;
      e.preventDefault();
      if (e.key.toLowerCase() === 'y' || e.shiftKey) keys.current.redo(); else keys.current.undo();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  return { now: s.now, set, undo, redo, start, canUndo: s.past.length > 0, canRedo: s.next.length > 0 };
}
