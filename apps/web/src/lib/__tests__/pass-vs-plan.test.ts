import { describe, it, expect } from "vitest";
import { betterInt, intIsBetter, passBeatsPlan } from "@/lib/pass-vs-plan";

// v17 gap #327/#337 — "does this rung still add anything to that plan?", the
// question the checkout gate, the upgrade page and the resolver all now ask.
//
// Kept pure so the three cannot answer it differently, and so the ONE key where
// better means smaller has a home that is not a comment.

describe("betterInt", () => {
  it("takes the larger number on a cap", () => {
    expect(betterInt("entrants.per_division.max", 128, 256)).toBe(256);
    expect(betterInt("entrants.per_division.max", 256, 128)).toBe(256);
  });

  it("treats null as unlimited on a cap, from either side", () => {
    expect(betterInt("entrants.per_division.max", null, 256)).toBeNull();
    expect(betterInt("entrants.per_division.max", 256, null)).toBeNull();
  });

  // Both keys: `registration.fee_bps` is the one a charge reads (V577), and the legacy `registration.fee_percent` stays in the
  // set until the contract migration drops it. Each row is [key, the higher rate, the lower rate], in that key's own unit.
  const RATE_KEYS: [string, number, number][] = [
    ["registration.fee_bps", 300, 250],
    ["registration.fee_percent", 5, 2],
  ];

  it("takes the SMALLER number on a fee rate, in either order", () => {
    // The money case. A plain max would call the dearer side "better" and, once the resolver overlays it, bill an organiser
    // the higher rate on every entry fee: a pass or plan they PAID for making them worse off.
    for (const [key, high, low] of RATE_KEYS) {
      expect(betterInt(key, high, low), `${key}: plan higher`).toBe(low);
      expect(betterInt(key, low, high), `${key}: pass higher`).toBe(low);
    }
    expect(RATE_KEYS.length, "anti-vacuity: both keys checked").toBe(2);
  });

  it("treats null as NO ANSWER on a fee rate, not as unlimited", () => {
    for (const [key, high, low] of RATE_KEYS) {
      expect(betterInt(key, null, low), key).toBe(low);
      expect(betterInt(key, high, null), key).toBe(high);
      expect(betterInt(key, null, null), key).toBeNull();
    }
  });
});

describe("intIsBetter", () => {
  it("is false when the two are the same, including both null", () => {
    expect(intIsBetter("divisions.per_competition.max", 10, 10)).toBe(false);
    expect(intIsBetter("divisions.per_competition.max", null, null)).toBe(false);
  });

  it("reports unlimited as better than any number, and never the reverse", () => {
    expect(intIsBetter("entrants.per_division.max", null, 256)).toBe(true);
    expect(intIsBetter("entrants.per_division.max", 256, null)).toBe(false);
  });

  it("reports the LOWER fee rate as better, in basis points", () => {
    expect(intIsBetter("registration.fee_bps", 250, 300)).toBe(true);
    expect(intIsBetter("registration.fee_bps", 300, 250)).toBe(false);
  });
});

describe("passBeatsPlan", () => {
  /** SYNTHETIC rows in the shape of plan_entitlements (#327's table), not the live ladder: the fee is in basis points and the pass is
   *  deliberately DEARER than Pro here (500 against 300), so "M is a strict subset of Pro" is a premise this fixture can state.
   *  The live one-rung pass undercuts Pro (250 against 300) and beats it; pass-checkout-plan-gate.test.ts pins that against the rows. */
  const proRows = [
    { feature_key: "entrants.per_division.max", bool_value: null, int_value: 256 },
    { feature_key: "divisions.per_competition.max", bool_value: null, int_value: null },
    { feature_key: "registration.fee_bps", bool_value: null, int_value: 300 },
    { feature_key: "dashboard.branding", bool_value: true, int_value: null },
  ];
  const passM = [
    { feature_key: "entrants.per_division.max", bool_value: null, int_value: 128 },
    { feature_key: "divisions.per_competition.max", bool_value: null, int_value: 10 },
    { feature_key: "registration.fee_bps", bool_value: null, int_value: 500 },
    { feature_key: "dashboard.branding", bool_value: false, int_value: null },
  ];
  const passL = [
    { feature_key: "entrants.per_division.max", bool_value: null, int_value: null },
    { feature_key: "divisions.per_competition.max", bool_value: null, int_value: 20 },
    { feature_key: "registration.fee_bps", bool_value: null, int_value: 500 },
    { feature_key: "dashboard.branding", bool_value: false, int_value: null },
  ];

  it("L beats Pro — unlimited entrants against Pro's 256", () => {
    expect(passBeatsPlan(passL, proRows)).toBe(true);
  });

  it("M does not beat Pro — Pro is a strict superset of M", () => {
    // The premise the whole product was built on, still true for this pair.
    // If this ever flips, the checkout starts selling M to Pro and it should
    // fail here first.
    expect(passBeatsPlan(passM, proRows)).toBe(false);
  });

  it("a lower fee on the plan is not something the pass 'beats'", () => {
    const feeOnly = [{ feature_key: "registration.fee_bps", bool_value: null, int_value: 500 }];
    expect(passBeatsPlan(feeOnly, proRows)).toBe(false);
  });

  it("a pass that says false where the plan says true beats nothing", () => {
    // A pass GRANTS, never revokes: `dashboard.branding` is false on both rungs
    // and true on Pro, and reading that as a difference would sell a pass whose
    // only effect is to take something away.
    const boolOnly = [{ feature_key: "dashboard.branding", bool_value: false, int_value: null }];
    expect(passBeatsPlan(boolOnly, proRows)).toBe(false);
  });

  it("a pass that grants a bool the plan lacks does beat it", () => {
    const community = [{ feature_key: "board.realtime", bool_value: false, int_value: null }];
    const grants = [{ feature_key: "board.realtime", bool_value: true, int_value: null }];
    expect(passBeatsPlan(grants, community)).toBe(true);
  });

  it("credits a pass gives once are not compared with credits a plan gives every month, however many more they are", () => {
    const keys = ["ai.credits.monthly", "streaming.credits.monthly"];
    for (const feature_key of keys) {
      const row = (int_value: number | null) => [{ feature_key, bool_value: null, int_value }];
      expect(passBeatsPlan(row(10), row(8)), feature_key).toBe(false);
      expect(passBeatsPlan(row(1000), row(0)), feature_key).toBe(false);
    }
    expect(keys.length, "both credits").toBe(2);
    // The same figures on a limit, which both sides mean in the same way, do count.
    expect(passBeatsPlan([{ feature_key: "divisions.per_competition.max", bool_value: null, int_value: 10 }], [{ feature_key: "divisions.per_competition.max", bool_value: null, int_value: 8 }])).toBe(true);
  });

  it("ignores keys the plan does not carry at all", () => {
    // The plan matrix is sparse and a missing row already means "fall through to
    // false/0" in the resolver, NOT "unlimited". Counting absence as a win would
    // make every rung beat every plan and open the gate to everybody.
    const exotic = [{ feature_key: "not.on.the.plan", bool_value: true, int_value: null }];
    expect(passBeatsPlan(exotic, proRows)).toBe(false);
  });
});
