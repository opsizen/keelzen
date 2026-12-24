// The part of npm run deploy:workers that takes an installation to the release in this folder and back (docs/upgrade.md).
// Everything a site has of its own stays on Cloudflare: --upgrade uploads the program as a new version of the Worker with the bindings,
// variables and secrets of the version that runs, and does not touch domains, crons or workers.dev. The database lives on beside the
// program; how an older program copes with a newer database is in src/core/db-schema.ts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';
import { buildForWorkers, quietWrangler } from './build-platform-worker.mjs';
import { ask, bindingsOf, settingsFile, whatFailed, wranglerBin } from './email-binding.mjs';
import { SOURCES } from './source-hash.mjs';

const root = path.resolve(import.meta.dirname, '..');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The upgrade stops and nothing was changed. */
export class Refused extends Error {}

// ---- the release in this folder ----

/** -1, 0 or 1; "1.2.0-rc.1" comes before "1.2.0". */
export function compare(a, b) {
  const split = (v) => { const [, numbers, pre] = /^(\d+\.\d+\.\d+)(?:-(.+))?$/.exec(v) ?? ['', '0.0.0', '']; return { n: numbers.split('.').map(Number), pre }; };
  const x = split(a), y = split(b);
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return Math.sign(x.n[i] - y.n[i]);
  if (!x.pre || !y.pre) return x.pre ? -1 : y.pre ? 1 : 0;
  return Math.sign(x.pre.localeCompare(y.pre, 'en', { numeric: true }));
}

/** Why the files in `dir` are not those of the release `version`; undefined when they are. */
export function whyNotRelease(dir, version) {
  const git = (...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  const top = git('rev-parse', '--show-prefix');
  if (top.status !== 0 || top.stdout.trim()) return 'this folder is not a Git checkout, so nobody can tell whether its files are those of a release. Get it with "git clone".';
  const changed = git('status', '--porcelain', '--untracked-files=all', '--', ...SOURCES, 'wrangler.jsonc').stdout.split('\n').filter(Boolean).map((line) => line.slice(3));
  if (changed.length) return `these files differ from the release: ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ` and ${changed.length - 5} more` : ''}. What belongs to one website goes into its data and settings, not into the source.`;
  const tags = git('tag', '--points-at', 'HEAD').stdout.split('\n');
  if (!tags.some((t) => t === `v${version}` || t.startsWith(`v${version}-`))) return `this checkout is not a release: "git fetch --tags", then "git checkout v${version}" or a newer tag.`;
  return undefined;
}

/** What CHANGELOG.md says about the releases after `from` up to `to`, newest first; of each line only its start. */
export function changesBetween(changelog, from, to) {
  return changelog.split(/^## /m).slice(1).flatMap((part) => {
    const version = /^\d+\.\d+\.\d+\S*/.exec(part)?.[0];
    if (!version || compare(version, from) <= 0 || compare(version, to) > 0) return [];
    const lines = [...part.matchAll(/^- (.+)$/gm)].map(([, text]) => {
      const start = /^.*?(?=[:.;] )/.exec(text)?.[0] ?? text;
      return start.length > 160 ? `${start.slice(0, 157)}...` : start;
    });
    return [{ version, lines }];
  });
}

