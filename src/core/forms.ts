// Forms: definitions, option resolution and submission validation. Portable and pure (no ports, no storage), so the Node
// server and a Cloudflare Worker serving a static export validate submissions with the same code.
//
// Submission wire format (POST /_kz/lead, urlencoded, multipart text fields or JSON; parsed by lead-body.ts): fields by name; `_form` = form id, `_kz_hp` = honeypot
// (must stay empty), `_kz_locale` = page locale, `_kz_page` = page path to return to; utm_* / click ids are kept as source.
import { KzError } from './errors.js';
import { dayAndTime, formatDate, formatTime, onPage as t, pick, textLocale, type Languages } from '../i18n/index.js';

export type LocalizedText = string | Record<string, string>;

export type FormFieldType = 'text' | 'email' | 'tel' | 'textarea' | 'select' | 'radio' | 'checkbox' | 'date' | 'time' | 'datetime' | 'number' | 'hidden';

export interface FormOption {
  value: string;
  label: LocalizedText;
  /** Option group (rendered as <optgroup>); filled from optionsFrom.groupField. */
  group?: LocalizedText;
}

export interface FormField {
  name: string;
  type: FormFieldType;
  label: LocalizedText;
  required?: boolean;
  placeholder?: LocalizedText;
  /** select / radio / checkbox (multi). A checkbox without options is a single yes/no box. */
  options?: FormOption[];
  /** Fill options from entries of an item type (e.g. services); resolved at render/export time into `options`. */
  optionsFrom?: { type: string; valueField?: string; labelField?: string; groupField?: string };
  /** number: numbers. date: "YYYY-MM-DD" or a number of days from today. time: "HH:MM". datetime: "YYYY-MM-DDTHH:MM". */
  min?: string | number;
  max?: string | number;
  step?: number;
  maxLength?: number;
  /** Regular expression the whole value must match (JavaScript syntax, no slashes). */
  pattern?: string;
  width?: 'full' | 'half';
}

export interface OpenHours { day: 0 | 1 | 2 | 3 | 4 | 5 | 6; open: string; close: string }

export interface FormDef {
  id: string;
  fields: FormField[];
  submitLabel?: LocalizedText;
  success?: LocalizedText;
  /** What visitors read when it could not be sent (failureText). */
  failure?: LocalizedText;
  kind?: 'contact' | 'booking' | 'giftcard' | 'custom';
  /** Booking rules: dates and times are checked in `timezone` (IANA). day: 0 = Sunday … 6 = Saturday. "business": the opening hours of the site. */
  booking?: { timezone: string; openHours?: OpenHours[] | 'business'; slotMinutes?: number; leadTimeMinutes?: number; maxDaysAhead?: number; closedMessage?: LocalizedText };
  notify?: { to: string[]; subject?: LocalizedText; replyToField?: string; autoReply?: { field: string; subject: LocalizedText; body: LocalizedText } };
}

/** A form as visitors get it (resolveFormDef): with its options and opening rows. No rows: never open. No openHours: any time. */
export type ResolvedForm = Omit<FormDef, 'booking'> & { booking?: Omit<NonNullable<FormDef['booking']>, 'openHours'> & { openHours?: OpenHours[] } };

export interface Submission {
  fields: Record<string, string | string[]>;
  locale: string;
  page: string | null;
  source: Record<string, string>;
}

/** Wire keys that are not fields. */
export const WIRE = { form: '_form', honeypot: '_kz_hp', locale: '_kz_locale', page: '_kz_page' } as const;

/** The language of the page that a submission comes from, when it is one of the site. */
export function visitorLocale(body: Record<string, unknown>, site: Languages): string {
  const asked = first(body[WIRE.locale]).trim();
  return site.locales.includes(asked) ? asked : site.defaultLocale;
}
/** What a visitor reads when a form could not be sent or stored: the text of the form, else that of Keelzen, which names the telephone only where the business has a number. */
export const failureText = (def: Pick<FormDef, 'failure'> | undefined, locale: string, site: Languages, phone?: string): string =>
  pick(def?.failure, locale, site) || t(locale, phone ? 'form.error_call' : 'form.error');
