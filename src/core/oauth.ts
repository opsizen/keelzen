// Access for apps that a person connects by signing in (OAuth 2.1 for /mcp): registered apps, authorization codes, and grants with
// their access and refresh tokens, in the instance database beside the access tokens. The pages and endpoints are in http/oauth.ts.
//
// A grant is bound to the app, one site, the address of /mcp and its "key": the person who gave it (per_), or the access token (tok_) that
// somebody gave it with. It can do no more than that person or token can now, and ends with them. Codes and tokens are random and stored
// as sha256 hashes only.
import type { Platform } from './platform.js';
import type { Actor, Scope, TokenRec } from './instance.js';
import { hasScope } from './instance.js';
import { ClientDocuments, isDocumentUrl, readClient, type OAuthClient } from './oauth-clients.js';
import { KzError } from './errors.js';
import { sha256Hex } from './sha256.js';
import { base64Encode, randomHex, randomToken } from './util.js';

/** What an app can get, narrow to wide. Never admin. */
export const APP_SCOPES = ['read', 'content', 'design', 'publish'] as const;
export type AppScope = (typeof APP_SCOPES)[number];
/** The scope by which an app asks for a refresh token. Every app gets one, because nobody wants to sign in each hour. */
export const OFFLINE = 'offline_access';

/** The widest scope that `scopes` grant to an app. */
export const appScopeOf = (scopes: Scope[]): AppScope => [...APP_SCOPES].reverse().find((s) => hasScope(scopes, s)) ?? 'read';
/** `scope` as OAuth writes it: with every narrower one that it includes. */
export const scopeText = (scope: AppScope) => [...APP_SCOPES.slice(0, APP_SCOPES.indexOf(scope) + 1), OFFLINE].join(' ');

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CODE_MS = 5 * MINUTE;
const ACCESS_MS = 60 * MINUTE;
/** An app that is not used for this long must sign in again. */
export const REFRESH_DAYS = 90;
const REFRESH_MS = REFRESH_DAYS * DAY;
/** A used code is remembered for a while, to notice when it comes back. */
const USED_CODE_MS = DAY;
/** Registrations: how many are kept, and for how long without use. */
export const MAX_CLIENTS = 200;
const UNUSED_CLIENT_MS = DAY;
const IDLE_CLIENT_MS = REFRESH_MS;

/** An app with access, as the admin shows it. `key` is the name of the person or the access token it was connected with. */
export interface ConnectedApp { id: string; name: string; scope: AppScope; key: string; keyId: string; site: string; createdAt: string; lastUsedAt?: string }
export interface CodeRequest { client: OAuthClient; redirectUri: string; challenge: string; resource: string; site: string; scope: AppScope; key: Pick<TokenRec, 'id' | 'name'> }
export interface Issued { access: string; refresh: string; expiresIn: number; scope: AppScope }
export type Refused = 'invalid_grant' | 'invalid_target';

/** `role`: of the person, now; NULL when the grant was given with an access token, whose scopes never change. */
interface GrantRow { id: string; client_id: string; client_name: string; resource: string; site: string; scope: AppScope; key_id: string; key_name: string; role: Scope | null; created_at: string; last_used_at: string | null }

