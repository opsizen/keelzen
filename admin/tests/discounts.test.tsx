// Discount codes on the screens Products and Orders, in front of the server and a practice PayPal: making one and passing it on, who has used it, switching it off, who sees them at all, and how
// an order with a code reads.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { byHand, type Order } from '../src/lib/shop';
import { useRoute } from '../src/lib/router';
import Orders from '../src/screens/Orders';
import Products from '../src/screens/Products';
import { open, person, start, type Env } from './server';
import { BUYER, shop, version, type Shop } from './selling';
import { press, write } from './stage';

const Screen = () => { const { parts } = useRoute(); return parts[2] === 'orders' ? <Orders id={parts[3]} sub={parts[4]} /> : <Products id={parts[3]} />; };
let demo: Shop, other: Env | undefined, copied: string[];
beforeEach(async () => {
  copied = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
  demo = await shop();
});
afterEach(async () => { cleanup(); vi.unstubAllGlobals(); other?.close(); other = undefined; await demo.close(); });

const make = (input: object) => demo.env.ok('discounts.create', { product: 'guide', ...input });
const codes = async () => (await demo.env.ok('discounts.list')).discounts;
const see = (me = person('Dana'), env = demo.env) => open(env, <Screen />, { me, route: 'products/guide' });
const seeOrder = (id = '', me = person('Dana')) => open(demo.env, <Screen />, { me, route: `orders/${id}` });
const card = async () => (await screen.findByRole('heading', { name: 'Discount codes' })).closest('section')!;
const line = async (code: string) => (await screen.findByText(code, { selector: '.codes b' })).closest('li')!;
const dialog = async () => screen.findByRole('dialog');
const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const menu = async (code: string, name: string) => { fireEvent.click(within(await line(code)).getByRole('button', { name: `More for ${code}` })); fireEvent.click(await screen.findByRole('button', { name })); };
const one = async () => (await screen.findByRole('heading', { level: 2, name: /^Order \d/ })).closest('article')!;
const LINK = /\/_kz\/shop\/checkout\?product=guide&code=/;

