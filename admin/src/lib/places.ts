// Lists for the settings of a site, with names in the language of the admin: languages, currencies and time zones.
import { dateTag, tagOf } from '../i18n';
import { langName, upper } from './langs';

export { LANGUAGES, isLanguage, languageFor } from '../../../src/i18n/offered';

export const languageNames = (lang: string) => (code: string) => upper(langName(code, lang), lang);
export function currencyNames(lang: string): (code: string) => string {
  let list: Intl.DisplayNames | undefined;
  try { list = new Intl.DisplayNames([tagOf(lang)], { type: 'currency' }); } catch { /* a browser without the names shows the codes */ }
  return (code) => { try { return upper(list?.of(code) ?? code, lang); } catch { return code; } };
}

const all = (kind: 'currency' | 'timeZone'): string[] => { try { return Intl.supportedValuesOf(kind); } catch { return []; } };
export const currencies = () => all('currency');
export const timeZones = () => all('timeZone');
/** The time there now; undefined: there is no such zone. */
export function timeIn(zone: string, lang: string): string | undefined {
  try { return new Intl.DateTimeFormat(dateTag(lang), { timeStyle: 'short', timeZone: zone }).format(new Date()); } catch { return undefined; }
}
/** The host name in what somebody pasted: "https://www.example.com/shop" is "www.example.com". */
export const hostOf = (typed: string) => typed.trim().replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '').toLowerCase();
