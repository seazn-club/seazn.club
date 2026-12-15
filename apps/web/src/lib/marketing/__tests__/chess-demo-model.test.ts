// The chess sport page's working demo (chess-demo-model.ts): one board's journey in Online Chess, as a pure reducer. The
// points and the method ids are the ENGINE's own declarations (BoardgameScoring defaults, DECISIVE_METHODS), read once in
// chess-rules.ts; the extension step and cap are checkin-extend.ts's; the game is chess-demo-game.ts's. No expected value
// below is typed from memory: each is taken from one of those declarations, or from the published record of the game.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BoardgameScoring, DECISIVE_METHODS, DRAWN_METHODS } from "@seazn/engine/sports/boardgame";
import { CHECKIN_EXTEND_MAX, CHECKIN_EXTEND_STEP_MINUTES } from "@/lib/checkin-extend";
import { CHESS_RULES } from "../chess-rules";
import { OPERA_GAME } from "../chess-demo-game";
import {
  RESULT_METHOD,
  SIDES,
  STEPS,
  bothIn,
  canExtend,
  canNext,
  cells,
  lastMover,
  moveNumber,
  movePairs,
  moveText,
  openingDemo,
  piecesOf,
  reduce,
  resultShown,
  scored,
  standings,
  type Action,
  type Demo,
  type DemoPlayers,
  type Outcome,
} from "../chess-demo-model";

const TOTAL = OPERA_GAME.plies.length;
const run = (s: Demo, ...actions: Action[]) => actions.reduce((acc, a) => reduce(acc, a, TOTAL), s);
/** Check both players in and move to the given step through the primary button. */
const advanceTo = (step: number) => {
  let s = run(openingDemo(), { type: "checkIn", side: "black" });
  while (s.step < step) s = run(s, { type: "next" });
  return s;
};
const PLAYERS: DemoPlayers = { white: "Neha Patel", black: "Arjun Nair", others: ["Isha Rao", "Rohan Das"] };

describe("chess rules come from the engine", () => {
  it("points are the engine's BoardgameScoring defaults, and a win is not a draw", () => {
    const declared = BoardgameScoring.parse({});
    expect(CHESS_RULES.points).toEqual({ win: declared.win, draw: declared.draw, loss: declared.loss });
    // A mapping that mixed win and draw up could not be seen if these were equal.
    expect(CHESS_RULES.points.win).not.toBe(CHESS_RULES.points.draw);
    expect(CHESS_RULES.points.draw).not.toBe(CHESS_RULES.points.loss);
    expect(CHESS_RULES.points.win).toBeGreaterThan(CHESS_RULES.points.draw);
  });

  it("method ids are the engine's decisive and drawn lists, and neither is empty", () => {
    expect(CHESS_RULES.methods.win).toEqual([...DECISIVE_METHODS]);
    expect(CHESS_RULES.methods.draw).toEqual([...DRAWN_METHODS]);
    expect(CHESS_RULES.methods.win.length).toBeGreaterThan(0);
    expect(CHESS_RULES.methods.draw.length).toBeGreaterThan(0);
  });

  it("the way the demo's game ends is a method the engine has for a decisive result", () => {
    expect(CHESS_RULES.methods.win).toContain(RESULT_METHOD);
    expect(CHESS_RULES.methods.draw).not.toContain(RESULT_METHOD);
  });
});

