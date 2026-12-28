// Real ScoringTransport over fetch (S10/#419 W8, network-wiring pass). The
// two auth modes differ ONLY in headers: session rides the browser's own
// cookie (no header — same as fixture-console.tsx's own apiV1() calls),
// device-link sends `Authorization: Bearer dl_...` exactly as
// device-score-pad.tsx does today (device-score-pad.tsx:90-97) — the token
// string itself already carries the `dl_` prefix (server/api-v1/auth.ts's
// DEVICE_LINK_PREFIX), so `Bearer ${token}` reproduces it verbatim.
//
// No retry loop here — deliberately. queue.ts/pipeline.ts already own
// ordering and retry (that is the entire point of the offline queue); a
// transport that also retried would race the queue's own bookkeeping.
//
// Deviation from pipeline.ts's `ScoringTransport`: this file adds a FOURTH
// read, `fetchState`, via `PadTransport extends ScoringTransport` rather
// than editing that interface. Reason: `AppendSuccess.state_summary` (the
// POST ack's own field — pipeline.ts/types.ts) is `SportModule.summary
// (state)` — a separate, smaller DISPLAY projection
// (packages/engine/src/sport/module.ts) — not the raw fold `State`
// (`match_states.state`, server/usecases/fixtures.ts's `FixtureStateOut`).
// use-pad-pipeline.ts's reconciliation step ("optimistic state against the
// server `state`") needs the real thing, which only `GET .../state` carries.
// Additive: pipeline.ts and its already-shipped tests need no changes.
import { z } from "zod";
import type { AppendCallResult, AppendEventBody, ScoringTransport } from "./pipeline";
import type { AppendSuccess, LedgerSlotEvent } from "./types";
import { createServerOffset, offsetSampleOf } from "./server-offset";
import { NEXT_MATCH_STARTED_CODE, nextMatchRefOf } from "../../../lib/next-match-started";
import { isLevelResultReason } from "../../../lib/level-result-reason";
import { isSettleRefusalReason } from "../../../lib/settle-refusal-reason";
import { isDivisionGateReason } from "../../../lib/division-phase";
import { timeCalledRefusalReasonOf } from "../../../lib/time-called-reason";
import { SET_SCORE_UNREACHABLE, setScoreRuleOf } from "../../../lib/set-score-refusal";
import type { WithdrawalPreview } from "@/lib/withdrawal-consequence";
import { FIXTURE_PLAYERS_CHANGED } from "../../../lib/players-changed";

// Review finding 1: listEventsSince previously cast the ledger JSON straight
// to LedgerSlotEvent[] with no runtime validation, so an OMITTED
// recorded_by/device_link_id key came back `undefined` at runtime despite
// the type saying `string | null` — a strict `===` in pipeline.ts's
// resolveConflict would then read an already-applied own event as FOREIGN
// and resend a real duplicate. `.nullish()` accepts either an absent key OR
// an explicit `null` and the `.transform` collapses both to a real `null`,
// so this boundary hands resolveConflict exactly the type it already
// declares, and any OTHER shape change (a renamed/mistyped field) surfaces
// as a thrown parse error here instead of a silent mis-compare downstream.
//
// S12/#421: `id`/`recorded_at` joined the two identity fields above —
// use-pad-pipeline.ts needs both to widen a polled/realtime ledger row into
// a foldable `EventEnvelope` (its own `ledgerSlotToEnvelope`). Unlike
// recorded_by/device_link_id, score_events.id/.recorded_at are NOT NULL
// columns (db/migration/v2-engine/tables/V216__score_events.sql) — the real
// server response never omits or nulls either — so these get the SAME
// rigor applied to `seq`/`type` below (a required, non-nullish
// `z.string()`): a row missing one is a genuine wire-contract violation and
// should hard-fail here, not silently degrade. (LedgerSlotEvent's own TYPE
// still marks both optional, for a DIFFERENT, TS-compile-time reason — see
// its JSDoc in types.ts.)
//
// R5 — `voids_event_id` is now KEPT, not validated-then-dropped. Dropping it
// here was the wire half of a real defect: the server has always sent the
// field (`EventOut`, server/usecases/fixtures.ts; `ScoreEvent`,
// server/api-v1/schemas/scoring.ts), but every void this pad learned about through a
// POLL rather than through its own submission arrived with no target at all,
// so use-pad-pipeline.ts's `ledgerSlotToEnvelope` widened it into a
// `core.void` naming nothing and the engine's `resolveVoids` rejected the
// fold from that point on — a second referee's undo, or the fixture
// console's, froze this device's pad behind a rejection banner. Nullable on
// the wire (only a core.void ever carries one), and `.nullish()` for the same
// absent-key-vs-explicit-null reason as the two identity fields below.
const ledgerSlotEventSchema = z.object({
  id: z.string(),
  seq: z.number(),
  type: z.string(),
  payload: z.unknown(),
  recorded_at: z.string(),
  recorded_by: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  device_link_id: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  voids_event_id: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  // The write's own key, which is how a pad knows a row it reads is a tap it still has queued (use-pad-pipeline.ts,
  // `retireLanded`). Absent from a server that does not send it: the pad then waits for the resend's answer, as before.
  idempotency_key: z.string().nullish(),
});
const ledgerSlotEventsSchema = z.array(ledgerSlotEventSchema);

