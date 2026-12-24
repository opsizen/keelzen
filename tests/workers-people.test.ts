// Signing in with email and password in the real Workers runtime (local simulator), with the real work of hashing.
import { afterEach, describe, expect, it } from 'vitest';
import { setUp, simDir, startSim, type Sim } from './workers-sim.js';
import { Browser, metaOf, PASSWORD, PHONE, sendTo } from './people-client.js';

let sim: Sim | undefined;
let clean = () => {};
afterEach(async () => { await sim?.stop(); clean(); sim = undefined; });

describe('signing in with email and password on Workers', () => {
  it('works from the link to the published price, survives a restart, and ends with the person', async () => {
    const d = simDir();
    clean = d.clean;
    let s = sim = await startSim(d.dir);
    const admin = await setUp(s.url);
    await s.cmd(admin, 'sections.create', { page: 'home', id: 'prices', html: '<section class="kz-section"><p>Manicure $45</p></section>' });
    await s.cmd(admin, 'publish', {});
    const { data } = await s.cmd(admin, 'people.invite', { name: 'Ann Miller', email: 'ann@example.com', role: 'publish', site: 'demo' });
    expect(data.link).toMatch(new RegExp(`^${s.url}/admin/#/invite/kzi_`));
    const first = new Browser(sendTo(s.url));
    expect(metaOf(await first.open(), 'kz-sign-in')).toBe('token');
    expect((await first.accept(data.link)).json).toMatchObject({ ok: true });
    expect((await first.accept(data.link)).status).toBe(410);

    const second = new Browser(sendTo(s.url), PHONE);
    const time = async (email: string, password: string) => { const t = performance.now(); const { status } = await second.signIn(email, password); return { status, ms: Math.round(performance.now() - t) }; };
    const times = [await time('nobody@example.com', PASSWORD), await time('ann@example.com', 'not this one at all'), await time('ann@example.com', PASSWORD)];
    expect(times.map((x) => x.status)).toEqual([401, 401, 200]);
    if (process.env.KEELZEN_TIMES) console.log('ms for a wrong email, a wrong password and a sign-in in the local Workers runtime:', times.map((x) => x.ms).join(', '));
    const { data: section } = await second.cmd('sections.get', { id: 'prices' });
    await second.cmd('sections.update', { id: 'prices', html: section.html.replace('$45', '$49') });
    expect((await second.cmd('publish', {})).ok).toBe(true);
    expect(await (await fetch(`${s.url}/`)).text()).toContain('$49');
    expect((await s.cmd(admin, 'journal.list', { command: 'publish' })).data.entries[0].actor).toBe(`Ann Miller (${data.person.id})`);

    await s.stop();
    s = sim = await startSim(d.dir);
    const later = new Browser(sendTo(s.url), PHONE);
    for (const [k, v] of second.jar) later.jar.set(k, v);
    expect(await later.open()).toContain('kz-session');
    expect((await later.cmd('auth.whoami')).data).toMatchObject({ name: 'Ann Miller', email: 'ann@example.com' });
    await s.cmd(admin, 'people.remove', { id: data.person.id });
    expect((await later.cmd('auth.whoami')).status).toBe(401);
    expect((await later.signIn('ann@example.com', PASSWORD)).status).toBe(401);
  });
});
