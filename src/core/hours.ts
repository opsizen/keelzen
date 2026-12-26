// Opening hours of a business as one answer per weekday: open (one or more time ranges), closed, or unknown.
// Every reader (hours slot, footer, schema.org, llms.txt, booking forms) goes through this, so a day that no hours row
// names is shown the same way everywhere: "Closed" by default, or left out when business.hoursUnlisted is "unknown".
import { fail } from './errors.js';
import type { OpenHours } from './forms.js';
import type { HoursRow } from './schema.js';

export const DAY_CODES = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;
export type DayCode = (typeof DAY_CODES)[number];
export type DayHours = { day: DayCode; state: 'open'; ranges: { opens: string; closes: string }[] } | { day: DayCode; state: 'closed' | 'unknown' };

export interface HoursSource { hours?: HoursRow[]; hoursUnlisted?: 'closed' | 'unknown' }

/** Monday-first list of the seven days. Explicit closed rows win over the unlisted-day mode. */
export function weekHours(b: HoursSource): DayHours[] {
  const rows = b.hours ?? [];
  const unlisted = b.hoursUnlisted === 'unknown' ? 'unknown' : 'closed';
  return DAY_CODES.map((day): DayHours => {
    const mine = rows.filter((r) => r.days.includes(day));
    const ranges = mine.filter((r) => !r.closed && r.opens && r.closes).map((r) => ({ opens: r.opens!, closes: r.closes! })).sort((a, b) => (a.opens < b.opens ? -1 : 1));
    if (ranges.length) return { day, state: 'open', ranges };
    if (mine.some((r) => r.closed)) return { day, state: 'closed' };
    return { day, state: unlisted };
  });
}

const sameHours = (a: DayHours, b: DayHours) => a.state === b.state && (a.state !== 'open' || JSON.stringify(a.ranges) === JSON.stringify((b as typeof a).ranges));
/** The week with the days together that follow each other and have the same hours: Monday to Friday, Saturday, Sunday. */
export const daysTogether = (week: DayHours[]): DayHours[][] => week.reduce<DayHours[][]>((all, d) => { const run = all.at(-1); if (run && sameHours(run[0]!, d)) run.push(d); else all.push([d]); return all; }, []);

/** The rows that say this week, days with the same hours together, a closed day too; none when nothing is known. `weekHours` reads them back. */
export function hoursRows(week: DayHours[]): HoursRow[] {
  const alike = new Map<string, DayHours[]>();
  for (const d of week) if (d.state !== 'unknown') {
    const key = d.state === 'open' ? JSON.stringify(d.ranges.map((r) => [r.opens, r.closes])) : '';
    alike.set(key, [...(alike.get(key) ?? []), d]);
  }
  return [...alike.values()].flatMap((same): HoursRow[] => {
    const days = same.map((d) => d.day), [first] = same;
    return first?.state === 'open' ? first.ranges.map(({ opens, closes }) => ({ days, opens, closes })) : [{ days, closed: true }];
  });
}

/** Rows that carry times (for schema.org and booking forms). */
export const openRows = (b: HoursSource) => (b.hours ?? []).filter((r): r is HoursRow & { opens: string; closes: string } => !r.closed && !!r.opens && !!r.closes);
/** The same in fewer rows where that is possible: five days with a row each and the same hours are one. */
export const fewestOpenRows = (b: HoursSource) => { const rows = openRows(b), together = openRows({ hours: hoursRows(weekHours(b)) }); return together.length < rows.length ? together : rows; };

const CLOCK = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;
/** The times that no clock shows, like "99:99", and where they stand. The schema only counts digits, because settings that were stored before have to stay readable. */
export const wrongTimes = (b: HoursSource) => (b.hours ?? []).flatMap((r, i) => (['opens', 'closes'] as const).flatMap((k) => (r[k] && !CLOCK.test(r[k]) ? [{ time: r[k], field: `business.hours.${i}.${k}` }] : [])));

/** Refuse such times. What was in the settings before the change can stay; validate names it. */
export function checkHours(before: HoursSource | undefined, after: HoursSource): void {
  const had = new Set(wrongTimes(before ?? {}).map((x) => x.time));
  const bad = wrongTimes(after).find((x) => !had.has(x.time));
  if (bad) fail('invalid_hours', `${bad.field} cannot be "${bad.time}".`, 'Use a time from "00:00" to "24:00", as "HH:MM".', `patch.${bad.field}`);
}

/** The hours as rows of a booking form, 0 = Sunday; undefined when the business names none. Hours past midnight go on in a row of the next day. */
export function bookingHours(b: HoursSource): OpenHours[] | undefined {
  if (!b.hours?.length) return undefined;
  return openRows(b).flatMap(({ days, opens: open, closes: close }) => days.flatMap((d): OpenHours[] => {
    const day = (i: number) => ((DAY_CODES.indexOf(d) + i) % 7) as OpenHours['day'];
    if (open <= close) return [{ day: day(1), open, close }];
    return [{ day: day(1), open, close: '24:00' }, { day: day(2), open: '00:00', close }];
  }));
}
