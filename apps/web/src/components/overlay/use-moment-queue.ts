"use client";
// The queue's one timer (stream overlay W2 Task 4).
//
// DELIBERATELY THIN. Everything decidable lives in the pure reducer next door,
// because `apps/web` vitest is `environment: "node"` and cannot test a hook;
// what is left here is a `useReducer`, one `setTimeout` armed to the reducer's
// own `nextDeadline`, and the reduced-motion read. The e2e proves this half.
//
// ONE setTimeout, never an interval and never rAF (`_THEMES.md` §6: "no
// continuous ticker, no setInterval for visuals"). An OBS browser source runs
// for the length of a match; a 60 Hz loop that exists to notice three state
// changes is the kind of thing that shows up as heat.
//
// 2026-09-12: each identity change also `sync`s against the live window so a
// scorer undo folds away a slab that would otherwise keep announcing a voided
// ball (see moment-queue `sync` + undo tests). Per-sport overlay T3 (R40): `sync`
// carries what the read PROVES (`read`, `stageRead` over the same snapshot), and it
// runs on every new read as well as every new list (`readKey`), because an undo can
// change a position with the list unchanged (a toss undone under a match card).
//
// R4 S7: the queue's proof-of-play (spec 2026-10-27 §3.6) — a sponsor card
// entering `hold` is a start, leaving `out` an end. The rule is
// `trackSponsorQueue` (pure, `lib/overlay-compositor.ts`); this hook only feeds
// it each committed state and hands what it says to the SINK the stage picked
// by host (`sponsor-airing-sink.ts`: the compositor's console line, the phone's
// report and card word; sponsor airtime T4b). No sink (a preview, an OBS page):
// no proof of play.
import { useEffect, useReducer, useRef } from "react";
import { incomingKey, readKey, type MomentRead } from "@/lib/overlay-incoming";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { trackSponsorQueue } from "@/lib/overlay-compositor";
import type { SponsorAiringSink } from "./sponsor-airing-sink";
import { INITIAL, momentQueueReducer, nextDeadline, type Phase } from "./moment-queue";
import type { BreakItemKind } from "./designs/types";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "./moment-timing";

