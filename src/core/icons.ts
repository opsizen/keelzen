// Inline SVG icons (lucide) for <kz-icon name="phone">, plus a few simple brand marks lucide no longer ships.
import { ICONS } from '../generated/icons.js';
import { escAttr } from './util.js';

const BRAND: Record<string, string> = {
  facebook: '<path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/>',
  youtube: '<rect x="2" y="5" width="20" height="14" rx="4"/><path d="m10 9 5 3-5 3z"/>',
  instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5h.01"/>',
  tiktok: '<path d="M9 12a4 4 0 1 0 4 4V3a5 5 0 0 0 5 5"/>',
  linkedin: '<path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z"/><rect x="2" y="9" width="4" height="12"/><circle cx="4" cy="4" r="2"/>',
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

/** Icon for a social profile link, by domain; unknown → "globe". */
export function socialIcon(href: string): { icon: string; label: string } {
  const h = /^https?:\/\/(?:www\.|m\.)?([^/]+)/.exec(href)?.[1]?.toLowerCase() ?? '';
  if (/(^|\.)facebook\.com$|(^|\.)fb\.com$/.test(h)) return { icon: 'facebook', label: 'Facebook' };
  if (/(^|\.)youtube\.com$|^youtu\.be$/.test(h)) return { icon: 'youtube', label: 'YouTube' };
  if (/(^|\.)instagram\.com$/.test(h)) return { icon: 'instagram', label: 'Instagram' };
  if (/(^|\.)tiktok\.com$/.test(h)) return { icon: 'tiktok', label: 'TikTok' };
  if (/(^|\.)linkedin\.com$/.test(h)) return { icon: 'linkedin', label: 'LinkedIn' };
  if (/(^|\.)yelp\.com$/.test(h)) return { icon: 'yelp', label: 'Yelp' };
  if (/(^|\.)google\.com$|^g\.page$/.test(h)) return { icon: 'google', label: 'Google' };
  return { icon: 'globe', label: h || 'Link' };
}

/** Inline SVG; unknown icon → empty string (validate reports it). */
export function icon(name: string, opts: { class?: string; label?: string } = {}): string {
  const body = inner(name);
  if (body === undefined) return '';
  const cls = ['kz-i', opts.class].filter(Boolean).join(' ');
  const a11y = opts.label ? `role="img" aria-label="${escAttr(opts.label)}"` : 'aria-hidden="true"';
  return `<svg class="${escAttr(cls)}" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${a11y}>${body}</svg>`;
}
