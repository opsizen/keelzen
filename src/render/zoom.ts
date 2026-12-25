// The pictures in the text of an article open large. Nothing is put around a picture, so that every rule of a design still finds it and it stands where it
// always did: the server only says how large the file is (data-large) of one that a phone shows clearly smaller. The script (ZOOM_JS) makes a button of
// it while the screen really does. Without the script it is a picture. A link that the text itself puts around one opens the picture that it leads to.
import { childEls, getAttr } from '../core/html/ops.js';
import { mediaItem, mediaSrc } from '../core/media.js';
import type { MediaItem } from '../core/schema.js';
import { escAttr } from '../core/util.js';
import { onPage as t } from '../i18n/index.js';
import { LARGER, ZOOM_JS_PATH } from './assets.js';
import { closeForm, textOf, type RenderCtx } from './expand.js';

type Node = any;
type Attr = { name: string; value: string };

/** How wide the text is on a phone. */
const PHONE = 320;
/** The script puts the class on what opens, so nothing here may move a picture. Boxes that cut off what stands over their edge have the ring of the focus inside. */
const ZOOM_CSS = ':where(.kz-zoom img,img.kz-zoom){cursor:zoom-in}:where(.kz-media,.kz-avatar,.kz-gallery,.kz-card.flush) img:focus-visible{outline-offset:-3px}';

/** Whether pictures open large here: in a text that has it so, and not in a link or in what else answers to a click. */
export const opensLarge = (ctx: RenderCtx): boolean => !!ctx.zoom && !ctx.cardEntry && !ctx.inLink && !ctx.around?.some((x) => /^(?:a|button|summary|label)$/.test(x.name));

/** The size of a file for data-large; undefined when it is no picture of a known size. The page then has the window that it opens in. */
function sizeOf(ctx: RenderCtx, item: MediaItem | undefined): string | undefined {
  if (!item?.width || !item.height || !item.mime.startsWith('image/')) return undefined;
  (ctx.js ??= new Set()).add(ZOOM_JS_PATH);
  (ctx.css ??= new Set()).add(ZOOM_CSS);
  (ctx.overlays ??= new Map()).set('large', `<dialog class="kz-large" aria-label="${escAttr(t(ctx.locale, 'picture'))}" data-name="${escAttr(t(ctx.locale, 'enlarge_n'))}">${closeForm(ctx)}<button type="button" aria-label="${escAttr(t(ctx.locale, 'enlarge'))}"></button></dialog>`);
  return `${item.width} ${item.height}`;
}

/** The same for a picture of the text, as wide as the author wrote it: only when its file is clearly larger than a phone shows it. */
export const sizeToOpen = (ctx: RenderCtx, item: MediaItem | undefined, width = item?.width): string | undefined =>
  (item?.width && item.width >= LARGER * Math.min(width!, PHONE) ? sizeOf(ctx, item) : undefined);

const picturesIn = (n: Node): Node[] => childEls(n).flatMap((el) => (el.tagName === 'img' ? [el] : picturesIn(el)));
/** The attributes of a link of the text that holds a picture and nothing else, when it leads to a picture of the site. A drawing has any size, so a link to one stays what it is. */
export function pictureLink(ctx: RenderCtx, el: Node): Attr[] | undefined {
  const [img, more] = opensLarge(ctx) ? picturesIn(el) : [], item = img && !more && !textOf(el).trim() ? mediaItem(ctx.data, getAttr(el, 'href') ?? '') : undefined;
  const size = item?.mime === 'image/svg+xml' ? undefined : sizeOf(ctx, item);
  return size ? [...el.attrs.map((a: Attr) => (a.name === 'href' ? { ...a, value: mediaSrc(ctx.data, a.value) } : a)), { name: 'data-large', value: size }] : undefined;
}
