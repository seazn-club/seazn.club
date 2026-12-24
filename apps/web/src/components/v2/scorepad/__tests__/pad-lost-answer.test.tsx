// A tap whose ANSWER is lost: the server wrote it, a live read brings the row in while the tap is still queued, and the
// next tap is stamped "ledger tip + queue size", one past the ledger's end. That stamp has to be freed, or it and every
// tap behind it stay on the phone for good, reloads included. Real pipeline, queue and transport; stand-in server.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { SideInfo } from "@/components/v2/fixture-console";
import { resolveModuleClient } from "../module-client";
import type { AppendEventBody } from "../pipeline";
import { lineupPairFrom } from "../registry";
import { deviceLinkTransport } from "../transport";
import { usePadPipeline, type UsePadPipelineParams, type UsePadPipelineResult } from "../use-pad-pipeline";

type Row = { idempotencyKey: string; _seqNo: number };
/** One durable queue for the device, whatever name a pad opens it under: a "reload" opens it as a new page would. */
function installIndexedDb() {
  const rows = new Map<string, Row>();
  let tail: Promise<void> = Promise.resolve();
  const sorted = () => [...rows.values()].sort((a, b) => a._seqNo - b._seqNo);
  const transaction = () => {
    const before = tail;
    let finish!: () => void;
    tail = new Promise<void>((r) => (finish = r));
    let asked = 0;
    const request = <T,>(run: () => T) => {
      const req = { result: undefined as T | undefined, error: null, onsuccess: null as (() => void) | null };
      const mine = ++asked;
      void before.then(() => {
        req.result = structuredClone(run());
        req.onsuccess?.();
        setTimeout(() => {
          if (mine !== asked) return;
          finish();
          tx.oncomplete?.();
        }, 0);
      });
      return req;
    };
    const store = {
      index: () => ({ getAll: () => request(sorted), openCursor: () => request(() => (rows.size === 0 ? null : { value: sorted().at(-1) })) }),
      get: (key: string) => request(() => rows.get(key)),
      put: (row: Row) => request(() => void rows.set(row.idempotencyKey, structuredClone(row))),
      delete: (key: string) => request(() => void rows.delete(key)),
      clear: () => request(() => rows.clear()),
    };
    const tx = { error: null, oncomplete: null as (() => void) | null, objectStore: () => store };
    return tx;
  };
  const open = () => {
    const req = { result: { transaction, close() {}, onversionchange: null }, error: null, onsuccess: null as (() => void) | null };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  };
  Object.defineProperty(globalThis, "indexedDB", { value: { open }, configurable: true });
  return () => sorted() as unknown as { idempotencyKey: string; expectedSeq: number; attempts: number; payload: { text: string } }[];
}

const side = (id: string): SideInfo => ({ id, name: id, members: [], lineup: [] });
// single-sport: generic - the queue does not depend on the sport, and a note is valid in every phase.
const generic = resolveModuleClient("generic", builtinModules.find((m) => m.key === "generic")!.version);
const CFG = generic.configSchema.parse({ resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false });
const START: EventEnvelope = { id: "e-1", fixtureId: "fx-1", seq: 1, type: "core.start", payload: {}, recordedAt: "2026-12-07T10:00:00.000Z", recordedBy: null };

/** The server: one seq at a time, a key written once and answered again. `breakNext`: the next POST is written and its answer lost. */
function server({ keys = false } = {}) {
  const ledger = [{ id: "e-1", seq: 1, type: "core.start", payload: {} as unknown, recorded_at: START.recordedAt, recorded_by: null, voids_event_id: null, device_link_id: null as string | null }];
  const byKey = new Map<string, (typeof ledger)[0]>();
  const state = { breakNext: false, written: () => {} };
  const posts: string[] = [];
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    await new Promise((r) => setTimeout(r, 0));
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as AppendEventBody;
      const text = (body.payload as { text: string }).text;
      let row = byKey.get(body.idempotency_key);
      if (row === undefined) {
        if (body.expected_seq !== ledger.length) {
          posts.push(`${text}@${body.expected_seq} 409`);
          return answer(409, { ok: false, error: { code: "SEQ_CONFLICT", message: "conflict", current_seq: ledger.length } });
        }
        row = { ...ledger[0]!, id: `r-${ledger.length + 1}`, seq: ledger.length + 1, type: body.type, payload: body.payload, device_link_id: "dl-1", ...(keys ? { idempotency_key: body.idempotency_key } : {}) };
        ledger.push(row);
        byKey.set(body.idempotency_key, row);
        state.written();
      }
      if (state.breakNext) {
        state.breakNext = false;
        posts.push(`${text}@${body.expected_seq} written, answer lost`);
        throw new TypeError("connection reset");
      }
      posts.push(`${text}@${body.expected_seq} 201`);
      return answer(201, { ok: true, data: { seq: row.seq, state_summary: null, outcome: null, status: "in_play", event_id: row.id } });
    }
    if (String(input).endsWith("/state")) return answer(200, { ok: true, data: { status: "in_play", last_seq: ledger.length, state: null, summary: null, outcome: null } });
    const since = Number(new URL(String(input), "http://x").searchParams.get("since_seq") ?? 0);
    return answer(200, { ok: true, data: ledger.filter((e) => e.seq > since) });
  }) as typeof fetch;
  return { ledger, posts, state, fetchFn, notes: () => ledger.slice(1).map((r) => (r.payload as { text: string }).text) };
}

