// What a picture stands on in the admin when light comes through it, like a logo. One of a middle tone can hardly be told from the greys that are
// behind the pictures, a yellow one not from the light ground of the mark in the menu, a dark one not from a dark field. It gets a plain plate then,
// the light or the dark one. Only the picture itself tells that, so it is measured once it is there.
import { luminance } from '../screens/shared';

type Rgb = [number, number, number];
/** Both are the same in the light and in the dark look, and every tone reads on one of them. */
const PLATES = ['var(--on-hull)', 'var(--hull-2)'];
const READS = 3, SIDE = 32;

/**
 * The contrast that at least half of a picture has to its ground; where that has several colours, like the greys, to the one it reads better on.
 * undefined for a picture that covers its ground. `pixels`: red, green, blue and cover of each.
 */
export function contrastOn(pixels: ArrayLike<number>, ground: Rgb[]): number | undefined {
  const behind = ground.map((x) => luminance(x) + 0.05), all: [contrast: number, cover: number][] = [];
  let through = 0, half = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const cover = pixels[i + 3]!;
    if (cover < 128) through++;
    if (!cover) continue;
    const light = luminance([pixels[i]!, pixels[i + 1]!, pixels[i + 2]!]) + 0.05;
    all.push([Math.max(...behind.map((x) => Math.max(x, light) / Math.min(x, light))), cover]);
    half += cover / 2;
  }
  // Round corners alone make no logo.
  if (through * 40 < pixels.length || !all.length) return undefined;
  return all.sort(([a], [b]) => b - a).find(([, cover]) => (half -= cover) <= 0)![0];
}

/** The colours behind it: of its own ground, or of the nearest one around it. */
function groundOf(img: Element): Rgb[] {
  for (let el: Element | null = img; el; el = el.parentElement) {
    const { backgroundImage, backgroundColor } = getComputedStyle(el), own = `${backgroundImage} ${backgroundColor}`.match(/rgb\([^)]+\)/g);
    if (own) return own.map((x) => x.match(/[\d.]+/g)!.map(Number) as Rgb);
  }
  return [[255, 255, 255]];
}

/** Gives the picture a plate when it needs one. In a field that shows the ground of the site itself (--ground) it stays as visitors see it. */
export function plate(img: HTMLImageElement): void {
  img.style.background = '';
  const paint = Object.assign(document.createElement('canvas'), { width: SIDE, height: SIDE }).getContext('2d', { willReadFrequently: true });
  if (!paint || getComputedStyle(img).getPropertyValue('--ground')) return;
  let pixels: ArrayLike<number>;
  try { paint.drawImage(img, 0, 0, SIDE, SIDE); pixels = paint.getImageData(0, 0, SIDE, SIDE).data; } catch { return; } // a picture of another website, which cannot be read
  const on = (ground: string) => { img.style.background = ground; return contrastOn(pixels, groundOf(img)); };
  if ((on('') ?? READS) >= READS) return;
  const [light, dark] = PLATES.map(on);
  img.style.background = PLATES[light! >= dark! ? 0 : 1]!;
}
