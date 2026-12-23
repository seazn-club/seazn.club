"use client";
// The reads behind the invites pop-up and the round panel's "Sending invites" line (rules in invite-progress-state.ts), for ONE round.
//
// It watches the panel's own open (`useOpenRoundWith`) rather than sending anything itself: from the press it reads until the press is on file,
// which is seconds before the open answers, then keeps reading for as long as `progressPollMs` says. When the press is seen the open's own
// dialog is told (`openRound.seen`), so its confirmation, or the receipt of a paid open, makes way for the pop-up.
//
// A round already checking in is read once when it comes on screen (`reads`): that is what keeps the line after a page reload, and shows it to
// a second organiser.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ApiV1Error, apiV1 } from "@/lib/client-v1";
import type { InviteProgress } from "@/lib/invite-progress";
import type { OpenRoundNotice } from "../desk/open-round-state";
import type { OpenRoundHandle } from "../desk/use-open-round";
import { browserBandPollDeps, startPolling } from "../desk/band-poll";
import { initialInviteProgress, inviteProgressUi, progressPollMs, type InviteProgressAction, type InviteProgressUi } from "./invite-progress-state";

/** A read with no answer by now is one that failed: until it settles no other is asked for, and what is drawn would go on looking live. */
const READ_TIMEOUT_MS = 15_000;

/** One read at a time. `read()` during a read does nothing (the next poll asks again); `read(true)` asks once more as soon as it is back, for a
 *  caller that knows something has changed since. */
export function progressReader(deps: { get: () => Promise<InviteProgress>; dispatch: (a: InviteProgressAction) => void; now: () => number }) {
  let inflight = false;
  let again = false;
  let live = true;
  const read = async (fresh = false): Promise<void> => {
    if (inflight) {
      again ||= fresh;
      return;
    }
    inflight = true;
    const askedAt = deps.now();
    try {
      const progress = await deps.get();
      if (live) deps.dispatch({ type: "read", askedAt, at: deps.now(), progress });
    } catch (err) {
      // Refused for good. Anything else (offline, a deploy) is left to the next poll, for as long as the state's rule P6 asks for one.
      if (live) deps.dispatch(err instanceof ApiV1Error && [401, 403, 404].includes(err.status) ? { type: "refused" } : { type: "failed", at: deps.now() });
    } finally {
      inflight = false;
    }
    if (again) {
      again = false;
      if (live) await read();
    }
  };
  return {
    read,
    /** The round is on screen (true) or has gone (false): an answer that comes after it has gone is dropped. */
    setLive: (on: boolean) => {
      live = on;
    },
  };
}

/** Whether the open put at least one email on file: one that went, one still to go, or one that failed at once by its answer, or by the read that
 *  settled an answer that was lost. */
export function openEmailed(n: OpenRoundNotice | null): boolean {
  if (n?.kind === "landed") return true;
  if (n === null || n.kind !== "answered" || !n.result.opened) return false;
  return n.result.invited + n.result.retrying > 0 || n.result.skipped.some((s) => s.reason === "send_failed");
}

export type InviteProgressHandle = { ui: InviteProgressUi; show(): void; close(): void };

export function useInviteProgress(a: {
  stageId: string;
  roundNo: number;
  /** The reader is an organiser and the round is checking in. */
  reads: boolean;
  openRound: OpenRoundHandle;
  /** The panel's own quiet read of the day; keeps its identity across renders. */
  refresh: () => void;
}): InviteProgressHandle {
  const { stageId, roundNo, reads, refresh } = a;
  const [ui, dispatch] = useReducer(inviteProgressUi, undefined, initialInviteProgress);
  const round = `${stageId}:${roundNo}`;
  // Another round on screen: nothing read or asked for the old one survives (adjusted during render, as use-open-round.ts does).
  const [seenRound, setSeenRound] = useState(round);
  if (round !== seenRound) {
    setSeenRound(round);
    dispatch({ type: "reset" });
  }
  const reader = useMemo(
    () =>
      progressReader({
        get: () =>
          apiV1<InviteProgress>(`/api/v1/stages/${encodeURIComponent(stageId)}/open-round?roundNo=${roundNo}`, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) }),
        dispatch,
        now: Date.now,
      }),
    [stageId, roundNo],
  );
  useEffect(() => {
    reader.setLive(true);
    return () => reader.setLive(false);
  }, [reader]);

  useEffect(() => {
    if (reads) void reader.read();
  }, [reads, reader]);

  const pressing = a.openRound.state.busy?.kind === "open";
  const emailed = openEmailed(a.openRound.state.notice);
  const wasPressing = useRef(false);
  useEffect(() => {
    if (pressing === wasPressing.current) return;
    wasPressing.current = pressing;
    if (pressing) {
      dispatch({ type: "pressed", at: Date.now() });
      return;
    }
    dispatch({ type: "settled", at: Date.now(), emailed });
    if (emailed) void reader.read(true);
  }, [pressing, emailed, reader]);

  const { seen } = a.openRound;
  useEffect(() => {
    if (!ui.open || !pressing) return;
    seen();
    refresh(); // the round is open: the panel behind the pop-up says so without waiting for the open's answer
  }, [ui.open, pressing, seen, refresh]);

  const period = progressPollMs(ui);
  useEffect(() => (period === null ? undefined : startPolling(period, () => void reader.read(), browserBandPollDeps())), [period, reader]);

  const show = useCallback(() => dispatch({ type: "show" }), []);
  const close = useCallback(() => dispatch({ type: "close" }), []);
  return useMemo(() => ({ ui, show, close }), [ui, show, close]);
}
