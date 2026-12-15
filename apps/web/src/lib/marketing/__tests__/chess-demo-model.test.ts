// The chess sport page's working demo (chess-demo-model.ts): the Match Day check-in extension for Online Chess and the
// over-the-board result pad. The points and the method ids are the ENGINE's own declarations (BoardgameScoring defaults,
// DECISIVE_METHODS / DRAWN_METHODS), read once in chess-rules.ts; the extension step and cap are checkin-extend.ts's.
// No expected value below is typed from memory: each is taken from one of those declarations.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BoardgameScoring, DECISIVE_METHODS, DRAWN_METHODS } from "@seazn/engine/sports/boardgame";
import { CHECKIN_EXTEND_MAX, CHECKIN_EXTEND_STEP_MINUTES } from "@/lib/checkin-extend";
import { CHESS_RULES } from "../chess-rules";
import {
  DEMO_METHODS,
  extend,
  openingOnline,
  openingOtb,
  record,
  setMethod,
  shown,
  takeBack,
  type Online,
  type Otb,
} from "../chess-demo-model";

const board = (s: Online, id: number) => s.boards.find((b) => b.id === id)!;
const press = (s: Online, id: number, n: number) => Array.from({ length: n }).reduce<Online>((acc) => extend(acc, id), s);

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

  it("the demo's chips name only methods the engine has, on the right side of the result", () => {
    const wins = [...DEMO_METHODS.win];
    const draws = [...DEMO_METHODS.draw];
    // The chips the page shows: Checkmate and Resignation for a win, Draw by agreement for a draw.
    expect(wins).toEqual(["checkmate", "resign"]);
    expect(draws).toEqual(["agreement"]);
    for (const m of wins) expect(CHESS_RULES.methods.win).toContain(m);
    for (const m of draws) expect(CHESS_RULES.methods.draw).toContain(m);
    expect(wins.length + draws.length).toBe(3);
  });
});

describe("online chess: the check-in extension", () => {
  it("opens with board 1 waiting on check-in and board 2 in play", () => {
    const s = openingOnline();
    expect(s.boards.map((b) => b.id)).toEqual([1, 2]);
    expect(board(s, 1)).toMatchObject({ state: "waiting", left: CHECKIN_EXTEND_MAX });
    expect(board(s, 2).state).toBe("play");
    expect(s.answer).toBeNull();
  });

  it("one press moves the deadline by the step, spends one extension and answers", () => {
    const s0 = openingOnline();
    const s1 = extend(s0, 1);
    expect(board(s1, 1).closesAt).toBe(board(s0, 1).closesAt + CHECKIN_EXTEND_STEP_MINUTES);
    expect(board(s1, 1).left).toBe(CHECKIN_EXTEND_MAX - 1);
    expect(s1.answer).toEqual({ boardId: 1, minutes: CHECKIN_EXTEND_STEP_MINUTES });
  });

  it("the cap: after the last extension the button is gone, and a further press changes nothing", () => {
    const s0 = openingOnline();
    const spent = press(s0, 1, CHECKIN_EXTEND_MAX);
    expect(board(spent, 1).left).toBe(0);
    expect(board(spent, 1).closesAt).toBe(board(s0, 1).closesAt + CHECKIN_EXTEND_MAX * CHECKIN_EXTEND_STEP_MINUTES);
    // The sequence, not just the feature: a press past the cap.
    expect(extend(spent, 1)).toEqual(spent);
    expect(press(spent, 1, 5)).toEqual(spent);
  });

  it("board 2 stays untouched throughout, and a press on a board in play is a no-op", () => {
    const s0 = openingOnline();
    for (let n = 0; n <= CHECKIN_EXTEND_MAX + 1; n++) expect(board(press(s0, 1, n), 2)).toEqual(board(s0, 2));
    expect(extend(s0, 2)).toEqual(s0);
    expect(extend(s0, 2).answer).toBeNull();
    // The answer line is kept when a later press is refused: it names the last real extension.
    const after = extend(s0, 1);
    expect(extend(after, 2)).toEqual(after);
  });

  it("a board that does not exist changes nothing", () => {
    const s0 = openingOnline();
    expect(extend(s0, 3)).toEqual(s0);
  });

  it("never mutates the state it is given", () => {
    const s0 = openingOnline();
    const before = JSON.stringify(s0);
    press(s0, 1, CHECKIN_EXTEND_MAX + 1);
    expect(JSON.stringify(s0)).toBe(before);
    expect(JSON.stringify(openingOnline())).toBe(before);
  });
});

