// Discount codes: which one counts, how much less the buyer pays with it, and how often it was used. The checkout, the renewal and the last check before the money is taken (shop.ts) all ask here.
//
// Like products they are no part of the draft: they count at once, and no undo, rollback or restore touches them. How often one was used is counted from the orders, so there is no second number that
// could say something else.
import { today } from './dates.js';
import type { SiteDb } from './ports.js';
import type { Site } from './site.js';

export const MAX_USES = 1_000_000;
/** A code as a seller or a buyer may type it. It is stored in capitals. */
export const CODE = /^[a-z0-9-]{3,40}$/i;
/** Without those that look alike: 0 and O, 1, I and L. */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** `product` null: every product. Either `percent`, or `amount` in the smallest unit of `currency`. `until`: the last day on which it counts, where the website is. */
export interface Discount {
  code: string; product: string | null; percent: number | null; amount: number | null; currency: string | null; uses: number; until: string | null; renewals: boolean; note: string; on: boolean; createdAt: string; updatedAt: string;
}
interface DiscountRow { code: string; product: string | null; percent: number | null; amount: number | null; currency: string | null; uses: number; until: string | null; renewals: number; note: string; active: number; created_at: string; updated_at: string }
const fromRow = (r: DiscountRow): Discount => ({
  code: r.code, product: r.product, percent: r.percent, amount: r.amount, currency: r.currency, uses: r.uses, until: r.until, renewals: !!r.renewals, note: r.note, on: !!r.active, createdAt: r.created_at, updatedAt: r.updated_at,
});

/** What somebody typed, as it is stored; undefined for what can be no code. */
export function codeOf(typed: string): string | undefined {
  const text = typed.trim();
  return CODE.test(text) ? text.toUpperCase() : undefined;
}
/** Ten characters that nobody can guess. A byte above the last whole round of the letters is left out, so that each of them is as likely as the others. */
export function newCode(): string {
  const last = 256 - (256 % LETTERS.length);
  let out = '';
  while (out.length < 10) for (const b of globalThis.crypto.getRandomValues(new Uint8Array(16))) if (b < last && out.length < 10) out += LETTERS[b % LETTERS.length];
  return out;
}

export const discountOf = (site: Site, typed: string): Discount | undefined => {
  const code = codeOf(typed), r = code && site.db.get<DiscountRow>('SELECT * FROM discounts WHERE code=?', code);
  return r ? fromRow(r) : undefined;
};
/** The newest first. */
export const discounts = (site: Site, limit: number, offset: number): Discount[] => site.db.all<DiscountRow>('SELECT * FROM discounts ORDER BY created_at DESC, code LIMIT ? OFFSET ?', limit, offset).map(fromRow);
export function putDiscount(site: Site, d: Omit<Discount, 'createdAt' | 'updatedAt'>): void {
  const at = site.iso();
  site.db.run(`INSERT INTO discounts(code, product, percent, amount, currency, uses, until, renewals, note, active, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(code) DO UPDATE SET product=excluded.product, percent=excluded.percent, amount=excluded.amount, currency=excluded.currency, uses=excluded.uses, until=excluded.until, renewals=excluded.renewals, note=excluded.note, active=excluded.active, updated_at=excluded.updated_at`,
  d.code, d.product, d.percent, d.amount, d.currency, d.uses, d.until, d.renewals ? 1 : 0, d.note, d.on ? 1 : 0, at, at);
}
export const removeDiscount = (site: Site, code: string): void => { site.db.run('DELETE FROM discounts WHERE code=?', code); };
/** Those that count only for this product go with it. */
export const removeDiscountsOf = (site: Site, product: string): void => { site.db.run('DELETE FROM discounts WHERE product=?', product); };

// ---------- how often it was used ----------

/** An order that has its launch place, or its use of a code, for good: it was paid, also when the money went back later, or PayPal holds the money, or somebody has to look at it. */
const DONE = "(status IN ('paid','pending','refunded') OR (status='review' AND capture_at IS NOT NULL))";
/** One that has it for a while: the money is being asked for, or the buyer is at PayPal. It takes the time of now. */
const HELD = "(status='open' AND (capture_at IS NOT NULL OR held_until>?))";
/** Both, as the places at the launch price are counted too. */
export const TAKES = `(${DONE} OR ${HELD})`;

