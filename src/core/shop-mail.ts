// The emails about a paid order: to the buyer, with the private link to the download, to the seller, and to the buyer again when there is a new version. A queue like that of the leads (notifier.ts), with the same rules: the rows
// come with the transaction that makes the order paid, a message is taken before it is sent, what can heal is tried again with growing pauses, and a restart loses none. Memory only
// holds which sites have something waiting.
//
// A notice about a new version can be for thousands. Mail services take so many a second and a day, and a Worker sends only so much in one run: so each run of the timer sends a small group, receipts and
// links first, and when the day is used up the notices wait for the next one.
import { isFree, type Quote } from './discounts.js';
import { KzError } from './errors.js';
import { defaultRecipients } from './form-data.js';
import { loadPublished } from './publish.js';
import { LOST_AFTER_MS, RETRY_BACKOFF_MS } from './notifier.js';
import { postalAddress } from './address.js';
import { MAIL_FONTS, redact, type MailMessage } from './notify.js';
import type { Platform } from './platform.js';
import { t } from '../i18n/access.js';
import type { Languages } from '../i18n/index.js';
import { formatDate, pick, systemFonts, textLocale } from '../i18n/index.js';
import { isTest, orderOf, priceText, productOf, type Mode, type OrderRow } from './shop.js';
import { versionOf, type Version } from './shop-files.js';
import { includedUntil, isOpen, orderKey, orderPath } from './shop-link.js';
import { contactOf, withSiteName, type Contact } from './shop-seller.js';
import { notesHtml } from '../render/product.js';
import type { Site } from './site.js';
import { escAttr, escHtml } from './util.js';
import type { Settings } from './schema.js';

/** notice: about a new version, to the buyer. */
export type MailKind = 'buyer' | 'seller' | 'notice';
interface MailRow { id: number; order_id: string; kind: MailKind; created_at: string; due_at: string | null; attempts: number; sent_at: string | null; error: string | null; version: string | null; address: string | null }
/** Who may hear of a version: a paid order, with its address in small letters. */
interface Buyer { id: string; address: string; mode: string; status: string; refund_at: string | null; updates_until: string | null; declined_at: string | null }
/** `next`: how many get an email when the version is released now with notify:true. */
export interface NoticeState { next: number; sent: number; waiting: number; failed: number }
/** How the last email of a kind went. sent with an error: it went out, but not to everybody. */
export interface MailState { status: 'sent' | 'waiting' | 'failed'; sentAt: string | null; attempts: number; nextTryAt: string | null; error: string | null }

