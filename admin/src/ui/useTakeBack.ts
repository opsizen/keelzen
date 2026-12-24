// Taking changes back, the same for the panel of changes and the dialog of the history. What is on the screen can be a minute old: when somebody
// saved one of these records since, the server does nothing, and the fresh state comes with who that was. When something that goes away is used
// elsewhere by now, the server does nothing either, and the person decides.
import { useEffect, useState } from 'react';
import { ApiError, type OpResult } from '../lib/api';
import { partOf, saves, settingsIn, type Rec } from '../lib/details';
import { useLive } from '../lib/live';
import type { Change, Revision } from '../lib/log';
import { partKey } from '../lib/own';
import type { Remarked } from '../lib/refused';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { useAction, useConfirm, useToast } from './kit';
import { usePieceName } from './Pieces';

/** The answer of revisions.revert: the revision that put the first record back, those of the others that went with it, and what else changed along. */
export interface Reverted extends Remarked { revision?: number; with?: { revision: number }[]; along?: { revision: number; change: string }[] }
interface Named { entity: string; id: string; title?: string }
/** What stays without something that goes away, as the server names it. */
export interface UsedBy extends Named { gone: Named }
/**
 * The command that takes `change` back, the records that it must find as they were shown, the revisions that it takes back or what it changes in the
 * settings, what the person knows to lose something with it, and what comes after it.
 */
export interface Step { change: Change; command: readonly [string, Rec]; records: string[]; undoes: number[]; patches: Rec[]; uses: UsedBy[]; took: (answer: Reverted) => void }
const keyOf = (x: Named) => `${x.entity}:${x.id}`;
/** Without those that are among `known`. */
export const unknown = (uses: UsedBy[], known: UsedBy[]): UsedBy[] => uses.filter((x) => !known.some((y) => keyOf(x) === keyOf(y) && keyOf(x.gone) === keyOf(y.gone)));
/** Those that concern a part of the settings, like the languages. */
export const usesIn = (uses: UsedBy[], patch: Rec): UsedBy[] => uses.filter((x) => settingsIn(patch).includes(keyOf(x.gone)));
/** So many go to the server at once. */
const AT_ONCE = 50;

/**
 * Puts the records of these revisions back, all or none; a page leaves the sections alone that are changes of their own. Or the settings of a patch.
 * `revisions`: what is known, to name the records.
 */
export const stepBack = (revisions: Revision[], change: Change, ids: number[], patch: Rec | undefined, force: boolean, took: Step['took']): Step => {
  const [id, ...more] = ids, about = { change, uses: [], took };
  return patch ? { ...about, command: saves(patch), records: settingsIn(patch), undoes: [], patches: [patch] }
    : { ...about, command: ['revisions.revert', { id, force, keepSections: true, ...(more.length ? { with: more } : {}) }], records: revisions.filter((r) => ids.includes(r.id)).map((r) => `${r.entity}:${r.entityId}`), undoes: ids, patches: [] };
};

/** The names of a few, and how many others there are. */
export const few = (t: ReturnType<typeof useT>, names: string[]): string[] => { const all = [...new Set(names)]; return [...all.slice(0, 8), ...(all.length > 8 ? [t('media.others', { n: all.length - 8 })] : [])]; };
/** Says that what goes away with an undo is used elsewhere by now, and where; of a language, what is written in it. */
export function useUsedText(): (change: Change, uses: UsedBy[]) => string {
  const t = useT();
  const nameOf = usePieceName();
  const place = (x: Named) => nameOf({ key: keyOf(x), act: 'changed', area: x.entity === 'settings' ? partOf(x.id) : x.entity === 'entry' ? undefined : x.entity, title: x.title, called: x.entity === 'type' || x.entity === 'component' ? partKey(x.title) : undefined });
  // With a page goes its section, with a blog its list: each has a sentence of its own.
  return (c, uses) => [...new Set(uses.map((x) => keyOf(x.gone)))].map((key) => {
    const mine = uses.filter((x) => keyOf(x.gone) === key), { gone } = mine[0]!, where = few(t, mine.map(place));
    return key === 'settings:locales' ? t('undo.language', { where }) : t('undo.used', { name: gone.entity === 'section' ? gone.title ?? t('kind.section') : key === c.key ? nameOf(c) : place(gone), where });
  }).join(' ');
}

