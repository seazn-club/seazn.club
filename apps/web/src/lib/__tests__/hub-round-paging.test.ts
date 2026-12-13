// #239: "find your team" in a BIG division reads a team's matches out of the whole cached document (`hubEntrantMatches`), since the
// served one holds only the open rounds. Expected ids are written off the scene, not off the function.
import { describe, expect, it } from "vitest";
import { hubBucketTotals, hubEntrantMatches, windowHubDoc } from "@/lib/hub-round-paging";
import { PAGED_TEAM, pagedScene } from "@/components/public-site/__tests__/_hub-paged-scene";
import { koSide } from "@/components/public-site/__tests__/hub-fixtures";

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

  it("a player's matches include those seated through a session pair, folded ones too", () => {
    const base = pagedScene();
    // In rounds 3 and 12 the player sits as a minted pair, "pp", not as themself.
    const paired = {
      ...base,
      teams: base.teams.map((t) => (t.entrantId === PAGED_TEAM ? { ...t, pairIds: ["pp"] } : t)),
      matches: base.matches.map((x) =>
        x.fixtureId === "P3-0" || x.fixtureId === "P12-0" ? { ...x, header: { ...x.header, sides: [koSide("Pair", "pp"), x.header.sides[1]] as typeof x.header.sides } } : x,
      ),
    };
    expect(hubEntrantMatches(paired, "premier", PAGED_TEAM).map((m) => m.fixtureId)).toEqual(Array.from({ length: 15 }, (_, i) => `P${i + 1}-0`));
  });

  it("either side counts; another division, another team and an empty id find nothing", () => {
    expect(hubEntrantMatches(doc, "premier", "p1").map((m) => m.fixtureId)).toHaveLength(15);
    expect(hubEntrantMatches(doc, "sunday", PAGED_TEAM)).toEqual([]);
    expect(hubEntrantMatches(doc, "premier", "nobody")).toEqual([]);
    expect(hubEntrantMatches(doc, "premier", "")).toEqual([]);
  });
});

// #142: the chips' totals and the round headers count what Upcoming LISTS, so an untimed match with an unknown side is in neither.
describe("#142: untimed matches with an unknown side are not counted as upcoming", () => {
  /** The paged scene with these matches waiting on an earlier result and no time. */
  const hide = (ids: readonly string[]) => {
    const doc = pagedScene();
    const matches = doc.matches.map((x) =>
      ids.includes(x.fixtureId) ? { ...x, scheduledAt: null, header: { ...x.header, sides: [x.header.sides[0], koSide("Winner of match 1", null)] as typeof x.header.sides } } : x,
    );
    return { ...doc, matches };
  };
  const round9 = Array.from({ length: 15 }, (_, k) => `P9-${k}`);

  it("premise: the whole scene counts 8 upcoming rounds of 15, the cup final and S1", () => {
    expect(hubBucketTotals(windowHubDoc(pagedScene())).upcoming).toBe(8 * 15 + 2);
  });

  it("a folded round's header counts only what it will list; the open round and a timed unknown are unaffected", () => {
    const doc = hide(["P9-0", "P9-1"]);
    const timed = doc.matches.find((x) => x.fixtureId === "P10-0")!;
    timed.header.sides[1] = koSide("Winner of match 2", null);
    const served = windowHubDoc(doc);
    const page = (round: number) => served.roundPages!.find((p) => p.roundNo === round)!;
    expect(page(9)).toMatchObject({ upcoming: 13, total: 13, open: false });
    expect(page(10)).toMatchObject({ upcoming: 15, total: 15 });
    expect(hubBucketTotals(served).upcoming).toBe(8 * 15);
  });

  it("an open round's hidden match stays in the served document (the Knockout tab and the status line read it) and out of the count", () => {
    const served = windowHubDoc(hide(["P8-0", "P8-1", "F1", "S1"]));
    const ids = new Set(served.matches.map((x) => x.fixtureId));
    for (const id of ["P8-0", "P8-1", "F1", "S1"]) expect(ids.has(id), id).toBe(true);
    expect(hubBucketTotals(served).upcoming).toBe(8 * 15 + 2 - 4);
  });

  it("a round with every match hidden heads nothing under Upcoming, and the planner still treats it as unplayed", () => {
    const served = windowHubDoc(hide(round9));
    const page = served.roundPages!.find((p) => p.roundNo === 9)!;
    expect(page).toMatchObject({ upcoming: 0, total: 0 });
    expect(page.state, "not finished").toBe("upcoming");
    expect(hubBucketTotals(served).upcoming).toBe(7 * 15 + 2);
  });
});
