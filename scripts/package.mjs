// npm run package — builds Keelzen and writes dist-package/keelzen-<version>.zip, for hosts that cannot build. It is unpacked
// into the folder of the application; npm install --omit=dev and npm start do the rest, nothing is compiled there.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { zip } from './zip.mjs';

const root = path.resolve(import.meta.dirname, '..');

/** Only what is named here gets into the package. source-hash.mjs belongs to start.mjs; the readme leads to docs. */
const FOLDERS = ['dist', 'admin/dist', 'assets/fonts', 'docs'];
const FILES = ['scripts/start.mjs', 'scripts/source-hash.mjs', 'LICENSE', 'README.md', 'CHANGELOG.md'];
/** The build for Cloudflare Workers, which a Node host does not use. */
const SKIP = 'dist/workers';

/** Paths of all files under a folder, without names that start with a dot. */
function walk(rel) {
  return fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((e) => {
    const p = `${rel}/${e.name}`;
    if (e.name.startsWith('.') || p === SKIP) return [];
    return e.isDirectory() ? walk(p) : [p];
  });
}

/** package.json with the run-time packages only. "keelzen" runs the built command line, so the commands of the documents work. */
function packageJson(pkg) {
  const { name, version, description, license, author, type, engines, bin, dependencies, optionalDependencies } = pkg;
  const scripts = { start: pkg.scripts.start, keelzen: 'node dist/entry/cli.js' };
  return { name, version, description, license, author, type, engines, bin, scripts, dependencies, optionalDependencies };
}

/**
 * The lock file of that package.json: the entries of ours that are not for development only. npm marks an entry "dev" when only
 * dev dependencies need it, and "devOptional" when dev and optional dependencies do; without the dev ones it is just optional.
 */
function packageLock(lock, pkg) {
  const { name, version, license, engines, bin, dependencies, optionalDependencies } = pkg;
  const packages = { '': { name, version, license, dependencies, bin, engines, optionalDependencies } };
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (key && !entry.dev) packages[key] = Object.fromEntries(Object.entries(entry).map(([k, v]) => [k === 'devOptional' ? 'optional' : k, v]));
  }
  return { ...lock, version, packages };
}

// Files of an older build would get into the package, so nothing of it stays.
fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });
const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'build.mjs')], { cwd: root, stdio: 'inherit' });
if (r.status !== 0) process.exit(r.status ?? 1);

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
const pkg = packageJson(readJson('package.json'));
const json = (name, value) => ({ name, data: Buffer.from(JSON.stringify(value, null, 2) + '\n') });
const files = [
  ...[...FILES, ...FOLDERS.flatMap(walk)].map((name) => ({ name, data: fs.readFileSync(path.join(root, name)) })),
  json('package.json', pkg),
  json('package-lock.json', packageLock(readJson('package-lock.json'), pkg)),
].sort((a, b) => (a.name < b.name ? -1 : 1));

const out = path.join(root, 'dist-package', `keelzen-${pkg.version}.zip`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, zip(files));
console.log(`package: ${path.relative(root, out)}, ${files.length} files, ${(fs.statSync(out).size / 1024 / 1024).toFixed(1)} MB`);
console.log('Unpack it into an empty folder and run there: npm install --omit=dev, then npm start');
