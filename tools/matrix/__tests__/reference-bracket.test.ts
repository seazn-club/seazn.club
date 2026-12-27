// W2a (controller ruling T15-R3): the harness judges every bracket match it drives against the reference family
// `bracket-finish` (@seazn/reference). The oracle's answers here are the rulebook's (X-BR-1, X-BR-2, X-ST-1, X-ST-2,
// BG-KO-1, CA-KO-1); the products are hand-built or a fake made wrong on purpose. Needs the reference lane merged
// into this one (the family's exports): red until then.
import { StageKind } from "@seazn/engine/core";
import { FORFEIT_REASONS as REFERENCE_FORFEIT_REASONS, LEVEL_KINDS, NoReferenceFamily, doubleElimFeeds, loserDropsRB6, type LevelKind, type PlayResult } from "@seazn/reference";
import { completeBracketStage, type BracketFixture } from "@seazn/engine/competition";
import { describe, expect, it } from "vitest";
import { SPORT_KEYS } from "../lib/catalogue.ts";
import { evaluateInvariants } from "../lib/invariants.ts";
import { SEATING_STATUSES, type ObservedFixture, type ObservedOutcome, type ObservedPlace, type ObservedRun, type ObservedStage, type ObservedTitle } from "../lib/observed.ts";
import { FIXTURE_STATUSES } from "../../../apps/web/src/lib/fixture-status.ts";
import { engineFixtureStatus } from "../../../apps/web/src/lib/fixture-engine-status.ts";
import { Recorder, decideFixture, setUpDivision } from "../lib/scenarios/common.ts";
import { referenceBracketFinish } from "../lib/scenarios/assertions.ts";
import { SCENARIOS } from "../lib/scenarios/index.ts";
import type { CaseSpec } from "../lib/scenarios/types.ts";
import { ForfeitPlayUnread, LevelKindUnread, SanctionEndUnjudged, bracketCaseOf, doubleElimPlacesCheck, forfeitPlayOf, judgeDrive, levelKindOf, loserSeatOf, nextLineOf, oracleMethod, type BracketDrive } from "../lib/reference-bracket.ts";
import { BRACKET_OF } from "../lib/scenarios/terminal-finals.ts";
import { decidersOffRulesFor, drawsAllowed, resolveSportCfg, sportModule, stageCfg } from "../lib/sport-cfg.ts";
import { generateStream, levelReachable } from "../lib/streams/index.ts";
import { RefusedCall, type FixtureRow, type OrganiserDriver } from "../lib/driver/types.ts";
import { generateDoubleElim, generatePagePlayoff, generateSingleElim, generateStepladder } from "@seazn/engine/scheduling";
import { endingReasonOf } from "../lib/streams/sanction.ts";
import { GeneratorUnsupported, OutcomeUnreachable, type RequestedOutcome } from "../lib/streams/types.ts";
import { w2bCells } from "../lib/w2b-cells.ts";
import { offlineBuilderDefault } from "../lib/variants.ts";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FakeKnockoutDriver } from "./fake-driver.ts";

const MATRIX_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The level kind a hand-built drive plays when a test does not say: its request's own, a drawn game for a `level`
 *  request, a tie-break and a settle (a chess game and football both END level as a draw). The cases that depend on
 *  the kind (generic, cricket) say it. */
const defaultLevel = (a: RequestedOutcome): LevelKind | null =>
  a.kind === "tie" ? "tie" : a.kind === "draw" || a.kind === "level" || a.kind === "tiebreak" || (a.kind === "settle" && a.after === "level") ? "draw" : null;
/** The play a hand-built forfeit drive was recorded on when a test does not say: a walkover and a double walkover
 *  bare, before START; a forfeit `after_start` on a match under way (forfeitPlayOf reads it from a real stream). */
const defaultForfeitPlay = (a: RequestedOutcome): PlayResult | null =>
  a.kind === "double_walkover" ? { kind: "none" } : a.kind === "forfeit" ? (a.at === "before_start" ? { kind: "none" } : { kind: "in_progress" }) : a.kind === "sanctionEnd" ? { kind: "in_progress" } : null;
const drive = (over: Partial<BracketDrive> & { asked: RequestedOutcome }): BracketDrive =>
  ({ fixtureId: "f1", stageKind: "knockout", sport: "football", home: "a", away: "b", levelAs: defaultLevel(over.asked), status: "decided", outcome: null, loser: { line: "none" }, next: { line: "next", target: "f-next" }, forfeitPlay: defaultForfeitPlay(over.asked), refusal: null, ...over });
const award = (winner: string, loser: string, reason: string): ObservedOutcome => ({ kind: "award", winner, loser, reason });
const win = (winner: string, method?: string): ObservedOutcome => ({ kind: "win", winner, ...(method === undefined ? {} : { method }) });

describe("oracleMethod — the product's method as the oracle names it", () => {
  it("settled_* and tiebreak_* keep their names; every play win, named or not, is `play`", () => {
    for (const m of ["settled_lot", "settled_higher_seed", "settled_organiser", "tiebreak_rapid", "tiebreak_blitz", "tiebreak_armageddon"]) expect(oracleMethod(m), m).toBe(m);
    for (const m of [undefined, "checkmate", "resign", "points", "forfeit", "settled", "tiebreak", "bye"]) expect(oracleMethod(m), String(m)).toBe("play");
  });

  it("I-3: every X-RS-1 forfeit reason keeps its name (the oracle's forfeit method IS the reason), counted over the rulebook's list", () => {
    let checked = 0;
    for (const reason of REFERENCE_FORFEIT_REASONS) {
      expect(oracleMethod(reason), reason).toBe(reason);
      checked++;
    }
    expect(checked).toBe(4); // X-RS-1: walkover, retired, disqualified, withdrew
  });
});

describe("bracketCaseOf — the harness's drive, in the rulebook's terms", () => {
  it("each request kind maps to its play result and actions", () => {
    const of = (asked: RequestedOutcome, over: Partial<BracketDrive> = {}) => bracketCaseOf(drive({ asked, ...over }));
    expect(of({ kind: "win", winner: "away" })).toMatchObject({ play: { kind: "win", winner: "away" }, actions: [] });
    for (const kind of ["level", "draw", "tie"] as const) expect(of({ kind }, { levelAs: kind === "tie" ? "tie" : "draw" }), kind).toMatchObject({ play: { kind: "level" }, actions: [] });
    expect(of({ kind: "settle", then: "home", method: "lot", after: "level" })).toMatchObject({ play: { kind: "level" }, actions: [{ kind: "settle", winner: "home", method: "lot", by: "organiser" }] });
    expect(of({ kind: "settle", then: "away", method: "organiser", after: "abandon" })).toMatchObject({ play: { kind: "none" }, actions: [{ kind: "abandon" }, { kind: "settle", winner: "away", method: "organiser", by: "organiser" }] });
    expect(of({ kind: "tiebreak", rung: "blitz", winner: "home" }, { sport: "boardgame" })).toMatchObject({ play: { kind: "level" }, actions: [{ kind: "tiebreak", rung: "blitz", winner: "home" }] });
    expect(of({ kind: "abandon" })).toMatchObject({ play: { kind: "none" }, actions: [{ kind: "abandon" }] });
    // The stage kind and the sport go through as the drive's own.
    expect(of({ kind: "win", winner: "home" }, { stageKind: "double_elim", sport: "carrom" })).toMatchObject({ stageKind: "double_elim", sport: "carrom" });
  });
});

describe("judgeDrive — the product agrees with the oracle on every way a bracket match can finish (positive), and each field wrong on its own reds (negative)", () => {
  /** [label, the drive with the product's CORRECT answer by the rulebook]. */
  const AGREE: readonly [string, BracketDrive][] = [
    ["a play win (X-BR-1)", drive({ asked: { kind: "win", winner: "home" }, status: "decided", outcome: win("a", "points") })],
    ["a play win, the away side, no method", drive({ asked: { kind: "win", winner: "away" }, status: "decided", outcome: win("b") })],
    ["a level result is HELD (X-BR-2)", drive({ asked: { kind: "level" }, status: "needs_decision", outcome: { kind: "draw" } })],
    ["a held level result, settled by lot (X-ST-1)", drive({ asked: { kind: "settle", then: "away", method: "lot", after: "level" }, status: "decided", outcome: win("b", "settled_lot") })],
    ["an abandon at score, settled by the organiser", drive({ asked: { kind: "settle", then: "home", method: "organiser", after: "abandon" }, status: "decided", outcome: win("a", "settled_organiser") })],
    ["an abandon alone stays abandoned (X-BR-2)", drive({ asked: { kind: "abandon" }, status: "abandoned", outcome: null })],
    ["a drawn chess game decided by its tie-break (BG-KO-1)", drive({ asked: { kind: "tiebreak", rung: "armageddon", winner: "away" }, sport: "boardgame", status: "decided", outcome: win("b", "tiebreak_armageddon") })],
    ["the same level result on a ladder stands as a draw (RB7-D31)", drive({ asked: { kind: "level" }, stageKind: "ladder", status: "decided", outcome: { kind: "draw" } })],
  ];
  it("positive: every rulebook-correct product answer agrees, counted", () => {
    let judged = 0;
    for (const [label, d] of AGREE) {
      const j = judgeDrive(d);
      expect(j, label).toMatchObject({ judged: true, ok: true });
      judged++;
    }
    expect(judged).toBe(AGREE.length);
    expect(judged).toBeGreaterThan(0);
  });

  it("negative: a deliberately wrong product reds on exactly the field that is wrong — status, who advances, the method, or an advance the oracle withholds", () => {
    const wrong: readonly [string, BracketDrive, RegExp][] = [
      ["a level result decided instead of held", drive({ asked: { kind: "level" }, status: "decided", outcome: { kind: "draw" } }), /status: oracle needs_decision, product decided/],
      ["a held match that advanced somebody", drive({ asked: { kind: "level" }, status: "needs_decision", outcome: win("a") }), /oracle says nobody advances, product advanced a/],
      ["a settle that left the match abandoned", drive({ asked: { kind: "settle", then: "home", method: "lot", after: "abandon" }, status: "abandoned", outcome: win("a", "settled_lot") }), /status: oracle decided, product abandoned/],
      ["a settle that advanced the other side", drive({ asked: { kind: "settle", then: "home", method: "lot", after: "level" }, status: "decided", outcome: win("b", "settled_lot") }), /oracle says home advances, product advanced away/],
      ["a settle recorded with a different method", drive({ asked: { kind: "settle", then: "home", method: "lot", after: "level" }, status: "decided", outcome: win("a", "settled_organiser") }), /method: oracle settled_lot, product settled_organiser/],
      ["a settle recorded as an ordinary win", drive({ asked: { kind: "settle", then: "home", method: "lot", after: "level" }, status: "decided", outcome: win("a") }), /method: oracle settled_lot, product play/],
      ["a plain win recorded as a settle", drive({ asked: { kind: "win", winner: "home" }, status: "decided", outcome: win("a", "settled_lot") }), /method: oracle play, product settled_lot/],
      ["a settled match that advanced nobody", drive({ asked: { kind: "settle", then: "home", method: "lot", after: "level" }, status: "decided", outcome: null }), /product advanced nobody/],
      ["an abandoned match that decided", drive({ asked: { kind: "abandon" }, status: "decided", outcome: win("a") }), /status: oracle abandoned, product decided/],
      ["a tie-break recorded on the wrong rung", drive({ asked: { kind: "tiebreak", rung: "rapid", winner: "home" }, sport: "boardgame", status: "decided", outcome: win("a", "tiebreak_blitz") }), /method: oracle tiebreak_rapid, product tiebreak_blitz/],
      // GN-KO-1: generic refuses a level result in a bracket, so the oracle refuses the play AND the settle after it; a
      // product that sat at "scheduled" with nobody advancing agrees on every other field — only the refusals differ.
      ["a driven sequence the rules refuse (generic level, then settle)", drive({ asked: { kind: "settle", then: "home", method: "lot", after: "level" }, sport: "generic", status: "scheduled", outcome: null }), /the oracle refuses action -1 with LEVEL_RESULT_IN_BRACKET, which the harness drove as legal/],
      ["a winner who is not in the match", drive({ asked: { kind: "win", winner: "home" }, status: "decided", outcome: win("zz") }), /a stranger \(zz\)/],
    ];
    let reds = 0;
    for (const [label, d, why] of wrong) {
      const j = judgeDrive(d);
      expect(j, label).toMatchObject({ judged: true, ok: false });
      expect(j.judged ? j.note : "", label).toMatch(why);
      reds++;
    }
    expect(reds).toBe(wrong.length);
    expect(reds).toBeGreaterThan(0);
  });

  it("not judged, named: a double walkover whose next-match line could not be read, a driver that answered no status, and the oracle's own RuledOut; a stage kind with no family is the LOUD NoReferenceFamily", () => {
    expect(judgeDrive(drive({ asked: { kind: "double_walkover" }, next: { line: "unresolved", why: "fixture f1 carries no ext_key" }, status: "forfeited", outcome: { kind: "double_walkover" } }))).toEqual({ judged: false, why: expect.stringMatching(/double_walkover: whether f1 feeds a next match could not be read \(fixture f1 carries no ext_key\)/) });
    expect(judgeDrive(drive({ asked: { kind: "win", winner: "home" }, status: null }))).toEqual({ judged: false, why: expect.stringMatching(/no status/) });
    // CA-KO-1: a carrom bracket match never ends level; BG-KO-1: only chess records a tie-break.
    expect(judgeDrive(drive({ asked: { kind: "level" }, sport: "carrom", status: "needs_decision", outcome: { kind: "draw" } }))).toEqual({ judged: false, why: expect.stringMatching(/rules it out \(carrom-level\)/) });
    expect(judgeDrive(drive({ asked: { kind: "tiebreak", rung: "rapid", winner: "home" }, sport: "football", status: "decided", outcome: win("a", "tiebreak_rapid") }))).toEqual({ judged: false, why: expect.stringMatching(/rules it out \(tiebreak-not-chess\)/) });
    // Not a bracket kind: no family, and that is an error, not a skip.
    expect(() => judgeDrive(drive({ asked: { kind: "win", winner: "home" }, stageKind: "league" }))).toThrow(NoReferenceFamily);
  });

  it("every bracket kind has the family: a level result is held, and on a ladder it is a draw (RB7-D31) (swept over StageKind.options)", () => {
    let judged = 0;
    let noFamily = 0;
    for (const kind of StageKind.options) {
      const d = drive({ asked: { kind: "level" }, stageKind: kind, status: kind === "ladder" ? "decided" : "needs_decision", outcome: { kind: "draw" } });
      try {
        expect(judgeDrive(d), kind).toMatchObject({ judged: true, ok: true });
        judged++;
      } catch (e) {
        expect(e, kind).toBeInstanceOf(NoReferenceFamily);
        noFamily++;
      }
    }
    expect(judged + noFamily).toBe(StageKind.options.length);
    expect(judged).toBeGreaterThan(0);
    expect(noFamily).toBeGreaterThan(0); // league, group, swiss and americano are the draw kinds: no bracket family
  });
});

