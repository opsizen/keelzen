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
export interface EmailAddress { email: string; name: string }
/** Email binding (`send_email`): https://developers.cloudflare.com/email-service/api/send-emails/workers-api/ */
export interface EmailBinding {
  /** Rejects with an Error that has a `code` like E_RECIPIENT_NOT_ALLOWED. */
  send(message: { from: string | EmailAddress; to: string[]; subject: string; text: string; html?: string; replyTo?: string }): Promise<{ messageId: string }>;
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
  /** Email about new leads; there after a deploy with --email (scripts/email-binding.mjs). */
  EMAIL?: EmailBinding;
  /** Secret asked for on the first-run setup page. */
  KEELZEN_SETUP_KEY?: string;
  /** cloudflare (default): public pages allow the Cloudflare Web Analytics beacon; none: they do not. */
  KEELZEN_ANALYTICS?: string;
  /** Address of the practice PayPal on this computer (npm run start:workers hands it on); only for the simulator. */
  KEELZEN_PAYPAL_URL?: string;
}
