// W6 double elimination, app PR A, Task 11 (RB6-E1, RB6-E2): a double elimination with 0 or 1 entrants is refused BY NAME. Before this the
// app refused with the generic STAGE_NOT_READY and the screen said "This stage isn't ready yet." The family is `lib/double-elim-refusals.ts`
// (client-safe, one code -> copy table, the shape of `lib/knockout-refusals.ts`); PR B adds its reset refusals to the same table.
//
// Expected values are the rulebook's: the code and its sentence ("a double elimination needs at least 2 entrants", RB6-E2). The four
// dictionaries are read as data; the family's disjointness from the three sibling families is derived from their own tables.
import { describe, expect, it } from "vitest";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { HttpError } from "@/lib/errors";
import {
  DOUBLE_ELIM_REFUSALS,
  doubleElimRefusalKey,
  doubleElimRefusalText,
  isDoubleElimRefusalCode,
} from "@/lib/double-elim-refusals";
import { KNOCKOUT_REFUSALS } from "@/lib/knockout-refusals";
import { ROUND_ROBIN_REFUSALS } from "@/lib/roundrobin-refusals";
import { SWISS_REFUSALS } from "@/lib/swiss-refusals";
import { doubleElimRefusal } from "@/server/usecases/double-elim-refusal";
import { undoRefusal } from "@/server/usecases/history/barriers";

const LOCALES = { en, es, fr, nl } as unknown as Record<string, Record<string, string>>;

// The rulebook's code list for this family, typed here rather than read from the table under test. A task that adds a code adds it here.
const CODES = [
  // RB6-E1, RB6-E2: Generate (and Start, and Rebuild) of a double elimination on 0 or 1 entrants.
  "DE_TOO_FEW_ENTRANTS",
  // App PR B Task 0 Step 6c: an Undo (or a save-point restore) whose snapshot holds a double-elimination line with no ext_key, so no lane.
  "DE_SNAPSHOT_HAS_NO_LANE",
];

describe("W6 the double elimination refusal table", () => {
  it("W6 the table holds exactly the rulebook's codes", () => {
    expect(Object.keys(DOUBLE_ELIM_REFUSALS).sort()).toEqual([...CODES].sort());
    expect(CODES.length, "codes checked").toBeGreaterThan(0);
  });

  it("W6 DE_TOO_FEW_ENTRANTS is 422 (re-sending the same field changes nothing) with the rulebook's sentence", () => {
    expect(DOUBLE_ELIM_REFUSALS.DE_TOO_FEW_ENTRANTS).toEqual({
      status: 422,
      en: "A double elimination needs at least 2 entrants.",
      key: "doubleElim.refusal.DE_TOO_FEW_ENTRANTS",
    });
  });

  it("W6 DE_SNAPSHOT_HAS_NO_LANE is 422 (the saved copy will not change on a retry) and says what to do instead", () => {
    expect(DOUBLE_ELIM_REFUSALS.DE_SNAPSHOT_HAS_NO_LANE).toEqual({
      status: 422,
      en: "This step can't be undone: the saved copy of this bracket has lines with no place in it. Use Rebuild fixtures to draw the bracket again.",
      key: "doubleElim.refusal.DE_SNAPSHOT_HAS_NO_LANE",
    });
  });

  it("W6 every code has its key in all four dictionaries, translated, and en says what the server says", () => {
    let checked = 0;
    for (const code of CODES) {
      const row = DOUBLE_ELIM_REFUSALS[code as keyof typeof DOUBLE_ELIM_REFUSALS];
      expect(doubleElimRefusalKey(code as never), `${code}: the key`).toBe(row.key);
      for (const [locale, dict] of Object.entries(LOCALES)) {
        const text = dict[row.key];
        expect(typeof text === "string" && text.trim() !== "", `${code}: ${locale}/ui.json has ${row.key}`).toBe(true);
        expect(text, `${code}: ${locale} leaves no placeholder (the sentence names nothing)`).not.toMatch(/\{\w+\}/);
        if (locale !== "en") expect(text, `${code}: ${locale} is translated, not the English`).not.toBe(LOCALES.en![row.key]);
        checked++;
      }
      expect(LOCALES.en![row.key], `${code}: en/ui.json says what the server says`).toBe(row.en);
    }
    expect(checked, "(code, locale) pairs checked").toBe(CODES.length * 4);
  });

  it("W6 a code is this family's by own key only, and no code is shared with a sibling family (the call sites chain the families)", () => {
    expect(isDoubleElimRefusalCode("DE_TOO_FEW_ENTRANTS")).toBe(true);
    expect(isDoubleElimRefusalCode("DE_SNAPSHOT_HAS_NO_LANE")).toBe(true);
    for (const notCode of ["STAGE_NOT_READY", "constructor", "toString", "__proto__", "", undefined, null, 7]) {
      expect(isDoubleElimRefusalCode(notCode), String(notCode)).toBe(false);
    }
    const siblings = [...Object.keys(KNOCKOUT_REFUSALS), ...Object.keys(ROUND_ROBIN_REFUSALS), ...Object.keys(SWISS_REFUSALS)];
    expect(siblings.length, "sibling codes read").toBeGreaterThan(0);
    for (const code of CODES) expect(siblings, `${code} is in no sibling table`).not.toContain(code);
    for (const code of siblings.slice(0, 5)) expect(isDoubleElimRefusalCode(code), `${code} is not this family's`).toBe(false);
  });
});

