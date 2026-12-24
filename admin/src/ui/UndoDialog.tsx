// Taking one change back: what goes away and what comes back, and what else hangs on it, before it happens. A record goes back through its revision;
// a part of the settings, like the opening hours, goes back alone (site.update), so the other settings stay as they are.
import { useState } from 'react';
import { changedLines, type Line } from '../lib/changes';
import type { Revision } from '../lib/log';
import { useSession, useSite } from '../lib/session';
import { atPatch, type Piece } from '../lib/versions';
import { directory } from '../lib/who';
import { useT } from '../i18n';
import { changedText } from '../screens/shared';
import { Btn, ErrorBox, Icon, Loading, Modal, useAction, useLoad, useToast } from './kit';
import { Details, usePieceName } from './Pieces';

interface Found { before: string | null; after: string | null; undone: boolean; newer: Revision[]; sameCommand: Revision[] }

/** Fields of a record that have a name in the forms; others are shown as they are called in the record. */
const FIELD_NAMES: Record<string, string> = {
  title: 'log.title', slug: 'log.address', status: 'common.status', date: 'log.date', order: 'log.order', navTitle: 'pages.navTitle', sections: 'pages.sections',
  'seo.title': 'seo.inTitle', 'seo.description': 'seo.inText', 'seo.image': 'seo.image', alt: 'pic.alt',
};

function Lines({ lines }: { lines: Line[] }) {
  const t = useT();
  const label = ({ kind, level, field }: Line) => {
    if (kind) return kind === 'heading' ? t('text.heading', { n: level! }) : kind === 'alt' ? t('pic.alt') : t('text.' + kind);
    const name = field?.replace(/^fields\./, '');
    return name && (FIELD_NAMES[name] ? t(FIELD_NAMES[name]) : <code>{name}</code>);
  };
  return <ul className="stack">{lines.map((l, i) => <li key={i}><span className="sub block">{label(l)}</span><span className="wrap-any">{l.text}</span></li>)}</ul>;
}

export function UndoDialog({ piece: p, onClose, onDone }: { piece: Piece; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const site = useSite();
  const run = useAction();
  const toast = useToast();
  const { me } = useSession();
  const name = usePieceName()(p);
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
  const undo = async () => {
    setBusy(true);
    const r = await run(() => (p.patch ? site.call<{ warnings?: string[] }>('site.update', { patch: p.patch }) : site.call<{ warnings?: string[] }>('revisions.revert', { id: p.first.id, force: later || p.first.id !== p.last.id })), '');
    setBusy(false);
    if (!r) return reload();
    toast(t('undo.done'));
    for (const w of r.warnings ?? []) toast(w, 'bad');
    site.reload();
    onDone();
  };
  const lines = changedLines(before, after);
  const text = source ? changedText(before, after) : null;
  // Short values stand as one line, old and new; longer texts in two columns.
  const short = p.details.length > 0 && p.first.entity !== 'section' && !p.details.some((d) => String(d.before ?? '').length + String(d.after ?? '').length > 260);
  const both = (show: (side: 'before' | 'after') => React.ReactNode) => (
    <div className="grid g2">{(['after', 'before'] as const).map((side) => <section key={side}><h3 className="lbl">{t(side === 'after' ? 'undo.goes' : 'undo.comes')}</h3>{(side === 'before' ? before : after) === null ? <p className="sub">{t('undo.nothing')}</p> : show(side)}</section>)}</div>
  );
  return (
    <Modal wide={!short || source} title={t('undo.title', { what: name })} onClose={onClose} footer={<>
      <Btn onClick={onClose}>{t('common.cancel')}</Btn>
      <Btn kind={later ? 'bad' : 'pri'} icon="undo" busy={busy} disabled={!data || undone} onClick={undo}>{later ? t('undo.anyway') : t('undo.do')}</Btn>
    </>}>
      {error ? <ErrorBox error={error} onRetry={reload} /> : !data ? <Loading /> : (
        <div className="stack">
          {undone && <div className="note info" role="status"><Icon name="info" /><span>{t('undo.already')}</span></div>}
          {later && <div className="note warn" role="alert"><Icon name="warn" /><span>{p.patch ? t('undo.again') : newerText()}</span></div>}
          {short ? <Details of={p.details.map((d) => ({ ...d, before: d.after, after: d.before }))} />
            : lines.before?.length === 0 && lines.after?.length === 0 ? <p>{t('undo.same')}</p>
            : both((side) => (lines[side]!.length ? <Lines lines={lines[side]!} /> : <p className="sub">{t('undo.nothing')}</p>))}
          {text && both((side) => <pre className="code">{text[side]}</pre>)}
          {!p.patch && data.sameCommand.length > 0 && <p className="sub">{t('undo.together', { what: [...data.sameCommand.slice(0, 8).map((r) => t('common.pair', { label: t('kind.' + r.entity), value: r.entityId })), ...(data.sameCommand.length > 8 ? [t('media.others', { n: data.sameCommand.length - 8 })] : [])] })}</p>}
          <div className="row wrap between"><p className="sub">{t('undo.hint')}</p><button type="button" className="link" aria-expanded={source} onClick={() => setSource((x) => !x)}>{t(source ? 'undo.hideSource' : 'undo.source')}</button></div>
        </div>
      )}
    </Modal>
  );
}
