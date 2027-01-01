// What a buyer sees of the shop, below /_kz/shop/: the checkout, and the pages to which PayPal leads back. Made by the server in the language of the page that they come from and in the
// look of the website (shop-page.ts), without JavaScript, never cached and never indexed. And the address that PayPal itself calls, and the private page of an order with its receipt and
// its files, where the buyer renews the updates and stops the emails about them. And the page where somebody who has lost that link asks for it with the email address. Whether an order is paid is decided in core/shop.ts, what it opens in core/shop-link.ts, and whether a discount
// code counts in core/discounts.ts, and nowhere here.
import type { Context, Hono } from 'hono';
import { findCode, hasCodeFor, isFree, quoteOf, type CodeTrouble, type Discount, type Quote } from '../core/discounts.js';
import { KzError } from '../core/errors.js';
import { rateSpent, takeRate } from '../core/leads.js';
import type { Platform } from '../core/platform.js';
import { loadPublished } from '../core/publish.js';
import { emailStr } from '../core/schema.js';
import { sha256Hex } from '../core/sha256.js';
import { SHOP_LIMITS, formNumber, givesRefunds, isTest, madeWith, offerOf, orderOf, paidRenewals, priceText, productOf, products, type Led, type Offer, type OrderRow, type Renewal, type Wanted } from '../core/shop.js';
import { sendFile } from '../core/shop-files.js';
import { countDownload, fileFor, includedUntil, isOpen, isReturn, orderOfKey, orderPath, returnProof, versionsAfter, versionsFor } from '../core/shop-link.js';
import { discountRows, holderOf, productName, receiptRows, receiptTerms, sellerLine, small } from '../core/shop-mail.js';
import { contactOf } from '../core/shop-seller.js';
import type { Site, SiteData } from '../core/site.js';
import { DOWNLOADS, downloadsPath } from '../core/urls.js';
import { escAttr, escHtml, randomHex } from '../core/util.js';
import { t } from '../i18n/access.js';
import { formatDate, pick } from '../i18n/index.js';
import { homeHref } from '../render/chrome.js';
import { urlTableOf } from '../render/page.js';
import { notesHtml } from '../render/product.js';
import type { Helpers } from './oauth.js';
import { pageLocale, unpublishedPage } from './platform-page.js';
import { rangeOf } from './range.js';
import { legalLinks, shopPage } from './shop-page.js';

const CHECKOUT = '/_kz/shop/checkout';
const MAX_FORM = 8 * 1024, MAX_EVENT = 256 * 1024;

/** `payHost`: only the page with the form may lead to PayPal. Logo, icon and fonts come from the host of the page: the address of an order is a private link, and no other host may hear of it. */
const headers = (payHost = ''): Record<string, string> => ({
  'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; font-src 'self'; form-action 'self'${payHost && ` ${payHost}`}; base-uri 'none'; frame-ancestors 'none'`,
  'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
});

