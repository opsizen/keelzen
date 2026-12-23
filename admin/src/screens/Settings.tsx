// Settings: site name, tagline, logo, icon, locales, default locale, time zone, currency (site.update merge patch).
import { useState } from 'react';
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
  const [f, setF] = useState({ logo: logo.src ?? '', logoAlt: logo.alt ?? '', icon: String(st.icon ?? ''), name: st.name, tagline: loc(st.tagline as Localized | undefined, site.locale), locales: st.locales.join(', '), defaultLocale: st.defaultLocale, timezone: st.timezone, currency: st.currency });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const locales = f.locales.split(/[\s,]+/).filter(Boolean);
  const zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const tagline = typeof st.tagline === 'object' && st.tagline ? { ...(st.tagline as Record<string, string>), [site.locale]: f.tagline } : f.tagline || null;
    const r = await run(async () => {
      try {
        return await site.call('site.update', { patch: { name: f.name, tagline, logo: { src: f.logo || null, alt: f.logoAlt.trim() || null }, icon: f.icon || null, locales, defaultLocale: f.defaultLocale, timezone: f.timezone, currency: f.currency.toUpperCase() } });
      } catch (x) { setErrs(fieldErrors(x)); throw x; }
    });
    setBusy(false);
    if (r) { setErrs({}); site.reload(); }
  };
  return (
    <>
      <PageHead title={t('nav.settings')} sub={t('settings.sub')} />
      <Card>
        <form className="form narrow" onSubmit={save}>
          <fieldset disabled={!canEdit}>
            <Field label={t('sites.name')} error={errs['patch.name'] || errs.name}><input className="inp" required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label={t('settings.tagline')} hint={t('settings.taglineHint', { locale: site.locale.toUpperCase() })}><input className="inp" value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} /></Field>
            <div className="grid g2">
              <FieldGroup label={t('settings.logo')}>
                <PictureInput label={t('settings.logo')} readOnly={!canEdit} value={f.logo} onChange={(x) => setF((v) => ({ ...v, logo: x }))} onPick={(p) => setF((v) => ({ ...v, logoAlt: p.alt || v.logoAlt }))} />
                {f.logo && <input className="inp" aria-label={t('pic.alt')} placeholder={t('pic.alt')} value={f.logoAlt} onChange={(e) => setF({ ...f, logoAlt: e.target.value })} />}
                <span className="hint">{t('settings.logoHint')}</span>
              </FieldGroup>
              <FieldGroup label={t('settings.icon')} error={errs.icon}>
                <PictureInput label={t('settings.icon')} types={['image/png', 'image/svg+xml']} readOnly={!canEdit} value={f.icon} onChange={(x) => setF((v) => ({ ...v, icon: x }))} />
                <span className="hint">{t('settings.iconHint')}</span>
              </FieldGroup>
            </div>
            <div className="grid g2">
              <Field label={t('settings.locales')} hint={t('settings.localesHint')} error={errs['patch.locales'] || errs.locales}><input className="inp" value={f.locales} onChange={(e) => setF({ ...f, locales: e.target.value })} /></Field>
              <Field label={t('settings.defaultLocale')} error={errs.defaultLocale}>
                <select className="inp" value={f.defaultLocale} onChange={(e) => setF({ ...f, defaultLocale: e.target.value })}>{locales.map((l) => <option key={l}>{l}</option>)}</select>
              </Field>
              <Field label={t('settings.timezone')} error={errs.timezone}>
                <input className="inp" list="tz-list" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} />
                <datalist id="tz-list">{zones.map((z) => <option key={z} value={z} />)}</datalist>
              </Field>
              <Field label={t('settings.currency')} hint="USD, EUR, VND…" error={errs.currency}><input className="inp" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} /></Field>
            </div>
            <div className="row"><Btn kind="pri" type="submit" busy={busy}>{t('common.save')}</Btn></div>
            <p className="hint">{t('settings.draftNote')}</p>
          </fieldset>
        </form>
      </Card>
    </>
  );
}
