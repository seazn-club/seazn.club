// Hall TV Task 4: the figure arithmetic the designs share (`shared/figures.ts`): the clock, the size bucket and the figure
// each half draws. Sweeps name every case; zero cases checked is a failure.
import { describe, expect, it } from "vitest";
import { scoreLevels } from "@/lib/score/levels";
import { figureSize, figuresOf, formatClock, historyPill, levelsPill, tableSize } from "../shared/figures";
import { BADMINTON_SUMMARY, TENNIS_SUMMARY, keyLabels, levelsOf, matchOf } from "./_frame";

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
    const home = levelsOf({ ...TENNIS_SUMMARY, detail: { ...TENNIS_SUMMARY.detail, game: "Ad–40" } })!;
    const away = levelsOf({ ...TENNIS_SUMMARY, detail: { ...TENNIS_SUMMARY.detail, game: "40–Ad" } })!;
    expect(figuresOf(matchOf({ levels: home }), keyLabels)).toEqual([keyLabels.advantage, "40"]);
    expect(figuresOf(matchOf({ levels: away }), keyLabels)).toEqual(["40", keyLabels.advantage]);
  });

  it("a tie-break's points are the figures and carry no advantage word", () => {
    const tb = levelsOf({ ...TENNIS_SUMMARY, detail: { ...TENNIS_SUMMARY.detail, game: "TB 3–2", gameKind: "tiebreak" } })!;
    expect(figuresOf(matchOf({ levels: tb }), keyLabels)).toEqual(["3", "2"]);
  });

  it("the pill lists the sets won, then the games of the set (tennis only), and is empty with no open level", () => {
    expect(levelsPill(matchOf(), keyLabels)).toEqual([{ label: keyLabels.levelWon, value: "1–0" }]);
    expect(levelsPill(matchOf({ levels: levelsOf(TENNIS_SUMMARY) }), keyLabels)).toEqual([
      { label: keyLabels.levelWon, value: "1–0" },
      { label: keyLabels.levelMid, value: "5–4" },
    ]);
    expect(levelsPill(matchOf({ levels: null }), keyLabels)).toEqual([]);
    const between = levelsOf({ perSide: [{ line: "1" }, { line: "0" }], detail: { sets: [{ home: 21, away: 17, closed: true }] } })!;
    expect(levelsPill(matchOf({ levels: between }), keyLabels)).toEqual([]);
  });
});

// ── Task 6b: the set-history pill (badminton) ─────────────────────────────────────────────────────────────────────────────────────
describe("historyPill: the completed games in play order, then the game in play", () => {
  /** A set table of `closed` finished games (each home 21, away `10 + i`) and, when `open`, a game at 4-3. The scores are typed here,
   *  so the entries are checked against what was written, not against the reader's output. */
  const summary = (closed: number, open: boolean) => ({
    headline: "h",
    perSide: [{ line: String(closed) }, { line: "0" }],
    detail: {
      sets: [...Array.from({ length: closed }, (_, i) => ({ home: 21, away: 10 + i, closed: true })), ...(open ? [{ home: 4, away: 3, closed: false }] : [])],
    },
  });
  const game = (n: number) => keyLabels.historyGame.replace("{n}", String(n));

  it("lists each completed game as its own scores, then the open one as 'in play': counted over every length of match", () => {
    let checked = 0;
    for (const closed of [0, 1, 2, 3]) {
      for (const open of [false, true]) {
        const entries = historyPill(matchOf({ levels: levelsOf(summary(closed, open)) }), keyLabels);
        const label = `${closed} closed${open ? " + open" : ""}`;
        expect(entries.length, label).toBe(closed + (open ? 1 : 0));
        entries.forEach((e, i) => {
          expect(e.label, `${label} #${i}`).toBe(game(i + 1));
          if (i < closed) expect([e.value, e.open], `${label} #${i}`).toEqual([`21–${10 + i}`, false]);
          else expect([e.value, e.open], `${label} #${i}`).toEqual([keyLabels.historyInPlay, true]);
        });
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every length of match was walked").toBe(8);
  });

  it("is empty for a sport with no set table, and does not require an open game (between games the completed ones still read)", () => {
    expect(historyPill(matchOf({ levels: null }), keyLabels)).toEqual([]);
    const between = historyPill(matchOf({ levels: levelsOf(summary(2, false)) }), keyLabels);
    expect(between.map((e) => e.open)).toEqual([false, false]);
  });

  it("a levels object from a server that predates `closed` reads as no completed games: the game in play still shows, nothing throws", () => {
    const old = { won: [0, 0], mid: null, live: { sides: ["3", "1"], kind: "set" } } as unknown as NonNullable<ReturnType<typeof matchOf>["levels"]>;
    expect(historyPill(matchOf({ levels: old }), keyLabels)).toEqual([{ label: game(1), value: keyLabels.historyInPlay, open: true }]);
  });

  it("a game still open when the engine lists it before a closed one is the open one by flag, never by position", () => {
    const odd = levelsOf({ perSide: [{ line: "0" }, { line: "1" }], detail: { sets: [{ home: 3, away: 2, closed: false }, { home: 17, away: 21, closed: true }] } })!;
    const entries = historyPill(matchOf({ levels: odd }), keyLabels);
    expect(entries.map((e) => [e.value, e.open])).toEqual([["17–21", false], [keyLabels.historyInPlay, true]]);
  });
});

describe("tableSize: the standings table's row size steps down with its row count so every row stays on the screen", () => {
  it("1-4 rows are large, 5-6 medium, 7 and more small", () => {
    const cases: [number, string][] = [
      [1, "l"],
      [4, "l"],
      [5, "m"],
      [6, "m"],
      [7, "s"],
      [8, "s"],
    ];
    for (const [n, size] of cases) expect(tableSize(n), `${n} rows`).toBe(size);
    expect(cases.length).toBe(6);
  });
});
