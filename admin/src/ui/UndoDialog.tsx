// Taking one change back: what goes away and what comes back, and what else hangs on it, before it happens. A record goes back through its revision;
// a part of the settings, like the opening hours, goes back alone (site.update), so the other settings stay as they are.
import { useState } from 'react';
import { changedLines, type Line } from '../lib/changes';
import { codeIn, detailsOf, factsOf, json, saves, sectionName, type Detail } from '../lib/details';
import type { Places, Revision } from '../lib/log';
import type { Remarked } from '../lib/refused';
import { useSession, useSite } from '../lib/session';
import { atPatch, piecesOf, type Piece } from '../lib/versions';
import { directory } from '../lib/who';
import { useT } from '../i18n';
import { changedText } from '../screens/shared';
import { Btn, ErrorBox, Icon, Loading, Modal, useAction, useLoad, useRemarks, useToast } from './kit';
import { Diff } from './parts';
import { Details, usePieceName } from './Pieces';

interface Found { before: string | null; after: string | null; undone: boolean; newer: Revision[]; sameCommand: Revision[] }

/** The texts and pictures of a section. */
function Lines({ lines }: { lines: Line[] }) {
  const t = useT();
  const label = ({ kind, level }: Line) => (kind === 'heading' ? t('text.heading', { n: level! }) : kind === 'alt' ? t('pic.alt') : t('text.' + kind));
  return <ul className="stack">{lines.map((l, i) => <li key={i}><span className="sub block">{label(l)}</span><span className="wrap-any">{l.kind === 'picture' ? <Diff detail={{ as: 'picture', after: l.text }} /> : l.text}</span></li>)}</ul>;
}

