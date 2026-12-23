// Site and instance commands: create/list sites, settings, locales, domains, access tokens, journal.
import { z } from 'zod';
import { define, o } from './registry.js';
import { SCOPES, hasScope, type Scope } from '../core/instance.js';
import { SettingsSchema, localeStr } from '../core/schema.js';
import { PRESETS } from '../core/tokens.js';
import { fail } from '../core/errors.js';
import { approveBusinessEmail, leadEmailWarnings } from '../core/form-data.js';
import { isPlainObject, mergePatch, stableJson } from '../core/util.js';
import { VERSION, type Platform } from '../core/platform.js';
import { newStep, type Site } from '../core/site.js';
import { EXAMPLES, starterSection } from '../core/starter.js';

/** Create a site with a starter home page per locale. Shared by site.create, the setup page and `keelzen init`. */
export function createSite(platform: Platform, by: string, input: { slug: string; name: string; locales?: string[]; defaultLocale?: string; currency?: string; timezone?: string; preset?: string; domains?: string[] }): Site {
  const inst = platform.instance;
  if (inst.hasSite(input.slug)) fail('site_exists', `Site "${input.slug}" already exists.`, 'Pick another slug.', 'slug');
  const max = platform.ports.registry.maxSites;
  const existing = inst.sites();
  if (max !== undefined && existing.length >= max) fail('site_limit', `This Keelzen installation holds ${max === 1 ? 'one site' : `${max} sites`} at most, and "${existing[0]!.slug}" is already here.`, 'On Cloudflare Workers one installation is one site: deploy Keelzen again under another Worker name for the next site, or run Keelzen on a Node host, where one installation serves many sites.', 'slug');
  const def = input.defaultLocale ?? input.locales?.[0] ?? 'en';
  const locales = [...new Set([def, ...(input.locales ?? [])])];
  inst.addSite(input.slug, input.name);
  try {
    for (const d of input.domains ?? []) inst.addDomain(input.slug, d);
    const site = platform.createSiteDb(input.slug);
    site.init({ name: input.name, locales, defaultLocale: def, currency: input.currency ?? 'USD', timezone: input.timezone ?? 'UTC' }, input.preset);
    const now = site.iso();
    // Nobody's step: an undo must not take the home page of a new site away.
    site.marked(newStep(), () => locales.forEach((L) => {
      const id = L === def ? 'home' : `home-${L}`;
      const sid = `${id}-hero`;
      site.putSection(by, sid, starterSection(sid, input.name));
      site.putPage(by, { id, locale: L, slug: '', title: input.name, group: 'home', status: 'published', sections: [sid], seo: {}, order: 0, updatedAt: now });
    }));
    return site;
  } catch (e) {
    inst.removeSite(input.slug);
    platform.close(input.slug);
    void platform.ports.registry.destroy(input.slug).catch(() => undefined);
    throw e;
  }
}

define({
  name: 'site.create', title: 'Create a site', scope: 'admin', write: true, instance: true,
  description: 'Creates an empty site with a starter home page in each locale. Map domains now or later (site.domains.add).',
  input: o({
    slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/),
    name: z.string().min(1).max(120),
    locales: z.array(localeStr).max(12).optional(),
    defaultLocale: localeStr.optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    timezone: z.string().optional(),
    preset: z.enum(PRESETS.map((p) => p.id) as [string, ...string[]]).optional(),
    domains: z.array(z.string()).max(10).optional(),
  }),
  example: { slug: EXAMPLES.bakery.slug, name: EXAMPLES.bakery.name, locales: ['en', 'vi'], currency: 'USD', timezone: 'America/Chicago', preset: 'forest', domains: ['example.com'] },
  run(ctx, input) {
    const site = createSite(ctx.platform, ctx.actor.name, input);
    return { slug: site.slug, settings: site.settings(), domains: ctx.platform.instance.sites().find((s) => s.slug === site.slug)?.domains ?? [] };
  },
});

define({
  name: 'site.list', title: 'List sites', scope: 'admin', instance: true,
  input: o({}),
  run: (ctx) => ({ sites: ctx.platform.instance.sites() }),
});

