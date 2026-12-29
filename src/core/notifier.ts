// Lead notification queue (server side). A stored lead is handed to the Runner port; delivery never blocks or fails the
// submission. Failures that can heal (network, 429, 5xx) retry with backoff; the lead row records notified_at,
// notify_error (secrets redacted), attempts and the next try, and the site keeps the last result for the admin. A lead is waiting from the moment it is stored until an outcome
// is recorded, so a restart loses none. The rows are the queue: every run of the timer reads what is due from the database,
// and memory only holds which sites have something waiting.
import { KzError } from './errors.js';
import { ONLY_VERIFIED, leadEmail, autoReplyEmail, redact, resendMailer, webhookMailer, type Mailer, type MailMessage } from './notify.js';
import { defaultRecipients, liveForm, placedForms, recipientsFor } from './form-data.js';
import type { FormDef } from './forms.js';
import type { Fetcher } from './ports.js';
import type { Platform } from './platform.js';
import type { Site } from './site.js';
import type { NotificationSettings } from './schema.js';
import type { LeadRow } from './leads.js';
import { mappedDomains, trustedOrigin } from './origin.js';

/** Delay before attempt n+1 after attempt n failed (ms). Attempts beyond the list give up. */
export const RETRY_BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000, 6 * 3600_000];
/** A delivery that starts now and has no outcome after this time was cut off: it is tried again. Longer than a send can take (ms). */
export const LOST_AFTER_MS = 60_000;
export const NOTIFY_SECRET = 'notifications';

/** Statuses that never have a body: Response refuses to be made with one, even an empty one. */
const NO_BODY = [204, 205, 304];

