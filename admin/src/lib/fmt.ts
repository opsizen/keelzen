// Formatting with the current site's time zone and currency, in the user's UI language.
import { useMemo } from 'react';
import { makeFmt, useI18n } from '../i18n';
import { useSite } from './session';

export function useSiteFmt() {
  const { lang } = useI18n();
  const s = useSite();
  return useMemo(() => makeFmt(lang, { timeZone: s.info?.settings.timezone, currency: s.info?.settings.currency }), [lang, s.info?.settings.timezone, s.info?.settings.currency]);
}
