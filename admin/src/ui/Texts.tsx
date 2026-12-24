// A short text in each language of the site: a field for each. An empty one shows what visitors of that language read instead, chosen as the site does it.
import type { ReactNode } from 'react';
import { langName } from '../lib/langs';
import { useSite } from '../lib/session';
import { useI18n } from '../i18n';
import { pick } from '../../../src/i18n';
import { Field } from './kit';

/** `hint` stands under the last field, `error` under the first. */
export function Texts({ value, onChange, hint, error }: { value: Record<string, string>; onChange: (value: Record<string, string>) => void; hint?: ReactNode; error?: string }) {
  const { t, lang } = useI18n();
  const { locales, defaultLocale } = useSite().info!.settings;
  const written = Object.fromEntries(Object.entries(value).filter(([, x]) => x.trim()));
  return <>{locales.map((l) => (
    <Field key={l} label={locales.length > 1 ? t('business.textIn', { locale: langName(l, lang) }) : t('business.text')} hint={l === locales.at(-1) ? hint : undefined} error={l === locales[0] ? error : undefined}>
      <input className="inp" lang={l} value={value[l] ?? ''} placeholder={pick(written, l, defaultLocale)} onChange={(e) => onChange({ ...value, [l]: e.target.value })} />
    </Field>
  ))}</>;
}