export function useMomentQueue(
  incoming: readonly OverlayMoment[],
  /** What the snapshot `incoming` was staged from proves (`stageRead`): `sync`'s pull gate and forget test. */
  read: MomentRead,
  /** `discard` (R2005, spec §4.8): the active scene's `momentsFire` is false, so every new moment is marked seen and
   *  never queued. The stage reads it off the scene's declaration (`momentsFireIn`), never off a scene id. */
  opts: {
    reducedMotion: boolean;
    discard?: boolean;
    /** R4 S7, sponsor airtime T4b: where each break card's start and end go. The stage picks it by host (the compositor's
     *  console sink, the phone's report-and-card-word sink); absent or null ⇒ no proof of play. Stable for the island's life. */
    sink?: SponsorAiringSink | null;
    /** R4 S7 fix round 1 (ruling m4): a match card is up — sponsor cards wait (the reducer's rule 4). */
    holdSponsors?: boolean;
    /** The design's break order (`SportDesign.breakOrder`): the queue's rank for each break item. */
    breakOrder: readonly BreakItemKind[];
  },
): { current: OverlayMoment | null; phase: Phase } {
  const discard = opts.discard === true;
  const sink = opts.sink ?? null;
  const holdSponsors = opts.holdSponsors === true;
  // Reduced motion shortens the folds to nothing but keeps the PHASES, so the
  // slab still appears and leaves on the same schedule and `data-phase` still
  // reaches the DOM for the e2e to read. Skipping the phases would make the
  // reduced-motion build a different state machine.
  const foldMs = opts.reducedMotion ? 0 : OVERLAY_MOMENT_FOLD_MS;
  const holdMs = OVERLAY_MOMENT_HOLD_MS;
  const [state, dispatch] = useReducer(momentQueueReducer, INITIAL);

  // Owner ruling (4), 2026-10-19: on the edge INTO a discarding scene (Final), every moment already queued is dropped,
  // so none of them plays under it. Keyed on `discard` alone: it fires when Final arrives, not on every poll under it.
  useEffect(() => {
    if (discard) dispatch({ type: "flush" });
  }, [discard]);

  // Rule 4, on each edge of the match card. Declared BEFORE the enqueue effect, so a card arriving in the same commit
  // as the match card (the first poll of a Reconnecting) meets the hold, not an idle queue that would air it.
  useEffect(() => {
    dispatch({ type: "holdSponsors", hold: holdSponsors, now: Date.now(), foldMs });
  }, [holdSponsors, foldMs]);

  // `incoming` is a fresh array on every poll even when nothing changed, so the
  // effect is keyed on the moments' IDENTITIES rather than the array. The
  // reducer would drop the repeats anyway (it remembers what it has shown);
  // this keeps the dispatch itself from running fifteen times a minute.
  //
  // Sync runs even when the live set is EMPTY: that is the undo case — the
  // only moment on air was voided and `momentsFor` returns nothing. Enqueue
  // alone would early-return and leave the lie on screen.
  const key = incomingKey(incoming);
  const readAt = readKey(read);
  useEffect(() => {
    const now = Date.now();
    dispatch({ type: "sync", live: incoming, read, now, foldMs, holdMs });
    if (incoming.length > 0) {
      dispatch(
        discard
          ? { type: "discard", moments: incoming }
          : { type: "enqueue", moments: incoming, now, foldMs, holdMs, breakOrder: opts.breakOrder },
      );
    }
    // `incoming`, `read` and the break order are read from the closure and deliberately NOT dependencies: a
    // fresh array arrives on every read even when nothing changed, so the
    // effect keys on the moments' IDENTITIES and the read's key instead (a design's break order is a constant). Writing it to a ref
    // during render — the first shape this took — is what
    // `react-hooks/purity` forbids ("Cannot access refs during render"), and
    // the score tick in `overlay-stage.tsx` carries the same exemption for the
    // same reason.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, readAt, foldMs, holdMs, discard]);

  const deadline = nextDeadline(state);
  // `state.revision` is in the deps, and it is NOT redundant with `deadline`: a
  // deadline REPEATS when `foldMs` is 0 (reduced motion) and a tick lands
  // exactly on it, and an unchanged dependency means no re-run, no timer, and a
  // slab frozen for the rest of the broadcast. The revision is monotonic, so it
  // cannot collide.
  useEffect(() => {
    if (deadline === null) return;
    // `Math.max(0, …)` because a deadline already past must still fire — on a
    // tab that was backgrounded it will be, and a negative delay would never
    // schedule.
    const timer = setTimeout(
      () => dispatch({ type: "tick", now: Date.now(), foldMs, holdMs }),
      Math.max(0, deadline - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [deadline, state.revision, foldMs, holdMs]);

  // The sponsor id whose start has been handed to the sink and whose end has not. Read and written only inside the effect
  // (`react-hooks/refs`); a mutable box, so the effect owns one object for the island's life. A start the sink refuses
  // (the console sink's line past its bound, an id outside the title contract) is never tracked, so no end follows it.
  const onAir = useRef<{ id: string | null }>({ id: null });
  useEffect(() => {
    if (sink === null) return;
    const box = onAir.current;
    box.id = trackSponsorQueue(
      box.id,
      { current: state.current, phase: state.phase, cutShort: state.cutShort },
      new Date().toISOString(),
      sink.accept,
    );
    // Keyed on the whole state: a re-run on a state that changed nothing the tracker reads says nothing (it is
    // idempotent on a repeated view), so the extra runs cost a comparison, never an event.
  }, [sink, state]);

  return { current: state.current, phase: state.phase };
}
