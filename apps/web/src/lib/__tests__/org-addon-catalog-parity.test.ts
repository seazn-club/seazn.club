// The extra-org ADD-ON price (v17 gap #293) must never drift from the
// graduated tier-2 rate `extraOrgPrice()` already advertises — the decision
// is "same as tier-2", not "close to it". No DB, no Stripe: pure JSON +
// pure-function checks, mirroring extra-org-price-parity.test.ts's style.
//
// The rider bills on the SAME cycle as the plan it
// rides. So there is one rider per (plan, interval), and each one is that
// interval's tier-2 — a yearly bill's extra place costs the annual tier-2, not
// twelve monthly ones.
import { describe, expect, it, vi } from "vitest";
import stripePlans from "@/config/stripe-plans.json";
import { extraOrgPrice, SUPPORTED_CURRENCIES } from "@/lib/currency";
import {
  ORG_ADDONS,
  ORG_ADDON_DELTA_EACH,
  ORG_ADDON_FEATURE_KEY,
  isOrgAddonItem,
  orgAddonForPlan,
  planHasOrgAddon,
} from "@/lib/org-addons";
import { ORG_ADDON_PLAN_KEYS, planSellsExtraOrg } from "@/lib/org-addon-plans";

/** The plan-interval key `extraOrgPrice()` and `plans[].prices` speak, for a
 *  rider's Stripe interval. */
const planIntervalOf = (interval: string): "monthly" | "annual" =>
  interval === "year" ? "annual" : "monthly";

