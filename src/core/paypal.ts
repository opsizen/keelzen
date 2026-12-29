// PayPal over the Fetcher port, without its SDK: an access token by client credentials, Orders v2 with the intent CAPTURE, and the list of webhooks.
//   orders     https://developer.paypal.com/api/rest/integration/orders-api/api-use-cases/standard
//   errors     https://developer.paypal.com/api/rest/reference/orders/v2/errors/
//   refunds    https://developer.paypal.com/checkout/refund-payment
//   webhooks   https://developer.paypal.com/api/rest/webhooks/rest/
// What an answer means for an order of ours is decided in shop.ts. Nothing here says a client secret or an access token in an error.
import { KzError } from './errors.js';
import { fetchFailed, tooLarge, withoutPasswords } from './net.js';
import { redact } from './notify.js';
import type { FetchedResponse, Fetcher, SafeFetchOptions } from './ports.js';
import { base64Encode } from './util.js';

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

export type LiveMode = 'sandbox' | 'live';
export const PAYPAL_API: Record<LiveMode, string> = { sandbox: 'https://api-m.sandbox.paypal.com', live: 'https://api-m.paypal.com' };

/** What of an order at PayPal counts here. */
export interface PayPalOrder {
  id: string;
  status: string;
  links?: { rel?: string; href?: string }[];
  purchase_units?: { custom_id?: string; amount?: Money; payments?: { captures?: PayPalCapture[]; refunds?: PayPalRefund[] } }[];
}
interface Money { currency_code?: string; value?: string }
/** Money on its way back to the buyer. `status`: COMPLETED, PENDING, FAILED or CANCELLED. */
export interface PayPalRefund { id?: string; status?: string; amount?: Money; create_time?: string }
export interface PayPalCapture { id: string; status: string; amount?: Money; custom_id?: string; status_details?: { reason?: string } }

/** What PayPal answered with an error: `issue` is its name for it, as in the errors of its documentation. */
interface Said { status: number; issue?: string }
export const issueOf = (e: unknown): string | undefined => (e instanceof KzError ? (e.data as Said | undefined)?.issue : undefined);
export const statusOf = (e: unknown): number | undefined => (e instanceof KzError ? (e.data as Said | undefined)?.status : undefined);

/** The events that say something about an order. One of them only makes Keelzen ask PayPal about it. */
const EVENTS = ['CHECKOUT.ORDER.APPROVED', ...['COMPLETED', 'PENDING', 'DECLINED', 'REFUNDED', 'REVERSED'].map((x) => `PAYMENT.CAPTURE.${x}`)];
const MAX_ANSWER = 1024 * 1024;
const TIMEOUT_MS = 20_000;

/** Access tokens by account, for as long as they are good. They are only ever in memory. */
export type Tokens = Map<string, { value: string; until: number }>;

export class PayPal {
  /** `mode`: which account it is, for the sentences. */
  constructor(private readonly o: { fetcher: Fetcher; base: string; mode: string; clientId: string; secret: string; tokens: Tokens; now: () => Date }) {}

