// Worker entry for the media tests: the real platform with a Cloudflare Images binding that refuses every call, as it does
// when the free quota of the month is used up, plus one route that counts the stored rows of files.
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
    if (new URL(req.url).pathname === '/__test/rows') return Response.json(this.platform.ports.instanceDb.get('SELECT COUNT(*) AS n FROM inst_blobs'));
    return super.fetch(req);
  }
}
