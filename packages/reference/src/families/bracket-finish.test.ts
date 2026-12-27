// The bracket-finish family's tests. Every expected value is read from a signed rule row (packages/engine/rules/*.md),
// spec 2026-10-08-format-matrix-w2a-design.md (§5.1, §5.4.2, §5.4.3, §7) or a CONTROLLER ruling P2-1..P2-8 on T15's
// questions (2026-10-08; controller rulings, not owner rulings) — never from engine source (R8). W2b (Task 15, lane P2)
// adds Appendix A's forfeit, double-walkover and dead-seat rows (spec 2026-10-08-format-matrix-w2b-design.md §5.3,
// §5.4, §7) and the plan's D3/D4/D19/PF-1/PF-2 — below "W2b". The engine is touched only for its DECLARED domain at
// test time: StageKind.options and the sport registry.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// The one sanctioned VALUE import of the product (brief Step 4, R8): the core BRACKET_KINDS, for the cross-check
// below. NOT the 4-kind BRACKET_STAGE_KINDS namesake in competition/progression.ts (review m4).
import { BRACKET_KINDS, StageKind } from "@seazn/engine/core";
import { forEachSport } from "@seazn/engine/testkit";
import {
  BRACKET_STAGE_KINDS,
  FORFEIT_REASONS,
  LEVEL_KINDS,
  OUT_OF_SCOPE,
  OutOfScope,
  RULED_OUT,
  RULED_SPORTS,
  RuledOut,
  bracketFinish,
  expectBracketFinish,
  GF1_STATES,
  RESET_SETTINGS,
  DoubleElimRuledOut,
  gf1AfterForfeitRB6,
  gf1CorrectionRefusedRB6,
  loserDropsRB6,
  placesRB6,
  resetOwedRB6,
  stageCompleteRB6,
  vacatedLbRoundRB6,
  type Action,
  type BracketCase,
  type BracketExpect,
  type Gf1State,
  type LevelKind,
  type LoserReason,
  type PlayResult,
  type RefusalCode,
  type ResetSetting,
  type Side,
  type DoubleElimTitle,
} from "./bracket-finish.ts";
import { doubleElimDeadLines } from "../draw-dead-seats.ts";
import { bracketKindsFromRows, drawKindsFromXDR1, levelKindsFromXBR1, readRuleRows, rowById } from "../../test/rule-rows.ts";
import { readAppendixA, readRowsWithAppendixA } from "../../test/appendix-a.ts";

const DRAW = { kind: "level", as: "draw" } as const satisfies PlayResult;
const base: BracketCase = { stageKind: "knockout", sport: "boardgame", play: DRAW, actions: [], hasLoserLine: false };

describe("reference family bracket-finish (rule rows X-BR-1/2, X-ST-1/2, BG-KO-1/2, CA-KO-1, GN-KO-1, CK-KO-1)", () => {
  it("empty case first: a bracket with zero fixtures has nothing to expect (and a fixture with nothing played is scheduled)", () => {
    expect(bracketFinish.expectAll([])).toEqual([]);
    expect(expectBracketFinish({ ...base, play: { kind: "none" } })).toEqual({ status: "scheduled", advances: null, refused: [] });
  });
  it("X-BR-2: a level result in a bracket is needs_decision and seats nobody", () => {
    expect(expectBracketFinish({ ...base, sport: "football" })).toEqual({ status: "needs_decision", advances: null, refused: [] });
  });
  it("X-ST-1: settle after a level result advances the winner and the loser, by method", () => {
    const e = expectBracketFinish({ ...base, sport: "football", hasLoserLine: true, actions: [{ kind: "settle", winner: "away", method: "lot", by: "organiser" }] });
    expect(e).toEqual({ status: "decided", advances: { winner: "away", loser: "home", method: "settled_lot" }, refused: [] });
  });
  it("X-ST-1: settle on a decided win is refused; a second settle is refused", () => {
    expect(expectBracketFinish({ ...base, play: { kind: "win", winner: "home" }, actions: [{ kind: "settle", winner: "away", method: "lot", by: "organiser" }] }).refused).toEqual([{ index: 0, code: "SETTLE_NOT_APPLICABLE" }]);
    expect(expectBracketFinish({ ...base, sport: "football", actions: [{ kind: "settle", winner: "away", method: "lot", by: "organiser" }, { kind: "settle", winner: "home", method: "lot", by: "organiser" }] }).refused).toEqual([{ index: 1, code: "SETTLE_NOT_APPLICABLE" }]);
  });
  it("X-ST-2: a scorer's or a device's settle is refused FORBIDDEN, whatever the state", () => {
    for (const by of ["scorer", "device"] as const) {
      expect(expectBracketFinish({ ...base, sport: "football", actions: [{ kind: "settle", winner: "away", method: "lot", by }] }).refused, by).toEqual([{ index: 0, code: "FORBIDDEN" }]);
    }
  });
  it("X-ST-1: an abandon with nothing decided, then settle: decided; a void of the settle: back to abandoned", () => {
    expect(expectBracketFinish({ ...base, play: { kind: "none" }, actions: [{ kind: "abandon" }, { kind: "settle", winner: "home", method: "organiser", by: "organiser" }] }).status).toBe("decided");
    expect(expectBracketFinish({ ...base, play: { kind: "none" }, actions: [{ kind: "abandon" }, { kind: "settle", winner: "home", method: "organiser", by: "organiser" }, { kind: "void-last" }] }).status).toBe("abandoned");
  });
  it("BG-KO-1: a drawn chess game in a bracket goes to a tie-break; each rung decides with its own method", () => {
    for (const rung of ["rapid", "blitz", "armageddon"] as const) {
      expect(expectBracketFinish({ ...base, actions: [{ kind: "tiebreak", rung, winner: "home" }] }).advances, rung).toEqual({ winner: "home", loser: null, method: `tiebreak_${rung}` });
    }
  });
  it("BG-KO-1 + ruling C12: a drawn chess bracket game awaits its tie-break (in_play, nobody seated); lots is the organiser's settle there", () => {
    expect(expectBracketFinish(base)).toEqual({ status: "in_play", advances: null, refused: [] });
    expect(expectBracketFinish({ ...base, actions: [{ kind: "settle", winner: "away", method: "lot", by: "organiser" }] })).toEqual({ status: "decided", advances: { winner: "away", loser: null, method: "settled_lot" }, refused: [] });
    // the positive pair's negative: after the tie-break decided it, a settle is refused
    expect(expectBracketFinish({ ...base, actions: [{ kind: "tiebreak", rung: "rapid", winner: "home" }, { kind: "settle", winner: "away", method: "lot", by: "organiser" }] }).refused).toEqual([{ index: 1, code: "SETTLE_NOT_APPLICABLE" }]);
  });
  it("BG-KO-2 (W2a enforcement per ruling 82): the armageddon winner the scorer records advances, either side — no draw is recorded in W2a", () => {
    for (const winner of ["home", "away"] as const) {
      expect(expectBracketFinish({ ...base, actions: [{ kind: "tiebreak", rung: "armageddon", winner }] }), winner).toEqual({ status: "decided", advances: { winner, loser: null, method: "tiebreak_armageddon" }, refused: [] });
    }
  });
  it("CA-KO-1: a carrom bracket match never ends level — the extra board decides, so 'level' is not a carrom bracket result", () => {
    expect(() => expectBracketFinish({ ...base, sport: "carrom" })).toThrow(/CA-KO-1/);
  });
  it("GN-KO-1: a generic draw in a bracket is refused LEVEL_RESULT_IN_BRACKET", () => {
    expect(expectBracketFinish({ ...base, sport: "generic" })).toEqual({ status: "scheduled", advances: null, refused: [{ index: -1, code: "LEVEL_RESULT_IN_BRACKET" }] });
  });
  it("CK-KO-1: a cricket knockout no-result is held and settled by the higher group finisher", () => {
    expect(expectBracketFinish({ ...base, sport: "cricket", play: { kind: "level", as: "no_result" }, actions: [{ kind: "settle", winner: "home", method: "higher_seed", by: "organiser" }] }).advances).toEqual({ winner: "home", loser: null, method: "settled_higher_seed" });
  });
  it("finalize of a level result is refused until it is settled", () => {
    expect(expectBracketFinish({ ...base, sport: "football", actions: [{ kind: "finalize" }] }).refused).toEqual([{ index: 0, code: "LEVEL_RESULT_IN_BRACKET" }]);
  });
});

// ── Scope: which stage kinds and sports the family answers, read from the rules directory ────────────────────────

const ROWS = readRuleRows();
const KINDS: readonly string[] = StageKind.options;
const BRACKET_KINDS_FROM_ROWS = bracketKindsFromRows(ROWS, KINDS);
const DRAW_KINDS_FROM_ROWS = drawKindsFromXDR1(ROWS, KINDS);

/** X-BR-1's level kinds, read from its sentence: "`draw`, `tie` and `no_result` are never a decided result". */
const LEVEL_KINDS_FROM_ROWS = levelKindsFromXBR1(ROWS) as LevelKind[];
const HELD_BY_X_BR_2: BracketExpect = { status: "needs_decision", advances: null, refused: [] }; // "held as needs_decision: not decided, nobody seated"
type LevelAnswer = BracketExpect | "ruled-out";
/** What a level PLAY result in a bracket becomes, per a sport's own KO row and per X-BR-1 level kind — the oracle's
 *  reading of each row's sentence. A row answers only the level kinds it names; `null`: the row does not speak to a
 *  level play result at all. A level kind no row of the sport names answers by X-BR-2 (spec §5.4.3 / ruling 79: "every
 *  other level result in a bracket is accepted and held"). Every `-KO-` row in the rules directory must be classified
 *  here (a new one reds the sweep below). */
const LEVEL_PLAY_BY_KO_ROW: Readonly<Record<string, Readonly<Partial<Record<LevelKind, LevelAnswer>>> | null>> = {
  // "a drawn chess game goes to a tie-break" + ruling C12 (in_play). A chess double forfeit is no level result at all
  // since W2b: BG-DW-1 folds it to the double walkover (play `double_walkover`, below "W2b"), retiring T15-R1's hold.
  "BG-KO-1": { draw: { status: "in_play", advances: null, refused: [] } },
  "BG-KO-2": null, // the armageddon winner — about the tie-break, not the play
  // W2c BG-KO-3: "the tie-break sequence is the organiser's ordered list; an empty list sends a drawn game to the
  // organiser". One answer per row, and two rows answering chess `draw` is a contradiction the sweep refuses, so BG-KO-1
  // keeps the DEFAULT stage's answer (rungs preset: in_play, awaiting its tie-break). The EMPTY-list case (held,
  // needs_decision, ruling 79) is owned by W2c Task 8, which proves BG-KO-3 and gives the oracle a stage-rules input.
  "BG-KO-3": null,
  // W2c IH-KO-1: "a knockout stage starts with overtime and a shootout" is what a NEW stage is given, not what a recorded
  // level result becomes. With the preset on a level regulation score plays on and there is no level result to record;
  // with every decider off X-SR-6 holds it for the organiser, which is X-BR-2's answer the oracle already gives. A
  // BracketCase carries no stage rules, and tools/matrix's reference-bracket.test.ts models ice hockey as held, so the
  // row answers no kind. Tasks 6 and 12 own the preset's proof.
  "IH-KO-1": null,
  // "always plays the ICF extra board": a level board SCORE never stands. A no_result is no score: X-BR-2 holds it.
  "CA-KO-1": { draw: "ruled-out", tie: "ruled-out" },
  // "refuses a draw" (ruling 79: "refusal remains only for a generic draw"); a tie or a no_result is held by X-BR-2.
  "GN-KO-1": { draw: { status: "scheduled", advances: null, refused: [{ index: -1, code: "LEVEL_RESULT_IN_BRACKET" }] } },
  // "a cricket knockout tie with no super over, or a no-result, is held and closed by settle"
  "CK-KO-1": { tie: HELD_BY_X_BR_2, no_result: HELD_BY_X_BR_2 },
};
const KO_ROW = /^[A-Z]+-KO-\d+$/;
/** RB7-D31 (rulebook-W7-americano-mexicano-ladder.md, OWNER 320), typed from the row: "a level result, in a sport that allows one (chess, football,
 *  hockey, icehockey, cricket, generic), is recorded as a draw. The defender holds and nobody moves" — over, nobody advances, nothing refused. The
 *  row is later than X-BR-2 and the KO rows, and it is the ladder's own, so on a ladder it answers in their place. Chess's registry key is boardgame. */
const LADDER_LEVEL_SPORTS = ["boardgame", "football", "hockey", "icehockey", "cricket", "generic"];
const LADDER_DRAW: BracketExpect = { status: "decided", advances: null, refused: [] };
/** The level kind BG-KO-1 sends to a tie-break: "a drawn chess game" (the table above answers it in_play). */
const DRAWN: LevelKind = "draw";

/** Which row answers a level play result of kind `as` for `sport` — the sport's KO row that names `as`, else X-BR-2 —
 *  and how many of the sport's rows name it (more than one is a contradiction the sweep refuses). */
function levelAnswer(sport: string, as: LevelKind): { id: string; want: LevelAnswer; naming: number } {
  const own = ROWS.filter((r) => r.file === sport && KO_ROW.test(r.id) && LEVEL_PLAY_BY_KO_ROW[r.id]?.[as] !== undefined);
  const want = own[0] === undefined ? undefined : LEVEL_PLAY_BY_KO_ROW[own[0].id]?.[as];
  return own[0] === undefined || want === undefined ? { id: "X-BR-2", want: HELD_BY_X_BR_2, naming: own.length } : { id: own[0].id, want, naming: own.length };
}
const heldByRows = (sport: string, as: LevelKind): boolean => {
  const { want } = levelAnswer(sport, as);
  return typeof want === "object" && want.status === "needs_decision";
};

/** The double-elimination rows the family answers after W6 app PR B Task 1 (design §6.4; the brief's list): the structure and drop
 *  rows X-DE-2..X-DE-6, the dead-seat table's X-DE-7 and X-DE-8, the reset and forfeit rows X-DE-10..X-DE-15, the ranks X-FR-6..X-FR-9
 *  and the two champion rows X-CH-9 and X-CH-10. (X-DE-1 and X-DW-2 were cited before W6.) */
const W6_ROWS = ["X-DE-2", "X-DE-3", "X-DE-4", "X-DE-5", "X-DE-6", "X-DE-7", "X-DE-8", "X-DE-10", "X-DE-11", "X-DE-12", "X-DE-13", "X-DE-14", "X-DE-15", "X-FR-6", "X-FR-7", "X-FR-8", "X-FR-9", "X-CH-9", "X-CH-10"];
/** The two installed X-DE rows that are the APP's, not an oracle's: the builder's reset setting (X-DE-9) and the named refusal of a field under 2 (X-DE-16). */
const W6_NOT_THIS_FAMILY = ["X-DE-9", "X-DE-16"];

/** The rows this family owes an answer: every bracket, settle and draw row (X-BR, X-ST, X-DR) and every sport's KO
 *  row. Any other row — a later wave's — is not this family's. */
const OWED_ROW = /^X-(BR|ST|DR)-\d+$|^[A-Z]+-KO-\d+$/;
const owedRows = (rows: readonly { id: string }[]): string[] => rows.map((r) => r.id).filter((id) => OWED_ROW.test(id)).sort();
/** The sport whose own row sends a drawn bracket game to a tie-break (BG-KO-1's rules file). */
const CHESS = rowById(ROWS, "BG-KO-1").file;

describe("bracket-finish scope, read from the rules directory (X-BR-1, X-DR-1, the per-sport KO rows)", () => {
  it("X-BR-1 + X-DR-1: the family's stage kinds are exactly the engine's declared kinds minus X-DR-1's draw kinds", () => {
    // Both sides of the split are non-empty, or the comparison below proves nothing.
    expect(DRAW_KINDS_FROM_ROWS.length).toBeGreaterThan(0);
    expect(BRACKET_KINDS_FROM_ROWS.length).toBeGreaterThan(0);
    expect(BRACKET_KINDS_FROM_ROWS.length + DRAW_KINDS_FROM_ROWS.length).toBe(KINDS.length);
    expect(new Set(bracketFinish.stageKinds).size).toBe(bracketFinish.stageKinds.length); // no kind listed twice
    expect([...bracketFinish.stageKinds].sort()).toEqual([...BRACKET_KINDS_FROM_ROWS].sort());
    expect(bracketFinish.sports).toBe("any");
  });

  it("Step 4 cross-check (R8's one meeting point): the engine's core BRACKET_KINDS equals the family's stage kinds AND the rule rows' bracket kinds — a disagreement is a FINDING, never a fix to either side", () => {
    const engine: string[] = [...BRACKET_KINDS];
    // empty case: an empty export would make the set-equalities below compare nothing
    expect(engine.length).toBeGreaterThan(0);
    // full case: not every declared kind — X-DR-1's draw kinds stay out
    expect(engine.length).toBeLessThan(KINDS.length);
    expect(new Set(engine).size, "BRACKET_KINDS lists a kind twice").toBe(engine.length);
    let declared = 0;
    for (const k of engine) {
      expect(KINDS, `${k} is not a declared StageKind`).toContain(k);
      declared++;
    }
    expect(declared).toBe(engine.length);
    expect([...engine].sort(), "engine BRACKET_KINDS vs the family's stageKinds").toEqual([...bracketFinish.stageKinds].sort());
    expect([...engine].sort(), "engine BRACKET_KINDS vs the rule rows (declared kinds minus X-DR-1's)").toEqual([...BRACKET_KINDS_FROM_ROWS].sort());
  });

  it("X-DR-1: a draw kind is outside the family — every draw kind × every registered sport is RuledOut, naming the kind", () => {
    let judged = 0;
    const sports = forEachSport(({ key }) => {
      for (const stageKind of DRAW_KINDS_FROM_ROWS) {
        const c = { ...base, stageKind: stageKind as BracketCase["stageKind"], sport: key };
        expect(() => expectBracketFinish(c), `${stageKind} × ${key}`).toThrow(RuledOut);
        expect(() => expectBracketFinish(c), `${stageKind} × ${key}`).toThrow(`${stageKind} is not a bracket kind`);
        judged++;
      }
    });
    expect(sports).toBeGreaterThan(0);
    expect(judged).toBeGreaterThan(0);
    expect(judged).toBe(sports * DRAW_KINDS_FROM_ROWS.length);
  });

  it("X-BR-1: every bracket kind answers alike (no bracket row names a kind) — every bracket kind × every sport × a case per decided path", () => {
    const cases: readonly Omit<BracketCase, "stageKind" | "sport">[] = [
      { play: { kind: "none" }, actions: [], hasLoserLine: false },
      { play: { kind: "win", winner: "away" }, actions: [{ kind: "finalize" }], hasLoserLine: true },
      { play: { kind: "none" }, actions: [{ kind: "abandon" }, { kind: "settle", winner: "away", method: "higher_seed", by: "organiser" }], hasLoserLine: true },
      { play: { kind: "win", winner: "home" }, actions: [{ kind: "settle", winner: "away", method: "lot", by: "scorer" }], hasLoserLine: false },
    ];
    let judged = 0;
    const sports = forEachSport(({ key }) => {
      for (const c of cases) {
        const knockout = expectBracketFinish({ ...c, stageKind: "knockout", sport: key });
        for (const stageKind of bracketFinish.stageKinds) {
          expect(expectBracketFinish({ ...c, stageKind, sport: key }), `${stageKind} × ${key}`).toEqual(knockout);
          judged++;
        }
      }
    });
    expect(sports).toBeGreaterThan(0);
    expect(judged).toBeGreaterThan(0);
    expect(judged).toBe(sports * cases.length * bracketFinish.stageKinds.length);
  });

  it("the sports the family special-cases are exactly the rules files holding a KO row, and each is a registered sport", () => {
    const koFiles = [...new Set(ROWS.filter((r) => KO_ROW.test(r.id)).map((r) => r.file))].sort();
    expect(koFiles.length).toBeGreaterThan(0);
    expect(Object.keys(RULED_SPORTS).sort()).toEqual(koFiles);
    const registered: string[] = [];
    const sports = forEachSport(({ key }) => { registered.push(key); });
    expect(sports).toBeGreaterThan(0);
    // every non-cross-sport rules file is a sport the registry knows: a renamed key would otherwise drop its rows silently
    const sportFiles = [...new Set(ROWS.map((r) => r.file))].filter((f) => f !== "cross-sport");
    expect(sportFiles.length).toBeGreaterThan(0);
    for (const f of sportFiles) expect(registered, f).toContain(f);
    // and the family cites, per sport, exactly the KO rows its file holds
    for (const [sport, ids] of Object.entries(RULED_SPORTS)) {
      expect([...ids].sort(), sport).toEqual(ROWS.filter((r) => r.file === sport && KO_ROW.test(r.id)).map((r) => r.id).sort());
    }
  });

  it("the rows the family cites are rules-directory rows (or Appendix A rows Task 14 has yet to write there), every one signed, and every X-BR, X-ST, X-DR and KO row is cited (none stale, none unanswered; a later wave's other row is not this family's)", () => {
    expect(ROWS.length).toBeGreaterThan(0);
    const withAppendix = readRowsWithAppendixA();
    const ids = withAppendix.map((r) => r.id);
    expect(new Set(bracketFinish.rows).size).toBe(bracketFinish.rows.length); // no row cited twice
    for (const id of bracketFinish.rows) expect(ids, `${id} is cited but is no rules row (stale)`).toContain(id);
    for (const id of bracketFinish.rows) expect(rowById(withAppendix, id).status, id).toMatch(/^signed \d+ \d{4}-\d{2}-\d{2}$/);
    const owed = owedRows(ROWS);
    expect(owed.length).toBeGreaterThan(0);
    for (const id of owed) expect(bracketFinish.rows, `${id} is owed but not cited (unanswered)`).toContain(id);
    // W6 (Task 1): the double-elimination rows the family answers (design §6.4), and no installed X-DE or X-FR row is silently left out
    for (const id of W6_ROWS) expect(bracketFinish.rows, `${id} is a W6 row the family answers but does not cite`).toContain(id);
    const installedW6 = ROWS.map((r) => r.id).filter((id) => /^X-DE-\d+$/.test(id) || /^X-FR-(6|7|8|9|\d{2,})$/.test(id) || /^X-CH-(9|\d{2,})$/.test(id));
    expect(installedW6.length).toBeGreaterThan(0);
    for (const id of installedW6) expect([...W6_ROWS, "X-DE-1", ...W6_NOT_THIS_FAMILY], `${id} is an installed double-elimination row nobody has classified (cited, or the app's)`).toContain(id);
    // the filter's own witness: a later wave's unrelated row is not owed; a new KO or bracket row is
    const row = (id: string) => ({ id });
    expect(owedRows([...ROWS, row("TN-SC-9")])).toEqual(owed);
    expect(owedRows([...ROWS, row("ZZ-KO-9"), row("X-BR-9")])).toEqual([...owed, "X-BR-9", "ZZ-KO-9"].sort());
  });
});