/**
 * The ack as the pipeline may trust it. Every field rides through untouched
 * (no stricter than before), except `event_id`: the ack's stamp becomes the
 * pad's ledger id for the row, so anything that is not a non-empty string is
 * DROPPED rather than passed on — an entry under a junk id is exactly as
 * unresolvable to a later void as one under the pad's own minted key, and a
 * missing id falls back to that key honestly (`AppendSuccess.event_id`).
 */
function appendSuccessOf(data: AppendSuccess): AppendSuccess {
  const {
    event_id: eventId,
    rules_version: rulesVersion,
    void_event: voidEvent,
    ...rest
  } = data as Omit<AppendSuccess, "event_id" | "rules_version" | "void_event"> & {
    event_id?: unknown;
    rules_version?: unknown;
    void_event?: unknown;
  };
  // W2c Task 15: the rules version likewise — a version the pad would reload on must be one (`rulesVersionOf`).
  const version = rulesVersionOf(rulesVersion);
  // R55: the Correct's void — the pad acks a queued entry from it, so a malformed one is no answer at all.
  const v = voidEvent as { seq?: unknown; event_id?: unknown } | null | undefined;
  const voidOk =
    typeof v === "object" && v !== null && Number.isInteger(v.seq) && typeof v.event_id === "string" && v.event_id.length > 0;
  return {
    ...rest,
    ...(typeof eventId === "string" && eventId.length > 0 ? { event_id: eventId } : {}),
    ...(version !== undefined ? { rules_version: version } : {}),
    ...(voidOk ? { void_event: { seq: v!.seq as number, event_id: v!.event_id as string } } : {}),
  };
}

/** A rules version as the wire may say it (W2c Task 15, X-SR-7): a non-negative integer, else nothing — never a hole
 *  the pad would compare against. */
export function rulesVersionOf(v: unknown): number | undefined {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined;
}

/** Session vs device-link — the one fact that changes the outgoing request. */
export type PadAuthMode = { kind: "session" } | { kind: "device_link"; token: string };

export function authHeadersFor(auth: PadAuthMode): Record<string, string> {
  return auth.kind === "device_link" ? { Authorization: `Bearer ${auth.token}` } : {};
}

export interface TransportInit {
  /** Injectable fetch — defaults to the global. Every transport.test.ts case
   *  injects a double; no server is ever contacted from this suite. */
  fetchFn?: typeof fetch;
  /** Injectable clock for the server-time offset (S2-5 ruling 107) — defaults to `Date.now`. */
  now?: () => number;
}

/** `GET /api/v1/fixtures/{id}/state`, narrowed to what use-pad-pipeline.ts's
 *  reconciliation needs — mirrors server/usecases/fixtures.ts's
 *  `FixtureStateOut` shape without importing it (that module is
 *  `@/server/**`, banned from this bundle by the purity gate below). */
export interface FixtureStateResult {
  status: string;
  last_seq: number;
  state: unknown;
  summary: unknown;
  outcome: unknown;
}

/** W2c Task 15 (X-SR-7, owner P-1) — `GET /api/v1/fixtures/{id}/rules`: the rules a match plays by now. Mirrors
 *  `FixtureCurrentRules` (api-v1/schemas/stages.ts) without importing it, for the same reason as `FixtureStateResult`. */
