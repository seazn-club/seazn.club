// W7b T4b (RB7-D31): a chess ladder whose organiser asked for tie-break games, with a drawn game and the tie-break still to play. The
// console keeps the pending decision it always had there: the organiser gets the decision block, an official the tie-break line, and
// nobody is offered Abandon. Without the organiser's list a drawn ladder game is a result, and none of that shows.
//
// single-sport: chess - the only sport whose module says a decider is pending (`awaitingDecider`).
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { foldMatchWithStoppage } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import type { AnySportModule } from "@seazn/engine/sport";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { FixtureConsole, type SideInfo, type SportInfo } from "@/components/v2/fixture-console";
import en from "@/dictionaries/en/ui.json";
import { liveStageCfg } from "@/lib/stage-decider-off";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

// single-sport: chess is the only sport whose module says a decider is pending (`awaitingDecider`).
const chess = builtinModules.find((m) => m.key === "boardgame")! as AnySportModule;
const sport: SportInfo = { key: chess.key, config: {}, scorerLabel: "Arbiter", positionGroups: [], roles: [], lineupSize: 1, benchMax: 0 };
const home: SideInfo = { id: "e-home", name: "Ana", members: [], lineup: [] };
const away: SideInfo = { id: "e-away", name: "Ben", members: [], lineup: [] };

/** A drawn game on a ladder with these stage rules, as the console shows it. */
function drawnGame(rules: Record<string, unknown>, canOrganise: boolean): string {
  const cfg = liveStageCfg(chess.configSchema.parse(chess.variants.classical), { kind: "ladder", config: { rules } }, chess) as Record<string, unknown>;
  const rows = [
    { type: "core.start", payload: {} },
    { type: "boardgame.result", payload: { winner: null, method: "agreement" } },
  ];
  const state = foldMatchWithStoppage(chess, cfg as never, defaultLineupPair(chess.positions), rows.map((e, i) => makeEnvelope(i + 1, e)), {}).state;
  const outcome = chess.outcome(state as never);
  const status = outcome === null ? "in_play" : "decided";
  return renderToStaticMarkup(
    <FixtureConsole
      fixture={{ id: "f1", status, scheduled_at: null, venue_name: null, court_name: null, round_no: 1 }}
      sport={sport}
      home={home}
      away={away}
      initialState={{ status, last_seq: 2, summary: null, state, outcome }}
      initialEvents={[]}
      canEdit
      canOrganise={canOrganise}
      stageKind="ladder"
      recorderNames={{}}
      audit={null}
      viewerPlan="pro"
      scorePadV2={{
        moduleVersion: chess.version,
        resolvedConfig: cfg,
        initialEvents: [],
        entitlements: {},
        stageKind: "ladder",
        identity: { recordedBy: "user-1", deviceLinkId: null },
      }}
    />,
  );
}
const TIEBREAK = { tiebreakRungs: ["blitz"] };

describe("fixture console - a chess ladder with the organiser's tie-break to play", () => {
  it("RB7-D31: the organiser is offered the tie-break and the settle, and no Abandon", () => {
    const html = drawnGame(TIEBREAK, true);
    expect(html).toContain('data-testid="needs-decision"');
    expect(html).toContain('data-cause="tiebreak"');
    expect(html).toContain('data-testid="tiebreak-open"');
    // Nobody advances from a ladder's match: the settle names its winner.
    expect(html).toContain("or choose the winner.");
    expect(html).not.toContain(en["score.abandon"]);
  });

  it("RB7-D31: an official is told to record the tie-break", () => {
    const html = drawnGame(TIEBREAK, false);
    expect(html).toContain('data-testid="held-note"');
    expect(html).toContain('data-cause="tiebreak"');
  });

  it("RB7-D31: with no list of its own the ladder's drawn game is a result, and nothing waits on a decision", () => {
    const html = drawnGame({}, true);
    expect(html).not.toContain('data-testid="needs-decision"');
    expect(html).toContain('data-role="finalize-banner"');
  });
});
