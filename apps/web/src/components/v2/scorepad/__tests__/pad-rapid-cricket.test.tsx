// P0 (organiser report, staging): tapping runs quickly on the cricket pad - 6, 4, 1, 2, 0, 6 - recorded 6, 4, 2, 6, with two HTTP
// 422s and nothing on screen to say a ball was lost. Real pipeline, real queue, real cricket module on both sides: the pad's tiles
// build each ball from the state ON SCREEN (`buildTiles`, as the host does), and the stand-in server folds every ball with the real
// engine under the write path's strict fold, so a ball numbered from a stale screen is refused exactly as production refuses it.
// What varies is when the server answers: a read of the match's state is slower than the taps behind it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EngineError, foldMatchWithStoppage, type EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { resolveModuleClient } from "../module-client";
import { reconcile } from "../pipeline";
import type { AppendEventBody } from "../pipeline";
import { deviceLinkTransport } from "../transport";
import type { PadHostView } from "../v3/types";
import { buildTiles } from "../v3/skins/cricket";
import { cricketLineups } from "../v3/__tests__/_cricket-fold";
import { usePadPipeline, type UsePadPipelineParams, type UsePadPipelineResult } from "../use-pad-pipeline";

// --- an in-memory IndexedDB, as pad-lost-answer.test.tsx's: what queue-store.ts asks of one, transactions one after another ---
type Row = { idempotencyKey: string; _seqNo: number };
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
}

const CRICKET = builtinModules.find((m) => m.key === "cricket")!;
const mod = resolveModuleClient("cricket", CRICKET.version);
const CFG = mod.configSchema.parse({});
const LINEUPS = cricketLineups();
// The openers and the first bowler are asked, never defaulted (S2-4 Task 3): the scorer's picks, as the context strip holds them until the first ball.
const OPENERS = { striker: "H-1", nonStriker: "H-2", bowler: "A-11" };

interface LedgerRow {
  id: string;
  seq: number;
  type: string;
  payload: unknown;
  recorded_at: string;
  recorded_by: null;
  voids_event_id: string | null;
  device_link_id: string | null;
  idempotency_key?: string;
}
const ENV = (r: LedgerRow): EventEnvelope => ({ id: r.id, fixtureId: "fx-1", seq: r.seq, type: r.type, payload: r.payload, recordedAt: r.recorded_at, recordedBy: null });

/** The server: one seq at a time, a key written once, every ball folded by the real cricket module under the strict fold of the write path
 *  (`append-event.ts`: `strictFromSeq`), a refusal answered 422 and never written. A POST takes `postMs`; a read of the state or the events
 *  takes `readMs` and answers from the ledger AS IT STANDS WHEN IT ANSWERS - a read that left before a later tap landed comes back after it. */
function cricketServer({ postMs, readMs, signal = false, refuseAtSeq }: { postMs: number; readMs: number; signal?: boolean; refuseAtSeq?: number }) {
  const T0 = "2026-12-11T10:00:00.000Z";
  const ledger: LedgerRow[] = [{ id: "e-1", seq: 1, type: "core.start", payload: {}, recorded_at: T0, recorded_by: null, voids_event_id: null, device_link_id: null }];
  const byKey = new Map<string, LedgerRow>();
  const refused: { type: string; code: string; message: string; runs: unknown }[] = [];
  const hooks = { written: () => {} };
  const stateNow = () => foldMatchWithStoppage(mod, CFG, LINEUPS, ledger.map(ENV)).state;
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST") {
      await wait(postMs);
      const body = JSON.parse(String(init.body)) as AppendEventBody;
      let row = byKey.get(body.idempotency_key);
      if (row === undefined) {
        if (body.expected_seq !== ledger.length) {
          return answer(409, { ok: false, error: { code: "SEQ_CONFLICT", message: "conflict", current_seq: ledger.length } });
        }
        const seq = ledger.length + 1;
        if (seq === refuseAtSeq && refused.length === 0) {
          refused.push({ type: body.type, code: "INVALID_EVENT", message: "refused on purpose", runs: (body.payload as { runs?: unknown }).runs });
          return answer(422, { ok: false, error: { code: "INVALID_EVENT", message: "refused on purpose" } });
        }
        row = { id: `r-${seq}`, seq, type: body.type, payload: body.payload, recorded_at: T0, recorded_by: null, voids_event_id: null, device_link_id: "dl-1", idempotency_key: body.idempotency_key };
        try {
          foldMatchWithStoppage(mod, CFG, LINEUPS, [...ledger, row].map(ENV), { strictFromSeq: seq });
        } catch (err) {
          if (!EngineError.is(err)) throw err;
          refused.push({ type: body.type, code: err.code, message: err.message, runs: (body.payload as { runs?: unknown }).runs });
          return answer(422, { ok: false, error: { code: err.code, message: err.message } });
        }
        ledger.push(row);
        byKey.set(body.idempotency_key, row);
        if (signal) hooks.written();
      }
      return answer(201, { ok: true, data: { seq: row.seq, state_summary: null, outcome: null, status: "in_play", event_id: row.id } });
    }
    await wait(readMs);
    if (String(input).endsWith("/state")) {
      return answer(200, { ok: true, data: { status: "in_play", last_seq: ledger.length, state: stateNow(), summary: null, outcome: null } });
    }
    const since = Number(new URL(String(input), "http://x").searchParams.get("since_seq") ?? 0);
    return answer(200, { ok: true, data: ledger.filter((e) => e.seq > since) });
  }) as typeof fetch;
  const balls = () => ledger.filter((r) => r.type === "cricket.ball").map((r) => (r.payload as { runs: { bat: number } }).runs.bat);
  return { ledger, refused, hooks, fetchFn, balls, stateNow };
}

