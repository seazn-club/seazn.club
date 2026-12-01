// The airing report queue (airtime emitter, plan T4b; capture spec 2026-11-30 §6.1.2): the page's sponsor starts and ends,
// batched and sent to `POST /api/v1/public/fixtures/{id}/overlay/airings`. A pure reducer plus a transport port.
//
// Where each expected value comes from (TEST-STRATEGY rule 2): the batch size and the body cap are IMPORTED from the
// route's own schema module (`OVERLAY_AIRING_BATCH_MAX`, `OVERLAY_AIRING_BODY_MAX_BYTES`); every body must PARSE as the
// route's `OverlayAiringBatch`; the per-item refusal words are the route's `OverlayAiringItemRefusalCode`. The backoff
// ladder (2, 4, 8, 16, 30 s) and the 64-item hold are the SPEC's numbers (§6.1.2), typed here because the spec is the
// authority and the module is the thing under test. Anti-vacuity: every sweep says how many it checked, and zero fails.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sceneMomentId, sponsorMomentId } from "@/lib/sponsor-moment-id";
import {
  OVERLAY_AIRING_BATCH_MAX,
  OVERLAY_AIRING_BODY_MAX_BYTES,
  OverlayAiringBatch,
  OverlayAiringItemRefusalCode,
  OverlayAiringsRecorded,
} from "@/server/api-v1/schemas/overlay-airing";
import type { RelayAiring } from "@/server/api-v1/schemas";
import {
  AIRING_REPORT_BACKOFF_MS,
  AIRING_REPORT_HELD_MAX,
  INITIAL_AIRING_REPORT,
  createAiringReporter,
  fetchAiringTransport,
  nextAiringReport,
  type AiringAnswer,
  type AiringReportEvent,
  type AiringReportState,
} from "../overlay-airing-report";

const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const at = (ms: number) => new Date(T0 + ms).toISOString();

/** A break card's start, as the tracker builds it (`rotation`, a break kind), keyed on seq `n`. */
const start = (n: number, ms = 0): RelayAiring => ({
  kind: "start", momentId: sponsorMomentId(n, "over_end"), cardId: `card-${n}`, style: "lower_third", source: "rotation", breakKind: "over_end", at: at(ms),
});
const end = (n: number, ms = 8_000, cutShort = false): RelayAiring => ({ kind: "end", momentId: sponsorMomentId(n, "over_end"), at: at(ms), cutShort });
const showing = (bucket: number): RelayAiring => ({
  kind: "start", momentId: sceneMomentId("starting", bucket), cardId: "card-s", style: "banner", source: "scene", breakKind: null, at: at(0),
});

function drive() {
  let state: AiringReportState = INITIAL_AIRING_REPORT;
  const sent: { at: number; items: readonly unknown[] }[] = [];
  let wake: number | null = null;
  const apply = (event: AiringReportEvent, now: number) => {
    const r = nextAiringReport(state, event, now);
    state = r.state;
    wake = r.wakeAtMs;
    if (r.send !== null) sent.push({ at: now, items: r.send.items });
    return r;
  };
  return {
    report: (item: RelayAiring, now = 0) => apply({ kind: "report", item }, now),
    answer: (answer: AiringAnswer, now = 0) => apply({ kind: "answer", answer }, now),
    timer: (now: number) => apply({ kind: "timer" }, now),
    sent,
    wake: () => wake,
    state: () => state,
  };
}
const OK: AiringAnswer = { kind: "recorded", recorded: { written: 1, refused: 0, why: [] } };

