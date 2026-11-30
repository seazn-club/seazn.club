// W6 app PR A, Task 3 (RB6-B1, B2, B3, E6; ruling 305(c)): `drawDeadSeats`, the pure fixpoint over both edges of a
// double elimination's draw, and `isDrawMark`, the draw mark's one spelling.
// The lines are built from the ENGINE's own `generateDoubleElim` (bye = it carries an `award`; feeds = homeFrom/awayFrom),
// and every expected set comes from the REFERENCE's dead-seat table (packages/reference, written from the rulebook by a
// different agent) or from the rulebook's own worked sizes - never from `drawDeadSeats`' output.
// single-sport: none - the function takes feeds and a bye flag only, no sport input.
import { describe, expect, it } from "vitest";
import { generateDoubleElim } from "@seazn/engine/scheduling";
import { doubleElimDeadLines } from "../../../../../packages/reference/src/index.ts";
import { BYE_SLOT_LABEL } from "@/lib/bye-line";
import { DRAW_BYE_SLOT_LABEL, drawDeadSeats, isDrawMark, type DrawLine } from "@/lib/draw-dead-seats";

/** The generator's output as the function's input: the adapter this task's tests stand in for. */
function drawOf(n: number): DrawLine[] {
  const entrants = Array.from({ length: n }, (_, i) => `e${i + 1}`);
  return generateDoubleElim({ entrants }).fixtures.map((f) => ({
    id: f.id,
    bye: f.award !== undefined,
    ...(f.homeFrom ? { homeFrom: { id: f.homeFrom.fixtureId, side: f.homeFrom.side } } : {}),
    ...(f.awayFrom ? { awayFrom: { id: f.awayFrom.fixtureId, side: f.awayFrom.side } } : {}),
  }));
}

/** The rulebook's `LB a.b` is the stored ext_key `lb-r{a-1}-i{b-1}` (plan, "The rules stated once"). */
const lbKey = (round: number, game: number) => `lb-r${round - 1}-i${game - 1}`;

/** The reference's table for n as `{ext_key -> 1 | 2}`. */
function referenceTable(n: number): Map<string, 1 | 2> {
  return new Map(doubleElimDeadLines(n).map((d) => [lbKey(d.round, d.game), d.dead]));
}

