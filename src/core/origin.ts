// The canonical origin of a site: https://<settings.primaryDomain>, else the first mapped domain. Canonical links,
// og:url, JSON-LD, sitemap, robots, llms.txt, notification links and the static export all use it.
import type { Platform } from './platform.js';
import type { Settings } from './schema.js';
import { normHost } from './instance.js';

export function canonicalOrigin(platform: Platform, slug: string, settings?: Pick<Settings, 'primaryDomain'>): string | undefined {
  if (settings?.primaryDomain) return `https://${settings.primaryDomain}`;
  const d = platform.instance.sites().find((s) => s.slug === slug)?.domains[0];
  return d ? `https://${d}` : undefined;
}

/** Local and test hosts are never redirected to the primary domain. */
const localHost = (h: string) => h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.test') || /^[\d.]+$/.test(h) || h.includes(':') || h.startsWith('[');

/**
 * Where a page request should be redirected (301) to reach the primary domain, or undefined. Only for hosts mapped to the
 * site (never unknown, local or IP hosts) when settings.redirectToPrimary is on.
 */
export function primaryRedirect(platform: Platform, slug: string, settings: Pick<Settings, 'primaryDomain' | 'redirectToPrimary'>, hostHeader: string | undefined, pathAndQuery: string): string | undefined {
  const primary = settings.primaryDomain;
  if (!primary || !settings.redirectToPrimary || !hostHeader) return undefined;
  const host = normHost(hostHeader);
  if (!host || host === primary || localHost(host)) return undefined;
  const mapped = platform.instance.sites().find((s) => s.slug === slug)?.domains ?? [];
  if (!mapped.includes(host)) return undefined;
  return `https://${primary}${pathAndQuery}`;
}
