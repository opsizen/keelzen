// Ports: the only way portable code (core, render, commands, mcp, http, i18n) reaches the outside world.
// Adapters live in src/adapters/<runtime>/: Node (disk + node:sqlite) and Cloudflare Workers (one SQLite-backed Durable
// Object) implement the same interfaces, so nothing here may assume Node.
import type { Mailer } from './notify.js';

export type SqlValue = string | number | bigint | null | Uint8Array;

/**
 * Synchronous SQL over one SQLite database (one per site, plus one for the instance).
 * Matches both node:sqlite `DatabaseSync` and Cloudflare Durable Object `ctx.storage.sql.exec`.
 */
export interface SiteDb {
  /** Run one or more statements without parameters (DDL, migrations). */
  exec(sql: string): void;
  /** Run one statement that writes. */
  run(sql: string, ...params: SqlValue[]): { changes: number };
  /** All rows of a query. */
  all<T = Record<string, unknown>>(sql: string, ...params: SqlValue[]): T[];
  /** First row of a query, or undefined. */
  get<T = Record<string, unknown>>(sql: string, ...params: SqlValue[]): T | undefined;
  /** Run `fn` atomically. Nested calls join the outer transaction. */
  transaction<T>(fn: () => T): T;
  /**
   * Another one after each write to this database, by another process too, and after a transaction that was taken back: what was made of its rows is good as long as this stays.
   * `tables`: the same for the rows of these alone, which are again those from before a transaction that was taken back, and so is this.
   */
  version(...tables: string[]): string;
  /** So many letters of the texts of websites may stay in memory from one request to the next, those of all websites together. */
  readonly keeps: number;
  close(): void;
}

/** Opens and creates site databases. Node: `sites/<slug>/site.db`; Workers: the one database of the installation's Durable Object. */
export interface SiteRegistry {
  /** How many sites this installation can hold; undefined: no limit. */
  readonly maxSites?: number;
  exists(slug: string): boolean;
  /** Open (creating when missing) the database of a site. */
  open(slug: string): SiteDb;
  /**
   * For a site that is closed here: another one after another process has written to its database, and "" while there is no database. Soon after a write it may be another one each time, but a site that nobody writes to keeps it.
   * Left out where no other process reaches the data (Workers).
   */
  stamp?(slug: string): string;
  /** Remove every stored byte of a site (database and media). */
  destroy(slug: string): Promise<void>;
}

export interface BlobObject {
  body: Uint8Array;
  contentType?: string;
  size: number;
}

/** Part of a file, both ends included, counted from 0. */
export interface ByteRange { start: number; end: number }