/** base64url(sha256(verifier)), the S256 of RFC 7636. */
const s256 = (verifier: string) => base64Encode(Uint8Array.from(sha256Hex(verifier).match(/../g)!, (h) => parseInt(h, 16))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** What the app may do now: what was allowed, but no more than the person may by now. */
const scopeOf = (r: GrantRow): AppScope => (r.role && !hasScope([r.role], r.scope) ? appScopeOf([r.role]) : r.scope);
const appOf = (r: GrantRow): ConnectedApp => ({ id: r.id, name: r.client_name, scope: scopeOf(r), key: r.key_name, keyId: r.key_id, site: r.site, createdAt: r.created_at, ...(r.last_used_at ? { lastUsedAt: r.last_used_at } : {}) });
/** The app as the one who does something: "ChatGPT (owner)" in the journal and the list of versions. */
const actorOf = (r: GrantRow): Actor => ({ id: r.id, name: `${r.client_name} (${r.key_name})`, scopes: [scopeOf(r)], site: r.site, via: 'mcp', app: r.client_name, for: { id: r.key_id, name: r.key_name } });

export class OAuth {
  readonly documents: ClientDocuments;
  private readonly p: string;
  constructor(private readonly platform: Platform) {
    this.p = platform.instance.p + 'oauth_';
    this.documents = new ClientDocuments(() => platform.ports.fetcher, () => platform.now().getTime());
  }
  private get db() {
    return this.platform.instance.db;
  }
  /** Now, or `ms` later. All times in the tables have this form, so they compare as text. */
  private iso(ms = 0) {
    return new Date(this.platform.now().getTime() + ms).toISOString();
  }
  /** Grants with the name of their key. A revoked token, a removed person and one who now has another site have none. */
  private get grants() {
    const { p } = this.platform.instance;
    return `SELECT g.*, COALESCE(k.name, w.name) AS key_name, w.role FROM ${this.p}grants g LEFT JOIN ${p}tokens k ON k.id = g.key_id AND k.revoked_at IS NULL
      LEFT JOIN ${p}people w ON w.id = g.key_id AND (w.site IS NULL OR w.site = g.site) WHERE (k.id IS NOT NULL OR w.id IS NOT NULL)`;
  }

  // ---- apps that register ----
  /** Register an app. The oldest one that was never used makes room; throws `temporarily_unavailable` when all are in use. */
  register(doc: Record<string, unknown>): OAuthClient {
    const client = readClient('client_' + randomHex(16), doc);
    return this.db.transaction(() => {
      this.db.run(`DELETE FROM ${this.p}clients WHERE used_at IS NULL AND created_at <= ?`, this.iso(-UNUSED_CLIENT_MS));
      this.db.run(`DELETE FROM ${this.p}clients WHERE used_at <= ? AND id NOT IN (SELECT client_id FROM ${this.p}grants)`, this.iso(-IDLE_CLIENT_MS));
      if (this.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${this.p}clients`)!.n >= MAX_CLIENTS
        && !this.db.run(`DELETE FROM ${this.p}clients WHERE id = (SELECT id FROM ${this.p}clients WHERE used_at IS NULL ORDER BY created_at, id LIMIT 1)`).changes)
        throw new KzError('temporarily_unavailable', 'Too many apps are registered here.', 'End the access of apps that nobody uses.');
      this.db.run(`INSERT INTO ${this.p}clients(id, name, redirect_uris, created_at) VALUES(?,?,?,?)`, client.id, client.name, JSON.stringify(client.redirectUris), this.iso());
      return client;
    });
  }
  private registered(id: string): OAuthClient | undefined {
    const r = this.db.get<{ id: string; name: string; redirect_uris: string }>(`SELECT id, name, redirect_uris FROM ${this.p}clients WHERE id=?`, id);
    return r && { id: r.id, name: r.name, redirectUris: JSON.parse(r.redirect_uris) };
  }
  /** Whether a client_id can belong to an app here: the token endpoint tells an app that was removed to register again. */
  knows(id: string): boolean {
    return isDocumentUrl(id) || !!this.registered(id);
  }
  /** The app behind a client_id; throws a KzError when it is unknown or its description cannot be used. */
  async client(id: string): Promise<OAuthClient> {
    if (isDocumentUrl(id)) return this.documents.get(id);
    const client = this.registered(id);
    if (!client) throw new KzError('invalid_client', 'No app is registered under this client_id.', 'Connect the app again.');
    return client;
  }

  // ---- codes and tokens ----
  /** The code that the app trades for its tokens: once, within five minutes, with the verifier of `challenge`. */
  createCode(q: CodeRequest): string {
    const code = randomToken('kzc_');
    this.db.run(`INSERT INTO ${this.p}codes(hash, client_id, client_name, redirect_uri, challenge, resource, site, scope, key_id, expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)`,
      sha256Hex(code), q.client.id, q.client.name, q.redirectUri, q.challenge, q.resource, q.site, q.scope, q.key.id, this.iso(CODE_MS));
    return code;
  }

  exchange(code: string, q: { clientId: string; redirectUri: string; resource: string; verifier: string }): Issued | Refused {
    return this.db.transaction(() => {
      const c = this.db.get<{ hash: string; client_id: string; client_name: string; redirect_uri: string; challenge: string; resource: string; site: string; scope: AppScope; key_id: string; expires_at: string; grant_id: string | null }>(
        `SELECT * FROM ${this.p}codes WHERE hash=?`, sha256Hex(code));
      if (!c || c.client_id !== q.clientId || c.redirect_uri !== q.redirectUri || c.challenge !== s256(q.verifier)) return 'invalid_grant';
      if (c.resource !== q.resource) return 'invalid_target';
      if (c.grant_id) {
        this.end(c.grant_id, 'the code came back');
        return 'invalid_grant';
      }
      // Codes of a revoked key or a deleted site are gone already (Instance.endApps).
      if (c.expires_at <= this.iso()) return 'invalid_grant';
      const id = 'app_' + randomHex(6);
      this.purge();
      this.db.run(`INSERT INTO ${this.p}grants(id, client_id, client_name, resource, site, scope, key_id, created_at) VALUES(?,?,?,?,?,?,?,?)`, id, c.client_id, c.client_name, c.resource, c.site, c.scope, c.key_id, this.iso());
      this.db.run(`UPDATE ${this.p}codes SET grant_id=? WHERE hash=?`, id, c.hash);
      this.db.run(`UPDATE ${this.p}clients SET used_at=? WHERE id=?`, this.iso(), c.client_id);
      return this.issue(id, c.scope);
    });
  }

  /** New tokens for a refresh token, which works once. One that comes back was copied by somebody: the whole grant ends. */
  refresh(token: string, q: { clientId: string; resource: string }): Issued | Refused {
    return this.db.transaction(() => {
      const r = this.token(token, 'refresh');
      if (!r || r.client_id !== q.clientId) return 'invalid_grant';
      if (r.resource !== q.resource) return 'invalid_target';
      if (r.used_at) {
        this.end(r.id, 'an old refresh token came back');
        return 'invalid_grant';
      }
      if (r.expires_at <= this.iso()) return 'invalid_grant';
      this.db.run(`UPDATE ${this.p}tokens SET used_at=? WHERE hash=?`, this.iso(), sha256Hex(token));
      this.db.run(`UPDATE ${this.p}clients SET used_at=? WHERE id=?`, this.iso(), r.client_id);
      this.purge();
      return this.issue(r.id, scopeOf(r));
    });
  }

  private issue(grant: string, scope: AppScope): Issued {
    const access = randomToken('kza_');
    const refresh = randomToken('kzr_');
    const add = (token: string, kind: string, ms: number) => this.db.run(`INSERT INTO ${this.p}tokens(hash, kind, grant_id, expires_at) VALUES(?,?,?,?)`, sha256Hex(token), kind, grant, this.iso(ms));
    add(access, 'access', ACCESS_MS);
    add(refresh, 'refresh', REFRESH_MS);
    return { access, refresh, expiresIn: ACCESS_MS / 1000, scope };
  }

  /** Drop what no longer has an effect: expired tokens, grants without any, and old codes. */
  private purge(): void {
    this.db.run(`DELETE FROM ${this.p}tokens WHERE expires_at <= ?`, this.iso());
    this.db.run(`DELETE FROM ${this.p}grants WHERE id NOT IN (SELECT grant_id FROM ${this.p}tokens)`);
    this.db.run(`DELETE FROM ${this.p}codes WHERE expires_at <= ?`, this.iso(-USED_CODE_MS));
  }

  private token(token: string, kind: 'access' | 'refresh') {
    return this.db.get<GrantRow & { expires_at: string; used_at: string | null }>(
      `SELECT g.*, t.expires_at, t.used_at FROM ${this.p}tokens t JOIN (${this.grants}) g ON g.id = t.grant_id WHERE t.hash=? AND t.kind=?`, sha256Hex(token), kind);
  }

  /** The app behind an access token, on the site and the address of /mcp that the token is for; updates last use at most once a minute. */
  verify(token: string, here: { site: string; resource: string }): Actor | undefined {
    if (!token.startsWith('kza_')) return undefined;
    const r = this.token(token, 'access');
    const now = this.iso();
    if (!r || r.expires_at <= now || r.site !== here.site || r.resource !== here.resource) return undefined;
    if (!r.last_used_at || r.last_used_at <= this.iso(-MINUTE)) this.db.run(`UPDATE ${this.p}grants SET last_used_at=? WHERE id=?`, now, r.id);
    return actorOf(r);
  }

  /** What an app sends when its user disconnects it (RFC 7009). False: the token belongs to another app. */
  revoke(token: string, clientId: string): boolean {
    return this.db.transaction(() => {
      const refresh = this.token(token, 'refresh');
      const r = refresh ?? this.token(token, 'access');
      if (r && r.client_id !== clientId) return false;
      if (refresh) this.end(refresh.id, 'the app signed out');
      else if (r) this.db.run(`DELETE FROM ${this.p}tokens WHERE hash=?`, sha256Hex(token));
      return true;
    });
  }

  // ---- connected apps ----
  /** The apps that have access to a site. */
  apps(site: string): ConnectedApp[] {
    return this.db.all<GrantRow>(`${this.grants} AND g.site=? AND EXISTS (SELECT 1 FROM ${this.p}tokens t WHERE t.grant_id = g.id AND t.kind='refresh' AND t.used_at IS NULL AND t.expires_at > ?) ORDER BY g.created_at, g.id`, site, this.iso()).map(appOf);
  }
  /** End the access of an app at once. `why`: for the journal of the site, when nobody gave a command. */
  end(id: string, why?: string): void {
    this.db.transaction(() => {
      const r = why && this.db.get<GrantRow>(`${this.grants} AND g.id=?`, id);
      if (r) this.platform.site(r.site).journal(`${actorOf(r).name} (${id})`, 'http', 'auth.apps.revoke', JSON.stringify({ id, why }), true);
      this.db.run(`DELETE FROM ${this.p}tokens WHERE grant_id=?`, id);
      this.db.run(`DELETE FROM ${this.p}grants WHERE id=?`, id);
    });
  }
}
