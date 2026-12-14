// P1 G3 (#79): the desk's green line after a Generate that made something says what is READY, counting matches the way the
// run sheet counts them (`countsAsMatch`: a bye is no match), never "Generated N fixture(s)". A Swiss with a seated round
// names that round; everything else says how many matches the stage holds. Driven through the REAL dictionaries and the
// REAL plural runtime; every expected sentence is typed here from the copy decision, never read from the dictionary.
import { describe, expect, it } from "vitest";
import { generateNoticeText, type GenerateNoticeWire } from "../generate-notice";
import { plural as pluralRuntime, t as tRuntime } from "@/lib/i18n-runtime";
import type { Dict, Locale } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";

const DICTS: Record<Locale, Dict> = { en: en as Dict, es: es as Dict, fr: fr as Dict, nl: nl as Dict };
const LOCALES = Object.keys(DICTS) as Locale[];

function say(locale: Locale, out: GenerateNoticeWire, kind?: string): string {
  const dict = DICTS[locale];
  return generateNoticeText(
    out,
    ((key: string, vars?: Record<string, string | number>) => tRuntime(dict, key, vars)) as never,
    ((key: string, count: number, vars?: Record<string, string | number>) => pluralRuntime(dict, key, count, locale, vars)) as never,
    locale,
    kind,
  );
}

type Line = NonNullable<GenerateNoticeWire["fixtures"]>[number];
const line = (round_no: number, ext_key: string, over: Partial<Line>): Line => ({
  round_no,
  ext_key,
  status: "scheduled",
  outcome: null,
  home_entrant_id: null,
  away_entrant_id: null,
  home_slot_label: null,
  away_slot_label: null,
  ...over,
});
/** A paired board: two names on it. */
const board = (round: number, i: number): Line =>
  line(round, `sw-r${round}-b${i}`, { home_entrant_id: `h${round}${i}`, away_entrant_id: `a${round}${i}` });
/** A paired Swiss bye: stored forfeited with its award, one seat. */
const bye = (round: number): Line =>
  line(round, `sw-r${round}-bye`, { home_entrant_id: `bye${round}`, status: "forfeited", outcome: { kind: "award" } });
/** A round nobody has paired yet: an empty board shell, and the empty bye shell. */
const shells = (round: number, boards: number): Line[] => [
  ...Array.from({ length: boards }, (_, i) => line(round, `sw-r${round}-b${i + 1}`, {})),
  line(round, `sw-r${round}-bye`, {}),
];
const answer = (fixtures: Line[]): GenerateNoticeWire => ({ created: fixtures.length, existing: 0, fixtures });

const ROUND_READY: Record<Locale, [string, string]> = {
  en: ["Round 1 is ready: 1 match.", "Round 1 is ready: 2 matches."],
  es: ["La ronda 1 está lista: 1 partido.", "La ronda 1 está lista: 2 partidos."],
  fr: ["Le tour 1 est prêt : 1 match.", "Le tour 1 est prêt : 2 matchs."],
  nl: ["Ronde 1 staat klaar: 1 wedstrijd.", "Ronde 1 staat klaar: 2 wedstrijden."],
};
const READY: Record<Locale, [string, string]> = {
  en: ["1 match is ready.", "2 matches are ready."],
  es: ["1 partido está listo.", "2 partidos están listos."],
  fr: ["1 match est prêt.", "2 matchs sont prêts."],
  nl: ["1 wedstrijd staat klaar.", "2 wedstrijden staan klaar."],
};

describe("the Generate notice names what is ready (#79)", () => {
  it("counts boards, not byes, for a Swiss round (n = 1 and 2, four locales)", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      for (const n of [1, 2] as const) {
        // Round 1 paired: n boards and a bye. Round 2 still shells.
        const fixtures = [...Array.from({ length: n }, (_, i) => board(1, i + 1)), bye(1), ...shells(2, n)];
        expect(say(locale, answer(fixtures), "swiss"), `${locale} n=${n}`).toBe(ROUND_READY[locale][n - 1]);
        checked++;
      }
    }
    expect(checked, "anti-vacuity").toBe(8);
  });

  it("names the LATEST seated round, not the first", () => {
    const fixtures = [board(1, 1), board(1, 2), bye(1), board(2, 1), board(2, 2), bye(2), ...shells(3, 2)];

    expect(say("en", answer(fixtures), "swiss")).toBe("Round 2 is ready: 2 matches.");
  });

  it("off Swiss, counts the matches of the whole answer and not the byes (n = 1 and 2, four locales)", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      for (const n of [1, 2] as const) {
        const fixtures = [...Array.from({ length: n }, (_, i) => board(1, i + 1)), bye(1)];
        expect(say(locale, answer(fixtures), "knockout"), `${locale} n=${n}`).toBe(READY[locale][n - 1]);
        checked++;
      }
    }
    expect(checked, "anti-vacuity").toBe(8);
  });

  it("a Swiss with no seated round says how many matches it holds: shells are matches, the empty bye shell is not", () => {
    expect(say("en", answer([...shells(1, 2), ...shells(2, 2)]), "swiss")).toBe("4 matches are ready.");
  });

  it("a Generate that created nothing still says it is up to date, whatever it holds (the empty case)", () => {
    const fixtures = [board(1, 1), ...shells(2, 1)];

    expect(say("en", { created: 0, existing: 2, fixtures }, "swiss")).toBe("Nothing new to generate — fixtures are up to date.");
  });
});
