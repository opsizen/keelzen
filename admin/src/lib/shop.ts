// Selling as the admin shows it: what the server says about products, versions and orders, and amounts as people write them.
import { amountOf, CURRENCIES, inUnits, takesCurrency } from '../../../src/core/currency';
import { codeOf, isFor, isFree, MAX_USES, type CodeTrouble } from '../../../src/core/discounts';
import { makeFmt, tagOf } from '../i18n';
import type { Localized } from '../screens/shared';
import type { SiteState } from './session';

export { codeOf, CURRENCIES, isFree, MAX_USES };
/** Which PayPal takes the payments. Only `live` moves real money; `manual`: somebody paid in another way, and the seller added the order. */
export type Mode = 'practice' | 'sandbox' | 'live' | 'manual';
export const isTest = (mode: Mode | null | undefined): mode is 'practice' | 'sandbox' => mode === 'practice' || mode === 'sandbox';

/** Amounts are in the smallest unit: 4900 is 49.00 USD. `renewalFixed`: renewalPrice was set for itself; else it is the price, and follows it. */
export interface Product { id: string; name: Localized; currency: string; price: number; renewalPrice: number; renewalFixed: boolean; launch: { price: number; places: number; taken: number; left: number } | null; updateMonths: number; onSale: boolean; now: { price: number } }
export type Missing = 'paypal' | 'version' | 'email' | 'sale' | 'page' | 'practice' | 'sandbox' | 'domain';
/** What buyers can read about the seller, as it is published now; null for what they find nowhere. */
export interface BuyerInfo { contact: string | null; privacy: { title: string; path: string } | null; terms: { title: string; path: string } | null }
/** `noEmail`: why buyers would not get their email; `only_verified`: Cloudflare may write only to addresses that are confirmed in the account. */
export interface ProductMore extends Product { slot: string; pages: string[]; inDraft: string[]; missing: Missing[]; noEmail: 'off' | 'log' | 'webhook' | 'setup' | 'only_verified' | null; buyerInfo: BuyerInfo }

export interface Version {
  version: string; status: 'draft' | 'released' | 'withdrawn'; releasedAt: string | null; notes: Localized; files: { file: string; size: number; sha256: string }[];
  /** Files that have not come completely, and how many bytes of each are there. */
  uploads: { file: string; received: number; until: string }[];
  emails: { next: number; sent: number; waiting: number; failed: number };
}

/** `product` null: for every product. `used` and `held` are counted among the orders of the PayPal of now. `links`: one for each product on sale that it counts for. */
export interface Discount {
  code: string; product: string | null; percent: number | null; amount: number | null; currency: string | null; uses: number; until: string | null; renewals: boolean; note: string; on: boolean; createdAt: string; updatedAt: string;
  used: number; held: number; left: number; state: 'usable' | 'off' | 'expired' | 'used_up'; links: { product: string; url: string }[];
}
/** The codes that count for a product, also those for every product, the newest first. */
export async function readDiscounts(call: SiteState['call'], product: Product): Promise<Discount[]> {
  const all: Discount[] = [];
  for (let next: number | null = 0; next !== null; ) {
    const page: { discounts: Discount[]; next: number | null } = await call('discounts.list', { limit: 200, offset: next });
    all.push(...page.discounts);
    next = page.next;
  }
  return all.filter((d) => isFor(d, product));
}

interface Account { clientId: string | null; secretSet: boolean }
export interface PayPal { connected: boolean; mode: 'practice' | 'sandbox' | 'live' | null; sandbox: Account; live: Account; webhook: { url: string; registered: boolean } | null; test: { until: string; addresses: { product: string; url: string }[] } | null; problem?: string }

