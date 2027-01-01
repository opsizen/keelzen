// The screen Products in front of the server and a practice PayPal: the way from nothing to a product on sale, prices, versions with their files, the page with the button, the account at
// PayPal, what each role gets, and that a website that sells nothing shows none of it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { DEEDS } from '../src/lib/log';
import { navGroups } from '../src/lib/nav';
import { useRoute } from '../src/lib/router';
import { amountIn, moneyIn } from '../src/lib/shop';
import { Home, useDays } from '../src/screens/Home';
import Menus from '../src/screens/Menus';
import Palette from '../src/screens/Palette';
import Products from '../src/screens/Products';
import Settings from '../src/screens/Settings';
import { ReleaseDialog } from '../src/screens/Versions';
import { useSite } from '../src/lib/session';
import { ApiError } from '../src/lib/api';
import { open, person, start, type Env } from './server';
import { shop, version, type Shop } from './selling';
import { press, stage, write } from './stage';

const [registry] = Object.values(import.meta.glob<{ listCommands: () => { name: string; write: boolean; scope: string }[] }>('../../src/commands/registry.ts'));
const Screen = () => <Products id={useRoute().parts[3]} />;
let demo: Shop | undefined, env: Env | undefined;
afterEach(async () => { cleanup(); vi.unstubAllGlobals(); await demo?.close(); env?.close(); demo = env = undefined; });

const dialog = async () => screen.findByRole('dialog');
const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const card = async (name: string) => (await screen.findByRole('heading', { name })).closest('section')!;
const step = async (name: string) => (await screen.findByText(name, { selector: '.shop-steps b' })).closest('li')!;
const begin = async (name: string) => fireEvent.click(within(await step(name)).getByRole('button', { name: 'Start' }));
const product = () => demo!.env.ok('products.get', { id: 'guide' });

describe('a website that sells nothing', () => {
  it('has the menu that it had, and with a product a group for it after the first one', () => {
    const groups = (sells: boolean, may = (_: string) => true) => navGroups(may, [], sells).map((g) => [g.id, g.items.map((x) => x.id)]);
    expect(groups(false).map(([id]) => id)).toEqual(['daily', 'content', 'website', 'manage']);
    expect(JSON.stringify(groups(false))).not.toMatch(/orders|products/);
    expect(groups(true).slice(0, 2).map(([id]) => id)).toEqual(['daily', 'shop']);
    expect(groups(true)[1]).toEqual(['shop', ['orders', 'products']]);
    expect(groups(true).filter(([id]) => id !== 'shop')).toEqual(groups(false));
    // Whoever writes texts sees the orders, and has nothing to do at the products.
    expect(groups(true, (cmd) => cmd === 'orders.list')).toEqual([['shop', ['orders']]]);
  });

  it('shows the way to sell in the search and in the settings, only to whoever may, and no longer when there is a product', async () => {
    const may = { answers: { 'products.set': {}, 'orders.list': { orders: [], total: 0, counts: {} } } };
    const found = async (more: object) => { stage(<Palette site="demo" types={[]} onClose={() => {}} onAccount={() => {}} />, { ...may, ...more }); write(await screen.findByRole('combobox'), 'paypal'); const at = screen.queryByText('Sell a download'); cleanup(); return !!at; };
    expect([await found({}), await found({ products: 1 }), await found({ without: ['products.set'] })]).toEqual([true, false, false]);
    const offered = async (more: object) => { stage(<Settings />, { ...may, ...more }); await screen.findAllByRole('heading', { level: 1 }); const at = screen.queryByRole('link', { name: 'Sell a download' })?.getAttribute('href'); cleanup(); return at; };
    expect([await offered({}), await offered({ products: 1 }), await offered({ without: ['products.set'] })]).toEqual(['#/s/demo/products', undefined, undefined]);
  });

  it('has no switch for refunds in its settings', async () => {
    env = await start();
    const { sent } = await open(env, <Settings />, { route: 'settings' });
    await screen.findByRole('link', { name: 'Sell a download' });
    expect([screen.queryByRole('switch', { name: /Give refunds/ }), sent('shop.get')]).toEqual([null, []]);
  });

  it('asks nothing about orders on the home screen', async () => {
    env = await start();
    await env.ok('publish', {});
    const { sent } = await open(env, <Home />);
    await screen.findByRole('heading', { name: /requests/i });
    expect(screen.queryByRole('heading', { name: 'Orders' })).toBeNull();
    expect(sent('orders.list')).toEqual([]);
  });

  it('gets its first product with a name and a price', async () => {
    env = await start();
    const { sent } = await open(env, <Screen />, { route: 'products' });
    await press('Create');
    await screen.findByText(/needed|required|fill/i, { selector: '.err' });
    write(screen.getByLabelText(/^Name/), 'Repair guide');
    write(screen.getByLabelText(/^Price in USD/), '49.00');
    await press('Create');
    await step('Connect PayPal');
    expect(sent('products.set')).toEqual([{ id: 'repair-guide', name: 'Repair guide', currency: 'USD', price: 4900 }]);
    expect(location.hash).toBe('#/s/demo/products/repair-guide');
    // Without a PayPal the list has email too, which nobody should find out about last.
    expect([...document.querySelectorAll('.shop-steps b')].map((x) => x.textContent)).toEqual(['Connect PayPal', 'Release a version with a file', 'Set up email', 'Put it on sale', 'Put the button on a page']);
  });
});

