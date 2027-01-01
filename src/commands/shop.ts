// Selling: products, the account at PayPal, and the orders. What a product costs is no part of the draft: the server charges it, so it counts at once and no undo touches it.
import { z } from 'zod';
import { define, o, widerScope, type RunCtx, type SlowCtx } from './registry.js';
import { sayCall } from '../core/calls.js';
import { csvOf } from '../core/csv.js';
import { CURRENCIES, amountValue, takesCurrency } from '../core/currency.js';
import { today } from '../core/dates.js';
import { codeOf, isFree, removeDiscountsOf } from '../core/discounts.js';
import { fail } from '../core/errors.js';
import { hasScope } from '../core/instance.js';
import type { LiveMode } from '../core/paypal.js';
import { dropExpired, hasReleased, removeVersionsOf } from '../core/shop-files.js';
import { loadPublished } from '../core/publish.js';
import { currencyOf, emailStr, idStr, localized, type Localized, type Settings } from '../core/schema.js';
import {
  CONNECT, ORDER_STATUSES, UNFINISHED_FIX, addOrder, checkCurrency, checkRefunds, givesRefunds, grantUpdates, hasAccount, isAsked, isRefundable, isTest, lastErrorOf, namedBy, noteWebhook, orderFromRow, orderOf, paidRenewals, paypalSettings, placesTaken, priceText, productOf, products, putProduct, removeOrder,
  savePayPal, switchRefunds, updatesEnd, usualCurrency,
  type Mode, type NoMail, type OrderRow, type Product,
} from '../core/shop.js';
import { isOpen } from '../core/shop-link.js';
import { contactOf, legalPage, type Legal } from '../core/shop-seller.js';
import { holderOf } from '../core/shop-mail.js';
import { productPages } from '../core/used-on.js';
import { DOWNLOADS, MY_DOWNLOADS, buildUrlTable, localePrefix, type UrlTable } from '../core/urls.js';
import { urlTableOf } from '../render/page.js';

// ---------- products ----------

const amount = z.number().int().min(1).max(999_999_999);
const PRICES = 'Amounts are whole numbers of the smallest unit: 4900 is 49.00 USD, and 4900 JPY is 4900 yen (HUF, JPY and TWD have no decimals).';
const slot = (id: string) => `<kz-slot name="product" of="${id}"></kz-slot>`;

export function mustProduct(ctx: RunCtx, id: string, field = 'id'): Product {
  return productOf(ctx.site, id) ?? fail('product_not_found', `No product "${id}".`, 'List them with products.list, or make it with products.set.', field);
}

function productView(ctx: RunCtx, p: Product) {
  const { shop } = ctx.platform, L = ctx.site.settings().defaultLocale, text = (n: number) => priceText(n, p.currency, L), taken = p.launch ? placesTaken(ctx.site.db, p.id, shop.mode(ctx.site), ctx.platform.now()) : 0;
  const left = p.launch ? Math.max(0, p.launch.places - taken) : 0;
  return {
    id: p.id, name: p.name, currency: p.currency, price: p.price, renewalPrice: p.renewalPrice ?? p.price, renewalFixed: p.renewalPrice !== null, launch: p.launch && { ...p.launch, taken, left }, updateMonths: p.updateMonths, onSale: p.onSale,
    now: { price: left ? p.launch!.price : p.price, text: text(left ? p.launch!.price : p.price) }, createdAt: p.createdAt, updatedAt: p.updatedAt,
  };
}

/** What is missing: a name for programs, and a sentence that says what to do. */
type Todo = ['paypal' | 'version' | 'email' | 'sale' | 'page' | 'practice' | 'sandbox' | 'domain', string];
/** Email that does not reach buyers: in live mode nobody can buy until that is repaired, and in the sandbox it is the next thing to do. */
function mailTodo({ platform: { shop }, site }: RunCtx): Todo[] {
  const mode = shop.mode(site), wrong = mode === 'live' || mode === 'sandbox' ? shop.mailObstacle(site) : undefined;
  return wrong ? [['email', `${mode === 'live' ? 'Set up email: nobody can buy until then.' : 'Set up email before you go live.'} ${wrong.message} ${wrong.fix}`]] : [];
}

/** What buyers can read about the seller now, null for what they find nowhere. Advice and no condition: it is not in `todo`, and a sale goes on without it. */
function buyerInfo(ctx: RunCtx) {
  const live = loadPublished(ctx.site), page = (which: Legal) => (live && legalPage(live, urlTableOf(live), which, live.settings.defaultLocale)) ?? null;
  return { contact: (live && contactOf(live.settings)?.text) ?? null, privacy: page('privacy'), terms: page('terms') };
}

/** What is missing before visitors can buy it. */
function todoOf(ctx: RunCtx, p: Product): { todo: string[]; missing: Todo[0][]; noEmail: NoMail | null } {
  const { shop } = ctx.platform, mode = shop.mode(ctx.site), live = loadPublished(ctx.site);
  const all: Todo[] = [
    ...(mode ? [] : [['paypal', `Connect PayPal. ${CONNECT}`] satisfies Todo]),
    ...(hasReleased(ctx.site.db, p.id) ? [] : [['version', `Add what buyers get: a version with its file (products.versions.upload, products.versions.fetch, or on a computer npm run product:upload), then ${sayCall('products.versions.release', { product: p.id, version: '1.0.0', notify: false })}.`] satisfies Todo]),
    ...mailTodo(ctx),
    ...(p.onSale ? [] : [['sale', `Put it on sale: ${sayCall('products.set', { id: p.id, onSale: true })}.`] satisfies Todo]),
    ...(live && productPages(live, urlTableOf(live), p.id).length ? [] : [['page', `Put ${slot(p.id)} in a section, then publish: no published page shows it yet.`] satisfies Todo]),
    ...(mode === 'practice' ? [['practice', 'Keelzen runs with the practice PayPal, so buying works only on this computer and moves no money. To sell, start it without KEELZEN_PAYPAL_URL and connect PayPal.'] satisfies Todo] : []),
    ...(mode === 'sandbox' ? [['sandbox', `PayPal is in sandbox mode, so visitors of a domain get no button. Buy it once at the test address of paypal.get, then an admin goes live: ${sayCall('paypal.set', { mode: 'live', clientId: '…', secret: '…' })}.`] satisfies Todo] : []),
    ...((mode === 'live' && !shop.webhookUrl(ctx.site)) || (mode === 'sandbox' && !shop.testOrigin(ctx.site, ctx.origin)) ? [['domain', `Connect the domain, to which PayPal leads the buyer back; until then the checkout opens only on your own computer: ${sayCall('site.domains.add', { domain: 'example.com' })}.`] satisfies Todo] : []),
  ];
  // Before there is a PayPal no sentence asks for email, but whoever goes through the list wants to know that it comes.
  const names = all.map(([name]) => name), noEmail = mode === 'practice' ? undefined : shop.mailObstacle(ctx.site)?.why;
  return { todo: all.map(([, text]) => text), missing: !mode && noEmail ? [...names, 'email'] : names, noEmail: noEmail ?? null };
}