export interface FixtureRulesResult {
  cfg: unknown;
  rules_version: number;
  /** The format in the reader's language, or null when there is none to say. */
  format_line: string | null;
}

/** `ScoringTransport` plus the one read pipeline.ts's own append/replay
 *  protocol never needed. See the file header for why this extends rather
 *  than edits that interface. */
export interface PadTransport extends ScoringTransport {
  fetchState(fixtureId: string): Promise<FixtureStateResult>;
  /** W2c Task 15 — what the pad reloads after a correction (409 FIXTURE_RULES_CHANGED, or an ack naming a newer
   *  version). Optional so a hand-rolled test transport need not grow one; both real transports have it, and a pad
   *  whose transport lacks it keeps its rules (its taps are still refused, never applied under the new ones). */
  getRules?(fixtureId: string): Promise<FixtureRulesResult>;
  /** S2-5 ruling 107 — how far the server's clock is ahead of this device's, in ms: the median of the last few samples
   *  of the `Date` header on the `/events` calls (`server-offset.ts`), null until one is taken. The server's now is
   *  `Date.now() + (offset ?? 0)`. Optional so a hand-rolled test transport need not grow one. */
  serverOffsetMs?(): number | null;
  /** W5 T8b (X-WDT-10, ruling 289) — what a disqualification recorded in this match would do to `entrantId` (the cascade's
   *  own decision, read-only), shown on the sanction ending before its Confirm. Optional so a hand-rolled test transport
   *  need not grow one; a pad whose transport lacks it shows the read-back alone, as before. */
  getWithdrawalPreview?(fixtureId: string, entrantId: string): Promise<WithdrawalPreview>;
}

interface V1Envelope<T> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string; [k: string]: unknown };
  requestId?: string;
}

/**
 * Did this body actually come from OUR API?
 *
 * `ok` is the v1 envelope's one unconditional field (`http.ts` writes it on
 * every response, success or failure), so a boolean `ok` on an object is the
 * cheapest complete test. An HTML challenge page fails at `res.json()`; a
 * JSON error page from some intermediary parses but has no `ok`.
 *
 * Deliberately NOT a `cf-mitigated` header sniff: that couples the pad's
 * transport to one vendor's header name, and rots the day it is renamed or
 * another proxy sits in front. The envelope is OUR contract, so it is the
 * thing we are entitled to test for.
 */
function isV1Envelope(raw: unknown): raw is V1Envelope<unknown> {
  return typeof raw === "object" && raw !== null && typeof (raw as { ok?: unknown }).ok === "boolean";
}

interface ParsedResponse<T> {
  body: V1Envelope<T>;
  /** False when the body was unparseable OR parsed into something that is not
   *  our envelope — i.e. this response was written by something that is not
   *  our API. `appendEvent` uses it to tell an intermediary's 403 from ours. */
  fromOurApi: boolean;
}

async function parseEnvelope<T>(res: Response): Promise<ParsedResponse<T>> {
  const fallback: V1Envelope<T> = {
    ok: false,
    error: { code: "UNKNOWN", message: `request failed (${res.status})` },
  };
  try {
    const raw: unknown = await res.json();
    return isV1Envelope(raw) ? { body: raw as V1Envelope<T>, fromOurApi: true } : { body: fallback, fromOurApi: false };
  } catch {
    return { body: fallback, fromOurApi: false };
  }
}

/** Shared by every GET this file makes: throws on any failure (a thrown
 *  fetch OR a non-2xx/`ok:false` response) rather than returning a sentinel
 *  — matching `ScoringTransport.listEventsSince`/`getLastSeq`'s own
 *  documented contract ("May reject; sendOne treats a rejection the same as
 *  ... unavailable", pipeline.ts). */
export async function readV1Envelope<T>(res: Response): Promise<T> {
  const { body } = await parseEnvelope<T>(res);
  if (!res.ok || body.ok === false || body.data === undefined) {
    throw new ReadFailed(res.status, body.error?.message ?? `request failed (${res.status})`);
  }
  return body.data;
}

