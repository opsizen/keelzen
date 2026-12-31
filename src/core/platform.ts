// The portable platform: ports + instance + lazily opened sites. One instance serves many sites by host name.
import type { Ports } from './ports.js';
import type { Analytics } from './csp.js';
import { FIRST_ORIGIN, Instance, normHost } from './instance.js';
import { Site } from './site.js';
import { fail } from './errors.js';
import { LruCache } from './cache.js';
import { Notifier } from './notifier.js';
import { OAuth } from './oauth.js';
import { People } from './people.js';
import { MAX_API_BODY } from './media.js';
import { Shop } from './shop.js';
import { ShopMails } from './shop-mail.js';
import { putOrdersRight } from './shop-orders.js';
import { Sizes } from './variants.js';

/** The version of package.json (scripts/gen-assets.mjs). */
export { VERSION } from '../generated/version.js';

interface Open { site: Site; lastUsed: number }

export interface PlatformOptions {
  /** Close sites idle for this long (ms). */
  idleMs?: number;
  /** Max sites kept open. */
  maxOpen?: number;
  /** Serve this site when the Host header matches no domain. */
  defaultSite?: string;
  /** The key the first-run setup page asks for. Without one nobody can set up the installation. */
  setupKey?: string;
  /** Analytics that the host injects into public pages and their CSP allows (default none). */
  analytics?: Analytics;
  /** What the setup page says when there is no setupKey: how to get one on this runtime. */
  setupRefused?: string;
}

export class Platform {
  readonly ports: Ports;
  readonly instance: Instance;
  readonly opts: PlatformOptions;
  /** Rendered HTML cache across sites, tagged `site:<slug>` so a publish purges one site. `sells`: only a note that the page shows a product, so what it costs now is part of its key. */
  readonly pageCache = new LruCache<{ body: string; status: number; type: string; headers?: Record<string, string>; sells?: boolean }>(2000, 64 * 1024 * 1024);
  /** Lead notification queue (Runner port + retries). */
  readonly notifier: Notifier;
  /** Products, orders and what PayPal says of them. */
  readonly shop: Shop;
  /** The emails about paid orders, to the buyer and to the seller. */
  readonly mails: ShopMails;
  /** The smaller sizes of pictures. */
  readonly sizes: Sizes;
  /** Apps that people connect to /mcp by signing in. */
  readonly oauth: OAuth;
  /** People who sign in with email and password. */
  readonly people: People;
  private readonly open = new Map<string, Open>();
  /** SiteRegistry.stamp of each site that was closed here, from that moment. */
  private readonly left = new Map<string, string>();
  /** This process is the server (Notifier.resume): what waits in any site is its work, also in one that it has never opened. A command in the shell keeps to the sites that it uses. */
  serving = false;
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(ports: Ports, opts: PlatformOptions = {}) {
    this.ports = ports;
    this.opts = opts;
    this.instance = new Instance(ports.instanceDb, this.now, ports.instanceTablePrefix);
    this.notifier = new Notifier(this);
    this.shop = new Shop(this);
    this.mails = new ShopMails(this);
    this.sizes = new Sizes(this);
    this.oauth = new OAuth(this);
    this.people = new People(this);
    const idle = opts.idleMs ?? 10 * 60_000;
    ports.runner.every('evict-idle-sites', Math.min(idle, 60_000), () => this.evictIdle(idle));
  }

  /** Body cap of /api/cmd and /mcp in bytes; tool texts and the agent guide state the same number. */
  get maxApiBody(): number {
    return this.ports.maxApiBody ?? MAX_API_BODY;
  }

  /** Nobody has set up this installation yet: the first-run setup page is open to who has the setup key. */
  get setupOpen(): boolean {
    return this.instance.sites().length === 0 && !this.instance.hasAdmin();
  }

  /** The address of this installation on its own computer, for a link where no request and no domain names one. */
  get localOrigin(): string {
    return this.instance.served()?.origin ?? FIRST_ORIGIN;
  }

  now = (): Date => (this.ports.now ? this.ports.now() : new Date());

  log(level: 'info' | 'warn' | 'error', message: string, data?: Record<string, unknown>) {
    this.ports.log?.(level, message, data);
  }

