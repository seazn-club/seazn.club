// Per-sport overlay groups 1-2 G2b (R49, R51, C15, C16): the ONE side-label function — the overlay's box and bug, the match
// centre's chips and the hub's `Side.short` all read `disambiguatedShorts`.
//
// Expected values come from the RULINGS' forms, never from the function (TEST-STRATEGY 3):
//   R49  a masked person's code is read from the FIRST name ("Arun K." -> ARU, never the masked last word K); a pair's
//        code is its partners' initials ("Nadira Okonkwo / Priya Patel" -> O/P, never the second surname PAT).
//   C15  a pair widens through its partners together (O/P, OK/PA, OKO/PAT); a masked person's ladder is ARU, ARUN, ARK.
//   R51  the label is the NAME when it is at most BOX_NAME_MAX_CHARS code points (a team's name; an unmasked person's
//        surname; a masked person's "ARUN K."), else the code. A pair always reads its code.
//   C16  two equal labels (or a label equal to the other side's code) fall back to the codes, which never tie.
// Every length is built from the shared constant; no test types an 8. Each row is counted, and 0 checked is a failure.
import { afterAll, describe, expect, it } from "vitest";
import { BADGE_MAX_CHARS, BOX_NAME_MAX_CHARS, disambiguatedCodes, disambiguatedShorts, type ShortSide } from "@/lib/public-site";

const seated = { seated: true, masked: false, pair: false } as const;
const team = (name: string): ShortSide => ({ name, isPerson: false, ...seated });
const person = (name: string): ShortSide => ({ name, isPerson: true, ...seated });
const maskedPerson = (name: string): ShortSide => ({ name, isPerson: true, ...seated, masked: true });
const pairOf = (name: string, masked = false): ShortSide => ({ name, isPerson: true, ...seated, pair: true, masked });
const placeholder = (name: string): ShortSide => ({ name, isPerson: false, seated: false, masked: false, pair: false });

const hasUnpairedSurrogate = (s: string) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

let checked = 0;
/** "never equal for two seated sides", over the RETURNED strings, counted. */
function distinct(label: string, result: [string, string]): [string, string] {
  expect(result[0].toUpperCase(), `${label}: never equal`).not.toBe(result[1].toUpperCase());
  checked++;
  return result;
}
afterAll(() => {
  expect(checked, "anti-vacuity: every row counted").toBeGreaterThan(0);
});