describe("extra-organisation add-on catalog (v17 gap #293)", () => {
  it("has one rider per (plan, interval) — monthly and yearly, on the one SELF-SERVE plan", () => {
    // Entitlements v18 T4 deleted `extra_org_pro_plus` from the seed along with
    // the plan itself, so only Pro sells a rider. Pinned as an exact list
    // rather than a length: a rider appearing for a plan that cannot be bought
    // self-serve (Community has no subscription to ride, and a bigger
    // arrangement is made by hand), or a second rider for the same cadence, is the failure this names.
    expect(ORG_ADDONS.map((e) => [e.planKey, e.interval]).sort()).toEqual([
      ["pro", "month"],
      ["pro", "year"],
    ]);
    // The runtime catalog carries the SEED's interval, not a second opinion.
    for (const e of ORG_ADDONS) {
      const seed = stripePlans.org_addons!.find((s) => s.price.lookup_key === e.lookupKey)!;
      expect(e.interval, e.lookupKey).toBe(seed.price.interval);
    }
  });

  it("lifts orgs.max_owned by 1 per unit, for every plan tier", () => {
    for (const entry of ORG_ADDONS) {
      expect(entry.featureKey).toBe("orgs.max_owned");
      expect(entry.deltaEach).toBe(1);
    }
    expect(ORG_ADDON_FEATURE_KEY).toBe("orgs.max_owned");
    expect(ORG_ADDON_DELTA_EACH).toBe(1);
  });

  it("orgAddonForPlan resolves pro by interval and refuses community", () => {
    const seedFor = (interval: string) =>
      stripePlans.org_addons!.find((o) => o.plan_key === "pro" && o.price.interval === interval)!;
    expect(orgAddonForPlan("pro", "month")?.lookupKey).toBe(seedFor("month").price.lookup_key);
    expect(orgAddonForPlan("pro", "year")?.lookupKey).toBe(seedFor("year").price.lookup_key);
    // The two cadences are two SKUs — a lookup that ignored the interval would
    // answer the same key for both.
    expect(orgAddonForPlan("pro", "year")?.lookupKey).not.toBe(
      orgAddonForPlan("pro", "month")?.lookupKey,
    );
    for (const interval of ["month", "year"] as const) {
      expect(orgAddonForPlan("community", interval)).toBeUndefined();
      // The retired tier resolves to nothing rather than to Pro's SKU — a
      // fallback here would sell a Pro-priced rider on a plan that is gone.
      expect(orgAddonForPlan("pro_plus", interval)).toBeUndefined();
    }
    expect(planHasOrgAddon("pro")).toBe(true);
    expect(planHasOrgAddon("community")).toBe(false);
    expect(planHasOrgAddon("pro_plus")).toBe(false);
  });

  it("the CLIENT-safe plan list is the same catalog, not a second opinion", () => {
    // `lib/org-addons.ts` is server-only, so a client surface deciding whether
    // to offer the purchase reads `lib/org-addon-plans.ts` instead. Two
    // derivations of one catalog is exactly how a "buy another slot" link ends
    // up on a tier that sells nothing.
    expect([...ORG_ADDON_PLAN_KEYS]).toEqual([...new Set(ORG_ADDONS.map((e) => e.planKey))]);
    // One plan key per PLAN, however many cadences it sells: a client list
    // that repeated `pro` per interval would render a plan twice.
    expect(new Set(ORG_ADDON_PLAN_KEYS).size).toBe(ORG_ADDON_PLAN_KEYS.length);
    for (const planKey of ["pro", "event_pass", "community", "unknown_plan"]) {
      expect(planSellsExtraOrg(planKey), planKey).toBe(planHasOrgAddon(planKey));
    }
    expect(planSellsExtraOrg("community")).toBe(false);
  });

  it("each rider equals that interval's tier-2 for every currency", () => {
    let checked = 0;
    for (const e of stripePlans.org_addons!) {
      const plan = stripePlans.plans.find((p) => p.key === e.plan_key)!;
      const tiers = (e.price.interval === "year" ? plan.prices.annual : plan.prices.monthly).tiers;
      const tier2 = tiers.find((t) => t.up_to === "inf")!;
      expect(e.price.unit_amount, e.key).toBe(tier2.unit_amount);
      for (const c of Object.keys(tier2.currency_options)) {
        expect(
          (e.price.currency_options as Record<string, number>)[c],
          `${e.key} ${c}`,
        ).toBe((tier2.currency_options as Record<string, number>)[c]);
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(6);
  });

  it("prices each rider at EXACTLY what extraOrgPrice() advertises for its interval — same as tier-2, #293", () => {
    let checked = 0;
    for (const spec of stripePlans.org_addons!.filter((o) => o.plan_key === "pro")) {
      const interval = planIntervalOf(spec.price.interval);
      for (const currency of SUPPORTED_CURRENCIES) {
        const amount =
          currency === "usd"
            ? spec.price.unit_amount
            : (spec.price.currency_options as Record<string, number>)[currency];
        expect(amount, `pro ${interval} ${currency}`).toBe(extraOrgPrice("pro", interval, currency));
        checked++;
      }
    }
    // ANTI-VACUITY: both cadences × every supported currency.
    expect(checked).toBe(2 * SUPPORTED_CURRENCIES.length);
    expect(SUPPORTED_CURRENCIES.length).toBeGreaterThanOrEqual(4);
  });

  it("each rider's interval is month or year, and both exist for pro — rides the subscription, never one-time", () => {
    expect(stripePlans.org_addons?.length).toBeGreaterThan(0);
    for (const entry of stripePlans.org_addons ?? []) {
      expect(["month", "year"], entry.key).toContain(entry.price.interval);
    }
    const proIntervals = (stripePlans.org_addons ?? [])
      .filter((e) => e.plan_key === "pro")
      .map((e) => e.price.interval)
      .sort();
    expect(proIntervals).toEqual(["month", "year"]);
  });

  it("recognises an org-addon subscription item by lookup_key, and only that SKU", () => {
    const asItem = (over: Record<string, unknown>) =>
      over as unknown as Parameters<typeof isOrgAddonItem>[0];
    let recognised = 0;
    for (const entry of ORG_ADDONS) {
      expect(isOrgAddonItem(asItem({ price: { lookup_key: entry.lookupKey } }))).toBe(true);
      recognised++;
    }
    // Both cadences' SKUs — the yearly rider must never read as a plan item.
    expect(recognised).toBe(2);
    // The plan item and the seat item ride the SAME subscription — neither may
    // be mistaken for an org add-on or the webhook would lift the wrong cap.
    expect(isOrgAddonItem(asItem({ price: { lookup_key: "seazn_pro_monthly" } }))).toBe(false);
    expect(isOrgAddonItem(asItem({ price: { lookup_key: "seazn_pro_annual" } }))).toBe(false);
    expect(isOrgAddonItem(asItem({ price: { lookup_key: "seazn_seat_monthly" } }))).toBe(false);
    expect(
      isOrgAddonItem(asItem({ price: { lookup_key: "seazn_seat_monthly" }, metadata: { feature_key: "members.max" } })),
    ).toBe(false);
    // Fallback for a payload that arrives without the price expanded.
    expect(isOrgAddonItem(asItem({ metadata: { feature_key: "orgs.max_owned" } }))).toBe(true);
  });
});

// The catalog reads each rider's interval at IMPORT. A seed rider on any other
// cycle could never be matched to a bill's plan item, so it fails closed there
// rather than being silently unsellable — or priced by a fallback.
describe("org-addons import guard", () => {
  it("refuses a seed rider whose interval is neither month nor year", async () => {
    const real = stripePlans;
    const weekly = {
      ...real.org_addons[0]!,
      price: { ...real.org_addons[0]!.price, interval: "week" },
    };
    vi.resetModules();
    vi.doMock("@/config/stripe-plans.json", () => ({
      default: { ...real, org_addons: [weekly] },
    }));
    try {
      await expect(import("@/lib/org-addons")).rejects.toThrow(
        /interval must be "month" or "year".*got week/,
      );
    } finally {
      vi.doUnmock("@/config/stripe-plans.json");
      vi.resetModules();
    }
    // Premise: the unmocked module still loads, with both cadences — the throw
    // above came from the interval, not from a broken import.
    const fresh = await import("@/lib/org-addons");
    expect(fresh.ORG_ADDONS.map((e) => e.interval).sort()).toEqual(["month", "year"]);
  });
});
