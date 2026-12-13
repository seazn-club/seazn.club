// #240: the smoke suite reads the match page's server HTML for "Not finished" (`scripts/smoke/suites/staleLive.ts`). The page also hands the
// WHOLE public dictionary to its client component, serialised in a <script>, so a search of the whole body is true for every match. These
// pages are the real builder's document through the real component (what the Suspense fallback server-renders), with that script beside them.
// One sport: the extraction reads markup, not sport rules.
import { builtinModules } from "@seazn/engine/sports";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import en from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { buildMatchCentre } from "@/server/public-site/match-centre";
import { courtCard } from "../../../../../../../scripts/smoke/court-status-line.ts";
import type { LiveFixtureData } from "../../live-score-data";
import { MatchCentre } from "../match-centre";

const dict = en as Dict;
const generic = builtinModules.find((m) => m.key === "generic")!;
const NOT_FINISHED = (en as Record<string, string>)["matchCentre.status.not_finished"]!;
const SCRIPT = `<script>self.__next_f.push([1,${JSON.stringify(JSON.stringify({ dict: en }))}])</script>`;

const side = (id: string, name: string) => ({ masked: false, entrantId: id, name, short: id.toUpperCase(), colour: null, badgeUrl: null });

function page(live_stale: boolean): string {
  const summary = { headline: "0 – 0", perSide: [{ entrantId: "home", line: "0" }, { entrantId: "away", line: "0" }] };
  const doc = buildMatchCentre({
    fixture: {
      id: "fx1", division_id: "d1", stage_id: "s1", pool_id: null, round_no: 1, seq_in_round: 1, home_entrant_id: "home", away_entrant_id: "away",
      home_slot_label: null, away_slot_label: null, scheduled_at: null, venue: null, court_label: null, venue_name: null, court_name: null,
      status: "in_play", live_stale, outcome: null, summary, last_seq: 1,
    },
    sportKey: "generic",
    cfg: generic.configSchema.parse({ resultMode: "score", allowDraws: true }),
    events: [],
    lineups: { home: [], away: [] },
    sides: [side("home", "Home"), side("away", "Away")],
    venueTz: "UTC",
    locale: "en",
    now: new Date("2026-12-13T10:00:00.000Z"),
    hrefs: { division: "/d", competition: "/c", calendar: null },
    stage: null,
    moduleVersion: null,
    formatLabel: null,
  });
  const initial: LiveFixtureData = { status: "in_play", live_stale, summary, outcome: null, match_centre: doc };
  return renderToStaticMarkup(<MatchCentre fixtureId="fx1" initial={initial} realtime={false} dict={dict} tabParam={null} />) + SCRIPT;
}

describe("smoke: the match page's court card status line", () => {
  it("a fresh match's page carries the words too, in its script, and its court card does not read them", () => {
    const fresh = page(false);
    expect(fresh, "premise: a search of the whole body passes for a fresh match").toContain(NOT_FINISHED);
    expect(courtCard(fresh).drawn, "premise: the card is in the server HTML").toBe(true);
    expect(courtCard(fresh).statusLine).not.toBe(NOT_FINISHED);
  });

  it("a stale match's court card reads them", () => {
    expect(courtCard(page(true))).toEqual({ drawn: true, statusLine: NOT_FINISHED });
  });

  it("a page with no court card says so, whatever its scripts hold", () => {
    const bare = `<main></main><script>${'<p data-testid="mc-status-line">Not finished</p><div data-testid="mc-court-card">'}</script>`;
    expect(courtCard(bare)).toEqual({ drawn: false, statusLine: null });
  });
});
