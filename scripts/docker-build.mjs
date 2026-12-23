// npm run docker:build — builds the image as keelzen:<version of package.json> and keelzen:latest.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const r = spawnSync('docker', ['build', '-t', `keelzen:${version}`, '-t', 'keelzen:latest', '.'], { cwd: root, stdio: 'inherit' });
if (r.error) console.error(`docker-build: cannot run docker: ${r.error.message}`);
process.exit(r.status ?? 1);
