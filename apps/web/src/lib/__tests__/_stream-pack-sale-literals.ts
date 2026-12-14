// The Seazn credit packs at a 50 percent sale, as LITERALS. NOT a test file: shared by the tests that draw a pack tile (the pure
// figures in `stream-pack-shown.test.ts`, the Settings buy sheet, the fixture page's Phone tab and its flag-off credits section), so
// every one of them reads the same hand-worked numbers and none derives them from the code under test.
//
// The list prices are the owner's ruling (`_owner-prices.ts`). The sale figures are worked by hand from the rule in the global
// constraints: discount = round-half-up(price x percent / 100) in the minor unit, and the buyer pays the rest (Task 0 measured Stripe
// doing exactly this). The per-match figure is what the buyer pays over the pack's credits, rounded to the minor unit as
// `streamPackPerMatchMinor` rounds the list one.
import type { OwnerCurrency, OwnerPackSize } from "@/lib/__tests__/_owner-prices";

export interface PackSaleRow {
  size: OwnerPackSize;
  currency: OwnerCurrency;
  /** What the buyer pays at 50%. */
  pay: number;
  /** What the sale tile shows per match at 50%. */
  perMatch: number;
  /** What the LIST tile shows per match (no sale): the figure a sale tile must NOT show. */
  listPerMatch: number;
  why: string;
}

export const PACK_SALE_AT_50: readonly PackSaleRow[] = [
  { size: 1, currency: "gbp", pay: 89, perMatch: 89, listPerMatch: 179, why: "179 at 50%: 89.5 is a half, the half goes up on the discount (90), the buyer pays 89" },
  { size: 5, currency: "gbp", pay: 374, perMatch: 75, listPerMatch: 150, why: "the brief's case: 749 at 50% pays 374, and 374 over 5 credits is 74.8, so 75p a match (the list shows 150p)" },
  { size: 20, currency: "gbp", pay: 1249, perMatch: 62, listPerMatch: 125, why: "2499 at 50% pays 1249; 62.45 a match rounds down" },
  { size: 1, currency: "eur", pay: 99, perMatch: 99, listPerMatch: 199, why: "199: a half again" },
  { size: 5, currency: "eur", pay: 424, perMatch: 85, listPerMatch: 170, why: "849 pays 424; 84.8 a match rounds up" },
  { size: 20, currency: "eur", pay: 1399, perMatch: 70, listPerMatch: 140, why: "2799 pays 1399; 69.95 a match rounds up" },
  { size: 1, currency: "usd", pay: 99, perMatch: 99, listPerMatch: 199, why: "199: a half again" },
  { size: 5, currency: "usd", pay: 449, perMatch: 90, listPerMatch: 180, why: "899 pays 449; 89.8 a match rounds up" },
  { size: 20, currency: "usd", pay: 1499, perMatch: 75, listPerMatch: 150, why: "2999 pays 1499; 74.95 a match rounds up" },
  { size: 1, currency: "inr", pay: 4950, perMatch: 4950, listPerMatch: 9900, why: "9900: no rounding at all" },
  { size: 5, currency: "inr", pay: 22450, perMatch: 4490, listPerMatch: 8980, why: "44900: no rounding at all" },
  { size: 20, currency: "inr", pay: 74950, perMatch: 3748, listPerMatch: 7495, why: "149900 pays 74950; 3747.5 a match is a half, and Math.round takes it up" },
];