describe('a new code', () => {
  it('is made with a percentage for one use, and stands there with its link to copy', async () => {
    const { sent } = await see();
    await within(await card()).findByText(/With a code somebody pays less or nothing/);
    await press('New code');
    const box = within(await dialog());
    expect((box.getByLabelText(/^How many orders can have it/) as HTMLInputElement).value).toBe('1');
    expect((box.getByRole('checkbox', { name: /Also for renewals/ }) as HTMLInputElement).checked).toBe(false);
    box.getByText(/Leave it empty to get one that nobody can guess/);
    write(box.getByLabelText(/^Percent off/), '50');
    expect(box.queryByText(/for nothing and without PayPal/)).toBeNull();
    write(box.getByLabelText(/^Internal notes/), 'For Kim');
    await press('Create');
    await screen.findByText('Your code is ready');
    expect(sent('discounts.create')).toEqual([{ percent: 50, product: 'guide', uses: 1, until: null, renewals: false, note: 'For Kim' }]);
    const [made] = await codes();
    expect(made.code).toMatch(/^[A-Z2-9]{10}$/);
    within(await dialog()).getByText(made.code);
    await press('Copy the code');
    await press('Copy the link');
    expect(copied).toEqual([made.code, made.links[0].url]);
    expect(copied[1]).toMatch(LINK);
    await press('Done');
    await gone();
    const row = await line(made.code);
    for (const x of ['Usable', '50% off', 'used 0 of 1', 'no last day', 'For Kim']) expect(row.textContent).toContain(x);
    fireEvent.click(within(row).getByRole('button', { name: 'Copy the link' }));
    expect(copied.at(-1)).toBe(made.links[0].url);
  });

  it('of 100 percent says that buyers pay nothing and need no PayPal, and so does an amount that is as high as the price', async () => {
    await see();
    await press('New code');
    const box = within(await dialog()), FREE = /for nothing and without PayPal/;
    write(box.getByLabelText(/^Percent off/), '99');
    expect(box.queryByText(FREE)).toBeNull();
    write(box.getByLabelText(/^Percent off/), '100');
    box.getByText(FREE);
    write(box.getByLabelText(/^Kind of discount/), 'amount');
    write(box.getByLabelText(/^Amount off in USD/), '48.99');
    expect(box.queryByText(FREE)).toBeNull();
    write(box.getByLabelText(/^Amount off in USD/), '49');
    box.getByText(FREE);
  });

  it('takes an amount, a name of its own, a last day, every product and renewals', async () => {
    const { sent } = await see();
    await press('New code');
    const box = within(await dialog());
    write(box.getByLabelText(/^Code/), 'thanks-5');
    write(box.getByLabelText(/^Kind of discount/), 'amount');
    write(box.getByLabelText(/^Amount off in USD/), '5,50');
    write(box.getByLabelText(/^Counts for/), 'every');
    box.getByText('An amount counts only for products with a price in USD.');
    write(box.getByLabelText(/^How many orders can have it/), '20');
    write(box.getByLabelText(/^Last day/), '2031-05-20');
    fireEvent.click(box.getByRole('checkbox', { name: /Also for renewals/ }));
    await press('Create');
    await screen.findByText('Your code is ready');
    expect(sent('discounts.create')).toEqual([{ code: 'thanks-5', amount: 550, currency: 'USD', product: null, uses: 20, until: '2031-05-20', renewals: true, note: '' }]);
    await press('Done');
    const { textContent } = await line('THANKS-5');
    for (const x of ['$5.50 off', 'used 0 of 20', 'last day May 20, 2031', 'for every product', 'also for renewals']) expect(textContent).toContain(x);
  });

  it('that cannot be is said at its field, and nothing typed is lost', async () => {
    await make({ code: 'SPRING-20', percent: 20 });
    const { sent } = await see();
    await press('New code');
    const box = within(await dialog()), percent = box.getByLabelText(/^Percent off/) as HTMLInputElement, uses = box.getByLabelText(/^How many orders can have it/), code = box.getByLabelText(/^Code/);
    for (const wrong of ['', '0', '101', '12.5']) {
      write(percent, wrong);
      await press('Create');
      await box.findByText('Write a whole number from 1 to 100.');
    }
    write(percent, '30');
    for (const wrong of ['0', 'many', '1000001']) {
      write(uses, wrong);
      await press('Create');
      await box.findByText('Write a whole number from 1 to 1,000,000.');
    }
    write(uses, '3');
    write(code, 'a b');
    await press('Create');
    await box.findByText(/Use 3 to 40 letters/);
    expect(sent('discounts.create')).toEqual([]);
    write(code, 'spring-20');
    await press('Create');
    await box.findByText(/There is a code with this name already/);
    expect(percent.value).toBe('30');
    expect((await codes()).map((d: any) => d.percent)).toEqual([20]);
  });
});

