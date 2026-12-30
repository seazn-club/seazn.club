"use client";
// The pad's live pipeline (S10/#419 W8, network-wiring pass): submit an
// action -> optimistic local fold (the module's own fold, via
// module-client.ts) -> durable enqueue (queue.ts/queue-store.ts) -> drain in
// order (pipeline.ts's sendOne — the append/replay protocol) -> reconcile
// the optimistic fold against the server's own fold on every ack.
//
// Reconciliation needs `transport.fetchState` (transport.ts's PadTransport,
// NOT ScoringTransport's own `getLastSeq`) because the POST ack
// (`AppendSuccess.state_summary`) is a `SportModule.summary()` projection,
// not the raw fold State — see transport.ts's header comment for the full
// reasoning.
//
// Drains via pipeline.ts's `sendOne()` in a hand-rolled loop rather than its
// `drainQueue()` convenience wrapper: `drainQueue` only returns once the
// whole queue has settled, which would make queue depth invisible mid-drain
// — this hook needs the scorer to see it shrink event by event (S10 brief
// acceptance: "assert it is non-zero mid-drain, not merely zero at the
// end"), so it calls the SAME `sendOne()` `drainQueue` itself calls, one
// event at a time, updating React state after each.
//
// SCOPE BOUNDARY, S12/#421 UPDATE: this used to read "a real concurrent-
// write divergence displays the server's state correctly but this hook's
// bookkeeping only re-syncs fully on the next mount" — true through S10/S11,
// false now for the traced defect that motivated this pass. The console
// chrome's own "Start match" button is a FOREIGN write from this pad's point
// of view (it lives outside the pad section in both dispatchers), so
// `core.start` landing on the server without ever reaching THIS hook's own
// ledger meant every optimistic fold after it still validated against
// `phase: "pre"` and threw — no sport was scoreable through the v2 console
// once a match started. Root cause was a TYPE: `LedgerSlotEvent` (types.ts)
// could not be widened into a foldable `EventEnvelope` (no `id`/
// `recordedAt`). Now that it can (types.ts, transport.ts), `onStreamEvents`
// below MERGES a poll/realtime batch into `ledgerEvents` by seq — deduped,
// ascending, `pendingEnvelopes` (the offline queue) never touched — and
// reconciles over the MERGED list, so `serverOverride` fires only on a
// GENUINE divergence rather than on this pad simply being behind.
//
// The boundary that remains: `LedgerSlotEvent` still drops
// `voids_event_id` (its own documented scope, transport.ts), so a FOREIGN
// core.void merges as an event `resolveVoids` cannot resolve (it requires
// `.voids`) and the fold throws on every replay from that point on.
// `foldedState` below never lets that escape into render (degrades to the
// last good state plus a surfaced `lastRejection`), but the void's actual
// effect will not display correctly until the next full reconciliation —
// out of this pass's traced scope (core.start/phase-class foreign events),
// not an oversight.
//
// A genuine optimistic-fold-guess-turns-out-wrong divergence (this hook's
// own guess wrong, not a foreign-event gap) still adopts the server's fold
// as-is without reconstructing the exact event list that produced it — nothing
// in this pass changes that half of the original boundary.
//
// SCOPE BOUNDARY, S12/#421 PASS G UPDATE (undo-before-reload — _INDEX.md
// decision log, "the pad's own undo silently does nothing for an event you
// just scored"): pendingToEnvelope (below) stamps `id: pending.idempotencyKey`
// on EVERY envelope this hook builds — pre-ack for the optimistic fold, and
// (pass F) again at ack, forever, since an ack WITHOUT `event_id` carries no
// row id (see the device-void-mine UPDATE below: an ack that names its row
// now stamps that id instead). So the row timeline.tsx renders for a
// pad-submitted event always carried the client-fabricated idempotencyKey as
// its `.id`, and
// append-event.ts always assigns a fresh server-random uuid as the REAL row
// id — the two never coincide. handleVoid (pad-renderer.tsx) submits
// `core.void {event_id: <that id>}` verbatim, so the request always named an
// id the server had never seen: `assertUndoTarget` (scoring.ts) 409s "Nothing
// to undo", `transport.ts` maps ANY 409 to a SEQ_CONFLICT-shaped `conflict`,
// and the ledger-slot read that follows finds nothing at that seq (the void
// never landed, so nothing occupies it) — `resolveConflict` calls that
// `indeterminate`, and `runDrain` leaves it `stayed-queued` forever with no
// `lastRejection` ever set. Silent by construction, not by omission.
// Fixed at the ONE seam every core.void send passes through — `runDrain`'s
// loop, just below — by resolving the target's LOCAL id to the server's REAL
// row id (by seq, via a targeted `listEventsSince`) before it is ever handed
// to `sendOne`, whenever the target is one THIS hook itself fabricated
// (`ownEventIds`). A row loaded from `initialEvents`/poll already carries the
// server's real id and needs no translation — see `resolveVoidTargetId`'s own
// doc for the full boundary, including the two ways resolution can fail and
// why they are handled differently (a target this hook has no record of at
// all vs. a read that merely didn't succeed yet).
//
// SCOPE BOUNDARY, S12/#421 PASS E UPDATE: pass C's fix above covers a
// FOREIGN write arriving via the POLL/realtime path. It left a second,
// narrower gap open: `ledgerEvents` seeds from `params.initialEvents` ONLY
// in the `useState` initializer below, which runs exactly once, at mount. A
// fixture that flips scheduled -> live WHILE this hook is already mounted —
// the console chrome's own "Start match" button (still outside the pad
// section in both dispatchers) triggers a `router.refresh()` that hands
// THIS hook a NEW `initialEvents` containing `core.start` — never reaches
// `ledgerEvents` at all, because React reconciles this component instead of
// remounting it. Every optimistic fold after that keeps validating a
// scoring event against a ledger missing `core.start` and throws (cricket:
// `ball in phase "pre"`), which `foldedState` below degrades to
// `lastGoodStateRef.current` — frozen at whatever the LAST successful fold
// was, typically the trivial empty one from mount. The ack path
// (`runDrain`) was never the bug: it already appends its own just-acked
// event onto `ledgerEventsRef.current` correctly — every fold built on it
// just kept lacking `core.start` underneath, so it kept throwing. Measured
// end to end in a real browser: exactly one scoring event could ever be
// recorded, on any sport (`_INDEX.md`'s decision log, "FOURTH defect").
// Fixed the same way as the poll path — merge, never overwrite, through the
// SAME shared primitive (`mergeEnvelopesIntoLedger`, which `mergeLedgerEvents`
// below now also delegates to, rather than two differently-shaped merges
// that can drift) — see the effect below the `useFixtureStream` wiring for
// the adoption itself.
//
// SCOPE BOUNDARY, S12/#421 PASS F UPDATE: the PASS E paragraph above ("The
// ack path (`runDrain`) was never the bug: it already appends its own
// just-acked event onto `ledgerEventsRef.current` correctly") was only true
// relative to THAT pass's own traced defect (the missing core.start) - not a
// general clean bill of health. A later review found the ack append
// independently broken: it built its result with a raw spread
// (`[...ledgerEventsRef.current, pendingToEnvelope(...)]`), never through
// `mergeEnvelopesIntoLedger` like the other two writers into `ledgerEvents`
// (`onStreamEvents`'s poll path, the `initialEvents`-adoption effect just
// below). If this device's own append response resolves AFTER a poll tick or
// an `initialEvents` re-seed has already merged the server's committed row
// for that SAME seq - realistic exactly because this file's comments (and
// scoring.ts's doc 08 par.4) treat flaky courtside wifi as the normal case,
// not an edge case - `ledgerEvents` ended up with TWO entries at one seq,
// permanently, and every fold after it double-counted that action. Fixed in
// `runDrain` below: the ack append now goes through `mergeEnvelopesIntoLedger`
// too, with `incomingWins: true` - the OPPOSITE of the other two callers'
// default. See that call site's own comment for why the precedence has to
// flip for this one caller (an `id`/`voids` argument, not an arbitrary
// choice).
//
// SCOPE BOUNDARY, S12/#421 PASS H UPDATE (undo-before-reload, REOPENED by a
// reload — _INDEX.md decision log): pass G's own fix above holds only WITHIN
// one mount. `ownEventIds` is plain `useState`, reset empty on every fresh
// mount, and the mount-time "resume leftover queue" effect (below) re-marks
// own only the ids of entries STILL SITTING in the durable queue — a queued
// void's OWN idempotencyKey, never its TARGET's, since an already-acked
// target has by definition already left that queue. So: score an event
// online (acked — the client-fabricated id survives the ack merge forever,
// pass F above); go offline; undo it (the void enqueues, correctly deferred
// by pass G's own `unresolvable-transient` path); reload before it drains.
// The fresh mount's `ownEventIds` no longer recognises the target's id as
// this device's own, so `resolveVoidTargetId` took the `"same"` fast path
// and put the stale client id back on the wire — silently, forever, the
// exact failure pass G exists to close, reopened by a reload it never
// accounted for. Fixed by threading the target's SEQ through the durable
// queue itself (`PendingEvent.voidTargetSeq`, types.ts), captured once at
// void-SUBMIT time (`voidTargetSeqAtSubmit`, just above
// `resolveVoidTargetId`) — a live mount, `ownEventIds` fully warm, never
// subject to the reload gap. Whenever present it is authoritative and skips
// the ownEventIds gate entirely, which is what makes `ownEventIds` an
// OPTIMISATION from here on rather than a correctness dependency —
// `resolveVoidTargetId`'s own doc has the fallback it still keeps, for a
// pre-pass-H queued record (degrades to the old, same-mount-only behaviour,
// never throws) or a target not yet acked at void-submit time (self-resolves
// via FIFO ordering instead, exactly as before this pass).
//
// SCOPE BOUNDARY, S12/#421 PASS I UPDATE (undo-before-reload, LOCAL fold
// still wrong): pass H fixed the WIRE send across a reload but left the
// LOCAL optimistic fold broken, pinning it with an explicit assertion rather
// than fixing it (use-pad-pipeline.test.tsx's own pass H test carried the
// full original trace in a comment, since replaced by this update). Root
// cause: `pendingToEnvelope`'s core.void envelope always read its `voids`
// target off the ORIGINAL submitted payload, unconditionally. That is
// correct WITHIN one mount — pass F's ack-merge keeps a pad-submitted
// event's CLIENT-fabricated id in `ledgerEvents` forever (after an ack
// WITHOUT `event_id`), so the void's own `voids` field, naming that same
// client id, always found a match — but
// wrong the moment a reload re-seeds `ledgerEvents` from `initialEvents`
// (`ledgerSlotToEnvelope`'s own `id: row.id`): the LOCAL ledger then only
// knows the target under the SERVER's real id, so the void's untranslated
// `voids: <client id>` named an id `resolveVoids`
// (packages/engine/src/core/events.ts — unconditional, matches `voids`
// against `.id` in the SAME event list being folded) could never find,
// throwing INVALID_EVENT on every fold from that point on. `foldedState`'s
// own catch degrades that to the last good state and surfaces it via
// `lastRejection` (S3/#426 OWNER RULING 2) — so the scorer saw a rejection
// banner for an undo that, on the wire, had already succeeded: worse than no
// banner, since the correct response to a genuine rejection (retry
// differently) is the wrong response to a false one (re-undo something
// already undone). Fixed by a new, purely LOCAL and synchronous helper,
// `pendingWithLocalVoidTarget` — a `voidTargetSeq` lookup against
// `ledgerEvents` itself, no network call — applied everywhere a queued
// void's `PendingEvent` becomes a local fold envelope: `runDrain`'s own ack
// append, AND the mount-time leftover-queue resume effect's pre-send
// seeding (which throws transiently on its own, even before runDrain gets a
// chance to act, and nothing later clears the `lastRejection` that leaves
// behind — see that helper's own doc for the full reasoning, including why
// `submit()`'s own first-ever pre-send build provably never needs it).
// Deliberately NOT reusing `resolveVoidTargetId`'s own resolved id for this:
// that answers a genuinely different question (what the SERVER calls the
// row, needed only for the wire) and would make this hook's OWN fold
// consistency depend on a network read it does not otherwise need.
//
// SCOPE BOUNDARY, S12/#421 PASS J UPDATE (the wire's own confirmation never
// reached the local ledger): a review of passes H and I found one more gap
// in this same seam. `resolveVoidTargetId` performs a REAL network read to
// confirm a void's target under the server's real row id, and used to cache
// ONLY that id string, in `voidTargetServerIdRef` — nothing ever merged the
// CONFIRMED ROW into `ledgerEvents` itself. `pendingWithLocalVoidTarget`
// (pass I, above) only ever reads `ledgerEvents` — deliberately, per its own
// doc, so the LOCAL fold's consistency never depends on a network read it
// does not otherwise need. So whenever `ledgerEvents` had NOT also
// independently caught up to the target (via a poll tick or an
// `initialEvents` re-seed — neither guaranteed to happen before this void's
// own ack) by the moment `runDrain` built the ack's local envelope,
// `pendingWithLocalVoidTarget` correctly found nothing to retarget against
// (its own documented "no row at that seq yet" no-op) and the UNTRANSLATED
// client-fabricated `voids` id got baked into `ledgerEvents` forever at ack
// time — even though the WIRE send, a few lines earlier in the SAME
// iteration, had already used the correctly-resolved id. No later fixup
// existed: once baked, that stale id never appears in `ledgerEvents` again
// (it was never a real row), so the engine's own `resolveVoids`
// (packages/engine/src/core/events.ts) permanently fails to find the
// target and every fold from that point throws INVALID_EVENT — degrading to
// the last good state exactly like pass I's own original bug, just reached
// via a different path into the same symptom (a stale rejection banner over
// an undo that, on the wire, had already succeeded).
//
// THE INVARIANT, and why it composes with pass I's rather than competing:
// pass I's own invariant is "the LOCAL fold envelope references whatever id
// `ledgerEvents` ITSELF currently holds for the target" — this pass does not
// touch that read. It changes how fast `ledgerEvents` becomes correct: the
// moment `resolveVoidTargetId` confirms a target via a FRESH network read
// (never a cache hit — a cache hit never carries the row, only the id string
// a PRIOR fresh read already saved; see that function's own doc), the
// confirmed row is merged into `ledgerEvents` right there in `runDrain`,
// through the SAME `mergeEnvelopesIntoLedger` primitive every other ledger
// writer already uses (never a second, differently-shaped merge — this
// file's own recurring caution, first stated at pass C/pass F above).
// `pendingWithLocalVoidTarget` itself is completely unchanged; it simply now
// finds what it is looking for sooner, because `ledgerEvents` caught up via
// the wire confirmation itself rather than waiting on an unrelated poll that
// might never come. The merged row is always the REAL widened envelope
// `resolveVoidTargetId`'s own read just fetched (`ledgerSlotToEnvelope`),
// never a fabricated placeholder — this file has no concept of injecting a
// synthetic event into `ledgerEvents`, since anything merged there is folded
// as if it really happened.
//
// SCOPE BOUNDARY, R5 UPDATE (a FOREIGN core.void crashes the pad — passes
// G-J above only ever fixed THIS hook's OWN void submissions). Repro: the
// fixture console (a sibling component, its OWN independent write path)
// undoes a match-deciding event a live pad JUST scored. Passes F/G above
// already establish that a pad-submitted event keeps its CLIENT-fabricated
// idempotency key as `ledgerEvents`' id for it FOREVER within a mount —
// an ack WITHOUT `event_id` carries no row id at all. When the console's
// undo lands, a LATER `initialEvents` refresh (its own `router.refresh()`) or poll tick
// hands this hook the SAME event's REAL server id at the SAME seq — but
// `mergeEnvelopesIntoLedger`'s own "existing wins" default (below) discarded
// it outright, exactly the protection pass F's own ack-append comment
// documents for a DIFFERENT reason (never regress a richer local void with a
// bare polled copy). So `ledgerEvents` kept the target under the CLIENT id
// forever, while the console's void — built server-side, the only id the
// server ever knew — named the REAL id: unresolvable, forever, the moment it
// merged in. The engine's own `resolveVoids`
// (packages/engine/src/core/events.ts) threw INVALID_EVENT on every fold
// from that point on. Unlike passes G-J's own failure mode (a caught
// rejection banner — `foldedState`'s try/catch), this one can reach a
// genuinely UNGUARDED caller: a v3 skin computing a serve/rotation label
// (e.g. `setBasedServeContext`, `packages/engine/src/sports/setbased/
// kernel.ts`) reads `pipeline.events` — this hook's raw, unfolded list,
// `UsePadPipelineResult.events` below — directly, synchronously, during
// render, with no try/catch of its own; a render-phase throw there crashes
// straight into `ScoringErrorBoundary` rather than degrading.
//
// A SECOND, INDEPENDENT half of the same defect, found by running the fix
// above against a real pad (walkthrough/scorepad-v3-volleyball-match.spec.ts,
// 1 red in 3): the id merge only helps when the console's void reaches this
// hook through a fresh `initialEvents` batch, which carries a full envelope.
// Reached through a POLL instead, the void arrived with NO TARGET AT ALL —
// `LedgerSlotEvent` did not carry `voids_event_id` and the transport
// boundary parsed-then-DROPPED it, though the server has always sent it
// (`EventOut`, server/usecases/fixtures.ts; `ScoreEvent`,
// server/api-v1/schemas/scoring.ts). `resolveVoids` rejects a `core.void` naming
// nothing exactly as it rejects one naming an unknown id, so the pad froze
// behind a rejection banner on whichever of the two paths won the race —
// which is why the same walkthrough passed twice and failed once. This is
// NOT specific to the console: ANY void this device did not itself submit —
// a second referee's undo on a shared fixture — took the same path.
//
// Fixed in three places, one per hop of the same fact:
//  - transport.ts keeps `voids_event_id` instead of dropping it, and
//    types.ts's `LedgerSlotEvent` carries it (both nullable — only a
//    core.void ever has one).
//  - `ledgerSlotToEnvelope` below widens it into the envelope's `voids`.
//  - `mergeEnvelopesIntoLedger` below adopts the wire-sourced copy on a seq
//    collision whenever the two genuinely disagree on `.id` or `.voids`,
//    unless doing so would DROP a void target this hook already holds — the
//    one case the old blanket "existing wins" default really existed for.
//    See that function's own doc for why both halves are needed: correcting
//    an id under a seq without also allowing a void to be re-targeted just
//    moves the dangling reference to the other side.
// Scoped to the DEFAULT merge direction only: `runDrain`'s own
// `incomingWins: true` ack append (pass F) is untouched by this branch, so
// its own "the just-acked copy always wins outright" guarantee still holds
// byte-for-byte — see that call site's own comment.
//
// SCOPE BOUNDARY, device-void-mine UPDATE (owner-reported, 2026-09-23). R5's
// id heal above only works when the TARGET row is re-delivered, and on the
// poll path it never is: the read cursor is past every row this pad holds and
// `listEvents` is strict, so once this pad has acked its own event, no read
// asks for that seq again. The device chrome's "Void my last entry"
// (`device-score-pad.tsx`) names the server's row id — the only id it has —
// so only the void arrived, naming an id this ledger did not hold, and the
// pad froze on the undone score while the chrome's header was right. R5's own
// poll test missed it because its transport returned both rows for any
// cursor. Two owner-approved fixes, each sufficient on its own:
//  - Fix A: the ack now carries the row's id (`AppendSuccess.event_id`) and
//    `runDrain` stamps it, so the pad holds its own events under the server's
//    ids from the moment they land. The "AppendSuccess carries no row id"
//    premise in the passes above still describes an ack WITHOUT one (an older
//    server, an "already-applied" outcome), and every fallback they built for
//    it stays.
//  - Fix B: `onStreamEvents` re-reads the ledger ONCE for any void a batch
//    leaves dangling and merges just the rows it names — see
//    `danglingVoidTargets` for the reasoning.
// Review round 1 found what re-keying at the ack costs: a void this pad
// queued BEFORE its target's ack (an offline tap, then Undo; an amendment of
// a still-queued original) names the minted key and carries no
// `voidTargetSeq`, so once the ack re-keyed the target nothing in the ledger
// answered to the key, and `resolveVoidTargetId` dropped the undo as "never
// landed". The ack now records key -> server id (`voidTargetServerIdRef`)
// for both resolvers to consult, and moves any such still-pending void onto
// the new id in the same commit that retires the target from
// `pendingEnvelopes` — see `runDrain`'s ack branch.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EngineError, summaryOf, type EventEnvelope, type FoldedOutcomeFacts, type LineupPair } from "@seazn/engine/core";
// Relative, not `@/`: tools/bench imports this module outside the app's alias (scorer-driver.test.ts).
import { foldedFactsOf, storedTimeCall } from "../../../lib/folded-facts";
import type { AnySportModule } from "@seazn/engine/sport";
import { foldClient, foldClientFacts } from "./module-client";
import { indexedDbQueueStore, padQueueName } from "./queue-store";
import {
  aimAtRecorded,
  allAbout,
  boundTo,
  isCorrectsVoid,
  correctionsOf,
  depth,
  dropFollower,
  enqueue,
  enqueueHeld,
  flushHeldBefore,
  markDropped,
  peekInOrder,
  peekToSend,
  recordAttempt,
  releaseHeld,
  restampBehindDropped,
  rewriteHeld,
  settleCorrectionsOf,
  stillHeld,
  takeBackHeld,
  takeOverQueue,
  takenBack,
} from "./queue";
import { queueShareOf, successorOf } from "./hand-over";
import type { QueueStore } from "./queue-store";
import { hasTime } from "./v3/clock";
import { CORRECTED_TOO_LATE, OUTRUN_RETRY_BASE_MS, RECORDED_MEANWHILE, deepEqual, nextOfflineRetryMs, nextOutrunRetryMs, nextServerRetryMs, outrunDelayMs, reconcile, sendOne } from "./pipeline";
import type { LedgerSlotEvent, OwnIdentity, PendingEvent } from "./types";
import { recordedSince, type AddsTo, type OfferedAfter } from "./offered";
import { ACCESS_ENDED_CODES, isRefusedRead, rulesVersionOf, terminalRefusalOf, type PadAuthMode, type PadTransport } from "./transport";
import type { NextMatchRef } from "@/lib/next-match-started";
import type { SetScoreRule } from "@/lib/set-score-refusal";
import type { ShownSides } from "@/lib/players-changed";
import { POLL_MS, useFixtureStream, type RealtimeConnector } from "./use-fixture-stream";
import { PAD_FLUSH_CAP_MS, drainForNavigation, registerPadFlush } from "./pad-flush";
import { createLeaveSends } from "./leave-send";
import { anotherBetween, createPressClock, pressesApart, type Press } from "./press-clock";
import { pressedFields } from "./pressed-fields";

// Review finding 2: submit() minted a fresh idempotency key/expected_seq on
// EVERY call with no guard at all, so a courtside double-tap (or two bound
// handlers firing for one physical press) enqueued two genuinely distinct
// score events.
//
// R7-42/R7-30/R7-43 (owner ruling, `_INDEX.md`) — 600ms narrowed to 250ms,
// and the drop made VISIBLE (see the two call sites below). 600ms was not a
// debounce, it was a policy, and the wrong one: it silently ate a repeat of
// an identical (type, payload) up to 600ms apart with NO row, NO toast, NO
// error — and "identical payload, submitted twice in under 600ms" turned
// out to be ORDINARY, not an edge case (R7-43: reproduced live on carrom
// under load; badminton's own e2e comment names "a side that wins a whole
// game unanswered" — a run of same-side taps — as the everyday case it was
// paying a 750ms clearance for). A human cannot deliberately tap twice in
// under ~250ms, but two GENUINELY separate identical actions (e.g. two dot
// balls in a row) are realistically hundreds of milliseconds to seconds
// apart in live play — 250ms still catches one physical tap read twice
// (a double-fired handler, a bouncing courtside tap) without swallowing a
// scorer's fast but deliberate second entry.
export const DOUBLE_SUBMIT_WINDOW_MS = 250;