describe('the way to a sale', () => {
  it('goes step by step from a file to the button on a page', async () => {
    demo = await shop({ ready: false });
    const { sent } = await open(demo.env, <Screen />, { route: 'products/guide' });
    await screen.findByText('This is a test. No real money moves.');
    expect(within(await step('Put it on sale')).queryByRole('button')).toBeNull(); // not before there is something to download
    await begin('Release a version with a file');
    const box = within(await dialog());
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['the guide'], 'guide.pdf')] } });
    await box.findByText('guide.pdf');
    await waitFor(() => expect(sent('products.versions.upload').at(-1)).toMatchObject({ done: true }));
    write(box.getByLabelText(/^What is new/), 'The first one.');
    await press('Save');
    await gone();
    await begin('Release a version with a file');
    await within(await dialog()).findByText('There is nobody yet who would get an email about it.');
    expect((await dialog()).textContent).not.toContain('This time none does.');
    await press('Release');
    await gone();
    await begin('Put it on sale');
    await screen.findByText('It is on sale now');
    await begin('Put the button on a page');
    await within(await dialog()).findByText(/new section at the end of the page/);
    await press('Add');
    await screen.findByText('Added to the page. Publish it, and visitors see it.');
    expect(await product()).toMatchObject({ onSale: true, inDraft: ['/'], pages: [], missing: ['page', 'practice'] });
    await step('Publish the page with the button');
    expect((await demo.env.ok('products.versions.list', { product: 'guide' })).versions).toMatchObject([{ version: '1.0', status: 'released', notes: 'The first one.' }]);
  });

  it('says who can do a step that this person may not', async () => {
    env = await start();
    await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900 });
    await open(env, <Screen />, { me: person('Pia', ['publish']), route: 'products/guide' });
    expect((await step('Connect PayPal')).textContent).toContain('Needs the right “Admin”.');
    expect(within(await step('Connect PayPal')).queryByRole('button')).toBeNull();
    expect(within(await step('Release a version with a file')).getByRole('button', { name: 'Start' })).toBeTruthy(); // and goes on with what they can do
  });
});

