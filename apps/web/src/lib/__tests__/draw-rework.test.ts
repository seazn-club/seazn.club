// W6 app PR A, Task 9 (RB6-L1..L4, L8, B6; calls 13, 14, 25, 38): the pure core of a late entry into a double elimination.
//
// A late player who takes a winners'-bracket round-1 bye makes that line a match again, so the draw's dead seats are worked out
// again: marks go, a void line is a bye line again, a settled draw bye is taken back. `planDrawReworkOf` decides all of it from values
// only (no `tx`), and `lateEntryLockRounds` orders the append locks the surgery takes.
//
// Expected values: the reference's dead-seat table (`packages/reference` `doubleElimDeadLines`, written from the rulebook by a
// separate hand) for the named n=5 -> 6 case, and `drawDeadSeats` (proved against that reference in Task 3) re-run over the
// generator's own lines with the bye flipped for the sweeps. Nothing is read from `planDrawReworkOf` to say what it should answer.
// Every sweep prints and asserts how many items it checked.
import { describe, expect, it } from "vitest";
import { drawDeadSeats, drawSeatKey, type DrawLine } from "@/lib/draw-dead-seats";
import {
  DrawReworkError,
  planDrawReworkOf,
  reworksDrawOnLateEntry,
  type ReworkLine,
  type StoredMark,
} from "@/lib/draw-rework";
import { decideKnockoutLateEntry, lateEntryLockRounds, type LateLine } from "@/lib/knockout-late-entry";
import { drawLinesOfGen, generate } from "@/server/usecases/stages/generators";
import type { GenFixture } from "@/server/usecases/stages/types";
import { doubleElimDeadLines } from "../../../../../packages/reference/src/index.ts";

const genOf = (n: number): GenFixture[] =>
  generate("double_elim", {}, Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, seed: i + 1 })) as never, new Map());

/** The stored name of the rulebook's `LB a.b`. */
const lbKey = (round: number, game: number) => `lb-r${round - 1}-i${game - 1}`;

const sideOf = (key: string): { lineId: string; side: "home" | "away" } => {
  const at = key.lastIndexOf(":");
  return { lineId: key.slice(0, at), side: key.slice(at + 1) as "home" | "away" };
};

/** Everything a state of the draw is read from, built once from the generator's output. */
function model(n: number) {
  const gen = genOf(n);
  const lines = drawLinesOfGen(gen);
  const byId = new Map(lines.map((l) => [l.id, l]));
  const dead = drawDeadSeats(lines);
  const marks: StoredMark[] = [...dead.seats].map(sideOf);
  const byes = lines.filter((l) => l.bye);
  /** The line a feed leaves `id` by, as the generator declared it. */
  const targetOf = (id: string, side: "winner" | "loser"): DrawLine | undefined =>
    lines.find((l) => (l.homeFrom?.id === id && l.homeFrom.side === side) || (l.awayFrom?.id === id && l.awayFrom.side === side));
  return { gen, lines, byId, dead, marks, byes, targetOf };
}
type Model = ReturnType<typeof model>;

/** `b` and everything downstream of its winner's next line through winner edges: not decided while `b`'s next match has not started. */
function undecidedBy(m: Model, b: DrawLine): Set<string> {
  const out = new Set<string>();
  const walk = (id: string) => {
    if (out.has(id)) return;
    out.add(id);
    const next = m.targetOf(id, "winner");
    if (next) walk(next.id);
  };
  const next = m.targetOf(b.id, "winner");
  if (next) walk(next.id);
  return out;
}

/** The lines as a stored stage would hold them when every REACHABLE draw bye is settled: a 1-dead line whose live seat's feeder is decided
 *  (a feeder downstream of `b`'s own next match is not) holds its holder, advanced into the line its winner feeds. A 2-dead line is void. */
function reworkLines(m: Model, b: DrawLine, settle: boolean): ReworkLine[] {
  const undecided = undecidedBy(m, b);
  const decided = (id: string): boolean => {
    if (undecided.has(id)) return false;
    const l = m.byId.get(id)!;
    for (const side of ["home", "away"] as const) {
      const feed = side === "home" ? l.homeFrom : l.awayFrom;
      if (feed && !m.dead.seats.has(drawSeatKey(id, side)) && !decided(feed.id)) return false;
    }
    return true;
  };
  return m.lines.map((l) => {
    const count = m.dead.lines.get(l.id) ?? 0;
    const next = m.targetOf(l.id, "winner");
    return {
      ...l,
      void: count === 2,
      settledBye: settle && count === 1 && next !== undefined && decided(l.id) ? { holderId: `h:${l.id}`, nextId: next.id } : null,
    };
  });
}