/**
 * The floor this guard must stay under: the fastest a SCORER can deliberately
 * repeat a tap on the same target and mean both.
 *
 * A claim about people, not about code, which is why it is a named constant
 * rather than a number inside one test. Sustained deliberate tapping tops out
 * around 5-8 taps/sec (125-200ms); 350ms leaves headroom above even the fast
 * end, so a window below this cannot be eating a tap anybody meant.
 *
 * It exists so `DOUBLE_SUBMIT_WINDOW_MS` can be held to it by a test. R7-46's
 * first attempt paced its e2e run at `DOUBLE_SUBMIT_WINDOW_MS + 100` — which
 * reads as careful (R7-19: derive the expected value from the source of truth)
 * and is in fact a TAUTOLOGY: raise the window to 600 and the pace follows to
 * 700, so the test passes at every possible value and can never witness the
 * regression it exists for. The relationship worth pinning is not "the pace
 * clears the window", it is "the window stays out of human range" — and that
 * one has a side it can fail on.
 */
export const HUMAN_FASTEST_REPEAT_MS = 350;

/** The last action the double-submit guard accepted (`admitAction`): what was pressed, and the press itself (press-clock.ts). */
type AcceptedAction = { type: string; pressed: unknown; press: Press };

/**
 * Review finding 2's double-submit guard, the ONE copy (R55 review M8: `submit`, `submitHeld` and `submitCorrection` each
 * carried it inline, so a fix to one could miss the others — R7-42 already shipped once against the copy no real tap
 * reached). Refuses an action identical in (type, pressed) — structurally, via pipeline.ts's `deepEqual` — to the last
 * accepted one within `DOUBLE_SUBMIT_WINDOW_MS`, and otherwise records it as the last accepted. Synchronous: a caller
 * runs it before its first `await`, so two calls in the SAME tick (two handlers bound to one press) meet the window too.
 * Returns whether the action may go on; the caller shows a refusal (R7-42/R7-30: never silently).
 *
 * `pressed` is what the scorer pressed. A tap's is its payload less what the pad filled in by itself (pressed-fields.ts): the second tap of a
 * double press names the next ball or the next server. A Correct's is its whole payload, since there the scorer chose every field.
 *
 * Two presses are as far apart as they were MADE (`pressesApart`, press-clock.ts), not as the page got to them. The window runs both ways from
 * the last accepted one: a time far before it is a clock that moved, and must not refuse every repeat until the clock catches up.
 */
function admitAction(lastAccepted: { current: AcceptedAction | null }, type: string, pressed: unknown, press: Press): boolean {
  const last = lastAccepted.current;
  if (last !== null && last.type === type && deepEqual(last.pressed, pressed) && pressesApart(last.press, press) < DOUBLE_SUBMIT_WINDOW_MS) {
    return false; // identical action accepted too recently — likely one physical tap read twice
  }
  lastAccepted.current = { type, pressed, press };
  return true;
}

// A stable module-level fallback, not `params.auth ?? { kind: "session" }`
// inline at call time — the latter would allocate a NEW object every render
// whenever a caller omits `auth`, and useFixtureStream's own effect depends
// on `auth` by identity, so a fresh object each render would tear down and
// resubscribe (a new token fetch, a new realtime handshake) on every render
// instead of once per mount.
// EXPORTED (2026-09-22) because the hazard above is not the hook's alone: a
// CALLER passing `auth={{ kind: "session" }}` inline re-creates it on every
// render and gets the identical teardown-and-resubscribe, which is invisible
// from inside this file. `fixture-console.tsx` did exactly that. Callers that
// want plain session auth import this constant rather than writing the literal.
export const SESSION_AUTH: PadAuthMode = { kind: "session" };

export interface UsePadPipelineParams {
  fixtureId: string;
  module: AnySportModule;
  cfg: unknown;
  lineups: LineupPair;
  identity: OwnIdentity;
  transport: PadTransport;
  /** The ledger so far, oldest first — e.g. a server bootstrap's
   *  `GET /events?since_seq=0`. Defaults to empty (a brand-new fixture).
   *  Seeds `ledgerEvents` at mount AND is re-adopted (merged, never
   *  overwritten — a still-queued local write always survives) on every
   *  later render where this changes — S12/#421 pass E: a fixture that
   *  flips scheduled -> live while this hook is already mounted hands down
   *  a NEW value here (the console chrome's own "Start match" triggers a
   *  `router.refresh()`), and a `useState` initializer alone only ever
   *  reads the first one. */
  initialEvents?: readonly EventEnvelope[];
  /** IndexedDB store name. Defaults to one name per fixture so two fixtures
   *  never share a queue. `indexedDbQueueStore` already degrades to an
   *  in-memory store when `indexedDB` is undefined (queue-store.ts) — this
   *  hook does not re-implement that fallback. */
  queueDbName?: string;
  // Review finding 3: use-fixture-stream.ts existed but was never wired to
  // this hook, so "polling does not stampede an in-flight drain" and "a
  // realtime signal reaches the fold" were both unprovable. `auth` is
  // needed here (in ADDITION to `transport`, which already bakes its own
  // auth into request headers) because useFixtureStream's realtime-token
  // door is a SEPARATE authed endpoint it calls directly — see transport.ts
  // for why appendEvent/listEventsSince don't need this raw value at all.
  // Optional and defaults to session auth so no existing caller breaks.
  auth?: PadAuthMode;
  /** Test-only overrides, forwarded verbatim to useFixtureStream. Omit in
   *  production to get its own real defaults (the global `fetch`, the real
   *  Supabase connector). */
  streamFetchFn?: typeof fetch;
  streamConnector?: RealtimeConnector;
  streamPollMs?: number;
  /**
   * W2c Task 15 (X-SR-7, owner P-1 "A") — the match's rules version `cfg` was loaded with (`loadFixturePadCfg`, the
   * same select). Every tap captures the version the pad folds under and sends it; a tap made under rules the
   * organiser has since corrected is refused (FIXTURE_RULES_CHANGED) and never applied under the new ones. On that
   * refusal, or an ack naming a newer version, the pad reloads the rules (`transport.getRules`) and folds under them
   * (`cfg` in the result). Absent: the pad sends no version (never checked) and never reloads.
   */
  rulesVersion?: number;
  /** Fix round 4 (item 7) — the two entrants this pad shows. Every tap captures them and sends them (`PendingEvent.sides`). Absent: never checked. */
  sides?: ShownSides;
  /** An entry the server refused for good, as it was queued. Called from the drain, also once this pad has left the page: what hears it outlives the pad. */
  onRefused?: (refused: { code: string; event: PendingEvent }) => void;
  /** A lineup was saved on another screen (the fixture's push says so): the caller loads the page's lineups again. */
  onLineupSaved?: () => void;
  /** Tells whether two entries record the same (`PendingEvent.unlessRecorded`). Absent: every entry is sent. */
  addsTo?: AddsTo;
}

/** W2c Task 15 — the rules a pad reloaded after a correction, until its own page hands down newer ones. */
export interface RulesChangedInfo {
  /** The corrected format in the reader's language, or null when there is none to say (the banner then says the
   *  format changed without naming it). */
  formatLine: string | null;
  rulesVersion: number;
}

/** `change`: the server has the entry, and refused only a change to it (its scorer, its time). */
export type LostEntry = Pick<PendingEvent, "type" | "payload"> & { change?: true };

export interface RejectionInfo {
  code: string;
  message: string;
  /** NEXT_MATCH_STARTED only: the match to void first (`refusal-copy.ts`
   *  names it). Absent on every other refusal. */
  nextMatch?: NextMatchRef;
  /** W2a (review M-1): the reason a refusal names (LEVEL_RESULT_IN_BRACKET: a generic draw, or a finalize of a
   *  fixture that still needs a decision) — it picks the copy. Absent on every other refusal. */
  reason?: string;
  /** G9 #201: the rule an unreachable game score broke (INVALID_EVENT `set_score_unreachable`), said by `refusal-copy.ts`. The
   *  server's word only: the pad's own fold is a non-strict replay (`foldClientFacts`) and banks such a score as recorded. */
  setRule?: SetScoreRule;
  /** An added goal was not sent either, because it was there already (`RECORDED_MEANWHILE`). Said after this one. */
  goalThere?: true;
  /** A later entry is kept on the device, because the session has ended (`UNAUTHENTICATED`). Said after this one, and never of its lost entries: those are
   *  not kept. It goes with the next tap, and this stays. */
  signedOut?: true;
  /** The entries the server refused since the scorer last closed the notice, in the order they were made, but none that he had taken back himself. The
   *  rest of this is about the last. */
  lost?: readonly LostEntry[];
  /** The scorer had already made another entry when the last was refused: without a name for it, the words read as if they were about that one. */
  earlier?: true;
  /** Who said it. `"fold"`: this pad's OWN optimistic fold threw on a tap - a guess made from what this device happens to know, which the
   *  server may well contradict by recording that very tap. Absent: the server's word (a 422 on a write, or a write that can never be
   *  sent): that entry is not recorded. Only the second is evidence; see `isSticky`. */
  source?: "fold";
}

export interface UsePadPipelineResult {
  /** The module's own fold over every known event (confirmed + still-queued
   *  local ones), reconciled against the server's fold on every ack. */
  state: unknown;
  /** W7a (engine 12.0.0): `state`'s fold with the kernel facts it keeps beside it (`foldedFactsOf`): an active Time, a withdrawal's
   *  award. A server override carries none (a bare state). */
  facts: FoldedOutcomeFacts<unknown>;
  /** `module.summary(state)` — display-ready, recomputed alongside `state`. */
  summary: unknown;
  /** How many entries still wait to be sent, as a scorer counts them: a Correct is one (`depth`, queue.ts). */
  queueDepth: number;
  /** Authoritative from the transport's OWN network failures, never from
   *  `navigator.onLine` — a captive portal reports `onLine: true` while
   *  every real request keeps failing, so that signal is a HINT only (used
   *  to opportunistically retry, below), never the source of truth here. */
  offline: boolean;
  /** The server is rate-limiting this fixture (429). NOT a connectivity
   *  failure, and deliberately not folded into `offline`: the queue keeps the
   *  tap either way, but a scorer told "Offline" while the venue wifi is fine
   *  goes and fixes the wrong thing. The bucket is per FIXTURE, so a second
   *  device on the same match can raise this without this scorer doing
   *  anything at all. */
  throttled: boolean;
  /** G4 #266/#269: the SERVER is failing (a 5xx, or a write that got no answer within `APPEND_TIMEOUT_MS`) while the network is fine.
   *  Like `throttled` it is NOT folded into `offline` - the tap is safe and goes again by itself (`nextServerRetryMs`) - but it is
   *  said in its own words, "Saving is slow", because "Offline" sends the scorer to fix a connection that is not broken. */
  slow: boolean;
  /** The most recent permanent (422-class) refusal, if any. It stays until the scorer dismisses it (`dismissRejection`): a later tap does
   *  not clear it (P0, 2026-12 - a tap lost among rapid ones was reported for as long as the next tap took). Two exceptions, neither of
   *  them a report of a lost entry: the duplicate-press notice (`DOUBLE_SUBMIT`), which the next tap takes down, and a refusal this pad's
   *  own fold made (`source: "fold"`), which goes by itself the moment the fold stops throwing. */
  lastRejection: RejectionInfo | null;
  /** The scorer has read `lastRejection`: take it down. */
  dismissRejection: () => void;
  /** W2c Task 15 (X-SR-7) — the cfg this pad folds under NOW: the loaded one, or the rules it reloaded after a
   *  correction while those are newer than the loaded ones. Every reader of the format (the skin, the view) reads
   *  THIS, never the prop, or the board would show one format while the fold scores another. */
  cfg: unknown;
  /** W2c Task 15 — non-null while the pad folds under rules it reloaded after a correction, and the scorer has not
   *  acknowledged them (`dismissRulesChanged`): what the pad's banner says. */
  rulesChanged: RulesChangedInfo | null;
  /** W2c Task 15 — the scorer has read the banner: hide it until the NEXT correction. */
  dismissRulesChanged: () => void;
  /** True while a post-ack `fetchState` reconciliation read is in flight. */
  resyncing: boolean;
  /** Submit one action: folds it in immediately, then durably enqueues and
   *  drains. Never throws — a permanent rejection surfaces via
   *  `lastRejection`, a network failure via `offline`. */
  /** R8/#675 — `opts.dropWith` binds this entry's life to a still-held
   *  entry's: `queue.ts`'s `dropHeld` cascade-deletes every entry carrying
   *  that id, and the marker is DURABLE (a `PendingEvent` field, not a
   *  callback), so a reload mid-hold resumes both. See `PendingEvent.dropWith`
   *  for why an amendment needs exactly those two properties together. */
  submit: (type: string, payload: unknown, opts?: { dropWith?: string; unlessRecorded?: OfferedAfter }) => Promise<void>;
  /** Task 4 fix round 1 (controller review finding 2): a public trigger for
   *  a real drain pass, with no new enqueue attached — the SAME `runDrain`
   *  this hook already runs at mount, on `online`, and after every
   *  `submit()`, just exposed rather than kept a private closure. Exists so
   *  a caller holding a released-but-not-yet-sent event (queue.ts's
   *  `releaseHeld`/`dropHeld`/`flushHeldBefore` only clear `heldUntil` —
   *  they do not themselves talk to a transport) has something to call
   *  afterward: a future Dock's "send now" action wires `onDue` (the 4th
   *  `enqueueHeld` param) to THIS. Safe to call at any time, including with
   *  an empty queue (a no-op) or while a drain is already in flight
   *  (piggybacks on it — see runDrain's own doc). */
  retryDrain: () => Promise<void>;
  /** R2 (spec §2.3 soft-commit, v3 pad host): the SAME `QueueStore` instance
   *  this hook itself drains — exposed rather than re-opened, so a caller
   *  wiring `./v3/detail-dock.tsx`'s `makeDockStore(store)` (its chip
   *  mutations/dismiss) is provably touching the store this hook's own
   *  `runDrain`/`submitHeld`/`dropHeldSubmission` all read and write, not a
   *  second, independently-opened handle a caller would otherwise have to
   *  reconstruct by re-deriving this hook's own `dbName` default
   *  (`padQueueName`, or `queueDbName` when a caller passes
   *  one) — exactly the "second data path" this wave's own brief forbids.
   *  Stable across renders (the same `useMemo` `runDrain`/`submit` already
   *  key off). */
  queueStore: QueueStore;
  /** R2 (spec §2.3): the soft-commit entry point. Builds and optimistically
   *  folds a `PendingEvent` through the EXACT SAME machinery `submit` above
   *  does — the SAME `lastAccepted` double-submit window,
   *  the SAME `expectedSeq`/`voidTargetSeq` computation, the SAME
   *  `pendingEnvelopes` commit (so the fold "advances immediately", spec
   *  §2.3's own wording) and the SAME `markOwn` — but enqueues the built
   *  event HELD (`queue.ts`'s `enqueueHeld`, `holdMs`/`onDue` threaded
   *  straight through) instead of a plain `enqueue`, and deliberately never
   *  calls `runDrain` itself: transmission stays deferred until `onDue`
   *  fires (the hold's own release tick, or an explicit
   *  `releaseHeld`/`dropHeld`/`flushHeldBefore` against `queueStore` above)
   *  — "only the enqueue -> send moment moves" (spec §2.3's own framing;
   *  ack/seq handling downstream is untouched by this function). Returns
   *  `null` on the identical double-submit guard `submit` itself silently
   *  no-ops on (an indistinguishable repeat within `DOUBLE_SUBMIT_WINDOW_MS`,
   *  or the same tick) — nothing new was held, so a caller has no id to open
   *  a dock against. `unlessRecorded`: as in `PendingEvent`. */
  submitHeld: (
    type: string,
    payload: unknown,
    holdMs: number,
    onDue: () => void,
    unlessRecorded?: OfferedAfter,
  ) => Promise<{ heldId: string; heldUntil: number } | null>;
  /** R55/R56 — a CORRECT (the v3 pad's amendment, `v3/pad-host.tsx`'s `runAmend`): `submitHeld`'s held replacement,
   *  naming the event it `replaces`, plus a `core.void` of that event queued right behind it and bound to it
   *  (`dropWith`), both built, folded and queued in ONE synchronous step. The drain sends the pair as ONE request
   *  (`replaces_event_id`), which the server writes in one transaction — so no reader ever sees both events, and
   *  correcting the event that decided the match is accepted. Take-back drops both (`dropHeldSubmission`'s cascade);
   *  a reload resumes both, in order. The double-submit guard is `submitHeld`'s, on the replacement: `null` when it
   *  refuses, or when the event is gone by now, and then nothing is queued at all. `replaces` may be the id the event
   *  had on hold.
   *
   *  `answers`: this is an answer to a question about the entry. Should the server refuse the entry, its answer goes with
   *  it. Without it the correction is then recorded as an entry of its own (R55 follow-up m1). */
  submitCorrection: (
    type: string,
    payload: unknown,
    replaces: string,
    holdMs: number,
    onDue: () => void,
    opts?: { answers?: boolean },
  ) => Promise<{ heldId: string; heldUntil: number } | null>;
  /** R2 (spec §2.3): undo INSIDE a held tap's window. Drops the entry from
   *  the queue with no network call and no `core.void` (`queue.ts`'s
   *  `dropHeld` — the event never left this device) AND rolls back the
   *  `pendingEnvelopes` entry `submitHeld` added, so the optimistic fold
   *  reverts exactly as if the tap never happened — the ONE piece of this
   *  undo `dropHeld` alone cannot do, since `pendingEnvelopes` is this
   *  hook's own private state. Like `runDrain`'s permanent-rejection
   *  branch, it re-aims every tap queued behind the dropped one (and moves
   *  their rows), then starts a drain so they are sent now rather than on
   *  the scorer's next tap. Returns `false`, a no-op, if `id` no longer names a
   *  currently-held entry (already sent, or already dropped) — the caller's
   *  job in that case is a `core.void` of what is still there (`idNow`): this
   *  function makes no attempt at that fallback itself. */
  dropHeldSubmission: (id: string) => Promise<boolean>;
  /**
   * Change what a held tap will send, as the answer to a question about it. The queue's entry and the pad's own copy change together, so
   * the score and the last line show it at once. `holdMs`: hold it for that long from now; `null`, the hold runs on as it was. Null: it
   * is no longer held, and nothing changed. No new entry is made, so the double-submit guard does not look at it.
   */
  changeHeld: (
    heldId: string,
    fn: (payload: Record<string, unknown>) => Record<string, unknown>,
    holdMs: number | null,
  ) => Promise<{ heldUntil: number } | null>;
  /**
   * Whether the press being handled may work `control`, a button that does something else the second time (Take back, the clock's Start). The
   * second half of a double press may not, and is refused where the scorer sees it, as a double tap on a score is. Two presses with a press of
   * something else between them are no double press, except of `answer`: a question answered is followed by the next one in its place.
   * Call it once a press, first thing in the handler, before any `await`.
   *
   * `busy`: the control cannot take this press now. It is refused in the scorer's sight too, and the next press is not judged by it.
   */
  claimPress: (control: string, busy?: boolean) => boolean;
  /** S12/#421 — every known event (durable ledger + still-queued local
   *  ones), oldest first, for a persistent activity feed (timeline.tsx).
   *  Also the ones this pad's own fold refuses while the server has not
   *  answered, so `state` above is not always the fold of this list. */
  events: readonly EventEnvelope[];
  /** The entries this pad's own fold was made from: `events`, except while it refuses one of them (`lastRejection`, source "fold").
   *  `state` is then the last good fold, and this the list of that one. The one exception is while the pad shows the server's own
   *  state in place of its fold: this is then the pad's ledger, and `state` can hold an entry that is not in it yet. */
  foldedEvents: readonly EventEnvelope[];
  /** S12/#421 — ids of events THIS hook instance is itself responsible for:
   *  submitted via `submit()` this mount, or resumed from this device's own
   *  leftover IndexedDB queue on mount. Survives the pending -> ledger
   *  transition, unlike `pendingEnvelopes` itself (a purely internal, never
   *  exposed, implementation detail). `EventEnvelope` (the engine's own core
   *  type) carries no device-link field at all — it is sport/auth-agnostic —
   *  so this is the only way a consumer can tell "I recorded this" for an
   *  event that has already moved into the durable ledger, which is exactly
   *  what timeline.tsx's own "a device link may only void its own events"
   *  rule needs in order to be reachable rather than vacuous for anything
   *  beyond the instant an event is still mid-flight. An event loaded from
   *  `initialEvents` (server history predating this mount) is never in this
   *  set — honestly "unknown", never a guess. */
  ownEventIds: ReadonlySet<string>;
  /** The server's id of each entry this pad sent, by the id it had on hold: an entry changes its id once, when the server answers. */
  serverIds: ReadonlyMap<string, string>;
  /** The id an entry has at this moment, by the one it had on hold. Null: it is gone. For after an `await`, when `events` may be of an older draw. */
  idNow: (id: string) => string | null;
}

/** Review C1 — record `write` (a tap's queue write) under `key` until it
 *  settles, and hand it back unchanged. What is recorded never rejects: a
 *  waiter needs to know only that the write is no longer in progress. */
