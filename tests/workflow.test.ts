// The tests that the git host runs on every push: one job for each way to install that the README names, and how the smoke test that
// those jobs go through reports a broken installation. A working one is in workers.test.ts, workers-runtime.test.ts and package.test.ts.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getCommand } from '../src/commands/index.js';
import { publishedId } from '../src/core/publish.js';
import { startServer } from '../src/entry/node.js';
import { freePort, run } from './helpers.js';
import { ADMIN_HTML, script } from './workers-sim.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const file = '.github/workflows/test.yml';
const text = read(file);
const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
/** The text of every job by its id. */
const jobs = new Map(text.slice(text.indexOf('\njobs:\n') + 7).split(/^(?= {2}[\w-]+:$)/m).map((job) => [/^ {2}([\w-]+):/.exec(job)![1]!, job]));

const chrome: string | undefined = (await script('smoke.mjs')).findChrome();

describe('the test workflow', () => {
  it('has no mistake that actionlint finds, and runs for every branch, version tag and pull request', async () => {
    const { createLinter } = await import('actionlint');
    const lint = await createLinter();
    expect(lint(text, file)).toEqual([]);
    expect(lint(text.replace('runs-on: ubuntu-latest', 'needs: nothing'), file)).not.toEqual([]);
    expect(/^on:\n([\s\S]*?)\n\n/m.exec(text)![1]).toBe("  push:\n    branches: ['**']\n    tags: ['v*']\n  pull_request:");
  });

  it('runs every job on the commit of each tag that is released', () => {
    const tags = (from: string) => /^ {4}tags: (.+)$/m.exec(from)?.[1];
    expect(tags(text)).toBeDefined();
    expect(tags(text)).toBe(tags(read('.github/workflows/release.yml')));
    for (const [name, job] of jobs) {
      expect(job, name).not.toMatch(/^ {4}if:/m);
      // Without a ref the checkout takes the commit that was pushed.
      expect(job, name).toMatch(/^ {6}- uses: actions\/checkout@v\d+\n {6}- /m);
    }
  });

  it('has a job for each way to install, which does what the README says and then the smoke test', () => {
    expect([...jobs.keys()]).toEqual(['checks', 'admin', 'source', 'workers', 'package', 'docker']);
    const readme = read('README.md');
    const ways = {
      source: ['npm install', 'npm start'],
      workers: ['npm install', 'npm run start:workers'],
      package: ['npm install --omit=dev', 'npm start'],
      docker: ['npm run docker:build', 'docker run -d --name keelzen -p 8080:8080 -v keelzen-data:/data'],
    };
    for (const [job, commands] of Object.entries(ways)) {
      for (const c of commands) expect([job, c, readme.includes(c), jobs.get(job)!.includes(c)]).toEqual([job, c, true, true]);
      expect(jobs.get(job), job).toMatch(/npm run smoke -- http:\/\/localhost:\d+ --setup-key "\$KEELZEN_SETUP_KEY" --wait \d+/);
      // Without a browser the smoke test would not notice a broken screen of the admin.
      expect(jobs.get(job), job).toMatch(/^ {6}CHROME_PATH: \/usr\/bin\/google-chrome$/m);
    }
    expect(jobs.get('source')).toContain("node: ['23.4.0', '24', 'lts/*']");
    expect(jobs.get('workers')).toContain('npm run deploy:workers -- --name my-site --dry-run');
  });

  it('drives the admin in the Chrome of the machine, and its article editor in WebKit from the image of the installed playwright-core', async () => {
    const job = jobs.get('admin')!;
    const load = job.split(/^(?= {6}- )/m).find((step) => step.includes('docker pull'))!;
    const [, before, js, after] = /^ {10}image="(.*)\$\(node -p "(.+)"\)(.*)"$/m.exec(load)!;
    const image = `${before}${(await run(process.execPath, ['-p', js!], root)).stdout.trim()}${after}`;
    for (const lock of ['package-lock.json', 'admin/package-lock.json']) expect(image, lock).toBe(`mcr.microsoft.com/playwright:v${JSON.parse(read(lock)).packages['node_modules/playwright-core'].version}-noble`);
    expect(job).toContain('run: CHROME_PATH="$(command -v google-chrome)" npm run e2e:admin -- "$RUNNER_TEMP/screenshots"\n');
    expect(job).toMatch(/run: >-\n {10}docker run .*\n.* "\$PLAYWRIGHT_IMAGE"\n {10}npm run e2e:admin -- "\$RUNNER_TEMP\/screenshots\/webkit" webkit\n/);
  });

  it('tells a slow network apart from a test that hangs: what the browser needs loads in a step of its own, in three attempts, and not from a mirror of packages', () => {
    const load = jobs.get('admin')!.split(/^(?= {6}- )/m).find((step) => step.includes('docker pull'))!;
    const number = (re: RegExp, from: string) => Number(re.exec(from)![1]);
    const limit = 60 * number(/^ {8}timeout-minutes: (\d+)$/m, load);
    expect(load).toContain('for attempt in 1 2 3; do');
    expect(3 * (number(/ timeout (\d+) docker pull /, load) + number(/ sleep (\d+)$/m, load))).toBeLessThan(limit);
    expect(limit).toBeLessThanOrEqual(60 * number(/^ {4}timeout-minutes: (\d+)$/m, jobs.get('admin')!) / 2);
    expect(text).not.toMatch(/--with-deps|install-deps|\bapt(-get)?\b/);
  });

  it('needs no secret and no account, pins its actions, and ends every job with a look at git status', () => {
    expect(text).not.toMatch(/secrets\.|github\.token|CLOUDFLARE_|opsizen|continue-on-error/i);
    // Whoever waits for a server asks it: only the attempts to load a browser have a pause between them.
    expect([...text.matchAll(/^.*\bsleep\b.*$/gm)].map((m) => m[0])).toEqual([expect.stringMatching(/^ {12}sleep \d+$/)]);
    expect(/^permissions:\n([\s\S]*?)\n\n/m.exec(text)![1]).toBe('  contents: read');
    for (const [, action] of text.matchAll(/uses: (\S+)/g)) expect(action).toMatch(/^actions\/[\w-]+@v\d+$/);
    for (const [name, job] of jobs) {
      const last = job.split(/^(?= {6}- )/m).at(-1)!;
      expect(last.trimEnd(), name).toBe('      - name: The checkout is unchanged\n        run: |\n          git status --porcelain\n          test -z "$(git status --porcelain)"');
    }
  });

  it('runs only commands that exist, and so does the guide for contributors', () => {
    for (const from of [file, 'CONTRIBUTING.md']) {
      const names = [...read(from).matchAll(/npm run ([\w:]+)/g)].map((m) => m[1]!);
      expect(names, from).toEqual(expect.arrayContaining(['typecheck', 'test:admin', 'e2e:admin', 'smoke', 'start:workers', 'deploy:workers', 'package', 'docker:build']));
      for (const n of names) expect(Object.keys(pkg.scripts), from).toContain(n);
    }
  });

  it('can run the tests in a checkout where only npm install ran: they install the packages of the admin', () => {
    for (const name of ['pretest', 'pretest:admin']) expect(pkg.scripts[name], name).toContain('node scripts/build-admin.mjs --packages');
  });
});

