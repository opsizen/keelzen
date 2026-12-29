// Node HTTP server: Hono app on @hono/node-server. Client IP comes from the socket; X-Forwarded-For is trusted only
// when the socket address is listed in KEELZEN_TRUST_PROXY (comma-separated IPs, or "*" behind a private proxy).
import type http from 'node:http';
import net from 'node:net';
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';
import { createApp } from '../http/app.js';
import { createNodePlatform, type NodePlatformOptions } from '../adapters/node/platform.js';
import { withCompression } from '../adapters/node/compress.js';
import { hasRoom } from '../adapters/node/data-dir.js';
import { SharpImages } from '../adapters/node/images.js';
import { storedSetupKey } from '../adapters/node/setup-key.js';
import { Ahead } from '../render/ahead.js';
import '../commands/index.js';
import '../adapters/node/deploy-cloudflare.js';

export interface ServeOptions extends NodePlatformOptions {
  port: number;
  host?: string;
  trustProxy?: string[];
}

/**
 * Rejects with EADDRINUSE when another program has the port on IPv4. Windows lets a server listen on all IPv6 and IPv4 addresses
 * even then, and requests to 127.0.0.1 would go to the other program.
 */
const freeOnIPv4 = (port: number) => new Promise<void>((resolve, reject) => {
  const probe = net.createServer().once('error', reject).listen(port, '0.0.0.0', () => probe.close(() => resolve()));
});

/**
 * The address to print for a server that listens on `host`: a concrete one by itself, because "localhost" can mean ::1 for a program while the
 * server is only on 127.0.0.1. Every address of the machine (none, 0.0.0.0, ::) is localhost.
 */
export const reachedAt = (host: string | undefined, port: number): string =>
  `http://${!host || host === '0.0.0.0' || host === '::' ? 'localhost' : net.isIPv6(host) ? `[${host}]` : host}:${port}`;

/**
 * How long a connection may wait for its next request (ms): longer than the proxy in front keeps it (nginx 60 s, Traefik 90 s, Caddy 2 min), so that
 * the proxy always ends it. When this side does, a request can be on its way at that moment and is lost: a proxy repeats a GET, never a save.
 */
const IDLE = { keepAliveTimeout: 125_000, headersTimeout: 130_000 };

/** How long a request may still take when the server ends (ms): Docker ends a container by force after ten seconds. */
const LAST = 8_000;

/** Resolves when the server listens; rejects when it cannot (EADDRINUSE: the port is taken). */
export async function startServer(o: ServeOptions): Promise<{ server: http.Server; close: () => Promise<void>; platform: Awaited<ReturnType<typeof createNodePlatform>>['platform'] }> {
  if (!o.host) await freeOnIPv4(o.port);
  const { platform, runner } = await createNodePlatform({ ...o });
  if (!platform.opts.setupKey && platform.setupOpen) platform.opts.setupKey = storedSetupKey(o.dataDir);
  const trust = new Set(o.trustProxy ?? []);
  const clientIp = (c: Context): string | undefined => {
    let addr: string | undefined;
    try { addr = getConnInfo(c).remote.address?.replace(/^::ffff:(?=\d+\.)/, ''); } catch { addr = undefined; }
    if (addr && (trust.has('*') || trust.has(addr))) {
      const xff = c.req.header('x-forwarded-for')?.split(',').map((s) => s.trim()).filter(Boolean);
      if (xff?.length) return xff[xff.length - 1];
    }
    return addr;
  };
  const answer = withCompression(createApp(platform, { clientIp }).fetch);
  // The sizes of pictures are made while no request waits for its answer.
  const encoder = platform.ports.images instanceof SharpImages ? platform.ports.images.encoder : undefined;
  let last = 0;
  const fetch: typeof answer = async (...request) => {
    const answered = encoder?.hold();
    last = Date.now();
    try { return await answer(...request); } finally { answered?.(); }
  };
  // Without a host Node listens on IPv6 and IPv4: "localhost" means ::1 for some programs and 127.0.0.1 for others.
  const server = serve({ fetch, port: o.port, hostname: o.host || undefined, serverOptions: IDLE }) as http.Server;
  runner.defer('notify-resume', () => platform.notifier.resume());
  /** Requests whose answer is not all out yet. */
  let open = 0, ending = false;
  // By itself Node would also wait for a connection on which nothing has come so far, and browsers open such ones in advance.
  const letGo = () => { if (ending && !open) server.closeAllConnections(); };
  server.on('request', (_, res) => { open++; res.once('close', () => { open--; letGo(); }); });
  const close = () => new Promise<void>((resolve) => {
    runner.stopAll();
    encoder?.stop();
    server.close(() => {
      platform.closeAll();
      platform.ports.instanceDb.close();
      resolve();
    });
    ending = true;
    letGo();
    setTimeout(() => server.closeAllConnections(), LAST).unref();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const at = server.address();
  if (at && typeof at === 'object') platform.instance.noteServed({ origin: reachedAt(o.host, at.port), practice: !!platform.ports.practice });
  new Ahead(platform, () => hasRoom(o.dataDir), () => Date.now() - last > 500).start();
  return { server, close, platform };
}
