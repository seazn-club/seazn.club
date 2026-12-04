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
import { NAME_MAX_CHARS, bugLabelsOf, drawnName, initialSurname, sideName } from "../names";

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

// OWNER RULING 2026-12-04 (the compact scorebug): "a full name up to 12 chars" on the bug; a longer one falls back to the existing short-code ladder.
// The expected values are the ruling's own bound (12, written here as a literal, not read back from the constant) and the codes the producer already
// resolved (`short`: R49 / R51), which this function must hand back untouched.
describe("bugLabelsOf - the scorebug's one name rule: the whole displayed name up to 12 characters, else the side's code", () => {
  const side = (name: string, short: string, rest: { kind?: "team" | "person" | "pair"; masked?: boolean } = {}) => ({ name, short, ...rest });
  const run = (a: ReturnType<typeof side>, b: ReturnType<typeof side>): [string, string] => bugLabelsOf([a, b]);
  const OTHER = side("Zed", "ZED", { kind: "team" });

  it("the bound is the owner's 12", () => {
    expect(NAME_MAX_CHARS).toBe(12);
  });

  it("a team reads its whole name up to the 12th character and its code from the 13th (the boundary, both sides of it)", () => {
    const rows: [string, string, string][] = [
      ["Riverside FC", "RIV", "RIVERSIDE FC"], // 12
      ["Riverside FC.", "RIV", "RIV"], // 13
      ["Harbour Hawks", "HAR", "HAR"], // 13
      ["Hawks", "HAW", "HAWKS"],
      ["ABCDEFGHIJKL", "ABC", "ABCDEFGHIJKL"], // 12
      ["ABCDEFGHIJKLM", "ABC", "ABC"], // 13
    ];
    for (const [name, short, expected] of rows) expect(run(side(name, short, { kind: "team" }), OTHER)[0], `${name} (${Array.from(name).length} chars)`).toBe(expected);
    expect(rows.length, "anti-vacuity").toBe(6);
  });

  it("a singles side reads R22's initial + surname whole when that is 12 or fewer (the surname the code ladder would read is NOT what is drawn), else its code", () => {
    expect(run(side("Nadira Okonkwo", "OKONKWO", { kind: "person", masked: false }), OTHER)[0], "N. OKONKWO is 10").toBe("N. OKONKWO");
    expect(run(side("Alexandra Kowalczyk-Fitzgerald", "KOWA", { kind: "person", masked: false }), OTHER)[0], "A. KOWALCZYK-FITZGERALD is 23").toBe("KOWA");
    expect(run(side("Ravi Okafor-Smith", "OKAF", { kind: "person", masked: false }), OTHER)[0], "R. OKAFOR-SMITH is 16").toBe("OKAF");
  });

  it("a masked person reads the masked display name whole (R37: never re-initialled), a long one its code", () => {
    expect(run(side("Arun K.", "ARUN", { kind: "person", masked: true }), OTHER)[0]).toBe("ARUN K.");
    expect(run(side("Bartholomew K.", "BART", { kind: "person", masked: true }), OTHER)[0], "14").toBe("BART");
  });

  it("a PAIR is one name counted whole: both partners' initial + surname must fit 12 together, else the partners' initials the ladder gave", () => {
    expect(run(side("Anna N / Bo L", "N/L", { kind: "pair", masked: false }), OTHER)[0], "A. N / B. L is 11").toBe("A. N / B. L");
    expect(run(side("Nadira Okonkwo / Priya Patel", "O/P", { kind: "pair", masked: false }), OTHER)[0], "N. OKONKWO / P. PATEL is 22").toBe("O/P");
    expect(run(side("Anna Ng / Bo Li", "N/L", { kind: "pair", masked: false }), OTHER)[0], "A. NG / B. LI is 13: one over").toBe("N/L");
  });

  it("a side with no kind (the staff gallery, the organiser preview) is a team: its name whole, never initialled on a guess", () => {
    expect(run(side("Nadira Okonkwo", "OKONKWO"), OTHER)[0], "14 as a team").toBe("OKONKWO");
    expect(run(side("Nadira Okon", "OKON"), OTHER)[0], "11 as a team").toBe("NADIRA OKON");
  });

  it("counts characters as drawn: upper-cased (ß is SS), spaces collapsed, an astral letter is one", () => {
    expect(run(side("Strasse  Boys", "STR", { kind: "team" }), OTHER)[0], "STRASSE BOYS is 12 once the double space collapses").toBe("STRASSE BOYS");
    expect(run(side("Straße Boys!", "STR", { kind: "team" }), OTHER)[0], "STRASSE BOYS! is 13 upper-cased (ß -> SS)").toBe("STR");
    expect(run(side("\u{20BB7}".repeat(12), "XX", { kind: "team" }), OTHER)[0], "twelve astral letters are twelve characters").toBe("\u{20BB7}".repeat(12));
    expect(run(side("\u{20BB7}".repeat(13), "XX", { kind: "team" }), OTHER)[0], "thirteen are not").toBe("XX");
  });

  it("a name with no letters reads its code (the em dash of an empty seat), never an empty cell", () => {
    expect(run(side("\u2014", "\u2014", { kind: "team" }), OTHER)[0]).toBe("\u2014");
    expect(run(side("...", "\u2014", { kind: "team" }), OTHER)[0]).toBe("\u2014");
  });

  it("C16: two sides that would read the same (ignoring case) both read their codes", () => {
    expect(run(side("Eagles", "EA1", { kind: "team" }), side("EAGLES", "EA2", { kind: "team" }))).toEqual(["EA1", "EA2"]);
    expect(run(side("Eagles", "EAG", { kind: "team" }), side("Hawks", "HAW", { kind: "team" })), "different names keep their names").toEqual(["EAGLES", "HAWKS"]);
  });

  it("the side's own short is never altered: a side the rule hands back reads exactly what the producer resolved", () => {
    let checked = 0;
    for (const short of ["OKONKWO", "O/P", "\u2014", "ab", "KOWA"]) {
      expect(run(side("Wolverhampton Wanderers", short, { kind: "team" }), OTHER)[0]).toBe(short);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(5);
  });
});
