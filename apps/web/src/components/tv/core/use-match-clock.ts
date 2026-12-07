"use client";
// The court board's match clock between answers (owner defect, 2026-12-07: it only moved when an update arrived or somebody tapped the
// screen). The view carries `elapsed` as whole seconds at the SERVER's read, and nothing pushes a second going by, so the screen counts:
// `elapsed` plus the time since THAT answer arrived, a DURATION on the device's own clock (`tv-midnight.ts`: the device's date is never
// compared with the server's). A new answer re-bases it, the same number included, because the count is held against the arrival of the
// answer it was counted for. Past the overlay's cap there is no clock (a match nobody ended) and no timer.
import { useEffect, useState } from "react";
import { MATCH_ELAPSED_CAP_MS } from "@/components/overlay/use-match-elapsed";

/** What the clock reads `sinceMs` after an answer that said `elapsed` seconds; null past the cap. PURE. */
export function clockAfter(elapsed: number, sinceMs: number): number | null {
  const seconds = elapsed + Math.floor(Math.max(0, sinceMs) / 1000);
  return seconds * 1000 > MATCH_ELAPSED_CAP_MS ? null : seconds;
}

/** The seconds to draw now, or null for no clock. `elapsed` is null when there is none to run (not live, no kick-off); `receivedAt` is
 *  the device's time when the answer that carried it arrived, read on the same clock as `deviceNow`. */
export function useMatchClock(elapsed: number | null, receivedAt: number, deviceNow?: () => number): number | null {
  // Kept for the screen's life, and not a default parameter: the production minifier inlines a default as a new function on every
  // render, which would re-arm the effect below each time (as `useIdleReveal`'s source).
  const [now] = useState(() => deviceNow ?? Date.now);
  const [counted, setCounted] = useState({ at: receivedAt, ms: 0 });
  useEffect(() => {
    if (elapsed === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      const since = Math.max(0, now() - receivedAt);
      if (clockAfter(elapsed, since) === null) return;
      // To the next whole second since the answer: one step a second, and a late timer does not drift the count.
      timer = setTimeout(
        () => {
          setCounted({ at: receivedAt, ms: now() - receivedAt });
          arm();
        },
        1000 - (since % 1000),
      );
    };
    arm();
    return () => clearTimeout(timer);
  }, [elapsed, receivedAt, now]);
  return elapsed === null ? null : clockAfter(elapsed, counted.at === receivedAt ? counted.ms : 0);
}
