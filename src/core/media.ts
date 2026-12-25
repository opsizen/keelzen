// Media helpers that need no runtime: type sniffing, dimension probing from file headers, variant naming.
// Originals live in Blob at `sites/<slug>/media/<path>`, replaced ones at `sites/<slug>/originals/<sha>`; variants at `sites/<slug>/variants/<sha8>/<width>.<format>`.
import type { ImageFormat, ImageInfo } from './ports.js';
import type { MediaItem } from './schema.js';
import { tryDecode } from './util.js';
import { isVideo, probeVideo, sniffVideo, VIDEO_TYPES } from './video.js';

const MB = 1024 * 1024;
export const MAX_MEDIA_BYTES = 15 * MB;
/** Body cap of /api/cmd and /mcp unless the runtime sets a lower one: a 15 MB media file as base64 (20 MB) plus the JSON around it. */
export const MAX_API_BODY = 25 * MB;
/** Largest part of media.uploadChunk; as base64 it fits under the body cap of every runtime. */
export const MAX_PART_BYTES = 4 * MB;

/** Upload limits in whole MB, as told in tool texts and errors: one request body, and the biggest file that fits in it as base64. */
export const uploadLimits = (maxApiBody: number) => ({ bodyMB: Math.floor(maxApiBody / MB), fileMB: Math.min(MAX_MEDIA_BYTES / MB, Math.floor((maxApiBody * 0.75 - 64 * 1024) / MB)) });
export const VARIANT_WIDTHS = [480, 800, 1200, 1600, 2000];
export const VARIANT_FORMATS: ImageFormat[] = ['avif', 'webp'];

export const mediaKey = (slug: string, path: string) => `sites/${slug}/media/${path}`;
/** Files that were replaced, by hash (originals.ts). */
export const originalsPrefix = (slug: string) => `sites/${slug}/originals/`;
export const originalKey = (slug: string, sha: string) => originalsPrefix(slug) + sha;
/**
 * Public URL of an original on a page. Browsers and CDNs keep it for a day, so a picture that took the place of another one
 * says its hash. A draft view always does: the plain address shows the live picture.
 */
export const mediaUrl = (item: { path: string; sha: string; replaced?: boolean }, draft: boolean) => `/media/${item.path}${item.replaced || draft ? `?v=${item.sha.slice(0, 16)}` : ''}`;

