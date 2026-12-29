// W7a app PR B, pad gate review I-1: a page that loads a match's new players puts a NEW pad on it while the old pad may still be sending. Both work on
// one queue, so the old one hands it over: one drain at a time, and once it settles the pad shows what the server has plus what is still queued.
// The real queue store runs here, over a small in-memory IndexedDB (node has none): two pads on a page share it as they do in a browser.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { t } from "@/lib/i18n-runtime";
import { messages } from "@/lib/messages";
import type { SideInfo } from "@/components/v2/fixture-console";
import { resolveModuleClient } from "../module-client";
import type { AppendEventBody } from "../pipeline";
import { releaseHeld } from "../queue";
import { indexedDbQueueStore } from "../queue-store";
import { lineupPairFrom } from "../registry";
import { deviceLinkTransport } from "../transport";
import { refusalText } from "../refusal-copy";
import type { OwnIdentity, PendingEvent } from "../types";
import { elapsedOf, latestClockAnchor, reconcileClock } from "../v3/clock";
import { usePadPipeline, type UsePadPipelineParams, type UsePadPipelineResult } from "../use-pad-pipeline";

// --- an in-memory IndexedDB: what queue-store.ts asks of one, transactions strictly one after another as IndexedDB runs overlapping writes ---
type Row = { idempotencyKey: string; _seqNo: number };
function installIndexedDb() {
  const opened: string[] = [];
  const dbs = new Map<string, { rows: Map<string, Row>; tail: Promise<void> }>();
  const open = (name: string) => {
    opened.push(name);
    if (!dbs.has(name)) dbs.set(name, { rows: new Map(), tail: Promise.resolve() });
    const data = dbs.get(name)!;
    const transaction = () => {
      const before = data.tail;
      let finish!: () => void;
      data.tail = new Promise<void>((r) => (finish = r));
      const tx = { error: null, oncomplete: null as (() => void) | null, objectStore: () => store };
      let asked = 0;
      const request = <T,>(run: () => T) => {
        const req = { result: undefined as T | undefined, error: null, onsuccess: null as (() => void) | null };
        const mine = ++asked;
        void before.then(() => {
          req.result = structuredClone(run());
          req.onsuccess?.();
          // Complete once a whole turn has passed with nothing more asked of it.
          setTimeout(() => {
            if (mine !== asked) return;
            finish();
            tx.oncomplete?.();
          }, 0);
        });
        return req;
      };
      const sorted = () => [...data.rows.values()].sort((a, b) => a._seqNo - b._seqNo);
      const store = {
        index: () => ({
          getAll: () => request(sorted),
          openCursor: () => request(() => (data.rows.size === 0 ? null : { value: sorted().at(-1) })),
        }),
        get: (key: string) => request(() => data.rows.get(key)),
        put: (row: Row) => request(() => void data.rows.set(row.idempotencyKey, structuredClone(row))),
        delete: (key: string) => request(() => void data.rows.delete(key)),
        clear: () => request(() => data.rows.clear()),
      };
      return tx;
    };
    const req = { result: { transaction, close() {}, onversionchange: null }, error: null, onsuccess: null as (() => void) | null };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  };
  Object.defineProperty(globalThis, "indexedDB", { value: { open }, configurable: true });
  return { opened };
}

let idb: ReturnType<typeof installIndexedDb>;
let n = 0;
let dbName = "";
const mounted: { unmount: () => void }[] = [];
beforeEach(() => {
  idb = installIndexedDb();
  dbName = `hand-over-${++n}`;
});
afterEach(() => {
  for (const m of mounted.splice(0)) m.unmount();
  Object.defineProperty(globalThis, "indexedDB", { value: undefined, configurable: true });
});

const turn = () => new Promise<void>((r) => setTimeout(r, 0));
const settle = async (turns = 120) => {
  for (let i = 0; i < turns; i++) await turn();
};
const queue = () => indexedDbQueueStore(dbName).list();

const ME: OwnIdentity = { recordedBy: null, deviceLinkId: "dl-1" };
const OLD = { home: "11111111-1111-4111-8111-111111111111", away: "22222222-2222-4222-8222-222222222222" };
const NEW = { home: "33333333-3333-4333-8333-333333333333", away: OLD.away };
type Sides = typeof OLD;
const side = (id: string): SideInfo => ({ id, name: id, members: [], lineup: [] });
// single-sport: generic - its notes name no entrant, so only `sides` tells a stale one and every fold below is valid.
const GENERIC = builtinModules.find((m) => m.key === "generic")!;
const generic = resolveModuleClient("generic", GENERIC.version);
const CFG = generic.configSchema.parse({ resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false });
const START: EventEnvelope = { id: "e-1", fixtureId: "fx-1", seq: 1, type: "core.start", payload: {}, recordedAt: "2026-12-07T10:00:00.000Z", recordedBy: null };

