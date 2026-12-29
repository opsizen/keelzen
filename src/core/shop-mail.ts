// The emails about a paid order: to the buyer, with the private link to the download, and to the seller. A queue like that of the leads (notifier.ts), with the same rules: the rows
// come with the transaction that makes the order paid, a message is taken before it is sent, what can heal is tried again with growing pauses, and a restart loses none. Memory only
// holds which sites have something waiting.
import { KzError } from './errors.js';
import { businessEmail, defaultRecipients } from './form-data.js';
import { loadPublished } from './publish.js';
import { LOST_AFTER_MS, RETRY_BACKOFF_MS } from './notifier.js';
import { postalAddress } from './address.js';
import { MAIL_FONTS, redact, type MailMessage } from './notify.js';
import type { Platform } from './platform.js';
import { t } from '../i18n/access.js';
import type { Languages } from '../i18n/index.js';
import { formatDate, pick, systemFonts, textLocale } from '../i18n/index.js';
import { isTest, orderOf, priceText, productOf, type OrderRow } from './shop.js';
import { orderKey, orderPath } from './shop-link.js';
import type { Site } from './site.js';
import { escAttr, escHtml } from './util.js';
import type { Settings } from './schema.js';

export type MailKind = 'buyer' | 'seller';
interface MailRow { id: number; order_id: string; kind: MailKind; created_at: string; due_at: string | null; attempts: number; sent_at: string | null; error: string | null }
/** How the last email of a kind went. sent with an error: it went out, but not to everybody. */
export interface MailState { status: 'sent' | 'waiting' | 'failed'; sentAt: string | null; attempts: number; nextTryAt: string | null; error: string | null }

const INSERT = 'INSERT INTO shop_mails(order_id, kind, created_at, due_at) VALUES(?,?,?,?)';

export class ShopMails {
  /** The earliest due time of each site with waiting emails (ms). */
  private readonly waiting = new Map<string, number>();
  private readonly sending = new Set<string>();

  constructor(private readonly platform: Platform) {
    platform.ports.runner.every('shop-mail', 15_000, () => this.tick());
  }

  private at = (ms = 0): string => new Date(this.platform.now().getTime() + ms).toISOString();

  /** Called in a transaction. The email waits from here on, and goes out right after it. */
  add(site: Site, order: string, kind: MailKind): number {
    site.db.run(INSERT, order, kind, this.at(), this.at(LOST_AFTER_MS));
    const { id } = site.db.get<{ id: number }>('SELECT MAX(id) AS id FROM shop_mails')!;
    return id;
  }
  sendSoon(slug: string, id: number): void {
    this.platform.ports.runner.defer(`shop-mail:${id}`, () => this.deliver(slug, id));
  }

  /** The buyer gets the link again: what still waits for them does not go out any more. Called in a transaction. */
  again(site: Site, order: string): number {
    site.db.run("UPDATE shop_mails SET due_at=NULL WHERE order_id=? AND kind='buyer'", order);
    return this.add(site, order, 'buyer');
  }

  stateOf(site: Site, order: string, kind: MailKind): MailState | null {
    const r = site.db.get<MailRow>('SELECT * FROM shop_mails WHERE order_id=? AND kind=? ORDER BY id DESC LIMIT 1', order, kind);
    return r ? { status: r.sent_at ? 'sent' : r.due_at ? 'waiting' : 'failed', sentAt: r.sent_at, attempts: r.attempts, nextTryAt: r.sent_at ? null : r.due_at, error: r.error } : null;
  }

  /** Send everything that is due, the sites side by side. Called by the timer; on Workers by the alarm of the object. */
  async tick(): Promise<void> {
    const now = this.platform.now();
    for (const site of this.platform.openSites()) this.scan(site);
    await Promise.all([...this.waiting].filter(([, at]) => at <= now.getTime()).map(([slug]) => this.sendDue(slug, now.toISOString())));
  }

  private async sendDue(slug: string, until: string): Promise<void> {
    if (this.sending.has(slug)) return;
    this.sending.add(slug);
    try {
      while (this.platform.instance.hasSite(slug)) {
        const site = this.platform.site(slug), row = site.db.get<{ id: number }>('SELECT id FROM shop_mails WHERE due_at<=? ORDER BY due_at LIMIT 1', until);
        if (!row) return this.scan(site);
        await this.deliver(slug, row.id, until);
      }
      this.waiting.delete(slug);
    } catch (e) {
      this.platform.log('error', 'waiting emails about orders not sent, trying again soon', { site: slug, error: String((e as Error)?.message ?? e) });
    } finally {
      this.sending.delete(slug);
    }
  }

