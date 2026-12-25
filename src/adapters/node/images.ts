// Images port on Node: sharp (AVIF/WebP variants) or a passthrough adapter (no transforms; pages use plain <img>).
import type { ImageInfo, Images } from '../../core/ports.js';
import { probeHeader } from '../../core/media.js';
import { PassthroughImages } from '../passthrough-images.js';
import { Encoder, encode, loadSharp, type Sharp } from './encoder.js';

export class SharpImages implements Images {
  readonly canTransform = true;
  readonly encoder = new Encoder();
  constructor(private readonly sharp: Sharp) {}
  async probe(body: Uint8Array): Promise<ImageInfo | null> {
    try {
      const m = await this.sharp(body).metadata();
      const rot = (m.orientation ?? 1) >= 5;
      const width = (rot ? m.height : m.width) ?? 0;
      const height = (rot ? m.width : m.height) ?? 0;
      return width && height ? { width, height, format: m.format ?? 'unknown' } : null;
    } catch {
      return probeHeader(body);
    }
  }
  async resize(body: Uint8Array, opts: Parameters<Images['resize']>[1]): Promise<Uint8Array | null> {
    if (opts.behind && !this.encoder.refused) {
      try {
        return await this.encoder.resize(body, opts);
      } catch (e) {
        if (!this.encoder.refused) throw e;
      }
    }
    return encode(this.sharp, body, opts);
  }
}

/** sharp when installed (and not disabled), otherwise passthrough. */
export async function loadImages(mode: 'sharp' | 'none' = 'sharp'): Promise<Images> {
  if (mode === 'none') return new PassthroughImages();
  try {
    return new SharpImages(await loadSharp());
  } catch {
    return new PassthroughImages();
  }
}
