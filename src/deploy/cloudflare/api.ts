// Small Cloudflare REST client (fetch only): D1 databases and queries, zones, DNS and Email Routing status.
// The token is passed in by the caller and never logged; errors carry Cloudflare's messages, not request headers.
import { KzError } from '../../core/errors.js';

export interface CfCreds { token: string; accountId: string }
interface Envelope<T> { success: boolean; errors?: { code: number; message: string }[]; result: T; result_info?: unknown }

export class CloudflareApi {
  constructor(private readonly creds: CfCreds, private readonly fetchImpl: typeof fetch = fetch, private readonly base = 'https://api.cloudflare.com/client/v4') {}

  async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(this.base + path, {
      method,
      headers: { authorization: `Bearer ${this.creds.token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    let env: Envelope<T> | undefined;
    try { env = (await res.json()) as Envelope<T>; } catch { env = undefined; }
    if (!res.ok || !env?.success) {
      const msg = env?.errors?.map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${res.status}`;
      throw new KzError('cloudflare_api', `Cloudflare ${method} ${path.replace(/\?.*$/, '')} failed: ${msg}`, res.status === 403 || res.status === 401 ? 'Check that CLOUDFLARE_API_TOKEN has the permissions listed in docs/deploy-cloudflare.md.' : 'Check the account id and try again.', undefined, { status: res.status });
    }
    return env.result;
  }

  private acct = () => `/accounts/${this.creds.accountId}`;

  async d1Find(name: string): Promise<{ uuid: string; name: string } | null> {
    const list = await this.call<{ uuid: string; name: string }[]>('GET', `${this.acct()}/d1/database?name=${encodeURIComponent(name)}&per_page=100`);
    return list.find((d) => d.name === name) ?? null;
  }
  async d1Create(name: string): Promise<{ uuid: string; name: string }> {
    return this.call('POST', `${this.acct()}/d1/database`, { name });
  }
  /** One statement; rows of its result. Params are bound as strings (D1 REST API). */
  async d1Query<T = Record<string, unknown>>(dbId: string, sql: string, params: (string | number | null)[] = []): Promise<T[]> {
    const r = await this.call<{ results: T[]; success: boolean }[]>('POST', `${this.acct()}/d1/database/${dbId}/query`, { sql, params: params.map((p) => (p === null ? null : String(p))) });
    return r[0]?.results ?? [];
  }

  async verifyToken(): Promise<{ status: string }> {
    try {
      return await this.call('GET', '/user/tokens/verify');
    } catch {
      return this.call('GET', `${this.acct()}/tokens/verify`);
    }
  }
  async account(): Promise<{ id: string; name: string }> {
    return this.call('GET', this.acct());
  }
  /** Zone that contains `host` (tries host, then each parent), or null. */
  async zoneFor(host: string): Promise<{ id: string; name: string; status: string } | null> {
    const labels = host.split('.');
    for (let i = 0; i < labels.length - 1; i++) {
      const name = labels.slice(i).join('.');
      const z = await this.call<{ id: string; name: string; status: string; account?: { id: string } }[]>('GET', `/zones?name=${encodeURIComponent(name)}`);
      const hit = z.find((x) => x.name === name);
      if (hit) return hit;
    }
    return null;
  }
  async dnsRecords(zoneId: string, name: string): Promise<{ type: string; name: string; content: string }[]> {
    return this.call('GET', `/zones/${zoneId}/dns_records?name=${encodeURIComponent(name)}`);
  }
  async emailRouting(zoneId: string): Promise<{ enabled: boolean; status?: string; name?: string }> {
    return this.call('GET', `/zones/${zoneId}/email/routing`);
  }
  async emailDestinations(): Promise<{ email: string; verified: string | null }[]> {
    return this.call('GET', `${this.acct()}/email/routing/addresses?per_page=50`);
  }
}