  /** The earliest time at which an email of the site is due. */
  nextDue = (site: Site): string | null => site.db.get<{ at: string | null }>('SELECT MIN(due_at) AS at FROM shop_mails WHERE due_at IS NOT NULL')?.at ?? null;
  scan(site: Site): void {
    const next = this.nextDue(site);
    if (next) this.waiting.set(site.slug, Date.parse(next) || 0);
    else this.waiting.delete(site.slug);
  }

  /** Send one email now and store what came of it. `until`: only one that is due by then; without it a new one that nobody has taken yet. */
  async deliver(slug: string, id: number, until?: string): Promise<void> {
    // Taken before it is sent, so another process on the same data does not send it too. Without an outcome it is due again after a while.
    const taken = this.platform.site(slug).db.run('UPDATE shop_mails SET due_at=?, attempts=attempts+1 WHERE id=? AND (due_at<=? OR (due_at IS NOT NULL AND attempts=0))', this.at(LOST_AFTER_MS), id, until ?? '').changes;
    if (!taken) return;
    const site = this.platform.site(slug), row = site.db.get<MailRow>('SELECT * FROM shop_mails WHERE id=?', id)!, o = orderOf(site, row.order_id)!;
    let secrets: (string | undefined)[] = [];
    const words = (e: unknown) => redact(String((e as Error)?.message ?? e), secrets).slice(0, 500);
    /** Not when it was taken out of the queue meanwhile. */
    const failed = (error: string, next: string | null = null) => {
      this.platform.site(slug).db.run('UPDATE shop_mails SET error=?, due_at=? WHERE id=? AND due_at IS NOT NULL', error, next, id);
      this.platform.log(next ? 'warn' : 'error', 'the email about an order was not sent', { site: slug, order: o.id, to: row.kind, error: error.replace(/[^\s@<>"']+@[^\s@<>"']+/g, '[email]'), ...(next ? { next } : {}) });
      this.scan(this.platform.site(slug));
    };
    try {
      const key = orderKey(site, o), { mailer, from, secret, message, refused } = this.compose(site, o, row.kind);
      secrets = [secret, key, key.split('.')[2]];
      if (!mailer || !message) return failed(refused!);
      const missed = (await mailer.send({ from, ...message }))?.missed;
      this.platform.site(slug).db.run('UPDATE shop_mails SET sent_at=?, error=?, due_at=NULL WHERE id=?', this.at(), missed ? words(missed) : null, id);
    } catch (e) {
      const delay = RETRY_BACKOFF_MS[row.attempts - 1], heals = !(e instanceof KzError) || (e.data as { retryable?: boolean } | undefined)?.retryable !== false;
      failed(heals && delay === undefined ? `Gave up after ${row.attempts} attempts: ${words(e)}` : words(e), heals && delay !== undefined ? this.at(delay) : null);
    }
  }

  /** The message and the way it goes, or why there is none. */
  private compose(site: Site, o: OrderRow, kind: MailKind): Partial<ReturnType<Platform['notifier']['mailerFor']>> & { from: string; message?: Omit<MailMessage, 'from'>; refused?: string } {
    const { notifier, shop } = this.platform, settings = site.settings(), set = settings.notifications, off = (set?.provider ?? 'none') === 'none';
    // The practice PayPal is there to see how it goes, so its emails can be read in the log also before there is a mail service.
    const cfg = o.mode === 'practice' && off ? { ...set, provider: 'log' as const } : set;
    const way = notifier.mailerFor(site, cfg, `email about an order to the ${kind}`);
    // The private link of a real order is only for its buyer: not for a log or for what stands behind a webhook.
    const wrong = kind === 'buyer' && !isTest(o.mode) ? shop.mailObstacle(site) : undefined;
    if (wrong || !way.mailer) return { from: way.from, refused: wrong ? `${wrong.message} ${wrong.fix}` : way.reason === 'off' ? 'Email is off. An admin sets it up with notifications.set; then send it with orders.resend.' : way.reason };
    const to = kind === 'buyer' ? [o.email] : defaultRecipients(site);
    if (!to.length && cfg?.provider !== 'log') return { from: way.from, refused: 'Nobody is named who gets it: an admin does it with notifications.set {to}.' };
    const origin = kind === 'buyer' ? shop.linkOrigin(site, o) : undefined;
    if (kind === 'buyer' && !origin) return { from: way.from, refused: 'The website has no address for the link in it: an admin connects its domain with site.domains.add. Then send it with orders.resend.' };
    const product = productOf(site, o.product), live = loadPublished(site)?.settings ?? settings, L = kind === 'buyer' ? o.locale : settings.defaultLocale, answers = businessEmail(settings);
    const facts = { site: live.name, seller: sellerLine(live), product: product ? pick(product.name, L, live as Languages) : o.product, locale: L, order: o };
    const message = kind === 'buyer' ? buyerMessage({ ...facts, link: origin + orderPath(site, o), answers: !!answers }) : sellerMessage(facts), replyTo = kind === 'buyer' ? answers : o.email;
    return { ...way, message: { to, ...(replyTo ? { replyTo } : {}), ...message } };
  }
}

/** Who sells, as a receipt names them. */
export const sellerLine = ({ name, business: b, defaultLocale }: Pick<Settings, 'name' | 'business' | 'defaultLocale'>): string => [b?.legalName || name, postalAddress(b?.address, defaultLocale), b?.address?.country].filter(Boolean).join(', ');

interface Facts { site: string; seller: string; product: string; locale: string; order: OrderRow }
type Message = Pick<MailMessage, 'subject' | 'text'> & { html: string };

/** Paragraphs, one of them a button, and the receipt below. */
function mail(L: string, subject: string, before: string[], button: { href: string; text: string } | undefined, after: string[], rows: [string, string][], last: string[]): Message {
  const p = (s: string) => `<p style="margin:0 0 14px">${escHtml(s)}</p>`;
  return {
    subject: subject.replace(/[\r\n]+/g, ' ').slice(0, 200),
    text: [...before, ...(button ? [button.href] : []), ...after, rows.map(([label, value]) => t(L, 'email.line', { label, value })).join('\n'), ...last].join('\n\n'),
    html: `<!doctype html><html lang="${escAttr(textLocale(L))}"><body style="margin:0;padding:24px;background:#f6f3ec;font:16px/1.5 ${systemFonts(L, MAIL_FONTS)};color:#0b1e2d">`
      + `<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:14px;padding:24px">${before.map(p).join('')}`
      + (button ? `<p style="margin:0 0 14px"><a href="${escAttr(button.href)}" style="display:inline-block;padding:10px 20px;border-radius:6px;background:#0b1e2d;color:#fff;font-weight:600;text-decoration:none">${escHtml(button.text)}</a></p>` : '')
      + `${after.map(p).join('')}<table style="margin:0 0 14px;border-collapse:collapse">${rows.map(([label, value]) => `<tr><td style="padding:4px 16px 4px 0;color:#5d6b77;vertical-align:top">${escHtml(label)}</td><td style="padding:4px 0">${escHtml(value)}</td></tr>`).join('')}</table>`
      + `${last.map(p).join('')}</div></body></html>`,
  };
}
const test = (L: string, o: OrderRow): string[] => (isTest(o.mode) ? [t(L, 'shop.test')] : []);
/** What stands on the receipt, on the page and in both emails. */
export const receiptRows = ({ product, locale: L, order: o }: Pick<Facts, 'product' | 'locale' | 'order'>): [string, string][] => [
  [t(L, 'shop.receipt.number'), String(o.number)], [t(L, 'shop.receipt.date'), formatDate(o.paid_at ?? o.created_at, L)], [t(L, 'shop.receipt.product'), product], [t(L, 'shop.receipt.amount'), priceText(o.amount, o.currency, L)],
];

/** The link comes first: the provider "log" writes only the beginning of a message. */
function buyerMessage(q: Facts & { link: string; answers: boolean }): Message {
  const { locale: L, order: o } = q;
  return mail(L, t(L, 'shop.mail.subject', { product: q.product, site: q.site }), [...test(L, o), t(L, 'shop.mail.text', { product: q.product })], { href: q.link, text: t(L, 'shop.mail.open') }, [t(L, 'shop.mail.private')],
    [...receiptRows(q), [t(L, 'shop.receipt.seller'), q.seller], ...(o.updates_until ? [[t(L, 'shop.receipt.updates'), formatDate(o.updates_until, L)] as [string, string]] : [])], q.answers ? [t(L, 'shop.mail.answer')] : []);
}
/** Without the private link, which is only for the buyer. */
function sellerMessage(q: Facts): Message {
  const { locale: L, order: o } = q;
  return mail(L, t(L, 'shop.mail.sold', { product: q.product, number: o.number }), [...test(L, o), t(L, 'shop.mail.sold.text', { product: q.product, email: o.email })], undefined, [], receiptRows(q), []);
}
