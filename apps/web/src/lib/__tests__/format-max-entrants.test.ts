// W5 B4 (stress F8; owner 2026-11-21, per-format max entrants): the most entrants each format can START inside the measured
// line budget. Expected values come from the REAL generator Start runs (`generate`, usecases/stages/generators.ts: the engine's
// round robin per seeded pool, its single- and double-elimination and stepladder brackets) and, for a Swiss, the rulebook's shell
// count (W3 §4: every round at once, ceil(n/2) lines a round - the boards and, on an odd field, the bye shell). Never the
// module's own count.
import { describe, expect, it } from "vitest";
import { AMERICANO_MAX_PLAYERS, generateDoubleElim } from "@seazn/engine/scheduling";
import { generate } from "@/server/usecases/stages/generators";
import type { ActiveEntrant } from "@/server/usecases/stages/types";
import { __formatMaxMemoSizeForTests, formatMaxEntrants, formatMaxGate, startLines, START_LINE_BUDGET, type FormatStage } from "@/lib/format-max-entrants";
import { swissRoundsDefault } from "@/lib/swiss-rounds";
import { planSwissShells } from "@/lib/swiss-shell";
import { buildTemplateStages, STAGE_TEMPLATES } from "@/lib/format-templates";
import { openingKnobs } from "@/lib/division-builder/model";

const field = (n: number): ActiveEntrant[] => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, seed: null, swiss_first_round: null }));

/** The lines Start draws for `stage` over `n`: the server's own generator, or the rulebook's Swiss shell count. */
function drawn(stage: FormatStage, n: number): number {
  const cfg = (stage.config ?? {}) as Record<string, unknown>;
  if (stage.kind === "swiss") {
    // P1 G3 (#76): an automatic count is the field's default, whatever placeholder is stored beside it.
    const rounds = cfg.roundsAuto === true || typeof cfg.rounds !== "number" ? swissRoundsDefault(n) : cfg.rounds;
    return rounds * Math.ceil(n / 2);
  }
  return generate(stage.kind, cfg, field(n), new Map()).length;
}

/** Every format whose Start draw grows with its field, at the shapes the builder sends and the knobs at their bounds. */
const GROWING: [string, FormatStage][] = [
  ["league", { kind: "league", config: { legs: 1 } }],
  ["double league", { kind: "league", config: { legs: 2 } }],
  ["groups of 2 pools", { kind: "group", config: { pools: { count: 2 } } }],
  ["groups of 4 pools", { kind: "group", config: { pools: { count: 4 } } }],
  ["groups of 8 pools", { kind: "group", config: { pools: { count: 8 } } }],
  ["swiss at the field's default rounds", { kind: "swiss", config: {} }],
  ["swiss of 7 rounds", { kind: "swiss", config: { rounds: 7 } }],
  ["swiss of 15 rounds", { kind: "swiss", config: { rounds: 15 } }],
  ["swiss with an automatic count", { kind: "swiss", config: { rounds: 5, roundsAuto: true } }],
  ["knockout", { kind: "knockout", config: {} }],
  ["knockout with a third-place match", { kind: "knockout", config: { thirdPlace: true } }],
  ["double elimination", { kind: "double_elim", config: {} }],
  ["double elimination with a bracket reset", { kind: "double_elim", config: { bracketReset: true } }],
  ["stepladder", { kind: "stepladder", config: {} }],
];

