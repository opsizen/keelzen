// Taking changes back, the same for the panel of changes and the dialog of the history. What is on the screen can be a minute old: when somebody
// saved one of these records since, the server does nothing, and the fresh state comes with who that was. When more would change with it, like another
// page that uses what goes away, the server does nothing either, and the person decides.
import { useEffect, useState } from 'react';
import { ApiError, type OpResult } from '../lib/api';
import { partOf, saves, settingsIn, type Rec } from '../lib/details';
import { useLiveMaybe } from '../lib/live';
import type { Change, Revision } from '../lib/log';
import { partKey } from '../lib/own';
import type { Remarked } from '../lib/refused';
import { useSession, useSite } from '../lib/session';
import { elsewhere, keyOf, unknown, usedIn, type Named, type UsedBy } from '../lib/usage';
import { useT } from '../i18n';
import { useAction, useConfirm, useRemarks, useToast } from './kit';
import { usePieceName } from './Pieces';

/** The answer of revisions.revert: the revision that put the first record back, those of the others that went with it, and what else changed along. */
export interface Reverted extends Remarked { revision?: number; with?: { revision: number }[]; along?: { revision: number; change: string }[] }
/**
 * The command that takes something back, the `change` that a list shows for it and the page `here` where the person sees it, the records that it must
 * find as they were shown, the revisions that it takes back or what it changes in the settings, and what the person knows to change with it. `took`
 * comes after it when it changed something. `again`: it puts back what was taken back.
 */
export interface Step { change?: Change; here?: string; command: readonly [string, Rec]; records: string[]; undoes: number[]; patches: Rec[]; uses: UsedBy[]; took: (answer: Reverted) => void; again?: boolean }
/** Those that concern a part of the settings, like the languages. */
export const usesIn = (uses: UsedBy[], patch: Rec): UsedBy[] => uses.filter((x) => settingsIn(patch).includes(keyOf(x.gone)));
/** So many go to the server at once. */
const AT_ONCE = 50;

/**
 * Puts the records of these revisions back, all or none; a page leaves the sections alone that are changes of their own. Or the settings of a patch.
 * `revisions`: what is known, to name the records.
 */
export const stepBack = (revisions: Revision[], change: Change | undefined, ids: number[], patch: Rec | undefined, force: boolean, took: Step['took']): Step => {
  const [id, ...more] = ids, about = { change, here: change?.on, uses: [], took };
  return patch ? { ...about, command: saves(patch), records: settingsIn(patch), undoes: [], patches: [patch] }
    : { ...about, command: ['revisions.revert', { id, force, keepSections: true, ...(more.length ? { with: more } : {}) }], records: revisions.filter((r) => ids.includes(r.id)).map((r) => `${r.entity}:${r.entityId}`), undoes: ids, patches: [] };
};

/** The names of a few, and how many others there are. */
export const few = (t: ReturnType<typeof useT>, names: string[]): string[] => { const all = [...new Set(names)]; return [...all.slice(0, 8), ...(all.length > 8 ? [t('media.others', { n: all.length - 8 })] : [])]; };
/** A record that the server names, in words. */
export function useNamed(): (x: Named) => string {
  const nameOf = usePieceName();
  return (x) => nameOf({ key: keyOf(x), act: 'changed', area: x.entity === 'settings' ? partOf(x.id) : x.entity === 'entry' ? undefined : x.entity, title: x.title, called: x.entity === 'type' || x.entity === 'component' ? partKey(x.title) : undefined });
}
const SAYS = { gone: 'undo.used', hidden: 'undo.hides', back: 'undo.comesToo' };
/** Says what else changes with an undo, and where: something goes away, is hidden or comes back; of a language, what is written in it. */
export function useUsedText(): (change: Change | undefined, uses: UsedBy[]) => string {
  const t = useT();
  const nameOf = usePieceName(), place = useNamed();
  // With a page goes its section, with a blog its list: each has a sentence of its own.
  const same = (x: UsedBy) => `${keyOf(x.gone)} ${x.as}`;
  return (c, uses) => [...new Set(uses.map(same))].map((one) => {
    const mine = uses.filter((x) => same(x) === one), { gone, as = 'gone' } = mine[0]!, key = keyOf(gone), where = few(t, mine.map(place));
    return key === 'settings:locales' ? t('undo.language', { where }) : t(SAYS[as], { name: gone.entity === 'section' ? gone.title ?? t('kind.section') : key === c?.key ? nameOf(c) : place(gone), where });
  }).join(' ');
}

