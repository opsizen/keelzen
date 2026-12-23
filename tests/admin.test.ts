import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv, type Env } from './helpers.js';

const enc = (s: string) => new TextEncoder().encode(s);

describe('admin UI serving', () => {
  let env: Env;
  beforeEach(async () => {
    env = await makeEnv();
    const files: Record<string, string> = {
      'index.html': '<!doctype html><title>Keelzen admin</title><script type="module" src="/admin/assets/index-abc.js"></script>',
      'assets/index-abc.js': 'console.log(1)',
      'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    };
    env.platform.ports.assets.admin = async (p: string) => (p in files ? enc(files[p]!) : null);
  });
  afterEach(() => env.close());

  it('serves index.html with a strict CSP and no-cache', async () => {
    const r = await env.get('/admin/');
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-cache');
    const csp = r.headers.get('content-security-policy')!;
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(await r.text()).toContain('Keelzen admin');
  });

  it('redirects /admin to /admin/ and serves hashed assets immutable', async () => {
    const a = await env.get('/admin');
    expect(a.status).toBe(301);
    expect(a.headers.get('location')).toBe('/admin/');
    const js = await env.get('/admin/assets/index-abc.js');
    expect(js.status).toBe(200);
    expect(js.headers.get('content-type')).toContain('text/javascript');
    expect(js.headers.get('cache-control')).toContain('immutable');
    expect((await env.get('/admin/favicon.svg')).headers.get('cache-control')).toBe('public, max-age=3600');
  });

  it('404s for missing or unsafe files', async () => {
    expect((await env.get('/admin/assets/nope.js')).status).toBe(404);
    expect((await env.get('/admin/assets/x.exe')).status).toBe(404);
    expect((await env.get('/admin/..%2Finstance.db')).status).toBe(404);
  });

  it('falls back to a placeholder when the admin is not built', async () => {
    env.platform.ports.assets.admin = async () => null;
    const r = await env.get('/admin/');
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('not built');
  });

  it('auth.whoami describes the token', async () => {
    const tok = env.token(['content']);
    const r = await env.app.request('/api/cmd/auth.whoami', { method: 'POST', headers: { host: 'demo.test', authorization: `Bearer ${tok}` } });
    const j = await r.json() as { ok: boolean; data: { name: string; scopes: string[]; site: string | null } };
    expect(j.ok).toBe(true);
    expect(j.data).toMatchObject({ name: 'agent', scopes: ['content'], site: 'demo' });
  });

  it('preview accepts ?site= for instance-wide tokens', async () => {
    const admin = env.platform.instance.createToken('root', ['admin'], null).token;
    const entry = await env.get(`/_kz/preview/?site=demo&token=${admin}`, 'other.test');
    expect(entry.status).toBe(303);
    expect(entry.headers.get('location')).toBe('/_kz/preview/?site=demo');
    const cookie = entry.headers.get('set-cookie')!.split(';')[0]!;
    const r = await env.get('/_kz/preview/?site=demo', 'other.test', { cookie });
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('Demo Salon');
    const bound = env.token(['read']);
    env.platform.instance.addSite('other', 'Other');
    const denied = await env.get(`/_kz/preview/?site=other&token=${bound}`, 'demo.test');
    expect(denied.status).toBe(401);
  });
});
