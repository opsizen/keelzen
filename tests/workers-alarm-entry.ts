// Worker entry for the alarm tests: the real platform plus one route that brings the waiting lead retries, the open orders and their emails closer, so
// the tests do not wait the real minutes. With `begun` the purchases were also begun so many hours ago. The object itself then points its alarm at the new time, as after every POST.
import { KeelzenObject as Real } from '../src/adapters/workers/object.js';

export { default } from '../src/entry/worker.js';

export class KeelzenObject extends Real {
  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/__test/retry-in') {
      const at = new Date(Date.now() + Number(url.searchParams.get('ms'))).toISOString(), { db } = this.platform.site('demo');
      db.run('UPDATE leads SET notify_next_at=? WHERE notify_next_at IS NOT NULL', at);
      db.run('UPDATE orders SET next_check_at=? WHERE next_check_at IS NOT NULL', at);
      db.run('UPDATE shop_mails SET due_at=? WHERE due_at IS NOT NULL', at);
      const begun = Number(url.searchParams.get('begun'));
      if (begun) db.run('UPDATE orders SET created_at=?', new Date(Date.now() - begun * 3_600_000).toISOString());
    }
    return super.fetch(req);
  }
}
