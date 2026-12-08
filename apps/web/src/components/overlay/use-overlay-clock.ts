"use client";
// The overlay's ONE timer (_THEMES.md §6; design §3.6). Everything else in
// the overlay is CSS. It survives prefers-reduced-motion because it is
// information, not movement.
import { useEffect, useState } from "react";
import { formatClock, formatClockCapped } from "@/lib/overlay-model";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { ClockDirection, ClockReading } from "./designs/types";
import { OFFSET_RESEAT_MS } from "@/components/v2/scorepad/v3/clock";
import { matchClock, type MatchTimeCfg } from "@/components/v2/scorepad/v3/skins/football-match-time";

// `["scheduled", "decided", "finalized", "needs_decision", ...VOID_STATUSES]` — proven equal to
// the console's own `VOID_STATUSES` (stages-panel.tsx) by
// use-overlay-clock.test.ts rather than importing that module here (it would
// drag the whole competition-desk panel into the overlay's client bundle).
// Exported so the test can hold the two sets to that equality without
// retyping this literal a second time.
// W2a: `needs_decision` too — a held fixture has no play running, so its
// overlay must not hold the last clock reading forever.
export const NO_CLOCK_STATUSES = new Set(["scheduled", "decided", "finalized", "abandoned", "forfeited", "cancelled", "needs_decision"]);

/**
 * @param clock  the endpoint's anchor — present only while a play phase is
 *               running (server/overlay/project.ts applies footballPosition's
 *               staleness guard); absent between periods.
 * @param status the fixture status; nothing shows outside `in_play`.
 * @param presentationNowOffsetMs the transport's delay (0 without delayMs) —
 *               the ONE authority for how far behind wall time the picture is.
 * @param serverOffsetMs S2-5 ruling 110: the overlay's measured serverNow − localNow (`server-offset.ts`, sampled
 *               off its own polls), or null before one exists. Read by a FOOTBALL clock only (`matchTime`), whose
 *               anchor is the server's `recorded_at`; added to the wall clock, never in place of the delay.
 */
export function useOverlayClock(
  clock: OverlayLiveData["clock"],
  status: string,
  presentationNowOffsetMs: number,
  serverOffsetMs?: () => number | null,
): string | null {
  return useOverlayClockReading(clock, status, presentationNowOffsetMs, serverOffsetMs).modelLabel;
}

/** What the core's one timer hands out each tick (groups 1-2 G1): the READING (`clockReadingAt`), the label in the DESIGN's
 *  direction (`label`, what `frame.clock.label` carries), and the label the pure MODEL's header takes (`modelLabel`) — always
 *  the `up` spelling, so the legacy bug's header and the match timer's "does this sport show a clock" gate read exactly what
 *  they always did, whichever way a design counts. For `up` the two labels are one string. */
export type OverlayClockReading = { reading: ClockReading | null; label: string | null; modelLabel: string | null };

/** What a host that outlives one match needs (the hall TV court board; the overlay page is one match and passes nothing). */
export interface OverlayClockOpts {
  /** What the clock belongs to (a fixture): the HOLD never crosses from one to another. */
  holdKey?: string | null;
  /** The wall time of the first reading, where the host's first answer was stamped at a known one (else now). */
  mountedAt?: number;
}

/**
 * `useOverlayClock`'s body, widened: the SAME single 1 Hz timer, the same hold and the same F16 rules (see the comments
 * below), returning the reading beside the label so a design that counts DOWN spells its cell from the one arithmetic
 * instead of a second timer.
 */
