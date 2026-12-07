// Every checkout that reuses a Stripe customer, through its REAL builder (prod, 2026-12: paying replaced a saved address with the card
// form's country and postcode, and a billing name with the cardholder's). The pure helper is proved in checkout-customer.test.ts; this is
// the seam: that each of the five builders actually asks the helper, with the facts it was given, and keeps the saved cards on offer.
// Five checkouts shared one literal, and a sixth that forgets the helper is the inert seam this sweep exists to catch.
//
// Expectations come from _measured-customer-update.ts (what Stripe did when real sessions were paid), not from the code under test.
// Sport: not applicable. Billing does not vary by sport.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/stripe", () => ({ getStripe: () => ({}) }));

import type Stripe from "stripe";
import { buildEmbeddedCheckoutParams, buildPassCheckoutParams } from "@/lib/billing";
import { buildCreditPackCheckoutParams } from "@/lib/credit-packs";
import { buildRelayCheckoutParams } from "@/lib/relay-checkout";
import { buildSizePackCheckoutParams } from "@/lib/size-packs";
import { streamPack } from "@/lib/stream-credit-packs";
import { MEASURED_CUSTOMER_UPDATE } from "./_measured-customer-update";
import type { CustomerFacts } from "@/lib/checkout-customer";

/** The mode each checkout opens its session in: only a subscription creates a customer on a first purchase. */
const MODE: Record<string, "subscription" | "payment"> = { subscription: "subscription", eventPass: "payment", aiCreditPack: "payment", streamCreditPack: "payment", sizePack: "payment" };

type Builder = (c: { customerId?: string; customerEmail?: string; customerFacts?: CustomerFacts }) => Stripe.Checkout.SessionCreateParams;

const returnUrl = "https://app.test/o/x/settings/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}";
const BUILDERS: Record<string, Builder> = {
  subscription: (c) => buildEmbeddedCheckoutParams({ priceId: "price_sub", orgId: "org-1", returnUrl, trialDays: 0, ...c }),
  eventPass: (c) =>
    buildPassCheckoutParams({ priceId: "price_pass", orgId: "org-1", competitionId: "comp-1", competitionName: "Riverside Cup", passKey: "event_pass", returnUrl, ...c }),
  aiCreditPack: (c) => buildCreditPackCheckoutParams({ priceId: "price_ai", orgId: "org-1", packKey: "credits_10", credits: 40, returnUrl, ...c }),
  streamCreditPack: (c) => buildRelayCheckoutParams({ priceId: "price_rly", orgId: "org-1", pack: streamPack(5)!, returnUrl, ...c }),
  sizePack: (c) =>
    buildSizePackCheckoutParams({
      priceId: "price_size", sizePackKey: "size_32", targetOrgId: "org-1", targetCompetitionId: "comp-1", featureKey: "max_participants", deltaEach: 32,
      competitionName: "Riverside Cup", returnUrl, ...c,
    }),
};

describe("the five checkouts and a reused customer", () => {
  it("covers all five checkouts (anti-vacuity: a checkout added without joining this sweep is the gap)", () => {
    expect(Object.keys(BUILDERS)).toHaveLength(5);
  });

  it("each sends exactly the update and tax-ID setting Stripe accepted for what the customer already has, and offers the saved cards", () => {
    let checked = 0;
    for (const [name, build] of Object.entries(BUILDERS)) {
      for (const m of MEASURED_CUSTOMER_UPDATE) {
        const p = build({ customerId: "cus_1", customerEmail: "a@b.com", customerFacts: m.facts });
        const label = `${name} / ${m.after}`;
        expect(p.customer, label).toBe("cus_1");
        expect(p.customer_email, label).toBeUndefined();
        expect(p.customer_update, label).toEqual(m.update);
        expect(p.tax_id_collection, label).toEqual(m.taxId ? { enabled: true } : undefined);
        expect(p.saved_payment_method_options, label).toEqual({ allow_redisplay_filters: ["always", "unspecified"], payment_method_save: "enabled" });
        expect(p.mode, label).toBe(MODE[name]);
        expect(p.automatic_tax, label).toEqual({ enabled: true });
        checked++;
      }
    }
    expect(checked, "5 checkouts x 4 combinations").toBe(20);
  });

  it("with no facts (not read) each falls back to the shape Stripe cannot refuse: both updates and the box", () => {
    for (const [name, build] of Object.entries(BUILDERS)) {
      const p = build({ customerId: "cus_1", customerEmail: "a@b.com" });
      expect(p.customer_update, name).toEqual({ address: "auto", name: "auto" });
      expect(p.tax_id_collection, name).toEqual({ enabled: true });
    }
  });

  it("a first purchase sends the email and the tax-ID box, none of customer_update, and Checkout's save box only where a customer is created (the subscription)", () => {
    let withBox = 0;
    for (const [name, build] of Object.entries(BUILDERS)) {
      const p = build({ customerEmail: "a@b.com" });
      expect(p.customer_email, name).toBe("a@b.com");
      expect(p.customer, name).toBeUndefined();
      expect("customer_update" in p, name).toBe(false);
      expect(p.tax_id_collection, name).toEqual({ enabled: true });
      expect(p.mode, name).toBe(MODE[name]);
      if (MODE[name] === "subscription") {
        expect(p.saved_payment_method_options, name).toEqual({ payment_method_save: "enabled" });
        withBox++;
      } else {
        expect("saved_payment_method_options" in p, name).toBe(false);
      }
    }
    expect(withBox, "exactly the one subscription checkout").toBe(1);
  });
});