describe('prices', () => {
  it('count at once, which the form says, with a launch price and how many of its places are taken', async () => {
    demo = await shop();
    const { sent } = await open(demo.env, <Screen />, { route: 'products/guide' }), form = within(await card('Name and prices'));
    form.getByText(/live at once and needs no publish/);
    fireEvent.click(form.getByRole('switch', { name: /Launch price for the first buyers/ }));
    write(form.getByLabelText(/^Launch price in USD/), '59');
    write(form.getByLabelText(/^Places at this price/), '2');
    write(form.getByLabelText(/^Price of a renewal in USD/), '19.50');
    write(form.getByLabelText(/^Months of new versions/), '6');
    await screen.findByText(/It counts at once after you save/);
    await press('Save');
    await form.findByText('The launch price has to be lower than the normal price.');
    write(form.getByLabelText(/^Launch price in USD/), '29');
    await press('Save');
    await screen.findByText('Saved, and live already');
    expect(sent('products.set').at(-1)).toEqual({ id: 'guide', currency: 'USD', price: 4900, renewalPrice: 1950, updateMonths: 6, launch: { price: 2900, places: 2 } });
    await demo.buy();
    cleanup();
    await open(demo.env, <Screen />, { route: 'products/guide' });
    await screen.findByText('1 of 2 are taken.');
    expect((await product()).now.price).toBe(2900);
  });

  it('keep an amount for a renewal that is the same as the price when only the price changes, and an empty field follows the price', async () => {
    demo = await shop();
    await demo.env.ok('products.set', { id: 'guide', renewalPrice: 4900 });
    const { sent } = await open(demo.env, <Screen />, { route: 'products/guide' }), form = within(await card('Name and prices'));
    const field = (name: RegExp) => form.getByLabelText(name) as HTMLInputElement, save = async (n: number) => { await press('Save'); await waitFor(() => expect(sent('products.set')).toHaveLength(n)); await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()); };
    expect(field(/^Price of a renewal in USD/).value).toBe('49');
    write(field(/^Price in USD/), '59');
    await save(1);
    expect(sent('products.set').at(-1)).toMatchObject({ price: 5900, renewalPrice: 4900 });
    expect(await product()).toMatchObject({ price: 5900, renewalPrice: 4900 });
    write(field(/^Price of a renewal in USD/), '');
    await save(2);
    write(field(/^Price in USD/), '69');
    await save(3);
    expect(field(/^Price of a renewal in USD/).value).toBe('');
    expect(await product()).toMatchObject({ price: 6900, renewalPrice: 6900 });
  });

  it('that somebody else changed meanwhile are not overwritten in silence', async () => {
    demo = await shop();
    await open(demo.env, <Screen />, { route: 'products/guide' });
    write(within(await card('Name and prices')).getByLabelText(/^Price in USD/), '55');
    await demo.env.ok('products.set', { id: 'guide', price: 6000 });
    fireEvent.focus(window);
    await screen.findByText(/Somebody else changed this in the meantime/);
    expect((screen.getByLabelText(/^Price in USD/) as HTMLInputElement).value).toBe('55');
  });

  it('are read as people write them', () => {
    expect(['49', '49.5', '49,50', '$1,900', '1.900,00', '1,900.00', '1 900', '0,99'].map((x) => amountIn(x, 'USD'))).toEqual([4900, 4950, 4950, 190000, 190000, 190000, 190000, 99]);
    expect(['', 'forty', '-5', '49.999.1', '1.2.3'].map((x) => amountIn(x, 'USD'))).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect([amountIn('4900', 'JPY'), amountIn('49.5', 'JPY')]).toEqual([4900, undefined]);
    expect([moneyIn('en', 4900, 'USD'), moneyIn('de', 4900, 'EUR').replace(/\s/, ' '), moneyIn('ja', 4900, 'JPY')]).toEqual(['$49.00', '49,00 €', '￥4,900']);
  });
});

