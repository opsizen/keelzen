// Node deployer for Cloudflare Workers: export the published snapshot to a temp dir, bundle the forms Worker, write
// wrangler.jsonc, ensure the D1 database (REST API) and run the official wrangler CLI to deploy (assets upload first; the
// new version is activated only after the upload completes). Credentials come only from env CLOUDFLARE_API_TOKEN and
// CLOUDFLARE_ACCOUNT_ID; they are passed to wrangler through its environment and never written to disk or logs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { RedirectsLeft } from '../../export/redirects.js';
import { exportSite, type PicturesLeft } from '../../export/static.js';
import { mappedDomains, trustedOrigin, withoutRemoved } from '../../core/origin.js';
import { emptyFor } from './copy-folder.js';
import { loadPublished } from '../../core/publish.js';
import { fail, KzError } from '../../core/errors.js';
import type { RunCtx } from '../../commands/registry.js';
import { registerCloudflareDeployer, type CfPreflightOptions, type CfPublishOptions, type CloudflareDeployer } from '../../commands/deploy.js';
import { CloudflareApi, type CfCreds } from '../../deploy/cloudflare/api.js';
import { PENDING_D1_ID, d1NameOf, notifyFor, prerequisites, readCfConfig, senderOf, workerNameOf, wranglerConfig, wranglerJsonc, writeCfConfig, type CfConfig } from '../../deploy/cloudflare/config.js';
import { D1_SCHEMA, FORMS_GLOBAL, PRIVATE_ASSETS, type FormsFile } from '../../deploy/cloudflare/shared.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
/**
 * Largest Worker bundle we accept, so that no heavy library slips in. Nine languages make it about 100 KB, a third of that compressed;
 * the free plan of Cloudflare takes megabytes, and the texts are read while the Worker starts, not in the 10 ms of a request.
 */
export const MAX_BUNDLE_BYTES = 256 * 1024;

// ---------------------------------------------------------------- worker bundle

/** The forms Worker as one ES module: prebuilt by `npm run build` (dist), else bundled now with esbuild (dev). */
export async function workerBundle(): Promise<string> {
  const prebuilt = path.join(here, '..', '..', 'deploy', 'cloudflare', 'worker.bundle.js');
  if (here.split(path.sep).includes('dist') && fs.existsSync(prebuilt)) return fs.readFileSync(prebuilt, 'utf8');
  const entry = ['worker.ts', 'worker.js'].map((f) => path.join(here, '..', '..', 'deploy', 'cloudflare', f)).find((f) => fs.existsSync(f));
  if (!entry) fail('worker_missing', 'The Cloudflare Worker source is missing from this install.', 'Reinstall Keelzen or run from a source checkout.');
  let esbuild: typeof import('esbuild');
  try {
    esbuild = await import('esbuild');
  } catch {
    return fail('esbuild_missing', 'esbuild is needed to bundle the Worker in a source checkout.', 'Run `npm install` (esbuild is a dev dependency) or use a built install (`npm run build`).');
  }
  return bundleWith(esbuild, entry!);
}

export async function bundleWith(esbuild: typeof import('esbuild'), entry: string): Promise<string> {
  const r = await esbuild.build({
    entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', minify: true, write: false,
    external: ['cloudflare:*'], conditions: ['workerd', 'worker', 'browser'], mainFields: ['module', 'main'], legalComments: 'none', logLevel: 'silent', charset: 'utf8',
  });
  return r.outputFiles[0]!.text;
}

// ---------------------------------------------------------------- wrangler