/** The independent answer: `drawDeadSeats` over the same lines with `b` read as a match. */
function expectedAfter(m: Model, b: DrawLine) {
  return drawDeadSeats(m.lines.map((l) => (l.id === b.id ? { ...l, bye: false } : l)));
}

describe("W6 the late-entry re-work of the draw's dead seats (pure)", () => {
  it("W6 n=5 -> 6: LB 1.2 is a bye line again and LB 2.2 is a match again", () => {
    const m = model(5);
    // Seed 3's bye: RB6-L3 picks the lowest-seeded holder; its line is read off the generator's own award.
    const g3 = m.gen.find((g) => g.award === "e3")!;
    const b = m.byId.get(g3.extKey)!;
    const plan = planDrawReworkOf(reworkLines(m, b, false), m.marks, new Set(), b.id);
    expect(plan.reopen, "the void LB 1.2 is a bye line again").toEqual([lbKey(1, 2)]);
    const unmarked = new Set(plan.unmark.map((u) => drawSeatKey(u.fixtureId, u.side)));
    const remaining = m.marks.filter((k) => !unmarked.has(drawSeatKey(k.lineId, k.side)));
    const perLine = new Map<string, number>();
    for (const k of remaining) perLine.set(k.lineId, (perLine.get(k.lineId) ?? 0) + 1);
    // RB6-L4's own example: the after-set is the reference's for n=6.
    const ref = new Map(doubleElimDeadLines(6).map((d) => [lbKey(d.round, d.game), d.dead]));
    expect(ref.size, "the reference lists dead lines for n=6").toBeGreaterThan(0);
    expect(perLine).toEqual(ref);
    expect(perLine.has(lbKey(2, 2)), "LB 2.2 is a match again: no seat of it is dead").toBe(false);
    expect(plan.takeBack, "nothing was settled").toEqual([]);
    expect(plan.blockedBy).toBeNull();
  });

  it("W6 n=3 by name: a bye re-worked before and after the losers' bye is settled", () => {
    const m = model(3);
    expect(m.byes.length, "n=3 draws one bye").toBe(1);
    const b = m.byes[0]!;
    const lbR0 = m.targetOf(b.id, "loser")!;
    expect(lbR0.id, "the bye's loser feeds LB 1.1").toBe(lbKey(1, 1));
    const nextLb = m.targetOf(lbR0.id, "winner")!;
    // (i) the line that feeds LB 1.1's live seat is not decided: the mark goes and nothing of LB round 2 is touched.
    const before = planDrawReworkOf(reworkLines(m, b, false), m.marks, new Set(), b.id);
    expect(before.unmark.map((u) => u.fixtureId)).toEqual([lbR0.id]);
    expect(before.reopen).toEqual([]);
    expect(before.takeBack).toEqual([]);
    expect([...before.unmark.map((u) => u.fixtureId), ...before.reopen].some((id) => id === nextLb.id)).toBe(false);
    // (ii) the other first-round game is decided, so LB 1.1 is a settled draw bye whose holder sits in LB 2.1.
    const settled = reworkLines(m, b, true);
    expect(settled.find((l) => l.id === lbR0.id)!.settledBye, "premise: LB 1.1 is settled").not.toBeNull();
    const after = planDrawReworkOf(settled, m.marks, new Set(), b.id);
    expect(after.takeBack).toEqual([{ fixtureId: lbR0.id, holderId: `h:${lbR0.id}`, nextId: nextLb.id }]);
    expect(after.blockedBy, "nothing started").toBeNull();
    // Case (1) is still open: the bye holder's next winners'-bracket match has not started.
    const late: LateLine = {
      id: b.id, seq: 1, drawPos: 1, home: "holder", away: null, status: "forfeited", reason: "bye", holderSeed: 1,
      nextStarted: false, withdrawnSeat: null, played: false, loserFed: false, walkoverLoser: null, lbMovedOn: after.blockedBy !== null,
    };
    const decision = decideKnockoutLateEntry({ lines: [late], stageStarted: true, caseTwoOnly: false, scheduleFrozen: false });
    expect(decision).toEqual({ case: "bye", lineId: b.id });
  });

  it("W6 lbMovedOn: the sweep over constructed states", () => {
    let cells = 0;
    let lbOnly = 0;
    let withTakeBack = 0;
    for (let n = 3; n <= 32; n++) {
      const m = model(n);
      for (const b of m.byes) {
        const after = expectedAfter(m, b);
        const lines = reworkLines(m, b, true);
        const wbNext = m.targetOf(b.id, "winner")!;
        const free = planDrawReworkOf(lines, m.marks, new Set(), b.id);
        // The take-backs are the lines that were a draw bye and no longer hold a dead seat, among the settled ones.
        const expectedBack = lines.filter((l) => l.settledBye !== null && !after.lines.has(l.id)).map((l) => l.id).sort();
        expect(free.takeBack.map((t) => t.fixtureId).sort(), `n=${n} ${b.id}: the take-backs`).toEqual(expectedBack);
        if (expectedBack.length > 0) withTakeBack++;
        for (const lbStarted of [false, true]) {
          for (const wbStarted of [false, true]) {
            const started = new Set<string>();
            if (lbStarted) for (const t of free.takeBack) started.add(t.nextId);
            if (wbStarted) started.add(wbNext.id);
            const plan = planDrawReworkOf(lines, m.marks, started, b.id);
            // the take-back's next line, read off the generator's winner edge of each expected take-back line
            const nexts = expectedBack.map((id) => m.targetOf(id, "winner")!.id);
            const expectedBlocked = nexts.some((id) => started.has(id));
            expect(plan.blockedBy !== null, `n=${n} ${b.id} lb=${lbStarted} wb=${wbStarted}: blockedBy`).toBe(expectedBlocked);
            const late: LateLine = {
              id: b.id, seq: 1, drawPos: 1, home: "holder", away: null, status: "forfeited", reason: "bye", holderSeed: 1,
              nextStarted: wbStarted, withdrawnSeat: null, played: false, loserFed: false, walkoverLoser: null, lbMovedOn: plan.blockedBy !== null,
            };
            const d = decideKnockoutLateEntry({ lines: [late], stageStarted: true, caseTwoOnly: false, scheduleFrozen: false });
            expect(d.case === "bye", `n=${n} ${b.id} lb=${lbStarted} wb=${wbStarted}: case (1) open exactly when neither moved on`).toBe(
              !(late.lbMovedOn || wbStarted),
            );
            if (late.lbMovedOn && !wbStarted) {
              lbOnly++;
              expect(d.case, "the losers'-bracket condition alone closes case (1)").not.toBe("bye");
            }
            cells++;
          }
        }
      }
    }
    console.log(`lbMovedOn sweep: ${cells} cells, ${lbOnly} with only the LB condition, ${withTakeBack} byes with a take-back`);
    expect(cells, "anti-vacuity: cells checked").toBeGreaterThan(0);
    expect(withTakeBack, "anti-vacuity: some bye has a take-back").toBeGreaterThan(0);
    expect(lbOnly, "the cell that kills the lbMovedOn mutant is reached").toBeGreaterThan(0);
  });

  it("W6 the wiring fact (today's truth on 10.0.x, goes red at PR B's crossed-drop bump): the take-back's next line takes the loser of the bye's own next winners'-bracket match", () => {
    // This is why the losers'-bracket condition cannot fire on its own on 10.0.x: that seat is empty until the bye's next winners'-bracket
    // match is decided. It is EXPECTED to go red at PR B's crossed-drop bump - that is its job.
    let pairs = 0;
    for (let n = 3; n <= 32; n++) {
      const m = model(n);
      for (const b of m.byes) {
        const wbNext = m.targetOf(b.id, "winner")!;
        const plan = planDrawReworkOf(reworkLines(m, b, true), m.marks, new Set(), b.id);
        for (const t of plan.takeBack) {
          const next = m.byId.get(t.nextId)!;
          const fed = [next.homeFrom, next.awayFrom].some((f) => f?.id === wbNext.id && f.side === "loser");
          expect(fed, `n=${n} ${b.id}: ${t.nextId} takes the loser of ${wbNext.id}`).toBe(true);
          pairs++;
        }
      }
    }
    expect(pairs, "anti-vacuity: pairs checked").toBeGreaterThan(0);
  });

  it("W6 a reopened bye changes losers'-bracket rounds 1 and 2 only", () => {
    let plans = 0;
    for (let n = 3; n <= 32; n++) {
      const m = model(n);
      for (const b of m.byes) {
        const plan = planDrawReworkOf(reworkLines(m, b, true), m.marks, new Set(), b.id);
        const changed = new Set([...plan.unmark.map((u) => u.fixtureId), ...plan.reopen, ...plan.takeBack.map((t) => t.fixtureId)]);
        expect(changed.size, `n=${n} ${b.id}: the re-work changes something`).toBeGreaterThan(0);
        for (const id of changed) expect(/^lb-r[01]-/.test(id), `n=${n} ${b.id}: ${id} is in LB round 1 or 2`).toBe(true);
        plans++;
      }
    }
    expect(plans, "anti-vacuity: plans checked").toBeGreaterThan(0);
  });

  it("W6 the line a taken-back holder advanced into is never itself a draw bye", () => {
    let backs = 0;
    for (let n = 3; n <= 32; n++) {
      const m = model(n);
      for (const b of m.byes) {
        const plan = planDrawReworkOf(reworkLines(m, b, true), m.marks, new Set(), b.id);
        for (const t of plan.takeBack) {
          expect(m.dead.lines.has(t.nextId), `n=${n} ${b.id}: ${t.nextId} holds no dead seat`).toBe(false);
          backs++;
        }
      }
    }
    expect(backs, "anti-vacuity: take-backs checked").toBeGreaterThan(0);
  });

  it("W6 re-working with nothing reopened changes nothing, and a line that was never a draw bye re-works nothing", () => {
    const m = model(7);
    const b = m.byes[0]!;
    const noAsMatch = planDrawReworkOf(reworkLines(m, b, true), m.marks, new Set());
    expect(noAsMatch).toEqual({ unmark: [], reopen: [], takeBack: [], blockedBy: null });
    const notABye = m.lines.find((l) => !l.bye)!;
    expect(planDrawReworkOf(reworkLines(m, b, true), m.marks, new Set(), notABye.id), "a match line is not a draw bye").toEqual(noAsMatch);
    // empty case: no lines, no marks.
    expect(planDrawReworkOf([], [], new Set())).toEqual(noAsMatch);
  });

  it("W6 a plan that would MARK a seat the draw had not marked is refused by name", () => {
    const m = model(5);
    const b = m.byes[0]!;
    expect(m.marks.length, "premise: n=5 has marks").toBeGreaterThan(1);
    // Three byes: with one a match the draw still has dead seats. The stored marks claim nothing, so working the draw out would mark a seat.
    expect(() => planDrawReworkOf(reworkLines(m, b, false), [], new Set(), b.id)).toThrow(DrawReworkError);
  });

  it("W6 only a double elimination re-works the draw on a late entry", () => {
    expect(reworksDrawOnLateEntry("double_elim")).toBe(true);
    for (const kind of ["knockout", "stepladder", "page_playoff", "league", "swiss"]) expect(reworksDrawOnLateEntry(kind), kind).toBe(false);
  });
});

