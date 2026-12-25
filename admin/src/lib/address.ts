// The address of the website that is open, as visitors have it: its main domain, on which the others may only send people on.
import { mainDomain } from '../../../src/core/domain';
import { closedPath, readablePath, writtenPath } from '../../../src/core/urls';
import type { SiteInfo } from './session';

/** undefined: the website has no domain yet. */
export const domainOf = (info: SiteInfo | undefined) => info && mainDomain(info.domains, info.settings);
const slash = (info: SiteInfo | undefined) => !!info?.settings.trailingSlash;
/** `path`: a page of it, like "/contact". */
export function liveUrl(info: SiteInfo | undefined, path = '/'): string {
  const domain = domainOf(info);
  return (domain ? `https://${domain}` : location.origin) + writtenPath(path, slash(info));
}
/** A path as people read it on the website: with the letters, not their codes, and a slash at the end where its addresses have one. */
export const shownPath = (info: SiteInfo | undefined, path: string): string => closedPath(readablePath(path), slash(info));