describe('versions', () => {
  it('go on after the connection broke for long, with the notes that were typed', async () => {
    demo = await shop();
    let broken = true;
    const { sent } = await open(demo.env, <Screen />, { route: 'products/guide', meanwhile: (name) => { if (broken && name === 'products.versions.upload') throw new ApiError({ code: 'network', message: 'no connection' }); } });
    await press('New version');
    const box = within(await dialog());
    write(box.getByLabelText(/^Version/), '1.1');
    write(box.getByLabelText(/^What is new/), 'Two new chapters.');
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['more'], 'guide.pdf')] } });
    await act(() => vi.advanceTimersByTimeAsync(40_000)); // five new tries, each after a longer wait
    vi.useRealTimers();
    await box.findByText(/The connection broke/);
    expect(sent('products.versions.upload')).toHaveLength(6);
    broken = false;
    await press('Go on');
    await waitFor(() => expect(box.queryByText(/The connection broke/)).toBeNull());
    await waitFor(async () => expect((await demo!.env.ok('products.versions.list', { product: 'guide' })).versions.find((v: any) => v.version === '1.1')?.files).toHaveLength(1));
    expect((box.getByLabelText(/^What is new/) as HTMLTextAreaElement).value).toBe('Two new chapters.');
  });

  it('are released after a question that says how many buyers get an email, or to nobody, and withdrawn', async () => {
    demo = await shop();
    await demo.buy();
    await demo.buy('second@example.com');
    await version(demo.env, '1.1');
    await version(demo.env, '1.2');
    const { sent } = await open(demo.env, <Screen />, { route: 'products/guide' });
    const ask = async (name: string) => fireEvent.click(within((await screen.findByText(name, { selector: '.versions b' })).closest('li')!).getByRole('button', { name: 'Release' }));
    await ask('1.1');
    let box = within(await dialog());
    await box.findByText('Yes, 2 buyers get an email');
    // A hint while nobody is written to, which stops nothing.
    const hint = () => !!box.queryByText('Buyers read on the page of their order that an email comes with a new version. This time none does.'), seen = [hint()];
    for (const choice of [/No, write to nobody/, /Yes, 2 buyers/, /No, write to nobody/]) { fireEvent.click(box.getByLabelText(choice)); seen.push(hint()); }
    expect(seen).toEqual([false, true, false, true]);
    await press('Release');
    await gone();
    await ask('1.2');
    box = within(await dialog());
    await box.findByText('Yes, 2 buyers get an email');
    await press('Release and write to 2 buyers');
    await gone();
    expect(sent('products.versions.release').map((x) => x.notify)).toEqual([false, true]);
    await press('More for 1.2');
    await press('Withdraw');
    expect((await dialog()).textContent).toContain('Nobody can download it any more');
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Withdraw' }));
    await screen.findByText('Version withdrawn');
    expect((await demo.env.ok('products.versions.list', { product: 'guide' })).versions.find((v: any) => v.version === '1.2').status).toBe('withdrawn');
  });
});

describe('the question before a release', () => {
  it('speaks of no promise while email does not reach buyers, because their page makes none then', async () => {
    const v = { version: '1.1', status: 'draft', releasedAt: null, notes: '', files: [], uploads: [], emails: { next: 2, sent: 0, waiting: 0, failed: 0 } } as never, said: boolean[] = [];
    for (const noEmail of [null, 'off']) {
      stage(<ReleaseDialog product={{ id: 'guide', noEmail } as never} version={v} onClose={() => {}} />, { answers: { 'products.versions.list': { versions: [v] } } });
      fireEvent.click(await screen.findByLabelText(/No, write to nobody/));
      said.push(!!screen.queryByText(/This time none does/));
      cleanup();
    }
    expect(said).toEqual([true, false]);
  });
});