describe('the smoke test on a broken installation', () => {
  const cleaners: (() => void)[] = [];
  afterEach(() => { for (const c of cleaners.splice(0)) c(); });

  it('names the step when the server did not start, and ends with an error', async () => {
    const url = `http://localhost:${await freePort()}`;
    const child = spawn(process.execPath, ['scripts/smoke.mjs', url, '--setup-key', 'key', '--wait', '1'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    expect(await new Promise((r) => child.once('close', r))).toBe(1);
    expect(out.trimEnd().split('\n')).toEqual([expect.stringMatching(/^FAIL wait for the server to start: http:\/\/localhost:\d+\/healthz was not up after 1 s.*ECONNREFUSED/)]);
  });

  it('waits for a server that is late, then stops at the first step that fails and shows the answer', async () => {
    let asked = 0;
    const server = http.createServer((req, res) => {
      if (req.url === '/healthz') res.writeHead(++asked < 3 ? 503 : 200).end('{}');
      else res.writeHead(500).end('<title>Error</title><p>The disk is full</p>');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    cleaners.push(() => { server.closeAllConnections(); server.close(); });
    const lines: string[] = [];
    const run = (await script('smoke.mjs')).runSmoke(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, { setupKey: 'key', wait: 30, log: (l: string) => lines.push(l) });
    await expect(run).rejects.toThrow('The disk is full');
    expect(asked).toBe(3);
    expect(lines).toEqual([expect.stringMatching(/^ok {3}wait for the server to start /), 'FAIL first-run setup: GET /_kz/setup answered 500: Error The disk is full']);
  });

  /** Goes through the smoke test on a new Node server, and resolves to the last line it printed. */
  async function lastLine(o: { chrome?: string } = {}): Promise<string> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keelzen-broken-'));
    const s = await startServer({ port: 0, host: '127.0.0.1', dataDir: dir, images: 'none', quiet: true, setupKey: 'key' });
    s.platform.ports.assets.admin = async (p) => (p === 'index.html' ? new TextEncoder().encode(ADMIN_HTML) : p === 'assets/index-test.js' ? new TextEncoder().encode('1') : null);
    const lines: string[] = [];
    try {
      const url = `http://127.0.0.1:${(s.server.address() as AddressInfo).port}`;
      await expect((await script('smoke.mjs')).runSmoke(url, { setupKey: 'key', ...o, log: (l: string) => lines.push(l) })).rejects.toThrow();
    } finally {
      vi.restoreAllMocks();
      await s.close();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may hold files briefly */ }
    }
    return lines.at(-1)!;
  }
  type Run = NonNullable<ReturnType<typeof getCommand>>['run'];
  /** Replaces what a command does; `real` is what it did. */
  const broken = (name: string, run: (real: Run, ...args: Parameters<Run>) => unknown) => {
    const cmd = getCommand(name)!;
    const real = cmd.run.bind(cmd);
    vi.spyOn(cmd, 'run').mockImplementation((ctx, input) => run(real, ctx, input));
  };

  it('names the step when no page can be added after the first publish', async () => {
    broken('pages.create', (real, ctx, input) => {
      if (publishedId(ctx.site) !== null) throw new Error('pages are closed');
      return real(ctx, input);
    });
    expect(await lastLine()).toMatch(/^FAIL add a page to the published site: pages_create: .*pages are closed/);
  });

  it('names the step when an edited article does not go live', async () => {
    broken('entries.update', () => ({}));
    expect(await lastLine()).toMatch(/^FAIL edit an article and publish it: GET \/blog\/first-article does not show "First article, written again\."/);
  });

  it('names the step when an article does not come back with a rollback', async () => {
    broken('rollback', () => ({}));
    expect(await lastLine()).toMatch(/^FAIL roll back the article: GET \/blog\/first-article does not show "First article of the smoke test\."/);
  });

  it('names the step when nobody can sign in to the admin', async () => {
    broken('auth.whoami', () => { throw new Error('who is that'); });
    expect(await lastLine()).toMatch(/^FAIL sign in to the admin by its requests, without a browser: \/api\/cmd\/auth\.whoami answered \d+: .*who is that/);
  });

  it('names the step when the admin cannot publish, although agents can', async () => {
    broken('publish', (real, ctx, input) => {
      if ((input as { review?: string }).review) throw new Error('not from this screen');
      return real(ctx, input);
    });
    expect(await lastLine()).toMatch(/^FAIL publish in the admin by its requests, without a browser: \/api\/cmd\/publish answered \d+: .*not from this screen/);
  });

  it('fails when the browser it was given does not start, instead of going on without one', async () => {
    expect(await lastLine({ chrome: path.join(root, 'no-such-browser') })).toMatch(/^FAIL sign in to the admin in a browser: .*no-such-browser/);
  });

  it.skipIf(!chrome)('names the step and what the screen shows when the sign-in of the admin does not appear in a browser', async () => {
    expect(await lastLine({ chrome })).toMatch(/^FAIL sign in to the admin in a browser: .*Timeout.* The admin shows: an empty answer/);
  });
});
