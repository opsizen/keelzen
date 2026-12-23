// The date of an entry: "YYYY-MM-DD" (a day in the site time zone) or a full time with its offset. Shown, sorted by, and
// written to the feed and structured data. Entries saved by older versions may hold any other text; it counts as no date.
import { validDate, validTimeZone, zonedClock } from './forms.js';

const FULL = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

export const isEntryDate = (s: string): boolean => validDate(s) || validDate(FULL.exec(s)?.[1] ?? '');

const zone = (tz: string) => (validTimeZone(tz) ? tz : 'UTC');

/** Minutes that the clocks of `tz` are ahead of UTC at a moment. */
function offsetMinutes(at: Date, tz: string): number {
  const c = zonedClock(at, tz);
  return Date.parse(`${c.date}T00:00:00Z`) / 60_000 + c.minutes - Math.floor(at.getTime() / 60_000);
}

/** The moment an entry date stands for (a day: its midnight in the site time zone). */
export function entryInstant(date: string | undefined, tz: string): Date | undefined {
  if (!date || !isEntryDate(date)) return undefined;
  if (date.length > 10) return new Date(date);
  const utc = Date.parse(`${date}T00:00:00Z`);
  // The second pass is for a day on which the clocks change.
  const guess = utc - offsetMinutes(new Date(utc), zone(tz)) * 60_000;
  return new Date(utc - offsetMinutes(new Date(guess), zone(tz)) * 60_000);
}

/** Sort key of an entry date; entries without a date are the oldest. */
export const dateValue = (date: string | undefined, tz: string): number => entryInstant(date, tz)?.getTime() ?? -8.64e15;

/** The day to show for an entry date, in the site time zone. */
export function entryDay(date: string, tz: string): string {
  return FULL.test(date) && isEntryDate(date) ? zonedClock(new Date(date), zone(tz)).date : date;
}

export const today = (now: Date, tz: string): string => zonedClock(now, zone(tz)).date;

/** ISO 8601 with the offset of the site time zone: 2027-01-31T08:00:00-06:00. */
export function isoWithOffset(at: Date, tz: string): string {
  const off = offsetMinutes(at, zone(tz));
  const local = new Date(at.getTime() + off * 60_000).toISOString().slice(0, 19);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${local}${off < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}
