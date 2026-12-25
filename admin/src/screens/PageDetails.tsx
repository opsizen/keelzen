// What belongs to a page as a whole: its name, address and place, whether it is on the website, and how search engines and chats show it.
import { useLayoutEffect, useRef } from 'react';
import { toMarked } from '../lib/focus';
import { langName, upper } from '../lib/langs';
import { below } from '../lib/pageTree';
import { statusOf, type Shown } from '../lib/records';
import { siteHref } from '../lib/router';
import { useSession, useSite } from '../lib/session';
import { useI18n } from '../i18n';
import { Btn, Field, FieldGroup, Switch, useLoad } from '../ui/kit';
import { StillShown } from '../ui/parts';
import { PictureInput } from '../ui/Pictures';
import { roomFor, TEXT_MAX } from '../lib/seo';
import { Serp } from '../ui/Serp';
import { SHARE_TYPES } from '../../../src/core/media';
import { addressOf } from './PageDialogs';
import type { InLanguage, PageSummary } from './shared';

export interface PageFull {
  id: string; locale: string; slug: string; title: string; status: 'draft' | 'published'; path: string | null; group: string; sections: string[]; parent?: string; updatedAt: string;
  navTitle?: string; seo: { title?: string; description?: string; image?: string; noindex?: boolean; [k: string]: unknown };
  translations: (InLanguage & { path: string | null })[]; sectionOutlines: { id: string; exists: boolean }[];
}
export const pageForm = (p: PageFull) => ({ title: p.title, slug: p.slug, status: p.status as Shown, parent: p.parent ?? '', navTitle: p.navTitle ?? '', seoTitle: p.seo.title ?? '', description: p.seo.description ?? '', image: p.seo.image ?? '', noindex: !!p.seo.noindex });
export type PageForm = ReturnType<typeof pageForm>;
/** What pages.update gets for a form. */
export const pagePatch = (f: PageForm) => ({
  title: f.title, slug: f.slug, status: statusOf(f.status), parent: f.parent || null, navTitle: f.navTitle || null,
  seo: { title: f.seoTitle || null, description: f.description || null, image: f.image || null, noindex: f.noindex || null },
});

export function PageDetails({ page: p, form: f, elsewhere, set, errs, readOnly, onSubmit, onDelete, onTranslate }: { page: PageFull; form: PageForm; elsewhere: InLanguage[]; set: (patch: Partial<PageForm>) => void; errs: Record<string, string>; readOnly: boolean; onSubmit: (e: React.FormEvent) => void; onDelete?: () => void; onTranslate?: (locale: string) => void }) {
  const { t, lang } = useI18n();
  const s = useSession();
  const site = useSite();
  const { locales, name } = site.info!.settings;
  const list = useLoad(() => site.call<{ pages: PageSummary[] }>('pages.list'), [site.slug]);
  const pages = list.data?.pages ?? [];
  const parents = pages.filter((x) => x.locale === p.locale && x.id !== p.id && !below(pages, p.id, x.id) && x.slug);
  const parent = f.parent && pages.find((x) => x.id === f.parent);
  const before = addressOf(p.locale, site.info!.settings.defaultLocale, parent || undefined);
  const template = !f.slug && !f.parent ? (f.title === name ? '%site' : '%site | %s') : (site.info!.settings.seo as { titleTemplate?: string } | undefined)?.titleTemplate ?? '%s | %site';
  const box = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => { if (Object.keys(errs).length) toMarked(box.current); }, [errs]);
  return (
    <form ref={box} className="box stack sec" onSubmit={onSubmit}>
      <fieldset disabled={readOnly}>
        <label className="check on-site"><span className="grow"><b>{t('pages.onSite')}</b><span className="hint">{t(f.status === 'published' ? 'pages.onSiteYes' : 'pages.onSiteNo')}</span></span><Switch on={f.status === 'published'} onChange={(on) => set({ status: on ? 'published' : 'draft' })} /></label>
        <StillShown at={elsewhere} is={f.status} onChange={(status) => set({ status })} />
        <Field label={t('pages.title')} error={errs.title}><input className="inp" required maxLength={200} value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field label={t('pages.address')} hint={t(p.slug ? 'pages.addressHint' : 'pages.addressHome')} error={errs.slug}><span className="addr"><span title={before}>{before}</span><input className="inp" value={f.slug} spellCheck={false} autoCapitalize="off" onChange={(e) => set({ slug: e.target.value })} /></span></Field>
        {list.data && (f.parent || (p.slug && parents.length > 0)) && <Field label={t('pages.parent')} error={errs.parent}><select className="inp" value={f.parent} onChange={(e) => set({ parent: e.target.value })}><option value="">{t('pages.parentNone')}</option>{parents.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select></Field>}
        <Field label={t('pages.navTitle')} hint={t('pages.navTitleHint')} error={errs.navTitle}><input className="inp" maxLength={60} value={f.navTitle} placeholder={f.title} onChange={(e) => set({ navTitle: e.target.value })} /></Field>
      </fieldset>
      <h3>{t('write.google')}</h3>
      <Serp path={before + f.slug} title={f.seoTitle || template.replace(/%site|%s/g, (m) => (m === '%site' ? name : f.title))} text={f.description || t('pages.noDescription')} />
      <fieldset disabled={readOnly}>
        <Field label={t('pages.findText')} hint={t('seo.count', roomFor(f.description, TEXT_MAX, p.locale))} error={errs['seo.description']}><textarea className="inp grows" rows={3} maxLength={400} value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field>
        <Field label={t('pages.findTitle')} hint={t('pages.findTitleHint')} error={errs['seo.title']}><input className="inp" maxLength={200} value={f.seoTitle} placeholder={f.title} onChange={(e) => set({ seoTitle: e.target.value })} /></Field>
        <FieldGroup label={t('pages.shareImage')} hint={t('pages.shareImageHint')} error={errs['seo.image']}><PictureInput url types={SHARE_TYPES} label={t('pages.shareImage')} readOnly={readOnly} value={f.image} onChange={(image) => set({ image })} /></FieldGroup>
        <label className="check"><input type="checkbox" checked={f.noindex} onChange={(e) => set({ noindex: e.target.checked })} />{t('pages.noFind')}</label>
      </fieldset>
      {locales.length > 1 && (
        <div className="field">
          <span className="lbl">{t('pages.languages')}</span>
          <ul className="rows flush">{locales.filter((l) => l !== p.locale).map((l) => {
            const other = p.translations.find((x) => x.locale === l);
            return <li key={l}><span className="grow">{upper(langName(l, lang), lang)}</span>{other ? <a className="btn sm" href={siteHref(site.slug, 'pages', other.id)}>{t('common.open')}</a> : onTranslate && s.can('pages.translate') ? <Btn small icon="plus" onClick={() => onTranslate(l)}>{t('pages.translate')}</Btn> : <span className="sub">{t('pages.missing')}</span>}</li>;
          })}</ul>
        </div>
      )}
      <p className="sub">{t('pages.id', { id: p.id })}</p>
      {onDelete && <div><Btn kind="bad" icon="trash" small onClick={onDelete}>{t('pages.delete')}</Btn></div>}
      <button type="submit" hidden />
    </form>
  );
}
