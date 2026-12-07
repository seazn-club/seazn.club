// The saved-card rules of the billing page (prod, 2026-12): the same card listed twice, a "default" card that was not the one charged, and
// a saved card that Checkout never offered.
//
// The expectations are what Stripe was MEASURED to do in the sandbox on 2026-12-07 (see the header of ../billing-cards.ts), never read off
// the code under test:
//   charged   = the subscription's own default when attached, else the customer default (probe: bump with sub default A, customer default B
//               charged A; cleared the sub default charged B; a detached sub default still READS as that id and B was charged);
//   offered   = allow_redisplay in the filter AND name AND email AND a country on the card (probe matrix D/E/F/H/J, 2026-12-07);
//   duplicate = one `card.fingerprint`, two payment methods (the billing page's copy `unspecified`, Checkout's `limited`).
//
// Sport: not applicable. Billing does not vary by sport.
import { describe, expect, it } from "vitest";
import {
  chargedPaymentMethodId,
  copiesOfCard,
  defaultHealPlan,
  offerableDetails,
  paymentMethodRows,
  physicalCardKey,
  type CardPm,
} from "../billing-cards";

const card = (id: string, o: Partial<CardPm> & { fp?: string | null; last4?: string; brand?: string } = {}): CardPm => ({
  id,
  type: "card",
  created: o.created ?? 1_000,
  allow_redisplay: o.allow_redisplay ?? "unspecified",
  billing_details: o.billing_details ?? null,
  card: {
    brand: o.brand ?? "visa",
    last4: o.last4 ?? "4242",
    exp_month: 12,
    exp_year: 2030,
    fingerprint: o.fp === undefined ? "fp_visa_4242" : o.fp,
  },
});

describe("paymentMethodRows: one row per physical card", () => {
  it("shows the same card once, with every copy listed, when it was saved twice (the billing page's copy and Checkout's)", () => {
    const rows = paymentMethodRows([card("pm_page", { created: 100 }), card("pm_checkout", { created: 200, allow_redisplay: "limited" })], null);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.copyIds.slice().sort()).toEqual(["pm_checkout", "pm_page"]);
    expect(rows[0]!.id, "no charged copy: the newest is shown").toBe("pm_checkout");
    expect(rows[0]!.copyIds[0], "the shown copy leads the list").toBe(rows[0]!.id);
  });

  it("shows the CHARGED copy when one copy is charged, even when it is the older one", () => {
    const rows = paymentMethodRows([card("pm_old", { created: 100 }), card("pm_new", { created: 200 })], "pm_old");
    expect(rows.map((r) => r.id)).toEqual(["pm_old"]);
    expect(rows[0]!.isDefault).toBe(true);
    expect(rows[0]!.copyIds).toEqual(["pm_old", "pm_new"]);
  });

  it("marks the row default for ANY copy being charged, and no other row", () => {
    const rows = paymentMethodRows(
      [card("pm_a1", { fp: "fp_a" }), card("pm_a2", { fp: "fp_a" }), card("pm_b", { fp: "fp_b", brand: "mastercard", last4: "4444" })],
      "pm_a2",
    );
    expect(rows.map((r) => [r.id, r.isDefault])).toEqual([
      ["pm_a2", true],
      ["pm_b", false],
    ]);
  });

  it("puts the default row first and keeps the listed order otherwise", () => {
    const rows = paymentMethodRows([card("pm_1", { fp: "f1" }), card("pm_2", { fp: "f2" }), card("pm_3", { fp: "f3" })], "pm_3");
    expect(rows.map((r) => r.id)).toEqual(["pm_3", "pm_1", "pm_2"]);
  });

  it("keeps two DIFFERENT cards apart, and a card with no fingerprint is its own card (never merged)", () => {
    const rows = paymentMethodRows([card("pm_x", { fp: null }), card("pm_y", { fp: null }), card("pm_z", { fp: "fp_z" })], null);
    expect(rows).toHaveLength(3);
    expect(new Set(rows.flatMap((r) => r.copyIds)).size, "every method is on exactly one row").toBe(3);
  });

  it("returns nothing for an empty list and for methods that are not cards", () => {
    expect(paymentMethodRows([], null)).toEqual([]);
    expect(paymentMethodRows([{ id: "pm_sepa", type: "sepa_debit" }], null)).toEqual([]);
    // Not a card even when a card object is present: the type decides.
    expect(paymentMethodRows([{ ...card("pm_link"), type: "link" }], null)).toEqual([]);
  });

  it("accounts for every card method exactly once, over a mixed set (anti-vacuity: the count is pinned)", () => {
    const pms = [
      card("pm_1", { fp: "f1" }),
      card("pm_2", { fp: "f1" }),
      card("pm_3", { fp: "f2" }),
      card("pm_4", { fp: null }),
      { id: "pm_sepa", type: "sepa_debit" } as CardPm,
    ];
    const rows = paymentMethodRows(pms, null);
    const listed = rows.flatMap((r) => r.copyIds).sort();
    expect(listed).toEqual(["pm_1", "pm_2", "pm_3", "pm_4"]);
    expect(rows).toHaveLength(3);
  });
});

describe("chargedPaymentMethodId", () => {
  it("is the subscription's own default when it has one, else the customer's, else none", () => {
    expect(chargedPaymentMethodId({ subscriptionDefault: "pm_sub", customerDefault: "pm_cus" })).toBe("pm_sub");
    expect(chargedPaymentMethodId({ subscriptionDefault: null, customerDefault: "pm_cus" })).toBe("pm_cus");
    expect(chargedPaymentMethodId({ subscriptionDefault: null, customerDefault: null })).toBeNull();
  });
});