describe('PayPal', () => {
  it('is connected by an admin; a wrong secret is said in words, and the secret never comes back', async () => {
    env = await start();
    await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900 });
    await open(env, <Screen />, { route: 'products/guide' });
    await press('Connect PayPal');
    const box = within(await dialog());
    write(box.getByLabelText(/^Client ID/), 'client-of-sandbox');
    write(box.getByLabelText(/^Secret/), 'SandboxSecret-0123456789');
    // PayPal itself is not there in a test: what the server answers when PayPal does not know them.
    (env.platform as any).ports.fetcher = { safeFetch: async (url: string) => ({ ok: false, status: 401, url, headers: {}, body: new TextEncoder().encode('{"error":"invalid_client","error_description":"Client Authentication failed"}') }) };
    await press('Connect');
    await box.findByText(/PayPal does not know this client ID with this secret/);
    (env.platform as any).ports.fetcher = { safeFetch: async (url: string) => ({ ok: true, status: 200, url, headers: {}, body: new TextEncoder().encode(url.endsWith('/token') ? '{"access_token":"t","expires_in":3600}' : '{"webhooks":[],"id":"wh"}') }) };
    await press('Connect');
    await gone();
    await screen.findByText('Test (sandbox)');
    await screen.findByText(/PayPal runs in its sandbox/);
    await screen.findByText('Stored, never shown');
    expect(document.body.innerHTML).not.toContain('SandboxSecret');
    await press('Test the connection');
    await screen.findByText('PayPal answers. The connection works.');
  });

  it('that is live sells nothing while Cloudflare writes only to confirmed addresses, and the screen says how buyers get their email', async () => {
    env = await start();
    const ports = (env.platform as any).ports;
    ports.fetcher = { safeFetch: async (url: string) => ({ ok: true, status: 200, url, headers: {}, body: new TextEncoder().encode(url.endsWith('/token') ? '{"access_token":"t","expires_in":3600}' : '{"webhooks":[],"id":"wh"}') }) };
    ports.email = { mailer: { send: async () => undefined } };
    await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900 });
    await version(env, '1.0', true);
    await env.ok('notifications.set', { provider: 'cloudflare', from: 'Demo <shop@example.com>', to: ['owner@example.com'] });
    await env.ok('paypal.set', { mode: 'live', clientId: 'client-of-live', secret: 'LiveSecret-0123456789' });
    await open(env, <Screen />, { route: 'products/guide' });
    expect((await step('Set up email')).textContent).toMatch(/Cloudflare may write only to addresses that are confirmed in your account.*Workers Paid plan.*Resend/);
    expect(within(await step('Set up email')).getByRole('link', { name: 'Start' }).getAttribute('href')).toBe('#/s/demo/forms');
    fireEvent.click(screen.getByRole('switch', { name: /Not on sale/ }));
    await screen.findByText(/In the email settings, tick that the account has the Workers Paid plan, or choose Resend/);
    expect((await env.ok('products.get', { id: 'guide' })).onSale).toBe(false);
    cleanup();

    await env.ok('notifications.set', { anyRecipient: true });
    await open(env, <Screen />, { route: 'products/guide' });
    expect((await step('Set up email')).className).toBe('done');
    fireEvent.click(screen.getByRole('switch', { name: /Not on sale/ }));
    await screen.findByRole('switch', { name: /Visitors can buy/ });
    cleanup();

    // Taken back later: the switch does not say that visitors can buy.
    await env.ok('notifications.set', { anyRecipient: false });
    await open(env, <Screen />, { route: 'products/guide' });
    await screen.findByRole('switch', { name: /On sale, but nobody can buy until email reaches buyers/ });
  });
});

describe('what buyers can read', () => {
  it('is the contact and the pages as they are published, each with the way to where it is set', async () => {
    demo = await shop();
    const { ok } = demo.env;
    const rows = async () => {
      await open(demo!.env, <Screen />, { route: 'products/guide' });
      const box = await card('What buyers can read'), all = [...box.querySelectorAll('dl>div')].map((x) => [...x.children].map((y) => y.textContent)), ways = [...box.querySelectorAll('a')].map((a) => a.getAttribute('href'));
      expect(box.textContent).toContain('You can sell without it.');
      cleanup();
      return { all, ways };
    };
    const names = ['Contact address', 'Privacy page', 'Page with your terms'], places = ['Hours & contact', 'Settings: Pages', 'Settings: Pages'], say = (...now: string[]) => now.map((x, i) => [names[i], x, places[i]]);
    expect(await rows()).toEqual({ all: say('not chosen yet', 'not chosen yet', 'not chosen yet'), ways: ['#/s/demo/business', '#/s/demo/settings/pages', '#/s/demo/settings/pages'] });
    await ok('pages.create', { id: 'privacy', slug: 'privacy', title: 'Privacy' });
    await ok('site.update', { patch: { business: { email: 'hello@example.com' }, legal: { privacy: 'privacy' } } });
    expect((await rows()).all).toEqual(say('Chosen, but not published yet', 'Chosen, but not published yet', 'not chosen yet'));
    await ok('publish', {});
    expect((await rows()).all).toEqual(say('hello@example.com', 'Privacy', 'not chosen yet'));
  });
});

