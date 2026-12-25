// The forms of the site: who hears of a request (LeadMail), and for each form where it stands, what it asks, and its words. The requests that come
// from them are on a screen of their own.
import { useState } from 'react';
import { useClash } from '../lib/clash';
import { formName } from '../lib/own';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { FormModal, useCreate } from '../ui/FormModal';
import { Btn, Card, CopyBtn, Empty, ErrorBox, Field, Loading, PageHead, Switch, useAction, useLoad, useToast } from '../ui/kit';
import { Tile } from '../ui/parts';
import { LeadMail, type Notifications } from './LeadMail';
import { loc, same, type Localized, type PageSummary } from './shared';
import { failureText } from '../../../src/core/forms';
import { t as siteText } from '../../../src/i18n';

interface FormRow { id: string; kind: string; fields: string[]; usedOn: string[]; embed: string }
interface FormField { name: string; type: string; label: Localized; required?: boolean; [k: string]: unknown }
interface FormDef { id: string; fields: FormField[]; submitLabel?: Localized; success?: Localized; failure?: Localized }
/** What can be changed here. */
const PARTS = ['fields', 'submitLabel', 'success', 'failure'] as const;

export default function Forms() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const toast = useToast();
  const [open, setOpen] = useState<FormRow>();
  const forms = useLoad(() => site.call<{ forms: FormRow[] }>('forms.list').then((r) => r.forms), [site.slug]);
  const pages = useLoad(() => site.call<{ pages: PageSummary[] }>('pages.list').then((r) => r.pages, () => []), [site.slug]);
  const mail = useLoad(() => (s.can('notifications.get') ? site.call<Notifications>('notifications.get') : Promise.resolve(null)), [site.slug]);
  const where = (f: FormRow) => [...new Set((pages.data ?? []).filter((p) => p.locale === site.locale && p.sections.some((x) => f.usedOn.includes(x))).map((p) => p.title))];
  const waiting = mail.data && mail.data.provider !== 'none' && s.can('leads.renotify') && mail.data.deliveries.failed + mail.data.deliveries.pending > 0;
  const nameOf = (id: string) => formName(t, id, forms.data?.find((f) => f.id === id)?.kind);
  const again = async () => {
    const r = await run(() => site.call<{ summary: { total: number; sent: number } }>('leads.renotify', { since: '2000-01-01T00:00:00Z' }), '');
    if (r) { toast(t('forms.sentAgain', { n: r.summary.sent, all: r.summary.total }), r.summary.sent === r.summary.total ? 'ok' : 'bad'); mail.reload(); }
  };
  return (
    <>
      <PageHead title={t('nav.forms')} sub={t('forms.sub')} />
      {mail.error ? <ErrorBox error={mail.error} onRetry={mail.reload} /> : mail.data && <LeadMail data={mail.data} nameOf={nameOf} reload={mail.reload} actions={waiting && <Btn small icon="send" onClick={again}>{t('forms.sendAgain')}</Btn>} />}
      <Card title={t('forms.all')} pad={false}>
        {forms.error ? <ErrorBox error={forms.error} onRetry={forms.reload} /> : !forms.data ? <Loading /> : !forms.data.length ? <Empty icon="form" title={t('forms.none')}>{t('forms.noneHint')}</Empty> : (
          <ul className="rows">{forms.data.map((f) => (
            <li key={f.id}><Tile kind="site" icon={f.kind === 'booking' ? 'calendar' : 'form'} size={40} />
              <span className="grow"><b className="block">{nameOf(f.id)}</b><span className="sub">{where(f).length ? t('forms.on', { pages: where(f) }) : t('forms.nowhere')}</span></span>
              <Btn small icon={s.can('forms.update') ? 'edit' : 'eye'} onClick={() => setOpen(f)}>{t(s.can('forms.update') ? 'common.edit' : 'common.open')}</Btn></li>
          ))}</ul>
        )}
      </Card>
      {open && <Edit form={open} onClose={() => setOpen(undefined)} onSaved={() => { setOpen(undefined); forms.reload(); }} />}
    </>
  );
}

