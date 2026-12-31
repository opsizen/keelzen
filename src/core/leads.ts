// Leads from <kz-form>: rate limit, validation (forms.ts), structured storage in site.db, then a queued notification.
// The lead row keeps its workflow status (new → contacted → booked → done, or spam), notes and delivery state.
import { KzError } from './errors.js';
import { randomHex } from './util.js';
import { sha256Hex } from './sha256.js';
import { onPage as t } from '../i18n/index.js';
import { failureText, pageSent, validateSubmission, visitorLocale, WIRE, type ResolvedForm } from './forms.js';
import { liveForm } from './form-data.js';
import type { Settings } from './schema.js';
import type { Site } from './site.js';
import type { Platform } from './platform.js';
import type { SiteDb } from './ports.js';

/** Lead rate limits: per visitor (hashed IP) and per site. Same numbers and window semantics as the Cloudflare Worker. */
export const LEAD_LIMITS = { perVisitor: { max: 5, windowMs: 10 * 60_000 }, perSite: { max: 300, windowMs: 60 * 60_000 } };

/**
 * Fixed-window counters in the site database (table rate_limits), so every process serving the site and every restart
 * share one count. One upsert per key: a window that has ended starts again at 1, otherwise the count goes up (requests
 * over the limit still count, like the Worker's D1 counter). True when every key is within its limit.
 * `table`: the one of the instance database, for limits that belong to no site.
 */
export function takeRate(db: SiteDb, keys: { key: string; max: number; windowMs: number }[], now: number, table = 'rate_limits'): boolean {
  const sql = `INSERT INTO ${table}(key, until, n) VALUES(?, ?, 1) ON CONFLICT(key) DO UPDATE SET n = CASE WHEN until <= ? THEN 1 ELSE n + 1 END, until = CASE WHEN until <= ? THEN excluded.until ELSE until END RETURNING n`;
  const counts = db.transaction(() => keys.map((k) => db.get<{ n: number }>(sql, k.key, now + k.windowMs, now, now)?.n ?? 0));
  // Expired rows are dropped now and then; a hit on an expired row resets it anyway.
  if (Math.random() < 0.02) db.run(`DELETE FROM ${table} WHERE until <= ?`, now);
  return counts.every((n, i) => n <= keys[i]!.max);
}
/** Whether the next takeRate would be over one of the limits. It counts nothing: for tries of which only some count. */
export const rateSpent = (db: SiteDb, keys: { key: string; max: number }[], now: number): boolean => keys.some((k) => (db.get<{ n: number }>('SELECT n FROM rate_limits WHERE key=? AND until>?', k.key, now)?.n ?? 0) >= k.max);