interface LedgerRow { id: string; seq: number; type: string; payload: unknown; recorded_at: string; recorded_by: null; voids_event_id: string | null; device_link_id: string | null }

/** The door, as the server's: one seq at a time, a key answered twice written once, other players refused. A POST waits on `gate` when one is set. */
function door(sides: Sides) {
  const ledger: LedgerRow[] = [{ id: "e-1", seq: 1, type: "core.start", payload: {}, recorded_at: START.recordedAt, recorded_by: null, voids_event_id: null, device_link_id: null }];
  const posts: AppendEventBody[] = [];
  /** `aheadMs`: the server's clock minus this device's, as its rows and its `Date` header say it. Null: neither says anything of it. */
  const state = { sides, down: false, ended: false, code: "LINK_REVOKED", gates: [] as Promise<void>[], open: 0, most: 0, aheadMs: null as number | null };
  const serverNow = () => (state.aheadMs === null ? null : new Date(Date.now() + state.aheadMs));
  const byKey = new Map<string, LedgerRow>();
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: state.aheadMs === null ? {} : { date: serverNow()!.toUTCString() } });
  const refuse = (status: number, code: string, extra = {}) => answer(status, { ok: false, error: { code, message: "SERVER ENGLISH", ...extra } });
  const append = (type: string, payload: unknown, device: string | null): LedgerRow => {
    const seq = ledger.length + 1;
    const voids = type === "core.void" ? (payload as { event_id: string }).event_id : null;
    const row = { id: `r-${seq}`, seq, type, payload: voids === null ? payload : {}, recorded_at: serverNow()?.toISOString() ?? START.recordedAt, recorded_by: null, voids_event_id: voids, device_link_id: device };
    ledger.push(row);
    return row;
  };
  const post = async (body: AppendEventBody): Promise<Response> => {
    posts.push(body);
    state.most = Math.max(state.most, ++state.open);
    try {
      await (state.gates.shift() ?? turn());
      if (state.down) throw new TypeError("offline");
      if (state.ended) return refuse(401, state.code);
      const again = byKey.get(body.idempotency_key);
      const ok = (row: LedgerRow) => answer(201, { ok: true, data: { seq: row.seq, state_summary: null, outcome: null, status: "in_play", event_id: row.id } });
      if (again !== undefined) return ok(again);
      if (body.expected_seq < 0) return refuse(422, "VALIDATION");
      if (JSON.stringify(body.sides) !== JSON.stringify(state.sides)) return refuse(409, "FIXTURE_PLAYERS_CHANGED");
      if (body.expected_seq !== ledger.length) return refuse(409, "SEQ_CONFLICT", { current_seq: ledger.length });
      if (body.type === "core.void" && !ledger.some((r) => r.id === (body.payload as { event_id: string }).event_id)) return refuse(422, "INVALID_EVENT");
      const row = append(body.type, body.payload, "dl-1");
      byKey.set(body.idempotency_key, row);
      return ok(row);
    } finally {
      state.open -= 1;
    }
  };
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST") return post(JSON.parse(String(init.body)) as AppendEventBody);
    await turn();
    if (state.down) throw new TypeError("offline");
    if (String(input).endsWith("/state")) return answer(200, { ok: true, data: { status: "in_play", last_seq: ledger.length, state: null, summary: null, outcome: null } });
    const since = Number(new URL(String(input), "http://x").searchParams.get("since_seq") ?? 0);
    return answer(200, { ok: true, data: ledger.filter((e) => e.seq > since) });
  }) as typeof fetch;
  const transport = deviceLinkTransport("dl_secret", { fetchFn });
  return { ledger, posts, state, transport, foreign: (text: string) => append("core.note", { text }, null), notes: () => ledger.filter((r) => r.type === "core.note").map((r) => (r.payload as { text: string }).text) };
}
type Door = ReturnType<typeof door>;
/** The next POST waits for the returned call. */
function hold(d: Door): () => void {
  let go!: () => void;
  d.state.gates.push(new Promise<void>((r) => (go = r)));
  return go;
}