/** The oldest release that can use a database of this source. */
async function oldestOfSource() {
  const r = await build({ entryPoints: [path.join(root, 'src', 'core', 'db-schema.ts')], bundle: true, format: 'esm', platform: 'neutral', write: false, logLevel: 'silent' });
  return (await import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString('base64')}`)).OLDEST_RELEASE;
}

// ---- the installation ----

async function get(url, token, o = {}) {
  const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(30_000), ...o, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...o.headers } });
  return { status: r.status, text: await r.text() };
}
const json = (text) => { try { return JSON.parse(text); } catch { return undefined; } };

/** The version that runs at the address, the oldest one its database can go back to, and whether an admin has a key (told since 1.0.3). Releases from before /_kz/health told their version to everybody. */
export async function running(url, token) {
  const r = await get(`${url}/_kz/health`, token);
  const body = json(r.text);
  if (r.status === 200 && body?.version) return { version: body.version, oldest: body.database.oldest, adminToken: body.adminToken };
  if (r.status === 401) throw new Refused(`${url} does not know the key in KEELZEN_TOKEN. Make one in its admin under Assistants & keys (up to 1.0.3: Agents & tokens); the right to read is enough.`);
  const old = await get(`${url}/healthz`);
  const version = json(old.text)?.version;
  if (!version) throw new Refused(`${url} does not answer as a Keelzen website (HTTP ${old.status}).`);
  return { version, oldest: '1.0.0' };
}

async function mcp(url, token, method, params) {
  const r = await get(`${url}/mcp`, token, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' } });
  const result = json(r.text)?.result;
  if (!result) throw new Error(`HTTP ${r.status}`);
  return result;
}

/** Looks at the home page, the admin, MCP and a page with a form (`formAt`, else the first one found), without leaving a trace. `why` is there when a part does not work. */
export async function look(url, token, formAt) {
  const part = async (fn) => { try { return await fn(); } catch (e) { return { why: e.name === 'TimeoutError' ? 'no answer within 30 seconds' : e.cause?.code ?? e.message }; } };
  const home = await part(async () => {
    const r = await get(`${url}/`);
    return { why: r.status >= 400 || (r.status === 200 && !r.text.includes('</html>')) ? `HTTP ${r.status}` : undefined };
  });
  const admin = await part(async () => {
    const r = await get(`${url}/admin/`);
    const file = /<script[^>]+src="([^"]+)"/.exec(r.text)?.[1];
    if (r.status !== 200 || !file) return { why: `HTTP ${r.status}${r.status === 200 ? ' without the admin' : ''}` };
    const script = await get(new URL(file, `${url}/admin/`));
    return { why: script.status === 200 ? undefined : `its program answers HTTP ${script.status}` };
  });
  let pages = [];
  const agents = await part(async () => {
    await mcp(url, token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'keelzen-upgrade', version: '1' } });
    const got = (await mcp(url, token, 'tools/call', { name: 'pages_list', arguments: {} })).structuredContent;
    if (!got?.ok) return { why: got?.error?.message ?? 'pages_list gave no answer' };
    pages = got.data.pages.filter((p) => p.status === 'published').map((p) => p.path);
    return { pages: pages.length };
  });
  const form = await part(async () => {
    for (const at of formAt ? [formAt] : pages.slice(0, 40)) {
      const r = await get(url + at);
      if (!r.text.includes('/_kz/lead')) { if (formAt) return { at, why: `HTTP ${r.status} without the form` }; continue; }
      // A form that does not exist: the answer shows that requests are taken, and no request is stored.
      const sent = await get(`${url}/_kz/lead`, undefined, { method: 'POST', body: new URLSearchParams({ _form: 'keelzen-upgrade-check' }), headers: { accept: 'application/json' } });
      return { at, why: json(sent.text)?.error && sent.status < 500 ? undefined : `sending answers HTTP ${sent.status}` };
    }
    return {};
  });
  return { 'home page': home, admin, 'MCP for agents': agents, 'page with a form': form };
}

/** What worked before and does not work now. */
export function faults(before, now) {
  const out = Object.keys(now).filter((k) => now[k].why && !before[k].why).map((k) => `${k}${now[k].at ? ` ${now[k].at}` : ''}: ${now[k].why}`);
  const [had, has] = [before['MCP for agents'].pages, now['MCP for agents'].pages];
  if (has < had) out.push(`published pages: ${has} instead of ${had}`);
  return out;
}

// ---- Cloudflare ----

const wrangler = (args, env = {}) => {
  const r = spawnSync(process.execPath, [wranglerBin, ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...quietWrangler, ...env } });
  if (r.status !== 0) throw new Error(whatFailed(r));
  return r.stdout;
};

/** The version of the Worker that has all visitors. */
function current(name) {
  const live = ask(['deployments', 'status', '--name', name]);
  if (!live) throw new Refused(`there is no Worker "${name}" in this Cloudflare account. A new installation starts with: npm run deploy:workers -- --name ${name}`);
  if (live.versions.length !== 1) throw new Refused(`"${name}" shares its visitors between ${live.versions.length} versions now. Give one of them all visitors first: npx wrangler versions deploy --name ${name}`);
  return live.versions[0].version_id;
}

/** Where the Worker answers: its own domains, else its address on workers.dev. */
async function addressOf(name) {
  const hint = `Give the address of the website: --url https://www.example.com`;
  let hosts;
  try {
    const login = json(wrangler(['auth', 'token', '--json']));
    if (!login?.token) throw new Error('the login has no token');
    const base = process.env.CLOUDFLARE_API_BASE_URL ?? 'https://api.cloudflare.com/client/v4';
    const api = async (at) => { const r = await get(base + at, login.token); if (r.status !== 200) throw new Error(`HTTP ${r.status}`); return json(r.text).result; };
    const accounts = process.env.CLOUDFLARE_ACCOUNT_ID ? [process.env.CLOUDFLARE_ACCOUNT_ID] : (await api('/accounts')).map((a) => a.id);
    if (accounts.length !== 1) throw new Error('several accounts: set CLOUDFLARE_ACCOUNT_ID');
    const at = `/accounts/${accounts[0]}/workers`;
    hosts = (await api(`${at}/domains?service=${name}`)).filter((d) => d.service === name).map((d) => d.hostname).sort((a, b) => a.length - b.length);
    if (!hosts.length && (await api(`${at}/scripts/${name}/subdomain`)).enabled) hosts = [`${name}.${(await api(`${at}/subdomain`)).subdomain}.workers.dev`];
  } catch (e) {
    throw new Refused(`Cloudflare did not tell where "${name}" answers (${e.message}). ${hint}`);
  }
  if (!hosts.length) throw new Refused(`"${name}" has no address on Cloudflare that this command can find. ${hint}`);
  return `https://${hosts[0]}`;
}

