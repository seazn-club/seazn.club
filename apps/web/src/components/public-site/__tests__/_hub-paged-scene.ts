// #239 / W5 follow-ups C: a competition with one BIG division (15 rounds of 15, over the paging line), its knockout final and a
// small second division. Rounds 1-7 are played, 8-15 to come, so the window serves round 8 alone. Team "p0" plays match 0 of
// every round and the final. Not a test file (leading underscore, `hub-fixtures.tsx` explains why).
import type { CompetitionHubDocT, HubMatchT } from "@/server/public-site/competition-hub-schema";
import { hubDoc, knockoutView, koRound, koSide, m, team } from "./hub-fixtures";

export const PAGED_NOW = Date.parse("2026-09-05T12:00:00Z");
export const PAGED_TEAM = "p0";

const sides = (home: string, away: string) => ({ header: { sides: [koSide(home, home), koSide(away, away)] as HubMatchT["header"]["sides"] } });

export function pagedScene(over: Partial<CompetitionHubDocT> = {}): CompetitionHubDocT {
  const day = (offset: number) => new Date(PAGED_NOW + offset * 86_400_000).toISOString();
  const league = Array.from({ length: 225 }, (_, i) => {
    const round = Math.floor(i / 15) + 1;
    const k = i % 15;
    return m(`P${round}-${k}`, round <= 7 ? "completed" : "upcoming", day(round - 8), "premier", { roundNo: round, ...sides(`p${2 * k}`, `p${2 * k + 1}`) });
  });
  return hubDoc({
    matches: [
      ...league,
      m("F1", "upcoming", day(20), "premier", { stageName: "Cup", roundNo: 1, ...sides("p0", "p2") }),
      m("S1", "upcoming", day(1), "sunday", sides("s1", "s2")),
      m("S2", "completed", day(-1), "sunday", sides("s2", "s1")),
    ],
    knockouts: [knockoutView("cup", "premier", [koRound("final", "Final", ["F1"])])],
    teams: [
      ...Array.from({ length: 30 }, (_, i) => team(`p${i}`, `Premier ${i}`, null, null, { divisionSlug: "premier" })),
      // In the division, drawn into no match.
      team("pz", "Late Larks", null, null, { divisionSlug: "premier" }),
      team("s1", "Sunday 1", null, null, { divisionSlug: "sunday" }),
      team("s2", "Sunday 2", null, null, { divisionSlug: "sunday" }),
    ],
    ...over,
  });
}
