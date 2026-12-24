// Taking changes back, the same for the panel of changes and the dialog of the history. What is on the screen can be a minute old: when somebody
// saved one of these records since, the server does nothing, and the fresh state comes with who that was.
import { useEffect, useState } from 'react';
import { ApiError, type OpResult } from '../lib/api';
import { saves, settingsIn, type Rec } from '../lib/details';
import { useLive } from '../lib/live';
import type { Revision } from '../lib/log';
import type { Remarked } from '../lib/refused';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { useAction, useToast } from './kit';

/** The answer of revisions.revert: the revision that put the first record back, those of the others that went with it, and what else changed along. */
export interface Reverted extends Remarked { revision?: number; with?: { revision: number }[]; along?: { revision: number; change: string }[] }
/** One command, the records that it must find as they were shown, and what comes after it. */
export interface Step { command: readonly [string, Rec]; records: string[]; took: (answer: Reverted) => void }
/** So many go to the server at once. */
const AT_ONCE = 50;

/**
 * Puts the records of these revisions back, all or none; a page leaves the sections alone that are changes of their own. Or the settings of a patch.
 * `revisions`: what is known, to name the records.
 */
export const stepBack = (revisions: Revision[], [id, ...more]: number[], patch: Rec | undefined, force: boolean, took: Step['took']): Step => (patch ? { command: saves(patch), records: settingsIn(patch), took }
  : { command: ['revisions.revert', { id, force, keepSections: true, ...(more.length ? { with: more } : {}) }], records: revisions.filter((r) => r.id === id || more.includes(r.id)).map((r) => `${r.entity}:${r.entityId}`), took });

/**
 * Sends one command for each step, and reads the state of the site again; `renew` reads what else the screen shows. The server does none of it when
 * somebody saved one of the records after `revision`, the last one that was shown, or when another version than `live` is live. Answers 'late' then.
 */
export function useTakeBack(renew: () => unknown): (steps: Step[], shown: { revision: number; live?: number | null }) => Promise<'done' | 'late' | undefined> {
  const t = useT();
  const { me } = useSession();
  const site = useSite();
  const live = useLive();
  const run = useAction();
  const toast = useToast();
  /** What was in the way: the revision with this id, or a new live version. */
  const [late, setLate] = useState<{ id?: number }>();
  // The fresh list knows who it was.
  useEffect(() => {
    if (!late) return;
    const who = late.id ? live.revisions.find((r) => r.id === late.id)?.who : live.live?.who;
    toast(t(!who ? 'panel.meanwhile.old' : who.id && who.id === me.id ? 'panel.meanwhile.you' : 'panel.meanwhile', { who: who?.name ?? '' }), 'bad');
  }, [late]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = async (steps: Step[], shown: { revision: number; live?: number | null }) => {
    let { revision } = shown;
    for (let rest = steps; rest.length; rest = rest.slice(AT_ONCE)) {
      const now = rest.slice(0, AT_ONCE), ops = now.map(({ command: [cmd, input] }) => ({ cmd, input }));
      const ifUnchanged = { revision, live: shown.live, records: [...new Set(rest.flatMap((x) => x.records))] };
      const { results } = await site.call<{ results: OpResult[] }>('batch', { ifUnchanged, ops: [...ops, { cmd: 'revisions.list', input: { limit: 1 } }] });
      for (const [i, r] of results.entries()) {
        if (!r.ok) throw new ApiError(r.error);
        // Read in the same go: whoever saves after it stops the next ones.
        if (i < now.length) now[i]!.took(r.data); else revision = r.data.revisions[0]?.id ?? revision;
      }
    }
  };
  return async (steps, shown) => {
    const end = await run(() => send(steps, shown).then(() => 'done' as const, (e) => { if (e instanceof ApiError && e.code === 'changed_since') return e; throw e; }), '');
    await Promise.all([live.reload(), renew()]);
    if (!(end instanceof ApiError)) return end;
    setLate({ id: (end.data as { newer: { id: number }[] }).newer.at(-1)?.id });
    return 'late';
  };
}
