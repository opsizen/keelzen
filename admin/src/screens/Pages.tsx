// Pages: one row per translation group, one column per locale (translation status), create, translate, delete.
import { useState } from 'react';
import { useSession, useSite } from '../lib/session';
import { useTyped } from '../lib/editing';
import { goSaved, siteHref } from '../lib/router';
import { useT } from '../i18n';
import { FormModal, useCreate } from '../ui/FormModal';
import { Btn, Card, Empty, ErrorBox, Field, Icon, Loading, PageHead, Tag, useAction, useConfirm, useLoad } from '../ui/kit';
import { translationMatrix, type PageSummary } from './shared';

export default function Pages() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const confirm = useConfirm();
  const locales = site.info!.settings.locales;
  const pages = useLoad(() => site.call<{ pages: PageSummary[] }>('pages.list'), [site.slug]);
  const [creating, setCreating] = useState(false);
  const [translating, setTranslating] = useState<{ page: PageSummary; locale: string } | null>(null);
  const [q, setQ] = useState('');
  const del = async (p: PageSummary) => {
    if (!(await confirm(t('pages.confirmDelete', { title: p.title }), { danger: true, ok: t('common.delete') }))) return;
    if (await run(() => site.call('pages.delete', { id: p.id }), t('pages.deleted'))) pages.reload();
  };
  const rows = pages.data ? translationMatrix(pages.data.pages, locales).filter((r) => !q || Object.values(r.byLocale).some((p) => p && (p.title + ' ' + (p.path ?? '') + ' ' + p.id).toLowerCase().includes(q.toLowerCase()))) : [];
  return (
    <>
      <PageHead title={t('nav.pages')} sub={t('pages.sub')} actions={s.can('pages.create') && <Btn kind="pri" icon="plus" onClick={() => setCreating(true)}>{t('pages.new')}</Btn>} />
      {pages.error ? <ErrorBox error={pages.error} onRetry={pages.reload} /> : !pages.data ? <Loading /> : pages.data.pages.length === 0 ? (
        <Card><Empty icon="page" title={t('pages.empty')}>{t('pages.emptyHint')}</Empty></Card>
      ) : (
        <Card pad={false} title={<input className="inp sm" type="search" placeholder={t('common.filter')} aria-label={t('common.filter')} value={q} onChange={(e) => setQ(e.target.value)} />}>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr>{locales.map((l) => <th key={l}>{l.toUpperCase()}{l === site.info!.settings.defaultLocale ? ` · ${t('common.default')}` : ''}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.group}>
                    {locales.map((l) => {
                      const p = r.byLocale[l];
                      const src = Object.values(r.byLocale).find(Boolean)!;
                      return (
                        <td key={l}>
                          {p ? (
                            <div className="cell-page">
                              <a href={siteHref(site.slug, 'pages', p.id)}><b>{p.title}</b></a>
                              <div className="sub mono">{p.path ?? '—'}</div>
                              <div className="row">
                                <Tag kind={p.status === 'published' ? 'ok' : 'mute'}>{t('status.' + p.status)}</Tag>
                                <span className="sub">{t('pages.sectionsCount', { n: p.sections.length })}</span>
                                {s.can('pages.delete') && <button type="button" className="icon-btn" aria-label={t('common.delete') + ' ' + p.title} onClick={() => del(p)}><Icon name="trash" size={15} /></button>}
                              </div>
                            </div>
                          ) : s.can('pages.translate') ? (
                            <Btn small icon="plus" onClick={() => setTranslating({ page: src, locale: l })}>{t('pages.translate')}</Btn>
                          ) : <Tag kind="warn">{t('pages.missing')}</Tag>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {creating && <CreatePage onClose={() => setCreating(false)} onDone={(id) => { setCreating(false); goSaved(siteHref(site.slug, 'pages', id)); }} />}
      {translating && <TranslatePage {...translating} onClose={() => setTranslating(null)} onDone={(id) => { setTranslating(null); goSaved(siteHref(site.slug, 'pages', id)); }} />}
    </>
  );
}

const slugify = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u0111/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

function CreatePage({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const t = useT();
  const site = useSite();
  const { errs, busy, create } = useCreate(['title', 'slug', 'locale', 'seo.description']);
  const { form: f, set, dirty } = useTyped({ title: '', slug: '', locale: site.locale, status: 'draft', description: '' });
  const slug = f.slug || slugify(f.title);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await create(() => site.call<PageSummary>('pages.create', { title: f.title, slug, locale: f.locale, status: f.status, ...(f.description ? { seo: { description: f.description } } : {}) }), t('pages.created'));
    if (r) onDone(r.id);
  };
  return (
    <FormModal dirty={dirty} title={t('pages.new')} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form="create-page" busy={busy} disabled={!f.title}>{t('common.create')}</Btn>}>
      <form id="create-page" className="form" onSubmit={submit}>
        <Field label={t('pages.title')} error={errs.title}><input className="inp" required autoFocus value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field label={t('pages.slug')} hint={t('pages.slugNewHint')} error={errs.slug}><input className="inp mono" value={f.slug} placeholder={slug} onChange={(e) => set({ slug: e.target.value })} /></Field>
        <div className="grid g2">
          <Field label={t('common.language')} error={errs.locale}>
            <select className="inp" value={f.locale} onChange={(e) => set({ locale: e.target.value })}>{site.info!.settings.locales.map((l) => <option key={l}>{l}</option>)}</select>
          </Field>
          <Field label={t('common.status')}>
            <select className="inp" value={f.status} onChange={(e) => set({ status: e.target.value })}><option value="draft">{t('status.draft')}</option><option value="published">{t('status.published')}</option></select>
          </Field>
        </div>
        <Field label={t('seo.description')} hint={t('seo.descriptionHint')} error={errs['seo.description']}><textarea className="inp" rows={2} maxLength={400} value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field>
      </form>
    </FormModal>
  );
}

function TranslatePage({ page, locale, onClose, onDone }: { page: PageSummary; locale: string; onClose: () => void; onDone: (id: string) => void }) {
  const t = useT();
  const site = useSite();
  const { errs, busy, create } = useCreate(['title', 'slug']);
  const { form: f, set, dirty } = useTyped({ title: page.title, slug: page.slug });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await create(() => site.call<PageSummary>('pages.translate', { id: page.id, locale, ...f }), t('pages.translated'));
    if (r) onDone(r.id);
  };
  return (
    <FormModal dirty={dirty} title={t('pages.translateTo', { title: page.title, locale: locale.toUpperCase() })} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form="tr-page" busy={busy}>{t('pages.translate')}</Btn>}>
      <form id="tr-page" className="form" onSubmit={submit}>
        <p className="hint">{t('pages.translateHint')}</p>
        <Field label={t('pages.title')} error={errs.title}><input className="inp" autoFocus value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field label={t('pages.slug')} hint={t('pages.slugHint')} error={errs.slug}><input className="inp mono" value={f.slug} onChange={(e) => set({ slug: e.target.value })} /></Field>
      </form>
    </FormModal>
  );
}
