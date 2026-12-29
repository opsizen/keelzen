// The card "Email about new requests" on the screen Forms & leads.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '../src/lib/api';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import { LeadMail, type Notifications } from '../src/screens/LeadMail';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';

afterEach(cleanup);

const OFF: Notifications = {
  state: 'off', provider: 'none', from: null, to: [], fallback: 'salon@example.com', businessEmail: 'salon@example.com', secretSet: false, recipients: [], deliveries: { sent: 0, pending: 0, failed: 0 },
  last: null, obstacle: null, unheard: [{ form: 'contact', why: 'off' }], cloudflare: { ready: true, todo: null },
};
const ON: Notifications = {
  ...OFF, state: 'on', provider: 'cloudflare', from: 'Salon <website@example.com>', to: ['owner@example.com'], unheard: [], deliveries: { sent: 3, pending: 0, failed: 0 },
  last: { at: '2027-01-06T15:00:00Z', kind: 'lead', ok: true, to: ['owner@example.com'], error: null, fix: null },
};
const FAILED: Notifications = {
  ...ON, state: 'failed', problem: { why: 'refused', text: 'The email service said no.' }, deliveries: { sent: 3, pending: 1, failed: 0 },
  last: { at: '2027-01-06T15:00:00Z', kind: 'lead', ok: false, to: ['owner@example.com'], error: 'Cloudflare refused (E_RECIPIENT_NOT_ALLOWED)', fix: 'Confirm the address.' },
};

/** The card in a session of an admin or of a token that only edits; `calls`: the commands it ran. */
function open(data: Notifications, o: { admin?: boolean; answer?: (name: string) => unknown; domains?: string[]; products?: number } = {}) {
  const calls: { name: string; input: any }[] = [];
  const admin = o.admin ?? true;
  let reloads = 0;
  const site: SiteState = {
    slug: 'salon', info: { slug: 'salon', settings: { name: 'Salon', locales: ['en'], defaultLocale: 'en', currency: 'USD', timezone: 'UTC' }, domains: o.domains ?? ['www.example.com'], published: 1, products: o.products },
    error: undefined, reload: () => {}, renew: async () => {}, epoch: 0, locale: 'en', setLocale: () => {}, call: async (name: string, input?: any): Promise<any> => { calls.push({ name, input }); return o.answer?.(name) ?? {}; },
  };
  const commands = [{ name: 'notifications.test', title: '', scope: 'publish' as const, write: true }, { name: 'notifications.set', title: '', scope: 'admin' as const, write: true }];
  const session = makeSession({ id: 't', name: 'n', scopes: admin ? ['admin'] : ['content', 'publish'], site: 'salon' }, commands, () => {});
  render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><LeadMail data={data} reload={() => { reloads++; }} /></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
  return { calls, reloads: () => reloads };
}
const button = (name: string) => screen.queryByRole('button', { name });
const field = (name: RegExp) => screen.getByLabelText(name) as HTMLInputElement;
const write = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

