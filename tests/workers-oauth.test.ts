// Connecting an app by signing in, in the real Workers runtime (local simulator).
import { afterEach, describe, expect, it } from 'vitest';
import { setUp, simDir, startSim, type Sim } from './workers-sim.js';
import { CALLBACK, connectAndWork, DOCUMENT, DOCUMENT_URL, pkce } from './oauth-client.js';

let sim: Sim | undefined;
let clean = () => {};
afterEach(async () => { await sim?.stop(); clean(); sim = undefined; });

describe('signing in on Workers', () => {
  it('connects the official client by a metadata document and by registration, and ends the access', async () => {
    const asked: string[] = [];
    const d = simDir();
    clean = d.clean;
    const s = sim = await startSim(d.dir, { outbound: (req) => {
      asked.push(req.url);
      if (req.url === 'https://app.example.com/moved.json') return new Response(null, { status: 302, headers: { location: DOCUMENT_URL } });
      return Response.json(DOCUMENT);
    } });
    const admin = await setUp(s.url);
    const end = async () => {
      const { data } = await s.cmd(admin, 'auth.apps.list');
      expect(data.apps).toMatchObject([{ name: 'Example Assistant', scope: 'design', key: 'admin' }]);
      expect(await s.cmd(admin, 'auth.apps.revoke', { id: data.apps[0].id })).toMatchObject({ ok: true });
      expect((await s.cmd(admin, 'auth.apps.list')).data.apps).toEqual([]);
    };
    await connectAndWork({ url: s.url, documentUrl: DOCUMENT_URL, key: admin, end });
    expect(asked).toEqual([DOCUMENT_URL]);
    expect(await s.cmd(admin, 'pages.delete', { id: 'team' })).toMatchObject({ ok: true });
    await connectAndWork({ url: s.url, key: admin, end });
    expect(asked).toEqual([DOCUMENT_URL]);

    const journal = (await s.cmd(admin, 'journal.list', { command: 'pages.create' })).data.entries;
    expect(journal[0].actor).toMatch(/^Example Assistant \(admin\) \(app_[a-f0-9]+\)$/);
    expect(journal[0].via).toBe('mcp');

    // Neither a private address nor a redirect is followed.
    asked.length = 0;
    for (const id of ['https://10.0.0.5/client.json', 'https://localhost/client.json', 'https://app.example.com/moved.json']) {
      const q = new URLSearchParams({ client_id: id, redirect_uri: CALLBACK, response_type: 'code', code_challenge: pkce().challenge, code_challenge_method: 'S256' });
      const r = await fetch(`${s.url}/_kz/oauth/authorize?${q}`, { redirect: 'manual' });
      expect(r.status, id).toBe(400);
      expect(await r.text()).toContain('cannot be read');
    }
    expect(asked).toEqual(['https://app.example.com/moved.json']);
  });
});