describe('the page where buyers get their downloads again', () => {
  const NAME = 'Get my downloads again', LONG = '/_kz/shop/downloads';
  /** What the card shows: the address, what it copies, where the link opens, and its text. */
  const shown = async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
    const box = await card(NAME), copy = await within(box).findByRole('button', { name: 'Copy the address' }), link = (name: string) => within(box).getByRole('link', { name }).getAttribute('href');
    await act(async () => { fireEvent.click(copy); });
    return { address: box.querySelector('code')!.textContent, copied, opens: link('Open the page'), menus: link('Put it into a menu or the footer'), text: box.textContent!, box };
  };

  it('has a card with its full address to copy, a link that opens it and the way to the footer', async () => {
    demo = await shop();
    await open(demo.env, <Screen />, { route: 'products/guide' });
    const url = 'https://demo.test/my-downloads', now = await shown();
    expect(now).toMatchObject({ address: url, copied: [url], opens: url, menus: '#/s/demo/menus/footer' });
    expect(now.text).toContain('get the links of all their paid orders by email');
    expect(now.text).not.toMatch(/long address|not set up/);
    cleanup();
    await demo.env.ok('site.domains.add', { domain: 'www.example.com' });
    await demo.env.ok('site.update', { patch: { primaryDomain: 'www.example.com' } });
    await open(demo.env, <Screen />, { route: 'products/guide' });
    expect((await shown()).address).toBe('https://www.example.com/my-downloads');
  });

  it('says why its address is the long one when a page of the website has the easy one, and the menu stores the long one too', async () => {
    demo = await shop();
    const { ok } = demo.env;
    await ok('pages.create', { id: 'own', slug: 'my-downloads', title: 'Price lists' });
    await ok('publish', {});
    await open(demo.env, <Screen />, { route: 'products/guide' });
    const url = `https://demo.test${LONG}`, now = await shown();
    expect(now).toMatchObject({ address: url, copied: [url], opens: url });
    expect(now.text).toContain('A page or a redirect of your website is at /my-downloads, so this is the long address.');
    cleanup();

    await open(demo.env, <Menus />, { route: 'menus/footer' });
    await press('Add an item');
    const link = () => screen.getByRole('combobox', { name: 'Link' });
    write(link(), 'my downloads');
    fireEvent.click(await screen.findByRole('option', { name: new RegExp(NAME) }));
    await press('Save');
    await waitFor(async () => expect((await ok('menus.list')).menus).toMatchObject([{ name: 'footer', items: [{ label: NAME, href: LONG }] }]));
    expect((await ok('validate')).errors.filter((x: any) => x.code === 'broken_link')).toEqual([]);
  });

  it.each(['before the screen opens', 'while the screen is open, before the page is chosen', 'after the page is chosen, before the menu is saved', 'after the menu is saved'])('is what the footer opens after a publish that also brings a redirect from the easy address, which was saved %s', async (when) => {
    demo = await shop();
    const { ok } = demo.env;
    /** As a visitor; the Request of happy-dom takes no host, as in a browser, so it is set afterwards. */
    const visit = async (path: string): Promise<Response> => { const req = new Request(`http://demo.test${path}`); req.headers.set('host', 'demo.test'); return (demo!.env as any).app.request(req); };
    await ok('pages.create', { id: 'contact', slug: 'contact', title: 'Contact' });
    /** In another tab: this screen does not hear of it. */
    const redirect = async (now: string) => { if (when.startsWith(now)) await ok('redirects.set', { from: '/my-downloads', to: '/contact' }); };

    await redirect('before the screen');
    await open(demo.env, <Menus />, { route: 'menus/footer' });
    await press('Add an item');
    write(screen.getByRole('combobox', { name: 'Link' }), 'my downloads');
    const option = await screen.findByRole('option', { name: new RegExp(NAME) });
    await redirect('while');
    fireEvent.click(option);
    await redirect('after the page');
    await press('Save');
    await waitFor(async () => expect((await ok('menus.list')).menus).toMatchObject([{ name: 'footer', items: [{ label: NAME, href: LONG }] }]));
    await redirect('after the menu');
    await ok('publish', {});

    const short = await visit('/my-downloads');
    expect([short.status, short.headers.get('location')]).toEqual([301, '/contact']);
    const href = new RegExp(`<a href="([^"]*)">${NAME}</a>`).exec(await (await visit('/')).text())![1]!, page = await visit(href);
    expect([href, page.status]).toEqual([`${LONG}?lang=en`, 200]);
    expect(await page.text()).toMatch(/<form[^>]*>[^]*name="email"/);
  });

  it('opens in German from the footer of a website whose main language is German, whatever the browser speaks, and in English from the English pages', async () => {
    demo = await shop({ locales: ['de', 'en'] });
    const { ok } = demo.env;
    const visit = async (path: string): Promise<string> => { const req = new Request(`http://demo.test${path}`); for (const [k, v] of [['host', 'demo.test'], ['accept-language', 'en']]) req.headers.set(k!, v!); return (await (demo!.env as any).app.request(req)).text(); };
    await open(demo.env, <Menus />, { route: 'menus/footer' });
    await press('Add an item');
    write(screen.getByRole('combobox', { name: 'Link' }), 'downloads');
    const option = await waitFor(() => screen.getAllByRole('option').find((x) => x.textContent!.includes(LONG))!), name = option.querySelector('b')!.textContent!;
    expect(name).not.toBe(NAME);
    fireEvent.click(option);
    await press('Save');
    await waitFor(async () => expect((await ok('menus.list')).menus).toMatchObject([{ name: 'footer', locale: 'de', items: [{ label: name, href: LONG }] }]));
    await ok('publish', {});
    for (const [at, lang] of [['/', 'de'], ['/en', 'en']] as const) {
      const footer = /<footer[^]*<\/footer>/.exec(await visit(at))![0], href = /href="([^"]*shop\/downloads[^"]*)"/.exec(footer)![1]!;
      expect([href, /<html lang="(\w+)"/.exec(await visit(href))![1]], at).toEqual([`${LONG}?lang=${lang}`, lang]);
    }
  });

  it('says that it cannot send anything while email is not set up, with the way there for whoever may do it', async () => {
    env = await start();
    await env.ok('products.set', { id: 'guide', name: 'Repair guide', currency: 'USD', price: 4900 });
    await open(env, <Screen />, { route: 'products/guide' });
    const { box, text } = await shown();
    expect(text).toContain('Email is not set up, so this page cannot send the links.');
    expect(within(box).getByRole('link', { name: 'Set up email' }).getAttribute('href')).toBe('#/s/demo/forms');
    cleanup();
    await open(env, <Screen />, { me: person('Pia', ['publish']), route: 'products/guide' });
    const theirs = await shown();
    expect([within(theirs.box).queryByRole('link', { name: 'Set up email' }), theirs.text.includes('Needs the right “Admin”.')]).toEqual([null, true]);
  });
});