  private async send(path: string, opts: SafeFetchOptions, hide: string[] = []): Promise<{ res: FetchedResponse; body: Record<string, any> }> {
    const { fetcher, base, secret } = this.o, clean = (text: string) => redact(text, [secret, ...hide]).slice(0, 400);
    let res: FetchedResponse;
    try {
      res = await fetcher.safeFetch(base + path, { timeoutMs: TIMEOUT_MS, maxBytes: MAX_ANSWER, maxRedirects: 0, ...opts });
    } catch (e) {
      throw new KzError('paypal_unreachable', `PayPal did not answer: ${clean(String((e as Error)?.message ?? e))}`, 'Try again in a minute.');
    }
    let body: Record<string, any> = {};
    try { body = JSON.parse(new TextDecoder().decode(res.body)) ?? {}; } catch { /* an error page, or no text at all */ }
    if (res.ok) return { res, body };
    const said = body.details?.[0] as { issue?: string; description?: string } | undefined, data: Said = { status: res.status, issue: said?.issue ?? body.name ?? body.error };
    const words = clean([data.issue, said?.description ?? body.message ?? body.error_description].filter(Boolean).join(': '));
    if (res.status === 401 || res.status === 403) throw new KzError('paypal_denied', `PayPal does not accept the client ID and secret for ${this.o.mode} (${res.status}${words && ` ${words}`}).`, 'Copy both again from the same app at developer.paypal.com, under Sandbox or Live, whichever the mode is, and send them with paypal.set.', undefined, data);
    if (res.status === 429 || res.status >= 500) throw new KzError('paypal_unreachable', `PayPal has a problem at the moment (${res.status}${words && ` ${words}`}).`, 'Try again in a few minutes.', undefined, data);
    throw new KzError('paypal_refused', `PayPal refused the request (${res.status}${words && ` ${words}`}).`, 'What the name in capital letters means stands at https://developer.paypal.com/api/rest/reference/orders/v2/errors/.', undefined, data);
  }

  private async token(): Promise<string> {
    const { base, clientId, secret, tokens, now } = this.o, key = [base, clientId, secret].join(' '), kept = tokens.get(key), at = now().getTime();
    if (kept && kept.until > at) return kept.value;
    const { body } = await this.send('/v1/oauth2/token', {
      method: 'POST', body: 'grant_type=client_credentials',
      headers: { authorization: `Basic ${base64Encode(new TextEncoder().encode(`${clientId}:${secret}`))}`, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    });
    const value = String(body.access_token ?? '');
    if (!value) throw new KzError('paypal_unreachable', 'PayPal answered without an access token.', 'Try again in a minute.');
    tokens.set(key, { value, until: at + Math.max(0, Number(body.expires_in ?? 0) - 120) * 1000 });
    return value;
  }

  private async call(method: 'GET' | 'POST', path: string, body?: object, headers: Record<string, string> = {}): Promise<Record<string, any>> {
    for (let again = false; ; again = true) {
      const token = await this.token();
      try {
        return (await this.send(path, { method, body: body && JSON.stringify(body), headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'content-type': 'application/json', ...headers } }, [token])).body;
      } catch (e) {
        // PayPal may end a token before its time.
        if (again || statusOf(e) !== 401) throw e;
        this.o.tokens.clear();
      }
    }
  }

  /** Whether the client ID and the secret are good, asked anew. */
  async signIn(): Promise<void> {
    this.o.tokens.clear();
    await this.token();
  }

  /**
   * An order that the buyer approves at the address in the answer. The same `id` is the custom_id, which comes back with the capture, and the invoice_id, which PayPal
   * takes only once. A repeated call with one PayPal-Request-Id does nothing twice.
   */
  async createOrder(o: { id: string; amount: number; currency: string; name: string; brand: string; returnUrl: string; cancelUrl: string }): Promise<{ id: string; approve: string }> {
    const made = await this.call('POST', '/v2/checkout/orders', {
      intent: 'CAPTURE',
      purchase_units: [{ custom_id: o.id, invoice_id: o.id, description: [...o.name].slice(0, 120).join(''), amount: { currency_code: o.currency, value: amountValue(o.amount, o.currency) } }],
      payment_source: { paypal: { experience_context: { brand_name: [...o.brand].slice(0, 120).join(''), return_url: o.returnUrl, cancel_url: o.cancelUrl, user_action: 'PAY_NOW', shipping_preference: 'NO_SHIPPING', payment_method_preference: 'IMMEDIATE_PAYMENT_REQUIRED' } } },
    }, { 'paypal-request-id': `${o.id}-create`, prefer: 'return=representation' }) as PayPalOrder;
    const approve = made.links?.find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href ?? '';
    if (!made.id || !this.isPayPal(approve)) throw new KzError('paypal_unreachable', 'PayPal made no page for this payment.', 'Try again in a minute.');
    return { id: made.id, approve };
  }