describe("bracket-finish, swept over the registry (X-BR-2 and each sport's own KO row)", () => {
  it("X-BR-1 level kinds: the family's level kinds are exactly X-BR-1's (draw, tie, no_result as the row names them)", () => {
    expect(LEVEL_KINDS_FROM_ROWS.length).toBeGreaterThan(0);
    expect(new Set(LEVEL_KINDS).size).toBe(LEVEL_KINDS.length);
    expect([...LEVEL_KINDS].sort()).toEqual([...LEVEL_KINDS_FROM_ROWS].sort());
  });

  it("X-BR-2 / BG-KO-1 / CA-KO-1 / GN-KO-1 / CK-KO-1 / RB7-D31: every X-BR-1 level kind, in every bracket kind, for every registered sport, answers by the sport's KO row that names that kind, or else X-BR-2 — and on a ladder is a recorded draw", () => {
    // every KO row in the directory is classified, and every classification names a real row
    const koRows = ROWS.filter((r) => KO_ROW.test(r.id)).map((r) => r.id).sort();
    expect(koRows.length).toBeGreaterThan(0);
    expect(Object.keys(LEVEL_PLAY_BY_KO_ROW).sort()).toEqual(koRows);
    const reached = new Map<string, number>();
    const perKind = new Map<string, number>();
    const ladder = { drawn: 0, ruledOut: 0 };
    let judged = 0;
    const sports = forEachSport(({ key }) => {
      for (const as of LEVEL_KINDS_FROM_ROWS) {
        const { id, want, naming } = levelAnswer(key, as);
        expect(naming, `${key} ${as}: two of its rows answer it`).toBeLessThanOrEqual(1);
        for (const stageKind of bracketFinish.stageKinds) {
          const c: BracketCase = { stageKind, sport: key, play: { kind: "level", as }, actions: [], hasLoserLine: true };
          if (stageKind === "ladder" && LADDER_LEVEL_SPORTS.includes(key)) {
            expect(expectBracketFinish(c), `${key} ${as} ${stageKind}`).toEqual(LADDER_DRAW);
            ladder.drawn++;
          } else if (stageKind === "ladder") {
            expect(() => expectBracketFinish(c), `${key} ${as} ${stageKind}`).toThrow(/RB7-D31/); // a sport outside the row's list records no level result
            ladder.ruledOut++;
          } else if (want === "ruled-out") expect(() => expectBracketFinish(c), `${key} ${as} ${stageKind}`).toThrow(new RegExp(id));
          else expect(expectBracketFinish(c), `${key} ${as} ${stageKind}`).toEqual(want);
          judged++;
          perKind.set(as, (perKind.get(as) ?? 0) + 1);
        }
        reached.set(`${id} ${as}`, (reached.get(`${id} ${as}`) ?? 0) + 1);
      }
    });
    expect(sports).toBeGreaterThan(0);
    expect(judged).toBeGreaterThan(0);
    expect(judged).toBe(sports * LEVEL_KINDS_FROM_ROWS.length * bracketFinish.stageKinds.length);
    expect(judged).toBe(165); // 11 sports × 3 level kinds × 5 bracket kinds, the ladder among them
    expect(ladder).toEqual({ drawn: 18, ruledOut: 15 }); // RB7-D31: its 6 sports × 3 level kinds, and the other 5 sports × 3
    for (const as of LEVEL_KINDS_FROM_ROWS) expect(perKind.get(as) ?? 0, as).toBe(sports * bracketFinish.stageKinds.length);
    // every (row, level kind) answer was reached by a registered sport, and so was X-BR-2 for every level kind (no row,
    // and no level kind of a row, is dead text)
    const answers = Object.entries(LEVEL_PLAY_BY_KO_ROW).flatMap(([id, byKind]) => Object.keys(byKind ?? {}).map((as) => `${id} ${as}`));
    expect(answers.length).toBeGreaterThan(0);
    for (const k of [...answers, ...LEVEL_KINDS_FROM_ROWS.map((as) => `X-BR-2 ${as}`)]) expect(reached.get(k) ?? 0, k).toBeGreaterThan(0);
  });

  it("X-ST-1 + controller ruling P2-4: settle after a held level result seats the winner and the loser, EVERY method, for every sport and level kind the rows hold (cricket's tie and no-result included)", () => {
    // Which (sport, level kind) pairs are HELD comes from the rows (the sport's own KO row naming the kind, else
    // X-BR-2), not from the family.
    const cricket = rowById(ROWS, "CK-KO-1").file;
    expect(heldByRows(cricket, "tie")).toBe(true); // CK-KO-1: "a … tie …, or a no-result, is held and closed by settle"
    expect(heldByRows(cricket, "no_result")).toBe(true);
    const METHODS_ = ["lot", "higher_seed", "organiser"] as const;
    let pairs = 0;
    let judged = 0;
    const sports = forEachSport(({ key }) => {
      for (const as of LEVEL_KINDS_FROM_ROWS) {
        if (!heldByRows(key, as)) continue;
        pairs++;
        for (const method of METHODS_) {
          for (const winner of ["home", "away"] as const) {
            const e = expectBracketFinish({ ...base, sport: key, play: { kind: "level", as }, hasLoserLine: true, actions: [{ kind: "settle", winner, method, by: "organiser" }] });
            expect(e, `${key} ${as} ${method} ${winner}`).toEqual({ status: "decided", advances: { winner, loser: winner === "home" ? "away" : "home", method: `settled_${method}` }, refused: [] });
            judged++;
          }
        }
      }
    });
    expect(sports).toBeGreaterThan(0);
    expect(pairs).toBeGreaterThan(0);
    expect(judged).toBeGreaterThan(0);
    expect(judged).toBe(pairs * METHODS_.length * 2);
  });

  it("GN-KO-1 refuses only a DRAW (ruling 79): a generic tie or no_result is held, and the organiser's settle closes it", () => {
    for (const as of ["tie", "no_result"] as const) {
      // single-sport: GN-KO-1 is generic's row
      expect(expectBracketFinish({ ...base, sport: "generic", play: { kind: "level", as } }), as).toEqual(HELD_BY_X_BR_2);
      expect(expectBracketFinish({ ...base, sport: "generic", play: { kind: "level", as }, actions: [{ kind: "settle", winner: "away", method: "lot", by: "organiser" }] }).advances, as).toEqual({ winner: "away", loser: null, method: "settled_lot" });
    }
  });

  it("CA-KO-1: a carrom draw or tie is no bracket result (the extra board decides it); a carrom no_result is no score, so X-BR-2 holds it", () => {
    // single-sport: CA-KO-1 is carrom's row
    for (const as of ["draw", "tie"] as const) expect(() => expectBracketFinish({ ...base, sport: "carrom", play: { kind: "level", as } }), as).toThrow(RULED_OUT["carrom-level"]);
    expect(expectBracketFinish({ ...base, sport: "carrom", play: { kind: "level", as: "no_result" } })).toEqual(HELD_BY_X_BR_2);
  });
});

describe("bracket-finish on a ladder: a level match is a draw, never held (RB7-D31, owner ruling 320)", () => {
  const settle = (method: "lot" | "higher_seed" | "organiser"): Action => ({ kind: "settle", winner: "away", method, by: "organiser" });

  it("RB7-D31: what comes after the draw — it can be finalized, and a settle, a tie-break and a forfeit are refused as on any match that is over (RB7-D24: a leaver's played results stand), for each of the row's sports and each level kind", () => {
    let judged = 0;
    const reached: string[] = [];
    forEachSport(({ key }) => {
      if (!LADDER_LEVEL_SPORTS.includes(key)) return;
      reached.push(key);
      for (const as of LEVEL_KINDS_FROM_ROWS) {
        for (const hasLoserLine of [false, true]) {
          const at = `${key} ${as} ${hasLoserLine}`;
          const after = (...actions: Action[]): BracketExpect => expectBracketFinish({ stageKind: "ladder", sport: key, play: { kind: "level", as }, actions, hasLoserLine });
          expect(after(), at).toEqual({ status: "decided", advances: null, refused: [] });
          expect(after({ kind: "finalize" }), at).toEqual({ status: "finalized", advances: null, refused: [] });
          for (const method of ["lot", "higher_seed", "organiser"] as const) {
            expect(after(settle(method)), `${at} ${method}`).toEqual({ status: "decided", advances: null, refused: [{ index: 0, code: "SETTLE_NOT_APPLICABLE" }] });
          }
          // X-WD-1 walks a HELD match over; this one is not held, so the withdrawal leaves the draw as it was played
          const withdrew: Action = { kind: "forfeit", offender: "home", reason: "withdrew", by: "cascade" };
          expect(after(withdrew), at).toEqual({ status: "decided", advances: null, refused: [{ index: 0, code: "ALREADY_DECIDED" }] });
          expect(after(withdrew, { kind: "finalize" }), at).toEqual({ status: "finalized", advances: null, refused: [{ index: 0, code: "ALREADY_DECIDED" }] });
          // an abandon of a decided match, and a void with nothing to undo, stay the kernel's (P2-2, P2-8)
          expect(() => after({ kind: "abandon" }), at).toThrow(OUT_OF_SCOPE["abandon-decided"]);
          expect(() => after({ kind: "void-last" }), at).toThrow(OUT_OF_SCOPE["void-nothing"]);
          judged++;
        }
      }
    });
    expect(reached.sort()).toEqual([...LADDER_LEVEL_SPORTS].sort()); // every sport the row names is a registered one
    expect(judged).toBe(36); // 6 sports × 3 level kinds × with and without a loser line
    // single-sport: BG-KO-1 is chess's row. A drawn ladder game has no tie-break to wait for; the same game in a knockout has.
    const game: BracketCase = { ...base, sport: CHESS, actions: [{ kind: "tiebreak", rung: "rapid", winner: "home" }] };
    expect(expectBracketFinish({ ...game, stageKind: "ladder" })).toEqual({ status: "decided", advances: null, refused: [{ index: 0, code: "TIEBREAK_NOT_APPLICABLE" }] });
    expect(expectBracketFinish(game)).toEqual({ status: "decided", advances: { winner: "home", loser: null, method: "tiebreak_rapid" }, refused: [] });
  });

  it("RB7-D31 speaks of a level result only: a ladder match nobody has played is scheduled, one abandoned with no result is still the organiser's to settle (X-ST-1), and a win is a win — for every sport", () => {
    let judged = 0;
    const sports = forEachSport(({ key }) => {
      const on = (play: PlayResult, ...actions: Action[]): BracketExpect => expectBracketFinish({ stageKind: "ladder", sport: key, play, actions, hasLoserLine: false });
      expect(on({ kind: "none" }), key).toEqual({ status: "scheduled", advances: null, refused: [] });
      expect(on({ kind: "none" }, { kind: "abandon" }), key).toEqual({ status: "abandoned", advances: null, refused: [] });
      expect(on({ kind: "none" }, { kind: "abandon" }, settle("organiser")), key).toEqual({ status: "decided", advances: { winner: "away", loser: null, method: "settled_organiser" }, refused: [] });
      expect(on({ kind: "win", winner: "home" }), key).toEqual({ status: "decided", advances: { winner: "home", loser: null, method: "play" }, refused: [] });
      judged++;
    });
    expect(sports).toBe(11);
    expect(judged).toBe(11);
  });
});