function wranglerBin(): { cmd: string; pre: string[]; shell: boolean } {
  try {
    const pkgPath = require.resolve('wrangler/package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { bin?: string | Record<string, string> };
    const rel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.wrangler ?? 'bin/wrangler.js';
    return { cmd: process.execPath, pre: [path.join(path.dirname(pkgPath), rel)], shell: false };
  } catch {
    return { cmd: process.platform === 'win32' ? 'npx.cmd' : 'npx', pre: ['--yes', 'wrangler@4'], shell: process.platform === 'win32' };
  }
}

export interface WranglerRun { code: number; stdout: string; stderr: string }

/** Run wrangler non-interactively. Output is captured; secrets in env are redacted from what we return. */
export function runWrangler(args: string[], o: { cwd: string; env?: Record<string, string | undefined>; input?: string; echo?: boolean }): Promise<WranglerRun> {
  const bin = wranglerBin();
  const env: Record<string, string | undefined> = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1', FORCE_COLOR: '0', ...o.env };
  const secrets = [env.CLOUDFLARE_API_TOKEN].filter((s): s is string => !!s && s.length > 8);
  const redact = (s: string) => secrets.reduce((acc, sec) => acc.split(sec).join('***'), s);
  return new Promise((resolve, reject) => {
    const child = spawn(bin.cmd, [...bin.pre, ...args], { cwd: o.cwd, env, shell: bin.shell, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; if (o.echo) process.stderr.write(redact(String(d))); });
    child.stderr.on('data', (d) => { stderr += d; if (o.echo) process.stderr.write(redact(String(d))); });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stdout: redact(stdout), stderr: redact(stderr) }));
    child.stdin.end(o.input ?? '');
  });
}

const tail = (r: WranglerRun) => (r.stderr + '\n' + r.stdout).trim().split('\n').slice(-25).join('\n');

// ---------------------------------------------------------------- credentials

function creds(cfg: CfConfig, override?: string): CfCreds {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || override || cfg.accountId;
  if (!token) fail('cloudflare_credentials', 'CLOUDFLARE_API_TOKEN is not set.', 'Export CLOUDFLARE_API_TOKEN in the environment of the Keelzen process (see docs/deploy-cloudflare.md for the permissions).');
  if (!accountId) fail('cloudflare_credentials', 'No Cloudflare account id.', 'Set env CLOUDFLARE_ACCOUNT_ID, pass --account <id>, or deploy.cloudflare.set {accountId}.');
  return { token: token!, accountId: accountId! };
}

// ---------------------------------------------------------------- prepare (shared by dry run and deploy)

export interface Prepared {
  dir: string;
  configPath: string;
  config: Record<string, unknown>;
  cfg: CfConfig;
  /** Worker code without the embedded forms. */
  bundleBytes: number;
  /** Uploaded worker.js (code + forms). */
  workerBytes: number;
  files: number;
  bytes: number;
  snapshot: number;
  origin: string;
  exportHash: string;
  recipients: string[];
  prerequisites: string[];
  redirectsLeft: RedirectsLeft;
  picturesLeft: PicturesLeft;
}
/** What the copy does not have of the redirects and pictures of the site, for the answer. */
const leftOf = ({ redirectsLeft, picturesLeft }: Prepared) => ({ ...(redirectsLeft.length ? { redirectsLeft } : {}), ...(picturesLeft.length ? { picturesLeft } : {}) });

function applyOverrides(cfg: CfConfig, o: CfPreflightOptions): CfConfig {
  return { ...cfg, ...(o.accountId ? { accountId: o.accountId } : {}), ...(o.workerName ? { workerName: o.workerName } : {}), ...(o.domains?.length ? { domains: o.domains } : {}) };
}

