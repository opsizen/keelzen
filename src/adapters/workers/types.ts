// The small part of the Cloudflare Workers API the adapter uses, so the build needs no extra type package.

export interface SqlCursor {
  toArray(): Record<string, unknown>[];
}
export interface SqlStorage {
  exec(query: string, ...bindings: unknown[]): SqlCursor;
}
export interface DurableStorage {
  sql: SqlStorage;
  transactionSync<T>(fn: () => T): T;
  setAlarm(at: number): Promise<void>;
  deleteAlarm(): Promise<void>;
}
export interface DurableState {
  storage: DurableStorage;
  waitUntil(p: Promise<unknown>): void;
}
export interface FetchBinding {
  fetch(req: Request): Promise<Response>;
}
/** What a Worker gets next to the request: work that goes on after the answer. */
export interface ExecutionContext {
  waitUntil(p: Promise<unknown>): void;
}
/** Cloudflare Images binding: https://developers.cloudflare.com/images/optimization/binding/ */
export interface ImagesBinding {
  info(image: ReadableStream<Uint8Array>): Promise<{ format: string; width?: number; height?: number }>;
  input(image: ReadableStream<Uint8Array>): ImageTransformer;
}
export interface ImageTransformer {
  transform(o: { width: number; height?: number; fit: 'scale-down' | 'pad'; background?: string }): ImageTransformer;
  output(o: { format: string; quality?: number }): Promise<{ response(): Response }>;
}
export interface DurableNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): FetchBinding;
}

/** Bindings and secrets of the Worker (wrangler.jsonc). */
export interface WorkerEnv {
  /** The one Durable Object that holds the installation. */
  KEELZEN: DurableNamespace;
  /** Built admin UI and fonts (dist/workers/assets). */
  ASSETS: FetchBinding;
  /** Cloudflare Images; without it pictures are served as uploaded. */
  IMAGES?: ImagesBinding;
  /** Secret asked for on the first-run setup page. */
  KEELZEN_SETUP_KEY?: string;
  /** cloudflare (default): public pages allow the Cloudflare Web Analytics beacon; none: they do not. */
  KEELZEN_ANALYTICS?: string;
}
