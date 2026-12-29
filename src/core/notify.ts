// Notifications for form submissions: mail transports (Resend HTTP API, JSON webhook) and the lead email itself.
// Portable: only fetch, Intl and the i18n tables, so the Node server and a Worker send the same messages.
import { KzError } from './errors.js';
import { escHtml } from './util.js';
import { dayAndTime, formatTime, languageName, listSign, pick, systemFonts, t, type Languages } from '../i18n/index.js';
import { EMAIL_RE, optionLabel, pageSent, type FormDef, type FormField } from './forms.js';

export interface MailMessage { to: string[]; from: string; replyTo?: string; subject: string; text: string; html?: string }
export interface Mailer {
  /**
   * `missed`: the message went out, but not to everybody; it names who is left out and why. Throws when nobody got it.
   * `left`: how many more the service takes today, when it says so.
   */
  send(msg: MailMessage): Promise<{ missed?: string; left?: number } | void>;
}

const TIMEOUT_MS = 15_000;
/** The names that Resend (https://resend.com/docs/api-reference/errors) and Cloudflare have for a day or a month that is used up. */
const FULL = /daily_quota_exceeded|monthly_quota_exceeded|E_DAILY_LIMIT_EXCEEDED/;
/** The names that Cloudflare has for an address that it does not write to because nobody has verified it in the account: https://developers.cloudflare.com/email-service/api/send-emails/workers-api/#error-codes. */
export const ONLY_VERIFIED = /E_RECIPIENT_(?:PLAN_RESTRICTED|NOT_ALLOWED)/;
/** What the free plan of Resend sends a day (UTC): https://resend.com/docs/knowledge-base/account-quotas-and-limits. Only there an answer counts them. */
const RESEND_FREE = 100, RESEND_COUNT = 'x-resend-daily-quota';
/** The fonts of an email, behind those that the language needs (systemFonts). */
export const MAIL_FONTS = '-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif';

/**
 * A failed send. `data.retryable`: trying again later can help (network error, 429, 5xx, or somebody repairs it at the provider);
 * `data.refused`: the provider did answer, and it will say no until somebody changes something, which `fix` names when it is known;
 * `data.full`: it takes no more today.
 */
export function sendError(provider: string, status: number | null, detail: string, canRetry?: boolean, fix?: string): KzError {
  const retryable = canRetry ?? (status === null || status === 429 || status >= 500);
  return new KzError('notify_failed', `${provider} did not accept the message${status ? ` (HTTP ${status})` : ''}: ${detail.slice(0, 300)}`,
    fix ?? (retryable ? 'Try again in a while; a lead that waits is sent again automatically. Check the status of the provider if it keeps failing.' : 'Check the notification settings (notifications.set) and the provider account.'), undefined, { status, retryable, refused: !retryable || fix !== undefined, full: FULL.test(detail) });
}

async function post(provider: string, fetchImpl: typeof fetch, url: string, headers: Record<string, string>, body: unknown): Promise<Response> {
  let res: Response;
  try {
    const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(TIMEOUT_MS) : undefined;
    res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), ...(signal ? { signal } : {}) });
  } catch (e) {
    // A URL the SSRF guard refuses will never work; network errors and timeouts may.
    const permanent = e instanceof KzError && (e.code === 'url_forbidden' || e.code === 'too_large');
    throw sendError(provider, null, String((e as Error)?.message ?? e), permanent ? false : undefined);
  }
  if (!res.ok) throw sendError(provider, res.status, await res.text().catch(() => ''));
  return res;
}

/** Resend (https://resend.com) transactional email API. */
export function resendMailer(apiKey: string, fetchImpl: typeof fetch = (...a) => globalThis.fetch(...a)): Mailer {
  return {
    send: async (m) => {
      const { headers } = await post('Resend', fetchImpl, 'https://api.resend.com/emails', { authorization: `Bearer ${apiKey}` }, {
        from: m.from, to: m.to, subject: m.subject, text: m.text, ...(m.html ? { html: m.html } : {}), ...(m.replyTo ? { reply_to: m.replyTo } : {}),
      }), used = headers.get(RESEND_COUNT);
      return used && /^\d+$/.test(used) ? { left: Math.max(0, RESEND_FREE - Number(used)) } : undefined;
    },
  };
}

