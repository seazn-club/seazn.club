// A public profile as a visitor reads it (spec 2026-12-22 player home and public profile, Part 3), drawn whole from what
// usecases/player-profile.ts answers. Which matches, names and photo that is belongs to its own tests.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import enPub from "@/dictionaries/en/public.json";
import esPub from "@/dictionaries/es/public.json";
import frPub from "@/dictionaries/fr/public.json";
import nlPub from "@/dictionaries/nl/public.json";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { plural } from "@/lib/i18n-runtime";
import type { PublicPlayerProfile } from "@/server/usecases/player-profile";
import { PlayerProfileView } from "../profile-page";

const DICTS = { en: [enUi, enPub], es: [esUi, esPub], fr: [frUi, frPub], nl: [nlUi, nlPub] } as unknown as Record<Locale, [Dict, Dict]>;
type Sport = PublicPlayerProfile["sports"][number];
type Result = PublicPlayerProfile["results"][number];

const sport = (key: string, matches: number, headline: Sport["headline"] = { kind: "matches", value: matches }): Sport => ({ key, label: `Sport ${key}`, matches, headline });
const result = (over: Partial<Result> = {}): Result => ({
  sport_key: "a", competition: "Summer Cup", side: { kind: "alone" }, opponent: "Bea Baseline", result: "won", score: "2–0", tag: null,
  played_at: "2026-06-05T18:00:00.000Z", tz: "UTC", ...over,
});
const profile = (over: Partial<PublicPlayerProfile> = {}): PublicPlayerProfile => ({
  name: "Ada Player", photo: null, matches: 22, clubs: 3, sports: [sport("a", 22)], results: [result()], ...over,
});
const render = (p: PublicPlayerProfile, locale: Locale = "en") =>
  renderToStaticMarkup(<PlayerProfileView profile={p} ui={DICTS[locale][0]} pub={DICTS[locale][1]} locale={locale} />);
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replace(/\s+/g, " ").trim();
/** The element with this test id, up to its own closing tag (none of these holds another of its kind). */
const part = (html: string, testId: string) => new RegExp(`<(\\w+)[^>]*data-testid="${testId}"[\\s\\S]*?</\\1>`).exec(html)?.[0] ?? null;

describe("the card", () => {
  it("is the player's name, and what they have played", () => {
    const html = render(profile());
    expect(html).toContain(">Ada Player</h1>");
    expect(words(html)).toContain("22 matches, 3 clubs");
    expect(words(render(profile({ matches: 1, clubs: 1 })))).toContain("1 match, 1 club");
  });

  it("has the photo, or the initials", () => {
    expect(render(profile())).toContain(">AP</span>");
    const withPhoto = render(profile({ photo: "https://img.test/a.webp" }));
    expect(withPhoto).toContain('src="https://img.test/a.webp"');
    expect(withPhoto).not.toContain(">AP</span>");
  });

  it("leads with four sports, most played first, and folds the rest into one line, however many there are", () => {
    const keys = [..."abcdefghijk"];
    let seen = 0;
    for (const [n, folded] of [[1, 0], [3, 0], [4, 0], [5, 1], [11, 7]] as const) {
      const html = render(profile({ sports: keys.slice(0, n).map((k, i) => sport(k, 30 - i)), results: [] }));
      const named = (within: string | null) => [...(within ?? "").matchAll(/Sport (\w)/g)].map((m) => m[1]);
      expect(named(part(html, "player-profile-sports")), `${n} sports`).toEqual(keys.slice(0, Math.min(n, 4)));
      const more = part(html, "player-profile-more");
      expect(named(more), `${n} sports, folded`).toEqual(keys.slice(4, n));
      if (folded > 0) {
        expect(more).not.toMatch(/<details[^>]*\sopen/);
        expect(words(/<summary[\s\S]*<\/summary>/.exec(more!)![0])).toBe(`${folded} more ${folded === 1 ? "sport" : "sports"} Show fewer`);
      }
      seen += n;
    }
    expect(seen).toBe(24);
  });

  it("gives each sport one number and says what it counts", () => {
    const cases: [Sport["headline"], string][] = [
      [{ kind: "results", won: 8, drawn: null, lost: 4 }, "8–4 Won and lost"],
      [{ kind: "results", won: 5, drawn: 6, lost: 1 }, "5–6–1 Won, drawn and lost"],
      [{ kind: "results", won: 3, drawn: null, lost: null }, "3 Won"],
      [{ kind: "games", won: 5, lost: 9 }, "5–9 Games won and lost"],
      [{ kind: "sets", won: 6, lost: 0 }, "6–0 Sets won and lost"],
      [{ kind: "stat", label: "Runs", value: 1240 }, "1,240 Runs"],
      [{ kind: "matches", value: 12 }, "12 Matches played"],
    ];
    for (const [headline, says] of cases) {
      expect(words(part(render(profile({ sports: [sport("a", 9, headline)] })), "player-profile-sports")!)).toBe(`Sport a ${says}`);
    }
    expect(cases).toHaveLength(7);
  });
});

