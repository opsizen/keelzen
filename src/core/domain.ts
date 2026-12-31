// Which of its domains is the address of a website, and which links lead to itself. The admin goes by the same rules, so this file brings nothing else along.

/** A name of one's own computer, or an IP address: there somebody can look at a website, but nobody is ever to be led there. */
export const noDomain = (host: string): boolean => host === 'localhost' || host.endsWith('.localhost') || /^[\d.]+$/.test(host);
/** The same with the names of a network at home and of tests: they are never redirected to the primary domain, and the checkout does not take them for a domain. */
export const localHost = (h: string): boolean => noDomain(h) || h.endsWith('.local') || h.endsWith('.test') || h.includes(':') || h.startsWith('[');

/** settings.primaryDomain when it is one of `domains`, which only an admin sets, else the first of them, as Instance.sites has them; undefined without any. */
export const mainDomain = (domains: string[], settings?: { primaryDomain?: unknown }): string | undefined => domains.find((d) => d === settings?.primaryDomain) ?? domains[0];

const bareName = (host: string): string => host.toLowerCase().replace(/^www\./, '');
/**
 * A link as somebody copies it from the browser, "https://www.example.com/contact", as the path on this website when it has one of its `names`, with "www." or
 * without; any other stays as it is. Another port is another server.
 */
export function ownAddress(to: string, names: string[]): string {
  const [all = '', host = '', port = ''] = /^https?:\/\/([^/?#:]+)(:\d+)?(?=[/?#]|$)/i.exec(to) ?? [], name = bareName(host + port.replace(/^:(?:80|443)$/, ''));
  return names.some((x) => bareName(x) === name) ? to.slice(all.length).replace(/^\/*/, '/') : to;
}