export async function prepare(ctx: RunCtx, cfg: CfConfig, o: { outDir?: string; d1Id?: string; accountId?: string }): Promise<Prepared> {
  const dir = o.outDir ? path.resolve(o.outDir) : fs.mkdtempSync(path.join(os.tmpdir(), `keelzen-cf-${ctx.site.slug}-`));
  if (o.outDir && fs.existsSync(dir) && fs.readdirSync(dir).length && !fs.existsSync(path.join(dir, 'wrangler.jsonc')))
    fail('out_not_empty', `${dir} is not empty and is not a previous Keelzen Cloudflare build.`, 'Pass an empty or new directory.');
  const pub = path.join(dir, 'public');
  const write = (p: string, body: string | Uint8Array) => {
    const f = path.join(pub, ...p.split('/'));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, body);
  };
  // settings.primaryDomain wins (canonical links), also when only the copy has it by now; else the first deploy domain.
  const live = loadPublished(ctx.site)?.settings;
  const primary = cfg.domains.find((d) => d === live?.primaryDomain) ?? (live && withoutRemoved(ctx.platform, ctx.site.slug, live).primaryDomain);
  const origin = primary ? `https://${primary}` : cfg.domains[0] ? `https://${cfg.domains[0]}` : undefined;
  const res = await exportSite(ctx.platform, ctx.site.slug, async (p, b) => write(p, b), { origin, analytics: cfg.analytics, before: (files) => emptyFor(pub, files) });

  // Forms carry the effective recipients: embed them in the Worker module and keep them out of the public assets.
  const formsPath = path.join(pub, '_kz', 'forms.json');
  if (!fs.existsSync(formsPath)) fail('forms_missing', 'The export has no _kz/forms.json.', 'Update Keelzen; the static export writes it.');
  const file = JSON.parse(fs.readFileSync(formsPath, 'utf8')) as FormsFile;
  for (const p of PRIVATE_ASSETS) fs.rmSync(path.join(pub, ...p.split('/')), { force: true });
  const { notify, recipients } = notifyFor(file, cfg, trustedOrigin(cfg.domains.length ? cfg.domains : mappedDomains(ctx.platform, ctx.site.slug), { primaryDomain: primary }));

  const code = await workerBundle();
  const bundleBytes = Buffer.byteLength(code);
  if (bundleBytes > MAX_BUNDLE_BYTES) fail('bundle_too_large', `Worker bundle is ${bundleBytes} bytes.`, 'Keep heavy libraries out of src/deploy/cloudflare/worker.ts.');
  const bundle = `globalThis.${FORMS_GLOBAL} = ${JSON.stringify(file)};\n${code}`;
  if (Buffer.byteLength(bundle) > 1024 * 1024) fail('bundle_too_large', 'The forms make the Worker larger than 1 MB.', 'Remove unused forms or long option lists.');
  fs.writeFileSync(path.join(dir, 'worker.js'), bundle);
  fs.writeFileSync(path.join(pub, '.assetsignore'), PRIVATE_ASSETS.join('\n') + '\n');
  // For local runs: npx wrangler d1 execute DB --local --file schema.sql && npx wrangler dev
  fs.writeFileSync(path.join(dir, 'schema.sql'), D1_SCHEMA.join(';\n') + ';\n');

  const config = wranglerConfig({ slug: ctx.site.slug, cfg, accountId: o.accountId, d1Id: o.d1Id ?? cfg.d1?.id ?? PENDING_D1_ID, notify, recipients });
  const configPath = path.join(dir, 'wrangler.jsonc');
  fs.writeFileSync(configPath, wranglerJsonc(config));

  // Export hash: sorted paths + content hashes of what is uploaded (public/) plus the Worker.
  const h = crypto.createHash('sha256');
  const walk = (d: string, rel = ''): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name), `${rel}${e.name}/`) : [`${rel}${e.name}`]));
  const all = walk(pub).sort();
  let bytes = 0;
  for (const p of all) {
    const body = fs.readFileSync(path.join(pub, ...p.split('/')));
    bytes += body.length;
    h.update(p + '\0' + crypto.createHash('sha256').update(body).digest('hex') + '\n');
  }
  h.update('worker\0' + crypto.createHash('sha256').update(bundle).digest('hex'));
  return { dir, configPath, config, cfg, bundleBytes, workerBytes: Buffer.byteLength(bundle), files: all.length, bytes, snapshot: res.snapshot, origin: res.origin, exportHash: h.digest('hex'), recipients, prerequisites: [...prerequisites(ctx.site.slug, cfg, recipients), ...(cfg.email.provider === 'none' || cfg.email.to.length ? res.shop : res.warnings)], redirectsLeft: res.redirectsLeft, picturesLeft: res.picturesLeft };
}

// ---------------------------------------------------------------- deployer