/** The errors of a submission whose message is written for the visitor, in the language of the page. The others are for whoever built the form. */
export const forVisitors = (code: string) => ['lead_invalid', 'lead_empty', 'lead_unknown_form', 'rate_limited', 'internal'].includes(code);

const SOURCE_KEY = /^(utm_[a-z]+|gclid|fbclid|gbraid|wbraid|ttclid|msclkid)$/;
export const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]{2,}$/;
const TEL_RE = /^\+?[\d\s().\-/]{6,30}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/;
const DATETIME_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/;
const MULTI_TYPES = new Set<FormFieldType>(['checkbox']);

/** Default max characters per field type. */
export const defaultMaxLength = (f: FormField) => f.maxLength ?? (f.type === 'textarea' ? 4000 : f.type === 'hidden' ? 500 : 300);

// ---------- time zone helpers (Intl only; work on every runtime) ----------

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function zoneFormat(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    fmtCache.set(tz, f);
  }
  return f;
}

/** True when `tz` is a time zone this runtime knows. */
export function validTimeZone(tz: string): boolean {
  try {
    zoneFormat(tz);
    return true;
  } catch {
    return false;
  }
}

/** Wall clock in `tz`: date "YYYY-MM-DD" and minutes since midnight. */
export function zonedClock(at: Date, tz: string): { date: string; minutes: number } {
  const p: Record<string, string> = {};
  for (const x of zoneFormat(tz).formatToParts(at)) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const x = new Date(Date.UTC(y!, m! - 1, d! + n));
  return x.toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday for a "YYYY-MM-DD" date. */
export const weekday = (date: string): number => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
};

export const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return h! * 60 + m!;
};
export const fromMinutes = (n: number): string => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

/** A day of the calendar as "YYYY-MM-DD". */
export function validDate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  return d.getUTCFullYear() === +m[1]! && d.getUTCMonth() === +m[2]! - 1 && d.getUTCDate() === +m[3]!;
}

/** Earliest and latest bookable dates and the earliest minute on the earliest date, in the booking time zone. */
export function bookingWindow(def: FormDef, now: Date): { today: string; minDate: string; minMinutes: number; maxDate?: string } {
  const tz = def.booking?.timezone ?? 'UTC';
  const today = zonedClock(now, tz).date;
  const earliest = zonedClock(new Date(now.getTime() + (def.booking?.leadTimeMinutes ?? 0) * 60_000), tz);
  return { today, minDate: earliest.date, minMinutes: earliest.minutes, ...(def.booking?.maxDaysAhead ? { maxDate: addDays(today, def.booking.maxDaysAhead) } : {}) };
}

/** Opening rows for a date (all rows when `date` is undefined). */
export function hoursFor(def: ResolvedForm, date?: string): OpenHours[] {
  const rows = def.booking?.openHours ?? [];
  if (date === undefined) return rows;
  const d = weekday(date);
  return rows.filter((r) => r.day === d);
}

/** Start times ("HH:MM") offered by a time select: every slot inside any opening row (union over the week). */
export function slotTimes(def: ResolvedForm, rows = hoursFor(def)): string[] {
  const step = def.booking?.slotMinutes ?? 30;
  const set = new Set<number>();
  for (const r of rows) for (let m = toMinutes(r.open); m < toMinutes(r.close); m += step) set.add(m);
  return [...set].sort((a, b) => a - b).map(fromMinutes);
}

/** Date bound of a plain date field: absolute "YYYY-MM-DD" or a number of days from `today`. */
function dateBound(v: string | number | undefined, today: string): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v === 'number') return addDays(today, Math.trunc(v));
  return validDate(v) ? v : undefined;
}

/** min/max attributes for a date field (render) — also used by validation. */
export function dateLimits(def: FormDef, f: FormField, now: Date): { min?: string; max?: string } {
  const tz = def.booking?.timezone ?? 'UTC';
  const today = zonedClock(now, tz).date;
  let min = dateBound(f.min, today);
  let max = dateBound(f.max, today);
  if (def.booking) {
    const w = bookingWindow(def, now);
    if (!min || min < w.minDate) min = w.minDate;
    if (w.maxDate && (!max || max > w.maxDate)) max = w.maxDate;
  }
  return { ...(min ? { min } : {}), ...(max ? { max } : {}) };
}

