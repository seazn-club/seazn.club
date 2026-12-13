// #239: "find your team" on the competition hub's Matches tab - the option list and the match test behind it.
// Expected values come from the scene's own entrants, never from the helper under test.
import { describe, expect, it } from "vitest";
import { matchHasTeam, teamOptions } from "@/lib/hub-team-filter";
import { koSide, m, team } from "@/components/public-site/__tests__/hub-fixtures";

const match = (home: string | null, away: string | null) =>
  m("f1", "upcoming", "2026-09-06T13:00:00Z", "premier", { header: { sides: [koSide("Home", home), koSide("Away", away)] } });

describe("matchHasTeam", () => {
  it("true for the home side, true for the away side, false for anyone else", () => {
    const x = match("e1", "e2");
    expect(matchHasTeam(x, "e1"), "home").toBe(true);
    expect(matchHasTeam(x, "e2"), "away").toBe(true);
    expect(matchHasTeam(x, "e3"), "neither").toBe(false);
  });

  it("an empty id matches nothing, not even a waiting side (whose entrantId is the empty string)", () => {
    const x = match(null, null);
    expect(x.header.sides.map((s) => s.entrantId), "premise: both sides are placeholders").toEqual(["", ""]);
    expect(matchHasTeam(x, "")).toBe(false);
  });
});

describe("teamOptions", () => {
  const teams = [
    team("e3", "Zebras", null, null, { divisionSlug: "premier" }),
    team("e1", "Ants", null, null, { divisionSlug: "premier" }),
    team("e2", "Moles", null, null, { divisionSlug: "sunday" }),
  ];

  it("no teams: no options", () => {
    expect(teamOptions([], null)).toEqual([]);
  });

  it("every division: one option per entrant, sorted by name, the name alone", () => {
    expect(teamOptions(teams, null)).toEqual([
      { entrantId: "e1", label: "Ants" },
      { entrantId: "e2", label: "Moles" },
      { entrantId: "e3", label: "Zebras" },
    ]);
  });

  it("honours the division: only its entrants; a division with none has no options", () => {
    expect(teamOptions(teams, "sunday")).toEqual([{ entrantId: "e2", label: "Moles" }]);
    expect(teamOptions(teams, "ghost")).toEqual([]);
  });

  it("adds the division name only when two OPTIONS share a name", () => {
    const twins = [
      team("a1", "Blazers", null, null, { divisionSlug: "sunday" }),
      team("a2", "Blazers", null, null, { divisionSlug: "premier" }),
      team("a3", "Queens", null, null, { divisionSlug: "premier" }),
    ];
    expect(teamOptions(twins, null)).toEqual([
      { entrantId: "a2", label: "Blazers · Premier" },
      { entrantId: "a1", label: "Blazers · Sunday" },
      { entrantId: "a3", label: "Queens" },
    ]);
    // Narrowed to one division the twin is not an option, so the name stands alone.
    expect(teamOptions(twins, "premier")).toEqual([
      { entrantId: "a2", label: "Blazers" },
      { entrantId: "a3", label: "Queens" },
    ]);
  });
});