const note = (version, from, id) => `Keelzen ${version} after ${from} ${id}`;

/** The upgrade that brought the version that runs now: which release it replaced, and the version of the Worker that holds that one. */
function lastUpgrade(name, live, version) {
  const seen = [ask(['versions', 'view', live, '--name', name]), ...(ask(['versions', 'list', '--name', name]) ?? []).sort((a, b) => b.number - a.number)];
  for (const v of seen) {
    const m = /^Keelzen (\S+) after (\S+) ([0-9a-f-]{36})$/.exec(v?.annotations?.['workers/message'] ?? '');
    if (m?.[1] === version) return { from: m[2], id: m[3] };
  }
  return undefined;
}

/** Upload the program as a new version of the Worker; nobody sees it yet. Returns its id. */
function upload(name, config, version, message) {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'keelzen-upload-')), 'out.ndjson');
  try {
    wrangler(['versions', 'upload', '--config', config, '--name', name, '--keep-vars', '--tag', `v${version}`, '--message', message], { WRANGLER_OUTPUT_FILE_PATH: out });
    const id = fs.readFileSync(out, 'utf8').split('\n').map(json).find((line) => line?.type === 'version-upload')?.version_id;
    if (!id) throw new Error('wrangler did not name the uploaded version.');
    return id;
  } finally {
    fs.rmSync(path.dirname(out), { recursive: true, force: true });
  }
}
/** Give this version of the Worker all visitors. Not "versions deploy", in either direction: that one also writes the settings of the log from wrangler.jsonc over those of the site. */
const show = (name, id, message) => wrangler(['rollback', id, '--name', name, '--yes', '--message', message]);

// ---- the way there and back ----

/** Waits until the address answers with the version three times in a row: a new version reaches Cloudflare's places one after the other. */
async function arrived(url, token, version, seconds) {
  const end = Date.now() + seconds * 1000;
  for (let hits = 0; Date.now() < end; await sleep(1000)) {
    hits = await running(url, token).then((r) => r.version === version, () => false) ? hits + 1 : 0;
    if (hits === 3) return true;
  }
  return false;
}

/** Puts a version of the Worker up and looks at it. Returns what is wrong with it. */
async function put(o, id, version, was, message) {
  show(o.name, id, message);
  if (!await arrived(o.url, o.token, version, o.wait)) return [`${o.url} did not answer with Keelzen ${version} within ${o.wait} seconds`];
  let wrong = [];
  for (let i = 0; i < 3; i++) {
    if (i) await sleep(3000);
    wrong = faults(was, await look(o.url, o.token, was['page with a form'].at));
    if (!wrong.length) break;
  }
  return wrong;
}
/** Before 1.0.3 there are only keys. */
const knowsPeople = (version) => compare(version, '1.0.3-0') >= 0;
const list = (lines) => lines.map((line) => `  - ${line}`).join('\n');

/** Puts `next` up, and `last` again when something does not work with it. Returns the exit code. */
async function swap(o, next, last, was) {
  let wrong;
  try {
    wrong = await put(o, next.id, next.version, was, next.message);
  } catch (e) {
    if (current(o.name) !== next.id) throw new Refused(`Cloudflare did not take the change: ${e.message}`);
    wrong = [e.message];
  }
  if (!wrong.length) return 0;
  o.say(`\nKeelzen ${next.version} does not work on ${o.url}:\n${list(wrong)}`);
  if (compare(last.version, next.oldest) < 0) {
    o.say(`\nThere is no way back to ${last.version}: ${next.version} changed the database, and no version before ${next.oldest} can use it. Keelzen ${next.version} stays.\n`);
    return 1;
  }
  let still;
  try {
    still = await put(o, last.id, last.version, was, `Keelzen ${last.version} again: ${next.version} failed its check`);
  } catch (e) {
    still = [e.message];
  }
  o.say(still.length ? `\nKeelzen ${last.version} was put back, but something is still wrong:\n${list(still)}\nLook at it now: npx wrangler deployments list --name ${o.name}\n`
    : `\nKeelzen ${last.version} is back and works as before. The content is untouched.\n`);
  return 1;
}

