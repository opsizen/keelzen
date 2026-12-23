// Cloudflare Workers entry: the Worker only forwards requests to the one Durable Object that runs the whole platform, and
// keeps pictures in the Cache API so that not every view of one reaches the object.
import type { ExecutionContext, WorkerEnv } from '../adapters/workers/types.js';

export { KeelzenObject } from '../adapters/workers/object.js';

export default {
  async fetch(req: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const object = env.KEELZEN.get(env.KEELZEN.idFromName('keelzen'));
    const url = new URL(req.url);
    if (req.method !== 'GET' || !url.pathname.startsWith('/media/')) return object.fetch(req);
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
    if (res.status === 200 && !/no-store|no-cache/.test(res.headers.get('cache-control') ?? '')) ctx.waitUntil(cache.put(key, res.clone()).catch(() => undefined));
    return res;
  },
};
