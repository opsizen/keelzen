// Made in advance by a server, while it has nothing else to do. The sizes of pictures: first of those that a page or an entry shows, as soon as that is
// saved, so that they are there when it is published; then of all others that the published pages show. And the index of the search, so that nobody who
// searches waits. On Workers nothing of this runs: there each size counts toward a quota (Sizes.came).
// How far the sizes are stands beside them. So it goes on after a restart, and begins again when somebody empties that folder.
import type { Platform } from '../core/platform.js';
import type { MediaItem } from '../core/schema.js';
import { lastRevision } from '../core/db-schema.js';
import { loadedLive, loadPublished, madeAt, publishedId } from '../core/publish.js';
import type { Site, SiteData } from '../core/site.js';
import type { Size } from '../core/variants.js';
import { middleWidth, variantsOf, variantsPrefix, variantWidths, VARIANT_FORMATS } from '../core/media.js';
import { showsSearch } from '../core/used-on.js';
import { everyPage } from './page.js';
import { searchIndex } from './search-index.js';

/**
 * How far the sizes of the pictures are that a website shows, in the published version `snapshot` and in the draft as it was at `revision`. `failed`: could not be
 * made, so visitors get the original there.
 */
export interface HowFar { snapshot: number | null; revision: number; total: number; left: number; failed: number; at: string }
const noteKey = (slug: string) => `${variantsPrefix(slug)}made.json`;
/** As the server wrote it down last, some seconds ago while it works; undefined: it has not looked yet, or a power cut left half of a note. */
export async function howFar(platform: Platform, slug: string): Promise<HowFar | undefined> {
  const note = await platform.ports.blob.get(noteKey(slug));
  try {
    return note ? JSON.parse(new TextDecoder().decode(note.body)) as HowFar : undefined;
  } catch {
    return undefined;
  }
}

/** Pictures by their hash, how many sizes they have, and those that are left to make: a list for each `rank`, whose next one is its last. */
interface Pictures { shas: Set<string>; total: number; failed: number; todo: Size[][] }
const none = (): Pictures => ({ shas: new Set(), total: 0, failed: 0, todo: [[], [], [], [], []] });
const left = (...of: Pictures[]) => of.flatMap((p) => p.todo).reduce((n, list) => n + list.length, 0);

/**
 * A website at the last look: its newest revision, its published version, and the pictures of both, each on one side only. `counted`: the version whose
 * pages were gone through. `now`: handed out and not looked after yet.
 */
interface Plan { revision: number; live: number | null; counted: number | null; draft: Pictures; pages: Pictures; now?: { size: Size; of: Pictures }; noted: number }

const NAMED = /\/media\/_v\/([0-9a-f]{16})\//g;

/**
 * First two WebP of each picture, one of the middle and the widest: they are made quickly, and stand in for all other sizes in place of the original. Then
 * AVIF, which nearly every browser takes, beginning with the middle.
 */
function rank({ item, width, fmt }: Size): number {
  const middle = width === middleWidth(item);
  return fmt === 'avif' ? (middle ? 2 : 3) : middle ? 0 : width === variantWidths(item).at(-1) ? 1 : 4;
}

export class Ahead {
  private readonly plans = new WeakMap<Site, Plan>();
  /** Websites with sizes that are left to make. */
  private readonly unmade = new Set<Site>();
  /** Websites with a published version whose pages were not gone through yet. */
  private readonly uncounted = new Set<Site>();
  /** Live views that have their index, or get it now. */
  private readonly indexed = new WeakSet<SiteData>();
  /** Websites that nobody has opened since the start: they are looked at once. */
  private readonly unopened: Set<string>;
  private busy = false;
  private noting: Promise<void> = Promise.resolve();

  /**
   * `room`: whether the disk has some to spare. What is made in advance must not take the last of it, which saving needs.
   * `quiet`: whether nobody is on the website at this moment.
   */
  constructor(private readonly platform: Platform, private readonly room: () => Promise<boolean> = async () => true, private readonly quiet: () => boolean = () => true) {
    this.unopened = new Set(platform.instance.sites().map((s) => s.slug));
    platform.sizes.ahead = () => this.next();
  }

  /** Looks every now and then, because the command line saves and publishes too, beside the server. */
  start(): void {
    const { platform } = this, { runner } = platform.ports;
    runner.defer('ahead', () => {
      // The one website of most servers is opened at the start, as if somebody had come.
      const only = platform.siteForHost(undefined);
      if (only) platform.site(only);
      return this.look();
    });
    runner.every('ahead', 5_000, () => this.look());
  }

  /** Takes up what is new since the last time. */
  async look(): Promise<void> {
    const { platform } = this;
    await Promise.all(platform.openSites().map((site) => this.take(site)));
    if (this.unmade.size) platform.sizes.go();
    if (this.busy) return;
    this.busy = true;
    try {
      await this.goOn();
      for (const slug of this.unopened) if (this.unopened.delete(slug) && platform.instance.hasSite(slug)) { await this.take(platform.site(slug), false); await this.goOn(); }
    } finally {
      this.busy = false;
    }
  }

