// UI strings of public pages (form labels, errors, 404, chrome) by key. English is the source language; languages.ts lists the others and
// says how to add one. A key that a language lacks falls back to English, then to the key itself.
import type { Localized } from '../core/schema.js';
import { isRightToLeft, SITE_TEXTS, uiLocale, type MessageKey } from './languages.js';

export { isRightToLeft, langTag, systemFonts, textLocale, uiLocale, uiLocales, type MessageKey } from './languages.js';
type Dicts = Record<string, Record<string, string>>;

/** Translate `key` for `locale` ("es-MX" falls back to "es", then English). `{name}` placeholders are replaced from `vars`. */
export const t = (locale: string, key: MessageKey | string, vars?: Record<string, string | number>): string => translate(SITE_TEXTS, locale, key, vars);

/**
 * The same for a page, and for the answer to a form of it. Where a page is read from right to left the text is English, and the number at its beginning or the
 * full stop at its end would change sides: marks hold it together, and so they do with what is put into it.
 */
export function onPage(locale: string, key: MessageKey | string, vars: Record<string, string | number> = {}): string {
  if (!isRightToLeft(locale) || uiLocale(locale)) return t(locale, key, vars);
  const text = t(locale, key, Object.fromEntries(Object.entries(vars).map(([name, v]) => [name, typeof v === 'string' ? `\u2068${v}\u2069` : v])));
  return /^\p{L}[^]*[\p{L}\p{N}]$/u.test(text) ? text : `\u2066${text}\u2069`;
}

export function translate(dicts: Dicts, locale: string, key: string, vars: Record<string, string | number> = {}): string {
  const raw = dicts[uiLocale(locale) ?? 'en']?.[key] ?? dicts.en?.[key] ?? key;
  return raw.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
}

/** The languages of a site, as its settings have them. */
export interface Languages { defaultLocale: string; locales: readonly string[] }

/** Without a text for this very tag one of the same language is as good, like "en-GB" for "en". */
function inLanguage(v: Record<string, string>, locale: string): string | undefined {
  const lang = (l: string) => l.split('-')[0]!;
  return v[locale] ?? v[lang(locale)] ?? Object.entries(v).find(([l, text]) => text && lang(l) === lang(locale))?.[1];
}

/**
 * The text of a localized value for `locale` (string = same for all locales): without its own the one of the main language, then of another that the
 * site has. A text in a language that is off stays stored and is for nobody.
 */
export function pick(v: Localized | undefined, locale: string, site: Languages): string {
  if (v === undefined) return '';
  if (typeof v === 'string') return v;
  return inLanguage(v, locale) ?? inLanguage(v, site.defaultLocale) ?? site.locales.map((l) => inLanguage(v, l)).find(Boolean) ?? '';
}

/** The text written for `locale`; '' when a localized value has none, where `pick` takes that of another language. */
export const textFor = (v: Localized | undefined, locale: string): string => (typeof v === 'string' ? v : (v && inLanguage(v, locale)) ?? '');

/** The languages of a site in which a localized value has a text of its own, another one than `shown`. */
export const otherTexts = (v: Localized | undefined, shown: string, site: Languages): string[] => site.locales.filter((l) => !['', shown].includes(textFor(v, l)));

/** Money in the site currency, formatted for the page locale. */
export function formatMoney(amount: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

/** What writes a date, by language. To make one takes much longer than to write with it, and a page with a list has many dates. */
const dateFormats = new Map<string, Intl.DateTimeFormat>();
/** A date (YYYY-MM-DD or ISO) formatted for the page locale. */
export function formatDate(iso: string, locale: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  try {
    let f = dateFormats.get(locale);
    if (!f) dateFormats.set(locale, (f = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })));
    return f.format(new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)));
  } catch {
    return iso.slice(0, 10);
  }
}

/** "09:30" → "9:30 AM" (en), "09:30" (de, vi) or "9:30" (ja): the short time of the language, which alone knows whether a zero stands in front. */
export function formatTime(hhmm: string, locale: string): string {
  const [h, mi] = hhmm.split(':').map(Number);
  try {
    return new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, 0, 1, h, mi)));
  } catch {
    return hhmm;
  }
}

/** What stands between two times: 9:00 AM – 5:00 PM, 09:00–17:00, 9:00～17:00. */
export function rangeSign(locale: string): string {
  if (/^ja\b/i.test(locale)) return '～'; // Intl has it only between 9時00分 and 17時00分
  try {
    const at = (hour: number) => new Date(Date.UTC(2000, 0, 1, hour));
    const parts = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).formatRangeToParts(at(9), at(17));
    return parts.find((p) => p.source === 'shared' && p.type === 'literal')!.value.replace(/\s/g, ' ');
  } catch {
    return ' – ';
  }
}

/** A day of the week, or the first and last of some, in few letters and on one line: Sat, Mon – Fri, 月～金. 0 is Monday. */
export function daysOfWeek(first: number, last: number, locale: string): string {
  const at = (day: number) => new Date(Date.UTC(2001, 0, 1 + day));
  let f: Intl.DateTimeFormat;
  try { f = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }); } catch { f = new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' }); }
  const text = f.formatRange(at(first), at(last)).replace(/\s/g, '\u00a0');
  return text.charAt(0).toLocaleUpperCase(f.resolvedOptions().locale) + text.slice(1);
}

/** What stands between values one after the other: "Cut, Colour", カット、カラー. */
export const listSign = (locale: string) => (/^(ja|zh)\b/i.test(locale) ? '、' : ', ');

/** A day and a time of it, each as it is written already: "January 6, 2027, 9:30 AM", 2027年1月6日 9:30. */
export const dayAndTime = (day: string, time: string, locale: string) => [day, time].filter(Boolean).join(/^(ja|zh|ko)\b/i.test(locale) ? ' ' : ', ');

/** The name of a language in another one: "ja" → Japanese, japonais, 日本語. */
export function languageName(tag: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}
