// Per-sport overlay group 3 H2 + H3 (R18) — the chess facts the engine holds and the wire already carried, read through the ONE
// pure helper (`chessFactsOf`), and the time-control label's text (`timeControlText`, R47); and (H3, the last describes) the carrom
// facts (`carromFactsOf`) read the same way.
//
// Every expected value is the ENGINE's: the colour, board, method and tie-break are read off the folded `BoardgameState`
// (`foldMatch` over the same ledger), the method lists are the engine's exported `DRAWN_METHODS` / `DECISIVE_METHODS`, the
// rungs are `TIEBREAK_RUNGS`, the catalogue is `SHIP1_TIME_CONTROLS`. The inputs are real ledgers folded through the module
// (`newLedger`: every payload parsed by the module's own schema and folded under the write path's strict gate), so the summary
// a test hands the helper is the engine's own `summary()` and its outcome is the fold's.
//
// Anti-vacuity: every sweep reports how many items it checked, and zero is a failure. Empty case first.
import { describe, expect, it } from "vitest";
import { foldMatch } from "@seazn/engine/core";
import {
  ARMAGEDDON_RESULTS,
  DECISIVE_METHODS,
  DRAWN_METHODS,
  TIEBREAK_RUNGS,
  type BoardgameState,
} from "@seazn/engine/sports/boardgame";
import en from "@/dictionaries/en/public.json";
import { t } from "@/lib/i18n-runtime";
import { carromFactsOf, chessFactsOf, timeControlText } from "@/lib/overlay-board-facts";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { SHIP1_TIME_CONTROLS } from "@/server/external-play/time-controls";
import { AWAY, HOME, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { adjust, bankBoard, carromRig, generatorRigs, stateThrough, summaryThrough } from "@/server/overlay/__tests__/_carrom-rig";
import type { CarromState } from "@seazn/engine/sports/carrom";

// The mini-match scores a scorer records on a rung (BG-TS-1). The engine's offer (`TIEBREAK_SCORES`) is not on the barrel, and its
// schema takes any CHESS_SCORE, so these are the INPUT the scorer writes; every test that uses one first asserts the engine's own
// fold recorded exactly it (`state.tiebreak.score`), so a drift in what the engine accepts reddens the premise, not the helper.
const TIEBREAK_SCORES = [null, "1½–½", "2–0"] as const;

const dict = en as Record<string, string>;
const msg = (key: string, vars?: Record<string, string | number>) => t(dict, key, vars);

const NOTHING = { colourOfHome: null, board: null, method: null, tiebreak: null, tiebreakDecided: false } as const;

/** The engine's own state for the ledger so far (its fold), the oracle every expected value below is read from. */
const stateOf = (rig: LedgerRig): BoardgameState =>
  foldMatch(rig.module as never, rig.cfg as never, rig.lineups, rig.events) as unknown as BoardgameState;
const outcomeOf = (rig: LedgerRig) => rig.fold().outcome as OverlayLiveData["outcome"];
const factsOf = (rig: LedgerRig) => chessFactsOf(rig.summary() as never, outcomeOf(rig));

/** A started chess ledger under the classical variant, with `cfg` laid over its default config. */
function started(cfg: Record<string, unknown> = {}): LedgerRig {
  const rig = newLedger("boardgame", { cfg });
  rig.add("core.start", {});
  return rig;
}

describe("chessFactsOf — the empty case, and a detail that is not the engine's", () => {
  it("no summary, a summary with no detail and an outcome of null: every fact is null, the tie-break is not decided", () => {
    expect(chessFactsOf(null, null)).toEqual(NOTHING);
    expect(chessFactsOf({ headline: "vs" }, null)).toEqual(NOTHING);
    expect(chessFactsOf({ headline: "vs", detail: undefined }, null)).toEqual(NOTHING);
  });

  it("garbage in `detail` (and an outcome naming a tie-break nobody played) reads as null, never as a throw", () => {
    const garbage: unknown[] = [
      "not an object",
      42,
      null,
      [],
      [["colorOfHome", "W"]],
      { colorOfHome: "X", board: -1, method: 7, tiebreak: "x" },
      { colorOfHome: "w", board: 1.5, method: "", tiebreak: [] },
      { colorOfHome: 1, board: "3", method: null, tiebreak: { rung: "bullet", score: 5 } },
      { tiebreak: null },
    ];
    let checked = 0;
    for (const detail of garbage) {
      const facts = chessFactsOf({ detail }, { kind: "win", winner: HOME, loser: AWAY, method: "tiebreak_rapid" });
      expect(facts.colourOfHome, JSON.stringify(detail)).toBeNull();
      expect(facts.board, JSON.stringify(detail)).toBeNull();
      expect(facts.method, JSON.stringify(detail)).toBeNull();
      // A tie-break the detail never recorded is not decided, whatever the outcome's method says.
      expect(facts.tiebreakDecided, JSON.stringify(detail)).toBe(false);
      checked++;
    }
    expect(checked).toBe(garbage.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("an object detail with a partly valid tie-break keeps the valid half: a score with no known rung is `{ rung: null, score }`", () => {
    const facts = chessFactsOf({ detail: { tiebreak: { rung: "bullet", score: "1½–½" } } }, null);
    expect(facts.tiebreak).toEqual({ rung: null, score: "1½–½" });
    expect(facts.tiebreakDecided).toBe(false);
  });
});

describe("chessFactsOf — colour, board and method off real ledgers", () => {
  it("a pairing card with WHITE as the home side reads W, with BLACK as the home side reads B — the pair differs, so the sides cannot be swapped", () => {
    const whiteHome = started();
    whiteHome.add("boardgame.pairing", { white: HOME, board: 4 });
    const blackHome = started();
    blackHome.add("boardgame.pairing", { white: AWAY, board: 4 });
    // The oracle: the engine's own state.
    expect(stateOf(whiteHome).colorOfHome, "premise").toBe("W");
    expect(stateOf(blackHome).colorOfHome, "premise").toBe("B");
    expect(factsOf(whiteHome).colourOfHome).toBe(stateOf(whiteHome).colorOfHome);
    expect(factsOf(blackHome).colourOfHome).toBe(stateOf(blackHome).colorOfHome);
    expect(factsOf(whiteHome).colourOfHome).not.toBe(factsOf(blackHome).colourOfHome);
  });

  it("colours OFF (`colors: false`) reads null: the engine states no colour", () => {
    const rig = started({ colors: false });
    expect(stateOf(rig).colorOfHome, "premise: the engine states no colour").toBeNull();
    expect(factsOf(rig).colourOfHome).toBeNull();
  });

  it("the board number is the pairing card's, and null until a card names one", () => {
    const rig = started();
    expect(stateOf(rig).board, "premise: no card yet").toBeUndefined();
    expect(factsOf(rig).board).toBeNull();
    rig.add("boardgame.pairing", { white: HOME, board: 7 });
    expect(stateOf(rig).board, "premise").toBe(7);
    expect(factsOf(rig).board).toBe(7);
  });

  it("a checkmate reads method `checkmate`; before the result the method is null", () => {
    const rig = started();
    expect(factsOf(rig).method).toBeNull();
    rig.add("boardgame.result", { winner: HOME, method: "checkmate" });
    expect(stateOf(rig).method, "premise").toBe("checkmate");
    expect(factsOf(rig).method).toBe("checkmate");
  });

  it("every method the engine's decisive and drawn lists name is read as recorded (counted against the exports)", () => {
    let checked = 0;
    for (const method of [...DECISIVE_METHODS]) {
      const rig = started();
      rig.add("boardgame.result", { winner: HOME, method });
      expect(factsOf(rig).method, `decisive ${method}`).toBe(stateOf(rig).method);
      expect(factsOf(rig).method, `decisive ${method}`).toBe(method);
      checked++;
    }
    for (const method of [...DRAWN_METHODS]) {
      const rig = started();
      rig.add("boardgame.result", { winner: null, method });
      expect(factsOf(rig).method, `drawn ${method}`).toBe(stateOf(rig).method);
      expect(factsOf(rig).method, `drawn ${method}`).toBe(method);
      checked++;
    }
    expect(checked, "every listed method was driven").toBe(DECISIVE_METHODS.length + DRAWN_METHODS.length);
    expect(checked).toBeGreaterThan(0);
  });
});

describe("chessFactsOf — the tie-break", () => {
  /** A bracket game (the stage's rungs on) drawn by agreement: the engine holds it in the tie-break phase. */
  function drawnToTiebreak(): LedgerRig {
    const rig = started({ tiebreak: true });
    rig.add("boardgame.result", { winner: null, method: "agreement" });
    return rig;
  }

  it("a drawn game sent to the tie-break reads `{ rung: null, score: null }` and is not decided", () => {
    const rig = drawnToTiebreak();
    expect(stateOf(rig).phase, "premise: the engine holds the game for the tie-break").toBe("tiebreak");
    expect(stateOf(rig).tiebreak, "premise: pending is `{}`").toEqual({});
    expect(outcomeOf(rig), "premise: no outcome yet").toBeNull();
    const facts = factsOf(rig);
    expect(facts.tiebreak).toEqual({ rung: null, score: null });
    expect(facts.tiebreakDecided).toBe(false);
    // The classical game's own method is still the drawn one.
    expect(facts.method).toBe("agreement");
  });

  it("each rung the engine declares, once decided: the rung, the score the scorer recorded, and `tiebreakDecided`", () => {
    let checked = 0;
    for (const rung of TIEBREAK_RUNGS) {
      const rig = drawnToTiebreak();
      if (rung === "armageddon") rig.add("boardgame.tiebreak", { rung, black: AWAY, result: ARMAGEDDON_RESULTS[0] });
      else rig.add("boardgame.tiebreak", { rung, winner: HOME, score: TIEBREAK_SCORES[1]! });
      const state = stateOf(rig);
      expect(state.phase, `premise: ${rung} closed the game`).toBe("done");
      expect(state.tiebreak?.rung, `premise: the engine recorded ${rung}`).toBe(rung);
      const facts = factsOf(rig);
      expect(facts.tiebreak, rung).toEqual({ rung, score: state.tiebreak?.score ?? null });
      expect(facts.tiebreakDecided, rung).toBe(true);
      expect(facts.method, `${rung}: the drawn game's own method stays`).toBe("agreement");
      checked++;
    }
    expect(checked, "every rung was driven").toBe(TIEBREAK_RUNGS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("a rapid tie-break with its mini-match score carries the score; armageddon records none", () => {
    const rapid = drawnToTiebreak();
    rapid.add("boardgame.tiebreak", { rung: "rapid", winner: AWAY, score: TIEBREAK_SCORES[2]! });
    expect(stateOf(rapid).tiebreak?.score, "premise: the engine recorded the score the scorer wrote").toBe(TIEBREAK_SCORES[2]);
    expect(factsOf(rapid).tiebreak).toEqual({ rung: "rapid", score: TIEBREAK_SCORES[2]! });
    const armageddon = drawnToTiebreak();
    armageddon.add("boardgame.tiebreak", { rung: "armageddon", black: HOME, result: "draw" });
    expect(factsOf(armageddon).tiebreak).toEqual({ rung: "armageddon", score: null });
  });

  it("a game decided without a tie-break has no tie-break and `tiebreakDecided` false — a decisive result never reads as one", () => {
    const rig = started({ tiebreak: true });
    rig.add("boardgame.result", { winner: HOME, method: "resign" });
    expect(outcomeOf(rig)?.kind, "premise: a plain win").toBe("win");
    const facts = factsOf(rig);
    expect(facts.tiebreak).toBeNull();
    expect(facts.tiebreakDecided).toBe(false);
  });

  it("`tiebreakDecided` needs BOTH halves: a recorded rung under any outcome that is not THAT rung's tie-break win reads false (the mirror of the garbage-detail row)", () => {
    // No single engine ledger holds "a rung recorded, the outcome something else": the tie-break closes the game and the engine's own
    // outcome is then exactly that rung's win (asserted below for every rung). So the pair is built from TWO engine ledgers, summary
    // from one and outcome from another - the shape of a frame whose two halves disagree (an outcome that has not arrived yet, or
    // one from a different decision), which the helper must not read as decided.
    const decidedBy = (rung: (typeof TIEBREAK_RUNGS)[number]): LedgerRig => {
      const rig = drawnToTiebreak();
      if (rung === "armageddon") rig.add("boardgame.tiebreak", { rung, black: AWAY, result: ARMAGEDDON_RESULTS[0] });
      else rig.add("boardgame.tiebreak", { rung, winner: HOME, score: TIEBREAK_SCORES[1]! });
      return rig;
    };
    const others: { what: string; outcome: OverlayLiveData["outcome"] }[] = [{ what: "an outcome that has not arrived (null)", outcome: null }];
    const award = drawnToTiebreak();
    award.add("core.forfeit", { by: AWAY, reason: "withdrew" });
    others.push({ what: "a withdrawal's award", outcome: outcomeOf(award) });
    const plain = started({ tiebreak: true });
    plain.add("boardgame.result", { winner: HOME, method: "resign" });
    others.push({ what: "a plain win (resign)", outcome: outcomeOf(plain) });
    others.push({ what: "a draw", outcome: { kind: "draw" } as OverlayLiveData["outcome"] });
    let checked = 0;
    for (const rung of TIEBREAK_RUNGS) {
      const rig = decidedBy(rung);
      const summary = rig.summary() as never;
      const own = outcomeOf(rig) as { kind?: string; method?: string } | null;
      expect(own?.kind, `premise: ${rung}'s own outcome is a win`).toBe("win");
      expect(own?.method, `premise: the engine names the rung in the method`).toBe(`tiebreak_${rung}`);
      expect(chessFactsOf(summary, outcomeOf(rig)).tiebreakDecided, `${rung}: its own pair is decided (the positive pair)`).toBe(true);
      const elsewhere = TIEBREAK_RUNGS.filter((r) => r !== rung).map((r) => ({ what: `${r}'s own tie-break win`, outcome: outcomeOf(decidedBy(r)) }));
      for (const { what, outcome } of [...others, ...elsewhere]) {
        expect(chessFactsOf(summary, outcome).tiebreakDecided, `${rung} recorded, ${what}`).toBe(false);
        checked++;
      }
    }
    expect(checked, "(rung, mismatched outcome) pairs driven").toBe(TIEBREAK_RUNGS.length * (others.length + TIEBREAK_RUNGS.length - 1));
    expect(checked).toBeGreaterThan(0);
  });

  it("a withdrawal over the pending tie-break decides by the award, not by a tie-break: `tiebreakDecided` stays false", () => {
    const rig = drawnToTiebreak();
    rig.add("core.forfeit", { by: AWAY, reason: "withdrew" });
    expect(outcomeOf(rig)?.kind, "premise: the forfeit is an award").toBe("award");
    expect(factsOf(rig).tiebreakDecided).toBe(false);
    expect(factsOf(rig).tiebreak, "the tie-break was never played").toEqual({ rung: null, score: null });
  });
});

describe("timeControlText — the label's text (R47, C8)", () => {
  /** A chess wire for a division whose cfg carries `clock`, through the REAL loader body and projector (`wireOf`). */
  const wireChess = (clock: Record<string, number> | undefined, variant = "classical") => {
    const rig = newLedger("boardgame", { cfg: { variant, ...(clock === undefined ? {} : { clock }) } });
    rig.add("core.start", {});
    return wireOf(rig).chess;
  };

  it("EMPTY CASE: no chess block, and a chess block with no control, answer null", () => {
    expect(timeControlText(null, msg)).toBeNull();
    expect(timeControlText(undefined, msg)).toBeNull();
    expect(timeControlText({ variant: "classical", control: null, controlKey: null }, msg)).toBeNull();
    const none = wireChess(undefined);
    expect(none, "premise: the wire carries a chess block even with no clock").toEqual({ variant: "classical", control: null, controlKey: null });
    expect(timeControlText(none, msg)).toBeNull();
  });

  it("every catalogue entry, served through the loader's projector, reads as the SERVER's key", () => {
    let checked = 0;
    for (const tc of SHIP1_TIME_CONTROLS) {
      const chess = wireChess({ base: tc.limitSeconds, increment: tc.incrementSeconds });
      expect(chess?.controlKey, `premise: the server names ${tc.key}`).toBe(tc.key);
      expect(timeControlText(chess, msg), tc.key).toBe(tc.key);
      checked++;
    }
    expect(checked).toBe(SHIP1_TIME_CONTROLS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("a clock the catalogue does not hold reads {min}+{inc} from seconds: 5400 s + 30 s is `90+30`, with no increment `{min}+0`", () => {
    const longGame = wireChess({ base: 5400, increment: 30 });
    expect(longGame?.controlKey, "premise: not in the catalogue").toBeNull();
    expect(timeControlText(longGame, msg)).toBe("90+30");
    const noIncrement = wireChess({ base: 2700 });
    expect(noIncrement?.controlKey, "premise: not in the catalogue").toBeNull();
    expect(timeControlText(noIncrement, msg)).toBe("45+0");
    // A base that is not a whole number of minutes keeps its fraction, never rounds into a different control.
    expect(timeControlText({ variant: "blitz", control: { base: 90, increment: 1 }, controlKey: null }, msg)).toBe("1.5+1");
  });

  it("a DELAY reads through its own dictionary key: the control, then the delay in seconds (a delay clock is never a catalogue key)", () => {
    const delayOnly = wireChess({ base: 5400, delay: 30 });
    expect(delayOnly?.controlKey, "premise: a delay clock is never in the catalogue").toBeNull();
    expect(timeControlText(delayOnly, msg)).toBe(msg("overlay.chess.delay", { control: "90", delay: 30 }));
    expect(timeControlText(delayOnly, msg)).toBe("90, 30 s delay");
    // Both knobs: the increment stays in the control the delay is appended to.
    expect(timeControlText(wireChess({ base: 5400, increment: 30, delay: 5 }), msg)).toBe("90+30, 5 s delay");
    // A delay of zero is no delay: the plain control.
    expect(timeControlText({ variant: "classical", control: { base: 600, increment: 5, delay: 0 }, controlKey: null }, msg)).toBe("10+5");
  });

  it("the delay is asked of the DICTIONARY (the key and its variables), never typed here", () => {
    const asked: [string, Record<string, string | number> | undefined][] = [];
    const spy = (key: string, vars?: Record<string, string | number>) => {
      asked.push([key, vars]);
      return `<${key}>`;
    };
    expect(timeControlText({ variant: "classical", control: { base: 5400, delay: 30 }, controlKey: null }, spy)).toBe("<overlay.chess.delay>");
    expect(asked).toEqual([["overlay.chess.delay", { control: "90", delay: 30 }]]);
    // No delay, no dictionary read.
    asked.length = 0;
    timeControlText({ variant: "classical", control: { base: 600, increment: 5 }, controlKey: null }, spy);
    expect(asked).toEqual([]);
  });

  it("garbage in the wire's control (a non-finite base) answers null", () => {
    expect(timeControlText({ variant: "classical", control: { base: Number.NaN }, controlKey: null }, msg)).toBeNull();
    expect(timeControlText({ variant: "classical", control: { base: -60 }, controlKey: null }, msg)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// Group 3 H3 — `carromFactsOf`. Every expected value is read off the engine's FOLDED STATE (`stateThrough`: sides as "home" / "away",
// phase, outcome, each game's boards) while the helper reads the engine's SUMMARY (`detail`: entrant ids) — two routes to one fact.
// ---------------------------------------------------------------------------------------------------------------------------
describe("carromFactsOf — the empty case, and a detail that is not the engine's", () => {
  const NONE = { games: [], live: null, game: 1, board: 1, extraBoard: false, breaker: null, queens: [0, 0] } as const;
  const wire = { carrom: { gameTo: 25, maxBoards: 8, bestOf: 3 }, outcome: null } as const;

  it("no summary, a summary with no detail and garbage in detail all answer the empty facts, never a throw", () => {
    const garbage: unknown[] = [
      undefined,
      "not an object",
      42,
      [],
      {},
      { games: "no" },
      { games: [null, 3, "x"] },
      { games: [{ boards: "x", score: 1, winner: 7 }] },
      { games: [{ boards: [null], score: { home: "1", away: 2 }, winner: null }], breaker: 5, penalties: "x" },
    ];
    let checked = 0;
    for (const detail of garbage) {
      const facts = carromFactsOf({ perSide: [{ entrantId: "H", line: "0" }, { entrantId: "A", line: "0" }], detail }, wire);
      expect(facts.games, JSON.stringify(detail)).toEqual([]);
      expect(facts.queens, JSON.stringify(detail)).toEqual([0, 0]);
      expect(facts.breaker, JSON.stringify(detail)).toBeNull();
      expect(facts.extraBoard, JSON.stringify(detail)).toBe(false);
      checked++;
    }
    expect(carromFactsOf(null, wire)).toEqual(NONE);
    expect(carromFactsOf({ headline: "vs" }, wire)).toEqual(NONE);
    expect(checked).toBe(garbage.length);
  });

  it("a fresh carrom match (started, no board) reads game 1, board 1, an open 0-0 game, no queens and the toss winner as breaker", () => {
    const rig = carromRig({}, "A");
    const state = stateThrough(rig, rig.events.length);
    expect(state.firstBreak, "premise: the toss gave away the first break").toBe("away");
    const facts = carromFactsOf(rig.summary() as never, { carrom: { gameTo: 25, maxBoards: 8, bestOf: 3 }, outcome: null });
    expect(facts).toEqual({ games: [], live: { home: 0, away: 0 }, game: 1, board: 1, extraBoard: false, breaker: 1, queens: [0, 0] });
  });

  it("without the wire's `carrom` block the extra-board flag cannot be known and reads false (the rest still reads)", () => {
    const rig = carromRig({ maxBoards: 2, tieBoard: "extra" });
    bankBoard(rig, HOME, 3);
    bankBoard(rig, AWAY, 3);
    expect(stateThrough(rig, rig.events.length).games[0]!.winner, "premise: level after maxBoards, the game stays open").toBeNull();
    const noBlock = carromFactsOf(rig.summary() as never, { carrom: undefined, outcome: null });
    expect(noBlock.extraBoard).toBe(false);
    expect(noBlock.board, "the board still reads").toBe(3);
    expect(carromFactsOf(rig.summary() as never, { carrom: { gameTo: 25, maxBoards: 2, bestOf: 3 }, outcome: null }).extraBoard, "the positive pair").toBe(true);
  });
});

describe("carromFactsOf — games, the open game, header counters and queens, against the engine's fold at every step", () => {
  const rigs = [...generatorRigs(30), ...generatorRigs(30, { tieBoard: "draw", maxBoards: 3 }), ...generatorRigs(12, { bestOf: 5, maxBoards: 4 })];

  /** The fact set the engine's folded state implies (its own `home`/`away` words, phase and outcome), the oracle for every prefix. */
  function expectedFrom(state: CarromState) {
    const side = (w: "home" | "away") => (w === "home" ? 0 : 1);
    const closed = state.games.filter((g) => g.winner !== null);
    const open = state.outcome === null && state.phase === "live" ? state.games.find((g) => g.winner === null) : undefined;
    const lastGame = state.games[state.games.length - 1]!;
    const shown = open ?? lastGame;
    const queens: [number, number] = [0, 0];
    for (const g of state.games) for (const b of g.boards) if (b.queenScored && b.queenTo !== null) queens[side(b.queenTo)]++;
    // Law 49 (carrom.md): the breaker alternates each board, and each game's first break alternates between the players.
    const gameIndex = state.games.length - 1;
    const breakerSide = (gameIndex + lastGame.boards.length) % 2 === 0 ? state.firstBreak : state.firstBreak === "home" ? "away" : "home";
    return {
      games: closed.map((g) => ({ home: g.score.home, away: g.score.away, winner: g.winner === "draw" ? ("draw" as const) : side(g.winner as "home" | "away") })),
      live: open === undefined ? null : { home: open.score.home, away: open.score.away },
      game: state.games.indexOf(shown) + 1,
      board: open === undefined ? shown.boards.length : shown.boards.length + 1,
      breaker: open === undefined ? null : side(breakerSide),
      queens,
    };
  }

  it("at every prefix of every generator ledger: games, live, game, board, breaker and queens equal the engine's state (counted; a drawn game and a later game among them)", () => {
    let prefixes = 0;
    let drawnSeen = 0;
    let laterGame = 0;
    let decided = 0;
    let queensSeen = 0;
    for (const rig of rigs) {
      for (let seq = 1; seq <= rig.events.length; seq++) {
        const state = stateThrough(rig, seq);
        if (state.phase === "pre") continue; // a toss before the start: nothing in the engine's own summary is a game yet
        const summary = summaryThrough(rig, seq);
        const facts = carromFactsOf(summary as never, { carrom: { gameTo: 25, maxBoards: 8, bestOf: 3 }, outcome: state.outcome as never });
        const want = expectedFrom(state);
        expect({ games: facts.games, live: facts.live, game: facts.game, board: facts.board, breaker: facts.breaker, queens: facts.queens }, `seq ${seq}`).toEqual(want);
        prefixes++;
        if (want.games.some((g) => g.winner === "draw")) drawnSeen++;
        if (want.game > 1) laterGame++;
        if (state.outcome !== null) decided++;
        if (want.queens[0] + want.queens[1] > 0) queensSeen++;
      }
    }
    expect(prefixes, "anti-vacuity: prefixes checked").toBeGreaterThan(0);
    expect(drawnSeen, "a drawn game was reached").toBeGreaterThan(0);
    expect(laterGame, "a later game was reached").toBeGreaterThan(0);
    expect(decided, "a decided match was reached").toBeGreaterThan(0);
    expect(queensSeen, "a queen that counted was reached").toBeGreaterThan(0);
  });

  it("the open game's points are the live row, and a decided match has no live game (the header reads FINAL)", () => {
    const rig = carromRig();
    adjust(rig, HOME, 25, { reason: "other" }); // game 1 to home outright
    const state = stateThrough(rig, rig.events.length);
    expect(state.games.length, "premise: game 2 is open").toBe(2);
    const facts = carromFactsOf(rig.summary() as never, { carrom: { gameTo: 25, maxBoards: 8, bestOf: 3 }, outcome: null });
    expect(facts.games).toEqual([{ home: 25, away: 0, winner: 0 }]);
    expect(facts.live).toEqual({ home: 0, away: 0 });
    expect([facts.game, facts.board]).toEqual([2, 1]);
    adjust(rig, HOME, 25, { reason: "other" });
    const done = carromFactsOf(rig.summary() as never, { carrom: { gameTo: 25, maxBoards: 8, bestOf: 3 }, outcome: rig.fold().outcome as never });
    expect(stateThrough(rig, rig.events.length).outcome?.kind, "premise: the match is decided").toBe("win");
    expect(done.live).toBeNull();
    expect(done.games.map((g) => g.winner)).toEqual([0, 0]);
    expect(done.breaker, "a decided match has no breaker").toBeNull();
  });

  it("an abandoned match (no outcome, `detail.abandoned`) and a forfeited one have no live game either", () => {
    const abandoned = carromRig();
    bankBoard(abandoned, HOME, 3);
    abandoned.add("core.abandon", { reason: "rain" });
    expect(stateThrough(abandoned, abandoned.events.length).phase, "premise").toBe("abandoned");
    expect(carromFactsOf(abandoned.summary() as never, { carrom: undefined, outcome: abandoned.fold().outcome as never }).live).toBeNull();
    const forfeited = carromRig();
    bankBoard(forfeited, HOME, 3);
    forfeited.add("core.forfeit", { by: AWAY, reason: "retired" });
    expect(stateThrough(forfeited, forfeited.events.length).outcome, "premise: an award").not.toBeNull();
    expect(carromFactsOf(forfeited.summary() as never, { carrom: undefined, outcome: forfeited.fold().outcome as never }).live).toBeNull();
  });

  it("the extra board: past `maxBoards` under tieBoard 'extra' a level game goes on and the header's board is the extra one; at the cap it is not", () => {
    const rig = carromRig({ maxBoards: 2, tieBoard: "extra" });
    const wireBlock = { gameTo: 25, maxBoards: 2, bestOf: 3 };
    const at = () => carromFactsOf(rig.summary() as never, { carrom: wireBlock, outcome: null });
    expect([at().board, at().extraBoard], "before any board: board 1 of 2").toEqual([1, false]);
    bankBoard(rig, HOME, 3);
    expect([at().board, at().extraBoard], "board 2 of 2 is the last regular board").toEqual([2, false]);
    bankBoard(rig, AWAY, 3);
    const state = stateThrough(rig, rig.events.length);
    expect(state.games[0]!.winner, "premise: level after maxBoards under the extra rule, the game stays open").toBeNull();
    expect(state.games[0]!.boards.length).toBe(wireBlock.maxBoards);
    expect([at().game, at().board, at().extraBoard], "the sudden-death board").toEqual([1, 3, true]);
    bankBoard(rig, HOME, 1); // the extra board decides it
    expect(stateThrough(rig, rig.events.length).games[0]!.winner).toBe("home");
    expect(at().extraBoard, "game 2's first board is not extra").toBe(false);
  });

  it("under tieBoard 'draw' the board never passes the cap, so no frame reads an extra board (counted over the draw ledgers)", () => {
    let checked = 0;
    for (const rig of generatorRigs(30, { tieBoard: "draw", maxBoards: 3 })) {
      for (let seq = 1; seq <= rig.events.length; seq++) {
        const state = stateThrough(rig, seq);
        if (state.phase === "pre") continue;
        const facts = carromFactsOf(summaryThrough(rig, seq) as never, { carrom: { gameTo: 25, maxBoards: 3, bestOf: 3 }, outcome: state.outcome as never });
        expect(facts.extraBoard, `seq ${seq}`).toBe(false);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("queens are per side and count only a queen the engine CREDITED: a covered queen under the cap rule scores nobody", () => {
    const rig = carromRig({ queenCapAt: 3 });
    // Home covers and wins a board: 1 coin + the queen (score 0 < cap 3) = credited. Away covers and wins at 0: credited. Home again at
    // 4 >= cap: covered and won but NOT credited.
    bankBoard(rig, HOME, 1, { queenTo: HOME });
    bankBoard(rig, AWAY, 1, { queenTo: AWAY });
    bankBoard(rig, AWAY, 1, { queenTo: AWAY });
    bankBoard(rig, HOME, 1, { queenTo: HOME });
    const state = stateThrough(rig, rig.events.length);
    const credited = state.games[0]!.boards.map((b) => b.queenScored);
    expect(credited, "premise: the engine denied some covered queens and credited others").toEqual([true, true, false, false]);
    const facts = carromFactsOf(rig.summary() as never, { carrom: undefined, outcome: null });
    expect(facts.queens).toEqual([1, 1]);
    expect(facts.queens[0] + facts.queens[1], "fewer than the queens covered").toBeLessThan(state.games[0]!.boards.filter((b) => b.queenTo !== null).length);
  });
});
