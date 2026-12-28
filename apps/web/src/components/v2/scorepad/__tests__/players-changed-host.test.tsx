// W7a app PR B, pad gate review: the taps a pad had queued when its match got other players, through the REAL pad host and the REAL gate. A sport whose
// events name an entrant cannot fold such a tap at all, so the pad raises an error of its own beside the server's refusal (I-2).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactNode } from "react";
import type { EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import type { SideInfo } from "@/components/v2/fixture-console";
import { fixtureMessage, type FixtureUpdateReason } from "@/lib/realtime";
import { PlayersChangedGate } from "@/components/v2/players-changed-gate";
import { resolveModuleClient } from "../module-client";
import type { AppendEventBody } from "../pipeline";
import { enqueue } from "../queue";
import { indexedDbQueueStore, type QueueStore } from "../queue-store";
import { lineupPairFrom } from "../registry";
import { deviceLinkTransport } from "../transport";
import { PadHostV3, type PadHostV3Props } from "../v3/pad-host";
import { resolvePad } from "../v3/registry";

const refresh = vi.hoisted(() => vi.fn());
const ROUTER = vi.hoisted(() => ({ refresh, push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ROUTER }));
vi.mock("../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../queue-store")>();
  const stores = new Map<string, QueueStore>();
  return { ...actual, indexedDbQueueStore: (name: string) => stores.get(name) ?? (stores.set(name, actual.memoryQueueStore()), stores.get(name)!) };
});

// The browser's Supabase client, faked at the socket: what is delivered to a channel reaches the handler the pad's own connector registered on it.
const socket = vi.hoisted(() => ({ handlers: new Map<string, (message: unknown) => void>() }));
vi.mock("@/lib/supabase-browser", () => ({
  realtimeClient: () => ({
    realtime: { setAuth: async () => {} },
    channel: (name: string) => {
      const channel = {
        on: (_kind: string, filter: { event: string }, handler: (message: unknown) => void) => {
          socket.handlers.set(`${name}|${filter.event}`, handler);
          return channel;
        },
        subscribe: (status: (s: string) => void) => {
          status("SUBSCRIBED");
          return channel;
        },
        unsubscribe: () => {},
      };
      return channel;
    },
  }),
}));

// The real fold, answered with the same object for the same events. The host adjusts state in the render that sees a new fold, and the harness forgets a
// `useMemo` across such a pass where React keeps it, so a fold that is a new object every time would never settle here.
vi.mock("../module-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../module-client")>();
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

const LOST = "The players in this match have changed, so what you entered was not saved. Check the names, then enter the score again.";
const UNSAVED = "The players in this match have changed, so your last action was not saved. Check the names before you go on.";
const OLD = { home: "11111111-1111-4111-8111-111111111111", away: "22222222-2222-4222-8222-222222222222" };
const NEW = { home: "33333333-3333-4333-8333-333333333333", away: OLD.away };
const side = (id: string): SideInfo => ({ id, name: id, members: [], lineup: [] });
const START: EventEnvelope = { id: "e-1", fixtureId: "fx-1", seq: 1, type: "core.start", payload: {}, recordedAt: "2026-12-07T10:00:00.000Z", recordedBy: null };
const settle = async () => {
  for (let i = 0; i < 60; i++) await new Promise<void>((r) => setTimeout(r, 0));
};

let n = 0;
const undo: (() => void)[] = [];
beforeEach(() => refresh.mockClear());
afterEach(() => {
  for (const f of undo.splice(0)) f();
});

/** The gate as the page mounts it, its report and reload handed to everything rendered after it (the harness renders one component at a time, so it routes
 *  no context). The gate's callbacks are the providers whose value is a function. */
function mountGate(home = NEW.home) {
  const island = renderIsland(PlayersChangedGate, { fixtureId: "fx-1", home, away: NEW.away, children: "THE PAD" });
  for (const provider of island.tree().filter((e) => isValidElement(e) && typeof propsOf(e).value === "function")) {
    const context = provider.type as unknown as { _currentValue: unknown };
    const before = context._currentValue;
    context._currentValue = propsOf(provider).value;
    undo.push(() => void (context._currentValue = before));
  }
  return {
    says: () => {
      const notice = island.tree().find((e) => propsOf(e)["data-testid"] === "players-changed");
      return notice === undefined ? null : textOf(propsOf(notice).children as ReactNode).replace("Got it", "").trim();
    },
  };
}

