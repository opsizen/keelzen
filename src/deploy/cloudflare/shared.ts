// Shared between the Cloudflare Worker and the Node deploy driver: D1 schema, the exported forms file and the notify
// settings the deploy passes to the Worker. Keep it dependency-free: it is bundled into the Worker.
import type { ResolvedForm } from '../../core/forms.js';

/** D1 schema. Idempotent: applied on every deploy. */
export const D1_SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS leads(
  id TEXT PRIMARY KEY,
  site TEXT NOT NULL,
  form_id TEXT NOT NULL,
  fields TEXT NOT NULL,
  locale TEXT NOT NULL,
  page TEXT,
  source TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  notified_at TEXT,
  notify_error TEXT
)`,
  'CREATE INDEX IF NOT EXISTS leads_created ON leads(created_at)',
  'CREATE TABLE IF NOT EXISTS rate_limits(key TEXT PRIMARY KEY, until INTEGER NOT NULL, n INTEGER NOT NULL)',
];

/**
 * `_kz/forms.json` in a static export. It holds the effective recipients (notify.to), so the deploy never uploads it as a
 * public asset: it is embedded in the Worker module as `globalThis.__KZ_FORMS__` instead.
 */
export interface FormsFile {
  version: 1;
  site: { slug: string; name: string; defaultLocale: string; locales: string[]; timezone: string; phone?: string };
  forms: ResolvedForm[];
}

export type MailProvider = 'send_email' | 'resend' | 'webhook' | 'none';

/** Global the deploy sets at the top of the Worker module: the forms file (never a public asset). */
export const FORMS_GLOBAL = '__KZ_FORMS__';
/** Asset paths that must never be uploaded publicly. */
export const PRIVATE_ASSETS = ['_kz/forms.json'];

/**
 * Worker var `KZ_NOTIFY` (JSON), from the site's deploy settings. `provider` is preferred; the Worker falls back to
 * whatever is bound. `to`, when not empty, replaces every form's notify.to (with Email Routing only verified destination
 * addresses receive mail, so the deploy settings decide).
 */
export interface NotifyVar {
  provider: MailProvider;
  from?: string;
  to: string[];
  origin?: string;
}

/** ISO 8601 with the offset of an IANA time zone: 2026-12-22T09:15:00.000-06:00. Falls back to UTC (Z). */
const fmtCache = new Map<string, Intl.DateTimeFormat>();
export function isoInZone(d: Date, tz: string): string {
  try {
    let f = fmtCache.get(tz);
    if (!f) {
      f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
      fmtCache.set(tz, f);
    }
    const p: Record<string, string> = {};
    for (const x of f.formatToParts(d)) p[x.type] = x.value;
    const local = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!);
    const off = Math.round((local - (d.getTime() - d.getUTCMilliseconds())) / 60000);
    const pad = (n: number, w = 2) => String(Math.abs(n)).padStart(w, '0');
    const zone = off === 0 ? 'Z' : `${off < 0 ? '-' : '+'}${pad(Math.trunc(off / 60))}:${pad(off % 60)}`;
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}.${pad(d.getUTCMilliseconds(), 3)}${zone}`;
  } catch {
    return d.toISOString();
  }
}
