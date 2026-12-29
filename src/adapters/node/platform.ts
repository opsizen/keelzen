// Wire the Node adapters into a Platform: data dir layout
//   <data>/instance.db               sites, domains, tokens
//   <data>/sites/<slug>/site.db      one SQLite per site
//   <data>/sites/<slug>/media/…      originals;  <data>/sites/<slug>/variants/… image variants
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PracticeFetcher, practiceOrigin } from '../../core/paypal.js';
import { Platform, type PlatformOptions } from '../../core/platform.js';
import type { Ports } from '../../core/ports.js';
import { shown } from '../../core/util.js';
import { prepareDataDir } from './data-dir.js';
import { NodeSqlite } from './sqlite.js';
import { DiskRegistry } from './registry.js';
import { DiskBlob } from './blob-disk.js';
import { loadImages } from './images.js';
import { NodeRunner } from './runner.js';
import { NodeFetcher, type Resolved } from './fetch.js';
import { DiskAssets } from './assets.js';
import { unpackBrotli } from './brotli.js';
import { jsFault } from './js-fault.js';
import { quietSqliteWarning } from './quiet.js';

/** Package root (works from src/ under tsx and from dist/ after build). */
export const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export interface NodePlatformOptions extends PlatformOptions {
  dataDir: string;
  images?: 'sharp' | 'none';
  allowPrivateFetch?: boolean;
  /** KEELZEN_PAYPAL_URL: the practice PayPal on this computer, in place of the real one. Anything but a loopback address stops the start. */
  paypalUrl?: string;
  resolve?: (host: string) => Promise<Resolved[]>;
  now?: () => Date;
  quiet?: boolean;
  /** In place of the lines of a server. */
  log?: Ports['log'];
}

export async function createNodePlatform(o: NodePlatformOptions): Promise<{ platform: Platform; runner: NodeRunner }> {
  const practice = practiceOrigin(o.paypalUrl);
  quietSqliteWarning();
  prepareDataDir(o.dataDir);
  const runner = new NodeRunner();
  const log: Ports['log'] = o.log ?? (o.quiet ? undefined : (level, message, data) => console[level === 'info' ? 'log' : level](shown(JSON.stringify({ level, message, ...data, at: new Date().toISOString() }))));
  const ports: Ports = {
    registry: new DiskRegistry(o.dataDir),
    instanceDb: new NodeSqlite(path.join(o.dataDir, 'instance.db')),
    blob: new DiskBlob(o.dataDir),
    images: await loadImages(o.images ?? 'sharp'),
    runner,
    fetcher: new NodeFetcher({ allowPrivate: o.allowPrivateFetch, resolve: o.resolve }),
    practice: practice === undefined ? undefined : new PracticeFetcher(practice),
    assets: new DiskAssets(path.join(appRoot, 'assets', 'fonts'), path.join(appRoot, 'admin', 'dist')),
    brotli: unpackBrotli, jsFault,
    now: o.now,
    log,
  };
  return { platform: new Platform(ports, o), runner };
}
