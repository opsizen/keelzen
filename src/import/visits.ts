// Requests to an old website: a few at a time, no more than one call may send, and none to a server that asks for a break.
import { inShell } from '../core/calls.js';
import { KzError, fail } from '../core/errors.js';
import { withoutPasswords } from '../core/net.js';
import type { Fetcher } from '../core/ports.js';
import { tryDecode } from '../core/util.js';

/** Where the host sets no limit; how long somebody waits for the answer of one call; and how long it asks at least, once it has begun to. */
const PER_CALL = 400, SECONDS = 25, ASKING = 10;
/** So many without an answer one after the other: the old server is down or blocks us. And so many steps to another address, each a request of its own. */
const GIVE_UP = 4, STEPS = 4;
/** So often a server may ask for a break in place of one address, and so often keep silent for it. Then nobody waits for this one any more. */
const BREAKS = 3, TRIES = 2;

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
  /** So many seconds were not enough for it. */
  slow?: number;
  /** Not its last word: this call may send no more, or the server gets its break first. The next call asks for it again. */
  later?: boolean;
}
/** What old servers have not given, from one call to the next, so that no address keeps the others waiting for ever. */
export interface Trouble {
  /** How often an address was refused, or nobody answered for it. */
  no: Record<string, number>;
  /** Servers that have asked for a break. They count requests, so they get one after the other. true: one address did not come after its breaks either. */
  asks: Record<string, boolean>;
  /** The address of what each server gave last, beside files. */
  gave: Record<string, string>;
}
export const noTrouble = (): Trouble => ({ no: {}, asks: {}, gave: {} });
/** What was said, by address, for the next call too. */
export type Heard = Record<string, Omit<Answer, 'body'> & { body: string }>;
const CIRCLE = 'leads in a circle';
/** Keelzen did not ask: the address is in a private network, or one leads there. */
export const PRIVATE = 'is in a private network';
const reasonOf = (e: KzError): string | undefined => { const { why } = (e.data ?? {}) as { why?: string }; return e.code === 'url_forbidden' ? PRIVATE : why === 'too many redirects' ? CIRCLE : why; };
/** Nobody has said anything. */
export const isSilent = (a: Answer): boolean => !a.status && !a.tooBig && !a.why;
/** Why an address did not give what stands there. */
export const reasonFor = (a: Pick<Answer, 'status' | 'why' | 'slow'>): string => a.why ?? (a.status ? `HTTP ${a.status}` : a.slow ? `no answer within ${a.slow} seconds` : 'no answer');
/** Whether an old website is open, as far as anybody knows, and gives nothing at the moment: it asks for one break after the other, or does not answer. */
export const isBusy = (why: string): boolean => /^no answer|^HTTP (?:429|503)$/.test(why);
/** The same, or its server has stumbled, which can stay so. */
export const isForNow = (why: string): boolean => isBusy(why) || /^HTTP 5\d\d$/.test(why);
/** The page where people sign in, to which a closed website leads its visitors, whatever they ask for. */
const LOGIN = /\/wp-login\.php|[?&](?:redirect_to|password-protected)=/i;
export const CLOSED = 'leads to the login page';
/** The domain of the old website leads to one on Keelzen, most often this one. */
export const MOVED = 'Keelzen answers there by now';
/** It answers with a page of its own as if all were well, tries out the browser with that, and lets it load the address once more. */
const GUARD = 'a firewall there looks at each visitor first';
/** The same page as everywhere, like that of a website which is closed for building. */
export const OTHER = 'another page stands at its address';
const isGuard = (html: string): boolean => html.length < 100_000 && /^\s*<(?!\?xml)/.test(html) && !/<a\s|<meta\s[^<>]{0,300}(?:description|og:title)/i.test(html) && /<meta\s[^<>]{0,300}refresh|\blocation\b|document\.cookie|<noscript/i.test(html);
export const textIn = (a: Answer): string => new TextDecoder().decode(a.body);
/** JSON of a server that may write a warning of PHP before it. */
export function jsonIn(a: Answer): unknown {
  const text = textIn(a);
  for (const start of [0, text.search(/[[{]"?/), text.search(/\n[[{]/) + 1]) if (start >= 0) try { return JSON.parse(text.slice(start).trim()); } catch { /* not from here */ }
  return undefined;
}

/** Longer answers are not kept for the next call. */
const LONG = 4 * 1024 * 1024;

/** `signedIn`: with the key. `file`: one that is kept as soon as it is here. `tries`: how often, while nobody answers. `patient: false`: no break for a website that does not answer at all. */
interface Ask { max?: number; signedIn?: boolean; file?: boolean; seconds?: number; tries?: number; patient?: boolean }

export class Visits {
  used = 0;
  /** How many of them somebody has answered. */
  answers = 0;
  /** Seconds until a server wants to hear from us again, and why: "example.com asks for a break." This call ends then. */
  pause?: number;
  why = '';
  /** Something waits for the next call. */
  missed = false;
  /** The old website is not there any more, and nobody asks for it. */
  gone = false;
  /** The website to which the key goes. */
  keyed: string;
  private silent = 0;
  private readonly looks = new Map<string, Promise<number | undefined>>();
  private readonly turns = new Map<string, Promise<unknown>>();
  private readonly started = Date.now();
  private asking?: number;
  private readonly limit: number;

  /** `key`: "user:password". `heard`: what was said before is not asked for again, and what is said now stands there too. */
  constructor(private readonly fetcher: Fetcher, public home: string, public key?: string, private readonly trouble = noTrouble(), public heard?: Heard) {
    this.limit = Math.min(fetcher.perCall ?? PER_CALL, PER_CALL);
    this.keyed = home;
  }

  get seconds(): number { return Math.round((Date.now() - this.started) / 100) / 10; }
  /** Nobody has given anything for some time. */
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

  /** A short look at what a server says to an address now; undefined: nobody answers. */
  private look(url: string): Promise<number | undefined> {
    const had = this.looks.get(url);
    if (had) return had;
    this.used++;
    const asked = this.fetcher.safeFetch(url, { maxBytes: 1, timeoutMs: 10_000, maxRedirects: STEPS }).then((r) => r.status, (e) => { if (!(e instanceof KzError)) throw e; return e.code === 'too_large' || reasonOf(e) ? 200 : undefined; }).finally(() => this.looks.delete(url));
    this.looks.set(url, asked);
    return asked;
  }
  /** Whether the server of an address answers at all: one page or file that hangs says nothing about the others. */
  async lives(url: string): Promise<boolean> { return this.used >= this.limit || (await this.look(`${new URL(url).origin}/`)) !== undefined; }
  /** Whether a server refuses this one address alone, and still gives what it gave last. Then no break helps. */
  private async refusesOne(host: string): Promise<boolean> {
    const gave = this.trouble.gave[host], now = gave === undefined ? 200 : this.used >= this.limit ? undefined : await this.look(gave);
    if (now === undefined || now === 429 || now === 503) return false;
    if (gave !== undefined) this.silent = 0;
    return true;
  }

  /** Never throws: an address that cannot be asked for has the status 0. */
  async get(url: string, o: Ask = {}): Promise<Answer> {
    const name = `${o.signedIn ? 'key ' : ''}${url}`, had = this.heard?.[name], host = URL.parse(url)?.host ?? '', ask = () => this.ask(url, host, o);
    if (had) return { ...had, body: new TextEncoder().encode(had.body) };
    const mine = this.trouble.asks[host] === undefined ? ask() : (this.turns.get(host) ?? Promise.resolve()).then(ask, ask);
    this.turns.set(host, mine);
    const a = await mine;
    // While nobody answers at all, that this one did not come says nothing.
    if (a.later || (this.quiet && this.pause !== undefined && isSilent(a))) this.missed = true; else if (this.heard && !o.file && a.body.length < LONG) this.heard[name] = { ...a, body: textIn(a) };
    return a;
  }
  /** A public page of the old website. Once its domain leads here, this website answers in its place, and a firewall can do so too: that says nothing of the old one. */
  async page(url: string): Promise<Answer> {
    const a = await this.get(url), html = textIn(a), body = new Uint8Array();
    if (html.includes('<script src="/_kz/')) return { ...a, status: 0, body, why: MOVED };
    return a.status === 200 && isGuard(html) ? { ...a, status: 403, body, why: GUARD } : a;
  }
  private async ask(url: string, host: string, { max = 8 * 1024 * 1024, signedIn, file, seconds = 15, tries = TRIES, patient = true }: Ask): Promise<Answer> {
    const none = (more: Partial<Answer> = {}): Answer => ({ status: 0, url, headers: {}, body: new Uint8Array(), ...more }), { no, asks } = this.trouble, ours = this.isHome(url);
    const headers = signedIn && this.key && url.startsWith(`${this.keyed}/`) ? { authorization: `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(this.key)))}` } : undefined;
    // More than one try, because one of some hundred requests gets lost now and then.
    for (;;) {
      if (this.gone && ours) return none();
      if (this.left <= 0) return none({ later: true });
      this.used++;
      this.asking ??= Date.now();
      const began = Date.now();
      try {
        const r = await this.fetcher.safeFetch(url, { maxBytes: max, timeoutMs: seconds * 1000, maxRedirects: STEPS, ...(headers ? { headers } : {}) });
        if (r.url !== url) this.used++;
        if (r.status === 429 || r.status === 503) {
          no[url] = (no[url] ?? 0) + 1;
          if (no[url] < BREAKS && !(asks[host] && await this.refusesOne(host))) {
            asks[host] ??= false;
            this.rest(Math.min(300, Math.max(15, Number(r.headers['retry-after']) || 30)), r.url, 'asks for a break');
            return none({ status: r.status, later: true });
          }
          asks[host] = true;
          if (ours && ++this.silent >= GIVE_UP) this.rest(60, url, 'asks for a break each time');
          return none({ status: r.status });
        }
        this.came(url);
        if (!file) this.trouble.gave[host] = url;
        if (LOGIN.test(r.url) && !LOGIN.test(url)) return none({ status: 401, why: CLOSED });
        // As Cloudflare says it, before a website and on a Worker.
        if (r.status === 525 || r.status === 526) return none({ why: 'its certificate is not valid' });
        return { status: r.status, url: r.url, headers: r.headers, body: r.body };
      } catch (e) {
        if (!(e instanceof KzError)) throw e;
        const why = reasonOf(e);
        if (why === CIRCLE) this.used += STEPS;
        if (e.code === 'too_large' || why) { this.came(url); return none(why ? { why } : { tooBig: true }); }
        no[url] = (no[url] ?? 0) + 1;
        // Another website that is gone says nothing about this one.
        if (ours && ++this.silent >= GIVE_UP) { if (await this.lives(url)) this.silent = 0; else if (patient) this.rest(60, url, 'does not answer'); }
        if (no[url] >= tries) return none(Date.now() - began >= seconds * 1000 ? { slow: seconds } : {});
      }
    }
  }
  private isHome(url: string): boolean { return [this.home, this.keyed].some((x) => url.startsWith(`${x}/`)); }
  private came(url: string): void {
    if (this.isHome(url)) this.silent = 0;
    this.answers++;
    delete this.trouble.no[url];
  }

  /** `fn` for each, a few at a time and in their order, as long as this call may send. What was not begun is undefined. */
  async each<T, R>(list: T[], fn: (x: T) => Promise<R>): Promise<(R | undefined)[]> {
    const out: (R | undefined)[] = list.map(() => undefined);
    let next = 0;
    const worker = async () => { while (next < list.length && this.left > 0) { const i = next++; out[i] = await fn(list[i]!); } };
    await Promise.all(Array.from({ length: 4 }, worker));
    if (next < list.length) this.missed = true;
    return out;
  }
}

/** "example.com" or "https://example.com/blog/wp-admin/" → the address of the website without a slash at its end. */
export function homeOf(typed: string, field?: string): string {
  const web = /^https?:/i.test(typed), u = URL.parse(web ? typed : `https://${typed}`);
  // "https://.." is none, because no website has an empty name, and neither is "file:///etc" or "htp://example.com".
  if (!u || /^\.|\.\./.test(u.hostname) || (!web && /^[a-z][a-z\d+.-]*:\/\//i.test(typed))) return fail('invalid_input', `"${withoutPasswords(typed, true)}" is no address of a website.`, 'Send it like "https://www.example.com".', field);
  const home = (u.username || !hasPassword(u, typed) ? u.origin + u.pathname : homeOf(typed.slice(typed.lastIndexOf('@') + 1), field)).replace(/\/wp-(?:admin|login|json)\b.*$/, '').replace(/(?<!\/)\/+$/, '');
  // Dropped without a word, somebody would take it for used; and the address stands in more places than a key.
  if (hasPassword(u, typed)) fail('invalid_input', 'A user name or a password stands in this address.', `Send the address alone: "${home}". For a closed REST API ${inShell(`import.wordpress takes the two beside it: "source":{"url":"${home}","user":"…","key":"…"}, in a shell --user and --key`, 'give the two beside it, with --user and --key')}.`, field);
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
