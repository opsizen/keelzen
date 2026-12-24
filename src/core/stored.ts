// How settings and forms are kept in the database. After an upgrade the way back stays open (docs/upgrade.md), so an older release has to read,
// show and change what this one stored. A value that it would not know is stored as one that it knows and does no harm with, and what it
// stands for is named in a key beside it, which an older release leaves alone. Site keeps its records through here, publish.ts its snapshots
// and undo.ts the revisions; commands, the admin and the renderer never see the stored form.
//
// A value that a new release adds to an enum or a type of these records gets its place here, and an example in tests/new-data.ts.
import type { FormDef } from './forms.js';
import { bookingHours, type HoursSource } from './hours.js';
import { NotificationsSchema, type Settings } from './schema.js';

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

/** A record from the database as this version works with it; Site and publish.ts then apply the schema of today. */
export const readStored = (entity: string, value: any): any => (entity === 'settings' ? readSettings(value) : entity === 'form' ? readForm(value) : value);
