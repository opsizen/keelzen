// Fetcher port on Workers: fetch() with manual redirects, every hop checked with assertPublicHttpUrl, a byte cap and a
// deadline. Workers give no DNS answers to vet; on Cloudflare a Worker's fetch leaves from the edge and has no private
// network of the site owner behind it.
import type { FetchedResponse, Fetcher, SafeFetchOptions } from '../../core/ports.js';
import { VERSION } from '../../generated/version.js';
import { KzError } from '../../core/errors.js';
import { assertPublicHttpUrl, fetchFailed, headersFor, tooLarge } from '../../core/net.js';

export class WorkersFetcher implements Fetcher {
  /** The free plan allows 50 in one request, and each step of a redirect is one. */
  readonly perCall = 40;
  constructor(private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {}

  private async once(u: URL, o: { method: string; headers: Record<string, string>; body?: string | Uint8Array; maxBytes: number; field?: string }, signal: AbortSignal): Promise<FetchedResponse> {
    const res = await this.fetchImpl(u.href, {
      method: o.method, redirect: 'manual', signal, body: o.body as BodyInit | undefined,
      headers: { 'user-agent': `Keelzen/${VERSION} (+https://github.com/opsizen/keelzen)`, ...o.headers },
    });
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => { headers[k] = v; });
    if (Number(headers['content-length']) > o.maxBytes) {
      await res.body?.cancel();
      tooLarge(o.maxBytes, o.field);
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = res.body?.getReader();
    for (;;) {
      const { done, value } = (await reader?.read()) ?? { done: true, value: undefined };
      if (done || !value) break;
      size += value.length;
      if (size > o.maxBytes) {
        await reader!.cancel();
        tooLarge(o.maxBytes, o.field);
      }
      chunks.push(value);
    }
    const body = new Uint8Array(size);
    let at = 0;
    for (const ch of chunks) { body.set(ch, at); at += ch.length; }
    return { ok: res.ok, status: res.status, url: u.href, headers, body };
  }

  async safeFetch(raw: string, opts: SafeFetchOptions = {}): Promise<FetchedResponse> {
    const maxBytes = opts.maxBytes ?? 5 * 1024 * 1024;
    const maxRedirects = opts.maxRedirects ?? 5;
    const signal = AbortSignal.timeout(opts.timeoutMs ?? 20_000);
    let u = assertPublicHttpUrl(raw, opts.field);
    let method = opts.method ?? 'GET';
    let body = opts.body;
    let headers = opts.headers ?? {};
    for (let hop = 0; ; hop++) {
      let res: FetchedResponse;
      try {
        res = await this.once(u, { method, headers, body, maxBytes, field: opts.field }, signal);
      } catch (e) {
        if (e instanceof KzError) throw e;
        return fetchFailed(opts.field);
      }
      if (![301, 302, 303, 307, 308].includes(res.status) || !res.headers.location) return res;
      if (hop >= maxRedirects) return fetchFailed(opts.field, 'too many redirects');
      let next: URL;
      try { next = new URL(res.headers.location, u); } catch { return fetchFailed(opts.field); }
      headers = headersFor(next, u, headers);
      u = assertPublicHttpUrl(next, opts.field);
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
    }
  }
}
