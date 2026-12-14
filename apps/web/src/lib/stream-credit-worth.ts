// lib/stream-credit-worth.ts — what an included Seazn credit is WORTH, for the marketing lines that say "20 Seazn credits / month, worth
// $29.99" (discount switch Task 7b, owner 2026-12-14). A plan's included credits are free to the club, and a club comparing plans
// cannot tell what free is worth without pricing the credit: this prices it at what the cheapest credit costs to buy.
//
//   worth = credits x (the lowest per-credit price among the packs ON SALE, in the viewer's currency), rounded half-up to the minor unit;
//   in rupees, to the whole rupee and DOWN (owner ruling 2026-12-14): the rest of the page prices INR in whole rupees, and a "worth" that
//   rounded up would claim a rupee the plan does not hand over. Never an overstatement.
//
// The inputs are the two authorities the credit tiles read: `STREAM_CREDIT_PACKS` through `streamPackAmountMinor` (the amounts the
// checkout charges, typed per currency, never converted), and `streamPacksOnSale` (a pack nobody can buy sets no price). LIST prices:
// a credit-pack sale (the discount switch) lowers what a buyer pays at the till, not what the plan's allowance is worth, so nothing here
// reads `shownPrice` or the sale percent.
//
// No server-only import: the pages that quote it are server components, but the two modules it reads are pure data.
import { streamPackAmountMinor, type StreamCreditPack } from "@/lib/stream-credit-packs";
import { streamPacksOnSale } from "@/lib/stream-packs-on-sale";

/** Currencies the page prices in WHOLE units (the rupee has paise, and none is ever shown), so a worth is cut down to one, never up. */
const WHOLE_UNIT_DOWN: ReadonlySet<string> = new Set(["inr"]);
/** Minor units in one whole unit of every supported currency (`formatMinor` divides by the same 100). */
const MINOR_PER_UNIT = 100;

/**
 * The value of `credits` Seazn credits in `currency`'s minor unit, or `null` when there is nothing honest to say: a count that is not a
 * positive whole number, a currency the packs carry no price for, or no pack on sale. `null` is the caller's cue to print no "worth"
 * at all, never a 0 or a NaN. A pack with a missing, zero or fractional price is skipped (a corrupt row must not quote a free credit).
 *
 * The cheapest PER CREDIT, not the largest pack: the two are the same on today's table (the 20-pack), and the rule is the rate. Compared
 * by cross-multiplication and rounded on integers, so a half is never a float's guess: `floor((2 n a + c) / 2c)` is `round-half-up(n a / c)`.
 * Rupees are the exception (see the header): `floor(n a / (100 c))` whole rupees, so the result is still in paise but never has any.
 */
export function creditWorthMinor(
  credits: number,
  currency: string,
  packs: readonly StreamCreditPack[] = streamPacksOnSale(),
): number | null {
  if (!Number.isInteger(credits) || credits <= 0) return null;
  let best: { amount: number; credits: number } | null = null;
  for (const pack of packs) {
    const amount = streamPackAmountMinor(pack, currency); // price-site: list the worth of an included credit is the LIST price on purpose; a pack sale lowers what a buyer pays at the till, not what the allowance is worth
    if (amount === undefined || !Number.isInteger(amount) || amount <= 0) continue;
    if (!Number.isInteger(pack.credits) || pack.credits <= 0) continue;
    // amount / pack.credits < best.amount / best.credits, without dividing.
    if (best === null || amount * best.credits < best.amount * pack.credits) best = { amount, credits: pack.credits };
  }
  if (best === null) return null;
  if (WHOLE_UNIT_DOWN.has(currency)) {
    // floor(n a / c) in minor units, then down to a whole unit; a credit worth under one unit says nothing rather than "worth ₹0".
    const whole = Math.floor((credits * best.amount) / (best.credits * MINOR_PER_UNIT));
    return whole > 0 ? whole * MINOR_PER_UNIT : null;
  }
  return Math.floor((2 * credits * best.amount + best.credits) / (2 * best.credits));
}