define({
  name: 'products.list', title: 'List products', scope: 'read',
  description: `Every product with its prices, how many places at the launch price are taken, and whether it is on sale. mode: which PayPal takes the payments: live, or sandbox and practice, where no real money moves; null while none is connected. ${PRICES}`,
  input: o({}),
  run: (ctx) => ({ products: products(ctx.site).map((p) => productView(ctx, p)), mode: ctx.platform.shop.mode(ctx.site) ?? null }),
});

define({
  name: 'products.get', title: 'Read a product', scope: 'read',
  description: 'One product, the tag that shows it on a page, the published pages that do, and todo: what is missing before visitors can buy it. missing: the same as names (paypal, version, email, sale, page, practice, sandbox, domain). noEmail: why buyers would not get the email with their download (off, log, webhook, setup, or only_verified: Cloudflare may write only to addresses that are verified in the account), else null; with live PayPal nobody can buy until that is repaired. renewalFixed: renewalPrice was set and stays when the price changes; false: it is the price, and follows it. inDraft: the pages that show it after the next publish. buyerInfo: what buyers can read at the checkout, on the page of an order and in their emails as it is published now: contact (business.email, else business.phone), and the pages privacy and terms ({title, path}) of site.update {"patch":{"legal":{"privacy":"…","terms":"…"}}}; null for what is missing. It is advice for the owner and no part of todo.',
  input: o({ id: idStr }),
  example: { id: 'theme' },
  run(ctx, input) {
    const p = mustProduct(ctx, input.id), live = loadPublished(ctx.site);
    return { ...productView(ctx, p), slot: slot(p.id), pages: live ? productPages(live, urlTableOf(live), p.id) : [], inDraft: productPages(ctx.site.loadDraft({ brief: true }), ctx.site.addresses(), p.id), ...todoOf(ctx, p), buyerInfo: buyerInfo(ctx) };
  },
});

define({
  name: 'products.set', title: 'Create or change a product', scope: 'publish', write: true, atomic: true, openWorld: true,
  description: `Makes a product, or changes the fields that you send. It counts AT ONCE, without a publish: the next buyer pays this price, so show it to the owner first. undo, rollback and history.restore do not touch products. ${PRICES} The price is the total that the buyer pays. A new one needs name and price; currency defaults to that of the site when PayPal takes it. launch: a lower price for the first buyers, and how many of them; null ends it. updateMonths (default 12): for so many months from the payment on a buyer also gets new versions. renewalPrice: what a buyer pays on the page of the order for the same number of months more, while the product is on sale. An amount stays when the price changes, also one that is the same as the price now; null, as in a new product, follows the price, never the launch price. onSale:true is refused while PayPal is not connected, while no version is released (products.versions.release), and with live PayPal while email does not reach buyers. Show it with ${slot('<id>')}, topic sell of site.guide.`,
  input: o({
    id: idStr, name: localized.optional().describe('As buyers read it, also at PayPal. May be localized {"en":"Theme","de":"Vorlage"}.'),
    currency: z.string().regex(/^[A-Z]{3}$/, 'Three capital letters like "USD".').optional().describe(`One that PayPal takes: ${CURRENCIES.join(', ')}`),
    price: amount.optional(), renewalPrice: amount.nullable().optional(), launch: o({ price: amount, places: z.number().int().min(1).max(1_000_000) }).nullable().optional(),
    updateMonths: z.number().int().min(1).max(120).optional(), onSale: z.boolean().optional(),
  }),
  example: { id: 'theme', name: 'Studio theme', currency: 'USD', price: 4900, launch: { price: 2900, places: 50 } },
  run(ctx, input) {
    const { site, platform } = ctx, was = productOf(site, input.id), currency = checkCurrency(input.currency ?? was?.currency ?? usualCurrency(site), input.currency ?? was?.currency ?? currencyOf(site.settings()));
    const name: Localized | undefined = input.name ?? was?.name, price = input.price ?? was?.price;
    if (!name || (typeof name === 'string' ? !name.trim() : !Object.values(name).some((x) => x.trim()))) return fail('field_required', 'The product has no name.', 'Send name, like "Studio theme".', 'name');
    if (price === undefined) return fail('field_required', 'The product has no price.', `Send price. ${PRICES}`, 'price');
    if (was && was.currency !== currency) {
      const missing = [...(input.price === undefined ? ['price'] : []), ...(input.launch === undefined && was.launch ? ['launch'] : []), ...(input.renewalPrice === undefined && was.renewalPrice !== null ? ['renewalPrice'] : [])];
      if (missing.length) return fail('field_required', `The amounts are in ${was.currency}, and nobody has said what they are in ${currency}.`, `Send ${missing.join(', ')} too.`, missing[0]);
    }
    const launch = input.launch === undefined ? was?.launch ?? null : input.launch;
    if (launch && launch.price >= price) return fail('invalid_price', `The launch price (${priceText(launch.price, currency, 'en')}) is not lower than the price (${priceText(price, currency, 'en')}).`, 'Send a lower launch.price, or launch:null.', 'launch.price');
    if (input.onSale && !platform.shop.mode(site)) return fail('paypal_not_connected', 'It cannot be put on sale while PayPal is not connected.', CONNECT, 'onSale');
    const noMail = input.onSale ? platform.shop.mailMissing(site) : undefined;
    if (noMail) return fail('email_required', `It cannot be put on sale with live PayPal: ${noMail.message}`, noMail.fix, 'onSale', { why: noMail.why });
    if (input.onSale && !hasReleased(site.db, input.id)) return fail('version_required', 'It cannot be put on sale before buyers get something for it: no version is released.', `Make the product without onSale, add a file with products.versions.upload or products.versions.fetch, then ${sayCall('products.versions.release', { product: input.id, version: '1.0.0', notify: false })}.`, 'onSale');
    const p = putProduct(site, { id: input.id, name, currency, price, renewalPrice: input.renewalPrice === undefined ? was?.renewalPrice ?? null : input.renewalPrice, launch, updateMonths: input.updateMonths ?? was?.updateMonths ?? 12, onSale: input.onSale ?? was?.onSale ?? false });
    return { ...productView(ctx, p), slot: slot(p.id), ...todoOf(ctx, p) };
  },
});

