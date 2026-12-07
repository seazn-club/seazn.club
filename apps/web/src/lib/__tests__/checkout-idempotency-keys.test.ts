// The idempotency keys of the Event Pass and size-pack checkouts follow the parameters of the request (the credit-pack and relay keys
// already did). Stripe answers a reused key whose parameters differ with `StripeIdempotencyError`, so a key that does not vary with them
// turns a payer whose saved name or address changed between two taps into a 500 (review of b7eaca0a1e, I2).
//
// Pure: no Stripe, no database. The sweep names every parameter the customer half of a request can change and requires each to move the
// key, and requires the scope (who buys what) to move it too; `checked` is compared with the number of cases, zero fails.
import { describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

vi.mock("server-only", () => ({}));

import { buildPassCheckoutParams, passCheckoutIdempotencyKey } from "@/lib/billing";
import { buildSizePackCheckoutParams, sizePackCheckoutIdempotencyKey } from "@/lib/size-packs";

const returnUrl = "https://app.test/o/x/c/y/upgrade?checkout=success&session_id={CHECKOUT_SESSION_ID}";
const passParams = (c: { customerId?: string; customerEmail?: string; customerFacts?: { hasStreetAddress: boolean; hasName: boolean } }) =>
  buildPassCheckoutParams({ priceId: "price_pass", orgId: "org-1", competitionId: "comp-1", competitionName: "Riverside Cup", passKey: "event_pass", returnUrl, ...c });
const sizeParams = (c: { customerId?: string; customerEmail?: string; customerFacts?: { hasStreetAddress: boolean; hasName: boolean } }) =>
  buildSizePackCheckoutParams({
    priceId: "price_size", sizePackKey: "size_32", targetOrgId: "org-1", targetCompetitionId: "comp-1", featureKey: "max_participants", deltaEach: 32,
    competitionName: "Riverside Cup", returnUrl, ...c,
  });

const PASS_SCOPE = { orgId: "org-1", competitionId: "comp-1", userId: "user-1", passKey: "event_pass" as const };
const SIZE_SCOPE = { orgId: "org-1", competitionId: "comp-1", packKey: "size_32" };
const CUSTOMER = { customerId: "cus_1", customerEmail: "a@b.com" };
const FACTS = [
  { hasStreetAddress: true, hasName: true },
  { hasStreetAddress: false, hasName: true },
  { hasStreetAddress: true, hasName: false },
  { hasStreetAddress: false, hasName: false },
];

describe("checkout idempotency keys", () => {
  it("the same request gives the same key (a double tap reuses one session), whatever order the params were built in", () => {
    const a = passParams({ ...CUSTOMER, customerFacts: FACTS[0] });
    const reordered = Object.fromEntries(Object.entries(a).reverse()) as Stripe.Checkout.SessionCreateParams;
    expect(passCheckoutIdempotencyKey(a, PASS_SCOPE)).toBe(passCheckoutIdempotencyKey(passParams({ ...CUSTOMER, customerFacts: FACTS[0] }), PASS_SCOPE));
    expect(passCheckoutIdempotencyKey(reordered, PASS_SCOPE)).toBe(passCheckoutIdempotencyKey(a, PASS_SCOPE));
    expect(sizePackCheckoutIdempotencyKey(sizeParams({ ...CUSTOMER, customerFacts: FACTS[0] }), SIZE_SCOPE, 7)).toBe(
      sizePackCheckoutIdempotencyKey(sizeParams({ ...CUSTOMER, customerFacts: FACTS[0] }), SIZE_SCOPE, 7),
    );
  });

  it("every change to what the customer half sends moves the key: the facts, the customer, the email", () => {
    let checked = 0;
    for (const [name, key] of [
      ["pass", (c: Parameters<typeof passParams>[0]) => passCheckoutIdempotencyKey(passParams(c), PASS_SCOPE)],
      ["size pack", (c: Parameters<typeof sizeParams>[0]) => sizePackCheckoutIdempotencyKey(sizeParams(c), SIZE_SCOPE, 7)],
    ] as const) {
      const keys = FACTS.map((customerFacts) => key({ ...CUSTOMER, customerFacts }));
      // The four fact combinations send three different parameter sets for these builders (see the measured table), so at least the
      // street and the name each move the key on their own.
      expect(new Set(keys).size, `${name}: four fact combinations`).toBeGreaterThanOrEqual(3);
      expect(key({ ...CUSTOMER, customerFacts: FACTS[0] }), `${name}: a first purchase differs from a reused customer`).not.toBe(
        key({ customerEmail: "a@b.com" }),
      );
      // (A reused customer sends no email: Checkout reads the customer's. So the email is compared on a first purchase.)
      expect(key({ customerEmail: "a@b.com" }), `${name}: another buyer's email on a first purchase`).not.toBe(key({ customerEmail: "c@d.com" }));
      expect(key({ ...CUSTOMER, customerFacts: FACTS[0] }), `${name}: another customer`).not.toBe(key({ customerId: "cus_2", customerEmail: "a@b.com", customerFacts: FACTS[0] }));
      checked += 4;
    }
    expect(checked, "anti-vacuity: 2 checkouts x 4 comparisons").toBe(8);
  });

  it("the scope moves the key: another organisation, competition, buyer, rung or pack never shares one", () => {
    const params = passParams({ ...CUSTOMER, customerFacts: FACTS[0] });
    const base = passCheckoutIdempotencyKey(params, PASS_SCOPE);
    const others = [
      passCheckoutIdempotencyKey(params, { ...PASS_SCOPE, orgId: "org-2" }),
      passCheckoutIdempotencyKey(params, { ...PASS_SCOPE, competitionId: "comp-2" }),
      passCheckoutIdempotencyKey(params, { ...PASS_SCOPE, userId: "user-2" }),
      passCheckoutIdempotencyKey(params, { ...PASS_SCOPE, passKey: "event_pass_l" }),
    ];
    for (const k of others) expect(k).not.toBe(base);
    expect(new Set([base, ...others]).size).toBe(5);
    const sp = sizeParams({ ...CUSTOMER, customerFacts: FACTS[0] });
    const sbase = sizePackCheckoutIdempotencyKey(sp, SIZE_SCOPE, 7);
    const sothers = [
      sizePackCheckoutIdempotencyKey(sp, { ...SIZE_SCOPE, orgId: "org-2" }, 7),
      sizePackCheckoutIdempotencyKey(sp, { ...SIZE_SCOPE, competitionId: "comp-2" }, 7),
      sizePackCheckoutIdempotencyKey(sp, { ...SIZE_SCOPE, packKey: "size_64" }, 7),
      sizePackCheckoutIdempotencyKey(sp, SIZE_SCOPE, 8),
    ];
    expect(new Set([sbase, ...sothers]).size, "org, competition, pack and bucket each move the size-pack key").toBe(5);
  });

  it("the Event Pass key keeps the old scope as its prefix (a retry still finds an older session's scope), and stays within Stripe's 255 characters", () => {
    const uuid = "11111111-1111-4111-8111-111111111111";
    const key = passCheckoutIdempotencyKey(passParams({ ...CUSTOMER, customerFacts: FACTS[0] }), { orgId: uuid, competitionId: uuid, userId: uuid, passKey: "event_pass_l" });
    expect(key.startsWith(`pass-checkout-${uuid}-${uuid}-${uuid}-event_pass_l-`)).toBe(true);
    expect(key.length).toBeLessThanOrEqual(255);
    const skey = sizePackCheckoutIdempotencyKey(sizeParams({ ...CUSTOMER }), { orgId: uuid, competitionId: uuid, packKey: "size_pack_32" }, 123456789);
    expect(skey.length).toBeLessThanOrEqual(255);
  });
});
