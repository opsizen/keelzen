// Cloudflare Worker for a published Keelzen site (free plan). Pages, media, sitemap, _redirects and _headers are static
// assets served WITHOUT invoking this Worker. The Worker only runs for paths that are not assets:
//   POST /_kz/lead   parse (urlencoded, multipart text fields or JSON, same as the Node server) → validate → rate limit (D1)
//                    → store in D1 → notify by email in ctx.waitUntil (never fails the visitor)
//   GET  /_kz/health liveness and deployed version
//   anything else    handed back to the assets binding, which answers with 404.html (not_found_handling: 404-page)
// Bundled by esbuild into one ES module. Keep it light: the free plan allows 10 ms CPU per request.
import { KzError } from '../../core/errors.js';
import { failureText, forVisitors, pageSent, validateSubmission, visitorLocale, type ResolvedForm } from '../../core/forms.js';
import { parseLeadBody } from '../../core/lead-body.js';
import { leadEmail, resendMailer, webhookMailer, type MailMessage, type Mailer } from '../../core/notify.js';
import { onPage as t, textLocale } from '../../i18n/index.js';
import { FORMS_GLOBAL, isoInZone, type FormsFile, type NotifyVar } from './shared.js';

// ---- minimal Workers types (no @cloudflare/workers-types dependency) ----
export interface D1Result<T = Record<string, unknown>> { results: T[]; success: boolean; meta?: Record<string, unknown> }
export interface D1Stmt {
  bind(...values: unknown[]): D1Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}
export interface D1 { prepare(sql: string): D1Stmt; batch<T = Record<string, unknown>>(stmts: D1Stmt[]): Promise<D1Result<T>[]> }
export interface SendEmailBinding { send(message: unknown): Promise<unknown> }
export interface Env {
  ASSETS: { fetch(req: Request | string): Promise<Response> };
  DB: D1;
  EMAIL?: SendEmailBinding;
  KZ_SITE?: string;
  /** JSON NotifyVar set by `keelzen deploy cloudflare`. */
  KZ_NOTIFY?: string;
  RESEND_API_KEY?: string;
  NOTIFY_WEBHOOK?: string;
  CF_VERSION?: { id: string; tag?: string; timestamp?: string };
}
export interface ExecCtx { waitUntil(p: Promise<unknown>): void }
/** Test seams. */
export interface Deps {
  now?: () => Date;
  fetch?: typeof fetch;
  /** Forms file; production reads the global the deploy embeds in the module. */
  forms?: FormsFile;
  /** Constructor of cloudflare:email EmailMessage (imported lazily in production). */
  EmailMessage?: new (from: string, to: string, raw: string) => unknown;
}

export const LIMITS = { perVisitor: { max: 5, windowMs: 10 * 60_000 }, perSite: { max: 300, windowMs: 60 * 60_000 }, maxBody: 32 * 1024 };
const STRICT_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'";

let formsCache: { file: FormsFile; byId: Map<string, ResolvedForm> } | undefined;
let notifyCache: { raw: string | undefined; value: NotifyVar } | undefined;

/** Forget cached forms (tests; each deploy starts a fresh isolate anyway). */
export function resetCaches() {
  formsCache = undefined;
  notifyCache = undefined;
}

function loadForms(deps: Deps): NonNullable<typeof formsCache> {
  if (formsCache) return formsCache;
  const file = deps.forms ?? ((globalThis as Record<string, unknown>)[FORMS_GLOBAL] as FormsFile | undefined);
  if (!file?.forms) throw new KzError('forms_missing', 'Forms are not available.', 'Redeploy with `keelzen deploy cloudflare` (it embeds the forms in the Worker).');
  formsCache = { file, byId: new Map(file.forms.map((f) => [f.id, f])) };
  return formsCache;
}

function notifyVar(env: Env): NotifyVar {
  if (notifyCache && notifyCache.raw === env.KZ_NOTIFY) return notifyCache.value;
  let value: NotifyVar = { provider: 'none', to: [] };
  try {
    if (env.KZ_NOTIFY) value = { ...value, ...(JSON.parse(env.KZ_NOTIFY) as Partial<NotifyVar>) };
  } catch { /* bad var: no notifications */ }
  notifyCache = { raw: env.KZ_NOTIFY, value };
  return value;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

async function hashHex(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  let out = '';
  for (let i = 0; i < 12; i++) out += d[i]!.toString(16).padStart(2, '0');
  return out;
}

async function readBody(req: Request): Promise<Record<string, unknown>> {
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > LIMITS.maxBody) throw new KzError('too_large', 'The form data is too large.', 'Send less data.');
  const raw = await req.text();
  if (raw.length > LIMITS.maxBody) throw new KzError('too_large', 'The form data is too large.', 'Send less data.');
  try {
    return await parseLeadBody(raw, req.headers.get('content-type') ?? '');
  } catch (e) {
    if (e instanceof KzError) throw e;
    throw new KzError('invalid_body', 'Could not read the form data.', 'Send application/x-www-form-urlencoded, multipart/form-data or JSON.');
  }
}

