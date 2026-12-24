// People who sign in to the admin with email and password: who they are, their invitations and where they are signed in. Access tokens
// (instance.ts) stand beside them, for machines and for the first setup.
//
// A person is good for one role on one site or on all. Everything is read from the database with each request, so a smaller role, a removal
// or an ended session counts at once, also for the apps that the person connected (oauth.ts). The endpoints and cookies are in
// http/people.ts, the rules for passwords in password.ts.
import type { Platform } from './platform.js';
import type { Scope } from './instance.js';
import { fail } from './errors.js';
import { EMAIL_RE } from './forms.js';
import { checkPassword, hashPassword, outdated } from './password.js';
import { hmacSha256Hex, safeEqual, sha256Hex } from './sha256.js';
import { randomHex, randomToken } from './util.js';

/** What a person can be, narrow to wide: the scopes of the same name. */
export const ROLES = ['content', 'design', 'publish', 'admin'] as const;
export type Role = (typeof ROLES)[number];

const HOUR = 3600_000;
const DAY = 24 * HOUR;
export const INVITE_DAYS = 7;
/** How long somebody stays signed in: with "remember", and without it, when the browser forgets the session at its end at the latest. */
export const SESSION_MS = { remembered: 30 * DAY, short: 24 * HOUR };
/** Of more devices the ones that were not used for the longest time are signed out. */
const MAX_SESSIONS = 50;

export interface Person {
  id: string;
  name: string;
  email: string;
  role: Role;
  /** null: every site. */
  site: string | null;
  createdAt: string;
  /** False until the person opened an invitation and chose a password. */
  hasPassword: boolean;
  /** The end of the invitation that waits, if there is one. */
  invitedUntil?: string;
  signedInAt?: string;
}
/** A person as the admin lists it. */
export interface ListedPerson extends Person { devices: number; lastSeenAt?: string }
export interface Session { id: string; person: Person; hash: string }
export interface Device { id: string; name: string; signedInAt: string; lastSeenAt: string; expiresAt: string }

interface PersonRow { id: string; name: string; email: string; role: Role; site: string | null; password: string | null; invite_expires_at: string | null; created_at: string; signed_in_at: string | null }

/** A name on one line, without characters that nobody sees or that turn the text around. */
const plainName = (name: string) => [...name.replace(/[\p{C}\p{Z}]+/gu, ' ').trim()].slice(0, 80).join('');
export const plainEmail = (email: string) => email.normalize('NFKC').trim().toLowerCase();

