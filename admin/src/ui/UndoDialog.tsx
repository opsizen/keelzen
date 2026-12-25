// Taking one change back: what goes away and what comes back, and what else hangs on it, before it happens. A record goes back through its revision;
// a part of the settings, like the opening hours, goes back alone (site.update), so the other settings stay as they are.
import { useState } from 'react';
import { changedLines, type Line } from '../lib/changes';
import { codeIn, detailsOf, factsOf, json, partsOf, same, sectionName, type Detail, type Rec } from '../lib/details';
import { lastLike, laterThan, untouched, type Places, type Revision } from '../lib/log';
import { useSession, useSite } from '../lib/session';
import { elsewhere, type UsedBy } from '../lib/usage';
import { atPatch, piecesOf, type Piece } from '../lib/versions';
import { directory } from '../lib/who';
import { useT } from '../i18n';
import { changedText } from '../screens/shared';
import { Btn, ErrorBox, Icon, Loading, Modal, useLoad, useToast } from './kit';
import { Diff } from './parts';
import { Details, usePieceName } from './Pieces';
import { few, stepBack, usesIn, useTakeBack, useUsedText } from './useTakeBack';

/** `now`: the record as it is; `uses`: what else changes with it. */
interface Found { now: string | null; undone: boolean; newer: Revision[]; sameCommand: Revision[]; uses: UsedBy[] }

/** The texts and pictures of a section. */
function Lines({ lines }: { lines: Line[] }) {
  const t = useT();
  const label = ({ kind, level }: Line) => (kind === 'heading' ? t('text.heading', { n: level! }) : kind === 'alt' ? t('pic.alt') : t('text.' + kind));
  return <ul className="stack">{lines.map((l, i) => <li key={i}><span className="sub block">{label(l)}</span><span className="wrap-any">{l.kind === 'picture' ? <Diff detail={{ as: 'picture', after: l.text }} /> : l.text}</span></li>)}</ul>;
}

