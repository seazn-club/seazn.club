// Per-sport overlay group 3, H1 — which outcome slabs (MATCH WON, DRAW) the core stages for a design.
//
// THE CHARACTERISATION ORACLE (H1 Step 1, review m18 — committed BEFORE any H1 change). For every registry sport on the design
// the table hands it (`designFor`), and for the legacy bug on every registry sport (the fallback any sport key can draw), the
// outcome moments `stageIncoming` stages on four cases:
//   win     — a decided win reaching the page AFTER it mounted;
//   atMount — the same decision, the page mounted on it (the mount tip is the deciding seq);
//   draw    — a draw decided after mount, where the engine's own WALK reaches one (`null` = NOT MEASURED by the walk: either the engine
//             declares the sport cannot draw under any config it offers, or it can and a named real-producer row below measures it);
//   voided  — the deciding event taken back.
// `TODAY` is what the unmodified code produced, read off a run and committed; H1 must leave every cell as it is (its own
// producer only stages for a design that LISTS it, and no registered design lists it yet — group 3's H6-H8 do).
import { describe, expect, it } from "vitest";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { DESIGN_BY_SPORT, LEGACY_BUG_DESIGN, designFor } from "../designs";
import { OTHER_CHESS } from "../designs/other/other-design";
import type { OutcomeMoment, SportDesign, SportKey } from "../designs/types";
import { momentIdOf } from "../moment-queue";
import { END_KINDS, decidedLedger, stagedAll, stagedEnd } from "./_decided";
import { AWAY, HOME, moduleOf, newLedger } from "@/server/overlay/__tests__/_ledgers";
import { bankBoard, carromRig } from "@/server/overlay/__tests__/_carrom-rig";
import { SIM_CONFIGS } from "@seazn/engine/testkit";

type Cell = readonly string[];
interface Row {
  win: Cell;
  atMount: Cell;
  /** `null` = the walk never reaches a draw on a shipped variant: NOT "cannot draw" (carrom draws under `tieBoard: "draw"`, measured by
   *  its own row below). Guarded against the module's own declaration (`drawingCfgsOf`), never against the walk alone. */
  draw: Cell | null;
  voided: Cell;
}
const NONE: Cell = [];
const WON: Cell = ["matchWon"];
const DRAWN: Cell = ["matchDrawn"];

/** The configs under which the ENGINE's own declaration says a match of this sport can end level (`supportsDraws` on a table stage):
 *  the module's default config, each variant it ships, and the default with ONE string-enum field of its config schema set to each
 *  of that field's options (carrom's `tieBoard: "draw"` is such a flip). Read off the module and its schema, never off a walk. */
export function drawingCfgsOf(sportKey: string): Record<string, unknown>[] {
  const sportModule = moduleOf(sportKey);
  const base = (SIM_CONFIGS[sportKey] ?? {}) as Record<string, unknown>;
  const candidates: Record<string, unknown>[] = [base, ...Object.values((sportModule.variants ?? {}) as Record<string, Record<string, unknown>>)];
  const shape = (sportModule.configSchema as unknown as { shape?: Record<string, unknown> }).shape ?? {};
  for (const [field, schema] of Object.entries(shape)) {
    let inner = schema as { options?: unknown; unwrap?: () => unknown } | undefined;
    for (let depth = 0; depth < 4 && inner !== undefined && inner.options === undefined; depth++) inner = inner.unwrap?.() as typeof inner;
    const options = inner?.options;
    if (!Array.isArray(options) || !options.every((o) => typeof o === "string")) continue;
    for (const option of options) candidates.push({ ...base, [field]: option });
  }
  return candidates.filter((raw) => {
    const parsed = sportModule.configSchema.safeParse(raw);
    return parsed.success && (sportModule.supportsDraws as (cfg: unknown, stage: string) => boolean)(parsed.data, "league");
  });
}
/** Sports whose walk never draws but whose engine can (so the `null` is "not measured", and a REAL row below measures it). */
const UNMEASURED_BY_WALK: readonly string[] = ["carrom"];

