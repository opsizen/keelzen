// Which rows of the table `orders` are orders, and their numbers.
//
// An ORDER was paid, or needs the seller: paid, pending, refunded, review. Once an order, always an order: one that PayPal held back and then refused stays one. It has `order_at` and a number.
// An UNFINISHED PURCHASE is every other row: somebody went to PayPal and has not paid. `order_at` is NULL, and it goes away by itself (Shop.later). `number` cannot be empty and older releases read
// it, so there it has a negative one as a filler, which is shown nowhere. The next number looks only at those above 0.
import type { SiteDb } from './ports.js';

const HOUR = 3_600_000;
/**
 * How long PayPal is asked about an unfinished purchase. PayPal lets an order be captured for 3 hours, and for 72 at the most when the seller has that arranged
 * (https://developer.paypal.com/api/rest/integration/orders-api/api-use-cases/standard). After that no money can be taken any more. An order cannot be cancelled there
 * (https://developer.paypal.com/docs/api/orders/v2/), so until then a buyer can still pay.
 */
export const OPEN_MS = 73 * HOUR;

/** The site meta with the highest number that an order had which was deleted since: no number comes twice. */
export const NUMBER = 'shop.number';
/** SQL: the number of the next order. */
export const NEXT_NUMBER = `(SELECT MAX(COALESCE((SELECT MAX(number) FROM orders),0), COALESCE((SELECT CAST(value AS INTEGER) FROM meta WHERE key='${NUMBER}'),0))+1)`;
/** SQL: what stands in `number` of a new unfinished purchase. */
export const NO_NUMBER = '(SELECT MIN(COALESCE(MIN(number),0),0)-1 FROM orders)';
/** SQL: the statuses that make a row an order. */
const IS_ORDER = "(status IN ('paid','pending','refunded','review') OR paid_at IS NOT NULL)";

/**
 * Puts the rows right that a release before order_at has written, as often as it is called: in the step that brings the column, and whenever a site is opened, because after a way back an older
 * release writes such rows and the step does not run again. An order keeps its number. Those of old unfinished purchases are free again.
 */
export function putOrdersRight(db: SiteDb): void {
  if (!db.get(`SELECT id FROM orders WHERE order_at IS NULL AND (number>0 OR next_check_at IS NULL OR ${IS_ORDER}) LIMIT 1`)) return;
  db.transaction(() => {
    // Below all that are there, so none of them meets another on the way.
    const { low } = db.get<{ low: number }>('SELECT MIN(COALESCE(MIN(number),0),0) AS low FROM orders')!;
    db.run(`UPDATE orders SET number=?-number WHERE order_at IS NULL AND number>0 AND NOT ${IS_ORDER}`, low);
    db.run(`UPDATE orders SET order_at=COALESCE(paid_at, updated_at) WHERE order_at IS NULL AND number>0 AND ${IS_ORDER}`);
    // Begun here and paid in the older release. One after the other, so that each counts the one before.
    for (const { id } of db.all<{ id: string }>(`SELECT id FROM orders WHERE order_at IS NULL AND ${IS_ORDER} ORDER BY COALESCE(paid_at, updated_at), created_at, id`)) {
      db.run(`UPDATE orders SET number=${NEXT_NUMBER}, order_at=COALESCE(paid_at, updated_at) WHERE id=?`, id);
    }
    // An older release asks no more about what it has closed: here that is cleared like all others.
    db.run(`UPDATE orders SET next_check_at=COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+${OPEN_MS / HOUR} hours'), created_at) WHERE order_at IS NULL AND next_check_at IS NULL`);
  });
}
