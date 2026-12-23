// The picture that apps and social networks show with a shared link. renderRoute takes the first one that they can show: the
// `seo.image` of the page or entry, the cover of an article, `seo.image` of the site settings, a big picture of the content.
import { isShareable, mediaItem, mediaSrc } from '../core/media.js';
import { absUrl, escAttr, prune } from '../core/util.js';
import type { SiteData } from '../core/site.js';
import { mediaAlt, type RenderCtx } from './expand.js';

export interface SharePicture { url: string; width?: number; height?: number; alt?: string }

/** Why an address is no share picture; undefined when it is one. */
export function shareProblem(d: SiteData, src: string): string | undefined {
  const only = 'apps and social networks show only PNG, JPEG, WebP and GIF';
  if (/^https?:\/\//.test(src)) return /\.(svgz?|avif)$/i.test(src.split(/[?#]/)[0]!) ? only : undefined;
  const item = mediaItem(d, src);
  if (!item) return 'there is no such file in the media library';
  return isShareable(item.mime) ? undefined : only;
}

/** The first of `set` that can be shared, else the first big picture that the page showed while it was rendered. */
export function sharePicture(ctx: RenderCtx, origin: string, set: (string | undefined)[]): SharePicture | undefined {
  const d = ctx.data;
  const src = set.find((x) => x && !shareProblem(d, x));
  const found = src ? { src, alt: undefined } : ctx.picture;
  if (!found) return undefined;
  const item = mediaItem(d, found.src);
  const size = item?.width && item.height ? { width: item.width, height: item.height } : {};
  return prune({ url: absUrl(origin, mediaSrc(d, found.src))!, ...size, alt: found.alt || (item && mediaAlt(item, ctx.locale)) });
}

/** <meta> tags of the picture. og:image:… belong to the og:image before them. */
export function shareTags(p?: SharePicture): string[] {
  // The large card of X needs 300 × 157 pixels; a smaller picture stands beside the text.
  const large = p && (p.width ?? 300) >= 300 && (p.height ?? 157) >= 157;
  return [
    ...(p ? [`<meta property="og:image" content="${escAttr(p.url)}">`] : []),
    ...(p?.width ? [`<meta property="og:image:width" content="${p.width}">`, `<meta property="og:image:height" content="${p.height}">`] : []),
    ...(p?.alt ? [`<meta property="og:image:alt" content="${escAttr(p.alt)}">`] : []),
    `<meta name="twitter:card" content="${large ? 'summary_large_image' : 'summary'}">`,
  ];
}
