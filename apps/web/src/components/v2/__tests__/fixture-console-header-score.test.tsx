// P2 #194: the match page's header score and the pad's score disagreed for a few seconds while a goal was waiting to send.
// The header read the SERVER's summary (`live.summary`); the pad shows its own fold, held taps included (use-pad-pipeline's
// `summary`, which PadHostV3 reports through `onStateChange` with the tip of every event it knows). The header reads the
// pad's summary while the pad is at or past what the console last read from the server, and the server's once the console
// has read past the pad (C1: a pad whose stream died must not freeze the header — the console's own refresh moves it).
// Driven through the real console and the real ScorePad mount, with the summaries the ENGINE folds, never a typed headline.
// Football: the sport the owner saw it on; the choice itself reads no sport.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { EventEnvelope } from "@seazn/engine/core";
import { foldMatchWithStoppage, summaryOf } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { FixtureConsole, type EventIn, type SideInfo, type SportInfo } from "@/components/v2/fixture-console";
import { ScorePad } from "@/components/v2/scorepad/registry";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";

/** What the server answers the console's own resync with; null = never answers (the console stays on its first read). */
const server = vi.hoisted(() => ({ now: null as { state: unknown; events: unknown[] } | null }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn((url: string) => {
      if (server.now === null) return new Promise(() => {});
      return Promise.resolve(url.includes("/events") ? server.now.events : server.now.state);
    }),
  };
});

afterEach(() => {
  server.now = null;
});

const football = builtinModules.find((m) => m.key === "football")!;
const CFG = football.configSchema.parse((football.variants as Record<string, unknown> | undefined)?.["11-a-side"] ?? {});
const PAIR = defaultLineupPair(football.positions);
const HOME_ID = PAIR.home.entrantId;
const AWAY_ID = PAIR.away.entrantId;
const fold = (events: { type: string; payload: Record<string, unknown> }[]) =>
  foldMatchWithStoppage(football, CFG, PAIR, events.map((e, i) => makeEnvelope(i + 1, e)));
const START_EV = { type: "core.start", payload: {} };
const HOME_GOAL = { type: "football.goal", payload: { by: HOME_ID } };
const AWAY_GOAL = { type: "football.goal", payload: { by: AWAY_ID } };
const STARTED = fold([START_EV]);
const headlineOf = (events: { type: string; payload: Record<string, unknown> }[]) =>
  summaryOf(football, fold(events)) as { headline: string };
const SERVER_SUMMARY = summaryOf(football, STARTED) as { headline: string };
/** What the pad's pipeline folds the moment the goal is tapped: the held tap is in its pending envelopes. */
const PAD_SUMMARY = headlineOf([START_EV, HOME_GOAL]);
/** A goal scored on ANOTHER device (seq 2): the server has it, a pad whose stream died does not. */
const FOREIGN = fold([START_EV, AWAY_GOAL]);
const FOREIGN_SUMMARY = summaryOf(football, FOREIGN) as { headline: string };
/** The pad caught up with the foreign goal, then holds a home goal of its own on top (provisional seq 3). */
const CAUGHT_UP_AND_HELD = headlineOf([START_EV, AWAY_GOAL, HOME_GOAL]);

const sport: SportInfo = { key: "football", config: CFG, scorerLabel: "Referee", positionGroups: [], roles: [], lineupSize: 0, benchMax: 0 };
const side = (id: string, name: string): SideInfo => ({ id, name, kind: "team", members: [], lineup: [] });
const row = (seq: number, type: string, payload: Record<string, unknown>): EventIn => ({
  id: `ev-${seq}`,
  seq,
  type,
  payload,
  recorded_at: "2026-12-22T10:00:00.000Z",
  recorded_by: null,
  voids_event_id: null,
  device_link_id: null,
});
const START = row(1, "core.start", {});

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
type Report = (state: unknown, summary: unknown, tip: number) => void;
const padOf = (tree: ReactElement[]) => {
  const pad = tree.find((e) => e.type === ScorePad);
  expect(pad, "premise: the pad is mounted").toBeDefined();
  return propsOf(pad!) as { onStateChange: Report; onEvents: (events: readonly EventEnvelope[]) => void };
};

describe("P2 #194: the header shows the pad's score, held taps included", () => {
  it("premise: the engine's summaries differ, so the header can only follow one", () => {
    const headlines = [SERVER_SUMMARY, PAD_SUMMARY, FOREIGN_SUMMARY, CAUGHT_UP_AND_HELD].map((s) => s.headline);
    expect(new Set(headlines).size, `four different scores: ${headlines.join(" | ")}`).toBe(4);
  });

  it("a tap the pad is holding moves the header with the pad, before the server has it", () => {
    const island = renderIsland(FixtureConsole, props("in_play"));
    expect(headerScore(island.tree()), "before the pad reports: the server's score").toEqual([SERVER_SUMMARY.headline]);
    // The pad reports its fold (PadHostV3's `onStateChange`): the start (seq 1) and the held goal (provisional seq 2).
    padOf(island.tree()).onStateChange(null, PAD_SUMMARY, 2);
    expect(headerScore(island.tree()), "the held goal is on the header as on the pad").toEqual([PAD_SUMMARY.headline]);
    // Taken back: the pad's fold returns to the server's, and so does the header.
    padOf(island.tree()).onStateChange(null, SERVER_SUMMARY, 1);
    expect(headerScore(island.tree())).toEqual([SERVER_SUMMARY.headline]);
  });

  it("C1: a pad whose stream died does not freeze the header — the console's own read past it wins, until the pad catches up", async () => {
    const island = renderIsland(FixtureConsole, props("in_play"));
    // The pad reports its seed fold (seq 1) and then hears nothing more: its realtime and its poll are both refused.
    padOf(island.tree()).onStateChange(null, SERVER_SUMMARY, 1);
    expect(headerScore(island.tree())).toEqual([SERVER_SUMMARY.headline]);

    // A second device scores an away goal (seq 2). The console's own refresh reads it (the same `handlePadEvents` the
    // tab-return listener calls; node has no document to fire that listener). The pad still reports nothing new.
    server.now = {
      state: { status: "in_play", last_seq: 2, summary: FOREIGN_SUMMARY, state: FOREIGN.state, outcome: null },
      events: [START, row(2, "football.goal", { by: AWAY_ID })],
    };
    padOf(island.tree()).onEvents([]);
    await vi.waitFor(() =>
      expect(headerScore(island.tree()), "the console read past the dark pad: the server's score").toEqual([
        FOREIGN_SUMMARY.headline,
      ]),
    );

    // The pad catches up (seq 2) and holds a home goal of its own on top (provisional seq 3): the header follows it again.
    padOf(island.tree()).onStateChange(null, CAUGHT_UP_AND_HELD, 3);
    expect(headerScore(island.tree()), "the pad is ahead again: its held goal is on the header").toEqual([
      CAUGHT_UP_AND_HELD.headline,
    ]);
  });
});
