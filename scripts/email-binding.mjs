// What one Worker has of its own among the settings for wrangler (docs/workers.md): the binding EMAIL that sends email, and Cloudflare Images.
// wrangler.jsonc is the same for everybody. A copy of that file in dist/workers has the choice of one Worker, so no tracked file changes; a
// later deploy asks Cloudflare what the Worker has and keeps it.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { quietWrangler } from './build-platform-worker.mjs';

const root = path.resolve(import.meta.dirname, '..');
export const wranglerBin = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const NAME = 'EMAIL';

/** What --<name> and --no-<name> say: true, false, or undefined for neither. PowerShell drops the "--" before the options, and npm then keeps them as its own settings. */
export function choice(name, values, env = process.env) {
  const kept = env[`npm_config_${name}`], on = values[name] || kept === 'true', off = values[`no-${name}`] || kept === '';
  if (on && off) throw new Error(`give either --${name} or --no-${name}.`);
  return on ? true : off ? false : undefined;
}
export const emailOption = (values, env) => choice('email', values, env);

/**
 * Write the settings of `file` for one Worker into dist/workers and return the path, so that no tracked file changes. Run it after the build, which empties that
 * folder. `images: false` leaves Cloudflare Images out. `keep`: the bindings the Worker has now; those that Keelzen does not know go on as they are.
 */
export async function settingsFile({ email = false, images = true, keep = [] }, as = '', file = path.join(root, 'wrangler.jsonc')) {
  const { default: ts } = await import('typescript'); // it reads JSON with comments
  const { config, error } = ts.parseConfigFileTextToJson(file, fs.readFileSync(file, 'utf8'));
  if (error) throw new Error(`${file} cannot be read: ${ts.flattenDiagnosticMessageText(error.messageText, ' ')}`);
  const dir = path.join(path.dirname(file), 'dist', 'workers');
  const from = (rel) => path.relative(dir, path.resolve(path.dirname(file), rel)).split(path.sep).join('/');
  delete config.$schema;
  config.main = from(config.main);
  config.assets.directory = from(config.assets.directory);
  const own = [config.assets.binding, config.images?.binding, NAME, ...config.durable_objects.bindings.map((b) => b.name)];
  if (!images) delete config.images;
  if (email && !config.send_email?.some((b) => b.name === NAME)) config.send_email = [...(config.send_email ?? []), { name: NAME }];
  const others = keep.filter((b) => !own.includes(b.name) && !['plain_text', 'json', 'secret_text', 'secret_key'].includes(b.type)); // variables and secrets are kept by wrangler
  if (others.length) config.unsafe = { bindings: others.map((b) => ({ name: b.name, type: 'inherit' })) };
  const out = path.join(dir, as ? `wrangler.${as}.json` : 'wrangler.json');
  fs.writeFileSync(out, JSON.stringify(config, null, 2) + '\n');
  return out;
}
export const configWithEmail = (file) => settingsFile({ email: true }, '', file);

/** The answer of a wrangler command in JSON; null: there is no such Worker yet. */
export function ask(args) {
  const r = spawnSync(process.execPath, [wranglerBin, ...args, '--json', '--config', path.join(root, 'wrangler.jsonc')], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...quietWrangler } });
  if (r.status === 0) return JSON.parse(r.stdout.slice(r.stdout.search(/^[[{]/m)));
  if (/\b10007\b|has no deployments/.test(r.stdout + r.stderr)) return null;
  throw new Error(whatFailed(r));
}
/** The error of a wrangler command in one line: what failed, and the reason that Cloudflare gave. */
export function whatFailed(r) {
  const said = `${r.stdout}\n${r.stderr}`.replace(/\x1b\[[0-9;]*m/g, '');
  const reason = /^.*\[code: \d+\]/m.exec(said)?.[0].trim();
  return [/ERROR\S*\s+(.+)/.exec(said)?.[1] ?? said.trim().slice(-500), reason].filter(Boolean).join(' ');
}

/** The bindings the Worker on Cloudflare has now; null: there is no such Worker yet. Throws when Cloudflare does not tell. */
export function bindingsOf(name) {
  const live = ask(['deployments', 'status', '--name', name]);
  return live && live.versions.flatMap((v) => ask(['versions', 'view', v.version_id, '--name', name])?.resources.bindings ?? []);
}
export const hasEmail = (name) => !!bindingsOf(name)?.some((b) => b.type === 'send_email' && b.name === NAME);

/** What a person still has to do, once, after the first deploy with email. */
export const EMAIL_STEPS = `Email about new requests: this Worker can send now. Three things are left for you, once (docs/workers.md, "Email for every request"):
  1. The domain that sends. On https://dash.cloudflare.com open Compute > Email Service > Email Sending, select Onboard Domain and choose
     the domain of your website.
  2. The address that gets the requests. Open Compute > Email Service > Email Routing > Destination Addresses and add it. Cloudflare writes to
     it: open that email and select "Verify email address".
  3. In the admin of your website open Forms & leads > Set up email: choose Cloudflare, a sender on that domain and the address, save, and
     send a test.
`;
