// W6 app PR B, Task 11 (X-DE-11, R24 picks 3 and 4): every surface that draws or lists the grand-final reset asks ONE question - "which of the four
// stored forms is THIS fixture, if it is the reset at all?" - and gets it from `resetFormOf` (lib/reset-row.ts): the reset is told by its `ext_key`
// (`RESET_EXT_KEY`, as `settleReset` tells it), never by the `conditional` column (a row written before that column holds `conditional = false`),
// and a shape no form can read answers null, never throws (a public reader must not 500 over one bad row).
// Expected values are the rulebook's forms, typed as a table of rows - never read back from the function under test.
// Sport-free by construction (M6): the four forms are told by stored columns (ext_key, status, outcome, the two seats), which no sport's rule reads and no function here takes a sport for,
// so a single sport-less table is the whole input space; the readers that DO take a sport (the hub and match-page builders) sweep the registry in server/public-site/__tests__/if-needed-header.test.ts.
import { describe, expect, it } from "vitest";
import { GRAND_FINAL_EXT_KEY, RESET_EXT_KEY, isIfNeededReset, resetDrawing, resetFormOf, resetPosterRows, type ResetRowForm } from "../reset-row";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
type Row = { ext_key?: string | null; conditional?: boolean; status: string; outcome: unknown; home_entrant_id: string | null; away_entrant_id: string | null };
const reset = (status: string, outcome: unknown, home: string | null, away: string | null, extra: Partial<Row> = {}): Row => ({
  ext_key: RESET_EXT_KEY,
  status,
  outcome,
  home_entrant_id: home,
  away_entrant_id: away,
  ...extra,
});

/** The four forms, as the stored rows of a reset line (RB6-G6, G8, G11). */
const FORMS: { name: string; row: Row; form: ResetRowForm }[] = [
  { name: "if needed: scheduled, no outcome, nobody seated", row: reset("scheduled", null, null, null), form: "if_needed" },
  { name: "owed: both finalists seated", row: reset("scheduled", null, A, B), form: "owed" },
  { name: "not owed: the stored void line", row: reset("abandoned", null, null, null), form: "not_owed" },
  { name: "played: decided", row: reset("decided", { kind: "win", winner: A, loser: B }, A, B), form: "played" },
];

