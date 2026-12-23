// The player home's Stats tab (spec 2026-12-22 player home, Part 1, the Stats row): one card for each sport, the most played
// first, with the career figures as they are read; every division it counts folds inside it, or, where there is one, is named on it. The
// real component and the real copy. What the figures ARE is the career read's (me-career.test.ts); the fold is fold.test.tsx's.
//
// Sport: labels and figures arrive already worded, so nothing here reads which sport it is.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { routes } from "@/lib/routes";
import type { MyCareerDivision, MyCareerSport, MyStatBlock } from "@/server/usecases/me";
import { StatsTab } from "../stats-tab";

const DICTS = { en, es, fr, nl } as unknown as Record<"en" | "es" | "fr" | "nl", Dict>;
type Figures = Record<string, number>;
const metrics = (figures: Figures) => Object.entries(figures).map(([label, value]) => ({ key: label.toLowerCase().replaceAll(" ", "_"), label, value }));

const slug = (name: string) => name.toLowerCase().replaceAll(" ", "-");
/** Where a division is, unless a test says otherwise. */
const CUP = { org_name: "Riverside", org_slug: "riverside", competition_name: "Cup", competition_slug: "cup" };
const WINTER = { org_name: "Hillside", org_slug: "hillside", competition_name: "Winter Cup", competition_slug: "winter" };
/** One division of the career read: its name and how many of the sport's matches it had. */
const played = (name: string, matches: number, over: Partial<MyCareerDivision> = {}): MyCareerDivision => ({
  ...CUP, division_name: name, division_slug: slug(name), matches, ...over,
});
/** A sport as the career read gives it: what it counts is what its divisions add up to. */
const sport = (label: string, by_division: MyCareerDivision[], figures: Figures = {}, over: Partial<MyCareerSport> = {}): MyCareerSport => ({
  sport_key: slug(label), sport_label: label, matches: by_division.reduce((n, d) => n + d.matches, 0), divisions: by_division.length,
  variants: 1, metrics: metrics(figures), by_division, ...over,
});
/** The player's figures in one of them. */
const division = (sport_key: string, name: string, figures: Figures, over: Partial<MyStatBlock> = {}): MyStatBlock => ({
  ...CUP, person_id: "p1", person_name: "Pat", public_card: false, division_name: name, division_slug: slug(name), sport_key,
  metrics: metrics(figures), ...over,
});

const unescape = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const words = (html: string) => unescape(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
/** What a piece of markup lists as figures: "Wins 2". */
const figuresIn = (html: string) =>
  [...html.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g)].map((m) => `${words(m[1]!)} ${words(m[2]!)}`);

interface Card {
  heading: string;
  /** The sport's own part: its name, how much it was played, its figures. */
  own: string;
  /** The button's `aria-expanded`, or null where nothing folds. */
  fold: string | null;
  /** That button's accessible name. */
  named: string | null;
  /** The divisions listed, each with its line, figures and link, and whether they are behind the button. */
  divisions: { text: string; figures: string[]; href: string | null }[];
  hidden: boolean;
}
/** A fold button's accessible name: its own words, then the heading its `aria-labelledby` points at. */
function nameOf(html: string, button: string): string {
  const [label, heading] = /aria-labelledby="([^" ]+) ([^" ]+)"/.exec(button)?.slice(1) ?? [];
  expect(button).toContain(`<span id="${label}"`);
  return `${words(button)} ${words(new RegExp(`<h2 id="${heading}"[^>]*>([^<]*)</h2>`).exec(html)?.[1] ?? "(no such heading)")}`;
}
function render(career: MyCareerSport[], stats: MyStatBlock[] = [], locale: keyof typeof DICTS = "en") {
  const html = renderToStaticMarkup(<StatsTab ui={DICTS[locale]} locale={locale} career={career} stats={stats} />);
  const starts = [...html.matchAll(/data-testid="career-sport-([^"]+)"/g)].filter((m) => m[1] !== "no-stats");
  const cards = starts.map((m, i): Card => {
    const chunk = html.slice(m.index, starts[i + 1]?.index ?? html.length);
    const listAt = chunk.indexOf('data-testid="me-sport-divisions"');
    const own = listAt < 0 ? chunk : chunk.slice(0, listAt);
    const list = listAt < 0 ? "" : chunk.slice(listAt);
    const button = /<button[^>]*aria-expanded="(true|false)"[^>]*aria-controls="([^"]+)"[\s\S]*?<\/button>/.exec(own);
    return {
      heading: words(/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(chunk)?.[1] ?? ""),
      own,
      fold: button?.[1] ?? null,
      named: button ? nameOf(html, button[0]) : null,
      divisions: [...list.matchAll(/<li\b[\s\S]*?<\/li>/g)].map(([li]) => ({
        text: words(li), figures: figuresIn(li), href: /<a[^>]*href="([^"]+)"/.exec(li)?.[1] ?? null,
      })),
      hidden: button !== null && new RegExp(`<div id="${button[2]}" hidden=""`).test(own),
    };
  });
  return { html, cards };
}