function parseDeployOutput(dir: string, r: WranglerRun): { versionId?: string; urls: string[] } {
  const out = path.join(dir, 'wrangler-output.ndjson');
  let versionId: string | undefined;
  let urls: string[] = [];
  if (fs.existsSync(out)) {
    for (const line of fs.readFileSync(out, 'utf8').split('\n')) {
      try {
        const e = JSON.parse(line) as { type?: string; version_id?: string; targets?: string[] };
        if (e.type === 'deploy') { versionId = e.version_id ?? versionId; urls = e.targets ?? urls; }
      } catch { /* not json */ }
    }
  }
  versionId ??= /Current Version ID:\s*([0-9a-f-]+)/i.exec(r.stdout)?.[1];
  if (!urls.length) urls = [...r.stdout.matchAll(/^\s+(https:\/\/\S+|[a-z0-9.-]+\.[a-z]{2,} \(custom domain\))/gim)].map((m) => m[1]!);
  return { versionId, urls };
}

const cleanup = (p: Prepared, keep: boolean) => { if (!keep) fs.rmSync(p.dir, { recursive: true, force: true }); };

export const nodeCloudflareDeployer: CloudflareDeployer = {
  async publish(ctx, o) {
    if (o.outDir && ctx.actor.via !== 'cli') fail('forbidden', 'outDir is only available on the CLI.', 'Omit outDir.', 'outDir');
    const stored = readCfConfig(ctx.site);
    const cfg = applyOverrides(stored, o);
    if (o.dryRun) {
      const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || cfg.accountId;
      const p = await prepare(ctx, cfg, { outDir: o.outDir, accountId });
      let wranglerCheck: { ok: boolean; output?: string } | undefined;
      if (!o.skipWranglerCheck) {
        const r = await runWrangler(['deploy', '--dry-run', '--config', p.configPath, '--outdir', path.join(p.dir, '.dry-run')], { cwd: p.dir });
        wranglerCheck = { ok: r.code === 0, ...(r.code === 0 ? {} : { output: tail(r) }) };
      }
      return {
        dryRun: true, dir: p.dir, worker: p.config.name, domains: cfg.domains, snapshot: p.snapshot, origin: p.origin, files: p.files, bytes: p.bytes,
        bundleBytes: p.bundleBytes, workerBytes: p.workerBytes, exportHash: p.exportHash, unchanged: p.exportHash === stored.lastExportHash, recipients: p.recipients,
        prerequisites: p.prerequisites, ...leftOf(p), wranglerCheck, config: p.config,
      };
    }
    const c = creds(cfg, o.accountId);
    const api = new CloudflareApi(c);
    const d1Name = d1NameOf(ctx.site.slug, cfg);
    let d1Id = cfg.d1?.name === d1Name ? cfg.d1.id : undefined;
    if (!d1Id) d1Id = (await api.d1Find(d1Name))?.uuid ?? (await api.d1Create(d1Name)).uuid;
    for (const sql of D1_SCHEMA) await api.d1Query(d1Id, sql);
    const withD1: CfConfig = { ...cfg, d1: { name: d1Name, id: d1Id } };
    const p = await prepare(ctx, withD1, { outDir: o.outDir, d1Id, accountId: c.accountId });
    try {
      const r = await runWrangler(['deploy', '--config', p.configPath, '--message', `keelzen ${ctx.site.slug} snapshot ${p.snapshot}`.slice(0, 100)], {
        cwd: p.dir, env: { CLOUDFLARE_ACCOUNT_ID: c.accountId, WRANGLER_OUTPUT_FILE_PATH: path.join(p.dir, 'wrangler-output.ndjson') }, echo: ctx.actor.via === 'cli',
      });
      if (r.code !== 0) throw new KzError('deploy_failed', `wrangler deploy failed (exit ${r.code}). Nothing changed for visitors.`, 'Read the output, fix the cause (often token permissions or a DNS conflict for a custom domain) and deploy again. Run deploy.cloudflare.preflight.', undefined, { output: tail(r) });
      const { versionId, urls } = parseDeployOutput(p.dir, r);
      const saved = writeCfConfig(ctx.site, { ...withD1, accountId: c.accountId, lastVersion: versionId, lastDeployedAt: ctx.site.iso(), lastExportHash: p.exportHash, lastSnapshot: p.snapshot, lastUrls: urls });
      return { deployed: true, worker: workerNameOf(ctx.site.slug, saved), versionId: versionId ?? null, urls, snapshot: p.snapshot, files: p.files, bundleBytes: p.bundleBytes, exportHash: p.exportHash, d1: saved.d1, ...leftOf(p), rollback: versionId ? `keelzen deploy cloudflare --site ${ctx.site.slug} --rollback <previous version id>` : undefined };
    } finally {
      cleanup(p, !!o.outDir);
    }
  },

  async rollback(ctx, version, message) {
    const cfg = readCfConfig(ctx.site);
    const c = creds(cfg);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keelzen-cf-rb-'));
    try {
      const r = await runWrangler(['rollback', version, '--name', workerNameOf(ctx.site.slug, cfg), '--message', message ?? `keelzen rollback ${ctx.site.slug}`], { cwd: dir, env: { CLOUDFLARE_ACCOUNT_ID: c.accountId }, echo: ctx.actor.via === 'cli' });
      if (r.code !== 0) fail('rollback_failed', `wrangler rollback failed (exit ${r.code}).`, 'Check the version id with `npx wrangler versions list --name <worker>`.', 'version', { output: tail(r) });
      writeCfConfig(ctx.site, { ...cfg, lastVersion: version, lastDeployedAt: ctx.site.iso() });
      return { rolledBack: true, worker: workerNameOf(ctx.site.slug, cfg), versionId: version, note: 'D1 data is not rolled back; leads stay.' };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },

  async pullLeads(ctx) {
    const cfg = readCfConfig(ctx.site);
    if (!cfg.d1?.id) fail('not_deployed', 'This site has no Cloudflare D1 database yet.', 'Deploy first: keelzen deploy cloudflare --site <slug>.');
    const api = new CloudflareApi(creds(cfg));
    const cols = new Set(ctx.site.db.all<{ name: string }>('PRAGMA table_info(leads)').map((r) => r.name));
    const wanted = ['id', 'form_id', 'fields', 'locale', 'page', 'source', 'created_at', 'status', 'notified_at', 'notify_error'].filter((c) => cols.has(c));
    let cursor = cfg.pullCursor ?? 0;
    let pulled = 0;
    let inserted = 0;
    for (;;) {
      const rows = await api.d1Query<Record<string, string | number | null> & { _rowid: number }>(cfg.d1!.id!, `SELECT rowid AS _rowid, ${wanted.join(', ')} FROM leads WHERE rowid > CAST(?1 AS INTEGER) ORDER BY rowid LIMIT 500`, [cursor]);
      ctx.site.db.transaction(() => {
        for (const r of rows) inserted += ctx.site.db.run(`INSERT OR IGNORE INTO leads(${wanted.join(', ')}) VALUES(${wanted.map(() => '?').join(',')})`, ...wanted.map((c) => r[c] ?? null)).changes;
      });
      pulled += rows.length;
      if (rows.length) cursor = Number(rows[rows.length - 1]!._rowid);
      if (rows.length < 500) break;
    }
    writeCfConfig(ctx.site, { ...readCfConfig(ctx.site), pullCursor: cursor, lastPulledAt: ctx.site.iso() });
    return { pulled, inserted, cursor };
  },

  async preflight(ctx, o = {}) {
    const cfg = applyOverrides(readCfConfig(ctx.site), o);
    const target = { worker: workerNameOf(ctx.site.slug, cfg), domains: cfg.domains };
    const checks: { check: string; ok: boolean; detail?: string; fix?: string }[] = [];
    const add = (check: string, ok: boolean, detail?: string, fix?: string) => checks.push({ check, ok, ...(detail ? { detail } : {}), ...(ok || !fix ? {} : { fix }) });
    let c: CfCreds;
    try {
      c = creds(cfg, o.accountId);
    } catch (e) {
      add('credentials', false, (e as KzError).message, (e as KzError).fix);
      return { ok: false, ...target, checks };
    }
    const api = new CloudflareApi(c);
    const step = async (name: string, fn: () => Promise<unknown>, fix: string) => {
      try { await fn(); } catch (e) { add(name, false, (e as Error).message, fix); }
    };
    await step('token', async () => { const t = await api.verifyToken(); add('token', t.status === 'active', `status ${t.status}`, 'Create a new API token.'); }, 'Check CLOUDFLARE_API_TOKEN.');
    await step('account', async () => { const a = await api.account(); add('account', true, a.name); }, 'Check CLOUDFLARE_ACCOUNT_ID and that the token includes this account.');
    await step('d1', async () => { const d = await api.d1Find(d1NameOf(ctx.site.slug, cfg)); add('d1', true, d ? `exists (${d.uuid})` : 'missing; created on first deploy'); }, 'Grant the token D1 Edit.');
    const zones = new Map<string, { id: string; name: string; status: string } | null>();
    const zoneOf = async (h: string) => {
      if (!zones.has(h)) zones.set(h, await api.zoneFor(h));
      return zones.get(h)!;
    };
    for (const d of cfg.domains) {
      await step(`domain ${d}`, async () => {
        const z = await zoneOf(d);
        if (!z) return add(`domain ${d}`, false, 'no zone found in this account', `Add the zone of ${d} to the Cloudflare account (or grant the token Zone Read).`);
        add(`domain ${d}`, z.status === 'active', `zone ${z.name} (${z.status})`, 'Finish moving the name servers to Cloudflare.');
        const recs = await api.dnsRecords(z.id, d);
        const conflict = recs.filter((r) => r.type === 'CNAME' || r.type === 'A' || r.type === 'AAAA');
        add(`dns ${d}`, !conflict.some((r) => r.type === 'CNAME'), conflict.length ? conflict.map((r) => `${r.type} ${r.content}`).join(', ') : 'no records (custom domain will create one)',
          `Delete the CNAME record of ${d} before the first deploy; the Worker custom domain creates its own record.`);
      }, 'Grant the token Zone Read and DNS Read.');
    }
    if (cfg.email.provider === 'send_email') {
      const recipients = cfg.email.to;
      const from = senderOf(cfg);
      if (!from) add('email.from', false, 'not set', 'deploy.cloudflare.set {email:{from:"booking@<domain>"}} or add a custom domain.');
      else await step('email routing', async () => {
        const host = from.split('@')[1]!;
        const z = await zoneOf(host);
        if (!z) return add('email routing', false, `no zone for ${host}`, `The sender domain ${host} must be a zone in this account.`);
        const er = await api.emailRouting(z.id);
        add('email routing', !!er.enabled, `zone ${z.name}: ${er.enabled ? 'enabled' : 'disabled'}${er.status ? ` (${er.status})` : ''}`, `Enable Email Routing on ${z.name} (Dashboard > Email > Email Routing).`);
      }, 'Grant the token Email Routing Rules Read (zone) or check Email Routing in the dashboard.');
      if (!recipients.length) add('email.to', false, 'no default recipients', 'deploy.cloudflare.set {email:{to:["owner@…"]}} (must be a verified destination address).');
      else await step('email destinations', async () => {
        const dest = await api.emailDestinations();
        for (const r of recipients) {
          const hit = dest.find((d) => d.email.toLowerCase() === r.toLowerCase());
          add(`destination ${r}`, !!hit?.verified, hit ? (hit.verified ? `verified ${hit.verified}` : 'pending verification') : 'not added', `Add and verify ${r} under Email Routing > Destination addresses (Cloudflare sends a confirmation email).`);
        }
      }, 'Grant the token Email Routing Addresses Read.');
    }
    return { ok: checks.every((x) => x.ok), ...target, checks };
  },
};

registerCloudflareDeployer(nodeCloudflareDeployer);