describe('a product that nobody has bought', () => {
  it('is deleted after a question that names the pages with its price', async () => {
    demo = await shop();
    await open(demo.env, <Screen />, { route: 'products/guide' });
    await press('Delete this product');
    expect((await dialog()).textContent).toMatch(/Its price and button then go from \S+ too/);
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Delete' }));
    await screen.findByText('Your first product');
    expect((await demo.env.ok('products.list')).products).toEqual([]);
  });

  it('stays while somebody can still pay for it, and the screen does not say that it was bought', async () => {
    demo = await shop();
    const { pay } = await demo.begin(), refused = async () => {
      await open(demo!.env, <Screen />, { route: 'products/guide' });
      await press('Delete this product');
      fireEvent.click(within(await dialog()).getByRole('button', { name: 'Delete' }));
      const said = await waitFor(() => { const x = document.querySelector('.toast.bad'); expect(x).not.toBeNull(); return x!.textContent; });
      cleanup();
      return said;
    };
    expect(await refused()).toMatch(/^Somebody began to pay for this product and can still finish/);
    await pay();
    expect(await refused()).toMatch(/^Somebody has bought this product/);
  });
});

describe('the switch for refunds in the settings', () => {
  const lever = async () => await screen.findByRole('switch', { name: /^Give refunds/ }) as HTMLInputElement, now = async () => { const { refunds } = await demo!.env.ok('shop.get'); return { refunds }; };

  it('is there once there is a product, turns both ways, counts at once and leaves nothing to save', async () => {
    demo = await shop();
    const { sent } = await open(demo.env, <Settings />, { me: person('Pia', ['publish']), route: 'settings/sell' }), box = (await lever()).closest('section')!;
    expect([box.querySelector('h2')!.textContent, screen.queryByRole('link', { name: 'Sell a download' }), (await lever()).checked]).toEqual(['Sell a download', null, true]);
    for (const x of ['Refunds are on: you can refund every paid order.', 'The switch counts at once, without publishing.']) expect(box.textContent).toContain(x);
    fireEvent.click(await lever());
    await within(box).findByText(/^Refunds are off: buyers read “All sales are final\. No refunds\.”/);
    expect([(await lever()).checked, await now()]).toEqual([false, { refunds: false }]);
    fireEvent.click(await lever());
    await within(box).findByText(/^Refunds are on/);
    expect([(await lever()).checked, await now(), sent('shop.set')]).toEqual([true, { refunds: true }, [{ refunds: false }, { refunds: true }]]);
    expect([sent('site.update'), screen.queryByRole('button', { name: 'Save' })]).toEqual([[], null]);
  });

  it('shows how it stands, and which right it needs, to whoever may not turn it', async () => {
    demo = await shop();
    await demo.env.ok('shop.set', { refunds: false });
    await open(demo.env, <Settings />, { me: person('Cleo', ['content']), route: 'settings' });
    expect([(await lever()).checked, (await lever()).disabled]).toEqual([false, true]);
    expect((await lever()).closest('section')!.textContent).toMatch(/Refunds are off.*Needs the right “Publish”\./);
  });
});

