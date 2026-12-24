// How settings, design and content are kept in the database. After an upgrade the way back stays open (docs/upgrade.md), so an older release has to read,
// show and change what this one stored. A value that it would not know is stored as one that it knows and does no harm with, and what it
// stands for is named in a key beside it, which an older release leaves alone. Site keeps its records through here, publish.ts its snapshots
// and undo.ts the revisions; commands, the admin and the renderer never see the stored form.
//
// A value that a new release adds to an enum or a type of these records gets its place here, and so does a new tag of the platform; each has an
// example in tests/new-data.ts. Kinds of records that the older ones do not know are in db-schema.ts, and so is the column that keeps the order of an
// item type, which they drop from a definition that they save. A new key in the settings and a new attribute need nothing here: they keep both.
import { FONTS } from '../generated/fonts.js';
import type { FormDef } from './forms.js';
import { bookingHours, type HoursSource } from './hours.js';
import { parse } from './html/ops.js';
import { NotificationsSchema, type Entry, type Settings, type Tokens } from './schema.js';
import type { SiteFonts } from './site-fonts.js';

type Loose = Record<string, any>;

/** The providers of 1.0.0. A later one is stored as "none", with its name in `laterProvider`: an older release then keeps the leads and emails nobody. */
const FIRST_PROVIDERS: readonly string[] = ['none', 'resend', 'webhook', 'log'];
const providers = NotificationsSchema.shape.provider.unwrap();

/** Settings without a currency say so in `noCurrency`: up to 1.0.1 every save wrote USD into them. */
export function storedSettings(s: Settings): Settings {
  const n = s.notifications;
  return {
    ...s, ...(s.currency === undefined ? { noCurrency: true } : {}),
    ...(n && !FIRST_PROVIDERS.includes(n.provider) ? { notifications: { ...n, provider: 'none', laterProvider: n.provider } } : {}),
  };
}
/** What an older release has set meanwhile wins. */
function readSettings({ noCurrency, currency, ...s }: Loose): Loose {
  if (currency !== undefined && !(noCurrency && currency === 'USD')) s.currency = currency;
  if (s.notifications?.laterProvider === undefined) return s;
  const { laterProvider, ...n } = s.notifications;
  if (n.provider !== 'none') return { ...s, notifications: n };
  return providers.safeParse(laterProvider).success ? { ...s, notifications: { ...n, provider: laterProvider } } : s;
}

/**
 * A form that follows the opening hours of the business (openHours "business") is stored with these hours as rows, like every form of 1.0.0, and
 * `hoursFrom` beside them. `business`: the hours now; Site.setSettings writes the rows again when they change.
 */
export function storedForm(def: FormDef, business: HoursSource): unknown {
  if (def.booking?.openHours !== 'business') return def;
  const { openHours: _, ...booking } = def.booking;
  const rows = bookingHours(business)?.map((r) => (r.close === '24:00' ? { ...r, close: '23:59' } : r)); // 1.0.0 knows no 24:00
  return { ...def, booking: { ...booking, ...(rows?.length ? { openHours: rows } : {}), hoursFrom: 'business' } };
}
/** One that an older release saved has lost the key and keeps the hours it had. */
function readForm(f: Loose): Loose {
  if (f.booking?.hoursFrom !== 'business') return f;
  const { hoursFrom: _, ...booking } = f.booking;
  return { ...f, booking: { ...booking, openHours: 'business' } };
}

/** What stands for a font of the site in the releases before 1.0.3, which refuse each change of a design with a font that they do not know. */
const STAND_INS = { 'sans-serif': 'inter', serif: 'lora', handwriting: 'great-vibes' } as const;

/**
 * `motion` is stored within `layout`: up to 1.0.2 a design with a part of its own that is not known is refused, and with it the whole site, but
 * `layout` may hold more. A font of the site is stored as a built-in one of its kind, and `laterFamily` beside it names both.
 */
