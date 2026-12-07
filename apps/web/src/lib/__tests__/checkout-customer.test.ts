// What a Checkout Session may overwrite on a customer it reuses (prod, 2026-12: paying replaced a saved address with the card form's
// country and postcode, and a billing name with the cardholder's).
//
// The expectations are Stripe's own answers, measured by paying real hosted sessions in the sandbox on 2026-12-07, not read off the
// code under test: the table below is what each customer came out as. Three rules fall out of it and are asserted as rules, over every
// combination, so a new combination cannot slip past a hand-written case:
//   R1  a street address is never offered to `address: "auto"` (it is replaced by a country and a postcode);
//   R2  `tax_id_collection` is refused unless `name: "auto"` is sent, and `name: "auto"` replaces the billing name, so the two come
//       together or not at all;
//   R3  a customer with no street address is sent `address: "auto"` (automatic tax needs a location on the customer).
//
// Sport: not applicable. Billing does not vary by sport.
import { describe, expect, it } from "vitest";
import { SAVED_CARD_REDISPLAY, customerCheckoutParams, customerFacts, type CustomerFacts } from "../checkout-customer";
import { MEASURED_CUSTOMER_UPDATE } from "./_measured-customer-update";

const MEASURED = MEASURED_CUSTOMER_UPDATE;

describe("customerCheckoutParams: an existing customer", () => {
  it("sends exactly the update and the tax-ID setting Stripe accepted for each combination of what the customer has", () => {
    for (const m of MEASURED) {
      const p = customerCheckoutParams({ customerId: "cus_1", facts: m.facts, mode: "subscription" });
      expect(p.customer, m.after).toBe("cus_1");
      expect(p.customer_update, m.after).toEqual(m.update);
      expect(p.tax_id_collection, m.after).toEqual(m.taxId ? { enabled: true } : undefined);
      expect("customer_email" in p, m.after).toBe(false);
    }
    expect(MEASURED, "anti-vacuity: the four combinations").toHaveLength(4);
  });

  it("holds the three rules for EVERY combination, not only the measured rows", () => {
    let checked = 0;
    for (const hasStreetAddress of [true, false]) {
      for (const hasName of [true, false]) {
        const p = customerCheckoutParams({ customerId: "cus_1", facts: { hasStreetAddress, hasName }, mode: "payment" });
        const update = (p.customer_update ?? {}) as { address?: string; name?: string };
        // R1
        if (hasStreetAddress) expect(update.address, "R1").toBeUndefined();
        // R3
        if (!hasStreetAddress) expect(update.address, "R3").toBe("auto");
        // R2, both directions
        if (p.tax_id_collection) expect(update.name, "R2: the box needs name auto").toBe("auto");
        if (update.name === "auto") expect(p.tax_id_collection, "R2: name auto goes with the box").toEqual({ enabled: true });
        // a customer with a name keeps it
        if (hasName) expect(update.name, "a saved name is not offered to name auto").toBeUndefined();
        checked++;
      }
    }
    expect(checked, "anti-vacuity: all four combinations").toBe(4);
  });

  it("omits customer_update altogether when there is nothing to update (an empty object is a different request)", () => {
    const p = customerCheckoutParams({ customerId: "cus_1", facts: { hasStreetAddress: true, hasName: true }, mode: "payment" });
    expect("customer_update" in p).toBe(false);
  });

  it("without facts (the read failed or was not made) sends the shape that cannot be refused: both updates, and the box", () => {
    const p = customerCheckoutParams({ customerId: "cus_1", mode: "subscription" });
    expect(p.customer_update).toEqual({ address: "auto", name: "auto" });
    expect(p.tax_id_collection).toEqual({ enabled: true });
  });

  it("offers the cards saved with consent (and the ones saved on the billing page before it was recorded), never Checkout's own `limited` copies, and shows Checkout's save box so the payer can agree to keep a card", () => {
    for (const mode of ["subscription", "payment"] as const) {
      for (const facts of [undefined, ...MEASURED.map((m) => m.facts as CustomerFacts)]) {
        const p = customerCheckoutParams({ customerId: "cus_1", facts, mode });
        expect(p.saved_payment_method_options).toEqual({ allow_redisplay_filters: ["always", "unspecified"], payment_method_save: "enabled" });
      }
    }
    expect(SAVED_CARD_REDISPLAY).not.toContain("limited");
  });
});

describe("customerCheckoutParams: a first purchase", () => {
  it("a subscription makes the customer from the email, collects a tax ID, shows Checkout's save box (the customer exists after it), and sends no customer_update (Stripe refuses it without `customer`)", () => {
    const p = customerCheckoutParams({ customerEmail: "a@b.com", mode: "subscription" });
    expect(p).toEqual({ customer_email: "a@b.com", tax_id_collection: { enabled: true }, saved_payment_method_options: { payment_method_save: "enabled" } });
  });
  it("a one-time payment makes no customer, so a save box would promise a save that never happens: none is sent", () => {
    const p = customerCheckoutParams({ customerEmail: "a@b.com", mode: "payment" });
    expect(p).toEqual({ customer_email: "a@b.com", tax_id_collection: { enabled: true } });
  });
});

describe("customerFacts", () => {
  it("a street address is a street AND a country: a country and postcode (what address auto itself leaves) is not one, and neither is a street with no country", () => {
    expect(customerFacts({ name: "Acme", address: { line1: "1 High St", country: "GB" } })).toEqual({ hasStreetAddress: true, hasName: true });
    expect(customerFacts({ name: "Acme", address: { line1: null, country: "GB" } })).toEqual({ hasStreetAddress: false, hasName: true });
    expect(customerFacts({ address: null })).toEqual({ hasStreetAddress: false, hasName: false });
    // Measured in the sandbox (2026-12-07): a street with no country is refused for automatic tax (`customer_tax_location_invalid`)
    // unless `address: "auto"` is sent, so it counts as no street address and the checkout asks for one.
    expect(customerFacts({ name: "Acme", address: { line1: "1 High St", country: null } })).toEqual({ hasStreetAddress: false, hasName: true });
    expect(customerFacts({ name: "Acme", address: { line1: "1 High St" } })).toEqual({ hasStreetAddress: false, hasName: true });
  });

  it("treats a blank name, street or country as none (Stripe stores what it is given)", () => {
    expect(customerFacts({ name: "  ", address: { line1: " ", country: "GB" } })).toEqual({ hasStreetAddress: false, hasName: false });
    expect(customerFacts({ name: "  ", address: { line1: "1 High St", country: " " } })).toEqual({ hasStreetAddress: false, hasName: false });
  });
});