  /** `used`: somebody works on the website or looks at it. The live view of the others is not loaded for them, which spares memory. */
  private async take(site: Site, used = true): Promise<void> {
    const { platform } = this, live = publishedId(site), revision = lastRevision(site.db), had = this.plans.get(site), again = had?.live === live;
    if (again && had?.revision === revision) return;
    const since = had?.revision ?? (live === null ? -1 : madeAt(site, live).revision);
    const plan: Plan = Object.assign(had ?? { counted: null, draft: none(), pages: none(), noted: 0 }, { revision, live });
    this.plans.set(site, plan);
    if (!again && live !== null && used) loadPublished(site);
    if (!platform.ports.images.canTransform) return;
    const far = had ? undefined : await howFar(platform, site.slug), done = far?.snapshot === live && !far.left;
    if (done) plan.counted = live;
    else if (!again && live !== null) {
      plan.pages = none();
      this.uncounted.add(site);
    }
    if (revision === since || (done && far.revision === revision)) return;
    await this.add(site, plan, plan.draft, site.shownMedia(new Set([...plan.draft.shas, ...plan.pages.shas])));
  }

  /** Plans the sizes of pictures that are not there yet; the last picture goes first. */
  private async add(site: Site, plan: Plan, to: Pictures, items: MediaItem[]): Promise<void> {
    const { platform } = this, { ports: { blob }, sizes } = platform;
    for (const { sha } of items) to.shas.add(sha);
    for (const item of items) {
      const there = new Set(await blob.list(variantsOf(site.slug, item.sha)));
      for (const width of variantWidths(item)) for (const fmt of VARIANT_FORMATS) {
        const size: Size = { site, item, width, fmt };
        to.total++;
        if (!there.has(sizes.keyOf(size))) to.todo[rank(size)]!.push(size);
      }
    }
    if (left(to)) {
      if (!this.unmade.has(site)) platform.log('info', 'making sizes of pictures while nothing else is to do', { site: site.slug, left: left(to) });
      this.unmade.add(site);
      sizes.go();
    }
    await this.note(site, plan);
  }

  /** What takes a while on a large website. */
  private async goOn(): Promise<void> {
    for (const live of this.platform.openSites().map(loadedLive)) if (live) await this.index(live);
    for (const site of this.uncounted) if (this.uncounted.delete(site) && this.platform.has(site)) await this.count(site);
  }

  /** Four fifths of the time are for others. `alone`: also, a visitor who loads a page has it to himself; on a busy website it goes on all the same. */
  private pace(): (alone?: boolean) => Promise<void> {
    let t = Date.now();
    return async (alone = false) => {
      const took = Date.now() - t;
      do await new Promise((go) => setTimeout(go, Math.max(4 * took, 50))); while (alone && !this.quiet() && Date.now() - t < 2000);
      t = Date.now();
    };
  }

  private async index(live: SiteData): Promise<void> {
    if (this.indexed.has(live)) return;
    this.indexed.add(live);
    const rest = this.pace();
    for (const p of live.pages) if (showsSearch(live, p)) await searchIndex(live, p.locale, false, () => rest());
  }

  /** Finds out which pictures the published pages show beside those of the draft. */
  private async count(site: Site): Promise<void> {
    const { platform } = this, id = publishedId(site)!, plan = this.plans.get(site)!;
    const live = loadPublished(site)!, named = new Set<string>(), media = new Map([...live.media.values()].map((m) => [m.sha.slice(0, 16), m]));
    await this.index(live);
    const rest = this.pace();
    for (const { html } of everyPage(live, { origin: '', canTransform: true, now: platform.now(), styles: false })) {
      for (const [, sha] of html.matchAll(NAMED)) named.add(sha!);
      await rest(true);
      if (!platform.has(site)) return;
      if (publishedId(site) !== id) return this.take(site); // something else is live by now
    }
    plan.counted = id;
    plan.pages = none();
    await this.add(site, plan, plan.pages, [...named].reverse().flatMap((sha) => media.get(sha) ?? []).filter((m) => !plan.draft.shas.has(m.sha)));
  }

  /** The next size: for a draft if one waits for some, and of several websites for the one that is nearly done. */
  private async next(): Promise<Size | undefined> {
    const { platform } = this, of = (site: Site) => this.plans.get(site)!, rest = (site: Site) => left(of(site).draft, of(site).pages);
    for (;;) {
      const [site] = [...this.unmade].sort((a, b) => Number(!left(of(a).draft)) - Number(!left(of(b).draft)) || rest(a) - rest(b));
      if (!site || !(await this.room())) return undefined;
      if (!platform.has(site)) { this.unmade.delete(site); continue; }
      const plan = of(site), { now } = plan;
      if (now && !(await platform.ports.blob.has(platform.sizes.keyOf(now.size)))) now.of.failed++;
      const from = left(plan.draft) ? plan.draft : plan.pages, size = from.todo.find((list) => list.length)?.pop();
      plan.now = size && { size, of: from };
      if (!size) this.unmade.delete(site);
      if (!size || platform.now().getTime() - plan.noted > 5_000) await this.note(site, plan);
      if (size) return size;
      platform.log('info', 'the sizes of the pictures are made', { site: site.slug, total: plan.draft.total + plan.pages.total, failed: plan.draft.failed + plan.pages.failed });
    }
  }

  /** One after the other, so that the newest stays. */
  private note(site: Site, plan: Plan): Promise<void> {
    const write = async () => {
      if (!this.platform.has(site)) return; // its files must stay gone
      const now = this.platform.now(), { draft, pages } = plan;
      plan.noted = now.getTime();
      const far: HowFar = { snapshot: plan.counted, revision: plan.revision, total: draft.total + pages.total, left: left(draft, pages) + (plan.now ? 1 : 0), failed: draft.failed + pages.failed, at: now.toISOString() };
      await this.platform.ports.blob.put(noteKey(site.slug), new TextEncoder().encode(JSON.stringify(far)), { contentType: 'application/json' });
    };
    return (this.noting = this.noting.then(write, write));
  }
}
