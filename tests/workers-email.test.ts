// The Email binding in npm run deploy:workers: only when asked for, kept by the next deploy, and never dropped without a word.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { run } from './helpers.js';
import { script, simDir } from './workers-sim.js';

const root = path.resolve(import.meta.dirname, '..');
const cleaners: (() => void)[] = [];
afterEach(() => { for (const c of cleaners.splice(0).reverse()) c(); });
/** The environment without a Cloudflare account of this computer, and without what npm keeps of its options. */
const clean = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLOUDFLARE_|npm_config_(email|dry_run))/i.test(k))), WRANGLER_SEND_METRICS: 'false' };

/** A stand-in for the API of Cloudflare: the Worker "my-site" with these bindings, or an answer for every request. */
async function cloudflare(bindings: object[], always?: { status: number; code: number; message: string }) {
  const server = http.createServer((req, res) => {
    const say = (status: number, body: object) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    const no = (status: number, code: number, message: string) => say(status, { success: false, errors: [{ code, message }], messages: [], result: null });
    const yes = (result: object) => say(200, { success: true, errors: [], messages: [], result });
    const at = new URL(req.url!, 'http://localhost').pathname;
    const version = { id: 'v1', number: 1, metadata: { created_on: '2027-01-06T15:00:00Z', author_email: 'owner@example.com', source: 'wrangler' }, annotations: {} };
    if (always) return no(always.status, always.code, always.message);
    if (at.endsWith('/scripts/my-site/deployments')) return yes({ deployments: [{ id: 'd1', source: 'wrangler', strategy: 'percentage', author_email: 'owner@example.com', created_on: '2027-01-06T15:00:00Z', annotations: {}, versions: [{ version_id: 'v1', percentage: 100 }] }] });
    if (at.endsWith('/scripts/my-site/versions/v1')) return yes({ ...version, resources: { bindings, script: { etag: 'x', handlers: ['fetch'], last_deployed_from: 'wrangler' }, script_runtime: { compatibility_date: '2026-06-01', compatibility_flags: [], usage_model: 'standard', limits: {} } } });
    return no(404, 10007, 'This Worker does not exist on your account.');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  cleaners.push(() => { server.closeAllConnections(); server.close(); });
  return { ...clean, CLOUDFLARE_API_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/client/v4`, CLOUDFLARE_API_TOKEN: 'not-a-token', CLOUDFLARE_ACCOUNT_ID: '0'.repeat(32) };
}
const EMAIL = { type: 'send_email', name: 'EMAIL' };

describe('npm run deploy:workers and the Email binding', () => {
  it('takes --email or --no-email, also from PowerShell, where npm keeps them for itself', async () => {
    const { emailOption } = await script('email-binding.mjs');
    expect(emailOption({}, {})).toBeUndefined();
    expect([emailOption({ email: true }, {}), emailOption({}, { npm_config_email: 'true' })]).toEqual([true, true]);
    expect([emailOption({ 'no-email': true }, {}), emailOption({}, { npm_config_email: '' })]).toEqual([false, false]);
    const both = await run(process.execPath, ['scripts/deploy-workers.mjs', '--name', 'my-site', '--email', '--no-email'], root, clean);
    expect([both.status, both.stdout]).toEqual([2, '']);
    expect(both.stderr).toContain('either --email or --no-email');
  });

  it('asks Cloudflare what the Worker has: a new one, one without and one with the binding', async () => {
    const has = async (name: string, env: Record<string, string | undefined>) => {
      const r = await run(process.execPath, ['--input-type=module', '-e', `import { hasEmail } from './scripts/email-binding.mjs'; console.log(hasEmail('${name}'));`], root, env);
      expect(r.status, r.stderr).toBe(0);
      return r.stdout.trim();
    };
    const env = await cloudflare([{ type: 'images', name: 'IMAGES' }, EMAIL]);
    expect(await has('my-site', env)).toBe('true');
    expect(await has('other-site', env)).toBe('false');
    expect(await has('my-site', await cloudflare([{ type: 'images', name: 'IMAGES' }]))).toBe('false');
  });

  it('deploys nothing when Cloudflare does not tell and neither option is given', async () => {
    const r = await run(process.execPath, ['scripts/deploy-workers.mjs', '--name', 'my-site'], root, await cloudflare([], { status: 403, code: 10000, message: 'Authentication error' }));
    expect([r.status, r.stdout]).toEqual([1, '']);
    for (const part of ['nothing was deployed', '--email when it sends email', 'wrangler login']) expect(r.stderr).toContain(part);
  });

  it('uploads the binding from a copy of the settings, and leaves the file of the project alone', async () => {
    const { configWithEmail } = await script('email-binding.mjs');
    const d = simDir();
    cleaners.push(d.clean);
    const dist = path.join(d.dir, 'dist', 'workers');
    fs.mkdirSync(dist, { recursive: true });
    fs.renameSync(path.join(d.dir, 'assets'), path.join(dist, 'assets'));
    fs.writeFileSync(path.join(dist, 'worker.js'), await (await script('build-platform-worker.mjs')).bundlePlatformWorker());
    const text = fs.readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8');
    const file = path.join(d.dir, 'wrangler.jsonc');
    fs.writeFileSync(file, text);
    const r = await run(process.execPath, [path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'deploy', '--config', await configWithEmail(file), '--name', 'my-site', '--dry-run'], d.dir, clean);
    expect(r.status, r.stderr).toBe(0);
    expect([...r.stdout.matchAll(/env\.(\w+)/g)].map((m) => m[1]).sort()).toEqual(['ASSETS', 'EMAIL', 'IMAGES', 'KEELZEN']);
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
  });

  it('says what a person still has to confirm in Cloudflare, in the words of docs/workers.md', async () => {
    const { EMAIL_STEPS } = await script('email-binding.mjs');
    const doc = fs.readFileSync(path.join(root, 'docs', 'workers.md'), 'utf8').replace(/\s+/g, ' ');
    for (const part of ['Email Sending', 'Onboard Domain', 'Destination Addresses', 'Verify email address']) {
      expect(EMAIL_STEPS).toContain(part);
      expect(doc).toContain(part);
    }
    expect(doc).toContain('## Email for every request');
  });
});
