// Hall TV court screens, plan Task 2: `passesContrast(colour, boardColour)`, the one question that decides whether a team's own
// colour may paint on the court board (spec §5.2: "Team colour comes from the entrant when it passes contrast; otherwise two fixed
// side tones from the sport palette"). Pure: no database.
//
// The expected values are WCAG 2.x's own, not the implementation's: success criterion 1.4.3 asks for 4.5:1 for normal text, and the
// well-known pair #767676 on white (4.54:1, the lightest grey that passes) against #777777 (4.48:1, the one grey that does not)
// is the differential case the repo's own contrast module keeps (lib/contrast.ts header). A boundary pair is what a test needs:
// a threshold of 4.0, 4.4 or 4.6 all agree with white-on-black and with black-on-black, and only this pair tells them apart.
import { describe, expect, it } from "vitest";
import { passesContrast } from "../court-view";

/** [colour, board, expected, why]: the table the sweep walks (every row is checked and counted). */
const CASES: readonly (readonly [string, string, boolean, string])[] = [
  ["#767676", "#ffffff", true, "4.54:1, the lightest grey on white that clears 4.5"],
  ["#777777", "#ffffff", false, "4.48:1, one grey step short"],
  ["#ffffff", "#000000", true, "21:1, the maximum"],
  ["#000000", "#000000", false, "1:1, the minimum"],
  ["#ffffff", "#ffffff", false, "the same colour as the board"],
  // The pair is symmetric: contrast has no foreground, so a light board and a dark colour answer as the reverse does.
  ["#000000", "#ffffff", true, "21:1 either way round"],
  ["#fff", "#000", true, "3-digit hex"],
  ["FFFFFF", "000000", true, "no '#', upper case"],
  // A real board of the product (football's `--sport-board`) against a team's dark navy: a navy on a near-black board is the
  // case the rule exists for.
  ["#1d3557", "#0b1f16", false, "navy on football's board, 1.39:1"],
  ["#ffbe0b", "#0b1f16", true, "amber on football's board, 10.33:1"],
];

describe("passesContrast", () => {
  it("answers WCAG 2.x's 4.5:1 for every pair of the table (and counts them: a sweep over nothing is no sweep)", () => {
    let checked = 0;
    for (const [colour, board, expected, why] of CASES) {
      expect(passesContrast(colour, board), `${colour} on ${board}: ${why}`).toBe(expected);
      checked++;
    }
    expect(checked).toBe(CASES.length);
    expect(checked).toBeGreaterThanOrEqual(10);
  });

  it("is true for both sides of the 4.5 line only on the correct side: a table with only passes (or only failures) could not tell a constant from the rule", () => {
    const answers = CASES.map(([c, b]) => passesContrast(c, b));
    expect(answers.filter(Boolean).length).toBeGreaterThan(0);
    expect(answers.filter((a) => !a).length).toBeGreaterThan(0);
  });

  it("is false, never a throw, for anything that is not a hex colour: a stored colour is organiser data, and a bad one must not take the screen down", () => {
    const junk = ["", " ", "red", "rgb(0,0,0)", "#12", "#12345", "#1234567", "#gggggg", "#12 456", "undefined", "null", "0xffffff"];
    let checked = 0;
    for (const bad of junk) {
      expect(() => passesContrast(bad, "#000000"), `colour ${JSON.stringify(bad)}`).not.toThrow();
      expect(passesContrast(bad, "#000000"), `colour ${JSON.stringify(bad)}`).toBe(false);
      // The board is ours, but the same total answer holds if it is the bad one: false, no throw.
      expect(() => passesContrast("#ffffff", bad), `board ${JSON.stringify(bad)}`).not.toThrow();
      expect(passesContrast("#ffffff", bad), `board ${JSON.stringify(bad)}`).toBe(false);
      checked++;
    }
    expect(checked).toBe(junk.length);
  });

  it("is false for a value that is not a string at all (a jsonb colour can be a number, an object or null)", () => {
    for (const bad of [null, undefined, 0xffffff, {}, ["#ffffff"], true] as unknown[]) {
      expect(passesContrast(bad as string, "#000000"), String(bad)).toBe(false);
    }
  });
});
