// G4 #192: the End-of-period sheet offered "Full time - Not during First half" after the period had changed, and had to be cancelled and
// opened again. The open sheet held the spec it was opened with, so its legal choices and the reason it gives were the phase at the
// moment of the tap. It now holds WHICH sheet is open and is read from the fixture as it is on every render. Through the REAL pad host
// (the football pad on a real queue and transport), opened by the host's own tile handler, the phase then moved by the ledger.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import type { SideInfo } from "@/components/v2/fixture-console";
import { messages, type MessageKey } from "@/lib/messages";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { resolveModuleClient } from "../../module-client";
import type { QueueStore } from "../../queue-store";
import { lineupPairFrom } from "../../registry";
import { deviceLinkTransport } from "../../transport";
import { PadHostV3, type PadHostV3Props } from "../pad-host";
import { resolvePad } from "../registry";
import { legalPeriodMarkers, periodMarkersOf } from "../skins/football";
import { answerStep, initialSheetState } from "../guided-sheet";
import type { GuidedSheetSpec, SheetChoiceStep, TapEvent } from "../types";
import { footballCfg } from "./_football-fold";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../queue-store")>();
  const stores = new Map<string, QueueStore>();
  return { ...actual, indexedDbQueueStore: (name: string) => stores.get(name) ?? (stores.set(name, actual.memoryQueueStore()), stores.get(name)!) };
});
vi.mock("@/lib/supabase-browser", () => ({
  realtimeClient: () => ({
    realtime: { setAuth: async () => {} },
    channel: () => {
      const channel = { on: () => channel, subscribe: (status: (s: string) => void) => (status("SUBSCRIBED"), channel), unsubscribe: () => {} };
      return channel;
    },
  }),
}));
// The real fold, answered with the same object for the same events (see players-changed-host.test.tsx: the host adjusts state in the render that
// sees a new fold, and the harness forgets a `useMemo` across such a pass).
vi.mock("../../module-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../module-client")>();
  const seen = new Map<string, ReturnType<typeof actual.foldClientFacts>>();
  return {
    ...actual,
    foldClientFacts: (...args: Parameters<typeof actual.foldClientFacts>) => {
      const key = JSON.stringify([(args[0] as { key?: string }).key, args[1], args[2], args[3]]);
      if (!seen.has(key)) seen.set(key, actual.foldClientFacts(...args));
      return seen.get(key)!;
    },
  };
});

const en = (key: MessageKey, params?: Record<string, string | number>) => tRuntime(messages, key, params);
const side = (id: string): SideInfo => ({ id, name: id, members: [], lineup: [] });
const at = "2026-12-15T10:00:00.000Z";
const env = (seq: number, type: string, payload: unknown): EventEnvelope => ({ id: `e-${seq}`, fixtureId: "fx-1", seq, type, payload, recordedAt: at, recordedBy: null });
const START = env(1, "core.start", {});
const HALF_TIME = env(2, "football.period", { phase: "HT" });

const FOOTBALL = builtinModules.find((m) => m.key === "football")!;
let n = 0;
const undo: (() => void)[] = [];
afterEach(() => {
  for (const f of undo.splice(0)) f();
});
beforeEach(() => undo.splice(0));
const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise<void>((r) => setTimeout(r, 0));
};

function mountFootball(initialEvents: EventEnvelope[]) {
  const sent: { type: string; payload: unknown }[] = [];
  const answer = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { status: 200 });
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST" && String(input).endsWith("/events")) {
      const { type, payload } = JSON.parse(String(init.body)) as (typeof sent)[number];
      sent.push({ type, payload });
      return answer({ event_id: `s-${sent.length}`, seq: initialEvents.length + sent.length, state_summary: null, outcome: null, status: "in_play" });
    }
    return answer(String(input).endsWith("/state") ? { status: "in_play", last_seq: initialEvents.length, state: null, summary: null, outcome: null } : []);
  }) as typeof fetch;
  const sport = resolveModuleClient("football", FOOTBALL.version);
  const props: PadHostV3Props = {
    module: sport,
    cfg: sport.configSchema.parse(footballCfg()),
    stageKind: null,
    canOrganise: false,
    entrantNames: { home: "Riverside", away: "Summit" },
    sideWords: {},
    fixtureId: "fx-1",
    lineups: lineupPairFrom(side("11111111-1111-4111-8111-111111111111"), side("22222222-2222-4222-8222-222222222222")),
    identity: { recordedBy: null, deviceLinkId: "dl-1" },
    transport: deviceLinkTransport("dl_secret", { fetchFn }),
    entitlements: {},
    initialEvents,
    queueDbName: `open-sheet-${++n}`,
    skin: resolvePad("football", (key, vars) => en(key as MessageKey, vars)),
    auth: { kind: "device_link", token: "dl_secret" },
  };
  const island = renderIsland(PadHostV3, props);
  undo.push(() => island.unmount());
  return { island, props, sent };
}

