// L3/#414 pass 2 — pure, DB-free coverage for the boundary parsing
// `completeStageIfReady`'s bracket branch depends on: `ext_key` is the only
// place bracket lane (WB/LB/GF) and thirdPlace survive persistence (spec 05
// §2.3/§2.4 — bracket.ts's fixture ids, never a DB column), so this must be
// PARSED, never re-derived from round/position; and `stage.kind` arrives from
// the DB as a raw string that must be validated into the engine's StageKind
// before anything trusts it. No DATABASE_URL needed — runs in every CI leg,
// unlike the DB-gated integration suite.
import { describe, expect, it } from "vitest";
import { EngineError, FORFEIT_REASONS } from "@seazn/engine/core";
import { BRACKET_STAGE_KINDS, loserDropsRB6 } from "../../../../../../packages/reference/src/index.ts";
import { bracketWinnerLoser, parseExtKey, parseStageKind } from "../competition";

describe("parseExtKey", () => {
  it("names no lane for a null ext_key", () => {
    expect(parseExtKey(null)).toEqual({ thirdPlace: false });
  });

  it("names no lane for a standalone single-elim round/index key", () => {
    expect(parseExtKey("se-r0-i0")).toEqual({ thirdPlace: false });
    expect(parseExtKey("se-r1-i0")).toEqual({ thirdPlace: false });
  });

  it("reads thirdPlace off the se-3p suffix, never off round arithmetic", () => {
    expect(parseExtKey("se-3p")).toEqual({ thirdPlace: true });
  });

  it("reads the WB lane off a wb- prefix", () => {
    expect(parseExtKey("wb-r0-i0")).toEqual({ bracket: "WB", thirdPlace: false });
  });

  it("reads the LB lane off an lb- prefix", () => {
    expect(parseExtKey("lb-r1-i2")).toEqual({ bracket: "LB", thirdPlace: false });
  });

  it("reads the GF lane off the grand final and its bracket-reset game", () => {
    expect(parseExtKey("gf")).toEqual({ bracket: "GF", thirdPlace: false });
    expect(parseExtKey("gf-reset")).toEqual({ bracket: "GF", thirdPlace: false });
  });

  it("names no lane for stepladder or page-playoff keys", () => {
    expect(parseExtKey("sl-g0")).toEqual({ thirdPlace: false });
    expect(parseExtKey("pp-q1")).toEqual({ thirdPlace: false });
    expect(parseExtKey("pp-final")).toEqual({ thirdPlace: false });
  });
});