/** The server answered a read, and gave nothing. */
class ReadFailed extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Whether the server will not answer this read, however often it is asked: this phone is not let in, or the match has gone. */
export const isRefusedRead = (err: unknown): boolean => err instanceof ReadFailed && isPermanentRefusal(err.status);

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : "network request failed";
}

/**
 * `Retry-After`, in milliseconds, or null when the server did not send a
 * usable one.
 *
 * The anchored digits test is load-bearing and is the same one
 * `server/relay/fly-client.ts` applies to Fly's 429s: `Retry-After` is legally
 * EITHER delta-seconds OR an HTTP-date, and `Number("Wed, 21 Oct 2026 …")` is
 * NaN. A NaN delay compares false against every `<` and `>`, so the entry
 * carrying it would either never wait or never send, depending on which side
 * of the comparison saw it. Unparseable means absent, never guessed.
 *
 * Since capture QR v2 (T8c, 2026-10) the app's own limiter sends it on every
 * 429 (lib/rate-limit.ts: the window's true remaining seconds), and this is
 * how the pad obeys it rather than second-guessing it.
 */
export function retryAfterMsOf(res: Response): number | null {
  const raw = res.headers.get("retry-after");
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  return Number(trimmed) * 1000;
}

/**
 * The two 4xx statuses that genuinely invite the SAME request again — 408 is
 * "you took too long, try again" and 429 is "slow down and try again". Both
 * are transient by the server's own definition, which is exactly what the
 * offline queue exists to ride out.
 */
const RETRYABLE_CLIENT_STATUS: ReadonlySet<number> = new Set([408, 429]);

/**
 * The 409s no `expected_seq` can ever satisfy.
 *
 * A 409 normally means "your write is fine, its expected_seq is stale" and the
 * pipeline's replay protocol renegotiates it. These four do not mean that. The
 * server is refusing the UNDO ITSELF — the target is missing, already struck,
 * or is a void that cannot be voided (`server/usecases/scoring.ts`'s undo
 * path).
 *
 * Renegotiating them resends a request that fails identically, which
 * `pipeline.ts` answers with `stayed-queued`/`conflict-again`, which
 * `drainQueue` answers by leaving the event at the HEAD — blocking every write
 * behind it, permanently and silently (`use-pad-pipeline.ts` only raises the
 * offline chip for `network`). Measured on staging 2026-09-21: 10 queued
 * actions behind one already-undone void, while the pad went on showing a
 * score that had stopped being true.
 *
 * NEXT_MATCH_STARTED (owner ruling 2026-09-23, `server/engine-db/fed-seats.ts`)
 * is the fifth: a void that would erase a knockout result whose next match has
 * already started. Only voiding that next match first changes the answer — a
 * resend never does.
 *
 * An UNRECOGNISED code stays renegotiable on purpose: an un-migrated server
 * sends a bare `CONFLICT`, and a new client must not wedge against it.
 *
 * Exported for its paired test only — nothing else imports it. That test pins
 * this set against the terminal 409s the server actually throws, so a new one
 * cannot arrive server-side without an entry here.
 */
export const TERMINAL_CONFLICT_CODES: ReadonlySet<string> = new Set([
  "UNDO_NOOP",
  "UNDO_TARGET_MISSING",
  "UNDO_ALREADY_VOIDED",
  "UNDO_NOT_UNDOABLE",
  // 2026-11-10: a cricket wicket with a later ball behind it. Only voiding the balls after it first changes the answer.
  "UNDO_WICKET_NOT_LATEST",
  // W5 T8b review I1: the Undo of a forfeit whose disqualification withdrew her from the table (`usecases/withdrawal.ts`).
  // Only Reinstate changes the answer.
  "UNDO_DQ_USE_REINSTATE",
  NEXT_MATCH_STARTED_CODE,
  // W2a (review M-1): the engine's 409s about the write's CONTENT — a generic draw or a finalize the bracket refuses
  // (LEVEL_RESULT_IN_BRACKET), a settle or a tie-break that does not apply. A resend is refused identically; as a
  // "conflict" they parked at the queue head and the scorer never saw "Enter the winner".
  "LEVEL_RESULT_IN_BRACKET",
  "SETTLE_NOT_APPLICABLE",
  "TIEBREAK_NOT_APPLICABLE",
  // W2b: the forfeit and walkover refusals are about the write's content too — a reason the phase does not admit, a
  // forfeit over an abandon that must be settled or voided first, a double walkover with no next match, a bracket
  // seat whose entrant departed. A resend is refused identically.
  "FORFEIT_REASON_WRONG_PHASE",
  "ABANDONED_SETTLE_OR_VOID",
  "DOUBLE_WALKOVER_NO_NEXT_MATCH",
  "STAGE_SEAT_DEPARTED",
  // W2c Task 15 (X-SR-7, owner P-1 "A"): a tap made under rules the organiser has since corrected. Never renegotiable —
  // a resend under a new seq would apply an old-rules tap under the new rules, the one thing the check exists to stop.
  // The pad drops it, says so, and reloads the rules (use-pad-pipeline.ts).
  "FIXTURE_RULES_CHANGED",
  // Fix round 4 (item 7): a tap made for players who no longer play this match. Sent again it would be recorded for the new ones, the one thing the check
  // exists to stop. The pad drops it and says so, and the page loads the new names (`players-changed-gate.tsx`).
  FIXTURE_PLAYERS_CHANGED,
  // Joint winners were declared on this final: nothing more is recorded on it until the organiser undoes them.
  "FINAL_JOINT_WINNERS_DECLARED",
]);