describe('email about new requests', () => {
  it('off: warns that nobody is told of the forms on the site, and offers to set it up', () => {
    open({ ...OFF, unheard: [{ form: 'contact', why: 'off' }, { form: 'booking', why: 'off' }] });
    expect(screen.getByText(/Off/)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Nobody gets an email when somebody sends: contact and booking.');
    expect(button('Set up email')).toBeTruthy();
    expect(button('Send a test')).toBeNull();
  });

  it('off: does not count the emails of earlier days beside it', () => {
    open({ ...OFF, deliveries: { sent: 9, pending: 0, failed: 0 } });
    expect(screen.queryByText(/9 emails sent/)).toBe(null);
    cleanup();
    open({ ...ON, deliveries: { sent: 9, pending: 0, failed: 0 } });
    expect(screen.getByText(/9 emails sent/)).toBeTruthy();
  });

  it('off without a form on the site: says so and warns of nothing', () => {
    open({ ...OFF, unheard: [] });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/Nobody gets an email/)).toBeTruthy();
  });

  it('on: shows sender, who gets it and the last result', () => {
    open(ON);
    for (const text of ['On', 'Cloudflare', 'Salon <website@example.com>', 'owner@example.com', 'Email about a request sent']) expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('failed: shows the reason, what to do, and that the request is kept and sent again', () => {
    open(FAILED);
    expect(screen.getByText('Failed')).toBeTruthy();
    const alert = screen.getByRole('alert').textContent;
    for (const text of ['The email service did not accept the last email.', 'The request itself is safe', 'sent again automatically', 'Details for support']) expect(alert).toContain(text);
    expect(screen.getByText('Cloudflare refused (E_RECIPIENT_NOT_ALLOWED) Confirm the address.').closest('details')!.open).toBe(false);
  });

  it('says only once what to do when no email can go out', () => {
    open({ ...FAILED, problem: { why: 'setup', text: 'Email is not set up.' }, obstacle: 'Deploy with --email.', last: { ...FAILED.last!, fix: 'Deploy with --email.' } });
    expect(screen.getAllByText(/Deploy with --email\./)).toHaveLength(1);
  });

  it('sends a test, says who gets it and who does not, and reads the state again', async () => {
    const o = open(ON, { answer: () => ({ to: ['owner@example.com'] }) });
    fireEvent.click(button('Send a test')!);
    expect(await screen.findByText('Test sent to owner@example.com')).toBeTruthy();
    expect(o.calls.map((c) => c.name)).toEqual(['notifications.test']);
    await waitFor(() => expect(o.reloads()).toBe(1));
    cleanup();
    open(ON, { answer: () => ({ to: ['owner@example.com'], missed: 'Not sent to new@example.com' }) });
    fireEvent.click(button('Send a test')!);
    expect(await screen.findByText('The last email did not reach everybody it was for.')).toBeTruthy();
    expect(screen.getByText('Not sent to new@example.com').closest('details')).not.toBe(null);
  });

  it('the server log is not email: off, and a test says where it went', async () => {
    open({ ...OFF, provider: 'log', unheard: [{ form: 'contact', why: 'log' }] }, { answer: () => ({ to: ['owner@example.com'] }) });
    expect(screen.getByText(/Off/)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('nobody gets an email: contact.');
    fireEvent.click(button('Send a test')!);
    expect(await screen.findByText('Test written to the server log')).toBeTruthy();
  });

  it('is set up with a provider, a sender on the domain of the site and one address per line', async () => {
    const o = open(OFF);
    fireEvent.click(button('Set up email')!);
    expect(field(/^Sent through/).value).toBe('cloudflare');
    expect(field(/^Sender/).value).toBe('Salon <website@example.com>');
    write(field(/^Who gets it/), 'owner@example.com\n front@example.com \n');
    fireEvent.click(button('Save')!);
    await waitFor(() => expect(o.calls).toEqual([{ name: 'notifications.set', input: { provider: 'cloudflare', from: 'Salon <website@example.com>', to: ['owner@example.com', 'front@example.com'] } }]));
    await waitFor(() => expect(o.reloads()).toBe(1));
  });

  it('never shows a stored key, and keeps it when nothing is typed', async () => {
    const o = open({ ...ON, provider: 'resend', secretSet: true });
    fireEvent.click(button('Change')!);
    const key = field(/^API key/);
    expect([key.type, key.value]).toEqual(['password', '']);
    expect(screen.getByText(/Leave it empty to keep it/)).toBeTruthy();
    write(field(/^Who gets it/), 'front@example.com');
    fireEvent.click(button('Save')!);
    await waitFor(() => expect(o.calls).toHaveLength(1));
    expect(o.calls[0]!.input).toEqual({ provider: 'resend', from: 'Salon <website@example.com>', to: ['front@example.com'] });
  });

  it('says nothing about who gets it when only something else changes, and asks when the business has another email by now', async () => {
    const save = async (data: Partial<Notifications>, change: () => void, answer?: () => unknown) => {
      cleanup();
      const o = open({ ...ON, to: [], ...data }, { answer });
      fireEvent.click(button('Change')!);
      change();
      fireEvent.click(button('Save')!);
      await waitFor(() => expect(o.calls).toHaveLength(1));
      const { provider, from, ...who } = o.calls[0]!.input;
      expect(provider).toBe('cloudflare');
      return { ...o, from, who };
    };
    const sender = () => write(field(/^Sender/), 'Salon <hello@example.com>');
    const said = (text: RegExp) => expect(screen.getByRole('dialog').textContent).toMatch(text);
    const box = () => field(/^Send the requests to new@example\.com/);
    const moved = { fallback: 'owner@example.com', businessEmail: 'new@example.com' };

    // Nothing moved: a list and the email of the business stay as they are.
    expect(await save({ to: ['owner@example.com'] }, sender)).toMatchObject({ from: 'Salon <hello@example.com>', who: {} });
    expect((await save({}, () => { sender(); said(/Empty: salon@example\.com, the email of the business/); expect(screen.queryByRole('checkbox')).toBeNull(); })).who).toEqual({});

    // Another email by now: both are named, and only a tick moves the requests, to exactly the address that stands there.
    const both = () => { sender(); said(/Empty: owner@example\.com\./); said(/The email of the business is new@example\.com now\. Until an admin allows it, the requests go on to owner@example\.com\./); expect(box().checked).toBe(false); };
    expect((await save(moved, both)).who).toEqual({});
    expect((await save(moved, () => { both(); fireEvent.click(box()); said(/Empty: new@example\.com, the email of the business/); })).who).toEqual({ to: null, businessEmail: 'new@example.com' });

    // The list is taken out: the same question, and without a tick those who are named get it.
    const clear = () => { expect(screen.queryByRole('checkbox')).toBeNull(); write(field(/^Who gets it/), ' '); };
    expect((await save({ to: ['front@example.com'], ...moved }, () => { clear(); both(); })).who).toEqual({ to: ['owner@example.com'] });
    expect((await save({ to: ['front@example.com'], ...moved }, () => { clear(); fireEvent.click(box()); })).who).toEqual({ to: null, businessEmail: 'new@example.com' });
    expect((await save({ to: ['front@example.com'], fallback: 'owner@example.com', businessEmail: null }, () => { clear(); said(/Empty: owner@example\.com\./); expect(screen.queryByRole('checkbox')).toBeNull(); })).who).toEqual({ to: ['owner@example.com'] });
    expect((await save({ to: ['front@example.com'], fallback: null, businessEmail: 'new@example.com' }, () => { clear(); said(/Empty: new@example\.com, the email of the business/); })).who).toEqual({ to: null, businessEmail: 'new@example.com' });

    // The business had no email when mail was turned on: nobody gets the requests until an admin says so.
    const nobody = { fallback: null, businessEmail: 'new@example.com' };
    expect((await save(nobody, () => { said(/No admin has allowed it yet, so nobody gets the requests\./); sender(); })).who).toEqual({});
    expect((await save(nobody, () => fireEvent.click(box()))).who).toEqual({ to: null, businessEmail: 'new@example.com' });

    // It changed once more while the dialog was open: nothing is allowed any more, and the state is read again.
    const o = await save(moved, () => fireEvent.click(box()), () => { throw new ApiError({ code: 'recipients_changed', message: 'The business email is "other@example.com" now.', field: 'businessEmail' }, 400); });
    await waitFor(() => expect(o.reloads()).toBe(1));
    expect(box().checked).toBe(false);
  });

  it('turning it on without an address allows exactly the email that the dialog names', async () => {
    const o = open(OFF);
    fireEvent.click(button('Set up email')!);
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(button('Save')!);
    await waitFor(() => expect(o.calls).toHaveLength(1));
    expect(o.calls[0]!.input).toEqual({ provider: 'cloudflare', from: 'Salon <website@example.com>', to: null, businessEmail: 'salon@example.com' });
  });

  it('asks whoever sells through Cloudflare for the paid plan, and sends the answer only when it changes', async () => {
    const box = () => screen.queryByLabelText(/^My Cloudflare account has the Workers Paid plan/) as HTMLInputElement | null;
    const save = async (data: Notifications, products: number | undefined, change: () => void) => {
      cleanup();
      const o = open(data, { products });
      fireEvent.click(button('Change')!);
      change();
      fireEvent.click(button('Save')!);
      await waitFor(() => expect(o.calls).toHaveLength(1));
      return o.calls[0]!.input;
    };
    const sender = () => write(field(/^Sender/), 'Salon <hello@example.com>');
    expect(await save({ ...ON, anyRecipient: false }, undefined, () => { expect(box()).toBeNull(); sender(); })).not.toHaveProperty('anyRecipient');
    expect(await save({ ...ON, anyRecipient: false }, 1, () => { expect(box()!.checked).toBe(false); fireEvent.click(box()!); })).toMatchObject({ provider: 'cloudflare', anyRecipient: true });
    expect(await save({ ...ON, anyRecipient: true }, 1, () => { expect(box()!.checked).toBe(true); sender(); })).not.toHaveProperty('anyRecipient');
    expect(await save({ ...ON, anyRecipient: true }, 1, () => fireEvent.click(box()!))).toMatchObject({ anyRecipient: false });
    expect(await save({ ...ON, anyRecipient: true }, 1, () => { write(field(/^Sent through/), 'resend'); expect(box()).toBeNull(); })).not.toHaveProperty('anyRecipient');
  });

  it('a Worker without the binding says what to do, and Cloudflare cannot be saved; a server elsewhere does not offer it', () => {
    open({ ...OFF, cloudflare: { ready: false, todo: 'Deploy with --email.' } });
    fireEvent.click(button('Set up email')!);
    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toContain('Deploy with --email.');
    expect((button('Save') as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    open({ ...OFF, cloudflare: null });
    fireEvent.click(button('Set up email')!);
    expect([...(field(/^Sent through/) as unknown as HTMLSelectElement).options].map((x) => x.value)).toEqual(['none', 'resend', 'webhook']);
  });

  it('names a form with an address that no admin allowed, and sends it there only when the owner says so', async () => {
    const asks = { ...OFF, recipients: [{ form: 'booking', to: ['salon@example.com'] }, { form: 'contact', to: ['salon@example.com'], unapproved: ['app@example.net', 'two@example.net'] }] };
    const setUp = async (allow: boolean, answer?: () => unknown) => {
      const o = open(asks, { answer });
      fireEvent.click(button('Set up email')!);
      write(field(/^Who gets it/), 'owner@example.com');
      expect(screen.getByText(/The form “contact” asks for its requests to go to app@example\.net and two@example\.net\. No admin has allowed that\./)).toBeTruthy();
      expect(screen.queryByText(/The form “booking”/)).toBeNull();
      const box = field(/^Send the requests from “contact”/);
      expect(box.checked).toBe(false);
      if (allow) fireEvent.click(box);
      fireEvent.click(button('Save')!);
      await waitFor(() => expect(o.calls).toHaveLength(1));
      return { ...o, sent: o.calls[0]!.input };
    };
    expect((await setUp(false)).sent).not.toHaveProperty('approve');
    cleanup();
    expect((await setUp(true)).sent).toMatchObject({ to: ['owner@example.com'], approve: [{ form: 'contact', to: ['app@example.net', 'two@example.net'] }] });
    cleanup();

    // The form names another address meanwhile: nothing is allowed any more, and the state is read again.
    const o = await setUp(true, () => { throw new ApiError({ code: 'recipients_changed', message: 'Form "contact" names other@example.net now.', field: 'approve.0.to' }, 400); });
    await waitFor(() => expect(o.reloads()).toBe(1));
    expect(field(/^Send the requests from “contact”/).checked).toBe(false);
    cleanup();

    // Later the card still says it, and the dialog behind it asks.
    open({ ...ON, recipients: asks.recipients });
    expect(screen.getByText(/The form “contact” names app@example\.net and two@example\.net, which no admin has allowed/)).toBeTruthy();
  });

  it('a refusal while the dialog is open is said in the dialog, and stays when that is closed', async () => {
    open(ON, { answer: () => { throw new ApiError({ code: 'network', message: 'Cannot reach the server' }, 0); } });
    fireEvent.click(button('Change')!);
    write(field(/^Sender/), 'Salon <mail@example.com>');
    fireEvent.click(button('Save')!);
    await waitFor(() => expect(document.querySelector('dialog .toast.bad')?.textContent).toContain('Your website does not answer'));
    write(field(/^Sender/), 'Salon <website@example.com>');
    fireEvent.click(button('Cancel')!);
    await waitFor(() => expect(document.querySelector('dialog')).toBeNull());
    expect(document.querySelector('.toast.bad')).toBeTruthy();
  });

  it('without admin rights shows the state and the warning, but no address, no settings and no test', () => {
    open({ ...FAILED, unheard: [{ form: 'contact', why: 'cannot_send' }] }, { admin: false });
    expect(screen.getByText('Failed')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('An admin of this website can set it up here.');
    expect(screen.queryByText(/example\.com/)).toBeNull();
    expect([button('Send a test'), button('Change'), button('Set up email')]).toEqual([null, null, null]);
    cleanup();

    // Why nothing goes out, in the language of the admin and not in that of the answer.
    open({ ...FAILED, unheard: [], problem: { why: 'refused', text: 'The email service said no.' } }, { admin: false });
    expect(screen.getByRole('alert').textContent).toBe('The email service did not accept the last email.An admin of this website can repair it here.');
  });
});