/** `revisions`, `places`: everything that is known, the newest first, to name what was changed in the same step and to see what came later. */
export function UndoDialog({ piece: p, revisions, places, onClose, onDone }: { piece: Piece; revisions: Revision[]; places: Places; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const site = useSite();
  const takeBack = useTakeBack(site.reload, ['undo.meanwhile', 'undo.meanwhile.you', 'undo.meanwhile.old']);
  const usedText = useUsedText();
  const toast = useToast();
  const { me } = useSession();
  const nameOf = usePieceName(), name = nameOf(p);
  const [busy, setBusy] = useState(false);
  /** Somebody tried, and nothing changed: what it is about was deleted since, or put back by somebody. */
  const [idle, setIdle] = useState(false);
  const [source, setSource] = useState(false);
  // Read again with every new revision; `upTo` is the last one that the dialog surely shows.
  const upTo = revisions[0]!.id;
  /** A part of the settings goes back by its values, and the languages with all that went along with them by the revisions, as long as nothing else came to those. */
  const patch = p.undo && untouched(revisions, p.undo) ? undefined : p.patch;
  /** The sections of a page go and come with it, and a section with its place on the page: nothing of that stays as it is. */
  const more = patch ? [] : p.undo?.slice(1) ?? [];
  const { data, error, reload } = useLoad(async () => ({ ...(await site.call<Found>('revisions.get', { id: p.first.id, ...(more.length ? { with: more } : {}) })), upTo }), [p.first.id, upTo]);
  const before = p.first.before ?? null, made = p.last.after ?? null;
  /** Whether its part of the settings is as in this text. */
  const isNow = (values: Rec, body: string | null) => same(atPatch(values, json(data?.now)), atPatch(values, json(body)));
  // Somebody changed the same thing after the last change of this group: the server tells it of the first record, the list of those that go with it.
  // For a part of the settings only its own values count.
  const again = !!data && !!patch && !isNow(patch, made);
  const newer = [...(data?.newer ?? []).filter((r) => r.id > lastLike(revisions, p.last)), ...laterThan(revisions.filter((r) => r.entity !== p.first.entity || r.entityId !== p.first.entityId), more, p.made)];
  const undone = !!data && (idle || (patch ? isNow(patch, before) : data.undone));
  const later = !!data && !undone && (patch ? again : newer.length > 0);
  /** What goes away: that which stands there, also when somebody else wrote it. */
  const after = later ? data!.now : made;
  /** What else changes with it, and what of that needs words. */
  const uses = data && !undone ? (patch ? usesIn(data.uses, patch) : data.uses) : [], told = elsewhere(uses, p.on);
  const by = newer.map((r) => directory([], newer)(r.actor, r.by));
  const byMe = by.filter((w) => w?.id && w.id === me.id).length, names = [...new Set(by.flatMap((w) => w?.name ?? []))];
  const newerText = () => t(byMe === by.length ? 'undo.newer.you' : byMe || by.some((w) => !w) ? 'undo.newer.some' : 'undo.newer', { n: by.length, who: names });
  const kind = p.first.entity, lists = (entity: string) => entity === 'page' || entity === 'entry';
  /** The record that comes back or goes away as a whole; undefined for a change of one that was there and stays. */
  const whole = patch ? undefined : before === null ? after : after === null ? before : undefined, comes = after === null;
  const others = (data?.sameCommand ?? []).filter((r) => !more.includes(r.id) && !(whole !== undefined && (kind === 'section' ? lists(r.entity) : lists(kind) && r.entity === 'section')));
  const stays = others.flatMap((r) => { const known = revisions.filter((x) => x.id === r.id); return known.length ? piecesOf(known, site.types ?? [], places, false).map(nameOf) : t('kind.' + r.entity); });
  const undo = async () => {
    setBusy(true);
    // Whatever came later is said above, so it goes too; what the dialog does not show yet stops it.
    const step = stepBack(revisions, p, patch ? [] : [p.first.id, ...more], patch, true, () => { toast(t('undo.done')); onDone(); });
    const did = await takeBack([{ ...step, uses }], { revision: data!.upTo });
    setBusy(false);
    if (did === 'same') setIdle(true);
    if (did !== 'done') reload();
  };
  const own = (whole === undefined ? [] : json(whole).sections ?? []) as string[], n = comes ? own.length : revisions.filter((r) => more.includes(r.id) && r.entity === 'section' && own.includes(r.entityId)).length;
  const section = kind === 'section' && p.title ? sectionName(whole) : undefined;
  const says = whole === undefined ? t('undo.one.was', { name }) : kind === 'page' && n ? t(comes ? 'undo.page.comes' : 'undo.page.goes', { name, n })
    : section ? t(comes ? 'undo.section.comes' : 'undo.section.goes', { name: section, page: p.title! }) : t(comes ? 'undo.one.comes' : 'undo.one.goes', { name: kind === 'section' ? t('kind.section') : name });
  // A section shows its texts; everything else its values by the names that they have on its screen, the one that comes back in place of the other.
  const lines = kind === 'section' ? changedLines(before, after) : undefined;
  const language: Detail[] = whole !== undefined && p.locale && site.info!.settings.locales.length > 1 ? [{ key: 'common.language', as: 'languages', after: p.locale }] : [];
  const changed = (): Detail[] => (p.act === 'changed' && (!later || p.whole) ? p.details : patch ? partsOf(json(before), json(after)).find((x) => x.area === p.area)?.details ?? []
    : [...detailsOf(kind, before, after, p.type), ...p.details.filter((d) => d.key === 'log.sections')]);
  const details = lines ? [] : whole != null ? [...language, ...factsOf(kind, whole, p.type)] : changed().map((d) => ({ ...d, before: d.after, after: d.before }));
  const codes = [before, after].map((x) => (x === null ? null : codeIn(p.area === 'theme' ? 'theme' : kind, x) ?? null)) as [string | null, string | null];
  const text = source ? changedText(...codes) : null;
  const both = (show: (side: 'before' | 'after') => React.ReactNode) => (whole !== undefined ? show(comes ? 'before' : 'after')
    : <div className="grid g2">{(['after', 'before'] as const).map((side) => <section key={side}><h3 className="lbl">{t(side === 'after' ? 'undo.goes' : 'undo.comes')}</h3>{show(side)}</section>)}</div>);
  return (
    <Modal wide={whole === undefined && !!lines || source} title={t('undo.title', { what: name })} onClose={onClose} footer={<>
      <Btn onClick={onClose}>{t('common.cancel')}</Btn>
      <Btn kind={later || told.length ? 'bad' : 'pri'} icon="undo" busy={busy} disabled={!data || undone} onClick={undo}>{later || told.length ? t('undo.anyway') : t('undo.do')}</Btn>
    </>}>
      {error ? <ErrorBox error={error} onRetry={reload} /> : !data ? <Loading /> : (
        <div className="stack">
          {undone && <div className="note info" role="status"><Icon name="info" /><span>{t(idle ? 'undo.none' : 'undo.already')}</span></div>}
          {later && <div className="note warn" role="alert"><Icon name="warn" /><span>{patch ? t('undo.again') : newerText()}</span></div>}
          {told.length > 0 && <div className="note warn" role="alert"><Icon name="warn" /><span>{usedText(p, told)}</span></div>}
          {!undone && <p>{says}</p>}
          {!lines ? <Details of={details} /> : !lines.before?.length && !lines.after?.length ? whole === undefined && <p>{t('undo.same')}</p>
            : both((side) => (lines[side]!.length ? <Lines lines={lines[side]!} /> : <p className="sub">{t('undo.nothing')}</p>))}
          {text && both((side) => <pre className="code">{text[side]}</pre>)}
          {!patch && stays.length > 0 && <p className="sub">{t('undo.together', { what: few(t, stays) })}</p>}
          <div className="row wrap between"><p className="sub">{!idle && t('undo.hint')}</p>{codes.some((x) => x !== null) && <button type="button" className="link" aria-expanded={source} onClick={() => setSource((x) => !x)}>{t(source ? 'undo.hideSource' : 'undo.source')}</button>}</div>
        </div>
      )}
    </Modal>
  );
}