/** What the unmodified staging produced (4abc73bfd9), committed, moved by each group 3 switch. The clock-and-goal, set and (H6, H7) other designs list `matchWon`
 *  (groups C14), and the other designs also `matchDrawn`; cricket and the legacy bug list none. The `draw` column is the engine WALK's reach: a sport whose walk
 *  draws is read there (generic's, DRAWN), one whose walk is silent by its own rows (carrom's, by play, in the I3 describe below). */
export const TODAY: Readonly<Record<string, Row>> = {
  badminton: { win: WON, atMount: NONE, draw: null, voided: NONE },
  boardgame: { win: NONE, atMount: NONE, draw: NONE, voided: NONE },
  carrom: { win: WON, atMount: NONE, draw: null, voided: NONE },
  cricket: { win: NONE, atMount: NONE, draw: NONE, voided: NONE },
  football: { win: WON, atMount: NONE, draw: NONE, voided: NONE },
  generic: { win: WON, atMount: NONE, draw: DRAWN, voided: NONE },
  hockey: { win: WON, atMount: NONE, draw: NONE, voided: NONE },
  icehockey: { win: WON, atMount: NONE, draw: NONE, voided: NONE },
  tabletennis: { win: WON, atMount: NONE, draw: null, voided: NONE },
  tennis: { win: WON, atMount: NONE, draw: null, voided: NONE },
  volleyball: { win: WON, atMount: NONE, draw: null, voided: NONE },
};

/** The four cases for one (sport, design): the kinds staged. */
function casesOf(sportKey: string, design: SportDesign): { win: string[]; atMount: string[]; draw: string[] | null; voided: string[] } {
  const won = decidedLedger(sportKey, "win");
  if (won === null) throw new Error(`premise: no walk of ${sportKey} decides a win`);
  const seq = won.deciding.seq;
  const kinds = (list: ReturnType<typeof stagedEnd>) => list.map((m) => m.kind);
  const win = kinds(stagedEnd(sportKey, design, wireOf(won.rig), seq - 1));
  const atMount = kinds(stagedEnd(sportKey, design, wireOf(won.rig), seq));
  // The deciding event taken back: the page mounted before it, so only the undecided wire is left to stage from.
  const undone = decidedLedger(sportKey, "win")!;
  undone.rig.voidOf(undone.deciding);
  const voided = kinds(stagedEnd(sportKey, design, wireOf(undone.rig), seq - 1));
  const drawn = decidedLedger(sportKey, "draw");
  const draw = drawn === null ? null : kinds(stagedEnd(sportKey, design, wireOf(drawn.rig), drawn.deciding.seq - 1));
  return { win, atMount, draw, voided };
}

