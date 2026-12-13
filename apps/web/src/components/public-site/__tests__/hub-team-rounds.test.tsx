// #239: a team chosen in a BIG division lists its matches by day, from every round, in place of the folded rounds. The served
// document holds only the open round, so the rest is read from `[divisionSlug]/hub-rounds?entrant=` (stubbed here with the
// route's own reader, `hubEntrantMatches`, over the whole document) and read again when the polled document changes build.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import en from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { hubEntrantMatches, windowHubDoc } from "@/lib/hub-round-paging";
import type { HubMatchT } from "@/server/public-site/competition-hub-schema";
import { MatchesTab, type MatchesTabProps } from "../matches-hub/matches-tab";
import { MatchCard } from "../matches-hub/match-card";
import { HubRounds } from "../matches-hub/hub-rounds";
import { PAGED_NOW, PAGED_TEAM, pagedScene } from "./_hub-paged-scene";
import { koSide } from "./hub-fixtures";

const full = pagedScene();
const served = windowHubDoc(full);
const settle = () => new Promise((r) => setTimeout(r, 0));

const calls: string[] = [];
function stubFetch(fail: number[] = []) {
  let n = 0;
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(url);
    n += 1;
    if (fail.includes(n)) return new Response("{}", { status: 500 });
    const u = new URL(url, "http://x");
    const division = u.pathname.split("/")[4]!;
    return new Response(JSON.stringify({ ok: true, data: hubEntrantMatches(full, division, u.searchParams.get("entrant")!) }), { status: 200 });
  });
}
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

const props = (over: Partial<MatchesTabProps> = {}) =>
  ({ doc: served, dict: en as Dict, locale: "en" as const, now: PAGED_NOW, ...over }) as MatchesTabProps;
const mount = (over: Partial<MatchesTabProps> = {}) => renderIsland(MatchesTab, props(over));
type Tree = ReactElement[];
const shown = (t: Tree) => t.filter((el) => el.type === MatchCard).map((el) => (propsOf(el).match as HubMatchT).fixtureId);
const byTestid = (t: Tree, id: string) => t.find((el) => propsOf(el)["data-testid"] === id);
const roundSections = (t: Tree) => t.filter((el) => el.type === HubRounds).length;

describe("#239: a team chosen in a paged division", () => {
  it("premise: without a team the rounds are folded sections and nothing is read", async () => {
    stubFetch();
    const i = mount();
    await settle();
    expect(roundSections(i.tree())).toBe(1);
    expect(calls).toEqual([]);
  });

  it("its matches from every round are listed by day, each once, in place of the folded rounds; the chips still say the totals", async () => {
    stubFetch();
    const i = mount({ initialTeam: PAGED_TEAM });
    // Before the read answers: what is served (the open round's match and the bracket's final) and a loading line.
    expect(shown(i.tree()).sort()).toEqual(["F1", "P8-0"]);
    expect(byTestid(i.tree(), "mh-team-loading")).toBeDefined();
    await settle();
    expect(calls).toEqual([`/live/${full.orgSlug}/${full.competitionSlug}/premier/hub-rounds?entrant=${PAGED_TEAM}&at=${encodeURIComponent(full.generatedAt)}`]);
    expect(shown(i.tree())).toEqual(["P8-0", "P9-0", "P10-0", "P11-0", "P12-0", "P13-0", "P14-0", "P15-0", "F1"]);
    expect(byTestid(i.tree(), "mh-team-loading")).toBeUndefined();
    expect(roundSections(i.tree())).toBe(0);
    // The chip is the competition's total, not the team's: 8 upcoming rounds of 15, the final and S1.
    expect(textOf(byTestid(i.tree(), "mh-filter-upcoming")!)).toContain(String(8 * 15 + 2));
  });

  it("the status chip narrows it: Completed lists rounds 7 down to 1", async () => {
    stubFetch();
    const i = mount({ initialTeam: PAGED_TEAM, initialFilter: "completed" });
    await settle();
    expect(shown(i.tree())).toEqual(["P7-0", "P6-0", "P5-0", "P4-0", "P3-0", "P2-0", "P1-0"]);
  });

  it("a team with nothing drawn says loading until the read answers, then that there is nothing", async () => {
    stubFetch();
    const i = mount({ initialTeam: "pz" });
    expect(byTestid(i.tree(), "mh-team-loading")).toBeDefined();
    expect(byTestid(i.tree(), "mh-matches-team-empty"), "not yet").toBeUndefined();
    await settle();
    expect(byTestid(i.tree(), "mh-matches-team-empty")).toBeDefined();
    expect(byTestid(i.tree(), "mh-team-loading")).toBeUndefined();
  });

  it("a team in a small division is served whole: nothing is read, and no folded rounds are drawn", async () => {
    stubFetch();
    const i = mount({ initialTeam: "s1" });
    await settle();
    expect(calls).toEqual([]);
    expect(shown(i.tree())).toEqual(["S1"]);
    expect(roundSections(i.tree())).toBe(0);
  });

  it("a new build reads again and keeps the cards meanwhile; the same build does not", async () => {
    stubFetch();
    const i = mount({ initialTeam: PAGED_TEAM });
    await settle();
    i.rerender(props({ initialTeam: PAGED_TEAM }));
    await settle();
    expect(calls.length, "same build").toBe(1);
    i.rerender(props({ initialTeam: PAGED_TEAM, doc: { ...served, generatedAt: "2026-09-05T12:05:00.000Z" } }));
    expect(shown(i.tree()).length, "the cards stay while it reads").toBe(9);
    await settle();
    expect(calls.length).toBe(2);
    expect(new URL(calls[1]!, "http://x").searchParams.get("at")).toBe("2026-09-05T12:05:00.000Z");
  });

  it("a failed read says so and Try again reads again", async () => {
    stubFetch([1]);
    const i = mount({ initialTeam: PAGED_TEAM });
    await settle();
    const alert = i.tree().find((el) => propsOf(el).role === "alert");
    expect(alert, "the failure line").toBeDefined();
    expect(shown(i.tree()).sort(), "what is served stays").toEqual(["F1", "P8-0"]);
    const retry = i.tree().find((el) => el.type === "button" && propsOf(el).children === (en as Dict)["paging.retry"])!;
    (propsOf(retry).onClick as () => void)();
    await settle();
    expect(calls.length).toBe(2);
    expect(shown(i.tree())).toHaveLength(9);
    expect(i.tree().some((el) => propsOf(el).role === "alert")).toBe(false);
  });
});

