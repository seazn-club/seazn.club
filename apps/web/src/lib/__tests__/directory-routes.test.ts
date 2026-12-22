// Where each Directory page lives. The expected addresses are the table in docs/superpowers/specs/2026-12-21-directory-redesign-design.md
// ("Addresses"), typed here. Sport: not applicable, people, clubs, officials and venues belong to no sport.
import { describe, expect, it } from "vitest";
import { playersHref } from "@/lib/players-list";
import { DIRECTORY_SECTIONS, routes } from "@/lib/routes";

describe("Directory addresses", () => {
  it("each section has its own, and the Directory itself has the bare one", () => {
    expect(routes.orgDirectory("x")).toBe("/o/x/directory");
    expect(DIRECTORY_SECTIONS.map((section) => routes.orgDirectory("x", section))).toEqual([
      "/o/x/directory/players",
      "/o/x/directory/clubs",
      "/o/x/directory/officials",
      "/o/x/directory/venues",
    ]);
  });

  it("each thing has a page of its own, under the list it is found in", () => {
    const table: [string, string][] = [
      [routes.directoryPlayer("x", "p-1"), "/o/x/directory/players/p-1"],
      [routes.directoryDuplicates("x"), "/o/x/directory/players/duplicates"],
      [routes.directoryClub("x", "c-1"), "/o/x/directory/clubs/c-1"],
      [routes.directoryClub("x", "c-1", "teams"), "/o/x/directory/clubs/c-1?tab=teams"],
      [routes.directoryTeam("x", "t-1"), "/o/x/directory/teams/t-1"],
      [routes.directoryOfficial("x", "o-1"), "/o/x/directory/officials/o-1"],
      [routes.directoryVenue("x", "v-1"), "/o/x/directory/venues/v-1"],
      [routes.directoryVenue("x", "v-1", "hours"), "/o/x/directory/venues/v-1/hours"],
      [routes.directoryVenue("x", "v-1", "closures"), "/o/x/directory/venues/v-1/closures"],
      [routes.directoryVenue("x", "v-1", "hours", "c-2"), "/o/x/directory/venues/v-1/hours?court=c-2"],
    ];
    for (const [address, want] of table) expect(address).toBe(want);
    expect(table).toHaveLength(10);
  });

  it("the duplicates review says which record is kept, which is compared, and what was searched for", () => {
    expect(routes.directoryDuplicates("x", { keep: "p-1" })).toBe("/o/x/directory/players/duplicates?keep=p-1");
    expect(routes.directoryDuplicates("x", { keep: "p-1", with: "p-2", q: "ann & co" })).toBe(
      "/o/x/directory/players/duplicates?keep=p-1&with=p-2&q=ann+%26+co",
    );
  });

  it("the players list carries its search and its page", () => {
    expect(playersHref("x", {})).toBe("/o/x/directory/players");
    expect(playersHref("x", { q: "ann", page: 2 })).toBe("/o/x/directory/players?q=ann&page=2");
  });
});
