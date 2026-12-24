#!/usr/bin/env node
// keelzen CLI: serve, init, token, cmd, export, sites. The CLI acts as the local operator (admin scope) on the data dir.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { reachedAt, startServer } from './node.js';
import { DataDirError } from '../adapters/node/data-dir.js';
import { createNodePlatform } from '../adapters/node/platform.js';
import { execute, listCommands } from '../commands/index.js';
import { createSite } from '../commands/site.js';
import { analyticsOf } from '../core/csp.js';
import { exportSite } from '../export/static.js';
import { SCOPES, type Actor, type Scope } from '../core/instance.js';
import { VERSION } from '../core/platform.js';
import '../adapters/node/deploy-cloudflare.js';

const env = process.env;
const dataDir = () => path.resolve(env.KEELZEN_DATA ?? './.data');
const imagesMode = () => (env.KEELZEN_IMAGES === 'none' ? 'none' : 'sharp') as 'sharp' | 'none';
const CLI_ACTOR: Actor = { id: 'cli', name: 'cli', scopes: ['admin'], site: null, via: 'cli' };

const HELP = `Keelzen ${VERSION} — agents build and run websites through MCP.

Usage:
  keelzen serve [--port 8080] [--host 127.0.0.1]
  keelzen init --site <slug> --name <name> [--domain <host>] [--locales en,vi] [--preset luxe]
  keelzen token create --name <name> --scopes <read,content,design,publish,admin> [--site <slug>]
  keelzen cmd <command> [<json input>] [--site <slug>]
  keelzen export --site <slug> --out <dir> [--origin https://example.com]
  keelzen deploy cloudflare --site <slug> [--account <id>] [--worker-name <name>] [--domain <host>]... [--dry-run] [--out <dir>]
  keelzen deploy cloudflare --site <slug> --rollback <version-id>
  keelzen deploy cloudflare --site <slug> --preflight [--account <id>] [--worker-name <name>] [--domain <host>]...
  keelzen leads pull --site <slug> --from cloudflare
  keelzen sites
  keelzen commands
  keelzen help

In the folder of Keelzen write "npm run keelzen -- <command>" instead of "keelzen <command>".

Environment:
  KEELZEN_DATA            data directory (default ./.data; /data in Docker)
  PORT                    HTTP port for serve (default 8080)
  HOST                    address serve listens on (default: every address of the machine)
  KEELZEN_IMAGES          sharp (default) | none — image variants on/off
  KEELZEN_DEFAULT_SITE    site served for unknown hosts (default: the only site)
  KEELZEN_SETUP_KEY       key of the first-run setup page (default: serve makes one, keeps it in the data directory and prints it)
  KEELZEN_TRUST_PROXY     comma-separated proxy IPs allowed to set X-Forwarded-For ("*" = any)
  KEELZEN_ANALYTICS       none (default) | cloudflare — public pages allow the counter that Cloudflare Web Analytics adds
  KEELZEN_ALLOW_PRIVATE_FETCH  1: media imports and webhooks may reach private addresses (default: refused)
  CLOUDFLARE_API_TOKEN    deploy cloudflare / leads pull (never stored by Keelzen)
  CLOUDFLARE_ACCOUNT_ID   Cloudflare account for deploy cloudflare / leads pull
`;

async function platformOnly() {
  return createNodePlatform({ dataDir: dataDir(), images: imagesMode(), quiet: true, allowPrivateFetch: env.KEELZEN_ALLOW_PRIVATE_FETCH === '1' });
}

