// Opening hours of a business as one answer per weekday: open (one or more time ranges), closed, or unknown.
// Every reader (hours slot, footer, schema.org, llms.txt, booking preset) goes through this, so a day that no hours row
// names is shown the same way everywhere: "Closed" by default, or left out when business.hoursUnlisted is "unknown".
import { DAY_CODES, type HoursRow } from './schema.js';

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

/** Rows that carry times (for schema.org and the booking preset). */
export const openRows = (b: HoursSource) => (b.hours ?? []).filter((r): r is HoursRow & { opens: string; closes: string } => !r.closed && !!r.opens && !!r.closes);
