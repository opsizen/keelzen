// UI strings of public pages (form labels, errors, 404, chrome) by key. English is the source language; add a locale by
// adding locales/<tag>.json and access/<tag>.json (access.ts) with the same keys. Missing keys fall back to English, then to the key itself.
import en from './locales/en.json' with { type: 'json' };
import vi from './locales/vi.json' with { type: 'json' };
import type { Localized } from '../core/schema.js';

export type MessageKey = keyof typeof en;
type Dicts = Record<string, Record<string, string>>;
export const MESSAGES = { en, vi };

export const uiLocales = () => Object.keys(MESSAGES);

/** Translate `key` for `locale` ("es-MX" falls back to "es", then English). `{name}` placeholders are replaced from `vars`. */
export const t = (locale: string, key: MessageKey | string, vars?: Record<string, string | number>): string => translate(MESSAGES, locale, key, vars);

export function translate(dicts: Dicts, locale: string, key: string, vars: Record<string, string | number> = {}): string {
  const lang = locale.split('-')[0]!;
  const raw = dicts[locale]?.[key] ?? dicts[lang]?.[key] ?? dicts.en?.[key] ?? key;
  return raw.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
}

/** Pick the text for `locale` from a localized value (string = same for all locales). */
export function pick(v: Localized | undefined, locale: string, fallback: string): string {
  if (v === undefined) return '';
  if (typeof v === 'string') return v;
  return v[locale] ?? v[locale.split('-')[0]!] ?? v[fallback] ?? Object.values(v)[0] ?? '';
}

/** The text written for `locale`; '' when a localized value has none, where `pick` takes that of another language. */
export const textFor = (v: Localized | undefined, locale: string): string => (typeof v === 'string' ? v : v?.[locale] ?? v?.[locale.split('-')[0]!] ?? '');

/** Money in the site currency, formatted for the page locale. */
export function formatMoney(amount: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

/** A date (YYYY-MM-DD or ISO) formatted for the page locale. */
export function formatDate(iso: string, locale: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  try {
    return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)));
  } catch {
    return iso.slice(0, 10);
  }
}

/** "09:30" → "9:30 AM" (en-US) or "09:30" (vi) using the locale's clock. */
export function formatTime(hhmm: string, locale: string): string {
  const [h, mi] = hhmm.split(':').map(Number);
  try {
    return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, 0, 1, h, mi)));
  } catch {
    return hhmm;
  }
}
