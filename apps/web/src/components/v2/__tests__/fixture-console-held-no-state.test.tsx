// CI run 48024261858 (match-day-pb3-minors item 2): the organiser's console for a HELD knockout line whose level outcome is stored with
// no `match_states` row (`live.state` null: the line was written held, nothing folded) threw on render - the console's Time reader
// (`storedTimeCall`) asked generic's `outcome(state)` of a null state - and the fixture page showed "Something went wrong" instead of the
// decision. This pins that the console renders that line with its decision block, and the pair: the same line with a stored state.
//
// single-sport: generic - the sport the failing walkthrough holds, and one whose `outcome` reads its state's field directly (the throw).
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { foldMatchWithStoppage } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { FixtureConsole } from "@/components/v2/fixture-console";
import type { LiveState, SideInfo, SportInfo } from "@/components/v2/fixture-console";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

const sport: SportInfo = {
  key: "generic",
  config: {},
  scorerLabel: "Scorer",
  positionGroups: [],
  roles: [],
  lineupSize: 1,
  benchMax: 0,
};
const generic = builtinModules.find((m) => m.key === "generic")!;
const cfg = generic.configSchema.parse(generic.variants.score);
const home: SideInfo = { id: "e-home", name: "Ana", members: [], lineup: [] };
const away: SideInfo = { id: "e-away", name: "Ben", members: [], lineup: [] };

function render(state: unknown): string {
  const live: LiveState = { status: "needs_decision", last_seq: null as never, summary: null, state, outcome: { kind: "draw" } };
  return renderToStaticMarkup(
    <FixtureConsole
      fixture={{ id: "f1", status: "needs_decision", scheduled_at: null, venue_name: null, court_name: null, round_no: 1 }}
      sport={sport}
      home={home}
      away={away}
      initialState={live}
      initialEvents={[]}
      canEdit
      canOrganise
      stageKind="knockout"
      recorderNames={{}}
      audit={null}
      viewerPlan="pro"
      // The pad's bootstrap: with it the console resolves the sport module (`resolveModuleClient`), the module the throw came from.
      scorePadV2={{
        moduleVersion: generic.version,
        resolvedConfig: cfg,
        initialEvents: [],
        entitlements: {},
        stageKind: "knockout",
        identity: { recordedBy: "user-1", deviceLinkId: null },
      }}
    />,
  );
}

describe("fixture console - a held line with no stored state", () => {
  it("renders the decision block (no throw) when the level outcome is stored without a state, null or absent", () => {
    let checked = 0;
    for (const state of [null, undefined]) {
      expect(render(state), String(state)).toContain('data-testid="needs-decision"');
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("the pair: the same held line WITH a stored level state renders the decision block too", () => {
    // The state is the engine's own: generic's level result folded by its module (never a shape typed here).
    const lineups = defaultLineupPair(generic.positions);
    const events = [
      makeEnvelope(1, { type: "core.start", payload: {} }),
      makeEnvelope(2, { type: "generic.result", payload: { p1Score: 3, p2Score: 3 } }),
    ];
    const state = foldMatchWithStoppage(generic, cfg, lineups, events, {}).state;
    expect(generic.outcome(state as never), "the engine reads it level").toEqual({ kind: "draw" });
    expect(render(state)).toContain('data-testid="needs-decision"');
  });
});