define({
  name: 'products.delete', title: 'Delete a product', scope: 'publish', write: true, atomic: true,
  description: 'Deletes its versions and files too, and the discount codes that count only for it. Counts at once and has no undo. Refused once the product has orders: take it off sale with products.set {"id":"…","onSale":false} then. Refused too while an unfinished purchase names it, because the buyer can still pay: that goes by itself, or with orders.delete. pages: the published ones that still have its slot, which is empty now.',
  input: o({ id: idStr }),
  example: { id: 'theme' },
  run(ctx, input) {
    const { id } = mustProduct(ctx, input.id), live = loadPublished(ctx.site);
    const by = namedBy(ctx.site, 'product', id), offSale = sayCall('products.set', { id, onSale: false });
    if (by === 'order') fail('product_in_use', `The product "${id}" has orders, which name it.`, `Take it off sale instead: ${offSale}.`, 'id');
    if (by) fail('product_in_use', `An unfinished purchase names the product "${id}", and it can still be paid.`, `Take it off sale first, so that nobody begins another one: ${offSale}. ${UNFINISHED_FIX}`, 'id', { unfinished: true });
    ctx.site.db.run('DELETE FROM products WHERE id=?', id);
    removeVersionsOf(ctx.site, id);
    removeDiscountsOf(ctx.site, id);
    ctx.platform.ports.runner.defer('shop-files', () => dropExpired(ctx.platform, ctx.site.slug));
    return { deleted: id, pages: live ? productPages(live, urlTableOf(live), id) : [] };
  },
});

// ---------- the whole shop: refunds, and where buyers get their downloads again ----------

function shopView({ site }: RunCtx) {
  // What visitors get counts; before the first publish what they would get. A link is published together with the draft, so whoever chooses one has to know what stands there then.
  const live = loadPublished(site), draft = { ...site.loadDraft({ brief: true }), redirects: site.redirects() };
  const takenIn = (table: UrlTable, { defaultLocale, locales }: Pick<Settings, 'defaultLocale' | 'locales'>) => locales.filter((L) => !table.downloadsIn(localePrefix(L, defaultLocale) + MY_DOWNLOADS, [L]));
  const now = live ?? draft, taken = takenIn(live ? urlTableOf(live) : buildUrlTable(draft), now.settings), inDraft = takenIn(buildUrlTable(draft, { drafts: true }), draft.settings);
  return { refunds: givesRefunds(site), downloads: { path: DOWNLOADS, short: taken.includes(now.settings.defaultLocale) ? null : MY_DOWNLOADS, taken, inDraft } };
}

define({
  name: 'shop.get', title: 'Read whether refunds are on, and where buyers get their downloads again', scope: 'read',
  description: 'downloads: where a buyer who has lost the private link gets those of all paid orders by email, once there is a product. path: the address that is always there, which the checkout, the page of an order and the email with the receipt link to; use it for every link, in a menu, the footer, a button or a text, in another language of the website with that, "/_kz/shop/downloads?lang=de". short: the easy one to tell a buyer, "/my-downloads", in another language of the website "/de/my-downloads"; null when a page, an entry or a redirect of the website stands there, which goes first. taken: the languages in which that is so, like ["de"] for "/de/my-downloads". inDraft: the languages in which something of the draft stands there, like a redirect that is not published yet: it goes first after the next publish, and a link to the easy address leads there then. refunds: whether the seller gives refunds; true as long as nobody has switched them off with shop.set. false: buyers read "All sales are final. No refunds." in their language once on each page, at the button that pays or renews or else under the receipt of what they have bought since, also while PayPal holds the payment back, and orders.refund refuses a real order.',
  input: o({}),
  run: (ctx) => shopView(ctx),
});

define({
  name: 'shop.set', title: 'Switch refunds on or off', scope: 'publish', write: true, atomic: true, openWorld: true,
  description: 'It counts AT ONCE for the whole website, without a publish, so agree on it with the owner first; undo, rollback and history.restore do not touch it. refunds:false: buyers read "All sales are final. No refunds." in their language once on each page, at the button that pays or renews or else under the receipt, also while PayPal holds the payment back, and in the email with the receipt, and orders.refund refuses every real order with refunds_off, whenever it was bought. Each order keeps what was agreed at the purchase: the receipt of one from before stays without the sentence, and that of one from now has it when refunds are on again. Orders of a test can still be refunded, a refund that is under way goes on, and what goes back at PayPal, by the seller or after a complaint, is stored as before. refunds:true: orders.refund works again for all orders. The answer is that of shop.get.',
  input: o({ refunds: z.boolean().describe('false: all sales are final.') }),
  example: { refunds: false },
  run(ctx, { refunds }) {
    switchRefunds(ctx.site, refunds);
    return shopView(ctx);
  },
});

// ---------- the account at PayPal ----------

function paypalView(ctx: RunCtx) {
  const { site, platform: { shop } } = ctx, s = paypalSettings(site), mode = shop.mode(site), url = shop.webhookUrl(site), account = (m: LiveMode) => ({ clientId: s.clientId?.[m] ?? null, secretSet: hasAccount(site, m) });
  const at = mode === 'sandbox' ? shop.testTicket(site) : undefined, origin = shop.testOrigin(site, ctx.origin);
  return {
    connected: mode !== undefined, mode: mode ?? s.mode ?? null, sandbox: account('sandbox'), live: account('live'),
    webhook: url && s.mode ? { url, registered: s.webhook?.[s.mode] === url } : null,
    test: at ? { until: at.until.toISOString(), addresses: products(site).filter((p) => p.onSale && origin).slice(0, 50).map((p) => ({ product: p.id, url: `${origin}/_kz/shop/checkout?${new URLSearchParams({ product: p.id, test: at.value })}` })) } : null,
  };
}

define({
  name: 'paypal.get', title: 'Read how PayPal is connected', scope: 'admin',
  description: 'Whether PayPal is connected, in which mode (sandbox: test accounts and no real money; live; practice: Keelzen was started with KEELZEN_PAYPAL_URL), and for each of both whether client ID and secret are there. The secret is never returned. webhook: the address that PayPal calls when something happens to a payment, and whether it knows it; without one Keelzen asks PayPal by itself, only later. In sandbox mode visitors of the domain cannot buy, because a test account would get the product for nothing; test has an address for each product on sale that opens the checkout for 24 hours: only for whoever tries it. It has none while the website is on the internet without a domain of its own (site.domains.add).',
  input: o({}),
  run: (ctx) => paypalView(ctx),
});

