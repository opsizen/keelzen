// Worker entry for the media tests: the real platform with a Cloudflare Images binding that refuses every call, as it does
// when the free quota of the month is used up, plus one route that counts the stored rows of files, and one that tells the version of the database
// before and after a read, a write, and a write that is taken back.
import { KeelzenObject as Real } from '../src/adapters/workers/object.js';
import type { DurableState, ImagesBinding, WorkerEnv } from '../src/adapters/workers/types.js';

export { default } from '../src/entry/worker.js';

const refuse = () => { throw new Error('IMAGES_TRANSFORM_ERROR 9422: usage limit reached'); };
const failing: ImagesBinding = { info: async () => refuse(), input: () => ({ transform() { return this; }, output: async () => refuse() }) };

export class KeelzenObject extends Real {
  constructor(state: DurableState, env: WorkerEnv) {
    super(state, { ...env, IMAGES: failing });
  }
  override async fetch(req: Request): Promise<Response> {
    const { pathname } = new URL(req.url), { instanceDb: db } = this.platform.ports;
    if (pathname === '/__test/rows') return Response.json(db.get('SELECT COUNT(*) AS n FROM inst_blobs'));
    if (pathname === '/__test/versions') {
      const write = () => db.run("INSERT INTO meta(key, value) VALUES('test', '1') ON CONFLICT(key) DO UPDATE SET value=value || '1'");
      const steps = [() => {}, () => { db.get('SELECT COUNT(*) FROM meta'); }, write, () => { try { db.transaction(() => { write(); throw new Error('taken back'); }); } catch { /* as it should */ } }];
      return Response.json(steps.map((step) => { step(); return [db.version(), db.version('meta'), db.version('inst_blobs')]; }));
    }
    return super.fetch(req);
  }
}
