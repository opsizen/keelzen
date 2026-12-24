// UI strings: flat keyed tables per language (English is the source). Each browser keeps its own choice (localStorage).
// Numbers, money and dates go through Intl with the site's currency and time zone.
import { createContext, useContext } from 'react';
import en from './en.json';

export type Dict = Record<string, string>;
export const LANGS: { id: string; name: string }[] = [
  { id: 'en', name: 'English' },
  { id: 'vi', name: 'Tiếng Việt' },
];
// English ships in the main bundle; other languages load on demand.
const loaders: Record<string, () => Promise<{ default: Dict }>> = { vi: () => import('./vi.json') };
const dicts: Record<string, Dict> = { en };
export async function loadDict(id: string): Promise<Dict> {
  if (!dicts[id] && loaders[id]) dicts[id] = (await loaders[id]()).default;
  return dicts[id] ?? en;
}
const LANG_KEY = 'kz.lang';

export function initialLang(): string {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved && LANGS.some((l) => l.id === saved)) return saved;
  } catch { /* storage disabled */ }
  // The first time: the first language of the browser that the admin speaks.
  return navigator.languages.map((l) => l.slice(0, 2).toLowerCase()).find((l) => LANGS.some((x) => x.id === l)) ?? 'en';
}
export function saveLang(id: string) {
  try { localStorage.setItem(LANG_KEY, id); } catch { /* storage disabled */ }
}

/** Translate `key` with {var} substitution; falls back to English, then to the key itself. */
export function translate(lang: string, key: string, vars?: Record<string, string | number>): string {
  const dict: Dict = dicts[lang] ?? en;
  let s = dict[key] ?? (en as Dict)[key] ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m: string, k: string) => (k in vars ? String(vars[k]) : m));
  return s;
}

export interface Fmt {
  date(iso: string | number | Date | null | undefined): string;
  dateOnly(iso: string | null | undefined): string;
  /** A calendar day "YYYY-MM-DD", the same day in every time zone. */
  day(d: string): string;
  relative(iso: string | null | undefined): string;
  number(n: number): string;
  money(n: number): string;
  bytes(n: number): string;
}

export function makeFmt(lang: string, o: { timeZone?: string; currency?: string } = {}): Fmt {
  const tz = (() => { try { new Intl.DateTimeFormat('en', { timeZone: o.timeZone }); return o.timeZone; } catch { return undefined; } })();
  const dt = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', timeZone: tz });
  const d = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeZone: tz });
  const utc = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeZone: 'UTC' });
  const num = new Intl.NumberFormat(lang);
  const money = (() => { try { return new Intl.NumberFormat(lang, { style: 'currency', currency: o.currency || 'USD' }); } catch { return num; } })();
  const rel = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  const parse = (x: string | number | Date) => (x instanceof Date ? x : new Date(x));
  return {
    date: (x) => (x == null || x === '' ? '—' : isNaN(+parse(x)) ? String(x) : dt.format(parse(x))),
    dateOnly: (x) => (!x ? '—' : isNaN(+parse(x)) ? x : d.format(parse(x))),
    day: (x) => (isNaN(Date.parse(x)) ? x : utc.format(new Date(x))),
    relative: (x) => {
      if (!x) return '—';
      const s = (+parse(x) - Date.now()) / 1000;
      if (isNaN(s)) return x;
      const a = Math.abs(s);
      if (a < 60) return rel.format(Math.round(s), 'second');
      if (a < 3600) return rel.format(Math.round(s / 60), 'minute');
      if (a < 86400) return rel.format(Math.round(s / 3600), 'hour');
      if (a < 86400 * 30) return rel.format(Math.round(s / 86400), 'day');
      return d.format(parse(x));
    },
    number: (n) => num.format(n),
    money: (n) => money.format(n),
    bytes: (n) => (n < 1024 ? `${num.format(n)} B` : n < 1048576 ? `${num.format(Math.round(n / 102.4) / 10)} KB` : `${num.format(Math.round(n / 104857.6) / 10)} MB`),
  };
}

export interface I18n { lang: string; setLang(id: string): void; t: (key: string, vars?: Record<string, string | number>) => string; fmt: Fmt }
export const I18nCtx = createContext<I18n>({ lang: 'en', setLang: () => {}, t: (k, v) => translate('en', k, v), fmt: makeFmt('en') });
export const useI18n = () => useContext(I18nCtx);
export const useT = () => useContext(I18nCtx).t;
