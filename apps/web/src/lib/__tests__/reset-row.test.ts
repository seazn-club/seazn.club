// W6 app PR B, Task 5 (X-DE-11, owner rulings 293 + 298; design §4.2): the double-elimination grand-final reset's stored forms, read
// from the stored row ALONE. "A reset row is seated if and only if it is owed" is a GUARD (a shape outside the four forms throws by
// name), not a comment. Expected values are the rulebook's four forms (RB6-G6, G8, G11), typed as a table of rows - never read back
// from the function under test.
import { describe, expect, it } from "vitest";
import { RESET_EXT_KEY, ResetRowShapeError, resetRowForm, resetRowFormOrNull, type ResetRowForm } from "../reset-row";

interface Row {
  status: string;
  outcome: unknown;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
}
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const row = (status: string, outcome: unknown, home: string | null, away: string | null): Row => ({
  status,
  outcome,
  home_entrant_id: home,
  away_entrant_id: away,
});

/** The four forms (design §4.2's table of stored forms), one or more rows each. */
const FORMS: { name: string; row: Row; form: ResetRowForm }[] = [
  { name: "if needed: scheduled, no outcome, nobody seated", row: row("scheduled", null, null, null), form: "if_needed" },
  { name: "owed: scheduled with both finalists seated", row: row("scheduled", null, A, B), form: "owed" },
  { name: "owed, begun: in play with both finalists", row: row("in_play", null, A, B), form: "owed" },
  { name: "owed, held: needs_decision (a level result) with both finalists", row: row("needs_decision", { kind: "draw" }, A, B), form: "owed" },
  { name: "not owed: abandoned, no outcome, nobody seated", row: row("abandoned", null, null, null), form: "not_owed" },
  { name: "played: decided", row: row("decided", { kind: "win", winner: A, loser: B }, A, B), form: "played" },
  { name: "played: a walkover (forfeited)", row: row("forfeited", { kind: "award", winner: A, loser: B, reason: "walkover" }, A, B), form: "played" },
  { name: "played: finalized", row: row("finalized", { kind: "win", winner: B, loser: A }, A, B), form: "played" },
];

/** Shapes outside the four forms: a legacy staging row with one seat, a cancelled reset, an abandon that carries a result. */
const OUT_OF_FORM: { name: string; row: Row }[] = [
  { name: "one seat held (a legacy staging row)", row: row("scheduled", null, A, null) },
  { name: "cancelled", row: row("cancelled", null, null, null) },
  { name: "abandoned with an outcome", row: row("abandoned", { kind: "no_result" }, null, null) },
];

describe("X-DE-11: the reset row's stored forms (lib/reset-row.ts)", () => {
  it("names the reset row by the key the generator writes", () => {
    expect(RESET_EXT_KEY).toBe("gf-reset");
  });

  it("answers each of the four forms from the stored row alone", () => {
    let checked = 0;
    for (const c of FORMS) {
      expect(resetRowForm(c.row), c.name).toBe(c.form);
      expect(resetRowFormOrNull(c.row), `${c.name} (or-null reader)`).toBe(c.form);
      checked++;
    }
    expect(checked, "anti-vacuity: every form row was asked").toBe(FORMS.length);
    expect(new Set(FORMS.map((c) => c.form)), "anti-vacuity: all four forms are in the table").toEqual(
      new Set<ResetRowForm>(["if_needed", "owed", "not_owed", "played"]),
    );
  });

  it("never reads the seat ORDER: swapping home and away answers the same form (RB6-D6)", () => {
    const swapped = FORMS.map((c) => ({ ...c, row: { ...c.row, home_entrant_id: c.row.away_entrant_id, away_entrant_id: c.row.home_entrant_id } }));
    let checked = 0;
    for (const c of swapped) {
      expect(resetRowForm(c.row), c.name).toBe(c.form);
      checked++;
    }
    expect(checked).toBe(FORMS.length);
  });

  it("a row outside the four forms throws by name: a reset is seated if and only if it is owed", () => {
    let checked = 0;
    for (const c of OUT_OF_FORM) {
      expect(() => resetRowForm(c.row), c.name).toThrow(ResetRowShapeError);
      try {
        resetRowForm(c.row);
      } catch (err) {
        expect((err as Error).name, c.name).toBe("ResetRowShapeError");
      }
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(OUT_OF_FORM.length);
  });

  it("the public reader answers null for the same three shapes and the four forms otherwise (7 rows)", () => {
    // 3 out-of-form rows -> null; 4 forms (one row each, from the table above) -> the form. 7 rows asserted.
    let checked = 0;
    for (const c of OUT_OF_FORM) {
      expect(resetRowFormOrNull(c.row), c.name).toBeNull();
      checked++;
    }
    for (const form of ["if_needed", "owed", "not_owed", "played"] as const) {
      const c = FORMS.find((x) => x.form === form)!;
      expect(resetRowFormOrNull(c.row), c.name).toBe(form);
      checked++;
    }
    expect(checked, "rows asserted").toBe(7);
  });

  it("a recorded abandon that kept both seats is out of form too (the seated-void shape the invariant forbids)", () => {
    const seatedVoid = row("abandoned", null, A, B);
    expect(resetRowFormOrNull(seatedVoid)).toBeNull();
    expect(() => resetRowForm(seatedVoid)).toThrow(ResetRowShapeError);
  });
});