/** Have PayPal call the site, when it has a domain. A sale does not depend on it, so a failure is only told. */
async function tellAddress(ctx: SlowCtx, mode: LiveMode): Promise<{ problem?: string }> {
  const { shop } = ctx.platform, url = shop.webhookUrl(ctx.site);
  if (!url) return { problem: `PayPal can only call a website with a domain. After ${sayCall('site.domains.add', { domain: 'example.com' })} call paypal.check. Until then Keelzen asks PayPal by itself, some minutes later.` };
  try {
    await shop.client(ctx.site, mode).registerWebhook(url);
    await ctx.save(() => noteWebhook(ctx.site, mode, url));
    return {};
  } catch (e) {
    return { problem: `PayPal did not take the address that it should call: ${(e as Error).message} Sales work all the same, because Keelzen asks PayPal by itself. Try again with paypal.check.` };
  }
}

define({
  name: 'paypal.set', title: 'Connect PayPal', scope: 'admin', write: true, slow: true, openWorld: true,
  description: 'Chooses the mode and connects the account for it: client ID and secret of an app in the developer dashboard of PayPal (Apps & Credentials), where sandbox and live have their own. They are kept for each mode, so a call with only mode goes back to one that was connected before. PayPal is asked at once whether they are right, and nothing is stored when they are not. The secret is stored apart from settings: never returned, published, exported or journaled. Tells PayPal the address to call when the site has a domain. secret:null takes the account of this mode away, and nobody can buy until there is another. mode "live" is refused while a product is on sale and email does not reach buyers (notifications.set). Takes effect at once.',
  input: o({ mode: z.enum(['sandbox', 'live']), clientId: z.string().regex(/^[\w-]{10,200}$/, 'The client ID as PayPal shows it, without spaces.').optional(), secret: z.string().regex(/^[\w-]{10,200}$/, 'The secret as PayPal shows it, without spaces.').nullable().optional() }),
  example: { mode: 'sandbox', clientId: 'AbCdEf0123456789', secret: 'EfGhIj0123456789' },
  async run(given, { mode, clientId, secret }) {
    const ctx = given as SlowCtx, { site, platform: { shop } } = ctx, known = paypalSettings(site).clientId?.[mode];
    if (secret === null) {
      await ctx.save(() => savePayPal(site, mode, null));
      return paypalView(ctx);
    }
    if (secret === undefined && ((clientId && clientId !== known) || !hasAccount(site, mode))) fail('secret_required', `PayPal is not connected for ${mode}: the secret is missing.`, 'Send clientId and secret of the same app.', 'secret');
    if (secret !== undefined && !(clientId ?? known)) fail('field_required', 'The client ID is missing.', 'Send clientId and secret of the same app.', 'clientId');
    const noMail = products(site).some((p) => p.onSale) ? shop.mailMissing(site, mode) : undefined;
    if (noMail) fail('email_required', `PayPal cannot go live while a product is on sale: ${noMail.message}`, noMail.fix, 'mode', { why: noMail.why });
    const account = secret === undefined ? undefined : { clientId: (clientId ?? known)!, secret };
    await shop.client(site, mode, account).signIn();
    await ctx.save(() => savePayPal(site, mode, account));
    const { problem } = await tellAddress(ctx, mode);
    return { ...paypalView(ctx), ...(problem ? { problem } : {}) };
  },
});

define({
  name: 'paypal.check', title: 'Check the connection to PayPal', scope: 'admin', write: true, slow: true, openWorld: true,
  description: 'Signs in at PayPal with the stored client ID and secret, and tells PayPal the address to call when it does not know it yet, as after the domain was connected.',
  input: o({}),
  async run(given) {
    const ctx = given as SlowCtx, { site, platform: { shop } } = ctx, mode = shop.mode(site);
    if (!mode) return fail('paypal_not_connected', 'PayPal is not connected.', CONNECT);
    await shop.client(site, mode).signIn();
    const { problem } = mode === 'practice' ? {} as { problem?: string } : await tellAddress(ctx, mode);
    return { ...paypalView(ctx), ...(problem ? { problem } : {}) };
  },
});

// ---------- orders, and purchases that nobody has finished (shop-orders.ts) ----------

const orderId = z.string().regex(/^ord_[0-9a-f]{32}$/, 'The id of an order, like "ord_0123456789abcdef0123456789abcdef".');
const MODES = ['practice', 'sandbox', 'live', 'manual'] as const;

/**
 * The orders that somebody has to look at: PayPal says something else than the order does, the link did not reach the buyer and Keelzen tries no more, or a renewal was paid for an order
 * whose money had gone back.
 */
const LOOK = `(status='review' OR (status='paid' AND ((renews IS NOT NULL AND last_error IS NOT NULL)
  OR id IN (SELECT order_id FROM shop_mails WHERE id IN (SELECT MAX(id) FROM shop_mails WHERE kind='buyer' GROUP BY order_id) AND sent_at IS NULL AND due_at IS NULL))))`;
type LookRow = OrderRow & { look: number };

/** Orders take the right content, and discount codes the right publish, also here (discounts.ts). */
const readsCodes = (ctx: RunCtx): boolean => hasScope(ctx.actor.scopes, 'publish');
/** `test`: no real money is behind it. */
function orderView(ctx: RunCtx, row: LookRow) {
  const { paypalOrder, paypalCapture, ...x } = orderFromRow(row, readsCodes(ctx));
  return { ...x, lastError: lastErrorOf(ctx.site, row), look: !!row.look, test: isTest(x.mode), total: totalOf(ctx, row), paypal: { order: paypalOrder, capture: paypalCapture } };
}
const totalOf = (ctx: RunCtx, o: Pick<OrderRow, 'amount' | 'currency'>): string => priceText(o.amount, o.currency, ctx.site.settings().defaultLocale);
/** With its renewals, whether it can be refunded, whether the buyer wants to hear of new versions, and how its emails went. They are there from the payment on. */
const wholeOrder = (ctx: RunCtx, { id }: OrderRow) => {
  const row = ctx.site.db.get<LookRow>(`SELECT *, ${LOOK} AS look FROM orders WHERE id=?`, id)!, { mails } = ctx.platform, state = (kind: 'buyer' | 'seller') => mails.stateOf(ctx.site, row.id, kind);
  return {
    ...orderView(ctx, row), refundable: isRefundable(ctx.site, row), notices: !mails.declined(ctx.site, row), renewals: paidRenewals(ctx.site, row.id).map((r) => ({ id: r.id, number: r.number, status: r.status, paidAt: r.paid_at, total: totalOf(ctx, r) })),
    emails: { buyer: state('buyer'), seller: state('seller'), links: mails.linksState(ctx.site, row.email), onlyLogged: mails.onlyLogged(ctx.site, row) },
  };
};
function mustOrder(ctx: RunCtx, id: string): OrderRow {
  return orderOf(ctx.site, id) ?? fail('order_not_found', `No order "${id}".`, `List them with orders.list. An unfinished purchase, which ${sayCall('orders.list', { unfinished: true })} lists, goes away by itself.`, 'id');
}

