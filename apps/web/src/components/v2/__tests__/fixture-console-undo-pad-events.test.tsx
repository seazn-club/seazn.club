// "Undo last" used to read a snapshot loaded once at mount and refreshed
// only by this component's OWN send() — a pad-driven submission goes
// through a wholly separate pipeline (use-pad-pipeline.ts, mounted inside
// <ScorePad/>) that never touched this component's `events` state, so undo
// silently targeted a stale event until a full page reload.
//
// Fixed via the new onEvents seam (scorepad/pad-renderer.tsx + registry.tsx,
// commit 3fec34a0) — but NOT by trusting the events it hands over directly:
// the pad's own pipeline stamps a CLIENT-fabricated id (the idempotency key)
// on every event it knows about and never learns the server's real row id
// (AppendSuccess carries none at all), so this component's handlePadEvents
// deliberately ignores the callback's payload and re-runs the real
// resync() instead — the only way to learn the id the server actually
// stores. This suite proves the OUTCOME: after a pad-driven submit, with NO
// reload, "Undo last" targets the just-scored event's REAL server id.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { EventEnvelope } from "@seazn/engine/core";
import { FixtureConsole, READBACK_RETRY_MS } from "@/components/v2/fixture-console";
import type { EventIn, SideInfo, SportInfo } from "@/components/v2/fixture-console";
import { ScorePad } from "@/components/v2/scorepad/registry";
import { ActivityPanel } from "@/components/v2/scorepad/v3/activity";
import { LEDGER_CATCHUP_READS } from "@/components/v2/ledger-catchup";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

const api = vi.hoisted(() => ({
  calls: [] as { url: string; options?: { method?: string; json?: unknown; signal?: AbortSignal } }[],
  /** What the events GET returns — mutated mid-test to simulate the server
   *  ledger gaining the pad's just-scored row. */
  events: [] as EventIn[],
  /** W3 fix round 1 (S2) — a HALF-OPEN socket, the shape a laptop waking from
   *  sleep or a Wi-Fi switch actually presents: the request is accepted and
   *  then never answers. A GET in this mode settles ONLY if the caller handed
   *  down an `AbortSignal` that fires; with no signal it hangs forever, which
   *  is precisely the unbounded case. So a test that drives this mode reds on
   *  the real defect rather than on a stubbed rejection. */
  hang: false,
  /** Review round 2 (G1) — a 200 that `apiV1` hands back WITHOUT a usable
   *  body: a connection dropped mid-body with no abort (undici `TypeError:
   *  terminated`) fails the body parse, `apiV1` defaults it to `{}` and
   *  resolves its `data` — `undefined`. `"state"` answers `/state` that way;
   *  `"events"` answers the ledger with a non-array. The other GET is healthy.
   *  The real-socket proof of that `apiV1` behaviour lives in
   *  `device-score-pad-freshness-floor.test.tsx`. */
  malformed: null as "state" | "events" | null,
  /** R55 follow-up m5 (#1336) — when set, the ledger GET answers these in turn (the last one repeats) instead of
   *  `events`: a ledger read answered BEFORE an event `/state` already counts. */
  ledgers: null as EventIn[][] | null,
  /** #1336 round 2 (n3) — when set, a GET takes its body NOW (the server as it is at the read) and answers only when
   *  the test calls the resolver it parks here: a resync that is slow on the wire. */
  parked: null as (() => void)[] | null,
  /** When set, `/state` resolves exactly this body (the ledger still answers
   *  `events`) — for server shapes the default double does not produce. */
  stateBody: null as unknown,
}));

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual, // ApiV1Error stays the REAL class.
    apiV1: vi.fn((url: string, options?: { method?: string; json?: unknown; signal?: AbortSignal }) => {
      api.calls.push({ url, options });
      if (options?.method === "POST") return Promise.resolve({});
      if (api.parked !== null) {
        const body = url.includes("/events")
          ? [...api.events]
          : (api.stateBody ?? { status: "in_play", last_seq: api.events.length, summary: null, state: {}, outcome: null });
        return new Promise((resolve) => api.parked!.push(() => resolve(body)));
      }
      if (api.malformed === "state" && !url.includes("/events")) return Promise.resolve(undefined);
      if (api.malformed === "events" && url.includes("/events")) return Promise.resolve({});
      if (api.hang) {
        return new Promise((_resolve, reject) => {
          const signal = options?.signal;
          if (signal === undefined || signal === null) return; // never settles
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      }
      if (url.includes("/events") && api.ledgers !== null) {
        const reads = api.calls.filter((c) => c.url.includes("/events") && c.options?.method === undefined).length;
        return Promise.resolve(api.ledgers[Math.min(reads, api.ledgers.length) - 1]);
      }
      if (url.includes("/events")) return Promise.resolve(api.events);
      if (api.stateBody !== null) return Promise.resolve(api.stateBody);
      return Promise.resolve({
        status: "in_play",
        last_seq: api.events.length,
        summary: null,
        state: {},
        outcome: null,
      });
    }),
  };
});

