// P2 #8/#210: the match page's header said "Round 2" for a knockout final while the stage card's bar said "Final". The page reads the
// match's round in the bar's words (`fixtureRoundLabelOf`, its own DB-backed test) and hands it to the console as `round_label`; the
// header prints it. Absent (a league, groups, Swiss), the header keeps "Round N". The words are the dictionary's.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { defaultLineupPair } from "@seazn/engine/testkit";
import { builtinModules } from "@seazn/engine/sports";
import { FixtureConsole } from "@/components/v2/fixture-console";
import type { LiveState, SideInfo, SportInfo } from "@/components/v2/fixture-console";
import { foldClient } from "@/components/v2/scorepad/module-client";
import en from "@/dictionaries/en/ui.json";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

const generic = builtinModules.find((m) => m.key === "generic")!;
const sport: SportInfo = { key: "generic", config: {}, scorerLabel: "Scorer", positionGroups: [], roles: [], lineupSize: 1, benchMax: 0 };
const side = (id: string, name: string): SideInfo => ({ id, name, members: [], lineup: [] });
const CFG = generic.configSchema.parse({ resultMode: "score", allowDraws: false });
// A match not yet started: the engine's own fresh fold (no event), as the page hands it.
const state = foldClient(generic, CFG, defaultLineupPair(generic.positions), []);
const fresh: LiveState = { status: "scheduled", last_seq: 0, summary: generic.summary(state as never), state, outcome: null };

function headerLine(roundLabel: string | undefined): string {
  const html = renderToStaticMarkup(
    <FixtureConsole
      fixture={{
        id: "f1", status: "scheduled", scheduled_at: null, venue_name: null, court_name: null, round_no: 2,
        ...(roundLabel === undefined ? {} : { round_label: roundLabel }),
      }}
      sport={sport}
      home={side("e-home", "Home Side")}
      away={side("e-away", "Away Side")}
      initialState={fresh}
      initialEvents={[]}
      canEdit
      canOrganise
      stageKind={roundLabel === undefined ? "league" : "knockout"}
      recorderNames={{}}
      audit={null}
      viewerPlan="community"
    />,
  );
  const body = html.indexOf('id="match-details-body"');
  expect(body, "the match details line is drawn").toBeGreaterThan(-1);
  const p = html.indexOf("<p", body);
  return html.slice(html.indexOf(">", p) + 1, html.indexOf("</p>", p)).replace(/<[^>]*>/g, "");
}

describe("P2 #8/#210: the match header says the round as the stage card does", () => {
  it("a knockout final says Final, not Round 2", () => {
    const line = headerLine(en["bracket.round.final"]);
    expect(line).toContain(en["bracket.round.final"]);
    expect(line).not.toContain(en["schedule.round"].replace("{n}", "2"));
  });

  it("with no label (a league) it says Round 2", () => {
    expect(headerLine(undefined)).toContain(en["schedule.round"].replace("{n}", "2"));
  });
});
