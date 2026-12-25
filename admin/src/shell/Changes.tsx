// The panel of changes: what is not live yet, by the one who changed it, with old and new values; take one back, or publish exactly this list.
// What was taken back stays in its place, so that nothing moves under the finger, and can be put back there; when somebody changed it again since, it
// says so instead. The screen behind reads it again.
// The list can be a minute old: when somebody saved the same thing since, nothing is taken back, and the fresh list comes with who that was.
import { useEffect, useMemo, useState } from 'react';
import { liveUrl } from '../lib/address';
import { afterUndo } from '../lib/afterUndo';
import { ApiError } from '../lib/api';
import { useSettled } from '../lib/editing';
import { useSiteFmt } from '../lib/fmt';
import { same, type Rec } from '../lib/details';
import { useLive } from '../lib/live';
import { isAbout, stories, type Change } from '../lib/log';
import { useSession, useSite } from '../lib/session';
import { hasUnsaved, parseHash, siteHref } from '../lib/router';
import { useT } from '../i18n';
import { Notes, useNotes } from '../ui/Issues';
import { Btn, ErrorBox, Icon, useConfirm } from '../ui/kit';
import { Drawing, SidePanel, useSaid } from '../ui/parts';
import { Pieces, Story, useMayUndo } from '../ui/Pieces';
import { stepBack, useTakeBack, type Step } from '../ui/useTakeBack';

/** Until the screen behind has read everything again it is empty; its height stays meanwhile, so that it does not jump to its top. */
function holdPlace() {
  const main = document.getElementById('main');
  if (!main) return;
  main.style.minHeight = `${main.offsetHeight}px`;
  setTimeout(() => { main.style.minHeight = ''; }, 3000);
}
const byTime = (a: Change, b: Change) => (b.at ?? '').localeCompare(a.at ?? '');