function mount(s: ReturnType<typeof server>, name: string, live: "realtime" | "polling", initialEvents: EventEnvelope[]) {
  let latest!: UsePadPipelineResult;
  const params: UsePadPipelineParams = {
    fixtureId: "fx-1", module: generic, cfg: CFG, lineups: lineupPairFrom(side("h"), side("a")), identity: { recordedBy: null, deviceLinkId: "dl-1" },
    transport: deviceLinkTransport("dl_secret", { fetchFn: s.fetchFn }), initialEvents, auth: { kind: "device_link", token: "dl_secret" }, queueDbName: name,
    streamFetchFn: (async () =>
      live === "realtime"
        ? new Response(JSON.stringify({ ok: true, data: { token: "t", channel: "c" } }), { status: 200 })
        : new Response(JSON.stringify({ ok: false, error: { code: "FORBIDDEN", message: "plan" } }), { status: 403 })) as unknown as typeof fetch,
    // The channel signals every write, this pad's own too, as the product's does.
    streamConnector: { connect: (p) => ((s.state.written = () => void setTimeout(p.onSignal, 0)), p.onStatus(true), { unsubscribe() {} }) },
  };
  const island = renderIsland((p: { p: UsePadPipelineParams }) => ((latest = usePadPipeline(p.p)), null), { p: params });
  return { get current() { return latest; }, note: (text: string) => latest.submit("core.note", { text }), unmount: () => island.unmount() };
}

let queued: ReturnType<typeof installIndexedDb>;
let n = 0;
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  queued = installIndexedDb();
});
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(globalThis, "indexedDB", { value: undefined, configurable: true });
});

// `firstTapAt`: ms after the pad opened. A poll comes every 15 s and the resend 5 s after the break, so 12 s puts a poll between the two.
// `bPosts`: what the second tap asked for. The first two rows must over-stamp (@3, then freed); the last, with no live read in between, is the control.
for (const [live, firstTapAt, nextTapAfter, bPosts] of [
  ["realtime", 1_000, 1_000, ["b@3 409", "b@2 201"]],
  ["polling", 12_000, 4_000, ["b@3 409", "b@2 201"]],
  ["polling", 1_000, 1_000, ["b@2 201"]],
] as const) {
  it(`${live}, first tap ${firstTapAt} ms in, next one ${nextTapAfter} ms later: both are saved, once, in order`, async () => {
    const s = server();
    const pad = mount(s, `lost-${++n}`, live, [START]);
    await pass(firstTapAt);
    s.state.breakNext = true;
    void pad.note("a");
    await pass(nextTapAfter);
    expect([s.posts, s.notes(), queued().length], "premise: written, its answer lost, still queued, not resent yet").toEqual([["a@1 written, answer lost"], ["a"], 1]);
    void pad.note("b");
    await pass(180_000);
    expect(s.posts.filter((p) => p.startsWith("b@")), "what the second tap asked for").toEqual(bPosts);
    const onPad = { posts: s.posts.slice(0, 4), saved: s.notes(), queued: queued().map((e) => `${e.payload.text}@${e.expectedSeq}`) };
    pad.unmount();
    const again = mount(s, `lost-${++n}`, live, s.ledger.map((r) => ({ id: r.id, fixtureId: "fx-1", seq: r.seq, type: r.type, payload: r.payload, recordedAt: r.recorded_at, recordedBy: null })));
    await pass(180_000);
    const afterReload = { saved: s.notes(), queued: queued().map((e) => `${e.payload.text}@${e.expectedSeq}`) };
    again.unmount();
    expect({ onPad: { saved: onPad.saved, queued: onPad.queued }, afterReload }, JSON.stringify({ onPad, afterReload })).toEqual({ onPad: { saved: ["a", "b"], queued: [] }, afterReload: { saved: ["a", "b"], queued: [] } });
  });
}

// A server that sends each row's key: the live read tells the pad its queued tap has landed.
for (const [live, firstTapAt, nextTapAfter] of [["realtime", 1_000, 1_000], ["polling", 12_000, 4_000]] as const) {
  it(`${live}, rows carry their key: the landed tap shows once and the next one is stamped right`, async () => {
    const s = server({ keys: true });
    const pad = mount(s, `keyed-${++n}`, live, [START]);
    await pass(firstTapAt);
    s.state.breakNext = true;
    void pad.note("a");
    await pass(nextTapAfter);
    const shown = () => pad.current.events.filter((e) => e.type === "core.note").map((e) => (e.payload as { text: string }).text);
    expect([s.notes(), queued().length], "premise: written, still queued").toEqual([["a"], 1]);
    expect(shown(), "once, not twice, while it is still queued").toEqual(["a"]);
    expect(pad.current.ownEventIds.has(s.ledger[1]!.id), "and still this pad's own").toBe(true);
    expect(pad.current.serverIds.get(queued()[0]!.idempotencyKey), "whoever knew it by its first id finds it").toBe(s.ledger[1]!.id);
    // The stand-in stamps every row with the start's old time; an own row keeps the device's, which the shared clock reads.
    const landed = pad.current.events.find((e) => e.id === s.ledger[1]!.id);
    expect(landed?.recordedAt, "the device's time, not the server's").not.toBe(s.ledger[1]!.recorded_at);
    void pad.note("b");
    await pass(180_000);
    expect(s.posts.filter((p) => p.startsWith("b@")), "stamped right the first time").toEqual(["b@2 201"]);
    expect([s.notes(), shown(), queued().length]).toEqual([["a", "b"], ["a", "b"], 0]);
    pad.unmount();
  });
}