function trackEnqueue<T>(inFlight: Map<string, Promise<void>>, key: string, write: Promise<T>): Promise<T> {
  const done = write.then(
    () => undefined,
    () => undefined,
  );
  inFlight.set(key, done);
  void done.then(() => inFlight.delete(key));
  return write;
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** `core.void`'s payload shape is `{event_id: string}` at every seam that
 *  reads it — the optimistic-fold translation below AND (S12/#421 pass G)
 *  the wire-target resolution in `runDrain`. One extractor so both parse the
 *  identical shape rather than two copies that can drift. */
function extractVoidEventId(payload: unknown): string | null {
  const eventId = (payload as { event_id?: unknown } | null)?.event_id;
  return typeof eventId === "string" ? eventId : null;
}

/** The one seam where a submitted action's WIRE payload can differ from the
 *  ENGINE envelope it folds as. Today that is exactly `core.void`:
 *  server/usecases/scoring.ts's own `scoreEvent()` extracts
 *  `payload.event_id` into the persisted envelope's `voids` field and
 *  stores an EMPTY payload (matching `CoreVoid`'s `z.strictObject({})`), so
 *  an optimistic fold that fed `{event_id}` straight through as `payload`
 *  would violate the engine's own schema. Mirrors that exact conditional so
 *  the optimistic fold and the server construct the same envelope shape
 *  from the same submitted action. */
function toEnvelopeFields(type: string, payload: unknown): { payload: unknown; voids?: string } {
  if (type === "core.void") {
    const eventId = extractVoidEventId(payload);
    if (eventId !== null) return { payload: {}, voids: eventId };
  }
  return { payload };
}

/** Exported for direct testing (review finding 4) — mirrors pipeline.ts's
 *  own precedent of exporting its pure decision helpers rather than only
 *  exercising them indirectly.
 *
 *  `confirmedSeq`, when given, WINS over `pending.expectedSeq + 1`. Review
 *  finding 4: runDrain captures its `next` pending event BEFORE calling
 *  sendOne; if sendOne renegotiates (a 409 whose ledger slot proves
 *  foreign) and the resend succeeds, the server's real assigned seq is
 *  `renegotiatedExpectedSeq + 1` — unrelated to this event's ORIGINAL
 *  `expectedSeq`. The caller passes `outcome.result.seq` (the server's own
 *  AppendSuccess.seq) on the "acked" branch so this is correct regardless
 *  of how many renegotiations happened; the "already-applied" branch never
 *  renegotiates within its own call (pipeline.ts's resolveConflict decides
 *  it BEFORE any resend), so `pending.expectedSeq + 1` already is the
 *  confirmed value there and needs no override.
 *
 *  `confirmedId` (device-void-mine, Fix A) is the same idea for the row's ID:
 *  the server's own `AppendSuccess.event_id`, passed on the "acked" branch.
 *  When given it WINS over the idempotency key, so the ledger holds the event
 *  under the id every other writer's void will name. Absent — a pre-ack
 *  optimistic build, an "already-applied" outcome (no ack body at all), or a
 *  server that predates the field — the key stays, exactly as before, and
 *  `resolveVoidTargetId` below still translates it for this pad's own voids. */
export function pendingToEnvelope(
  fixtureId: string,
  identity: OwnIdentity,
  pending: PendingEvent,
  confirmedSeq?: number,
  confirmedId?: string,
): EventEnvelope {
  const { payload, voids } = toEnvelopeFields(pending.type, pending.payload);
  return {
    id: confirmedId ?? pending.idempotencyKey,
    fixtureId,
    // append-event.ts: the accepted row lands at expected_seq + 1 — the best
    // guess pre-ack, and still correct post-ack UNLESS a renegotiation
    // moved the seq that actually landed (see confirmedSeq above).
    seq: confirmedSeq ?? pending.expectedSeq + 1,
    type: pending.type,
    payload,
    recordedAt: pending.createdAt,
    recordedBy: identity.recordedBy,
    ...(voids === undefined ? {} : { voids }),
  };
}

/** The queued rows as the server will have them: the void of a Correct in the place, and at the slot, before its replacement's. */
function asSent(queued: ReadonlyMap<string, EventEnvelope>, voidOf: ReadonlyMap<string, string>): EventEnvelope[] {
  const pairs = new Map([...voidOf].filter(([key, voidKey]) => queued.has(key) && queued.has(voidKey)));
  const voids = new Set(pairs.values());
  return [...queued].flatMap(([key, row]) => {
    if (voids.has(key)) return [];
    const itsVoid = queued.get(pairs.get(key) ?? "");
    return itsVoid === undefined ? [row] : [{ ...itsVoid, seq: row.seq }, { ...row, seq: itsVoid.seq }];
  });
}

/**
 * S12/#421 — widen a polled/realtime ledger ROW into a foldable
 * `EventEnvelope`, now that `LedgerSlotEvent` carries `id`/`recorded_at`
 * (types.ts). Returns `null` — never a guessed id — for a row missing
 * either: types.ts's own JSDoc explains why they are optional on that
 * TYPE despite the real transport always populating them, so an absent
 * value here can only be a hand-rolled test double that predates this
 * widening, never a real server response.
 *
 * R5 — `voids` is now carried through, from `voids_event_id` (types.ts,
 * populated at the transport boundary since this same pass). It used to be
 * dropped here, which made every FOREIGN void — one this device did not
 * submit, so `pendingToEnvelope` never built it — arrive as a `core.void`
 * naming nothing: the engine's `resolveVoids` (packages/engine/src/core/
 * events.ts) then rejected every fold from that seq on, freezing the pad
 * behind a rejection banner. Set only when non-null, so a normal (non-void)
 * row still widens to an envelope with no `voids` key at all rather than an
 * explicit `undefined`.
 */
function ledgerSlotToEnvelope(fixtureId: string, row: LedgerSlotEvent): EventEnvelope | null {
  if (row.id === undefined || row.recorded_at === undefined) return null;
  return {
    id: row.id,
    fixtureId,
    seq: row.seq,
    type: row.type,
    payload: row.payload,
    recordedAt: row.recorded_at,
    recordedBy: row.recorded_by,
    ...(row.voids_event_id ? { voids: row.voids_event_id } : {}),
  };
}

/**
 * Merge a batch of already-widened envelopes into the known ledger, by seq,
 * deduplicated, kept ascending — the ONE primitive `mergeLedgerEvents` (the
 * poll/realtime path, S12/#421 pass C), the `initialEvents`-adoption effect
 * below (pass E), AND `runDrain`'s own ack append (pass F) all reduce to,
 * rather than differently-shaped merges that can drift (this repo has a
 * recorded bug from exactly that shape: two parallel lookup paths). Touches
 * only the ledger list; `pendingEnvelopes` (the offline queue) is untouched
 * by construction, so no caller can ever drop or reorder a still-queued
 * local write.
 *
 * On a seq collision, `current` wins UNLESS `opts.incomingWins` is set.
 * Default (`current` wins) is what `mergeLedgerEvents` and the
 * `initialEvents` effect need: a batch may overlap what this hook already
 * knows (a previous poll's rows, or a previous `initialEvents`), and the
 * EXISTING entry must win so this can never regress a richer envelope this
 * hook already built or fetched itself — `runDrain`'s own `pendingToEnvelope`
 * sets `voids` for a core.void THIS device recorded, which a bare polled
 * ledger row can never reconstruct. `runDrain`'s ack append (pass F) needs
 * the OPPOSITE precedence — see that call site's own comment for the
 * `id`/`voids` argument for why.
 *
 * R5 — see the file header's own R5 UPDATE for the full trace. "Existing
 * wins" was never really about provenance; it was about not LOSING
 * information, and the only information a wire-sourced row could ever lack
 * was a void's target (`voids_event_id`, dropped at the transport boundary
 * until this same pass). So the rule is now stated as what it always meant:
 * on a seq collision where the two copies genuinely disagree — a different
 * `.id`, or a different `.voids` — the WIRE-sourced copy wins, unless
 * adopting it would drop a void target this hook already holds
 * (`existing.voids` set, `event.voids` absent). That single exception is
 * exactly the case the old default existed to protect: `runDrain`'s
 * `pendingToEnvelope` sets `voids` for a core.void THIS device recorded,
 * and a pre-R5 (or hand-rolled) row can still arrive without one.
 *
 * Both halves of the disagreement matter, and each fixes its own crash:
 *  - `.id` — a locally-scored event keeps its CLIENT-fabricated idempotency
 *    key as its ledger id for the life of the mount after an ack WITHOUT
 *    `event_id` (which carries no row id), so a void naming the SERVER's
 *    real id could never resolve against it. Adopting the wire id can never lose anything: this hook's
 *    fabricated ids never appear in wire-sourced data.
 *  - `.voids` — the corollary. Once an id can be corrected under a seq, a
 *    void baked earlier against the OLD id has to be correctable too, or the
 *    id fix simply moves the dangling reference from one side to the other.
 *
 * Scoped to the default direction only: `runDrain`'s own `incomingWins: true`
 * ack append is untouched (the branch below is gated on
 * `!opts?.incomingWins`), so its own "the just-acked copy always wins
 * outright" guarantee still holds byte-for-byte.
 */
function mergeEnvelopesIntoLedger(
  current: readonly EventEnvelope[],
  incoming: readonly EventEnvelope[],
  opts?: { incomingWins?: boolean; incomingIsLocal?: boolean },
): EventEnvelope[] {
  const first = opts?.incomingWins ? incoming : current;
  const second = opts?.incomingWins ? current : incoming;
  const bySeq = new Map<number, EventEnvelope>();
  for (const event of first) bySeq.set(event.seq, event);
  for (const event of second) {
    const existing = bySeq.get(event.seq);
    if (existing === undefined) {
      bySeq.set(event.seq, event);
      continue;
    }
    // R5 — the wire-sourced copy wins on a real disagreement UNLESS it is
    // strictly less informative (see this function's own R5 doc above).
    // `incomingIsLocal` marks the ONE caller whose `incoming` is this
    // device's own build rather than a server read (`runDrain`'s ack
    // append): there the existing wire copy is the authoritative one, so
    // this branch must not fire.
    if (!opts?.incomingWins && !opts?.incomingIsLocal && (existing.id !== event.id || existing.voids !== event.voids)) {
      const wouldLoseVoidTarget = existing.voids !== undefined && event.voids === undefined;
      if (!wouldLoseVoidTarget) bySeq.set(event.seq, event);
    }
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

/** Whether a refusal is EVIDENCE that an entry was not recorded - the server's 422, or a write that can never be sent - and so outlives
 *  everything but the scorer's own Dismiss. The pad's own fold's refusal is not: it is a guess from a possibly stale view, and the server
 *  may record the very tap it refused (the help page tells the scorer to enter a not-recorded ball again, so a guess left up over a
 *  recorded ball is a double count). The duplicate-press notice lost nothing either. Neither is sticky. */
function isSticky(rejection: RejectionInfo): boolean {
  if (rejection.code === "UNAUTHENTICATED") return false; // nothing is lost: kept, and said again by the next tap that is
  return rejection.source !== "fold" && rejection.code !== "DOUBLE_SUBMIT";
}

/** What a refusal leaves there. That an added goal was there already is said beside it, and not in its place: neither may hide the other. Nor may the
 *  refusal of one entry hide that another was lost. That an entry is kept after a sign-out is said beside a lost one too, which is an earlier entry then. */
function beside(before: RejectionInfo | null, next: RejectionInfo): RejectionInfo {
  const prev = afterNextTap(before); // a refusal is the answer to somebody signed in; if he is not, the next try says so again
  if (prev === null) return next;
  if (next.code === "UNAUTHENTICATED") return { ...prev, earlier: true, signedOut: true };
  if (next.code === RECORDED_MEANWHILE) return prev.code === RECORDED_MEANWHILE ? next : { ...prev, goalThere: true };
  const all = prev.lost === undefined ? next : { ...next, lost: [...prev.lost, ...(next.lost ?? [])] };
  return prev.code === RECORDED_MEANWHILE || prev.goalThere === true ? { ...all, goalThere: true } : all;
}

/** What a new tap leaves on the pad's refusal line (P0, 2026-12). A refusal that is evidence - the server's 422 or a dead-lettered write -
 *  stays reported until the scorer dismisses it (`dismissRejection`): a later tap that lands must not erase the only evidence that an
 *  earlier one did not, which is how six rapid cricket taps read as four with nothing said. The others (`isSticky`) go with the next tap:
 *  a fold's refusal is raised again by the render if the fold still throws, and the duplicate-press notice lost nothing. So does what is said of an
 *  entry that is kept after a sign-out. */
function afterNextTap(prev: RejectionInfo | null): RejectionInfo | null {
  if (prev === null || !isSticky(prev)) return null;
  return prev.signedOut === undefined ? prev : { ...prev, signedOut: undefined };
}

/** What a double press leaves there: its own notice, but never over a refusal that is evidence. The notice goes with the next tap, and the
 *  report of the lost entry would go with it. */
function afterDoublePress(prev: RejectionInfo | null): RejectionInfo {
  return prev !== null && isSticky(prev) ? prev : { code: "DOUBLE_SUBMIT", message: "" };
}

/** What a press that counts leaves there. It records nothing new, so only the notice about a double press goes: that one is not about this press. */
function afterCountedPress(prev: RejectionInfo | null): RejectionInfo | null {
  return prev?.code === "DOUBLE_SUBMIT" ? null : prev;
}

/**
 * The ledger's highest known seq — NOT `events.length`. This is the WRITE
 * cursor: both `expected_seq` sites below take it. What a READ starts from is
 * `unbrokenTo`, below: the two want opposite errors.
 *
 * `mergeEnvelopesIntoLedger` above keys by seq into a Map and returns the
 * values sorted ascending, so the ledger can be SPARSE for a moment: our ack is
 * merged at the server's own seq (`runDrain`'s `confirmedSeq`) before the rows
 * another device wrote in front of it are read. `{1,2,4}` then has length 3 —
 * and a write that claims `expected_seq` 3 is claiming a slot the server
 * already filled. It earns a 409 it did not need.
 *
 * Reads the LAST element rather than scanning for a max: the sort order is
 * that function's contract, and duplicating a max() here would let the two
 * drift apart silently.
 *
 * That contract is only worth leaning on because EVERY writer into
 * `ledgerEvents` now reduces to `mergeEnvelopesIntoLedger` — the poll/realtime
 * path, the `initialEvents`-adoption effect, `runDrain`'s ack append, AND (fix
 * round 1) the mount-time `useState` seed, which used to be a raw spread that
 * preserved the caller's order. If a future writer is added that does not go
 * through it, this function is the thing that breaks, quietly.
 */
function ledgerTipSeq(events: readonly EventEnvelope[]): number {
  return events.length === 0 ? 0 : (events[events.length - 1]?.seq ?? 0);
}

/**
 * The last seq in front of the first one this ledger lacks, and its tip when it
 * lacks none: where every read of "what came after" starts. The server gives
 * out the seqs 1, 2, 3, … of a match without a gap, and `listEvents` is strict
 * (`seq > since_seq`), so a read from here brings every missing row, the oldest
 * one too. From the tip it would bring none of them, and from the COUNT (which
 * it was until 2026-12) all but the oldest: after one lost race the other
 * scorer's entry stayed off the pad until a reload.
 */
function unbrokenTo(events: readonly EventEnvelope[]): number {
  let seq = 0;
  for (const event of events) {
    if (event.seq !== seq + 1) break;
    seq = event.seq;
  }
  return seq;
}

/** An engine's state without the order of its own lists (cards, goals, suspensions): they say in which order the entries came, and the score is the same. */
function withoutListOrder(state: unknown): unknown {
  return Object.fromEntries(Object.entries(state as object).map(([key, value]) => [key, Array.isArray(value) ? value.map((one) => JSON.stringify(one)).sort() : value]));
}

/**
 * Merge a polled/realtime batch of ledger ROWS into the known ledger —
 * S12/#421 pass C. Widens each row first (dropping any this hook cannot
 * reconstruct — a row missing `id`/`recorded_at`, per `ledgerSlotToEnvelope`
 * above), then delegates to `mergeEnvelopesIntoLedger` for the actual
 * by-seq merge; see that function's own doc for the "existing wins" rule
 * and the `pendingEnvelopes` guarantee.
 */
function mergeLedgerEvents(
  fixtureId: string,
  current: readonly EventEnvelope[],
  incoming: readonly LedgerSlotEvent[],
): EventEnvelope[] {
  const widened: EventEnvelope[] = [];
  for (const row of incoming) {
    const envelope = ledgerSlotToEnvelope(fixtureId, row);
    if (envelope !== null) widened.push(envelope);
  }
  return mergeEnvelopesIntoLedger(current, widened);
}

/**
 * device-void-mine, Fix B — the targets named by a `core.void` in `ledger` that
 * no row in `ledger` holds. Each is a void the engine's `resolveVoids` will
 * refuse, freezing the fold on the last good state.
 *
 * Two ways one arises, and the stream can heal neither by itself: this pad
 * holds the target under an id the server never assigned (an ack with no
 * `event_id`, see the file header), or it does not hold the target row yet (a
 * hole that is still being read). The poll will not help with the first,
 * because the cursor is past the target by construction; the fix is one
 * whole-ledger read. From 0, not from the target's seq: the only thing a
 * dangling void says about its target is an id this ledger does not hold, so
 * its position is exactly what is unknown.
 *
 * Only a `voids` this hook actually carries is judged — a void with no target
 * at all is a different defect (R5's wire half) with nothing to look up.
 */
function danglingVoidTargets(ledger: readonly EventEnvelope[]): string[] {
  const held = new Set(ledger.map((e) => e.id));
  const dangling = new Set<string>();
  for (const e of ledger) {
    if (e.type === "core.void" && e.voids !== undefined && !held.has(e.voids)) dangling.add(e.voids);
  }
  return [...dangling];
}

/** S12/#421 pass G — see the file header's own PASS G UPDATE for the full
 *  trace this fixes. Every `core.void` a caller ever submits names its
 *  target by whatever `.id` the timeline showed it, and that id came from
 *  exactly one of two places:
 *   - `initialEvents`/a poll (`ledgerSlotToEnvelope`) — already the server's
 *     real row id, so `event_id` needs no translation at all.
 *   - THIS hook's own `pendingToEnvelope` — the client-fabricated
 *     idempotency key (pre-ack, or after an ack WITHOUT `event_id`; an ack
 *     that names its row stamps the server's id instead — Fix A), which
 *     append-event.ts NEVER assigns as a persisted row's id (that is always a fresh `randomUUID()`, and scoring.ts never
 *     forwards the client's own id — see the pass F comment on `runDrain`'s
 *     ack branch for the same fact, found independently while fixing a
 *     different bug). Submitting that id verbatim can never resolve.
 *  `ownEventIds` is exactly that boundary: populated ONLY by `markOwn`, for
 *  an id THIS hook instance itself minted (`submit()`, or a resumed leftover
 *  queue entry) — never for a row adopted from `initialEvents`/a poll (see
 *  `UsePadPipelineResult.ownEventIds`'s own JSDoc). So a target NOT in
 *  `ownEventIds` needs no lookup at all (`kind: "same"`) — the fast, common
 *  path, unchanged from before this pass.
 *
 *  For an own target, resolution is by SEQ, never a second guess at the id:
 *  once the target's own envelope sits in `ledgerEvents` (acked, or merged
 *  in from elsewhere), its `.seq` IS the server's row position, and
 *  `listEventsSince(seq - 1)` reads that exact row back with its real id —
 *  the SAME read a 409 ledger-slot inspection already trusts in pipeline.ts's
 *  `findLedgerSlot`. Cached by `cache` (owned by the caller, one per hook
 *  instance) so a retried/renegotiated resend of the SAME void keeps sending
 *  an IDENTICAL payload — required for `sendOne`'s own 409 "already-applied"
 *  comparison (pipeline.ts `resolveConflict`: `deepEqual` on `payload`) to
 *  ever be able to match a prior attempt.
 *
 *  `ledgerEvents` is checked, never `pendingEnvelopes`: `runDrain`'s queue is
 *  strict FIFO — one event is fully resolved (acked/already-applied/
 *  permanently rejected) before the next one's send is even attempted
 *  (`runDrain`'s own loop below) — and a void can only ever be enqueued
 *  AFTER its target (nothing to undo before it exists). So by the time
 *  THIS event's own turn in the loop comes, the target has necessarily
 *  reached a final state: acked (now in `ledgerEvents`) or permanently
 *  rejected (removed from both `pendingEnvelopes` and `ledgerEvents` — never
 *  "still pending"). A target absent from `ledgerEvents` at this point is
 *  not a timing accident worth retrying; it never landed and never will —
 *  `kind: "unresolvable-permanent"`. A target genuinely present but whose
 *  OWN read just failed (a thrown `listEventsSince`, or an empty/non-
 *  matching result — indistinguishable from here, and this repo's own stated
 *  posture is that flaky courtside wifi is the normal case, not an edge
 *  case) gets another attempt on the next drain — `kind:
 *  "unresolvable-transient"`, deliberately NOT treated as permanent so a
 *  genuinely valid undo is never killed by one bad read.
 *
 *  S12/#421 PASS H UPDATE — the `ownEventIds`-gated path described above
 *  holds only WITHIN the mount that submitted the void; see the file
 *  header's PASS H UPDATE for the reload-shaped gap that reopened. `seq`
 *  below now prefers the DURABLE `voidTargetSeq` (captured once, at
 *  void-submit time, by `voidTargetSeqAtSubmit` just below — a live mount,
 *  never subject to that gap) over the in-memory `ownEventIds` lookup,
 *  which survives only as a fallback for a void queued before this field
 *  existed, or one whose target had not yet been acked at submit time.
 *
 *  S12/#421 PASS I — this function's own `eventId` answers the WIRE
 *  question only (what the SERVER calls the row) and is never read for the
 *  LOCAL optimistic fold's own `voids` field — see `pendingWithLocalVoidTarget`
 *  (just below `voidTargetSeqAtSubmit`) for that separate, purely-local
 *  question and why it needs an independent answer.
 *
 *  S12/#421 PASS J — `"resolved"` now ALSO carries the widened row it just
 *  fetched, as `envelope`, whenever the resolution came from a FRESH network
 *  read (never a cache hit — see the `cache.get` branch below, which never
 *  has the row itself, only the id string it already saved). This is NOT a
 *  second way to answer `pendingWithLocalVoidTarget`'s own question — the
 *  caller (`runDrain`) merges `envelope` into `ledgerEvents` itself, through
 *  the SAME `mergeEnvelopesIntoLedger` every other ledger writer already
 *  uses, so `pendingWithLocalVoidTarget` keeps reading ONLY `ledgerEvents`,
 *  unchanged, and simply finds the answer sooner. See the file header's PASS
 *  J UPDATE for the full trace and why this composes with pass I's
 *  invariant rather than competing with it. */
export type VoidTargetResolution =
  | { kind: "same"; eventId: string }
  | { kind: "resolved"; eventId: string; envelope?: EventEnvelope }
  | { kind: "unresolvable-permanent" }
  | { kind: "unresolvable-transient" };

export async function resolveVoidTargetId(
  transport: Pick<PadTransport, "listEventsSince">,
  fixtureId: string,
  targetId: string,
  voidTargetSeq: number | undefined,
  ownEventIds: ReadonlySet<string>,
  ledgerEvents: readonly EventEnvelope[],
  cache: Map<string, string>,
): Promise<VoidTargetResolution> {
  // The durable seq wins whenever present — it is what makes this correct
  // across a reload (see the file header's PASS H UPDATE). Falls back to
  // the original ownEventIds+id lookup only for a void that never had one
  // captured — see `voidTargetSeqAtSubmit`'s own doc for the two reasons
  // that happens, neither of which is "translation was actually needed and
  // we lost track of it".
  const seq =
    voidTargetSeq ?? (ownEventIds.has(targetId) ? ledgerEvents.find((e) => e.id === targetId)?.seq : undefined);
  if (seq === undefined) {
    // No durable hint, and this mount does not recognise the target as its
    // own either — the fast, common path: a target loaded from
    // initialEvents/a poll never needed translation in the first place, and
    // costs no network round trip to confirm that.
    if (!ownEventIds.has(targetId)) return { kind: "same", eventId: targetId };
    // device-void-mine, review round 1 — own, and nothing in the ledger
    // carries this key any more: the usual reason now is that the target WAS
    // acked, and its ack named the row (Fix A), so the ledger re-keyed it to
    // the server's id. `runDrain` records that key -> id pair in `cache` at
    // the ack, and it is the answer. A void queued BEFORE its target's ack
    // (offline tap, then Undo; an amendment of a still-queued original) has
    // no `voidTargetSeq` and reaches exactly this line — it used to be
    // dropped here, losing the undo while the server kept the event.
    const acked = cache.get(targetId);
    if (acked !== undefined) return { kind: "resolved", eventId: acked };
    // Claimed as own (by this mount, or durably by a prior one) but no seq
    // anywhere to resolve from, and no ack ever named it — genuinely never
    // landed.
    return { kind: "unresolvable-permanent" };
  }
  const cached = cache.get(targetId);
  // A cache hit answers the WIRE question only (the id string, saved on a
  // PRIOR fresh resolution) — it never carries the row, so it cannot widen
  // an `envelope` here. That is fine: the prior resolution that populated
  // this cache entry already merged its own `envelope` into `ledgerEvents`
  // (runDrain, below) if one was available, and `ledgerEvents` only ever
  // grows/merges from there, so a later cache hit has nothing new to add.
  if (cached !== undefined) return { kind: "resolved", eventId: cached };
  try {
    const rows = await transport.listEventsSince(fixtureId, seq - 1);
    const row = rows.find((r) => r.seq === seq);
    if (row === undefined || row.id === undefined) return { kind: "unresolvable-transient" };
    cache.set(targetId, row.id);
    // S12/#421 pass J — widen the SAME row this read just fetched into a
    // real, foldable envelope (never a fabricated placeholder — see the file
    // header's PASS J UPDATE for why that distinction matters), so the
    // caller can merge it into `ledgerEvents`. `null` here means a hand-
    // rolled test double missing `recorded_at` (ledgerSlotToEnvelope's own
    // doc) — degrades to the pre-pass-J behavior for that caller, never a
    // guess.
    const envelope = ledgerSlotToEnvelope(fixtureId, row);
    return envelope === null ? { kind: "resolved", eventId: row.id } : { kind: "resolved", eventId: row.id, envelope };
  } catch {
    return { kind: "unresolvable-transient" };
  }
}

/** S12/#421 pass H — the target's seq, captured ONCE, at void-SUBMIT time
 *  (`submit()`, below), from whatever `ledgerEvents` shows for the target
 *  RIGHT THEN. Persisted on the queued `PendingEvent` (types.ts) so
 *  `resolveVoidTargetId` above can translate a still-queued void's target id
 *  from the durable record alone, independent of `ownEventIds` — which a
 *  reload resets empty before a queued void gets a chance to drain (file
 *  header, PASS H UPDATE).
 *
 *  Gated on `ownEventIds.has(targetId)`, deliberately mirroring
 *  `resolveVoidTargetId`'s own original gate: at SUBMIT time this mount's
 *  `ownEventIds` is always warm (never subject to the reload gap — that only
 *  bites LATER, at drain time), so this is the one moment a correct verdict
 *  is cheap to get for free. Capturing a seq REGARDLESS of ownEventIds would
 *  wrongly mark a foreign/history target (loaded from initialEvents, never
 *  needing translation at all) as needing one too — turning the fast `same`
 *  path into a needless network round trip for the common case of undoing
 *  something nobody ever fabricated an id for.
 *
 *  Returns `undefined` — never a guess — when: `type` is not `core.void`;
 *  the payload's own `event_id` cannot be read at all; the target is not
 *  (yet, or ever) one of THIS mount's own submissions; or the target IS own
 *  but has not been acked yet (still sitting in `pendingEnvelopes`, not
 *  `ledgerEvents`, at this exact instant). That last case does not regress:
 *  nothing enqueues a void before its target exists, and `runDrain`'s strict
 *  FIFO order guarantees the target settles (acked into `ledgerEvents`, or
 *  permanently rejected) before this void's own turn ever comes up, whether
 *  that happens in this same drain pass or a later one after a reload — see
 *  `resolveVoidTargetId`'s own ownEventIds fallback for that path. */
function voidTargetSeqAtSubmit(
  type: string,
  payload: unknown,
  ownEventIds: ReadonlySet<string>,
  ledgerEvents: readonly EventEnvelope[],
): number | undefined {
  if (type !== "core.void") return undefined;
  const targetId = extractVoidEventId(payload);
  if (targetId === null || !ownEventIds.has(targetId)) return undefined;
  return ledgerEvents.find((e) => e.id === targetId)?.seq;
}

/** S12/#421 pass I — retarget a core.void `PendingEvent`'s payload so its
 *  LOCAL optimistic-fold envelope (built by `pendingToEnvelope`) references
 *  whatever id `ledgerEvents` ITSELF currently holds for the durably
 *  recorded target seq, rather than whatever id the caller originally
 *  queued it under. See the file header's PASS I UPDATE for the full trace
 *  this closes.
 *
 *  A DIFFERENT question from `resolveVoidTargetId`'s own `eventId`, despite
 *  both existing to retarget the same void: that function answers "what id
 *  does the SERVER use for this row" (a network read, needed because the
 *  wire request must name a row the server itself recognises). This
 *  function answers "what id does THIS HOOK'S OWN `ledgerEvents` use for it
 *  right now" — the engine's own `resolveVoids`
 *  (packages/engine/src/core/events.ts) matches a void's `voids` field
 *  against `.id` in the SAME list being folded and has no concept of a
 *  server truth beyond whatever this hook has already merged in. The two
 *  answers usually coincide (a foreign/history target's `ledgerEvents` id
 *  IS the server id) but diverge for exactly the case this pass fixes: a
 *  target THIS hook itself submitted and acked WITHOUT an `event_id` keeps
 *  its CLIENT-fabricated id in `ledgerEvents` forever, within the mount that
 *  acked it (pass F's `incomingWins: true`), and only starts showing the server id once a
 *  reload re-seeds `ledgerEvents` from `initialEvents`
 *  (`ledgerSlotToEnvelope`'s own `id: row.id`).
 *
 *  Purely local and synchronous — a `voidTargetSeq` lookup against
 *  `ledgerEvents`, no network call — so it is safe to call from the
 *  mount-time leftover-queue resume effect too, BEFORE `runDrain`'s own
 *  async wire resolution has even started; that matters because the resume
 *  effect builds its OWN pre-send optimistic entry independently (never
 *  reused by runDrain's later ack), and an untranslated entry there throws
 *  transiently for however many renders it takes the drain to actually
 *  resolve and re-ack — long enough to set `lastRejection` via
 *  `foldedState`'s own catch and leave it stuck there, since nothing clears
 *  it on a later SUCCESSFUL fold (only a fresh `submit()` call does), even
 *  once the wire and the ledger both end up correct.
 *
 *  A no-op (returns `pending` unchanged) whenever: not a core.void; no
 *  durable `voidTargetSeq` (pre-pass-H record, or a target not yet acked at
 *  submit time — the pre-existing `ownEventIds`-only fallback territory,
 *  unaffected by this pass); `ledgerEvents` has no row at that seq yet
 *  (nothing to retarget to — S12/#421 pass J now merges a wire-confirmed row
 *  into `ledgerEvents` as SOON as `resolveVoidTargetId` fetches it, so this
 *  case no longer survives all the way to `runDrain`'s own ack build; it can
 *  still be hit TRANSIENTLY, e.g. the mount-time resume effect's seed step
 *  below, which runs before that resolution has even started); or the row
 *  already sits under the SAME id the payload already names (the common
 *  case — this only ever changes anything post-reload). NOT applied at
 *  `submit()`'s own first-ever pre-send build: `voidTargetSeqAtSubmit` above
 *  only ever sets `voidTargetSeq` by finding the target in `ledgerEvents` BY
 *  THAT EXACT `targetId` in the first place, so at that one call site this
 *  would provably always be a no-op — see that call site's own comment
 *  (Q8) for why this is an assumption tied to `voidTargetSeqAtSubmit`'s
 *  CURRENT implementation, not a standing guarantee.
 *
 *  device-void-mine, review round 1 — `serverIds` (the hook's key -> server
 *  id map, `voidTargetServerIdRef`) answers first, for the one void the seq
 *  lookup cannot: one queued BEFORE its target's ack, so it carries no
 *  `voidTargetSeq`, whose target the ack then re-keyed (Fix A). Taken only
 *  when the ledger really holds a row under the mapped id — the map is also
 *  fed by `resolveVoidTargetId`'s network reads, and those name the server's
 *  row whether or not this ledger has adopted that id yet. */
function pendingWithLocalVoidTarget(
  pending: PendingEvent,
  ledgerEvents: readonly EventEnvelope[],
  serverIds: ReadonlyMap<string, string>,
): PendingEvent {
  if (pending.type !== "core.void") return pending;
  const targetId = extractVoidEventId(pending.payload);
  if (targetId === null) return pending;
  const mapped = serverIds.get(targetId);
  if (mapped !== undefined && mapped !== targetId && ledgerEvents.some((e) => e.id === mapped)) {
    return { ...pending, payload: { event_id: mapped } };
  }
  if (pending.voidTargetSeq === undefined) return pending;
  const localRow = ledgerEvents.find((e) => e.seq === pending.voidTargetSeq);
  if (localRow === undefined || localRow.id === targetId) return pending;
  return { ...pending, payload: { event_id: localRow.id } };
}

export function usePadPipeline(params: UsePadPipelineParams): UsePadPipelineResult {
  const { fixtureId, module: sportModule, cfg: loadedCfg, lineups, identity, transport } = params;
  const loadedRulesVersion = params.rulesVersion;
  const shownHome = params.sides?.home;
  const shownAway = params.sides?.away;
  // One object for as long as the pair is the same, whatever object the caller hands: it is a dependency of every submit below.
  const sides = useMemo(
    (): ShownSides | undefined => (shownHome === undefined || shownAway === undefined ? undefined : { home: shownHome, away: shownAway }),
    [shownHome, shownAway],
  );
  const dbName = params.queueDbName ?? padQueueName(fixtureId);

  const store = useMemo(() => indexedDbQueueStore(dbName), [dbName]);
  // What `pagehide` asked for itself, for the drain to take if the page lives (leave-send.ts).
  const leaveSends = useMemo(() => createLeaveSends(), []);

  // W2c Task 15 (X-SR-7, owner P-1 "A") — the rules this pad folds under. The page loads them once; a correction
  // after that reaches the pad as a refused tap (FIXTURE_RULES_CHANGED) or an ack naming a newer version, and the pad
  // reloads them (`reloadRules` below). The reloaded rules win only while they are NEWER than the loaded ones: once
  // the page itself hands down a version at least as new (its own refresh), the props are the truth again. The cfg the
  // fold uses and the version a tap captures come from the SAME pick, so no tap can carry one correction's version
  // while the board shows another's format.
  const [reloadedRules, setReloadedRules] = useState<{ cfg: unknown; rulesVersion: number; formatLine: string | null } | null>(
    null,
  );
  const [dismissedRulesVersion, setDismissedRulesVersion] = useState<number | null>(null);
  const reloadedWins =
    reloadedRules !== null && loadedRulesVersion !== undefined && reloadedRules.rulesVersion > loadedRulesVersion;
  const cfg = reloadedWins ? reloadedRules.cfg : loadedCfg;
  const rulesVersion = reloadedWins ? reloadedRules.rulesVersion : loadedRulesVersion;
  const rulesChangedVersion = reloadedWins && dismissedRulesVersion !== reloadedRules.rulesVersion ? reloadedRules.rulesVersion : null;
  const rulesChangedLine = reloadedWins ? reloadedRules.formatLine : null;
  const rulesChanged = useMemo(
    (): RulesChangedInfo | null =>
      rulesChangedVersion === null ? null : { formatLine: rulesChangedLine, rulesVersion: rulesChangedVersion },
    [rulesChangedVersion, rulesChangedLine],
  );
  const dismissRulesChanged = useCallback(() => setDismissedRulesVersion(rulesChangedVersion), [rulesChangedVersion]);

  // W3 task 1 fix round 1 — seeded THROUGH `mergeEnvelopesIntoLedger`, not by
  // a raw spread. This was the one writer into `ledgerEvents` that bypassed
  // that primitive, and a raw spread preserves whatever order the caller
  // handed down. `.length` did not care; `ledgerTipSeq` does — it reads the
  // LAST element on the strength of that function's ascending-sort contract,
  // so a seed that never touched it left the tip resting on an invariant
  // nothing enforced. Both real loaders order by seq
  // (`server/usecases/fixtures.ts` `listEvents`), so this is not live today —
  // but `v3/pad-host.tsx` takes `initialEvents` from any caller, and an
  // unsorted batch would have made the tip silently wrong rather than loudly.
  // Seeding through the primitive closes it at the source, which is better
  // than a max() fallback inside `ledgerTipSeq`: a second max here is exactly
  // the duplicated-sort-logic drift that helper's own doc warns against.
  const [ledgerEvents, setLedgerEvents] = useState<EventEnvelope[]>(() =>
    mergeEnvelopesIntoLedger([], params.initialEvents ?? []),
  );
  // Mirrors `ledgerEvents` for synchronous reads inside `runDrain`/`submit`
  // (stable useCallbacks that must see the LATEST ledger without churning
  // their own identity on every ack — see the file header for why a plain
  // functional setState update does not fit here: the same "latest ledger"
  // value is also needed OUTSIDE the updater, for reconcileAfterAck).
  const ledgerEventsRef = useRef(ledgerEvents);
  const commitLedgerEvents = useCallback((next: EventEnvelope[]) => {
    ledgerEventsRef.current = next;
    setLedgerEvents(next);
  }, []);

  // Not-yet-resolved local events, keyed by idempotencyKey — the OPTIMISTIC
  // portion of the fold. Populated at submit time (before any network
  // call), cleared as each one resolves. Same ref-mirror need as
  // `ledgerEvents` above: `submit()` must read the CURRENT size
  // synchronously (to compute a new event's `expectedSeq` correctly against
  // however many are already in flight) without depending on its own
  // identity churning on every ack.
  const [pendingEnvelopes, setPendingEnvelopes] = useState<Map<string, EventEnvelope>>(() => new Map());
  const pendingEnvelopesRef = useRef(pendingEnvelopes);
  const commitPendingEnvelopes = useCallback((next: Map<string, EventEnvelope>) => {
    pendingEnvelopesRef.current = next;
    setPendingEnvelopes(next);
  }, []);

  // S12/#421 — see UsePadPipelineResult.ownEventIds's own JSDoc for why this
  // exists. State (not ONLY a ref): a caller's own `useMemo` keyed on
  // `pipeline.ownEventIds` must see a NEW Set identity whenever membership
  // actually changes, which a mutated-in-place ref would defeat.
  // S12/#421 pass G — ALSO mirrored into a ref: `runDrain` (below) needs a
  // synchronous read of the LATEST membership to decide whether a
  // `core.void`'s target needs id resolution at all, and it is a stable
  // `useCallback` that must not be recreated (and thereby churn `submit`'s
  // own identity) on every `markOwn` call — same reasoning as
  // `ledgerEventsRef`/`pendingEnvelopesRef` above.
  const [ownEventIds, setOwnEventIds] = useState<ReadonlySet<string>>(() => new Set());
  const ownEventIdsRef = useRef(ownEventIds);
  const markOwn = useCallback((id: string) => {
    setOwnEventIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev).add(id);
      ownEventIdsRef.current = next;
      return next;
    });
  }, []);

  // S12/#421 pass G — local id -> server id, for a core.void whose target is
  // one of THIS hook's own submissions. See resolveVoidTargetId's own doc.
  // Filled two ways: a resolution's network read, and (device-void-mine,
  // review round 1) `runDrain`'s ack whenever the ledger re-keys the event.
  // A plain ref: purely internal bookkeeping, never read by a caller, and a
  // cache write must never itself trigger a render.
  const voidTargetServerIdRef = useRef<Map<string, string>>(new Map());
  // The entries that changed their id, once more as state: whoever holds an id across that change draws by it (`serverIds`).
  const [serverIds, setServerIds] = useState<ReadonlyMap<string, string>>(() => new Map());
  const rekey = useCallback((key: string, id: string): void => {
    voidTargetServerIdRef.current.set(key, id);
    setServerIds((prev) => (prev.get(key) === id ? prev : new Map(prev).set(key, id)));
  }, []);

  /** The void of each Correct this pad has queued, by the replacement it goes with: `events` lists the two as the server writes them. */
  const [voidOf, setVoidOf] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [queueDepth, setQueueDepth] = useState(0);
  const [offline, setOffline] = useState(false);
  // Separate from `offline` on purpose — see the field's own JSDoc.
  const [throttled, setThrottled] = useState(false);
  // G4: the server failing, which is not the network failing - see the field's own JSDoc.
  const [slow, setSlow] = useState(false);
  const [lastRejection, setLastRejection] = useState<RejectionInfo | null>(null);
  const [resyncing, setResyncing] = useState(false);
  const dismissRejection = useCallback(() => setLastRejection(null), []);
  // Server-wins override — set only when reconciliation finds a REAL
  // divergence; cleared as soon as the next ack's reconciliation matches
  // again (a fresh optimistic fold from `ledgerEvents` is then correct).
  //
  // P0 (2026-12, rapid cricket taps): an override is a statement about ONE ledger tip - `seq`, the tip the read it was decided from
  // answered for. It says nothing about a tap made since: a pad that kept showing it built its next ball from a state without the balls
  // still in flight, and the server refused that ball. The fold below uses it only while it is still true of what is on screen.
  // `outcome` is the one the server stored beside that state (`GET /state`'s `outcome`; W7a Task 2 fix round 1, review I-3c), from which
  // the override's Time is read (`storedTimeCall`): the server sends no Time beside its state, but its outcome says whether a Time decided it.
  const [serverOverride, setServerOverride] = useState<{ state: unknown; outcome: unknown; seq: number } | undefined>(undefined);

  // W2c Task 15 — the newest rules version this pad KNOWS of (loaded or reloaded), for `runDrain`, a stable callback
  // that must judge an ack against the latest one. Raised synchronously by a reload (so a second refusal arriving
  // before the re-render does not reload twice) and by the props in an effect (a ref is not written during render).
  const knownRulesVersionRef = useRef<number | undefined>(loadedRulesVersion);
  useEffect(() => {
    if (loadedRulesVersion !== undefined && (knownRulesVersionRef.current ?? -1) < loadedRulesVersion) {
      knownRulesVersionRef.current = loadedRulesVersion;
    }
  }, [loadedRulesVersion]);
  const rulesReloadRef = useRef<Promise<void> | null>(null);
  // One reload at a time: refusals that arrive while it is in flight wait on it. `atLeast` is the version the refusal
  // or ack named — already known, there is nothing to reload. A pad loaded with no version never reloads (it sends
  // none, so nothing it sends is ever refused for the rules). A failed read keeps the rules the pad has: its taps are
  // still refused, never applied under rules it did not fold, and the next refusal asks again.
  //
  // Batch-5 m-3: waiting on the in-flight read answers a refusal naming the SAME version, not a newer one - that read was
  // issued before the second correction and may carry the first. So a caller that named a version waits for it and then
  // asks again: the check above ends it at once when the read already got there, and reads once more when it did not.
  // Once only (`waited`): a server that keeps failing the read costs each caller one wait and one more read at most,
  // never a chain of them.
  const reloadRules = useCallback(
    (atLeast: number | undefined): Promise<void> => {
      const getRules = transport.getRules;
      const attempt = (waited: boolean): Promise<void> => {
        if (getRules === undefined || knownRulesVersionRef.current === undefined) return Promise.resolve();
        if (atLeast !== undefined && knownRulesVersionRef.current >= atLeast) return Promise.resolve();
        const inFlight = rulesReloadRef.current;
        if (inFlight !== null) return atLeast === undefined || waited ? inFlight : inFlight.then(() => attempt(true));
        const run = (async () => {
          try {
            const read = await getRules.call(transport, fixtureId);
            const version = rulesVersionOf(read.rules_version);
            if (version === undefined || version <= (knownRulesVersionRef.current ?? -1)) return;
            // Through the sport's own schema, as the mount's cfg is (`resolveScorePadBootstrap`): GET /rules answers the raw
            // stored cfg, and the skins' engine records (`@seazn/engine/pad`) read a parsed one. A cfg the schema refuses is a
            // failed read (below), parsed BEFORE the version is raised, so the next refusal asks again.
            const cfg: unknown = sportModule.configSchema.parse(read.cfg);
            knownRulesVersionRef.current = version;
            setReloadedRules({
              cfg,
              rulesVersion: version,
              formatLine: typeof read.format_line === "string" && read.format_line.length > 0 ? read.format_line : null,
            });
            // A server-wins override was a fold under the OLD rules: the next reconciliation decides afresh.
            setServerOverride(undefined);
          } catch {
            // Best-effort, like `reconcileAfterAck`'s read: never crashes the pad over one flaky read.
          }
        })().finally(() => {
          rulesReloadRef.current = null;
        });
        rulesReloadRef.current = run;
        return run;
      };
      return attempt(false);
    },
    [transport, fixtureId, sportModule],
  );

  // The in-flight drain, shared by every caller. NOT a boolean guard that
  // makes a concurrent caller no-op: `submit()` always awaits the actual
  // queue-empty outcome, including one started by the mount-time resume
  // attempt below. A boolean-only guard would let `submit()`'s own
  // `runDrain()` call return immediately as a no-op whenever the mount
  // effect's fire-and-forget drain got there microtasks earlier — which
  // measurably happens (the mount effect's `peekInOrder` and `submit`'s own
  // `enqueue` race, and either can settle first) — so `submit()` could
  // resolve BEFORE its own event was actually sent, showing a stale fold.
  // Resolves `true` when the drain stopped on a queue read that came back
  // empty — see `runDrain`'s first lines for why a waiter needs to know.
  // Per QUEUE, not per pad (pad gate review I-1, `hand-over.ts`): a pad that replaces another on the page shares its queue with it.
  const share = queueShareOf(store);
  const [pad] = useState(() => ({}));
  /** Set while this pad takes the queue over from one that still has an entry on the wire: its own drain waits for it. */
  const takingOver = useRef<Promise<void> | null>(null);

  // Scoring-defects item 2 — the retry of a stalled queue (pipeline.ts `nextOfflineRetryMs`). One timer at most: armed
  // when a drain stops on an entry that did not go (network, throttle, an unreadable 409, an unreadable void target),
  // cleared when a drain finds the queue empty or the pad unmounts. It only ever calls `runDrain`, which is single-
  // flight, so a retry that fires mid-send waits for it instead of sending twice.
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The delay last armed, and whether it was for an entry that another device outran: those keep a pace of their own, which does not go on from the
   *  other's. `null` once an entry has gone through, so the next stall starts from the base again. `since`: when the try before it ended. */
  const retryDelayRef = useRef<{ ms: number; outrun: boolean; since: number } | null>(null);
  /** Bumped when the pad unmounts or moves to another queue/fixture. A drain remembers the epoch it began in, and arms or
   *  fires a retry only while it is still current — so a drain still in flight at that moment cannot start a timer after. */
  const retryEpochRef = useRef(0);
  /** False from the moment the pad's cleanup runs until it is mounted again. The epoch above stops a drain that began BEFORE the unmount;
   *  this stops one that begins AFTER it - the unmount's own release-and-send runs a microtask later, reads the already-bumped epoch as
   *  current, and would arm a retry for a pad that is not on the page. */
  const mountedRef = useRef(true);
  const runDrainRef = useRef<(by?: "pad") => Promise<void>>(async () => {});
  /** The code, when the link or the session had ended at the last send: the entry stays queued, and the next try is the scorer's or the next pad's. */
  const endedRef = useRef<string | null>(null);
  /** The refusal of an entry whose change, on hold under this key, is to go in its place. Not said, unless the scorer drops that change. */
  const unsaidRef = useRef(new Map<string, RejectionInfo>());
  /** The one retry there is, in place of any other. */
  const armRetry = useCallback((ms: number) => {
    if (retryTimerRef.current !== null) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      void runDrainRef.current("pad"); // a cleared timer cannot fire, so no epoch check is owed here: the unmount clears it
    }, ms);
  }, []);

  // Review I-1 — every seq an ack (or an already-applied verdict) has
  // confirmed for one of THIS mount's own queued events. `sendOne` hands it to
  // `resolveConflict`, which never reads a row at one of these seqs as a
  // still-queued event's own landed write: an event leaves the queue on its
  // ack, so the row is necessarily another event's. In memory only — a reload
  // starts empty and the verdicts fall back to content + `attempts`.
  const ackedSeqsRef = useRef<Set<number>>(new Set());

  // Review C1 — every tap's queue write still in progress, by idempotency key,
  // registered in the same synchronous step that puts its row on screen and
  // removed once the write settles. `reaimBehind` waits on the ones in its
  // order: a row on screen is not yet an entry in the queue until its write
  // lands (both `enqueue` and `enqueueHeld` issue it in the tap's own tick, so
  // on a queue that answers in order a later read sees it — the wait is the
  // guarantee, not that ordering).
  const enqueuesInFlight = useRef<Map<string, Promise<void>>>(new Map());

  // Review finding 2's double-submit guard, keyed on (type, what was pressed) via
  // pipeline.ts's own deepEqual (structural, not reference — a fresh object
  // literal per render must still compare equal). ONE mechanism: an identical
  // action within DOUBLE_SUBMIT_WINDOW_MS of the last accepted one is
  // refused. `submit`/`submitHeld`/`submitCorrection` write `lastAccepted` (`admitAction`, the one copy) synchronously, before
  // their first `await`, so the window also catches two calls landing in the
  // SAME tick (two bound handlers firing for one press). A same-tick latch
  // (`submitInFlight`) used to sit in front of it and could only ever fire
  // inside the window — except while the durable write was slower than the
  // window, when it refused a scorer's deliberate repeat for as long as the
  // store was slow (review m-1, removed). The window never fires for two
  // DIFFERENT actions, and is short enough that two genuinely separate
  // identical actions (two dot balls in a row) both still land.
  const lastAccepted = useRef<AcceptedAction | null>(null);
  const presses = useMemo(() => createPressClock(), []);
  useEffect(() => presses.watch(), [presses]);

  // S12/#421 — the last successfully computed fold, the "last good state" a
  // violating optimistic guess degrades to below rather than ever throwing
  // into render. `undefined` only until the very first fold ever succeeds
  // (or forever, if even THAT throws — see the `??` fallback below).
  const lastGoodStateRef = useRef<unknown>(undefined);
  // W7a (engine 12.0.0, RB7-T2): the last good fold's kernel FACTS beside its state, so a degraded guess keeps an active Time (and a
  // withdrawal's award) instead of reading a time-called match as live again.
  const lastGoodFactsRef = useRef<FoldedOutcomeFacts<unknown> | undefined>(undefined);
  // The entries that fold was of (`foldedEvents`).
  const lastGoodEventsRef = useRef<readonly EventEnvelope[]>([]);

  // W2b PF-1, W7a (engine 12.0.0): the fold's kernel facts ride beside the state (`foldedFactsOf`: the withdrawal's award, an active
  // Time), for the headline (`summary` below). A server override is a bare state with its stored outcome: its Time is the stored one
  // (`storedTimeCall`, Task 2 fix round 1 I-3c); no other kernel fact rides beside it. A degraded fold is the last good fold's facts
  // (`lastGoodFactsRef`).
  const { facts: folded, events: foldedEvents } = useMemo((): { facts: FoldedOutcomeFacts<unknown>; events: readonly EventEnvelope[] } => {
    // Only while it is still true: nothing is in flight behind it, and the ledger has not moved past the tip it was decided at.
    if (serverOverride !== undefined && pendingEnvelopes.size === 0 && serverOverride.seq === ledgerTipSeq(ledgerEvents)) {
      const entrants = { home: lineups.home.entrantId, away: lineups.away.entrantId };
      const timeCall = storedTimeCall(sportModule, serverOverride.state, serverOverride.outcome, entrants);
      return { facts: foldedFactsOf({ state: serverOverride.state, settlement: null, timeCall }), events: ledgerEvents };
    }
    const events = [...ledgerEvents, ...pendingEnvelopes.values()];
    try {
      const facts = foldClientFacts(sportModule, cfg, lineups, events);
      lastGoodStateRef.current = facts.state;
      lastGoodFactsRef.current = facts;
      lastGoodEventsRef.current = events;
      // The fold is sound again, so its earlier refusal was a guess the world has since answered (a read merged the row it was missing,
      // or the tap that poisoned it left): take it down. Only the fold's own - a server's refusal is not this memo's to clear.
      if (lastRejection !== null && lastRejection.source === "fold") setLastRejection(null);
      return { facts, events };
    } catch (err) {
      // A violating OPTIMISTIC guess — e.g. this hook's own local knowledge
      // is momentarily stale (the exact S12/#421 class: a foreign event not
      // yet merged makes this hook's OWN next action look illegal), or a
      // genuinely invalid action. Either way the real server round trip
      // (already in flight via runDrain, or about to be) is the actual
      // authority and will correct this either way — S3/#426 OWNER RULING
      // 2: "a violating re-entry returns a rejection, never throws — a
      // cfg-derived throw inside a fold permanently bricks recorded
      // fixtures." Never let this crash the pad over its own best guess
      // being wrong: degrade to the last good state and surface the
      // rejection instead.
      //
      // A RENDER-PHASE state update (React's own sanctioned "adjust state
      // during render" pattern — see components/__tests__/_hook-harness.tsx
      // for the equivalent test-harness mechanics) — guarded so it fires
      // ONLY when the rejection's content actually changed, or a poisoned
      // event that never resolves (e.g. still sitting in `pendingEnvelopes`
      // because the real ack/reject is still in flight) would re-set an
      // equal-content object every render forever and never converge.
      const code = err instanceof EngineError ? err.code : "UNKNOWN";
      const message = err instanceof Error ? err.message : "optimistic fold failed";
      // W7a (RB7-R4): the reason the engine named picks the copy (`refusalText` -> `engineErrorLabel`): ALREADY_DECIDED
      // `time_called_final` is the pad's own fold refusing a tap after a Time, before any request is sent.
      const reasonOf = err instanceof EngineError ? (err.data as { reason?: unknown } | undefined)?.reason : undefined;
      const reason = typeof reasonOf === "string" ? reasonOf : undefined;
      // Never over a refusal that is evidence (`isSticky`): a guess that took the server's report down, then healed, would erase it.
      if (
        lastRejection === null ||
        (!isSticky(lastRejection) && (lastRejection.code !== code || lastRejection.message !== message || lastRejection.reason !== reason))
      ) {
        setLastRejection({ code, message, ...(reason === undefined ? {} : { reason }), source: "fold" });
      }
      const facts = lastGoodFactsRef.current ?? foldedFactsOf({ state: lastGoodStateRef.current ?? sportModule.init(cfg, lineups), settlement: null, timeCall: null });
      return { facts, events: lastGoodEventsRef.current };
    }
  }, [sportModule, cfg, lineups, ledgerEvents, pendingEnvelopes, serverOverride, lastRejection]);
  const foldedState = folded.state;

  // `summaryOf`, never `module.summary`: on PF-1's path the headline shows the withdrawal's award (X-WO-1).
  const summary = useMemo(
    () => summaryOf(sportModule, folded),
    [sportModule, folded],
  );

  const refreshDepth = useCallback(async () => {
    setQueueDepth(await depth(store));
  }, [store]);

  const reconcileAfterAck = useCallback(
    async (nextLedgerEvents: EventEnvelope[]) => {
      setResyncing(true);
      try {
        const tip = ledgerTipSeq(nextLedgerEvents);
        const server = await transport.fetchState(fixtureId);
        // `state: null` means "no match_states row at all" (getFixtureState:
        // `row.state ?? null`) — a real absence, never a fold to prefer over
        // one this hook already computed. Comparing against it would make
        // every ack on a fresh fixture "diverge" to null and blank the pad.
        if (server.state === null) return;
        // P0 (2026-12, rapid cricket taps): a read is answered whenever the server gets to it, so its verdict can be about a tip this pad
        // has left. Two reads are not a verdict at all: one OLDER than this ledger (it left before our own write landed, or came off a
        // lagging copy: its state lacks taps we hold, and "differs" would put it over them), and one answered after this ledger MOVED ON
        // while it was out (agreeing or differing, it is about a tip that is gone, and clearing or setting an override on it is wrong
        // either way). The read that answers for the newer tip - its own ack's, or the stream's signal - decides. A read AHEAD of the ledger
        // is someone's write this pad has not merged yet, and the server wins as it always has; what keeps that from hiding our own taps
        // still in flight is `folded` below, which shows an override only while nothing is pending and the tip has not moved.
        if (server.last_seq < tip || ledgerTipSeq(ledgerEventsRef.current) !== tip) return;
        const localFold = foldClient(sportModule, cfg, lineups, nextLedgerEvents);
        const verdict = reconcile<unknown>(localFold, server.state);
        setServerOverride(verdict.kind === "diverged" ? { state: verdict.server, outcome: server.outcome, seq: tip } : undefined);
      } catch {
        // A failed reconciliation read leaves the optimistic fold on screen
        // — best-effort, never crashes the pad over one flaky read.
      } finally {
        setResyncing(false);
      }
    },
    [transport, fixtureId, sportModule, cfg, lineups],
  );

  // Review finding 3, S12/#421 UPDATE: wires use-fixture-stream.ts in. An
  // inbound signal — realtime or polling, `onEvents` does not distinguish —
  // used to be treated as "go verify the true state" rather than data to
  // fold ourselves, because `LedgerSlotEvent[]` could not be widened into a
  // foldable `EventEnvelope[]` (see the SCOPE BOUNDARY comment at the top
  // of this file for the traced defect that came from exactly that gap).
  // Now that it can, this MERGES the batch into `ledgerEvents` (by seq,
  // deduplicated, ascending — `mergeLedgerEvents` above; `pendingEnvelopes`,
  // the offline queue, is never touched) and reconciles over the MERGED
  // list, not the stale pre-merge one — so `serverOverride` fires only on a
  // GENUINE divergence rather than on this pad simply having been behind.
  // An empty batch (every tick reports one, per use-fixture-stream.ts's own
  // `fetchOnce`) is still a no-op, not a wasted merge/fetchState round trip.
  //
  // device-void-mine, Fix B — a batch that leaves a void dangling
  // (`danglingVoidTargets`) is NOT committed as-is. The ledger is re-read from
  // 0, the rows the void names are merged in by the SAME default-direction
  // merge (which adopts the wire's id for a row this pad holds under its own
  // key — R5), and only then is anything committed. Committing first would
  // flash a refusal: `foldedState` would throw on the dangling void and set a
  // `lastRejection` that would sit there until the fold next threw or healed.
  //
  // ONCE per dangling target (`healAttemptedRef`), never a loop: a void naming
  // a row the server does not hold stays refused, and later batches do not
  // re-read for it. A read that FAILS un-marks its targets, so the next tick
  // retries — courtside wifi is the normal case here, and giving up on one
  // dropped read would strand the pad until a reload. A failed read still
  // commits the batch: holding it back would stall every later row.
  //
  // Review round 1: "the next tick" includes an EMPTY one. The retry used to
  // ride on the next non-empty batch, and a quiet court may not produce one
  // for minutes — the pad sat on the undone score behind a refusal banner
  // the whole time. An empty tick now checks the ledger it already holds for
  // an un-attempted dangling void (a cheap in-memory scan) and retries the
  // read if it finds one: at most one read per tick, since a tick that
  // arrives while a read is out is dropped rather than queued behind it. On
  // realtime there are no empty ticks, so the retry there still waits for the
  // next signal.
  //
  // Non-empty batches that arrive while a heal read is in flight wait for it
  // (`healInFlightRef`), in order. Merged ahead of it they would commit the
  // same dangling void the heal is about to fix.
  //
  // A heal that adopts a target also takes down the refusal that target's
  // dangling void raised (a failed first read committed it, and the fold
  // threw) — see `clearHealedRefusal`, which takes it down in the same step
  // (the fold's own heal check, in `folded`, would do so one render later).
  const healAttemptedRef = useRef<Set<string>>(new Set());
  const healInFlightRef = useRef<Promise<void> | null>(null);
  /** A dangling void's refusal names its target in the engine's own words
   *  (`resolveVoids`: `core.void targets unknown or non-prior event "<id>"`).
   *  Only a refusal naming a target a heal just ADOPTED is cleared — any other
   *  (a server's rejection of the scorer's own tap, a void whose target the
   *  server does not hold either) stays up. Should the healed fold still
   *  throw, `foldedState` raises it again on the next render. */
  const clearHealedRefusal = useCallback((healedIds: readonly string[]) => {
    setLastRejection((prev) =>
      prev !== null && prev.lost === undefined && prev.code === "INVALID_EVENT" && healedIds.some((id) => prev.message.includes(`"${id}"`))
        ? null
        : prev,
    );
  }, []);
  // A tap whose answer was lost can come home on a live read while it is still queued. Its row is the server's now, so
  // its optimistic twin leaves the screen in the same step (shown twice otherwise, and counted into the next tap's
  // stamp). The QUEUE keeps the entry: only the resend's answer retires it. The row is this pad's own, so it is marked
  // as such, and a void already queued against the key moves onto the server's id, as an ack does.
  const retireLanded = useCallback(
    (batch: readonly LedgerSlotEvent[]) => {
      const remaining = new Map(pendingEnvelopesRef.current);
      // The server's row keeps this device's time, as an ack's does: the shared clock reads an own row's time as
      // device time (v3/clock.ts).
      const tappedAt = new Map<string, string>();
      for (const row of batch) {
        const key = row.idempotency_key;
        // The same two fields `ledgerSlotToEnvelope` needs: without them the row never joined the ledger.
        if (!key || row.id === undefined || row.recorded_at === undefined) continue;
        const twin = remaining.get(key);
        if (twin === undefined) continue;
        remaining.delete(key);
        tappedAt.set(row.id, twin.recordedAt);
        markOwn(row.id);
        rekey(key, row.id);
        for (const [other, env] of remaining) {
          if (env.type === "core.void" && env.voids === key) remaining.set(other, { ...env, voids: row.id });
        }
      }
      if (remaining.size === pendingEnvelopesRef.current.size) return;
      // A Correct is one write that makes two rows, and only the replacement's carries the key: its queued void is on
      // the ledger too when a row of this read voids the same event.
      const voided = new Set(batch.map((row) => row.voids_event_id));
      for (const [key, env] of remaining) {
        if (env.type === "core.void" && env.voids !== undefined && voided.has(env.voids)) remaining.delete(key);
      }
      commitLedgerEvents(
        ledgerEventsRef.current.map((e) => {
          const at = tappedAt.get(e.id);
          return at === undefined ? e : { ...e, recordedAt: at };
        }),
      );
      commitPendingEnvelopes(remaining);
    },
    [markOwn, rekey, commitLedgerEvents, commitPendingEnvelopes],
  );
  /**
   * A Correct goes to the end of the match, and another device's entry can have come behind the one it corrects. Whether the two then make another match
   * than they do with the correction in its place: a tennis game that goes behind the point after it takes that point away. False where only
   * the order of a list differs (a name for a goal or a card), and where the server refuses the correction behind that entry: it says why (its time is earlier).
   */
  const comesTooLateRef = useRef<(entry: PendingEvent) => boolean>(() => false);
  useEffect(() => {
    comesTooLateRef.current = ({ replaces, type, payload }) => {
      if (replaces === undefined) return false;
      const rows = ledgerEventsRef.current;
      const at = rows.findIndex(({ id }) => id === replaces || id === voidTargetServerIdRef.current.get(replaces));
      if (at === -1 || at === rows.length - 1) return false;
      const corrected = { ...rows[at]!, type, payload };
      const before = rows.slice(0, at);
      const after = rows.slice(at + 1);
      const last = { ...corrected, seq: ledgerTipSeq(rows) + 1 };
      try {
        const behind = foldClient(sportModule, cfg, lineups, [...before, ...after, last], { strictFromSeq: last.seq }); // throws what the server refuses
        return !deepEqual(withoutListOrder(foldClient(sportModule, cfg, lineups, [...before, corrected, ...after])), withoutListOrder(behind));
      } catch {
        return false;
      }
    };
  }, [sportModule, cfg, lineups]);
  // Another device's entry ends the hold of an entry with a time, which goes at once: their next one may carry a later
  // time than ours, and the server refuses a time that goes back. An answer being written is waited for, and goes too.
  // An entry without a time has nothing to lose, and is held as long as ever: but not a Correct that comes too late now, which is told at once.
  /** `arrived`: the new rows. `waiting`: this pad's own entries when they came, any of which may be among them. */
  const endHoldsFor = useCallback(
    async (arrived: readonly EventEnvelope[], waiting: readonly EventEnvelope[]) => {
      await Promise.all(enqueuesInFlight.current.values());
      const queued = await peekInOrder(store);
      const held = queued.findIndex((entry) => stillHeld(entry, Date.now()));
      if (held === -1 || (!hasTime(queued[held]!.payload) && !comesTooLateRef.current(queued[held]!))) return;
      // The one on hold and those behind it were never sent, so a row like one of them is another scorer's.
      const unsent = new Set(queued.slice(held).map((entry) => entry.idempotencyKey));
      const sent = waiting.filter((mine) => !unsent.has(mine.id));
      // By what it says: a row of the page's has no key to know it by.
      const ours = (row: EventEnvelope) => sent.some((mine) => mine.type === row.type && (row.type === "core.void" ? mine.voids === row.voids : deepEqual(mine.payload, row.payload)));
      if (arrived.every(ours)) return;
      await flushHeldBefore(store, Date.now());
      void runDrainRef.current();
    },
    [store],
  );
  /** A drain that the scorer did not ask for: another device's entry came, or the page is looked at again. Never when the server will not have an entry
   *  at the number it named (`conflictPasses`): each such pass spends one of CONFLICT_PASS_CEILING, and the one past it gives the score up. */
  const drainUnasked = useCallback(async () => {
    const queued = await peekInOrder(store).catch(() => null); // a queue that cannot be read has nothing a drain could send either
    if (queued === null || queued.some((entry) => (entry.conflictPasses ?? 0) > 0)) return;
    await runDrainRef.current("pad");
  }, [store]);
  /** Take new rows into the ledger with `commit`, and end a hold when one of them is not this pad's own. `merged`: the ledger with them in it.
   *  An entry that was outrun does not wait for its own pause then: the one it lost to is here. Only never directly after a try, because the other
   *  device's next entry comes as soon as that: each would be a try of its own, and refused. */
  const takeIn = useCallback(
    (merged: readonly EventEnvelope[], commit: () => void) => {
      const known = new Set(ledgerEventsRef.current.map((row) => row.seq));
      const arrived = merged.filter((row) => !known.has(row.seq));
      const waiting = [...pendingEnvelopesRef.current.values()]; // before `commit`, which retires those that have come home
      commit();
      if (arrived.length === 0) return;
      void endHoldsFor(arrived, waiting);
      const pause = retryDelayRef.current;
      if (pause?.outrun !== true) return;
      const early = pause.since + OUTRUN_RETRY_BASE_MS - performance.now();
      if (early <= 0) void drainUnasked(); // no timer of 0 ms: a tab in the background has its timers held back
      else if (retryTimerRef.current !== null) armRetry(early);
    },
    [endHoldsFor, drainUnasked, armRetry],
  );
  const onStreamEvents = useCallback(
    (events: LedgerSlotEvent[]) => {
      const apply = (batch: LedgerSlotEvent[]): void => {
        const inFlight = healInFlightRef.current;
        if (inFlight !== null) {
          if (batch.length > 0) void inFlight.then(() => apply(batch));
          return;
        }
        const merged = batch.length === 0 ? ledgerEventsRef.current : mergeLedgerEvents(fixtureId, ledgerEventsRef.current, batch);
        const dangling = danglingVoidTargets(merged).filter((id) => !healAttemptedRef.current.has(id));
        if (dangling.length === 0) {
          // An empty tick with nothing to heal is still a no-op, and so is a read of rows that are all here: told of as a change, it would have
          // the page around the pad read the whole ledger again.
          if (merged.every((row, i) => row === ledgerEventsRef.current[i])) return retireLanded(batch);
          takeIn(merged, () => {
            commitLedgerEvents(merged);
            retireLanded(batch);
          });
          void reconcileAfterAck(merged);
          return;
        }
        for (const id of dangling) healAttemptedRef.current.add(id);
        healInFlightRef.current = (async () => {
          let targets: LedgerSlotEvent[] = [];
          try {
            const wanted = new Set(dangling);
            const rows = await transport.listEventsSince(fixtureId, 0);
            targets = rows.filter((row) => row.id !== undefined && wanted.has(row.id));
          } catch {
            for (const id of dangling) healAttemptedRef.current.delete(id);
          }
          // A failed retry off an empty tick has nothing to commit.
          if (batch.length === 0 && targets.length === 0) return;
          // Over the CURRENT ledger, not `merged`: an ack may have landed
          // while the read was out.
          const healed = mergeLedgerEvents(
            fixtureId,
            mergeLedgerEvents(fixtureId, ledgerEventsRef.current, batch),
            targets,
          );
          takeIn(healed, () => {
            commitLedgerEvents(healed);
            retireLanded(batch);
          });
          if (targets.length > 0) clearHealedRefusal(targets.map((row) => row.id as string));
          void reconcileAfterAck(healed);
        })().finally(() => {
          healInFlightRef.current = null;
        });
      };
      apply(events);
    },
    [fixtureId, transport, commitLedgerEvents, retireLanded, reconcileAfterAck, clearHealedRefusal, takeIn],
  );
  const unbroken = unbrokenTo(ledgerEvents);
  const holed = unbroken < ledgerTipSeq(ledgerEvents);
  const drainNow = useCallback(() => share.running, [share]);
  const { mode: streamMode } = useFixtureStream({
    fixtureId,
    auth: params.auth ?? SESSION_AUTH,
    // Where both `expected_seq` sites below take the tip: see `unbrokenTo`.
    sinceSeq: unbroken,
    listEventsSince: transport.listEventsSince,
    onEvents: onStreamEvents,
    writeInFlight: drainNow,
    onLineupSaved: params.onLineupSaved,
    fetchFn: params.streamFetchFn,
    connector: params.streamConnector,
    pollMs: params.streamPollMs,
  });
  const streamModeRef = useRef(streamMode);
  useEffect(() => {
    streamModeRef.current = streamMode;
  }, [streamMode]);

  // A hole is closed as soon as it is there: an ack landed past rows this pad has not read (written between its two tries, or in a retry's pause). One
  // read for each, and no more once the server has answered, whatever it has. One that failed is made again when the scorer or the network comes back,
  // and at the pace of a pad that polls: that one's own ticks ask from the same place, but with a channel there are none (2026-12-28).
  const holePollMs = params.streamPollMs ?? POLL_MS;
  useEffect(() => {
    if (!holed) return;
    let failed = false;
    const read = (): void => {
      failed = false;
      void transport
        .listEventsSince(fixtureId, unbroken)
        .then(onStreamEvents, () => {
          failed = true;
        })
        .catch(() => undefined);
    };
    read();
    if (typeof window === "undefined") return;
    const again = (): void => {
      if (failed) read();
    };
    const onVisible = (): void => {
      if (document.visibilityState === "visible") again();
    };
    const tick = setInterval(() => {
      if (streamModeRef.current !== "polling") again();
    }, holePollMs);
    window.addEventListener("focus", again);
    window.addEventListener("online", again);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(tick);
      window.removeEventListener("focus", again);
      window.removeEventListener("online", again);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
    };
  }, [holed, unbroken, transport, fixtureId, onStreamEvents, holePollMs]);

  // S12/#421 pass E — adopt a CHANGED `initialEvents` prop after mount (file
  // header, PASS E UPDATE, has the full trace: the FOURTH defect). The
  // `useState` initializer above only ever reads `params.initialEvents`
  // once, at mount; this effect is what a fixture flipping scheduled -> live
  // UNDER an already-mounted pad actually needs. Reuses
  // `mergeEnvelopesIntoLedger` — the SAME primitive `onStreamEvents` above
  // uses — rather than a second, differently-shaped merge: `initialEvents`
  // is already `EventEnvelope[]` (a server bootstrap fetch), so no widening
  // step is needed here, unlike the poll path's raw `LedgerSlotEvent[]`.
  //
  // Guarded on the merge actually adding something new: a parent server
  // component re-rendering for an unrelated reason routinely hands down a
  // content-identical but reference-NEW `initialEvents` array (server
  // components do not memoise their return value), and this effect's own
  // dependency is that reference — committing a same-length array and
  // kicking off a reconciliation read on every such render would be pure
  // waste. `pendingEnvelopes` (the offline queue) is never touched, by
  // construction of `mergeEnvelopesIntoLedger` itself — a still-queued local
  // write survives an `initialEvents` change underneath it.
  //
  // Deliberately makes `ledgerEvents` itself the authoritative fix, not
  // `serverOverride`: a bare `setServerOverride` call here would repair the
  // DISPLAY while leaving the fold BASE exactly as broken as pass C found it
  // — the mirror of this very defect. `reconcileAfterAck` is still called
  // afterwards, same as `onStreamEvents` above, to catch any GENUINE
  // divergence from the server's own fold beyond what merely adopting the
  // new events already fixes.
  useEffect(() => {
    const incoming = params.initialEvents;
    if (incoming === undefined || incoming.length === 0) return;
    const merged = mergeEnvelopesIntoLedger(ledgerEventsRef.current, incoming);
    if (merged.length === ledgerEventsRef.current.length) return; // nothing new
    takeIn(merged, () => commitLedgerEvents(merged));
    void reconcileAfterAck(merged);
  }, [params.initialEvents, commitLedgerEvents, reconcileAfterAck, takeIn]);

  // Review I-2/I-A/I-B — giving back the slots of entries that leave the queue
  // WITHOUT landing (a refusal, an undo dead-lettered because its target never
  // landed, a take-back inside the hold window). Every never-sent entry behind
  // them was stamped to claim a slot one past each of them, so it is re-aimed
  // durably and its row moves with it, keeping the rows what `pendingToEnvelope`
  // would build from the durable record (as a reload's seed would).
  //
  // In two halves, either side of the awaits. `releaseRows` is SYNCHRONOUS, and
  // the caller runs it the moment it knows everything that is dropped: the
  // dropped rows leave the screen and the re-aim's order is fixed in the same
  // step. `submit`/`submitHeld` stamp by the row count, so every row on screen at
  // that moment was stamped counting the dropped ones and is in the order — even
  // a tap whose own queue write has not landed yet, which `reaimBehind` waits for
  // before it reads the queue (review C1) — and every tap made after it is
  // stamped without them and is in no order, so nothing moves it twice. `queued`
  // is the queue as last read, in queue order (another tab's entries included); a
  // row not in it was tapped since, and follows in tap order.
  const releaseRows = useCallback(
    (queued: readonly PendingEvent[], dropped: ReadonlySet<string>): string[] => {
      const order = queued.map((e) => e.idempotencyKey);
      const listed = new Set(order);
      for (const key of pendingEnvelopesRef.current.keys()) if (!listed.has(key)) order.push(key);
      const rows = new Map(pendingEnvelopesRef.current);
      for (const key of dropped) rows.delete(key);
      commitPendingEnvelopes(rows);
      return order;
    },
    [commitPendingEnvelopes],
  );
  // The awaited half: re-aim, then move rows on the rows as they are NOW. A copy
  // taken before the awaits would wipe the row of a tap made during them.
  // `dropped` is deleted again here for an entry bound to the dropped one that
  // was only found after `releaseRows` ran.
  //
  // Review C1: first, the queue writes still in progress for taps in the order.
  // `restampBehindDropped` re-reads each entry before moving it and skips one it
  // cannot find, so a tap whose write had not landed by that read kept the
  // stamp past the dropped ones — a 409 against a slot the ledger never
  // reaches, on every retry. (A held tap's write used to wait behind the queue
  // writes already running, so the re-aim's read could be asked for before it.)
  //
  // `restamp` is the queue write that moves them: `restampBehindDropped`, or a
  // take-back's `takeBackHeld`, which answers null when the tap it would take
  // back is no longer held: nothing moved in the queue, so no row moves either
  // — resolves false, and the caller puts back the rows it took off. True
  // otherwise.
  const reaimBehind = useCallback(
    async (
      order: readonly string[],
      dropped: ReadonlySet<string>,
      restamp: (order: readonly string[], dropped: ReadonlySet<string>) => Promise<PendingEvent[] | null> = (o, d) =>
        restampBehindDropped(store, o, d),
    ): Promise<boolean> => {
      const writes: Promise<void>[] = [];
      for (const key of order) {
        const write = enqueuesInFlight.current.get(key);
        if (write !== undefined) writes.push(write);
      }
      if (writes.length > 0) await Promise.all(writes);
      const moved = await restamp(order, dropped);
      if (moved === null) return false;
      const rows = new Map(pendingEnvelopesRef.current);
      for (const key of dropped) rows.delete(key);
      for (const entry of moved) {
        const row = rows.get(entry.idempotencyKey);
        if (row !== undefined) rows.set(entry.idempotencyKey, { ...row, seq: entry.expectedSeq + 1 });
      }
      commitPendingEnvelopes(rows);
      return true;
    },
    [store, commitPendingEnvelopes],
  );

  // Review I-2/I-A + R55 follow-up m1 (#1336) — entries that leave WITHOUT landing: `left` (already out of the queue:
  // a refusal, or an own Correct target found never to have landed), `followers` (bound to them, dropped here), and
  // every Correct queued against any of them, settled durably (`settleCorrectionsOf`: its link removed, its bound void
  // deleted). All of their rows leave in the synchronous step that reads `snapshot`, and everything behind any of them
  // is re-aimed in ONE pass, so a tap behind an unsent void lands at the slot the void would have taken.
  // `recorded`: the refused entry was a change of a recorded one, which stands. What names the change is about that one now: in the queue
  // (`aimAtRecorded`), on the screen, and in the map that a change written too late for either is read by.
  const dropUnlanded = useCallback(
    async (snapshot: readonly PendingEvent[], left: readonly string[], followers: readonly string[], recorded?: string): Promise<void> => {
      const unlanded = new Set([...left, ...followers]);
      const { boundVoids } = recorded === undefined ? correctionsOf(snapshot, unlanded) : { boundVoids: [] };
      if (recorded !== undefined) {
        for (const key of unlanded) voidTargetServerIdRef.current.set(key, recorded);
        commitPendingEnvelopes(new Map([...pendingEnvelopesRef.current].map(([key, row]) => [key, unlanded.has(row.voids ?? "") ? { ...row, voids: recorded } : row])));
      }
      const gone = new Set([...unlanded, ...boundVoids]);
      const order = releaseRows(snapshot, gone);
      // Through the queue's own write (review rr5), so it waits its turn: a re-aim already reading a follower (it sits
      // behind a taken-back tap) would otherwise write it back after this delete, and it would drain alone after all.
      for (const followerId of followers) await dropFollower(store, followerId);
      await (recorded === undefined ? settleCorrectionsOf(store, unlanded, null) : aimAtRecorded(store, unlanded, recorded));
      if (followers.length > 0 || boundVoids.length > 0) await refreshDepth();
      await reaimBehind(order, gone);
    },
    [store, releaseRows, reaimBehind, refreshDepth, commitPendingEnvelopes],
  );

  const onRefusedRef = useRef(params.onRefused);
  useEffect(() => {
    onRefusedRef.current = params.onRefused;
  }, [params.onRefused]);
  /** Whether an entry is still to be sent, given what the server has (`PendingEvent.unlessRecorded`). */
  const neededGivenRef = useRef<(entry: PendingEvent, rows: readonly LedgerSlotEvent[]) => boolean>(() => true);
  const { addsTo } = params;
  useEffect(() => {
    neededGivenRef.current = (entry, rows) => {
      // Its own send can have arrived, and only the answer was lost.
      if (addsTo === undefined || entry.unlessRecorded === undefined || rows.some((row) => row.idempotency_key === entry.idempotencyKey)) return true;
      const keys = new Map(rows.map((row) => [row.id, row.idempotency_key]));
      const ledger = {
        events: mergeLedgerEvents(fixtureId, [], rows),
        is: (event: EventEnvelope, id: string) => event.id === id || keys.get(event.id) === id,
        phases: sportModule.playPhases?.(cfg as never) ?? [],
      };
      return !recordedSince(entry.unlessRecorded, entry, ledger, addsTo);
    };
  }, [addsTo, sportModule, cfg, fixtureId]);

  /** A refusal is said on this pad - or, once it has left, kept for the one in its place. */
  const sayRefused = useCallback(
    (rejection: RejectionInfo) => {
      setLastRejection((prev) => beside(prev, rejection));
      if (!share.pads.has(pad)) share.refused = beside(share.refused, rejection);
    },
    [share, pad],
  );

  // `by` the pad: a try that nobody asked for (the retry, a return to the page, the leave), and not a tap's.
  const runDrain = useCallback(async (by?: "pad") => {
    // Wait out an already-running drain — never two loops on the store at
    // once — and, if it stopped on an EMPTY read, make a pass of our own.
    // Waiting alone was not enough there: an entry queued while that last read
    // was in flight (IndexedDB answers after the tap's write was issued) is
    // behind its last look, so the caller returned with its entry still queued
    // and nothing left to send it. A drain that stopped at an entry that
    // cannot go yet (held, or the network) is not re-run: everything behind
    // that entry waits for it, as before.
    //
    // Pad gate review I-1: a pad that has left hands this to the one in its place; a pad that is taking over finishes that first.
    for (;;) {
      const successor = successorOf(share, pad);
      if (successor !== null) return successor();
      if (takingOver.current !== null) await takingOver.current;
      else if (share.running === null) break;
      else if (!(await share.running)) return;
    }
    const own = by === "pad" || !mountedRef.current; // a hold that ends after the pad has gone has nobody to be told either
    if (own && endedRef.current !== null) return;
    endedRef.current = null;
    const run = (async (): Promise<boolean> => {
      // True when this pass stopped on an entry that did not go FOR A REASON A RETRY CAN CURE (the network, a
      // throttle, an indeterminate 409, an unreadable void target, another device's entry in its place), as opposed to
      // one held for its release tick or one refused at the very number the server had named. That `conflict-again`
      // stall is deliberately NOT retried on a clock: every such pass spends one of the entry's CONFLICT_PASS_CEILING,
      // so a timer would dead-letter a score with nobody touching the pad. That pass is still the scorer's to spend (a
      // tap, a reconnect, a reload). The clock can spend one at most, because it stops there.
      let stalled = false;
      let throttledStall = false;
      // G4: the stall was the server's (5xx, or no answer in time), so it retries on a server's pace, not a dead network's.
      let serverStall = false;
      let outrunStall = false;
      const epoch = retryEpochRef.current;
      // Whoever began this pass, it is the retry that an entry another device outran was waiting for. Left to fire, that one would run after a pass
      // that ended in a `conflict-again`, and spend another.
      if (retryDelayRef.current?.outrun === true && retryTimerRef.current !== null) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      for (;;) {
        if (successorOf(share, pad) !== null) return false; // the pad in this one's place drains the rest (`takeOver`)
        const queued = await peekToSend(store);
        if (queued.length === 0) {
          if (retryTimerRef.current !== null) clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
          retryDelayRef.current = null;
          // G4 final review m5: nothing queued, so nothing is slow (the stalled tap may have left another way than this pad's own ack).
          setSlow(false);
          return true;
        }
        const next = queued[0]!;

        // ScoringPad v3 R1 chassis soft-commit (spec §2.3, task 4): a
        // still-held entry (queue.ts's enqueueHeld) must not be sent before
        // its own release tick, or an explicit releaseHeld/flushHeldBefore,
        // clears `heldUntil` — treated exactly like an empty queue for THIS
        // drain pass, never skipped past to a later entry (expectedSeq
        // assumes strict FIFO order, so sending something behind a still-
        // held entry out of turn is not safe in general). `heldUntil` is
        // `undefined` for every event enqueued via the plain `enqueue()`
        // path — today's exact behaviour — so this is a provable no-op for
        // every existing caller; no production skin calls enqueueHeld yet
        // this wave (R1 ruling: all 11 sports still score through the plain
        // path), so this guard is presently dormant too.
        // TODO(task 4 fix round 1, Minor 2 — R2+): this guard assumes AT
        // MOST ONE held entry (flushHeldBefore's own invariant) ever sits at
        // the front — if a future wave allows more than one concurrently
        // held entry, this front-only stop needs to become a scan past the
        // held PREFIX, not just index [0].
        if (stillHeld(next, Date.now())) break;

        // S12/#421 pass G — undo-before-reload (file header PASS G UPDATE,
        // _INDEX.md decision log). `next` itself is NEVER reassigned below —
        // `eventToSend` is the WIRE-BOUND copy, translated (if at all) to
        // whatever id `resolveVoidTargetId` proves the SERVER uses for the
        // target. S12/#421 pass I: the LOCAL fold envelope built further
        // down (the acked branch) needs a genuinely DIFFERENT answer —
        // whatever id THIS HOOK'S OWN ledgerEvents uses for the target right
        // now, which is the same as the wire id only sometimes — see
        // `pendingWithLocalVoidTarget`'s own doc for why they diverge after
        // a reload, and the file header's PASS I UPDATE for the full trace.
        let eventToSend = next;
        // R55 — a Correct's replacement goes out with its bound void as ONE request: the void entry right behind it
        // (`submitCorrection` queues the two in one step). It is never sent on its own while the replacement is queued.
        // Absent (a record from before R55, or a void the tab lost after its pair was answered), the replacement still
        // carries everything the request needs. `let`: a Correct whose original never reached the server sends neither
        // (below).
        let boundVoid =
          next.replaces !== undefined && queued[1]?.type === "core.void" && queued[1].dropWith === next.idempotencyKey
            ? queued[1]
            : undefined;
        // The event this entry takes back: a void's target, or the event a Correct replaces — resolved to the id the
        // SERVER holds it under, by the one rule (`resolveVoidTargetId`).
        const undoTargetId = next.type === "core.void" ? extractVoidEventId(next.payload) : (next.replaces ?? null);
        const undoTargetSeq = next.type === "core.void" ? next.voidTargetSeq : boundVoid?.voidTargetSeq;
        if (next.type === "core.void" || next.replaces !== undefined) {
          const targetId = undoTargetId;
          if (targetId !== null) {
            const resolution = await resolveVoidTargetId(
              transport,
              fixtureId,
              targetId,
              undoTargetSeq,
              ownEventIdsRef.current,
              ledgerEventsRef.current,
              voidTargetServerIdRef.current,
            );
            // S12/#421 pass J — see the file header's PASS J UPDATE and
            // resolveVoidTargetId's own doc for the full trace: a FRESH
            // network resolution (never a cache hit) just confirmed a real
            // row for real, so merge it into `ledgerEvents` NOW, through the
            // SAME `mergeEnvelopesIntoLedger` primitive every other ledger
            // writer already uses — rather than waiting on an independent
            // poll/initialEvents catch-up that might never land before this
            // void's own ack builds its local fold envelope, below.
            // `pendingWithLocalVoidTarget` is UNCHANGED by this: it still
            // reads ONLY `ledgerEvents` (pass I's own invariant), so this
            // merely lets it find what it is looking for in THIS same drain
            // pass instead of never at all. Default "existing wins"
            // precedence (mergeEnvelopesIntoLedger's own doc) is correct
            // here too: if `ledgerEvents` already somehow holds a richer
            // entry at this seq, that entry must not be clobbered by this
            // bare polled-style row.
            if (resolution.kind === "resolved" && resolution.envelope !== undefined) {
              const withTarget = mergeEnvelopesIntoLedger(ledgerEventsRef.current, [resolution.envelope]);
              if (withTarget.length !== ledgerEventsRef.current.length) commitLedgerEvents(withTarget);
            }
            if (resolution.kind === "unresolvable-permanent" && next.replaces !== undefined && next.dropWith !== undefined) {
              // An answer whose entry was refused. That refusal took what it found in the queue; this one was written too late for it.
              await dropUnlanded(queued, [next.replaces], [next.idempotencyKey, ...boundTo(queued, next.idempotencyKey)]);
              continue;
            }
            if (resolution.kind === "unresolvable-permanent" && next.replaces !== undefined) {
              // R55 review M2 — the event this Correct replaces never reached the server: it was this pad's own tap,
              // queued when the Correct was made, then refused (`resolveVoidTargetId` answers permanent only for an own
              // target that is in no ledger and was never acked). There is nothing to retire; the correction is the
              // scorer's latest word on that tap, recorded as a plain append, its bound void unsent. The refusal
              // normally settled this already, durably (`dropUnlanded`, below); this is the backstop for the one
              // Correct it could not see — written while the refusal's read of the queue was in flight — settled the
              // same way, by the same path.
              await dropUnlanded(queued, [next.replaces], []);
              boundVoid = undefined;
              const plain: PendingEvent = { ...next };
              delete plain.replaces;
              eventToSend = plain;
            } else if (resolution.kind === "unresolvable-permanent") {
              // Never silently dropped — the exact defect this pass fixes.
              // Surfaced exactly like any other permanent rejection, and
              // removed so it is not retried forever against a target that
              // will never exist. Its row leaves before the first await (I-A).
              const gone = new Set([next.idempotencyKey]);
              const order = releaseRows(queued, gone);
              await markDropped(store, next.idempotencyKey);
              await reaimBehind(order, gone);
              await refreshDepth();
              // No specific ENGINE_ERROR_KEY entry exists for a client-only
              // code like this — an empty message lets scoringErrorText
              // (scoring-vocab.ts) fall back to its own already-localized
              // `scorepad.rejection.fallback` copy rather than showing raw,
              // untranslated English.
              sayRefused({ code: "VOID_TARGET_UNKNOWN", message: "" });
              continue;
            }
            if (resolution.kind === "unresolvable-transient") {
              // A READ failure, not a write failure — handled the same as
              // any other network hiccup: stays queued, retried whole on the
              // next drain (the target's own row does not move in the
              // meantime, so nothing here can go stale).
              await recordAttempt(store, next.idempotencyKey, {
                attempts: next.attempts + 1,
                lastError: "could not resolve the undo target's server id",
              });
              await refreshDepth();
              setOffline(true);
              setSlow(false);
              stalled = true;
              break;
            }
            if ((resolution.kind === "resolved" || resolution.kind === "same") && resolution.eventId !== targetId) {
              eventToSend =
                next.type === "core.void" ? { ...next, payload: { event_id: resolution.eventId } } : { ...next, replaces: resolution.eventId };
            }
          }
        }

        let found: LedgerSlotEvent[] = [];
        const wire = leaveSends.through(transport);
        const outcome = await sendOne(
          {
            ...wire,
            // That the link or the session has ended is no answer about the entry, which is kept as without one, and with it those behind it.
            appendEvent: async (id, body) => {
              const answer = await wire.appendEvent(id, body);
              endedRef.current = answer.kind === "rejected" && ACCESS_ENDED_CODES.has(answer.code) ? answer.code : null;
              return endedRef.current === null ? answer : { kind: "network-error", message: "access ended" };
            },
            // What took this entry's number is on the pad from here on, and not only a reason to send it again.
            listEventsSince: async (id, since) => {
              const rows = await wire.listEventsSince(id, since);
              onStreamEvents(rows);
              return rows;
            },
          },
          store,
          fixtureId,
          eventToSend,
          identity,
          ackedSeqsRef.current,
          boundVoid?.idempotencyKey,
          async (entry) => {
            if (entry.replaces !== undefined) return !comesTooLateRef.current(entry);
            try {
              found = await transport.listEventsSince(fixtureId, 0);
            } catch (err) {
              // Not a lost connection when the server will not have this phone: the entry goes, and is refused where the scorer sees it.
              return isRefusedRead(err) ? true : null;
            }
            return neededGivenRef.current(entry, found);
          },
        );
        await refreshDepth();

        if (outcome.kind !== "stayed-queued") retryDelayRef.current = null; // an entry went through: the next stall starts from the base
        if (outcome.kind === "acked" || outcome.kind === "already-applied") {
          setOffline(false);
          setThrottled(false);
          setSlow(false);
          // device-void-mine, review round 1 — the event leaves
          // `pendingEnvelopes` AFTER it lands in `ledgerEvents` (below), no
          // longer before. Removed first, a void queued behind it folds for a
          // moment against a ledger with no target at all; the engine throws,
          // and the refusal that sets outlives the moment. React batches the
          // two commits into one render, but the fold must not depend on it.
          // review finding 4: "acked" may have followed a mid-flight 409
          // renegotiation (sendOne resent with a NEW expected_seq) — the
          // server's own AppendSuccess.seq is the only value guaranteed
          // correct either way. "already-applied" never renegotiates within
          // its own call (resolveConflict decides that BEFORE any resend),
          // so pendingToEnvelope's own expectedSeq+1 default is already
          // right there and needs no override.
          const confirmedSeq = outcome.kind === "acked" ? outcome.result.seq : undefined;
          // device-void-mine, Fix A — the row's REAL id, from the same ack. A
          // void written elsewhere (the device chrome's "Void my last entry",
          // the console) names the server's id and nothing else, and this
          // pad's stream never re-reads a row it already holds (its cursor is
          // past it, and `listEvents` is strict), so the ack is the one
          // moment this pad can learn it. See `pendingToEnvelope`.
          const confirmedId = outcome.kind === "acked" ? outcome.result.event_id : undefined;
          // S12/#421 pass I — `next` itself still never reassigned (pass G's
          // own invariant, unchanged); pendingWithLocalVoidTarget hands
          // pendingToEnvelope a COPY with only `payload` possibly rewritten,
          // exactly like `eventToSend` above does for the wire, but answering
          // the LOCAL question instead (see that helper's own doc, and the
          // file header's PASS I UPDATE, for why the two can differ).
          const acked = pendingToEnvelope(
            fixtureId,
            identity,
            pendingWithLocalVoidTarget(next, ledgerEventsRef.current, voidTargetServerIdRef.current),
            confirmedSeq,
            confirmedId,
          );
          ackedSeqsRef.current.add(acked.seq); // review I-1: this seq is now another event's, for every entry still queued
          // S12/#421 pass F — was a raw spread
          // (`[...ledgerEventsRef.current, acked]`), never routed through
          // mergeEnvelopesIntoLedger like the other writers into
          // ledgerEvents (the poll path, the initialEvents effect, and — since
          // W3 task 1 fix round 1 — the mount seed too).
          // ledgerEventsRef.current can ALREADY hold an entry
          // at acked.seq if a poll tick (onStreamEvents) or an initialEvents
          // re-seed observed the server's committed row for this SAME event
          // before this append's own HTTP response made it back -
          // `writeInFlight: drainNow` only blocks a NEW poll from starting, not
          // an initialEvents prop change (no such guard on that effect) or a
          // poll already in flight when the drain began. The raw spread
          // never checked for that, so both entries survived - permanent for
          // the life of the mount, double-counting this event in every fold
          // after it.
          //
          // Seq is server-assigned and unique per fixture (the entire point
          // of expected_seq optimistic concurrency - append-event.ts), so a
          // collision here is PROVABLY the same event, never a different
          // foreign one: safe to let one side win outright.
          //
          // incomingWins: true - the OPPOSITE of the other two callers'
          // default, deliberately. Confirmed against
          // server/engine-db/append-event.ts: the persisted row's id is
          // `input.id ?? randomUUID()`, and scoring.ts never passes
          // input.id - so a poll/initialEvents widening of this same event
          // always carries a FRESH server-random id, never this pending
          // event's idempotencyKey. If the existing ledger entry won here
          // instead, the surviving copy's id would no longer match what
          // markOwn recorded in ownEventIds for this event - silently
          // breaking "is this mine" attribution for exactly the race this
          // fix closes. Worse for a core.void: ledgerSlotToEnvelope never
          // carries voids (LedgerSlotEvent has no such field, types.ts), so
          // a foreign-sourced copy of THIS device's own void would fold as a
          // no-op and silently fail to reverse the event it targeted.
          // `acked` (built fresh, this call, from this hook's own identity)
          // is always the richer, correctly-attributed copy, so it must win
          // outright, not merely survive alongside the other one.
          //
          // R5 — `incomingWins` is now `false` for ALREADY-APPLIED, and the
          // reasoning above survives intact for a genuine ack only. An
          // already-applied outcome means `sendOne`'s own 409 inspection
          // just PROVED the server's row for this event exists (that is the
          // only way `resolveConflict` returns it), so the ledger's copy —
          // if a poll or an `initialEvents` re-seed has already merged it —
          // is the SERVER's, under the real row id, and this locally-rebuilt
          // copy adds nothing but a client-fabricated id. Letting the local
          // copy win there is what broke the volleyball walkthrough: a tap
          // whose POST the page reload aborted MID-FLIGHT (committed
          // server-side, never acked to the client) resumed from the durable
          // queue after the reload, resolved as already-applied, and
          // overwrote the server row's id — so the console's void, naming
          // that real id, targeted nothing and every fold from there on
          // threw INVALID_EVENT. The second leg of the argument above is
          // also gone as of R5: a wire-sourced copy of a core.void now DOES
          // carry `voids` (transport.ts / `ledgerSlotToEnvelope`), so it can
          // no longer fold as a silent no-op. The FIRST leg — `ownEventIds`
          // attribution — is preserved explicitly below instead of by
          // forcing the local copy to win.
          // R55 — a Correct's one answer names the void its transaction wrote (`void_event`): that row joins the ledger
          // in the same commit as the replacement, at the server's seq under the server's id, and its queue entry is
          // already gone (`sendOne`). No `void_event` — a server that ignored the link — and the void stays queued, to
          // go on its own next.
          const voidEvent = outcome.kind === "acked" && boundVoid !== undefined ? outcome.result.void_event : undefined;
          const ackedVoid =
            voidEvent === undefined || boundVoid === undefined
              ? null
              : pendingToEnvelope(
                  fixtureId,
                  identity,
                  pendingWithLocalVoidTarget(boundVoid, ledgerEventsRef.current, voidTargetServerIdRef.current),
                  voidEvent.seq,
                  voidEvent.event_id,
                );
          const withAck = mergeEnvelopesIntoLedger(ledgerEventsRef.current, ackedVoid === null ? [acked] : [ackedVoid, acked], {
            incomingWins: outcome.kind === "acked",
            incomingIsLocal: true,
          });
          // Whichever copy survived at this seq is the one every later
          // reader sees, so "is this mine" must follow it. Cheap and
          // idempotent — `markOwn` is a set insert.
          const survivor = withAck.find((e) => e.seq === acked.seq);
          if (survivor !== undefined) markOwn(survivor.id);
          if (ackedVoid !== null) {
            const voidSurvivor = withAck.find((e) => e.seq === ackedVoid.seq);
            if (voidSurvivor !== undefined) markOwn(voidSurvivor.id);
          }
          commitLedgerEvents(withAck);
          if (survivor !== undefined) share.landed.push({ key: next.idempotencyKey, row: survivor });
          if (ackedVoid !== null && boundVoid !== undefined) share.landed.push({ key: boundVoid.idempotencyKey, row: ackedVoid });
          // device-void-mine, review round 1 — when the ledger now holds this
          // event under an id other than the key it was queued under (Fix A's
          // `event_id`, or R5's already-applied adopting the server's copy),
          // a void queued BEFORE this ack still names the key. Record the pair
          // where `resolveVoidTargetId` (the wire) and
          // `pendingWithLocalVoidTarget` (the local fold) both look, and move
          // any such void's optimistic envelope onto the new id in the SAME
          // commit that retires this event from `pendingEnvelopes` — so no
          // fold ever sees the re-keyed target beside a void still naming the
          // key.
          const rekeyedTo = survivor !== undefined && survivor.id !== next.idempotencyKey ? survivor.id : null;
          if (rekeyedTo !== null) rekey(next.idempotencyKey, rekeyedTo);
          const remaining = new Map(pendingEnvelopesRef.current);
          remaining.delete(next.idempotencyKey);
          if (ackedVoid !== null && boundVoid !== undefined) remaining.delete(boundVoid.idempotencyKey);
          if (rekeyedTo !== null) {
            for (const [key, env] of remaining) {
              if (env.type === "core.void" && env.voids === next.idempotencyKey) remaining.set(key, { ...env, voids: rekeyedTo });
            }
          }
          commitPendingEnvelopes(remaining);
          // R55 follow-up m1 (#1336) — a Correct made while this event was still queued names it by its key: record,
          // durably, the seq it landed at, so the Correct finds the server's row after a reload too (`settleCorrectionsOf`).
          await settleCorrectionsOf(store, new Set([next.idempotencyKey]), acked.seq);
          void reconcileAfterAck(withAck);
          // W2c Task 15: an answer naming a newer rules version (a replayed answer to a tap recorded before a
          // correction, or a write that raced one): the format moved under this pad — reload it before the next tap.
          const ackVersion = outcome.kind === "acked" ? outcome.result.rules_version : undefined;
          const known = knownRulesVersionRef.current;
          if (ackVersion !== undefined && known !== undefined && ackVersion > known) void reloadRules(ackVersion);
        } else if (outcome.kind === "rejected") {
          // W2e T30 — an entry bound to this one (`dropWith`) exists only to FOLLOW it: the ending behind a
          // disqualifying sanction, the void behind an amendment's re-append. A permanently refused parent never
          // happened, so its followers go with it, from the queue AND the optimistic mirror. Left behind they drain
          // ALONE: a forfeit then ends (or is refused for) a match whose sanction was never recorded, and a void
          // deletes a scored event whose replacement was refused. Read from the SAME `boundTo` rule `dropHeld` uses.
          // Review I-A: they and the refused entry leave the screen in the step that reads them (`releaseRows`), so a
          // tap made from there on is stamped without them. Read fresh rather than from `queued`: a follower can be
          // queued while its parent is on the wire, and its row must leave in that same step too.
          setOffline(false);
          // Cleared on every resolved outcome, exactly like `offline` — a
          // chip that latches "Catching up" forever lies the other way.
          setThrottled(false);
          setSlow(false);
          const meanwhile = outcome.code === RECORDED_MEANWHILE;
          // Told from the drain, not from `lastRejection`: the pad's own fold of the same entry can put its error there first (pad gate review I-2).
          if (!meanwhile) onRefusedRef.current?.({ code: outcome.code, event: next });
          // An answer to it can still be being written, and would stay on the screen until its own hold ends.
          await Promise.all(enqueuesInFlight.current.values());
          const queuedAfter = await store.list();
          // By what was sent: a change whose own entry was refused goes as that entry (`settleCorrectionsOf`). Any other leaves its entry recorded.
          const change = eventToSend.replaces !== undefined;
          const undone = takenBack(queuedAfter, next.idempotencyKey);
          // The Undo of a refused change takes its entry back, so it is still sent.
          const followers = (meanwhile || (undone && !change) ? allAbout : boundTo)(queuedAfter, next.idempotencyKey);
          const inItsPlace = queuedAfter.find((entry) => entry.replaces === next.idempotencyKey && !followers.includes(entry.idempotencyKey));
          const refusal: RejectionInfo = {
            code: outcome.code,
            message: outcome.message,
            ...(outcome.nextMatch ? { nextMatch: outcome.nextMatch } : {}),
            ...(outcome.reason ? { reason: outcome.reason } : {}),
            ...(outcome.setRule ? { setRule: outcome.setRule } : {}),
            lost: [{ type: next.type, payload: next.payload, ...(change ? { change: true as const } : {}) }],
            ...(queuedAfter.some((entry) => entry.idempotencyKey !== next.idempotencyKey && !followers.includes(entry.idempotencyKey)) ? { earlier: true as const } : {}),
          };
          const endsThePad = terminalRefusalOf(outcome) !== null;
          // Left out, and it says what the entry says already: a panel that was opened and not answered. Nothing is lost.
          const sameAgain =
            outcome.code === CORRECTED_TOO_LATE && ledgerEventsRef.current.some(({ id, payload }) => id === eventToSend.replaces && deepEqual(payload, next.payload));
          // Kept before anything is waited for: the scorer can drop the change at any moment from here on.
          if (inItsPlace !== undefined && !endsThePad && !sameAgain) unsaidRef.current.set(inItsPlace.idempotencyKey, refusal);
          // Review I-2: the refused entry and its followers never land, so the entries behind them move down into the
          // slots they freed — left where they were stamped they claim a seq the ledger never reaches. A Correct of the
          // refused entry is settled in the same step (R55 follow-up m1): recorded plain, its void unsent.
          // A refused Correct of a recorded entry takes nothing off it: a newer one waiting is a Correct of that entry.
          const dropped = dropUnlanded([next, ...queuedAfter], [next.idempotencyKey], followers, eventToSend.replaces);
          if (meanwhile) {
            // Its row left in the call above, and the one that is there in its place comes in the same step: the score never shows neither, nor both.
            onStreamEvents(found);
            await dropped;
            sayRefused({ code: RECORDED_MEANWHILE, message: "" });
            continue;
          }
          await dropped;
          // Nothing is lost when the scorer had taken it back. When he had changed it, the change goes in its place, and what comes of that is said. But a
          // refusal that ends what this pad may do is about more than the entry. Said after its row is gone, so the last word is the server's and not an
          // error of the fold that still held it.
          if ((!undone && inItsPlace === undefined && !sameAgain) || endsThePad) sayRefused(refusal);
          // W2c Task 15 (X-SR-7): the tap was made under rules the organiser has since corrected. Dropped above, never
          // resent; said out loud (`lastRejection`); and the pad moves to the corrected rules so the scorer retakes it
          // under them.
          if (outcome.code === "FIXTURE_RULES_CHANGED") void reloadRules(outcome.rulesVersion);
        } else {
          // stayed-queued: network failure, throttling, or an indeterminate
          // 409 — stop here, in order: nothing behind it may jump ahead.
          setOffline(outcome.reason === "network" && endedRef.current === null);
          setThrottled(outcome.reason === "throttled");
          setSlow(outcome.reason === "server");
          if (endedRef.current !== null) {
            commitPendingEnvelopes(new Map(pendingEnvelopesRef.current)); // told to the page around the pad, which reads, and says that it has ended
            // The organiser's page has no screen for that, so after a sign-out the pad says it. Not to the next pad: he has signed in by then.
            if (endedRef.current === "UNAUTHENTICATED" && mountedRef.current) sayRefused({ code: endedRef.current, message: "" });
            return true; // a tap that waited for this pass has one of its own
          }
          stalled = outcome.reason !== "conflict-again";
          throttledStall = outcome.reason === "throttled";
          serverStall = outcome.reason === "server";
          outrunStall = outcome.reason === "outrun";
          break;
        }
      }
      if (stalled) {
        // A throttled head cannot be sent before its own `retryNotBefore` (sendOne refuses without a request), so a
        // shorter backoff would be spent on a refusal that costs nothing and double for it. Wait for the later of the two.
        // This read is the only await between the loop and the guards below, so the guards see the pad as it is NOW.
        const headNotBefore = throttledStall ? (await peekInOrder(store))[0]?.retryNotBefore : undefined;
        if (mountedRef.current && retryEpochRef.current === epoch && (outrunStall || retryTimerRef.current === null)) {
          // An entry that was outrun does not wait for a retry armed while the network was gone, up to a minute from now: `armRetry` ends that one.
          const last = retryDelayRef.current?.outrun === outrunStall ? retryDelayRef.current.ms : null;
          const backoff = outrunStall ? nextOutrunRetryMs(last) : serverStall ? nextServerRetryMs(last) : nextOfflineRetryMs(last);
          retryDelayRef.current = { ms: backoff, outrun: outrunStall, since: performance.now() };
          const delay = outrunStall ? outrunDelayMs(backoff) : headNotBefore === undefined ? backoff : Math.max(backoff, headNotBefore - Date.now());
          armRetry(delay);
        }
      }
      return false;
    })().finally(() => {
      share.running = null;
    });
    share.running = run;
    await run;
  }, [store, share, pad, sayRefused, transport, fixtureId, identity, refreshDepth, commitLedgerEvents, commitPendingEnvelopes, reconcileAfterAck, markOwn, rekey, reloadRules, releaseRows, reaimBehind, dropUnlanded, onStreamEvents, leaveSends, armRetry]);

  // The timer above calls the CURRENT `runDrain`, and stops with the pad. Kept out of the mount effect below on purpose:
  // that one returns before its cleanup in a window-less environment, and this one has no such exit.
  useEffect(() => {
    runDrainRef.current = runDrain;
  }, [runDrain]);
  // Pad gate review I-1: this pad is on the page (`hand-over.ts`). Before the mount effect below, which drains.
  useEffect(() => {
    share.pads.set(pad, () => runDrainRef.current());
    return () => void share.pads.delete(pad);
  }, [share, pad]);

  /** What the pads before this one sent and the server took, into the ledger - the page may have been rendered before it. Only in an unbroken run from
   *  the tip: a row past a gap would be shown without those in front of it, so then the ledger is read instead. */
  const adoptLanded = useCallback(async () => {
    const take = () => {
      const tip = ledgerTipSeq(ledgerEventsRef.current);
      const ahead = share.landed.filter((l) => l.row.seq > tip).sort((a, b) => a.row.seq - b.row.seq);
      const run = ahead.filter((l, i) => l.row.seq === tip + 1 + i);
      for (const { key, row } of share.landed) {
        // As this pad's own ack would have (`runDrain`): a queued undo names the tap by its key, and a landed seq is no other entry's.
        markOwn(key);
        if (row.id !== key) rekey(key, row.id);
        ackedSeqsRef.current.add(row.seq);
      }
      // Re-review 8, N-1: these rows carry this device's time, and the shared clock reads that only in a row it knows as own. A row the page already
      // holds carries the server's, so it is not marked.
      for (const { row } of run) markOwn(row.id);
      if (run.length > 0) commitLedgerEvents(mergeEnvelopesIntoLedger(ledgerEventsRef.current, run.map((l) => l.row)));
      return ahead.length > run.length;
    };
    if (!take()) return;
    try {
      const rows = await transport.listEventsSince(fixtureId, unbrokenTo(ledgerEventsRef.current));
      commitLedgerEvents(mergeLedgerEvents(fixtureId, ledgerEventsRef.current, rows));
    } catch {
      // Best-effort, like every read here: the server's own state still corrects the board.
    }
  }, [share, transport, fixtureId, markOwn, rekey, commitLedgerEvents]);

  /** Show the queue as the pad before this one left it: its rows, in its order, and no others. */
  const takeOver = useCallback(
    async (before: Promise<boolean>) => {
      await before.catch(() => false);
      await adoptLanded();
      for (;;) {
        const rowsBefore = new Set(pendingEnvelopesRef.current.keys());
        const queued = await takeOverQueue(store, ledgerTipSeq(ledgerEventsRef.current));
        // A tap made during these reads was stamped by the rows they replace: read again, with it.
        if ([...pendingEnvelopesRef.current.keys()].some((key) => !rowsBefore.has(key))) continue;
        commitPendingEnvelopes(
          new Map(
            queued.map((p) => [
              p.idempotencyKey,
              pendingToEnvelope(fixtureId, identity, pendingWithLocalVoidTarget(p, ledgerEventsRef.current, voidTargetServerIdRef.current)),
            ]),
          ),
        );
        break;
      }
      await refreshDepth();
    },
    [store, fixtureId, identity, adoptLanded, commitPendingEnvelopes, refreshDepth],
  );

  // Keyed on the pad's queue + fixture: a new one is a different queue, so a timer (and a doubled delay) armed for the old
  // one must not drain it. Today a changed key means a remount anyway; this keeps that true without relying on it.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      retryEpochRef.current += 1;
      if (retryTimerRef.current !== null) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
      retryDelayRef.current = null;
    };
  }, [store, fixtureId]);

  // Resume a leftover queue from a previous session (tab death/reload) —
  // seeding `pendingEnvelopes` from whatever the durable store already held
  // BEFORE draining means the pad shows "N actions still pending" the
  // instant it mounts, not only once the drain gets around to each one, and
  // keeps `pendingEnvelopesRef.current.size` (submit()'s own expectedSeq
  // arithmetic) accurate from the very first render. Also opportunistically
  // retries when the browser THINKS connectivity returned — `navigator
  // .onLine` is a HINT ONLY here, never authoritative, see `offline`'s own
  // JSDoc above for why.
  //
  // Effect-only on purpose (IndexedDB/store reads are inherently
  // post-mount, and the SSR render must not try them) — one sequential
  // async IIFE: seed leftover pending events, THEN refresh the depth
  // reading (so it reflects them), THEN attempt the drain.
  useEffect(() => {
    let cancelled = false;
    // Task 4 fix round 1 (controller review finding 1): timers re-armed
    // below for a leftover HELD entry, so unmounting before one fires can
    // clear it rather than leave it referencing a stale closure.
    const rearmedHoldTimers: ReturnType<typeof setTimeout>[] = [];
    const before = share.running;
    const handedDown = before !== null || share.landed.length > 0;
    const seeded = (async () => {
      if (handedDown) await adoptLanded();
      const leftover = await peekInOrder(store);
      if (cancelled) return;
      if (leftover.length > 0) {
        const seeded = new Map(pendingEnvelopesRef.current);
        for (const p of leftover) {
          // S12/#421 pass I — retarget a RESUMED void's pre-send optimistic
          // entry too, not just runDrain's later ack: see
          // pendingWithLocalVoidTarget's own doc for why an untranslated
          // entry here throws transiently and leaves a stale lastRejection,
          // even though the drain below eventually resolves and acks it
          // correctly.
          seeded.set(p.idempotencyKey, pendingToEnvelope(fixtureId, identity, pendingWithLocalVoidTarget(p, ledgerEventsRef.current, voidTargetServerIdRef.current)));
          // S12/#421 — this device's own leftover queue (IndexedDB is
          // browser/device-local), so it was unquestionably submitted under
          // THIS `identity`, exactly like a fresh submit() below.
          markOwn(p.idempotencyKey);
          // Task 4 fix round 1 (controller review finding 1): a leftover
          // entry can carry `heldUntil` from a BEFORE-reload enqueueHeld —
          // its original release tick was a live JS closure (queue.ts's
          // ticksByStore registry, in-memory only by design) that died with
          // the tab. Without this, runDrain below correctly SKIPS it as
          // still-held (the guard a few lines up in this file), but nothing
          // would ever call runDrain again on its behalf — no interval/poll
          // exists anywhere in this hook, only this mount effect once, the
          // `online` listener, and submit(). Left alone, a scorer who taps,
          // reloads mid-window, and leaves the tab open+online would have
          // that event sit unsent indefinitely, not merely late. Re-arm a
          // FRESH tick for its REMAINING window (never a new full holdMs —
          // `heldUntil` is an absolute deadline, unaffected by the reload).
          // `releaseHeld` clears `heldUntil` (idempotent no-op if something
          // else — e.g. a fast concurrent flushHeldBefore from a new tap —
          // already resolved it first); the explicit `runDrain()` after it
          // is what actually sends, since releaseHeld itself has no live
          // `onDue` to call for a tick it never registered.
          if (p.heldUntil !== undefined) {
            const remaining = Math.max(0, p.heldUntil - Date.now());
            const timer = setTimeout(() => {
              if (cancelled) return;
              void releaseHeld(store, p.idempotencyKey).then(() => runDrain());
            }, remaining);
            rearmedHoldTimers.push(timer);
          }
        }
        setVoidOf(new Map(leftover.filter(isCorrectsVoid).map((e) => [e.dropWith, e.idempotencyKey])));
        commitPendingEnvelopes(seeded);
        // P0 (2026-12): a tap held when the page left was asked for from `pagehide` (below), and no page heard the answer. So the ledger
        // may hold it while the queue does too, and folded beside its row it counts twice until the resend is answered. A leftover
        // held tap has the ledger read once: `onStreamEvents` retires the twin whose key is on it (the queue keeps the entry).
        if (typeof window !== "undefined" && leftover.some((p) => p.heldUntil !== undefined)) {
          void transport
            .listEventsSince(fixtureId, 0)
            .then((rows) => (cancelled ? undefined : onStreamEvents(rows)))
            .catch(() => undefined); // offline: the resend's answer settles it, as for any lost answer
        }
      }
      await refreshDepth();
      if (before !== null && !cancelled) await takeOver(before);
      if (share.refused !== null && !cancelled) {
        setLastRejection(share.refused);
        share.refused = null;
      }
    })();
    // A first pad on its queue waits for nothing, as ever.
    if (handedDown) {
      takingOver.current = seeded
        .catch(() => undefined)
        .finally(() => {
          takingOver.current = null;
        });
    }
    void seeded.then(() => (cancelled ? undefined : runDrain("pad")));
    if (typeof window === "undefined") return;
    const onOnline = () => void runDrain("pad");
    window.addEventListener("online", onOnline);
    // G4 #269: coming back to the page - the window focused again, or the tab turning visible - is a DRAIN trigger like `online`: a queue
    // left stalled while the scorer was elsewhere goes out at once, not when its retry timer next fires. Only a drain: it is not a leave
    // (`visibilitychange` is deliberately not one, see `leave` below), so a hold is never closed by it - `runDrain` stops at a held entry.
    // G4 final review I1: and never one of an entry's counted passes (`drainUnasked`). A window `focus` fires on every alt-tab and every closed
    // native dialog, none of them an intent to score. That pass stays the scorer's (a tap, a reconnect, a reload), exactly as the retry timer's
    // rule says. A queue stalled on anything else (a dead network, a slow server, another device's entry in its place) is drained as ever.
    const onReturn = () => void drainUnasked();
    const onVisible = () => {
      if (document.visibilityState === "visible") onReturn();
    };
    window.addEventListener("focus", onReturn);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", onReturn);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
      for (const timer of rearmedHoldTimers) clearTimeout(timer);
    };
    // Deliberately mount-only: `runDrain`/`refreshDepth` read fresh state via
    // refs/the store itself, so re-subscribing on every identity change would
    // only add churn, not correctness.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Quick match C12 (plan 1 Task 9 fix round 1): a control that LEAVES this pad (the quick match's back link) asks it
  // first to release what it holds and drain, through this hook's own store and `runDrain` (pad-flush.ts). Registered
  // for the life of the mount; nothing calls it unless such a control is on the page, so every other pad is unchanged.
  useEffect(() => registerPadFlush((deadline) => drainForNavigation(store, () => runDrain("pad"), deadline), store), [store, runDrain]);

  // P0 (2026-12): a score "looked lost" when the scorer left the match page inside the soft-commit hold. A held tap is durable
  // (IndexedDB) but its release tick is a timer in this page's memory, so a leave left it unsent until the pad was opened again. Leaving
  // the page now commits what is held, by whichever road the scorer left:
  //   - in-app navigation unmounts the pad, and nothing else says so: release what is held, and drain that and all that waits (below);
  //   - closing the tab or reloading fires `pagehide` (and a tab the browser freezes fires `freeze`, whose timers then never run). A
  //     document being torn down never hears from IndexedDB again, so the drain sends nothing from it: what is held is asked for first,
  //     inside the event, as a `keepalive` request (leave-send.ts, transport.ts), and only then released and drained as above (`leave`),
  //     which is what a page that lives goes on to do;
  //   - `beforeunload` asks the scorer to confirm, but only while something is unsent (the next effect).
  // Merely switching tab or locking the phone fires none of these as a leave (`visibilitychange` is NOT used as a leave - the mount effect uses it only to DRAIN, which never closes a hold): the hold is the scorer's
  // window to pick a name or take the tap back, and a notification glance must not close it. If the page is later frozen or killed, `freeze`
  // / `pagehide` commit it, and failing that the next mount re-arms the remaining window (the mount effect above).
  const leave = useCallback((): void => {
    void drainForNavigation(store, () => runDrainRef.current("pad"), Date.now() + PAD_FLUSH_CAP_MS, () => successorOf(share, pad) !== null).catch(() => undefined);
  }, [store, share, pad]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const pageGoing = (): void => {
      leaveSends.send(transport, store, fixtureId);
      leave();
    };
    window.addEventListener("pagehide", pageGoing);
    if (typeof document !== "undefined") document.addEventListener("freeze", pageGoing);
    return () => {
      window.removeEventListener("pagehide", pageGoing);
      if (typeof document !== "undefined") document.removeEventListener("freeze", pageGoing);
    };
  }, [leave, leaveSends, transport, store, fixtureId]);
  // The pad has gone from the page. Judged a microtask later - after the commit's whole effect pass, not a timer, which an unmount leaves
  // none of - so a pad that replaced it in the same commit (a remount, the players-changed gate's key: `hand-over.ts`) is found on the
  // page and takes the queue as it always has. With none there, anything still held is released and sent now rather than at the end of a
  // hold nobody can act on.
  // What waits without a hold (its number was taken, or the network was gone) has no timer any more either, and goes now too (2026-12-28). But the pad
  // also leaves when its link has ended, and a write with that is only refused: so the server is asked first whether it still answers this pad.
  // And not an entry that it refuses at its own number: each try counts against that one, and they are the scorer's (`drainUnasked`).
  useEffect(() => {
    // Like the mount effect above: a browser concern. Without a window (the server render, the node-only unit suites that model a RELOAD
    // by tearing the pad down) there is no page to leave, and a torn-down pad's held tap stays for the next mount to re-arm.
    if (typeof window === "undefined") return;
    return () => {
      queueMicrotask(() => {
        if (share.pads.size > 0) return;
        void (async () => {
          const queued = await store.list();
          if (!queued.some((entry) => stillHeld(entry, Date.now()))) {
            if (queued.length === 0 || queued.some((entry) => (entry.conflictPasses ?? 0) > 0)) return;
            await transport.listEventsSince(fixtureId, ledgerTipSeq(ledgerEventsRef.current));
          }
          if (share.pads.size === 0) leave(); // the scorer can be back by now
        })().catch(() => undefined);
      });
    };
  }, [store, share, leave, transport, fixtureId]);
  // Unsent taps (queued, held, or on the wire without an answer) are the one thing the browser's leave prompt is for. Listening only
  // while there are some keeps the page out of the prompt, and out of the way of the back/forward cache, when there are none.
  const unsent = pendingEnvelopes.size > 0;
  useEffect(() => {
    if (!unsent || typeof window === "undefined") return;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsent]);

  const submit = useCallback(
    async (type: string, payload: unknown, opts?: { dropWith?: string; unlessRecorded?: OfferedAfter }) => {
      // Synchronous section — no `await` until the enqueue below, so a
      // same-tick repeat already finds `lastAccepted` written and meets the
      // window guard. `expectedSeq` assumes every event ahead (confirmed +
      // already queued) lands exactly one slot
      // further on, per the append/replay protocol (pipeline.ts's
      // `sendOne`, driven by `runDrain`), and this reads refs rather
      // than awaiting the store. When an event ahead does NOT land where it
      // was stamped, the two directions are not alike: a stamp left too LOW
      // (the one ahead landed late, or a foreign write took the slot) 409s
      // against an occupied slot and renegotiates; a stamp left too HIGH (the
      // one ahead never landed) 409s against a slot the ledger never reaches
      // — no row to inspect. `resolveConflict` frees that one (the ledger ends
      // below the stamp: resent at the end), at the price of a refused request,
      // so never-sent entries are still re-aimed whenever one ahead of them
      // leaves without landing: `runDrain` for a refusal or a
      // dead-lettered undo (review I-2), `dropHeldSubmission` for a take-back
      // (review I-B).
      if (!admitAction(lastAccepted, type, pressedFields(type, payload), presses.read())) {
        // R7-42/R7-30 — still refused, but no longer SILENTLY: "the pad
        // silently records less than the scorer did" was the exact defect
        // this guard shipped as. Client-only code with a line of its own:
        // `isDoublePress` (refusal-copy.ts).
        setLastRejection(afterDoublePress);
        return; // identical action accepted too recently — likely one physical tap read twice
      }
      // W3 task 1 — the TIP plus what is already in flight, never the
      // count. See `ledgerTipSeq` above: over a sparse {1,2,4} the count
      // claims seq 3, a slot the server already filled, and earns a 409
      // this write did not need — which renegotiates into another gap.
      const nextExpectedSeq = ledgerTipSeq(ledgerEventsRef.current) + pendingEnvelopesRef.current.size;
      // S12/#421 pass H — captured HERE, not derived later at drain time,
      // so it is correct even if this exact void is still sitting in the
      // queue after a reload wipes ownEventIds. See voidTargetSeqAtSubmit's
      // own doc for why this read is safe to trust unconditionally.
      const voidTargetSeq = voidTargetSeqAtSubmit(type, payload, ownEventIdsRef.current, ledgerEventsRef.current);
      const pending: PendingEvent = {
        localId: newId(),
        idempotencyKey: newId(),
        type,
        payload,
        expectedSeq: nextExpectedSeq,
        createdAt: new Date().toISOString(),
        attempts: 0,
        ...(voidTargetSeq === undefined ? {} : { voidTargetSeq }),
        ...(opts?.dropWith === undefined ? {} : { dropWith: opts.dropWith }),
        ...(opts?.unlessRecorded === undefined ? {} : { unlessRecorded: opts.unlessRecorded }),
        // W2c Task 15 (X-SR-7): the version this tap is made under, captured NOW and never re-stamped.
        ...(rulesVersion === undefined ? {} : { rulesVersion }),
        ...(sides === undefined ? {} : { sides }),
      };
      // Review Q8 (S12/#421 pass J): deliberately NOT wrapped in
      // `pendingWithLocalVoidTarget`, unlike every OTHER place a
      // `PendingEvent` becomes a local fold envelope (runDrain's ack,
      // AND the mount-time leftover-queue resume effect's own seed step).
      // That is provably correct TODAY, not merely an oversight:
      // `voidTargetSeqAtSubmit` (just above) only ever sets
      // `pending.voidTargetSeq` by finding the target in `ledgerEvents` BY
      // THAT EXACT `targetId` in the first place, so IF `pending` is a
      // core.void with a `voidTargetSeq` here, `ledgerEvents` necessarily
      // already holds an entry at that seq under `targetId` verbatim —
      // `pendingWithLocalVoidTarget`'s own "already the same id" guard
      // would always fire, a guaranteed no-op. This is an ASSUMPTION tied
      // to `voidTargetSeqAtSubmit`'s CURRENT implementation, not an
      // inherent property of `submit()` itself — a future edit that
      // resolves `voidTargetSeq` from some OTHER source (e.g. an async
      // lookup, or a value threaded in from a caller) could quietly
      // invalidate it, and nothing here would fail loudly: this optimistic
      // pending build would just start showing a momentarily-untranslated
      // void locally, the same transient throw pendingWithLocalVoidTarget's
      // own doc already describes for the resume-effect seed step. If you
      // are changing how `voidTargetSeq` gets attached to a fresh
      // `PendingEvent`, re-verify this no-op still holds before trusting
      // it — do not just assume "everywhere else wraps it, so here should
      // too" without re-checking WHY here doesn't.
      const withPending = new Map(pendingEnvelopesRef.current);
      withPending.set(pending.idempotencyKey, pendingToEnvelope(fixtureId, identity, pending));
      commitPendingEnvelopes(withPending); // optimistic fold shows immediately
      markOwn(pending.idempotencyKey); // S12/#421 — this call submitted it, under THIS identity
      setLastRejection(afterNextTap);
      // Everything below is async. A second submit arriving meanwhile is
      // judged by the window alone and joins the drain already running
      // (`runDrain`'s piggyback; the store is FIFO and `expectedSeq` above
      // already counts this event as pending) — the path two DIFFERENT
      // back-to-back actions have always taken. Tracked from this same
      // synchronous step as the row (review C1: `reaimBehind` waits on it) —
      // defensively: `enqueue` issues its put in this same tick (IndexedDB then
      // answers a read asked for later after it), as `submitHeld`'s does below.
      await trackEnqueue(enqueuesInFlight.current, pending.idempotencyKey, enqueue(store, pending));
      await refreshDepth();
      await runDrain();
    },
    [store, fixtureId, identity, commitPendingEnvelopes, markOwn, refreshDepth, runDrain, rulesVersion, sides, presses],
  );

  // R2 (spec §2.3) — see UsePadPipelineResult.submitHeld's own doc. Mirrors
  // `submit` above almost line for line (same guard refs, same
  // expectedSeq/voidTargetSeq/pendingToEnvelope/markOwn calls) rather than
  // refactoring `submit` itself to share a helper: `submit` is this hook's
  // most heavily reviewed/tested path (26 describe blocks in this file's own
  // test suite), and this function's whole job is to be provably
  // BYTE-IDENTICAL up to the one seam that actually changes (enqueueHeld
  // instead of enqueue, no trailing runDrain) — a shared-helper refactor
  // would touch code the rest of this file depends on staying exactly as it
  // is.
  const submitHeld = useCallback(
    async (
      type: string,
      payload: unknown,
      holdMs: number,
      onDue: () => void,
      unlessRecorded?: OfferedAfter,
    ): Promise<{ heldId: string; heldUntil: number } | null> => {
      if (!admitAction(lastAccepted, type, pressedFields(type, payload), presses.read())) {
        // R7-42/R7-30 — the SAME visible-refusal fix as submit() above.
        // `submitHeld` is the copy every real v3 tap actually calls
        // (createSkinDispatch's `heldSubmit`, pad-host.tsx), so a fix that
        // only touched submit() would fix nothing a scorer ever hits. A
        // same-TICK repeat (two handlers bound to one physical press, a
        // `dblclick`-shaped pair, a re-render that re-invokes the dispatch)
        // is refused HERE too, and just as visibly (R7-46): `lastAccepted`
        // is written by `admitAction` before the first `await`, so the repeat
        // is inside the window by construction.
        setLastRejection(afterDoublePress);
        return null; // identical action accepted too recently — same guard submit() uses
      }
      // W3 task 1 — the SECOND `expected_seq` copy of this cursor, and the
      // one that matters most: `submitHeld` is what `createSkinDispatch`'s
      // `heldSubmit` routes every real v3 tap through (see the R7-42 note
      // on the guard just above, which records the same trap once already),
      // so a fix that reached only `submit()` would fix nothing a scorer
      // ever hits. Same reasoning as there — see `ledgerTipSeq` above.
      const nextExpectedSeq = ledgerTipSeq(ledgerEventsRef.current) + pendingEnvelopesRef.current.size;
      const voidTargetSeq = voidTargetSeqAtSubmit(type, payload, ownEventIdsRef.current, ledgerEventsRef.current);
      const pending: PendingEvent = {
        localId: newId(),
        idempotencyKey: newId(),
        type,
        payload,
        expectedSeq: nextExpectedSeq,
        createdAt: new Date().toISOString(),
        attempts: 0,
        ...(voidTargetSeq === undefined ? {} : { voidTargetSeq }),
        ...(unlessRecorded === undefined ? {} : { unlessRecorded }),
        // W2c Task 15 (X-SR-7): as `submit` — the version this tap is made under, captured NOW.
        ...(rulesVersion === undefined ? {} : { rulesVersion }),
        ...(sides === undefined ? {} : { sides }),
      };
      const withPending = new Map(pendingEnvelopesRef.current);
      withPending.set(pending.idempotencyKey, pendingToEnvelope(fixtureId, identity, pending));
      commitPendingEnvelopes(withPending); // optimistic fold shows immediately, same as submit()
      markOwn(pending.idempotencyKey);
      setLastRejection(afterNextTap);
      const heldUntil = Date.now() + holdMs;
      // Everything below is async. Deliberately NO runDrain() call here —
      // see this function's own doc: transmission stays deferred until
      // `onDue` fires. `enqueueHeld` issues its put in this same tick, like
      // `enqueue` (review rr5: queued behind a running queue write, a plain tap
      // made just after this one was written ahead of it), and resolves once
      // the taps held before it are released too. Tracked from this same
      // synchronous step as the row (review C1: `reaimBehind` waits on it).
      await trackEnqueue(enqueuesInFlight.current, pending.idempotencyKey, enqueueHeld(store, pending, holdMs, onDue));
      await refreshDepth();
      return { heldId: pending.idempotencyKey, heldUntil };
    },
    [store, fixtureId, identity, commitPendingEnvelopes, markOwn, refreshDepth, rulesVersion, sides, presses],
  );

  const idNow = useCallback((id: string): string | null => {
    const rows = [...ledgerEventsRef.current, ...pendingEnvelopesRef.current.values()];
    return rows.findLast((row) => row.id === id || row.id === voidTargetServerIdRef.current.get(id))?.id ?? null;
  }, []);

  // R55/R56 — see UsePadPipelineResult.submitCorrection's own doc. `submitHeld`'s replacement and `submit`'s bound void,
  // built in ONE synchronous section: the double-submit guard (on the replacement, as `submitHeld`'s), both stamps, both
  // optimistic rows and both queue puts are issued before the first `await`, so no tap or drain can land between the two
  // halves of a Correct. The replacement takes the next slot and its void the one after: the pair takes exactly two, as
  // the server's write does (its void first, then the replacement — the acked rows carry the server's own seqs).
  const submitCorrection = useCallback(
    async (
      type: string,
      payload: unknown,
      original: string,
      holdMs: number,
      onDue: () => void,
      opts?: { answers?: boolean },
    ): Promise<{ heldId: string; heldUntil: number } | null> => {
      // The entry as this pad has it now: the server can have answered, and changed its id, since the caller looked. One that is gone (taken back,
      // refused) has nothing to correct, and its replacement would bring it back.
      const replaces = idNow(original);
      if (replaces === null) return null;
      if (!admitAction(lastAccepted, type, payload, presses.read())) {
        // `submitHeld`'s refusal, as visibly: a double tap on Correct makes one Correct.
        setLastRejection(afterDoublePress);
        return null;
      }
      const nextExpectedSeq = ledgerTipSeq(ledgerEventsRef.current) + pendingEnvelopesRef.current.size;
      const createdAt = new Date().toISOString();
      const replacement: PendingEvent = {
        localId: newId(),
        idempotencyKey: newId(),
        type,
        payload,
        expectedSeq: nextExpectedSeq,
        createdAt,
        attempts: 0,
        replaces,
        ...(opts?.answers === true ? { dropWith: replaces } : {}),
        ...(rulesVersion === undefined ? {} : { rulesVersion }),
        ...(sides === undefined ? {} : { sides }),
      };
      const voidPayload = { event_id: replaces };
      // Durable, so a Correct resumed after a reload (which empties `ownEventIds`) still finds its target's server id.
      const voidTargetSeq = voidTargetSeqAtSubmit("core.void", voidPayload, ownEventIdsRef.current, ledgerEventsRef.current);
      const boundVoid: PendingEvent = {
        localId: newId(),
        idempotencyKey: newId(),
        type: "core.void",
        payload: voidPayload,
        expectedSeq: nextExpectedSeq + 1,
        createdAt,
        attempts: 0,
        dropWith: replacement.idempotencyKey,
        ...(voidTargetSeq === undefined ? {} : { voidTargetSeq }),
        ...(rulesVersion === undefined ? {} : { rulesVersion }),
        ...(sides === undefined ? {} : { sides }),
      };
      const withPending = new Map(pendingEnvelopesRef.current);
      withPending.set(replacement.idempotencyKey, pendingToEnvelope(fixtureId, identity, replacement));
      withPending.set(boundVoid.idempotencyKey, pendingToEnvelope(fixtureId, identity, boundVoid));
      setVoidOf((prev) => new Map(prev).set(replacement.idempotencyKey, boundVoid.idempotencyKey));
      commitPendingEnvelopes(withPending); // the original retired and the replacement standing, from this frame
      markOwn(replacement.idempotencyKey);
      markOwn(boundVoid.idempotencyKey);
      setLastRejection(afterNextTap);
      const heldUntil = Date.now() + holdMs;
      // Both puts issued in this tick, the replacement first: the queue holds them in this order (`enqueueHeld`'s note).
      const held = trackEnqueue(enqueuesInFlight.current, replacement.idempotencyKey, enqueueHeld(store, replacement, holdMs, onDue));
      const bound = trackEnqueue(enqueuesInFlight.current, boundVoid.idempotencyKey, enqueue(store, boundVoid));
      await Promise.all([held, bound]);
      await refreshDepth();
      return { heldId: replacement.idempotencyKey, heldUntil };
    },
    [store, fixtureId, identity, commitPendingEnvelopes, markOwn, refreshDepth, rulesVersion, sides, presses, idNow],
  );

  const changeHeld = useCallback(
    async (
      heldId: string,
      fn: (payload: Record<string, unknown>) => Record<string, unknown>,
      holdMs: number | null,
    ): Promise<{ heldUntil: number } | null> => {
      const answered = (entry: PendingEvent): PendingEvent => ({ ...entry, payload: fn((entry.payload ?? {}) as Record<string, unknown>) });
      const written = await rewriteHeld(store, heldId, answered, holdMs);
      if (written?.heldUntil === undefined) return null;
      // Taken back or answered by the server while the queue wrote: its row is gone, and does not come back.
      const row = pendingEnvelopesRef.current.get(heldId);
      if (row !== undefined) {
        commitPendingEnvelopes(new Map(pendingEnvelopesRef.current).set(heldId, { ...row, ...toEnvelopeFields(written.type, written.payload) }));
      }
      return { heldUntil: written.heldUntil };
    },
    [store, commitPendingEnvelopes],
  );

  // See UsePadPipelineResult.claimPress. Its own last press, not `lastAccepted`: a Take back right after a tap is not that tap's double.
  const lastClaimed = useRef<AcceptedAction | null>(null);
  const claimPress = useCallback(
    (control: string, busy = false): boolean => {
      const press = presses.read();
      // A press of something else in between may have given this button something new to do: a tile's question to cancel, a goal to take back.
      // Not an answer. What it does next was brought up by the first press itself, and the one in between hit nothing: a ticked answer, or the
      // place where the next question was about to be. Forgetting the first there named a player on the third of three quick presses.
      const last = lastClaimed.current;
      if (control !== "answer" && last !== null && anotherBetween(last.press, press)) lastClaimed.current = null;
      if (!busy && admitAction(lastClaimed, control, null, press)) {
        setLastRejection(afterCountedPress);
        return true;
      }
      // A refused press is not something else: a third quick press is still judged by the first one's time.
      if (last !== null) lastClaimed.current = { ...last, press: { ...last.press, clicks: press.clicks } };
      setLastRejection(afterDoublePress);
      return false;
    },
    [presses],
  );

  // R2 (spec §2.3) — see UsePadPipelineResult.dropHeldSubmission's own doc.
  const dropHeldSubmission = useCallback(
    async (id: string): Promise<boolean> => {
      // R8/#675 — read the bound set BEFORE the drop, because `takeBackHeld`
      // cascade-deletes it from the queue and it is gone afterwards. Same
      // `boundTo` rule both layers use, never a second copy of it: clearing the
      // queue while leaving the optimistic mirror holding the void is not a
      // partial fix but its own defect — the pad then shows the corrected event
      // retired with nothing in its place, which is exactly what a browser run
      // caught here.
      const before = await store.list();
      const held = before.find((e) => e.idempotencyKey === id);
      // `takeBackHeld`'s own refusal, read before anything moves (`stillHeld`,
      // the one rule: a tap whose window ran out may be on the wire already).
      if (held === undefined || !stillHeld(held, Date.now())) return false;
      // Review I-B: every tap queued behind the held one was stamped for the
      // slots after it, which it now never takes — re-aimed exactly like a
      // refusal's followers, its row leaving at once (`releaseRows`). Re-aimed
      // BEFORE the held tap leaves the queue: while its hold lasts (`heldUntil`
      // still ahead) `runDrain` stops at it, so no send behind it can race the
      // re-aim. Deleted first, a drain started by a tap made meanwhile would
      // send the next entry at its old stamp, and a sent entry is never
      // re-aimed again.
      //
      // Review rr4: the read above only lets the take-back START. Whether the
      // tap is still held is decided again inside the one queue section that
      // re-aims and removes it (`takeBackHeld`): if its hold ended during these
      // awaits (its window ran out, a new held tap released it), or another
      // take-back of it (a double press) got there first, nothing moves in the
      // queue and this one answers false — the tap is sent after all, at its
      // own slot, with the taps behind it still stamped after it.
      //
      // Review rr5: its rows (and its bound ones') already left the screen
      // (`releaseRows`), so they come back: in their places, at the slots the
      // queue now holds them for — unless one left the queue meanwhile (answered:
      // its row is the ledger's now). Off the screen in between, as the
      // decision had to wait; never left off for a tap that is sent.
      const gone = new Set([id, ...boundTo(before, id)]);
      const takenOff = new Map(pendingEnvelopesRef.current);
      const order = releaseRows(before, gone);
      const dropped = await reaimBehind(order, gone, (o, g) => takeBackHeld(store, id, o, g));
      if (!dropped) {
        const queued = new Map((await store.list()).map((e) => [e.idempotencyKey, e]));
        const now = pendingEnvelopesRef.current;
        const rows = new Map<string, EventEnvelope>();
        for (const [key, row] of takenOff) {
          const current = now.get(key);
          const entry = queued.get(key);
          if (current !== undefined) rows.set(key, current);
          // What the queue will send, not the row as it was: an answer can have been written meanwhile (`changeHeld`).
          else if (gone.has(key) && entry !== undefined) {
            rows.set(key, { ...row, ...toEnvelopeFields(entry.type, entry.payload), seq: entry.expectedSeq + 1 });
          }
        }
        for (const [key, row] of now) if (!rows.has(key)) rows.set(key, row); // tapped since, in tap order
        commitPendingEnvelopes(rows);
      }
      const unsaid = unsaidRef.current.get(id);
      if (dropped && unsaid !== undefined) sayRefused(unsaid);
      await refreshDepth();
      // The take-back cancelled the held tap's own release tick, the one thing
      // that drains behind it: without this the taps behind it wait for the
      // scorer's next one.
      void runDrain();
      return dropped;
    },
    [store, refreshDepth, releaseRows, reaimBehind, runDrain, commitPendingEnvelopes, sayRefused],
  );

  // S12/#421 — every known entry, exposed for a persistent activity feed: the
  // list the fold above TRIES. Not always the one `foldedState` is of
  // (`foldedEvents`): an entry the fold refuses is in here all the same. A
  // SEPARATE memo from the fold's `events` local, so a `serverOverride` never
  // hides ledger events a caller's timeline still needs to display, even
  // while the FOLD is showing the server's override.
  //
  // A queued Correct reads here as it will once sent: its void first, then the replacement, which is the entry a scorer made. The queue
  // and the fold hold the two the other way round (`submitCorrection`), and the newest row was then the void: "Entry undone".
  const events = useMemo(() => [...ledgerEvents, ...asSent(pendingEnvelopes, voidOf)], [ledgerEvents, pendingEnvelopes, voidOf]);

  return {
    state: foldedState,
    facts: folded,
    summary,
    queueDepth,
    offline,
    throttled,
    slow,
    lastRejection,
    cfg,
    rulesChanged,
    dismissRulesChanged,
    dismissRejection,
    resyncing,
    submit,
    events,
    foldedEvents,
    ownEventIds,
    serverIds,
    retryDrain: runDrain,
    queueStore: store,
    submitHeld,
    submitCorrection,
    changeHeld,
    dropHeldSubmission,
    idNow,
    claimPress,
  };
}