describe("over the board: the result pad", () => {
  const RESULTS = ["white", "draw", "black"] as const;
  // Each result and the points each side is shown, from the engine's own win / draw / loss.
  const EXPECTED = {
    white: { white: CHESS_RULES.points.win, black: CHESS_RULES.points.loss },
    draw: { white: CHESS_RULES.points.draw, black: CHESS_RULES.points.draw },
    black: { white: CHESS_RULES.points.loss, black: CHESS_RULES.points.win },
  } as const;

  it("opens with no result and nothing shown", () => {
    const s = openingOtb();
    expect(s).toEqual({ result: null, method: null });
    expect(shown(s.result, CHESS_RULES.points)).toBeNull();
  });

  it("every result shows the engine's points for each side (3 results checked)", () => {
    let checked = 0;
    for (const r of RESULTS) {
      const s = record(openingOtb(), r);
      expect(s.result).toBe(r);
      expect(shown(s.result, CHESS_RULES.points)).toEqual(EXPECTED[r]);
      checked++;
    }
    expect(checked).toBe(3);
    // The draw is the one result where both sides are shown the same, and the wins are mirror images.
    expect(shown("draw", CHESS_RULES.points)!.white).toBe(shown("draw", CHESS_RULES.points)!.black);
    expect(shown("white", CHESS_RULES.points)).not.toEqual(shown("draw", CHESS_RULES.points));
    expect(shown("white", CHESS_RULES.points)!.white).toBe(shown("black", CHESS_RULES.points)!.black);
  });

  it("a different result replaces the first and drops the ending that no longer fits it", () => {
    const won = setMethod(record(openingOtb(), "white"), "checkmate");
    expect(won).toEqual({ result: "white", method: "checkmate" });
    expect(record(won, "draw")).toEqual({ result: "draw", method: null });
    expect(record(won, "black")).toEqual({ result: "black", method: null });
  });

  it("pressing the same result twice keeps the ending already chosen", () => {
    const won = setMethod(record(openingOtb(), "black"), "resign");
    expect(record(won, "black")).toEqual(won);
  });

  it("an ending is only taken once there is a result", () => {
    expect(setMethod(openingOtb(), "checkmate")).toEqual(openingOtb());
    expect(setMethod(record(openingOtb(), "draw"), DEMO_METHODS.draw[0])).toEqual({
      result: "draw",
      method: DEMO_METHODS.draw[0],
    });
  });

  it("Take back resets everything to the opening state, and is a no-op on the opening state", () => {
    const states: Otb[] = [
      record(openingOtb(), "draw"),
      setMethod(record(openingOtb(), "white"), "checkmate"),
      setMethod(record(openingOtb(), "draw"), "agreement"),
    ];
    for (const s of states) expect(takeBack(s)).toEqual(openingOtb());
    expect(takeBack(openingOtb())).toEqual(openingOtb());
    expect(states.length).toBe(3);
  });

  it("never mutates the state it is given", () => {
    const s0 = record(openingOtb(), "white");
    const before = JSON.stringify(s0);
    setMethod(s0, "resign");
    record(s0, "draw");
    takeBack(s0);
    expect(JSON.stringify(s0)).toBe(before);
  });
});

describe("the model stays off the engine", () => {
  it("chess-demo-model.ts imports no engine and only the TYPE of the rules, so the island ships no engine", () => {
    const src = readFileSync(join(__dirname, "..", "chess-demo-model.ts"), "utf8");
    const imports = src.split("\n").filter((l) => /^\s*import\b/.test(l) || /^\s*}\s*from\b/.test(l));
    // Anti-vacuity: the file was read and it does import something (the extension constants).
    expect(imports.length).toBeGreaterThan(0);
    for (const l of imports) expect(l).not.toMatch(/@seazn\/engine/);
    const rules = imports.filter((l) => /chess-rules/.test(l));
    for (const l of rules) expect(l).toMatch(/^\s*import type\b/);
  });
});
