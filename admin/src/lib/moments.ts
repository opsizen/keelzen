// What the formats of i18n do not say: a full date in any language, an hour of the day, and the time that it is somewhere.
import { dateTag } from '../i18n';

const kept = new Map<string, unknown>();
/** The browser takes long to make a format, so each is made once. */
const once = <T,>(key: string, make: () => T): T => { if (!kept.has(key)) kept.set(key, make()); return kept.get(key) as T; };

/** "Thursday, December 31" for "2026-12-31", in a language of the site. */
export const longDay = (locale: string, day: string): string => once(`day ${locale}`, () => new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })).format(new Date(`${day}T00:00:00Z`));
/** "3 PM" for the minute 900 of a day. */
export const hourName = (lang: string, minute: number): string => once(`hour ${dateTag(lang)}`, () => new Intl.DateTimeFormat(dateTag(lang), { hour: 'numeric', timeZone: 'UTC' })).format(new Date(minute * 60_000));
/** The day of the week ("We") and the minute of the day in a time zone. */
export function nowIn(timeZone: string, at = new Date()): { day: string; minute: number } {
  const p = Object.fromEntries(once(`now ${timeZone}`, () => new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })).formatToParts(at).map((x) => [x.type, x.value]));
  return { day: p.weekday!.slice(0, 2), minute: Number(p.hour) * 60 + Number(p.minute) };
}
