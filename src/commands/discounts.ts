// Discount codes. Like the prices they count at once and are no part of the draft. Whoever knows a code can use it: only the right to publish reads them here, and no error and no log line names one.
import { z } from 'zod';
import { define, o, type RunCtx } from './registry.js';
import { mustProduct, originHere } from './shop.js';
import { sayCall } from '../core/calls.js';
import { MAX_USES, codeOf, discountOf, discounts, isFor, isOver, newCode, putDiscount, removeDiscount, usesOf, type Discount } from '../core/discounts.js';
import { fail } from '../core/errors.js';
import { validDate } from '../core/forms.js';
import { normHost } from '../core/instance.js';
import { idStr } from '../core/schema.js';
import { UNFINISHED_FIX, checkCurrency, isTest, namedBy, priceText, productOf, products, type OrderRow, type Product } from '../core/shop.js';

const known = z.string().min(1).max(60).describe('The code. Small and capital letters are the same.');
const terms = {
  product: idStr.nullable().optional().describe('The only product that it counts for; null: every product.'),
  percent: z.number().int().min(1).max(100).optional().describe('So many percent less; 100 leaves nothing to pay.'),
  amount: z.number().int().min(1).max(999_999_999).optional().describe('So much less, in the smallest unit of currency: 500 is 5.00 USD. Never below 0.'),
  currency: z.string().regex(/^[A-Z]{3}$/, 'Three capital letters like "USD".').optional().describe('Of amount: the code counts only for products in it. Default: that of the product.'),
  uses: z.number().int().min(1).max(MAX_USES).optional().describe('How many orders can have it in all.'),
  until: z.string().refine(validDate, 'A day like "2027-01-31".').nullable().optional().describe('The last day on which it counts, by the clock of the website; null: no end.'),
  renewals: z.boolean().optional().describe('true: it counts for a renewal too.'),
  note: z.string().max(2000).optional().describe('Only for the seller, like whom it is for. Buyers never see it.'),
  on: z.boolean().optional().describe('false switches it off.'),
};

function mustDiscount(ctx: RunCtx, code: string): Discount {
  return discountOf(ctx.site, code) ?? fail('discount_not_found', 'There is no such discount code.', 'List them with discounts.list.', 'code');
}

/** `used` and `held` are counted among the orders of the PayPal of now, so a test takes no use from a buyer. `links`: one for each product on sale that it counts for. */
function view(ctx: RunCtx, d: Discount, all: Product[] = products(ctx.site)) {
  const { site, platform } = ctx, now = platform.now(), { used, held } = usesOf(site.db, d.code, platform.shop.mode(site), now), origin = originHere(ctx);
  return {
    ...d, used, held, left: Math.max(0, d.uses - used - held), state: !d.on ? 'off' : isOver(site, d, now) ? 'expired' : used >= d.uses ? 'used_up' : 'usable',
    links: all.filter((p) => p.onSale && isFor(d, p)).map((p) => ({ product: p.id, url: `${origin}/_kz/shop/checkout?${new URLSearchParams({ product: p.id, code: d.code })}` })),
  };
}

/** What a code takes off: either percent, or an amount in a currency that its product has. */
function worth(ctx: RunCtx, product: string | null, sent: { percent?: number; amount?: number; currency?: string }, was?: Discount): Pick<Discount, 'product' | 'percent' | 'amount' | 'currency'> {
  const p = product === null ? undefined : mustProduct(ctx, product, 'product');
  if ((sent.percent !== undefined && sent.amount !== undefined) || (!was && sent.percent === undefined && sent.amount === undefined)) fail('percent_or_amount', 'A discount code has either percent or amount.', 'Send one of them.', 'percent');
  if (sent.currency !== undefined && sent.amount === undefined) fail('field_required', 'A currency belongs to an amount, and none was sent.', 'Send amount with it, or leave currency out.', 'amount');
  if (sent.percent !== undefined) return { product, percent: sent.percent, amount: null, currency: null };
  if (sent.amount === undefined && was!.percent !== null) return { product, percent: was!.percent, amount: null, currency: null };
  const named = sent.currency ?? was?.currency ?? p?.currency;
  if (!named) return fail('field_required', 'The amount has no currency.', 'Send currency, like "USD", or the product that the code is for.', 'currency');
  const currency = checkCurrency(named, named);
  if (p && p.currency !== currency) fail('currency_mismatch', `The amount is in ${currency}, and the price of "${p.id}" is in ${p.currency}.`, `Send amount in ${p.currency}, or percent.`, 'currency');
  return { product, percent: null, amount: sent.amount ?? was!.amount, currency };
}

const STATES = 'state: usable, off, expired or used_up. used: orders that were paid with it, also when the money went back later. held: buyers who are at PayPal with it now, for 30 minutes at most. left: what remains.';

define({
  name: 'discounts.list', title: 'List discount codes', scope: 'publish',
  description: `The codes that make a purchase cheaper, the newest first. ${STATES} links: for each product on sale that it counts for, an address that opens the checkout with the code. Whoever has a code can use it: never put one on a page or into an answer to a visitor unless the owner wants it to be public. Page with offset/limit (next = offset of the next page or null).`,
  input: o({ limit: z.number().int().min(1).max(200).default(50), offset: z.number().int().min(0).default(0) }),
  example: { limit: 20 },
  run(ctx, { limit, offset }) {
    const total = ctx.site.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM discounts')!.n, all = products(ctx.site), rows = discounts(ctx.site, limit, offset).map((d) => view(ctx, d, all));
    return { discounts: rows, total, offset, limit, next: offset + rows.length < total ? offset + rows.length : null };
  },
});

