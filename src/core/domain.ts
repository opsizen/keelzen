// Which of its domains is the address of a website. The admin goes by the same rule, so this file brings nothing else along.

/** settings.primaryDomain when it is one of `domains`, which only an admin sets, else the first of them; undefined without any. */
export const mainDomain = (domains: string[], settings?: { primaryDomain?: unknown }): string | undefined => domains.find((d) => d === settings?.primaryDomain) ?? domains[0];