  /** Open a site by slug (must exist in the instance). */
  site(slug: string): Site {
    const hit = this.open.get(slug);
    if (hit) {
      hit.lastUsed = Date.now();
      return hit.site;
    }
    if (!this.instance.hasSite(slug)) fail('site_not_found', `Site "${slug}" does not exist.`, 'List sites with site.list, or create one with site.create.', 'site');
    const site = new Site(slug, this.ports.registry.open(slug), this.now);
    this.open.set(slug, { site, lastUsed: Date.now() });
    this.left.delete(slug);
    // After a way back and up again: what an older release has sold or left unpaid meanwhile.
    putOrdersRight(site.db);
    this.scan(site);
    const max = this.opts.maxOpen ?? 200;
    if (this.open.size > max) {
      const oldest = [...this.open.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
      if (oldest && oldest[0] !== slug) this.close(oldest[0]);
    }
    return site;
  }

  /** Note what waits in a site, in each of the queues. */
  private scan(site: Site): void {
    this.notifier.scan(site);
    this.shop.scan(site);
    this.mails.scan(site);
  }

  /** Whether this is still the website of its name: that can be deleted, and another one made. It stays open meanwhile, as with site(). */
  has(site: Site): boolean {
    return this.instance.hasSite(site.slug) && this.site(site.slug) === site;
  }

  /** The sites that are open now. Unlike site(), looking at them here does not keep an idle one open. */
  openSites(): Site[] {
    return [...this.open.values()].map((o) => o.site);
  }

  /**
   * The sites in which the timer of a queue looks for what waits: the open ones, and those that another process, like a command in the shell, has written to since they were closed here,
   * which are opened for it. What is known of any other closed site still holds.
   */
  sitesToScan(): Site[] {
    const { registry } = this.ports;
    if (registry.stamp) for (const { slug } of this.instance.sites()) {
      if (this.open.has(slug) || !(this.serving || this.left.has(slug))) continue;
      const stamp = registry.stamp(slug);
      if (!stamp || stamp === this.left.get(slug)) continue;
      try {
        this.site(slug);
      } catch (e) {
        // Tried again when somebody has written to it.
        this.left.set(slug, stamp);
        this.log('error', 'site does not open', { site: slug, error: String((e as Error)?.message ?? e) });
      }
    }
    return this.openSites();
  }

  /** Create the storage of a new site (instance row is added by the caller in the same command). */
  createSiteDb(slug: string): Site {
    const site = new Site(slug, this.ports.registry.open(slug), this.now);
    this.open.set(slug, { site, lastUsed: Date.now() });
    return site;
  }

  close(slug: string): void {
    const o = this.open.get(slug);
    if (!o) return;
    try {
      // First the stamp, then the queues: what another process wrote before is in them, and what it writes from here on changes the stamp.
      const stamp = this.ports.registry.stamp?.(slug);
      if (stamp !== undefined) {
        this.scan(o.site);
        this.left.set(slug, stamp);
      }
    } catch { /* already closed */ }
    this.open.delete(slug);
    try { o.site.close(); } catch { /* already closed */ }
  }

  closeAll(): void {
    for (const slug of [...this.open.keys()]) this.close(slug);
  }

  private evictIdle(idleMs: number) {
    const cutoff = Date.now() - idleMs;
    for (const [slug, o] of this.open) if (o.lastUsed < cutoff && !this.locks.has(slug)) this.close(slug);
  }

  /** Which site a Host header serves. Unknown host: the configured default site, or the only site when there is exactly one. */
  siteForHost(host: string | undefined): string | undefined {
    const h = host ? normHost(host) : '';
    const hit = h ? this.instance.siteForHost(h) : undefined;
    if (hit) return hit;
    if (this.opts.defaultSite && this.instance.hasSite(this.opts.defaultSite)) return this.opts.defaultSite;
    const all = this.instance.sites();
    return all.length === 1 ? all[0]!.slug : undefined;
  }

  /** Serialize writes per site (commands with awaits must not interleave). */
  async withLock<T>(slug: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(slug) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((r) => (release = r));
    const chain = prev.then(() => mine);
    this.locks.set(slug, chain);
    await prev.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(slug) === chain) this.locks.delete(slug);
    }
  }

  purge(slug: string): void {
    this.pageCache.purgeTag('site:' + slug);
  }
}
