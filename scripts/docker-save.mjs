// Save the built image as dist-image/keelzen-<version>.tar.gz (docker save | gzip) and print its size.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';

const root = path.resolve(import.meta.dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const tag = `keelzen:${version}`;
const outDir = path.join(root, 'dist-image');
const out = path.join(outDir, `keelzen-${version}.tar.gz`);
fs.mkdirSync(outDir, { recursive: true });

const child = spawn('docker', ['save', tag], { stdio: ['ignore', 'pipe', 'inherit'] });
const exited = new Promise((resolve, reject) => {
  child.on('error', reject);
  child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`docker save exited with ${code}; run "npm run docker:build" first.`))));
});
await pipeline(child.stdout, zlib.createGzip({ level: 9 }), fs.createWriteStream(out));
await exited;
const mb = (fs.statSync(out).size / 1024 / 1024).toFixed(1);
console.log(`saved ${tag} -> ${path.relative(root, out)} (${mb} MB compressed)`);
console.log(`load it with: docker load -i ${path.relative(root, out)}`);
