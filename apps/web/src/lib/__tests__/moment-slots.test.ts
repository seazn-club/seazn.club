// Per-sport overlay T3 (R58) — the slot sweep. A moment's id is `${rootSeq}:${slot}`, its slot the family its rule
// DECLARES (`momentRule`), so a correction that changes the kind (a FOUR corrected to a SIX) keeps the id. Counted from
// the tables (`MOMENT_RULES`, the engine's `naturalBreaks.kinds`); zero checked is a failure.
//
// MS3 is sport-swept over every declared break kind; the root itself is a sport-free walk over the ledger
// (`correctionRootOf`), and the groups plans prove their own kinds (goal, BOARD, GAME WON, MATCH WON).
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { momentIdOf } from "@/components/overlay/moment-queue";
import { MOMENT_RULES, sponsorMoments } from "../overlay-moments";
import { SPONSOR_HOLD_MS_BY_SIZE, SPONSOR_STYLE_BY_TIER, sponsorMomentId, type BreakSize } from "../sponsor-plan";

const DERIVED = ["derived.setWon", "derived.pointState"] as const;

describe("the slot sweep (R58)", () => {
  it("MS1: every rule of every sport declares a non-empty slot", () => {
    let checked = 0;
    for (const [sport, rules] of Object.entries(MOMENT_RULES)) {
      for (const [key, rule] of Object.entries(rules)) {
        expect(typeof rule.slot === "string" && rule.slot.length > 0, `${sport} / ${key}`).toBe(true);
        checked++;
      }
    }
    const entries = Object.values(MOMENT_RULES).reduce((n, r) => n + Object.keys(r).length, 0);
    expect(checked).toBe(entries);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
  });

  it("MS2: for every sport and event type, the slots its own rule and the derived rules can stamp are distinct", () => {
    let checked = 0;
    for (const [sport, rules] of Object.entries(MOMENT_RULES)) {
      const derived = DERIVED.map((k) => rules[k]?.slot).filter((s): s is string => s !== undefined);
      const types = Object.keys(rules).filter((k) => !k.startsWith("derived."));
      // A sport whose only rules are derived raises them off ANY event: one row for that event.
      for (const type of types.length > 0 ? types : derived.length > 0 ? ["<any event>"] : []) {
        const own = rules[type]?.slot;
        const slots = [...(own === undefined ? [] : [own]), ...derived];
        // Each slot and its `.bis` (a `doubleBeat`'s second beat) — one event's moments must never share an id.
        const stamped = slots.flatMap((s) => [s, `${s}.bis`]);
        expect(new Set(stamped).size, `${sport} / ${type}: ${stamped.join(", ")}`).toBe(stamped.length);
        checked++;
      }
    }
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
  });

  it("MS3 sponsor parity: every declared break kind's sponsor moment id is still sponsorMomentId(seq, kind)", () => {
    let checked = 0;
    for (const m of builtinModules) {
      for (const k of m.naturalBreaks?.kinds ?? []) {
        // T4: the gold card's tier look; the hold from the declared kind's size.
        const look = { style: SPONSOR_STYLE_BY_TIER.gold, holdMs: SPONSOR_HOLD_MS_BY_SIZE[k.size as BreakSize] };
        const [moment] = sponsorMoments({
          cards: [{ id: "c", sponsorId: "s", name: "S", logoUrl: null, tier: "gold", onStream: true }],
          airings: [{ momentId: sponsorMomentId(77, k.kind), seq: 77, cardId: "c", style: look.style, holdMs: look.holdMs, breakKind: k.kind }],
        });
        expect(moment, `${m.key} / ${k.kind}`).toBeDefined();
        expect(momentIdOf(moment!), `${m.key} / ${k.kind}`).toBe(sponsorMomentId(77, k.kind));
        checked++;
      }
    }
    const kinds = builtinModules.reduce((n, m) => n + (m.naturalBreaks?.kinds.length ?? 0), 0);
    expect(checked).toBe(kinds);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
  });
});
