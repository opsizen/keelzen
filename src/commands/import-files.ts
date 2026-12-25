// Files of an old website on their way into the media library: only those that are used, each once, under its old folder and name.
import { EXT_FOR, storeMedia, withAlt } from './media.js';
import type { SlowCtx } from './registry.js';
import { KzError } from '../core/errors.js';
import { MAX_MEDIA_BYTES, sniff } from '../core/media.js';
import type { MediaItem } from '../core/schema.js';
import { sha256HexNative } from '../core/sha256.js';
import { base64Decode } from '../core/util.js';
import type { KeptFile, Memory, Run } from '../import/memory.js';
import { isOther, isSmall, mediaPathFor, placesOf, plainAddress } from '../import/pictures.js';
import { silence, type Visits } from '../import/visits.js';
import type { OldFile } from '../import/wordpress.js';

/** `path` in the library, or `why` there is none. `took`: the address where it was found, when that names another file. Neither: nobody has asked for it. */
export interface Brought { path?: string; why?: string; took?: string }
/** `more`: KeptFile. */
type Known = Brought & { more?: boolean };

/**
 * So many files in a row that a server keeps to itself: then it gets a break. So many for which it does not answer: then somebody looks whether it answers at all, and
 * after so many it is given up all the same. And so many breaks without a file after them.
 */
const REFUSED = 10, SILENT = 4, GONE = 20, BREAKS = 2;
/** Refused, and not missing: by a firewall, or by a guard against pictures on other websites. */
const KEEPS = /^HTTP (?:401|403|429|503)$|^is a page/;
/** Nobody knows whether it is there. */
const UNKNOWN = /^no answer$|^leads in a circle$|^is in a private|^was not asked/;

export class Files {
  /** What this call has stored. */
  count = 0;
  bytes = 0;
  /** Not in the draft yet. */
  private items: MediaItem[] = [];
  private readonly news = new Map<string, KeptFile>();
  private readonly names = new Set<string>();
  /** All paths of the library and of `names`, by their small letters: on Windows and macOS "Logo.png" and "logo.png" are one file, on an old server two. */
  private paths?: Map<string, string>;
  /** On their way: a picture and the link around it often name the same file, and both ask at the same time. */
  private readonly loads = new Map<string, Promise<Known | undefined>>();
  /** Servers for whose break this call ends. */
  private readonly rested = new Set<string>();
  constructor(private readonly ctx: SlowCtx, private readonly memory: Memory, private readonly visits: Visits, private readonly run: Run) {}

