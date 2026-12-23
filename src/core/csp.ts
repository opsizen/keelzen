// Content Security Policy of the public pages: the same rules for a running server (http/app.ts) and a static copy (export/static.ts).

/** Third-party analytics the host injects into every page and the CSP must allow. */
export type Analytics = 'cloudflare' | 'none';
/** Cloudflare Web Analytics: the beacon script it injects and the endpoint the beacon posts to (/cdn-cgi/rum). */
const CLOUDFLARE_ANALYTICS = { script: 'https://static.cloudflareinsights.com', connect: 'https://cloudflareinsights.com' } as const;

/** The setting KEELZEN_ANALYTICS. Whoever sets it to anything but "cloudflare" wants no counter; unset, the runtime decides. */
export const analyticsOf = (value: string | undefined, unset: Analytics): Analytics => ((value ?? unset).trim() === 'cloudflare' ? 'cloudflare' : 'none');

/** CSP of public pages: same-origin scripts and connections, plus the injected analytics beacon when asked. */
export function pageCsp(analytics: Analytics = 'none'): string {
  const cf = analytics === 'cloudflare';
  return [
    "default-src 'self'",
    "img-src 'self' data: https:",
    cf ? `script-src 'self' ${CLOUDFLARE_ANALYTICS.script}` : "script-src 'self'",
    ...(cf ? [`connect-src 'self' ${CLOUDFLARE_ANALYTICS.connect}`] : []),
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    'frame-src https:',
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
  ].join('; ');
}
