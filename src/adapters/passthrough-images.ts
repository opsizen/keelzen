// Images port without transforms, for any runtime: sizes come from the file headers and pages use plain <img>.
import type { ImageInfo, Images } from '../core/ports.js';
import { probeHeader } from '../core/media.js';

export class PassthroughImages implements Images {
  readonly canTransform = false;
  async probe(body: Uint8Array): Promise<ImageInfo | null> {
    return probeHeader(body);
  }
  async resize(): Promise<Uint8Array | null> {
    return null;
  }
}
