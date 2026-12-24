// Builds Keelzen for Cloudflare Workers into dist/workers: worker.js (the whole platform in one ES module) and assets/
// (built admin UI and fonts, served through the static assets binding). Prints the compressed size of the Worker and fails
// above the limit of the Workers Free plan. Needs admin/dist and assets/fonts (npm run build makes both first).
// Not to be confused with build-worker.mjs, which bundles the small forms Worker of static deploys.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { sourceHash } from './source-hash.mjs';

const root = path.resolve(import.meta.dirname, '..');

/** Largest Worker the free plan accepts, compressed. */
export const MAX_GZIP_BYTES = 3_000_000;

/** Bundle an entry (default: the platform) for the Workers runtime; returns the code of one ES module. */
export async function bundlePlatformWorker(entry = path.join(root, 'src', 'entry', 'worker.ts')) {
  const r = await build({
    entryPoints: [entry], absWorkingDir: root, bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', minify: true, keepNames: true, write: false,
    external: ['node:zlib'], conditions: ['workerd', 'worker', 'browser'], mainFields: ['module', 'main'], legalComments: 'none', logLevel: 'silent',
  });
  return r.outputFiles[0].text;
}

/** Compressed size of the Worker; throws above the limit. */
export function checkWorkerSize(code) {
  const raw = Buffer.byteLength(code);
  const gzip = zlib.gzipSync(code, { level: 9 }).length;
  const line = `${Math.round(raw / 1000)} KB, ${Math.round(gzip / 1000)} KB compressed (limit ${MAX_GZIP_BYTES / 1000} KB)`;
  if (gzip > MAX_GZIP_BYTES) throw new Error(`The Worker is too big for the Workers Free plan: ${line}.`);
  return { raw, gzip, line };
}

/** Build all that a Workers installation needs: fonts and icons, admin UI, Worker. Ends the process when a step fails. `reuse`: not again when the build in dist/workers is of this source. */
export function buildForWorkers({ reuse = false } = {}) {
  const mark = path.join(root, 'dist', 'workers', '.source-hash'); // the build empties that folder first
  const hash = sourceHash(root);
  if (reuse && fs.existsSync(mark) && fs.readFileSync(mark, 'utf8') === hash) return;
  for (const script of ['gen-assets.mjs', 'build-admin.mjs', 'build-platform-worker.mjs']) {
    const r = spawnSync(process.execPath, [path.join(root, 'scripts', script)], { cwd: root, stdio: 'inherit' });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
  fs.writeFileSync(mark, hash);
}

/** Environment for wrangler: no telemetry, no error reports, no banner with an update check. */
export const quietWrangler = { WRANGLER_SEND_METRICS: 'false', WRANGLER_SEND_ERROR_REPORTS: 'false', WRANGLER_HIDE_BANNER: 'true' };

async function main() {
  const out = path.join(root, 'dist', 'workers');
  const admin = path.join(root, 'admin', 'dist');
  const fonts = path.join(root, 'assets', 'fonts');
  if (!fs.existsSync(path.join(admin, 'index.html'))) throw new Error('admin/dist is missing: run npm run build:admin first.');
  if (!fs.existsSync(fonts)) throw new Error('assets/fonts is missing: run npm run gen first.');
  const code = await bundlePlatformWorker();
  const size = checkWorkerSize(code);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'worker.js'), code);
  fs.cpSync(admin, path.join(out, 'assets', 'admin'), { recursive: true });
  fs.cpSync(fonts, path.join(out, 'assets', 'fonts'), { recursive: true });
  console.log(`build-platform-worker: dist/workers/worker.js ${size.line}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`build-platform-worker: ${e.message}`);
    process.exit(1);
  });
}
