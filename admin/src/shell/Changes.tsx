// The panel of changes: what is not live yet, by the one who changed it, with old and new values; take one back, or publish exactly this list.
// What was taken back stays in its place, so that nothing moves under the finger, and can be put back there. The screen behind reads it again.
import { useState } from 'react';
import { ApiError } from '../lib/api';
import { useSiteFmt } from '../lib/fmt';
import { useLive } from '../lib/live';
import { stories, type Change } from '../lib/log';
import { useSession, useSite } from '../lib/session';
import { siteHref } from '../lib/router';
import { useT } from '../i18n';
import { Btn, ErrorBox, Icon, useAction } from '../ui/kit';
import { Drawing, SidePanel, useSaid } from '../ui/parts';
import { Pieces, Story, useMayUndo } from '../ui/Pieces';
import { liveUrl } from './Shell';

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
  const run = useAction();
  const said = useSaid();
  const may = useMayUndo();
  const live = useLive();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  /** What the list was when a publish was refused because of it: what came since is marked. */
  const [again, setAgain] = useState<Map<string, string | undefined>>();
  const [error, setError] = useState<unknown>();
  /** What was taken back here, with the revisions that did it. */
  const [gone, setGone] = useState<{ change: Change; by: number[] }[]>([]);
  const goneOf = (c: Change) => gone.find((x) => x.change.key === c.key && x.change.at === c.at);
  const { pending } = live;
  const changes = live.changes.filter((c) => !goneOf(c));
  const n = changes.length;
  // What somebody just made ready to go live stands on top, with the others of the same person after it.
  const first = live.panel && live.panel.first;
  const shown = [...changes, ...gone.map((x) => x.change).filter((c) => !changes.some((x) => x.key === c.key))].sort(byTime);
  const told = stories(first ? shown.sort((a, b) => Number(b.key === first) - Number(a.key === first)) : shown);
  const publish = async () => {
    if (!pending) return;
    setBusy(true); setError(undefined); setAgain(undefined);
    try { await site.call('publish', { message: note ?? '', review: pending.review }); setDone(true); site.reload(); } catch (e) {
      // Somebody saved something after this list was made: nothing went live, and the fresh list comes.
      if (e instanceof ApiError && e.code === 'draft_changed') setAgain(new Map(changes.map((c) => [c.key, c.at]))); else setError(e);
      void live.reload();
    } finally { setBusy(false); }
  };
  /** Takes one back and says which revisions did that; none: it was like that already. */
  const back = async (c: Change): Promise<number[]> => {
    const id = c.patch ? await site.call('site.update', { patch: c.patch }).then(() => site.call<{ revisions: { id: number }[] }>('revisions.list', { entity: 'settings', limit: 1 })).then((r) => r.revisions[0]?.id)
      : (await site.call<{ revision?: number }>('revisions.revert', { id: c.undo, force: true })).revision;
    if (!id) return [];
    const { sameCommand = [] } = await site.call<{ sameCommand?: { id: number }[] }>('revisions.get', { id });
    return [id, ...sameCommand.map((x) => x.id)];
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
    for (const c of list) if (may(c) && !goneOf(c)) { const by = await back(c); if (by.length) setGone((x) => [...x.filter((y) => y.change.key !== c.key), { change: c, by }]); }
  });
  const putBack = (c: Change) => work(async () => {
    for (const id of goneOf(c)?.by ?? []) await site.call('revisions.revert', { id });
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
      {live.errors.length > 0 && <div className="note bad"><Icon name="warn" /><div><b>{t('panel.stops', { n: live.errors.length })}</b><ul>{live.errors.slice(0, 5).map((e, i) => <li key={i}>{e.message}</li>)}</ul></div></div>}
      {again && <div className="note warn" role="alert"><Icon name="info" /><span>{t('publish.again')}</span></div>}
      {error ? <ErrorBox error={error} /> : null}
      {told.map((story) => (
        <Story key={story.changes[0]!.key} who={story.who} at={story.at && fmt.relative(story.at)} more={story.changes.length > 1 && story.changes.every(may) && !story.changes.every(goneOf) && <button type="button" className="link" disabled={busy} onClick={() => void undo(...story.changes)}>{t('panel.undoAll')}</button>}>
          <Pieces of={story.changes} undo={(c) => void undo(c)} undoText={t('panel.undo')} fresh={since} undone={undone} busy={busy} />
        </Story>
      ))}
    </SidePanel>
  );
}