describe("Stats: one card for each sport", () => {
  it("the most played first; the same number of matches, by name", () => {
    const { cards } = render(
      [["Cricket", 3], ["Table tennis", 4], ["Badminton", 3], ["Chess", 12]].map(([label, n]) => sport(label as string, [played("Open", n as number)])),
    );
    expect(cards.map((c) => c.heading)).toEqual(["Chess", "Table tennis", "Badminton", "Cricket"]);
  });

  it("names the sport, says how much was played, and shows every career figure as it was read", () => {
    const { cards } = render([sport("Chess", [played("Open", 7), played("Rapid", 5)], { Wins: 8, Losses: 4 }, { variants: 2 })]);
    expect(words(cards[0]!.own)).toContain("12 matches, 2 divisions, 2 variants");
    expect(figuresIn(cards[0]!.own)).toEqual(["Wins 8", "Losses 4"]);
  });

  it("a sport with more figures than the card sets large still shows every one, once, in the order read", () => {
    const figures = Object.fromEntries(Array.from({ length: 26 }, (_, i) => [`Figure ${i}`, i + 1]));
    const { cards } = render([sport("Ice hockey", [played("Open", 1)], figures)]);
    expect(figuresIn(cards[0]!.own)).toEqual(Object.entries(figures).map(([label, value]) => `${label} ${value}`));
  });

  it("nothing played: one line, no card", () => {
    const { html, cards } = render([]);
    expect(cards).toEqual([]);
    expect(words(html)).toBe(en["me.career.empty"]);
  });
});

