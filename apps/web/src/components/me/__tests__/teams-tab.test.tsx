// The player home's Teams tab (spec 2026-12-22 player home, Part 1, the Teams row): the teams and pairs listed under their
// club, and what the player entered alone in one row that says how many. The real component and the real copy; the fold is
// fold.test.tsx's, and which entries count as "alone" comes with the read (me.test.ts).
//
// Sport: none of this reads one.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import type { MyTeam } from "@/server/usecases/me";
import { TeamsTab } from "../teams-tab";

const DICTS = { en, es, fr, nl } as unknown as Record<"en" | "es" | "fr" | "nl", Dict>;
let n = 0;
const entry = (kind: MyTeam["kind"], entrant_name: string, division_name: string, over: Partial<MyTeam> = {}): MyTeam => ({
  entrant_id: `e${++n}`, entrant_name, kind, person_name: "Pat Player", division_name, competition_name: "Cup",
  org_id: "org-a", org_name: "Riverside", sport_key: "badminton", ...over,
});
const alone = (division: string, over: Partial<MyTeam> = {}) => entry("individual", "Pat Player", division, over);

const unescape = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const words = (html: string) => unescape(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const items = (html: string) => [...html.matchAll(/<li\b[\s\S]*?<\/li>/g)].map((m) => words(m[0]));

interface Club {
  name: string;
  teams: string[];
  /** The row of what the player entered alone. */
  alone: string | null;
  /** Its button's `aria-expanded`, or null where nothing folds. */
  fold: string | null;
  /** That button's accessible name. */
  named: string | null;
  /** What that button opens, and whether it is hidden. */
  behind: string[];
  hidden: boolean;
}
/** A fold button's accessible name: its own words, then the heading its `aria-labelledby` points at. */
function nameOf(html: string, button: string): string {
  const [label, heading] = /aria-labelledby="([^" ]+) ([^" ]+)"/.exec(button)?.slice(1) ?? [];
  expect(button).toContain(`<span id="${label}"`);
  return `${words(button)} ${words(new RegExp(`<h2 id="${heading}"[^>]*>([^<]*)</h2>`).exec(html)?.[1] ?? "(no such heading)")}`;
}
function render(teams: MyTeam[], locale: keyof typeof DICTS = "en") {
  const html = renderToStaticMarkup(<TeamsTab ui={DICTS[locale]} locale={locale} teams={teams} />);
  const clubs = [...html.matchAll(/<section\b[\s\S]*?<\/section>/g)].map(([s]): Club => {
    const selfAt = s.indexOf('data-testid="me-teams-self"');
    const self = selfAt < 0 ? "" : s.slice(s.lastIndexOf("<", selfAt));
    const button = /^<button[^>]*aria-expanded="(true|false)"[^>]*aria-controls="([^"]+)"[^>]*>([\s\S]*?)<\/button>/.exec(self);
    const body = button ? self.slice(self.indexOf(`<div id="${button[2]}"`)) : "";
    return {
      name: words(/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(s)?.[1] ?? ""),
      teams: items(selfAt < 0 ? s : s.slice(0, s.lastIndexOf("<", selfAt))),
      alone: selfAt < 0 ? null : words(button ? button[3]! : self),
      fold: button?.[1] ?? null,
      named: button ? nameOf(html, button[0]) : null,
      behind: items(body),
      hidden: /^<div id="[^"]+" hidden=""/.test(body),
    };
  });
  return { html, clubs };
}

describe("Teams: by club", () => {
  it("teams and pairs are listed under their club, each with where it plays; two clubs that share a name stay two", () => {
    const { clubs } = render([
      entry("team", "South XI", "Premier"),
      entry("pair", "Pat / Sam", "Doubles", { competition_name: "Open" }),
      entry("team", "North XI", "Premier", { org_id: "org-b" }),
    ]);
    expect(clubs.map((c) => [c.name, c.teams, c.alone])).toEqual([
      ["Riverside", ["South XI Premier · Cup", "Pat / Sam Doubles · Open"], null],
      ["Riverside", ["North XI Premier · Cup"], null],
    ]);
  });

  it("what the player entered alone is one row that says how many, closed, and opens onto each of them", () => {
    const { clubs } = render([
      alone("Open"),
      entry("team", "South XI", "Premier"),
      alone("Rapid", { competition_name: "Winter Cup" }),
      // Entered under another name: said, because nothing else on the page would.
      entry("individual", "P. Player", "Blitz"),
    ]);
    expect(clubs).toEqual([
      {
        name: "Riverside", teams: ["South XI Premier · Cup"], alone: "Playing as yourself 3 divisions", fold: "false", hidden: true,
        named: "Playing as yourself 3 divisions Riverside",
        behind: ["Open Cup", "Rapid Winter Cup", "Blitz P. Player · Cup"],
      },
    ]);
  });

  it("in two clubs, each club's row says which club it is", () => {
    const hillside = { org_id: "org-b", org_name: "Hillside" };
    const { clubs } = render([alone("Open"), alone("Rapid"), alone("Open", hillside), alone("Rapid", hillside)]);
    expect(clubs.map((c) => c.named)).toEqual(["Playing as yourself 2 divisions Riverside", "Playing as yourself 2 divisions Hillside"]);
  });

  it("entered alone once: that one is named, with nothing to open", () => {
    const { clubs } = render([alone("Open")]);
    expect(clubs).toEqual([
      { name: "Riverside", teams: [], alone: "Playing as yourself Open · Cup", fold: null, named: null, hidden: false, behind: [] },
    ]);
  });

  it("a team that carries the player's own name is listed as a team", () => {
    const { clubs } = render([entry("team", "Pat Player", "Premier")]);
    expect([clubs[0]!.teams, clubs[0]!.alone]).toEqual([["Pat Player Premier · Cup"], null]);
  });

  it("no entry: one line, no club", () => {
    const { html, clubs } = render([]);
    expect(clubs).toEqual([]);
    expect(words(html)).toBe(en["me.teams.empty"]);
  });

  it("a real account's size, 19 entries in 3 clubs: every one is on the page once, under its own club", () => {
    const teams = Array.from({ length: 19 }, (_, i) => {
      const at = { org_id: `org-${i % 3}`, org_name: `Club ${i % 3}` };
      return i % 4 === 0 ? entry("team", `Team ${i}.`, `Division ${i}.`, at) : alone(`Division ${i}.`, at);
    });
    const { clubs } = render(teams);
    expect(clubs.map((c) => c.name)).toEqual(["Club 0", "Club 1", "Club 2"]);
    let checked = 0;
    for (const t of teams) {
      const homes = clubs.filter((c) => [...c.teams, ...c.behind].some((row) => row.includes(t.division_name)));
      expect(homes.map((c) => c.name), t.division_name).toEqual([t.org_name]);
      checked++;
    }
    expect(checked).toBe(19);
    expect(clubs.reduce((sum, c) => sum + c.teams.length + c.behind.length, 0), "each once").toBe(19);
  });

  it("the row is worded in each language, with that language's plural", () => {
    const seen = new Set<string>();
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const d = DICTS[locale] as Record<string, string>;
      const { clubs } = render([alone("Open"), alone("Rapid")], locale);
      expect(clubs[0]!.alone, locale).toBe(`${d["me.teams.self"]} ${d["career.divisions.other"]!.replace("{count}", "2")}`);
      seen.add(d["me.teams.self"]!);
    }
    expect(seen.size).toBe(4);
  });
});
