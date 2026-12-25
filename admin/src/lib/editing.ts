// What every text editor of the admin does: warn before unsaved text is lost, save with Ctrl+S, and never save over somebody else's
// version unasked.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isPlainObject } from '../../../src/core/util';
import { actorName, clashes, mergeTyped, same, type Entry } from '../screens/shared';
import { useT } from '../i18n';
import { useConfirm } from '../ui/kit';
import { ApiError } from './api';
import { useSiteFmt } from './fmt';
import { focused, inPlace } from './focus';
import type { Remarked } from './refused';
import { setGuard } from './router';
import { useSite, type SiteInfo } from './session';

interface Saving<Now, Saved> {
  /** The version that the person knows. */
  known: string | undefined;
  /** Error of the server when another version is stored. */
  changed: string;
  write: (known: string | undefined) => Promise<Saved>;
  read: () => Promise<Now>;
  versionOf: (now: Now) => string | undefined;
  mayOverwrite: (now: Now, refused: ApiError) => boolean | Promise<boolean>;
}

/**
 * Save, but only over the version that was read. The server compares in the same step as it writes. When somebody saved since,
 * `mayOverwrite` gets what is stored now and decides; false: nothing is saved, null comes back.
 */
export async function saveOver<Now, Saved>({ known, changed, write, read, versionOf, mayOverwrite }: Saving<Now, Saved>): Promise<Saved | null> {
  for (;;) {
    try {
      return await write(known);
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== changed) throw e;
      const now = await read();
      if (!(await mayOverwrite(now, e))) return null;
      known = versionOf(now);
    }
  }
}

/** Save changes of an entry over the version with the updatedAt `known`. */
export function updateEntry(call: <T>(name: string, input: Record<string, unknown>) => Promise<T>, id: string, known: string | undefined, input: Record<string, unknown>, mayOverwrite: (now: Entry) => Promise<boolean>): Promise<Entry | null> {
  return saveOver<Entry, Entry>({
    known, changed: 'entry_changed', mayOverwrite, versionOf: (now) => now.updatedAt,
    write: (ifUpdatedAt) => call('entries.update', { id, ifUpdatedAt, ...input }),
    read: () => call('entries.get', { id }),
  });
}

type Patch = Record<string, unknown>;
export interface SettingsInput { patch: Patch; ifVersion?: string }
export interface SettingsSaved extends Remarked { version?: string }
/** What differs from the patch `was`, down to one language of a text; what was no such thing goes as a whole. */
function changing(patch: Patch, was: Patch): Patch {
  const out: Patch = {};
  for (const [k, v] of Object.entries(patch)) {
    const old = was[k], parts = isPlainObject(v) && isPlainObject(old) ? changing(v, old) : undefined;
    if (parts ? Object.keys(parts).length : !same(v, old)) out[k] = parts ?? v;
  }
  return out;
}

/**
 * A form of the site settings: `formOf` reads it out of them, and `patchOf` is all that site.update would get for a form. A save sends only what differs
 * from what the form is based on, so that nobody puts back what somebody else saved, whether this screen has read that by now or not. When somebody
 * saved another text for the same field since, it says who and asks. `save` answers null when the person chose not to, and undefined when there was
 * nothing to save. `send`: sends the command, for a screen that has something to add to it or to ask before; `also`: it has something to add, whether
 * the form changed or not.
 */
export function useSettingsForm<T extends object>(formOf: (info: SiteInfo) => T, patchOf: (form: T, info: SiteInfo) => Patch) {
  const t = useT();
  const site = useSite();
  const fmt = useSiteFmt();
  const confirm = useConfirm();
  const info = site.info!;
  const { form, base, set, dirty, clash, saved } = useTyped(formOf(info));
  // It stays the older version when somebody changed the same field, so that saving asks.
  const read = useRef(info.version), known = useRef(info.version);
  if (info.version !== read.current) {
    read.current = info.version;
    if (!clash) known.current = info.version;
  }
  const save = async (send = (input: SettingsInput): Promise<SettingsSaved | null> => site.call('site.update', { ...input }), also = false): Promise<SettingsSaved | null | undefined> => {
    let [mine, was, now, meets] = [form, base, info, clash];
    const patch = () => changing(patchOf(mine, now), patchOf(was, now));
    if (!also && !Object.keys(patch()).length) { saved(form); return undefined; }
    /** Shows what they changed in the other fields. */
    const show = () => { if (now !== info) site.reload(); };
    const r = await saveOver<SiteInfo, SettingsSaved | null>({
      known: known.current, changed: 'settings_changed', versionOf: (x) => x.version,
      read: () => site.call('site.get'),
      write: (ifVersion) => send({ patch: patch(), ifVersion }),
      mayOverwrite: async (fresh, e) => {
        // What was typed goes into what is stored now, beside what they changed. Nobody has to decide anything where they left the same fields alone.
        const there = formOf(fresh), { by, at } = (e.data ?? {}) as { by?: string; at?: string }, asks = meets || clashes(mine, was, there);
        [mine, was, now, meets] = [mergeTyped(mine, was, there), there, fresh, false];
        return !asks || confirm(by && at ? t('settings.confirmOverwrite', { who: actorName(by), when: fmt.date(at) }) : t('settings.confirmOverwriteSome'), { danger: true, ok: t('common.overwrite') });
      },
    }).catch((e) => { show(); throw e; });
    if (r) { known.current = r.version; saved(form); } else show();
    return r;
  };
  return { form, base, set, dirty, save, drop: () => set(base) };
}

