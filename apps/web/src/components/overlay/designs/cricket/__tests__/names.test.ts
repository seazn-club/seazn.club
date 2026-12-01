// Per-sport overlay T6a (R22, owner 2026-11-29): every player name on the cricket design is initial + surname. The
// expected values are the ruling's own example ("Ravi Okafor" → "R. Okafor") and mock v5 §5's long-name frames
// (`~/seazn-artifacts/2026-11-29_cricket-overlay-mockups_ovc29a11/v5.html`), never the function's own output.
//
// Single sport: the cricket design is the only one that initials a name (R22 is its row).
import { describe, expect, it } from "vitest";
import { initialSurname } from "../names";

describe("initialSurname — R22's initial + surname", () => {
  const CASES: readonly (readonly [string, string, string])[] = [
    ["the ruling's own example", "Ravi Okafor", "R. Okafor"],
    ["mock v5 §5: a hyphenated surname stays whole", "Alexandra Kowalczyk-Fitzgerald", "A. Kowalczyk-Fitzgerald"],
    ["mock v5 §5: every token after the first is the surname", "Muhammad Abdurrahman Siddiqui", "M. Abdurrahman Siddiqui"],
    ["one word is drawn unchanged", "Okafor", "Okafor"],
    ["extra spaces collapse", "  Ravi    Okafor  ", "R. Okafor"],
    ["a name already in the ruling's form is unchanged", "R. Okafor", "R. Okafor"],
  ];

  it.each(CASES)("%s: %j → %j", (_why, name, expected) => {
    expect(initialSurname(name)).toBe(expected);
  });

  it("an empty or blank name draws no name (the strip then keeps the batter's figures alone)", () => {
    let checked = 0;
    for (const blank of ["", " ", "   \t "]) {
      expect(initialSurname(blank), JSON.stringify(blank)).toBe("");
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(3);
  });

  it("the initial is the first CHARACTER, not the first UTF-16 unit (an astral first letter stays whole)", () => {
    // U+1D4D0 MATHEMATICAL BOLD SCRIPT CAPITAL A is two UTF-16 units: a `[0]` cut would draw half a surrogate pair.
    expect(initialSurname("\u{1D4D0}lex Rao")).toBe("\u{1D4D0}. Rao");
  });
});