describe('the codes of a product', () => {
  it('are those that count for it: its own and those for every product, and none in another currency', async () => {
    await demo.env.ok('products.set', { id: 'book', name: 'Book', currency: 'EUR', price: 900 });
    await make({ code: 'MINE', percent: 10 });
    await make({ code: 'ALL', percent: 10, product: null });
    await make({ code: 'THEIRS', percent: 10, product: 'book' });
    await make({ code: 'EUROS', amount: 100, currency: 'EUR', product: null });
    await see();
    await line('MINE');
    expect([...document.querySelectorAll('.codes li b')].map((x) => x.textContent).sort()).toEqual(['ALL', 'MINE']);
  });

  it('say in words how each stands', async () => {
    await make({ code: 'OPEN', percent: 10 });
    await make({ code: 'SHUT', percent: 10, on: false });
    await make({ code: 'PAST', percent: 10, until: '2020-01-01' });
    await make({ code: 'SPENT', percent: 10 });
    await demo.buy(BUYER, 'SPENT');
    await see();
    const state = async (code: string) => (await line(code)).querySelector('.tag')!.textContent;
    expect([await state('OPEN'), await state('SHUT'), await state('PAST'), await state('SPENT')]).toEqual(['Usable', 'Off', 'Over', 'Used up']);
    expect((await line('SPENT')).textContent).toContain('used 1 of 1');
  });

  it('are switched off and on, which counts at once', async () => {
    await make({ code: 'HALF', percent: 50 });
    const { sent } = await see(), turn = async () => fireEvent.click(within(await line('HALF')).getByRole('switch', { name: 'Code HALF can be used' }));
    await within(await card()).findByText(/counts at once and needs no publish/);
    await turn();
    await screen.findByText('The code does not count any more');
    await waitFor(async () => expect((await line('HALF')).textContent).toContain('Off'));
    await expect(demo.buy(BUYER, 'HALF')).rejects.toThrow();
    await turn();
    await screen.findByText('The code counts now');
    expect(sent('discounts.update')).toEqual([{ code: 'HALF', on: false }, { code: 'HALF', on: true }]);
    await demo.buy(BUYER, 'HALF');
  });

  it('are changed without what somebody else has changed meanwhile, and a new reading takes no typed text away', async () => {
    await make({ code: 'HALF', percent: 50, note: 'Mine' });
    const { sent } = await see();
    await menu('HALF', 'Edit');
    const box = within(await dialog()), uses = box.getByLabelText(/^How many orders can have it/) as HTMLInputElement;
    expect((box.getByLabelText(/^Code/) as HTMLInputElement).readOnly).toBe(true);
    write(uses, '7');
    await demo.env.ok('discounts.update', { code: 'HALF', note: 'Theirs' });
    fireEvent.focus(window);
    await screen.findByText('Theirs');
    expect(uses.value).toBe('7');
    await press('Save');
    await gone();
    expect(sent('discounts.update')).toEqual([{ code: 'HALF', uses: 7 }]);
    expect((await codes())[0]).toMatchObject({ percent: 50, uses: 7, note: 'Theirs' });
  });

  it('change from a percentage to an amount', async () => {
    await make({ code: 'HALF', percent: 50 });
    await see();
    await menu('HALF', 'Edit');
    const box = within(await dialog());
    write(box.getByLabelText(/^Kind of discount/), 'amount');
    write(box.getByLabelText(/^Amount off in USD/), '9');
    await press('Save');
    await gone();
    expect((await codes())[0]).toMatchObject({ percent: null, amount: 900, currency: 'USD' });
  });

  it('are deleted while no order names them; one that an order names is switched off instead', async () => {
    await make({ code: 'FRESH', percent: 50 });
    await make({ code: 'KEPT', percent: 50 });
    await demo.buy(BUYER, 'KEPT');
    const { sent } = await see();
    await menu('FRESH', 'Delete');
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Delete' }));
    await screen.findByText('Code deleted');
    await menu('KEPT', 'Delete');
    expect((await dialog()).textContent).toContain('There are orders with the code KEPT, so it has to stay.');
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Switch it off' }));
    await screen.findByText('The code does not count any more');
    expect(sent('discounts.delete')).toEqual([{ code: 'FRESH' }]);
    expect((await codes()).map((d: any) => [d.code, d.on])).toEqual([['KEPT', false]]);
  });

  it('with which somebody can still pay are switched off instead, and the screen says why, also when it was begun after the question', async () => {
    await make({ code: 'HELD', percent: 50 });
    await demo.begin(BUYER, 'HELD');
    const { sent } = await see();
    await menu('HELD', 'Delete');
    expect((await dialog()).textContent).toContain('Somebody began to pay with the code HELD and can still finish, so it has to stay for now.');
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Switch it off' }));
    await screen.findByText('The code does not count any more');
    await waitFor(async () => expect((await line('HELD')).textContent).toContain('Off'));
    await menu('HELD', 'Delete');
    await screen.findByText(/^Somebody began to pay with this code and can still finish/);
    expect(sent('discounts.delete')).toEqual([]);
    cleanup();
    await make({ code: 'QUICK', percent: 50 });
    await open(demo.env, <Screen />, { route: 'products/guide', meanwhile: async (name) => { if (name === 'discounts.delete') await demo.begin('quick@example.com', 'QUICK'); } });
    await menu('QUICK', 'Delete');
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(document.querySelector('.toast.bad')?.textContent).toMatch(/^Somebody began to pay with this code and can still finish/));
    expect((await codes()).map((d: any) => d.code).sort()).toEqual(['HELD', 'QUICK']);
  });

  it('show who has used them, with the way to each order', async () => {
    await make({ code: 'HALF', percent: 50, uses: 2 });
    const id = await demo.buy(BUYER, 'HALF');
    await demo.begin('unpaid@example.com', 'HALF');
    await demo.buy('else@example.com');
    await see();
    fireEvent.click(within(await line('HALF')).getByRole('button', { name: 'Who used it' }));
    const link = await within(await dialog()).findByRole('link'), row = link.closest('li')!;
    for (const x of ['Order 1', BUYER, '$24.50', 'Test', 'Paid']) expect(row.textContent).toContain(x);
    expect(document.querySelectorAll('.code-orders li')).toHaveLength(1);
    expect(link.getAttribute('href')).toBe(`#/s/demo/orders/${id}`);
  });
});

