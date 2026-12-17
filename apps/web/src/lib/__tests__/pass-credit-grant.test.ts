// THE EVENT PASS CREDIT GRANT IS PER RUNG, AND EACH FIGURE HAS ONE SOURCE (entitlements v18 W2 T5, design R9; plan-limits F5).
//
// The Event Pass grants the figure on its own `ai.credits.monthly` row in `plan_entitlements` (V577: 10); the retired L rung has no
// row and keeps a constant (8). The grant is a ONE-TIME TOP-UP in the wallet's pass bucket: it is not capped and not clawed back
// on a downgrade, and what is left of it EXPIRES when the pass ends (an ended pass's credits are in no balance:
// server/usecases/event-pass/credits.ts). Bought credits are the ones that never expire.
// (The other thing that takes it back is the pass's money going back: a full refund or a lost dispute, which end the pass and what is
// left of its credits together. That path is `revokePassForReversedPayment` (lib/billing.ts), covered in event-pass-credits-money.test.ts
// and billing-pass-financial-trace.test.ts.)
//
// Two halves. The declaration (DB-gated) proves every rung's grant has exactly ONE source, a catalogue row or the constant, never both
// and never neither. The pure half hands `passCreditGrantFaults` fixture grants and proves it judges each rung against ITS OWN: those
// numbers are inputs to the function under test, so they are typed, and they are distinct from each other and from any live figure.
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { PASS_KEYS } from "@/lib/currency";
import { passCreditGrantFaults, passRungTypedFigureFaults, type Rung } from "@/lib/copy-truth";
import stripePlans from "@/config/stripe-plans.json";
import { passGrantsByRung } from "./_plan-catalogue";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

/** The rungs as Checkout renders them: the seed's own product name and description, which are what a buyer reads on
 *  the Stripe payment page and on their receipt. */
const passRungs: Rung[] = stripePlans.passes.map((p) => ({
  key: p.key,
  name: p.product.name,
  description: p.product.description,
}));

describe.skipIf(!HAS_DB)("the declaration", () => {
  it("gives every rung the product can sell a catalogue row for its grant", async () => {
    // `passGrantsByRung` asserts the row exists per rung (and that each is a positive whole number) and prints nothing on success, so
    // the count is pinned here: one grant per rung that is sold, and at least one rung.
    const grants = await passGrantsByRung(sql);
    expect(Object.keys(grants).sort()).toEqual([...PASS_KEYS].sort());
    expect(Object.keys(grants).length).toBeGreaterThan(0);
  });
});

/** Inputs to the function under test, not claims about the product: two rungs, so the per-rung rule can be witnessed (the product sells
 *  one; the second key is a synthetic stand-in), distinct from each other and from every figure the product quotes. */
const FIXTURE_GRANTS = { event_pass: 7, event_pass_second: 9 } as const;
const faultsFor = (rungs: Rung[]) => passCreditGrantFaults(rungs, FIXTURE_GRANTS);

describe("passCreditGrantFaults judges each rung against ITS OWN grant", () => {
  // The producer/consumer check, not a fixture on both ends: the copy is the SEED's own description (what stripe:sync pushes to
  // Stripe and what Checkout renders), and the numbers are the declaration the wallet is actually credited from.
  // PLAN-LIMITS F4: the seed no longer types the grant at all ("+5 AI credits" is gone from both descriptions: a second copy of a
  // number whose authority is the catalogue, and the Checkout page cannot read it). What this witness still proves about the LIVE seed
  // is the two halves of "the grant is not typed wrongly": no rung quotes a credit figure (so none can quote the OTHER rung's), and
  // each still announces its one-time credits in words. The per-rung judgement of a figure that IS typed stays pinned by the cases below.
  it.skipIf(!HAS_DB)("the live seed types no grant on either rung, and still announces its one-time credits", async () => {
    const grants = await passGrantsByRung(sql);
    expect(passCreditGrantFaults(passRungs, grants).filter((f) => !f.includes("does not state"))).toEqual([]);
    expect(passRungTypedFigureFaults(passRungs)).toEqual([]);
    // …and the fixture is real: every rung that is sold, so the assertions above are not satisfied by an empty list.
    expect(passRungs.length).toBeGreaterThan(0);
    expect(passRungs.map((r) => r.key)).toEqual([...PASS_KEYS]);
    for (const rung of passRungs) {
      expect(rung.description, `${rung.key}: announces the one-time credits and that they expire`).toMatch(/\bone-time AI and Seazn credits that expire when the pass ends\.$/i);
      for (const grant of Object.values(grants)) {
        expect(rung.description, `${rung.key}: quotes no grant figure`).not.toContain(`+${grant} AI credits`);
      }
    }
  });

  const M = "event_pass";
  const L = "event_pass_second";
  const mGrant = FIXTURE_GRANTS.event_pass;
  const lGrant = FIXTURE_GRANTS.event_pass_second;

  it("faults a rung that quotes the OTHER rung's number — both directions", () => {
    // The defect this wave creates and the flat rule could not express. L's
    // description was written by copying M's, so "+25" on L is the wording a
    // careful editor lands on by accident, and it read as CORRECT until today.
    expect(
      faultsFor([{ key: L, description: `…a one-time +${mGrant} AI credits.` }]).join(
        " ",
      ),
    ).toContain(`${L}: quotes ${mGrant} AI credits, but the grant is ${lGrant}`);
    expect(
      faultsFor([{ key: M, description: `…a one-time +${lGrant} AI credits.` }]).join(
        " ",
      ),
    ).toContain(`${M}: quotes ${lGrant} AI credits, but the grant is ${mGrant}`);
  });

  it("faults a rung that states no grant at all, naming that rung's own figure", () => {
    expect(faultsFor([{ key: L, description: "…realtime scoreboard." }])).toEqual([
      `${L}: does not state the +${lGrant} AI credit grant`,
    ]);
    expect(faultsFor([{ key: M, description: "…realtime scoreboard." }])).toEqual([
      `${M}: does not state the +${mGrant} AI credit grant`,
    ]);
  });

  it("faults a rung it has no grant for, rather than judging it against another's", () => {
    // A third rung wired up without a grant would otherwise be the one product
    // this rule exempts — every check below a silent `?? 25` passes.
    expect(
      faultsFor([
        { key: "event_pass_xl", description: `…a one-time +${mGrant} AI credits.` },
      ]),
    ).toEqual(["event_pass_xl: no credit grant is declared for this rung"]);
  });

  it("still catches the cadence inversion, per rung", () => {
    // Right number, wrong cadence: the grant is paid once, when the pass is bought,
    // so "every month" is false rather than merely stylistic.
    expect(
      faultsFor([
        { key: L, description: `…and +${lGrant} AI credits every month while it runs.` },
      ]).join(" "),
    ).toContain("recurring");
  });

  it("reads the NAME as well as the description for a misquoted figure", () => {
    // The Checkout line-item label is customer-facing too, and the positive half
    // deliberately stays on the description (the only one with room to state a
    // bound) while the negative half reads both.
    expect(
      faultsFor([
        {
          key: L,
          name: `Seazn Sports Event Pass L — ${mGrant} AI credits`,
          description: `…a one-time +${lGrant} AI credits.`,
        },
      ]).join(" "),
    ).toContain(`quotes ${mGrant} AI credits, but the grant is ${lGrant}`);
  });
});
