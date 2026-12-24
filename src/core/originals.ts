// Media originals. The newest file of a path is at mediaKey(path). A file that gets replaced moves to a key made from its
// hash first, so a snapshot or a revision that names this hash still finds its bytes.
import type { BlobObject, ByteRange } from './ports.js';
import type { Platform } from './platform.js';
import type { MediaItem } from './schema.js';
import type { Site } from './site.js';
import { mediaKey, originalKey, originalsPrefix } from './media.js';
import { sha256HexNative } from './sha256.js';

/** The bytes of a media record. The copy goes first: while a file is being replaced, the path already has the new one. */
export async function readOriginal(platform: Platform, slug: string, item: MediaItem, range?: ByteRange): Promise<BlobObject | null> {
  const { blob } = platform.ports;
  return (await blob.get(originalKey(slug, item.sha), range)) ?? blob.get(mediaKey(slug, item.path), range);
}

/** Like readOriginal, as a stream where the store has one. */
export async function sendOriginal(platform: Platform, slug: string, item: MediaItem, range?: ByteRange): Promise<{ body: Uint8Array | ReadableStream<Uint8Array>; size: number } | null> {
  const { blob } = platform.ports;
  if (!blob.stream) return readOriginal(platform, slug, item, range);
  return (await blob.stream(originalKey(slug, item.sha), range)) ?? blob.stream(mediaKey(slug, item.path), range);
}

/** False when the file of a record is gone: it was replaced by a Keelzen that did not keep replaced files. */
export async function hasOriginal(platform: Platform, slug: string, item: MediaItem): Promise<boolean> {
  const { blob } = platform.ports;
  if (await blob.has(originalKey(slug, item.sha))) return true;
  const file = await blob.get(mediaKey(slug, item.path));
  return !!file && (await sha256HexNative(file.body)) === item.sha;
}

/** Those of `shas` that the draft, a revision or a snapshot names. */
function neededOf(site: Site, shas: string[]): Set<string> {
  const known = new Set(site.mediaList().map((m) => m.sha));
  for (const r of site.db.all<{ before: string | null; after: string | null }>("SELECT before, after FROM revisions WHERE entity='media'"))
    for (const text of [r.before, r.after]) if (text) known.add((JSON.parse(text) as MediaItem).sha);
  // Every picture came in with a revision, so the snapshots seldom have to be read.
  if (shas.some((s) => !known.has(s))) {
    const lists = new Set(site.db.all<{ manifest: string }>('SELECT manifest FROM snapshots').map((r) => (JSON.parse(r.manifest) as Record<string, string>).media));
    for (const hash of lists) {
      const body = hash && site.db.get<{ body: string }>('SELECT body FROM objects WHERE hash=?', hash)?.body;
      if (body) for (const m of JSON.parse(body) as MediaItem[]) known.add(m.sha);
    }
  }
  return new Set(shas.filter((s) => known.has(s)));
}

/** Call before new bytes go to `path`: keeps the file that is there when something still needs it. True when there was another file. */
export async function keepReplaced(platform: Platform, site: Site, path: string, newSha: string): Promise<boolean> {
  const { blob } = platform.ports;
  const old = await blob.get(mediaKey(site.slug, path));
  const sha = old && (await sha256HexNative(old.body));
  if (!sha || sha === newSha) return false;
  const key = originalKey(site.slug, sha);
  if (neededOf(site, [sha]).size && !(await blob.has(key))) await blob.put(key, old.body, { contentType: old.contentType });
  return true;
}

/** Remove the copies that no snapshot, no revision and no draft record names. */
export async function dropUnneededOriginals(platform: Platform, site: Site): Promise<void> {
  const prefix = originalsPrefix(site.slug);
  const shas = (await platform.ports.blob.list(prefix)).map((k) => k.slice(prefix.length));
  if (!shas.length) return;
  const needed = neededOf(site, shas);
  for (const sha of shas) if (!needed.has(sha)) await platform.ports.blob.delete(originalKey(site.slug, sha));
}
