// <kz-video>: a silent loop, or with `controls` a player. The poster is a picture of the page like any other and keeps the place, so
// nothing moves when the video comes. The loop waits in a <template>, which loads nothing: site.js takes it out (motion-js.ts).
import { mediaItem, mediaSrc, isRaster, variantUrl, variantWidths, VARIANT_FORMATS } from '../core/media.js';
import type { MediaItem } from '../core/schema.js';
import { absUrl, escAttr, prune } from '../core/util.js';
import { isVideo, PHONE, VIDEO_TYPES } from '../core/video.js';
import { t } from '../i18n/index.js';
import { imgHtml, type RenderCtx } from './expand.js';

/** A bigger file in the first view keeps a phone busy for seconds: validate names it. */
export const HEAVY_VIDEO = 4 * 1024 * 1024;
/** Chromium paints a player without a poster grey. With an empty one the picture behind it shows, in the size and format for the screen, and lazily. */
const NOTHING = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
const MB = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);

/** The mobile poster for the <picture> of the other one: its sizes in AVIF and WebP, then the file itself. */
function phoneSources(ctx: RenderCtx, src: string, item: MediaItem | undefined): string {
  const widths = item && ctx.canTransform && isRaster(item.mime) ? variantWidths(item.width) : [];
  return [
    ...VARIANT_FORMATS.filter(() => widths.length).map((fmt) => `<source media="${PHONE}" type="image/${fmt}" srcset="${widths.map((w) => `${variantUrl(item!.sha, w, fmt)} ${w}w`).join(', ')}" sizes="100vw">`),
    `<source media="${PHONE}" srcset="${escAttr(mediaSrc(ctx.data, src))}">`,
  ].join('');
}

export function videoHtml(ctx: RenderCtx, attrs: { name: string; value: string }[]): string {
  const a = new Map(attrs.map((x) => [x.name, x.value.trim()]));
  const get = (name: string) => a.get(name) || undefined;
  const d = ctx.data;
  const files: { item: MediaItem; src: string; phone: boolean }[] = [];
  for (const phone of [true, false]) for (const type of ['webm', 'mp4']) {
    const name = phone ? `mobile-${type}` : type;
    const src = get(name);
    const item = src ? mediaItem(d, src) : undefined;
    if (!src) continue;
    if (!item) ctx.warnings.push({ code: 'video_missing', message: `<kz-video ${name}="${src}">: there is no such file in the media library.` });
    else if (item.mime !== VIDEO_TYPES[type]) ctx.warnings.push({ code: 'video_missing', message: `<kz-video ${name}="${src}">: the file is ${item.mime}, not ${VIDEO_TYPES[type]}.` });
    else files.push({ item, src: mediaSrc(d, src), phone });
  }
  const named = get('mp4') ?? get('webm') ?? get('mobile-mp4') ?? get('mobile-webm');
  if (!named) ctx.warnings.push({ code: 'video_missing', message: '<kz-video> names no file: webm="/media/…webm", mp4="/media/…mp4" or both.' });
  const poster = get('poster'), phonePoster = get('mobile-poster');
  if (!poster) ctx.warnings.push({ code: 'video_no_poster', message: `The video ${named ?? ''} has no poster: its place is empty until it plays, and stays empty with reduced motion, Save-Data and without JavaScript.` });
  const player = a.has('controls');
  if (!player && !ctx.below) for (const { item } of files) if (item.size > HEAVY_VIDEO) ctx.warnings.push({ code: 'video_heavy', message: `The video ${item.path} in the first view has ${MB(item.size)} MB.` });

  // The place of the video: as written, else the size of the poster, else that of the film.
  const sizeOf = (phone: boolean) => {
    const src = phone ? phonePoster : poster;
    const of = [src ? mediaItem(d, src) : undefined, files.find((f) => f.phone === phone && f.item.width)?.item].find((x) => x?.width && x.height);
    return of && `${of.width}/${of.height}`;
  };
  const [w, h] = [Number(get('width')), Number(get('height'))];
  const ratio = w > 0 && h > 0 ? `${w}/${h}` : sizeOf(false) ?? sizeOf(true) ?? '16/9';
  const phoneRatio = sizeOf(true);
  const style = `--kz-v:${ratio}${phoneRatio && phoneRatio !== ratio ? `;--kz-vm:${phoneRatio}` : ''}`;

  const title = get('title');
  const label = title ?? get('alt');
  let picture = '';
  if (poster) {
    // The name of a player is on the player itself, so its poster has none; a loop has only the poster to tell what is seen.
    const own = { src: poster, alt: player ? '' : a.get('alt'), sizes: get('sizes'), 'data-kz-priority': get('data-kz-priority') };
    picture = imgHtml(ctx, Object.entries(own).flatMap(([name, value]) => (value === undefined ? [] : [{ name, value }])));
    if (phonePoster) {
      const sources = phoneSources(ctx, phonePoster, mediaItem(d, phonePoster));
      if (!mediaItem(d, phonePoster)) ctx.warnings.push({ code: 'image_missing', message: `No media file ${phonePoster}` });
      picture = picture.startsWith('<picture>') ? picture.replace('<picture>', () => '<picture>' + sources) : `<picture>${sources}${picture}</picture>`;
    }
  }
  const sources = files.map((f) => `<source${f.phone ? ` media="${PHONE}"` : ''} src="${escAttr(f.src)}" type="${f.item.mime}">`).join('');
  const head = `<div${get('id') ? ` id="${escAttr(get('id')!)}"` : ''} class="${escAttr(['kz-video', get('class')].filter(Boolean).join(' '))}" style="${escAttr(style)}"`;
  if (player) {
    if (!label) ctx.warnings.push({ code: 'video_no_name', message: `The player of ${named ?? 'a video'} has no name for screen readers.` });
    const film = files.find((f) => !f.phone && f.item.mime === VIDEO_TYPES.mp4) ?? files.find((f) => !f.phone) ?? files[0];
    if (title && film) (ctx.videos ??= []).push({ name: title, description: get('alt') ?? title, poster: poster && mediaSrc(d, poster), src: film.src, uploaded: film.item.createdAt });
    return `${head}>${picture}<video controls playsinline preload="none"${picture && ` poster="${NOTHING}"`}${label ? ` aria-label="${escAttr(label)}"` : ''}>${sources}</video></div>`;
  }
  if (!files.some((f) => isVideo(f.item.mime))) return `${head}>${picture}</div>`;
  return `${head} data-kz-video>${picture}<template><video muted loop playsinline tabindex="-1" aria-hidden="true" disablepictureinpicture>${sources}</video></template>`
    + `<button type="button" class="kz-video-btn" hidden aria-label="${escAttr(t(ctx.locale, 'video.pause'))}" data-play="${escAttr(t(ctx.locale, 'video.play'))}"></button></div>`;
}

/** A player with a title, for search engines. A loop is decoration and gets no such record. */
export interface VideoRecord { name: string; description: string; poster?: string; src: string; uploaded: string }
export const videoLd = (v: VideoRecord, origin: string) => prune({
  '@context': 'https://schema.org', '@type': 'VideoObject', name: v.name, description: v.description,
  thumbnailUrl: v.poster && absUrl(origin, v.poster), contentUrl: absUrl(origin, v.src), uploadDate: v.uploaded,
});