/** POST the message as JSON to a URL (bridges to Telegram, Slack, Zapier, n8n…). */
export function webhookMailer(url: string, fetchImpl: typeof fetch = (...a) => globalThis.fetch(...a)): Mailer {
  return { send: async (m) => { await post('Webhook', fetchImpl, url, {}, m); } };
}

// ---------- message content ----------

export interface LeadForEmail { fields: Record<string, string | string[]>; locale: string; page: string | null; createdAt: string }
export interface SiteForEmail extends Languages { name: string; timezone: string; origin?: string }

function longDate(date: string, locale: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  try {
    return new Intl.DateTimeFormat(locale, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)));
  } catch {
    return date;
  }
}

function moment(iso: string, locale: string, tz: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: tz }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/** A stored value as people read it: option labels, long dates, local clock times. */
export function displayValue(f: FormField, value: string | string[], locale: string, site: Languages): string {
  if (Array.isArray(value)) return value.map((v) => optionLabel(f, v, locale, site)).join(listSign(locale));
  switch (f.type) {
    case 'select': case 'radio': return optionLabel(f, value, locale, site);
    case 'checkbox': return f.options?.length ? optionLabel(f, value, locale, site) : t(locale, 'email.yes');
    case 'date': return longDate(value, locale);
    case 'time': return /^\d{2}:\d{2}$/.test(value) ? formatTime(value, locale) : value;
    case 'datetime': {
      const [d, tm] = value.split('T');
      return tm ? dayAndTime(longDate(d!, locale), formatTime(tm, locale), locale) : value;
    }
    default: return value;
  }
}

/** Replace {site}, {form} and {<field name>} in a template. */
function fill(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{([a-z][a-z0-9_]*)\}/g, (m, k) => (vars[k] !== undefined ? vars[k]! : m));
}

/** Labelled rows of a lead in `locale`, in form order (fields the form no longer has come last). */
export function leadRows(def: FormDef, fields: Record<string, string | string[]>, locale: string, site: Languages): { name: string; label: string; value: string }[] {
  const rows: { name: string; label: string; value: string }[] = [];
  for (const f of def.fields) {
    const v = fields[f.name];
    if (v === undefined || v === '' || (Array.isArray(v) && !v.length) || f.type === 'hidden') continue;
    rows.push({ name: f.name, label: pick(f.label, locale, site) || f.name, value: displayValue(f, v, locale, site) });
  }
  for (const [k, v] of Object.entries(fields)) if (!def.fields.some((f) => f.name === k)) rows.push({ name: k, label: k, value: Array.isArray(v) ? v.join(listSign(locale)) : v });
  return rows;
}

function vars(def: FormDef, lead: LeadForEmail, site: SiteForEmail, L: string): Record<string, string> {
  const v: Record<string, string> = { site: site.name, form: def.id };
  for (const f of def.fields) {
    const x = lead.fields[f.name];
    if (x !== undefined) v[f.name] = displayValue(f, x, L, site);
  }
  return v;
}

/** The person's name for subjects: field "name" (or first_name + last_name), else the first text field. */
function personName(def: FormDef, fields: Record<string, string | string[]>): string {
  const s = (k: string) => (typeof fields[k] === 'string' ? (fields[k] as string) : '');
  if (s('name')) return s('name');
  const full = [s('first_name'), s('last_name')].filter(Boolean).join(' ');
  if (full) return full;
  const f = def.fields.find((x) => x.type === 'text' && s(x.name));
  return f ? s(f.name) : '';
}

/** Labels and values, a line for each: a language writes its colon in its own way. */
const lines = (rows: { label: string; value: string }[], locale: string) => rows.map(({ label, value }) => t(locale, 'email.line', { label, value }));