export function useOverlayClockReading(
  clock: OverlayLiveData["clock"],
  status: string,
  presentationNowOffsetMs: number,
  serverOffsetMs?: () => number | null,
  direction: ClockDirection = "up",
  opts?: OverlayClockOpts,
): OverlayClockReading {
  /**
   * F16 (product ruling 2026-09-10, `_THEMES.md` §3) — THE CLOCK NEVER SHOWS AN
   * IMPLAUSIBLE NUMBER. Driven live, a fixture left `in_play` displayed
   * `1205:25`: a club that starts a match and never ends it is ordinary, and
   * this is the one element on screen that keeps moving, so an absurd value is
   * both the most visible defect and the most likely.
   *
   * Two behaviours, on whether the period's length is known
   * (`nominalSeconds`, projected from the fold's own cfg —
   * `server/overlay/project.ts`):
   *  - KNOWN: keep advancing, and spell anything past it `45+`
   *    (`formatClockCapped`). Added time is real and the reading stays true.
   *  - UNKNOWN: HOLD at the anchor — the last elapsed a scorer actually
   *    recorded — instead of ticking against a bound that does not exist. The
   *    anchor still moves on every push, so the cell is not frozen, it is
   *    merely no longer counting on its own. §3: "the live dot and the period
   *    label carry liveness — the clock does not have to."
   */
  // ESLint L3: the label used to be computed in an effect and copied into
  // state (`tick()` straight out of the effect body, plus a `held` ref). It is
  // now DERIVED in render from three things, none of them a copy:
  //  - `shown`: the clock the cell is showing. A push replaces it; an absent
  //    clock (half-time / full-time) keeps the last one — the HOLD; a status
  //    with no clock clears it. Adjusted during render on a real change.
  //  - `tickAt`: the wall time of the last 1 Hz tick, set only from timer
  //    callbacks (the interval, and one zero-delay re-read each time a push
  //    re-arms it) and once at mount, lazily — `Date.now()` never runs in render.
  //  - the presentation offset.
  // So the held reading is EXACTLY what was last shown (same clock, same tick
  // time), not whatever the last tick happened to store.
  const noClock = NO_CLOCK_STATUSES.has(status);
  const key = opts?.holdKey ?? null;
  const [shown, setShown] = useState<{ key: string | null; clock: Clock | null }>({ key, clock: noClock ? null : (clock ?? null) });
  const next = noClock ? null : (clock ?? (shown.key === key ? shown.clock : null));
  if (shown.key !== key || !sameClock(next, shown.clock)) setShown({ key, clock: next });

  // `tick.offsetMs` is the server offset this reading is taken through, held as the pad holds its own (review I1,
  // `clock.ts` `offsetMoved`): taken when it first forms, and again only when it moves by OFFSET_RESEAT_MS or more, so a
  // jittery median cannot make the cell twitch. Read from the same timer callbacks as the wall clock, never in render.
  const [tick, setTick] = useState<Tick>(() => ({ at: opts?.mountedAt ?? Date.now(), offsetMs: serverOffsetMs?.() ?? null }));
  // No declared period length, or paused ⇒ the value cannot advance, so no
  // timer is armed. Nor while HOLDING (no clock in the push): `tickAt` stays
  // where it was, so the held reading cannot creep. A push that brings a
  // length / resume re-arms it, and every push re-arms it so the ticks stay in
  // phase with the newest anchor.
  const live = noClock ? undefined : clock;
  // A football clock always knows its periods' lengths (`matchTime`), so it advances whenever it runs.
  const advances =
    !!live && live.running !== false && (live.nominalSeconds !== undefined || live.matchTime !== undefined);
  useEffect(() => {
    if (!advances) return;
    // This effect re-runs on every push that moves the anchor, but `tickAt`
    // predates the push: after a pause or before a first live push it can be
    // minutes old, and a stale tick clamps the elapsed time to zero, so the
    // cell would show the bare anchor ("45:00" for a true "45:03") until the
    // first interval tick. Read the wall clock once right after the commit —
    // from a timer callback, because setting state straight from an effect body
    // is what react-hooks/set-state-in-effect forbids and `Date.now()` in the
    // render branch above is what react-hooks/purity forbids.
    const read = () =>
      setTick((prev) => ({ at: Date.now(), offsetMs: heldOffset(prev.offsetMs, serverOffsetMs?.() ?? null) }));
    const reanchor = setTimeout(read, 0);
    const id = setInterval(read, 1000);
    return () => {
      clearTimeout(reanchor);
      clearInterval(id);
    };
  }, [advances, live?.phase, live?.anchorSeconds, live?.anchorAtWallMs, presentationNowOffsetMs, serverOffsetMs]);

  if (!next) return { reading: null, label: null, modelLabel: null };
  const reading = readingOf(next, tick.at, presentationNowOffsetMs, tick.offsetMs);
  const modelLabel = labelFromReading(next, reading, "up");
  return { reading, label: direction === "up" ? modelLabel : labelFromReading(next, reading, direction), modelLabel };
}

type Clock = NonNullable<OverlayLiveData["clock"]>;

/** The wall time of the last tick, and the server offset the reading is taken through (null: none measured yet). */
interface Tick {
  at: number;
  offsetMs: number | null;
}

/**
 * The server offset to read through, given the one held and the one measured now (S2-5 ruling 110, the pad's rule from
 * review I1): the measured one when it first forms, or once it has moved by `OFFSET_RESEAT_MS` or more; otherwise the
 * held one. A measurement that goes back to unknown keeps the held one.
 */
export function heldOffset(held: number | null, measured: number | null): number | null {
  if (measured === null) return held;
  if (held === null || Math.abs(measured - held) >= OFFSET_RESEAT_MS) return measured;
  return held;
}

/** The same reading, field by field — a poll hands over a fresh object with
 *  identical values every time, and that must not count as a push. */
