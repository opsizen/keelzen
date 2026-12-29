// Site icon (settings.icon, a PNG or SVG in media): favicon, Apple touch icon and web app manifest icons, made once per
// size through the Images port and stored next to the image variants. Without transforms the original file is served.
import type { Platform } from './platform.js';
import type { SiteData } from './site.js';
import { mediaUrl } from './media.js';
import { readOriginal } from './originals.js';
import { pick } from '../i18n/index.js';

/** Public icon files and their pixel size. */
export const ICON_FILES: Record<string, number> = { '/favicon.ico': 48, '/apple-touch-icon.png': 180, '/_kz/icon-192.png': 192, '/_kz/icon-512.png': 512 };
export const MANIFEST_PATH = '/site.webmanifest';

/** Media path of the site icon ("brand/icon.svg"), or undefined when not set. */
export const iconMediaPath = (d: Pick<SiteData, 'settings'>) => d.settings.icon?.replace(/^\/media\//, '');

/** <link> tags of the icon for the document head, without the manifest. */
export function iconTags(d: Pick<SiteData, 'settings' | 'media' | 'snapshotId'>): string[] {
  const path = iconMediaPath(d);
  const item = path ? d.media.get(path) : undefined;
  if (!item) return [];
  return [
    // A small SVG scales best; a big one (detailed logo) would cost more than the PNG.
    item.mime === 'image/svg+xml' && item.size <= 20_000 ? `<link rel="icon" href="${mediaUrl(item, d.snapshotId === null)}" type="image/svg+xml">` : '<link rel="icon" href="/_kz/icon-192.png" type="image/png" sizes="192x192">',
    '<link rel="icon" href="/favicon.ico" sizes="48x48">',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
  ];
}
/** The same with the manifest, for the pages of the site. */
export function iconLinks(d: Pick<SiteData, 'settings' | 'media' | 'snapshotId'>): string[] {
  const tags = iconTags(d);
  return tags.length ? [...tags, `<link rel="manifest" href="${MANIFEST_PATH}">`] : [];
}

/** Bytes of one icon file: a square PNG of the size (cached in Blob), or the original when the port cannot transform. */
export async function iconFile(platform: Platform, slug: string, d: Pick<SiteData, 'settings' | 'media'>, file: string): Promise<{ body: Uint8Array; type: string } | null> {
  const size = ICON_FILES[file];
  const path = iconMediaPath(d);
  const item = path ? d.media.get(path) : undefined;
  if (!size || !item) return null;
  const key = `sites/${slug}/variants/${item.sha.slice(0, 16)}/icon-${size}.png`;
  const hit = await platform.ports.blob.get(key);
  if (hit) return { body: hit.body, type: 'image/png' };
  const orig = await readOriginal(platform, slug, item);
  if (!orig) return null;
  if (platform.ports.images.canTransform) {
    const out = await platform.ports.images.resize(orig.body, { width: size, format: 'png', icon: true }).catch((e) => {
      platform.log('warn', 'site icon resize failed', { slug, path: item.path, size, error: String((e as Error)?.message ?? e) });
      return null;
    });
    if (out) {
      await platform.ports.blob.put(key, out, { contentType: 'image/png' });
      return { body: out, type: 'image/png' };
    }
  }
  return { body: orig.body, type: item.mime };
}

/** site.webmanifest (name, colors, icons). */
export function webManifest(d: Pick<SiteData, 'settings' | 'tokens'>): string {
  const s = d.settings;
  const short = s.name.length > 12 ? s.name.split(/\s+/).slice(0, 2).join(' ') : s.name;
  return JSON.stringify({
    name: s.name, short_name: short.slice(0, 24), description: pick(s.description, s.defaultLocale, s) || undefined,
    start_url: '/', display: 'browser', background_color: d.tokens.colors.surface, theme_color: d.tokens.colors.surface, lang: s.defaultLocale,
    icons: [{ src: '/_kz/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/_kz/icon-512.png', sizes: '512x512', type: 'image/png' }],
  }, null, 1) + '\n';
}
