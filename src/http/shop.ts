// What a buyer sees of the shop, below /_kz/shop/: the checkout, and the pages to which PayPal leads back. Made by the server in the language of the page that they come from, without
// JavaScript, never cached and never indexed. And the address that PayPal itself calls. Whether an order is paid is decided in core/shop.ts and nowhere here.
import type { Context, Hono } from 'hono';
import { KzError } from '../core/errors.js';
import { takeRate } from '../core/leads.js';
import type { Platform } from '../core/platform.js';
import { loadPublished } from '../core/publish.js';
import { emailStr } from '../core/schema.js';
import { sha256Hex } from '../core/sha256.js';
import { SHOP_LIMITS, isTest, offerOf, priceText, productOf, type Offer, type OrderRow } from '../core/shop.js';
import type { Site, SiteData } from '../core/site.js';
import { escAttr, escHtml } from '../core/util.js';
import { pick, t } from '../i18n/index.js';
import type { Helpers } from './oauth.js';
import { pageLocale, shopPage, unpublishedPage } from './platform-page.js';

const CHECKOUT = '/_kz/shop/checkout';
const MAX_FORM = 8 * 1024, MAX_EVENT = 256 * 1024;

/** `payHost`: only the page with the form may lead to PayPal. */
const headers = (payHost = ''): Record<string, string> => ({
  'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${payHost && ` ${payHost}`}; base-uri 'none'; frame-ancestors 'none'`,
  'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
});

/** What the pages need to know of a request. */
interface Here { site: Site; live: SiteData; lang: string; ticket?: string }