const orderFilters = {
  status: z.enum(ORDER_STATUSES).optional(), look: z.boolean().optional().describe('true: only those that somebody has to look at.'), mode: z.enum(MODES).optional(), product: idStr.optional(),
  code: z.string().min(1).max(60).optional().describe('Only those with this discount code. Needs the scope publish.'), q: z.string().min(1).max(100).optional().describe('Part of the email, or the number.'),
};
interface OrderFilters { status?: string; look?: boolean; mode?: string; product?: string; code?: string; q?: string }
/** The one place that keeps orders and unfinished purchases apart, for lists and counts. */
function orderQuery(ctx: RunCtx, { look, code, q: text, ...is }: OrderFilters, unfinished = false): { only: string; params: (string | number)[] } {
  const where: string[] = [`order_at IS ${unfinished ? '' : 'NOT '}NULL`], params: (string | number)[] = [], q = text?.trim().toLowerCase();
  // Whether a code has orders says that it is one.
  if (code !== undefined && !readsCodes(ctx)) fail('forbidden', 'Finding orders by their discount code needs scope "publish", like reading codes.', `Leave code out. ${widerScope(ctx.actor, 'publish')}`, 'code');
  for (const field of ['status', 'mode', 'product'] as const) if (is[field]) { where.push(`${field}=?`); params.push(is[field]); }
  if (code !== undefined) { where.push('code=?'); params.push(codeOf(code) ?? ''); }
  if (look !== undefined) where.push(look ? LOOK : `NOT ${LOOK}`);
  // No row has the number 0.
  if (q) { where.push('(instr(lower(email), ?) > 0 OR number=?)'); params.push(q, /^#?\d{1,9}$/.test(q) ? Number(q.replace('#', '')) : 0); }
  return { only: `WHERE ${where.join(' AND ')}`, params };
}
/** The statuses that only an unfinished purchase has: whoever asks for one means these. */
const ONLY_UNFINISHED: readonly string[] = ['open', 'launch_over', 'expired'] satisfies (typeof ORDER_STATUSES)[number][];

define({
  name: 'orders.list', title: 'List orders', scope: 'content',
  description: 'Only orders: what was paid, or needs the seller. Newest first. status: paid, pending (PayPal holds the payment back), refunded, refused (PayPal held the payment back and then did not take it), or review: PayPal says something else than the order, so look at it there; it counts as not paid. unfinished:true lists the unfinished purchases instead, the newest first: somebody went to PayPal and has not paid. They have number null, and removedAt says when they go away by themselves, with the email address, about three days after they were begun, the oldest sooner while there are more than 500; paid until then, one becomes an order and gets the next number. removedAt is null for an order, and while PayPal was asked for the money and has not answered. Their status: open (at PayPal, nothing is paid), refused (PayPal did not take the payment), launch_over (approved, but the last place at the launch price was gone, or the discount code counted no more, as codeGone says: no money was taken) or expired (a renewal whose order was refunded before). open, launch_over and expired list them without unfinished:true. test:true: practice or sandbox, no real money. look:true: somebody has to look at it, because it is in review, because the email with the link did not reach the buyer and is not tried again, or because a renewal was paid for an order that was refunded. code and discount: the discount code and how much less it made the price, which was priceBefore; without the scope publish code is null, also when discount is above 0, paypal.order is null too, and the filter code is refused. Filters: status, look, mode, product, code, q (part of the email, or the number). counts: how many orders there are in all, to look at and of each status, under the other filters, and how many unfinished purchases. Page with offset/limit (next = offset of the next page or null).',
  input: o({ ...orderFilters, unfinished: z.boolean().optional().describe('true: the unfinished purchases instead of the orders.'), limit: z.number().int().min(1).max(500).default(50), offset: z.number().int().min(0).default(0) }),
  example: { status: 'paid', limit: 20 },
  run(ctx, input) {
    const { db } = ctx.site, unfinished = input.unfinished || ONLY_UNFINISHED.includes(input.status ?? ''), { only, params } = orderQuery(ctx, input, unfinished);
    const others = { mode: input.mode, product: input.product, code: input.code, q: input.q }, among = orderQuery(ctx, others), beside = orderQuery(ctx, others, true);
    // The fillers in `number` go down, so of two that were begun in the same moment the lower one is the newer.
    const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM orders ${only}`, ...params)!.n, rows = db.all<LookRow>(`SELECT *, ${LOOK} AS look FROM orders ${only} ORDER BY ${unfinished ? 'created_at DESC, number' : 'number DESC'} LIMIT ? OFFSET ?`, ...params, input.limit, input.offset);
    const each = db.all<{ status: string; n: number; look: number }>(`SELECT status, COUNT(*) AS n, SUM(${LOOK}) AS look FROM orders ${among.only} GROUP BY status`, ...among.params), sum = (of: 'n' | 'look') => each.reduce((n, r) => n + r[of], 0);
    return { orders: rows.map((r) => orderView(ctx, r)), counts: { all: sum('n'), look: sum('look'), unfinished: db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM orders ${beside.only}`, ...beside.params)!.n, ...Object.fromEntries(each.map((r) => [r.status, r.n])) }, total, offset: input.offset, limit: input.limit, next: input.offset + rows.length < total ? input.offset + rows.length : null };
  },
});

define({
  name: 'orders.export', title: 'Export orders as CSV', scope: 'content',
  description: 'CSV (RFC 4180, header row) of the orders that match the filters of orders.list, oldest first, for the accounting. Never an unfinished purchase: with the status open, launch_over or expired it has no row. amount, refunded, discount and price_before have their decimals, like 49.00. amount is what was paid, price_before less discount. code and paypal_order are empty without the scope publish. test yes: no real money is behind it.',
  input: o({ ...orderFilters, limit: z.number().int().min(1).max(10_000).default(5000) }),
  example: { status: 'paid' },
  run(ctx, input) {
    const { only, params } = orderQuery(ctx, input), all = ctx.site.db.all<OrderRow>(`SELECT * FROM orders ${only} ORDER BY number LIMIT ?`, ...params, input.limit).map((r) => orderFromRow(r, readsCodes(ctx)));
    const header = ['number', 'created_at', 'paid_at', 'status', 'test', 'product', 'kind', 'email', 'locale', 'amount', 'currency', 'refunded', 'refunded_at', 'updates_until', 'downloads', 'mode', 'paypal_order', 'paypal_capture', 'note', 'id', 'code', 'discount', 'price_before'];
    const lines = all.map((x) => {
      const back = x.refund && 'amount' in x.refund ? amountValue(x.refund.amount, x.currency) : '', at = x.refund?.status === 'refunded' ? x.refund.at : '';
      return [x.number, x.createdAt, x.paidAt, x.status, isTest(x.mode) ? 'yes' : 'no', x.product, x.kind, x.email, x.locale, amountValue(x.amount, x.currency), x.currency, back, at, x.updatesUntil, x.downloads.count, x.mode, x.paypalOrder, x.paypalCapture, x.note, x.id, x.code, amountValue(x.discount, x.currency), amountValue(x.priceBefore, x.currency)].map((v) => String(v ?? ''));
    });
    return { csv: csvOf(header, lines), rows: all.length, columns: header, filename: `${ctx.site.slug}-orders-${ctx.site.iso().slice(0, 10)}.csv` };
  },
});

