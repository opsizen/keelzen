// Tells whether the build in dist/ and admin/dist/ belongs to the source next to it. build.mjs stores the hash of the source it
// built in dist/.source-hash; start.mjs compares. Content decides, not dates: git and archives set those as they like.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Everything that ends up in the build. src/generated is left out: the build writes it. */
export const SOURCES = [
  'src', 'scripts', 'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.build.json',
  'admin/src', 'admin/public', 'admin/index.html', 'admin/package.json', 'admin/package-lock.json', 'admin/tsconfig.json', 'admin/vite.config.ts',
];
/** What a finished build has at least. */
const OUTPUTS = ['dist/entry/cli.js', 'admin/dist/index.html', 'assets/fonts'];

export const hashFile = (root) => path.join(root, 'dist', '.source-hash');

export function sourceHash(root) {
  const hash = crypto.createHash('sha256');
  const add = (rel) => {
    const file = path.join(root, rel);
    if (rel === 'src/generated' || !fs.existsSync(file)) return;
    if (fs.statSync(file).isDirectory()) {
      for (const name of fs.readdirSync(file).sort()) add(`${rel}/${name}`);
      return;
    }
    const body = fs.readFileSync(file);
    hash.update(`${rel}\0${body.length}\0`).update(body);
  };
  for (const rel of SOURCES) add(rel);
  return hash.digest('hex');
}

/** Why a build is needed, or undefined when the one that is there can be started. */
export function whyBuild(root) {
  if (!fs.existsSync(path.join(root, 'src'))) return undefined; // a prebuilt package: there is nothing to build from
  if (!OUTPUTS.every((rel) => fs.existsSync(path.join(root, rel)))) return 'there is no finished build yet';
  const built = fs.existsSync(hashFile(root)) ? fs.readFileSync(hashFile(root), 'utf8') : '';
  return built === sourceHash(root) ? undefined : 'the source changed since the last build';
}
