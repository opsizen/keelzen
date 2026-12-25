// Sizes of pictures: AVIF and WebP in several widths, made through the Images port and stored in Blob, each once. Nobody waits for one: who asks for
// a size that is not there gets the best file that is, and the size is made behind the answer. One at a time, first those that somebody asked
// for, then those that a server makes in advance (render/ahead.ts).
import type { ImageFormat } from './ports.js';
import type { MediaItem } from './schema.js';
import type { Platform } from './platform.js';
import type { Site } from './site.js';
import { middleWidth, sniff, variantKey, variantsOf, variantUrl, variantWidths, VARIANT_FORMATS } from './media.js';
import { readOriginal } from './originals.js';

export interface Size { site: Site; item: MediaItem; width: number; fmt: ImageFormat }

/** A size that could not be made is not tried again for so long (ms): the file is broken, or Cloudflare makes no more this month. */
const REST_MS = 3600_000;

export class Sizes {
  /** In the order in which they were asked for; the one that is being made is the first. */
  private readonly asked = new Map<string, Size>();
  /** Until when a size is not tried again. */
  private readonly failed = new Map<string, number>();
  private working = false;
  /** Gives the next size to make in advance; undefined: there is none. */
  ahead?: () => Promise<Size | undefined>;

  constructor(private readonly platform: Platform) {}

  keyOf(s: Size): string {
    return variantKey(s.site.slug, s.item.sha, s.width, s.fmt);
  }

  /** The bytes of a size, if it is there. */
  async stored(s: Size): Promise<Uint8Array | null> {
    return (await this.platform.ports.blob.get(this.keyOf(s)))?.body ?? null;
  }

  /** The address of what stands in for a size that is not there: the smallest file that is, as wide or wider, which whoever takes the format can show. */
  async standIn({ site: { slug }, item, width, fmt }: Size): Promise<string> {
    const there = new Set(await this.platform.ports.blob.list(variantsOf(slug, item.sha)));
    for (const w of variantWidths(item).filter((x) => x >= width))
      for (const f of fmt === 'avif' ? VARIANT_FORMATS : [fmt]) if (there.has(variantKey(slug, item.sha, w, f))) return variantUrl(item.sha, w, f);
    return `/media/${item.path}?v=${item.sha.slice(0, 16)}`;
  }

  /** Makes a size that somebody asked for, behind the answer. */
  ask(s: Size): void {
    const key = this.keyOf(s);
    if (!this.platform.ports.images.canTransform || this.asked.has(key) || (this.failed.get(key) ?? 0) > this.platform.now().getTime()) return;
    this.asked.set(key, s);
    this.go();
  }

  /** A picture was uploaded. Where nothing is made in advance, one size of the middle is made now, so that the first phone does not load the original. */
  came(site: Site, item: MediaItem): void {
    const width = this.platform.ports.images.counted && middleWidth(item);
    if (width) this.ask({ site, item, width, fmt: 'avif' });
  }

  /** Goes on with what there is to make. */
  go(): void {
    if (this.working) return;
    this.working = true;
    this.platform.ports.runner.defer('picture-sizes', async () => {
      const first = (): Size | undefined => this.asked.values().next().value;
      try {
        for (let s; (s = first() ?? (await this.ahead?.()) ?? first()); this.asked.delete(this.keyOf(s))) await this.behind(s);
      } finally {
        this.working = false;
      }
    });
  }

  private async behind(s: Size): Promise<void> {
    const key = this.keyOf(s);
    let why: unknown = 'the file is gone, or the host makes no size of it';
    try {
      if ((await this.platform.ports.blob.has(key)) || (await this.make(s, true))) return;
    } catch (e) {
      why = e;
    }
    if (!this.platform.has(s.site)) return; // deleted meanwhile
    this.failed.set(key, this.platform.now().getTime() + REST_MS);
    this.platform.log('warn', 'a size of a picture was not made; visitors get the original', { site: s.site.slug, path: s.item.path, width: s.width, format: s.fmt, error: String((why as Error)?.message ?? why) });
  }

  /** Makes a size and stores it. null: the host cannot make it, or the original is gone. `behind`: nobody waits for it. */
  async make(s: Size, behind = false): Promise<Uint8Array | null> {
    const { blob, images } = this.platform.ports, { site, item, width, fmt } = s;
    if (!images.canTransform) return null;
    const orig = await readOriginal(this.platform, site.slug, item);
    if (!orig) return null;
    const out = await images.resize(orig.body, { width, format: fmt, quality: fmt === 'avif' ? 52 : 78, behind });
    // The website may have been deleted meanwhile, and another one made under its name: its files must stay gone.
    if (out && this.platform.has(site)) await blob.put(this.keyOf(s), out, { contentType: sniff(out) ?? `image/${fmt}` });
    return out;
  }
}
