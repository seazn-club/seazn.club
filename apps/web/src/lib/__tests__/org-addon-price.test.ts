// What one extra-organisation rider costs, by the group's billing cadence
// (v17 gap #293). Pure JSON + pure function, no
// DB, no Stripe.
//
// The number comes from the `org_addons` SKU Stripe bills. There is one SKU per
// (plan, interval): a monthly bill's rider is the monthly tier-2, a yearly
// bill's rider is the annual tier-2. The two differ, so every assertion below
// that names a cadence can tell the right SKU from the wrong one.
import { describe, expect, it } from "vitest";
import stripePlans from "@/config/stripe-plans.json";
import { extraOrgPrice, SUPPORTED_CURRENCIES } from "@/lib/currency";
import { orgAddonForPlan, orgAddonPriceMinor } from "@/lib/org-addons";

const proTier2 = (interval: "monthly" | "annual") =>
  stripePlans.plans.find((p) => p.key === "pro")!.prices[interval].tiers.find((t) => t.up_to === "inf")!;

describe("orgAddonPriceMinor", () => {
  it("reads the rider SKU's own amount, in every currency and both cadences", () => {
    let checked = 0;
    for (const seed of stripePlans.org_addons ?? []) {
      for (const currency of SUPPORTED_CURRENCIES) {
        const expected =
          currency === "usd"
            ? seed.price.unit_amount
            : ((seed.price.currency_options as Record<string, number>)?.[currency] ??
              seed.price.unit_amount);
        expect(
          orgAddonPriceMinor(seed.plan_key, currency, seed.price.interval as "month" | "year"),
          `${seed.plan_key} ${seed.price.interval} ${currency}`,
        ).toBe(expected);
        checked++;
      }
    }
    expect(checked).toBe(2 * SUPPORTED_CURRENCIES.length);
  });

  it("is the plan's tier-2 on the SAME cadence — never the other one", () => {
    // A monthly bill's rider is the monthly tier-2; a yearly bill's is the
    // annual tier-2. Quoting one cadence's number to the other is wrong by a
    // factor of about nine, so each pair below must also DIFFER.
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      const month = orgAddonPriceMinor("pro", currency, "month");
      const year = orgAddonPriceMinor("pro", currency, "year");
      expect(month, `pro month ${currency}`).toBe(extraOrgPrice("pro", "monthly", currency));
      expect(year, `pro year ${currency}`).toBe(extraOrgPrice("pro", "annual", currency));
      expect(year, `pro ${currency}: the yearly rider is its own price`).not.toBe(month);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(4);
  });

  it("picks the rider SKU by the bill's interval", () => {
    // The lookup keys are the spec's, the SKU identity Stripe resolves.
    expect(orgAddonForPlan("pro", "year")?.lookupKey).toBe("seazn_extra_org_pro_annual");
    expect(orgAddonForPlan("pro", "month")?.lookupKey).toBe("seazn_extra_org_pro_monthly");
    // The amount a yearly gbp bill is quoted: the annual tier-2's gbp point.
    const annualGbp = (proTier2("annual").currency_options as Record<string, number>).gbp;
    expect(annualGbp, "the annual tier-2 has no gbp point").toBeTypeOf("number");
    expect(orgAddonPriceMinor("pro", "gbp", "year")).toBe(annualGbp);
  });

  it("returns null for a plan with no rider to sell", () => {
    // Not 0. A zero would render as "$0/mo each" beside a stepper, i.e. an
    // offer of something free that does not exist.
    for (const interval of ["month", "year"] as const) {
      expect(orgAddonPriceMinor("community", "usd", interval)).toBeNull();
      expect(orgAddonPriceMinor("event_pass", "usd", interval)).toBeNull();
      expect(orgAddonPriceMinor("", "usd", interval)).toBeNull();
    }
  });
});