describe("W6 drawDeadSeats", () => {
  it("X-DE-7 W6 drawDeadSeats: an empty draw has no dead seat", () => {
    const r = drawDeadSeats([]);
    expect(r.size).toBe(0);
    expect(r.seats.size).toBe(0);
    expect(r.lines.size).toBe(0);
  });

  it("X-DE-7 W6 drawDeadSeats: a power of two has none (named: 2, 4, 8, 16)", () => {
    let checked = 0;
    for (const n of [2, 4, 8, 16]) {
      const draw = drawOf(n);
      expect(draw.length, `n=${n} generated lines`).toBeGreaterThan(0);
      expect(drawDeadSeats(draw).size, `n=${n} dead seats (RB6-B3)`).toBe(0);
      expect(doubleElimDeadLines(n), `n=${n} reference table`).toHaveLength(0);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("X-DE-7 W6 drawDeadSeats equals the reference's table at every size 2…32", () => {
    let checkedSizes = 0;
    let deadLines = 0;
    let oneDead = 0;
    let void2 = 0;
    for (let n = 2; n <= 32; n++) {
      const want = referenceTable(n);
      const got = drawDeadSeats(drawOf(n));
      expect(new Map(got.lines), `n=${n} dead lines and their 1-or-2 count (RB6-B3)`).toEqual(want);
      // the seat set is consistent with the line map: a line with count k owns exactly k seats
      const perLine = new Map<string, number>();
      for (const s of got.seats) perLine.set(s.slice(0, s.lastIndexOf(":")), (perLine.get(s.slice(0, s.lastIndexOf(":"))) ?? 0) + 1);
      expect(perLine, `n=${n} seats per line`).toEqual(new Map(want));
      expect(got.size).toBe(got.seats.size);
      checkedSizes++;
      deadLines += want.size;
      for (const d of want.values()) {
        if (d === 1) oneDead++;
        else void2++;
      }
    }
    expect(checkedSizes).toBe(31);
    expect(deadLines, "dead lines summed over the sweep").toBeGreaterThan(0);
    expect(oneDead, "one-dead lines in the sweep").toBeGreaterThan(0);
    expect(void2, "void lines in the sweep").toBeGreaterThan(0);
  });

  // W6 app PR B Task 0 Step 4b (X-DE-7; design section 6.2: "the set is the same under straight and crossed drops"). The bump to engine 11 crosses
  // the losers' bracket's drops (RB6-X2) but must not move a single dead seat: the draw's byes are decided by the winners' bracket alone (RB6-X5).
  // FROZEN FIXTURE, recorded on engine 10.0.4 (the version Task 0 Step 1 found installed before the bump), straight drops, by running THIS file's
  // `drawOf` + `drawDeadSeats` over `generateDoubleElim` for n = 2..32 (a throwaway script, not committed). `void` = lines with both seats dead,
  // `oneDead` = lines with one. The test below holds three sources equal: this fixture, the reference's table (rulebook, separate hand) and the
  // INSTALLED (crossed) generator through `drawDeadSeats`. A difference is a stop: the design premise is false and every started staging bracket's
  // marks are suspect.
  const DEAD_10: Record<number, { void: string[]; oneDead: string[] }> = {
  2: { void: [], oneDead: [] },
  3: { void: [], oneDead: ["lb-r0-i0"] },
  4: { void: [], oneDead: [] },
  5: { void: ["lb-r0-i1"], oneDead: ["lb-r0-i0", "lb-r1-i1"] },
  6: { void: [], oneDead: ["lb-r0-i0", "lb-r0-i1"] },
  7: { void: [], oneDead: ["lb-r0-i0"] },
  8: { void: [], oneDead: [] },
  9: { void: ["lb-r0-i1", "lb-r0-i2", "lb-r0-i3"], oneDead: ["lb-r0-i0", "lb-r1-i1", "lb-r1-i2", "lb-r1-i3"] },
  10: { void: ["lb-r0-i1", "lb-r0-i2"], oneDead: ["lb-r0-i0", "lb-r0-i3", "lb-r1-i1", "lb-r1-i2"] },
  11: { void: ["lb-r0-i1"], oneDead: ["lb-r0-i0", "lb-r0-i2", "lb-r0-i3", "lb-r1-i1"] },
  12: { void: [], oneDead: ["lb-r0-i0", "lb-r0-i1", "lb-r0-i2", "lb-r0-i3"] },
  13: { void: [], oneDead: ["lb-r0-i0", "lb-r0-i2", "lb-r0-i3"] },
  14: { void: [], oneDead: ["lb-r0-i0", "lb-r0-i3"] },
  15: { void: [], oneDead: ["lb-r0-i0"] },
  16: { void: [], oneDead: [] },
  17: { void: ["lb-r0-i1", "lb-r0-i2", "lb-r0-i3", "lb-r0-i4", "lb-r0-i5", "lb-r0-i6", "lb-r0-i7"], oneDead: ["lb-r0-i0", "lb-r1-i1", "lb-r1-i2", "lb-r1-i3", "lb-r1-i4", "lb-r1-i5", "lb-r1-i6", "lb-r1-i7"] },
  18: { void: ["lb-r0-i1", "lb-r0-i2", "lb-r0-i3", "lb-r0-i4", "lb-r0-i5", "lb-r0-i6"], oneDead: ["lb-r0-i0", "lb-r0-i7", "lb-r1-i1", "lb-r1-i2", "lb-r1-i3", "lb-r1-i4", "lb-r1-i5", "lb-r1-i6"] },
  19: { void: ["lb-r0-i1", "lb-r0-i2", "lb-r0-i3", "lb-r0-i5", "lb-r0-i6"], oneDead: ["lb-r0-i0", "lb-r0-i4", "lb-r0-i7", "lb-r1-i1", "lb-r1-i2", "lb-r1-i3", "lb-r1-i5", "lb-r1-i6"] },
  20: { void: ["lb-r0-i1", "lb-r0-i2", "lb-r0-i5", "lb-r0-i6"], oneDead: ["lb-r0-i0", "lb-r0-i3", "lb-r0-i4", "lb-r0-i7", "lb-r1-i1", "lb-r1-i2", "lb-r1-i5", "lb-r1-i6"] },
  21: { void: ["lb-r0-i1", "lb-r0-i5", "lb-r0-i6"], oneDead: ["lb-r0-i0", "lb-r0-i2", "lb-r0-i3", "lb-r0-i4", "lb-r0-i7", "lb-r1-i1", "lb-r1-i5", "lb-r1-i6"] },
  22: { void: ["lb-r0-i1", "lb-r0-i6"], oneDead: ["lb-r0-i0", "lb-r0-i2", "lb-r0-i3", "lb-r0-i4", "lb-r0-i5", "lb-r0-i7", "lb-r1-i1", "lb-r1-i6"] },
  23: { void: ["lb-r0-i1"], oneDead: ["lb-r0-i0", "lb-r0-i2", "lb-r0-i3", "lb-r0-i4", "lb-r0-i5", "lb-r0-i6", "lb-r0-i7", "lb-r1-i1"] },
  24: { void: [], oneDead: ["lb-r0-i0", "lb-r0-i1", "lb-r0-i2", "lb-r0-i3", "lb-r0-i4", "lb-r0-i5", "lb-r0-i6", "lb-r0-i7"] },
  25: { void: [], oneDead: ["lb-r0-i0", "lb-r0-i2", "lb-r0-i3", "lb-r0-i4", "lb-r0-i5", "lb-r0-i6", "lb-r0-i7"] },
  26: { void: [], oneDead: ["lb-r0-i0", "lb-r0-i2", "lb-r0-i3", "lb-r0-i4", "lb-r0-i5", "lb-r0-i7"] },
  27: { void: [], oneDead: ["lb-r0-i0", "lb-r0-i2", "lb-r0-i3", "lb-r0-i4", "lb-r0-i7"] },
  28: { void: [], oneDead: ["lb-r0-i0", "lb-r0-i3", "lb-r0-i4", "lb-r0-i7"] },
  29: { void: [], oneDead: ["lb-r0-i0", "lb-r0-i4", "lb-r0-i7"] },
  30: { void: [], oneDead: ["lb-r0-i0", "lb-r0-i7"] },
  31: { void: [], oneDead: ["lb-r0-i0"] },
  32: { void: [], oneDead: [] },
  };

  /** The sizes' drop lines whose loser feed comes from a winners'-bracket game of a DIFFERENT index than their own: the installed generator's
   *  crossed wiring, read from its own feeds (a straight drop `lb-r{L}-i{j}` takes the loser of `wb-r*-i{j}`). Drop rounds are the odd
   *  losers'-bracket rounds of the generator's numbering. */
  function crossedDropLines(draw: readonly DrawLine[]): string[] {
    const out: string[] = [];
    for (const l of draw) {
      const m = /^lb-r(\d+)-i(\d+)$/.exec(l.id);
      if (m === null || Number(m[1]) % 2 === 0) continue;
      const loser = [l.homeFrom, l.awayFrom].find((f) => f?.side === "loser" && f.id.startsWith("wb-"));
      if (loser === undefined) continue;
      const from = /-i(\d+)$/.exec(loser.id);
      if (from !== null && Number(from[1]) !== Number(m[2])) out.push(l.id);
    }
    return out;
  }

  it("X-DE-7 the draw-dead set does not depend on the drop order: straight (frozen, engine 10.0.4) = reference table = installed crossed generator, n = 2..32", () => {
    // differential: the claim is only worth its name where the installed generator's drops are NOT the straight ones, and the field has dead
    // lines to move. `crossedWithDead` counts those sizes (each is read off the generator's own feeds, never typed); at each of them the wiring
    // differs from the frozen engine-10 straight draw and the dead set must still be the same one. A set that followed the drop order would
    // fail there and nowhere else.
    const POWERS = new Set([2, 4, 8, 16, 32]);
    let sizes = 0;
    let withDead = 0;
    let namedEmpty = 0;
    let crossedWithDead = 0;
    for (let n = 2; n <= 32; n++) {
      const draw = drawOf(n);
      expect(draw.length, `n=${n}: the installed generator drew lines`).toBeGreaterThan(0);
      const got = drawDeadSeats(draw);
      const frozen = DEAD_10[n]!;
      expect(frozen, `n=${n}: the frozen fixture has this size`).toBeDefined();
      const gotVoid = [...got.lines].filter(([, c]) => c === 2).map(([id]) => id).sort();
      const gotOne = [...got.lines].filter(([, c]) => c === 1).map(([id]) => id).sort();
      expect(gotVoid, `n=${n}: void lines, installed (crossed) generator vs the frozen straight-drop set`).toEqual(frozen.void);
      expect(gotOne, `n=${n}: one-dead lines, installed (crossed) generator vs the frozen straight-drop set`).toEqual(frozen.oneDead);
      const want = referenceTable(n);
      expect(new Map(got.lines), `n=${n}: installed generator vs the reference's table (RB6-B3)`).toEqual(want);
      expect(
        new Map([...frozen.void.map((id) => [id, 2] as const), ...frozen.oneDead.map((id) => [id, 1] as const)]),
        `n=${n}: the frozen fixture vs the reference's table`,
      ).toEqual(want);
      if (POWERS.has(n)) {
        // a named empty case: a power of two has no bye, so no dead seat (RB6-B3), on every source
        expect(frozen.void.length + frozen.oneDead.length, `n=${n}: a power of two is named empty`).toBe(0);
        expect(got.size).toBe(0);
        namedEmpty++;
      } else {
        expect(got.lines.size, `n=${n}: a field that is not a power of two has dead lines`).toBeGreaterThan(0);
        withDead++;
        if (crossedDropLines(draw).length > 0) crossedWithDead++;
      }
      sizes++;
    }
    expect(sizes, "anti-vacuity: sizes checked").toBe(31);
    expect(withDead, "sizes that are not a power of two, each with dead lines").toBe(26);
    expect(namedEmpty, "the named empty cases: 2, 4, 8, 16, 32").toBe(5);
    expect(crossedWithDead, "differential witnesses: sizes with dead lines whose drops the installed generator crosses").toBeGreaterThanOrEqual(1);
  });

  it("X-DE-7 W6 drawDeadSeats: n=5 marks LB 2.2 through the winner edge", () => {
    // differential: no function exists today; the brief's own predicate ("a seat fed by a bye line's loser") gives 2 lines at
    // n=5; the rule gives 3, because LB 1.2 is void and a void line sends no winner on. Rulebook sets on a frame of 8
    // (RB6-B3): LB 1.1 (1), LB 1.2 (2), LB 2.2 (1).
    const draw = drawOf(5);
    const got = drawDeadSeats(draw);
    expect(new Map(got.lines)).toEqual(
      new Map<string, 1 | 2>([
        ["lb-r0-i0", 1],
        ["lb-r0-i1", 2],
        ["lb-r1-i1", 1],
      ]),
    );
    // LB 2.2's dead seat is the one fed by the WINNER of the void line, not by a bye line's loser
    const lb22 = draw.find((l) => l.id === "lb-r1-i1")!;
    const winnerFedSide = lb22.homeFrom?.id === "lb-r0-i1" ? "home" : "away";
    expect([...got.seats].filter((s) => s.startsWith("lb-r1-i1:"))).toEqual([`lb-r1-i1:${winnerFedSide}`]);
    expect(lb22[`${winnerFedSide}From`]?.side).toBe("winner");
    expect(got.size).toBe(4);
  });

  it("X-DE-7 W6 drawDeadSeats: which seat — n=7 has exactly one, the loser feed from the bye line", () => {
    const draw = drawOf(7);
    const byeIds = draw.filter((l) => l.id.startsWith("wb-r0-") && l.bye).map((l) => l.id);
    expect(byeIds.length, "WB round-1 bye lines at n=7 (frame 8)").toBe(1);
    const fed = draw.flatMap((l) =>
      (["home", "away"] as const)
        .filter((side) => {
          const f = side === "home" ? l.homeFrom : l.awayFrom;
          return f !== undefined && f.side === "loser" && f.id === byeIds[0];
        })
        .map((side) => `${l.id}:${side}`),
    );
    expect(fed.length, "seats fed by the bye line's loser").toBe(1);
    const got = drawDeadSeats(draw);
    expect([...got.seats]).toEqual(fed);
    expect(got.lines.get("lb-r0-i0")).toBe(1);
  });

  it("X-DE-7 W6 drawDeadSeats: the answer does not depend on the order the lines arrive in", () => {
    let checked = 0;
    for (const n of [3, 5, 6, 7, 9, 12, 13]) {
      const draw = drawOf(n);
      const fwd = drawDeadSeats(draw);
      const rev = drawDeadSeats([...draw].reverse());
      expect(fwd.size, `n=${n} has dead seats`).toBeGreaterThan(0);
      expect(new Set(rev.seats), `n=${n} reversed`).toEqual(new Set(fwd.seats));
      expect(new Map(rev.lines)).toEqual(new Map(fwd.lines));
      checked++;
    }
    expect(checked).toBe(7);
  });

  it("X-DE-7 W6 drawDeadSeats: a second call on the same lines gives the same answer (no state kept)", () => {
    const draw = drawOf(9);
    const a = drawDeadSeats(draw);
    const b = drawDeadSeats(draw);
    expect(a.size).toBeGreaterThan(0);
    expect(new Set(b.seats)).toEqual(new Set(a.seats));
  });

  it("X-DE-7 W6 drawDeadSeats: a feeder outside the draw is not dead", () => {
    const r = drawDeadSeats([{ id: "x", bye: false, homeFrom: { id: "elsewhere", side: "loser" }, awayFrom: { id: "gone", side: "winner" } }]);
    expect(r.size).toBe(0);
  });

  it("X-DE-7 W6 drawDeadSeats: a bye line's own winner edge is live, and only its loser edge is dead", () => {
    const r = drawDeadSeats([
      { id: "b", bye: true },
      { id: "w", bye: false, homeFrom: { id: "b", side: "winner" }, awayFrom: { id: "b", side: "loser" } },
    ]);
    expect([...r.seats]).toEqual(["w:away"]);
    expect(r.lines.get("w")).toBe(1);
  });
});

describe("W6 drawDeadSeats: the loser edge out of a line that holds a dead seat", () => {
  // Synthetic chain: today's generator cannot produce this shape (loser edges leave only WB lines, which are never dead), so the
  // rule's second clause - "a line with a dead seat hands on no loser" (RB6 §5, stated on the frame for both edges) - is proved here.
  it("X-DE-7 W6 drawDeadSeats: a one-dead line hands on no loser but still hands on its winner", () => {
    const r = drawDeadSeats([
      { id: "b", bye: true },
      { id: "one", bye: false, homeFrom: { id: "b", side: "loser" }, awayFrom: { id: "live", side: "winner" } }, // 1 dead seat
      { id: "live", bye: false },
      { id: "afterLoser", bye: false, homeFrom: { id: "one", side: "loser" }, awayFrom: { id: "live", side: "loser" } },
      { id: "afterWinner", bye: false, homeFrom: { id: "one", side: "winner" }, awayFrom: { id: "live", side: "winner" } },
    ]);
    expect([...r.seats].sort()).toEqual(["afterLoser:home", "one:home"]);
    expect(r.lines.get("one")).toBe(1);
    expect(r.lines.get("afterLoser")).toBe(1);
    expect(r.lines.has("afterWinner"), "a one-dead line still has a winner").toBe(false);
    expect(r.size).toBe(2);
  });

  it("X-DE-7 W6 drawDeadSeats: a void line hands on neither its winner nor its loser", () => {
    const r = drawDeadSeats([
      { id: "b1", bye: true },
      { id: "b2", bye: true },
      { id: "void", bye: false, homeFrom: { id: "b1", side: "loser" }, awayFrom: { id: "b2", side: "loser" } }, // 2 dead seats
      { id: "afterW", bye: false, homeFrom: { id: "void", side: "winner" } },
      { id: "afterL", bye: false, homeFrom: { id: "void", side: "loser" } },
    ]);
    expect([...r.seats].sort()).toEqual(["afterL:home", "afterW:home", "void:away", "void:home"]);
    expect(r.lines.get("void")).toBe(2);
    expect(r.lines.get("afterW")).toBe(1);
    expect(r.lines.get("afterL")).toBe(1);
  });
});

describe("W6 isDrawMark", () => {
  it("X-DE-7 W6 isDrawMark: true for the draw mark, false for every other label", () => {
    expect(isDrawMark(DRAW_BYE_SLOT_LABEL)).toBe(true);
    expect(isDrawMark(JSON.parse(JSON.stringify(DRAW_BYE_SLOT_LABEL)))).toBe(true); // as read back from jsonb
    const others: unknown[] = [
      BYE_SLOT_LABEL,
      null,
      undefined,
      "bracket.slot.bye",
      { key: "slot.loser_match", params: { from: "draw" } },
      { key: "bracket.slot.bye" },
      { key: "bracket.slot.bye", params: { from: "departure" } },
      { key: "bracket.slot.bye", params: null },
      { key: "bracket.slot.bye", params: "draw" },
    ];
    for (const label of others) expect(isDrawMark(label), JSON.stringify(label)).toBe(false);
    expect(others.length).toBe(9);
  });

  it("X-DE-7 W6 draw mark shares the bye key, so the bye-line readers see it unchanged", () => {
    expect(DRAW_BYE_SLOT_LABEL.key).toBe(BYE_SLOT_LABEL.key);
    expect(DRAW_BYE_SLOT_LABEL.params.from).toBe("draw");
  });
});