/** fetch() over the SSRF-guarded Fetcher port (webhook URLs are admin input; never let them reach private hosts). */
export function fetchViaPort(fetcher: Fetcher): typeof fetch {
  const f = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => { headers[k] = v; });
    const r = await fetcher.safeFetch(url, { method: (init?.method ?? 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET', headers, body: typeof init?.body === 'string' ? init.body : undefined, timeoutMs: 15_000, maxBytes: 256 * 1024, maxRedirects: 0, field: 'notifications' });
    return new Response(NO_BODY.includes(r.status) ? null : (r.body as unknown as BodyInit), { status: r.status, headers: r.headers });
  };
  return f as typeof fetch;
}

/** How the last mail of a site went, a test or the mail about a lead. */
export interface LastMail { at: string; kind: 'test' | 'lead'; ok: boolean; to: string[]; error: string | null; fix: string | null }
/**
 * Why no mail goes out, for somebody who cannot repair it: what kind of failure, without an address and without what the provider wrote.
 * The admin has its own words for each.
 */
const PROBLEMS = {
  setup: 'Email is not set up completely, so none can go out. Somebody with an admin key can finish it.',
  refused: 'The email service did not take the last message: its key, the sender or an address is not right. Somebody with an admin key can repair it.',
  unreachable: 'The email service did not answer the last time. What waits is sent again by itself; if this goes on, somebody with an admin key should look at it.',
  partly: 'The last message did not reach everybody it was for. Somebody with an admin key sees who is missing and can repair it.',
  no_recipients: 'The last request had nobody to go to. Somebody with an admin key can say who gets them.',
  unknown: 'The last message did not go out. Somebody with an admin key sees why and can repair it.',
};
export type MailProblem = keyof typeof PROBLEMS;
/** As it is stored; `why` is missing after a failure in a release before 1.0.4. */
type StoredMail = LastMail & { why?: MailProblem };
const whyFailed = (e: unknown): MailProblem => (!(e instanceof KzError) ? 'unknown' : (e.data as { refused?: boolean } | undefined)?.refused ? 'refused' : 'unreachable');
/** Site meta: LastMail as JSON; "" = none since the settings were changed. */
const LAST_MAIL = 'notify.last';
/**
 * Site meta: whether email through Cloudflare reaches every address, or only those that are verified in the account, as on the Workers Free plan. A Worker cannot ask which plan it is on
 * (https://developers.cloudflare.com/email-service/platform/limits/). "yes": an admin has said so. "refused": since then Cloudflare has refused an address that is not verified. Else nobody has said it.
 */
const ANY_RECIPIENT = 'notify.any';

/** Why nobody hears of the leads of a form: notifications are off, only write to the server log, cannot send, or have no recipient. */
export type Unheard = 'off' | 'log' | 'cannot_send' | 'no_recipients';

export type DeliveryResult = 'sent' | 'off' | 'retry' | 'failed' | 'missing';

export class Notifier {
  /** Overrides outbound HTTP for notifications (tests, custom transports). Default: the Fetcher port. */
  fetchImpl?: typeof fetch;
  /** The earliest due time of each site with waiting leads (ms): says when a site that was closed meanwhile must be opened again. */
  private readonly waiting = new Map<string, number>();
  /** Sites whose due leads are being sent now. */
  private readonly sending = new Set<string>();

  constructor(private readonly platform: Platform) {
    platform.ports.runner.every('notify-retry', 15_000, () => this.tick());
  }

  private fetch(): typeof fetch {
    return this.fetchImpl ?? fetchViaPort(this.platform.ports.fetcher);
  }

  /** Mailer for a site's settings, or a reason why there is none. `what`: how the provider "log" calls the message. */
  mailerFor(site: Site, cfg = site.settings().notifications, what = 'lead notification'): { mailer: Mailer | null; from: string; secret?: string; reason?: string } {
    const provider = cfg?.provider ?? 'none';
    const secret = site.secret(NOTIFY_SECRET);
    const from = cfg?.from || `${site.settings().name.replace(/[<>"\r\n]/g, '')} <noreply@keelzen.local>`;
    if (provider === 'none') return { mailer: null, from, reason: 'off' };
    if (provider === 'log') {
      return { from, mailer: { send: async (m: MailMessage) => { this.platform.log('info', `${what} (log provider)`, { site: site.slug, to: m.to.join(', ') || '(no recipients)', subject: m.subject, text: m.text.slice(0, 2000) }); } } };
    }
    if (provider === 'cloudflare') {
      const host = this.platform.ports.email;
      return host ? { mailer: this.watched(site.slug, host.mailer), from } : { mailer: null, from, reason: 'Provider "cloudflare" works only where Keelzen runs on Cloudflare Workers; choose another with notifications.set.' };
    }
    if (!secret) return { mailer: null, from, reason: `Provider "${provider}" has no secret; set it with notifications.set {secret}.` };
    if (provider === 'resend') return { mailer: resendMailer(secret, this.fetch()), from, secret };
    return { mailer: webhookMailer(secret, this.fetch()), from, secret };
  }

  /** Every email through Cloudflare goes this way, whatever it is about: a refusal of an address that is not verified outweighs what an admin has said about the account. */
  private watched(slug: string, mailer: Mailer): Mailer {
    const heard = (said: string | undefined) => {
      const site = this.platform.site(slug);
      if (said && ONLY_VERIFIED.test(said) && site.meta(ANY_RECIPIENT) === 'yes') site.setMeta(ANY_RECIPIENT, 'refused');
    };
    return { send: async (m) => {
      try {
        const r = await mailer.send(m);
        heard(r?.missed);
        return r;
      } catch (e) {
        heard(String((e as Error)?.message ?? e));
        throw e;
      }
    } };
  }
  /** Whether email reaches an address that nobody has verified; null: the provider has no such limit. */
  anyRecipient(site: Site): boolean | null {
    return site.settings().notifications?.provider === 'cloudflare' ? site.meta(ANY_RECIPIENT) === 'yes' : null;
  }
  sayAnyRecipient(site: Site, yes: boolean): void {
    if (yes || site.meta(ANY_RECIPIENT)) site.setMeta(ANY_RECIPIENT, yes ? 'yes' : '');
  }
  /** Why only verified addresses can be counted on; undefined: every address can. */
  onlyVerified(site: Site): string | undefined {
    if (this.anyRecipient(site) !== false) return undefined;
    return site.meta(ANY_RECIPIENT) === 'refused' ? 'Email goes out through Cloudflare, which has refused an address because it is not verified in the account. So other buyers would not get the link to their download.'
      : 'Email goes out through Cloudflare. On the Workers Free plan that reaches only addresses that are verified in the account, so buyers would not get the link to their download, and nobody has said that the account has the Workers Paid plan.';
  }

  /** What stands in the way of every mail of this site; undefined: nothing that is known before one is sent. */
  obstacle(site: Site): string | undefined {
    return site.settings().notifications?.provider === 'cloudflare' && this.platform.ports.email?.todo || this.mailerFor(site).reason;
  }

  /** The forms on the site whose leads nobody hears of, and why. */
  unheard(site: Site): { form: string; why: Unheard }[] {
    const provider = site.settings().notifications?.provider ?? 'none';
    const all: Unheard | undefined = provider === 'none' ? 'off' : provider === 'log' ? 'log' : this.obstacle(site) ? 'cannot_send' : undefined;
    return placedForms(site).flatMap((def) => {
      const why = all ?? (recipientsFor(def, site).length ? undefined : 'no_recipients');
      return why ? [{ form: def.id, why }] : [];
    });
  }

  private stored(site: Site): StoredMail | null {
    return JSON.parse(site.meta(LAST_MAIL) || 'null') as StoredMail | null;
  }
  lastMail(site: Site): LastMail | null {
    const { why: _, ...last } = this.stored(site) ?? {};
    return 'at' in last ? (last as LastMail) : null;
  }
  /** What keeps mail from going out, while it is on: a sentence that everybody may read. */
  problem(site: Site): { why: MailProblem; text: string } | null {
    if (['none', 'log'].includes(site.settings().notifications?.provider ?? 'none')) return null;
    const last = this.stored(site);
    const why = this.obstacle(site) ? 'setup' : last && !last.ok ? last.why ?? 'unknown' : undefined;
    return why ? { why, text: PROBLEMS[why] ?? PROBLEMS.unknown } : null;
  }

  /** The settings changed: how a mail went before says nothing about them. */
  forgetLastMail(site: Site): void {
    if (site.meta(LAST_MAIL)) site.setMeta(LAST_MAIL, '');
  }

  private remember(site: Site, kind: LastMail['kind'], to: string[], error?: { message: string; fix?: string; why?: MailProblem }): void {
    site.setMeta(LAST_MAIL, JSON.stringify({ at: site.iso(), kind, ok: !error, to, error: error?.message ?? null, fix: error?.fix ?? null, ...(error?.why ? { why: error.why } : {}) } satisfies StoredMail));
  }

  /** notify_next_at of a lead whose delivery starts now: the queue takes it up at this time if nothing was recorded until then. */
  lostAt(): string {
    return new Date(this.platform.now().getTime() + LOST_AFTER_MS).toISOString();
  }

  /** Queue delivery of a stored lead (runs outside the request). */
  enqueue(slug: string, id: string): void {
    this.platform.ports.runner.defer(`notify:${id}`, async () => { await this.deliver(slug, id); });
  }

  /** Send everything that is due, the sites side by side. Called by the runner timer; tests call it directly with an injected clock. */
  async tick(): Promise<void> {
    const now = this.platform.now();
    // Read again each time: a command of the CLI, another process, can leave a retry behind too.
    for (const site of this.platform.sitesToScan()) this.scan(site);
    const due = [...this.waiting].filter(([, at]) => at <= now.getTime()).map(([slug]) => slug);
    await Promise.all(due.map((slug) => this.sendDue(slug, now.toISOString())));
  }

  /** Send the leads of a site that were due at `until`, one after the other. The timer does not start it twice when it takes long. */
  private async sendDue(slug: string, until: string): Promise<void> {
    if (this.sending.has(slug)) return;
    this.sending.add(slug);
    try {
      while (this.platform.instance.hasSite(slug)) {
        const site = this.platform.site(slug);
        const lead = site.db.get<{ id: string }>('SELECT id FROM leads WHERE notified_at IS NULL AND notify_next_at<=? ORDER BY notify_next_at LIMIT 1', until);
        if (!lead) return this.scan(site);
        // Taken before it is sent: it waits like a new lead, so another process on the same data does not send it too.
        const taken = site.db.run('UPDATE leads SET notify_next_at=? WHERE id=? AND notified_at IS NULL AND notify_next_at<=?', this.lostAt(), lead.id, until).changes;
        if (taken) await this.deliver(slug, lead.id);
      }
      this.waiting.delete(slug);
    } catch (e) {
      this.platform.log('error', 'waiting leads not sent, trying again soon', { site: slug, error: String((e as Error)?.message ?? e) });
    } finally {
      this.sending.delete(slug);
    }
  }

  /** Note when the next waiting lead of a site is due (when the site opens, and with every run of the timer). */
  scan(site: Site): void {
    try {
      const next = site.db.get<{ at: string | null }>('SELECT MIN(notify_next_at) AS at FROM leads WHERE notified_at IS NULL AND notify_next_at IS NOT NULL')?.at;
      if (next) this.waiting.set(site.slug, Date.parse(next) || 0);
      else this.waiting.delete(site.slug);
    } catch { /* older schema during migration: nothing to scan */ }
  }

  /** Open every site once after a start of the server, so that waiting leads go out without a visitor who opens it. */
  resume(): void {
    this.platform.serving = true;
    for (const { slug } of this.platform.instance.sites()) {
      try { this.platform.site(slug); } catch (e) { this.platform.log('error', 'site does not open', { site: slug, error: String((e as Error)?.message ?? e) }); }
    }
  }

  /** Leads that wait for a delivery, in the sites known to have some. */
  pendingCount(): number {
    let n = 0;
    for (const slug of [...this.waiting.keys()]) n += this.platform.site(slug).db.get<{ n: number }>('SELECT COUNT(*) AS n FROM leads WHERE notified_at IS NULL AND notify_next_at IS NOT NULL')!.n;
    return n;
  }

  /** Try to deliver one lead now; records the outcome on the lead row, also when something else than the provider fails. */
  async deliver(slug: string, id: string): Promise<DeliveryResult> {
    try {
      return await this.attempt(slug, id);
    } catch (e) {
      const msg = String((e as Error)?.message ?? e).slice(0, 500);
      this.platform.log('error', 'lead notification failed', { site: slug, lead: id, error: msg });
      const site = this.platform.site(slug);
      site.db.run('UPDATE leads SET notify_error=?, notify_next_at=NULL WHERE id=? AND notified_at IS NULL', msg, id);
      this.remember(site, 'lead', [], { message: msg });
      return 'failed';
    }
  }

  private async attempt(slug: string, id: string): Promise<DeliveryResult> {
    let site: Site;
    try { site = this.platform.site(slug); } catch { return 'missing'; }
    const row = site.db.get<LeadRow>('SELECT * FROM leads WHERE id=?', id);
    if (!row || row.notified_at) return row ? 'sent' : 'missing';
    const settings = site.settings();
    const { mailer, from, secret, reason } = this.mailerFor(site, settings.notifications);
    const attempts = (row.notify_attempts ?? 0) + 1;
    const record = (patch: { notified_at?: string | null; notify_error?: string | null; notify_next_at?: string | null }, count = true) => {
      // The site may have been closed and opened again while the message was sent.
      this.platform.site(slug).db.run('UPDATE leads SET notified_at=?, notify_error=?, notify_next_at=?, notify_attempts=? WHERE id=?',
        patch.notified_at ?? null, patch.notify_error ?? null, patch.notify_next_at ?? null, count ? attempts : row.notify_attempts ?? 0, id);
    };
    if (reason === 'off') {
      // Nothing to wait for any more: a due time left behind would wake the retry timer for ever.
      if (row.notify_next_at) record({ notify_error: row.notify_error }, false);
      return 'off';
    }
    const def = liveForm(site, row.form_id, { draft: true }) ?? ({ id: row.form_id, fields: [] } as FormDef);
    const to = recipientsFor(def, site);
    const result = (error?: { message: string; fix?: string; why: MailProblem }) => this.remember(this.platform.site(slug), 'lead', to, error);
    const refuse = (message: string, why: MailProblem): DeliveryResult => {
      record({ notify_error: message }, false);
      result({ message, why });
      return 'failed';
    };
    if (!mailer) return refuse(reason ?? 'Notifications are not configured.', 'setup');
    // The log provider writes the would-be message to the server log, so it needs nobody to send to.
    if (!to.length && settings.notifications?.provider !== 'log') return refuse('No recipients: set them with an admin token, notifications.set {to}, or notify.to on the form.', 'no_recipients');
    const lead = { fields: JSON.parse(row.fields) as Record<string, string | string[]>, locale: row.locale, page: row.page, createdAt: row.created_at };
    const siteInfo = { name: settings.name, defaultLocale: settings.defaultLocale, locales: settings.locales, timezone: settings.timezone, origin: this.originOf(slug) };
    const mail = leadEmail(def, lead, siteInfo);
    const replyField = def.notify?.replyToField ?? def.fields.find((f) => f.type === 'email')?.name;
    const replyTo = replyField && typeof lead.fields[replyField] === 'string' ? (lead.fields[replyField] as string) : undefined;
    let missed: string | undefined;
    try {
      missed = (await mailer.send({ to, from, ...(replyTo ? { replyTo } : {}), ...mail }))?.missed?.slice(0, 500);
    } catch (e) {
      const msg = redact(String((e as Error)?.message ?? e), [secret]).slice(0, 500);
      result({ message: msg, fix: (e as KzError).fix, why: whyFailed(e) });
      const retryable = !(e instanceof KzError) || (e.data as { retryable?: boolean } | undefined)?.retryable !== false;
      const delay = RETRY_BACKOFF_MS[attempts - 1];
      if (retryable && delay !== undefined) {
        const next = new Date(this.platform.now().getTime() + delay).toISOString();
        record({ notify_error: msg, notify_next_at: next });
        this.scan(this.platform.site(slug));
        return 'retry';
      }
      record({ notify_error: retryable ? `Gave up after ${attempts} attempts: ${msg}` : msg });
      return 'failed';
    }
    // Sent with an error: it went out, but not to everybody.
    record({ notified_at: site.iso(), notify_error: missed });
    result(missed ? { message: missed, why: 'partly' } : undefined);
    const reply = autoReplyEmail(def, lead, siteInfo);
    if (reply) {
      try {
        await mailer.send({ to: [reply.to], from, ...(settings.notifications?.to?.[0] ? { replyTo: settings.notifications.to[0] } : {}), subject: reply.subject, text: reply.text, html: reply.html });
      } catch (e) {
        this.platform.log('warn', 'auto-reply failed', { site: slug, lead: id, error: redact(String((e as Error)?.message ?? e), [secret]).slice(0, 300) });
      }
    }
    return 'sent';
  }

  /**
   * Send a lead's notification again now (leads.renotify). Clears the queued retry and the attempt count first, so a
   * retryable failure starts a fresh backoff series; like a new lead it waits until an outcome is recorded. A lead already
   * notified is only sent again with `force`.
   */
  async redeliver(site: Site, id: string, opts: { force?: boolean } = {}): Promise<{ id: string; result: DeliveryResult | 'skipped'; error: string | null; attempts: number }> {
    const row = site.db.get<LeadRow>('SELECT * FROM leads WHERE id=?', id);
    if (!row) return { id, result: 'missing', error: null, attempts: 0 };
    if (row.notified_at && !opts.force) return { id, result: 'skipped', error: null, attempts: row.notify_attempts ?? 0 };
    site.db.run('UPDATE leads SET notified_at=NULL, notify_next_at=?, notify_attempts=0 WHERE id=?', this.lostAt(), id);
    const result = await this.deliver(site.slug, id);
    if (result === 'off' && row.notified_at) site.db.run('UPDATE leads SET notified_at=? WHERE id=?', row.notified_at, id);
    const after = site.db.get<LeadRow>('SELECT notify_error, notify_attempts FROM leads WHERE id=?', id);
    return { id, result, error: result === 'sent' ? null : after?.notify_error ?? null, attempts: after?.notify_attempts ?? 0 };
  }

  /** Send a sample notification now (notifications.test). `missed`: who did not get it although others did. Throws KzError notify_failed with the secret redacted. */
  async sendTest(site: Site, opts: { to?: string[]; cfg?: NotificationSettings } = {}): Promise<{ to: string[]; subject: string; provider: string; missed?: string }> {
    const settings = site.settings();
    const cfg = opts.cfg ?? settings.notifications;
    const { mailer, from, secret, reason } = this.mailerFor(site, cfg);
    if (!mailer) throw new KzError('notify_off', reason === 'off' ? 'Notifications are off (provider "none").' : reason!, 'Turn them on with notifications.set {provider, from, secret}.');
    const def: FormDef = { id: 'test', kind: 'booking', fields: [
      { name: 'name', type: 'text', label: 'Name' }, { name: 'phone', type: 'tel', label: 'Phone' }, { name: 'message', type: 'textarea', label: 'Message' },
    ] };
    const to = opts.to?.length ? opts.to : defaultRecipients(site);
    if (!to.length && cfg?.provider !== 'log') throw new KzError('notify_no_recipients', 'No recipients to send the test to.', 'Pass "to", or set it with notifications.set {to}.', 'to');
    const mail = leadEmail(def, { fields: { name: 'Test Visitor', phone: '+1 555 0100', message: 'This is a test notification from Keelzen.' }, locale: settings.defaultLocale, page: '/', createdAt: site.iso() },
      { name: settings.name, defaultLocale: settings.defaultLocale, locales: settings.locales, timezone: settings.timezone, origin: this.originOf(site.slug) });
    const subject = `[Test] ${mail.subject}`;
    let missed: string | undefined;
    try {
      missed = (await mailer.send({ to, from, subject, text: mail.text, html: mail.html }))?.missed;
    } catch (e) {
      const err = e instanceof KzError ? e : new KzError('notify_failed', String((e as Error)?.message ?? e), 'Check the notification settings.');
      const shown = new KzError(err.code, redact(err.message, [secret]), err.fix, undefined, err.data);
      this.remember(site, 'test', to, { message: shown.message, fix: shown.fix, why: whyFailed(e) });
      throw shown;
    }
    this.remember(site, 'test', to, missed ? { message: missed, why: 'partly' } : undefined);
    return { to, subject, provider: cfg?.provider ?? 'none', ...(missed ? { missed } : {}) };
  }

  private originOf(slug: string): string | undefined {
    let settings;
    try { settings = this.platform.site(slug).settings(); } catch { settings = undefined; }
    return trustedOrigin(mappedDomains(this.platform, slug), settings);
  }
}
