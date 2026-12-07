// Body copy for the staff alert queued when the Event Pass checkout (lib/pass-price-guard.ts) finds a rung's live Stripe price charging
// something other than the table every page quotes (config/stripe-plans.json). Every checkout for that rung is refused until it matches,
// so the alert has to say what fixes it: run the sync, or fix the table.
//
// The builder (`passPriceDriftAlertEmail`) renders it, and `alertPassPriceDrift` queues it on the email outbox
// (pass-checkout-price-guard.test.ts proves the row); this file proves what it SAYS, by calling the builder. Internal staff alert: English only.
import { describe, expect, it } from "vitest";
import { PASS_KEYS } from "@/lib/currency";
import { passPriceDriftAlertEmail } from "../email-templates/pass-price-drift-alert";
import { passSeed } from "./_pass-price-fixture";

describe("Event Pass price drift alert", () => {
  it("names the rung's lookup key, the price and the difference, says checkouts are refused, and says what fixes it", () => {
    let checked = 0;
    for (const key of PASS_KEYS) {
      const base = { lookupKey: passSeed(key).lookup_key, priceId: `price_drifted_${key}`, drift: "eur: live 1000, table 999" };
      const mail = passPriceDriftAlertEmail(base);
      const body = `${mail.subject}\n${mail.html}\n${mail.text}`;
      expect(mail.subject).toBe(`Event Pass price differs from the table: ${base.lookupKey}`);
      expect(body).toContain(base.lookupKey);
      expect(body).toContain(base.priceId);
      expect(body).toContain(base.drift);
      expect(body).toMatch(/refused/i);
      expect(mail.text).toContain("run stripe:sync or fix the table");
      // Expected right after a deploy: say so, and say to look at the deploy run before syncing by hand.
      expect(mail.text).toContain("expected for the few minutes between a deploy and its Stripe sync");
      expect(mail.text).toContain("check the deploy run before syncing by hand");
      expect(body).toContain("apps/web/src/config/stripe-plans.json");
      checked++;
    }
    expect(checked).toBe(PASS_KEYS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("escapes what it interpolates into the HTML body", () => {
    const mail = passPriceDriftAlertEmail({ lookupKey: "seazn_event_pass", priceId: "price_<b>x</b>", drift: "usd: live 1, table 2" });
    expect(mail.html).not.toContain("price_<b>x</b>");
    expect(mail.text).toContain("price_<b>x</b>");
  });
});
