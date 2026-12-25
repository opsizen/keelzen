// The canonical origin of a site: https://<settings.primaryDomain>, else the first mapped domain. Canonical links,
// og:url, JSON-LD, sitemap, robots, llms.txt and the static export all use it. What a person has to trust uses trustedOrigin.
import type { Platform } from './platform.js';
import type { Settings } from './schema.js';
import type { Site } from './site.js';
import { mainDomain } from './domain.js';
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
const localHost = (h: string) => h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.test') || /^[\d.]+$/.test(h) || h.includes(':') || h.startsWith('[');

/**
 * Where a page request should be redirected (301) to reach the primary domain, or undefined. Only for hosts mapped to the
 * site (never unknown, local or IP hosts) when settings.redirectToPrimary is on.
 */
export function primaryRedirect(platform: Platform, slug: string, settings: Pick<Settings, 'primaryDomain' | 'redirectToPrimary'>, hostHeader: string | undefined, pathAndQuery: string): string | undefined {
  const { primaryDomain: primary, redirectToPrimary } = withoutRemoved(platform, slug, settings);
  if (!primary || !redirectToPrimary || !hostHeader) return undefined;
  const host = normHost(hostHeader);
  if (!host || host === primary || localHost(host)) return undefined;
  if (!mappedDomains(platform, slug).includes(host)) return undefined;
  return `https://${primary}${pathAndQuery}`;
}
