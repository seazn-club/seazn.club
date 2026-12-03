// W7a Task 3 (RB7-R1, R2, R3/S5, R4): the pair-format rule, pure. Expected values come from the engine's own declarations
// (each module's `entrantModel` resolved through `effectiveEntrantModel`, each module's declared variants) and the chess rule
// file, never from a list typed here.
import { describe, expect, it } from "vitest";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { forEachSport } from "@seazn/engine/testkit";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { CHESS_INDIVIDUAL_ONLY, CHESS_SPORT_KEY, PAIR_MINTING_STAGE_KINDS } from "@/lib/chess-individual-only";
import {
  PAIR_FORMAT_NEEDS_INDIVIDUALS,
  PAIR_FORMAT_NEEDS_SCORE,
  PAIR_FORMAT_REFUSALS,
  PAIR_FORMAT_REFUSAL_KEYS,
  pairFormatNeedsScore,
  pairFormatRefusal,
  stageResultConfig,
} from "@/lib/pair-format-rule";

const AMERICANO = PAIR_MINTING_STAGE_KINDS[0]!;
/** The engine's win_loss result mode, read off the one module that declares it (asserted below). */
const winLossOf = (variants: Record<string, unknown>) =>
  Object.values(variants).filter((v) => (v as { resultMode?: unknown }).resultMode === "win_loss");

