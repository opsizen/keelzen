// The address of the website that is open, as visitors have it: its main domain, on which the others may only send people on.
import { mainDomain, noDomain } from '../../../src/core/domain';
import { closedPath, readablePath, writtenPath } from '../../../src/core/urls';
import type { SiteInfo } from './session';

/** undefined: the website has no domain yet. */
export const domainOf = (info: SiteInfo | undefined) => info && mainDomain(info.domains, info.settings);
const slash = (info: SiteInfo | undefined) => !!info?.settings.trailingSlash;
/** Where the website opens at one of its domains. A name of one's own computer, or an IP address, has it at the port of the admin, and with https only when the admin has it. */
export const opensAt = (domain: string): string => (noDomain(domain) ? `${location.protocol}//${domain}${location.port && `:${location.port}`}` : `https://${domain}`);
/** `path`: a page of it, like "/contact". */
export function liveUrl(info: SiteInfo | undefined, path = '/'): string {
  const domain = domainOf(info);
  return (domain ? opensAt(domain) : location.origin) + writtenPath(path, slash(info));
}
/** A path as people read it on the website: with the letters, not their codes, and a slash at the end where its addresses have one. */
export const shownPath = (info: SiteInfo | undefined, path: string): string => closedPath(readablePath(path), slash(info));
