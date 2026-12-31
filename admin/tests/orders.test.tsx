// The screen Orders in front of the server and a practice PayPal: finding an order, helping its buyer, giving the money back, and what each role may do there.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { saveCsv } from '../src/lib/shop';
import { useRoute } from '../src/lib/router';
import { Home } from '../src/screens/Home';
import Orders from '../src/screens/Orders';
import { open, person } from './server';
import { BUYER, shop, type Shop } from './selling';
import { press, write } from './stage';

vi.mock('../src/lib/shop', async (real) => ({ ...await real<object>(), saveCsv: vi.fn() }));

/** As App.tsx does: the address says which order is open. */
const Screen = () => <Orders id={useRoute().parts[3]} />;
let demo: Shop;
beforeEach(async () => { demo = await shop(); });
afterEach(async () => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); await demo.close(); });

const add = (email: string, more: object = {}) => demo.env.ok('orders.add', { product: 'guide', email, amount: 4900, currency: 'USD', send: false, ...more });
/** The same in a shop that runs without the practice PayPal: a real sale. */
const sold = async (email: string) => {
  const { ports } = demo.env.platform as any, { practice } = ports;
  ports.practice = undefined;
  try { return await add(email); } finally { ports.practice = practice; }
};
const see = (id = '', me = person('Dana')) => open(demo.env, <Screen />, { me, route: `orders/${id}` });
const one = async () => (await screen.findByRole('heading', { level: 2, name: /^Order \d/ })).closest('article')!;
const dialog = async () => screen.findByRole('dialog');
const menu = async (name: string) => { fireEvent.click(await screen.findByText('More', { selector: '.vh' })); fireEvent.click(await screen.findByRole('button', { name })); };
const buttons = (root: HTMLElement) => within(root).queryAllByRole('button').map((b) => b.textContent);

describe('the list', () => {
  it('finds an order by email and by number, counts each state, and shows further pages', async () => {
    for (let i = 1; i <= 53; i++) await add(`buyer${i}@example.com`);
    const { id } = (await demo.env.ok('orders.list', { q: 'buyer7@' })).orders[0];
    await demo.env.ok('orders.refund', { id, amount: 4900, currency: 'USD' });
    await see();
    await screen.findByText('buyer53@example.com');
    const picks = screen.getByRole('group', { name: 'Status' });
    expect(buttons(picks)).toEqual(['All53', 'Paid52', 'Refunded1']);
    expect(document.querySelectorAll('.inbox-r li')).toHaveLength(50);
    await press('Show older ones');
    await waitFor(() => expect(document.querySelectorAll('.inbox-r li')).toHaveLength(53));
    write(screen.getByRole('searchbox'), 'BUYER12@');
    await waitFor(() => expect([...document.querySelectorAll('.inbox-r li b')].map((x) => x.textContent)).toEqual(['buyer12@example.com']));
    write(screen.getByRole('searchbox'), '3');
    await waitFor(() => expect([...document.querySelectorAll('.inbox-r li b')].some((x) => x.textContent === 'buyer3@example.com')).toBe(true));
    write(screen.getByRole('searchbox'), '');
    fireEvent.click(await within(picks).findByRole('button', { name: /Refunded/ }));
    await waitFor(() => expect([...document.querySelectorAll('.inbox-r li b')].map((x) => x.textContent)).toEqual(['buyer7@example.com']));
    await press('Export');
    await waitFor(() => expect(saveCsv).toHaveBeenCalledOnce());
    const { csv } = vi.mocked(saveCsv).mock.calls[0]![0];
    expect(csv.trim().split('\r\n')).toHaveLength(2);
    expect(csv).toContain('buyer7@example.com');
  });

  it('marks a test, and says how many somebody has to look at, here and on the home screen', async () => {
    const id = await demo.buy();
    demo.env.platform.site('demo').db.run("UPDATE orders SET status='review' WHERE id=?", id);
    await see();
    await waitFor(() => expect(screen.getByRole('group', { name: 'Status' }).textContent).toContain('Look at it1'));
    expect(document.querySelector('.test-mark')!.textContent).toContain('This is a test. No real money moves.');
    expect(within(document.querySelector<HTMLElement>('.inbox-r')!).getByText('Test')).toBeTruthy();
    cleanup();
    await open(demo.env, <Home />);
    const box = (await screen.findByRole('heading', { name: 'Orders' })).closest('section')!;
    await within(box).findByText('1 to look at');
    await within(box).findByText(BUYER);
  });
});