/** Fixed-window counters in D1; both windows in one round trip. True when the request is allowed. */
async function rateOk(db: D1, keys: { key: string; max: number; windowMs: number }[], now: number): Promise<boolean> {
  const sql = 'INSERT INTO rate_limits(key, until, n) VALUES(?1, ?2, 1) ON CONFLICT(key) DO UPDATE SET n = CASE WHEN until <= ?3 THEN 1 ELSE n + 1 END, until = CASE WHEN until <= ?3 THEN ?2 ELSE until END RETURNING n';
  const res = await db.batch<{ n: number }>(keys.map((k) => db.prepare(sql).bind(k.key, now + k.windowMs, now)));
  return res.every((r, i) => (r.results[0]?.n ?? 0) <= keys[i]!.max);
}

/** Raw RFC 5322 message for the send_email binding (UTF-8, base64 parts). */
export function rawMime(m: MailMessage, to: string, now: Date, id: string): string {
  const b64 = (s: string) => {
    const bytes = new TextEncoder().encode(s);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin);
  };
  const wrap = (s: string) => s.replace(/.{1,76}/g, '$&\r\n');
  const domain = /@([^>\s]+)/.exec(m.from)?.[1] ?? 'keelzen.invalid';
  const boundary = 'kz-' + id;
  const head = [
    `From: ${m.from}`, `To: ${to}`, ...(m.replyTo ? [`Reply-To: ${m.replyTo}`] : []), `Subject: =?UTF-8?B?${b64(m.subject)}?=`,
    `Message-ID: <${id}@${domain}>`, `Date: ${now.toUTCString()}`, 'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const part = (type: string, body: string) => `--${boundary}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap(b64(body))}`;
  return [head.join('\r\n'), '', part('text/plain', m.text), ...(m.html ? [part('text/html', m.html)] : []), `--${boundary}--`, ''].join('\r\n');
}

/** Pick a mail provider from what is bound: the configured one first, then Resend, send_email, webhook. */
export function pickMailer(env: Env, n: NotifyVar, deps: Deps): { name: string; mailer: Mailer } | null {
  const f = deps.fetch ?? fetch;
  const sendEmail = (): Mailer => ({
    async send(m) {
      const Ctor = deps.EmailMessage ?? ((await import('cloudflare:email' as string)) as { EmailMessage: NonNullable<Deps['EmailMessage']> }).EmailMessage;
      const now = deps.now?.() ?? new Date();
      for (const to of m.to) await env.EMAIL!.send(new Ctor(/<([^>]+)>/.exec(m.from)?.[1] ?? m.from, to, rawMime(m, to, now, crypto.randomUUID())));
    },
  });
  const options: Record<string, () => Mailer | null> = {
    resend: () => (env.RESEND_API_KEY ? resendMailer(env.RESEND_API_KEY, f) : null),
    send_email: () => (env.EMAIL ? sendEmail() : null),
    webhook: () => (env.NOTIFY_WEBHOOK ? webhookMailer(env.NOTIFY_WEBHOOK, f) : null),
  };
  for (const name of [n.provider, 'send_email', 'resend', 'webhook']) {
    const m = options[name]?.();
    if (m) return { name, mailer: m };
  }
  return null;
}

async function notifyLead(env: Env, deps: Deps, file: FormsFile, def: ResolvedForm, lead: { id: string; fields: Record<string, string | string[]>; locale: string; page: string | null; createdAt: string }) {
  const n = notifyVar(env);
  const cfg = def.notify;
  const to = n.to.length ? n.to : cfg?.to ?? [];
  const now = () => isoInZone(deps.now?.() ?? new Date(), file.site.timezone);
  let error: string | null = null;
  try {
    if (!to.length) throw new Error('no recipients (set notify.to on the form or email.to in the deploy config)');
    const picked = pickMailer(env, n, deps);
    if (!picked) throw new Error('no email provider bound (send_email binding EMAIL, RESEND_API_KEY or NOTIFY_WEBHOOK)');
    const from = n.from ?? `Keelzen <noreply@${new URL(n.origin ?? 'https://keelzen.invalid').hostname}>`;
    const mail = leadEmail({ ...def, notify: { ...cfg, to } }, lead, { ...file.site, origin: n.origin });
    const replyField = cfg?.replyToField ?? def.fields.find((f) => f.type === 'email')?.name;
    const reply = replyField ? lead.fields[replyField] : undefined;
    await picked.mailer.send({ to, from, subject: mail.subject, text: mail.text, html: mail.html, ...(typeof reply === 'string' && reply.includes('@') ? { replyTo: reply } : {}) });
  } catch (e) {
    error = String((e as Error)?.message ?? e).slice(0, 500);
  }
  await env.DB.prepare('UPDATE leads SET notified_at=?1, notify_error=?2 WHERE id=?3').bind(error ? null : now(), error, lead.id).run();
}