/** What both ways need: the address, the version that runs and what works now. */
async function start(o) {
  if (!o.token) throw new Refused(`set KEELZEN_TOKEN to a key of the website, made in its admin under Assistants & keys (up to 1.0.3: Agents & tokens). The right to read is enough.`);
  const id = current(o.name);
  o.url = (o.url ?? await addressOf(o.name)).replace(/\/+$/, '');
  const now = await running(o.url, o.token).catch((e) => { throw e instanceof Refused ? e : new Refused(`${o.url} does not answer (${e.cause?.code ?? e.message}).`); });
  o.say(`"${o.name}" at ${o.url} runs Keelzen ${now.version}.`);
  return { id, ...now };
}

/** `email` and `images`: undefined leaves the binding as it is. `wait`: seconds until the address has to answer with the new version. */
export async function upgrade(given) {
  const o = { say: console.log, wait: 180, ...given };
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const why = o.allowChanges ? undefined : whyNotRelease(root, version);
  if (why) throw new Refused(`${why}\nWith --allow-changes it is deployed as it is.`);
  const last = await start(o);
  const way = compare(version, last.version);
  if (way < 0) throw new Refused(`this folder has Keelzen ${version}, which is older. Take the newest release ("git fetch --tags"), or undo the last upgrade with --rollback.`);
  if (way === 0 && !o.allowChanges) { o.say('That is the version in this folder: nothing to do.'); return 0; }
  const was = await look(o.url, o.token);
  if (was['MCP for agents'].why) throw new Refused(`${o.url}/mcp does not answer the key in KEELZEN_TOKEN (${was['MCP for agents'].why}), so an upgrade could not be checked.`);
  for (const { version: v, lines } of changesBetween(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'), last.version, version)) o.say(`\nNew in ${v} (all of it in CHANGELOG.md):\n${list(lines)}`);
  const oldest = await oldestOfSource();
  o.say(compare(last.version, oldest) < 0 ? `\nAttention: ${version} changes the database so that ${last.version} cannot use it any more. There is no way back after this upgrade; make a backup first (docs/workers.md).\n`
    : `\nThe way back to ${last.version} stays open.${knowsPeople(last.version) || !knowsPeople(version) ? '' : ` Nobody can sign in with email and password there, so keep a key with the right admin.`} docs/upgrade.md says what ${last.version} leaves out of the new things.\n`);

  buildForWorkers({ reuse: true });
  const bindings = bindingsOf(o.name) ?? [];
  const config = await settingsFile({ email: o.email ?? bindings.some((b) => b.type === 'send_email' && b.name === 'EMAIL'), images: o.images ?? bindings.some((b) => b.type === 'images'), keep: bindings }, o.name);
  if (o.dryRun) {
    wrangler(['versions', 'upload', '--config', config, '--name', o.name, '--keep-vars', '--dry-run']);
    o.say(`\nThe dry run is fine; nothing was uploaded. Without --dry-run "${o.name}" goes from ${last.version} to ${version}.\n`);
    return 0;
  }
  const message = note(version, last.version, last.id);
  let id;
  try { id = upload(o.name, config, version, message); } catch (e) { throw new Refused(`Cloudflare did not take the upload: ${e.message}`); }
  const code = await swap(o, { id, version, oldest, message }, last, was);
  if (code === 0) o.say(`\n"${o.name}" runs Keelzen ${version} now. Home page, admin, MCP and ${was['page with a form'].at ? `the form on ${was['page with a form'].at}` : 'published pages'} work.\nTo go back: npm run deploy:workers -- --name ${o.name} --rollback\n`);
  return code;
}

/** Undo the last upgrade. The database stays as it is, with everything that came in since. */
export async function goBack(given) {
  const o = { say: console.log, wait: 180, ...given };
  const last = await start(o);
  const before = lastUpgrade(o.name, last.id, last.version);
  if (!before) throw new Refused(`the last versions of "${o.name}" on Cloudflare hold no upgrade to ${last.version} by this command. See them with "npx wrangler versions list --name ${o.name}" and put one up with "npx wrangler rollback <version id> --name ${o.name}".`);
  if (compare(before.from, last.oldest) < 0) throw new Refused(`there is no way back to ${before.from}: ${last.version} changed the database, and no version before ${last.oldest} can use it.`);
  if (!knowsPeople(before.from) && last.adminToken === false) throw new Refused(`nobody could open the admin of ${before.from}, which knows no sign-in with email and password. Make a key with the right admin first, in the admin under Assistants & keys (1.0.3: Agents & tokens), and keep it.`);
  if (o.dryRun) { o.say(`Without --dry-run it goes back to ${before.from}. Nothing was changed.\n`); return 0; }
  const code = await swap(o, { id: before.id, version: before.from, oldest: '0.0.0', message: `Keelzen ${before.from} again after ${last.version}` }, last, await look(o.url, o.token));
  if (code === 0) o.say(`\n"${o.name}" runs Keelzen ${before.from} again. Content, requests and keys are those of now; what only ${last.version} can do does not work until the next upgrade.\n`);
  return code;
}