describe("the characterisation oracle — what staging stages for each registered design TODAY (counted)", () => {
  const SPORTS = Object.keys(DESIGN_BY_SPORT);

  it("the oracle covers exactly the registry's sports; a `null` draw is the walk's silence, and every one is accounted for against the engine's own declaration", () => {
    expect(SPORTS.length, "anti-vacuity: the registry has sports").toBeGreaterThan(0);
    expect(Object.keys(TODAY).sort(), "one row per registered design").toEqual([...SPORTS].sort());
    let guarded = 0;
    let cannot = 0;
    let unmeasured = 0;
    for (const sportKey of SPORTS) {
      const walked = decidedLedger(sportKey, "draw") !== null;
      expect(TODAY[sportKey]!.draw !== null, `${sportKey}: the oracle's draw column agrees with whether the engine's walk reaches a draw`).toBe(walked);
      if (!walked) {
        // The walk is silent. Either the engine declares no config under which the sport draws (so `null` is exact), or it does, and the
        // sport is NAMED as unmeasured-by-the-walk, with its own real row measuring it (the carrom DRAW describe below).
        const engineDraws = drawingCfgsOf(sportKey).length > 0;
        expect(engineDraws, `${sportKey}: a walk-silent sport the engine CAN draw must be named UNMEASURED_BY_WALK`).toBe(UNMEASURED_BY_WALK.includes(sportKey));
        if (engineDraws) unmeasured++;
        else cannot++;
      }
      guarded++;
    }
    expect(guarded).toBe(SPORTS.length);
    expect(unmeasured, "every sport named unmeasured was reached (a stale name is a finding)").toBe(UNMEASURED_BY_WALK.length);
    expect(cannot, "anti-vacuity: some sports the engine declares can never draw").toBeGreaterThan(0);
    expect(
      SPORTS.filter((k) => TODAY[k]!.draw !== null).length,
      "anti-vacuity: some sports draw (so the draw column proves something)",
    ).toBeGreaterThan(0);
  });

  it("every registry sport on ITS design: win / atMount / draw / voided stage exactly the committed kinds", () => {
    let cells = 0;
    let stagedAny = 0;
    for (const sportKey of SPORTS) {
      const design = designFor(sportKey as SportKey);
      const got = casesOf(sportKey, design);
      const want = TODAY[sportKey]!;
      expect(got.win, `${sportKey} (${design.id}): a win decided after mount`).toEqual(want.win);
      expect(got.atMount, `${sportKey}: the same decision, mounted on it`).toEqual(want.atMount);
      expect(got.draw, `${sportKey}: a draw decided after mount`).toEqual(want.draw);
      expect(got.voided, `${sportKey}: the deciding event taken back`).toEqual(want.voided);
      cells += 3 + (got.draw === null ? 0 : 1);
      stagedAny += got.win.length;
    }
    expect(cells, "cells compared: 3 per sport, 4 where it can draw").toBeGreaterThan(SPORTS.length * 3 - 1);
    expect(stagedAny, "anti-vacuity: some design stages MATCH WON on a win, so the win column proves something").toBeGreaterThan(0);
  });

  it("the id a staged MATCH WON carries is the deciding seq plus the ENGINE's winner (the oracle's cells are not just kinds)", () => {
    let checked = 0;
    for (const sportKey of SPORTS) {
      const design = designFor(sportKey as SportKey);
      if (TODAY[sportKey]!.win.length === 0) continue;
      const won = decidedLedger(sportKey, "win")!;
      const ids = stagedEnd(sportKey, design, wireOf(won.rig), won.deciding.seq - 1).map(momentIdOf);
      expect(ids, `${sportKey}`).toEqual([`${won.deciding.seq}:matchWon:${won.outcome.winner}`]);
      checked++;
    }
    expect(checked, "designs that list matchWon").toBe(SPORTS.filter((k) => TODAY[k]!.win.length > 0).length);
    expect(checked).toBeGreaterThan(0);
  });

  it("the legacy bug, the fallback any sport key can draw, stages no outcome moment on any case, on every registry sport", () => {
    expect(LEGACY_BUG_DESIGN.outcomeMoments, "premise: it lists none").toEqual([]);
    let cells = 0;
    for (const sportKey of SPORTS) {
      const got = casesOf(sportKey, LEGACY_BUG_DESIGN);
      expect(got.win, `${sportKey} on the legacy bug`).toEqual([]);
      expect(got.atMount).toEqual([]);
      expect(got.draw ?? []).toEqual([]);
      expect(got.voided).toEqual([]);
      cells += 3 + (got.draw === null ? 0 : 1);
    }
    expect(cells, "cells compared").toBeGreaterThan(SPORTS.length * 3 - 1);
  });
});

// ── H1: the producers are gated BY THE DESIGN's list, and the registered designs list no draw yet ──────────────────────────────
// A design copy that lists a set of outcome producers: every registry sport's decided ledger, staged under it. The kinds come off
// `stagedEnd` (the REAL `stageIncoming`), the winner and the deciding seq off the engine's own fold.
const withMoments = (design: SportDesign, outcomeMoments: readonly OutcomeMoment[]): SportDesign => ({ ...design, outcomeMoments });