function out(v: unknown) {
  process.stdout.write(JSON.stringify(v, null, 2) + '\n');
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const { values, positionals } = parseArgs({
    args: rest, allowPositionals: true, strict: false,
    options: {
      port: { type: 'string' }, host: { type: 'string' }, site: { type: 'string' }, name: { type: 'string' }, domain: { type: 'string' },
      locales: { type: 'string' }, preset: { type: 'string' }, scopes: { type: 'string' }, out: { type: 'string' }, origin: { type: 'string' }, from: { type: 'string' },
    },
  });
  const v = values as Record<string, string | undefined>;
  switch (cmd) {
    case 'serve': {
      const port = Number(v.port ?? env.PORT ?? 8080);
      const { close, platform } = await startServer({
        port, host: v.host ?? env.HOST, dataDir: dataDir(), images: imagesMode(), defaultSite: env.KEELZEN_DEFAULT_SITE, setupKey: env.KEELZEN_SETUP_KEY,
        analytics: analyticsOf(env.KEELZEN_ANALYTICS, 'none'), trustProxy: env.KEELZEN_TRUST_PROXY?.split(',').map((s) => s.trim()).filter(Boolean), allowPrivateFetch: env.KEELZEN_ALLOW_PRIVATE_FETCH === '1',
      }).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'EADDRINUSE') throw e;
        process.stderr.write(`Port ${port} is already in use. Choose another one, for example: npm start -- --port ${port + 1} (or set the environment variable PORT).\n`);
        process.exit(1);
      });
      console.log(JSON.stringify({ level: 'info', message: `Keelzen ${VERSION} listening`, port, data: dataDir() }));
      if (!platform.ports.images.canTransform) console.log(`Image sizes are off, because ${imagesMode() === 'none' ? 'KEELZEN_IMAGES is "none"' : 'the package sharp is not installed or does not run on this machine'}. Every picture is shown in the size it was uploaded in.`);
      const base = reachedAt(v.host ?? env.HOST, port);
      console.log(platform.setupOpen
        ? `\nKeelzen is ready. Create your site here (the address holds the setup key, so keep it to yourself):\n  ${base}/_kz/setup?key=${encodeURIComponent(platform.opts.setupKey!)}\n`
        : `\nKeelzen runs on ${base}/ (admin: ${base}/admin/, MCP: ${base}/mcp)\n`);
      const stop = () => void close().then(() => process.exit(0));
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      return -1; // keep running
    }
    case 'init': {
      if (!v.site || !v.name) { process.stderr.write('init needs --site <slug> --name <name>\n'); return 2; }
      const { platform } = await platformOnly();
      const site = createSite(platform, 'cli', { slug: v.site, name: v.name, domains: v.domain ? [v.domain] : [], locales: v.locales?.split(',').map((s) => s.trim()), preset: v.preset });
      const { token, rec } = platform.instance.createToken('admin', ['admin'], null);
      out({ site: site.slug, domains: v.domain ? [v.domain] : [], adminToken: token, tokenId: rec.id, note: 'Store the admin token now; it is not shown again. Visitors see the site from its first publish on.' });
      platform.closeAll();
      return 0;
    }
    case 'token': {
      if (positionals[0] !== 'create' || !v.name || !v.scopes) { process.stderr.write('token create --name <name> --scopes <list> [--site <slug>]\n'); return 2; }
      const scopes = v.scopes.split(',').map((s) => s.trim()) as Scope[];
      if (scopes.some((s) => !SCOPES.includes(s))) { process.stderr.write(`scopes must be among: ${SCOPES.join(', ')}\n`); return 2; }
      const { platform } = await platformOnly();
      const { token, rec } = platform.instance.createToken(v.name, scopes, v.site ?? null);
      out({ token, ...rec });
      return 0;
    }
    case 'cmd': {
      const name = positionals[0];
      if (!name) { process.stderr.write('cmd <command> [json] [--site <slug>]\n'); return 2; }
      let input: unknown = {};
      if (positionals[1]) {
        const raw = positionals[1] === '-' ? fs.readFileSync(0, 'utf8') : positionals[1].startsWith('@') ? fs.readFileSync(positionals[1].slice(1), 'utf8') : positionals[1];
        input = JSON.parse(raw);
      }
      const { platform } = await platformOnly();
      const res = await execute({ platform, actor: CLI_ACTOR, siteSlug: v.site ?? platform.siteForHost(undefined), origin: v.origin }, name, input);
      out(res);
      platform.closeAll();
      return res.ok ? 0 : 1;
    }
    case 'export': {
      if (!v.site || !v.out) { process.stderr.write('export --site <slug> --out <dir>\n'); return 2; }
      const { platform } = await platformOnly();
      const dir = path.resolve(v.out);
      if (fs.existsSync(dir) && fs.readdirSync(dir).length && !fs.existsSync(path.join(dir, '.keelzen-export'))) {
        process.stderr.write(`${dir} is not empty and is not a previous Keelzen export; refusing to overwrite.\n`);
        return 2;
      }
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      const res = await exportSite(platform, v.site, async (p, body) => {
        const f = path.join(dir, ...p.split('/'));
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, body);
      }, { origin: v.origin });
      fs.writeFileSync(path.join(dir, '.keelzen-export'), `snapshot ${res.snapshot}\n`);
      out({ out: dir, snapshot: res.snapshot, routes: res.routes, files: res.files.length, bytes: res.files.reduce((n, f) => n + f.bytes, 0), origin: res.origin, ...(res.warnings.length ? { warnings: res.warnings } : {}) });
      platform.closeAll();
      return 0;
    }
    case 'deploy': {
      const { values: d } = parseArgs({
        args: rest.slice(1), allowPositionals: true, strict: true,
        options: {
          site: { type: 'string' }, account: { type: 'string' }, 'worker-name': { type: 'string' }, domain: { type: 'string', multiple: true },
          'dry-run': { type: 'boolean' }, out: { type: 'string' }, rollback: { type: 'string' }, preflight: { type: 'boolean' }, 'skip-wrangler-check': { type: 'boolean' },
        },
      });
      if (rest[0] !== 'cloudflare' || !d.site) { process.stderr.write('deploy cloudflare --site <slug> [--account <id>] [--worker-name <name>] [--domain <host>]... [--dry-run | --preflight] | --rollback <version>\n'); return 2; }
      const { platform } = await platformOnly();
      const ctx = { platform, actor: CLI_ACTOR, siteSlug: d.site };
      // --account / --worker-name / --domain override the saved settings for this run (publish and preflight alike).
      const target = { ...(d.account ? { accountId: d.account } : {}), ...(d['worker-name'] ? { workerName: d['worker-name'] } : {}), ...(d.domain?.length ? { domains: d.domain } : {}) };
      const res = d.rollback ? await execute(ctx, 'deploy.cloudflare.rollback', { version: d.rollback })
        : d.preflight ? await execute(ctx, 'deploy.cloudflare.preflight', target)
        : await execute(ctx, 'deploy.cloudflare.publish', {
          dryRun: !!d['dry-run'], ...target, ...(d.out ? { outDir: path.resolve(d.out) } : {}), skipWranglerCheck: !!d['skip-wrangler-check'],
        });
      out(res);
      platform.closeAll();
      return res.ok && !(d.preflight && !(res.data as { ok: boolean }).ok) ? 0 : 1;
    }
    case 'leads': {
      if (positionals[0] !== 'pull' || !v.site || (v.from ?? 'cloudflare') !== 'cloudflare') { process.stderr.write('leads pull --site <slug> --from cloudflare\n'); return 2; }
      const { platform } = await platformOnly();
      const res = await execute({ platform, actor: CLI_ACTOR, siteSlug: v.site }, 'leads.pull', { from: 'cloudflare' });
      out(res);
      platform.closeAll();
      return res.ok ? 0 : 1;
    }
    case 'sites': {
      const { platform } = await platformOnly();
      out(platform.instance.sites());
      return 0;
    }
    case 'commands':
      for (const c of listCommands()) process.stdout.write(`${c.name.padEnd(22)} ${c.scope.padEnd(8)} ${c.title}\n`);
      return 0;
    case undefined: case 'help': case '--help': case '-h':
      process.stdout.write(HELP);
      return 0;
    case '--version': case 'version':
      process.stdout.write(VERSION + '\n');
      return 0;
    default:
      process.stderr.write(`Unknown command "${cmd}".\n\n${HELP}`);
      return 2;
  }
}

main(process.argv.slice(2)).then((code) => {
  if (code >= 0) process.exit(code);
}).catch((e) => {
  process.stderr.write(`${e instanceof DataDirError ? e.message : (e as Error)?.stack ?? e}\n`);
  process.exit(1);
});
