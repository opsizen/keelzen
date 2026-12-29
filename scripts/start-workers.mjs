// npm run start:workers — builds Keelzen for Cloudflare Workers and runs it in the local simulator (wrangler dev) on port
// 8787, with its data under .data/workers. Needs no Cloudflare account. PORT=<port> picks another port. With --email the Worker has the
// binding for email too: the simulator writes each message to the terminal and sends nothing. KEELZEN_PAYPAL_URL (npm run paypal:practice) is
// handed on to the Worker.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { buildForWorkers, quietWrangler } from './build-platform-worker.mjs';
import { configWithEmail, emailOption, wranglerBin } from './email-binding.mjs';
import { onThisComputer } from './paypal-practice.mjs';

const root = path.resolve(import.meta.dirname, '..');
const port = Number(process.env.PORT ?? 8787);
const base = `http://localhost:${port}`;
const email = emailOption(parseArgs({ strict: false, options: { email: { type: 'boolean' }, 'no-email': { type: 'boolean' } } }).values);
// The Worker refuses anything else too (src/core/paypal.ts), but only with its first request.
const paypal = process.env.KEELZEN_PAYPAL_URL?.trim();
if (paypal && !onThisComputer(paypal)) {
  console.error('start-workers: KEELZEN_PAYPAL_URL only takes the address of the practice PayPal on this computer. Set it to the address that "npm run paypal:practice" prints, like http://127.0.0.1:4010, or remove it.');
  process.exit(1);
}

// ---- setup key: the simulator reads secrets from .dev.vars ----
const varsFile = path.join(root, '.dev.vars');
if (!fs.existsSync(varsFile)) {
  fs.writeFileSync(varsFile, `# Secrets of the local Workers simulator (npm run start:workers). Never commit this file.\nKEELZEN_SETUP_KEY=${crypto.randomBytes(16).toString('hex')}\n`, { mode: 0o600 });
  console.log('start-workers: wrote a random setup key to .dev.vars');
}
const setupKey = /^\s*KEELZEN_SETUP_KEY\s*=\s*["']?([^"'\r\n]*)/m.exec(fs.readFileSync(varsFile, 'utf8'))?.[1]?.trim();

buildForWorkers();
const config = email ? await configWithEmail() : path.join(root, 'wrangler.jsonc');

// ---- run: no terminal input, no telemetry, no update check, so nothing is ever asked ----
// --ip localhost listens on 127.0.0.1 and ::1; without it only 127.0.0.1 answers, and "localhost" may mean ::1.
const child = spawn(process.execPath, [
  wranglerBin, 'dev', '--config', config, ...(email ? ['--env-file', varsFile] : []), '--local', '--ip', 'localhost', '--port', String(port),
  '--persist-to', path.join(root, '.data', 'workers'), '--show-interactive-dev-session=false',
  ...(paypal ? ['--var', `KEELZEN_PAYPAL_URL:${paypal}`] : []),
], {
  cwd: root, stdio: ['ignore', 'inherit', 'inherit'],
  env: { ...process.env, ...quietWrangler, CLOUDFLARE_CF_FETCH_ENABLED: 'false' },
});
let ended = false;
child.on('exit', (code) => { ended = true; process.exit(code ?? 0); });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));

for (let i = 0; i < 600 && !ended; i++) {
  await new Promise((r) => setTimeout(r, 200));
  try { if ((await fetch(base + '/healthz', { signal: AbortSignal.timeout(5000) })).ok) break; } catch { /* not up yet */ }
}
if (!ended) {
  const setup = await fetch(base + '/_kz/setup', { redirect: 'manual' });
  console.log(setup.status === 302 ? `\nKeelzen runs on ${base}/ (admin: ${base}/admin/, MCP: ${base}/mcp)\n`
    : setupKey ? `\nKeelzen is ready. Create your site here:\n  ${base}/_kz/setup?key=${encodeURIComponent(setupKey)}\n`
      : `\nKeelzen runs on ${base}/ but has no setup key: add a line KEELZEN_SETUP_KEY=<your key> to .dev.vars and start again.\n`);
}