  /**
   * Loads a file unless it is here. `library`: what the old library says of it. `shown`: the copy of it in the text, for when nothing else of it is left.
   * `ask: false`: only looks whether it is here, and says nothing about one that nobody has asked for. undefined: this call may send no more requests.
   */
  async bring(address: string, { library, shown, ask = true }: { library?: OldFile; shown?: string; ask?: boolean } = {}): Promise<Brought | undefined> {
    if (address.startsWith('data:')) try { return await this.store(base64Decode(address.slice(address.indexOf(',') + 1)), undefined, library?.alt); } catch { return { why: 'is written into the text and cannot be read' }; }
    let places: ReturnType<typeof placesOf>;
    try { places = placesOf(address, library?.url); } catch { return { why: 'is no address of a file' }; }
    const asked = places.named[0]!, had = this.known(asked, ask), copy = shown && plainAddress(shown), failed = new Map<string, Known>();
    if (had?.path) return had;
    const guessed = new Set(ask && (!had || had.more) ? places.guessed : []);
    for (const place of new Set([...places.named, ...guessed, ...(copy ? [copy] : [])])) {
      // Only one that is gone is looked for under other names as well.
      if (place !== copy && guessed.has(place) && [...failed.values()].some((x) => KEEPS.test(x.why!) || UNKNOWN.test(x.why!))) continue;
      let got = this.known(place, ask);
      if (!got) {
        if (!ask) continue;
        if (!this.loads.has(place)) this.loads.set(place, this.load(place, library?.alt));
        got = await this.loads.get(place);
        // The next call goes on with the other places.
        if (!got) { for (const [x, y] of failed) this.fails(x, y, x === asked); return undefined; }
      }
      if (got.path) {
        const { path } = got, took = isOther(place, asked) ? place : undefined;
        this.news.set(place, { path });
        this.news.set(asked, { path, ...(took ? { took, run: this.run.id } : {}) });
        return { path, ...(took ? { took } : {}) };
      }
      failed.set(place, got);
    }
    if (!failed.size) return {};
    // Another copy of the same picture may have come meanwhile, or in an earlier run.
    const late = this.known(asked, ask), before = this.memory.get<KeptFile>('file', asked);
    if (late?.path) return late;
    if (before && 'path' in before && this.ctx.site.media(before.path)) { this.news.set(asked, { ...before, run: this.run.id }); return { path: before.path, ...(before.took ? { took: before.took } : {}) }; }
    if (ask) for (const [x, y] of failed) if (!guessed.has(x)) this.fails(x, y);
    // What the text names has an answer of its own.
    return { why: (failed.get(plainAddress(address)) ?? [...failed.values()][0]!).why! };
  }
  private fails(place: string, { why }: Known, more = false): void { this.news.set(place, { why: why!, run: this.run.id, ...(more ? { more } : {}) }); }
  private async load(place: string, alt: string | undefined): Promise<Known | undefined> {
    const { run, visits } = this, { host } = new URL(place), h = (run.hosts[host] ??= { no: 0, breaks: 0 }), patient = h.breaks < BREAKS;
    if (h.shut) return { why: `was not asked for, because its server ${h.shut}` };
    // One for which it was silent in an earlier run too gets less time, and says nothing about those behind it.
    const before = this.memory.get<KeptFile>('file', place), again = !!before && 'why' in before && before.why === 'no answer' && before.run !== run.id;
    const a = await visits.get(place, { max: MAX_MEDIA_BYTES, seconds: 30, patient, ...(again ? { most: 1 } : {}) }), silent = !a.status && !a.tooBig && !a.why, asks = a.status === 429 || a.status === 503;
    if (!a.tries) return undefined;
    // The server gets its break, and the next call asks for this file again.
    if ((silent || asks) && visits.pause !== undefined) { if (!this.rested.has(host)) h.breaks++; this.rested.add(host); return undefined; }
    // The time of this call was up after one try. The next one makes the second.
    if (silent && a.tries < 2 && !again && !(before && 'once' in before && before.run === run.id)) { this.news.set(place, { why: silence(a), run: run.id, once: true }); return undefined; }
    const got: Brought = a.tooBig ? { why: 'is bigger than 15 MB' } : a.status === 200 ? await this.store(a.body, place, alt) : { why: a.status ? `HTTP ${a.status}` : silence(a) };
    if (got.path) h.no = h.breaks = 0;
    if (silent && again) return got;
    if (!silent && !KEEPS.test(got.why ?? '')) { h.no = 0; return got; }
    h.no++;
    if (asks) h.shut = `gave HTTP ${a.status} each time`;
    else if (silent && h.no >= SILENT && (h.no >= GONE || !(await visits.lives(place)))) h.shut = 'does not answer';
    else if (!silent && h.no >= REFUSED && !h.rested) { h.rested = true; visits.rest(60, place, `keeps its files to itself (${got.why}, ${h.no} in a row)`); return undefined; }
    return got;
  }
  /** What is known of an address. What was refused in an earlier run is asked for once more, and so is the original of a small copy. */
  private known(address: string, ask: boolean): Known | undefined {
    const had = this.news.get(address) ?? this.memory.get<KeptFile>('file', address), now = had?.run === this.run.id;
    if (!had) return undefined;
    if ('why' in had) return !ask || (now && !had.once) ? { why: had.why, ...(had.more ? { more: true } : {}) } : undefined;
    // A file that somebody has deleted since, or an undo, comes again.
    if (!this.names.has(had.path) && !this.ctx.site.media(had.path)) return undefined;
    return had.took && isSmall(had.took) && ask && !now ? undefined : { path: had.path, ...(had.took ? { took: had.took } : {}) };
  }
  private async store(body: Uint8Array, address: string | undefined, alt: string | undefined): Promise<Brought> {
    const { ctx } = this, { site } = ctx, kind = EXT_FOR[sniff(body) ?? ''];
    if (!kind) return { why: /^\s*</.test(new TextDecoder().decode(body.subarray(0, 100))) ? 'is a page and no file' : 'is of a kind that Keelzen does not keep' };
    const sha = await sha256HexNative(body), paths = (this.paths ??= new Map(site.mediaList().map((x) => [x.path.toLowerCase(), x.path])));
    const taken = (p: string) => { const there = site.media(p); return this.names.has(p) || (there ? there.sha !== sha : paths.has(p.toLowerCase())); };
    const path = address === undefined ? `pasted/${sha.slice(0, 12)}.${kind}` : mediaPathFor(address, kind, taken);
    if (this.names.has(path) || site.media(path)) return { path };
    this.names.add(path);
    paths.set(path.toLowerCase(), path);
    try {
      const item = await storeMedia(ctx.platform, site, body, { path, createdAt: site.iso() });
      this.items.push(alt ? withAlt(item, alt.slice(0, 300), site.settings()) : item);
    } catch (e) {
      if (!(e instanceof KzError)) throw e;
      return { why: e.message };
    }
    this.count++;
    this.bytes += body.length;
    return { path };
  }

  /**
   * Puts what was loaded into the draft. Within ctx.save. False: somebody has stored another file under one of these names meanwhile. Then nothing is kept, and
   * what has asked for them has to ask again.
   */
  keep(): boolean {
    const { site } = this.ctx, items = this.items.splice(0), free = items.every((x) => (site.media(x.path)?.sha ?? x.sha) === x.sha);
    if (free) for (const x of items) site.putMedia(this.ctx.actor.name, x);
    else for (const x of items) { this.names.delete(x.path); this.paths!.delete(x.path.toLowerCase()); }
    if (free) for (const [address, x] of this.news) this.memory.set('file', address, x);
    if (!free) this.loads.clear();
    this.news.clear();
    this.memory.set('blog', 'run', this.run);
    return free;
  }
}
