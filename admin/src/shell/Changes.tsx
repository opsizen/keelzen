// The panel of changes: what is not live yet, by the one who changed it, with old and new values; take one back, or publish exactly this list.
// What was taken back stays in its place, so that nothing moves under the finger, and can be put back there. The screen behind reads it again.
// The list can be a minute old: when somebody saved the same thing since, nothing is taken back, and the fresh list comes with who that was.
import { useEffect, useMemo, useState } from 'react';
import { liveUrl } from '../lib/address';
import { ApiError } from '../lib/api';
import { useSiteFmt } from '../lib/fmt';
import type { Rec } from '../lib/details';
import { useLive } from '../lib/live';
import { isAbout, stories, type Change } from '../lib/log';
import { useSession, useSite } from '../lib/session';
import { hasUnsaved, parseHash, siteHref } from '../lib/router';
import { useT } from '../i18n';
import { Notes, useNotes } from '../ui/Issues';
import { Btn, ErrorBox, Icon, useConfirm, useToast } from '../ui/kit';
import { Drawing, SidePanel, useSaid } from '../ui/parts';
import { Pieces, rowKey, Story, useMayUndo } from '../ui/Pieces';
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
  const toast = useToast();
  const confirm = useConfirm();
  const said = useSaid();
  const may = useMayUndo();
  const live = useLive();
  const takeBack = useTakeBack(() => { holdPlace(); return site.renew(); }, ['panel.meanwhile', 'panel.meanwhile.you', 'panel.meanwhile.old']);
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
  const stops = useNotes(live.errors);
  /** Links in the settings that lead nowhere: visitors would meet them on every page, but they stop no publish. */
  const minds = useNotes(useMemo(() => live.warnings.filter((x) => x.code === 'broken_link'), [live.warnings]));
  const changes = live.changes.filter((c) => !goneOf(c));
  const n = changes.length;
  // What somebody just made ready to go live stands on top, with the others of the same person after it.
  const first = live.panel && live.panel.first;
  // What came back can have changes of its own that are not live: they stand beside the line that brings it back.
  const shown = [...changes, ...gone.map((x) => x.change).filter((c) => !changes.some((x) => x.key === c.key && (c.act !== 'removed' || x.act === 'removed')))].sort(byTime);
  const told = stories(first ? shown.sort((a, b) => Number(isAbout(b, first)) - Number(isAbout(a, first))) : shown);
  const seen = () => new Map(changes.map((c) => [c.key, c.at]));
  const publish = async () => {
    if (!pending) return;
    setBusy(true); setError(undefined); setAgain(false);
    try { await site.call('publish', { message: note ?? '', review: pending.review }); setDone(true); site.reload(); } catch (e) {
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
    if ((await takeBack(steps, { revision: live.revisions[0]?.id ?? 0, live: pending?.live })) === 'late') setWas(seen());
    setBusy(false);
  };
  // One after the other, the newest first, so that nothing is taken away while another change still needs it. Sections come last: a page that went
  // before them still lists them, and has them again when it is put back.
  const undo = (...all: Change[]) => {
    const last = (c: Change) => Number(c.area === 'section'), list = all.filter((c) => may(c) && !goneOf(c)).sort((a, b) => last(a) - last(b));
    return work(list.some((c) => closes(c, 'added', c.patch)), list.map((c) => stepBack(live.revisions, c, c.undo ?? [], c.patch, true, (r) => {
      // What came back along with it, like a section that somebody else had deleted, goes with it again.
      const by = c.patch ? [] : r.revision && [r.revision, ...[...(r.with ?? []), ...(r.along ?? []).filter((x) => x.change === 'create')].map((x) => x.revision)];
      if (by) setGone((x) => [...x.filter((y) => y.change.key !== c.key), { change: c, by }]); else toast(t('undo.already'), 'info');
    })));
  };
  const putBack = (c: Change) => {
    const { by } = goneOf(c)!;
    return work(closes(c, 'removed', c.again), [stepBack(live.revisions, c, by, c.again, false, (r) => {
      setGone((x) => x.filter((y) => y.change.key !== c.key));
      if (!c.again && !r.revision) toast(t('undo.back'), 'info');
    })]);
  };
  const undone = (c: Change) => (goneOf(c) ? () => void putBack(c) : undefined);
  const since = (c: Change) => !!was && (!was.has(c.key) || was.get(c.key) !== c.at);
  const url = liveUrl(site.info, live.viewed);
  if (done || (!n && live.live && !gone.length)) {
    return (
      <SidePanel title={t(done ? 'panel.doneTitle' : 'state.live')} sub={live.live && said('panel.last', live.live.who, { when: fmt.relative(live.live.createdAt) })} onClose={onClose}>
        <div className="nothing"><Drawing of="calm" /><p>{t(done ? 'panel.done' : 'panel.calm')}</p><div className="row wrap"><a className="btn pri" href={url} target="_blank" rel="noopener"><Icon name="ext" size={17} />{t('shell.view')}</a><a className="btn" href={siteHref(site.slug, 'history')} onClick={onClose}>{t('panel.earlier')}</a></div></div>
      </SidePanel>
    );
  }
  return (
    <SidePanel title={n || !live.live ? t('panel.title', { n }) : t('state.live')} sub={t(n || !live.live ? 'panel.sub' : 'panel.calm')} onClose={onClose} footer={!n && live.live ? undefined : s.can('publish') ? (
      <>
        {note === null ? <button type="button" className="link" onClick={() => setNote('')}><Icon name="plus" size={15} />{t('panel.note')}</button> : <input className="inp" autoFocus maxLength={300} aria-label={t('panel.note')} placeholder={t('panel.notePh')} value={note} onChange={(e) => setNote(e.target.value)} />}
        <Btn kind="live" busy={busy} disabled={live.errors.length > 0} onClick={publish}>{t('panel.publish', { n })}</Btn>
      </>
    ) : <p className="hint">{t('panel.ask')}</p>}>
      {stops.length > 0 && <div className="note bad"><Icon name="warn" /><div className="grow"><b>{t('panel.stops', { n: stops.length })}</b><Notes of={stops} onGo={onClose} /></div></div>}
      {minds.length > 0 && <div className="note warn"><Icon name="warn" /><div className="grow"><b>{t('panel.minds')}</b><Notes of={minds} onGo={onClose} /></div></div>}
      {again && <div className="note warn" role="alert"><Icon name="info" /><span>{t('publish.again')}</span></div>}
      {error ? <ErrorBox error={error} /> : null}
      {told.map((story) => (
        <Story key={rowKey(story.changes[0]!)} who={story.who} at={story.at && fmt.relative(story.at)} more={story.changes.length > 1 && story.changes.every(may) && !story.changes.every(goneOf) && <button type="button" className="link" disabled={busy} onClick={() => void undo(...story.changes)}>{t('panel.undoAll')}</button>}>
          <Pieces of={story.changes} undo={(c) => void undo(c)} undoText={t('panel.undo')} fresh={since} undone={undone} busy={busy} />
        </Story>
      ))}
    </SidePanel>
  );
}
