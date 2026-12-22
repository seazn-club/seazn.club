// P2 #195: the match page's Activity list said "Goal recorded" without saying which team scored. The console builds its
// own ledger rows (`activityDetail`, fixture-console.tsx) from the sport's skin, so the side's NAME (G9 #110) has to reach
// that resolver too, not only the pad's. Driven through the real console and the real football skin, on a real fold.
// Football only: the goal line is football's (P2 #195 names football).
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { foldMatch } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { FixtureConsole, type EventIn, type SideInfo, type SportInfo } from "@/components/v2/fixture-console";
import { ActivityPanel, type ActivityDetailResolver } from "@/components/v2/scorepad/v3/activity";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";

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
const STATE = foldMatch(football, CFG, PAIR, [
  makeEnvelope(1, { type: "core.start", payload: {} }),
  makeEnvelope(2, { type: "football.goal", payload: { by: HOME_ID } }),
]);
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

describe("P2 #195: the console's goal line names the team that scored", () => {
  it("by the side's name, for either side, and for an own goal the side it counts for", () => {
    const island = renderIsland(FixtureConsole, {
      fixture: { id: "f1", status: "in_play", scheduled_at: null, venue_name: null, court_name: null, round_no: 1 },
      sport,
      home: side(HOME_ID, "TEST Red Lions"),
      away: side(AWAY_ID, "Blue Hawks"),
      initialState: { status: "in_play", last_seq: 2, summary: { headline: "1 — 0" }, state: STATE, outcome: null },
      initialEvents: [row(1, "core.start", {}), row(2, "football.goal", { by: HOME_ID })],
      canEdit: true,
      canOrganise: true,
      stageKind: null,
      viewerPlan: "community" as const,
    });
    const panel = island.tree().find((e: ReactElement) => e.type === ActivityPanel);
    expect(panel, "premise: the console renders its Activity list").toBeDefined();
    const resolve = propsOf(panel!).resolveDetail as ActivityDetailResolver;
    expect(resolve("football.goal", { by: HOME_ID }, [])).toBe("TEST Red Lions");
    expect(resolve("football.goal", { by: AWAY_ID }, [])).toBe("Blue Hawks");
    expect(resolve("football.goal", { by: HOME_ID, ownGoal: true }, [])).toContain("Blue Hawks");
  });
});