function mount(d: Door, sides: Sides, initialEvents: EventEnvelope[] = [START], sport: Pick<UsePadPipelineParams, "module" | "cfg" | "addsTo" | "onRefused"> = { module: generic, cfg: CFG }) {
  let latest!: UsePadPipelineResult;
  const params: UsePadPipelineParams = {
    fixtureId: "fx-1", ...sport, lineups: lineupPairFrom(side(sides.home), side(sides.away)), identity: ME, transport: d.transport, initialEvents, sides,
    auth: { kind: "device_link", token: "dl_secret" },
    streamFetchFn: (async () => new Response(JSON.stringify({ ok: true, data: { token: "t", channel: "c" } }), { status: 200 })) as unknown as typeof fetch,
    streamConnector: { connect: (p) => (p.onStatus(true), { unsubscribe() {} }) },
    queueDbName: dbName,
  };
  const island = renderIsland((p: { p: UsePadPipelineParams }) => ((latest = usePadPipeline(p.p)), null), { p: params });
  let gone = false;
  const pad = {
    get current() { return latest; },
    note: (text: string) => latest.submit("core.note", { text }),
    shown: () => latest.events.map((e) => (e.type === "core.note" ? (e.payload as { text: string }).text : e.type)),
    unmount: () => { if (!gone) island.unmount(); gone = true; },
  };
  mounted.push(pad);
  return pad;
}

/** An old pad with its taps queued, the first on the wire; then the page puts a new pad in its place. */
async function remountMidSend(d: Door, next: Sides, taps = ["a", "b", "c"]) {
  const answerFirst = hold(d);
  const old = mount(d, OLD);
  await settle(20);
  for (const t of taps) void old.note(t);
  await settle(40);
  expect([d.posts.length, (await queue()).length], "premise: the first tap is on the wire, all are queued").toEqual([1, taps.length]);
  old.unmount();
  const pad = mount(d, next);
  return { pad, answerFirst };
}

