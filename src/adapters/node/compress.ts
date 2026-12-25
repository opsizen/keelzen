// Response compression for the Node server (Workers and static hosts compress at the edge). Brotli or gzip by
// Accept-Encoding for text responses (HTML, CSS, JS, JSON, XML, SVG, Markdown) of at least 1 KB, whatever their status: the page
// for a wrong address can be as large as any other. Responses with an ETag or an immutable cache policy are compressed once
// (higher brotli quality) and kept in a small LRU cache.
import zlib from 'node:zlib';
import { LruCache } from '../../core/cache.js';

const COMPRESSIBLE = /^(text\/|application\/(javascript|json|xml|manifest\+json|ld\+json)|image\/svg\+xml)/;
const MIN_BYTES = 1024;

type Fetch = (req: Request, ...rest: any[]) => Response | Promise<Response>;

/** Pick the encoding from Accept-Encoding (q=0 means "not acceptable"). */
export function pickEncoding(header: string | null): 'br' | 'gzip' | null {
  const ok = (name: string) => {
    const m = new RegExp(`(?:^|,)\\s*${name}\\s*(?:;\\s*q=([0-9.]+))?\\s*(?:,|$)`, 'i').exec(header ?? '');
    return !!m && (m[1] === undefined || Number(m[1]) > 0);
  };
  return ok('br') ? 'br' : ok('gzip') ? 'gzip' : null;
}

export function compressBytes(raw: Uint8Array, enc: 'br' | 'gzip', strong: boolean): Uint8Array {
  if (enc === 'gzip') return new Uint8Array(zlib.gzipSync(raw, { level: strong ? 9 : 6 }));
  return new Uint8Array(zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: strong ? 9 : 4, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length, [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT } }));
}

/** Wrap a fetch handler (Hono app.fetch) with compression. */
export function withCompression(fetch: Fetch, cache = new LruCache<Uint8Array>(1000, 32 * 1024 * 1024)): Fetch {
  return async (req: Request, ...rest: any[]) => {
    const res = await fetch(req, ...rest);
    const type = res.headers.get('content-type') ?? '';
    if (!COMPRESSIBLE.test(type) || res.headers.has('content-encoding') || res.status === 206 || !res.body) return res; // 206: a part of the file as it is
    const headers = new Headers(res.headers);
    headers.append('vary', 'Accept-Encoding');
    const enc = pickEncoding(req.headers.get('accept-encoding'));
    if (!enc || req.method === 'HEAD') return new Response(res.body, { status: res.status, headers });
    const raw = new Uint8Array(await res.arrayBuffer());
    if (raw.length < MIN_BYTES) return new Response(raw, { status: res.status, headers });
    const etag = res.headers.get('etag');
    const immutable = /immutable/.test(res.headers.get('cache-control') ?? '');
    // There is no end of wrong addresses, so what stands there is not kept.
    const key = !res.ok ? undefined : etag ? `${new URL(req.url).pathname}|${etag}|${enc}` : immutable ? `${req.url}|${raw.length}|${enc}` : undefined;
    let body = key ? cache.get(key) : undefined;
    if (!body) {
      body = compressBytes(raw, enc, !!key);
      if (key) cache.set(key, body, [], body.length + 100);
    }
    headers.set('content-encoding', enc);
    headers.set('content-length', String(body.length));
    return new Response(body as unknown as BodyInit, { status: res.status, headers });
  };
}
