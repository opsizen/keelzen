// npm start [-- --port 8081] — builds Keelzen when there is no build of this source yet, then serves the site, the admin UI and
// MCP from dist/. After git pull and npm install the new version is built by itself. Uses only what Node has built in, so it can
// say what is missing when the packages are not installed.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { whyBuild } from './source-hash.mjs';

const root = path.resolve(import.meta.dirname, '..');

const why = whyBuild(root);
if (why) {
  if (!['typescript', 'esbuild'].every((name) => fs.existsSync(path.join(root, 'node_modules', name)))) {
    console.error(`start: Keelzen has to be built (${why}), but the build tools are not installed; with NODE_ENV=production npm leaves them out.\nRun these two commands:\n  npm install --include=dev\n  npm start`);
    process.exit(1);
  }
  console.log(`start: building Keelzen, because ${why}. This happens once per version.`);
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'build.mjs')], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error('start: the build failed, so nothing was started. The reason is above.');
    process.exit(r.status ?? 1);
  }
}

// PowerShell drops the "--" of "npm start -- --port 8081", and the port then arrives as a bare number.
const args = process.argv.slice(2).flatMap((a, i, all) => (/^\d+$/.test(a) && all[i - 1] !== '--port' ? ['--port', a] : [a]));
const cli = path.join(root, 'dist', 'entry', 'cli.js');
process.argv = [process.execPath, cli, 'serve', ...args];
// No "await" at the top level of this file: hosting panels load the startup file with require(), which refuses such a module.
import(pathToFileURL(cli).href);