describe("a pad that replaces one still sending", () => {
  it("sends each leftover once, one at a time, and shows none of the ones refused", async () => {
    const d = door(NEW);
    const { pad, answerFirst } = await remountMidSend(d, NEW);
    await settle(40);
    expect(pad.shown(), "the leftovers show while they wait").toEqual(["core.start", "a", "b", "c"]);
    answerFirst();
    await settle();
    expect(d.posts.map((p) => (p.payload as { text: string }).text)).toEqual(["a", "b", "c"]);
    expect(d.state.most, "never two on the wire").toBe(1);
    expect([pad.shown(), pad.current.queueDepth, await queue()]).toEqual([["core.start"], 0, []]);
    expect(pad.current.lastRejection?.code).toBe("FIXTURE_PLAYERS_CHANGED");
    expect(pad.current.lastRejection?.lost, "the one the old pad sent too").toEqual(["a", "b", "c"].map((text) => ({ type: "core.note", payload: { text } })));
  });

  it("a tap kept when the link ended is not recorded for the players that have come since", async () => {
    const d = door(OLD);
    d.state.down = true;
    const first = mount(d, OLD);
    await settle(20);
    void first.note("a");
    await settle(40);
    first.unmount();
    Object.assign(d.state, { down: false, ended: true });
    const kept = mount(d, OLD);
    await settle();
    expect([d.posts.length, (await queue()).length, kept.current.lastRejection], "rig: tried again, and kept").toEqual([2, 1, null]);
    kept.unmount();
    Object.assign(d.state, { ended: false, sides: NEW });
    const pad = mount(d, NEW);
    await settle();
    expect([d.posts.length, d.notes(), pad.shown(), pad.current.lastRejection?.code, await queue()]).toEqual([3, [], ["core.start"], "FIXTURE_PLAYERS_CHANGED", []]);
  });

  // The link or the session had ended at the entry's first send, so it stayed on the device. The players it was made for have gone since.
  describe.each(["LINK_REVOKED", "LINK_EXPIRED", "LINK_INVALID", "UNAUTHENTICATED"])("new players, and an entry whose first send met %s", (code) => {
    /** The old pad, and an end that its next send meets. */
    const atTheEnd = async () => {
      const d = door(OLD);
      const old = mount(d, OLD);
      await settle(20);
      return { d, old, end: () => void Object.assign(d.state, { ended: true, code }) };
    };
    /** The pad that may score the match, for the new players. */
    const forTheNew = async (d: Door, old: { unmount: () => void }) => {
      old.unmount();
      await settle();
      Object.assign(d.state, { ended: false, sides: NEW });
      return mount(d, NEW);
    };
    const waiting = async () => (await queue()).map((entry) => [(entry.payload as { text?: string }).text ?? entry.type, entry.sides]);

    it.each([[["a"]], [["a", "b", "c"]]])("%j: kept, then refused for them and said, and their own tap is recorded", async (taps) => {
      const { d, old, end } = await atTheEnd();
      end();
      for (const text of taps) void old.note(text);
      await settle();
      expect(await waiting(), "rig: kept").toEqual(taps.map((text) => [text, OLD]));
      const answer = hold(d);
      const pad = await forTheNew(d, old);
      await settle(40);
      void pad.note("new");
      await settle(20);
      answer();
      await settle();
      expect([d.notes(), pad.shown(), pad.current.queueDepth, await queue()]).toEqual([["new"], ["core.start", "new"], 0, []]);
      expect(pad.current.lastRejection).toMatchObject({ code: "FIXTURE_PLAYERS_CHANGED", lost: taps.map((text) => ({ type: "core.note", payload: { text } })) });
    });

    it.each(["when the link ended", "still when they came"])("on hold %s", async (until) => {
      const { d, old, end } = await atTheEnd();
      end();
      const held = await old.current.submitHeld("core.note", { text: "a" }, 60_000, () => void old.current.retryDrain());
      if (until === "when the link ended") await releaseHeld(old.current.queueStore, held!.heldId);
      const pad = await forTheNew(d, old);
      await settle();
      if (until !== "when the link ended") {
        await releaseHeld(pad.current.queueStore, held!.heldId);
        await pad.current.retryDrain();
        await settle();
      }
      expect([d.notes(), pad.shown(), pad.current.lastRejection?.code, await queue()]).toEqual([[], ["core.start"], "FIXTURE_PLAYERS_CHANGED", []]);
    });

    it("its answer still out when they came", async () => {
      const { d, old, end } = await atTheEnd();
      const answer = hold(d);
      for (const text of ["a", "b"]) void old.note(text);
      await settle(40);
      expect(d.posts.length, "rig: on its way").toBe(1);
      old.unmount();
      const pad = mount(d, NEW);
      end();
      answer();
      await settle();
      expect(await waiting(), "rig: kept").toEqual([["a", OLD], ["b", OLD]]);
      Object.assign(d.state, { ended: false, sides: NEW });
      await pad.current.retryDrain();
      await settle();
      expect([d.notes(), pad.shown(), pad.current.lastRejection?.code, await queue()]).toEqual([[], ["core.start"], "FIXTURE_PLAYERS_CHANGED", []]);
    });

    it("an Undo of an entry that was recorded for the old ones", async () => {
      const { d, old, end } = await atTheEnd();
      await old.note("there");
      end();
      void old.current.submit("core.void", { event_id: old.current.events.at(-1)!.id });
      await settle();
      expect(await waiting(), "rig: kept").toEqual([["core.void", OLD]]);
      const pad = await forTheNew(d, old);
      await settle();
      expect([d.ledger.map((row) => row.type), pad.current.lastRejection?.code, await queue()]).toEqual([["core.start", "core.note"], "FIXTURE_PLAYERS_CHANGED", []]);
    });
  });

  it("says a tap refused after the change even when it was the old pad that sent it", async () => {
    const d = door(NEW);
    const answerFirst = hold(d);
    const old = mount(d, OLD);
    await settle(20);
    void old.note("a");
    await settle(40);
    old.unmount();
    const pad = mount(d, NEW);
    await settle(20);
    answerFirst();
    await settle();
    expect([pad.shown(), pad.current.lastRejection?.code, d.posts.length]).toEqual([["core.start"], "FIXTURE_PLAYERS_CHANGED", 1]);
  });

  it("and both, when the old pad has two refused before the new one is there", async () => {
    const d = door(NEW);
    const answerFirst = hold(d);
    const old = mount(d, OLD);
    await settle(20);
    for (const text of ["a", "b"]) void old.note(text);
    await settle(40);
    expect(d.posts.length, "rig: the first is on the wire").toBe(1);
    old.unmount();
    answerFirst();
    await settle();
    expect([d.posts.length, await queue()], "rig: the old pad sent both, with no pad on the page").toEqual([2, []]);
    const pad = mount(d, NEW);
    await settle();
    expect(pad.current.lastRejection?.lost).toEqual(["a", "b"].map((text) => ({ type: "core.note", payload: { text } })));
  });

  it("shows what the old pad's tap became, in the server's order and under the server's id", async () => {
    const d = door(OLD);
    const { pad, answerFirst } = await remountMidSend(d, OLD);
    await settle(20);
    const keys = (await queue()).map((e) => e.idempotencyKey);
    answerFirst();
    await settle();
    expect(d.notes()).toEqual(["a", "b", "c"]);
    expect(keys.map((key) => pad.current.serverIds.get(key)), "the first too, which the old pad sent").toEqual(d.ledger.slice(1).map((r) => r.id));
    expect([pad.shown(), pad.current.queueDepth, d.state.most]).toEqual([["core.start", "a", "b", "c"], 0, 1]);
    expect(pad.current.events.map((e) => [e.id, e.seq])).toEqual(d.ledger.map((r) => [r.id, r.seq]));
  });

  it("also when another scorer's entry landed in between", async () => {
    const d = door(OLD);
    const { pad, answerFirst } = await remountMidSend(d, OLD);
    await settle(20);
    d.foreign("theirs");
    answerFirst();
    await settle();
    expect(d.notes()).toEqual(["theirs", "a", "b", "c"]);
    expect([pad.shown(), pad.current.queueDepth]).toEqual([["core.start", "theirs", "a", "b", "c"], 0]);
  });

  it("a tap made on the new pad while the old one's is still out is saved once, for the new players", async () => {
    for (const when of ["before the answer", "as it lands"] as const) {
      dbName = `hand-over-${++n}`;
      const d = door(NEW);
      const { pad, answerFirst } = await remountMidSend(d, NEW);
      if (when === "before the answer") await settle(20);
      else answerFirst();
      void pad.note("new");
      await settle(20);
      if (when === "before the answer") answerFirst();
      await settle();
      expect([when, d.notes(), pad.shown(), pad.current.queueDepth, await queue()]).toEqual([when, ["new"], ["core.start", "new"], 0, []]);
      expect(d.posts.filter((p) => JSON.stringify(p.sides) === JSON.stringify(NEW)).length, when).toBe(1);
      pad.unmount();
    }
  });

  it("at every moment of the hand-over a new tap is neither lost, stuck nor doubled", async () => {
    const left: unknown[] = [];
    let checked = 0;
    for (const taps of [["a"], ["a", "b", "c"]]) {
      for (let at = 0; at < 40; at++) {
        dbName = `hand-over-${++n}`;
        const d = door(NEW);
        const { pad, answerFirst } = await remountMidSend(d, NEW, taps);
        // The tap is made up to 10 turns before the old pad's answer and up to 30 after it.
        if (at >= 10) answerFirst();
        await settle(at >= 10 ? at - 10 : 20);
        void pad.note("new");
        if (at < 10) {
          await settle(10 - at);
          answerFirst();
        }
        await settle(100);
        checked += 1;
        const got = [d.notes(), pad.shown(), (await queue()).length];
        if (JSON.stringify(got) !== JSON.stringify([["new"], ["core.start", "new"], 0])) left.push([taps.length, at, ...got]);
        pad.unmount();
      }
    }
    expect([checked, left]).toEqual([80, []]);
  });

  it("an undo queued before its tap landed goes out for that tap", async () => {
    const d = door(OLD);
    const answerFirst = hold(d);
    const old = mount(d, OLD);
    await settle(20);
    void old.note("a");
    await settle(40);
    void old.current.submit("core.void", { event_id: old.current.events.at(-1)!.id });
    await settle(20);
    old.unmount();
    const pad = mount(d, OLD);
    await settle(20);
    answerFirst();
    await settle();
    expect(d.ledger.map((r) => [r.type, r.voids_event_id])).toEqual([["core.start", null], ["core.note", null], ["core.void", "r-2"]]);
    expect([pad.current.lastRejection, pad.current.queueDepth]).toEqual([null, 0]);
  });

  it("also when the tap had landed and the undo had not, before the change", async () => {
    const d = door(OLD);
    const answerFirst = hold(d);
    const old = mount(d, OLD);
    await settle(20);
    void old.note("a");
    await settle(40);
    void old.current.submit("core.void", { event_id: old.current.events.at(-1)!.id });
    await settle(20);
    answerFirst();
    while (d.posts.length < 2) await turn();
    d.state.down = true; // the undo's own send fails
    await settle(40);
    expect([d.ledger.length, old.current.queueDepth], "premise: the tap is in, the undo waits").toEqual([2, 1]);
    old.unmount();
    d.state.down = false;
    const pad = mount(d, OLD);
    await settle();
    expect([d.ledger.map((r) => r.voids_event_id), pad.current.lastRejection, pad.current.queueDepth]).toEqual([[null, null, "r-2"], null, 0]);
  });

  it("two equal taps stay two: the first one's entry is never taken for the second's", async () => {
    const d = door(OLD);
    const answerFirst = hold(d);
    const old = mount(d, OLD);
    await settle(20);
    void old.note("same");
    await new Promise((r) => setTimeout(r, 400)); // past the double-tap guard
    void old.note("same");
    await settle(40);
    d.foreign("theirs"); // the first one lands a slot later than both were stamped for
    answerFirst();
    while (d.notes().length < 2 || d.state.open === 0) await turn();
    d.state.down = true; // the second one's own send fails
    await settle(40);
    expect([d.notes(), old.current.queueDepth], "premise").toEqual([["theirs", "same"], 1]);
    old.unmount();
    d.state.down = false;
    const pad = mount(d, OLD);
    await settle();
    expect([d.notes(), pad.current.queueDepth]).toEqual([["theirs", "same", "same"], 0]);
  });

  it("a send that fails on the old pad after the change is tried again by the new one", async () => {
    const d = door(OLD);
    const { pad, answerFirst } = await remountMidSend(d, OLD);
    await settle(20);
    // Only the old pad's own request fails: the new pad's pass, right behind it, goes through.
    d.state.down = true;
    answerFirst();
    while (d.state.open > 0) await turn();
    d.state.down = false;
    await settle();
    expect([d.notes(), pad.shown(), pad.current.queueDepth]).toEqual([["a", "b", "c"], ["core.start", "a", "b", "c"], 0]);
  });

  it("a tap the old pad still held is sent when its hold ends, once", async () => {
    const d = door(OLD);
    const old = mount(d, OLD);
    await settle(20);
    const held = await old.current.submitHeld("core.note", { text: "held" }, 60_000, () => void old.current.retryDrain());
    old.unmount();
    const pad = mount(d, OLD);
    await settle(20);
    expect([d.posts.length, pad.shown()]).toEqual([0, ["core.start", "held"]]);
    await releaseHeld(pad.current.queueStore, held!.heldId);
    await settle();
    expect([d.notes(), d.posts.length, pad.shown(), pad.current.queueDepth]).toEqual([["held"], 1, ["core.start", "held"], 0]);
  });
});

