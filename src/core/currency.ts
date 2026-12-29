// The currencies that PayPal takes, and amounts in their smallest unit. It needs nothing of a server, so the admin counts the same way.

/** Currencies that PayPal takes, with the digits behind the point: https://developer.paypal.com/reference/currency-codes/ */
const DIGITS: Record<string, number> = Object.fromEntries('AUD BRL CAD CNY CZK DKK EUR HKD HUF ILS JPY MYR MXN TWD NZD NOK PHP PLN GBP SGD SEK CHF THB USD'.split(' ').map((c) => [c, /HUF|JPY|TWD/.test(c) ? 0 : 2]));
export const CURRENCIES = Object.keys(DIGITS);
export const takesCurrency = (currency: string): boolean => currency in DIGITS;
/** An amount of the smallest unit as a number to show: 4900 → 49 in USD, 4900 in JPY. */
export const inUnits = (amount: number, currency: string): number => amount / 10 ** (DIGITS[currency] ?? 2);
/** The same as PayPal and structured data write it, made from whole numbers: 4905 → "49.05", in JPY "4905". */
export function amountValue(amount: number, currency: string): string {
  const digits = DIGITS[currency] ?? 2, s = String(amount).padStart(digits + 1, '0');
  return digits ? `${s.slice(0, -digits)}.${s.slice(-digits)}` : s;
}
/** "49.05" → 4905; undefined for what is no amount of this currency. */
export function amountOf(value: unknown, currency: string): number | undefined {
  const [, whole, part = ''] = /^(\d{1,15})(?:\.(\d+))?$/.exec(String(value)) ?? [], digits = DIGITS[currency];
  if (!whole || digits === undefined || /[^0]/.test(part.slice(digits))) return undefined;
  return Number(whole + part.slice(0, digits).padEnd(digits, '0'));
}
