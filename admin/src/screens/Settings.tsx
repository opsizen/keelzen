// Settings: site name, tagline, logo, icon, locales, default locale, time zone, currency (site.update merge patch).
import { useState } from 'react';
import { useTyped, useUnsaved } from '../lib/editing';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { Btn, Card, Field, FieldGroup, PageHead, fieldErrors, useAction } from '../ui/kit';
import { PictureInput } from '../ui/Pictures';
import { loc, type Localized } from './shared';

export default function Settings() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const st = site.info!.settings;
  const logo = (st.logo ?? {}) as { src?: string; alt?: string };
  const canEdit = s.can('site.update');
  // The tagline holds every language, so that choosing another one keeps what was typed.
  const { form: f, set, dirty, saved } = useTyped({ logo: logo.src ?? '', logoAlt: logo.alt ?? '', icon: String(st.icon ?? ''), name: st.name, tagline: (st.tagline ?? '') as Localized, locales: st.locales.join(', '), defaultLocale: st.defaultLocale, timezone: st.timezone, currency: st.currency });
  useUnsaved(dirty);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const locales = f.locales.split(/[\s,]+/).filter(Boolean);
  const zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await run(async () => {
      try {
        return await site.call('site.update', { patch: { name: f.name, tagline: f.tagline || null, logo: { src: f.logo || null, alt: f.logoAlt.trim() || null }, icon: f.icon || null, locales, defaultLocale: f.defaultLocale, timezone: f.timezone, currency: f.currency.toUpperCase() } });
      } catch (x) { setErrs(fieldErrors(x)); throw x; }
    });
    setBusy(false);
    if (r) { setErrs({}); saved(f); site.reload(); }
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
              <Field label={t('settings.currency')} hint="USD, EUR, VND…" error={errs.currency}><input className="inp" maxLength={3} value={f.currency} onChange={(e) => set({ currency: e.target.value })} /></Field>
            </div>
            <div className="row"><Btn kind="pri" type="submit" busy={busy}>{t('common.save')}</Btn></div>
            <p className="hint">{t('settings.draftNote')}</p>
          </fieldset>
        </form>
      </Card>
    </>
  );
}