describe("W6 the double elimination refusal said on the screen", () => {
  it("W6 doubleElimRefusalText says the dictionary's sentence in each locale, and null for a code that is not this family's", () => {
    let checked = 0;
    for (const [locale, dict] of Object.entries(LOCALES)) {
      const bound = (key: string) => dict[key]!;
      expect(doubleElimRefusalText("DE_TOO_FEW_ENTRANTS", { entrants: 1, stage_id: "s" }, bound as never), locale).toBe(
        dict["doubleElim.refusal.DE_TOO_FEW_ENTRANTS"],
      );
      expect(doubleElimRefusalText("STAGE_NOT_READY", {}, bound as never), `${locale}: not this family's -> null`).toBeNull();
      checked++;
    }
    expect(checked, "locales checked").toBe(4);
  });
});

describe("W6 the server raises the refusal from the table", () => {
  it("W6 doubleElimRefusal is the table's status, code and English, with its details beside", () => {
    const err = doubleElimRefusal("DE_TOO_FEW_ENTRANTS", { entrants: 1, stage_id: "s1" });
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({
      status: 422,
      code: "DE_TOO_FEW_ENTRANTS",
      message: "A double elimination needs at least 2 entrants.",
    });
    expect(err.extra).toMatchObject({ entrants: 1, stage_id: "s1" });
  });

  it("W6 an Undo step's refusal of this family is built from this table, not from a sibling's (undoRefusal routes by family)", () => {
    for (const code of ["DE_SNAPSHOT_HAS_NO_LANE", "DE_TOO_FEW_ENTRANTS"] as const) {
      const err = undoRefusal(code);
      expect(err, code).toBeInstanceOf(HttpError);
      expect(err, code).toMatchObject({ status: DOUBLE_ELIM_REFUSALS[code].status, code, message: DOUBLE_ELIM_REFUSALS[code].en });
    }
  });

  it("W6 no row's English holds a placeholder, because the thrower fills none (a row that adds one needs the fill first)", () => {
    for (const [code, row] of Object.entries(DOUBLE_ELIM_REFUSALS)) {
      expect(row.en, `${code}: the server sends this sentence verbatim`).not.toMatch(/\{\w+\}/);
    }
    expect(Object.keys(DOUBLE_ELIM_REFUSALS).length, "rows checked").toBeGreaterThan(0);
  });
});
