// npm run build — the whole build: icons, fonts and version, server (dist/), forms Worker, admin UI (admin/dist/) and the Worker
// for Cloudflare (dist/workers/). Stops at the first step that fails. Writes the hash of the source last, so npm start knows
// that the build is finished and what it was made from.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { hashFile, sourceHash } from './source-hash.mjs';

const root = path.resolve(import.meta.dirname, '..');
const STEPS = [
  ['scripts/gen-assets.mjs'],
  ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'],
  ['scripts/build-worker.mjs'],
  ['scripts/build-admin.mjs'],
  ['scripts/build-platform-worker.mjs'],
];

const hash = sourceHash(root); // before the first step: a file that changes during the build is built at the next start
fs.rmSync(hashFile(root), { force: true });
for (const args of STEPS) {
  const r = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
fs.writeFileSync(hashFile(root), hash);
