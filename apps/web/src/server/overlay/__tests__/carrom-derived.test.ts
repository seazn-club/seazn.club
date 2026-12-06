// Per-sport overlay group 3 H3 (R18, R52, P26) — carrom's per-event `derived` facts: `carromBoard` (the board an event banked) and
// `carromGame` (the game an event closed), read off the engine's folded state either side of the event by `carromDerivedAt`
// and replayed by the REAL `replayDerived`.
//
// Every expected value below is the ENGINE's: the fold of the ledger through the event (`stateThrough`), summarised by the module's
// own `summary()` (`detailThrough`) — never a table typed here. The generator ledgers are the module's own `arbitraryEvent` walked
// to a decision, so they cross game boundaries; the hand ledgers reach what the generator cannot (a drawn game, an adjustment
// that closes a game, the club-29 queen cap, a Correct).
//
// Anti-vacuity: every sweep reports how many items it checked, and zero is a failure. Empty case first.
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import type { CarromState } from "@seazn/engine/sports/carrom";
import { carrom } from "@seazn/engine/sports/carrom";
import { carromDerivedAt, derivedHookOf } from "../board-derived";
import { PERSON_LEDGERS, AWAY, HOME, newLedger, type LedgerRig } from "./_ledgers";
import { adjust, bankBoard, carromRig, detailThrough, generatorRigs, replayOf, stateThrough } from "./_carrom-rig";

const wide = (rig: LedgerRig) => replayOf(rig, 10_000);
const sideOfId = (rig: LedgerRig, id: string): 0 | 1 => (id === rig.home ? 0 : 1);

/** Wins game 1 outright for `side` with one umpire adjustment of `gameTo` points (the pad's own range). */
const winGameByAdjust = (rig: LedgerRig, side: typeof HOME | typeof AWAY) => adjust(rig, side, (rig.cfg as { gameTo: number }).gameTo, { reason: "other" });