// ---------- definitions ----------

/**
 * Bring a stored definition (current or wave-1 shape) to the current FormDef: `submit` → `submitLabel`, string options →
 * {value,label}, missing type → "text". Unknown keys are dropped.
 */
export function normalizeFormDef(raw: unknown, id: string): FormDef {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const fields: FormField[] = (Array.isArray(r.fields) ? r.fields : []).map((f: any) => {
    const out: FormField = { name: String(f.name ?? ''), type: (f.type ?? 'text') as FormFieldType, label: f.label ?? f.name ?? '' };
    for (const k of ['required', 'placeholder', 'optionsFrom', 'min', 'max', 'step', 'maxLength', 'pattern', 'width'] as const) if (f[k] !== undefined) (out as any)[k] = f[k];
    if (Array.isArray(f.options)) out.options = f.options.map((o: any) => (typeof o === 'string' ? { value: o, label: o } : { value: String(o.value), label: o.label ?? o.value, ...(o.group !== undefined ? { group: o.group } : {}) }));
    return out;
  });
  const def: FormDef = { id: typeof r.id === 'string' && r.id ? r.id : id, fields };
  const submit = r.submitLabel ?? r.submit;
  if (submit !== undefined) def.submitLabel = submit;
  if (r.success !== undefined) def.success = r.success;
  if (r.failure !== undefined) def.failure = r.failure;
  if (r.kind !== undefined) def.kind = r.kind;
  if (r.booking) def.booking = r.booking;
  if (r.notify) def.notify = r.notify;
  return def;
}

/**
 * Records given to resolveFormDef: the entry's fields plus meta under reserved keys (_id, _locale, _group = translation
 * group, _order; also id, slug, title). Fields named group/order/locale keep their own values.
 */
export interface EntryCtx {
  entries(type: string): Record<string, unknown>[];
  /** The opening hours of the site as booking rows; undefined when it has none. */
  hours?: OpenHours[];
}

