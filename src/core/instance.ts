// Instance database: which sites exist, which host serves which site, and access tokens (admin + per-agent, scoped).
// Tokens are stored as sha256 hashes only; the plain token is shown once at creation.
import type { SiteDb } from './ports.js';
import { migrateInstance } from './db-schema.js';
import { hmacSha256Hex, safeEqual, sha256Hex } from './sha256.js';
import { randomHex, randomToken } from './util.js';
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

export interface TokenRec { id: string; name: string; scopes: Scope[]; site: string | null; createdAt: string; lastUsedAt?: string }
/** `app`: the name of an app that somebody connected by signing in (oauth.ts); undefined for an access token. */
export interface Actor { id: string; name: string; scopes: Scope[]; site: string | null; via: 'http' | 'mcp' | 'cli'; app?: string }

export const normHost = (h: string) => h.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
export const validHost = (h: string) => /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(h);
export const validSlug = (s: string) => /^[a-z0-9][a-z0-9-]{0,47}$/.test(s);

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

  // ---- sites ----
  sites(): { slug: string; name: string; createdAt: string; domains: string[] }[] {
    const doms = this.db.all<{ host: string; site: string }>(`SELECT host, site FROM ${this.p}domains ORDER BY host`);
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
      this.db.run(`UPDATE ${this.p}tokens SET revoked_at=? WHERE site=? AND revoked_at IS NULL`, this.iso(), slug);
      this.endApps('site', slug);
      this.db.run(`DELETE FROM ${this.p}sites WHERE slug=?`, slug);
    });
  }

  // ---- domains ----
  siteForHost(host: string): string | undefined {
    const h = normHost(host);
    return this.db.get<{ site: string }>(`SELECT site FROM ${this.p}domains WHERE host=?`, h)?.site;
  }
  addDomain(site: string, host: string): string {
    const h = normHost(host);
    if (!validHost(h)) fail('invalid_domain', `"${host}" is not a valid host name.`, 'Send a bare host like "example.com" or "www.example.com".', 'domain');
    const owner = this.siteForHost(h);
    if (owner && owner !== site) fail('domain_taken', `Domain "${h}" already belongs to site "${owner}".`, 'Remove it from that site first (site.domains.remove).', 'domain', { site: owner });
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
  /** Remove what the apps of a site, or of an access token, have: codes that wait, access and refresh tokens. */
  private endApps(by: 'site' | 'key_id', value: string): void {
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
  /**
   * Signed preview ticket for one site: "<token id>.<expiry ms>.<hmac>". The HMAC key is the token's stored hash, so the
   * plain token never sits in a cookie, any server process can check the ticket, and revoking the token ends it.
   */
  previewTicket(tokenId: string, site: string, ttlMs: number): { value: string; expiresAt: number } | undefined {
    const r = this.db.get<{ hash: string }>(`SELECT hash FROM ${this.p}tokens WHERE id=? AND revoked_at IS NULL`, tokenId);
    if (!r) return undefined;
    const exp = this.now().getTime() + ttlMs;
    return { value: `${tokenId}.${exp}.${hmacSha256Hex(r.hash, `preview|${tokenId}|${site}|${exp}`)}`, expiresAt: exp };
  }
  /** The token behind a preview ticket for `site`, when the ticket is genuine, unexpired and the token not revoked. */
  verifyPreviewTicket(value: string, site: string): TokenRec | undefined {
    const m = /^(tok_[a-f0-9]{1,64})\.(\d{1,16})\.([a-f0-9]{64})$/.exec(value);
    if (!m || Number(m[2]) <= this.now().getTime()) return undefined;
    const r = this.db.get<{ id: string; name: string; hash: string; scopes: string; site: string | null; created_at: string }>(
      `SELECT id, name, hash, scopes, site, created_at FROM ${this.p}tokens WHERE id=? AND revoked_at IS NULL`, m[1]!);
    if (!r || !safeEqual(hmacSha256Hex(r.hash, `preview|${m[1]}|${site}|${m[2]}`), m[3]!)) return undefined;
    return { id: r.id, name: r.name, scopes: JSON.parse(r.scopes), site: r.site, createdAt: r.created_at };
  }
  hasAdmin(): boolean {
    return this.db.all<{ scopes: string }>(`SELECT scopes FROM ${this.p}tokens WHERE revoked_at IS NULL`).some((r) => (JSON.parse(r.scopes) as Scope[]).includes('admin'));
  }

  journal(actor: string, via: string, command: string, args: string, ok: boolean, error?: string): void {
    this.db.run(`INSERT INTO ${this.p}journal(at, actor, via, command, args, ok, error) VALUES(?,?,?,?,?,?,?)`, this.iso(), actor, via, command, args, ok ? 1 : 0, error ?? null);
  }
}