describe("bracketWinnerLoser", () => {
  // Every call names the stage kind (a required argument since W6 app B T4, X-DE-13): "knockout" is today's reading of every forfeit.
  it("is empty for a null/undecided outcome", () => {
    expect(bracketWinnerLoser(null, "A", "B", "knockout")).toEqual({});
    expect(bracketWinnerLoser(null, "A", "B", "double_elim")).toEqual({});
  });

  it("names both sides straight off a win outcome", () => {
    expect(bracketWinnerLoser({ kind: "win", winner: "A", loser: "B" }, "A", "B", "knockout")).toEqual({
      winner: "A",
      loser: "B",
    });
  });

  it("derives the loser as the OTHER home/away side for an award (walkover) outcome", () => {
    // A pre-W2b award names only its winner; W2b (spec §5.3, W2b-R11) marks the bracket walked over there, so
    // `bracketRanks` pins the forfeiting side's elimination to this fixture.
    expect(bracketWinnerLoser({ kind: "award", winner: "A" }, "A", "B", "knockout")).toEqual({
      winner: "A",
      loser: "B",
      walkedOver: "loser",
    });
    expect(bracketWinnerLoser({ kind: "award", winner: "B" }, "A", "B", "knockout")).toEqual({
      winner: "B",
      loser: "A",
      walkedOver: "loser",
    });
  });

  it("names neither side for a draw/tie/no_result outcome", () => {
    expect(bracketWinnerLoser({ kind: "draw" }, "A", "B", "knockout")).toEqual({});
    expect(bracketWinnerLoser({ kind: "tie" }, "A", "B", "knockout")).toEqual({});
    expect(bracketWinnerLoser({ kind: "no_result" }, "A", "B", "knockout")).toEqual({});
  });

  // W6 app B T4 (X-DE-13, X-DE-1; owner rulings 294, 301, 302): a double elimination's walkover and retirement are ONE loss, so the row names the
  // loser and NO walkover (the loser dropped and plays on); a withdrawal and a disqualification take the loser out of the stage, so it is walked
  // over there; every other stage kind reads every reason as walked over. The expected reading per reason is the rulebook's own table
  // (packages/reference `loserDropsRB6`), never the function under test.
  it("X-DE-13: a double elimination's one-loss forfeit names no walkover, every other reason and every other kind does", () => {
    let checked = 0;
    for (const reason of FORFEIT_REASONS) {
      const award = { kind: "award", winner: "A", loser: "B", reason };
      const drops = loserDropsRB6("double_elim", "WB", reason) === "drops";
      expect(bracketWinnerLoser(award, "A", "B", "double_elim"), `double_elim ${reason}`).toEqual(
        drops ? { winner: "A", loser: "B" } : { winner: "A", loser: "B", walkedOver: "loser" },
      );
      for (const kind of BRACKET_STAGE_KINDS.filter((k) => k !== "double_elim")) {
        expect(bracketWinnerLoser(award, "A", "B", kind), `${kind} ${reason}`).toEqual({ winner: "A", loser: "B", walkedOver: "loser" });
        checked++;
      }
      checked++;
    }
    expect(checked, "anti-vacuity: reasons x kinds compared").toBe(FORFEIT_REASONS.length * BRACKET_STAGE_KINDS.length);
  });

  it("X-DE-13: a legacy forfeit win drops in a double elimination and is walked over everywhere else (design call 8)", () => {
    const legacy = { kind: "win", winner: "A", loser: "B", method: "forfeit" };
    expect(bracketWinnerLoser(legacy, "A", "B", "double_elim")).toEqual({ winner: "A", loser: "B" });
    expect(bracketWinnerLoser(legacy, "A", "B", "knockout")).toEqual({ winner: "A", loser: "B", walkedOver: "loser" });
  });

  it("X-DE-13: a bye names no loser in any kind, and a pre-W2b award keeps today's reading in a double elimination too", () => {
    expect(bracketWinnerLoser({ kind: "award", winner: "A", loser: null, reason: "bye" }, "A", null, "double_elim")).toEqual({ winner: "A" });
    expect(bracketWinnerLoser({ kind: "award", winner: "A" }, "A", "B", "double_elim")).toEqual({ winner: "A", loser: "B", walkedOver: "loser" });
  });

  it("X-DE-13: a double walkover is walked over, both, in every kind", () => {
    for (const kind of BRACKET_STAGE_KINDS) expect(bracketWinnerLoser({ kind: "double_walkover" }, "A", "B", kind), kind).toEqual({ walkedOver: "both" });
  });
});

describe("parseStageKind", () => {
  it("passes through every valid StageKind value unchanged", () => {
    for (const kind of [
      "league",
      "group",
      "swiss",
      "knockout",
      "double_elim",
      "stepladder",
      "americano",
      "ladder",
      "page_playoff",
    ]) {
      expect(parseStageKind(kind, "stage-1")).toBe(kind);
    }
  });

  it("throws CONFIG_INVALID instead of silently casting an unknown kind", () => {
    expect(() => parseStageKind("bogus", "stage-1")).toThrow(EngineError);
    try {
      parseStageKind("bogus", "stage-1");
      expect.unreachable("parseStageKind should have thrown");
    } catch (err) {
      expect(EngineError.is(err, "CONFIG_INVALID")).toBe(true);
    }
  });
});
