// UI strings: flat keyed tables per language (English is the source). Each browser keeps its own choice (localStorage).
// Numbers, money and dates go through Intl with the site's currency and time zone, dates and times in the way of the person's region.
import { createContext, useContext } from 'react';
import en from './en.json';

export type Dict = Record<string, string>;
/** Every language in its own name. `tag`: for the lang attribute and Intl, when it says more than the id. */
export const LANGS: { id: string; name: string; tag?: string }[] = [
  { id: 'en', name: 'English' }, { id: 'es', name: 'Español' }, { id: 'fr', name: 'Français' }, { id: 'de', name: 'Deutsch' }, { id: 'nb', name: 'Norsk bokmål' },
  { id: 'vi', name: 'Tiếng Việt' }, { id: 'ja', name: '日本語' }, { id: 'zh', name: '简体中文', tag: 'zh-Hans' }, { id: 'hi', name: 'हिन्दी' },
];
export const tagOf = (id: string) => LANGS.find((l) => l.id === id)?.tag ?? id;
/** The same for dates and times, with the region that the browser names beside this language: "8 Mar 2025, 21:46" with en-GB, "Mar 8, 2025, 9:46 PM" with en-US. */
export function dateTag(id: string): string {
  for (const [language, ...rest] of navigator.languages.map((l) => l.split('-'))) {
    const region = rest.find((x) => /^([a-z]{2}|\d{3})$/i.test(x));
    if (region && language!.toLowerCase() === id) return `${tagOf(id)}-${region}`;
  }
  return tagOf(id);
}
// English ships in the main bundle; each other language is a file of its own that loads when it is chosen.
const files = import.meta.glob<{ default: Dict }>(['./*.json', '!./en.json']);
const dicts: Record<string, Dict> = { en };
export async function loadDict(id: string): Promise<Dict> {
  const load = files[`./${id}.json`];
  if (!dicts[id] && load) dicts[id] = (await load()).default;
  return dicts[id] ?? en;
}
const LANG_KEY = 'kz.lang';

export function initialLang(): string {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved && LANGS.some((l) => l.id === saved)) return saved;
  } catch { /* storage disabled */ }
  // The first time: the first language of the browser that the admin speaks. Norwegian comes as nb, nn or no.
  return navigator.languages.map((l) => l.slice(0, 2).toLowerCase()).map((l) => (l === 'no' || l === 'nn' ? 'nb' : l)).find((l) => LANGS.some((x) => x.id === l)) ?? 'en';
}
export function saveLang(id: string) {
  try { localStorage.setItem(LANG_KEY, id); } catch { /* storage disabled */ }
}

const plurals = new Map<string, Intl.PluralRules>();
const numbers = new Map<string, Intl.NumberFormat>();
const lists = new Map<string, Intl.ListFormat>();
const made = <T,>(of: Map<string, T>, lang: string, make: (tag: string) => T): T => of.get(lang) ?? of.set(lang, make(tagOf(lang))).get(lang)!;
export const numberIn = (lang: string, n: number) => made(numbers, lang, (tag) => new Intl.NumberFormat(tag)).format(n);

/**
 * The text of `key` in a language, else in English, else the key. A text that depends on the number `n` has one line for each form its language
 * knows: `changes.one`, `changes.other`, for some languages also `.few` or `.many`.
 */
export function template(lang: string, key: string, n?: unknown): string {
  for (const l of lang === 'en' ? ['en'] : [lang, 'en']) {
    const dict: Dict = dicts[l] ?? en;
    const text = typeof n === 'number' ? dict[`${key}.${made(plurals, l, (tag) => new Intl.PluralRules(tag)).select(n)}`] ?? dict[`${key}.other`] ?? dict[key] : dict[key];
    if (text !== undefined) return text;
  }
  return key;
}
export type Vars = Record<string, string | number | string[]>;
/** Translate `key` with {var} substitution. Numbers and lists are written as the language writes them: "Home, Prices and Contact". */
export function translate(lang: string, key: string, vars?: Vars): string {
  const s = template(lang, key, vars?.n);
  const write = (v: Vars[string]) => (typeof v === 'number' ? numberIn(lang, v) : Array.isArray(v) ? made(lists, lang, (tag) => new Intl.ListFormat(tag)).format(v) : v);
  if (!vars) return s;
  // A sentence that ends with a time like "9:46 p.m." has its period already.
  return s.replace(/\{(\w+)\}(\.(?![\w.]))?/g, (m: string, k: string, end = '') => { if (!(k in vars)) return m; const x = `${write(vars[k]!)}`; return x.endsWith('.') ? x : x + end; });
}

export interface Fmt {
  date(iso: string | number | Date | null | undefined): string;
  dateOnly(iso: string | null | undefined): string;
  /** A calendar day "YYYY-MM-DD", the same day in every time zone. */
  day(d: string): string;
  relative(iso: string | null | undefined): string;
  number(n: number): string;
  money(n: number): string;
  /** A price as it stands in a field, without the sign of the currency: 15.50, or 15 when it is whole. Never another number than `n`. */
  price(n: number): string;
  /** The same with everything in words: "Thursday, December 24, 2026". */
  fullDay(d: string): string;
  /** The day of the week, the day and the month, without the year; with an hour "HH:MM" also that. */
  weekday(d: string, hhmm?: string): string;
  /** "Today", "Yesterday", or the day of the week with the date: the head of a day in a list. */
  dayHead(iso: string): string;
  /** The hour of a moment. */
  time(iso: string): string;
  /** "HH:MM", the same in every time zone. */
  clock(hhmm: string): string;
  bytes(n: number): string;
}

