// npm run deploy:workers -- --name my-site [--dry-run]
// Builds Keelzen for Cloudflare Workers and uploads it as the Worker of that name (docs/workers.md). --dry-run does all but the
// upload and needs no Cloudflare account. The name is only passed on: nothing is written into a tracked file.
import path from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { buildForWorkers, quietWrangler } from './build-platform-worker.mjs';

const root = path.resolve(import.meta.dirname, '..');

const stop = (message) => {
  console.error(`deploy-workers: ${message}\nUsage: npm run deploy:workers -- --name my-site [--dry-run]`);
  process.exit(2);
};
let args;
try {
  args = parseArgs({ allowPositionals: true, options: { name: { type: 'string' }, 'dry-run': { type: 'boolean' } } });
} catch (e) {
  stop(e.message);
}
// PowerShell drops the "--" of the command, and npm then keeps the options for itself: the name arrives as a bare word and
// --dry-run only as npm's own setting. The dry run must not turn into a real deploy there.
const [name, ...more] = [...(args.values.name === undefined ? [] : [args.values.name]), ...args.positionals];
const dryRun = args.values['dry-run'] || process.env.npm_config_dry_run === 'true';
if (more.length) stop(`"${more.join(' ')}" is not understood.`);
if (!name) stop('give your Worker a name with --name. Use the same name at every deploy: another name is another, empty installation.');
if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) stop(`"${name}" cannot be a Worker name: use up to 63 lowercase letters, digits and hyphens.`);

buildForWorkers();
// The terminal stays connected: at the first deploy wrangler may ask for the account or a workers.dev subdomain.
const r = spawnSync(process.execPath, [
  path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'deploy', '--config', path.join(root, 'wrangler.jsonc'), '--name', name, ...(dryRun ? ['--dry-run'] : []),
], { cwd: root, stdio: 'inherit', env: { ...process.env, ...quietWrangler } });
if (r.status !== 0) process.exit(r.status ?? 1);
console.log(dryRun ? `\ndeploy-workers: the dry run is fine; nothing was uploaded.\n`
  : `\ndeploy-workers: "${name}" is on Cloudflare. A new installation is set up at <the address above>/_kz/setup.\n`);
