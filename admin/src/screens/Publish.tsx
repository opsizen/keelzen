// Publish: what would go live, validate the draft, publish with a message, history with rollback (live) and restore (draft), draft revisions with undo.
import { useState } from 'react';
import { ApiError, hasScope } from '../lib/api';
import { useUnsaved } from '../lib/editing';
import { useSession, useSite } from '../lib/session';
import { useSiteFmt } from '../lib/fmt';
import { useT } from '../i18n';
import { Btn, Card, Empty, ErrorBox, Loading, Modal, PageHead, Tag, useAction, useConfirm, useLoad, useToast } from '../ui/kit';
import { pendingCount, PendingList, type Pending, type PendingRecord } from '../ui/PendingList';
import { UndoDialog, type Revision } from '../ui/UndoDialog';
import { actorName } from './shared';
import { CloudflarePanel } from './CloudflarePanel';

interface Issue { code: string; message: string; fix: string; where: string }
/** The fix of an address that another page or Keelzen itself has is a call for agents; here somebody changes the slug on its screen. */
const ADDRESS = ['duplicate_path', 'address_reserved'];
interface Report { ok: boolean; errors: Issue[]; warnings: Issue[]; checked: { routes: number; sections: number } }
interface Snapshot { id: number; createdAt: string; actor: string; message: string; records: number; published: boolean }
interface RestoredRecord extends PendingRecord { slug?: { was: string; now: string }; parent?: { was: string } }
interface Restored { restoredFrom: number; kept: RestoredRecord[]; removed: RestoredRecord[]; locales?: string[]; scriptsKept?: string[]; warnings?: string[] }