function sameClock(a: Clock | null, b: Clock | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.phase === b.phase &&
    a.anchorSeconds === b.anchorSeconds &&
    a.anchorAtWallMs === b.anchorAtWallMs &&
    a.nominalSeconds === b.nominalSeconds &&
    a.unevenPeriods === b.unevenPeriods &&
    a.running === b.running &&
    sameMatchTime(a.matchTime, b.matchTime)
  );
}

/** Two polls' football cfgs, value for value (each poll is a fresh object); both absent for every other sport. */
function sameMatchTime(a: MatchTimeCfg | undefined, b: MatchTimeCfg | undefined): boolean {
  return a === b || (a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b));
}

/**
 * The clock's reading as of wall time `nowMs` (groups 1-2 G1) — the ONE ticking arithmetic every label derives from.
 * `null` when there is no clock. The seconds are into the clock's period, UNBOUNDED above: a clock left running for hours
 * reads hours (a label caps it, F16, never the reading).
 *
 * Paused, or running with no declared length (`nominalSeconds` absent and no football `matchTime`): the reading HOLDS at the
 * anchor — the last elapsed a scorer actually recorded (F16: unbounded ticking is what put `1205:25` on air). Otherwise
 * it advances from the anchor on the SERVER's clock (`nowMs` plus the measured offset, owner ruling 2026-11-17: the anchor
 * is a row's `recorded_at`, so a viewer machine five minutes fast must not read five minutes ahead), minus the
 * presentation delay (R2's alignment), and never runs backwards of the anchor.
 */
export function clockReadingAt(
  clock: OverlayLiveData["clock"],
  nowMs: number,
  presentationNowOffsetMs: number,
  serverOffsetMs: number | null = null,
): ClockReading | null {
  return clock ? readingOf(clock, nowMs, presentationNowOffsetMs, serverOffsetMs) : null;
}

function readingOf(clock: Clock, nowMs: number, presentationNowOffsetMs: number, serverOffsetMs: number | null): ClockReading {
  // A football clock always knows its periods' lengths (`matchTime`), so it advances whenever it runs.
  const holds = clock.running === false || (clock.nominalSeconds === undefined && clock.matchTime === undefined);
  if (holds) return { period: clock.phase, elapsed: clock.anchorSeconds };
  const pictureNow = nowMs + (serverOffsetMs ?? 0) - presentationNowOffsetMs;
  return { period: clock.phase, elapsed: clock.anchorSeconds + Math.max(0, (pictureNow - clock.anchorAtWallMs) / 1000) };
}

/**
 * A reading spelled. Football (`matchTime`) is match time with ruling 109's added time (`matchClock`: `45+2:30`, no `45+`
 * cap) and is NEVER a countdown, whatever the direction asked. Every other sport is elapsed time in the period, capped at
 * its declared length (`formatClockCapped`: `45+`), or — `down` — the time REMAINING in it: `formatClock` of the seconds
 * left, rounded UP (so the full length reads at the whistle and 0.4 s in, and `0:00` only when the time is up), clamped at
 * `00:00` (by `formatClock` itself, which never spells a negative). A countdown with no declared length has nothing to
 * count down from (or whose length the cfg says is uneven): `null`, never an invented number.
 */
function labelFromReading(clock: Clock, reading: ClockReading, direction: ClockDirection): string | null {
  if (clock.matchTime !== undefined) return matchClock({ period: reading.period, elapsed: reading.elapsed }, clock.matchTime);
  if (direction === "down") {
    const length = clock.nominalSeconds;
    // Periods of unequal length (`unevenPeriods`): the scalar length may not be this period's, so a countdown from it
    // would be wrong — read nothing (P17).
    if (length === undefined || !Number.isFinite(length) || clock.unevenPeriods === true) return null;
    return formatClock(Math.ceil(length - reading.elapsed));
  }
  return formatClockCapped(reading.elapsed, clock.nominalSeconds);
}

/** The label for `clock` as of wall time `nowMs` (pure — the F16 rules): `up` (the default, byte-identical to before groups
 *  1-2) is elapsed time, `down` the time remaining (`labelFromReading`). A football clock reads match time in both. */
export function clockLabelAt(
  clock: Clock,
  nowMs: number,
  presentationNowOffsetMs: number,
  serverOffsetMs?: number | null,
  direction?: "up",
): string;
export function clockLabelAt(
  clock: Clock,
  nowMs: number,
  presentationNowOffsetMs: number,
  serverOffsetMs: number | null | undefined,
  direction: ClockDirection,
): string | null;
export function clockLabelAt(
  clock: Clock,
  nowMs: number,
  presentationNowOffsetMs: number,
  serverOffsetMs: number | null = null,
  direction: ClockDirection = "up",
): string | null {
  return labelFromReading(clock, readingOf(clock, nowMs, presentationNowOffsetMs, serverOffsetMs), direction);
}
