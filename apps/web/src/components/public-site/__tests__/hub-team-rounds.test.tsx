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