/** A file goes to the disk and is never shown: it can be anything, and it comes from the address of the website. */
const attachment = (name: string) => `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\%]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
/** The size of a file, in MB as computers show it. */
const sizeText = (bytes: number, lang: string) => {
  const [n, unit] = bytes < 1024 ? [bytes, 'byte'] : bytes < 1024 ** 2 ? [bytes / 1024, 'kilobyte'] : [bytes / 1024 ** 2, 'megabyte'];
  return new Intl.NumberFormat(lang, { style: 'unit', unit, maximumFractionDigits: n < 10 ? 1 : 0 }).format(n);
};

/** What the pages need to know of a request. */
interface Here { site: Site; live: SiteData; lang: string; ticket?: string }
/** Why a discount code does not count here. rate: too many wrong ones came, so this one was not looked up. */
type NoCode = CodeTrouble | 'rate';

/**
 * Whether a form may make an order: only as `same`, when it showed what the server counts now and the button that buys or renews has sent it. other: it comes with another code than the one that it
 * showed, or from the button beside the code, or it has not shown yet that nothing is to be paid; then the buyer sees the sum first, and nobody has changed a price. final: refunds were switched off
 * after the buyer had opened the page, which did not say so.
 */
function compare(sent: Record<string, string>, q: Quote, site: Site): 'same' | 'changed' | 'other' | 'final' {
  if ((sent.applied ?? '') !== (q.code ?? '')) return 'other';
  if (sent.price !== `${q.due} ${q.currency}`) return 'changed';
  if (!givesRefunds(site) && sent.final !== '1') return 'final';
  return sent.apply !== undefined || (q.due === 0 && !formNumber(sent.form)) ? 'other' : 'same';
}
const hiddenInputs = (fields: Record<string, string>) => Object.entries(fields).map(([name, value]) => `<input type="hidden" name="${name}" value="${escAttr(value)}">`).join('');
/**
 * What a form says of its price and of refunds, for compare, and its random number, with which it makes one purchase however often it is sent (Shop.sentBefore). `number`: the one that it was sent with
 * when it is shown once more, so that what comes of it takes the place of what it has made before.
 */
const priceFields = (q: Quote, site: Site, number = randomHex(16)): Record<string, string> => ({ price: `${q.due} ${q.currency}`, ...(q.code === null ? {} : { applied: q.code }), form: number, ...(givesRefunds(site) ? {} : { final: '1' }) });
/** What a form asks for, to know it again when it is sent twice; undefined when it only wants to see the price: the button beside the code has sent it, or the code is another one than it showed. */
function wanted(sent: Record<string, string>, of: Pick<Wanted, 'product' | 'email' | 'renews'>): Wanted | undefined {
  const code = (sent.code ?? '').trim().toUpperCase();
  return sent.apply !== undefined || code !== (sent.applied ?? '') ? undefined : { ...of, price: sent.price ?? '', code: code || null };
}
/** Stands above the button that pays or renews while refunds are switched off. `error`: the message at the top; when that says it already, it is not said again. */
const finalLine = (lang: string, site: Site, error = '') => (givesRefunds(site) || error === t(lang, 'shop.final') ? '' : `<p>${escHtml(t(lang, 'shop.final'))}</p>\n`);
/** The quiet link to where a buyer gets the private links again. `newTab`: like the legal links, so that nobody loses what is typed. */
const downloadsLine = (lang: string, key: string, newTab = false) => `<p><small><a href="${escAttr(downloadsPath(lang))}"${newTab ? ' target="_blank" rel="noopener"' : ''}>${escHtml(t(lang, key))}</a></small></p>`;
const listHtml = (rows: [string, string][]) => `<dl>${rows.map(([label, value]) => `<dt>${escHtml(label)}</dt><dd>${escHtml(value)}</dd>`).join('')}</dl>`;
/** The price before, the discount and what is to be paid; nothing without a code. */
const sumsHtml = (lang: string, q: Quote) => (q.code === null ? '' : `${listHtml([...discountRows(lang, q), [t(lang, 'shop.due'), priceText(q.due, q.currency, lang)]])}\n`);
/** The line for a code. Its button sends the same form, and a field that is still empty does not hold it back. `apply` tells it from the button that buys; the Enter key in a field sends it too. */
const codeLine = (lang: string, q: Quote) => `<div class="code"><label>${escHtml(t(lang, 'shop.code'))}<input name="code" maxlength="60" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${escAttr(q.code ?? '')}"></label><button class="second" type="submit" name="apply" value="1" formnovalidate>${escHtml(t(lang, 'shop.code.apply'))}</button></div>\n`;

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
  const checkoutUrl = ({ lang, ticket }: Here, product: string, code?: string) => `${CHECKOUT}?${new URLSearchParams({ product, lang, ...(code ? { code } : {}), ...(ticket ? { test: ticket } : {}) })}`;
  const show = (c: Context, { live, lang }: Here, status: number, o: { title: string; body: string; test?: boolean; payHost?: string; hasLegal?: boolean }) =>
    c.html(shopPage(o.title, `${o.test ? `<p class="note">${escHtml(t(lang, 'shop.test'))}</p>` : ''}<h1>${escHtml(o.title)}</h1>\n${o.body}`, lang, live, o), status as 200, headers(o.payHost));
  const closed = (c: Context, at: Here) => show(c, at, 404, { title: t(at.lang, 'shop.closed'), body: `<p>${escHtml(t(at.lang, 'shop.closed.text'))}</p>` });
  /** The purchase is deleted, which happens only when no money was taken. Said only to the browser of its buyer: anybody else gets the same answer as for an id that never was. */
  const ended = (c: Context, at: Here, id: string) => (!isReturn(at.site, id, c.req.query('proof')) ? closed(c, at) : show(c, at, 200, {
    title: t(at.lang, 'shop.ended'), body: `<p>${escHtml(t(at.lang, 'shop.ended.text'))}</p><p><a class="button" href="${escAttr(homeHref(at.live.settings, urlTableOf(at.live), at.lang))}">${escHtml(t(at.lang, 'shop.ended.home'))}</a></p>`,
  }));

  /** The product of the checkout with its price of now, where this visitor may buy it. `but`: the purchase that the same form has made before, whose place is that of this visitor. */
  const onOffer = (c: Context, { site, ticket }: Here, id: string, but?: string): Offer | undefined => {
    const p = productOf(site, id);
    return p?.onSale && shop.open(site, c.req.header('host'), ticket) ? offerOf(site, p, shop.mode(site), platform.now(), but) : undefined;
  };

  /** The counters of one visitor and of the whole website. */
  const limits = (c: Context, site: Site, key: string, one = SHOP_LIMITS.checkout, all = SHOP_LIMITS.checkouts) => [{ key: `${key}:${hashed(site, h.ip(c) ?? 'unknown')}`, ...one }, { key, ...all }];
  const hashed = (site: Site, what: string) => sha256Hex(`${site.slug}|${what}`).slice(0, 24);
  /** Whether this visitor may begin another order now. */
  const mayBuy = (c: Context, site: Site): boolean => takeRate(site.db, limits(c, site, 'shop'), platform.now().getTime());

  /** The discount code that somebody has sent, or why it does not count. Only one that does not count is a try; after too many of them none is looked up, so nobody learns a code by guessing. */
  const codeIn = (c: Context, site: Site, typed: string | undefined, p: { product: string; currency: string; renewal: boolean }, but?: string): { discount?: Discount; no?: NoCode } => {
    if (!typed?.trim()) return {};
    const now = platform.now(), tries = limits(c, site, 'shop-code');
    if (rateSpent(site.db, tries, now.getTime())) return { no: 'rate' };
    const found = findCode(site, typed, { ...p, mode: shop.mode(site), now }, but);
    if (found.no) takeRate(site.db, tries, now.getTime());
    return found;
  };
  const noCode = (lang: string, no: NoCode) => t(lang, no === 'rate' ? 'shop.err.rate' : `shop.code.${no}`);
  const changedText = (lang: string, q: Quote) => t(lang, 'shop.changed', { price: priceText(q.due, q.currency, lang) });
  /** Why a form is shown once more; '' when the buyer has only entered a code. */
  const againText = (lang: string, q: Quote, is: ReturnType<typeof compare>) => (is === 'changed' ? changedText(lang, q) : is === 'final' ? t(lang, 'shop.final') : '');
  const hasLine = (site: Site, q: Quote, product: string, renewal: boolean) => q.code !== null || hasCodeFor(site, { product, currency: q.currency, renewal, mode: shop.mode(site), now: platform.now() });

  const form = (c: Context, at: Here, p: Offer, status: number, o: { email?: string; error?: string; discount?: Discount; number?: string } = {}) => {
    const { site, live, lang, ticket } = at, say = (key: string, vars?: Record<string, string>) => escHtml(t(lang, key, vars)), price = (amount: number) => priceText(amount, p.currency, lang);
    const q = quoteOf(p.now, p.currency, o.discount), free = q.due === 0;
    return show(c, at, status, {
      title: pick(p.name, lang, live.settings), test: isTest(shop.mode(site)), ...(free ? {} : { payHost: shop.payHost(site) }), hasLegal: true,
      body: `<p class="price">${escHtml(price(q.due))}</p>
${p.launch ? `<p>${say('shop.launch', { price: price(p.price) })}</p>` : ''}${sumsHtml(lang, q)}${o.error ? `<p class="err" role="alert">${escHtml(o.error)}</p>` : ''}
<form method="post" action="${CHECKOUT}">
${hiddenInputs({ product: p.id, ...priceFields(q, site, o.number), lang, ...(ticket ? { test: ticket } : {}) })}
<label>${say('shop.email')}<small>${say('shop.email_hint')}</small><input name="email" type="email" required maxlength="254" autocomplete="email" value="${escAttr(o.email ?? '')}"></label>
${hasLine(site, q, p.id, false) ? codeLine(lang, q) : ''}${finalLine(lang, site, o.error)}<button type="submit">${say(free ? 'shop.get' : 'shop.pay')}</button>
</form>
${legalLinks(live, lang)}${free ? '' : `<p><small>${say('shop.pay_hint')}</small></p>\n`}${downloadsLine(lang, 'shop.links.bought', true)}`,
    });
  };

  app.get(CHECKOUT, (c) => {
    const at = here(c, c.req.query('lang'), c.req.query('test'));
    if (at instanceof Response) return at;
    const p = onOffer(c, at, c.req.query('product') ?? '');
    if (!p) return closed(c, at);
    const { discount, no } = codeIn(c, at.site, c.req.query('code'), { product: p.id, currency: p.currency, renewal: false });
    return form(c, at, p, no === 'rate' ? 429 : 200, { discount, ...(no ? { error: noCode(at.lang, no) } : {}) });
  });

  app.post(CHECKOUT, async (c) => {
    const sent = Object.fromEntries(new URLSearchParams(await h.readBody(c.req.raw, MAX_FORM))), at = here(c, sent.lang, sent.test || undefined);
    if (at instanceof Response) return at;
    const { site, live, lang, ticket } = at, email = (sent.email ?? '').trim(), number = formNumber(sent.form), left = madeWith(site, number)?.id;
    const p = onOffer(c, at, sent.product ?? '', left), origin = shop.originFor(site, c.req.header('host'), h.origin(c));
    const codeFor = (offer: Offer) => codeIn(c, site, sent.code, { product: offer.id, currency: offer.currency, renewal: false }, left);
    const failed = (e: unknown, discount: Discount | undefined) => {
      if (!(e instanceof KzError)) throw e;
      platform.log('warn', 'a checkout did not reach PayPal', { site: site.slug, product: p?.id, error: e.message });
      return p ? form(c, at, p, 502, { number, email, discount, error: t(lang, 'shop.err.paypal') }) : closed(c, at);
    };
    // Sent twice. The product may be off sale by now, or the last place or the code used up by this very purchase.
    const before = shop.sentBefore(site, number, wanted(sent, { product: sent.product ?? '', email, renews: null }));
    if (before) {
      try { return goOn(c, at, await before); } catch (e) { return failed(e, p && codeFor(p).discount); }
    }
    if (!p || !origin) return closed(c, at);
    const { discount, no } = codeFor(p);
    if (no) return form(c, at, p, no === 'rate' ? 429 : 409, { number, email, error: noCode(lang, no) });
    // Before the count of tries: whoever only has to say yes to a new price has not tried to buy yet.
    const q = quoteOf(p.now, p.currency, discount), is = compare(sent, q, site);
    if (is !== 'same') return form(c, at, p, is === 'other' ? 200 : 409, { number, email, discount, error: againText(lang, q, is) });
    if (!emailStr.safeParse(email).success) return form(c, at, p, 400, { number, email, discount, error: t(lang, 'lead.err.email') });
    if (!mayBuy(c, site)) return form(c, at, p, 429, { number, email, discount, error: t(lang, 'shop.err.rate') });
    try {
      const r = await shop.checkout(site, { product: p.id, shown: { amount: q.due, currency: q.currency }, email, locale: lang, origin, name: pick(p.name, lang, live.settings), ticket, code: discount?.code, form: number });
      if ('no' in r) return form(c, at, p, 409, { number, email, error: noCode(lang, r.no) });
      if ('changed' in r) return form(c, at, r.offer, 409, { number, email, discount, error: changedText(lang, r.changed) });
      return goOn(c, at, r);
    } catch (e) { return failed(e, discount); }
  });

  /** The page of the order that `o` belongs to, when it has a download. Once the seller has sent another link, an address from before does not lead to the new one. */
  const pathOf = (site: Site, o: OrderRow): string | undefined => {
    const holder = holderOf(site, o);
    return isOpen(holder) && holder.link === (o.renews ? o.link : 1) ? orderPath(site, holder) : undefined;
  };
  /** The same when this browser is that of its buyer. */
  const homeOf = (site: Site, o: OrderRow, proof: string | undefined): string | undefined => (isReturn(site, o.id, proof) ? pathOf(site, o) : undefined);
  const noLink = (c: Context, at: Here) => show(c, at, 404, { title: t(at.lang, 'shop.no_link'), body: `<p>${escHtml(t(at.lang, 'shop.no_link.text'))}</p>${products(at.site).length ? `<p><a class="button" href="${escAttr(downloadsPath(at.lang))}">${escHtml(t(at.lang, 'shop.links'))}</a></p>` : ''}` });
  /** An order with nothing to pay leads straight to its download. */
  const toPage = (c: Context, at: Here, o: OrderRow) => {
    const path = pathOf(platform.site(at.site.slug), o);
    return path ? goTo(c, path) : noLink(c, at);
  };
  /** Where a form leads: to PayPal, to the page of an order that is paid, or to the one that says how it stands while PayPal has not decided or the seller has to look. */
  const goOn = (c: Context, at: Here, { order, approve }: Led) => {
    if (approve) return goTo(c, approve, shop.payHost(at.site));
    const site = platform.site(at.site.slug), o = orderOf(site, order)!;
    return o.status === 'paid' || o.status === 'refunded' ? toPage(c, at, o) : goTo(c, `/_kz/shop/return?${new URLSearchParams({ order, proof: returnProof(site, order), lang: at.lang, ...(at.ticket ? { test: at.ticket } : {}) })}`);
  };

  /** What became of an order. Each page says whether money was taken, and what to do. `key`: the text, mostly that of the status. `proof`: see returnProof. Without it whoever asks has only the id of the order, like everybody who may read orders, and does not get to know its discount code. Only an order has a number, an unfinished purchase none. */
  const result = (c: Context, at: Here, o: OrderRow, key: string, proof = '') => {
    const { site, live, lang } = at, product = productOf(site, o.product), name = productName(site, o, lang, live.settings), now = product && offerOf(site, product, shop.mode(site), platform.now());
    // What it costs now: without the code when that was the reason, or when this is not the browser of the buyer, else with it while it counts.
    const code = o.code && !o.code_gone && isReturn(site, o.id, proof) ? o.code : undefined, gone = key === 'launch_over' && o.code_gone, cost = product && now && (o.renews ? product.renewalPrice ?? product.price : now.now);
    const next = now && cost !== undefined ? quoteOf(cost, now.currency, code ? findCode(site, code, { product: o.product, currency: now.currency, renewal: !!o.renews, mode: shop.mode(site), now: platform.now() }).discount : undefined) : undefined;
    const vars = { product: name, ...(o.order_at ? { number: o.number } : {}), price: key === 'launch_over' && next ? priceText(next.due, next.currency, lang) : priceText(o.amount, o.currency, lang) }, words = gone ? 'code.gone' : key === 'paid' && isFree(o) ? 'free' : key;
    const again = ['open', 'cancelled', 'refused', 'launch_over', 'expired'].includes(key), wait = key === 'pending' || key === 'unknown';
    const home = o.renews ? homeOf(site, o, proof) : undefined;
    // Who wanted to renew does not want to buy the product once more.
    const link = o.renews && !wait ? (home ? `<p><a class="button" href="${escAttr(code ? `${home}?${new URLSearchParams({ code })}` : home)}">${escHtml(t(lang, 'shop.files'))}</a></p>` : '') : again && now?.onSale ? `<p><a class="button" href="${escAttr(checkoutUrl(at, o.product, code))}">${escHtml(t(lang, 'shop.again'))}</a></p>`
      : wait ? `<p><a class="button" href="${escAttr(`/_kz/shop/return?${new URLSearchParams({ order: o.id, ...(proof ? { proof } : {}), lang, ...(at.ticket ? { test: at.ticket } : {}) })}`)}">${escHtml(t(lang, 'shop.check'))}</a></p>` : '';
    // What was agreed at the purchase, whatever the switch says now. Where no money was taken nothing was sold, and the checkout says it before the next try.
    const terms = (again ? [] : receiptTerms(lang, o)).map((x) => `<p>${escHtml(x)}</p>`).join('');
    return show(c, at, 200, { title: t(lang, `shop.${words}`), test: isTest(o.mode), body: `${gone ? `<p>${escHtml(noCode(lang, gone))}</p>` : ''}<p>${escHtml(t(lang, `shop.${words}.text`, vars))}</p>${key === 'paid' ? `<p>${escHtml(t(lang, 'shop.paid.mail'))}</p>` : ''}${terms}${link}${o.order_at ? `\n<p><small>${escHtml(t(lang, 'shop.number', vars))}</small></p>` : ''}` });
  };
  /** The order of a page that PayPal leads back to, in the language in which it was made; the address has that too, for when the purchase is gone. */
  const ofOrder = (c: Context): { at: Here; id: string } | Response => {
    const slug = h.siteOf(c), id = c.req.query('order') ?? '', o = slug ? platform.site(slug).db.get<{ locale: string }>('SELECT locale FROM orders WHERE id=?', id) : undefined, at = here(c, o?.locale ?? c.req.query('lang'), c.req.query('test'));
    return at instanceof Response ? at : o ? { at, id } : ended(c, at, id);
  };
  const goTo = (c: Context, where: string, payHost = '') => {
    for (const [name, value] of Object.entries(headers(payHost))) c.header(name, value);
    return c.redirect(where, 303);
  };
  /** An open order: nothing was taken, or PayPal was asked for the money and the answer is not here yet. */
  const pageOf = (o: OrderRow) => (o.status === 'open' && (o.capture_at || o.last_error) ? 'unknown' : o.status);

  app.get('/_kz/shop/return', async (c) => {
    const r = ofOrder(c);
    if (r instanceof Response) return r;
    const o = await shop.returned(r.at.site, r.id), proof = c.req.query('proof'), site = platform.site(r.at.site.slug);
    // Another process, or this very answer of PayPal, has deleted it.
    if (!o) return ended(c, r.at, r.id);
    const home = o.paid_at && ['paid', 'refunded'].includes(o.status) ? homeOf(site, o, proof) : undefined;
    if (home) return goTo(c, home);
    return result(c, r.at, o, pageOf(o), proof);
  });
  app.get('/_kz/shop/cancel', (c) => {
    const r = ofOrder(c);
    if (r instanceof Response) return r;
    const { site } = r.at;
    shop.cancel(site, r.id, c.req.query('proof'));
    const o = orderOf(site, r.id);
    if (!o) return ended(c, r.at, r.id);
    const page = pageOf(o);
    return result(c, r.at, o, page === 'open' ? 'cancelled' : page, c.req.query('proof'));
  });

  /** The order of a private address with the published website. The same answer for everything that is no key, or not any more. */
  const ofKey = (c: Context): { at: Here; o: OrderRow } | Response => {
    const slug = h.siteOf(c), o = slug ? orderOfKey(platform.site(slug), c.req.param('key') ?? '') : undefined, at = here(c, o?.locale, undefined);
    if (at instanceof Response) return at;
    return o ? { at, o } : noLink(c, at);
  };

  /** Until when new versions are included, where they come and whether an email says so, which ones came later, what a renewal costs, and the way to the emails about them. `error`: the message at the top of the page. */
  const updates = ({ site, lang }: Here, o: OrderRow, renewal: Renewal | undefined, q: Quote | undefined, error: string, number?: string): string => {
    if (o.status !== 'paid' || o.refund_at) return '';
    const say = (key: string, vars?: Record<string, string>) => escHtml(t(lang, key, vars)), until = includedUntil(o), over = until < site.iso(), later = over ? versionsAfter(site, o) : [], own = orderPath(site, o);
    return `<h2>${say('shop.updates')}</h2>
<p>${say(over ? 'shop.updates.over' : 'shop.updates.until', { date: formatDate(until, lang) })}</p>${over ? '' : `\n<p>${say(platform.mails.reaches(site, o) ? 'shop.updates.mail' : 'shop.updates.here')}</p>`}
${later.length ? `<p>${say('shop.updates.later')}</p><ul>${later.map((v) => `<li>${say('shop.version', { version: v.label })} <small>(${escHtml(formatDate(v.releasedAt!, lang))})</small></li>`).join('')}</ul>\n` : ''}${renewal && q ? `<p>${say('shop.renew.text', { price: priceText(q.before, q.currency, lang), date: formatDate(renewal.until, lang) })}</p>
${sumsHtml(lang, q)}<form method="post" action="${escAttr(`${own}/renew`)}">${hiddenInputs(priceFields(q, site, number))}${hasLine(site, q, o.product, true) ? codeLine(lang, q) : ''}${finalLine(lang, site, error)}<button type="submit">${q.due === 0 ? say('shop.renew.free') : say('shop.renew', { price: priceText(q.due, q.currency, lang) })}</button></form>\n` : ''}<p><small><a href="${escAttr(`${own}/emails`)}">${say('shop.notices')}</a></small></p>`;
  };

  /** `discount`: the code with which the buyer would renew. `number`: that of the form which was sent. */
  const orderPage = (c: Context, at: Here, o: OrderRow, status = 200, error = '', discount?: Discount, number?: string) => {
    const { site, live, lang } = at;
    if (!isOpen(o)) return result(c, at, o, pageOf(o));
    const say = (key: string, vars?: Record<string, string>) => escHtml(t(lang, key, vars)), name = productName(site, o, lang, live.settings), refunded = o.status === 'refunded';
    const renewal = shop.renewalFor(site, o, c.req.header('host')), q = renewal && quoteOf(renewal.price, renewal.currency, discount), free = isFree(o);
    const seller: [string, string] = [t(lang, 'shop.receipt.seller'), sellerLine(live.settings)];
    // That there are no refunds stands once on the page: at the button of the renewal or in the message at the top while they are off, else under the last receipt that has it.
    const renewals = paidRenewals(site, o.id), last = renewal && !givesRefunds(site) ? undefined : [o, ...renewals].findLast((r) => r.no_refunds);
    const receipt = (r: OrderRow, rows: [string, string][]) => [listHtml(rows), ...(r === last ? receiptTerms(lang, r) : []).map((x) => `<p>${escHtml(x)}</p>`)].join('\n');
    const receipts = [
      receipt(o, [...receiptRows({ product: name, locale: lang, order: o }), seller, [t(lang, 'shop.receipt.updates'), formatDate(o.updates_until!, lang)]]),
      ...renewals.map((r) => receipt(r, [...receiptRows({ product: productName(site, r, lang, live.settings), locale: lang, order: r }), seller])),
    ];
    const versions = versionsFor(site, o).map((v) => `<h3>${say('shop.version', { version: v.label })}</h3>
<p><small>${escHtml(formatDate(v.releasedAt!, lang))}</small></p>
${v.files.map((f) => `<p><a class="button" href="${escAttr(`${orderPath(site, o)}/${encodeURIComponent(v.label)}/${encodeURIComponent(f.name)}`)}">${say('shop.download')}</a></p>
<p>${escHtml(f.name)} <small>(${escHtml(sizeText(f.size, lang))})</small><br><small>SHA-256: <code>${f.sha}</code></small></p>`).join('\n')}
${notesHtml(pick(v.notes, lang, live.settings))}`);
    return show(c, at, status, {
      title: t(lang, refunded ? 'shop.refunded.order' : free ? 'shop.free' : 'shop.paid'), test: isTest(o.mode), ...(q?.due ? { payHost: shop.payHost(site) } : {}),
      body: `${error ? `<p class="err" role="alert">${escHtml(error)}</p>` : ''}${o.refund_at ? `<p class="note">${say('shop.refunding')}</p>` : ''}${refunded ? `${o.paypal_order ? `<p>${say('shop.refunded.text')}</p>` : ''}<p>${say('shop.refunded.keeps')}</p>` : `<p>${say(free ? 'shop.free.text' : 'shop.paid.text', { product: name, price: priceText(o.amount, o.currency, lang) })}</p>`}
<h2>${say('shop.files')}</h2>
<p>${say(versions.length ? 'shop.files.text' : 'shop.files.none')}</p>
${downloadsLine(lang, 'shop.links.lost')}
${versions.join('\n')}${versions.length ? `\n<p><small>${say('shop.receipt.sha')}</small></p>` : ''}
${updates(at, o, renewal, q, error, number)}
<h2>${say('shop.receipt')}</h2>
${receipts.join('\n')}`,
    });
  };
  app.get('/_kz/shop/o/:key', (c) => {
    const r = ofKey(c);
    if (r instanceof Response) return r;
    const { at, o } = r, renewal = shop.renewalFor(at.site, o, c.req.header('host'));
    const { discount, no } = renewal ? codeIn(c, at.site, c.req.query('code'), { product: o.product, currency: renewal.currency, renewal: true }) : {};
    return orderPage(c, at, o, no === 'rate' ? 429 : 200, no ? noCode(at.lang, no) : '', discount);
  });

  /** The buyer pays for more months. The order that is made is one of its own, and the page and its link stay these. */
  app.post('/_kz/shop/o/:key/renew', async (c) => {
    const sent = Object.fromEntries(new URLSearchParams(await h.readBody(c.req.raw, MAX_FORM))), r = ofKey(c);
    if (r instanceof Response) return r;
    const { at, o } = r, { site, live, lang } = at, number = formNumber(sent.form), left = madeWith(site, number)?.id;
    const host = c.req.header('host'), renewal = shop.renewalFor(site, o, host), origin = shop.originFor(site, host, h.origin(c));
    const codeFor = (offer: Renewal) => codeIn(c, site, sent.code, { product: o.product, currency: offer.currency, renewal: true }, left);
    const again = (status: number, error: string, discount?: Discount) => orderPage(c, at, o, status, error, discount, number);
    const failed = (e: unknown, discount: Discount | undefined) => {
      if (!(e instanceof KzError)) throw e;
      platform.log('warn', 'a renewal did not reach PayPal', { site: site.slug, order: o.id, error: e.message });
      return again(502, t(lang, 'shop.err.paypal'), discount);
    };
    // Nobody is led to pay for an order whose money goes back.
    const before = shop.sentBefore(site, number, o.status === 'paid' && !o.refund_at ? wanted(sent, { product: o.product, email: o.email, renews: o.id }) : undefined);
    if (before) {
      try { return goOn(c, at, await before); } catch (e) { return failed(e, renewal && codeFor(renewal).discount); }
    }
    if (!renewal || !origin) return again(409, t(lang, 'shop.closed.text'));
    const { discount, no } = codeFor(renewal);
    if (no) return again(no === 'rate' ? 429 : 409, noCode(lang, no));
    const q = quoteOf(renewal.price, renewal.currency, discount), is = compare(sent, q, site);
    if (is !== 'same') return again(is === 'other' ? 200 : 409, againText(lang, q, is), discount);
    if (!mayBuy(c, site)) return again(429, t(lang, 'shop.err.rate'), discount);
    try {
      const made = await shop.checkout(site, { product: o.product, shown: { amount: q.due, currency: q.currency }, email: o.email, locale: o.locale, origin, name: productName(site, { product: o.product, kind: 'renewal' }, lang, live.settings), renews: { id: o.id, host }, code: discount?.code, form: number });
      if ('no' in made) return again(409, noCode(lang, made.no));
      if ('changed' in made) return again(409, changedText(lang, made.changed), discount);
      return goOn(c, at, made);
    } catch (e) { return failed(e, discount); }
  });

  /** Whether the buyer hears of new versions. To open the page changes nothing: programs that check emails open every link in them. The button does. */
  const notices = (c: Context, { at, o }: { at: Here; o: OrderRow }) => {
    const { site, live, lang } = at, off = platform.mails.declined(site, o), own = orderPath(site, o), say = (key: string, vars?: Record<string, string>) => escHtml(t(lang, key, vars));
    return show(c, at, 200, {
      title: t(lang, 'shop.notices'), test: isTest(o.mode),
      body: `<p>${say(off ? 'shop.notices.off' : 'shop.notices.on', { product: productName(site, o, lang, live.settings) })}</p>
<form method="post" action="${escAttr(`${own}/emails`)}"><input type="hidden" name="want" value="${off ? 'yes' : 'no'}"><button type="submit">${say(off ? 'shop.notices.start' : 'shop.notices.stop')}</button></form>
<p><a href="${escAttr(own)}">${say('shop.files')}</a></p>`,
    });
  };
  app.get('/_kz/shop/o/:key/emails', (c) => {
    const r = ofKey(c);
    return r instanceof Response ? r : notices(c, r);
  });
  app.post('/_kz/shop/o/:key/emails', async (c) => {
    const want = new URLSearchParams(await h.readBody(c.req.raw, MAX_FORM)).get('want'), r = ofKey(c);
    if (r instanceof Response) return r;
    if (want === 'yes' || want === 'no') platform.mails.decline(r.at.site, r.o, want === 'no');
    return notices(c, r);
  });

  app.get('/_kz/shop/o/:key/:version/:file', (c) => {
    const r = ofKey(c);
    if (r instanceof Response) return r;
    const { at, o } = r, { site, lang } = at, f = fileFor(site, o, c.req.param('version'), c.req.param('file'));
    if (!f) return show(c, at, 404, { title: t(lang, 'shop.no_file'), body: `<p>${escHtml(t(lang, 'shop.no_file.text'))}</p><p><a class="button" href="${escAttr(orderPath(site, o))}">${escHtml(t(lang, 'shop.files'))}</a></p>` });
    const etag = `"${f.sha}"`, range = rangeOf((c.req.header('if-range') ?? etag) === etag ? c.req.header('range') : undefined, f.size);
    const about = { ...headers(), 'cache-control': 'private, no-store', 'content-type': 'application/octet-stream', 'accept-ranges': 'bytes', etag };
    if (range === 'none') return c.body(null, 416, { ...about, 'content-range': `bytes */${f.size}` });
    // A browser that goes on with a download asks from the middle: that is no second one.
    const get = c.req.method === 'GET';
    if (get && !range?.start) countDownload(platform, site.slug, o.id);
    const { start, end } = range ?? { start: 0, end: f.size - 1 };
    return new Response(get ? sendFile(platform, site.slug, f, range) : null, { status: range ? 206 : 200, headers: { ...about, 'content-disposition': attachment(f.name), 'content-length': String(end - start + 1), ...(range ? { 'content-range': `bytes ${start}-${end}/${f.size}` } : {}) } });
  });

  /** Whom a buyer asks when the page does not help (else) or cannot send anything (off): each has a text for an address, for a number and for a website that names neither. */
  const askSeller = ({ live, lang }: Here, when: 'else' | 'off') => {
    const contact = contactOf(live.settings);
    return `<p>${escHtml(t(lang, `shop.links.${when}.${contact?.kind ?? 'none'}`, { contact: '\u0001' })).replace('\u0001', () => `<a href="${escAttr(contact!.href)}">${escHtml(contact!.text)}</a>`)}</p>`;
  };
  /** The page where a buyer asks for the links again; an answer when it has no form: nothing was ever for sale here, or no email can go out, and then it promises none. */
  const downloads = (c: Context, wish: string | undefined): Here | Response => {
    const at = here(c, wish, undefined);
    if (at instanceof Response) return at;
    if (!products(at.site).length) return closed(c, at);
    return shop.sendsLinks(at.site, c.req.header('host')) ? at : show(c, at, 200, { title: t(at.lang, 'shop.links'), body: askSeller(at, 'off') });
  };
  const linksForm = (c: Context, at: Here, status = 200, error = '') => show(c, at, status, {
    title: t(at.lang, 'shop.links'),
    body: `<p>${escHtml(t(at.lang, 'shop.links.intro'))}</p>${error ? `<p class="err" role="alert">${escHtml(error)}</p>` : ''}
<form method="post" action="${DOWNLOADS}">${hiddenInputs({ lang: at.lang })}
<label>${escHtml(t(at.lang, 'shop.email'))}<input name="email" type="email" required maxlength="254" autocomplete="email"></label>
<button type="submit">${escHtml(t(at.lang, 'shop.links.send'))}</button>
</form>`,
  });
  app.get(DOWNLOADS, (c) => {
    const at = downloads(c, c.req.query('lang'));
    if (at instanceof Response) return at;
    const say = (key: string) => escHtml(t(at.lang, key));
    return c.req.query('sent') !== '1' ? linksForm(c, at) : show(c, at, 200, {
      title: t(at.lang, 'shop.links.sent'), body: `<p>${say('shop.links.sent.text')}</p><p>${say('shop.links.sent.try')}</p>${askSeller(at, 'else')}<p><a class="button" href="${escAttr(downloadsPath(at.lang))}">${say('shop.links.other')}</a></p>`,
    });
  });
  /**
   * Nobody may learn here whether an address has orders. So the answer is made from the counters alone and is the same when that of the address is used up, and the orders are looked up after it. The
   * address stands in no URL, in no log and not on the page again.
   */
  app.post(DOWNLOADS, async (c) => {
    const sent = Object.fromEntries(new URLSearchParams(await h.readBody(c.req.raw, MAX_FORM))), at = downloads(c, sent.lang);
    if (at instanceof Response) return at;
    const { site, lang } = at, { slug } = site, address = small((sent.email ?? '').trim()), now = platform.now().getTime();
    if (!emailStr.safeParse(address).success) return linksForm(c, at, 400, t(lang, 'lead.err.email'));
    if (!takeRate(site.db, limits(c, site, 'shop-links', SHOP_LIMITS.links, SHOP_LIMITS.allLinks), now)) return linksForm(c, at, 429, t(lang, 'shop.err.rate'));
    const who = hashed(site, address), may = takeRate(site.db, [{ key: `shop-links-hour:${who}`, ...SHOP_LIMITS.linksHour }, { key: `shop-links-day:${who}`, ...SHOP_LIMITS.linksDay }], now);
    platform.ports.runner.defer('shop-links', async () => { if (may) await platform.mails.askLinks(slug, address); });
    return goTo(c, `${DOWNLOADS}?${new URLSearchParams({ sent: '1', lang })}`);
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