export function mountShop(app: Hono, platform: Platform, h: Helpers): void {
  const { shop } = platform;

  /** The published website of a request and the language that its pages are in; an answer when nothing is published yet, before which nobody can buy. */
  const here = (c: Context, wish: string | undefined, ticket: string | undefined): Here | Response => {
    const slug = h.siteOf(c);
    if (!slug) return c.text('No site is configured for this host.', 404, headers());
    const site = platform.site(slug), live = loadPublished(site);
    if (!live) return c.html(unpublishedPage(site.settings().defaultLocale), 503, headers());
    return { site, live, lang: wish && live.settings.locales.includes(wish) ? wish : pageLocale(c), ticket };
  };
  const checkoutUrl = ({ lang, ticket }: Here, product: string) => `${CHECKOUT}?${new URLSearchParams({ product, lang, ...(ticket ? { test: ticket } : {}) })}`;
  const show = (c: Context, { live, lang }: Here, status: number, o: { title: string; body: string; test?: boolean; payHost?: string }) =>
    c.html(shopPage(o.title, `${o.test ? `<p class="note">${escHtml(t(lang, 'shop.test'))}</p>` : ''}<h1>${escHtml(o.title)}</h1>\n${o.body}\n<p><a href="/">${escHtml(t(lang, 'shop.back'))}</a></p>`, lang, live.settings.name), status as 200, headers(o.payHost));
  const closed = (c: Context, at: Here) => show(c, at, 404, { title: t(at.lang, 'shop.closed'), body: `<p>${escHtml(t(at.lang, 'shop.closed.text'))}</p>` });

  /** The product of the checkout with its price of now, where this visitor may buy it. */
  const onOffer = (c: Context, { site, ticket }: Here, id: string): Offer | undefined => {
    const p = productOf(site, id);
    return p?.onSale && shop.open(site, c.req.header('host'), ticket) ? offerOf(site, p, shop.mode(site), platform.now()) : undefined;
  };

  const form = (c: Context, at: Here, p: Offer, status: number, o: { email?: string; error?: string } = {}) => {
    const { site, live, lang, ticket } = at, say = (key: string, vars?: Record<string, string>) => escHtml(t(lang, key, vars)), price = (amount: number) => priceText(amount, p.currency, lang);
    const hidden = { product: p.id, price: `${p.now} ${p.currency}`, lang, ...(ticket ? { test: ticket } : {}) };
    return show(c, at, status, {
      title: pick(p.name, lang, live.settings), test: isTest(shop.mode(site)), payHost: shop.payHost(site),
      body: `<p class="price">${escHtml(price(p.now))}</p>
${p.launch ? `<p>${say('shop.launch', { price: price(p.price) })}</p>` : ''}${o.error ? `<p class="err" role="alert">${escHtml(o.error)}</p>` : ''}
<form method="post" action="${CHECKOUT}">
${Object.entries(hidden).map(([name, value]) => `<input type="hidden" name="${name}" value="${escAttr(value)}">`).join('')}
<label>${say('shop.email')}<small>${say('shop.email_hint')}</small><input name="email" type="email" required maxlength="254" autocomplete="email" value="${escAttr(o.email ?? '')}"></label>
<button type="submit">${say('shop.pay')}</button>
</form>
<p><small>${say('shop.pay_hint')}</small></p>`,
    });
  };

  app.get(CHECKOUT, (c) => {
    const at = here(c, c.req.query('lang'), c.req.query('test'));
    if (at instanceof Response) return at;
    const p = onOffer(c, at, c.req.query('product') ?? '');
    return p ? form(c, at, p, 200) : closed(c, at);
  });

  app.post(CHECKOUT, async (c) => {
    const sent = Object.fromEntries(new URLSearchParams(await h.readBody(c.req.raw, MAX_FORM))), at = here(c, sent.lang, sent.test || undefined);
    if (at instanceof Response) return at;
    const { site, live, lang, ticket } = at, p = onOffer(c, at, sent.product ?? ''), origin = shop.originFor(site, c.req.header('host'), h.origin(c));
    if (!p || !origin) return closed(c, at);
    const email = (sent.email ?? '').trim(), [, amount, currency] = /^(\d{1,12}) ([A-Z]{3})$/.exec(sent.price ?? '') ?? [];
    if (!emailStr.safeParse(email).success) return form(c, at, p, 400, { email, error: t(lang, 'lead.err.email') });
    // Before the count of tries: whoever only has to say yes to a new price has not tried to buy yet.
    const changed = (now: Offer) => form(c, at, now, 409, { email, error: t(lang, 'shop.changed', { price: priceText(now.now, now.currency, lang) }) });
    if (Number(amount) !== p.now || currency !== p.currency) return changed(p);
    const visitor = sha256Hex(`${site.slug}|${h.ip(c) ?? 'unknown'}`).slice(0, 24);
    if (!takeRate(site.db, [{ key: `shop:${visitor}`, ...SHOP_LIMITS.checkout }, { key: 'shop', ...SHOP_LIMITS.checkouts }], platform.now().getTime())) return form(c, at, p, 429, { email, error: t(lang, 'shop.err.rate') });
    try {
      const r = await shop.checkout(site, { product: p.id, shown: { amount: p.now, currency: p.currency }, email, locale: lang, origin, name: pick(p.name, lang, live.settings), ticket });
      if ('changed' in r) return changed(r.changed);
      for (const [name, value] of Object.entries(headers(shop.payHost(site)))) c.header(name, value);
      return c.redirect(r.approve, 303);
    } catch (e) {
      if (!(e instanceof KzError)) throw e;
      platform.log('warn', 'a checkout did not reach PayPal', { site: site.slug, product: p.id, error: e.message });
      return form(c, at, p, 502, { email, error: t(lang, 'shop.err.paypal') });
    }
  });

  /** What became of an order. Each page says whether money was taken, and what to do. `key`: the text, mostly that of the status. */
  const result = (c: Context, at: Here, o: OrderRow, key: string) => {
    const { site, live, lang } = at, product = productOf(site, o.product), name = product ? pick(product.name, lang, live.settings) : o.product, now = product && offerOf(site, product, shop.mode(site), platform.now());
    const vars = { product: name, number: o.number, price: key === 'launch_over' && now ? priceText(now.now, now.currency, lang) : priceText(o.amount, o.currency, lang) };
    const again = ['open', 'cancelled', 'refused', 'launch_over', 'expired'].includes(key), wait = key === 'pending' || key === 'unknown';
    const link = again && now?.onSale ? `<p><a class="button" href="${escAttr(checkoutUrl(at, o.product))}">${escHtml(t(lang, 'shop.again'))}</a></p>`
      : wait ? `<p><a class="button" href="${escAttr(`/_kz/shop/return?${new URLSearchParams({ order: o.id, lang, ...(at.ticket ? { test: at.ticket } : {}) })}`)}">${escHtml(t(lang, 'shop.check'))}</a></p>` : '';
    return show(c, at, 200, { title: t(lang, `shop.${key}`), test: isTest(o.mode), body: `<p>${escHtml(t(lang, `shop.${key}.text`, vars))}</p>${link}\n<p><small>${escHtml(t(lang, 'shop.number', vars))}</small></p>` });
  };
  /** The order of a page that PayPal leads back to, in the language in which it was made. */
  const ofOrder = (c: Context): { at: Here; id: string } | Response => {
    const slug = h.siteOf(c), id = c.req.query('order') ?? '', o = slug ? platform.site(slug).db.get<{ locale: string }>('SELECT locale FROM orders WHERE id=?', id) : undefined, at = here(c, o?.locale, c.req.query('test'));
    return at instanceof Response ? at : o ? { at, id } : closed(c, at);
  };
  /** An open order: nothing was taken, or PayPal was asked for the money and the answer is not here yet. */
  const pageOf = (o: OrderRow) => (o.status === 'open' && (o.capture_at || o.last_error) ? 'unknown' : o.status);

  app.get('/_kz/shop/return', async (c) => {
    const r = ofOrder(c);
    if (r instanceof Response) return r;
    const o = await shop.returned(r.at.site, r.id);
    return o ? result(c, r.at, o, pageOf(o)) : closed(c, r.at);
  });
  app.get('/_kz/shop/cancel', (c) => {
    const r = ofOrder(c);
    if (r instanceof Response) return r;
    const { site } = r.at;
    shop.cancel(site, r.id);
    const o = site.db.get<OrderRow>('SELECT * FROM orders WHERE id=?', r.id)!, page = pageOf(o);
    return result(c, r.at, o, page === 'open' ? 'cancelled' : page);
  });

  // PayPal, or whoever pretends to be it. Nothing in it is believed: it only names orders to ask PayPal about, and everybody gets the same answer.
  app.post('/_kz/shop/paypal', async (c) => {
    const slug = h.siteOf(c);
    if (slug) {
      const text = await h.readBody(c.req.raw, MAX_EVENT).catch(() => '');
      shop.hint(platform.site(slug), text);
    }
    return c.body(null, 200, { 'cache-control': 'no-store' });
  });
}
