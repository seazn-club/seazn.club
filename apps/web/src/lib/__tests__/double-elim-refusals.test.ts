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
import { REFUSAL_KEY, refusalText } from "@/components/v2/scorepad/refusal-copy";
import { scoringErrorText } from "@/lib/scoring-vocab";
import { undoRefusal } from "@/server/usecases/history/barriers";

const LOCALES = { en, es, fr, nl } as unknown as Record<string, Record<string, string>>;

// The rulebook's code list for this family, typed here rather than read from the table under test. A task that adds a code adds it here.
const CODES = [
  // RB6-E1, RB6-E2: Generate (and Start, and Rebuild) of a double elimination on 0 or 1 entrants.
  "DE_TOO_FEW_ENTRANTS",
  // App PR B Task 0 Step 6c: an Undo (or a save-point restore) whose snapshot holds a double-elimination line with no ext_key, so no lane.
  "DE_SNAPSHOT_HAS_NO_LANE",
  // App PR B Task 7 (X-DE-12, RB6-G7, G9; ruling 298): an abandon of an owed reset; a GF1 winner change once the reset has started.
  "RESET_OWED_NEEDS_A_RESULT",
  "GRAND_FINAL_WINNER_LOCKED",
  // App PR B Task 8, minor round (X-CH-10): the same lock when the reset was settled by joint winners; the way back is the ruling's Undo, not a void.
  "GRAND_FINAL_WINNER_LOCKED_JOINT",
  // App PR B Task 9 (X-DE-9, RB6-G3; ruling 305(a)): the reset setting is locked once GF1 has a result; the setting is a double elimination's only.
  "RESET_SETTING_LOCKED",
  "STAGE_NOT_DOUBLE_ELIM",
  // W6 draw follow-up, review m1 (RB4-D6, RB6-D2): a double elimination takes neither `config.slotOrder` nor `config.byes`, the knockout's API-only draw override.
  "DE_DRAW_OVERRIDE_NOT_OFFERED",
  // W6 follow-up (RB6-M4, RB6-R2): a double elimination plays no third-place match, so `config.thirdPlace` - the knockout's setting - is refused on one, any value.
  "DE_THIRD_PLACE_NOT_OFFERED",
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

  it("W6 the three reset refusals are 422 (a re-send changes nothing), say what to do instead, and name the reset in the rulebook's words", () => {
    expect(DOUBLE_ELIM_REFUSALS.RESET_OWED_NEEDS_A_RESULT).toEqual({
      status: 422,
      en: "The grand final reset was earned, so it has to be decided. Record its result or a walkover instead of abandoning or voiding it.",
      key: "doubleElim.refusal.RESET_OWED_NEEDS_A_RESULT",
    });
    expect(DOUBLE_ELIM_REFUSALS.GRAND_FINAL_WINNER_LOCKED).toEqual({
      status: 422,
      en: "The grand final reset has started, so the winner of the first grand final can't change. Void the reset first.",
      key: "doubleElim.refusal.GRAND_FINAL_WINNER_LOCKED",
    });
    // the joint case says a different way back: the ruling's Undo (its own button's name), never "void the reset" (a ruled reset holds no event)
    expect(DOUBLE_ELIM_REFUSALS.GRAND_FINAL_WINNER_LOCKED_JOINT).toEqual({
      status: 422,
      en: "Joint winners were declared on the grand final reset, so the winner of the first grand final can't change. Use Undo joint winners first.",
      key: "doubleElim.refusal.GRAND_FINAL_WINNER_LOCKED_JOINT",
    });
    expect(DOUBLE_ELIM_REFUSALS.GRAND_FINAL_WINNER_LOCKED_JOINT.en).not.toMatch(/void/i);
  });

  it("W6 DE_DRAW_OVERRIDE_NOT_OFFERED is 422 (a re-send changes nothing) and names both RB4-D6 keys' effect, with no placeholder", () => {
    expect(DOUBLE_ELIM_REFUSALS.DE_DRAW_OVERRIDE_NOT_OFFERED).toEqual({
      status: 422,
      en: "A double elimination's draw can't be set by hand: custom byes and slot order are not offered. Seeded players take their places first and the rest are drawn.",
      key: "doubleElim.refusal.DE_DRAW_OVERRIDE_NOT_OFFERED",
    });
    expect(isDoubleElimRefusalCode("DE_DRAW_OVERRIDE_NOT_OFFERED")).toBe(true);
  });

  it("W6 DE_THIRD_PLACE_NOT_OFFERED is 422 (a re-send changes nothing) and says why a double elimination has no third-place setting, with no placeholder", () => {
    expect(DOUBLE_ELIM_REFUSALS.DE_THIRD_PLACE_NOT_OFFERED).toEqual({
      status: 422,
      en: "A double elimination has no third-place match: the bracket itself decides 3rd place, so a third-place setting isn't offered.",
      key: "doubleElim.refusal.DE_THIRD_PLACE_NOT_OFFERED",
    });
    expect(isDoubleElimRefusalCode("DE_THIRD_PLACE_NOT_OFFERED")).toBe(true);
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
    expect(isDoubleElimRefusalCode("RESET_OWED_NEEDS_A_RESULT")).toBe(true);
    expect(isDoubleElimRefusalCode("GRAND_FINAL_WINNER_LOCKED")).toBe(true);
    expect(isDoubleElimRefusalCode("GRAND_FINAL_WINNER_LOCKED_JOINT")).toBe(true);
    expect(isDoubleElimRefusalCode("RESET_SETTING_LOCKED")).toBe(true);
    expect(isDoubleElimRefusalCode("STAGE_NOT_DOUBLE_ELIM")).toBe(true);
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

describe("W6 X-DE-12 the three reset refusals are said by BOTH scoring surfaces, in the reader's language", () => {
  // The console's Abandon and Take back read `scoringErrorText` (the family's own sentence, `doubleElim.refusal.*`); the pad's rejection line reads `refusalText`
  // (a `scorepad.refusal.*` sentence in the pad's bundle, through `REFUSAL_KEY`, which leads with the locale's "not recorded" like every sibling - fix round 1, M1).
  // Neither may fall through to the server's English or to a generic fallback for a code of this family - the dictionaries are the expected values (data), the
  // routing is what is under test.
  const PAD_KEY = {
    RESET_OWED_NEEDS_A_RESULT: "scorepad.refusal.resetOwedNeedsAResult",
    GRAND_FINAL_WINNER_LOCKED: "scorepad.refusal.grandFinalWinnerLocked",
    GRAND_FINAL_WINNER_LOCKED_JOINT: "scorepad.refusal.grandFinalWinnerLockedJoint",
  } as const;

  it("W6 the console says the family's sentence for each reset refusal in each locale (counted)", () => {
    let checked = 0;
    for (const code of Object.keys(PAD_KEY) as (keyof typeof PAD_KEY)[]) {
      for (const [locale, dict] of Object.entries(LOCALES)) {
        const bound = ((key: string) => dict[key] ?? `MISSING:${key}`) as never;
        const want = dict[`doubleElim.refusal.${code}`];
        expect(want, `${code}: ${locale} has the sentence`).toBeTruthy();
        expect(scoringErrorText(code, "the server's English", bound, "score.failed" as never, {}), `${code}: the console in ${locale}`).toBe(want);
        checked++;
      }
    }
    expect(checked, "(code, locale) pairs checked").toBe(3 * 4);
  });

  it("W6 the pad says its own sentence for each reset refusal in each locale, and it leads with that locale's 'not recorded' like the sibling refusals (counted)", () => {
    let checked = 0;
    for (const code of Object.keys(PAD_KEY) as (keyof typeof PAD_KEY)[]) {
      expect(REFUSAL_KEY[code], `${code}: routed through REFUSAL_KEY`).toBe(PAD_KEY[code]);
      for (const [locale, dict] of Object.entries(LOCALES)) {
        const bound = ((key: string) => dict[key] ?? `MISSING:${key}`) as never;
        const want = dict[PAD_KEY[code]];
        expect(want, `${code}: ${locale} has the pad sentence`).toBeTruthy();
        const text = refusalText({ code, message: "the server's English" }, bound);
        expect(text, `${code}: the pad in ${locale}`).toBe(want);
        // the lead is the locale's own, read off a sibling refusal that already says it (never a list of words typed here)
        const lead = dict["scorepad.refusal.nextMatchStarted"]!.split(/[—:]/)[0]!.trim();
        expect(lead.length, `${locale}: the sibling's lead was read`).toBeGreaterThan(3);
        expect(text!.startsWith(lead), `${code}: the pad in ${locale} leads with "${lead}"`).toBe(true);
        checked++;
      }
    }
    expect(checked, "(code, locale) pairs checked").toBe(3 * 4);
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