define({
  name: 'orders.get', title: 'Read an order', scope: 'content',
  description: 'One order, or an unfinished purchase (orders.list), which has number null and in removedAt when it goes away by itself: number, product, email of the buyer, amount in the smallest unit and total as text, mode, status, the ids at PayPal (paypal.capture is the payment; paypal.order opens the page where the buyer pays, so it is null without the scope publish), times, nextCheckAt (when PayPal is asked again) and lastError. code: the discount code of the buyer, or null, which it always is without the scope publish; discount: how much less it made the price, which was priceBefore; amount is what is left. An amount of 0 with a discount was never at PayPal. codeGone: with the status launch_over, why the code counted no more when the buyer approved the payment (unknown: switched off or deleted, over, used, or held by another buyer). kind renewal: it was paid for more months of the order in renews, which has the page, the link and updatesUntil; renewals lists those of an order. updatesUntil: versions released up to then belong to it. refund: null, or its status: under_way (PayPal was asked and has not confirmed it), refunded, or partial (somebody sent a part back at PayPal; it locks nothing). refundable: whether orders.refund takes it now; false for one that is not paid, is being refunded already or cost nothing with a code, and for a real one while refunds are switched off (shop.get). notices:false: the buyer wants no emails about new versions. note: only for the seller. mode manual: added by hand with orders.add. mode practice: a try with the practice PayPal, also one added by hand. downloads: how often the buyer has downloaded a file, and when last. emails: whether the one with the private link went to the buyer and the one about the sale to the seller (status sent, waiting or failed), and why not; null before the payment. emails.links: the same for the last email with the links to all orders of this address, which the buyer asks for at /_kz/shop/downloads or /my-downloads (shop.get); null when there was none. onlyLogged: this order is a test, and its emails, with the link, stand in the log of the server and go to nobody. The private link itself is never returned.',
  input: o({ id: orderId }),
  example: { id: 'ord_0123456789abcdef0123456789abcdef' },
  run: (ctx, input) => wholeOrder(ctx, mustOrder(ctx, input.id)),
});

define({
  name: 'orders.check', title: 'Ask PayPal about an order now', scope: 'content', write: true, slow: true, openWorld: true,
  description: 'Reads from PayPal how the payment stands and stores it, like Keelzen does by itself while a purchase is unfinished or an order is pending. An unfinished purchase that the buyer has approved is paid with it and becomes an order, and a refund that somebody made at PayPal, or that is under way, is stored. The answer is the order as it is then. gone:true with id and message instead: PayPal has closed the unfinished purchase, or nobody paid it in time, so it was deleted, and no money was taken.',
  input: o({ id: orderId }),
  example: { id: 'ord_0123456789abcdef0123456789abcdef' },
  async run(given, input) {
    const ctx = given as SlowCtx;
    mustOrder(ctx, input.id);
    await ctx.platform.shop.settle(ctx.site.slug, input.id, ctx.save);
    const row = orderOf(ctx.site, input.id);
    return row ? wholeOrder(ctx, row) : { id: input.id, gone: true, message: 'This purchase was not finished: nothing was paid, no money was taken, and nobody can pay it any more. It is deleted.' };
  },
});

define({
  name: 'orders.resend', title: 'Send the buyer the download link again', scope: 'publish', write: true, slow: true, openWorld: true,
  description: 'Sends the email with the private link to the address of a paid order again, now; after a refund too, because what was released before it can still be downloaded. emails.buyer of the answer says whether it went out, and why not; while it is waiting Keelzen tries again by itself. newLink:true makes another link and ends the one before at once: for a link that got into other hands. The buyer opens it without signing in, so it goes to nobody else.',
  input: o({ id: orderId, newLink: z.boolean().default(false) }),
  example: { id: 'ord_0123456789abcdef0123456789abcdef' },
  async run(given, { id, newLink }) {
    const ctx = given as SlowCtx, { mails } = ctx.platform, { slug } = ctx.site;
    const mail = await ctx.save(() => {
      const row = mustOrder(ctx, id), holder = holderOf(ctx.site, row);
      if (!isOpen(holder) || !row.paid_at) return fail('order_not_paid', `The order is ${row.status}, so there is nothing to download.`, row.status === 'open' || row.status === 'pending' ? 'Ask PayPal how it stands with orders.check.' : 'Only a paid order has a download.', 'id');
      if (newLink) ctx.site.db.run('UPDATE orders SET link=link+1, updated_at=? WHERE id=?', ctx.site.iso(), holder.id);
      return mails.again(ctx.site, id);
    });
    await mails.deliver(slug, mail);
    return wholeOrder(ctx, mustOrder(ctx, id));
  },
});

/** Where a private link of this website begins, for an order that no buyer has made here. */
export const originHere = (ctx: RunCtx): string => ctx.platform.shop.testOrigin(ctx.site, ctx.origin) ?? ctx.origin ?? ctx.platform.localOrigin;
/** A moment that somebody names: a day, or a day and a time with its zone. */
const moment = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/, 'A day like "2027-01-31", or a moment like "2027-01-31T09:00:00Z".').refine((x) => !Number.isNaN(Date.parse(x)), 'There is no such day or time.');
const paidAmount = z.number().int().min(0).max(999_999_999);
const note = z.string().max(2000).describe('Only for the seller, like the number of an invoice. Buyers never see it.');