const str = (v: unknown): string => (v === undefined || v === null ? '' : typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');

/** Localized text from one record per locale: a plain string when there is one locale or all agree. */
function localizedOf(recs: Record<string, unknown>[], field: string): LocalizedText {
  const map: Record<string, string> = {};
  for (const r of recs) {
    const v = str(r[field]);
    const loc = str(r._locale ?? r.locale);
    if (v && loc && !(loc in map)) map[loc] = v;
  }
  const vals = Object.values(map);
  if (vals.length <= 1 || vals.every((v) => v === vals[0])) return vals[0] ?? str(recs[0]?.[field]);
  return map;
}

/**
 * Fill in what a form takes from the site: its opening hours (openHours "business") and `optionsFrom` into `options`. Entries of one translation group (same `_group`) become one option: the value comes
 * from the first record (the provider lists the default locale first), the label and group are localized per record.
 * Defaults: valueField "title", labelField "title". The result has no `optionsFrom`.
 * Options are never dropped silently: a value that repeats in another option group is qualified with its group
 * ("Solar ombré · Exotic shape", label unchanged); a value that repeats inside the same group is dropped with a warning.
 * Warnings are pushed to `warnings` when given.
 */
export function resolveFormDef(def: FormDef, ctx: EntryCtx, warnings?: string[]): ResolvedForm {
  const { booking, ...form } = def;
  const own = booking?.openHours;
  return {
    ...form,
    ...(booking ? { booking: { ...booking, openHours: own === 'business' ? ctx.hours : own?.length ? own : undefined } } : {}),
    fields: def.fields.map((f) => {
      if (!f.optionsFrom) return f;
      const { optionsFrom: from, ...rest } = f;
      const groups = new Map<string, Record<string, unknown>[]>();
      ctx.entries(from.type).forEach((r, i) => {
        const key = str(r._group ?? r.group) || str(r._id ?? r.id) || `#${i}`;
        const list = groups.get(key);
        if (list) list.push(r); else groups.set(key, [r]);
      });
      const options: { opt: FormOption; key: string; value: string }[] = [];
      for (const recs of groups.values()) {
        const value = str(recs[0]![from.valueField ?? 'title']).trim().slice(0, 200);
        if (!value) {
          warnings?.push(`Field "${f.name}": entry "${str(recs[0]!._id ?? recs[0]!.id)}" has no ${from.valueField ?? 'title'} value, so it is not offered.`);
          continue;
        }
        const opt: FormOption = { value, label: localizedOf(recs, from.labelField ?? 'title') || value };
        let key = '';
        if (from.groupField) {
          const g = localizedOf(recs, from.groupField);
          if (g) opt.group = g;
          key = str(recs[0]![from.groupField]); // default-locale group name keeps groups together
        }
        options.push({ opt, key, value });
      }
      // Same value in several groups: qualify with the group so the stored lead says which one was chosen.
      const byValue = new Map<string, Set<string>>();
      for (const o of options) (byValue.get(o.value) ?? byValue.set(o.value, new Set()).get(o.value)!).add(o.key);
      const seen = new Set<string>((f.options ?? []).map((o) => o.value));
      const kept: typeof options = [];
      for (const o of options) {
        if ((byValue.get(o.value)?.size ?? 0) > 1 && o.key) o.opt.value = `${o.key} · ${o.value}`.slice(0, 200);
        if (seen.has(o.opt.value)) {
          warnings?.push(`Field "${f.name}": option "${o.opt.value}"${o.key ? ` in group "${o.key}"` : ''} repeats, so the second one is not offered. Give each entry a unique ${from.valueField ?? 'title'}.`);
          continue;
        }
        seen.add(o.opt.value);
        kept.push(o);
      }
      if (from.groupField) {
        // Keep groups together in first-seen order (stable within a group).
        const order = new Map<string, number>();
        for (const o of kept) if (!order.has(o.key)) order.set(o.key, order.size);
        kept.sort((a, b) => order.get(a.key)! - order.get(b.key)!);
      }
      return { ...rest, options: [...(f.options ?? []), ...kept.map((o) => o.opt)] };
    }),
  };
}

// ---------- submissions ----------

const first = (v: unknown): string => (Array.isArray(v) ? str(v[0]) : str(v));
const many = (v: unknown): string[] => (Array.isArray(v) ? v.map(str) : v === undefined || v === null ? [] : [str(v)]);

/** The path of the site that a form was sent from; null when it is none. Line breaks go first, as in a browser: the page stands on one line of the email. */
export function pageSent(v: unknown): string | null {
  const p = first(v).replace(/[\p{Cc}\u2028\u2029]+/gu, '').trim().slice(0, 2000);
  return p.startsWith('/') && !p.startsWith('//') && !p.includes('\\') ? p : null;
}

/**
 * Validate a submission against a (resolved) form definition. Returns cleaned field values (multi checkbox → string[]).
 * Throws KzError('spam') when the honeypot is filled, KzError('lead_invalid') with `fields` = { name: message } (messages
 * in the visitor's locale), or KzError('lead_empty').
 */
export function validateSubmission(def: ResolvedForm, body: Record<string, unknown>, opts: Languages & { now: Date }): Submission {
  const locale = visitorLocale(body, opts);
  if (first(body[WIRE.honeypot]).trim()) throw new KzError('spam', t(locale, 'lead.spam'), 'Leave the hidden field empty.');
  const page = pageSent(body[WIRE.page]);
  const source: Record<string, string> = {};
  for (const [k, v] of Object.entries(body)) if (SOURCE_KEY.test(k) && first(v).trim()) source[k] = first(v).trim().slice(0, 300);

  const L = (v: LocalizedText | undefined) => pick(v, locale, opts);
  /** A limit as the message about it says it: a number, "09:30", "2027-01-06" or both with a T between them. */
  const shown = (limit: number | string): string => {
    const tag = textLocale(locale);
    if (typeof limit === 'number') return new Intl.NumberFormat(tag, { maximumFractionDigits: 10 }).format(limit);
    const [date, time] = TIME_RE.test(limit) ? ['', limit] : limit.split(/[T ]/);
    return dayAndTime(date ? formatDate(date, tag) : '', time ? formatTime(time, tag) : '', tag);
  };
  const errors: Record<string, string> = {};
  const closedDay = L(def.booking?.closedMessage);
  const fields: Record<string, string | string[]> = {};
  const win = def.booking ? bookingWindow(def, opts.now) : undefined;
  const optionValues = (f: FormField) => new Set((f.options ?? []).map((o) => o.value));

  for (const f of def.fields) {
    const label = L(f.label) || f.name;
    const err = (key: string, vars: Record<string, string | number> = {}) => { if (!errors[f.name]) errors[f.name] = t(locale, key, { field: label, ...vars }); };
    const max = defaultMaxLength(f);

    if (f.type === 'checkbox' && f.options?.length) {
      const allowed = optionValues(f);
      const vals = [...new Set(many(body[f.name]).map((v) => v.trim()).filter(Boolean))];
      if (!vals.length) { if (f.required) err('lead.err.required'); continue; }
      if (vals.some((v) => !allowed.has(v))) { err('lead.err.option'); continue; }
      fields[f.name] = vals;
      continue;
    }
    if (MULTI_TYPES.has(f.type)) {
      const v = first(body[f.name]).trim().toLowerCase();
      const on = v !== '' && !['0', 'false', 'no', 'off'].includes(v);
      if (!on) { if (f.required) err('lead.err.required'); continue; }
      fields[f.name] = 'yes';
      continue;
    }

    let v = first(body[f.name]).replace(/\r\n?/g, '\n').trim();
    if (f.type !== 'textarea') v = v.replace(/\s+/g, ' ');
    if (!v) { if (f.required) err('lead.err.required'); continue; }
    if (v.length > max) { err('lead.err.too_long', { max: shown(max) }); continue; }

    switch (f.type) {
      case 'email':
        if (!EMAIL_RE.test(v)) { err('lead.err.email'); continue; }
        break;
      case 'tel':
        if (!TEL_RE.test(v) || v.replace(/\D/g, '').length < 7 || v.replace(/\D/g, '').length > 15) { err('lead.err.tel'); continue; }
        break;
      case 'number': {
        const n = Number(v);
        if (!Number.isFinite(n)) { err('lead.err.number'); continue; }
        if (typeof f.min === 'number' && n < f.min) { err('lead.err.min', { min: shown(f.min) }); continue; }
        if (typeof f.max === 'number' && n > f.max) { err('lead.err.max', { max: shown(f.max) }); continue; }
        if (f.step) {
          const k = (n - (typeof f.min === 'number' ? f.min : 0)) / f.step;
          if (Math.abs(k - Math.round(k)) > 1e-9) { err('lead.err.step', { step: shown(f.step) }); continue; }
        }
        v = String(n);
        break;
      }
      case 'select':
      case 'radio':
        if (f.options?.length && !optionValues(f).has(v)) { err('lead.err.option'); continue; }
        break;
      case 'date': {
        if (!validDate(v)) { err('lead.err.date'); continue; }
        const lim = dateLimits(def, f, opts.now);
        if (lim.min && v < lim.min) { err('lead.err.date_min', { date: shown(lim.min) }); continue; }
        if (lim.max && v > lim.max) { err('lead.err.date_max', { date: shown(lim.max) }); continue; }
        if (def.booking?.openHours && !hoursFor(def, v).length) { if (closedDay) errors[f.name] ??= closedDay; else err('lead.err.closed_day'); continue; }
        break;
      }
      case 'time': {
        const m = TIME_RE.exec(v);
        if (!m) { err('lead.err.time'); continue; }
        v = `${m[1]}:${m[2]}`;
        if (typeof f.min === 'string' && TIME_RE.test(f.min) && v < f.min.slice(0, 5)) { err('lead.err.min', { min: shown(f.min) }); continue; }
        if (typeof f.max === 'string' && TIME_RE.test(f.max) && v > f.max.slice(0, 5)) { err('lead.err.max', { max: shown(f.max) }); continue; }
        break;
      }
      case 'datetime': {
        const m = DATETIME_RE.exec(v);
        if (!m || !validDate(m[1]!) || !TIME_RE.test(m[2]!)) { err('lead.err.datetime'); continue; }
        v = `${m[1]}T${m[2]}`;
        if (typeof f.min === 'string' && v < f.min) { err('lead.err.date_min', { date: shown(f.min) }); continue; }
        if (typeof f.max === 'string' && v > f.max) { err('lead.err.date_max', { date: shown(f.max) }); continue; }
        break;
      }
      default:
        break;
    }
    if (f.pattern && f.type !== 'hidden') {
      let re: RegExp | undefined;
      try { re = new RegExp(`^(?:${f.pattern})$`, 'u'); } catch { re = undefined; }
      if (re && !re.test(v)) { err('lead.err.pattern'); continue; }
    }
    fields[f.name] = v;
  }

  // Booking rules that join a date and a time (or one datetime): open hours, slot grid, lead time.
  if (def.booking && win) {
    const dateF = def.fields.find((f) => f.type === 'date' && typeof fields[f.name] === 'string');
    const timeF = def.fields.find((f) => f.type === 'time' && typeof fields[f.name] === 'string');
    const dtF = def.fields.find((f) => f.type === 'datetime' && typeof fields[f.name] === 'string');
    const checks: { date?: string; time: string; field: FormField }[] = [];
    if (timeF) checks.push({ date: dateF ? (fields[dateF.name] as string) : undefined, time: fields[timeF.name] as string, field: timeF });
    if (dtF) {
      const [d, tm] = (fields[dtF.name] as string).split('T');
      checks.push({ date: d, time: tm!, field: dtF });
    }
    for (const c of checks) {
      if (errors[c.field.name]) continue;
      const label = L(c.field.label) || c.field.name;
      const set = (key: string, vars: Record<string, string | number> = {}) => { errors[c.field.name] = t(locale, key, { field: label, ...vars }); };
      const mins = toMinutes(c.time);
      if (c.field.type === 'datetime' && c.date) {
        if (c.date < win.minDate || (win.maxDate && c.date > win.maxDate)) { set(c.date < win.minDate ? 'lead.err.date_min' : 'lead.err.date_max', { date: shown(c.date < win.minDate ? win.minDate : win.maxDate!) }); continue; }
      }
      if (def.booking.openHours) {
        const rows = hoursFor(def, c.date);
        if (!rows.some((r) => mins >= toMinutes(r.open) && mins < toMinutes(r.close))) {
          if (c.date && !rows.length && closedDay) errors[c.field.name] = closedDay; else set(c.date && !rows.length ? 'lead.err.closed_day' : 'lead.err.closed_time');
          continue;
        }
        const step = def.booking.slotMinutes;
        if (step && !rows.some((r) => mins >= toMinutes(r.open) && mins < toMinutes(r.close) && (mins - toMinutes(r.open)) % step === 0)) { set('lead.err.slot', { step }); continue; }
      }
      if (c.date && c.date === win.minDate && mins < win.minMinutes) set('lead.err.too_soon');
    }
  }

  const bad = Object.keys(errors);
  if (bad.length) {
    const message = bad.length === 1 ? errors[bad[0]!]! : t(locale, 'lead.err.summary');
    const e = new KzError('lead_invalid', message, `Fix the fields: ${bad.join(', ')}.`, bad[0], undefined);
    e.fields = errors;
    throw e;
  }
  if (!Object.keys(fields).some((k) => def.fields.find((f) => f.name === k)?.type !== 'hidden')) throw new KzError('lead_empty', t(locale, 'lead.empty'), 'Fill in the form.');
  return { fields, locale, page, source };
}

/** Option label for a stored value (select / radio / checkbox), or the value itself. */
export function optionLabel(f: FormField, value: string, locale: string, site: Languages): string {
  const o = f.options?.find((x) => x.value === value);
  return o ? pick(o.label, locale, site) || value : value;
}
