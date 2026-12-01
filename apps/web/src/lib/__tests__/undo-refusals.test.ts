// W4 app-A Task 5 (K1): the one client-side dispatch from an undo step's refusal code to its sentence key, across the two
// families (Swiss barriers since W3 T5, the seed confirm's knockout barrier since W4 T5). Every code of both tables is
// swept; the expected key is each table's own row, the source of truth the dispatch must route to.
import { describe, expect, it } from "vitest";
import { DOUBLE_ELIM_REFUSALS, type DoubleElimRefusalCode } from "@/lib/double-elim-refusals";
import { KNOCKOUT_REFUSALS, type KnockoutRefusalCode } from "@/lib/knockout-refusals";
import { ROUND_ROBIN_REFUSALS, type RoundRobinRefusalCode } from "@/lib/roundrobin-refusals";
import { SWISS_REFUSALS, type SwissRefusalCode } from "@/lib/swiss-refusals";
import { isUndoRefusalCode, undoRefusalKey, undoRefusalText } from "@/lib/undo-refusals";
import { msg } from "@/lib/messages";
import enUi from "@/dictionaries/en/ui.json";

describe("undoRefusalKey — a refusal of either family to its own sentence key", () => {
  it("routes every Swiss and every knockout code to its own table's key", () => {
    const swiss = Object.keys(SWISS_REFUSALS) as SwissRefusalCode[];
    const knockout = Object.keys(KNOCKOUT_REFUSALS) as KnockoutRefusalCode[];
    let checked = 0;
    for (const code of swiss) {
      expect(isUndoRefusalCode(code), code).toBe(true);
      expect(undoRefusalKey(code), code).toBe(SWISS_REFUSALS[code].key);
      checked++;
    }
    for (const code of knockout) {
      expect(isUndoRefusalCode(code), code).toBe(true);
      expect(undoRefusalKey(code), code).toBe(KNOCKOUT_REFUSALS[code].key);
      checked++;
    }
    expect(checked, "anti-vacuity: both tables swept").toBe(swiss.length + knockout.length);
    expect(knockout, "the seed confirm's barrier is a knockout code").toContain("SEED_CONFIRM_NOT_UNDOABLE");
  });

  // W5 T5 (X-CU-13): the round-robin late entry's barrier is a third family — routed to its own table, never Swiss's.
  it("routes every round-robin code to its own table's key", () => {
    const rr = Object.keys(ROUND_ROBIN_REFUSALS) as RoundRobinRefusalCode[];
    let checked = 0;
    for (const code of rr) {
      expect(isUndoRefusalCode(code), code).toBe(true);
      expect(undoRefusalKey(code), code).toBe(ROUND_ROBIN_REFUSALS[code].key);
      checked++;
    }
    expect(checked, "anti-vacuity: the table swept").toBe(rr.length);
    expect(checked).toBeGreaterThan(0);
    expect(rr, "the late entry's barrier is a round-robin code").toContain("RR_LATE_ENTRY_NOT_UNDOABLE");
  });

  // W6 app PR B Task 0 Step 6c: a double elimination's Undo/Redo/Restore can be refused by name too - `DE_SNAPSHOT_HAS_NO_LANE`, raised by
  // `restoreFixtures`, is the one a history step is proved to raise (double-elim-ext-key.test.ts); the family's other code, DE_TOO_FEW_ENTRANTS,
  // is thrown by the generator (Generate, Rebuild) and a Redo that re-runs it is not driven here. A fourth family, routed to its own
  // table, never to Swiss's fallback: this test proves the routing of every code the table holds, not which door raises which.
  it("W6 routes every double-elimination code to its own table's key", () => {
    const de = Object.keys(DOUBLE_ELIM_REFUSALS) as DoubleElimRefusalCode[];
    let checked = 0;
    for (const code of de) {
      expect(isUndoRefusalCode(code), code).toBe(true);
      expect(undoRefusalKey(code), code).toBe(DOUBLE_ELIM_REFUSALS[code].key);
      expect(undoRefusalText(code, undefined, msg), `${code}: said in full`).toBe(EN[DOUBLE_ELIM_REFUSALS[code].key]);
      checked++;
    }
    expect(checked, "anti-vacuity: the table swept").toBe(de.length);
    expect(de, "the restore's refusal is a double-elimination code").toContain("DE_SNAPSHOT_HAS_NO_LANE");
  });

  it("answers no for anything that is not a code of either table — prototype names included", () => {
    for (const code of [undefined, null, "", "SEQ_CONFLICT", "toString", "constructor", "__proto__", 409]) {
      expect(isUndoRefusalCode(code), String(code)).toBe(false);
    }
  });
});

