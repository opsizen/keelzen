// Build the admin UI (admin/, React + Vite) into admin/dist, which the server serves at /admin.
// Installs the admin dependencies first when admin/node_modules is missing or older than admin/package-lock.json (they are
// build-time only). With --packages it stops there, for npm test and npm run test:admin.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** Whether the installed packages are those of the lock file. npm notes what it installed in node_modules/.package-lock.json. */
export function packagesCurrent(dir) {
  const installed = path.join(dir, 'node_modules', '.package-lock.json');
  if (!fs.existsSync(installed)) return false;
  const [have, want] = [installed, path.join(dir, 'package-lock.json')].map((f) => JSON.parse(fs.readFileSync(f, 'utf8')).packages);
  return Object.entries(want).every(([name, p]) => {
    if (name === '') return true;
    // Optional packages of other systems are in the lock file only.
    if (!have[name]) return !!(p.optional || p.devOptional);
    return have[name].version === p.version && have[name].integrity === p.integrity;
  });
}

function main() {
  const root = path.resolve(import.meta.dirname, '..');
  const admin = path.join(root, 'admin');
  const npm = (args) => {
    const r = spawnSync('npm', args, { cwd: admin, stdio: 'inherit', shell: process.platform === 'win32' });
    if (r.status !== 0) process.exit(r.status ?? 1);
  };
  // All of them are dev dependencies, which npm leaves out when NODE_ENV is production.
  if (!packagesCurrent(admin)) npm(['ci', '--include=dev', '--no-audit', '--no-fund']);
  if (!process.argv.includes('--packages')) npm(['run', 'build']);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
