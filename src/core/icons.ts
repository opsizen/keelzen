// Inline SVG icons (lucide) for <kz-icon name="phone">, plus a few simple brand marks lucide no longer ships: `github` is from its
// version 0.460 (ISC license), the others are drawn for Keelzen in the same style. The mark of X is `x-twitter`; `x` is the cross.
import { ICONS } from '../generated/icons.js';
import { escAttr } from './util.js';

const BRAND: Record<string, string> = {
  facebook: '<path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/>',
  youtube: '<rect x="2" y="5" width="20" height="14" rx="4"/><path d="m10 9 5 3-5 3z"/>',
  instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5h.01"/>',
  tiktok: '<path d="M9 12a4 4 0 1 0 4 4V3a5 5 0 0 0 5 5"/>',
  linkedin: '<path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z"/><rect x="2" y="9" width="4" height="12"/><circle cx="4" cy="4" r="2"/>',
  github: '<path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/>',
  'x-twitter': '<path d="M4 4h4.3L20 20h-4.3z"/><path d="m4 20 6.6-6.9"/><path d="m13.4 10.9 6.6-6.9"/>',
  mastodon: '<path d="M20.5 8.6c0-3.4-2.2-4.9-5-5.2a32 32 0 0 0-7 0c-2.8.3-5 1.8-5 5.2 0 3.5 0 6.5 1.3 8.9 1.5 2.8 6 3.7 10.7 2.5v-2.4c-3.3.7-6.7.4-7.2-2.3 3 .6 6 .7 8.7.1 2.6-.6 3.5-2.8 3.5-6.8z"/><path d="M8 12V8.9a2 2 0 0 1 4 0V11"/><path d="M12 8.9a2 2 0 0 1 4 0V12"/>',
  bluesky: '<path d="M12 11C10.6 8.2 7.7 5.2 5.2 4 3.5 3.2 2.5 3.7 2.5 5.7c0 1.3.5 4.3.9 5.5.7 2.2 2.8 2.9 5 2.6-3 .6-4.2 2.2-2.3 4.3 3 3.3 5 .3 5.9-2.6.9 2.9 2.9 5.9 5.9 2.6 1.9-2.1.7-3.7-2.3-4.3 2.2.3 4.3-.4 5-2.6.4-1.2.9-4.2.9-5.5 0-2-1-2.5-2.7-1.7C16.3 5.2 13.4 8.2 12 11z"/>',
  discord: '<path d="M8.5 5.2C7 5.4 5.6 5.9 4.7 6.4 2.9 9.3 2.1 13 2.3 16.9c1.5 1.2 3.2 1.9 5 2.3l1.3-2.3c2.2.6 4.6.6 6.8 0l1.3 2.3c1.8-.4 3.5-1.1 5-2.3.2-3.9-.6-7.6-2.4-10.5-.9-.5-2.3-1-3.8-1.2l-.8 1.5a14 14 0 0 0-5.4 0z"/><path d="M9 12.5h.01"/><path d="M15 12.5h.01"/>',
  zalo: '<path d="M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H3l.9-3A4 4 0 0 1 3 17V7a4 4 0 0 1 4-4z"/><path d="M8.5 8h7l-7 8h7"/>',
  yelp: '<path d="M12 2v9"/><path d="m12 11 7-3"/><path d="m12 11 5 6"/><path d="m12 11-5 6"/><path d="m12 11-7-3"/>',
  google: '<path d="M21 12.2c0-.7-.1-1.3-.2-1.9H12v3.6h5a4.3 4.3 0 0 1-1.9 2.8v2.3h3A9 9 0 0 0 21 12.2z"/><path d="M12 21a8.9 8.9 0 0 0 6.1-2.2l-3-2.3A5.5 5.5 0 0 1 6.9 13.6H3.8V16A9 9 0 0 0 12 21z"/><path d="M6.9 13.6a5.4 5.4 0 0 1 0-3.4V7.8H3.8a9 9 0 0 0 0 8.1z"/><path d="M12 6.6a4.9 4.9 0 0 1 3.4 1.3l2.6-2.6A8.7 8.7 0 0 0 12 3a9 9 0 0 0-8.2 4.8l3.1 2.4A5.4 5.4 0 0 1 12 6.6z"/>',
};

const inner = (name: string): string | undefined => BRAND[name] ?? (/^[a-z0-9-]+$/.test(name) ? ICONS[name] : undefined);
export const iconExists = (name: string) => inner(name) !== undefined;

export function iconNames(q?: string, limit = 200): string[] {
  const all = [...Object.keys(BRAND), ...Object.keys(ICONS)];
  const needle = q?.toLowerCase().trim();
  return (needle ? all.filter((n) => n.includes(needle)) : all).slice(0, limit);
}

/** Networks by the host of a profile address: icon, name, host. */
const NETWORKS: [icon: string, label: string, host: RegExp][] = [
  ['facebook', 'Facebook', /(^|\.)(facebook\.com|fb\.com|fb\.me)$/],
  ['youtube', 'YouTube', /(^|\.)(youtube\.com|youtu\.be)$/],
  ['instagram', 'Instagram', /(^|\.)instagram\.com$/],
  ['tiktok', 'TikTok', /(^|\.)tiktok\.com$/],
  ['linkedin', 'LinkedIn', /(^|\.)linkedin\.com$/],
  ['github', 'GitHub', /(^|\.)github\.com$/],
  ['x-twitter', 'X', /(^|\.)(x\.com|twitter\.com)$/],
  ['bluesky', 'Bluesky', /(^|\.)(bsky\.app|bsky\.social)$/],
  ['discord', 'Discord', /(^|\.)(discord\.com|discord\.gg|discordapp\.com)$/],
  ['zalo', 'Zalo', /(^|\.)zalo\.me$/],
  // Everybody can run a Mastodon server: those with the usual names, and big ones with a name of their own.
  ['mastodon', 'Mastodon', /(^|\.)(mastodon|mstdn)\.|^(mastodonapp\.uk|mastodontech\.de|mas\.to|masto\.ai|fosstodon\.org|hachyderm\.io|infosec\.exchange|universeodon\.com|techhub\.social|chaos\.social|mindly\.social|troet\.cafe)$/],
  ['yelp', 'Yelp', /(^|\.)yelp\.com$/],
  ['google', 'Google', /(^|\.)google\.com$|^g\.page$/],
];

/** Icon and name for a social profile link; a network that is not known has the globe and its host name. */
export function socialIcon(href: string): { icon: string; label: string } {
  const h = /^https?:\/\/(?:[^/?#@]*@)?(?:www\.|m\.)?([^/?#:]+)/i.exec(href)?.[1]?.toLowerCase() ?? '';
  const known = NETWORKS.find(([, , host]) => host.test(h));
  return known ? { icon: known[0], label: known[1] } : { icon: 'globe', label: h || 'Link' };
}

/** Inline SVG; unknown icon → empty string (validate reports it). */
export function icon(name: string, opts: { class?: string; label?: string } = {}): string {
  const body = inner(name);
  if (body === undefined) return '';
  const cls = ['kz-i', opts.class].filter(Boolean).join(' ');
  const a11y = opts.label ? `role="img" aria-label="${escAttr(opts.label)}"` : 'aria-hidden="true"';
  return `<svg class="${escAttr(cls)}" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${a11y}>${body}</svg>`;
}
