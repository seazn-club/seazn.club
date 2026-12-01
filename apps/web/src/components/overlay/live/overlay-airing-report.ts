// The airing report queue (sponsor airtime plan T4b, R61; capture spec 2026-11-30 §6.1): on `host=phone` the page reports
// each sponsor card it shows — a `start` when it enters `hold`, an `end` when it leaves — to
// `POST /api/v1/public/fixtures/{id}/overlay/airings` (Bearer = the phone's overlay key, never a query). A pure reducer
// (`nextAiringReport`) plus a transport port (`fetchAiringTransport`) and one thin shell (`createAiringReporter`, one timer).
//
//   items go out as they happen       the first at once; while one request is in flight the rest wait for its answer
//   batches                           at most OVERLAY_AIRING_BATCH_MAX items and OVERLAY_AIRING_BODY_MAX_BYTES of body
//                                     (both the route's own constants: a batch over either is split before sending)
//   a network failure, 429 or 5xx     retried with backoff (2, 4, 8, 16, 30 s, then 30 s) while the page lives — a WRITE
//                                     retry, not a timed read (the overlay plan's "no timed reads" list names it)
//   any other 4xx                     the batch is DROPPED and counted, never retried: a page whose phone is not streaming
//                                     (404 `no_session`) would otherwise retry for its whole life
//   at most 64 held                   past that the oldest go, and the server's end-of-session close estimates what is missing
//
// A 200's `why[]` is read as the route's own `OverlayAiringItemRefusalCode` and counted. The counts are the reporter's
// diagnostics (`snapshot()`); nothing on the page reads them. The key never reaches a log.
import {
  OVERLAY_AIRING_BATCH_MAX,
  OVERLAY_AIRING_BODY_MAX_BYTES,
  OverlayAiringsRecorded,
  type OverlayAiringBatch,
  type OverlayAiringItemRefusalCode,
} from "@/server/api-v1/schemas/overlay-airing";
import type { RelayAiring } from "@/server/api-v1/schemas";

/** Spec §6.1.2: the retry ladder, in ms; the last step repeats. */
export const AIRING_REPORT_BACKOFF_MS: readonly number[] = [2_000, 4_000, 8_000, 16_000, 30_000];
/** Spec §6.1.2: at most this many items held; past it the oldest go. */
export const AIRING_REPORT_HELD_MAX = 64;

export type AiringLimits = { batchMax: number; bodyMaxBytes: number };
const ROUTE_LIMITS: AiringLimits = { batchMax: OVERLAY_AIRING_BATCH_MAX, bodyMaxBytes: OVERLAY_AIRING_BODY_MAX_BYTES };

export type AiringReportCounts = {
  /** Requests handed to the transport. */
  sent: number;
  written: number;
  refused: number;
  refusedBy: Partial<Record<OverlayAiringItemRefusalCode, number>>;
  droppedBatches: number;
  droppedItems: number;
  /** Items dropped because more than AIRING_REPORT_HELD_MAX were waiting. */
  overflowed: number;
  retries: number;
};

export type AiringReportState = {
  /** Waiting, oldest first. */
  held: readonly RelayAiring[];
  /** The batch in flight, or null. */
  sending: readonly RelayAiring[] | null;
  /** Consecutive retryable failures: the backoff ladder's position. */
  failures: number;
  /** Nothing is sent before this time; null when no backoff is running. */
  retryAtMs: number | null;
  counts: AiringReportCounts;
};

export const INITIAL_AIRING_REPORT: AiringReportState = {
  held: [],
  sending: null,
  failures: 0,
  retryAtMs: null,
  counts: { sent: 0, written: 0, refused: 0, refusedBy: {}, droppedBatches: 0, droppedItems: 0, overflowed: 0, retries: 0 },
};

/** What the transport found: the route answered 2xx (`recorded` null when its body was unreadable), the failure is worth
 *  retrying (the network, a 429, a 5xx), or the batch is refused for good (any other status). */
export type AiringAnswer =
  | { kind: "recorded"; recorded: OverlayAiringsRecorded | null }
  | { kind: "retry" }
  | { kind: "drop"; status: number };

export type AiringReportEvent =
  | { kind: "report"; item: RelayAiring }
  | { kind: "answer"; answer: AiringAnswer }
  | { kind: "timer" };

export type AiringReportStep = {
  state: AiringReportState;
  /** The request to make now, or null. */
  send: OverlayAiringBatch | null;
  /** When the queue next wants a `timer` event (a backoff ends), or null. */
  wakeAtMs: number | null;
};

const bodyBytes = (items: readonly unknown[]): number => new TextEncoder().encode(JSON.stringify({ items })).length;

/** The longest prefix of `held` that is at most `batchMax` items and `bodyMaxBytes` of body. An item that alone is over the
 *  body cap goes in `tooBig` and is skipped (the route would refuse the whole request `too_large`). */
function takeBatch(held: readonly RelayAiring[], limits: AiringLimits): { batch: RelayAiring[]; rest: RelayAiring[]; tooBig: number } {
  const batch: RelayAiring[] = [];
  let tooBig = 0;
  let i = 0;
  for (; i < held.length && batch.length < limits.batchMax; i++) {
    const item = held[i]!;
    if (bodyBytes([...batch, item]) > limits.bodyMaxBytes) {
      if (batch.length > 0) break;
      tooBig++; // alone over the cap: never sendable
      continue;
    }
    batch.push(item);
  }
  return { batch, rest: held.slice(i), tooBig };
}