describe("formatMaxEntrants: the largest field each format starts inside the line budget", () => {
  it.each(GROWING)("%s: the real draw at the max fits the budget, and one entrant more does not", (_label, stage) => {
    const max = formatMaxEntrants(stage);
    expect(max, "a format whose draw grows with its field has a max").not.toBeNull();
    expect(drawn(stage, max!), `the draw of ${max}`).toBeLessThanOrEqual(START_LINE_BUDGET);
    expect(drawn(stage, max! + 1), `the draw of ${max! + 1}`).toBeGreaterThan(START_LINE_BUDGET);
  });

  it("a field that lands EXACTLY on the budget is admitted (the boundary is inclusive)", () => {
    // Four pools of 50, 50, 50, 52 draw 3 x 1,225 + 1,326 = 5,001; of 50, 50, 51, 51 draw 2 x 1,225 + 2 x 1,275 = 5,000. The
    // case the right answer differs from an exclusive bound's.
    const stage = { kind: "group", config: { pools: { count: 4 } } };
    const atBudget = Array.from({ length: 400 }, (_, i) => i + 8).filter((n) => drawn(stage, n) === START_LINE_BUDGET);
    expect(atBudget.length, "a field whose draw is exactly the budget exists for this shape").toBeGreaterThan(0);
    expect(formatMaxEntrants(stage)).toBe(Math.max(...atBudget));
  });

  it("every field from 8 up to each round-robin and Swiss max fits, and every bracket field at and around each power of two", () => {
    let checked = 0;
    for (const [label, stage] of GROWING) {
      const max = formatMaxEntrants(stage)!;
      const fields =
        stage.kind === "league" || stage.kind === "group" || stage.kind === "swiss"
          ? Array.from({ length: max - 7 }, (_, i) => i + 8)
          : Array.from({ length: 13 }, (_, k) => 2 ** (k + 3)).flatMap((p) => [p - 1, p, p + 1]).filter((n) => n >= 8 && n <= max);
      for (const n of fields) {
        expect(drawn(stage, n), `${label} of ${n}`).toBeLessThanOrEqual(START_LINE_BUDGET);
        checked++;
      }
    }
    // Anti-vacuity: the walk read real draws, thousands of them.
    expect(checked).toBeGreaterThan(3_000);
  });

  it("a Swiss whose stored rounds overrun the budget even at the smallest probe answers, never throws (the door takes any count >= 1)", () => {
    // The stage door bounds a Swiss's rounds from below only (schemas/stages.ts), so a stored count can draw past the budget at
    // any field. The max is still the largest field that fits, by the rulebook's count, down to a field that fits none (0).
    let checked = 0;
    for (const rounds of [700, 1_250, 2_500, 2_501, 5_000, 5_001, 1_000_000]) {
      const stage = { kind: "swiss", config: { rounds } };
      const fits = Array.from({ length: 16 }, (_, i) => i).filter((n) => drawn(stage, n) <= START_LINE_BUDGET);
      expect(formatMaxEntrants(stage), `rounds ${rounds}`).toBe(Math.max(...fits));
      checked++;
    }
    expect(checked).toBe(7);
    expect(formatMaxEntrants({ kind: "swiss", config: { rounds: 5_001 } }), "a count no field of one or more fits").toBe(0);
  });

  it("a kind whose Start draw does not grow with its field has no max: a ladder, a page playoff", () => {
    expect(formatMaxEntrants({ kind: "ladder", config: { challengeRange: 3 } })).toBeNull();
    expect(formatMaxEntrants({ kind: "page_playoff", config: {} })).toBeNull();
  });
});

describe("RB7-A11 RB7-E14 americano and mexicano: the engine's supported field, whatever the courts and rounds", () => {
  it("RB7-E14 formatMaxEntrants is AMERICANO_MAX_PLAYERS for both modes, at every court and round count, and the gate refuses the 33rd", () => {
    expect(AMERICANO_MAX_PLAYERS, "premise: the engine's cap (RB7-A11)").toBe(32);
    let checked = 0;
    for (const mode of ["americano", "mexicano"]) {
      for (const courtCount of [1, 2, 8]) {
        for (const rounds of [1, 7, 31]) {
          expect(formatMaxEntrants({ kind: "americano", config: { mode, courtCount, rounds } }), `${mode} ${courtCount}/${rounds}`).toBe(AMERICANO_MAX_PLAYERS);
          checked++;
        }
      }
      expect(formatMaxEntrants({ kind: "americano", config: { mode } }), `${mode} with no courts or rounds stored`).toBe(AMERICANO_MAX_PLAYERS);
      const stage = { kind: "americano", config: { mode, courtCount: 2, rounds: 7 } };
      expect(formatMaxGate([stage], AMERICANO_MAX_PLAYERS), `${mode} at 32`).toBeNull();
      expect(formatMaxGate([stage], AMERICANO_MAX_PLAYERS + 1), `${mode} at 33`).toEqual({ max: AMERICANO_MAX_PLAYERS, entrants: AMERICANO_MAX_PLAYERS + 1 });
    }
    expect(checked).toBe(18);
  });
});

