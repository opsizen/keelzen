// The canonical origin of a site: https://<settings.primaryDomain>, else the first of its domains (Instance.sites). Canonical links,
// og:url, JSON-LD, sitemap, robots, llms.txt and the static export all use it. What a person has to trust uses trustedOrigin.
import type { Platform } from './platform.js';
import type { Settings } from './schema.js';
import type { Site } from './site.js';
import { sayCall } from './calls.js';
import { mainDomain, ownAddress } from './domain.js';
import { normHost } from './instance.js';

/** meta: the domains that were taken off the site (site.domains.remove). */
const REMOVED = 'domains.removed';
const removedFrom = (site: Site): string[] => JSON.parse(site.meta(REMOVED) ?? '[]');
/** Keeps in mind that a domain was taken off the site. */
export const noteRemoved = (site: Site, host: string): void => site.setMeta(REMOVED, JSON.stringify([...new Set([...removedFrom(site), host])]));
/**
 * The settings without a main address that was taken off the site, and without the redirect to it, whoever named it: visitors, search engines and the
 * admin then go by the first of the others, until the site has it again. One that the site never had stays: it is served there from elsewhere, like a
 * static export.
 */
export function withoutRemoved<T extends Partial<Pick<Settings, 'primaryDomain' | 'redirectToPrimary'>>>(platform: Platform, slug: string, settings: T): T {
  const { primaryDomain: main, ...rest } = settings;
  return main && platform.instance.siteForHost(main) !== slug && removedFrom(platform.site(slug)).includes(main) ? { ...rest, redirectToPrimary: false } as T : settings;
}

export function canonicalOrigin(platform: Platform, slug: string, settings?: Pick<Settings, 'primaryDomain'>): string | undefined {
  const d = (settings && withoutRemoved(platform, slug, settings).primaryDomain) ?? mappedDomains(platform, slug)[0];
  return d ? `https://${d}` : undefined;
}

/**
 * The address for what somebody relies on, like the links in an email to the owner. The scope "design" is enough for settings.primaryDomain, so it
 * only chooses among `domains`, which an admin sets.
 */
export function trustedOrigin(domains: string[], settings?: Pick<Settings, 'primaryDomain'>): string | undefined {
  const d = mainDomain(domains, settings);
  return d ? `https://${d}` : undefined;
}
export const mappedDomains = (platform: Platform, slug: string): string[] => platform.instance.sites().find((s) => s.slug === slug)?.domains ?? [];

/** Local and test hosts are never redirected to the primary domain. */
export const localHost = (h: string): boolean => h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.test') || /^[\d.]+$/.test(h) || h.includes(':') || h.startsWith('[');

/**
 * The origin of the primary domain when a page request came to another name of the site and has to go there (301), else undefined. Only when settings.redirectToPrimary
 * is on, and only for hosts mapped to the site and for the primary one with "www." or without it, which a proxy in front often brings along; never for unknown,
 * local or IP hosts: under those a new installation is set up.
 */
export function primaryRedirect(platform: Platform, slug: string, settings: Pick<Settings, 'primaryDomain' | 'redirectToPrimary'>, hostHeader: string | undefined): string | undefined {
  const { primaryDomain: primary, redirectToPrimary } = withoutRemoved(platform, slug, settings);
  if (!primary || !redirectToPrimary || !hostHeader) return undefined;
  const host = normHost(hostHeader);
  if (!host || host === primary || localHost(host)) return undefined;
  if (host !== `www.${primary}` && primary !== `www.${host}` && !mappedDomains(platform, slug).includes(host)) return undefined;
  return `https://${primary}`;
}

/**
 * What to say of a main address that is none of the `domains` of the site, with "www." or without it: with a slip there the visitors of all its names end up
 * with somebody else. Not while it has only local ones: under the main address then stands a copy.
 */
export function strangeMain(domains: string[], { primaryDomain: to, redirectToPrimary }: Pick<Settings, 'primaryDomain' | 'redirectToPrimary'>) {
  const known = domains.filter((d) => !localHost(d));
  if (!to || !known.length || ownAddress(`https://${to}`, known) === '/') return undefined;
  return {
    code: 'domain_not_mapped', data: { to }, message: `The main address ${to} (primaryDomain) is none of the domains of the site (${known.join(', ')}). After publish ${redirectToPrimary ? 'visitors of all of them are sent there' : 'canonical links, shared links and the sitemap lead there'}.`,
    fix: `When it belongs to the site, an admin adds it with ${sayCall('site.domains.add', { domain: to })}; else set the right one with ${sayCall('site.update', { patch: { primaryDomain: known[0] } })}.`,
  };
}
