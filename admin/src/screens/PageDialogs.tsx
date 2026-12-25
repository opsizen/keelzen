// The two ways to get a page: a new one, and a page in another language, which starts with the texts of the one that is there. And how one goes.
import { shownPath } from '../lib/address';
import { useTyped } from '../lib/editing';
import { langName, upper } from '../lib/langs';
import { slugOfNew, slugOfTranslation } from '../lib/pageTree';
import { useSite } from '../lib/session';
import { useI18n } from '../i18n';
import { FormModal, useCreate } from '../ui/FormModal';
import { Btn, Field, Switch, useLoad } from '../ui/kit';
import type { Command, Going } from '../ui/UndoBar';
import type { PageSummary } from './shared';
import './PageDialogs.css';

/** What stands before the last part of the address of a page. */
export const addressOf = (locale: string, main: string, parent?: { path: string | null }) => (parent ? `${parent.path ?? ''}/` : locale === main ? '/' : `/${locale}/`);

/** What deletes a page, and what to ask before: the same in the list and in its editor. */
export const deletion = (t: ReturnType<typeof useI18n>['t'], { id, title }: Pick<PageSummary, 'id' | 'title'>): [Command, Going] => [['pages.delete', { id }], { goes: [`page:${id}`], name: title, ask: t('pages.confirmDelete', { title }), also: (places) => t('pages.confirmDeleteUsed', { title, places }) }];

/** `under`: the page that the new one belongs to. */
export function CreatePage({ under, onClose, onDone }: { under?: PageSummary; onClose: () => void; onDone: (id: string) => void }) {
  const { t, lang } = useI18n();
  const site = useSite();
  const { locales, defaultLocale } = site.info!.settings;
  const { errs, busy, create } = useCreate(['title', 'slug', 'locale', 'parent']);
  const { form: f, set, dirty } = useTyped({ title: '', slug: '', locale: under?.locale ?? site.locale, parent: under?.id ?? '', on: false });
  const list = useLoad(() => site.call<{ pages: PageSummary[] }>('pages.list'), [site.slug]);
  const pages = list.data?.pages ?? [];
  const parents = pages.filter((x) => x.locale === f.locale && x.slug);
  const parent = under?.id === f.parent ? under : parents.find((x) => x.id === f.parent);
  const before = addressOf(f.locale, defaultLocale, parent);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await create(() => site.call<PageSummary>('pages.create', { title: f.title, ...(f.slug.trim() ? { slug: f.slug.trim() } : {}), locale: f.locale, status: f.on ? 'published' : 'draft', ...(f.parent ? { parent: f.parent } : {}) }), t('pages.created'));
    if (r) onDone(r.id);
  };
  return (
    <FormModal dirty={dirty} title={t('pages.new')} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form="create-page" busy={busy} disabled={!f.title}>{t('common.create')}</Btn>}>
      <form id="create-page" className="form" onSubmit={submit}>
        <Field label={t('pages.title')} error={errs.title}><input className="inp" required autoFocus maxLength={200} value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field label={t('pages.address')} hint={t('pages.addressNew', { address: shownPath(site.info, before + slugOfNew(pages, f.title, f.locale, f.parent)) })} error={errs.slug}><span className="addr"><span>{before}</span><input className="inp" spellCheck={false} autoCapitalize="off" value={f.slug} onChange={(e) => set({ slug: e.target.value })} /></span></Field>
        {locales.length > 1 && <Field label={t('common.language')} error={errs.locale}><select className="inp" value={f.locale} onChange={(e) => set({ locale: e.target.value, parent: '' })}>{locales.map((l) => <option key={l} value={l}>{upper(langName(l, lang), lang)}</option>)}</select></Field>}
        {(parents.length > 0 || parent) && <Field label={t('pages.parent')} error={errs.parent}><select className="inp" value={f.parent} onChange={(e) => set({ parent: e.target.value })}><option value="">{t('pages.parentNone')}</option>{parents.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select></Field>}
        <label className="check on-site"><span className="grow"><b>{t('pages.onSite')}</b><span className="hint">{t(f.on ? 'pages.onSiteYes' : 'pages.onSiteNo')}</span></span><Switch on={f.on} onChange={(on) => set({ on })} /></label>
      </form>
    </FormModal>
  );
}

export function TranslatePage({ page, locale, onClose, onDone }: { page: Pick<PageSummary, 'id' | 'title' | 'slug'>; locale: string; onClose: () => void; onDone: (id: string) => void }) {
  const { t, lang } = useI18n();
  const site = useSite();
  const { errs, busy, create } = useCreate(['title', 'slug']);
  const { form: f, set, dirty } = useTyped({ title: page.title, slug: '' });
  const list = useLoad(() => site.call<{ pages: PageSummary[] }>('pages.list'), [site.slug]);
  const made = slugOfTranslation(list.data?.pages ?? [], page.slug, page.id, locale);
  const before = addressOf(locale, site.info!.settings.defaultLocale, made.parent);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await create(() => site.call<PageSummary>('pages.translate', { id: page.id, locale, title: f.title, ...(f.slug.trim() ? { slug: f.slug.trim() } : {}) }), t('pages.translated'));
    if (r) onDone(r.id);
  };
  return (
    <FormModal dirty={dirty} title={t('pages.translateTo', { title: page.title, language: langName(locale, lang) })} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form="tr-page" busy={busy}>{t('pages.translate')}</Btn>}>
      <form id="tr-page" className="form" onSubmit={submit}>
        <p className="hint">{t('pages.translateHint')}</p>
        <Field label={t('pages.title')} error={errs.title}><input className="inp" autoFocus lang={locale} value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field label={t('pages.address')} hint={page.slug ? t('pages.addressNew', { address: shownPath(site.info, before + made.slug) }) : t('pages.addressHome')} error={errs.slug}><span className="addr"><span>{before}</span><input className="inp" spellCheck={false} autoCapitalize="off" value={f.slug} onChange={(e) => set({ slug: e.target.value })} /></span></Field>
      </form>
    </FormModal>
  );
}