describe("every template's first stage, at the builder's opening knobs", () => {
  // a ladder draws nothing at Start: its draw is held to the budget by the server's exact count (DRAW_TOO_LARGE,
  // usecases/stages/generate-tx.ts), not by a field. App PR B Task 7: americano and mexicano answer the engine's supported field instead
  // of a line budget (their courts x rounds draw is still held by DRAW_TOO_LARGE) - pinned in the describe above.
  const NO_FIELD_MAX = ["ladder"];
  const ENGINE_FIELD_MAX = ["americano", "mexicano"];

  it("has a max wherever its draw grows with the field, and that max is the real draw's", () => {
    let checked = 0;
    for (const t of STAGE_TEMPLATES) {
      const first = buildTemplateStages(t.key, openingKnobs(16))[0]!;
      const max = formatMaxEntrants(first);
      if (NO_FIELD_MAX.includes(t.key)) {
        expect(max, t.key).toBeNull();
        continue;
      }
      if (ENGINE_FIELD_MAX.includes(t.key)) {
        expect(max, t.key).toBe(AMERICANO_MAX_PLAYERS);
        continue;
      }
      expect(max, t.key).not.toBeNull();
      expect(drawn(first, max!), `${t.key} at ${max}`).toBeLessThanOrEqual(START_LINE_BUDGET);
      expect(drawn(first, max! + 1), `${t.key} at ${max! + 1}`).toBeGreaterThan(START_LINE_BUDGET);
      checked++;
    }
    // The exclusion is pinned by size, so a new template cannot slip into it unseen.
    expect(STAGE_TEMPLATES.filter((t) => NO_FIELD_MAX.includes(t.key))).toHaveLength(NO_FIELD_MAX.length);
    expect(STAGE_TEMPLATES.filter((t) => ENGINE_FIELD_MAX.includes(t.key))).toHaveLength(ENGINE_FIELD_MAX.length);
    expect(checked).toBe(STAGE_TEMPLATES.length - NO_FIELD_MAX.length - ENGINE_FIELD_MAX.length);
  });
});

describe("formatMaxGate: a division's field against its FIRST stage's max", () => {
  const league = { kind: "league", config: { legs: 1 } };
  const knockout = { kind: "knockout", config: {} };

  it("no stages: no format, nothing to refuse", () => {
    expect(formatMaxGate([], 1_000_000)).toBeNull();
  });

  it("at the max: allowed; one over: refused with the max and the field", () => {
    const max = formatMaxEntrants(league)!;
    expect(formatMaxGate([league], max)).toBeNull();
    expect(formatMaxGate([league], max + 1)).toEqual({ max, entrants: max + 1 });
  });

  it("only the first stage is drawn at Start: a knockout after a league is judged as the league, a league after a knockout as the knockout", () => {
    const leagueMax = formatMaxEntrants(league)!;
    expect(formatMaxGate([league, knockout], leagueMax + 1)).toEqual({ max: leagueMax, entrants: leagueMax + 1 });
    expect(formatMaxGate([knockout, league], leagueMax + 1)).toBeNull();
  });

  it("a first stage with no field max refuses no field", () => {
    expect(formatMaxGate([{ kind: "ladder", config: {} }], 100_000)).toBeNull();
  });
});

