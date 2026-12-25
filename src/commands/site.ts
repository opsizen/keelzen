// Site and instance commands: create/list sites, settings, locales, domains, access tokens, journal.
import { z } from 'zod';
import { define, journalArgs, o, widerScope, type Ctx } from './registry.js';
import { SCOPES, hasScope, normHost, type Scope } from '../core/instance.js';
import { mainDomain } from '../core/domain.js';
import { NotFoundSchema, localeStr, type Settings } from '../core/schema.js';
import { PRESETS } from '../core/tokens.js';
import { fail } from '../core/errors.js';
import { sha256Hex } from '../core/sha256.js';
import { approveBusinessEmail, leadEmailRemarks, remarks } from '../core/form-data.js';
import { beyondContent, CONTENT_SETTINGS } from '../core/settings-scope.js';
import { mediaItem } from '../core/media.js';
import { mappedDomains, noteRemoved, withoutRemoved } from '../core/origin.js';
import { logoElement } from '../core/scripts.js';
import { isPlainObject, stableJson } from '../core/util.js';
import { VERSION, type Platform } from '../core/platform.js';
import { newStep, patchedSettings, type Site } from '../core/site.js';
import { readStored } from '../core/stored.js';
import type { ConnectedApp } from '../core/oauth.js';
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
    site.init({ name: input.name, locales, defaultLocale: def, ...(input.currency ? { currency: input.currency } : {}), timezone: input.timezone ?? 'UTC' }, input.preset);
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
  name: 'site.create', title: 'Create a site', scope: 'admin', write: true, additive: true, instance: true,
  description: 'Creates an empty site with a starter home page in each locale. Visitors see that it is not published yet until the first publish. Map domains now or later (site.domains.add).',
  input: o({
    slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/),
    name: z.string().min(1).max(120),
    locales: z.array(localeStr).max(12).optional(),
    defaultLocale: localeStr.optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional().describe('ISO 4217 code of the prices, when the owner named one. Without it prices are shown in USD.'),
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
  name: 'site.list', title: 'List sites', scope: 'read', instance: true,
  description: 'The sites that you may open, with their domains: all of this installation, or only your own when your access is for one site. primaryDomain: the main one of several, when the settings of the site name one of them.',
  input: o({}),
  run: (ctx) => ({ sites: ctx.platform.instance.sites().filter((s) => !ctx.actor.site || s.slug === ctx.actor.site).map((s) => {
    // Only where there is a choice: the settings of a site lie in its own database.
    const { primaryDomain } = s.domains.length > 1 ? ctx.platform.site(s.slug).settings() : {};
    return { ...s, ...(primaryDomain && primaryDomain === mainDomain(s.domains, { primaryDomain }) ? { primaryDomain } : {}) };
  }) }),
});