define({
  name: 'site.delete', title: 'Delete a site and all its data', scope: 'admin', write: true, instance: true, destructive: true,
  description: 'Irreversible: removes the database, media and domains. Requires confirm equal to the slug.',
  input: o({ slug: z.string(), confirm: z.string() }),
  async run(ctx, input) {
    if (input.confirm !== input.slug) fail('confirm_mismatch', 'confirm must equal the slug.', `Send {"slug":"${input.slug}","confirm":"${input.slug}"}.`, 'confirm');
    if (!ctx.platform.instance.hasSite(input.slug)) fail('site_not_found', `Site "${input.slug}" does not exist.`, 'List sites with site.list.', 'slug');
    ctx.platform.close(input.slug);
    ctx.platform.instance.removeSite(input.slug);
    ctx.platform.purge(input.slug);
    await ctx.platform.ports.registry.destroy(input.slug);
    return { deleted: input.slug };
  },
});

define({
  name: 'site.get', title: 'Read site settings', scope: 'read',
  description: 'Settings (name, locales, currency, business info, header/footer/dock, announcement, SEO defaults), domains and publish state.',
  input: o({}),
  run(ctx) {
    const s = ctx.site.settings();
    const { css, ...rest } = s;
    return { slug: ctx.site.slug, settings: rest, cssBytes: css.length, domains: ctx.platform.instance.sites().find((x) => x.slug === ctx.site.slug)?.domains ?? [], published: ctx.site.meta('published') ? Number(ctx.site.meta('published')) : null };
  },
});