const BROWSERS: [RegExp, string][] = [[/\bEdgA?\//, 'Edge'], [/\bOPR\//, 'Opera'], [/\bSamsungBrowser\//, 'Samsung Internet'], [/\b(?:Firefox|FxiOS)\//, 'Firefox'], [/\b(?:Chrome|CriOS)\//, 'Chrome'], [/\bSafari\//, 'Safari']];
const SYSTEMS: [RegExp, string][] = [[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X|Macintosh/, 'Mac'], [/CrOS/, 'ChromeOS'], [/Linux/, 'Linux']];
/** "Chrome, Windows": enough to know one's own device again. Empty: a browser that Keelzen does not know. */
export const deviceName = (userAgent: string) => [BROWSERS, SYSTEMS].map((list) => list.find(([re]) => re.test(userAgent))?.[1]).filter(Boolean).join(', ');

export class People {
  private readonly p: string;
  constructor(private readonly platform: Platform) {
    this.p = platform.instance.p;
  }
  private get db() {
    return this.platform.instance.db;
  }
  /** Now, or `ms` later. All times in the tables have this form, so they compare as text. */
  private iso(ms = 0) {
    return new Date(this.platform.now().getTime() + ms).toISOString();
  }
  private person(r: PersonRow): Person {
    return {
      id: r.id, name: r.name, email: r.email, role: r.role, site: r.site, createdAt: r.created_at, hasPassword: r.password !== null,
      ...(r.invite_expires_at && r.invite_expires_at > this.iso() ? { invitedUntil: r.invite_expires_at } : {}), ...(r.signed_in_at ? { signedInAt: r.signed_in_at } : {}),
    };
  }
  private row(id: string): PersonRow {
    return this.db.get<PersonRow>(`SELECT * FROM ${this.p}people WHERE id=?`, id) ?? fail('person_not_found', `No person "${id}".`, 'List them with people.list.', 'id');
  }

  // ---- who there is ----
  get(id: string): Person {
    return this.person(this.row(id));
  }
  /** Everybody, or those who may work on `site`. */
  list(site?: string): ListedPerson[] {
    const rows = this.db.all<PersonRow & { devices: number; seen: string | null }>(
      `SELECT w.*, COUNT(s.id) AS devices, MAX(s.used_at) AS seen FROM ${this.p}people w LEFT JOIN ${this.p}sessions s ON s.person_id = w.id AND s.expires_at > ?
       WHERE (? IS NULL OR w.site = ? OR w.site IS NULL) GROUP BY w.id ORDER BY w.created_at, w.id`, this.iso(), site ?? null, site ?? null);
    return rows.map((r) => ({ ...this.person(r), devices: r.devices, ...(r.seen ?? r.signed_in_at ? { lastSeenAt: r.seen ?? r.signed_in_at! } : {}) }));
  }
  /** Whether anybody can sign in with a password: before that the sign-in page asks for an access token first. */
  get anyPassword(): boolean {
    return !!this.db.get(`SELECT id FROM ${this.p}people WHERE password IS NOT NULL LIMIT 1`);
  }
  private checkPlace(role: Role, site: string | null): void {
    if (role === 'admin' && site) fail('invalid_role', 'An admin works on every site and cannot be bound to one.', 'Use the role publish for one site, or omit "site".', 'role');
    if (site && !this.platform.instance.hasSite(site)) fail('site_not_found', `Site "${site}" does not exist.`, 'List sites with site.list.', 'site');
  }
  /** Nobody could get in any more, and on Workers there is no command line that would help. */
  private keepAdmin(id: string): void {
    if (this.row(id).role === 'admin' && !this.platform.instance.hasAdmin(id)) fail('last_admin', 'Nobody else could manage this installation then.', 'Invite another admin first, and wait until they chose a password.');
  }

  /** Add a person. `password`: the hash of the one that the person chose; without it they need an invitation. */
  add(q: { name: string; email: string; role: Role; site: string | null; password?: string }): Person {
    const name = plainName(q.name), email = plainEmail(q.email);
    if (!name) fail('invalid_name', 'The name is empty.', 'Send the name of the person.', 'name');
    if (email.length > 254 || !EMAIL_RE.test(email)) fail('invalid_email', `"${email}" is not an email address.`, 'Write it like ann@example.com.', 'email');
    this.checkPlace(q.role, q.site);
    const there = this.db.get<{ id: string }>(`SELECT id FROM ${this.p}people WHERE email=?`, email);
    if (there) fail('person_exists', `There is a person with the email ${email} already.`, `For a new password call people.invite {"id":"${there.id}"}, for another role people.update.`, 'email', { id: there.id });
    const id = 'per_' + randomHex(6);
    this.db.run(`INSERT INTO ${this.p}people(id, name, email, role, site, password, created_at) VALUES(?,?,?,?,?,?,?)`, id, name, email, q.role, q.site, q.password ?? null, this.iso());
    return this.get(id);
  }

  update(id: string, patch: { name?: string; role?: Role; site?: string | null }): Person {
    return this.db.transaction(() => {
      const r = this.row(id);
      const name = patch.name === undefined ? r.name : plainName(patch.name);
      const role = patch.role ?? r.role;
      // Whoever becomes an admin is one for every site.
      const site = patch.site !== undefined ? patch.site : role === 'admin' ? null : r.site;
      if (!name) fail('invalid_name', 'The name is empty.', 'Send the name of the person.', 'name');
      this.checkPlace(role, site);
      if (role !== 'admin') this.keepAdmin(id);
      this.db.run(`UPDATE ${this.p}people SET name=?, role=?, site=? WHERE id=?`, name, role, site, id);
      return this.get(id);
    });
  }

  remove(id: string): Person {
    return this.db.transaction(() => {
      const person = this.get(id);
      this.keepAdmin(id);
      this.endAll(id);
      this.db.run(`DELETE FROM ${this.p}people WHERE id=?`, id);
      return person;
    });
  }

  /** Take back a person who was just added, when what they were added for failed. */
  forget(id: string): void {
    this.db.run(`DELETE FROM ${this.p}people WHERE id=?`, id);
  }

  // ---- invitations ----
  /** A link that works once and for some days. The one before, if there was one, works no more; a password goes on working until the new one is there. */
  invite(id: string): { secret: string; expiresAt: string } {
    this.row(id);
    const secret = randomToken('kzi_', 32), expiresAt = this.iso(INVITE_DAYS * DAY);
    this.db.run(`UPDATE ${this.p}people SET invite_hash=?, invite_expires_at=? WHERE id=?`, sha256Hex(secret), expiresAt, id);
    return { secret, expiresAt };
  }
  /** Who an invitation is for; undefined when it was used, replaced or is too old, or the person was removed. */
  invited(secret: string): Person | undefined {
    const r = this.db.get<PersonRow>(`SELECT * FROM ${this.p}people WHERE invite_hash=? AND invite_expires_at > ?`, sha256Hex(secret), this.iso());
    return r && this.person(r);
  }
  /**
   * Use an invitation: the person has this password from now on. Whoever was signed in as that person is not any more, and neither are the
   * apps they connected, because a new password is also what somebody asks for when the old one got into other hands.
   */
  async accept(secret: string, password: string): Promise<Person | undefined> {
    if (!this.invited(secret)) return undefined;
    const hash = await hashPassword(password);
    return this.db.transaction(() => {
      // Read again: the link may have been used or replaced meanwhile.
      const person = this.invited(secret);
      if (!person) return undefined;
      this.endAll(person.id);
      this.db.run(`UPDATE ${this.p}people SET password=? WHERE id=?`, hash, person.id);
      return this.get(person.id);
    });
  }

  // ---- signing in ----
  /** The person with this email and password. It takes the same time when there is nobody with this email. */
  async check(email: string, password: string): Promise<Person | undefined> {
    const r = this.db.get<PersonRow>(`SELECT * FROM ${this.p}people WHERE email=?`, plainEmail(email));
    const good = await checkPassword(password, r?.password);
    if (!r || !good) return undefined;
    let stored = r.password!;
    if (outdated(stored)) {
      const anew = await hashPassword(password);
      if (this.db.run(`UPDATE ${this.p}people SET password=? WHERE id=? AND password=?`, anew, r.id, stored).changes) stored = anew;
    }
    // Read again: the person may have been removed, or got a new password, while this one was checked.
    const now = this.db.get<PersonRow>(`SELECT * FROM ${this.p}people WHERE id=? AND password=?`, r.id, stored);
    return now && this.person(now);
  }

  /** What a browser keeps after a sign-in, to be known when the same person signs in there again: no access, only tries of its own. */
  deviceMark(person: Person): string {
    const id = randomHex(12);
    return `${id}.${this.mark(this.row(person.id).password, id)}`;
  }
  /** The id of a browser where this email signed in before, and with the password of today. */
  knownDevice(email: string, value: string | undefined): string | undefined {
    const [, id, mark] = /^([0-9a-f]{24})\.([0-9a-f]{64})$/.exec(value ?? '') ?? [];
    if (!id) return undefined;
    const r = this.db.get<{ password: string | null }>(`SELECT password FROM ${this.p}people WHERE email=?`, plainEmail(email));
    return safeEqual(this.mark(r?.password ?? null, id), mark!) && r?.password ? id : undefined;
  }
  private mark(password: string | null, id: string) {
    return hmacSha256Hex(password ?? '-', `device|${id}`);
  }

  /** Sign a person in on a device. Always a new session: none is taken over from the browser. */
  signIn(person: Person, o: { remember: boolean; userAgent: string }): { token: string; session: Session } {
    const token = randomToken('kzs_', 32), hash = sha256Hex(token), id = 'ses_' + randomHex(6), now = this.iso();
    this.db.transaction(() => {
      this.db.run(`DELETE FROM ${this.p}sessions WHERE expires_at <= ?`, now);
      this.db.run(`INSERT INTO ${this.p}sessions(hash, id, person_id, device, created_at, used_at, expires_at) VALUES(?,?,?,?,?,?,?)`,
        hash, id, person.id, deviceName(o.userAgent), now, now, this.iso(o.remember ? SESSION_MS.remembered : SESSION_MS.short));
      this.db.run(`DELETE FROM ${this.p}sessions WHERE person_id=? AND id NOT IN (SELECT id FROM ${this.p}sessions WHERE person_id=? ORDER BY used_at DESC, created_at DESC LIMIT ${MAX_SESSIONS})`, person.id, person.id);
      this.db.run(`UPDATE ${this.p}people SET signed_in_at=? WHERE id=?`, now, person.id);
    });
    return { token, session: { id, person, hash } };
  }
  /** The session behind the value of the cookie; updates last use at most once a minute. */
  session(token: string | undefined): Session | undefined {
    if (!token || !/^kzs_[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
    const hash = sha256Hex(token), now = this.iso();
    const r = this.db.get<PersonRow & { session: string; used_at: string }>(
      `SELECT w.*, s.id AS session, s.used_at FROM ${this.p}sessions s JOIN ${this.p}people w ON w.id = s.person_id WHERE s.hash=? AND s.expires_at > ?`, hash, now);
    if (!r) return undefined;
    if (r.used_at <= this.iso(-60_000)) this.db.run(`UPDATE ${this.p}sessions SET used_at=? WHERE hash=?`, now, hash);
    return { id: r.session, person: this.person(r), hash };
  }
  /**
   * What the admin page sends with every request beside the cookie. Only the page itself gets it (http/people.ts), so neither another
   * website nor a script on a page of this one can use the cookie.
   */
  pageKey(session: Session): string {
    return hmacSha256Hex(session.hash, 'admin page');
  }

  devices(personId: string): Device[] {
    return this.db.all<{ id: string; device: string; created_at: string; used_at: string; expires_at: string }>(
      `SELECT id, device, created_at, used_at, expires_at FROM ${this.p}sessions WHERE person_id=? AND expires_at > ? ORDER BY used_at DESC, id`, personId, this.iso())
      .map((r) => ({ id: r.id, name: r.device, signedInAt: r.created_at, lastSeenAt: r.used_at, expiresAt: r.expires_at }));
  }
  /** Sign a person out on one device. */
  signOut(personId: string, session: string): boolean {
    return this.db.run(`DELETE FROM ${this.p}sessions WHERE person_id=? AND id=?`, personId, session).changes > 0;
  }
  /** Sign a person out everywhere, or on every device but one. */
  signOutAll(personId: string, but = ''): number {
    return this.db.run(`DELETE FROM ${this.p}sessions WHERE person_id=? AND id<>?`, personId, but).changes;
  }
  /** Take back everything a person holds but the password: devices, connected apps, and the invitation that waits. */
  endAll(personId: string): void {
    this.db.transaction(() => {
      this.signOutAll(personId);
      this.platform.instance.endApps('key_id', personId);
      this.db.run(`UPDATE ${this.p}people SET invite_hash=NULL, invite_expires_at=NULL WHERE id=?`, personId);
    });
  }
}
