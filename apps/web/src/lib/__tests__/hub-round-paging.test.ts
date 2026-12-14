// #239: "find your team" in a BIG division reads a team's matches out of the whole cached document (`hubEntrantMatches`), since the
// served one holds only the open rounds. Expected ids are written off the scene, not off the function.
import { describe, expect, it } from "vitest";
import { hubBucketCards, hubBucketTotals, hubEntrantMatches, windowHubDoc } from "@/lib/hub-round-paging";
import { hubRoundsFor } from "@/components/public-site/matches-hub/hub-rounds";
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

// P1 G3 #77 (owner 14 Dec): a bye card STAYS listed, so a player can see why they have no match, and it is in no count.
describe("#77: a bye card is listed but in no count", () => {
  /** The paged scene with these matches turned into bye cards: the second side padded out, as the hub's `byeSides` says it. */
  const asByes = (ids: readonly string[]) => {
    const doc = pagedScene();
    const matches = doc.matches.map((x) =>
      ids.includes(x.fixtureId) ? { ...x, byeSides: [false, true] as [boolean, boolean], header: { ...x.header, sides: [x.header.sides[0], koSide("Bye", null)] as typeof x.header.sides } } : x,
    );
    return { ...doc, matches };
  };
  const sum = (c: { live: number; upcoming: number; completed: number }) => c.live + c.upcoming + c.completed;
  // A played folded round, a coming folded round, the open round and the other division's result.
  const BYES = ["P3-0", "P10-0", "P8-0", "S2"];

  it("a bye card is listed but in no count, and the chip total equals the non-bye cards", () => {
    const doc = asByes(BYES);
    const served = windowHubDoc(doc);
    const notByes = doc.matches.filter((x) => !BYES.includes(x.fixtureId)).length;
    expect(doc.matches.length - notByes, "anti-vacuity: the byes are in the scene").toBe(BYES.length);
    // Rounds 1-7 played (105) and S2; rounds 8-15 to come (120), F1 and S1: less the two byes on each side.
    expect(hubBucketTotals(served)).toEqual({ live: 0, upcoming: 120, completed: 104 });
    expect(sum(hubBucketTotals(served))).toBe(notByes);
    // Listed is every card, byes included.
    expect(hubBucketCards(served)).toEqual({ live: 0, upcoming: 122, completed: 106 });
    expect(served.matches.some((x) => x.fixtureId === "P8-0"), "the open round's bye card is served").toBe(true);
  });

  it("a folded round's header counts its matches and keeps its byes apart; a round without one says nothing about byes", () => {
    const served = windowHubDoc(asByes(BYES));
    const page = (round: number) => served.roundPages!.find((p) => p.roundNo === round && p.divisionSlug === "premier")!;
    expect(page(3)).toMatchObject({ result: 14, total: 14, byes: { live: 0, upcoming: 0, result: 1 } });
    expect(page(10)).toMatchObject({ upcoming: 14, total: 14, byes: { live: 0, upcoming: 1, result: 0 } });
    expect(page(4)).toMatchObject({ result: 15, total: 15 });
    expect("byes" in page(4)).toBe(false);
  });

  it("a round holding only byes still has its place under the chip, counting nothing", () => {
    const round12 = Array.from({ length: 15 }, (_, k) => `P12-${k}`);
    const served = windowHubDoc(asByes(round12));
    const page = served.roundPages!.find((p) => p.roundNo === 12)!;
    expect(page).toMatchObject({ upcoming: 0, total: 0, byes: { upcoming: 15 } });
    expect(hubRoundsFor(served.roundPages!, "upcoming").map((p) => p.roundNo)).toContain(12);
    expect(hubBucketTotals(served).upcoming).toBe(7 * 15 + 2);
    expect(hubBucketCards(served).upcoming).toBe(8 * 15 + 2);
  });
});
