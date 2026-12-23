// Worker entry for the alarm test: the real platform plus one route that brings the waiting lead retries closer, so the test
// does not wait the real minute. The object itself then points its alarm at the new time, as after every POST.
import { KeelzenObject as Real } from '../src/adapters/workers/object.js';

export { default } from '../src/entry/worker.js';

export class KeelzenObject extends Real {
  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/__test/retry-in') {
      const at = new Date(Date.now() + Number(url.searchParams.get('ms'))).toISOString();
      this.platform.site('demo').db.run('UPDATE leads SET notify_next_at=? WHERE notify_next_at IS NOT NULL', at);
    }
    return super.fetch(req);
  }
}
