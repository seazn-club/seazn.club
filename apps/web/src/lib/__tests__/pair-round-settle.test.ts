// W7a app PR A Task 9 (Task 8 review G1, G2; RB7-O3): an americano/mexicano abandon is terminal - each of the four is credited - so it is
// owed no settle (G1), and a `share` abandon policy, which would turn it into a decided draw at the running score (a counted game), is
// ignored on a pair round (G2). Pure. Expected values come from the engine's own declarations (`settleOffered`, the modules' abandon
// policies) and the pair-minting kind set, never from the functions under test.
import { describe, expect, it } from "vitest";
import { StageKind, settleOffered } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { PAIR_MINTING_STAGE_KINDS } from "@/lib/chess-individual-only-rule";
import { isPairRoundStageKind, stageSettleOffered } from "@/lib/pair-round-settle";
import { PAIR_ROUND_KIND, liveStageCfg } from "@/lib/stage-decider-off";

const PLAIN = { outcome: null, abandoned: true, expunged: false, noResult: false, state: null } as const;
/** The modules that declare an `abandonPolicy` with a `share` option (the engine's own config schemas), each with a variant that takes it. */
const SHARING = builtinModules.flatMap((m) => {
  const base = Object.values(m.variants).find((v) => m.configSchema.safeParse({ ...(v as object), abandonPolicy: "share" }).success);
  return base === undefined ? [] : [{ m, base: base as Record<string, unknown> }];
});

describe("G1: a pair round is owed no settle", () => {
  it("RB7-O3 stageSettleOffered is false in every pair-round kind and the engine's settleOffered in every other kind - a ladder's as a league's (RB7-D31) (counted)", () => {
    let pair = 0;
    let other = 0;
    for (const kind of StageKind.options) {
      if (PAIR_MINTING_STAGE_KINDS.includes(kind)) {
        // differential: the engine's table arm offers it.
        expect(settleOffered({}, kind, PLAIN), `${kind}: premise`).toBe(true);
        expect(stageSettleOffered({}, kind, PLAIN), kind).toBe(false);
        expect(isPairRoundStageKind(kind)).toBe(true);
        pair++;
      } else {
        for (const f of [PLAIN, { ...PLAIN, outcome: { kind: "draw" } }, { ...PLAIN, noResult: true }, { ...PLAIN, expunged: true }]) {
          expect(stageSettleOffered({}, kind, f as never), `${kind} ${JSON.stringify(f)}`).toBe(settleOffered({}, kind === "ladder" ? "league" : kind, f as never));
        }
        expect(isPairRoundStageKind(kind)).toBe(false);
        other++;
      }
    }
    expect([pair, other].every((n) => n > 0), `pair ${pair}, other ${other}`).toBe(true);
    // The one offer a ladder keeps of a bracket: a decider the sport says is still to play (chess's tie-break games). A league has none.
    const pending = { ...PLAIN, abandoned: false, state: {} };
    const awaiting = { awaitingDecider: () => true };
    expect([stageSettleOffered(awaiting, "ladder", pending), stageSettleOffered(awaiting, "league", pending)], "a decider still to play").toEqual([true, false]);
    expect(stageSettleOffered({}, "ladder", pending), "a ladder match in play").toBe(false);
    expect(stageSettleOffered({}, null, PLAIN), "no stage reads as a table").toBe(settleOffered({}, null, PLAIN));
    expect(isPairRoundStageKind(null)).toBe(false);
  });
});

describe("G2: abandonPolicy share is ignored on a pair round", () => {
  it("RB7-O3 the literal in stage-decider-off.ts is the pair-minting kind set (it cannot import it: boundary)", () => {
    expect([...PAIR_MINTING_STAGE_KINDS]).toEqual([PAIR_ROUND_KIND]);
  });

  it("RB7-O3 share from the division or the stage's rules reads as replay on an americano; a league keeps share (every sharing sport, counted)", () => {
    let checked = 0;
    for (const { m, base } of SHARING) {
      const division = { ...base, abandonPolicy: "share" };
      const am = (config: unknown) => liveStageCfg(division, { kind: "americano", config } as never, m as never) as Record<string, unknown>;
      expect(am({}).abandonPolicy, `${m.key}: division share`).toBe("replay");
      expect(liveStageCfg(base, { kind: "americano", config: { rules: { abandonPolicy: "share" } } } as never, m as never), `${m.key}: stage share`).toMatchObject({ abandonPolicy: "replay" });
      expect((liveStageCfg(division, { kind: "league", config: {} } as never, m as never) as Record<string, unknown>).abandonPolicy, `${m.key}: league`).toBe("share");
      // Everything else of the cfg is the division's.
      expect({ ...am({}), abandonPolicy: "share" }).toEqual(liveStageCfg(division, { kind: "league", config: {} } as never, m as never));
      checked++;
    }
    expect(checked, "the engine declares a sharing module").toBeGreaterThan(0);
    expect(SHARING.map((x) => x.m.key)).toContain("generic");
    // A replay policy and a null config pass as they are.
    const generic = builtinModules.find((m) => m.key === "generic")!;
    expect(liveStageCfg({ abandonPolicy: "replay" }, { kind: "americano", config: {} } as never, generic as never)).toMatchObject({ abandonPolicy: "replay" });
    expect(liveStageCfg(null, { kind: "americano", config: {} } as never, generic as never)).toBeNull();
  });
});