export default function Publish() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const toast = useToast();
  const confirm = useConfirm();
  const report = useLoad(() => site.call<Report>('validate'), [site.slug]);
  const fixOf = (x: Issue) => (ADDRESS.includes(x.code) ? t('publish.fixAddress') : x.fix);
  const pending = useLoad(() => site.call<Pending>('publish.pending'), [site.slug]);
  const hist = useLoad(() => site.call<{ live: number | null; snapshots: Snapshot[] }>('history.list', { limit: 50 }), [site.slug]);
  const revs = useLoad(() => site.call<{ revisions: Revision[] }>('revisions.list', { limit: 50 }), [site.slug]);
  const [message, setMessage] = useState('');
  useUnsaved(!!message);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState<unknown>();
  /** The last publish was refused because the list was out of date; the fresh one is shown. */
  const [again, setAgain] = useState(false);
  const [undoing, setUndoing] = useState<Revision | null>(null);
  const [restored, setRestored] = useState<Restored | null>(null);
  const reloadAll = () => { report.reload(); pending.reload(); hist.reload(); revs.reload(); site.reload(); };
  const publish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pending.data) return;
    setBusy(true);
    setBlocked(undefined);
    setAgain(false);
    try {
      // Only what the list on this screen shows goes live.
      const r = await site.call<{ snapshot: number; redirectsAdded: number; warnings: number }>('publish', { message, review: pending.data.review });
      toast(t('publish.done', { id: r.snapshot }));
      setMessage('');
      reloadAll();
    } catch (x) {
      if (x instanceof ApiError && x.code === 'draft_changed') {
        pending.set(x.data as Pending);
        setAgain(true);
        report.reload(); hist.reload(); revs.reload();
        return;
      }
      setBlocked(x);
      toast(x instanceof ApiError ? x.message : String(x), 'bad');
    } finally { setBusy(false); }
  };
  const rollback = async (sn: Snapshot) => {
    if (!(await confirm(t('publish.confirmRollback', { id: sn.id }), { danger: true, ok: t('publish.rollback') }))) return;
    const done = await run(() => site.call<{ scriptsKept?: string[] }>('rollback', { snapshot: sn.id }), t('publish.rolledBack', { id: sn.id }));
    if (!done) return;
    if (done.scriptsKept) toast(t('publish.scriptsKept', { names: done.scriptsKept.join(', '), id: sn.id }), 'info');
    reloadAll();
    // The draft is as it was: without this the next publish quietly brings the newer state back.
    if (!s.can('history.restore')) toast(t('publish.draftNewer', { id: sn.id }), 'info');
    else if (await confirm(`${t('publish.draftNewer', { id: sn.id })} ${t('publish.draftNewerAsk', { id: sn.id })}`, { danger: true, ok: t('publish.restore') })) await bringBack(sn);
  };
  const bringBack = async (sn: Snapshot) => {
    const r = await run(() => site.call<Restored>('history.restore', { snapshot: sn.id }), t('publish.restored', { id: sn.id }));
    if (!r) return;
    for (const w of r.warnings ?? []) toast(w, 'bad');
    if (r.kept.length || r.removed.length || r.scriptsKept) setRestored(r);
    reloadAll();
  };
  const restore = async (sn: Snapshot) => {
    if (!(await confirm(t('publish.confirmRestore', { id: sn.id }), { danger: true, ok: t('publish.restore') }))) return;
    await bringBack(sn);
  };
  return (
    <>
      <PageHead title={t('nav.publish')} sub={t('publish.sub')} actions={<Btn icon="check" onClick={report.reload} busy={report.loading}>{t('publish.validate')}</Btn>} />
      <div className="split">
        <div className="stack">
          <Card title={t('publish.check')}>
            {report.error ? <ErrorBox error={report.error} onRetry={report.reload} /> : !report.data ? <Loading /> : (
              <>
                <div className="row wrap">
                  {report.data.ok ? <Tag kind="ok">▲ {t('publish.ready')}</Tag> : <Tag kind="bad">▼ {t('publish.errorsN', { n: report.data.errors.length })}</Tag>}
                  {report.data.warnings.length > 0 && <Tag kind="warn">⚠ {t('publish.warningsN', { n: report.data.warnings.length })}</Tag>}
                  <span className="sub">{t('publish.checked', { routes: report.data.checked.routes, sections: report.data.checked.sections })}</span>
                </div>
                {(report.data.errors.length > 0 || report.data.warnings.length > 0) && (
                  <ul className="issues">
                    {report.data.errors.map((x, i) => <li key={'e' + i}><Tag kind="bad">{x.code}</Tag> <code>{x.where}</code> {x.message} <span className="fix">— {fixOf(x)}</span></li>)}
                    {report.data.warnings.slice(0, 30).map((x, i) => <li key={'w' + i}><Tag kind="warn">{x.code}</Tag> <code>{x.where}</code> {x.message} <span className="fix">— {fixOf(x)}</span></li>)}
                  </ul>
                )}
              </>
            )}
          </Card>
          <Card title={<>{t('pending.title')} {pending.data && pendingCount(pending.data) > 0 && <Tag kind="warn">{pendingCount(pending.data)}</Tag>}</>} pad={false}>
            {pending.error ? <ErrorBox error={pending.error} onRetry={pending.reload} /> : !pending.data ? <Loading /> : pendingCount(pending.data) === 0 ? <p className="card-b sub">{t('pending.none')}</p> : <PendingList pending={pending.data} />}
          </Card>
          {s.can('publish') && (
            <Card title={t('publish.publishDraft')}>
              <form className="row wrap end" onSubmit={publish}>
                <label className="field grow"><span className="lbl">{t('publish.message')}</span><input className="inp" maxLength={300} value={message} placeholder={t('publish.messagePh')} onChange={(e) => setMessage(e.target.value)} /></label>
                <Btn kind="pri" type="submit" icon="rocket" busy={busy} disabled={!pending.data || (report.data ? !report.data.ok : false)}>{t('publish.publish')}</Btn>
              </form>
              {again && <div className="alert warn" role="alert">{t('publish.again')}</div>}
              {blocked ? <ErrorBox error={blocked} /> : null}
            </Card>
          )}
        </div>
        <Card title={t('publish.revisions')} pad={false}>
          {revs.error ? <ErrorBox error={revs.error} /> : !revs.data ? <Loading /> : revs.data.revisions.length === 0 ? <Empty title={t('publish.noRevisions')} /> : (
            <ul className="feed">
              {revs.data.revisions.map((r) => (
                <li key={r.id}>
                  <Tag kind={r.change === 'delete' ? 'bad' : r.change === 'create' ? 'ok' : 'mute'}>{t('change.' + r.change)}</Tag>
                  <span className="grow"><b>{r.entity}</b> <code>{r.entityId}</code> <span className="sub">· {actorName(r.actor)}</span></span>
                  <time className="sub" title={fmt.date(r.at)}>{fmt.relative(r.at)}</time>
                  {s.can('revisions.revert') && hasScope(s.me.scopes, r.needs) && <Btn small icon="undo" aria-label={`${t('publish.undo')}: ${t('kind.' + r.entity)} ${r.entityId}`} onClick={() => setUndoing(r)}>{t('publish.undo')}</Btn>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {s.can('deploy.cloudflare.get') && s.can('deploy.cloudflare.publish') && <CloudflarePanel liveSnapshot={hist.data?.live ?? null} />}
      <Card title={t('publish.history')} pad={false}>
        {hist.error ? <ErrorBox error={hist.error} /> : !hist.data ? <Loading /> : hist.data.snapshots.length === 0 ? <Empty icon="rocket" title={t('publish.noHistory')}>{t('publish.noHistoryHint')}</Empty> : (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>#</th><th>{t('publish.message')}</th><th className="hide-sm">{t('publish.by')}</th><th>{t('publish.when')}</th><th /></tr></thead>
              <tbody>
                {hist.data.snapshots.map((sn) => (
                  <tr key={sn.id}>
                    <td><b>#{sn.id}</b> {sn.published && <Tag kind="ok">{t('publish.live')}</Tag>}</td>
                    <td>{sn.message || <span className="sub">—</span>}</td>
                    <td className="hide-sm">{actorName(sn.actor)}</td>
                    <td title={fmt.date(sn.createdAt)}>{fmt.relative(sn.createdAt)}</td>
                    <td className="num nowrap">
                      {s.can('rollback') && !sn.published && <Btn small onClick={() => rollback(sn)}>{t('publish.rollback')}</Btn>}{' '}
                      {s.can('history.restore') && <Btn small kind="ghost" onClick={() => restore(sn)}>{t('publish.restore')}</Btn>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {undoing && <UndoDialog revision={undoing} onClose={() => setUndoing(null)} onDone={() => { setUndoing(null); reloadAll(); }} />}
      {restored && (
        <Modal title={t('publish.restored', { id: restored.restoredFrom })} onClose={() => setRestored(null)} footer={<Btn kind="pri" onClick={() => setRestored(null)}>{t('common.ok')}</Btn>}>
          {restored.locales && <div className="alert warn">{t('publish.keptLocales', { locales: restored.locales.map((l) => l.toUpperCase()).join(', '), id: restored.restoredFrom })}</div>}
          {restored.scriptsKept && <div className="alert warn">{t('publish.scriptsKept', { names: restored.scriptsKept.join(', '), id: restored.restoredFrom })}</div>}
          {(['kept', 'removed'] as const).map((what) => restored[what].length > 0 && (
            <section key={what}>
              <h3 className="lbl">{t(`publish.${what}`)}</h3>
              <ul className="feed pending">
                {restored[what].map((r) => (
                  <li key={`${r.kind}:${r.id}:${r.locale ?? ''}`}>
                    <span className="grow">{t('kind.' + r.kind)} {r.title && <b>{r.title}</b>} <code>{r.id}</code>{r.slug && <span className="block warn-t">{t('publish.newSlug', { was: r.slug.was || '/', now: r.slug.now })}</span>}{r.parent && <span className="block warn-t">{t('publish.newParent', { was: r.parent.was })}</span>}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </Modal>
      )}
    </>
  );
}