/** By the PayPal that the orders were made with, so that a test takes no use from a buyer. `but`: without this order. */
export function usesOf(db: SiteDb, code: string, mode: string | undefined, now: Date, but = ''): { used: number; held: number } {
  const { n, done } = db.get<{ n: number; done: number | null }>(`SELECT COUNT(*) AS n, SUM(${DONE}) AS done FROM orders WHERE code=? AND mode=? AND id<>? AND ${TAKES}`, code, mode ?? '', but, now.toISOString())!;
  return { used: done ?? 0, held: n - (done ?? 0) };
}

// ---------- whether it counts ----------

/** What somebody wants to buy with a code. `renewal`: more months for an order, for which a code counts only when the seller has said so. */
export interface Purchase { product: string; currency: string; renewal: boolean; mode: string | undefined; now: Date }
/** Why a code does not count. unknown: there is none, or it is off, or for something else. held: somebody is paying with the last use at this moment. The pages have a sentence for each. */
export type CodeTrouble = 'unknown' | 'over' | 'used' | 'held';

const fits = (d: Discount, p: Pick<Purchase, 'product' | 'currency'>): boolean => (d.product === null || d.product === p.product) && (d.percent !== null || d.currency === p.currency);
/** Whether a purchase of this product would be cheaper with it, whatever became of its uses. */
export const isFor = (d: Discount, product: { id: string; currency: string }): boolean => fits(d, { product: product.id, currency: product.currency });
export const isOver = (site: Site, d: Pick<Discount, 'until'>, now: Date): boolean => d.until !== null && d.until < today(now, site.settings().timezone);

/** The one place that says whether a code counts. `but`: an order whose own use is not counted. */
export function findCode(site: Site, typed: string, p: Purchase, but = ''): { discount: Discount; no?: undefined } | { no: CodeTrouble; discount?: undefined } {
  const d = discountOf(site, typed);
  if (!d?.on || !fits(d, p) || (p.renewal && !d.renewals)) return { no: 'unknown' };
  if (isOver(site, d, p.now)) return { no: 'over' };
  const { used, held } = usesOf(site.db, d.code, p.mode, p.now, but);
  return used >= d.uses ? { no: 'used' } : used + held >= d.uses ? { no: 'held' } : { discount: d };
}

/** Whether any code counts for this purchase: only then is there a line for one. One whose last use is only held is among them. */
export const hasCodeFor = (site: Site, p: Purchase): boolean => !!site.db.get(`SELECT d.code FROM discounts d WHERE d.active=1 AND (d.product IS NULL OR d.product=?) AND (d.percent IS NOT NULL OR d.currency=?) AND (d.until IS NULL OR d.until>=?) AND d.renewals>=?
  AND d.uses>(SELECT COUNT(*) FROM orders WHERE code=d.code AND mode=? AND ${DONE}) LIMIT 1`, p.product, p.currency, today(p.now, site.settings().timezone), p.renewal ? 1 : 0, p.mode ?? '');

// ---------- what it changes ----------

/** What a purchase costs: `due` is `before` less `discount`, in the smallest unit. `code` null: without one. */
export interface Quote { before: number; discount: number; due: number; currency: string; code: string | null }
/** Below 100 percent something stays to be paid, and never less than nothing. */
export function quoteOf(before: number, currency: string, d?: Discount): Quote {
  const discount = !d ? 0 : d.percent === null ? Math.min(d.amount!, before) : d.percent === 100 ? before : Math.min(Math.round((before * d.percent) / 100), before - 1);
  return { before, discount, due: before - discount, currency, code: d?.code ?? null };
}
/** An order that a code made free: nobody has paid, and PayPal knows nothing of it. A gift that the seller added by hand is none. Told by the discount, which also those may read who do not get to know the code. */
export const isFree = (o: { amount: number; discount: number }): boolean => o.amount === 0 && o.discount > 0;