/**
 * Sends one command for each step, and reads the state of the site again; `renew` reads what else the screen shows. The server does none of it when
 * somebody saved one of the records after `revision`, the last one that was shown, or when another version than `live` is live. Answers 'late' then,
 * 'kept' when somebody decided to leave it, and 'same' when that changed nothing: this is said here, so that nobody hears that something
 * was undone. `inWay`: the texts for who was in the way: somebody, the same person in another window, or unknown.
 */
export function useTakeBack(renew: () => unknown, inWay: [somebody: string, you: string, unknown: string]): (steps: Step[], shown: { revision: number; live?: number | null }) => Promise<'done' | 'same' | 'kept' | 'late' | undefined> {
  const t = useT();
  const { me } = useSession();
  const site = useSite();
  const live = useLiveMaybe();
  const run = useAction();
  const toast = useToast();
  const remarks = useRemarks();
  const confirm = useConfirm();
  const usedText = useUsedText();
  /** What was in the way: the revision with this id, or a new live version. */
  const [late, setLate] = useState<{ id?: number }>();
  // The fresh list knows who it was.
  useEffect(() => {
    if (!late) return;
    const who = late.id ? live?.revisions.find((r) => r.id === late.id)?.who : live?.live?.who;
    toast(t(inWay[!who ? 2 : who.id && who.id === me.id ? 1 : 0], { who: who?.name ?? '' }), 'bad');
  }, [late]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Whether to go on although this changes with it. */
  const ask = (steps: Step[], uses: UsedBy[]) => {
    const stepOf = (x: UsedBy) => steps.find((s) => s.records.includes(keyOf(x.gone)));
    const said = [undefined, ...steps].flatMap((s) => { const mine = elsewhere(uses.filter((x) => stepOf(x) === s), s?.here); return mine.length ? [usedText(s?.change, mine)] : []; });
    return !said.length || confirm(said.join(' '), { danger: true, ok: t(steps[0]!.again ? 'panel.again' : 'undo.anyway') });
  };
  const send = async (steps: Step[], shown: { revision: number; live?: number | null }): Promise<'done' | 'same' | 'kept'> => {
    let { revision } = shown, uses = steps.flatMap((x) => x.uses), wrote = false;
    for (let rest = steps; rest.length;) {
      const now = rest.slice(0, AT_ONCE), ops = now.map(({ command: [cmd, input] }) => ({ cmd, input }));
      const ifUnchanged = { revision, live: shown.live, records: [...new Set(rest.flatMap((x) => x.records))], undoes: rest.flatMap((x) => x.undoes), patches: rest.flatMap((x) => x.patches), uses };
      const answer = await site.call<{ results: OpResult[] }>('batch', { ifUnchanged, ops: [...ops, { cmd: 'revisions.list', input: { limit: 1 } }] }).catch(usedIn);
      if (Array.isArray(answer)) {
        if (!(await ask(rest, unknown(answer, uses)))) return 'kept';
        uses = [...uses, ...answer];
        continue;
      }
      for (const [i, r] of answer.results.entries()) {
        if (!r.ok) throw new ApiError(r.error);
        const step = now[i];
        // Read in the same go: whoever saves after it stops the next ones.
        if (!step) revision = r.data.revisions[0]?.id ?? revision;
        else if (step.patches.length || r.data.revision) { wrote = true; step.took(r.data); remarks(r.data); }
      }
      rest = rest.slice(AT_ONCE);
    }
    if (!wrote) toast(t(steps[0]!.again ? 'undo.back' : 'undo.none'), 'info');
    return wrote ? 'done' : 'same';
  };
  return async (steps, shown) => {
    const end = await run(() => send(steps, shown).catch((e) => { if (e instanceof ApiError && e.code === 'changed_since') return e; throw e; }), '');
    await Promise.all([live?.reload(), renew()]);
    if (!(end instanceof ApiError)) return end;
    setLate({ id: (end.data as { newer: { id: number }[] }).newer.at(-1)?.id });
    return 'late';
  };
}