define({
  name: 'orders.add', title: 'Add a buyer by hand', scope: 'publish', write: true, slow: true, openWorld: true,
  description: `For somebody who has paid outside PayPal, like by bank transfer: only when the owner says that the money is there. The order is paid at once, with mode manual, and takes no launch place. The buyer has the same private link, receipt, months of new versions and emails about them as any other. send:true writes to the buyer now, with the link and the receipt; with send:false do it later with orders.resend. Before the first publish of the website the link does not open, so no email goes out and emails.buyer is failed: publish, then orders.resend. amount and currency: what was paid (default: the price of the product; 0 for a gift). ${PRICES} paidAt: when (default: now); the months count from then. locale: the language of the buyer. It can be corrected with orders.update, and refunded while refunds are on (shop.get), but not deleted. While Keelzen runs with the practice PayPal on one's own computer the order is a try and never counts as a sale: mode practice and test:true for good, orders.delete takes it away, and without a mail service its email stands in the log of the server, as emails.onlyLogged of the answer says.`,
  input: o({
    product: idStr, email: emailStr, amount: paidAmount.optional(), currency: z.string().regex(/^[A-Z]{3}$/, 'Three capital letters like "USD".').optional(), paidAt: moment.optional(), locale: z.string().max(35).optional(), note: note.optional(),
    send: z.boolean().describe('true: the buyer gets the email with the private link now.'),
  }),
  example: { product: 'theme', email: 'buyer@example.com', amount: 4900, currency: 'USD', note: 'Bank transfer', send: true },
  async run(given, input) {
    const ctx = given as SlowCtx, { mails } = ctx.platform, { slug } = ctx.site;
    const { id, mail } = await ctx.save(() => {
      const product = mustProduct(ctx, input.product, 'product'), { locales, defaultLocale } = ctx.site.settings(), currency = input.currency ?? product.currency, locale = input.locale ?? defaultLocale;
      if (!takesCurrency(currency)) fail('currency_not_supported', `Orders are not counted in ${currency}.`, `Send the amount in one of these: ${CURRENCIES.join(', ')}.`, 'currency');
      if (currency !== product.currency && input.amount === undefined) fail('field_required', `The price of the product is in ${product.currency}, and nobody has said how much was paid in ${currency}.`, 'Send amount too.', 'amount');
      if (!locales.includes(locale)) fail('unknown_locale', `The website has no language "${locale}".`, `Send one of ${locales.join(', ')}, or leave locale out.`, 'locale');
      const paidAt = input.paidAt ? new Date(input.paidAt).toISOString() : ctx.site.iso();
      if (paidAt > ctx.site.iso()) fail('date_in_future', 'paidAt is in the future.', 'Add the order when the money is there, or leave paidAt out.', 'paidAt');
      const origin = originHere(ctx), made = addOrder(ctx.site, { product, email: input.email, locale, amount: input.amount ?? product.price, currency, origin, paidAt, note: input.note ?? '', mode: ctx.platform.shop.addedAs(origin) });
      return { id: made, mail: input.send ? mails.add(ctx.site, made, 'buyer') : undefined };
    });
    if (mail !== undefined) await mails.deliver(slug, mail);
    return wholeOrder(ctx, mustOrder(ctx, id));
  },
});

define({
  name: 'orders.update', title: 'Correct an order', scope: 'publish', write: true, atomic: true,
  description: 'Corrects the email address of a buyer, writes a note, or gives longer updates. email: the old private link ends at once and nothing is sent, so call orders.resend afterwards; the answer says so. updatesUntil: new versions are included up to then, a day up to its end (UTC); never less than what the buyer has paid for. A renewal that is paid later counts from there. An order of a test (practice or sandbox) also takes less: with a day that is over, by the clock of the website (settings.timezone), the updates end at this moment, or stay ended when they were, to try what a buyer sees then. What is released already stays with the buyer, and what is released next needs a renewal.',
  input: o({ id: orderId, email: emailStr.optional(), note: note.optional(), updatesUntil: moment.optional() }),
  example: { id: 'ord_0123456789abcdef0123456789abcdef', email: 'new.address@example.com' },
  run(ctx, { id, email, note: text, updatesUntil }) {
    const { site } = ctx, row = mustOrder(ctx, id), moved = email !== undefined && email !== row.email;
    if (email === undefined && text === undefined && updatesUntil === undefined) fail('nothing_to_change', 'Nothing was sent to change.', 'Send email, note or updatesUntil.');
    if (row.renews && (email !== undefined || updatesUntil !== undefined)) fail('order_is_renewal', 'This is a renewal. The address and the updates belong to the order that it renews.', `Change that one: ${sayCall('orders.update', { id: row.renews, ...(email === undefined ? {} : { email: '…' }), ...(updatesUntil === undefined ? {} : { updatesUntil }) })}.`, 'id');
    if (text !== undefined) site.db.run('UPDATE orders SET note=?, updated_at=? WHERE id=?', text, site.iso(), id);
    if (moved) {
      site.db.run('UPDATE orders SET email=?, link=link+1, updated_at=? WHERE id=?', email, site.iso(), id);
      site.db.run('UPDATE orders SET email=? WHERE renews=?', email, id);
      site.db.run("UPDATE shop_mails SET address=lower(?) WHERE order_id=? AND kind='notice' AND sent_at IS NULL", email, id);
    }
    if (updatesUntil !== undefined) {
      if (row.status !== 'paid' || row.refund_at) fail('order_not_paid', `The order is ${row.refund_at ? 'about to be refunded' : row.status}, so it gets no new versions.`, 'Only a paid order can have longer updates.', 'id');
      const day = new Date(updatesUntil.includes('T') ? updatesUntil : `${updatesUntil}T23:59:59.999Z`).toISOString(), own = updatesEnd(site, row, true), now = site.iso(), test = isTest(row.mode);
      // A day is over where the website is: in the east that is hours before it is over in UTC.
      const over = day < now || (!updatesUntil.includes('T') && updatesUntil < today(new Date(now), site.settings().timezone));
      // Not before now: the purchase of a test is minutes old, and the buyer would lose what it has brought. And not later than an end that is there: it would open what was released since.
      const until = !test || !over ? day : row.updates_until && row.updates_until < now ? row.updates_until : now;
      if (!test && until < own) fail('updates_too_short', `The buyer has paid for new versions until ${own}.`, 'Send a later day.', 'updatesUntil');
      grantUpdates(site, id, until);
    }
    return { ...wholeOrder(ctx, mustOrder(ctx, id)), ...(moved && isOpen(row) ? { next: `The old private link does not work any more, and nobody has the new one yet. Send it: ${sayCall('orders.resend', { id })}.` } : {}) };
  },
});

