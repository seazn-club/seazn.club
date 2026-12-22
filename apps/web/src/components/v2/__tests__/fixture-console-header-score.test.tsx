// P2 #194: the match page's header score and the pad's score disagreed for a few seconds while a goal was waiting to send.
// The header read the SERVER's summary (`live.summary`); the pad shows its own fold, held taps included (use-pad-pipeline's
// `summary`, which PadHostV3 reports through `onStateChange`). The header now reads the pad's summary while the pad is
// mounted. Driven through the real console and the real ScorePad mount, with the summary the ENGINE folds for the pad's
// ledger (start + a held home goal), never a typed headline. Football: the sport the owner saw it on.
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { foldMatchWithStoppage, summaryOf } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { FixtureConsole, type EventIn, type SideInfo, type SportInfo } from "@/components/v2/fixture-console";
import { ScorePad } from "@/components/v2/scorepad/registry";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return { ...actual, apiV1: vi.fn(() => new Promise(() => {})) };
});

const football = builtinModules.find((m) => m.key === "football")!;
const CFG = football.configSchema.parse((football.variants as Record<string, unknown> | undefined)?.["11-a-side"] ?? {});
const PAIR = defaultLineupPair(football.positions);
const HOME_ID = PAIR.home.entrantId;
const AWAY_ID = PAIR.away.entrantId;
const fold = (events: { type: string; payload: Record<string, unknown> }[]) =>
  foldMatchWithStoppage(football, CFG, PAIR, events.map((e, i) => makeEnvelope(i + 1, e)));
const STARTED = fold([{ type: "core.start", payload: {} }]);
const SERVER_SUMMARY = summaryOf(football, STARTED) as { headline: string };
/** What the pad's pipeline folds the moment the goal is tapped: the held tap is in its pending envelopes. */
const PAD_SUMMARY = summaryOf(football, fold([{ type: "core.start", payload: {} }, { type: "football.goal", payload: { by: HOME_ID } }])) as {
  headline: string;
};

const sport: SportInfo = { key: "football", config: CFG, scorerLabel: "Referee", positionGroups: [], roles: [], lineupSize: 0, benchMax: 0 };
const side = (id: string, name: string): SideInfo => ({ id, name, kind: "team", members: [], lineup: [] });
const START: EventIn = {
  id: "ev-1",
  seq: 1,
  type: "core.start",
  payload: {},
  recorded_at: "2026-12-22T10:00:00.000Z",
  recorded_by: null,
  voids_event_id: null,
  device_link_id: null,
};

function props(status: string, outcome: unknown = null) {
  return {
    fixture: { id: "f1", status, scheduled_at: null, venue_name: null, court_name: null, round_no: 1 },
    sport,
    home: side(HOME_ID, "Red Lions"),
    away: side(AWAY_ID, "Blue Hawks"),
    initialState: { status, last_seq: 1, summary: SERVER_SUMMARY, state: STARTED.state, outcome },
    initialEvents: [START],
    canEdit: true,
    canOrganise: true,
    stageKind: null,
    viewerPlan: "community" as const,
    scorePadV2: {
      moduleVersion: football.version,
      resolvedConfig: CFG,
      initialEvents: [],
      entitlements: {},
      stageKind: null,
      identity: { recordedBy: null, deviceLinkId: null },
    },
  };
}

/** The header's score line: the one big mono line under the two names. */
const headerScore = (tree: ReactElement[]) =>
  tree.filter((e) => e.type === "p" && String(propsOf(e).className ?? "").includes("font-mono text-2xl")).map((e) => textOf(e));

describe("P2 #194: the header shows the pad's score, held taps included", () => {
  it("premise: the engine's two summaries differ, so the header can only follow one", () => {
    expect(PAD_SUMMARY.headline).not.toBe(SERVER_SUMMARY.headline);
  });

  it("a tap the pad is holding moves the header with the pad, before the server has it", () => {
    const island = renderIsland(FixtureConsole, props("in_play"));
    expect(headerScore(island.tree()), "before the tap: the server's score").toEqual([SERVER_SUMMARY.headline]);
    const pad = island.tree().find((e) => e.type === ScorePad);
    expect(pad, "premise: the pad is mounted").toBeDefined();
    // The pad reports its fold (PadHostV3's `onStateChange`, fired with `pipeline.summary`).
    (propsOf(pad!).onStateChange as (state: unknown, summary: unknown) => void)(null, PAD_SUMMARY);
    expect(headerScore(island.tree()), "the held goal is on the header as on the pad").toEqual([PAD_SUMMARY.headline]);
    // Taken back: the pad's fold returns to the server's, and so does the header.
    (propsOf(island.tree().find((e) => e.type === ScorePad)!).onStateChange as (s: unknown, m: unknown) => void)(null, SERVER_SUMMARY);
    expect(headerScore(island.tree())).toEqual([SERVER_SUMMARY.headline]);
  });
});
