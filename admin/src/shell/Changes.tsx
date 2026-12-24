// The panel of changes: what is not live yet, by the one who changed it, with old and new values; take one back, or publish exactly this list.
// What was taken back stays in its place, so that nothing moves under the finger, and can be put back there. The screen behind reads it again.
import { useMemo, useState } from 'react';
import { ApiError } from '../lib/api';
import { useSiteFmt } from '../lib/fmt';
import { saves } from '../lib/details';
import { useLive } from '../lib/live';
import { isAbout, stories, type Change } from '../lib/log';
import { useSession, useSite } from '../lib/session';
import { siteHref } from '../lib/router';
import { useT } from '../i18n';
import { Notes, useNotes } from '../ui/Issues';
import { Btn, ErrorBox, Icon, useAction, useToast } from '../ui/kit';
import { Drawing, SidePanel, useSaid } from '../ui/parts';
import { Pieces, rowKey, Story, useMayUndo } from '../ui/Pieces';
import { liveUrl } from './Shell';

/** Until the screen behind has read everything again it is empty; its height stays meanwhile, so that it does not jump to its top. */
function holdPlace() {
  const main = document.getElementById('main');
  if (!main) return;
  main.style.minHeight = `${main.offsetHeight}px`;
  setTimeout(() => { main.style.minHeight = ''; }, 3000);
}
/** The answer of revisions.revert: the revision that put the first record back, and those of the others that went with it. */
interface Reverted { revision?: number; with?: { revision: number }[] }
const byTime = (a: Change, b: Change) => (b.at ?? '').localeCompare(a.at ?? '');

export function ChangesPanel({ onClose }: { onClose: () => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const toast = useToast();
  const said = useSaid();
  const may = useMayUndo();
  const live = useLive();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  /** What the list was when a publish was refused because of it: what came since is marked. */
  const [again, setAgain] = useState<Map<string, string | undefined>>();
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
  const publish = async () => {
    if (!pending) return;
    setBusy(true); setError(undefined); setAgain(undefined);
    try { await site.call('publish', { message: note ?? '', review: pending.review }); setDone(true); site.reload(); } catch (e) {
      // Somebody saved something after this list was made: nothing went live, and the fresh list comes.
      if (e instanceof ApiError && e.code === 'draft_changed') setAgain(new Map(changes.map((c) => [c.key, c.at]))); else setError(e);
      void live.reload();
    } finally { setBusy(false); }
  };
  /** Puts the records of these revisions back, all or none; a page leaves the sections alone that are changes of their own. */
  const revert = ([id, ...more]: number[], force: boolean) => site.call<Reverted>('revisions.revert', { id, force, keepSections: true, ...(more.length ? { with: more } : {}) });
  /** Takes one back and says which revisions did that; undefined: it was like that already. */
  const back = async (c: Change): Promise<number[] | undefined> => {
    if (c.patch) { await site.call(...saves(c.patch)); return []; }
    const r = await revert(c.undo!, true);
    return r.revision ? [r.revision, ...(r.with ?? []).map((x) => x.revision)] : undefined;
  };
  // A second tap waits for the first: the list under the finger is read again before anything can be taken back.
  const work = async (what: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    await run(what, '');
    holdPlace();
    await Promise.all([live.reload(), site.renew()]);
    setBusy(false);
  };
  // One after the other, the newest first, so that nothing is taken away while another change still needs it.
  const undo = (...list: Change[]) => work(async () => {
    for (const c of list) if (may(c) && !goneOf(c)) { const by = await back(c); if (by) setGone((x) => [...x.filter((y) => y.change.key !== c.key), { change: c, by }]); else toast(t('undo.already'), 'info'); }
  });
  const putBack = (c: Change) => work(async () => {
    if (c.again) await site.call(...saves(c.again)); else await revert(goneOf(c)!.by, false);
    setGone((x) => x.filter((y) => y.change.key !== c.key));
  });
  const undone = (c: Change) => (goneOf(c) ? () => void putBack(c) : undefined);
  const since = (c: Change) => !!again && (!again.has(c.key) || again.get(c.key) !== c.at);
  const url = liveUrl(site.info?.domains ?? [], live.viewed);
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
