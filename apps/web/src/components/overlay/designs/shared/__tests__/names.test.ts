// Per-sport overlay T6a (R22, owner 2026-11-29): every player name on the cricket design is initial + surname. The
// expected values are the ruling's own example ("Ravi Okafor" → "R. Okafor") and mock v5 §5's long-name frames
// (`~/seazn-artifacts/2026-11-29_cricket-overlay-mockups_ovc29a11/v5.html`), never the function's own output.
//
// Groups 1-2 G4a (commit 2): the module is shared (`designs/shared`) and takes the consent layer's `masked` DECISION. The expected
// values are the rulings' forms (R22 "R. Okafor"; R37 "Arun K." whole) and `maskDisplayName`'s own output, never the function's.
//
// Sport sweep: names are sport-free (a cricket batter, a football scorer and a tennis singles side all read through the one rule);
// the rows below cover the cricket and the group 1/2 callers, and the pair rows the doubles sports.
import { describe, expect, it } from "vitest";
import { maskDisplayName } from "@/lib/name-display";
import { drawnName, initialSurname, sideName } from "../names";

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
    expect(initialSurname(name, false)).toBe(expected);
  });

  it("an empty or blank name draws no name (the strip then keeps the batter's figures alone)", () => {
    let checked = 0;
    for (const blank of ["", " ", "   \t "]) {
      expect(initialSurname(blank, false), JSON.stringify(blank)).toBe("");
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(3);
  });

  it("the initial is the first CHARACTER, not the first UTF-16 unit (an astral first letter stays whole)", () => {
    // U+1D4D0 MATHEMATICAL BOLD SCRIPT CAPITAL A is two UTF-16 units: a `[0]` cut would draw half a surrogate pair.
    expect(initialSurname("\u{1D4D0}lex Rao", false)).toBe("\u{1D4D0}. Rao");
  });
});

describe("initialSurname — the masked decision (R37) and pairs", () => {
  it("a masked name is drawn whole, never re-initialled: the youth first-initial form stays \"Arun K.\" (Review Focus 4)", () => {
    const masked = maskDisplayName("Arun Kumar", "first_initial");
    expect(masked, "premise: the policy's own output").toBe("Arun K.");
    expect(initialSurname(masked, true)).toBe("Arun K.");
    // The positive pair: the same string, NOT flagged, is a name like any other and reads initial + surname.
    expect(initialSurname(masked, false)).toBe("A. K.");
  });

  it("a one-word masked name is whole (a one-word name masks to itself, so the string alone cannot say it was masked)", () => {
    expect(initialSurname("Okafor", true)).toBe("Okafor");
    expect(initialSurname("  Okafor ", true)).toBe("Okafor");
  });

  it("an unmasked long name keeps its whole surname", () => {
    expect(initialSurname("Alexandra Kowalczyk-Fitzgerald", false)).toBe("A. Kowalczyk-Fitzgerald");
  });

  it("a pair reads each partner initial + surname, partners joined as they arrived (R22 / R37)", () => {
    expect(initialSurname("Nadira Okonkwo / Priya Patel", false)).toBe("N. Okonkwo / P. Patel");
    expect(initialSurname("Nadira Okonkwo & Priya Patel", false)).toBe("N. Okonkwo & P. Patel");
    expect(initialSurname("Nadira Okonkwo/Priya Patel", false), "no spaces around the separator").toBe("N. Okonkwo / P. Patel");
  });

  it("a masked pair is drawn whole, each partner as the policy masked it", () => {
    const masked = maskDisplayName("Nadira Okonkwo / Priya Patel", "first_initial");
    expect(masked, "premise: the policy masks each partner").toBe("Nadira O. / Priya P.");
    expect(initialSurname(masked, true)).toBe("Nadira O. / Priya P.");
  });

  it("an empty or blank side name draws no name, masked or not", () => {
    let checked = 0;
    for (const masked of [true, false]) {
      for (const blank of ["", "   "]) {
        expect(initialSurname(blank, masked), `${JSON.stringify(blank)} masked=${masked}`).toBe("");
        checked++;
      }
    }
    expect(checked).toBe(4);
  });
});

describe("drawnName — cricket's person reader, on the SAME rule (the batter names, masked and not)", () => {
  it("a person with `masked: true` is drawn as it came; any other reads R22; a missing person reads nothing", () => {
    expect(drawnName({ name: "Ravi Okafor" })).toBe("R. Okafor");
    expect(drawnName({ name: "Ravi Okafor", masked: false })).toBe("R. Okafor");
    expect(drawnName({ name: "Kit M.", masked: true })).toBe("Kit M.");
    expect(drawnName({ name: " Kit M. ", masked: true }), "trimmed").toBe("Kit M.");
    expect(drawnName(undefined)).toBe("");
    expect(drawnName({ masked: true })).toBe("");
  });

  it("a person is NOT split like a pair: a '/' inside a single person's name is part of the name (cricket reads a person, never a side)", () => {
    expect(drawnName({ name: "Ravi Okafor/Smith" })).toBe("R. Okafor/Smith");
  });

  it("agrees with initialSurname on every name a person can carry (one rule, not two copies)", () => {
    let checked = 0;
    for (const name of ["Ravi Okafor", "Okafor", "Alexandra Kowalczyk-Fitzgerald", "Kit M.", "", "\u{1D4D0}lex Rao"]) {
      for (const masked of [true, false]) {
        expect(drawnName({ name, masked }), `${JSON.stringify(name)} masked=${masked}`).toBe(initialSurname(name, masked));
        checked++;
      }
    }
    expect(checked).toBe(12);
  });
});

describe("sideName — a team in full, a person or pair by R22/R37", () => {
  it("a team side is its full name, whatever the masked flag", () => {
    expect(sideName({ name: "Harbour Hawks", kind: "team" })).toBe("Harbour Hawks");
    expect(sideName({ name: "Harbour Hawks", kind: "team", masked: true })).toBe("Harbour Hawks");
  });

  it("a side with no kind carries no entrant (the staff gallery, the organiser preview): its name in full, never guessed at", () => {
    expect(sideName({ name: "Harbour Hawks" })).toBe("Harbour Hawks");
    expect(sideName({ name: "Nadira Okonkwo" }), "a person-shaped name without a kind is still not initialled").toBe("Nadira Okonkwo");
  });

  it("a singles side reads initial + surname; a masked one stays whole; a pair reads each partner", () => {
    expect(sideName({ name: "Nadira Okonkwo", kind: "person", masked: false })).toBe("N. Okonkwo");
    expect(sideName({ name: "Arun K.", kind: "person", masked: true })).toBe("Arun K.");
    expect(sideName({ name: "Nadira Okonkwo / Priya Patel", kind: "pair", masked: false })).toBe("N. Okonkwo / P. Patel");
    expect(sideName({ name: "Nadira O. / Priya P.", kind: "pair", masked: true })).toBe("Nadira O. / Priya P.");
    expect(sideName({ name: "Okafor", kind: "person" }), "masked absent reads as unmasked").toBe("Okafor");
  });
});