describe("copiesOfCard", () => {
  const pms = [card("pm_1", { fp: "f1" }), card("pm_2", { fp: "f1" }), card("pm_3", { fp: "f2" }), card("pm_4", { fp: null })];
  it("lists every payment method with the same fingerprint, the asked one included", () => {
    expect(copiesOfCard(pms, "pm_1").sort()).toEqual(["pm_1", "pm_2"]);
    expect(copiesOfCard(pms, "pm_2").sort()).toEqual(["pm_1", "pm_2"]);
    expect(copiesOfCard(pms, "pm_3")).toEqual(["pm_3"]);
  });
  it("never counts a payment method that is not a card as a copy of one, even with the same fingerprint", () => {
    const withLink = [card("pm_1", { fp: "f1" }), { ...card("pm_link", { fp: "f1" }), type: "link" }];
    expect(copiesOfCard(withLink, "pm_1")).toEqual(["pm_1"]);
  });
  it("is just itself for a card without a fingerprint, and empty for a method that is not on the customer", () => {
    expect(copiesOfCard(pms, "pm_4")).toEqual(["pm_4"]);
    expect(copiesOfCard(pms, "pm_other")).toEqual([]);
  });
  it("agrees with the rows: every id a row lists is a copy of the row's own card", () => {
    let checked = 0;
    for (const row of paymentMethodRows(pms, null)) {
      expect(copiesOfCard(pms, row.id).sort()).toEqual(row.copyIds.slice().sort());
      checked++;
    }
    expect(checked).toBe(3);
  });
});

describe("physicalCardKey", () => {
  it("is the fingerprint, or the payment method itself without one", () => {
    expect(physicalCardKey(card("pm_1", { fp: "abc" }))).toBe("fp:abc");
    expect(physicalCardKey(card("pm_1", { fp: null }))).toBe("pm:pm_1");
  });
});

describe("offerableDetails: what a saved card lacks before Checkout will offer it", () => {
  const who = { name: "Pat Payer", email: "pat@example.com" };
  it("adds the name and the email a card was saved without (the billing page's form collects neither)", () => {
    expect(offerableDetails({ allow_redisplay: "unspecified", billing_details: { address: { country: "GB" } } }, who)).toEqual({ name: "Pat Payer", email: "pat@example.com" });
    expect(offerableDetails({ allow_redisplay: "always", billing_details: null }, who)).toEqual({ name: "Pat Payer", email: "pat@example.com" });
  });
  it("adds only what is missing, and never overwrites a name or email the card already has", () => {
    expect(offerableDetails({ allow_redisplay: "always", billing_details: { name: "Card Holder" } }, who)).toEqual({ email: "pat@example.com" });
    expect(offerableDetails({ allow_redisplay: "always", billing_details: { email: "other@example.com" } }, who)).toEqual({ name: "Pat Payer" });
  });
  it("is null when the card is complete, when there is nothing to fill it from, and for a card saved under no consent (limited)", () => {
    expect(offerableDetails({ allow_redisplay: "always", billing_details: { name: "A", email: "a@b.c" } }, who)).toBeNull();
    expect(offerableDetails({ allow_redisplay: "always", billing_details: null }, {})).toBeNull();
    expect(offerableDetails({ allow_redisplay: "always", billing_details: null }, { name: " ", email: "" })).toBeNull();
    expect(offerableDetails({ allow_redisplay: "limited", billing_details: null }, who)).toBeNull();
  });
  it("treats a card with no allow_redisplay value as unspecified", () => {
    expect(offerableDetails({ billing_details: null }, who)).toEqual({ name: "Pat Payer", email: "pat@example.com" });
  });
});

describe("defaultHealPlan: move the authority to the customer default without changing which card is charged", () => {
  it("has nothing to do when the subscription has no default of its own", () => {
    expect(defaultHealPlan({ subscriptionDefault: null, subscriptionDefaultAttached: false, customerDefault: "pm_c" })).toEqual({ promote: null, clearSubscription: false });
    expect(defaultHealPlan({ subscriptionDefault: null, subscriptionDefaultAttached: false, customerDefault: null })).toEqual({ promote: null, clearSubscription: false });
  });
  it("Checkout's case: the subscription names the card, the customer names none: promote it, then clear", () => {
    expect(defaultHealPlan({ subscriptionDefault: "pm_s", subscriptionDefaultAttached: true, customerDefault: null })).toEqual({ promote: "pm_s", clearSubscription: true });
  });
  it("the card that is charged stays the card that is charged when the two disagree: the subscription's default is promoted over the customer's", () => {
    expect(defaultHealPlan({ subscriptionDefault: "pm_s", subscriptionDefaultAttached: true, customerDefault: "pm_c" })).toEqual({ promote: "pm_s", clearSubscription: true });
  });
  it("only clears when both name the same card, and when the subscription's card is gone (a detached one is not promoted)", () => {
    expect(defaultHealPlan({ subscriptionDefault: "pm_s", subscriptionDefaultAttached: true, customerDefault: "pm_s" })).toEqual({ promote: null, clearSubscription: true });
    expect(defaultHealPlan({ subscriptionDefault: "pm_gone", subscriptionDefaultAttached: false, customerDefault: "pm_c" })).toEqual({ promote: null, clearSubscription: true });
  });
});
