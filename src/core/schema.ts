// zod schemas for every record of a site. Form types live in forms.ts (portable, no zod).
export type { FormDef } from './forms.js';
// Settings and tokens use looseObject so later versions can add keys without losing data.
import { z } from 'zod';
import { DAY_CODES } from './hours.js';
import { EXAMPLES } from './starter.js';
import { EASE } from './motion.js';
import { VERIFIERS, pastedCode, type Verifier } from './verification.js';

export const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'A color must be a 6-digit hex code, for example "#8a6624".');
export const idStr = z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/, 'Lowercase letters, digits and hyphens, starting with a letter or digit.');
export const slugStr = z.string().regex(/^([a-z0-9][a-z0-9-]{0,79})?$/, 'Slug: lowercase letters, digits and hyphens ("" = locale home page).');
export const localeStr = z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, 'Locale: a BCP 47 language tag like "en", "vi" or "es-MX"; Chinese is "zh" or "zh-CN" in simplified characters and "zh-TW" or "zh-HK" in traditional ones.');
/** Links written by configuration: http(s), tel:, mailto:, a site path or #anchor — never javascript: or data:. */
export const safeHref = z.string().max(2000).regex(/^(?:https?:\/\/|tel:|mailto:|\/(?!\/)|#)[^\s"<>]*$/, 'A link must start with https://, http://, tel:, mailto:, / or #.');

export const COLOR_ROLES = [
  'primary', 'primary-ink', 'accent', 'accent-ink', 'ink', 'ink-soft', 'muted',
  'surface', 'surface-alt', 'surface-dark', 'border', 'success', 'warning', 'danger',
] as const;
export type ColorRole = (typeof COLOR_ROLES)[number];
export const FONT_SIZES = ['xs', 's', 'm', 'l', 'xl', '2xl', '3xl', '4xl'] as const;
export const SPACES = ['3xs', '2xs', 'xs', 's', 'm', 'l', 'xl', '2xl', '3xl'] as const;
export const RADII = ['none', 's', 'm', 'l', 'pill'] as const;

const colors = z.object(Object.fromEntries(COLOR_ROLES.map((r) => [r, hex])) as Record<ColorRole, typeof hex>);
const fontRef = z.looseObject({
  family: idStr.describe('Font id from fonts.list, for example "playfair-display".'),
  weight: z.number().int().min(100).max(900).optional(),
  weights: z.array(z.number().int().min(100).max(900)).max(4).optional().describe('Extra weights to load for this family.'),
});
const pair = z.tuple([z.number(), z.number()]);

export const TokensSchema = z.strictObject({
  preset: z.string().optional(),
  colors,
  fonts: z.looseObject({
    heading: fontRef, body: fontRef, accent: fontRef.optional().describe('Decorative font (script slogans). Used by the ff-accent class.'),
    numerals: z.enum(['auto', 'lining', 'tabular', 'oldstyle']).optional().describe('Digit style of the whole site: "lining" (all digits cap height — prices read better in serif fonts like Playfair Display, whose default digits are old-style), "tabular" (lining, equal width), "oldstyle", "auto" (font default). Prices, stats and hours always use lining tabular digits.'),
  }),
  /** Font sizes: [px at 390 wide, px at 1440 wide] → clamp(). */
  fontSize: z.object(Object.fromEntries(FONT_SIZES.map((k) => [k, pair])) as Record<(typeof FONT_SIZES)[number], typeof pair>),
  space: z.object(Object.fromEntries(SPACES.map((k) => [k, z.number()])) as Record<(typeof SPACES)[number], z.ZodNumber>),
  radius: z.object({ none: z.number(), s: z.number(), m: z.number(), l: z.number(), pill: z.number() }),
  shape: z.looseObject({ card: z.enum(RADII), button: z.enum(RADII), input: z.enum(RADII) }),
  shadow: z.object({ s: z.string(), m: z.string(), l: z.string() }),
  layout: z.looseObject({ container: z.number(), gutter: z.number() }),
  motion: z.strictObject({
    duration: z.number().min(0).max(5000).optional().describe('Length of an entrance in milliseconds (default 600).'),
    distance: z.number().min(0).max(200).optional().describe('How far an element comes in from, in pixels (default 20).'),
    ease: z.string().max(80).regex(EASE, 'An easing like "ease-out" or "cubic-bezier(.2,.65,.3,1)".').optional(),
    stagger: z.number().min(0).max(1000).optional().describe('Milliseconds between the parts of a group (default 70).'),
  }).optional().describe('Entrances with data-kz-in, and --kz-motion-duration, -distance, -ease and -stagger for the site stylesheet.'),
});
export type Tokens = z.infer<typeof TokensSchema>;

/** Text that may differ per locale: a plain string (all locales) or a map locale → text. */
export const localized = z.union([z.string(), z.record(localeStr, z.string())]);
export type Localized = z.infer<typeof localized>;

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time as "HH:MM" (24-hour), for example "09:30".');
export const emailStr = z.string().max(254).regex(/^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]{2,}$/, 'An email address like "owner@example.com".');
const fieldName = z.string().regex(/^[a-z][a-z0-9_]{0,40}$/, 'Field name: lowercase letters, digits and _, starting with a letter.');

export const FORM_FIELD_TYPES = ['text', 'email', 'tel', 'textarea', 'select', 'radio', 'checkbox', 'date', 'time', 'datetime', 'number', 'hidden'] as const;
export const FormOptionSchema = z.union([
  z.string().min(1).max(200),
  z.object({ value: z.string().min(1).max(200), label: localized, group: localized.optional() }),
]).transform((o) => (typeof o === 'string' ? { value: o, label: o } : o));

export const FormFieldSchema = z.object({
  name: fieldName,
  type: z.enum(FORM_FIELD_TYPES).default('text'),
  label: localized,
  required: z.boolean().optional(),
  placeholder: localized.optional().describe('Hint inside the input; for type "hidden" it is the submitted value.'),
  options: z.array(FormOptionSchema).max(200).optional().describe('select / radio / checkbox (multi). Strings or {value,label}.'),
  optionsFrom: z.object({
    type: idStr.describe('Item type id, for example "services".'),
    valueField: z.string().max(40).optional().describe('Default "title" (default-locale title).'),
    labelField: z.string().max(40).optional().describe('Default "title" (localized per entry translation).'),
    groupField: z.string().max(40).optional().describe('Field that groups options (<optgroup>), for example "category".'),
  }).optional().describe('Fill options from published entries of an item type at render time.'),
  min: z.union([z.string().max(20), z.number()]).optional().describe('number: a number; date: "YYYY-MM-DD" or days from today; time: "HH:MM".'),
  max: z.union([z.string().max(20), z.number()]).optional(),
  step: z.number().positive().optional(),
  maxLength: z.number().int().min(1).max(10_000).optional(),
  pattern: z.string().max(300).optional().describe('Regular expression the whole value must match.'),
  width: z.enum(['full', 'half']).optional().describe('half = two fields per row on wide screens.'),
});

export const BookingSchema = z.object({
  timezone: z.string().min(1).max(64).describe('IANA time zone, for example "America/Chicago". Defaults to the site time zone.'),
  openHours: z.union([z.literal('business'), z.array(z.object({ day: z.number().int().min(0).max(6).describe('0 = Sunday … 6 = Saturday'), open: hhmm, close: hhmm })).max(28)]).optional()
    .describe('When a visit can start. "business" = the opening hours of the site (settings.business.hours), also after they change; rows = hours of its own.'),
  slotMinutes: z.number().int().min(5).max(480).optional().describe('Time grid of the time select (default 30).'),
  leadTimeMinutes: z.number().int().min(0).max(43_200).optional().describe('Earliest booking = now + this.'),
  maxDaysAhead: z.number().int().min(1).max(730).optional(),
  closedMessage: localized.optional().describe('Visitor message when the form is closed on the chosen date (default "We are closed on this day…"). Use it when those days are not known, e.g. "Please call us to book on weekends."'),
});

export const NotifySchema = z.object({
  to: z.array(emailStr).min(1).max(10),
  subject: localized.optional().describe('Placeholders: {site}, {form}, {<field name>}.'),
  replyToField: fieldName.optional().describe('Email field whose value becomes Reply-To.'),
  autoReply: z.object({ field: fieldName, subject: localized, body: localized }).optional().describe('Confirmation email to the visitor (field = their email field).'),
});

export const FORM_KINDS = ['contact', 'booking', 'giftcard', 'custom'] as const;
export const FormDefSchema = z.object({
  id: idStr,
  fields: z.array(FormFieldSchema).min(1).max(40),
  submitLabel: localized.optional(),
  success: localized.optional(),
  failure: localized.optional(),
  kind: z.enum(FORM_KINDS).optional(),
  booking: BookingSchema.optional(),
  notify: NotifySchema.optional(),
});

export const NotificationsSchema = z.looseObject({
  provider: z.enum(['none', 'cloudflare', 'resend', 'webhook', 'log']).default('none'),
  from: z.string().max(200).optional().describe(`Sender, for example "${EXAMPLES.bakery.name} <orders@example.com>" (Cloudflare: a domain set up in Email Service; Resend: a verified domain).`),
  to: z.array(emailStr).max(10).optional().describe('Default recipients when a form has no notify.to.'),
});
export type NotificationSettings = z.infer<typeof NotificationsSchema>;

const hoursRow = z.object({
  days: z.array(z.enum(DAY_CODES)).min(1),
  opens: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  closes: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  closed: z.boolean().optional().describe('true = closed on these days (no opens/closes).'),
}).refine((r) => (r.closed ? !r.opens && !r.closes : !!r.opens && !!r.closes), { message: 'An hours row needs opens and closes ("HH:MM"), or closed: true without times.' });
export type HoursRow = z.infer<typeof hoursRow>;

export const BusinessSchema = z.looseObject({
  type: z.string().default('LocalBusiness').describe('schema.org type, for example "Bakery", "AutoRepair", "Dentist"; "LocalBusiness" when none fits.'),
  legalName: z.string().optional(),
  phone: z.string().optional().describe('Main phone in E.164 or local format, used for tel: links.'),
  phoneDisplay: z.string().optional(),
  email: z.string().optional(),
  address: z.looseObject({
    street: z.string().optional(), locality: z.string().optional(), region: z.string().optional(),
    postalCode: z.string().optional(), country: z.string().optional().describe('Code like "US" or "JP". The site writes the parts of the address in the order of this country.'),
  }).optional(),
  geo: z.object({ lat: z.number(), lng: z.number() }).optional(),
  hours: z.array(hoursRow).optional().describe('Opening hours; rendered by <kz-slot name="hours">, the footer and schema.org. Several rows may name the same day (split shifts). A row {days, closed:true} marks closed days.'),
  hoursUnlisted: z.enum(['closed', 'unknown']).optional().describe('Days that no hours row names: "closed" (default) shows them as Closed; "unknown" leaves them out everywhere (hours table, footer, schema.org, booking) so no closing day is invented.'),
  priceRange: z.string().optional(),
  mapEmbed: z.string().regex(/^https:\/\//).optional().describe('https address shown in an <iframe> where the page has the slot "map": the embed address of Google Maps, or any other https page; which one is not checked.'),
  directionsUrl: safeHref.optional(),
  sameAs: z.array(z.string().url()).optional().describe('Addresses of social profiles: links in the footer with the icon and the name of the network (a globe and the host name when it is not known), and sameAs of schema.org.'),
});

const NotFoundSchema = z.looseObject({
  title: localized.optional().describe('Heading, for example {"en":"Nothing here"}.'),
  text: localized.optional(),
  button: localized.optional().describe('Label of the button, which leads to the home page.'),
});

/** Written out by UrlTable.hrefIn. */
const sharedHref = safeHref.describe('One link for all languages: to a page or an entry it leads to the translation in the language that is shown. To lead everybody to a language that is not the main one, link to its home page, like "/vi", or to a page in it under one text for all languages.');
const ctaRef = z.object({ label: localized, href: sharedHref, icon: z.string().optional() });
const hostStr = z.string().max(253).regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/, 'A host name like "example.com" or "www.example.com" (no https://, no path).');

const siteCode = (who: Verifier) => z.string().max(2000).transform((text, ctx) => {
  const { code, of } = pastedCode(text);
  if (of && of !== who) ctx.addIssue(`This is the tag for ${of}, not for ${who}. Send it as seo.verification.${of}.`);
  if (!code) ctx.addIssue(`A code of letters, digits, "-", "_" and "=", or the whole tag: <meta name="${VERIFIERS[who]}" content="…">.`);
  return code ?? '';
}).optional();

export const SettingsSchema = z.looseObject({
  name: z.string().min(1).max(120),
  tagline: localized.optional(),
  description: localized.optional(),
  locales: z.array(localeStr).min(1).default(['en']),
  defaultLocale: localeStr.default('en'),
  currency: z.string().regex(/^[A-Z]{3}$/, 'A currency code of three capital letters, like "USD" or "EUR".').optional().describe('ISO 4217 code of the prices, for example "EUR"; without it they are shown in USD. It is stated as the accepted currency in the schema.org data: set it only when the owner named it.'),
  timezone: z.string().default('UTC').describe('IANA time zone of the business, for example "America/Chicago".'),
  home: z.string().optional().describe('Page translation group shown at "/" (defaults to the page with slug "").'),
  primaryDomain: hostStr.optional().describe('The one public host name (for example "example.com"): canonical URLs, og:url, JSON-LD, sitemap, robots, llms.txt and the static export use https://<primaryDomain>. Default: the domain that the site had first; those that come later change nothing.'),
  redirectToPrimary: z.boolean().default(false).describe('true: page requests on other mapped domains (old domains), and on the same name with "www." or without it, are led to primaryDomain (301). Beside other sites of the server that second name has to be mapped too (site.domains.add); the only site, or the default one, answers there anyway. Never for localhost, IP addresses, /admin, /mcp, /api or /_kz, and not in a static export.'),
  trailingSlash: z.boolean().optional().describe('true: every address that the site writes ends with "/", like /about/, for a website whose former addresses did. /about and /about/ show the same page with it and without, which names the one of this setting as its canonical address. Files like feed.xml have none, and commands take and give paths without it. Default: off.'),
  icon: z.string().regex(/^\/media\/[^\s"<>?#]+\.(png|svg)$/, 'icon must be a /media/… path to a PNG or SVG file (media.upload).').optional().describe('Site icon: a square PNG (at least 512×512) or SVG from media.upload. Serves /favicon.ico, /apple-touch-icon.png, /_kz/icon-192.png, /_kz/icon-512.png and /site.webmanifest, and adds the <link> tags.'),
  logo: z.looseObject({
    src: z.string().optional(), alt: z.string().optional(), text: z.string().optional(),
    element: z.string().max(60).optional().describe('A custom element that a script of the site defines (scripts.list), like "my-logo": it stands in the header in place of the picture. Needs src: the picture stands inside it, people see it without JavaScript, and its shape keeps the room.'),
  }).default({}),
  business: BusinessSchema.default({ type: 'LocalBusiness' }),
  header: z.looseObject({
    menu: z.string().default('main'),
    sticky: z.boolean().default(true),
    search: z.string().max(300).regex(/^\/(?!\/)[^\s"<>?#]*$/, 'The address of a page of the site, like "/blog".').optional().describe('Address of the page with <kz-slot name="search">, like "/blog": every page then has a search field in the header, on phones an icon that opens it, and the words are searched on that page, in the language of the reader. Default: none.'),
    cta: ctaRef.optional(),
    ctaOnMobile: z.boolean().default(true).describe('Show the header CTA on phones (compact), beside a search only where there is room. false = hide it below 768 px (the dock can carry it).'),
  }).default({ menu: 'main', sticky: true, ctaOnMobile: true }),
  footer: z.looseObject({
    menu: z.string().default('footer'),
    text: localized.optional(),
    note: localized.optional().describe('Closing line, printed instead of "© <year> <name>. All rights reserved.": {year} is the current year, "" prints no line.'),
  }).default({ menu: 'footer' }),
  notFound: NotFoundSchema.optional().describe('Texts of the 404 page, for all locales or each its own. A text that is left out or empty is the standard one in the language of the page.'),
  gone: z.looseObject({ title: localized.optional(), text: localized.optional() }).optional().describe('The same where something was removed for good (a redirect with code 410); the button there is that of notFound. Above a notFoundPage they stand in one line.'),
  notFoundPage: idStr.optional().describe('Page translation group whose sections stand at every address that is not there, in place of the texts of notFound, each translation in its language. No visitor gets to such a page by an address of its own: it is in no sitemap and no search. Default: none.'),
  legal: z.looseObject({ privacy: idStr.optional(), terms: idStr.optional() }).optional().describe('Two pages of the site, each as its translation group, that buyers find at the checkout and on every page of an order: the privacy page and the one with the terms. Each buyer gets the translation, else the page of the main language; one that is not published has no link. The owner decides on both and on what they say. Default: none.'),
  dock: z.looseObject({
    enabled: z.boolean().default(false),
    call: z.boolean().default(true),
    cta: ctaRef.optional(),
  }).default({ enabled: false, call: true }).describe('Fixed bottom bar on phones (call button + main action).'),
  announcement: z.looseObject({
    text: localized,
    href: sharedHref.optional(),
    until: z.string().datetime({ offset: true }).optional().describe('ISO time with offset; the bar hides itself after this.'),
  }).optional(),
  seo: z.looseObject({
    titleTemplate: z.string().default('%s | %site'),
    image: z.string().optional().describe('Share picture of every page without its own (seo.image, or the cover of an article): /media/… or https, PNG, JPEG, WebP or GIF, best 1200×630 pixels.'),
    noindex: z.boolean().default(false),
    verification: z.looseObject({ google: siteCode('google'), bing: siteCode('bing'), pinterest: siteCode('pinterest'), yandex: siteCode('yandex'), facebook: siteCode('facebook') }).optional()
      .describe('Shows search engines and networks whose website it is: the code that each of them gives for a <meta> tag, or the whole tag, of which the code is kept. It stands on the home page.'),
  }).default({ titleTemplate: '%s | %site', noindex: false }),
  pageTransitions: z.boolean().optional().describe('true: pages change with a short cross-fade in browsers that can (view transitions between pages), not with reduced motion. Default: off.'),
  css: z.string().max(200_000).default('').describe('Site stylesheet (theme.setCss).'),
  notifications: NotificationsSchema.optional().describe('Lead notifications (notifications.set). The provider secret is stored apart and never shown.'),
});
export type Settings = z.infer<typeof SettingsSchema>;
/** The currency that prices are shown in. */
export const currencyOf = (s: Pick<Settings, 'currency'>): string => s.currency ?? 'USD';

export const SeoSchema = z.looseObject({
  title: z.string().max(200).optional(),
  description: z.string().max(400).optional(),
  image: z.string().optional().describe('Share picture: /media/… or https, PNG, JPEG, WebP or GIF, best 1200×630 pixels, no SVG. Without it: the cover of an article, seo.image of the settings, the first picture of the page at least 600 pixels wide.'),
  noindex: z.boolean().optional(),
  canonical: z.string().optional(),
  schema: z.array(z.record(z.string(), z.unknown())).max(10).optional().describe('Extra schema.org JSON-LD objects for this page (each needs "@type").'),
});
export type Seo = z.infer<typeof SeoSchema>;

/** Only an item with children can be without `href`: it is the heading of its sub-items. */
export interface MenuItem { label: string; href?: string; children?: MenuItem[] }
export const MenuItemSchema: z.ZodType<MenuItem> = z.object({
  label: z.string().min(1).max(80),
  href: safeHref.optional().describe('Required, except for an item with children that is only their heading.'),
  children: z.lazy(() => z.array(MenuItemSchema).max(30)).optional().describe('Sub-items: a submenu in the header, a column under the label in the footer.'),
}).refine((it) => it.href || it.children?.length, { path: ['href'], message: 'An item without sub-items needs a link' });

export const FIELD_TYPES = ['text', 'richtext', 'number', 'money', 'bool', 'date', 'select', 'image', 'url', 'ref'] as const;
export const ITEM_KINDS = ['article', 'category', 'author'] as const;
export const ItemTypeSchema = z.object({
  name: z.string().min(1),
  kind: z.enum(ITEM_KINDS).optional().describe('What the entries are in a blog: "article" gets a feed, BlogPosting data and newest-first lists; "category" and "author" are what articles refer to. Categories can stand below others when their type has a ref field "parent" to itself; a second type of categories serves as tags, in the field "tags" of articles. blog.setup creates them all. Omit for services, team, prices.'),
  fields: z.array(z.object({
    name: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
    label: z.string().min(1),
    type: z.enum(FIELD_TYPES),
    required: z.boolean().default(false),
    options: z.array(z.object({ slug: idStr, name: localized })).optional(),
    to: idStr.optional().describe('ref: id of the item type it links to.'),
    many: z.boolean().optional().describe('ref: true = a list of entries, else one.'),
  })).max(60),
  url: z.string().regex(/^\/[a-z0-9{}/-]*$/).optional().describe('URL pattern for entry pages, for example "/services/{slug}". Omit: entries have no pages (list only).'),
  template: z.string().optional().describe('Component rendered for each entry page; <kz-field name="…"> prints fields.'),
  card: z.string().optional().describe('Component rendered for each entry in <kz-slot name="list">.'),
  sort: z.string().optional().describe('Default order: "order", "title", "-date", or a field name (prefix "-" = descending). Without it: "order", and "-date" for articles.'),
  order: z.number().int().optional().describe('Place of the type in types.list and the menu of the admin: lower first, equal ones by id; 0 until somebody sets one. Left out: it stays as it is.'),
});
export type ItemType = z.infer<typeof ItemTypeSchema>;

export interface Page {
  id: string;
  locale: string;
  slug: string;
  title: string;
  parent?: string;
  group: string;
  status: 'draft' | 'published';
  sections: string[];
  seo: Seo;
  navTitle?: string;
  order: number;
  updatedAt: string;
}

export interface Entry {
  id: string;
  type: string;
  locale: string;
  slug: string;
  /** The whole address of its page when it has one of its own, like "/guides/web/first-steps"; else the url of its type makes it. */
  path?: string;
  title: string;
  group: string;
  status: 'draft' | 'published';
  fields: Record<string, unknown>;
  sections: string[];
  seo: Seo;
  date?: string;
  order: number;
  updatedAt: string;
  /** When its words changed last, where something else was saved since (words.ts). Whoever writes other words leaves it out. */
  textAt?: string;
  /** The same moment, where somebody has set it. It counts as content, and goes when somebody writes other words. */
  changedAt?: string;
  /** What the feed of its former website called it (guid). The feed here says the same, so that nobody who reads it sees an old article as a new one. */
  guid?: string;
}
/** An entry without what is long to read. */
export type EntryOutline = Omit<Entry, 'fields' | 'date'>;

export interface MediaItem {
  path: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  /** Alt text in the default locale; the fallback for locales without their own. */
  alt?: string;
  /** Alt text per other locale ({vi: "…"}). */
  alts?: Record<string, string>;
  sha: string;
  /** Another file had this path before: pages then name the hash in the address, so no cache shows the wrong one. */
  replaced?: boolean;
  createdAt: string;
}

/** `from`: one address, a short one of WordPress, "/?p=14907", or a whole folder, "/old/*"; with "/new/*" as `to` its rest is carried over. Code 410: gone for good, `to` is empty then. */
export interface Redirect { from: string; to: string; code: number; auto: boolean }
