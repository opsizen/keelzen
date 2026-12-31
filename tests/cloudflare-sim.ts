// A stand-in for Cloudflare on this computer: the part of its API that wrangler uses for versions of a Worker, and the local Workers runtime
// that runs what was uploaded. The real wrangler talks to it, so npm run deploy:workers does all it does with an account.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { freePort } from './helpers.js';
import { convertV4MiniflareOptions, Miniflare, SETUP_KEY } from './workers-sim.js';

const ACCOUNT = '0'.repeat(32);
interface Binding { type: string; name: string; [k: string]: unknown }
interface Version { id: string; number: number; annotations: Record<string, string>; bindings: Binding[]; code: string; assets: string }
export interface Worker { name: string; url: string; versions: Version[]; deployments: string[]; bindings: () => Binding[]; mf?: any }

export async function cloudflareSim(dir: string) {
  const workers = new Map<string, Worker>();
  const uploads = new Map<string, Map<string, string>>(); // session: hash → path
  const requests: string[] = [];
  const live = (w: Worker) => w.versions.find((v) => v.id === w.deployments.at(-1))!;

  /** Give a version all visitors. */
  async function show(w: Worker, id: string) {
    w.deployments.push(id);
    await restart(w);
  }
  /** The runtime starts again with the program of the version that is live, on the database that is there. `vars`: settings that no version has. */
  async function restart(w: Worker, vars: Record<string, string> = {}) {
    await w.mf?.dispose();
    const v = live(w);
    const has = (type: string) => v.bindings.some((b) => b.type === type);
    w.mf = new Miniflare(convertV4MiniflareOptions({
      name: w.name, cf: false, port: Number(new URL(w.url).port), host: '127.0.0.1', compatibilityDate: '2026-06-01', compatibilityFlags: ['nodejs_compat'], resourcePersistencePath: path.join(dir, w.name, 'data'),
      modules: [{ type: 'ESModule', path: 'worker.js', contents: v.code }],
      bindings: { ...Object.fromEntries(v.bindings.filter((b) => ['plain_text', 'secret_text'].includes(b.type)).map((b) => [b.name, b.text])), ...vars },
      ...(has('images') ? { images: { binding: 'IMAGES' } } : {}),
      ...(has('send_email') ? { email: { send_email: [{ name: 'EMAIL' }] } } : {}),
      durableObjects: { KEELZEN: { className: 'KeelzenObject', useSQLite: true } },
      assets: { directory: v.assets, binding: 'ASSETS', run_worker_first: true, assetConfig: { html_handling: 'none', not_found_handling: 'none' }, routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true } },
    }));
    await w.mf.ready;
  }

  const add = (w: Worker, v: Omit<Version, 'id' | 'number'>) => {
    const made = { id: crypto.randomUUID(), number: w.versions.length + 1, ...v };
    w.versions.push(made);
    return made;
  };
  const body = async (req: http.IncomingMessage) => { const parts = []; for await (const c of req) parts.push(c as Buffer); return Buffer.concat(parts); };
  const form = async (req: http.IncomingMessage) => new Response(new Uint8Array(await body(req)), { headers: { 'content-type': req.headers['content-type']! } }).formData();
  const text = async (v: FormDataEntryValue | null) => (typeof v === 'string' ? v : v ? await v.text() : '');

  const server = http.createServer(async (req, res) => {
    const say = (status: number, o: object) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    const yes = (result: unknown, status = 200) => say(status, { success: true, errors: [], messages: [], result });
    const u = new URL(req.url!, 'http://localhost');
    const at = u.pathname.replace(`/client/v4/accounts/${ACCOUNT}/workers`, '');
    requests.push(`${req.method} ${at}`);
    const [, kind, name, what, id] = at.split('/');
    const w = workers.get(name ?? '');
    const show1 = (v: Version) => ({ id: v.id, number: v.number, annotations: v.annotations, metadata: { created_on: '2027-01-06T15:00:00Z', author_email: 'owner@example.com', source: 'wrangler' },
      resources: { bindings: v.bindings.map(({ text: _, ...b }) => b), script: { etag: 'x', handlers: ['fetch'], last_deployed_from: 'wrangler' }, script_runtime: { compatibility_date: '2026-06-01', compatibility_flags: [], usage_model: 'standard', limits: {} } } });
    try {
      if (at === '/assets/upload') {
        const session = uploads.get(req.headers.authorization!.slice(7))!;
        for (const [hash, file] of await form(req)) {
          const to = path.join(dir, 'uploads', req.headers.authorization!.slice(7), session.get(hash)!);
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.writeFileSync(to, Buffer.from(await text(file), 'base64'));
        }
        return yes({ jwt: req.headers.authorization!.slice(7) }, 201);
      }
      if (at === '/domains') return yes([...workers.values()].filter((x) => x.name === u.searchParams.get('service')).map((x) => ({ service: x.name, hostname: `${x.name}.test` })));
      if (kind === 'services' && w) return yes({ default_environment: { environment: 'production', script: { tag: 't', tags: [], migration_tag: 'v1', last_deployed_from: 'wrangler' } } });
      if (kind !== 'scripts' || !w) return say(404, { success: false, errors: [{ code: 10007, message: 'This Worker does not exist on your account.' }], messages: [], result: null });
      if (what === 'subdomain') return yes({ enabled: true, previews_enabled: false });
      if (what === 'script-settings') return yes({});
      if (what === 'secrets') return yes(live(w).bindings.filter((b) => b.type === 'secret_text').map((b) => ({ name: b.name, type: b.type })));
      if (what === 'assets-upload-session') {
        const { manifest } = JSON.parse(String(await body(req))) as { manifest: Record<string, { hash: string }> };
        const jwt = crypto.randomUUID();
        uploads.set(jwt, new Map(Object.entries(manifest).map(([file, { hash }]) => [hash, file])));
        return yes({ jwt, buckets: [[...uploads.get(jwt)!.keys()]] }, 201);
      }
      if (what === 'deployments' && req.method === 'POST') {
        await show(w, JSON.parse(String(await body(req))).versions[0].version_id);
        return yes({ id: crypto.randomUUID() });
      }
      if (what === 'deployments') return yes({ deployments: w.deployments.slice(-10).reverse().map((v, i) => ({ id: `d${i}`, source: 'wrangler', strategy: 'percentage', author_email: 'owner@example.com', created_on: '2027-01-06T15:00:00Z', annotations: {}, versions: [{ version_id: v, percentage: 100 }] })) });
      if (what === 'versions' && req.method === 'POST') {
        const f = await form(req);
        const meta = JSON.parse(await text(f.get('metadata'))) as { main_module: string; bindings: Binding[]; keep_bindings: string[]; annotations: Record<string, string>; assets: { jwt: string } };
        const last = w.versions.at(-1)!.bindings;
        const sent = meta.bindings.map((b) => (b.type === 'inherit' ? last.find((x) => x.name === b.name)! : b));
        const kept = last.filter((b) => meta.keep_bindings.includes(b.type) && !sent.some((x) => x.name === b.name));
        const v = add(w, { annotations: meta.annotations, bindings: [...sent, ...kept], code: await text(f.get(meta.main_module)), assets: path.join(dir, 'uploads', meta.assets.jwt) });
        return yes({ ...show1(v), startup_time_ms: 1, metadata: { has_preview: false } });
      }
      if (what === 'versions' && id) return yes(show1(w.versions.find((v) => v.id === id)!));
      if (what === 'versions') return yes({ items: w.versions.slice(-10).map(show1) });
      return say(404, { success: false, errors: [{ code: 7003, message: `No route ${req.method} ${at}` }], messages: [], result: null });
    } catch (e) {
      return say(500, { success: false, errors: [{ code: 1, message: String((e as Error).stack) }], messages: [], result: null });
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));

  return {
    requests,
    restart: (name: string, vars?: Record<string, string>) => restart(workers.get(name)!, vars),
    /** The environment for wrangler, without a Cloudflare account of this computer and without what npm keeps of its options. */
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLOUDFLARE_|KEELZEN_|npm_config_)/i.test(k))), WRANGLER_SEND_METRICS: 'false',
      CLOUDFLARE_API_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/client/v4`, CLOUDFLARE_API_TOKEN: 'not-a-token', CLOUDFLARE_ACCOUNT_ID: ACCOUNT } as Record<string, string>,
    /** A Worker that somebody deployed before, with a setup key as secret. */
    async worker(name: string, code: string, assets: string, more: Binding[] = []): Promise<Worker> {
      const w: Worker = { name, url: `http://127.0.0.1:${await freePort()}`, versions: [], deployments: [], bindings: () => live(w).bindings };
      workers.set(name, w);
      const bindings = [{ type: 'durable_object_namespace', name: 'KEELZEN' }, { type: 'assets', name: 'ASSETS' }, { type: 'secret_text', name: 'KEELZEN_SETUP_KEY', text: SETUP_KEY }, ...more];
      await show(w, add(w, { annotations: {}, bindings, code, assets }).id);
      return w;
    },
    async stop() {
      for (const w of workers.values()) await w.mf?.dispose();
      server.closeAllConnections();
      server.close();
    },
  };
}