/** `revisions`, `places`: everything that is known, to name what was changed in the same step. */
export function UndoDialog({ piece: p, revisions, places, onClose, onDone }: { piece: Piece; revisions: Revision[]; places: Places; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const site = useSite();
  const run = useAction();
  const toast = useToast();
  const remarks = useRemarks();
  const { me } = useSession();
  const nameOf = usePieceName(), name = nameOf(p);
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState(false);
  const { data, error, reload } = useLoad(() => site.call<Found>('revisions.get', { id: p.first.id }), [p.first.id]);
  const [before, after] = [p.first.before ?? null, p.last.after ?? null];
  const settings = site.info!.settings;
  // Somebody changed the same thing after the last change of this group. For a part of the settings only its own values count.
  const again = p.patch ? JSON.stringify(atPatch(p.patch, settings)) !== JSON.stringify(atPatch(p.patch, JSON.parse(after ?? '{}'))) : false;
  const newer = (data?.newer ?? []).filter((r) => r.id > p.last.id);
  const undone = p.patch ? JSON.stringify(atPatch(p.patch, settings)) === JSON.stringify(atPatch(p.patch, JSON.parse(before ?? '{}'))) : !!data?.undone;
  const later = !undone && (p.patch ? again : newer.length > 0);
  const by = newer.map((r) => directory([], newer)(r.actor, r.by));
  const byMe = by.filter((w) => w?.id && w.id === me.id).length, names = [...new Set(by.flatMap((w) => w?.name ?? []))];
  const newerText = () => t(byMe === by.length ? 'undo.newer.you' : byMe || by.some((w) => !w) ? 'undo.newer.some' : 'undo.newer', { n: by.length, who: names });
  /** The sections of a page go and come with it, and a section with its place on the page: nothing of that stays as it is. */
  const more = p.undo?.slice(1) ?? [];
  const kind = p.first.entity, lists = (entity: string) => entity === 'page' || entity === 'entry';
  /** The record that comes back or goes away as a whole; undefined for a change of one that was there and stays. */
  const whole = p.patch ? undefined : before === null ? after : after === null ? before : undefined, comes = after === null;
  const others = (data?.sameCommand ?? []).filter((r) => !more.includes(r.id) && !(whole !== undefined && (kind === 'section' ? lists(r.entity) : lists(kind) && r.entity === 'section')));
  const stays = [...new Set(others.flatMap((r) => { const known = revisions.filter((x) => x.id === r.id); return known.length ? piecesOf(known, site.types ?? [], places, false).map(nameOf) : t('kind.' + r.entity); }))];
  const undo = async () => {
    setBusy(true);
    const [command, input] = p.patch ? saves(p.patch) : ['revisions.revert', { id: p.first.id, force: later || p.first.id !== p.last.id || more.length > 0, keepSections: true, ...(more.length ? { with: more } : {}) }] as const;
    const r = await run(() => site.call<Remarked>(command, input), '');
    setBusy(false);
    if (!r) return reload();
    toast(t('undo.done'));
    remarks(r);
    site.reload();
    onDone();
  };
  const own = (whole === undefined ? [] : json(whole).sections ?? []) as string[], n = comes ? own.length : revisions.filter((r) => more.includes(r.id) && r.entity === 'section' && own.includes(r.entityId)).length;
  const section = kind === 'section' && p.title ? sectionName(whole) : undefined;
  const says = whole === undefined ? t('undo.one.was', { name }) : kind === 'page' && n ? t(comes ? 'undo.page.comes' : 'undo.page.goes', { name, n })
    : section ? t(comes ? 'undo.section.comes' : 'undo.section.goes', { name: section, page: p.title! }) : t(comes ? 'undo.one.comes' : 'undo.one.goes', { name: kind === 'section' ? t('kind.section') : name });
  // A section shows its texts; everything else its values by the names that they have on its screen, the one that comes back in place of the other.
  const lines = kind === 'section' ? changedLines(before, after) : undefined;
  const language: Detail[] = whole !== undefined && p.locale && settings.locales.length > 1 ? [{ key: 'common.language', as: 'languages', after: p.locale }] : [];
  const details = lines ? [] : whole != null ? [...language, ...factsOf(kind, whole, p.type)] : (p.act === 'changed' ? p.details : detailsOf(kind, before, after, p.type)).map((d) => ({ ...d, before: d.after, after: d.before }));
  const codes = [before, after].map((x) => (x === null ? null : codeIn(p.area === 'theme' ? 'theme' : kind, x) ?? null)) as [string | null, string | null];
  const text = source ? changedText(...codes) : null;
  const both = (show: (side: 'before' | 'after') => React.ReactNode) => (whole !== undefined ? show(comes ? 'before' : 'after')
    : <div className="grid g2">{(['after', 'before'] as const).map((side) => <section key={side}><h3 className="lbl">{t(side === 'after' ? 'undo.goes' : 'undo.comes')}</h3>{show(side)}</section>)}</div>);
  return (
    <Modal wide={whole === undefined && !!lines || source} title={t('undo.title', { what: name })} onClose={onClose} footer={<>
      <Btn onClick={onClose}>{t('common.cancel')}</Btn>
      <Btn kind={later ? 'bad' : 'pri'} icon="undo" busy={busy} disabled={!data || undone} onClick={undo}>{later ? t('undo.anyway') : t('undo.do')}</Btn>
    </>}>
      {error ? <ErrorBox error={error} onRetry={reload} /> : !data ? <Loading /> : (
        <div className="stack">
          {undone && <div className="note info" role="status"><Icon name="info" /><span>{t('undo.already')}</span></div>}
          {later && <div className="note warn" role="alert"><Icon name="warn" /><span>{p.patch ? t('undo.again') : newerText()}</span></div>}
          {!undone && <p>{says}</p>}
          {!lines ? <Details of={details} /> : !lines.before?.length && !lines.after?.length ? whole === undefined && <p>{t('undo.same')}</p>
            : both((side) => (lines[side]!.length ? <Lines lines={lines[side]!} /> : <p className="sub">{t('undo.nothing')}</p>))}
          {text && both((side) => <pre className="code">{text[side]}</pre>)}
          {!p.patch && stays.length > 0 && <p className="sub">{t('undo.together', { what: [...stays.slice(0, 8), ...(stays.length > 8 ? [t('media.others', { n: stays.length - 8 })] : [])] })}</p>}
          <div className="row wrap between"><p className="sub">{t('undo.hint')}</p>{codes.some((x) => x !== null) && <button type="button" className="link" aria-expanded={source} onClick={() => setSource((x) => !x)}>{t(source ? 'undo.hideSource' : 'undo.source')}</button>}</div>
        </div>
      )}
    </Modal>
  );
}
