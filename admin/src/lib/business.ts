// The Business screen without its fields: what the settings say as a form, what is wrong in it, and the patch of what changed.
import { addDays, fromMinutes, toMinutes, validTimeZone, zonedClock } from '../../../src/core/forms';
import { hoursRows, weekHours, type DayHours } from '../../../src/core/hours';
import type { Settings } from '../../../src/core/schema';
import { textFor } from '../../../src/i18n';
import { same, type Localized } from '../screens/shared';
import { cleanHref } from './sectionText';
import type { SiteSettings } from './session';

const ADDRESS = ['street', 'locality', 'region', 'postalCode', 'country'] as const;
const PLAIN = ['type', 'phone', 'phoneDisplay', 'email', 'directionsUrl', 'mapEmbed'] as const;

export interface BusinessForm extends Record<(typeof PLAIN)[number], string> {
  address: Record<(typeof ADDRESS)[number], string>;
  /** Monday first, like on the site. */
  days: DayHours[];
  /** The line at the top of every page: its text in each language, its link, and when it ends, as stored. */
  texts: Record<string, string>;
  href: string;
  until: string;
}

type Facts = Pick<Settings, 'business' | 'announcement'>;
export const factsOf = (st: SiteSettings) => st as unknown as Partial<Facts>;
/** Time zone of the site; one that the browser does not know would stop the screen. */
export const zoneOf = (st: SiteSettings) => (validTimeZone(st.timezone) ? st.timezone : 'UTC');

export function formOf(st: SiteSettings): BusinessForm {
  const { business: b, announcement: a } = factsOf(st);
  return {
    ...(Object.fromEntries(PLAIN.map((k) => [k, b?.[k] ?? ''])) as Record<(typeof PLAIN)[number], string>),
    type: b?.type || 'LocalBusiness',
    address: Object.fromEntries(ADDRESS.map((k) => [k, b?.address?.[k] ?? ''])) as BusinessForm['address'],
    days: weekHours(b?.hours?.length ? b : { hoursUnlisted: 'unknown' }),
    texts: Object.fromEntries(st.locales.map((l) => [l, textFor(a?.text, l)])),
    href: a?.href ?? '',
    until: a?.until ?? '',
  };
}

/** The form as it is stored: without spaces around texts, links as the site needs them, the periods of a day in their order. */
export function tidy(f: BusinessForm): BusinessForm {
  const trim = <T extends Record<string, string>>(o: T) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.trim()])) as T;
  const { address, days, texts, ...plain } = f;
  const p = trim(plain);
  return {
    ...p, address: trim(address), texts: trim(texts),
    days: days.map((d) => (d.state === 'open' ? { ...d, ranges: [...d.ranges].sort((a, b) => a.opens.localeCompare(b.opens)) } : d)),
    href: cleanHref(p.href), directionsUrl: cleanHref(p.directionsUrl),
    // Google Maps gives the whole <iframe> to copy.
    mapEmbed: /<iframe[^>]*\ssrc="([^"]+)"/i.exec(p.mapEmbed)?.[1]?.replaceAll('&amp;', '&') ?? cleanHref(p.mapEmbed),
  };
}

/** The digits of a number, letters as on the keys of a phone. */
const digits = (s: string) => s.toUpperCase().replace(/[A-Z]/g, (c) => '22233344455566677778889999'[c.charCodeAt(0) - 65]!).replace(/\D/g, '');
/** The number that a phone calls is in what visitors read, whether that has the country code, a zero in front or an extension. */
const sameNumber = (called: string, written: string) => digits(written).includes(digits(called).slice(-6));

/** The line at the top had an end, and visitors no longer see it. */
export const ended = (until: string) => !!until && Date.parse(until) <= Date.now();

/** The period goes on after midnight. */
export const overnight = (r: { opens: string; closes: string }) => r.closes < r.opens;

