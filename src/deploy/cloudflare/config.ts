// Per-site Cloudflare deploy settings (stored in site meta, no secrets) and generation of wrangler.jsonc.
import { z } from 'zod';
import type { Site } from '../../core/site.js';
import type { FormDef } from '../../core/forms.js';
import type { FormsFile, NotifyVar } from './shared.js';

/** Workers compatibility date pinned by this Keelzen version (≥ 2025-04-01: navigations to missing pages get 404.html without a Worker call). */
export const COMPATIBILITY_DATE = '2026-06-01';
export const META_KEY = 'deploy.cloudflare';
/** Placeholder D1 id in dry runs before the database exists. */
export const PENDING_D1_ID = '00000000-0000-0000-0000-000000000000';

const host = z.string().regex(/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'a host name like example.com');
const email = z.string().regex(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/, 'an email address');

/**
 * The settings a command may be sent, all optional and without the defaults of the stored ones: Zod fills a default in for a key
 * that is left out, also behind .optional() and .partial(), and the command would save it over what is stored.
 */
export const CfInputSchema = z.object({
  accountId: z.string().regex(/^[a-f0-9]{32}$/).optional().describe('Cloudflare account id (env CLOUDFLARE_ACCOUNT_ID wins when set).'),
  workerName: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/).optional().describe('Worker name; default kz-<slug>.'),
  domains: z.array(host).max(20).optional().describe('Custom domains attached to the Worker (zone must be in the same account).'),
  analytics: z.enum(['cloudflare', 'none']).optional().describe('cloudflare (default): the page CSP allows the Cloudflare Web Analytics beacon the zone injects; none: strict same-origin CSP (turn Web Analytics off in the dashboard too).'),
  compatibilityDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const CfConfigSchema = CfInputSchema.extend({
  domains: CfInputSchema.shape.domains.unwrap().default([]),
  d1: z.object({ name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/), id: z.string().optional() }).optional().describe('D1 database for leads; default keelzen-<slug>, created on first deploy.'),
  email: z.object({
    provider: z.enum(['send_email', 'resend', 'webhook', 'none']).default('send_email').describe('send_email = Cloudflare Email Routing binding (verified destinations only).'),
    from: email.optional().describe('Sender on the site domain; default booking@<first domain>.'),
    to: z.array(email).max(10).default([]).describe('Lead recipients; when set they replace every form\'s notify.to. With send_email they must be verified destination addresses.'),
  }).default({ provider: 'send_email', to: [] }),
  analytics: CfInputSchema.shape.analytics.unwrap().default('cloudflare'),
  // written by deploys / pulls
  lastVersion: z.string().optional(),
  lastDeployedAt: z.string().optional(),
  lastExportHash: z.string().optional(),
  lastSnapshot: z.number().optional(),
  lastUrls: z.array(z.string()).optional(),
  pullCursor: z.number().int().nonnegative().optional(),
  lastPulledAt: z.string().optional(),
});
export type CfConfig = z.infer<typeof CfConfigSchema>;

export function readCfConfig(site: Site): CfConfig {
  const raw = site.meta(META_KEY);
  let v: unknown = {};
  try { v = raw ? JSON.parse(raw) : {}; } catch { v = {}; }
  const r = CfConfigSchema.safeParse(v);
  return r.success ? r.data : CfConfigSchema.parse({});
}
export function writeCfConfig(site: Site, cfg: CfConfig): CfConfig {
  const v = CfConfigSchema.parse(cfg);
  site.setMeta(META_KEY, JSON.stringify(v));
  return v;
}

export const workerNameOf = (slug: string, cfg: CfConfig) => cfg.workerName ?? `kz-${slug}`.slice(0, 63).replace(/-+$/, '');
export const d1NameOf = (slug: string, cfg: CfConfig) => cfg.d1?.name ?? `keelzen-${slug}`.slice(0, 63).replace(/-+$/, '');

/** Sender: email.from, else booking@<first domain>. */
export const senderOf = (cfg: CfConfig): string | undefined => cfg.email.from ?? (cfg.domains[0] ? `booking@${cfg.domains[0].replace(/^www\./, '')}` : undefined);

/**
 * KZ_NOTIFY for the Worker and the addresses that will receive mail: email.to from the deploy settings when set (it
 * replaces every form's notify.to), else the forms' own recipients. `origin`: of the links in the mails (trustedOrigin).
 */