/** Those of orders for which the list has a button; `review` is among those to look at. */
export const STATUSES = ['paid', 'pending', 'refused', 'refunded'] as const;
/** `open`, `launch_over` and `expired`: only of an unfinished purchase. */
export type Status = (typeof STATUSES)[number] | 'review' | 'open' | 'launch_over' | 'expired';
export interface Mail { status: 'sent' | 'waiting' | 'failed'; sentAt: string | null; nextTryAt: string | null; error: string | null }
/** In a list; `look`: somebody has to look at it. */
export interface Order {
  /** `number` null: an unfinished purchase, which stands in a list of its own. `removedAt`: when that goes away by itself; null for an order, and while PayPal was asked for the money and has not answered. */
  id: string; number: number | null; removedAt: string | null; product: string; kind: 'new' | 'renewal'; renews: string | null; email: string; locale: string; amount: number; currency: string; mode: Mode; status: Status; createdAt: string; paidAt: string | null;
  updatesUntil: string | null; downloads: { count: number; last: string | null }; lastError: string | null; note: string; refund: { status: 'under_way' | 'refunded' | 'partial'; amount?: number; at?: string } | null; look: boolean; test: boolean; paypal: { order: string | null; capture: string | null };
  /** The discount code (null also for whoever has no right to publish, like paypal.order), how much less it made the price, which was priceBefore, and why it counted no more when the buyer approved the payment. */
  code: string | null; discount: number; priceBefore: number; codeGone: CodeTrouble | null;
}
/** `counts`: of the orders, in all, to look at and of each status; `unfinished`: how many unfinished purchases there are beside them. */
export interface OrderPage { orders: Order[]; total: number; next: number | null; counts: Record<string, number> }
/** The most that the server gives at once. */
const MOST = 500;
/** The newest `size` orders of those that `only` names; with `unfinished: true` unfinished purchases instead. */
export async function readOrders(call: SiteState['call'], only: Record<string, unknown>, size: number): Promise<OrderPage> {
  const first = await call<OrderPage>('orders.list', { ...only, limit: Math.min(size, MOST) });
  for (let { next } = first; next !== null && next < size; ) {
    const more: OrderPage = await call('orders.list', { ...only, offset: next, limit: Math.min(size - next, MOST) });
    first.orders.push(...more.orders);
    next = more.next;
  }
  return first;
}
/** The key of the words for how an order stands, and of the sentence that says what it means. */
export const stateKey = (x: Pick<Order, 'status' | 'codeGone'>): string => (x.status === 'launch_over' && x.codeGone ? 'order.gone.' + x.codeGone : 'order.s.' + x.status);
export const meansKey = (x: Pick<Order, 'status' | 'codeGone' | 'amount'>): string => (x.status === 'launch_over' && x.codeGone ? 'order.goneMeans.' + x.codeGone : x.status === 'paid' && !x.amount ? 'order.means.free' : 'order.means.' + x.status);
/** Whether the seller added it: PayPal knows nothing of it, also when it is a try with the practice PayPal. One that a discount code made free is none, though PayPal does not know it either. */
export const byHand = (x: Order): boolean => x.mode === 'manual' || (x.mode === 'practice' && !!x.paidAt && !x.paypal.capture && !isFree(x));
/** `refundable`: whether the server takes a refund of it now. `onlyLogged`: a test without an email service, so the email with the private link is in the log of the server.
 * `links`: the last email that this buyer asked for on the page for the downloads, with the links to all orders. */
export interface OrderMore extends Order { refundable: boolean; notices: boolean; renewals: { id: string; number: number; status: Status; paidAt: string | null }[]; emails: { buyer: Mail | null; seller: Mail | null; links: Mail | null; onlyLogged: boolean } }

const forms = new Map<string, Intl.NumberFormat>();
/** An amount with its currency, as the language writes it: "$49.00", "49,00 €". */
export function moneyIn(lang: string, amount: number, currency: string): string {
  const key = `${lang} ${currency}`;
  const form = forms.get(key) ?? new Intl.NumberFormat(tagOf(lang), { style: 'currency', currency });
  forms.set(key, form);
  return form.format(inUnits(amount, currency));
}
/** What a discount code takes off, as the language writes it: "20%", "$5.00". */
export const worthIn = (lang: string, d: Pick<Discount, 'percent' | 'amount' | 'currency'>): string =>
  (d.percent === null ? moneyIn(lang, d.amount!, d.currency!) : new Intl.NumberFormat(tagOf(lang), { style: 'percent' }).format(d.percent / 100));
/** The same amount as it stands in a field, without the currency: "49", "49.50". */
export const typedAmount = (lang: string, amount: number, currency: string): string => makeFmt(lang, { currency }).price(inUnits(amount, currency));

/**
 * What somebody typed as an amount, in the smallest unit: "49", "49.5", "49,50", "$1,900" and "1.900,00". Of two marks the last one stands before the cents. A mark alone does too, unless exactly
 * three digits come after it, which are never cents. Undefined for what is no amount of this currency.
 */
export function amountIn(typed: string, currency: string): number | undefined {
  const text = typed.replace(/[\s'’]|\p{Sc}/gu, '');
  if (!/^\d[\d.,]*$/.test(text)) return undefined;
  const [last = ''] = /[.,](?=\d*$)/.exec(text) ?? [], at = text.lastIndexOf(last), marks = text.replace(/\d/g, '');
  const cents = last && (new Set(marks).size > 1 || (marks.length === 1 && text.length - at - 1 !== 3)) ? text.slice(at + 1) : '';
  const whole = cents || (last && at === text.length - 1) ? text.slice(0, at) : text;
  if (!/^(?:\d+|\d{1,3}(?:[.,]\d{2,3})*[.,]\d{3})$/.test(whole)) return undefined;
  return amountOf(`${whole.replace(/[.,]/g, '')}${cents && `.${cents}`}`, currency);
}

/** The currency for a new product: that of the website, when PayPal takes it. */
export const firstCurrency = (currency: string | undefined): string => (currency && takesCurrency(currency) ? currency : 'USD');

/** Hands a list to the browser as a file. The mark at its start tells a spreadsheet that the letters are UTF-8. */
export function saveCsv({ csv, filename }: { csv: string; filename: string }): void {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })), download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