describe("`carromDerivedAt` — the empty cases first", () => {
  it("EMPTY CASE: a toss and a start derive nothing (neither banks a board nor closes a game)", () => {
    const rig = carromRig();
    const replay = wide(rig);
    expect(replay.complete, "premise: replayed whole").toBe(true);
    for (const e of rig.events.filter((x) => x.type === "carrom.toss")) {
      expect(replay.bySeq.get(e.seq)?.carromBoard, "toss").toBeUndefined();
      expect(replay.bySeq.get(e.seq)?.carromGame, "toss").toBeUndefined();
    }
    // The hook itself: the states either side of a toss (real engine states) answer `{}`.
    const toss = rig.events.find((e) => e.type === "carrom.toss")!;
    const before = stateThrough(rig, toss.seq - 1);
    const after = stateThrough(rig, toss.seq);
    expect(carromDerivedAt({ ev: toss as never, before, after, summary: rig.summary() })).toEqual({});
  });

  it("a state that is not carrom's (null, a primitive, a record with no games) answers `{}`, never a throw", () => {
    const ev = { id: "x", fixtureId: "f", seq: 1, type: "carrom.board.summary", payload: {}, recordedAt: "", recordedBy: null };
    const summary = { headline: "0 — 0", perSide: [] };
    let checked = 0;
    for (const junk of [null, undefined, 7, "state", [], {}, { games: "no" }, { games: [null], entrants: {} }, { games: [{ boards: 3 }], entrants: { home: "H", away: "A" } }]) {
      for (const [before, after] of [[junk, junk], [junk, {}], [{}, junk]] as const) {
        expect(carromDerivedAt({ ev: ev as never, before, after, summary }), JSON.stringify(junk)).toEqual({});
        checked++;
      }
    }
    expect(checked).toBe(27);
  });

  it("a REAL carrom state with ONE field corrupted answers `{}` (each guard of the reader is reached, never a throw); the uncorrupted pair derives", () => {
    const rig = carromRig();
    const board = bankBoard(rig, HOME, 4);
    const before = stateThrough(rig, board.seq - 1) as unknown as Record<string, unknown>;
    const after = stateThrough(rig, board.seq) as unknown as { games: { boards: unknown[]; score: Record<string, unknown>; winner: unknown }[]; outcome: unknown };
    const call = (a: unknown) => carromDerivedAt({ ev: board as never, before, after: a, summary: rig.summary() });
    const clone = () => JSON.parse(JSON.stringify(after)) as typeof after;
    expect(Object.keys(call(after)), "premise: the uncorrupted pair derives the board").toEqual(["carromBoard"]);
    const corrupt: [string, (s: typeof after) => unknown][] = [
      ["games not a list", (s) => ({ ...s, games: {} })],
      ["no outcome key", (s) => ({ games: s.games })],
      ["a game that is not a record", (s) => ({ ...s, games: [7] })],
      ["boards not a list (an object)", (s) => ({ ...s, games: [{ ...s.games[0]!, boards: {} }] })],
      ["boards not a list (a number)", (s) => ({ ...s, games: [{ ...s.games[0]!, boards: 3 }] })],
      ["score not a record", (s) => ({ ...s, games: [{ ...s.games[0]!, score: 5 }] })],
      ["a non-numeric score", (s) => ({ ...s, games: [{ ...s.games[0]!, score: { home: "1", away: 0 } }] })],
      ["a winner that is no side", (s) => ({ ...s, games: [{ ...s.games[0]!, winner: "both" }] })],
      ["a board that is not a record", (s) => ({ ...s, games: [{ ...s.games[0]!, boards: [null] }] })],
      ["a board winner that is no side", (s) => ({ ...s, games: [{ ...s.games[0]!, boards: [{ ...(s.games[0]!.boards[0] as object), winner: "draw" }] }] })],
      ["board points not a number", (s) => ({ ...s, games: [{ ...s.games[0]!, boards: [{ ...(s.games[0]!.boards[0] as object), points: "4" }] }] })],
      ["queenScored not a boolean", (s) => ({ ...s, games: [{ ...s.games[0]!, boards: [{ ...(s.games[0]!.boards[0] as object), queenScored: 1 }] }] })],
    ];
    let checked = 0;
    for (const [why, make] of corrupt) {
      expect(call(make(clone())), why).toEqual({});
      checked++;
    }
    expect(checked).toBe(corrupt.length);
    expect(checked).toBeGreaterThan(10);
  });

  it("the table holds carrom beside chess; the lookup answers it by name and nothing else from the registry's other sports", () => {
    expect(typeof carromDerivedAt, "premise: the hook exists").toBe("function");
    expect(derivedHookOf("carrom")).toBe(carromDerivedAt);
    expect(derivedHookOf("boardgame"), "chess keeps its hook").toBeDefined();
    let checked = 0;
    for (const m of builtinModules.filter((mod) => mod.key !== "carrom" && mod.key !== "boardgame")) {
      expect(derivedHookOf(m.key), m.key).toBeUndefined();
      checked++;
    }
    expect(checked).toBe(builtinModules.length - 2);
    expect(checked).toBeGreaterThan(0);
  });

  it("EVERY OTHER SPORT: no `carromBoard` / `carromGame` on any event of its person ledger (counted over the registry)", () => {
    let checked = 0;
    for (const m of builtinModules.filter((mod) => mod.key !== "carrom")) {
      const rig = PERSON_LEDGERS[m.key]!().rig;
      const replay = wide(rig);
      expect(replay.complete, `premise: ${m.key} replayed whole`).toBe(true);
      for (const derived of replay.bySeq.values()) {
        expect("carromBoard" in derived, `${m.key}`).toBe(false);
        expect("carromGame" in derived, `${m.key}`).toBe(false);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: other sports carry derived facts at all").toBeGreaterThan(0);
  });
});

describe("`derived.carromBoard` — a board that leaves its game open", () => {
  it("equals the engine's new board record: its points, its queen credit, its side and its place (game 1, board 1 then 2)", () => {
    const rig = carromRig();
    const first = bankBoard(rig, HOME, 4, { queenTo: HOME });
    const second = bankBoard(rig, AWAY, 2);
    const replay = wide(rig);
    for (const [ev, board, winner] of [[first, 1, HOME], [second, 2, AWAY]] as const) {
      const record = detailThrough(rig, ev.seq)[0]!.boards[board - 1]!;
      expect(replay.bySeq.get(ev.seq)?.carromBoard, `board ${board}`).toEqual({
        game: 1,
        board,
        side: sideOfId(rig, winner),
        points: record.points,
        queenScored: record.queenScored,
      });
      expect(replay.bySeq.get(ev.seq)?.carromGame, `board ${board} leaves the game open`).toBeUndefined();
    }
    // The first board covered the queen (3 + 4 coins = 7 under the ICF default); the second did not (2): the cases differ.
    expect(detailThrough(rig, first.seq)[0]!.boards[0]!.queenScored).toBe(true);
    expect(detailThrough(rig, second.seq)[0]!.boards[1]!.queenScored).toBe(false);
    expect(replay.bySeq.get(first.seq)?.carromBoard?.points).not.toBe(replay.bySeq.get(second.seq)?.carromBoard?.points);
  });

  it("the club-29 queen cap: a winner AT `queenCapAt` banks the board with `queenScored: false` (read off the cfg preset, not typed)", () => {
    const preset = (carrom.variants as Record<string, { queenCapAt: number }>)["club-29"]!;
    const rig = newLedger("carrom", { variant: "club-29" });
    rig.add("core.start", {});
    // Bring home to the cap with one adjustment (the cap is `queenCapAt`, "no queen benefit at 24+"), then bank a queen board.
    adjust(rig, HOME, preset.queenCapAt, { reason: "other" });
    const queenBoard = bankBoard(rig, HOME, 1, { queenTo: HOME });
    const derived = wide(rig).bySeq.get(queenBoard.seq)!;
    const record = detailThrough(rig, queenBoard.seq)[0]!.boards[0]!;
    expect(record.queenScored, "premise: the engine denies the queen at the cap").toBe(false);
    expect(derived.carromBoard).toEqual({ game: 1, board: 1, side: 0, points: record.points, queenScored: false });
    // The positive pair: the same queen board BELOW the cap scores it.
    const below = newLedger("carrom", { variant: "club-29" });
    below.add("core.start", {});
    const belowBoard = bankBoard(below, HOME, 1, { queenTo: HOME });
    expect(wide(below).bySeq.get(belowBoard.seq)?.carromBoard?.queenScored).toBe(true);
  });
});

describe("`derived.carromBoard` / `carromGame` — a board that closes a game, an adjustment that does", () => {
  it("the board that closes game 1 is `{game: 1, board: <its last>}` although the fold already shows game 2 open; game 2's first board is `{game: 2, board: 1}`", () => {
    const rig = carromRig();
    // Home: an adjustment to 22, then a 3-coin board = 25 = gameTo. The closing board is game 1's SECOND board.
    bankBoard(rig, AWAY, 1);
    adjust(rig, HOME, 22, { reason: "other" });
    const closer = bankBoard(rig, HOME, 3);
    const opener = bankBoard(rig, AWAY, 2);
    const replay = wide(rig);
    const afterCloser = stateThrough(rig, closer.seq);
    expect(afterCloser.games.length, "premise: bankGame already opened game 2 in the fold").toBe(2);
    expect(afterCloser.games[0]!.winner, "premise: game 1 is closed").toBe("home");
    const boardsInGame1 = afterCloser.games[0]!.boards.length;
    expect(replay.bySeq.get(closer.seq)?.carromBoard).toMatchObject({ game: 1, board: boardsInGame1, side: 0 });
    expect(replay.bySeq.get(closer.seq)?.carromBoard?.game, "never games.length after the closer").not.toBe(afterCloser.games.length);
    expect(replay.bySeq.get(opener.seq)?.carromBoard).toMatchObject({ game: 2, board: 1, side: 1 });
    expect(replay.bySeq.get(opener.seq)?.carromGame).toBeUndefined();
  });

  it("the closing board carries BOTH: `score` is the engine's game score, `games` the engine's wins per side, `matchOver` false", () => {
    const rig = carromRig();
    adjust(rig, HOME, 22, { reason: "other" });
    const closer = bankBoard(rig, HOME, 3);
    const derived = wide(rig).bySeq.get(closer.seq)!;
    const after = detailThrough(rig, closer.seq);
    expect(after[0]!.winner, "premise: home won game 1").toBe(rig.home);
    expect(derived.carromBoard).toBeDefined();
    expect(derived.carromGame).toEqual({
      game: 1,
      result: 0,
      score: [after[0]!.score.home, after[0]!.score.away],
      games: [after.filter((g) => g.winner === rig.home).length, after.filter((g) => g.winner === rig.away).length],
      matchOver: false,
    });
    expect(derived.carromGame?.games, "one game to home, none to away").toEqual([1, 0]);
  });

  it("an adjustment that closes a game carries `carromGame` ONLY (it banked no board)", () => {
    const rig = carromRig();
    const closer = winGameByAdjust(rig, AWAY);
    const derived = wide(rig).bySeq.get(closer.seq)!;
    expect(stateThrough(rig, closer.seq).games[0]!.winner, "premise: the adjustment closed the game for away").toBe("away");
    expect(derived.carromBoard, "an adjustment banks no board").toBeUndefined();
    expect(derived.carromGame).toEqual({ game: 1, result: 1, score: [0, (rig.cfg as { gameTo: number }).gameTo], games: [0, 1], matchOver: false });
  });

  it("an adjustment that does NOT close the game derives nothing", () => {
    const rig = carromRig();
    const ev = adjust(rig, HOME, 2);
    expect(wide(rig).bySeq.get(ev.seq)?.carromGame).toBeUndefined();
    expect(wide(rig).bySeq.get(ev.seq)?.carromBoard).toBeUndefined();
  });

  it("a DRAWN game (tieBoard 'draw') reads `result: 'draw'` and counts for neither side: `games` is what it was before", () => {
    const rig = carromRig({ tieBoard: "draw", maxBoards: 2 });
    winGameByAdjust(rig, HOME); // game 1 to home: games = [1, 0]
    bankBoard(rig, HOME, 3); // game 2, board 1 (home 3)
    const closer = bankBoard(rig, AWAY, 3); // game 2, board 2: 3-3 after maxBoards under the draw rule
    const state = stateThrough(rig, closer.seq);
    expect(state.games[1]!.winner, "premise: the engine drew game 2").toBe("draw");
    expect(state.gamesDrawn).toBe(1);
    const derived = wide(rig).bySeq.get(closer.seq)!;
    expect(derived.carromGame).toEqual({ game: 2, result: "draw", score: [3, 3], games: [1, 0], matchOver: false });
    expect(derived.carromBoard).toMatchObject({ game: 2, board: 2, side: 1 });
  });

  it("the match-deciding board is `matchOver: true`; the same game-closing board one game earlier is not", () => {
    const rig = carromRig();
    winGameByAdjust(rig, HOME);
    adjust(rig, HOME, 22, { reason: "other" });
    const decider = bankBoard(rig, HOME, 3); // game 2: 25 — the second game win of a best-of-three
    const state = stateThrough(rig, decider.seq);
    expect(state.outcome?.kind, "premise: the engine decided the match").toBe("win");
    expect(wide(rig).bySeq.get(decider.seq)?.carromGame).toMatchObject({ game: 2, result: 0, games: [2, 0], matchOver: true });
  });

  it("a voided board leaves no derived fact: its seq is out of the window and nothing remains for it", () => {
    const rig = carromRig();
    const board = bankBoard(rig, HOME, 5);
    rig.voidOf(board);
    const replay = wide(rig);
    expect(replay.bySeq.has(board.seq)).toBe(false);
    expect([...replay.bySeq.values()].some((d) => d.carromBoard !== undefined), "no carromBoard anywhere").toBe(false);
  });

  it("a Correct re-derives the ORIGINAL board's place: the replacement is the same (game, board) with the corrected points", () => {
    const rig = carromRig();
    const original = bankBoard(rig, HOME, 5);
    rig.voidOf(original);
    const replacement = rig.add("carrom.board.summary", { winner: AWAY, opponentCoinsLeft: 2, queenTo: null }, { replaces: original.id });
    const replay = wide(rig);
    expect(replay.bySeq.has(original.seq), "the original is voided").toBe(false);
    const record = detailThrough(rig, replacement.seq)[0]!.boards[0]!;
    expect(replay.bySeq.get(replacement.seq)?.carromBoard).toEqual({ game: 1, board: 1, side: 1, points: record.points, queenScored: false });
  });
});

describe("carrom `derived` over the engine's generator ledgers — every board and every closed game, against the engine's own summary", () => {
  const rigs = [...generatorRigs(24), ...generatorRigs(24, { tieBoard: "draw", maxBoards: 3 }), ...generatorRigs(12, { bestOf: 5 })];

  it("anti-vacuity: the sweep has ledgers, and at least one crosses a game boundary", () => {
    expect(rigs.length).toBeGreaterThan(0);
    const crossing = rigs.filter((rig) => stateThrough(rig, rig.events.length).games.length > 1);
    expect(crossing.length, "ledgers that crossed a game boundary").toBeGreaterThan(0);
  });

  it("for every event: `carromBoard` iff the engine's boards grew, with the pair, side, points and queen the engine recorded (counted)", () => {
    let boards = 0;
    let closers = 0;
    let secondGameBoards = 0;
    let others = 0;
    for (const rig of rigs) {
      const replay = wide(rig);
      expect(replay.complete, "premise: replayed whole").toBe(true);
      let prev: ReturnType<typeof detailThrough> = [];
      for (const e of rig.fold().active) {
        const now = detailThrough(rig, e.seq);
        const derived = replay.bySeq.get(e.seq);
        const grown = now.findIndex((g, i) => g.boards.length > (prev[i]?.boards.length ?? 0));
        if (grown < 0) {
          expect(derived?.carromBoard, `${rig.events.length} seq ${e.seq} ${e.type}`).toBeUndefined();
          others++;
        } else {
          const record = now[grown]!.boards[now[grown]!.boards.length - 1]!;
          expect(derived?.carromBoard, `seq ${e.seq}`).toEqual({
            game: grown + 1,
            board: now[grown]!.boards.length,
            side: sideOfId(rig, record.winner),
            points: record.points,
            queenScored: record.queenScored,
          });
          boards++;
          if (now[grown]!.winner !== null) closers++;
          if (grown >= 1) secondGameBoards++;
        }
        prev = now;
      }
    }
    expect(boards, "anti-vacuity: boards checked").toBeGreaterThan(0);
    expect(closers, "anti-vacuity: game-closing boards checked").toBeGreaterThan(0);
    expect(secondGameBoards, "anti-vacuity: boards in a later game checked (the pair repeats a board number across games)").toBeGreaterThan(0);
    expect(others, "anti-vacuity: non-board events checked").toBeGreaterThan(0);
  });

  it("for every event: `carromGame` iff the engine closed a game, with its result, score, tally and matchOver (counted; a drawn game among them)", () => {
    let closed = 0;
    let drawn = 0;
    let overs = 0;
    let none = 0;
    for (const rig of rigs) {
      const replay = wide(rig);
      let prev: ReturnType<typeof detailThrough> = [];
      for (const e of rig.fold().active) {
        const now = detailThrough(rig, e.seq);
        const derived = replay.bySeq.get(e.seq);
        const j = now.findIndex((g, i) => g.winner !== null && (prev[i]?.winner ?? null) === null);
        if (j < 0) {
          expect(derived?.carromGame, `seq ${e.seq} ${e.type}`).toBeUndefined();
          none++;
        } else {
          const state: CarromState = stateThrough(rig, e.seq);
          const winnerId = now[j]!.winner!;
          expect(derived?.carromGame, `seq ${e.seq}`).toEqual({
            game: j + 1,
            result: winnerId === "draw" ? "draw" : sideOfId(rig, winnerId),
            score: [now[j]!.score.home, now[j]!.score.away],
            games: [now.filter((g) => g.winner === rig.home).length, now.filter((g) => g.winner === rig.away).length],
            matchOver: state.outcome !== null,
          });
          closed++;
          if (winnerId === "draw") drawn++;
          if (state.outcome !== null) overs++;
        }
        prev = now;
      }
    }
    expect(closed, "anti-vacuity: closed games checked").toBeGreaterThan(0);
    expect(drawn, "anti-vacuity: a drawn game was reached by the sweep").toBeGreaterThan(0);
    expect(overs, "anti-vacuity: a match-deciding close was reached").toBeGreaterThan(0);
    expect(none, "anti-vacuity: events that closed nothing").toBeGreaterThan(0);
  });
});