describe("the journey: check-in", () => {
  it("opens on step 1 with White in and Black not here yet, the full extension count, and the board at the start", () => {
    const s = openingDemo();
    expect(s.step).toBe(1);
    expect(s.here).toEqual({ white: true, black: false });
    expect(s.left).toBe(CHECKIN_EXTEND_MAX);
    expect(s.answer).toBeNull();
    expect(s.ply).toBe(0);
    expect(resultShown(s)).toBe(false);
  });

  it("Next is gated on both players being in: refused with Black missing, taken once Black checks in", () => {
    const s0 = openingDemo();
    expect(canNext(s0)).toBe(false);
    expect(run(s0, { type: "next" })).toBe(s0);
    const s1 = run(s0, { type: "checkIn", side: "black" });
    expect(bothIn(s1)).toBe(true);
    expect(canNext(s1)).toBe(true);
    expect(run(s1, { type: "next" }).step).toBe(2);
  });

  it("checking a player in twice, or after check-in is over, changes nothing", () => {
    const s0 = openingDemo();
    expect(run(s0, { type: "checkIn", side: "white" })).toBe(s0);
    const in2 = advanceTo(2);
    const withdrawn = { ...in2, here: { white: true, black: false } };
    expect(run(withdrawn, { type: "checkIn", side: "black" })).toBe(withdrawn);
  });

  it("one press of +5 min moves the deadline by the step, spends one extension and answers", () => {
    const s0 = openingDemo();
    const s1 = run(s0, { type: "extend" });
    expect(s1.closesAt).toBe(s0.closesAt + CHECKIN_EXTEND_STEP_MINUTES);
    expect(s1.left).toBe(CHECKIN_EXTEND_MAX - 1);
    expect(s1.answer).toEqual({ minutes: CHECKIN_EXTEND_STEP_MINUTES });
  });

  it("the cap: after the last extension a further press changes nothing (a press past the cap, repeated)", () => {
    const s0 = openingDemo();
    const spent = run(s0, ...Array.from({ length: CHECKIN_EXTEND_MAX }, (): Action => ({ type: "extend" })));
    expect(spent.left).toBe(0);
    expect(spent.closesAt).toBe(s0.closesAt + CHECKIN_EXTEND_MAX * CHECKIN_EXTEND_STEP_MINUTES);
    expect(canExtend(spent)).toBe(false);
    expect(run(spent, { type: "extend" })).toBe(spent);
    expect(run(spent, { type: "extend" }, { type: "extend" })).toBe(spent);
  });

  it("with everyone in there is nothing to wait for, so +5 min is refused; so it is on every later beat", () => {
    const both = run(openingDemo(), { type: "checkIn", side: "black" });
    expect(canExtend(both)).toBe(false);
    expect(run(both, { type: "extend" })).toBe(both);
    for (const step of [2, 3, 4]) {
      const s = advanceTo(step);
      expect(run(s, { type: "extend" }), `step ${step}`).toBe(s);
    }
  });
});

describe("the journey: the steps", () => {
  it("Next walks 1 to 4 one beat at a time, and the last beat has no Next (the 4 steps checked)", () => {
    let s = run(openingDemo(), { type: "checkIn", side: "black" });
    const seen: number[] = [s.step];
    while (canNext(s)) {
      s = run(s, { type: "next" });
      seen.push(s.step);
    }
    expect(seen).toEqual([...STEPS]);
    expect(seen.length).toBe(4);
    expect(run(s, { type: "next" })).toBe(s);
  });

  it("a step can be jumped back to, never forward: forward is Next's alone", () => {
    const at3 = advanceTo(3);
    expect(run(at3, { type: "jump", step: 1 }).step).toBe(1);
    expect(run(at3, { type: "jump", step: 2 }).step).toBe(2);
    expect(run(at3, { type: "jump", step: 3 })).toBe(at3);
    expect(run(at3, { type: "jump", step: 4 })).toBe(at3);
    const at1 = openingDemo();
    expect(run(at1, { type: "jump", step: 4 })).toBe(at1);
  });

  it("going back keeps what was done: both players stay checked in, the board stays where it was left", () => {
    const at2 = run(advanceTo(2), { type: "seek", ply: 9 });
    const back = run(at2, { type: "jump", step: 1 });
    expect(back.here).toEqual({ white: true, black: true });
    expect(run(back, { type: "next" }).ply).toBe(9);
  });

  it("the result is shown on step 4 and on no other (the 4 steps checked)", () => {
    const shown = STEPS.map((step) => resultShown(advanceTo(step)));
    expect(shown).toEqual([false, false, false, true]);
  });

  it("Replay from the last beat is the opening state again, whatever was done", () => {
    const done = run(advanceTo(2), { type: "seek", ply: TOTAL }, { type: "next" }, { type: "next" });
    expect(done.step).toBe(4);
    const again = run(done, { type: "replay" });
    expect(again).toEqual(openingDemo());
    // ... and the demo can be walked a second time: the gate is closed again.
    expect(canNext(again)).toBe(false);
    expect(run(again, { type: "next" })).toBe(again);
  });

  it("never mutates the state it is given", () => {
    const s0 = advanceTo(2);
    const before = JSON.stringify(s0);
    run(s0, { type: "seek", ply: 5 }, { type: "next" }, { type: "jump", step: 1 }, { type: "replay" }, { type: "extend" });
    expect(JSON.stringify(s0)).toBe(before);
  });
});