describe("level kinds — each one reaches the oracle as ITSELF (X-BR-1: draw, tie and no_result are different rows)", () => {
  /** The oracle's answer for a held-or-not result of each kind, from the rule rows (the family's own report table):
   *  [sport, kind, status the product must show, what the product shows]. GN-KO-1 refuses a generic DRAW (and only a
   *  draw), BG-KO-1 holds a drawn chess game for its tie-break (in_play), everything else is held (X-BR-2). */
  const HELD: readonly [string, LevelKind, string][] = [
    ["generic", "draw", "scheduled"], ["generic", "tie", "needs_decision"], ["generic", "no_result", "needs_decision"],
    ["boardgame", "draw", "in_play"], ["boardgame", "tie", "needs_decision"], ["boardgame", "no_result", "needs_decision"],
    ["football", "draw", "needs_decision"], ["football", "tie", "needs_decision"], ["football", "no_result", "needs_decision"],
    ["cricket", "draw", "needs_decision"], ["cricket", "tie", "needs_decision"], ["cricket", "no_result", "needs_decision"],
  ];

  it("the drive's level kind is the case's `as`, whichever request played it (level, settle after level, tie-break), counted over every kind", () => {
    let checked = 0;
    for (const kind of LEVEL_KINDS) {
      for (const asked of [{ kind: "level" }, { kind: "settle", then: "home", method: "lot", after: "level" }, { kind: "tiebreak", rung: "rapid", winner: "home" }] as const satisfies readonly RequestedOutcome[]) {
        const c = bracketCaseOf(drive({ asked, levelAs: kind, sport: asked.kind === "tiebreak" ? "boardgame" : "football" }));
        expect("notJudged" in c, `${kind}/${asked.kind}`).toBe(false);
        expect("play" in c && c.play, `${kind}/${asked.kind}`).toEqual({ kind: "level", as: kind });
        checked++;
      }
    }
    expect(checked).toBe(LEVEL_KINDS.length * 3);
    expect(LEVEL_KINDS.length).toBeGreaterThan(1);
  });

  it("a drive that played a level result but recorded no kind is a harness defect, named — never a default", () => {
    expect(() => bracketCaseOf(drive({ asked: { kind: "level" }, levelAs: null }))).toThrow(LevelKindUnread);
    expect(() => bracketCaseOf(drive({ asked: { kind: "settle", then: "home", method: "lot", after: "level" }, levelAs: null }))).toThrow(LevelKindUnread);
    // and a request that plays none needs none: its positive pair
    expect(bracketCaseOf(drive({ asked: { kind: "win", winner: "home" }, levelAs: null }))).toMatchObject({ play: { kind: "win" } });
  });

  it("the oracle tells the kinds apart: the SAME held answer agrees for one kind and disagrees for another (generic draw vs tie, chess draw vs tie), over the whole table", () => {
    let agreed = 0;
    let disagreed = 0;
    for (const [sport, kind, status] of HELD) {
      const held = judgeDrive(drive({ asked: { kind: "level" }, sport, levelAs: kind, status: "needs_decision", outcome: { kind: kind === "no_result" ? "no_result" : kind } as ObservedOutcome }));
      const ok = status === "needs_decision";
      expect(held, `${sport}/${kind}`).toMatchObject({ judged: true, ok });
      if (ok) agreed++; else disagreed++;
      // The product that shows the status the oracle names agrees (the pair of the line above).
      const right = judgeDrive(drive({ asked: { kind: "level" }, sport, levelAs: kind, status, outcome: status === "needs_decision" ? { kind: kind === "no_result" ? "no_result" : kind } as ObservedOutcome : null }));
      // generic draw is refused (index -1): the harness drove it as legal, so the check reds by the refusal either way.
      expect(right, `${sport}/${kind}`).toMatchObject({ judged: true, ok: sport === "generic" && kind === "draw" ? false : true });
    }
    expect(agreed + disagreed).toBe(HELD.length);
    expect(disagreed).toBe(2); // generic draw (refused) and chess draw (awaits its tie-break): the two rows where a held answer is wrong
    expect(agreed).toBeGreaterThan(0);
  });

  it("levelKindOf: a draw or tie request is that kind; a level request is what the ENGINE's fold of its stream says — a draw where the sport ends level as one (drawsAllowed), else a tie — over every sport that reaches a level result; requests that play none are null", () => {
    let judged = 0;
    let draws = 0;
    let ties = 0;
    const kindOf = new Map<string, string | null>();
    for (const sport of SPORT_KEYS) {
      // The held arm (R-T12-3): a level result is reachable in a knockout only with every decider off, as a hold-path
      // cell posts it.
      const variant = offlineBuilderDefault(sport);
      const cfg = stageCfg(sport, resolveSportCfg(sport, variant), "knockout", variant, decidersOffRulesFor(sport, variant, "knockout"));
      if (!levelReachable(sport, cfg, "knockout")) continue;
      const events = generateStream({ sportKey: sport, cfg, stageKind: "knockout", home: "h", away: "a", outcome: { kind: "level" } });
      const got = levelKindOf(sport, cfg, "h", "a", { kind: "level" }, events);
      expect(got, sport).toBe(drawsAllowed(sport, cfg, "league") ? "draw" : "tie");
      if (got === "draw") draws++; else ties++;
      kindOf.set(sport, got);
      // A settle after the level result reads the same kind from the same events (the settle itself is not played).
      const settled = generateStream({ sportKey: sport, cfg, stageKind: "knockout", home: "h", away: "a", outcome: { kind: "settle", then: "home", method: "lot", after: "level" } });
      expect(levelKindOf(sport, cfg, "h", "a", { kind: "settle", then: "home", method: "lot", after: "level" }, settled), sport).toBe(got);
      judged++;
    }
    expect(judged).toBeGreaterThan(0);
    expect(draws).toBeGreaterThan(0);
    expect(ties).toBeGreaterThan(0);
    expect(draws + ties).toBe(judged);
    // Per sport (the counts above are totals): generic contributes NOTHING — GN-KO-1 refuses its draw in a bracket and
    // it has no tie, so it never reaches a level result there — and cricket is the registry's one sport that ends
    // level as a TIE (single-sport pin: the rulebook's X-BR-1 tie row is cricket's).
    expect(kindOf.has("generic"), "GN-KO-1: a generic bracket game cannot end level").toBe(false);
    expect([...kindOf].filter(([, k]) => k === "tie").map(([sport]) => sport)).toEqual(["cricket"]);
    expect(levelKindOf("football", {}, "h", "a", { kind: "draw" }, [])).toBe("draw");
    expect(levelKindOf("football", {}, "h", "a", { kind: "tie" }, [])).toBe("tie");
    for (const asked of [{ kind: "win", winner: "home" }, { kind: "abandon" }, { kind: "settle", then: "home", method: "lot", after: "abandon" }, { kind: "forfeit", by: "home", reason: "walkover", at: "before_start" }] as const) {
      expect(levelKindOf("football", {}, "h", "a", asked, []), asked.kind).toBeNull();
    }
  });

  it("levelKindOf reads a chess tie-break as a DRAWN game, from the stream's own result; a stream that folds to a win is refused by name", () => {
    const cfg = stageCfg("boardgame", resolveSportCfg("boardgame", offlineBuilderDefault("boardgame")), "knockout", offlineBuilderDefault("boardgame"));
    const tb = generateStream({ sportKey: "boardgame", cfg, stageKind: "knockout", home: "h", away: "a", outcome: { kind: "tiebreak", rung: "rapid", winner: "home" } });
    expect(levelKindOf("boardgame", cfg, "h", "a", { kind: "tiebreak", rung: "rapid", winner: "home" }, tb)).toBe("draw");
    const win = generateStream({ sportKey: "football", cfg: resolveSportCfg("football", offlineBuilderDefault("football")), stageKind: "knockout", home: "h", away: "a", outcome: { kind: "win", winner: "home" } });
    expect(() => levelKindOf("football", resolveSportCfg("football", offlineBuilderDefault("football")), "h", "a", { kind: "level" }, win)).toThrow(LevelKindUnread);
    expect(() => levelKindOf("boardgame", cfg, "h", "a", { kind: "tiebreak", rung: "rapid", winner: "home" }, [])).toThrow(LevelKindUnread);
  });
});

describe("the loser line — where the ENGINE's bracket wires a loser, and who the product seated there", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `e${i + 1}`);
  /** Rows of an engine bracket as the product stores them: ext_key = the generator's fixture id, seats from its round 1. */
  const rowsOf = (gen: { fixtures: readonly { id: string; home?: string; away?: string }[] }, over: Record<string, Partial<FixtureRow>> = {}): FixtureRow[] =>
    gen.fixtures.map((g, i) => ({ id: `row-${g.id}`, stage_id: "s", pool_id: null, round_no: 1, fixture_no: i + 1, home_entrant_id: g.home ?? null, away_entrant_id: g.away ?? null, status: "scheduled", outcome: null, ext_key: g.id, ...over[g.id] }));
  const seatOf = (kind: string, rows: readonly FixtureRow[], extKey: string, config: Record<string, unknown> = {}) => loserSeatOf(kind, config, rows.find((r) => r.ext_key === extKey)!, rows);

  it("a page playoff wires ONE loser line: the first qualifier's loser into the second qualifier's home (pp-q1 → pp-q2); no other match has one", () => {
    const rows = rowsOf(generatePagePlayoff({ entrants: ids(4) }));
    const lines = rows.map((r) => [r.ext_key, loserSeatOf("page_playoff", {}, r, rows).line] as const);
    expect(lines.filter(([, l]) => l === "seat").map(([k]) => k)).toEqual(["pp-q1"]);
    expect(lines.filter(([, l]) => l === "none")).toHaveLength(3);
    expect(seatOf("page_playoff", rows, "pp-q1")).toEqual({ line: "seat", target: "pp-q2", slot: "home", seated: null });
    // who sits there is read from the product's row, not assumed
    const seated = rowsOf(generatePagePlayoff({ entrants: ids(4) }), { "pp-q2": { home_entrant_id: "e2" } });
    expect(seatOf("page_playoff", seated, "pp-q1")).toMatchObject({ seated: "e2" });
  });

  it("a stepladder has none, a knockout has one only with a third-place match (the two semis' losers), a four-team double elim has one from each winners'-bracket match", () => {
    const step = rowsOf(generateStepladder({ entrants: ids(4) }));
    expect(step.filter((r) => loserSeatOf("stepladder", {}, r, step).line === "seat")).toEqual([]);
    expect(step).toHaveLength(3);
    const plain = rowsOf(generateSingleElim({ entrants: ids(4), thirdPlace: false }));
    expect(plain.filter((r) => loserSeatOf("knockout", {}, r, plain).line === "seat")).toEqual([]);
    const third = rowsOf(generateSingleElim({ entrants: ids(4), thirdPlace: true }));
    const semis = third.filter((r) => loserSeatOf("knockout", { thirdPlace: true }, r, third).line === "seat");
    expect(semis).toHaveLength(2); // the two semi-finals, whoever the engine names them
    expect(new Set(semis.map((r) => (loserSeatOf("knockout", { thirdPlace: true }, r, third) as { target: string }).target)).size).toBe(1); // one third-place match
    const de = rowsOf(generateDoubleElim({ entrants: ids(4) }));
    // Four teams: two WB round-1 matches and the WB final drop their losers into the LB; the LB and the grand final do not.
    expect(de.filter((r) => loserSeatOf("double_elim", {}, r, de).line === "seat")).toHaveLength(3);
    expect(de.length).toBeGreaterThan(3);
  });

  it("unresolved, by name, never guessed: no ext_key, a stage with no generator, an engine layout the product's rows do not match, a size the engine refuses", () => {
    const rows = rowsOf(generatePagePlayoff({ entrants: ids(4) }));
    const noKey = rows.map((r) => ({ ...r, ext_key: undefined }));
    expect(loserSeatOf("page_playoff", {}, noKey[0]!, noKey)).toEqual({ line: "unresolved", why: expect.stringMatching(/carries no ext_key/) });
    expect(loserSeatOf("league", {}, rows[0]!, rows)).toEqual({ line: "unresolved", why: expect.stringMatching(/no bracket generator for 'league'/) });
    expect(loserSeatOf("page_playoff", {}, rows[0]!, rows.filter((r) => r.ext_key !== "pp-final"))).toEqual({ line: "unresolved", why: expect.stringMatching(/is not the stage the product stored/) });
    const five = rowsOf(generateSingleElim({ entrants: ids(5), thirdPlace: false }));
    expect(loserSeatOf("page_playoff", {}, five[0]!, five)).toEqual({ line: "unresolved", why: expect.stringMatching(/lays out no page_playoff for 5 entrants \(CONFIG_INVALID\)/) });
  });

  it("an engine that wired two loser lines out of one match, or a loser line into a fixture the product never stored, is unresolved by name (a guard, reached with an injected layout)", () => {
    const rows = rowsOf(generatePagePlayoff({ entrants: ids(4) }));
    const doubled = { page_playoff: () => ({ rounds: 3, fixtures: [
      { id: "pp-q1", round: 0, home: "e1", away: "e2" }, { id: "pp-elim", round: 0, home: "e3", away: "e4" },
      { id: "pp-q2", round: 1, homeFrom: { fixtureId: "pp-q1", side: "loser" as const }, awayFrom: { fixtureId: "pp-q1", side: "loser" as const } },
      { id: "pp-final", round: 2, isFinal: true },
    ] }) } as unknown as Parameters<typeof loserSeatOf>[4];
    expect(loserSeatOf("page_playoff", {}, rows[0]!, rows, doubled)).toEqual({ line: "unresolved", why: expect.stringMatching(/wires 2 loser lines out of pp-q1/) });
    // the engine's own layout is the positive pair: one line
    expect(loserSeatOf("page_playoff", {}, rows[0]!, rows)).toMatchObject({ line: "seat" });
  });

  /** A drive on a page playoff's first qualifier (4 entrants a b c d: a v b, then the loser into pp-q2 home). */
  const q1 = (over: Partial<BracketDrive> & { seated: string | null }): BracketDrive => {
    const { seated, ...rest } = over;
    return drive({ stageKind: "page_playoff", asked: { kind: "win", winner: "home" }, status: "decided", outcome: win("a"), loser: { line: "seat", target: "pp-q2", slot: "home", seated }, ...rest });
  };

  it("the loser is judged: the loser seated where the engine wires it agrees; the WINNER there, nobody there, or a stranger there each red on their own", () => {
    expect(judgeDrive(q1({ seated: "b" }))).toMatchObject({ judged: true, ok: true });
    const wrong: readonly [string, string | null, RegExp][] = [
      ["the winner seated on the loser line", "a", /loser: oracle seats away \(b\) in pp-q2 home, product seated a/],
      ["nobody seated", null, /product seated nobody/],
      ["a stranger seated", "zz", /product seated zz/],
    ];
    let reds = 0;
    for (const [label, seated, why] of wrong) {
      const j = judgeDrive(q1({ seated }));
      expect(j, label).toMatchObject({ judged: true, ok: false });
      expect(j.judged ? j.note : "", label).toMatch(why);
      reds++;
    }
    expect(reds).toBe(wrong.length);
  });

  it("a HELD match seats nobody on its loser line either: the loser (or the winner) already there reds, an empty slot agrees; a match with no engine line is not compared", () => {
    const held = (seated: string | null) => q1({ asked: { kind: "level" }, status: "needs_decision", outcome: { kind: "draw" }, seated });
    expect(judgeDrive(held(null))).toMatchObject({ judged: true, ok: true });
    expect(judgeDrive(held("b"))).toMatchObject({ judged: true, ok: false, note: expect.stringMatching(/nobody advances, yet the product seated b in pp-q2 home/) });
    expect(judgeDrive(held("a"))).toMatchObject({ judged: true, ok: false });
    // line none: whoever sits elsewhere is not this check's business (the bracket invariants own it)
    expect(judgeDrive(drive({ stageKind: "page_playoff", asked: { kind: "win", winner: "home" }, status: "decided", outcome: win("a"), loser: { line: "none" } }))).toMatchObject({ judged: true, ok: true });
  });

  it("an unresolved loser line judges everything else, and says it did not judge the loser; the assertion counts and names it", () => {
    const d = drive({ asked: { kind: "win", winner: "home" }, status: "decided", outcome: win("a"), loser: { line: "unresolved", why: "fixture f1 carries no ext_key" } });
    expect(judgeDrive(d)).toMatchObject({ judged: true, ok: true, loserNotJudged: "fixture f1 carries no ext_key" });
    expect(judgeDrive(drive({ asked: { kind: "win", winner: "home" }, status: "decided", outcome: win("a") }))).toMatchObject({ loserNotJudged: null });
    const rec = new Recorder();
    rec.bracketDrives.push(d, { ...d, fixtureId: "f2" });
    const out = referenceBracketFinish(rec, { caseId: "c", facts: [], withdrawal: null, configEdit: null, stages: [{ id: "s1", seq: 1, kind: "knockout", config: {}, field: ["a", "b"], fieldSource: "division", fixtures: [], standings: [], generates: [], pairRounds: [], complete: null }] });
    expect(out).toMatchObject({ verdict: "pass", checked: 2 });
    expect(out.reason).toMatch(/loser seat not judged on 2 drive\(s\) \(fixture f1 carries no ext_key\)/);
  });

  it("through a driver: LIFECYCLE on the page-playoff fake judges the loser line against the engine's wiring (and the plain knockout fake, which keeps no ext_key, says it could not)", async () => {
    const sport = "football";
    const variant = offlineBuilderDefault(sport);
    const driver = new FakeKnockoutDriver({ pagePlayoff: true });
    const spec: CaseSpec = { caseId: "page_playoff_only|football|LIFECYCLE", row: "page_playoff_only", sport, variant, scenario: "LIFECYCLE", canary: false };
    const ctx = { driver, spec, orgSlug: "o", cfg: resolveSportCfg(sport, variant), tag: "t", denied: [] };
    const rec = new Recorder();
    const setup = await setUpDivision(ctx, rec, 4);
    await driver.start();
    const q1Row = driver.fixtures.find((f) => f.ext_key === "pp-q1")!;
    await decideFixture(ctx, rec, setup, q1Row, { kind: "win", winner: "home" }, setup.stage);
    expect(rec.bracketDrives).toHaveLength(1);
    const d = rec.bracketDrives[0]!;
    const loser = q1Row.away_entrant_id!;
    expect(d.loser).toEqual({ line: "seat", target: "pp-q2", slot: "home", seated: loser });
    expect(judgeDrive(d)).toMatchObject({ judged: true, ok: true, loserNotJudged: null });
    // The same drive with nobody on the loser line reds on exactly the loser.
    const dropped: BracketDrive = { ...d, loser: { ...(d.loser as Extract<BracketDrive["loser"], { line: "seat" }>), seated: null } };
    expect(judgeDrive(dropped)).toMatchObject({ judged: true, ok: false, note: expect.stringMatching(/product seated nobody/) });
    const check = (await (async () => {
      const out = await SCENARIOS.LIFECYCLE.run({ driver: new FakeKnockoutDriver({ pagePlayoff: true }), spec: { ...spec, variant: "win_loss", sport: "generic" }, orgSlug: "o", cfg: resolveSportCfg("generic", "win_loss"), tag: "t", denied: [] });
      return out.assertions.find((c) => c.id === "life-reference-bracket-finish")!;
    })());
    expect(check).toMatchObject({ verdict: "pass" });
    expect(check.checked).toBeGreaterThan(0);
    expect(check.reason).not.toMatch(/loser seat not judged/);
  });
});

