// Images port on Node: sharp (AVIF/WebP variants) or a passthrough adapter (no transforms; pages use plain <img>).
import type { ImageFormat, ImageInfo, Images } from '../../core/ports.js';
import { probeHeader } from '../../core/media.js';
import { PassthroughImages } from '../passthrough-images.js';

type Sharp = typeof import('sharp').default;

export class SharpImages implements Images {
  readonly canTransform = true;
  constructor(private readonly sharp: Sharp) {
    // Each variant is its own pipeline reading from a buffer: libvips' operation cache only holds memory here.
    (sharp as any).cache(false);
  }
  async probe(body: Uint8Array): Promise<ImageInfo | null> {
    try {
      const m = await (this.sharp as any)(body).metadata();
      const rot = (m.orientation ?? 1) >= 5;
      const width = (rot ? m.height : m.width) ?? 0;
      const height = (rot ? m.width : m.height) ?? 0;
      return width && height ? { width, height, format: m.format ?? 'unknown' } : null;
    } catch {
      return probeHeader(body);
    }
  }
  async resize(body: Uint8Array, opts: { width: number; format: ImageFormat; quality?: number; icon?: boolean }): Promise<Uint8Array | null> {
    let input: Record<string, unknown> = {};
    if (opts.icon && new TextDecoder().decode(body.subarray(0, 256)).trimStart().startsWith('<')) {
      // Rasterize SVG at about twice the target size (72 dpi = intrinsic size; a big viewBox at high dpi exceeds pixel limits).
      const m = await (this.sharp as any)(body).metadata();
      const dim = Math.max(m.width ?? opts.width, m.height ?? opts.width, 1);
      input = { density: Math.min(2400, Math.max(1, (72 * opts.width * 2) / dim)) };
    }
    const pipe = opts.icon
      ? (this.sharp as any)(body, input).rotate().resize({ width: opts.width, height: opts.width, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      : (this.sharp as any)(body).rotate().resize({ width: opts.width, withoutEnlargement: true });
    const q = opts.quality;
    const out = opts.format === 'avif' ? pipe.avif({ quality: q ?? 52, effort: 3 })
      : opts.format === 'webp' ? pipe.webp({ quality: q ?? 78 })
        : opts.format === 'png' ? pipe.png() : pipe.jpeg({ quality: q ?? 80, mozjpeg: true });
    return new Uint8Array(await out.toBuffer());
  }
}

/** sharp when installed (and not disabled), otherwise passthrough. */
export async function loadImages(mode: 'sharp' | 'none' = 'sharp'): Promise<Images> {
  if (mode === 'none') return new PassthroughImages();
  try {
    const mod = await import('sharp');
    return new SharpImages((mod as any).default ?? mod);
  } catch {
    return new PassthroughImages();
  }
}