type MediaView = { media: Map<string, MediaItem>; snapshotId: number | null };
/** The media item of an address as it is written in settings, fields and pages. */
export const mediaItem = (d: Pick<MediaView, 'media'>, src: string): MediaItem | undefined =>
  d.media.get(tryDecode(/^\/media\/(?!_v\/)([^?#]+)/.exec(src)?.[1] ?? '') ?? '');
/** mediaUrl for an address as it is written in settings, fields and CSS ("/media/a.jpg"). Any other address stays as it is. */
export function mediaSrc(d: MediaView, src: string): string {
  const m = /^\/media\/(?!_v\/)([^?#]+)(?:\?v=[0-9a-f]+)?(#.*)?$/.exec(src);
  const item = m ? d.media.get(tryDecode(m[1]!) ?? '') : undefined;
  return item ? mediaUrl(item, d.snapshotId === null) + (m![2] ?? '') : src;
}
/** mediaSrc for every picture that a stylesheet loads: url(/media/…), and image-set("/media/…"), which needs no url(). */
export function mediaCss(d: MediaView, css: string): string {
  const quoted = (s: string) => s.replace(/(["'])(\/media\/[^"']*)\1/g, (_, q: string, src: string) => q + mediaSrc(d, src) + q);
  return css
    .replace(/image-set\((?:[^()]|\([^()]*\))*\)/gi, quoted)
    .replace(/(url\(\s*)(["']?)(\/media\/[^"')\s]*)(?=\2\s*\))/gi, (_, open: string, q: string, src: string) => open + q + mediaSrc(d, src));
}
/**
 * A /media/… address that names its site. The host picks the library of an address, so a view on the host of another site (a
 * shared admin and its previews) has to say it; the server then asks for the preview access of that site. Other addresses stay.
 */
export const siteMedia = (src: string, site: string): string => fileQuery(src, { site });
/** Adds to the query of an address of a file of the site: a picture (/media/…), a script or a font (/_kz/site/…). Other addresses stay. */
export function fileQuery(src: string, add: { site?: string; ticket?: string }): string {
  const m = /^(\/(?:media|_kz\/site)\/[^?#]*)(?:\?([^#]*))?(#.*)?$/.exec(src);
  const more = Object.entries(add).flatMap(([k, v]) => (v ? [`${k}=${encodeURIComponent(v)}`] : []));
  return m && more.length && (isMediaAddress(m[1]!) || !m[1]!.startsWith('/media/')) ? `${m[1]}?${[...(m[2] ? [m[2]] : []), ...more].join('&')}${m[3] ?? ''}` : src;
}
/** Everything that is made from the pictures of a site. */
export const variantsPrefix = (slug: string) => `sites/${slug}/variants/`;
/** The sizes of one picture. */
export const variantsOf = (slug: string, sha: string) => `${variantsPrefix(slug)}${sha.slice(0, 16)}/`;
export const variantKey = (slug: string, sha: string, width: number, fmt: string) => `${variantsOf(slug, sha)}${width}.${fmt}`;
/** Public URL of a variant: /media/_v/<sha16>/<width>.<fmt> */
export const variantUrl = (sha: string, width: number, fmt: string) => `/media/_v/${sha.slice(0, 16)}/${width}.${fmt}`;

/** A media path: lowercase-ish file name segments, no traversal, with a known extension. */
export const validMediaPath = (p: string) => /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}(\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}){0,4}$/.test(p) && !p.split('/').some((s) => s === '..' || s === '.') && !p.startsWith('_v/');

export const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', pdf: 'application/pdf', ico: 'image/x-icon', ...VIDEO_TYPES,
};
export const extOf = (p: string) => (p.split('.').pop() ?? '').toLowerCase();
/**
 * Whether an address is one of the files: below /media/ what ends like a file, and the sizes of the pictures (/media/_v/…). Everything else there is free for pages,
 * because many a website has an article or a category called "media".
 */
export const isMediaAddress = (path: string): boolean => path.startsWith('/media/_v/') || (path.startsWith('/media/') && Object.hasOwn(MIME, extOf(tryDecode(path) ?? path)));

/** Detect the real type from magic bytes. */
export function sniff(b: Uint8Array): string | undefined {
  const s = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  if (b[0] === 0x89 && s(1, 3) === 'PNG') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (s(0, 4) === 'GIF8') return 'image/gif';
  if (s(0, 4) === 'RIFF' && s(8, 4) === 'WEBP') return 'image/webp';
  if (s(4, 4) === 'ftyp' && /avi[fs]/.test(s(8, 4))) return 'image/avif';
  const video = sniffVideo(b);
  if (video) return video;
  if (s(0, 5) === '%PDF-') return 'application/pdf';
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon';
  const head = new TextDecoder().decode(b.subarray(0, 1024)).trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return undefined;
}

/** Width/height from headers of PNG, GIF, JPEG, WebP, SVG, MP4 and WebM (fallback when the Images port cannot probe). */
export function probeHeader(b: Uint8Array): ImageInfo | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const type = sniff(b);
  try {
    const film = type && isVideo(type) ? probeVideo(b, type) : null;
    if (film) return { ...film, format: type!.slice('video/'.length) };
    if (type === 'image/png') return { width: dv.getUint32(16), height: dv.getUint32(20), format: 'png' };
    if (type === 'image/gif') return { width: dv.getUint16(6, true), height: dv.getUint16(8, true), format: 'gif' };
    if (type === 'image/webp') {
      const kind = String.fromCharCode(...b.subarray(12, 16));
      if (kind === 'VP8X') return { width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)), format: 'webp' };
      if (kind === 'VP8 ') return { width: dv.getUint16(26, true) & 0x3fff, height: dv.getUint16(28, true) & 0x3fff, format: 'webp' };
      if (kind === 'VP8L') { const n = dv.getUint32(21, true); return { width: (n & 0x3fff) + 1, height: ((n >> 14) & 0x3fff) + 1, format: 'webp' }; }
    }
    if (type === 'image/jpeg') {
      let o = 2;
      while (o < b.length) {
        if (b[o] !== 0xff) return null;
        const marker = b[o + 1]!;
        const len = dv.getUint16(o + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: dv.getUint16(o + 5), width: dv.getUint16(o + 7), format: 'jpeg' };
        o += 2 + len;
      }
    }
    if (type === 'image/svg+xml') {
      const text = new TextDecoder().decode(b.subarray(0, 4096));
      const tag = /<svg[^>]*>/i.exec(text)?.[0] ?? '';
      const num = (n: string) => Number(new RegExp(`\\s${n}=["']?([\\d.]+)`, 'i').exec(tag)?.[1]);
      let w = num('width'), h = num('height');
      const vb = /viewBox=["']?\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(tag);
      if ((!w || !h) && vb) { w = Number(vb[1]); h = Number(vb[2]); }
      return w && h ? { width: Math.round(w), height: Math.round(h), format: 'svg' } : null;
    }
  } catch {
    return null;
  }
  return null;
}

export const isRaster = (mime: string) => /^image\/(png|jpeg|webp|avif)$/.test(mime);

/** Pictures that apps and social networks show with a shared link. They show no SVG, and most of them no AVIF. */
export const SHARE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export const isShareable = (mime: string) => SHARE_TYPES.includes(mime);
/** A picture of the page itself is shared from this width on. A smaller one is an icon or a portrait, and is shown small. */
export const MIN_SHARE_WIDTH = 600;

/** The widths in which pages name a picture, from the smallest on. No others are made: one of a huge picture in full would take gigabytes of memory. */
export function variantWidths({ mime, width }: Pick<MediaItem, 'mime' | 'width'>): number[] {
  if (!width || !isRaster(mime)) return [];
  return [...VARIANT_WIDTHS.filter((w) => w < width), ...(width <= VARIANT_WIDTHS.at(-1)! ? [width] : [])];
}
/** The one of them that stands in best for the others: wide enough for every phone, and a small part of the original. */
export function middleWidth(item: Pick<MediaItem, 'mime' | 'width'>): number | undefined {
  const widths = variantWidths(item);
  return widths.find((w) => w >= 1200) ?? widths.at(-1);
}
