// What every text editor of the admin does: warn before unsaved text is lost, save with Ctrl+S, and never save over somebody else's
// version unasked.
import { useEffect, useRef } from 'react';
import type { Entry } from '../screens/shared';
import { useT } from '../i18n';
import { useConfirm } from '../ui/kit';
import { ApiError } from './api';
import { setGuard } from './router';

interface Saving<Now, Saved> {
  /** The version that the person knows. */
  known: string | undefined;
  /** Error of the server when another version is stored. */
  changed: string;
  write: (known: string | undefined) => Promise<Saved>;
  read: () => Promise<Now>;
  versionOf: (now: Now) => string | undefined;
  mayOverwrite: (now: Now) => boolean | Promise<boolean>;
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
      if (!(await mayOverwrite(now))) return null;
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

/** While `dirty`: ask before another screen opens, and let the browser ask before the tab closes. */
export function useUnsaved(dirty: boolean) {
  const t = useT();
  const confirm = useConfirm();
  useEffect(() => {
    if (!dirty) return;
    const off = setGuard(() => confirm(t('common.confirmLeave'), { danger: true, ok: t('common.leave') }));
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => { off(); window.removeEventListener('beforeunload', warn); };
  }, [dirty, confirm, t]);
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
