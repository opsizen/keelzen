// What a website sells: its products, the orders of its buyers, and when one is paid.
//
// An order that costs something becomes paid in one place, Shop.settle, and only because the server itself has read from PayPal that the money of this very order was taken. The buyer who
// comes back, the call of PayPal (a webhook) and the timer all lead there: what they say is no more than the hint to ask. The rows are the queue, as with the leads (notifier.ts):
// memory only holds which sites have something waiting, so a sale survives a restart, a closed window and a webhook that never comes.
//
// Whoever goes to PayPal begins an unfinished purchase. It becomes an order, with a number, in one place too, Shop.become: when it is paid or needs the seller (shop-orders.ts). The others are deleted
// (Shop.drop) once PayPal has said that nothing was paid and nobody can pay any more. Money is only ever taken by the call in Shop.ask, and mayTake stores capture_at before it: what has that and no
// outcome is never deleted.
//
// However often a form is sent, it makes one purchase: Shop.sentBefore knows it by its number. And however many purchases are begun, those that nobody pays hold nothing up: orders are asked about first
// (Shop.askDue), and above KEPT the oldest unfinished ones go early (Shop.tooMany). Neither refuses a buyer anything.
//
// Only an order that a discount code (discounts.ts) made free is paid without PayPal, which takes no payment of 0: Shop.checkout makes it, and has counted the uses of the code in the same transaction.
//
// A refund goes the same way: that it was asked for is stored first, and it is one only when PayPal has said so. What an order includes is counted in one place, updatesEnd.
// Whether the seller gives refunds at all is one switch (givesRefunds). It stops only what is asked for here from then on (checkRefunds): what PayPal says still counts.
import { sayCall } from './calls.js';
import { TAKES, codeOf, findCode, isFree, quoteOf, type CodeTrouble, type Quote } from './discounts.js';
import { KzError, fail } from './errors.js';
import { normHost } from './instance.js';
import { isIPv4, isPrivateAddress } from './net.js';
import { redact } from './notify.js';
import { mappedDomains } from './origin.js';
import { localHost, mainDomain } from './domain.js';
import { CURRENCIES, PAYPAL_API, PayPal, amountOf, inUnits, issueOf, statusOf, takesCurrency, type LiveMode, type PayPalCapture, type PayPalOrder, type Tokens } from './paypal.js';
import type { Platform } from './platform.js';
import type { SiteDb } from './ports.js';
import { currencyOf, type Localized } from './schema.js';
import { hmacSha256Hex, safeEqual } from './sha256.js';
import type { Site } from './site.js';
import { takeRate } from './leads.js';
import { dropExpired, nextExpiry, publicVersions, type PublicVersion } from './shop-files.js';
import { addMonths, ensureLinkSecret, isReturn, returnProof } from './shop-link.js';
import { NEXT_NUMBER, NO_NUMBER, NUMBER, OPEN_MS } from './shop-orders.js';
import { randomHex } from './util.js';
import { formatMoney } from '../i18n/index.js';

const MINUTE = 60_000, HOUR = 60 * MINUTE;
/** How long a launch place, and the use of a discount code, is kept for somebody who is at PayPal. */
export const HOLD_MS = 30 * MINUTE;
/** When an open purchase is asked about next, by how often it was already (ms); then again and again after the last one. Until it is TAKEN_MS old, and after OPEN_MS until PayPal answers. */
const OPEN_EVERY = [2, 3, 5, 10, 20, 30, 60, 120].map((m) => m * MINUTE);
/** So long PayPal lets the money of an order be taken, when the seller has arranged nothing else there (https://developer.paypal.com/api/rest/integration/orders-api/api-use-cases/standard). */
const TAKEN_MS = 3 * HOUR;
/** How often an unfinished purchase is asked about after that, as long as PayPal was not asked for the money. */
const LATE_EVERY = 12 * HOUR;
/** So many unfinished purchases a website keeps for their whole time. The oldest above that go once they are TAKEN_MS old. */
const KEPT = 500;
/** How long none is cleared early after PayPal could not be asked about one. */
const REST_MS = 5 * MINUTE;
/** The same for a payment that PayPal holds back, for a check or until a bank has paid: that can take days. */
const PENDING_EVERY = [10 * MINUTE, HOUR, 3 * HOUR, 12 * HOUR, 24 * HOUR];
/** A purchase that PayPal never confirmed was sent nowhere, so nobody can pay it. */
const LOST_MS = 5 * MINUTE;
/** How PayPal is connected, for errors. */
export const CONNECT = `An admin connects it with ${sayCall('paypal.set', { mode: 'sandbox', clientId: '…', secret: '…' })}: make an app at https://developer.paypal.com/dashboard/applications and copy both from there.`;
/** The signed address with which a seller tries the checkout in sandbox mode. */
export const TEST_MS = 24 * HOUR;

/**
 * Per visitor address (hashed), per site and per order. `checkout`: orders begun, and apart from them tries with a discount code that does not count; `asks`: how often somebody outside can make the server ask PayPal.
 * `links`, `allLinks`: how often one visitor, and everybody, asks for the links to their downloads again; `linksHour`, `linksDay`: how often they are asked for with one email address (hashed), with orders or without.
 */
export const SHOP_LIMITS = {
  checkout: { max: 10, windowMs: 10 * MINUTE },
  checkouts: { max: 300, windowMs: 10 * MINUTE },
  links: { max: 10, windowMs: 10 * MINUTE },
  allLinks: { max: 300, windowMs: 10 * MINUTE },
  linksHour: { max: 3, windowMs: HOUR },
  linksDay: { max: 5, windowMs: 24 * HOUR },
  asks: { max: 6, windowMs: MINUTE },
  hints: { max: 60, windowMs: MINUTE },
};

export type Mode = 'practice' | LiveMode | 'manual';
/**
 * Of an order: pending: PayPal holds the payment back. paid. refunded: the money went back. review: PayPal says something else than the order does; the seller looks at it, and it opens nothing.
 * Of an unfinished purchase: open: at PayPal, nothing taken yet. launch_over: approved, but the last place at the launch price was gone, or the discount code counted no more (codeGone), so nothing was
 * taken. expired: a renewal whose order was refunded before it was paid; older releases gave it to everything that nobody paid. refused: no money taken; an order when PayPal had held the payment back before.
 */