describe("W6 the late entry's lock groups", () => {
  it("W6 the lock groups are in bracket order", () => {
    let groupsChecked = 0;
    for (const n of [5, 9, 16]) {
      const gen = genOf(n);
      const rows = gen.map((g) => ({ id: g.extKey, round_no: g.roundNo, ext_key: g.extKey }));
      // Shuffled: a fixed, repeatable permutation (a reversal then an interleave), so the order is not the generator's.
      const shuffled = [...rows.slice().reverse().filter((_, i) => i % 2 === 0), ...rows.slice().reverse().filter((_, i) => i % 2 === 1)];
      const groups = lateEntryLockRounds(shuffled);
      const roundOf = new Map(rows.map((r) => [r.id, r.round_no]));
      expect(groups.length, `n=${n}: four groups (WB 1, WB 2, LB 1, LB 2)`).toBe(4);
      const rounds = groups.map((g) => {
        const set = new Set(g.map((id) => roundOf.get(id)!));
        expect(set.size, `n=${n}: no group mixes two rounds`).toBe(1);
        return [...set][0]!;
      });
      for (let i = 1; i < rounds.length; i++) expect(rounds[i - 1]!, `n=${n}: group ${i - 1} below group ${i}`).toBeLessThan(rounds[i]!);
      // The membership is the generator's own: lane and round, never the stored order.
      const keys = (pick: (g: GenFixture) => boolean) => gen.filter(pick).map((g) => g.extKey).sort();
      const lbRounds = [...new Set(gen.filter((g) => g.lane === "LB").map((g) => g.roundNo))].sort((a, b) => a - b);
      expect(groups[0]!.slice().sort(), `n=${n}: WB round 1`).toEqual(keys((g) => g.lane !== "LB" && g.lane !== "GF" && g.roundNo === 1 && g.extKey.startsWith("wb-")));
      expect(groups[1]!.slice().sort(), `n=${n}: the lines WB round 1 feeds`).toEqual(keys((g) => g.extKey.startsWith("wb-") && g.roundNo === 2));
      expect(groups[2]!.slice().sort(), `n=${n}: LB round 1`).toEqual(keys((g) => g.lane === "LB" && g.roundNo === lbRounds[0]));
      expect(groups[3]!.slice().sort(), `n=${n}: LB round 2`).toEqual(keys((g) => g.lane === "LB" && g.roundNo === lbRounds[1]));
      groupsChecked += groups.length;
    }
    expect(groupsChecked, "anti-vacuity: groups checked").toBe(12);
  });
});