export const LEAD_STATUSES = ['new', 'contacted', 'booked', 'done', 'spam'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export interface LeadRow {
  id: string; form_id: string; fields: string; locale: string; page: string | null; source: string; created_at: string;
  status: string; notes: string; updated_at: string | null; notified_at: string | null; notify_error: string | null; notify_attempts: number; notify_next_at: string | null;
}

export interface Lead {
  id: string;
  form: string;
  fields: Record<string, string | string[]>;
  locale: string;
  page: string | null;
  source: Record<string, string>;
  status: LeadStatus;
  notes: string;
  createdAt: string;
  updatedAt: string | null;
  notify: { status: 'sent' | 'pending' | 'failed' | 'off'; at: string | null; error: string | null; attempts: number; nextAt: string | null };
}

const parse = <T>(s: string, d: T): T => {
  try { return JSON.parse(s) as T; } catch { return d; }
};

export function leadFromRow(r: LeadRow): Lead {
  const status = (LEAD_STATUSES as readonly string[]).includes(r.status) ? (r.status as LeadStatus) : 'new';
  const n = r.notified_at ? 'sent' : r.notify_next_at ? 'pending' : r.notify_error ? 'failed' : 'off';
  return {
    id: r.id, form: r.form_id, fields: parse(r.fields, {}), locale: r.locale, page: r.page, source: parse(r.source, {}), status, notes: r.notes ?? '',
    createdAt: r.created_at, updatedAt: r.updated_at ?? null,
    notify: { status: n, at: r.notified_at, error: r.notify_error, attempts: r.notify_attempts ?? 0, nextAt: r.notify_next_at },
  };
}

export interface LeadResult { ok: true; id: string; form: string; locale: string; page: string | null; spam?: boolean }

/** Map wave-1 wire keys (form, website, locale, page) to the current ones when a page rendered before the upgrade posts. */
export function legacyWire(body: Record<string, unknown>): Record<string, unknown> {
  if (body[WIRE.form] !== undefined || body.form === undefined) return body;
  const out: Record<string, unknown> = { ...body, [WIRE.form]: body.form, [WIRE.honeypot]: body.website ?? '', [WIRE.locale]: body.locale ?? '', [WIRE.page]: body.page ?? '' };
  for (const k of ['form', 'website', 'locale', 'page']) delete out[k];
  return out;
}

const s1 = (v: unknown) => (Array.isArray(v) ? String(v[0] ?? '') : typeof v === 'string' ? v : '').trim();

/**
 * Accept a submission for a site. Honeypot filled → pretend success, store nothing. Throws KzError with messages in the
 * visitor's locale (rate_limited, lead_unknown_form, lead_invalid with `fields`, lead_empty; internal when it could not be stored). The
 * notification is queued in the same row that stores the lead, so it survives a restart, and never blocks or fails the submission.
 * `preview`: somebody who may see the draft tries the form, so one that was never published takes it too.
 */
export function acceptLead(platform: Platform, site: Site, bodyIn: Record<string, unknown>, meta: { ip?: string; preview?: boolean }): LeadResult {
  const body = legacyWire(bodyIn);
  const s = site.settings();
  const formId = s1(body[WIRE.form]) || 'contact';
  const locale = visitorLocale(body, s);
  const form = () => (/^[a-z0-9][a-z0-9-]{0,79}$/.test(formId) ? liveForm(site, formId, { draft: meta.preview }) : undefined);
  try {
    return storeLead(platform, site, body, { s, formId, locale, form, ip: meta.ip });
  } catch (e) {
    if (e instanceof KzError) throw e;
    platform.log('error', 'a request from a form was not stored', { site: site.slug, form: formId, error: String((e as Error)?.stack ?? e) });
    throw new KzError('internal', failureText(form(), locale, s, s.business.phone), 'Try again; if it persists, check the server log.');
  }
}

function storeLead(platform: Platform, site: Site, body: Record<string, unknown>, { s, formId, locale, form, ip }: { s: Settings; formId: string; locale: string; form: () => ResolvedForm | undefined; ip?: string }): LeadResult {
  const visitor = sha256Hex(`${site.slug}|${ip ?? 'unknown'}`).slice(0, 24);
  const allowed = takeRate(site.db, [{ key: 'v:' + visitor, ...LEAD_LIMITS.perVisitor }, { key: 's:' + site.slug, ...LEAD_LIMITS.perSite }], platform.now().getTime());
  if (!allowed) throw new KzError('rate_limited', t(locale, 'lead.rate_limited'), 'Wait a few minutes before sending again.');
  const def = form();
  if (!def) throw new KzError('lead_unknown_form', t(locale, 'lead.unknown_form'), 'Check the form name in <kz-form name="…">.', 'form');
  let sub;
  try {
    sub = validateSubmission(def, body, { now: platform.now(), locales: s.locales, defaultLocale: s.defaultLocale });
  } catch (e) {
    if (e instanceof KzError && e.code === 'spam') {
      return { ok: true, id: 'lead_' + randomHex(8), form: formId, locale, page: pageSent(body[WIRE.page]), spam: true };
    }
    throw e;
  }
  const id = 'lead_' + randomHex(8);
  site.db.run('INSERT INTO leads(id, form_id, fields, locale, page, source, created_at, status, notify_next_at) VALUES(?,?,?,?,?,?,?,?,?)',
    id, formId, JSON.stringify(sub.fields), sub.locale, sub.page, JSON.stringify(sub.source), site.iso(), 'new', (s.notifications?.provider ?? 'none') === 'none' ? null : platform.notifier.lostAt());
  platform.notifier.enqueue(site.slug, id);
  return { ok: true, id, form: formId, locale: sub.locale, page: sub.page };
}