describe("H1: each outcome producer is staged only for a design that LISTS it (counted, every registry sport)", () => {
  const SPORTS = Object.keys(DESIGN_BY_SPORT);

  it("a design with outcomeMoments [] stages neither a win's MATCH WON nor a draw's DRAW", () => {
    let cells = 0;
    for (const sportKey of SPORTS) {
      const got = casesOf(sportKey, withMoments(designFor(sportKey as SportKey), []));
      expect(got.win, `${sportKey}: win`).toEqual([]);
      expect(got.draw ?? [], `${sportKey}: draw`).toEqual([]);
      cells += got.draw === null ? 1 : 2;
    }
    expect(cells, "(sport, case) cells: a win everywhere, a draw where the engine's walk reaches one").toBeGreaterThan(SPORTS.length);
  });

  it('["matchWon"] stages the win and NOT the draw; ["matchDrawn"] the draw and NOT the win; both stage both — each kind exactly once', () => {
    let wins = 0;
    let draws = 0;
    for (const sportKey of SPORTS) {
      const base = designFor(sportKey as SportKey);
      const won = casesOf(sportKey, withMoments(base, ["matchWon"]));
      const drawn = casesOf(sportKey, withMoments(base, ["matchDrawn"]));
      const both = casesOf(sportKey, withMoments(base, ["matchWon", "matchDrawn"]));
      expect(won.win, `${sportKey}: matchWon lists the win`).toEqual(["matchWon"]);
      expect(won.draw ?? [], `${sportKey}: matchWon alone stages no DRAW`).toEqual([]);
      expect(drawn.win, `${sportKey}: matchDrawn alone stages no MATCH WON`).toEqual([]);
      expect(both.win, `${sportKey}: both — the win`).toEqual(["matchWon"]);
      if (TODAY[sportKey]!.draw !== null) {
        expect(drawn.draw, `${sportKey}: matchDrawn lists the draw`).toEqual(["matchDrawn"]);
        expect(both.draw, `${sportKey}: both — the draw`).toEqual(["matchDrawn"]);
        draws++;
      } else {
        expect(both.draw, `${sportKey}: a sport that never draws has no draw cell`).toBeNull();
      }
      wins++;
    }
    expect(wins, "every registry sport's win was driven").toBe(SPORTS.length);
    expect(draws, "anti-vacuity: sports that draw by play were driven").toBeGreaterThan(2);
  });

  it("the id a staged DRAW carries is the deciding seq plus its kind, with no winner (the engine's seq, never the code's)", () => {
    let checked = 0;
    for (const sportKey of SPORTS) {
      const drawn = decidedLedger(sportKey, "draw");
      if (drawn === null) continue;
      const design = withMoments(designFor(sportKey as SportKey), ["matchDrawn"]);
      const ids = stagedEnd(sportKey, design, wireOf(drawn.rig), drawn.deciding.seq - 1).map(momentIdOf);
      expect(ids, sportKey).toEqual([`${drawn.deciding.seq}:matchDrawn`]);
      checked++;
    }
    expect(checked, "anti-vacuity").toBeGreaterThan(2);
  });

  it("ONE end moment per decided ledger: a win stages exactly one (≤ 1 of the two producers), a draw at most one, on every registry sport with both listed", () => {
    let ledgers = 0;
    for (const sportKey of SPORTS) {
      const design = withMoments(designFor(sportKey as SportKey), ["matchWon", "matchDrawn"]);
      const win = decidedLedger(sportKey, "win")!;
      expect(stagedEnd(sportKey, design, wireOf(win.rig), win.deciding.seq - 1).length, `${sportKey}: a win`).toBe(1);
      const draw = decidedLedger(sportKey, "draw");
      if (draw !== null) expect(stagedEnd(sportKey, design, wireOf(draw.rig), draw.deciding.seq - 1).length, `${sportKey}: a draw`).toBeLessThanOrEqual(1);
      ledgers += draw === null ? 1 : 2;
    }
    expect(ledgers).toBeGreaterThan(SPORTS.length);
  });

  it("a decision the page MOUNTED on and a deciding event taken back stage neither kind, under a design listing both", () => {
    let cells = 0;
    for (const sportKey of SPORTS) {
      const design = withMoments(designFor(sportKey as SportKey), ["matchWon", "matchDrawn"]);
      for (const kind of ["win", "draw"] as const) {
        const d = decidedLedger(sportKey, kind);
        if (d === null) continue;
        expect(stagedEnd(sportKey, design, wireOf(d.rig), d.deciding.seq), `${sportKey} ${kind}: mounted on it`).toEqual([]);
        d.rig.voidOf(d.deciding);
        expect(stagedEnd(sportKey, design, wireOf(d.rig), d.deciding.seq - 1), `${sportKey} ${kind}: taken back`).toEqual([]);
        cells += 2;
      }
    }
    expect(cells).toBeGreaterThan(SPORTS.length * 2 - 1);
  });

  it("only carrom (H6) and generic (H7) list a draw: chess (H8), every other registered design and the legacy bug list none", () => {
    // The sports whose design lists DRAW, named: a design listing it without drawing the slab (H6-H8) is the inert seam this row guards. Chess (H8) lists none.
    const LISTING_DRAW = ["carrom", "generic"];
    const listing: string[] = [];
    let checked = 0;
    for (const sportKey of SPORTS) {
      if (designFor(sportKey as SportKey).outcomeMoments.includes("matchDrawn")) listing.push(sportKey);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
    expect(listing.sort(), "the designs listing matchDrawn").toEqual(LISTING_DRAW);
    expect(LEGACY_BUG_DESIGN.outcomeMoments).toEqual([]);
  });

  it("chess draws its own design (H8) and lists no outcome producer: MATCH WON and DRAW stage none on it - win 0, draw 0 (the method slab and the DRAW slab are the chess RULE's, counted below)", () => {
    // Named and counted, never skipped (review-3 I3): the switch is a no-op for this row, because the old design's list and chess's are both `[]`.
    const RECORDED = ["boardgame"] as const;
    expect(RECORDED.length, "anti-vacuity: a chess sport is recorded").toBeGreaterThan(0);
    let draws = 0;
    for (const sportKey of RECORDED) {
      expect(designFor(sportKey), `${sportKey} draws the chess design`).toBe(OTHER_CHESS);
      expect(OTHER_CHESS.outcomeMoments, `${sportKey}: it lists no outcome producer`).toEqual([]);
      const win = decidedLedger(sportKey, "win")!;
      expect(win, `${sportKey}: premise, the engine's walk decides a win`).not.toBeNull();
      expect(stagedEnd(sportKey, designFor(sportKey), wireOf(win.rig), win.deciding.seq - 1).length, `${sportKey}: win`).toBe(0);
      const draw = decidedLedger(sportKey, "draw");
      if (draw !== null) {
        expect(stagedEnd(sportKey, designFor(sportKey), wireOf(draw.rig), draw.deciding.seq - 1).length, `${sportKey}: draw`).toBe(0);
        draws++;
      }
    }
    expect(draws, "anti-vacuity: chess has a measured draw").toBeGreaterThan(0);
  });
});

// ── H5: the INTERIM end-moment counts, by name (review-3 I3) ───────────────────────────────────────────────────────────────────
// Group 3 still maps to the legacy bug, whose `outcomeMoments` is `[]` (groups C14), so MATCH WON and DRAW never stage for it and only H5's
// own rules stage an end: a chess result is its method slab (a win) or the DRAW slab (a draw); carrom's deciding board or adjustment and
// generic's `generic.result` card raise nothing. H6 and H7 moved carrom and generic to exactly 1; H8 leaves chess at 1 (pinned); the interim
// never ships on its own (one PR). The end moments are the staged moments of an END kind, plus the chess `result` slab, plus anything the
// DECIDING event itself raised (its ROOT seq is the moment's `seq` for every rule here, R56).
describe("H5: the interim end-moment counts, by name (legacy bug, group 3 sports, counted)", () => {
  const ENDS = [...END_KINDS, "result"];
  const endsOf = (sportKey: string, wire: ReturnType<typeof wireOf>, baseline: number, decidingSeq: number) =>
    stagedAll(sportKey, designFor(sportKey as SportKey), wire, baseline).filter((m) => ENDS.includes(m.kind) || m.seq === decidingSeq);

  it("a chess win stages the method slab (1); a chess draw the DRAW slab (1); a draw decided on the tie-break the DRAW slab ALONE (1)", () => {
    const win = decidedLedger("boardgame", "win")!;
    expect(win, "premise: the engine's walk decides a chess win").not.toBeNull();
    const method = (win.deciding.payload as { method?: string }).method;
    const wins = endsOf("boardgame", wireOf(win.rig), win.deciding.seq - 1, win.deciding.seq);
    expect(wins.length, "a win: exactly one end moment").toBe(1);
    expect(wins[0]!.kind).toBe("result");
    expect(wins[0]!.headline, "the method's word (the engine's own method on the deciding event)").toBe(
      method === undefined ? wireOf(win.rig).recent!.at(-1)!.derived!.resultHeadline : `overlay.chess.method.${method}`,
    );
    expect(method, "premise: the walk's win names a method, so the headline row is the method's word").toBeDefined();

    const draw = decidedLedger("boardgame", "draw")!;
    expect(draw, "premise: the engine's walk reaches a chess draw").not.toBeNull();
    const draws = endsOf("boardgame", wireOf(draw.rig), draw.deciding.seq - 1, draw.deciding.seq);
    expect(draws.map((m) => m.headline), "a draw: exactly the DRAW slab").toEqual(["overlay.moment.draw"]);

    // The drawn game sent to the tie-break and DECIDED there: the result's DRAW slab stays one, the tie-break raises none.
    const tie = newLedger("boardgame", { cfg: { variant: "classical", tiebreak: true } });
    tie.add("core.start", {});
    const result = tie.add("boardgame.result", { winner: null, method: "agreement" });
    const tiebreak = tie.add("boardgame.tiebreak", { rung: "blitz", winner: HOME });
    expect((tie.fold().outcome as { kind?: string } | null)?.kind, "premise: the tie-break decided the game").not.toBe("draw");
    const tied = endsOf("boardgame", wireOf(tie), result.seq - 1, tiebreak.seq);
    expect(tied.map((m) => m.headline), "the DRAW slab alone").toEqual(["overlay.moment.draw"]);
    expect(tied[0]!.seq, "raised by the RESULT event, not the tie-break").toBe(result.seq);
    void AWAY;
  });

  // H7 (the generic switch): the generic design lists both producers, so a decided generic ledger stages EXACTLY ONE end moment - MATCH WON for a win, DRAW for a draw
  // (a `score` card level under `allowDraws`). The `generic.result` card itself raises no rule slab of its own.
  it("a generic win stages exactly ONE end moment (MATCH WON) and a generic draw exactly ONE (DRAW), on the generic design", () => {
    const win = decidedLedger("generic", "win")!;
    expect(win, "premise: the walk decides a generic win").not.toBeNull();
    const wins = endsOf("generic", wireOf(win.rig), win.deciding.seq - 1, win.deciding.seq);
    expect(wins.map((m) => m.kind), "a win: exactly one end moment, MATCH WON").toEqual(["matchWon"]);
    expect(momentIdOf(wins[0]!), "its id is the deciding seq plus the engine's winner").toBe(`${win.deciding.seq}:matchWon:${win.outcome.winner}`);
    const draw = decidedLedger("generic", "draw");
    expect(draw, "premise: the walk reaches a generic draw (a score card level, draws allowed)").not.toBeNull();
    const draws = endsOf("generic", wireOf(draw!.rig), draw!.deciding.seq - 1, draw!.deciding.seq);
    expect(draws.map((m) => m.kind), "a draw: exactly one end moment, DRAW").toEqual(["matchDrawn"]);
    expect(momentIdOf(draws[0]!), "its id is the deciding seq").toBe(`${draw!.deciding.seq}:matchDrawn`);
  });

  // H6 (the carrom switch): the carrom design lists both producers, so a decided carrom ledger stages EXACTLY ONE end moment - MATCH WON for a win. The deciding
  // board's own slabs (BOARD, GAME n WON) are position-keyed, never the deciding seq, and the rules raise no END kind for carrom besides the producers.
  it("a carrom win stages exactly ONE end moment (MATCH WON, keyed on the deciding seq and the engine's winner) on the carrom design", () => {
    const win = decidedLedger("carrom", "win")!;
    expect(win, "premise: the walk decides a carrom win").not.toBeNull();
    const ends = endsOf("carrom", wireOf(win.rig), win.deciding.seq - 1, win.deciding.seq);
    expect(ends.map((m) => m.kind), "exactly one end moment, MATCH WON").toEqual(["matchWon"]);
    expect(momentIdOf(ends[0]!), "its id is the deciding seq plus the engine's winner").toBe(`${win.deciding.seq}:matchWon:${win.outcome.winner}`);
  });
});

// ── I3: carrom CAN draw by play (the oracle's `null` is the walk's silence, not the engine's) ──────────────────────────────────────
// Carrom closes a match level when a game is drawn under the `tieBoard: "draw"` house rule and the games are level once `bestOf` have
// been played (`carrom.js` bankGame). That decision is a `carrom.board.summary` — a SPORT's own deciding type, so the DRAW slab must air
// for a design that lists it — and the organiser's shared abandon (`core.abandon`) is the other way to a draw, which must NOT air one.
// The ledgers are written through the module's schemas and the write path's gate, the outcome and the deciding seq read off the ENGINE's
// fold; the board scores are chosen so the engine's own rules produce the level result (the figures below are inputs, not expectations).
describe("I3: a carrom draw by play stages the DRAW slab once; a shared abandon stages none (real producer, counted)", () => {
  const DRAW_RULE = { tieBoard: "draw", maxBoards: 2 } as const;
  const level = (rig: ReturnType<typeof carromRig>): void => {
    bankBoard(rig, HOME, 4);
    bankBoard(rig, AWAY, 4); // 4-4 after the two boards the game is played to → the game is drawn
  };
  /** bestOf 1: the one game is drawn → the match is level. */
  const oneGame = () => {
    const rig = carromRig({ ...DRAW_RULE, bestOf: 1 });
    level(rig);
    return rig;
  };
  /** bestOf 3: games one and two go one each (HOME leads after two boards, then AWAY), the third is drawn → the match is level. */
  const threeGames = () => {
    const rig = carromRig({ ...DRAW_RULE, bestOf: 3 });
    bankBoard(rig, HOME, 4);
    bankBoard(rig, HOME, 4);
    bankBoard(rig, AWAY, 4);
    bankBoard(rig, AWAY, 4);
    level(rig);
    return rig;
  };
  const LEDGERS = { "bestOf 1, the one game drawn": oneGame, "bestOf 3, one game each then a drawn decider": threeGames } as const;

  it("the engine itself declares carrom drawable under this rule, and not under the ICF default (the premise the oracle's null hides)", () => {
    const sportModule = moduleOf("carrom");
    const supports = (cfg: unknown) => (sportModule.supportsDraws as (c: unknown, stage: string) => boolean)(sportModule.configSchema.parse(cfg), "league");
    expect(supports({ ...DRAW_RULE, bestOf: 1 }), "tieBoard draw").toBe(true);
    expect(supports({ bestOf: 1 }), "the ICF default (tieBoard extra)").toBe(false);
    expect(drawingCfgsOf("carrom").length, "the schema-derived search finds the flip").toBeGreaterThan(0);
  });

  it("the DRAW slab airs exactly once for a design listing it, with the deciding seq in its id, and for no other design", () => {
    let checked = 0;
    for (const [name, build] of Object.entries(LEDGERS)) {
      const rig = build();
      const deciding = rig.events.at(-1)!;
      expect((rig.fold().outcome as { kind?: string } | null)?.kind, `${name}: premise, the engine decided a draw`).toBe("draw");
      expect(deciding.type, `${name}: premise, a SPORT's deciding event (not core.*)`).toBe("carrom.board.summary");
      const wire = wireOf(rig);
      expect(wire.decidedSeq, `${name}: the loader read the engine's deciding seq`).toBe(deciding.seq);

      // H6: the carrom design itself lists the DRAW producer, so the REAL design (no copy) stages exactly one DRAW, keyed on the deciding seq.
      expect(designFor("carrom").outcomeMoments, `${name}: the carrom design lists the DRAW producer`).toContain("matchDrawn");
      expect(stagedEnd("carrom", designFor("carrom"), wire, deciding.seq - 1).map(momentIdOf), `${name}: the real design stages exactly one end moment, the DRAW`).toEqual([`${deciding.seq}:matchDrawn`]);
      const listing = withMoments(designFor("carrom"), ["matchDrawn"]);
      expect(stagedEnd("carrom", listing, wire, deciding.seq - 1).map(momentIdOf), `${name}: exactly one DRAW, keyed on the deciding seq`).toEqual([`${deciding.seq}:matchDrawn`]);
      expect(stagedEnd("carrom", listing, wire, deciding.seq), `${name}: mounted on the decision, nothing airs`).toEqual([]);
      expect(stagedEnd("carrom", withMoments(designFor("carrom"), []), wire, deciding.seq - 1), `${name}: a design not listing it stages none`).toEqual([]);
      expect(stagedEnd("carrom", withMoments(designFor("carrom"), ["matchWon"]), wire, deciding.seq - 1), `${name}: matchWon alone stages none for a draw`).toEqual([]);
      expect(stagedEnd("carrom", LEGACY_BUG_DESIGN, wire, deciding.seq - 1), `${name}: the legacy bug stages none`).toEqual([]);

      rig.voidOf(deciding);
      expect(stagedEnd("carrom", listing, wireOf(rig), deciding.seq - 1), `${name}: the deciding board taken back stages none`).toEqual([]);
      checked++;
    }
    expect(checked, "both ledgers were driven").toBe(Object.keys(LEDGERS).length);
  });

  it("the ICF default (tieBoard extra) plays an EXTRA board past the cap and decides a winner: MATCH WON once and NEVER a DRAW - the DRAW slab is the tieBoard 'draw' house rule's alone (read off the engine, counted)", () => {
    const sportModule = moduleOf("carrom");
    const supports = (cfg: unknown) => (sportModule.supportsDraws as (c: unknown, stage: string) => boolean)(sportModule.configSchema.parse(cfg), "league");
    expect(supports({ maxBoards: 2, bestOf: 1 }), "premise: the engine declares no draw for this rule").toBe(false);
    let checked = 0;
    for (const extraWinner of [HOME, AWAY] as const) {
      const rig = carromRig({ maxBoards: 2, bestOf: 1 });
      bankBoard(rig, HOME, 4);
      bankBoard(rig, AWAY, 4); // level at the cap: the DRAW rule would close the game here; this rule plays on
      expect((rig.fold().outcome as { kind?: string } | null)?.kind ?? null, `${extraWinner}: premise, level at the cap decides nothing under the ICF default`).not.toBe("draw");
      expect(rig.fold().outcome ?? null, `${extraWinner}: premise, the match is still on`).toBeNull();
      const deciding = bankBoard(rig, extraWinner, 3); // the extra board (Law 56b)
      const outcome = rig.fold().outcome as { kind?: string; winner?: string } | null;
      expect(outcome?.kind, `${extraWinner}: premise, the engine decided a win`).not.toBe("draw");
      expect(outcome?.winner, `${extraWinner}: premise, the winner is the extra board's`).toBe(extraWinner);
      const wire = wireOf(rig);
      expect(wire.decidedSeq, `${extraWinner}: the loader read the engine's deciding seq`).toBe(deciding.seq);
      const staged = stagedEnd("carrom", designFor("carrom"), wire, deciding.seq - 1).map(momentIdOf);
      expect(staged, `${extraWinner}: exactly one end moment, MATCH WON`).toEqual([`${deciding.seq}:matchWon:${extraWinner}`]);
      expect(staged.some((id) => id.endsWith(":matchDrawn")), `${extraWinner}: no DRAW`).toBe(false);
      checked++;
    }
    expect(checked, "both extra-board winners driven").toBe(2);
  });

  it("the shared abandon under the same rule reads a draw from the engine and stages NO DRAW (a core.* decision is no sport's)", () => {
    const rig = carromRig({ ...DRAW_RULE, bestOf: 1, abandonPolicy: "share" });
    const abandon = rig.add("core.abandon", { reason: "rain" });
    expect((rig.fold().outcome as { kind?: string } | null)?.kind, "premise: the engine shares the points as a draw").toBe("draw");
    const wire = wireOf(rig);
    expect(wire.decidedType, "premise: the deciding event is the abandon").toBe("core.abandon");
    expect(stagedEnd("carrom", withMoments(designFor("carrom"), ["matchDrawn"]), wire, abandon.seq - 1)).toEqual([]);
    expect(stagedEnd("carrom", designFor("carrom"), wire, abandon.seq - 1), "the REAL carrom design stages no end moment for the abandon either").toEqual([]);
  });
});