export const ORDER_STATUSES = ['open', 'pending', 'paid', 'refused', 'launch_over', 'expired', 'refunded', 'review'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
/** Those that make a purchase an order, and give it its number. */
const MAKES_ORDER: ReadonlySet<OrderStatus> = new Set(['pending', 'paid', 'refunded', 'review']);

export interface Product { id: string; name: Localized; currency: string; price: number; renewalPrice: number | null; launch: { price: number; places: number } | null; updateMonths: number; onSale: boolean; createdAt: string; updatedAt: string }
interface ProductRow { id: string; name: string; currency: string; price: number; renewal_price: number | null; launch_price: number | null; launch_places: number | null; update_months: number; on_sale: number; created_at: string; updated_at: string }
export interface Order {
  id: string;
  /** null: an unfinished purchase. `removedAt`: when that goes away by itself, if nobody pays; null for an order, and while PayPal is asked for the money. */
  number: number | null; removedAt: string | null;
  product: string; kind: 'new' | 'renewal'; renews: string | null; email: string; locale: string; amount: number; currency: string; launch: boolean; mode: Mode; status: OrderStatus;
  paypalOrder: string | null; paypalCapture: string | null; origin: string; createdAt: string; updatedAt: string; paidAt: string | null; updatesUntil: string | null; downloads: { count: number; last: string | null }; nextCheckAt: string | null; lastError: string | null;
  note: string; refund: Refund | null;
  /** The discount code, how much less it made the price, which was priceBefore, and why it counted no more when the buyer approved the payment. */
  code: string | null; discount: number; priceBefore: number; codeGone: CodeTrouble | null;
}
/** under_way: PayPal was asked for it and has not confirmed it. partial: a part went back, which somebody did at PayPal; it locks nothing. */
export type Refund = { status: 'under_way'; since: string } | { status: 'refunded'; at: string | null; amount: number } | { status: 'partial'; amount: number };
/** `order_at` null: an unfinished purchase, and `number` is a filler that nobody is shown (shop-orders.ts). */
export interface OrderRow {
  id: string; number: number; order_at: string | null; product: string; kind: string; renews: string | null; email: string; locale: string; amount: number; currency: string; launch: number; held_until: string | null; mode: string; status: string;
  paypal_order: string | null; paypal_capture: string | null; origin: string; created_at: string; updated_at: string; capture_at: string | null; paid_at: string | null; checks: number; next_check_at: string | null; last_error: string | null;
  updates_until: string | null; link: number; downloads: number; downloaded_at: string | null;
  months: number | null; granted: string | null; note: string; refund_at: string | null; refund_no: number; refunded_at: string | null; refunded_amount: number; declined_at: string | null;
  code: string | null; discount: number; code_gone: CodeTrouble | null; form: string | null; pay_page: string | null; no_refunds: number;
}
const productFromRow = (r: ProductRow): Product => ({
  id: r.id, name: JSON.parse(r.name) as Localized, currency: r.currency, price: r.price, renewalPrice: r.renewal_price, launch: r.launch_price !== null && r.launch_places !== null ? { price: r.launch_price, places: r.launch_places } : null,
  updateMonths: r.update_months, onSale: !!r.on_sale, createdAt: r.created_at, updatedAt: r.updated_at,
});
/** PayPal was asked for the money of this purchase, and what came of it is not known yet. */
export const isAsked = (o: Pick<OrderRow, 'status' | 'capture_at'>): boolean => o.status === 'open' && o.capture_at !== null;
const endOf = (o: Pick<OrderRow, 'created_at'>): string => new Date(Date.parse(o.created_at) + OPEN_MS).toISOString();
function removedAt(o: OrderRow): string | null {
  if (o.order_at || isAsked(o)) return null;
  // Older than that: at the next answer of PayPal.
  return !o.paypal_order ? o.next_check_at : [endOf(o), o.next_check_at ?? ''].sort()[1]!;
}
/**
 * An order as the commands give it out. `readsCodes`: whether whoever asks may read discount codes, because whoever knows one can use it; without that `code` is null and the discount stays. So is
 * `paypalOrder`: it opens the page at PayPal where the buyer pays, and the way back from there is that of the buyer (returnProof). `paypalCapture`, the payment, leads nowhere.
 */
export const orderFromRow = (r: OrderRow, readsCodes: boolean): Order => ({
  id: r.id, number: r.order_at ? r.number : null, removedAt: removedAt(r), product: r.product, kind: r.kind as Order['kind'], renews: r.renews, email: r.email, locale: r.locale, amount: r.amount, currency: r.currency, launch: !!r.launch, mode: r.mode as Mode, status: r.status as OrderStatus,
  paypalOrder: readsCodes ? r.paypal_order : null, paypalCapture: r.paypal_capture, origin: r.origin, createdAt: r.created_at, updatedAt: r.updated_at, paidAt: r.paid_at, updatesUntil: r.updates_until, downloads: { count: r.downloads, last: r.downloaded_at }, nextCheckAt: r.next_check_at, lastError: r.last_error,
  note: r.note, refund: r.status === 'refunded' ? { status: 'refunded', at: r.refunded_at, amount: r.refunded_amount || r.amount } : r.refund_at ? { status: 'under_way', since: r.refund_at } : r.refunded_amount ? { status: 'partial', amount: r.refunded_amount } : null,
  code: readsCodes ? r.code : null, discount: r.discount, priceBefore: r.amount + r.discount, codeGone: r.code_gone,
});
/** Whether no real money is behind an order of this mode. */
export const isTest = (mode: string | undefined): boolean => mode === 'practice' || mode === 'sandbox';

export const products = (site: Site): Product[] => site.db.all<ProductRow>('SELECT * FROM products ORDER BY created_at, id').map(productFromRow);
export const productOf = (site: Site, id: string): Product | undefined => { const r = site.db.get<ProductRow>('SELECT * FROM products WHERE id=?', id); return r && productFromRow(r); };
export function putProduct(site: Site, p: Omit<Product, 'createdAt' | 'updatedAt'>): Product {
  const at = site.iso();
  site.db.run(`INSERT INTO products(id, name, currency, price, renewal_price, launch_price, launch_places, update_months, on_sale, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, currency=excluded.currency, price=excluded.price, renewal_price=excluded.renewal_price, launch_price=excluded.launch_price, launch_places=excluded.launch_places, update_months=excluded.update_months, on_sale=excluded.on_sale, updated_at=excluded.updated_at`,
  p.id, JSON.stringify(p.name), p.currency, p.price, p.renewalPrice, p.launch?.price ?? null, p.launch?.places ?? null, p.updateMonths, p.onSale ? 1 : 0, at, at);
  return productOf(site, p.id)!;
}
/** The random number of a form of the checkout or of a renewal, as it was sent; undefined for what is none. A form of a release before this one can come without it. */
export const formNumber = (sent: string | undefined): string | undefined => (/^[0-9a-f]{32}$/.test(sent ?? '') ? sent : undefined);
/** The purchase that has the number of a form. Only the browser that got the form knows it. */
export const madeWith = (site: Site, form: string | undefined): OrderRow | undefined => (form ? site.db.get<OrderRow>('SELECT * FROM orders WHERE form=?', form) : undefined);
export const orderOf = (site: Site, id: string): OrderRow | undefined => site.db.get<OrderRow>('SELECT * FROM orders WHERE id=?', id);
/** What names a product or a discount code, so that it cannot be deleted: an order, or only an unfinished purchase, which can still be paid and goes by itself. */
export function namedBy(site: Site, what: 'product' | 'code', value: string): 'order' | 'unfinished' | undefined {
  const r = site.db.get<{ order_at: string | null }>(`SELECT order_at FROM orders WHERE ${what}=? ORDER BY order_at IS NULL LIMIT 1`, value);
  return r && (r.order_at ? 'order' : 'unfinished');
}
/** What to do about an unfinished purchase that holds something back. */
export const UNFINISHED_FIX = `It goes away by itself, about three days after it was begun, unless the buyer still pays. To delete it now, find it with ${sayCall('orders.list', { unfinished: true })} and call orders.delete with its id.`;

// ---------- whether the seller gives refunds ----------

const REFUNDS = 'shop.refunds';
/** Site meta of its own and no setting, because it counts at once and no undo touches it. Nothing stored: yes. */
export const givesRefunds = (site: Site): boolean => site.meta(REFUNDS) !== 'off';
export const switchRefunds = (site: Site, on: boolean): void => site.setMeta(REFUNDS, on ? 'on' : 'off');
/** An order of a test always, so that the seller can try it. */
const mayRefund = (site: Site, o: Pick<OrderRow, 'mode'>): boolean => isTest(o.mode) || givesRefunds(site);
/** Whether orders.refund would send the money of an order back now, or note that it went back. */
export const isRefundable = (site: Site, o: OrderRow): boolean => o.status === 'paid' && !o.refund_at && !isFree(o) && mayRefund(site, o);
/** Every new refund that is asked for here goes through this. One that is under way already goes on. */
export function checkRefunds(site: Site, o: OrderRow): void {
  if (o.refund_at || mayRefund(site, o)) return;
  fail('refunds_off', `Nothing was refunded: refunds are switched off, and order ${o.number} is a real one.`, `Leave it as it is, or switch refunds on first: in the admin under Settings, "Sell a download", or with ${sayCall('shop.set', { refunds: true })}.${o.paypal_order ? ' A refund that the owner makes in the PayPal account reaches Keelzen too.' : ''}`, 'id');
}

const PAY_BACK = 'The order that it renews was refunded meanwhile, so it brings nothing: send this money back too, ', BY_COMMAND = `${PAY_BACK}with orders.refund.`;
/** What the seller reads as the error of an order. The advice to refund a renewal names a way that is open now. */
export const lastErrorOf = (site: Site, o: OrderRow): string | null =>
  (o.last_error === BY_COMMAND && !mayRefund(site, o) ? `${PAY_BACK}in your PayPal account. Refunds are switched off, so orders.refund does it only after ${sayCall('shop.set', { refunds: true })}.` : o.last_error);

// ---------- what an order includes ----------

/** Until when the seller has given updates, and the renewals that were paid by then: they count no more. */
interface Granted { until: string; after: string[] }
const renewalsOf = (site: Site, id: string): OrderRow[] => site.db.all<OrderRow>("SELECT * FROM orders WHERE renews=? AND status='paid' ORDER BY paid_at, number", id);
/** The renewals of an order that somebody has paid, also those whose money went back. */
export const paidRenewals = (site: Site, id: string): OrderRow[] => site.db.all<OrderRow>('SELECT * FROM orders WHERE renews=? AND paid_at IS NOT NULL ORDER BY number', id);
/**
 * Until when new versions are included in a paid order: its own months, then each paid renewal after the other, from the end before it or, when that was over, from its payment. So a renewal whose
 * money went back takes away what it brought, and nothing else. A refund of the order itself ends them, and never makes them longer. `own`: only what was paid for, without what the seller gave.
 */
export function updatesEnd(site: Site, o: OrderRow, own = false): string {
  const months = (r: OrderRow) => r.months ?? productOf(site, r.product)?.updateMonths ?? 12, given = !own && o.granted ? JSON.parse(o.granted) as Granted : undefined;
  let end = given?.until ?? addMonths(o.paid_at!, months(o));
  for (const r of renewalsOf(site, o.id)) if (!given?.after.includes(r.id)) end = addMonths(r.paid_at! <= end ? end : r.paid_at!, months(r));
  return o.refunded_at && o.refunded_at < end ? o.refunded_at : end;
}
/** Count it again, after everything that can change it. Called in the transaction of the change. */
function recount(site: Site, id: string): void {
  const o = orderOf(site, id);
  if (o?.paid_at) site.db.run('UPDATE orders SET updates_until=? WHERE id=?', updatesEnd(site, o), id);
}
/** The seller gives updates until then. */
export function grantUpdates(site: Site, id: string, until: string): void {
  site.db.run('UPDATE orders SET granted=?, updated_at=? WHERE id=?', JSON.stringify({ until, after: renewalsOf(site, id).map((r) => r.id) } satisfies Granted), site.iso(), id);
  recount(site, id);
}

/** An order that somebody adds by hand: `manual` was paid outside PayPal, and `practice` belongs to a try (Shop.addedAs). Neither is known at PayPal, so it has no paypal_order. */
export function addOrder(site: Site, o: { product: Product; email: string; locale: string; amount: number; currency: string; origin: string; paidAt: string; note: string; mode: 'manual' | 'practice' }): string {
  const id = `ord_${randomHex(16)}`, now = site.iso();
  ensureLinkSecret(site);
  site.db.run(`INSERT INTO orders(id, number, order_at, product, email, locale, amount, currency, mode, status, origin, created_at, updated_at, paid_at, months, note, no_refunds) VALUES(?,${NEXT_NUMBER},?,?,?,?,?,?,?,'paid',?,?,?,?,?,?,?)`,
    id, now, o.product.id, o.email, o.locale, o.amount, o.currency, o.mode, o.origin, now, now, o.paidAt, o.product.updateMonths, o.note, givesRefunds(site) ? 0 : 1);
  recount(site, id);
  return id;
}
/**
 * An order of a test goes, or an unfinished purchase of one, with its renewals and emails. No number comes twice, also when the order that had it was deleted. `named`: the number that whoever deletes
 * it has read. Without the right one an order stays: it was an unfinished purchase when they looked, and the buyer has paid since. Called in a transaction, with `o` as it is stored in it.
 */
export function removeOrder(site: Site, o: OrderRow, named: number | undefined): void {
  if (o.order_at && o.number !== named) fail('number_mismatch', `Nothing was deleted: this is order ${o.number}${named === undefined ? ' and no unfinished purchase (any more)' : `, and you have sent the number ${named}`}.`, `Read it with orders.get. An order of a test is deleted only together with its number: ${sayCall('orders.delete', { id: o.id, number: o.number })}.`, 'number');
  site.setMeta(NUMBER, String(site.db.get<{ n: number }>(`SELECT ${NEXT_NUMBER}-1 AS n`)!.n));
  site.db.run('DELETE FROM shop_mails WHERE order_id IN (SELECT id FROM orders WHERE id=? OR renews=?)', o.id, o.id);
  site.db.run('DELETE FROM orders WHERE id=? OR renews=?', o.id, o.id);
  if (o.renews) recount(site, o.renews);
}

/** The currency of a new product: that of the site when PayPal takes it. */
export const usualCurrency = (site: Site): string | undefined => { const c = currencyOf(site.settings()); return takesCurrency(c) ? c : undefined; };
/** Refuses a currency that PayPal does not take. */
export function checkCurrency(currency: string | undefined, named: string): string {
  if (currency && takesCurrency(currency)) return currency;
  return fail('currency_not_supported', `PayPal does not take payments in ${named}.`, `Send one of the currencies that it takes as "currency", with the prices in it: ${CURRENCIES.join(', ')}. The other prices of the website can stay in ${named}.`, 'currency');
}
/** An amount as visitors read it. */
export const priceText = (amount: number, currency: string, locale: string): string => formatMoney(inUnits(amount, currency), currency, locale);

/**
 * How many places at the launch price are taken: by who has paid, also when the money went back later, by who is about to (the money is asked for, or PayPal holds it back), and for a while by
 * who is at PayPal. `but`: without this order.
 */
export const placesTaken = (db: SiteDb, product: string, mode: Mode | undefined, now: Date, but = ''): number => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM orders WHERE product=? AND mode=? AND launch=1 AND id<>? AND ${TAKES}`, product, mode ?? '', but, now.toISOString())!.n;

/** What a product costs now. `launch`: how many places are left at that price, while there are any. `versions`: the released ones, for the pages. */
export interface Offer { id: string; name: Localized; currency: string; price: number; now: number; launch?: { left: number }; onSale: boolean; versions?: PublicVersion[] }
/** What the pages show of the products: those of now, not of the publish. `buy`: whether whoever sees the page can buy, so it has the button. */
export interface ShopView { offers: Record<string, Offer>; buy: boolean }

/** What a renewal costs, and until when versions are included with it. */
export interface Renewal { price: number; currency: string; until: string }

/** `but`: without the place that this purchase holds, for the buyer whose next one takes it over. */
export function offerOf(site: Site, p: Product, mode: Mode | undefined, now: Date, but = ''): Offer {
  const left = p.launch ? p.launch.places - placesTaken(site.db, p.id, mode, now, but) : 0;
  return { id: p.id, name: p.name, currency: p.currency, price: p.price, now: left > 0 ? p.launch!.price : p.price, ...(left > 0 ? { launch: { left } } : {}), onSale: p.onSale };
}
/** For a copy without a server: nobody can buy there, and nobody would tell it that the launch price is over. */
export function viewForCopy(site: Site): ShopView {
  const versions = publicVersions(site);
  return { buy: false, offers: Object.fromEntries(products(site).map((p) => [p.id, { id: p.id, name: p.name, currency: p.currency, price: p.price, now: p.price, onSale: p.onSale, versions: versions.get(p.id) }])) };
}

/** A name of one's own computer or network, which nobody else can open. A public IP address is none. */
const ownHost = (host: string): boolean => (isIPv4(host) || host.startsWith('[') ? isPrivateAddress(host) : localHost(host));

const SETTINGS = 'shop.paypal', TEST_KEY = 'shop.test', secretName = (mode: LiveMode) => `paypal-${mode}`;
/** Site meta, JSON: which PayPal is used, the client ID of each, and the webhook address that each was told. The secrets are apart (table `secrets`). */
interface PayPalSettings { mode?: LiveMode; clientId?: Partial<Record<LiveMode, string>>; webhook?: Partial<Record<LiveMode, string>> }
export const paypalSettings = (site: Site): PayPalSettings => JSON.parse(site.meta(SETTINGS) ?? '{}') as PayPalSettings;
export const hasAccount = (site: Site, mode: LiveMode): boolean => !!paypalSettings(site).clientId?.[mode] && site.secret(secretName(mode)) !== undefined;
export function savePayPal(site: Site, mode: LiveMode, account: { clientId: string; secret: string } | null | undefined): void {
  const { clientId, webhook, ...rest } = paypalSettings(site);
  if (account !== undefined) site.setSecret(secretName(mode), account && account.secret);
  // Another account has not been told the address.
  const same = account === undefined || (!!account && clientId?.[mode] === account.clientId);
  site.setMeta(SETTINGS, JSON.stringify({ ...rest, mode, clientId: { ...clientId, ...(account === undefined ? {} : { [mode]: account?.clientId }) }, webhook: { ...webhook, ...(same ? {} : { [mode]: undefined }) } } satisfies PayPalSettings));
  if (site.secret(TEST_KEY) === undefined) site.setSecret(TEST_KEY, randomHex(32));
}
export const noteWebhook = (site: Site, mode: LiveMode, url: string): void => { const s = paypalSettings(site); site.setMeta(SETTINGS, JSON.stringify({ ...s, webhook: { ...s.webhook, [mode]: url } })); };

/** What PayPal says of an order, as far as it counts for ours. */
type Verdict = { is: 'waiting' | 'approved' | 'gone'; capture?: undefined; why?: undefined; back?: undefined } | {
  is: Exclude<OrderStatus, 'open' | 'expired' | 'launch_over'>; capture?: string; why?: string;
  /** How much of the money went back, when that was it, and whether more is on its way. */
  back?: number; backAt?: string; returning?: boolean;
};
/** The answers to a capture that say that another call was faster: what came of it is read. */
const FASTER = new Set(['ORDER_ALREADY_CAPTURED', 'ORDER_COMPLETION_IN_PROGRESS', 'PREVIOUS_REQUEST_IN_PROGRESS']);

/**
 * The money of an order was taken when its capture is COMPLETED (https://developer.paypal.com/api/payments/v2/definitions/capture_status/); the status of the order at PayPal does not say it, that one
 * is COMPLETED after a declined payment too. Amount, currency and custom_id have to be those of our order, of the order at PayPal and of the capture itself.
 */
function judge(o: OrderRow, at: PayPalOrder): Verdict {
  const unit = at.purchase_units?.[0], captures = unit?.payments?.captures ?? [], c: PayPalCapture | undefined = captures.find((x) => x.status === 'COMPLETED') ?? captures.at(-1);
  const wrong = [unit, ...(c ? [c] : [])].flatMap((x) => [
    ...(amountOf(x?.amount?.value, o.currency) === o.amount && x?.amount?.currency_code === o.currency ? [] : [`the amount is ${x?.amount?.value ?? '?'} ${x?.amount?.currency_code ?? ''}`.trim()]),
    ...(x?.custom_id === o.id || (x === c && x?.custom_id === undefined) ? [] : ['the custom_id is that of something else']),
  ])[0] ?? (at.id !== o.paypal_order ? 'it is another order' : at.purchase_units!.length > 1 ? 'it has more than one part' : undefined);
  const capture = c?.id, review = (why: string): Verdict => ({ is: 'review', capture, why: `PayPal says something else than this order: ${why}.` });
  const refunds = unit?.payments?.refunds ?? [], gone = refunds.filter((r) => r.status === 'COMPLETED');
  if (!c) {
    if (at.status === 'VOIDED') return { is: 'gone' };
    return at.status !== 'APPROVED' ? { is: 'waiting' } : wrong ? review(wrong) : { is: 'approved' };
  }
  switch (c.status) {
    case 'COMPLETED': case 'PARTIALLY_REFUNDED': return wrong ? review(wrong) : { is: 'paid', capture, back: gone.reduce((n, r) => n + (amountOf(r.amount?.value, o.currency) ?? 0), 0), returning: refunds.some((r) => r.status === 'PENDING') };
    case 'PENDING': return { is: 'pending', capture, why: `PayPal holds the payment back${c.status_details?.reason ? ` (${c.status_details.reason})` : ''}.` };
    // REVERSED: the buyer or the bank took the money back.
    case 'REFUNDED': case 'REVERSED': return { is: 'refunded', capture, backAt: gone.at(-1)?.create_time };
    case 'DECLINED': case 'FAILED': return { is: 'refused', capture, why: `PayPal did not take the payment (${[c.status, c.status_details?.reason].filter(Boolean).join(', ')}).` };
    default: return review(`the payment is ${c.status}`);
  }
}

/** Why PayPal sends no money back, by its name for it: a word for programs (data.why), and plain ones. https://developer.paypal.com/checkout/refund-payment. Then nothing has changed, and the order stays paid. */
const NO_REFUND: [RegExp, string, string, string][] = [
  [/180|TIME_LIMIT/, 'late', 'PayPal sends money back only within 180 days of the payment, and this payment is older.', 'Agree on another way with the buyer, like a bank transfer. The order stays paid here.'],
  [/INSUFFICIENT|BALANCE/, 'balance', 'There is not enough money in your PayPal account for this refund.', 'Add money to the account, or wait for the next sales. Then call orders.refund again.'],
  [/DISPUTE|CHARGEBACK|CASE/, 'dispute', 'The buyer has opened a case about this payment at PayPal, and it is decided there.', 'Answer it in the Resolution Center of your PayPal account.'],
  [/PERMISSION|NOT_AUTHORIZED/, 'permission', 'The app at PayPal may not send money back.', 'Allow it in the developer dashboard of PayPal, in the settings of the app, or make the refund in your PayPal account: Keelzen hears of it, or reads it with orders.check.'],
  [/RESOURCE_NOT_FOUND|INVALID_RESOURCE_ID/, 'account', 'PayPal does not know this payment in the account that is connected.', 'Look whether paypal.set has the account that got the money.'],
];
/** The answers with which PayPal says that it has not done it and will not do it. */
const isNo = (status: number | undefined): boolean => status !== undefined && [400, 403, 404, 422].includes(status);
function noRefund(issue: string, words: string): never {
  const [, why, message, fix] = NO_REFUND.find(([known]) => known.test(issue)) ?? [undefined, 'other', `PayPal did not send the money back: ${words}`, 'Look at the payment in your PayPal account. A refund that you make there reaches Keelzen too, by itself or with orders.check.'];
  return fail('refund_refused', `${message} No money was moved.`, fix, 'id', { why });
}

const MAIL_FIX = 'An admin sets up email that reaches buyers with notifications.set {provider: "resend" or, on Cloudflare Workers, "cloudflare"}, and tries it with notifications.test.';
const ANY_FIX = `Take the Workers Paid plan in the Cloudflare account. Then an admin says so with ${sayCall('notifications.set', { anyRecipient: true })} and sends a test with notifications.test to an address that is not verified there. Or use the provider "resend".`;
/** Why buyers do not get their email, for programs and for the admin, which has its own words for each. */
export type NoMail = 'off' | 'log' | 'webhook' | 'setup' | 'only_verified';
export interface MailObstacle { why: NoMail; message: string; fix: string }

/** What a form asks for. `price`: amount and currency as the form has them, "4900 USD". */
export interface Wanted { product: string; email: string; price: string; code: string | null; renews: string | null }
/** Where a form leads: with `approve` to that page of PayPal, else to the page of the order. */
export interface Led { order: string; approve?: string }
/** Nothing was paid with these, and nothing can be any more, so the same form begins a new purchase. */
const OVER: ReadonlySet<string> = new Set<OrderStatus>(['refused', 'launch_over', 'expired']);

/** Stores in one transaction; of a slow command it is ctx.save. */
type Save = <T>(fn: () => T) => T | Promise<T>;

export class Shop {
  private readonly tokens: Tokens = new Map();
  /** The earliest time at which each site has an order to ask about (ms). */
  private readonly waiting = new Map<string, number>();
  private readonly working = new Set<string>();
  /** Orders that PayPal is being asked about: whoever comes meanwhile waits for the same answer. */
  private readonly asking = new Map<string, Promise<void>>();
  /** Purchases that PayPal is making a page for, by the number of their form: whoever sends it again meanwhile waits for the same answer. */
  private readonly making = new Map<string, Promise<Led>>();
  /** Purchases that go when PayPal answers now that nobody has approved them (tooMany), and until when each site rests from that (ms). */
  private readonly clearing = new Set<string>();
  private readonly resting = new Map<string, number>();

  constructor(private readonly platform: Platform) {
    platform.ports.runner.every('shop-check', 15_000, () => this.tick());
  }

  // ---- the account at PayPal ----

  /** Which PayPal takes the payments of a site: the practice one where Keelzen was started with it, else that of the settings when its account is there. */
  mode(site: Site): 'practice' | LiveMode | undefined {
    if (this.platform.ports.practice) return 'practice';
    const { mode } = paypalSettings(site);
    return mode && hasAccount(site, mode) ? mode : undefined;
  }

  /** `account`: one that is not stored yet, to see whether PayPal takes it. */
  client(site: Site, mode: Mode, account?: { clientId: string; secret: string }): PayPal {
    const { practice, fetcher } = this.platform.ports, common = { mode, tokens: this.tokens, now: this.platform.now };
    if (mode === 'practice') {
      if (!practice) return fail('paypal_not_connected', 'This is an order of the practice PayPal, and Keelzen runs without it.', 'Start Keelzen with KEELZEN_PAYPAL_URL again.');
      return new PayPal({ ...common, fetcher: practice, base: practice.origin, clientId: 'practice', secret: 'practice' });
    }
    if (mode === 'manual') return fail('paypal_not_connected', 'This order was not paid with PayPal.', 'There is nothing to ask PayPal about it.');
    const { clientId, secret } = account ?? { clientId: paypalSettings(site).clientId?.[mode], secret: site.secret(secretName(mode)) };
    if (!clientId || !secret) return fail('paypal_not_connected', `PayPal is not connected for ${mode}.`, CONNECT);
    return new PayPal({ ...common, fetcher, base: PAYPAL_API[mode], clientId, secret });
  }

  /** The domains of a site that are really on the internet, the main one first. */
  private domains(site: Site): string[] {
    const real = mappedDomains(this.platform, site.slug).filter((d) => !localHost(d)), main = mainDomain(real, site.settings());
    return main ? [main, ...real.filter((d) => d !== main)] : [];
  }
  /** The address that PayPal is told to call; undefined while the site has no domain. PayPal only calls https on the port 443. */
  webhookUrl(site: Site): string | undefined {
    const [domain] = this.domains(site);
    return domain && `https://${domain}/_kz/shop/paypal`;
  }
  /** Where the address of a seller's test begins; undefined when the checkout opens nowhere yet. `asked`: the origin under which the seller is here, if any. With the practice PayPal it never is a domain. */
  testOrigin(site: Site, asked = this.platform.localOrigin): string | undefined {
    if (this.practising) return ownHost(normHost(new URL(asked).host)) ? asked : undefined;
    const [domain] = this.domains(site);
    return domain ? `https://${domain}` : this.originFor(site, new URL(asked).host, asked);
  }

  /**
   * Where a buyer comes back to: a domain that an admin has given to the site, or the address of the request on one's own computer. Never another name that somebody has sent as
   * Host: PayPal would lead the buyer there.
   */
  originFor(site: Site, host: string | undefined, requested: string): string | undefined {
    const h = normHost(host ?? ''), domains = this.domains(site);
    if (h && ownHost(h)) return requested;
    const at = domains.includes(h) ? h : domains[0];
    return at && `https://${at}`;
  }

  /** Whether Keelzen runs with the practice PayPal. For a command in the shell the server says it: a terminal can have the variable no more, or still. */
  private get practising(): boolean {
    return this.platform.instance.served()?.practice ?? !!this.platform.ports.practice;
  }
  /**
   * What an order is that somebody adds by hand at `origin`: a try while Keelzen runs with the practice PayPal under a name of one's own computer, else a real sale. It is stored with the order, so
   * it stays that when Keelzen runs without the practice PayPal later.
   */
  addedAs(origin: string): 'manual' | 'practice' {
    return this.practising && ownHost(normHost(new URL(origin).host)) ? 'practice' : 'manual';
  }

  /**
   * Where the private link of an order begins, for an email: a domain that an admin has given to the site, the one of the purchase when it still is one. On one's own computer the address where
   * the order was made, with the port of now when Keelzen was started on another one since.
   */
  linkOrigin(site: Site, o: Pick<OrderRow, 'origin' | 'mode'>): string | undefined {
    const host = normHost(new URL(o.origin).host), domains = this.domains(site);
    if (ownHost(host) && (o.mode === 'practice' || !domains.length)) return this.platform.instance.opensNow(o.origin);
    const at = domains.includes(host) ? host : domains[0];
    return at && `https://${at}`;
  }

  /** Why no email goes to a buyer at all: there is no way, or it leads to somebody else, who must not have the private link. */
  mailNowhere(site: Site): MailObstacle | undefined {
    const provider = site.settings().notifications?.provider ?? 'none', no = (why: NoMail, message: string) => ({ why, message, fix: MAIL_FIX });
    if (provider === 'none') return no('off', 'Email is off, so buyers would not get the link to their download.');
    if (provider === 'log') return no('log', 'Emails only go to the server log (provider "log"), so buyers would not get the link to their download.');
    if (provider === 'webhook') return no('webhook', 'Emails go to a webhook (provider "webhook") and not to the buyers, who would not get the link to their download.');
    const message = this.platform.notifier.obstacle(site);
    return message ? no('setup', message) : undefined;
  }
  /**
   * Why the buyers of real orders would not get the email with their download, or only some of them. Then nothing is on sale: it could not be put there, and if the email was switched off later,
   * nobody can buy until it is back. Who has paid already is written to all the same when there is a way (mailNowhere).
   */
  mailObstacle(site: Site): MailObstacle | undefined {
    const message = this.platform.notifier.onlyVerified(site);
    return this.mailNowhere(site) ?? (message ? { why: 'only_verified', message, fix: ANY_FIX } : undefined);
  }
  /**
   * Whether the page at `host` can promise a buyer the links again by email: email reaches every buyer, and there is an address for the links. With the practice PayPal under a name of one's own computer
   * the emails of a try stand in the log of the server when there is no mail service (ShopMails.settingsFor), and that is enough there.
   */
  sendsLinks(site: Site, host: string | undefined): boolean {
    if (!this.originFor(site, host, 'here')) return false;
    const wrong = this.mailObstacle(site);
    return !wrong || ((wrong.why === 'off' || wrong.why === 'log') && this.mode(site) === 'practice' && ownHost(normHost(host ?? '')));
  }
  /** The same while the site takes real money; with the practice PayPal and the sandbox nobody has paid for something. */
  mailMissing(site: Site, mode: Mode | undefined = this.mode(site)): MailObstacle | undefined {
    return mode === 'live' ? this.mailObstacle(site) : undefined;
  }

  /** The part of an address that opens the checkout in sandbox mode for a day. */
  testTicket(site: Site): { value: string; until: Date } | undefined {
    const key = site.secret(TEST_KEY), until = this.platform.now().getTime() + TEST_MS;
    return key === undefined ? undefined : { value: `${until}.${hmacSha256Hex(key, `test|${site.slug}|${until}`)}`, until: new Date(until) };
  }
  private isTicket(site: Site, value: string | undefined): boolean {
    const [, until, sign] = /^(\d{1,16})\.([a-f0-9]{64})$/.exec(value ?? '') ?? [], key = site.secret(TEST_KEY);
    return !!until && key !== undefined && Number(until) > this.platform.now().getTime() && safeEqual(hmacSha256Hex(key, `test|${site.slug}|${until}`), sign!);
  }

  /**
   * Whether whoever is at `host` may buy. In practice only under local names. In sandbox mode anybody with a test account would get the product for nothing, so there only the signed test
   * address opens the checkout; without a domain the site is on one's own computer, and local names do too. With one a local name proves nothing: anybody can send it as Host.
   */
  open(site: Site, host: string | undefined, ticket?: string): boolean {
    const mode = this.mode(site), h = normHost(host ?? '');
    if (!mode || !this.originFor(site, host, 'here')) return false;
    if (mode === 'live') return !this.mailMissing(site, mode);
    return mode === 'practice' ? ownHost(h) : this.isTicket(site, ticket) || (ownHost(h) && !this.domains(site).length);
  }

  /** Where the form of the checkout may lead, as its Content-Security-Policy names it: browsers hold the redirect behind a form to form-action too. */
  payHost = (site: Site): string => (this.mode(site) === 'practice' ? this.platform.ports.practice!.origin : 'https://*.paypal.com');

  /** What the pages show at `host`. */
  view(site: Site, host: string | undefined, preview = false): ShopView {
    const mode = this.mode(site), now = this.platform.now(), all = products(site), versions = all.length ? publicVersions(site) : undefined;
    return { buy: all.length > 0 && (preview || this.open(site, host)), offers: Object.fromEntries(all.map((p) => [p.id, { ...offerOf(site, p, mode, now), versions: versions?.get(p.id) }])) };
  }

  /**
   * What a renewal of an order costs whoever opens its page at `host`, and until when versions would be included with it; undefined while nobody can buy one: only of a paid order whose money is not on its
   * way back, while the product is on sale. The PayPal of now has to be of the kind that the order was paid with: a test account may extend no real order.
   */
  renewalFor(site: Site, o: OrderRow, host: string | undefined): Renewal | undefined {
    const p = productOf(site, o.product), mode = this.mode(site), now = site.iso();
    if (!p?.onSale || !mode || o.kind !== 'new' || o.status !== 'paid' || o.refund_at || !o.updates_until) return undefined;
    if (mode !== o.mode && (o.mode !== 'manual' || mode === 'sandbox')) return undefined;
    if (!this.originFor(site, host, 'here') || this.mailMissing(site, mode) || (mode === 'practice' && !ownHost(normHost(host ?? '')))) return undefined;
    return { price: p.renewalPrice ?? p.price, currency: p.currency, until: addMonths(now <= o.updates_until ? o.updates_until : now, p.updateMonths) };
  }

  // ---- buying ----

  /**
   * Begin a purchase and have PayPal wait for its buyer. `shown`: the price that the buyer has read; when it is another one by now, nothing is made and the offer of now comes back.
   * The place at the launch price and the use of a discount code are taken in the same transaction that counts them. `renews`: the order that is renewed, at the renewal price and never at the
   * launch price. `code`: a discount code, as it was typed; `no` says why it does not count. When it leaves nothing to pay the order is paid at once, without `approve`: PayPal hears nothing of it.
   * `form`: the number of the form (sentBefore). A purchase that has it and is another one, or over, loses it to this one, and with it the launch place and the use of the code.
   */
  async checkout(site: Site, o: { product: string; shown: { amount: number; currency: string }; email: string; locale: string; origin: string; name: string; ticket?: string; renews?: { id: string; host: string | undefined }; code?: string; form?: string }):
  Promise<{ changed: Quote; offer: Offer } | { no: CodeTrouble } | Led> {
    const { slug } = site, mode = this.mode(site), id = `ord_${randomHex(16)}`;
    if (!mode) return fail('paypal_not_connected', 'PayPal is not connected.', CONNECT);
    const client = this.client(site, mode), at = (ms = 0) => new Date(this.platform.now().getTime() + ms).toISOString();
    const before = this.sentBefore(site, o.form, { product: o.product, email: o.email, price: `${o.shown.amount} ${o.shown.currency}`, code: codeOf(o.code ?? '') ?? null, renews: o.renews?.id ?? null });
    if (before) return before;
    const made = site.db.transaction((): { changed: Quote; offer: Offer } | { no: CodeTrouble } | Led | undefined => {
      const left = madeWith(site, o.form)?.id, p = productOf(site, o.product);
      if (!p?.onSale) return fail('product_not_on_sale', `"${o.product}" is not on sale.`, 'Put it on sale with products.set.', 'product');
      ensureLinkSecret(site);
      const old = o.renews && orderOf(site, o.renews.id), renewal = old && this.renewalFor(site, old, o.renews!.host);
      if (o.renews && !renewal) return fail('order_not_renewable', 'This order cannot be renewed.', 'Only a paid order can, while its product is on sale.', 'id');
      const of = offerOf(site, p, mode, this.platform.now(), left), offer: Offer = renewal ? { ...of, now: renewal.price, launch: undefined } : of;
      const found = o.code ? findCode(site, o.code, { product: p.id, currency: offer.currency, renewal: !!renewal, mode, now: this.platform.now() }, left) : undefined;
      if (found?.no) return { no: found.no };
      const q = quoteOf(offer.now, offer.currency, found?.discount), free = q.due === 0, launch = !!offer.launch && !free;
      if (q.due !== o.shown.amount || q.currency !== o.shown.currency) return { changed: q, offer };
      if (left) site.db.run('UPDATE orders SET form=NULL, pay_page=NULL, held_until=NULL, updated_at=? WHERE id=?', at(), left);
      site.db.run(`INSERT INTO orders(id, number, product, email, locale, amount, currency, launch, held_until, mode, status, origin, created_at, updated_at, next_check_at, months, kind, renews, link, code, discount, form, no_refunds)
        VALUES(?,${NO_NUMBER},?,?,?,?,?,?,?,?,'open',?,?,?,?,?,?,?,?,?,?,?,?)`, id, p.id, o.email, o.locale, q.due, q.currency, launch ? 1 : 0, !free && (launch || q.code !== null) ? at(HOLD_MS) : null, mode, o.origin, at(), at(), free ? null : at(LOST_MS), p.updateMonths,
      old ? 'renewal' : 'new', old?.id ?? null, old?.link ?? 1, q.code, q.discount, o.form ?? null, givesRefunds(site) ? 0 : 1);
      if (!free) return undefined;
      this.become(slug, orderOf(site, id)!, 'paid', {});
      return { order: id };
    });
    if (made) return made;
    // In the same moment as the row, so nobody finds one without the other.
    const key = `${slug}/${o.form}`, mine: Promise<Led> = this.begin(slug, id, client, o).finally(() => { if (this.making.get(key) === mine) this.making.delete(key); });
    if (o.form) this.making.set(key, mine);
    return mine;
  }

  /** Have PayPal make the page where the buyer pays the purchase `id`. */
  private async begin(slug: string, id: string, client: PayPal, o: Parameters<Shop['checkout']>[1]): Promise<Led> {
    const db = () => this.platform.site(slug).db, at = (ms = 0) => new Date(this.platform.now().getTime() + ms).toISOString();
    try {
      // With the language, because the purchase that knows it can be gone when somebody comes back.
      const back = (page: string) => `${o.origin}/_kz/shop/${page}?order=${id}&proof=${returnProof(this.platform.site(slug), id)}&lang=${encodeURIComponent(o.locale)}${o.ticket ? `&test=${encodeURIComponent(o.ticket)}` : ''}`;
      const { id: paypal, approve } = await client.createOrder({ id, amount: o.shown.amount, currency: o.shown.currency, name: o.name, brand: this.platform.site(slug).settings().name, returnUrl: back('return'), cancelUrl: back('cancel') });
      // Deleted meanwhile: then nothing here would know of the payment, so nobody is sent to pay.
      if (!db().run('UPDATE orders SET paypal_order=?, pay_page=CASE WHEN form IS NULL THEN NULL ELSE ? END, next_check_at=?, updated_at=? WHERE id=?', paypal, approve, at(OPEN_EVERY[0]), at(), id).changes) return fail('order_not_found', 'The purchase was deleted before PayPal had confirmed it.', 'Begin it again.');
      this.scan(this.platform.site(slug));
      return { order: id, approve };
    } catch (e) {
      // Nobody was sent to PayPal with it.
      db().transaction(() => { const row = orderOf(this.platform.site(slug), id); if (row && !row.paypal_order) this.drop(slug, row); });
      throw e;
    }
  }

  /**
   * Where a form leads that was sent before; undefined when it begins a new purchase. `sent`: what it asks for now, undefined when it only wants to see a price. A purchase that is decided, or whose money
   * is being asked for, leads to its page, whatever the form says now: nobody pays twice. One that can still be paid leads to its page at PayPal when it is the same one. After TAKEN_MS that page may
   * take no money any more, and one whose launch place or code went to somebody else would only be refused there.
   */
  sentBefore(site: Site, form: string | undefined, sent: Wanted | undefined): Led | Promise<Led> | undefined {
    const o = madeWith(site, form), now = this.platform.now();
    if (!o || OVER.has(o.status)) return undefined;
    if (o.status !== 'open' || o.capture_at) return { order: o.id };
    if (!sent || o.mode !== this.mode(site) || this.age(o) >= TAKEN_MS) return undefined;
    if (o.product !== sent.product || o.renews !== sent.renews || o.email !== sent.email || `${o.amount} ${o.currency}` !== sent.price || o.code !== sent.code) return undefined;
    if (!o.pay_page) return this.making.get(`${site.slug}/${form}`);
    if (this.lost(site, o, now)) return undefined;
    if ((o.launch || o.code) && !(o.held_until && o.held_until > now.toISOString())) site.db.run('UPDATE orders SET held_until=?, updated_at=? WHERE id=?', new Date(now.getTime() + HOLD_MS).toISOString(), site.iso(), o.id);
    return { order: o.id, approve: o.pay_page };
  }

  /**
   * The buyer has turned back at PayPal: the place, and the use of the code, is free for the next one, unless the money is being taken already. `proof`: see returnProof. Whoever has only the id of the
   * purchase frees nothing.
   */
  cancel(site: Site, id: string, proof: string | undefined): void {
    if (isReturn(site, id, proof)) site.db.run("UPDATE orders SET held_until=NULL, updated_at=? WHERE id=? AND status='open' AND capture_at IS NULL", site.iso(), id);
  }

  // ---- whether an order is paid ----

  /** Ask PayPal about one order and store what it says. The one way to a paid order that costs something. */
  settle(slug: string, id: string, save?: Save): Promise<void> {
    const key = `${slug}/${id}`, running = this.asking.get(key);
    if (running) return running;
    const mine = this.ask(slug, id, save ?? ((fn) => this.platform.site(slug).db.transaction(fn))).finally(() => { this.asking.delete(key); });
    this.asking.set(key, mine);
    return mine;
  }

  /** Have PayPal send the money of a paid order back. What comes of it is stored like everything that PayPal says; until then the order says since when it was asked. */
  async refund(slug: string, id: string, save: Save): Promise<void> {
    await save(() => {
      const site = this.platform.site(slug), o = orderOf(site, id);
      if (o) checkRefunds(site, o);
      site.db.run("UPDATE orders SET refund_at=COALESCE(refund_at, ?), checks=0, next_check_at=?, updated_at=? WHERE id=? AND status='paid'", site.iso(), new Date(this.platform.now().getTime() + OPEN_EVERY[0]!).toISOString(), site.iso(), id);
    });
    // Whoever asks about this order already does not know of it yet.
    await this.asking.get(`${slug}/${id}`)?.catch(() => undefined);
    await this.settle(slug, id, save);
  }
  /** It went back outside PayPal, and somebody says so. Called in a transaction. */
  noteRefund(slug: string, id: string): void {
    const site = this.platform.site(slug), o = orderOf(site, id)!;
    checkRefunds(site, o);
    this.become(slug, o, 'refunded', {});
  }

  /** The one place that asks for the money back, with a request id that stays the same until PayPal has said no: however often it is asked, the money goes once. */
  private async giveBack(client: PayPal, o: OrderRow, said: Verdict & { is: 'paid' }, read: () => Promise<Verdict>): Promise<Verdict> {
    if (said.returning) return said;
    try {
      const { status } = await client.refund(said.capture!, `${o.id}-refund${o.refund_no ? `-${o.refund_no + 1}` : ''}`);
      if (status === 'FAILED' || status === 'CANCELLED') return noRefund(status, `the refund is ${status}.`);
      return status === 'COMPLETED' ? { is: 'refunded', capture: said.capture } : said;
    } catch (e) {
      if (!isNo(statusOf(e)) || FASTER.has(issueOf(e) ?? '')) throw e;
      // Somebody was faster, at PayPal.
      const now = await read();
      return now.is === 'refunded' ? now : noRefund(issueOf(e) ?? '', (e as Error).message);
    }
  }

  private async ask(slug: string, id: string, save: Save): Promise<void> {
    const o = orderOf(this.platform.site(slug), id);
    if (!o) return;
    if (!o.paypal_order) {
      if (!o.order_at && this.age(o) >= LOST_MS) await save(() => this.drop(slug, o));
      return;
    }
    // Nobody can be asked any more, and no money can be behind it.
    if (!o.order_at && !isAsked(o) && this.age(o) >= OPEN_MS && this.isLeftTest(slug, o)) return void await save(() => this.drop(slug, o));
    try {
      const client = this.client(this.platform.site(slug), o.mode as Mode);
      const read = async (): Promise<Verdict> => { try { return judge(o, await client.order(o.paypal_order!)); } catch (e) { if (statusOf(e) === 404) return { is: 'gone' } as const; throw e; } };
      let said = await read();
      if (said.is === 'approved' && ['open', 'expired'].includes(o.status)) {
        const takes = await save(() => {
          if (this.mayTake(slug, id)) return true;
          // PayPal has answered, and nothing is taken: that ends a purchase which is old enough.
          if (orderOf(this.platform.site(slug), id)?.order_at === null) this.later(slug, id, null);
          return false;
        });
        if (!takes) return;
        let refused: string | undefined;
        try {
          await client.capture(o.paypal_order, `${id}-capture`);
        } catch (e) {
          const issue = issueOf(e) ?? '';
          // With 422 PayPal says that it did not do it, whatever the reason: the card, the account, or an order that is too old. After any other error nobody knows.
          if (!FASTER.has(issue)) {
            if (statusOf(e) !== 422) throw e;
            refused = `PayPal did not take the payment (${issue}).`;
          }
        }
        said = await read();
        if (refused && (said.is === 'approved' || said.is === 'waiting')) said = { is: 'refused', why: refused };
      }
      if (o.refund_at && o.status === 'paid' && said.is === 'paid') said = await this.giveBack(client, o, { ...said, is: 'paid' }, read);
      await save(() => this.record(slug, id, said));
    } catch (e) {
      const why = this.words(this.platform.site(slug), e);
      if (e instanceof KzError && e.code === 'refund_refused') {
        await save(() => this.platform.site(slug).db.run('UPDATE orders SET refund_at=NULL, refund_no=refund_no+1, checks=0, next_check_at=NULL, last_error=?, updated_at=? WHERE id=? AND refund_at IS NOT NULL', why, this.platform.site(slug).iso(), id));
        this.platform.log('warn', 'PayPal refused a refund', { site: slug, order: id, error: why });
        throw e;
      }
      await save(() => this.later(slug, id, why));
      this.platform.log('warn', 'PayPal could not be asked about an order', { site: slug, order: id, error: why });
      throw e;
    }
  }

  /** An error in words that may be stored and logged. */
  private words(site: Site, e: unknown): string {
    return redact(String((e as Error)?.message ?? e), [site.secret(secretName('sandbox')), site.secret(secretName('live'))]).slice(0, 500);
  }
  private age = (o: OrderRow): number => this.platform.now().getTime() - Date.parse(o.created_at);
  /** Whether it is a test whose PayPal is not connected any more. */
  private isLeftTest(slug: string, o: OrderRow): boolean {
    return o.mode === 'practice' ? !this.practising && !this.platform.ports.practice : o.mode === 'sandbox' && !hasAccount(this.platform.site(slug), 'sandbox');
  }

  /**
   * The one place that deletes an unfinished purchase, with the email address in it. `o`: as it was judged. One statement with every condition, because a command in the shell is another process and can
   * have paid or deleted it meanwhile: never an order, never one that has moved on since, and never while PayPal is asked for the money. Called in a transaction. mayTake stops when the row is missing.
   */
  drop(slug: string, o: OrderRow): boolean {
    const gone = this.platform.site(slug).db.run("DELETE FROM orders WHERE id=? AND order_at IS NULL AND status=? AND paypal_order IS ? AND NOT (status='open' AND capture_at IS NOT NULL)", o.id, o.status, o.paypal_order).changes > 0;
    if (gone) this.platform.log('info', 'an unfinished purchase is deleted, nothing was paid', { site: slug, order: o.id, mode: o.mode, status: o.status });
    return gone;
  }

  /** Why the launch place, or the use of the code, that a purchase was begun with is not there for it any more; undefined while it is. What is held for it nobody else has. */
  private lost(site: Site, o: OrderRow, now: Date): 'launch' | CodeTrouble | undefined {
    if (o.held_until && o.held_until > now.toISOString()) return undefined;
    if (o.launch) {
      const { launch } = productOf(site, o.product) ?? {};
      if (!launch || placesTaken(site.db, o.product, o.mode as Mode, now, o.id) >= launch.places) return 'launch';
    }
    return o.code ? findCode(site, o.code, { product: o.product, currency: o.currency, renewal: !!o.renews, mode: o.mode, now }, o.id).no : undefined;
  }

  /**
   * The last thing before the money is taken: is there still a place at the launch price, and does the discount code still count, when the order has one? While they are held for it nobody asks. From
   * here on both belong to it until PayPal has said what came of it. Without them nothing is taken, and the buyer is asked again with the price of now.
   */
  private mayTake(slug: string, id: string): boolean {
    const site = this.platform.site(slug), o = orderOf(site, id), now = this.platform.now();
    if (!o || !['open', 'expired'].includes(o.status)) return false;
    if (o.renews) {
      const old = orderOf(site, o.renews);
      if (old?.status !== 'paid' || old.refund_at) {
        this.become(slug, o, 'expired', { why: 'The order that it renews was refunded before the buyer approved the payment. No money was taken.' });
        return false;
      }
    }
    const lost = o.status === 'open' && o.capture_at ? undefined : this.lost(site, o, now);
    if (lost) {
      this.become(slug, o, 'launch_over', { why: `${lost === 'launch' ? 'The last place at the launch price was gone' : 'The discount code was used up, over or switched off'} when the buyer approved the payment. No money was taken.` });
      if (lost !== 'launch') site.db.run('UPDATE orders SET code_gone=? WHERE id=?', lost, id);
      return false;
    }
    // Asked again soon, so that the answer is read also when the server stops before it comes.
    return site.db.run("UPDATE orders SET status='open', capture_at=COALESCE(capture_at, ?), pay_page=NULL, next_check_at=?, updated_at=? WHERE id=? AND status=?", site.iso(), new Date(now.getTime() + OPEN_EVERY[0]!).toISOString(), site.iso(), id, o.status).changes > 0;
  }

  private record(slug: string, id: string, said: Verdict): void {
    const site = () => this.platform.site(slug), o = orderOf(site(), id);
    if (!o) return;
    // Too many are there, and PayPal has just said that nobody has approved this one.
    if (said.is === 'waiting' && this.clearing.has(`${slug}/${id}`) && o.status === 'open' && !o.capture_at && this.unfinished(site()) > KEPT) { this.drop(slug, o); return; }
    if (said.is === 'waiting' || said.is === 'approved') return this.later(slug, id, null);
    if (said.is === 'gone') {
      // Once the money was asked for, nobody can say any more that none was taken.
      if (isAsked(o)) return this.become(slug, o, 'review', { why: 'PayPal was asked to take the money, and now it does not know this order any more.' });
      if (o.order_at || o.capture_at) return this.later(slug, id, null);
      this.drop(slug, o);
      return;
    }
    // A payment that was taken is not undone because PayPal holds or refuses something now: somebody has to look. Money that went back stays gone.
    const is = o.status === 'refunded' ? 'refunded' : o.status === 'paid' && (said.is === 'pending' || said.is === 'refused') ? 'review' : said.is;
    if (is !== o.status) return this.become(slug, o, is, said);
    if (is === 'paid' && said.back !== undefined && said.back !== o.refunded_amount) site().db.run('UPDATE orders SET refunded_amount=?, updated_at=? WHERE id=?', said.back, site().iso(), id);
    this.later(slug, id, is === 'pending' ? said.why ?? null : null);
  }

  /**
   * Whoever comes first makes the change: the condition is the status that it was judged by. Here an unfinished purchase becomes an order, and gets its number in the same transaction. One that
   * stays unfinished is looked at once more when nobody can pay it any more.
   */
  private become(slug: string, o: OrderRow, status: OrderStatus, { capture, why, backAt }: { capture?: string; why?: string; backAt?: string }): void {
    const site = this.platform.site(slug), now = site.iso(), isOrder = MAKES_ORDER.has(status) || o.order_at !== null;
    const next = status === 'pending' ? new Date(this.platform.now().getTime() + PENDING_EVERY[0]!).toISOString() : isOrder ? null : endOf(o);
    const done = site.db.run(`UPDATE orders SET status=?, ${isOrder ? `number=CASE WHEN order_at IS NULL THEN ${NEXT_NUMBER} ELSE number END, order_at=COALESCE(order_at, ?), ` : ''}paypal_capture=COALESCE(?, paypal_capture), capture_at=CASE WHEN ? IS NULL THEN capture_at ELSE COALESCE(capture_at, ?) END, held_until=NULL, pay_page=NULL,
      paid_at=CASE WHEN ?='paid' THEN COALESCE(paid_at, ?) ELSE paid_at END, checks=0, next_check_at=?, last_error=?, updated_at=? WHERE id=? AND status=?`,
    status, ...(isOrder ? [now] : []), capture ?? null, capture ?? null, now, status, now, next, why ?? null, now, o.id, o.status).changes;
    if (done && status === 'refunded') {
      // The moment it was asked for here, or the one that PayPal names when somebody did it there; heard of only now, it may be long ago.
      const there = Date.parse(backAt ?? ''), at = there > Date.parse(o.paid_at ?? now) && there <= Date.parse(now) ? new Date(there).toISOString() : now;
      site.db.run('UPDATE orders SET refunded_at=COALESCE(refund_at, ?), refund_at=NULL, refunded_amount=amount WHERE id=?', at, o.id);
    }
    // A renewal has no updates of its own: it is the order that it renews which gets longer, or shorter again.
    if (done) recount(site, o.renews ?? o.id);
    if (done && status === 'paid' && o.renews && orderOf(site, o.renews)?.status !== 'paid') site.db.run('UPDATE orders SET last_error=? WHERE id=?', BY_COMMAND, o.id);
    // In the same transaction: no paid order without its emails, whatever happens next.
    if (done && status === 'paid' && !o.paid_at) {
      ensureLinkSecret(site);
      for (const kind of ['buyer', 'seller'] as const) this.platform.mails.sendSoon(slug, this.platform.mails.add(site, o.id, kind));
    }
    // The number is the one that it has now, not that of `o`.
    if (done) this.platform.log(status === 'review' ? 'warn' : 'info', `${isOrder ? 'order' : 'unfinished purchase'} is ${status}`, { site: slug, order: o.id, ...(isOrder ? { number: orderOf(site, o.id)!.number } : {}), mode: o.mode, ...(why ? { why } : {}) });
  }

  /**
   * The status stays. `why`: PayPal could not be asked, or holds the payment back; null: it has answered. Says when it is asked next; an order that is decided only after an error, a few times. An
   * unfinished purchase always has a next time, and is deleted by the first answer after nobody can pay it any more. Without an answer it stays, for as long as it takes.
   */
  private later(slug: string, id: string, why: string | null): void {
    const site = this.platform.site(slug), o = orderOf(site, id), now = this.platform.now().getTime();
    if (!o) return;
    const old = !o.order_at && this.age(o) >= OPEN_MS;
    if (old) {
      // PayPal was asked for the money and nobody knows what came of it.
      if (isAsked(o)) return this.become(slug, o, 'review', { why: `PayPal was asked to take the money, and what came of it could not be read${why ? `: ${why}` : '.'}` });
      if (why === null) { this.drop(slug, o); return; }
    }
    const undecided = o.status === 'open' || o.status === 'pending' || o.refund_at !== null, every = o.status === 'pending' ? PENDING_EVERY : OPEN_EVERY, again = undecided || old || (why !== null && o.checks < OPEN_EVERY.length);
    const rarely = !o.order_at && !o.capture_at && !old && this.age(o) >= TAKEN_MS;
    const at = new Date(now + (rarely ? LATE_EVERY : every[Math.min(o.checks + 1, every.length - 1)]!)).toISOString(), next = o.order_at || old ? (again ? at : null) : again ? [at, endOf(o)].sort()[0]! : endOf(o);
    site.db.run('UPDATE orders SET checks=?, next_check_at=?, last_error=? WHERE id=? AND status=?', again ? o.checks + 1 : 0, next, undecided ? why : o.last_error, id, o.status);
  }

  // ---- who asks ----

  /** Whether PayPal may be asked about this order now, for somebody outside. */
  private mayAsk = (site: Site, id: string): boolean => takeRate(site.db, [{ key: `shop-ask:${id}`, ...SHOP_LIMITS.asks }], this.platform.now().getTime());

  /** The buyer is back, or looks again. What was decided stays as it is. undefined: the purchase is gone, perhaps by this very answer of PayPal. */
  async returned(site: Site, id: string): Promise<OrderRow | undefined> {
    const { slug } = site, o = orderOf(site, id);
    if (o && ['open', 'pending', 'expired'].includes(o.status) && this.mayAsk(site, id)) await this.settle(slug, id).catch(() => undefined);
    return orderOf(this.platform.site(slug), id);
  }

  /**
   * PayPal has called, or somebody who pretends to be PayPal: whatever it says, the ids of our own orders in it are asked about, and nothing else. The answer does not wait for that,
   * and tells nothing.
   */
  hint(site: Site, text: string): void {
    const ids = [...new Set(text.match(/\bord_[0-9a-f]{32}\b|\b[A-Z0-9]{13,24}\b/g) ?? [])].slice(0, 30), marks = ids.map(() => '?').join(',');
    if (!ids.length) return;
    const found = site.db.all<{ id: string }>(`SELECT id FROM orders WHERE id IN (${marks}) OR paypal_order IN (${marks}) OR paypal_capture IN (${marks}) LIMIT 3`, ...ids, ...ids, ...ids);
    if (!found.length || !takeRate(site.db, [{ key: 'shop-hints', ...SHOP_LIMITS.hints }], this.platform.now().getTime())) return;
    for (const { id } of found) if (this.mayAsk(site, id)) this.platform.ports.runner.defer(`paypal:${id}`, () => this.settle(site.slug, id).catch(() => undefined));
  }

  /** Ask about every order that is due, and free the storage of files that nobody can get any more, the sites side by side. Called by the timer; on Workers by the alarm of the object. */
  async tick(): Promise<void> {
    const now = this.platform.now();
    for (const site of this.platform.sitesToScan()) this.scan(site);
    await Promise.all([...this.waiting].filter(([, at]) => at <= now.getTime()).map(([slug]) => this.askDue(slug, now.toISOString())));
  }

  private unfinished = (site: Site): number => site.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM orders WHERE order_at IS NULL')!.n;
  /**
   * The oldest of the unfinished purchases above KEPT, as far as they may go early: PayPal normally takes no money for them any more, and was never asked for it. Those about which it could not be asked
   * come last, so that they do not keep the others.
   */
  private tooMany(site: Site, limit: number): string[] {
    const over = this.unfinished(site) - KEPT;
    return over <= 0 ? [] : site.db.all<{ id: string }>("SELECT id FROM orders WHERE order_at IS NULL AND status='open' AND capture_at IS NULL AND created_at<=? ORDER BY last_error IS NOT NULL, created_at, number DESC LIMIT ?",
      new Date(this.platform.now().getTime() - TAKEN_MS).toISOString(), Math.min(over, limit)).map((r) => r.id);
  }
  /** When the first of them can go; null while there are not too many. */
  private clearsAt(site: Site): string | null {
    if (!site.db.get('SELECT id FROM orders WHERE order_at IS NULL ORDER BY created_at LIMIT 1 OFFSET ?', KEPT)) return null;
    const first = site.db.get<{ at: string }>("SELECT created_at AS at FROM orders WHERE order_at IS NULL AND status='open' AND capture_at IS NULL ORDER BY created_at LIMIT 1");
    return first ? new Date(Math.max(Date.parse(first.at) + TAKEN_MS, this.resting.get(site.slug) ?? 0)).toISOString() : null;
  }

  private async askDue(slug: string, until: string): Promise<void> {
    if (this.working.has(slug)) return;
    this.working.add(slug);
    try {
      if (!this.platform.instance.hasSite(slug)) { this.waiting.delete(slug); return; }
      // An order takes up to five requests, and a Worker may send only so many before it has to be called again.
      const max = Math.floor((this.platform.ports.fetcher.perCall ?? 250) / 5);
      const now = Date.parse(until), rests = () => (this.resting.get(slug) ?? 0) > now, site = this.platform.site(slug);
      // Orders first, and purchases whose money was asked for: they never wait behind those that perhaps nobody pays.
      const due = new Set(site.db.all<{ id: string }>('SELECT id FROM orders WHERE next_check_at<=? ORDER BY order_at IS NULL AND capture_at IS NULL, next_check_at LIMIT ?', until, max).map((r) => r.id));
      const extra = new Set(rests() ? [] : this.tooMany(site, max));
      for (const id of [...new Set([...due, ...extra])].slice(0, max)) {
        if (!due.has(id) && rests()) break;
        const key = `${slug}/${id}`;
        if (extra.has(id)) this.clearing.add(key);
        await this.settle(slug, id).catch(() => { if (extra.has(id)) this.resting.set(slug, now + REST_MS); }).finally(() => { this.clearing.delete(key); });
      }
      await dropExpired(this.platform, slug);
      this.scan(this.platform.site(slug));
    } catch (e) {
      this.platform.log('error', 'open orders not looked at, trying again soon', { site: slug, error: String((e as Error)?.message ?? e) });
    } finally {
      this.working.delete(slug);
    }
  }

  /** The earliest time at which an order of the site is asked about, an unfinished purchase goes early, or the time of a file is over. */
  nextCheck = (site: Site): string | null => [site.db.get<{ at: string | null }>('SELECT MIN(next_check_at) AS at FROM orders WHERE next_check_at IS NOT NULL')?.at, this.clearsAt(site), nextExpiry(site.db)].filter((x) => !!x).sort()[0] ?? null;
  /** Note that time, when the site opens and with every run of the timer. */
  scan(site: Site): void {
    const next = this.nextCheck(site);
    if (next) this.waiting.set(site.slug, Date.parse(next) || 0);
    else this.waiting.delete(site.slug);
  }
}
