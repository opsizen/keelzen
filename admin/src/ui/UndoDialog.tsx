// Undo of one draft change (command revisions.revert): shows the text before and after it, and what else is affected, first.
import { useState } from 'react';
import { useSite } from '../lib/session';
import { useT } from '../i18n';
import { actorName, changedText } from '../screens/shared';
import { Btn, ErrorBox, Icon, Loading, Modal, useAction, useLoad, useToast } from './kit';

export interface Revision { id: number; at: string; actor: string; entity: string; entityId: string; change: string; needs: 'content' | 'design' | 'publish' | 'admin' }
interface RevisionDetail extends Revision { before: string | null; after: string | null; undone: boolean; newer: Revision[]; sameCommand: Revision[] }

export function UndoDialog({ revision, onClose, onDone }: { revision: Revision; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const site = useSite();
  const run = useAction();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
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
  const text = data && changedText(data.before, data.after);
  return (
    <Modal wide title={t('publish.undoTitle', { kind: t('kind.' + revision.entity), id: revision.entityId })} onClose={onClose} footer={<>
      <Btn onClick={onClose}>{t('common.cancel')}</Btn>
      <Btn kind={newer.length ? 'bad' : 'pri'} icon="undo" busy={busy} disabled={!data || data.undone} onClick={undo}>{newer.length ? t('publish.undoAnyway') : t('publish.undo')}</Btn>
    </>}>
      {error ? <ErrorBox error={error} onRetry={reload} /> : !text ? <Loading /> : (
        <div className="stack">
          {data.undone && <div className="alert info" role="status"><Icon name="info" /><span>{t('publish.undoneAlready')}</span></div>}
          {newer.length > 0 && <div className="alert warn" role="alert"><Icon name="warn" /><span>{t('publish.undoNewer', { n: newer.length, who: [...new Set(newer.map((r) => actorName(r.actor)))].join(', ') })}</span></div>}
          <div className="grid g2">
            {(['before', 'after'] as const).map((side) => (
              <section key={side} aria-label={t('publish.' + side)}>
                <h3 className="lbl">{t('publish.' + side)}</h3>
                {text[side] === null ? <p className="sub">{t('publish.notThere')}</p> : <pre className="code">{text[side]}</pre>}
              </section>
            ))}
          </div>
          {data.sameCommand.length > 0 && <p className="sub">{t('publish.sameCommand')} {data.sameCommand.slice(0, 10).map((r) => `${t('kind.' + r.entity)} ${r.entityId}`).join(', ')}{data.sameCommand.length > 10 ? ', …' : ''}</p>}
          <p className="sub">{t('publish.undoHint')}</p>
        </div>
      )}
    </Modal>
  );
}
