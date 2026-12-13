// #239: "find your team" in a BIG division reads a team's matches out of the whole cached document (`hubEntrantMatches`), since the
// served one holds only the open rounds. Expected ids are written off the scene, not off the function.
import { describe, expect, it } from "vitest";
import { hubEntrantMatches, windowHubDoc } from "@/lib/hub-round-paging";
import { PAGED_TEAM, pagedScene } from "@/components/public-site/__tests__/_hub-paged-scene";

describe("hubEntrantMatches", () => {
  const doc = pagedScene();

  it("premise: the division pages, and the team's matches are split between the open round and the folded ones", () => {
    const served = windowHubDoc(doc);
    expect(served.roundPages!.filter((p) => p.open).map((p) => p.roundNo)).toEqual([8]);
    const mineServed = served.matches.filter((m) => m.header.sides.some((s) => s.entrantId === PAGED_TEAM)).map((m) => m.fixtureId);
    expect(mineServed.sort()).toEqual(["F1", "P8-0"]);
  });

  it("returns the team's matches from every round, open and folded, and no bracket match", () => {
    const got = hubEntrantMatches(doc, "premier", PAGED_TEAM).map((m) => m.fixtureId);
    expect(got).toEqual(Array.from({ length: 15 }, (_, i) => `P${i + 1}-0`));
  });

  it("either side counts; another division, another team and an empty id find nothing", () => {
    expect(hubEntrantMatches(doc, "premier", "p1").map((m) => m.fixtureId)).toHaveLength(15);
    expect(hubEntrantMatches(doc, "sunday", PAGED_TEAM)).toEqual([]);
    expect(hubEntrantMatches(doc, "premier", "nobody")).toEqual([]);
    expect(hubEntrantMatches(doc, "premier", "")).toEqual([]);
  });
});