/**
 * While `dirty`: ask before another screen opens, and let the browser ask before the tab closes. For a way out that is not an address,
 * like closing a dialog, the returned function asks; true: nothing is unsaved, or the person agreed to lose it. `keeps`: addresses of the same
 * form, where the text stays and nobody has to be asked.
 */
export function useUnsaved(dirty: boolean, keeps?: (to: string) => boolean): () => Promise<boolean> {
  const t = useT();
  const confirm = useConfirm();
  const ask = useCallback(() => confirm(t('common.confirmLeave'), { danger: true, ok: t('common.leave') }), [confirm, t]);
  const stays = useRef(keeps);
  stays.current = keeps;
  // In the same step as the screen: once it says that everything is saved, nothing asks any more, also on a slow computer. And React runs it
  // again for somebody who agreed to leave and goes back before the next screen has loaded: the hidden form comes back with its text.
  useLayoutEffect(() => {
    if (!dirty) return;
    const off = setGuard(() => ask(), (to) => !!stays.current?.(to)); // a function of its own for each form
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => { off(); window.removeEventListener('beforeunload', warn); };
  }, [dirty, ask]);
  return async () => !dirty || ask();
}

/**
 * The form of a record. `stored` is the form of what the server has; when that changes, because the record was saved or read again,
 * the form follows, except in the fields that the person changed.
 */
export function useTyped<T extends object>(stored: T) {
  const [now, setNow] = useState({ stored, base: stored, form: stored, clash: false });
  let { form, base, clash } = now;
  if (!same(stored, now.stored)) {
    clash ||= clashes(form, base, stored);
    form = mergeTyped(form, base, stored);
    base = stored;
    setNow({ stored, base, form, clash });
  }
  return {
    form,
    /** What the form is based on: the last reading, or what was saved since. */
    base,
    /** Something in the form is not saved. */
    dirty: !same(form, base),
    /** Somebody else changed a field that the person changed too, and the form still holds the text of the person. */
    clash,
    set: (patch: Partial<T>) => setNow((x) => ({ ...x, form: { ...x.form, ...patch } })),
    /** The server took `sent`, and has it as `kept`; what was typed since is still unsaved. */
    saved: (sent: T, kept = sent) => setNow((x) => ({ ...x, base: kept, form: mergeTyped(x.form, sent, kept), clash: false })),
  };
}

/**
 * What happens to the cursor of the editor in `box` when its `text` gets the focus. Returns how to stop it.
 * - A dialog closes, or somebody comes with Tab: the cursor is back in the same step. The editors themselves wait a moment for it,
 *   and a key pressed until then is lost.
 * - A press of the mouse or a finger: that sets a cursor of its own, and the page stays where it is. WebKit would scroll to the old
 *   cursor first, which stays in the text while a button, a field or another screen has the focus, and the rest of the movement
 *   would mark other text. So the text has the focus before the editor hears of the press.
 */
export function returnCursor(box: HTMLElement, text: HTMLElement, focus: () => void): () => void {
  let pressed = false;
  const stop = new AbortController();
  const on = (event: string, fn: (e: Event) => void) => box.addEventListener(event, fn, { capture: true, signal: stop.signal });
  on('pointerdown', () => { pressed = true; });
  // Not at pointerdown: with a finger that is also the beginning of scrolling.
  on('mousedown', (e) => { if (text.contains(e.target as Node) && focused() !== text) inPlace(text, () => text.focus({ preventScroll: true })); });
  on('blur', () => { pressed = false; });
  on('focus', () => { if (!pressed) focus(); });
  return () => stop.abort();
}

export function useSaveKey(save: () => void) {
  const ref = useRef(save);
  ref.current = save;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); ref.current(); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
}

/** The value once nobody changed it for a moment: for what is read from the server while somebody types. */
export function useSettled<T>(value: T, ms = 400): T {
  const [settled, set] = useState(value);
  useEffect(() => { const timer = setTimeout(() => set(value), ms); return () => clearTimeout(timer); }, [value, ms]);
  return settled;
}
