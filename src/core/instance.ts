// Instance database: which sites exist, which host serves which site, and access tokens (admin + per-agent, scoped).
// Tokens are stored as sha256 hashes only; the plain token is shown once at creation.
import type { SiteDb } from './ports.js';
import { migrateInstance } from './db-schema.js';
import { hmacSha256Hex, safeEqual, sha256Hex } from './sha256.js';
import { randomHex, randomToken } from './util.js';
import { noDomain } from './domain.js';
import { fail } from './errors.js';

/**
 * Scopes, narrow to wide: read < content < design < publish < admin.
 * - read: every read command.
 * - content: pages, sections, entries, menus, forms, media, redirects, SEO.
 * - design: tokens, components, site stylesheet, site settings, item types.
 * - publish: publish, rollback, restore.
 * - admin: sites, domains, tokens (instance-wide).
 */
export const SCOPES = ['read', 'content', 'design', 'publish', 'admin'] as const;
export type Scope = (typeof SCOPES)[number];
const RANK: Record<Scope, number> = { read: 0, content: 1, design: 2, publish: 3, admin: 4 };

/** Scopes are a ladder: holding a scope grants every narrower one. */
export const hasScope = (have: Scope[], need: Scope) => have.some((s) => RANK[s] >= RANK[need]);

/** What a preview ticket opens. */
export type TicketUse = 'preview' | 'files' | 'forms' | 'search';
export interface TokenRec { id: string; name: string; scopes: Scope[]; site: string | null; createdAt: string; lastUsedAt?: string }
/**
 * `app`: the name of an app that somebody connected by signing in (oauth.ts); `session`: where a person is signed in with a password
 * (people.ts), `id` is then that of the person. An access token has neither. `for`: the person or the access token that an app was connected with.
 */
export interface Actor { id: string; name: string; scopes: Scope[]; site: string | null; via: 'http' | 'mcp' | 'cli'; app?: string; for?: { id: string; name: string }; session?: string }

export const normHost = (h: string) => h.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
export const validHost = (h: string) => /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(h);
export const validSlug = (s: string) => /^[a-z0-9][a-z0-9-]{0,47}$/.test(s);
/** Before the slug of a site, in the instance table `meta`: which of its domains is the main one while its settings name none (addDomain). */
const MAIN = 'domain.main:';
/** In the same table, JSON: Served. */
const SERVED = 'served';
/** Where the server on this data listened when it was last started, and whether it ran with the practice PayPal. A command in the shell is a process of its own, and no request tells it either. */
export interface Served { origin: string; practice: boolean }
/** `ports`: every port on which the server has listened on this data, the one of now too. */
interface StoredServed extends Served { ports?: string[] }
/** Where the server listens when nobody names a port: an address that is made before its first start begins so. */
export const FIRST_ORIGIN = 'http://localhost:8080';
const portOf = ({ port, protocol }: URL): string => port || (protocol === 'https:' ? '443' : '80');