const fmts = new Map<string, Fmt>();
/** One for each language, time zone and currency. The browser takes long to make a format, so each is made when it is asked for the first time. */
export function makeFmt(id: string, o: { timeZone?: string; currency?: string } = {}): Fmt {
  const key = `${dateTag(id)} ${o.timeZone} ${o.currency}`;
  const known = fmts.get(key) ?? newFmt(id, o);
  fmts.set(key, known);
  return known;
}
const once = <T,>(make: () => T) => { let v: T | undefined; return () => (v ??= make()); };

function newFmt(id: string, o: { timeZone?: string; currency?: string }): Fmt {
  const lang = tagOf(id), when = dateTag(id);
  const zone = once(() => { try { new Intl.DateTimeFormat('en', { timeZone: o.timeZone }); return o.timeZone; } catch { return undefined; } });
  const dt = once(() => new Intl.DateTimeFormat(when, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone() }));
  const d = once(() => new Intl.DateTimeFormat(when, { dateStyle: 'medium', timeZone: zone() }));
  const utc = once(() => new Intl.DateTimeFormat(when, { dateStyle: 'medium', timeZone: 'UTC' }));
  const full = once(() => new Intl.DateTimeFormat(when, { dateStyle: 'full', timeZone: 'UTC' }));
  const short = once(() => new Intl.DateTimeFormat(when, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }));
  const visit = once(() => new Intl.DateTimeFormat(when, { weekday: 'short', day: 'numeric', month: 'short', hour: /^00/.test(plain().format(0)) ? '2-digit' : 'numeric', minute: '2-digit', timeZone: 'UTC' })); // 09:30 where a time alone is written so
  const hour = once(() => new Intl.DateTimeFormat(when, { timeStyle: 'short', timeZone: zone() }));
  const dayKey = once(() => new Intl.DateTimeFormat('en-CA', { timeZone: zone() }));
  const head = once(() => new Intl.DateTimeFormat(when, { weekday: 'long', day: 'numeric', month: 'long', timeZone: zone() }));
  const plain = once(() => new Intl.DateTimeFormat(when, { timeStyle: 'short', timeZone: 'UTC' }));
  const num = once(() => new Intl.NumberFormat(lang));
  const cash = once(() => { try { return new Intl.NumberFormat(lang, { style: 'currency', currency: o.currency || 'USD', currencyDisplay: 'narrowSymbol', trailingZeroDisplay: 'stripIfInteger' } as Intl.NumberFormatOptions); } catch { return num(); } });
  const size = (unit: string) => new Intl.NumberFormat(lang, { style: 'unit', unit, unitDisplay: unit === 'byte' ? 'long' : 'short', maximumFractionDigits: 1 });
  const rel = once(() => new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }));
  const parse = (x: string | number | Date) => (x instanceof Date ? x : new Date(x));
  return {
    date: (x) => (x == null || x === '' ? '—' : isNaN(+parse(x)) ? String(x) : dt().format(parse(x))),
    dateOnly: (x) => (!x ? '—' : isNaN(+parse(x)) ? x : d().format(parse(x))),
    day: (x) => (isNaN(Date.parse(x)) ? x : utc().format(new Date(x))),
    fullDay: (x) => (isNaN(Date.parse(x)) ? x : full().format(new Date(x))),
    relative: (x) => {
      if (!x) return '—';
      const s = (+parse(x) - Date.now()) / 1000;
      if (isNaN(s)) return x;
      const a = Math.abs(s);
      if (a < 60) return rel().format(Math.round(s), 'second');
      if (a < 3600) return rel().format(Math.round(s / 60), 'minute');
      if (a < 86400) return rel().format(Math.round(s / 3600), 'hour');
      if (a < 86400 * 30) return rel().format(Math.round(s / 86400), 'day');
      return d().format(parse(x));
    },
    number: (n) => num().format(n),
    money: (n) => cash().format(n),
    price: (n) => {
      const text = cash().formatToParts(n).filter((x) => ['minusSign', 'integer', 'decimal', 'fraction'].includes(x.type)).map((x) => x.value).join('');
      return Number(text.replace(',', '.')) === n ? text : String(n);
    },
    weekday: (x, at) => (isNaN(Date.parse(x)) ? x : at ? visit().format(new Date(`${x}T${at}:00Z`)) : short().format(new Date(x))),
    dayHead: (x) => {
      const day = (v: string | number) => dayKey().format(parse(v));
      for (const n of [0, -1]) if (day(x) === day(Date.now() + n * 86400_000)) { const w = rel().format(n, 'day'); return w.charAt(0).toLocaleUpperCase(lang) + w.slice(1); }
      return head().format(parse(x));
    },
    time: (x) => hour().format(parse(x)),
    clock: (x) => plain().format(new Date(`2024-01-01T${x}:00Z`)),
    bytes: (n) => (n < 1024 ? size('byte').format(n) : n < 1048576 ? size('kilobyte').format(n / 1024) : size('megabyte').format(n / 1048576)),
  };
}

export interface I18n { lang: string; setLang(id: string): void; t: (key: string, vars?: Vars) => string; fmt: Fmt }
export const I18nCtx = createContext<I18n>({ lang: 'en', setLang: () => {}, t: (k, v) => translate('en', k, v), fmt: makeFmt('en') });
export const useI18n = () => useContext(I18nCtx);
export const useT = () => useContext(I18nCtx).t;
