// What a paid order opens, and for whom. The buyer has no account: the key in the private address (/_kz/shop/o/<key>) stands for one order, and whoever has it is its buyer.
// The key is `<order id>.<number>.<HMAC>`. The secret of the HMAC belongs to the website, and the number is that of the order, so a higher one ends every key before.
import type { Platform } from './platform.js';
import type { OrderRow } from './shop.js';
import type { ProductFile, Version } from './shop-files.js';
import { versionsOf } from './shop-files.js';
import { hmacSha256Hex, safeEqual } from './sha256.js';
import type { Site } from './site.js';
import { randomHex } from './util.js';

const SECRET = 'shop.link';
/** Made with the first order, in its transaction. */
export const ensureLinkSecret = (site: Site): void => { if (site.secret(SECRET) === undefined) site.setSecret(SECRET, randomHex(32)); };
function sign(site: Site, what: string): string | undefined {
  const secret = site.secret(SECRET);
  return secret === undefined ? undefined : hmacSha256Hex(secret, what);
}
const proves = (site: Site, what: string, given: string): boolean => { const good = sign(site, what); return good !== undefined && safeEqual(good, given); };

type Linked = Pick<OrderRow, 'id' | 'link'>;
export const orderKey = (site: Site, o: Linked): string => `${o.id}.${o.link}.${sign(site, `link|${o.id}|${o.link}`)}`;
export const orderPath = (site: Site, o: Linked): string => `/_kz/shop/o/${orderKey(site, o)}`;
/** The order of a key; undefined for everything that is none, or not any more. */
export function orderOfKey(site: Site, key: string): OrderRow | undefined {
  const [, id, link, given] = /^(ord_[0-9a-f]{32})\.(\d{1,9})\.([0-9a-f]{64})$/.exec(key) ?? [];
  if (!id || !proves(site, `link|${id}|${link}`, given!)) return undefined;
  return site.db.get<OrderRow>('SELECT * FROM orders WHERE id=? AND link=?', id, Number(link));
}
/** An address of the shop without the key in it, for a log. */
export const withoutKey = (path: string): string => path.replace(/^(\/_kz\/shop\/o\/)[^/]+/, '$1[redacted]');

/**
 * Goes along to PayPal in the address to which it leads the buyer back, and says there that it is the browser of the buyer: the id of an order alone does not, a key that was ended has
 * it too.
 */
export const returnProof = (site: Site, id: string): string => sign(site, `return|${id}`) ?? '';
export const isReturn = (site: Site, id: string, given: string | undefined): boolean => proves(site, `return|${id}`, given ?? '');

/** So many calendar months later, at the same time of the day (UTC). Where the month is too short, on its last day: 31 January and one month is the end of February. */
export function addMonths(iso: string, months: number): string {
  const d = new Date(iso), day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d.toISOString();
}

/** The versions that an order may download, the newest first: the one place that decides it. Only a paid order has any, and of the released ones those up to the end of its updates. */
export function versionsFor(site: Site, o: OrderRow): Version[] {
  const until = o.updates_until;
  return o.status === 'paid' && until ? versionsOf(site, o.product, 'released').filter((v) => v.releasedAt! <= until) : [];
}
export const fileFor = (site: Site, o: OrderRow, version: string, name: string): ProductFile | undefined => versionsFor(site, o).find((v) => v.label === version)?.files.find((f) => f.name === name);

/** Somebody has begun to download a file of this order. */
export const countDownload = (platform: Platform, slug: string, id: string): void => { const site = platform.site(slug); site.db.run('UPDATE orders SET downloads=downloads+1, downloaded_at=? WHERE id=?', site.iso(), id); };
