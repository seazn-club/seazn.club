"use client";
// The overlay's presentation delay (per-sport overlay T2, Step 3): the snapshot buffer that `?delay=` turns on, moved out
// of the spectator transport (`use-live-fixture.ts`, where it lived beside the poll) into the core, because after T2 the
// overlay reads through the live module (`live/use-overlay-live.ts`) on every host and polls nothing. The buffer's rules
// are unchanged; only what feeds it moved: an ARRIVAL is now each applied read of the live module (a realtime change, a
// join, a recovery), not a poll.
//
// The phone never uses it: a phone presents at once (`overlay_delay_ms` 0). The OBS browser host uses it only when its
// operator typed `?delay=`, and the compositor (dormant path) with its session's copied delay.
//
// I1 (review-unreviewed-range.md, 2026-09-10). The FIRST snapshot — the server-rendered `initial`, received at mount —
// is the buffer's first entry and matures by the same drain as every later one. One rule, no exceptions: with
// `?delay=N`, nothing is presented that was not in hand N ms ago. The trade is a cold start — a delayed overlay presents
// nothing for its first delayMs, and its consumer must render nothing meanwhile (`awaitingDelay`). That is deliberate
// and it is the smaller harm: a scorebug that is missing reads as "graphics not up yet", a scorebug that is EARLY is a
// broadcast failure. It is also paid only by an operator who explicitly typed `?delay=`.
//
// IT IS NOT "EXACTLY delayMs" (review MINOR 2, 2026-09-10). The drain is a FIXED DRAIN_MS tick, so a snapshot received
// at t is presented at the first tick at or after t + delayMs: the bound is [delayMs, delayMs + DRAIN_MS), and only a
// delayMs that is a whole multiple of DRAIN_MS hits its own number. `resolveDelayMs` (`lib/overlay-delay.ts`) accepts any
// whole millisecond value in 0..300 000, so `?delay=250` really does hold for a full second. Left as is rather than
// rounded or refused: an OBS operator plans scene timing against the number, and quietly rewriting 250 to 1 000 would be
// a second, invisible discrepancy on top of this one. If a sub-second delay ever becomes a use case, the fix is a
// shorter DRAIN_MS (the buffer is a list scan, not a cost), not a rounded delayMs.
//
// Health (`overlay-health.ts`) hears `drawn` when a read COMMITS, not when it is presented, so on a delayed host `ready`
// and `fresh` precede the painted score by up to delayMs (M8). Accepted: the title is the phone's channel, and the phone
// never delays.
import { useEffect, useRef, useState } from "react";

/** How often the presentation buffer is drained (review MINOR 2). It is a FIXED tick, not a per-snapshot timer, so a
 *  snapshot received at `t` is presented at the first tick at or after `t + delayMs` — the cold start is bounded by
 *  `[delayMs, delayMs + DRAIN_MS)`, never "exactly delayMs". The drain presents data already received; it is a clock,
 *  never a read. */
export const DRAIN_MS = 1000;

export interface PresentedSnapshot<T> {
  /** The PRESENTED snapshot: the newest one received at least `delayMs` ago. Null only while `awaitingDelay`. */
  data: T | null;
  /**
   * True while a DELAYED buffer has presented nothing yet — the first arrival (the mount's `initial`) was received less
   * than `delayMs` ago. Always false when `delayMs` is 0. **A delayed consumer MUST gate its render on this**: painting
   * anything meanwhile is exactly the I1 defect above.
   */
  awaitingDelay: boolean;
  /** How far behind wall time the presented snapshot is (= `delayMs`). The overlay clocks subtract it (design §3.6). */
  presentationNowOffsetMs: number;
}

/**
 * Present `latest` no sooner than `delayMs` after it was received. The caller seeds it with
 * `{ data: live.data ?? initial, receivedAt: live.receivedAt ?? mountedAtMs }`: the mount's server render is the first
 * arrival, and every applied read after it is the next. An arrival is a change of `data` or `receivedAt`; a re-render
 * that carries the same pair arrives nothing.
 */
export function usePresentationDelay<T>(latest: { data: T; receivedAt: number }, delayMs: number): PresentedSnapshot<T> {
  // The delay buffer: snapshots RECEIVED, waiting to be PRESENTED. Empty and unused when delayMs is 0.
  const bufferRef = useRef<{ receivedAt: number; snapshot: T }[]>([]);
  // The last arrival this hook took, so a re-render with the same pair is not a second arrival. A `delayMs` that changes
  // mid-life (nothing in production moves it: `?delay=` is resolved server-side) re-runs the arrival effect with the
  // SAME pair, which this guard keeps out of the buffer — so neither N → M nor 0 → N can re-queue a document that was
  // already taken and wind the overlay back to it (review MINOR 1, the once-guard that lived in the spectator hook).
  const takenRef = useRef<{ data: T; receivedAt: number } | null>(null);
  const [presented, setPresented] = useState<T | null>(delayMs > 0 ? null : latest.data);
  const [awaitingDelay, setAwaitingDelay] = useState(delayMs > 0);
  // The undelayed path presents `latest.data` straight from render and keeps no state. When a delay turns on (0 → N),
  // the delayed path starts from what was on screen — `latest.data` — not from the mount-time document: adjusted DURING
  // render from the previous `delayMs` (React's "store information from previous renders"), never by an effect.
  const [delayWas, setDelayWas] = useState(delayMs);
  if (delayWas !== delayMs) {
    setDelayWas(delayMs);
    if (delayWas <= 0 && delayMs > 0) setPresented(latest.data);
  }
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const taken = takenRef.current;
    if (taken !== null && taken.data === latest.data && taken.receivedAt === latest.receivedAt) return;
    takenRef.current = { data: latest.data, receivedAt: latest.receivedAt };
    // Undelayed: presented the instant it arrives, from render (see `delayWas` above for a later non-zero delay).
    if (delayMs <= 0) return;
    bufferRef.current.push({ receivedAt: latest.receivedAt, snapshot: latest.data });
  }, [latest.data, latest.receivedAt, delayMs]);

  // Drain the buffer every DRAIN_MS: present the newest snapshot whose receivedAt ≤ now − delayMs, drop everything
  // older. One interval, armed only while delayMs > 0 — the undelayed path never creates it.
  useEffect(() => {
    if (delayMs <= 0) return;
    const id = setInterval(() => {
      const due = Date.now() - delayMs;
      const buf = bufferRef.current;
      let idx = -1;
      for (let i = 0; i < buf.length; i++) if (buf[i]!.receivedAt <= due) idx = i;
      if (idx >= 0 && mountedRef.current) {
        setPresented(buf[idx]!.snapshot);
        bufferRef.current = buf.slice(idx + 1);
        setAwaitingDelay(false);
      }
    }, DRAIN_MS);
    return () => clearInterval(id);
  }, [delayMs]);

  return {
    data: delayMs > 0 ? presented : latest.data,
    awaitingDelay: delayMs > 0 && awaitingDelay,
    presentationNowOffsetMs: delayMs,
  };
}