/** Seeded at SSR/mount — what a reload would have shown all along. */
const SEEDED: EventIn = {
  id: "ev-seed",
  seq: 1,
  type: "football.goal",
  payload: {},
  recorded_at: "2026-08-14T10:00:00.000Z",
  recorded_by: null,
  device_link_id: null,
  voids_event_id: null,
};

/** What the pad just scored. Its id is deliberately NOT idempotency-key
 *  shaped — it stands in for the server's own randomUUID(), which is the
 *  only id `send()`'s POST /events {event_id} can actually void. */
const PAD_SCORED: EventIn = {
  id: "ev-real-server-id",
  seq: 2,
  type: "football.goal",
  payload: {},
  recorded_at: "2026-08-14T10:05:00.000Z",
  recorded_by: null,
  device_link_id: null,
  voids_event_id: null,
};

const sport: SportInfo = {
  key: "football",
  config: {},
  scorerLabel: "Referee",
  positionGroups: [],
  roles: [],
  lineupSize: 0,
  benchMax: 0,
};

const side = (id: string, name: string): SideInfo => ({ id, name, members: [], lineup: [] });

function baseProps() {
  return {
    fixture: {
      id: "f1",
      status: "in_play",
      scheduled_at: null,
      venue_name: null,
      court_name: null,
      round_no: 1,
    },
    sport,
    home: side("home1", "Home FC"),
    away: side("away1", "Away FC"),
    initialState: { status: "in_play", last_seq: 1, summary: null, state: {}, outcome: null },
    initialEvents: [SEEDED],
    canEdit: true,
    canOrganise: true,
    stageKind: null,
    scorePadV2: {
      moduleVersion: "1.0.0",
      resolvedConfig: {},
      initialEvents: [],
      entitlements: {},
      stageKind: null,
      band: 0 as const,
      identity: { recordedBy: null, deviceLinkId: null },
    },
    viewerPlan: "community" as const,
  };
}

/** Depth-first search through a React element and its CHILDREN. The harness's
 *  own `tree()` expands what a component RENDERS; it cannot see an element
 *  handed to another component as a prop, which is where R7/C1 put this
 *  control (`<ActivityPanel footer={…}>`). */
function deepFind(node: unknown, pred: (el: ReactElement) => boolean): ReactElement | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = deepFind(n, pred);
      if (hit) return hit;
    }
    return null;
  }
  if (node === null || typeof node !== "object" || !("type" in node)) return null;
  const el = node as ReactElement;
  if (pred(el)) return el;
  return deepFind((propsOf(el) as { children?: unknown }).children, pred);
}

/** The chassis "Void last entry" control (R7/C1 renamed it from "Undo last"
 *  and moved it into the LEDGER's own footer, where it belongs — it edits an
 *  entry, which is scoring, not an action that ends the match). Still the only
 *  <button> this file renders with a `title` prop (`score.voidLastTitle`):
 *  per-row void buttons and every other control omit `title` entirely. */
function findUndoLast(tree: ReactElement[]): ReactElement {
  const flat = tree.find((e) => e.type === "button" && propsOf(e).title !== undefined);
  if (flat) return flat;
  const panel = tree.find((e) => e.type === ActivityPanel);
  const inFooter = panel
    ? deepFind(propsOf(panel).footer, (e) => e.type === "button" && propsOf(e).title !== undefined)
    : null;
  if (!inFooter) throw new Error("Void last entry button not found");
  return inFooter;
}

function findScorePad(tree: ReactElement[]): ReactElement {
  const el = tree.find((e) => e.type === ScorePad);
  if (!el) throw new Error("<ScorePad/> not found in the rendered tree");
  return el;
}