describe("re-review 8: a pad that takes over", () => {
  // single-sport: football - the shared clock reads a row's time as this device's or as the server's, by whose row it is.
  const FOOTBALL = builtinModules.find((m) => m.key === "football")!;
  const football = { module: resolveModuleClient("football", FOOTBALL.version), cfg: FOOTBALL.configSchema.parse(Object.values(FOOTBALL.variants)[0]) };

  it("N-1: shows the match clock as the pad before it did, on a device whose own clock is wrong", async () => {
    for (const aheadMs of [-40_000, 40_000]) {
      for (const page of ["rendered before the clock was started", "rendered after"] as const) {
        dbName = `hand-over-${++n}`;
        const d = door(OLD);
        d.state.aheadMs = aheadMs;
        const clock = (pad: ReturnType<typeof mount>) => {
          const anchor = latestClockAnchor(pad.current.events, "football.clock", pad.current.ownEventIds);
          expect(anchor, "premise: the started clock is in the pad's ledger").not.toBeNull();
          return elapsedOf(reconcileClock(null, { period: "H1", shared: true }, anchor, d.transport.serverOffsetMs?.() ?? null)!, Date.now() + 60_000); // a minute on: a run that seems to begin in the future reads as none at first
        };
        const old = mount(d, OLD, [START], football);
        await settle(20);
        await old.current.submit("football.clock", { running: true, at: { period: "H1", elapsed: 600 } });
        await settle(40);
        expect([d.ledger.length, old.current.queueDepth, old.current.lastRejection], "premise: it landed").toEqual([2, 0, null]);
        const offset = d.transport.serverOffsetMs?.() ?? 0;
        expect(Math.abs(offset - aheadMs), "premise: the device's error is measured").toBeLessThan(2_000);
        const before = clock(old);
        old.unmount();
        const landed = d.ledger[1]!;
        const served: EventEnvelope = { id: landed.id, fixtureId: "fx-1", seq: 2, type: landed.type, payload: landed.payload, recordedAt: landed.recorded_at, recordedBy: null };
        const pad = mount(d, OLD, page === "rendered after" ? [START, served] : [START], football);
        await settle(40);
        expect([before, Math.abs(clock(pad) - before) <= 2], `${aheadMs} ms, page ${page}: ${clock(pad)} against ${before}`).toEqual([before, true]);
        expect(Math.abs(before - 660), "premise: eleven minutes in").toBeLessThanOrEqual(2);
        pad.unmount();
      }
    }
  });
});

