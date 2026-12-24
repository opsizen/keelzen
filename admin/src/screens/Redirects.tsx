// Redirects: manual and automatic (added when a published path changes); add, change, delete.
import { useState } from 'react';
import { useUnsaved } from '../lib/editing';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { Btn, Card, Empty, ErrorBox, Field, Loading, PageHead, Tag, fieldErrors, useAction, useConfirm, useLoad } from '../ui/kit';

interface Redirect { from: string; to: string; code: number; auto?: boolean }

export default function Redirects() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const confirm = useConfirm();
  const list = useLoad(() => site.call<{ redirects: Redirect[] }>('redirects.list'), [site.slug]);
  const [f, setF] = useState({ from: '', to: '', code: '301' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  useUnsaved(!!(f.from || f.to));
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await run(async () => {
      try { return await site.call('redirects.set', { from: f.from.trim(), to: f.to.trim(), code: Number(f.code) }); } catch (x) { setErrs(fieldErrors(x, t)); throw x; }
    });
    if (r) { setF({ from: '', to: '', code: '301' }); setErrs({}); list.reload(); }
  };
  const del = async (r: Redirect) => {
    if (!(await confirm(t('redirects.confirmDelete', { from: r.from }), { danger: true, ok: t('common.delete') }))) return;
    if (await run(() => site.call('redirects.delete', { from: r.from }), t('redirects.deleted'))) list.reload();
  };
  return (
    <>
      <PageHead title={t('nav.redirects')} sub={t('redirects.sub')} />
      {s.can('redirects.set') && (
        <Card title={t('redirects.add')}>
          <form className="row wrap end" onSubmit={add}>
            <Field label={t('redirects.from')} error={errs.from}><input className="inp mono" required placeholder="/old-page" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
            <Field label={t('redirects.to')} error={errs.to}><input className="inp mono" required placeholder="/new-page" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
            <Field label={t('redirects.code')}><select className="inp" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })}>{['301', '302', '307', '308'].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Btn kind="pri" type="submit" icon="plus">{t('common.add')}</Btn>
          </form>
        </Card>
      )}
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !list.data ? <Loading /> : list.data.redirects.length === 0 ? (
        <Card><Empty icon="link" title={t('redirects.empty')}>{t('redirects.emptyHint')}</Empty></Card>
      ) : (
        <Card pad={false}>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>{t('redirects.from')}</th><th>{t('redirects.to')}</th><th>{t('redirects.code')}</th><th /></tr></thead>
              <tbody>
                {list.data.redirects.map((r) => (
                  <tr key={r.from}>
                    <td className="mono">{r.from}</td>
                    <td className="mono">{r.to}</td>
                    <td>{r.code} {r.auto && <Tag kind="info">{t('redirects.auto')}</Tag>}</td>
                    <td className="num">{s.can('redirects.delete') && <Btn small kind="ghost" icon="trash" aria-label={t('common.delete') + ' ' + r.from} onClick={() => del(r)} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