  /** Whether an address that a buyer is sent to is one of PayPal. */
  private isPayPal(href: string): boolean {
    try {
      const u = new URL(href);
      return u.origin === this.o.base || (this.o.mode !== 'practice' && u.protocol === 'https:' && u.hostname.endsWith('.paypal.com'));
    } catch { return false; }
  }

  async order(id: string): Promise<PayPalOrder> {
    return await this.call('GET', `/v2/checkout/orders/${encodeURIComponent(id)}`) as PayPalOrder;
  }

  /** Take the money of an approved order. What came of it is read with order(). */
  async capture(id: string, requestId: string): Promise<void> {
    await this.call('POST', `/v2/checkout/orders/${encodeURIComponent(id)}/capture`, {}, { 'paypal-request-id': requestId });
  }

  /** Send all the money of a payment back, or what is left of it: https://developer.paypal.com/api/payments/v2/captures-refund/. The same `requestId` again does nothing twice. */
  async refund(capture: string, requestId: string): Promise<PayPalRefund> {
    return await this.call('POST', `/v2/payments/captures/${encodeURIComponent(capture)}/refund`, {}, { 'paypal-request-id': requestId, prefer: 'return=representation' });
  }

  /** Have PayPal call `url` when something happens to an order, once however often this is asked. */
  async registerWebhook(url: string): Promise<void> {
    const { webhooks } = await this.call('GET', '/v1/notifications/webhooks') as { webhooks?: { url?: string }[] };
    if (webhooks?.some((w) => w.url === url)) return;
    await this.call('POST', '/v1/notifications/webhooks', { url, event_types: EVENTS.map((name) => ({ name })) });
  }
}

/**
 * The address of the practice PayPal (scripts/paypal-practice.mjs) from the variable KEELZEN_PAYPAL_URL: only one on this computer, so that no payment of a real
 * website is ever believed because somebody else says so. Undefined without the variable; anything else stops the start.
 */
export function practiceOrigin(value: string | undefined): string | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  let u: URL | undefined;
  try { u = new URL(raw); } catch { /* below */ }
  if (u?.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname) && !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash) return u.origin;
  throw new KzError('paypal_url', `KEELZEN_PAYPAL_URL is "${withoutPasswords(raw)}", but it only takes the address of the practice PayPal on this computer.`, 'Set it to the address that "npm run paypal:practice" prints, like http://127.0.0.1:4010, or remove it to use the real PayPal.');
}

/**
 * The way to the practice PayPal and to nothing else. The Fetcher of the platform reaches no private address and stays that way, so this one asks by itself, and only at
 * the one origin that whoever starts Keelzen has named.
 */
export class PracticeFetcher implements Fetcher {
  constructor(readonly origin: string, private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {}

  async safeFetch(url: string, o: SafeFetchOptions = {}): Promise<FetchedResponse> {
    if (new URL(url).origin !== this.origin) throw new KzError('url_forbidden', 'This way leads only to the practice PayPal.', 'Use the address in KEELZEN_PAYPAL_URL.');
    let res: Response, body: Uint8Array;
    try {
      res = await this.fetchImpl(url, { method: o.method ?? 'GET', headers: o.headers, body: o.body as BodyInit | undefined, redirect: 'manual', signal: AbortSignal.timeout(o.timeoutMs ?? TIMEOUT_MS) });
      body = new Uint8Array(await res.arrayBuffer());
    } catch {
      return fetchFailed(undefined, 'the practice PayPal is not there; start it with "npm run paypal:practice"');
    }
    if (body.length > (o.maxBytes ?? MAX_ANSWER)) tooLarge(o.maxBytes ?? MAX_ANSWER);
    return { ok: res.ok, status: res.status, url, headers: Object.fromEntries(res.headers), body };
  }
}