define({
  name: 'site.delete', title: 'Delete a site and all its data', scope: 'admin', write: true, instance: true,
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

/** Stands for exactly these settings, without the stylesheet and the notifications: those have commands of their own. */
const versionOf = ({ css: _css, notifications: _notifications, ...rest }: Partial<Settings>) => sha256Hex(stableJson(rest)).slice(0, 16);

/** Who saved the settings last, and when. */
function lastSaved(site: Site): { by: string; at: string } | undefined {
  const version = (raw: string | null) => raw && versionOf(readStored('settings', JSON.parse(raw)));
  const r = site.db.all<{ at: string; actor: string; before: string | null; after: string | null }>("SELECT at, actor, before, after FROM revisions WHERE entity='settings' ORDER BY id DESC LIMIT 50")
    .find((x) => version(x.before) !== version(x.after));
  return r && { by: r.actor, at: r.at };
}

/**
 * A custom element as the logo has to be one of the site's scripts, and needs a picture: what people see without it, and what keeps its room.
 * One that was there before and has lost its script since is no reason to refuse the rest: the header shows the picture alone, as without it.
 */
function checkLogo(site: Site, cur: Settings, next: Settings): void {
  const { element, src } = next.logo;
  if (!element) return;
  const draft = site.loadDraft();
  if (!logoElement({ ...draft, settings: next })) {
    if (element === cur.logo.element) return;
    const there = [...draft.scripts.values()].flatMap((s) => s.elements).map((x) => `"${x}"`);
    fail('element_undefined', `No script of the site defines <${element}>.`, `${there.length ? `Use one of ${there.join(', ')}, or have` : 'Have'} an admin add the script that defines it first (scripts.set). With "element":null the logo is the picture alone.`, 'patch.logo.element');
  }
  const picture = src ? mediaItem(draft, src) : undefined;
  if (!picture?.width || !picture.height) fail('logo_needs_picture', `The logo <${element}> needs a picture of the media library with a known size: people without JavaScript see it, and its shape keeps the room in the header.`, 'Upload it with media.upload and send logo.src with its /media/… path, or take the element out with "element": null.', 'patch.logo.src');
}

define({
  name: 'site.get', title: 'Read site settings', scope: 'read',
  description: 'Settings (name, locales, currency, business info, header/footer/dock, announcement, SEO defaults), domains and publish state. A primaryDomain that was taken off the site (site.domains.remove) is left out: it counts no more, and the first of domains takes its place. version stands for exactly these settings: send it as ifVersion with your change.',
  input: o({}),
  run(ctx) {
    const s = ctx.site.settings(), { slug } = ctx.site;
    const { css, ...rest } = s;
    return { slug, settings: withoutRemoved(ctx.platform, slug, rest), version: versionOf(s), cssBytes: css.length, domains: mappedDomains(ctx.platform, slug), published: ctx.site.meta('published') ? Number(ctx.site.meta('published')) : null };
  },
});

define({
  name: 'site.update', title: 'Update site settings', scope: 'content', write: true, atomic: true,
  description: `JSON merge patch on settings: objects merge, arrays replace, null deletes a key. Scope "content" changes only ${CONTENT_SETTINGS}; every other setting needs "design". Locales: send the full list; defaultLocale must be in it. Draft only until publish. Useful keys: icon ("/media/icon.png" or .svg → favicon, touch icon, manifest), logo ({src, alt}; element: "my-logo" puts a custom element of the site's scripts in its place, with the picture inside for people without JavaScript), primaryDomain ("example.com" → canonical URLs, sitemap, export) and redirectToPrimary, seo.image (share picture of every page without its own), header.cta / header.ctaOnMobile, footer.note (closing line instead of "All rights reserved"; {year} = current year, "" = no line), notFound (title, text and button of the 404 page), dock, business.sameAs (profile addresses, shown in the footer), business.hours rows ({days,opens,closes} or {days,closed:true}) and business.hoursUnlisted ("unknown" = days without a row are left out instead of shown Closed). notifications is not changed here but with notifications.set (admin). A new business.email shows on the site after the next publish; who gets the leads changes with it only when an admin token sends it, and the answer warns when they differ. Links are web addresses or /media/… paths; javascript: and other schemes are refused (invalid_link). ifVersion: the version you read (site.get); refused (settings_changed, with who and when in data) when somebody saved the settings since.`,
  input: o({ patch: z.record(z.string(), z.unknown()), ifVersion: z.string().max(40).optional() }),
  example: { patch: { business: { type: 'AutoRepair', phone: '+15555550123', hours: [{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr'], opens: '08:00', closes: '17:30' }] }, header: { cta: { label: 'Get a quote', href: '/contact' } } } },
  run(ctx, input) {
    if ('css' in input.patch) fail('use_theme_css', 'The site stylesheet is changed with theme.setCss.', 'Call theme.setCss {css}.', 'patch.css');
    const texts = Object.keys(NotFoundSchema.shape);
    const other = isPlainObject(input.patch.notFound) ? Object.entries(input.patch.notFound).find(([k, v]) => v !== null && !texts.includes(k))?.[0] : undefined;
    if (other !== undefined) fail('unknown_setting', `The 404 page has no setting "${other}".`, `It has ${texts.join(', ')}; the button always leads to the home page.`, `patch.notFound.${other}`);
    const saved = ctx.site.settings(), { slug } = ctx.site;
    if (input.ifVersion !== undefined && input.ifVersion !== versionOf(saved)) {
      const last = lastSaved(ctx.site);
      fail('settings_changed', `The settings were saved again since you read them${last ? `, by ${last.by} at ${last.at}` : ''}. Nothing was changed.`, 'Read them with site.get, check what is new, and send the version of that answer.', 'ifVersion', last);
    }
    // Whoever decides about the main address goes by what site.get says of it.
    const cur = 'primaryDomain' in input.patch || 'redirectToPrimary' in input.patch ? withoutRemoved(ctx.platform, slug, saved) : saved;
    const next = patchedSettings(cur, input.patch);
    const admin = hasScope(ctx.actor.scopes, 'admin');
    if (stableJson(next.notifications) !== stableJson(cur.notifications)) {
      if (!admin) fail('forbidden', 'Changing the notification settings needs scope "admin": they decide at once who gets the leads.', 'Leave notifications out of the patch, and ask an admin to call notifications.set.', 'patch.notifications');
      fail('use_notifications_set', 'The notification settings are changed with notifications.set.', 'Call notifications.set {provider, from, to, secret}.', 'patch.notifications');
    }
    const beyond = beyondContent(cur, next);
    if (beyond && !hasScope(ctx.actor.scopes, 'design')) fail('forbidden', `Changing ${beyond} needs scope "design"; scope "content" changes only ${CONTENT_SETTINGS}.`, widerScope(ctx.actor, 'design'), `patch.${beyond}`);
    if (stableJson(next.logo) !== stableJson(cur.logo)) checkLogo(ctx.site, cur, next);
    ctx.site.setSettings(ctx.actor.name, next);
    const sent = isPlainObject(input.patch.business) && 'email' in input.patch.business;
    if (admin && (sent || next.business?.email !== cur.business?.email)) approveBusinessEmail(ctx.site);
    const said = sent || next.business?.email !== cur.business?.email ? leadEmailRemarks(ctx.site) : [];
    const gone = 'primaryDomain' in input.patch && next.primaryDomain, [first] = mappedDomains(ctx.platform, slug);
    if (gone && !withoutRemoved(ctx.platform, slug, next).primaryDomain) said.push({ note: { code: 'address_gone', domain: gone }, text: `"${gone}" was taken off the site, so it is not its main address: visitors and search engines go by ${first ? `"${first}"` : 'none'}. It counts again once the site has it: site.domains.add {"domain":"${gone}"}.` });
    if (next.name !== cur.name) ctx.platform.instance.renameSite(slug, next.name);
    const { css: _css, ...rest } = next;
    return { settings: withoutRemoved(ctx.platform, slug, rest), version: versionOf(next), ...remarks(said) };
  },
});

define({
  name: 'site.domains.add', title: 'Map a domain to this site', scope: 'admin', write: true, additive: true,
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
  description: 'The site no longer answers there, at once. When it was the primaryDomain, the first of the others takes its place for visitors, search engines and shared links, at once and without a redirect, until site.update names another one or the site has it again.',
  input: o({ domain: z.string() }),
  run(ctx, input) {
    const { site, platform } = ctx, host = normHost(input.domain);
    if (platform.instance.siteForHost(host) === site.slug) noteRemoved(site, host);
    platform.instance.removeDomain(site.slug, host);
    return { domains: mappedDomains(platform, site.slug) };
  },
});

const scopeEnum = z.enum(SCOPES as unknown as [Scope, ...Scope[]]);

define({
  name: 'auth.tokens.create', title: 'Create an access token', scope: 'admin', write: true, additive: true, instance: true,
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
  description: 'Name, scopes and bound site (null = instance-wide) of the token or person making the call, plus the server version. target: the site that a command goes to when the call names none (your own, else the one of this address, else the only one); null = name one, see site.list.',
  input: o({}),
  run(ctx) {
    const { id, name, session, scopes, site, via } = ctx.actor, target = site ?? ctx.siteSlug;
    return { id, name, ...(session ? { email: ctx.platform.people.get(id).email } : {}), scopes, site, target: target && ctx.platform.instance.hasSite(target) ? target : null, via, version: VERSION };
  },
});

define({
  name: 'auth.tokens.list', title: 'List access tokens', scope: 'admin', instance: true,
  input: o({ site: z.string().optional() }),
  run: (ctx, input) => ({ tokens: ctx.platform.instance.tokens(input.site) }),
});

define({
  name: 'auth.tokens.revoke', title: 'Revoke an access token', scope: 'admin', write: true, instance: true,
  description: 'Agents that use it stop at once, and so do the apps that somebody connected with it (auth.apps.list).',
  input: o({ id: z.string() }),
  run(ctx, input) {
    if (!ctx.platform.instance.revokeToken(input.id)) fail('token_not_found', `No active token "${input.id}".`, 'List tokens with auth.tokens.list.', 'id');
    return { revoked: input.id };
  },
});

/** Who may see an app and end its access: an admin, the person or whoever has the token it was connected with, and the app itself. */
const ownApp = ({ actor }: Ctx) => (a: ConnectedApp) => hasScope(actor.scopes, 'admin') || actor.id === a.keyId || actor.id === a.id;

define({
  name: 'auth.apps.list', title: 'List connected apps', scope: 'read',
  description: 'Apps like ChatGPT or Claude that somebody connected to this site by signing in: name, scope, the person or access token it was connected with (key) and last use. An admin sees all of them, others those that were connected with their own sign-in.',
  input: o({}),
  run: (ctx) => ({ apps: ctx.platform.oauth.apps(ctx.site.slug).filter(ownApp(ctx)) }),
});

define({
  name: 'auth.apps.revoke', title: 'End the access of a connected app', scope: 'read', write: true,
  description: 'The app stops at once; to use it again, somebody signs in again. Same rights as auth.apps.list.',
  input: o({ id: z.string() }),
  run(ctx, input) {
    const app = ctx.platform.oauth.apps(ctx.site.slug).filter(ownApp(ctx)).find((a) => a.id === input.id) ?? fail('app_not_found', `No connected app "${input.id}".`, 'List them with auth.apps.list.', 'id');
    ctx.platform.oauth.end(app.id);
    return { revoked: app.id, name: app.name };
  },
});

define({
  name: 'journal.list', title: 'Read the action journal', scope: 'read',
  description: 'Who did what and when (newest first): actor, channel, command, argument summary, result.',
  input: o({ limit: z.number().int().min(1).max(500).default(50), command: z.string().optional() }),
  run(ctx, input) {
    const rows = ctx.site.db.all('SELECT id, at, actor, via, command, args, ok, error FROM journal WHERE (? IS NULL OR command=?) ORDER BY id DESC LIMIT ?', input.command ?? null, input.command ?? null, input.limit);
    return { entries: rows.map((r: any) => ({ ...r, ok: !!r.ok, args: journalArgs(r.command, r.args) })) };
  },
});