describe("R49 codes — the layer under the label (`disambiguatedCodes`)", () => {
  it("the EMPTY case first: two placeholder seats and a letterless name read '?' / the team rule, as before", () => {
    expect(disambiguatedCodes(placeholder("—"), placeholder("—"))).toEqual(["?", "?"]);
    expect(disambiguatedCodes(team("?"), team("?"))).toEqual(["?", "?"]);
    // A letterless PERSON and a letterless masked person and a letterless pair: no code to widen.
    expect(disambiguatedCodes(person("?"), person("—"))).toEqual(["?", "?"]);
    expect(disambiguatedCodes(maskedPerson("?"), maskedPerson("🙂"))).toEqual(["?", "?"]);
    expect(disambiguatedCodes(pairOf("?"), pairOf(" / "))).toEqual(["?", "?"]);
    checked += 5;
  });

  it("a masked person reads the FIRST name — 'Arun K.' -> ARU, 'Alexandra K.' -> ALE, never K (groups plan P13)", () => {
    expect(disambiguatedCodes(maskedPerson("Arun K."), maskedPerson("Bela R."))).toEqual(["ARU", "BEL"]);
    expect(disambiguatedCodes(maskedPerson("Alexandra K."), maskedPerson("Bela R."))).toEqual(["ALE", "BEL"]);
    // The UNMASKED ladder is unchanged for a person who is not masked: the surname.
    expect(disambiguatedCodes(person("Arun Kumar"), person("Bela Rao"))).toEqual(["KUM", "RAO"]);
    // The decision, never the string's shape: "Arun K." stored in a FULL division is not masked and reads the old ladder.
    expect(disambiguatedCodes(person("Arun K."), person("Bela Rao"))[0]).toBe("K");
    checked += 4;
  });

  it("a masked person's ladder widens ARU -> ARUN -> ARK before the tie-break (C15)", () => {
    // Alexandra K. v Alexandra M.: ALE/ALE, ALEX/ALEX, then the first two letters + the surname initial.
    expect(distinct("ALK/ALM", disambiguatedCodes(maskedPerson("Alexandra K."), maskedPerson("Alexandra M.")))).toEqual(["ALK", "ALM"]);
    // Arun K. v Aruna K.: ARU/ARU, ARUN/ARUN and ARK/ARK all tie (the ladder is clamped at BADGE_MAX_CHARS), so the
    // positional tie-break keeps them apart, honestly: ARU1 / ARU2.
    expect(distinct("ARU1/ARU2", disambiguatedCodes(maskedPerson("Arun K."), maskedPerson("Aruna K.")))).toEqual(["ARU1", "ARU2"]);
    // The widest masked code is still within the person ladder's own bound.
    for (const code of ["ALK", "ARU1"]) expect(Array.from(code).length).toBeLessThanOrEqual(BADGE_MAX_CHARS);
    checked += 2;
  });

  it("a pair reads its partners' initials — O/P, never the second partner's surname PAT (R49)", () => {
    expect(disambiguatedCodes(pairOf("Nadira Okonkwo / Priya Patel"), pairOf("Bela Rao / Dev Shah"))).toEqual(["O/P", "R/S"]);
    expect(disambiguatedCodes(pairOf("Nadira Okonkwo & Priya Patel"), pairOf("Bela Rao & Dev Shah"))).toEqual(["O/P", "R/S"]);
    // The masked pair: "Nadira O. / Priya P." — the partners' last words are one-letter initials, and it still reads O/P.
    expect(disambiguatedCodes(pairOf("Nadira O. / Priya P.", true), pairOf("Bela R. / Dev S.", true))).toEqual(["O/P", "R/S"]);
    checked += 3;
  });

  it("a pair widens through its partners TOGETHER: O/P, OK/PA, OKO/PAT, then the positional tie-break (C15)", () => {
    expect(distinct("rung 2", disambiguatedCodes(pairOf("Nadira Okonkwo / Priya Patel"), pairOf("Olu Okoye / Pat Pearce")))).toEqual(["OK/PA", "OK/PE"]);
    expect(distinct("rung 3", disambiguatedCodes(pairOf("Nadira Okonkwo / Priya Patel"), pairOf("Olu Okafor / Pat Paterson")))).toEqual(["OKO/PAT", "OKA/PAT"]);
    expect(distinct("tie-break", disambiguatedCodes(pairOf("Nadira Okonkwo / Priya Patel"), pairOf("Nadira Okonkwo / Priya Patel")))).toEqual(["O/P1", "O/P2"]);
    // Two masked pairs that read O/P on every rung (a mask keeps one letter of each surname) take the tie-break.
    expect(distinct("masked tie-break", disambiguatedCodes(pairOf("Nadira O. / Priya P.", true), pairOf("Olu O. / Pat P.", true)))).toEqual(["O/P1", "O/P2"]);
    // Every rung is at most BOX_NAME_MAX_CHARS, and the code point count is honest for an astral surname.
    for (const code of ["OKO/PAT", "O/P1"]) expect(Array.from(code).length).toBeLessThanOrEqual(BOX_NAME_MAX_CHARS);
    const [astral] = disambiguatedCodes(pairOf("Aiko 𠮷田 / Priya Patel"), pairOf("Bela Rao / Dev Shah"));
    expect(astral, "an astral surname's initial is one code point, never half of one").toBe("𠮷/P");
    expect(hasUnpairedSurrogate(astral)).toBe(false);
    checked += 3;
  });

  it("a pair whose name does not split into two partners reads as the person it then is (a guard, not a comment)", () => {
    expect(disambiguatedCodes(pairOf("Okonkwo Patel"), pairOf("Rao Shah"))).toEqual(["PAT", "SHA"]);
    expect(disambiguatedCodes(pairOf("Priya Patel / —"), pairOf("Rao Shah"))).toEqual(["PAT", "SHA"]);
    checked += 2;
  });

  it("an unmasked individual and a team read exactly what they read before (BADGE_MAX_CHARS stays the ladder's bound)", () => {
    expect(BADGE_MAX_CHARS, "premise: the ladder's bound is untouched (public-site.test.ts's Ann/Anna case reds at 3, 5, 6)").toBe(4);
    expect(disambiguatedCodes(person("John Andersen"), person("John Anderson"))).toEqual(["AND1", "AND2"]);
    expect(disambiguatedCodes(team("Harlow"), team("Harrow"))).toEqual(["HARL", "HARR"]);
    checked += 2;
  });
});