/**
 * Sends one command for each step, and reads the state of the site again; `renew` reads what else the screen shows. The server does none of it when
 * somebody saved one of the records after `revision`, the last one that was shown, or when another version than `live` is live. Answers 'late' then,
 * and 'kept' when somebody decided to leave it. `inWay`: the texts for who was in the way: somebody, the same person in another window, or unknown.
 */
export function useTakeBack(renew: () => unknown, inWay: [somebody: string, you: string, unknown: string]): (steps: Step[], shown: { revision: number; live?: number | null }) => Promise<'done' | 'kept' | 'late' | undefined> {
  const t = useT();
  const { me } = useSession();
  const site = useSite();
  const live = useLive();
  const run = useAction();
  const toast = useToast();
  const confirm = useConfirm();
  const usedText = useUsedText();
  /** What was in the way: the revision with this id, or a new live version. */
  const [late, setLate] = useState<{ id?: number }>();
  // The fresh list knows who it was.
  useEffect(() => {
    if (!late) return;
    const who = late.id ? live.revisions.find((r) => r.id === late.id)?.who : live.live?.who;
    toast(t(inWay[!who ? 2 : who.id && who.id === me.id ? 1 : 0], { who: who?.name ?? '' }), 'bad');
  }, [late]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Whether to go on without these places having it any more. */
  const ask = (steps: Step[], uses: UsedBy[]) => {
    const of = (x: UsedBy) => steps.find((s) => s.records.includes(keyOf(x.gone))) ?? steps[0]!;
    return confirm(steps.flatMap((s) => { const mine = uses.filter((x) => of(x) === s); return mine.length ? [usedText(s.change, mine)] : []; }).join(' '), { danger: true, ok: t('undo.anyway') });
  };
  const send = async (steps: Step[], shown: { revision: number; live?: number | null }): Promise<'done' | 'kept'> => {
    let { revision } = shown, uses = steps.flatMap((x) => x.uses);
    for (let rest = steps; rest.length;) {
      const now = rest.slice(0, AT_ONCE), ops = now.map(({ command: [cmd, input] }) => ({ cmd, input }));
      const ifUnchanged = { revision, live: shown.live, records: [...new Set(rest.flatMap((x) => x.records))], undoes: rest.flatMap((x) => x.undoes), patches: rest.flatMap((x) => x.patches), uses };
      const answer = await site.call<{ results: OpResult[] }>('batch', { ifUnchanged, ops: [...ops, { cmd: 'revisions.list', input: { limit: 1 } }] }).catch((e) => { if (e instanceof ApiError && e.code === 'used_elsewhere') return (e.data as { uses: UsedBy[] }).uses; throw e; });
      if (Array.isArray(answer)) {
        if (!(await ask(rest, unknown(answer, uses)))) return 'kept';
        uses = [...uses, ...answer];
        continue;
      }
      for (const [i, r] of answer.results.entries()) {
        if (!r.ok) throw new ApiError(r.error);
        // Read in the same go: whoever saves after it stops the next ones.
        if (i < now.length) now[i]!.took(r.data); else revision = r.data.revisions[0]?.id ?? revision;
      }
      rest = rest.slice(AT_ONCE);
    }
    return 'done';
  };
  return async (steps, shown) => {
    const end = await run(() => send(steps, shown).catch((e) => { if (e instanceof ApiError && e.code === 'changed_since') return e; throw e; }), '');
    await Promise.all([live.reload(), renew()]);
    if (!(end instanceof ApiError)) return end;
    setLate({ id: (end.data as { newer: { id: number }[] }).newer.at(-1)?.id });
    return 'late';
  };
}