function capped(items: readonly RelayAiring[], counts: AiringReportCounts): { held: readonly RelayAiring[]; counts: AiringReportCounts } {
  const over = items.length - AIRING_REPORT_HELD_MAX;
  if (over <= 0) return { held: items, counts };
  return { held: items.slice(over), counts: { ...counts, overflowed: counts.overflowed + over } };
}

export function nextAiringReport(before: AiringReportState, e: AiringReportEvent, nowMs: number, limits: AiringLimits = ROUTE_LIMITS): AiringReportStep {
  let s = before;
  switch (e.kind) {
    case "report": {
      const c = capped([...s.held, e.item], s.counts);
      s = { ...s, held: c.held, counts: c.counts };
      break;
    }
    case "answer": {
      if (s.sending === null) break; // an answer nobody is waiting for
      const sending = s.sending;
      if (e.answer.kind === "recorded") {
        const r = e.answer.recorded;
        const refusedBy = { ...s.counts.refusedBy };
        for (const why of r?.why ?? []) refusedBy[why] = (refusedBy[why] ?? 0) + 1;
        s = {
          ...s,
          sending: null,
          failures: 0,
          retryAtMs: null,
          counts: { ...s.counts, written: s.counts.written + (r?.written ?? 0), refused: s.counts.refused + (r?.refused ?? 0), refusedBy },
        };
      } else if (e.answer.kind === "retry") {
        // The batch goes back in FRONT: it is the oldest, so a full queue drops IT first (spec: the oldest go).
        const c = capped([...sending, ...s.held], s.counts);
        const wait = AIRING_REPORT_BACKOFF_MS[Math.min(s.failures, AIRING_REPORT_BACKOFF_MS.length - 1)]!;
        s = { ...s, held: c.held, sending: null, failures: s.failures + 1, retryAtMs: nowMs + wait, counts: { ...c.counts, retries: c.counts.retries + 1 } };
      } else {
        s = {
          ...s,
          sending: null,
          counts: { ...s.counts, droppedBatches: s.counts.droppedBatches + 1, droppedItems: s.counts.droppedItems + sending.length },
        };
      }
      break;
    }
    case "timer":
      if (s.retryAtMs !== null && nowMs >= s.retryAtMs) s = { ...s, retryAtMs: null };
      break;
  }
  return flush(s, nowMs, limits);
}

function flush(s: AiringReportState, nowMs: number, limits: AiringLimits): AiringReportStep {
  if (s.sending !== null) return { state: s, send: null, wakeAtMs: null };
  if (s.retryAtMs !== null && nowMs < s.retryAtMs) return { state: s, send: null, wakeAtMs: s.retryAtMs };
  if (s.held.length === 0) return { state: s, send: null, wakeAtMs: null };
  const { batch, rest, tooBig } = takeBatch(s.held, limits);
  const counts = { ...s.counts, droppedItems: s.counts.droppedItems + tooBig };
  if (batch.length === 0) return { state: { ...s, held: rest, counts }, send: null, wakeAtMs: null };
  return {
    state: { ...s, held: rest, sending: batch, counts: { ...counts, sent: counts.sent + 1 } },
    send: { items: batch },
    wakeAtMs: null,
  };
}

export type AiringTransport = (batch: OverlayAiringBatch) => Promise<AiringAnswer>;

/** The route over `fetch`: the key in the Authorization header only, `keepalive` so a request in flight survives the page
 *  closing, no cookies. The route answers 429 and 5xx to be retried; every other 4xx drops the batch. */
export function fetchAiringTransport(deps: { fixtureId: string; key: string; fetchImpl?: typeof fetch }): AiringTransport {
  const url = `/api/v1/public/fixtures/${encodeURIComponent(deps.fixtureId)}/overlay/airings`;
  return async (batch) => {
    let res: Response;
    try {
      res = await (deps.fetchImpl ?? fetch)(url, {
        method: "POST",
        headers: { authorization: `Bearer ${deps.key}`, "content-type": "application/json" },
        body: JSON.stringify(batch),
        keepalive: true,
        credentials: "omit",
        cache: "no-store",
      });
    } catch {
      return { kind: "retry" };
    }
    if (res.status === 429 || res.status >= 500) return { kind: "retry" };
    if (res.ok) {
      const parsed = OverlayAiringsRecorded.safeParse(await res.json().catch(() => null));
      return { kind: "recorded", recorded: parsed.success ? parsed.data : null };
    }
    return { kind: "drop", status: res.status };
  };
}

export interface AiringReporter {
  report(item: RelayAiring): void;
  /** (Re)arm: a retry that was waiting when `stop` ran. Safe to call on a running reporter. */
  start(): void;
  /** The page unmounts: no timer, and an answer that lands later changes nothing. */
  stop(): void;
  snapshot(): AiringReportState;
}

export function createAiringReporter(deps: { transport: AiringTransport; now: () => number }): AiringReporter {
  let state = INITIAL_AIRING_REPORT;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const run = (event: AiringReportEvent) => {
    if (stopped) return;
    clear();
    const at = deps.now();
    const step = nextAiringReport(state, event, at);
    state = step.state;
    if (step.send !== null) {
      // A transport that throws is the network: retried, never thrown into the page.
      void deps.transport(step.send).then(
        (answer) => run({ kind: "answer", answer }),
        () => run({ kind: "answer", answer: { kind: "retry" } }),
      );
    }
    if (step.wakeAtMs !== null) timer = setTimeout(() => run({ kind: "timer" }), Math.max(0, step.wakeAtMs - at));
  };
  return {
    report: (item) => run({ kind: "report", item }),
    start: () => {
      stopped = false;
      run({ kind: "timer" });
    },
    stop: () => {
      stopped = true;
      clear();
    },
    snapshot: () => state,
  };
}