describe("bracket-finish transitions (TEST-STRATEGY rule 1: second call, empty input, after a void, another sport)", () => {
  const football = (actions: readonly Action[], play: PlayResult = DRAW, hasLoserLine = false): BracketExpect =>
    // single-sport: football has no KO row of its own, so it reads X-BR-2/X-ST-1 alone; the registry sweeps above cover every sport
    expectBracketFinish({ ...base, sport: "football", play, actions, hasLoserLine });
  const settle = (winner: "home" | "away", method: "lot" | "higher_seed" | "organiser" = "lot"): Action => ({ kind: "settle", winner, method, by: "organiser" });

  it("X-ST-1: a void of the settle restores needs_decision, and a second settle after it is accepted (a different winner)", () => {
    expect(football([settle("home"), { kind: "void-last" }])).toEqual({ status: "needs_decision", advances: null, refused: [] });
    expect(football([settle("home"), { kind: "void-last" }, settle("away", "organiser")], DRAW, true)).toEqual({ status: "decided", advances: { winner: "away", loser: "home", method: "settled_organiser" }, refused: [] });
  });

  it("X-ST-1 / spec §5.1: each settle method records its own method string", () => {
    for (const method of ["lot", "higher_seed", "organiser"] as const) {
      expect(football([settle("away", method)]).advances, method).toEqual({ winner: "away", loser: null, method: `settled_${method}` });
    }
  });

  it("X-ST-1: settle is refused where nothing is level, abandoned or awaiting a tie-break — nothing played, or a generic draw refused (GN-KO-1)", () => {
    expect(football([settle("home")], { kind: "none" })).toEqual({ status: "scheduled", advances: null, refused: [{ index: 0, code: "SETTLE_NOT_APPLICABLE" }] });
    // single-sport: GN-KO-1 is generic's row
    expect(expectBracketFinish({ ...base, sport: "generic", actions: [settle("home")] }).refused).toEqual([{ index: -1, code: "LEVEL_RESULT_IN_BRACKET" }, { index: 0, code: "SETTLE_NOT_APPLICABLE" }]);
    // …and the refused draw left nothing behind: an abandon, then a settle, closes it
    // single-sport: GN-KO-1 is generic's row
    expect(expectBracketFinish({ ...base, sport: "generic", hasLoserLine: true, actions: [{ kind: "abandon" }, settle("home")] })).toEqual({ status: "decided", advances: { winner: "home", loser: "away", method: "settled_lot" }, refused: [{ index: -1, code: "LEVEL_RESULT_IN_BRACKET" }] });
  });

  it("spec §5.4.2: an abandon outranks a held level result (abandoned), and a settle outranks the abandon (decided); a void of the abandon restores needs_decision", () => {
    expect(football([{ kind: "abandon" }])).toEqual({ status: "abandoned", advances: null, refused: [] });
    expect(football([{ kind: "abandon" }, settle("away")], DRAW, true)).toEqual({ status: "decided", advances: { winner: "away", loser: "home", method: "settled_lot" }, refused: [] });
    expect(football([{ kind: "abandon" }, { kind: "void-last" }])).toEqual({ status: "needs_decision", advances: null, refused: [] });
  });

  it("X-ST-1: an abandon before any result, then settle, seats both sides; with no loser line only the winner", () => {
    for (const hasLoserLine of [true, false]) {
      expect(football([{ kind: "abandon" }, settle("away", "higher_seed")], { kind: "none" }, hasLoserLine).advances, String(hasLoserLine)).toEqual({ winner: "away", loser: hasLoserLine ? "home" : null, method: "settled_higher_seed" });
    }
  });

  it("X-BR-1: a win from play is decided and seats both sides on a loser line — the loser is the OTHER side", () => {
    for (const winner of ["home", "away"] as const) {
      expect(football([], { kind: "win", winner }, true), winner).toEqual({ status: "decided", advances: { winner, loser: winner === "home" ? "away" : "home", method: "play" }, refused: [] });
      expect(football([], { kind: "win", winner }, false).advances, winner).toEqual({ winner, loser: null, method: "play" });
    }
  });

  it("spec §5.4.3: finalize of a decided fixture is finalized and keeps who advances; of a held level result it is refused, abandoned or not", () => {
    expect(football([{ kind: "finalize" }], { kind: "win", winner: "away" })).toEqual({ status: "finalized", advances: { winner: "away", loser: null, method: "play" }, refused: [] });
    expect(football([settle("home"), { kind: "finalize" }])).toEqual({ status: "finalized", advances: { winner: "home", loser: null, method: "settled_lot" }, refused: [] });
    expect(football([{ kind: "abandon" }, { kind: "finalize" }])).toEqual({ status: "abandoned", advances: null, refused: [{ index: 1, code: "LEVEL_RESULT_IN_BRACKET" }] });
    // a refused finalize leaves it settleable
    expect(football([{ kind: "finalize" }, settle("away")]).status).toBe("decided");
  });

  it("spec §5.4.3 as amended (controller ruling P2-7): finalize is refused LEVEL_RESULT_IN_BRACKET whenever settle applies — an abandon with no outcome, a chess game awaiting its tie-break, abandoned or not — and accepted once settled", () => {
    expect(football([{ kind: "abandon" }, { kind: "finalize" }], { kind: "none" })).toEqual({ status: "abandoned", advances: null, refused: [{ index: 1, code: "LEVEL_RESULT_IN_BRACKET" }] });
    // single-sport: BG-KO-1 is chess's row (boardgame)
    expect(expectBracketFinish({ ...base, actions: [{ kind: "finalize" }] })).toEqual({ status: "in_play", advances: null, refused: [{ index: 0, code: "LEVEL_RESULT_IN_BRACKET" }] });
    expect(expectBracketFinish({ ...base, actions: [{ kind: "abandon" }, { kind: "finalize" }] })).toEqual({ status: "abandoned", advances: null, refused: [{ index: 1, code: "LEVEL_RESULT_IN_BRACKET" }] });
    // single-sport: GN-KO-1 is generic's row — the refused draw wrote nothing, so only the abandon makes settle apply
    expect(expectBracketFinish({ ...base, sport: "generic", actions: [{ kind: "abandon" }, { kind: "finalize" }] }).refused).toEqual([{ index: -1, code: "LEVEL_RESULT_IN_BRACKET" }, { index: 1, code: "LEVEL_RESULT_IN_BRACKET" }]);
    // the positive pair: settled first, the same finalize is accepted
    expect(football([{ kind: "abandon" }, settle("away"), { kind: "finalize" }], { kind: "none" })).toEqual({ status: "finalized", advances: { winner: "away", loser: null, method: "settled_lot" }, refused: [] });
    expect(expectBracketFinish({ ...base, actions: [{ kind: "tiebreak", rung: "blitz", winner: "away" }, { kind: "finalize" }] })).toEqual({ status: "finalized", advances: { winner: "away", loser: null, method: "tiebreak_blitz" }, refused: [] });
  });

  it("BG-KO-1 + controller ruling P2-5: while a chess tie-break is pending, EVERY settle method is accepted (lots is not the only one)", () => {
    for (const method of ["lot", "higher_seed", "organiser"] as const) {
      // single-sport: BG-KO-1 is chess's row (boardgame)
      expect(expectBracketFinish({ ...base, hasLoserLine: true, actions: [{ kind: "settle", winner: "away", method, by: "organiser" }] }), method).toEqual({ status: "decided", advances: { winner: "away", loser: "home", method: `settled_${method}` }, refused: [] });
    }
  });

  it("BG-KO-1 + controller ruling P2-6: a tie-break after a settle or after an abandon is refused TIEBREAK_NOT_APPLICABLE, and changes nothing", () => {
    const tb: Action = { kind: "tiebreak", rung: "armageddon", winner: "home" };
    // single-sport: BG-KO-1 is chess's row (boardgame)
    expect(expectBracketFinish({ ...base, actions: [{ kind: "abandon" }, tb] })).toEqual({ status: "abandoned", advances: null, refused: [{ index: 1, code: "TIEBREAK_NOT_APPLICABLE" }] });
    expect(expectBracketFinish({ ...base, actions: [{ kind: "settle", winner: "away", method: "lot", by: "organiser" }, tb] })).toEqual({ status: "decided", advances: { winner: "away", loser: null, method: "settled_lot" }, refused: [{ index: 1, code: "TIEBREAK_NOT_APPLICABLE" }] });
    // a void of the abandon reopens the phase: the same tie-break is then accepted
    expect(expectBracketFinish({ ...base, actions: [{ kind: "abandon" }, { kind: "void-last" }, tb] }).advances).toEqual({ winner: "home", loser: null, method: "tiebreak_armageddon" });
  });

  it("BG-KO-1: a tie-break outside the tie-break phase is refused TIEBREAK_NOT_APPLICABLE — nothing played, a win from play, a second tie-break", () => {
    const tb: Action = { kind: "tiebreak", rung: "blitz", winner: "away" };
    // single-sport: BG-KO-1 is chess's row (boardgame)
    expect(expectBracketFinish({ ...base, play: { kind: "none" }, actions: [tb] })).toEqual({ status: "scheduled", advances: null, refused: [{ index: 0, code: "TIEBREAK_NOT_APPLICABLE" }] });
    expect(expectBracketFinish({ ...base, play: { kind: "win", winner: "home" }, actions: [tb] })).toEqual({ status: "decided", advances: { winner: "home", loser: null, method: "play" }, refused: [{ index: 0, code: "TIEBREAK_NOT_APPLICABLE" }] });
    expect(expectBracketFinish({ ...base, actions: [{ kind: "tiebreak", rung: "rapid", winner: "home" }, tb] })).toEqual({ status: "decided", advances: { winner: "home", loser: null, method: "tiebreak_rapid" }, refused: [{ index: 1, code: "TIEBREAK_NOT_APPLICABLE" }] });
  });

  it("BG-DW-1 (retires controller ruling T15-R1's hold): a chess double forfeit is a double walkover, not a drawn game — forfeited, nobody seated, a tie-break and a settle on it refused, finalize closes it", () => {
    // single-sport: BG-DW-1 is chess's row (boardgame); the W2b sweep below holds it in every bracket kind
    const dw: BracketCase = { ...base, play: { kind: "double_walkover" }, hasLoserLine: true };
    expect(expectBracketFinish(dw)).toEqual({ status: "forfeited", advances: null, refused: [] });
    let rungs = 0;
    for (const rung of ["rapid", "blitz", "armageddon"] as const) {
      expect(expectBracketFinish({ ...dw, actions: [{ kind: "tiebreak", rung, winner: "home" }] }), rung).toEqual({ status: "forfeited", advances: null, refused: [{ index: 0, code: "TIEBREAK_NOT_APPLICABLE" }] });
      // the positive pair: the same tie-break on a DRAWN game decides it
      expect(expectBracketFinish({ ...base, actions: [{ kind: "tiebreak", rung, winner: "home" }] }).advances, rung).toEqual({ winner: "home", loser: null, method: `tiebreak_${rung}` });
      rungs++;
    }
    expect(rungs).toBe(3);
    for (const method of ["lot", "higher_seed", "organiser"] as const) {
      expect(expectBracketFinish({ ...dw, actions: [{ kind: "settle", winner: "away", method, by: "organiser" }] }), method).toEqual({ status: "forfeited", advances: null, refused: [{ index: 0, code: "SETTLE_NOT_APPLICABLE" }] });
    }
    expect(expectBracketFinish({ ...dw, actions: [{ kind: "finalize" }] })).toEqual({ status: "finalized", advances: null, refused: [] });
    // a chess no_result from anywhere else is still a level result X-BR-2 holds (no row sends it elsewhere)
    expect(expectBracketFinish({ ...base, play: { kind: "level", as: "no_result" } })).toEqual({ status: "needs_decision", advances: null, refused: [] });
  });

  it("BG-KO-1: only a DRAWN chess game goes to a tie-break — a chess level result of every other X-BR-1 kind is held by X-BR-2 and its tie-break is refused TIEBREAK_NOT_APPLICABLE, every rung", () => {
    // single-sport: BG-KO-1 is chess's row ("a drawn chess game goes to a tie-break"); the other level kinds are X-BR-1's
    const others = LEVEL_KINDS_FROM_ROWS.filter((as) => as !== DRAWN);
    expect(others.length, "X-BR-1 names level kinds besides a draw").toBeGreaterThan(0);
    let checked = 0;
    for (const as of others) {
      // the row that answers a chess `as` is X-BR-2 (BG-KO-1 names only a draw), so the hold is read from the rows
      expect(levelAnswer(CHESS, as), as).toEqual({ id: "X-BR-2", want: HELD_BY_X_BR_2, naming: 0 });
      for (const rung of ["rapid", "blitz", "armageddon"] as const) {
        const tb: Action = { kind: "tiebreak", rung, winner: "home" };
        expect(expectBracketFinish({ ...base, sport: CHESS, play: { kind: "level", as }, actions: [tb] }), `${as} ${rung}`).toEqual({ ...HELD_BY_X_BR_2, refused: [{ index: 0, code: "TIEBREAK_NOT_APPLICABLE" }] });
        // the positive pair: the same tie-break on a DRAWN game decides it
        expect(expectBracketFinish({ ...base, sport: CHESS, actions: [tb] }).advances, `draw ${rung}`).toEqual({ winner: "home", loser: null, method: `tiebreak_${rung}` });
        checked++;
      }
    }
    expect(checked, `non-draw chess level kinds × rungs checked: ${checked}`).toBe(others.length * 3);
  });

  it("BG-KO-1: a void of the tie-break puts the game back in its tie-break phase — then the organiser's lot, or a new tie-break, decides it", () => {
    const tb: Action = { kind: "tiebreak", rung: "rapid", winner: "home" };
    // single-sport: BG-KO-1 is chess's row (boardgame)
    expect(expectBracketFinish({ ...base, actions: [tb, { kind: "void-last" }] })).toEqual({ status: "in_play", advances: null, refused: [] });
    expect(expectBracketFinish({ ...base, hasLoserLine: true, actions: [tb, { kind: "void-last" }, { kind: "settle", winner: "away", method: "lot", by: "organiser" }] }).advances).toEqual({ winner: "away", loser: "home", method: "settled_lot" });
    expect(expectBracketFinish({ ...base, actions: [tb, { kind: "void-last" }, { kind: "tiebreak", rung: "blitz", winner: "away" }] }).advances).toEqual({ winner: "away", loser: null, method: "tiebreak_blitz" });
  });

  it("BG-KO-1 + X-ST-1: an abandon during the tie-break phase is abandoned, and the abandon clause lets any method settle it", () => {
    // single-sport: BG-KO-1 is chess's row (boardgame)
    expect(expectBracketFinish({ ...base, actions: [{ kind: "abandon" }] })).toEqual({ status: "abandoned", advances: null, refused: [] });
    expect(expectBracketFinish({ ...base, actions: [{ kind: "abandon" }, { kind: "settle", winner: "home", method: "organiser", by: "organiser" }] }).advances).toEqual({ winner: "home", loser: null, method: "settled_organiser" });
  });

  it("CK-KO-1: lot also closes a held cricket knockout tie", () => {
    // single-sport: CK-KO-1 is cricket's row
    expect(expectBracketFinish({ ...base, sport: "cricket", play: { kind: "level", as: "tie" }, actions: [{ kind: "settle", winner: "away", method: "lot", by: "organiser" }] }).advances).toEqual({ winner: "away", loser: null, method: "settled_lot" });
  });

  it("X-ST-2: a refused settle writes nothing — it leaves no action for a void to undo, and the organiser's settle after it is accepted", () => {
    expect(football([{ kind: "settle", winner: "home", method: "lot", by: "scorer" }, settle("away")])).toEqual({ status: "decided", advances: { winner: "away", loser: null, method: "settled_lot" }, refused: [{ index: 0, code: "FORBIDDEN" }] });
    expect(() => football([{ kind: "settle", winner: "home", method: "lot", by: "device" }, { kind: "void-last" }])).toThrow(OUT_OF_SCOPE["void-nothing"]);
  });

  it("the family's expect(case) answers one case — what a consumer calls after requireFamily(kind, sport)", () => {
    expect(bracketFinish.expect({ ...base, sport: "football" })).toEqual(HELD_BY_X_BR_2);
    expect(bracketFinish.expect({ ...base, sport: "football", play: { kind: "win", winner: "away" }, hasLoserLine: true }).advances).toEqual({ winner: "away", loser: "home", method: "play" });
  });

  it("a second call answers the same, and expectAll keeps the input order (reversed in, reversed out)", () => {
    const a: BracketCase = { ...base, sport: "football" };
    const b: BracketCase = { ...base, sport: "football", play: { kind: "win", winner: "away" } };
    expect(expectBracketFinish(a)).toEqual(expectBracketFinish(a));
    const ab = bracketFinish.expectAll([a, b]);
    expect(ab.map((e) => e.status)).toEqual(["needs_decision", "decided"]);
    expect(bracketFinish.expectAll([b, a])).toEqual([...ab].reverse());
  });
});

describe("bracket-finish never guesses: OutOfScope names kernel behaviour W2a does not change (controller rulings P2-1/2/3/7/8), RuledOut an input the rows exclude", () => {
  // One case per out-of-scope reason. A reason no case reaches is a dead branch; a case answering is a judgement the
  // controller ruled the family must not make.
  const SCOPE_CASES: Readonly<Record<keyof typeof OUT_OF_SCOPE, BracketCase>> = {
    "after-finalize": { ...base, sport: "football", play: { kind: "win", winner: "home" }, actions: [{ kind: "finalize" }, { kind: "void-last" }] },
    "abandon-decided": { ...base, sport: "football", play: { kind: "win", winner: "home" }, actions: [{ kind: "abandon" }] },
    "abandon-twice": { ...base, sport: "football", actions: [{ kind: "abandon" }, { kind: "abandon" }] },
    "finalize-unplayed": { ...base, sport: "football", play: { kind: "none" }, actions: [{ kind: "finalize" }] },
    "void-nothing": { ...base, sport: "football", actions: [{ kind: "void-last" }] },
    "vacant-title": { ...base, sport: "football", play: { kind: "none" }, hasNextMatch: false, deadSeats: ["home", "away"] },
  };

  it("every OutOfScope reason is reached by its case and names itself; none of them is judged", () => {
    const reasons = Object.keys(OUT_OF_SCOPE) as (keyof typeof OUT_OF_SCOPE)[];
    expect(reasons.length).toBeGreaterThan(0);
    expect(Object.keys(SCOPE_CASES).sort()).toEqual([...reasons].sort());
    let judged = 0;
    for (const r of reasons) {
      let thrown: unknown;
      try { expectBracketFinish(SCOPE_CASES[r]); } catch (e) { thrown = e; }
      expect(thrown, r).toBeInstanceOf(OutOfScope);
      expect((thrown as OutOfScope).reason, r).toBe(r);
      expect((thrown as Error).message, r).toContain(OUT_OF_SCOPE[r]);
      judged++;
    }
    expect(judged).toBe(reasons.length);
  });

  it("each OutOfScope reason cites what put it out of scope (the W2a controller rulings; finalize-unplayed: T15-R4; vacant-title: X-DW-3, W4)", () => {
    const CITES: Readonly<Record<keyof typeof OUT_OF_SCOPE, string>> = { "after-finalize": "controller ruling P2-1)", "abandon-decided": "controller ruling P2-2)", "abandon-twice": "controller ruling P2-3)", "finalize-unplayed": "controller ruling T15-R4)", "void-nothing": "controller ruling P2-8)", "vacant-title": "(X-DW-3: a vacant title is W4)" };
    let cited = 0;
    for (const [r, cite] of Object.entries(CITES) as [keyof typeof OUT_OF_SCOPE, string][]) {
      expect(OUT_OF_SCOPE[r], r).toContain(cite);
      cited++;
    }
    expect(cited).toBe(Object.keys(OUT_OF_SCOPE).length);
  });

  it("controller rulings P2-7 + T15-R4: finalize is out of scope ONLY with nothing to settle — a generic draw refused (GN-KO-1) leaves nothing either", () => {
    // single-sport: GN-KO-1 is generic's row
    expect(() => expectBracketFinish({ ...base, sport: "generic", actions: [{ kind: "finalize" }] })).toThrow(OUT_OF_SCOPE["finalize-unplayed"]);
    // the positive pair: an abandon makes settle apply, so the same finalize is REFUSED instead of out of scope
    expect(expectBracketFinish({ ...base, sport: "football", play: { kind: "none" }, actions: [{ kind: "abandon" }, { kind: "finalize" }] }).refused).toEqual([{ index: 1, code: "LEVEL_RESULT_IN_BRACKET" }]);
  });

  it("CA-KO-1 / BG-KO-1 / X-BR-1 / BG-DW-1 / X-WD-3: RuledOut names its row — a level carrom bracket match, a tie-break outside chess, a draw kind, a double walkover by play outside chess, a dead seat that played, a dead seat on a ladder, a level ladder match in a sport RB7-D31 does not name", () => {
    const reasons = Object.keys(RULED_OUT);
    expect(reasons.length).toBeGreaterThan(0);
    const cases: Readonly<Record<keyof typeof RULED_OUT, BracketCase>> = {
      "carrom-level": { ...base, sport: "carrom" },
      "tiebreak-not-chess": { ...base, sport: "football", actions: [{ kind: "tiebreak", rung: "rapid", winner: "home" }] },
      "not-bracket": { ...base, stageKind: "league" },
      "double-walkover-play-not-chess": { ...base, sport: "football", play: { kind: "double_walkover" } },
      "dead-seat-played": { ...base, sport: "football", play: { kind: "win", winner: "home" }, deadSeats: ["away"] },
      "ladder-dead-seat": { ...base, sport: "football", stageKind: "ladder", play: { kind: "none" }, deadSeats: ["away"] },
      "ladder-level-sport": { ...base, sport: "badminton", stageKind: "ladder" },
    };
    expect(Object.keys(cases).sort()).toEqual([...reasons].sort());
    for (const r of reasons as (keyof typeof RULED_OUT)[]) {
      let thrown: unknown;
      try { expectBracketFinish(cases[r]); } catch (e) { thrown = e; }
      expect(thrown, r).toBeInstanceOf(RuledOut);
      expect((thrown as RuledOut).reason, r).toBe(r);
      expect((thrown as Error).message, r).toContain(RULED_OUT[r]);
    }
    // a tie-break outside chess is refused whatever else the case holds — every non-chess sport, the input itself
    let judged = 0;
    const sports = forEachSport(({ key }) => {
      if (key === CHESS) return;
      expect(() => expectBracketFinish({ ...base, sport: key, play: { kind: "none" }, actions: [{ kind: "tiebreak", rung: "blitz", winner: "away" }] }), key).toThrow(RULED_OUT["tiebreak-not-chess"]);
      judged++;
    });
    expect(sports).toBeGreaterThan(0);
    expect(judged).toBeGreaterThan(0);
  });
});

// ── Rule 10: every action sequence, invariants after every step ──────────────────────────────────────────────────
// Bounded-EXHAUSTIVE rather than fast-check, though packages/reference does declare it: every sequence up to DEPTH over
// ALPHABET is walked (a superset of what a random sampler draws at those lengths), and the first failure in walk order
// is already a shortest one, so there is no shrinking to buy.

/** Nothing played, a win either way, and every X-BR-1 level kind (read from the row). */
const PLAYS: readonly PlayResult[] = [{ kind: "none" }, { kind: "win", winner: "home" }, { kind: "win", winner: "away" }, ...LEVEL_KINDS_FROM_ROWS.map((as): PlayResult => ({ kind: "level", as }))];
const ALPHABET: readonly Action[] = [
  { kind: "abandon" },
  { kind: "settle", winner: "home", method: "lot", by: "organiser" },
  { kind: "settle", winner: "away", method: "higher_seed", by: "organiser" },
  { kind: "settle", winner: "away", method: "organiser", by: "organiser" },
  { kind: "settle", winner: "home", method: "lot", by: "scorer" },
  { kind: "settle", winner: "away", method: "organiser", by: "device" },
  { kind: "tiebreak", rung: "rapid", winner: "home" },
  { kind: "tiebreak", rung: "blitz", winner: "away" },
  { kind: "tiebreak", rung: "armageddon", winner: "away" },
  { kind: "void-last" },
  { kind: "finalize" },
];
const DEPTH = 4;
const SPORT_COUNT = forEachSport(() => undefined);
const NODES_PER_ROOT = Array.from({ length: DEPTH + 1 }, (_, k) => ALPHABET.length ** k).reduce((a, b) => a + b, 0);
const MAX_NODES = SPORT_COUNT * PLAYS.length * 2 * NODES_PER_ROOT;
const PER_NODE_MS = 0.02;
const SWEEP_BUDGET_MS = Math.max(5_000, MAX_NODES * PER_NODE_MS * 5);

/** Spec §7's refusal codes, plus the existing code the server returns to a scorer (X-ST-2). */
const CODES = ["LEVEL_RESULT_IN_BRACKET", "SETTLE_NOT_APPLICABLE", "TIEBREAK_NOT_APPLICABLE", "FORBIDDEN"] as const;
/** X-BR-1's sources of a win, as spec §5.1/§5.2 name their methods; "play" is the oracle's label for a win from play. */
const METHODS = new Set(["play", "tiebreak_rapid", "tiebreak_blitz", "tiebreak_armageddon", "settled_lot", "settled_higher_seed", "settled_organiser"]);
const STATUSES = ["scheduled", "in_play", "decided", "needs_decision", "abandoned", "finalized"] as const;

type Snap = Pick<BracketExpect, "status" | "advances">;
const snap = (e: BracketExpect): Snap => ({ status: e.status, advances: e.advances });
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

interface Tally { nodes: number; failures: number; first: string[]; statuses: Set<string>; codes: Set<string>; outOfScope: Set<string>; ruledOut: Set<string>; sticky: number; voids: number; noops: number; settles: number; tiebreaks: number; finalizes: number }

/** Settle applies (X-ST-1: a level outcome, an abandon with no outcome, a chess game awaiting its tie-break), read
 *  off the fixture's OBSERVABLE status by spec §5.4.2's order — never from the family's own predicate. */
const SETTLEABLE: ReadonlySet<string> = new Set(["needs_decision", "abandoned", "in_play"]);

/** Which unanswered outcome a step may have, from the parent's observable state alone: an OutOfScope reason (controller
 *  rulings P2-1/2/3/7/8), a RuledOut reason, or null (the step must be answered). */
function allowedThrow(a: Action, parent: BracketExpect, standing: readonly Snap[], sport: string): readonly string[] | null {
  if (a.kind === "tiebreak" && sport !== CHESS) return ["tiebreak-not-chess"]; // BG-KO-1: an input the rows exclude
  if (parent.status === "finalized") return ["after-finalize"]; // P2-1
  if (a.kind === "abandon" && (parent.status === "abandoned" || parent.status === "decided")) return ["abandon-twice", "abandon-decided"]; // P2-2, P2-3
  if (a.kind === "void-last" && standing.length === 0) return ["void-nothing"]; // P2-8
  if (a.kind === "finalize" && parent.status === "scheduled") return ["finalize-unplayed"]; // P2-7: nothing to settle
  return null;
}

function fail(t: Tally, c: BracketCase, why: string): void {
  t.failures++;
  if (t.first.length < 10) t.first.push(`${c.sport} ${JSON.stringify(c.play)} loser=${c.hasLoserLine} ${JSON.stringify(c.actions)}: ${why}`);
}