describe("a goal that is only for what nobody has recorded yet (unlessRecorded)", () => {
  // single-sport: football - only the type of its goals is read, and no sport's rules.
  const FOOTBALL = builtinModules.find((m) => m.key === "football")!;
  const football = {
    module: resolveModuleClient("football", FOOTBALL.version),
    cfg: FOOTBALL.configSchema.parse(Object.values(FOOTBALL.variants)[0]),
    addsTo: ({ type }: { type: string }) => (type === "football.goal" ? "a goal" : null),
  };
  const SINCE_THE_START = { id: START.id, at: null, tappedAt: Date.parse(START.recordedAt), known: [] };
  const GOAL = { by: OLD.home };
  const served = (row: LedgerRow): EventEnvelope => ({ id: row.id, fixtureId: "fx-1", seq: row.seq, type: row.type, payload: row.payload, recordedAt: row.recorded_at, recordedBy: null });
  const goals = (d: Door) => d.ledger.filter((row) => row.type === "football.goal").length;

  it.each([
    { what: "the page of the new pad has the other scorer's goal", theirs: true },
    { what: "nobody else has recorded one", theirs: false },
  ])("queued behind a tap that is still out, and handed to a new pad: one goal, and $what", async ({ theirs }) => {
    const refused: string[] = [];
    const watched = { ...football, onRefused: ({ code }: { code: string }) => void refused.push(code) };
    const d = door(OLD);
    const answerFirst = hold(d);
    const old = mount(d, OLD, [START], watched);
    await settle(20);
    void old.note("a");
    void old.current.submit("football.goal", GOAL, { unlessRecorded: SINCE_THE_START });
    await settle(40);
    expect([d.posts.length, (await queue()).length], "premise").toEqual([1, 2]);
    old.unmount();
    // The page was rendered after "a" and their goal landed, before the old pad had its answer: so the queued goal gets the place after both.
    const landed: LedgerRow = { id: "r-2", seq: 2, type: "core.note", payload: { text: "a" }, recorded_at: START.recordedAt, recorded_by: null, voids_event_id: null, device_link_id: "dl-1" };
    const rows = [landed, ...(theirs ? [{ ...landed, id: "r-3", seq: 3, type: "football.goal", payload: GOAL, device_link_id: null }] : [])];
    const pad = mount(d, OLD, [START, ...rows.map(served)], watched);
    await settle(5);
    answerFirst();
    while (d.ledger.length < 2) await turn();
    if (theirs) d.ledger.push(rows[1]!);
    await settle();
    expect([goals(d), pad.shown(), await queue()]).toEqual([1, ["core.start", "a", "football.goal"], []]);
    expect([pad.current.lastRejection?.code, refused], "nothing was refused, and one that is left out is said").toEqual([theirs ? "RECORDED_MEANWHILE" : undefined, []]);
  });

  it.each(["LINK_REVOKED", "LINK_EXPIRED", "LINK_INVALID", "UNAUTHENTICATED"].flatMap((code) => (["nobody recorded it", "another scorer did", "the match has new players"] as const).map((since) => ({ code, since }))))(
    "its first send met $code, and $since: the next pad sends it only if it is still missing, and only for its own players",
    async ({ code, since }) => {
      const d = door(OLD);
      const old = mount(d, OLD, [START], football);
      await settle(20);
      Object.assign(d.state, { ended: true, code });
      void old.current.submit("football.goal", GOAL, { unlessRecorded: SINCE_THE_START });
      await settle();
      expect([d.posts.length, (await queue()).length, goals(d)], "rig: kept").toEqual([1, 1, 0]);
      old.unmount();
      await settle();
      if (since === "another scorer did") Object.assign(d.foreign("theirs"), { type: "football.goal", payload: GOAL });
      const sides = since === "the match has new players" ? NEW : OLD;
      Object.assign(d.state, { ended: false, sides });
      const pad = mount(d, sides, [START], football);
      await settle();
      const [stand, said] = { "nobody recorded it": [1, undefined], "another scorer did": [1, "RECORDED_MEANWHILE"], "the match has new players": [0, "FIXTURE_PLAYERS_CHANGED"] }[since];
      expect([goals(d), pad.current.lastRejection?.code, await queue()]).toEqual([stand, said, []]);
    },
  );

  // Review I3: what is said of one entry is not said of another. The first case of the real pad is in v3/__tests__/two-devices.test.tsx.
  describe("said beside an entry that is kept because the session has ended", () => {
    const THERE = "The goal was already recorded.";
    const KEPT = "Not recorded — your session has ended. What you entered is saved on this device and is sent when you sign in and open this match here again. Do not enter it again.";
    const signedIn = async () => {
      const d = door(OLD);
      const pad = mount(d, OLD, [START], football);
      await settle(20);
      let taps = 0; // each another one: the same within moments is one press
      const does = (act: () => Promise<unknown> | undefined) => async () => {
        void act();
        await settle();
        return refusalText(pad.current.lastRejection, (key, params) => t(messages, key, params));
      };
      return { d, pad, signedOut: (ended: boolean) => void Object.assign(d.state, { ended, code: "UNAUTHENTICATED" }), taps: does(() => pad.note(`tap ${++taps}`)), adds: does(() => pad.current.submit("football.goal", GOAL, { unlessRecorded: SINCE_THE_START })) };
    };
    const theirGoal = (d: Door) => void Object.assign(d.foreign("theirs"), { type: "football.goal", payload: GOAL });

    it("the goal was there, then the session ends: both are said, and after he has signed in only the first", async () => {
      const { d, pad, signedOut, taps, adds } = await signedIn();
      theirGoal(d);
      expect(await adds()).toBe(THERE);
      signedOut(true);
      expect([await taps(), await taps()]).toEqual([`${THERE} ${KEPT}`, `${THERE} ${KEPT}`]);
      signedOut(false);
      expect([await taps(), pad.current.queueDepth, goals(d)]).toEqual([THERE, 0, 1]);
    });

    it("the session ends, he signs in, and the goal that was kept is there by then: it is no more called saved", async () => {
      const { d, pad, signedOut, taps, adds } = await signedIn();
      signedOut(true);
      expect(await adds()).toBe(KEPT);
      theirGoal(d);
      signedOut(false);
      expect([await taps(), pad.current.queueDepth, goals(d)]).toEqual([THERE, 0, 1]);
    });

    it("an entry is lost, a goal was there, and the session ends: all three", async () => {
      const { d, pad, signedOut, taps, adds } = await signedIn();
      Object.assign(d.state, { sides: NEW });
      expect(await taps()).toBe("Not recorded — the players in this match have changed. Check the names before you go on.");
      Object.assign(d.state, { sides: OLD });
      theirGoal(d);
      await adds();
      signedOut(true);
      const lost = "An earlier entry was not recorded (Note). The players in this match have changed. Check the names before you go on.";
      expect(await taps()).toBe(`${lost} ${THERE} ${KEPT}`);
      signedOut(false);
      expect([await taps(), pad.current.queueDepth]).toEqual([`${lost} ${THERE}`, 0]);
    });
  });

  it("a sport that does not tell which entries record the same: the goal is sent", async () => {
    const d = door(OLD);
    const pad = mount(d, OLD, [START], { ...football, addsTo: undefined });
    await settle(20);
    void pad.current.submit("football.goal", GOAL, { unlessRecorded: SINCE_THE_START });
    await settle();
    expect([goals(d), pad.shown(), await queue()]).toEqual([1, ["core.start", "football.goal"], []]);
  });
});

describe("a pad with nobody after it", () => {
  it("sends the rest of its queue after the scorer has left", async () => {
    const d = door(OLD);
    const answerFirst = hold(d);
    const old = mount(d, OLD);
    await settle(20);
    for (const t of ["a", "b"]) void old.note(t);
    await settle(40);
    old.unmount();
    answerFirst();
    await settle();
    expect([d.notes(), (await queue()) as PendingEvent[]]).toEqual([["a", "b"], []]);
  });

  it("and the next pad, mounted on a page older than that, shows it once", async () => {
    const d = door(OLD);
    const old = mount(d, OLD);
    await settle(20);
    await old.note("a");
    await settle(40);
    old.unmount();
    // The page was rendered before "a" landed, and the new pad's first own tap follows at once.
    const pad = mount(d, OLD);
    void pad.note("b");
    await settle();
    expect([d.notes(), pad.shown()]).toEqual([["a", "b"], ["core.start", "a", "b"]]);
  });
});

it("one page opens one queue per match", () => {
  const before = idb.opened.length;
  const first = indexedDbQueueStore("same");
  expect([indexedDbQueueStore("same") === first, indexedDbQueueStore("other") === first, idb.opened.length - before]).toEqual([true, false, 2]);
});