describe('the link', () => {
  it('that visitors cannot open in the sandbox of a website with a domain has the way to try the code beside it', async () => {
    const env = other = await start();
    (env.platform as any).ports.fetcher = { safeFetch: async (url: string) => ({ ok: true, status: 200, url, headers: {}, body: new TextEncoder().encode(url.endsWith('/token') ? '{"access_token":"t","expires_in":3600}' : '{"webhooks":[],"id":"wh"}') }) };
    await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900 });
    await version(env, '1.0', true);
    await env.ok('paypal.set', { mode: 'sandbox', clientId: 'client-of-sandbox', secret: 'SandboxSecret-0123456789' });
    await env.ok('discounts.create', { code: 'HALF', percent: 50, product: 'guide' });
    const TRY = /open the test address in the card “PayPal”/;
    await see(undefined, env);
    await within(await card()).findByText('Each code has its private link here as soon as the product is on sale.');
    expect(within(await line('HALF')).queryByRole('button', { name: 'Copy the link' })).toBeNull();
    cleanup();
    await env.ok('products.set', { id: 'guide', onSale: true });
    await see(undefined, env);
    within(await line('HALF')).getByRole('button', { name: 'Copy the link' });
    expect(within(await card()).queryByText(TRY)).toBeNull(); // without a domain, on one's own computer, it opens
    cleanup();
    await env.ok('site.domains.add', { domain: 'shop.example.com' });
    await see(undefined, env);
    await within(await card()).findByText(TRY);
    await press('New code');
    write(within(await dialog()).getByLabelText(/^Percent off/), '100');
    await press('Create');
    await screen.findByText('Your code is ready');
    within(await dialog()).getByText(TRY);
  });
});

describe('who sees codes', () => {
  it.each(['content', 'design'] as const)('the right %s gets neither codes nor an error on the screen Products', async (scope) => {
    await make({ code: 'SECRET-1', percent: 50 });
    const { sent } = await see(person('Cleo', [scope]));
    await screen.findByRole('heading', { name: 'Versions' });
    await screen.findByRole('heading', { name: 'What buyers can read' });
    expect(screen.queryByRole('heading', { name: 'Discount codes' })).toBeNull();
    expect(document.body.textContent).not.toContain('SECRET-1');
    expect(document.querySelector('.note.bad, .toast.bad')).toBeNull();
    expect(sent('discounts.list')).toEqual([]);
  });

  it('the right Publish makes them, and reads the one of an order', async () => {
    await see(person('Pia', ['publish']));
    within(await card()).getByRole('button', { name: 'New code' });
    cleanup();
    await make({ code: 'HALF', percent: 50 });
    await seeOrder(await demo.buy(BUYER, 'HALF'), person('Pia', ['publish']));
    expect((await one()).textContent).toContain('$49.00, less $24.50 with the code HALF');
  });

  it.each(['content', 'design'] as const)('the right %s reads what an order has cost and that it had a code, but not which', async (scope) => {
    await make({ code: 'SECRET-1', percent: 50 });
    await make({ code: 'SECRET-2', percent: 100 });
    const half = await demo.buy(BUYER, 'SECRET-1'), free = await demo.buy(BUYER, 'SECRET-2');
    await seeOrder(half, person('Cleo', [scope]));
    for (const x of ['$24.50', '$49.00, less $24.50 with a discount code']) expect((await one()).textContent).toContain(x);
    // Paid with PayPal and not added by hand, though this right does not read the id of the order there.
    expect((await one()).textContent).toContain('Practice PayPal');
    expect((await one()).textContent).not.toContain('Added by hand');
    expect(document.body.textContent).not.toContain('SECRET-');
    cleanup();
    await seeOrder(free, person('Cleo', [scope]));
    // Still told from one that was added by hand, and nobody asks PayPal about it.
    for (const x of ['$49.00, less $49.00 with a discount code', 'Free with a code']) expect((await one()).textContent).toContain(x);
    for (const x of ['Added by hand', 'Ask PayPal again']) expect((await one()).textContent).not.toContain(x);
    expect(document.body.textContent).not.toContain('SECRET-');
  });
});

