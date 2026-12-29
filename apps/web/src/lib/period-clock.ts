// R50 (groups 1-2 G4b): the pad's `laterAsOf` rule, moved VERBATIM out of `components/v2/scorepad/v3/skins/period-shared.ts` into a
// pure module so a design (the clock-and-goal timers) can measure a suspension the pad's own way without importing the pad, which
// pulls in `@seazn/engine/pad` and more. `period-shared.ts` re-exports it, so the pad's call and the pad's tests are unchanged.

/** A game-time stamp: the period it was taken in and the seconds into it. */
export interface GameTimeShape {
  period: string;
  elapsed: number;
}

/** The phases without a match clock, in the engine's own words. A card given in one is stamped 0:00, so that the engine can end it
 *  (the hockey pads' `suspensionStamp`): that is no time of the match, and the phase's raw name is no word for a spectator. So no
 *  reader shows a time for it: the pads, the stream picture and the public match page all ask here. */
export const PHASES_WITHOUT_CLOCK: ReadonlySet<string> = new Set(["pre", "SHOOTOUT"]);

/**
 * R6 fix pass 4, finding 3. The LATER of the host's live clock and the
 * fold's own stamp, WITHIN THE SAME PERIOD — never the pad clock
 * unconditionally, which is what `view.clockAt ?? state.asOf` used to do.
 *
 * `view.clockAt` is right only while the clock is RUNNING (or was seated
 * fresh from this exact stamp): mount mid-Q2 paused at 5:00, never start it,
 * let another device push `state.asOf` to 10:00 — the pad clock still reads
 * 5:00, five minutes stale, and `clockAt ?? asOf` reported the STALE number
 * as the truth because a value merely being PRESENT beat one that had moved
 * on. The fold's own stamp can never be behind reality (every accepted `at`
 * is monotonic, `core/events.ts`'s NON_MONOTONIC_TIME guard — see
 * `../clock.ts`'s `adjustClock` doc for the other half of that guarantee),
 * so taking the LATER elapsed of the two can only ever correct a stale
 * reading, never invent a wrong one.
 *
 * DIFFERENT PERIODS are not "earlier or later", they are INCOMPARABLE — the
 * pad clock is scoped to the CURRENT phase the moment it exists at all
 * (`buildClock` always returns `{period: currentPhase}`), so a same-render
 * mismatch means the fold has no stamp in this period yet. `clockAt` is kept
 * in that case, exactly as it was before this fix: `boxOf`'s own
 * `expires.period !== asOf.period` guard already turns a genuine cross-period
 * comparison into `null` rather than a number, so this only has to pick WHICH
 * same-period reading a scorer sees, not referee a period boundary.
 */
export function laterAsOf(
  clockAt: GameTimeShape | undefined,
  asOf: GameTimeShape | undefined,
): GameTimeShape | undefined {
  if (clockAt === undefined) return asOf;
  if (asOf === undefined) return clockAt;
  if (clockAt.period !== asOf.period) return clockAt;
  return asOf.elapsed > clockAt.elapsed ? asOf : clockAt;
}