// W4 T12 follow-up: a sentence that names something (`{min}`, `{stage}`) takes it from the envelope's fields. Four screens say an
// undo step's refusal (the History panel, Undo-last beside a notice, the AI console's one-tap Undo, the joint-undo card); the
// key alone prints the hole. Expected sentences are typed from the dictionary's own templates.
const EN = enUi as unknown as Record<string, string>;
const HOLE = /\{\w+\}/;

describe("undoRefusalText — a refusal of either family said in full, its fields filled", () => {
  it("leaves no hole in the sentence of ANY code of either table, whatever it names", () => {
    const swiss = Object.keys(SWISS_REFUSALS) as SwissRefusalCode[];
    const knockout = Object.keys(KNOCKOUT_REFUSALS) as KnockoutRefusalCode[];
    const FIELDS = { min: 4, stage: "Qualifying", can_rebuild: true, nested: { no: 1 } };
    const named: string[] = [];
    let checked = 0;
    for (const code of [...swiss, ...knockout]) {
      if (HOLE.test(EN[undoRefusalKey(code)] ?? "")) named.push(code);
      expect(undoRefusalText(code, FIELDS, msg), code).not.toMatch(HOLE);
      checked++;
    }
    expect(checked, "anti-vacuity: both tables swept").toBe(swiss.length + knockout.length);
    // The two sentences that name something today; a third reds here, and its test belongs beside them.
    expect(named.sort(), "the codes whose sentence has a hole to fill").toEqual(["KO_LATE_ENTRY_FED_STAGE", "QUALIFYING_MAIN_TOO_FEW"]);
  });

  it("says a round-robin code in full, its fields filled from the envelope (W5 T5)", () => {
    const rr = Object.keys(ROUND_ROBIN_REFUSALS) as RoundRobinRefusalCode[];
    // The envelope carries each field its sentence names (`roundRobinRefusal` refuses to build one without), so every name any row's
    // sentence uses is handed in - read off the table, so a new row's field (W5 B4: `{entrants}`, `{lines}`, `{budget}`) joins it.
    const names = new Set(rr.flatMap((code) => [...ROUND_ROBIN_REFUSALS[code].en.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!)));
    expect(names.size, "premise: the table's sentences name fields").toBeGreaterThanOrEqual(5);
    const fields = { ...Object.fromEntries([...names].map((n, i) => [n, i + 2])), nested: { no: 1 } };
    let checked = 0;
    for (const code of rr) {
      expect(undoRefusalText(code, fields, msg), code).not.toMatch(HOLE);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(rr.length);
    expect(undoRefusalText("RR_LATE_ENTRY_NOT_UNDOABLE", undefined, msg)).toBe("Adding a late player can't be undone. Withdraw the player instead.");
    expect(undoRefusalText("RR_CUT_EXCEEDS_FIELD", { qualified: 6, max: 4 }, msg)).toBe("6 can't qualify from this field: it can supply at most 4.");
  });

  it("says each sentence with the field the envelope carried", () => {
    expect(undoRefusalText("QUALIFYING_MAIN_TOO_FEW", { min: 4 }, msg)).toBe("Qualifying + Main draw needs at least 4 entrants.");
    expect(undoRefusalText("QUALIFYING_MAIN_TOO_FEW", { min: 8 }, msg), "another bound, another sentence").toBe(
      "Qualifying + Main draw needs at least 8 entrants.",
    );
    expect(undoRefusalText("KO_LATE_ENTRY_FED_STAGE", { stage: "Group stage" }, msg)).toBe("This knockout is filled from Group stage. Add the player there.");
  });

  it("says a code that names nothing as the dictionary does, with or without fields (positive pair)", () => {
    expect(undoRefusalText("SEED_CONFIRM_NOT_UNDOABLE", undefined, msg)).toBe(EN["knockout.refusal.SEED_CONFIRM_NOT_UNDOABLE"]);
    expect(undoRefusalText("SEED_CONFIRM_NOT_UNDOABLE", { min: 4 }, msg)).toBe(EN["knockout.refusal.SEED_CONFIRM_NOT_UNDOABLE"]);
    expect(undoRefusalText("SWISS_LATE_ENTRY_NOT_UNDOABLE", undefined, msg)).toBe(EN["swiss.refusal.SWISS_LATE_ENTRY_NOT_UNDOABLE"]);
    expect(undoRefusalText("SWISS_LATE_ENTRY_NOT_UNDOABLE", { min: 4 }, msg)).toBe(EN["swiss.refusal.SWISS_LATE_ENTRY_NOT_UNDOABLE"]);
  });
});