/** Each node is ONE call of the API under test; the invariants compare it with its parent (the same sequence less
 *  its last action) and with a stack of the snapshots before each standing action (void semantics, spec §5.1). */
function walk(c: BracketCase, parent: BracketExpect, standing: readonly Snap[], t: Tally): void {
  if (c.actions.length === DEPTH) return;
  for (const a of ALPHABET) {
    const next: BracketCase = { ...c, actions: [...c.actions, a] };
    const i = next.actions.length - 1;
    t.nodes++;
    const allowed = allowedThrow(a, parent, standing, next.sport);
    let n: BracketExpect;
    try {
      n = expectBracketFinish(next);
    } catch (e) {
      let reason: string;
      if (e instanceof OutOfScope) { reason = e.reason; t.outOfScope.add(reason); }
      else if (e instanceof RuledOut) { reason = e.reason; t.ruledOut.add(reason); }
      else { fail(t, next, `threw ${String(e)}`); continue; }
      if (allowed === null || !allowed.includes(reason)) fail(t, next, `unanswered (${reason}) where the parent (${parent.status}) owes an answer${allowed === null ? "" : ` or one of ${allowed.join("/")}`}`);
      // sticky: once unanswered, every extension is unanswered (a left fold cannot recover an answer)
      try { expectBracketFinish({ ...next, actions: [...next.actions, { kind: "abandon" }] }); fail(t, next, "an extension answered"); } catch (e2) { if ((e2 as Error).constructor === (e as Error).constructor) t.sticky++; else fail(t, next, "an extension threw a different error"); }
      continue;
    }
    if (allowed !== null) fail(t, next, `answered where it should be unanswered (${allowed.join("/")})`);
    if (!same(expectBracketFinish(next), n)) fail(t, next, "a second call answered differently");
    // the refusals are a left fold: the parent's list is a prefix, and at most one entry is new — this action's
    if (!same(n.refused.slice(0, parent.refused.length), parent.refused)) fail(t, next, "the refusals are not the parent's plus this step's");
    const added = n.refused.length - parent.refused.length;
    if (added < 0 || added > 1) fail(t, next, `refusals grew by ${added}`);
    let nextStanding = standing;
    if (added === 1) {
      const r = n.refused[n.refused.length - 1];
      if (r?.index !== i) fail(t, next, `the new refusal is at ${r?.index}, not ${i}`);
      if (r !== undefined && !(CODES as readonly string[]).includes(r.code)) fail(t, next, `refusal code ${r.code} is not spec §7's`);
      if (r !== undefined) t.codes.add(r.code);
      if (!same(snap(n), snap(parent))) fail(t, next, "a refused action changed the fixture (a refusal writes nothing)");
      if (a.kind === "void-last") fail(t, next, "a void was refused");
      t.noops++;
    } else if (a.kind === "void-last") {
      const top = standing[standing.length - 1];
      if (top === undefined || !same(snap(n), top)) fail(t, next, "a void did not restore the state before the action it undid");
      nextStanding = standing.slice(0, -1);
      t.voids++;
    } else {
      nextStanding = [...standing, snap(parent)];
    }
    const code = added === 1 ? n.refused[n.refused.length - 1]?.code : undefined;
    // X-ST-2: every non-organiser settle is refused FORBIDDEN
    if (a.kind === "settle" && a.by !== "organiser" && code !== "FORBIDDEN") fail(t, next, "a non-organiser settle was not refused FORBIDDEN");
    // X-ST-1 + P2-4/P2-5: an organiser's settle, ANY method, is accepted iff settle applies; it decides by that method
    if (a.kind === "settle" && a.by === "organiser") {
      t.settles++;
      if (SETTLEABLE.has(parent.status)) {
        if (code !== undefined || n.status !== "decided" || n.advances?.winner !== a.winner || n.advances.method !== `settled_${a.method}`) fail(t, next, `a settle on ${parent.status} did not decide by settled_${a.method}`);
      } else if (code !== "SETTLE_NOT_APPLICABLE") fail(t, next, `a settle on ${parent.status} was not refused SETTLE_NOT_APPLICABLE`);
    }
    // BG-KO-1 + P2-6: a tie-break is accepted only while the drawn game awaits it (in_play), never after an abandon or a settle
    if (a.kind === "tiebreak") {
      t.tiebreaks++;
      if (parent.status === "in_play") {
        if (code !== undefined || n.status !== "decided" || n.advances?.winner !== a.winner || n.advances.method !== `tiebreak_${a.rung}`) fail(t, next, "a pending tie-break did not decide by its rung");
      } else if (code !== "TIEBREAK_NOT_APPLICABLE") fail(t, next, `a tie-break on ${parent.status} was not refused TIEBREAK_NOT_APPLICABLE`);
    }
    // §5.4.3 + P2-7: finalize is refused LEVEL_RESULT_IN_BRACKET whenever settle applies; a decided fixture finalizes
    if (a.kind === "finalize") {
      t.finalizes++;
      if (SETTLEABLE.has(parent.status) && code !== "LEVEL_RESULT_IN_BRACKET") fail(t, next, `a finalize on ${parent.status} was not refused LEVEL_RESULT_IN_BRACKET`);
      if (parent.status === "decided" && n.status !== "finalized") fail(t, next, "a finalize of a decided fixture did not finalize it");
    }
    if (a.kind === "abandon" && n.status !== "abandoned") fail(t, next, `an accepted abandon left ${n.status}`);
    // X-BR-1 / X-BR-2: somebody advances iff the fixture is decided (or finalized) — never from a level result
    const decided = n.status === "decided" || n.status === "finalized";
    if (decided !== (n.advances !== null)) fail(t, next, `status ${n.status} with advances ${JSON.stringify(n.advances)}`);
    if (n.advances !== null) {
      if (!METHODS.has(n.advances.method)) fail(t, next, `method ${n.advances.method} is not a win's`);
      // X-ST-1: winner AND loser are seated, where the bracket has a loser line
      const loser = next.hasLoserLine ? (n.advances.winner === "home" ? "away" : "home") : null;
      if (n.advances.loser !== loser) fail(t, next, `loser ${n.advances.loser}, expected ${loser}`);
    }
    if (n.status === "needs_decision" && next.play.kind !== "level") fail(t, next, "needs_decision without a level play result");
    if (n.status === "in_play" && !(next.sport === CHESS && next.play.kind === "level" && next.play.as === DRAWN)) fail(t, next, "in_play outside a drawn game awaiting its tie-break");
    if (n.status === "needs_decision" && next.sport === CHESS && next.play.kind === "level" && next.play.as === DRAWN) fail(t, next, "a drawn chess game held instead of awaiting its tie-break (BG-KO-1)");
    if (n.status === "finalized" && !(a.kind === "finalize" && parent.status === "decided" && same(n.advances, parent.advances))) fail(t, next, "finalized other than by finalizing a decided fixture");
    if (n.status === "scheduled" && nextStanding.length > 0) fail(t, next, "scheduled with a standing action");
    t.statuses.add(n.status);
    walk(next, n, nextStanding, t);
  }
}

describe("bracket-finish, rule 10: every sequence up to DEPTH actions, every registered sport, every play, with and without a loser line", () => {
  it(`invariants after every step (X-BR-1, X-BR-2, X-ST-1, X-ST-2, BG-KO-1, spec §5.1 void, §5.4.2 order, §5.4.3, §7 codes, controller rulings P2-1..P2-8 and T15-R1) — at most ${MAX_NODES} nodes`, () => {
    const t: Tally = { nodes: 0, failures: 0, first: [], statuses: new Set(), codes: new Set(), outOfScope: new Set(), ruledOut: new Set(), sticky: 0, voids: 0, noops: 0, settles: 0, tiebreaks: 0, finalizes: 0 };
    let roots = 0;
    const rootRuledOut: string[] = [];
    const sports = forEachSport(({ key }) => {
      for (const play of PLAYS) {
        for (const hasLoserLine of [false, true]) {
          const root: BracketCase = { stageKind: "knockout", sport: key, play, actions: [], hasLoserLine };
          roots++;
          t.nodes++;
          let e: BracketExpect;
          try { e = expectBracketFinish(root); } catch (err) {
            if (err instanceof RuledOut) { t.ruledOut.add(err.reason); rootRuledOut.push(`${key} ${play.kind === "level" ? play.as : play.kind} ${hasLoserLine} ${err.reason}`); continue; }
            throw err;
          }
          t.statuses.add(e.status);
          for (const r of e.refused) t.codes.add(r.code);
          walk(root, e, [], t);
        }
      }
    });
    expect(t.first, `${t.failures} invariant failure(s)`).toEqual([]);
    expect(t.failures).toBe(0);
    // anti-vacuity: the walk reached every status, every code, every out-of-scope reason and every exclusion it can
    expect(sports).toBe(SPORT_COUNT);
    expect(roots).toBe(SPORT_COUNT * PLAYS.length * 2);
    expect(t.nodes).toBeGreaterThan(roots);
    expect(t.nodes).toBeLessThanOrEqual(MAX_NODES);
    expect([...t.statuses].sort()).toEqual([...STATUSES].sort());
    expect([...t.codes].sort()).toEqual([...CODES].sort());
    // every W2a out-of-scope reason; vacant-title needs two dead seats, which this walk never roots (the W2b walk does)
    expect([...t.outOfScope].sort()).toEqual(["abandon-decided", "abandon-twice", "after-finalize", "finalize-unplayed", "void-nothing"]);
    expect([...t.ruledOut].sort()).toEqual(["carrom-level", "tiebreak-not-chess"]); // not-bracket: the walk stays in knockout; the scope tests sweep it
    // m2: the ROOTS the rows exclude are exactly the (sport, level kind) pairs a KO row rules out, with and without a
    // loser line — read from the rows table, never from the family — and nothing else
    const wantRootRuledOut: string[] = [];
    forEachSport(({ key }) => {
      for (const as of LEVEL_KINDS_FROM_ROWS) {
        if (levelAnswer(key, as).want === "ruled-out") for (const l of [false, true]) wantRootRuledOut.push(`${key} ${as} ${l} carrom-level`);
      }
    });
    expect(wantRootRuledOut.length).toBe(4); // carrom × {draw, tie} × {no loser line, a loser line} (CA-KO-1)
    expect([...rootRuledOut].sort()).toEqual([...wantRootRuledOut].sort());
    expect(t.sticky).toBeGreaterThan(0);
    expect(t.voids).toBeGreaterThan(0);
    expect(t.noops).toBeGreaterThan(0);
    expect(t.settles).toBeGreaterThan(0);
    expect(t.tiebreaks).toBeGreaterThan(0);
    expect(t.finalizes).toBeGreaterThan(0);
  }, SWEEP_BUDGET_MS);
});

// ══ W2b: forfeits, the double walkover and dead seats ═══════════════════════════════════════════════════════════════
// Appendix A (X-RS-1, X-RS-3, X-DW-1..3, X-AB-4, X-WD-1..5, X-DE-1, BG-DW-1, BG-WO-2, BG-WO-3, X-BR-1 as amended), spec
// §5.3 / §5.4 / §7, and the plan's D3 (phase guard), D4 (abandon guard), D19 (no next match, a server pre-fold guard),
// PF-1 (a withdrawal over a held result) and PF-2 (withdrew is the cascade's alone). Every expected value is typed here.

const NONE: PlayResult = { kind: "none" };
const LIVE: PlayResult = { kind: "in_progress" };
/** Ruling 112: the Start pressed, nothing played. */
const STARTED: PlayResult = { kind: "started" };
const fo = (offender: Side | "both", reason: (typeof FORFEIT_REASONS)[number], by: "organiser" | "scorer" | "device" | "cascade" = "organiser"): Action => ({ kind: "forfeit", offender, reason, by });
const otherSide = (s: Side): Side => (s === "home" ? "away" : "home");
const forfeitWin = (winner: Side, method: string): BracketExpect => ({ status: "forfeited", advances: { winner, loser: null, method } as BracketExpect["advances"], refused: [] });
const DOUBLE: BracketExpect = { status: "forfeited", advances: null, refused: [] };
const refusedAt = (e: BracketExpect, index: number): RefusalCode | undefined => e.refused.find((r) => r.index === index)?.code;
/** Each sport's first-forfeit-ready case: carrom cannot be level and generic refuses a draw, so "held" uses no_result. */
const HELD: PlayResult = { kind: "level", as: "no_result" };

describe("bracket-finish W2b: the empty case first", () => {
  it("empty case first: an empty deadSeats list is no dead seat, and nothing written is the W2a answer (scheduled, nobody seated) — with or without a next match", () => {
    for (const hasNextMatch of [true, false]) {
      expect(expectBracketFinish({ ...base, play: NONE, deadSeats: [], hasNextMatch }), String(hasNextMatch)).toEqual({ status: "scheduled", advances: null, refused: [] });
    }
    // a match under way with nothing decided is in play — and so is one whose Start was pressed with nothing played
    expect(expectBracketFinish({ ...base, sport: "football", play: LIVE })).toEqual({ status: "in_play", advances: null, refused: [] });
    expect(expectBracketFinish({ ...base, sport: "football", play: STARTED })).toEqual({ status: "in_play", advances: null, refused: [] });
  });
});

describe("bracket-finish W2b: a forfeit decides by walkover, and its loser is never seated", () => {
  it("X-DE-1 as amended: in double elimination a withdrawn or disqualified entrant is out — never seated on the losers' bracket edge — and its losers'-bracket opponent advances by walkover; every sport", () => {
    // Rulings 294 and 302 (RB6-F4): withdraw and disqualify keep X-DE-1; a walkover forfeit and a retirement are now one loss (X-DE-13, X-DE-14, below).
    const cases: [PlayResult, Action][] = [
      [NONE, fo("away", "withdrew", "cascade")],
      [LIVE, fo("away", "disqualified")],
    ];
    let checked = 0;
    const sports = forEachSport(({ key }) => {
      for (const [play, a] of cases) {
        const reason = a.kind === "forfeit" ? a.reason : "";
        const wb = expectBracketFinish({ stageKind: "double_elim", sport: key, play, actions: [a], hasLoserLine: true });
        expect(wb, `${key} ${reason}`).toEqual(forfeitWin("home", reason));
        // the losers'-bracket fixture the loser edge feeds: that seat is dead, so its opponent walks over
        const lb = expectBracketFinish({ stageKind: "double_elim", sport: key, play: NONE, actions: [], hasLoserLine: false, deadSeats: wb.advances?.loser === null ? ["home"] : [] });
        expect(lb, `${key} ${reason} losers' bracket`).toEqual(forfeitWin("away", "walkover"));
        checked++;
      }
    });
    expect(sports).toBe(11);
    expect(checked).toBe(22);
    // the positive pair: a loss from PLAY drops to the losers' bracket
    expect(expectBracketFinish({ stageKind: "double_elim", sport: "football", play: { kind: "win", winner: "home" }, actions: [], hasLoserLine: true }).advances).toEqual({ winner: "home", loser: "away", method: "play" });
  });

  it("X-WD-5: a withdrawn entrant is never seated on a loser edge — a held fixture with a loser line walked over by withdrawal seats the remaining side only", () => {
    let checked = 0;
    const sports = forEachSport(({ key }) => {
      for (const stageKind of ["knockout", "double_elim", "page_playoff"] as const) {
        expect(expectBracketFinish({ stageKind, sport: key, play: HELD, actions: [fo("home", "withdrew", "cascade")], hasLoserLine: true }), `${key} ${stageKind}`).toEqual(forfeitWin("away", "withdrew"));
        checked++;
      }
    });
    expect(sports).toBe(11);
    expect(checked).toBe(33);
  });

  it("X-WD-1 + PF-1: a withdrawal from a held (needs_decision) fixture walks it over to the remaining side, reason withdrew; a walkover, retirement or disqualification over the held result, and a withdrawal once it is settled, stay ALREADY_DECIDED — every held (sport, level kind) the rows hold", () => {
    let pairs = 0;
    const sports = forEachSport(({ key }) => {
      for (const as of LEVEL_KINDS_FROM_ROWS) {
        if (!heldByRows(key, as)) continue;
        const held: BracketCase = { stageKind: "knockout", sport: key, play: { kind: "level", as }, actions: [], hasLoserLine: false };
        expect(expectBracketFinish({ ...held, actions: [fo("away", "withdrew", "cascade")] }), `${key} ${as}`).toEqual(forfeitWin("home", "withdrew"));
        // PF-1: "ONLY when … no settlement is active" — once settled, a withdrawal is ALREADY_DECIDED like any forfeit
        expect(refusedAt(expectBracketFinish({ ...held, actions: [{ kind: "settle", winner: "away", method: "lot", by: "organiser" }, fo("away", "withdrew", "cascade")] }), 1), `${key} ${as} settled`).toBe("ALREADY_DECIDED");
        for (const reason of ["walkover", "retired", "disqualified"] as const) {
          expect(expectBracketFinish({ ...held, actions: [fo("away", reason)] }), `${key} ${as} ${reason}`).toEqual({ status: "needs_decision", advances: null, refused: [{ index: 0, code: "ALREADY_DECIDED" }] });
        }
        pairs++;
      }
    });
    expect(sports).toBe(11);
    expect(pairs).toBeGreaterThan(sports); // every sport holds no_result; most hold draw and tie too
  });

  it("X-WD-2: a withdrawal from a page_playoff or ladder fixture walks it over, as knockout does — never a void", () => {
    let checked = 0;
    const sports = forEachSport(({ key }) => {
      const ko = expectBracketFinish({ stageKind: "knockout", sport: key, play: NONE, actions: [fo("home", "withdrew", "cascade")], hasLoserLine: false });
      expect(ko, key).toEqual(forfeitWin("away", "withdrew"));
      for (const stageKind of ["page_playoff", "ladder"] as const) {
        expect(expectBracketFinish({ stageKind, sport: key, play: NONE, actions: [fo("home", "withdrew", "cascade")], hasLoserLine: false }), `${key} ${stageKind}`).toEqual(ko);
        checked++;
      }
    });
    expect(sports).toBe(11);
    expect(checked).toBe(22);
  });

  it("a forfeit win is final: a settle, a tie-break, a second forfeit and an abandon over it are refused or out of scope; finalize keeps who advanced; a void restores the fixture", () => {
    // single-sport: chess, the one sport where a tie-break is an input at all (BG-KO-1)
    const won: BracketCase = { ...base, play: NONE, actions: [fo("away", "walkover")] };
    const after = (a: Action): BracketExpect => expectBracketFinish({ ...won, actions: [...won.actions, a] });
    expect(after({ kind: "settle", winner: "away", method: "lot", by: "organiser" })).toEqual({ ...forfeitWin("home", "walkover"), refused: [{ index: 1, code: "SETTLE_NOT_APPLICABLE" }] });
    expect(after({ kind: "tiebreak", rung: "rapid", winner: "away" })).toEqual({ ...forfeitWin("home", "walkover"), refused: [{ index: 1, code: "TIEBREAK_NOT_APPLICABLE" }] });
    expect(after(fo("home", "walkover"))).toEqual({ ...forfeitWin("home", "walkover"), refused: [{ index: 1, code: "ALREADY_DECIDED" }] });
    expect(() => after({ kind: "abandon" })).toThrow(OUT_OF_SCOPE["abandon-decided"]);
    expect(after({ kind: "finalize" })).toEqual({ status: "finalized", advances: { winner: "home", loser: null, method: "walkover" }, refused: [] });
    expect(after({ kind: "void-last" })).toEqual({ status: "scheduled", advances: null, refused: [] });
  });
});

