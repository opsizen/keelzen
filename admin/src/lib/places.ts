// Lists for the settings of a site, with names in the language of the admin: languages, currencies and time zones.
import { tagOf } from '../i18n';
import { langName, upper } from './langs';

/** The languages that are offered by name; any other one goes in by its code. */
export const LANGUAGES = ['en', 'es', 'es-MX', 'fr', 'de', 'pt', 'pt-BR', 'it', 'nl', 'ca', 'pl', 'cs', 'sk', 'sl', 'hr', 'sr', 'hu', 'ro', 'bg', 'el', 'sv', 'da', 'nb', 'fi', 'et', 'lv', 'lt', 'uk', 'ru', 'tr', 'he', 'ar', 'fa', 'ur', 'hi', 'bn', 'pa', 'gu', 'mr', 'ta', 'te', 'th', 'vi', 'km', 'lo', 'my', 'id', 'ms', 'tl', 'zh', 'zh-TW', 'ja', 'ko', 'sw', 'am', 'so', 'ht'];
/** What the server takes: "en", "vi", "es-MX". */
export const isLanguage = (code: string) => /^[a-z]{2,3}(-[A-Z]{2})?$/.test(code);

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
  try { return new Intl.DateTimeFormat(tagOf(lang), { timeStyle: 'short', timeZone: zone }).format(new Date()); } catch { return undefined; }
}
/** The host name in what somebody pasted: "https://www.example.com/shop" is "www.example.com". */
export const hostOf = (typed: string) => typed.trim().replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '').toLowerCase();