export function notifyFor(file: FormsFile, cfg: CfConfig, origin?: string): { notify: NotifyVar; recipients: string[] } {
  const from = senderOf(cfg);
  const recipients = cfg.email.to.length ? [...cfg.email.to] : [...new Set(file.forms.flatMap((f: FormDef) => f.notify?.to ?? []))];
  return { notify: { provider: cfg.email.provider, ...(from ? { from } : {}), to: cfg.email.to, ...(origin ? { origin } : {}) }, recipients: recipients.sort() };
}

export interface WranglerInput {
  slug: string;
  cfg: CfConfig;
  accountId?: string;
  d1Id: string;
  notify: NotifyVar;
  recipients: string[];
  /** Relative to the config file. */
  main?: string;
  assetsDir?: string;
}

/** The wrangler.jsonc object (deterministic key order). */
export function wranglerConfig(i: WranglerInput): Record<string, unknown> {
  const { cfg } = i;
  const c: Record<string, unknown> = {
    name: workerNameOf(i.slug, cfg),
    ...(i.accountId ? { account_id: i.accountId } : {}),
    main: i.main ?? 'worker.js',
    no_bundle: true,
    compatibility_date: cfg.compatibilityDate ?? COMPATIBILITY_DATE,
    workers_dev: cfg.domains.length === 0,
    preview_urls: false,
    assets: { directory: i.assetsDir ?? './public', binding: 'ASSETS', not_found_handling: '404-page', html_handling: 'auto-trailing-slash' },
    d1_databases: [{ binding: 'DB', database_name: d1NameOf(i.slug, cfg), database_id: i.d1Id }],
    version_metadata: { binding: 'CF_VERSION' },
    vars: { KZ_SITE: i.slug, KZ_NOTIFY: JSON.stringify(i.notify) },
    observability: { enabled: true },
  };
  if (cfg.domains.length) c.routes = cfg.domains.map((d) => ({ pattern: d, custom_domain: true }));
  if (cfg.email.provider === 'send_email') {
    const b: Record<string, unknown> = { name: 'EMAIL' };
    if (i.recipients.length === 1) b.destination_address = i.recipients[0];
    else if (i.recipients.length > 1) b.allowed_destination_addresses = i.recipients;
    c.send_email = [b];
  }
  return c;
}

export const wranglerJsonc = (c: Record<string, unknown>) =>
  `// Generated by keelzen deploy cloudflare. Do not edit; change the site's deploy settings (deploy.cloudflare.set) instead.\n${JSON.stringify(c, null, 2)}\n`;

/** What must be true in the Cloudflare account before go-live (shown by --dry-run and checked by preflight). */
export function prerequisites(slug: string, cfg: CfConfig, recipients: string[]): string[] {
  const out = [
    'Env CLOUDFLARE_API_TOKEN (Workers Scripts Edit, D1 Edit, Workers Routes Edit, Zone Read, Email Routing read) and CLOUDFLARE_ACCOUNT_ID.',
    `D1 database "${d1NameOf(slug, cfg)}" (created on first deploy when missing).`,
  ];
  for (const d of cfg.domains) out.push(`Zone of ${d} is active in the same account; ${d} has no existing CNAME record (custom domain creates its own DNS record).`);
  if (cfg.email.provider === 'send_email') {
    const from = senderOf(cfg);
    out.push(`Email Routing is enabled on the zone of ${from ? from.split('@')[1] : 'the sender domain'} (Email > Email Routing).`);
    if (!from) out.push('Set email.from to an address on the site domain, for example booking@<domain>, or add a custom domain (deploy.cloudflare.set).');
    if (!recipients.length) out.push('Set email.to (deploy.cloudflare.set) or notify.to on each form; no recipients means no notifications.');
    for (const r of recipients) out.push(`Destination address ${r} is verified in Email Routing (Email > Email Routing > Destination addresses).`);
  } else if (cfg.email.provider === 'resend') out.push(`Secret RESEND_API_KEY on the Worker: npx wrangler secret put RESEND_API_KEY --name ${workerNameOf(slug, cfg)}; sender domain verified in Resend.`);
  else if (cfg.email.provider === 'webhook') out.push(`Secret NOTIFY_WEBHOOK on the Worker: npx wrangler secret put NOTIFY_WEBHOOK --name ${workerNameOf(slug, cfg)}.`);
  return out;
}
