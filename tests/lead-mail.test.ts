// Email about new requests: the provider "cloudflare", what the owner sees about it, and what a form promises.
import { afterEach, describe, expect, it } from 'vitest';
import { hostMail } from '../src/adapters/workers/email.js';
import type { EmailBinding } from '../src/adapters/workers/types.js';
import type { Actor } from '../src/core/instance.js';
import { makeEnv, type Env } from './helpers.js';

let env: Env;
afterEach(() => env?.close());

type Message = Parameters<EmailBinding['send']>[0];
/** An Email binding that takes messages, or refuses those that `refuse` gives a code for, as Cloudflare does: then nobody gets it. */
function binding(refuse: (m: Message) => string | undefined = () => undefined) {
  const sent: Message[] = [];
  const b: EmailBinding = { send: async (m) => {
    const code = refuse(m);
    if (code) throw Object.assign(new Error('refused'), { code });
    sent.push(m);
    return { messageId: 'x' };
  } };
  return { sent, mail: hostMail(b) };
}
const message = { from: 'Salon <website@example.com>', to: ['owner@example.com'], subject: 'New', text: 'Hi', html: '<p>Hi</p>' };
const FROM = 'Demo Salon <website@example.com>';

const clock = { now: new Date('2027-01-06T15:00:00Z') };
/** A site on Workers as far as mail goes, with a published contact form. */
async function site(mail?: ReturnType<typeof hostMail>) {
  clock.now = new Date('2027-01-06T15:00:00Z');
  env = await makeEnv({ now: () => clock.now });
  env.platform.ports.email = mail;
  await env.ok('forms.create', { preset: 'contact' });
  await env.ok('sections.create', { page: 'home', html: "<section class='kz-section'><div class='kz-container'><kz-form name='contact'></kz-form></div></section>" });
  await env.ok('publish', {});
}
const post = async (fields: Record<string, string> = {}) => {
  const r = await env.app.request('/_kz/lead', { method: 'POST', headers: { host: 'demo.test', accept: 'application/json' }, body: new URLSearchParams({ _form: 'contact', name: 'Ann Lee', phone: '+1 555 0100', email: 'ann@example.net', message: 'Is Saturday free?', ...fields }) });
  const { id } = (await r.json()) as any;
  await new Promise((done) => setTimeout(done, 30));
  return id as string;
};
const get = () => env.ok('notifications.get');
const lead = async (id: string) => (await env.ok('leads.get', { id })).notify;

describe('the Email binding of a Worker', () => {
  it('gets sender, recipients, subject, texts and reply address in the form Cloudflare takes', async () => {
    const { sent, mail } = binding();
    await mail.mailer.send({ ...message, replyTo: 'ann@example.net' });
    await mail.mailer.send({ ...message, from: 'website@example.com' });
    await mail.mailer.send({ ...message, from: '<website@example.com>' });
    expect(sent[0]).toEqual({ from: { email: 'website@example.com', name: 'Salon' }, to: ['owner@example.com'], subject: 'New', text: 'Hi', html: '<p>Hi</p>', replyTo: 'ann@example.net' });
    expect(sent.slice(1).map((m) => m.from)).toEqual(['website@example.com', 'website@example.com']);
  });

  it.each([
    ['E_RECIPIENT_PLAN_RESTRICTED', true, 'Verify email address'], ['E_RECIPIENT_NOT_ALLOWED', true, 'Destination Addresses'],
    ['E_SENDER_DOMAIN_NOT_AVAILABLE', true, 'Onboard Domain'], ['E_SENDER_DOMAIN_NOT_CONFIGURED', true, 'Onboard Domain'],
    ['E_RATE_LIMIT_EXCEEDED', true, 'again'], ['E_INTERNAL_SERVER_ERROR', true, 'again'], ['E_VALIDATION_ERROR', false, 'settings'],
  ])('says what to do about %s, and whether it is tried again', async (code, retryable, fix) => {
    const e = await binding(() => code).mail.mailer.send(message).then(() => undefined, (x: any) => x);
    expect(e).toMatchObject({ code: 'notify_failed', data: { retryable } });
    expect(e.message).toContain(code);
    expect(e.fix).toContain(fix);
  });

  it('an address that is not confirmed keeps nobody else from hearing', async () => {
    const { sent, mail } = binding((m) => (m.to.includes('new@example.com') ? 'E_RECIPIENT_PLAN_RESTRICTED' : undefined));
    const r = await mail.mailer.send({ ...message, to: ['owner@example.com', 'new@example.com', 'front@example.com'] });
    expect(sent.map((m) => m.to)).toEqual([['owner@example.com'], ['front@example.com']]);
    expect(r).toEqual({ missed: expect.stringContaining('new@example.com (E_RECIPIENT_PLAN_RESTRICTED') });
    await expect(binding(() => 'E_RECIPIENT_NOT_ALLOWED').mail.mailer.send({ ...message, to: ['a@example.com', 'b@example.com'] })).rejects.toMatchObject({ data: { retryable: true } });
  });
});

