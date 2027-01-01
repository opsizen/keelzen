// The screen Orders in front of the server and a practice PayPal: finding an order, helping its buyer, giving the money back, and what each role may do there.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { saveCsv } from '../src/lib/shop';
import { I18nCtx, loadDict, makeFmt, translate } from '../src/i18n';
import { useRoute } from '../src/lib/router';
import { Home } from '../src/screens/Home';
import Orders from '../src/screens/Orders';
import { open, person } from './server';
import { BUYER, shop, type Shop } from './selling';
import { press, widths, write } from './stage';

vi.mock('../src/lib/shop', async (real) => ({ ...await real<object>(), saveCsv: vi.fn() }));

/** As App.tsx does: the address says which order is open. */
const Screen = () => { const { parts } = useRoute(); return <Orders id={parts[3]} sub={parts[4]} />; };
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

  it('says when the buyer last got the links at their own request, and why not when that failed', async () => {
    const id = await demo.buy(), row = async () => { const dt = within(await one()).queryByText('Links that the buyer asked for'); return dt && (dt.nextElementSibling as HTMLElement); };
    await see(id);
    expect(await row()).toBeNull(); // nobody has asked
    cleanup();
    await (demo.env.platform as any).mails.askLinks('demo', BUYER.toUpperCase());
    const { links } = (await demo.env.ok('orders.get', { id })).emails;
    expect(links.status).toBe('sent');
    await see(id);
    const { timezone } = demo.env.platform.site('demo').settings();
    expect((await row())!.textContent).toBe(`Sent ${makeFmt('en', { timeZone: timezone }).date(links.sentAt)}`);
    cleanup();
    demo.env.platform.site('demo').db.run("UPDATE shop_mails SET sent_at=NULL, due_at=NULL, error='The mailbox is full.' WHERE kind='links'");
    await see(id);
    const now = (await row())!;
    expect([now.textContent!.startsWith('Did not go out'), now.querySelector('details p')!.textContent]).toEqual([true, 'The mailbox is full.']);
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

describe('unfinished purchases', () => {
  const LINE = /^\d+ unfinished purchases?$/, apart = (id = '', me = person('Dana')) => see(`unfinished/${id}`, me);
  const line = () => screen.findByRole('link', { name: LINE });
  const purchase = async () => (await screen.findByRole('heading', { level: 2, name: 'Unfinished purchase' })).closest('article')!;
  /** The window has room for the list and for the one that is open beside it. */
  const wide = () => onTestFinished(widths(1200).undo);
  const emails = () => [...document.querySelectorAll('.inbox-r li b')].map((x) => x.textContent);
  const three = async () => { const all = []; for (const x of ['one', 'two', 'three']) all.push(await demo.begin(`${x}@example.com`)); return all; };
  const left = async () => (await demo.env.ok('orders.list', { unfinished: true })).orders.map((x: any) => x.email);
  /** A purchase for real money, as far as the website can tell: PayPal itself is answered by the practice server. */
  const real = async (email: string) => {
    const made = await demo.begin(email), { ports } = demo.env.platform as any, ask = ports.practice.safeFetch;
    await demo.env.ok('notifications.set', { provider: 'resend', from: 'Demo <shop@example.com>', to: ['owner@example.com'], secret: 're_0123456789abcdef' });
    (demo.env.platform as any).notifier.fetchImpl = async () => Response.json({ id: '1' });
    ports.fetcher = { safeFetch: (url: string, o: any) => { const u = new URL(url); return ask(demo.paypal.url + u.pathname + u.search, o); } };
    await demo.env.ok('paypal.set', { mode: 'live', clientId: 'client-of-live', secret: 'LiveSecret-0123456789abc' });
    demo.env.platform.site('demo').db.run("UPDATE orders SET mode='live' WHERE id=?", made.id);
    return made;
  };

  it('stand behind one line, also when there is no order yet, and there is no line without them', async () => {
    await see();
    await screen.findByText('No orders yet');
    expect(screen.queryByRole('link', { name: LINE })).toBeNull();
    cleanup();
    await three();
    await see();
    await screen.findByText('No orders yet');
    expect((await line()).textContent).toBe('3 unfinished purchases');
    location.hash = (await line()).getAttribute('href')!;
    await screen.findByRole('heading', { level: 1, name: 'Unfinished purchases' });
    await waitFor(() => expect(emails()).toEqual(['three@example.com', 'two@example.com', 'one@example.com']));
    cleanup();
    await demo.buy();
    await see();
    await waitFor(() => expect(emails()).toEqual([BUYER]));
    expect((await line()).textContent).toBe('3 unfinished purchases');
    for (const id of (await demo.env.ok('orders.list', { unfinished: true })).orders.map((x: any) => x.id)) await demo.env.ok('orders.delete', { id });
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByRole('link', { name: LINE })).toBeNull());
    expect(emails()).toEqual([BUYER]);
  });

  it('are in neither the list, its states and its export, nor on the home screen', async () => {
    await three();
    await demo.buy();
    await see();
    await waitFor(() => expect(buttons(screen.getByRole('group', { name: 'Status' }))).toEqual(['All1', 'Paid1']));
    expect(emails()).toEqual([BUYER]);
    await press('Export');
    await waitFor(() => expect(saveCsv).toHaveBeenCalledOnce());
    expect(vi.mocked(saveCsv).mock.calls[0]![0].csv.trim().split('\r\n')).toHaveLength(2);
    cleanup();
    await open(demo.env, <Home />);
    const box = (await screen.findByRole('heading', { name: 'Orders' })).closest('section')!;
    await within(box).findByText(BUYER);
    expect(within(box).getAllByRole('listitem')).toHaveLength(1);
    expect(box.textContent).not.toMatch(/to look at|one@|two@|three@|null/);
  });

  it('have a button for refused only while an order is refused', async () => {
    const id = await demo.buy();
    demo.env.platform.site('demo').db.run("UPDATE orders SET status='refused' WHERE id=?", id);
    await three();
    await see();
    await waitFor(() => expect(buttons(screen.getByRole('group', { name: 'Status' }))).toEqual(['All1', 'Paid0', 'Payment refused1']));
  });

  it('are listed with a way back and what they are, the newest first and 50 at a time, without a number and without what makes no sense before a payment', async () => {
    wide();
    for (let i = 1; i <= 52; i++) await demo.begin(`buyer${i}@example.com`);
    await apart();
    const order = await purchase();
    screen.getByText('Somebody began to pay and did not finish: no money was taken, and these purchases go away by themselves after three days at most.');
    expect(screen.getByRole('link', { name: 'Back' }).getAttribute('href')).toBe('#/s/demo/orders');
    expect([emails().length, emails()[0]]).toEqual([50, 'buyer52@example.com']);
    const row = document.querySelector('.inbox-r li')!.textContent!;
    for (const x of ['Repair guide', '$49.00', 'goes away ', 'Not paid yet', 'Test']) expect(row).toContain(x);
    await press('Show older ones');
    await waitFor(() => expect(emails()).toHaveLength(52));
    // The one beside the list.
    for (const x of ['buyer52@example.com', 'Repair guide', '$49.00', 'The buyer went to PayPal and has not paid yet.', 'Begun', 'Goes away by itself']) expect(order.textContent).toContain(x);
    expect(buttons(order)).toEqual(['Ask PayPal again', 'Delete']);
    expect(within(order).queryByRole('textbox')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Order \d|null|-\d+ ·|Ordered|New versions until|Email to the buyer/);
    for (const x of ['Export', 'Add a buyer']) expect(screen.queryByRole('button', { name: x })).toBeNull();
    write(screen.getByRole('searchbox', { name: 'Search by email' }), 'buyer7@');
    await waitFor(() => expect(emails()).toEqual(['buyer7@example.com']));
    write(screen.getByRole('searchbox'), 'nobody@');
    await screen.findByText('No unfinished purchase matches');
  });

  it('are deleted after a question that says what becomes of a buyer who is still at PayPal', async () => {
    const [, two] = await three(), { sent } = await apart(two!.id);
    fireEvent.click(within(await purchase()).getByRole('button', { name: 'Delete' }));
    expect((await dialog()).textContent).toContain('Somebody who is still at PayPal cannot pay for it any more, and no money is taken.');
    expect(sent('orders.delete')).toEqual([]);
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Delete' }));
    await screen.findByText('Unfinished purchase deleted');
    expect(sent('orders.delete')).toEqual([{ id: two!.id }]);
    await waitFor(() => expect(location.hash).toBe('#/s/demo/orders/unfinished'));
    await waitFor(() => expect(emails()).toEqual(['three@example.com', 'one@example.com']));
    expect(await left()).toEqual(['three@example.com', 'one@example.com']);
  });

  it('that are paid while the question stands there stay as an order, which is shown with why, and the download still opens', async () => {
    await demo.buy();
    const late = await demo.begin('late@example.com'), { sent } = await apart(late.id);
    fireEvent.click(within(await purchase()).getByRole('button', { name: 'Delete' }));
    const question = await dialog(), choose = vi.spyOn(demo.paypal, 'choose');
    await late.pay();
    fireEvent.click(within(question).getByRole('button', { name: 'Delete' }));
    await screen.findByText('Nothing was deleted: the buyer has gone on with the payment meanwhile, so this is an order now.');
    await screen.findByRole('heading', { level: 2, name: 'Order 2' });
    expect(sent('orders.delete')).toEqual([{ id: late.id }]);
    await waitFor(() => expect(location.hash).toBe(`#/s/demo/orders/${late.id}`));
    await waitFor(() => expect(emails()).toEqual(['late@example.com', BUYER]));
    // The buyer opens the way back from PayPal again, and the file on the receipt.
    const visit = async (path: string): Promise<Response> => { const r = new Request(`http://demo.test${path}`); r.headers.set('host', 'demo.test'); return (demo.env as any).app.request(r); };
    const home = new URL(choose.mock.results[0]!.value), receipt = (await visit(home.pathname + home.search)).headers.get('location')!;
    const file = /href="(\/_kz\/shop\/o\/[^"]+\/guide\.txt)"/.exec(await (await visit(receipt)).text())![1]!;
    expect(await (await visit(file)).text()).toBe('file 1.0');
  });

  it('become an order with a number when PayPal says that one was paid, and one that nobody can pay any more leads back to the list', async () => {
    wide();
    const [one, two, three_] = await three();
    demo.paypal.choose(two!.theirs, 'pay'); // and the buyer did not come back
    await apart(two!.id);
    await purchase();
    await press('Ask PayPal again');
    await screen.findByRole('heading', { level: 2, name: 'Order 1' });
    await screen.findByText('PayPal has answered: Paid');
    await waitFor(() => expect(location.hash).toBe(`#/s/demo/orders/${two!.id}`));
    await waitFor(() => expect(emails()).toEqual(['two@example.com']));
    expect((await line()).textContent).toBe('2 unfinished purchases');
    cleanup();
    one!.theirs.status = 'VOIDED';
    await apart(one!.id);
    await purchase();
    await press('Ask PayPal again');
    await screen.findByText('Nobody can pay for this purchase any more, so it is gone. No money was taken.');
    await waitFor(() => expect(emails()).toEqual(['three@example.com']));
    expect(location.hash).toBe('#/s/demo/orders/unfinished');
    // Also when the address names none, and the first of the list stands beside it.
    demo.paypal.choose(three_!.theirs, 'pay');
    await purchase();
    await press('Ask PayPal again');
    await screen.findByRole('heading', { level: 2, name: 'Order 2' });
    expect(location.hash).toBe(`#/s/demo/orders/${three_!.id}`);
  });

  it('are found in their own list by an address without it, and an order by one that calls it unfinished', async () => {
    const [one] = await three();
    await see(one!.id);
    await purchase();
    await waitFor(() => expect(location.hash).toBe(`#/s/demo/orders/unfinished/${one!.id}`));
    await waitFor(() => expect(emails()).toHaveLength(3));
    cleanup();
    await one!.pay();
    await apart(one!.id);
    await screen.findByRole('heading', { level: 2, name: 'Order 1' });
    await waitFor(() => expect(location.hash).toBe(`#/s/demo/orders/${one!.id}`));
  });

  it.each(['unfinished/ord_0123456789abcdef0123456789abcdef', 'ord_0123456789abcdef0123456789abcdef', 'ord_0123'])('that are gone are told calmly at their address, with a way back (%s)', async (at) => {
    await see(at);
    const box = (await screen.findByText('This is not there any more')).closest('article')!;
    expect(box.textContent).toContain('An unfinished purchase goes away by itself after three days at most');
    expect(within(box).getAllByRole('link').at(-1)!.getAttribute('href')).toBe(at.startsWith('unfinished') ? '#/s/demo/orders/unfinished' : '#/s/demo/orders');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('about whose money PayPal was asked say that they stay until it has answered', async () => {
    const { id } = await demo.begin();
    demo.env.platform.site('demo').db.run("UPDATE orders SET capture_at=created_at, next_check_at='2099-01-01T00:00:00Z' WHERE id=?", id);
    await apart(id);
    expect((await purchase()).textContent).toContain('PayPal was asked for the money and has not answered yet.');
    await waitFor(() => expect(document.querySelector('.inbox-r li')!.textContent).toContain('stays until PayPal has answered'));
  });

  it('are seen by the right Content, which has no button to delete them', async () => {
    wide();
    await three();
    await see('', person('Cleo', ['content']));
    location.hash = (await line()).getAttribute('href')!;
    expect(buttons(await purchase())).toEqual(['Ask PayPal again']);
    expect(emails()).toHaveLength(3);
    cleanup();
    await apart('', person('Pia', ['publish']));
    expect(buttons(await purchase())).toEqual(['Ask PayPal again', 'Delete']);
  });

  it('that the server does not delete stay, with the reason in the language of the admin', async () => {
    await loadDict('de');
    const de = { lang: 'de', setLang: () => {}, t: (k: string, v?: any) => translate('de', k, v), fmt: makeFmt('de') };
    const refuse = async (id: string) => {
      await open(demo.env, <I18nCtx.Provider value={de}><Screen /></I18nCtx.Provider>, { route: `orders/unfinished/${id}` });
      await press('Löschen');
      fireEvent.click((await screen.findAllByRole('button', { name: 'Löschen' })).at(-1)!);
      return waitFor(() => { const said = document.querySelector('.toast.bad'); expect(said).not.toBeNull(); return said!.textContent!; });
    };
    const silent = await real('silent@example.com');
    demo.paypal.tamper = () => { throw new Error('out of order'); };
    const first = await refuse(silent.id);
    expect(first).toBe(translate('de', 'refused.shop.notAsked'));
    expect(first).toMatch(/^Es wurde nichts gelöscht, weil PayPal nicht gefragt werden konnte/);
    cleanup();
    // Asked for the money, and no answer.
    demo.paypal.tamper = (o: any) => { if (o.purchase_units[0].payments) throw new Error('out of order'); return o; };
    demo.paypal.choose(silent.theirs, 'pay');
    expect(await refuse(silent.id)).toBe(translate('de', 'refused.shop.moneyAsked'));
    expect(await left()).toEqual(['silent@example.com']);
    cleanup();
    // Paid meanwhile: it is an order now, and shown as one.
    demo.paypal.tamper = undefined;
    expect(await refuse(silent.id)).toBe(translate('de', 'refused.shop.real'));
    await screen.findByRole('heading', { level: 2, name: 'Bestellung 1' });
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
