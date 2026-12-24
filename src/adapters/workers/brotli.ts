// Brotli of WOFF2 files (Ports.brotli). The web API of the runtime (DecompressionStream) has none, so this takes the zlib of its Node
// compatibility, which wrangler.jsonc turns on with the flag nodejs_compat. Loaded on the first use: only an upload of a font needs it.
interface Zlib { brotliDecompressSync(body: Uint8Array, opts: { maxOutputLength: number }): Uint8Array }

export async function unpackBrotli(body: Uint8Array, max: number): Promise<Uint8Array> {
  const zlib = (await import('node:zlib')) as unknown as Zlib;
  // The runtime counts the room it reserved, which grows in steps up to twice the size, and not the bytes: with the exact size as limit it
  // refuses everything above 64 KB ("Memory limit exceeded").
  const out = zlib.brotliDecompressSync(body, { maxOutputLength: 2 * max + 65_536 });
  if (out.length > max) throw new RangeError('longer than expected');
  return out;
}