describe('notifications through Cloudflare', () => {
  it('are refused with the way out where they cannot work', async () => {
    await site();
    const set = async (more = {}) => (await env.run('notifications.set', { provider: 'cloudflare', from: FROM, ...more })).error;
    expect((await get()).cloudflare).toBeNull();
    expect(await set()).toMatchObject({ code: 'provider_unavailable', field: 'provider' });
    env.platform.ports.email = hostMail(undefined);
    expect((await get()).cloudflare).toEqual({ ready: false, todo: expect.stringContaining('--email') });
    expect(await set()).toMatchObject({ code: 'provider_not_ready', field: 'provider', fix: expect.stringContaining('--email') });
    env.platform.ports.email = binding().mail;
    expect(await set({ from: null })).toMatchObject({ code: 'from_required', field: 'from' });
    expect((await get()).state).toBe('off');
  });

  it('bring the answers of a form to the owner', async () => {
    const { sent, mail } = binding();
    await site(mail);
    expect(await env.ok('notifications.set', { provider: 'cloudflare', from: FROM, to: ['owner@example.com'] })).toMatchObject({ state: 'on', last: null, unheard: [], warnings: [] });
    const id = await post();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ from: { email: 'website@example.com', name: 'Demo Salon' }, to: ['owner@example.com'], subject: 'New message from Ann Lee — Demo Salon', replyTo: 'ann@example.net' });
    for (const text of ['Ann Lee', '+1 555 0100', 'Is Saturday free?']) expect(sent[0]!.text).toContain(text);
    expect((await lead(id)).status).toBe('sent');
    expect(await get()).toMatchObject({ state: 'on', last: { kind: 'lead', ok: true, to: ['owner@example.com'], error: null }, problem: null });
  });

  it('a failed one keeps the lead, is seen, and goes out by itself once the address is confirmed', async () => {
    let confirmed = false;
    const { sent, mail } = binding(() => (confirmed ? undefined : 'E_RECIPIENT_PLAN_RESTRICTED'));
    await site(mail);
    await env.ok('notifications.set', { provider: 'cloudflare', from: FROM, to: ['owner@example.com'] });
    const id = await post();
    expect(await lead(id)).toMatchObject({ status: 'pending', attempts: 1, error: expect.stringContaining('E_RECIPIENT_PLAN_RESTRICTED') });
    expect(await get()).toMatchObject({ state: 'failed', deliveries: { pending: 1 }, last: { kind: 'lead', ok: false, fix: expect.stringContaining('Verify email address') }, problem: { why: 'refused' } });
    confirmed = true;
    clock.now = new Date('2027-01-06T15:01:30Z');
    await env.platform.notifier.tick();
    expect(await lead(id)).toMatchObject({ status: 'sent', attempts: 2, error: null });
    expect(sent[0]!.text).toContain('Is Saturday free?');
    expect((await get()).state).toBe('on');
  });

  it('a Worker that lost the binding says so, and sends what waited when it is back', async () => {
    const { sent, mail } = binding();
    await site(mail);
    await env.ok('notifications.set', { provider: 'cloudflare', from: FROM, to: ['owner@example.com'] });
    env.platform.ports.email = hostMail(undefined);
    expect(await get()).toMatchObject({ state: 'failed', obstacle: expect.stringContaining('--email'), unheard: [{ form: 'contact', why: 'cannot_send' }], problem: { why: 'setup' } });
    const id = await post();
    expect((await lead(id)).status).toBe('pending');
    env.platform.ports.email = mail;
    clock.now = new Date('2027-01-06T15:01:30Z');
    await env.platform.notifier.tick();
    expect([(await lead(id)).status, sent.length]).toEqual(['sent', 1]);
  });

  it('name who was left out when only some got it', async () => {
    const { mail } = binding((m) => (m.to.includes('new@example.com') ? 'E_RECIPIENT_NOT_ALLOWED' : undefined));
    await site(mail);
    await env.ok('notifications.set', { provider: 'cloudflare', from: FROM, to: ['owner@example.com', 'new@example.com'] });
    expect((await env.ok('notifications.test')).missed).toContain('new@example.com');
    const id = await post();
    expect(await lead(id)).toMatchObject({ status: 'sent', error: expect.stringContaining('new@example.com') });
    expect(await get()).toMatchObject({ state: 'failed', last: { ok: false, error: expect.stringContaining('new@example.com') }, problem: { why: 'partly' } });
  });

  it('warn about automatic answers to visitors, which the free plan does not send', async () => {
    await site(binding().mail);
    const autoReply = { field: 'email', subject: 'Thank you', body: 'We got it.' };
    await env.ok('forms.update', { id: 'contact', patch: { notify: { to: ['owner@example.com'], autoReply } } });
    expect((await env.ok('notifications.set', { provider: 'cloudflare', from: FROM, to: ['owner@example.com'] })).warnings.join()).toContain('Workers Paid plan');
    expect((await env.ok('forms.update', { id: 'contact', patch: { submitLabel: 'Go' } })).warnings.join()).toContain('Workers Paid plan');
  });
});

