// Undo of one draft change (command revisions.revert): shows the changed texts before and after it, and what else is affected, first.
import { useState } from 'react';
import { changedLines, type Line } from '../lib/changes';
import { useSite } from '../lib/session';
import { useT } from '../i18n';
import { actorName, changedText } from '../screens/shared';
import { Btn, ErrorBox, Icon, Loading, Modal, useAction, useLoad, useToast } from './kit';

export interface Revision { id: number; at: string; actor: string; entity: string; entityId: string; change: string; needs: 'content' | 'design' | 'publish' | 'admin' }
interface RevisionDetail extends Revision { before: string | null; after: string | null; undone: boolean; newer: Revision[]; sameCommand: Revision[] }

/** Fields of a record that have a name in the forms; others are shown as they are called in the record. */
const FIELD_NAMES: Record<string, string> = {
  title: 'items.title', slug: 'pages.slug', status: 'common.status', date: 'blog.date', order: 'items.order', navTitle: 'pages.navTitle', sections: 'pages.sections',
  'seo.title': 'seo.title', 'seo.description': 'seo.description', 'seo.image': 'seo.image', tagline: 'settings.tagline', alt: 'pic.alt',
};

function Lines({ lines }: { lines: Line[] }) {
  const t = useT();
  const label = ({ kind, level, field }: Line) => {
    if (kind) return kind === 'heading' ? t('text.heading', { n: level! }) : kind === 'alt' ? t('pic.alt') : t('text.' + kind);
    const name = field?.replace(/^fields\./, '');
    return name && (FIELD_NAMES[name] ? t(FIELD_NAMES[name]) : <code>{name}</code>);
  };
  if (!lines.length) return <p className="sub">—</p>;
  return <ul className="changed">{lines.map((l, i) => <li key={i}><span className="sub">{label(l)}</span><span>{l.text}</span></li>)}</ul>;
}

export function UndoDialog({ revision, onClose, onDone }: { revision: Revision; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const site = useSite();
  const run = useAction();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState(false);
  const { data, error, reload } = useLoad(() => site.call<RevisionDetail>('revisions.get', { id: revision.id }), [revision.id]);
  const newer = data?.newer ?? [];
  const undo = async () => {
    setBusy(true);
    const r = await run(() => site.call<{ reverted: number | null; warnings?: string[] }>('revisions.revert', { id: revision.id, force: newer.length > 0 }), '');
    setBusy(false);
    if (!r) return reload();
    toast(t('publish.undone'));
    for (const w of r.warnings ?? []) toast(w, 'bad');
    onDone();
  };
  const lines = data && changedLines(data.before, data.after);
  const text = source && data ? changedText(data.before, data.after) : null;
  return (
    <Modal wide title={t('publish.undoTitle', { kind: t('kind.' + revision.entity), id: revision.entityId })} onClose={onClose} footer={<>
      <Btn onClick={onClose}>{t('common.cancel')}</Btn>
      <Btn kind={newer.length ? 'bad' : 'pri'} icon="undo" busy={busy} disabled={!data || data.undone} onClick={undo}>{newer.length ? t('publish.undoAnyway') : t('publish.undo')}</Btn>
    </>}>
      {error ? <ErrorBox error={error} onRetry={reload} /> : !lines ? <Loading /> : (
        <div className="stack">
          {data.undone && <div className="alert info" role="status"><Icon name="info" /><span>{t('publish.undoneAlready')}</span></div>}
          {newer.length > 0 && <div className="alert warn" role="alert"><Icon name="warn" /><span>{t('publish.undoNewer', { n: newer.length, who: [...new Set(newer.map((r) => actorName(r.actor)))].join(', ') })}</span></div>}
          {lines.before?.length === 0 && lines.after?.length === 0 ? <p>{t('publish.sameTexts')}</p> : (
            <div className="grid g2">
              {(['before', 'after'] as const).map((side) => (
                <section key={side} aria-label={t('publish.' + side)}>
                  <h3 className="lbl">{t('publish.' + side)}</h3>
                  {lines[side] ? <Lines lines={lines[side]} /> : <p className="sub">{t('publish.notThere')}</p>}
                </section>
              ))}
            </div>
          )}
          <div><Btn small icon="code" aria-expanded={source} onClick={() => setSource((x) => !x)}>{t(/^(section|component)$/.test(revision.entity) ? 'publish.showHtml' : 'publish.showSource')}</Btn></div>
          {text && (
            <div className="grid g2">
              {(['before', 'after'] as const).map((side) => (
                <section key={side}>
                  <h3 className="lbl">{t('publish.' + side)}</h3>
                  {text[side] === null ? <p className="sub">{t('publish.notThere')}</p> : <pre className="code">{text[side]}</pre>}
                </section>
              ))}
            </div>
          )}
          {data.sameCommand.length > 0 && <p className="sub">{t('publish.sameCommand')} {data.sameCommand.slice(0, 10).map((r) => `${t('kind.' + r.entity)} ${r.entityId}`).join(', ')}{data.sameCommand.length > 10 ? ', …' : ''}</p>}
          <p className="sub">{t('publish.undoHint')}</p>
        </div>
      )}
    </Modal>
  );
}
