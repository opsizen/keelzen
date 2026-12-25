// The languages that a website is offered by name, in the setup and in the admin; any other one goes in by its code.
import { isTraditional } from './languages.js';

export const LANGUAGES = ['en', 'es', 'es-MX', 'fr', 'de', 'pt', 'pt-BR', 'it', 'nl', 'ca', 'pl', 'cs', 'sk', 'sl', 'hr', 'sr', 'hu', 'ro', 'bg', 'el', 'sv', 'da', 'nb', 'fi', 'et', 'lv', 'lt', 'uk', 'ru', 'tr', 'he', 'ar', 'fa', 'ur', 'hi', 'bn', 'pa', 'gu', 'mr', 'ta', 'te', 'th', 'vi', 'km', 'lo', 'my', 'id', 'ms', 'tl', 'zh', 'zh-TW', 'ja', 'ko', 'sw', 'am', 'so', 'ht'];
/** What the server takes: "en", "vi", "es-MX". */
export const isLanguage = (code: string) => /^[a-z]{2,3}(-[A-Z]{2})?$/.test(code);

/** One name for the tags of one language: "iw" is "he", "tl" is "fil". '' for what is no tag. */
const plain = (tag: string) => { try { return Intl.getCanonicalLocales(tag)[0]!; } catch { return ''; } };
/** The language for the website of somebody whose browser names `tags`, the best first: the place counts only where it makes another language of the list. */
export function languageFor(tags: readonly string[]): string {
  for (const tag of tags.map(plain)) {
    const lang = tag.split('-')[0]!;
    const own = isTraditional(tag) ? `zh${/-(?:HK|MO)\b/.exec(tag)?.[0] ?? '-TW'}` : lang === 'no' ? 'nb' : LANGUAGES.find((x) => plain(x) === tag) ?? LANGUAGES.find((x) => plain(x) === lang) ?? lang;
    if (isLanguage(own)) return own;
  }
  return 'en';
}