define({
  name: 'discounts.get', title: 'Read a discount code', scope: 'publish',
  description: `One code with its links and the newest 100 orders that name it; orders.list with code has all of them, and with unfinished:true the purchases with it that nobody has paid. ${STATES} In sandbox mode visitors of a domain cannot buy, so the links open nothing there; hint says how to try the code.`,
  input: o({ code: known }),
  example: { code: 'SPRING-20' },
  run(ctx, { code }) {
    const { site, platform: { shop } } = ctx, d = mustDiscount(ctx, code), L = site.settings().defaultLocale, shut = shop.mode(site) === 'sandbox' && !shop.open(site, normHost(new URL(originHere(ctx)).host));
    const orders = site.db.all<OrderRow>('SELECT * FROM orders WHERE code=? AND order_at IS NOT NULL ORDER BY number DESC LIMIT 100', d.code)
      .map((r) => ({ id: r.id, number: r.number, product: r.product, kind: r.kind, email: r.email, status: r.status, test: isTest(r.mode), discount: r.discount, total: priceText(r.amount, r.currency, L), createdAt: r.created_at }));
    return { ...view(ctx, d), orders, ...(shut ? { hint: 'PayPal is in sandbox mode, so these links open no checkout yet. To try the code, add "&code=" and the code to a test address of paypal.get, or type it at the checkout that such an address opens.' } : {}) };
  },
});

define({
  name: 'discounts.create', title: 'Create a discount code', scope: 'publish', write: true, atomic: true, openWorld: true,
  description: 'Makes a code that a buyer types at the checkout, or gets with one of the links of the answer. It counts AT ONCE, without a publish, so agree on it with the owner first, above all on 100 percent: then the buyer gets the download without paying, and PayPal is not asked. Send either percent or amount. Without code the server makes one of ten characters that nobody can guess; one of your own has 3 to 40 letters, digits and hyphens, and is refused with code_taken when it is there already. product: the only one that it counts for (default: every product). uses: how many orders can have it (default 1). until: the last day. renewals:true: it counts for a renewal too (default: only for a new purchase). It counts on the price of the moment, also on the launch price. undo, rollback and history.restore do not touch codes.',
  input: o({ code: z.string().max(60).refine((x) => codeOf(x) !== undefined, 'A code has 3 to 40 letters, digits and hyphens.').optional(), ...terms }),
  example: { percent: 20, product: 'theme', uses: 50, until: '2027-01-31', note: 'Newsletter' },
  run(ctx, input) {
    const { site } = ctx;
    if (input.code !== undefined && discountOf(site, input.code)) fail('code_taken', 'This discount code is there already, and it stays as it is.', 'Send another one, or leave code out. To change the one that is there call discounts.update.', 'code');
    let code = input.code === undefined ? newCode() : codeOf(input.code)!;
    while (input.code === undefined && discountOf(site, code)) code = newCode();
    putDiscount(site, { code, ...worth(ctx, input.product ?? null, input), uses: input.uses ?? 1, until: input.until ?? null, renewals: input.renewals ?? false, note: input.note ?? '', on: input.on ?? true });
    return view(ctx, mustDiscount(ctx, code));
  },
});

define({
  name: 'discounts.update', title: 'Change a discount code', scope: 'publish', write: true, atomic: true, openWorld: true,
  description: 'Changes the fields that you send, at once and for later buyers: orders keep what they have paid, and who is at PayPal with it keeps the price for 30 minutes. on:false switches it off. percent takes the place of amount, and the other way round. uses is the number in all, not how many more. The code itself stays: make another one instead.',
  input: o({ code: known, ...terms }),
  example: { code: 'SPRING-20', on: false },
  run(ctx, { code, ...sent }) {
    const was = mustDiscount(ctx, code);
    if (Object.values(sent).every((x) => x === undefined)) fail('nothing_to_change', 'Nothing was sent to change.', 'Send product, percent, amount, uses, until, renewals, note or on.');
    putDiscount(ctx.site, {
      code: was.code, ...worth(ctx, sent.product === undefined ? was.product : sent.product, sent, was), uses: sent.uses ?? was.uses, until: sent.until === undefined ? was.until : sent.until,
      renewals: sent.renewals ?? was.renewals, note: sent.note ?? was.note, on: sent.on ?? was.on,
    });
    return view(ctx, mustDiscount(ctx, was.code));
  },
});

define({
  name: 'discounts.delete', title: 'Delete a discount code', scope: 'publish', write: true, atomic: true,
  description: 'Counts at once and has no undo. Refused once an order names the code: switch it off with discounts.update {"code":"…","on":false} then. Refused too while an unfinished purchase names it, because the buyer can still pay: that goes by itself, or with orders.delete. When a product is deleted, the codes that count only for it go with it.',
  input: o({ code: known }),
  example: { code: 'SPRING-20' },
  run(ctx, { code }) {
    const d = mustDiscount(ctx, code);
    const by = namedBy(ctx.site, 'code', d.code), off = sayCall('discounts.update', { code: '…', on: false });
    if (by === 'order') fail('code_in_use', 'There are orders that name this discount code.', `Switch it off instead: ${off}.`, 'code');
    if (by) fail('code_in_use', 'An unfinished purchase names this discount code, and it can still be paid.', `Switch the code off first, so that nobody begins another one with it: ${off}. ${UNFINISHED_FIX}`, 'code', { unfinished: true });
    removeDiscount(ctx.site, d.code);
    return { deleted: true, product: d.product && (productOf(ctx.site, d.product)?.id ?? null) };
  },
});
