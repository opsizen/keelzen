// Node HTTP server: Hono app on @hono/node-server. Client IP comes from the socket; X-Forwarded-For is trusted only
// when the socket address is listed in KEELZEN_TRUST_PROXY (comma-separated IPs, or "*" behind a private proxy).
import net from 'node:net';
import { serve, type ServerType } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';
import { createApp } from '../http/app.js';
import { createNodePlatform, type NodePlatformOptions } from '../adapters/node/platform.js';
import { withCompression } from '../adapters/node/compress.js';
import { storedSetupKey } from '../adapters/node/setup-key.js';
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

/** Resolves when the server listens; rejects when it cannot (EADDRINUSE: the port is taken). */
export async function startServer(o: ServeOptions): Promise<{ server: ServerType; close: () => Promise<void>; platform: Awaited<ReturnType<typeof createNodePlatform>>['platform'] }> {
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
  const app = createApp(platform, { clientIp });
  // Without a host Node listens on IPv6 and IPv4: "localhost" means ::1 for some programs and 127.0.0.1 for others.
  const server = serve({ fetch: withCompression(app.fetch), port: o.port, hostname: o.host || undefined });
  runner.defer('notify-resume', () => platform.notifier.resume());
  const close = () => new Promise<void>((resolve) => {
    runner.stopAll();
    server.close(() => {
      platform.closeAll();
      platform.ports.instanceDb.close();
      resolve();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  return { server, close, platform };
}
