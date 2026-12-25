// Cloudflare Workers entry: the Worker only forwards requests to the one Durable Object that runs the whole platform, and
// keeps pictures, videos and the index of the search in the Cache API so that not every view of one reaches the object.
import type { ExecutionContext, WorkerEnv } from '../adapters/workers/types.js';
import { isMediaAddress } from '../core/media.js';
import { isWhole } from '../http/range.js';

export { KeelzenObject } from '../adapters/workers/object.js';

export default {
  async fetch(req: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const object = env.KEELZEN.get(env.KEELZEN.idFromName('keelzen'));
    const url = new URL(req.url);
    if (req.method !== 'GET' || !(isMediaAddress(url.pathname) || url.pathname.startsWith('/_kz/search/')) || url.searchParams.has('ticket')) return object.fetch(req);
    // (?ticket=: a file for a preview page, which is in no cache.)
    // The Cache API works on own domains only; on *.workers.dev nothing is kept and every request goes on to the object.
    const cache = (caches as unknown as { default: Cache }).default;
    // Only ?v= (the hash of a replaced picture) picks another file; no other query may make an entry of its own, also not ?site=,
    // because a Worker has one site. The headers stay: match() answers Range and If-None-Match.
    const v = url.searchParams.get('v');
    const key = new Request(url.origin + url.pathname + (v && /^[0-9a-f]{16}$/.test(v) ? `?v=${v}` : ''), req);
    const hit = await cache.match(key);
    if (hit) return hit;
    const res = await object.fetch(req);
    // no-store: a picture of the draft is only for who asked, and the next one may be a visitor. no-cache: a replaced picture
    // under its plain address, which a rollback gives back to the old one.
    const keep = !/no-store|no-cache/.test(res.headers.get('cache-control') ?? '');
    if (keep && res.status === 200) ctx.waitUntil(cache.put(key, res.clone()).catch(() => undefined));
    // A browser asks for a video with "bytes=0-" and gets the whole file as a part; match() makes parts only of a 200.
    if (keep && res.status === 206 && isWhole(res.headers.get('content-range'))) {
      const headers = new Headers(res.headers);
      headers.delete('content-range');
      ctx.waitUntil(cache.put(new Request(key.url), new Response(res.clone().body, { headers })).catch(() => undefined));
    }
    return res;
  },
};