describe("X-DE-11 resetFormOf: the form of the reset row, told by its ext_key", () => {
  it("answers each of the four forms for the reset's own key", () => {
    let checked = 0;
    for (const c of FORMS) {
      expect(resetFormOf(c.row), c.name).toBe(c.form);
      checked++;
    }
    expect(checked, "anti-vacuity: all four forms").toBe(4);
  });

  it("a legacy reset (conditional = false, the column did not exist) is read by its key all the same", () => {
    let checked = 0;
    for (const c of FORMS) {
      const legacy: Row = { ...c.row, conditional: false };
      expect(resetFormOf(legacy), `${c.name}, conditional false`).toBe(c.form);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("the negative's positive pair: the same stored shape on any OTHER line is no reset - GF1, a draw-dead losers' line, a line with no key, and a `conditional` line that is not the reset", () => {
    const voidShape = { status: "abandoned", outcome: null, home_entrant_id: null, away_entrant_id: null };
    const others: { name: string; row: Row }[] = [
      { name: "GF1", row: { ...voidShape, ext_key: GRAND_FINAL_EXT_KEY } },
      { name: "a draw-dead losers' line", row: { ...voidShape, ext_key: "lb-r0-i0" } },
      { name: "no key at all", row: { ...voidShape, ext_key: null } },
      { name: "key absent", row: { ...voidShape } },
      { name: "conditional true on a line that is not the reset", row: { ...voidShape, ext_key: "lb-r0-i0", conditional: true } },
      { name: "conditional true and no key", row: { ...voidShape, ext_key: null, conditional: true } },
    ];
    let checked = 0;
    for (const o of others) {
      expect(resetFormOf(o.row), o.name).toBeNull();
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(6);
    expect(resetFormOf(reset("abandoned", null, null, null)), "pair: the reset's own key on the same shape is not_owed").toBe("not_owed");
  });

  it("a reset whose stored shape is none of the four forms answers null and does not throw", () => {
    const odd: { name: string; row: Row }[] = [
      { name: "one seat held (a legacy staging row)", row: reset("scheduled", null, A, null) },
      { name: "cancelled", row: reset("cancelled", null, null, null) },
      { name: "abandoned with an outcome", row: reset("abandoned", { kind: "no_result" }, null, null) },
      { name: "abandoned with both seats (an organiser's abandon of an owed reset)", row: reset("abandoned", null, A, B) },
    ];
    let checked = 0;
    for (const o of odd) {
      expect(() => resetFormOf(o.row), `${o.name}: never throws`).not.toThrow();
      expect(resetFormOf(o.row), o.name).toBeNull();
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(4);
  });
});

// What a bracket VIEW does with the reset line's own place, by form (R24 S3/S4): the one decision the console, the public bracket, /present and the printed
// poster each act on. "if_needed" draws the dashed "If needed" tile; "omit" removes the tile, its caption and its reserved column; everything else (owed, played,
// a shape no form can read, a line that is not the reset) is the ordinary tile it always was.
describe("X-DE-11 resetDrawing: what a bracket view does with the reset's place", () => {
  it("each stored form draws as the rulebook says; the key-less / other lines and unreadable shapes draw the ordinary tile", () => {
    const cases: [string, Row, "tile" | "if_needed" | "omit"][] = [
      ...FORMS.map((c): [string, Row, "tile" | "if_needed" | "omit"] => [c.name, c.row, c.form === "if_needed" ? "if_needed" : c.form === "not_owed" ? "omit" : "tile"]),
      ["legacy if needed (conditional false)", { ...FORMS[0]!.row, conditional: false }, "if_needed"],
      ["legacy not needed (conditional false)", { ...FORMS[2]!.row, conditional: false }, "omit"],
      ["a void-shaped line that is not the reset: the draw-dead tile is the views' own business, not the reset's", { status: "abandoned", outcome: null, home_entrant_id: null, away_entrant_id: null, ext_key: "lb-r0-i0", conditional: true }, "tile"],
      ["GF1 in the void shape", { status: "abandoned", outcome: null, home_entrant_id: null, away_entrant_id: null, ext_key: GRAND_FINAL_EXT_KEY }, "tile"],
      ["a cancelled reset (no form)", reset("cancelled", null, null, null), "tile"],
      ["one seat held (no form)", reset("scheduled", null, A, null), "tile"],
    ];
    let checked = 0;
    for (const [name, row, want] of cases) {
      expect(resetDrawing(row), name).toBe(want);
      checked++;
    }
    expect(checked, "anti-vacuity: 4 forms + 2 legacy + 4 others").toBe(10);
    expect(new Set(cases.map((c) => c[2])).size, "all three drawings are exercised").toBe(3);
  });
});

// The printed poster (`exports.ts`): the engine lays out the bracket from the rows it is given, and it has no word for a reset nobody owes - so the app hands it
// none, and a bracket with no reset lays out as a reset-off division does. An "if needed" reset keeps its place, marked so the poster can print the owner's word.
describe("X-DE-11 resetPosterRows: the rows the printed poster draws", () => {
  const rows = (reset: Row | null) => [
    { id: "w", ext_key: "wb-r0-i0", status: "decided", outcome: { kind: "win" }, home_entrant_id: A, away_entrant_id: B },
    { id: "gf", ext_key: GRAND_FINAL_EXT_KEY, status: "decided", outcome: { kind: "win" }, home_entrant_id: A, away_entrant_id: B },
    ...(reset === null ? [] : [{ id: "gfr", ...reset }]),
  ];
  it("an unneeded reset is dropped; an \"if needed\" one stays, marked; owed and played stay, unmarked; nothing else is touched", () => {
    const ids = (r: Row) => resetPosterRows(rows(r)).map((x) => x.id);
    expect(ids(FORMS[2]!.row), "not_owed dropped").toEqual(["w", "gf"]);
    expect(ids(FORMS[0]!.row), "if_needed kept").toEqual(["w", "gf", "gfr"]);
    expect(ids(FORMS[1]!.row), "owed kept").toEqual(["w", "gf", "gfr"]);
    expect(ids(FORMS[3]!.row), "played kept").toEqual(["w", "gf", "gfr"]);
    const marks = (r: Row) => Object.fromEntries(resetPosterRows(rows(r)).map((x) => [x.id, x.posterIfNeeded]));
    expect(marks(FORMS[0]!.row), "only the if_needed reset is marked").toEqual({ w: false, gf: false, gfr: true });
    expect(marks(FORMS[1]!.row)).toEqual({ w: false, gf: false, gfr: false });
    // a void-shaped line that is not the reset is not dropped here (the engine draws it as it always did)
    const dead = { status: "abandoned", outcome: null, home_entrant_id: null, away_entrant_id: null, ext_key: "lb-r0-i0", conditional: true };
    expect(resetPosterRows([...rows(null), { id: "dead", ...dead }]).map((x) => x.id)).toEqual(["w", "gf", "dead"]);
    expect(resetPosterRows(rows(null)).length, "anti-vacuity: the empty case (no reset line) is the input").toBe(2);
    expect(resetPosterRows([]), "and an empty input is empty").toEqual([]);
  });
});

describe("X-DE-11 fix round 1 (I1) isIfNeededReset: the one marker the public surfaces carry", () => {
  it("is true for the 'if needed' form alone, false for the other three forms - the table's own form column decides", () => {
    let checked = 0;
    for (const c of FORMS) {
      expect(isIfNeededReset(c.row), c.name).toBe(c.form === "if_needed");
      checked++;
    }
    expect(checked, "anti-vacuity: all four forms").toBe(4);
    expect(FORMS.filter((c) => c.form === "if_needed").length, "and one of them owes true").toBe(1);
  });

  it("is false for a line that is not the reset - GF1 unseated before the semi-finals, no key, another key - and for a shape no form reads; it never throws", () => {
    const unseated = { status: "scheduled", outcome: null, home_entrant_id: null, away_entrant_id: null };
    for (const ext_key of [GRAND_FINAL_EXT_KEY, null, undefined, "wb-r0-i0", "gf-reset-2"]) {
      expect(isIfNeededReset({ ...unseated, ext_key }), `ext_key ${String(ext_key)}`).toBe(false);
    }
    expect(isIfNeededReset({ ...unseated }), "no ext_key field at all").toBe(false);
    expect(isIfNeededReset(reset("cancelled", null, null, null)), "a cancelled reset").toBe(false);
    expect(isIfNeededReset(reset("scheduled", null, A, null)), "one seat held").toBe(false);
    expect(isIfNeededReset(reset("scheduled", { kind: "draw" }, null, null)), "scheduled but carrying an outcome").toBe(false);
  });

  it("the legacy row (conditional = false, written before that column) is still the reset: the key decides, never the column", () => {
    expect(isIfNeededReset(reset("scheduled", null, null, null, { conditional: false }))).toBe(true);
    expect(isIfNeededReset(reset("scheduled", null, null, null, { conditional: true }))).toBe(true);
  });
});