// The chip a chosen team's list opens on is read off the team's matches, the ones in folded rounds included.
describe("#239: the chip a team's list opens on, in a paged division", () => {
  /** "pz" (in the division, drawn into nothing by the scene) takes a seat in two played rounds, both folded: it is out. */
  const out = {
    ...full,
    matches: full.matches.map((x) =>
      x.fixtureId === "P3-7" || x.fixtureId === "P5-7" ? { ...x, header: { ...x.header, sides: [koSide("Late Larks", "pz"), x.header.sides[1]] as typeof x.header.sides } } : x,
    ),
  };
  const pressed = (t: Tree) =>
    ["live", "upcoming", "completed"].filter((b) => propsOf(byTestid(t, `mh-filter-${b}`) ?? ({ props: {} } as ReactElement))["aria-pressed"] === true);

  it("opens on Completed once the read answers, though the competition's own chip is Upcoming", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ok: true, data: hubEntrantMatches(out, "premier", "pz") }), { status: 200 }));
    const doc = windowHubDoc(out);
    expect(doc.matches.some((x) => x.header.sides.some((s) => s.entrantId === "pz")), "premise: none of its matches is served").toBe(false);
    expect(pressed(mount({ doc }).tree()), "premise: the competition's chip").toEqual(["upcoming"]);
    const i = mount({ doc, initialTeam: "pz" });
    await settle();
    expect(pressed(i.tree())).toEqual(["completed"]);
    expect(shown(i.tree())).toEqual(["P5-7", "P3-7"]);
    expect(byTestid(i.tree(), "mh-matches-team-empty")).toBeUndefined();
  });
});

// #142 on the team's list: the match read from a folded round is left out when it is untimed with an unknown side.
describe("#142: a team's folded matches with an unknown side and no time", () => {
  it("is not listed, and the Upcoming total does not count it", async () => {
    const full142 = {
      ...full,
      matches: full.matches.map((x) =>
        x.fixtureId === "P9-0" ? { ...x, scheduledAt: null, header: { ...x.header, sides: [x.header.sides[0], koSide("Winner of match 1", null)] as typeof x.header.sides } } : x,
      ),
    };
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ok: true, data: hubEntrantMatches(full142, "premier", PAGED_TEAM) }), { status: 200 }));
    const i = mount({ doc: windowHubDoc(full142), initialTeam: PAGED_TEAM });
    await settle();
    expect(shown(i.tree())).toEqual(["P8-0", "P10-0", "P11-0", "P12-0", "P13-0", "P14-0", "P15-0", "F1"]);
    expect(textOf(byTestid(i.tree(), "mh-filter-upcoming")!)).toContain(String(8 * 15 + 1));
  });
});

// #142: a big division whose every SERVED match is hidden still has its folded rounds, so it keeps its division chip.
describe("#142: the division rail of a paged division with only hidden matches served", () => {
  it("keeps the chip on the strength of the round headers", () => {
    const full142 = {
      ...full,
      matches: full.matches.map((x) =>
        x.fixtureId.startsWith("P8-") || x.fixtureId === "F1"
          ? { ...x, scheduledAt: null, header: { ...x.header, sides: [x.header.sides[0], koSide("Winner of match 1", null)] as typeof x.header.sides } }
          : x,
      ),
    };
    const doc142 = windowHubDoc(full142);
    expect(doc142.matches.filter((x) => x.divisionSlug === "premier" && x.fixtureId !== "F1").length, "premise: round 8 is served").toBe(15);
    const i = mount({ doc: doc142 });
    expect(byTestid(i.tree(), "mh-division-premier")).toBeDefined();
  });
});

// #239: a player seated through a session pair (americano) has those matches listed, served and folded alike.
describe("#239: a player's matches seated through a session pair", () => {
  it("lists the served and the folded pair matches with the player's own", async () => {
    const paired = {
      ...full,
      teams: full.teams.map((t) => (t.entrantId === PAGED_TEAM ? { ...t, pairIds: ["pp"] } : t)),
      matches: full.matches.map((x) =>
        x.fixtureId === "P8-0" || x.fixtureId === "P12-0" ? { ...x, header: { ...x.header, sides: [koSide("Pair", "pp"), x.header.sides[1]] as typeof x.header.sides } } : x,
      ),
    };
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ok: true, data: hubEntrantMatches(paired, "premier", PAGED_TEAM) }), { status: 200 }));
    const i = mount({ doc: windowHubDoc(paired), initialTeam: PAGED_TEAM });
    await settle();
    expect(shown(i.tree())).toEqual(["P8-0", "P9-0", "P10-0", "P11-0", "P12-0", "P13-0", "P14-0", "P15-0", "F1"]);
  });
});