export class Instance {
  readonly db: SiteDb;
  private readonly now: () => Date;
  /** Prefix of the instance tables; not empty when the instance shares its database with a site. */
  readonly p: string;
  constructor(db: SiteDb, now: () => Date = () => new Date(), tablePrefix = '') {
    this.db = db;
    this.now = now;
    this.p = tablePrefix;
    migrateInstance(db, tablePrefix);
  }
  private iso() {
    return this.now().toISOString();
  }
  served(): StoredServed | undefined {
    const r = this.db.get<{ value: string }>(`SELECT value FROM ${this.p}meta WHERE key=?`, SERVED);
    return r && JSON.parse(r.value) as StoredServed;
  }
  /**
   * A stored address of one's own computer as it opens now: a port on which the server has listened becomes the one of its last start. Any other port is that of something in front of
   * the server, like a proxy or Docker, and stays, and so does the name.
   */
  opensNow(origin: string): string {
    const at = this.served(), u = new URL(origin);
    if (u.protocol !== 'http:' || !at?.ports?.includes(portOf(u))) return origin;
    u.port = portOf(new URL(at.origin));
    return u.origin;
  }
  noteServed({ origin, practice }: Served): void {
    const was = this.served(), ports = [...was?.ports ?? [], ...[was?.origin ?? FIRST_ORIGIN, origin].map((x) => portOf(new URL(x)))];
    const at: StoredServed = { origin, practice, ports: [...new Set(ports)] };
    this.db.run(`INSERT INTO ${this.p}meta(key, value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, SERVED, JSON.stringify(at));
  }

  // ---- sites ----
  /**
   * The first of `domains` is the main one, unless the settings of the site name another; the rest, and all where none is noted, go by the alphabet. What is no domain
   * comes last: else a site that somebody tried out as "localhost" would go on naming that to search engines once it has a domain.
   */
  sites(): { slug: string; name: string; createdAt: string; domains: string[] }[] {
    const doms = this.db.all<{ host: string; site: string }>(`SELECT d.host, d.site FROM ${this.p}domains d LEFT JOIN ${this.p}meta m ON m.key='${MAIN}'||d.site ORDER BY m.value=d.host DESC, d.host`)
      .sort((a, b) => Number(noDomain(a.host)) - Number(noDomain(b.host)));
    return this.db.all<{ slug: string; name: string; created_at: string }>(`SELECT slug, name, created_at FROM ${this.p}sites ORDER BY slug`)
      .map((r) => ({ slug: r.slug, name: r.name, createdAt: r.created_at, domains: doms.filter((d) => d.site === r.slug).map((d) => d.host) }));
  }
  hasSite(slug: string): boolean {
    return !!this.db.get(`SELECT slug FROM ${this.p}sites WHERE slug=?`, slug);
  }
  addSite(slug: string, name: string): void {
    if (!validSlug(slug)) fail('invalid_slug', `Site slug "${slug}" is not valid.`, 'Use 1–48 lowercase letters, digits and hyphens.', 'slug');
    if (this.hasSite(slug)) fail('site_exists', `Site "${slug}" already exists.`, 'Pick another slug.', 'slug');
    this.db.run(`INSERT INTO ${this.p}sites(slug, name, created_at) VALUES(?,?,?)`, slug, name, this.iso());
  }
  renameSite(slug: string, name: string): void {
    this.db.run(`UPDATE ${this.p}sites SET name=? WHERE slug=?`, name, slug);
  }
  removeSite(slug: string): void {
    this.db.transaction(() => {
      this.db.run(`DELETE FROM ${this.p}domains WHERE site=?`, slug);
      this.db.run(`DELETE FROM ${this.p}meta WHERE key=?`, MAIN + slug);
      this.db.run(`UPDATE ${this.p}tokens SET revoked_at=? WHERE site=? AND revoked_at IS NULL`, this.iso(), slug);
      this.endApps('site', slug);
      // Its people and their sessions go with it, by a trigger of the database (db-schema.ts).
      this.db.run(`DELETE FROM ${this.p}sites WHERE slug=?`, slug);
    });
  }

  // ---- domains ----
  siteForHost(host: string): string | undefined {
    const h = normHost(host);
    return this.db.get<{ site: string }>(`SELECT site FROM ${this.p}domains WHERE host=?`, h)?.site;
  }
  /** The live pages name the main domain at once, without a publish: so the one that was it stays it, and is noted before another one comes. */
  addDomain(site: string, host: string): string {
    const h = normHost(host);
    if (!validHost(h)) fail('invalid_domain', `"${host}" is not a valid host name.`, 'Send a bare host like "example.com" or "www.example.com".', 'domain');
    const owner = this.siteForHost(h);
    if (owner && owner !== site) fail('domain_taken', `Domain "${h}" already belongs to site "${owner}".`, 'Remove it from that site first (site.domains.remove).', 'domain', { site: owner });
    const main = this.sites().find((s) => s.slug === site)?.domains[0];
    if (main) this.db.run(`INSERT INTO ${this.p}meta(key, value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, MAIN + site, main);
    this.db.run(`INSERT OR IGNORE INTO ${this.p}domains(host, site, created_at) VALUES(?,?,?)`, h, site, this.iso());
    return h;
  }
  removeDomain(site: string, host: string): void {
    this.db.run(`DELETE FROM ${this.p}domains WHERE host=? AND site=?`, normHost(host), site);
  }

  // ---- tokens ----
  createToken(name: string, scopes: Scope[], site: string | null): { token: string; rec: TokenRec } {
    if (!scopes.length) fail('invalid_scopes', 'A token needs at least one scope.', `Use some of: ${SCOPES.join(', ')}.`, 'scopes');
    if (scopes.includes('admin') && site) fail('invalid_scopes', 'The admin scope is instance-wide and cannot be bound to one site.', 'Create a site token with publish scope instead, or omit "site".', 'scopes');
    if (site && !this.hasSite(site)) fail('site_not_found', `Site "${site}" does not exist.`, 'Create the site first.', 'site');
    const token = randomToken('kz_');
    const rec: TokenRec = { id: 'tok_' + randomHex(6), name, scopes, site, createdAt: this.iso() };
    this.db.run(`INSERT INTO ${this.p}tokens(id, name, hash, scopes, site, created_at) VALUES(?,?,?,?,?,?)`, rec.id, name, sha256Hex(token), JSON.stringify(scopes), site, rec.createdAt);
    return { token, rec };
  }
  tokens(site?: string): TokenRec[] {
    const rows = this.db.all<{ id: string; name: string; scopes: string; site: string | null; created_at: string; last_used_at: string | null }>(
      `SELECT id, name, scopes, site, created_at, last_used_at FROM ${this.p}tokens WHERE revoked_at IS NULL AND (? IS NULL OR site=? OR site IS NULL) ORDER BY created_at`, site ?? null, site ?? null);
    return rows.map((r) => ({ id: r.id, name: r.name, scopes: JSON.parse(r.scopes), site: r.site, createdAt: r.created_at, ...(r.last_used_at ? { lastUsedAt: r.last_used_at } : {}) }));
  }
  /** Revoke a token, and with it the access of every app that was connected with it. */
  revokeToken(id: string): boolean {
    return this.db.transaction(() => {
      this.endApps('key_id', id);
      return this.db.run(`UPDATE ${this.p}tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL`, this.iso(), id).changes > 0;
    });
  }
  /** Remove what the apps of a site, or of an access token or person (`key_id`), have: codes that wait, access and refresh tokens. */
  endApps(by: 'site' | 'key_id', value: string): void {
    this.db.run(`DELETE FROM ${this.p}oauth_codes WHERE ${by}=?`, value);
    this.db.run(`DELETE FROM ${this.p}oauth_tokens WHERE grant_id IN (SELECT id FROM ${this.p}oauth_grants WHERE ${by}=?)`, value);
    this.db.run(`DELETE FROM ${this.p}oauth_grants WHERE ${by}=?`, value);
  }
  /** Resolve a bearer token to its record; updates last use at most once a minute. */
  verify(token: string): TokenRec | undefined {
    if (!/^kz_[A-Za-z0-9_-]{20,}$/.test(token)) return undefined;
    const r = this.db.get<{ id: string; name: string; scopes: string; site: string | null; created_at: string; last_used_at: string | null }>(
      `SELECT id, name, scopes, site, created_at, last_used_at FROM ${this.p}tokens WHERE hash=? AND revoked_at IS NULL`, sha256Hex(token));
    if (!r) return undefined;
    const now = this.iso();
    if (!r.last_used_at || Date.parse(now) - Date.parse(r.last_used_at) > 60_000) this.db.run(`UPDATE ${this.p}tokens SET last_used_at=? WHERE id=?`, now, r.id);
    return { id: r.id, name: r.name, scopes: JSON.parse(r.scopes), site: r.site, createdAt: r.created_at };
  }
  /** The access token (tok_) or the session of a person (ses_) with this id, as long as it is good, and its stored hash. */
  private holder(id: string): { hash: string; rec: TokenRec } | undefined {
    const r = id.startsWith('ses_')
      ? this.db.get<{ hash: string; id: string; name: string; scopes: string; site: string | null; created_at: string }>(
        `SELECT s.hash, p.id, p.name, json_array(p.role) AS scopes, p.site, p.created_at FROM ${this.p}sessions s JOIN ${this.p}people p ON p.id = s.person_id WHERE s.id=? AND s.expires_at > ?`, id, this.iso())
      : this.db.get<{ hash: string; id: string; name: string; scopes: string; site: string | null; created_at: string }>(
        `SELECT hash, id, name, scopes, site, created_at FROM ${this.p}tokens WHERE id=? AND revoked_at IS NULL`, id);
    return r && { hash: r.hash, rec: { id: r.id, name: r.name, scopes: JSON.parse(r.scopes), site: r.site, createdAt: r.created_at } };
  }
  /**
   * Signed preview ticket for one site: "<id of the token or session>.<expiry ms>.<hmac>". The HMAC key is the stored hash of the token or
   * session, so neither sits in a cookie that other pages get, any server process can check the ticket, and it ends with the token or session.
   * `use`: a ticket for the files of a draft (http/site-files.ts) or for trying its forms (POST /_kz/lead) stands in preview pages, where a
   * script of the site can read it, so it opens no preview.
   */
  previewTicket(holder: string, site: string, ttlMs: number, use: TicketUse = 'preview'): { value: string; expiresAt: number } | undefined {
    const h = this.holder(holder);
    if (!h) return undefined;
    const exp = this.now().getTime() + ttlMs;
    return { value: `${holder}.${exp}.${hmacSha256Hex(h.hash, `${use}|${holder}|${site}|${exp}`)}`, expiresAt: exp };
  }
  /** Whose preview ticket for `site` this is, when it is genuine and unexpired and its token or session still good. */
  verifyPreviewTicket(value: string, site: string, use: TicketUse = 'preview'): TokenRec | undefined {
    const m = /^((?:tok|ses)_[a-f0-9]{1,64})\.(\d{1,16})\.([a-f0-9]{64})$/.exec(value);
    if (!m || Number(m[2]) <= this.now().getTime()) return undefined;
    const h = this.holder(m[1]!);
    return h && safeEqual(hmacSha256Hex(h.hash, `${use}|${m[1]}|${site}|${m[2]}`), m[3]!) ? h.rec : undefined;
  }
  /** Whether a token with the admin scope, or a person with that role and a password, can still get in. `but`: leave this person out. */
  hasAdmin(but = ''): boolean {
    return !!this.db.get(`SELECT id FROM ${this.p}people WHERE role='admin' AND password IS NOT NULL AND id<>? LIMIT 1`, but)
      || this.hasAdminToken();
  }
  hasAdminToken(): boolean {
    return this.db.all<{ scopes: string }>(`SELECT scopes FROM ${this.p}tokens WHERE revoked_at IS NULL`).some((r) => (JSON.parse(r.scopes) as Scope[]).includes('admin'));
  }

  journal(actor: string, via: string, command: string, args: string, ok: boolean, error?: string): void {
    this.db.run(`INSERT INTO ${this.p}journal(at, actor, via, command, args, ok, error) VALUES(?,?,?,?,?,?,?)`, this.iso(), actor, via, command, args, ok ? 1 : 0, error ?? null);
  }
}
