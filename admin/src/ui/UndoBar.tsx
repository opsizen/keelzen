// Commands that a person can take back at once, and those that take something away. Before something goes, the question names everything that loses
// it, as the server knows it in that moment. Then "Deleted" stands with the way back at the lower edge, until the next change.
import { useEffect, useState, type ReactNode } from 'react';
import { ApiError, type OpResult } from '../lib/api';
import type { Rec } from '../lib/details';
import type { Revision } from '../lib/log';
import { onWrite, useSession, useSite } from '../lib/session';
import { keyOf, usedIn, usersOf } from '../lib/usage';
import { useT } from '../i18n';
import { Btn, useAction, useConfirm, useToast } from './kit';
import { few, stepBack, useNamed, useTakeBack } from './useTakeBack';

export type Command = readonly [name: string, input: Rec];
/**
 * What a command takes away: the records, like "section:offer", and what the person calls them. `ask`: the question when nothing else loses them;
 * without it nobody is asked then. `also`: the question that names the places. `here`: the place where the person sees it go, which is not named.
 */
export interface Going { goes: string[]; name: string; ask?: string; also?: (places: string[]) => string; here?: string; ok?: string }
/** `wrote`: the revisions of the command, the newest first. Empty: it changed nothing, or more than the server lists at once. */
interface Done<T> { data: T; wrote: Revision[] }
const MOST = 200;

/** Carries out a command and knows what it wrote. Undefined: it was refused, or somebody decided to leave it. */
export function useCommand(): <T = unknown>(command: Command, going?: Going) => Promise<Done<T> | undefined> {
  const t = useT();
  const { call } = useSite();
  const run = useAction();
  const confirm = useConfirm();
  const named = useNamed();
  const agreed = ({ name, ask, ok, also = (places) => t('common.confirmDeleteUsed', { name, places }) }: Going, places: string[]) => {
    const text = places.length ? also(places) : ask;
    return !text || confirm(text, { danger: true, ok: ok ?? t('common.delete') });
  };
  return ([cmd, input], going) => run(async () => {
    for (let uses = going ? await usersOf(call, going.goes) : []; ;) {
      if (going && !(await agreed(going, few(t, uses.filter((x) => keyOf(x) !== going.here).map(named))))) return undefined;
      const answer = await call<{ results: OpResult[] }>('batch', {
        ...(going && { ifUnchanged: { revision: 0, records: [], goes: going.goes, uses } }),
        ops: [{ cmd: 'revisions.list', input: { limit: 1 } }, { cmd, input }, { cmd: 'revisions.list', input: { limit: MOST } }],
      }).catch(usedIn);
      // Something came to use it while the question was open.
      if (Array.isArray(answer)) { uses = answer; continue; }
      const [before, data, after] = answer.results.map((r) => { if (!r.ok) throw new ApiError(r.error); return r.data; });
      const wrote = (after.revisions as Revision[]).filter((r) => r.id > (before.revisions[0]?.id ?? 0));
      return { data, wrote: wrote.length < MOST ? wrote : [] };
    }
  }, '');
}

/**
 * `command` as above; `done` says at the lower edge what was done. `after` runs when it was taken back, or when somebody was in the way. `here`: the
 * page that is on the screen, like "page:home".
 */
export function useUndoBar(after: () => unknown, here?: string): { command: <T = unknown>(command: Command, done: string, going?: Going) => Promise<Done<T> | undefined>; bar: ReactNode } {
  const t = useT();
  const s = useSession();
  const send = useCommand();
  const toast = useToast();
  const takeBack = useTakeBack(after, ['undo.meanwhile', 'undo.meanwhile.you', 'undo.meanwhile.old']);
  const [last, setLast] = useState<{ text: string; wrote: Revision[] }>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!last) return;
    const gone = () => setLast(undefined);
    const timer = setTimeout(gone, 30_000);
    const off = onWrite(gone);
    return () => { clearTimeout(timer); off(); };
  }, [last]);
  const undo = async (wrote: Revision[]) => {
    setBusy(true);
    const step = stepBack(wrote, undefined, wrote.map((r) => r.id), undefined, false, () => toast(t('panel.undone')));
    const end = await takeBack([{ ...step, here }], { revision: wrote[0]!.id });
    setBusy(false);
    if (end !== 'kept') setLast(undefined);
  };
  return {
    command: async <T,>(command: Command, done: string, going?: Going) => {
      const r = await send<T>(command, going);
      if (r) setLast({ text: done, wrote: r.wrote });
      return r;
    },
    bar: last && <div className="saver" role="status"><span className="grow">{last.text}</span>{last.wrote.length > 0 && s.can('revisions.revert') && <Btn kind="pri" icon="undo" busy={busy} onClick={() => void undo(last.wrote)}>{t('publish.undo')}</Btn>}</div>,
  };
}
