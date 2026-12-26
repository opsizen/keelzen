// Formatting with the current site's time zone and currency, in the user's UI language.
import { useMemo } from 'react';
import { dateTag, makeFmt, tagOf, useI18n } from '../i18n';
import { DAY_CODES, weekHours, type DayCode, type HoursSource } from '../../../src/core/hours';
import { mergePatch } from '../../../src/core/util';
import { pick } from '../../../src/i18n';
import { factsOf, zoneOf } from './business';
import { rowOf } from './langs';
import { useLiveMaybe } from './live';
import { useSite } from './session';

export function useSiteFmt() {
  const { lang } = useI18n();
  const s = useSite();
  return useMemo(() => makeFmt(lang, { timeZone: s.info?.settings.timezone, currency: s.info?.settings.currency }), [lang, s.info?.settings.timezone, s.info?.settings.currency]);
}

/** The name of a day of the week in the language of the admin; `short` like "Mon". */
export const dayName = (lang: string, day: DayCode, short = false) => new Intl.DateTimeFormat(tagOf(lang), { weekday: short ? 'short' : 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 1 + DAY_CODES.indexOf(day))));
/** "HH:MM" as the language writes an hour. */
export const clock = (lang: string, hhmm: string) => new Intl.DateTimeFormat(dateTag(lang), { timeStyle: 'short', timeZone: 'UTC' }).format(new Date(`2024-01-01T${hhmm}:00Z`)).replace(/\s/g, '\u00a0');

/** Opening hours by day, as a text for each. */
export const hoursByDay = (hours: HoursSource, lang: string, words: { closed: string; unknown: string }): Map<DayCode, string> =>
  new Map(weekHours(hours).map((d) => [d.day, d.state === 'open' ? rowOf(d.ranges.map((r) => span(lang, r.opens, r.closes)), lang) : words[d.state]]));

/** From one hour to another, like "10 AM – 7 PM": minutes only when there are some, or where the clock has 24 hours. */
export function span(lang: string, from: string, to: string): string {
  const at = (hhmm: string) => new Date(`2024-01-01T${hhmm}:00Z`);
  const tag = dateTag(lang), hour = { hour: 'numeric', timeZone: 'UTC' } as const;
  const whole = from.endsWith(':00') && to.endsWith(':00') && lang === 'en' && new Intl.DateTimeFormat(tag, hour).resolvedOptions().hour12;
  const f = new Intl.DateTimeFormat(tag, { ...hour, ...(whole ? {} : { minute: '2-digit' }) });
  // Japanese has a range of its own in Intl, "10時00分~19時00分", which nobody writes on a door.
  if (lang === 'ja') return `${f.format(at(from))}～${f.format(at(to))}`;
  return to < from ? `${f.format(at(from))} – ${f.format(at(to))}` : f.formatRange(at(from), at(to));
}

/** What the business does now, for one line: open until, opens at, or closed today. Undefined when no hours are set. */
export function openNow(b: HoursSource | undefined, timeZone: string, now = new Date()): { k: 'open' | 'opens' | 'closed'; at?: string } | undefined {
  if (!b?.hours?.length) return undefined;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
  const at = `${p.hour}:${p.minute}`;
  const day = weekHours(b).find((d) => p.weekday!.startsWith(d.day));
  if (day?.state !== 'open') return { k: 'closed' };
  const inside = day.ranges.find((r) => at >= r.opens && (at < r.closes || r.closes < r.opens));
  const next = day.ranges.find((r) => at < r.opens);
  return inside ? { k: 'open', at: inside.closes } : next ? { k: 'opens', at: next.opens } : { k: 'closed' };
}

/**
 * Today in two facts: how the business stands by the hours of the week, and the line that visitors read at the top of every page while one stands
 * there. The line can say that this day is different, or something else; so beside it the first one says where it comes from. `gone`: somebody took
 * the line away, or let it end, and visitors read it until the next publish. Undefined without both.
 */
export function useToday(): { hours?: string; line?: string; gone?: boolean } | undefined {
  const { t, lang } = useI18n();
  const site = useSite();
  const live = useLiveMaybe();
  const st = site.info!.settings, { business } = factsOf(st);
  const lineOf = ({ announcement: a }: ReturnType<typeof factsOf>) => (a && !(a.until && Date.parse(a.until) <= Date.now()) ? pick(a.text, site.locale, st) : '');
  const stored = lineOf(factsOf(st)), was = live?.pending?.live && live.changes.find((c) => c.key === 'settings:line')?.patch;
  const line = stored || (was ? lineOf(factsOf(mergePatch(st, was))) : '');
  const now = openNow(business, zoneOf(st));
  if (!now && !line) return undefined;
  return { hours: now && t('home.' + now.k + (line ? 'Week' : ''), { at: now.at ? clock(lang, now.at) : '' }), line, gone: !stored };
}
