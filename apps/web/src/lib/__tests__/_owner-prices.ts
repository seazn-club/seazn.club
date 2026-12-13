// The owner's prices for the Seazn-credit packs and the Event Pass, as LITERALS. NOT a test file.
//
// This is the one place these figures are typed. A test that needs "what the owner ruled" imports it; a test that needs a
// price shown to a person derives it from the source (`passPrice`, `streamPackAmountMinor`, a help `{{price:…}}` token),
// never from here. The values are copied from the ruling (design 2026-12-06 §2 and §6), NOT read back from
// `lib/stream-credit-packs.ts` or `config/stripe-plans.json`: typing them from the ruling is the whole check, and an oracle
// built from the module under test could not fail.
//
// `SUPERSEDED_*` are the prices these replaced (set 2026-11-16 and 2026-11-17). They are the amount a live Stripe price still
// carries in the minutes between a deploy and the sync, and the amount a pack was bought at: the drift guards must refuse a
// price at that amount, and credits bought at it stay spendable.
//
// Minor units, as Stripe carries them. `gbp` is the pack price's base currency; the pass's base currency is `usd`.

export type OwnerPackSize = 1 | 5 | 20;
export type OwnerCurrency = "gbp" | "eur" | "usd" | "inr";

/** The pack prices ruled 2026-12-06 (design §6): size -> currency -> minor units. */
export const OWNER_PACK_PRICES: Readonly<Record<OwnerPackSize, Readonly<Record<OwnerCurrency, number>>>> = {
  1: { gbp: 179, eur: 199, usd: 199, inr: 9900 },
  5: { gbp: 749, eur: 849, usd: 899, inr: 44900 },
  20: { gbp: 2499, eur: 2799, usd: 2999, inr: 149900 },
};

/** The Event Pass price ruled 2026-12-06 (design §2): currency -> minor units. */
export const OWNER_PASS_PRICES: Readonly<Record<OwnerCurrency, number>> = {
  usd: 2999,
  eur: 2799,
  gbp: 2499,
  inr: 149900,
};

/** The pack prices before the 2026-12-06 ruling (final for live Stripe on 2026-11-17). */
export const SUPERSEDED_PACK_PRICES: Readonly<Record<OwnerPackSize, Readonly<Record<OwnerCurrency, number>>>> = {
  1: { gbp: 300, eur: 350, usd: 399, inr: 19900 },
  5: { gbp: 1200, eur: 1400, usd: 1500, inr: 79900 },
  20: { gbp: 4000, eur: 4500, usd: 4900, inr: 249900 },
};

/** The Event Pass price before the 2026-12-06 ruling. */
export const SUPERSEDED_PASS_PRICES: Readonly<Record<OwnerCurrency, number>> = {
  usd: 1199,
  eur: 999,
  gbp: 899,
  inr: 49900,
};

export const OWNER_CURRENCIES: readonly OwnerCurrency[] = ["gbp", "eur", "usd", "inr"];
export const OWNER_PACK_SIZES: readonly OwnerPackSize[] = [1, 5, 20];