describe('what the owner sees', () => {
  it('the last result is that of the test or lead sent last, without the secret, and not that of older settings', async () => {
    const SECRET = 'https://hooks.example.com/SECRET-TOKEN-1';
    await site();
    await env.ok('notifications.set', { provider: 'webhook', to: ['owner@example.com'], secret: SECRET });
    env.platform.notifier.fetchImpl = (async () => { throw new Error(`cannot reach ${SECRET}`); }) as unknown as typeof fetch;
    const publisher: Actor = { id: 'p', name: 'agent', scopes: ['publish'], site: 'demo', via: 'mcp' };
    expect((await env.run('notifications.test', {}, publisher)).ok).toBe(false);
    const failed = await get();
    expect(failed).toMatchObject({ state: 'failed', last: { kind: 'test', ok: false, to: ['owner@example.com'], at: '2027-01-06T15:00:00.000Z' } });
    expect(JSON.stringify(failed)).not.toContain('SECRET-TOKEN-1');
    env.platform.notifier.fetchImpl = (async () => new Response('ok')) as unknown as typeof fetch;
    await env.ok('notifications.test');
    expect(await get()).toMatchObject({ state: 'on', last: { kind: 'test', ok: true, error: null } });
    await env.ok('notifications.set', { to: ['front@example.com'] });
    expect(await get()).toMatchObject({ state: 'on', last: null });
  });

  it('somebody who cannot repair it reads what is wrong and who can, without an address or the words of the service', async () => {
    const SECRET = 'https://hooks.example.com/SECRET-TOKEN-1', owner: Actor = { id: 'o', name: 'Ann', scopes: ['publish'], site: 'demo', via: 'http' };
    await site();
    const problem = async () => ((await env.run('notifications.get', {}, owner)) as any).data.problem;
    expect(await problem()).toBeNull();
    await env.ok('notifications.set', { provider: 'webhook', to: ['owner@example.com'], secret: SECRET });
    expect(await problem()).toBeNull();
    const after = async (answer: () => Response) => {
      env.platform.notifier.fetchImpl = (async () => answer()) as unknown as typeof fetch;
      await env.run('notifications.test');
      return problem();
    };
    const known = [
      await after(() => new Response('unknown hook at hooks.example.com for owner@example.com', { status: 404 })),
      await after(() => new Response('busy', { status: 503 })),
      await after(() => { throw new Error('getaddrinfo ENOTFOUND hooks.example.com'); }),
    ];
    expect(known.map((p) => p.why)).toEqual(['refused', 'unreachable', 'unreachable']);
    for (const p of known) {
      expect(p.text).toMatch(/^[A-Z][^<>]+admin key[^<>]+\.$/);
      expect(p.text).not.toMatch(/example\.com|SECRET|HTTP|ENOTFOUND/);
    }
    expect(await after(() => new Response('ok'))).toBeNull();
    // A failure that a release before 1.0.4 stored has no reason yet.
    const s = env.platform.site('demo');
    s.setMeta('notify.last', JSON.stringify({ at: s.iso(), kind: 'lead', ok: false, to: [], error: 'x', fix: null }));
    expect(await problem()).toMatchObject({ why: 'unknown', text: expect.stringContaining('admin key') });
    expect((await get()).last).toEqual({ at: s.iso(), kind: 'lead', ok: false, to: [], error: 'x', fix: null });
  });

  it('every form on the site that nobody hears of is named with the reason', async () => {
    await site();
    const unheard = async () => (await get()).unheard;
    expect(await unheard()).toEqual([{ form: 'contact', why: 'off' }]);
    // Only a form that is placed counts, also one in a component and one that is only in the live version.
    await env.ok('forms.set', { id: 'spare', fields: [{ name: 'name', label: 'Name' }] });
    expect(await unheard()).toEqual([{ form: 'contact', why: 'off' }]);
    await env.ok('components.set', { name: 'ask', html: '<div><kz-form title="Ask us" name="spare"></kz-form></div>' });
    expect((await unheard()).map((u: any) => u.form).sort()).toEqual(['contact', 'spare']);
    const own = (await env.ok('forms.list')).forms.find((f: any) => f.id === 'contact').usedOn[0];
    await env.ok('sections.delete', { id: own });
    expect((await unheard()).map((u: any) => u.form).sort()).toEqual(['contact', 'spare']);

    await env.ok('notifications.set', { provider: 'log' });
    expect(new Set((await unheard()).map((u: any) => u.why))).toEqual(new Set(['log']));
    expect((await get()).state).toBe('off');
    await env.ok('notifications.set', { provider: 'webhook', secret: 'https://hooks.example.com/abcdefgh' });
    expect(new Set((await unheard()).map((u: any) => u.why))).toEqual(new Set(['no_recipients']));
    await env.ok('forms.update', { id: 'spare', patch: { notify: { to: ['front@example.com'] } } });
    expect(await unheard()).toEqual([{ form: 'contact', why: 'no_recipients' }]);
    await env.ok('notifications.set', { to: ['owner@example.com'] });
    expect(await unheard()).toEqual([]);
  });
});

describe('the answer of a form', () => {
  it('promises nothing that is not set up, unless the owner writes it', async () => {
    env = await makeEnv({ locales: ['en', 'vi'], now: () => clock.now });
    for (const preset of ['contact', 'booking']) {
      await env.ok('forms.create', { preset });
      for (const page of ['home', 'home-vi']) await env.ok('sections.create', { page, html: `<section class="kz-section"><div class="kz-container"><kz-form name="${preset}"></kz-form></div></section>` });
    }
    await env.ok('publish', {});
    const answers = async (at: string) => [...(await (await env.get(at)).text()).matchAll(/data-ok="([^"]*)"/g)].map((m) => m[1]);
    expect(await answers('/')).toEqual(Array(2).fill('Thank you. Your message has been sent.'));
    expect(await answers('/vi')).toEqual(Array(2).fill('Cảm ơn bạn. Tin nhắn của bạn đã được gửi.'));
    await env.ok('forms.update', { id: 'booking', patch: { success: 'We call you today.' } });
    await env.ok('publish', {});
    expect(await answers('/')).toEqual(['Thank you. Your message has been sent.', 'We call you today.']);
  });
});