/** The place of a mistake (`days.Su.0` = first period of Sunday) and the key of its text. Only what changed is checked. */
export function mistakes(form: BusinessForm, was: BusinessForm, st: SiteSettings): Record<string, string> {
  const f = tidy(form), stored = tidy(was);
  const out: Record<string, string> = {};
  const changed = (...keys: (keyof BusinessForm)[]) => keys.some((k) => !same(f[k], stored[k]));
  if (changed('phone', 'phoneDisplay')) {
    if (!f.phone && f.phoneDisplay) out.phone = 'business.errPhoneMissing';
    else if (f.phone && (!/^\+?[\d\s().\/-]+$/.test(f.phone) || digits(f.phone).length < 3)) out.phone = 'business.errPhone';
    else if (f.phoneDisplay && !sameNumber(f.phone, f.phoneDisplay)) out.phoneDisplay = 'business.errOtherPhone';
  }
  if (changed('email') && f.email && !/^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]{2,}$/.test(f.email)) out.email = 'business.errEmail';
  if (changed('directionsUrl') && f.directionsUrl && !/^https?:\/\/[^\s"<>]+$/i.test(f.directionsUrl)) out.directionsUrl = 'business.errLink';
  if (changed('mapEmbed') && f.mapEmbed && !/^https:\/\/[^\s"<>]+$/.test(f.mapEmbed)) out.mapEmbed = 'business.errLink';
  if (changed('href') && f.href && !/^(https?:\/\/|tel:|mailto:|\/(?!\/)|#)[^\s"<>]*$/.test(f.href)) out.href = 'business.errHref';
  if (!factsOf(st).announcement && (f.href || f.until) && !Object.values(f.texts).some(Boolean)) out.texts = 'business.errText';
  for (const d of form.days) if (d.state === 'open') {
    d.ranges.forEach((r, i) => {
      const [from, to] = [toMinutes(r.opens), toMinutes(r.closes)];
      const before = d.ranges.some((x, j) => (x.opens < r.opens || (x.opens === r.opens && j < i)) && toMinutes(x.closes) + (overnight(x) ? 1440 : 0) > from);
      if (from === to) out[`days.${d.day}.${i}`] = 'business.errSameTime';
      else if (before) out[`days.${d.day}.${i}`] = 'business.errOverlap';
    });
  }
  if (!changed('days')) for (const k of Object.keys(out)) if (k.startsWith('days.')) delete out[k];
  return out;
}

/** The patch for site.update; undefined: nothing changed. What was not touched is not in it, so that saving the hours approves no e-mail address. */
export function patchOf(form: BusinessForm, was: BusinessForm, st: SiteSettings): Record<string, unknown> | undefined {
  const f = tidy(form), stored = tidy(was);
  const { business: b, announcement: a } = factsOf(st);
  const business: Record<string, unknown> = {};
  for (const k of PLAIN) if (f[k] !== stored[k]) business[k] = f[k] || null;
  if (!same(f.address, stored.address)) {
    business.address = Object.values(f.address).some(Boolean) ? Object.fromEntries(ADDRESS.map((k) => [k, f.address[k] || null])) : null;
    if (b?.geo) business.geo = null; // the place of the old address
  }
  if (!same(f.days, stored.days)) {
    const rows = hoursRows(f.days);
    business.hours = rows.length ? rows : null;
    if (rows.length && f.days.some((d) => d.state === 'unknown')) business.hoursUnlisted = 'unknown';
  }
  const texts = Object.values(f.texts);
  const line = !texts.some(Boolean) ? (a ? null : undefined)
    : same([f.texts, f.href, f.until], [stored.texts, stored.href, stored.until]) ? undefined
      : { ...(same(f.texts, stored.texts) ? {} : { text: textOf(f.texts, a?.text) }), href: f.href || null, until: f.until || null };
  if (!Object.keys(business).length && line === undefined) return undefined;
  return { ...(Object.keys(business).length ? { business } : {}), ...(line === undefined ? {} : { announcement: line }) };
}

/** What is stored of a text by language: one text when all languages have the same, as long as none was stored by language: there may be one that the site does not show now. */
export function textOf(texts: Record<string, string>, was: Localized | undefined): unknown {
  const all = Object.values(texts);
  if (typeof was !== 'object' && all.every((x) => x === all[0])) return all[0];
  return Object.fromEntries(Object.entries(texts).map(([l, x]) => [l, x || null]));
}

/** The moment a day begins in a time zone, as ISO time with the offset there. */
export function dayStart(date: string, tz: string): string {
  const utc = Date.parse(`${date}T00:00:00Z`);
  const clock = (at: number) => zonedClock(new Date(at), tz);
  const ahead = (at: number) => { const c = clock(at); return Date.parse(`${c.date}T00:00:00Z`) / 60_000 + c.minutes - Math.floor(at / 60_000); };
  // Two offsets when the clocks change around that midnight: the first moment that has this date there.
  const at = [utc - 86_400_000, utc + 86_400_000].map((x) => utc - ahead(x) * 60_000).sort((a, b) => a - b).find((x) => clock(x).date === date) ?? utc;
  const off = ahead(at);
  return `${date}T${fromMinutes(clock(at).minutes)}:00${off < 0 ? '-' : '+'}${fromMinutes(Math.abs(off))}`;
}
/** The last day on which the line shows, for the time when it ends, and back. */
export const lastDayOf = (until: string, tz: string) => (isNaN(Date.parse(until)) ? '' : zonedClock(new Date(Date.parse(until) - 1), tz).date);
export const untilAfter = (day: string, tz: string) => dayStart(addDays(day, 1), tz);

/** Every quarter of an hour, and the times `more`. */
export const quarters = (...more: string[]): string[] => [...new Set([...Array.from({ length: 96 }, (_, i) => fromMinutes(i * 15)), ...more])].sort();

/** Kinds of business in schema.org that visitors look for; a text of its own each (business.type.<kind>). */
export const KINDS = ['AccountingService', 'Attorney', 'AutoDealer', 'AutoRepair', 'Bakery', 'BarOrPub', 'BeautySalon', 'BedAndBreakfast', 'BikeStore', 'BookStore', 'CafeOrCoffeeShop', 'ChildCare', 'ClothingStore', 'DaySpa', 'Dentist', 'DryCleaningOrLaundry', 'Electrician', 'ExerciseGym', 'Florist', 'GeneralContractor', 'GroceryStore', 'HairSalon', 'Hotel', 'InsuranceAgency', 'JewelryStore', 'Locksmith', 'MedicalClinic', 'MovingCompany', 'NailSalon', 'PetStore', 'Pharmacy', 'Plumber', 'ProfessionalService', 'RealEstateAgent', 'Restaurant', 'RoofingContractor', 'Store', 'TattooParlor', 'TravelAgency', 'VeterinaryCare', 'LocalBusiness'];
/** A kind in words. A program can set any of schema.org; one that is not in the list reads "Shoe store" for "ShoeStore". */
export const kindName = (kind: string, t: (key: string) => string): string =>
  KINDS.includes(kind) ? t('business.type.' + kind) : kind.replace(/([a-z\d])([A-Z])|([A-Z])([A-Z][a-z])/g, '$1$3 $2$4').replace(/ [A-Z](?=[a-z])/g, (x) => x.toLowerCase());
