// Signing in to the admin with email and password.
//   /api/session          POST sign in · DELETE sign out
//   /api/session/devices  GET where the person is signed in · DELETE /<id> or /others: sign out there
//   /api/invitation       POST who an invitation is for · POST /accept: choose the password and be signed in
//
// The admin has the same origin as the public pages, and those can carry scripts of the site. So the cookie alone opens nothing, and no
// path or SameSite rule is relied on, because a script on a public page passes both. A request needs the cookie, which no script can read,
// and beside it the page key in a header. The server writes that key into /admin/ only when a browser opens it as a page of its own, which
// the browser says in Sec-Fetch-Dest and Sec-Fetch-Mode: a script cannot set those headers. The answer is never stored (no-store), cannot be
// framed (frame-ancestors), and a page that opens it in a new window loses its hold on that window (Cross-Origin-Opener-Policy). Another
// website has neither cookie (SameSite) nor key, so a write that was not meant (CSRF) fails twice.
import type { Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { KzError } from '../core/errors.js';
import type { Actor } from '../core/instance.js';
import { takeRate } from '../core/leads.js';
import { isLoopback } from '../core/oauth-clients.js';
import { passwordProblem, MAX_PASSWORD, MIN_PASSWORD, type PasswordProblem } from '../core/password.js';
import { SESSION_MS, plainEmail, type Person, type Session } from '../core/people.js';
import type { Platform } from '../core/platform.js';
import { safeEqual, sha256Hex } from '../core/sha256.js';
import { escAttr, isPlainObject } from '../core/util.js';
import type { Helpers } from './oauth.js';

const MINUTE = 60_000;
/**
 * Tries to sign in. First those of the visitor: `address`, for IPv6 the whole network that a connection gets (/64), and `block`, the /48 that one
 * customer can have. Then those that all visitors share: `account`, one email from everywhere, whether somebody has it or not, and `everybody`,
 * all emails together, because each try costs computing time.
 *
 * Strangers can use up the shared ones, and then the person would be locked out. So each address keeps a few tries that nobody else can take: `own`
 * for one email a day, `ownBlock` for all emails of a block, and `reserve`, the computing time for them. Many addresses can still guess a little,
 * and very many, some hundred new ones every ten minutes, can use up the reserve.
 *
 * A browser where the person signed in before counts for itself (`device`) and nowhere else.
 */
export const SIGN_IN_LIMITS = {
  address: { max: 10, windowMs: 10 * MINUTE },
  block: { max: 30, windowMs: 10 * MINUTE },
  account: { max: 10, windowMs: 15 * MINUTE },
  accountDay: { max: 50, windowMs: 24 * 60 * MINUTE },
  everybody: { max: 200, windowMs: 10 * MINUTE },
  own: { max: 3, windowMs: 24 * 60 * MINUTE },
  ownBlock: { max: 10, windowMs: 24 * 60 * MINUTE },
  reserve: { max: 400, windowMs: 10 * MINUTE },
  device: { max: 10, windowMs: 10 * MINUTE },
  invitation: { max: 30, windowMs: 10 * MINUTE },
};
/**
 * __Host-: only over https and only for this host. Newer browsers also read __Host-Http- and then let no script set such a cookie, so
 * nobody can be handed the session of somebody else. On one's own computer there is no https, and plain names do.
 */
const COOKIES = { session: 'kz_session', device: 'kz_device' } as const;
const SECURE = '__Host-Http-';
const DEVICE_SECONDS = 365 * 24 * 3600;
const MAX_BODY = 4096;
export const PAGE_KEY_HEADER = 'x-keelzen-session';

/** `wait`: how many ms until there may be another try. */
export type SignIn = { person: Person } | { wait: number } | 'wrong' | 'https_needed';

export interface PeopleRoutes {
  /** The person behind a request of the admin; undefined without a good session and the key of its page. */
  actorOf: (c: Context) => Actor | undefined;
  /** /admin/ as this browser may have it, with the page key when somebody is signed in. */
  adminPage: (c: Context, html: string) => { html: string; signedIn: boolean };
  /** Check email and password within the limits. */
  check: (c: Context, email: string, password: string) => Promise<SignIn>;
  /** Whether a password may be sent to this address: over https, or on one's own computer. */
  isSafe: (c: Context) => boolean;
  /** Sign the person in on the browser of this request. */
  start: (c: Context, person: Person, remember: boolean) => Session;
}

/** An IPv6 connection gets a whole network of addresses (/64), and one customer up to 65,536 of those (/48), so they count as one. */
export function network(ip: string, bits: 64 | 48 = 64): string {
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [left = '', right] = ip.toLowerCase().split('::');
  const a = left.split(':').filter(Boolean), b = (right ?? '').split(':').filter(Boolean);
  const all = right === undefined ? a : [...a, ...Array<string>(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return all.slice(0, bits / 16).map((x) => x.replace(/^0+(?=.)/, '')).join(':') + `::/${bits}`;
}

export const passwordError = (problem: PasswordProblem) => ({
  password_short: new KzError('password_short', `The password needs at least ${MIN_PASSWORD} characters.`, 'Three or four words that do not belong together are long and easy to remember.', 'password'),
  password_long: new KzError('password_long', `The password can have at most ${MAX_PASSWORD} characters.`, 'Choose a shorter one.', 'password'),
  password_common: new KzError('password_common', 'This password is easy to guess: it is a common one, or made of your name, your email or the name of the website.', 'Take three or four words that do not belong together.', 'password'),
}[problem]);

export function mountPeople(app: Hono, platform: Platform, h: Helpers): PeopleRoutes {
  const { people, instance } = platform;
  const table = `${instance.p}rate_limits`;

  // ---- where a request comes from ----
  const hostOf = (c: Context) => { try { return new URL(h.origin(c)).hostname; } catch { return ''; } };
  const ownComputer = (c: Context) => { const host = hostOf(c); return isLoopback(host) || host.endsWith('.localhost'); };
  /** Not every proxy says that it took https. The browser does: in Origin, and by sending Sec-Fetch-* at all, which it keeps for safe addresses. */
  const isHttps = (c: Context) => h.origin(c).startsWith('https:') || /^https:/.test(c.req.header('origin') ?? '') || (!ownComputer(c) && c.req.header('sec-fetch-site') !== undefined);
  const isSafe = (c: Context) => ownComputer(c) || isHttps(c);
  /** Sent by a page of this very origin. A browser from before Sec-Fetch-Site still names the origin with everything but a GET. */
  const sameOrigin = (c: Context): boolean => {
    const site = c.req.header('sec-fetch-site');
    if (site !== undefined) return site === 'same-origin';
    const origin = c.req.header('origin');
    if (origin === undefined) return true;
    try { return new URL(origin).host === c.req.header('host'); } catch { return false; }
  };

  // ---- cookies ----
  const read = (c: Context, name: string) => getCookie(c, SECURE + name) ?? (ownComputer(c) ? getCookie(c, name) : undefined);
  const write = (c: Context, name: string, value: string, maxAge?: number) => {
    const secure = isHttps(c);
    setCookie(c, (secure ? SECURE : '') + name, value, { path: '/', httpOnly: true, sameSite: 'Lax', secure, ...(maxAge ? { maxAge } : {}) });
  };
  const forget = (c: Context) => {
    const secure = isHttps(c);
    deleteCookie(c, (secure ? SECURE : '') + COOKIES.session, { path: '/', secure });
  };

  // ---- sessions ----
  const cookieSession = (c: Context) => people.session(read(c, COOKIES.session));
  const sessionOf = (c: Context): Session | undefined => {
    const key = c.req.header(PAGE_KEY_HEADER);
    if (!key || !sameOrigin(c)) return undefined;
    const s = cookieSession(c);
    return s && safeEqual(people.pageKey(s), key) ? s : undefined;
  };
  const start = (c: Context, person: Person, remember: boolean): Session => {
    // Whoever was signed in on this browser is not any more, and nothing of that session is used again.
    const before = cookieSession(c);
    if (before) people.signOut(before.person.id, before.id);
    const { token, session } = people.signIn(person, { remember, userAgent: c.req.header('user-agent') ?? '' });
    write(c, COOKIES.session, token, remember ? SESSION_MS.remembered / 1000 : undefined);
    write(c, COOKIES.device, people.deviceMark(person), DEVICE_SECONDS);
    note(person, 'people.signIn', { session: session.id, remember });
    return session;
  };
  const note = (person: Person, what: string, args: Record<string, unknown>) => instance.journal(`${person.name} (${person.id})`, 'http', what, JSON.stringify(args), true);

  // ---- limits ----
  const now = () => platform.now().getTime();
  const counter = (kind: keyof typeof SIGN_IN_LIMITS, who: string) => ({ key: `in:${kind}:${sha256Hex(`people|${kind}|${who}`).slice(0, 24)}`, ...SIGN_IN_LIMITS[kind] });
  type Counter = ReturnType<typeof counter>;
  /** Count a try. When one of the counters is full, none of them counts, and the answer is how long to wait; else 0. */
  const take = (counters: Counter[]): number => {
    const full = counters.flatMap((k) => { const r = instance.db.get<{ until: number; n: number }>(`SELECT until, n FROM ${table} WHERE key=?`, k.key); return r && r.n >= k.max && r.until > now() ? [r.until - now()] : []; });
    if (full.length) return Math.max(MINUTE, ...full);
    takeRate(instance.db, counters, now(), table);
    return 0;
  };
  const addressOf = (c: Context) => h.ip(c) ?? 'unknown';

  const check: PeopleRoutes['check'] = async (c, email, password) => {
    if (!isSafe(c)) return 'https_needed';
    const who = plainEmail(email), address = network(addressOf(c)), block = network(addressOf(c), 48);
    const account = [counter('account', who), counter('accountDay', who)], own = counter('own', `${address}|${who}`);
    const device = people.knownDevice(email, read(c, COOKIES.device));
    /** What a right password makes free again. */
    let free = [...account, own];
    if (device) {
      const wait = take([counter('device', device)]);
      if (wait) return { wait };
    } else {
      // The visitor first: whoever is over those limits must not use up the tries of the account too.
      const wait = take([counter('address', address), counter('block', block)]);
      if (wait) return { wait };
      const shared = take([counter('everybody', ''), ...account]);
      if (shared) {
        const alone = take([own, counter('ownBlock', block), counter('reserve', '')]);
        if (alone) return { wait: Math.min(shared, alone) };
        // Those who filled the counters of the account get no new tries because the person came in beside them.
        free = [own];
      }
    }
    const person = await people.check(email, password);
    if (!person) return 'wrong';
    for (const { key } of free) instance.db.run(`DELETE FROM ${table} WHERE key=?`, key);
    return { person };
  };

  // ---- answers ----
  const ok = (c: Context, data: unknown) => c.json({ ok: true, data }, 200, { 'cache-control': 'no-store' });
  const no = (c: Context, status: number, e: KzError, headers: Record<string, string> = {}) => c.json({ ok: false, error: e.toJSON() }, status as 400, { 'cache-control': 'no-store', ...headers });
  const tooMany = (c: Context, wait: number) => no(c, 429, new KzError('too_many_tries', 'Too many tries.', `Try again in ${Math.ceil(wait / MINUTE)} minutes, or ask for a new link.`, undefined, { minutes: Math.ceil(wait / MINUTE) }), { 'retry-after': String(Math.ceil(wait / 1000)) });
  const httpsNeeded = () => new KzError('https_needed', 'Passwords are only sent over https.', 'Open this page with https:// in front of the address, or sign in with an access token.');
  const signedOut = (c: Context) => no(c, 401, new KzError('unauthorized', 'You are signed out.', 'Sign in again.'));
  const badLink = (c: Context) => no(c, 410, new KzError('invitation_ended', 'This link was used, replaced by a newer one, or is too old.', 'Ask the person who sent it for a new one.'));

  /** The JSON of a request that a page of this origin sent. No form can send it, and nothing here allows another origin to. */
  const body = async (c: Context): Promise<Record<string, unknown> | Response> => {
    if (!sameOrigin(c)) return no(c, 403, new KzError('other_origin', 'This request came from another website.', 'Open the admin and try again there.'));
    if (!/^application\/json\b/i.test(c.req.header('content-type') ?? '')) return no(c, 415, new KzError('invalid_body', 'Send JSON.', 'Set the header Content-Type: application/json.'));
    let v: unknown;
    try { v = JSON.parse(await h.readBody(c.req.raw, MAX_BODY)); } catch { /* answered below */ }
    return isPlainObject(v) ? v : no(c, 400, new KzError('invalid_json', 'The body is not a JSON object.', 'Send a JSON object.'));
  };
  const text = (v: unknown) => (typeof v === 'string' ? v : '');

  app.post('/api/session', async (c) => {
    const q = await body(c);
    if (q instanceof Response) return q;
    const r = await check(c, text(q.email), text(q.password));
    if (r === 'https_needed') return no(c, 400, httpsNeeded());
    // One answer for every reason: no such person, no password yet, wrong password.
    if (r === 'wrong') return no(c, 401, new KzError('sign_in_failed', 'Email or password is wrong.', 'If you forgot the password, ask an admin of the website for a new link.'));
    if ('wait' in r) return tooMany(c, r.wait);
    return ok(c, { key: people.pageKey(start(c, r.person, q.remember === true)) });
  });
  app.delete('/api/session', (c) => {
    const s = sessionOf(c);
    if (!s) return signedOut(c);
    people.signOut(s.person.id, s.id);
    forget(c);
    note(s.person, 'people.signOut', { session: s.id });
    return ok(c, {});
  });

  app.get('/api/session/devices', (c) => {
    const s = sessionOf(c);
    return s ? ok(c, { devices: people.devices(s.person.id).map((d) => ({ ...d, here: d.id === s.id })) }) : signedOut(c);
  });
  app.delete('/api/session/devices/:id', (c) => {
    const s = sessionOf(c);
    if (!s) return signedOut(c);
    const id = c.req.param('id');
    const ended = id === 'others' ? people.signOutAll(s.person.id, s.id) : Number(people.signOut(s.person.id, id));
    if (id === s.id) forget(c);
    note(s.person, 'people.signOut', { session: id });
    return ok(c, { ended });
  });

  // ---- invitations ----
  const websiteOf = (c: Context, person: Person) => { const slug = person.site ?? h.siteOf(c); return slug && instance.hasSite(slug) ? platform.site(slug) : undefined; };
  /** The person a link is for, or the answer that refuses it. */
  const invited = async (c: Context): Promise<{ q: Record<string, unknown>; person: Person } | Response> => {
    const q = await body(c);
    if (q instanceof Response) return q;
    const wait = take([counter('invitation', network(addressOf(c)))]);
    if (wait) return tooMany(c, wait);
    const person = people.invited(text(q.token));
    return person ? { q, person } : badLink(c);
  };
  app.post('/api/invitation', async (c) => {
    const r = await invited(c);
    if (r instanceof Response) return r;
    const { person } = r, settings = websiteOf(c, person)?.settings();
    return ok(c, { name: person.name, email: person.email, again: person.hasPassword, ...(settings ? { site: settings.name } : {}) });
  });
  app.post('/api/invitation/accept', async (c) => {
    const r = await invited(c);
    if (r instanceof Response) return r;
    if (!isSafe(c)) return no(c, 400, httpsNeeded());
    const { q, person } = r, password = text(q.password), site = websiteOf(c, person);
    const problem = passwordProblem(password, [person.name, person.email, site?.settings().name, site?.slug, hostOf(c)]);
    if (problem) return no(c, 400, passwordError(problem));
    const done = await people.accept(text(q.token), password);
    if (!done) return badLink(c);
    note(done, 'people.password', { again: person.hasPassword });
    return ok(c, { key: people.pageKey(start(c, done, q.remember === true)) });
  });

  return {
    check, isSafe, start,
    actorOf: (c) => {
      const s = sessionOf(c);
      return s && { id: s.person.id, name: s.person.name, scopes: [s.person.role], site: s.person.site, via: 'http', session: s.id };
    },
    adminPage: (c, html) => {
      const opened = c.req.header('sec-fetch-dest') === 'document' && c.req.header('sec-fetch-mode') === 'navigate';
      const s = opened ? cookieSession(c) : undefined;
      const meta = (name: string, content: string) => `<meta name="${name}" content="${escAttr(content)}">`;
      const extra = (s ? meta('kz-session', people.pageKey(s)) : '') + (people.anyPassword ? '' : meta('kz-sign-in', 'token'));
      return { html: extra ? html.replace(/<head[^>]*>/i, (head) => head + extra) : html, signedIn: !!s };
    },
  };
}