describe("bracket-finish W2b: the double walkover (X-DW-1..3, X-WD-4, BG-DW-1, X-BR-1 as amended)", () => {
  it("X-DW-1: a double walkover is its own outcome — both lose, nobody advances (forfeited) — in every bracket kind, with or without a loser line, for every sport (X-DW-2: in double elimination neither side drops to the losers' bracket)", () => {
    let checked = 0;
    const sports = forEachSport(({ key }) => {
      for (const stageKind of bracketFinish.stageKinds) {
        for (const hasLoserLine of [false, true]) {
          expect(expectBracketFinish({ stageKind, sport: key, play: NONE, actions: [fo("both", "walkover")], hasLoserLine }), `${key} ${stageKind} ${hasLoserLine}`).toEqual(DOUBLE);
          checked++;
        }
      }
    });
    expect(sports).toBe(11);
    expect(checked).toBe(11 * 5 * 2);
  });

  it("X-DW-2: every seat a double walkover feeds is dead and that seat's opponent advances by walkover — a semi-final double walkover seats nobody, the other semi's winner is champion by walkover, and the third-place match is won by walkover by the other semi's loser", () => {
    let checked = 0;
    const sports = forEachSport(({ key }) => {
      // semi 1 feeds the final's home seat (winner edge) and the third-place match's home seat (loser edge)
      const semi1 = expectBracketFinish({ stageKind: "knockout", sport: key, play: NONE, actions: [fo("both", "walkover")], hasLoserLine: true });
      expect(semi1, `${key} semi 1`).toEqual(DOUBLE);
      const semi2 = expectBracketFinish({ stageKind: "knockout", sport: key, play: { kind: "win", winner: "away" }, actions: [], hasLoserLine: true });
      expect(semi2.advances, `${key} semi 2`).toEqual({ winner: "away", loser: "home", method: "play" });
      // which of the two downstream seats semi 1 left dead: a forfeited fixture that advanced nobody feeds no one
      const deadFromSemi1: Side[] = semi1.status === "forfeited" && semi1.advances === null ? ["home"] : [];
      const final = expectBracketFinish({ stageKind: "knockout", sport: key, play: NONE, actions: [], hasLoserLine: false, hasNextMatch: false, deadSeats: deadFromSemi1 });
      expect(final, `${key} final`).toEqual(forfeitWin("away", "walkover")); // semi 2's winner is champion by walkover
      const third = expectBracketFinish({ stageKind: "knockout", sport: key, play: NONE, actions: [], hasLoserLine: false, hasNextMatch: false, deadSeats: deadFromSemi1 });
      expect(third, `${key} third place`).toEqual(forfeitWin("away", "walkover")); // semi 2's loser wins it by walkover
      checked++;
    });
    expect(sports).toBe(11);
    expect(checked).toBe(11);
  });

  it("X-DW-3 (plan D19): a double walkover where the fixture has no next match — a final, a last rung, a third-place match — is refused DOUBLE_WALKOVER_NO_NEXT_MATCH and the fixture stays open; a semi-final, a fixture with a loser line and a ladder challenge accept it", () => {
    let refused = 0;
    let accepted = 0;
    const sports = forEachSport(({ key }) => {
      for (const stageKind of ["knockout", "double_elim", "stepladder", "page_playoff"] as const) {
        const last: BracketCase = { stageKind, sport: key, play: NONE, actions: [fo("both", "walkover")], hasLoserLine: false, hasNextMatch: false };
        expect(expectBracketFinish(last), `${key} ${stageKind} no next match`).toEqual({ status: "scheduled", advances: null, refused: [{ index: 0, code: "DOUBLE_WALKOVER_NO_NEXT_MATCH" }] });
        refused++;
        expect(expectBracketFinish({ ...last, hasNextMatch: true }), `${key} ${stageKind} semi`).toEqual(DOUBLE);
        expect(expectBracketFinish({ ...last, hasLoserLine: true }), `${key} ${stageKind} loser line`).toEqual(DOUBLE);
        accepted += 2;
      }
      // D19: a ladder wires no feed edge by design, so a ladder challenge is exempt
      expect(expectBracketFinish({ stageKind: "ladder", sport: key, play: NONE, actions: [fo("both", "walkover")], hasLoserLine: false, hasNextMatch: false }), `${key} ladder`).toEqual(DOUBLE);
      accepted++;
    });
    expect(sports).toBe(11);
    expect(refused).toBe(44);
    expect(accepted).toBe(99);
  });

  it("X-DW-3 (plan D19, a server pre-fold guard): the no-next-match refusal answers before the kernel's — over a held final and over an abandoned one alike; a one-sided walkover on a final is accepted", () => {
    // single-sport: the order is the server's, the same for every sport (football stands for it)
    const finalOf = (play: PlayResult, actions: Action[]): BracketExpect => expectBracketFinish({ stageKind: "knockout", sport: "football", play, actions, hasLoserLine: false, hasNextMatch: false });
    expect(refusedAt(finalOf(DRAW, [fo("both", "walkover")]), 0)).toBe("DOUBLE_WALKOVER_NO_NEXT_MATCH");
    expect(refusedAt(finalOf(NONE, [{ kind: "abandon" }, fo("both", "walkover")]), 1)).toBe("DOUBLE_WALKOVER_NO_NEXT_MATCH");
    expect(finalOf(NONE, [fo("home", "walkover")])).toEqual(forfeitWin("away", "walkover"));
  });

  it("X-WD-4: when both sides of a fixture have withdrawn it is a double walkover — the cascade's two-sided walkover, or two dead seats with a next match; a final stays open (X-DW-3), and two dead seats on a final are a vacant title (W4)", () => {
    let checked = 0;
    const sports = forEachSport(({ key }) => {
      expect(expectBracketFinish({ stageKind: "knockout", sport: key, play: NONE, actions: [fo("both", "walkover", "cascade")], hasLoserLine: false }), key).toEqual(DOUBLE);
      expect(expectBracketFinish({ stageKind: "knockout", sport: key, play: NONE, actions: [], hasLoserLine: false, deadSeats: ["home", "away"] }), key).toEqual(DOUBLE);
      expect(expectBracketFinish({ stageKind: "knockout", sport: key, play: NONE, actions: [fo("both", "walkover", "cascade")], hasLoserLine: false, hasNextMatch: false }), key).toEqual({ status: "scheduled", advances: null, refused: [{ index: 0, code: "DOUBLE_WALKOVER_NO_NEXT_MATCH" }] });
      expect(() => expectBracketFinish({ stageKind: "knockout", sport: key, play: NONE, actions: [], hasLoserLine: false, hasNextMatch: false, deadSeats: ["home", "away"] }), key).toThrow(OUT_OF_SCOPE["vacant-title"]);
      checked++;
    });
    expect(sports).toBe(11);
    expect(checked).toBe(11);
  });

  it("BG-DW-1: a chess double forfeit folds to the double walkover in every bracket kind — forfeited, nobody advances; a forfeit over it is ALREADY_DECIDED; on a fixture with no next match it is a vacant title (W4); outside chess no play result is a double walkover", () => {
    let checked = 0;
    for (const stageKind of bracketFinish.stageKinds) {
      // single-sport: BG-DW-1 is chess's row (boardgame); the RuledOut sweep below covers every other sport
      expect(expectBracketFinish({ ...base, stageKind, play: { kind: "double_walkover" } }), stageKind).toEqual(DOUBLE);
      expect(expectBracketFinish({ ...base, stageKind, play: { kind: "double_walkover" }, actions: [fo("away", "walkover")] }), stageKind).toEqual({ ...DOUBLE, refused: [{ index: 0, code: "ALREADY_DECIDED" }] });
      checked++;
    }
    expect(checked).toBe(5);
    expect(() => expectBracketFinish({ ...base, play: { kind: "double_walkover" }, hasNextMatch: false })).toThrow(OUT_OF_SCOPE["vacant-title"]);
    let ruledOut = 0;
    const sports = forEachSport(({ key }) => {
      if (key === CHESS) return;
      expect(() => expectBracketFinish({ ...base, sport: key, play: { kind: "double_walkover" } }), key).toThrow(RULED_OUT["double-walkover-play-not-chess"]);
      ruledOut++;
    });
    expect(sports).toBe(11);
    expect(ruledOut).toBe(10);
  });

  it("X-BR-1 (amend): a bracket fixture is decided by a win or a double walkover — a double walkover is never held, never settleable, and finalizes with nobody advancing", () => {
    // single-sport: football has no KO row, so it reads the cross-sport rows alone
    const dw: BracketCase = { ...base, sport: "football", play: NONE, actions: [fo("both", "walkover")] };
    expect(expectBracketFinish(dw).status).toBe("forfeited");
    expect(expectBracketFinish({ ...dw, actions: [...dw.actions, { kind: "settle", winner: "home", method: "lot", by: "organiser" }] }).refused).toEqual([{ index: 1, code: "SETTLE_NOT_APPLICABLE" }]);
    expect(expectBracketFinish({ ...dw, actions: [...dw.actions, { kind: "finalize" }] })).toEqual({ status: "finalized", advances: null, refused: [] });
    expect(() => expectBracketFinish({ ...dw, actions: [...dw.actions, { kind: "abandon" }] })).toThrow(OUT_OF_SCOPE["abandon-decided"]);
  });
});

describe("bracket-finish W2b: dead seats (X-WD-3)", () => {
  it("X-WD-3: a withdrawal from a fixture whose opponent is not yet known marks the withdrawn seat dead, so the arriving opponent advances by walkover — every bracket kind but the ladder, either seat, every sport", () => {
    let checked = 0;
    const sports = forEachSport(({ key }) => {
      for (const stageKind of ["knockout", "double_elim", "stepladder", "page_playoff"] as const) {
        for (const dead of ["home", "away"] as const) {
          for (const hasLoserLine of [false, true]) {
            expect(expectBracketFinish({ stageKind, sport: key, play: NONE, actions: [], hasLoserLine, deadSeats: [dead] }), `${key} ${stageKind} ${dead} ${hasLoserLine}`).toEqual(forfeitWin(otherSide(dead), "walkover"));
            checked++;
          }
        }
      }
    });
    expect(sports).toBe(11);
    expect(checked).toBe(11 * 4 * 2 * 2);
  });

  it("X-WD-3: the dead seat's walkover is the generator's, not an action — no void undoes it; a settle and a forfeit on it are refused; finalize keeps it", () => {
    // single-sport: the dead seat reads no sport row (football stands for it; the sweep above holds every sport)
    const ds: BracketCase = { ...base, sport: "football", play: NONE, deadSeats: ["home"] };
    expect(() => expectBracketFinish({ ...ds, actions: [{ kind: "void-last" }] })).toThrow(OUT_OF_SCOPE["void-nothing"]);
    expect(expectBracketFinish({ ...ds, actions: [{ kind: "settle", winner: "home", method: "lot", by: "organiser" }] }).refused).toEqual([{ index: 0, code: "SETTLE_NOT_APPLICABLE" }]);
    expect(expectBracketFinish({ ...ds, actions: [fo("away", "walkover")] }).refused).toEqual([{ index: 0, code: "ALREADY_DECIDED" }]);
    expect(expectBracketFinish({ ...ds, actions: [{ kind: "finalize" }] })).toEqual({ status: "finalized", advances: { winner: "away", loser: null, method: "walkover" }, refused: [] });
  });

  it("deadSeats is a set of seats: a seat listed twice is refused by name, never read as two dead seats", () => {
    expect(() => expectBracketFinish({ ...base, play: NONE, deadSeats: ["home", "home"] })).toThrow(/deadSeats lists home twice/);
    expect(() => expectBracketFinish({ ...base, play: NONE, deadSeats: ["away", "away"] })).toThrow(/deadSeats lists away twice/);
  });
});

describe("bracket-finish W2b: who may record a forfeit, and when (X-RS-1, X-RS-3, X-AB-4, BG-WO-2, BG-WO-3; plan D3, D4, PF-2)", () => {
  it("X-RS-3: every forfeit a scorer or a device records is refused FORBIDDEN — every reason, either side or both, whatever was played, every sport", () => {
    let checked = 0;
    const sports = forEachSport(({ key }) => {
      for (const play of [NONE, LIVE, { kind: "win", winner: "home" } as const]) {
        for (const by of ["scorer", "device"] as const) {
          for (const reason of FORFEIT_REASONS) {
            for (const offender of ["home", "away", "both"] as const) {
              const e = expectBracketFinish({ stageKind: "knockout", sport: key, play, actions: [fo(offender, reason, by)], hasLoserLine: false });
              expect(e.refused, `${key} ${play.kind} ${by} ${reason} ${offender}`).toEqual([{ index: 0, code: "FORBIDDEN" }]);
              checked++;
            }
          }
        }
      }
    });
    expect(sports).toBe(11);
    expect(checked).toBe(11 * 3 * 2 * 4 * 3);
  });

  it("D3 R1 (X-DW-1): a two-sided forfeit is a walkover — any other reason is INVALID_EVENT; PF-2: withdrew from anyone but the withdrawal cascade is INVALID_EVENT", () => {
    let checked = 0;
    const sports = forEachSport(({ key }) => {
      for (const reason of ["retired", "disqualified", "withdrew"] as const) {
        for (const by of ["organiser", "cascade"] as const) {
          expect(refusedAt(expectBracketFinish({ ...base, sport: key, play: NONE, actions: [fo("both", reason, by)] }), 0), `${key} both ${reason} ${by}`).toBe("INVALID_EVENT");
          checked++;
        }
      }
      for (const offender of ["home", "away"] as const) {
        expect(refusedAt(expectBracketFinish({ ...base, sport: key, play: NONE, actions: [fo(offender, "withdrew", "organiser")] }), 0), `${key} ${offender} withdrew organiser`).toBe("INVALID_EVENT");
        // the positive pair: the cascade's withdrawal is accepted
        expect(expectBracketFinish({ ...base, sport: key, play: NONE, actions: [fo(offender, "withdrew", "cascade")] }), key).toEqual(forfeitWin(otherSide(offender), "withdrew"));
        checked++;
      }
    });
    expect(sports).toBe(11);
    expect(checked).toBe(11 * 8);
  });

  it("X-RS-1 (rulings 112, 113) + D3 (R2, R4, R5): a walkover until something is played — before the Start and after a bare Start — disqualified once the Start is pressed, retired only once something is played; FORFEIT_REASON_WRONG_PHASE otherwise; withdrew in any phase; every sport but chess", () => {
    let checked = 0;
    const sports = forEachSport(({ key }) => {
      if (key === CHESS) return; // BG-WO-2: chess differs, its own test below
      const at = (play: PlayResult, a: Action): RefusalCode | "accepted" => refusedAt(expectBracketFinish({ ...base, sport: key, play, actions: [a] }), 0) ?? "accepted";
      const TABLE: [PlayResult, Action, RefusalCode | "accepted"][] = [
        [NONE, fo("away", "walkover"), "accepted"],
        [NONE, fo("both", "walkover"), "accepted"],
        [NONE, fo("away", "retired"), "FORFEIT_REASON_WRONG_PHASE"],
        [NONE, fo("away", "disqualified"), "FORFEIT_REASON_WRONG_PHASE"],
        [NONE, fo("away", "withdrew", "cascade"), "accepted"],
        [STARTED, fo("away", "walkover"), "accepted"],
        [STARTED, fo("both", "walkover"), "accepted"],
        [STARTED, fo("away", "retired"), "FORFEIT_REASON_WRONG_PHASE"], // ruling 113: nobody retires from a match never played
        [STARTED, fo("away", "disqualified"), "accepted"],
        [STARTED, fo("away", "withdrew", "cascade"), "accepted"],
        [LIVE, fo("away", "walkover"), "FORFEIT_REASON_WRONG_PHASE"],
        [LIVE, fo("both", "walkover"), "FORFEIT_REASON_WRONG_PHASE"],
        [LIVE, fo("away", "retired"), "accepted"],
        [LIVE, fo("away", "disqualified"), "accepted"],
        [LIVE, fo("away", "withdrew", "cascade"), "accepted"],
      ];
      for (const [play, a, want] of TABLE) { expect(at(play, a), `${key} ${play.kind} ${JSON.stringify(a)}`).toBe(want); checked++; }
      // an accepted walkover after a bare Start is the walkover itself: the other side advances by walkover
      expect(expectBracketFinish({ ...base, sport: key, play: STARTED, actions: [fo("away", "walkover")] }), key).toEqual(forfeitWin("home", "walkover"));
    });
    expect(sports).toBe(11);
    expect(checked).toBe(10 * 15);
  });

  it("BG-WO-2 + FIDE 6.7.1 + ruling 118: a chess walkover is recordable before the game starts AND during play (a double forfeit too); retired and disqualified only after the start — from a bare Start, which in chess is play", () => {
    // single-sport: BG-WO-2 is chess's row (boardgame)
    const at = (play: PlayResult, a: Action): BracketExpect => expectBracketFinish({ ...base, play, actions: [a] });
    expect(at(NONE, fo("away", "walkover"))).toEqual(forfeitWin("home", "walkover"));
    expect(at(LIVE, fo("away", "walkover"))).toEqual(forfeitWin("home", "walkover"));
    expect(at(LIVE, fo("both", "walkover"))).toEqual(DOUBLE);
    expect(refusedAt(at(NONE, fo("away", "retired")), 0)).toBe("FORFEIT_REASON_WRONG_PHASE");
    // Ruling 118 (2026-10-12): in chess the Start is play (Seazn records no moves) — after a bare Start the retirement
    // stands beside the disqualification. Ruling 113's refusal stays every other sport's (the sweep above).
    expect(at(STARTED, fo("away", "retired"))).toEqual(forfeitWin("home", "retired"));
    expect(at(STARTED, fo("away", "disqualified"))).toEqual(forfeitWin("home", "disqualified"));
    expect(at(LIVE, fo("away", "retired"))).toEqual(forfeitWin("home", "retired"));
  });

  it("BG-WO-3 + D3 R3: a chess game awaiting its tie-break is walked over to the remaining side when one player withdraws or does not turn up — but a double walkover there is FORFEIT_REASON_WRONG_PHASE (the classical game was played)", () => {
    // single-sport: BG-WO-3 is chess's row (boardgame); `base` is a drawn chess knockout game awaiting its tie-break
    expect(expectBracketFinish({ ...base, actions: [fo("away", "walkover")] })).toEqual(forfeitWin("home", "walkover"));
    expect(expectBracketFinish({ ...base, actions: [fo("home", "withdrew", "cascade")] })).toEqual(forfeitWin("away", "withdrew"));
    expect(expectBracketFinish({ ...base, actions: [fo("away", "retired")] })).toEqual(forfeitWin("home", "retired"));
    expect(expectBracketFinish({ ...base, actions: [fo("both", "walkover")] })).toEqual({ status: "in_play", advances: null, refused: [{ index: 0, code: "FORFEIT_REASON_WRONG_PHASE" }] });
    // after the walkover the tie-break is over: a tie-break is refused
    expect(expectBracketFinish({ ...base, actions: [fo("away", "walkover"), { kind: "tiebreak", rung: "blitz", winner: "away" }] }).refused).toEqual([{ index: 1, code: "TIEBREAK_NOT_APPLICABLE" }]);
  });

  it("X-AB-4 (plan D4): a forfeit while an abandon is active is refused ABANDONED_SETTLE_OR_VOID — even once the abandon is settled, above ALREADY_DECIDED; void the abandon and the forfeit is a retirement (a walkover there is the wrong phase); every sport", () => {
    let checked = 0;
    const sports = forEachSport(({ key }) => {
      const run = (actions: Action[]): BracketExpect => expectBracketFinish({ ...base, sport: key, play: LIVE, actions, hasLoserLine: true });
      expect(run([{ kind: "abandon" }, fo("away", "retired")]), key).toEqual({ status: "abandoned", advances: null, refused: [{ index: 1, code: "ABANDONED_SETTLE_OR_VOID" }] });
      expect(refusedAt(run([{ kind: "abandon" }, { kind: "settle", winner: "home", method: "organiser", by: "organiser" }, fo("away", "retired")]), 2), key).toBe("ABANDONED_SETTLE_OR_VOID");
      expect(run([{ kind: "abandon" }, { kind: "void-last" }, fo("away", "retired")]), key).toEqual(forfeitWin("home", "retired"));
      expect(refusedAt(run([{ kind: "abandon" }, { kind: "void-last" }, fo("away", "walkover")]), 2), key).toBe(key === CHESS ? undefined : "FORFEIT_REASON_WRONG_PHASE");
      checked++;
    });
    expect(sports).toBe(11);
    expect(checked).toBe(11);
  });
});

describe("bracket-finish W2b transitions (TEST-STRATEGY rule 1: a second call, a void, a refused write, another sport)", () => {
  it("a void of a forfeit restores the fixture, and a different forfeit after it is accepted; a refused forfeit writes nothing", () => {
    // single-sport: football reads the cross-sport rows alone; the W2b walk below holds every sport
    const fb = (play: PlayResult, actions: Action[]): BracketExpect => expectBracketFinish({ ...base, sport: "football", play, actions, hasLoserLine: true });
    expect(fb(NONE, [fo("away", "walkover"), { kind: "void-last" }])).toEqual({ status: "scheduled", advances: null, refused: [] });
    expect(fb(NONE, [fo("away", "walkover"), { kind: "void-last" }, fo("home", "walkover")])).toEqual(forfeitWin("away", "walkover"));
    expect(fb(NONE, [fo("both", "walkover"), { kind: "void-last" }])).toEqual({ status: "scheduled", advances: null, refused: [] });
    // a refused forfeit leaves no action for a void to undo
    expect(() => fb(NONE, [fo("away", "retired"), { kind: "void-last" }])).toThrow(OUT_OF_SCOPE["void-nothing"]);
    expect(fb(NONE, [fo("away", "retired"), fo("away", "walkover")])).toEqual({ ...forfeitWin("home", "walkover"), refused: [{ index: 0, code: "FORFEIT_REASON_WRONG_PHASE" }] });
  });

  it("a second call answers the same", () => {
    const c: BracketCase = { ...base, play: LIVE, actions: [fo("away", "retired"), { kind: "finalize" }], deadSeats: [] };
    expect(expectBracketFinish(c)).toEqual(expectBracketFinish(c));
    expect(expectBracketFinish(c).status).toBe("finalized");
  });
});

