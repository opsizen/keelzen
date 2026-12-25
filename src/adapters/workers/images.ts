// Images port on Workers: the Cloudflare Images binding makes the AVIF/WebP sizes and the icon files. It fails when the free
// quota of the month is used up, among other reasons; then resize answers null and visitors get the original picture.
import type { ImageFormat, ImageInfo, Images, Ports } from '../../core/ports.js';
import { probeHeader, sniff } from '../../core/media.js';
import type { ImagesBinding } from './types.js';

const streamOf = (body: Uint8Array) => new Response(body as unknown as BodyInit).body!;

export class BindingImages implements Images {
  readonly canTransform = true;
  readonly counted = true;
  constructor(private readonly binding: ImagesBinding, private readonly log: NonNullable<Ports['log']>) {}

  async probe(body: Uint8Array): Promise<ImageInfo | null> {
    const own = probeHeader(body);
    // Only AVIF headers are not read here.
    if (own || sniff(body) !== 'image/avif') return own;
    try {
      const i = await this.binding.info(streamOf(body));
      return i.width && i.height ? { width: i.width, height: i.height, format: 'avif' } : null;
    } catch (e) {
      this.log('warn', 'Cloudflare Images could not read a picture', { error: String((e as Error)?.message ?? e) });
      return null;
    }
  }

  async resize(body: Uint8Array, opts: { width: number; format: ImageFormat; quality?: number; icon?: boolean }): Promise<Uint8Array | null> {
    // Cloudflare Images passes SVG through without making a bitmap of it.
    if (sniff(body) === 'image/svg+xml') return null;
    try {
      const out = await this.binding.input(streamOf(body))
        .transform(opts.icon ? { width: opts.width, height: opts.width, fit: 'pad', background: 'rgba(0,0,0,0)' } : { width: opts.width, fit: 'scale-down' })
        .output({ format: `image/${opts.format}`, ...(opts.quality ? { quality: opts.quality } : {}) });
      return new Uint8Array(await out.response().arrayBuffer());
    } catch (e) {
      this.log('warn', 'Cloudflare Images made no picture; visitors get the original', { width: opts.width, format: opts.format, error: String((e as Error)?.message ?? e) });
      return null;
    }
  }
}
