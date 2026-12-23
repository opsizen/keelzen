// Forms & leads: forms list, leads table with server-side filters and paging, lead detail with status and notes,
// CSV export, delete, notification summary. Every optional command is discovered first (older servers degrade to read-only).
import { useEffect, useState } from 'react';
import { useSession, useSite } from '../lib/session';
import { useSiteFmt } from '../lib/fmt';
import { go, siteHref } from '../lib/router';
import { useT } from '../i18n';
import { FormModal } from '../ui/FormModal';
import { Btn, Card, Empty, ErrorBox, Field, Loading, PageHead, Tag, useAction, useConfirm, useLoad, useToast } from '../ui/kit';
import { loc, type Localized } from './shared';

/** forms.list returns field descriptors as objects (wave 1) or "name:type*" strings (wave 2). */
type FieldDesc = { name: string; label?: Localized; type?: string; required?: boolean } | string;
interface FormDef { id: string; kind?: string; title?: Localized; fields: FieldDesc[]; embed?: string; usedOn?: unknown[] }
interface Lead { id: string; form: string; fields: Record<string, unknown>; locale: string; page: string | null; source: Record<string, unknown>; createdAt: string; status?: string; notes?: string; notify?: { status: string; error?: string | null } }
interface LeadPage { leads: Lead[]; total?: number; next?: number | null }
interface LeadDetail extends Lead { rows?: { name: string; label: string; value: string }[] }
interface Notifications { provider: string; to: string[]; deliveries: { sent: number; pending: number; failed: number } }
interface Renotify { summary: { total: number; sent: number; retry: number; failed: number; skipped: number } }

const PAGE = 50;
const fieldName = (f: FieldDesc) => (typeof f === 'string' ? f.split(':')[0]! : f.name);
const valueText = (v: unknown) => (Array.isArray(v) ? v.join(', ') : String(v ?? ''));

/** Allowed values of a string enum property in a command's JSON schema (empty when absent). */
export function schemaEnum(input: unknown, prop: string): string[] {
  const p = (input as { properties?: Record<string, { enum?: unknown }> } | undefined)?.properties?.[prop];
  return Array.isArray(p?.enum) ? p!.enum.map(String) : [];
}

