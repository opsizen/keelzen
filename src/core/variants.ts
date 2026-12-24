// Image variants: generated once on first request (or warmed after upload) through the Images port, stored in Blob.
// One generation per variant at a time; at most N transforms run concurrently so lazy requests cannot exhaust CPU.
import type { ImageFormat } from './ports.js';
import type { MediaItem } from './schema.js';
import type { Platform } from './platform.js';
import { sniff, variantKey } from './media.js';
import { readOriginal } from './originals.js';

/** By installation: a second one in the same process, as in the tests, has the same keys and other files. */
const inflight = new WeakMap<Platform, Map<string, Promise<Uint8Array | null>>>();
const gate = { max: 2, running: 0, waiting: [] as (() => void)[] };

async function gated<T>(fn: () => Promise<T>): Promise<T> {
  if (gate.running >= gate.max) await new Promise<void>((r) => gate.waiting.push(r));
  gate.running++;
  try {
    return await fn();
  } finally {
    gate.running--;
    gate.waiting.shift()?.();
  }
}

/** Bytes of a variant, generating and storing it when missing. null: the Images port cannot transform or the original is gone. */
export function ensureVariant(platform: Platform, slug: string, item: MediaItem, width: number, fmt: ImageFormat): Promise<Uint8Array | null> {
  const key = variantKey(slug, item.sha, width, fmt);
  let mine = inflight.get(platform);
  if (!mine) inflight.set(platform, mine = new Map());
  let p = mine.get(key);
  if (!p) {
    p = (async () => {
      const hit = await platform.ports.blob.get(key);
      if (hit) return hit.body;
      if (!platform.ports.images.canTransform) return null;
      return gated(async () => {
        const orig = await readOriginal(platform, slug, item);
        if (!orig) return null;
        const out = await platform.ports.images.resize(orig.body, { width, format: fmt, quality: fmt === 'avif' ? 52 : 78 });
        // The site may have been deleted meanwhile: its files must stay gone.
        if (out && platform.instance.hasSite(slug)) await platform.ports.blob.put(key, out, { contentType: sniff(out) ?? `image/${fmt}` });
        return out;
      });
    })().finally(() => mine.delete(key));
    mine.set(key, p);
  }
  return p;
}
