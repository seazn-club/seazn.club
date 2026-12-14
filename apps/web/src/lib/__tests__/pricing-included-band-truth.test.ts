// The small line under /pricing's "Included on every plan" band (`pricing.includedBand.note`, owner's wording 2026-12-14) makes two claims:
//
//   1. "every plan comes with Seazn credits"
//   2. "each live stream uses one Seazn credit"
//
// The band first read "Free on every plan" and the owner ruled it false: a stream costs a credit, and only an own-channel stream on a live
// Event Pass is free. The line now says what is true, so each half is read from where the product declares it, never typed here:
//
//   1. every plan the page SELLS (`PRICING_PLAN_KEYS`, whatever that set becomes) has a positive `streaming.credits.monthly` row: a monthly
//      grant on Community and Pro, the one-off grant of an Event Pass. Read from V577's seed (always) and from the live `plan_entitlements`
//      (when a database is up, which is where a later migration or a staff edit would show).
//   2. a paid stream costs the engine's number: `streamCost` answers 1 for every destination in both modes once the pass's waiver is off.
//
// The claim is "comes with credits", not a count: a plan whose grant drops to 0 (or whose row goes) makes the sentence false and reds this.
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { PRICING_PLAN_KEYS } from "@/lib/pricing-matrix";
import { streamCostTable } from "@/server/relay/domain/stream-cost";
import { v577Count } from "./_v577-plan-rows";

const HAS_DB = !!process.env.DATABASE_URL;
const CREDITS = "streaming.credits.monthly";

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe("the included-band note: every plan comes with Seazn credits, and a stream uses one", () => {
  it("every plan the page sells is granted a positive number of Seazn credits in V577's seed (checked = plans)", () => {
    let checked = 0;
    for (const plan of PRICING_PLAN_KEYS) {
      // `v577Count` throws for a plan V577 sets no figure on: a new plan key reds here until someone decides what it is granted.
      expect(v577Count(plan, CREDITS), `${plan} is granted no Seazn credits: "every plan comes with Seazn credits" is false`).toBeGreaterThan(0);
      checked++;
    }
    expect(checked).toBe(PRICING_PLAN_KEYS.length);
    expect(checked, "anti-vacuity: the page sells plans").toBeGreaterThan(0);
  });

  it("a paid stream costs one Seazn credit on every destination in both modes (checked = modes x destinations)", () => {
    const cells = Object.values(streamCostTable({ ownChannelFree: false })).flatMap((byKind) => Object.entries(byKind));
    expect(cells.length, "anti-vacuity: the table priced destinations").toBeGreaterThan(0);
    for (const [kind, cost] of cells) expect(cost.credits, `${kind}: the note says one credit`).toBe(1);
  });

  describe.skipIf(!HAS_DB)("against the live plan table", () => {
    it("every plan the page sells has a positive Seazn-credit row in plan_entitlements", async () => {
      const plans = [...PRICING_PLAN_KEYS];
      const rows = await sql<{ plan_key: string; int_value: number | null }[]>`
        select plan_key, int_value from plan_entitlements where feature_key = ${CREDITS} and plan_key in ${sql(plans)}`;
      expect(rows.length, "one row per plan the page sells: fewer means a plan with no grant, and the pin would pass vacuously").toBe(plans.length);
      for (const r of rows) expect(r.int_value ?? 0, `${r.plan_key}: no Seazn credits in the live table`).toBeGreaterThan(0);
    });
  });
});