export function storedTokens({ motion, ...t }: Tokens, own: SiteFonts): unknown {
  const fonts = Object.fromEntries(Object.entries(t.fonts as Loose).map(([role, f]) => {
    if (typeof f?.family !== 'string' || FONTS.some((x) => x.id === f.family)) return [role, f];
    const shownAs = STAND_INS[own.get(f.family)?.category ?? 'sans-serif'];
    return [role, { ...f, family: shownAs, laterFamily: { id: f.family, shownAs } }];
  }));
  return { ...t, fonts, ...(motion ? { layout: { ...t.layout, motion } } : {}) };
}
/** Another font that an older release has set meanwhile wins. */
function readTokens(t: Loose): Loose {
  const fonts = Object.fromEntries(Object.entries((t.fonts ?? {}) as Loose).map(([role, f]) => {
    if (!f?.laterFamily) return [role, f];
    const { laterFamily: { id, shownAs }, ...rest } = f;
    return [role, rest.family === shownAs ? { ...rest, family: id } : rest];
  }));
  const { motion, ...layout } = (t.layout ?? {}) as Loose;
  return { ...t, fonts, layout, ...(motion ? { motion } : {}) };
}

/** Tags of the platform after 1.0.0. An older release publishes no page with a kz- tag that it does not know. */
const LATER_TAGS: readonly string[] = ['kz-video'];
const TAG = 'data-kz-tag';

/** HTML with other names for some of its elements. `rename`: the new name, and the text that comes after it or the attribute that goes. */
function renamed(html: string, rename: (el: Loose) => { name: string; more?: string; without?: string } | undefined): string {
  const cuts: { start: number; end: number; text: string }[] = [];
  const visit = (node: Loose) => {
    for (const el of (node.content ?? node).childNodes ?? []) {
      if (!el.tagName) continue;
      const to = rename(el), at = el.sourceCodeLocation;
      if (to && at?.startTag) {
        const start = at.startTag.startOffset + 1, gone = to.without && at.startTag.attrs?.[to.without];
        cuts.push({ start, end: start + el.tagName.length, text: to.name + (to.more ?? '') });
        if (gone) cuts.push({ start: gone.startOffset - 1, end: gone.endOffset, text: '' }); // with the space before it
        if (at.endTag) cuts.push({ start: at.endTag.startOffset + 2, end: at.endTag.startOffset + 2 + el.tagName.length, text: to.name });
      }
      visit(el);
    }
  };
  visit(parse(html));
  return cuts.sort((a, b) => b.start - a.start).reduce((s, c) => s.slice(0, c.start) + c.text + s.slice(c.end), html);
}
/** A later tag is stored as a <span> that says what it is. An older release shows only what is written between its tags. */
export const storedHtml = (html: string): string => (LATER_TAGS.some((t) => html.toLowerCase().includes(`<${t}`))
  ? renamed(html, (el) => (LATER_TAGS.includes(el.tagName) ? { name: 'span', more: ` ${TAG}="${el.tagName}"` } : undefined)) : html);
const readHtml = (html: string): string => (html.includes(TAG)
  ? renamed(html, (el) => {
    const name = el.tagName === 'span' && el.attrs.find((a: Loose) => a.name === TAG)?.value;
    return LATER_TAGS.includes(name) ? { name, without: TAG } : undefined;
  }) : html);

const inFields = (fields: Entry['fields'], to: (html: string) => string): Entry['fields'] =>
  Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === 'string' ? to(v) : v]));
export const storedEntry = <T extends Pick<Entry, 'fields'>>(e: T): T => ({ ...e, fields: inFields(e.fields, storedHtml) });
export const storedComponent = <T extends { html: string }>(c: T): T => ({ ...c, html: storedHtml(c.html) });

/** A record from the database as this version works with it; Site and publish.ts then apply the schema of today. */
export function readStored(entity: string, value: any): any {
  switch (entity) {
    case 'settings': return readSettings(value);
    case 'tokens': return readTokens(value);
    case 'form': return readForm(value);
    case 'section': return readHtml(value);
    case 'component': return { ...value, html: readHtml(value.html) };
    case 'entry': return { ...value, fields: inFields(value.fields ?? {}, readHtml) };
    default: return value;
  }
}