describe("the journey: the board", () => {
  it("seeks only on the game beat, and stays inside 0..the last ply", () => {
    const at2 = advanceTo(2);
    expect(run(at2, { type: "seek", ply: 12 }).ply).toBe(12);
    expect(run(at2, { type: "seek", ply: -4 }).ply).toBe(0);
    expect(run(at2, { type: "seek", ply: TOTAL + 10 }).ply).toBe(TOTAL);
    expect(run(at2, { type: "seek", ply: 3.9 }).ply).toBe(3);
    const at1 = openingDemo();
    expect(run(at1, { type: "seek", ply: 5 })).toBe(at1);
    const at3 = advanceTo(3);
    expect(run(at3, { type: "seek", ply: 5 })).toBe(at3);
  });

  it("seeking to where it already is changes nothing", () => {
    const at2 = run(advanceTo(2), { type: "seek", ply: 7 });
    expect(run(at2, { type: "seek", ply: 7 })).toBe(at2);
  });

  it("the move list pairs the plies: 17 rows for 33 plies, the last with no Black move, and the text reads as a score sheet", () => {
    const pairs = movePairs(OPERA_GAME);
    expect(pairs).toHaveLength(Math.ceil(TOTAL / 2));
    expect(pairs.at(-1)!.black).toBeNull();
    expect(pairs.flatMap((p) => [p.white, p.black]).filter(Boolean)).toHaveLength(TOTAL);
    expect(moveText(1, "e4")).toBe("1. e4");
    expect(moveText(2, "e5")).toBe("1... e5");
    expect(moveText(TOTAL, "Rd8#")).toBe(`${Math.ceil(TOTAL / 2)}. Rd8#`);
    expect(moveNumber(TOTAL)).toBe(pairs.length);
  });

  it("the game ends on White's move, so White won it: the last mover is read from the ply count", () => {
    expect(lastMover(TOTAL)).toBe("white");
    expect(lastMover(TOTAL - 1)).toBe("black");
    expect(OPERA_GAME.plies.at(-1)!.san).toMatch(/#$/);
  });

  it("cells() lays every position out as 64 squares, a8 first, with 32 pieces at the start and none lost-and-found (34 positions)", () => {
    let checked = 0;
    let previous = 32;
    for (const placement of OPERA_GAME.placements) {
      const grid = cells(placement);
      expect(grid).toHaveLength(64);
      expect(grid[0]!.square).toBe("a8");
      expect(grid[63]!.square).toBe("h1");
      const pieces = grid.filter((c) => c.piece !== null).length;
      // Pieces only ever leave the board.
      expect(pieces).toBeLessThanOrEqual(previous);
      previous = pieces;
      checked++;
    }
    expect(checked).toBe(34);
    expect(cells(OPERA_GAME.placements[0]!).filter((c) => c.piece !== null)).toHaveLength(32);
  });

  it("a1 is a dark square and a8 a light one, whatever is on them", () => {
    const grid = cells(OPERA_GAME.placements[0]!);
    expect(grid.find((c) => c.square === "a1")!.dark).toBe(true);
    expect(grid.find((c) => c.square === "a8")!.dark).toBe(false);
    expect(grid.find((c) => c.square === "h1")!.dark).toBe(false);
    expect(grid.filter((c) => c.dark)).toHaveLength(32);
  });

  it("piecesOf() reads the mate position: Black's king on e8, White's rook on d8 and king on c1", () => {
    const end = piecesOf(OPERA_GAME.placements.at(-1)!);
    expect(end.find((p) => p.side === "black" && p.piece === "k")!.square).toBe("e8");
    expect(end.find((p) => p.side === "white" && p.piece === "k")!.square).toBe("c1");
    expect(end.filter((p) => p.side === "white" && p.piece === "r").map((p) => p.square)).toEqual(["d8"]);
    expect(end[0]!.piece).toBe("k");
  });

  it("cells() refuses a placement that is not 8 ranks of 8", () => {
    expect(() => cells("8/8/8")).toThrow(/8 ranks/);
    expect(() => cells("9/8/8/8/8/8/8/8")).toThrow(/8 squares/);
  });
});

describe("the journey: the result and the standings", () => {
  const OUTCOMES: Outcome[] = ["white", "draw", "black"];
  // The expected rows, written out here from the engine's own points and the rule "points high to low, ties keep seed order,
  // competition ranks": seed order is the other board's two, then this board's White and Black.
  function expectedRows(outcome: Outcome) {
    const p = CHESS_RULES.points;
    const mine = outcome === "draw" ? { white: p.draw, black: p.draw } : outcome === "white" ? { white: p.win, black: p.loss } : { white: p.loss, black: p.win };
    const seed = [
      { name: PLAYERS.others[0], points: p.draw },
      { name: PLAYERS.others[1], points: p.draw },
      { name: PLAYERS.white, points: mine.white },
      { name: PLAYERS.black, points: mine.black },
    ];
    return [...seed]
      .sort((a, b) => b.points - a.points)
      .map((x) => ({ name: x.name, points: x.points, rank: 1 + seed.filter((y) => y.points > x.points).length }));
  }

  it("scored() gives each side the engine's points for each outcome (3 outcomes checked)", () => {
    const p = CHESS_RULES.points;
    expect(scored("white", p)).toEqual({ white: p.win, black: p.loss });
    expect(scored("draw", p)).toEqual({ white: p.draw, black: p.draw });
    expect(scored("black", p)).toEqual({ white: p.loss, black: p.win });
    expect(OUTCOMES).toHaveLength(3);
  });

  it("the standings are the engine's points, ranked, for every outcome (3 outcomes x 4 rows checked)", () => {
    let rows = 0;
    for (const outcome of OUTCOMES) {
      const got = standings(outcome, CHESS_RULES.points, PLAYERS).map(({ name, points, rank }) => ({ name, points, rank }));
      expect(got, outcome).toEqual(expectedRows(outcome));
      rows += got.length;
    }
    expect(rows).toBe(12);
  });

  it("White's win puts Neha Patel first and Arjun Nair last; Black's win swaps them (the order follows the result)", () => {
    const won = standings("white", CHESS_RULES.points, PLAYERS);
    expect(won[0]).toMatchObject({ name: PLAYERS.white, rank: 1, points: CHESS_RULES.points.win });
    expect(won.at(-1)).toMatchObject({ name: PLAYERS.black, points: CHESS_RULES.points.loss });
    const lost = standings("black", CHESS_RULES.points, PLAYERS);
    expect(lost[0]).toMatchObject({ name: PLAYERS.black, rank: 1 });
    expect(lost.at(-1)!.name).toBe(PLAYERS.white);
  });

  it("the result moves Neha Patel up: she was ranked behind the other board's two before it, and first after", () => {
    const won = standings("white", CHESS_RULES.points, PLAYERS);
    const neha = won.find((r) => r.name === PLAYERS.white)!;
    expect(neha.rank).toBeLessThan(neha.from);
    // Ties share a rank: the other board's two drew, so they were level on top and are level after.
    const others = won.filter((r) => PLAYERS.others.includes(r.name));
    expect(others.map((r) => r.rank)).toEqual([others[0]!.rank, others[0]!.rank]);
    expect(others.map((r) => r.from)).toEqual([1, 1]);
  });

  it("every row is one of the four players, once", () => {
    const names = standings("white", CHESS_RULES.points, PLAYERS).map((r) => r.name).sort();
    expect(names).toEqual([PLAYERS.white, PLAYERS.black, ...PLAYERS.others].sort());
    expect(SIDES).toEqual(["white", "black"]);
  });
});

describe("the model stays off the engine and the chess library", () => {
  it("chess-demo-model.ts imports no engine, no chess.js, and only the TYPES of the rules and the game", () => {
    const src = readFileSync(join(__dirname, "..", "chess-demo-model.ts"), "utf8");
    const imports = src.split("\n").filter((l) => /^\s*import\b/.test(l) || /^\s*}\s*from\b/.test(l));
    // Anti-vacuity: the file was read and it does import something (the extension constants).
    expect(imports.length).toBeGreaterThan(0);
    for (const l of imports) expect(l).not.toMatch(/@seazn\/engine|chess\.js/);
    const server = imports.filter((l) => /chess-rules|chess-demo-game/.test(l));
    expect(server.length).toBe(2);
    for (const l of server) expect(l).toMatch(/^\s*import type\b/);
  });
});