describe("the airing report queue (pure)", () => {
  it("premises: the spec's numbers, and the route's batch cap and body cap are real", () => {
    expect(AIRING_REPORT_BACKOFF_MS).toEqual([2_000, 4_000, 8_000, 16_000, 30_000]);
    expect(AIRING_REPORT_HELD_MAX).toBe(64);
    expect(OVERLAY_AIRING_BATCH_MAX).toBeGreaterThan(0);
    expect(OVERLAY_AIRING_BODY_MAX_BYTES).toBeGreaterThan(0);
  });

  it("the empty case: a queue nothing was reported to sends nothing, asks for no timer, and a stray timer does nothing", () => {
    const d = drive();
    d.timer(0);
    d.timer(60_000);
    expect(d.sent).toEqual([]);
    expect(d.wake()).toBeNull();
    expect(d.state().held).toEqual([]);
  });

  it("items go out as they happen: the first at once, as ONE item, and the body parses as the route's batch", () => {
    const d = drive();
    d.report(start(1));
    expect(d.sent).toHaveLength(1);
    expect(OverlayAiringBatch.safeParse({ items: d.sent[0]!.items }).success).toBe(true);
    expect(d.sent[0]!.items).toEqual([start(1)]);
  });

  it("while one batch is in flight, later items wait; on its answer they go in ONE next batch, in order", () => {
    const d = drive();
    d.report(start(1), 0);
    d.report(end(1), 100);
    d.report(start(2), 200);
    expect(d.sent, "one request in flight").toHaveLength(1);
    d.answer(OK, 300);
    expect(d.sent).toHaveLength(2);
    expect(d.sent[1]!.items).toEqual([end(1), start(2)]);
  });

  it("batches are at most OVERLAY_AIRING_BATCH_MAX items, every body parses as the route's batch (counted)", () => {
    const d = drive();
    const total = OVERLAY_AIRING_BATCH_MAX * 2 + 3;
    d.report(start(0), 0); // in flight
    for (let n = 1; n <= total; n++) d.report(start(n), n);
    let checked = 0;
    for (let t = 1_000; d.sent.length < 4 && t < 10_000; t += 100) d.answer(OK, t);
    for (const s of d.sent) {
      expect(s.items.length, "batch size").toBeLessThanOrEqual(OVERLAY_AIRING_BATCH_MAX);
      expect(OverlayAiringBatch.safeParse({ items: s.items }).success).toBe(true);
      checked += s.items.length;
    }
    expect(d.sent.length, "requests made").toBeGreaterThanOrEqual(3);
    expect(checked, "items checked").toBe(1 + Math.min(total, AIRING_REPORT_HELD_MAX));
  });

  it("a batch over the body cap is SPLIT before sending: each request is at most the cap in UTF-8 bytes (the cap lowered so legal items can reach it)", () => {
    // Real items are far under 16 KiB a batch (the route's schema bounds each field), so the cap is passed in: three of THESE items
    // fit and four do not. The default cap is the route's (`OVERLAY_AIRING_BODY_MAX_BYTES`, the previous rows).
    const bytes = (items: readonly unknown[]) => new TextEncoder().encode(JSON.stringify({ items })).length;
    const items = Array.from({ length: 10 }, (_, n) => start(n, n));
    const cap = bytes(items.slice(0, 3));
    expect(bytes(items.slice(0, 4)), "premise: four items are over this cap").toBeGreaterThan(cap);
    let state: AiringReportState = INITIAL_AIRING_REPORT;
    const sent: (readonly unknown[])[] = [];
    const apply = (event: AiringReportEvent, now: number) => {
      const r = nextAiringReport(state, event, now, { batchMax: OVERLAY_AIRING_BATCH_MAX, bodyMaxBytes: cap });
      state = r.state;
      if (r.send !== null) sent.push(r.send.items);
    };
    apply({ kind: "report", item: items[0]! }, 0); // in flight alone
    for (const item of items.slice(1)) apply({ kind: "report", item }, 1);
    for (let t = 10; state.held.length > 0 || state.sending !== null; t += 10) apply({ kind: "answer", answer: OK }, t);
    for (const batch of sent) expect(bytes(batch), "request body bytes").toBeLessThanOrEqual(cap);
    expect(sent.flat(), "every item went out once, in order").toEqual(items);
    expect(sent.length, "split into more than two requests").toBeGreaterThanOrEqual(4);
  });

  it("an item that alone is over the body cap is dropped, counted, and the items behind it still go", () => {
    const bytes = (items: readonly unknown[]) => new TextEncoder().encode(JSON.stringify({ items })).length;
    const small = start(1);
    const cap = bytes([small]);
    const huge = { ...start(2), cardId: "c".repeat(80) };
    expect(bytes([huge]), "premise: the huge item alone exceeds the cap").toBeGreaterThan(cap);
    let state: AiringReportState = INITIAL_AIRING_REPORT;
    const sent: (readonly unknown[])[] = [];
    const apply = (event: AiringReportEvent, now: number) => {
      const r = nextAiringReport(state, event, now, { batchMax: OVERLAY_AIRING_BATCH_MAX, bodyMaxBytes: cap });
      state = r.state;
      if (r.send !== null) sent.push(r.send.items);
    };
    apply({ kind: "report", item: small }, 0);
    apply({ kind: "report", item: huge }, 1);
    apply({ kind: "report", item: small }, 2);
    apply({ kind: "answer", answer: OK }, 3);
    apply({ kind: "answer", answer: OK }, 4);
    expect(state.counts.droppedItems).toBe(1);
    expect(sent.flat()).toEqual([small, small]);
  });

  it("a network failure, a 429 and a 5xx retry, at the spec's backoff 2, 4, 8, 16, 30, 30 s; the SAME items go again", () => {
    const d = drive();
    d.report(start(1), 0);
    const first = d.sent[0]!.items;
    let now = 0;
    const waits: number[] = [];
    for (let i = 0; i < AIRING_REPORT_BACKOFF_MS.length + 1; i++) {
      d.answer({ kind: "retry" }, now);
      const wake = d.wake();
      expect(wake, "a retry asks for a timer").not.toBeNull();
      waits.push(wake! - now);
      expect(d.sent, "nothing is sent before the timer").toHaveLength(i + 1);
      now = wake!;
      d.timer(now);
      expect(d.sent).toHaveLength(i + 2);
      expect(d.sent[i + 1]!.items, "the same items").toEqual(first);
    }
    expect(waits).toEqual([...AIRING_REPORT_BACKOFF_MS, AIRING_REPORT_BACKOFF_MS.at(-1)]);
    // A success resets the ladder.
    d.answer(OK, now);
    d.report(start(2), now + 1);
    d.answer({ kind: "retry" }, now + 2);
    expect(d.wake()! - (now + 2), "the ladder starts again").toBe(AIRING_REPORT_BACKOFF_MS[0]);
  });

  it("an early timer does not send during the backoff; new items wait for it, then go with the retried ones", () => {
    const d = drive();
    d.report(start(1), 0);
    d.answer({ kind: "retry" }, 0);
    d.report(end(1), 500);
    d.timer(1_000);
    expect(d.sent, "still backing off").toHaveLength(1);
    d.timer(AIRING_REPORT_BACKOFF_MS[0]!);
    expect(d.sent).toHaveLength(2);
    expect(d.sent[1]!.items).toEqual([start(1), end(1)]);
  });

  it("any OTHER 4xx drops the batch, counted, never retried; the next items still go", () => {
    const statuses = [401, 404, 413, 422];
    let checked = 0;
    for (const status of statuses) {
      const d = drive();
      d.report(start(1), 0);
      d.report(end(1), 10);
      d.answer({ kind: "drop", status }, 20);
      expect(d.wake(), `${status}: no retry timer`).toBeNull();
      expect(d.sent, `${status}: the dropped batch is not re-sent`).toHaveLength(2); // the first, then the item held behind it
      expect(d.state().counts.droppedBatches).toBe(1);
      expect(d.state().counts.droppedItems, "the dropped batch's items").toBe(1);
      d.answer(OK, 30);
      expect(d.state().held).toEqual([]);
      checked++;
    }
    expect(checked, "statuses checked").toBe(statuses.length);
  });

  it("a 200 is read as OverlayAiringsRecorded: written and per-item refusals counted by the route's own words", () => {
    const d = drive();
    const words = OverlayAiringItemRefusalCode.options;
    d.report(start(1), 0);
    d.answer({ kind: "recorded", recorded: { written: 3, refused: words.length, why: [...words] } }, 10);
    const counts = d.state().counts;
    expect(counts.written).toBe(3);
    expect(counts.refused).toBe(words.length);
    for (const w of words) expect(counts.refusedBy[w], w).toBe(1);
    expect(words.length, "refusal words counted").toBeGreaterThan(5);
    // The same words counted again accumulate.
    d.report(start(2), 20);
    d.answer({ kind: "recorded", recorded: { written: 0, refused: 1, why: ["no_start"] } }, 30);
    expect(d.state().counts.refusedBy.no_start).toBe(2);
    // The route's own answer shape parses (the transport reads it with this).
    expect(OverlayAiringsRecorded.safeParse({ written: 0, refused: 1, why: ["no_start"] }).success).toBe(true);
  });

  it("at most 64 items are held, the OLDEST dropped, and counted", () => {
    const d = drive();
    d.report(start(0), 0); // in flight: everything after it is held
    const extra = AIRING_REPORT_HELD_MAX + 5;
    for (let n = 1; n <= extra; n++) d.report(start(n), n);
    const held = d.state().held;
    expect(held).toHaveLength(AIRING_REPORT_HELD_MAX);
    expect((held[0] as { momentId: string }).momentId, "the oldest five are gone").toBe(sponsorMomentId(6, "over_end"));
    expect((held.at(-1) as { momentId: string }).momentId).toBe(sponsorMomentId(extra, "over_end"));
    expect(d.state().counts.overflowed).toBe(5);
  });

  it("a retried batch folds back in FRONT of the held items and the 64 cap still holds", () => {
    const d = drive();
    d.report(start(0), 0);
    for (let n = 1; n <= AIRING_REPORT_HELD_MAX; n++) d.report(start(n), n);
    d.answer({ kind: "retry" }, 100);
    expect(d.state().held.length).toBeLessThanOrEqual(AIRING_REPORT_HELD_MAX);
    expect((d.state().held[0] as { momentId: string }).momentId, "the retried item is the OLDEST, so it is the one dropped").toBe(sponsorMomentId(1, "over_end"));
    expect(d.state().counts.overflowed).toBe(1);
  });

  it("a scene showing's items are items like any other", () => {
    const d = drive();
    d.report(showing(5), 0);
    expect(OverlayAiringBatch.safeParse({ items: d.sent[0]!.items }).success).toBe(true);
  });
});