const elementWith = (tree: ReactElement[], prop: string, also: string) => tree.find((e) => typeof e.type !== "string" && propsOf(e)[prop] !== undefined && propsOf(e)[also] !== undefined);
/** What the open guided sheet (if any) says is blocked, and why, from the spec the host handed the sheet THIS render. */
function periodBlocked(island: { tree: () => ReactElement[] }): Record<string, string> | null {
  const sheet = elementWith(island.tree(), "spec", "views");
  if (sheet === undefined) return null;
  const spec = propsOf(sheet).spec as GuidedSheetSpec;
  return (spec.steps[0] as SheetChoiceStep).blocked?.({}) ?? {};
}

describe("the open sheet reads the match as it is now, not as it was when it was opened (G4 #192)", () => {
  it("End of period opened at First half, then the period changes: its reason names the new period, with no cancel and reopen", async () => {
    const { island, props } = mountFootball([START]);
    await settle();
    const grid = elementWith(island.tree(), "tiles", "onOpenSheet");
    expect(grid, "rig: the tile grid is on the pad").toBeDefined();
    (propsOf(grid!).onOpenSheet as (key: string) => void)("period");

    // What the sheet must say in each phase, from the rules the skin declares (`legalPeriodMarkers`), never from the sheet: every marker the
    // phase does not allow, with the reason naming that phase.
    const cfg = props.cfg;
    const blockedIn = (phase: string, label: string) =>
      Object.fromEntries(periodMarkersOf(cfg).filter((m) => !legalPeriodMarkers(phase, cfg).includes(m)).map((m) => [m, en("pad.football.context.period.blocked.wrongPhase", { phase: label })]));
    const atFirstHalf = blockedIn("H1", en("pad.football.phase.H1"));
    const atSecondHalf = blockedIn("H2", en("pad.football.phase.H2")); // the Half time marker moves the match on to the second half
    expect(atFirstHalf, "rig: the two phases block different markers, so a sheet stuck on the old one differs from the right one").not.toEqual(atSecondHalf);
    expect(Object.keys(atFirstHalf).length + Object.keys(atSecondHalf).length, "rig: both sets name something").toBeGreaterThan(1);

    const first = periodBlocked(island);
    expect(first, "the End of period sheet opened").not.toBeNull();
    expect(first, "opened at First half").toEqual(atFirstHalf);

    // The Half time marker lands (a held entry going through, another device) while the sheet is still on screen.
    island.rerender({ ...props, initialEvents: [START, HALF_TIME] });
    await settle();
    const later = periodBlocked(island);
    expect(later, "the same sheet is still open").not.toBeNull();
    expect(later, "and now says what the second half allows, not what the First half it was opened in did").toEqual(atSecondHalf);
  });
});

describe("the end of a period, sent by the real pad", () => {
  it("carries the added minutes of the match's clock, and that clock's time", async () => {
    const { island, sent } = mountFootball([START, env(2, "football.clock", { running: false, at: { period: "H1", elapsed: 2830 } })]);
    await settle();
    (propsOf(elementWith(island.tree(), "tiles", "onOpenSheet")!).onOpenSheet as (key: string) => void)("period");
    const { spec, onComplete } = propsOf(elementWith(island.tree(), "spec", "views")!) as { spec: GuidedSheetSpec; onComplete: (event: TapEvent) => void };
    const done = answerStep(spec, initialSheetState(), "HT");
    if (!done.done) throw new Error("the period sheet has another question");
    onComplete(done.event);
    await settle();
    expect(sent).toEqual([{ type: "football.period", payload: { phase: "HT", addedMinutes: 2, at: { period: "H1", elapsed: 2830 } } }]);
  });

  it("tapped as the minute turns: the added minutes and the time are of one reading of the clock", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse(at));
    undo.push(() => now.mockRestore());
    const { island, sent } = mountFootball([START, env(2, "football.clock", { running: true, at: { period: "H1", elapsed: 2759 } })]);
    await settle();
    (propsOf(elementWith(island.tree(), "tiles", "onOpenSheet")!).onOpenSheet as (key: string) => void)("period");
    const { spec, onComplete } = propsOf(elementWith(island.tree(), "spec", "views")!) as { spec: GuidedSheetSpec; onComplete: (event: TapEvent) => void };
    now.mockReturnValue(Date.parse(at) + 1000); // 45+0:59 is on the screen, and it is 45+1:00
    const done = answerStep(spec, initialSheetState(), "HT");
    if (!done.done) throw new Error("the period sheet has another question");
    onComplete(done.event);
    await settle();
    expect(sent).toEqual([{ type: "football.period", payload: { phase: "HT", at: { period: "H1", elapsed: 2759 } } }]);
  });
});