describe("life-reference-bracket-finish — the counted assertion", () => {
  const run = (kind: string): ObservedRun => ({
    caseId: "c", facts: [], withdrawal: null, configEdit: null,
    stages: [{ id: "s1", seq: 1, kind, config: {}, field: ["a", "b"], fieldSource: "division", fixtures: [] as ObservedFixture[], standings: [], generates: [], pairRounds: [], complete: null }],
  });
  const recWith = (...drives: BracketDrive[]): Recorder => {
    const rec = new Recorder();
    rec.bracketDrives.push(...drives);
    return rec;
  };
  const good = drive({ asked: { kind: "win", winner: "home" }, outcome: win("a") });

  /** A double walkover the oracle cannot judge (its next-match line is unread): counted and named, never judged. */
  const unreadDw = drive({ fixtureId: "f7", asked: { kind: "double_walkover" }, next: { line: "unresolved", why: "fixture f7 carries no ext_key" }, status: "forfeited", outcome: { kind: "double_walkover" } });
  const walkover = drive({ fixtureId: "f8", asked: { kind: "forfeit", by: "home", reason: "walkover", at: "before_start" }, status: "forfeited", outcome: award("b", "a", "walkover") });

  it("empty case first: no bracket stage abstains BY NAME; a bracket stage with nothing judged FAILS (R25), even with drives that were all not judged", () => {
    expect(referenceBracketFinish(new Recorder(), run("league"))).toMatchObject({ id: "life-reference-bracket-finish", verdict: "abstain", checked: 0 });
    expect(referenceBracketFinish(new Recorder(), run("knockout"))).toMatchObject({ verdict: "fail", checked: 0 });
    expect(referenceBracketFinish(recWith(unreadDw), run("knockout"))).toMatchObject({ verdict: "fail" });
  });

  it("agreement passes with the judged count; the not-judged drives are counted and named in the reason; one disagreement fails with its note", () => {
    expect(referenceBracketFinish(recWith(good, { ...good, fixtureId: "f2" }), run("knockout"))).toMatchObject({ verdict: "pass", checked: 2 });
    const mixed = referenceBracketFinish(recWith(good, walkover, unreadDw, { ...unreadDw, fixtureId: "f6", next: { line: "next", target: "f-next" } }), run("knockout"));
    expect(mixed).toMatchObject({ verdict: "pass", checked: 3 });
    expect(mixed.reason).toMatch(/1 drive\(s\) not judged \(double_walkover: whether f7 feeds a next match could not be read/);
    const bad = referenceBracketFinish(recWith(good, drive({ fixtureId: "f9", asked: { kind: "level" }, status: "decided", outcome: { kind: "draw" } })), run("knockout"));
    expect(bad).toMatchObject({ verdict: "fail", checked: 2 });
    expect(bad.evidence[0]).toMatch(/^f9 \(knockout x football, asked level\): status: oracle needs_decision, product decided/);
  });
});

// Task 24 (G12): a sanction that ends the match reaches the oracle as the SAME forfeit action - the sanctioned side the offender, the
// reason the engine's ending rule gives the level - on a match under way. Expected values: the rulebook's (BD-SE-1 and TN-SE-1
// disqualified; VB-SE-1 / VB-RT-1 the incomplete-team `retired`), typed once; the ledger's sports are the modules' declarations.
describe("G12 (Task 24): a sanction ending is the oracle's forfeit action, in the reason the level calls for", () => {
  const SE = SPORT_KEYS.filter((s) => sportModule(s).sanctionEnding !== undefined);
  const levels = (sport: string): string[] => [...sportModule(sport).sanctionEnding!.endLevels, ...sportModule(sport).sanctionEnding!.promptLevels];
  const RULEBOOK: Readonly<Record<string, "disqualified" | "retired">> = { badminton: "disqualified", tennis: "disqualified", volleyball: "retired" };
  const se = (by: "home" | "away", level: string): RequestedOutcome => ({ kind: "sanctionEnd", by, level });

  it("the case is the forfeit action with the sanctioned side as offender and the level's reason, over every sanction sport, level and side - counted; and the awards agree with the oracle (the credited side advances by the reason)", () => {
    let checked = 0;
    for (const sport of SE) {
      for (const level of levels(sport)) for (const by of ["home", "away"] as const) {
        const reason = RULEBOOK[sport]!;
        expect(endingReasonOf(sport, level), `${sport} ${level}`).toBe(reason);
        const c = bracketCaseOf(drive({ sport, asked: se(by, level) }));
        expect(c, `${sport} ${level} ${by}`).toMatchObject({ play: { kind: "in_progress" }, actions: [{ kind: "forfeit", offender: by, reason, by: "organiser" }], hasNextMatch: true });
        const winner = by === "home" ? "b" : "a";
        const loser = by === "home" ? "a" : "b";
        expect(judgeDrive(drive({ sport, asked: se(by, level), status: "forfeited", outcome: award(winner, loser, reason) })), `${sport} ${level} ${by} right answer`).toMatchObject({ judged: true, ok: true });
        // The wrong answers: the award to the sanctioned side, and the other reason (the right one differs from the wrong one's constant).
        const wrongReason = reason === "retired" ? "disqualified" : "retired";
        expect(judgeDrive(drive({ sport, asked: se(by, level), status: "forfeited", outcome: award(loser, winner, reason) })), `${sport} ${level} ${by} award to the offender`).toMatchObject({ judged: true, ok: false });
        expect(judgeDrive(drive({ sport, asked: se(by, level), status: "forfeited", outcome: award(winner, loser, wrongReason) })), `${sport} ${level} ${by} ${wrongReason}`).toMatchObject({ judged: true, ok: false });
        expect(judgeDrive(drive({ sport, asked: se(by, level), status: "decided", outcome: win(winner) })), `${sport} ${level} ${by} a plain win`).toMatchObject({ judged: true, ok: false });
        checked++;
      }
    }
    expect(SE.length).toBeGreaterThan(0);
    expect(checked).toBe(SE.reduce((n, s) => n + levels(s).length * 2, 0));
    expect(checked).toBeGreaterThan(0);
  });

  it("refused by name, never judged as some other case: a level that ends nothing, a drive that recorded no play, and a drive whose match was not under way", () => {
    expect(() => bracketCaseOf(drive({ sport: "badminton", asked: se("home", "warning") }))).toThrow(SanctionEndUnjudged);
    expect(() => bracketCaseOf(drive({ sport: "badminton", asked: se("home", "warning") }))).toThrow(/ends nothing/);
    expect(() => bracketCaseOf(drive({ sport: "football", asked: se("home", "red") }))).toThrow(SanctionEndUnjudged);
    expect(() => bracketCaseOf(drive({ sport: "badminton", asked: se("home", "disqualification"), forfeitPlay: null }))).toThrow(ForfeitPlayUnread);
    for (const play of [{ kind: "none" }, { kind: "started" }] as const) {
      expect(() => bracketCaseOf(drive({ sport: "badminton", asked: se("home", "disqualification"), forfeitPlay: play })), play.kind).toThrow(SanctionEndUnjudged);
      expect(() => bracketCaseOf(drive({ sport: "badminton", asked: se("home", "disqualification"), forfeitPlay: play })), play.kind).toThrow(/not under way/);
    }
  });
});

// I-3 (Task 15 review): the W2b forfeit is one of the oracle's actions. Every expected answer below is the rulebook's
// (X-RS-1 reasons and phases, X-RS-3 / PF-2 writers, X-DW-1 / X-DW-3 double walkovers, X-DE-1 the forfeit loser,
// BG-WO-2 chess, plan D3 R2-R4 and D19), never the family's code.
describe("I-3: a W2b forfeit and a double walkover reach the oracle as its forfeit action, and the comparison counts them", () => {
  const fw = (by: "home" | "away", reason: (typeof REFERENCE_FORFEIT_REASONS)[number], at: "before_start" | "after_start"): RequestedOutcome => ({ kind: "forfeit", by, reason, at });

  it("a forfeit is the forfeit action — offender, reason and writer (the harness posts as the organiser) — on the play the drive recorded; a double walkover is offender `both`, a walkover; the next-match line goes through", () => {
    const of = (asked: RequestedOutcome, over: Partial<BracketDrive> = {}) => bracketCaseOf(drive({ asked, ...over }));
    let checked = 0;
    for (const reason of REFERENCE_FORFEIT_REASONS) {
      for (const by of ["home", "away"] as const) {
        expect(of(fw(by, reason, "after_start")), `${by} ${reason}`).toMatchObject({ play: { kind: "in_progress" }, actions: [{ kind: "forfeit", offender: by, reason, by: "organiser" }], hasNextMatch: true });
        checked++;
      }
    }
    expect(checked).toBe(REFERENCE_FORFEIT_REASONS.length * 2);
    expect(of(fw("away", "walkover", "before_start"))).toMatchObject({ play: { kind: "none" }, actions: [{ kind: "forfeit", offender: "away", reason: "walkover", by: "organiser" }] });
    expect(of({ kind: "double_walkover" })).toMatchObject({ play: { kind: "none" }, actions: [{ kind: "forfeit", offender: "both", reason: "walkover", by: "organiser" }], hasNextMatch: true });
    expect(of({ kind: "double_walkover" }, { next: { line: "none" } })).toMatchObject({ hasNextMatch: false });
    // X-DW-3's line is a double walkover's alone: a one-sided forfeit whose line is unread is still judged.
    expect(of(fw("home", "walkover", "before_start"), { next: { line: "unresolved", why: "x" } })).toMatchObject({ actions: [{ kind: "forfeit", offender: "home" }] });
    // The play is the drive's own record, never a default.
    expect(() => of(fw("home", "retired", "after_start"), { forfeitPlay: null })).toThrow(ForfeitPlayUnread);
    expect(() => of({ kind: "double_walkover" }, { forfeitPlay: null })).toThrow(ForfeitPlayUnread);
  });

  const page = (seated: string | null): Partial<BracketDrive> => ({ stageKind: "page_playoff", loser: { line: "seat", target: "pp-q2", slot: "home", seated } });
  const AGREE: readonly [string, BracketDrive][] = [
    ["a walkover before play (X-RS-1, X-WO-1): forfeited, the opponent advances by walkover", drive({ asked: fw("away", "walkover", "before_start"), status: "forfeited", outcome: award("a", "b", "walkover") })],
    ["a retirement in play (X-RT-1)", drive({ asked: fw("home", "retired", "after_start"), status: "forfeited", outcome: award("b", "a", "retired") })],
    ["a disqualification in play (X-RS-1)", drive({ asked: fw("away", "disqualified", "after_start"), status: "forfeited", outcome: award("a", "b", "disqualified") })],
    ["a chess walkover with the game under way (BG-WO-2)", drive({ sport: "boardgame", asked: fw("home", "walkover", "after_start"), status: "forfeited", outcome: award("b", "a", "walkover") })],
    ["a double walkover with a next match (X-DW-1): forfeited, nobody advances", drive({ asked: { kind: "double_walkover" }, status: "forfeited", outcome: { kind: "double_walkover" } })],
    ["a ladder double walkover (D19: a ladder wires no feed edge)", drive({ stageKind: "ladder", asked: { kind: "double_walkover" }, next: { line: "none" }, status: "forfeited", outcome: { kind: "double_walkover" } })],
    ["a forfeit's loser is not seated on the loser line (X-DE-1)", drive({ ...page(null), asked: fw("away", "walkover", "before_start"), status: "forfeited", outcome: award("a", "b", "walkover") })],
    ["a double walkover seats nobody on the loser line (X-DW-1)", drive({ ...page(null), asked: { kind: "double_walkover" }, status: "forfeited", outcome: { kind: "double_walkover" } })],
  ];

  it("positive: every rulebook-correct forfeit answer agrees, counted (a forfeit's method is its reason, so the old `play` reading reds every row here)", () => {
    let judged = 0;
    for (const [label, d] of AGREE) {
      expect(judgeDrive(d), label).toMatchObject({ judged: true, ok: true });
      judged++;
    }
    expect(judged).toBe(AGREE.length);
  });

  it("negative: a wrong product, or a forfeit the rules refuse, reds on exactly what is wrong", () => {
    const wrong: readonly [string, BracketDrive, RegExp][] = [
      ["a walkover left decided", drive({ asked: fw("away", "walkover", "before_start"), status: "decided", outcome: award("a", "b", "walkover") }), /status: oracle forfeited, product decided/],
      ["the award to the offender", drive({ asked: fw("away", "walkover", "before_start"), status: "forfeited", outcome: award("b", "a", "walkover") }), /oracle says home advances, product advanced away/],
      ["a walkover recorded as a retirement", drive({ asked: fw("away", "walkover", "before_start"), status: "forfeited", outcome: award("a", "b", "retired") }), /method: oracle walkover, product retired/],
      ["a walkover recorded as a play win", drive({ asked: fw("away", "walkover", "before_start"), status: "forfeited", outcome: win("a") }), /method: oracle walkover, product play/],
      ["a forfeit that advanced nobody", drive({ asked: fw("home", "retired", "after_start"), status: "forfeited", outcome: null }), /product advanced nobody/],
      ["a double walkover that advanced somebody", drive({ asked: { kind: "double_walkover" }, status: "forfeited", outcome: win("a") }), /oracle says nobody advances, product advanced a/],
      ["a double walkover accepted on a final (X-DW-3)", drive({ asked: { kind: "double_walkover" }, next: { line: "none" }, status: "forfeited", outcome: { kind: "double_walkover" } }), /refuses action 0 with DOUBLE_WALKOVER_NO_NEXT_MATCH/],
      ["a retirement accepted before play (D3 R4)", drive({ asked: fw("home", "retired", "before_start"), status: "forfeited", outcome: award("b", "a", "retired") }), /refuses action 0 with FORFEIT_REASON_WRONG_PHASE/],
      ["a football walkover accepted with the match under way (D3 R2)", drive({ asked: fw("home", "walkover", "after_start"), status: "forfeited", outcome: award("b", "a", "walkover") }), /refuses action 0 with FORFEIT_REASON_WRONG_PHASE/],
      ["`withdrew` accepted from the organiser (PF-2)", drive({ asked: fw("home", "withdrew", "before_start"), status: "forfeited", outcome: award("b", "a", "withdrew") }), /refuses action 0 with INVALID_EVENT/],
      ["a forfeit's loser seated on the loser line (X-DE-1)", drive({ ...page("b"), asked: fw("away", "walkover", "before_start"), status: "forfeited", outcome: award("a", "b", "walkover") }), /loser: oracle seats nobody on pp-q2 home \(a forfeit's loser\), product seated b/],
    ];
    let reds = 0;
    for (const [label, d, why] of wrong) {
      const j = judgeDrive(d);
      expect(j, label).toMatchObject({ judged: true, ok: false });
      expect(j.judged ? j.note : "", label).toMatch(why);
      reds++;
    }
    expect(reds).toBe(wrong.length);
  });

  it("forfeitPlayOf reads the play from the stream the harness posted, over every sport: a walkover is bare (none), a retirement follows START (in_progress once a sport event is played, started on a bare START — ruling 112); a stream that is not a forfeit, or follows a result, is refused by name", () => {
    let walkovers = 0;
    let retirements = 0;
    let unbuilt = 0;
    for (const sport of SPORT_KEYS) {
      const cfg = stageCfg(sport, resolveSportCfg(sport, offlineBuilderDefault(sport)), "knockout", offlineBuilderDefault(sport));
      const gen = (outcome: RequestedOutcome) => generateStream({ sportKey: sport, cfg, stageKind: "knockout", home: "h", away: "a", outcome });
      expect(forfeitPlayOf(sport, cfg, "h", "a", gen(fw("away", "walkover", "before_start"))), sport).toEqual({ kind: "none" });
      expect(forfeitPlayOf(sport, cfg, "h", "a", gen({ kind: "double_walkover" })), sport).toEqual({ kind: "none" });
      walkovers++;
      let retired: ReturnType<typeof gen>;
      try {
        retired = gen(fw("home", "retired", "after_start"));
      } catch (e) {
        if (!(e instanceof OutcomeUnreachable) && !(e instanceof GeneratorUnsupported)) throw e;
        unbuilt++;
        continue;
      }
      const playedAny = retired.slice(retired.findIndex((e) => e.type === "core.start") + 1, -1).some((e) => !e.type.startsWith("core."));
      expect(forfeitPlayOf(sport, cfg, "h", "a", retired), sport).toEqual({ kind: playedAny ? "in_progress" : "started" });
      // Ruling 112: the same forfeit on a bare START — nothing played — reads as started.
      expect(forfeitPlayOf(sport, cfg, "h", "a", [{ type: "core.start", payload: {} }, retired.at(-1)!]), `${sport} bare start`).toEqual({ kind: "started" });
      retirements++;
    }
    expect(walkovers).toBe(SPORT_KEYS.length);
    expect(retirements).toBeGreaterThan(0);
    expect(retirements + unbuilt).toBe(SPORT_KEYS.length);
    const fcfg = resolveSportCfg("football", offlineBuilderDefault("football"));
    const won = generateStream({ sportKey: "football", cfg: fcfg, stageKind: "knockout", home: "h", away: "a", outcome: { kind: "win", winner: "home" } });
    expect(() => forfeitPlayOf("football", fcfg, "h", "a", won)).toThrow(/not its core\.forfeit/);
    expect(() => forfeitPlayOf("football", fcfg, "h", "a", [...won, { type: "core.forfeit", payload: { by: "a", reason: "retired" } }])).toThrow(ForfeitPlayUnread);
    const ccfg = stageCfg("boardgame", resolveSportCfg("boardgame", offlineBuilderDefault("boardgame")), "knockout", offlineBuilderDefault("boardgame"));
    const drawn = generateStream({ sportKey: "boardgame", cfg: ccfg, stageKind: "knockout", home: "h", away: "a", outcome: { kind: "tiebreak", rung: "rapid", winner: "home" } }).slice(0, 2);
    expect(() => forfeitPlayOf("boardgame", ccfg, "h", "a", [...drawn, { type: "core.forfeit", payload: { by: "a", reason: "walkover" } }])).toThrow(/drawn chess game/);
  });

  it("nextLineOf: a final (both grand finals of a reset), a last rung, a third-place match and a match whose two sides meet again in one fixture feed no next match (X-DW-3, loop F I-5), every other bracket match does — read from the engine's wiring, swept over every bracket generator; a ladder feeds none (D19); an unreadable layout is unresolved by name", () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `e${i + 1}`);
    const rowsOf = (gen: { fixtures: readonly { id: string; home?: string; away?: string }[] }): FixtureRow[] =>
      gen.fixtures.map((g, i) => ({ id: `row-${g.id}`, stage_id: "s", pool_id: null, round_no: 1, fixture_no: i + 1, home_entrant_id: g.home ?? null, away_entrant_id: g.away ?? null, status: "scheduled", outcome: null, ext_key: g.id }));
    const shapes: readonly [string, Record<string, unknown>, ReturnType<typeof generateSingleElim>][] = [
      ["knockout", { thirdPlace: true }, generateSingleElim({ entrants: ids(8), thirdPlace: true })],
      ["knockout", {}, generateSingleElim({ entrants: ids(8), thirdPlace: false })],
      ["page_playoff", {}, generatePagePlayoff({ entrants: ids(4) })],
      ["stepladder", {}, generateStepladder({ entrants: ids(4) })],
      ["double_elim", {}, generateDoubleElim({ entrants: ids(4) })],
      ["double_elim", { bracketReset: true }, generateDoubleElim({ entrants: ids(4), bracketReset: true })],
      ["double_elim", {}, generateDoubleElim({ entrants: ids(2) })],
      ["double_elim", { bracketReset: true }, generateDoubleElim({ entrants: ids(2), bracketReset: true })],
    ];
    // The product's rule (apps/web bracket-next-match.ts, loop F I-5), read off the engine's own declarations: its isFinal
    // and thirdPlace flags (both grand finals of a reset are isFinal), and a fixture fed from BOTH sides of one match —
    // that match only replays its own two entrants (a reset's grand final, a two-entrant double elim's winners' match).
    let none = 0;
    let next = 0;
    let rematches = 0;
    for (const [kind, config, gen] of shapes) {
      const rows = rowsOf(gen);
      const fixtures = gen.fixtures as readonly { id: string; isFinal?: boolean; thirdPlace?: boolean; homeFrom?: { fixtureId: string }; awayFrom?: { fixtureId: string } }[];
      const rematch = (id: string) => fixtures.some((h) => h.homeFrom?.fixtureId === id && h.awayFrom?.fixtureId === id);
      for (const g of fixtures) {
        const terminal = g.isFinal === true || g.thirdPlace === true || rematch(g.id);
        const line = nextLineOf(kind, config, rows.find((r) => r.ext_key === g.id)!, rows);
        expect(line.line, `${kind} ${JSON.stringify(config)} of ${gen.fixtures.length} ${g.id}`).toBe(terminal ? "none" : "next");
        if (terminal) none++; else next++;
        if (rematch(g.id)) rematches++;
      }
    }
    // A reset's grand final at 4 and at 2, and the 2-entrant winners' match with and without a reset: four rematches.
    expect(rematches).toBe(4);
    expect(none).toBeGreaterThanOrEqual(shapes.length); // every shape has at least its final
    expect(next).toBeGreaterThan(0);
    const ko = rowsOf(generateSingleElim({ entrants: ids(4), thirdPlace: false }));
    expect(nextLineOf("ladder", {}, ko[0]!, ko)).toEqual({ line: "none" });
    expect(nextLineOf("knockout", {}, { ...ko[0]!, ext_key: null }, ko)).toEqual({ line: "unresolved", why: expect.stringMatching(/carries no ext_key/) });
    expect(nextLineOf("league", {}, ko[0]!, ko)).toEqual({ line: "unresolved", why: expect.stringMatching(/no bracket generator for 'league'/) });
    // The one-line-per-side guards, reached with an injected layout (loserSeatOf's rule): pp-q1's winner, then its
    // loser, wired into two different fixtures is unresolved by name; the engine's own layout is the positive pair, and
    // names the WINNER line's target (pp-final), not the loser's (pp-q2).
    const pp = rowsOf(generatePagePlayoff({ entrants: ids(4) }));
    const twice = (side: "winner" | "loser") => ({ page_playoff: () => ({ rounds: 3, fixtures: [
      { id: "pp-q1", round: 0, home: "e1", away: "e2" }, { id: "pp-elim", round: 0, home: "e3", away: "e4" },
      { id: "pp-q2", round: 1, homeFrom: { fixtureId: "pp-q1", side }, awayFrom: { fixtureId: "pp-elim", side: "winner" as const } },
      { id: "pp-final", round: 2, isFinal: true, homeFrom: { fixtureId: "pp-q1", side }, awayFrom: { fixtureId: "pp-q2", side: "winner" as const } },
    ] }) }) as unknown as Parameters<typeof nextLineOf>[4];
    for (const side of ["winner", "loser"] as const) {
      expect(nextLineOf("page_playoff", {}, pp[0]!, pp, twice(side)), side).toEqual({ line: "unresolved", why: expect.stringMatching(new RegExp(`wires 2 ${side} lines out of pp-q1`)) });
    }
    expect(nextLineOf("page_playoff", {}, pp[0]!, pp)).toEqual({ line: "next", target: "pp-final" });
  });

  it("the comparison counts the W2b forfeits it judged: N of M in its reason; forfeits driven and none judged FAILS, and so does a run that owed them and drove none (zero judged, R25)", () => {
    const st: ObservedRun = { caseId: "c", facts: [], withdrawal: null, configEdit: null, stages: [{ id: "s1", seq: 1, kind: "knockout", config: {}, field: ["a", "b"], fieldSource: "division", fixtures: [], standings: [], generates: [], pairRounds: [], complete: null }] };
    const rec = (...ds: BracketDrive[]) => { const r = new Recorder(); r.bracketDrives.push(...ds); return r; };
    const good = drive({ asked: { kind: "win", winner: "home" }, outcome: win("a") });
    const dw = drive({ fixtureId: "f3", asked: { kind: "double_walkover" }, status: "forfeited", outcome: { kind: "double_walkover" } });
    const wo = drive({ fixtureId: "f4", asked: fw("away", "walkover", "before_start"), status: "forfeited", outcome: award("a", "b", "walkover") });
    const unread = drive({ fixtureId: "f5", asked: { kind: "double_walkover" }, next: { line: "unresolved", why: "fixture f5 carries no ext_key" }, status: "forfeited", outcome: { kind: "double_walkover" } });
    const both = referenceBracketFinish(rec(good, dw, wo), st);
    expect(both).toMatchObject({ verdict: "pass", checked: 3 });
    expect(both.reason).toMatch(/forfeits and double walkovers: 2 of 2 judged/);
    const none = referenceBracketFinish(rec(good, unread), st);
    expect(none.verdict).toBe("fail");
    expect(none.evidence.join("\n")).toMatch(/forfeits and double walkovers: 0 of 1 judged/);
    // Owed: the scenario's own forfeits land on this bracket — zero driven is zero judged, a failure.
    const owed = referenceBracketFinish(rec(good), st, { forfeitsOwed: true });
    expect(owed.verdict).toBe("fail");
    expect(owed.evidence.join("\n")).toMatch(/0 of 0 judged/);
    // The positive pairs: owed and judged passes; not owed and none driven says nothing about forfeits.
    expect(referenceBracketFinish(rec(good, wo), st, { forfeitsOwed: true })).toMatchObject({ verdict: "pass", checked: 2 });
    const plain = referenceBracketFinish(rec(good), st);
    expect(plain).toMatchObject({ verdict: "pass", checked: 1 });
    expect(plain.reason).not.toMatch(/forfeits and double walkovers/);
  });

  it("through a driver: WO-PRE and RT-PART on the knockout fake judge every forfeit they drove, over every sport, and the count is reported", async () => {
    let cases = 0;
    let judged = 0;
    for (const key of ["WO-PRE", "RT-PART"] as const) {
      for (const cell of w2bCells(key).filter((c) => c.row === "knockout")) {
        const variant = offlineBuilderDefault(cell.sport);
        const spec: CaseSpec = { caseId: `knockout|${cell.sport}|${variant}|${key}`, row: "knockout", sport: cell.sport, variant, scenario: key, canary: false };
        const out = await SCENARIOS[key].run({ driver: new FakeKnockoutDriver(), spec, orgSlug: "o", cfg: resolveSportCfg(cell.sport, variant), tag: "t", denied: [] });
        const check = out.assertions.find((c) => c.id === "life-reference-bracket-finish");
        expect(check, `${key} ${cell.sport}`).toBeDefined();
        expect(`${check!.verdict}: ${check!.reason}`, `${key} ${cell.sport}`).toMatch(/^pass/);
        const m = /forfeits and double walkovers: (\d+) of (\d+) judged/.exec(check!.reason);
        expect(m, `${key} ${cell.sport}: ${check!.reason}`).not.toBeNull();
        expect(Number(m![1]), `${key} ${cell.sport}`).toBe(Number(m![2]));
        expect(Number(m![1]), `${key} ${cell.sport}`).toBeGreaterThan(0);
        judged += Number(m![1]);
        cases++;
      }
    }
    expect(cases).toBeGreaterThan(SPORT_KEYS.length); // WO-PRE on every sport, RT-PART on those that build a retirement
    expect(judged).toBeGreaterThanOrEqual(cases);
    process.stderr.write(`I-3 judged: ${judged} W2b forfeit drive(s) over ${cases} knockout case(s)\n`);
  });

  it("through a driver: a product that refuses every walkover has each refusal JUDGED against the oracle (review I-1: a refused bare forfeit is a drive, never dropped) — the check fails by name, every walkover counted (the sweep above is its positive pair)", async () => {
    class RefusesForfeits extends FakeKnockoutDriver {
      override forfeit(id: string): Promise<never> { return Promise.reject(new RefusedCall("POST", `/api/v1/fixtures/${id}/events`, 409, "FORFEIT_REASON_WRONG_PHASE", "refused on purpose")); }
    }
    const sport = "football";
    const variant = offlineBuilderDefault(sport);
    const spec: CaseSpec = { caseId: `knockout|${sport}|${variant}|WO-PRE`, row: "knockout", sport, variant, scenario: "WO-PRE", canary: false };
    const out = await SCENARIOS["WO-PRE"].run({ driver: new RefusesForfeits(), spec, orgSlug: "o", cfg: resolveSportCfg(sport, variant), tag: "t", denied: [] });
    const check = out.assertions.find((c) => c.id === "life-reference-bracket-finish")!;
    expect(check.verdict).toBe("fail");
    const refused = check.evidence.filter((e) => /refusal: the product refused it 409 FORFEIT_REASON_WRONG_PHASE, the oracle accepts it/.test(e));
    expect(refused.length, check.evidence.join("\n")).toBeGreaterThan(0);
    // Every walkover the scenario asked for is among them: one a round of the knockout of 8 (three rounds).
    expect(refused.length).toBe(3);
  });

  it("through a driver: a W2b scenario on a bracket OWES its forfeits — a product whose fixtures are already under way when the hook looks leaves it nothing to forfeit, and the check fails by name '0 of 0 judged' (the sweep above is its positive pair)", async () => {
    // Since review I-1 a refused BARE forfeit is a drive, so refusing walkovers no longer empties the count, and a
    // refused retirement throws out of RT-PART by name. Zero forfeit drives is now the hook finding no scheduled fixture
    // in any round. The play loop still decides every match, so the run looks whole, and only the owed rule reds.
    class StartsUnderWay extends FakeKnockoutDriver {
      override rows() { return super.rows().map((r) => (r.status === "scheduled" ? { ...r, status: "in_play" } : r)); }
    }
    const sport = "football";
    const variant = offlineBuilderDefault(sport);
    const spec: CaseSpec = { caseId: `knockout|${sport}|${variant}|WO-PRE`, row: "knockout", sport, variant, scenario: "WO-PRE", canary: false };
    const out = await SCENARIOS["WO-PRE"].run({ driver: new StartsUnderWay(), spec, orgSlug: "o", cfg: resolveSportCfg(sport, variant), tag: "t", denied: [] });
    const check = out.assertions.find((c) => c.id === "life-reference-bracket-finish")!;
    expect(`${check.verdict}: ${check.evidence.join(" | ")}`).toMatch(/^fail: .*0 of 0 judged/);
    // It is the forfeits that are missing, not the bracket: every decided match was still judged.
    expect(check.checked).toBeGreaterThan(1);
  });

  it("judgeDrive (review I-1): a refused drive is judged against the oracle's refusal — the same code passes, another code or a refusal the oracle does not make fails by name, and an accepted write the oracle refuses still fails", () => {
    const dwFinal = { asked: { kind: "double_walkover" } as const, next: { line: "none" } as const, status: "scheduled", outcome: null };
    const agree = judgeDrive(drive({ ...dwFinal, refusal: { status: 409, code: "DOUBLE_WALKOVER_NO_NEXT_MATCH" } }));
    expect(agree).toMatchObject({ judged: true, ok: true });
    const other = judgeDrive(drive({ ...dwFinal, refusal: { status: 422, code: "FORFEIT_REASON_WRONG_PHASE" } }));
    expect(other).toMatchObject({ judged: true, ok: false, note: expect.stringMatching(/refusal: the oracle refuses action 0 with DOUBLE_WALKOVER_NO_NEXT_MATCH, the product 422 FORFEIT_REASON_WRONG_PHASE/) });
    const uncoded = judgeDrive(drive({ ...dwFinal, refusal: { status: 500, code: null } }));
    expect(uncoded).toMatchObject({ judged: true, ok: false, note: expect.stringMatching(/the product 500 \(no code\)/) });
    // A walkover the oracle accepts, refused by the product, the fixture left scheduled.
    const wo = judgeDrive(drive({ asked: fw("away", "walkover", "before_start"), status: "scheduled", outcome: null, refusal: { status: 409, code: "FORFEIT_REASON_WRONG_PHASE" } }));
    expect(wo).toMatchObject({ judged: true, ok: false, note: expect.stringMatching(/refusal: the product refused it 409 FORFEIT_REASON_WRONG_PHASE, the oracle accepts it/) });
    // Accepted where the oracle refuses: the existing line, unchanged.
    expect(judgeDrive(drive({ ...dwFinal, status: "forfeited", outcome: { kind: "double_walkover" } }))).toMatchObject({ judged: true, ok: false, note: expect.stringMatching(/the oracle refuses action 0 with DOUBLE_WALKOVER_NO_NEXT_MATCH, which the harness drove as legal/) });
  });

  it("through a driver: a double walkover decided on the page-playoff fake carries the ENGINE's next line — pp-elim feeds pp-q2 and agrees; pp-final feeds nothing, so a product that accepted it there reds by X-DW-3", async () => {
    const sport = "football";
    const variant = offlineBuilderDefault(sport);
    const driver = new FakeKnockoutDriver({ pagePlayoff: true });
    const spec: CaseSpec = { caseId: "page_playoff_only|football|DW-ALL", row: "page_playoff_only", sport, variant, scenario: "DW-ALL", canary: false };
    const ctx = { driver, spec, orgSlug: "o", cfg: resolveSportCfg(sport, variant), tag: "t", denied: [] };
    const rec = new Recorder();
    const setup = await setUpDivision(ctx, rec, 4);
    await driver.start();
    const row = (key: string) => driver.fixtures.find((f) => f.ext_key === key)!;
    await decideFixture(ctx, rec, setup, row("pp-elim"), { kind: "double_walkover" }, setup.stage);
    const elim = rec.bracketDrives.at(-1)!;
    expect(elim.next).toEqual({ line: "next", target: "pp-q2" });
    expect(elim.forfeitPlay).toEqual({ kind: "none" });
    expect(judgeDrive(elim)).toMatchObject({ judged: true, ok: true });
    // The final, seated by hand so it can be driven: a product that accepts a double walkover there is wrong (X-DW-3).
    // The fake refuses one there, as the server does — so the wrong product is this fake with the rule switched off.
    driver.feeds.set(row("pp-final").id, { to: "nowhere", slot: "home_entrant_id" });
    const final = row("pp-final");
    const [h, a] = setup.entrants.slice(0, 2).map((e) => e.id);
    Object.assign(final, { home_entrant_id: h, away_entrant_id: a });
    await decideFixture(ctx, rec, setup, final, { kind: "double_walkover" }, setup.stage);
    const fin = rec.bracketDrives.at(-1)!;
    expect(fin.next).toEqual({ line: "none" });
    expect(judgeDrive(fin)).toMatchObject({ judged: true, ok: false, note: expect.stringMatching(/refuses action 0 with DOUBLE_WALKOVER_NO_NEXT_MATCH/) });
  });
});

describe("LIFECYCLE on the knockout fake — the oracle agrees with every sport's bracket, and a wrong product reds the check", () => {
  async function life(sport: string, driver: FakeKnockoutDriver) {
    const variant = offlineBuilderDefault(sport);
    const spec: CaseSpec = { caseId: `knockout|${sport}|${variant}|LIFECYCLE`, row: "knockout", sport, variant, scenario: "LIFECYCLE", canary: false };
    const out = await SCENARIOS.LIFECYCLE.run({ driver, spec, orgSlug: "o", cfg: resolveSportCfg(sport, variant), tag: "t", denied: [] });
    return [...evaluateInvariants(out.observed), ...out.assertions];
  }

  it("positive: every sport's bracket is judged and agrees, with a counted item and the deciders among them", async () => {
    let sports = 0;
    let items = 0;
    for (const sport of SPORT_KEYS) {
      const check = (await life(sport, new FakeKnockoutDriver())).find((c) => c.id === "life-reference-bracket-finish")!;
      expect(check, sport).toMatchObject({ verdict: "pass" });
      expect(check.checked, sport).toBeGreaterThan(0);
      items += check.checked;
      sports++;
    }
    expect(sports).toBe(SPORT_KEYS.length);
    expect(items).toBeGreaterThanOrEqual(sports);
  });

  it("negative: a product that leaves every settled match ABANDONED reds the reference check on its status (and the positive pair above passes)", async () => {
    class SettleLeavesAbandoned extends FakeKnockoutDriver {
      override async postStream(id: string, events: Parameters<FakeKnockoutDriver["postStream"]>[1], prefix = "") {
        const out = await super.postStream(id, events, prefix);
        if (events.at(-1)?.type !== "core.settle") return out;
        const f = this.fixtures.find((x) => x.id === id)!;
        f.status = "abandoned";
        return out.map((p, i) => (i === out.length - 1 ? { ...p, status: "abandoned" } : p));
      }
    }
    const checks = await life("football", new SettleLeavesAbandoned());
    const check = checks.find((c) => c.id === "life-reference-bracket-finish")!;
    expect(check.verdict).toBe("fail");
    expect(check.evidence.join("\n")).toMatch(/status: oracle decided, product abandoned/);
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// W6 app PR B Task 12 (design 6.4 "The seam it replaces", 6.6 T6-b / T6-h; calls 23): a double elimination is judged against the
// REFERENCE (@seazn/reference: doubleElimFeeds, placesRB6), never against the engine's own generator. Before this, loserSeatOf took
// its expectation from BRACKET_OF.double_elim = generateDoubleElim, so a wrong drop order agreed with itself.
// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
describe("T6-h: a double elimination's loser seat is read from the reference's feeds (RB6-X1 to X3), never from the engine's generator", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `e${i + 1}`);
  const rowsOf = (gen: { fixtures: readonly { id: string; home?: string; away?: string }[] }, over: Record<string, Partial<FixtureRow>> = {}): FixtureRow[] =>
    gen.fixtures.map((g, i) => ({ id: `row-${g.id}`, stage_id: "s", pool_id: null, round_no: 1, fixture_no: i + 1, home_entrant_id: g.home ?? null, away_entrant_id: g.away ?? null, status: "scheduled", outcome: null, ext_key: g.id, ...over[g.id] }));
  const rowOf = (rows: readonly FixtureRow[], extKey: string): FixtureRow => rows.find((r) => r.ext_key === extKey)!;
  /** The engine's double elimination with its drop rounds wired STRAIGHT (WB round r game i drops into LB game i): wrong from 8 entrants,
   *  where RB6-X2 reverses WB round 2's drops (c = 0). Built here from the generator's own rows, so only the edges differ. */
  const straightGen = (field: readonly string[], cfg: Record<string, unknown>) => {
    const g = generateDoubleElim({ entrants: field, ...(cfg.bracketReset === true ? { bracketReset: true } : {}) });
    return {
      rounds: g.rounds,
      fixtures: g.fixtures.map((f) => {
        const m = /^lb-r(\d+)-i(\d+)$/.exec(f.id);
        if (m === null || Number(m[1]) % 2 === 0) return f;
        return { ...f, awayFrom: { fixtureId: `wb-r${(Number(m[1]) - 1) / 2 + 1}-i${m[2]}`, side: "loser" as const } };
      }),
    };
  };
  const STRAIGHT = { double_elim: straightGen } as unknown as typeof BRACKET_OF;
  /** The product's key of a rulebook line: WB 2.1 is wb-r1-i0, LB 2.2 is lb-r1-i1 (the engine's ids, which the product stores as ext_key). */
  const keyOf = (label: string): string => {
    const m = /^([WL]B) (\d+)\.(\d+)$/.exec(label)!;
    return `${m[1]!.toLowerCase()}-r${Number(m[2]) - 1}-i${Number(m[3]) - 1}`;
  };
  /** Where the REFERENCE says each winners'-bracket loser is seated: ext_key of the WB game -> ext_key of the LB line (doubleElimFeeds). */
  const referenceDrops = (frame: number): Map<string, string> => {
    const out = new Map<string, string>();
    for (const l of doubleElimFeeds(frame)) for (const f of [l.home, l.away]) if (f.side === "loser") out.set(keyOf(f.line), keyOf(l.line));
    return out;
  };

  it("T6-h a wrong drop order is a red by name: WB 2.1's loser belongs in LB 2.2 (RB6-X2, c = 0 reversed), and straight rows seat it in LB 2.1", () => {
    const wb21 = "wb-r1-i0";
    const seatedStraight = { [wb21]: { home_entrant_id: "e1", away_entrant_id: "e4" }, "lb-r1-i0": { away_entrant_id: "e4" } };
    const wrong = rowsOf(straightGen(ids(8), {}), seatedStraight);
    // differential: today the check agrees with whatever generateDoubleElim returns - handed the straight layout, it expects LB 2.1 and passes
    const seat = loserSeatOf("double_elim", {}, rowOf(wrong, wb21), wrong, STRAIGHT);
    expect(seat).toEqual({ line: "seat", target: "lb-r1-i1", slot: "either", seated: null, elsewhere: ["lb-r1-i0"] });
    const d = drive({ stageKind: "double_elim", home: "e1", away: "e4", asked: { kind: "win", winner: "home" }, status: "decided", outcome: win("e1"), loser: seat });
    const j = judgeDrive(d);
    expect(j).toMatchObject({ judged: true, ok: false });
    expect(j.judged ? j.note : "").toMatch(/loser: oracle seats away \(e4\) in LB 2\.2, product seated nobody \(it sits in LB 2\.1\)/);
    // the crossed rows (the engine's own, which agree with the rulebook) pass
    const right = rowsOf(generateDoubleElim({ entrants: ids(8) }), { [wb21]: { home_entrant_id: "e1", away_entrant_id: "e4" }, "lb-r1-i1": { away_entrant_id: "e4" } });
    const ok = loserSeatOf("double_elim", {}, rowOf(right, wb21), right, STRAIGHT);
    expect(ok).toEqual({ line: "seat", target: "lb-r1-i1", slot: "either", seated: "e4" });
    expect(judgeDrive({ ...d, loser: ok })).toMatchObject({ judged: true, ok: true, loserNotJudged: null });
  });

  it("T6-h the reference's drop is the verdict at 4, 8, 16 and 32: every WB loser line is judged (count from doubleElimFeeds), straight rows red exactly where the maps differ, crossed rows never", () => {
    let judged = 0;
    let expectedLines = 0;
    const redsAt = new Map<number, string[]>();
    const dropsAt = new Map<number, Map<string, string>>();
    for (const frame of [4, 8, 16, 32]) {
      const drops = referenceDrops(frame);
      dropsAt.set(frame, drops);
      expectedLines += doubleElimFeeds(frame).flatMap((l) => [l.home, l.away]).filter((f) => f.side === "loser").length;
      for (const [label, gen] of [["crossed", generateDoubleElim({ entrants: ids(frame) })], ["straight", straightGen(ids(frame), {})]] as const) {
        const over: Record<string, Partial<FixtureRow>> = {};
        // seat each WB loser where the PRODUCT (this layout) put it: the layout's own loser edge
        for (const g of gen.fixtures) for (const [slot, ref] of [["home_entrant_id", g.homeFrom], ["away_entrant_id", g.awayFrom]] as const) {
          if (ref?.side === "loser") over[g.id] = { ...over[g.id], [slot]: `loser-of-${ref.fixtureId}` };
        }
        const rows = rowsOf(gen, over);
        for (const [wb, lb] of drops) {
          const row = rowOf(rows, wb);
          const winner = `winner-of-${wb}`;
          const loser = `loser-of-${wb}`;
          const seat = loserSeatOf("double_elim", {}, { ...row, home_entrant_id: winner, away_entrant_id: loser }, rows, STRAIGHT);
          expect(seat, `${label} ${wb}`).toMatchObject({ line: "seat", target: lb });
          const j = judgeDrive(drive({ stageKind: "double_elim", home: winner, away: loser, asked: { kind: "win", winner: "home" }, status: "decided", outcome: win(winner), loser: seat }));
          judged++;
          if (label === "crossed") expect(j, `crossed ${wb}`).toMatchObject({ judged: true, ok: true });
          else if (j.judged && !j.ok) redsAt.set(frame, [...(redsAt.get(frame) ?? []), wb]);
        }
      }
    }
    expect(judged).toBe(2 * expectedLines);
    expect(expectedLines).toBe(3 + 7 + 15 + 31); // frame - 1 WB losers drop, at every frame
    // straight drops are right at 4 (WB 2.1 is the only WB 2 game) and wrong from 8: RB6-X2's reversal at WB round 2
    expect(redsAt.get(4) ?? []).toEqual([]);
    expect([...(redsAt.get(8) ?? [])].sort()).toEqual(["wb-r1-i0", "wb-r1-i1"]);
    expect([...(redsAt.get(16) ?? [])].sort()).toEqual(["wb-r1-i0", "wb-r1-i1", "wb-r1-i2", "wb-r1-i3"]);
    // the exact red set at EVERY frame, derived from the reference's own drops: a straight edge sends WB round 1's game i into LB 1.(i/2) and every later
    // WB round R's game i into LB game i of round 2R-1 (the identity drop); the rows red exactly where the reference's line is another one
    const straightKey = (wb: string): string => {
      const m = /^wb-r(\d+)-i(\d+)$/.exec(wb)!;
      const r = Number(m[1]);
      const i = Number(m[2]);
      return r === 0 ? `lb-r0-i${i >> 1}` : `lb-r${2 * r - 1}-i${i}`;
    };
    for (const frame of [4, 8, 16, 32]) {
      const differs = [...dropsAt.get(frame)!].filter(([wb, lb]) => straightKey(wb) !== lb).map(([wb]) => wb).sort();
      expect([...(redsAt.get(frame) ?? [])].sort(), `frame ${frame}`).toEqual(differs);
    }
    expect((redsAt.get(32) ?? []).length).toBeGreaterThanOrEqual(8); // at least WB round 2's eight games
    expect([...(redsAt.get(32) ?? [])].filter((k) => /^wb-r1-i\d+$/.test(k)).sort()).toEqual(Array.from({ length: 8 }, (_, i) => `wb-r1-i${i}`));
  });

  it("T6-h a loser line that took the WINNER as well is a red: both of the match's entrants on the loser line reads as 'seated e4 and e1', even when the loser is seated first", () => {
    // e4 (home) loses to e1 (away): the loser line holds both. seated is the first of the pair on the line (the loser, here), alsoSeated the other.
    const rows = rowsOf(generateDoubleElim({ entrants: ids(8) }), { "wb-r1-i0": { home_entrant_id: "e4", away_entrant_id: "e1" }, "lb-r1-i1": { home_entrant_id: "e4", away_entrant_id: "e1" } });
    const seat = loserSeatOf("double_elim", {}, rowOf(rows, "wb-r1-i0"), rows);
    expect(seat).toEqual({ line: "seat", target: "lb-r1-i1", slot: "either", seated: "e4", alsoSeated: "e1" });
    const j = judgeDrive(drive({ stageKind: "double_elim", home: "e4", away: "e1", asked: { kind: "win", winner: "away" }, status: "decided", outcome: win("e1"), loser: seat }));
    expect(j).toMatchObject({ judged: true, ok: false });
    expect(j.judged ? j.note : "").toMatch(/loser: oracle seats home \(e4\) in LB 2\.2, product seated e4 and e1/);
    // the same line holding the loser alone passes
    const alone = loserSeatOf("double_elim", {}, rowOf(rows, "wb-r1-i0"), rows.map((r) => (r.ext_key === "lb-r1-i1" ? { ...r, away_entrant_id: null } : r)));
    expect(alone).toEqual({ line: "seat", target: "lb-r1-i1", slot: "either", seated: "e4" });
    expect(judgeDrive(drive({ stageKind: "double_elim", home: "e4", away: "e1", asked: { kind: "win", winner: "away" }, status: "decided", outcome: win("e1"), loser: alone }))).toMatchObject({ judged: true, ok: true });
  });

  it("T6-h the other three kinds still read their own layout (the generators table), a double elim never does; kinds asserted = 3", () => {
    let kinds = 0;
    const page = rowsOf(generatePagePlayoff({ entrants: ids(4) }));
    expect(loserSeatOf("page_playoff", {}, rowOf(page, "pp-q1"), page)).toEqual({ line: "seat", target: "pp-q2", slot: "home", seated: null });
    kinds++;
    const third = rowsOf(generateSingleElim({ entrants: ids(4), thirdPlace: true }));
    const thirdKey = third.find((r) => r.ext_key!.endsWith("-3p"))!.ext_key!;
    const semis = third.filter((r) => loserSeatOf("knockout", { thirdPlace: true }, r, third).line === "seat");
    expect(semis).toHaveLength(2);
    for (const s of semis) expect(loserSeatOf("knockout", { thirdPlace: true }, s, third)).toMatchObject({ line: "seat", target: thirdKey });
    kinds++;
    const step = rowsOf(generateStepladder({ entrants: ids(4) }));
    expect(step.map((r) => loserSeatOf("stepladder", {}, r, step).line)).toEqual(["none", "none", "none"]);
    kinds++;
    expect(kinds).toBe(3);
    // each of the three still asks the table it is handed (an injected layout moves it), a double elim ignores that table
    const moved = { page_playoff: () => ({ rounds: 3, fixtures: [
      { id: "pp-q1", round: 0, home: "e1", away: "e2" }, { id: "pp-elim", round: 0, home: "e3", away: "e4" },
      { id: "pp-q2", round: 1, homeFrom: { fixtureId: "pp-elim", side: "winner" as const }, awayFrom: { fixtureId: "pp-q1", side: "loser" as const } },
      { id: "pp-final", round: 2, isFinal: true },
    ] }) } as unknown as typeof BRACKET_OF;
    expect(loserSeatOf("page_playoff", {}, rowOf(page, "pp-q1"), page, moved)).toMatchObject({ line: "seat", slot: "away" });
    const de = rowsOf(generateDoubleElim({ entrants: ids(8) }), { "wb-r1-i0": { home_entrant_id: "e1", away_entrant_id: "e4" } });
    expect(loserSeatOf("double_elim", {}, rowOf(de, "wb-r1-i0"), de, STRAIGHT)).toMatchObject({ target: "lb-r1-i1" });
  });

  it("T6-h unresolved, by name, never guessed: a double elim's stored rows that are not the reference's stage; no ext_key; n = 2 reads RB6-E3 (the WB loser plays GF1)", () => {
    const rows = rowsOf(generateDoubleElim({ entrants: ids(8) }));
    expect(loserSeatOf("double_elim", {}, rowOf(rows, "wb-r0-i0"), rows.filter((r) => r.ext_key !== "lb-r1-i1"))).toEqual({ line: "unresolved", why: expect.stringMatching(/is not the stage the product stored/) });
    expect(loserSeatOf("double_elim", {}, { ...rowOf(rows, "wb-r0-i0"), ext_key: undefined }, rows)).toEqual({ line: "unresolved", why: expect.stringMatching(/carries no ext_key/) });
    const two = rowsOf(generateDoubleElim({ entrants: ids(2) }), { "wb-r0-i0": { home_entrant_id: "e1", away_entrant_id: "e2" }, gf: { away_entrant_id: "e2" } });
    expect(loserSeatOf("double_elim", {}, rowOf(two, "wb-r0-i0"), two)).toEqual({ line: "seat", target: "gf", slot: "either", seated: "e2" });
    // a stage's other lines wire no loser: the LB's and the grand finals'
    expect(loserSeatOf("double_elim", {}, rowOf(rows, "lb-r0-i0"), rows)).toEqual({ line: "none" });
    expect(loserSeatOf("double_elim", {}, rowOf(rows, "gf"), rows)).toEqual({ line: "none" });
  });
});

describe("T6-b: the reference comparison checks the full order of places for double_elim (RB6-R9), against placesRB6 over the exits read off the fixtures", () => {
  const field = (n: number) => Array.from({ length: n }, (_, i) => `e${i + 1}`);
  const num = (id: string) => Number(id.slice(1));
  /** A forfeit the helper plays instead of a result: `by` is the side that forfeits, `reason` the product's (FORFEIT_REASONS). Whether the forfeiter
   *  DROPS to the losers' bracket or is OUT is the reference's own declaration (loserDropsRB6), never typed here. */
  interface Forfeit { readonly reason: "walkover" | "retired" | "disqualified" | "withdrew"; readonly by: "home" | "away" }
  interface Played { readonly reset: boolean; readonly gf1?: "wb" | "lb"; readonly resetWinner?: "wb" | "lb"; readonly rounds?: "generator" | "lane"; readonly doubleWalkovers?: readonly string[]; readonly forfeits?: Readonly<Record<string, Forfeit>> }
  interface Res { home: string | null; away: string | null; winner: string | null; loser: string | null; kind: "play" | "award" | "void" | "double_walkover"; forfeiter?: string; reason?: string; out?: boolean }
  /** A finished n-entrant double elimination, played out over the ENGINE's layout (the favourite - the lower number - wins unless a setting says
   *  otherwise): the observed fixtures, and the PRODUCT's places - the engine's own completeBracketStage over the same rows, the real producer. A bye
   *  line is an award with no loser, a line with one dead seat is awarded through (RB6-B2), one with two is void, and a reset not owed is void. */
  function playedOut(n: number, o: Played) {
    const entrants = field(n);
    const gen = generateDoubleElim({ entrants, ...(o.reset ? { bracketReset: true } : {}) });
    const res = new Map<string, Res>();
    const feed = (ref: { fixtureId: string; side: "winner" | "loser" } | undefined): string | null => {
      if (ref === undefined) return null;
      const r = res.get(ref.fixtureId);
      return (ref.side === "winner" ? r?.winner : r?.loser) ?? null;
    };
    const dws = new Set(o.doubleWalkovers ?? []);
    const forfeits = o.forfeits ?? {};
    for (const g of gen.fixtures) {
      const home = g.home ?? feed(g.homeFrom);
      const away = g.away ?? feed(g.awayFrom);
      const gf1 = res.get("gf");
      let r: Res;
      if (g.award !== undefined) r = { home, away: null, winner: g.award, loser: null, kind: "award" };
      else if (g.id === "gf-reset" && !(gf1?.winner !== null && gf1?.winner === gf1?.away)) r = { home: null, away: null, winner: null, loser: null, kind: "void" };
      else if (home === null && away === null) r = { home, away, winner: null, loser: null, kind: "void" };
      else if (home === null || away === null) r = { home, away, winner: home ?? away, loser: null, kind: "award" };
      else if (dws.has(g.id)) r = { home, away, winner: null, loser: null, kind: "double_walkover" };
      else if (forfeits[g.id] !== undefined) {
        const f = forfeits[g.id]!;
        const forfeiter = f.by === "home" ? home : away;
        const winner = f.by === "home" ? away : home;
        // the reason alone takes an entrant out of the stage (withdrew, disqualified: the product marks the row walkedOver "loser"); a one-loss
        // forfeit (walkover, retired) is a plain loss. In the winners' bracket a forfeiter who DROPS is seated on the loser edge and one who is OUT
        // leaves it dead (the line is awarded through); the losers' bracket has no loser edge, a second loss is out whatever the reason.
        const out = loserDropsRB6("double_elim", "WB", f.reason) === "out";
        const drops = g.bracket !== "LB" && !out;
        r = { home, away, winner, loser: drops ? forfeiter : null, kind: "award", forfeiter, reason: f.reason, out };
      } else {
        const homeWins = g.id === "gf" ? o.gf1 !== "lb" : g.id === "gf-reset" ? o.resetWinner !== "wb" : num(home) < num(away);
        r = { home, away, winner: homeWins ? home : away, loser: homeWins ? away : home, kind: "play" };
      }
      res.set(g.id, r);
    }
    const laneRound = (g: (typeof gen.fixtures)[number]): number => (o.rounds !== "lane" ? g.round : g.bracket === "LB" ? Number(/^lb-r(\d+)/.exec(g.id)![1]) : g.id === "gf-reset" ? 1 : g.bracket === "GF" ? 0 : g.round);
    /** The product's STORED status (fixtures.status): a played result is finalized, an award or a double walkover is forfeited (append-event.ts,
     *  fed-seats.ts), a line the cascade voided is abandoned. The engine's words come only from engineFixtureStatus. */
    const statusOf = (r: Res) => (r.kind === "play" ? "finalized" : r.kind === "void" ? "abandoned" : "forfeited");
    const rows: BracketFixture[] = gen.fixtures.map((g) => {
      const r = res.get(g.id)!;
      return {
        id: g.id, ...(g.bracket === undefined ? {} : { bracket: g.bracket }), round: laneRound(g), ...(g.isFinal === true ? { isFinal: true } : {}), ...(g.conditional === true ? { conditional: true } : {}),
        status: engineFixtureStatus(statusOf(r)), ...(r.home === null ? {} : { home: r.home }), ...(r.away === null ? {} : { away: r.away }), ...(r.winner === null ? {} : { winner: r.winner }), ...(r.forfeiter !== undefined ? { loser: r.forfeiter } : r.loser === null ? {} : { loser: r.loser }),
        ...(r.kind === "double_walkover" ? { walkedOver: "both" as const } : r.out === true ? { walkedOver: "loser" as const } : {}), ...(g.homeFrom === undefined ? {} : { homeFrom: g.homeFrom }), ...(g.awayFrom === undefined ? {} : { awayFrom: g.awayFrom }),
      };
    });
    const done = completeBracketStage({ id: "s", kind: "double_elim", entrants }, rows);
    if (done.title.kind !== "champion") throw new Error("playedOut: a champion title was expected");
    const outcomeOf = (r: Res): ObservedOutcome | null =>
      r.kind === "play" ? win(r.winner!) : r.kind === "award" ? { kind: "award", winner: r.winner!, loser: r.forfeiter ?? null, reason: r.reason ?? "bye" } : r.kind === "double_walkover" ? { kind: "double_walkover" } : null;
    const fixtures: ObservedFixture[] = gen.fixtures.map((g) => {
      const r = res.get(g.id)!;
      return { id: `row-${g.id}`, stageId: "s", poolId: null, roundNo: laneRound(g) + 1, home: r.home, away: r.away, status: statusOf(r), outcome: outcomeOf(r), declared: null, extKey: g.id, ...(g.isFinal === true ? { isFinal: true } : {}) };
    });
    const places: ObservedPlace[] = done.finalRanks.map((p) => ({ entrantId: p.entrantId, rank: p.rank }));
    const title: ObservedTitle = { kind: "champion", champion: done.title.champion };
    const stage: ObservedStage = {
      id: "s", seq: 1, kind: "double_elim", config: o.reset ? { bracketReset: true } : {}, field: entrants, fieldSource: "division", fixtures, standings: [], generates: [], pairRounds: [],
      complete: { status: 200, code: null, completed: true, finalRanks: places.map((p) => p.entrantId), places, title },
    };
    return { stage, places, title, rows };
  }
  const withPlaces = (stage: ObservedStage, places: readonly ObservedPlace[]): ObservedStage => ({ ...stage, complete: { ...stage.complete!, places, finalRanks: places.map((p) => p.entrantId) } });
  const ranksOf = (places: readonly ObservedPlace[]) => places.map((p) => p.rank).sort((a, b) => a - b);

  it("T6-b a full field of 8: the product's places are the rulebook's [1,2,3,4,5,5,7,7] and pass; the strict order [1..8] is a mismatch by name; three at 4th (RB6-R10) passes", () => {
    const { stage, places } = playedOut(8, { reset: false, gf1: "wb" });
    // typed from the rulebook (RB6-R3: LB round 4 and 3 hold one loser each, round 2 two, round 1 two - the ranks shared per round)
    expect(ranksOf(places)).toEqual([1, 2, 3, 4, 5, 5, 7, 7]);
    expect(doubleElimPlacesCheck(stage)).toEqual({ checked: 8, mismatches: [], skipped: [] });
    const strict = places.map((p, i) => ({ entrantId: p.entrantId, rank: i + 1 }));
    const red = doubleElimPlacesCheck(withPlaces(stage, strict));
    expect(red.checked).toBe(8);
    expect(red.mismatches.map((m) => [m.expected, m.actual])).toEqual([[5, 6], [7, 8]]);
    expect(red.mismatches[0]!.entrantId).toBe(places[5]!.entrantId);
    expect(red.mismatches[0]!.why).toMatch(/is ranked 6th, the exit rounds place them 5th/);
    // RB6-R10: a double walkover in LB 2.1 puts both out in LB round 2 with the loser of LB 2.2 - three at 4th, nobody 5th or 6th, 7= below
    const walked = playedOut(8, { reset: false, gf1: "wb", doubleWalkovers: ["lb-r1-i0"] });
    expect(ranksOf(walked.places)).toEqual([1, 2, 3, 4, 4, 4, 7, 7]);
    expect(doubleElimPlacesCheck(walked.stage)).toEqual({ checked: 8, mismatches: [], skipped: [] });
    expect(doubleElimPlacesCheck(withPlaces(walked.stage, walked.places.map((p, i) => ({ entrantId: p.entrantId, rank: i + 1 })))).mismatches).toHaveLength(3);
  });

  it("T6-b a place in the middle moved, or one entrant missing or repeated, is a mismatch naming the entrant; an extra entrant is not ranked by the stage", () => {
    const { stage, places } = playedOut(8, { reset: false, gf1: "wb" });
    const a = places[2]!;
    const b = places[3]!;
    const swapped = places.map((p) => (p === a ? { ...p, rank: b.rank } : p === b ? { ...p, rank: a.rank } : p));
    const r = doubleElimPlacesCheck(withPlaces(stage, swapped));
    expect(r.mismatches.map((m) => m.entrantId).sort()).toEqual([a.entrantId, b.entrantId].sort());
    const missing = doubleElimPlacesCheck(withPlaces(stage, places.slice(0, 7)));
    expect(missing.mismatches).toHaveLength(1);
    expect(missing.mismatches[0]).toMatchObject({ entrantId: places[7]!.entrantId, actual: null, why: expect.stringMatching(/not ranked/) });
    const twice = doubleElimPlacesCheck(withPlaces(stage, [...places, places[0]!]));
    expect(twice.mismatches.some((m) => /ranked twice/.test(m.why))).toBe(true);
    const wrongTitle = doubleElimPlacesCheck({ ...stage, complete: { ...stage.complete!, title: { kind: "champion", champion: places[1]!.entrantId } } });
    expect(wrongTitle.mismatches.some((m) => /crowned/.test(m.why))).toBe(true);
  });

  it("T6-b zero ranked entrants is a failure, not a pass: an observation with no places, an empty list, or no completion at all", () => {
    const { stage } = playedOut(8, { reset: false, gf1: "wb" });
    const bare: ObservedStage = { ...stage, complete: null };
    const noPlaces: ObservedStage = { ...stage, complete: { ...stage.complete!, places: null } };
    const empty = withPlaces(stage, []);
    let failures = 0;
    for (const s of [bare, noPlaces, empty]) {
      const r = doubleElimPlacesCheck(s);
      expect(r.checked).toBe(0);
      expect(r.mismatches).toHaveLength(1);
      expect(r.mismatches[0]!.why).toMatch(/zero entrants ranked/);
      failures++;
    }
    expect(failures).toBe(3);
  });

  it("T6-b sizes 2 to 16 with the reset off and on: 30 observations, every one passes against placesRB6, the top four are unique (RB6-R2), and the strict order reds wherever places are shared", () => {
    let observations = 0;
    let ranked = 0;
    let sharedFields = 0;
    for (let n = 2; n <= 16; n++) {
      for (const reset of [false, true]) {
        // a reset that is OWED and played on the odd fields, the WB champion's GF1 win on the even ones: both reset readings meet every size
        const { stage, places } = playedOut(n, reset ? { reset, gf1: "lb", resetWinner: n % 2 === 0 ? "wb" : "lb" } : { reset, gf1: n % 2 === 0 ? "wb" : "lb" });
        const label = `n=${n} reset ${reset ? "on" : "off"}`;
        const r = doubleElimPlacesCheck(stage);
        expect(r, label).toEqual({ checked: n, mismatches: [], skipped: [] });
        const ranks = ranksOf(places);
        expect(ranks.slice(0, Math.min(n, 4)), label).toEqual([1, 2, 3, 4].slice(0, Math.min(n, 4))); // RB6-R2: 1st to 4th are unique when played
        if (n === 3) expect(ranks, label).toEqual([1, 2, 3]); // RB6-E4: nobody is 4th
        observations++;
        ranked += r.checked;
        if (new Set(ranks).size < n) {
          sharedFields++;
          expect(doubleElimPlacesCheck(withPlaces(stage, places.map((p, i) => ({ entrantId: p.entrantId, rank: i + 1 })))).mismatches.length, `${label} strict`).toBeGreaterThan(0);
        }
      }
    }
    expect(observations).toBe(30);
    expect(ranked).toBe(2 * (2 + 16) * 15 / 2); // every entrant of every field, twice (2 + ... + 16 = 135)
    expect(sharedFields).toBeGreaterThan(0);
  });

  it("T6-b the rounds: places come out the same whether the engine rows carry the generator's rounds (LB = k + L) or the app's per-lane rounds (LB = L), and the check reads neither", () => {
    let compared = 0;
    for (const n of [4, 8, 11, 16]) {
      for (const reset of [false, true]) {
        // a double walkover at WB 2.1 (n >= 8): the exit it puts the pair out at is read off the line's KEY, so a check that read the round numbers
        // instead would place the pair by the generator's round on one observation and the lane's on the other
        const base = { reset, gf1: reset ? ("lb" as const) : ("wb" as const), resetWinner: "lb" as const, doubleWalkovers: n >= 8 ? ["wb-r1-i0"] : [] };
        const generator = playedOut(n, { ...base, rounds: "generator" });
        const lane = playedOut(n, { ...base, rounds: "lane" });
        const label = `n=${n} reset ${reset ? "on" : "off"}`;
        // the two observations differ in every round they carry ...
        expect(generator.stage.fixtures.map((f) => f.roundNo), label).not.toEqual(lane.stage.fixtures.map((f) => f.roundNo));
        expect(generator.rows.map((r) => r.round), label).not.toEqual(lane.rows.map((r) => r.round));
        // ... and the places are the same, as is the check's verdict
        expect([...generator.places].sort((a, b) => a.entrantId.localeCompare(b.entrantId)), label).toEqual([...lane.places].sort((a, b) => a.entrantId.localeCompare(b.entrantId)));
        expect(doubleElimPlacesCheck(generator.stage), label).toEqual(doubleElimPlacesCheck(lane.stage));
        expect(doubleElimPlacesCheck(lane.stage), label).toMatchObject({ checked: n, mismatches: [] });
        compared++;
      }
    }
    expect(compared).toBe(8);
  });

  it("T6-b a vacant title (both finalists walked over) is two 2nds and nobody 1st (RB6-R8), and joint winners are two 1sts; the title kinds are read from the completion", () => {
    const { stage } = playedOut(2, { reset: false, gf1: "wb" });
    const gf = (s: ObservedStage) => s.fixtures.find((f) => f.extKey === "gf")!;
    const vacant: ObservedStage = { ...stage, fixtures: stage.fixtures.map((f) => (f === gf(stage) ? { ...f, status: "forfeited", outcome: { kind: "double_walkover" } } : f)), complete: { ...stage.complete!, title: { kind: "vacant", finalists: ["e1", "e2"] }, places: [{ entrantId: "e1", rank: 2 }, { entrantId: "e2", rank: 2 }] } };
    expect(doubleElimPlacesCheck(vacant)).toEqual({ checked: 2, mismatches: [], skipped: [] });
    // the strict reading (a 1st and a 2nd) is wrong on both: nobody is 1st when both finalists walked over
    expect(doubleElimPlacesCheck(withPlaces(vacant, [{ entrantId: "e1", rank: 1 }, { entrantId: "e2", rank: 1 }])).mismatches).toHaveLength(2);
    expect(doubleElimPlacesCheck(withPlaces(vacant, [{ entrantId: "e1", rank: 1 }, { entrantId: "e2", rank: 2 }])).mismatches).toHaveLength(1);
    const joint: ObservedStage = { ...stage, complete: { ...stage.complete!, title: { kind: "joint", winners: ["e1", "e2"] }, places: [{ entrantId: "e1", rank: 1 }, { entrantId: "e2", rank: 1 }] } };
    expect(doubleElimPlacesCheck(joint)).toEqual({ checked: 2, mismatches: [], skipped: [] });
    expect(doubleElimPlacesCheck(withPlaces(joint, [{ entrantId: "e1", rank: 1 }, { entrantId: "e2", rank: 2 }])).mismatches).toHaveLength(1);
  });

  it("T6-b the check is wired where the loser seat is: life-reference-bracket-finish counts the places of a completed double_elim, reds on the strict order, and names a completion that served none", () => {
    const { stage, places } = playedOut(8, { reset: false, gf1: "wb" });
    const run = (s: ObservedStage): ObservedRun => ({ caseId: "c", facts: [], withdrawal: null, configEdit: null, stages: [s] });
    const ok = referenceBracketFinish(new Recorder(), run(stage));
    expect(ok).toMatchObject({ verdict: "pass", checked: 1 });
    expect(ok.reason).toMatch(/8 entrant\(s\) ranked/);
    const red = referenceBracketFinish(new Recorder(), run(withPlaces(stage, places.map((p, i) => ({ entrantId: p.entrantId, rank: i + 1 })))));
    expect(red.verdict).toBe("fail");
    expect(red.evidence.join("\n")).toMatch(/\(double_elim\) places: 8 entrant\(s\) ranked, 2 mismatch\(es\)/);
    // a completion that served no places (a fake, a model) is named in the reason, not judged and not silently skipped
    const unserved: ObservedStage = { ...stage, id: "s2", seq: 2, complete: { ...stage.complete!, places: null } };
    const mixed = referenceBracketFinish(new Recorder(), { ...run(stage), stages: [stage, unserved] });
    expect(mixed).toMatchObject({ verdict: "pass", checked: 1 });
    expect(mixed.reason).toMatch(/places not observed on 1 completed double_elim stage\(s\)/);
    // ... but on a driver that answers the product's OWN stage_completed event (the HTTP driver) the places are on the wire, and none is a failure
    const wire = referenceBracketFinish(new Recorder(), { ...run(stage), placesServed: true, stages: [stage, unserved] });
    expect(wire.verdict).toBe("fail");
    expect(wire.evidence.join("\n")).toMatch(/stage 2 \(double_elim\) places: the completion served no places, and this driver answers the product's own stage_completed event/);
    expect(referenceBracketFinish(new Recorder(), { ...run(stage), placesServed: true }).verdict).toBe("pass"); // the served stage alone is still green
    // served but EMPTY is a defect of the completion, not "not observed": zero entrants ranked is a failure
    const empty = referenceBracketFinish(new Recorder(), run(withPlaces(stage, [])));
    expect(empty.verdict).toBe("fail");
    expect(empty.evidence.join("\n")).toMatch(/zero entrants ranked/);
    // a run whose only double elimination served no places has nothing to judge: the assertion's own vacuity failure (R25), never a pass
    expect(referenceBracketFinish(new Recorder(), run(unserved)).verdict).toBe("fail");
  });

  it("T6-b the HTTP driver is the one that must serve places: it declares so, the snapshot carries it, and the fakes do not", () => {
    const http = readFileSync(resolve(MATRIX_DIR, "lib/driver/http-driver.ts"), "utf8");
    expect(http).toMatch(/export class HttpDriver implements OrganiserDriver \{\s*\/\*\*[^*]*\*\/\s*readonly servesPlaces = true;/);
    const browser = readFileSync(resolve(MATRIX_DIR, "lib/driver/browser-driver.ts"), "utf8");
    expect(browser).not.toMatch(/servesPlaces/); // the browser's completion is read off the page, which carries none
    expect((new FakeKnockoutDriver({ doubleElim: true }) as OrganiserDriver).servesPlaces).toBeUndefined();
  });

  it("T6-b the gate is the product's STORED status set: SEATING_STATUSES mirrors level-seat.ts and is exactly the DB statuses the engine reads as decided or walkover; the played-out rows carry real DB statuses, three of them", () => {
    const src = readFileSync(resolve(MATRIX_DIR, "../../apps/web/src/server/engine-db/level-seat.ts"), "utf8");
    const declared = /export const SEATING_STATUSES: ReadonlySet<string> = new Set\(\[([^\]]*)\]\)/.exec(src)?.[1];
    expect(declared, "level-seat.ts SEATING_STATUSES").toBeDefined();
    const product = [...declared!.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]!).sort();
    expect(product.length).toBeGreaterThan(0);
    expect([...SEATING_STATUSES].sort()).toEqual(product);
    // independently: the DB statuses the engine's own mapping reads as a decided or a walked-over match
    const byEngine = FIXTURE_STATUSES.filter((st) => ["decided", "walkover"].includes(engineFixtureStatus(st))).sort();
    expect(byEngine.length).toBeGreaterThan(0);
    expect([...SEATING_STATUSES].sort()).toEqual(byEngine);
    // "walkover" is the engine's word, never a stored status - the gate that read it matched no row the product writes
    expect(FIXTURE_STATUSES as readonly string[]).not.toContain("walkover");
    // a reset not owed (the WB champion won GF1) is the line the cascade voids: abandoned
    const { stage } = playedOut(8, { reset: true, gf1: "wb", doubleWalkovers: ["lb-r1-i0"] });
    const stored = new Set(stage.fixtures.map((f) => f.status));
    for (const st of stored) expect(FIXTURE_STATUSES as readonly string[], st).toContain(st);
    expect([...stored].sort()).toEqual(["abandoned", "finalized", "forfeited"]);
    // ... and the same rows stamped with the ENGINE's words (`walkover`, `void`) are no stored status: the double walkover reads as unplayed, so the pair
    // it put out of LB round 2 are placed by their winners' bracket loss instead, and the check says so
    const engineWords: ObservedStage = { ...stage, fixtures: stage.fixtures.map((f) => ({ ...f, status: f.status === "finalized" ? "decided" : f.status === "forfeited" ? "walkover" : "void" })) };
    expect(doubleElimPlacesCheck(stage)).toEqual({ checked: 8, mismatches: [], skipped: [] });
    expect(doubleElimPlacesCheck(engineWords).mismatches.length).toBeGreaterThan(0);
  });

  it("T6-b a forfeit is read by what it does to the loser (RB6-F1 to F4): 4 reasons x 3 lines = 12 observations, each placed by the engine's own completeBracketStage and judged against placesRB6 over the stored (forfeited) rows", () => {
    // WB 1.2 (a forfeit in the winners' bracket's first round), WB 2.1 (its winner would meet the WB champion's side), LB 2.1 (the second loss)
    const lines = ["wb-r0-i1", "wb-r1-i0", "lb-r1-i0"];
    let observed = 0;
    let ranked = 0;
    let droppers = 0;
    let leavers = 0;
    for (const reason of ["walkover", "retired", "disqualified", "withdrew"] as const) {
      for (const line of lines) {
        const { stage, places } = playedOut(8, { reset: false, gf1: "wb", forfeits: { [line]: { reason, by: "away" } } });
        const r = doubleElimPlacesCheck(stage);
        expect(r, `${reason} at ${line}`).toEqual({ checked: 8, mismatches: [], skipped: [] });
        const forfeited = stage.fixtures.find((f) => f.extKey === line)!;
        expect(forfeited.status, `${reason} at ${line}`).toBe("forfeited");
        expect(forfeited.outcome, `${reason} at ${line}`).toMatchObject({ kind: "award", reason });
        expect(places.map((p) => p.entrantId).sort(), `${reason} at ${line}`).toEqual(stage.field.slice().sort());
        observed++;
        ranked += r.checked;
        if (line.startsWith("wb-") && loserDropsRB6("double_elim", "WB", reason) === "drops") droppers++;
        if (line.startsWith("wb-") && loserDropsRB6("double_elim", "WB", reason) === "out") leavers++;
      }
    }
    expect(observed).toBe(12);
    expect(ranked).toBe(12 * 8);
    expect(droppers).toBe(4); // walkover and retired (two WB lines each) are one loss
    expect(leavers).toBe(4); // withdrew and disqualified leave the stage
  });

  it("T6-b a forfeiter who DROPS keeps playing and is placed by their LAST loss; one who LEAVES is placed where they went out (RB6-F4): the two differ, and each reds when read the other way", () => {
    // WB 2.1's loser forfeits by walkover (one loss: drops into LB 2.2, plays on, wins there) against withdrew (out at WB 2.1)
    const drops = playedOut(8, { reset: false, gf1: "wb", forfeits: { "wb-r1-i0": { reason: "walkover", by: "away" } } });
    const leaves = playedOut(8, { reset: false, gf1: "wb", forfeits: { "wb-r1-i0": { reason: "withdrew", by: "away" } } });
    const who = (o: { stage: ObservedStage }) => (o.stage.fixtures.find((f) => f.extKey === "wb-r1-i0")!.outcome as { loser: string }).loser;
    const dropper = who(drops);
    const leaver = who(leaves);
    const rank = (o: { places: readonly ObservedPlace[] }, id: string) => o.places.find((p) => p.entrantId === id)!.rank;
    // the dropper played on in the losers' bracket and finished above the entrant who left at the same line
    expect(rank(drops, dropper)).toBeLessThan(rank(leaves, leaver));
    // read as a plain exit at WB 2.1 (the leaver's reading) the dropper's place is wrong, and the check says so by entrant
    const asLeaver = drops.places.map((p) => (p.entrantId === dropper ? { ...p, rank: rank(leaves, leaver) } : p));
    expect(doubleElimPlacesCheck(withPlaces(drops.stage, asLeaver)).mismatches.map((m) => m.entrantId)).toContain(dropper);
    expect(doubleElimPlacesCheck(drops.stage).mismatches).toEqual([]);
    expect(doubleElimPlacesCheck(leaves.stage).mismatches).toEqual([]);
  });

  it("T6-b a one-sided WITHDRAWAL in the winners' bracket (a 'withdrew' award, the line awarded through) is placed by the line they vacated: checked on the stored rows, never skipped", () => {
    const { stage, places } = playedOut(8, { reset: false, gf1: "wb", forfeits: { "wb-r0-i1": { reason: "withdrew", by: "away" } } });
    const row = stage.fixtures.find((f) => f.extKey === "wb-r0-i1")!;
    expect(row).toMatchObject({ status: "forfeited", outcome: { kind: "award", reason: "withdrew" } });
    const leaver = (row.outcome as { loser: string }).loser;
    expect(doubleElimPlacesCheck(stage)).toEqual({ checked: 8, mismatches: [], skipped: [] });
    // the leaver took no seat in the losers' bracket, yet holds a place, exactly the LB round-1 exits' share (RB6-R3: nobody else went out at WB 1.2)
    expect(stage.fixtures.filter((f) => f.extKey!.startsWith("lb-")).some((f) => f.home === leaver || f.away === leaver)).toBe(false);
    expect(places.find((p) => p.entrantId === leaver)!.rank).toBeGreaterThan(4);
    // dropped from the exits - read as an award with no loser - the leaver has no exit round, and the check names them
    const noLoser: ObservedStage = { ...stage, fixtures: stage.fixtures.map((f) => (f === row ? { ...f, outcome: { ...(f.outcome as object), loser: null } as ObservedOutcome } : f)) };
    expect(doubleElimPlacesCheck(noLoser).mismatches.map((m) => m.entrantId)).toContain(leaver);
  });

  it("T6-b the places check's own guards are reached: no title, a title that names one entrant twice (the reference's refusal), an entrant who lost nothing, and a ranking with nobody in the stage", () => {
    const { stage, places } = playedOut(8, { reset: false, gf1: "wb" });
    // no title on the completion: the places cannot be read, so nothing is checked and it is named
    expect(doubleElimPlacesCheck({ ...stage, complete: { ...stage.complete!, title: null } })).toMatchObject({ checked: 0, mismatches: [{ entrantId: null, why: expect.stringMatching(/carried no title/) }] });
    // the reference refuses a title that ranks one entrant twice (DoubleElimRuledOut entrant-twice): reported by name with its own message, not thrown
    const twice = doubleElimPlacesCheck({ ...stage, complete: { ...stage.complete!, title: { kind: "joint", winners: ["e1", "e1"] } } });
    expect(twice.checked).toBe(0);
    expect(twice.mismatches).toHaveLength(1);
    expect(twice.mismatches[0]!.why).toMatch(/e1 is ranked twice/);
    // a seated entrant who holds no title and lost nothing (the line that would have put them out was never settled): no exit round to place them by
    // (an entrant who lost anywhere has an exit: a winners' bracket loss is already LB round 1's, so only one who never lost reaches the guard)
    const unlucky: ObservedFixture = { id: "row-extra", stageId: "s", poolId: null, roundNo: 1, home: "e9", away: null, status: "scheduled", outcome: null, declared: null, extKey: "wb-r9-i9" };
    const noExit = doubleElimPlacesCheck({ ...stage, fixtures: [...stage.fixtures, unlucky] });
    expect(noExit.mismatches).toEqual([expect.objectContaining({ entrantId: "e9", expected: null, actual: null, why: expect.stringMatching(/holds no title and lost nothing: no exit round/) })]);
    // ranked entrants who sit in no fixture, and nobody expected: zero checked is a failure by name (R25), the skipped named
    const nobody: ObservedStage = { ...stage, fixtures: [], complete: { ...stage.complete!, title: { kind: "joint", winners: [] } as unknown as ObservedTitle, places: [{ entrantId: "ghost", rank: 1 }] } };
    const none = doubleElimPlacesCheck(nobody);
    expect(none.checked).toBe(0);
    expect(none.skipped).toEqual([expect.stringMatching(/^ghost is ranked 1st but sits in no fixture/)]);
    expect(none.mismatches).toEqual([expect.objectContaining({ why: expect.stringMatching(/zero entrants ranked: every ranked entrant sits in no fixture of the stage/) })]);
    // a ranked entrant the stage never seated beside a full order: not judged (skipped), the rest still checked - and referenceBracketFinish SAYS so
    const ghost = withPlaces(stage, [...places, { entrantId: "ghost", rank: 9 }]);
    expect(doubleElimPlacesCheck(ghost)).toMatchObject({ checked: 8, mismatches: [], skipped: [expect.stringMatching(/^ghost is ranked 9th/)] });
    const run: ObservedRun = { caseId: "c", facts: [], withdrawal: null, configEdit: null, stages: [ghost] };
    const finish = referenceBracketFinish(new Recorder(), run);
    expect(finish.verdict).toBe("pass");
    expect(finish.reason).toMatch(/1 ranked entrant\(s\) in no fixture of their stage, not judged \(ghost is ranked 9th/);
    const bad = referenceBracketFinish(new Recorder(), { ...run, stages: [withPlaces(ghost, [...places.map((p, i) => ({ ...p, rank: i + 1 })), { entrantId: "ghost", rank: 9 }])] });
    expect(bad.verdict).toBe("fail");
    expect(bad.evidence.join("\n")).toMatch(/\(not judged: ghost is ranked 9th/);
  });
});
