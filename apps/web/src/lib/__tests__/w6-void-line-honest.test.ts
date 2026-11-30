// W6 Task 14c (owner option C): a double elimination's VOID line - `abandoned`, no outcome, nobody on it (`isStoredVoidLine`) - is not a match.
// The pure halves of that: the one filter every surface that hides the line shares (`withoutVoidLines`), the round bar's honest count
// (`countsAsMatch` and what reads it), and the row ladder's "no action" (`fixtureRowAction`). The VOID lines themselves are the reference's
// (`doubleElimDeadLines`, `dead === 2`, written from the rulebook), never a list typed here.
import { describe, expect, it } from "vitest";
import { doubleElimDeadLines } from "../../../../../packages/reference/src/index.ts";
import { isStoredVoidLine, withoutVoidLines } from "@/lib/bye-line";
import { countsAsMatch, roundDone, roundStartsCollapsed, roundUnderWay, type RunSheetFixture } from "@/lib/run-sheet-groups";
import { fixtureRowAction, type RowActionInput } from "@/lib/fixture-row-action";

const voidShape = { status: "abandoned", outcome: null, home_entrant_id: null, away_entrant_id: null } as const;
const row = (o: Partial<RunSheetFixture> = {}): RunSheetFixture =>
  ({
    id: "f", stage_id: "s", fixture_no: 1, round_no: 1, seq_in_round: 1, scheduled_at: null, status: "scheduled", court_name: null, court_id: null, venue_name: null,
    officials: [], outcome: null, home_entrant_id: "e1", away_entrant_id: "e2", home_slot_label: null, away_slot_label: null, lane: null, is_final: false,
    third_place: false, conditional: false, ext_key: null, ...o,
  }) as RunSheetFixture;

/** The reference's void lines (two dead seats) per field size, as the stored shape. */
function voidLinesBySize(): { n: number; key: string; row: RunSheetFixture }[] {
  const out: { n: number; key: string; row: RunSheetFixture }[] = [];
  for (let n = 3; n <= 24; n++) {
    for (const d of doubleElimDeadLines(n).filter((x) => x.dead === 2)) {
      const key = `lb-r${d.round - 1}-i${d.game - 1}`;
      out.push({ n, key, row: row({ ...voidShape, ext_key: key, id: `${n}:${key}` }) });
    }
  }
  return out;
}

describe("W6 the void line, as the reference lists it, is the one stored shape and counts as no match", () => {
  const voids = voidLinesBySize();

  it("W6 anti-vacuity: the reference lists void lines (n=5 owes one, LB 1.2)", () => {
    expect(voids.length, "void lines found across n=3..24").toBeGreaterThan(0);
    expect(voids.filter((v) => v.n === 5).map((v) => v.key), "n=5: LB 1.2").toEqual(["lb-r0-i1"]);
  });

  it("W6 withoutVoidLines drops every reference void line and keeps everything else, in order", () => {
    const real = row({ id: "real" });
    const bye = row({ id: "bye", status: "forfeited", away_entrant_id: null, outcome: { kind: "award", winner: "e1", loser: null, reason: "bye" } });
    const abandonedWithResult = row({ id: "ab-result", status: "abandoned", outcome: { kind: "draw" } as never, home_entrant_id: null, away_entrant_id: null });
    const abandonedSeated = row({ id: "ab-seated", ...voidShape, home_entrant_id: "e1" });
    const cancelledEmpty = row({ id: "cancelled-empty", ...voidShape, status: "cancelled" });
    let checked = 0;
    for (const v of voids) {
      const kept = withoutVoidLines([real, v.row, bye, abandonedWithResult, abandonedSeated, cancelledEmpty]);
      expect(kept.map((f) => f.id), `${v.n}/${v.key}`).toEqual(["real", "bye", "ab-result", "ab-seated", "cancelled-empty"]);
      expect(isStoredVoidLine(v.row), `${v.n}/${v.key}: the predicate agrees`).toBe(true);
      checked++;
    }
    expect(checked, "anti-vacuity: every reference void line").toBe(voids.length);
  });

  it("W6 the empty case: nothing in, nothing out", () => {
    expect(withoutVoidLines([])).toEqual([]);
  });

  it("W6 countsAsMatch is false for a void line, true for the abandoned lines that are not one", () => {
    let checked = 0;
    for (const v of voids) {
      expect(countsAsMatch(v.row), `${v.n}/${v.key}`).toBe(false);
      checked++;
    }
    expect(checked).toBe(voids.length);
    // The pair: a recorded abandon with a result, or with a seat, is still a match the desk counts.
    expect(countsAsMatch(row({ status: "abandoned", outcome: { kind: "draw" } as never, home_entrant_id: null, away_entrant_id: null }))).toBe(true);
    expect(countsAsMatch(row({ ...voidShape, home_entrant_id: "e1" }))).toBe(true);
  });

  it("W6 a round of a void line and a bye is no match (total 0); beside a real match it counts the match alone; it is never 'done' or 'under way' by itself", () => {
    const v = row({ id: "void", ...voidShape });
    const bye = row({ id: "bye", status: "forfeited", away_entrant_id: null, outcome: { kind: "award", winner: "e1", loser: null, reason: "bye" } });
    const real = row({ id: "real" });
    const held = new Set<string>();
    expect(roundDone([v], held), "void alone").toEqual({ done: 0, total: 0 });
    expect(roundDone([v, bye], held), "void + bye (n=5's losers' round 1)").toEqual({ done: 0, total: 0 });
    expect(roundDone([v, real], held), "void + a real match waiting").toEqual({ done: 0, total: 1 });
    expect(roundStartsCollapsed([v, bye], held), "no match is not 'finished'").toBe(false);
    expect(roundUnderWay([v, bye]), "nothing has started").toBe(false);
    // Before the fix a void line read as a finished match: pin the positive pair so the zero above is the line's doing.
    expect(roundDone([real], held), "the pair: a lone waiting match is 0 of 1").toEqual({ done: 0, total: 1 });
  });
});

describe("W6 fixtureRowAction offers a void line no action", () => {
  const base: RowActionInput = {
    status: "abandoned", scheduledAt: null, hasOfficials: false, canEdit: true, tz: "UTC", nowMs: 0, awaitingDraw: true, awaitsSettle: false,
  };
  it("W6 voidLine: no action for any status, any right, with or without a time", () => {
    let checked = 0;
    for (const status of ["scheduled", "in_play", "needs_decision", "decided", "finalized", "abandoned", "forfeited", "cancelled"] as const) {
      for (const canEdit of [true, false]) {
        for (const scheduledAt of [null, "2030-01-01T10:00:00.000Z"]) {
          expect(fixtureRowAction({ ...base, status, canEdit, scheduledAt, voidLine: true }), `${status}/${canEdit}/${scheduledAt}`).toEqual({ kind: "none" });
          checked++;
        }
      }
    }
    expect(checked).toBe(8 * 2 * 2);
  });
  it("W6 the pair: the same abandoned row without the flag still reads as a result", () => {
    expect(fixtureRowAction(base)).toEqual({ kind: "result" });
    expect(fixtureRowAction({ ...base, voidLine: false })).toEqual({ kind: "result" });
  });
});