/** Binary storage (media originals, image variants, upload parts). Disk on Node; rows of SQLite on Workers. Keys use `/` separators. */
export interface Blob {
  put(key: string, body: Uint8Array, opts?: { contentType?: string }): Promise<void>;
  /** The file, or only `range` of it (within the file); `size` is always that of the whole file. */
  get(key: string, range?: ByteRange): Promise<BlobObject | null>;
  has(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  /** Keys under a prefix, sorted. */
  list(prefix: string): Promise<string[]>;
  /** Like get(), but read piece by piece while it is sent, for runtimes with little memory; undefined: callers use get(). */
  stream?(key: string, range?: ByteRange): Promise<{ body: ReadableStream<Uint8Array>; size: number } | null>;
  /** Public URL when the store serves objects directly (CDN / R2 public bucket); undefined: served by Keelzen. */
  url?(key: string): string | undefined;
}

export type ImageFormat = 'avif' | 'webp' | 'jpeg' | 'png';

export interface ImageInfo {
  width: number;
  height: number;
  format: string;
}

/** Image probing and transforms. sharp on Node; Cloudflare Images on Workers; a passthrough adapter does no transforms. */
export interface Images {
  /** True when `resize` produces real variants; renderers then emit <picture> with srcset. */
  readonly canTransform: boolean;
  /** The host counts every size that is made (Cloudflare Images), so of a new picture one is made and no more before somebody asks. */
  readonly counted?: boolean;
  probe(body: Uint8Array): Promise<ImageInfo | null>;
  /**
   * Resize to `width` (never enlarging) and encode. `icon`: a width×width square instead (image centered on a transparent
   * background, enlarging allowed, SVG rasterized sharply). Returns null when the adapter cannot transform; callers then
   * use the original. An adapter may answer in another image format than asked for (sniff() tells which). `behind`: nobody waits
   * for it, so whatever else there is to do goes first.
   */
  resize(body: Uint8Array, opts: { width: number; format: ImageFormat; quality?: number; icon?: boolean; behind?: boolean }): Promise<Uint8Array | null>;
}

export interface Timer {
  stop(): void;
}

/** Background work. In-process timers on Node; a Durable Object alarm on Workers. */
export interface Runner {
  /** Run soon, outside the current request. Errors are logged, never thrown to the caller. */
  defer(name: string, task: () => Promise<void> | void): void;
  /** Run every `ms` milliseconds until stopped. */
  every(name: string, ms: number, task: () => Promise<void> | void): Timer;
}

export interface FetchedResponse {
  ok: boolean;
  status: number;
  url: string;
  headers: Record<string, string>;
  body: Uint8Array;
}

export interface SafeFetchOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  /** Never a private address, also where KEELZEN_ALLOW_PRIVATE_FETCH allows them: for addresses that a stranger names. */
  publicOnly?: boolean;
  /** Field name used in error envelopes. */
  field?: string;
}

/**
 * Outbound HTTP that blocks SSRF: only public http(s) hosts, every redirect re-checked, DNS answers pinned,
 * size and time limits. Throws KzError: url_forbidden, fetch_failed, too_large.
 */
export interface Fetcher {
  safeFetch(url: string, opts?: SafeFetchOptions): Promise<FetchedResponse>;
  /** How many requests one call may send; undefined: the host sets no limit. */
  readonly perCall?: number;
}

/** Email that the host sends by itself, without an account elsewhere: the notification provider "cloudflare" on Workers. */
export interface HostMail {
  /** Always there; while the host cannot send yet it fails with `todo`, and what waits is tried again. */
  mailer: Mailer;
  /** What to do before this host can send; undefined: it can. */
  todo?: string;
}

/** Static files that ship with Keelzen itself (self-hosted fonts, the built admin UI). */
export interface Assets {
  font(file: string): Promise<Uint8Array | null>;
  /** A file of the built admin UI by relative path ("index.html", "assets/index-abc123.js"); null when missing or not built. */
  admin?(path: string): Promise<Uint8Array | null>;
}

/** Everything a runtime provides to the portable platform. */
export interface Ports {
  registry: SiteRegistry;
  /** Database of the instance: sites, domains, access tokens. */
  instanceDb: SiteDb;
  /** Prefix of the instance table names, for runtimes where the instance and the site share one database. Default: none. */
  instanceTablePrefix?: string;
  blob: Blob;
  images: Images;
  runner: Runner;
  fetcher: Fetcher;
  assets: Assets;
  /** The practice PayPal on this computer (KEELZEN_PAYPAL_URL): payments go there, and to no real PayPal. Leads to that one address only. */
  practice?: Fetcher & { readonly origin: string };
  /** Unpacks the tables of a WOFF2 file to at most `max` bytes; throws when the data is damaged or longer. */
  brotli?: (body: Uint8Array, max: number) => Promise<Uint8Array>;
  /** What keeps a browser from reading this code as a script; undefined when nothing does. Left out where the host cannot tell (Workers). */
  jsFault?: (code: string) => string | undefined;
  /** Undefined: this host sends no email itself (Node). */
  email?: HostMail;
  /** Largest request body of /api/cmd and /mcp in bytes. Default: MAX_API_BODY. */
  maxApiBody?: number;
  /** Wall clock; tests inject a fixed one. */
  now?: () => Date;
  log?: (level: 'info' | 'warn' | 'error', message: string, data?: Record<string, unknown>) => void;
}
