// Requests to an old website: a few at a time, no more than one call may send, and none to a server that asks for a break.
import { KzError, fail } from '../core/errors.js';
import { withoutPasswords } from '../core/net.js';
import type { Fetcher } from '../core/ports.js';
import { tryDecode } from '../core/util.js';

/** Where the host sets no limit; how long somebody waits for the answer of one call; and how long it asks at least, once it has begun to. */
const PER_CALL = 400, SECONDS = 25, ASKING = 10;
/** So many without an answer one after the other: the old server is down or blocks us. And so many steps to another address, each a request of its own. */
const GIVE_UP = 4, STEPS = 4;

export interface Answer {
  /** 0: no answer. */
  status: number;
  /** The address at the end of the redirects. */
  url: string;
  headers: Record<string, string>;
  body: Uint8Array;
  /** The file is bigger than asked for. */
  tooBig?: boolean;
  /** Why there is no answer to read, where that is known: "leads in a circle". */
  why?: string;
  /** How often it was asked for: 0 when this call may send no more, 1 when its time was up after the first try. */
  tries: number;
}
const CIRCLE = 'leads in a circle';
/** Keelzen did not ask: the address is in a private network, or one leads there. */
export const PRIVATE = 'is in a private network';
const reasonOf = (e: KzError): string | undefined => { const { why } = (e.data ?? {}) as { why?: string }; return e.code === 'url_forbidden' ? PRIVATE : why === 'too many redirects' ? CIRCLE : why; };
/** Why there is no status. */
export const silence = (a: Answer): string => a.why ?? 'no answer';
export const textIn = (a: Answer): string => new TextDecoder().decode(a.body);
/** JSON of a server that may write a warning of PHP before it. */
export function jsonIn(a: Answer): unknown {
  const text = textIn(a);
  for (const start of [0, text.search(/[[{]"?/), text.search(/\n[[{]/) + 1]) if (start >= 0) try { return JSON.parse(text.slice(start).trim()); } catch { /* not from here */ }
  return undefined;
}

export class Visits {
  used = 0;
  /** Seconds until a server wants to hear from us again, and why: "example.com asks for a break." This call ends then. */
  pause?: number;
  why = '';
  private silent = 0;
  private readonly living = new Map<string, Promise<boolean>>();
  private readonly started = Date.now();
  private asking?: number;
  private readonly limit: number;

  /**
   * `key`: "user:password", which only goes to the website `home`. `slow`: how often an address gave no answer in time, from one call to the next. Twice is enough:
   * then the calls go on without it. Else it would take all the time of each of them, and nothing behind it would ever come.
   */
  constructor(private readonly fetcher: Fetcher, public home: string, public key?: string, private readonly slow: Record<string, number> = {}) {
    this.limit = Math.min(fetcher.perCall ?? PER_CALL, PER_CALL);
  }

  get seconds(): number { return Math.round((Date.now() - this.started) / 100) / 10; }
  /** Nobody has answered for some time. */
  get quiet(): boolean { return this.silent >= GIVE_UP; }
  /** The time of this call is up. */
  get late(): boolean { return this.seconds > SECONDS; }
  /** How many more this call may send. On a slow computer the work before the first one can take all the time: then it is sent all the same, or the next call would come no farther. */
  get left(): number { return this.pause !== undefined || (this.late && this.asking !== undefined && Date.now() - this.asking > ASKING * 1000) ? 0 : this.limit - this.used; }
  /** Ends this call, so that a server gets its break. */
  rest(seconds: number, address: string, why: string): void {
    this.why = `${new URL(address).host} ${why}.`;
    this.pause = Math.max(this.pause ?? 0, seconds);
  }

  /** Whether the server of an address answers at all: one page or file that hangs says nothing about the others. */
  lives(url: string): Promise<boolean> {
    const front = `${new URL(url).origin}/`, had = this.living.get(front);
    if (had || this.used >= this.limit) return had ?? Promise.resolve(true);
    this.used++;
    const asked = this.fetcher.safeFetch(front, { maxBytes: 1, timeoutMs: 10_000, maxRedirects: STEPS }).then(() => true, (e) => { if (!(e instanceof KzError)) throw e; return e.code === 'too_large' || !!reasonOf(e); }).finally(() => this.living.delete(front));
    this.living.set(front, asked);
    return asked;
  }

  /** Never throws: an address that cannot be asked for has the status 0. `signedIn`: with the key. `patient: false`: no break for a server that asks for one or is silent. `most`: so many tries. */
  async get(url: string, o: { max?: number; signedIn?: boolean; seconds?: number; patient?: boolean; most?: number } = {}): Promise<Answer> {
    const none = (tries: number, more: Partial<Answer> = {}): Answer => ({ status: 0, url, headers: {}, body: new Uint8Array(), tries, ...more }), { patient = true, most = 2 } = o;
    const headers = o.signedIn && this.key && url.startsWith(`${this.home}/`) ? { authorization: `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(this.key)))}` } : undefined;
    // A second try, because one of some hundred requests gets lost now and then.
    for (let i = 0; i < most && (this.slow[url] ?? 0) < 2; i++) {
      if (this.left <= 0) return none(i);
      this.used++;
      this.asking ??= Date.now();
      const began = Date.now(), timeoutMs = (o.seconds ?? 15) * 1000;
      try {
        const r = await this.fetcher.safeFetch(url, { maxBytes: o.max ?? 8 * 1024 * 1024, timeoutMs, maxRedirects: STEPS, ...(headers ? { headers } : {}) });
        if (r.url !== url) this.used++;
        if (r.status === 429 || r.status === 503) {
          if (patient) this.rest(Math.min(300, Math.max(15, Number(r.headers['retry-after']) || 30)), r.url, 'asks for a break');
          return none(i + 1, { status: r.status });
        }
        this.silent = 0;
        return { status: r.status, url: r.url, headers: r.headers, body: r.body, tries: i + 1 };
      } catch (e) {
        if (!(e instanceof KzError)) throw e;
        if (e.code === 'too_large') return none(i + 1, { tooBig: true });
        const why = reasonOf(e);
        if (why === CIRCLE) this.used += STEPS;
        if (why) return none(2, { why });
        if (Date.now() - began > timeoutMs * 0.9) this.slow[url] = (this.slow[url] ?? 0) + 1;
        // Another website that is gone says nothing about this one.
        if (!url.startsWith(`${this.home}/`) || ++this.silent < GIVE_UP) continue;
        if (await this.lives(url)) this.silent = 0; else if (patient) this.rest(60, url, 'does not answer');
      }
    }
    return none(2);
  }

  /** `fn` for each, a few at a time and in their order, as long as this call may send. What was not begun is undefined. */
  async each<T, R>(list: T[], fn: (x: T) => Promise<R>): Promise<(R | undefined)[]> {
    const out: (R | undefined)[] = list.map(() => undefined);
    let next = 0;
    const worker = async () => { while (next < list.length && this.left > 0) { const i = next++; out[i] = await fn(list[i]!); } };
    await Promise.all(Array.from({ length: 4 }, worker));
    return out;
  }
}

/** "example.com" or "https://example.com/blog/wp-admin/" → the address of the website without a slash at its end. */
export function homeOf(typed: string, field?: string): string {
  const u = URL.parse(/^https?:/i.test(typed) ? typed : `https://${typed}`) ?? fail('invalid_input', `"${withoutPasswords(typed, true)}" is no address of a website.`, 'Send it like "https://www.example.com".', field);
  const home = (u.username || !hasPassword(u, typed) ? u.origin + u.pathname : homeOf(typed.slice(typed.lastIndexOf('@') + 1), field)).replace(/\/wp-(?:admin|login|json)\b.*$/, '').replace(/(?<!\/)\/+$/, '');
  // Dropped without a word, somebody would take it for used; and the address stands in more places than a key.
  if (hasPassword(u, typed)) fail('invalid_input', 'A user name or a password stands in this address.', `Send the address alone: "${home}". For a closed REST API import.wordpress takes the two beside it: "source":{"url":"${home}","user":"…","key":"…"}, in a shell --user and --key.`, field);
  return home;
}
/** Whether a name and a password stand in an address that somebody has typed. With a "/" or a "?" in the password the name is where the website should be. */
export const hasPassword = (u: URL, typed: string): boolean => !!(u.username || u.password) || (!u.hostname.includes('.') && withoutPasswords(typed, true) !== typed);
/** What a website is remembered by: its name without "www.". */
export const hostOf = (home: string): string => new URL(home).host.replace(/^www\./, '');
/** The name under which it answers itself, "www.example.com"; undefined for an address without one, like 127.0.0.1. */
export const mainNameOf = (home: string): string | undefined => { const { hostname } = new URL(home); return /\.[a-z][a-z0-9-]*$/.test(hostname) ? hostname : undefined; };
/** Whether a key that was given for `home` may go to an address: on the same website, with or without "www.", and never from https back to http, where others can read it. */
export const mayFollow = (home: string, to: string): boolean => hostOf(home) === hostOf(to) && (new URL(home).protocol === 'http:' || new URL(to).protocol === 'https:');
/** The path of an address of the old website, as people read it and without a slash at its end; undefined for another website. */
export function pathOn(home: string, address: string): string | undefined {
  let u: URL, h: URL;
  try { u = new URL(address, home); h = new URL(home); } catch { return undefined; }
  const plain = (host: string) => host.replace(/^www\./, '');
  if (!/^https?:$/.test(u.protocol) || plain(u.hostname) !== plain(h.hostname) || u.port !== h.port) return undefined;
  return (tryDecode(u.pathname, decodeURI) ?? u.pathname).normalize('NFC').replace(/\/{2,}/g, '/').replace(/(?<=.)\/$/, '');
}