let n = 0;
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  installIndexedDb();
});
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(globalThis, "indexedDB", { value: undefined, configurable: true });
});

function mount(s: ReturnType<typeof cricketServer>, signal: boolean) {
  let latest!: UsePadPipelineResult;
  const params: UsePadPipelineParams = {
    fixtureId: "fx-1",
    module: mod,
    cfg: CFG,
    lineups: LINEUPS,
    identity: { recordedBy: null, deviceLinkId: "dl-1" },
    transport: deviceLinkTransport("dl_secret", { fetchFn: s.fetchFn }),
    initialEvents: [ENV(s.ledger[0]!)],
    auth: { kind: "device_link", token: "dl_secret" },
    queueDbName: `rapid-${++n}`,
    streamFetchFn: (async () => new Response(JSON.stringify({ ok: true, data: { token: "t", channel: "c" } }), { status: 200 })) as unknown as typeof fetch,
    // The channel signals every write, this pad's own too, as the product's does.
    streamConnector: { connect: (p) => ((s.hooks.written = signal ? () => void setTimeout(p.onSignal, 0) : () => {}), p.onStatus(true), { unsubscribe() {} }) },
  };
  const island = renderIsland((p: { p: UsePadPipelineParams }) => ((latest = usePadPipeline(p.p)), null), { p: params });
  let first = true;
  return {
    get current() {
      return latest;
    },
    /** One tap on a runs tile, built the way the host builds it: the skin's own tile over the state on screen right now. */
    tapRuns(runs: number) {
      const view = {
        cfg: CFG,
        state: latest.state,
        summary: latest.summary,
        phase: "live",
        band: 3,
        entitlements: {},
        personNames: {},
        events: latest.events,
        contextOverrides: first ? OPENERS : {},
        stageKind: null,
        canOrganise: true,
        entrantNames: {},
      } as unknown as PadHostView;
      first = false;
      const tile = buildTiles(view).find((t) => t.id === `run${runs}`);
      if (tile === undefined || !("event" in (tile.action ?? {}))) throw new Error(`no runs tile for ${runs}`);
      if (tile.disabled === true) throw new Error(`the ${runs} tile is disabled`);
      const { type, payload } = (tile.action as { event: { type: string; payload: unknown } }).event;
      void latest.submit(type, payload);
    },
    unmount: () => island.unmount(),
  };
}