beforeEach(() => {
  vi.useFakeTimers();
  api.calls.length = 0;
  api.events = [SEEDED];
  api.hang = false;
  api.malformed = null;
  api.stateBody = null;
  api.ledgers = null;
  api.parked = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("FixtureConsole — Undo last after a pad-driven submit", () => {
  it("targets the event the pad just scored, not the stale seeded one, with no reload", async () => {
    const island = renderIsland(FixtureConsole, baseProps());

    // Sanity: before the pad ever fires, undo targets the seeded event —
    // proves the assertion below is discriminating, not vacuously true.
    const initialVoid = findUndoLast(island.tree());
    expect(propsOf(initialVoid).title).toContain("1"); // score.voidLastTitle's seq

    const onEvents = propsOf(findScorePad(island.tree())).onEvents as (
      events: readonly EventEnvelope[],
    ) => void;

    // The server now durably has the pad's row — resync() is about to
    // discover it. The onEvents argument itself is deliberately NOT what
    // the fix reads (see the file header); it only carries a realistic
    // shape to prove the seam is exercised faithfully.
    api.events = [SEEDED, PAD_SCORED];
    onEvents([
      {
        id: "idem-client-fabricated",
        fixtureId: "f1",
        seq: 2,
        type: "football.goal",
        payload: {},
        recordedAt: "2026-08-14T10:05:00.000Z",
        recordedBy: null,
      },
    ]);

    await vi.advanceTimersByTimeAsync(1000);

    const undo = findUndoLast(island.tree());
    (propsOf(undo).onClick as () => void)();
    await vi.advanceTimersByTimeAsync(1000);

    const voidCall = api.calls.find((c) => c.options?.method === "POST");
    // send()'s own POST body shape: {expected_seq, type, payload, idempotency_key}
    // — event_id rides inside `payload`, not top-level (fixture-console.tsx's
    // send()).
    expect(voidCall?.options?.json).toMatchObject({
      type: "core.void",
      payload: { event_id: "ev-real-server-id" },
    });
  });

  it("disables Undo last while a pad-triggered resync is in flight, and re-enables it once settled", async () => {
    const island = renderIsland(FixtureConsole, baseProps());

    const onEvents = propsOf(findScorePad(island.tree())).onEvents as (
      events: readonly EventEnvelope[],
    ) => void;

    // Fire the pad signal. handlePadEvents synchronously sets padSyncing(true)
    // and kicks off resync() before returning — the mocked apiV1 resolves
    // immediately, but Promise.all + its own await + .catch + .finally still
    // need real microtask hops, so nothing here is awaited yet: this
    // assertion deliberately lands INSIDE that window, before it closes.
    api.events = [SEEDED, PAD_SCORED];
    onEvents([
      {
        id: "idem-client-fabricated",
        fixtureId: "f1",
        seq: 2,
        type: "football.goal",
        payload: {},
        recordedAt: "2026-08-14T10:05:00.000Z",
        recordedBy: null,
      },
    ]);

    // The resync's own GETs were issued synchronously (proves this is really
    // mid-flight, not a no-op)...
    expect(api.calls.some((c) => c.url.includes("/events"))).toBe(true);
    // ...but neither has resolved yet, so Undo must already be disabled.
    const midFlightUndo = findUndoLast(island.tree());
    expect(propsOf(midFlightUndo).disabled).toBe(true);

    // Let the resync settle.
    await vi.advanceTimersByTimeAsync(1000);

    const settledUndo = findUndoLast(island.tree());
    expect(propsOf(settledUndo).disabled).toBe(false);
  });

  // W3 fix round 1 (S2) — THE GATE NEEDS AN UPPER BOUND, NOT JUST A `finally`.
  //
  // `padSyncing` is cleared in a `finally`, which is only as bounded as the
  // promise it hangs off. `apiV1` sets no timeout, so a resync whose fetches
  // never settle never reaches that `finally` and Undo/Void/Forfeit stay
  // greyed out with no error, no explanation and no limit but the browser's
  // own TCP timeout.
  //
  // That exposure is NEW. Before the tab-return listener, `padSyncing` could
  // only be raised by a pad ledger change — which cannot happen while the
  // network is down, because the pad delivers nothing. The listener raises it
  // on `visibilitychange`/`focus`: a laptop waking from sleep, a Wi-Fi switch,
  // a captive portal. Those are exactly the returns where the socket is
  // half-open and `fetch` hangs rather than rejecting.
  //
  // Driven through the component's own `onEvents` seam, not by calling
  // `resync` directly, so the gate that reopens is the real one the operator
  // taps into. The e2e cannot see this: it holds the resync for a scripted 6s
  // and then asserts the gate reopens, which a hang of any length also does
  // not do.
  it("reopens the gate on its own when an opportunistic refresh never answers", async () => {
    const island = renderIsland(FixtureConsole, baseProps());

    // Discriminating baseline: the control is offered and ENABLED at rest, so
    // the assertion below cannot pass by the button being absent or always
    // disabled.
    expect(propsOf(findUndoLast(island.tree())).disabled).toBe(false);

    const onEvents = propsOf(findScorePad(island.tree())).onEvents as (
      events: readonly EventEnvelope[],
    ) => void;

    api.hang = true;
    onEvents([
      {
        id: "idem-client-fabricated",
        fixtureId: "f1",
        seq: 2,
        type: "football.goal",
        payload: {},
        recordedAt: "2026-08-14T10:05:00.000Z",
        recordedBy: null,
      },
    ]);

    // The refresh really is in flight and really is gating — otherwise the
    // recovery below would be proving nothing.
    expect(api.calls.some((c) => c.url.includes("/events"))).toBe(true);
    expect(propsOf(findUndoLast(island.tree())).disabled).toBe(true);

    // A full minute of a socket that will never answer. Well past any bound a
    // human would wait through, and far short of a browser's TCP timeout.
    await vi.advanceTimersByTimeAsync(60_000);

    expect(
      propsOf(findUndoLast(island.tree())).disabled,
      "a refresh that never answers must not gate the controls forever",
    ).toBe(false);
  });
});

// Review round 2 (G1) — A 200 WHOSE BODY NEVER ARRIVED. `resync` wrote
// `apiV1`'s `undefined` into `live` and the next render threw on
// `live.summary` (a non-array ledger throws in the ledger panel instead).
// Reachable from the pad's `onEvents`, the tab-return floor, and — on `main`
// already — `send()`'s own resync. `resync` now checks both shapes before
// either setter; each caller must then survive the throw.
const EN_UI = JSON.parse(readFileSync("src/dictionaries/en/ui.json", "utf8")) as Record<string, string>;

describe("FixtureConsole — a resync whose 200 carried no usable body", () => {
  const padFired: EventEnvelope = {
    id: "idem-client-fabricated",
    fixtureId: "f1",
    seq: 2,
    type: "football.goal",
    payload: {},
    recordedAt: "2026-08-14T10:05:00.000Z",
    recordedBy: null,
  };

  it.each([
    { malformed: "state" as const, what: "/state resolved undefined" },
    { malformed: "events" as const, what: "the ledger resolved a non-array" },
  ])("$what: state untouched, nothing escapes render, the gate reopens", async ({ malformed }) => {
    const island = renderIsland(FixtureConsole, baseProps());
    const onEvents = propsOf(findScorePad(island.tree())).onEvents as (events: readonly EventEnvelope[]) => void;

    // The HEALTHY half of the pair has moved on (seq 2), so a guard that let
    // either setter run would show: `setEvents` retargets Void last to seq 2,
    // `setLive` moves the `expected_seq` the next write carries to 2.
    api.events = [SEEDED, PAD_SCORED];
    api.malformed = malformed;
    onEvents([padFired]);
    expect(propsOf(findUndoLast(island.tree())).disabled, "the refresh really is in flight").toBe(true);

    await vi.advanceTimersByTimeAsync(1000);

    // A FRESH render: one that throws leaves the harness's previous tree in
    // place, so `island.tree()` alone cannot tell a crashed console from a live one.
    expect(() => island.rerender(baseProps()), "the console crashed rendering a bodiless resync").not.toThrow();
    const settled = findUndoLast(island.tree());
    expect(propsOf(settled).disabled, "padSyncing cleared by the finally").toBe(false);
    expect(propsOf(settled).title, "events untouched — still targeting seq 1").toContain("seq 1");

    // `live` untouched: the next write still carries the pre-refresh tip.
    api.malformed = null;
    (propsOf(settled).onClick as () => void)();
    await vi.advanceTimersByTimeAsync(1000);
    const post = api.calls.find((c) => c.options?.method === "POST");
    expect(post?.options?.json, "live untouched — expected_seq is still the bootstrap's").toMatchObject({
      expected_seq: 1,
    });
  });

  it("a PRE-START fixture's empty ledger is a valid resync, and is APPLIED", async () => {
    // The guard's other edge (review round 3). An empty array is what the ledger of a fixture nobody has started yet
    // IS, so a guard that read "empty" as "missing" would refuse the whole pair and strand the console. #1336 round 2:
    // the pair is one a server can produce AND not older than the page — a scheduled fixture whose entrant withdrew
    // becomes a `walkover` (`withdrawal.ts`) with an award outcome, still at `last_seq` 0 over an empty ledger. So it is
    // also the order guard's EQUAL edge: a status can change at the same seq, and that pair must land. `live` is the
    // witness: the shape guard refuses the pair whole, so `live` moving proves the empty ledger was accepted.
    const scheduled = { status: "scheduled", last_seq: 0, summary: null, state: null, outcome: null };
    const props = { ...baseProps(), fixture: { ...baseProps().fixture, status: "scheduled" }, initialState: scheduled, initialEvents: [] };
    const island = renderIsland(FixtureConsole, props);
    const onEvents = propsOf(findScorePad(island.tree())).onEvents as (events: readonly EventEnvelope[]) => void;
    const startMatch = () => island.tree().find((e) => propsOf(e)["data-testid"] === "score-start-match");
    expect(startMatch(), "a scheduled bootstrap offers Start").toBeDefined();

    api.events = [];
    api.stateBody = {
      fixture_id: "f1",
      status: "walkover",
      last_seq: 0,
      summary: null,
      state: null,
      outcome: { kind: "award", winner: "away1", loser: "home1" },
    };
    onEvents([padFired]);
    await vi.advanceTimersByTimeAsync(1000);

    expect(() => island.rerender(props), "the console crashed applying a pre-start resync").not.toThrow();
    expect(startMatch(), "live applied — the walkover is no longer scheduled, so Start is gone").toBeUndefined();
    expect(island.tree().find((e) => e.type === ScorePad), "…and decided: the pad is off the page").toBeUndefined();
  });

  it("send(): a write that lands but whose resync comes back bodiless is SAVED — never 'Failed' — and a quiet note says the page could not refresh", async () => {
    // The path live on `main`. The POST succeeds; the resync after it does not. G4 #267: that used to land in `send()`'s
    // catch and paint the localized `score.failed` over a write that had LANDED (the owner nearly recorded a walkover
    // twice). Now the read-back is tried once more, and when that is bodiless too the write is still ok: no red error line,
    // a status note instead. The guard this file exists for still holds — the bodiless pair is never written into `live`.
    const island = renderIsland(FixtureConsole, baseProps());
    api.malformed = "state";

    (propsOf(findUndoLast(island.tree())).onClick as () => void)();
    await vi.advanceTimersByTimeAsync(READBACK_RETRY_MS + 1000);

    expect(api.calls.some((c) => c.options?.method === "POST"), "the write went out").toBe(true);
    expect(api.calls.filter((c) => c.options?.method === "POST"), "…once: a failed read-back never sends it again").toHaveLength(1);
    expect(api.calls.filter((c) => c.url.endsWith("/state")), "…and the read-back was tried a second time").toHaveLength(2);
    expect(() => island.rerender(baseProps()), "the console crashed after a bodiless send-resync").not.toThrow();
    const errorLine = island
      .tree()
      .find((e) => e.type === "p" && String(propsOf(e).className ?? "").includes("bg-red-50"));
    expect(errorLine, "a write that landed is not an error").toBeUndefined();
    const note = island.tree().find((e) => propsOf(e)["data-testid"] === "score-saved-not-refreshed");
    expect(note, "the quiet note").toBeDefined();
    expect(textOf(propsOf(note!).children as ReactNode)).toBe(EN_UI["score.savedNotRefreshed"]);
    expect(propsOf(findUndoLast(island.tree())).disabled, "busy cleared by post()'s finally").toBe(false);
  });
});

// R7 / Task C review fix #1 — THE PER-ROW VOID MUST LOOK DISABLED, NOT JUST
// BE INERT.
//
// C1 replaced the per-row Void's `disabled={busy || padSyncing}` (which the
// deleted page-level ledger had) with a silent `if (busy || padSyncing)
// return;` inside `onVoid`. `setPadSyncing(true)` fires after EVERY pad event,
// so on a live console every tap opens a window in which every Void button in
// the ledger LOOKS enabled and does nothing — no dim, no cursor change, no
// message. A dead tap: the class this programme has already paid for once.
//
// Driven through the REAL producer and the REAL consumer — the console's own
// mid-resync render, handed to the actual `<ActivityPanel>` element it built,
// serialised. Never a fixture on both ends.
// R55 follow-up m5 (#1336) — the CI flake of `scorepad-v3-ending-sanction.spec.ts` ("the activity panel's newest row
// is the ending", runs 46474447850 and 46483220503). Its trace: the pad's ack of the SANCTION fired this resync, a
// concurrent `/state` + `/events`. `/state` was answered after the ENDING committed (last_seq 3, forfeited), the ledger
// read before it (2 rows). The decided `/state` took the pad off the page, so the ending's own ack — the next resync —
// never came, and the panel's newest row stayed the sanction for good. The device pad closed this torn pair in its
// review round 2 (`ledger-catchup.ts`); the console never had it.
describe("FixtureConsole — a resync whose ledger read is older than its /state", () => {
  const padFired: EventEnvelope = {
    id: "idem-client-fabricated",
    fixtureId: "f1",
    seq: 2,
    type: "football.goal",
    payload: {},
    recordedAt: "2026-08-14T10:05:00.000Z",
    recordedBy: null,
  };
  const ENDING: EventIn = { ...PAD_SCORED, id: "ev-ending", seq: 3, type: "core.forfeit" };
  const ledgerReads = () => api.calls.filter((c) => c.url.includes("/events") && c.options?.method === undefined).length;

  it("re-reads the ledger until it reaches /state's tip: the console holds the event /state already counted", async () => {
    const island = renderIsland(FixtureConsole, baseProps());
    const onEvents = propsOf(findScorePad(island.tree())).onEvents as (events: readonly EventEnvelope[]) => void;
    api.ledgers = [
      [SEEDED, PAD_SCORED],
      [SEEDED, PAD_SCORED, ENDING],
    ];
    api.stateBody = { status: "in_play", last_seq: 3, summary: null, state: {}, outcome: null };
    onEvents([padFired]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ledgerReads(), "the lagging ledger was read again").toBe(2);
    const settled = findUndoLast(island.tree());
    expect(propsOf(settled).title, "the console's ledger reached /state's tip").toContain("seq 3");
    expect(propsOf(settled).disabled, "and the gate reopened").toBe(false);
  });

  it("a ledger already at /state's tip is read once (the negative pair)", async () => {
    const island = renderIsland(FixtureConsole, baseProps());
    const onEvents = propsOf(findScorePad(island.tree())).onEvents as (events: readonly EventEnvelope[]) => void;
    api.ledgers = [[SEEDED, PAD_SCORED, ENDING]];
    api.stateBody = { status: "in_play", last_seq: 3, summary: null, state: {}, outcome: null };
    onEvents([padFired]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ledgerReads()).toBe(1);
    expect(propsOf(findUndoLast(island.tree())).title).toContain("seq 3");
  });

  // n2 (#1336 round 2): the flake's own shape. A DECIDED `/state` beside a ledger read before the ending: the catch-up
  // terminates on the ending, and the console holds it even though the decided state takes the pad off the page.
  it("a decided /state beside a ledger read before the ending: the ending lands, though the pad is gone", async () => {
    const island = renderIsland(FixtureConsole, baseProps());
    const onEvents = propsOf(findScorePad(island.tree())).onEvents as (events: readonly EventEnvelope[]) => void;
    api.ledgers = [
      [SEEDED, PAD_SCORED],
      [SEEDED, PAD_SCORED, ENDING],
    ];
    // The forfeit's real outcome shape (the flake's `/state` body: `{kind: "award", winner, loser}`).
    api.stateBody = { status: "forfeited", last_seq: 3, summary: null, state: {}, outcome: { kind: "award", winner: "away1", loser: "home1" } };
    expect(findScorePad(island.tree()), "the pad is mounted before the decided pair lands").toBeDefined();
    onEvents([padFired]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ledgerReads(), "one re-read reached the decided tip, then it stopped").toBe(2);
    expect(island.tree().find((e) => e.type === ScorePad), "the decided state took the pad off the page").toBeUndefined();
    expect(propsOf(findUndoLast(island.tree())).title, "the ending is the console's last entry").toContain("seq 3");
  });

  it("a ledger that never catches up is re-read a BOUNDED number of times, lands nothing, and the gate reopens", async () => {
    const island = renderIsland(FixtureConsole, baseProps());
    const onEvents = propsOf(findScorePad(island.tree())).onEvents as (events: readonly EventEnvelope[]) => void;
    api.ledgers = [[SEEDED, PAD_SCORED]];
    api.stateBody = { status: "in_play", last_seq: 3, summary: null, state: {}, outcome: null };
    onEvents([padFired]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ledgerReads(), "one read, then LEDGER_CATCHUP_READS re-reads, then it gives up").toBe(1 + LEDGER_CATCHUP_READS);
    const settled = findUndoLast(island.tree());
    expect(propsOf(settled).title, "nothing landed: still the bootstrap's seq 1").toContain("seq 1");
    expect(propsOf(settled).disabled).toBe(false);
  });
});

// n3 (#1336 round 2): two resyncs overlap — a pad ack's, a write's own, a tab return's — and the wire answers them out of
// order. `last_seq` only grows (the ledger is append-only and every `match_states.last_seq` writer takes it from the
// ledger), so a pair BELOW the one on screen is older, and landing it would put back the stale ledger m5 fixed.
describe("FixtureConsole — overlapping resyncs answered out of order", () => {
  const padFired: EventEnvelope = {
    id: "idem-client-fabricated",
    fixtureId: "f1",
    seq: 2,
    type: "football.goal",
    payload: {},
    recordedAt: "2026-08-14T10:05:00.000Z",
    recordedBy: null,
  };
  const ENDING: EventIn = { ...PAD_SCORED, id: "ev-ending", seq: 3, type: "core.forfeit" };

  it("resync A starts, B starts and lands, A answers later: B's ledger and state stay", async () => {
    const island = renderIsland(FixtureConsole, baseProps());
    const onEvents = propsOf(findScorePad(island.tree())).onEvents as (events: readonly EventEnvelope[]) => void;
    // A reads the server at seq 2 and is slow on the wire.
    api.events = [SEEDED, PAD_SCORED];
    api.parked = [];
    onEvents([padFired]);
    const resyncA = api.parked;
    expect(resyncA, "A's /state and ledger reads are both in flight").toHaveLength(2);
    // The ending commits; B reads the server at seq 3 and answers at once.
    api.parked = null;
    api.events = [SEEDED, PAD_SCORED, ENDING];
    onEvents([padFired]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(propsOf(findUndoLast(island.tree())).title, "B landed: seq 3").toContain("seq 3");
    // A answers last, with the older pair.
    for (const answer of resyncA) answer();
    await vi.advanceTimersByTimeAsync(1000);
    const settled = findUndoLast(island.tree());
    expect(propsOf(settled).title, "B's ledger stays: the newest entry is still seq 3").toContain("seq 3");
    // B's `live` stays too: the next write carries B's tip, not A's.
    (propsOf(settled).onClick as () => void)();
    await vi.advanceTimersByTimeAsync(1000);
    const post = api.calls.find((c) => c.options?.method === "POST");
    expect(post?.options?.json, "live is B's: expected_seq 3").toMatchObject({ expected_seq: 3, payload: { event_id: "ev-ending" } });
  });

  // The guard has two clauses, and each refuses a pair the other lets through — so each gets its own witness.
  it("the LEDGER clause: B's ledger ran ahead of its /state; A's pair at the same /state with a shorter ledger stays out", async () => {
    const island = renderIsland(FixtureConsole, baseProps());
    const onEvents = propsOf(findScorePad(island.tree())).onEvents as (events: readonly EventEnvelope[]) => void;
    const FOURTH: EventIn = { ...PAD_SCORED, id: "ev-fourth", seq: 4 };
    api.stateBody = { status: "in_play", last_seq: 3, summary: null, state: {}, outcome: null };
    api.events = [SEEDED, PAD_SCORED, ENDING];
    api.parked = [];
    onEvents([padFired]);
    const resyncA = api.parked;
    // B's ledger read lands after a fourth event committed; its /state was read before it.
    api.parked = null;
    api.events = [SEEDED, PAD_SCORED, ENDING, FOURTH];
    onEvents([padFired]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(propsOf(findUndoLast(island.tree())).title, "B landed: its ledger's seq 4").toContain("seq 4");
    for (const answer of resyncA) answer();
    await vi.advanceTimersByTimeAsync(1000);
    expect(propsOf(findUndoLast(island.tree())).title, "A's shorter ledger stayed out").toContain("seq 4");
  });

  it("the STATE clause: A's /state was read before the ending and its ledger after; B's newer /state stays", async () => {
    const island = renderIsland(FixtureConsole, baseProps());
    const onEvents = propsOf(findScorePad(island.tree())).onEvents as (events: readonly EventEnvelope[]) => void;
    api.stateBody = { status: "in_play", last_seq: 2, summary: null, state: {}, outcome: null };
    api.events = [SEEDED, PAD_SCORED, ENDING];
    api.parked = [];
    onEvents([padFired]);
    const resyncA = api.parked;
    api.parked = null;
    api.stateBody = { status: "in_play", last_seq: 3, summary: null, state: {}, outcome: null };
    onEvents([padFired]);
    await vi.advanceTimersByTimeAsync(1000);
    for (const answer of resyncA) answer();
    await vi.advanceTimersByTimeAsync(1000);
    // Both ledgers end at seq 3, so the ledger cannot tell them apart: `live` is the witness.
    const settled = findUndoLast(island.tree());
    (propsOf(settled).onClick as () => void)();
    await vi.advanceTimersByTimeAsync(1000);
    const post = api.calls.find((c) => c.options?.method === "POST");
    expect(post?.options?.json, "live is B's: expected_seq 3, not A's 2").toMatchObject({ expected_seq: 3 });
  });

  it("the negative pair: answered IN order, both land and the newer one is what shows", async () => {
    const island = renderIsland(FixtureConsole, baseProps());
    const onEvents = propsOf(findScorePad(island.tree())).onEvents as (events: readonly EventEnvelope[]) => void;
    api.events = [SEEDED, PAD_SCORED];
    onEvents([padFired]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(propsOf(findUndoLast(island.tree())).title, "A landed: seq 2").toContain("seq 2");
    api.events = [SEEDED, PAD_SCORED, ENDING];
    onEvents([padFired]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(propsOf(findUndoLast(island.tree())).title, "B landed over it: seq 3").toContain("seq 3");
  });
});

describe("FixtureConsole — the ledger's per-row Void during a pad resync", () => {
  /** Every per-row Void's OPENING TAG, so `disabled` is read off the same
   *  element the probe found rather than off "somewhere in the panel" —
   *  React serialises `disabled=""` BEFORE `data-role` (JSX prop order), so a
   *  one-directional regex silently reports every row enabled. Anchored on
   *  `="` throughout: an omitted prop serialises as `"$undefined"`, and a
   *  bare `disabled` probe would pass in both states. */
  function voidButtonTags(tree: ReactElement[]): string[] {
    const panel = tree.find((e) => e.type === ActivityPanel);
    if (!panel) throw new Error("<ActivityPanel/> not found in the rendered tree");
    const html = renderToStaticMarkup(panel);
    return [...html.matchAll(/<button[^>]*data-role="v3-activity-void"[^>]*>/g)].map((m) => m[0]);
  }

  function firePadEvent(island: ReturnType<typeof renderIsland<ReturnType<typeof baseProps>>>) {
    const onEvents = propsOf(findScorePad(island.tree())).onEvents as (
      events: readonly EventEnvelope[],
    ) => void;
    api.events = [SEEDED, PAD_SCORED];
    onEvents([
      {
        id: "idem-client-fabricated",
        fixtureId: "f1",
        seq: 2,
        type: "football.goal",
        payload: {},
        recordedAt: "2026-08-14T10:05:00.000Z",
        recordedBy: null,
      },
    ]);
  }

  it("renders every row's Void disabled while a pad-triggered resync is in flight", async () => {
    const island = renderIsland(FixtureConsole, baseProps());

    // Discriminating baseline: before any pad event the control is present
    // AND enabled, so the assertion below cannot pass by the button being
    // absent, or by every button in this panel always being disabled.
    const idle = voidButtonTags(island.tree());
    expect(idle.length, "the console's ledger offers a per-row Void at rest").toBeGreaterThan(0);
    expect(idle.filter((tag) => tag.includes('disabled=""'))).toEqual([]);

    firePadEvent(island);

    // The resync's GETs went out synchronously but nothing has resolved, so
    // this render is inside the padSyncing window the user taps into.
    expect(api.calls.some((c) => c.url.includes("/events"))).toBe(true);
    const midFlight = voidButtonTags(island.tree());
    expect(midFlight.length, "the row control must still be offered, not vanish").toBeGreaterThan(0);
    expect(
      midFlight.filter((tag) => !tag.includes('disabled=""')),
      "a Void that silently returns is a dead tap — every row has to READ as unavailable",
    ).toEqual([]);

    await vi.advanceTimersByTimeAsync(1000);

    const settled = voidButtonTags(island.tree());
    expect(settled.length).toBeGreaterThan(0);
    expect(
      settled.filter((tag) => tag.includes('disabled=""')),
      "and it must come back once the ledger is fresh again",
    ).toEqual([]);
  });
});

// W2a Task 12 (loop-H addendum 4, the inert seam; D-O1) — the console hands its pad the SAME stage kind and organiser
// flag its own held block reads. Values that differ from every default, both directions, so a dropped or hard-coded
// prop cannot pass.
describe("FixtureConsole — the pad gets the stage kind and the organiser flag", () => {
  it("passes stageKind and canOrganise through to <ScorePad/> verbatim, for an organiser and for a scorer", () => {
    let checked = 0;
    for (const [stageKind, canOrganise] of [["knockout", false], ["league", true]] as const) {
      const island = renderIsland(FixtureConsole, { ...baseProps(), stageKind, canOrganise });
      const pad = propsOf(findScorePad(island.tree()));
      expect(pad.stageKind, stageKind).toBe(stageKind);
      expect(pad.canOrganise, stageKind).toBe(canOrganise);
      checked++;
    }
    expect(checked).toBe(2);
  });
});
