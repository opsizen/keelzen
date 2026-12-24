// The address of the website that is open, as visitors have it: its main domain, on which the others may only send people on.
import { mainDomain } from '../../../src/core/domain';
import type { SiteInfo } from './session';

/** undefined: the website has no domain yet. */
export const domainOf = (info: SiteInfo | undefined) => info && mainDomain(info.domains, info.settings);
/** `path`: a page of it, like "/contact". */
export function liveUrl(info: SiteInfo | undefined, path = '/'): string {
  const domain = domainOf(info);
  return (domain ? `https://${domain}` : location.origin) + path;
}