// The taps and the server's latencies. Each schedule has a read answered AFTER the taps behind it landed (read slower than the gap) or
// BEFORE the POSTs it races (read faster than a POST): the organiser's venue wifi is any of them, and the bug is in the second.
const TAPS = [6, 4, 1, 2, 0, 6];
const SCHEDULES = [
  { name: "state read slower than the taps", postMs: 100, readMs: 350, gapMs: 60 },
  { name: "state read faster than a POST", postMs: 300, readMs: 100, gapMs: 100 },
  { name: "state read as slow as a POST", postMs: 300, readMs: 400, gapMs: 100 },
  { name: "a POST faster than the taps", postMs: 40, readMs: 120, gapMs: 200 },
];
let checked = 0;
afterEach(() => {
  // Anti-vacuity: a test that checked nothing (no ball sent, no key compared) proves nothing (TEST-STRATEGY).
  expect(checked, "the test checked something").toBeGreaterThan(0);
  checked = 0;
});
for (const signal of [false, true]) {
  for (const sched of SCHEDULES) {
    describe(`${signal ? "with" : "without"} the channel signalling each write, ${sched.name}`, () => {
      it("rapid runs 6, 4, 1, 2, 0, 6: every ball is recorded, in order, none refused, and the pad reads what the server holds", async () => {
        const s = cricketServer({ postMs: sched.postMs, readMs: sched.readMs, signal });
        const pad = mount(s, signal);
        await pass(1_000);
        for (const runs of TAPS) {
          pad.tapRuns(runs);
          await pass(sched.gapMs);
        }
        await pass(120_000);
        checked = s.ledger.length - 1;
        expect(s.refused, "the server refused no ball").toEqual([]);
        expect(s.balls(), "every ball tapped is on the server, in the order it was tapped").toEqual(TAPS);
        expect(pad.current.lastRejection, "nothing left on the pad to explain").toBeNull();
        expect(pad.current.queueDepth, "nothing waiting on the phone").toBe(0);
        const total = TAPS.reduce((a, b) => a + b, 0);
        expect((s.stateNow() as { innings: { runs: number }[] }).innings[0]!.runs, "premise: the server's own fold adds the taps up").toBe(total);
        expect(pad.current.state, "the pad shows what the server holds").toEqual(s.stateNow());
        pad.unmount();
      });
    });
  }
}

describe("a refused ball stays reported until the scorer dismisses it", () => {
  it("the next tap does not erase the refusal; only dismissing does", async () => {
    // The first write into slot 3 (the second ball) is refused on purpose, each tap landing before the next.
    const s = cricketServer({ postMs: 50, readMs: 50, refuseAtSeq: 3 });
    const pad = mount(s, false);
    await pass(1_000);
    pad.tapRuns(6);
    await pass(2_000);
    pad.tapRuns(4); // refused
    await pass(2_000);
    expect(s.refused.map((r) => r.runs), "the server refused the 4").toEqual([{ bat: 4 }]);
    expect(pad.current.lastRejection?.code, "the scorer is told").toBe("INVALID_EVENT");
    pad.tapRuns(1); // recorded
    await pass(2_000);
    checked = s.ledger.length - 1;
    expect(s.balls(), "the third tap was recorded: the refusal cost one ball, not the session").toEqual([6, 1]);
    expect(pad.current.lastRejection?.code, "a later tap does not erase the report of the lost ball").toBe("INVALID_EVENT");
    pad.current.dismissRejection();
    expect(pad.current.lastRejection, "the scorer dismissed it").toBeNull();
    pad.unmount();
  });
});

describe("the cricket fold against what the server holds", () => {
  it("reads a fold and its jsonb round trip as the same state: the pad does not 'diverge' on every ball", () => {
    // A real first ball, built by the skin's own tile over the state the engine folded for a started match.
    const started: EventEnvelope[] = [{ id: "e-1", fixtureId: "fx-1", seq: 1, type: "core.start", payload: {}, recordedAt: "2026-12-11T10:00:00.000Z", recordedBy: null }];
    const view = {
      cfg: CFG,
      state: foldMatchWithStoppage(mod, CFG, LINEUPS, started).state,
      summary: null,
      phase: "live",
      band: 3,
      entitlements: {},
      personNames: {},
      events: started,
      contextOverrides: OPENERS,
      stageKind: null,
      canOrganise: true,
      entrantNames: {},
    } as unknown as PadHostView;
    const tile = buildTiles(view).find((t) => t.id === "run4")!;
    const { type, payload } = (tile.action as { event: { type: string; payload: unknown } }).event;
    const local = foldMatchWithStoppage(mod, CFG, LINEUPS, [...started, { id: "e-2", fixtureId: "fx-1", seq: 2, type, payload, recordedAt: "2026-12-11T10:00:01.000Z", recordedBy: null }]).state;
    const wire = JSON.parse(JSON.stringify(local));
    // Anti-vacuity: the premise is a fold holding keys valued undefined, which the wire does not carry. None means this proves nothing.
    const undefinedKeys: string[] = [];
    const walk = (v: unknown, path: string): void => {
      if (v === undefined) undefinedKeys.push(path);
      else if (v !== null && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
    };
    walk(local, "state");
    checked = undefinedKeys.length;
    expect(undefinedKeys.length, `the cricket fold holds undefined-valued keys (${undefinedKeys.join(", ")})`).toBeGreaterThan(0);
    expect(JSON.stringify(wire)).toBe(JSON.stringify(local));
    expect(reconcile(local, wire).kind).toBe("match");
  });
});
