// Sites (instance admin): list, create, map/unmap domains, delete (type the slug to confirm).
import { useState } from 'react';
import { api } from '../lib/api';
import { useTyped } from '../lib/editing';
import { useSession } from '../lib/session';
import { siteHref } from '../lib/router';
import { useI18n } from '../i18n';
import { htmlPattern } from '../../../src/core/util';
import { FormModal, useCreate } from '../ui/FormModal';
import { Btn, Card, Empty, ErrorBox, Field, Loading, Modal, PageHead, useAction, useConfirm, useLoad } from '../ui/kit';

interface SiteRow { slug: string; name: string; createdAt: string; domains: string[] }

export default function Sites() {
  const { t, fmt } = useI18n();
  const s = useSession();
  const run = useAction();
  const confirm = useConfirm();
  const list = useLoad(() => api.call<{ sites: SiteRow[] }>('site.list'), []);
  const [creating, setCreating] = useState(false);
  const [domainFor, setDomainFor] = useState<SiteRow | null>(null);
  const [deleting, setDeleting] = useState<SiteRow | null>(null);
  const removeDomain = async (site: SiteRow, d: string) => {
    if (!(await confirm(t('sites.confirmUnmap', { domain: d }), { danger: true, ok: t('common.remove') }))) return;
    if (await run(() => api.call('site.domains.remove', { domain: d }, site.slug), t('sites.unmapped'))) list.reload();
  };
  return (
    <>
      <PageHead title={t('nav.sites')} sub={t('sites.sub')} actions={s.can('site.create') && <Btn kind="pri" icon="plus" onClick={() => setCreating(true)}>{t('sites.new')}</Btn>} />
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !list.data ? <Loading /> : list.data.sites.length === 0 ? (
        <Card><Empty icon="sites" title={t('sites.empty')} action={<Btn kind="pri" icon="plus" onClick={() => setCreating(true)}>{t('sites.new')}</Btn>}>{t('sites.emptyHint')}</Empty></Card>
      ) : (
        <Card pad={false}>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>{t('sites.name')}</th><th>{t('sites.domains')}</th><th className="hide-sm">{t('common.created')}</th><th /></tr></thead>
              <tbody>
                {list.data.sites.map((x) => (
                  <tr key={x.slug}>
                    <td><a href={siteHref(x.slug)}><b>{x.name}</b></a><div className="sub mono">{x.slug}</div></td>
                    <td>
                      <div className="chips">
                        {x.domains.map((d) => (
                          <span className="chip" key={d}>{d}{s.can('site.domains.remove') && <button type="button" aria-label={t('common.remove') + ' ' + d} onClick={() => removeDomain(x, d)}>×</button>}</span>
                        ))}
                        {s.can('site.domains.add') && <Btn small icon="plus" onClick={() => setDomainFor(x)}>{t('sites.addDomain')}</Btn>}
                      </div>
                    </td>
                    <td className="hide-sm sub">{fmt.dateOnly(x.createdAt)}</td>
                    <td className="num">
                      <a className="btn sm" href={siteHref(x.slug)}>{t('common.open')}</a>{' '}
                      {s.can('site.delete') && <Btn small kind="ghost" icon="trash" aria-label={t('common.delete')} onClick={() => setDeleting(x)} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {creating && <CreateSite onClose={() => setCreating(false)} onDone={() => { setCreating(false); list.reload(); }} />}
      {domainFor && <AddDomain site={domainFor} onClose={() => setDomainFor(null)} onDone={() => { setDomainFor(null); list.reload(); }} />}
      {deleting && <DeleteSite site={deleting} onClose={() => setDeleting(null)} onDone={() => { setDeleting(null); list.reload(); }} />}
    </>
  );
}

function CreateSite({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const { errs, busy, create } = useCreate(['name', 'slug', 'locales', 'currency', 'timezone', 'domain', 'domains']);
  const { form: f, set: change, dirty } = useTyped({ name: '', slug: '', locales: 'en', currency: '', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', domain: '', preset: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => change({ [k]: e.target.value });
  const slug = f.slug || f.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const locales = f.locales.split(/[\s,]+/).filter(Boolean);
    const currency = f.currency.trim().toUpperCase();
    if (await create(() => api.call('site.create', { slug, name: f.name, locales, ...(currency ? { currency } : {}), timezone: f.timezone, ...(f.preset ? { preset: f.preset } : {}), ...(f.domain ? { domains: [f.domain] } : {}) }), t('sites.created'))) onDone();
  };
  return (
    <FormModal dirty={dirty} title={t('sites.new')} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form="create-site" busy={busy} disabled={!f.name}>{t('common.create')}</Btn>}>
      <form id="create-site" className="form" onSubmit={submit}>
        <Field label={t('sites.name')} error={errs.name}><input className="inp" required value={f.name} onChange={set('name')} autoFocus /></Field>
        <Field label={t('sites.slug')} hint={t('sites.slugHint')} error={errs.slug}><input className="inp mono" value={f.slug} placeholder={slug} onChange={set('slug')} pattern={htmlPattern('[a-z0-9][a-z0-9-]{0,47}')} /></Field>
        <Field label={t('settings.locales')} hint={t('settings.localesHint')} error={errs.locales}><input className="inp" value={f.locales} onChange={set('locales')} /></Field>
        <div className="grid g2">
          <Field label={t('settings.currency')} hint={t('settings.currencyHint')} error={errs.currency}><input className="inp" value={f.currency} maxLength={3} onChange={set('currency')} /></Field>
          <Field label={t('settings.timezone')} error={errs.timezone}><input className="inp" value={f.timezone} onChange={set('timezone')} /></Field>
        </div>
        <Field label={t('sites.domainOptional')} error={errs.domain ?? errs.domains}><input className="inp" value={f.domain} placeholder="example.com" onChange={set('domain')} /></Field>
        <Field label={t('design.preset')}>
          <select className="inp" value={f.preset} onChange={set('preset')}>
            <option value="">{t('common.default')}</option>
            {['slate', 'ocean', 'forest', 'crimson', 'luxe', 'heritage', 'violet', 'mono'].map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </Field>
      </form>
    </FormModal>
  );
}

function AddDomain({ site, onClose, onDone }: { site: SiteRow; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const { errs, busy, create } = useCreate(['domain']);
  const [d, setD] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await create(() => api.call('site.domains.add', { domain: d.trim() }, site.slug), t('sites.mapped'))) onDone();
  };
  return (
    <FormModal dirty={!!d.trim()} title={t('sites.addDomainTo', { site: site.name })} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form="add-domain" busy={busy} disabled={!d.trim()}>{t('common.add')}</Btn>}>
      <form id="add-domain" className="form" onSubmit={submit}>
        <Field label={t('sites.domain')} hint={t('sites.domainHint')} error={errs.domain}><input className="inp" autoFocus value={d} onChange={(e) => setD(e.target.value)} placeholder="www.example.com" /></Field>
      </form>
    </FormModal>
  );
}

function DeleteSite({ site, onClose, onDone }: { site: SiteRow; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const run = useAction();
  const [c, setC] = useState('');
  return (
    <Modal title={t('sites.deleteTitle', { site: site.name })} onClose={onClose}
      footer={<><Btn onClick={onClose}>{t('common.cancel')}</Btn><Btn kind="bad" icon="trash" disabled={c !== site.slug} onClick={async () => { if (await run(() => api.call('site.delete', { slug: site.slug, confirm: c }), t('sites.deleted'))) onDone(); }}>{t('common.delete')}</Btn></>}>
      <p className="alert bad">{t('sites.deleteWarn')}</p>
      <Field label={t('sites.typeSlug', { slug: site.slug })}><input className="inp mono" autoFocus value={c} onChange={(e) => setC(e.target.value)} /></Field>
    </Modal>
  );
}