describe('an order', () => {
  it('shows payment, end of the updates, emails and downloads, and sends its link again', async () => {
    const id = await demo.buy(), { sent } = await see(id);
    const text = (await one()).textContent!;
    for (const x of ['Order 1', BUYER, '$49.00', 'Practice PayPal, no real money', 'New versions until', 'Not downloaded yet', 'Email to the buyer']) expect(text).toContain(x);
    await press('Send the link again');
    await waitFor(() => expect(sent('orders.resend')).toEqual([{ id }]));
    await press('Ask PayPal again');
    await screen.findByText('PayPal has answered: Paid');
  });

  it('gets another email, another link, another end of the updates and a note', async () => {
    const { id } = await add('wrong@example.com'), { sent } = await see(id), key = async () => demo.env.platform.site('demo').db.get('SELECT * FROM orders WHERE id=?', id);
    await one();
    await menu('Correct the email address');
    write(within(await dialog()).getByLabelText(/^Email/), BUYER);
    await press('Save');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await demo.env.ok('orders.get', { id })).email).toBe(BUYER);
    expect(sent('orders.resend')).toEqual([{ id }]); // and the link goes there
    await menu('Change the end of the updates');
    write(within(await dialog()).getByLabelText(/^New versions until/), '2031-05-20');
    await press('Save');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await demo.env.ok('orders.get', { id })).updatesUntil).toMatch(/^2031-05-2/);
    const was = await key();
    await menu('Make a new link');
    expect((await dialog()).textContent).toContain(BUYER);
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Make a new link' }));
    await waitFor(() => expect(sent('orders.resend')).toContainEqual({ id, newLink: true }));
    await waitFor(async () => expect(await key()).not.toEqual(was));
    const note = screen.getByLabelText(/^Internal notes/);
    write(note, 'Paid by bank');
    fireEvent.blur(note);
    await waitFor(async () => expect((await demo.env.ok('orders.get', { id })).note).toBe('Paid by bank'));
  });

  it('of a test ends its updates now with a day that is over, which only the dialog of a test offers', async () => {
    const id = await demo.buy(), end = async () => (await demo.env.ok('orders.get', { id })).updatesUntil;
    await see(id);
    await one();
    await menu('Change the end of the updates');
    const box = within(await dialog());
    box.getByText(/This order is a test, so a day that is over works too/);
    write(box.getByLabelText(/^New versions until/), '2020-01-01');
    await press('Save');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(Math.abs(Date.now() - Date.parse(await end()))).toBeLessThan(60_000);
    cleanup();
    await see((await sold('real@example.com')).id);
    await one();
    await menu('Change the end of the updates');
    expect((await dialog()).textContent).not.toContain('This order is a test');
    write(within(await dialog()).getByLabelText(/^New versions until/), '2020-01-01');
    await press('Save');
    await within(await dialog()).findByText('The buyer has paid for new versions beyond that day. Choose a later day.');
  });

  it('of a test ends its updates with yesterday on the clock of whoever sits there, also where the website and UTC are behind', async () => {
    await demo.close();
    const zone = process.env.TZ, now = '2026-12-28T23:30:00.000Z'; // 06:30 on December 29 in Vietnam
    process.env.TZ = 'Asia/Ho_Chi_Minh';
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
    try {
      expect(new Date().getDate()).toBe(29);
      demo = await shop();
      const id = await demo.buy(), { sent } = await see(id);
      await one();
      await menu('Change the end of the updates');
      write(within(await dialog()).getByLabelText(/^New versions until/), '2026-12-28');
      await press('Save');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(sent('orders.update')).toEqual([{ id, updatesUntil: '2026-12-28T16:59:59.999Z' }]);
      expect(Date.parse((await demo.env.ok('orders.get', { id })).updatesUntil) - Date.parse(now)).toBeLessThan(60_000);
    } finally {
      vi.useRealTimers();
      if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
    }
  });

  it('is refunded only after a question with the amount and what the buyer keeps, and why PayPal refuses is said in words', async () => {
    const id = await demo.buy(), { sent } = await see(id);
    await one();
    demo.paypal.noRefund = 'INSUFFICIENT_FUNDS';
    await press('Refund');
    const box = await dialog();
    expect(box.textContent).toContain(`PayPal sends $49.00 back to ${BUYER}.`);
    expect(box.textContent).toContain('The buyer keeps the versions that are released today.');
    expect(sent('orders.refund')).toEqual([]);
    await press('Refund $49.00');
    await within(box).findByText(/does not hold enough money/);
    demo.paypal.noRefund = undefined;
    await press('Refund $49.00');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent('orders.refund').at(-1)).toEqual({ id, amount: 4900, currency: 'USD' });
    expect((await one()).textContent).toContain('Ended with the refund');
    expect(within(await one()).queryByRole('button', { name: 'Refund' })).toBeNull();
  });

  it('has no button to refund while refunds are off, but a line that leads to the switch; one of a test has the button and says why', async () => {
    const real = (await sold('real@example.com')).id, test = await demo.buy();
    await see(real);
    expect(buttons(await one())).toContain('Refund');
    expect((await one()).textContent).not.toMatch(/Refunds are off/);
    cleanup();
    await demo.env.ok('shop.set', { refunds: false });
    await see(real);
    const link = await within(await one()).findByRole('link', { name: 'To the switch' });
    expect([link.getAttribute('href'), link.closest('p')!.textContent]).toEqual(['#/s/demo/settings/sell', 'Refunds are off. To the switch']);
    expect(buttons(await one())).not.toContain('Refund');
    cleanup();
    const { sent } = await see(test);
    await within(await one()).findByText('Refunds are off. This order can still be refunded, because it is a test.');
    expect(within(await one()).queryByRole('link', { name: 'To the switch' })).toBeNull();
    await press('Refund');
    await press('Refund $49.00');
    await waitFor(() => expect(sent('orders.refund')).toHaveLength(1));
    await waitFor(async () => expect((await one()).textContent).toContain('Ended with the refund'));
    expect((await one()).textContent).not.toMatch(/Refunds are off/);
  });

  it('that renews a refunded one leads to PayPal or the switch while refunds are off', async () => {
    const first = await sold('real@example.com'), { id } = await sold('real@example.com');
    await demo.env.ok('orders.refund', { id: first.id, amount: 4900, currency: 'USD' });
    demo.env.platform.site('demo').db.run("UPDATE orders SET kind='renewal', renews=?, last_error='It brings nothing.' WHERE id=?", first.id, id);
    await see(id);
    await within(await one()).findByText(/^This renewal was paid for an order that was refunded\. Pay it back, or/);
    cleanup();
    await demo.env.ok('shop.set', { refunds: false });
    await see(id);
    await within(await one()).findByText(/Pay it back in your PayPal account, or switch refunds on first/);
  });

  it('of a test can be deleted, and a real one cannot', async () => {
    await see(await demo.buy());
    await one();
    await menu('Delete this test order');
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Delete' }));
    await screen.findByText('No orders yet');
    cleanup();
    // Nor is one a sale that somebody added by hand to try it. PayPal knows nothing of it, so nobody asks there.
    await see((await add(BUYER)).id);
    const { textContent } = await one();
    for (const x of ['This is a test. No real money moves.', 'Added by hand, not paid with PayPal']) expect(textContent).toContain(x);
    expect(textContent).not.toContain('Ask PayPal again');
    await menu('Delete this test order');
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Delete' }));
    await screen.findByText('No orders yet');
    cleanup();
    await see((await sold(BUYER)).id);
    await one();
    fireEvent.click(await screen.findByText('More', { selector: '.vh' }));
    await screen.findByRole('button', { name: 'Make a new link' });
    expect(screen.queryByRole('button', { name: 'Delete this test order' })).toBeNull();
  });
});