describe("pair-format rule (pure)", () => {
  it("the premise: one pair-minting kind, and the chess code is the chess rule's own", () => {
    expect(PAIR_MINTING_STAGE_KINDS.length).toBeGreaterThan(0);
    expect(PAIR_FORMAT_REFUSALS).toContain(CHESS_INDIVIDUAL_ONLY);
    expect(PAIR_FORMAT_REFUSALS).toEqual([CHESS_INDIVIDUAL_ONLY, PAIR_FORMAT_NEEDS_INDIVIDUALS, PAIR_FORMAT_NEEDS_SCORE]);
  });

  it("RB7-R1 every sport whose engine entrant model holds no individual is refused PAIR_FORMAT_NEEDS_INDIVIDUALS; every other non-chess sport plays", () => {
    const refused: string[] = [];
    const plays: string[] = [];
    const checked = forEachSport(({ key, module }) => {
      const kinds = effectiveEntrantModel(module.entrantModel ?? null, null).kinds;
      const config = Object.values(module.variants)[0] as Record<string, unknown>;
      // The score variant for generic: the individuals question must not be confused with the score one.
      const scoring = Object.values(module.variants).find((v) => (v as { resultMode?: unknown }).resultMode !== "win_loss") as Record<string, unknown>;
      const got = pairFormatRefusal({ sportKey: key, entrantKinds: kinds, divisionConfig: scoring ?? config, stageKinds: [AMERICANO] });
      if (key === CHESS_SPORT_KEY) expect(got).toBe(CHESS_INDIVIDUAL_ONLY);
      else if (!kinds.includes("individual")) {
        expect(got).toBe(PAIR_FORMAT_NEEDS_INDIVIDUALS);
        refused.push(key);
      } else {
        expect(got).toBeNull();
        plays.push(key);
      }
    });
    expect(checked).toBeGreaterThan(0);
    // The C9 cells: a non-empty refused set, and a non-empty played set (anti-vacuity both ways).
    expect(refused.length, `refused: ${refused.join(", ")}`).toBeGreaterThan(0);
    expect(plays.length, `plays: ${plays.join(", ")}`).toBeGreaterThan(0);
    expect(refused.length + plays.length + 1).toBe(checked);
  });

  it("RB7-R2 chess outranks individuals and score; individuals outranks score", () => {
    const winLoss = { resultMode: "win_loss" };
    expect(pairFormatRefusal({ sportKey: CHESS_SPORT_KEY, entrantKinds: ["team"], divisionConfig: winLoss, stageKinds: [AMERICANO] })).toBe(CHESS_INDIVIDUAL_ONLY);
    expect(pairFormatRefusal({ sportKey: "generic", entrantKinds: ["team"], divisionConfig: winLoss, stageKinds: [AMERICANO] })).toBe(PAIR_FORMAT_NEEDS_INDIVIDUALS);
    expect(pairFormatRefusal({ sportKey: "generic", entrantKinds: ["individual"], divisionConfig: winLoss, stageKinds: [AMERICANO] })).toBe(PAIR_FORMAT_NEEDS_SCORE);
  });

  it("no pair-minting kind is null whatever the division; an empty batch is null; an empty entrant model is refused individuals", () => {
    const winLoss = { resultMode: "win_loss" };
    expect(pairFormatRefusal({ sportKey: CHESS_SPORT_KEY, entrantKinds: [], divisionConfig: winLoss, stageKinds: ["league", "knockout"] })).toBeNull();
    expect(pairFormatRefusal({ sportKey: "generic", entrantKinds: [], divisionConfig: winLoss, stageKinds: [] })).toBeNull();
    expect(pairFormatRefusal({ sportKey: "generic", entrantKinds: [], divisionConfig: null, stageKinds: [AMERICANO] })).toBe(PAIR_FORMAT_NEEDS_INDIVIDUALS);
    // A second call answers the same (no state).
    expect(pairFormatRefusal({ sportKey: "generic", entrantKinds: [], divisionConfig: null, stageKinds: [AMERICANO] })).toBe(PAIR_FORMAT_NEEDS_INDIVIDUALS);
  });

  it("RB7-S5 the score question is the engine's: only generic declares a win_loss result mode, its win_loss variant needs a score and its score variant does not", () => {
    const declaring: string[] = [];
    const checked = forEachSport(({ key, module }) => {
      const wl = winLossOf(module.variants as Record<string, unknown>);
      if (wl.length > 0) declaring.push(key);
      for (const v of Object.values(module.variants)) {
        const cfg = v as Record<string, unknown>;
        expect(pairFormatNeedsScore(key, cfg), `${key} ${JSON.stringify(cfg.resultMode)}`).toBe(cfg.resultMode === "win_loss");
      }
    });
    expect(checked).toBeGreaterThan(0);
    expect(declaring).toEqual(["generic"]);
    expect(pairFormatNeedsScore("generic", null)).toBe(false);
    // Another sport's config that happens to say win_loss is not generic's (the engine reads resultMode on generic only).
    expect(pairFormatNeedsScore("badminton", { resultMode: "win_loss" })).toBe(false);
  });

  it("RB7-S5 a stage's own result mode overrides the division's (generic declares resultMode stage-scoped)", () => {
    const winLoss = { resultMode: "win_loss", allowDraws: false };
    const score = { resultMode: "score", allowDraws: true };
    expect(pairFormatNeedsScore("generic", stageResultConfig(winLoss, { rules: { resultMode: "score" } }))).toBe(false);
    expect(pairFormatNeedsScore("generic", stageResultConfig(score, { rules: { resultMode: "win_loss" } }))).toBe(true);
    // Inherit: no rules, an empty rules, a null key.
    expect(stageResultConfig(winLoss, {})).toBe(winLoss);
    expect(stageResultConfig(winLoss, { rules: {} })).toBe(winLoss);
    expect(stageResultConfig(winLoss, { rules: { resultMode: null } })).toBe(winLoss);
    expect(stageResultConfig(null, undefined)).toBeNull();
  });

  it("RB7-R4 each refusal code is keyed in all 4 locales, and the two new sentences say what to choose", () => {
    const dicts = { en, es, fr, nl } as Record<string, Record<string, string>>;
    let checked = 0;
    for (const code of PAIR_FORMAT_REFUSALS) {
      const key = PAIR_FORMAT_REFUSAL_KEYS[code];
      for (const [loc, d] of Object.entries(dicts)) {
        expect(typeof d[key], `${loc} ${key}`).toBe("string");
        expect(d[key]!.length, `${loc} ${key}`).toBeGreaterThan(0);
        checked++;
      }
    }
    expect(checked).toBe(PAIR_FORMAT_REFUSALS.length * 4);
    expect(en[PAIR_FORMAT_REFUSAL_KEYS[PAIR_FORMAT_NEEDS_INDIVIDUALS] as keyof typeof en]).toMatch(/Choose/);
    expect(en[PAIR_FORMAT_REFUSAL_KEYS[PAIR_FORMAT_NEEDS_SCORE] as keyof typeof en]).toMatch(/Choose/);
  });
});