const INSERT = 'INSERT INTO shop_mails(order_id, kind, created_at, due_at) VALUES(?,?,?,?)';
const DAY = 24 * 3600_000;
/** How long an email waits for a service that takes no more today, and a notice for one that does not answer. */
const GIVE_UP_MS = 7 * DAY;
/** So many emails in one run of the timer. Resend takes 10 requests a second, and a Worker of the free plan sends 50 in one run, of which the orders that are asked about at PayPal may take 40. */
const GROUP = 8;
/** So many of a day are kept for receipts and links, when the service says how many are left. */
const KEPT = 10;
/** Whether the buyer of an order hears of new versions while the site takes payments in `mode`: that of a test only while it is the same test. */
const counts = (o: Pick<OrderRow, 'mode'>, mode: Mode | undefined): boolean => !isTest(o.mode) || o.mode === mode;
const versionKey = (v: Pick<Version, 'product' | 'label'>) => `${v.product}/${v.label}`;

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

  // ---- notices ----

  /** Whether the buyer of this order wants no emails about new versions. It counts for the address and the product, whichever order it was said in. */
  declined = (site: Site, o: Pick<OrderRow, 'product' | 'email'>): boolean => !!site.db.get('SELECT id FROM orders WHERE product=? AND lower(email)=lower(?) AND declined_at IS NOT NULL LIMIT 1', o.product, o.email);
  decline(site: Site, o: Pick<OrderRow, 'product' | 'email'>, declined: boolean): void {
    site.db.run('UPDATE orders SET declined_at=? WHERE product=? AND lower(email)=lower(?)', declined ? site.iso() : null, o.product, o.email);
  }

  buyersOf = (site: Site, product: string): Buyer[] => site.db.all<Buyer>("SELECT id, lower(email) AS address, mode, status, refund_at, updates_until, declined_at FROM orders WHERE product=? AND kind='new' AND paid_at IS NOT NULL ORDER BY updates_until DESC, number DESC", product);
  private rowsOf = (site: Site, v: Pick<Version, 'product' | 'label'>): MailRow[] => site.db.all<MailRow>('SELECT * FROM shop_mails WHERE version=?', versionKey(v));
  /**
   * The orders whose buyers are written to about a version: paid, with updates that include it, not refunded, and nobody who has declined. One for each address, that with the longest updates. Who was
   * written to before, or is about to be, is not among them. An order of a test counts only while the site is in that mode.
   */
  recipients(site: Site, v: Pick<Version, 'product' | 'label' | 'releasedAt'>, buyers = this.buyersOf(site, v.product), rows = this.rowsOf(site, v)): Buyer[] {
    const at = v.releasedAt ?? site.iso(), mode = this.platform.shop.mode(site), told = rows.filter((r) => r.sent_at || r.due_at);
    const not = new Set([...told.flatMap((r) => [r.order_id, r.address!]), ...buyers.filter((b) => b.declined_at).map((b) => b.address)]), out = new Map<string, Buyer>();
    for (const b of buyers) {
      if (b.status !== 'paid' || b.refund_at || (b.updates_until ?? '') < at || !counts(b, mode) || not.has(b.id) || not.has(b.address) || out.has(b.address)) continue;
      out.set(b.address, b);
    }
    return [...out.values()];
  }
  noticeState(site: Site, v: Version, buyers?: Buyer[]): NoticeState {
    const rows = this.rowsOf(site, v), count = (is: (r: MailRow) => boolean) => rows.filter(is).length;
    return { next: this.recipients(site, v, buyers, rows).length, sent: count((r) => !!r.sent_at), waiting: count((r) => !r.sent_at && !!r.due_at), failed: count((r) => !r.sent_at && !r.due_at) };
  }

  /** Called in the transaction of the release. Who did not get it although it was tried is tried again. The timer sends them. */
  announce(site: Site, v: Version, to: Buyer[]): void {
    const failed = new Map(this.rowsOf(site, v).filter((r) => !r.sent_at && !r.due_at).map((r) => [r.address, r.id])), now = this.at();
    for (const { id, address } of to) {
      const again = failed.get(address);
      if (again !== undefined) site.db.run('UPDATE shop_mails SET order_id=?, created_at=?, due_at=?, attempts=0, error=NULL WHERE id=?', id, now, now, again);
      else site.db.run("INSERT INTO shop_mails(order_id, kind, created_at, due_at, version, address) VALUES(?,'notice',?,?,?,?)", id, now, now, versionKey(v), address);
    }
  }
  /** What still waits about a version does not go out. One that is being sent at this moment is known as sent all the same. */
  hush(site: Site, v: Pick<Version, 'product' | 'label'>): void {
    site.db.run("UPDATE shop_mails SET due_at=NULL, error='The version was withdrawn, or released again without an email, before this one went out.' WHERE version=? AND sent_at IS NULL AND due_at IS NOT NULL", versionKey(v));
  }
  /** Shortly after midnight UTC, when the services begin to count anew. */
  private tomorrow = (): string => new Date((Math.floor(this.platform.now().getTime() / DAY) + 1) * DAY + 5 * 60_000).toISOString();
  /** The service takes no more today, or nearly: what is left of the day is for receipts and links. */
  private hold(site: Site): void {
    const at = this.tomorrow();
    site.db.run("UPDATE shop_mails SET due_at=? WHERE kind='notice' AND due_at IS NOT NULL AND due_at<?", at, at);
  }
  /** Whether a notice that waited is still right: much can have happened since. */
  private stillWanted(site: Site, row: MailRow, o: OrderRow): boolean {
    const [product, label] = row.version!.split('/') as [string, string], v = versionOf(site, product, label);
    return o.status === 'paid' && counts(o, this.platform.shop.mode(site)) && isOpen(o) && v?.status === 'released' && v.releasedAt! <= includedUntil(o) && !o.refund_at && !this.declined(site, o);
  }

  stateOf(site: Site, order: string, kind: MailKind): MailState | null {
    const r = site.db.get<MailRow>('SELECT * FROM shop_mails WHERE order_id=? AND kind=? ORDER BY id DESC LIMIT 1', order, kind);
    return r ? { status: r.sent_at ? 'sent' : r.due_at ? 'waiting' : 'failed', sentAt: r.sent_at, attempts: r.attempts, nextTryAt: r.sent_at ? null : r.due_at, error: r.error } : null;
  }

  /** Send everything that is due, the sites side by side. Called by the timer; on Workers by the alarm of the object. */
  async tick(): Promise<void> {
    const now = this.platform.now();
    // Also those where a command in the shell, another process, has left something while they were closed here.
    for (const site of this.platform.sitesToScan()) this.scan(site);
    await Promise.all([...this.waiting].filter(([, at]) => at <= now.getTime()).map(([slug]) => this.sendDue(slug, now.toISOString())));
  }

  private async sendDue(slug: string, until: string): Promise<void> {
    if (this.sending.has(slug)) return;
    this.sending.add(slug);
    try {
      for (let n = 0; this.platform.instance.hasSite(slug); n++) {
        const site = this.platform.site(slug), row = n < GROUP ? site.db.get<{ id: number }>("SELECT id FROM shop_mails WHERE due_at<=? ORDER BY kind='notice', due_at, id LIMIT 1", until) : undefined;
        // What is left is due, so the next run goes on with it.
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
    const site = this.platform.site(slug), row = site.db.get<MailRow>('SELECT * FROM shop_mails WHERE id=?', id)!, o = orderOf(site, row.order_id)!, notice = row.kind === 'notice', over = Date.parse(row.created_at) + GIVE_UP_MS;
    let secrets: (string | undefined)[] = [];
    const words = (e: unknown) => redact(String((e as Error)?.message ?? e), secrets).slice(0, 500);
    /** Not when it was taken out of the queue meanwhile. */
    const failed = (error: string, next: string | null = null) => {
      this.platform.site(slug).db.run('UPDATE shop_mails SET error=?, due_at=? WHERE id=? AND due_at IS NOT NULL', error, next, id);
      this.platform.log(next ? 'warn' : 'error', 'the email about an order was not sent', { site: slug, order: o.id, to: row.kind, error: error.replace(/[^\s@<>"']+@[^\s@<>"']+/g, '[email]'), ...(next ? { next } : {}) });
      this.scan(this.platform.site(slug));
    };
    if (notice && !this.stillWanted(site, row, o)) {
      site.db.run('DELETE FROM shop_mails WHERE id=?', id);
      return;
    }
    if (notice && this.platform.now().getTime() > over) return failed('Gave up after seven days, in which the email service did not take all of the emails. Release the version again with notify:true to go on.');
    try {
      const key = orderKey(site, holderOf(site, o)), { mailer, from, secret, message, refused } = this.compose(site, o, row.kind, row.version);
      secrets = [secret, key, key.split('.')[2]];
      if (!mailer || !message) return failed(refused!);
      const { missed, left } = await mailer.send({ from, ...message }) ?? {};
      this.platform.site(slug).db.run('UPDATE shop_mails SET sent_at=?, error=?, due_at=NULL WHERE id=?', this.at(), missed ? words(missed) : null, id);
      if (left !== undefined && left <= KEPT) this.hold(this.platform.site(slug));
    } catch (e) {
      const { retryable, full } = (e instanceof KzError ? e.data ?? {} : {}) as { retryable?: boolean; full?: boolean }, delay = RETRY_BACKOFF_MS[row.attempts - 1] ?? (notice ? DAY : undefined);
      const at = retryable === false ? undefined : full ? this.tomorrow() : delay === undefined ? undefined : this.at(delay), next = at && Date.parse(at) <= over ? at : null;
      if (full) this.hold(this.platform.site(slug));
      failed(retryable !== false && !next ? `Gave up after ${row.attempts} attempts: ${words(e)}` : words(e), next);
    }
  }

  /** A try with the practice PayPal is there to see how it goes, so its emails can be read in the log also before there is a mail service. */
  private settingsFor(site: Site, o: Pick<OrderRow, 'mode'>): Settings['notifications'] {
    const set = site.settings().notifications;
    return (set?.provider ?? 'none') === 'none' && o.mode === 'practice' ? { ...set, provider: 'log' } : set;
  }
  /** Whether the email with the private link of this order goes to the server log and to nobody. */
  onlyLogged = (site: Site, o: Pick<OrderRow, 'mode'>): boolean => isTest(o.mode) && this.settingsFor(site, o)?.provider === 'log';

  /** The message and the way it goes, or why there is none. */
  private compose(site: Site, o: OrderRow, kind: MailKind, version: string | null): Partial<ReturnType<Platform['notifier']['mailerFor']>> & { from: string; message?: Omit<MailMessage, 'from'>; refused?: string } {
    const { notifier, shop } = this.platform, settings = site.settings(), cfg = this.settingsFor(site, o);
    const way = notifier.mailerFor(site, cfg, kind === 'notice' ? 'email about a new version to the buyer' : `email about an order to the ${kind}`), toBuyer = kind !== 'seller';
    // The private link of a real order is only for its buyer: not for a log or for what stands behind a webhook.
    const wrong = toBuyer && !isTest(o.mode) ? shop.mailNowhere(site) : undefined;
    if (wrong || !way.mailer) return { from: way.from, refused: wrong ? `${wrong.message} ${wrong.fix}` : way.reason === 'off' ? 'Email is off. An admin sets it up with notifications.set; then send it with orders.resend.' : way.reason };
    const to = toBuyer ? [o.email] : defaultRecipients(site);
    if (!to.length && cfg?.provider !== 'log') return { from: way.from, refused: 'Nobody is named who gets it: an admin does it with notifications.set {to}.' };
    // Before the first publish the page behind the link does not open, and what the draft says about the seller is for no buyer.
    const published = loadPublished(site)?.settings;
    if (toBuyer && !published) return { from: way.from, refused: `The website is not published yet, so the private link in the email would not open. Publish it, then ${kind === 'notice' ? 'release the version again with notify:true' : 'send the email with orders.resend'}.` };
    const origin = toBuyer ? shop.linkOrigin(site, o) : undefined;
    if (toBuyer && !origin) return { from: way.from, refused: 'The website has no address for the link in it: an admin connects its domain with site.domains.add. Then send it with orders.resend.' };
    const live = published ?? settings, L = toBuyer ? o.locale : settings.defaultLocale, contact = contactOf(live), holder = holderOf(site, o);
    // The log of the server is read by others than the seller, and whoever has a code can use it: there it is not named.
    const order = o.code !== null && cfg?.provider === 'log' ? { ...o, code: '…' } : o;
    const facts = { site: live.name, seller: sellerLine(live), product: productName(site, o, L, live as Languages), locale: L, order }, mine = { ...facts, link: origin + orderPath(site, holder), contact, until: holder.updates_until };
    const [product, label] = version?.split('/') ?? [], v = version ? versionOf(site, product!, label!)! : undefined;
    const message = v ? noticeMessage({ ...mine, version: v.label, notes: pick(v.notes, L, live as Languages) }) : toBuyer ? buyerMessage(mine) : sellerMessage(facts), replyTo = !toBuyer ? o.email : contact?.kind === 'email' ? contact.text : undefined;
    return { ...way, message: { to, ...(replyTo ? { replyTo } : {}), ...message } };
  }
}

/** Who sells, as a receipt names them. */
export const sellerLine = ({ name, business: b, defaultLocale }: Pick<Settings, 'name' | 'business' | 'defaultLocale'>): string => [b?.legalName || name, postalAddress(b?.address, defaultLocale), b?.address?.country].filter(Boolean).join(', ');

/** The order with the page and the link: a renewal belongs to the one that it renews. */
export const holderOf = (site: Site, o: OrderRow): OrderRow => (o.renews ? orderOf(site, o.renews) : undefined) ?? o;
/** What was bought, as buyers read it. */
export function productName(site: Site, o: Pick<OrderRow, 'product' | 'kind'>, L: string, langs: Languages): string {
  const p = productOf(site, o.product), name = p ? pick(p.name, L, langs) : o.product;
  return o.kind === 'renewal' ? t(L, 'shop.renewal', { product: name }) : name;
}

interface Facts { site: string; seller: string; product: string; locale: string; order: OrderRow }
interface ToBuyer extends Facts { link: string; contact: Contact | undefined; until: string | null }
type Message = Pick<MailMessage, 'subject' | 'text'> & { html: string };

/** Paragraphs, one of them a button, and the receipt below. `notes`: of a version, as they were typed. `end`: a small link at the end. */
function mail(L: string, subject: string, before: string[], button: { href: string; text: string } | undefined, after: string[], rows: [string, string][], last: string[], { notes = '', end }: { notes?: string; end?: { href: string; text: string } } = {}): Message {
  const p = (s: string) => `<p style="margin:0 0 14px">${escHtml(s)}</p>`;
  return {
    subject: subject.replace(/[\r\n]+/g, ' ').slice(0, 200),
    text: [...before, ...(button ? [button.href] : []), ...after, ...(notes.trim() ? [notes.trim()] : []), rows.map(([label, value]) => t(L, 'email.line', { label, value })).join('\n'), ...last, ...(end ? [t(L, 'email.line', { label: end.text, value: end.href })] : [])].join('\n\n'),
    html: `<!doctype html><html lang="${escAttr(textLocale(L))}"><body style="margin:0;padding:24px;background:#f6f3ec;font:16px/1.5 ${systemFonts(L, MAIL_FONTS)};color:#0b1e2d">`
      + `<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:14px;padding:24px">${before.map(p).join('')}`
      + (button ? `<p style="margin:0 0 14px"><a href="${escAttr(button.href)}" style="display:inline-block;padding:10px 20px;border-radius:6px;background:#0b1e2d;color:#fff;font-weight:600;text-decoration:none">${escHtml(button.text)}</a></p>` : '')
      + `${after.map(p).join('')}${notesHtml(notes)}<table style="margin:0 0 14px;border-collapse:collapse">${rows.map(([label, value]) => `<tr><td style="padding:4px 16px 4px 0;color:#5d6b77;vertical-align:top">${escHtml(label)}</td><td style="padding:4px 0">${escHtml(value)}</td></tr>`).join('')}</table>`
      + `${last.map(p).join('')}${end ? `<p style="margin:0;font-size:13px"><a href="${escAttr(end.href)}" style="color:#5d6b77">${escHtml(end.text)}</a></p>` : ''}</div></body></html>`,
  };
}
const test = (L: string, o: OrderRow): string[] => (isTest(o.mode) ? [t(L, 'shop.test')] : []);
/** Whom a buyer asks: the address that the answer to this email goes to as well, or a number to call. */
const question = ({ locale: L, contact: c }: Pick<ToBuyer, 'locale' | 'contact'>): string[] => (!c ? [] : [c.kind === 'email' ? t(L, 'shop.mail.answer', { email: c.text }) : t(L, 'shop.mail.call', { phone: c.text })]);
/** The price before a discount code and what the code takes off it, as the checkout and the receipt name them. */
export const discountRows = (L: string, { before, discount, currency, code }: Pick<Quote, 'before' | 'discount' | 'currency' | 'code'>): [string, string][] =>
  (code === null ? [] : [[t(L, 'shop.receipt.before'), priceText(before, currency, L)], [t(L, 'shop.receipt.discount', { code }), priceText(0 - discount, currency, L)]]);
/** What stands on the receipt, on the page and in both emails. */
export const receiptRows = ({ product, locale: L, order: o }: Pick<Facts, 'product' | 'locale' | 'order'>): [string, string][] => [
  [t(L, 'shop.receipt.number'), String(o.number)], [t(L, 'shop.receipt.date'), formatDate(o.paid_at ?? o.created_at, L)], [t(L, 'shop.receipt.product'), product],
  ...discountRows(L, { before: o.amount + o.discount, discount: o.discount, currency: o.currency, code: o.code }), [t(L, o.code === null ? 'shop.receipt.amount' : 'shop.receipt.paid'), priceText(o.amount, o.currency, L)],
  ...(o.refunded_at ? [[t(L, 'shop.receipt.refunded'), formatDate(o.refunded_at, L)] as [string, string]] : []),
];

/**
 * What was agreed at the purchase and stands under a receipt: that there are no refunds. The email to the buyer always has it, whatever the switch says now. The page of the order says it once, so under
 * a receipt only where it does not stand already (orderPage in http/shop.ts). A page without a receipt, like that of a payment that PayPal holds back, has it below its text (result there).
 */
export const receiptTerms = (L: string, o: Pick<OrderRow, 'no_refunds'>): string[] => (o.no_refunds ? [t(L, 'shop.final')] : []);

/** The link comes first: the provider "log" writes only the beginning of a message. */
function buyerMessage(q: ToBuyer): Message {
  const { locale: L, order: o } = q, until = q.until && formatDate(q.until, L), text = o.kind === 'renewal' && until ? t(L, 'shop.mail.renewed', { date: until }) : t(L, isFree(o) ? 'shop.mail.free' : 'shop.mail.text', { product: q.product });
  return mail(L, withSiteName(o.kind === 'renewal' ? q.product : t(L, 'shop.mail.subject', { product: q.product }), q.site), [...test(L, o), text], { href: q.link, text: t(L, 'shop.mail.open') }, [t(L, 'shop.mail.private')],
    [...receiptRows(q), [t(L, 'shop.receipt.seller'), q.seller], ...(until ? [[t(L, 'shop.receipt.updates'), until] as [string, string]] : [])], [...receiptTerms(L, o), ...question(q)]);
}
/** A new version, with its notes. The link at the end leads to a page with a button: mail scanners open every link, and that alone changes nothing. */
function noticeMessage(q: ToBuyer & { version: string; notes: string }): Message {
  const { locale: L, order: o, product, version } = q;
  return mail(L, withSiteName(t(L, 'shop.notice.subject', { product, version }), q.site), [...test(L, o), t(L, 'shop.notice.text', { product, version })], { href: q.link, text: t(L, 'shop.mail.open') }, [t(L, 'shop.mail.private')],
    [[t(L, 'shop.receipt.number'), String(o.number)], [t(L, 'shop.receipt.updates'), formatDate(q.until!, L)]], question(q), { notes: q.notes, end: { href: `${q.link}/emails`, text: t(L, 'shop.notices.stop') } });
}
/** Without the private link, which is only for the buyer. */
function sellerMessage(q: Facts): Message {
  const { locale: L, order: o } = q;
  return mail(L, t(L, 'shop.mail.sold', { product: q.product, number: o.number }), [...test(L, o), t(L, isFree(o) ? 'shop.mail.sold.free' : 'shop.mail.sold.text', { product: q.product, email: o.email })], undefined, [], receiptRows(q), []);
}