/**
 * Scorer sheets §4.5 — refusals that end what THIS SURFACE may do on the
 * fixture, not only this one write. The transport already classifies them as
 * `rejected` with their code (a 403 carrying our envelope, below); the
 * pipeline drops the write like any rejection. What these add is a signal to
 * the CHROME around the pad (`onTerminalRefusal`), which must change screens.
 * Each member is pinned against the server source that sends it.
 *
 * A string literal, not an import: `@/server/**` is banned from this bundle
 * (`__tests__/server-boundary.test.ts`), so `transport.test.ts` pins each
 * member against `usecases/carried-forward.ts` read as text.
 */
export const CHROME_TERMINAL_CODES: ReadonlySet<string> = new Set(["RESULT_CARRIED_FORWARD"]);

/** The 401s of a link or a session that has ended: about whoever asks, not about the entry. */
export const ACCESS_ENDED_CODES: ReadonlySet<string> = new Set(["LINK_EXPIRED", "LINK_REVOKED", "LINK_INVALID", "UNAUTHENTICATED"]);

export function terminalRefusalOf(
  rejection: { code: string; message: string } | null,
): { code: string; message: string } | null {
  return rejection !== null && CHROME_TERMINAL_CODES.has(rejection.code) ? rejection : null;
}

/**
 * Is this status the server permanently refusing THIS write?
 *
 * R6 FIX PASS 3, GAP 1 — the ship-blocker this predicate exists to kill.
 * Before it, `appendEvent` recognised exactly two non-2xx statuses (409, 422)
 * and let every other one fall through to `{ kind: "network-error" }`. That
 * routing is not cosmetic: `pipeline.ts`'s `sendOne` turns a network error
 * into `stayed-queued`, and `use-pad-pipeline.ts` answers `stayed-queued` by
 * setting `offline` and KEEPING the optimistic envelope — by design, because
 * a scorer on bad courtside wifi must not lose taps.
 *
 * So a 402 from the entitlement gate was filed as flaky wifi. Measured on the
 * running product, 2026-08-30: a band-1 ice-hockey pad POSTed a penalty, got
 * `402 PAYMENT_REQUIRED`, and went on showing the ribbon "Penalty — Minor",
 * two rows in Activity, an "ON ICE 3V5" strength chip and a ticking 2:00
 * countdown, with the ledger holding only `core.start` and no banner
 * anywhere. In this sport the on-ice strength is match state, so the pad was
 * not merely optimistic — it was wrong about the game, and silently.
 *
 * The fix is a STATUS CLASS, not an entitlement branch. 402 was one instance;
 * a 403 (device link revoked mid-match), a 401 (session expired) and a 404
 * (fixture deleted under the pad) had the identical symptom and were equally
 * invisible.
 *
 * "Permanent" here means PERMANENT FOR THIS QUEUED WRITE, not permanent for
 * all time — a distinction this comment originally got wrong by claiming
 * every one of them "gets a byte-identical refusal forever". That is plainly
 * false for 401: the scorer signs in again and the very same request would
 * succeed. It is the reasoning that was wrong, not the classification, and
 * the real argument is the one this whole file exists for.
 *
 * Leaving 401 retryable would put the tap back in a DURABLE queue behind a
 * pad reporting "offline" — the network is fine, the session is not — and the
 * pad would go on showing the action as landed for as long as the scorer
 * stayed signed out. That is precisely the failure this fix was written to
 * kill, reintroduced through the door marked "kinder". One tap refused
 * VISIBLY beats an hour of taps claimed silently.
 *
 * Since 2026-12-29 the pad keeps a write that met one of `ACCESS_ENDED_CODES`,
 * and neither fault above comes back with it: it is not tried again by itself,
 * the pad does not say "offline", and the scorer is told. After a sign-out
 * every tap says so (`scorepad.refusal.signedOut`, whose words must go on
 * saying that the entry is saved and must not be entered again); a link's page
 * leaves the pad for the screen of the ended link. Any other 401 is a refusal.
 *
 * The old comment here argued that guessing "permanent" for an unrecognised
 * status "risks silently losing a scorer's action". That reasoning survives
 * intact for everything it was really about — 5xx, a thrown fetch, a
 * malformed body, and the two retry-after statuses above all stay transient.
 * What it got wrong was the 4xx client-error class, where retrying forever
 * does not protect the action; it only hides the refusal behind a pad that
 * keeps claiming the action landed.
 */
