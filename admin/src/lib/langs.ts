// Names of the languages of a site, and values one after the other, in the language of the admin.
import { tagOf } from '../i18n';

// The browser takes long to make a format: one for each language.
const names = new Map<string, Intl.DisplayNames>();

/** As within a sentence. */
export function langName(locale: string, lang: string): string {
  try {
    const of = names.get(lang) ?? new Intl.DisplayNames([tagOf(lang)], { type: 'language' });
    names.set(lang, of);
    const name = of.of(locale) ?? locale;
    // In Vietnamese every name begins with the word for "language", which the browser writes with a capital.
    return lang === 'vi' && name !== locale ? name.charAt(0).toLowerCase() + name.slice(1) : name;
  } catch { return locale; }
}
/** With a capital, for the start of a row, a tag or a choice: many languages write the names of days and languages small. */
export const upper = (name: string, lang: string): string => name.charAt(0).toLocaleUpperCase(lang) + name.slice(1);
/** Values one after the other beside their name: "9 to 12, 2 to 6". In a sentence give the list itself to `t`, which writes "Home, Prices and Contact". */
export const rowOf = (items: string[], lang: string): string => items.join(rowSign(lang));
export const rowSign = (lang: string): string => (/^(ja|zh)/.test(lang) ? '、' : ', ');
/** Several values typed into one field: commas and semicolons as every keyboard has them, and new lines. */
export const typedList = (text: string): string[] => text.split(/[\n,;，、；]/).map((x) => x.trim()).filter(Boolean);