// B4 review m-3: the memo was keyed on the WHOLE stored config, and a first stage's config also carries what changes in play
// (`round_byes`, `rank_overrides`, `rules`, `points`, `qualified`): every change added a module-level entry that was never evicted,
// on the server, on every generate, create and public registration read. The key is now what the count reads, so a config that
// differs only in play state is the same entry - and two configs that differ in what IS read are still two answers.
describe("formatMaxEntrants' memo: one entry per shape the count reads (m-3)", () => {
  const PLAY_STATE = [
    { round_byes: [{ pool: null, round: 3 }] },
    { rank_overrides: { e1: 1 } },
    { rules: { tiebreakers: ["h2h"] } },
    { points: { w: 3, d: 1, l: 0 } },
    { qualified: ["e1", "e2"] },
  ];

  it("play state on a config adds no entry and changes no answer, for every growing format", () => {
    let checked = 0;
    for (const [name, stage] of GROWING) {
      const base = formatMaxEntrants(stage);
      const size = __formatMaxMemoSizeForTests();
      for (const extra of PLAY_STATE) {
        const withPlay = { kind: stage.kind, config: { ...(stage.config as object), ...extra } };
        expect(formatMaxEntrants(withPlay), `${name} + ${Object.keys(extra)[0]}: the same max`).toBe(base);
        checked++;
      }
      expect(__formatMaxMemoSizeForTests(), `${name}: no entry for play state`).toBe(size);
    }
    expect(checked, "anti-vacuity: every growing format x every kind of play state").toBe(GROWING.length * PLAY_STATE.length);
  });

  it("what the count reads is still told apart: legs, pools, rounds, a third-place match, a bracket reset", () => {
    const pairs: [FormatStage, FormatStage][] = [
      [{ kind: "league", config: { legs: 1 } }, { kind: "league", config: { legs: 2 } }],
      [{ kind: "group", config: { pools: { count: 2 } } }, { kind: "group", config: { pools: { count: 8 } } }],
      [{ kind: "swiss", config: { rounds: 7 } }, { kind: "swiss", config: { rounds: 15 } }],
      [{ kind: "knockout", config: {} }, { kind: "knockout", config: { thirdPlace: true } }],
      [{ kind: "double_elim", config: {} }, { kind: "double_elim", config: { bracketReset: true } }],
    ];
    for (const [a, b] of pairs) {
      // Each answer is the real generator's (the sweep above pins it); here only that the two are two entries with two answers
      // wherever the draws differ at the max.
      const ma = formatMaxEntrants(a)!;
      const mb = formatMaxEntrants(b)!;
      expect(drawn(a, ma), `${a.kind}: the first's max fits its own draw`).toBeLessThanOrEqual(START_LINE_BUDGET);
      expect(drawn(b, mb), `${b.kind}: the second's max fits its own draw`).toBeLessThanOrEqual(START_LINE_BUDGET);
      expect(drawn(b, mb + 1), `${b.kind}: one past the second's max does not (not the first's answer reused)`).toBeGreaterThan(START_LINE_BUDGET);
    }
    expect(pairs.length, "anti-vacuity").toBe(5);
  });
});