export function ChangesPanel({ onClose }: { onClose: () => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const confirm = useConfirm();
  const said = useSaid();
  const may = useMayUndo();
  const live = useLive();
  const takeBack = useTakeBack((wrote) => { holdPlace(); return site.renew(wrote); }, ['panel.meanwhile', 'panel.meanwhile.you', 'panel.meanwhile.old']);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  /** What the list was when something was refused because of it: what came since is marked. */
  const [was, setWas] = useState<Map<string, string | undefined>>();
  /** A publish was refused because of it. */
  const [again, setAgain] = useState(false);
  const [error, setError] = useState<unknown>();
  /** What was taken back here, with the revisions that did it; none for a part of the settings, which goes back by its values. */
  const [gone, setGone] = useState<{ change: Change; by: number[] }[]>([]);
  const goneOf = (c: Change) => gone.find((x) => x.change.key === c.key && x.change.at === c.at);
  const { pending } = live;
  /** Before the first publish visitors see nothing at all: no old version, and nothing that a change could go back to. */
  const never = pending?.live === null;
  const stops = useNotes(live.errors);
  /** Nobody publishes by what the check found before the last change. The button says that it waits, unless that is over at once. */
  const slow = useSettled(live.checking) && live.checking;
  /** What visitors would meet on every page, though it stops no publish: links in the settings that lead nowhere, and a main address that is not the website's. */
  const minds = useNotes(useMemo(() => live.warnings.filter((x) => x.code === 'broken_link' || x.code === 'domain_not_mapped'), [live.warnings]));
  const changes = live.changes.filter((c) => !goneOf(c));
  const n = changes.length;
  /** What was taken back and is not back by now, and whether that has become impossible: of the settings, when the same part has other values again. */
  const kept = gone.map((x) => {
    const { change: c } = x, now = c.again && changes.find((y) => y.key === c.key);
    return { ...x, how: !c.again ? afterUndo(x.by, live.revisions) : !now ? 'undone' : same(now.again, c.again) ? 'back' : 'later' };
  }).filter((x) => x.how !== 'back');
  // What somebody just made ready to go live stands on top, with the others of the same person after it.
  const first = live.panel && live.panel.first;
  // What came back can have changes of its own that are not live, and what was taken back can be changed anew: both lines stand there.
  const shown = [...changes, ...kept.map((x) => x.change)].sort(byTime);
  const told = stories(first ? shown.sort((a, b) => Number(isAbout(b, first)) - Number(isAbout(a, first))) : shown);
  const seen = () => new Map(changes.map((c) => [c.key, c.at]));
  const publish = async () => {
    if (!pending) return;
    setBusy(true); setError(undefined); setAgain(false);
    try { await site.call('publish', { message: note ?? '', review: pending.review }); setDone(true); } catch (e) {
      // Somebody saved something after this list was made: nothing went live, and the fresh list comes.
      if (e instanceof ApiError && e.code === 'draft_changed') { setWas(seen()); setAgain(true); } else setError(e);
      void live.reload();
    } finally { setBusy(false); }
  };
  /** Whether the screen behind goes away with this, and what is typed there: its list is no more, or its language. `act`: what goes with it now. */
  const closes = (c: Change, act: Change['act'], patch?: Rec) => {
    if (patch?.locales) return !patch.locales.includes(site.locale);
    const [, , screen, list] = parseHash(location.hash).parts;
    const open = (site.types ?? []).filter((x) => (screen === 'items' ? x.id === list : screen === 'blog' && x.kind === 'article'));
    return c.act === act && open.some((x) => isAbout(c, `type:${x.id}`));
  };
  // A second tap waits for the first: the list under the finger is read again before anything can be taken back.
  const work = async (closing: boolean, steps: Step[]) => {
    if (busy || (closing && hasUnsaved() && !(await confirm(t('common.confirmLeave'), { danger: true, ok: t('common.leave') })))) return;
    setBusy(true); setWas(undefined); setAgain(false);
    const end = await takeBack(steps, { revision: live.revisions[0]?.id ?? 0, live: pending?.live });
    if (end === 'late') setWas(seen());
    setBusy(false);
    return end;
  };
  // One after the other, the newest first, so that nothing is taken away while another change still needs it. Sections come last: a page that went
  // before them still lists them, and has them again when it is put back. The languages of the website come first: what is written goes along with them.
  // But where only what is written got another one, that goes back after everything that came later.
  const undo = (...all: Change[]) => {
    const turn = (c: Change) => (c.whole ? 2 : c.key === 'settings:languages' ? -1 : Number(c.area === 'section')), list = all.filter((c) => may(c) && !goneOf(c)).sort((a, b) => turn(a) - turn(b));
    return work(list.some((c) => closes(c, 'added', c.patch)), list.map((c) => stepBack(live.revisions, c, c.undo ?? [], c.patch, !c.whole, (r) => {
      // What came back along with it, like a section that somebody else had deleted, goes with it again.
      const by = !r.revision ? [] : [r.revision, ...[...(r.with ?? []), ...(r.along ?? []).filter((x) => x.change === 'create')].map((x) => x.revision)];
      setGone((x) => [...x.filter((y) => y.change.key !== c.key || kept.some((z) => z.change === y.change)), { change: c, by }]);
    })));
  };
  const putBack = async (c: Change) => {
    const end = await work(closes(c, 'removed', c.again), [{ ...stepBack(live.revisions, c, goneOf(c)!.by, c.again, false, () => undefined), again: true }]);
    // Only now that the list has it again, so that no line goes and comes.
    if (end === 'done' || end === 'same') setGone((x) => x.filter((y) => y.change !== c));
  };
  const undone = (c: Change) => { const x = kept.find((y) => y.change === c); return x && (x.how === 'later' ? t('refused.later') : () => void putBack(c)); };
  const since = (c: Change) => !!was && !goneOf(c) && (!was.has(c.key) || was.get(c.key) !== c.at);
  const url = liveUrl(site.info, live.viewed);
  if (done || (!n && live.live && !kept.length)) {
    return (
      <SidePanel title={t(done ? 'panel.doneTitle' : 'state.live')} sub={live.live && said('panel.last', live.live.who, { when: fmt.relative(live.live.createdAt) })} onClose={onClose}>
        <div className="nothing"><Drawing of="calm" /><p>{t(done ? 'panel.done' : 'panel.calm')}</p><div className="row wrap"><a className="btn pri" href={url} target="_blank" rel="noopener"><Icon name="ext" size={17} />{t('shell.view')}</a><a className="btn" href={siteHref(site.slug, 'history')} onClick={onClose}>{t('panel.earlier')}</a></div></div>
      </SidePanel>
    );
  }
  return (
    <SidePanel title={n ? t('panel.title', { n }) : t(never ? 'state.never' : 'state.live')} sub={t(never ? 'panel.never' : n ? 'panel.sub' : 'panel.calm')} onClose={onClose} footer={!n && !never ? undefined : s.can('publish') ? (
      <>
        {note === null ? <button type="button" className="link" onClick={() => setNote('')}><Icon name="plus" size={15} />{t('panel.note')}</button> : <input className="inp" autoFocus maxLength={300} aria-label={t('panel.note')} placeholder={t('panel.notePh')} value={note} onChange={(e) => setNote(e.target.value)} />}
        <Btn kind="live" busy={busy || live.checking} disabled={!live.unchecked && live.errors.length > 0} onClick={publish}>{t(slow ? 'panel.checking' : 'panel.publish', { n })}</Btn>
      </>
    ) : <p className="hint">{t('panel.ask')}</p>}>
      {live.unchecked ? <ErrorBox error={live.unchecked} onRetry={() => void live.reload()} /> : null}
      {!live.unchecked && stops.length > 0 && <div className="note bad"><Icon name="warn" /><div className="grow"><b>{t('panel.stops', { n: stops.length })}</b><Notes of={stops} onGo={onClose} /></div></div>}
      {!live.unchecked && minds.length > 0 && <div className="note warn"><Icon name="warn" /><div className="grow"><b>{t('panel.minds')}</b><Notes of={minds} onGo={onClose} /></div></div>}
      {again && <div className="note warn" role="alert"><Icon name="info" /><span>{t('publish.again')}</span></div>}
      {error ? <ErrorBox error={error} /> : null}
      {told.map((story) => (
        <Story key={story.who?.id ?? story.who?.name ?? ''} who={story.who} at={story.at && fmt.relative(story.at)} more={story.changes.length > 1 && story.changes.every(may) && !story.changes.every(goneOf) && <button type="button" className="link" disabled={busy} onClick={() => void undo(...story.changes)}>{t('panel.undoAll')}</button>}>
          <Pieces of={story.changes} undo={(c) => void undo(c)} undoText={never ? undefined : t('panel.undo')} fresh={since} undone={undone} busy={busy} />
        </Story>
      ))}
    </SidePanel>
  );
}