define({
  name: 'orders.refund', title: 'Refund an order', scope: 'publish', write: true, slow: true, openWorld: true,
  description: 'SENDS REAL MONEY BACK, and nothing undoes it: ask the owner first, with the number, the buyer and the total of the order. Always the whole amount. Repeat amount and currency as orders.get gives them; when they differ nothing happens, because it is probably another order. PayPal takes it for 180 days after the payment. Then new versions are locked from this moment on, what was released before stays downloadable, and no more emails about versions go out. A refund of a renewal only takes the months of that renewal away. refund.status is under_way until PayPal has confirmed it; Keelzen asks again by itself, and to call this again does nothing twice. For an order that was added by hand it only notes the refund: the money has to be returned outside Keelzen. An order that a discount code made free is refused: nobody has paid. While refunds are switched off (shop.get) every real order is refused with refunds_off, and PayPal is not asked; only orders of a test can be refunded then. Do not switch refunds on for it by yourself: that is for the owner to decide.',
  input: o({ id: orderId, amount: paidAmount.describe('The amount of the order in the smallest unit.'), currency: z.string().max(10).describe('The currency of the order.') }),
  example: { id: 'ord_0123456789abcdef0123456789abcdef', amount: 4900, currency: 'USD' },
  async run(given, { id, amount: sent, currency }) {
    const ctx = given as SlowCtx, { shop } = ctx.platform, { slug } = ctx.site, row = mustOrder(ctx, id), total = totalOf(ctx, row);
    if (!row.order_at) return fail('order_not_paid', `This is an unfinished purchase (${row.status}): nothing was paid, so there is nothing to refund.`, 'Only a paid order can be refunded. orders.check asks PayPal whether the buyer has paid meanwhile.', 'id');
    if (isFree(row)) return fail('nothing_paid', `Nothing was paid for order ${row.number}: its discount code left nothing to pay. So there is nothing to refund.`, isTest(row.mode) ? `It is a test: ${sayCall('orders.delete', { id, number: row.number })} takes it away.` : 'The buyer keeps the download.', 'id');
    if (sent !== row.amount || currency !== row.currency) fail('amount_mismatch', `Nothing was refunded: order ${row.number} is about ${total} (${row.amount} ${row.currency}), and you have sent ${sent} ${currency}.`, 'Read the order with orders.get and make sure that it is the one that the owner means.', sent !== row.amount ? 'amount' : 'currency');
    const renewals = paidRenewals(ctx.site, id).filter((r) => r.status === 'paid').map((r) => r.number);
    const answer = (next?: string) => ({ ...wholeOrder(ctx, mustOrder(ctx, id)), ...(next ? { next } : {}) });
    const others = renewals.length ? `Its renewals were paid apart and are not refunded with it (order ${renewals.join(', ')}).` : undefined;
    if (row.status === 'refunded') return answer();
    if (row.status !== 'paid') return fail('order_not_paid', `The order is ${row.status}, so there is nothing to refund here.`, row.status === 'review' || row.status === 'pending' ? 'Look at the payment in your PayPal account. A refund that you make there reaches Keelzen too.' : 'Only a paid order can be refunded.', 'id');
    // Before anything is said about the account. What is stored below asks once more, in its transaction.
    checkRefunds(ctx.site, row);
    // Added by hand: PayPal knows nothing of it.
    if (!row.paypal_order) {
      await ctx.save(() => shop.noteRefund(slug, id));
      return answer([isTest(row.mode) ? 'The refund is only noted here: the order is a test, and nobody has paid.' : `The refund is only noted here. Return ${total} to the buyer yourself, outside Keelzen, in the way that it was paid.`, others].filter(Boolean).join(' '));
    }
    // Without the account nothing could be asked: say so before the order says that a refund is under way.
    shop.client(ctx.site, row.mode as Mode);
    try {
      await shop.refund(slug, id, ctx.save);
    } catch (e) {
      if (!mustOrder(ctx, id).refund_at) throw e;
    }
    return answer([mustOrder(ctx, id).refund_at ? 'PayPal has not confirmed the refund yet. Keelzen asks again by itself; orders.check asks now. Do not refund it at PayPal too.' : undefined, others].filter(Boolean).join(' ') || undefined);
  },
});

define({
  name: 'orders.delete', title: 'Delete an unfinished purchase, or an order of a test', scope: 'publish', write: true, slow: true, openWorld: true,
  description: 'Deletes an unfinished purchase (orders.list {"unfinished":true}), also a real one, with the email address in it; without this it goes away by itself at removedAt. For a real one PayPal is asked first: when the buyer has approved it meanwhile, it is paid and becomes an order, and nothing is deleted; when PayPal cannot be asked, or was asked for the money and has not said what came of it, nothing is deleted either. A buyer who is still at PayPal cannot pay it any more then. Deletes also an order of the practice PayPal or of the sandbox, also one that was added by hand while Keelzen ran with the practice PayPal, with its renewals: its private link ends. Such an order needs its number too, as orders.get gives it; without it nothing is deleted (number_mismatch), because a purchase that was unfinished when you looked can be a paid order by now. It has no undo. An order with real money behind it, of PayPal or added by hand, is never deleted: correct it with orders.update, or refund it with orders.refund, which works only while refunds are on (shop.get). It waits for PayPal, so call it by itself: a batch refuses it.',
  input: o({ id: orderId, number: z.number().int().min(1).optional().describe('The number of the order of a test. Leave it out for an unfinished purchase, which has none.') }),
  example: { id: 'ord_0123456789abcdef0123456789abcdef' },
  async run(given, { id, number }) {
    const ctx = given as SlowCtx, { shop } = ctx.platform, { slug } = ctx.site, was = mustOrder(ctx, id);
    const isReal = (o: OrderRow, before = '') => fail('order_is_real', `${before}Order ${o.number} is no test, so it stays.`, givesRefunds(ctx.site) ? 'Send the money back with orders.refund, or correct the order with orders.update.' : 'Correct the order with orders.update. Refunds are switched off (shop.get), so orders.refund does not take it either.', 'id');
    const deleted = (o: OrderRow) => ({ deleted: id, number: o.order_at ? o.number : null });
    if (isTest(was.mode)) return ctx.save(() => { const row = mustOrder(ctx, id); removeOrder(ctx.site, row, number); return deleted(row); });
    if (was.order_at) return isReal(was);
    try {
      await shop.settle(slug, id, ctx.save);
    } catch (e) {
      const row = orderOf(ctx.site, id);
      if (row && !row.order_at && !isAsked(row)) return fail('paypal_not_asked', `Nothing was deleted: PayPal could not be asked whether the buyer has paid meanwhile. ${(e as Error).message}`, 'Try again later. When PayPal is not connected any more, an admin connects the same account again with paypal.set. Without this command the purchase goes away by itself once PayPal has answered.', 'id');
    }
    return ctx.save(() => {
      const row = orderOf(ctx.site, id);
      // PayPal had closed it, or it was old enough: the answer has deleted it.
      if (!row) return deleted(was);
      if (row.order_at) return isReal(row, row.status === 'paid' ? 'The buyer has paid meanwhile, so the purchase is an order now. ' : 'The purchase is an order now. ');
      if (!isAsked(row) && shop.drop(slug, row)) return deleted(row);
      return fail('payment_unknown', 'Nothing was deleted: PayPal was asked for the money of this purchase, and what came of it is not known yet.', `Ask again in a few minutes with ${sayCall('orders.check', { id })}. When the money was taken it becomes an order. When it was not, delete it then, or leave it: it goes away by itself.`, 'id');
    });
  },
});
