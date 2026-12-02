// `_THEMES.md` §1's size step, as arithmetic (W2-F45).
//
// Only `pickNameRung` is testable here: `apps/web` vitest is
// `environment: "node"`, so `availableNameWidth` — which reads boxes — is
// covered by `stream-overlay.spec.ts`'s ladder block in a real browser
// instead. Splitting them is what makes this file mean anything.
//
// Widths are in the order the ladder is: LONGEST FIRST. Every case below uses
// three rungs whose middle one DIFFERS from the last, so a picker that
// collapsed the ladder to "full or code" cannot pass.
import { describe, expect, it } from "vitest";
import { CODE_TEXT_FLOOR_PX, NAME_RUNG_HYSTERESIS_PX, codeColumnWidth, codeFitScale, pickNameRung } from "../name-ladder";

// "Riverside Athletic Club" / "Riverside" / "RIV" at 45px Barlow Condensed,
// rounded from the measured frame — the shape of a real ladder, not a scale.
const LADDER = [520, 210, 72];

describe("pickNameRung", () => {
  it("takes the FULL name when it fits", () => {
    expect(pickNameRung(LADDER, 600)).toBe(0);
    // Exactly on the boundary still fits: the cell is the space the name may
    // have, not the space it must leave.
    expect(pickNameRung(LADDER, 520)).toBe(0);
  });

  it("falls to the SHORT NAME — not straight to the code — when only it fits", () => {
    // The rung that tells a two-rung ladder from a three-rung one. A picker
    // that skipped the middle would answer 2 here and still satisfy every
    // "the name got smaller" assertion.
    expect(pickNameRung(LADDER, 519)).toBe(1);
    expect(pickNameRung(LADDER, 210)).toBe(1);
  });

  it("falls to the three-letter code when the short name does not fit either", () => {
    expect(pickNameRung(LADDER, 209)).toBe(2);
    expect(pickNameRung(LADDER, 72)).toBe(2);
  });

  it("holds the LAST rung when nothing fits, rather than answering -1", () => {
    // Reachable in a degenerate frame — a cell mid-resize. The code clips
    // there; painting the full name across the brand mark is the defect this
    // ladder exists to end, so the floor must be the SHORTEST rung.
    expect(pickNameRung(LADDER, 10)).toBe(2);
    expect(pickNameRung(LADDER, 0)).toBe(2);
  });

  it("a single-rung ladder is always rung 0", () => {
    expect(pickNameRung([72], 1000)).toBe(0);
    expect(pickNameRung([72], 4)).toBe(0);
  });

  describe("stepping UP costs the hysteresis, stepping DOWN does not", () => {
    it("a rung that only JUST fits is not taken from below", () => {
      // The team cell is `flex: 1 1 auto`, so the space a name gets grows with
      // the name rendered. Taking rung 0 at exactly its own width — measured
      // while rung 2 is on screen and the cell is therefore narrow — is the
      // move that un-fits it the moment it lands, and the two then alternate
      // for the length of the broadcast.
      expect(pickNameRung(LADDER, 520, 2)).toBe(1);
      expect(pickNameRung(LADDER, 520 + NAME_RUNG_HYSTERESIS_PX - 1, 2)).toBe(1);
    });

    it("and IS taken once there is room to spare", () => {
      // The positive pair: without it the case above passes for a picker that
      // never steps up at all.
      expect(pickNameRung(LADDER, 520 + NAME_RUNG_HYSTERESIS_PX, 2)).toBe(0);
    });

    it("stepping DOWN is immediate — a name that no longer fits is never held", () => {
      // Asymmetric on purpose. An overflowing name is on air wrong NOW; a name
      // that could grow is merely smaller than it might be.
      expect(pickNameRung(LADDER, 519, 0)).toBe(1);
      expect(pickNameRung(LADDER, 209, 0)).toBe(2);
    });

    it("staying PUT costs nothing — the current rung is not charged the margin", () => {
      // `i < current` is the guard, not `i !== current`: charging the rung
      // already on screen would make a name that exactly fills its cell flicker
      // one rung down and back.
      expect(pickNameRung(LADDER, 210, 1)).toBe(1);
    });
  });
});