describe("Stats: a sport's divisions", () => {
  it("fold inside their own sport, closed: each named with its competition and club, its own figures, and its public card where it has one", () => {
    const { cards } = render(
      [sport("Chess", [played("Open", 2), played("Open", 1, WINTER)], { Wins: 3 }), sport("Cricket", [played("T20", 1)], { Runs: 40 })],
      [
        division("chess", "Open", { Wins: 2 }, { public_card: true }),
        division("cricket", "T20", { Runs: 40 }),
        // The same division name in another competition of another club.
        division("chess", "Open", { Wins: 1 }, { ...WINTER, person_id: "p2" }),
      ],
    );
    const chess = cards[0]!;
    expect([chess.fold, chess.hidden]).toEqual(["false", true]);
    expect(chess.named, "which sport's it is").toBe(`${en["me.stats.byDivision"]} Chess`);
    expect(chess.divisions.map((d) => d.figures)).toEqual([["Matches 2", "Wins 2"], ["Matches 1", "Wins 1"]]);
    expect(chess.divisions[0]!.text).toContain("Open Cup · Riverside");
    expect(chess.divisions[1]!.text).toContain("Open Winter Cup · Hillside");
    expect(chess.divisions.map((d) => d.href)).toEqual([routes.publicPlayer("riverside", "cup", "p1"), null]);
    expect(figuresIn(chess.own), "the sport's own figures stay the total, once").toEqual(["Wins 3"]);
  });

  it("a sport with one division names it on the card with nothing to open, and prints no figure twice", () => {
    const { cards } = render([sport("Chess", [played("Rapid", 2)], { Wins: 2 })], [division("chess", "Rapid", { Wins: 2 }, { public_card: true })]);
    expect([cards[0]!.fold, cards[0]!.hidden]).toEqual([null, false]);
    expect(cards[0]!.divisions).toEqual([
      { text: `Rapid Cup · Riverside ${en["me.stats.publicProfile"]}`, figures: [], href: routes.publicPlayer("riverside", "cup", "p1") },
    ]);
  });

  it("with one division, a figure the card does not already say is still there; how many matches is said once", () => {
    // A division on an older version of its sport can hold a figure the newest no longer totals, and it counts a match only
    // started: beside the card's own line that would be one word with two numbers.
    const { cards } = render(
      [sport("Tennis", [played("Open", 1)], { Aces: 3 })],
      [division("tennis", "Open", { Aces: 3, "Tie-breaks": 2, Matches: 2 })],
    );
    expect(cards[0]!.divisions[0]!.figures).toEqual(["Tie-breaks 2"]);
    expect(words(cards[0]!.own)).toContain("1 match,");
  });

  it("with several, the matches they say add up to the card's: the finished ones, not one still being played", () => {
    const { cards } = render(
      [sport("Badminton", [played("Open", 1), played("Plate", 1)])],
      // The division's own figure counts a started match too.
      [division("badminton", "Open", { Matches: 2 }), division("badminton", "Plate", { Matches: 1 })],
    );
    expect(words(cards[0]!.own)).toContain("2 matches,");
    expect(cards[0]!.divisions.map((d) => d.figures)).toEqual([["Matches 1"], ["Matches 1"]]);
  });

  it("a division with no figure in it is named and says so: the card opens as many as it counts", () => {
    // A defender: one goal in one, none in the other.
    const { cards } = render([sport("Football", [played("Premier", 2), played("Shield", 1)], { Goals: 1 })], [division("football", "Premier", { Goals: 1 })]);
    expect(words(cards[0]!.own)).toContain("2 divisions");
    expect(cards[0]!.divisions.map((d) => [d.text, d.figures])).toEqual([
      ["Premier Cup · Riverside Matches 2 Goals 1", ["Matches 2", "Goals 1"]],
      [`Shield Cup · Riverside Matches 1 ${en["me.career.noStats"]}`, ["Matches 1"]],
    ]);
  });

  it("no figure in the only one: the card says so once and still names it", () => {
    const { cards } = render([sport("Football", [played("Premier", 1)])]);
    expect(words(cards[0]!.own)).toContain(en["me.career.noStats"]);
    expect(cards[0]!.own).not.toContain("<dl");
    expect([cards[0]!.fold, cards[0]!.divisions.map((d) => d.text)]).toEqual([null, ["Premier Cup · Riverside"]]);
  });

  it("two records in one division fold: neither's figures are the card's, and each says whose it is", () => {
    const { cards } = render(
      [sport("Chess", [played("Rapid", 2)], { Wins: 2 })],
      [division("chess", "Rapid", { Wins: 1 }), division("chess", "Rapid", { Wins: 1 }, { person_id: "p2", person_name: "Pat P" })],
    );
    expect([cards[0]!.fold, cards[0]!.hidden]).toEqual(["false", true]);
    expect(cards[0]!.divisions.map((d) => d.text)).toEqual(["Rapid Cup · Riverside Matches 2 Pat Wins 1 Pat P Wins 1"]);
  });

  it("a real account's size, 11 sports: every division and every figure is on the page, under its own sport", () => {
    const career: MyCareerSport[] = [];
    const stats: MyStatBlock[] = [];
    for (let s = 1; s <= 11; s++) {
      const each = Array.from({ length: 1 + (s % 3) }, (_, d) => 100 * s + d);
      const names = each.map((_, d) => `Division ${s}-${d}`);
      career.push(sport(`Sport ${s}`, names.map((name) => played(name, s)), { Points: each.reduce((a, b) => a + b, 0) }));
      each.forEach((v, d) => stats.push(division(`sport-${s}`, names[d]!, { Points: v })));
    }
    const { cards } = render(career, stats);
    expect(cards).toHaveLength(11);
    let checked = 0;
    for (const block of stats) {
      const card = cards.find((c) => c.heading === `Sport ${block.sport_key.slice("sport-".length)}`)!;
      const row = card.divisions.find((d) => d.text.startsWith(block.division_name))!;
      expect([...figuresIn(card.own), ...row.figures], block.division_name).toContain(`Points ${block.metrics[0]!.value}`);
      checked++;
    }
    expect(checked).toBe(stats.length);
    expect(checked).toBeGreaterThan(11);
  });
});

describe("Stats: in each language", () => {
  it("one and many are worded apart, and the fold has its own words", () => {
    const folds = new Set<string>();
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const d = DICTS[locale] as Record<string, string>;
      const say = (key: string, n: number) => d[`${key}.${n === 1 ? "one" : "other"}`]!.replace("{count}", String(n));
      const { cards } = render(
        [sport("Chess", [played("Open", 7), played("Rapid", 5)], {}, { variants: 2 }), sport("Darts", [played("Open", 1)])],
        [division("chess", "Open", { Wins: 1 }), division("chess", "Rapid", { Wins: 1 })],
        locale,
      );
      expect(words(cards[0]!.own), locale).toContain([say("career.matches", 12), say("career.divisions", 2), say("career.variants", 2)].join(", "));
      // Played one way only, it has no variants to tell apart, and the word is not said.
      expect(words(cards[1]!.own), locale).toContain([say("career.matches", 1), say("career.divisions", 1)].join(", "));
      expect(words(cards[1]!.own), locale).not.toContain(say("career.variants", 1));
      expect(words(cards[0]!.own), locale).toContain(d["me.stats.byDivision"]!);
      expect(cards[0]!.divisions[0]!.figures[0], locale).toBe(`${d["stat.badminton.matches"]} 7`);
      folds.add(d["me.stats.byDivision"]!);
    }
    expect(folds.size).toBe(4);
  });
});
