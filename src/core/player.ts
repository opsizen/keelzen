// Films in a text: the address that somebody copied → the player, and the markup that stands for it in a text.
import { escAttr } from './util.js';

/** The player of YouTube or Vimeo for the address of a film there, which sets no cookies before somebody plays it where there is a choice. */
export function videoOf(address: string): string | undefined {
  let u: URL;
  try { u = new URL(address.startsWith('//') ? 'https:' + address : address); } catch { return undefined; }
  const host = u.hostname.replace(/^(?:www|m|music)\./, ''), parts = u.pathname.split('/').filter(Boolean);
  if (/^(?:youtube\.com|youtube-nocookie\.com|youtu\.be)$/.test(host)) {
    const id = host === 'youtu.be' ? parts[0] : /^(?:embed|v|shorts|live)$/.test(parts[0] ?? '') ? parts[1] : u.searchParams.get('v');
    const film = id && id !== 'videoseries' && /^[\w-]{6,20}$/.test(id) ? id : undefined, list = u.searchParams.get('list');
    if (!film && !list) return undefined;
    const from = /^(?:(\d+)h)?(?:(\d+)m)?(\d+)s?$/.exec(u.searchParams.get('start') ?? u.searchParams.get('t') ?? '');
    const start = from ? Number(from[1] ?? 0) * 3600 + Number(from[2] ?? 0) * 60 + Number(from[3]) : 0;
    const q = new URLSearchParams({ ...(film ? {} : { list: list! }), ...(start ? { start: String(start) } : {}) }).toString();
    return `https://www.youtube-nocookie.com/embed/${film ?? 'videoseries'}${q && `?${q}`}`;
  }
  const at = /^(?:player\.)?vimeo\.com$/.test(host) ? parts.findIndex((p) => /^\d{5,}$/.test(p)) : -1;
  if (at < 0) return undefined;
  const key = u.searchParams.get('h') ?? (/^[0-9a-f]{8,}$/.test(parts[at + 1] ?? '') ? parts[at + 1] : undefined);
  return `https://player.vimeo.com/video/${parts[at]}${key ? `?h=${key}` : ''}`;
}

/** A player from videoOf. `title`: what the film shows, for who cannot see it. */
export const playerHtml = (src: string, title: string): string => `<div class="kz-media ratio-16x9"><iframe src="${escAttr(src)}" title="${escAttr(title)}" loading="lazy" allowfullscreen></iframe></div>`;
/** A film that is a file of the website. */
export const filmHtml = (src: string, title: string, poster?: string): string => `<kz-video ${/\.webm$/i.test(src) ? 'webm' : 'mp4'}="${escAttr(src)}"${poster ? ` poster="${escAttr(poster)}"` : ''} controls title="${escAttr(title)}"></kz-video>`;