function Edit({ form, onClose, onSaved }: { form: FormRow; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const { locale } = site;
  const can = s.can('forms.update');
  const mayOverwrite = useClash();
  const { errs, busy, create } = useCreate();
  const [was, setWas] = useState<FormDef>();
  const [f, setF] = useState<FormDef>();
  const load = useLoad(() => site.call<{ form: FormDef }>('forms.get', { id: form.id }).then((r) => { setWas(r.form); setF(r.form); return r.form; }), [form.id]);
  const { settings } = site.info!, main = settings.defaultLocale;
  /** What visitors read about the form that they sent, and what they read there while nothing is written. */
  const said = [['success', 'forms.success', siteText(locale, 'form.sent')], ['failure', 'forms.failure', failureText(undefined, locale, settings, (settings.business as { phone?: string } | undefined)?.phone)]] as const;
  /** The text in the language that is open; the other languages stay. */
  const put = (v: Localized | undefined, text: string): Localized => (typeof v === 'object' ? { ...v, [locale]: text } : locale === main ? text : { [main]: v ?? '', [locale]: text });
  const field = (i: number, patch: Partial<FormField>) => setF((x) => x && { ...x, fields: x.fields.map((y, j) => (j === i ? { ...y, ...patch } : y)) });
  const save = async () => {
    const mine = PARTS.filter((k) => !same(f![k], was![k]));
    // The command knows of no version, so what is stored now is compared with what this dialog read.
    const now = await site.call<{ form: FormDef }>('forms.get', { id: form.id }).then((r) => r.form, () => was!);
    if (mine.some((k) => !same(now[k], was![k])) && !(await mayOverwrite('form', form.id))) return;
    if (await create(() => site.call('forms.update', { id: form.id, patch: Object.fromEntries(mine.map((k) => [k, f![k]])) }), t('list.saved'))) onSaved();
  };
  return (
    <FormModal wide dirty={!same(f, was)} errs={errs} title={formName(t, form.id, form.kind)} onClose={onClose} footer={can && <Btn kind="pri" busy={busy} disabled={!f || same(f, was)} onClick={() => void save()}>{t('common.save')}</Btn>}>
      {load.error ? <ErrorBox error={load.error} onRetry={load.reload} /> : !f ? <Loading /> : <>
        <div className="tbl-w"><table className="tbl fold">
          <thead><tr><th>{t('forms.question')}</th><th>{t('forms.answer')}</th><th>{t('forms.must')}</th></tr></thead>
          <tbody>{f.fields.map((x, i) => x.type !== 'hidden' && (
            <tr key={x.name}>
              <td><input className="inp" aria-label={t('forms.questionN', { nr: i + 1 })} readOnly={!can} value={loc(x.label, locale)} onChange={(e) => field(i, { label: put(x.label, e.target.value) })} /></td>
              <td className="sub">{t('forms.type.' + x.type)}</td>
              <td><Switch on={!!x.required} disabled={!can} label={t('forms.mustOf', { name: loc(x.label, locale) })} onChange={(on) => field(i, { required: on })} /> <span className="only-phone sub">{t('forms.must')}</span></td>
            </tr>
          ))}</tbody>
        </table></div>
        <div className="grid g2">
          <Field label={t('forms.button')}><input className="inp" readOnly={!can} value={loc(f.submitLabel, locale)} onChange={(e) => setF({ ...f, submitLabel: put(f.submitLabel, e.target.value) })} /></Field>
        </div>
        <div className="grid g2">{said.map(([k, label, standard]) => (
          <Field key={k} label={t(label)}><textarea className="inp grows" rows={2} readOnly={!can} placeholder={standard} value={loc(f[k], locale)} onChange={(e) => setF({ ...f, [k]: put(f[k], e.target.value) })} /></Field>
        ))}</div>
        <p className="row wrap hint">{t('forms.embed')} <code>{form.embed}</code> <CopyBtn text={form.embed} /></p>
      </>}
    </FormModal>
  );
}