describe("R51 labels — the name itself when it is at most BOX_NAME_MAX_CHARS code points, else the code (`disambiguatedShorts`)", () => {
  const whole = (n: number, ch = "A") => ch.repeat(n);

  it("the EMPTY case first: placeholder seats and letterless names never take a label — they read as before", () => {
    expect(disambiguatedShorts(placeholder("—"), placeholder("—"))).toEqual(["?", "?"]);
    expect(disambiguatedShorts(team("?"), team("?"))).toEqual(["?", "?"]);
    expect(disambiguatedShorts(team("—"), team("Hawks"))).toEqual(["?", "HAWKS"]);
    expect(disambiguatedShorts(person("?"), maskedPerson("🙂"))).toEqual(["?", "?"]);
    // A placeholder that WOULD fit as a label ("Winner A" is exactly BOX_NAME_MAX_CHARS) reads its code: it is not a seat.
    const sentence = "Winner A";
    expect(Array.from(sentence).length, "premise: the placeholder would fit").toBeLessThanOrEqual(BOX_NAME_MAX_CHARS);
    expect(disambiguatedShorts(placeholder(sentence), team("Hawks"))).toEqual(["WIN", "HAWKS"]);
    checked += 5;
  });

  it("a team shows its name when it fits and its code when it does not — the boundary is BOX_NAME_MAX_CHARS, inclusive", () => {
    expect(disambiguatedShorts(team("Hawks"), team("Ridge Runners FC"))).toEqual(["HAWKS", "RID"]);
    expect(disambiguatedShorts(team("Hawthorn Athletic Wanderers"), team("Zed"))).toEqual(["HAW", "ZED"]);
    expect(disambiguatedShorts(team(whole(BOX_NAME_MAX_CHARS)), team("Zed")), "exactly at the bound: whole").toEqual([whole(BOX_NAME_MAX_CHARS), "ZED"]);
    expect(disambiguatedShorts(team(whole(BOX_NAME_MAX_CHARS + 1)), team("Zed")), "one past: the code").toEqual(["AAA", "ZED"]);
    // Spaces and dots count, and the label is the name as drawn (upper-cased, whitespace collapsed).
    expect(disambiguatedShorts(team("  FC  Hawks "), team("Zed"))).toEqual(["FC HAWKS", "ZED"]);
    checked += 5;
  });

  it("the label is counted as it is DRAWN — upper-cased, in code points (ß -> SS; an astral glyph is one)", () => {
    // "Strasse" is 7; "Straße" upper-cases to STRASSE (7): both fit. "Großdorf" is 8 as typed and GROSSDORF (9) as drawn.
    expect(disambiguatedShorts(team("Straße"), team("Zed"))).toEqual(["STRASSE", "ZED"]);
    expect(disambiguatedShorts(team("Großdorf"), team("Zed"))).toEqual(["GRO", "ZED"]);
    // 8 astral glyphs are 16 UTF-16 units and still fit; 9 do not, and the code never splits a glyph.
    const eight = "𠮷".repeat(BOX_NAME_MAX_CHARS);
    expect(disambiguatedShorts(person(`Aiko ${eight}`), person("Bela Rao"))).toEqual([eight, "RAO"]);
    const nine = "𠮷".repeat(BOX_NAME_MAX_CHARS + 1);
    const [code] = disambiguatedShorts(person(`Aiko ${nine}`), person("Bela Rao"));
    expect(hasUnpairedSurrogate(code), `the code of a ${nine.length}-unit surname is whole glyphs`).toBe(false);
    expect(Array.from(code).length).toBeLessThanOrEqual(BADGE_MAX_CHARS);
    checked += 4;
  });

  it("an unmasked individual shows the SURNAME ('Nadira Okonkwo' -> OKONKWO), its code when the surname is too long ('...Kowalczyk-Fitzgerald' -> KOW)", () => {
    expect(disambiguatedShorts(person("Nadira Okonkwo"), person("Bela Rao"))).toEqual(["OKONKWO", "RAO"]);
    expect(disambiguatedShorts(person("Alexandra Kowalczyk-Fitzgerald"), person("Bela Rao"))).toEqual(["KOW", "RAO"]);
    expect(disambiguatedShorts(person("Cher"), person("Bela Rao")), "a one-word name is its own surname").toEqual(["CHER", "RAO"]);
    // The decision, never the string: "Arun K." in a FULL division is not masked, so its surname is the last word "K.".
    expect(disambiguatedShorts(person("Arun K."), person("Bela Rao"))).toEqual(["K.", "RAO"]);
    checked += 4;
  });

  it("the surname is the last word that HAS LETTERS — an emoji token is never the label (R51 review M3)", () => {
    const emoji = "😀".repeat(BOX_NAME_MAX_CHARS);
    // A trailing emoji is skipped; the label is the last LETTERED word.
    expect(disambiguatedShorts(person("John 😀"), person("Bela Rao"))).toEqual(["JOHN", "RAO"]);
    // A run of BOX_NAME_MAX_CHARS emoji after a one-letter name must not air as eight emoji (it fits the bound, so only the
    // letters guard keeps it off the screen).
    expect(Array.from(emoji).length, "premise: the emoji run alone would fit the label bound").toBeLessThanOrEqual(BOX_NAME_MAX_CHARS);
    expect(disambiguatedShorts(person(`A ${emoji}`), person("Bela Rao"))).toEqual(["A", "RAO"]);
    // A word that carries letters AND an emoji is a lettered word, kept as typed (upper-cased).
    expect(disambiguatedShorts(person("Kim Lee😀"), person("Bela Rao"))).toEqual(["LEE😀", "RAO"]);
    // The rule is the unmasked individual's: a team's or a masked person's label is the whole name, as drawn.
    expect(disambiguatedShorts(team("Hawks 😀"), team("Zed"))).toEqual(["HAWKS 😀", "ZED"]);
    for (const label of ["JOHN", "A", "LEE😀"]) expect(/\p{L}/u.test(label), `${label} carries a letter`).toBe(true);
    checked += 6;
  });

  it("a masked person's code is clamped by CODE POINT: an astral first name never splits a glyph (R51 review M4)", () => {
    const first = "𠮷".repeat(BADGE_MAX_CHARS + 1);
    const [a, b] = disambiguatedCodes(maskedPerson(`${first} K.`), maskedPerson("Bela R."));
    expect(a, "three glyphs, whole").toBe("𠮷".repeat(3));
    expect(b).toBe("BEL");
    for (const code of [a, b]) {
      expect(hasUnpairedSurrogate(code), `${code} carries no lone surrogate`).toBe(false);
      expect(Array.from(code).length).toBeLessThanOrEqual(BADGE_MAX_CHARS);
    }
    // And through the widening: two astral first names that share their first three glyphs reach the fourth.
    const [c, d] = disambiguatedCodes(maskedPerson(`${"𠮷".repeat(3)}𠮟 K.`), maskedPerson(`${"𠮷".repeat(3)}𠮹 K.`));
    expect(distinct("astral widen", [c, d])).toEqual([`${"𠮷".repeat(3)}𠮟`, `${"𠮷".repeat(3)}𠮹`]);
    for (const code of [c, d]) expect(hasUnpairedSurrogate(code)).toBe(false);
    checked += 3;
  });

  it("a MASKED individual shows the masked name whole ('ARUN K.'), and the code from the FIRST name when it is longer ('Alexandra K.' -> ALE, never K)", () => {
    expect(disambiguatedShorts(maskedPerson("Arun K."), person("Bela Rao"))).toEqual(["ARUN K.", "RAO"]);
    expect(disambiguatedShorts(maskedPerson("Alexandra K."), person("Bela Rao"))).toEqual(["ALE", "RAO"]);
    // Both ends of the bound: seven code points fit, nine do not.
    expect(Array.from("ARUN K.").length, "premise: 'ARUN K.' fits").toBeLessThanOrEqual(BOX_NAME_MAX_CHARS);
    expect(Array.from("ALEXANDRA K.").length, "premise: 'ALEXANDRA K.' does not").toBeGreaterThan(BOX_NAME_MAX_CHARS);
    checked += 4;
  });

  it("a PAIR never takes a label: 'Nadira Okonkwo / Priya Patel' -> O/P (never PAT), and so does the masked pair", () => {
    expect(disambiguatedShorts(pairOf("Nadira Okonkwo / Priya Patel"), team("Hawks"))).toEqual(["O/P", "HAWKS"]);
    expect(disambiguatedShorts(pairOf("Nadira O. / Priya P.", true), team("Hawks"))).toEqual(["O/P", "HAWKS"]);
    // Even a pair whose whole name would fit reads its initials.
    const short = "Al / Bo";
    expect(Array.from(short).length, "premise: the pair's name would fit").toBeLessThanOrEqual(BOX_NAME_MAX_CHARS);
    expect(disambiguatedShorts(pairOf(short), team("Hawks"))).toEqual(["A/B", "HAWKS"]);
    checked += 3;
  });

  it("two equal LABELS fall back to the codes, which differ (C16): 'John Smith' v 'Jane Smith', 'Hawks' v 'Hawks'", () => {
    expect(distinct("Smith/Smith", disambiguatedShorts(person("John Smith"), person("Jane Smith")))).toEqual(["JOSM", "JASM"]);
    expect(distinct("Hawks/Hawks", disambiguatedShorts(team("Hawks"), team("Hawks")))).toEqual(["HAW1", "HAW2"]);
    expect(distinct("case", disambiguatedShorts(team("Hawks"), team("HAWKS")))).toEqual(["HAW1", "HAW2"]);
    // A masked pair of surnames that read alike: the labels differ, so each side keeps its own.
    expect(distinct("Arun K./Arun M.", disambiguatedShorts(maskedPerson("Arun K."), maskedPerson("Arun M.")))).toEqual(["ARUN K.", "ARUN M."]);
    expect(distinct("Alexandra K./M.", disambiguatedShorts(maskedPerson("Alexandra K."), maskedPerson("Alexandra M.")))).toEqual(["ALK", "ALM"]);
    expect(distinct("pairs", disambiguatedShorts(pairOf("Nadira Okonkwo / Priya Patel"), pairOf("Olu Okoye / Pat Pearce")))).toEqual(["OK/PA", "OK/PE"]);
  });

  it("a LABEL equal to the OTHER side's code falls back to the codes too (C16, review-3 M3) — judged over the final pair", () => {
    // A team called "O/P" (label O/P) against the pair whose code is O/P. The codes are OP (the team rule) and O/P.
    const [home, away] = distinct("O/P label v O/P code", disambiguatedShorts(team("O/P"), pairOf("Nadira Okonkwo / Priya Patel")));
    expect([home, away]).toEqual(["OP", "O/P"]);
    // The plan's example: a team "Haw" against a long team whose first code rung is HAW — never two HAWs.
    expect(distinct("Haw v Hawthorn", disambiguatedShorts(team("Haw"), team("Hawthorn Athletic Wanderers")))).toEqual(["HAW", "HAWT"]);
  });

  it("what R51 FLIPPED against the code ladders (re-derived from the ruling, listed in the commit): a name that fits is its own label", () => {
    expect(disambiguatedShorts(team("Harlow"), team("Harrow")), "was HARL / HARR").toEqual(["HARLOW", "HARROW"]);
    expect(disambiguatedShorts(team("Harlow"), team("Harlow Town")), "was HARL / HTO").toEqual(["HARLOW", "HTO"]);
    expect(disambiguatedShorts(person("John Andersen"), person("John Anderson")), "was AND1 / AND2").toEqual(["ANDERSEN", "ANDERSON"]);
    expect(disambiguatedShorts(team("Ab C"), team("Abc Def")), "was ABC / ABCD").toEqual(["AB C", "ABC DEF"]);
    expect(disambiguatedShorts(team("Harlow"), team("—")), "was HAR / ?").toEqual(["HARLOW", "?"]);
    // And what did not: long names still read their codes, widening exactly as before.
    expect(disambiguatedShorts(team("Harlow Borough"), team("Harrow Borough"))).toEqual(["HARL", "HARR"]);
    expect(disambiguatedShorts(team("Real Madrid"), team("Real Mallorca"))).toEqual(["MADR", "MALL"]);
    checked += 7;
  });

  it("every pair below is never equal — swept over teams, persons, masked persons and pairs, counted", () => {
    const sides: [string, ShortSide][] = [
      ["team", team("Hawks")], ["team (long)", team("Hawthorn Athletic Wanderers")], ["team (boundary)", team(whole(BOX_NAME_MAX_CHARS))],
      ["person", person("Nadira Okonkwo")], ["person (long)", person("Alexandra Kowalczyk-Fitzgerald")], ["person (smith)", person("John Smith")],
      ["masked", maskedPerson("Arun K.")], ["masked (long)", maskedPerson("Alexandra K.")],
      ["pair", pairOf("Nadira Okonkwo / Priya Patel")], ["masked pair", pairOf("Nadira O. / Priya P.", true)],
    ];
    let n = 0;
    for (const [la, a] of sides) {
      for (const [lb, b] of sides) {
        const [home, away] = disambiguatedShorts(a, b);
        // The same entrant against itself ties the CODES by construction and takes the tie-break; two different shapes never tie.
        expect(home.toUpperCase(), `${la} v ${lb}`).not.toBe(away.toUpperCase());
        for (const x of [home, away]) expect(Array.from(x).length, `${la} v ${lb}: ${x}`).toBeLessThanOrEqual(BOX_NAME_MAX_CHARS);
        n++;
      }
    }
    expect(n, "anti-vacuity: every ordered pair of shapes").toBe(sides.length * sides.length);
    checked += n;
  });
});
