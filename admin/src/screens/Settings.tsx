// Settings: site name, tagline, logo, icon, locales, default locale, time zone, currency, closing line and profile links of the footer,
// texts of the 404 page, fade between pages (site.update merge patch).
import { useState } from 'react';
import { ApiError, hasScope } from '../lib/api';
import { useSaveSettings, useTyped, useUnsaved } from '../lib/editing';
import { cleanHref } from '../lib/sectionText';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { Btn, Card, Field, FieldGroup, PageHead, fieldErrors, useAction, useToast } from '../ui/kit';
import { PictureInput } from '../ui/Pictures';
import { loc, type Localized } from './shared';
import { t as siteText, textFor } from '../../../src/i18n';

/** The texts of the 404 page, with the key of the standard one and of the label. */
const NOT_FOUND = [['title', 'not_found.title', 'settings.notFoundTitle'], ['text', 'not_found.body', 'settings.notFoundText'], ['button', 'not_found.back', 'settings.notFoundButton']] as const;

export default function Settings() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const toast = useToast();
  const st = site.info!.settings;
  const logo = (st.logo ?? {}) as { src?: string; alt?: string };
  const note = (st.footer as { note?: Localized } | undefined)?.note ?? null; // null: the standard line
  const { title = '', text = '', button = '' } = (st.notFound ?? {}) as { title?: Localized; text?: Localized; button?: Localized };
  const sameAs = (st.business as { sameAs?: string[] } | undefined)?.sameAs ?? [];
  const canEdit = hasScope(s.me.scopes, 'design');
  // The tagline holds every language, so that choosing another one keeps what was typed.
  const { form: f, set, dirty, clash, saved } = useTyped({ logo: logo.src ?? '', logoAlt: logo.alt ?? '', icon: String(st.icon ?? ''), name: st.name, tagline: (st.tagline ?? '') as Localized, locales: st.locales.join(', '), defaultLocale: st.defaultLocale, timezone: st.timezone, currency: st.currency ?? '', note, notFound: { title, text, button }, pageTransitions: !!st.pageTransitions, profiles: sameAs.join('\n') });
  useUnsaved(dirty);
  const update = useSaveSettings(clash);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const locales = f.locales.split(/[\s,]+/).filter(Boolean);
  const zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  // A text changed in the open language. The first change on a site with several keeps the text that all of them had for the others.
  const change = (v: Localized | null, text: string): Localized => (st.locales.length < 2 ? text : { ...(typeof v === 'string' ? Object.fromEntries(st.locales.map((l) => [l, v])) : v), [site.locale]: text });
  const notFound = () => {
    const texts = Object.entries(f.notFound).map(([key, v]) => [key, (typeof v === 'string' ? [v] : Object.values(v)).some((x) => x.trim()) ? v : null] as const);
    return texts.some(([, v]) => v !== null) ? Object.fromEntries(texts) : null;
  };
  const profileLinks = () => f.profiles.split('\n').map((x) => x.trim()).filter(Boolean).map((address) => {
    const href = cleanHref(address);
    if (!/^https?:\/\/./i.test(href)) throw new ApiError({ code: 'invalid_input', message: t('settings.profilesBad', { address }), field: 'business.sameAs' });
    return href;
  });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await run(async () => {
      try {
        const links = profileLinks();
        return await update({ name: f.name, tagline: f.tagline || null, logo: { src: f.logo || null, alt: f.logoAlt.trim() || null }, icon: f.icon || null, locales, defaultLocale: f.defaultLocale, timezone: f.timezone, currency: f.currency.trim().toUpperCase() || null, footer: { note: f.note }, notFound: notFound(), pageTransitions: f.pageTransitions || null, business: { sameAs: links.length ? links : null } });
      } catch (x) { setErrs(fieldErrors(x, t)); throw x; }
    }, '');
    setBusy(false);
    if (r) { setErrs({}); saved(f); toast(t('common.saved')); site.reload(); }
  };
  return (
    <>
      <PageHead title={t('nav.settings')} sub={t('settings.sub')} />
      <Card>
        <form className="form narrow" onSubmit={save}>
          <fieldset disabled={!canEdit}>
            <Field label={t('sites.name')} error={errs['patch.name'] || errs.name}><input className="inp" required maxLength={120} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
            <Field label={t('settings.tagline')} hint={t('settings.taglineHint', { locale: site.locale.toUpperCase() })}><input className="inp" value={loc(f.tagline, site.locale)} onChange={(e) => set({ tagline: typeof f.tagline === 'string' ? e.target.value : { ...f.tagline, [site.locale]: e.target.value } })} /></Field>
            <div className="grid g2">
              <FieldGroup label={t('settings.logo')}>
                <PictureInput label={t('settings.logo')} readOnly={!canEdit} value={f.logo} onChange={(x) => set({ logo: x })} onPick={(p) => { if (p.alt) set({ logoAlt: p.alt }); }} />
                {f.logo && <input className="inp" aria-label={t('pic.alt')} placeholder={t('pic.alt')} value={f.logoAlt} onChange={(e) => set({ logoAlt: e.target.value })} />}
                <span className="hint">{t('settings.logoHint')}</span>
              </FieldGroup>
              <FieldGroup label={t('settings.icon')} error={errs.icon}>
                <PictureInput label={t('settings.icon')} types={['image/png', 'image/svg+xml']} readOnly={!canEdit} value={f.icon} onChange={(x) => set({ icon: x })} />
                <span className="hint">{t('settings.iconHint')}</span>
              </FieldGroup>
            </div>
            <div className="grid g2">
              <Field label={t('settings.locales')} hint={t('settings.localesHint')} error={errs['patch.locales'] || errs.locales}><input className="inp" value={f.locales} onChange={(e) => set({ locales: e.target.value })} /></Field>
              <Field label={t('settings.defaultLocale')} error={errs.defaultLocale}>
                <select className="inp" value={f.defaultLocale} onChange={(e) => set({ defaultLocale: e.target.value })}>{locales.map((l) => <option key={l}>{l}</option>)}</select>
              </Field>
              <Field label={t('settings.timezone')} error={errs.timezone}>
                <input className="inp" list="tz-list" value={f.timezone} onChange={(e) => set({ timezone: e.target.value })} />
                <datalist id="tz-list">{zones.map((z) => <option key={z} value={z} />)}</datalist>
              </Field>
              <Field label={t('settings.currency')} hint={t('settings.currencyHint')} error={errs.currency}><input className="inp" maxLength={3} value={f.currency} onChange={(e) => set({ currency: e.target.value })} /></Field>
            </div>
            <FieldGroup label={t('settings.closingLine')} error={Object.entries(errs).find(([k]) => k.startsWith('footer.note'))?.[1]}>
              <label className="check"><input type="checkbox" checked={f.note === null} onChange={(e) => set({ note: e.target.checked ? null : `© {year} ${f.name}` })} />{t('settings.closingLineStandard')}</label>
              {f.note !== null && <input className="inp" aria-label={t('settings.closingLine')} value={loc(f.note, site.locale)} onChange={(e) => set({ note: change(f.note, e.target.value) })} />}
              {f.note !== null && <span className="hint">{t('settings.closingLineHint', { locale: site.locale.toUpperCase() })}</span>}
            </FieldGroup>
            <FieldGroup label={t('settings.notFound')} hint={t('settings.notFoundHint', { locale: site.locale.toUpperCase() })} error={Object.entries(errs).find(([k]) => k.startsWith('notFound'))?.[1]}>
              {NOT_FOUND.map(([key, standard, label]) => <input key={key} className="inp" aria-label={t(label)} placeholder={`${t(label)}: ${siteText(site.locale, standard)}`} value={textFor(f.notFound[key], site.locale)} onChange={(e) => set({ notFound: { ...f.notFound, [key]: change(f.notFound[key], e.target.value) } })} />)}
            </FieldGroup>
            <Field label={t('settings.profiles')} hint={t('settings.profilesHint')} error={Object.entries(errs).find(([k]) => k.startsWith('business.sameAs'))?.[1]}><textarea className="inp" rows={3} value={f.profiles} onChange={(e) => set({ profiles: e.target.value })} /></Field>
            <FieldGroup label={t('settings.pages')}>
              <label className="check"><input type="checkbox" checked={f.pageTransitions} onChange={(e) => set({ pageTransitions: e.target.checked })} />{t('settings.pageTransitions')}</label>
              <span className="hint">{t('settings.pageTransitionsHint')}</span>
            </FieldGroup>
            <div className="row"><Btn kind="pri" type="submit" busy={busy}>{t('common.save')}</Btn></div>
            <p className="hint">{t('settings.draftNote')}</p>
          </fieldset>
        </form>
      </Card>
    </>
  );
}