// #987 confirm pass N2 — the bug's code column (`_THEMES.md` §4: 48/600 in a 96 px column). The widths are the face's
// own, measured with fontkit in Barlow Condensed SemiBold at 48 px (never this function's output): HARL 86.8, WWW 95.8,
// TOWN 99.1, WOME 100.4, ÆÆÆÆ 141.1 — the widest four the face has. The gallery's check 4d drives the component that
// applies it, at 1920, 844 and 390.
describe("codeFitScale", () => {
  const COLUMN = 96;
  const CODE_PX = 48; // `.ovl-bug-code`'s font size (globals.css), `_THEMES.md` §4
  // The floor as BugCode derives it at the call: the declared text floor over the code's computed font size.
  const FLOOR = CODE_TEXT_FLOOR_PX / CODE_PX;
  it("draws a code that fits exactly as before — three letters and a narrow four alike, the boundary included", () => {
    expect(codeFitScale(86.8, COLUMN, FLOOR)).toBe(1);
    expect(codeFitScale(95.8, COLUMN, FLOOR)).toBe(1);
    expect(codeFitScale(COLUMN, COLUMN, FLOOR)).toBe(1);
  });
  it("scales a code wider than the column down to EXACTLY the column while that stays above the floor", () => {
    const cases = [99.1, 100.4, 141.1];
    for (const natural of cases) {
      const scale = codeFitScale(natural, COLUMN, FLOOR);
      expect(scale, `${natural}`).toBeLessThan(1);
      expect(scale, `${natural} is above the floor, so it is the column's scale`).toBeGreaterThan(FLOOR);
      expect(natural * scale, `${natural} drawn at the column's width`).toBeCloseTo(COLUMN, 6);
    }
    expect(cases.length, "anti-vacuity: wide codes checked").toBe(3);
  });
  it("never goes below the floor: a code that would need less holds at the floor, and stays at the 30 px text floor (D9, R51)", () => {
    // An eight-capital label (R51, BOX_NAME_MAX_CHARS) is about 200 px at 48 px: it needs 96/200 = 0.48 of a column, which
    // is 23 px type. The floor holds and the COLUMN widens (`codeColumnWidth`).
    const natural = 200;
    expect(COLUMN / natural, "premise: the column's scale is below the floor").toBeLessThan(FLOOR);
    expect(codeFitScale(natural, COLUMN, FLOOR)).toBe(FLOOR);
    expect(CODE_PX * codeFitScale(natural, COLUMN, FLOOR)).toBeGreaterThanOrEqual(CODE_TEXT_FLOOR_PX);
    expect(CODE_PX * codeFitScale(141.1, COLUMN, FLOOR), "the worst Latin four-letter code (ÆÆÆÆ), unchanged").toBeGreaterThanOrEqual(CODE_TEXT_FLOOR_PX);
    expect(CODE_TEXT_FLOOR_PX, "premise: the declared floor (spec 2026-10-15 §4.5, D9)").toBe(30);
  });
  it("never shrinks a code whose boxes are not measured (a box not laid out reads 0, or NaN)", () => {
    for (const [natural, room] of [[0, COLUMN], [120, 0], [Number.NaN, COLUMN], [120, Number.NaN], [Number.POSITIVE_INFINITY, COLUMN], [-5, COLUMN]] as const) {
      expect(codeFitScale(natural, room, FLOOR), `${natural} in ${room}`).toBe(1);
    }
  });
  it("a floor that is itself unmeasured (a font size that did not parse) is no floor — today's behaviour", () => {
    expect(codeFitScale(141.1, COLUMN, Number.NaN)).toBeCloseTo(COLUMN / 141.1, 6);
    expect(codeFitScale(141.1, COLUMN, 0)).toBeCloseTo(COLUMN / 141.1, 6);
  });
});

describe("codeColumnWidth — past the floor the COLUMN widens to the scaled code", () => {
  const COLUMN = 96;
  const FLOOR = CODE_TEXT_FLOOR_PX / 48;
  it("a code that fits, or that scales to the column, leaves the column alone", () => {
    expect(codeColumnWidth(86.8, COLUMN, codeFitScale(86.8, COLUMN, FLOOR))).toBeNull();
    expect(codeColumnWidth(141.1, COLUMN, codeFitScale(141.1, COLUMN, FLOOR))).toBeNull();
  });
  it("a code held at the floor widens the column to exactly the scaled code, so it never paints into the cells", () => {
    const natural = 200;
    const scale = codeFitScale(natural, COLUMN, FLOOR);
    const width = codeColumnWidth(natural, COLUMN, scale);
    expect(width).toBeCloseTo(natural * FLOOR, 6);
    expect(width!, "wider than the declared column").toBeGreaterThan(COLUMN);
  });
  it("never widens on an unmeasured box", () => {
    expect(codeColumnWidth(Number.NaN, COLUMN, 0.625)).toBeNull();
    expect(codeColumnWidth(200, 0, 0.625)).toBeNull();
  });
});
