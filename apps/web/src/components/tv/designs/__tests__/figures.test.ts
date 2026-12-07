// Hall TV Task 4: the figure arithmetic the designs share (`shared/figures.ts`): the clock, the size bucket and the figure
// each half draws. Sweeps name every case; zero cases checked is a failure.
import { describe, expect, it } from "vitest";
import { scoreLevels } from "@/lib/score/levels";
import { figureSize, figuresOf, formatClock, levelsPill } from "../shared/figures";
import { BADMINTON_SUMMARY, TENNIS_SUMMARY, keyLabels, matchOf } from "./_frame";

describe("formatClock", () => {
  it("counts whole seconds up as minutes:seconds, minutes unbounded and two digits at least", () => {
    // Each pair is plain arithmetic: 872 s = 14 min 32 s, 4032 s = 67 min 12 s, 7199 s = 119 min 59 s.
    const cases: [number, string][] = [
      [0, "00:00"],
      [9, "00:09"],
      [59, "00:59"],
      [60, "01:00"],
      [872, "14:32"],
      [3600, "60:00"],
      [4032, "67:12"],
      [7199, "119:59"],
    ];
    for (const [s, text] of cases) expect(formatClock(s), `${s} s`).toBe(text);
    expect(cases.length).toBe(8);
  });

  it("is total: a negative, fractional or non-finite reading is the clock's floor, never NaN or a throw", () => {
    const cases: [number, string][] = [
      [-1, "00:00"],
      [59.9, "00:59"],
      [Number.NaN, "00:00"],
      [Number.POSITIVE_INFINITY, "00:00"],
    ];
    for (const [s, text] of cases) expect(formatClock(s), `${s}`).toBe(text);
    expect(cases.length).toBe(4);
  });
});

describe("figureSize", () => {
  it("steps down as a figure gets longer: 1-2 characters is xl, then l, m, s", () => {
    const cases: [string, string][] = [
      ["0", "xl"],
      ["21", "xl"],
      ["142", "l"],
      ["99/4", "m"],
      ["1234", "m"],
      ["142/4", "m"],
      ["142/10", "s"],
      ["–", "xl"],
    ];
    for (const [text, size] of cases) expect(figureSize(text), text).toBe(size);
    expect(cases.length).toBe(8);
  });
});

describe("figuresOf and levelsPill", () => {
  it("in play: the open level's points, else the per-side lines, else a dash", () => {
    const live = matchOf();
    expect(figuresOf(live, keyLabels)).toEqual(scoreLevels(BADMINTON_SUMMARY)!.live!.sides);
    expect(figuresOf(matchOf({ levels: null, lines: ["2", "1"] }), keyLabels)).toEqual(["2", "1"]);
    expect(figuresOf(matchOf({ levels: null, lines: null }), keyLabels)).toEqual(["–", "–"]);
  });

  it("the advantage call is the caller's word, on whichever side holds it", () => {
    const home = scoreLevels({ ...TENNIS_SUMMARY, detail: { ...TENNIS_SUMMARY.detail, game: "Ad–40" } })!;
    const away = scoreLevels({ ...TENNIS_SUMMARY, detail: { ...TENNIS_SUMMARY.detail, game: "40–Ad" } })!;
    expect(figuresOf(matchOf({ levels: home }), keyLabels)).toEqual([keyLabels.advantage, "40"]);
    expect(figuresOf(matchOf({ levels: away }), keyLabels)).toEqual(["40", keyLabels.advantage]);
  });

  it("a tie-break's points are the figures and carry no advantage word", () => {
    const tb = scoreLevels({ ...TENNIS_SUMMARY, detail: { ...TENNIS_SUMMARY.detail, game: "TB 3–2", gameKind: "tiebreak" } })!;
    expect(figuresOf(matchOf({ levels: tb }), keyLabels)).toEqual(["3", "2"]);
  });

  it("the pill lists the sets won, then the games of the set (tennis only), and is empty with no open level", () => {
    expect(levelsPill(matchOf(), keyLabels)).toEqual([{ label: keyLabels.levelWon, value: "1–0" }]);
    expect(levelsPill(matchOf({ levels: scoreLevels(TENNIS_SUMMARY) }), keyLabels)).toEqual([
      { label: keyLabels.levelWon, value: "1–0" },
      { label: keyLabels.levelMid, value: "5–4" },
    ]);
    expect(levelsPill(matchOf({ levels: null }), keyLabels)).toEqual([]);
    const between = scoreLevels({ perSide: [{ line: "1" }, { line: "0" }], detail: { sets: [{ home: 21, away: 17, closed: true }] } })!;
    expect(levelsPill(matchOf({ levels: between }), keyLabels)).toEqual([]);
  });
});