describe('who may do what', () => {
  it('the role Publish gets prices, versions and the sale, and nothing of the PayPal connection', async () => {
    demo = await shop();
    const { sent } = await open(demo.env, <Screen />, { me: person('Pia', ['publish']), route: 'products/guide' });
    await card('Versions');
    for (const name of ['New version', 'New product', 'Put it on a page']) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect((screen.getByLabelText(/^Price in USD/) as HTMLInputElement).closest('fieldset')!.disabled).toBe(false);
    expect(document.body.textContent).not.toMatch(/Client ID|Test the connection/);
    expect(sent('paypal.get')).toEqual([]);
  });

  it('the role Content gets no button for a price or a release', async () => {
    demo = await shop();
    await version(demo.env, '1.1');
    await open(demo.env, <Screen />, { me: person('Cleo', ['content']), route: 'products/guide' });
    await card('Versions');
    expect((screen.getByLabelText(/^Price in USD/) as HTMLInputElement).closest('fieldset')!.disabled).toBe(true);
    for (const name of ['New version', 'New product', 'Release', 'Connect PayPal']) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByRole('button', { name: /^More for/ })).toBeNull();
  });
});

describe('the list of what happened', () => {
  it('has a sentence for every command of selling that changes something', async () => {
    const all = (await registry!()).listCommands().filter((c) => c.write && /^(products|discounts|orders|paypal|shop)\./.test(c.name)).map((c) => c.name);
    expect(all.length).toBeGreaterThan(10);
    expect(Object.keys(DEEDS).sort()).toEqual(all.sort());
  });

  it('says that somebody changed a price, which leaves no trace in the draft', async () => {
    demo = await shop();
    await demo.env.run('products.set', { id: 'guide', price: 5900 }, person('Dana'));
    const Days = () => { useSite(); return <ul>{useDays().flatMap((x) => x.told.map((told, i) => <li key={x.at + told.k + i}>{told.k}</li>))}</ul>; };
    await open(demo.env, <Days />);
    await screen.findAllByText('log.shop.product');
  });
});
