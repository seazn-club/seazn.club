// How many screens a bracket takes and what is on each (design §5, Review Focus 5). The limits are written here as the brief and
// the screen give them, never read from the module under test.
import { describe, expect, it } from "vitest";
import { BRACKET_NAME_FLOOR_PX, bracketTurns, type BracketTurn } from "../bracket-turns";
import type { BracketSlide } from "../types";
import { SHAPES, bracketSlide, slideFrom, storedRows } from "./_bracket";

const idsOf = (turns: readonly BracketTurn[]) => new Set(turns.flatMap((t) => t.fixtures.map((f) => f.id)));
/** A turn's matches by round, each in draw order. */
const columnsOf = (turn: BracketTurn): string[][] => {
  const rounds = [...new Set(turn.fixtures.map((f) => f.round_no))].sort((a, b) => a - b);
  return rounds.map((r) =>
    turn.fixtures
      .filter((f) => f.round_no === r)
      .sort((a, b) => a.seq_in_round - b.seq_in_round)
      .map((f) => f.id),
  );
};

const slideOf = (stageKind: BracketSlide["stageKind"], fixtures: BracketSlide["fixtures"]): BracketSlide => ({
  kind: "bracket",
  key: "bracket:s1",
  division: "Open",
  title: "Cup",
  stageKind,
  fixtures,
});