define({
  name: 'site.update', title: 'Update site settings', scope: 'design', write: true, atomic: true,
  description: 'JSON merge patch on settings: objects merge, arrays replace, null deletes a key. Locales: send the full list; defaultLocale must be in it. Draft only until publish. Useful keys: icon ("/media/icon.png" or .svg → favicon, touch icon, manifest), primaryDomain ("example.com" → canonical URLs, sitemap, export) and redirectToPrimary, seo.image (share picture of every page without its own), header.cta / header.ctaOnMobile, footer.note (closing line instead of "All rights reserved"; {year} = current year, "" = no line), dock, business.sameAs (profile addresses, shown in the footer), business.hours rows ({days,opens,closes} or {days,closed:true}) and business.hoursUnlisted ("unknown" = days without a row are left out instead of shown Closed). notifications is not changed here but with notifications.set (admin). A new business.email shows on the site after the next publish; who gets the leads changes with it only when an admin token sends it, and the answer warns when they differ.',
  input: o({ patch: z.record(z.string(), z.unknown()) }),
  example: { patch: { business: { type: 'AutoRepair', phone: '+15555550123', hours: [{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr'], opens: '08:00', closes: '17:30' }] }, header: { cta: { label: 'Get a quote', href: '/contact' } } } },
  run(ctx, input) {
    if ('css' in input.patch) fail('use_theme_css', 'The site stylesheet is changed with theme.setCss.', 'Call theme.setCss {css}.', 'patch.css');
    const cur = ctx.site.settings();
    const next = SettingsSchema.parse(mergePatch(cur, input.patch));
    if (!next.locales.includes(next.defaultLocale)) fail('invalid_locales', `defaultLocale "${next.defaultLocale}" is not in locales.`, 'Include the default locale in the locales list.', 'patch.locales');
    const admin = hasScope(ctx.actor.scopes, 'admin');
    if (stableJson(next.notifications) !== stableJson(cur.notifications)) {
      if (!admin) fail('forbidden', 'Changing the notification settings needs scope "admin": they decide at once who gets the leads.', 'Leave notifications out of the patch, and ask an admin to call notifications.set.', 'patch.notifications');
      fail('use_notifications_set', 'The notification settings are changed with notifications.set.', 'Call notifications.set {provider, from, to, secret}.', 'patch.notifications');
    }
    ctx.site.setSettings(ctx.actor.name, next);
    const sent = isPlainObject(input.patch.business) && 'email' in input.patch.business;
    if (admin && (sent || next.business?.email !== cur.business?.email)) approveBusinessEmail(ctx.site);
    const warnings = sent || next.business?.email !== cur.business?.email ? leadEmailWarnings(ctx.site) : [];
    if (next.name !== cur.name) ctx.platform.instance.renameSite(ctx.site.slug, next.name);
    const { css: _css, ...rest } = next;
    return { settings: rest, ...(warnings.length ? { warnings } : {}) };
  },
});

define({
  name: 'site.domains.add', title: 'Map a domain to this site', scope: 'admin', write: true,
  description: 'Requests whose Host header equals this domain are served by this site. Add both apex and www if needed.',
  input: o({ domain: z.string().min(3).max(253) }),
  example: { domain: 'example.com' },
  run(ctx, input) {
    const host = ctx.platform.instance.addDomain(ctx.site.slug, input.domain);
    return { domain: host, domains: ctx.platform.instance.sites().find((x) => x.slug === ctx.site.slug)?.domains ?? [] };
  },
});

define({
  name: 'site.domains.remove', title: 'Unmap a domain', scope: 'admin', write: true,
  input: o({ domain: z.string() }),
  run(ctx, input) {
    ctx.platform.instance.removeDomain(ctx.site.slug, input.domain);
    return { domains: ctx.platform.instance.sites().find((x) => x.slug === ctx.site.slug)?.domains ?? [] };
  },
});

const scopeEnum = z.enum(SCOPES as unknown as [Scope, ...Scope[]]);

define({
  name: 'auth.tokens.create', title: 'Create an access token', scope: 'admin', write: true, instance: true,
  description: 'Bearer token for MCP/HTTP. Bind agent tokens to one site and give the narrowest scope that works (content for writers, publish to go live). The token is shown ONCE.',
  input: o({ name: z.string().min(1).max(80), scopes: z.array(scopeEnum).min(1), site: z.string().optional() }),
  example: { name: 'claude-builder', scopes: ['publish'], site: EXAMPLES.bakery.slug },
  run(ctx, input) {
    const { token, rec } = ctx.platform.instance.createToken(input.name, input.scopes, input.site ?? null);
    return { token, ...rec, note: 'Store this token now; it cannot be shown again.' };
  },
});

define({
  name: 'auth.whoami', title: 'Describe the calling token', scope: 'read', instance: true,
  description: 'Name, scopes and bound site (null = instance-wide) of the token making the call, plus the server version.',
  input: o({}),
  run: (ctx) => ({ id: ctx.actor.id, name: ctx.actor.name, scopes: ctx.actor.scopes, site: ctx.actor.site, via: ctx.actor.via, version: VERSION }),
});

define({
  name: 'auth.tokens.list', title: 'List access tokens', scope: 'admin', instance: true,
  input: o({ site: z.string().optional() }),
  run: (ctx, input) => ({ tokens: ctx.platform.instance.tokens(input.site) }),
});

define({
  name: 'auth.tokens.revoke', title: 'Revoke an access token', scope: 'admin', write: true, instance: true,
  input: o({ id: z.string() }),
  run(ctx, input) {
    if (!ctx.platform.instance.revokeToken(input.id)) fail('token_not_found', `No active token "${input.id}".`, 'List tokens with auth.tokens.list.', 'id');
    return { revoked: input.id };
  },
});

define({
  name: 'journal.list', title: 'Read the action journal', scope: 'read',
  description: 'Who did what and when (newest first): actor, channel, command, argument summary, result.',
  input: o({ limit: z.number().int().min(1).max(500).default(50), command: z.string().optional() }),
  run(ctx, input) {
    const rows = ctx.site.db.all('SELECT id, at, actor, via, command, args, ok, error FROM journal WHERE (? IS NULL OR command=?) ORDER BY id DESC LIMIT ?', input.command ?? null, input.command ?? null, input.limit);
    return { entries: rows.map((r: any) => ({ ...r, ok: !!r.ok, args: (() => { try { return JSON.parse(r.args); } catch { return r.args; } })() })) };
  },
});
