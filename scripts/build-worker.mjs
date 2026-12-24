// Bundles the Cloudflare forms Worker (dist/deploy/cloudflare/worker.js) into one ES module next to it, so a built install
// can deploy without esbuild. Run after tsc (npm run build).
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const entry = path.join(root, 'dist', 'deploy', 'cloudflare', 'worker.js');
const out = path.join(root, 'dist', 'deploy', 'cloudflare', 'worker.bundle.js');
const r = await build({
  entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', minify: true, write: false,
  external: ['cloudflare:*'], conditions: ['workerd', 'worker', 'browser'], mainFields: ['module', 'main'], legalComments: 'none', logLevel: 'silent', charset: 'utf8',
});
fs.writeFileSync(out, r.outputFiles[0].text);
console.log(`build-worker: ${path.relative(root, out)} ${r.outputFiles[0].text.length} bytes`);