// ── W2b: the rows bracket-finish covers, read from Appendix A ─────────────────────────────────────────────────────────

const W2B_ROWS = ["X-RS-1", "X-RS-3", "X-DW-1", "X-DW-2", "X-DW-3", "X-AB-4", "X-WD-1", "X-WD-2", "X-WD-3", "X-WD-4", "X-WD-5", "X-DE-1", "BG-DW-1", "BG-WO-2", "BG-WO-3"];
const OWN_TITLES = (() => {
  const text = readFileSync(fileURLToPath(import.meta.url), "utf8");
  return [...text.matchAll(/\b(?:it|describe)\(\s*(["'`])((?:(?!\1).)*)\1/g)].map((m) => m[2] ?? "");
})();

describe("bracket-finish W2b rows (Appendix A)", () => {
  it("the family cites each W2b bracket row: every one an Appendix A row, signed, and named in a test title of this file", () => {
    const appendix = new Map(readAppendixA().rows.map((r) => [r.id, r]));
    let cited = 0;
    for (const id of W2B_ROWS) {
      expect(bracketFinish.rows, id).toContain(id);
      expect(appendix.get(id)?.status, `${id} is no Appendix A row`).toMatch(/^signed \d+ \d{4}-\d{2}-\d{2}$/);
      expect(OWN_TITLES.some((t) => new RegExp(`(^|[^A-Z0-9-])${id}([^0-9]|$)`).test(t)), `${id}: no test title names it`).toBe(true);
      cited++;
    }
    expect(cited).toBe(15);
    // and the amendment is answered: X-BR-1's "a win or a double walkover"
    expect(readAppendixA().amendments).toContain("X-BR-1 (amend)");
    expect(OWN_TITLES.some((t) => t.includes("X-BR-1 (amend)"))).toBe(true);
  });
});

// ── W2b rule 10: every forfeit sequence up to W2B_DEPTH, invariants after every step ─────────────────────────────────
// A separate, smaller walk than W2a's (which is unchanged): the W2b actions are forfeits, so its alphabet is the forfeit
// writes plus the W2a actions they interact with, its roots add a match under way, the chess double forfeit, a missing
// next match and the dead seats. Every expected answer is restated from the rows — never read off the family.

const W2B_PLAYS: readonly PlayResult[] = [NONE, STARTED, LIVE, { kind: "win", winner: "away" }, DRAW, HELD, { kind: "double_walkover" }];
const W2B_ALPHABET: readonly Action[] = [
  fo("away", "walkover"),
  fo("home", "retired"),
  fo("home", "withdrew", "cascade"),
  fo("away", "withdrew", "organiser"),
  fo("both", "walkover"),
  fo("both", "retired", "cascade"),
  fo("home", "walkover", "device"),
  { kind: "abandon" },
  { kind: "settle", winner: "away", method: "lot", by: "organiser" },
  { kind: "tiebreak", rung: "rapid", winner: "home" },
  { kind: "void-last" },
  { kind: "finalize" },
];
const W2B_DEPTH = 3;
const W2B_NODES_PER_ROOT = Array.from({ length: W2B_DEPTH + 1 }, (_, k) => W2B_ALPHABET.length ** k).reduce((a, b) => a + b, 0);
const W2B_ROOT_SHAPES = W2B_PLAYS.length * 2 * 2 + 3 * 2 * 2; // plays × loser line × next match, + dead seats {home, away, both} × the same
const W2B_MAX_NODES = SPORT_COUNT * W2B_ROOT_SHAPES * W2B_NODES_PER_ROOT;
const W2B_BUDGET_MS = Math.max(5_000, W2B_MAX_NODES * PER_NODE_MS * 5);
const W2B_CODES = ["SETTLE_NOT_APPLICABLE", "TIEBREAK_NOT_APPLICABLE", "FORBIDDEN", "LEVEL_RESULT_IN_BRACKET", "INVALID_EVENT", "DOUBLE_WALKOVER_NO_NEXT_MATCH", "ABANDONED_SETTLE_OR_VOID", "ALREADY_DECIDED", "FORFEIT_REASON_WRONG_PHASE"] as const;
const FORFEIT_METHODS = new Set<string>(FORFEIT_REASONS);

/** What the rows say a forfeit write gets, from the case and the parent's OBSERVABLE status alone: the code it is
 *  refused with, or "accepted". The order is the server's then the kernel's: the organiser gate (X-RS-3), the strict
 *  schema (D3 R1), the cascade-only reason (PF-2), the feed graph (D19 / X-DW-3); then the abandon guard (D4 / X-AB-4),
 *  guarantee 4 with the withdrawal admission (PF-1 / X-WD-1), the phase guard (D3 R2-R5). */
function forfeitAnswer(c: BracketCase, a: Extract<Action, { kind: "forfeit" }>, parent: BracketExpect, abandonActive: boolean): RefusalCode | "accepted" {
  if (a.by === "scorer" || a.by === "device") return "FORBIDDEN";
  if (a.offender === "both" && a.reason !== "walkover") return "INVALID_EVENT";
  if (a.reason === "withdrew" && a.by !== "cascade") return "INVALID_EVENT";
  if (a.offender === "both" && c.hasNextMatch === false && !c.hasLoserLine && c.stageKind !== "ladder") return "DOUBLE_WALKOVER_NO_NEXT_MATCH";
  if (abandonActive) return "ABANDONED_SETTLE_OR_VOID"; // D4: an unvoided abandon in the ledger, settled or not
  if (parent.status === "decided" || parent.status === "forfeited") return "ALREADY_DECIDED";
  if (parent.status === "needs_decision") return a.reason === "withdrew" && a.offender !== "both" ? "accepted" : "ALREADY_DECIDED";
  const chess = c.sport === CHESS;
  if (parent.status === "in_play") {
    const tiebreakPhase = chess && c.play.kind === "level" && c.play.as === DRAWN;
    if (tiebreakPhase) return a.offender === "both" ? "FORFEIT_REASON_WRONG_PHASE" : "accepted"; // R3; BG-WO-3
    // Ruling 113: a retirement after a bare Start is before play (nobody retires from a match never played) — except in
    // chess, whose Start is play (ruling 118)
    if (a.reason === "retired" && c.play.kind === "started" && !chess) return "FORFEIT_REASON_WRONG_PHASE";
    // R2 (chess: FIDE 6.7.1) — ruling 112: a walkover after a bare Start is still before play; R4/R5 admit
    return a.reason === "walkover" && !chess && c.play.kind !== "started" ? "FORFEIT_REASON_WRONG_PHASE" : "accepted";
  }
  // scheduled: phase pre
  return a.reason === "retired" || a.reason === "disqualified" ? "FORFEIT_REASON_WRONG_PHASE" : "accepted"; // R4; R2/R5 admit
}

/** RB6-F1, F2, F4, F11; X-DE-1 as amended, X-DE-13, X-DE-14 — typed here, not read off the family: a forfeit's loser is seated on a loser edge only on a
 *  double elimination's WB fixture that has one, and only for a walkover or a retirement; withdrew and disqualified leave the stage, and every other kind keeps X-DE-1. */
const SEATED_BY_REASON: Readonly<Record<string, boolean>> = { walkover: true, retired: true, withdrew: false, disqualified: false };
const forfeitSeatsLoser = (c: BracketCase, reason: string): boolean => c.stageKind === "double_elim" && c.hasLoserLine && SEATED_BY_REASON[reason] === true;

type W2bTally = Tally & { forfeits: number; accepted: number; doubles: number; settledAbandons: number; seated: number; unseated: number };

/** `ledger` is the standing (accepted, unvoided) actions, parallel to `standing`: D4 reads an active abandon from the
 *  ledger, which the observable status hides once a settle decides the fixture. */
function walkW2b(c: BracketCase, parent: BracketExpect, standing: readonly Snap[], ledger: readonly Action[], t: W2bTally, alphabet: readonly Action[] = W2B_ALPHABET, depth: number = W2B_DEPTH): void {
  if (c.actions.length === depth) return;
  for (const a of alphabet) {
    const next: BracketCase = { ...c, actions: [...c.actions, a] };
    const i = next.actions.length - 1;
    const abandonActive = ledger.some((x) => x.kind === "abandon");
    t.nodes++;
    let n: BracketExpect;
    try {
      n = expectBracketFinish(next);
    } catch (e) {
      // unanswered: only the W2a reasons, each from the parent's observable state (the W2a walk proves them in full)
      if (e instanceof OutOfScope) t.outOfScope.add(e.reason);
      else if (e instanceof RuledOut) t.ruledOut.add(e.reason);
      else { fail(t, next, `threw ${String(e)}`); continue; }
      const ok = (e instanceof RuledOut && e.reason === "tiebreak-not-chess" && a.kind === "tiebreak" && c.sport !== CHESS)
        || (e instanceof OutOfScope && ((e.reason === "after-finalize" && parent.status === "finalized")
          || (e.reason === "abandon-decided" && a.kind === "abandon" && !abandonActive && (parent.status === "decided" || parent.status === "forfeited"))
          || (e.reason === "abandon-twice" && a.kind === "abandon" && abandonActive)
          || (e.reason === "void-nothing" && a.kind === "void-last" && standing.length === 0)
          || (e.reason === "finalize-unplayed" && a.kind === "finalize" && (parent.status === "scheduled" || (parent.status === "in_play" && (c.play.kind === "in_progress" || c.play.kind === "started"))))));
      if (!ok) fail(t, next, `unanswered (${e.reason}) where the parent (${parent.status}) owes an answer`);
      continue;
    }
    if (parent.status === "finalized") fail(t, next, "answered after finalize");
    if (!same(expectBracketFinish(next), n)) fail(t, next, "a second call answered differently");
    if (!same(n.refused.slice(0, parent.refused.length), parent.refused)) fail(t, next, "the refusals are not the parent's plus this step's");
    const added = n.refused.length - parent.refused.length;
    if (added < 0 || added > 1) fail(t, next, `refusals grew by ${added}`);
    const code = added === 1 ? n.refused[n.refused.length - 1]?.code : undefined;
    if (added === 1 && n.refused[n.refused.length - 1]?.index !== i) fail(t, next, "the new refusal is not at this step");
    if (code !== undefined) {
      t.codes.add(code);
      if (!(W2B_CODES as readonly string[]).includes(code)) fail(t, next, `refusal code ${code} is not spec §7's`);
      if (!same(snap(n), snap(parent))) fail(t, next, "a refused action changed the fixture (a refusal writes nothing)");
      t.noops++;
    }
    let nextStanding = standing;
    let nextLedger = ledger;
    if (code === undefined && a.kind === "void-last") {
      const top = standing[standing.length - 1];
      if (top === undefined || !same(snap(n), top)) fail(t, next, "a void did not restore the state before the action it undid");
      nextStanding = standing.slice(0, -1);
      nextLedger = ledger.slice(0, -1);
      t.voids++;
    } else if (code === undefined) {
      nextStanding = [...standing, snap(parent)];
      nextLedger = [...ledger, a];
    }
    if (a.kind === "forfeit") {
      t.forfeits++;
      if (abandonActive && parent.status === "decided") t.settledAbandons++;
      const want = forfeitAnswer(next, a, parent, abandonActive);
      if ((code ?? "accepted") !== want) fail(t, next, `a forfeit on ${parent.status} answered ${code ?? "accepted"}, the rows say ${want}`);
      if (want === "accepted") {
        t.accepted++;
        const seats = a.offender !== "both" && forfeitSeatsLoser(next, a.reason);
        const expected = a.offender === "both" ? { status: "forfeited", advances: null } : { status: "forfeited", advances: { winner: otherSide(a.offender), loser: seats ? a.offender : null, method: a.reason } };
        if (a.offender === "both") t.doubles++;
        else if (seats) t.seated++;
        else t.unseated++;
        if (!same(snap(n), expected)) fail(t, next, `an accepted forfeit gave ${JSON.stringify(snap(n))}`); // X-DE-1 as amended: the loser is seated only where forfeitSeatsLoser says
      }
    }
    // a forfeited fixture is final: a settle, a tie-break and a finalize answer it as decided
    if (parent.status === "forfeited") {
      if (a.kind === "settle" && a.by === "organiser" && code !== "SETTLE_NOT_APPLICABLE") fail(t, next, "a settle on a forfeited fixture was not refused");
      if (a.kind === "tiebreak" && code !== "TIEBREAK_NOT_APPLICABLE") fail(t, next, "a tie-break on a forfeited fixture was not refused");
      if (a.kind === "finalize" && !(n.status === "finalized" && same(n.advances, parent.advances))) fail(t, next, "finalize of a forfeited fixture did not finalize it as it stood");
    }
    // X-BR-1 as amended: somebody advances only from a win (play, a decider, settle or a forfeit), and a forfeit's
    // loser is never seated (X-DE-1); a forfeited fixture advances the forfeit's winner or nobody (a double walkover)
    const byForfeit = n.advances !== null && FORFEIT_METHODS.has(n.advances.method);
    if (n.status === "decided" && (n.advances === null || byForfeit)) fail(t, next, `decided with ${JSON.stringify(n.advances)}`);
    if (n.status === "forfeited" && n.advances !== null && !byForfeit) fail(t, next, `forfeited with ${JSON.stringify(n.advances)}`);
    if (n.advances !== null && !byForfeit && n.status !== "decided" && n.status !== "finalized") fail(t, next, `${n.status} with ${JSON.stringify(n.advances)}`);
    if (byForfeit && n.status !== "forfeited" && n.status !== "finalized") fail(t, next, `${n.status} with a forfeit's ${JSON.stringify(n.advances)}`);
    if (byForfeit && n.advances !== null && n.advances.loser !== null && !forfeitSeatsLoser(next, n.advances.method)) fail(t, next, "a forfeit loser was seated where the rows seat none (X-DE-1 as amended)");
    t.statuses.add(n.status);
    walkW2b(next, n, nextStanding, nextLedger, t, alphabet, depth);
  }
}

/** The W2b root shapes: every play result × loser line × next match, then the dead seats {home, away, both} × the same. */
function w2bShapes(): Omit<BracketCase, "actions" | "sport" | "stageKind">[] {
  const shapes: Omit<BracketCase, "actions" | "sport" | "stageKind">[] = [];
  for (const hasLoserLine of [false, true]) {
    for (const hasNextMatch of [true, false]) {
      for (const play of W2B_PLAYS) shapes.push({ play, hasLoserLine, hasNextMatch });
      for (const deadSeats of [["home"], ["away"], ["home", "away"]] as Side[][]) shapes.push({ play: NONE, hasLoserLine, hasNextMatch, deadSeats });
    }
  }
  return shapes;
}

describe("bracket-finish W2b, rule 10: every forfeit sequence up to W2B_DEPTH actions, every registered sport, every root shape", () => {
  it(`invariants after every step (X-RS-1, X-RS-3, X-DW-1..3, X-AB-4, X-WD-1..5, X-DE-1, BG-DW-1, BG-WO-2, BG-WO-3; plan D3, D4, D19, PF-1, PF-2) — at most ${W2B_MAX_NODES} nodes`, () => {
    const t = { nodes: 0, failures: 0, first: [] as string[], statuses: new Set<string>(), codes: new Set<string>(), outOfScope: new Set<string>(), ruledOut: new Set<string>(), sticky: 0, voids: 0, noops: 0, settles: 0, tiebreaks: 0, finalizes: 0, forfeits: 0, accepted: 0, doubles: 0, settledAbandons: 0, seated: 0, unseated: 0 };
    let roots = 0;
    const rootThrows: string[] = [];
    const sports = forEachSport(({ key }) => {
      const shapes = w2bShapes();
      for (const shape of shapes) {
        const root: BracketCase = { ...shape, stageKind: "knockout", sport: key, actions: [] };
        roots++;
        t.nodes++;
        let e: BracketExpect;
        try { e = expectBracketFinish(root); } catch (err) {
          if (err instanceof RuledOut || err instanceof OutOfScope) { rootThrows.push(`${key} ${JSON.stringify(shape)} ${err.reason}`); continue; }
          throw err;
        }
        t.statuses.add(e.status);
        walkW2b(root, e, [], [], t);
      }
    });
    expect(t.failures, `${t.failures} invariant failure(s), the first:\n${t.first.join("\n")}`).toBe(0);
    expect(sports).toBe(SPORT_COUNT);
    expect(roots).toBe(SPORT_COUNT * W2B_ROOT_SHAPES);
    expect(t.nodes).toBeGreaterThan(roots);
    expect(t.nodes).toBeLessThanOrEqual(W2B_MAX_NODES);
    // anti-vacuity: every status and every code the W2b rows name was reached, and forfeits were both refused and accepted
    expect([...t.statuses].sort()).toEqual([...STATUSES, "forfeited"].sort());
    expect([...t.codes].sort()).toEqual([...W2B_CODES].sort());
    expect(t.forfeits).toBeGreaterThan(0);
    expect(t.accepted).toBeGreaterThan(0);
    expect(t.accepted).toBeLessThan(t.forfeits);
    expect(t.doubles).toBeGreaterThan(0);
    expect(t.settledAbandons).toBeGreaterThan(0); // D4 above guarantee 4: a forfeit over a SETTLED abandon was walked
    // rooted at a knockout, an accepted forfeit never seats a loser (X-DE-1) — and the accepted ones are not all double walkovers
    expect(t.seated).toBe(0);
    expect(t.unseated).toBeGreaterThan(0);
    expect(t.voids).toBeGreaterThan(0);
    // the roots the rows exclude, typed: every non-chess double walkover by play (BG-DW-1), every carrom draw (CA-KO-1),
    // and every vacant title (X-DW-3 / W4): two dead seats, or a chess double forfeit, with no next match and no loser line
    const want: string[] = [];
    forEachSport(({ key }) => {
      for (const hasLoserLine of [false, true]) for (const hasNextMatch of [true, false]) {
        if (key !== CHESS) want.push(`${key} double-walkover-play-not-chess`);
        if (key === "carrom") want.push(`${key} carrom-level`);
        if (!hasLoserLine && !hasNextMatch) want.push(`${key} vacant-title`);
        if (!hasLoserLine && !hasNextMatch && key === CHESS) want.push(`${key} vacant-title`);
      }
    });
    expect(rootThrows.map((r) => `${r.split(" ")[0]} ${r.split(" ").at(-1)}`).sort()).toEqual(want.sort());
  }, W2B_BUDGET_MS);
});

// ══ W6 app PR B, Task 1: the double elimination (rulebook-W6-double-elim.md §6, §7, §9, §10; rows X-DE-10..X-DE-15, X-FR-6..X-FR-9, X-CH-9, X-CH-10) ═
// Every expected value is typed from the rulebook's tables and sentences (the place tables of §10, RB6-G11's conjunction, RB6-F1..F11,
// RB6-R10's worked cases), never read off the family and never from the engine or the app (R8). Each sweep reports what it examined.

const W6_TITLES = (() => {
  const own = (file: string): string[] => [...readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8").matchAll(/\b(?:it|describe)\(\s*(["'`])((?:(?!\1).)*)\1/g)].map((m) => m[2] ?? "");
  return [...own("./bracket-finish.test.ts"), ...own("./bracket-progression.test.ts")];
})();

/** The `.reason` a W6 call is refused with (M3): the class alone does not say WHICH rulebook row refuses, and a refusal for the wrong
 *  reason is a different defect. "(did not throw)" is a failing answer, never a pass. */
function refusedWith(call: () => unknown): string {
  try {
    call();
  } catch (e) {
    if (e instanceof DoubleElimRuledOut || e instanceof RuledOut) return e.reason;
    throw e;
  }
  return "(did not throw)";
}

describe("bracket-finish W6: the rows the double-elimination oracle cites (design §6.4)", () => {
  it("the family cites each W6 row: every one a signed row of the installed table and named in a test title of the family's test files", () => {
    const installed = readRuleRows();
    let cited = 0;
    for (const id of W6_ROWS) {
      expect(bracketFinish.rows, id).toContain(id);
      expect(rowById(installed, id).status, id).toMatch(/^signed \d+ \d{4}-\d{2}-\d{2}$/);
      expect(W6_TITLES.some((t) => new RegExp(`(^|[^A-Z0-9-])${id}([^0-9]|$)`).test(t)), `${id}: no test title names it`).toBe(true);
      cited++;
    }
    expect(cited).toBe(19);
    expect(new Set(bracketFinish.rows).size).toBe(bracketFinish.rows.length);
  });

  it("X-DE-7 / X-DE-8 the dead-seat table, exported beside the family: a bye's loser seat is dead from the draw, so on a frame of 8 the lines that hold no time or court number the byes (n = 5, 6, 7)", () => {
    // RB6-B3: "On a frame of 8 the number of LB lines with a dead seat is the number of byes: 3 at n=5, 2 at n=6, 1 at n=7."
    // RB6-B2 / the §5 examples: n=7 LB 1.1 is a bye line; n=6 both LB round-1 lines are byes; n=5 LB 1.1 is a bye, LB 1.2 is void, LB 2.2 is a bye.
    expect(doubleElimDeadLines(7)).toEqual([{ round: 1, game: 1, dead: 1 }]);
    expect(doubleElimDeadLines(6)).toEqual([{ round: 1, game: 1, dead: 1 }, { round: 1, game: 2, dead: 1 }]);
    expect(doubleElimDeadLines(5)).toEqual([{ round: 1, game: 1, dead: 1 }, { round: 1, game: 2, dead: 2 }, { round: 2, game: 2, dead: 1 }]);
    expect(doubleElimDeadLines(8)).toEqual([]); // a full frame has no bye, hence no dead seat (the empty case)
    let counted = 0;
    for (const [n, byes] of [[5, 3], [6, 2], [7, 1]] as const) {
      expect(doubleElimDeadLines(n).length, `n=${n}`).toBe(byes);
      counted++;
    }
    expect(counted).toBe(3);
  });
});

describe("bracket-finish W6: is the reset owed (RB6-G4..G11; rows X-DE-10, X-DE-11, X-DE-12, X-DE-15, X-CH-9, X-CH-10)", () => {
  /**
   * RB6-G11's four facts about GF1, one record per state, typed from the row's own list of "every other settled state": the WB
   * champion won; joint winners (RB6-C5); a vacant title (RB6-C4); a walkover over a finalist who is out of the stage (RB6-C2);
   * settled with no loser because a double walkover in the WB final left no WB champion (RB6-F7).
   */
  const FACTS: Readonly<Record<Gf1State, { settledWithWinner: boolean; winnerIsLb: boolean; hasLoser: boolean; loserStillIn: boolean }>> = {
    unsettled: { settledWithWinner: false, winnerIsLb: false, hasLoser: false, loserStillIn: false },
    wb_won: { settledWithWinner: true, winnerIsLb: false, hasLoser: true, loserStillIn: true },
    lb_won: { settledWithWinner: true, winnerIsLb: true, hasLoser: true, loserStillIn: true },
    joint: { settledWithWinner: false, winnerIsLb: false, hasLoser: false, loserStillIn: false }, // two winners: no winner, no loser
    vacant: { settledWithWinner: false, winnerIsLb: false, hasLoser: false, loserStillIn: false }, // nobody won
    walkover_over_out_finalist: { settledWithWinner: true, winnerIsLb: true, hasLoser: true, loserStillIn: false }, // the LB champion's walkover over an out WB champion: the one reading that only the last clause blocks
    bye_no_wb_champion: { settledWithWinner: true, winnerIsLb: true, hasLoser: false, loserStillIn: false },
  };
  const owedByRow = (setting: ResetSetting, g: Gf1State): boolean => {
    const f = FACTS[g];
    return setting === "reset_if_needed" && f.settledWithWinner && f.winnerIsLb && f.hasLoser && f.loserStillIn;
  };

  it("X-DE-11 reset owed, every GF1 state × both settings", () => {
    // differential: reading "reset owed" as "the setting is reset if needed" alone owes it in all 7 GF1 states; RB6-G11's four-clause conjunction owes it in exactly one (lb_won)
    expect([...GF1_STATES].sort()).toEqual(Object.keys(FACTS).sort()); // the state list is the rulebook's seven
    expect(GF1_STATES.length).toBe(7);
    expect([...RESET_SETTINGS]).toEqual(["reset_if_needed", "single_match"]);
    let rows = 0;
    let owed = 0;
    for (const setting of RESET_SETTINGS) {
      for (const g of GF1_STATES) {
        expect(resetOwedRB6(setting, g), `${setting} × ${g}`).toBe(owedByRow(setting, g));
        if (resetOwedRB6(setting, g)) owed++;
        rows++;
      }
    }
    expect(rows).toBe(14);
    // "true only for (reset_if_needed, lb_won)" — stated beside the conjunction, so the table cannot drift to a different set unseen
    expect(owed).toBe(1);
    expect(resetOwedRB6("reset_if_needed", "lb_won")).toBe(true);
  });

  it("X-DE-10 the LB champion must win twice under reset if needed; a single match is decided by GF1, whoever wins it (no state owes a reset)", () => {
    // differential: a reading that owes the reset after ANY GF1 result (the WB champion's win included) would answer true for wb_won; the rows answer false
    for (const g of GF1_STATES) expect(resetOwedRB6("single_match", g), `single_match × ${g}`).toBe(false);
    expect(GF1_STATES.filter((g) => resetOwedRB6("reset_if_needed", g))).toEqual(["lb_won"]);
    // before GF1 is decided the reset is "if needed", never owed (RB6-G8)
    expect(resetOwedRB6("reset_if_needed", "unsettled")).toBe(false);
  });

  it("X-DE-15 a forfeit in GF1: by the WB champion it earns the reset, by the LB champion it ends the stage, and a forfeit in the reset is the second loss — every side × every reason", () => {
    // differential: today every GF1 forfeit is a plain "out" (loserDropsRB6's old GF lane), which strands the reset the WB champion's forfeit earns
    // RB6-F9 / RB6-F4: a walkover forfeit, a retirement (RB6-F11) and the legacy forfeit win are one loss and the forfeiter stays in the stage;
    // withdrew and disqualified take the forfeiter out of the stage at once, so GF1 is a walkover over an out finalist (RB6-C2).
    const REASONS: readonly LoserReason[] = ["walkover", "retired", "disqualified", "withdrew", "legacy_forfeit_win"];
    const WANT: Readonly<Record<"wb_champion" | "lb_champion", Readonly<Record<string, Gf1State>>>> = {
      wb_champion: { walkover: "lb_won", retired: "lb_won", legacy_forfeit_win: "lb_won", withdrew: "walkover_over_out_finalist", disqualified: "walkover_over_out_finalist" },
      lb_champion: { walkover: "wb_won", retired: "wb_won", legacy_forfeit_win: "wb_won", withdrew: "walkover_over_out_finalist", disqualified: "walkover_over_out_finalist" },
    };
    let cases = 0;
    let reset = 0;
    for (const by of ["wb_champion", "lb_champion"] as const) {
      for (const reason of REASONS) {
        const state = gf1AfterForfeitRB6(by, reason as Exclude<LoserReason, "played">);
        expect(state, `${by} × ${reason}`).toBe(WANT[by][reason]);
        for (const setting of RESET_SETTINGS) {
          // owed exactly when the WB champion forfeits GF1 and stays in the stage, under reset if needed
          const wantOwed = setting === "reset_if_needed" && by === "wb_champion" && !["withdrew", "disqualified"].includes(reason);
          expect(resetOwedRB6(setting, state), `${setting} × ${by} × ${reason}`).toBe(wantOwed);
          if (wantOwed) reset++;
        }
        cases++;
      }
    }
    expect(cases).toBe(10);
    expect(reset).toBe(3);
    // a forfeit in the reset is the forfeiter's second loss: out, whatever the reason (RB6-F10)
    let resetRows = 0;
    for (const reason of [...REASONS, "played"] as const) {
      expect(loserDropsRB6("double_elim", "RESET", reason), `reset × ${reason}`).toBe("out");
      resetRows++;
    }
    expect(resetRows).toBe(6);
    // M1: GF1 is not a lane of loserDropsRB6 — the answer depends on WHICH finalist forfeits (RB6-F9), so asking by reason alone is refused, and gf1AfterForfeitRB6 answers
    expect(refusedWith(() => loserDropsRB6("double_elim", "GF1" as never, "walkover"))).toBe("grand-final-lane"); // differential: today every reason answered "out", wrong for the WB champion who stays (RB6-F9)
    expect(refusedWith(() => gf1AfterForfeitRB6("wb_champion", "played" as never))).toBe("forfeit-reason");
  });

  it("X-DE-12 an earned reset cannot be voided: the stage is complete only when it is decided, walked over or settled; a GF1 correction that changes its winner after the reset started is refused", () => {
    // differential: completing the stage at GF1 alone (ignoring the reset) answers true for lb_won × unplayed; the stage is not complete there
    const RESET_STATES = ["unplayed", "decided", "walked_over", "settled"] as const;
    let rows = 0;
    for (const g of GF1_STATES) {
      for (const setting of RESET_SETTINGS) {
        const owed = owedByRow(setting, g);
        for (const reset of RESET_STATES) {
          // RB6-G6: a reset that is not owed does not exist, so it is never played, walked over or settled — that position is refused by name
          if (!owed && reset !== "unplayed") {
            expect(refusedWith(() => stageCompleteRB6(setting, g, reset)), `${setting} × ${g} × ${reset}`).toBe("reset-not-owed");
          } else {
            // RB6-G10: complete when GF1 is decided and no reset is owed, or when the reset is decided, walked over (RB6-C3) or settled (RB6-C5)
            const want = g === "unsettled" ? false : owed ? reset !== "unplayed" : true;
            expect(stageCompleteRB6(setting, g, reset), `${setting} × ${g} × ${reset}`).toBe(want);
          }
          rows++;
        }
      }
    }
    expect(rows).toBe(7 * 2 * 4);
    // the one stage position that is open BECAUSE of the reset: GF1 won by the LB champion, the reset still unplayed
    expect(stageCompleteRB6("reset_if_needed", "lb_won", "unplayed")).toBe(false);
    expect(stageCompleteRB6("single_match", "lb_won", "unplayed")).toBe(true);
    expect(stageCompleteRB6("reset_if_needed", "wb_won", "unplayed")).toBe(true); // RB6-G6: the reset does not exist
    // RB6-G9: refused exactly when the reset has started and the correction changes GF1's winner
    let corrections = 0;
    for (const started of [false, true]) {
      for (const changes of [false, true]) {
        expect(gf1CorrectionRefusedRB6("reset_if_needed", "lb_won", started, changes), `started ${started} changes ${changes}`).toBe(started && changes);
        corrections++;
      }
    }
    expect(corrections).toBe(4);
    // a reset that has not been earned cannot have started
    expect(refusedWith(() => gf1CorrectionRefusedRB6("reset_if_needed", "wb_won", true, true))).toBe("reset-not-owed");
    expect(refusedWith(() => gf1CorrectionRefusedRB6("single_match", "lb_won", true, false))).toBe("reset-not-owed");
  });

  it("X-CH-9 one finalist out before GF1 is a walkover with no reset, whichever side is out and whichever setting; a walkover reset completes the stage (RB6-C2, C3)", () => {
    let cases = 0;
    for (const setting of RESET_SETTINGS) {
      expect(resetOwedRB6(setting, "walkover_over_out_finalist"), setting).toBe(false);
      expect(stageCompleteRB6(setting, "walkover_over_out_finalist", "unplayed"), setting).toBe(true);
      cases++;
    }
    expect(cases).toBe(2);
    // between GF1 and an earned reset: the reset is a walkover and the stage is complete
    expect(stageCompleteRB6("reset_if_needed", "lb_won", "walked_over")).toBe(true);
  });

  it("X-CH-10 declare joint winners: on GF1 no reset exists; on an earned reset it settles the reset and the stage completes (RB6-C5)", () => {
    for (const setting of RESET_SETTINGS) expect(resetOwedRB6(setting, "joint"), setting).toBe(false);
    expect(stageCompleteRB6("reset_if_needed", "joint", "unplayed")).toBe(true);
    // undone on GF1: it is "if needed" again, not complete
    expect(stageCompleteRB6("reset_if_needed", "unsettled", "unplayed")).toBe(false);
    // declared on an earned reset: settled, complete
    expect(stageCompleteRB6("reset_if_needed", "lb_won", "settled")).toBe(true);
  });
});

describe("bracket-finish W6: forfeit seating by reason (RB6-F1..F11; rows X-DE-1, X-DE-13, X-DE-14, X-DW-2)", () => {
  const REASONS: readonly LoserReason[] = ["walkover", "retired", "disqualified", "withdrew", "legacy_forfeit_win", "played"];

  it("X-DE-13 / X-DE-14 forfeit seating by reason", () => {
    // RB6-F1, F2, F11: a forfeit, a no-show, an organiser's award and a retirement are one loss — in the WB the side drops; RB6-F4: withdrew and disqualified never drop;
    // RB6-F3: a side already in the LB is out at its second loss; RB6-F10: so is the reset's loser. X-DE-1 as amended keeps a knockout's third-place edge for "out".
    // The legacy forfeit win (a forfeit stored before W2b, no reason) drops in the WB like a walkover award: design call 8 (§4.4 lines 587-590, §6.4 line 1069).
    const DOUBLE: Readonly<Record<"WB" | "LB" | "RESET", Readonly<Record<LoserReason, "drops" | "out">>>> = {
      WB: { walkover: "drops", retired: "drops", legacy_forfeit_win: "drops", withdrew: "out", disqualified: "out", played: "drops" },
      LB: { walkover: "out", retired: "out", legacy_forfeit_win: "out", withdrew: "out", disqualified: "out", played: "out" },
      RESET: { walkover: "out", retired: "out", legacy_forfeit_win: "out", withdrew: "out", disqualified: "out", played: "out" },
    };
    let rows = 0;
    let drops = 0;
    for (const lane of ["WB", "LB", "RESET"] as const) {
      for (const reason of REASONS) {
        const got = loserDropsRB6("double_elim", lane, reason);
        // differential: before W6 every forfeit loser was out in a double elimination too (X-DE-1 as released); a walkover or a retirement now drops
        expect(got, `double_elim × ${lane} × ${reason}${reason === "legacy_forfeit_win" ? " (design call 8: the legacy chess forfeit is one loss too)" : ""}`).toBe(DOUBLE[lane][reason]);
        if (DOUBLE[lane][reason] === "drops") drops++;
        rows++;
      }
    }
    expect(rows).toBe(3 * 6);
    expect(drops).toBe(4); // WB × {walkover, retired, legacy_forfeit_win, played}
    // a knockout's (or stepladder's, page playoff's, ladder's) third-place edge: a loss from play is seated, every forfeit reason stays out
    const others = BRACKET_STAGE_KINDS.filter((k) => k !== "double_elim");
    expect(others.length).toBe(BRACKET_STAGE_KINDS.length - 1);
    expect(others).toContain("knockout"); // a vacuous filter would loop over nothing
    for (const kind of others) {
      for (const reason of REASONS) {
        expect(loserDropsRB6(kind, "WB", reason), `${kind} × WB × ${reason}`).toBe(reason === "played" ? "drops" : "out");
        rows++;
      }
    }
    expect(rows).toBe(3 * 6 + others.length * 6); // the product of the axes: 3 lanes × 6 reasons, and every other bracket kind × its one lane × 6 reasons
    // what is not a lane of the kind, the grand final, and what is not a bracket, are each refused by NAME (M3)
    for (const kind of others) {
      expect(refusedWith(() => loserDropsRB6(kind, "LB", "played")), `${kind} × LB`).toBe("lane-not-in-kind");
      expect(refusedWith(() => loserDropsRB6(kind, "RESET", "walkover")), `${kind} × RESET`).toBe("lane-not-in-kind");
      expect(refusedWith(() => loserDropsRB6(kind, "GF1" as never, "walkover")), `${kind} × GF1`).toBe("grand-final-lane");
    }
    expect(refusedWith(() => loserDropsRB6("league", "WB", "played"))).toBe("not-bracket");
  });

  it("X-DE-13 / X-DE-14 the family's own fixture answer follows the table, every sport and every bracket kind, both offender sides: a walkover or a retirement seats a double elimination's loser on the WB loser edge, withdrew and disqualified never do, and no other kind's edge ever does", () => {
    // [reason, the match it is written on, is the loser seated in a DOUBLE ELIMINATION?] — a walkover is judged before play, a retirement and a disqualification in play, the cascade's withdrawal any time.
    // Typed from RB6-F1, F2, F4, F11 and X-DE-1 as amended; the seat is the same for every other bracket kind: never (ruling 294 names the double elimination only).
    const WRITES: readonly (readonly [PlayResult, "walkover" | "retired" | "withdrew" | "disqualified", boolean])[] = [
      [NONE, "walkover", true],
      [LIVE, "retired", true],
      [NONE, "withdrew", false],
      [LIVE, "disqualified", false],
    ];
    let checked = 0;
    let seated = 0;
    const sports = forEachSport(({ key }) => {
      for (const kind of BRACKET_STAGE_KINDS) {
        for (const [play, reason, seatedInDouble] of WRITES) {
          for (const offender of ["home", "away"] as const) {
            const a = fo(offender, reason, reason === "withdrew" ? "cascade" : "organiser");
            const wantSeated = kind === "double_elim" && seatedInDouble;
            // differential: before W6 `expectBracketFinish` never seated a forfeit's loser, in any kind
            const got = expectBracketFinish({ stageKind: kind, sport: key, play, actions: [a], hasLoserLine: true });
            expect(got, `${key} ${kind} WB ${reason} by ${offender}`).toEqual({ status: "forfeited", advances: { winner: otherSide(offender), loser: wantSeated ? offender : null, method: reason }, refused: [] });
            if (wantSeated) seated++;
            // the LB (no loser line) has nowhere to seat anyone, in any kind
            expect(expectBracketFinish({ stageKind: kind, sport: key, play, actions: [a], hasLoserLine: false }).advances, `${key} ${kind} no loser line ${reason} by ${offender}`).toEqual({ winner: otherSide(offender), loser: null, method: reason });
            checked += 2;
          }
        }
      }
      // a dead seat's walkover is the generator's: the absent side was never an entrant, so nothing is seated whatever the kind (RB6-B5, F6)
      for (const dead of ["home", "away"] as const) {
        expect(expectBracketFinish({ stageKind: "double_elim", sport: key, play: NONE, actions: [], hasLoserLine: true, deadSeats: [dead] }).advances, `${key} dead ${dead}`).toEqual({ winner: otherSide(dead), loser: null, method: "walkover" });
        checked++;
      }
    });
    expect(sports).toBe(11);
    expect(BRACKET_STAGE_KINDS.length).toBeGreaterThan(1);
    expect(checked).toBe(11 * (BRACKET_STAGE_KINDS.length * 4 * 2 * 2 + 2));
    expect(seated).toBe(11 * 2 * 2); // double_elim × {walkover, retired} × both offender sides, every sport — and nothing in any other kind
  });

  it("X-DW-2 in double elimination neither side of a double walkover drops: the WB seat and the LB seat it feeds are dead, and the stage kind changes nothing about it", () => {
    let checked = 0;
    const sports = forEachSport(({ key }) => {
      const e = expectBracketFinish({ stageKind: "double_elim", sport: key, play: NONE, actions: [fo("both", "walkover")], hasLoserLine: true, hasNextMatch: true });
      expect(e, key).toEqual({ status: "forfeited", advances: null, refused: [] }); // nobody advances, nobody is seated (RB6-F5, F7)
      checked++;
    });
    expect(sports).toBe(11);
    expect(checked).toBe(11);
  });
});

// M4: the W2b walk above is rooted at a knockout; the double elimination's seating differs from it exactly where a forfeit's loser is seated, so the same
// walk is run again rooted at `double_elim` — a forfeit, then a void, then a different forfeit, then a finalize — with the seating expectation typed per
// reason (SEATED_BY_REASON), never read off the family. Everything else the W2b walk checks (the refusal order, void restoring the state, a second call
// answering the same, finalize keeping the forfeit's answer) holds for the new root too.
describe("bracket-finish W6: the forfeit sweep rooted at a double elimination (X-DE-1 as amended, X-DE-13, X-DE-14, X-DW-2; every sport, every root shape)", () => {
  const W6_ALPHABET: readonly Action[] = [
    fo("away", "walkover"),
    fo("home", "retired"),
    fo("home", "withdrew", "cascade"),
    fo("away", "disqualified"),
    fo("both", "walkover"),
    { kind: "void-last" },
    { kind: "finalize" },
  ];
  const W6_DEPTH = 3;
  const W6_NODES_PER_ROOT = Array.from({ length: W6_DEPTH + 1 }, (_, k) => W6_ALPHABET.length ** k).reduce((a, b) => a + b, 0);

  it("invariants after every step, with a forfeit's loser seated only on a WB fixture that has a loser edge, and only for a walkover or a retirement", () => {
    // differential: today the knockout-rooted walk above expects NO forfeit loser seated; rooted at double_elim that is wrong for a walkover and a retirement

    const t: W2bTally = { nodes: 0, failures: 0, first: [] as string[], statuses: new Set<string>(), codes: new Set<string>(), outOfScope: new Set<string>(), ruledOut: new Set<string>(), sticky: 0, voids: 0, noops: 0, settles: 0, tiebreaks: 0, finalizes: 0, forfeits: 0, accepted: 0, doubles: 0, settledAbandons: 0, seated: 0, unseated: 0 };
    let roots = 0;
    let walked = 0;
    let thrown = 0;
    const sports = forEachSport(({ key }) => {
      for (const shape of w2bShapes()) {
        const root: BracketCase = { ...shape, stageKind: "double_elim", sport: key, actions: [] };
        roots++;
        t.nodes++;
        let e: BracketExpect;
        try { e = expectBracketFinish(root); } catch (err) {
          if (err instanceof RuledOut || err instanceof OutOfScope) { thrown++; continue; } // the same roots the knockout walk refuses by name (a chess-only double walkover, a vacant title, a carrom level)
          throw err;
        }
        walked++;
        t.statuses.add(e.status);
        walkW2b(root, e, [], [], t, W6_ALPHABET, W6_DEPTH);
      }
    });
    expect(t.failures, `${t.failures} invariant failure(s), the first:\n${t.first.join("\n")}`).toBe(0);
    expect(sports).toBe(SPORT_COUNT);
    expect(roots).toBe(SPORT_COUNT * W2B_ROOT_SHAPES);
    expect(walked + thrown).toBe(roots);
    expect(walked).toBeGreaterThan(0);
    // the same roots are refused as under a knockout: the stage kind does not change which roots the rows exclude
    expect(thrown).toBeGreaterThan(0);
    expect(t.nodes).toBeGreaterThan(roots);
    expect(t.nodes).toBeLessThanOrEqual(roots * W6_NODES_PER_ROOT);
    // anti-vacuity: a forfeit was accepted both ways — a loser seated (walkover, retirement) and not (withdrew, disqualified), and a double walkover seated nobody
    expect(t.forfeits).toBeGreaterThan(0);
    expect(t.accepted).toBeGreaterThan(0);
    expect(t.seated).toBeGreaterThan(0);
    expect(t.unseated).toBeGreaterThan(0);
    expect(t.doubles).toBeGreaterThan(0);
    expect(t.voids).toBeGreaterThan(0);
  }, 120_000);

  it("a forfeit, then a void, then a different forfeit: each answer is the reason's own, and the void restores the fixture before it (every sport)", () => {
    let sequences = 0;
    const sports = forEachSport(({ key }) => {
      const at = (actions: Action[]): BracketExpect => expectBracketFinish({ stageKind: "double_elim", sport: key, play: NONE, actions, hasLoserLine: true });
      const root = at([]);
      expect(root, key).toEqual({ status: "scheduled", advances: null, refused: [] });
      const walkover = fo("away", "walkover");
      const withdrew = fo("home", "withdrew", "cascade");
      // walkover seats the loser (RB6-F1, X-DE-13); void restores the root; the cascade's withdrawal in its place seats nobody (RB6-F4); void; walkover again seats the loser again
      expect(at([walkover]).advances, `${key} walkover`).toEqual({ winner: "home", loser: "away", method: "walkover" });
      expect(at([walkover, { kind: "void-last" }]), `${key} walkover, void`).toEqual(root);
      expect(at([walkover, { kind: "void-last" }, withdrew]).advances, `${key} walkover, void, withdrew`).toEqual({ winner: "away", loser: null, method: "withdrew" });
      expect(at([walkover, { kind: "void-last" }, withdrew, { kind: "void-last" }]), `${key} ... void`).toEqual(root);
      expect(at([walkover, { kind: "void-last" }, withdrew, { kind: "void-last" }, walkover]).advances, `${key} ... walkover again`).toEqual({ winner: "home", loser: "away", method: "walkover" });
      sequences += 5;
    });
    expect(sports).toBe(11);
    expect(sequences).toBe(11 * 5);
  });
});

describe("bracket-finish W6: the full order of places (RB6-R1..R10; rows X-FR-6, X-FR-7, X-FR-8, X-FR-9, X-CH-9, X-CH-10)", () => {
  const exitsOf = (byRound: Readonly<Record<number, number>>, tag = "x"): { entrantId: string; lbRound: number }[] =>
    Object.entries(byRound).flatMap(([round, count]) => Array.from({ length: count }, (_, i) => ({ entrantId: `${tag}${round}-${i + 1}`, lbRound: Number(round) })));
  const CHAMP: DoubleElimTitle = { kind: "champion", champion: "champ", runnerUp: "second" };
  const sorted = (m: ReadonlyMap<string, number>): number[] => [...m.values()].sort((a, b) => a - b);
  const placeOf = (m: ReadonlyMap<string, number>, id: string): number | undefined => m.get(id);

  it("X-FR-7 places by exit round", () => {
    // differential: not counting the title's holders as "later" would put the LB final's loser at 1st, level with the champion; with them counted it is 3rd (RB6-R3, X-FR-7)
    // §10's place tables (rulebook lines 306-327), typed: the LB rounds entrants went out in (count each), and the place of each round.
    const CASES: readonly { n: number; byRound: Record<number, number>; byRoundPlace: Record<number, number>; places: number[] }[] = [
      { n: 8, byRound: { 4: 1, 3: 1, 2: 2, 1: 2 }, byRoundPlace: { 4: 3, 3: 4, 2: 5, 1: 7 }, places: [1, 2, 3, 4, 5, 5, 7, 7] },
      { n: 16, byRound: { 6: 1, 5: 1, 4: 2, 3: 2, 2: 4, 1: 4 }, byRoundPlace: { 6: 3, 5: 4, 4: 5, 3: 7, 2: 9, 1: 13 }, places: [1, 2, 3, 4, 5, 5, 7, 7, 9, 9, 9, 9, 13, 13, 13, 13] },
      { n: 7, byRound: { 4: 1, 3: 1, 2: 2, 1: 1 }, byRoundPlace: { 4: 3, 3: 4, 2: 5, 1: 7 }, places: [1, 2, 3, 4, 5, 5, 7] },
      { n: 6, byRound: { 4: 1, 3: 1, 2: 2 }, byRoundPlace: { 4: 3, 3: 4, 2: 5 }, places: [1, 2, 3, 4, 5, 5] },
      { n: 5, byRound: { 4: 1, 3: 1, 2: 1 }, byRoundPlace: { 4: 3, 3: 4, 2: 5 }, places: [1, 2, 3, 4, 5] },
      { n: 4, byRound: { 2: 1, 1: 1 }, byRoundPlace: { 2: 3, 1: 4 }, places: [1, 2, 3, 4] },
      { n: 3, byRound: { 2: 1 }, byRoundPlace: { 2: 3 }, places: [1, 2, 3] }, // n = 3: no 4th
      { n: 2, byRound: {}, byRoundPlace: {}, places: [1, 2] }, // n = 2: no 3rd, and nobody out in the LB (the empty case)
    ];
    let ranked = 0;
    let cases = 0;
    for (const c of CASES) {
      const exits = exitsOf(c.byRound);
      const got = placesRB6({ title: CHAMP, exits });
      expect(got.size, `n=${c.n} entrants ranked`).toBe(c.n);
      expect(sorted(got), `n=${c.n}`).toEqual(c.places);
      expect(placeOf(got, "champ")).toBe(1);
      expect(placeOf(got, "second")).toBe(2);
      for (const e of exits) expect(placeOf(got, e.entrantId), `n=${c.n} ${e.entrantId}`).toBe(c.byRoundPlace[e.lbRound]);
      // RB6-R3: seed does not order them, and neither does the entrant id or the order of the list — reversing and renaming changes nothing
      const renamed = [...exits].reverse().map((e, i) => ({ entrantId: `zz${i}`, lbRound: e.lbRound }));
      const again = placesRB6({ title: { kind: "champion", champion: "a", runnerUp: "b" }, exits: renamed });
      expect(sorted(again), `n=${c.n} renamed`).toEqual(c.places);
      for (const e of renamed) expect(placeOf(again, e.entrantId)).toBe(c.byRoundPlace[e.lbRound]);
      ranked += got.size;
      cases++;
    }
    expect(cases).toBe(8);
    expect(ranked).toBe(8 + 16 + 7 + 6 + 5 + 4 + 3 + 2);
    // the reset setting changes only 1st and 2nd (RB6-R4, X-FR-6): the same exits under the other title give the same places 3rd and below
  });

  it("X-FR-7 refuses what the rows exclude by name: an entrant ranked twice, an exit round that is not an LB round, a 'deciding' exit for an entrant the title does not name", () => {
    expect(refusedWith(() => placesRB6({ title: CHAMP, exits: [{ entrantId: "a", lbRound: 1 }, { entrantId: "a", lbRound: 2 }] }))).toBe("entrant-twice");
    expect(refusedWith(() => placesRB6({ title: CHAMP, exits: [{ entrantId: "champ", lbRound: 1 }] }))).toBe("entrant-twice"); // the title already placed the champion
    expect(refusedWith(() => placesRB6({ title: { kind: "champion", champion: "a", runnerUp: "a" }, exits: [] }))).toBe("entrant-twice");
    let badRounds = 0;
    for (const lbRound of [0, -1, 1.5, Number.NaN]) {
      expect(refusedWith(() => placesRB6({ title: CHAMP, exits: [{ entrantId: "a", lbRound }] })), `round ${lbRound}`).toBe("exit-round");
      badRounds++;
    }
    expect(badRounds).toBe(4);
    expect(refusedWith(() => placesRB6({ title: CHAMP, exits: [{ entrantId: "stranger", lbRound: "deciding" }] }))).toBe("deciding-not-finalist");
    expect(refusedWith(() => placesRB6({ title: CHAMP, exits: [{ entrantId: "second", lbRound: "deciding" }, { entrantId: "second", lbRound: "deciding" }] }))).toBe("entrant-twice"); // the same entrant listed twice, even as the same finalist
    // a 'deciding' exit for an entrant the title names is the same place the title gives, not a second one
    expect([...placesRB6({ title: CHAMP, exits: [{ entrantId: "second", lbRound: "deciding" }, { entrantId: "x", lbRound: 2 }] })]).toEqual([["champ", 1], ["second", 2], ["x", 3]]);
  });

  it("X-FR-6 1st to 4th are single when the matches that decide them are played, and the reset changes only 1st and 2nd (n = 8)", () => {
    const exits = exitsOf({ 4: 1, 3: 1, 2: 2, 1: 2 });
    const gf1 = placesRB6({ title: { kind: "champion", champion: "wb", runnerUp: "lb" }, exits });
    const reset = placesRB6({ title: { kind: "champion", champion: "lb", runnerUp: "wb" }, exits }); // the LB champion won GF1 and then the reset
    expect([1, 2, 3, 4].map((p) => [...gf1.values()].filter((v) => v === p).length)).toEqual([1, 1, 1, 1]);
    let differing = 0;
    for (const [id, p] of gf1) {
      if (reset.get(id) !== p) differing++;
      else expect(p, id).toBeGreaterThanOrEqual(3);
    }
    expect(differing).toBe(2); // only the two finalists swap
    expect(gf1.get("wb")).toBe(1);
    expect(reset.get("wb")).toBe(2);
    expect(sorted(reset)).toEqual(sorted(gf1));
    expect(gf1.size).toBe(8);
  });

  it("X-FR-9 a double walkover near the top shares and skips", () => {
    // differential: a shared place given distinct numbers (by id or seed) would answer 3 and 4 where the n=4 case below has 3= and 3= with nobody 4th
    // RB6-R10 (rulebook line 303), typed. Each case: who went out in which LB round, and the order of places that follows.
    const CASES: readonly { name: string; title: DoubleElimTitle; byRound: Record<number, number>; places: number[]; absent: number[] }[] = [
      // n=4, LB 1.1: both out in LB round 1; the WB final's loser walks over the LB final, nobody loses it: two at 3=, nobody 4th
      { name: "n=4 LB 1.1", title: CHAMP, byRound: { 1: 2 }, places: [1, 2, 3, 3], absent: [4] },
      // n=8, LB 2.1: both out in LB round 2 with the loser of LB 2.2; LB 3.1 is a walkover nobody loses: three at 4=, nobody 5th or 6th, round-1 losers 7=
      { name: "n=8 LB 2.1", title: CHAMP, byRound: { 4: 1, 2: 3, 1: 2 }, places: [1, 2, 3, 4, 4, 4, 7, 7], absent: [5, 6] },
      // n=8, WB 2.1: both vacate the LB round-2 seat; the loser of LB 3.1 is 3rd; the two rank 4= with the loser of LB 2.1; round-1 losers 7=
      { name: "n=8 WB 2.1", title: CHAMP, byRound: { 3: 1, 2: 3, 1: 2 }, places: [1, 2, 3, 4, 4, 4, 7, 7], absent: [5, 6] },
      // n=8, the WB final: no WB champion; the LB champion is 1st, the two WB finalists share 2=, nobody is 3rd, the loser of LB 3.1 is 4th
      { name: "n=8 WB final", title: { kind: "champion", champion: "lbchamp", runnerUp: null }, byRound: { 4: 2, 3: 1, 2: 2, 1: 2 }, places: [1, 2, 2, 4, 5, 5, 7, 7], absent: [3, 6] },
      // n=8, the LB final (ruling 306(c)): the two LB finalists are out in LB round 4; the WB champion is 1st and they share 2nd — not design §5.1's 3=
      { name: "n=8 LB final", title: { kind: "champion", champion: "wbchamp", runnerUp: null }, byRound: { 4: 2, 3: 1, 2: 2, 1: 2 }, places: [1, 2, 2, 4, 5, 5, 7, 7], absent: [3, 6] },
    ];
    let checked = 0;
    for (const c of CASES) {
      const got = placesRB6({ title: c.title, exits: exitsOf(c.byRound) });
      expect(sorted(got), c.name).toEqual(c.places);
      for (const gap of c.absent) expect([...got.values()], `${c.name}: nobody is ${gap}th`).not.toContain(gap);
      checked++;
    }
    expect(checked).toBe(5);
    // the empty case: n = 2 has no exits at all and gets exactly the two title places, nothing else
    expect([...placesRB6({ title: CHAMP, exits: [] })]).toEqual([["champ", 1], ["second", 2]]);
    // and the LB final's double walkover shares 2nd, with the whole top of the table named
    const lbFinal = placesRB6({ title: { kind: "champion", champion: "wbchamp", runnerUp: null }, exits: exitsOf({ 4: 2 }) });
    expect([...lbFinal.entries()].sort()).toEqual([["wbchamp", 1], ["x4-1", 2], ["x4-2", 2]]);
  });

  it("X-FR-8 a withdrawn entrant takes the place of the LB round of the seat they vacate; a finalist out is 2nd", () => {
    // differential: ranking a withdrawn entrant last (below every real loser) would put them at 8th of 8 where the rows share 7=
    // RB6-R7: "their own LB match if they were in the LB, otherwise the LB round their WB match's loser drops to".
    expect(vacatedLbRoundRB6({ lane: "WB", round: 1 })).toBe(1);
    expect(vacatedLbRoundRB6({ lane: "WB", round: 2 })).toBe(2);
    expect(vacatedLbRoundRB6({ lane: "WB", round: 3 })).toBe(4);
    expect(vacatedLbRoundRB6({ lane: "WB", round: 4 })).toBe(6);
    expect(vacatedLbRoundRB6({ lane: "LB", round: 3 })).toBe(3);
    expect(refusedWith(() => vacatedLbRoundRB6({ lane: "WB", round: 0 }))).toBe("round-number");
    expect(refusedWith(() => vacatedLbRoundRB6({ lane: "LB", round: 1.5 }))).toBe("round-number");
    // n=8, full table [1,2,3,4,5,5,7,7]. A withdrawal from WB round 1 shares LB round 1's place: 7=, with the round's one real loser — never above a player who lost on court later.
    const w1 = placesRB6({ title: CHAMP, exits: [...exitsOf({ 4: 1, 3: 1, 2: 2, 1: 1 }), { entrantId: "w", lbRound: vacatedLbRoundRB6({ lane: "WB", round: 1 }) }] });
    expect(sorted(w1)).toEqual([1, 2, 3, 4, 5, 5, 7, 7]);
    expect(w1.get("w")).toBe(7);
    // from WB round 2 (before their match): LB round 2's place, 5=, with the round's one real loser
    const w2 = placesRB6({ title: CHAMP, exits: [...exitsOf({ 4: 1, 3: 1, 2: 1, 1: 2 }), { entrantId: "w", lbRound: vacatedLbRoundRB6({ lane: "WB", round: 2 }) }] });
    expect(sorted(w2)).toEqual([1, 2, 3, 4, 5, 5, 7, 7]);
    expect(w2.get("w")).toBe(5);
    // from their own LB match in round 3: 4th, alone
    const w3 = placesRB6({ title: CHAMP, exits: [...exitsOf({ 4: 1, 2: 2, 1: 2 }), { entrantId: "w", lbRound: vacatedLbRoundRB6({ lane: "LB", round: 3 }) }] });
    expect(sorted(w3)).toEqual([1, 2, 3, 4, 5, 5, 7, 7]);
    expect(w3.get("w")).toBe(4);
    // a finalist who is out at the deciding match is its loser: 2nd (RB6-C2, C3) — whichever finalist it is
    const lbOut = placesRB6({ title: { kind: "champion", champion: "wb", runnerUp: "lb" }, exits: [{ entrantId: "lb", lbRound: "deciding" }, { entrantId: "z", lbRound: 2 }] });
    expect(lbOut.get("lb")).toBe(2);
    expect(lbOut.get("wb")).toBe(1);
    expect(lbOut.get("z")).toBe(3);
    const wbOut = placesRB6({ title: { kind: "champion", champion: "lb", runnerUp: "wb" }, exits: [{ entrantId: "wb", lbRound: "deciding" }] });
    expect(wbOut.get("wb")).toBe(2);
    expect(wbOut.get("lb")).toBe(1);
  });

  it("X-CH-9 / X-CH-10 a vacant title is two 2nds and no 1st; joint winners are two 1sts and no 2nd", () => {
    // differential: a vacant title read as two 1sts would put two entrants at 1st and nobody at 2nd; the rows put two at 2nd and nobody at 1st
    const exits = exitsOf({ 2: 1, 1: 1 }); // n = 4: the LB final's loser and the LB round-1 loser
    // X-CH-9 (RB6-C4, R8): both finalists out — vacant, both rank 2nd, nobody ranks 1st; the next place is 3rd
    const vacant = placesRB6({ title: { kind: "vacant", finalists: ["a", "b"] }, exits });
    expect(sorted(vacant)).toEqual([2, 2, 3, 4]);
    expect([...vacant.values()]).not.toContain(1);
    // X-CH-10 (RB6-C5, R8): joint winners — both rank 1st, nobody ranks 2nd; the next place is 3rd
    const joint = placesRB6({ title: { kind: "joint", winners: ["a", "b"] }, exits });
    expect(sorted(joint)).toEqual([1, 1, 3, 4]);
    expect([...joint.values()]).not.toContain(2);
    // and at n = 8: the same title shapes over a full table
    const full = exitsOf({ 4: 1, 3: 1, 2: 2, 1: 2 });
    expect(sorted(placesRB6({ title: { kind: "vacant", finalists: ["a", "b"] }, exits: full }))).toEqual([2, 2, 3, 4, 5, 5, 7, 7]);
    expect(sorted(placesRB6({ title: { kind: "joint", winners: ["a", "b"] }, exits: full }))).toEqual([1, 1, 3, 4, 5, 5, 7, 7]);
    expect(placesRB6({ title: { kind: "joint", winners: ["a", "b"] }, exits: [{ entrantId: "a", lbRound: "deciding" }] }).get("a")).toBe(1);
    expect(placesRB6({ title: { kind: "vacant", finalists: ["a", "b"] }, exits: [{ entrantId: "b", lbRound: "deciding" }] }).get("b")).toBe(2);
  });
});