describe('a buyer added by hand', () => {
  it('is there with the amount as people write it, and a wrong one is said at its field', async () => {
    const { sent } = await see();
    await press('Add a buyer');
    const box = within(await dialog()), amount = box.getByLabelText(/^Paid amount in USD/);
    expect((amount as HTMLInputElement).value).toBe('49');
    write(box.getByLabelText(/^Email of the buyer/), 'new@example.com');
    write(amount, 'forty');
    await press('Add and send the link');
    await box.findByText('Write an amount here, like 49 or 49.50.');
    expect(sent('orders.add')).toEqual([]);
    write(amount, '39,50');
    await press('Add and send the link');
    await one();
    expect(location.hash).toMatch(/\/orders\/ord_[0-9a-f]{32}$/);
    expect(sent('orders.add')).toEqual([expect.objectContaining({ product: 'guide', email: 'new@example.com', amount: 3950, currency: 'USD', send: true })]);
  });

  it('gets the link through the server log while there is only the practice PayPal, and the screen says where it is', async () => {
    const said = vi.spyOn((demo.env as any).platform, 'log'), LOG = 'No email service sends it: the email with the private link is in the server log, in the window where Keelzen runs';
    await see();
    await press('Add a buyer');
    write(within(await dialog()).getByLabelText(/^Email of the buyer/), 'new@example.com');
    await press('Add and send the link');
    await waitFor(() => expect([...document.querySelectorAll('.toast')].map((x) => x.textContent).join()).toContain(LOG));
    const mail = said.mock.calls.map(([, , about]) => about as { to?: string; text?: string }).find((x) => x?.to === 'new@example.com')!;
    const link = new URL(/https?:\/\/\S+\/_kz\/shop\/o\/\S+/.exec(mail.text!)![0]), request = new Request(`http://demo.test${link.pathname}`);
    request.headers.set('host', 'demo.test');
    const page: Response = await (demo.env as any).app.request(request);
    expect([page.status, (await page.text()).includes('Receipt')]).toEqual([200, true]);
    expect(within(await one()).getByText(LOG)).toBeTruthy();
    expect((await one()).textContent).toMatch(/Email to the buyerSent /);
  });

  it('whose email did not go out is there, and the screen says so at once', async () => {
    await demo.env.ok('notifications.set', { provider: 'webhook', secret: 'https://hooks.example.com/x' });
    (demo.env as any).platform.notifier.fetchImpl = async () => new Response('no', { status: 403 });
    await see();
    await press('Add a buyer');
    write(within(await dialog()).getByLabelText(/^Email of the buyer/), 'new@example.com');
    await press('Add and send the link');
    await waitFor(() => expect(document.querySelector('.toast.bad')?.textContent).toContain('The email did not go out'));
    expect((await one()).textContent).toContain('new@example.com');
  });

  it('gets no link before the first publish, the screen says why, and after it the link can be sent', async () => {
    const WHY = 'Your website is not published yet, so the link would not open. Publish it first, then send the link.';
    await demo.close();
    demo = await shop({ published: false });
    const { sent } = await see();
    await press('Add a buyer');
    const box = within(await dialog()), tick = box.getByLabelText(/^Send the download link by email/) as HTMLInputElement;
    expect([tick.checked, tick.disabled]).toEqual([false, true]);
    box.getByText(WHY);
    expect(box.queryByRole('button', { name: 'Add and send the link' })).toBeNull();
    write(box.getByLabelText(/^Email of the buyer/), 'wrong@example.com');
    await press('Add');
    const order = within(await one());
    order.getByText(WHY);
    expect(sent('orders.add')).toEqual([expect.objectContaining({ email: 'wrong@example.com', send: false })]);
    expect(order.queryByRole('button', { name: 'Send the link again' })).toBeNull();
    // Nor does another address, or a new link, send anything.
    fireEvent.click(await screen.findByText('More', { selector: '.vh' }));
    const correct = await screen.findByRole('button', { name: 'Correct the email address' });
    expect(screen.queryByRole('button', { name: 'Make a new link' })).toBeNull();
    fireEvent.click(correct);
    expect(within(await dialog()).queryByLabelText('Send the download link there now')).toBeNull();
    write(within(await dialog()).getByLabelText(/^Email/), 'new@example.com');
    await press('Save');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent('orders.resend')).toEqual([]);

    await demo.env.ok('publish', {});
    fireEvent.focus(window);
    await press('Send the link again');
    await waitFor(() => expect(sent('orders.resend')).toHaveLength(1));
    expect(screen.queryByText(WHY)).toBeNull();
    await waitFor(async () => expect((await one()).textContent).toMatch(/Email to the buyerSent /));
  });
});

describe('who may do what', () => {
  it('the role Content sees everything, may ask PayPal how it stands, and changes nothing', async () => {
    await see(await demo.buy(), person('Cleo', ['content']));
    expect(buttons(await one()).filter((x) => x && !/^Cop/.test(x))).toEqual(['Ask PayPal again']);
    expect((screen.getByLabelText(/^Internal notes/) as HTMLTextAreaElement).readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: 'Add a buyer' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Export' })).toBeTruthy();
  });

  it('the role Publish helps buyers and gives money back', async () => {
    await see(await demo.buy(), person('Pia', ['publish']));
    const shown = buttons(await one());
    for (const x of ['Send the link again', 'Ask PayPal again', 'Refund']) expect(shown).toContain(x);
    expect(screen.getByRole('button', { name: 'Add a buyer' })).toBeTruthy();
  });
});
