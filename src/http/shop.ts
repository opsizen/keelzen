// What a buyer sees of the shop, below /_kz/shop/: the checkout, and the pages to which PayPal leads back. Made by the server in the language of the page that they come from and in the
// look of the website (shop-page.ts), without JavaScript, never cached and never indexed. And the address that PayPal itself calls, and the private page of an order with its receipt and
// its files, where the buyer renews the updates and stops the emails about them. Whether an order is paid is decided in core/shop.ts, and what it opens in core/shop-link.ts, and nowhere here.
import type { Context, Hono } from 'hono';
import { KzError } from '../core/errors.js';
import { takeRate } from '../core/leads.js';
import type { Platform } from '../core/platform.js';
import { loadPublished } from '../core/publish.js';
import { emailStr } from '../core/schema.js';
import { sha256Hex } from '../core/sha256.js';
import { SHOP_LIMITS, isTest, offerOf, orderOf, paidRenewals, priceText, productOf, type Offer, type OrderRow } from '../core/shop.js';
import { sendFile } from '../core/shop-files.js';
import { countDownload, fileFor, includedUntil, isOpen, isReturn, orderOfKey, orderPath, versionsAfter, versionsFor } from '../core/shop-link.js';
import { holderOf, productName, receiptRows, sellerLine } from '../core/shop-mail.js';
import type { Site, SiteData } from '../core/site.js';
import { escAttr, escHtml } from '../core/util.js';
import { t } from '../i18n/access.js';
import { formatDate, pick } from '../i18n/index.js';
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
  const show = (c: Context, { live, lang }: Here, status: number, o: { title: string; body: string; test?: boolean; payHost?: string; hasLegal?: boolean }) =>
    c.html(shopPage(o.title, `${o.test ? `<p class="note">${escHtml(t(lang, 'shop.test'))}</p>` : ''}<h1>${escHtml(o.title)}</h1>\n${o.body}`, lang, live, o), status as 200, headers(o.payHost));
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
      title: pick(p.name, lang, live.settings), test: isTest(shop.mode(site)), payHost: shop.payHost(site), hasLegal: true,
      body: `<p class="price">${escHtml(price(p.now))}</p>
${p.launch ? `<p>${say('shop.launch', { price: price(p.price) })}</p>` : ''}${o.error ? `<p class="err" role="alert">${escHtml(o.error)}</p>` : ''}
<form method="post" action="${CHECKOUT}">
${Object.entries(hidden).map(([name, value]) => `<input type="hidden" name="${name}" value="${escAttr(value)}">`).join('')}
<label>${say('shop.email')}<small>${say('shop.email_hint')}</small><input name="email" type="email" required maxlength="254" autocomplete="email" value="${escAttr(o.email ?? '')}"></label>
<button type="submit">${say('shop.pay')}</button>
</form>
${legalLinks(live, lang)}<p><small>${say('shop.pay_hint')}</small></p>`,
    });
  };

  /** Whether this visitor may begin another order now. */
  const mayBuy = (c: Context, site: Site): boolean => {
    const visitor = sha256Hex(`${site.slug}|${h.ip(c) ?? 'unknown'}`).slice(0, 24);
    return takeRate(site.db, [{ key: `shop:${visitor}`, ...SHOP_LIMITS.checkout }, { key: 'shop', ...SHOP_LIMITS.checkouts }], platform.now().getTime());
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
    if (!mayBuy(c, site)) return form(c, at, p, 429, { email, error: t(lang, 'shop.err.rate') });
    try {
      const r = await shop.checkout(site, { product: p.id, shown: { amount: p.now, currency: p.currency }, email, locale: lang, origin, name: pick(p.name, lang, live.settings), ticket });
      if ('changed' in r) return changed(r.changed);
      return goTo(c, r.approve, shop.payHost(site));
    } catch (e) {
      if (!(e instanceof KzError)) throw e;
      platform.log('warn', 'a checkout did not reach PayPal', { site: site.slug, product: p.id, error: e.message });
      return form(c, at, p, 502, { email, error: t(lang, 'shop.err.paypal') });
    }
  });

  /** The page of the order that `o` belongs to, when it has a download and this browser is that of its buyer. Once the seller has sent another link, an address from before does not lead to the new one. */
  const homeOf = (site: Site, o: OrderRow, proof: string | undefined): string | undefined => {
    const holder = holderOf(site, o);
    return isOpen(holder) && holder.link === (o.renews ? o.link : 1) && isReturn(site, o.id, proof) ? orderPath(site, holder) : undefined;
  };

  /** What became of an order. Each page says whether money was taken, and what to do. `key`: the text, mostly that of the status. `proof`: see returnProof. */
  const result = (c: Context, at: Here, o: OrderRow, key: string, proof = '') => {
    const { site, live, lang } = at, product = productOf(site, o.product), name = productName(site, o, lang, live.settings), now = product && offerOf(site, product, shop.mode(site), platform.now());
    const vars = { product: name, number: o.number, price: key === 'launch_over' && now ? priceText(now.now, now.currency, lang) : priceText(o.amount, o.currency, lang) };
    const again = ['open', 'cancelled', 'refused', 'launch_over', 'expired'].includes(key), wait = key === 'pending' || key === 'unknown';
    const home = o.renews ? homeOf(site, o, proof) : undefined;
    // Who wanted to renew does not want to buy the product once more.
    const link = o.renews && !wait ? (home ? `<p><a class="button" href="${escAttr(home)}">${escHtml(t(lang, 'shop.files'))}</a></p>` : '') : again && now?.onSale ? `<p><a class="button" href="${escAttr(checkoutUrl(at, o.product))}">${escHtml(t(lang, 'shop.again'))}</a></p>`
      : wait ? `<p><a class="button" href="${escAttr(`/_kz/shop/return?${new URLSearchParams({ order: o.id, ...(proof ? { proof } : {}), ...(at.ticket ? { test: at.ticket } : {}) })}`)}">${escHtml(t(lang, 'shop.check'))}</a></p>` : '';
    return show(c, at, 200, { title: t(lang, `shop.${key}`), test: isTest(o.mode), body: `<p>${escHtml(t(lang, `shop.${key}.text`, vars))}</p>${key === 'paid' ? `<p>${escHtml(t(lang, 'shop.paid.mail'))}</p>` : ''}${link}\n<p><small>${escHtml(t(lang, 'shop.number', vars))}</small></p>` });
  };
  /** The order of a page that PayPal leads back to, in the language in which it was made. */
  const ofOrder = (c: Context): { at: Here; id: string } | Response => {
    const slug = h.siteOf(c), id = c.req.query('order') ?? '', o = slug ? platform.site(slug).db.get<{ locale: string }>('SELECT locale FROM orders WHERE id=?', id) : undefined, at = here(c, o?.locale, c.req.query('test'));
    return at instanceof Response ? at : o ? { at, id } : closed(c, at);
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
    if (!o) return closed(c, r.at);
    const home = o.paid_at && ['paid', 'refunded'].includes(o.status) ? homeOf(site, o, proof) : undefined;
    if (home) return goTo(c, home);
    return result(c, r.at, o, pageOf(o), proof);
  });
  app.get('/_kz/shop/cancel', (c) => {
    const r = ofOrder(c);
    if (r instanceof Response) return r;
    const { site } = r.at;
    shop.cancel(site, r.id);
    const o = site.db.get<OrderRow>('SELECT * FROM orders WHERE id=?', r.id)!, page = pageOf(o);
    return result(c, r.at, o, page === 'open' ? 'cancelled' : page, c.req.query('proof'));
  });

  /** The order of a private address with the published website. The same answer for everything that is no key, or not any more. */
  const ofKey = (c: Context): { at: Here; o: OrderRow } | Response => {
    const slug = h.siteOf(c), o = slug ? orderOfKey(platform.site(slug), c.req.param('key') ?? '') : undefined, at = here(c, o?.locale, undefined);
    if (at instanceof Response) return at;
    return o ? { at, o } : show(c, at, 404, { title: t(at.lang, 'shop.no_link'), body: `<p>${escHtml(t(at.lang, 'shop.no_link.text'))}</p>` });
  };

  /** Until when new versions are included, which ones came later, what a renewal costs, and the way to the emails about them. */
  const updates = (c: Context, { site, lang }: Here, o: OrderRow): string => {
    if (o.status !== 'paid' || o.refund_at) return '';
    const say = (key: string, vars?: Record<string, string>) => escHtml(t(lang, key, vars)), until = includedUntil(o), over = until < site.iso(), later = over ? versionsAfter(site, o) : [], renewal = shop.renewalFor(site, o, c.req.header('host'));
    const price = renewal && priceText(renewal.price, renewal.currency, lang), own = orderPath(site, o);
    return `<h2>${say('shop.updates')}</h2>
<p>${say(over ? 'shop.updates.over' : 'shop.updates.until', { date: formatDate(until, lang) })}</p>
${later.length ? `<p>${say('shop.updates.later')}</p><ul>${later.map((v) => `<li>${say('shop.version', { version: v.label })} <small>(${escHtml(formatDate(v.releasedAt!, lang))})</small></li>`).join('')}</ul>\n` : ''}${renewal ? `<p>${say('shop.renew.text', { price: price!, date: formatDate(renewal.until, lang) })}</p>
<form method="post" action="${escAttr(`${own}/renew`)}"><input type="hidden" name="price" value="${renewal.price} ${renewal.currency}"><button type="submit">${say('shop.renew', { price: price! })}</button></form>\n` : ''}<p><small><a href="${escAttr(`${own}/emails`)}">${say('shop.notices')}</a></small></p>`;
  };

  const orderPage = (c: Context, at: Here, o: OrderRow, status = 200, error = '') => {
    const { site, live, lang } = at;
    if (!isOpen(o)) return result(c, at, o, pageOf(o));
    const say = (key: string, vars?: Record<string, string>) => escHtml(t(lang, key, vars)), name = productName(site, o, lang, live.settings), refunded = o.status === 'refunded';
    const list = (rows: [string, string][]) => `<dl>${rows.map(([label, value]) => `<dt>${escHtml(label)}</dt><dd>${escHtml(value)}</dd>`).join('')}</dl>`;
    const seller: [string, string] = [t(lang, 'shop.receipt.seller'), sellerLine(live.settings)];
    const receipts = [
      list([...receiptRows({ product: name, locale: lang, order: o }), seller, [t(lang, 'shop.receipt.updates'), formatDate(o.updates_until!, lang)]]),
      ...paidRenewals(site, o.id).map((r) => list([...receiptRows({ product: productName(site, r, lang, live.settings), locale: lang, order: r }), seller])),
    ];
    const versions = versionsFor(site, o).map((v) => `<h3>${say('shop.version', { version: v.label })}</h3>
<p><small>${escHtml(formatDate(v.releasedAt!, lang))}</small></p>
${v.files.map((f) => `<p><a class="button" href="${escAttr(`${orderPath(site, o)}/${encodeURIComponent(v.label)}/${encodeURIComponent(f.name)}`)}">${say('shop.download')}</a></p>
<p>${escHtml(f.name)} <small>(${escHtml(sizeText(f.size, lang))})</small><br><small>SHA-256: <code>${f.sha}</code></small></p>`).join('\n')}
${notesHtml(pick(v.notes, lang, live.settings))}`);
    return show(c, at, status, {
      title: t(lang, refunded ? 'shop.refunded.order' : 'shop.paid'), test: isTest(o.mode), ...(shop.renewalFor(site, o, c.req.header('host')) ? { payHost: shop.payHost(site) } : {}),
      body: `${error ? `<p class="err" role="alert">${escHtml(error)}</p>` : ''}${o.refund_at ? `<p class="note">${say('shop.refunding')}</p>` : ''}${refunded ? `${o.paypal_order ? `<p>${say('shop.refunded.text')}</p>` : ''}<p>${say('shop.refunded.keeps')}</p>` : `<p>${say('shop.paid.text', { product: name, price: priceText(o.amount, o.currency, lang) })}</p>`}
<h2>${say('shop.files')}</h2>
<p>${say(versions.length ? 'shop.files.text' : 'shop.files.none')}</p>
${versions.join('\n')}${versions.length ? `\n<p><small>${say('shop.receipt.sha')}</small></p>` : ''}
${updates(c, at, o)}
<h2>${say('shop.receipt')}</h2>
${receipts.join('\n')}`,
    });
  };
  app.get('/_kz/shop/o/:key', (c) => {
    const r = ofKey(c);
    return r instanceof Response ? r : orderPage(c, r.at, r.o);
  });

  /** The buyer pays for more months. The order that is made is one of its own, and the page and its link stay these. */
  app.post('/_kz/shop/o/:key/renew', async (c) => {
    const sent = new URLSearchParams(await h.readBody(c.req.raw, MAX_FORM)), r = ofKey(c);
    if (r instanceof Response) return r;
    const { at, o } = r, { site, live, lang } = at, host = c.req.header('host'), renewal = shop.renewalFor(site, o, host), origin = shop.originFor(site, host, h.origin(c));
    if (!renewal || !origin) return orderPage(c, at, o, 409, t(lang, 'shop.closed.text'));
    const [, amount, currency] = /^(\d{1,12}) ([A-Z]{3})$/.exec(sent.get('price') ?? '') ?? [], changed = (now: number, of: string) => orderPage(c, at, o, 409, t(lang, 'shop.changed', { price: priceText(now, of, lang) }));
    if (Number(amount) !== renewal.price || currency !== renewal.currency) return changed(renewal.price, renewal.currency);
    if (!mayBuy(c, site)) return orderPage(c, at, o, 429, t(lang, 'shop.err.rate'));
    try {
      const made = await shop.checkout(site, { product: o.product, shown: { amount: renewal.price, currency }, email: o.email, locale: o.locale, origin, name: productName(site, { product: o.product, kind: 'renewal' }, lang, live.settings), renews: { id: o.id, host } });
      return 'changed' in made ? changed(made.changed.now, made.changed.currency) : goTo(c, made.approve, shop.payHost(site));
    } catch (e) {
      if (!(e instanceof KzError)) throw e;
      platform.log('warn', 'a renewal did not reach PayPal', { site: site.slug, order: o.id, error: e.message });
      return orderPage(c, at, o, 502, t(lang, 'shop.err.paypal'));
    }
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