export default function Leads({ form }: { form?: string }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const confirm = useConfirm();
  const toast = useToast();
  const listCmd = s.commands.get('leads.list');
  const filterable = schemaEnum(listCmd?.input, 'status').length > 0;
  const statuses = schemaEnum(s.commands.get('leads.update')?.input, 'status');
  const canStatus = statuses.length > 0 && s.can('leads.update');
  const canLeads = s.can('leads.list');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => setOffset(0), [form, status, query]);
  const forms = useLoad(() => site.call<{ forms: FormDef[] }>('forms.list'), [site.slug]);
  const notify = useLoad(() => (s.can('notifications.get') ? site.call<Notifications>('notifications.get').catch(() => null) : Promise.resolve(null)), [site.slug]);
  const leads = useLoad<LeadPage>(() => {
    if (!canLeads) return Promise.resolve({ leads: [] });
    const input: Record<string, unknown> = { limit: PAGE, ...(form ? { form } : {}) };
    if (filterable) Object.assign(input, { offset, ...(status ? { status } : {}), ...(query ? { q: query } : {}) });
    return site.call<LeadPage>('leads.list', input);
  }, [site.slug, form, status, query, offset, canLeads, filterable]);
  const all = leads.data?.leads ?? [];
  // Old servers have no server-side filters: filter the page in the browser.
  const rows = filterable ? all : all.filter((l) => (!status || l.status === status) && (!query || JSON.stringify(l.fields).toLowerCase().includes(query.toLowerCase())));
  const showStatus = canStatus || all.some((l) => l.status);
  const statusLabel = (x: string) => (t('leadStatus.' + x) === 'leadStatus.' + x ? x : t('leadStatus.' + x));

  const setLeadStatus = async (l: Lead, st: string) => {
    leads.set({ ...leads.data!, leads: all.map((x) => (x.id === l.id ? { ...x, status: st } : x)) }); // optimistic; reload reconciles
    await run(() => site.call('leads.update', { id: l.id, status: st }), '');
    leads.reload();
  };
  const exportCsv = async () => {
    let csv: string, name = `leads-${site.slug}-${new Date().toISOString().slice(0, 10)}.csv`;
    if (s.can('leads.export')) {
      const r = await run(() => site.call<{ csv: string; filename: string }>('leads.export', { ...(form ? { form } : {}), ...(status ? { status } : {}), ...(query ? { q: query } : {}) }), '');
      if (!r) return;
      csv = r.csv; name = r.filename || name;
    } else {
      const keys = [...new Set(rows.flatMap((l) => Object.keys(l.fields)))];
      const esc = (v: unknown) => { const x = valueText(v); const safe = /^[=+\-@\t\r]/.test(x) ? `'${x}` : x; return `"${safe.replace(/"/g, '""')}"`; };
      csv = [['createdAt', 'form', 'status', ...keys, 'locale', 'page'].map(esc).join(','), ...rows.map((l) => [l.createdAt, l.form, l.status ?? '', ...keys.map((k) => l.fields[k]), l.locale, l.page].map(esc).join(','))].join('\r\n');
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const del = async (l: Lead) => {
    if (!(await confirm(t('leads.confirmDelete'), { danger: true, ok: t('common.delete') }))) return;
    if (await run(() => site.call('leads.delete', { ids: [l.id] }), t('leads.deleted'))) { setOpen(null); leads.reload(); }
  };
  const canResend = s.can('leads.renotify') && !!notify.data && notify.data.provider !== 'none';
  const resendDone = (r: Renotify) => t('leads.resendDone', { sent: r.summary.sent, failed: r.summary.retry + r.summary.failed });
  const resendFailed = async () => {
    const r = await run(() => site.call<Renotify>('leads.renotify', { since: '2000-01-01T00:00:00Z' }), '');
    if (r) { toast(resendDone(r), r.summary.sent === r.summary.total ? 'ok' : 'bad'); leads.reload(); notify.reload(); }
  };
  const total = leads.data?.total;
  return (
    <>
      <PageHead title={t('nav.leads')} sub={t('leads.sub')} actions={rows.length > 0 && <Btn icon="down" onClick={exportCsv}>{t('leads.export')}</Btn>} />
      {notify.data && (
        <div className="row wrap notify-bar">
          <Tag kind={notify.data.provider === 'none' ? 'warn' : 'ok'}>{notify.data.provider === 'none' ? `⚠ ${t('leads.notifyOff')}` : `▲ ${t('leads.notifyOn', { provider: notify.data.provider })}`}</Tag>
          {notify.data.to.length > 0 && <span className="sub">{notify.data.to.join(', ')}</span>}
          <span className="sub">{t('leads.deliveries', notify.data.deliveries)}</span>
          {notify.data.deliveries.failed > 0 && <Tag kind="bad">▼ {t('leads.failedN', { n: notify.data.deliveries.failed })}</Tag>}
          {canResend && notify.data.deliveries.failed + notify.data.deliveries.pending > 0 && <Btn small icon="send" onClick={resendFailed}>{t('leads.resendAll')}</Btn>}
        </div>
      )}
      <Card title={t('leads.forms')} pad={false}>
        {forms.error ? <ErrorBox error={forms.error} /> : !forms.data ? <Loading /> : forms.data.forms.length === 0 ? <Empty icon="inbox" title={t('leads.noForms')}>{t('leads.noFormsHint')}</Empty> : (
          <ul className="simple">
            {forms.data.forms.map((f) => (
              <li key={f.id}>
                <code>{f.id}</code>
                <span className="grow">{loc(f.title, site.locale)}{f.kind && f.kind !== f.id && <> <Tag>{f.kind}</Tag></>} <span className="sub">· {t('leads.fieldsN', { n: f.fields.length })} · <code>{f.embed ?? `<kz-form name="${f.id}">`}</code></span></span>
                <Btn small onClick={() => go(siteHref(site.slug, 'leads') + (form === f.id ? '' : `?form=${encodeURIComponent(f.id)}`))}>{form === f.id ? t('leads.allForms') : t('leads.showLeads')}</Btn>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {!canLeads ? <Card><Empty icon="key" title={t('leads.noAccess')} /></Card> : (
        <Card title={<>{t('leads.leads')}{form ? <> · <code>{form}</code></> : null} <span className="sub">{total ?? rows.length}</span></>} pad={false} actions={<>
          <form className="row" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
            <input className="inp sm" type="search" placeholder={t('common.filter')} aria-label={t('common.filter')} value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) setQuery(''); }} />
          </form>
          {showStatus && (
            <select className="inp sm" aria-label={t('common.status')} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">{t('leads.allStatuses')}</option>
              {[...new Set([...statuses, ...all.map((l) => l.status).filter((x): x is string => !!x)])].map((x) => <option key={x} value={x}>{statusLabel(x)}</option>)}
            </select>
          )}
        </>}>
          {leads.error ? <ErrorBox error={leads.error} onRetry={leads.reload} /> : !leads.data ? <Loading /> : rows.length === 0 ? <Empty icon="inbox" title={t('leads.empty')}>{t('leads.emptyHint')}</Empty> : (
            <>
              <div className="tbl-wrap">
                <table className="tbl">
                  <thead><tr><th>{t('publish.when')}</th><th>{t('leads.form')}</th><th>{t('leads.summary')}</th>{showStatus && <th>{t('common.status')}</th>}</tr></thead>
                  <tbody>
                    {rows.map((l) => (
                      <tr key={l.id}>
                        <td className="nowrap"><button type="button" className="link" onClick={() => setOpen(l.id)}>{fmt.date(l.createdAt)}</button>{l.notify?.status === 'failed' && <div><Tag kind="bad">⚠ {t('leads.notifyFailed')}</Tag></div>}</td>
                        <td><code>{l.form}</code> <span className="sub">{l.locale}</span></td>
                        <td className="clamp2">{Object.entries(l.fields).slice(0, 3).map(([k, v]) => <span key={k} className="kv"><span className="sub">{k}:</span> {valueText(v)}</span>)}{l.notes ? <span className="sub"> · {t('leads.hasNotes')}</span> : null}</td>
                        {showStatus && (
                          <td>
                            {canStatus ? (
                              <select className="inp sm" aria-label={t('common.status')} value={l.status ?? ''} onChange={(e) => setLeadStatus(l, e.target.value)}>
                                {!l.status && <option value="">—</option>}
                                {statuses.map((x) => <option key={x} value={x}>{statusLabel(x)}</option>)}
                              </select>
                            ) : <Tag kind={l.status === 'new' ? 'info' : 'mute'}>{l.status ? statusLabel(l.status) : '—'}</Tag>}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {filterable && total !== undefined && total > PAGE && (
                <div className="row between card-b">
                  <Btn small disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>{t('common.prev')}</Btn>
                  <span className="sub">{t('leads.range', { from: offset + 1, to: offset + rows.length, total })}</span>
                  <Btn small disabled={!leads.data.next} onClick={() => setOffset(leads.data!.next ?? offset)}>{t('common.next')}</Btn>
                </div>
              )}
            </>
          )}
        </Card>
      )}
      {open && <LeadModal id={open} fallback={all.find((l) => l.id === open)} statuses={canStatus ? statuses : []} statusLabel={statusLabel}
        onClose={() => setOpen(null)} onChanged={() => { leads.reload(); notify.reload(); }} onDelete={s.can('leads.delete') ? del : undefined} canResend={canResend} resendDone={resendDone} />}
    </>
  );
}

function LeadModal({ id, fallback, statuses, statusLabel, onClose, onChanged, onDelete, canResend, resendDone }: {
  id: string; fallback?: Lead; statuses: string[]; statusLabel: (x: string) => string; onClose: () => void; onChanged: () => void; onDelete?: (l: Lead) => void;
  canResend?: boolean; resendDone?: (r: Renotify) => string;
}) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const lead = useLoad<LeadDetail | undefined>(() => (s.can('leads.get') ? site.call<LeadDetail>('leads.get', { id }) : Promise.resolve(fallback)), [id]);
  const [notes, setNotes] = useState<string | null>(null);
  const [st, setSt] = useState<string | null>(null);
  const l = lead.data;
  const toast = useToast();
  const resend = async () => {
    if (!l) return;
    const r = await run(() => site.call<Renotify>('leads.renotify', { id: l.id, force: l.notify?.status === 'sent' }), '');
    if (r) { toast(resendDone ? resendDone(r) : '', r.summary.sent ? 'ok' : 'bad'); lead.reload(); onChanged(); }
  };
  const dirty = !!l && ((notes !== null && notes !== (l.notes ?? '')) || (st !== null && st !== l.status));
  const canNotes = s.can('leads.update') && schemaEnum(s.commands.get('leads.update')?.input, 'status').length > 0;
  const save = async () => {
    if (!l) return;
    const patch: Record<string, unknown> = { id: l.id };
    if (notes !== null && notes !== (l.notes ?? '')) patch.notes = notes;
    if (st !== null && st !== l.status) patch.status = st;
    if (Object.keys(patch).length === 1) return onClose();
    if (await run(() => site.call('leads.update', patch))) { onChanged(); onClose(); }
  };
  return (
    <FormModal wide dirty={dirty} title={l ? `${l.form} · ${fmt.date(l.createdAt)}` : t('leads.leads')} onClose={onClose} start={onDelete && l && <Btn kind="bad" icon="trash" onClick={() => onDelete(l)}>{t('common.delete')}</Btn>}
      footer={canNotes && <Btn kind="pri" onClick={save}>{t('common.save')}</Btn>}>
      {lead.error ? <ErrorBox error={lead.error} /> : !l ? <Loading /> : (
        <div className="form">
          <dl className="meta">
            {(l.rows ?? Object.entries(l.fields).map(([name, v]) => ({ name, label: name, value: valueText(v) }))).map((r) => <div key={r.name} className="contents"><dt>{r.label}</dt><dd>{r.value}</dd></div>)}
            <dt>{t('common.language')}</dt><dd>{l.locale}</dd>
            {l.page && <><dt>{t('leads.page')}</dt><dd className="mono">{l.page}</dd></>}
            {Object.keys(l.source ?? {}).length > 0 && <><dt>{t('leads.source')}</dt><dd className="mono">{Object.entries(l.source).map(([k, v]) => `${k}=${v}`).join(' · ')}</dd></>}
            {l.notify && <><dt>{t('leads.notification')}</dt><dd>
              <span className={l.notify.error && l.notify.status !== 'sent' ? 'warn-t' : undefined}>{l.notify.status}{l.notify.error ? ` — ${l.notify.error}` : ''}</span>
              {canResend && l.notify.status !== 'off' && <> <Btn small icon="send" onClick={resend}>{t('leads.resend')}</Btn></>}
            </dd></>}
          </dl>
          {statuses.length > 0 && (
            <Field label={t('common.status')}>
              <select className="inp" value={st ?? l.status ?? ''} onChange={(e) => setSt(e.target.value)}>{statuses.map((x) => <option key={x} value={x}>{statusLabel(x)}</option>)}</select>
            </Field>
          )}
          {canNotes && <Field label={t('leads.notes')} hint={t('leads.notesHint')}><textarea className="inp" rows={4} maxLength={4000} value={notes ?? l.notes ?? ''} onChange={(e) => setNotes(e.target.value)} /></Field>}
        </div>
      )}
    </FormModal>
  );
}