describe("bracket turns", () => {
  it("an unlaid or empty bracket has no turn", async () => {
    let checked = 0;
    for (const kind of ["knockout", "double_elim", "stepladder", "page_playoff", undefined] as const) {
      expect(bracketTurns(slideOf(kind, [])), `${kind}: empty`).toEqual([]);
      checked++;
    }
    // Rows that are no shape of their kind: the engine refuses the layout, so there is no screen to draw.
    for (const kind of ["knockout", "double_elim", "page_playoff"] as const) {
      const whole = await bracketSlide(kind, kind === "page_playoff" ? 4 : 8);
      expect(bracketTurns(slideOf(kind, whole.fixtures)).length, `${kind}: premise, the whole one lays out`).toBeGreaterThan(0);
      expect(bracketTurns(slideOf(kind, whole.fixtures.slice(1))), `${kind}: one line short`).toEqual([]);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(8);
  });

  it("every match of the slide is on at least one turn, and a turn holds nothing else (every shape and size)", async () => {
    let matches = 0;
    let shapes = 0;
    for (const s of SHAPES) {
      const slide = await bracketSlide(s.kind, s.n, s.cfg);
      const turns = bracketTurns(slide);
      expect(turns.length, `${s.label}: a screen`).toBeGreaterThan(0);
      const drawn = idsOf(turns);
      const all = new Set(slide.fixtures.map((f) => f.id));
      expect([...all].filter((id) => !drawn.has(id)), `${s.label}: left out`).toEqual([]);
      expect([...drawn].filter((id) => !all.has(id)), `${s.label}: not the slide's`).toEqual([]);
      expect(new Set(turns.map((t) => t.key)).size, `${s.label}: one key a turn`).toBe(turns.length);
      expect(turns.every((t) => t.fixtures.length > 0), `${s.label}: no empty screen`).toBe(true);
      matches += all.size;
      shapes++;
    }
    console.log(`bracket turns: ${shapes} shapes, ${matches} matches checked`);
    expect(shapes).toBe(SHAPES.length);
    expect(matches).toBeGreaterThan(0);
  });

  it("no turn exceeds the column and row limits", async () => {
    let checked = 0;
    for (const s of SHAPES) {
      for (const turn of bracketTurns(await bracketSlide(s.kind, s.n, s.cfg))) {
        const columns = columnsOf(turn);
        const where = `${s.label} ${turn.key}`;
        if (turn.stageKind === "knockout") {
          // Two sides facing each other. The brief's ceiling is four columns a side and eight matches in a side's first; a
          // readable name at 1280x720 allows two a side and the final.
          expect(columns.length, `${where}: columns`).toBeLessThanOrEqual(3);
          expect(Math.ceil(columns[0]!.length / 2), `${where}: first column of a side`).toBeLessThanOrEqual(8);
        } else if (turn.stageKind === "stepladder") {
          expect(turn.fixtures.length, `${where}: rungs`).toBeLessThanOrEqual(5);
        } else if (turn.stageKind === "double_elim" && turn.lane !== "all") {
          // One lane, one side: four rounds, and the grand final and its reset after the winners'.
          expect(columns.length, `${where}: columns`).toBeLessThanOrEqual(6);
          expect(columns[0]!.length, `${where}: first column`).toBeLessThanOrEqual(8);
        } else if (turn.stageKind === "double_elim") {
          // The one-tree form: winners over losers, so only where both fit with room for a pair on two lines.
          expect(s.n, `${where}: a tree this small only`).toBeLessThanOrEqual(4);
        }
        checked++;
      }
    }
    console.log(`bracket turns: ${checked} screens checked against the limits`);
    expect(checked).toBeGreaterThan(0);
  });

  it("a four-team knockout is one turn, under the slide's own key", async () => {
    const slide = await bracketSlide("knockout", 4);
    expect(bracketTurns(slide).map((t) => [t.key, t.lane, t.fixtures.length, t.title])).toEqual([["bracket:s1", "all", 3, "Cup"]]);
  });

  it("a sixteen-team knockout is the earlier rounds, then the quarter-finals to the final", async () => {
    const slide = await bracketSlide("knockout", 16, { thirdPlace: true });
    const [earlier, last] = bracketTurns(slide);
    expect(bracketTurns(slide).map((t) => t.key)).toEqual(["bracket:s1:1", "bracket:s1:2"]);
    // 8 first-round matches and the 4 quarter-finals they feed; then 4, 2 and the final with its third place.
    expect(columnsOf(earlier!).map((c) => c.length)).toEqual([8, 4]);
    expect(columnsOf(last!).map((c) => c.length)).toEqual([4, 2, 2]);
    // The headings count from the whole bracket's rounds, on both.
    expect([earlier!.rounds, last!.rounds]).toEqual([
      { first: 1, last: 4 },
      { first: 1, last: 4 },
    ]);
  });

  it("a sixty-four-team knockout shows its first round in halves, in draw order", async () => {
    const slide = await bracketSlide("knockout", 64);
    const turns = bracketTurns(slide);
    expect(turns.map((t) => columnsOf(t).map((c) => c.length))).toEqual([
      [16, 8],
      [16, 8],
      [8, 4],
      [4, 2, 1],
    ]);
    const first = slide.fixtures.filter((f) => f.round_no === 1).sort((a, b) => a.seq_in_round - b.seq_in_round).map((f) => f.id);
    expect([...columnsOf(turns[0]!)[0]!, ...columnsOf(turns[1]!)[0]!]).toEqual(first);
  });

  it("a sixteen-pair double elimination is winners then losers", async () => {
    const rows = storedRows("double_elim", 16, { bracketReset: true });
    const slide = await slideFrom("double_elim", rows, 16);
    const turns = bracketTurns(slide);
    expect(turns.map((t) => [t.key, t.lane])).toEqual([
      ["bracket:s1:winners", "winners"],
      ["bracket:s1:losers", "losers"],
    ]);
    // The engine's own lane on each line: winners carry the grand final and its reset, losers the rest.
    const laneOf = new Map(rows.map((r) => [r.id, r.lane]));
    const lanes = turns.map((t) => [...new Set(t.fixtures.map((f) => laneOf.get(f.id)))].sort());
    expect(lanes).toEqual([["GF", "WB"], ["LB"]]);
    expect(turns[0]!.fixtures.filter((f) => laneOf.get(f.id) === "GF").length).toBe(2);
  });

  it("an eight-pair double elimination splits too; a four-pair one is one tree", async () => {
    expect(bracketTurns(await bracketSlide("double_elim", 8, { bracketReset: true })).map((t) => t.lane)).toEqual(["winners", "losers"]);
    expect(bracketTurns(await bracketSlide("double_elim", 4, { bracketReset: true })).map((t) => [t.key, t.lane])).toEqual([["bracket:s1", "all"]]);
  });

  it("a long stepladder climbs: the lower rungs first, the top five with the final last", async () => {
    const slide = await bracketSlide("stepladder", 8);
    const rungs = [...slide.fixtures].sort((a, b) => a.round_no - b.round_no).map((f) => f.id);
    expect(rungs.length, "premise: seven rungs").toBe(7);
    expect(bracketTurns(slide).map((t) => t.fixtures.map((f) => f.id))).toEqual([rungs.slice(0, 2), rungs.slice(2)]);
  });

  // The split reads rounds and counts only: a result, a void or the reset's form must not move the rotation's turns.
  it("results arriving move no turn: the same keys before play, mid-round and after", async () => {
    let checked = 0;
    for (const [kind, n] of [
      ["knockout", 16],
      ["double_elim", 8],
      ["double_elim", 32],
    ] as const) {
      const cfg = kind === "double_elim" ? { bracketReset: true } : {};
      const rows = storedRows(kind, n, cfg);
      const before = bracketTurns(await slideFrom(kind, rows, n));
      const played = rows.map((r, i) => (i % 2 === 0 && r.home_entrant_id !== null && r.away_entrant_id !== null ? { ...r, status: "decided", outcome: { kind: "win", winner: r.home_entrant_id, loser: r.away_entrant_id }, summary: { perSide: [{ line: "2" }, { line: "0" }] } } : r));
      const after = bracketTurns(await slideFrom(kind, played, n));
      expect(after.map((t) => [t.key, t.fixtures.map((f) => f.id)]), `${kind} ${n}`).toEqual(before.map((t) => [t.key, t.fixtures.map((f) => f.id)]));
      // And the reset going unneeded (a stored void line) moves none either.
      if (kind === "double_elim") {
        const voided = rows.map((r) => (r.ext_key === "gf-reset" ? { ...r, status: "abandoned" } : r));
        expect(bracketTurns(await slideFrom(kind, voided, n)).map((t) => t.key)).toEqual(before.map((t) => t.key));
      }
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("the floor is 16px of a 1280x720 screen", () => {
    expect(BRACKET_NAME_FLOOR_PX).toBe(16);
  });
});
