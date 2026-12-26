// Fetcher port on Node: resolve DNS → vet EVERY address → connect to the vetted IP (no second lookup, blocks DNS
// rebinding) → follow redirects re-checking each hop → stream with a byte cap and a deadline. Errors never reveal
// connection details (no port scanning through error messages).
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import type { FetchedResponse, Fetcher, SafeFetchOptions } from '../../core/ports.js';
import { VERSION } from '../../generated/version.js';
import { KzError } from '../../core/errors.js';
import { assertPublicHttpUrl, fetchFailed, forbiddenUrl, headersFor, isPrivateAddress, tooLarge } from '../../core/net.js';

export interface Resolved { address: string; family: number }

/** What is wrong with the certificate of a website. Any browser says it too, so this gives nothing away. */
const unknown = 'its certificate is signed by nobody who is known', alone = 'its certificate comes without the one that has signed it';
const CERTIFICATE: Record<string, string> = {
  CERT_HAS_EXPIRED: 'its certificate has run out', CERT_NOT_YET_VALID: 'its certificate is not valid yet', ERR_TLS_CERT_ALTNAME_INVALID: 'its certificate is for another name',
  DEPTH_ZERO_SELF_SIGNED_CERT: unknown, SELF_SIGNED_CERT_IN_CHAIN: unknown, UNABLE_TO_VERIFY_LEAF_SIGNATURE: alone, UNABLE_TO_GET_ISSUER_CERT: alone, UNABLE_TO_GET_ISSUER_CERT_LOCALLY: alone,
};

export class NodeFetcher implements Fetcher {
  constructor(private readonly opts: { allowPrivate?: boolean; resolve?: (host: string) => Promise<Resolved[]> } = {}) {}

  private async resolve(host: string): Promise<Resolved[]> {
    if (this.opts.resolve) return this.opts.resolve(host);
    return (await dns.promises.lookup(host, { all: true, verbatim: true })).map((a) => ({ address: a.address, family: a.family }));
  }

  private async vet(u: URL, allowPrivate: boolean, field?: string): Promise<Resolved> {
    const h = u.hostname.replace(/^\[|\]$/g, '');
    const fam = net.isIP(h);
    if (fam) return { address: h, family: fam };
    let addrs: Resolved[] = [];
    try { addrs = await this.resolve(h); } catch { fetchFailed(field); }
    if (!addrs.length) fetchFailed(field);
    if (!allowPrivate && addrs.some((a) => isPrivateAddress(a.address))) forbiddenUrl(field);
    return addrs[0]!;
  }

  private once(u: URL, addr: Resolved, o: { method: string; headers: Record<string, string>; body?: string | Uint8Array; maxBytes: number; field?: string }, deadline: number): Promise<FetchedResponse> {
    return new Promise((resolve, reject) => {
      const mod = u.protocol === 'https:' ? https : http;
      const headers: Record<string, string> = { 'accept-encoding': 'gzip, deflate, br', 'user-agent': `Keelzen/${VERSION} (+https://github.com/opsizen/keelzen)`, ...o.headers };
      if (o.body !== undefined) headers['content-length'] = String(typeof o.body === 'string' ? Buffer.byteLength(o.body) : o.body.length);
      let done = false;
      const end = (fn: () => void) => { if (!done) { done = true; clearTimeout(timer); fn(); } };
      const req = mod.request(u, {
        method: o.method, headers, agent: false,
        lookup: ((_h: string, opt: any, cb: any) => (opt?.all ? cb(null, [{ address: addr.address, family: addr.family }]) : cb(null, addr.address, addr.family))) as any,
      }, (res) => {
        const status = res.statusCode ?? 0;
        const hs: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) hs[k] = Array.isArray(v) ? v.join(', ') : String(v);
        if (Number(hs['content-length']) > o.maxBytes) {
          req.destroy();
          return end(() => { try { tooLarge(o.maxBytes, o.field); } catch (e) { reject(e); } });
        }
        const enc = (hs['content-encoding'] ?? '').toLowerCase();
        const stream = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : enc === 'deflate' ? res.pipe(zlib.createInflate()) : res;
        const chunks: Buffer[] = [];
        let size = 0;
        let raw = 0;
        res.on('data', (ch: Buffer) => { raw += ch.length; });
        const finish = () => end(() => resolve({ ok: status >= 200 && status < 300, status, url: u.href, headers: hs, body: new Uint8Array(Buffer.concat(chunks)) }));
        stream.on('data', (ch: Buffer) => {
          size += ch.length;
          if (size > o.maxBytes) {
            req.destroy();
            end(() => { try { tooLarge(o.maxBytes, o.field); } catch (e) { reject(e); } });
          } else chunks.push(ch);
        });
        stream.on('end', finish);
        // An answer without a body (204, or an empty 200) may still name an encoding; there is nothing to unpack in it.
        stream.on('error', () => (raw ? end(() => reject(new Error('stream'))) : finish()));
        res.on('error', () => end(() => reject(new Error('stream'))));
      });
      const timer = setTimeout(() => { req.destroy(); end(() => reject(new Error('timeout'))); }, Math.max(1, deadline - Date.now()));
      req.on('error', (e) => end(() => reject(e)));
      if (o.body !== undefined) req.write(o.body);
      req.end();
    });
  }

  async safeFetch(raw: string, opts: SafeFetchOptions = {}): Promise<FetchedResponse> {
    const maxBytes = opts.maxBytes ?? 5 * 1024 * 1024;
    const maxRedirects = opts.maxRedirects ?? 5;
    const deadline = Date.now() + (opts.timeoutMs ?? 20_000);
    const allowPrivate = !!this.opts.allowPrivate && !opts.publicOnly;
    let u = assertPublicHttpUrl(raw, opts.field, { allowPrivate });
    let method = opts.method ?? 'GET';
    let body = opts.body;
    let headers = opts.headers ?? {};
    for (let hop = 0; ; hop++) {
      const addr = await this.vet(u, allowPrivate, opts.field);
      let res: FetchedResponse;
      try {
        res = await this.once(u, addr, { method, headers, body, maxBytes, field: opts.field }, deadline);
      } catch (e) {
        if (e instanceof KzError) throw e;
        return fetchFailed(opts.field, CERTIFICATE[(e as NodeJS.ErrnoException).code ?? '']);
      }
      if (![301, 302, 303, 307, 308].includes(res.status) || !res.headers.location) return res;
      if (hop >= maxRedirects) return fetchFailed(opts.field, 'too many redirects');
      let next: URL;
      try { next = new URL(res.headers.location, u); } catch { return fetchFailed(opts.field); }
      headers = headersFor(next, u, headers);
      u = assertPublicHttpUrl(next, opts.field, { allowPrivate });
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
    }
  }
}