export function isPermanentRefusal(status: number): boolean {
  if (status === 409) return false; // renegotiable — the conflict path owns it
  if (RETRYABLE_CLIENT_STATUS.has(status)) return false;
  return status >= 400 && status < 500;
}

/** The answer's `Date` header, or null when it cannot be read. The offset is a measurement riding the call, never part of
 *  its outcome: a response whose headers cannot be read (a body-only stand-in for one) must still be classified by its
 *  status and envelope, not turned into a network error by the sampling (transport.test.ts's no-parseable-body case). */
function dateHeaderOf(res: Response): string | null {
  try {
    return res.headers.get("date");
  } catch {
    return null;
  }
}

/** How long a ledger read (`listEventsSince`) may take before it gives up (Batch C ruling 4). Under the 15 s poll, so a
 *  hung read never costs more than the one tick it began on. */
const READ_TIMEOUT_MS = 10_000;

/** How long a write (`appendEvent`) may take before it is given up on (G4 #269). Twice the read's: a result's request can run the standings and
 *  the auto-advance inside it (Swiss), and the answer to a cut-off write that landed is the ledger's, on the resend under the same key. */
export const APPEND_TIMEOUT_MS = 20_000;

function makeTransport(auth: PadAuthMode, init: TransportInit = {}): PadTransport {
  const doFetch = init.fetchFn ?? fetch;
  const now = init.now ?? Date.now;
  const headers = { "Content-Type": "application/json", ...authHeadersFor(auth) };
  // S2-5 ruling 107: one window per transport, fed by the /events calls only — `/state` revalidates by ETag, and a
  // revalidated fetch can hand back a stored response's headers. Any status samples: the header is the server's.
  const offset = createServerOffset();
  /** `doFetch`, timing the round trip and sampling the answer's `Date` header. A thrown fetch records nothing. */
  async function sampledFetch(url: string, reqInit: RequestInit): Promise<Response> {
    const sentAtMs = now();
    const res = await doFetch(url, reqInit);
    const sample = offsetSampleOf(dateHeaderOf(res), sentAtMs, now());
    if (sample !== undefined) offset.add(sample);
    return res;
  }

  /** One attempt at the write, as the wire answers it. `signal` is `appendEvent`'s own limit (below): a fetch cut off by it
   *  rejects, and the cut-off is judged there. */
  async function appendOnce(fixtureId: string, body: AppendEventBody, signal: AbortSignal): Promise<AppendCallResult> {
    let res: Response;
    try {
      res = await sampledFetch(`/api/v1/fixtures/${fixtureId}/events`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        // P0 (2026-12): a tap sent as the page unloads (`pagehide`, use-pad-pipeline.ts) must outlive it. The body is a few hundred bytes,
        // far under the 64 KB a page may keep in flight. An answer lost to the unload is the ordinary lost answer: the entry stays
        // queued and is resent under the same idempotency key, which the server answers from the ledger.
        keepalive: true,
        signal,
      });
    } catch (err) {
      return { kind: "network-error", message: messageOf(err) };
    }
    const { body: envelope, fromOurApi } = await parseEnvelope<AppendSuccess>(res);
    if (res.ok && envelope.ok && envelope.data !== undefined) {
      return { kind: "ok", data: appendSuccessOf(envelope.data) };
    }
    const message = envelope.error?.message ?? `request failed (${res.status})`;
    // 409 splits two ways, on its CODE rather than its status. A stale
    // expected_seq is RENEGOTIABLE and belongs to the pipeline's replay
    // ruling. A terminal undo refusal is not — see TERMINAL_CONFLICT_CODES.
    if (res.status === 409) {
      const code = envelope.error?.code;
      if (code !== undefined && TERMINAL_CONFLICT_CODES.has(code)) {
        // The next-match refusal names the match to void first; carried only
        // when well-formed, so the copy never renders a sentence with a hole.
        const nextMatch = nextMatchRefOf(envelope.error);
        // M-1 / D-R8: the reason a LEVEL_RESULT_IN_BRACKET or a SETTLE_NOT_APPLICABLE names picks its copy;
        // carried only when it is one we name.
        const reason = envelope.error?.reason;
        // W2c Task 15: FIXTURE_RULES_CHANGED names the match's version — carried only when well-formed.
        const version = rulesVersionOf(envelope.error?.rules_version);
        return {
          kind: "rejected",
          code,
          message,
          ...(nextMatch ? { nextMatch } : {}),
          ...(isLevelResultReason(reason) || isSettleRefusalReason(reason) ? { reason } : {}),
          ...(version !== undefined ? { rulesVersion: version } : {}),
        };
      }
      const currentSeq = typeof envelope.error?.current_seq === "number" ? envelope.error.current_seq : null;
      return { kind: "conflict", currentSeq, message };
    }
    // 429 stays RETRYABLE (the queue keeps the tap — `isPermanentRefusal`
    // is unchanged and still answers false for it), but it is reported for
    // what it is. Filed as `network-error` it reached the pad as "Offline",
    // which is a lie the scorer cannot act on.
    // W1 (2026-09-22) — a 403 whose body is NOT our envelope did not come
    // from our server at all. It is an edge challenge: verified live on the
    // production host's zone (`security_level: "medium"`, `browser_check: "on"`,
    // and NO WAF custom ruleset, so nothing skips `/api/`). Cloudflare's own
    // docs: a challenge "interrupts the request flow by returning a full
    // HTML page … This mechanism fails when the browser expects a non-HTML
    // response, such as an AJAX or XHR (fetch) request." A venue behind
    // carrier-grade NAT with a poor IP reputation is the realistic trigger.
    //
    // This does NOT contradict `isPermanentRefusal`'s argument below; it
    // falls outside it. That comment reasons about OUR refusals — "one tap
    // refused VISIBLY beats an hour of taps claimed silently" — and stays
    // true for every one of them, which is why a 403 that DOES carry our
    // envelope still lands in the permanent class one line down. An
    // intermediary's challenge is not a refusal by our server; the write was
    // never seen, and discarding the scorer's tap over it is the same class
    // of silent loss the rest of this file exists to stop.
    //
    // Narrow ON PURPOSE — 403 only. See the file's test suite: 401 and 402
    // with the identical unparseable body stay permanent.
    if (res.status === 403 && !fromOurApi) {
      return { kind: "network-error", message };
    }
    if (res.status === 429) {
      return { kind: "throttled", message, retryAfterMs: retryAfterMsOf(res) };
    }
    if (isPermanentRefusal(res.status)) {
      // S2-4 Task 2: a WRONG_PHASE from the division gate (422) names why, so the pad can say the division hasn't started.
      const reason = envelope.error?.reason;
      // W7a Task 2 fix round 1 (review I-3a): a Time's refusal names its reason (TIME_CALLED_NOT_OFFERED's, or ALREADY_DECIDED
      // `time_called_final`), so a rally refused over another device's Time reads that sentence, not the `.unnamed` copy.
      const timeReason = timeCalledRefusalReasonOf(envelope.error?.code, reason);
      // G9 #201: an unreachable game score names the rule it broke, carried only when well-formed. A tennis set score has none.
      const setScore = envelope.error?.code === "INVALID_EVENT" && reason === SET_SCORE_UNREACHABLE;
      const setRule = setScore ? setScoreRuleOf(envelope.error) : null;
      const named =
        envelope.error?.code === "WRONG_PHASE" && isDivisionGateReason(reason)
          ? { reason }
          : timeReason !== undefined
            ? { reason: timeReason }
            : setScore
              ? { reason: SET_SCORE_UNREACHABLE, ...(setRule ? { setRule } : {}) }
              : {};
      return { kind: "rejected", code: envelope.error?.code ?? "UNKNOWN", message, ...named };
    }
    // G4 #266/#269: the server (or the edge in front of it) answered, and failed. The tap is kept like any transient answer, but this is
    // not the network: the pad says "Saving is slow", not "Offline", and tries again sooner (`SERVER_RETRY_BASE_MS`).
    if (res.status >= 500) return { kind: "server-error", message };
    return { kind: "network-error", message };
  }

  return {
    async appendEvent(fixtureId: string, body: AppendEventBody): Promise<AppendCallResult> {
      // G4 #269: a write used to wait as long as the browser would let it, and an entry whose request never answered sat at the head of
      // the queue as "1 queued" with nothing behind it moving. After APPEND_TIMEOUT_MS it is given up on: the entry stays queued and is
      // resent under the SAME idempotency key, which the server answers from its ledger if the first request landed after all. A write
      // cut off here, before its headers or in the middle of its body, is the server being slow - not proof the network is gone.
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), APPEND_TIMEOUT_MS);
      try {
        const result = await appendOnce(fixtureId, body, abort.signal);
        return abort.signal.aborted && result.kind === "network-error"
          ? { kind: "server-error", message: `no answer in ${APPEND_TIMEOUT_MS / 1000} s` }
          : result;
      } finally {
        clearTimeout(timer);
      }
    },

    async listEventsSince(fixtureId: string, sinceSeq: number): Promise<LedgerSlotEvent[]> {
      // Batch C ruling 4: the poll skips a tick while a read is out (use-fixture-stream.ts), so one read that never
      // answered silenced every tick behind it and froze the pad's scores and clock for the match. The read now gives up
      // after READ_TIMEOUT_MS; the abort rejects like any failed read, and the next tick reads afresh. The signal covers
      // the body as well as the headers.
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), READ_TIMEOUT_MS);
      try {
        const res = await sampledFetch(`/api/v1/fixtures/${fixtureId}/events?since_seq=${sinceSeq}`, {
          headers,
          signal: abort.signal,
        });
        const data = await readV1Envelope<unknown>(res);
        return ledgerSlotEventsSchema.parse(data);
      } finally {
        clearTimeout(timer);
      }
    },

    async getLastSeq(fixtureId: string): Promise<number> {
      const res = await doFetch(`/api/v1/fixtures/${fixtureId}/state`, { headers });
      const state = await readV1Envelope<FixtureStateResult>(res);
      return state.last_seq;
    },

    async fetchState(fixtureId: string): Promise<FixtureStateResult> {
      const res = await doFetch(`/api/v1/fixtures/${fixtureId}/state`, { headers });
      return readV1Envelope<FixtureStateResult>(res);
    },

    async getRules(fixtureId: string): Promise<FixtureRulesResult> {
      const res = await doFetch(`/api/v1/fixtures/${fixtureId}/rules`, { headers });
      return readV1Envelope<FixtureRulesResult>(res);
    },

    async getWithdrawalPreview(fixtureId: string, entrantId: string): Promise<WithdrawalPreview> {
      const res = await doFetch(`/api/v1/fixtures/${fixtureId}/withdrawal-preview?entrant=${encodeURIComponent(entrantId)}`, { headers });
      return readV1Envelope<WithdrawalPreview>(res);
    },

    serverOffsetMs: () => offset.offsetMs(),
  };
}

export function sessionTransport(init?: TransportInit): PadTransport {
  return makeTransport({ kind: "session" }, init);
}

export function deviceLinkTransport(token: string, init?: TransportInit): PadTransport {
  return makeTransport({ kind: "device_link", token }, init);
}