async function handleLead(req: Request, env: Env, ctx: ExecCtx, deps: Deps): Promise<Response> {
  const wantsJson = (req.headers.get('accept') ?? '').includes('application/json');
  let body: Record<string, unknown> = {};
  let locale = 'en';
  let failure = t(locale, 'form.error');
  try {
    body = await readBody(req);
    const forms = loadForms(deps);
    const { file } = forms;
    locale = visitorLocale(body, file.site);
    const formId = typeof body._form === 'string' ? body._form : '';
    const page = pageSent(body._kz_page) ?? '/';
    const backTo = (id: string | null) => {
      if (wantsJson) return json({ ok: true, id });
      // Static pages carry the success text hidden; the fragment shows it through CSS :target (no JS needed).
      return new Response(null, { status: 303, headers: { location: `${page.split('#')[0]}#kz-sent-${encodeURIComponent(formId)}` } });
    };
    // Honeypot filled: pretend success, store nothing.
    if (typeof body._kz_hp === 'string' && body._kz_hp.trim()) return backTo(null);
    const def = forms.byId.get(formId);
    failure = failureText(def, locale, file.site, file.site.phone);
    if (!def) throw new KzError('lead_unknown_form', t(locale, 'lead.unknown_form'), 'Check the form id in <kz-form name="…">.', '_form');
    const now = deps.now?.() ?? new Date();
    let v: ReturnType<typeof validateSubmission>;
    try {
      v = validateSubmission(def, body, { now, locales: file.site.locales, defaultLocale: file.site.defaultLocale });
    } catch (e) {
      if (e instanceof KzError && e.code === 'spam') return backTo(null);
      throw e;
    }
    const site = env.KZ_SITE ?? file.site.slug;
    const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
    const ok = await rateOk(env.DB, [
      { key: 'v:' + (await hashHex(`${site}|${ip}`)), ...LIMITS.perVisitor },
      { key: 's:' + site, ...LIMITS.perSite },
    ], now.getTime());
    if (!ok) throw new KzError('rate_limited', t(locale, 'lead.rate_limited'), 'Wait a few minutes before sending again.');
    const id = 'lead_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    const createdAt = isoInZone(now, file.site.timezone);
    await env.DB.prepare('INSERT INTO leads(id, site, form_id, fields, locale, page, source, created_at, status) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)')
      .bind(id, site, def.id, JSON.stringify(v.fields), v.locale, v.page, JSON.stringify(v.source), createdAt, 'new').run();
    ctx.waitUntil(notifyLead(env, deps, file, def, { id, fields: v.fields, locale: v.locale, page: v.page, createdAt }).catch(() => undefined));
    if (Math.random() < 0.02) ctx.waitUntil(env.DB.prepare('DELETE FROM rate_limits WHERE until < ?1').bind(now.getTime()).run().catch(() => undefined));
    return backTo(id);
  } catch (e) {
    const err = e instanceof KzError ? e : new KzError('internal', failure, 'Retry; check Workers logs if it persists.');
    if (!(e instanceof KzError)) console.error('lead failed', String((e as Error)?.stack ?? e));
    const status = err.code === 'rate_limited' ? 429 : err.code === 'too_large' ? 413 : err.code === 'internal' || err.code === 'forms_missing' ? 500 : 400;
    if (wantsJson) return json({ ok: false, error: err.toJSON() }, status);
    const back = escHtml(pageSent(body._kz_page) ?? '/');
    return new Response(`<!doctype html><html lang="${forVisitors(err.code) ? textLocale(locale) : 'en'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(err.message)}</title><body style="font:16px/1.6 system-ui;max-width:36rem;margin:4rem auto;padding:0 1rem"><p>${escHtml(err.message)}</p><p><a href="${back}">←</a></p></body></html>`,
      { status, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': STRICT_CSP, 'cache-control': 'no-store' } });
  }
}

export async function handle(req: Request, env: Env, ctx: ExecCtx, deps: Deps = {}): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname === '/_kz/lead') {
    if (req.method !== 'POST') return json({ ok: false, error: { code: 'method_not_allowed', message: 'Use POST.', fix: 'Submit the form with method="post".' } }, 405);
    return handleLead(req, env, ctx, deps);
  }
  if (url.pathname === '/_kz/health') return json({ ok: true, site: env.KZ_SITE ?? null, version: env.CF_VERSION?.id ?? null });
  return env.ASSETS.fetch(req);
}

export default {
  fetch: (req: Request, env: Env, ctx: ExecCtx) => handle(req, env, ctx),
};