// W6 app PR B Task 0 (X-DE-16; RB6-E1, E2): engine 11 refuses a double elimination of fewer than 2 entrants (`CONFIG_INVALID`
// `double_elim_needs_two`), where 10.x returned an empty bracket. `startLines` is the public caller of the line count the gate and the
// builder's preview read, and it is handed a field of 0 or 1 whenever a division has not been filled yet: it answers 0, never throws.
describe("X-DE-16: the line count of a double elimination below 2 entrants", () => {
  // differential: on the bump alone linesOfShape throws CONFIG_INVALID double_elim_needs_two; on 10.0.x it returned 0 by accident (an empty bracket)
  it("X-DE-16 a double elimination of 0 or 1 entrants estimates 0 lines and never throws", () => {
    let checked = 0;
    for (const n of [0, 1]) {
      for (const bracketReset of [false, true]) {
        expect(startLines({ kind: "double_elim", config: { bracketReset } }, n), `n=${n}, reset ${bracketReset ? "on" : "off"}`).toBe(0);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: two sizes x the reset on and off").toBe(4);
  });

  it("X-DE-16 at 2 entrants the estimate is the engine's own count, reset on and off (the first size that draws)", () => {
    let checked = 0;
    for (const bracketReset of [false, true]) {
      const want = generateDoubleElim({ entrants: ["e1", "e2"], bracketReset }).fixtures.length;
      expect(want, "premise: the engine draws lines for 2").toBeGreaterThan(0);
      expect(startLines({ kind: "double_elim", config: { bracketReset } }, 2), `reset ${bracketReset ? "on" : "off"}`).toBe(want);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("X-DE-16 a knockout keeps answering at 0 and 1 (the guard is the double elimination's only)", () => {
    // the single-elimination generator is unchanged in 11.x; the pair shows the new guard did not leak onto its sibling
    expect(startLines({ kind: "knockout", config: {} }, 1)).toBe(0);
    expect(startLines({ kind: "knockout", config: {} }, 2)).toBeGreaterThan(0);
  });
});

// Plan limits PR 4, D8b fix 1 (I1): the config a caller stores is read through `startShape`, and a Swiss's stored `rounds` is bounded from
// below only (schemas/stages.ts), so `rounds: 1e6` made `planSwissShells` allocate a million rounds of boards: 5.9 s of one request
// (1e9: out of memory), and one memo entry per distinct number. Past START_LINE_BUDGET rounds a Swiss over two entrants already draws more
// than a Start may (one board a round), so every larger number gives the same verdict and the same max: it is read as the budget plus one.
describe("a Swiss's stored rounds are read no further than the budget (D8b fix 1, I1)", () => {
  const swiss = (rounds: number): FormatStage => ({ kind: "swiss", config: { rounds } });

  it("answers a million or a billion rounds at once, with the answer the first number past the budget gives", () => {
    const past = START_LINE_BUDGET + 1;
    const reference = formatMaxEntrants(swiss(past));
    let checked = 0;
    for (const rounds of [1e6, 1e9, Number.MAX_SAFE_INTEGER]) {
      const t0 = performance.now();
      const max = formatMaxEntrants(swiss(rounds));
      const ms = performance.now() - t0;
      expect(max, `${rounds} rounds: the same max as ${past}`).toBe(reference);
      // The deterministic guards are the equal max above and the memo test below; the clock is a loose backstop (the unclamped draw took seconds).
      expect(ms, `${rounds} rounds: answered, not searched`).toBeLessThan(5000);
      expect(startLines(swiss(rounds), 8)!, `${rounds} rounds: still over the budget at 8 entrants`).toBeGreaterThan(START_LINE_BUDGET);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("the clamp changes no verdict: at the first number past the budget the REAL shells are already over it at every field, and a number at the budget reads as it did", () => {
    // Independent of the clamp: the engine's own shells at budget + 1 rounds, for the smallest fields a Swiss starts. More rounds never draw
    // fewer lines, so every larger number is over the budget at these fields too, which is why reading it as budget + 1 gives the same max.
    let checked = 0;
    for (const field of [1, 2, 3, 8, 16]) {
      expect(planSwissShells(START_LINE_BUDGET + 1, field).length, `${field} entrants over ${START_LINE_BUDGET + 1} rounds`).toBeGreaterThan(START_LINE_BUDGET);
      checked++;
    }
    expect(checked).toBe(5);
    expect(formatMaxEntrants(swiss(START_LINE_BUDGET + 1)), "no field starts past the budget in rounds").toBe(0);
    // A number at the budget is untouched: a single board a round fits it exactly, so two entrants start (and three do not).
    expect(planSwissShells(START_LINE_BUDGET, 2).length).toBeLessThanOrEqual(START_LINE_BUDGET);
    expect(formatMaxEntrants(swiss(START_LINE_BUDGET))).toBe(2);
    // And a figure inside the builder's range reads as it always did.
    expect(formatMaxEntrants(swiss(15))!, "15 rounds still start a real field").toBeGreaterThan(8);
  });

  it("adds at most one memo entry for any number of distinct huge rounds", () => {
    formatMaxEntrants(swiss(START_LINE_BUDGET + 1));
    const size = __formatMaxMemoSizeForTests();
    for (const rounds of [2e6, 3e6, 4e6, 5e6, 6e6]) formatMaxEntrants(swiss(rounds));
    expect(__formatMaxMemoSizeForTests(), "five more distinct numbers, no more entries").toBe(size);
  });
});
