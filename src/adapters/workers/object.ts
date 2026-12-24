// The Durable Object that holds a whole Keelzen installation: instance, site, leads and media in one SQLite database.
//
// Lead notification retries: the notifier's memory is lost when the object sleeps, but the lead rows keep notify_next_at. The
// object's alarm is set to the earliest one; when it fires the notifier reads the rows and the due retries run.
import { createApp } from '../../http/app.js';
import '../../commands/index.js';
import { analyticsOf } from '../../core/csp.js';
import { Platform } from '../../core/platform.js';
import type { Ports } from '../../core/ports.js';
import { PassthroughImages } from '../passthrough-images.js';
import { BindingAssets } from './assets.js';
import { unpackBrotli } from './brotli.js';
import { SqliteBlob } from './blob-sqlite.js';
import { hostMail } from './email.js';
import { BindingImages } from './images.js';
import { WorkersFetcher } from './fetch.js';
import { INSTANCE_PREFIX, ObjectRegistry } from './registry.js';
import { ObjectRunner } from './runner.js';
import { ObjectSqlite } from './sqlite.js';
import type { DurableState, WorkerEnv } from './types.js';

export const NO_SETUP_KEY = 'This Worker has no secret KEELZEN_SETUP_KEY yet, so nobody can set it up. Set one with "npx wrangler secret put KEELZEN_SETUP_KEY --name <your Worker name>" (in the local simulator: add a line KEELZEN_SETUP_KEY=<your key> to .dev.vars and start it again), then open this page again and type the same key.';

/** The object has 128 MB of memory and a JSON body with base64 is held about four times while it is read. */
const MAX_BODY = 8 * 1024 * 1024;

/** A retry that is already due again waits this long, so a lead that cannot be processed never makes the alarm spin. */
const MIN_ALARM_MS = 15_000;

export class KeelzenObject {
  readonly platform: Platform;
  private readonly db: ObjectSqlite;
  private readonly runner: ObjectRunner;
  private readonly app: ReturnType<typeof createApp>;
  /** The alarm this object has set (ms); undefined: not known, null: none. */
  private alarmAt: number | null | undefined;

  constructor(private readonly state: DurableState, env: WorkerEnv) {
    const log: Ports['log'] = (level, message, data) => console[level === 'info' ? 'log' : level](JSON.stringify({ level, message, ...data, at: new Date().toISOString() }));
    this.db = new ObjectSqlite(state.storage);
    this.runner = new ObjectRunner((p) => state.waitUntil(p), (m) => log('error', m), () => this.setRetryAlarm());
    const blob = new SqliteBlob(this.db, `${INSTANCE_PREFIX}blobs`);
    this.platform = new Platform({
      registry: new ObjectRegistry(this.db, blob),
      instanceDb: this.db,
      instanceTablePrefix: INSTANCE_PREFIX,
      blob,
      images: env.IMAGES ? new BindingImages(env.IMAGES, log) : new PassthroughImages(),
      maxApiBody: MAX_BODY,
      runner: this.runner,
      fetcher: new WorkersFetcher(),
      assets: new BindingAssets(env.ASSETS),
      email: hostMail(env.EMAIL),
      brotli: unpackBrotli,
      log,
    }, { analytics: analyticsOf(env.KEELZEN_ANALYTICS, 'cloudflare'), ...(env.KEELZEN_SETUP_KEY ? { setupKey: env.KEELZEN_SETUP_KEY } : { setupRefused: NO_SETUP_KEY }) });
    this.app = createApp(this.platform);
  }

  async fetch(req: Request): Promise<Response> {
    const res = await this.app.fetch(req);
    // Commands can move or clear retries (leads.renotify, leads.delete).
    if (req.method === 'POST') await this.setRetryAlarm();
    return res;
  }

  async alarm(): Promise<void> {
    this.alarmAt = null;
    for (const { slug } of this.platform.instance.sites()) this.platform.notifier.scan(this.platform.site(slug));
    await this.runner.runOnce('notify-retry');
    await this.setRetryAlarm();
  }

  /** Point the alarm at the earliest retry, or remove it when nothing waits. */
  private async setRetryAlarm(): Promise<void> {
    const site = this.platform.instance.sites()[0];
    const next = site && this.platform.site(site.slug).db.get<{ at: string | null }>('SELECT MIN(notify_next_at) AS at FROM leads WHERE notify_next_at IS NOT NULL')?.at;
    if (!next) {
      if (this.alarmAt !== null) await this.state.storage.deleteAlarm();
      this.alarmAt = null;
      return;
    }
    const due = Date.parse(next);
    if (this.alarmAt === due) return;
    const now = this.platform.now().getTime();
    // Already overdue and an alarm is on its way: leave it, or a busy site would push it back with every request.
    if (due <= now && this.alarmAt) return;
    this.alarmAt = due <= now ? now + MIN_ALARM_MS : due;
    await this.state.storage.setAlarm(this.alarmAt);
  }
}
