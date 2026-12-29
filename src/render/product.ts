// <kz-slot name="product" of="<id>">: what a product costs now, how many places are left at the launch price, and the button that leads to the checkout (http/shop.ts).
// All of it comes from the products of now and not from the publish, so a page with it is cached together with them (http/app.ts).
import { getAttr } from '../core/html/ops.js';
import { amountValue, inUnits } from '../core/paypal.js';
import type { Offer } from '../core/shop.js';
import { escAttr, escHtml } from '../core/util.js';
import { formatMoney, onPage as t, pick } from '../i18n/index.js';
import type { RenderCtx } from './expand.js';

/**
 * The button is a plain link, because a form on a public page may only lead to the site itself, and browsers hold the redirect behind a form to that too (form-action): the page
 * that it opens has the form that leads to PayPal.
 */
const buttonHtml = ({ locale }: RenderCtx, p: Offer) => `<a class="kz-btn primary lg" href="${escAttr(`/_kz/shop/checkout?product=${encodeURIComponent(p.id)}&lang=${encodeURIComponent(locale)}`)}" rel="nofollow">${escHtml(t(locale, 'shop.buy'))}</a>`;

/** Beside the launch price the normal one is struck through; the line below says which one it is, also for who only hears the page. */
function priceHtml({ locale }: RenderCtx, p: Offer): string {
  const text = (amount: number) => escHtml(formatMoney(inUnits(amount, p.currency), p.currency, locale));
  return `<p class="kz-price"><span class="kz-amount">${text(p.now)}</span>${p.launch ? ` <s>${text(p.price)}</s>` : ''}</p>${p.launch ? `<p><span class="kz-badge">${escHtml(t(locale, 'shop.places', { n: p.launch.left }))}</span></p>` : ''}`;
}

export function productHtml(ctx: RenderCtx, el: unknown): string {
  // Without them the page is only read, like for its search.
  if (!ctx.shop) return '';
  const id = getAttr(el, 'of') ?? '', show = getAttr(el, 'show'), p = Object.hasOwn(ctx.shop.offers, id) ? ctx.shop.offers[id] : undefined;
  ctx.products ??= new Map();
  if (!p) {
    ctx.warnings.push({ code: 'product_missing', message: `No product "${id}"` });
    return '';
  }
  const button = p.onSale && ctx.shop.buy ? buttonHtml(ctx, p) : '';
  if (show === 'button') return button;
  if (show === 'price') return priceHtml(ctx, p);
  if (button) ctx.products.set(id, p);
  return `<div class="kz-stack">${priceHtml(ctx, p)}${button && `<p>${button}</p>`}</div>`;
}

/** For search engines, only where somebody can buy it: they take a product without an offer for a mistake. */
export const productLd = ({ data, locale }: RenderCtx, p: Offer, url: string) => ({
  '@context': 'https://schema.org', '@type': 'Product', name: pick(p.name, locale, data.settings),
  offers: { '@type': 'Offer', price: amountValue(p.now, p.currency), priceCurrency: p.currency, availability: 'https://schema.org/InStock', url },
});