describe("the reporter (the shell: the transport, one timer)", () => {
  beforeEach(() => vi.useFakeTimers({ now: T0 }));
  afterEach(() => vi.useRealTimers());

  it("sends through the transport, retries a retry answer after the backoff, and stop clears the timer", async () => {
    const bodies: unknown[] = [];
    const answers: AiringAnswer[] = [{ kind: "retry" }, OK];
    const transport = vi.fn(async (batch: { items: readonly unknown[] }) => {
      bodies.push(batch);
      return answers.shift() ?? OK;
    });
    const r = createAiringReporter({ transport, now: () => Date.now() });
    r.report(start(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount(), "the backoff timer").toBe(1);
    await vi.advanceTimersByTimeAsync(AIRING_REPORT_BACKOFF_MS[0]! - 1);
    expect(transport).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(bodies[1], "the same body again").toEqual(bodies[0]);
    expect(r.snapshot().counts.written).toBe(1);
    // stop clears a pending retry.
    answers.push({ kind: "retry" });
    r.report(start(2));
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    r.stop();
    expect(vi.getTimerCount()).toBe(0);
    // ...and start re-arms it when something is still held.
    r.start();
    expect(vi.getTimerCount(), "start re-arms the pending retry").toBe(1);
  });

  it("after stop (the page unmounts): a late answer changes nothing and arms no timer, and a new report sends nothing", async () => {
    let release: (answer: AiringAnswer) => void = () => {};
    const transport = vi.fn(() => new Promise<AiringAnswer>((resolve) => { release = resolve; }));
    const r = createAiringReporter({ transport, now: () => Date.now() });
    r.report(start(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(transport, "premise: a request is in flight").toHaveBeenCalledTimes(1);
    r.stop();
    const before = r.snapshot();
    release({ kind: "retry" }); // the request of a page that has gone fails late: it would be held for a backoff retry
    await vi.advanceTimersByTimeAsync(0);
    expect(r.snapshot(), "the late answer changes nothing").toEqual(before);
    expect(vi.getTimerCount(), "and arms no backoff timer").toBe(0);
    r.report(start(2));
    await vi.advanceTimersByTimeAsync(AIRING_REPORT_BACKOFF_MS[0]!);
    expect(r.snapshot(), "a report after stop is not taken").toEqual(before);
    expect(transport, "and nothing more is sent").toHaveBeenCalledTimes(1);
  });

  it("a transport that throws is a network failure: retried, never thrown into the page", async () => {
    let calls = 0;
    const transport = vi.fn(async () => {
      calls++;
      if (calls === 1) throw new TypeError("network down");
      return OK;
    });
    const r = createAiringReporter({ transport, now: () => Date.now() });
    expect(() => r.report(start(1))).not.toThrow();
    await vi.advanceTimersByTimeAsync(AIRING_REPORT_BACKOFF_MS[0]!);
    expect(calls).toBe(2);
  });
});

describe("the fetch transport", () => {
  const route = (id: string) => `/api/v1/public/fixtures/${id}/overlay/airings`;
  const batch = { items: [start(1)] };

  it("POSTs the batch with the Bearer key in the header, never in the URL, and keepalive set", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ written: 1, refused: 0, why: [] }), { status: 200 });
    }) as typeof fetch;
    const send = fetchAiringTransport({ fixtureId: "11111111-2222-3333-4444-555555555555", key: "KEY.sig", fetchImpl });
    const answer = await send(batch);
    expect(answer).toEqual({ kind: "recorded", recorded: { written: 1, refused: 0, why: [] } });
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe(route("11111111-2222-3333-4444-555555555555"));
    expect(url, "the key is never in the URL").not.toContain("KEY");
    expect(init.method).toBe("POST");
    expect(init.keepalive).toBe(true);
    expect(init.credentials, "no cookies: the key is the only credential").toBe("omit");
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe("Bearer KEY.sig");
    expect(headers.get("content-type")).toContain("application/json");
    expect(JSON.parse(init.body as string)).toEqual(JSON.parse(JSON.stringify(batch)));
  });

  it("answers by status: 429 and 5xx retry, every other 4xx drops (counted rows), an unreadable 200 still counts as recorded", async () => {
    const cases: [number, AiringAnswer][] = [
      [429, { kind: "retry" }],
      [500, { kind: "retry" }],
      [503, { kind: "retry" }],
      [401, { kind: "drop", status: 401 }],
      [404, { kind: "drop", status: 404 }],
      [413, { kind: "drop", status: 413 }],
      [422, { kind: "drop", status: 422 }],
      [200, { kind: "recorded", recorded: null }],
    ];
    let checked = 0;
    for (const [status, want] of cases) {
      const send = fetchAiringTransport({
        fixtureId: "f1",
        key: "k",
        fetchImpl: (async () => new Response(status === 200 ? "not json" : "{}", { status })) as typeof fetch,
      });
      expect(await send(batch), String(status)).toEqual(want);
      checked++;
    }
    expect(checked).toBe(cases.length);
  });

  it("a rejected fetch (the network) is a retry", async () => {
    const send = fetchAiringTransport({ fixtureId: "f1", key: "k", fetchImpl: (async () => { throw new TypeError("offline"); }) as typeof fetch });
    expect(await send(batch)).toEqual({ kind: "retry" });
  });
});