describe("the recent results", () => {
  const rows = (results: Result[]) => [...part(render(profile({ results })), "player-profile-results")!.matchAll(/<li[\s\S]*?<\/li>/g)].map((m) => words(m[0]));

  it("say who the match was against, where, how it ended and when, the player's side first", () => {
    expect(rows([result(), result({ result: "lost", score: "0–2", opponent: "Cal" }), result({ result: "drawn", score: "1–1" })])).toEqual([
      "W vs Bea Baseline Sport a, Summer Cup 2–0 5 Jun 2026",
      "L vs Cal Sport a, Summer Cup 0–2 5 Jun 2026",
      "D vs Bea Baseline Sport a, Summer Cup 1–1 5 Jun 2026",
    ]);
  });

  it("add the partner in doubles and the team in a team sport", () => {
    expect(rows([result({ side: { kind: "pair", partner: "Mo Partner" } }), result({ side: { kind: "team", name: "Hawks" }, opponent: "Owls" })])).toEqual([
      "W vs Bea Baseline With Mo Partner Sport a, Summer Cup 2–0 5 Jun 2026",
      "W vs Owls For Hawks Sport a, Summer Cup 2–0 5 Jun 2026",
    ]);
  });

  it("call somebody whose name is withheld just that", () => {
    expect(rows([result({ opponent: null, side: { kind: "pair", partner: null } })])).toEqual([
      "W vs Opponent With Partner Sport a, Summer Cup 2–0 5 Jun 2026",
    ]);
  });

  it("are read without what a match did not have: a date, a score, a winner", () => {
    expect(rows([result({ played_at: null, score: null, result: null, tag: { word: "w/o", full: "Walkover" } })])).toEqual(["vs Bea Baseline Sport a, Summer Cup w/o"]);
  });
});

it("with nothing that counts yet, it is the name and says so", () => {
  const html = render(profile({ matches: 0, clubs: 0, sports: [], results: [] }));
  expect(words(html)).toBe("AP Ada Player No results yet Results recorded by clubs on Seazn Sports");
});

it("reads whole in each language", () => {
  let read = 0;
  const seen = new Set<string>();
  for (const locale of ["en", "es", "fr", "nl"] as const) {
    const html = render(profile({ sports: [..."abcdef"].map((k) => sport(k, 5)), results: [result({ opponent: null, side: { kind: "pair", partner: null } })] }), locale);
    expect(words(html), locale).not.toMatch(/\{\w+\}|[a-z]\.[a-z]/i);
    expect(words(html), locale).toContain(plural(DICTS[locale][0], "playerProfile.moreSports", 2, locale));
    seen.add(words(html));
    read++;
  }
  expect([read, seen.size]).toEqual([4, 4]);
});