type Tap = { type: string; payload: unknown; sides?: typeof OLD };
/** The pad host on the NEW players, with `taps` left in its queue; every one is refused with `code` unless it was made for them. */
async function mountHost(sportKey: string, cfg: Record<string, unknown>, taps: Tap[], code = "FIXTURE_PLAYERS_CHANGED", status = 409) {
  const queueDbName = `host-${++n}`;
  for (const [i, t] of taps.entries()) {
    await enqueue(indexedDbQueueStore(queueDbName), { localId: `l${i}`, idempotencyKey: `k${i}`, type: t.type, payload: t.payload, expectedSeq: 1 + i, createdAt: START.recordedAt, attempts: 0, sides: t.sides ?? OLD });
  }
  const posts: AppendEventBody[] = [];
  const answer = (s: number, body: unknown) => new Response(JSON.stringify(body), { status: s });
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push(JSON.parse(String(init.body)) as AppendEventBody);
      return answer(status, { ok: false, error: { code, message: "SERVER ENGLISH" } });
    }
    if (String(input).endsWith("/state")) return answer(200, { ok: true, data: { status: "in_play", last_seq: 1, state: null, summary: null, outcome: null } });
    return answer(200, { ok: true, data: [] });
  }) as typeof fetch;
  const version = builtinModules.find((m) => m.key === sportKey)!.version;
  const sport = resolveModuleClient(sportKey, version);
  const props: PadHostV3Props = {
    module: sport, cfg: sport.configSchema.parse(cfg), stageKind: "americano", canOrganise: false, entrantNames: { home: "New", away: "Same" }, sideWords: {}, fixtureId: "fx-1",
    lineups: lineupPairFrom(side(NEW.home), side(NEW.away)), identity: { recordedBy: null, deviceLinkId: "dl-1" }, transport: deviceLinkTransport("dl_secret", { fetchFn }), entitlements: {},
    initialEvents: [START], queueDbName, skin: resolvePad(sportKey, (k) => k), auth: { kind: "device_link", token: "dl_secret" },
  };
  const island = renderIsland(PadHostV3, props);
  undo.push(() => island.unmount());
  await settle();
  return { posts, text: () => island.text() };
}
const BADMINTON = builtinModules.find((m) => m.key === "badminton")!;
const badminton = Object.values(BADMINTON.variants)[0] as Record<string, unknown>;
const carrom = Object.values(builtinModules.find((m) => m.key === "carrom")!.variants)[0] as Record<string, unknown>;
const generic = { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false };
const rally: Tap = { type: "badminton.rally", payload: { wonBy: OLD.home } };
const result: Tap = { type: "generic.result", payload: { p1Score: 21, p2Score: 15 } };

describe("a queued tap made for players who have gone", () => {
  // single-sport: badminton's rally names its entrant, generic's result names none. The two kinds of event there are.
  it.each([["badminton", badminton, rally], ["generic", generic, result]] as const)("%s: the lasting notice says it was not saved", async (sport, cfg, tap) => {
    const gate = mountGate();
    const pad = await mountHost(sport, cfg, [tap]);
    expect(pad.posts.map((p) => [p.type, p.sides]), "premise: sent as it was made, and refused").toEqual([[tap.type, OLD]]);
    expect(gate.says()).toBe(LOST);
  });

  it("and the pad's own line says the same, never that the tap was not valid", async () => {
    mountGate();
    const pad = await mountHost("badminton", badminton, [rally, { type: "badminton.rally", payload: { wonBy: OLD.away } }, rally]);
    expect(pad.posts.length).toBe(3);
    expect(pad.text()).toMatch(/3 entries were not recorded \([^)]+ ×3\)\. The players in this match have changed/);
  });

  it("an undo or a toss is said without asking for the score again; a score lost beside it is", async () => {
    const undone: Tap = { type: "core.void", payload: { event_id: "e-1" } };
    for (const [taps, says] of [[[undone], UNSAVED], [[{ type: "carrom.toss", payload: { wonBy: OLD.home, choice: "strike" } }], UNSAVED], [[result, undone], LOST]] as const) {
      const gate = mountGate();
      const sport = taps[0]!.type.startsWith("carrom") ? "carrom" : "generic";
      const pad = await mountHost(sport, sport === "generic" ? generic : carrom, [...taps]);
      expect([pad.posts.length, gate.says()]).toEqual([taps.length, says]);
    }
  });

  it("a tap refused because the match is gone asks the page once what has replaced it", async () => {
    const gate = mountGate();
    const pad = await mountHost("generic", generic, [{ ...result, sides: NEW }], "NOT_FOUND", 404);
    expect([pad.posts.length, refresh.mock.calls.length, gate.says()]).toEqual([1, 1, null]);
  });

  it("a tap made for players the page has already replaced is said, and asks for no page reload (M-7)", async () => {
    const gate = mountGate();
    await mountHost("generic", generic, [result, result, result]);
    expect([gate.says(), refresh.mock.calls.length]).toEqual([LOST, 0]);
  });

  it("another refusal raises no such notice", async () => {
    const gate = mountGate();
    const pad = await mountHost("generic", generic, [{ ...result, sides: NEW }], "ALREADY_DECIDED", 422);
    expect([pad.posts.length, gate.says(), refresh.mock.calls.length]).toEqual([1, null, 0]);
  });
});

describe("a lineup saved on another screen while this pad is open", () => {
  afterEach(() => vi.unstubAllGlobals());

  // single-sport: the push and the reload are the same for every sport; generic's pad is the smallest.
  it("the server's own lineup push reloads the page, every time; a score, finalize or schedule push does not", async () => {
    socket.handlers.clear();
    // The realtime token door: the one request the pad's live stream makes outside its transport.
    vi.stubGlobal("fetch", (async () => new Response(JSON.stringify({ ok: true, data: { token: "t", channel: "fixture:fx-1" } }))) as typeof fetch);
    mountGate();
    await mountHost("generic", generic, []);
    /** What Supabase delivers for a message the server sends (`fixtureMessage`, the producer `putLineup` uses). */
    const deliver = async (reason: FixtureUpdateReason) => {
      const sent = fixtureMessage("fx-1", reason);
      const handler = socket.handlers.get(`${sent.topic}|${sent.event}`);
      expect(handler, "premise: the pad listens on the server's topic and event").toBeDefined();
      handler!({ type: "broadcast", event: sent.event, payload: sent.payload });
      await settle();
    };
    for (const reason of ["event", "finalize", "schedule"] as const) await deliver(reason);
    expect(refresh).not.toHaveBeenCalled();
    await deliver("lineup");
    expect(refresh).toHaveBeenCalledTimes(1);
    // The other side's save, a moment later: never swallowed by the first one's reload.
    await deliver("lineup");
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