describe('an order or an unfinished purchase with a code', () => {
  it('shows the price before, the discount and the code beside the amount', async () => {
    await make({ code: 'HALF', percent: 50 });
    await seeOrder(await demo.buy(BUYER, 'HALF'));
    const order = await one();
    for (const x of ['$24.50', '$49.00, less $24.50 with the code HALF', 'The money is there', 'Practice PayPal']) expect(order.textContent).toContain(x);
    for (const name of ['Refund', 'Ask PayPal again']) within(order).getByRole('button', { name });
  });

  it('that was free has no refund and nothing to ask PayPal, was not added by hand, and does not say that money came', async () => {
    await make({ code: 'TEAM', percent: 100 });
    const id = await demo.buy(BUYER, 'TEAM');
    expect([...demo.paypal.orders]).toEqual([]);
    await seeOrder(id);
    const order = await one();
    for (const x of ['$0.00', '$49.00, less $49.00 with the code TEAM', 'Free with a code', 'There was nothing to pay, and the buyer has the download.']) expect(order.textContent).toContain(x);
    for (const x of ['Added by hand', 'The money is there', 'Practice PayPal']) expect(order.textContent).not.toContain(x);
    for (const name of ['Refund', 'Ask PayPal again']) expect(within(order).queryByRole('button', { name })).toBeNull();
    within(order).getByRole('button', { name: 'Send the link again' });
  });

  it('is told from one that was added by hand, whatever PayPal the website has', async () => {
    await make({ code: 'TEAM', percent: 100 });
    const free: Order = await demo.env.ok('orders.get', { id: await demo.buy(BUYER, 'TEAM') }), gift: Order = await demo.env.ok('orders.add', { product: 'guide', email: BUYER, amount: 0, send: false });
    expect([free, { ...free, mode: 'live' as const }, gift, { ...gift, mode: 'manual' as const }].map(byHand)).toEqual([false, false, true, true]);
    await seeOrder(gift.id);
    expect((await one()).textContent).toContain('Added by hand');
    expect((await one()).textContent).not.toContain('The money is there');
  });

  it.each([['used', 'Code used up', 'The discount code was used up before this buyer paid. No money was taken.'], ['held', 'Code used up', 'somebody else was paying with its last use'],
    ['over', 'Code over', 'The discount code had ended'], ['unknown', 'Code not valid any more', 'switched off, changed or deleted']])('whose code counted no more (%s) says so, in the list too', async (why, tag, means) => {
    await make({ code: 'HALF', percent: 50 });
    const { id } = await demo.begin(BUYER, 'HALF');
    demo.env.platform.site('demo').db.run("UPDATE orders SET status='launch_over', code_gone=? WHERE id=?", why, id);
    await seeOrder(`unfinished/${id}`);
    const order = (await screen.findByRole('heading', { level: 2, name: 'Unfinished purchase' })).closest('article')!;
    expect(order.textContent).toContain(tag);
    expect(order.textContent).toContain(means);
    const list = await waitFor(() => { const x = document.querySelector<HTMLElement>('.inbox-r'); expect(x).not.toBeNull(); return x!; });
    expect(list.textContent).toContain(tag);
    expect(`${order.textContent}${list.textContent}`).not.toMatch(/launch price/i);
  });
});
