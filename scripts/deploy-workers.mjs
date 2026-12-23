// npm run deploy:workers -- --name my-site [--email | --no-email] [--images | --no-images] [--dry-run]
// npm run deploy:workers -- --name my-site --upgrade [--allow-changes] | --rollback [--url https://www.example.com] [--dry-run]
// Builds Keelzen for Cloudflare Workers and uploads it as the Worker of that name (docs/workers.md). --dry-run does all but the
// upload and needs no Cloudflare account. The name is only passed on: nothing is written into a tracked file. --email lets the Worker send
// email about new requests, --no-email takes that away; without either it stays as it is on Cloudflare. The same for --images: smaller sizes of
// pictures by Cloudflare Images, which a new Worker has. --upgrade and --rollback are in upgrade-workers.mjs.
import path from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { buildForWorkers, quietWrangler } from './build-platform-worker.mjs';
import { bindingsOf, choice, EMAIL_STEPS, settingsFile, wranglerBin } from './email-binding.mjs';

const root = path.resolve(import.meta.dirname, '..');

const stop = (message) => {
  console.error(`deploy-workers: ${message}\nUsage: npm run deploy:workers -- --name my-site [--upgrade | --rollback] [--url https://www.example.com] [--email | --no-email] [--images | --no-images] [--allow-changes] [--dry-run]`);
  process.exit(2);
};
let args;
try {
  const flags = ['email', 'no-email', 'images', 'no-images', 'dry-run', 'upgrade', 'rollback', 'allow-changes'];
  args = parseArgs({ allowPositionals: true, options: { name: { type: 'string' }, url: { type: 'string' }, ...Object.fromEntries(flags.map((f) => [f, { type: 'boolean' }])) } });
} catch (e) {
  stop(e.message);
}
// PowerShell drops the "--" of the command, and npm then keeps the options for itself: the name arrives as a bare word and
// --dry-run only as npm's own setting. The dry run must not turn into a real deploy there.
const url = args.values.url ?? args.positionals.find((p) => /^https?:/.test(p));
const [name, ...more] = [...(args.values.name === undefined ? [] : [args.values.name]), ...args.positionals.filter((p) => p !== url)];
const given = (flag) => args.values[flag] || process.env[`npm_config_${flag.replaceAll('-', '_')}`] === 'true';
const dryRun = given('dry-run');
if (more.length) stop(`"${more.join(' ')}" is not understood.`);
if (!name) stop('give your Worker a name with --name. Use the same name at every deploy: another name is another, empty installation.');
if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) stop(`"${name}" cannot be a Worker name: use up to 63 lowercase letters, digits and hyphens.`);
let wantsEmail, wantsImages;
try { wantsEmail = choice('email', args.values); wantsImages = choice('images', args.values); } catch (e) { stop(e.message); }
if (url !== undefined && !/^https?:\/\/[^/]+\/?$/.test(url)) stop(`--url is the address of the website without a path, like https://www.example.com, not "${url}".`);
if (given('upgrade') && given('rollback')) stop('give either --upgrade or --rollback.');
if (given('upgrade') || given('rollback')) {
  const { upgrade, goBack, Refused } = await import('./upgrade-workers.mjs');
  try {
    process.exit(await (given('upgrade') ? upgrade : goBack)({ name, url, token: process.env.KEELZEN_TOKEN, dryRun, allowChanges: given('allow-changes'), email: wantsEmail, images: wantsImages }));
  } catch (e) {
    console.error(`deploy-workers: ${e instanceof Refused ? `${e.message}\nNothing was changed.` : e.stack}`);
    process.exit(1);
  }
}
let now = null;
// A deploy replaces all bindings. Dropping one unasked would end the emails about new requests without a word, so Cloudflare is asked first.
if (!dryRun) {
  try { now = bindingsOf(name); } catch (e) {
    if (wantsEmail === undefined) {
      console.error(`deploy-workers: Cloudflare did not tell whether "${name}" sends email about new requests, so nothing was deployed.\n  ${e.message}\n`
        + 'Log in with "npx wrangler login" and try again, or say it yourself: --email when it sends email, --no-email when it does not.');
      process.exit(1);
    }
  }
}
const had = !!now?.some((b) => b.type === 'send_email' && b.name === 'EMAIL');
const email = wantsEmail ?? had;
const images = wantsImages ?? (!now || now.some((b) => b.type === 'images'));

buildForWorkers();
const config = email || !images ? await settingsFile({ email, images }) : path.join(root, 'wrangler.jsonc');
// The terminal stays connected: at the first deploy wrangler may ask for the account or a workers.dev subdomain.
const r = spawnSync(process.execPath, [
  wranglerBin, 'deploy', '--config', config, '--name', name, ...(dryRun ? ['--dry-run'] : []),
], { cwd: root, stdio: 'inherit', env: { ...process.env, ...quietWrangler } });
if (r.status !== 0) process.exit(r.status ?? 1);
console.log(dryRun ? `\ndeploy-workers: the dry run is fine; nothing was uploaded.\n`
  : `\ndeploy-workers: "${name}" is on Cloudflare. A new installation is set up at <the address above>/_kz/setup.\n`);
if (dryRun) process.exit(0); // what the Worker has now is asked only in a real deploy
if (email && !had) console.log(EMAIL_STEPS);
else if (email) console.log('Email about new requests stays on; --no-email switches it off.\n');
else if (had) console.log('Email about new requests is off now: this Worker cannot send any more.\n');
else console.log('This Worker sends no email about new requests. Deploy with --email to change that; see docs/workers.md.\n');
