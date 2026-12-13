// W7a app PR B, fix round 4 (item 7): the pad's half of `sides`. A tap says which two entrants it was made for, at the tap and for ever: a queued tap is
// sent with the players the scorer saw, so the server refuses it once they no longer play the match, and the pad drops it and says so. The server's
// half, against the real route, is players-changed-db.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { SideInfo } from "@/components/v2/fixture-console";
import { resolveModuleClient } from "../module-client";
import type { AppendEventBody } from "../pipeline";
import type { QueueStore } from "../queue-store";
import { peekInOrder, releaseHeld } from "../queue";
import { lineupPairFrom } from "../registry";
import { deviceLinkTransport, type PadTransport } from "../transport";
import type { OwnIdentity, PendingEvent } from "../types";
import { usePadPipeline, type UsePadPipelineParams, type UsePadPipelineResult } from "../use-pad-pipeline";
import { PadHostV3, type PadHostV3Props } from "../v3/pad-host";
import { resolvePad } from "../v3/registry";

const seams = vi.hoisted(() => ({ stores: new Map<string, unknown>(), reports: [] as { lost: boolean }[], params: null as unknown }));
vi.mock("../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../queue-store")>();
  return {
    ...actual,
    indexedDbQueueStore: (dbName: string) => {
      if (!seams.stores.has(dbName)) seams.stores.set(dbName, actual.memoryQueueStore());
      return seams.stores.get(dbName);
    },
  };
});
// The real hook; `params` is what the pad host handed it.
vi.mock("../use-pad-pipeline", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../use-pad-pipeline")>();
  return {
    ...actual,
    usePadPipeline: (p: UsePadPipelineParams) => {
      seams.params = p;
      return actual.usePadPipeline(p);
    },
  };
});
const report = vi.hoisted(() => (what: { lost: boolean }) => void seams.reports.push(what));
// The host also asks the gate for a reload (a lineup saved elsewhere); nothing here sends that push.
vi.mock("@/components/v2/players-changed-gate", () => ({ useReportPlayersChanged: () => report, useReloadMatch: () => () => {} }));

beforeEach(() => {
  seams.stores.clear();
  seams.reports.length = 0;
});

const ME: OwnIdentity = { recordedBy: null, deviceLinkId: "dl-1" };
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise<void>((r) => setTimeout(r, 0));
};
const side = (id: string): SideInfo => ({ id, name: id, members: [], lineup: [] });
const OLD = { home: "11111111-1111-4111-8111-111111111111", away: "22222222-2222-4222-8222-222222222222" };
const NEW = { home: "33333333-3333-4333-8333-333333333333", away: OLD.away };
const pair = (s: typeof OLD) => lineupPairFrom(side(s.home), side(s.away));

// single-sport: generic - the sport whose result names a side and no entrant, so nothing but `sides` can tell a stale one.
const GENERIC = builtinModules.find((m) => m.key === "generic")!;
const generic = resolveModuleClient("generic", GENERIC.version);
const CFG = generic.configSchema.parse({ resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false });
const START: EventEnvelope = { id: "e-1", fixtureId: "fx-1", seq: 1, type: "core.start", payload: {}, recordedAt: "2026-12-07T10:00:00.000Z", recordedBy: null };
const RESULT = { p1Score: 21, p2Score: 15 };

/** The real device-link transport over a wire that is down, takes the write, or answers what the door answers when `sides` are not `now`. */
function wire(now: () => typeof OLD | "down") {
  const posts: AppendEventBody[] = [];
  const ledger: Record<string, unknown>[] = [{ id: "e-1", seq: 1, type: "core.start", payload: {}, recorded_at: START.recordedAt, recorded_by: null, voids_event_id: null, device_link_id: null }];
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const at = now();
    if (at === "down") throw new TypeError("offline");
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as AppendEventBody;
      posts.push(body);
      if (JSON.stringify(body.sides) !== JSON.stringify(at)) {
        return answer(409, { ok: false, error: { code: "FIXTURE_PLAYERS_CHANGED", message: "SERVER ENGLISH" } });
      }
      const seq = ledger.length + 1;
      ledger.push({ ...ledger[0], id: `r-${seq}`, seq, type: body.type, payload: body.payload, device_link_id: "dl-1" });
      return answer(201, { ok: true, data: { seq, state_summary: null, outcome: null, status: "in_play", event_id: `r-${seq}` } });
    }
    if (String(input).endsWith("/state")) return answer(200, { ok: true, data: { status: "in_play", last_seq: ledger.length, state: null, summary: null, outcome: null } });
    const since = Number(new URL(String(input), "http://x").searchParams.get("since_seq") ?? 0);
    return answer(200, { ok: true, data: ledger.filter((e) => Number(e.seq) > since) });
  }) as typeof fetch;
  return { posts, transport: deviceLinkTransport("dl_secret", { fetchFn: fn }) };
}

