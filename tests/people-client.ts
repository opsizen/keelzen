// A browser for tests of signing in with email and password: it keeps cookies and says where a request comes from, like a real one does.
import http from 'node:http';
import { expect } from 'vitest';

export const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
export const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
export const PASSWORD = 'three red bicycles under water';

export type Send = (path: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<Response>;

/** To a server that runs. Not fetch: that one says itself in Sec-Fetch-Mode what it is. */
export const sendTo = (url: string): Send => (path, { method, headers, body }) => new Promise((resolve, reject) => {
  const req = http.request(url + path, { method, headers }, (res) => {
    const chunks: Buffer[] = [];
    res.on('data', (d: Buffer) => chunks.push(d)).on('end', () => {
      const h = new Headers();
      for (let i = 0; i < res.rawHeaders.length; i += 2) h.append(res.rawHeaders[i]!, res.rawHeaders[i + 1]!);
      resolve(new Response(Buffer.concat(chunks), { status: res.statusCode!, headers: h }));
    });
  });
  req.on('error', reject).end(body);
});

/** What a browser adds by itself, and no script can change. */
export const PAGE = { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
export const SCRIPT = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' };
export const OTHER_SITE = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty', origin: 'https://evil.example' };

export const metaOf = (html: string, name: string) => new RegExp(`<meta name="${name}" content="([^"]*)">`).exec(html)?.[1];
export const secretOf = (link: string) => link.split('/').at(-1)!;

export class Browser {
  readonly jar = new Map<string, { value: string; attributes: string }>();
  /** The key of the open admin page. */
  key?: string;
  constructor(private send: Send, private readonly agent = CHROME) {}
  /** The site is at another address, or came back there. */
  at(send: Send): this { this.send = send; return this; }

  /** A request with the cookies of this browser and these headers. */
  async request(method: string, path: string, headers: Record<string, string> = {}, body?: unknown): Promise<Response> {
    const cookie = [...this.jar].map(([k, { value }]) => `${k}=${value}`).join('; ');
    const r = await this.send(path, { method, headers: { 'user-agent': this.agent, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    for (const line of r.headers.getSetCookie()) {
      const [, name, value, attributes] = /^([^=]+)=([^;]*)(.*)$/.exec(line)!;
      if (/max-age=0(;|$)/i.test(attributes!)) this.jar.delete(name!);
      else this.jar.set(name!, { value: value!, attributes: attributes! });
    }
    return r;
  }
  /** Open the admin as a page of its own. */
  async open(): Promise<string> {
    const r = await this.request('GET', '/admin/', PAGE);
    const html = await r.text();
    expect(r.status, html).toBe(200);
    this.key = metaOf(html, 'kz-session');
    return html;
  }
  /** What the open page of the admin sends. */
  api(method: string, path: string, body?: unknown): Promise<Response> {
    return this.request(method, path, { ...SCRIPT, ...(this.key ? { 'x-keelzen-session': this.key } : {}) }, body);
  }
  private async enter(path: string, body: unknown): Promise<{ status: number; json: any; headers: Headers }> {
    const r = await this.api('POST', path, body), json: any = await r.json();
    if (json.ok) this.key = json.data.key;
    return { status: r.status, json, headers: r.headers };
  }
  signIn(email: string, password: string, remember = false) {
    return this.enter('/api/session', { email, password, remember });
  }
  accept(link: string, password = PASSWORD, remember = false) {
    return this.enter('/api/invitation/accept', { token: secretOf(link), password, remember });
  }
  async invitation(link: string): Promise<{ status: number; json: any }> {
    const r = await this.api('POST', '/api/invitation', { token: secretOf(link) });
    return { status: r.status, json: await r.json() };
  }
  async cmd(name: string, input: unknown = {}, site = 'demo'): Promise<any> {
    const r = await this.request('POST', `/api/cmd/${name}`, { ...SCRIPT, ...(this.key ? { 'x-keelzen-session': this.key } : {}), 'x-keelzen-site': site }, input);
    return { status: r.status, ...(await r.json() as object) };
  }
}