/** Email to the business about a new lead, written in the site's default locale. */
export function leadEmail(def: FormDef, lead: LeadForEmail, site: SiteForEmail): { subject: string; text: string; html: string } {
  const L = site.defaultLocale;
  const kind = def.kind ?? 'contact';
  const name = personName(def, lead.fields);
  const custom = def.notify?.subject ? pick(def.notify.subject, L, site) : '';
  const subject = (custom ? fill(custom, vars(def, lead, site, L)) : t(L, `email.${name ? 'new_from' : 'new'}.${kind}`, { site: site.name, name })).replace(/[\r\n]+/g, ' ').slice(0, 200);
  const rows = leadRows(def, lead.fields, L, site);
  const page = pageSent(lead.page); // a lead that was stored before 1.0.3 may still have a line break there
  const pageUrl = page ? (site.origin ? site.origin.replace(/\/$/, '') + page : page) : '';
  const meta = [
    { label: t(L, 'email.received'), value: moment(lead.createdAt, L, site.timezone) },
    { label: t(L, 'email.language'), value: languageName(lead.locale, L) },
    ...(pageUrl ? [{ label: t(L, 'email.page'), value: pageUrl }] : []),
  ];
  const heading = t(L, `email.new.${kind}`, { site: site.name });
  const text = [heading, '', ...lines(rows, L), '', '—', ...lines(meta, L), '', t(L, 'email.footer')].join('\n');
  const tr = (r: { label: string; value: string }, muted = false) =>
    `<tr><th align="left" valign="top" style="padding:6px 16px 6px 0;color:${muted ? '#6b6258' : '#14100b'};font-weight:600;white-space:nowrap">${escHtml(r.label)}</th><td style="padding:6px 0;color:${muted ? '#6b6258' : '#14100b'};white-space:pre-wrap">${escHtml(r.value)}</td></tr>`;
  const html = `<!doctype html><html lang="${escHtml(L)}"><body style="margin:0;padding:24px;background:#f6f3ee;font:15px/1.5 ${systemFonts(L, MAIL_FONTS)}">`
    + `<table role="presentation" style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:24px;border-collapse:separate"><tr><td>`
    + `<h1 style="margin:0 0 16px;font-size:20px;color:#14100b">${escHtml(heading)}</h1>`
    + `<table role="presentation" style="border-collapse:collapse;width:100%">${rows.map((r) => tr(r)).join('')}</table>`
    + `<hr style="border:0;border-top:1px solid #e7e1d8;margin:18px 0">`
    + `<table role="presentation" style="border-collapse:collapse;width:100%;font-size:13px">${meta.map((r) => tr(r, true)).join('')}</table>`
    + `<p style="margin:18px 0 0;font-size:12px;color:#8a8178">${escHtml(t(L, 'email.footer'))}</p>`
    + `</td></tr></table></body></html>`;
  return { subject, text, html };
}

/** Confirmation to the visitor (notify.autoReply), in the visitor's locale; null when the form has none or no valid address. */
export function autoReplyEmail(def: FormDef, lead: LeadForEmail, site: SiteForEmail): { to: string; subject: string; text: string; html: string } | null {
  const ar = def.notify?.autoReply;
  const to = ar ? lead.fields[ar.field] : undefined;
  if (!ar || typeof to !== 'string' || !EMAIL_RE.test(to)) return null;
  const L = lead.locale;
  const v = vars(def, lead, site, L);
  const subject = fill(pick(ar.subject, L, site) || site.name, v).replace(/[\r\n]+/g, ' ').slice(0, 200);
  const body = fill(pick(ar.body, L, site) || t(L, 'form.sent'), v);
  const rows = leadRows(def, lead.fields, L, site);
  const text = `${body}\n\n${lines(rows, L).join('\n')}\n\n— ${site.name}`;
  const html = `<!doctype html><html lang="${escHtml(L)}"><body style="margin:0;padding:24px;background:#f6f3ee;font:15px/1.6 ${systemFonts(L, MAIL_FONTS)};color:#14100b">`
    + `<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:24px">${body.split(/\n{2,}/).map((p) => `<p style="margin:0 0 12px;white-space:pre-wrap">${escHtml(p)}</p>`).join('')}`
    + `<table role="presentation" style="border-collapse:collapse;margin-top:8px">${rows.map((r) => `<tr><th align="left" style="padding:4px 16px 4px 0;font-weight:600">${escHtml(r.label)}</th><td style="padding:4px 0">${escHtml(r.value)}</td></tr>`).join('')}</table>`
    + `<p style="margin:16px 0 0;color:#6b6258">— ${escHtml(site.name)}</p></div></body></html>`;
  return { to, subject, text, html };
}

/** Replace every occurrence of the given secrets (and their URL-encoded forms) with "[redacted]". */
export function redact(text: string, secrets: (string | null | undefined)[]): string {
  let out = text;
  for (const s of secrets) {
    if (!s || s.length < 4) continue;
    for (const form of new Set([s, encodeURIComponent(s)])) out = out.split(form).join('[redacted]');
  }
  return out;
}