function mountPipeline(transport: PadTransport, sides: typeof OLD | undefined) {
  let latest!: UsePadPipelineResult;
  const params: UsePadPipelineParams = {
    fixtureId: "fx-1", module: generic, cfg: CFG, lineups: pair(sides ?? OLD), identity: ME, transport, initialEvents: [START], sides,
    auth: { kind: "device_link", token: "dl_secret" },
    streamFetchFn: (async () => new Response(JSON.stringify({ ok: true, data: { token: "t", channel: "c" } }), { status: 200 })) as unknown as typeof fetch,
    streamConnector: { connect: (p) => (p.onStatus(true), { unsubscribe() {} }) },
    queueDbName: "q",
  };
  const island = renderIsland((p: { p: UsePadPipelineParams }) => ((latest = usePadPipeline(p.p)), null), { p: params });
  return { get current() { return latest; }, unmount: () => island.unmount() };
}

describe("every tap says who it was made for", () => {
  it("a plain tap, a held one, and both halves of a Correct", async () => {
    const w = wire(() => OLD);
    const pad = mountPipeline(w.transport, OLD);
    await settle();
    await pad.current.submit("core.note", { text: "a" });
    await settle();
    const held = await pad.current.submitHeld("core.note", { text: "b" }, 60_000, () => undefined);
    await releaseHeld(pad.current.queueStore, held!.heldId);
    await pad.current.retryDrain();
    await settle();
    expect(w.posts.map((p) => [p.type, p.sides])).toEqual([["core.note", OLD], ["core.note", OLD]]);
    await pad.current.submitCorrection("core.note", { text: "c" }, "r-2", 60_000, () => undefined);
    const queued = await peekInOrder(pad.current.queueStore);
    expect(queued.map((e) => e.sides), "the replacement and the void bound to it").toEqual([OLD, OLD]);
    pad.unmount();
  });

  it("a pad that was told no sides sends none", async () => {
    const w = wire(() => OLD);
    const pad = mountPipeline(w.transport, undefined);
    await pad.current.submit("core.note", { text: "a" });
    await settle();
    expect([w.posts.length, Object.hasOwn(w.posts[0]!, "sides")]).toEqual([1, false]);
    pad.unmount();
  });
});

describe("the taps of an offline queue, once the match has other players", () => {
  it("are refused one by one as they were made and dropped; the next tap is for the new ones", async () => {
    // Offline on the old pair: two taps wait.
    let now: typeof OLD | "down" = "down";
    const w = wire(() => now);
    const first = mountPipeline(w.transport, OLD);
    await settle();
    await first.current.submit("core.note", { text: "a" });
    await first.current.submit("generic.result", RESULT);
    await settle();
    expect([first.current.queueDepth, w.posts.length], "premise: both wait, none sent").toEqual([2, 0]);
    first.unmount();

    // Back online on a page that shows the new pair: its pad resumes the same queue.
    now = NEW;
    const second = mountPipeline(w.transport, NEW);
    await settle();
    expect(w.posts.map((p) => [p.type, p.sides]), "each sent once, for the players it was made for").toEqual([["core.note", OLD], ["generic.result", OLD]]);
    expect(await peekInOrder(seams.stores.get("q") as QueueStore), "dropped, never sent again").toEqual([]);
    expect([second.current.lastRejection?.code, second.current.events.map((e) => e.type)], "said, and off the screen").toEqual(["FIXTURE_PLAYERS_CHANGED", ["core.start"]]);
    await second.current.submit("core.note", { text: "b" });
    await settle();
    // P0 (2026-12): the refusal of the two dropped taps stays up through the new tap - it is the only word that they were lost - until dismissed.
    expect([w.posts.length, w.posts.at(-1)!.sides, second.current.queueDepth, second.current.lastRejection?.code]).toEqual([3, NEW, 0, "FIXTURE_PLAYERS_CHANGED"]);
    second.current.dismissRejection();
    expect(second.current.lastRejection).toBeNull();
    second.unmount();
  });
});

describe("the pad host", () => {
  const host = () =>
    renderIsland(PadHostV3, {
      module: generic, cfg: CFG, stageKind: "americano", canOrganise: false, entrantNames: { home: "New", away: "Same" }, sideWords: {}, fixtureId: "fx-1",
      lineups: pair(NEW), identity: ME, transport: wire(() => NEW).transport, entitlements: {}, initialEvents: [START], queueDbName: "host",
      skin: resolvePad("generic", (k) => k), auth: { kind: "device_link", token: "dl_secret" },
    } satisfies PadHostV3Props);

  it("hands its taps the two entrants it shows, and says a tap refused for other players was lost; another refusal is not that", () => {
    host();
    expect([(seams.params as UsePadPipelineParams).sides, seams.reports]).toEqual([NEW, []]);
    const SIDES_OF_THE_TAP = { home: "x", away: "y" };
    // The drain's own word for it; the whole way from a queued tap to the notice is players-changed-host.test.tsx.
    const refused = (code: string) => (seams.params as UsePadPipelineParams).onRefused!({ code, event: { type: "generic.result", sides: SIDES_OF_THE_TAP } as PendingEvent });
    refused("FIXTURE_RULES_CHANGED");
    expect(seams.reports).toEqual([]);
    refused("FIXTURE_PLAYERS_CHANGED");
    expect(seams.reports).toEqual([{ lost: true, gone: false, madeFor: SIDES_OF_THE_TAP }]);
  });
});
