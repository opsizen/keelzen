// Selling as the admin shows it: what the server says about products, versions and orders, and amounts as people write them.
import { amountOf, CURRENCIES, inUnits, takesCurrency } from '../../../src/core/currency';
import { makeFmt, tagOf } from '../i18n';
import type { Localized } from '../screens/shared';

export { CURRENCIES };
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

interface Account { clientId: string | null; secretSet: boolean }
export interface PayPal { connected: boolean; mode: 'practice' | 'sandbox' | 'live' | null; sandbox: Account; live: Account; webhook: { url: string; registered: boolean } | null; test: { until: string; addresses: { product: string; url: string }[] } | null; problem?: string }

export const STATUSES = ['paid', 'pending', 'open', 'refused', 'launch_over', 'expired', 'refunded', 'review'] as const;
export type Status = (typeof STATUSES)[number];
export interface Mail { status: 'sent' | 'waiting' | 'failed'; sentAt: string | null; nextTryAt: string | null; error: string | null }
/** In a list; `look`: somebody has to look at it. */
export interface Order {
  id: string; number: number; product: string; kind: 'new' | 'renewal'; renews: string | null; email: string; locale: string; amount: number; currency: string; mode: Mode; status: Status; createdAt: string; paidAt: string | null;
  updatesUntil: string | null; downloads: { count: number; last: string | null }; lastError: string | null; note: string; refund: { status: 'under_way' | 'refunded' | 'partial'; amount?: number; at?: string } | null; look: boolean; test: boolean; paypal: { order: string | null; capture: string | null };
}
/** Whether the seller added it: PayPal knows nothing of it, also when it is a try with the practice PayPal. */
export const byHand = (x: Order): boolean => x.mode === 'manual' || (x.mode === 'practice' && !!x.paidAt && !x.paypal.order);
/** `onlyLogged`: a test without an email service, so the email with the private link is in the log of the server. */
export interface OrderMore extends Order { notices: boolean; renewals: { id: string; number: number; status: Status; paidAt: string | null }[]; emails: { buyer: Mail | null; seller: Mail | null; onlyLogged: boolean } }

const forms = new Map<string, Intl.NumberFormat>();
/** An amount with its currency, as the language writes it: "$49.00", "49,00 €". */
export function moneyIn(lang: string, amount: number, currency: string): string {
  const key = `${lang} ${currency}`;
  const form = forms.get(key) ?? new Intl.NumberFormat(tagOf(lang), { style: 'currency', currency });
  forms.set(key, form);
  return form.format(inUnits(amount, currency));
}
/** The same as it stands in a field, without the currency: "49", "49.50". */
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
